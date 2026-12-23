import { BookMap } from './map.js';
import { lens } from './lens.js';
import { findPath } from './path.mjs';
import { assign, rgb } from './color.mjs';
import { morph } from './morph.js';

const $ = id => document.getElementById(id);
const dock = $('dock'), panel = $('panel'), find = $('find'), lines = $('lines'), results = $('results'), status = $('status');

function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter(c => c !== null && c !== undefined && c !== ''));
  return el;
}
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

let state = { lib: { books: [], topics: [], links: [], ties: [], next: [] }, reading: [], seeking: false, asking: false, problem: '', story: {} };
let selected = null;
let behind = null;         // the path or answer an open book was reached from
let joining = null;        // the book a path is being drawn from
let talk = [];             // questions and answers so far: [{ question, answer, books }]
let unseen = false;        // an answer came while something else was open

const answer = () => talk.at(-1);
const ends = id => (id?.startsWith('path:') ? id.slice(5).split('>') : null);
let editing = false;       // the open panel's names and subjects can be changed
let adding = '';           // a new subject waiting for its main branch
let again = false;         // an empty row for another reading is showing
let whole = false;         // every to-read book here is listed, not only the first few
let stale = false;         // an update arrived while something was being typed

const lib = () => state.lib;
// Books StoryGraph says are started: 'now' or 'paused'. Some aren't on the map yet, some are being read again.
const started = how => { const l = lib(); return [...l.next, ...l.books, ...(l.waiting || [])].filter(b => b.reading === how); };
const stage = b => (b.reading === 'now' ? 'Reading now' : b.reading ? 'Paused' : 'To read');
const loadPlaces = () => { try { return JSON.parse(localStorage.getItem('places')) || {}; } catch { return {}; } };

// ---------- colour ----------

let colors = {};
try { colors = JSON.parse(localStorage.getItem('colors')) || {}; } catch { /* start again */ }

function chooseColors() {
  const l = lib();
  if (!l.topics.length) return;
  colors = assign([...new Set([...l.topics, ...l.next.flatMap(n => n.topics)].map(t => t.branch))], colors);
  localStorage.setItem('colors', JSON.stringify(colors));
}
function branchOf(id) {
  const l = lib();
  if (id?.startsWith('branch:')) return id.slice(7);
  if (id?.startsWith('new:')) return id.slice(4);
  const next = l.next.find(n => n.id === id);
  if (next) return next.topics[0].branch;
  const topic = l.links.find(x => x.book === id && x.main)?.topic || id;
  return l.topics.find(t => t.id === topic)?.branch;
}
const tint = (el, id) => { const c = colors[branchOf(id)]; if (c) el.style.setProperty('--c', c); else el.style.removeProperty('--c'); return el; };

const map = new BookMap($('map'), {
  onSelect: id => choose(id),
  onTouch: branch => markKey(branch),
  colorOf: branch => (colors[branch] ? rgb(colors[branch]) : null),
  booksOf: id => (id === 'answer' ? answer()?.books.map(b => b.book) : ends(id) && (findPath(lib(), ...ends(id)) || []).map(s => s.book)),
  onSettle: places => localStorage.setItem('places', JSON.stringify(places)),
});
lens(panel, { bezel: 26, scale: 70 });
morph(dock, { watch: results, done: lens(dock, { bezel: 16, scale: 44, blur: 3 }) });
morph($('key'));

function render() {
  chooseColors();
  map.setData(lib(), state.reading, loadPlaces());
  if (selected && !map.byId.has(selected) && !map.topics.has(selected) && !map.branches.has(selected) && !map.ghosts.has(selected)
    && selected !== 'pile' && !(selected === 'answer' && answer()) && !ends(selected)?.every(b => map.byId.has(b))) { selected = null; map.select(null); }
  renderPanel();
  renderStatus();
  renderKey();
  map.think(state.asking || state.seeking || state.reading.length > 0 || state.story.sorting > 0 || state.story.looking > 0);
  if (timing) { if (new Set(finishes()).size < 2) closeDock(); else { span(); moveTo(at); } }     // a date may have changed
}

// ---------- colour key ----------

// Open until it is first folded away; after that it stays as it was left.
let keyOpen = localStorage.getItem('key') !== 'closed';

