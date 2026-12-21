/**
 * ---------------------------------------------------------------------------
 * The ported BookMyShow mapper: hook, engine, parser contract, toggle
 * ---------------------------------------------------------------------------
 * `bms-seat-mapper/` was a standalone extension; this file exercises its
 * integration into CineView as the primary BMS seat mapper:
 *
 *   1. `bmsMapperHook.js` — the MAIN-world draw-call recorder (ops, text
 *      centring, background/resize resets) and the capture contract that
 *      carries its snapshot (`captured.mapper`);
 *   2. `bmsMapperEngine.js` — `mergeText`, `latestOps`, `canvasScan`,
 *      `layout` (rows, printed labels, column pitch with aisles) and the DOM
 *      detectors;
 *   3. `bmsParser.mapperRows()` — the adaptation to the `/embed` payload:
 *      exact rows, printed `label` (both numbering directions), `colIndex`
 *      with vertical aisles and wings, cross-aisles, tier prices,
 *      `available | booked | selected`, and `domKey`/click actions;
 *   4. `content.js` — `CINEVIEW_TOGGLE_SEAT` clicking the mapper's target and
 *      re-reading the live room afterwards.
 *
 * The reference rooms are the same two venues the legacy path is pinned to:
 * Capital Cinemas `CCTL` (274 seats, L-to-R) and Cinepolis `CPVJ`
 * (right-to-left, pre-selected seats).
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..", "..");
const read = (f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8");

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log("  ok   " + name);
  } else {
    fail++;
    console.log("  FAIL " + name + (extra !== undefined ? " :: " + JSON.stringify(extra) : ""));
  }
}

/* ------------------------------------------------------------------ */
/* Harness: a canvas surface jsdom does not have                        */
/* ------------------------------------------------------------------ */

/**
 * Minimal `CanvasRenderingContext2D`.
 *
 * `measureText` matters here in a way it does not for the frame recorder:
 * the mapper's `fillText` converts the page's anchor to a glyph centre
 * through the page's own metrics, so the stub has to answer with a width.
 */
function installCanvas(win) {
  function Ctx() {}
  Ctx.prototype.fillStyle = "#000";
  Ctx.prototype.strokeStyle = "#000";
  Ctx.prototype.lineWidth = 1;
  Ctx.prototype.font = "10px sans-serif";
  Ctx.prototype.textBaseline = "alphabetic";
  Ctx.prototype.textAlign = "start";
  Ctx.prototype.globalAlpha = 1;
  Ctx.prototype.measureText = function (t) {
    return { width: String(t === undefined ? "" : t).length * 6 };
  };
  Ctx.prototype.fill = function () {};
  Ctx.prototype.stroke = function () {};
  Ctx.prototype.fillRect = function () {};
  Ctx.prototype.strokeRect = function () {};
  Ctx.prototype.clearRect = function () {};
  Ctx.prototype.beginPath = function () {};
  Ctx.prototype.rect = function () {};
  Ctx.prototype.roundRect = function () {};
  Ctx.prototype.moveTo = function () {};
  Ctx.prototype.lineTo = function () {};
  Ctx.prototype.arcTo = function () {};
  Ctx.prototype.fillText = function () {};
  Ctx.prototype.strokeText = function () {};
  Ctx.prototype.save = function () {};
  Ctx.prototype.restore = function () {};
  Ctx.prototype.translate = function () {};
  Ctx.prototype.scale = function () {};
  Ctx.prototype.getTransform = function () {
    return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  };
  win.CanvasRenderingContext2D = Ctx;
  return Ctx;
}

/** A canvas element stand-in: pixel size plus a CSS position on the page. */
function makeCanvas(win, Ctx, opts) {
  const canvas = win.document.createElement("canvas");
  canvas.width = opts.width;
  canvas.height = opts.height;
  canvas.getBoundingClientRect = () => ({
    top: opts.top || 0,
    left: opts.left || 0,
    width: opts.cssWidth || opts.width,
    height: opts.cssHeight || opts.height,
    right: (opts.left || 0) + (opts.cssWidth || opts.width),
    bottom: (opts.top || 0) + (opts.cssHeight || opts.height),
  });
  win.document.body.appendChild(canvas);
  const ctx = new Ctx();
  ctx.canvas = canvas;
  ctx.font = "10px sans-serif";
  return { canvas, ctx };
}

function plainStyles(win) {
  win.getComputedStyle = () => ({
    backgroundColor: "rgb(250,250,250)",
    color: "rgb(40,40,40)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0, 0, 0, 0)",
    borderTopWidth: "0px",
    opacity: "1",
    pointerEvents: "auto",
  });
}

/* ------------------------------------------------------------------ */
/* The reference room: Capital Cinemas, CCTL (274 seats, L-to-R)        */
/* ------------------------------------------------------------------ */

const SEAT = 22;
const PITCH = 26;
const GUTTER = 26;
const TIER_H = 34;
const ROW_LABEL_H = 26;

const ROWS = [
  { label: "Z", wing: 0, blocks: [17], sold: [1, 2, 3] },
  { label: "J", wing: 0, blocks: [6, 14, 5], sold: [3, 4] },
  { label: "I", wing: 0, blocks: [6, 14, 5], sold: [] },
  { label: "H", wing: 0, blocks: [6, 14, 5], sold: [12] },
  { label: "G", wing: 3, blocks: [3, 14, 5], sold: [] },
  { label: "F", wing: 3, blocks: [3, 14, 5], sold: [] },
  { aisle: true },
  { label: "E", wing: 3, blocks: [3, 14, 6], sold: [1] },
  { label: "D", wing: 3, blocks: [3, 14, 6], sold: [] },
  { label: "C", wing: 3, blocks: [3, 14, 6], sold: [] },
  { label: "B", wing: 3, blocks: [3, 14, 6], sold: [] },
  { label: "A", wing: 3, blocks: [3, 14, 6], sold: [] },
  { label: "AA", wing: 3, blocks: [3, 14, 6], sold: [5, 6] },
];

