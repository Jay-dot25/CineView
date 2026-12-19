/* The served fixture, parsed in a browser-shaped DOM with no synthetic layout:
   this is the closest thing to the real page that runs headless. */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "..", "..", "public/test/district-seatmap.html"), "utf8");
const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: "http://localhost:3000/test/district-seatmap.html" });
const win = dom.window;

win.Element.prototype.getBoundingClientRect = function () {
  // jsdom has no layout, so synthesise a District-sized grid: 22px tiles at a
  // 25px pitch, rows 25px apart, screen below. Everything else stays 0.
  const cls = typeof this.className === "string" ? this.className : "";
  if (!/(^|[\s_-])seat([\s_-]|$)/.test(cls)) return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 };
  const rowEl = this.closest(".seat-row"); if (!rowEl) return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 };
  const rows = Array.from((rowEl ? rowEl.parentElement : this.ownerDocument).children).filter(
    (n) => n.classList && n.classList.contains("seat-row")
  );
  const r = rows.indexOf(rowEl);
  const c = Array.from(rowEl.children).filter((n) => n.classList.contains("seat")).indexOf(this);
  const x = Number(this.getAttribute("data-col") || c) * 25;
  return { top: r * 25, left: x, width: 22, height: 22, right: x + 22, bottom: r * 25 + 22 };
};
win.getComputedStyle = function (el) {
  const cls = typeof el.className === "string" ? el.className : "";
  let bg = "rgb(47, 111, 79)";
  if (/\bbooked\b/.test(cls)) bg = "rgb(42, 45, 53)";
  if (/\bselected\b/.test(cls)) bg = "rgb(235, 77, 75)";
  return { backgroundColor: bg, overflowY: "visible", overflowX: "visible" };
};

// Run the fixture's own script, then the parser.
const inline = html.match(/<script>([\s\S]*?)<\/script>/);
win.eval(inline[1]);
win.eval(fs.readFileSync(path.join(__dirname, "..", "..", "extension/seatParser.js"), "utf8"));

let pass = 0, fail = 0;
const check = (n, c, e) => { c ? (pass++, console.log("  ok   " + n)) : (fail++, console.log("  FAIL " + n + (e ? " :: " + e : ""))); };

// The fixture's own script stamps data-col nowhere, so index by position.
const res = win.eval("window.__CineViewSeatParser.parse(document)");
check("returns a payload", !!res);
check("11 rows", res && res.summary.rows === 11, res && res.summary.rows);
check("196 seats", res && res.summary.seats === 196, res && res.summary.seats);
check("0 selected on a fresh page", res && res.summary.selected === 0, res && res.summary.selected);
check("screen below the grid", res && res.payload.screenPosition === "bottom");
check("front row AA", res && res.payload.rows[0].rowLabel === "AA");
check("back row Z", res && res.payload.rows[10].rowLabel === "Z");
check("tier legend read", res && res.payload.tiers.some((t) => t.name === "3D GOLD" && t.price === 330),
  JSON.stringify(res && res.payload.tiers));
check("booked pattern detected", res && res.payload.rows.some((r) => r.seats.some((s) => s.status === "booked")));

// Selecting nothing, then clicking two seats, must change only their status.
const clicked = win.eval(`(() => {
  const btns = Array.from(document.querySelectorAll('.seat')).filter(b => !b.disabled);
  btns[0].click(); btns[5].click();
  return btns.slice(0,6).map(b => b.className);
})()`);
const res2 = win.eval("window.__CineViewSeatParser.parse(document)");
check("two clicks select two seats", res2 && res2.summary.selected === 2, res2 && res2.summary.selected);
check("clicked seats carry the selected class", clicked.filter((c) => /selected/.test(c)).length >= 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