function renderKey() {
  const l = lib(), list = $('key-list'), toggle = $('key-toggle');
  const homes = new Map(l.topics.map(t => [t.branch, 0]));          // most books first
  for (const x of l.links) if (x.main) { const b = l.topics.find(t => t.id === x.topic).branch; homes.set(b, homes.get(b) + 1); }
  const branches = [...homes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  $('key').hidden = !branches.length;
  list.hidden = !keyOpen;
  map.setInset({ left: keyOpen && branches.length && innerWidth > 900 ? 204 : 0 });      // the map makes room for it
  $('key').classList.toggle('glass', keyOpen);
  toggle.setAttribute('aria-expanded', keyOpen);
  toggle.replaceChildren(...(keyOpen ? ['Hide colours'] : [...branches.map(([b]) => tint(h('i'), 'branch:' + b)), h('span', { textContent: 'Colours' })]));
  list.replaceChildren(
    h('p', { textContent: 'Each colour is a main branch. A book shows the colour of the branch it mostly belongs to when you point at it or open it.' }),
    ...branches.map(([b]) => {
      const point = on => () => { map.hint = on ? 'branch:' + b : null; };
      const row = h('button', { onclick: () => open('branch:' + b), onpointerenter: point(true), onpointerleave: point(false), onfocus: point(true), onblur: point(false) },
        h('i', { className: 'dot' }), b);
      row.dataset.branch = b;
      return tint(row, 'branch:' + b);
    }));
}
function markKey(branch) { for (const row of $('key-list').querySelectorAll('button')) row.classList.toggle('on', row.dataset.branch === branch); }
$('key-toggle').onclick = () => {
  keyOpen = !keyOpen;
  localStorage.setItem('key', keyOpen ? 'open' : 'closed');
  $('key').classList.add('turning');                       // only now, not on every update
  setTimeout(() => $('key').classList.remove('turning'), 900);
  map.hint = null;
  renderKey();
};

// ---------- panel ----------

const RELATION = {
  extends: ['Extends', 'Extended by'], challenges: ['Challenges', 'Challenged by'],
  influenced: ['Influenced', 'Influenced by'], echoes: ['Echoes', 'Echoes'],
};
const year = y => (y === null ? '' : y < 0 ? `${-y} BCE` : y < 1000 ? `${y} CE` : String(y));

// A dot was clicked or a search result picked.
function choose(id) {
  if (joining && map.byId.has(id) && id !== joining) open(`path:${joining}>${id}`); else open(id);
}

function open(id) {
  if (!id || id === 'answer' || ends(id)) behind = null;
  else if (id === 'pile') behind = null;
  else if (selected === 'answer' || selected === 'pile' || ends(selected)) behind = selected;
  whole = false;
  if (id === 'answer') unseen = false;
  selected = id;
  editing = again = false; adding = null;
  if (timing && id !== 'answer' && !ends(id) && !(map.byId.has(id) && map.gone(map.byId.get(id)))) pause(); else closeDock();   // the timeline stays under an open book
  renderPanel(true);
  renderStatus();
  map.showPile(id === 'pile');
  map.select(id === 'pile' ? null : id);
}

function item(id, name, isBook, detail, relation) {
  // Pointing at a book here finds its dot on the map.
  const point = on => () => { map.hint = on && map.byId.has(id) ? id : null; };
  return tint(h('button', { className: 'item', onclick: () => open(id), onpointerenter: point(true), onpointerleave: point(false) },
    relation && h('span', { className: 'rel', textContent: relation }),
    h('strong', { className: isBook ? 'book' : '' }, h('i', { className: 'dot' }), name),
    detail && h('span', { textContent: detail })), id);
}

function renderPanel(force) {
  const l = lib();
  const book = l.books.find(b => b.id === selected);
  const topic = l.topics.find(t => t.id === selected);
  const branch = selected?.startsWith('branch:') && l.topics.some(t => 'branch:' + t.branch === selected) ? selected.slice(7) : null;
  const ghost = l.next.find(n => n.id === selected);
  const set = selected === 'answer' || selected === 'pile' || !!ends(selected);
  const show = !!(book || topic || branch || ghost || set);
  const same = panel.dataset.id === selected;
  const scroll = same ? panel.scrollTop : 0;
  panel.dataset.id = selected || '';
  panel.hidden = !show;
  tint(panel, selected);
  document.body.classList.toggle('reading-panel', show);
  map.setInset(!show ? { right: 0, bottom: 0 } : innerWidth > 760 ? { right: 344, bottom: 0 } : { right: 0, bottom: innerHeight * .46 });
  if (!show) return;
  // Never pull a field out from under someone using it.
  if (!force && same && panel.contains(document.activeElement) && document.activeElement.matches('input')) { stale = true; return; }
  stale = false;

  const title = id => l.books.find(b => b.id === id).title;
  if (set) {
    panel.replaceChildren(...(selected === 'pile' ? pilePanel() : selected === 'answer' ? answerPanel(answer()) : pathPanel(...ends(selected))));
  } else if (book) {
    const links = l.links.filter(x => x.book === book.id).sort((a, b) => b.main - a.main);
    const ties = l.ties.filter(t => t.a === book.id || t.b === book.id);
    const note = book.status === 'pending' ? 'Waiting to be read.'
      : book.status === 'unknown' ? 'Claude didn’t recognise this one. Remove it and add it again with the author’s name, or choose its subjects yourself.' : book.gist;
    panel.replaceChildren(
      h('h1', { textContent: book.title }),
      h('p', { className: 'by', textContent: [book.author, year(book.year), book.reading === 'now' ? 'reading again' : book.reading ? 'paused' : ''].filter(Boolean).join(', ') }),
      h('p', { className: 'gist', textContent: note }),
      readings(book),
      book.review ? review(book.review) : '',
      ties.length ? h('section', {}, ...ties.map(t => {
        const from = t.a === book.id;
        const other = from ? t.b : t.a;
        return item(other, title(other), true, t.why, RELATION[t.kind][from ? 0 : 1]);
      })) : '',
      book.status === 'pending' ? '' : subjects(book, links),
      book.status === 'mapped' ? onward(n => n.from.some(f => f.book === book.id)) : '',
      book.status === 'mapped' ? h('button', { className: 'small', textContent: 'Path to another book', onclick: () => startPath(book.id) }) : '',
      removeButton(book));
  } else if (ghost) {
    panel.replaceChildren(...suggestion(ghost));
  } else if (editing) {
    panel.replaceChildren(renameForm(topic, branch));
  } else if (topic) {
    const links = l.links.filter(x => x.topic === topic.id).sort((a, b) => b.main - a.main);
    panel.replaceChildren(
      h('h1', { className: 'topic', textContent: topic.name }),
      h('p', { className: 'by' }, h('button', { textContent: topic.branch, onclick: () => open('branch:' + topic.branch) })),
      h('section', {}, ...links.map(x => item(x.book, title(x.book), true, x.how))),
      onward(n => n.topics.some(t => t.name === topic.name)),
      h('footer', {}, editButton()));
  } else {
    const subs = l.topics.filter(t => t.branch === branch).map(t => ({ ...t, n: l.links.filter(x => x.topic === t.id).length })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
    panel.replaceChildren(
      h('h1', { className: 'topic', textContent: branch }),
      h('p', { className: 'by', textContent: plural(new Set(l.links.filter(x => subs.some(t => t.id === x.topic)).map(x => x.book)).size, 'book') }),
      h('section', {}, ...subs.map(t => item(t.id, t.name, false, plural(t.n, 'book')))),
      onward(n => n.topics.some(t => t.branch === branch)),
      h('footer', {}, editButton()));
  }
  if (behind) panel.prepend(h('button', { className: 'back', textContent: behind === 'answer' ? 'Back to the answer' : behind === 'pile' ? 'Back to your to-read list' : 'Back to the path', onclick: () => open(behind) }));
  // What is new comes up in order; an update to what is already open just changes.
  panel.classList.toggle('enter', !same);
  if (!same) [...panel.children].forEach((el, i) => el.style.setProperty('--i', Math.min(i, 8)));
  panel.scrollTop = scroll;
}

// ---------- paths ----------

function startPath(id) {
  openFind();
  joining = map.anchor = id;
  find.placeholder = 'Path to which book? Type it, or click its dot';
}

function pathPanel(from, to) {
  const l = lib(), steps = findPath(l, from, to);
  const title = id => l.books.find(b => b.id === id).title;
  const again = h('button', { className: 'small', textContent: 'Path to a different book', onclick: () => startPath(from) });
  if (!steps) {
    return [h('h1', { className: 'question', textContent: `Nothing joins ${title(from)} and ${title(to)} yet` }),
      h('p', { className: 'gist', textContent: 'They share no subject, and no chain of other books runs between them.' }),
      h('div', { className: 'acts' }, h('button', { textContent: 'Find a book that would', onclick: () => { open(null); commonplace.next({ curious: `Books that would join “${title(from)}” and “${title(to)}”, with both in from` }); } })),
      h('section', {}, item(from, title(from), true), item(to, title(to), true), again)];
  }
  const joint = ({ tie, topic, branch }, before) => {
    if (tie) return h('div', { className: 'step' }, h('span', { textContent: `${RELATION[tie.kind][tie.a === before ? 0 : 1]}. ` }), tie.why);
    const t = topic && l.topics.find(t => t.id === topic);
    return h('div', { className: 'step' }, t ? 'Both in ' : 'Both under ', h('button', { textContent: t ? t.name : branch, onclick: () => open(t ? t.id : 'branch:' + branch) }));
  };
  const run = (el, a, b) => { el.style.setProperty('--c1', colors[branchOf(a)]); el.style.setProperty('--c2', colors[branchOf(b)]); return el; };
  const n = steps.length - 1;
  return [h('h1', { className: 'question', textContent: `From ${title(from)} to ${title(to)}` }),
    h('p', { className: 'by', textContent: n === 1 ? 'Joined directly' : plural(n, 'step') }),
    h('section', {}, ...steps.flatMap((s, i) => [i ? run(joint(s.via, steps[i - 1].book), steps[i - 1].book, s.book) : '', item(s.book, title(s.book), true)]), again)];
}

// ---------- questions ----------

async function askLibrary(question, before = []) {
  const from = selected;
  const said = await commonplace.ask(question, before.map(({ question, answer }) => ({ question, answer })));
  if (!said) return;
  talk = [...before, { question, ...said }];
  // Don't pull someone away from what they have since opened.
  if (selected === from && !dock.classList.contains('open')) open('answer');
  else { unseen = true; renderStatus(); }
}

function answerPanel({ question, answer, books }) {
  const l = lib();
  const more = h('input', { type: 'text', placeholder: 'Ask a follow-up', maxLength: 1000, autocomplete: 'off', disabled: state.asking });
  more.setAttribute('aria-label', 'Follow-up question');
  if (state.asking) more.placeholder = 'Thinking…';
  const form = h('form', {}, more);
  form.onsubmit = e => { e.preventDefault(); const q = more.value.trim(); if (q) { more.blur(); askLibrary(q, talk); } };
  const all = [...l.books, ...l.next], here = books.filter(b => all.some(x => x.id === b.book));
  return [h('h1', { className: 'question', textContent: question }),
    h('p', { className: 'answer', textContent: answer }),
    here.length ? h('section', {}, ...here.map(b => item(b.book, all.find(x => x.id === b.book).title, true, b.why, l.next.some(n => n.id === b.book) ? stage(all.find(x => x.id === b.book)) : ''))) : '',
    h('section', {}, form)];
}

const edit = (what, ...args) => commonplace.edit(what, ...args);
const setEditing = on => { editing = on; adding = ''; renderPanel(true); };
const editButton = () => h('button', { textContent: 'Edit', onclick: () => setEditing(true) });

// Suggestions that grow from what is open, and the way to ask for more.
function onward(here) {
  const near = lib().next.filter(here), now = near.filter(n => n.reading === 'now'), all = near.filter(n => n.reading !== 'now'), found = all.filter(n => !n.sg || n.pick), pile = all.filter(n => n.sg && !n.pick), few = whole ? pile : pile.slice(0, 5);
  return h('section', { className: 'onward' },
    ...now.map((n, i) => item(n.id, n.title, true, n.author, i ? '' : 'Reading now')),
    ...found.map((n, i) => item(n.id, n.title, true, n.author, i ? '' : 'Read next')),
    state.seeking ? h('p', { className: 'small', textContent: 'Looking for what’s next…' })
      : h('button', { className: 'small', textContent: found.length ? 'Look again from here' : 'Where next from here?', onclick: () => commonplace.next({ from: selected }) }),
    ...few.map((n, i) => item(n.id, n.title, true, n.author, i ? '' : `On your to-read list${pile.length > 5 ? `, ${pile.length} books` : ''}`)),
    pile.length > few.length ? h('button', { className: 'small', textContent: `Show all ${pile.length}`, onclick: () => { whole = true; renderPanel(true); } }) : '');
}

function suggestion(n) {
  const l = lib();
  const act = (label, fn, pressed) => { const b = h('button', { textContent: label, onclick: fn }); if (pressed !== undefined) b.setAttribute('aria-pressed', pressed); return b; };
  return [
    h('h1', { textContent: n.title }),
    h('p', { className: 'by', textContent: [n.author, year(n.year), n.reading === 'paused' ? 'paused' : n.reading ? 'reading now' : ''].filter(Boolean).join(', ') }),
    h('p', { className: 'gist', textContent: n.gist }),
    n.why ? h('p', { className: 'why', textContent: n.why }) : '',
    n.sg ? h('div', { className: 'acts' }, act('Open in StoryGraph', () => commonplace.visit(n.id))) : h('div', { className: 'acts' },
      act(n.saved ? 'Saved' : 'Save', () => edit('save', n.id, !n.saved), n.saved),
      act('I’ve read it', async () => { const id = await edit('take', n.id); if (id) open(id); }),
      act('Not for me', async () => { open(null); await edit('pass', n.id); }),
      act('Find in StoryGraph', () => commonplace.visit(n.id))),
    n.from.length ? h('section', {}, ...n.from.map(f => item(f.book, l.books.find(b => b.id === f.book).title, true, f.why, RELATION[f.kind][0]))) : '',
    h('section', {}, ...n.topics.map(t => {
      const known = l.topics.find(x => x.name === t.name);
      return known ? item(known.id, t.name, false, '', t.branch)
        : h('div', { className: 'item plain' }, h('span', { className: 'rel', textContent: t.branch }), h('strong', { textContent: t.name }), h('span', { textContent: 'New to your map' }));
    })),
  ];
}

// What the reader wrote about it, folded when it is long.
function review(words) {
  const p = h('p', { className: 'review', textContent: words });
  if (words.length < 320 && words.split('\n').length < 7) return p;
  p.classList.add('folded');
  const more = h('button', { className: 'small', textContent: 'Show all', onclick: () => { more.textContent = p.classList.toggle('folded') ? 'Show all' : 'Show less'; } });
  return h('div', {}, p, more);
}

// ---------- to read ----------

const ago = t => {
  const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return days === 0 ? `today at ${time}` : days === 1 ? `yesterday at ${time}` : d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
};

// How far the sync has got. It only sweeps until StoryGraph has said how much there is.
function syncBar() {
  const bar = h('progress', { className: 'sync' });
  bar.setAttribute('aria-label', 'Sync progress');
  if (state.story.progress !== null) bar.value = state.story.progress;
  return bar;
}

// The whole to-read pile by main branch, and the connection it comes through.
function pilePanel() {
  const l = lib(), { story } = state, pile = l.next.filter(n => n.sg && !n.reading), waiting = (l.waiting || []).filter(w => !w.reading), lost = waiting.filter(w => w.unknown);
  const now = started('now'), paused = started('paused');
  const act = (label, fn, off) => h('button', { textContent: label, onclick: fn, disabled: !!off });
  const title = h('h1', { className: 'topic', textContent: 'To read' });
  if (!story.on && !pile.length && !waiting.length && !now.length && !paused.length) return [title,
    h('p', { className: 'gist', textContent: 'Connect StoryGraph and your to-read list appears here, placed on your map by subject. Books you finish there come across too, with their dates, ratings and reviews.' }),
    h('p', { className: 'why', textContent: 'You sign in on StoryGraph’s own page. Commonplace never sees your password, and only reads your lists.' }),
    story.snag ? h('p', { className: 'why snag', textContent: story.snag.text }) : '',
    h('div', { className: 'acts' }, act('Sign in to StoryGraph', () => commonplace.connect()), act('Use an export file', () => commonplace.file()))];
  // One Claude hasn't placed has no dot to open, so it opens in StoryGraph.
  const under = (name, books) => (books.length ? h('section', {}, ...books.map((b, i) => (b.id ? item(b.id, b.title, true, b.author, i ? '' : name)
    : h('button', { className: 'item', title: 'Open in StoryGraph', onclick: () => commonplace.visit(b.sg) }, i ? '' : h('span', { className: 'rel', textContent: name }), h('strong', { className: 'book', textContent: b.title }), h('span', { textContent: b.author }))))) : '');
  const count = new Map();
  for (const n of pile) count.set(n.topics[0].branch, (count.get(n.topics[0].branch) || 0) + 1);
  const state_ = story.syncing ? 'Checking StoryGraph…' : !story.on ? 'Not connected to StoryGraph' : story.at ? `Synced ${ago(story.at)}${story.note ? `: ${story.note}` : ''}` : 'Not synced yet';
  return [title,
    h('p', { className: 'by', textContent: plural(pile.length + waiting.length, 'book') }),
    h('p', { className: 'why', textContent: state_ }),
    story.syncing ? syncBar() : '',
    story.snag ? h('p', { className: 'why snag', textContent: story.snag.text }) : '',
    h('div', { className: 'acts' }, !story.on || story.snag?.kind === 'signedout' ? act('Sign in to StoryGraph', () => commonplace.connect())
      : story.syncing ? act('Stop', () => commonplace.stop()) : act('Sync now', () => commonplace.sync()), !story.on || story.snag ? act('Use an export file', () => commonplace.file()) : ''),
    under('Reading now', now), under('Paused', paused),
    count.size ? h('section', {}, ...[...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([b, n]) => {
      const read = map.branches.get('branch:' + b)?.homes.length || 0, detail = `${n} to read, ${read || 'none'} read`;
      if (!read) return tint(h('div', { className: 'item plain' }, h('strong', {}, h('i', { className: 'dot' }), b), h('span', { textContent: detail })), 'new:' + b);
      const row = item('branch:' + b, b, false, detail), point = on => () => { map.hint = on ? 'branch:' + b : null; };
      row.onpointerenter = point(true); row.onpointerleave = point(false);
      return row;
    })) : '',
    waiting.length > lost.length ? h('p', { className: 'why', textContent: `${plural(waiting.length - lost.length, 'book')} still to be sorted.` }) : '',
    lost.length ? h('section', {}, h('p', { className: 'why', textContent: 'Not on the map, because Claude couldn’t find out enough about them:' }),
      ...lost.map(w => h('button', { className: 'item', title: 'Open in StoryGraph', onclick: () => commonplace.visit(w.sg) }, h('strong', { className: 'book', textContent: w.title }), h('span', { textContent: w.author })))) : '',
    story.on ? h('footer', {}, h('button', { textContent: 'Update from an export file', onclick: () => commonplace.file() })) : '',
    story.on ? h('footer', {}, h('button', { textContent: 'Disconnect StoryGraph', onclick: () => commonplace.disconnect() })) : ''];
}
$('pile-open').onclick = () => open('pile');

// When a book was finished and how it rated, once for each reading.
function readings(book) {
  const reads = book.reads || [];
  const rows = again || !reads.length ? [...reads, {}] : reads;
  return h('div', { className: 'reads' },
    ...rows.map((r, i) => {
      const value = h('output', {});
      const stars = h('input', { type: 'range', min: 0, max: 5, step: .25, value: r.rating || 0, className: 'stars' });
      stars.setAttribute('aria-label', 'Rating out of 5');
      const show = () => { stars.style.setProperty('--v', `${stars.value * 20}%`); value.textContent = +stars.value || 'Not rated'; stars.setAttribute('aria-valuetext', value.textContent); };
      stars.oninput = () => { stars.classList.add('lit'); show(); };
      stars.onchange = () => { setTimeout(() => stars.classList.remove('lit'), 1400); saveRead(book.id, i, { rating: +stars.value || null }); };
      show();
      const day = h('input', { type: 'date', value: r.date || '', max: new Date().toLocaleDateString('sv'), title: 'Date finished' });
      day.setAttribute('aria-label', 'Date finished');
      day.classList.toggle('none', !r.date);
      day.onchange = () => {
        if (day.validity.badInput || (day.value && (day.value < '1900' || day.value > day.max))) return;    // half typed
        day.classList.toggle('none', !day.value);
        saveRead(book.id, i, { date: day.value || null });
      };
      return h('div', {}, r.as && h('span', { className: 'as', textContent: r.as }), h('span', { className: 'rate' }, stars), value, day);
    }),
    reads.length && !again ? h('button', { textContent: 'Read it again', onclick: () => { again = true; renderPanel(true); } }) : '');
}
async function saveRead(id, i, change) {
  const book = lib().books.find(b => b.id === id);
  if (!book) return;
  const rows = [...(book.reads || [])];
  rows[i] = { ...rows[i], ...change };
  if (i === (book.reads || []).length) again = false;
  if (Object.values(change)[0]) map.splash([map.byId.get(id)]);
  book.reads = rows.filter(r => r.date || r.rating);       // here at once, so a second change builds on it
  const fewer = book.reads.length < rows.length;
  await edit('reads', id, book.reads);
  if (fewer) renderPanel(true);
}

// A book's subjects, its home first.
function subjects(book, links) {
  const l = lib();
  const topics = links.map(x => l.topics.find(t => t.id === x.topic));
  if (!editing) {
    return h('section', {}, ...topics.map(t => item(t.id, t.name, false, '', t.branch)),
      h('button', { className: 'small', textContent: topics.length ? 'Edit subjects' : 'Choose subjects', onclick: () => setEditing(true) }));
  }
  const set = async list => { adding = ''; await edit('topics', book.id, list); renderPanel(true); panel.querySelector('.pick input')?.focus(); };
  const keep = topics.map(t => ({ id: t.id }));
  const branches = branchNames();
  return h('section', { className: 'editing' },
    ...topics.map((t, i) => h('div', { className: 'row' },
      h('span', {}, h('span', { className: 'rel', textContent: t.branch }), h('strong', { textContent: t.name })),
      i ? h('button', { textContent: 'Make main', title: 'Group the book under this branch on the map', onclick: () => set([keep[i], ...keep.filter((_, k) => k !== i)]) })
        : topics.length > 1 ? h('em', { textContent: 'Main' }) : '',
      topics.length > 1 ? h('button', { textContent: 'Remove', onclick: () => set(keep.filter((_, k) => k !== i)) }) : '')),
    adding
      ? picker(`Main branch for “${adding}”`, q => named(branches, q, 'New main branch'), b => set([...keep, { branch: b, name: adding }]), true)
      : topics.length < 5 ? picker('Add a subject', q => (q ? named(l.topics.filter(t => !topics.includes(t)), q, 'New subject', topics) : []),
        t => { if (t.id) set([...keep, { id: t.id }]); else { adding = t; renderPanel(true); panel.querySelector('.pick input').focus(); } }) : '',
    h('button', { className: 'small', textContent: 'Done', onclick: () => setEditing(false) }));
}

const branchNames = () => [...new Set(lib().topics.map(t => t.branch))].sort((a, b) => a.localeCompare(b));

// Topics or branch names matching what is typed, then the offer to make a new one.
function named(all, q, fresh, taken = []) {
  const name = x => x.name || x, k = plain(q);
  const found = all.filter(x => plain(name(x)).includes(k)).sort((a, b) => plain(name(b)).startsWith(k) - plain(name(a)).startsWith(k));
  const exact = [...all, ...taken].some(x => plain(name(x)) === k);
  return [...found.map(x => ({ label: name(x), note: x.branch || '', value: x })), ...(q && !exact ? [{ label: `${fresh} “${q}”`, note: '', value: q }] : [])];
}

// A text field with its choices listed underneath.
function picker(label, options, pick, all) {
  const input = h('input', { type: 'text', placeholder: label, autocomplete: 'off', spellcheck: false });
  input.setAttribute('aria-label', label);
  const list = h('div', { className: 'choices' });
  let found = [], at = 0;
  const show = () => {
    found = options(input.value.replace(/\s+/g, ' ').trim()).slice(0, all ? 20 : 6);
    at = 0;
    list.replaceChildren(...found.map(o => h('button', { tabIndex: -1, onclick: () => pick(o.value) }, h('b', { textContent: o.label }), h('span', { textContent: o.note }))));
    mark();
  };
  const mark = () => [...list.children].forEach((b, i) => b.setAttribute('aria-selected', i === at));
  input.oninput = show;
  input.onkeydown = e => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && found.length) { e.preventDefault(); at = (at + step + found.length) % found.length; mark(); }
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (found[at]) pick(found[at].value); }
  };
  show();
  return h('div', { className: 'pick' }, input, list);
}

