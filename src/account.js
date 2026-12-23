// The reader's StoryGraph sign-in. They sign in by hand in StoryGraph's own
// page; nothing here reads the form. StoryGraph's sign-in ends when an app
// quits, so its cookies are kept in a file, encrypted with a key that macOS
// holds in the Keychain, and put back at the next launch.

const { BrowserWindow, app, safeStorage, session } = require('electron');
const fs = require('fs');
const path = require('path');

const SITE = process.env.COMMONPLACE_STORYGRAPH || 'https://app.thestorygraph.com';     // a stand-in, for tests
const folder = () => path.join(app.getPath('userData'), 'storygraph');
const vault = () => path.join(folder(), 'sign-in');
const ours = url => { try { return new URL(url).origin === SITE; } catch { return false; } };

let ses = null;
let asking = null;           // the open sign-in window

async function open() {
  if (ses) return ses;
  fs.mkdirSync(folder(), { recursive: true, mode: 0o700 });
  const s = session.fromPath(folder());
  // Says it is Electron, but not which app.
  s.setUserAgent(s.getUserAgent().split(' ').filter(x => /^(Mozilla|AppleWebKit|Chrome|Safari|Electron)\//.test(x) || !x.includes('/')).join(' '));
  s.setPermissionRequestHandler((_w, _p, done) => done(false));
  s.on('will-download', e => e.preventDefault());
  let kept = [];
  try { const opened = await safeStorage.decryptStringAsync(fs.readFileSync(vault())); kept = JSON.parse(opened.result ?? opened); } catch { /* none, or no longer readable: sign in again */ }
  const now = Date.now() / 1000;
  for (const c of Array.isArray(kept) ? kept : []) {
    if (c.expirationDate && c.expirationDate < now) continue;
    const { name, value, path: at, secure, httpOnly, sameSite, expirationDate, hostOnly, domain } = c;
    await s.cookies.set({ url: SITE, name, value, path: at, secure, httpOnly, sameSite, expirationDate, ...(hostOnly ? {} : { domain }) }).catch(() => {});
  }
  return ses = s;
}

// StoryGraph renews the sign-in as it is used, so this runs after every visit.
async function keep() {
  if (!ses || !await safeStorage.isAsyncEncryptionAvailable()) return false;
  const cookies = await ses.cookies.get({ url: SITE });
  fs.writeFileSync(vault() + '.tmp', await safeStorage.encryptStringAsync(JSON.stringify(cookies)), { mode: 0o600 });
  fs.renameSync(vault() + '.tmp', vault());
  return true;
}

async function forget() {
  asking?.destroy();
  const s = await open();
  await s.clearStorageData();
  fs.rmSync(vault(), { force: true });
}

// Whose page this is, or null when signed out.
const WHO = `(document.querySelector('a[href^="/profile/"]')?.getAttribute('href') || '').split('/')[2] || null`;

// Shows StoryGraph's sign-in page. Resolves to the reader's name there, or
// null if they close the window.
async function signIn(parent) {
  if (asking) { asking.focus(); return null; }
  const s = await open();
  const win = asking = new BrowserWindow({
    width: 520, height: 760, title: 'Sign in to StoryGraph', backgroundColor: '#ffffff', ...(parent && { parent }),
    webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!ours(url)) e.preventDefault(); });
  return new Promise((resolve, reject) => {
    let done = false;
    const end = (fn, value) => { if (done) return; done = true; clearInterval(timer); asking = null; if (!win.isDestroyed()) win.destroy(); fn(value); };
    win.on('closed', () => end(resolve, null));
    const timer = setInterval(async () => {
      if (done || win.webContents.isLoading() || !ours(win.webContents.getURL())) return;
      const who = await win.webContents.executeJavaScript(WHO).catch(() => null);
      if (who && !done) { await keep().catch(() => {}); end(resolve, who); }
    }, 700);
    win.loadURL(SITE + '/users/sign_in').catch(err => { if (err.code !== 'ERR_ABORTED') end(reject, err); });
  });
}

module.exports = { SITE, WHO, open, keep, forget, signIn };
