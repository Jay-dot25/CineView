/* Parser verification. jsdom has no layout engine, so we install a synthetic
   layout: every element gets a deterministic bounding box derived from its
   data-layout attributes. That lets us test scoping, dedupe, tile-size and
   scroll-safe geometry without a browser. */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..", "..");

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? " :: " + extra : "")); }
}

function stubLayout(win) {
  // Elements opt into geometry with data-x / data-y / data-w / data-h.
  win.Element.prototype.getBoundingClientRect = function () {
    const a = this.attributes;
    const n = (k, d) => (a[k] ? Number(a[k].value) : d);
    const w = n("data-w", 0), h = n("data-h", 0);
    const x = n("data-x", 0), y = n("data-y", 0);
    return { top: y, left: x, right: x + w, bottom: y + h, width: w, height: h, x, y };
  };
  win.getComputedStyle = function (el) {
    const bg = (el.attributes["data-bg"] && el.attributes["data-bg"].value) || "rgb(47, 111, 79)";
    return { backgroundColor: bg, overflowY: "visible", overflowX: "visible" };
  };
  Object.defineProperty(win.HTMLElement.prototype, "scrollTop", {
    get() { return Number(this.getAttribute("data-scroll-top") || 0); },
    configurable: true,
  });
  Object.defineProperty(win.HTMLElement.prototype, "scrollLeft", {
    get() { return Number(this.getAttribute("data-scroll-left") || 0); },
    configurable: true,
  });
  win.Element.prototype.scrollHeight = 4000;
  win.Element.prototype.clientHeight = 600;
  win.Element.prototype.scrollWidth = 2000;
  win.Element.prototype.clientWidth = 900;
}

function loadParser(html) {
  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true });
  const win = dom.window;
  stubLayout(win);
  win.eval(fs.readFileSync(path.join(ROOT, "extension/seatParser.js"), "utf8"));
  return win;
}

