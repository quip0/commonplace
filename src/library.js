// The library: books, the subjects they belong to, and how the two connect.
// Subjects are a two-level tree: a main branch (Economics) and its sub-branches
// (Transition economics). A book sits under one to three sub-branches.
// Pure functions over plain data, so it can be tested without Electron.
//
//   books: [{ id, raw, status: 'pending' | 'mapped' | 'unknown', title, author, year, gist, added }]
//   A book may carry reads: [{ date, rating, as }], when it was finished and how it rated.
//   One being read again carries reading, as below.
//   topics: [{ id, branch, name }]                shared by any number of books
//   links: [{ book, topic, main, how }]           main marks the book's home; how is its angle
//   next:  [{ id, title, author, year, gist, why, topics: [{ branch, name }], from: [{ book, kind, why }], saved }]
//          books to read next; each from reads "this <kind> that book"
//   passed: ['title|author']                      suggestions turned down, never offered again
//          One from the reader's StoryGraph to-read pile carries sg, its id there,
//          and reading: 'now' or 'paused' once it is started.
//   waiting: [{ sg, title, author, unknown, looked }]   to-read books not sorted yet, or that Claude didn't know;
//          looked once it has also searched the web for them
//   story: { at, seen: { sg: { book, times, reads, review } }, short }   what StoryGraph last said of each finished
//          book. book is ours, kept even after it is removed here, so that it isn't brought back.
//   ties:  [{ a, b, kind, why }]                  one book directly to another, read "a <kind> b"

const crypto = require('crypto');

const TIE_KINDS = ['extends', 'challenges', 'influenced', 'echoes'];
const MAX_LINES = 1000;

const empty = () => ({ version: 2, books: [], topics: [], links: [], ties: [], next: [], passed: [], waiting: [], story: { at: 0, seen: {} } });
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const norm = s => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/^(the|a|an)\s+/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const bookKey = b => `${norm(b.title.split(':')[0])}|${norm(b.author).split(' ').pop()}`;

function newId(prefix) { return prefix + crypto.randomUUID().slice(0, 8); }

// One book per line. Bullets and "1." style numbering are dropped; "1984" is not.
function addLines(lib, input) {
  const seen = new Set(lib.books.map(b => norm(b.raw)));
  let added = 0;
  for (const l of String(input).split(/\r?\n/).slice(0, MAX_LINES)) {
    const raw = text(l.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, ''), 240);
    const key = norm(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    lib.books.push({ id: newId('b'), raw, status: 'pending', title: raw, author: '', year: null, gist: '', added: Date.now() });
    added++;
  }
  return added;
}

const pending = lib => lib.books.filter(b => b.status === 'pending');

// Drops topics nothing refers to, and links or ties with a missing end.
function prune(lib) {
  const books = new Set(lib.books.map(b => b.id));
  lib.links = lib.links.filter(l => books.has(l.book));
  lib.ties = lib.ties.filter(t => books.has(t.a) && books.has(t.b));
  const used = new Set(lib.links.map(l => l.topic));
  lib.topics = lib.topics.filter(t => used.has(t.id));
  const have = new Set(lib.books.map(bookKey));
  lib.next = (lib.next || []).filter(n => !have.has(bookKey(n)));
  for (const n of lib.next) n.from = n.from.filter(f => books.has(f.book));
}

function removeBook(lib, id) {
  lib.books = lib.books.filter(b => b.id !== id);
  prune(lib);
}

// ---------- edits by hand ----------

const isDay = d => typeof d === 'string' && /^(19|20)\d\d-\d\d-\d\d$/.test(d) && new Date(d + 'T12:00Z').toISOString().slice(0, 10) === d;

// Replaces a book's readings. One with neither a date nor a rating is dropped.
function setReads(lib, id, reads) {
  const book = lib.books.find(b => b.id === id);
  if (!book || !Array.isArray(reads)) return false;
  book.reads = tidyReads(reads);
  return true;
}

function tidyReads(reads, ids) {
  return (Array.isArray(reads) ? reads : []).slice(0, 50).map(r => {
    const rating = Math.round(Number(r?.rating) * 4) / 4;
    const read = { date: isDay(r?.date) ? r.date : null, rating: rating > 0 && rating <= 5 ? rating : null };
    const as = text(r?.as, 200);
    if (ids) return { id: text(r?.id, 200), ...read };
    return as ? { ...read, as } : read;
  }).filter(r => r.date || r.rating);
}

