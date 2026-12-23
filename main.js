const { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const addGlass = require('./src/glass');
const L = require('./src/library');
const { readBooks, findNext, placePile, answer } = require('./src/claude');
const account = require('./src/account');
const { readShelf } = require('./src/storygraph');
const { readExport } = require('./src/export');

app.setName('Commonplace');
process.on('unhandledRejection', err => console.error('unhandled:', err?.stack || err));
// Electron's development-only page audit trips over the data: images in src/lens.js.
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';
nativeTheme.themeSource = 'dark';

// Dev aids. COMMONPLACE_DATA=/dir uses a throwaway library. COMMONPLACE_SHOT=/path.png
// captures the window as it looks on screen, then quits; COMMONPLACE_SHOT_JS runs a
// snippet in the page first (awaited if it returns a promise).
const SHOT = process.env.COMMONPLACE_SHOT;
if (process.env.COMMONPLACE_DATA) app.setPath('userData', path.resolve(process.env.COMMONPLACE_DATA));

const BLUR = 6;          // softens the desktop behind the glass; 0 is clear, 20+ is frosted
const RADIUS = 26;       // window corners; keep in step with --radius in style.css
const PILE = 14;         // to-read books per request, and how many requests at once
const LANES = 3;
const LOOKUPS = 4;       // books per request when each has to be searched for
const EVERY = 12 * 3600e3;                 // how old the last sync may get before the next one starts by itself
const BATCH = 9;         // books per request: enough to compare, short enough to watch

let win = null;

// ---------- library ----------

const FILE = () => path.join(app.getPath('userData'), 'library.json');
let lib = L.empty();
let job = null;          // { controller, ids } while Claude is reading
let seeking = null;      // an AbortController while Claude looks for what to read next
let asking = null;       // the same, while it answers a question
let problem = '';
let syncing = null;      // an AbortController while StoryGraph is being read
let progress = null;     // how much of StoryGraph has been read, from 0 to 1; null until that is known
let sorting = null;      // the same, while Claude places to-read books
let looking = 0;         // how many books it is searching the web for
let snag = null;         // { kind, text } when the last sync went wrong
let note = '';           // what the last sync changed
let retryAt = 0;

function loadLibrary() {
  let data;
  try { data = fs.readFileSync(FILE(), 'utf8'); } catch { return; }
  try {
    const saved = JSON.parse(data);
    if (!['books', 'topics', 'links', 'ties'].every(k => Array.isArray(saved[k]))) throw new Error('unexpected shape');
    lib = { ...L.empty(), ...saved };
  } catch (err) {
    // Never write over a library we couldn't read.
    const aside = FILE().replace(/\.json$/, `.unreadable-${Date.now()}.json`);
    fs.renameSync(FILE(), aside);
    problem = `Your library file couldn’t be read. It’s kept at ${aside}`;
    console.error('library:', err.message);
  }
}

// Returns false if the disk wouldn't take it. The change is still on screen, and
// goes to disk with the next save that works.
let unsaved = false;
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    fs.writeFileSync(FILE() + '.tmp', JSON.stringify(lib, null, 1));
    fs.renameSync(FILE() + '.tmp', FILE());
    unsaved = false;
  } catch (err) {
    console.error('save:', err.message);
    unsaved = true;
  }
  return !unsaved;
}
function backUp(name) {
  if (fs.existsSync(FILE())) fs.copyFileSync(FILE(), path.join(path.dirname(FILE()), name));
}