// Renames a subject or a main branch. Using a name that is taken joins the two.
function renameForm(topic, branch) {
  const l = lib(), old = topic ? topic.name : branch;
  const name = h('input', { type: 'text', value: old, maxLength: topic ? 60 : 40, autocomplete: 'off', spellcheck: false });
  let home = topic?.branch;
  const note = h('p', { className: 'note' });
  const twin = () => (topic ? l.topics.filter(t => t !== topic).map(t => t.name) : branchNames().filter(b => b !== branch)).find(n => plain(n) === plain(name.value.trim()));
  name.oninput = () => { const t = twin(); note.textContent = t ? `You already have “${t}”. Saving joins the two, and that can’t be undone.` : ''; };
  const homes = topic && h('div', { className: 'homes' }, ...branchNames().map(b => {
    const pickHome = h('button', { type: 'button', textContent: b, onclick: () => { home = b; own.value = ''; mark(); } });
    pickHome.dataset.home = b;
    return pickHome;
  }));
  const own = h('input', { type: 'text', placeholder: 'Or a new main branch', maxLength: 40, autocomplete: 'off', spellcheck: false });
  own.setAttribute('aria-label', 'New main branch');
  const mark = () => homes && [...homes.children].forEach(b => b.setAttribute('aria-pressed', b.dataset.home === home && !own.value.trim()));
  own.oninput = mark;
  mark();
  const form = h('form', { className: 'rename' },
    h('label', {}, topic ? 'Subject' : 'Main branch', name), note,
    topic ? h('p', { className: 'label', textContent: 'Main branch' }) : '', homes, topic ? own : '',
    h('footer', {}, h('button', { type: 'submit', textContent: 'Save' }), h('button', { type: 'button', textContent: 'Cancel', onclick: () => setEditing(false) })));
  form.onsubmit = async e => {
    e.preventDefault();
    if (!name.value.trim()) return name.focus();
    const now = await (topic ? edit('topic', topic.id, name.value, own.value.trim() || home) : edit('branch', branch, name.value));
    if (now && !topic && !colors[now]) colors[now] = colors[branch];      // a renamed branch keeps its colour
    if (now) open(topic ? now : 'branch:' + now);
  };
  setTimeout(() => { if (name.isConnected) name.select(); });
  return form;
}

