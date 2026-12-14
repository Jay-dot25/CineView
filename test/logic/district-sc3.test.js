/**
 * ---------------------------------------------------------------------------
 * Regression: the real SC 3 room, cell for cell
 * ---------------------------------------------------------------------------
 * The shape comes from the live District seat map for
 * `Capital Cinemas Trendset Mall, Vijayawada`, screen `SC 3`:
 *
 *   Z           14 seats, every one sold, then trailing spacer cells
 *   J, I, H     6 seats, 2 aisle, 14 seats, 2 aisle, 5 seats      (25)
 *   G, F        3 wing spacers, then 3, 2 aisle, 14, 2, 5         (22)
 *   cross aisle one full row of spacer cells, taller than a row
 *   E..AA       3 wing spacers, 3, 2 aisle, 14, 2, 6              (23)
 *
 *   14 + 3 x 25 + 2 x 22 + 6 x 23 = 271 seats
 *
 * District renders the aisles and the left wings as *cells*: square divs the
 * same size as a seat, with no text, no border and a transparent fill. Counting
 * elements therefore yields 399 and draws a room with no walkways at all. This
 * file is the test that has to fail loudly if that ever comes back.
 *
 * The markup is authored here rather than loaded from `test/fixtures`, because
 * that fixture is a dark, colour-coded stand-in for older District markup. This
 * one is today's light mode: white tiles, a hairline stone border, a printed
 * number, and a `×` for a sold seat.
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..", "..");
const PARSER = fs.readFileSync(path.join(ROOT, "extension/seatParser.js"), "utf8");
const CACHE = fs.readFileSync(path.join(ROOT, "extension/layoutCache.js"), "utf8");
const META = fs.readFileSync(path.join(ROOT, "extension/metadata.js"), "utf8");

/* ------------------------------ geometry ------------------------------ */

const PITCH = 26; // one cell, horizontally and (for a normal row) vertically
const TILE = 22;
const GUTTER = 30; // printed row label column, left of the grid
const AISLE_ROW = 34; // the cross aisle is taller than a seat row

/**
 * A row is a sequence of cells: a seat number, `x` for a sold seat, or `.` for
 * a spacer. `aisles` lists the seat counts after which a 2 cell vertical aisle
 * is inserted, and `wing` is the number of spacer cells before the first seat.
 */
function row(label, wing, blocks, aisles, sold) {
  const seats = [];
  let n = 0;
  blocks.forEach((count, i) => {
    for (let k = 0; k < count; k++) {
      n += 1;
      seats.push(sold.includes(n) ? "x" : n);
    }
    if (i < blocks.length - 1) {
      // The 2 cell vertical aisle between this block and the next.
      seats.push("|");
    }
  });
  return { label, wing, seats, aisles };
}

const ROWS = [
  { label: "Z", wing: 0, seats: Array.from({ length: 14 }, () => "x").concat([".", "."]), aisles: [] },
  row("J", 0, [6, 14, 5], [6, 20], [7]),
  row("I", 0, [6, 14, 5], [6, 20], []),
  row("H", 0, [6, 14, 5], [6, 20], []),
  row("G", 3, [3, 14, 5], [3, 17], []),
  row("F", 3, [3, 14, 5], [3, 17], []),
  { aisle: true, height: AISLE_ROW },
  row("E", 3, [3, 14, 6], [3, 17], [10, 11]),
  row("D", 3, [3, 14, 6], [3, 17], []),
  row("C", 3, [3, 14, 6], [3, 17], []),
  row("B", 3, [3, 14, 6], [3, 17], []),
  row("A", 3, [3, 14, 6], [3, 17], []),
  row("AA", 3, [3, 14, 6], [3, 17], []),
];

/* Front to back: the screen prints below the grid, so AA is row 0. The order is
   the reverse of the DOM, which is what proves the reversal itself works. */
const EXPECTED_LABELS = ["AA", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "Z"];

/* ------------------------------- markup ------------------------------- */

const html = `<!doctype html><html><body>
  <header>
    <h1>Avengers: Doomsday</h1>
    <div class="sub">17 Dec, 11:10 AM at Capital Cinemas Trendset Mall, Vijayawada</div>
  </header>
  <div class="pills">
    <button class="pill" type="button">SC 1 CHRISTIE 4K</button>
    <button class="pill active" type="button" aria-selected="true">SC 3 CHRISTIE 4K</button>
  </div>
  <div class="seat-layout" id="layout"></div>
  <div class="screen">Screen this way</div>
</body></html>`;

