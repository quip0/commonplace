const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/library');

const reply = (id, title, author, topics, extra = {}) => ({ id, known: true, title, author, year: 1900, gist: 'g', topics: topics.map(t => ({ branch: t.split('/')[0], name: t.split('/')[1], how: 'h' })), ...extra });
const load = lines => { const lib = L.empty(); L.addLines(lib, lines); return lib; };
const ids = lib => lib.books.map(b => b.id);

test('lines: strips bullets and numbering, keeps numeric titles, skips repeats', () => {
  const lib = load('1. Dune\n- Emma\n\n1984\n  • dune\n2) Ulysses');
  assert.deepEqual(lib.books.map(b => b.raw), ['Dune', 'Emma', '1984', 'Ulysses']);
});

test('apply: topics and branches are shared across books regardless of case', () => {
  const lib = load('A\nB'); const [a, b] = ids(lib);
  L.apply(lib, [a, b], { books: [reply(a, 'A', 'X', ['Economics/Transition economics']), reply(b, 'B', 'Y', ['economics/transition Economics', 'economics/Game theory', 'Politics/Game theory'])], ties: [] });
  assert.deepEqual(lib.topics.map(t => `${t.branch}/${t.name}`), ['Economics/Transition economics', 'Economics/Game theory']);
  assert.deepEqual(lib.links.map(l => l.main), [true, true, false]);
});

test('apply: unknown and missing books are kept but never given topics', () => {
  const lib = load('A\nB'); const [a, b] = ids(lib);
  L.apply(lib, [a, b], { books: [{ ...reply(a, 'A', 'X', ['P/Exile']), known: false }], ties: [] });
  assert.deepEqual(lib.books.map(x => x.status), ['unknown', 'unknown']);
  assert.equal(lib.links.length, 0);
});

test('apply: the same book under two names becomes one, and ties follow it', () => {
  const lib = load('1984\nNineteen Eighty-Four Orwell\nWe'); const [a, b, c] = ids(lib);
  L.apply(lib, [a, b, c], { books: [reply(a, 'Nineteen Eighty-Four', 'George Orwell', ['P/X']), reply(b, 'Nineteen Eighty-Four', 'George Orwell', ['P/X']), reply(c, 'We', 'Yevgeny Zamyatin', ['P/X'])], ties: [{ a: c, b, kind: 'influenced', why: 'w' }] });
  assert.equal(lib.books.length, 2);
  assert.equal(lib.ties[0].b, a);
});

test('apply: bad ties and junk replies are dropped', () => {
  const lib = load('A\nB'); const [a, b] = ids(lib);
  L.apply(lib, [a, b], { books: [reply(a, 'A', 'X', ['P/I']), reply(b, 'B', 'Y', ['P/I'])], ties: [{ a, b: a, kind: 'echoes' }, { a, b: 'nope', kind: 'echoes' }, { a, b, kind: 'loves' }, { a, b, kind: 'echoes', why: 'w' }, { a: b, b: a, kind: 'extends' }] });
  assert.equal(lib.ties.length, 1);
  assert.doesNotThrow(() => L.apply(load('Z'), [], null));
});

test('remove: takes its links, ties and orphaned topics with it', () => {
  const lib = load('A\nB'); const [a, b] = ids(lib);
  L.apply(lib, [a, b], { books: [reply(a, 'A', 'X', ['P/Shared', 'P/Only A']), reply(b, 'B', 'Y', ['P/Shared'])], ties: [{ a, b, kind: 'echoes', why: '' }] });
  L.removeBook(lib, a);
  assert.deepEqual(lib.topics.map(t => t.name), ['Shared']);
  assert.equal(lib.links.length, 1);
  assert.equal(lib.ties.length, 0);
});

const three = () => {
  const lib = load('A\nB\nC'); const [a, b, c] = ids(lib);
  L.apply(lib, [a, b, c], { books: [reply(a, 'A', 'X', ['P/One', 'P/Two']), reply(b, 'B', 'Y', ['P/Two']), reply(c, 'C', 'Z', ['Q/Three'])], ties: [] });
  return { lib, a, b, c, id: name => lib.topics.find(t => t.name === name)?.id };
};
const of = (lib, book) => lib.links.filter(l => l.book === book).map(l => lib.topics.find(t => t.id === l.topic).name + (l.main ? '*' : ''));

