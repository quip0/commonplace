// A stand-in for StoryGraph with just enough of its markup, for trying out what
// happens when things go wrong. Usage: node scripts/fake-storygraph.js PORT MODE
// MODE: ok, reading (two books started, one of them read before, and one paused), signedout, busy, flaky, layout, short, slow, noread, empty, or a
// redesign: newlook (no familiar classes, new addresses), nocounts (familiar, but
// no totals), blind (neither), extras (a new look that also suggests other books)
const http = require('http');
const [port, mode = 'ok'] = process.argv.slice(2);
const PILE = 25, READ = 12, PER = 10, hits = {};
const id = (k, i) => `${k}-${String(i).padStart(4, '0')}`;
const who = '<a href="/profile/reader">Profile</a>';
const list = (n, page, make, path) => { const a = []; for (let i = (page - 1) * PER; i < Math.min(n, page * PER); i++) a.push(make(i)); return a.join('') + (page * PER < n ? `<a href="${path}/reader?page=${page + 1}">Next</a>` : ''); };
const pane = (k, extra = () => '') => i => `<div class="book-pane" data-book-id="${id(k, i)}"><h3><a href="/books/${id(k, i)}">${k} title ${i}</a><p><a href="/authors/x">Writer ${k}${i}</a></p></h3>${extra(i)}</div>`;
http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x'), page = +(u.searchParams.get('page') || 1), [, at] = u.pathname.split('/');
  hits[q.url] = (hits[q.url] || 0) + 1;
  const send = (body, code = 200) => { s.writeHead(code, { 'Content-Type': 'text/html' }); s.end(`<!doctype html><body>${body}`); };
  if (mode === 'slow' && at !== 'contact-us') return;                                  // never answers
  if (mode === 'signedout') return at === 'contact-us' ? send('<a href="/users/sign_in">Sign in</a>') : at === 'users' ? send('<form></form>') : (s.writeHead(302, { Location: '/users/sign_in' }), s.end());
  if (at === 'contact-us' || at === '' || at === 'users') return send(who);
  if (mode === 'busy') return send('down', 503);
  if (mode === 'flaky' && hits[q.url] === 1) return send('hiccup', 502);
  if (mode === 'noread' && at === 'books-read') return send('down', 500);
  const n = mode === 'empty' ? 0 : PILE;
  if (at === 'profile' && (mode === 'nocounts' || mode === 'blind')) return send(`${who} <a href="/journal">Journal</a>`);
  if (at === 'profile' && (mode === 'newlook' || mode === 'extras')) return send(`${who} <a href="/shelf-done/reader">${READ} Books</a> <a href="/shelf-words/reader">Reviews</a> Currently Reading (0) <a href="/shelf-tbr/reader">To-Read Pile (${n})</a>`);
  if (at === 'profile') return send(`${who} 0 Streak ${READ} Books 4 This Year Currently Reading (${mode === 'reading' ? 3 : 0}) To-Read Pile (${n})`);
  if (mode === 'nocounts' && at === 'currently-reading') return send(who, 404);
  if (['newlook', 'extras', 'blind'].includes(mode)) {
    const card = (k, more = () => '') => i => `<li class="zx9"><section><a href="/books/${id(k, i)}"><img alt="${k} title ${i} by Writer ${k}${i}"></a><div><a href="/books/${id(k, i)}">${k} title ${i}</a> by <a href="/authors/x">Writer ${k}${i}</a></div>${more(i)}</section></li>`;
    if (at === 'shelf-tbr') return send(who + '<ul>' + list(n, page, card('pile'), '/shelf-tbr') + (mode === 'extras' ? card('advert')(page) : '') + '</ul>');
    if (at === 'shelf-done') return send(who + '<ul>' + list(READ, page, card('read', i => `<p aria-label="Rated 4.5 out of 5">x</p><em>Finished March ${i + 1}, 2025</em>`), '/shelf-done') + '</ul>');
    if (at === 'shelf-words') return send(who + '<ul>' + list(READ, page, card('read', i => `<a href="/reviews/r${i}">Open</a><blockquote>What I thought of number ${i}, at some length.</blockquote>`), '/shelf-words') + '</ul>');
    if (mode === 'blind' && at === 'to-read') return send(who + '<ul>' + list(n, page, card('pile'), '/to-read') + '</ul>');
    return send(who, 404);
  }
  if (mode === 'layout') return send(`${who}<main>Something new</main>`);
  if (at === 'currently-reading') return send(who + pane('now')(0) + pane('read')(3) + `<div class="paused-books-panes">${pane('now')(1)}</div>`);
  if (at === 'to-read') return send(who + list(mode === 'short' ? 14 : n, page, pane('pile'), '/to-read'));
  if (at === 'books-read') return send(who + list(READ, page, pane('read', i => `<span>4.5</span><a href="/reviews/r${i}">See review</a><a href="/edit-read-instance-from-book?read_instance_id=${i}">Finished Mar ${i + 1}, 2025 Click</a>`), '/books-read'));
  if (at === 'user_reviews') return send(who + list(READ, page, i => `<div><a href="/books/${id('read', i)}">b</a><div><div class="review-explanation"><div>Line one ${i}<br><br>Line two</div></div></div></div>`, '/user_reviews'));
  send('no', 404);
}).listen(+port, '127.0.0.1');