const dom = new JSDOM(html, {
  runScripts: "outside-only",
  pretendToBeVisual: true,
  url: "https://www.district.in/movies/seat-layout/12345",
});
const win = dom.window;

/** Place a cell at a content position, using the attributes the stub reads. */
function cell(win, cls, x, y, text) {
  const el = win.document.createElement("div");
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  el.setAttribute("data-x", String(x));
  el.setAttribute("data-y", String(y));
  el.setAttribute("data-w", String(TILE));
  el.setAttribute("data-h", String(TILE));
  return el;
}

const layoutEl = win.document.getElementById("layout");
let y = 0;
ROWS.forEach((spec) => {
  const rowEl = win.document.createElement("div");
  rowEl.className = "seat-row";

  if (spec.aisle) {
    // A full row of empty cells: the cross aisle. Nothing here is a seat.
    rowEl.style.height = spec.height + "px";
    rowEl.setAttribute("data-h", String(spec.height));
    for (let i = 0; i < 34; i++) {
      rowEl.appendChild(cell(win, "seat spacer", GUTTER + i * PITCH, y, ""));
    }
    layoutEl.appendChild(rowEl);
    y += spec.height;
    return;
  }

  rowEl.setAttribute("data-row", spec.label);

  // The printed row label, in its own gutter cell at the far left.
  const gutter = win.document.createElement("div");
  gutter.className = "row-label";
  gutter.textContent = spec.label;
  gutter.setAttribute("data-x", "0");
  gutter.setAttribute("data-y", String(y));
  gutter.setAttribute("data-w", String(GUTTER));
  gutter.setAttribute("data-h", String(PITCH));
  rowEl.appendChild(gutter);

  // Spacer cells for the empty left wing.
  let col = 0;
  for (let w = 0; w < spec.wing; w++) {
    rowEl.appendChild(cell(win, "seat spacer", GUTTER + col * PITCH, y, ""));
    col += 1;
  }

  let seatNo = 0;
  for (const value of spec.seats) {
    if (value === "|") {
      // A 2 cell vertical aisle: two spacer cells, no seat.
      const gap = win.document.createElement("div");
      gap.className = "seat spacer";
      gap.setAttribute("data-x", String(GUTTER + col * PITCH));
      gap.setAttribute("data-y", String(y));
      gap.setAttribute("data-w", String(TILE * 2));
      gap.setAttribute("data-h", String(TILE));
      rowEl.appendChild(gap);
      col += 2;
      continue;
    }
    if (value === ".") {
      rowEl.appendChild(cell(win, "seat spacer", GUTTER + col * PITCH, y, ""));
      col += 1;
      continue;
    }
    seatNo += 1;
    if (value === "x") {
      // A sold seat: the cross replaces the number, as District prints it.
      const el = cell(win, "seat sold", GUTTER + col * PITCH, y, "\u00d7");
      el.setAttribute("data-row", spec.label);
      el.setAttribute("aria-disabled", "true");
      rowEl.appendChild(el);
    } else {
      const el = cell(win, "seat", GUTTER + col * PITCH, y, String(value));
      el.setAttribute("data-row", spec.label);
      el.setAttribute("role", "button");
      rowEl.appendChild(el);
    }
    col += 1;
  }
  layoutEl.appendChild(rowEl);
  y += PITCH;
  void seatNo;
});

/* ---------------------------- the shim ----------------------------- */
/* jsdom has no layout engine, so boxes come from the attributes above. The
   stub reads data-x/y/w/h and nothing else: a parser bug cannot hide in it. */

win.Element.prototype.getBoundingClientRect = function () {
  const a = this.attributes;
  const n = (k) => (a[k] ? Number(a[k].value) : 0);
  const x = n("data-x");
  const top = n("data-y");
  const w = n("data-w");
  const h = n("data-h");
  return { top, left: x, width: w, height: h, right: x + w, bottom: top + h };
};

const BORDER = {
  borderTopWidth: "1px", borderTopStyle: "solid", borderTopColor: "rgb(200, 196, 184)",
  borderRightWidth: "1px", borderRightStyle: "solid", borderRightColor: "rgb(200, 196, 184)",
  borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "rgb(200, 196, 184)",
  borderLeftWidth: "1px", borderLeftStyle: "solid", borderLeftColor: "rgb(200, 196, 184)",
};

