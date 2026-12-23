// Reads the reader's shelves from StoryGraph's own pages, since it has no API.
// It only ever loads pages. A list is handed over only when it is whole: every
// page was read and the count agrees with the one on their profile.

const { BrowserWindow } = require('electron');
const A = require('./account');

const PACE = 250;                 // between pages, to go easy on the site
const PATIENCE = 20000;           // for one page
const TRIES = [1000, 4000];       // waits before trying a page again
const MOST = 400;                 // pages in one list

class Trouble extends Error { constructor(kind, message) { super(message); this.kind = kind; } }
const SAY = {
  offline: 'Couldn’t reach StoryGraph. Check your connection.',
  signedout: 'StoryGraph signed you out.',
  busy: 'StoryGraph isn’t answering properly right now. Try again in a while.',
  layout: 'StoryGraph’s pages have changed, so Commonplace can’t read them until it’s updated.',
  partial: 'StoryGraph sent an incomplete list.',
};
const trouble = kind => new Trouble(kind, SAY[kind]);

// Runs inside the page: fetches one address and picks out what is on it.
async function look(address, kind, page, patience) {
  let r, html;
  try {
    r = await fetch(address, { credentials: 'same-origin', headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(patience) });
    html = await r.text();
  } catch (e) { return { failed: e.name === 'TimeoutError' ? 'busy' : 'offline' }; }
  if (new URL(r.url).pathname.startsWith('/users/')) return { failed: 'signedout' };
  if (!r.ok) return { failed: r.status === 401 ? 'signedout' : r.status === 404 ? 'layout' : 'busy' };
  const d = new DOMParser().parseFromString(html, 'text/html');
  const flat = x => (x?.textContent || '').replace(/\s+/g, ' ').trim();
  const link = d.querySelector(`a[href*="page=${page + 1}"]`);
  const out = { items: [], more: !!link && new RegExp(`[?&]page=${page + 1}(&|$)`).test(link.getAttribute('href')) };

  if (kind === 'profile') {
    const t = flat(d.body), n = re => { const m = t.match(re); return m ? +m[1].replace(/[,.\s]/g, '') : null; };
    return { ...out, who: !!d.querySelector('a[href^="/profile/"]'), toRead: n(/To-Read Pile \(([\d,.]+)\)/i), reading: n(/Currently Reading \(([\d,.]+)\)/i), read: n(/([\d,.]+) Books?\b/i) };
  }
  if (kind === 'reviews') {
    for (const x of d.querySelectorAll('.review-explanation')) {
      let box = x; while (box && !box.querySelector('a[href^="/books/"]')) box = box.parentElement;
      const sg = box?.querySelector('a[href^="/books/"]').getAttribute('href').split('/')[2];
      x.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
      x.querySelectorAll('div, p, li, blockquote, h1, pre').forEach(b => b.append('\n'));
      out.items.push({ sg, text: x.textContent.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim() });
    }
    return out;
  }
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  for (const p of d.querySelectorAll('.book-pane[data-book-id]')) {
    const h = p.querySelector('h3'), dates = new Map();
    for (const a of p.querySelectorAll('a[href*="read-instance"], a[href*="read_instance"]')) {
      const m = flat(a).match(/Finished ([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4})/), mon = m ? months.indexOf(m[1].toLowerCase()) : -1;
      dates.set(a.getAttribute('href'), mon < 0 ? null : `${m[3]}-${String(mon + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`);
    }
    const stars = parseFloat(flat(p.querySelector('a[href^="/reviews/"]')?.previousElementSibling));
    out.items.push({ sg: p.dataset.bookId, title: flat(h?.querySelector('a[href^="/books/"]')), author: flat(h?.querySelector('a[href^="/authors/"]') || p.querySelector('a[href^="/authors/"]')), dates: [...dates], paused: !!p.closest('.paused-books-panes'), rating: stars > 0 && stars <= 5 ? stars : null });
  }
  return out;
}

const wait = (ms, signal) => new Promise((ok, no) => {
  if (signal.aborted) return no(trouble('stopped'));
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  const stop = () => { clearTimeout(t); no(trouble('stopped')); };
  signal.addEventListener('abort', stop, { once: true });
});

