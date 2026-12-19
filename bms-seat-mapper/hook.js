// Runs in the PAGE world at document_start. Records 2D-canvas draw calls (text + shapes) so the
// extension can rebuild a seat layout that the site draws on a <canvas>. Read-only: every call is passed through unchanged.
(() => {
  if (window.__bsmHook) return;
  window.__bsmHook = true;
  const P = window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
  if (!P) return;

  const states = new WeakMap(), kinds = new WeakMap(), seen = [], p2d = new WeakMap();
  const MAXOPS = 60000;
  const stateOf = (cv) => { let s = states.get(cv); if (!s) { s = { ops: [], path: null }; states.set(cv, s); if (seen.length < 80) seen.push(cv); } return s; };
  const tp = (m, x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  const sc = (m) => Math.hypot(m.a, m.b) || 1;
  const col = (v) => (typeof v === "string" ? v : "");
  const ga = (ctx) => Math.round(ctx.globalAlpha * 100) / 100;
  const push = (s, op) => { const T = Math.round(performance.now()); op.T = T; s.last = T; if (s.ops.length >= MAXOPS) s.ops.length = 0; s.ops.push(op); };
  function wrap(proto, name, pre) {
    const orig = proto[name]; if (typeof orig !== "function") return;
    proto[name] = function (...a) { try { pre(this, ...a); } catch (e) {} return orig.apply(this, a); };
  }
  const bbox = (pts) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { x0, y0, x1, y1 }; };
  const covers = (cv, b) => (b.x1 - b.x0) >= cv.width * 0.9 && (b.y1 - b.y0) >= cv.height * 0.9;
  const reset = (s) => { s.ops.length = 0; s.path = null; };

  // ----- path building -----
  const newPath = (s) => (s.path = { pts: [], painted: false, shape: null });
  const pathOf = (s) => (!s.path || s.path.painted ? newPath(s) : s.path);
  function add(ctx, list) { const p = pathOf(stateOf(ctx.canvas)), m = ctx.getTransform(); for (let i = 0; i < list.length; i += 2) p.pts.push(tp(m, list[i], list[i + 1])); }
  wrap(P, "beginPath", (c) => newPath(stateOf(c.canvas)));
  wrap(P, "moveTo", (c, x, y) => add(c, [x, y]));
  wrap(P, "lineTo", (c, x, y) => add(c, [x, y]));
  wrap(P, "rect", (c, x, y, w, h) => add(c, [x, y, x + w, y, x + w, y + h, x, y + h]));
  wrap(P, "roundRect", (c, x, y, w, h) => add(c, [x, y, x + w, y, x + w, y + h, x, y + h]));
  wrap(P, "arc", (c, x, y, r) => add(c, [x - r, y - r, x + r, y + r]));
  wrap(P, "ellipse", (c, x, y, rx, ry) => add(c, [x - rx, y - ry, x + rx, y + ry]));
  wrap(P, "arcTo", (c, x1, y1, x2, y2) => add(c, [x1, y1, x2, y2]));
  wrap(P, "quadraticCurveTo", (c, cx, cy, x, y) => add(c, [x, y]));
  wrap(P, "bezierCurveTo", (c, a, b, d, e, x, y) => add(c, [x, y]));

  if (window.Path2D) {
    const PP = Path2D.prototype;
    const rec = (p, l) => { let a = p2d.get(p); if (!a) p2d.set(p, (a = [])); for (let i = 0; i < l.length; i += 2) a.push([l[i], l[i + 1]]); };
    wrap(PP, "moveTo", (p, x, y) => rec(p, [x, y]));
    wrap(PP, "lineTo", (p, x, y) => rec(p, [x, y]));
    wrap(PP, "rect", (p, x, y, w, h) => rec(p, [x, y, x + w, y, x + w, y + h, x, y + h]));
    wrap(PP, "roundRect", (p, x, y, w, h) => rec(p, [x, y, x + w, y, x + w, y + h, x, y + h]));
    wrap(PP, "arc", (p, x, y, r) => rec(p, [x - r, y - r, x + r, y + r]));
    wrap(PP, "ellipse", (p, x, y, rx, ry) => rec(p, [x - rx, y - ry, x + rx, y + ry]));
    wrap(PP, "arcTo", (p, x1, y1, x2, y2) => rec(p, [x1, y1, x2, y2]));
    wrap(PP, "quadraticCurveTo", (p, cx, cy, x, y) => rec(p, [x, y]));
    wrap(PP, "bezierCurveTo", (p, a, b, d, e, x, y) => rec(p, [x, y]));
  }

  function paint(ctx, kind, arg) {
    const s = stateOf(ctx.canvas), m = ctx.getTransform();
    const color = kind === "fill" ? col(ctx.fillStyle) : col(ctx.strokeStyle);
    if (arg && typeof arg === "object") {
      if (!p2d.has(arg)) return;
      const b = bbox(p2d.get(arg).map(([x, y]) => tp(m, x, y)));
      const op = { k: "s", ...b, f: kind === "fill" ? color : "", s: kind === "stroke" ? color : "", ga: ga(ctx) };
      push(s, op); return;
    }
    const p = s.path; if (!p || !p.pts.length) return;
    if (p.painted && p.shape) { if (kind === "fill") p.shape.f = color; else p.shape.s = color; return; }
    const b = bbox(p.pts);
    if (kind === "fill" && covers(ctx.canvas, b)) { p.painted = true; return; }
    const op = { k: "s", ...b, f: kind === "fill" ? color : "", s: kind === "stroke" ? color : "", ga: ga(ctx) };
    push(s, op); p.painted = true; p.shape = op;
  }
  wrap(P, "fill", (c, a) => paint(c, "fill", a));
  wrap(P, "stroke", (c, a) => paint(c, "stroke", a));

  const rectOp = (ctx, x, y, w, h, kind) => {
    const s = stateOf(ctx.canvas), m = ctx.getTransform();
    const b = bbox([tp(m, x, y), tp(m, x + w, y), tp(m, x + w, y + h), tp(m, x, y + h)]);
    return { s, b };
  };
  wrap(P, "fillRect", (c, x, y, w, h) => {
    const { s, b } = rectOp(c, x, y, w, h);
    if (covers(c.canvas, b)) return reset(s);
    push(s, { k: "s", ...b, f: col(c.fillStyle), s: "", ga: ga(c) });
  });
  wrap(P, "strokeRect", (c, x, y, w, h) => {
    const { s, b } = rectOp(c, x, y, w, h);
    push(s, { k: "s", ...b, f: "", s: col(c.strokeStyle), ga: ga(c) });
  });
  wrap(P, "clearRect", (c, x, y, w, h) => { const { s, b } = rectOp(c, x, y, w, h); if (covers(c.canvas, b)) reset(s); });
  wrap(P, "fillText", (c, text, x, y) => {
    const s = stateOf(c.canvas), m = c.getTransform(), t = String(text), k = sc(m);
    const [tx, ty] = tp(m, x, y), w = c.measureText(t).width * k;
    const al = c.textAlign, cx = al === "center" ? tx : al === "right" || al === "end" ? tx - w / 2 : tx + w / 2;
    const fm = /(\d+(?:\.\d+)?)px/.exec(c.font);
    push(s, { k: "t", t, x: cx, y: ty, f: col(c.fillStyle), fs: (fm ? +fm[1] : 10) * k, b: c.textBaseline, ga: ga(c) });
  });
  wrap(P, "drawImage", (c) => { stateOf(c.canvas); });

  // remember which canvases use which context type (to tell 2D from WebGL)
  const gc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...r) {
    const ctx = gc.call(this, type, ...r);
    try { if (ctx) kinds.set(this, String(type)); } catch (e) {}
    return ctx;
  };
  for (const prop of ["width", "height"]) {
    const d = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop);
    if (d && d.set) Object.defineProperty(HTMLCanvasElement.prototype, prop, { ...d, set(v) { const st = states.get(this); if (st) reset(st); return d.set.call(this, v); } });
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.bsm !== "req") return;
    const light = !!e.data.light;
    const dom = [...document.querySelectorAll("canvas")], out = [], inc = new Set();
    for (const cv of seen) {
      const s = states.get(cv); if (!s || !s.ops.length) continue;
      inc.add(cv);
      out.push({ idx: dom.indexOf(cv), kind: kinds.get(cv) || "2d", w: cv.width, h: cv.height, last: s.last || 0, n: s.ops.length, ops: light ? [] : s.ops });
    }
    for (const cv of dom) if (!inc.has(cv)) out.push({ idx: dom.indexOf(cv), kind: kinds.get(cv) || "none", w: cv.width, h: cv.height, last: 0, n: 0, ops: [] });
    window.postMessage({ bsm: "res", id: e.data.id, json: JSON.stringify({ canvases: out }) }, "*");
  });
})();
