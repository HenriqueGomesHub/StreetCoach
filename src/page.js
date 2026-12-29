// Runs inside Google Maps' own page. Does nothing outside a Street Coach session.
const root = document.documentElement;
const on = () => root.dataset.sc === 'on';

// While the app turns the view with a drag of its own, the player's real mouse must not reach Maps,
// or Maps takes every move of it as part of that drag and the picture jumps after the pointer.
// This script is on the page before Maps is, so its listeners are heard first.
for (const type of ['mousemove', 'pointermove', 'mouseup', 'pointerup'])
  addEventListener(type, (e) => { if ('scHeld' in root.dataset && e.isTrusted) e.stopImmediatePropagation(); }, true);

// A page opened for a session. Maps may draw Street View with a newer WebGL 2 engine that mixes
// labels and photo together; without WebGL 2 it stays on the classic one handled below.
if (location.hash === '#street-coach') {
  root.dataset.scSession = '';
  for (const Canvas of [HTMLCanvasElement, OffscreenCanvas]) {
    const get = Canvas.prototype.getContext;
    Canvas.prototype.getContext = function (kind, ...rest) {
      if (kind === 'webgl2') return null;
      // the drawn frame is kept, so the part the player marks can be read back for the coach
      const [options, ...more] = rest;
      return /webgl/.test(kind) ? get.call(this, kind, { ...options, preserveDrawingBuffer: true }, ...more) : get.call(this, kind, ...rest);
    };
  }
}

// Street View paints its photo with depth testing on, and road names and arrows with it off.
for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
  for (const name of ['drawElements', 'drawArrays']) {
    const draw = proto[name];
    proto[name] = function (...args) {
      if (on() && !this.isEnabled(this.DEPTH_TEST)) return;
      return draw.apply(this, args);
    };
  }
}

// The camera handed to the photo tells how far the view is zoomed, in degrees top to bottom.
for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
  const set = proto.uniformMatrix4fv;
  proto.uniformMatrix4fv = function (at, transpose, m, ...rest) {
    if (on() && this.isEnabled(this.DEPTH_TEST)) {
      const fov = (2 * Math.atan(Math.hypot(m[3], m[7], m[11]) / Math.hypot(m[1], m[5], m[9])) * 180) / Math.PI;
      const shown = fov.toFixed(1);
      if (fov > 0 && root.dataset.scFov !== shown) root.dataset.scFov = shown;
    }
    return set.call(this, at, transpose, m, ...rest);
  };
}

// Maps writes the coordinates into the address bar; keep them for the extension, show /maps.
for (const name of ['pushState', 'replaceState']) {
  const write = History.prototype[name];
  History.prototype[name] = function (state, title, url) {
    if (!on() || !url) return write.call(this, state, title, url);
    root.dataset.scUrl = String(url);
    return write.call(this, state, title, '/maps');
  };
}

// The tab title is the street's address; keep it for the extension, show the app's name.
const title = Object.getOwnPropertyDescriptor(Document.prototype, 'title');
Object.defineProperty(document, 'title', {
  configurable: true,
  get: () => title.get.call(document),
  set(value) {
    root.dataset.scTitle = value;
    title.set.call(document, on() ? 'Street Coach' : value);
  },
});

// The part of the Street View the player marked, as a picture. Asked for and answered through the
// page's root element, which both this script and the extension can reach.
addEventListener('sc-snap', () => {
  const view = document.querySelector('canvas[data-sc-view]');
  const [x, y, w, h] = (root.dataset.scSnapRect ?? '').split(',').map(Number);
  delete root.dataset.scSnap;
  if (on() && view && w > 8 && h > 8) {
    const box = view.getBoundingClientRect();
    const scale = view.width / box.width;
    const zoom = Math.min(3, Math.max(1, 1100 / Math.max(w * scale, h * scale)), 1568 / Math.max(w * scale, h * scale));
    const out = document.createElement('canvas');
    out.width = Math.round(w * scale * zoom);
    out.height = Math.round(h * scale * zoom);
    out.getContext('2d').drawImage(view, (x - box.left) * scale, (y - box.top) * scale, w * scale, h * scale, 0, 0, out.width, out.height);
    root.dataset.scSnap = out.toDataURL('image/jpeg', 0.88);
  }
  dispatchEvent(new Event('sc-snapped'));
});