panel.addEventListener('focusout', () => setTimeout(() => { if (stale) renderPanel(); }, 400));

function removeButton(book) {
  const b = h('button', { textContent: 'Remove book' });
  let sure = false;
  b.onclick = () => {
    if (sure) { open(null); commonplace.remove(book.id); return; }
    sure = true;
    b.textContent = 'Remove it for good?';
    b.onblur = () => { sure = false; b.textContent = 'Remove book'; };
  };
  return h('footer', {}, b);
}

// ---------- status ----------

function renderStatus() {
  const { books } = lib();
  const waiting = state.lib.books.filter(b => b.status === 'pending').length;
  const unsorted = (lib().waiting || []).filter(w => !w.unknown).length;
  const action = (label, fn) => h('button', { textContent: label, onclick: fn });
  const next = lib().next.filter(n => !n.sg || n.pick), fresh = next.filter(n => !n.saved).length, { story } = state;
  const undated = timing && books.filter(b => !b.reads?.some(r => r.date)).length;
  if (undated) status.replaceChildren(`${plural(undated, 'book')} with no date ${undated === 1 ? 'appears' : 'appear'} at the end.`);
  else if (state.asking) status.replaceChildren('Thinking… ', action('Stop', () => commonplace.stop()));
  else if (unseen) status.replaceChildren('Your answer is ready. ', action('Show', () => open('answer')));
  else if (state.seeking) status.replaceChildren('Looking for what’s next… ', action('Stop', () => commonplace.stop()));
  else if (state.reading.length) status.replaceChildren(`Reading ${plural(waiting, 'book')}… `, action('Stop', () => commonplace.stop()));
  else if (story.sorting) status.replaceChildren(`Sorting ${plural(story.sorting, 'to-read book')}… `, action('Stop', () => commonplace.stop()));
  else if (story.looking) status.replaceChildren(`Looking up ${plural(story.looking, 'book')} on the web… `, action('Stop', () => commonplace.stop()));
  else if (story.syncing) status.replaceChildren('Checking StoryGraph… ', action('Stop', () => commonplace.stop()), selected === 'pile' ? '' : syncBar());
  else if (state.problem) status.replaceChildren(state.problem + ' ', waiting || unsorted ? action('Try again', () => commonplace.read()) : '');
  else if (story.snag) status.replaceChildren(story.snag.text + ' ', story.snag.kind === 'signedout' ? action('Sign in', () => commonplace.connect()) : ['layout', 'unsure', 'file'].includes(story.snag.kind) ? action('Choose a file', () => commonplace.file()) : action('Try again', () => (story.on ? commonplace.sync() : commonplace.connect())));
  else if (unsorted) status.replaceChildren(`${plural(unsorted, 'to-read book')} to sort. `, action('Continue', () => commonplace.read()));
  else if (waiting) status.replaceChildren(`${plural(waiting, 'book')} waiting. `, action('Continue', () => commonplace.read()));
  else if (!books.length) status.replaceChildren('');
  else {
    // Left out beside an open panel, where the dock moves over and there is no room.
    const now = started('now'), one = now.length === 1 && now[0].id ? now[0] : null;
    status.replaceChildren(plural(books.length, 'book') + (next.length ? `, ${next.length} to read next` : ''), fresh ? ' ' : '', fresh ? action('Clear', () => edit('clear')) : '',
      ...(now.length && !selected ? ['. Reading ', action(one ? one.title : plural(now.length, 'book'), () => open(one ? one.id : 'pile'))] : []));
  }
}