const TIERS = [
  { at: 0, text: "₹330 3D GOLD" },
  { at: 1, text: "₹212 3D EXECUTIVE" },
];

const C = {
  available: { fill: "rgb(255,255,255)", stroke: "rgb(30,150,90)" },
  bestseller: { fill: "rgb(255,255,255)", stroke: "rgb(240,170,40)" },
  selected: { fill: "rgb(52,168,83)", stroke: "rgb(52,168,83)" },
  sold: { fill: "rgb(224,224,224)", stroke: "rgb(224,224,224)" },
  soldLight: { fill: "rgb(238,238,238)", stroke: "rgb(238,238,238)" },
  number: "rgb(60,60,60)",
  soldNumber: "rgb(245,245,245)",
};

const BESTSELLER = { G: [9, 10, 11, 12] };
const SELECTED = { AA: [1, 2] };

function styleFor(label, number) {
  if ((SELECTED[label] || []).indexOf(number) >= 0) {
    return { fill: C.selected.fill, stroke: C.selected.stroke, text: "rgb(255,255,255)" };
  }
  const spec = ROWS.filter((r) => r.label === label)[0];
  if (spec && spec.sold.indexOf(number) >= 0) {
    const sold = label === "Z" ? C.soldLight : C.sold;
    return { fill: sold.fill, stroke: sold.stroke, text: C.soldNumber };
  }
  if ((BESTSELLER[label] || []).indexOf(number) >= 0) {
    return { fill: C.bestseller.fill, stroke: C.bestseller.stroke, text: C.number };
  }
  return { fill: C.available.fill, stroke: C.available.stroke, text: C.number };
}

/** Paint the whole room through the context's own methods, as a page would. */
function paintRoom(ctx, opts) {
  const width = opts.width;
  const height = opts.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "rgb(250,250,250)";
  ctx.fillRect(0, 0, width, height);

  let y = 30;
  ROWS.forEach((spec, rowIndex) => {
    const tier = TIERS.filter((t) => t.at === rowIndex)[0];
    if (tier) {
      ctx.fillStyle = "rgb(40,40,40)";
      ctx.beginPath();
      ctx.fillText(tier.text, 8, y + 10);
      y += TIER_H;
    }
    if (spec.aisle) {
      y += ROW_LABEL_H;
      return;
    }

    ctx.fillStyle = "rgb(90,90,90)";
    ctx.beginPath();
    ctx.fillText(spec.label, 8, y + SEAT * 0.7);

    let col = spec.wing;
    let number = 0;
    spec.blocks.forEach((count, bi) => {
      for (let k = 0; k < count; k++) {
        number += 1;
        const x = GUTTER + col * PITCH;
        const style = styleFor(spec.label, number);
        ctx.fillStyle = style.fill;
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x, y, SEAT, SEAT, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = style.text;
        ctx.beginPath();
        ctx.fillText(String(number), x + SEAT / 2 - 3, y + SEAT * 0.7);
        col += 1;
      }
      if (bi < spec.blocks.length - 1) col += 2;
    });
    y += ROW_LABEL_H + 4;
  });

  ctx.fillStyle = "rgb(80,80,80)";
  ctx.beginPath();
  ctx.fillText("All eyes this way please", width / 2 - 50, y + 30);
}

const CCTL_HTML = `<!doctype html><html><body>
  <h1>Avengers: Doomsday (3D)(Telugu) - Telugu</h1>
  <div class="venue-name">Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM</div>
  <div class="showtimes">
    <button class="time" type="button">11:10 AM</button>
    <button class="time active" type="button">02:45 PM</button>
  </div>
  <div class="seat-map-wrap"><canvas id="map" width="1200" height="900"></canvas></div>
  <canvas id="minimap" width="150" height="110"></canvas>
  <div class="legend"><span>Available</span><span>Sold</span><span>Selected</span></div>
</body></html>`;

const CCTL_URL = "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217";

function buildRail(target) {
  const rail = target.document.createElement("div");
  rail.className = "row-label-rail";
  target.document.body.appendChild(rail);
  let y = 30;
  ROWS.forEach((spec, i) => {
    if (TIERS.some((t) => t.at === i)) y += TIER_H;
    if (spec.aisle) {
      y += ROW_LABEL_H;
      return;
    }
    const el = target.document.createElement("span");
    el.className = "row-label";
    el.textContent = spec.label;
    const pageY = 100 + (y + SEAT / 2) / (1200 / 900);
    el.getBoundingClientRect = () => ({
      top: pageY - SEAT / 2,
      left: 0,
      width: 18,
      height: SEAT,
      right: 18,
      bottom: pageY + SEAT / 2,
    });
    rail.appendChild(el);
    y += ROW_LABEL_H + 4;
  });
}

/* ------------------------------------------------------------------ */
/* 1. The recorder                                                     */
/* ------------------------------------------------------------------ */