// One copy a day goes to iCloud Drive, if it's there, so that losing this Mac
// isn't losing the library. The newest KEEP are kept.
const CLOUD = path.join(os.homedir(), 'Library/Mobile Documents/com~apple~CloudDocs');
const KEEP = 14;
async function backUpAway() {
  if (process.env.COMMONPLACE_DATA || !lib.books.length) return;
  const { access, mkdir, copyFile, readdir, unlink } = fs.promises;
  try { await access(CLOUD); } catch { return; }
  try {
    const dir = path.join(CLOUD, 'Commonplace backups');
    await mkdir(dir, { recursive: true });
    await copyFile(FILE(), path.join(dir, `library ${new Date().toLocaleDateString('sv')}.json`));
    const old = (await readdir(dir)).filter(f => /^library \d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(0, -KEEP);
    for (const f of old) await unlink(path.join(dir, f));
  } catch (err) { console.error('iCloud backup:', err.message); }
}

const snapshot = () => ({
  lib, reading: job ? job.ids : [], seeking: !!seeking, asking: !!asking, problem: unsaved ? 'Your library couldn’t be saved. Check that the disk has space.' : problem,
  story: { on: !!lib.story?.on, at: lib.story?.at || 0, syncing: !!syncing, progress, looking, sorting: sorting ? L.unsorted(lib).length : 0, snag, note },
});
function push() { if (win && !win.isDestroyed()) win.webContents.send('update', snapshot()); }

// Resolves to true when there is nothing left to do, false if it was stopped or failed.
async function readPending() {
  if (job) return false;
  problem = '';
  const cwd = emptyFolder();
  const controller = new AbortController();
  let well = true;
  try {
    while (L.pending(lib).length && !controller.signal.aborted) {
      const batch = L.pending(lib).slice(0, BATCH);
      job = { controller, ids: batch.map(b => b.id) };
      push();
      const { out } = await readBooks(lib, batch, { cwd, signal: controller.signal });
      if (controller.signal.aborted) break;
      L.apply(lib, job.ids, out);
      save();
    }
  } catch (err) {
    well = false;
    if (!controller.signal.aborted) { problem = err.message; console.error('read:', err.message); }
  } finally {
    job = null;
    push();
  }
  return well && !controller.signal.aborted;
}

const emptyFolder = () => {                                   // nothing here for Claude Code to pick up
  const cwd = path.join(app.getPath('userData'), 'empty');
  fs.mkdirSync(cwd, { recursive: true });
  return cwd;
};

// wish: { curious, from }. Returns how many books were found.
async function seek(wish) {
  if (seeking || !lib.books.some(b => b.status === 'mapped')) return 0;
  const mine = seeking = new AbortController();
  problem = '';
  push();
  let found = 0;
  try {
    const { out } = await findNext(lib, { curious: String(wish?.curious || '').trim().slice(0, 500), from: String(wish?.from || '') }, { cwd: emptyFolder(), signal: mine.signal });
    if (!mine.signal.aborted) {
      found = L.setNext(lib, out);
      if (found) save(); else problem = 'Nothing new turned up. Try asking another way.';
    }
  } catch (err) {
    if (!mine.signal.aborted) { problem = err.message; console.error('next:', err.message); }
  } finally {
    seeking = null;
    push();
  }
  return found;
}

// Resolves to { answer, books }, or null if it was stopped or failed.
async function reply(question, before) {
  question = String(question || '').trim().slice(0, 1000);
  if (asking || !question) return null;
  const mine = asking = new AbortController();
  problem = '';
  push();
  try {
    const said = (Array.isArray(before) ? before : []).slice(-6).map(t => ({ question: String(t.question), answer: String(t.answer) }));
    const { out } = await answer(lib, question, said, { cwd: emptyFolder(), signal: mine.signal });
    const good = L.readAnswer(lib, out);
    if (!good) problem = 'No answer came back. Try asking again.';
    return mine.signal.aborted ? null : good;
  } catch (err) {
    if (!mine.signal.aborted) { problem = err.message; console.error('ask:', err.message); }
    return null;
  } finally {
    asking = null;
    push();
  }
}

// ---------- StoryGraph ----------

// Brings the map up to date. `quiet` is for syncs nobody asked for: a dropped
// connection is then not worth a message, only another try later.
async function sync({ quiet = false } = {}) {
  if (syncing || !lib.story?.on) return;
  const mine = syncing = new AbortController();
  snag = null; note = ''; progress = null;
  push();
  try {
    const shelf = await readShelf({ signal: mine.signal, onProgress: k => { progress = k; if (win && !win.isDestroyed()) win.webContents.send('progress', k); } });
    if (!mine.signal.aborted) {
      const d = takeIn(shelf);
      if (!shelf.sure) snag = { kind: 'unsure', text: 'StoryGraph’s pages look different, so books were added but none removed. An export file will bring everything up to date.' };
      else if (shelf.trouble) snag = { kind: shelf.trouble.kind, text: `${!shelf.toRead ? 'Your to-read list' : !shelf.read ? 'Your finished books' : 'Your reviews'} couldn’t be synced. ${shelf.trouble.message}` };
      else if (d.held) snag = { kind: 'held', text: `StoryGraph’s to-read list came back ${d.held} books shorter, so nothing was removed. Sync again if that’s right.` };
    }
  } catch (err) {
    if (!mine.signal.aborted && err.kind !== 'stopped') {
      console.error('sync:', err.kind || '', err.cause?.message || err.message);
      retryAt = Date.now() + 30 * 60e3;
      if (!(quiet && ['offline', 'busy', 'partial'].includes(err.kind))) snag = { kind: err.kind || 'other', text: err.kind ? err.message : 'Syncing with StoryGraph didn’t work.' };
    }
  } finally {
    syncing = null;
    push();
  }
  sortAll();
}

// Merges the lists, from the site or from a file, and says what changed.
function takeIn(shelf) {
  // The library as it was before StoryGraph first touched it, and before the last time.
  try { if (!lib.story?.at) backUp('library.before-storygraph.json'); backUp('library.before-sync.json'); } catch (err) { throw Object.assign(new Error('Nothing was changed, because your library couldn’t be backed up first.'), { kind: 'disk', cause: err }); }
  const d = L.sync(lib, shelf);
  save();
  backUpAway();
  const n = (k, one) => (k ? [`${k} ${one}`] : []);
  note = [...n(d.finished, 'finished'), ...n(d.started, 'started'), ...n(d.added, 'to read'), ...n(d.changed, 'updated'), ...n(d.removed, 'no longer to read')].join(', ') || 'nothing new';
  return d;
}

// Takes StoryGraph's own export file: its text, or nothing to be asked for one.
async function takeFile(csv) {
  try {
    if (typeof csv !== 'string') {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, { message: 'Choose the CSV file StoryGraph made for you, under Manage Account', properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv'] }] });
      if (canceled) return false;
      if (fs.statSync(filePaths[0]).size > 30e6) throw new Error('That file is too big to be a StoryGraph export.');
      csv = fs.readFileSync(filePaths[0], 'utf8');
    }
    const shelf = readExport(csv);
    syncing?.abort();                                  // the file has the last word
    const d = takeIn(shelf);
    snag = d.held ? { kind: 'held', text: `That file has ${d.held} fewer books to read, so nothing was removed. Choose it again if that’s right.` } : null;
    push();
    sortAll();
    return true;
  } catch (err) {
    console.error('export:', err.message);
    snag = { kind: 'file', text: err.code ? 'That file couldn’t be opened.' : err.message };
    push();
    return false;
  }
}

// Claude takes the finished books first, then the pile, a few batches side by side.
async function sortAll() {
  if (!await readPending()) return;
  await sortPile();
  await lookUp();
}

async function sortPile() {
  if (sorting || !L.unsorted(lib).length || !lib.books.some(b => b.status === 'mapped')) return;
  const mine = sorting = new AbortController();
  problem = '';
  const taken = new Set();
  const lane = async () => {
    while (!mine.signal.aborted) {
      const batch = L.unsorted(lib).filter(w => !taken.has(w.sg)).slice(0, PILE);
      if (!batch.length) return;
      const ids = batch.map(w => w.sg);
      ids.forEach(id => taken.add(id));
      push();
      const { out } = await placePile(lib, batch, { cwd: emptyFolder(), signal: mine.signal });
      if (mine.signal.aborted) return;
      L.applyPile(lib, ids, out);
      ids.forEach(id => taken.delete(id));          // any that were skipped get their second go
      save(); push();
    }
  };
  let wrong = null;
  const guard = () => lane().catch(err => { if (!mine.signal.aborted) { wrong = err; mine.abort(); } });
  try {
    while (!mine.signal.aborted && L.unsorted(lib).length) await Promise.all([...Array(LANES)].map(guard));
    if (wrong) { problem = wrong.message; console.error('pile:', wrong.message); }
  } finally {
    sorting = null;
    push();
  }
}

// Books Claude didn't know, most often because they are new, get one search of the
// web each. If that can't be done now, they are tried again next time.
async function lookUp() {
  if (sorting || L.unsorted(lib).length || !L.unfound(lib).length || !lib.books.some(b => b.status === 'mapped')) return;
  const mine = sorting = new AbortController();
  const all = L.unfound(lib).sort((a, b) => !!b.reading - !!a.reading).map(w => w.sg), batches = [];      // those being read come first
  while (all.length) batches.push(all.splice(0, LOOKUPS));
  const lane = async () => {
    while (batches.length && !mine.signal.aborted) {
      const ids = batches.shift(), batch = lib.waiting.filter(w => ids.includes(w.sg));
      if (!batch.length) continue;
      const { out } = await placePile(lib, batch, { cwd: emptyFolder(), signal: mine.signal, look: true });
      if (mine.signal.aborted) return;
      L.applyPile(lib, ids, out, true);
      looking = L.unfound(lib).length;
      save(); push();
    }
  };
  looking = L.unfound(lib).length;
  push();
  try {
    await Promise.all([...Array(LANES)].map(() => lane().catch(err => { if (!mine.signal.aborted) { console.error('look up:', err.message); mine.abort(); } })));
  } finally {
    sorting = null; looking = 0;
    push();
  }
  if (!mine.signal.aborted && L.unsorted(lib).length) sortAll();      // a sync brought more in the meantime
}

async function connect() {
  try {
    const who = await account.signIn(win);
    if (!who) return false;
    lib.story = { seen: {}, at: 0, ...lib.story, on: true };
    snag = null;
    save(); push();
    sync();
    return true;
  } catch (err) {
    console.error('sign in:', err.message);
    snag = { kind: 'offline', text: 'StoryGraph’s sign-in page didn’t open. Check your connection.' };
    push();
    return false;
  }
}

// Signs out here. What has been synced stays on the map.
async function disconnect() {
  syncing?.abort();
  try { await account.forget(); } catch (err) { console.error('forget:', err.message); }
  if (lib.story) lib.story.on = false;
  snag = null; note = '';
  save(); push();
}

function syncIfDue() {
  if (lib.story?.on && snag?.kind !== 'signedout' && Date.now() > retryAt && Date.now() - (lib.story.at || 0) > EVERY) sync({ quiet: true });
}

// Opens a book's page in the browser. Addresses are made here, never taken from the page.
function visit(id) {
  const n = lib.next.find(x => x.id === id) || lib.waiting?.find(x => x.sg === id);
  if (!n) return;
  shell.openExternal(n.sg && !n.sg.startsWith('file:') ? `${account.SITE}/books/${encodeURIComponent(n.sg)}` : `${account.SITE}/browse?search_term=${encodeURIComponent(`${n.title} ${n.author}`)}`)
    .catch(err => { problem = 'Your browser didn’t open.'; console.error('visit:', err.message); push(); });
}

ipcMain.handle('connect', connect);
ipcMain.handle('disconnect', disconnect);
ipcMain.handle('sync', () => { sync(); });
ipcMain.handle('file', (_e, csv) => takeFile(csv));
ipcMain.handle('visit', (_e, id) => visit(String(id)));

ipcMain.handle('load', snapshot);
ipcMain.handle('ask', (_e, question, before) => reply(question, before));
ipcMain.handle('next', (_e, wish) => seek(wish));
ipcMain.handle('add', (_e, lines) => {
  const added = L.addLines(lib, lines);
  if (added) { save(); push(); readPending(); }
  return added;
});
ipcMain.handle('remove', (_e, id) => { L.removeBook(lib, id); save(); push(); });
// Changes made by hand in the panel. Returns what the edit returned.
const EDITS = { reads: L.setReads, topics: L.setTopics, topic: L.renameTopic, branch: L.renameBranch, save: L.saveNext, pass: L.passNext, clear: L.clearNext, take: L.takeNext };
ipcMain.handle('edit', (_e, what, ...args) => {
  if (!Object.hasOwn(EDITS, what)) return null;
  const done = EDITS[what](lib, ...args);
  if (done) { save(); push(); }
  return done;
});
ipcMain.handle('read', () => { sortAll(); });
const stop = () => { syncing?.abort(); sorting?.abort(); job?.controller.abort(); seeking?.abort(); asking?.abort(); };
ipcMain.handle('stop', stop);
app.on('before-quit', stop);

// ---------- window ----------

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 560, minHeight: 440,
    title: 'Commonplace',
    show: false,
    titleBarStyle: 'hidden',          // only the native window buttons
    trafficLightPosition: { x: 20, y: 20 },
    // Transparent, with real Liquid Glass behind the page (src/glass.js). Not
    // `vibrancy`: its material is so frosted that it reads as solid.
    transparent: true,
    hasShadow: false,                 // the system draws its own, tighter corners with the shadow
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      backgroundThrottling: !SHOT,
    },
  });

  win.once('ready-to-show', () => {
    if (SHOT) { win.setAlwaysOnTop(true, 'screen-saver'); win.showInactive(); } else win.show();
    addGlass(win, { radius: RADIUS, blur: BLUR });
  });
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('console-message', e => {
    if (e.level === 'warning' || e.level === 'error') console.error(`commonplace[page] ${e.sourceId}:${e.lineNumber} ${e.message}`);
  });
  win.loadFile('index.html');
  if (SHOT) win.webContents.once('did-finish-load', shoot);
}

async function shoot() {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  await wait(Number(process.env.COMMONPLACE_SHOT_WAIT) || 1500);
  if (process.env.COMMONPLACE_SHOT_JS) {
    try {
      const r = await win.webContents.executeJavaScript(process.env.COMMONPLACE_SHOT_JS);
      if (r !== undefined) console.log('shot js:', r);
    } catch (err) { console.error('shot js:', err.message); }
    await wait(1200);
  }
  const b = win.getBounds(), m = 24;
  execFile('/usr/sbin/screencapture', ['-x', `-R${b.x - m},${b.y - m},${b.width + 2 * m},${b.height + 2 * m}`, path.resolve(SHOT)], err => {
    if (err) console.error('shot:', err.message);
    app.quit();
  });
}

if (!SHOT && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return createWindow();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    loadLibrary();
    createWindow();
    if (L.pending(lib).length || L.unsorted(lib).length || L.unfound(lib).length) sortAll();      // pick up where a quit left off
    backUpAway();
    syncIfDue();
    setInterval(syncIfDue, 30 * 60e3);
    app.on('browser-window-focus', syncIfDue);
  });
  app.on('activate', () => { if (app.isReady() && !win) createWindow(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