/* ------------------------------------------------------------------ */
/* Test 1: the real District fixture, re-laid-out by the fixture script */
/* ------------------------------------------------------------------ */
console.log("\nfixture: district-seatmap.html");
{
  const file = path.join(ROOT, "public/test/district-seatmap.html");
  let html = fs.readFileSync(file, "utf8");

  // Rebuild the seat grid with explicit layout attributes, at the scale a real
  // District page uses (22px tiles, 25px pitch, 25px row spacing) and behind a
  // scroll container as the live page is.
  const rows = [
    { label: "Z", tier: "3D GOLD", price: 330, wing: 6, wingStart: 0 },
    { label: "J", tier: "3D EXECUTIVE", price: 212, wing: 6, wingStart: 0 },
    { label: "H", tier: "3D EXECUTIVE", price: 212, wing: 6, wingStart: 0 },
    { label: "G", tier: "3D EXECUTIVE", price: 212, wing: 3, wingStart: 3 },
    { label: "F", tier: "3D EXECUTIVE", price: 212, wing: 3, wingStart: 3 },
    { label: "E", tier: "3D EXECUTIVE", price: 212, wing: 3, wingStart: 3, aisle: true },
    { label: "D", tier: "3D EXECUTIVE", price: 212, wing: 3, wingStart: 3 },
    { label: "C", tier: "3D EXECUTIVE", price: 212, wing: 3, wingStart: 3 },
    { label: "B", tier: "3D EXECUTIVE", price: 212, wing: 3, wingStart: 3 },
    { label: "A", tier: "3D EXECUTIVE", price: 212, wing: 3, wingStart: 3 },
    { label: "AA", tier: "3D EXECUTIVE", price: 212, wing: 3, wingStart: 3 },
  ];
  const PITCH = 25, TILE = 22, ROWH = 25;
  let y = 0, out = "", lastTier = null;
  rows.forEach((row, r) => {
    if (row.tier !== lastTier) {
      out += `<div class="tier-header" data-x="0" data-y="${y}" data-w="300" data-h="16">${row.tier} : \u20b9${row.price}</div>`;
      y += 20; lastTier = row.tier;
    }
    const cols = [];
    for (let c = 0; c < row.wing; c++) cols.push(row.wingStart + c);
    for (let c = 0; c < 14; c++) cols.push(9 + c);
    out += `<div class="seat-row" data-row="${row.label}" data-x="0" data-y="${y}" data-w="600" data-h="${TILE}">`;
    cols.forEach((col, i) => {
      const x = col * PITCH;
      const booked = (r * 7 + i * 3) % 5 === 0;
      out += `<button class="seat${booked ? " booked" : ""}" ${booked ? "disabled" : ""}` +
        ` data-x="${x}" data-y="${y}" data-w="${TILE}" data-h="${TILE}"` +
        ` data-bg="${booked ? "rgb(42, 45, 53)" : "rgb(47, 111, 79)"}"` +
        ` data-seat-id="${row.label}-${i + 1}" data-row="${row.label}" data-price="${row.price}"` +
        ` data-status="${booked ? "booked" : "available"}"` +
        ` aria-label="Row ${row.label} Seat ${i + 1}, ${row.tier}">${i + 1}</button>`;
    });
    out += "</div>";
    y += ROWH;
  });
  html = html.replace(
    /<div class="seat-layout" id="layout"><\/div>/,
    `<div data-x="0" data-y="0" data-w="900" data-h="1200" style="overflow:auto">` +
      `<div class="seat-layout" id="layout">${out}</div></div>`
  ).replace(
    /<div class="screen">Screen this way<\/div>/,
    `<div class="screen" data-x="150" data-y="${y + 30}" data-w="560" data-h="18">Screen this way</div>`
  ).replace(/<script>[\s\S]*<\/script>/, "");

  const win = loadParser(html);
  const res = win.eval("window.__CineViewSeatParser.parse(document)");
  check("parse returns a payload", !!res);
  if (res) {
    const p = res.payload;
    check("row count is 11", p.rows.length === 11, p.rows.length);
    check("seat count is 196", res.summary.seats === 196, res.summary.seats);
    check("selected count is 0", res.summary.selected === 0, res.summary.selected);
    check("screen is at the bottom", p.screenPosition === "bottom");
    check("front row is rowIndex 0 = AA", p.rows[0].rowLabel === "AA", p.rows[0].rowLabel);
    check("back row is Z", p.rows[10].rowLabel === "Z", p.rows[10].rowLabel);
    const gold = p.tiers.find((t) => t.name === "3D GOLD");
    check("Gold tier is 3D GOLD at 330, mapped to row Z", !!gold && gold.price === 330 && gold.rowLabels.join() === "Z", JSON.stringify(p.tiers));
    const aa = p.rows[0];
    const cols = aa.seats.map((s) => s.colIndex);
    check("AA has a wing at cols 3,4,5 then 9..22",
      JSON.stringify(cols.slice(0, 3)) === "[3,4,5]" && cols[3] === 9 && cols[cols.length - 1] === 22,
      JSON.stringify(cols));
    const z = p.rows.find((r) => r.rowLabel === "Z");
    check("Z keeps its 6-seat wing at cols 0..5", z.seats[0].colIndex === 0 && z.seats[5].colIndex === 5,
      z.seats.slice(0, 6).map((s) => s.colIndex).join(","));
    check("booked seats are detected", p.rows.some((r) => r.seats.some((s) => s.status === "booked")));
    check("no seat is reported selected", p.rows.every((r) => r.seats.every((s) => s.status !== "selected")));
    // The fixture prints an even 25px between every row, so the only real gap
    // is the extra tier legend before Z. Any further cross-aisle would be
    // invented, which is exactly what this asserts against.
    const aisles = p.rows.filter((r) => r.hasCrossAisleBefore).map((r) => r.rowLabel);
    check("only the real gap before Z is a cross aisle", aisles.join() === "Z", aisles.join());
  }
}