// A topic by name, made if there is none. One that exists keeps its branch.
function topicFor(lib, branch, name) {
  name = text(name, 60); branch = text(branch, 40);
  if (!norm(name)) return null;
  const old = lib.topics.find(t => norm(t.name) === norm(name));
  if (old) return old;
  if (!norm(branch)) return null;
  const topic = { id: newId('t'), branch: lib.topics.find(t => norm(t.branch) === norm(branch))?.branch || branch, name };
  lib.topics.push(topic);
  return topic;
}

// Replaces a book's subjects, home first. Each is { id } or { branch, name }.
function setTopics(lib, id, wanted) {
  const book = lib.books.find(b => b.id === id);
  if (!book || book.status === 'pending' || !Array.isArray(wanted)) return false;
  const topics = new Set(wanted.slice(0, 5).map(w => (w?.id ? lib.topics.find(t => t.id === w.id) : topicFor(lib, w?.branch, w?.name))).filter(Boolean));
  if (topics.size) {
    const how = new Map(lib.links.filter(l => l.book === id).map(l => [l.topic, l.how]));
    lib.links = lib.links.filter(l => l.book !== id)
      .concat([...topics].map((t, i) => ({ book: id, topic: t.id, main: !i, how: how.get(t.id) || '' })));
  }
  prune(lib);
  return topics.size > 0;
}

// Renames a topic and sets its branch. Taking another topic's name joins the
// two, under that topic's id. Returns the id it ends up with.
function renameTopic(lib, id, name, branch) {
  const topic = lib.topics.find(t => t.id === id);
  name = text(name, 60); branch = text(branch, 40);
  if (!topic || !norm(name) || !norm(branch)) return null;
  branch = lib.topics.find(t => t !== topic && norm(t.branch) === norm(branch) && t.branch === branch)?.branch
    || lib.topics.find(t => t !== topic && norm(t.branch) === norm(branch))?.branch || branch;
  const into = lib.topics.find(t => t !== topic && norm(t.name) === norm(name));
  for (const n of lib.next || []) for (const t of n.topics) if (norm(t.name) === norm(topic.name)) Object.assign(t, { name: into?.name || name, branch });
  if (!into) { Object.assign(topic, { name, branch }); return id; }
  into.branch = branch;
  for (const l of lib.links.filter(l => l.topic === id)) {
    const twin = lib.links.find(x => x.book === l.book && x.topic === into.id);
    if (twin) { twin.main ||= l.main; twin.how ||= l.how; } else l.topic = into.id;
  }
  lib.links = lib.links.filter(l => l.topic !== id);
  prune(lib);
  return into.id;
}

// Renames a main branch, joining it to another if the name is taken.
function renameBranch(lib, from, to) {
  to = text(to, 40);
  if (!norm(to) || !lib.topics.some(t => t.branch === from)) return null;
  to = lib.topics.find(t => t.branch !== from && norm(t.branch) === norm(to))?.branch || to;
  for (const t of [...lib.topics, ...(lib.next || []).flatMap(n => n.topics)]) if (t.branch === from) t.branch = to;
  return to;
}

// ---------- what to read next ----------

// Takes Claude's suggestions in place of the last ones, keeping any saved.
// Books already here, already offered or turned down are dropped.
function setNext(lib, out) {
  const mapped = new Set(lib.books.filter(b => b.status === 'mapped').map(b => b.id));
  const next = (lib.next || []).filter(n => n.saved || n.sg);
  const seen = new Set([...lib.books.map(bookKey), ...(lib.passed || []), ...next.map(bookKey), ...(lib.waiting || []).map(bookKey)]);
  let added = 0;
  const picks = new Map((Array.isArray(out?.from_to_read) ? out.from_to_read : []).slice(0, 4).map(p => [p?.id, text(p?.why, 400)]));
  if (next.some(n => n.sg && picks.has(n.id))) {
    for (const n of next) if (n.sg) { delete n.pick; n.why = ''; if (picks.has(n.id)) { n.pick = true; n.why = picks.get(n.id); added++; } }
  }
  for (const r of (Array.isArray(out?.books) ? out.books : []).slice(0, 8)) {
    const n = { id: newId('n'), title: text(r?.title, 200), author: text(r?.author, 120), year: Number.isInteger(r?.year) ? r.year : null, gist: text(r?.gist, 400), why: text(r?.why, 400), saved: false };
    if (!n.title || !n.author || seen.has(bookKey(n))) continue;
    seen.add(bookKey(n));
    n.topics = nextTopics(lib, r.topics);
    n.from = nextFrom(mapped, r.from);
    if (!n.topics.length) continue;
    next.push(n);
    added++;
  }
  if (added) lib.next = next;            // an empty answer leaves the last one in place
  return added;
}

