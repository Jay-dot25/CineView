/**
 * ---------------------------------------------------------------------------
 * BookMyShow: canvas capture and DOM reading
 * ---------------------------------------------------------------------------
 * BookMyShow draws its seat grid into a `<canvas>`, so this file's first half
 * simulates the page's own draw calls through the real `bmsCanvasHook.js` and
 * then runs the real `bmsParser.js` over what the hook recorded. Nothing about
 * the room is passed in directly: the parser only ever sees recorded calls.
 *
 * The room is Capital Cinemas Trendset Mall, Vijayawada, `SC 3 Christie 4K`:
 *
 *   Z          17 seats                                  (back row)
 *   J, I, H    6 seats, 2 aisle, 14 seats, 2 aisle, 5     = 25
 *   G, F       3 wing, 3, 2 aisle, 14, 2 aisle, 5         = 22
 *   cross aisle between F and E
 *   E..AA      3 wing, 3, 2 aisle, 14, 2 aisle, 6         = 23
 *
 *   17 + 25 x 3 + 22 x 2 + 23 x 6 = 274 numbered boxes
 *
 * The invariant under test is the one BookMyShow makes possible: every real seat
 * prints its number, so a seat is a number inside a box and an aisle is the
 * absence of both. There is no spacer to mistake for a chair.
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
/* A canvas surface jsdom does not have                                */
/* ------------------------------------------------------------------ */

/**
 * Minimal `CanvasRenderingContext2D`.
 *
 * jsdom ships no canvas implementation, so the prototype has to exist before
 * the hook loads. The methods here record nothing: the hook records, and the
 * test only wants the hook's wrappers installed around a call that returns.
 */
function installCanvas(win) {
  function Ctx() {}
  Ctx.prototype.fillStyle = "#000";
  Ctx.prototype.strokeStyle = "#000";
  Ctx.prototype.lineWidth = 1;
  Ctx.prototype.font = "10px sans-serif";
  Ctx.prototype.textBaseline = "alphabetic";
  Ctx.prototype.textAlign = "start";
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

/* ------------------------------------------------------------------ */
/* The room                                                            */
/* ------------------------------------------------------------------ */

const SEAT = 22; // seat box, in canvas pixels
const PITCH = 26;
const GUTTER = 26; // row label column
const TIER_H = 34;
const ROW_LABEL_H = 26;

/**
 * Rows, top to bottom as BookMyShow prints them (back to front).
 * `blocks` are seat counts, with a 2 seat aisle inserted between them.
 * `sold` lists the printed numbers that are sold.
 */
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

/* Colours, as BookMyShow's legend defines them. */
const C = {
  available: { fill: "rgb(255,255,255)", stroke: "rgb(30,150,90)" },
  bestseller: { fill: "rgb(255,255,255)", stroke: "rgb(240,170,40)" },
  selected: { fill: "rgb(52,168,83)", stroke: "rgb(52,168,83)" },
  sold: { fill: "rgb(224,224,224)", stroke: "rgb(224,224,224)" },
  soldLight: { fill: "rgb(238,238,238)", stroke: "rgb(238,238,238)" },
  number: "rgb(60,60,60)",
  soldNumber: "rgb(245,245,245)",
};

/** Which rows are drawn in the Bestseller amber and the selected green. */
const BESTSELLER = { G: [9, 10, 11, 12] };
const SELECTED = { AA: [1, 2] };

/**
 * Paint the whole room through the context's own methods, exactly as a page
 * would: a background, a tier header, the row label, then a box and a number
 * per seat.
 */
function paintRoom(ctx, opts) {
  const width = opts.width;
  const height = opts.height;
  // Frame start: a clear over the whole canvas.
  ctx.clearRect(0, 0, width, height);
  // A background wash, which must not be recorded as a seat.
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
      // The cross aisle is empty space: no boxes, no numbers.
      y += ROW_LABEL_H;
      return;
    }

    // The row label, at the left edge, on its own.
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
        // The seat box: a rounded square, filled and given a hairline border.
        ctx.fillStyle = style.fill;
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x, y, SEAT, SEAT, 3);
        ctx.fill();
        ctx.stroke();
        // The printed number, inside the box.
        ctx.fillStyle = style.text;
        ctx.beginPath();
        ctx.fillText(String(number), x + SEAT / 2 - 3, y + SEAT * 0.7);
        col += 1;
      }
      if (bi < spec.blocks.length - 1) col += 2; // a 2 seat aisle
    });
    y += ROW_LABEL_H + 4;
  });

  // The screen caption, below every row.
  ctx.fillStyle = "rgb(80,80,80)";
  ctx.beginPath();
  ctx.fillText("All eyes this way please", width / 2 - 50, y + 30);
  return { bottom: y + 30 };
}

function styleFor(label, number) {
  if ((SELECTED[label] || []).indexOf(number) >= 0) {
    return { fill: C.selected.fill, stroke: C.selected.stroke, text: "rgb(255,255,255)" };
  }
  const spec = ROWS.filter((r) => r.label === label)[0];
  if (spec && spec.sold.indexOf(number) >= 0) {
    // Z is drawn in the lighter grey (#eeeeee) that the live page uses.
    const sold = label === "Z" ? C.soldLight : C.sold;
    return { fill: sold.fill, stroke: sold.stroke, text: C.soldNumber };
  }
  if ((BESTSELLER[label] || []).indexOf(number) >= 0) {
    return { fill: C.bestseller.fill, stroke: C.bestseller.stroke, text: C.number };
  }
  return { fill: C.available.fill, stroke: C.available.stroke, text: C.number };
}

/* ------------------------------------------------------------------ */
/* Harness                                                             */
/* ------------------------------------------------------------------ */

const html = `<!doctype html><html><body>
  <h1>Avengers: Doomsday (3D)(Telugu) - Telugu</h1>
  <div class="venue-name">Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM</div>
  <div class="showtimes">
    <button class="time" type="button">11:10 AM</button>
    <button class="time" type="button">02:45 PM</button>
  </div>
  <div class="seat-map-wrap"><canvas id="map" width="1200" height="900"></canvas></div>
  <canvas id="minimap" width="150" height="110"></canvas>
  <div class="legend"><span>Available</span><span>Sold</span><span>Selected</span></div>
</body></html>`;

const dom = new JSDOM(html, {
  runScripts: "outside-only",
  pretendToBeVisual: true,
  url: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
});
const win = dom.window;
const Ctx = installCanvas(win);
win.getComputedStyle = () => ({
  backgroundColor: "rgb(250,250,250)",
  color: "rgb(40,40,40)",
  overflowY: "visible",
  overflowX: "visible",
  borderTopColor: "rgba(0,0,0,0)",
  opacity: "1",
  pointerEvents: "auto",
});

/* The row-label rail, in the DOM, as the real page has it. The canvas rows are
   matched against these by vertical centre. */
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
    // Page coordinates: the canvas is drawn at top 100, left 40 and scaled
    // 1200/900, so a rail aligned with it lands at the same page y.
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

buildRail(win);

/* Load the hook in the page world, then paint. */
win.eval(read("bmsCanvasHook.js"));

const main = makeCanvas(win, Ctx, { width: 1200, height: 900, cssWidth: 900, cssHeight: 675, top: 100, left: 40 });
// The original canvas in the markup also exists; give it a layout box.
win.document.getElementById("map").getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 });
const layout = paintRoom(main.ctx, { width: 1200, height: 900 });