test('reads: keeps real dates and quarter ratings, drops empty rows', () => {
  const { lib, a } = three();
  L.setReads(lib, a, [{ date: '2026-02-30', rating: 4.8 }, { date: '2026-02-28', rating: 9 }, { date: '', rating: 0 }, null, { date: '0202-01-01', rating: 'x' }]);
  assert.deepEqual(lib.books[0].reads, [{ date: null, rating: 4.75 }, { date: '2026-02-28', rating: null }]);
  assert.equal(L.setReads(lib, 'nope', []), false);
});

test('reads: a rated duplicate hands its reading to the book it repeats', () => {
  const lib = load('A'); const [a] = ids(lib);
  L.apply(lib, [a], { books: [reply(a, 'A', 'X', ['P/One'])] });
  L.addLines(lib, 'A by X'); const d = ids(lib)[1];
  L.setReads(lib, d, [{ rating: 3 }]);
  L.apply(lib, [d], { books: [reply(d, 'A', 'X', ['P/One'])] });
  assert.equal(lib.books.length, 1);
  assert.equal(lib.books[0].reads[0].rating, 3);
});

test('topics: reorder, add, create, and never leave a book with none', () => {
  const { lib, a, c, id } = three();
  L.setTopics(lib, a, [{ id: id('Two') }, { id: id('One') }, { branch: 'q', name: 'Four' }]);
  assert.deepEqual(of(lib, a), ['Two*', 'One', 'Four']);
  assert.equal(lib.topics.find(t => t.name === 'Four').branch, 'Q');
  assert.equal(lib.links.find(l => l.book === a && l.main).how, 'h');
  L.setTopics(lib, a, [{ id: id('Two') }]);
  assert.equal(id('One'), undefined);
  assert.equal(L.setTopics(lib, c, []), false);
  assert.deepEqual(of(lib, c), ['Three*']);
});

test('rename: a taken name joins the two, with one link and one home a book', () => {
  const { lib, a, b, id } = three();
  const two = id('Two');
  assert.equal(L.renameTopic(lib, id('One'), 'two', 'New'), two);
  assert.deepEqual([of(lib, a), of(lib, b)], [['Two*'], ['Two*']]);
  assert.equal(lib.topics.find(t => t.id === two).branch, 'New');
  assert.equal(L.renameTopic(lib, two, '  ', 'New'), null);
  assert.equal(L.renameBranch(lib, 'New', 'q'), 'Q');
  assert.deepEqual(new Set(lib.topics.map(t => t.branch)), new Set(['Q']));
});

const idea = (title, author, from, topics = [{ branch: 'P', name: 'One' }]) => ({ title, author, year: 1950, gist: 'g', why: 'w', topics, from: from.map(book => ({ book, kind: 'extends', why: 'y' })) });

test('next: drops what is read, offered or turned down, and keeps what is saved', () => {
  const { lib, a } = three();
  assert.equal(L.setNext(lib, { books: [idea('New', 'N', [a, a, 'nope']), idea('A', 'X', [a]), idea('new: a subtitle', 'N', [a]), idea('No subject', 'M', [a], []), idea('', 'Z', [a])] }), 1);
  assert.deepEqual(lib.next[0].from.map(f => f.book), [a]);
  L.saveNext(lib, lib.next[0].id, true);
  L.setNext(lib, { books: [idea('Other', 'O', [a])] });
  assert.deepEqual(lib.next.map(n => n.title), ['New', 'Other']);
  L.passNext(lib, lib.next[1].id);
  assert.equal(L.setNext(lib, { books: [idea('Other', 'O', [a])] }), 0);
  assert.equal(L.setNext(lib, null), 0);
  assert.deepEqual(lib.next.map(n => n.title), ['New']);
});

test('next: one that was read becomes a book with its subjects and ties', () => {
  const { lib, a } = three();
  L.setNext(lib, { books: [idea('New', 'N', [a], [{ branch: 'p', name: 'one' }, { branch: 'R', name: 'Fresh' }])] });
  const id = L.takeNext(lib, lib.next[0].id);
  assert.deepEqual(of(lib, id), ['One*', 'Fresh']);
  assert.deepEqual(lib.ties.at(-1), { a: id, b: a, kind: 'extends', why: 'y' });
  assert.equal(lib.next.length, 0);
});