// Resolves to { toRead, read, trouble }. A list that couldn't be read whole is
// null, and trouble says why. Throws a Trouble when nothing could be read.
async function readShelf({ signal, onStep = () => {} }) {
  const win = new BrowserWindow({ show: false, webPreferences: { session: await A.open(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const until = work => new Promise((ok, no) => {
    const stop = () => no(trouble('stopped'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(ok, no).finally(() => signal.removeEventListener('abort', stop));
  });
  try {
    // Any light page of theirs will do, so that later requests come from the site itself.
    const late = setTimeout(() => { if (!win.isDestroyed()) win.webContents.stop(); }, PATIENCE);
    try { await until(win.loadURL(A.SITE + '/contact-us')); } catch (err) { throw err instanceof Trouble ? err : trouble('offline'); } finally { clearTimeout(late); }
    const who = await until(win.webContents.executeJavaScript(A.WHO)).catch(err => { throw err instanceof Trouble ? err : trouble('layout'); });
    if (!who) {
      // Signed out, or not StoryGraph's usual page at all?
      const known = await win.webContents.executeJavaScript(`!!document.querySelector('a[href*="/users/sign_in"], form[action*="/users/sign_in"]')`).catch(() => false);
      throw trouble(known ? 'signedout' : 'busy');
    }
    const name = encodeURIComponent(who);

    const page = async (address, kind, n) => {
      for (let i = 0; ; i++) {
        const r = await until(win.webContents.executeJavaScript(`(${look})(${JSON.stringify(address)}, ${JSON.stringify(kind)}, ${n}, ${PATIENCE})`)).catch(err => { throw err instanceof Trouble ? err : trouble('layout'); });
        if (!r.failed) return r;
        if (r.failed === 'signedout' || r.failed === 'layout' || i >= TRIES.length) throw trouble(r.failed);
        await wait(TRIES[i], signal);
      }
    };
    const all = async (path, kind, total) => {
      const items = [];
      for (let n = 1; ; n++) {
        const r = await page(`${path}/${name}${n > 1 ? `?page=${n}` : ''}`, kind, n);
        items.push(...r.items);
        onStep(n);
        if (n === 1 && !r.items.length && total) throw trouble('layout');
        if (!r.more) break;
        if (!r.items.length || n >= MOST) throw trouble('partial');
        await wait(PACE, signal);
      }
      return items;
    };
    // Books can move while the pages are being read, so a count that is off gets one more go.
    const whole = async (path, kind, total, count) => {
      for (let i = 0; ; i++) {
        const items = await all(path, kind, total);
        if (items.some(b => !b.sg || !b.title)) throw trouble('layout');
        if (total === null || count(items) >= total) return items;
        if (i) throw trouble('partial');
        await wait(1500, signal);
      }
    };
    const distinct = items => new Set(items.map(b => b.sg)).size;

    onStep('list');
    const sums = await page(`/profile/${name}`, 'profile', 1);
    if (sums.toRead === null && sums.read === null) throw trouble('layout');
    const out = { toRead: null, read: null, trouble: null };
    const attempt = async work => { try { return await work(); } catch (err) { if (!(err instanceof Trouble) || ['stopped', 'signedout', 'offline'].includes(err.kind)) throw err; out.trouble = err; return null; } };

    // Two at a time: the pile, and the finished books with their reviews.
    const first = attempt(async () => {
      const pile = sums.toRead === 0 ? [] : await whole('/to-read', 'books', sums.toRead, distinct);
      // A book being read has left the pile, but keeps its place on the map.
      const now = sums.reading === 0 ? [] : await whole('/currently-reading', 'books', sums.reading, distinct);
      return [...now.map(b => ({ ...b, reading: b.paused ? 'paused' : 'now' })), ...pile].map(({ sg, title, author, reading }) => ({ sg, title, author, reading }));
    });

    const second = attempt(async () => {
      const panes = sums.read === 0 ? [] : await whole('/books-read', 'books', sums.read, items => items.length);
      const books = new Map();
      for (const p of panes) {                               // a book read twice is there twice, each time with only its latest date
        const b = books.get(p.sg) || books.set(p.sg, { sg: p.sg, title: p.title, author: p.author, times: 0, reads: new Map() }).get(p.sg);
        b.times++;
        for (const [id, date] of p.dates.length ? p.dates : [['none', null]]) b.reads.set(id, { id, date, rating: p.rating });
      }
      const said = panes.length ? await attempt(() => all('/user_reviews', 'reviews', 0)) : [];
      const words = new Map();
      for (const r of said || []) if (r.sg && r.text) words.set(r.sg, words.has(r.sg) && words.get(r.sg) !== r.text ? `${words.get(r.sg)}\n\n${r.text}` : r.text);
      // With no word on the reviews, the ones already here are left as they are.
      return [...books.values()].map(b => ({ ...b, reads: [...b.reads.values()], review: said ? words.get(b.sg) || '' : null }));
    });
    [out.toRead, out.read] = await Promise.all([first, second]);
    if (!out.toRead && !out.read) throw out.trouble;
    return out;
  } finally {
    await A.keep().catch(err => console.error('storygraph: keep:', err.message));
    if (!win.isDestroyed()) win.destroy();
  }
}

module.exports = { readShelf, Trouble };