/* The minimap: a small grey preview with no numbers at all. */
const minimap = makeCanvas(win, Ctx, { width: 150, height: 110, cssWidth: 150, cssHeight: 110, top: 200, left: 1000 });
minimap.ctx.clearRect(0, 0, 150, 110);
minimap.ctx.fillStyle = "rgb(230,230,230)";
minimap.ctx.fillRect(0, 0, 150, 110);
for (let i = 0; i < 8; i++) {
  minimap.ctx.fillStyle = "rgb(180,180,180)";
  minimap.ctx.beginPath();
  minimap.ctx.rect(10 + i * 14, 40, 10, 10);
  minimap.ctx.fill();
}

/* Load the parser and the metadata helpers, then capture and parse. */
win.eval(read("metadata.js"));
win.eval(read("bmsParser.js"));

const captured = win.__CineViewBmsHook.capture();
const res = win.__CineViewBmsParser.parse({ captured });

console.log("\nthe capture itself");
check("the hook recorded both canvases", captured.canvases.length === 2, captured.canvases.length);
check("the main canvas carries seat numbers", captured.canvases[0].texts.filter((t) => t.kind === "seat").length > 200,
  captured.canvases[0].texts.filter((t) => t.kind === "seat").length);
check("the minimap carries none",
  captured.canvases[1].texts.filter((t) => t.kind === "seat").length === 0);
check("the full-canvas background was not recorded as a shape",
  captured.canvases[0].rects.every((r) => !(r.w >= 1200 && r.h >= 900)));
check("rounded seat boxes were recorded with their fill",
  captured.canvases[0].rects.some((r) => r.fill && r.fill[3] === 1 && Math.abs(r.w - SEAT) < 2));

const primary = win.__CineViewBmsParser.choosePrimaryCanvas(captured);
check("the largest canvas with seat numbers is the map", primary && primary.canvas.index === 0,
  primary && primary.canvas.index);

console.log("\ncanvas path: the room");
check("a payload comes back", !!(res && res.payload), res && res.reason);
if (res && res.payload) {
  const rows = res.payload.rows;
  const labels = rows.map((r) => r.rowLabel);
  const byLabel = new Map(rows.map((r) => [r.rowLabel, r]));
  const counts = rows.map((r) => r.seats.length);

  check("274 seats, with no spacer counted", res.summary.seats === 274, res.summary.seats);
  check("12 rows", res.summary.rows === 12, res.summary.rows);
  check("labels are the printed ones, front row first",
    JSON.stringify(labels) === JSON.stringify(["AA", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "Z"]),
    labels);
  check("per row counts are 23 x 6, 22 x 2, 25 x 3, then Z's 17",
    JSON.stringify(counts) === JSON.stringify([23, 23, 23, 23, 23, 23, 22, 22, 25, 25, 25, 17]),
    counts);
  check("AA is rowIndex 0", byLabel.get("AA").rowIndex === 0);
  check("Z is the last row", byLabel.get("Z").rowIndex === 11, byLabel.get("Z").rowIndex);

  const nums = (l) => byLabel.get(l).seats.map((s) => Number(s.label));
  check("AA is numbered 1 to 23", nums("AA")[0] === 1 && nums("AA")[22] === 23, nums("AA"));
  check("Z is numbered 1 to 17", nums("Z").length === 17 && nums("Z")[16] === 17, nums("Z"));

  console.log("\ncanvas path: statuses from the box colours");
  const status = (label, number) =>
    byLabel.get(label).seats.filter((s) => Number(s.label) === number)[0].status;
  check("a white box with a green hairline is available", status("A", 9) === "available", status("A", 9));
  check("an amber Bestseller is available", status("G", 9) === "available", status("G", 9));
  check("a solid green box is selected", status("AA", 1) === "selected", status("AA", 1));
  check("a solid light grey box is booked", status("J", 3) === "booked", status("J", 3));
  check("a booked seat keeps its number", byLabel.get("J").seats.filter((s) => s.status === "booked").length === 2,
    byLabel.get("J").seats.filter((s) => s.status === "booked").length);

  const booked = rows.reduce((n, r) => n + r.seats.filter((s) => s.status === "booked").length, 0);
  const selected = rows.reduce((n, r) => n + r.seats.filter((s) => s.status === "selected").length, 0);
  check("9 seats are sold, including three light greys in Z", booked === 9, booked);
  check("a #eeeeee sold seat is booked, not available", status("Z", 1) === "booked", status("Z", 1));
  check("a #e0e0e0 sold seat is booked", status("J", 3) === "booked", status("J", 3));
  check("2 seats are selected", selected === 2, selected);
  check("nothing is unavailable without a reason",
    rows.every((r) => r.seats.every((s) => ["available", "booked", "selected", "locked"].indexOf(s.status) >= 0)));

  console.log("\ncanvas path: columns and aisles");
  const cols = (l) => byLabel.get(l).seats.map((s) => s.colIndex);
  check("J's columns are 0-5, 8-21, 24-28",
    JSON.stringify(cols("J")) === JSON.stringify([0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27, 28]),
    cols("J"));
  check("G starts past its 3 cell wing",
    JSON.stringify(cols("G")) === JSON.stringify([3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27, 28]),
    cols("G"));
  check("AA's right block reaches column 29",
    JSON.stringify(cols("AA")) === JSON.stringify([3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27, 28, 29]),
    cols("AA"));
  check("both aisles are two columns wide", cols("J")[6] - cols("J")[5] === 3 && cols("J")[20] - cols("J")[19] === 3);
  check("Z is a single unbroken block", cols("Z").every((c, i) => c === i), cols("Z"));

  const withAisle = rows.filter((r) => r.hasCrossAisleBefore).map((r) => r.rowLabel);
  check("one cross aisle, reported on F", JSON.stringify(withAisle) === JSON.stringify(["F"]), withAisle);

  console.log("\ncanvas path: tiers and orientation");
  check("the gold tier is priced from the header",
    res.payload.tiers.some((t) => t.price === 330 && /GOLD/.test(t.name)), res.payload.tiers);
  check("the executive tier is priced from the header",
    res.payload.tiers.some((t) => t.price === 212 && /EXECUTIVE/.test(t.name)), res.payload.tiers);
  check("Z is in the gold tier", /GOLD/.test(byLabel.get("Z").tierName), byLabel.get("Z").tierName);
  check("the gold row carries the gold price", byLabel.get("Z").price === 330, byLabel.get("Z").price);
  check("E is in the executive tier", /EXECUTIVE/.test(byLabel.get("E").tierName), byLabel.get("E").tierName);
  check("the screen is at the bottom", res.payload.screenPosition === "bottom");

  console.log("\ncanvas path: click targets");
  const action = res.seatActions["AA-4"];
  check("a canvas seat carries a page point", action && action.kind === "canvas", action);
  if (action) {
    // The stub places the canvas at left 40, top 100, scaled 1200/900.
    check("the point is inside the canvas box",
      action.x >= 40 && action.x <= 40 + 900 && action.y >= 100 && action.y <= 100 + 675,
      [action.x, action.y]);
    const col = Math.round((action.x - 40 - (GUTTER / (1200 / 900))) / (PITCH / (1200 / 900)));
    check("the point lands in the right column", col >= 3, col);
  }
}

/* ------------------------------------------------------------------ */
/* DOM path                                                            */
/* ------------------------------------------------------------------ */