test('next: follows renames, and goes when the book is added by hand', () => {
  const { lib, a, id } = three();
  L.setNext(lib, { books: [idea('New', 'N', [a])] });
  L.renameTopic(lib, id('One'), 'Uno', 'P'); L.renameBranch(lib, 'P', 'Phil');
  assert.deepEqual(lib.next[0].topics, [{ branch: 'Phil', name: 'Uno' }]);
  L.addLines(lib, 'New by N'); const n = lib.books.at(-1).id;
  L.apply(lib, [n], { books: [reply(n, 'New', 'N', ['Phil/Uno'])] });
  assert.equal(lib.next.length, 0);
});

test('path: prefers direct ties, then small subjects, then a branch, else null', async () => {
  const { findPath } = await import('../src/path.mjs');
  const lib = load('A\nB\nC\nD\nE'); const [a, b, c, d, e] = ids(lib);
  L.apply(lib, ids(lib), { books: [reply(a, 'A', 'X', ['P/One']), reply(b, 'B', 'Y', ['P/One', 'Q/Two']), reply(c, 'C', 'Z', ['Q/Two']), reply(d, 'D', 'W', ['Q/Three']), reply(e, 'E', 'V', ['R/Far'])], ties: [] });
  const walk = (x, y) => findPath(lib, x, y)?.map(s => s.book);
  assert.deepEqual(walk(a, c), [a, b, c]);
  assert.deepEqual(findPath(lib, c, d)[1].via, { branch: 'Q' });
  assert.equal(walk(a, e), undefined);
  assert.equal(findPath(lib, a, a), null);
  lib.ties.push({ a: c, b: a, kind: 'echoes', why: 'w' });
  assert.deepEqual(walk(a, c), [a, c]);
  assert.equal(findPath(lib, a, c)[1].via.tie.why, 'w');
});

test('answer: keeps only books that are here, once each', () => {
  const { lib, a, b } = three();
  assert.deepEqual(L.readAnswer(lib, { answer: ' Yes. ', books: [{ book: b, why: 'x' }, { book: 'nope', why: '' }, { book: b, why: 'y' }, { book: a }] }), { answer: 'Yes.', books: [{ book: b, why: 'x' }, { book: a, why: '' }] });
  assert.equal(L.readAnswer(lib, { answer: '', books: [] }), null);
});

test('colour: each branch has its own, keeps it, and shares only when all are used', async () => {
  const { assign, PALETTE } = await import('../src/color.mjs');
  const a = assign(['Philosophy', 'Art', 'Law']);
  assert.equal(a.Philosophy, PALETTE.Philosophy);
  assert.equal(new Set(Object.values(a)).size, 3);
  assert.equal(assign(['Music', 'Law', 'Art'], a).Law, a.Law);
  assert.equal(new Set(Object.values(assign([...Array(14).keys()].map(String)))).size, 14);
  assert.equal(Object.keys(assign([...Array(30).keys()].map(String))).length, 30);
});

// ---------- StoryGraph ----------

const shelf = (toRead, read = []) => ({ toRead: toRead.map(([sg, title, author = 'A Writer']) => ({ sg, title, author })), read });
const pileReply = (sg, topic, from = []) => ({ id: sg, known: true, year: 2000, gist: 'g', topics: [{ branch: topic.split('/')[0], name: topic.split('/')[1] }], from });
const oneBook = () => { const lib = load('Dune, Frank Herbert'); L.apply(lib, ids(lib), { books: [reply(ids(lib)[0], 'Dune', 'Frank Herbert', ['P/X'])], ties: [] }); return lib; };