console.log("\nbmsMapperHook: the draw-call recorder");
{
  const dom = new JSDOM(CCTL_HTML, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: CCTL_URL,
  });
  const win = dom.window;
  const Ctx = installCanvas(win);
  plainStyles(win);
  win.eval(read("bmsMapperHook.js"));
  win.eval(read("bmsCanvasHook.js"));

  check("the hook installs once and flags it",
    win.__CINEVIEW_BMS_MAPPER_INSTALLED__ === true && !!win.__CineViewBmsMapperHook);
  const again = win.__CineViewBmsMapperHook;
  win.eval(read("bmsMapperHook.js"));
  check("a second load does not wrap twice", win.__CineViewBmsMapperHook === again);

  const surface = makeCanvas(win, Ctx, { width: 1200, height: 900, cssWidth: 900, cssHeight: 675, top: 100, left: 40 });
  paintRoom(surface.ctx, { width: 1200, height: 900 });

  const snap = win.__CineViewBmsMapperHook.snapshot();
  const main = (snap.canvases || []).filter((c) => c.n > 100)[0];
  check("the painted canvas is in the snapshot", !!main, snap.canvases && snap.canvases.map((c) => c.n));
  if (main) {
    check("ops carry both shapes and texts",
      main.ops.some((o) => o.k === "s") && main.ops.some((o) => o.k === "t"));
    check("every op carries its timestamp", main.ops.every((o) => typeof o.T === "number"));
    check("the snapshot counts what it holds", main.n === main.ops.length && main.n > 274 * 2, main.n);
    check("the canvas is indexed by its document position", main.idx >= 0, main.idx);
  }

  /* A glyph's recorded x is its centre: fillText anchors at the left under
     `textAlign: start`, and the engine pairs numbers to boxes by centre. */
  const probe = makeCanvas(win, Ctx, { width: 200, height: 100, top: 0, left: 0 });
  probe.ctx.fillText("12", 100, 50);
  const probeSnap = win.__CineViewBmsMapperHook.snapshot();
  const probeCv = probeSnap.canvases.filter((c) => c.idx >= 0 && c.n === 1)[0] ||
    probeSnap.canvases.filter((c) => c.n === 1)[0];
  const textOp = probeCv && probeCv.ops.filter((o) => o.k === "t")[0];
  check("fillText records the glyph centre, not the anchor",
    textOp && Math.abs(textOp.x - 106) < 0.01 && textOp.t === "12", textOp && [textOp.x, textOp.t]);

  /* A wash over the whole canvas is a new frame: the buffer goes. */
  surface.ctx.fillStyle = "rgb(250,255,250)";
  surface.ctx.fillRect(0, 0, 1200, 900);
  const afterWash = win.__CineViewBmsMapperHook.snapshot();
  check("a full-canvas fill resets the recorder",
    !(afterWash.canvases || []).some((c) => c.n > 100), afterWash.canvases && afterWash.canvases.map((c) => c.n));

  /* Resizing the backing store discards the buffer, as the reference does. */
  paintRoom(surface.ctx, { width: 1200, height: 900 });
  surface.canvas.width = 1000;
  surface.canvas.height = 750;
  const afterResize = win.__CineViewBmsMapperHook.snapshot();
  check("resizing the canvas drops the ops",
    !(afterResize.canvases || []).some((c) => c.n > 100), afterResize.canvases && afterResize.canvases.map((c) => c.n));

  /* The capture reply carries the snapshot beside the frames and Konva. */
  paintRoom(surface.ctx, { width: 1200, height: 900 });
  const cap = win.__CineViewBmsHook.capture();
  check("capture() carries the mapper snapshot", !!(cap.mapper && cap.mapper.canvases && cap.mapper.canvases.length),
    cap.mapper && cap.mapper.canvases && cap.mapper.canvases.length);
  check("capture() says how many canvases the mapper saw",
    cap.mapperCanvases === cap.mapper.canvases.length, [cap.mapperCanvases, cap.mapper.canvases.length]);
  check("capture() still carries the frames the legacy path reads",
    cap.canvases && cap.canvases.some((c) => c.rects && c.rects.length > 100));
}

/* ------------------------------------------------------------------ */
/* 2. Engine units                                                     */
/* ------------------------------------------------------------------ */