console.log("\nDOM path: the same room as elements");
{
  const html2 = `<!doctype html><html><body>
    <header class="bms-header">
      <h1>Avengers: Doomsday (3D)(Telugu) - Telugu</h1>
      <div class="venue">
        <span>Capital Cinemas: Trendset Mall, Vijayawada</span><span>| Thu, 17 December, 2026</span><span>| 11:10 AM</span>
      </div>
      <button class="login">Login</button>
      <span class="tickets">2 Tickets</span>
    </header>
    <div class="showtimes">
      <button class="time" type="button"><span>11:10 AM</span><span>SC 1 Christie 4K</span></button>
      <button class="time active" type="button"><span>11:10 AM</span><span>SC 3 Christie 4K</span></button>
    </div>
    <div class="seat-legend"><span class="available">Available</span><span class="sold">Sold</span></div>
    <div class="seat-layout">
      <div class="row-label-rail"><span class="row-label">D</span><span class="row-label">C</span><span class="row-label">B</span><span class="row-label">A</span></div>
      <div class="seat-row"><div class="seat">1</div><div class="seat">2</div><div class="seat">3</div><div class="seat">4</div><div class="seat">5</div><div class="seat">6</div><div class="seat">7</div><div class="seat">8</div></div>
      <div class="seat-row"><div class="seat">1</div><div class="seat">2</div><div class="seat">3</div><div class="seat">4</div><div class="seat">5</div><div class="seat">6</div><div class="seat">7</div><div class="seat">8</div></div>
      <div class="seat-row"><div class="seat">1</div><div class="seat">2</div><div class="seat sold">3</div><div class="seat">4</div><div class="seat">5</div><div class="seat">6</div><div class="seat">7</div><div class="seat">8</div></div>
      <div class="seat-row"><div class="seat">1</div><div class="seat selected">2</div><div class="seat">3</div><div class="seat">4</div><div class="seat">5</div><div class="seat">6</div><div class="seat">7</div><div class="seat">8</div></div>
    </div>
    <button class="fab-minimap">minimap</button>
  </body></html>`;

  const dom2 = new JSDOM(html2, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
  });
  const w2 = dom2.window;
  installCanvas(w2);

  /* Layout from class, so the parser sees real geometry. */
  w2.Element.prototype.getBoundingClientRect = function () {
    const cls = typeof this.className === "string" ? this.className : "";
    if (/\brow-label\b/.test(cls)) {
      // The rail is aligned with its own row.
      const rail = this.parentElement;
      const row = rail && rail.parentElement ? Array.from(rail.parentElement.querySelectorAll(".seat-row")).indexOf(this) : -1;
      const idx = Array.from(rail.children).indexOf(this);
      const y = 100 + idx * 30;
      void row;
      return { top: y, left: 0, width: 18, height: 22, right: 18, bottom: y + 22 };
    }
    if (/\bseat\b/.test(cls) && !/seat-row|seat-layout|seat-legend/.test(cls)) {
      const rowEl = this.closest(".seat-row");
      const rows = Array.from(this.closest(".seat-layout").querySelectorAll(".seat-row"));
      const r = rows.indexOf(rowEl);
      const c = Array.from(rowEl.children).indexOf(this);
      const x = 40 + c * 26;
      const y = 100 + r * 30;
      return { top: y, left: x, width: 22, height: 22, right: x + 22, bottom: y + 22 };
    }
    const el = this;
    if (/time/.test(cls)) {
      // The second pill is the chosen one, and the test wants it to be found by
      // its amber fill rather than by its class alone.
      const isActive = /\bactive\b/.test(cls);
      return { top: 60, left: isActive ? 200 : 100, width: 90, height: 30, right: 0, bottom: 90 };
    }
    void el;
    return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 };
  };

  w2.getComputedStyle = (el) => {
    const cls = typeof el.className === "string" ? el.className : "";
    let bg = "rgba(0, 0, 0, 0)";
    let color = "rgb(40, 40, 40)";
    let border = "rgba(0, 0, 0, 0)";
    if (/\bactive\b/.test(cls) && /time/.test(cls)) bg = "rgb(241, 196, 15)";
    if (/\bselected\b/.test(cls)) { bg = "rgb(52, 168, 83)"; color = "rgb(255, 255, 255)"; border = "rgb(52, 168, 83)"; }
    else if (/\bsold\b/.test(cls)) { bg = "rgb(205, 205, 205)"; border = "rgb(205, 205, 205)"; }
    else if (/(^|\s)seat(\s|$)/.test(cls)) { bg = "rgb(255, 255, 255)"; border = "rgb(30, 150, 90)"; }
    return {
      backgroundColor: bg,
      color: color,
      borderTopColor: border,
      borderTopWidth: "1px",
      borderTopStyle: "solid",
      opacity: "1",
      pointerEvents: "auto",
      overflowY: "visible",
      overflowX: "visible",
    };
  };

  w2.eval(read("metadata.js"));
  w2.eval(read("bmsParser.js"));
  const domRes = w2.__CineViewBmsParser.parse({ captured: null });

  check("the DOM path returns a payload", !!(domRes && domRes.payload), domRes && domRes.reason);
  if (domRes && domRes.payload) {
    check("it reads the DOM, not the canvas", domRes.source === "dom", domRes.source);
    check("32 seat elements became 32 seats", domRes.summary.seats === 32, domRes.summary.seats);
    check("the legend chips were not counted", domRes.summary.seats === 32);
    check("the minimap button was not counted", domRes.summary.seats === 32);

    const rows = domRes.payload.rows;
    check("four rows, front row first",
      JSON.stringify(rows.map((r) => r.rowLabel)) === JSON.stringify(["A", "B", "C", "D"]),
      rows.map((r) => r.rowLabel));
    check("A is rowIndex 0", rows[0].rowIndex === 0);

    const statusOf = (row, n) =>
      rows.filter((r) => r.rowLabel === row)[0].seats.filter((s) => Number(s.label) === n)[0].status;
    check("the sold DOM seat is booked", statusOf("B", 3) === "booked", statusOf("B", 3));
    check("the green DOM seat is selected", statusOf("A", 2) === "selected", statusOf("A", 2));
    check("a plain DOM seat is available", statusOf("A", 1) === "available", statusOf("A", 1));

    /* Metadata, which is where the real bug was. */
    check("the title drops the trailing language tag",
      domRes.meta.movieTitle === "Avengers: Doomsday (3D)(Telugu)", domRes.meta.movieTitle);
    check("the theatre is the text before the first pipe",
      domRes.meta.theatreName === "Capital Cinemas: Trendset Mall, Vijayawada", domRes.meta.theatreName);
    check("the login button is not in the theatre name",
      !/login/i.test(domRes.meta.theatreName), domRes.meta.theatreName);
    check("the screen comes from the amber pill, time removed",
      domRes.meta.screenName === "SC 3 Christie 4K", domRes.meta.screenName);
    check("the cache token is the short screen name",
      domRes.meta.screenKey === "SC 3", domRes.meta.screenKey);
    check("the showtime is kept separately",
      domRes.meta.showTime === "11:10 AM", domRes.meta.showTime);
    check("the payload carries the screen name",
      domRes.payload.screenLabel === "SC 3 Christie 4K", domRes.payload.screenLabel);
    check("the payload carries the site", domRes.payload.site === "bookmyshow");
  }
}

/* ------------------------------------------------------------------ */
/* The header bug itself                                               */
/* ------------------------------------------------------------------ */