// ---------- dock ----------

// A new message fades in over the old one.
let said = '';
new MutationObserver(() => {
  if (status.textContent === said) return;
  said = status.textContent;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) status.animate({ opacity: [0, 1] }, { duration: 400, easing: 'ease-out' });
}).observe(status, { childList: true });

let hits = [], cursor = 0;

// ---------- timeline ----------

const DAY = 864e5, PLAY = 30000;          // a full run takes half a minute
let timing = false, playing = 0, at = 0, first = 0, days = 0;
const when = $('when');

// Every date a book was finished, in order.
const finishes = () => lib().books.flatMap(b => (b.reads || []).filter(r => r.date).map(r => Date.parse(r.date))).sort((a, b) => a - b);

function span() {
  const all = finishes();
  first = all[0]; days = Math.round((all.at(-1) - first) / DAY) + 1;       // the last step is now
  when.max = days;
  // Grey ahead, and in each book's colour once the slider has passed it.
  const marks = (wide, colour) => lib().books.flatMap(b => (b.reads || []).filter(r => r.date).map(r => `linear-gradient(${colour(b)} 0 0) ${(Date.parse(r.date) - first) / DAY / days * 100}% 0 / ${wide}px 100% no-repeat`)).join();
  $('ticks').style.background = marks(1, () => 'var(--ink)');
  $('passed').style.background = marks(2, b => colors[branchOf(b.id)] || 'var(--ink)');
}
function openTime() {
  const all = finishes();
  if (new Set(all).size < 2) return status.replaceChildren('Date a few books first, then you can watch them arrive.');
  open(null);
  dock.classList.add('open', 'timing');
  $('buttons').hidden = find.hidden = $('add').hidden = $('next').hidden = $('ask').hidden = results.hidden = true;
  $('time').hidden = false;
  timing = true;
  span();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  moveTo(still ? days : 0);
  renderStatus();
  $('play').focus({ focusVisible: false });
  if (still) pause(); else play();
}
function moveTo(day) {
  at = Math.min(days, Math.max(0, day));
  const end = at >= days, time = end ? Infinity : first + Math.floor(at) * DAY;
  map.showAt(time);
  when.value = at;
  $('track').style.setProperty('--v', `${at / days * 100}%`);
  const n = map.books.filter(b => !map.gone(b)).length;
  $('date').textContent = `${end ? 'Now' : new Date(time).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })}, ${plural(n, 'book')}`;
  when.setAttribute('aria-valuetext', $('date').textContent);
}
function play() {
  if (selected) open(null);
  if (at >= days) { map.showAt(null); moveTo(0); }
  let last = performance.now();
  cancelAnimationFrame(playing);
  const step = now => {
    moveTo(at + Math.min(now - last, 100) / PLAY * days);
    last = now;
    if (at >= days) pause(); else playing = requestAnimationFrame(step);
  };
  playing = requestAnimationFrame(step);
  $('play').className = ''; $('play').setAttribute('aria-label', 'Pause');
}
function pause() {
  cancelAnimationFrame(playing); playing = 0;
  $('play').className = 'paused'; $('play').setAttribute('aria-label', 'Play');
}
$('time-open').onclick = openTime;
$('play').onclick = () => (playing ? pause() : play());
when.oninput = () => { pause(); moveTo(+when.value); };