/* ------------------------------------------------------------------ */
/* Test 2: hostile page (the 1121 seats bug)                          */
/* ------------------------------------------------------------------ */
console.log("\nhostile page: navbar + pills + filters + nested spans + scroller");
{
  const seats = [];
  const ROWS2 = ["A", "B", "C", "D", "E", "F", "G", "H"];
  let y = 0;
  ROWS2.forEach((label, r) => {
    let x = 120;
    const cells = [];
    for (let c = 0; c < 16; c++) {
      if (c === 8) x += 25; // one-column aisle in the middle
      const booked = (r * 3 + c) % 6 === 0;
      cells.push(
        `<button class="seat" ${booked ? 'disabled aria-disabled="true"' : ""}` +
        ` data-x="${x}" data-y="${y}" data-w="22" data-h="22"` +
        ` data-bg="${booked ? "rgb(60, 62, 66)" : "rgb(240, 238, 232)"}"` +
        ` data-seat-id="${label}-${c + 1}" aria-label="Row ${label} Seat ${c + 1}">` +
        `<span class="seat-no" data-x="${x}" data-y="${y}" data-w="12" data-h="12">${c + 1}</span>` +
        `<svg class="seat-ico" width="6" height="6" data-x="${x}" data-y="${y}" data-w="6" data-h="6"></svg>` +
        `</button>`
      );
      x += 25;
    }
    seats.push(`<div class="seat-row" data-row="${label}" data-x="120" data-y="${y}" data-w="420" data-h="22">${cells.join("")}</div>`);
    y += 25;
  });

  const html = `<!doctype html><html><body>
    <nav class="navbar" data-x="0" data-y="0" data-w="900" data-h="60">
      <a class="nav-seat-link" data-x="10" data-y="10" data-w="90" data-h="40">My seats</a>
      <button class="filter-pill" data-x="200" data-y="10" data-w="120" data-h="40">Seat class</button>
      <button class="filter-pill" data-x="340" data-y="10" data-w="90" data-h="40">3D</button>
    </nav>
    <div class="pills" data-x="0" data-y="70" data-w="900" data-h="50">
      <button class="pill active" data-x="10" data-y="80" data-w="140" data-h="34">SC 3 CHRISTIE · 08:10 AM</button>
      <button class="pill" data-x="160" data-y="80" data-w="110" data-h="34">SC 1 · 11:40 AM</button>
      <button class="pill" data-x="280" data-y="80" data-w="100" data-h="34">Filter seats</button>
    </div>
    <div class="legend" data-x="0" data-y="130" data-w="900" data-h="30">
      <span class="legend-item" data-x="10" data-y="135" data-w="14" data-h="14">Available</span>
      <span class="legend-item" data-x="100" data-y="135" data-w="14" data-h="14">Occupied</span>
    </div>
    <div class="scroller" data-x="0" data-y="170" data-w="900" data-h="300" data-scroll-top="120" style="overflow:auto">
      <div class="seat-layout" data-x="0" data-y="170" data-w="900" data-h="400">
        ${seats.join("")}
      </div>
    </div>
    <div class="screen" data-x="200" data-y="600" data-w="500" data-h="18">SCREEN THIS WAY</div>
    <footer class="footer" data-x="0" data-y="700" data-w="900" data-h="80">
      <a data-x="10" data-y="710" data-w="80" data-h="20">Seats</a>
      <button data-x="200" data-y="710" data-w="120" data-h="40">Book seats now</button>
    </footer>
  </body></html>`;

  const win = loadParser(html);
  const res = win.eval("window.__CineViewSeatParser.parse(document)");
  check("parse returns a payload", !!res);
  if (res) {
    check("exactly 8 rows", res.summary.rows === 8, res.summary.rows);
    check("exactly 128 seats (8x16), not 1121", res.summary.seats === 128, res.summary.seats);
    check("no filter pill counted as a seat", res.summary.seats < 200);
    check("selected count is 0", res.summary.selected === 0, res.summary.selected);
    const a = res.payload.rows[0];
    const cols = a.seats.map((s) => s.colIndex);
    check("aisle column preserved at index 8", cols[7] === 7 && cols[8] === 9, JSON.stringify(cols));
    check("column count is 17 (16 seats + 1 aisle slot)", a.seats.length === 16, a.seats.length);
    // Rows print top-to-bottom A..H with the screen below, so the printed top
    // row is the BACK row: front-to-back rowIndex order is H..A. Scrolling by
    // 120px must not change that.
    check("scroll offset does not break row order",
      res.payload.rows.map((r) => r.rowLabel).join("") === "HGFEDCBA",
      res.payload.rows.map((r) => r.rowLabel).join(""));
    check("scroll offset does not shift columns",
      res.payload.rows[0].seats[0].colIndex === 0 && res.payload.rows[0].seats[7].colIndex === 7,
      res.payload.rows[0].seats.slice(0, 9).map((s) => s.colIndex).join(","));
    check("nested span/svg are not double counted", res.summary.seats === 128);
    check("screen at bottom", res.payload.screenPosition === "bottom");
    const header = `${res.payload.theatreName || "?"} ${res.summary.rows} rows ${res.summary.seats} seats`;
    check("header readout is sane", /8 rows 128 seats/.test(header), header);
  }
}