win.getComputedStyle = function (el) {
  const cls = typeof el.className === "string" ? el.className : "";
  const base = {
    overflowY: "visible",
    overflowX: "visible",
    color: "rgb(30, 32, 36)",
    pointerEvents: "auto",
    opacity: "1",
    borderTopWidth: "0px", borderTopStyle: "none", borderTopColor: "rgba(0, 0, 0, 0)",
    borderRightWidth: "0px", borderRightStyle: "none", borderRightColor: "rgba(0, 0, 0, 0)",
    borderBottomWidth: "0px", borderBottomStyle: "none", borderBottomColor: "rgba(0, 0, 0, 0)",
    borderLeftWidth: "0px", borderLeftStyle: "none", borderLeftColor: "rgba(0, 0, 0, 0)",
  };
  if (/\bspacer\b/.test(cls)) {
    // Transparent and borderless: precisely what has to be rejected.
    return Object.assign(base, { backgroundColor: "rgba(0, 0, 0, 0)" });
  }
  if (/\bsold\b/.test(cls)) {
    return Object.assign(base, BORDER, {
      backgroundColor: "rgb(226, 224, 219)",
      color: "rgb(178, 176, 170)",
    });
  }
  if (/\bseat\b/.test(cls)) {
    return Object.assign(base, BORDER, {
      backgroundColor: "rgb(255, 255, 255)",
      color: "rgb(32, 34, 38)",
    });
  }
  // The page card the grid sits on.
  return Object.assign(base, { backgroundColor: "rgb(248, 246, 241)" });
};

win.eval(META);
win.eval(PARSER);
win.eval(CACHE);
const cache = win.eval("window.__CineViewCache");
const res = win.eval("window.__CineViewSeatParser.parse(document)");

/* ------------------------------ checks ------------------------------ */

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

