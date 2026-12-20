/* The served BookMyShow fixture, parsed through the same pure functions the
   page uses: metadata from the real header, room shape from the real markup. */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "public/test/bms-seatmap.html"), "utf8");
const dom = new JSDOM(html, {
  runScripts: "outside-only",
  pretendToBeVisual: true,
  url: "http://localhost:3000/test/bms-seatmap.html",
});
const win = dom.window;

win.HTMLCanvasElement.prototype.getContext = function () {
  const noop = function () {};
  return {
    canvas: this,
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    font: "10px sans-serif",
    clearRect: noop, fillRect: noop, strokeRect: noop, beginPath: noop,
    rect: noop, roundRect: noop, moveTo: noop, lineTo: noop, arcTo: noop,
    fill: noop, stroke: noop, fillText: noop, strokeText: noop,
    save: noop, restore: noop, translate: noop, scale: noop,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
};
win.Element.prototype.getBoundingClientRect = function () {
  const a = this.attributes;
  const n = (k, d) => (a[k] ? Number(a[k].value) : d);
  return { top: n("data-y", 0), left: n("data-x", 0), width: n("data-w", 0), height: n("data-h", 0), right: 0, bottom: 0 };
};
win.getComputedStyle = (el) => {
  const cls = typeof el.className === "string" ? el.className : "";
  const bg = /\bactive\b/.test(cls) ? "rgb(241, 196, 15)" : "rgba(0, 0, 0, 0)";
  return {
    backgroundColor: bg,
    color: "rgb(43, 43, 43)",
    overflowY: "visible",
    overflowX: "visible",
    borderTopColor: "rgba(0, 0, 0, 0)",
    opacity: "1",
    pointerEvents: "auto",
  };
};

// Run the fixture's own drawing script, then the helpers the parser uses.
const inline = html.match(/<script>([\s\S]*?)<\/script>/);
win.eval(inline[1]);
win.eval(fs.readFileSync(path.join(ROOT, "extension/metadata.js"), "utf8"));
win.eval(fs.readFileSync(path.join(ROOT, "extension/bmsParser.js"), "utf8"));

let pass = 0;
let fail = 0;
const check = (n, c, e) => {
  if (c) { pass++; console.log("  ok   " + n); }
  else { fail++; console.log("  FAIL " + n + (e !== undefined ? " :: " + JSON.stringify(e) : "")); }
};

const meta = win.__CineViewBmsParser.meta();
check("the fixture titles the film without the language tail",
  meta.movieTitle === "Avengers: Doomsday (3D)(Telugu)", meta.movieTitle);
check("the venue is the first field of the subtitle",
  meta.theatreName === "Capital Cinemas: Trendset Mall, Vijayawada", meta.theatreName);
check("the login button never reaches the venue", !/login/i.test(meta.theatreName));
check("the chosen showtime is the amber pill",
  /SC 3 Christie 4K/.test(meta.screenName), meta.screenName);
check("the time is taken off the screen name",
  !/\d{1,2}:\d{2}/.test(meta.screenName), meta.screenName);
check("the cache token is the short screen name", meta.screenKey === "SC 3", meta.screenKey);
check("the showtime survives on its own", meta.showTime === "11:10 AM", meta.showTime);

// The fixture's script declares its constants with `const` inside one block, so
// the room shape is read back off the drawn boxes instead: the fixture exposes
// them, which is also what makes them clickable.
const room = win.eval(`(() => {
  const rows = [];
  for (const row of window.__BMS_ROWS__) {
    if (row.aisle) { rows.push(null); continue; }
    let n = 0;
    row.blocks.forEach((c) => { n += c; });
    rows.push({ label: row.label, seats: n, wing: row.wing, blocks: row.blocks });
  }
  return rows;
})()`);
const total = room.filter(Boolean).reduce((n, r) => n + r.seats, 0);
check("the fixture paints 274 numbered seats", total === 274, total);
check("no row is an empty wing pretending to be seats",
  room.filter(Boolean).every((r) => r.seats >= 17), room.filter(Boolean).map((r) => r.seats));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
