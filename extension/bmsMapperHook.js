/**
 * ---------------------------------------------------------------------------
 * CineView 3D: BookMyShow mapper hook (MAIN world)
 * ---------------------------------------------------------------------------
 * The draw-call recorder ported from the standalone reference extension in
 * `bms-seat-mapper/hook.js`, kept byte-faithful in behaviour:
 *
 *   • every 2D path, fill, stroke, rectangle and glyph the page paints is
 *     recorded as a compact op (`{k:"s"}` shape / `{k:"t"}` text) with the
 *     context transform already applied to its coordinates;
 *   • a paint that covers ≥90% of the canvas, a clear over the whole canvas,
 *     or a resize of the backing store resets the buffer — the page started
 *     drawing again, and a stale layout must never mix with the new one;
 *   • text is recorded with its anchor converted to a centre (honouring
 *     `textAlign` and `measureText`), which is what the engine's box pairing
 *     expects;
 *   • `Path2D` instances are tracked so `fill(path)` / `stroke(path)` can be
 *     measured, and `getContext` remembers which canvases are 2D at all.
 *
 * Read-only: every wrapped call is passed through unchanged, and no reply is
 * posted from here. `bmsCanvasHook.js` owns the request bridge; its
 * `capture()` pulls a snapshot from `window.__CineViewBmsMapperHook` and
 * carries it to the isolated world next to the Konva records and the frames.
 * The engine that turns these ops into seats lives in `bmsMapperEngine.js`.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  if (window.__CINEVIEW_BMS_MAPPER_INSTALLED__) return;
  window.__CINEVIEW_BMS_MAPPER_INSTALLED__ = true;

  var proto = (window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype) || null;

  var states = new WeakMap();
  var kinds = new WeakMap();
  var seen = [];
  var p2d = new WeakMap();

  var MAXOPS = 60000;
  var MAX_SEEN = 80;

  function stateOf(cv) {
    var s = states.get(cv);
    if (!s) {
      s = { ops: [], path: null, last: 0 };
      states.set(cv, s);
      if (seen.length < MAX_SEEN) seen.push(cv);
    }
    return s;
  }

  /** Apply the context's transform to a point. */
  function tp(m, x, y) {
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  }

  function scaleOf(m) {
    return Math.hypot(m.a, m.b) || 1;
  }

  function col(v) {
    return typeof v === "string" ? v : "";
  }

  function ga(ctx) {
    var v = Number(ctx.globalAlpha);
    if (!isFinite(v)) return 1;
    return Math.round(v * 100) / 100;
  }

  function push(s, op) {
    var T = Math.round((window.performance && performance.now()) || Date.now());
    op.T = T;
    s.last = T;
    if (s.ops.length >= MAXOPS) s.ops.length = 0;
    s.ops.push(op);
  }

  /**
   * Wrap one prototype method so `pre` runs before the original.
   *
   * The pre-hook is best effort: a recording failure (a missing `measureText`,
   * a detached canvas) must never break the page's own drawing, so it is
   * swallowed exactly as the reference hook swallows it.
   */
  function wrap(name, pre) {
    if (!proto) return;
    var orig = proto[name];
    if (typeof orig !== "function") return;
    proto[name] = function () {
      try {
        pre(this, arguments);
      } catch (e) {
        /* recording is never allowed to break drawing */
      }
      return orig.apply(this, arguments);
    };
  }

  function bbox(pts) {
    var x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var x = pts[i][0];
      var y = pts[i][1];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  /** A box that covers the canvas is a background wash, not a seat. */
  function covers(cv, b) {
    return b.x1 - b.x0 >= cv.width * 0.9 && b.y1 - b.y0 >= cv.height * 0.9;
  }

  function reset(s) {
    s.ops.length = 0;
    s.path = null;
  }

  /* ------------------------------------------------------------------ */
  /* Path building                                                       */
  /* ------------------------------------------------------------------ */

  function newPath(s) {
    s.path = { pts: [], painted: false, shape: null };
  }

  function pathOf(s) {
    return !s.path || s.path.painted ? (newPath(s), s.path) : s.path;
  }

  function add(ctx, list) {
    var p = pathOf(stateOf(ctx.canvas));
    var m = ctx.getTransform();
    for (var i = 0; i < list.length; i += 2) p.pts.push(tp(m, list[i], list[i + 1]));
  }

  wrap("beginPath", function (c) {
    newPath(stateOf(c.canvas));
  });
  wrap("moveTo", function (c, a) {
    add(c, [a[0], a[1]]);
  });
  wrap("lineTo", function (c, a) {
    add(c, [a[0], a[1]]);
  });
  wrap("rect", function (c, a) {
    add(c, [a[0], a[1], a[0] + a[2], a[1], a[0] + a[2], a[1] + a[3], a[0], a[1] + a[3]]);
  });
  wrap("roundRect", function (c, a) {
    add(c, [a[0], a[1], a[0] + a[2], a[1], a[0] + a[2], a[1] + a[3], a[0], a[1] + a[3]]);
  });
  wrap("arc", function (c, a) {
    add(c, [a[0] - a[2], a[1] - a[2], a[0] + a[2], a[1] + a[2]]);
  });
  wrap("ellipse", function (c, a) {
    add(c, [a[0] - a[2], a[1] - a[3], a[0] + a[2], a[1] + a[3]]);
  });
  wrap("arcTo", function (c, a) {
    add(c, [a[0], a[1], a[2], a[3]]);
  });
  // quadraticCurveTo(cx, cy, x, y) and bezierCurveTo(a, b, c, d, x, y) record
  // the curve's endpoint, as the reference hook does.
  wrap("quadraticCurveTo", function (c, a) {
    add(c, [a[2], a[3]]);
  });
  wrap("bezierCurveTo", function (c, a) {
    add(c, [a[4], a[5]]);
  });

  if (window.Path2D) {
    var PP = Path2D.prototype;
    function rec(p, list) {
      var a = p2d.get(p);
      if (!a) p2d.set(p, (a = []));
      for (var i = 0; i < list.length; i += 2) a.push([list[i], list[i + 1]]);
    }
    function wrapPath(name, pre) {
      var orig = PP[name];
      if (typeof orig !== "function") return;
      PP[name] = function () {
        try {
          pre(this, arguments);
        } catch (e) {
          /* ignore */
        }
        return orig.apply(this, arguments);
      };
    }
    wrapPath("moveTo", function (p, a) {
      rec(p, [a[0], a[1]]);
    });
    wrapPath("lineTo", function (p, a) {
      rec(p, [a[0], a[1]]);
    });
    wrapPath("rect", function (p, a) {
      rec(p, [a[0], a[1], a[0] + a[2], a[1], a[0] + a[2], a[1] + a[3], a[0], a[1] + a[3]]);
    });
    wrapPath("roundRect", function (p, a) {
      rec(p, [a[0], a[1], a[0] + a[2], a[1], a[0] + a[2], a[1] + a[3], a[0], a[1] + a[3]]);
    });
    wrapPath("arc", function (p, a) {
      rec(p, [a[0] - a[2], a[1] - a[2], a[0] + a[2], a[1] + a[2]]);
    });
    wrapPath("ellipse", function (p, a) {
      rec(p, [a[0] - a[2], a[1] - a[3], a[0] + a[2], a[1] + a[3]]);
    });
    wrapPath("arcTo", function (p, a) {
      rec(p, [a[0], a[1], a[2], a[3]]);
    });
    wrapPath("quadraticCurveTo", function (p, a) {
      rec(p, [a[2], a[3]]);
    });
    wrapPath("bezierCurveTo", function (p, a) {
      rec(p, [a[4], a[5]]);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Painting                                                            */
  /* ------------------------------------------------------------------ */

  function paint(ctx, kind, arg) {
    var s = stateOf(ctx.canvas);
    var m = ctx.getTransform();
    var color = kind === "fill" ? col(ctx.fillStyle) : col(ctx.strokeStyle);
    if (arg && typeof arg === "object") {
      // fill(path) / stroke(path): the path lives in the Path2D tracker.
      if (!p2d.has(arg)) return;
      var list = p2d.get(arg);
      var pts = [];
      for (var i = 0; i < list.length; i++) pts.push(tp(m, list[i][0], list[i][1]));
      var pb = bbox(pts);
      push(s, { k: "s", x0: pb.x0, y0: pb.y0, x1: pb.x1, y1: pb.y1, f: kind === "fill" ? color : "", s: kind === "stroke" ? color : "", ga: ga(ctx) });
      return;
    }
    var p = s.path;
    if (!p || !p.pts.length) return;
    if (p.painted && p.shape) {
      // A second paint on the same path adds its colour to the recorded shape.
      if (kind === "fill") p.shape.f = color;
      else p.shape.s = color;
      return;
    }
    var b = bbox(p.pts);
    if (kind === "fill" && covers(ctx.canvas, b)) {
      p.painted = true;
      return;
    }
    var op = { k: "s", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, f: kind === "fill" ? color : "", s: kind === "stroke" ? color : "", ga: ga(ctx) };
    push(s, op);
    p.painted = true;
    p.shape = op;
  }

  wrap("fill", function (c, a) {
    paint(c, "fill", a && a[0]);
  });
  wrap("stroke", function (c, a) {
    paint(c, "stroke", a && a[0]);
  });

  function rectBox(ctx, a) {
    var m = ctx.getTransform();
    var x = Number(a[0]);
    var y = Number(a[1]);
    var w = Number(a[2]);
    var h = Number(a[3]);
    return bbox([tp(m, x, y), tp(m, x + w, y), tp(m, x + w, y + h), tp(m, x, y + h)]);
  }

  wrap("fillRect", function (c, a) {
    var s = stateOf(c.canvas);
    var b = rectBox(c, a);
    if (covers(c.canvas, b)) {
      reset(s);
      return;
    }
    push(s, { k: "s", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, f: col(c.fillStyle), s: "", ga: ga(c) });
  });
  wrap("strokeRect", function (c, a) {
    var s = stateOf(c.canvas);
    var b = rectBox(c, a);
    push(s, { k: "s", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, f: "", s: col(c.strokeStyle), ga: ga(c) });
  });
  wrap("clearRect", function (c, a) {
    var s = stateOf(c.canvas);
    var b = rectBox(c, a);
    if (covers(c.canvas, b)) reset(s);
  });

  wrap("fillText", function (c, a) {
    var s = stateOf(c.canvas);
    var m = c.getTransform();
    var t = String(a[0] === undefined ? "" : a[0]);
    var k = scaleOf(m);
    var p = tp(m, Number(a[1]), Number(a[2]));
    var tx = p[0];
    var ty = p[1];

    /* The recorded x is the glyph's centre, whatever the page anchored it by.
       `measureText` is what makes that exact; when the environment has no
       text metrics (a bare stub), a per-character estimate keeps the op
       rather than losing the seat. */
    var w;
    try {
      w = c.measureText(t).width * k;
    } catch (e) {
      w = t.length * ((parseFloat(String(c.font || "").match(/(\d+(?:\.\d+)?)px/)?.[1]) || 10) * k) * 0.6;
    }
    if (!isFinite(w)) w = 0;
    var al = c.textAlign;
    var cx = al === "center" ? tx : al === "right" || al === "end" ? tx - w / 2 : tx + w / 2;
    var fm = /(\d+(?:\.\d+)?)px/.exec(String(c.font || ""));
    push(s, {
      k: "t",
      t: t,
      x: cx,
      y: ty,
      f: col(c.fillStyle),
      fs: (fm ? Number(fm[1]) : 10) * k,
      b: c.textBaseline || "alphabetic",
      ga: ga(c),
    });
  });

  // Registering a canvas on drawImage keeps it in the seen list, as the
  // reference hook does: an icon canvas still appears in the snapshot.
  wrap("drawImage", function (c) {
    stateOf(c.canvas);
  });

  /* Remember which canvases use which context type (2D vs WebGL). */
  if (window.HTMLCanvasElement) {
    var gc = HTMLCanvasElement.prototype.getContext;
    if (typeof gc === "function") {
      HTMLCanvasElement.prototype.getContext = function (type) {
        var ctx = gc.apply(this, arguments);
        try {
          if (ctx) kinds.set(this, String(type));
        } catch (e) {
          /* ignore */
        }
        return ctx;
      };
    }
    // Resizing the backing store discards everything recorded so far.
    ["width", "height"].forEach(function (prop) {
      var d = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop);
      if (d && d.set) {
        Object.defineProperty(HTMLCanvasElement.prototype, prop, {
          configurable: true,
          enumerable: d.enumerable,
          get: d.get,
          set: function (v) {
            var st = states.get(this);
            if (st) reset(st);
            return d.set.call(this, v);
          },
        });
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Snapshot                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * Every recorded canvas, as plain data for the capture reply.
   *
   * `idx` is the canvas's position in the document at the moment of the read —
   * the same index `bmsMapperEngine.geoOf` resolves, so a seat's op coordinates
   * can be mapped back onto the live element.
   */
  function snapshot() {
    var dom = [];
    try {
      dom = Array.prototype.slice.call(document.querySelectorAll("canvas"));
    } catch (e) {
      dom = [];
    }
    var out = [];
    for (var i = 0; i < seen.length; i++) {
      var cv = seen[i];
      var s = states.get(cv);
      if (!s || !s.ops.length) continue;
      out.push({
        idx: dom.indexOf(cv),
        kind: kinds.get(cv) || "2d",
        w: cv.width || 0,
        h: cv.height || 0,
        last: s.last || 0,
        n: s.ops.length,
        ops: s.ops,
      });
    }
    return { canvases: out, href: String(location.href), at: Date.now() };
  }

  window.__CineViewBmsMapperHook = {
    snapshot: snapshot,
    installed: true,
  };
})();
