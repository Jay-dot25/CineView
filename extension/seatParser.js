/**
 * ---------------------------------------------------------------------------
 * CineView 3D: seat-map scraper (content-script world)
 * ---------------------------------------------------------------------------
 * Turns whatever the live booking page renders into the `EmbedLayoutPayload`
 * the `/embed` viewer expects. Plain ES, no imports: this file is injected as a
 * content script.
 *
 * The hard-won rules, in order:
 *   1. SCOPE. Start from the "SCREEN THIS WAY" marker and keep only the tightest
 *      container that holds the seat grid. Navbars, date pills, filters, the
 *      footer and the price legend all contain the word "seat" or a number, and
 *      a naive `querySelectorAll` counts them. That is where the phantom
 *      "1121 seats" comes from.
 *   2. LEAVES. A seat button that wraps a span which wraps an svg would be
 *      counted three times. Keep only candidates that contain no other
 *      candidate, then dedupe by rendered centre within 8px.
 *   3. TILES. Only elements whose median rendered width is 16 to 48px and whose
 *      aspect ratio is 0.75 to 1.35 are seats. That single filter removes filter
 *      pills (wide), logos (huge) and decorative dots (tiny).
 *   4. STATUS. `booked` is never guessed from a colour name: it needs a disabled
 *      semantics, an aria-disabled, a cross glyph, or a programmatically
 *      verified grey fill. `selected` needs an active fill that differs from
 *      both the available and the booked fill, or an explicit aria/class flag.
 *   5. GEOMETRY. Positions are measured relative to the scroll container's
 *      content box, so rows scrolled out of view still land on the right
 *      `(rowIndex, colIndex)` and aisles keep their exact width.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  var SEAT_HINT = /(seat|seatlayout|seat-layout|seatblock|seat-block|seatmap|seat-map)/i;

  /* Status words, kept deliberately narrow. `disabled` alone is not a status:
     every un-selectable element on the page carries it. */
  var BOOKED_HINT = /(booked|sold-?out|soldout|unavailable|unavail|occupied|reserved|blocked)/i;
  var SELECTED_HINT = /(selected|chosen|active)/i;
  var AVAILABLE_HINT = /(available|avail|empty|free|vacant)/i;

  /* Size window for a seat tile, in CSS pixels. */
  var TILE_MIN = 16;
  var TILE_MAX = 48;
  var ASPECT_MIN = 0.75;
  var ASPECT_MAX = 1.35;

  /* Two candidates closer than this are the same seat. */
  var DEDUPE_PX = 8;

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function toArray(list) {
    return Array.prototype.slice.call(list || []);
  }

  function attr(el, name) {
    try {
      return el.getAttribute(name);
    } catch (e) {
      return null;
    }
  }

  function clsOf(el) {
    if (typeof el.className === "string") return el.className;
    if (el.classList) return toArray(el.classList).join(" ");
    return "";
  }

  function textOfEl(el) {
    return (el && el.textContent ? el.textContent : "").trim();
  }

  /** Every string that could describe a seat's identity or state. */
  function descriptors(el) {
    var out = [clsOf(el), el.id || ""];
    var names = [
      "data-row", "data-row-label", "data-rowlabel", "data-row-id", "data-rowid",
      "data-seat-row", "data-seat-id", "data-seat", "data-id", "data-seat-number",
      "data-number", "data-label", "data-name", "data-status", "data-state",
      "data-seat-status", "data-available", "aria-label", "aria-pressed", "title",
      "value", "name"
    ];
    for (var i = 0; i < names.length; i++) {
      var v = attr(el, names[i]);
      if (v) out.push(v);
    }
    var t = textOfEl(el);
    if (t.length <= 24) out.push(t);
    return out.join(" ").replace(/\s+/g, " ").trim();
  }

  /** Printed seat number: "F-10", "A 4", "Row H Seat 12", or plain "7". */
  function parseSeatNumber(el) {
    var candidates = [
      attr(el, "data-seat-number"),
      attr(el, "data-number"),
      attr(el, "data-label"),
      attr(el, "data-seat-id"),
      attr(el, "aria-label"),
      attr(el, "title"),
      textOfEl(el)
    ].filter(Boolean);

    for (var i = 0; i < candidates.length; i++) {
      var s = String(candidates[i]);
      var m = s.match(/\b([A-Za-z]{1,3})\s*[-\u2013]?\s*(\d{1,4})\b/);
      if (m) return { row: m[1].toUpperCase(), number: m[2] };
      var r = s.match(/row\s*([A-Za-z]{1,3})/i);
      var n = s.match(/seat\s*#?\s*(\d{1,4})/i);
      if (r && n) return { row: r[1].toUpperCase(), number: n[1] };
    }
    for (var j = 0; j < candidates.length; j++) {
      var t = String(candidates[j]).trim();
      if (/^\d{1,2}$/.test(t)) return { row: null, number: t };
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* 1. Scope                                                            */
  /* ------------------------------------------------------------------ */

  var SCREEN_WORDS = /screen\s*(this\s*way|direction)|all\s*eyes\s*this\s*way|^\s*screen\s*$/i;

  /** The element that carries the "screen this way" caption, if present. */
  function findScreenMarker(root) {
    var nodes = toArray(
      root.querySelectorAll(
        "[class*='screen' i], [data-testid*='screen' i], [aria-label*='screen' i], div, p, span"
      )
    );
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      // Cheap guards first: a screen caption is a small leaf, never a wrapper
      // around the whole grid.
      if (el.children && el.children.length > 3) continue;
      var t = textOfEl(el);
      if (t && t.length <= 48 && SCREEN_WORDS.test(t)) return el;
    }
    return null;
  }

  /**
   * The tightest wrapper around the grid when there is no screen caption,
   * judged by the CSS Module class names a seat grid uses. Bare `button` is not
   * a signal (a toolbar is all buttons), so the name has to say seat or row.
   */
  function scopeFromGridClasses(scope) {
    var nodes = toArray(scope.querySelectorAll("[class]"));
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var c = clsOf(el);
      if (!/(seat-?layout|seat-?grid|seat-?map|seat-?block|seatContainer|seatRows)/i.test(c)) continue;
      var n = el.querySelectorAll("button, [role='button'], [class*='seat' i]").length;
      // Prefer the widest grid that is still clearly a grid, not the page.
      if (n >= 6 && n > bestScore) {
        best = el;
        bestScore = n;
      }
    }
    return best;
  }

  /**
   * The tightest ancestor of the screen marker that still holds the grid.
   *
   * Walking up from the marker and stopping at the first container whose seat
   * count stops growing gives us the seat block and nothing else: the navbar
   * above and the footer below are siblings, not ancestors, so they never enter
   * the candidate set.
   */
  function scopeFromScreenMarker(marker) {
    if (!marker) return null;
    // Walk from the marker's parent upwards, remembering the first ancestor
    // that holds a real grid, and stop as soon as one more level up stops
    // adding seats: that level belongs to the page, not to the room.
    var node = marker.parentElement;
    var chosen = null;
    var depth = 0;
    while (node && node !== document.body && depth < 12) {
      var count = countCandidates(node);
      if (count >= 4) {
        chosen = node;
        var parent = node.parentElement;
        if (parent && countCandidates(parent) > count * 1.6) {
          node = parent;
          depth++;
          continue;
        }
        break;
      }
      node = node.parentElement;
      depth++;
    }

    if (!chosen) return null;

    // A single grid wrapper inside the chosen ancestor is the room itself.
    var grids = chosen.querySelectorAll(
      "[class*='seat-layout' i], [class*='seatLayout' i], [class*='seat-grid' i], [class*='seatMap' i], [class*='seat-map' i]"
    );
    if (grids.length === 1) {
      var g = grids[0];
      if (g.querySelectorAll("button, [role='button']").length >= 4) return g;
    }
    return chosen;
  }

  /** Cheap pre-filter: how many plausible seats live under this element. */
  function countCandidates(root) {
    var all = root.querySelectorAll("button, [role='button'], a, div, li, span, label");
    var n = 0;
    for (var i = 0; i < all.length && n < 2000; i++) {
      var el = all[i];
      var d = descriptors(el);
      if (SEAT_HINT.test(d) && parseSeatNumber(el)) n++;
    }
    return n;
  }

  /**
   * The nearest scrollable ancestor of the grid. Seats inside a scroller can be
   * off-screen, which is exactly what broke column reconstruction before.
   */
  function scrollParent(el) {
    var node = el && el.parentElement;
    var depth = 0;
    while (node && depth < 12) {
      try {
        var st = window.getComputedStyle(node);
        var oy = st.overflowY;
        var ox = st.overflowX;
        if (
          (oy === "auto" || oy === "scroll" || ox === "auto" || ox === "scroll") &&
          (node.scrollHeight > node.clientHeight + 4 ||
            node.scrollWidth > node.clientWidth + 4)
        ) {
          return node;
        }
      } catch (e) {
        /* ignore */
      }
      node = node.parentElement;
      depth++;
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* 2. Candidates                                                       */
  /* ------------------------------------------------------------------ */

  var SEAT_TAGS = { BUTTON: 1, A: 1, DIV: 1, LI: 1, SPAN: 1, LABEL: 1, INPUT: 1 };

  /** Class names that describe a container of seats, never a seat. */
  var WRAPPER_CLASS = /(seat-?layout|seat-?grid|seat-?map|seat-?block|seat-?rows?|seat-?container|seat-?wrap|seat-?section)/i;

  function isSeatTag(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === "BUTTON") return true;
    if (attr(el, "role") === "button") return true;
    return !!SEAT_TAGS[el.tagName];
  }

  /** Rendered size, robust to elements that are not laid out. */
  function boxOf(el) {
    try {
      var r = el.getBoundingClientRect();
      return { top: r.top, left: r.left, width: r.width, height: r.height };
    } catch (e) {
      return { top: 0, left: 0, width: 0, height: 0 };
    }
  }

  function median(nums) {
    if (!nums.length) return 0;
    var s = nums.slice().sort(function (a, b) {
      return a - b;
    });
    return s[Math.floor(s.length / 2)];
  }

  /**
   * All seat-like leaves under `root`, in document order, geometry-free.
   *
   * Filter chain: seat tag, seat-ish descriptor, contains no other candidate,
   * then the tile-size/aspect test once the modal tile size is known.
   */
  function collectSeats(root) {
    var all = toArray(
      root.querySelectorAll("button, [role='button'], a, div, li, span, label, input")
    );

    // (a) tag + descriptor: a candidate must look like a seat at all.
    var rough = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (!isSeatTag(el)) continue;
      // A room wrapper is not a seat, however it is named.
      if (WRAPPER_CLASS.test(clsOf(el))) continue;
      var d = descriptors(el);
      if (!d) continue;
      var hinted = SEAT_HINT.test(d);
      if (!hinted) {
        // A bare number is not proof of a seat: "SC 3 CHRISTIE · 08:10 AM"
        // matches a seat-number pattern. Without a seat hint the element has to
        // be an interactive tile whose own text is just the number.
        if (!parseSeatNumber(el)) continue;
        var interactive =
          el.tagName === "BUTTON" ||
          attr(el, "role") === "button" ||
          attr(el, "data-seat-id") !== null ||
          attr(el, "data-seat");
        if (!interactive) continue;
        if (textOfEl(el).length > 4) continue;
      }
      rough.push(el);
    }
    if (!rough.length) return [];

    // (b) size window. Run this BEFORE the containment test: a row wrapper is
    //     "shorter than tall" in the wrong way (hundreds of pixels wide) and a
    //     number span inside a seat tile is too small, so both drop out here
    //     and the tile itself survives as the single candidate per seat.
    var inWindow = [];
    var widths = [];
    var heights = [];
    for (var j = 0; j < rough.length; j++) {
      var b = boxOf(rough[j]);
      if (!b.width || !b.height) continue;
      var aspect = b.width / b.height;
      if (
        b.width >= TILE_MIN && b.width <= TILE_MAX &&
        b.height >= TILE_MIN && b.height <= TILE_MAX &&
        aspect >= ASPECT_MIN && aspect <= ASPECT_MAX
      ) {
        inWindow.push(rough[j]);
        widths.push(b.width);
        heights.push(b.height);
      }
    }

    if (!inWindow.length) {
      // Nothing is laid out (a headless parse, or a tab that is mid-paint).
      // Fall back to structural signals: explicit seat markers first, then any
      // element naming itself a seat. Wrappers are still excluded by depth, so
      // a `div.seat-row` never becomes a seat.
      var structural = [];
      for (var s1 = 0; s1 < rough.length; s1++) {
        var el3 = rough[s1];
        var c3 = clsOf(el3);
        if (
          /(^|[\s_-])seats?([\s_-]|$)/i.test(c3) ||
          attr(el3, "data-seat-id") ||
          attr(el3, "data-seat-number") ||
          /seat\s*#?\s*\d+/i.test(attr(el3, "aria-label") || "")
        ) {
          if (!/(row|layout|grid|block|map|container|wrap|section)/i.test(c3)) {
            structural.push(el3);
          }
        }
      }
      return dedupeByCentre(outermostOnly(structural.length ? structural : rough));
    }

    var modalW = median(widths);
    var modalH = median(heights);

    // Tolerate 25% drift from the modal tile so a selected tile with a 1px
    // border is kept, while a 90px filter pill never is.
    var kept = [];
    for (var k = 0; k < inWindow.length; k++) {
      var bb = boxOf(inWindow[k]);
      if (
        Math.abs(bb.width - modalW) <= Math.max(4, modalW * 0.25) &&
        Math.abs(bb.height - modalH) <= Math.max(4, modalH * 0.25)
      ) {
        kept.push(inWindow[k]);
      }
    }

    return dedupeByCentre(outermostOnly(kept));
  }

  /**
   * One element per seat region: iterate outermost-first and skip any element
   * that is a descendant of one already accepted. A `button.seat > span.seat-no`
   * pair therefore yields the button exactly once.
   */
  function outermostOnly(els) {
    var ordered = els.slice().sort(function (a, b) {
      // Shallow nodes first (DOM depth is monotonic along an ancestor chain).
      return depthOf(a) - depthOf(b);
    });
    var accepted = [];
    for (var i = 0; i < ordered.length; i++) {
      var node = ordered[i];
      var nested = false;
      for (var j = 0; j < accepted.length; j++) {
        if (accepted[j] !== node && accepted[j].contains(node)) {
          nested = true;
          break;
        }
      }
      if (!nested) accepted.push(node);
    }
    return accepted;
  }

  /** Stable index of a row container, assigned on first sight. */
  var CONTAINER_INDEX = null;
  function containerIndex(el) {
    if (!CONTAINER_INDEX) CONTAINER_INDEX = new Map();
    if (!CONTAINER_INDEX.has(el)) CONTAINER_INDEX.set(el, CONTAINER_INDEX.size);
    return CONTAINER_INDEX.get(el);
  }

  function depthOf(el) {
    var d = 0;
    var n = el;
    while (n && n !== document.body && n.parentElement) {
      d++;
      n = n.parentElement;
    }
    return d;
  }

  /**
   * Collapse candidates whose rendered centres are within 8px.
   *
   * Skipped entirely when nothing is laid out: with every box at 0x0 every
   * centre is at the origin, and the dedupe would merge the whole room into a
   * single "seat".
   */
  function dedupeByCentre(els) {
    var sized = 0;
    for (var p = 0; p < els.length && p < 20; p++) {
      var pb = boxOf(els[p]);
      if (pb.width > 0 && pb.height > 0) sized++;
    }
    if (!sized) return els;

    var out = [];
    for (var i = 0; i < els.length; i++) {
      var a = boxOf(els[i]);
      var ax = a.left + a.width / 2;
      var ay = a.top + a.height / 2;
      var dup = false;
      for (var j = 0; j < out.length; j++) {
        var b = boxOf(out[j]);
        var bx = b.left + b.width / 2;
        var by = b.top + b.height / 2;
        if (Math.abs(ax - bx) < DEDUPE_PX && Math.abs(ay - by) < DEDUPE_PX) {
          // Keep the one closer to a square tile, so a wrapper div loses to the
          // button inside it.
          var da = Math.abs(a.width / (a.height || 1) - 1);
          var db = Math.abs(b.width / (b.height || 1) - 1);
          if (da < db) out[j] = els[i];
          dup = true;
          break;
        }
      }
      if (!dup) out.push(els[i]);
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 3. Status                                                           */
  /* ------------------------------------------------------------------ */

  var FILL_CACHE = new Map();

  function fillOf(el) {
    if (FILL_CACHE.has(el)) return FILL_CACHE.get(el);
    var v = null;
    try {
      var st = window.getComputedStyle(el);
      v = st.backgroundColor || null;
      if (!v || v === "rgba(0, 0, 0, 0)" || v === "transparent") {
        // Fall back to a painted child (a seat that is a div plus a fill span).
        var kid = el.firstElementChild;
        if (kid) v = window.getComputedStyle(kid).backgroundColor || null;
      }
    } catch (e) {
      v = null;
    }
    if (v === "rgba(0, 0, 0, 0)" || v === "transparent") v = null;
    FILL_CACHE.set(el, v);
    return v;
  }

  function rgbOf(color) {
    if (!color) return null;
    var m = String(color).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }

  function distance(a, b) {
    if (!a || !b) return Infinity;
    return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  }

  /** Resolve the available/booked/selected fill pair for one seat block. */
  function buildFillModel(seats) {
    var counts = new Map();
    for (var i = 0; i < seats.length; i++) {
      var c = fillOf(seats[i]);
      if (!c) continue;
      counts.set(c, (counts.get(c) || 0) + 1);
    }
    var ranked = Array.from(counts.entries()).sort(function (a, b) {
      return b[1] - a[1];
    });
    // The most common fill is "available"; the second most common that is
    // clearly darker or greyer is "booked". Everything else is a candidate
    // "selected".
    var available = ranked.length ? ranked[0][0] : null;
    var availableRgb = rgbOf(available);
    var booked = null;
    var bookedRgb = null;
    for (var j = 1; j < ranked.length; j++) {
      var rgb = rgbOf(ranked[j][0]);
      if (!rgb) continue;
      if (availableRgb) {
        var d = distance(rgb, availableRgb);
        var lum = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
        // A booked tile is a large step away from the available fill in the
        // grey direction, or simply much darker.
        if (d > 60 || lum < 90) {
          booked = ranked[j][0];
          bookedRgb = rgb;
          break;
        }
      } else {
        booked = ranked[j][0];
        bookedRgb = rgb;
        break;
      }
    }
    return { available: available, availableRgb: availableRgb, booked: booked, bookedRgb: bookedRgb };
  }

  function hasCrossGlyph(el) {
    var t = textOfEl(el);
    if (!t) return false;
    // A lone multiplication sign, an x, or a dash means "no seat here".
    return /^[\u00d7\u2715\u2716xX\u2013\u2014-]$/.test(t);
  }

  function isDisabled(el) {
    if (el.disabled === true) return true;
    if (attr(el, "aria-disabled") === "true") return true;
    if (attr(el, "disabled") !== null && attr(el, "disabled") !== "false") return true;
    if (attr(el, "data-available") === "false") return true;
    if (attr(el, "data-status") && BOOKED_HINT.test(attr(el, "data-status"))) return true;
    return false;
  }

  /**
   * Status for one seat.
   *
   * Order matters: an explicit booked signal wins, then an explicit selected
   * flag, then the verified fill model, then available. A seat is only reported
   * as `selected` when its fill genuinely differs from both reference fills.
   */
  function statusFor(el, model) {
    var d = descriptors(el);

    if (isDisabled(el)) return "booked";
    if (hasCrossGlyph(el) && !parseSeatNumber(el)) return "booked";
    if (BOOKED_HINT.test(d)) return "booked";
    if (attr(el, "aria-pressed") === "true") return "selected";
    if (SELECTED_HINT.test(clsOf(el)) || SELECTED_HINT.test(attr(el, "data-state") || "")) {
      return "selected";
    }

    var fill = fillOf(el);
    var rgb = rgbOf(fill);
    if (rgb && model.availableRgb) {
      var toAvail = distance(rgb, model.availableRgb);
      var toBooked = model.bookedRgb ? distance(rgb, model.bookedRgb) : Infinity;
      // Clearly not the available fill and clearly not the booked fill.
      if (toAvail > 70 && toBooked > 70) return "selected";
      // Clearly the booked fill and not the available one.
      if (toBooked <= 40 && toAvail > 70) return "booked";
      return "available";
    }

    if (AVAILABLE_HINT.test(d)) return "available";
    return "available";
  }

  /* ------------------------------------------------------------------ */
  /* 4. Row discovery                                                    */
  /* ------------------------------------------------------------------ */

  var ROW_ATTRS = [
    "data-row", "data-row-label", "data-rowlabel", "data-row-id", "data-rowid",
    "data-seat-row", "data-label", "aria-label", "title"
  ];

  function looksLikeRow(el) {
    var kids = toArray(el.children);
    if (kids.length < 2) return false;
    var seats = 0;
    for (var i = 0; i < kids.length; i++) {
      if (isSeatTag(kids[i])) seats++;
    }
    return seats / kids.length >= 0.5;
  }

  function rowLabelFor(rowEl) {
    if (!rowEl) return null;
    for (var i = 0; i < ROW_ATTRS.length; i++) {
      var v = attr(rowEl, ROW_ATTRS[i]);
      if (!v) continue;
      var s = String(v).trim();
      if (/^[A-Za-z]{1,3}$/.test(s)) return s.toUpperCase();
      var m = s.match(/\brow\s*[-:#]?\s*([A-Za-z]{1,3})\b/i);
      if (m) return m[1].toUpperCase();
    }
    var d = clsOf(rowEl);
    var solo = d.match(/(?:^|[\s_-])([A-Za-z]{1,3})(?:$|[\s_-])/);
    if (solo) {
      var tok = solo[1].toUpperCase();
      if (!/^(SEAT|ROW|THE|AND|FOR|DIV|LI|UL|OL|SPAN)$/.test(tok)) return tok;
    }
    return null;
  }

  function labelFromSeats(seatEls) {
    var votes = Object.create(null);
    var best = null;
    var bestCount = 0;
    for (var i = 0; i < seatEls.length; i++) {
      var parsed = parseSeatNumber(seatEls[i]);
      if (!parsed || !parsed.row) continue;
      var r = parsed.row;
      votes[r] = (votes[r] || 0) + 1;
      if (votes[r] > bestCount) {
        bestCount = votes[r];
        best = r;
      }
    }
    return best;
  }

  /**
   * Group seats into rows.
   *
   * Geometry first: a row is a band of seats whose vertical centres agree within
   * half a tile. That survives markup with no row containers and, crucially,
   * works for rows that are scrolled out of view, because it uses relative
   * content coordinates rather than viewport ones.
   */
  function groupIntoRows(seats) {
    var items = seats.map(function (el) {
      var b = boxOf(el);
      return { el: el, top: b.top, left: b.left, h: b.height || 20 };
    });
    if (!items.length) return [];
    items.sort(function (a, b) {
      return a.top - b.top || a.left - b.left;
    });
    var tol = Math.max(4, median(items.map(function (i) { return i.h; })) * 0.5);
    var rows = [];
    var current = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!hasLayout) {
        // Every box is 0x0, so bands come from the seat's row container.
        var container = rowContainerOf(it.el);
        var key = container ? containerIndex(container) : 0;
        if (!current || key !== current.key) {
          current = { top: key, key: key, items: [] };
          bands.push(current);
        }
        current.items.push(it);
        continue;
      }
      if (!current || Math.abs(it.top - current.top) > tol) {
        current = { top: it.top, items: [] };
        rows.push(current);
      }
      current.items.push(it);
    }
    return rows.map(function (r) {
      r.items.sort(function (a, b) {
        return a.left - b.left;
      });
      return {
        container: r.items.length ? rowContainerOf(r.items[0].el) : null,
        items: r.items,
        seats: r.items.map(function (x) { return x.el; })
      };
    });
  }

  /** Nearest ancestor that behaves like a row wrapper, for its attributes. */
  function rowContainerOf(el) {
    var node = el && el.parentElement;
    var depth = 0;
    while (node && depth < 4) {
      if (looksLikeRow(node)) return node;
      node = node.parentElement;
      depth++;
    }
    return el && el.parentElement ? el.parentElement : null;
  }

  /* ------------------------------------------------------------------ */
  /* 5. Geometry                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Column indices from the seat pitch.
   *
   * The pitch is the smallest positive gap between adjacent seat left edges in
   * the same row. Working per row means a block that starts at a different x
   * (a wing) still snaps to the same global column grid as the main block, and
   * one empty column stays exactly one missing index: the aisle survives.
   */
  function assignColumns(rows) {
    var pitchCandidates = [];
    for (var i = 0; i < rows.length; i++) {
      var items = rows[i].items;
      for (var j = 1; j < items.length; j++) {
        var d = items[j].left - items[j - 1].left;
        if (d > 1) pitchCandidates.push(d);
      }
    }
    var pitch = median(pitchCandidates);
    if (!pitch || pitch < 4) pitch = 20;

    var origin = Infinity;
    for (var r = 0; r < rows.length; r++) {
      var first = rows[r].items[0];
      if (first && first.left < origin) origin = first.left;
    }
    if (!isFinite(origin)) origin = 0;

    for (var k = 0; k < rows.length; k++) {
      for (var s = 0; s < rows[k].items.length; s++) {
        var it = rows[k].items[s];
        it.colIndex = Math.max(0, Math.round((it.left - origin) / pitch));
      }
    }
    return { pitch: pitch, origin: origin };
  }

  /**
   * Re-measure using the scroll container's content box.
   *
   * `getBoundingClientRect` is viewport-relative, so a row inside a scroller
   * whose `scrollTop` is 400 reports a negative top. Adding the scroll offset
   * back gives a stable content coordinate that does not change as the user
   * scrolls, which is what row ordering and cross-aisle detection need.
   */
  function contentBox(el, scroller) {
    var b = boxOf(el);
    if (!scroller) return b;
    return {
      top: b.top + (scroller.scrollTop || 0),
      left: b.left + (scroller.scrollLeft || 0),
      width: b.width,
      height: b.height
    };
  }

  function rebuildWithScroll(seats, scroller) {
    var items = seats.map(function (el) {
      var b = contentBox(el, scroller);
      return { el: el, top: b.top, left: b.left, h: b.height || 20 };
    });
    return items;
  }

  /** Cross-aisles: a gap between row bands larger than 1.6x the median pitch. */
  function crossAisleSet(rows) {
    var set = new Set();
    if (rows.length < 2) return set;
    var tops = rows.map(function (r) {
      return r.items[0].top;
    });
    var gaps = [];
    for (var i = 1; i < tops.length; i++) gaps.push(tops[i] - tops[i - 1]);
    var med = median(gaps);
    if (med <= 0) return set;
    for (var j = 1; j < tops.length; j++) {
      // A gap between row j-1 and row j is a walkway in front of row j-1:
      // in DOM order the earlier row is the further-back one.
      if (tops[j] - tops[j - 1] > med * 1.6) set.add(j - 1);
    }
    return set;
  }

  /* ------------------------------------------------------------------ */
  /* 6. Tier + price                                                     */
  /* ------------------------------------------------------------------ */

  var TIER_WORDS =
    /(recliner|recl|gold|premium|vip|prime|luxe?|luxury|platinum|club|infinity|executive|exec|silver|classic|balcony|upper|lower|normal|regular|standard|economy|value)/i;

  function parsePrice(text) {
    if (!text) return null;
    var m = String(text).match(/(?:\u20b9|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)/i);
    if (m) return Math.round(Number(m[1].replace(/,/g, "")));
    var bare = String(text).match(/^\s*([\d,]+(?:\.\d+)?)\s*$/);
    if (bare) return Math.round(Number(bare[1].replace(/,/g, "")));
    return null;
  }

  function tierPhrase(text, keyword) {
    var clean = String(text)
      .replace(/(\u20b9|rs\.?|inr)\s*[\d,]+(?:\.\d+)?/gi, " ")
      .replace(/[|\u2022\u00b7:\u2013\u2014-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    var words = clean.split(" ");
    var kwPos = 0;
    for (var i = 0; i < words.length; i++) {
      if (words[i].toLowerCase().indexOf(String(keyword).toLowerCase()) >= 0) {
        kwPos = i;
        break;
      }
    }
    var from = Math.max(0, kwPos - 2);
    var slice = words.slice(from, kwPos + 2).filter(Boolean);
    while (slice.length && /^(rs|inr|price|class|tier|per|seat|ticket)$/i.test(slice[0])) {
      slice.shift();
    }
    return slice.length ? slice.join(" ").toUpperCase() : String(keyword).toUpperCase();
  }

  function previousSiblingOf(el) {
    if (!el) return null;
    if (el.previousElementSibling !== undefined) return el.previousElementSibling;
    var parent = el.parentElement;
    if (!parent) return null;
    var kids = parent.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] === el) return i > 0 ? kids[i - 1] : null;
    }
    return null;
  }

  function normaliseTierName(w) {
    var s = String(w).toLowerCase();
    var map = {
      recl: "Recliner", recline: "Recliner", lux: "Luxe", luxury: "Luxe",
      exec: "Executive", platin: "Platinum"
    };
    if (map[s]) return map[s];
    return s.toUpperCase();
  }

  function rowTier(rowEl, seatEls) {
    var name = null;
    var price = null;
    var sources = [rowEl].concat(seatEls.slice(0, 2)).filter(Boolean);
    var attrs = ["data-price", "data-amount", "data-tier", "data-class",
                 "data-category", "data-seat-class", "data-price-value"];
    for (var i = 0; i < sources.length && (!name || price === null); i++) {
      for (var j = 0; j < attrs.length; j++) {
        var v = attr(sources[i], attrs[j]);
        if (!v) continue;
        if (price === null) {
          var p = parsePrice(v);
          if (p !== null) price = p;
        }
        if (!name) {
          var hit = v.match(TIER_WORDS);
          if (hit) name = tierPhrase(v, hit[1]);
        }
      }
    }

    if (!name && rowEl) {
      var node = rowEl;
      for (var d = 0; d < 16; d++) {
        node = previousSiblingOf(node);
        if (!node) break;
        var t = textOfEl(node);
        if (!t || t.length > 80) continue;
        var foundName = t.match(TIER_WORDS);
        if (foundName) {
          name = tierPhrase(t, foundName[1]);
          if (price === null) price = parsePrice(t);
          break;
        }
      }
    }

    return {
      name: name ? normaliseTierName(name) : "Standard",
      price: price === null ? 0 : price
    };
  }

  /* ------------------------------------------------------------------ */
  /* 7. Page metadata                                                    */
  /* ------------------------------------------------------------------ */

  function firstText(selectors) {
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el) {
        var t = textOfEl(el).replace(/\s+/g, " ");
        if (t) return t;
      }
    }
    return "";
  }

  function meta() {
    var title =
      firstText([
        "[data-testid='movie-title']",
        "[class*='movieTitle']",
        "[class*='movie-title']",
        "h1",
        "h2"
      ]) || (document.title || "").split("|")[0].trim();

    var theatre = firstText([
      "[data-testid='theatre-name']",
      "[class*='theatreName']",
      "[class*='theatre-name']",
      "[class*='cinemaName']",
      "[class*='venue']"
    ]);

    var dateTime = firstText([
      "[data-testid='show-time']",
      "[class*='showTime']",
      "[class*='show-time']",
      "[class*='dateTime']",
      "[class*='showtime']"
    ]);

    // Screen name: the active showtime pill usually prints it, or the pill's
    // aria-label names the screen and time together.
    var screen = firstText([
      "[aria-selected='true'][class*='screen' i]",
      "[data-active='true'][class*='show' i]",
      "[class*='timePill'][class*='active']",
      "[class*='showtime'][class*='active']",
      "[class*='showtime'][class*='selected']"
    ]);

    var parts = [];
    if (dateTime) parts.push(dateTime);
    if (theatre) parts.push("at " + theatre);
    if (!parts.length) parts.push(location.hostname.replace(/^www\./, ""));

    return {
      movieTitle: title || "Seat map",
      theatreInfo: parts.join(" "),
      theatre: theatre || "",
      screen: screen || ""
    };
  }

  /* ------------------------------------------------------------------ */
  /* 8. Parse                                                            */
  /* ------------------------------------------------------------------ */

  function findSeatElements(root) {
    var scope = root || document;
    var marker = findScreenMarker(scope);
    // Prefer the screen marker, because it is anchored to the grid itself.
    // Fall back to a named grid container. Never fall back to the whole page:
    // that is how navbars and filter pill rows get counted as seats.
    var target = (marker && scopeFromScreenMarker(marker)) || scopeFromGridClasses(scope);
    return collectSeats(target || scope);
  }

  /**
   * Is the screen above or below the grid?
   *
   * Measured in content coordinates (plus the scroller's offset), because the
   * marker is usually the one element the user has to scroll to reach.
   */
  function detectScreenBottom(marker, seats, scroller) {
    if (!marker || !seats.length) return true;
    var m = contentBox(marker, scroller);
    var mb = boxOf(marker);
    if (!mb.width && !mb.height) {
      // Nothing is laid out, so position says nothing. Fall back to document
      // order: a caption printed after the grid belongs below it.
      var order = document.DOCUMENT_POSITION_FOLLOWING;
      var after = 0;
      var before = 0;
      for (var oi = 0; oi < seats.length; oi++) {
        var rel = marker.compareDocumentPosition(seats[oi]);
        if (rel & order) after++; // the seat comes after the marker
        else before++;
      }
      return before >= after;
    }
    var firstTop = Infinity;
    var lastTop = -Infinity;
    for (var i = 0; i < seats.length; i++) {
      var b = contentBox(seats[i], scroller);
      if (b.top < firstTop) firstTop = b.top;
      if (b.top > lastTop) lastTop = b.top;
    }
    // Below the last row (the District convention) or above the first row.
    return Math.abs(m.top - lastTop) <= Math.abs(m.top - firstTop);
  }

  /**
   * Diagnostic used by the header readout and by the tests.
   *
   * Reports what the geometry stage concluded (grid width, seat pitch) next to
   * the row and seat counts, so a wrong parse is visible as a number rather
   * than as a wrongly drawn hall.
   */
  function describeGeometry(payload) {
    if (!payload || !payload.rows) return null;
    var cols = 0;
    var seats = 0;
    payload.rows.forEach(function (r) {
      seats += r.seats.length;
      r.seats.forEach(function (s) {
        if (s.colIndex + 1 > cols) cols = s.colIndex + 1;
      });
    });
    return {
      rows: payload.rows.length,
      seats: seats,
      columns: cols,
      screenPosition: payload.screenPosition,
    };
  }

  function ensureDomKey(el) {
    var existing = attr(el, "data-cineview-seat");
    if (existing) return existing;
    // Deterministic-ish but unique per element; the seat id is the stable key,
    // this only has to survive one page session.
    state_keyCounter += 1;
    var key = "cv-" + state_keyCounter + "-" + Date.now().toString(36);
    try {
      el.setAttribute("data-cineview-seat", key);
    } catch (e) {
      /* ignore */
    }
    return key;
  }
  var state_keyCounter = 0;

  /**
   * Structural fingerprint of the grid, used as the cache key payload.
   * Two parses of the same room produce the same fingerprint; a different room
   * or a changed layout does not.
   */
  function fingerprint(rows) {
    return rows
      .map(function (r) {
        return r.seats.map(function (s) { return s.colIndex; }).join(".");
      })
      .join("|");
  }

  function parse(root) {
    // The fill model is per-page, so it must not leak between parses.
    FILL_CACHE.clear();
    CONTAINER_INDEX = null;

    var scope = root || document;
    var seats = findSeatElements(scope);
    if (seats.length < 4) return null;

    // A page that is still painting (or a display:none tab) reports every box
    // as 0x0. Geometry is then meaningless, but the row/column model can still
    // be derived from DOM order, so say so instead of guessing silently.
    var measured = 0;
    for (var mi = 0; mi < seats.length && mi < 40; mi++) {
      var mb = boxOf(seats[mi]);
      if (mb.width > 0 && mb.height > 0) measured++;
    }
    var hasLayout = measured > 0;

    var scroller = hasLayout ? scrollParent(seats[0]) : null;
    // Buttons inside a container that is hidden right now, or painted before a
    // layout pass, still have to slot into the right row band. When nothing is
    // measured, fall back to one row per DOM row container.
    var unmeasuredBand = 0;

    // Rows from content coordinates (scroll-safe), then columns from pitch.
    var items = rebuildWithScroll(seats, scroller);
    items.sort(function (a, b) {
      return a.top - b.top || a.left - b.left;
    });
    var tol = Math.max(4, median(items.map(function (i) { return i.h; })) * 0.5);
    var bands = [];
    var current = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!hasLayout) {
        // Every box is 0x0, so bands come from the seat's row container.
        var container = rowContainerOf(it.el);
        var key = container ? containerIndex(container) : 0;
        if (!current || key !== current.key) {
          current = { top: key, key: key, items: [] };
          bands.push(current);
        }
        current.items.push(it);
        continue;
      }
      if (!current || Math.abs(it.top - current.top) > tol) {
        current = { top: it.top, items: [] };
        bands.push(current);
      }
      current.items.push(it);
    }
    bands.forEach(function (b) {
      b.items.sort(function (a, c) {
        return a.left - c.left;
      });
    });
    // Reject bands with a single seat: that is a legend chip, not a row.
    bands = bands.filter(function (b) {
      return b.items.length >= 2;
    });
    if (!bands.length) return null;

    var rows = bands.map(function (b) {
      return {
        container: rowContainerOf(b.items[0].el),
        items: b.items,
        seats: b.items.map(function (x) { return x.el; })
      };
    });

    if (hasLayout) {
      assignColumns(rows);
    } else {
      // DOM order is the only signal: seats are already sorted left to right
      // within each band by the parse above, so their index is the column.
      rows.forEach(function (r) {
        r.items.forEach(function (it, i) {
          it.colIndex = i;
        });
      });
    }

    var aisleBefore = crossAisleSet(rows);
    var model = buildFillModel(seats);
    var info = meta();
    var marker = findScreenMarker(scope);
    var screenAtBottom = detectScreenBottom(marker, seats, scroller);

    var tierMap = new Map();
    var outRows = [];

    // DOM order is back-to-front on District (screen prints below), so reverse
    // when the screen is at the bottom to get front-to-back rowIndex order.
    var ordered = rows.slice();
    if (screenAtBottom) ordered.reverse();

    ordered.forEach(function (r, idx) {
      var label =
        labelFromSeats(r.seats) ||
        rowLabelFor(r.container) ||
        String.fromCharCode(65 + (idx % 26));
      var tier = rowTier(r.container, r.seats);
      var seatsOut = [];

      r.items.forEach(function (item, seatIdx) {
        var el = item.el;
        var parsed = parseSeatNumber(el);
        var number = parsed && parsed.number ? parsed.number : String(seatIdx + 1);
        seatsOut.push({
          id: label + "-" + number,
          label: String(number),
          colIndex: item.colIndex,
          status: statusFor(el, model),
          domKey: ensureDomKey(el)
        });
      });

      if (!seatsOut.length) return;

      var key = tier.name + "|" + tier.price;
      if (!tierMap.has(key)) {
        tierMap.set(key, { name: tier.name, price: tier.price, rowLabels: [] });
      }
      tierMap.get(key).rowLabels.push(label);

      outRows.push({
        rowLabel: label,
        rowIndex: idx,
        hasCrossAisleBefore: aisleBefore.has(rows.indexOf(r)),
        tierName: tier.name,
        price: tier.price,
        seats: seatsOut
      });
    });

    if (!outRows.length) return null;

    var columnCount = 0;
    outRows.forEach(function (r) {
      r.seats.forEach(function (s) {
        columnCount = Math.max(columnCount, s.colIndex + 1);
      });
    });
    var seatCount = outRows.reduce(function (n, r) {
      return n + r.seats.length;
    }, 0);

    return {
      type: "CINEVIEW_LOAD_LAYOUT",
      payload: {
        movieTitle: info.movieTitle,
        theatreInfo: info.theatreInfo,
        screenPosition: screenAtBottom ? "bottom" : "top",
        screenName: info.screen || info.movieTitle,
        sourceUrl: location.href,
        theatreName: info.theatre,
        screenLabel: info.screen,
        tiers: Array.from(tierMap.values()),
        rows: outRows
      },
      /** Not sent to the viewer: the cache and the header readout use this. */
      layoutMeasured: hasLayout,
      summary: {
        rows: outRows.length,
        seats: seatCount,
        columns: columnCount,
        selected: outRows.reduce(function (n, r) {
          return n + r.seats.filter(function (s) { return s.status === "selected"; }).length;
        }, 0)
      },
      fingerprint: fingerprint(outRows)
    };
  }

  window.__CineViewSeatParser = {
    parse: parse,
    findSeatElements: findSeatElements,
    findScreenMarker: findScreenMarker,
    _internals: {
      collectSeats: collectSeats,
      scopeFromScreenMarker: scopeFromScreenMarker,
      describeGeometry: describeGeometry,
      fingerprint: fingerprint,
      groupIntoRows: groupIntoRows,
      assignColumns: assignColumns,
      statusFor: statusFor,
      buildFillModel: buildFillModel,
      dedupeByCentre: dedupeByCentre,
      TILE_MIN: TILE_MIN,
      TILE_MAX: TILE_MAX
    }
  };
})();
