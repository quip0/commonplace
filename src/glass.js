// Puts macOS's own Liquid Glass (NSGlassEffectView, macOS 26+) behind the page,
// so the desktop is really refracted at the window's edges. Electron has no API
// for it, so this talks to AppKit directly. The public styles are too frosted to
// see through at this size; variant 11, a private one, is clear in the middle
// and bends light at the rim. Without it this falls back to the public clear
// style, and without glass at all the window is just clear.
const VARIANT = 11;
const CLEAR = 1;

module.exports = function addGlass(win, { radius, blur = 0 }) {
  if (process.platform !== 'darwin') return false;
  try {
    const koffi = require('koffi');
    const objc = koffi.load('/usr/lib/libobjc.A.dylib');
    const CGRect = koffi.struct({ x: 'double', y: 'double', w: 'double', h: 'double' });
    const cls = objc.func('void *objc_getClass(const char *name)');
    const sel = objc.func('void *sel_registerName(const char *name)');
    const send = (ret, ...args) => {
      const f = objc.func('objc_msgSend', ret, ['void *', 'void *', ...args]);
      return (self, name, ...values) => f(self, sel(name), ...values);
    };

    const Glass = cls('NSGlassEffectView');
    if (!Glass) return false;

    const content = win.getNativeWindowHandle().readBigUInt64LE(0);   // NSView *
    const { width, height } = win.getContentBounds();
    const view = send('void *', CGRect)(send('void *')(Glass, 'alloc'), 'initWithFrame:', { x: 0, y: 0, w: width, h: height });
    send('void', 'long')(view, 'setStyle:', CLEAR);
    if (send('bool', 'void *')(view, 'respondsToSelector:', sel('set_variant:'))) {
      send('void', 'long')(view, 'set_variant:', VARIANT);
    }
    send('void', 'double')(view, 'setCornerRadius:', radius);
    send('void', 'ulong')(view, 'setAutoresizingMask:', 2 | 16);      // width + height
    send('void', 'void *', 'long', 'void *')(content, 'addSubview:positioned:relativeTo:', view, -1, null);
    send('void')(view, 'release');                                    // the window owns it now

    // Round the window itself to match, or the blur shows past the glass's corners.
    const nswin = send('void *')(content, 'window');
    if (send('bool', 'void *')(nswin, 'respondsToSelector:', sel('_setCornerRadius:'))) {
      send('void', 'double')(nswin, '_setCornerRadius:', radius);
    }

    // A light, adjustable blur of the desktop beneath the glass (private too).
    if (blur) {
      const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
      const connection = cg.func('void *CGSDefaultConnectionForThread()');
      const setBlur = cg.func('int CGSSetWindowBackgroundBlurRadius(void *cid, size_t wid, int radius)');
      setBlur(connection(), Number(win.getMediaSourceId().split(':')[1]), blur);
    }
    return true;
  } catch (err) {
    console.error('glass: unavailable:', err.message);
    return false;
  }
};