function closeDock() {
  if (!dock.classList.contains('open')) return;
  if (timing) { timing = false; pause(); map.showAt(null); $('time').hidden = true; dock.classList.remove('timing'); setTimeout(renderStatus); }
  dock.classList.remove('open');
  $('buttons').hidden = false;
  find.hidden = $('add').hidden = $('next').hidden = $('ask').hidden = results.hidden = true;
  find.value = $('curious').value = $('question').value = '';
  joining = map.anchor = null;
  find.placeholder = 'Find a book or subject';
  map.highlight(null);
}
function openFind() {
  closeDock();
  open(null);
  dock.classList.add('open');
  $('buttons').hidden = $('add').hidden = $('next').hidden = $('ask').hidden = true;
  find.hidden = false;
  find.focus();
}
function openAdd(text) {
  closeDock();
  open(null);
  dock.classList.add('open');
  $('buttons').hidden = find.hidden = $('next').hidden = $('ask').hidden = results.hidden = true;
  $('add').hidden = false;
  if (text) lines.value = text;
  lines.focus();
}

function openNext() {
  if (!lib().books.some(b => b.status === 'mapped')) return status.replaceChildren('Add a few books first.');
  open(null);
  dock.classList.add('open');
  $('buttons').hidden = find.hidden = $('add').hidden = $('ask').hidden = results.hidden = true;
  $('next').hidden = false;
  $('curious').focus();
}

