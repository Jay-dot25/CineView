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
  /* 0. What counts as a seat at all                                     */
  /* ------------------------------------------------------------------ */

  /**
   * District renders its vertical aisles, its horizontal cross-aisle and the
   * empty left wings of the lower rows as *cells*: square divs of the same
   * 24 to 36px as a seat, with no text, no border and a transparent fill.
   *
   * Treating those as seats is what produced 399 seat tiles packed wall to
   * wall with zero aisles. They are floor, not furniture, so every candidate
   * has to prove it is a seat before it is measured.
   */

  /** A painted style lookup that never throws (jsdom, detached nodes). */
  function styleOf(el) {
    try {
      return window.getComputedStyle(el);
    } catch (e) {
      return null;
    }
  }

  /** `rgba(0, 0, 0, 0)`, `transparent` and `none` all mean "not painted". */
  function isTransparentColor(v) {
    if (!v) return true;
    var s = String(v).trim().toLowerCase();
    if (s === "transparent" || s === "none" || s === "rgba(0, 0, 0, 0)") return true;
    var m = s.match(/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)$/);
    if (m) return Number(m[1]) === 0;
    return false;
  }

  /** The seat's printed number, from its own text or a single child's text. */
  function seatNumberText(el) {
    var own = textOfEl(el).replace(/\s+/g, "");
    if (/^\d{1,2}$/.test(own)) return own;
    // The number may sit in one child span while a sibling holds the icon.
    var kids = el.children ? toArray(el.children) : [];
    for (var i = 0; i < kids.length; i++) {
      var t = textOfEl(kids[i]).replace(/\s+/g, "");
      if (/^\d{1,2}$/.test(t)) return t;
    }
    return null;
  }

  /** An occupied marker: a cross glyph, or a real icon child. */
  function hasOccupiedMark(el) {
    var t = textOfEl(el).replace(/\s+/g, "");
    if (/^[\u00d7\u2715\u2716xX+]$/.test(t)) return true;
    var svgs = el.querySelectorAll ? el.querySelectorAll("svg, img") : [];
    for (var i = 0; i < svgs.length; i++) {
      var b = boxOf(svgs[i]);
      // A zero-size icon is a hidden sprite, not a mark.
      if (b.width === 0 && b.height === 0) continue;
      if (b.width >= 4 || b.height >= 4) return true;
    }
    return false;
  }

  /** At least one visible, non-transparent border edge of 1px or more. */
  function hasVisibleBorder(el) {
    var st = styleOf(el);
    if (!st) return false;
    var sides = [
      ["borderTopWidth", "borderTopStyle", "borderTopColor"],
      ["borderRightWidth", "borderRightStyle", "borderRightColor"],
      ["borderBottomWidth", "borderBottomStyle", "borderBottomColor"],
      ["borderLeftWidth", "borderLeftStyle", "borderLeftColor"]
    ];
    for (var i = 0; i < sides.length; i++) {
      var w = parseFloat(st[sides[i][0]] || "0");
      if (!(w >= 1)) continue;
      if (st[sides[i][1]] === "none" || st[sides[i][1]] === "hidden") continue;
      if (!isTransparentColor(st[sides[i][2]])) return true;
    }
    return false;
  }

  /** A fill that differs from the cell's parent, so the cell is painted. */
  function hasDistinctFill(el) {
    var fill = fillOf(el);
    if (!fill) return false;
    var parent = el.parentElement;
    var parentFill = parent ? fillOf(parent) : null;
    if (!parentFill) return true;
    var a = rgbOf(fill);
    var b = rgbOf(parentFill);
    if (!a || !b) return true;
    return distance(a, b) > 12;
  }

  /**
   * Does this element carry real seat content?
   *
   * One of: a 1 to 2 digit number, an occupied marker, a visible border, or a
   * fill that differs from its surroundings. Everything else is a spacer.
   */
  function hasSeatSignal(el) {
    if (seatNumberText(el) !== null) return true;
    if (hasOccupiedMark(el)) return true;
    if (hasVisibleBorder(el)) return true;
    if (hasDistinctFill(el)) return true;
    return false;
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
        // A bare number is not proof of a seat: "SC 3 CHRISTIE, 08:10 AM"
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
      // The decisive filter: a spacer cell has no number, no mark, no border
      // and no fill of its own. It is floor, so it must not become a seat.
      if (!hasSeatSignal(el)) continue;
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
    return hasOccupiedMark(el);
  }

  /**
   * Is the seat tile disabled *by the page*?
   *
   * Only explicit, semantic signals count. A tile the page has styled as
   * unavailable without telling anyone is caught by `hasFaintDisabledStyle`
   * below, which needs a measured grey-out, never a guess.
   */
  function isDisabled(el) {
    if (el.disabled === true) return true;
    if (attr(el, "aria-disabled") === "true") return true;
    if (attr(el, "disabled") !== null && attr(el, "disabled") !== "false") return true;
    if (attr(el, "data-available") === "false") return true;
    if (attr(el, "data-status") && BOOKED_HINT.test(attr(el, "data-status"))) return true;
    if (!isInteractive(el)) return true;
    return false;
  }

  /** `pointer-events: none` plus no tab stop means the page refuses input. */
  function isInteractive(el) {
    if (el.tagName === "BUTTON" || el.tagName === "A" || el.tagName === "INPUT") {
      return el.disabled !== true;
    }
    var st = styleOf(el);
    if (st && st.pointerEvents === "none") return false;
    if (attr(el, "role") === "button") return true;
    if (attr(el, "tabindex") === "-1") return false;
    // A div or span seat that is clickable has a tabindex or a click handler we
    // cannot see; absent any refusal signal, treat it as interactive.
    return true;
  }

  /** Is this tile available, going by its own painted number and light fill? */
  function isLightFill(el) {
    var rgb = rgbOf(fillOf(el));
    if (!rgb) return false;
    var lum = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
    return lum >= 170;
  }

  /** A fill the page only uses for "not for you": grey, low chroma, no number. */
  function hasFaintDisabledStyle(el) {
    var st = styleOf(el);
    if (!st) return false;
    var opacity = parseFloat(st.opacity || "1");
    if (opacity < 0.6) return true;
    var rgb = rgbOf(st.color);
    if (rgb) {
      var lum = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
      // Very light grey text on a light tile is unreadable, so the page is
      // telling us the seat is not on offer.
      if (lum > 150 && isLightFill(el)) return true;
    }
    return false;
  }

  /**
   * Status for one seat.
   *
   * The order is the whole point, because live District is light mode and its
   * available seats are *bordered boxes with a number*, not coloured blocks.
   *
   *   1. an explicit unavailable signal (disabled, aria, disabled styles);
   *   2. an explicit selected signal (aria-pressed, selected class);
   *   3. an occupied marker with no seat number;
   *   4. a solid, saturated fill with light text: that is the page's own
   *      "selected" state, whatever hue it uses;
   *   5. a 1 to 2 digit number on a light, bordered tile: available;
   *   6. otherwise fall back to the measured fill model, then available.
   *
   * Step 4 before step 5 matters: a selected tile also has a number and also
   * has a border, so colour has to win first.
   */
  function statusFor(el, model) {
    var d = descriptors(el);
    var number = seatNumberText(el);

    // 1. Unavailable
    if (isDisabled(el)) return "booked";
    if (BOOKED_HINT.test(d)) return "booked";
    if (!number && hasOccupiedMark(el)) return "booked";
    if (!number && hasFaintDisabledStyle(el)) return "booked";

    // 2. Selected by explicit state
    if (attr(el, "aria-pressed") === "true") return "selected";
    if (SELECTED_HINT.test(clsOf(el))) return "selected";
    if (SELECTED_HINT.test(attr(el, "data-state") || "")) return "selected";

    var fill = fillOf(el);
    var rgb = rgbOf(fill);

    // 4. Selected by solid colour
    if (rgb) {
      var sat = Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2]);
      var lum = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
      var textRgb = rgbOf(styleOf(el) ? styleOf(el).color : null);
      var lightText = textRgb
        ? textRgb[0] * 0.299 + textRgb[1] * 0.587 + textRgb[2] * 0.114 > 190
        : false;
      // Saturated and mid-to-dark, with light text: the page's active state.
      if (sat > 45 && lum < 165 && lightText) return "selected";
      // The same test against the measured model, for pages whose state colour
      // is muted rather than saturated.
      if (model && model.availableRgb && model.bookedRgb && number) {
        var toAvail = distance(rgb, model.availableRgb);
        var toBooked = distance(rgb, model.bookedRgb);
        if (toAvail > 90 && toBooked > 90) return "selected";
      }
    }

    // 5. A number on a light tile is an on-sale seat.
    if (number && isLightFill(el)) return "available";
    if (number && hasVisibleBorder(el)) return "available";

    // 6. Measured fallback.
    if (rgb && model && model.availableRgb) {
      var toA = distance(rgb, model.availableRgb);
      var toB = model.bookedRgb ? distance(rgb, model.bookedRgb) : Infinity;
      if (toB <= 40 && toA > 70) return "booked";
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

  /**
   * Read the printed row label that sits to the left of a row's vertical
   * centre.
   *
   * District prints `Z`, `J`, `I`, ... `AA` in a gutter column, not inside the
   * seat tiles, so the seat ids are the only other source. Reading the gutter
   * first is what keeps `AA` from collapsing to a generated letter and keeps
   * `I` from being skipped by a naive A-to-Z fallback.
   *
   * `items` are the row's seat measurements; `scroller` makes the read safe
   * when the grid is scrolled.
   */
  function labelFromGutter(items, scroller, seatEls) {
    if (!items.length) return null;

    // The row's vertical centre and its left-most seat edge.
    var y = 0;
    var left = Infinity;
    for (var i = 0; i < items.length; i++) {
      y += items[i].top + (items[i].h || 20) / 2;
      if (items[i].left < left) left = items[i].left;
    }
    y = y / items.length;
    // A label element must be wide enough to hold "AA" and close enough to the
    // row to belong to it.
    var rowHeight = Math.max(16, items[0].h || 20);

    // Candidate labels: the row container's own children, plus the seat
    // parent's children, plus any element in the grid wrapper with 1 to 2
    // letters and no digits.
    var roots = [];
    var container = rowContainerOf(seatEls[0]);
    if (container && container.parentElement) roots.push(container.parentElement);
    if (container) roots.push(container);
    var grid = seatEls[0].closest
      ? seatEls[0].closest("[class*='seat' i]")
      : null;
    if (grid && grid !== container) roots.push(grid);

    var best = null;
    var bestScore = Infinity;
    for (var r = 0; r < roots.length; r++) {
      var nodes = toArray(roots[r].querySelectorAll("*"));
      for (var n = 0; n < nodes.length; n++) {
        var el = nodes[n];
        if (el.children && el.children.length > 2) continue;
        var t = textOfEl(el).replace(/\s+/g, "");
        if (!/^[A-Za-z]{1,3}$/.test(t)) continue;
        if (/^[Ss][Cc]$|^[Oo][Kk]$|^[Xx]$/.test(t)) continue;
        var b = contentBox(el, scroller);
        if (b.width === 0 && b.height === 0) continue;
        // Left of the first seat, vertically centred on the row.
        if (b.left + b.width > left + 2) continue;
        if (Math.abs(b.top + b.height / 2 - y) > rowHeight * 0.9) continue;
        var score = Math.abs(b.top + b.height / 2 - y) + (left - b.left) * 0.02;
        if (score < bestScore) {
          bestScore = score;
          best = t.toUpperCase();
        }
      }
      if (best) break;
    }
    return best;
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
    var hasLayout = items.some(function (i) {
      return i.h > 1;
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
          rows.push(current);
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
    // A room whose seats are laid out on a *fixed pitch grid* (District: every
    // cell, seat or spacer, is one pitch wide) gives the cleanest reconstruction:
    // the cell index is the column, so an empty wing or an aisle is simply a
    // column with no seat. It is only trusted when every seat left edge lands
    // on that grid, so a page with irregular spacing falls through to the
    // measured-pitch path below.
    var gridStep = detectGridStep(rows);
    if (gridStep) {
      return assignColumnsFromGrid(rows, gridStep);
    }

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

    // The origin is the left edge of the widest row's first seat: the row that
    // reaches furthest left sets column 0, so an empty left wing shows up as
    // missing indices rather than as a shifted grid. Rows shorter on the left
    // then start at the column they really occupy.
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
   * The pitch grid of a fixed-layout seat map, or 0 if there is not one.
   *
   * Spacer cells are removed *before* this runs, so the remaining seats show
   * only the gaps between blocks. The real pitch is the smallest gap, and the
   * test is that every left edge is a whole number of pitches from the origin.
   */
  function detectGridStep(rows) {
    var lefts = [];
    var diffs = [];
    for (var i = 0; i < rows.length; i++) {
      var items = rows[i].items;
      for (var j = 0; j < items.length; j++) {
        lefts.push(items[j].left);
        if (j > 0) {
          var d = items[j].left - items[j - 1].left;
          if (d > 2) diffs.push(d);
        }
      }
    }
    if (lefts.length < 4 || diffs.length < 2) return 0;
    var step = median(diffs);
    if (!step || step < 6) return 0;

    var snap = 0;
    var checked = 0;
    for (var k = 0; k < lefts.length && checked < 60; k++) {
      var idx = lefts[k] / step;
      if (Math.abs(idx - Math.round(idx)) < 0.08) snap++;
      checked++;
    }
    return snap / checked >= 0.9 ? step : 0;
  }

  /**
   * Columns straight from the fixed grid. The origin is snapped to the pitch
   * grid too, so a 1px sub-pixel offset between rows cannot shift a block.
   */
  function assignColumnsFromGrid(rows, step) {
    var minLeft = Infinity;
    for (var i = 0; i < rows.length; i++) {
      for (var j = 0; j < rows[i].items.length; j++) {
        if (rows[i].items[j].left < minLeft) minLeft = rows[i].items[j].left;
      }
    }
    var origin = Math.round(minLeft / step) * step;
    for (var r = 0; r < rows.length; r++) {
      for (var s = 0; s < rows[r].items.length; s++) {
        var it = rows[r].items[s];
        it.colIndex = Math.max(0, Math.round((it.left - origin) / step));
      }
    }
    return { pitch: step, origin: origin, grid: true };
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

  /**
   * Normalise a screen label to just its room token.
   *
   * District prints `SC 3 CHRISTIE 4K` in one place and truncates it to
   * `SC 3 CHRISTI...` in the showtime pill. Both are the same room, and the
   * cache key has to agree, so the label kept for keying is the `SC n` token.
   */
  function screenToken(text) {
    if (!text) return "";
    var m = String(text).match(/\b(SC|AUDI|AUDI\s*AUD|SCREEN)\s*[-:#]?\s*(\d{1,2})\b/i);
    if (m) return (m[1].toUpperCase() === "AUDI" ? "AUDI" : m[1].toUpperCase()) + " " + m[2];
    return String(text).replace(/\s+/g, " ").trim();
  }

  /**
   * The theatre name, taken from District's header subtitle.
   *
   *   "17 Dec, 11:10 AM at Capital Cinemas Trendset Mall, Vijayawada"
   *      gives  "Capital Cinemas Trendset Mall, Vijayawada"
   *
   * Falling back to the hostname is what produced `district.in` as a theatre
   * name, which then collided every venue into one cache entry.
   */
  function theatreFromText(text) {
    if (!text) return "";
    var t = String(text).replace(/\s+/g, " ").trim();
    var m = t.match(/\bat\s+(.+?)(?:\s*[|\u00b7]|$)/i);
    var name = m ? m[1].trim() : "";
    // A date-time prefix with no "at" still leaves a usable tail after the
    // last comma-separated time; but without "at" we cannot tell the venue
    // apart from the film, so require it.
    name = name.replace(/[,\s]+$/, "");
    if (!name || name.length < 3) return "";
    if (/^(the\s+)?(cinema|theatre|theater|venue)$/i.test(name)) return "";
    return name;
  }

  /** Text of the showtime pill the user has actually selected. */
  function activePillText(root) {
    var selectors = [
      "[aria-selected='true']",
      "[aria-current='true']",
      "[data-active='true']",
      "[data-selected='true']",
      "[class*='active' i]",
      "[class*='selected' i]"
    ];
    var best = "";
    for (var i = 0; i < selectors.length; i++) {
      var els = toArray(root.querySelectorAll(selectors[i]));
      for (var j = 0; j < els.length; j++) {
        var el = els[j];
        // Only pills: small text, few children.
        if (el.children && el.children.length > 4) continue;
        var t = textOfEl(el).replace(/\s+/g, " ");
        if (!t || t.length > 80) continue;
        if (/\bSC\s*\d|\bAUDI/i.test(t)) return t;
        if (!best && /\d{1,2}:\d{2}/.test(t)) best = t;
      }
    }
    return best;
  }

  /** First text in the page that names a screen and a time together. */
  function screenFromHeader() {
    var m = (document.body ? textOfEl(document.body) : "").match(
      /\b(SC|AUDI|SCREEN)\s*[-:#]?\s*(\d{1,2})(?:\s+[A-Z][A-Z0-9]{2,}[A-Z0-9]*)?/i
    );
    if (!m) return "";
    return (m[1].toUpperCase() === "AUDI" ? "AUDI" : m[1].toUpperCase()) + " " + m[2];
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

    // District prints one subtitle line: "17 Dec, 11:10 AM at <venue>".
    var subtitle = "";
    var candidates = toArray(
      document.querySelectorAll(
        "h1 + *, h2 + *, [class*='sub' i], [class*='detail' i], [class*='info' i], [class*='venue' i], [class*='theatre' i], p, span, div"
      )
    );
    for (var i = 0; i < candidates.length && i < 4000; i++) {
      var el = candidates[i];
      if (el.children && el.children.length > 3) continue;
      var t = textOfEl(el).replace(/\s+/g, " ");
      if (!t || t.length > 140) continue;
      if (!/\bat\s+[A-Z]/i.test(t)) continue;
      if (!/\d{1,2}:\d{2}|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(t)) continue;
      subtitle = t;
      break;
    }

    var theatre =
      theatreFromText(subtitle) ||
      firstText([
        "[data-testid='theatre-name']",
        "[class*='theatreName']",
        "[class*='theatre-name']",
        "[class*='cinemaName']",
        "[class*='venueName']"
      ]);

    var dateTime = "";
    if (subtitle) {
      var dt = subtitle.split(/\bat\s+/i)[0];
      dateTime = dt.replace(/[,\s]+$/, "");
    }
    if (!dateTime) {
      dateTime = firstText([
        "[data-testid='show-time']",
        "[class*='showTime']",
        "[class*='show-time']",
        "[class*='dateTime']"
      ]);
    }

    var pill = activePillText(document) || screenFromHeader();
    var screen = screenToken(pill);

    var parts = [];
    if (subtitle) parts.push(subtitle);
    else {
      if (dateTime) parts.push(dateTime);
      if (theatre) parts.push("at " + theatre);
    }
    if (!parts.length) parts.push(location.hostname.replace(/^www\./, ""));

    return {
      movieTitle: title || "Seat map",
      theatreInfo: parts.join(" "),
      theatre: theatre || "",
      screen: screen || "",
      screenRaw: pill || ""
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
      // Printed gutter label first (Z, J, I, ... AA), then the label the seat
      // ids imply, then the row container's own attribute. A generated letter
      // is the last resort, because it silently renames a row.
      var label =
        (hasLayout ? labelFromGutter(r.items, scroller, r.seats) : null) ||
        labelFromSeats(r.seats) ||
        rowLabelFor(r.container) ||
        String.fromCharCode(65 + (idx % 26));
      var tier = rowTier(r.container, r.seats);
      var seatsOut = [];

      r.items.forEach(function (item, seatIdx) {
        var el = item.el;
        // The printed number is the seat's identity. Only a tile with no
        // readable number falls back to its position in the row.
        var printed = seatNumberText(el);
        var parsed = parseSeatNumber(el);
        var number =
          printed ||
          (parsed && parsed.number ? String(parsed.number) : String(seatIdx + 1));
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
        screenText: info.screenRaw,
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
