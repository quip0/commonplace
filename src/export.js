// Reads the export file StoryGraph makes under Manage Account. It needs no
// sign-in and no web page, so it still works if the site's design changes.

// Fields may be quoted, with commas, quotes and line breaks inside.
function rows(csv) {
  const out = [[]];
  let field = '', quoted = false;
  const s = String(csv).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c !== '"') field += c; else if (s[i + 1] === '"') { field += c; i++; } else quoted = false; }
    else if (c === '"' && !field) quoted = true;
    else if (c === ',' || c === '\n') { out.at(-1).push(field.replace(/\r$/, '')); field = ''; if (c === '\n') out.push([]); }
    else field += c;
  }
  out.at(-1).push(field);
  if (quoted) return null;                                 // cut off in the middle
  return out.filter(r => r.some(f => f.trim()));
}

const day = s => { const m = String(s).match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; };
const plain = html => html.replace(/<br\s*\/?>|<\/(div|p|li|blockquote|h1)>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '’').replace(/&amp;/g, '&')
  .replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

const looksRight = csv => { const head = rows(String(csv).slice(0, 4000).split(/\r?\n/)[0])?.[0].map(h => h.trim().toLowerCase()) || []; return head.includes('title') && head.includes('read status'); };

// The same shape as readShelf's, with ids left out. Throws if it isn't an export.
function readExport(csv) {
  if (!looksRight(csv)) throw new Error('That isn’t a StoryGraph export. It should be the CSV file from Manage Account.');
  const all = rows(csv);
  if (!all) throw new Error('That export file is cut off. Try downloading it again.');
  const head = all[0].map(h => h.trim().toLowerCase()), at = name => head.indexOf(name);
  const toRead = [], read = [];
  for (const r of all.slice(1)) {
    const get = name => (at(name) < 0 ? '' : (r[at(name)] || '').trim());
    const title = get('title'), author = (get('authors') || get('author')).split(',')[0].trim(), status = get('read status').toLowerCase();
    if (!title) continue;
    if (['to-read', 'currently-reading', 'paused'].includes(status)) toRead.push({ title, author, reading: status === 'paused' ? 'paused' : status === 'to-read' ? undefined : 'now' });
    if (status !== 'read') continue;
    const stars = parseFloat(get('star rating')), rating = stars > 0 && stars <= 5 ? stars : null;
    // Each reading is "start-end"; the end is what counts.
    const ends = get('dates read').split(/[,;]/).map(x => day((x.match(/\d{4}[/-]\d{1,2}[/-]\d{1,2}/g) || []).at(-1) || '')).filter(Boolean);
    const last = day(get('last date read'));
    const dates = [...new Set([...ends, ...(last ? [last] : [])])].sort();
    read.push({ title, author, times: Math.max(+get('read count') || 1, dates.length), reads: (dates.length ? dates : [null]).map(date => ({ date, rating })), review: plain(get('review')) });
  }
  if (!toRead.length && !read.length) throw new Error('That export has no books in it.');
  return { toRead, read, trouble: null, sure: true };
}

module.exports = { readExport, looksRight };