function openAsk() {
  if (!lib().books.some(b => b.status === 'mapped')) return status.replaceChildren('Add a few books first.');
  open(null);
  dock.classList.add('open');
  $('buttons').hidden = find.hidden = $('add').hidden = $('next').hidden = results.hidden = true;
  $('ask').hidden = false;
  $('question').focus();
}

const plain = s => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

function search() {
  const q = plain(find.value.trim());
  const l = lib();
  const score = (...fields) => Math.max(...fields.map((f, i) => { const at = plain(f).indexOf(q); return at < 0 ? 0 : (at === 0 ? 4 : /\W/.test(plain(f)[at - 1]) ? 3 : 1) - i * .5; }));
  const all = q ? [
    ...l.books.map(b => ({ id: b.id, name: b.title, note: b.author, book: true, s: score(b.title, b.author) })),
    ...l.next.map(n => ({ id: n.id, name: n.title, note: n.sg ? stage(n) : 'To read next', book: true, s: score(n.title, n.author) })),
    ...[...new Set(l.topics.map(t => t.branch))].map(b => ({ id: 'branch:' + b, name: b, note: 'Main branch', s: score(b) })),
    ...l.topics.map(t => ({ id: t.id, name: t.name, note: t.branch, s: score(t.name) })),
  ].filter(x => x.s > 0 && (!joining || (map.byId.has(x.id) && x.id !== joining))).sort((a, b) => b.s - a.s) : [];
  hits = all.slice(0, 7);
  cursor = 0;
  // Light up matching books, and the books under matching subjects.
  map.highlight(q ? all.flatMap(x => [x.id, ...(map.topics.get(x.id) || map.branches.get(x.id))?.books.map(b => b.id) || []]) : null);
  showHits(q);
}
function showHits(q = true) {
  results.hidden = !q;
  results.replaceChildren(...(hits.length ? hits.map((x, i) => {
    const b = h('button', { tabIndex: -1, onclick: () => choose(x.id), onpointermove: () => { if (cursor !== i) { cursor = i; mark(); } } },
      h('i', { className: 'dot' }), h('b', { className: x.book ? 'book' : '', textContent: x.name }), h('span', { textContent: x.note }));
    b.setAttribute('role', 'option');
    return tint(b, x.id);
  }) : [h('p', { textContent: 'Nothing here by that name.', style: 'padding: 5px 10px; color: var(--soft)' })]));
  mark();
}
function mark() { [...results.querySelectorAll('button')].forEach((b, i) => b.setAttribute('aria-selected', i === cursor)); }

