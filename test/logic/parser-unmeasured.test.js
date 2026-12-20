/* A parse while the tab is hidden (every box 0x0) must still yield rows and
   columns from DOM order, and must say that geometry was not measured. */
const fs = require("fs");
const { JSDOM } = require("jsdom");
const dom = new JSDOM(`<html><body>
  <div class="seat-layout">
    <div class="seat-row" data-row="A"><button class="seat" aria-label="Row A Seat 1">1</button><button class="seat" aria-label="Row A Seat 2">2</button></div>
    <div class="seat-row" data-row="B"><button class="seat" aria-label="Row B Seat 1">1</button><button class="seat" aria-label="Row B Seat 2">2</button></div>
    <div class="seat-row" data-row="C"><button class="seat" aria-label="Row C Seat 1">1</button><button class="seat" aria-label="Row C Seat 2">2</button></div>
  </div>
</body></html>`, { runScripts: "outside-only" });
const win = dom.window;
win.Element.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 });
win.getComputedStyle = () => ({ backgroundColor: "rgb(240,238,232)", overflowY: "visible", overflowX: "visible" });
win.eval(fs.readFileSync(__dirname + "/../../extension/seatParser.js", "utf8"));
const res = win.eval("window.__CineViewSeatParser.parse(document)");
let pass = 0, fail = 0;
const check = (n, c, e) => { c ? (pass++, console.log("  ok   " + n)) : (fail++, console.log("  FAIL " + n + (e ? " :: " + e : ""))); };
check("unmeasured parse still returns a payload", !!res);
check("reports that the layout was not measured", res && res.layoutMeasured === false);
check("rows come from DOM containers", res && res.summary.rows === 3, res && res.summary.rows);
check("seats are counted", res && res.summary.seats === 6, res && res.summary.seats);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