// Subjects for a book not read yet, using the names already on the map.
function nextTopics(lib, wanted) {
  const out = [];
  for (const t of (Array.isArray(wanted) ? wanted : []).slice(0, 2)) {
    const name = text(t?.name, 60), old = lib.topics.find(x => norm(x.name) === norm(name)) || (lib.next || []).flatMap(n => n.topics).find(x => norm(x.name) === norm(name));
    const branch = old?.branch || lib.topics.find(x => norm(x.branch) === norm(text(t?.branch, 40)))?.branch || text(t?.branch, 40);
    if (norm(name) && norm(branch) && !out.some(x => norm(x.name) === norm(name))) out.push({ branch, name: old?.name || name });
  }
  return out;
}
function nextFrom(mapped, wanted) {
  const out = [];
  for (const f of (Array.isArray(wanted) ? wanted : [])) {
    if (out.length < 3 && mapped.has(f?.book) && TIE_KINDS.includes(f.kind) && !out.some(x => x.book === f.book)) out.push({ book: f.book, kind: f.kind, why: text(f.why, 400) });
  }
  return out;
}

const nextOf = (lib, id) => (lib.next || []).find(n => n.id === id);

function saveNext(lib, id, saved) { const n = nextOf(lib, id); if (n) n.saved = !!saved; return !!n; }

function passNext(lib, id) {
  const n = nextOf(lib, id);
  if (!n) return false;
  lib.passed = [...(lib.passed || []), bookKey(n)];
  lib.next = lib.next.filter(x => x !== n);
  return true;
}

function clearNext(lib) { for (const n of lib.next || []) if (n.pick) { delete n.pick; n.why = ''; } lib.next = (lib.next || []).filter(n => n.saved || n.sg); return true; }

// A suggestion that has been read becomes a book, with its subjects and ties.
function takeNext(lib, id) {
  const n = nextOf(lib, id);
  if (!n) return null;
  const { title, author, year, gist } = n;
  const book = { id: newId('b'), raw: `${title}, ${author}`, status: 'mapped', title, author, year, gist, added: Date.now() };
  lib.next = lib.next.filter(x => x !== n);
  lib.books.push(book);
  setTopics(lib, book.id, n.topics);
  for (const f of n.from) lib.ties.push({ a: book.id, b: f.book, kind: f.kind, why: f.why });
  prune(lib);
  return book.id;
}

// ---------- StoryGraph ----------

const MANY = 10;
const sameRead = (a, b) => (a.date || null) === (b.date || null) && (a.rating || null) === (b.rating || null);