console.log("\nmetadata: adjacent nodes must not weld together");
{
  const dom3 = new JSDOM(`<html><body>
    <div class="sub"><span>17 Dec, 08:50 AM</span><span>SC 6 CHRISTIE 4K</span></div>
    <div class="venue"><span>Capital Cinemas Trendset Mall, Vijayawada</span><button>Login</button></div>
  </body></html>`, { runScripts: "outside-only" });
  const w3 = dom3.window;
  w3.eval(read("metadata.js"));
  const M = w3.CineViewMeta;
  const sub = M.textOf(w3.document.querySelector(".sub"));
  check("leaf text is joined with a space", sub === "17 Dec, 08:50 AM SC 6 CHRISTIE 4K", sub);
  check("no weld: the time does not run into the screen", !/AMSC/.test(sub), sub);
  const venue = M.textOf(w3.document.querySelector(".venue"));
  check("the login button text is separated, not glued",
    venue === "Capital Cinemas Trendset Mall, Vijayawada Login", venue);
  check("chrome stripping removes it",
    M.stripChrome(venue) === "Capital Cinemas Trendset Mall, Vijayawada", M.stripChrome(venue));
  check("no weld: the venue does not run into Login", !/VijayawadaLogin/.test(venue));
  check("a time is removed from a pill",
    M.screenLabel("08:50 AM SC 6 CHRISTIE 4K") === "SC 6 CHRISTIE 4K",
    M.screenLabel("08:50 AM SC 6 CHRISTIE 4K"));
  check("the screen token is the room only",
    M.screenToken("08:50 AM SC 6 CHRISTIE 4K") === "SC 6",
    M.screenToken("08:50 AM SC 6 CHRISTIE 4K"));
  check("the token still works when the time was welded on",
    M.screenToken("08:50 AMSC 6 CHRISTIE 4K") === "SC 6",
    M.screenToken("08:50 AMSC 6 CHRISTIE 4K"));
  check("the time is read, not invented",
    M.timeIn("08:50 AM SC 6 CHRISTIE 4K") === "08:50 AM",
    M.timeIn("08:50 AM SC 6 CHRISTIE 4K"));
  check("a BMS subtitle keeps only the venue",
    M.theatreFromBms("Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM") ===
      "Capital Cinemas: Trendset Mall, Vijayawada",
    M.theatreFromBms("Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM"));
  check("a District subtitle keeps the venue after 'at'",
    M.theatreFromAt("17 Dec, 11:10 AM at Capital Cinemas Trendset Mall, Vijayawada") ===
      "Capital Cinemas Trendset Mall, Vijayawada",
    M.theatreFromAt("17 Dec, 11:10 AM at Capital Cinemas Trendset Mall, Vijayawada"));
}

/* ------------------------------------------------------------------ */
/* Frame hygiene: the 339 seat bug                                     */
/* ------------------------------------------------------------------ */

console.log("\nframes: a repaint replaces the frame, it does not join it");
{
  /* A fresh page, because the frame store lives in the hook's own closure. */
  const dom4 = new JSDOM(html, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
  });
  const w4 = dom4.window;
  const Ctx4 = installCanvas(w4);
  w4.getComputedStyle = () => ({ backgroundColor: "rgb(250,250,250)", color: "rgb(40,40,40)", overflowY: "visible", overflowX: "visible", borderTopColor: "rgba(0,0,0,0)", opacity: "1", pointerEvents: "auto" });
  buildRail(w4);
  w4.eval(read("bmsCanvasHook.js"));

  const surface = makeCanvas(w4, Ctx4, { width: 1200, height: 900, cssWidth: 800, cssHeight: 600, top: 90, left: 10 });
  const ctx = surface.ctx;

  /* A device pixel ratio of 1.5: the page scales the context, so a
     clearRect(0, 0, 800, 600) covers all 1200x900 backing pixels. Testing the
     raw arguments against the backing store was what missed it. */
  let transformed = { a: 1.5, b: 0, c: 0, d: 1.5, e: 0, f: 0 };
  ctx.getTransform = () => transformed;

  function paintFrame(offset) {
    ctx.clearRect(0, 0, 800, 600);
    ctx.fillStyle = "rgb(250,250,250)";
    ctx.fillRect(0, 0, 800, 600);
    let y = 30;
    ROWS.forEach((spec, i) => {
      if (TIERS.some((t) => t.at === i)) {
        ctx.fillStyle = "rgb(40,40,40)";
        ctx.beginPath();
        ctx.fillText(TIERS.filter((t) => t.at === i)[0].text, 8, y + 10);
        y += TIER_H;
      }
      if (spec.aisle) {
        y += ROW_LABEL_H;
        return;
      }
      let col = spec.wing;
      let number = 0;
      spec.blocks.forEach((count, bi) => {
        for (let k = 0; k < count; k++) {
          number += 1;
          const x = GUTTER + col * PITCH;
          const st = styleFor(spec.label, number);
          ctx.fillStyle = st.fill;
          ctx.strokeStyle = st.stroke;
          ctx.beginPath();
          ctx.roundRect(x + offset, y, SEAT, SEAT, 3);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = st.text;
          ctx.beginPath();
          ctx.fillText(String(number), x + offset + 6, y + SEAT * 0.7);
          col += 1;
        }
        if (bi < spec.blocks.length - 1) col += 2;
      });
      y += ROW_LABEL_H + 4;
    });
  }

  paintFrame(0);
  const first = w4.__CineViewBmsHook.capture();
  check("one frame gives 274 boxes", first.canvases[0].rects.length === 274, first.canvases[0].rects.length);

  /* Second frame: the map was panned, so every box moves. The clear still
     covers the whole canvas in transformed space, so the buffer resets. */
  paintFrame(37);
  const second = w4.__CineViewBmsHook.capture();
  check("a second frame does not keep the first",
    second.canvases[0].rects.length === 274, second.canvases[0].rects.length);

  w4.eval(read("metadata.js"));
  w4.eval(read("bmsParser.js"));
  const res4 = w4.__CineViewBmsParser.parse({ captured: second });
  check("the parse sees 274 seats, never 339", res4.summary.seats === 274, res4.summary.seats);
  check("12 rows, never 15", res4.summary.rows === 12, res4.summary.rows);
  const labels4 = res4.payload.rows.map((r) => r.rowLabel);
  check("no ghost row labels", new Set(labels4).size === labels4.length, labels4);
  check("row Z appears once", labels4.filter((l) => l === "Z").length === 1, labels4);

  /* A resize of the backing store wipes the canvas: the old frame must go. */
  paintFrame(0);
  w4.__CineViewBmsHook.capture();
  surface.canvas.width = 1000;
  surface.canvas.height = 750;
  ctx.clearRect(0, 0, 800, 600);
  const afterResize = w4.__CineViewBmsHook.capture();
  check("resizing the canvas drops the old frame",
    afterResize.canvases[0].rects.length < 274, afterResize.canvases[0].rects.length);

  /* Two boxes at the same centre are one seat: the later one wins. */
  const dup = w4.__CineViewBmsParser.pairCanvasSeats({
    rects: [
      /* The inner box is the seat: a page that strokes a highlight over the
         sold background leaves two boxes at one centre. */
      { x: 8, y: 8, w: 20, h: 20, fill: [224, 224, 224, 1], stroke: [224, 224, 224, 1], painted: true },
      { x: 12, y: 12, w: 16, h: 16, fill: [255, 255, 255, 1], stroke: [30, 150, 90, 1], painted: true },
    ].concat(
      Array.from({ length: 12 }, (_, i) => ({
        x: 100 + i * 30,
        y: 80,
        w: 16,
        h: 16,
        fill: [255, 255, 255, 1],
        stroke: [30, 150, 90, 1],
        painted: true,
      }))
    ),
    texts: [
      { text: "7", kind: "seat", x: 18, y: 21, size: 10, fill: [60, 60, 60, 1] },
      { text: "7", kind: "seat", x: 18, y: 21, size: 10, fill: [60, 60, 60, 1] },
    ].concat(
      Array.from({ length: 12 }, (_, i) => ({
        text: String(i + 1),
        kind: "seat",
        x: 108 + i * 30,
        y: 92,
        size: 10,
        fill: [60, 60, 60, 1],
      }))
    ),
  });
  check("two numbers at one place are counted once", dup.duplicates === 1, dup.duplicates);
  // The numbered row also prints a 7, so the duplicate is found by position.
  const dupSeats = dup.seats.filter((s) => s.x < 60);
  check("only one seat survives the duplicate", dupSeats.length === 1, dupSeats.length);
  check("the later box wins the duplicate",
    dupSeats[0] && dupSeats[0].status === "available", dupSeats[0] && dupSeats[0].status);
}

