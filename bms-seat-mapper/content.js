(() => {
  if (window.__bsmLoaded) return;
  window.__bsmLoaded = true;

  const KEY = "bsm:seatshape:" + location.hostname;
  let seats = [], report = "", panel = null, observer = null, debounce = null, retryTimer = null, pollTimer = null, sigStr = "";

  const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x,y)=>x-y); return s[Math.floor(s.length/2)]; };
  const ok = (r) => r.width > 0 && r.height > 0;
  const inPanel = (el) => !!(el.closest && el.closest("#bsm-panel,#bsm-pick-banner"));

  // ---------- contexts: the document plus any (open) shadow roots ----------
  function contexts() {
    const out = [{ root: document }];
    const walk = (root) => { for (const el of root.querySelectorAll("*")) if (el.shadowRoot) { out.push({ root: el.shadowRoot }); walk(el.shadowRoot); } };
    walk(document);
    return out;
  }
  function dedupe(els) {
    const set = new Set(els);
    return els.filter(e => { let p = e.parentElement; while (p) { if (set.has(p)) return false; p = p.parentElement; } return true; });
  }

  // ---------- detection A: many same-tag, same-size small boxes ----------
  function detectShape(c, stats) {
    const byTag = new Map();
    for (const el of c.root.querySelectorAll("*")) {
      if (inPanel(el)) continue;
      const r = el.getBoundingClientRect();
      if (!ok(r) || r.width < 6 || r.width > 70 || r.height < 6 || r.height > 70) continue;
      const ar = r.width / r.height; if (ar < 0.5 || ar > 2) continue;
      if (el.children.length > 8) continue;
      (byTag.get(el.tagName) || byTag.set(el.tagName, []).get(el.tagName)).push({ el, w: r.width, h: r.height });
    }
    let best = [];
    for (const [tag, items] of byTag) {
      const seen = new Set();
      for (const it of items) {
        const k = Math.round(it.w) + "x" + Math.round(it.h);
        if (seen.has(k)) continue; seen.add(k);
        const m = items.filter(o => Math.abs(o.w - it.w) <= 2 && Math.abs(o.h - it.h) <= 2);
        stats.push([tag + " " + k, m.length]);
        if (m.length > best.length) best = m;
      }
    }
    best = dedupe(best.map(m => m.el));
    return best.length >= 15 ? best : [];
  }

  // ---------- detection B: seat numbers, climb to the seat box ----------
  function detectText(c, stats) {
    const items = [];
    for (const el of c.root.querySelectorAll("*")) {
      if (inPanel(el) || el.children.length) continue;
      if (!/^\d{1,2}$/.test((el.textContent || "").trim())) continue;
      let r = el.getBoundingClientRect(); if (!ok(r) || r.width > 30) continue;
      let box = el, p = el.parentElement;
      while (p) { const pr = p.getBoundingClientRect(); if (pr.width > 30 || pr.height > 30 || pr.width < r.width - 1) break; box = p; r = pr; p = p.parentElement; }
      items.push({ el: box, w: r.width, h: r.height });
    }
    stats.push(["digit-leaf boxes", items.length]);
    let best = [];
    for (const it of items) {
      const m = items.filter(o => o.el.tagName === it.el.tagName && Math.abs(o.w - it.w) <= 2 && Math.abs(o.h - it.h) <= 2);
      if (m.length > best.length) best = m;
    }
    best = dedupe([...new Set(best.map(m => m.el))]);
    return best.length >= 15 ? best : [];
  }

  function byShape(c, sh) {
    const out = [];
    for (const el of c.root.querySelectorAll(sh.tag)) {
      if (inPanel(el)) continue;
      const r = el.getBoundingClientRect();
      if (ok(r) && Math.abs(r.width - sh.w) <= 3 && Math.abs(r.height - sh.h) <= 3) out.push(el);
    }
    return dedupe(out);
  }

  // ---------- status ----------
  function rgb(s) { const m = (s || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/); return m ? { r:+m[1], g:+m[2], b:+m[3], a: m[4] === undefined ? 1 : +m[4] } : null; }
  const greenish = (c) => c && c.a > 0.3 && c.g > c.r + 25 && c.g > c.b + 25;
  const greyish = (c) => c && c.a > 0.3 && Math.abs(c.r - c.g) < 12 && Math.abs(c.g - c.b) < 12 && c.r > 120 && c.r < 245;
  function statusOf(el) {
    const cn = el.className && el.className.baseVal !== undefined ? el.className.baseVal : (el.className || "");
    const t = cn + " " + (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "") + " " + (el.getAttribute("data-status") || "");
    if (/sold|unavail|booked|taken|blocked|reserved/i.test(t)) return "sold";
    if (/selected|chosen/i.test(t)) return "selected";
    if (/\bavail|free\b/i.test(t)) return "available";
    const cs = getComputedStyle(el);
    const bg = rgb(cs.backgroundColor), bd = rgb(cs.borderTopColor), bw = parseFloat(cs.borderTopWidth) > 0;
    if (greenish(bg)) return "selected";
    if (bw && greenish(bd)) return "available";
    if (greyish(bg) || (bw && greyish(bd))) return "sold";
    // sold seats in BMS are often a faint fill with no border; light grey fill
    if (bg && bg.a > 0.3 && bg.r > 200 && Math.abs(bg.r - bg.g) < 10) return "sold";
    return "unknown";
  }

  // ---------- matrix ----------
  function pitch(vals, unit) {
    const u = [...new Set(vals.map(v => Math.round(v)))].sort((a,b)=>a-b);
    const diffs = [];
    for (let i = 1; i < u.length; i++) { const d = u[i] - u[i-1]; if (d >= unit * 0.5 && d < unit * 1.7) diffs.push(d); }
    return median(diffs) || unit * 1.2;
  }
  function leafTexts(c, test) {
    const out = [];
    for (const el of c.root.querySelectorAll("*")) {
      if (inPanel(el) || el.children.length) continue;
      const t = (el.textContent || "").trim();
      if (!t || !test(t)) continue;
      const r = el.getBoundingClientRect(); if (!ok(r)) continue;
      out.push({ el, t, cx: r.left + scrollX + r.width / 2, cy: r.top + scrollY + r.height / 2 });
    }
    return out;
  }
  // shared: items = [{cx,cy,label,status,ref}], rowLabels/tiers = [{t,cx,cy}]
  function layout(items, rowLabels, tiers, mw, mh) {
    if (!items.length) return [];
    const px = pitch(items.map(i => i.cx), mw);
    const sorted = [...items].sort((a,b)=>a.cy-b.cy);
    const rows = [];
    for (const it of sorted) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(it.cy - last.y) < mh * 0.5) { last.items.push(it); last.y = (last.y * (last.items.length - 1) + it.cy) / last.items.length; }
      else rows.push({ y: it.cy, items: [it] });
    }
    const py = pitch(rows.map(r => r.y), mh);
    const minX = Math.min(...items.map(i => i.cx)), minY = rows[0].y;
    const labels = rowLabels.filter(x => x.cx < minX);
    tiers = [...tiers].sort((a,b)=>a.cy-b.cy);
    const out = [];
    rows.forEach((row, ri) => {
      row.items.sort((a,b)=>a.cx-b.cx);
      const lab = labels.filter(x => Math.abs(x.cy - row.y) < mh * 0.6).sort((a,b)=>(Math.abs(a.cy-row.y)+(a.dom?mh*0.25:0))-(Math.abs(b.cy-row.y)+(b.dom?mh*0.25:0)))[0];
      let tier = ""; for (const t of tiers) if (t.cy <= row.y) tier = t.t; else break;
      const rIdx = Math.round((row.y - minY) / py);
      row.items.forEach(it => out.push({
        ref: it.ref, rowIdx: rIdx, colIdx: Math.round((it.cx - minX) / px),
        rowLabel: lab ? lab.t : "R" + (ri + 1), tier, label: it.label, status: it.status
      }));
    });
    return out;
  }
  function build(els, c) {
    const rs = els.map(el => ({ el, r: el.getBoundingClientRect() })).filter(i => ok(i.r));
    if (!rs.length) return [];
    const mw = median(rs.map(i => i.r.width)), mh = median(rs.map(i => i.r.height));
    const items = rs.map(i => ({ cx: i.r.left + scrollX + i.r.width / 2, cy: i.r.top + scrollY + i.r.height / 2,
      label: (i.el.textContent || "").trim().slice(0, 4), status: statusOf(i.el), ref: { el: i.el } }));
    const seatSet = new Set(els);
    const notSeatText = (e) => !seatSet.has(e) && !seatSet.has(e.parentElement);
    const rowLabels = leafTexts(c, t => /^[A-Za-z]{1,3}$/.test(t)).filter(x => notSeatText(x.el));
    const tiers = leafTexts(c, t => /(₹|Rs\.?)\s*\d/.test(t) && t.length < 40).filter(x => notSeatText(x.el));
    return layout(items, rowLabels, tiers, mw, mh);
  }

  // ---------- canvas pipeline (seats drawn on a <canvas>) ----------
  function getCanvasData(light) {
    return new Promise((res) => {
      const id = Math.random().toString(36).slice(2);
      const t = setTimeout(() => { removeEventListener("message", h); res(null); }, 1200);
      const h = (e) => {
        if (e.source !== window || !e.data || e.data.bsm !== "res" || e.data.id !== id) return;
        clearTimeout(t); removeEventListener("message", h);
        try { res(JSON.parse(e.data.json)); } catch { res(null); }
      };
      addEventListener("message", h);
      postMessage({ bsm: "req", id, light: !!light }, "*");
    });
  }
  const sigOf = (d) => (d ? d.canvases.filter(c => (c.n !== undefined ? c.n : c.ops.length) > 0).map(c => [c.idx, c.last, c.n !== undefined ? c.n : c.ops.length].join(":")).join("|") : "") + "@" + location.href;
  function norm(c) {
    if (!c) return null;
    const cx = norm.cx || (norm.cx = document.createElement("canvas").getContext("2d"));
    cx.fillStyle = "#000000"; cx.fillStyle = c;
    const v = cx.fillStyle;
    if (v[0] === "#") { const n = parseInt(v.slice(1), 16); return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }; }
    return rgb(v);
  }
  function canvasStatus(sh, n) {
    const fc = sh && sh.f ? norm(sh.f) : null, sk = sh && sh.s ? norm(sh.s) : null, tc = n && n.f ? norm(n.f) : null;
    const ga = Math.min(sh && sh.ga !== undefined ? sh.ga : 1, n && n.ga !== undefined ? n.ga : 1);
    if (fc && fc.a > 0.5 && greenish(fc)) return "selected";
    if (fc && fc.a > 0.3 && (greyish(fc) || (fc.r > 200 && fc.r < 250 && Math.abs(fc.r - fc.g) < 10))) return "sold";
    if (ga < 0.7) return "sold";
    if (greenish(sk) || greenish(tc)) return "available";
    if (greyish(tc)) return "sold";
    if (sk && sk.a > 0.3 && !greyish(sk) && (!fc || fc.a < 0.3 || fc.r > 240)) return "available";
    return "unknown";
  }
  const adj = (o) => o.y + (o.fs || 10) * (o.b === "middle" ? 0 : o.b === "top" ? 0.5 : o.b === "bottom" ? -0.5 : o.b === "hanging" ? 0.4 : -0.35);
  const isNum = (o) => o.k === "t" && /^\d{1,2}$/.test(String(o.t).trim());
  const TIER_RE = /^(₹|Rs\.?)\s*\d+\s*[A-Za-z]/;

  // keep only the most recent drawing burst(s): a page that redraws or switches screen must not mix old and new layouts
  function latestOps(ops) {
    const bursts = []; let cur = [], lastT = null;
    for (const o of ops) { if (lastT !== null && o.T - lastT > 150) { bursts.push(cur); cur = []; } cur.push(o); lastT = o.T; }
    if (cur.length) bursts.push(cur);
    let out = [], digits = 0;
    for (let i = bursts.length - 1; i >= 0; i--) { out = bursts[i].concat(out); digits += bursts[i].filter(isNum).length; if (digits >= 15) break; }
    return { ops: out, last: ops.length ? ops[ops.length - 1].T : 0, start: out.length ? out[0].T : 0 };
  }
  // the site draws text one character at a time ("1","7" for 17): glue neighbouring characters back into words
  function mergeText(ops) {
    const out = []; let cur = null, prev = null, firstX = 0;
    for (const o of ops) {
      const fs = o.fs || 10;
      const joins = o.k === "t" && cur && prev && prev.k === "t" && Math.abs(o.y - prev.y) < 0.6 &&
        Math.abs(fs - (prev.fs || 10)) < 0.5 && o.x - prev.x > 0 && o.x - prev.x <= fs * 1.15;
      if (joins) {
        if (o.x - prev.x > fs * 0.8) cur.t += " ";
        cur.t += String(o.t); cur.x = (firstX + o.x) / 2; cur.ga = Math.min(cur.ga, o.ga);
      } else if (o.k === "t") { cur = { ...o, t: String(o.t) }; firstX = o.x; out.push(cur); }
      else { cur = null; out.push(o); }
      prev = o;
    }
    return out.map(o => (o.k === "t" ? { ...o, t: o.t.trim() } : o)).filter(o => o.k !== "t" || o.t !== "");
  }
  function geoOf(cv) {
    const el = cv.idx >= 0 ? document.querySelectorAll("canvas")[cv.idx] : null;
    if (el) { const b = el.getBoundingClientRect(); if (b.width > 0 && cv.w > 0) return { left: b.left, top: b.top, k: b.width / cv.w }; }
    return { left: 0, top: 0, k: 1 };
  }
  function labelsFrom(ops, g) {
    const rows = [], tiers = [];
    for (const o of ops) {
      if (o.k !== "t") continue; const t = String(o.t).trim();
      const p = { t, cx: g.left + o.x * g.k, cy: g.top + adj(o) * g.k };
      if (/^[A-Za-z]{1,3}$/.test(t)) rows.push(p); else if (TIER_RE.test(t)) tiers.push(p);
    }
    return { rows, tiers };
  }
  function domLabels() {   // row letters / price headings are often normal HTML next to the canvas
    const rows = [], tiers = [];
    for (const c of contexts()) {
      for (const x of leafTexts(c, t => /^[A-Za-z]{1,3}$/.test(t))) rows.push({ t: x.t, cx: x.cx - scrollX, cy: x.cy - scrollY, dom: true });
      for (const x of leafTexts(c, t => TIER_RE.test(t))) tiers.push({ t: x.t, cx: x.cx - scrollX, cy: x.cy - scrollY, dom: true });
    }
    return { rows, tiers };
  }
  function seatsFromCanvas(cv, g, extra) {
    g = g || { left: 0, top: 0, k: 1 };
    const T = cv.ops.filter(o => o.k === "t"), S = cv.ops.filter(o => o.k === "s");
    const nums = T.filter(isNum);
    if (nums.length < 15) return null;
    const shapes = S.map(o => ({ ...o, w: o.x1 - o.x0, h: o.y1 - o.y0 }))
      .filter(o => o.w >= 6 && o.w <= 120 && o.h >= 6 && o.h <= 120 && o.w / o.h > 0.5 && o.w / o.h < 2);
    const items = new Map();
    const mk = (cx, cy, w, h, label, status) => ({ cx, cy, w, h, label, status });
    const boxOf = (n) => {
      const x = n.x, y = adj(n); let sh = null, area = Infinity;
      for (const s of shapes) if (x >= s.x0 - 3 && x <= s.x1 + 3 && y >= s.y0 - 3 && y <= s.y1 + 3) { const a = s.w * s.h; if (a < area) { area = a; sh = s; } }
      return sh;
    };
    const boxed = nums.map(n => ({ n, sh: boxOf(n) }));
    const withBox = boxed.filter(b => b.sh).length;
    // numbers that sit in no seat box are stray text (headings, pager…), not seats
    const real = withBox >= boxed.length * 0.5 ? boxed.filter(b => b.sh) : boxed;
    for (const { n, sh } of real) {
      const x = n.x, y = adj(n);
      const cx = sh ? (sh.x0 + sh.x1) / 2 : x, cy = sh ? (sh.y0 + sh.y1) / 2 : y, sz = n.fs * 1.6;
      items.set(Math.round(cx / 3) + "," + Math.round(cy / 3), mk(cx, cy, sh ? sh.w : sz, sh ? sh.h : sz, String(n.t).trim(), canvasStatus(sh, n)));
    }
    const list = [...items.values()];
    if (list.length < 15) return null;
    const mw = median(list.map(i => i.w)), mh = median(list.map(i => i.h));
    const bx0 = Math.min(...list.map(i => i.cx)) - mw * 1.6, bx1 = Math.max(...list.map(i => i.cx)) + mw * 1.6;
    const by0 = Math.min(...list.map(i => i.cy)) - mh * 1.2, by1 = Math.max(...list.map(i => i.cy)) + mh * 1.2;
    for (const s of shapes) {   // seat boxes without a number (wheelchair / blank seats), only inside the seat area
      if (Math.abs(s.w - mw) > 1.5 || Math.abs(s.h - mh) > 1.5) continue;
      const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
      if (cx < bx0 || cx > bx1 || cy < by0 || cy > by1) continue;
      if (list.some(i => Math.abs(i.cx - cx) < mw * 0.4 && Math.abs(i.cy - cy) < mh * 0.4)) continue;
      list.push(mk(cx, cy, s.w, s.h, "", canvasStatus(s, null)));
    }
    const own = labelsFrom(cv.ops, g);
    const rowLabels = (extra ? extra.rows : own.rows), tiers = (extra ? extra.tiers : own.tiers);
    const lay = list.map(i => ({ cx: g.left + i.cx * g.k, cy: g.top + i.cy * g.k, label: i.label, status: i.status,
      ref: { cv: { idx: cv.idx, W: cv.w, cx: i.cx, cy: i.cy, w: i.w, h: i.h } } }));
    return layout(lay, rowLabels, tiers, mw * g.k, mh * g.k);
  }
  function flashCanvas(r) {
    const cvEl = document.querySelectorAll("canvas")[r.idx]; if (!cvEl) return;
    const b = cvEl.getBoundingClientRect(), k = b.width / r.W;
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;z-index:2147483646;pointer-events:none;border:3px solid #e91e63;border-radius:4px;left:${b.left + (r.cx - r.w / 2) * k - 2}px;top:${b.top + (r.cy - r.h / 2) * k - 2}px;width:${r.w * k + 4}px;height:${r.h * k + 4}px`;
    document.documentElement.appendChild(d); setTimeout(() => d.remove(), 1500);
  }
  function canvasScan(cdata) {
    const cands = cdata.canvases.filter(cv => cv.ops.length).map(cv => { const L = latestOps(cv.ops); return { cv, L, ops: mergeText(L.ops), g: geoOf(cv) }; });
    let best = null;   // the canvas whose seat layout was drawn most recently
    for (const c of cands) if (c.ops.filter(isNum).length >= 15 && (!best || c.L.last > best.L.last)) best = c;
    if (!best) return null;
    // row letters / headings may be drawn in an earlier pass (or on another canvas), but not long before this layout
    const since = best.L.start - 2500, extra = { rows: [], tiers: [] };
    for (const c of cands) { const l = labelsFrom(mergeText(c.cv.ops.filter(o => o.T >= since)), c.g); extra.rows.push(...l.rows); extra.tiers.push(...l.tiers); }
    const d = domLabels(); extra.rows.push(...d.rows); extra.tiers.push(...d.tiers);
    const r = seatsFromCanvas({ idx: best.cv.idx, w: best.cv.w, ops: best.ops }, best.g, extra);
    return r && r.length ? r : null;
  }

  // ---------- scan ----------
  function makeReport(ctxs, stats, cdata) {
    const lines = [];
    lines.push("frame: " + (window.top === window ? "top" : "iframe") + " " + location.href);
    lines.push(`contexts=${ctxs.length} (1 document + ${ctxs.length - 1} shadow roots) canvas=${document.querySelectorAll("canvas").length} svg=${document.querySelectorAll("svg").length}`);
    lines.push("iframes: " + JSON.stringify([...document.querySelectorAll("iframe")].map(f => (f.src || "(no src)").slice(0, 100))));
    lines.push("size groups (tag size count): " + JSON.stringify(stats.sort((a,b)=>b[1]-a[1]).slice(0, 8)));
    if (!cdata) lines.push("canvas recorder: NO RESPONSE (hook.js did not run in this frame; reload the tab after reloading the extension)");
    else for (const cv of cdata.canvases) {
      const t = cv.ops.filter(o => o.k === "t"), sh = cv.ops.filter(o => o.k === "s");
      lines.push(`canvas#${cv.idx} kind=${cv.kind} ${cv.w}x${cv.h} recorded texts=${t.length} shapes=${sh.length} sample=` + JSON.stringify(t.slice(0, 10).map(o => [o.t, Math.round(o.x), Math.round(o.y), o.f])));
    }
    let n = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (el.children.length || !/^\d{1,2}$/.test((el.textContent || "").trim()) || inPanel(el)) continue;
      if (n++ >= 2) break;
      const chain = []; let p = el;
      for (let i = 0; p && i < 6; i++, p = p.parentElement) {
        const r = p.getBoundingClientRect(); const cn = p.className && p.className.baseVal !== undefined ? p.className.baseVal : p.className;
        chain.push(`${p.tagName}.${String(cn).slice(0, 50)} ${Math.round(r.width)}x${Math.round(r.height)} ch=${p.children.length}`);
      }
      lines.push("digit element chain: " + chain.join("  <  "));
    }
    if (!n) lines.push("no leaf element with a 1-2 digit text found in the document");
    return lines.join("\n");
  }
  async function scan() {
    const cdata = await getCanvasData();
    sigStr = sigOf(cdata);
    const cvBest = cdata ? canvasScan(cdata) : null;
    if (cvBest) { seats = cvBest; report = ""; return seats.length; }
    const saved = (await chrome.storage.local.get(KEY))[KEY];
    const ctxs = contexts(), stats = [];
    let bestEls = [], bestCtx = null;
    for (const c of ctxs) {
      let els = saved ? byShape(c, saved) : [];
      if (els.length < 5) { els = detectShape(c, stats); if (!els.length) els = detectText(c, stats); }
      if (els.length > bestEls.length) { bestEls = els; bestCtx = c; }
    }
    seats = bestEls.length ? build(bestEls, bestCtx) : [];
    report = seats.length ? "" : makeReport(ctxs, stats, cdata);
    return seats.length;
  }

  // ---------- render ----------
  function grid() {
    const maxR = Math.max(...seats.map(s => s.rowIdx)), maxC = Math.max(...seats.map(s => s.colIdx));
    const g = Array.from({ length: maxR + 1 }, () => Array(maxC + 1).fill(null));
    seats.forEach(s => { g[s.rowIdx][s.colIdx] = s; });
    return g;
  }
  function ensurePanel() {
    if (panel) return;
    panel = document.createElement("div"); panel.id = "bsm-panel";
    panel.innerHTML = `<header><b>BMS Seat Map</b>
      <button data-a="rescan">Rescan</button><button data-a="pick">Pick a seat</button>
      <button data-a="json">JSON</button><button data-a="csv">CSV</button><button data-a="close">✕</button></header>
      <div id="bsm-body"></div><div id="bsm-meta"></div>`;
    panel.addEventListener("click", onPanelClick);
    document.documentElement.appendChild(panel);
  }
  function render(searching) {
    ensurePanel();
    const body = panel.querySelector("#bsm-body"); const keep = [body.scrollTop, body.scrollLeft]; body.textContent = "";
    const meta = panel.querySelector("#bsm-meta");
    if (!seats.length) {
      const p = document.createElement("div");
      p.textContent = searching ? "Looking for the seat layout…" : "No seats detected automatically. Please copy the report below and send it to Claude.";
      body.appendChild(p);
      if (!searching) {
        const ta = document.createElement("textarea"); ta.value = report; ta.style.cssText = "width:100%;height:200px;font:11px monospace;margin-top:8px";
        const b = document.createElement("button"); b.dataset.a = "copy"; b.textContent = "Copy report";
        body.appendChild(ta); body.appendChild(b);
      }
      meta.textContent = ""; return;
    }
    const g = grid();
    const size = Math.max(9, Math.min(22, Math.floor(500 / (g[0].length + 2))));
    body.style.setProperty("--s", size + "px");
    let lastTier = null;
    g.forEach(row => {
      if (row.every(c => !c)) { const gap = document.createElement("div"); gap.className = "bsm-gap"; body.appendChild(gap); return; }
      const first = row.find(Boolean);
      if (first.tier !== lastTier) { lastTier = first.tier; if (first.tier) { const h = document.createElement("div"); h.className = "bsm-tier"; h.textContent = first.tier; body.appendChild(h); } }
      const d = document.createElement("div"); d.className = "bsm-row";
      const rl = document.createElement("div"); rl.className = "bsm-rl"; rl.textContent = first.rowLabel; d.appendChild(rl);
      row.forEach(c => {
        const cell = document.createElement("div");
        cell.className = "bsm-c " + (c ? c.status : "empty");
        if (c) { if (size >= 13) cell.textContent = c.label; cell.title = `${c.rowLabel}${c.label} (${c.status})`; cell._seat = c; }
        d.appendChild(cell);
      });
      body.appendChild(d);
    });
    const n = (s) => seats.filter(x => x.status === s).length;
    body.scrollTop = keep[0]; body.scrollLeft = keep[1];
    meta.textContent = `${seats.length} seats · available ${n("available")} · sold ${n("sold")} · selected ${n("selected")} · unknown ${n("unknown")}`;
  }
  async function onPanelClick(e) {
    const a = e.target.dataset && e.target.dataset.a;
    if (a === "close") return close();
    if (a === "rescan") { await scan(); return render(); }
    if (a === "pick") return startPick();
    if (a === "copy") { const ta = panel.querySelector("textarea"); ta.select(); try { await navigator.clipboard.writeText(report); } catch { document.execCommand("copy"); } return; }
    if (a === "json" && seats.length) return download("seatmap.json", JSON.stringify(exportData(), null, 2), "application/json");
    if (a === "csv" && seats.length) return download("seatmap.csv", toCsv(), "text/csv");
    if (e.target._seat && e.target._seat.ref.cv) return flashCanvas(e.target._seat.ref.cv);
    if (e.target._seat) {
      const el = e.target._seat.ref.el; el.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
      el.classList.add("bsm-flash"); setTimeout(() => el.classList.remove("bsm-flash"), 1500);
    }
  }
  function exportData() {
    const g = grid();
    return {
      url: location.href, capturedAt: new Date().toISOString(), rows: g.length, cols: g[0].length,
      seats: seats.map(s => ({ tier: s.tier, row: s.rowLabel, seat: s.label, rowIdx: s.rowIdx, colIdx: s.colIdx, status: s.status })),
      matrix: g.map(r => r.map(c => c ? (c.status === "sold" ? "X" : c.status === "available" ? "A" : c.status === "selected" ? "S" : "?") : "."))
    };
  }
  function toCsv() {
    const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    return "tier,row,seat,rowIdx,colIdx,status\n" + seats.map(s => [q(s.tier), q(s.rowLabel), q(s.label), s.rowIdx, s.colIdx, s.status].join(",")).join("\n");
  }
  function download(name, text, type) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- manual fallback ----------
  function startPick() {
    const b = document.createElement("div"); b.id = "bsm-pick-banner"; b.textContent = "Click any one seat (Esc to cancel)";
    document.documentElement.appendChild(b);
    const stop = () => { b.remove(); document.removeEventListener("click", h, true); document.removeEventListener("keydown", k, true); };
    const h = async (e) => {
      if (inPanel(e.target)) return;
      e.preventDefault(); e.stopPropagation(); stop();
      let el = e.composedPath()[0];
      while (el.parentElement && el.parentElement.getBoundingClientRect().width <= el.getBoundingClientRect().width + 6 &&
             el.parentElement.getBoundingClientRect().width < 70) el = el.parentElement;
      const r = el.getBoundingClientRect();
      await chrome.storage.local.set({ [KEY]: { tag: el.tagName, w: r.width, h: r.height } });
      await scan(); render();
    };
    const k = (e) => { if (e.key === "Escape") stop(); };
    document.addEventListener("click", h, true); document.addEventListener("keydown", k, true);
  }

  function close() {
    if (panel) panel.remove(); panel = null;
    if (observer) observer.disconnect(); observer = null;
    clearTimeout(retryTimer); clearInterval(pollTimer);
  }
  async function open() {
    ensurePanel(); render(true);
    let tries = 0;
    const attempt = async () => {
      if (!panel) return;
      const n = await scan();
      if (n || tries++ >= 3) { render(); return; }
      retryTimer = setTimeout(attempt, 1000);   // page may still be drawing the layout
    };
    await attempt();
    pollTimer = setInterval(async () => {   // the site switches screens/cinemas without reloading: follow it
      if (!panel || panel.matches(":hover")) return;
      const d = await getCanvasData(true);
      if (d && sigOf(d) !== sigStr) { await scan(); render(); }
    }, 1500);
    observer = new MutationObserver(() => {
      clearTimeout(debounce);
      debounce = setTimeout(async () => { if (panel && seats.length && !panel.matches(":hover")) { await scan(); render(); } }, 500);
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
  }

  if (window.__BSM_TEST) Object.assign(window.__BSM_TEST, { seatsFromCanvas, latestOps, mergeText, canvasScan });
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type !== "BMS_TOGGLE") return;
    if (panel) return close();
    if (window.top === window) open(); else scan().then(n => { if (n) open(); });
  });
})();