test('sync: a to-read book waits, is sorted, then leaves when it leaves the pile', () => {
  const lib = oneBook();
  assert.equal(L.sync(lib, shelf([['s1', 'Emma'], ['s2', 'Zed'], ['s3', 'Dune', 'Frank Herbert']])).added, 2);    // Dune is read
  L.applyPile(lib, ['s1', 's2'], { books: [pileReply('s1', 'P/X', [{ book: ids(lib)[0], kind: 'echoes', why: 'w' }]), { id: 's2', known: false }] });
  assert.deepEqual([lib.next.length, lib.next[0].topics[0].name, lib.next[0].from.length, L.unsorted(lib).length, lib.waiting.length], [1, 'X', 1, 0, 1]);
  assert.equal(L.sync(lib, shelf([['s1', 'Emma'], ['s2', 'Zed']])).added, 0);
  L.sync(lib, shelf([['s2', 'Zed']]));
  assert.equal(lib.next.length, 0);
});

test('sync: a started book is marked, and unmarked when it is put back or finished', () => {
  const lib = oneBook(), on = (reading, read = []) => ({ toRead: [{ sg: 's1', title: 'Emma', author: 'A Writer', reading }], read });
  assert.equal(L.sync(lib, on()).started, 0);
  assert.equal(L.sync(lib, on('now')).started, 1); assert.equal(L.sync(lib, on('now')).started, 0);
  L.applyPile(lib, ['s1'], { books: [pileReply('s1', 'P/X')] }); assert.equal(lib.next[0].reading, 'now');
  L.sync(lib, on('paused')); assert.equal(lib.next[0].reading, 'paused');
  L.sync(lib, on()); assert.equal(lib.next[0].reading, undefined);
  L.sync(lib, on('now')); L.sync(lib, shelf([], [{ sg: 's1', title: 'Emma', author: 'A Writer', reads: [], review: '' }]));
  assert.deepEqual([lib.books[1].title, lib.books[1].reading, lib.next.length], ['Emma', undefined, 0]);
});

test('sync: a reread marks the book already here, until a whole list says otherwise', () => {
  const lib = oneBook(), on = { toRead: [{ sg: 'd', title: 'Dune', author: 'Frank Herbert', reading: 'now' }], read: null };
  assert.equal(L.sync(lib, on).started, 1);
  assert.deepEqual([lib.books[0].reading, lib.waiting.length], ['now', 0]);
  L.sync(lib, { ...shelf([]), sure: false }); assert.equal(lib.books[0].reading, 'now');
  L.sync(lib, { toRead: null, read: null }); assert.equal(lib.books[0].reading, 'now');
  L.sync(lib, shelf([])); assert.equal(lib.books[0].reading, undefined);
});

test('sync: a saved suggestion that is started keeps its place and is marked', () => {
  const { lib, a } = three(); L.setNext(lib, { books: [idea('New', 'N', [a])] });
  L.sync(lib, { toRead: [{ sg: 'n1', title: 'New', author: 'N', reading: 'now' }], read: null });
  assert.deepEqual([lib.next.length, lib.next[0].sg, lib.next[0].reading, lib.waiting.length], [1, 'n1', 'now', 0]);
});

test('pile: an unknown book is looked up once, and placed if it is found', () => {
  const lib = oneBook(); L.sync(lib, { toRead: [{ sg: 's1', title: 'Fresh', author: 'A', reading: 'now' }, { sg: 's2', title: 'Lost', author: 'B' }], read: null });
  L.applyPile(lib, ['s1', 's2'], { books: [{ id: 's1', known: false }, { id: 's2', known: false }] });
  assert.deepEqual([L.unsorted(lib).length, L.unfound(lib).length], [0, 2]);
  L.applyPile(lib, ['s1', 's2'], { books: [pileReply('s1', 'P/X'), { id: 's2', known: false }] }, true);
  assert.deepEqual([lib.next.map(n => [n.title, n.reading]), L.unfound(lib).length, lib.waiting.length], [[['Fresh', 'now']], 0, 1]);
});

test('sync: finishing a to-read book keeps its subjects and brings date, rating and review', () => {
  const lib = oneBook();
  L.sync(lib, shelf([['s1', 'Emma']])); L.applyPile(lib, ['s1'], { books: [pileReply('s1', 'P/X')] });
  L.sync(lib, shelf([], [{ sg: 's1', title: 'Emma', author: 'A Writer', reads: [{ date: '2026-01-02', rating: 4.25 }], review: 'Good.\n\nVery.' }]));
  const b = lib.books[1];
  assert.deepEqual([b.status, b.reads, b.review, lib.next.length, L.pending(lib).length], ['mapped', [{ date: '2026-01-02', rating: 4.25 }], 'Good.\n\nVery.', 0, 0]);
});