check("a payload comes back", !!res);
if (res) {
  const rows = res.payload.rows;
  const labels = rows.map((r) => r.rowLabel);
  const byLabel = new Map(rows.map((r) => [r.rowLabel, r]));
  const counts = rows.map((r) => r.seats.length);

  /* ------------------------------ counts ---------------------------- */
  check("271 seats, not 399", res.summary.seats === 271, res.summary.seats);
  check("12 rows", res.summary.rows === 12, res.summary.rows);
  check("per row seat counts are 23 x 6, 22 x 2, 25 x 3, then Z's 14",
    JSON.stringify(counts) === JSON.stringify([23, 23, 23, 23, 23, 23, 22, 22, 25, 25, 25, 14]),
    counts);
  check("nothing is selected on a fresh page", res.summary.selected === 0, res.summary.selected);

  const booked = rows.reduce((n, r) => n + r.seats.filter((s) => s.status === "booked").length, 0);
  const available = rows.reduce((n, r) => n + r.seats.filter((s) => s.status === "available").length, 0);
  check("booked = 14 sold in Z + 1 in J + 2 in E = 17", booked === 17, booked);
  check("available = 271 - 17 = 254", available === 254, available);
  check("no seat is in an unknown state", available + booked === 271);

  /* A sold tile carries no number, so it must not be counted as available
     just because it kept a printed-looking surface. */
  check("the 14 sold seats in Z are booked, not available",
    byLabel.get("Z").seats.every((s) => s.status === "booked"),
    byLabel.get("Z").seats.map((s) => s.status));
  check("the available seats in Z are numbered from 1",
    byLabel.get("Z").seats.map((s) => s.label).join(",") ===
      Array.from({ length: 14 }, (_, i) => String(i + 1)).join(","),
    byLabel.get("Z").seats.map((s) => s.label));
  check("E's sold pair is booked and the rest of E is available",
    byLabel.get("E").seats.filter((s) => s.status === "booked").length === 2 &&
      byLabel.get("E").seats.filter((s) => s.status === "available").length === 21,
    byLabel.get("E").seats.filter((s) => s.status === "booked").length);

  /* ------------------------------ labels ---------------------------- */
  check("row labels are exactly the printed ones",
    JSON.stringify(labels) === JSON.stringify(EXPECTED_LABELS), labels);
  check("front row is AA", labels[0] === "AA", labels[0]);
  check("back row is Z", labels[labels.length - 1] === "Z", labels[labels.length - 1]);
  check("no row was invented or skipped", labels.length === EXPECTED_LABELS.length);

  /* --------------------------- seat numbering ----------------------- */
  const nums = (label) => byLabel.get(label).seats.map((s) => Number(s.label));
  check("AA is numbered 1 to 23",
    nums("AA").length === 23 && nums("AA")[0] === 1 && nums("AA")[22] === 23, nums("AA"));
  check("J is numbered 1 to 25",
    nums("J").length === 25 && nums("J")[24] === 25, nums("J"));
  check("seat ids are row-print, e.g. AA-23",
    byLabel.get("AA").seats[22].id === "AA-23", byLabel.get("AA").seats[22].id);

  /* ------------------------------ columns --------------------------- */
  const cols = (label) => byLabel.get(label).seats.map((s) => s.colIndex);

  /* Upper rows have no left wing: 6 seats at 0..5, then the 2 cell aisle at
     6..7, then 14 seats at 8..21, the second aisle at 22..23, then 5 seats. */
  check("J's columns are 0-5, 8-21, 24-28",
    JSON.stringify(cols("J")) === JSON.stringify(
      [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27, 28]
    ), cols("J"));

  /* G and F keep the 3 cell left wing, so their first seat is column 3 and the
     left block is only 3 seats wide. */
  check("G's columns are 3-5, 8-21, 24-28",
    JSON.stringify(cols("G")) === JSON.stringify(
      [3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27, 28]
    ), cols("G"));

  /* The lower house is the widest: a 6 seat right block, so 24..29. */
  check("AA's columns are 3-5, 8-21, 24-29",
    JSON.stringify(cols("AA")) === JSON.stringify(
      [3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27, 28, 29]
    ), cols("AA"));

  check("both vertical aisles are two columns wide",
    cols("J")[6] - cols("J")[5] === 3 && cols("J")[20] - cols("J")[19] === 3,
    [cols("J")[6] - cols("J")[5], cols("J")[20] - cols("J")[19]]);
  check("the left wing is three columns wide", cols("AA")[0] === 3, cols("AA")[0]);
  check("no spacer ever became a column of seats",
    cols("AA").every((c) => !Number.isNaN(c)) && cols("AA").length === 23);

  /* --------------------------- cross aisle -------------------------- */
  const withAisle = rows.filter((r) => r.hasCrossAisleBefore).map((r) => r.rowLabel);
  check("exactly one cross aisle is reported", withAisle.length === 1, withAisle);
  check("it sits between F and E", withAisle[0] === "F", withAisle);

  /* ---------------------------- metadata ---------------------------- */
  check("theatre name comes from the header subtitle",
    res.payload.theatreName === "Capital Cinemas Trendset Mall, Vijayawada",
    res.payload.theatreName);
  check("screen label comes from the active showtime pill, not the first pill",
    res.payload.screenLabel === "SC 3 CHRISTIE 4K", res.payload.screenLabel);
  check("the cache token is the short room name",
    res.payload.screenKey === "SC 3", res.payload.screenKey);
  check("no navbar chrome leaked into the venue", !/Login/i.test(res.payload.theatreName));
  check("the subtitle line is kept as the theatre info",
    /^17 Dec, 11:10 AM at Capital Cinemas Trendset Mall, Vijayawada$/.test(res.payload.theatreInfo),
    res.payload.theatreInfo);

  /* The key is site:venue:screen. District has no venue code in its URL, so the
     normalised name carries the venue, and the site keeps it apart from the
     same name on BookMyShow. */
  const keyFields = {
    site: "district",
    theatreName: res.payload.theatreName,
    screenName: res.payload.screenKey,
    sourceUrl: res.payload.sourceUrl,
  };
  const key = cache.keyFor(keyFields);
  check("cache key is site:theatre:screen, normalised",
    key === "district:capital cinemas trendset mall vijayawada:sc 3", key);
  check("the key is stable across case and punctuation",
    cache.keyFor({ ...keyFields, theatreName: "CAPITAL CINEMAS TRENDSET MALL, VIJAYAWADA", screenName: "sc 3" }) === key);

  /* The key has to survive a round trip through the cache module. */
  const saved = cache.structureFrom(res.payload);
  check("structureFrom reads the room shape",
    saved && saved.seatCount === 271 && saved.rowCount === 12, saved && saved.seatCount);

  check("screen is below the grid", res.payload.screenPosition === "bottom");
  check("the parse reports measured geometry", res.layoutMeasured === true);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
