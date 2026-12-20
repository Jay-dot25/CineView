/**
 * ---------------------------------------------------------------------------
 * CineView 3D: BookMyShow mapper engine (isolated world)
 * ---------------------------------------------------------------------------
 * The extraction half of the standalone reference extension
 * (`bms-seat-mapper/content.js`), ported as one pipeline and stripped of the
 * standalone's panel, exports and storage sugar. It turns two kinds of
 * evidence into seats:
 *
 *   • canvas ops — recorded by `bmsMapperHook.js` in the main world and
 *     carried over by `bmsCanvasHook.capture()` as `captured.mapper`:
 *     `latestOps` keeps only the most recent drawing burst, `mergeText` glues
 *     the page's one-glyph-at-a-time numbers back together, `seatsFromCanvas`
 *     pairs each number with the smallest box containing it, and `canvasScan`
 *     picks the canvas that was painted last with at least 15 numbers on it;
 *   • the DOM — `detectShape` (many same-tag, same-size small boxes) or
 *     `detectText` (digit leaves climbed to their seat box), then `build`.
 *
 * Both paths finish in `layout`: rows are bands of vertical centres, the
 * column pitch comes from the seats themselves so a vertical aisle survives as
 * missing columns, row labels are the printed letters left of the room, and
 * each row carries the tier header printed above it.
 *
 * Output is the mapper's own seat shape — `{ref, rowIdx, colIdx, rowLabel,
 * tier, label, status, x, y}` with status in `available | sold | selected |
 * unknown` — plus the row labels and tier headers the layout used.
 * `bmsParser.mapperRows()` adapts that into CineView's `/embed` contract.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  if (window.__CineViewBmsMapper) return;

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function median(a) {
    if (!a || !a.length) return 0;
    var s = a.slice().sort(function (x, y) {
      return x - y;
    });
    return s[Math.floor(s.length / 2)];
  }

  function ok(r) {
    return !!r && r.width > 0 && r.height > 0;
  }

  /**
   * A bounding box, or null.
   *
   * The reference hook lets a throwing `getBoundingClientRect` abort a whole
   * scan; a half-mocked page (or one element with a detached node) must only
   * lose that element, never the room.
   */
  function rectOf(el) {
    try {
      return el.getBoundingClientRect();
    } catch (e) {
      return null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Contexts: the document plus any open shadow roots                   */
  /* ------------------------------------------------------------------ */

  function contexts() {
    var out = [{ root: document }];
    function walk(root) {
      var all = root.querySelectorAll("*");
      for (var i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) {
          out.push({ root: all[i].shadowRoot });
          walk(all[i].shadowRoot);
        }
      }
    }
    try {
      walk(document);
    } catch (e) {
      /* a page that cannot be walked still has its document */
    }
    return out;
  }

  /** Keep only the outermost elements: a seat inside a seat is not two seats. */
  function dedupe(els) {
    var set = new Set(els);
    return els.filter(function (e) {
      var p = e.parentElement;
      while (p) {
        if (set.has(p)) return false;
        p = p.parentElement;
      }
      return true;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Detection A: many same-tag, same-size small boxes                   */
  /* ------------------------------------------------------------------ */

  function detectShape(c, stats) {
    var byTag = new Map();
    var all;
    try {
      all = c.root.querySelectorAll("*");
    } catch (e) {
      return [];
    }
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var r = rectOf(el);
      if (!ok(r) || r.width < 6 || r.width > 70 || r.height < 6 || r.height > 70) continue;
      var ar = r.width / r.height;
      if (ar < 0.5 || ar > 2) continue;
      if (el.children.length > 8) continue;
      if (!byTag.has(el.tagName)) byTag.set(el.tagName, []);
      byTag.get(el.tagName).push({ el: el, w: r.width, h: r.height });
    }
    var best = [];
    byTag.forEach(function (items) {
      var seen = new Set();
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        var key = Math.round(it.w) + "x" + Math.round(it.h);
        if (seen.has(key)) continue;
        seen.add(key);
        var m = items.filter(function (o) {
          return Math.abs(o.w - it.w) <= 2 && Math.abs(o.h - it.h) <= 2;
        });
        if (stats) stats.push([it.el.tagName + " " + key, m.length]);
        if (m.length > best.length) best = m;
      }
    });
    best = dedupe(
      best.map(function (m) {
        return m.el;
      })
    );
    return best.length >= 15 ? best : [];
  }

  /* ------------------------------------------------------------------ */
  /* Detection B: seat numbers, climb to the seat box                    */
  /* ------------------------------------------------------------------ */

  function detectText(c, stats) {
    var items = [];
    var all;
    try {
      all = c.root.querySelectorAll("*");
    } catch (e) {
      return [];
    }
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length) continue;
      if (!/^\d{1,2}$/.test(String(el.textContent || "").trim())) continue;
      var r = rectOf(el);
      if (!ok(r) || r.width > 30) continue;
      var box = el;
      var p = el.parentElement;
      while (p) {
        var pr = rectOf(p);
        if (!pr || pr.width > 30 || pr.height > 30 || pr.width < r.width - 1) break;
        box = p;
        r = pr;
        p = p.parentElement;
      }
      items.push({ el: box, w: r.width, h: r.height });
    }
    if (stats) stats.push(["digit-leaf boxes", items.length]);
    var best = [];
    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      var m = items.filter(function (o) {
        return o.el.tagName === it.el.tagName && Math.abs(o.w - it.w) <= 2 && Math.abs(o.h - it.h) <= 2;
      });
      if (m.length > best.length) best = m;
    }
    var seen = new Set();
    best = dedupe(
      best
        .map(function (m) {
          return m.el;
        })
        .filter(function (el2) {
          if (seen.has(el2)) return false;
          seen.add(el2);
          return true;
        })
    );
    return best.length >= 15 ? best : [];
  }

  /* ------------------------------------------------------------------ */
  /* Status                                                              */
  /* ------------------------------------------------------------------ */

  function rgb(s) {
    var m = String(s || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
    return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
  }

  function greenish(c) {
    return !!c && c.a > 0.3 && c.g > c.r + 25 && c.g > c.b + 25;
  }

  function greyish(c) {
    return !!c && c.a > 0.3 && Math.abs(c.r - c.g) < 12 && Math.abs(c.g - c.b) < 12 && c.r > 120 && c.r < 245;
  }

  /** The status of a DOM seat, from its marks and its computed colours. */
  function statusOf(el) {
    var cn = el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || "";
    var t =
      cn +
      " " +
      (el.getAttribute("aria-label") || "") +
      " " +
      (el.getAttribute("title") || "") +
      " " +
      (el.getAttribute("data-status") || "");
    if (/sold|unavail|booked|taken|blocked|reserved/i.test(t)) return "sold";
    if (/selected|chosen/i.test(t)) return "selected";
    if (/\bavail|free\b/i.test(t)) return "available";
    var cs = null;
    try {
      cs = window.getComputedStyle(el);
    } catch (e) {
      cs = null;
    }
    if (!cs) return "unknown";
    var bg = rgb(cs.backgroundColor);
    var bd = rgb(cs.borderTopColor);
    var bw = parseFloat(cs.borderTopWidth) > 0;
    if (greenish(bg)) return "selected";
    if (bw && greenish(bd)) return "available";
    if (greyish(bg) || (bw && greyish(bd))) return "sold";
    // Sold seats on BookMyShow are often a faint fill with no border.
    if (bg && bg.a > 0.3 && bg.r > 200 && Math.abs(bg.r - bg.g) < 10) return "sold";
    return "unknown";
  }

  /**
   * Normalise any colour string to `{r,g,b,a}`.
   *
   * The reference resolves named colours ("green", "white") by painting them
   * into a probe canvas and reading the normalised value back. Without a real
   * canvas implementation the plain `rgb()` parse is the best available
   * answer, and `rgb()` strings — what BookMyShow and the fixtures draw with —
   * need no probe at all.
   */
  function norm(c) {
    if (!c) return null;
    try {
      var probe = document.createElement("canvas");
      var cx = probe && probe.getContext && probe.getContext("2d");
      if (cx) {
        cx.fillStyle = "#000000";
        cx.fillStyle = c;
        var v = cx.fillStyle;
        if (typeof v === "string" && v[0] === "#") {
          var n = parseInt(v.slice(1), 16);
          return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
        }
        var parsed = rgb(v);
        if (parsed) return parsed;
      }
    } catch (e) {
      /* fall through to the plain parse */
    }
    return rgb(c);
  }

  /**
   * The status of a canvas seat from the colours it was drawn with.
   *
   * `sh` is the seat's shape op, `n` its number op (a seat can print the state
   * in the glyph instead of the box).
   */
  function canvasStatus(sh, n) {
    var fc = sh && sh.f ? norm(sh.f) : null;
    var sk = sh && sh.s ? norm(sh.s) : null;
    var tc = n && n.f ? norm(n.f) : null;
    var ga = Math.min(sh && sh.ga !== undefined ? sh.ga : 1, n && n.ga !== undefined ? n.ga : 1);
    if (fc && fc.a > 0.5 && greenish(fc)) return "selected";
    if (fc && fc.a > 0.3 && (greyish(fc) || (fc.r > 200 && fc.r < 250 && Math.abs(fc.r - fc.g) < 10))) return "sold";
    if (ga < 0.7) return "sold";
    if (greenish(sk) || greenish(tc)) return "available";
    if (greyish(tc)) return "sold";
    if (sk && sk.a > 0.3 && !greyish(sk) && (!fc || fc.a < 0.3 || fc.r > 240)) return "available";
    return "unknown";
  }

  /* ------------------------------------------------------------------ */
  /* Geometry and layout                                                 */
  /* ------------------------------------------------------------------ */

  /** The column/row pitch: the median of the gaps that look like one step. */
  function pitch(vals, unit) {
    /* Sorted raw coordinates, not rounded ones. Rounding first turns a 19.5px
       client-space step into alternating 19/20 gaps whose median tips to 20,
       and every column past the first few then drifts off its true index.
       Exact duplicates (the same seat drawn twice) diff to 0 and sub-pixel
       jitter diffs to well under half a unit — both already fall outside the
       step window below, so no dedupe pass is needed. */
    var u = vals.slice().sort(function (a, b) {
      return a - b;
    });
    var diffs = [];
    for (var i = 1; i < u.length; i++) {
      var d = u[i] - u[i - 1];
      if (d >= unit * 0.5 && d < unit * 1.7) diffs.push(d);
    }
    return median(diffs) || unit * 1.2;
  }

  /** Leaf texts with a client-space centre, matching `getBoundingClientRect`. */
  function leafTexts(c, test) {
    var out = [];
    var all;
    try {
      all = c.root.querySelectorAll("*");
    } catch (e) {
      return out;
    }
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length) continue;
      var t = String(el.textContent || "").trim();
      if (!t || !test(t)) continue;
      var r = rectOf(el);
      if (!ok(r)) continue;
      out.push({ el: el, t: t, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
    }
    return out;
  }

  /**
   * Place detected seats into rows and columns.
   *
   * `items` are `{cx, cy, label, status, ref}` in client space; `rowLabels`
   * and `tiers` are printed captions `{t, cx, cy}`. Every emitted seat also
   * carries its `x`/`y` centre, which the parser needs for cross-aisle gaps,
   * and `accessible`, set when the seat printed no number (a wheelchair space
   * is drawn as a box with an icon, never a digit).
   */
  function layout(items, rowLabels, tiers, mw, mh) {
    if (!items.length) return [];
    var px = pitch(
      items.map(function (i) {
        return i.cx;
      }),
      mw
    );
    var sorted = items.slice().sort(function (a, b) {
      return a.cy - b.cy;
    });
    var rows = [];
    for (var i = 0; i < sorted.length; i++) {
      var it = sorted[i];
      var last = rows[rows.length - 1];
      if (last && Math.abs(it.cy - last.y) < mh * 0.5) {
        last.items.push(it);
        last.y = (last.y * (last.items.length - 1) + it.cy) / last.items.length;
      } else {
        rows.push({ y: it.cy, items: [it] });
      }
    }
    var py = pitch(
      rows.map(function (r) {
        return r.y;
      }),
      mh
    );
    var minX = Infinity;
    for (var q = 0; q < items.length; q++) if (items[q].cx < minX) minX = items[q].cx;
    var minY = rows[0].y;
    var labels = rowLabels.filter(function (x) {
      return x.cx < minX;
    });
    tiers = (tiers || []).slice().sort(function (a, b) {
      return a.cy - b.cy;
    });
    var out = [];
    rows.forEach(function (row, ri) {
      row.items.sort(function (a, b) {
        return a.cx - b.cx;
      });
      var lab = labels
        .filter(function (x) {
          return Math.abs(x.cy - row.y) < mh * 0.6;
        })
        .sort(function (a, b) {
          return (
            (Math.abs(a.cy - row.y) + (a.dom ? mh * 0.25 : 0)) - (Math.abs(b.cy - row.y) + (b.dom ? mh * 0.25 : 0))
          );
        })[0];
      var tier = "";
      for (var t = 0; t < tiers.length; t++) if (tiers[t].cy <= row.y) tier = tiers[t].t;
      else break;
      var rIdx = Math.round((row.y - minY) / py);
      row.items.forEach(function (item) {
        out.push({
          ref: item.ref,
          rowIdx: rIdx,
          colIdx: Math.round((item.cx - minX) / px),
          rowLabel: lab ? lab.t : "R" + (ri + 1),
          tier: tier,
          label: item.label,
          status: item.status,
          accessible: item.accessible === true,
          x: item.cx,
          y: item.cy,
        });
      });
    });
    return out;
  }

  /**
   * Seats from detected elements.
   *
   * Returns `{seats, rowLabels, tiers}`: the layout already knows which
   * printed letter belongs to which row, and the parser still needs the tier
   * headers themselves to price the bands.
   */
  function build(els, c) {
    var rs = [];
    for (var i = 0; i < els.length; i++) {
      var r = rectOf(els[i]);
      if (ok(r)) rs.push({ el: els[i], r: r });
    }
    if (!rs.length) return { seats: [], rowLabels: [], tiers: [] };
    var mw = median(
      rs.map(function (i) {
        return i.r.width;
      })
    );
    var mh = median(
      rs.map(function (i) {
        return i.r.height;
      })
    );
    var items = rs.map(function (i) {
      var label = String(i.el.textContent || "").trim().slice(0, 4);
      return {
        cx: i.r.left + i.r.width / 2,
        cy: i.r.top + i.r.height / 2,
        label: label,
        status: statusOf(i.el),
        accessible: !label,
        ref: { el: i.el },
      };
    });
    var seatSet = new Set(els);
    function notSeatText(e) {
      return !seatSet.has(e) && (!e.parentElement || !seatSet.has(e.parentElement));
    }
    var rowLabels = leafTexts(c, function (t) {
      return /^[A-Za-z]{1,3}$/.test(t);
    }).filter(function (x) {
      return notSeatText(x.el);
    });
    var tiers = leafTexts(c, function (t) {
      return /(₹|Rs\.?)\s*\d/.test(t) && t.length < 40;
    }).filter(function (x) {
      return notSeatText(x.el);
    });
    return { seats: layout(items, rowLabels, tiers, mw, mh), rowLabels: rowLabels, tiers: tiers };
  }

  /* ------------------------------------------------------------------ */
  /* Canvas pipeline                                                     */
  /* ------------------------------------------------------------------ */

  /** Glyph centre from a baseline point, per the recorded baseline. */
  function adj(o) {
    var fs = o.fs || 10;
    var b = o.b;
    return o.y + fs * (b === "middle" ? 0 : b === "top" ? 0.5 : b === "bottom" ? -0.5 : b === "hanging" ? 0.4 : -0.35);
  }

  function isNum(o) {
    return o.k === "t" && /^\d{1,2}$/.test(String(o.t).trim());
  }

  /* A price-led caption is a tier header. The reference extension required a
     letter immediately after the price, which silently drops BookMyShow's own
     `₹330 3D GOLD` — a digit sits between the price and the name — and with
     it every price in the room. Any `₹<digits>` caption is the header; the
     parser's `parseTierText` is what splits the price from the name. */
  var TIER_RE = /^(?:₹|Rs\.?)\s*\d/i;

  /**
   * Keep only the most recent drawing burst(s).
   *
   * A page that redraws or switches screens must not mix the old layout with
   * the new one: bursts are split at a 150 ms gap and consumed from the newest
   * backwards until at least 15 seat numbers are in hand.
   */
  function latestOps(ops) {
    var bursts = [];
    var cur = [];
    var lastT = null;
    for (var i = 0; i < ops.length; i++) {
      var o = ops[i];
      if (lastT !== null && o.T - lastT > 150) {
        bursts.push(cur);
        cur = [];
      }
      cur.push(o);
      lastT = o.T;
    }
    if (cur.length) bursts.push(cur);
    var out = [];
    var digits = 0;
    for (var b = bursts.length - 1; b >= 0; b--) {
      out = bursts[b].concat(out);
      for (var d = 0; d < bursts[b].length; d++) if (isNum(bursts[b][d])) digits++;
      if (digits >= 15) break;
    }
    return {
      ops: out,
      last: ops.length ? ops[ops.length - 1].T : 0,
      start: out.length ? out[0].T : 0,
    };
  }

  /**
   * Glue the page's one-glyph-at-a-time text back into words.
   *
   * BookMyShow paints "17" as two `fillText` calls ("1" then "7"); neighbours
   * on the same line, same size, within one glyph width are one string again.
   */
  function mergeText(ops) {
    var out = [];
    var cur = null;
    var prev = null;
    var firstX = 0;
    for (var i = 0; i < ops.length; i++) {
      var o = ops[i];
      var fs = o.fs || 10;
      var joins =
        o.k === "t" &&
        cur &&
        prev &&
        prev.k === "t" &&
        Math.abs(o.y - prev.y) < 0.6 &&
        Math.abs(fs - (prev.fs || 10)) < 0.5 &&
        o.x - prev.x > 0 &&
        o.x - prev.x <= fs * 1.15;
      if (joins) {
        if (o.x - prev.x > fs * 0.8) cur.t += " ";
        cur.t += String(o.t);
        cur.x = (firstX + o.x) / 2;
        cur.ga = Math.min(cur.ga, o.ga);
      } else if (o.k === "t") {
        cur = Object.assign({}, o, { t: String(o.t) });
        firstX = o.x;
        out.push(cur);
      } else {
        cur = null;
        out.push(o);
      }
      prev = o;
    }
    return out
      .map(function (o) {
        return o.k === "t" ? Object.assign({}, o, { t: String(o.t).trim() }) : o;
      })
      .filter(function (o) {
        return o.k !== "t" || o.t !== "";
      });
  }

  /** Canvas-buffer coordinates to client coordinates, through the live box. */
  function geoOf(cv) {
    var el = null;
    try {
      el = cv.idx >= 0 ? document.querySelectorAll("canvas")[cv.idx] : null;
    } catch (e) {
      el = null;
    }
    if (el) {
      var b = rectOf(el);
      if (b && b.width > 0 && cv.w > 0) return { left: b.left, top: b.top, k: b.width / cv.w };
    }
    return { left: 0, top: 0, k: 1 };
  }

  /** Row letters and tier headers among a set of text ops. */
  function labelsFrom(ops, g) {
    var rows = [];
    var tiers = [];
    for (var i = 0; i < ops.length; i++) {
      var o = ops[i];
      if (o.k !== "t") continue;
      var t = String(o.t).trim();
      var p = { t: t, cx: g.left + o.x * g.k, cy: g.top + adj(o) * g.k };
      if (/^[A-Za-z]{1,3}$/.test(t)) rows.push(p);
      else if (TIER_RE.test(t)) tiers.push(p);
    }
    return { rows: rows, tiers: tiers };
  }

  /** Row letters and price headings printed as normal HTML beside the canvas. */
  function domLabels() {
    var rows = [];
    var tiers = [];
    var ctxs = contexts();
    for (var c = 0; c < ctxs.length; c++) {
      var lr = leafTexts(ctxs[c], function (t) {
        return /^[A-Za-z]{1,3}$/.test(t);
      });
      for (var i = 0; i < lr.length; i++) rows.push({ t: lr[i].t, cx: lr[i].cx, cy: lr[i].cy, dom: true });
      var lt = leafTexts(ctxs[c], function (t) {
        return TIER_RE.test(t);
      });
      for (var j = 0; j < lt.length; j++) tiers.push({ t: lt[j].t, cx: lt[j].cx, cy: lt[j].cy, dom: true });
    }
    return { rows: rows, tiers: tiers };
  }

  /**
   * Seats from one canvas's merged ops.
   *
   * A number inside the smallest seat-sized box is a seat; the unnumbered
   * boxes inside the seat area are the wheelchair spaces, which BookMyShow
   * draws with an icon instead of a digit.
   */
  function seatsFromCanvas(cv, g, extra) {
    g = g || { left: 0, top: 0, k: 1 };
    var T = cv.ops.filter(function (o) {
      return o.k === "t";
    });
    var S = cv.ops.filter(function (o) {
      return o.k === "s";
    });
    var nums = T.filter(isNum);
    if (nums.length < 15) return null;
    var shapes = S.map(function (o) {
      return Object.assign({}, o, { w: o.x1 - o.x0, h: o.y1 - o.y0 });
    }).filter(function (o) {
      return o.w >= 6 && o.w <= 120 && o.h >= 6 && o.h <= 120 && o.w / o.h > 0.5 && o.w / o.h < 2;
    });
    var items = new Map();
    function mk(cx, cy, w, h, label, status, accessible) {
      return { cx: cx, cy: cy, w: w, h: h, label: label, status: status, accessible: accessible === true };
    }
    function boxOf(n) {
      var x = n.x;
      var y = adj(n);
      var sh = null;
      var area = Infinity;
      for (var i = 0; i < shapes.length; i++) {
        var s = shapes[i];
        if (x >= s.x0 - 3 && x <= s.x1 + 3 && y >= s.y0 - 3 && y <= s.y1 + 3) {
          var a = s.w * s.h;
          if (a < area) {
            area = a;
            sh = s;
          }
        }
      }
      return sh;
    }
    var boxed = nums.map(function (n) {
      return { n: n, sh: boxOf(n) };
    });
    var withBox = boxed.filter(function (b) {
      return b.sh;
    }).length;
    // Numbers in no box at all are stray text (headings, pagers), not seats.
    var real = withBox >= boxed.length * 0.5
      ? boxed.filter(function (b) {
          return b.sh;
        })
      : boxed;
    for (var r = 0; r < real.length; r++) {
      var n = real[r].n;
      var sh = real[r].sh;
      var x = n.x;
      var y = adj(n);
      var cx = sh ? (sh.x0 + sh.x1) / 2 : x;
      var cy = sh ? (sh.y0 + sh.y1) / 2 : y;
      var sz = n.fs * 1.6;
      items.set(
        Math.round(cx / 3) + "," + Math.round(cy / 3),
        mk(cx, cy, sh ? sh.w : sz, sh ? sh.h : sz, String(n.t).trim(), canvasStatus(sh, n), false)
      );
    }
    var list = Array.from(items.values());
    if (list.length < 15) return null;
    var mw = median(
      list.map(function (i) {
        return i.w;
      })
    );
    var mh = median(
      list.map(function (i) {
        return i.h;
      })
    );
    var bx0 = Math.min.apply(
      null,
      list.map(function (i) {
        return i.cx;
      })
    ) - mw * 1.6;
    var bx1 = Math.max.apply(
      null,
      list.map(function (i) {
        return i.cx;
      })
    ) + mw * 1.6;
    var by0 = Math.min.apply(
      null,
      list.map(function (i) {
        return i.cy;
      })
    ) - mh * 1.2;
    var by1 = Math.max.apply(
      null,
      list.map(function (i) {
        return i.cy;
      })
    ) + mh * 1.2;
    for (var s2 = 0; s2 < shapes.length; s2++) {
      // Seat boxes without a number (wheelchair / blank seats), inside the
      // seat area only.
      var shape = shapes[s2];
      if (Math.abs(shape.w - mw) > 1.5 || Math.abs(shape.h - mh) > 1.5) continue;
      var scx = (shape.x0 + shape.x1) / 2;
      var scy = (shape.y0 + shape.y1) / 2;
      if (scx < bx0 || scx > bx1 || scy < by0 || scy > by1) continue;
      var taken = list.some(function (i) {
        return Math.abs(i.cx - scx) < mw * 0.4 && Math.abs(i.cy - scy) < mh * 0.4;
      });
      if (taken) continue;
      list.push(mk(scx, scy, shape.w, shape.h, "", canvasStatus(shape, null), true));
    }
    var own = labelsFrom(cv.ops, g);
    var rowLabels = extra ? extra.rows : own.rows;
    var tiers = extra ? extra.tiers : own.tiers;
    var lay = list.map(function (i) {
      return {
        cx: g.left + i.cx * g.k,
        cy: g.top + i.cy * g.k,
        label: i.label,
        status: i.status,
        accessible: i.accessible,
        ref: { cv: { idx: cv.idx, W: cv.w, cx: i.cx, cy: i.cy, w: i.w, h: i.h } },
      };
    });
    return layout(lay, rowLabels, tiers, mw * g.k, mh * g.k);
  }

  /**
   * The whole canvas pipeline over a mapper snapshot.
   *
   * The canvas whose seat layout was drawn most recently wins; row letters
   * and tier headers may come from an earlier pass or from the DOM beside the
   * canvas, but never from long before this layout.
   */
  function canvasScan(cdata) {
    var cands = (cdata.canvases || [])
      .filter(function (cv) {
        return cv.ops && cv.ops.length;
      })
      .map(function (cv) {
        var L = latestOps(cv.ops);
        return { cv: cv, L: L, ops: mergeText(L.ops), g: geoOf(cv) };
      });
    var best = null;
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      var digits = c.ops.filter(isNum).length;
      if (digits >= 15 && (!best || c.L.last > best.L.last)) best = c;
    }
    if (!best) return null;
    var since = best.L.start - 2500;
    var extra = { rows: [], tiers: [] };
    for (var j = 0; j < cands.length; j++) {
      var cand = cands[j];
      var recent = cand.cv.ops.filter(function (o) {
        return o.T >= since;
      });
      var l = labelsFrom(mergeText(recent), cand.g);
      extra.rows = extra.rows.concat(l.rows);
      extra.tiers = extra.tiers.concat(l.tiers);
    }
    var d = domLabels();
    extra.rows = extra.rows.concat(d.rows);
    extra.tiers = extra.tiers.concat(d.tiers);
    var seats = seatsFromCanvas({ idx: best.cv.idx, w: best.cv.w, ops: best.ops }, best.g, extra);
    if (!seats || !seats.length) return null;
    return { seats: seats, rowLabels: extra.rows, tiers: extra.tiers };
  }

  /* ------------------------------------------------------------------ */
  /* Scan                                                                */
  /* ------------------------------------------------------------------ */

  /**
   * The mapper's answer for this page: canvas evidence first (it is the
   * page's own pixels, drawn after any DOM fallback would have looked), the
   * DOM only when the canvas carried no room.
   *
   * `captured` is the hook's capture; `captured.mapper` is the op snapshot.
   */
  function scan(captured) {
    var cdata = captured && captured.mapper;
    if (cdata && cdata.canvases && cdata.canvases.length) {
      try {
        var fromCanvas = canvasScan(cdata);
        if (fromCanvas && fromCanvas.seats && fromCanvas.seats.length) {
          return { source: "canvas", seats: fromCanvas.seats, rowLabels: fromCanvas.rowLabels, tiers: fromCanvas.tiers };
        }
      } catch (e) {
        /* a malformed snapshot must not stop the DOM from being read */
      }
    }
    var stats = [];
    var bestEls = null;
    var bestCtx = null;
    var ctxs = contexts();
    for (var i = 0; i < ctxs.length; i++) {
      var c = ctxs[i];
      var els = detectShape(c, stats);
      if (els.length < 15) els = detectText(c, stats);
      if (els.length > (bestEls ? bestEls.length : 0)) {
        bestEls = els;
        bestCtx = c;
      }
    }
    if (!bestEls || !bestEls.length) return null;
    var built = build(bestEls, bestCtx);
    if (!built.seats.length) return null;
    return { source: "dom", seats: built.seats, rowLabels: built.rowLabels, tiers: built.tiers };
  }

  window.__CineViewBmsMapper = {
    scan: scan,
    canvasScan: canvasScan,
    seatsFromCanvas: seatsFromCanvas,
    latestOps: latestOps,
    mergeText: mergeText,
    layout: layout,
    build: build,
    detectShape: detectShape,
    detectText: detectText,
    statusOf: statusOf,
    canvasStatus: canvasStatus,
    pitch: pitch,
    median: median,
    geoOf: geoOf,
    labelsFrom: labelsFrom,
    domLabels: domLabels,
    adj: adj,
    isNum: isNum,
    TIER_RE: TIER_RE,
    contexts: contexts,
    leafTexts: leafTexts,
    _internals: {
      dedupe: dedupe,
      norm: norm,
      rgb: rgb,
      greenish: greenish,
      greyish: greyish,
      rectOf: rectOf,
    },
  };
})();