test('sync: an edit made here stays until StoryGraph itself changes', () => {
  const lib = oneBook(), [id] = ids(lib), on = (rating, date = '2025-01-01') => shelf([], [{ sg: 'd', title: 'Dune', author: 'Frank Herbert', reads: [{ date, rating }], review: '' }]);
  L.setReads(lib, id, [{ date: '2025-01-01', rating: 4 }]);
  L.sync(lib, on(4)); assert.equal(lib.books.length, 1); assert.equal(lib.books[0].reads.length, 1);
  L.setReads(lib, id, [{ date: '2025-01-01', rating: 3 }]);
  L.sync(lib, on(4)); assert.equal(lib.books[0].reads[0].rating, 3);
  L.sync(lib, on(5)); assert.deepEqual(lib.books[0].reads, [{ date: '2025-01-01', rating: 5 }]);
});

test('sync: a failed or suspiciously short read deletes nothing', () => {
  const lib = oneBook(), pile = [...Array(30).keys()].map(i => ['s' + i, 'Book ' + i]);
  L.sync(lib, shelf(pile));
  L.sync(lib, { toRead: null, read: null }); assert.equal(lib.waiting.length, 30);
  assert.equal(L.sync(lib, shelf([])).held, 30); assert.equal(lib.waiting.length, 30);
  L.sync(lib, shelf(pile)); L.sync(lib, shelf([])); assert.equal(lib.waiting.length, 30);     // back to normal in between
  L.sync(lib, shelf([])); assert.equal(lib.waiting.length, 0);                                // twice running: believed
  L.sync(lib, shelf([], [])); assert.equal(lib.books.length, 1);
});

test('sync: a book removed here is not brought back', () => {
  const lib = oneBook(), on = shelf([], [{ sg: 'd', title: 'Dune', author: 'Frank Herbert', reads: [], review: '' }]);
  L.sync(lib, on); L.removeBook(lib, ids(lib)[0]); L.sync(lib, on);
  assert.equal(lib.books.length, 0);
});

test('sync: new suggestions and Clear leave the to-read pile alone', () => {
  const lib = oneBook();
  L.sync(lib, shelf([['s1', 'Emma'], ['s2', 'Zed']])); L.applyPile(lib, ['s1'], { books: [pileReply('s1', 'P/X')] });
  assert.equal(L.setNext(lib, { books: [{ title: 'Zed', author: 'A Writer', topics: [{ branch: 'P', name: 'X' }] }, { title: 'New', author: 'N', topics: [{ branch: 'P', name: 'X' }] }] }), 1);
  L.clearNext(lib);
  assert.deepEqual(lib.next.map(n => n.title), ['Emma']);
});

test('sync: reading a book again keeps the earlier date', () => {
  const lib = oneBook(), on = (times, id, date, rating) => shelf([], [{ sg: 'd', title: 'Dune', author: 'Frank Herbert', times, reads: [{ id, date, rating }], review: '' }]);
  L.sync(lib, on(1, 'a', '2024-01-01', 4)); L.sync(lib, on(2, 'b', '2026-01-01', 5)); L.sync(lib, on(2, 'b', '2026-01-02', 5));
  assert.deepEqual(lib.books[0].reads, [{ date: '2024-01-01', rating: 4 }, { date: '2026-01-02', rating: 5 }]);
});

test('sync: a translation is known by its author, date and rating', () => {
  const lib = oneBook(); L.setReads(lib, ids(lib)[0], [{ date: '2025-05-05', rating: 4 }]);
  assert.equal(L.sync(lib, shelf([], [{ sg: 'd', title: 'Der Wüstenplanet', author: 'Frank Herbert', reads: [{ id: 'a', date: '2025-05-05', rating: 4 }], review: 'Gut' }])).finished, 0);
  assert.deepEqual([lib.books.length, lib.books[0].review, lib.books[0].reads.length], [1, 'Gut', 1]);
});