// Brings the map in line with what StoryGraph holds:
//   shelf: { toRead: [{ sg, title, author }], read: [{ sg, title, author, times, reads, review }] }
// Either may be null when it couldn't be read, and is then left alone. Unless
// shelf.sure is set, the lists may have gaps, and nothing is removed. Books from
// an export file have no sg; they are matched by title and author. Finished
// books are never removed. Edits made here stay until StoryGraph changes.
// Returns { added, started, finished, changed, removed, held }.
function sync(lib, shelf, now = Date.now()) {
  lib.waiting ||= []; lib.next ||= []; lib.story ||= { at: 0, seen: {} }; lib.story.seen ||= {};
  const { seen } = lib.story, sure = shelf.sure !== false;
  // A stand-in id for a book known only from a file, until its real one turns up.
  const fileId = b => 'file:' + bookKey(b);
  const ids = new Map([...lib.next.filter(n => n.sg), ...lib.waiting].map(b => [bookKey(b), b.sg]));
  for (const [sg, x] of Object.entries(seen)) if (x.key) ids.set(x.key, sg);
  const done = { added: 0, started: 0, finished: 0, changed: 0, removed: 0, held: 0 };
  const clean = list => {
    const taken = new Set();
    return list.map(b => ({ ...b, title: text(b?.title, 200), author: text(b?.author, 120) })).filter(b => b.title)
      .map(b => ({ ...b, sg: text(b.sg, 60) || ids.get(bookKey(b)) || fileId(b) }))
      .filter(b => !taken.has(b.sg) && taken.add(b.sg));
  };
  const byKey = () => new Map(lib.books.flatMap(b => [[bookKey(b), b], ...(b.status === 'mapped' ? [] : [[norm(b.raw), b]])]));

  // Another edition or a translation: the same author, finished on the same day with the same rating.
  const surname = s => norm(text(s, 120)).split(' ').pop();
  const sameDay = (r, reads) => { const found = lib.books.filter(b => b.author && surname(b.author) === surname(r.author) && reads.some(x => x.date && x.rating && (b.reads || []).some(y => sameRead(x, y)))); return found.length === 1 ? found[0] : undefined; };

  if (shelf.read) {
    let known = byKey();
    const list = clean(shelf.read);
    // Dates and reviews guessed from an unfamiliar page are believed only if they
    // agree with nearly all of those already known.
    const squash = s => String(s || '').replace(/\s+/g, ' ').trim();
    const agrees = (has, same) => { const old = list.filter(r => seen[r.sg] && has(seen[r.sg])); return old.length >= 3 && old.filter(r => same(r, seen[r.sg])).length >= old.length * 0.8; };
    const datesOk = !shelf.guess || agrees(x => x.reads.some(y => y.date), (r, x) => tidyReads(r.reads, true).some(a => x.reads.some(b => sameRead(a, b))));
    const wordsOk = !shelf.guess || agrees(x => x.review, (r, x) => squash(r.review) === squash(x.review));
    for (const r of list) {
      if (!datesOk) { r.reads = seen[r.sg]?.reads || []; r.times = seen[r.sg]?.times || 1; }
      if (!wordsOk || (shelf.guess && squash(r.review) === squash(seen[r.sg]?.review))) r.review = null;
      // One blank on an unfamiliar page isn't a reader taking something back.
      if (shelf.guess && seen[r.sg]) { if (!r.review) r.review = null; if (!tidyReads(r.reads, true).every(x => x.date && x.rating)) r.reads = seen[r.sg].reads; }
      const file = fileId(r);
      if (r.sg !== file && seen[file] && !seen[r.sg]) { seen[r.sg] = seen[file]; delete seen[file]; }
      const reads = tidyReads(r.reads, true), times = Number(r.times) || 1, last = seen[r.sg];
      const review = typeof r.review === 'string' ? r.review.trim().slice(0, 8000) : last?.review || '';   // null: not known this time
      let book = last ? lib.books.find(b => b.id === last.book) : known.get(bookKey(r)) || known.get(norm(`${r.title}, ${r.author}`)) || sameDay(r, reads);
      if (last && !book) continue;                                  // taken off the map by hand
      if (!book) {
        const n = lib.next.find(n => n.sg === r.sg) || lib.next.find(n => bookKey(n) === bookKey(r));
        const id = n ? takeNext(lib, n.id) : newId('b');
        if (!n) lib.books.push({ id, raw: r.author ? `${r.title}, ${r.author}` : r.title, status: 'pending', title: r.title, author: r.author, year: null, gist: '', added: now });
        book = lib.books.find(b => b.id === id);
        known = byKey();
        done.finished++;
      }
      const was = last || { reads: [], review: '' };
      let all = last && JSON.stringify(was.reads) === JSON.stringify(reads) ? was.reads : reads;
      // Out with what StoryGraph said before, in with what it says now.
      if (last ? JSON.stringify(was.reads) !== JSON.stringify(reads) : reads.length) {
        // Read again, StoryGraph shows only the new date. As many earlier ones are
        // kept as it says there were readings.
        let room = times - reads.length;
        const again = room > 0;
        const mine = [...(book.reads || [])], kept = [], as = new Map();       // a reading keeps the edition it was noted under
        for (const old of [...was.reads].reverse()) {
          const still = reads.some(x => (x.id && x.id === old.id) || sameRead(x, old));
          if (!still && room > 0) { room--; kept.unshift(old); continue; }
          const i = mine.findIndex(x => sameRead(x, old)); if (i >= 0) as.set(old.id, mine.splice(i, 1)[0].as);
        }
        for (const x of reads) {
          const twin = mine.find(m => sameRead(m, x)) || mine.find(m => x.date && m.date === x.date) || (!again && mine.find(m => (!m.date || !x.date) && (!m.rating || !x.rating || m.rating === x.rating)));
          if (twin) { twin.date = x.date || twin.date; twin.rating = x.rating || twin.rating; } else mine.push({ date: x.date, rating: x.rating, ...(as.get(x.id) && { as: as.get(x.id) }) });
        }
        mine.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        all = [...kept, ...reads];
        if (JSON.stringify(mine) !== JSON.stringify(book.reads || [])) { book.reads = mine; if (last) done.changed++; }
      }
      if (review !== was.review) {
        // A book on two shelves there is one here, so an empty review never clears another's.
        if (review || book.review === was.review) { if (last) done.changed++; if (review) book.review = review; else delete book.review; }
      }
      seen[r.sg] = { book: book.id, key: bookKey(r), times, reads: all, review };
      lib.waiting = lib.waiting.filter(w => w.sg !== r.sg);
      lib.next = lib.next.filter(n => n.sg !== r.sg);
    }
  }

  if (shelf.toRead) {
    const pile = clean(shelf.toRead), there = new Set(pile.map(b => b.sg));
    const real = new Map(pile.map(b => [fileId(b), b.sg]));
    for (const b of [...lib.next, ...lib.waiting]) if (b.sg?.startsWith('file:') && real.has(b.sg)) b.sg = real.get(b.sg);
    const have = [...lib.next.filter(n => n.sg), ...lib.waiting], gone = sure ? have.filter(b => !there.has(b.sg)) : [];
    // Most of the pile vanishing at once is more likely a bad page than a change
    // of heart, so it has to look the same twice running before it is believed.
    if (gone.length > MANY && gone.length > have.length / 2 && lib.story.short !== pile.length) { done.held = gone.length; lib.story.short = pile.length; } else {
      delete lib.story.short;
      const out = new Set(gone.map(b => b.sg));
      for (const n of lib.next) if (out.has(n.sg) && n.saved) { delete n.sg; out.delete(n.sg); }
      lib.next = lib.next.filter(n => !n.sg || !out.has(n.sg));
      lib.waiting = lib.waiting.filter(w => !out.has(w.sg));
      done.removed = gone.length;
    }
    const known = byKey(), here = new Set([...lib.next, ...lib.waiting].map(b => b.sg).filter(Boolean));
    const mark = (x, reading) => {
      if (reading === 'now' && x.reading !== 'now') done.started++;
      if (reading) x.reading = reading; else delete x.reading;
    };
    const again = new Map();                                                   // read before, and picked up once more
    for (const b of pile) {
      if (here.has(b.sg)) { for (const x of [...lib.next, ...lib.waiting]) if (x.sg === b.sg) mark(x, b.reading); continue; }
      const old = seen[b.sg] ? lib.books.find(x => x.id === seen[b.sg].book) : known.get(bookKey(b));
      if (old && b.reading) again.set(old, b.reading);
      if (old || seen[b.sg]) continue;
      const twin = lib.next.find(n => !n.sg && bookKey(n) === bookKey(b));
      if (twin) { twin.sg = b.sg; mark(twin, b.reading); continue; }
      lib.waiting.push({ sg: b.sg, title: b.title, author: b.author, ...(b.reading && { reading: b.reading }) });
      if (b.reading === 'now') done.started++; else done.added++;
    }
    for (const b of lib.books) if (again.has(b)) mark(b, again.get(b)); else if (sure && !done.held) delete b.reading;
  }
  prune(lib);
  lib.story.at = now;
  return done;
}

