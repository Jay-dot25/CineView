/**
 * ---------------------------------------------------------------------------
 * CineView 3D: BookMyShow canvas capture (MAIN world)
 * ---------------------------------------------------------------------------
 * BookMyShow draws its seat grid into an HTML5 `<canvas>`, so there are no seat
 * elements to read: the seats exist only as draw calls. This file is the only
 * way to see them, and it is deliberately the least invasive thing that could
 * work.
 *
 * It runs in the page's own JavaScript world at `document_start`, because the
 * first frame is painted long before a content script could be injected. It
 * does one thing: wrap a fixed list of `CanvasRenderingContext2D` methods, note
 * what they drew, and expose the result on request. It never changes an
 * argument, never returns a different value, and never draws anything.
 *
 *   recorded per canvas   rounded rects and squares with their fill and stroke
 *                         colours, plus every `fillText`: seat numbers, row
 *                         labels, `₹212 3D EXECUTIVE` tier headers and the
 *                         "All eyes this way please" screen caption
 *
 *   coordinate space      *canvas pixels*, after `ctx.getTransform()`. The page
 *                         pans and zooms by moving that transform, so recording
 *                         in the transformed space is what makes seats line up
 *                         with each other even while the user drags the map.
 *
 *   frame semantics       a `clearRect` over most of the canvas, or a full
 *                         canvas background fill, starts a new frame; only the
 *                         latest frame is kept, so a stale pan cannot produce
 *                         two copies of the same room.
 *
 *   the minimap           ignored by selection, not by capture: the parser picks
 *                         the largest canvas that carries seat numbers, which is
 *                         never the little grey preview on the right.
 *
 *   bridge                `window.postMessage` between this world and the
 *                         isolated world. Requests are read-only and answered
 *                         with a plain serialisable object.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  /* Only the seat-layout route, and only once. */
  var PATH_OK = /\/seat-?layout(\/|$|\?)/i;
  if (!PATH_OK.test(location.pathname + location.search)) return;
  if (window.__CineViewBmsHook) return;

  var REQUEST = "cineview:bms-capture-request";
  var RESPONSE = "cineview:bms-capture-response";

  /** Guard against a page that paints forever: bound the per-frame arrays. */
  var MAX_SHAPES = 6000;
  var MAX_TEXTS = 3000;

  /* One record per canvas element. WeakMap so a detached canvas is collected. */
  var frames = new WeakMap();
  /** Every canvas that has ever been captured, for the response payload. */
  var canvases = [];

  function newFrame(frame) {
    return {
      index: frame ? frame.index : 0,
      rects: [],
      texts: [],
      cleared: 0,
      startedAt: Date.now(),
    };
  }

  /** Idle gap that ends a paint burst. */
  var IDLE_GAP_MS = 40;

  /**
   * How many seat-number `fillText` calls make a burst a *full* frame.
   *
   * A real room always prints more than fifteen numbers. A selection highlight,
   * a hover ring, a zoom tick or a minimap nudge prints none or two. The number
   * decides whether a burst replaces the room or is painted onto it, and that
   * distinction is the difference between 274 seats and an empty capture.
   */
  var FULL_FRAME_MIN_TEXT = 15;

  /**
   * Begin a paint tick for this canvas.
   *
   * Two things end a frame besides an explicit clear: a gap of more than 40ms
   * with no calls, and a change to `canvas.width` or `canvas.height`, which
   * wipes the backing store and therefore every seat drawn before it.
   */
  function tick(rec) {
    var now = Date.now();
    var canvas = rec.canvas;

    /* A single page app can move to another showtime without a reload, so the
       URL is part of the canvas's identity: when it changes, the room it was
       showing is gone. */
    if (rec.href !== location.href) {
      rec.href = location.href;
      discard(rec);
    }

    var resized =
      (canvas.width || 0) !== rec.width || (canvas.height || 0) !== rec.height;
    if (resized) {
      rec.width = canvas.width || 0;
      rec.height = canvas.height || 0;
      discard(rec);
    } else if (rec.lastCallAt && now - rec.lastCallAt > IDLE_GAP_MS) {
      // A new burst after a pause. Whether it replaces the room or is painted
      // on top of it is decided in `commit`, by what it actually drew.
      commit(rec);
    }
    rec.lastCallAt = now;
  }

  /**
   * Throw everything away for one canvas.
   *
   * Used when the canvas is resized (the backing store is wiped) and when the
   * page moves to another showtime (every seat it drew belongs to the previous
   * one).
   */
  function discard(rec) {
    rec.frame = newFrame({ index: rec.index });
    rec.lastFullFrame = null;
    rec.pending = newFrame({ index: rec.index });
  }

  /**
   * The record for one canvas: the most recent frame plus the frame in
   * progress. A canvas is created lazily, on its first recorded call, so an
   * untouched `<canvas>` element costs nothing.
   */
  var ORDER = [];

  function frameFor(canvas) {
    var rec = frames.get(canvas);
    if (!rec) {
      var index = ORDER.length;
      ORDER.push(index);
      rec = {
        index: index,
        canvas: canvas,
        /** What the parser receives: the full room plus any incremental paint. */
        frame: newFrame({ index: index }),
        /** The last burst that was a whole room. Kept across small repaints. */
        lastFullFrame: null,
        pending: newFrame({ index: index }),
        lastCallAt: 0,
        width: canvas.width || 0,
        height: canvas.height || 0,
        href: location.href,
      };
      frames.set(canvas, rec);
      canvases.push(rec);
    }
    return rec;
  }

  /** Count the seat numbers in a burst: the test for a whole room. */
  function seatTextCount(frame) {
    var n = 0;
    for (var i = 0; i < frame.texts.length; i++) {
      if (frame.texts[i].kind === "seat") n++;
    }
    return n;
  }

  /** Two recorded items closer than this are the same seat, redrawn. */
  var SAME_SEAT_PX = 9;

  function near(a, b) {
    return Math.abs(a.x - b.x) <= SAME_SEAT_PX && Math.abs(a.y - b.y) <= SAME_SEAT_PX;
  }

  /**
   * Paint a small repaint onto the room already recorded.
   *
   * BookMyShow redraws one or two seats when a selection changes or the pointer
   * hovers: two boxes, two numbers, no clear. That burst says nothing about the
   * other 272 seats, so it is merged by position: an item that lands on an
   * existing one replaces it, anything else is appended. Dropping the full
   * frame instead was what left a capture with fewer than ten boxes.
   */
  function mergeInto(target, burst) {
    function overlay(list, incoming) {
      var out = list.slice();
      for (var i = 0; i < incoming.length; i++) {
        var item = incoming[i];
        var replaced = false;
        for (var j = 0; j < out.length; j++) {
          if (near(out[j], item)) {
            out[j] = item;
            replaced = true;
            break;
          }
        }
        if (!replaced) out.push(item);
      }
      return out;
    }
    target.rects = overlay(target.rects, burst.rects);
    target.texts = overlay(target.texts, burst.texts);
    target.updatedAt = Date.now();
    return target;
  }

  /**
   * Close the burst in progress.
   *
   * A burst with enough seat numbers is a whole room: it replaces the frame
   * outright, which is what keeps a pan or a showtime change from leaving two
   * copies of the seating on top of each other. A burst without them is an
   * incremental redraw and is painted onto the last full room.
   */
  function commit(rec) {
    var p = rec.pending;
    if (!p.rects.length && !p.texts.length) return false;

    var seatTexts = seatTextCount(p);
    var next = {
      index: rec.index,
      rects: p.rects,
      texts: p.texts,
      cleared: (rec.frame.cleared || 0) + 1,
      startedAt: p.startedAt,
      seatTexts: seatTexts,
    };

    if (seatTexts >= FULL_FRAME_MIN_TEXT) {
      rec.lastFullFrame = next;
      rec.frame = next;
    } else if (rec.lastFullFrame) {
      // Incremental: two selected seats, a hover, a minimap tick.
      rec.frame = mergeInto(rec.lastFullFrame, next);
      rec.frame.seatTexts = rec.lastFullFrame.seatTexts;
    } else {
      // Nothing full recorded yet: keep the partial burst so a slow first paint
      // is not thrown away, and a later full burst will replace it.
      rec.frame = next;
    }

    rec.pending = newFrame({ index: rec.index });
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Colour                                                              */
  /* ------------------------------------------------------------------ */

  /** `#abc`, `#aabbcc`, `rgb(...)`, `rgba(...)` or `hsl(...)` to `[r,g,b,a]`. */
  function parseColor(value) {
    if (!value) return null;
    var s = String(value).trim().toLowerCase();
    if (!s || s === "transparent" || s === "none") return null;
    var hex = s.match(/^#([0-9a-f]{3,8})$/);
    if (hex) {
      var h = hex[1];
      if (h.length === 3 || h.length === 4) {
        return [
          parseInt(h[0] + h[0], 16),
          parseInt(h[1] + h[1], 16),
          parseInt(h[2] + h[2], 16),
          h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1,
        ];
      }
      if (h.length === 6 || h.length === 8) {
        return [
          parseInt(h.slice(0, 2), 16),
          parseInt(h.slice(2, 4), 16),
          parseInt(h.slice(4, 6), 16),
          h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
        ];
      }
    }
    var rgb = s.match(/^rgba?\(([^)]+)\)$/);
    if (rgb) {
      var parts = rgb[1].split(/[,/\s]+/).filter(Boolean);
      if (parts.length >= 3) {
        return [
          Number(parts[0]) || 0,
          Number(parts[1]) || 0,
          Number(parts[2]) || 0,
          parts.length > 3 ? Number(parts[3]) : 1,
        ];
      }
    }
    var hsl = s.match(/^hsla?\(([^)]+)\)$/);
    if (hsl) {
      var p = hsl[1].split(/[,/\s]+/).filter(Boolean);
      var hh = (Number(p[0]) || 0) / 360;
      var ss = (parseFloat(p[1]) || 0) / 100;
      var ll = (parseFloat(p[2]) || 0) / 100;
      var a = p.length > 3 ? Number(p[3]) : 1;
      return hslToRgb(hh, ss, ll, a);
    }
    return null;
  }

  function hslToRgb(h, s, l, a) {
    if (s === 0) {
      var v = Math.round(l * 255);
      return [v, v, v, a];
    }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    function hue(t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }
    return [
      Math.round(hue(h + 1 / 3) * 255),
      Math.round(hue(h) * 255),
      Math.round(hue(h - 1 / 3) * 255),
      a,
    ];
  }

  /* ------------------------------------------------------------------ */
  /* Geometry                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * Apply the context's current transform to a point.
   *
   * `getTransform()` may be missing in an old browser; then the identity is the
   * only honest answer, and the capture is still self-consistent because every
   * shape goes through the same function.
   */
  function toCanvas(ctx, x, y) {
    var m = null;
    try {
      m = ctx.getTransform ? ctx.getTransform() : null;
    } catch (e) {
      m = null;
    }
    if (!m) return { x: x, y: y };
    return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
  }

  /** Area of a rect under the current transform, by the transform's determinant. */
  function scaleOf(ctx) {
    try {
      var m = ctx.getTransform();
      var d = Math.abs(m.a * m.d - m.b * m.c);
      return d > 0.0001 ? Math.sqrt(d) : 1;
    } catch (e) {
      return 1;
    }
  }

  /** Running bounding box of the path being built, in canvas pixels. */
  var pathBox = new WeakMap();

  function addPoints(ctx, points) {
    var box = pathBox.get(ctx);
    if (!box) {
      box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, points: 0 };
      pathBox.set(ctx, box);
    }
    for (var i = 0; i < points.length; i++) {
      var p = toCanvas(ctx, points[i][0], points[i][1]);
      if (p.x < box.x0) box.x0 = p.x;
      if (p.y < box.y0) box.y0 = p.y;
      if (p.x > box.x1) box.x1 = p.x;
      if (p.y > box.y1) box.y1 = p.y;
      box.points++;
    }
  }

  function takePathBox(ctx) {
    var box = pathBox.get(ctx);
    pathBox.set(ctx, null);
    if (!box || !box.points) return null;
    var w = box.x1 - box.x0;
    var h = box.y1 - box.y0;
    if (!(w > 0) || !(h > 0)) return null;
    return { x: box.x0, y: box.y0, w: w, h: h };
  }

  /* ------------------------------------------------------------------ */
  /* Text an interest in                                                */
  /* ------------------------------------------------------------------ */

  var SEAT_NUMBER = /^\d{1,2}$/;
  var ROW_LABEL = /^[A-Z]{1,2}$/;
  var TIER_HEADER = /(₹|rs\.?)\s*\d+/i;
  var SCREEN_CAPTION = /all\s*eyes\s*this\s*way/i;
  /** Row-label rail words that match `^[A-Z]{1,2}$` but are not rows. */
  var NOT_A_ROW = /^(SC|OK|AC|NO|OF|TO|IN|ON|UP|BY|AM|PM|IN|EX|DL|MX|UI)$/;

  function textKind(text) {
    var t = String(text || "").trim();
    if (!t) return null;
    if (SCREEN_CAPTION.test(t)) return "screen";
    if (SEAT_NUMBER.test(t)) return "seat";
    if (TIER_HEADER.test(t)) return "tier";
    if (ROW_LABEL.test(t) && !NOT_A_ROW.test(t)) return "row";
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Wrapping                                                            */
  /* ------------------------------------------------------------------ */

  var proto = window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype;
  if (!proto) return;

  var originals = {};

  function wrap(name, factory) {
    var original = proto[name];
    if (typeof original !== "function") return;
    originals[name] = original;
    proto[name] = factory(original);
  }

  /** Wrap one original so every call still reaches the page unchanged. */
  function safe(original, before, after) {
    return function () {
      try {
        if (before) before(this, arguments);
      } catch (e) {
        /* a capture failure must never break the page */
      }
      var out = original.apply(this, arguments);
      try {
        if (after) after(this, arguments, out);
      } catch (e) {
        /* same */
      }
      return out;
    };
  }

  function canvasOf(ctx) {
    return ctx && ctx.canvas ? ctx.canvas : null;
  }

  wrap("clearRect", function (original) {
    return safe(original, function (ctx, a) {
      var canvas = canvasOf(ctx);
      if (!canvas) return;
      var rec = frameFor(canvas);
      tick(rec);
      /* The clear is drawn in the *current transform*, and the page keeps that
         transform under devicePixelRatio and while panning. Comparing the raw
         arguments against the backing store therefore missed every clear at
         dpr 1.5 or on a zoomed map, which is how two frames merged. Transform
         the rectangle into canvas pixels first, then compare areas. */
      var x = Number(a[0]) || 0;
      var y = Number(a[1]) || 0;
      var w = Number(a[2]) || 0;
      var h = Number(a[3]) || 0;
      var p0 = toCanvas(ctx, x, y);
      var p1 = toCanvas(ctx, x + w, y + h);
      var clearedW = Math.abs(p1.x - p0.x);
      var clearedH = Math.abs(p1.y - p0.y);
      var canvasW = canvas.width || 0;
      var canvasH = canvas.height || 0;
      var cleared = clearedW * clearedH;
      var total = canvasW * canvasH;
      if (!canvasW || !canvasH || cleared >= total * 0.5) {
        startFresh(rec);
      }
    });
  });

  wrap("beginPath", function (original) {
    return safe(original, function (ctx) {
      pathBox.set(ctx, null);
    });
  });

  /* `rect` and `roundRect` are both boxes; `roundRect` is measured by its own
     corner rectangle, which is what the page actually draws. */
  wrap("rect", function (original) {
    return safe(
      original,
      function (ctx, a) {
        var x = Number(a[0]);
        var y = Number(a[1]);
        var w = Number(a[2]);
        var h = Number(a[3]);
        if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h)) return;
        addPoints(ctx, [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]);
      },
      function (ctx, a) {
        // Committed here rather than in `fill()`: pages that only stroke a rect
        // never call fill, and a rect that fill() also sees is deduped by its
        // bounding box in `recordShape`.
        var x = Number(a[0]);
        var y = Number(a[1]);
        var w = Number(a[2]);
        var h = Number(a[3]);
        if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h)) return;
        var p0 = toCanvas(ctx, x, y);
        var p1 = toCanvas(ctx, x + w, y + h);
        recordShape(
          ctx,
          {
            x: Math.min(p0.x, p1.x),
            y: Math.min(p0.y, p1.y),
            w: Math.abs(p1.x - p0.x),
            h: Math.abs(p1.y - p0.y),
          },
          { fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }
        );
      }
    );
  });

  wrap("roundRect", function (original) {
    return safe(original, function (ctx, a) {
      var x = Number(a[0]);
      var y = Number(a[1]);
      var w = Number(a[2]);
      var h = Number(a[3]);
      if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h)) return;
      // The corner rectangle is the seat box; the radii do not matter here.
      addPoints(ctx, [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]);
    });
  });

  wrap("moveTo", function (original) {
    return safe(original, function (ctx, a) {
      addPoints(ctx, [[Number(a[0]), Number(a[1])]]);
    });
  });

  wrap("lineTo", function (original) {
    return safe(original, function (ctx, a) {
      addPoints(ctx, [[Number(a[0]), Number(a[1])]]);
    });
  });

  wrap("arcTo", function (original) {
    return safe(original, function (ctx, a) {
      addPoints(ctx, [
        [Number(a[0]), Number(a[1])],
        [Number(a[2]), Number(a[3])],
      ]);
    });
  });

  /**
   * Record the path as a shape.
   *
   * A seat box is drawn either as its own path (roundRect, or moveTo/lineTo
   * around the four corners) or as a `fillRect`. Both end up in the same list,
   * because the parser only cares that a box exists at a position with a colour.
   */
  /** Two shapes within this many pixels are the same box drawn twice. */
  var SAME_BOX = 1.5;

  function recordShape(ctx, box, style) {
    var canvas = canvasOf(ctx);
    if (!canvas || !box) return;
    if (!(box.w >= 2) || !(box.h >= 2)) return;
    // A shape wider than it is tall by 2.5x or more is a bar, a header rule or
    // a screen, never a seat, and recording it only slows the parser down.
    if (box.w > box.h * 2.5 && box.w > 24) return;
    var rec = frameFor(canvas);
    tick(rec);
    if (rec.pending.rects.length >= MAX_SHAPES) return;
    // `rect(...)` then `fill()` reports the same box twice; a page that strokes
    // a rounded rect reports the fill and the hairline separately, and those
    // differ in size by the line width, so this tolerance stays tight.
    for (var i = rec.pending.rects.length - 1; i >= 0 && i > rec.pending.rects.length - 8; i--) {
      var prev = rec.pending.rects[i];
      if (
        Math.abs(prev.x - box.x) <= SAME_BOX &&
        Math.abs(prev.y - box.y) <= SAME_BOX &&
        Math.abs(prev.w - box.w) <= SAME_BOX * 2 &&
        Math.abs(prev.h - box.h) <= SAME_BOX * 2
      ) {
        if (!prev.fill && style.fillStyle) prev.fill = parseColor(style.fillStyle);
        if (!prev.stroke && style.strokeStyle) prev.stroke = parseColor(style.strokeStyle);
        prev.painted = !!(prev.fill || prev.stroke);
        return;
      }
    }
    var fill = parseColor(style.fillStyle) || parseColor(ctx.fillStyle);
    var stroke = parseColor(style.strokeStyle) || parseColor(ctx.strokeStyle);
    var lineWidth = Number(style.lineWidth !== undefined ? style.lineWidth : ctx.lineWidth) || 1;
    rec.pending.rects.push({
      x: Math.round(box.x * 100) / 100,
      y: Math.round(box.y * 100) / 100,
      w: Math.round(box.w * 100) / 100,
      h: Math.round(box.h * 100) / 100,
      fill: fill,
      stroke: stroke,
      lineWidth: lineWidth,
      // A shape with neither colour is not a seat, and saying so here keeps
      // the parser from having to guess.
      painted: !!(fill || stroke),
    });
  }

  /**
   * `fill()` finishes a path. Its bounding box is the seat box, which is why
   * `rect` and the moveTo/lineTo pair both feed the same accumulator.
   */
  wrap("fill", function (original) {
    return safe(
      original,
      function (ctx, a) {
        void a;
      },
      function (ctx) {
        var box = takePathBox(ctx);
        if (box) recordShape(ctx, box, { fillStyle: ctx.fillStyle, strokeStyle: null });
      }
    );
  });

  wrap("stroke", function (original) {
    return safe(
      original,
      function (ctx, a) {
        void a;
      },
      function (ctx) {
        var box = takePathBox(ctx);
        if (box) recordShape(ctx, box, { fillStyle: null, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth });
      }
    );
  });

  wrap("fillRect", function (original) {
    return safe(
      original,
      function (ctx, a) {
        var canvas = canvasOf(ctx);
        if (!canvas) return;
        var x = Number(a[0]);
        var y = Number(a[1]);
        var w = Number(a[2]);
        var h = Number(a[3]);
        if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h)) return;
        var rec = frameFor(canvas);
        tick(rec);
        // A full canvas background fill also starts a new frame. Tested in
        // transformed space, for the same reason as `clearRect`.
        var p0 = toCanvas(ctx, x, y);
        var p1 = toCanvas(ctx, x + w, y + h);
        var coveredW = Math.abs(p1.x - p0.x);
        var coveredH = Math.abs(p1.y - p0.y);
        var cw = canvas.width || 0;
        var ch = canvas.height || 0;
        if (cw && ch && coveredW * coveredH >= cw * ch * 0.85) {
          startFresh(rec);
          // The background itself is not a seat: paint it and return.
          return;
        }
        var p0 = toCanvas(ctx, x, y);
        var p1 = toCanvas(ctx, x + w, y + h);
        recordShape(
          ctx,
          {
            x: Math.min(p0.x, p1.x),
            y: Math.min(p0.y, p1.y),
            w: Math.abs(p1.x - p0.x),
            h: Math.abs(p1.y - p0.y),
          },
          { fillStyle: ctx.fillStyle, strokeStyle: null }
        );
      }
    );
  });

  wrap("strokeRect", function (original) {
    return safe(
      original,
      function (ctx, a) {
        var x = Number(a[0]);
        var y = Number(a[1]);
        var w = Number(a[2]);
        var h = Number(a[3]);
        if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h)) return;
        var p0 = toCanvas(ctx, x, y);
        var p1 = toCanvas(ctx, x + w, y + h);
        recordShape(
          ctx,
          {
            x: Math.min(p0.x, p1.x),
            y: Math.min(p0.y, p1.y),
            w: Math.abs(p1.x - p0.x),
            h: Math.abs(p1.y - p0.y),
          },
          { fillStyle: null, strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }
        );
      }
    );
  });

  wrap("fillText", function (original) {
    return safe(original, function (ctx, a) {
      var canvas = canvasOf(ctx);
      if (!canvas) return;
      var text = String(a[0] === undefined ? "" : a[0]);
      var kind = textKind(text);
      if (!kind) return;
      var rec = frameFor(canvas);
      tick(rec);
      if (rec.pending.texts.length >= MAX_TEXTS) return;
      var x = Number(a[1]);
      var y = Number(a[2]);
      if (!isFinite(x) || !isFinite(y)) return;
      var p = toCanvas(ctx, x, y);
      var s = scaleOf(ctx);
      rec.pending.texts.push({
        text: text.trim(),
        kind: kind,
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        // The baseline point is where the page anchored the glyph; the font
        // size, scaled, is a good enough height for a centre calculation.
        size: Math.round((parseFloat(ctx.font && ctx.font.match(/(\d+(?:\.\d+)?)px/)?.[1]) || 12) * s * 100) / 100,
        fill: parseColor(ctx.fillStyle),
      });
    });
  });

  /* ------------------------------------------------------------------ */
  /* Request bridge                                                      */
  /* ------------------------------------------------------------------ */

  /**
   * Build the answer to a capture request.
   *
   * Every canvas that has been painted is described: its pixel size, where it
   * sits in the viewport (so the parser can match DOM row labels against it) and
   * its latest frame. The parser decides which canvas is the real map; this file
   * does not, because only the parser knows what a seat looks like.
   */
  function capture() {
    var out = [];
    for (var i = 0; i < canvases.length; i++) {
      var rec = canvases[i];
      // A reset flag describes the canvas's history at the moment of the read;
      // it is cleared once reported so a later capture does not repeat it.
      var canvas = rec.canvas;
      if (!canvas) continue;
      // Fold the frame in progress in, so a frame the page is still painting
      // is still answered with everything captured so far.
      commit(rec);
      var box = { top: 0, left: 0, width: 0, height: 0 };
      try {
        var r = canvas.getBoundingClientRect();
        box = { top: r.top, left: r.left, width: r.width, height: r.height };
      } catch (e) {
        /* detached */
      }
      var frame = rec.frame;
      var seatTexts = seatTextCount(frame);
      var wasReset = rec.frameReset === true;
      rec.frameReset = false;
      out.push({
        paintedAt: frame.startedAt,
        /** Why the parser will or will not use this canvas. */
        seatTexts: seatTexts,
        accepted: seatTexts >= FULL_FRAME_MIN_TEXT,
        reset: wasReset,
        index: rec.index,
        width: canvas.width || 0,
        height: canvas.height || 0,
        // Canvas pixels per CSS pixel, per axis: the page may letterbox.
        scaleX: box.width ? (canvas.width || 0) / box.width : 1,
        scaleY: box.height ? (canvas.height || 0) / box.height : 1,
        rect: box,
        connected: canvas.isConnected !== false,
        rects: frame.rects,
        texts: frame.texts,
      });
    }
    return { type: RESPONSE, canvases: out, href: location.href, at: Date.now() };
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (!data || data.type !== REQUEST) return;
    // Answer only the same document, and only with read-only data.
    if (event.source !== window) return;
    var payload;
    try {
      payload = capture();
    } catch (e) {
      payload = { type: RESPONSE, canvases: [], error: String(e && e.message) };
    }
    payload.requestId = data.requestId;
    window.postMessage(payload, "*");
  });

  /**
   * A second, request-free surface for the tests and for a console poke: the
   * capture for every canvas, as a plain function.
   */
  window.__CineViewBmsHook = {
    capture: capture,
    REQUEST: REQUEST,
    RESPONSE: RESPONSE,
    parseColor: parseColor,
    _original: originals,
  };
})();