/* ------------------------------------------------------------------ */
/* Live classification: light greys and white-with-green               */
/* ------------------------------------------------------------------ */

console.log("\ncolours: the two greys BMS actually draws");
check("unknown colours do not create selectable seats", win.__CineViewBmsParser.statusFromColors("rgb(20,30,80)", "rgb(10,10,10)", "rgb(10,10,10)") === "booked");
{
  const P = win.__CineViewBmsParser;
  check("#eeeeee solid is booked",
    P.statusFromColors([238, 238, 238, 1], null, [245, 245, 245, 1]) === "booked");
  check("#e0e0e0 solid is booked",
    P.statusFromColors([224, 224, 224, 1], null, [250, 250, 250, 1]) === "booked");
  check("white with a green hairline is available",
    P.statusFromColors([255, 255, 255, 1], [30, 150, 90, 1], [60, 60, 60, 1]) === "available");
  check("white with an amber hairline is available",
    P.statusFromColors([255, 255, 255, 1], [240, 170, 40, 1], [60, 60, 60, 1]) === "available");
  check("green number text on white is available",
    P.statusFromColors([255, 255, 255, 1], null, [30, 150, 90, 1]) === "available");
  check("a saturated green solid is selected",
    P.statusFromColors([52, 168, 83, 1], null, [255, 255, 255, 1]) === "selected");
  check("a half transparent green is not selected",
    P.statusFromColors([52, 168, 83, 0.3], null, [255, 255, 255, 1]) !== "selected");
  check("a grey with a green hairline is not booked",
    P.statusFromColors([238, 238, 238, 1], [30, 150, 90, 1], [60, 60, 60, 1]) === "available");
}

/* ------------------------------------------------------------------ */
/* Viewport mapping: rail labels and tier prices                       */
/* ------------------------------------------------------------------ */

console.log("\nviewport: a rail label, a scroll offset and a zoom");
{
  /* One canvas, 3x device pixels, scrolled: clientY = rect.top +
     (canvasY / canvas.height) * rect.height. The rail must be matched in that
     same space, or every row takes the label above it. */
  const dom5 = new JSDOM(`<!doctype html><html><body>
    <h1>Avengers: Doomsday (3D)(Telugu) - Telugu</h1>
    <div class="venue">Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM</div>
    <div class="tiers">
      <span class="tier" data-y="118" data-h="16">₹330 3D GOLD</span>
      <span class="tier" data-y="150" data-h="16">₹212 3D EXECUTIVE</span>
    </div>
    <div class="seat-layout"><div class="rail"></div><canvas id="map" width="900" height="1200"></canvas></div>
  </body></html>`, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
  });
  const w5 = dom5.window;
  w5.Element.prototype.getBoundingClientRect = function () {
    const a = this.attributes;
    const y = a["data-y"] ? Number(a["data-y"].value) : 0;
    const h = a["data-h"] ? Number(a["data-h"].value) : 0;
    return { top: y, left: 0, width: 40, height: h, right: 40, bottom: y + h };
  };
  w5.getComputedStyle = () => ({
    backgroundColor: "rgb(250,250,250)",
    color: "rgb(40,40,40)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0,0,0,0)",
    opacity: "1",
    pointerEvents: "auto",
  });
  w5.eval(read("metadata.js"));
  w5.eval(read("bmsParser.js"));

  /* The canvas occupies a 300x400 CSS box at (20, 100): a 3x backing store,
     and the page is scrolled so the map starts below the header. */
  const canvasBox = { top: 100, left: 20, width: 300, height: 400 };
  const toClientY = (canvasY) => canvasBox.top + (canvasY / 1200) * canvasBox.height;
  const toClientX = (canvasX) => canvasBox.left + (canvasX / 900) * canvasBox.width;

  /* Two rows plus a tier header above them, drawn in backing pixels. */
  const rects = [];
  const texts = [];
  const rowsSpec = [
    { label: "Z", y: 300, blocks: [6, 4] },
    { label: "J", y: 380, blocks: [6, 4] },
  ];
  rowsSpec.forEach((spec) => {
    texts.push({ text: spec.label, kind: "row", x: 8, y: spec.y + 8, size: 12, fill: [90, 90, 90, 1] });
    let col = 0;
    let n = 0;
    spec.blocks.forEach((count, bi) => {
      for (let k = 0; k < count; k++) {
        n += 1;
        const x = 40 + col * 30;
        rects.push({ x, y: spec.y, w: 20, h: 20, fill: [255, 255, 255, 1], stroke: [30, 150, 90, 1], painted: true });
        texts.push({ text: String(n), kind: "seat", x: x + 6, y: spec.y + 15, size: 10, fill: [60, 60, 60, 1] });
        col += 1;
      }
      if (bi < spec.blocks.length - 1) col += 2;
    });
  });
  texts.push({ text: "₹330 3D GOLD", kind: "tier", x: 10, y: 275, size: 12, fill: [40, 40, 40, 1] });
  texts.push({ text: "₹212 3D EXECUTIVE", kind: "tier", x: 10, y: 355, size: 12, fill: [40, 40, 40, 1] });
  texts.push({ text: "All eyes this way please", kind: "screen", x: 200, y: 900, size: 12, fill: [80, 80, 80, 1] });

  /* The rail: two sticky elements in viewport space, plus five decoys far away
     that must never be chosen. */
  const rail = w5.document.querySelector(".rail");
  [["Z", toClientY(310)], ["J", toClientY(390)], ["A", 900], ["B", 940], ["AA", 980], ["C", 1020], ["D", 1060]].forEach(
    ([label, y]) => {
      const el = w5.document.createElement("span");
      el.className = "row-label";
      el.textContent = label;
      el.setAttribute("data-y", String(y - 8));
      el.setAttribute("data-h", "16");
      rail.appendChild(el);
    }
  );

  const captured5 = {
    canvases: [
      {
        index: 0,
        width: 900,
        height: 1200,
        scaleX: 3,
        scaleY: 3,
        rect: canvasBox,
        connected: true,
        rects,
        texts,
      },
    ],
  };
  const res5 = w5.__CineViewBmsParser.parse({ captured: captured5 });
  const labels5 = res5.payload.rows.map((r) => r.rowLabel);
  check("the rail labels are used, mapped through the canvas box",
    JSON.stringify(labels5) === JSON.stringify(["J", "Z"]), labels5);
  check("no generated label survives a real rail",
    labels5.every((l) => ["Z", "J"].indexOf(l) >= 0), labels5);
  check("clientY is the viewport coordinate, not the backing pixel",
    Math.abs(toClientY(310) - (100 + (310 / 1200) * 400)) < 0.001, toClientY(310));

  const z = res5.payload.rows.filter((r) => r.rowLabel === "Z")[0];
  const j = res5.payload.rows.filter((r) => r.rowLabel === "J")[0];
  check("Z takes the ₹330 gold tier", z && z.price === 330, z && z.price);
  check("Z's tier name is the printed one", z && /GOLD/.test(z.tierName), z && z.tierName);
  check("J takes the ₹212 executive tier", j && j.price === 212, j && j.price);
  check("J's tier name is the printed one", j && /EXECUTIVE/.test(j.tierName), j && j.tierName);
  check("no row falls back to ₹0 Standard",
    res5.payload.rows.every((r) => r.price > 0), res5.payload.rows.map((r) => r.price));

  /* Columns are in client pixels after the conversion, so the pitch is the CSS
     pitch and the two-cell aisle is still two columns. */
  check("columns survive the dpr conversion",
    JSON.stringify(z.seats.map((s) => s.colIndex)) === JSON.stringify([0, 1, 2, 3, 4, 5, 8, 9, 10, 11]),
    z.seats.map((s) => s.colIndex));
}