const unsorted = lib => (lib.waiting || []).filter(w => !w.unknown);
const unfound = lib => (lib.waiting || []).filter(w => w.unknown && !w.looked);

// Places to-read books that Claude has sorted. Those it doesn't know stay in
// waiting, marked, and are not asked about again; nor are any it skips twice.
// looked says that this time it searched the web.
function applyPile(lib, batch, out, looked = false) {
  const replies = new Map((Array.isArray(out?.books) ? out.books : []).map(b => [b?.id, b]));
  const mapped = new Set(lib.books.filter(b => b.status === 'mapped').map(b => b.id));
  for (const sg of batch) {
    const w = (lib.waiting || []).find(x => x.sg === sg);
    if (w && looked) w.looked = true;
    if (!w) continue;                                               // left the pile while Claude was reading
    const r = replies.get(sg), topics = r?.known === true ? nextTopics(lib, r.topics) : [];
    if (!topics.length) { if (r?.known === false || w.skipped) w.unknown = true; else w.skipped = true; continue; }
    lib.waiting = lib.waiting.filter(x => x !== w);
    lib.next.push({ id: newId('n'), sg, title: w.title, author: w.author, year: Number.isInteger(r.year) ? r.year : null, gist: text(r.gist, 400), why: '', saved: false, ...(w.reading && { reading: w.reading }), topics, from: nextFrom(mapped, r.from) });
  }
  prune(lib);
  return lib;
}