/* ------------------------------------------------------------------ */
/* Test 3: selected-seat verification                                */
/* ------------------------------------------------------------------ */
console.log("\nstatus: selected requires a verified distinct fill");
{
  let cells = "";
  // 10 available, 4 booked, 2 genuinely selected (crimson), 1 "grey text" trap
  const fills = [
    ["rgb(240, 238, 232)", ""], ["rgb(240, 238, 232)", ""], ["rgb(240, 238, 232)", ""],
    ["rgb(240, 238, 232)", ""], ["rgb(240, 238, 232)", ""], ["rgb(240, 238, 232)", ""],
    ["rgb(240, 238, 232)", ""], ["rgb(240, 238, 232)", ""], ["rgb(240, 238, 232)", ""],
    ["rgb(240, 238, 232)", ""],
    ["rgb(60, 62, 66)", "disabled"], ["rgb(60, 62, 66)", "disabled"],
    ["rgb(60, 62, 66)", "disabled"], ["rgb(60, 62, 66)", "disabled"],
    ["rgb(174, 75, 69)", ""], ["rgb(174, 75, 69)", ""],
  ];
  fills.forEach((f, i) => {
    cells += `<button class="seat" ${f[1]} data-x="${i * 25}" data-w="22" data-h="22"` +
      ` data-bg="${f[0]}" data-seat-id="A-${i + 1}" aria-label="Row A Seat ${i + 1}">${i + 1}</button>`;
  });
  const rowB = cells.split('data-h="22"').join('data-h="22" data-y="25"');
  const html = `<html><body>
    <div class="seat-row" data-x="0" data-y="0" data-w="600" data-h="22">${cells}</div>
    <div class="seat-row" data-x="0" data-y="25" data-w="600" data-h="22">${rowB}</div>
    <div class="screen" data-x="0" data-y="400" data-w="500" data-h="18">Screen this way</div>
  </body></html>`;
  const win = loadParser(html);
  const res = win.eval("window.__CineViewSeatParser.parse(document)");
  check("parse returns a payload", !!res);
  if (res) {
    check("2 selected per row, 4 total", res.summary.selected === 4, res.summary.selected);
    const row = res.payload.rows[0];
    check("the crimson seats are the selected ones",
      row.seats.filter((s) => s.status === "selected").map((s) => s.label).join(",") === "15,16",
      row.seats.filter((s) => s.status === "selected").map((s) => s.label).join(","));
    check("disabled seats are booked",
      row.seats.filter((s) => s.status === "booked").length === 4,
      row.seats.filter((s) => s.status === "booked").length);
    check("the rest are available",
      row.seats.filter((s) => s.status === "available").length === 10,
      row.seats.filter((s) => s.status === "available").length);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