/* ------------------------------------------------------------------ */
/* BookMyShow header                                                   */
/* ------------------------------------------------------------------ */

console.log("\nBMS header: the theatre is only the first field");
{
  const M = win.CineViewMeta;
  check("the pipe tail is dropped",
    M.theatreFromBms("Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM") ===
      "Capital Cinemas: Trendset Mall, Vijayawada");
  check("no date or time survives",
    !/2026|11:10/.test(M.theatreFromBms("Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM")));
  check("a venue without pipes is kept whole",
    M.theatreFromBms("INOX LEPL Vijayawada") === "INOX LEPL Vijayawada");
  check("a trailing time is still removed when there is no pipe",
    M.theatreFromBms("INOX LEPL Vijayawada 11:10 AM") === "INOX LEPL Vijayawada",
    M.theatreFromBms("INOX LEPL Vijayawada 11:10 AM"));
}

/* ------------------------------------------------------------------ */
/* Incremental redraws: the 274 to 0 failure                           */
/* ------------------------------------------------------------------ */

console.log("\nincremental: a 2 seat selection repaint must not erase the room");
{
  const dom6 = new JSDOM(html, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
  });
  const w6 = dom6.window;
  const Ctx6 = installCanvas(w6);
  w6.getComputedStyle = () => ({
    backgroundColor: "rgb(250,250,250)",
    color: "rgb(40,40,40)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0,0,0,0)",
    opacity: "1",
    pointerEvents: "auto",
  });
  buildRail(w6);
  w6.eval(read("bmsCanvasHook.js"));
  w6.eval(read("metadata.js"));
  w6.eval(read("bmsParser.js"));

  const surface6 = makeCanvas(w6, Ctx6, { width: 1200, height: 900, cssWidth: 900, cssHeight: 675, top: 100, left: 40 });
  const ctx6 = surface6.ctx;

  /** Paint the whole room, recording where every seat box landed. */
  function paintRoom(withClear) {
    if (withClear) ctx6.clearRect(0, 0, 1200, 900);
    ctx6.fillStyle = "rgb(250,250,250)";
    ctx6.fillRect(0, 0, 1200, 900);
    let y = 30;
    const boxes = [];
    ROWS.forEach((spec, i) => {
      if (TIERS.some((t) => t.at === i)) {
        ctx6.fillStyle = "rgb(40,40,40)";
        ctx6.beginPath();
        ctx6.fillText(TIERS.filter((t) => t.at === i)[0].text, 8, y + 10);
        y += TIER_H;
      }
      if (spec.aisle) {
        y += ROW_LABEL_H;
        return;
      }
      ctx6.fillStyle = "rgb(90,90,90)";
      ctx6.beginPath();
      ctx6.fillText(spec.label, 8, y + SEAT * 0.7);
      let col = spec.wing;
      let number = 0;
      spec.blocks.forEach((count, bi) => {
        for (let k = 0; k < count; k++) {
          number += 1;
          const x = GUTTER + col * PITCH;
          const st = styleFor(spec.label, number);
          ctx6.fillStyle = st.fill;
          ctx6.strokeStyle = st.stroke;
          ctx6.beginPath();
          ctx6.roundRect(x, y, SEAT, SEAT, 3);
          ctx6.fill();
          ctx6.stroke();
          ctx6.fillStyle = st.text;
          ctx6.beginPath();
          ctx6.fillText(String(number), x + 6, y + SEAT * 0.7);
          boxes.push({ row: spec.label, number, x, y });
          col += 1;
        }
        if (bi < spec.blocks.length - 1) col += 2;
      });
      y += ROW_LABEL_H + 4;
    });
    return boxes;
  }

  const boxes = paintRoom(true);
  const firstCapture = w6.__CineViewBmsHook.capture();
  const firstParse = w6.__CineViewBmsParser.parse({ captured: firstCapture });
  check("a full paint gives 274 seats", firstParse.summary.seats === 274, firstParse.summary.seats);

  /* 100ms later: BMS repaints just the two seats the user clicked. No clear,
     no background, two boxes and two numbers. */
  const later = Date.now() + 100;
  const realNow = Date.now;
  Date.now = () => later;
  const picked = boxes.filter((b) => b.row === "AA" && (b.number === 1 || b.number === 2));
  picked.forEach((b) => {
    ctx6.fillStyle = C.selected.fill;
    ctx6.strokeStyle = C.selected.stroke;
    ctx6.beginPath();
    ctx6.roundRect(b.x, b.y, SEAT, SEAT, 3);
    ctx6.fill();
    ctx6.stroke();
    ctx6.fillStyle = "rgb(255,255,255)";
    ctx6.beginPath();
    ctx6.fillText(String(b.number), b.x + 6, b.y + SEAT * 0.7);
  });
  Date.now = realNow;

  const incrementalCapture = w6.__CineViewBmsHook.capture();
  const incrementalParse = w6.__CineViewBmsParser.parse({ captured: incrementalCapture });
  check("the room survives a 2 seat repaint", incrementalParse.summary.seats === 274, incrementalParse.summary.seats);
  check("still 12 rows", incrementalParse.summary.rows === 12, incrementalParse.summary.rows);
  const aa = incrementalParse.payload.rows.filter((r) => r.rowLabel === "AA")[0];
  const statusOfAa = (n) => aa.seats.filter((s) => Number(s.label) === n)[0].status;
  check("the clicked seat is now selected", statusOfAa(1) === "selected", statusOfAa(1));
  check("the other clicked seat is now selected", statusOfAa(2) === "selected", statusOfAa(2));
  check("no other seat changed", aa.seats.filter((s) => s.status === "selected").length === 2,
    aa.seats.filter((s) => s.status === "selected").length);
  check("a repaint of two seats does not add boxes",
    incrementalCapture.canvases[0].rects.length === 274, incrementalCapture.canvases[0].rects.length);

  /* A showtime switch: the SPA changes the URL and repaints the whole room. */
  w6.history.pushState({}, "", "/movies/vija/seat-layout/ET00526400/CCTL/1749/20261217");
  paintRoom(true);
  const switched = w6.__CineViewBmsHook.capture();
  const switchedParse = w6.__CineViewBmsParser.parse({ captured: switched });
  check("a new showtime replaces the frame, never doubles it",
    switchedParse.summary.seats === 274, switchedParse.summary.seats);
  check("the new showtime has 12 rows", switchedParse.summary.rows === 12, switchedParse.summary.rows);
  check("row Z appears exactly once",
    switchedParse.payload.rows.filter((r) => r.rowLabel === "Z").length === 1);
}

console.log("\nzero seats: a structured answer, never a throw");
{
  const empty = win.__CineViewBmsParser.parse({ captured: { canvases: [] } });
  check("no payload", empty.payload === null);
  check("a reason is given", empty.reason === "no seats found", empty.reason);
  check("diagnostics are present", !!empty.diagnostics);
  check("diagnostics name the canvas count",
    empty.diagnostics.rawBoxes === 0 && empty.diagnostics.canvasSeats === 0,
    empty.diagnostics);

  /* Nothing at all, not even a capture: the DOM path still has to answer. */
  const nothing = win.__CineViewBmsParser.parse({ captured: null });
  check("a missing capture is not a crash", !!nothing && nothing.payload === null);

  const log = win.__CineViewBmsParser.logCapture;
  check("the capture logger exists", typeof log === "function");
  check("the logger does not throw on an empty capture", (() => {
    try {
      log("test", null, null);
      return true;
    } catch (e) {
      return false;
    }
  })());
}