test('next: picks from the pile are marked, explained, and cleared', () => {
  const lib = oneBook();
  L.sync(lib, shelf([['s1', 'Emma']])); L.applyPile(lib, ['s1'], { books: [pileReply('s1', 'P/X')] });
  assert.equal(L.setNext(lib, { books: [], from_to_read: [{ id: lib.next[0].id, why: 'now' }] }), 1);
  assert.deepEqual([lib.next[0].pick, lib.next[0].why], [true, 'now']);
  L.clearNext(lib); assert.equal(lib.next[0].pick, undefined); assert.equal(lib.next.length, 1);
});

test('sync: when the lists may have gaps, books are added but none removed', () => {
  const lib = oneBook(); L.sync(lib, shelf([['s1', 'Emma'], ['s2', 'Zed']]));
  const d = L.sync(lib, { ...shelf([['s3', 'New']]), sure: false });
  assert.deepEqual([d.added, d.removed, lib.waiting.length], [1, 0, 3]);
});

const { readExport } = require('../src/export');
const CSV = '\uFEFFTitle,Authors,Contributors,Read Status,Last Date Read,Dates Read,Read Count,Star Rating,Review\r\n'
  + 'Dune,Frank Herbert,,read,2026/02/03,"2024/01/01-2024/01/09, 2026/01/20-2026/02/03",2,4.25,"<div>Said ""spice"", twice.<br><br>Good &amp; long</div>"\r\n'
  + '"Emma, Annotated",Jane Austen,,to-read,,,0,,\r\nWalden,Henry Thoreau,,did-not-finish,,,0,,\r\n';

test('export: quotes, line breaks, rereads and reviews come through', () => {
  const s = readExport(CSV);
  assert.deepEqual(s.toRead.map(b => b.title), ['Emma, Annotated']);
  assert.deepEqual(s.read[0], { title: 'Dune', author: 'Frank Herbert', times: 2, reads: [{ date: '2024-01-09', rating: 4.25 }, { date: '2026-02-03', rating: 4.25 }], review: 'Said "spice", twice.\n\nGood & long' });
  assert.throws(() => readExport('Name,Price\nx,1'), /isn’t a StoryGraph export/);
  assert.throws(() => readExport('Title,Read Status\n"Dune,read'), /cut off/);
  assert.throws(() => readExport('Title,Read Status\n'), /no books/);
});

test('export and site: taking turns makes no doubles and loses no reading', () => {
  const lib = oneBook(), site = { toRead: [{ sg: 's9', title: 'Emma, Annotated', author: 'Jane Austen' }], read: [{ sg: 'd', title: 'Dune', author: 'Frank Herbert', times: 2, reads: [{ id: 'z', date: '2026-02-03', rating: 4.25 }], review: 'Said "spice", twice.\n\nGood & long' }] };
  for (const s of [readExport(CSV), site, readExport(CSV), site, site]) {
    L.sync(lib, s);
    assert.deepEqual([lib.books.length, lib.waiting.length, lib.books[0].reads.map(r => r.date)], [1, 1, ['2024-01-09', '2026-02-03']]);
  }
  assert.equal(lib.waiting[0].sg, 's9');
});

test('sync: a guessed page cannot spoil dates or reviews already known', () => {
  const book = (i, x = {}) => ({ sg: 'g' + i, title: 'Book ' + i, author: 'Ann Writer' + i, times: 1, reads: [{ id: '', date: `2025-01-0${i}`, rating: 4 }], review: 'Mine ' + i, ...x });
  const five = f => [1, 2, 3, 4, 5].map(i => book(i, f?.(i)));
  const lib = oneBook(); L.sync(lib, { toRead: null, read: five() });
  const before = JSON.stringify(lib.books);
  L.sync(lib, { toRead: null, read: five(() => ({ reads: [{ id: '', date: null, rating: null }], review: 'A blurb' })), guess: true });
  assert.equal(JSON.stringify(lib.books), before);
  // When it agrees with what is known, what is new in it is believed.
  L.sync(lib, { toRead: null, read: five(i => (i === 5 ? { review: 'Changed my mind' } : {})), guess: true });
  assert.deepEqual(lib.books.slice(-2).map(b => b.review), ['Mine 4', 'Changed my mind']);
});
