// Colour always means one thing here: the main branch a book belongs to.
// Nothing is coloured until it is touched; map.js and style.css decide when.

// Vivid, and spaced so that no two are close, for colour-blind eyes as well.
export const PALETTE = {
  Philosophy: '#b453fa',
  Psychology: '#fe54d1',
  Literature: '#febc23',
  Politics: '#fc274b',
  History: '#fb7b05',
  Religion: '#f0f718',
  Economics: '#02f48e',
  Sociology: '#03bb8b',
  Science: '#27dafe',
  Mathematics: '#849bfd',
};
const SPARE = ['#3f6bff', '#ffb8a8', '#c98a5a', '#c9b8ff'];

// Gives each branch a colour of its own and keeps it. `kept` is { branch: hex }
// from last time. Colours are only shared once all of them are in use.
export function assign(branches, kept = {}) {
  const out = {};
  for (const b of branches) if (kept[b]) out[b] = kept[b];
  const used = hex => Object.values(out).filter(c => c === hex).length;
  for (const b of branches) if (!out[b] && PALETTE[b] && !used(PALETTE[b])) out[b] = PALETTE[b];
  const all = [...SPARE, ...Object.values(PALETTE)];
  for (const b of branches) if (!out[b]) out[b] = all.reduce((best, c) => (used(c) < used(best) ? c : best));
  return out;
}

export const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