// Claude's answer to a question, with only books that are really here.
function readAnswer(lib, out) {
  const mapped = new Set([...lib.books.filter(b => b.status === 'mapped'), ...(lib.next || []).filter(n => n.sg)].map(b => b.id));
  const books = [];
  for (const b of Array.isArray(out?.books) ? out.books : []) {
    if (books.length < 12 && mapped.has(b?.book) && !books.some(x => x.book === b.book)) books.push({ book: b.book, why: text(b.why, 400) });
  }
  const answer = text(out?.answer, 2000);
  return answer ? { answer, books } : null;
}

// Merges one reply from Claude. Nothing in it is trusted: unknown ids, repeated
// pairs and malformed fields are dropped.
function apply(lib, batch, out) {
  const replies = new Map((Array.isArray(out?.books) ? out.books : []).map(b => [b?.id, b]));
  const topics = new Map(lib.topics.map(t => [norm(t.name), t]));
  const branches = new Map(lib.topics.map(t => [norm(t.branch), t.branch]));
  const known = new Map(lib.books.filter(b => b.status === 'mapped').map(b => [bookKey(b), b.id]));
  const same = new Map();    // a duplicate's id -> the book it repeats

  for (const id of batch) {
    const book = lib.books.find(b => b.id === id);
    if (!book) continue;     // removed while Claude was reading
    const r = replies.get(id);
    const title = text(r?.title, 200);
    if (!r || r.known !== true || !title) { book.status = 'unknown'; continue; }

    const next = { title, author: text(r.author, 120), year: Number.isInteger(r.year) ? r.year : null, gist: text(r.gist, 400) };
    const key = bookKey(next);
    if (known.has(key)) {
      same.set(id, known.get(key));
      const first = lib.books.find(b => b.id === known.get(key));
      if (book.reads?.length) first.reads = [...(first.reads || []), ...book.reads.filter(x => !(first.reads || []).some(y => sameRead(x, y)))];
      if (book.review && !first.review) first.review = book.review;
      for (const x of Object.values(lib.story?.seen || {})) if (x.book === id) x.book = first.id;
      continue;
    }
    known.set(key, id);
    Object.assign(book, next, { status: 'mapped' });

    const mine = new Set();
    for (const t of (Array.isArray(r.topics) ? r.topics : []).slice(0, 3)) {
      const name = text(t?.name, 60), branch = text(t?.branch, 40);
      const k = norm(name);
      if (!k || !norm(branch) || mine.has(k)) continue;
      // A sub-branch lives under one main branch: the first it was given.
      if (!topics.has(k)) {
        if (!branches.has(norm(branch))) branches.set(norm(branch), branch);
        const topic = { id: newId('t'), branch: branches.get(norm(branch)), name };
        topics.set(k, topic);
        lib.topics.push(topic);
      }
      lib.links.push({ book: id, topic: topics.get(k).id, main: !mine.size, how: text(t.how, 400) });
      mine.add(k);
    }
  }

  lib.books = lib.books.filter(b => !same.has(b.id));

  const mapped = new Set(lib.books.filter(b => b.status === 'mapped').map(b => b.id));
  const pair = (a, b) => [a, b].sort().join('|');
  const tied = new Set(lib.ties.map(t => pair(t.a, t.b)));
  for (const t of Array.isArray(out?.ties) ? out.ties : []) {
    const a = same.get(t?.a) || t?.a, b = same.get(t?.b) || t?.b;
    if (a === b || !mapped.has(a) || !mapped.has(b) || !TIE_KINDS.includes(t.kind) || tied.has(pair(a, b))) continue;
    tied.add(pair(a, b));
    lib.ties.push({ a, b, kind: t.kind, why: text(t.why, 400) });
  }
  prune(lib);
  return lib;
}

module.exports = { empty, addLines, pending, removeBook, setReads, setTopics, renameTopic, renameBranch, setNext, saveNext, passNext, clearNext, takeNext, sync, unsorted, unfound, applyPile, readAnswer, apply, TIE_KINDS };
