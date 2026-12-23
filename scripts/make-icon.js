// Procedurally draws the app icon (a pane of grey glass) and
// writes an .icns, so there is no binary asset to keep around.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const PAD = 0.095, R = 0.18;
const TOP = [176, 176, 180], BOTTOM = [44, 44, 47];

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function sample(x, y) {
  if (!inRoundRect(x, y, PAD, PAD, 1 - PAD, 1 - PAD, R)) return [0, 0, 0, 0];
  // Same light as the window: a glow at the top centre fading to dark grey.
  const t = Math.min(1, Math.hypot((x - 0.5) * 0.6, y - PAD) / (1 - 2 * PAD));
  const rim = inRoundRect(x, y, PAD + 0.008, PAD + 0.008, 1 - PAD - 0.008, 1 - PAD - 0.008, R - 0.008) ? 0 : 0.25;
  return [...TOP.map((c, i) => { const v = c + (BOTTOM[i] - c) * t; return v + (255 - v) * rim; }), 255];
}

function render(size) {
  const SS = 3;                                  // supersampling for antialiasing
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [sr, sg, sb, sa] = sample((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size);
          r += sr * sa; g += sg * sa; b += sb * sa; a += sa;
        }
      }
      const o = (py * size + px) * 4;
      if (a > 0) { buf[o] = r / a; buf[o + 1] = g / a; buf[o + 2] = b / a; }
      buf[o + 3] = a / (SS * SS);
    }
  }
  return buf;
}

function png(size, rgba) {
  // Raw scanlines, each prefixed with filter type 0.
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32 ? zlib.crc32(body) : crc32(body));
    return Buffer.concat([len, body, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;    // bit depth
  ihdr[9] = 6;    // color type: RGBA

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Fallback for Node versions without zlib.crc32.
let table = null;
function crc32(buf) {
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = -1;
  for (const byte of buf) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// Builds an .icns at `out`. Returns out.
module.exports = function makeIcon(out) {
  const set = fs.mkdtempSync(path.join(os.tmpdir(), 'commonplace-icon-')) + '/icon.iconset';
  fs.mkdirSync(set);
  for (const base of [16, 32, 128, 256, 512]) {
    fs.writeFileSync(path.join(set, `icon_${base}x${base}.png`), png(base, render(base)));
    fs.writeFileSync(path.join(set, `icon_${base}x${base}@2x.png`), png(base * 2, render(base * 2)));
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', out]);
  fs.rmSync(path.dirname(set), { recursive: true, force: true });
  return out;
};

if (require.main === module) module.exports(process.argv[2] || 'appicon.icns');
