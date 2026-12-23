// The map: books as plain dots in a slowly turning 3D cloud, grouped by main
// branch and joined by the subjects they share. Sub-branches stay out of sight
// until a book is opened, then ring it.
// At rest everything is one colour, and distance shows only as size and opacity.
// What you touch takes the colour of its main branch, then slowly lets it go.

const COLOR = '244,244,246';
const TAU = Math.PI * 2;
const SERIF = 'ui-serif, "New York", Georgia, serif';
const SANS = 'system-ui, sans-serif';
const LINES_PER_BOOK = 3;             // the strongest connections drawn for each book
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// White at rest, a node's own colour as its tint rises.
const paint = (n, alpha) => {
  const k = n.tint || 0, c = n.rgb;
  return k < .01 || !c ? `rgba(${COLOR},${alpha})` : `rgba(${[244, 244, 246].map((w, i) => Math.round(w + (c[i] - w) * k))},${alpha})`;
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const glide = k => { const x = clamp(k, 0, 1); return 1 - (1 - x) ** 3; };        // quick away, soft landing
const swing = k => { const x = clamp(k, 0, 1); return (1 - Math.cos(x * Math.PI)) / 2; };
const STEP = 260;                     // from one book of a path to the next, in ms
// Follows a target with a little give, for things that answer the pointer.
const spring = (n, want, dt) => {
  let x = n.halo || 0, v = n.give || 0;
  if (calm.matches) { n.halo = want; return; }
  for (let i = 0; i < 4; i++) { const d = dt / 4000; v += ((want - x) * 300 - v * 21) * d; x += v * d; }
  n.halo = Math.max(0, x); n.give = v;
};
const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
const short = s => { const t = s.split(/:\s/)[0]; return t.length > 30 ? t.slice(0, 28).trimEnd() + '…' : t; };

const middle = books => {
  const c = { x: 0, y: 0, z: 0 };
  for (const b of books) { c.x += b.x / books.length; c.y += b.y / books.length; c.z += b.z / books.length; }
  return c;
};

export class BookMap {
  constructor(canvas, { onSelect, onSettle, booksOf, colorOf, onTouch }) {
    this.onTouch = onTouch;                          // told which branch's colour the pointer is bringing out
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSelect = onSelect;
    this.onSettle = onSettle;
    this.booksOf = booksOf;                          // the books of a path or an answer, by its id
    this.colorOf = colorOf;                          // a main branch's [r, g, b]
    this.hint = null;                                // a book or branch pointed at outside the map
    this.anchor = null;                              // a book marked as the start of a path
    this.cam = { yaw: .4, pitch: .28, x: 0, y: 0, z: 0, zoom: 0, cx: 0, cy: 0 };
    this.goal = { x: 0, y: 0, z: 0, zoom: 1, cx: 0, cy: 0 };
    this.pan = { x: 0, y: 0, z: 0 };                 // where the view sits when nothing is open, or its offset from what is
    this.speed = {};                                 // of the camera, so it starts and stops softly
    this.spin = 0; this.scale = 1; this.last = 0;
    this.sparks = []; this.thinking = false;
    this.pile = false;                               // whether the whole to-read pile is showing
    this.inset = { left: 0, right: 0, bottom: 0 };
    this.reset();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.listen();
    document.addEventListener('visibilitychange', () => this.wake());
    this.wake();
  }

  reset() {
    this.books = []; this.lines = [];
    this.ghosts = new Map();                         // books to read next, drawn hollow
    this.byId = new Map(); this.topics = new Map(); this.branches = new Map();
    this.selected = null; this.hover = null; this.matches = null;
    this.ring = []; this.leaving = []; this.heat = 0;
    this.until = null;                               // the timeline's moment; null shows everything
  }

  // ---------- data ----------

  setData(lib, reading, places) {
    const first = !this.books.length, arrived = [];
    const old = this.byId;
    this.books = lib.books.map(ref => {
      let n = old.get(ref.id);
      if (!n) {
        const at = places[ref.id];
        const a = hash(ref.id) * TAU, u = hash(ref.id + 'u') * 2 - 1, r = 220;
        const flat = Math.sqrt(1 - u * u) * r;
        n = { id: ref.id, vx: 0, vy: 0, vz: 0, alpha: 0, label: 0, fresh: !at };
        [n.x, n.y, n.z] = at || [Math.cos(a) * flat, u * r, Math.sin(a) * flat];
      }
      if (!first && ref.status === 'mapped' && n.ref?.status !== 'mapped') arrived.push(n);
      return Object.assign(n, { ref, book: true, home: null, times: (ref.reads || []).filter(x => x.date).map(x => Date.parse(x.date)).sort((a, b) => a - b), text: short(ref.title), busy: reading.includes(ref.id), near: new Map() });
    });
    this.byId = new Map(this.books.map(n => [n.id, n]));

    // Topics and branches share a shape: a name and the books under it.
    const group = (id, text) => ({ id, text, books: [], alpha: 0, label: 0 });
    const labels = this.branches;                       // keep their fade across updates
    this.branches = new Map(); this.topics = new Map();
    for (const t of lib.topics) {
      this.topics.set(t.id, Object.assign(group(t.id, t.name), { branch: t.branch }));
      const id = 'branch:' + t.branch;
      if (!this.branches.has(id)) this.branches.set(id, Object.assign(group(id, t.branch), { isBranch: true, homes: [], label: labels.get(id)?.label || 0, tint: labels.get(id)?.tint || 0 }));
    }
    for (const l of lib.links) {
      const book = this.byId.get(l.book), topic = this.topics.get(l.topic);
      if (!book || !topic) continue;
      topic.books.push(book);
      const branch = this.branches.get('branch:' + topic.branch);
      if (!branch.books.includes(book)) branch.books.push(book);
      if (l.main) { branch.homes.push(book); book.home = branch; }
    }
    for (const t of [...this.topics.values(), ...this.branches.values()]) t.rgb = this.colorOf(t.branch || t.text);
    for (const n of this.books) n.rgb = n.home?.rgb || null;

    // How close two books are. A shared sub-branch counts for most, less so
    // when it is crowded; sharing only a home branch counts a little.
    const join = (a, b, v) => { a.near.set(b, (a.near.get(b) || 0) + v); b.near.set(a, (b.near.get(a) || 0) + v); };
    const pairs = (books, v) => { for (let p = 0; p < books.length; p++) for (let q = p + 1; q < books.length; q++) join(books[p], books[q], v); };
    for (const t of this.topics.values()) pairs(t.books, 3 / Math.sqrt(t.books.length));
    for (const b of this.branches.values()) pairs(b.homes, .8 / Math.sqrt(b.homes.length));
    const ghosts = this.ghosts;
    this.ghosts = new Map(lib.next.map(ref => [ref.id, Object.assign(ghosts.get(ref.id) || { id: ref.id, alpha: 0, label: 0 }, {
      half: ref.reading === 'now',                       // being read: half filled, and always in sight
      r: ref.sg && !ref.pick && ref.reading !== 'now' ? 5 : 7, quiet: !!ref.sg && !ref.pick && ref.reading !== 'now',       // quiet ones stay out of sight until something calls for them
      ref, ghost: true, rgb: this.colorOf(ref.topics[0].branch), text: short(ref.title), books: ref.from.map(f => this.byId.get(f.book)).filter(Boolean),
    })]));

    this.ties = lib.ties.map(t => [this.byId.get(t.a), this.byId.get(t.b)]).filter(([a, b]) => a && b);
    for (const [a, b] of this.ties) join(a, b, 2);

    const lines = new Map(), drawn = new Map((this.lines || []).map(l => [l.id, l]));
    for (const n of this.books) {
      n.r = 4.2 + 1.1 * Math.sqrt(Math.min(n.near.size, 16));
      for (const [m, v] of [...n.near].sort((a, b) => b[1] - a[1]).slice(0, LINES_PER_BOOK)) {
        const id = [n.id, m.id].sort().join();
        const { born, base = 0, on = 0, run = 0 } = drawn.get(id) || {};
        lines.set(id, { id, a: n, b: m, v, born, base, on, run });
      }
    }
    this.lines = [...lines.values()];
    const before = this.shape;
    this.shape = [...lines.keys(), ...this.books.map(n => n.id + n.home?.id)].sort().join(' ');

    this.splash(arrived);
    this.placeGhosts();
    if (this.selected) this.select(this.selected.id);
    this.hover = null;

    if (this.books.some(n => n.fresh) || (!first && this.shape !== before)) {
      this.heat = 1;
      if (first) { for (let i = 0; i < 500; i++) this.tick(); this.settle(); }
      for (const n of this.books) n.fresh = false;
    }
    this.frame();
    if (first) this.cam.zoom = this.goal.zoom * .8;     // opens with a small step forward
    this.wake();
  }

  settle() {
    this.heat = 0;
    this.placeGhosts();
    this.onSettle(Object.fromEntries(this.books.map(n => [n.id, [n.x, n.y, n.z].map(Math.round)])));
  }

  // Each one sits just outside the books that lead to it, where the map could grow.
  placeGhosts() {
    const set = [], many = this.ghosts.size > 40;
    for (const g of this.ghosts.values()) {
      const kin = g.books.length ? g.books : [...this.topics.values()].filter(t => g.ref.topics.some(x => x.name === t.text)).flatMap(t => t.books);
      const c = middle(kin), a = hash(g.id) * TAU, u = hash(g.id + 'u') * 2 - 1, d = Math.hypot(c.x, c.y, c.z) || 1;
      const out = { x: c.x / d + Math.cos(a) * .7, y: c.y / d + u * .7, z: c.z / d + Math.sin(a) * .7 };
      const len = Math.hypot(out.x, out.y, out.z) || 1, reach = g.quiet ? 70 + hash(g.id + 'r') * 170 : 80, room = g.quiet ? 30 : 52;
      const p = { x: c.x + out.x / len * reach, y: c.y + out.y / len * reach, z: c.z + out.z / len * reach };
      for (let i = 0; i < (many ? 6 : 24); i++) for (const n of [...this.books, ...set]) {
        const dx = p.x - n.x, dy = p.y - n.y, dz = p.z - n.z, gap = Math.hypot(dx, dy, dz) || 1;
        if (gap < room) { const k = (room - gap) / gap * .5; p.x += dx * k; p.y += dy * k; p.z += dz * k; }
      }
      set.push(p);
      if (g.x === undefined) Object.assign(g, p);
      g.to = p;                                          // it glides there
    }
  }

  tick() {
    const { books, heat } = this;
    for (let i = 0; i < books.length; i++) {
      const a = books[i];
      for (let j = i + 1; j < books.length; j++) {
        const b = books[j];
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const d2 = Math.max(dx * dx + dy * dy + dz * dz, 25), d = Math.sqrt(d2);
        const f = Math.min(16000 / d2, 20) * heat / d;
        a.vx -= dx * f; a.vy -= dy * f; a.vz -= dz * f;
        b.vx += dx * f; b.vy += dy * f; b.vz += dz * f;
      }
    }
    for (const { a, b, v } of this.lines) {
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const d = Math.hypot(dx, dy, dz) || 1;
      const f = (d - 90) / d * .022 * Math.min(v, 5) ** .5 * heat;
      a.vx += dx * f; a.vy += dy * f; a.vz += dz * f;
      b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
    }
    for (const { homes } of this.branches.values()) {
      if (homes.length < 2) continue;
      const c = middle(homes);
      for (const n of homes) { n.vx += (c.x - n.x) * .035 * heat; n.vy += (c.y - n.y) * .035 * heat; n.vz += (c.z - n.z) * .035 * heat; }
    }
    for (const n of books) {
      // Pulled in harder from above and below, to suit a wide window.
      n.vx -= n.x * .012 * heat; n.vy -= n.y * .030 * heat; n.vz -= n.z * .012 * heat;
      n.x += n.vx *= .6; n.y += n.vy *= .6; n.z += n.vz *= .6;
    }
    if (this.ghosts.size <= 40) this.placeGhosts();      // a whole pile waits until the books have settled
    this.heat *= .988;
    if (this.heat < .02) this.settle();
  }

  // ---------- focus and camera ----------

  select(id) {
    const s = this.byId.get(id) || this.topics.get(id) || this.branches.get(id) || this.ghosts.get(id) || this.gather(id);
    if (s?.id !== this.selected?.id) {
      this.turn = s?.set && s.books.length > 1 ? this.bestYaw(s.books) : null;
      // Opening centres on it and closing stays there, at whatever zoom you were.
      const from = this.goal, close = this.scale > 1.05;
      this.pan = !s && close ? { x: from.x, y: from.y, z: from.z } : { x: 0, y: 0, z: 0 };
      if (!close) this.scale = 1;
    }
    if (s && s.id !== this.selected?.id) this.splash(s.books || [s], s.path ? STEP : 28);
    if (s?.id !== this.selected?.id) { this.opened = performance.now(); this.leaving = this.ring.filter(i => i.of?.book); }
    this.selected = s;
    this.hover = this.hint = null;
    this.ring = [];
    if (s?.book) {
      this.ring = [...this.topics.values()].filter(i => i.books.includes(s));
      this.ring.forEach((i, k) => { i.angle = (k + .5) / this.ring.length * TAU - Math.PI / 2; i.alpha = i.label = 0; i.of = s; });
      this.leaving = this.leaving.filter(i => !this.ring.includes(i));
    } else if (s && !s.ghost && !s.set) {
      Object.assign(s, middle(s.books));
      this.ring = [s]; s.of = null;
      this.leaving = this.leaving.filter(i => i !== s);
    }
    this.frame();
    this.wake();
  }

  // Colour bursts out of these, one after another.
  splash(nodes, apart = 0) {
    if (calm.matches) return;
    nodes.forEach((n, i) => { n.pulse = 1; n.wait = i * apart; });
    this.wake();
  }

  // While Claude works, signals run between the books.
  think(on) { if (on !== this.thinking) { this.thinking = on; this.wake(); } }

  showPile(on) { if (on === this.pile) return; this.pile = on; this.frame(); this.wake(); }

  // Several books opened at once: a path, in order, or the books of an answer.
  gather(id) {
    const books = id && this.booksOf(id)?.map(b => this.byId.get(b) || this.ghosts.get(b)).filter(Boolean);
    return books ? { id, set: true, path: id.startsWith('path:'), text: '', books, ...middle(books) } : null;
  }

  // The angle that keeps these books furthest apart on screen, not far from this one.
  bestYaw(books) {
    let best = this.cam.yaw, most = -1;
    for (let i = -18; i < 18; i++) {
      const yaw = this.cam.yaw + i * TAU / 36, c = Math.cos(yaw), d = Math.sin(yaw), p = Math.sin(this.cam.pitch), q = Math.cos(this.cam.pitch);
      const at = books.map(b => [b.x * c + b.z * d, b.y * q - (b.z * c - b.x * d) * p]);
      let gap = 70;                                      // further apart than this is no better
      for (let a = 0; a < at.length; a++) for (let b = a + 1; b < at.length; b++) gap = Math.min(gap, Math.hypot(at[a][0] - at[b][0], (at[a][1] - at[b][1]) * 1.3));
      const score = gap - Math.abs(i) * .5;
      if (score > most) { most = score; best = yaw; }
    }
    return best;
  }

  // Zooms about a point on screen, so what is under the pointer stays there.
  zoomAt(x, y, by) {
    const { goal, pan } = this;
    const was = goal.zoom, now = performance.now();
    // One gesture keeps one anchor, however the dots shift under it.
    if (!(now - this.zoomed < 400)) this.depthAt = this.hover?.s || 1;
    this.zoomed = now; this.spin = 0;
    this.scale = clamp(this.scale * by, .02, 1000);        // only to keep the numbers sane
    this.frame();
    if (this.scale <= 1) this.pan = { x: 0, y: 0, z: 0 };  // all in view again: back to the middle
    else {
      const k = (1 / was - 1 / goal.zoom) / this.depthAt;
      const dx = (x - goal.cx) * k, dy = (y - goal.cy) * k;
      pan.x += dx * this.cosY + dy * this.sinP * this.sinY;
      pan.y += dy * this.cosP;
      pan.z += dx * this.sinY - dy * this.sinP * this.cosY;
    }
    this.frame();
    this.wake();
  }

  fit() { this.scale = 1; this.pan = { x: 0, y: 0, z: 0 }; this.frame(); this.wake(); }

  // Shows the map as it stood at a moment. Infinity is now, undated books and all.
  showAt(time) {
    const was = this.until;
    this.until = time;
    if (time !== null && was !== null && time > was) for (const n of this.books) {
      if (n.times.length ? n.times.some(t => t > was && t <= time) : time === Infinity) { n.pulse = 1; n.wait = 0; }
    }
    this.wake();
  }
  gone(n) { return this.until !== null && (n.ghost || (n.times[0] ?? Infinity) > this.until) && !(this.until === Infinity && !n.ghost); }

  highlight(ids) { this.matches = ids && new Set(ids); this.wake(); }
  setInset(inset) { Object.assign(this.inset, inset); this.frame(); this.wake(); }

  frame() {
    const w = this.w - this.inset.right, h = this.h - this.inset.bottom;
    let wide = 60, tall = 60;
    for (const n of [...this.books, ...[...this.ghosts.values()].filter(g => this.pile || !g.quiet)]) { wide = Math.max(wide, Math.hypot(n.x, n.z)); tall = Math.max(tall, Math.abs(n.y) + wide * .22); }
    this.radius = wide;
    const all = Math.min((w / 2 - 80) / wide, (h / 2 - 80) / tall, 2.2) * .92;
    const s = this.selected, { pan } = this;
    Object.assign(this.goal, { x: (s?.x || 0) + pan.x, y: (s?.y || 0) + pan.y, z: (s?.z || 0) + pan.z, zoom: all * (s && !s.set ? 1.25 : 1) * this.scale, cx: (w + (s ? 0 : this.inset.left)) / 2, cy: h / 2 - (s ? 0 : 8) });
  }

  project(p) {
    const { cam } = this;
    const x = p.x - cam.x, y = p.y - cam.y, z = p.z - cam.z;
    const x1 = x * this.cosY + z * this.sinY, z1 = z * this.cosY - x * this.sinY;
    const y2 = y * this.cosP - z1 * this.sinP, z2 = z1 * this.cosP + y * this.sinP;
    const far = this.radius * 3.2;
    const s = far / Math.max(far + z2, far * .25);              // z2 grows away from the viewer
    p.sx = cam.cx + x1 * s * cam.zoom; p.sy = cam.cy + y2 * s * cam.zoom;
    p.s = s; p.depth = clamp(z2 / this.radius * .5 + .5, 0, 1); // 0 near, 1 far
  }

  resize() {
    this.w = this.canvas.clientWidth; this.h = this.canvas.clientHeight; this.dpr = devicePixelRatio || 1;
    this.canvas.width = Math.round(this.w * this.dpr); this.canvas.height = Math.round(this.h * this.dpr);
    this.frame();
    if (!this.cam.cx) { this.cam.cx = this.goal.cx; this.cam.cy = this.goal.cy; }
    this.wake();
  }

  // ---------- input ----------

  at(x, y) {
    let best = null, near = Infinity;
    if (!this.selected && !this.matches) for (const b of this.branches.values()) {
      if (b.label > .3 && b.box && x > b.box[0] && x < b.box[2] && y > b.box[1] && y < b.box[3]) return b;
    }
    for (const n of [...this.books, ...this.ghosts.values(), ...this.ring]) {
      const d = Math.hypot(n.sx - x, n.sy - y);
      if (n.alpha > .08 && d < Math.max(14, n.sr + 7) && d + (n.depth || 0) * 6 < near) { best = n; near = d + (n.depth || 0) * 6; }
    }
    return best;
  }

  listen() {
    const c = this.canvas;
    let down = null;
    c.addEventListener('pointerdown', e => {
      if (e.button) return;
      c.setPointerCapture(e.pointerId);
      down = { x: e.clientX, y: e.clientY, hit: this.at(e.clientX, e.clientY), moved: false };
      this.pressed = down.hit; this.wake();
      this.spin = 0;
    });
    c.addEventListener('pointermove', e => {
      this.pointer = { x: e.clientX, y: e.clientY };
      if (!down) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (!down.moved && Math.hypot(dx, dy) < 4) return;
      down.moved = true; this.dragging = true; this.hover = this.pressed = null;
      this.cam.yaw -= dx * .006;
      this.cam.pitch = clamp(this.cam.pitch + dy * .005, -1.3, 1.3);
      this.spin = -dx * .006 * 60;                               // carries on when let go
      down.x = e.clientX; down.y = e.clientY;
    });
    c.addEventListener('pointerup', () => { this.pressed = null; if (down && !down.moved) this.onSelect(down.hit ? down.hit.id : null); down = null; this.dragging = false; });
    c.addEventListener('pointercancel', () => { down = this.pressed = null; this.dragging = false; });
    c.addEventListener('pointerleave', () => { this.pointer = null; });
    c.addEventListener('wheel', e => {
      e.preventDefault();
      this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? .012 : .003)));
    }, { passive: false });
  }

  // ---------- drawing ----------

  wake() {
    this.stir = performance.now() + 1200;                // full rate until things have settled
    cancelAnimationFrame(this.raf);
    if (document.hidden) return;
    const step = t => {
      this.raf = requestAnimationFrame(step);
      // Full rate while something is happening, half while it only turns.
      const busy = t < this.stir || this.thinking || this.sparks.length || this.heat || this.turn || this.selected?.path || this.until !== null || this.hover || this.dragging || Math.abs(this.spin) > .2 || Math.abs(this.cam.zoom / this.goal.zoom - 1) > .004;
      if (!busy && t - this.last < 30) return;
      if (this.heat) { this.tick(); this.frame(); }
      this.draw(t);
    };
    this.raf = requestAnimationFrame(step);
  }

  draw(t) {
    const { ctx, cam, goal } = this;
    const dt = Math.min(60, t - this.last || 16); this.last = t;
    const ease = 1 - Math.exp(-dt / 150);
    if (calm.matches || t - this.zoomed < 500) for (const k of Object.keys(goal)) { cam[k] += (goal[k] - cam[k]) * (calm.matches ? 1 : ease); this.speed[k] = 0; }
    else {                                               // a damped spring: eases away as well as in
      const w = 2 / 260, x = w * dt, fade = 1 / (1 + x + .48 * x * x + .235 * x * x * x);
      for (const k of Object.keys(goal)) {
        const off = cam[k] - goal[k], push = ((this.speed[k] || 0) + w * off) * dt;
        this.speed[k] = ((this.speed[k] || 0) - w * push) * fade;
        cam[k] = goal[k] + (off + push) * fade;
      }
    }

    // Looked up every frame, since the map also moves under a still pointer.
    const over = this.hover;
    this.hover = this.pointer && !this.dragging ? this.at(this.pointer.x, this.pointer.y) : null;
    if (over !== this.hover) this.stir = Math.max(this.stir, t + 900);
    this.canvas.style.cursor = this.hover ? 'pointer' : '';

    const s = this.selected, hover = this.hover || this.branches.get(this.hint);
    const touched = (this.hover?.isBranch ? this.hover : this.hover?.home)?.text || '';
    if (touched !== this.touched) this.onTouch(this.touched = touched);
    const rest = calm.matches || s || hover || this.matches || this.scale > 1.5 ? 0 : .045;    // radians a second
    if (!this.dragging) { this.spin += (rest - this.spin) * (1 - Math.exp(-dt / 500)); cam.yaw += this.spin * dt / 1000; }
    if (this.dragging) this.turn = null;
    if (this.turn !== null && this.turn !== undefined) {
      cam.yaw += (this.turn - cam.yaw) * (calm.matches ? 1 : ease * .5);
      if (Math.abs(this.turn - cam.yaw) < .002) this.turn = null;
    }
    this.cosY = Math.cos(cam.yaw); this.sinY = Math.sin(cam.yaw);
    this.cosP = Math.cos(cam.pitch); this.sinP = Math.sin(cam.pitch);

    // Who matters right now, and who gets a name.
    const lit = new Set(), named = new Set();
    const focus = hover && !hover.book ? hover : s;      // a topic or branch under the pointer wins
    if (focus && !focus.book) for (const x of focus.books) { lit.add(x); named.add(x); }
    if (s?.book) {
      lit.add(s);
      for (const [a, b] of this.ties) if (a === s || b === s) { lit.add(a).add(b); named.add(a).add(b); }
    }
    if (hover?.book) named.add(hover);
    const joined = new Set();                            // the books a hovered one has lines to
    if (hover?.book && !s) for (const { a, b } of this.lines) { if (a === hover) joined.add(b); if (b === hover) joined.add(a); }
    if (s?.book) named.add(s);
    const anchor = this.byId.get(this.anchor);
    const hint = this.byId.get(this.hint);
    for (const n of [anchor, hint]) if (n) named.add(n);
    const color = (n, on) => { n.tint = (n.tint || 0) + ((on ? 1 : 0) - (n.tint || 0)) * (1 - Math.exp(-dt / (on ? 130 : 1300))); };

    const still = calm.matches, since = still ? Infinity : t - (this.opened || 0);
    if (this.books.length) this.begun ??= t;
    for (const n of this.books) {
      this.project(n);
      n.born ??= t + (t - this.begun < 100 ? hash(n.id + 'b') * 650 : 0);     // the first time, they come up one by one
      const up = still ? 1 : glide((t - n.born) / 550);
      const fade = 1 - .74 * n.depth;
      let want = fade;
      if (this.matches) want = this.matches.has(n.id) ? 1 : .08;
      else if (!s && focus) want = lit.has(n) ? 1 : .12;
      else if (s) want = lit.has(n) ? 1 : s.book && s.near.has(n) ? .34 * fade : .10;
      else if (hover?.book) want = joined.has(n) ? .85 : .4 * fade;
      else if (this.pile) want = .3 * fade;
      else if (n.busy) want = .55 + .35 * Math.sin(t / 320);
      if (n === hover || n === anchor || n === hint) want = 1;
      if (this.gone(n) || !up) want = 0;
      if (n.wait > 0) n.wait -= dt; else n.pulse = Math.max(0, (n.pulse || 0) - dt / 1800);
      color(n, !this.gone(n) && !(n.wait > 0) && (n.pulse > 0 || n === hover || n === anchor || n === hint || lit.has(n) || joined.has(n) || this.matches?.has(n.id)));
      n.alpha += (want - n.alpha) * ease;
      spring(n, n === this.pressed ? .1 : n === hover || n === anchor || n === hint ? 1 : 0, dt);
      n.open = (n.open || 0) + ((n === s ? .85 : 0) - (n.open || 0)) * ease;
      n.sr = n.r * n.s * Math.sqrt(cam.zoom) * (1 + .3 * Math.max(n.halo, n.open)) * (.3 + .7 * up);
    }

    const open = hover?.ghost ? hover : s?.ghost ? s : null;
    const under = s || (hover && !hover.book && !hover.ghost ? hover : null);
    for (const g of this.ghosts.values()) {
      for (const k of ['x', 'y', 'z']) g[k] += (g.to[k] - g[k]) * ease * .5;
      this.project(g);
      if (g.wait > 0) g.wait -= dt; else g.pulse = Math.max(0, (g.pulse || 0) - dt / 1800);
      const of = under && (under.book ? g.books.includes(under) : under.ghost ? false : under.set ? under.books.includes(g) : g.ref.topics.some(t => (under.isBranch ? t.branch : t.name) === under.text));
      const near = s ? of : false, shown = !g.quiet || (this.pile && !s);
      const want = this.gone(g) ? 0 : g === hover || g === s ? 1 : this.matches ? (this.matches.has(g.id) ? 1 : .08) : of ? .85 : s ? (g.quiet ? 0 : .1)
        : !shown ? 0 : hover ? .25 : (g.ref.saved ? .95 : .75) * (1 - .45 * g.depth);
      g.near = near;
      color(g, g === hover || g === s || of || this.matches?.has(g.id) || (this.pile && (g.quiet || g.half) && !hover && !this.gone(g)));
      g.alpha += (want - g.alpha) * ease * .6;
      spring(g, g === this.pressed ? .1 : g === hover ? 1 : 0, dt);
      g.sr = g.r * g.s * Math.sqrt(cam.zoom) * (1 + .3 * Math.max(g.halo, g === s ? .85 : 0));
    }

    for (const b of this.branches.values()) color(b, b === hover || b === s || (hover || s)?.home === b || hint?.home === b);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);

    // Lines rest faint. Touching a book sends a bright one out along each of them.
    for (const l of this.lines) {
      const { a, b } = l, from = a === hover || b === hover;
      const on = !s && (from || (focus && !focus.ghost && lit.has(a) && lit.has(b)));
      l.born ??= Math.max(a.born, b.born) + 150;
      l.base += ((s || this.matches ? 0 : .3) - l.base) * ease;
      if (on && l.on < .05) { l.run = from && !still ? 0 : 1; l.back = b === hover; }
      l.on += ((on ? 1 : 0) - l.on) * ease * (on ? 2 : 1);
      l.run = Math.min(1, l.run + dt / 260);
      const both = Math.min(a.alpha, b.alpha), up = still ? 1 : swing((t - l.born) / 700);
      this.line(a, b, both * l.base * (1 - l.on * l.run), up);
      this.line(l.back ? b : a, l.back ? a : b, both * l.on * .8, glide(l.run));
    }
    // Ties reach out from the open book.
    if (s?.book) for (const [a, b] of this.ties) if (a === s || b === s) { const o = a === s ? b : a; this.line(s, o, Math.min(s.alpha, o.alpha) * .5, glide((since - 80) / 480)); }

    if (s?.path) this.walk(s.books, since);
    else if (s?.set) for (const { a, b } of this.lines) if (lit.has(a) && lit.has(b)) this.line(a, b, Math.min(a.alpha, b.alpha) * .45, swing(since / 600));

    this.signals(t, dt);

    // Dashed, because these connections haven't been made yet.
    ctx.setLineDash([3, 5]);
    for (const g of this.ghosts.values()) for (const b of g.books) {
      const want = g === open ? .8 : g.quiet ? (s?.book && g.near && b === s ? .4 : 0) : g.near && (b === s || !s.book) ? .5 : s || hover || this.matches ? 0 : .22;
      const seen = g.seen ??= new Map(), now = (seen.get(b.id) || 0) + (want - (seen.get(b.id) || 0)) * ease;
      seen.set(b.id, now);
      this.line(g, b, g.alpha * now);
    }
    ctx.setLineDash([]);

    // Sub-branches ring an open book, or sit in the middle of their own books.
    const reach = Math.min(goal.cx, goal.cy) * .42;
    for (const i of this.ring) {
      if (i === s || still || since > 60 + this.ring.indexOf(i) * 45) i.alpha += (1 - i.alpha) * ease;
      if (i === s) this.project(i);
      else { i.sx = s.sx + Math.cos(i.angle) * reach * i.alpha; i.sy = s.sy + Math.sin(i.angle) * reach * i.alpha; }
      color(i, true);
      spring(i, i === this.pressed ? .1 : i === hover ? 1 : 0, dt);
      i.sr = i === s ? 5 : 3.5 + 1.5 * i.halo;
      for (const x of i.books) {
        const own = x === s;
        this.line(i, x, i.alpha * (own ? .55 : i === focus ? .6 : 0));
      }
    }

    // The ones just closed draw back into their book.
    this.leaving = this.leaving.filter(i => i.alpha > .02 && !still);
    for (const i of this.leaving) {
      i.alpha -= i.alpha * ease * 1.5; i.halo = 0; i.sr = 3.5;
      i.sx = i.of.sx + Math.cos(i.angle) * reach * i.alpha; i.sy = i.of.sy + Math.sin(i.angle) * reach * i.alpha;
      this.line(i, i.of, i.alpha * .55);
    }

    for (const n of [...this.books].sort((a, b) => lit.has(a) - lit.has(b) || b.depth - a.depth)) this.dot(n);   // lit ones on top
    for (const g of [...this.ghosts.values()].sort((a, b) => b.depth - a.depth)) this.dot(g);
    for (const i of [...this.leaving, ...this.ring]) this.dot(i);
    if (hover && !hover.isBranch) this.dot(hover);       // never hidden behind a nearer one
    this.names(named, ease);
  }

  // The chain between two books. It is drawn a step at a time, as each book
  // lights up; then a spark keeps running along it.
  walk(books, since) {
    for (let i = 1; i < books.length; i++) this.line(books[i - 1], books[i], Math.min(books[i - 1].alpha, books[i].alpha) * .75, swing(since / STEP - i + 1));
    const t = since - books.length * STEP - 300;
    if (calm.matches || books.length < 2 || t < 0) return;
    const at = t / 1100 % (books.length - .2), i = Math.floor(at);
    if (books[i + 1]) this.spark(books[i], books[i + 1], at - i, 3, 1);
  }

  // A point of light part of the way from a to b, with a short tail.
  spark(a, b, k, size, alpha) {
    const { ctx } = this, on = x => { const e = swing(x); return [a.sx + (b.sx - a.sx) * e, a.sy + (b.sy - a.sy) * e]; };
    const [x, y] = on(k), [u, v] = on(Math.max(0, k - .22)), n = k < .5 ? a : b;
    const tail = ctx.createLinearGradient(u, v, x, y);
    tail.addColorStop(0, paint(n, 0)); tail.addColorStop(1, paint(n, alpha * .8));
    ctx.strokeStyle = tail; ctx.lineWidth = size * .9; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(u, v); ctx.lineTo(x, y); ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.fillStyle = paint(n, alpha);
    ctx.beginPath(); ctx.arc(x, y, size, 0, TAU); ctx.fill();
  }

  signals(t, dt) {
    if (this.thinking && !calm.matches && this.lines.length && t > (this.nextSpark || 0)) {
      const l = this.lines[Math.floor(Math.random() * this.lines.length)], back = Math.random() < .5;
      this.sparks.push({ a: back ? l.b : l.a, b: back ? l.a : l.b, k: 0 });
      this.nextSpark = t + 170;
    }
    for (const p of this.sparks) { p.k += dt / 900; this.spark(p.a, p.b, Math.min(1, p.k), 1.8, Math.sin(Math.min(1, p.k) * Math.PI) * Math.max(.35, Math.min(p.a.alpha, p.b.alpha))); }
    this.sparks = this.sparks.filter(p => p.k < 1);
  }

  // `k` is how much of it is drawn, starting at a.
  line(a, b, alpha, k = 1) {
    if (alpha < .01 || k <= 0) return;
    const { ctx } = this;
    if ((a.tint || 0) + (b.tint || 0) > .03) {            // runs from one end's colour to the other's
      const g = ctx.createLinearGradient(a.sx, a.sy, b.sx, b.sy);
      g.addColorStop(0, paint(a, alpha)); g.addColorStop(1, paint(b, alpha));
      ctx.strokeStyle = g;
    } else ctx.strokeStyle = `rgba(${COLOR},${alpha})`;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(a.sx + (b.sx - a.sx) * k, a.sy + (b.sy - a.sy) * k); ctx.stroke();
  }

  // Punches out what is behind first, so lines never show through a faded dot.
  dot(n) {
    if (n.alpha < .01) return;
    const { ctx } = this;
    ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr, 0, TAU);
    ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000'; ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    if (n.ghost) { ctx.strokeStyle = paint(n, n.alpha); ctx.lineWidth = 1.5; ctx.stroke(); if (n.half) { ctx.fillStyle = paint(n, n.alpha); ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr, 0, Math.PI); ctx.fill(); } }
    else { ctx.fillStyle = paint(n, n.alpha); ctx.fill(); }
    if (n.pulse > 0 && !(n.wait > 0)) {                  // a splash: a soft bloom and a ring running out of it
      const p = 1 - (1 - n.pulse) ** 2, far = n.sr + 3 + 26 * (1 - n.pulse ** 2);
      const bloom = ctx.createRadialGradient(n.sx, n.sy, n.sr, n.sx, n.sy, n.sr + 26);
      bloom.addColorStop(0, paint(n, p * .38 * n.alpha)); bloom.addColorStop(1, paint(n, 0));
      ctx.fillStyle = bloom;
      ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 26, 0, TAU); ctx.arc(n.sx, n.sy, n.sr, 0, TAU, true); ctx.fill();
      ctx.strokeStyle = paint(n, p * .7 * n.alpha); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(n.sx, n.sy, far, 0, TAU); ctx.stroke();
    }
    if (!(n.halo > .02)) return;                         // the ring that marks the dot under the pointer
    ctx.strokeStyle = paint(n, Math.min(1, n.halo) * .8 * n.alpha); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + 2 + 3 * n.halo, 0, TAU); ctx.stroke();
  }

  names(named, ease) {
    const { ctx, selected: s, hover } = this;
    const taken = [];
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = 3;

    const put = (n, font, x, y, align, force) => {
      if (n.font !== font || n.measured !== n.text) { ctx.font = font; n.width = ctx.measureText(n.text).width; n.font = font; n.measured = n.text; }
      const left = align === 'center' ? x - n.width / 2 : align === 'right' ? x - n.width : x;
      const box = [left - 8, y - 11, left + n.width + 8, y + 11];
      const fits = force || !taken.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]);
      if (fits) taken.push(box);
      return fits;
    };
    const write = (n, font, x, y, align, show, strength) => {
      n.label += ((show ? 1 : 0) - n.label) * ease;
      const alpha = n.label * strength;
      if (alpha < .02) return;
      ctx.font = font; ctx.textAlign = align;
      ctx.strokeStyle = `rgba(24,24,27,${alpha * .45})`; ctx.fillStyle = n.isBranch ? paint(n, alpha) : `rgba(${COLOR},${alpha})`;
      ctx.strokeText(n.text, x, y); ctx.fillText(n.text, x, y);
    };

    // Main branches are named where their books gather.
    for (const b of this.branches.values()) {
      const open = !s && !this.matches && b.homes.some(n => !this.gone(n));
      if (b.homes.length) { Object.assign(b, middle(b.homes)); this.project(b); if (b.homes.length === 1) b.sy -= 24; }   // clear of its only dot
      const font = `600 ${b === hover ? 17 : 16}px ${SANS}`;
      if (b === s) continue;
      const show = open && (calm.matches || this.last - this.begun > 700) && put(b, font, b.sx, b.sy, 'center', b === hover);
      b.box = [b.sx - b.width / 2 - 8, b.sy - 12, b.sx + b.width / 2 + 8, b.sy + 12];
      write(b, font, b.sx, b.sy, 'center', show, b === hover ? 1 : 1 - .6 * b.depth);
    }

    for (const i of [...this.leaving, ...(s?.book ? this.ring : [])]) {
      const gone = this.leaving.includes(i);
      const c = Math.cos(i.angle), align = c > .25 ? 'left' : c < -.25 ? 'right' : 'center';
      const x = i.sx + (align === 'left' ? 12 : align === 'right' ? -12 : 0), y = i.sy + (align === 'center' ? (Math.sin(i.angle) > 0 ? 18 : -18) : 0);
      const font = `400 13px ${SANS}`;
      write(i, font, x, y, align, !gone && put(i, font, x, y, align, true), i.alpha);
    }
    if (s && !s.book && !s.ghost && !s.set) { const font = `600 14px ${SANS}`; write(s, font, s.sx, s.sy + 20, 'center', put(s, font, s.sx, s.sy + 20, 'center', true), 1); }

    let calls = 10;                                      // a crowded branch names only the nearest few
    for (const g of [...this.ghosts.values()].sort((a, b) => (b === hover) - (a === hover) || (b === s) - (a === s) || a.depth - b.depth)) {
      const font = `italic 500 14.5px ${SERIF}`, x = g.sx, y = g.sy + g.sr + 13 + 5 * g.halo;
      const wanted = !this.gone(g) && (g === hover || g === s || (this.matches ? this.matches.has(g.id) : s ? g.near : !hover && (!g.quiet || (this.pile && g.depth < .3))) && (!g.quiet || calls-- > 0));
      write(g, font, x, y, 'center', wanted && put(g, font, x, y, 'center', g === hover || g === s), Math.max(g.alpha, .2));
    }

    // With nothing open, only the nearest books are named, and more as you zoom in.
    const more = Math.max(0, Math.log2(this.scale)) * .25;
    const rank = n => (n === s || n === hover || n.id === this.hint ? 9 : 0) + (n.pulse > 0 ? 3 + n.pulse : 0) + (named.has(n) ? 4 : 0) + (n.label > .4 ? .35 : 0) - n.depth;
    for (const n of [...this.books].sort((a, b) => rank(b) - rank(a))) {
      const font = `500 14.5px ${SERIF}`;
      const x = n.sx, y = n.sy + n.sr + 13 + 5 * (n.halo || 0);
      const quiet = s || this.matches ? this.matches?.has(n.id) : n.pulse > .15 || (!this.pile && n.depth < (n.label > .4 ? .34 : .28) + more);
      const show = !this.gone(n) && (named.has(n) || quiet) && put(n, font, x, y, 'center', n === s || n === hover);
      write(n, font, x, y, 'center', show, Math.max(n.alpha, .2));
    }
  }
}