async function submit() {
  const text = lines.value;
  if (!text.trim()) return;
  lines.value = '';
  closeDock();
  const added = await commonplace.add(text);
  if (!added) status.replaceChildren('Already on your map.');
}

// What a dock button does, shown above it on hover or keyboard focus.
const tip = $('tip'), hush = () => tip.classList.remove('on');
const explain = e => {
  const b = e.target.closest('button');
  if (!b || (e.type === 'focusin' && !b.matches(':focus-visible'))) return hush();
  tip.textContent = b.dataset.tip;
  const r = b.getBoundingClientRect(), half = tip.offsetWidth / 2;
  const x = Math.max(half + 14, Math.min(innerWidth - half - 14, r.left + r.width / 2));
  tip.style.translate = `${Math.round(x - half)}px ${Math.round(dock.getBoundingClientRect().top - tip.offsetHeight - 8)}px`;
  tip.classList.add('on');
};
for (const on of ['pointerover', 'focusin']) $('buttons').addEventListener(on, explain);
for (const off of ['pointerleave', 'focusout', 'click']) $('buttons').addEventListener(off, hush);
addEventListener('keydown', hush, true);
addEventListener('resize', hush);

$('find-open').onclick = openFind;
$('add-open').onclick = () => openAdd();
$('ask-open').onclick = openAsk;
$('ask').onsubmit = e => { e.preventDefault(); const q = $('question').value.trim(); if (!q) return; closeDock(); askLibrary(q); };
$('next-open').onclick = openNext;
$('next').onsubmit = e => { e.preventDefault(); const curious = $('curious').value; closeDock(); commonplace.next({ curious }); };
$('add').onsubmit = e => { e.preventDefault(); submit(); };
find.oninput = search;
find.onkeydown = e => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step && hits.length) { e.preventDefault(); cursor = (cursor + step + hits.length) % hits.length; mark(); }
  if (e.key === 'Enter' && !e.isComposing && hits[cursor]) choose(hits[cursor].id);
};
lines.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } };

addEventListener('keydown', e => {
  const typing = e.target.matches?.('input, textarea');
  if (e.key === 'Escape') {
    if (timing && editing) setEditing(false); else if (timing && selected) open(null);
    else if (dock.classList.contains('open')) closeDock(); else if (editing) setEditing(false); else if (selected) open(null); else map.fit();
  } else if ((e.key === '/' && !typing) || (e.metaKey && e.key === 'f')) { e.preventDefault(); openFind(); }
  else if (e.key === ' ' && timing && (!typing || e.target === when) && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('play').click(); }
  else if (e.metaKey && e.key === 'n') { e.preventDefault(); openAdd(); }
  else if (e.metaKey && '=+-0'.includes(e.key)) {         // the map, not the page
    e.preventDefault();
    if (e.key === '0') map.fit(); else map.zoomAt(map.goal.cx, map.goal.cy, e.key === '-' ? 1 / 1.4 : 1.4);
  }
});

// A text file or selected text dropped anywhere fills the box, to look over first.
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', async e => {
  e.preventDefault();
  document.body.classList.remove('drop');
  const file = e.dataTransfer.files[0];
  const text = file ? (file.size < 30e6 ? await file.text().catch(() => '') : '') : e.dataTransfer.getData('text/plain');
  if (/^\uFEFF?[^\n]*read status/i.test(text) && /title/i.test(text.split('\n')[0])) { await commonplace.file(text); open('pile'); }       // StoryGraph's export
  else if (text.trim() && !text.includes('\0') && text.length < 1e6) openAdd(text.trim());
  else status.replaceChildren('That isn’t a text list I can read.');
});

// The rim catches the light from wherever the pointer is, a moment behind it.
let light = 225;
addEventListener('pointermove', e => {
  const a = Math.atan2(e.clientY - innerHeight / 2, e.clientX - innerWidth / 2) * 180 / Math.PI + 90;
  light += ((a - light) % 360 + 540) % 360 - 180;          // the short way round
  $('rim').style.setProperty('--light', `${light}deg`);
});
addEventListener('unhandledrejection', e => {
  console.error(e.reason?.message || e.reason);
  status.replaceChildren('Something went wrong. Try that again.');
});
addEventListener('resize', () => { renderPanel(); renderKey(); });

const { commonplace } = window;
// Moves the bars alone, so the panel isn't rebuilt under the pointer.
commonplace.onProgress(k => {
  state.story.progress = k;
  for (const bar of document.querySelectorAll('progress.sync')) bar.value = k;
});
commonplace.onUpdate(next => {
  state = next;
  render();
});
state = await commonplace.load();
render();
window.debug = { open, openFind, openAdd, map };      // for COMMONPLACE_SHOT_JS
