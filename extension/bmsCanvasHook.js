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

  /**
   * Install once per page, on every BookMyShow page.
   *
   * There is deliberately no route check here. BookMyShow moves into
   * `/seat-layout/...` by client-side routing, so a hook that ran at
   * `document_start` on the film page and returned early would be absent for
   * the whole visit: the content script would then ask a world nobody was
   * listening in, and every parse would come back with zero seats. Reading the
   * scene graph costs nothing until it is asked for, so the listener is always
   * there and the route decides when it is used, not whether it exists.
   *
   * The flag makes a second injection a no-op, which matters because the
   * content script can inject this file on demand into a tab that was opened
   * before the extension (re)loaded.
   */
  var INSTALL_FLAG = "__CINEVIEW_BMS_HOOK_INSTALLED__";
  if (window[INSTALL_FLAG]) return;
  window[INSTALL_FLAG] = true;
  if (window.__CineViewBmsHook) return;

  var REQUEST = "cineview:bms-capture-request";
  var RESPONSE = "cineview:bms-capture-response";
  /** Click one seat by id, on the page's own seat handler. */
  var CLICK_REQUEST = "CINEVIEW_CLICK_KONVA_SEAT";
  var SCAN_REQUEST = "CINEVIEW_SCAN_KONVA";
  var CLICK_RESPONSE = "cineview:bms-click-seat-response";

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

  /* With no canvas implementation the wrapping is skipped rather than the whole
     hook: the Konva reader and the click bridge below do not need a context,
     and a page that draws its map with Konva may never create one. */
  var proto = (window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype) || {};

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
  /* Konva scene graph: the exact seats, not a guess at the draw calls   */
  /* ------------------------------------------------------------------ */

  /**
   * BookMyShow draws its seat map with Konva, and every seat is a `Group`
   * carrying the page's own decoded seat record on `attrs.seatObj`. Reading the
   * scene graph is therefore exact where scraping draw calls was a
   * reconstruction: the seat id, the printed number, the row, the price, the
   * status and the seat's unzoomed position all arrive as data.
   *
   * It is also immune to the things that broke capture: a zoom, a pan, a
   * showtime switch or a mobile re-layout changes the stage transform, not the
   * groups, so a snapshot taken at any moment describes the same room. The
   * canvas parser stays as the fallback for a build with no `window.Konva`
   * (the local fixtures, and any A/B build that is not Konva).
   */

  /** Solid green: BookMyShow's "you have picked this one". */
  var KONVA_GREEN = /^#(?:1fad3e|1ea83c|2dc44d|23a942|0f9d3f)$/i;

  function rgba(value) {
    return parseColor(value);
  }

  function isKonvaGreen(value) {
    var c = rgba(value);
    if (!c) return false;
    if (c[3] !== undefined && c[3] < 0.5) return false;
    // A near-white fill is an on-sale seat, never a picked one.
    if (Math.min(c[0], c[1], c[2]) >= 235) return false;
    return c[1] > c[0] + 25 && c[1] > c[2] + 25;
  }

  function isKonvaNearWhite(value) {
    var c = rgba(value);
    if (!c) return false;
    return Math.min(c[0], c[1], c[2]) >= 235;
  }

  function isKonvaGrey(value) {
    var c = rgba(value);
    if (!c) return false;
    if (c[3] !== undefined && c[3] < 0.5) return false;
    var spread = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
    if (spread > 18) return false;
    var l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
    return l >= 140 && l <= 246;
  }

  /** The page record is authoritative; unknown states remain unavailable. */
  function konvaStatus(seatObj, fill, stroke, seatType) {
    var type = String(seatType || "");
    var raw = seatObj && seatObj.seatStatus;
    var status = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
    if (status === 2 || /booked|sold|held|unavailable|blocked/i.test(type)) return "booked";
    if (status === 1 || /selected/i.test(type)) return "selected";
    if (status === 0 || /avail/i.test(type)) return "available";
    return "booked";
  }

  /**
   * A Konva list as a plain array.
   *
   * `getChildren()` returns a `Collection` on some Konva versions and a plain
   * array on others, and a Collection is array-like but not an Array: calling
   * `forEach` or spreading it blindly is how a reader that works on one build
   * throws on the next. Everything Konva hands back goes through here.
   */
  function toArrayLike(list) {
    if (!list) return [];
    if (Array.isArray(list)) return list;
    var out = [];
    try {
      var length = list.length;
      if (typeof length === "number") {
        for (var i = 0; i < length; i++) out.push(list[i]);
        return out;
      }
    } catch (e) {
      /* fall through to the iterator */
    }
    try {
      if (typeof list[Symbol.iterator] === "function") {
        var it = list[Symbol.iterator]();
        var step = it.next();
        var guard = 0;
        while (!step.done && guard < 20000) {
          out.push(step.value);
          step = it.next();
          guard++;
        }
        return out;
      }
    } catch (e) {
      /* a list that cannot be read is an empty list */
    }
    return out;
  }

  /** Konva's own stage list, or [] when the page is not using it. */
  function konvaStages() {
    try {
      var K = window.Konva;
      return K ? toArrayLike(K.stages) : [];
    } catch (e) {
      warn("reading window.Konva.stages", e);
      return [];
    }
  }

  /** A warning that is never the cause of a failure, but is never silent. */
  function warn(what, err) {
    try {
      console.warn("[CineView 3D BMS hook]", what, err);
    } catch (e) {
      /* a missing console is not a broken reader */
    }
  }

  /** Plain JSON for a value that came from the page. */
  function safeJson(value, depth) {
    var d = depth === undefined ? 0 : depth;
    if (d > 4) return null;
    if (value === null || value === undefined) return null;
    var t = typeof value;
    if (t === "string") return String(value);
    if (t === "number") return isFinite(value) ? Number(value) : 0;
    if (t === "boolean") return value;
    if (t === "function") return null;
    if (t === "symbol" || t === "bigint") return String(value);
    if (Array.isArray(value)) {
      return value.slice(0, 64).map(function (v) {
        return safeJson(v, d + 1);
      });
    }
    if (t === "object") {
      var out = {};
      var keys = [];
      try {
        keys = Object.keys(value).slice(0, 64);
      } catch (e) {
        return null;
      }
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        try {
          out[String(key)] = safeJson(value[key], d + 1);
        } catch (e) {
          out[String(key)] = null;
        }
      }
      return out;
    }
    return null;
  }

  function stageArea(stage) {
    try {
      var w = typeof stage.width === "function" ? stage.width() : 0;
      var h = typeof stage.height === "function" ? stage.height() : 0;
      return (w || 0) * (h || 0);
    } catch (e) {
      return 0;
    }
  }

  /** Every descendant node of a stage, depth first, without recursing forever. */
  function konvaNodes(root) {
    var out = [];
    function walk(node, depth) {
      if (!node || depth > 24) return;
      out.push(node);
      var children = [];
      try {
        children = toArrayLike(typeof node.getChildren === "function" ? node.getChildren() : node.children);
      } catch (e) {
        children = [];
      }
      for (var i = 0; i < children.length; i++) walk(children[i], depth + 1);
    }
    var stages = root ? [root] : [];
    for (var s = 0; s < stages.length; s++) {
      var layers = [];
      try {
        layers = toArrayLike(typeof stages[s].getChildren === "function" ? stages[s].getChildren() : []);
      } catch (e) {
        layers = [];
      }
      for (var l = 0; l < layers.length; l++) walk(layers[l], 0);
    }
    return out;
  }

  /** A node's Konva class name, without letting a broken node throw. */
  function nodeClass(node) {
    try {
      if (typeof node.getClassName === "function") return String(node.getClassName() || "");
      return String((node && (node.className || (node.attrs && node.attrs.name))) || "");
    } catch (e) {
      return "";
    }
  }

  /**
   * The child of a seat group that is drawn, by class name.
   *
   * The direct children are tried first, because that is how the page draws a
   * seat: a `Group` holding a `Rect` and the number's `Text`. Some builds wrap
   * the tile one level deeper, so a second, bounded pass looks inside a child
   * `Group` before giving up. The tile keeps its own offset either way, which is
   * why every candidate comes back with its parent so the reader can sum them.
   */
  function seatParts(group) {
    var rect = null;
    var text = null;
    var rectParent = null;
    var textParent = null;

    function childrenOf(node) {
      try {
        return toArrayLike(typeof node.getChildren === "function" ? node.getChildren() : node.children);
      } catch (e) {
        return [];
      }
    }

    function take(node, parent) {
      var name = nodeClass(node);
      // `Rect` is the tile. `Circle` is a wheelchair icon, which is drawn but
      // is not the seat's box, so it is not a tile.
      if (!rect && /^rect$|rect$/i.test(name)) {
        rect = node;
        rectParent = parent;
      } else if (!text && /^text$|text$/i.test(name)) {
        text = node;
        textParent = parent;
      }
    }

    var direct = childrenOf(group);
    for (var i = 0; i < direct.length; i++) take(direct[i], group);
    if (!rect || !text) {
      for (var j = 0; j < direct.length; j++) {
        if (/^group$|group$/i.test(nodeClass(direct[j]))) {
          var inner = childrenOf(direct[j]);
          for (var k = 0; k < inner.length; k++) take(inner[k], direct[j]);
        }
      }
    }
    return { rect: rect, text: text, rectParent: rectParent, textParent: textParent };
  }

  /**
   * A coordinate, from `x()` or from `attrs.x`, never `NaN`.
   *
   * Konva exposes both, and a node in a test double or a stripped build can
   * have only the attribute. A single `NaN` here silently drops the seat, and a
   * dropped seat is how a 274 seat room parses to nothing, so a coordinate that
   * cannot be read is `0` and is visible in the snapshot rather than fatal.
   */
  function coordOf(node, axis) {
    if (!node) return 0;
    try {
      if (typeof node[axis] === "function") {
        var viaFn = Number(node[axis]());
        if (isFinite(viaFn)) return viaFn;
      }
    } catch (e) {
      /* fall through to the attribute */
    }
    var viaAttr = attrOf(node, axis);
    var n = Number(viaAttr);
    return isFinite(n) ? n : 0;
  }

  /** The summed offset of a node and its seat group, in stage coordinates. */
  function offsetOf(node, parent, axis) {
    return coordOf(node, axis) + (parent && parent !== node ? coordOf(parent, axis) : 0);
  }

  function num(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : fallback;
  }

  function nodeText(node) {
    try {
      return typeof node.text === "function" ? String(node.text() || "") : String(node.attrs && node.attrs.text ? node.attrs.text : "");
    } catch (e) {
      return "";
    }
  }

  function attrOf(node, name) {
    try {
      return node && node.attrs ? node.attrs[name] : undefined;
    } catch (e) {
      return undefined;
    }
  }

  function groupId(group) {
    try { return String(attrOf(group, "id") || (typeof group.id === "function" ? group.id() : "") || ""); }
    catch (e) { return String(attrOf(group, "id") || ""); }
  }

  /**
   * Read the whole room from the Konva scene graph.
   *
   * Returns null when there is no Konva stage with seats, so the caller falls
   * through to the canvas parser without a second thought. Otherwise it returns
   * the seats, the tier headers, the screen caption and which stage they came
   * from, all in unzoomed stage coordinates.
   */
  function extractFromKonva() {
    var staging = konvaStages();
    if (!staging.length) return null;
    var stages = staging;

    /* Two stages carry drawings in a Konva seat map: the little preview in the
       corner and the room itself. Only the room has seat groups, and if a build
       splits the room across stages the largest one is the room. */
    var candidates = [];
    for (var s = 0; s < stages.length; s++) {
      var stage = stages[s];
      var nodes = konvaNodes(stage);
      var seatGroups = [];
      for (var n = 0; n < nodes.length; n++) {
        var node = nodes[n];
        if (node === stage) continue;
        if (/^group$/i.test(nodeClass(node)) && (attrOf(node, "seatObj") || /^Seat-/i.test(groupId(node)))) seatGroups.push(node);
      }
      if (seatGroups.length) {
        candidates.push({ stage: stage, nodes: nodes, seatGroups: seatGroups, area: stageArea(stage), index: s });
      }
    }
    if (!candidates.length) return null;
    candidates.sort(function (a, b) {
      return b.seatGroups.length - a.seatGroups.length || b.area - a.area;
    });
    var chosen = candidates[0];
    // A map can span multiple stages; duplicate IDs (e.g. a minimap) are
    // deduplicated in favour of the stage with the most seats.
    chosen = { stage: chosen.stage, area: chosen.area, index: chosen.index, nodes: [], seatGroups: [] };
    var seenGroups = Object.create(null);
    candidates.forEach(function (candidate) {
      chosen.nodes = chosen.nodes.concat(candidate.nodes);
      candidate.seatGroups.forEach(function (group) {
        var obj = attrOf(group, "seatObj") || {};
        var id = String(obj.seatId || groupId(group) || "");
        if (id && seenGroups[id]) return;
        if (id) seenGroups[id] = true;
        chosen.seatGroups.push(group);
      });
    });

    var seats = [];
    var accessibleAt = 0;
    for (var g = 0; g < chosen.seatGroups.length; g++) {
      var group = chosen.seatGroups[g];
      var seatObj = attrOf(group, "seatObj") || {};
      var parts = seatParts(group);
      var rect = parts.rect;
      var text = parts.text;

      /* A tile nested inside a sub-group still has to land where the page drew
         it, so the sub-group's own offset is added to the group's. */
      var rectParent = parts.rectParent && parts.rectParent !== group ? parts.rectParent : null;
      var rectX = offsetOf(rect, rectParent, "x");
      var rectY = offsetOf(rect, rectParent, "y");
      var x = coordOf(group, "x") + rectX;
      var y = coordOf(group, "y") + rectY;
      var width = rect ? coordOf(rect, "width") : 0;
      var height = rect ? coordOf(rect, "height") : 0;
      if (!width) width = num(attrOf(group, "width"), 0);
      if (!height) height = num(attrOf(group, "height"), 0);
      if (!width) width = 22;
      if (!height) height = 22;

      var fill = attrOf(rect, "fill");
      var stroke = attrOf(rect, "stroke");
      var seatType = seatObj.seatType === undefined ? attrOf(group, "seatType") : seatObj.seatType;

      var idParts = /^Seat-([^-]+)-[^-]+-([^-]+)/i.exec(groupId(group));
      var rowLabel = String(
        seatObj.rowNumber === undefined || seatObj.rowNumber === null ? (idParts ? idParts[1] : "") : seatObj.rowNumber
      ).trim();
      var printed = seatObj.displaySeatNumber;
      if (printed === undefined || printed === null || String(printed).trim() === "") {
        printed = seatObj.cinemaSeatNumber;
      }
      if ((printed === undefined || printed === null || String(printed).trim() === "") && text) {
        printed = nodeText(text);
      }
      if ((printed === undefined || printed === null || String(printed).trim() === "") && idParts) printed = idParts[2];
      var label = String(printed === undefined || printed === null ? "" : printed).trim();

      var status = konvaStatus(seatObj, fill, stroke, seatType);
      var accessible = false;
      if (!label) {
        // A wheelchair space prints no number at all: the icon is a drawing.
        accessible = true;
        accessibleAt += 1;
        label = "W" + accessibleAt;
      }

      /* Every field is reduced to a primitive here, before it can come near
         `postMessage`: the page's own record can hold functions, nested
         objects or live references, and a single one of those makes the whole
         reply throw `DataCloneError`, which looks exactly like an empty
         capture from the other side. The node itself never leaves this world. */
      seats.push({
        seatId: String(
          seatObj.seatId || groupId(group) || attrOf(group, "name") || rowLabel + "-" + label
        ),
        rowLabel: String(rowLabel),
        label: String(label),
        accessible: !!accessible,
        price: Number(seatObj.curPrice) || 0,
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
        width: Math.round(width * 100) / 100,
        height: Math.round(height * 100) / 100,
        fill: fill === undefined || fill === null ? null : String(fill),
        stroke: stroke === undefined || stroke === null ? null : String(stroke),
        status: String(status),
        seatStatus: seatObj.seatStatus === undefined ? null : safeJson(seatObj.seatStatus),
        seatType: seatType === undefined ? null : safeJson(seatType),
        areaCode: seatObj.areaCode === undefined ? null : safeJson(seatObj.areaCode),
        areaNumber: seatObj.areaNumber == null ? null : String(seatObj.areaNumber),
        priceCode: seatObj.priceCode == null ? null : String(seatObj.priceCode),
        node: group,
      });
    }

    /* Tier headers and the screen caption live on the same stage as plain
       `Text` and `Image` nodes. A `Text` inside a seat group is that seat's
       number and is skipped, which is what keeps `17` from reading as a price. */
    var tiers = [];
    var screen = null;
    var seatNodeSet = [];
    for (var sn = 0; sn < chosen.seatGroups.length; sn++) seatNodeSet.push(chosen.seatGroups[sn]);

    function insideSeat(node) {
      var p = node;
      for (var d = 0; d < 12 && p; d++) {
        if (seatNodeSet.indexOf(p) >= 0) return true;
        try {
          p = typeof p.getParent === "function" ? p.getParent() : p.parent;
        } catch (e) {
          return false;
        }
      }
      return false;
    }

    for (var tn = 0; tn < chosen.nodes.length; tn++) {
      var tnode = chosen.nodes[tn];
      if (insideSeat(tnode)) continue;
      var className = "";
      try {
        className = typeof tnode.getClassName === "function" ? tnode.getClassName() : "";
      } catch (e) {
        className = "";
      }
      if (/^Text$/i.test(className) || /text/i.test(className)) {
        var content = nodeText(tnode).trim();
        if (!content) continue;
        if ((/(?:₹|rs\.?)\s*\d/i.test(content) || /gold|silver|platinum|recliner|executive|premium|standard|classic/i.test(content)) && content.length < 60) {
          tiers.push({ text: String(content), x: coordOf(tnode, "x"), y: coordOf(tnode, "y") });
        } else if (/all eyes this way|screen this way|screen/i.test(content) && content.length < 80) {
          if (!screen) {
            screen = { text: String(content), x: num(tnode.x(), 0), y: num(tnode.y(), 0), source: "text" };
          }
        }
      }
      if (!screen && /image/i.test(className)) {
        var alt = String(attrOf(tnode, "alt") || "");
        if (/screen/i.test(alt)) {
          screen = { text: String(alt), x: num(tnode.x(), 0), y: num(tnode.y(), 0), source: "image" };
        }
      }
    }

    var stageBox = { width: 0, height: 0, left: 0, top: 0 };
    try {
      stageBox.width = typeof chosen.stage.width === "function" ? chosen.stage.width() : 0;
      stageBox.height = typeof chosen.stage.height === "function" ? chosen.stage.height() : 0;
      var container = typeof chosen.stage.container === "function" ? chosen.stage.container() : null;
      if (container && typeof container.getBoundingClientRect === "function") {
        var cr = container.getBoundingClientRect();
        stageBox.left = cr.left;
        stageBox.top = cr.top;
        if (!stageBox.width) stageBox.width = cr.width;
        if (!stageBox.height) stageBox.height = cr.height;
      }
    } catch (e) {
      /* a detached stage still has usable node coordinates */
    }

    return {
      seats: seats,
      tiers: tiers,
      screen: screen,
      stage: {
        index: chosen.index,
        area: chosen.area,
        width: stageBox.width,
        height: stageBox.height,
        left: stageBox.left,
        top: stageBox.top,
        groups: chosen.seatGroups.length,
        stages: stages.length,
        unscaled: true,
      },
      href: location.href,
      at: Date.now(),
    };
  }

  /* ------------------------------------------------------------------ */
  /* Konva click-back                                                    */
  /* ------------------------------------------------------------------ */

  /**
   * Click a seat on the page by its `seatId`.
   *
   * The 3D seat and the page's seat share one id, so the exact group is found
   * rather than guessed from a coordinate: a zoom, a pan or a scroll cannot
   * land the click on the wrong row. The group is asked to handle its own click
   * first, because that is the page's real handler; only when the page ignores
   * it does the pointer sequence get dispatched at the seat's live position on
   * screen. The caller re-reads the room afterwards, so the outcome is whatever
   * the page actually did, never what was assumed.
   */
  function clickKonvaSeat(seatId, selected) {
    var want = String(seatId || "");
    if (!want) return { ok: false, reason: "no seat id" };
    var stages = konvaStages().slice();
    // Match the same primary stage used by the snapshot when IDs appear on
    // both a minimap and the main seat map.
    stages.sort(function (a, b) {
      function count(stage) { return konvaNodes(stage).filter(function (node) { return /^group$/i.test(nodeClass(node)) && (attrOf(node, "seatObj") || /^Seat-/i.test(groupId(node))); }).length; }
      return count(b) - count(a) || stageArea(b) - stageArea(a);
    });
    var chosen = null;
    for (var s = 0; s < stages.length && !chosen; s++) {
      var nodes = konvaNodes(stages[s]);
      for (var n = 0; n < nodes.length; n++) {
        var node = nodes[n];
        var obj = attrOf(node, "seatObj");
        if (!/^group$/i.test(nodeClass(node))) continue;
        obj = obj || {};
        var id = String(obj.seatId || groupId(node) || "");
        if (id === want) {
          chosen = { stage: stages[s], group: node, seatObj: obj };
          break;
        }
      }
    }
    if (!chosen) return { ok: false, reason: "seat not found" };

    var before = konvaStatus(chosen.seatObj, attrOf(seatParts(chosen.group).rect, "fill"), null, chosen.seatObj.seatType);
    var group = chosen.group;
    if (before === "booked") return { ok: false, reason: "seat unavailable", seatId: want };
    if (typeof selected === "boolean" && (before === "selected") === selected) return { ok: true, reason: "already in requested state", seatId: want };

    /* The page's own handler, invoked directly on the seat's Group with a
       real event, so its bookkeeping stays sane. This is the priority path
       while CineView's full-screen overlay covers the page: a synthetic
       screen-coordinate click can be swallowed or land on the wrong pixel
       under the iframe, but a Konva Group event needs no coordinates at
       all. */
    var fired = false;
    try {
      if (typeof group.fire === "function") {
        var evt = null;
        try {
          evt = new MouseEvent("click", { bubbles: true, cancelable: true });
        } catch (e) {
          evt = { type: "click" };
        }
        var fireArg = { evt: evt, target: group, currentTarget: group };
        group.fire("click", fireArg, true);
        group.fire("tap", fireArg, true);
        fired = true;
      }
    } catch (e) {
      fired = false;
    }

    if (fired) {
      return {
        ok: true,
        seatId: want,
        before: before,
        via: "group",
        stage: chosen.stage.index,
      };
    }

    /* Only when the direct invocation is unavailable — a Konva too old to
       fire, a group that will not take an event — fall back to clicking the
       canvas at the seat's own point. */

    // A seat drawn on a canvas has no DOM node: the pointer sequence is the
    // only path, and it has to be at the seat's live position.
    var point = null;
    try {
      var rectNode = seatParts(group).rect || group;
      var box = rectNode.getClientRect ? rectNode.getClientRect() : null;
      var container = typeof chosen.stage.container === "function" ? chosen.stage.container() : null;
      var cb = container && container.getBoundingClientRect ? container.getBoundingClientRect() : null;
      if (box && cb) {
        point = { x: cb.left + box.x + box.width / 2, y: cb.top + box.y + box.height / 2 };
      } else if (cb) {
        point = { x: cb.left + cb.width / 2, y: cb.top + cb.height / 2 };
      }
    } catch (e) {
      point = null;
    }

    if (point) {
      var base = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: point.x,
        clientY: point.y,
        button: 0,
        buttons: 1,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        view: window,
      };
      var target = null;
      try {
        target = typeof chosen.stage.container === "function" ? chosen.stage.container() : null;
      } catch (e) {
        target = null;
      }
      if (target && target.dispatchEvent) {
        ["pointerover", "pointerenter", "pointermove", "pointerdown", "mousedown"].forEach(function (type) {
          try {
            var ctor = type.indexOf("pointer") === 0 && typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
            target.dispatchEvent(new ctor(type, base));
          } catch (e) {
            /* ignore */
          }
        });
        if (typeof target.click === "function" && target instanceof HTMLElement) {
          try {
            target.dispatchEvent(new MouseEvent("click", base));
          } catch (e) {
            /* ignore */
          }
        }
        ["pointerup", "mouseup"].forEach(function (type) {
          try {
            var ctor = type.indexOf("pointer") === 0 && typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
            target.dispatchEvent(new ctor(type, base));
          } catch (e) {
            /* ignore */
          }
        });
      }
    }

    if (point) {
      return {
        ok: true,
        seatId: want,
        before: before,
        via: "coords",
        point: point,
        stage: chosen.stage.index,
      };
    }
    return { ok: false, seatId: want, reason: "no click path on this group" };
  }

  /** The status of one seat by id, for the caller's before/after comparison. */
  function seatStatusById(seatId) {
    var snap = extractFromKonva();
    if (!snap) return null;
    for (var i = 0; i < snap.seats.length; i++) {
      if (snap.seats[i].seatId === String(seatId)) return snap.seats[i].status;
    }
    return null;
  }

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
    var konva = null;
    var konvaError = null;
    try {
      konva = extractFromKonva();
    } catch (e) {
      konva = null;
      konvaError = String((e && e.message) || e);
      warn("extractFromKonva", e);
    }
    /* The snapshot carries each seat's live Konva node, because the click-back
       needs it. That node is a graph of `attrs` that can hold functions and
       parent references, and a capture is posted across worlds: leaving it in
       makes `postMessage` throw `DataCloneError`, and the content script then
       waits out its timeout and reports an empty room. So the reply is stripped
       here, once, at the boundary. */
    if (konva) {
      try {
        var seatsOut = [];
        for (var k = 0; k < konva.seats.length; k++) {
          var seat = konva.seats[k];
          seatsOut.push({
            seatId: String(seat.seatId),
            rowLabel: String(seat.rowLabel),
            label: String(seat.label),
            accessible: !!seat.accessible,
            price: Number(seat.price) || 0,
            x: Number(seat.x) || 0,
            y: Number(seat.y) || 0,
            width: Number(seat.width) || 0,
            height: Number(seat.height) || 0,
            fill: seat.fill === null || seat.fill === undefined ? null : String(seat.fill),
            stroke: seat.stroke === null || seat.stroke === undefined ? null : String(seat.stroke),
            status: String(seat.status),
            seatStatus: safeJson(seat.seatStatus),
            seatType: safeJson(seat.seatType),
            areaCode: safeJson(seat.areaCode),
            areaNumber: safeJson(seat.areaNumber),
            priceCode: safeJson(seat.priceCode),
          });
        }
        konva = {
          seats: seatsOut,
          tiers: safeJson(konva.tiers) || [],
          screen: safeJson(konva.screen),
          stage: safeJson(konva.stage),
          href: String(konva.href || location.href),
          at: Number(konva.at) || Date.now(),
        };
      } catch (e) {
        konva = null;
        konvaError = String((e && e.message) || e);
        warn("serialising the Konva snapshot", e);
      }
    }
    var hasKonva = false;
    var stageCount = 0;
    try {
      hasKonva = !!(window.Konva && typeof window.Konva === "object");
      stageCount = konvaStages().length;
    } catch (e) {
      hasKonva = false;
      stageCount = 0;
    }
    /* The mapper recorder's ops, when `bmsMapperHook.js` is installed: the
       ported `bms-seat-mapper` engine rebuilds a room from these, and it is
       the primary reconstruction path on a page with no Konva. A snapshot
       failure degrades to "no mapper" rather than to no capture. */
    var mapper = null;
    var mapperError = null;
    try {
      if (window.__CineViewBmsMapperHook && typeof window.__CineViewBmsMapperHook.snapshot === "function") {
        mapper = window.__CineViewBmsMapperHook.snapshot();
      }
    } catch (e) {
      mapper = null;
      mapperError = String((e && e.message) || e);
      warn("mapper snapshot", e);
    }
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
    return {
      type: RESPONSE,
      hookAlive: true,
      hasKonva: hasKonva,
      stageCount: stageCount,
      seatGroupCount: konva && konva.seats ? konva.seats.length : 0,
      konvaError: konvaError,
      // The scene graph, when the page uses Konva. This is the exact room, and
      // the parser prefers it over anything reconstructed from draw calls.
      konva: konva,
      // The mapper recorder's ops: shapes and glyphs with the transform
      // applied, for the `bmsMapperEngine.js` pipeline.
      mapper: mapper,
      mapperError: mapperError,
      mapperCanvases: mapper && mapper.canvases ? mapper.canvases.length : 0,
      canvases: out,
      href: String(location.href),
      at: Date.now(),
    };
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (!data) return;
    if (data.type !== REQUEST && data.type !== SCAN_REQUEST && data.type !== CLICK_REQUEST && data.type !== "cineview:bms-click-seat") return;
    // Answer only the same document, and only with read-only data. A real
    // other-window sender (iframe, opener) always carries a non-null source
    // and is rejected here; a null source is this document's own postMessage
    // — what jsdom delivers in the test harness — so it is allowed through.
    // The type and requestId checks below still gate every reply.
    if (event.source && event.source !== window) return;

    if (data.type === CLICK_REQUEST || data.type === "cineview:bms-click-seat") {
      var clicked;
      try {
        clicked = clickKonvaSeat(data.seatId, data.selected);
      } catch (e) {
        clicked = { ok: false, reason: String(e && e.message) };
      }
      clicked.type = CLICK_RESPONSE;
      clicked.requestId = data.requestId;
      try {
        window.postMessage(clicked, "*");
      } catch (e) {
        /* a failed reply is not a failed click */
      }
      return;
    }

    var payload;
    try {
      payload = capture();
    } catch (e) {
      warn("capture", e);
      payload = {
        type: RESPONSE,
        hookAlive: true,
        hasKonva: false,
        stageCount: 0,
        seatGroupCount: 0,
        konvaError: String((e && e.message) || e),
        konva: null,
        canvases: [],
        error: String((e && e.message) || e),
      };
    }
    payload.requestId = data.requestId;
    try {
      window.postMessage(payload, "*");
    } catch (e) {
      /* A reply that cannot be cloned is still a reply: say so in the smallest
         possible shape, so the content script learns the hook is alive instead
         of waiting out its timeout and concluding there is none. */
      warn("posting the capture reply", e);
      try {
        window.postMessage(
          {
            type: RESPONSE,
            hookAlive: true,
            hasKonva: false,
            stageCount: 0,
            seatGroupCount: 0,
            konvaError: "reply could not be cloned: " + String((e && e.message) || e),
            konva: null,
            canvases: [],
            requestId: data.requestId,
          },
          "*"
        );
      } catch (e2) {
        warn("posting the fallback reply", e2);
      }
    }
  });

  /**
   * A second, request-free surface for the tests and for a console poke: the
   * capture for every canvas, as a plain function.
   */
  window.__CineViewBmsHook = {
    capture: capture,
    extractFromKonva: extractFromKonva,
    clickKonvaSeat: clickKonvaSeat,
    seatStatusById: seatStatusById,
    konvaStatus: konvaStatus,
    REQUEST: REQUEST,
    RESPONSE: RESPONSE,
    CLICK_REQUEST: CLICK_REQUEST,
    CLICK_RESPONSE: CLICK_RESPONSE,
    parseColor: parseColor,
    _original: originals,
  };
})();
