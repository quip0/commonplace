// Bends the map behind a glass element near its edges, like a thick pane.
// Builds a displacement map for the element's exact shape (red moves x, green
// moves y, 128 is still) and uses it as an SVG backdrop filter.

const NS = 'http://www.w3.org/2000/svg';
const svg = document.createElementNS(NS, 'svg');
svg.setAttribute('width', 0); svg.setAttribute('height', 0);
svg.style.position = 'absolute';
document.body.append(svg);
let count = 0;

function make(name, attrs, parent) {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.append(el);
  return el;
}

function displacement(w, h, r, bezel) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let y = 0, o = 0; y < h; y++) {
    for (let x = 0; x < w; x++, o += 4) {
      // Distance to the edge of the rounded rectangle, and which way it lies.
      const px = x + .5 - w / 2, py = y + .5 - h / 2;
      const qx = Math.abs(px) - w / 2 + r, qy = Math.abs(py) - h / 2 + r;
      let nx = 0, ny = 0, d;
      if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); d = r - l; nx = qx / l; ny = qy / l; }
      else if (qx > qy) { d = r - qx; nx = 1; }
      else { d = r - qy; ny = 1; }
      const bend = d < bezel ? (1 - Math.max(0, d) / bezel) ** 2.2 : 0;
      img.data[o] = 128 - Math.sign(px) * nx * bend * 127;
      img.data[o + 1] = 128 - Math.sign(py) * ny * bend * 127;
      img.data[o + 2] = 128;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}

export function lens(el, { bezel = 22, scale = 60, blur = 5 } = {}) {
  const id = `lens-${count++}`;
  const f = make('filter', { id, primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB', x: 0, y: 0, width: '100%', height: '100%' }, svg);
  const image = make('feImage', { x: 0, y: 0, preserveAspectRatio: 'none', result: 'map' }, f);
  make('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: blur, result: 'soft' }, f);
  make('feDisplacementMap', { in: 'soft', in2: 'map', scale, xChannelSelector: 'R', yChannelSelector: 'G' }, f);

  let last = '';
  const fit = () => {
    // Too slow to rebuild for every frame of a resize, so plain blur stands in.
    if (el.dataset.moving) { last = ''; el.style.backdropFilter = `blur(${blur}px)`; return; }
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h || last === `${w}x${h}`) return;
    last = `${w}x${h}`;
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
    image.setAttribute('width', w); image.setAttribute('height', h);
    image.setAttribute('href', displacement(w, h, r, Math.min(bezel, h / 2)));
    el.style.backdropFilter = `url(#${id})`;
  };
  new ResizeObserver(fit).observe(el);
  return fit;
}
