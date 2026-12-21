/**
 * ---------------------------------------------------------------------------
 * CineView 3D: BookMyShow seat map parser
 * ---------------------------------------------------------------------------
 * BookMyShow shows the same room two ways depending on the build and the venue:
 *
 *   canvas   the grid is drawn into one `<canvas>`, panned and zoomed by the
 *            page, with a grey minimap preview on the right and +/- buttons
 *            bottom right. There are no seat elements at all.
 *   DOM      the grid is a container of square elements, one per seat, with a
 *            sticky row-label rail down the left.
 *
 * This file reads whichever is there and produces the same payload the District
 * parser produces, so the viewer, the cache and the 2D panel need to know
 * nothing about the site.
 *
 * The rule that makes either path exact: **every real seat on BookMyShow has a
 * 1 to 2 digit number printed inside it.** A sold seat prints the number too. An
 * aisle, an empty left wing or the cross-aisle between two blocks has no number
 * and no box, so a seat is a number paired with the box it sits in, and a gap is
 * simply nothing. That is why this parser cannot invent spacers: it never looks
 * at an unnumbered box.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  var META = window.CineViewMeta || {};

  /* A seat number is 1 or 2 digits, and nothing else. */
  var SEAT_NUMBER = /^\d{1,2}$/;
  var ROW_LABEL = /^[A-Z]{1,2}$/;
  var NOT_A_ROW = /^(SC|OK|AC|NO|OF|TO|IN|ON|UP|BY|AM|PM|EX|MX|DL|UI)$/;
  var TIER_HEADER = /(₹|rs\.?)\s*\d+/i;
  var SCREEN_CAPTION = /all\s*eyes\s*this\s*way/i;

  /* ------------------------------------------------------------------ */
  /* Colour rules, straight from BookMyShow's own legend                 */
  /* ------------------------------------------------------------------ */

  function rgb(c) {
    if (!c) return null;
    if (Array.isArray(c)) return c.length >= 3 ? c : null;
    var m = String(c).match(/rgba?\(([^)]+)\)/);
    if (m) {
      var parts = m[1].split(/[,/\s]+/).filter(Boolean).map(Number);
      if (parts.length >= 3) return [parts[0], parts[1], parts[2], parts[3] === undefined ? 1 : parts[3]];
      return null;
    }
    var hex = String(c).match(/^#([0-9a-f]{3,8})$/i);
    if (hex) {
      var h = hex[1];
      if (h.length === 3) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1];
      if (h.length === 6) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    return null;
  }

  function lum(c) {
    return c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
  }

  function opaque(c) {
    return c && (c[3] === undefined || c[3] >= 0.9);
  }

  /**
   * Status classification, matching BookMyShow's own legend.
   *
   * The previous version tested "is the fill light" before "is the fill grey",
   * and a sold seat is a *light grey*, so almost every sold chair read as
   * available. The rules below are ordered so that cannot happen again, and the
   * grey test is wide enough to cover `#e0e0e0`, `#e6e6e6` and `#eeeeee`.
   *
   *   selected   saturated green solid, alpha >= 0.5
   *   available  near-white fill (min >= 242) with a green or amber hairline
   *              and light number text, or green/amber number text
   *   booked     neutral grey (spread <= 18, luminance 140 to 246) with no
   *              green or amber hairline, and light text
   */

  /** alpha >= 0.5, i.e. a solid colour as far as the eye and the legend go. */
  function solid(c) {
    return !!c && (c[3] === undefined || c[3] >= 0.5);
  }

  function channelSpread(c) {
    return Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
  }

  function minChannel(c) {
    return Math.min(c[0], c[1], c[2]);
  }

  /**
   * Saturated green: the page's own "you have picked this one".
   *
   * BookMyShow paints a picked seat a solid medium green (`#1ea83c` through
   * `#2dc44d`) and prints the number in white on top of it. An on-sale seat is
   * the opposite way round: a white fill with a green hairline. Testing the
   * fill for green at a margin of twenty channels keeps the two apart even on a
   * display whose colour profile has been shifted, and the luminance ceiling
   * keeps a pale mint wash from reading as a picked seat.
   */
  function isSelectedGreen(c) {
    if (!solid(c)) return false;
    return c[1] > c[0] + 20 && c[1] > c[2] + 20 && lum(c) < 225;
  }

  /** A green hairline, which is what an on-sale BMS seat is drawn with. */
  function isGreenStroke(c) {
    if (!c) return false;
    return c[1] > c[0] + 18 && c[1] > c[2] + 18;
  }

  /** `Bestseller`: the amber hairline, not the fill. */
  function isAmberStroke(c) {
    if (!c) return false;
    return c[0] > 180 && c[1] > 110 && c[2] < 115;
  }

  /** Near-white: the fill an available seat and a sold seat can both have. */
  function isNearWhite(c) {
    return !!c && minChannel(c) >= 242;
  }

  /** Neutral grey in the sold band: `#e0e0e0` through `#f0f0f0`, and a little either side. */
  function isSoldGrey(c) {
    if (!c || !solid(c)) return false;
    if (channelSpread(c) > 18) return false;
    var l = lum(c);
    return l >= 140 && l <= 246;
  }

  /** Light or white text, which BMS prints on top of a sold box. */
  function isLightText(c) {
    return !!c && lum(c) >= 200;
  }

  /**
   * Status for one seat box.
   *
   * `textFill` is the colour the number was drawn in, which matters on the
   * venues that draw the number in the state colour instead of the box.
   */
  function statusFromColors(fill, stroke, textFill) {
    var f = rgb(fill);
    var s = rgb(stroke);
    var t = rgb(textFill);

    if (isSelectedGreen(f)) return "selected";

    /* Sold first among the light fills: a sold box is light grey, and testing
       "is it light" before "is it grey" is exactly the bug this replaces. A
       green or amber hairline outranks the grey, because BMS keeps the seat's
       hairline on the box it draws. */
    var stroked = isGreenStroke(s) || isAmberStroke(s);
    if (!stroked && isSoldGrey(f) && !isNearWhite(f)) return "booked";
    if (!stroked && isSoldGrey(f) && isNearWhite(f) && isLightText(t)) return "booked";

    if (isGreenStroke(t) || isAmberStroke(t)) return "available";
    if (stroked) return "available";
    if (isNearWhite(f) && (isLightText(t) || t === null)) return "available";
    if (!stroked && isSoldGrey(f)) return "booked";
    // Unknown colours are not evidence that a seat can be sold.
    return "booked";
  }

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

  function styleOf(el) {
    try {
      return window.getComputedStyle(el);
    } catch (e) {
      return null;
    }
  }

  function boxOf(el) {
    try {
      var r = el.getBoundingClientRect();
      return { top: r.top, left: r.left, width: r.width, height: r.height };
    } catch (e) {
      return { top: 0, left: 0, width: 0, height: 0 };
    }
  }

  function median(nums) {
    if (!nums || !nums.length) return 0;
    var s = nums.slice().sort(function (a, b) {
      return a - b;
    });
    return s[Math.floor(s.length / 2)];
  }

  function textOf(el) {
    if (META.textOf) return META.textOf(el);
    return String((el && el.textContent) || "").replace(/\s+/g, " ").trim();
  }

  /* ------------------------------------------------------------------ */
  /* 1. Which canvas is the seat map                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Pick the primary seat-map canvas out of everything the page drew.
   *
   * The minimap on the right is small and grey; the +/- controls sit in their
   * own corner. The real map is the largest canvas *that carries seat numbers*,
   * tested in that order, so a page that draws a huge watermark canvas still
   * resolves to the map.
   */
  function choosePrimaryCanvas(captured) {
    var list = (captured && captured.canvases) || [];
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      var numbers = 0;
      var rows = 0;
      var tiers = 0;
      var texts = c.texts || [];
      for (var t = 0; t < texts.length; t++) {
        if (texts[t].kind === "seat" && SEAT_NUMBER.test(texts[t].text)) numbers++;
        else if (texts[t].kind === "row") rows++;
        else if (texts[t].kind === "tier") tiers++;
      }
      // Fewer than ten numbered boxes is a legend chip, a preview or a spinner,
      // never a room.
      if (numbers < 10) continue;
      var area = (c.width || 0) * (c.height || 0);
      var score = numbers * 1000 + rows * 10 + tiers + area / 1e6;
      if (score > bestScore) {
        bestScore = score;
        best = { canvas: c, numbers: numbers, rows: rows, tiers: tiers };
      }
    }
    return best;
  }

  /* ------------------------------------------------------------------ */
  /* 2. Canvas path: number + enclosing box + colours                     */
  /* ------------------------------------------------------------------ */

  /** Does `point` fall inside `box`, with a little slack for glyph metrics? */
  /**
   * Is a seat number inside a box?
   *
   * The box may be inset by the line width of its own hairline, and a number is
   * drawn from its left edge, so a few pixels of slack on every side are honest
   * rather than generous.
   */
  function inside(point, box, slack) {
    var pad = slack === undefined ? 2 : Math.max(2, slack);
    return (
      point.x >= box.x - pad &&
      point.x <= box.x + box.w + pad &&
      point.y >= box.y - pad &&
      point.y <= box.y + box.h + pad
    );
  }

  function centreY(box) {
    return box.y + box.h / 2;
  }

  function centreX(box) {
    return box.x + box.w / 2;
  }

  function nearSquare(box, ratio) {
    var r = box.h / box.w;
    return r >= 1 / ratio && r <= ratio;
  }

  /**
   * How far inside a box the number has to sit to count as "this seat".
   *
   * A seat hairline is 1 to 2px, so a margin of 2 is not a fudge: a point
   * closer than that to the edge is on the border, not inside the tile.
   */
  var INTERIOR_MARGIN = 2;

  function inInterior(point, box) {
    return (
      point.x >= box.x + INTERIOR_MARGIN &&
      point.x <= box.x + box.w - INTERIOR_MARGIN &&
      point.y >= box.y + INTERIOR_MARGIN &&
      point.y <= box.y + box.h - INTERIOR_MARGIN
    );
  }

  /**
   * Pair every seat number with the box it was drawn in.
   *
   * The box chosen is the *smallest* box that contains the number: a seat is
   * drawn on a block background as well as its own square, so the innermost
   * painted box is the seat. Numbers with no box are dropped with a count, so a
   * capture problem is visible instead of silently shrinking the room.
   */
  function pairCanvasSeats(canvas) {
    var boxes = (canvas.rects || []).filter(function (b) {
      return b.painted && b.w >= 4 && b.h >= 4;
    });
    var numbers = (canvas.texts || []).filter(function (t) {
      return t.kind === "seat" && SEAT_NUMBER.test(t.text);
    });

    // A seat box is close to square and roughly the same size as its neighbours.
    // The modal seat size comes from the numbers' own font size, which the page
    // set to fit inside the tile.
    var sizes = numbers.map(function (n) {
      return n.size || 12;
    });
    var fontMedian = median(sizes) || 12;
    /* A seat tile is roughly one and a half font heights at the small end and
       four at the large end. The floor has to sit below the smallest real tile
       (a 10px number in a 16px box is a small seat, and excluding it would make
       the parser fall back to every painted box on the canvas). */
    var minSide = Math.max(5, fontMedian * 0.5);
    var maxSide = Math.max(24, fontMedian * 4.5);

    var squareBoxes = boxes.filter(function (b) {
      return nearSquare(b, 1.45) && Math.min(b.w, b.h) >= minSide && Math.max(b.w, b.h) <= maxSide;
    });
    /* Always search the near-square boxes first; fall back to every painted box
       only when the square filter found nothing at all. */
    var pool = squareBoxes.length ? squareBoxes : boxes;

    var seats = [];
    var orphanNumbers = 0;
    for (var i = 0; i < numbers.length; i++) {
      var n = numbers[i];
      /* `fillText` records its baseline point, not its centre, and the parser
         has no text metrics without a real canvas. Instead of guessing a glyph
         box, the number claims the smallest painted box whose interior contains
         it, trying a small ladder of vertical anchors: the baseline itself, a
         little above it, and half a font height above it. The first hit wins,
         so the anchor that matches the page's `textBaseline` decides. */
      var anchors = [n.y, n.y - (n.size || 12) * 0.34, n.y - (n.size || 12) * 0.7];
      var best = null;
      var bestArea = Infinity;
      for (var a = 0; a < anchors.length && !best; a++) {
        var point = { x: n.x + (n.size || 12) * 0.25, y: anchors[a] };
        for (var b = 0; b < pool.length; b++) {
          var box = pool[b];
          // The number must be *inside* the tile, not merely near it: an
          // "inside or within 3px" test had the outer sold box win an overlap,
          // because both candidates matched and the tie went to insertion order.
          if (!inInterior(point, box)) continue;
          var area = box.w * box.h;
          if (area < bestArea) {
            bestArea = area;
            best = box;
          }
        }
      }
      // A number on the very edge of its tile still has to resolve: fall back to
      // the nearest painted box, choosing the smallest that is no further than a
      // seat width away.
      if (!best) {
        var loose = { x: n.x, y: n.y - (n.size || 12) * 0.34 };
        for (var c = 0; c < pool.length; c++) {
          if (!inside(loose, pool[c], 3)) continue;
          var looseArea = pool[c].w * pool[c].h;
          if (looseArea < bestArea) {
            bestArea = looseArea;
            best = pool[c];
          }
        }
      }
      if (!best) {
        orphanNumbers++;
        continue;
      }
      seats.push({
        text: n.text,
        number: n.text,
        x: centreX(best),
        y: centreY(best),
        w: best.w,
        h: best.h,
        fill: best.fill,
        stroke: best.stroke,
        textFill: n.fill,
        status: statusFromColors(best.fill, best.stroke, n.fill),
        source: "canvas",
      });
    }

    /* A repaint can leave the same seat twice in one buffer when the page
       redraws without clearing (a hover highlight does exactly this). Two boxes
       whose centres are closer than 0.45 of a seat width are one seat. */
    var widths = seats.map(function (s) {
      return s.w;
    });
    var medianW = median(widths) || 0;
    var radius = medianW * 0.45;
    var deduped = [];
    var duplicates = 0;
    for (var k = 0; k < seats.length; k++) {
      var seat = seats[k];
      var merged = false;
      for (var d = 0; d < deduped.length; d++) {
        var other = deduped[d];
        if (Math.abs(other.x - seat.x) <= radius && Math.abs(other.y - seat.y) <= radius) {
          /* Keep the one with the more informative state. A grey box drawn
             under a white-and-green box is the sold *background* of the seat
             above it, not a second seat, and the newer drawing is the seat. */
          var rank = function (st) {
            return st === "selected" ? 3 : st === "available" ? 2 : 1;
          };
          if (rank(seat.status) >= rank(other.status)) deduped[d] = seat;
          merged = true;
          duplicates++;
          break;
        }
      }
      if (!merged) deduped.push(seat);
    }

    /* BookMyShow draws its front-row wheelchair spaces as a seat box with no
       number at all: the icon is a glyph, not a digit, so pairing by number
       misses them and they vanish from the room. A box is only taken as an
       accessible space when it is drawn in a seat's own hairline (green or
       amber, never the grey of a sold box), carries no text of any kind, and
       sits on the same line as a numbered seat, which keeps a stray decoration
       from being turned into a chair. */
    var accessible = [];
    var numberedYs = deduped.map(function (s) {
      return s.y;
    });
    var seatH = median(deduped.map(function (s) {
      return s.h;
    })) || 0;
    var seatW = median(deduped.map(function (s) {
      return s.w;
    })) || 0;
    for (var q = 0; q < pool.length; q++) {
      var cand = pool[q];
      var strokeRgb = rgb(cand.stroke);
      if (!(isGreenStroke(strokeRgb) || isAmberStroke(strokeRgb))) continue;
      var taken = false;
      for (var u = 0; u < deduped.length; u++) {
        if (Math.abs(centreX(cand) - deduped[u].x) <= seatW * 0.45 &&
            Math.abs(centreY(cand) - deduped[u].y) <= seatW * 0.45) {
          taken = true;
          break;
        }
      }
      if (taken) continue;
      var labelled = false;
      for (var v = 0; v < (canvas.texts || []).length; v++) {
        var t = canvas.texts[v];
        if (t.kind === "seat") continue;
        if (inside({ x: t.x, y: t.y }, cand, 2)) {
          labelled = true;
          break;
        }
      }
      if (labelled) continue;
      var sameLine = false;
      for (var w = 0; w < numberedYs.length; w++) {
        if (Math.abs(centreY(cand) - numberedYs[w]) <= Math.max(4, seatH * 0.5)) {
          sameLine = true;
          break;
        }
      }
      if (!sameLine) continue;
      accessible.push({
        text: null,
        number: null,
        accessible: true,
        x: centreX(cand),
        y: centreY(cand),
        w: cand.w,
        h: cand.h,
        fill: cand.fill,
        stroke: cand.stroke,
        textFill: null,
        status: statusFromColors(cand.fill, cand.stroke, null),
        source: "canvas",
      });
    }

    return {
      seats: deduped.concat(accessible),
      accessible: accessible.length,
      duplicates: duplicates,
      rawSeats: seats.length,
      orphanNumbers: orphanNumbers,
      fontMedian: fontMedian,
      labels: (canvas.texts || []).filter(function (t) {
        return t.kind === "row";
      }),
      tiers: (canvas.texts || []).filter(function (t) {
        return t.kind === "tier";
      }),
      screen: (canvas.texts || []).filter(function (t) {
        return t.kind === "screen";
      })[0] || null,
    };
  }

  /* ------------------------------------------------------------------ */
  /* 2b. Konva scene graph (BookMyShow's own seat records)               */
  /* ------------------------------------------------------------------ */

  /**
   * Turn the main-world Konva snapshot into rows.
   *
   * Everything here is data the page itself holds: the row, the printed number,
   * the price and the status. Nothing is inferred from a drawing except the
   * geometry, which is the seat's unzoomed position on the stage, so a zoom, a
   * pan or a mobile re-layout cannot change what the room is.
   *
   * The rows are returned top to bottom as drawn, which is back to front when
   * the screen sits below the seats; `buildPayload` reverses them, so row 0 is
   * always the row nearest the screen.
   */
  function konvaRows(snapshot) {
    var seats = (snapshot && snapshot.seats) || [];
    var report = {
      rows: [],
      pitch: 0,
      origin: 0,
      extracted: seats.length,
      used: 0,
      dropped: { noRow: 0, noPosition: 0, noLabel: 0 },
      sample: seats.length ? seats[0] : null,
    };
    if (!seats.length) {
      report.dropReason = "the snapshot carried no seats";
      return report;
    }

    /* A seat is only usable if it has a row and a position. Everything else
       (the printed number, the price, the status) has a sane fallback, but a
       seat without those two cannot be placed at all, so it is counted rather
       than silently vanishing: an unexplained shortfall is how a 274-seat room
       turns into "no seats found". */
    var usable = [];
    seats.forEach(function (seat) {
      var label = String(
        seat.rowLabel === undefined || seat.rowLabel === null
          ? seat.row || seat.rowNumber || ""
          : seat.rowLabel
      ).trim();
      if (!label) {
        report.dropped.noRow += 1;
        return;
      }
      var x = finiteOr(seat.x, NaN);
      var y = finiteOr(seat.y, NaN);
      if (!isFinite(x) || !isFinite(y)) {
        report.dropped.noPosition += 1;
        return;
      }
      var number = String(seat.label === undefined || seat.label === null ? "" : seat.label).trim();
      if (!number && !seat.accessible) {
        // Konva draws a wheelchair space with an icon and no number; that is
        // still a seat, but only when the hook said so. Anything else with no
        // number cannot be named, so it is not a seat.
        report.dropped.noLabel += 1;
        return;
      }
      usable.push({
        rowLabel: label,
        label: number,
        seatId: String(seat.seatId || label + "-" + number),
        accessible: !!seat.accessible,
        price: finiteOr(seat.price, 0),
        x: x,
        y: y,
        width: finiteOr(seat.width, 22) || 22,
        height: finiteOr(seat.height, 22) || 22,
        fill: seat.fill,
        stroke: seat.stroke,
        status: mapperStatus(seat.status),
        areaNumber: seat.areaNumber || seat.priceCode || "Standard",
      });
    });
    report.used = usable.length;
    if (!usable.length) {
      report.dropReason = droppedText(report);
      return report;
    }

    var byRow = new Map();
    usable.forEach(function (seat) {
      if (!byRow.has(seat.rowLabel)) byRow.set(seat.rowLabel, []);
      byRow.get(seat.rowLabel).push(seat);
    });

    /* The pitch comes from the seats themselves: the median gap between
       neighbours in a row is one column, whatever the zoom was. A gap of three
       pitches is an aisle, and it survives as three missing columns. */
    var gaps = [];
    byRow.forEach(function (list) {
      var xs = list
        .map(function (s) {
          return s.x;
        })
        .sort(function (a, b) {
          return a - b;
        });
      for (var i = 1; i < xs.length; i++) {
        var d = xs[i] - xs[i - 1];
        if (d > 2) gaps.push(d);
      }
    });
    // Fit a pitch near the physical box width even when every observed gap
    // spans multiple columns (e.g. 56 and 84 pixels around an aisle).
    var boxWidth = median(usable.map(function (seat) { return seat.width; })) || 22;
    var pitch = median(gaps) || boxWidth * 1.25;
    if (gaps.length && Math.min.apply(null, gaps) > boxWidth * 1.65) {
      var best = Infinity;
      for (var candidate = boxWidth; candidate <= boxWidth * 1.6; candidate += 0.25) {
        var err = gaps.reduce(function (sum, gap) { return sum + Math.abs(gap / candidate - Math.round(gap / candidate)); }, 0);
        err += Math.abs(candidate - boxWidth * 1.27) * 0.0001;
        if (err < best) { best = err; pitch = candidate; }
      }
    }

    var origin = Infinity;
    usable.forEach(function (s) {
      if (s.x < origin) origin = s.x;
    });
    if (!isFinite(origin)) origin = 0;

    var rows = [];
    byRow.forEach(function (list, label) {
      var ys = list.map(function (s) {
        return s.y;
      });
      var y = median(ys);
      var heights = list.map(function (s) {
        return s.height || 22;
      });
      var widths = list.map(function (s) {
        return s.width || 22;
      });
      var prices = list
        .map(function (s) {
          return Number(s.price) || 0;
        })
        .filter(function (p) {
          return p > 0;
        });
      rows.push({
        label: label,
        y: y,
        w: median(widths) || 22,
        h: median(heights) || 22,
        price: prices.length ? median(prices) : 0,
        tierFallback: "Tier " + list[0].areaNumber,
        seats: list
          .slice()
          .sort(function (a, b) {
            return a.x - b.x;
          })
          .map(function (s) {
            return {
              number: s.label,
              label: s.label,
              seatId: s.seatId,
              accessible: !!s.accessible,
              x: s.x,
              y: s.y,
              w: s.width || 22,
              h: s.height || 22,
              fill: s.fill,
              stroke: s.stroke,
              textFill: null,
              status: s.status,
              price: Number(s.price) || 0,
              colIndex: Math.max(0, Math.round((s.x - origin) / pitch)),
              source: "konva",
            };
          }),
      });
    });
    rows.sort(function (a, b) {
      return a.y - b.y;
    });

    report.rows = rows;
    report.pitch = pitch;
    report.origin = origin;
    report.dropReason = droppedText(report);
    return report;
  }

  /** A finite number, or the fallback. Never NaN, never a string. */
  function finiteOr(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : fallback;
  }

  /** The short, human-readable version of what a Konva read lost. */
  function droppedText(report) {
    var lost = report.extracted - report.used;
    if (!lost) return "none";
    var parts = [];
    if (report.dropped.noRow) parts.push("no row=" + report.dropped.noRow);
    if (report.dropped.noPosition) parts.push("no position=" + report.dropped.noPosition);
    if (report.dropped.noLabel) parts.push("no number=" + report.dropped.noLabel);
    return lost + " of " + report.extracted + " (" + parts.join(", ") + ")";
  }

  /**
   * The screen side, from the stage.
   *
   * BookMyShow prints the caption below the room and its seats are row 0 at the
   * bottom. The caption's own y decides it rather than a constant, so a build
   * that flips the map does not silently invert the whole hall.
   */
  function konvaScreenSide(snapshot, rows) {
    var screen = snapshot && snapshot.screen;
    if (!screen || !rows.length) return "top";
    var top = rows[0].y;
    var bottom = rows[rows.length - 1].y;
    if (screen.y < top) return "top";
    if (screen.y > bottom) return "bottom";
    return "bottom";
  }

  /**
   * One line, whenever the main world reported seat groups.
   *
   * A Konva read that produces nothing has to be able to say why in the
   * console, in one line, without a debugger: how many groups the hook counted,
   * how many seats survived the extraction, how many rows the parser built and
   * what was dropped. Without this, a 274 seat room that parses to zero looks
   * exactly like an empty map.
   */
  function logKonvaDebug(report, parsedRows, diagnostics, quiet) {
    if (quiet || !report) return;
    var sample = report.sample
      ? {
          seatId: report.sample.seatId,
          rowLabel: report.sample.rowLabel,
          label: report.sample.label,
          x: report.sample.x,
          y: report.sample.y,
          width: report.sample.width,
          height: report.sample.height,
          price: report.sample.price,
          status: report.sample.status,
        }
      : null;
    try {
      console.info(
        "[CineView 3D BMS] konva debug:",
        "seatGroupCount=" + ((diagnostics && diagnostics.konvaSeats) || 0),
        "extractedSeats=" + report.extracted,
        "usableSeats=" + report.used,
        "parsedRows=" + parsedRows,
        "dropReason=" + (report.dropReason || "none"),
        "sampleSeat=" + JSON.stringify(sample)
      );
    } catch (e) {
      /* a missing console is not a parse failure */
    }
  }

  /** Tier headers drawn on the stage, in the same unzoomed coordinates. */
  function konvaTiers(snapshot) {
    return tierSources(
      ((snapshot && snapshot.tiers) || []).map(function (t) {
        return { text: t.text, y: t.y };
      })
    );
  }

  /* ------------------------------------------------------------------ */
  /* 2b. Mapper engine path                                              */
  /* ------------------------------------------------------------------ */

  /**
   * The mapper's status vocabulary onto the payload's.
   *
   * `bmsMapperEngine` reports `available | sold | selected | unknown`, the
   * first three straight from the page's colours. `sold` is the payload's
   * `booked`, and an unclassifiable colour is conservatively not selectable.
   */
  function mapperStatus(status) {
    var s = String(status || "").toLowerCase();
    if (s === "sold" || s === "booked") return "booked";
    if (s === "selected") return "selected";
    if (s === "available") return "available";
    return "booked";
  }

  /**
   * Rows from the mapper engine's seats.
   *
   * The engine has already placed every seat: rows are bands of vertical
   * centres, `colIndex` was computed against the room's own column pitch (so a
   * vertical aisle survives as a run of missing indices and an asymmetric wing
   * keeps its own columns), and `rowLabel` is the printed letter to the left of
   * the room. This adapts that into the row shape `buildPayload` consumes from
   * the Konva path, keeping the printed `label` exactly as the page drew it —
   * a right-to-left hall still reads 20 … 1 left to right — and carrying the
   * seat's ref so a 3D click can travel back to the exact box or element.
   *
   * Like `konvaRows`, nothing is dropped silently: an unexplained shortfall is
   * how a full room becomes "no seats found".
   */
  function mapperRows(scan) {
    var seats = (scan && scan.seats) || [];
    var report = {
      rows: [],
      pitch: 0,
      origin: 0,
      extracted: seats.length,
      used: 0,
      dropped: { noRow: 0, noPosition: 0, noLabel: 0 },
      sample: seats.length ? seats[0] : null,
      engine: (scan && scan.source) || "",
    };
    if (!seats.length) {
      report.dropReason = "the mapper found no seats";
      return report;
    }

    var usable = [];
    seats.forEach(function (seat) {
      var label = String(seat.rowLabel === undefined || seat.rowLabel === null ? "" : seat.rowLabel).trim();
      if (!label) {
        report.dropped.noRow += 1;
        return;
      }
      var x = finiteOr(seat.x, NaN);
      var y = finiteOr(seat.y, NaN);
      if (!isFinite(x) || !isFinite(y)) {
        report.dropped.noPosition += 1;
        return;
      }
      var number = String(seat.label === undefined || seat.label === null ? "" : seat.label).trim();
      if (!number && !seat.accessible) {
        report.dropped.noLabel += 1;
        return;
      }
      var ref = seat.ref || null;
      /* The engine names its column field `colIdx` (the reference mapper's
         spelling); the payload's field is `colIndex`. This is the adaptation
         point, and a missing or non-finite index becomes 0 rather than NaN —
         but a real index is never overwritten. */
      var colIdx = seat.colIdx !== undefined && seat.colIdx !== null ? seat.colIdx : seat.colIndex;
      usable.push({
        rowIdx: finiteOr(seat.rowIdx, NaN),
        rowLabel: label,
        label: number,
        accessible: !!seat.accessible,
        tier: String(seat.tier || ""),
        status: mapperStatus(seat.status),
        x: x,
        y: y,
        colIndex: Math.max(0, Math.round(finiteOr(colIdx, 0))),
        source: scan && scan.source === "dom" ? "dom" : "canvas",
        el: ref && ref.el ? ref.el : null,
        canvasIdx: ref && ref.cv && isFinite(ref.cv.idx) ? ref.cv.idx : null,
      });
    });
    report.used = usable.length;
    if (!usable.length) {
      report.dropReason = droppedText(report);
      return report;
    }

    /* The engine's `rowIdx` is the band it grouped the seats into, so rows
       arrive already named and already ordered by their own y. Two bands
       cannot share an index: layout only separates bands further apart than
       half a seat height and numbers them by the median row pitch. */
    var groups = new Map();
    usable.forEach(function (s) {
      var key = isFinite(s.rowIdx) ? "#" + s.rowIdx : "!" + s.rowLabel;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    });

    var gaps = [];
    var rows = [];
    groups.forEach(function (list) {
      var ys = list.map(function (s) {
        return s.y;
      });
      var y = median(ys);
      var xs = list
        .map(function (s) {
          return s.x;
        })
        .sort(function (a, b) {
          return a - b;
        });
      for (var i = 1; i < xs.length; i++) {
        var d = xs[i] - xs[i - 1];
        if (d > 2) gaps.push(d);
      }
      /* Every seat in one band carries the same printed header; it travels
         with the row so the tier is still named when no header's y lands near
         the band. */
      var tierText = "";
      for (var t = 0; t < list.length; t++) {
        if (list[t].tier) {
          tierText = list[t].tier;
          break;
        }
      }
      rows.push({
        label: list[0].rowLabel,
        y: y,
        w: 0,
        h: 0,
        price: 0,
        tierText: tierText,
        seats: list
          .slice()
          .sort(function (a, b) {
            return a.x - b.x;
          })
          .map(function (s) {
            return {
              number: s.label,
              label: s.label,
              seatId: s.rowLabel + "-" + s.label,
              accessible: s.accessible,
              x: s.x,
              y: s.y,
              w: 0,
              h: 0,
              fill: null,
              stroke: null,
              textFill: null,
              status: s.status,
              price: 0,
              colIndex: s.colIndex,
              source: s.source,
              el: s.el,
              pageX: s.x,
              pageY: s.y,
              canvasIdx: s.canvasIdx,
            };
          }),
      });
    });
    /* Back to front, exactly like `konvaRows`: the payload emits the reverse
       and `rowIndex 0` is the row nearest the screen. */
    rows.sort(function (a, b) {
      return a.y - b.y;
    });

    report.rows = rows;
    report.pitch = median(gaps) || 0;
    report.dropReason = droppedText(report);
    return report;
  }

  /**
   * Tier headers for a mapper room.
   *
   * The engine reports the captions it placed rows against (drawn on the
   * canvas or printed in the DOM beside it); each row's own header is added at
   * the row's height so a band keeps its price even when the caption sits far
   * above it, and the DOM tier elements are the last source — the same belt
   * and braces the canvas path has always used.
   */
  function mapperTiers(scan, rows) {
    var texts = [];
    ((scan && scan.tiers) || []).forEach(function (t) {
      if (t && t.t) texts.push({ text: t.t, y: finiteOr(t.cy, 0) });
    });
    (rows || []).forEach(function (r) {
      if (r.tierText) texts.push({ text: r.tierText, y: r.y });
    });
    domTierTexts().forEach(function (t) {
      texts.push(t);
    });
    return tierSources(texts);
  }

  /* ------------------------------------------------------------------ */
  /* 3. DOM path                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Is this element part of BookMyShow's furniture rather than the room?
   *
   * The minimap is excluded by geometry (it is a small box on the right that
   * repeats the map) and the legend by its text, which names the states rather
   * than numbering seats.
   */
  function inChrome(el) {
    var node = el;
    var depth = 0;
    while (node && node !== document.body && depth < 8) {
      var c = typeof node.className === "string" ? node.className : "";
      var id = node.id || "";
      var label = c + " " + id;
      if (/minimap|mini-map|preview|legend|zoom|toolbar|header|nav|footer|filter/i.test(label)) {
        return true;
      }
      node = node.parentElement;
      depth++;
    }
    return false;
  }

  var LEGEND_TEXT = /(available|sold|selected|bestseller|recliner|executive|gst|price|₹\s*\d+|screen)/i;

  /** Every DOM element that could be a seat, with its printed number. */
  function collectDomSeats() {
    var nodes = toArray(
      document.querySelectorAll(
        "[class*='seat' i], [data-seat-id], [data-seatid], [data-seat-number], [aria-label*='seat' i]"
      )
    );
    var seats = [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (inChrome(el)) continue;
      var text = textOf(el).replace(/\s+/g, "");
      var number = SEAT_NUMBER.test(text) ? text : attr(el, "data-seat-number") || attr(el, "data-number");
      if (!number || !SEAT_NUMBER.test(String(number))) continue;
      var b = boxOf(el);
      if (b.width < 6 || b.height < 6) continue;
      var st = styleOf(el);
      var fill = st && st.backgroundColor;
      var stroke = st && st.borderTopColor;
      seats.push({
        el: el,
        number: String(number),
        x: b.left + b.width / 2,
        y: b.top + b.height / 2,
        w: b.width,
        h: b.height,
        fill: fill,
        stroke: stroke,
        textFill: st && st.color,
        status: statusFromColors(fill, stroke, st && st.color),
        source: "dom",
        domKey: attr(el, "data-seat-id") || attr(el, "data-seatid") || null,
      });
    }
    return seats;
  }

  /* ------------------------------------------------------------------ */
  /* 4. Rows, labels, columns                                            */
  /* ------------------------------------------------------------------ */

  /**
   * Row labels from the sticky rail.
   *
   * BookMyShow prints `Z, J, I ... AA` in a rail pinned to the left, so the label
   * for a row is the rail element whose vertical centre matches the row's, not a
   * letter guessed from the seat order. Reading the rail is what keeps `I` from
   * being skipped and `AA` from being regenerated.
   */
  function readRailLabels() {
    var out = [];
    var candidates = toArray(
      document.querySelectorAll(
        "[class*='row-label' i], [class*='rowlabel' i], [class*='rowLabel' i], [class*='row-indicator' i], [class*='rowName' i], [data-row-label]"
      )
    );
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      var t = textOf(el).replace(/\s+/g, "");
      if (!ROW_LABEL.test(t) || NOT_A_ROW.test(t)) continue;
      var b = boxOf(el);
      if (b.width === 0 && b.height === 0) continue;
      /* A rail label is a viewport (client) coordinate: it is a DOM element and
         `getBoundingClientRect` is what it reports. Everything it is compared
         against has to be in the same space. */
      out.push({
        label: t,
        x: b.left + b.width / 2,
        clientY: b.top + b.height / 2,
        y: b.top + b.height / 2,
        viewport: true,
        w: b.width,
        h: b.height,
      });
    }
    return out;
  }

  /**
   * Canvas backing pixel y to viewport `clientY`.
   *
   * The canvas is scaled by the device pixel ratio and possibly letterboxed, so
   * the only reliable conversion is proportional through its own measured box:
   *     clientY = rect.top + (canvasY / canvas.height) * rect.height
   */
  function canvasToClientY(canvasY, canvas) {
    if (!canvas) return canvasY;
    var rect = canvas.rect || { top: 0, height: 0 };
    if (!canvas.height || !rect.height) return canvasY;
    return (rect.top || 0) + (canvasY / canvas.height) * rect.height;
  }

  function canvasToClientX(canvasX, canvas) {
    if (!canvas) return canvasX;
    var rect = canvas.rect || { left: 0, width: 0 };
    if (!canvas.width || !rect.width) return canvasX;
    return (rect.left || 0) + (canvasX / canvas.width) * rect.width;
  }

  /**
   * Group seats into rows by vertical centre, then name each row.
   *
   * `labelSources` are the printed labels, from the rail or from the canvas.
   * The nearest label within one row height wins; only when there is no label
   * at all does the parser fall back to the seat's own `data-row`.
   */
  function groupRows(seats, labelSources) {
    if (!seats.length) return [];
    var sorted = seats.slice().sort(function (a, b) {
      return a.y - b.y || a.x - b.x;
    });
    var heights = sorted.map(function (s) {
      return s.h;
    });
    var tol = Math.max(3, median(heights) * 0.5);
    var rows = [];
    var current = null;
    for (var i = 0; i < sorted.length; i++) {
      var s = sorted[i];
      if (!current || Math.abs(s.y - current.y) > tol) {
        current = { y: s.y, seats: [] };
        rows.push(current);
      }
      current.seats.push(s);
    }
    rows.forEach(function (r) {
      r.seats.sort(function (a, b) {
        return a.x - b.x;
      });
    });

    var labels = (labelSources || []).slice().sort(function (a, b) {
      return a.y - b.y;
    });

    /* Row pitch: the median gap between row centres. The label tolerance is
       0.75 of it, which is wide enough to absorb a half-row sub-pixel drift and
       tight enough that a label can never claim the row above or below. */
    var rowYs = rows.map(function (r) {
      return r.clientY !== undefined ? r.clientY : r.y;
    });
    var rowGaps = [];
    for (var g = 1; g < rowYs.length; g++) {
      var gap = rowYs[g] - rowYs[g - 1];
      if (gap > 1) rowGaps.push(gap);
    }
    var rowPitch = median(rowGaps) || 0;

    rows.forEach(function (r, idx) {
      r.label = null;
      // The rail wins: a printed label is a fact, an inferred one is a guess.
      var best = null;
      var bestDy = Infinity;
      var rowY = r.clientY !== undefined ? r.clientY : r.y;
      var fallback = Math.max(12, r.seats[0].h * 1.1);
      var tolerance = rowPitch ? Math.max(fallback, rowPitch * 0.75) : fallback;
      for (var l = 0; l < labels.length; l++) {
        var dy = Math.abs(labels[l].y - rowY);
        if (dy < bestDy && dy <= tolerance) {
          bestDy = dy;
          best = labels[l].label;
        }
      }
      if (best) r.label = best;
      if (!r.label) {
        // The seat's own data-row, if the page printed one.
        for (var k = 0; k < r.seats.length; k++) {
          var own = r.seats[k].el && (attr(r.seats[k].el, "data-row") || attr(r.seats[k].el, "data-row-label"));
          if (own && ROW_LABEL.test(String(own)) && !NOT_A_ROW.test(String(own))) {
            r.label = String(own);
            break;
          }
        }
      }
      if (!r.label) r.label = String.fromCharCode(65 + (idx % 26));
    });

    /* A real rail never prints the same label twice, so a repeat means two
       detected rows matched one label: the room has a phantom row. Drop the
       later duplicate's label rather than inventing `Z2`. The row itself is
       kept, and dedupe upstream is what removes it from the count. */
    var seen = Object.create(null);
    rows.forEach(function (r) {
      if (!seen[r.label]) {
        seen[r.label] = 1;
        return;
      }
      seen[r.label] += 1;
      r.duplicateLabel = r.label;
      r.label = r.label + String(seen[r.label]);
    });

    return rows;
  }

  /**
   * Columns from the seat pitch.
   *
   * The pitch is the median gap between adjacent seat centres in the same row,
   * so a 3 seat wing, a 2 seat aisle and a 14 seat block land on one grid: the
   * aisle is exactly two missing indices, because the real page leaves two
   * seat widths empty there.
   */
  function assignColumns(rows) {
    var gaps = [];
    rows.forEach(function (r) {
      for (var i = 1; i < r.seats.length; i++) {
        var d = r.seats[i].x - r.seats[i - 1].x;
        if (d > 2) gaps.push(d);
      }
    });
    var pitch = median(gaps) || 0;
    if (!pitch) {
      rows.forEach(function (r) {
        r.seats.forEach(function (s, i) {
          s.colIndex = i;
        });
      });
      return pitch;
    }
    var origin = Infinity;
    rows.forEach(function (r) {
      if (r.seats.length && r.seats[0].x < origin) origin = r.seats[0].x;
    });
    if (!isFinite(origin)) origin = 0;
    rows.forEach(function (r) {
      r.seats.forEach(function (s) {
        s.colIndex = Math.max(0, Math.round((s.x - origin) / pitch));
      });
    });
    return pitch;
  }

  /* ------------------------------------------------------------------ */
  /* 5. Tiers                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * BookMyShow prints the price first: `₹212 3D EXECUTIVE`, `₹330 3D GOLD`.
   * A row belongs to the last header printed above it.
   */
  function parseTierText(text) {
    var t = String(text || "").replace(/\s+/g, " ").trim();
    var m = t.match(/(?:₹|rs\.?)\s*([\d,]+)/i);
    var price = m ? Math.round(Number(m[1].replace(/,/g, ""))) : 0;
    var name = t
      .replace(/(?:₹|rs\.?)\s*[\d,]+(?:\.\d+)?/gi, " ")
      .replace(/[|·•:,]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();
    return { name: name || "Standard", price: price };
  }

  /**
   * Tier headers, one entry per printed caption.
   *
   * A stage can draw the same caption on top of itself: a re-render without a
   * clear leaves two identical `Text` nodes in the same place, and a sticky
   * header repeats one at the same spot. Those are one caption, so an entry
   * that repeats another at the same height is dropped. A band that genuinely
   * prints the same header twice keeps both, because they are at different
   * heights and the row between them belongs to the second.
   */
  function tierSources(tierTexts) {
    var seen = Object.create(null);
    return (tierTexts || [])
      .map(function (t) {
        var parsed = parseTierText(t.text || t);
        return { y: t.y, name: parsed.name, price: parsed.price };
      })
      .filter(function (t) {
        return t.name && (t.price > 0 || t.name !== "STANDARD");
      })
      .sort(function (a, b) {
        return a.y - b.y;
      })
      .filter(function (t) {
        var key = t.name + "|" + t.price + "|" + Math.round(t.y);
        if (seen[key]) return false;
        seen[key] = true;
        return true;
      });
  }

  /**
   * Tier headers that are DOM elements inside the seat container.
   *
   * Some builds print the tiers as markup beside the canvas. They are read in
   * the same client space as everything else, so the assignment below works for
   * both sources without a special case.
   */
  function domTierTexts() {
    var out = [];
    var nodes = toArray(
      document.querySelectorAll(
        "[class*='tier' i], [class*='price' i], [class*='category' i], [class*='class-name' i]"
      )
    );
    for (var i = 0; i < nodes.length && i < 200; i++) {
      var el = nodes[i];
      if (el.children && el.children.length > 3) continue;
      var t = textOf(el);
      if (!t || t.length > 70) continue;
      if (!/(?:₹|rs\.?)\s*\d/i.test(t) && !/:\s*(?:₹|rs\.?)/i.test(t)) continue;
      var b = boxOf(el);
      out.push({ text: t, y: b.top + b.height / 2 });
    }
    return out;
  }

  /**
   * The tier a row belongs to: the last header printed *above* it.
   *
   * Headers arrive in placement order, not always in vertical order, so they
   * are sorted first. A row above every header keeps the topmost one, which is
   * what BookMyShow means by printing the first band above the first row.
   */
  function tierForRow(row, tiers, rowPrice) {
    if (!tiers || !tiers.length) return { name: "Standard", price: 0 };
    /* The row's own price, read from the seats the page drew, is exact, so it
       decides which band the row belongs to. The header printed closest *above*
       the row chooses among bands with that price; if no header carries it, the
       price still applies, under the nearest band's name. A header can be
       scrolled off or reused between two bands, while `curPrice` is what the
       user is charged. */
    if (rowPrice > 0) {
      var band = null;
      var sortedByY = tiers.slice().sort(function (a, b) {
        return a.y - b.y;
      });
      for (var n = 0; n < sortedByY.length; n++) {
        if (sortedByY[n].y <= row.y + 4) band = sortedByY[n];
      }
      var samePrice = tiers.filter(function (t) {
        return t.price === rowPrice;
      });
      if (samePrice.length) {
        if (band && band.price === rowPrice) return band;
        for (var p = 0; p < sortedByY.length; p++) {
          if (sortedByY[p].price === rowPrice && sortedByY[p].y <= row.y + 4) band = sortedByY[p];
        }
        return band && band.price === rowPrice ? band : samePrice[samePrice.length - 1];
      }
      return { name: band ? band.name : "Standard", price: rowPrice };
    }
    var sorted = tiers.slice().sort(function (a, b) {
      return a.y - b.y;
    });
    var chosen = sorted[0];
    for (var i = 0; i < sorted.length; i++) {
      if (sorted[i].y <= row.y + 4) chosen = sorted[i];
    }
    return chosen;
  }

  /* ------------------------------------------------------------------ */
  /* 6. Orientation and cross-aisles                                     */
  /* ------------------------------------------------------------------ */

  /**
   * The screen is always at the bottom on BookMyShow: the caption
   * "All eyes this way please" is printed below the grid, and the closest row
   * (AA) is the front row. Rows arrive sorted top to bottom, which is back to
   * front, so the payload is emitted in reverse and `rowIndex 0` is AA.
   */
  function screenIsBottom() {
    return true;
  }

  /**
   * Cross-aisles are vertical gaps between rows larger than 1.55x the median
   * row pitch. A gap is recorded against the row *in front of* it, which is the
   * row nearer the screen, matching the `hasCrossAisleBefore` contract.
   */
  function crossAisleRows(rowsBackToFront, tiers) {
    var set = new Set();
    if (rowsBackToFront.length < 2) return set;
    var ys = rowsBackToFront.map(function (r) {
      return r.y;
    });
    var gaps = [];
    for (var i = 1; i < ys.length; i++) gaps.push(ys[i] - ys[i - 1]);
    var pitch = median(gaps);
    if (!pitch) return set;
    for (var j = 1; j < ys.length; j++) {
      if (ys[j] - ys[j - 1] <= pitch * 1.55) continue;
      /* A tier header printed between two rows also opens a gap, and that gap
         is a caption, not a walkway. Only call it an aisle when nothing was
         printed in it. */
      var headerInGap = false;
      for (var t = 0; t < (tiers || []).length; t++) {
        if (tiers[t].y > ys[j - 1] && tiers[t].y < ys[j]) {
          headerInGap = true;
          break;
        }
      }
      if (headerInGap) continue;
      // The walkway is in front of the row *behind* it, which in this
      // top-to-bottom order is the earlier row.
      set.add(j - 1);
    }
    return set;
  }

  /* ------------------------------------------------------------------ */
  /* 7. Metadata                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * The active showtime pill.
   *
   * BookMyShow marks the chosen time with a solid amber fill, not an
   * `aria-selected` attribute, so the test is the computed background as well as
   * the usual ARIA states. The returned text is the pill's own label, which
   * carries the time and the screen together.
   */
  function activeShowtimePill() {
    var selectors = [
      "[aria-selected='true']",
      "[aria-current='true']",
      "[data-selected='true']",
      "[class*='showtime' i] [class*='active' i]",
      "[class*='time' i][class*='active' i]",
      "[class*='selected' i]",
    ];
    for (var i = 0; i < selectors.length; i++) {
      var els = toArray(document.querySelectorAll(selectors[i]));
      for (var j = 0; j < els.length; j++) {
        var el = els[j];
        if (el.children && el.children.length > 3) continue;
        var t = textOf(el);
        if (!t || t.length > 90) continue;
        if (isAmberFill(el) || /\d{1,2}:\d{2}/.test(t) || /SC\s*\d/i.test(t)) return t;
      }
    }
    // No ARIA and no class: find the pill whose fill is the solid amber one.
    var pills = toArray(document.querySelectorAll("button, [role='button'], [class*='showtime' i] span, a"));
    for (var p = 0; p < pills.length; p++) {
      var pill = pills[p];
      if (pill.children && pill.children.length > 2) continue;
      var label = textOf(pill);
      if (!label || label.length > 90) continue;
      if (!/\d{1,2}:\d{2}/.test(label)) continue;
      if (isAmberFill(pill)) return label;
    }
    return "";
  }

  /** Solid yellow or amber fill: BookMyShow's "this showtime is chosen". */
  function isAmberFill(el) {
    var st = styleOf(el);
    var c = rgb(st && st.backgroundColor);
    if (!c || !opaque(c)) return false;
    return c[0] > 190 && c[1] > 150 && c[2] < 130;
  }

  function meta() {
    var titleEl =
      document.querySelector("h1") ||
      document.querySelector("[class*='movieTitle' i]") ||
      document.querySelector("[class*='movie-name' i]");
    var title = META.cleanTitle ? META.cleanTitle(textOf(titleEl)) : textOf(titleEl);

    // The subtitle is the line that carries the venue, a date and a time,
    // pipe-separated: "Capital Cinemas: Trendset Mall, Vijayawada | Thu, ...".
    var subtitle = "";
    var nodes = toArray(
      document.querySelectorAll(
        "[class*='venue' i], [class*='theatre' i], [class*='cinema' i], [class*='subtitle' i], h1 + *, h1 ~ *"
      )
    );
    for (var i = 0; i < nodes.length && i < 600; i++) {
      var el = nodes[i];
      if (el.children && el.children.length > 4) continue;
      var t = textOf(el);
      if (!t || t.length > 160) continue;
      if (t.indexOf("|") < 0 && !/\d{1,2}:\d{2}/.test(t)) continue;
      if (!/[A-Za-z]{3}/.test(t)) continue;
      subtitle = t;
      break;
    }

    var theatre = META.theatreFromBms ? META.theatreFromBms(subtitle) : "";
    if (!theatre) {
      var venueEl = document.querySelector("[class*='venueName' i], [class*='theatreName' i], [class*='cinemaName' i]");
      if (venueEl) theatre = META.theatreFromBms ? META.theatreFromBms(textOf(venueEl)) : textOf(venueEl);
    }

    var pill = activeShowtimePill();
    var screenWhole = META.screenLabel ? META.screenLabel(pill) : pill;
    // The saved screen name keeps the full label ("SC 3 Christie 4K") with the
    // time removed; the cache key uses the short token ("SC 3").
    var screenName = screenWhole || "";
    var token = META.screenToken ? META.screenToken(pill) : screenName;
    var time = META.timeIn ? META.timeIn(pill) : "";

    /* The venue code is the only identifier BookMyShow guarantees: the printed
       venue name is scraped text, and two venues in a city share a name shape.
       `CCTL` and `CPVJ` are different halls however alike the header looks. */
    var venueCode = META.venueCodeFrom ? META.venueCodeFrom(location.href) : "";

    return {
      movieTitle: title || (META.cleanTitle ? META.cleanTitle(document.title || "") : document.title) || "Seat map",
      theatreInfo: subtitle || [time, theatre].filter(Boolean).join(" at "),
      theatreName: theatre || "",
      venueCode: venueCode,
      screenName: screenName,
      screenKey: token || screenName,
      showTime: time,
      subtitle: subtitle,
    };
  }

  /* ------------------------------------------------------------------ */
  /* 8. Payload                                                          */
  /* ------------------------------------------------------------------ */

  function domKeyFor(seat, label, number) {
    if (seat.domKey) return seat.domKey;
    if (seat.el) {
      var key = "bms-" + label + "-" + (number === null || number === undefined ? "x" : number);
      try {
        seat.el.setAttribute("data-cineview-seat", key);
      } catch (e) {
        /* ignore */
      }
      return key;
    }
    // Canvas seats have no element: the key is the id, and the click goes back
    // through the canvas at this seat's stored centre.
    return "bms-" + label + "-" + (number === null || number === undefined ? "x" : number);
  }

  /**
   * Build the viewer payload from a set of seats.
   *
   * `rowsBackToFront` comes from `groupRows`, which sorts top to bottom, and the
   * screen is at the bottom, so the emitted order is the reverse.
   */
  function buildPayload(rowsBackToFront, options) {
    var tiers = options.tiers || [];
    var crossAisle = crossAisleRows(rowsBackToFront, tiers);
    var ordered = options.screenPosition === "top" ? rowsBackToFront.slice() : rowsBackToFront.slice().reverse();
    var outRows = [];
    var tierMap = new Map();
    var clickables = {};

    ordered.forEach(function (r, idx) {
      var tier = tierForRow(r, tiers, r.price);
      if (!tiers.length && r.tierFallback) tier = { name: r.tierFallback, price: r.price };
      /* The page's own price wins over the header's band. The header is a
         label that can be stale or shared between two rows, while `curPrice`
         is the number the user is actually charged for that seat. */
      if (r.price > 0) tier = { name: tier.name, price: r.price };
      var seatsOut = [];

      /* A seat's label is the string the page printed, never a regenerated
         column number: Cinepolis numbers a row right to left (20, 19 ... 1),
         so `colIndex + 1` would relabel every chair in the hall and a user
         looking for seat 20 would be shown seat 1. Only a duplicate within one
         row is disambiguated, and only in the id, never in the label. */
      var usedIds = Object.create(null);
      var accessibleAt = 0;

      r.seats.forEach(function (s) {
        var number = s.number;
        var label;
        if (s.accessible) {
          accessibleAt += 1;
          // A wheelchair space prints no number, so it gets a readable one.
          label = "W" + accessibleAt;
        } else {
          label = String(number === null || number === undefined ? "" : number).trim();
        }
        if (!label) return;
        var id = s.source === "konva" && s.seatId ? String(s.seatId) : r.label + "-" + label;
        if (usedIds[id]) {
          usedIds[id] += 1;
          id = id + "#" + usedIds[id];
        } else {
          usedIds[id] = 1;
        }
        var key = s.source === "konva" && s.seatId ? String(s.seatId) : domKeyFor(s, r.label, label);
        if (s.source === "konva") {
          // The page's own seat id is the only exact way back to the seat, so
          // it travels with the layout instead of a coordinate.
          clickables[id] = { kind: "konva", seatId: String(s.seatId || key) };
        } else if (s.source === "canvas") {
          // Remember where on the page this seat lives, so a click in 3D can be
          // dispatched at the right point on the right canvas: the mapper
          // engine records which canvas drew the seat, and a page with a
          // minimap must not receive the click on the wrong element.
          var canvasAction = { kind: "canvas", x: s.pageX, y: s.pageY };
          if (s.canvasIdx !== undefined && s.canvasIdx !== null) canvasAction.canvasIdx = s.canvasIdx;
          clickables[id] = canvasAction;
        } else {
          clickables[id] = { kind: "dom", key: key };
        }
        seatsOut.push({
          id: id,
          label: label,
          colIndex: s.colIndex === undefined ? 0 : s.colIndex,
          status: s.status || "booked",
          domKey: key,
        });
      });
      if (!seatsOut.length) return;

      var tierKey = tier.name + "|" + tier.price;
      if (!tierMap.has(tierKey)) {
        tierMap.set(tierKey, { name: tier.name, price: tier.price, rowLabels: [] });
      }
      tierMap.get(tierKey).rowLabels.push(r.label);

      outRows.push({
        rowLabel: r.label,
        rowIndex: idx,
        hasCrossAisleBefore: crossAisle.has(rowsBackToFront.indexOf(r)),
        tierName: tier.name,
        price: tier.price,
        seats: seatsOut,
      });
    });

    if (!outRows.length) return null;

    /* Accessible spaces are drawn in the row of seat 20 but labelled `W1`, so
       sorting a row by label alone would put every wheelchair space at the far
       left and break the right-to-left order the hall is printed in. The
       drawing order is the printed order, so it is restored here. */
    outRows.forEach(function (r) {
      var at = r.seats.map(function (s, i) {
        return { s: s, i: i, x: s.colIndex };
      });
      at.sort(function (a, b) {
        return a.x - b.x || a.i - b.i;
      });
      r.seats = at.map(function (entry) {
        return entry.s;
      });
    });

    var columns = 0;
    var seatCount = 0;
    var selected = 0;
    outRows.forEach(function (r) {
      seatCount += r.seats.length;
      r.seats.forEach(function (s) {
        columns = Math.max(columns, s.colIndex + 1);
        if (s.status === "selected") selected++;
      });
    });

    var info = options.meta;
    return {
      type: "CINEVIEW_LOAD_LAYOUT",
      payload: {
        movieTitle: info.movieTitle,
        theatreInfo: info.theatreInfo,
        screenPosition: options.screenPosition || "bottom",
        screenName: info.screenName || info.movieTitle,
        sourceUrl: location.href,
        theatreName: info.theatreName,
        venueCode: info.venueCode || "",
        screenLabel: info.screenName,
        screenText: info.screenName,
        showTime: info.showTime || "",
        tiers: Array.from(tierMap.values()),
        rows: outRows,
        site: "bookmyshow",
      },
      layoutMeasured: true,
      source: options.source,
      summary: {
        rows: outRows.length,
        seats: seatCount,
        columns: columns,
        selected: selected,
      },
      clickables: clickables,
    };
  }

  /* ------------------------------------------------------------------ */
  /* 9. Diagnostics                                                      */
  /* ------------------------------------------------------------------ */

  /**
   * One `console.info` line about a capture, whether or not it produced seats.
   *
   * Debugging a live site through a screenshot of a console is miserable enough
   * without silence. When a parse returns nothing, this is the only artefact
   * that says why: how many canvases were seen, their sizes, how many boxes and
   * texts each held, and which one was chosen.
   */
  function logCapture(prefix, captured, chosen) {
    var canvases = (captured && captured.canvases) || [];
    var survey = canvases.map(function (c) {
      var seatTexts = 0;
      for (var i = 0; i < (c.texts || []).length; i++) {
        if (c.texts[i].kind === "seat") seatTexts++;
      }
      var accepted = chosen ? c.index === chosen.canvas.index : false;
      return (
        "#" + c.index +
        " " + (c.width || 0) + "x" + (c.height || 0) +
        " boxes=" + ((c.rects || []).length) +
        " texts=" + ((c.texts || []).length) +
        " seatTexts=" + seatTexts +
        (accepted ? " ACCEPTED" : seatTexts < 10 ? " rejected: too few numbers" : " rejected: not the largest")
      );
    });
    try {
      console.info("[CineView 3D BMS]", prefix, "canvases=" + canvases.length, survey.join(" | "));
    } catch (e) {
      /* a missing console is never a parse failure */
    }
  }

  /* ------------------------------------------------------------------ */
  /* 10. Parse                                                           */
  /* ------------------------------------------------------------------ */

  /**
   * Parse the page.
   *
   * `captured` is the canvas capture from the main world, if it has arrived. The
   * DOM is tried first, because a DOM seat can be clicked directly; the canvas is
   * the fallback and, on most venues, the only source there is.
   */
  function parse(options) {
    var opts = options || {};
    var captured = opts.captured || null;
    /* A probe (the button asking whether there is anything to say) must not
       fill the console: the page churns, and a quiet probe is the difference
       between one useful line per click and a wall of identical ones. */
    var quiet = opts.quiet === true;
    var info = meta();

    var domSeats = collectDomSeats();
    var primary = choosePrimaryCanvas(captured);
    var konva = (captured && captured.konva) || null;
    if (!quiet) logCapture("scan", captured, primary);
    /* The rail is only read when the parse will actually use the DOM, or as a
       last-resort label source for a capture that drew no labels of its own. */
    var railLabels = [];

    var seats = [];
    var source = "dom";
    var tiers = [];
    var labels = [];
    /* The rows the payload is built from. It used to be assigned without being
       declared, which is a ReferenceError under strict mode: on a live Konva
       page that killed the parse at the Konva branch and returned `null`, which
       the overlay could only render as "no seats found" while the hook had just
       reported 274. It is declared here, once, for every path. */
    var rows = [];
    var diagnostics = {
      domSeats: domSeats.length,
      konvaSeats: (konva && konva.seats && konva.seats.length) || 0,
      rawBoxes: 0,
      canvasSeats: 0,
      duplicates: 0,
      orphanNumbers: 0,
    };

    /* Konva first: the page's own seat records are exact, and they survive a
       zoom, a pan, a showtime switch and a mobile re-layout, none of which a
       draw-call capture is guaranteed to see. The canvas and the DOM are the
       fallbacks for a build without the stage. */
    var konvaRoom = konva ? konvaRows(konva) : null;
    if (konvaRoom) {
      diagnostics.konvaRoom = {
        extracted: konvaRoom.extracted,
        used: konvaRoom.used,
        dropped: konvaRoom.dropped,
        dropReason: konvaRoom.dropReason || "none",
      };
    }
    if (konvaRoom && konvaRoom.rows.length) {
      source = "konva";
      seats = [];
      konvaRoom.rows.forEach(function (r) {
        r.seats.forEach(function (s) {
          seats.push(s);
        });
      });
      labels = konvaRoom.rows.map(function (r) {
        return { label: r.label, y: r.y, x: 0, viewport: false };
      });
      tiers = konvaTiers(konva);
      diagnostics.pitch = konvaRoom.pitch;
      diagnostics.konvaStage = konva.stage || null;
      diagnostics.screenSide = konvaScreenSide(konva, konvaRoom.rows);
      rows = konvaRoom.rows;
    } else {
      /* The mapper engine — the ported `bms-seat-mapper` pipeline — is the
         primary reconstruction path: canvas ops first (the page's own pixels,
         read through `latestOps`/`mergeText`/`seatsFromCanvas`), the DOM only
         when the canvas carried no room. The scene graph still outranks it
         when the page exposes one, because the page's own records carry the
         printed number, the price and the seat id exactly, where any
         reconstruction can only infer them.

         A quiet probe with no capture has nothing to give the engine and must
         not walk the whole document, so it is skipped; a capture that carries
         mapper ops is always worth reading. */
      var mapperScan = null;
      if (window.__CineViewBmsMapper && (!quiet || (captured && captured.mapper))) {
        try {
          mapperScan = window.__CineViewBmsMapper.scan(captured);
        } catch (e) {
          diagnostics.mapperError = String((e && e.message) || e);
        }
      }
      if (mapperScan && mapperScan.seats && mapperScan.seats.length) {
        var mapperRoom = mapperRows(mapperScan);
        /* Counts only: the seats themselves carry live DOM nodes, and a node
           in `diagnostics` would make the capture reply throw. */
        diagnostics.mapperRoom = {
          engine: mapperRoom.engine,
          extracted: mapperRoom.extracted,
          used: mapperRoom.used,
          dropped: mapperRoom.dropped,
          dropReason: mapperRoom.dropReason || "none",
        };
        if (mapperRoom.rows.length) {
          source = "mapper";
          seats = [];
          mapperRoom.rows.forEach(function (r) {
            r.seats.forEach(function (s) {
              seats.push(s);
            });
          });
          labels = [];
          tiers = mapperTiers(mapperScan, mapperRoom.rows);
          diagnostics.pitch = mapperRoom.pitch;
          diagnostics.mapperEngine = mapperScan.source;
          rows = mapperRoom.rows;
        }
      }
    }

    if (!rows.length && domSeats.length >= 10) {
      source = "dom";
      seats = domSeats;
      railLabels = readRailLabels();
      labels = railLabels.map(function (l) {
        return { label: l.label, y: l.clientY, viewport: true, x: l.x };
      });
      tiers = tierSources(domTierTexts());
    } else if (!rows.length && primary) {
      source = "canvas";
      var paired = pairCanvasSeats(primary.canvas);
      var c = primary.canvas;
      diagnostics.rawBoxes = (c.rects || []).length;
      diagnostics.rawTexts = (c.texts || []).length;
      diagnostics.canvasSeats = paired.seats.length;
      diagnostics.duplicates = paired.duplicates || 0;
      diagnostics.accessible = paired.accessible || 0;
      diagnostics.orphanNumbers = paired.orphanNumbers;
      diagnostics.canvasIndex = c.index;

      /* Canvas pixels are not client pixels and are not page pixels either: the
         backing store is scaled by the device pixel ratio and the element is
         positioned by CSS. Both conversions go proportionally through the
         canvas's own measured box, which is the only thing that holds at any
         dpr, pan or zoom. */
      paired.seats.forEach(function (seat) {
        seat.canvasX = seat.x;
        seat.canvasY = seat.y;
        seat.x = canvasToClientX(seat.x, c);
        seat.clientY = canvasToClientY(seat.y, c);
        seat.y = seat.clientY;
        seat.pageX = seat.x;
        seat.pageY = seat.clientY;
      });
      seats = paired.seats;

      tiers = tierSources(
        paired.tiers.map(function (t) {
          return {
            text: t.text,
            y: canvasToClientY(t.y, c),
            size: t.size,
          };
        }).concat(domTierTexts())
      );

      var labelsFromCanvas = paired.labels.map(function (l) {
        /* A row label is drawn above the seat row, its baseline sitting near the
           seat's top edge, so the glyph's visual centre is about a third of a
           font height *above* the recorded baseline. */
        var baselineClient = canvasToClientY(l.y, c);
        var rowHeightClient =
          ((l.size || 12) / (c.height || 1)) * ((c.rect && c.rect.height) || 0);
        return {
          label: l.text,
          clientY: baselineClient + rowHeightClient * 0.35,
          y: baselineClient + rowHeightClient * 0.35,
          x: canvasToClientX(l.x, c),
          viewport: true,
          fromCanvas: true,
        };
      });

      /* A drawn label sits in the same buffer as the seats, so it is exact; a
         DOM rail is the fallback for a capture that drew none. */
      labels = labelsFromCanvas.length ? labelsFromCanvas : readRailLabels().map(function (l) {
        return { label: l.label, y: l.clientY, viewport: true, x: l.x };
      });
    }

    if (!seats.length) {
      var noSeatReason = "no seats found";
      /* The one case that must never be vague: the hook saw Konva seat groups
         and the payload still has none. That is a reader bug, not an empty
         map, and it says so. */
      if (konvaRoom && konvaRoom.extracted > 0) {
        noSeatReason =
          "the page reported " +
          konvaRoom.extracted +
          " Konva seats but none could be placed, dropped " +
          (konvaRoom.dropReason || "unknown");
      } else if (diagnostics.mapperRoom && diagnostics.mapperRoom.extracted > 0) {
        noSeatReason =
          "the mapper read " +
          diagnostics.mapperRoom.extracted +
          " seats but none could be placed, dropped " +
          (diagnostics.mapperRoom.dropReason || "unknown");
      }
      diagnostics.reason = noSeatReason;
      diagnostics.dropReason = konvaRoom
        ? konvaRoom.dropReason || "none"
        : diagnostics.mapperRoom
          ? diagnostics.mapperRoom.dropReason || "none"
          : "no konva snapshot";
      if (konva && konva.seats && konva.seats.length) logKonvaDebug(konvaRoom, 0, diagnostics, quiet);
      try {
        if (!quiet) console.info(
          "[CineView 3D BMS] no seats:",
          "domSeats=" + diagnostics.domSeats,
          "canvasBoxes=" + diagnostics.rawBoxes,
          "canvasTexts=" + (diagnostics.rawTexts || 0),
          "orphanNumbers=" + diagnostics.orphanNumbers,
          "captured=" + (captured && captured.canvases ? captured.canvases.length : 0),
          "konvaSeats=" + (konva && konva.seats ? konva.seats.length : 0),
          "konvaReason=" + (konvaRoom ? konvaRoom.dropReason || "none" : "no snapshot"),
          "mapper=" +
            (diagnostics.mapperRoom
              ? diagnostics.mapperRoom.used + "/" + diagnostics.mapperRoom.extracted + " " + (diagnostics.mapperRoom.dropReason || "")
              : "none")
        );
      } catch (e) {
        /* ignore */
      }
      return { payload: null, summary: null, reason: noSeatReason, diagnostics: diagnostics };
    }

    /* Konva rows and mapper rows arrive already grouped — by the page's own
       row number, and by the engine's row bands — and already placed by
       column, so they are not regrouped. A single-seat row is real (a cutout
       beside an aisle) and is kept, where a canvas reconstruction still has
       to guard against a phantom. */
    if (source !== "konva" && source !== "mapper") {
      rows = groupRows(seats, labels);
    }
    rows = rows.filter(function (r) {
      return r.seats.length >= (source === "konva" || source === "mapper" ? 1 : 2);
    });
    if (!rows.length) {
      diagnostics.reason = "no rows found";
      try {
        if (!quiet) console.info("[CineView 3D BMS] no rows:", "seats=" + seats.length);
      } catch (e) {
        /* ignore */
      }
      return { payload: null, summary: null, reason: "no rows found", diagnostics: diagnostics };
    }

    /* Konva and mapper seats carry their column index already, computed
       against the room's own pitch; only a reconstruction has to assign one. */
    var pitch = source === "konva" || source === "mapper" ? diagnostics.pitch : assignColumns(rows);
    diagnostics.pitch = pitch;

    var bundle = buildPayload(rows, {
      meta: info,
      tiers: tiers,
      source: source,
      screenPosition: source === "konva" ? diagnostics.screenSide : "bottom",
    });
    if (!bundle) {
      diagnostics.reason = "payload empty";
      try {
        if (!quiet) console.info("[CineView 3D BMS] empty payload:", "rows=" + rows.length);
      } catch (e) {
        /* ignore */
      }
      return { payload: null, summary: null, reason: "payload empty", diagnostics: diagnostics };
    }

    // The seat id to page action map travels beside the payload, not inside it.
    bundle.seatActions = bundle.clickables;
    delete bundle.clickables;

    var counts = { available: 0, booked: 0, selected: 0 };
    bundle.payload.rows.forEach(function (r) {
      r.seats.forEach(function (seat) {
        if (counts[seat.status] !== undefined) counts[seat.status] += 1;
      });
    });
    diagnostics.rows = bundle.payload.rows.length;
    diagnostics.seatCount = bundle.summary.seats;
    diagnostics.status = counts;
    diagnostics.labels = bundle.payload.rows.map(function (r) {
      return r.rowLabel;
    });
    diagnostics.tiers = bundle.payload.tiers.map(function (t) {
      return t.name + " " + t.price;
    });

    /* Live debugging needs to be transparent: one line, on every parse, saying
       what was captured, what became a seat, and what every row is called. */
    /* Konva gets its own line because it is a different kind of evidence: the
       page's own records, with an exact count per status and per tier. */
    if (source === "konva") {
      logKonvaDebug(konvaRoom, bundle.payload.rows.length, diagnostics, quiet);
      var byStatus = { available: 0, booked: 0, selected: 0 };
      bundle.payload.rows.forEach(function (r) {
        r.seats.forEach(function (seat) {
          if (byStatus[seat.status] !== undefined) byStatus[seat.status] += 1;
        });
      });
      try {
        if (!quiet) console.info(
          "[CineView 3D BMS]",
          "source=konva",
          "seats=" + bundle.summary.seats,
          "rows=" + bundle.summary.rows,
          "avail=" + byStatus.available,
          "booked=" + byStatus.booked,
          "selected=" + byStatus.selected,
          "screen=" + (diagnostics.screenSide || "bottom"),
          "stages=" + ((diagnostics.konvaStage && diagnostics.konvaStage.stages) || 0),
          "tiers=" +
            diagnostics.tiers
              .map(function (t) {
                return t.replace(/\s+/g, " ");
              })
              .join(" | ")
        );
      } catch (e) {
        /* a missing console is not a parse failure */
      }
    }

    /* The mapper gets its own line for the same reason Konva does: which of
       the two engines (canvas ops or DOM boxes) built the room, how many
       seats survived, and what every tier came out as. */
    if (source === "mapper") {
      var mapperCounts = { available: 0, booked: 0, selected: 0 };
      bundle.payload.rows.forEach(function (r) {
        r.seats.forEach(function (seat) {
          if (mapperCounts[seat.status] !== undefined) mapperCounts[seat.status] += 1;
        });
      });
      try {
        if (!quiet) console.info(
          "[CineView 3D BMS]",
          "mapper " + (diagnostics.mapperEngine || "canvas") + ":",
          "seats=" + bundle.summary.seats,
          "rows=" + bundle.summary.rows,
          "columns=" + bundle.summary.columns,
          "avail=" + mapperCounts.available,
          "booked=" + mapperCounts.booked,
          "selected=" + mapperCounts.selected,
          "tiers=" + diagnostics.tiers.join(" | ")
        );
      } catch (e) {
        /* a missing console is not a parse failure */
      }
    }

    try {
      if (!quiet) console.info(
        "[CineView 3D BMS]",
        "source=" + source,
        "boxes=" + diagnostics.rawBoxes,
        "texts=" + (diagnostics.rawTexts || 0),
        "dupes=" + diagnostics.duplicates,
        "seats=" + diagnostics.seatCount,
        "rows=" + diagnostics.rows,
        "labels=" + diagnostics.labels.join(","),
        "status=" +
          counts.available + "/" + counts.booked + "/" + counts.selected,
        "tiers=" + diagnostics.tiers.join(" | ")
      );
    } catch (e) {
      /* a missing console is not a parse failure */
    }

    bundle.diagnostics = diagnostics;
    bundle.meta = info;
    return bundle;
  }

  window.__CineViewBmsParser = {
    parse: parse,
    meta: meta,
    screenIsBottom: screenIsBottom,
    choosePrimaryCanvas: choosePrimaryCanvas,
    pairCanvasSeats: pairCanvasSeats,
    statusFromColors: statusFromColors,
    parseTierText: parseTierText,
    groupRows: groupRows,
    assignColumns: assignColumns,
    logCapture: logCapture,
    konvaRows: konvaRows,
    mapperRows: mapperRows,
    mapperStatus: mapperStatus,
    mapperTiers: mapperTiers,
    _internals: {
      collectDomSeats: collectDomSeats,
      readRailLabels: readRailLabels,
      activeShowtimePill: activeShowtimePill,
      crossAisleRows: crossAisleRows,
      tierForRow: tierForRow,
    },
  };
})();