console.log("\nbmsMapperEngine: mergeText, latestOps, canvasScan, layout");
{
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: CCTL_URL,
  });
  const win = dom.window;
  installCanvas(win);
  win.eval(read("bmsMapperEngine.js"));
  const M = win.__CineViewBmsMapper;
  check("the engine exposes itself", !!M && typeof M.scan === "function");

  /* One glyph at a time is how BookMyShow paints "17". */
  const glued = M.mergeText([
    { k: "t", t: "1", x: 10, y: 20, fs: 10, b: "alphabetic", ga: 1, T: 1 },
    { k: "t", t: "7", x: 16, y: 20, fs: 10, b: "alphabetic", ga: 1, T: 2 },
    { k: "s", x0: 0, y0: 0, x1: 5, y1: 5, f: "#fff", s: "", ga: 1, T: 3 },
    { k: "t", t: "8", x: 60, y: 40, fs: 10, b: "alphabetic", ga: 1, T: 4 },
  ]);
  const gluedTexts = glued.filter((o) => o.k === "t").map((o) => o.t);
  check("neighbouring glyphs glue back into one number",
    gluedTexts.indexOf("17") >= 0 && gluedTexts.indexOf("1") < 0, gluedTexts);
  check("a shape between them breaks the glue", gluedTexts.indexOf("8") >= 0, gluedTexts);

  const twoLines = M.mergeText([
    { k: "t", t: "1", x: 10, y: 20, fs: 10, b: "alphabetic", ga: 1, T: 1 },
    { k: "t", t: "7", x: 16, y: 44, fs: 10, b: "alphabetic", ga: 1, T: 2 },
  ]);
  check("text on different lines never glues", twoLines.length === 2, twoLines.map((o) => o.t));

  /* Only the most recent burst(s), and never fewer than 15 numbers. */
  const oldBurst = [];
  for (let i = 0; i < 20; i++) oldBurst.push({ k: "t", t: String(i % 10), x: i * 5, y: 0, fs: 10, b: "alphabetic", ga: 1, T: 100 + i });
  const freshBurst = [];
  for (let i = 0; i < 4; i++) freshBurst.push({ k: "t", t: String(i), x: i * 5, y: 40, fs: 10, b: "alphabetic", ga: 1, T: 900 + i });
  const onlyFresh = M.latestOps(freshBurst);
  check("a fresh burst is kept exactly as drawn",
    onlyFresh.ops.length === freshBurst.length, onlyFresh.ops.length);
  const spacer = { k: "s", x0: 0, y0: 0, x1: 1, y1: 1, f: "", s: "", ga: 1, T: 800 };
  const mixed = M.latestOps(oldBurst.concat([spacer]).concat(freshBurst));
  check("a thin new burst borrows from the one before it",
    mixed.ops.length > freshBurst.length && mixed.start === 100, [mixed.ops.length, mixed.start]);

  /* A tiny room, as the hook would have recorded it. */
  function roomOps(baseT) {
    const ops = [];
    let T = baseT;
    const tick = () => (T += 1);
    for (let r = 0; r < 4; r++) {
      const y = 40 + r * 26;
      ops.push({ k: "t", t: String.fromCharCode(65 + r), x: 30, y: y + 14, f: "rgb(90,90,90)", fs: 10, b: "alphabetic", ga: 1, T: tick() });
      for (let c = 0; c < 5; c++) {
        const x = 50 + c * 24;
        ops.push({ k: "s", x0: x, y0: y, x1: x + 20, y1: y + 20, f: "rgb(255,255,255)", s: "rgb(30,150,90)", ga: 1, T: tick() });
        ops.push({ k: "t", t: String(r * 5 + c + 1), x: x + 10, y: y + 13, f: "rgb(60,60,60)", fs: 10, b: "alphabetic", ga: 1, T: tick() });
      }
    }
    ops.push({ k: "t", t: "₹100 STD", x: 40, y: 30, f: "rgb(40,40,40)", fs: 10, b: "alphabetic", ga: 1, T: tick() });
    return ops;
  }

  const cdata = {
    canvases: [
      { idx: 0, kind: "2d", w: 400, h: 400, last: 1045, n: 0, ops: roomOps(1000) },
      { idx: 1, kind: "2d", w: 400, h: 400, last: 5045, n: 0, ops: roomOps(5000) },
    ],
  };
  cdata.canvases.forEach((c) => (c.n = c.ops.length));
  const scanned = M.canvasScan(cdata);
  check("canvasScan rebuilds a room from the ops", !!(scanned && scanned.seats.length === 20),
    scanned && scanned.seats.length);
  if (scanned) {
    check("the most recently drawn canvas wins",
      scanned.seats.every((s) => s.ref.cv.idx === 1), scanned.seats.map((s) => s.ref.cv.idx).slice(0, 3));
    check("row labels are read from the canvas",
      JSON.stringify(Array.from(new Set(scanned.seats.map((s) => s.rowLabel)))) === JSON.stringify(["A", "B", "C", "D"]),
      Array.from(new Set(scanned.seats.map((s) => s.rowLabel))));
    check("the tier header is reported for the parser",
      scanned.tiers.some((t) => /₹100 STD/.test(t.t)), scanned.tiers);
    check("columns keep the pitch the seats were drawn at",
      scanned.seats.filter((s) => s.rowLabel === "A").map((s) => s.colIdx).join(",") === "0,1,2,3,4",
      scanned.seats.filter((s) => s.rowLabel === "A").map((s) => s.colIdx));
  }

  const tooThin = { canvases: [{ idx: 0, kind: "2d", w: 400, h: 400, last: 1, n: 2, ops: roomOps(0).slice(0, 8) }] };
  check("a canvas with almost no numbers is not a room", M.canvasScan(tooThin) === null);
  check("an empty snapshot scans to nothing", M.canvasScan({ canvases: [] }) === null);

  /* layout(): rows, printed labels, aisles as missing columns, x/y kept. */
  const items = [];
  for (let r = 0; r < 3; r++) {
    [0, 24, 72, 96].forEach((cx, i) => {
      items.push({ cx, cy: 20 + r * 30, label: String(r * 4 + i + 1), status: "available", ref: { n: r * 4 + i } });
    });
  }
  const rowLabels = [
    { t: "C", cx: -20, cy: 20 },
    { t: "B", cx: -20, cy: 50 },
    { t: "A", cx: -20, cy: 80 },
  ];
  const laid = M.layout(items, rowLabels, [], 20, 20);
  check("layout keeps every seat", laid.length === 12, laid.length);
  const rowA = laid.filter((s) => s.rowLabel === "A");
  check("printed row labels are attached to the right band",
    rowA.length === 4 && rowA.every((s) => s.y === 80), rowA.map((s) => [s.rowLabel, s.y]));
  check("a vertical aisle survives as missing columns",
    JSON.stringify(rowA.map((s) => s.colIdx)) === JSON.stringify([0, 1, 3, 4]),
    rowA.map((s) => s.colIdx));
  check("every seat keeps its centre for cross-aisle maths",
    laid.every((s) => typeof s.x === "number" && typeof s.y === "number"));
}

/* ------------------------------------------------------------------ */
/* 3. The payload contract, CCTL (L-to-R, 274 seats)                   */
/* ------------------------------------------------------------------ */

