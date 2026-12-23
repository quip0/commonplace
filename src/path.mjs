// The most telling chain between two books. Each step is a direct tie, a shared
// subject or, failing those, a shared main branch. A tie says the most, so it
// costs least; a crowded subject says little, so it costs more.
//
// Returns [{ book }, { book, via }, …], where via is { tie }, { topic } or
// { branch } and joins a book to the one before it. Null when nothing does.

export function findPath(lib, from, to) {
  const topics = new Map(lib.topics.map(t => [t.id, { ...t, books: [] }]));
  const mine = new Map(lib.books.map(b => [b.id, []]));
  for (const l of lib.links) {
    if (!topics.has(l.topic) || !mine.has(l.book)) continue;
    topics.get(l.topic).books.push(l.book);
    mine.get(l.book).push(topics.get(l.topic));
  }
  if (!mine.has(from) || !mine.has(to) || from === to) return null;

  const steps = id => {
    const best = new Map();
    const offer = (book, cost, via) => { if (book !== id && mine.has(book) && !(best.get(book)?.cost <= cost)) best.set(book, { cost, via }); };
    for (const tie of lib.ties) if (tie.a === id || tie.b === id) offer(tie.a === id ? tie.b : tie.a, 1, { tie });
    for (const t of mine.get(id)) for (const b of t.books) offer(b, 1.5 + .35 * Math.log2(t.books.length), { topic: t.id });
    for (const { branch } of mine.get(id)) for (const t of topics.values()) if (t.branch === branch) for (const b of t.books) offer(b, 15, { branch });       // only when nothing better leads there
    return best;
  };

  const seen = new Map([[from, { cost: 0 }]]), done = new Set();
  for (;;) {
    let at = null;
    for (const [id, s] of seen) if (!done.has(id) && (at === null || s.cost < seen.get(at).cost)) at = id;
    if (at === null) return null;
    if (at === to) break;
    done.add(at);
    for (const [book, { cost, via }] of steps(at)) {
      const sum = seen.get(at).cost + cost;
      if (!(seen.get(book)?.cost <= sum)) seen.set(book, { cost: sum, via, back: at });
    }
  }
  const path = [];
  for (let id = to; id; id = seen.get(id).back) path.unshift({ book: id, via: seen.get(id).via });
  return path;
}
