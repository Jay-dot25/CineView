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

  /** Selected: solid green, with a clearly higher green channel than r and b. */
  function isSelectedGreen(c) {
    if (!opaque(c)) return false;
    return c[1] > c[0] + 25 && c[1] > c[2] + 25 && lum(c) < 200;
  }

  /** Available: green or amber border on a light fill. */
  function isGreenBorder(c) {
    return !!c && c[1] > c[0] + 20 && c[1] > c[2] + 20;
  }

  /** `Bestseller`: the amber border BookMyShow puts on a hot seat. */
  function isAmberBorder(c) {
    return !!c && c[0] > 180 && c[1] > 120 && c[2] < 110;
  }

  /** Sold: a light grey solid, all three channels together and mid to light. */
  function isSoldGrey(c) {
    if (!opaque(c)) return false;
    var max = Math.max(c[0], c[1], c[2]);
    var min = Math.min(c[0], c[1], c[2]);
    if (max - min > 24) return false;
    var l = lum(c);
    return l >= 160 && l <= 240;
  }

  function isLightFill(c) {
    return !!c && lum(c) > 235;
  }

  /**
   * Status for one seat box.
   *
   * Order matters: sold is tested before available, because a sold seat is also
   * a light box, and an available seat is *white with a coloured hairline*, which
   * a naive "is it light" test would also call sold.
   */
  function statusFromColors(fill, stroke) {
    var f = rgb(fill);
    var s = rgb(stroke);
    if (isSelectedGreen(f)) return "selected";
    if (isSoldGrey(f) && !isGreenBorder(s) && !isAmberBorder(s)) return "booked";
    if (isGreenBorder(s) || isAmberBorder(s)) return "available";
    if (isLightFill(f)) return "available";
    // A grey fill with a bright number on top, as some builds paint it.
    if (isSoldGrey(f)) return "booked";
    return "available";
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
  function inside(point, box, slack) {
    var pad = slack === undefined ? 2 : slack;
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
    // A District-style tile is about 2.1 font heights; allow a generous window.
    var minSide = Math.max(6, fontMedian * 1.1);
    var maxSide = Math.max(24, fontMedian * 4.5);

    var squareBoxes = boxes.filter(function (b) {
      return nearSquare(b, 1.45) && Math.min(b.w, b.h) >= minSide && Math.max(b.w, b.h) <= maxSide;
    });
    var pool = squareBoxes.length >= 10 ? squareBoxes : boxes;

    var seats = [];
    var orphanNumbers = 0;
    for (var i = 0; i < numbers.length; i++) {
      var n = numbers[i];
      var point = { x: n.x, y: n.y - (n.size || 12) * 0.32 };
      var best = null;
      var bestArea = Infinity;
      for (var b = 0; b < pool.length; b++) {
        var box = pool[b];
        if (!inside(point, box, 3)) continue;
        var area = box.w * box.h;
        if (area < bestArea) {
          bestArea = area;
          best = box;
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
        status: statusFromColors(best.fill, best.stroke),
        source: "canvas",
      });
    }

    return {
      seats: seats,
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
        status: statusFromColors(fill, stroke),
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
      out.push({ label: t, x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height });
    }
    return out;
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

    rows.forEach(function (r, idx) {
      r.label = null;
      // The rail wins: a printed label is a fact, an inferred one is a guess.
      var best = null;
      var bestDy = Infinity;
      for (var l = 0; l < labels.length; l++) {
        var dy = Math.abs(labels[l].y - r.y);
        if (dy < bestDy && dy <= Math.max(12, r.seats[0].h * 1.1)) {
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

    // Two rows can resolve to the same label when the rail is missing; keep the
    // first and disambiguate the rest, so a seat id is never shared.
    var seen = Object.create(null);
    rows.forEach(function (r) {
      if (!seen[r.label]) {
        seen[r.label] = 1;
        return;
      }
      seen[r.label] += 1;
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

  function tierSources(tierTexts) {
    return (tierTexts || [])
      .map(function (t) {
        var parsed = parseTierText(t.text || t);
        return { y: t.y, name: parsed.name, price: parsed.price };
      })
      .filter(function (t) {
        return t.name;
      })
      .sort(function (a, b) {
        return a.y - b.y;
      });
  }

  /** The tier whose header is the closest one above this row. */
  function tierForRow(row, tiers) {
    var chosen = null;
    for (var i = 0; i < tiers.length; i++) {
      if (tiers[i].y <= row.y + 4) chosen = tiers[i];
    }
    if (!chosen && tiers.length) chosen = tiers[0];
    return chosen || { name: "Standard", price: 0 };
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

    return {
      movieTitle: title || "Seat map",
      theatreInfo: subtitle || [time, theatre].filter(Boolean).join(" at "),
      theatreName: theatre || "",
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
      var key = "bms-" + label + "-" + number;
      try {
        seat.el.setAttribute("data-cineview-seat", key);
      } catch (e) {
        /* ignore */
      }
      return key;
    }
    // Canvas seats have no element: the key is the id, and the click goes back
    // through the canvas at this seat's stored centre.
    return "bms-" + label + "-" + number;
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
    var ordered = rowsBackToFront.slice().reverse();
    var outRows = [];
    var tierMap = new Map();
    var clickables = {};

    ordered.forEach(function (r, idx) {
      var tier = tierForRow(r, tiers);
      var seatsOut = [];
      r.seats.forEach(function (s) {
        var number = s.number;
        var id = r.label + "-" + number;
        var key = domKeyFor(s, r.label, number);
        if (s.source === "canvas") {
          // Remember where on the page this seat lives, so a click in 3D can be
          // dispatched at the right point on the canvas.
          clickables[id] = { kind: "canvas", x: s.pageX, y: s.pageY };
        } else {
          clickables[id] = { kind: "dom", key: key };
        }
        seatsOut.push({
          id: id,
          label: String(number),
          colIndex: s.colIndex === undefined ? 0 : s.colIndex,
          status: s.status,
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
        screenPosition: "bottom",
        screenName: info.screenName || info.movieTitle,
        sourceUrl: location.href,
        theatreName: info.theatreName,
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
  /* 9. Parse                                                            */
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
    var info = meta();

    var domSeats = collectDomSeats();
    var primary = choosePrimaryCanvas(captured);
    var railLabels = readRailLabels();
    var domLabels = railLabels;

    var seats = [];
    var source = "dom";
    var tiers = [];
    var diagnostics = { domSeats: domSeats.length, canvasSeats: 0, orphanNumbers: 0 };

    if (domSeats.length >= 10) {
      seats = domSeats;
      tiers = tierSources(
        toArray(document.querySelectorAll("[class*='tier' i], [class*='price' i]")).map(function (el) {
          var b = boxOf(el);
          return { text: textOf(el), y: b.top + b.height / 2 };
        })
      );
    } else if (primary) {
      source = "canvas";
      var paired = pairCanvasSeats(primary.canvas);
      diagnostics.canvasSeats = paired.seats.length;
      diagnostics.orphanNumbers = paired.orphanNumbers;
      // Canvas coordinates are pixels; turn them into page coordinates so the
      // row grouping can compare them against the DOM rail's own boxes.
      var c = primary.canvas;
      var rect = c.rect || { left: 0, top: 0 };
      var sx = c.scaleX || 1;
      var sy = c.scaleY || 1;
      paired.seats.forEach(function (s) {
        // Keep the canvas coordinates for reference, but work in page
        // coordinates from here on: the row label rail is a DOM element
        // positioned in page space, and comparing the two spaces would put
        // every row half a row off.
        s.canvasX = s.x;
        s.canvasY = s.y;
        s.x = (rect.left || 0) + s.x / sx;
        s.y = (rect.top || 0) + s.y / sy;
        s.pageX = s.x;
        s.pageY = s.y;
      });
      seats = paired.seats;
      tiers = tierSources(
        paired.tiers.map(function (t) {
          // The tier header's y is a canvas coordinate; the rows are in page
          // coordinates, so the header has to be converted the same way.
          return { text: t.text, y: (rect.top || 0) + t.y / sy };
        })
      );
      var labelsFromCanvas = paired.labels.map(function (l) {
        return {
          label: l.text,
          y: (rect.top || 0) + (l.y - (l.size || 12) * 0.32) / sy,
          x: (rect.left || 0) + l.x / sx,
        };
      });
      /* Canvas labels share the seats' own coordinate space, so they are exact
         by construction. The DOM rail is only a fallback: it is laid out by the
         page's own CSS, which may scroll independently of the canvas. */
      if (labelsFromCanvas.length) railLabels = labelsFromCanvas;
      // A canvas capture is not a layout measurement in the DOM sense; it is
      // exact geometry, so it counts as measured.
      diagnostics.canvasIndex = c.index;
    }

    if (!seats.length) {
      return { payload: null, summary: null, reason: "no seats found", diagnostics: diagnostics };
    }

    var rows = groupRows(seats, railLabels);
    rows = rows.filter(function (r) {
      return r.seats.length >= 2;
    });
    if (!rows.length) {
      return { payload: null, summary: null, reason: "no rows found", diagnostics: diagnostics };
    }

    var pitch = assignColumns(rows);
    diagnostics.pitch = pitch;

    var bundle = buildPayload(rows, { meta: info, tiers: tiers, source: source });
    if (!bundle) {
      return { payload: null, summary: null, reason: "payload empty", diagnostics: diagnostics };
    }

    // The seat id to page action map travels beside the payload, not inside it.
    bundle.seatActions = bundle.clickables;
    delete bundle.clickables;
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
    _internals: {
      collectDomSeats: collectDomSeats,
      readRailLabels: readRailLabels,
      activeShowtimePill: activeShowtimePill,
      crossAisleRows: crossAisleRows,
    },
  };
})();
