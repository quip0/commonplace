// Lets a box grow or shrink to fit when what is inside it changes, instead of
// jumping. Watches for parts being shown or hidden, and for changes in `watch`.

const calm = matchMedia('(prefers-reduced-motion: reduce)');

export function morph(el, { watch, done = () => {} } = {}) {
  let was = null, run = null;
  const size = () => ({ width: el.offsetWidth, height: el.offsetHeight });
  new ResizeObserver(() => { if (!run) was = size(); }).observe(el);

  const seen = new MutationObserver(() => {
    const from = run ? size() : was;
    run?.cancel(); run = null;
    delete el.dataset.moving;
    const to = size();
    was = to;
    if (calm.matches || !from?.width || !to.width || (from.width === to.width && from.height === to.height)) return done();
    el.dataset.moving = 1;
    const px = s => ({ width: `${s.width}px`, height: `${s.height}px` });
    const mine = run = el.animate([px(from), px(to)], { duration: 380, easing: 'cubic-bezier(.2, .9, .25, 1)' });
    mine.onfinish = () => { if (run === mine) { run = null; delete el.dataset.moving; done(); } };
  });
  seen.observe(el, { attributes: true, subtree: true, attributeFilter: ['hidden', 'class'] });
  if (watch) seen.observe(watch, { childList: true });
}