console.log("\nmapper payload: Capital Cinemas CCTL");
{
  const dom = new JSDOM(CCTL_HTML, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: CCTL_URL,
  });
  const win = dom.window;
  const Ctx = installCanvas(win);
  plainStyles(win);
  buildRail(win);

  win.eval(read("bmsMapperHook.js"));
  win.eval(read("bmsCanvasHook.js"));
  win.eval(read("metadata.js"));
  win.eval(read("bmsMapperEngine.js"));
  win.eval(read("bmsParser.js"));

  const surface = makeCanvas(win, Ctx, { width: 1200, height: 900, cssWidth: 900, cssHeight: 675, top: 100, left: 40 });
  win.document.getElementById("map").getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 });
  paintRoom(surface.ctx, { width: 1200, height: 900 });

  const lines = [];
  const origInfo = win.console.info;
  win.console.info = function () {
    lines.push(Array.prototype.slice.call(arguments).join(" "));
    return origInfo.apply(win.console, arguments);
  };

  const captured = win.__CineViewBmsHook.capture();
  check("the capture carries the mapper's ops for this room",
    !!(captured.mapper && captured.mapper.canvases.some((c) => c.n > 500)));
  const res = win.__CineViewBmsParser.parse({ captured });
  win.console.info = origInfo;

  check("the mapper builds a payload", !!(res && res.payload), res && res.reason);
  if (res && res.payload) {
    check("the mapper engine is the source", res.source === "mapper", res.source);
    check("the canvas pipeline built the room", res.diagnostics.mapperEngine === "canvas", res.diagnostics.mapperEngine);
    check("the mapper's own line was logged",
      lines.some((l) => /\[CineView 3D BMS\] mapper canvas:/.test(l)),
      lines.filter((l) => /mapper/.test(l)));
    check("the generic source line says mapper",
      lines.some((l) => /\[CineView 3D BMS\] source=mapper/.test(l)));

    check("274 seats come through the mapper", res.summary.seats === 274, res.summary.seats);
    check("12 rows, front row first",
      JSON.stringify(res.payload.rows.map((r) => r.rowLabel)) ===
        JSON.stringify(["AA", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "Z"]),
      res.payload.rows.map((r) => r.rowLabel));
    check("the mapper room dropped nothing",
      res.diagnostics.mapperRoom && res.diagnostics.mapperRoom.dropReason === "none" &&
        res.diagnostics.mapperRoom.used === 274,
      res.diagnostics.mapperRoom);

    const byLabel = new Map(res.payload.rows.map((r) => [r.rowLabel, r]));
    const cols = (label) => byLabel.get(label).seats.map((s) => s.colIndex);
    check("Z is a single unbroken block", cols("Z").every((c, i) => c === i), cols("Z"));
    check("J keeps both two-seat aisles as missing columns",
      cols("J")[6] - cols("J")[5] === 3 && cols("J")[20] - cols("J")[19] === 3, cols("J"));
    check("G starts past its 3-seat wing", cols("G")[0] === 3, cols("G")[0]);
    check("AA reaches column 29", cols("AA")[cols("AA").length - 1] === 29, cols("AA"));
    check("one cross aisle, reported on F",
      JSON.stringify(res.payload.rows.filter((r) => r.hasCrossAisleBefore).map((r) => r.rowLabel)) ===
        JSON.stringify(["F"]),
      res.payload.rows.filter((r) => r.hasCrossAisleBefore).map((r) => r.rowLabel));

    check("the gold tier is priced from the header",
      res.payload.tiers.some((t) => t.price === 330 && /GOLD/.test(t.name)), res.payload.tiers);
    check("the executive tier is priced from the header",
      res.payload.tiers.some((t) => t.price === 212 && /EXECUTIVE/.test(t.name)), res.payload.tiers);
    check("Z carries the gold price", byLabel.get("Z").price === 330, byLabel.get("Z").price);
    check("E carries the executive price", byLabel.get("E").price === 212, byLabel.get("E").price);

    const seat = (row, label) => byLabel.get(row).seats.filter((s) => s.label === String(label))[0];
    check("a sold seat is booked", seat("Z", 1).status === "booked", seat("Z", 1).status);
    check("a pre-selected seat is selected", seat("AA", 1).status === "selected", seat("AA", 1).status);
    check("a plain seat is available", seat("A", 1).status === "available", seat("A", 1).status);
    check("the bestseller hairline is still available", seat("G", 9).status === "available", seat("G", 9).status);
    const counts = { available: 0, booked: 0, selected: 0 };
    res.payload.rows.forEach((r) => r.seats.forEach((s) => counts[s.status]++));
    check("exactly two seats arrive selected", counts.selected === 2, counts);
    check("the room's booked count matches what was painted",
      counts.booked === 9, counts);

    check("every seat carries a domKey for click-back",
      res.payload.rows.every((r) => r.seats.every((s) => typeof s.domKey === "string" && s.domKey.length > 0)));
    const action = res.seatActions["AA-4"];
    check("a mapper canvas seat carries a page point", action && action.kind === "canvas", action);
    if (action) {
      const idx = Array.prototype.indexOf.call(win.document.querySelectorAll("canvas"), surface.canvas);
      check("the action names the canvas that drew the seat", action.canvasIdx === idx, [action.canvasIdx, idx]);
      check("the point is inside the canvas box",
        action.x >= 40 && action.x <= 40 + 900 && action.y >= 100 && action.y <= 100 + 675,
        [action.x, action.y]);
    }
    check("the screen stays at the bottom", res.payload.screenPosition === "bottom");
    check("the venue code survives the mapper path", res.payload.venueCode === "CCTL", res.payload.venueCode);
  }

  /* A quiet probe with no capture must not walk the document through the
     engine — the button-mount probe stays as cheap as it was. */
  const quietRes = win.__CineViewBmsParser.parse({ captured: null, quiet: true });
  check("a quiet probe never runs the mapper engine",
    !quietRes || quietRes.source !== "mapper" || !quietRes.diagnostics.mapperRoom,
    quietRes && [quietRes.source, quietRes.diagnostics.mapperRoom]);
}

/* ------------------------------------------------------------------ */
/* 4. Right-to-left numbering, CPVJ (printed labels, pre-selected)     */
/* ------------------------------------------------------------------ */