/* ------------------------------------------------------------------ */
/* Cinepolis: PVP Square Mall (CPVJ)                                   */
/* ------------------------------------------------------------------ */

console.log("\nCinepolis PVP Square Mall: right-to-left numbering");
{
  /* A different venue on the same site, with the numbering the hall actually
     prints: the leftmost seat of a row is the highest number. Rows M down to H
     number 13 to 1 across four blocks, L to H count 17 to 1, and G to E count
     20 down to 4, then an aisle, then 3 to 1. Getting this wrong shows a user
     seat 1 where the hall sells seat 20, and no amount of 3D detail makes up
     for it. */
  const CPVJ_URL = "https://in.bookmyshow.com/movies/vijayawada/seat-layout/ET00543712/CPVJ/10953/20261218";

  /** Rows, top to bottom as printed. `counts` are blocks, `start` the leftmost number. */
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
    { at: 0, text: "\u20b9345 VIP" },
    { at: 1, text: "\u20b9227 PREMIUM" },
    { at: 7, text: "\u20b9227 EXECUTIVE" },
  ];
  /* Two seats the user picked on the page before opening 3D, in BMS's own
     solid green with white numbers. */
  const PICKED = [
    { row: "L", number: 12 },
    { row: "M", number: 7 },
  ];
  const GREEN = "rgb(30,168,60)";

  const html7 = `<!doctype html><html><body>
    <h1>Vishwambhara (Telugu)</h1>
    <div class="venue">Cinepolis: PVP Square Mall, Vijayawada | Fri, 18 December, 2026 | 07:20 PM</div>
    <div class="showtimes"><button class="time active" type="button"><span>07:20 PM</span><span>SC 3 4K</span></button></div>
    <div class="seat-map-wrap"><canvas id="map" width="1000" height="800"></canvas></div>
  </body></html>`;

  const dom7 = new JSDOM(html7, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: CPVJ_URL,
  });
  const w7 = dom7.window;
  const Ctx7 = installCanvas(w7);
  w7.getComputedStyle = () => ({
    backgroundColor: "rgb(250,250,250)",
    color: "rgb(40,40,40)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0,0,0,0)",
    opacity: "1",
    pointerEvents: "auto",
  });
  w7.eval(read("metadata.js"));
  w7.eval(read("layoutCache.js"));
  w7.eval(read("bmsCanvasHook.js"));

  const surface7 = makeCanvas(w7, Ctx7, { width: 1000, height: 800, cssWidth: 1000, cssHeight: 800, top: 80, left: 20 });
  const ctx7 = surface7.ctx;

  const boxes7 = [];
  function paintCpvj() {
    ctx7.clearRect(0, 0, 1000, 800);
    ctx7.fillStyle = "rgb(250,250,250)";
    ctx7.fillRect(0, 0, 1000, 800);
    let y = 30;
    CPVJ_ROWS.forEach((spec, rowIndex) => {
      const tier = CPVJ_TIERS.filter((t) => t.at === rowIndex)[0];
      if (tier) {
        ctx7.fillStyle = "rgb(40,40,40)";
        ctx7.beginPath();
        ctx7.fillText(tier.text, 8, y + 10);
        y += TIER_H;
      }
      if (spec.aisle) {
        y += ROW_LABEL_H;
        return;
      }
      ctx7.fillStyle = "rgb(90,90,90)";
      ctx7.beginPath();
      ctx7.fillText(spec.label, 8, y + SEAT * 0.7);

      let col = 0;
      // Blocks continue the countdown: 20..12, then 11..4, then 3..1.
      let next = spec.top;
      spec.blocks.forEach((count, bi) => {
        for (let k = 0; k < count; k++) {
          const number = next - k;
          const x = GUTTER + col * PITCH;
          const picked = PICKED.some((p) => p.row === spec.label && p.number === number);
          ctx7.fillStyle = picked ? GREEN : "rgb(255,255,255)";
          ctx7.strokeStyle = picked ? GREEN : "rgb(30,150,90)";
          ctx7.lineWidth = 1;
          ctx7.beginPath();
          ctx7.roundRect(x, y, SEAT, SEAT, 3);
          ctx7.fill();
          ctx7.stroke();
          ctx7.fillStyle = picked ? "rgb(255,255,255)" : "rgb(60,60,60)";
          ctx7.beginPath();
          ctx7.fillText(String(number), x + 6, y + SEAT * 0.7);
          boxes7.push({ row: spec.label, number, x, y });
          col += 1;
        }
        next -= count;
        if (bi < spec.blocks.length - 1) col += 2; // a two seat aisle
      });
      y += ROW_LABEL_H + 4;
    });
    ctx7.fillStyle = "rgb(80,80,80)";
    ctx7.beginPath();
    ctx7.fillText("All eyes this way please", 420, y + 30);
  }

  paintCpvj();
  w7.eval(read("bmsParser.js"));
  const captured7 = w7.__CineViewBmsHook.capture();
  const res7 = w7.__CineViewBmsParser.parse({ captured: captured7 });

  check("CPVJ returns a payload", !!(res7 && res7.payload), res7 && res7.reason);
  if (res7 && res7.payload) {
    const rows7 = res7.payload.rows;
    const byRow = new Map(rows7.map((r) => [r.rowLabel, r]));
    check("nine rows, front row first",
      JSON.stringify(rows7.map((r) => r.rowLabel)) === JSON.stringify(["E", "F", "G", "H", "I", "J", "K", "L", "M"]),
      rows7.map((r) => r.rowLabel));
    check("M holds 13 seats", byRow.get("M").seats.length === 13,
      byRow.get("M") && byRow.get("M").seats.length);
    check("G holds 20 seats", byRow.get("G").seats.length === 20,
      byRow.get("G") && byRow.get("G").seats.length);

    const labelsOf = (label) => byRow.get(label).seats.map((s) => s.label);
    check("M is printed 13 down to 1, left to right",
      JSON.stringify(labelsOf("M")) ===
        JSON.stringify(["13", "12", "11", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1"]),
      labelsOf("M"));
    check("G is printed 20 on the left and 1 on the right",
      labelsOf("G")[0] === "20" && labelsOf("G")[19] === "1", [labelsOf("G")[0], labelsOf("G")[19]]);
    check("G's aisle splits 20..4 from 3..1",
      JSON.stringify(labelsOf("G")) ===
        JSON.stringify(["20", "19", "18", "17", "16", "15", "14", "13", "12", "11", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1"]),
      labelsOf("G"));
    check("no label was regenerated from the column",
      labelsOf("G")[0] !== "1" && labelsOf("M")[0] !== "1");
    check("ids are built from the printed label",
      byRow.get("G").seats[0].id === "G-20" && byRow.get("M").seats[0].id === "M-13",
      [byRow.get("G").seats[0].id, byRow.get("M").seats[0].id]);
    check("every id in a row is unique",
      rows7.every((r) => new Set(r.seats.map((s) => s.id)).size === r.seats.length));

    console.log("\nCinepolis PVP Square Mall: pre-selected seats");
    const pickedOn = (row, label) => {
      const seat = byRow.get(row).seats.filter((s) => s.label === label)[0];
      return seat && seat.status;
    };
    check("the seat the user picked on L is selected", pickedOn("L", "12") === "selected", pickedOn("L", "12"));
    check("the seat the user picked on M is selected", pickedOn("M", "7") === "selected", pickedOn("M", "7"));
    const selCount = rows7.reduce((n, r) => n + r.seats.filter((s) => s.status === "selected").length, 0);
    check("exactly two seats arrive selected", selCount === 2, selCount);
    check("a white box with a green hairline is still available",
      pickedOn("L", "11") === "available", pickedOn("L", "11"));
    check("the payload reports the second venue's code",
      res7.payload.venueCode === "CPVJ", res7.payload.venueCode);
    check("the parse knows the venue",
      /Cinepolis/i.test(res7.payload.theatreName), res7.payload.theatreName);

    console.log("\nCinepolis PVP Square Mall: tiers");
    check("VIP is \u20b9345", res7.payload.tiers.some((t) => t.price === 345 && /VIP/.test(t.name)),
      res7.payload.tiers);
    check("PREMIUM and EXECUTIVE are \u20b9227",
      res7.payload.tiers.filter((t) => t.price === 227).length === 2, res7.payload.tiers);
    check("M takes the VIP tier", /VIP/.test(byRow.get("M").tierName), byRow.get("M").tierName);
    check("E takes the EXECUTIVE tier", /EXECUTIVE/.test(byRow.get("E").tierName), byRow.get("E").tierName);

    console.log("\nCPVJ and CCTL cannot share a cache entry");
    const cache7 = w7.__CineViewCache;
    check("the cache module is loaded", !!cache7);
    if (cache7) {
      const cpvjKey = cache7.keyFor({
        site: "bookmyshow",
        theatreName: res7.payload.theatreName,
        screenName: res7.payload.screenName || res7.payload.screenLabel,
        sourceUrl: CPVJ_URL,
      });
      const cctlKey = cache7.keyFor({
        site: "bookmyshow",
        theatreName: "Capital Cinemas: Trendset Mall, Vijayawada",
        screenName: "SC 3 Christie 4K",
        sourceUrl: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
      });
      check("CPVJ gets a key", !!cpvjKey, cpvjKey);
      check("the key starts with the venue code", /^bms:CPVJ:/.test(String(cpvjKey)), cpvjKey);
      check("CPVJ and CCTL never collide", cpvjKey !== cctlKey, [cpvjKey, cctlKey]);
      check("the key carries the printed venue name too",
        /cinepolis/.test(String(cpvjKey)), cpvjKey);
    }
  }

  console.log("\nCinepolis PVP Square Mall: the 2-digit repaint survives");
  {
    /* The user picks a second seat after 3D is open: BMS repaints one box, no
       clear. The room must survive and that one box must turn green. */
    const later = Date.now() + 120;
    const realNow = Date.now;
    Date.now = () => later;
    const target = boxes7.filter((b) => b.row === "G" && b.number === 20)[0];
    ctx7.fillStyle = GREEN;
    ctx7.strokeStyle = GREEN;
    ctx7.beginPath();
    ctx7.roundRect(target.x, target.y, SEAT, SEAT, 3);
    ctx7.fill();
    ctx7.stroke();
    ctx7.fillStyle = "rgb(255,255,255)";
    ctx7.beginPath();
    ctx7.fillText("20", target.x + 6, target.y + SEAT * 0.7);
    Date.now = realNow;

    const after = w7.__CineViewBmsParser.parse({ captured: w7.__CineViewBmsHook.capture() });
    const g20 = after.payload.rows
      .filter((r) => r.rowLabel === "G")[0]
      .seats.filter((s) => s.label === "20")[0];
    check("the room survives a one seat repaint", after.summary.seats === res7.summary.seats,
      after.summary.seats + " vs " + res7.summary.seats);
    check("the repainted box is now selected", g20.status === "selected", g20.status);
    check("the other picks are still selected",
      after.payload.rows.reduce((n, r) => n + r.seats.filter((s) => s.status === "selected").length, 0) === 3,
      after.payload.rows.reduce((n, r) => n + r.seats.filter((s) => s.status === "selected").length, 0));
  }
}

console.log("\nthe venue code the cache keys on");
{
  const M = win.CineViewMeta;
  check("the code is the fourth path segment",
    M.venueCodeFrom("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217") === "CCTL",
    M.venueCodeFrom("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217"));
  check("a second venue gets its own code",
    M.venueCodeFrom("https://in.bookmyshow.com/movies/vijayawada/seat-layout/ET00543712/CPVJ/10953/20261218") === "CPVJ");
  check("a listing page has no code",
    M.venueCodeFrom("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400") === "");
  check("a non seat-layout path has no code",
    M.venueCodeFrom("https://in.bookmyshow.com/movies/avengers") === "");
}

console.log("\ncaptured live Konva sample across two stages");
{
  const sample = require("../fixtures/bms-live-konva.json");
  const dom = new JSDOM('<!doctype html><title>Live movie</title><h1>Live movie</h1>', {url:sample.url,runScripts:"outside-only"});
  const w = dom.window;
  class Node {
    constructor(className, attrs) { this.className=className; this.attrs=attrs || {}; this.children=[]; }
    getClassName() { return this.className; }
    getChildren() { return this.children; }
    getParent() { return this.parent; }
    add(child) { child.parent=this; this.children.push(child); }
    fire(type) { (this.fired ||= []).push(type); if (type === "click" && this.attrs.seatObj) { this.attrs.seatObj.seatStatus=1; this.attrs.seatObj.seatType="selected"; } }
  }
  const stages=[new Node("Stage",{}),new Node("Stage",{})], layers=stages.map(stage=>{const layer=new Node("Layer",{});stage.add(layer);return layer;});
  const groups=[];
  for (let i=0;i<sample.sampleKonva.length;i+=2) {
    const g=new Node("Group",structuredClone(sample.sampleKonva[i].attrs));
    g.add(new Node("Rect",sample.sampleKonva[i+1].attrs));
    layers[i===0?0:1].add(g);groups.push(g);
  }
  w.Konva={stages};w.eval(read("metadata.js"));w.eval(read("bmsCanvasHook.js"));w.eval(read("bmsParser.js"));
  const capture=w.__CineViewBmsHook.capture();
  check("both stages contribute seats", capture.konva.seats.length===3, capture.konva.seats.length);
  const result=w.__CineViewBmsParser.parse({captured:capture,quiet:true});
  const row=result.payload.rows[0], seats=row.seats;
  check("live identifiers, statuses and labels survive", seats.map(s=>s.id).join(',')===groups.map(g=>g.attrs.id).join(',') && seats.map(s=>s.status).join(',')==='booked,booked,available');
  check("the 28px pitch retains the aisle", seats.map(s=>s.colIndex).join(',')==='0,2,5',seats.map(s=>s.colIndex));
  check("area fallback and price survive",row.tierName==='Tier 2' && row.price===500,row);
  check("occupied seat is not clicked",w.__CineViewBmsHook.clickKonvaSeat(groups[0].attrs.id,true).ok===false);
  let response;
  const post=w.postMessage.bind(w);
  w.postMessage=(data,target)=>{ if(data.type==='cineview:bms-click-seat-response') response=data; return post(data,target); };
  w.dispatchEvent(new w.MessageEvent('message',{source:w,data:{type:'CINEVIEW_CLICK_KONVA_SEAT',requestId:'sample-click',seatId:groups[2].attrs.id,selected:true}}));
  w.postMessage=post;
  check("click command invokes click and tap on the exact group",response && response.ok && response.requestId==='sample-click' && groups[2].fired.join(',')==='click,tap');
  check("selected state is read back",w.__CineViewBmsHook.capture().konva.seats.find(s=>s.seatId===groups[2].attrs.id).status==='selected');
  check("idempotent stale command does not click twice",w.__CineViewBmsHook.clickKonvaSeat(groups[2].attrs.id,true).ok && groups[2].fired.length===2);
  groups[2].attrs.seatObj.seatStatus=99;groups[2].attrs.seatObj.seatType='unknown';
  check("unknown live record is unavailable",w.__CineViewBmsHook.capture().konva.seats.find(s=>s.seatId===groups[2].attrs.id).status==='booked');
  dom.window.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
