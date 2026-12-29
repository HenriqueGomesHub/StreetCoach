(() => {
  // src/page.js
  var root = document.documentElement;
  var on = () => root.dataset.sc === "on";
  for (const type of ["mousemove", "pointermove", "mouseup", "pointerup"])
    addEventListener(type, (e) => {
      if ("scHeld" in root.dataset && e.isTrusted) e.stopImmediatePropagation();
    }, true);
  if (location.hash === "#street-coach") {
    root.dataset.scSession = "";
    for (const Canvas of [HTMLCanvasElement, OffscreenCanvas]) {
      const get = Canvas.prototype.getContext;
      Canvas.prototype.getContext = function(kind, ...rest) {
        if (kind === "webgl2") return null;
        const [options, ...more] = rest;
        return /webgl/.test(kind) ? get.call(this, kind, { ...options, preserveDrawingBuffer: true }, ...more) : get.call(this, kind, ...rest);
      };
    }
  }
  for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
    for (const name of ["drawElements", "drawArrays"]) {
      const draw = proto[name];
      proto[name] = function(...args) {
        if (on() && !this.isEnabled(this.DEPTH_TEST)) return;
        return draw.apply(this, args);
      };
    }
  }
  for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
    const set = proto.uniformMatrix4fv;
    proto.uniformMatrix4fv = function(at, transpose, m, ...rest) {
      if (on() && this.isEnabled(this.DEPTH_TEST)) {
        const fov = 2 * Math.atan(Math.hypot(m[3], m[7], m[11]) / Math.hypot(m[1], m[5], m[9])) * 180 / Math.PI;
        const shown = fov.toFixed(1);
        if (fov > 0 && root.dataset.scFov !== shown) root.dataset.scFov = shown;
      }
      return set.call(this, at, transpose, m, ...rest);
    };
  }
  for (const name of ["pushState", "replaceState"]) {
    const write = History.prototype[name];
    History.prototype[name] = function(state, title2, url) {
      if (!on() || !url) return write.call(this, state, title2, url);
      root.dataset.scUrl = String(url);
      return write.call(this, state, title2, "/maps");
    };
  }
  var title = Object.getOwnPropertyDescriptor(Document.prototype, "title");
  Object.defineProperty(document, "title", {
    configurable: true,
    get: () => title.get.call(document),
    set(value) {
      root.dataset.scTitle = value;
      title.set.call(document, on() ? "Street Coach" : value);
    }
  });
  addEventListener("sc-snap", () => {
    const view = document.querySelector("canvas[data-sc-view]");
    const [x, y, w, h] = (root.dataset.scSnapRect ?? "").split(",").map(Number);
    delete root.dataset.scSnap;
    if (on() && view && w > 8 && h > 8) {
      const box = view.getBoundingClientRect();
      const scale = view.width / box.width;
      const zoom = Math.min(3, Math.max(1, 1100 / Math.max(w * scale, h * scale)), 1568 / Math.max(w * scale, h * scale));
      const out = document.createElement("canvas");
      out.width = Math.round(w * scale * zoom);
      out.height = Math.round(h * scale * zoom);
      out.getContext("2d").drawImage(view, (x - box.left) * scale, (y - box.top) * scale, w * scale, h * scale, 0, 0, out.width, out.height);
      root.dataset.scSnap = out.toDataURL("image/jpeg", 0.88);
    }
    dispatchEvent(new Event("sc-snapped"));
  });
})();