console.log("\nmapper payload: Cinepolis CPVJ, right-to-left");
{
  const CPVJ_URL = "https://in.bookmyshow.com/movies/vijayawada/seat-layout/ET00543712/CPVJ/10953/20261218";
  const html = `<!doctype html><html><body>
    <h1>Vishwambhara (Telugu)</h1>
    <div class="venue">Cinepolis: PVP Square Mall, Vijayawada | Fri, 18 December, 2026 | 07:20 PM</div>
    <div class="showtimes"><button class="time active" type="button"><span>07:20 PM</span><span>SC 3 4K</span></button></div>
    <div class="seat-map-wrap"><canvas id="map" width="1000" height="800"></canvas></div>
  </body></html>`;

  const CPVJ_ROWS = [
    { label: "M", blocks: [3, 3, 4, 3], top: 13 },
    { label: "L", blocks: [4, 4, 5, 4], top: 17 },
    { label: "K", blocks: [4, 4, 5, 4], top: 17 },
    { label: "J", blocks: [4, 4, 5, 4], top: 17 },
    { label: "I", blocks: [4, 4, 5, 4], top: 17 },
    { label: "H", blocks: [4, 4, 5, 4], top: 17 },
    { aisle: true },
    { label: "G", blocks: [9, 8, 3], top: 20 },
    { label: "F", blocks: [9, 8, 3], top: 20 },
    { label: "E", blocks: [9, 8, 3], top: 20 },
  ];
  const CPVJ_TIERS = [
    { at: 0, text: "₹345 VIP" },
    { at: 1, text: "₹227 PREMIUM" },
    { at: 7, text: "₹227 EXECUTIVE" },
  ];
  const PICKED = [
    { row: "L", number: 12 },
    { row: "M", number: 7 },
  ];
  const GREEN = "rgb(30,168,60)";

  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: CPVJ_URL });
  const win = dom.window;
  const Ctx = installCanvas(win);
  plainStyles(win);

  win.eval(read("bmsMapperHook.js"));
  win.eval(read("bmsCanvasHook.js"));
  win.eval(read("metadata.js"));
  win.eval(read("bmsMapperEngine.js"));
  win.eval(read("bmsParser.js"));

  const surface = makeCanvas(win, Ctx, { width: 1000, height: 800, cssWidth: 1000, cssHeight: 800, top: 80, left: 20 });
  const ctx = surface.ctx;

  function paintCpvj() {
    ctx.clearRect(0, 0, 1000, 800);
    ctx.fillStyle = "rgb(250,250,250)";
    ctx.fillRect(0, 0, 1000, 800);
    let y = 30;
    CPVJ_ROWS.forEach((spec, rowIndex) => {
      const tier = CPVJ_TIERS.filter((t) => t.at === rowIndex)[0];
      if (tier) {
        ctx.fillStyle = "rgb(40,40,40)";
        ctx.beginPath();
        ctx.fillText(tier.text, 8, y + 10);
        y += TIER_H;
      }
      if (spec.aisle) {
        y += ROW_LABEL_H;
        return;
      }
      ctx.fillStyle = "rgb(90,90,90)";
      ctx.beginPath();
      ctx.fillText(spec.label, 8, y + SEAT * 0.7);

      let col = 0;
      let next = spec.top;
      spec.blocks.forEach((count, bi) => {
        for (let k = 0; k < count; k++) {
          const number = next - k;
          const x = GUTTER + col * PITCH;
          const picked = PICKED.some((p) => p.row === spec.label && p.number === number);
          ctx.fillStyle = picked ? GREEN : "rgb(255,255,255)";
          ctx.strokeStyle = picked ? GREEN : "rgb(30,150,90)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(x, y, SEAT, SEAT, 3);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = picked ? "rgb(255,255,255)" : "rgb(60,60,60)";
          ctx.beginPath();
          ctx.fillText(String(number), x + 6, y + SEAT * 0.7);
          col += 1;
        }
        next -= count;
        if (bi < spec.blocks.length - 1) col += 2;
      });
      y += ROW_LABEL_H + 4;
    });
    ctx.fillStyle = "rgb(80,80,80)";
    ctx.beginPath();
    ctx.fillText("All eyes this way please", 420, y + 30);
  }

  paintCpvj();
  const captured = win.__CineViewBmsHook.capture();
  const res = win.__CineViewBmsParser.parse({ captured });

  check("the mapper returns a payload for CPVJ", !!(res && res.payload), res && res.reason);
  if (res && res.payload) {
    check("CPVJ came through the mapper", res.source === "mapper", res.source);
    const rows = res.payload.rows;
    const byRow = new Map(rows.map((r) => [r.rowLabel, r]));
    check("nine rows, front row first",
      JSON.stringify(rows.map((r) => r.rowLabel)) === JSON.stringify(["E", "F", "G", "H", "I", "J", "K", "L", "M"]),
      rows.map((r) => r.rowLabel));

    const labelsOf = (label) => byRow.get(label).seats.map((s) => s.label);
    check("G is printed 20 on the left and 1 on the right",
      labelsOf("G")[0] === "20" && labelsOf("G")[19] === "1", [labelsOf("G")[0], labelsOf("G")[19]]);
    check("G's aisle splits 20..4 from 3..1 without relabelling",
      JSON.stringify(labelsOf("G")) ===
        JSON.stringify(["20", "19", "18", "17", "16", "15", "14", "13", "12", "11", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1"]),
      labelsOf("G"));
    check("M is printed 13 down to 1, left to right",
      JSON.stringify(labelsOf("M")) ===
        JSON.stringify(["13", "12", "11", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1"]),
      labelsOf("M"));
    check("ids are built from the printed label",
      byRow.get("G").seats[0].id === "G-20" && byRow.get("M").seats[0].id === "M-13",
      [byRow.get("G").seats[0].id, byRow.get("M").seats[0].id]);

    const colsOfG = byRow.get("G").seats.map((s) => s.colIndex);
    check("G's columns keep the two aisles",
      colsOfG[9] - colsOfG[8] === 3 && colsOfG[17] - colsOfG[16] === 3, colsOfG);
    check("columns run left to right even when the numbers run right to left",
      colsOfG.every((c, i) => i === 0 || c > colsOfG[i - 1]), colsOfG);

    const pickedOn = (row, label) => {
      const seat = byRow.get(row).seats.filter((s) => s.label === label)[0];
      return seat && seat.status;
    };
    check("the seat the user picked on L is selected", pickedOn("L", "12") === "selected", pickedOn("L", "12"));
    check("the seat the user picked on M is selected", pickedOn("M", "7") === "selected", pickedOn("M", "7"));
    const selCount = rows.reduce((n, r) => n + r.seats.filter((s) => s.status === "selected").length, 0);
    check("exactly two seats arrive selected", selCount === 2, selCount);
    check("a white box with a green hairline is still available",
      pickedOn("L", "11") === "available", pickedOn("L", "11"));

    check("VIP is priced 345", byRow.get("M").price === 345, byRow.get("M").price);
    check("premium rows are priced 227", byRow.get("L").price === 227, byRow.get("L").price);
    check("executive rows are priced 227", byRow.get("G").price === 227, byRow.get("G").price);
    check("the payload reports the second venue's code",
      res.payload.venueCode === "CPVJ", res.payload.venueCode);
  }
}

/* ------------------------------------------------------------------ */
/* 5. The DOM pipeline                                                 */
/* ------------------------------------------------------------------ */

console.log("\nmapper DOM: same-size boxes become seats");
{
  const html = `<!doctype html><html><body>
    <h1>Avengers: Doomsday (3D)(Telugu) - Telugu</h1>
    <div class="venue">Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM</div>
    <div class="tier">₹250 PREMIUM</div>
    <div class="seat-layout">
      <div class="row-label-rail"><span class="row-label">D</span><span class="row-label">C</span><span class="row-label">B</span><span class="row-label">A</span></div>
      <div class="seat-row"><div class="seat">1</div><div class="seat">2</div><div class="seat">3</div><div class="seat">4</div><div class="seat">5</div><div class="seat">6</div><div class="seat">7</div><div class="seat">8</div></div>
      <div class="seat-row"><div class="seat">1</div><div class="seat">2</div><div class="seat">3</div><div class="seat">4</div><div class="seat">5</div><div class="seat">6</div><div class="seat">7</div><div class="seat">8</div></div>
      <div class="seat-row"><div class="seat">1</div><div class="seat">2</div><div class="seat sold">3</div><div class="seat">4</div><div class="seat">5</div><div class="seat">6</div><div class="seat">7</div><div class="seat">8</div></div>
      <div class="seat-row"><div class="seat">1</div><div class="seat selected">2</div><div class="seat">3</div><div class="seat">4</div><div class="seat">5</div><div class="seat">6</div><div class="seat">7</div><div class="seat">8</div></div>
    </div>
    <div class="seat-legend"><span class="available">Available</span><span class="sold">Sold</span></div>
  </body></html>`;

  const dom = new JSDOM(html, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: CCTL_URL,
  });
  const win = dom.window;
  installCanvas(win);

  /* Real geometry: seat rows are wider than a seat, so the detectors see
     thirty-two boxes and never mistake a row for a chair. */
  win.Element.prototype.getBoundingClientRect = function () {
    const cls = typeof this.className === "string" ? this.className : "";
    if (cls === "seat-row") {
      const rows = Array.from(this.parentElement.querySelectorAll(".seat-row"));
      const r = rows.indexOf(this);
      return { top: 100 + r * 30, left: 40, width: 8 * 26, height: 22, right: 40 + 8 * 26, bottom: 122 + r * 30 };
    }
    if (/\bseat\b/.test(cls) && !/seat-row|seat-layout|seat-legend/.test(cls)) {
      const rowEl = this.closest(".seat-row");
      const rows = Array.from(this.closest(".seat-layout").querySelectorAll(".seat-row"));
      const r = rows.indexOf(rowEl);
      const c = Array.from(rowEl.children).indexOf(this);
      return { top: 100 + r * 30, left: 40 + c * 26, width: 22, height: 22, right: 62 + c * 26, bottom: 122 + r * 30 };
    }
    if (cls === "row-label") {
      const rail = this.parentElement;
      const idx = Array.from(rail.children).indexOf(this);
      return { top: 100 + idx * 30, left: 8, width: 18, height: 22, right: 26, bottom: 122 + idx * 30 };
    }
    if (cls === "tier") return { top: 60, left: 40, width: 120, height: 20, right: 160, bottom: 80 };
    return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 };
  };
  win.getComputedStyle = (el) => {
    const cls = typeof el.className === "string" ? el.className : "";
    let bg = "rgba(0, 0, 0, 0)";
    let border = "rgba(0, 0, 0, 0)";
    if (/\bselected\b/.test(cls)) bg = "rgb(52,168,83)";
    else if (/\bsold\b/.test(cls)) bg = "rgb(205,205,205)";
    else if (/\bseat\b/.test(cls) && !/seat-row|seat-layout|seat-legend/.test(cls)) {
      bg = "rgb(255,255,255)";
      border = "rgb(30,150,90)";
    }
    return {
      backgroundColor: bg,
      color: "rgb(40,40,40)",
      borderTopColor: border,
      borderTopWidth: "1px",
      borderTopStyle: "solid",
      opacity: "1",
      pointerEvents: "auto",
      overflowY: "visible",
      overflowX: "visible",
    };
  };

  win.eval(read("metadata.js"));
  win.eval(read("bmsMapperEngine.js"));
  win.eval(read("bmsParser.js"));

  const res = win.__CineViewBmsParser.parse({ captured: null });
  check("the mapper DOM path returns a payload", !!(res && res.payload), res && res.reason);
  if (res && res.payload) {
    check("the source is the mapper", res.source === "mapper", res.source);
    check("the DOM detector built the room", res.diagnostics.mapperEngine === "dom", res.diagnostics.mapperEngine);
    check("32 seat elements became 32 seats", res.summary.seats === 32, res.summary.seats);

    const rows = res.payload.rows;
    check("four rows, front row first",
      JSON.stringify(rows.map((r) => r.rowLabel)) === JSON.stringify(["A", "B", "C", "D"]),
      rows.map((r) => r.rowLabel));

    const statusOf = (row, n) =>
      rows.filter((r) => r.rowLabel === row)[0].seats.filter((s) => Number(s.label) === n)[0].status;
    check("the sold DOM seat is booked", statusOf("B", 3) === "booked", statusOf("B", 3));
    check("the green DOM seat is selected", statusOf("A", 2) === "selected", statusOf("A", 2));
    check("a plain DOM seat is available", statusOf("A", 1) === "available", statusOf("A", 1));

    check("columns run 0..7 across the row",
      JSON.stringify(rows[0].seats.map((s) => s.colIndex)) === JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7]),
      rows[0].seats.map((s) => s.colIndex));
    check("the DOM tier header prices every row",
      rows.every((r) => r.price === 250 && /PREMIUM/.test(r.tierName)),
      rows.map((r) => [r.tierName, r.price]));
    check("DOM seats carry a domKey and a dom click action",
      rows[0].seats.every((s) => typeof s.domKey === "string" && s.domKey.length > 0) &&
        !!res.seatActions["A-1"] && res.seatActions["A-1"].kind === "dom",
      res.seatActions["A-1"]);
  }
}

/* ------------------------------------------------------------------ */
/* 6. CINEVIEW_TOGGLE_SEAT: click-back and the live re-read             */
/* ------------------------------------------------------------------ */

console.log("\ntoggle: the mapper's click target, then the room is re-read");
{
  const html = `<!doctype html><html><body>
    <h1>Avengers: Doomsday (3D)(Telugu) - Telugu</h1>
    <div class="venue">Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM</div>
    <div class="seat-map-wrap"><canvas id="map" width="600" height="400"></canvas></div>
    <div class="dom-seat" data-cineview-seat="A-1">1</div>
  </body></html>`;
  const dom = new JSDOM(html, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: CCTL_URL,
  });
  const win = dom.window;
  const Ctx = installCanvas(win);
  plainStyles(win);

  /* content.js reads the route table when it loads, so routes come first. */
  win.eval(read("routes.js"));
  win.eval(read("metadata.js"));
  win.eval(read("bmsMapperHook.js"));
  win.eval(read("bmsCanvasHook.js"));
  win.eval(read("bmsMapperEngine.js"));
  win.eval(read("bmsParser.js"));

  /* The chrome surface content.js touches at load time. */
  win.chrome = {
    runtime: {
      lastError: null,
      onMessage: { addListener: function () {} },
      sendMessage: function (_msg, cb) {
        if (cb) cb({ ok: false, reason: "no worker in tests" });
      },
    },
    storage: {
      sync: {
        get: function (defaults, cb) {
          if (cb) cb(defaults);
        },
      },
    },
  };

  win.eval(read("content.js"));
  const C = win.__CineViewContent;

  /* A small room on the canvas, so the re-read has something to find. */
  const surface = makeCanvas(win, Ctx, { width: 600, height: 400, cssWidth: 600, cssHeight: 400, top: 50, left: 20 });
  const ctx = surface.ctx;
  ctx.clearRect(0, 0, 600, 400);
  ctx.fillStyle = "rgb(250,250,250)";
  ctx.fillRect(0, 0, 600, 400);
  for (let r = 0; r < 3; r++) {
    const y = 40 + r * 30;
    ctx.fillStyle = "rgb(90,90,90)";
    ctx.beginPath();
    ctx.fillText(String.fromCharCode(67 - r), 10, y + 15);
    for (let c = 0; c < 8; c++) {
      const x = 40 + c * 26;
      ctx.fillStyle = "rgb(255,255,255)";
      ctx.strokeStyle = "rgb(30,150,90)";
      ctx.beginPath();
      ctx.roundRect(x, y, 20, 20, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgb(60,60,60)";
      ctx.beginPath();
      ctx.fillText(String(c + 1), x + 7, y + 14);
    }
  }

  const canvasIdx = Array.prototype.indexOf.call(win.document.querySelectorAll("canvas"), surface.canvas);
  const events = [];
  ["pointerover", "pointerenter", "pointermove", "pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach((type) => {
    surface.canvas.addEventListener(type, () => events.push(type));
  });

  let fullParses = 0;
  const origParse = win.__CineViewBmsParser.parse;
  win.__CineViewBmsParser.parse = function (opts) {
    if (opts && opts.captured) fullParses++;
    return origParse.apply(this, arguments);
  };

  /* --- canvas seat: the mapper's point on the mapper's canvas --- */
  C.state.seatActions = { "C-5": { kind: "canvas", x: 160, y: 55, canvasIdx: canvasIdx } };
  C.applyToggle({ seatId: "C-5", selected: true });

  const domEl = win.document.querySelector("[data-cineview-seat='A-1']");
  let domClicks = 0;
  domEl.addEventListener("click", () => domClicks++);

  /* --- DOM seat: the mapper's element, clicked directly --- */
  C.state.seatActions = { "A-1": { kind: "dom", key: "A-1" } };
  C.applyToggle({ seatId: "A-1", domKey: "A-1", selected: true });

  /* The surface a real viewer would be listening on: sendLayout posts to
     state.iframe.contentWindow, so the test gives it a frame and watches the
     frame's own window for the layout bundle. */
  const frame = win.document.createElement("iframe");
  win.document.body.appendChild(frame);
  C.state.iframe = frame;
  C.state.viewerOrigin = win.location.origin;
  const sent = [];
  frame.contentWindow.addEventListener("message", (e) => {
    if (e.data && e.data.type) sent.push(e.data);
  });

  setTimeout(() => {
    check("the canvas toggle dispatched the pointer sequence on its own canvas",
      events.indexOf("pointerdown") >= 0 && events.indexOf("click") >= 0, events);
    check("the click landed on the canvas the mapper named",
      events.length > 0 && canvasIdx >= 0, canvasIdx);
    check("the DOM toggle clicked the seat element", domClicks === 1, domClicks);
    check("both toggles re-read the live room",
      fullParses >= 2, fullParses);
    const layouts = sent.filter((m) => m.type === "CINEVIEW_LOAD_LAYOUT");
    check("the re-read sent the updated room to the viewer",
      layouts.length >= 1 && layouts.some((m) => m.summary && m.summary.seats === 24),
      layouts.map((m) => m.summary && `${m.summary.seats} seats/${m.summary.rows} rows`));

    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }, 700);
}
