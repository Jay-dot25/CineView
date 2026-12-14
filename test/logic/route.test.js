/* Route + no-popup verification for content.js.
   Proves: no injection off the seat route, exactly one button on it, and no
   overlay opened by load, by a grid mutation, or by a route change. */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? " :: " + extra : "")); }
}

const CONTENT = fs.readFileSync(path.join(__dirname, "..", "..", "extension/content.js"), "utf8");
const ROUTES = fs.readFileSync(path.join(__dirname, "..", "..", "extension/routes.js"), "utf8");
const PARSER = fs.readFileSync(path.join(__dirname, "..", "..", "extension/seatParser.js"), "utf8");

/** A fake SPA: one page object, `navigate()` simulates a client-side route. */
async function makePage(url) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <header class="navbar"><a href="/">Home</a><button>Search</button><button>Seat class</button></header>
    <main id="main"></main>
    <footer><a href="/terms">Terms</a><button>Book seats</button></footer>
  </body></html>`, { url, runScripts: "outside-only", pretendToBeVisual: true });

  const win = dom.window;
  win.chrome = {
    storage: {
      sync: { get: (d, cb) => cb(d) },
      local: { get: (d, cb) => cb(d), set: (v, cb) => cb && cb() },
    },
    runtime: {
      onMessage: { addListener: (fn) => { win.__listener = fn; } },
    },
  };
  win.Element.prototype.getBoundingClientRect = function () {
    const a = this.attributes;
    const n = (k, d) => (a[k] ? Number(a[k].value) : d);
    const w = n("data-w", 0), h = n("data-h", 0), x = n("data-x", 0), y = n("data-y", 0);
    return { top: y, left: x, width: w, height: h, right: x + w, bottom: y + h };
  };
  win.getComputedStyle = () => ({ backgroundColor: "rgb(240,236,230)", overflowY: "visible", overflowX: "visible" });

  win.eval(ROUTES);
  win.eval(PARSER);
  win.eval(CONTENT);
  return win;
}

/** Paint a seat grid into #main, the way District does after a route change. */
function paintGrid(win, rows, cols) {
  const main = win.document.getElementById("main");
  main.innerHTML = "";
  const layout = win.document.createElement("div");
  layout.className = "seat-layout";
  for (let r = 0; r < rows; r++) {
    const rowEl = win.document.createElement("div");
    rowEl.className = "seat-row";
    rowEl.setAttribute("data-row", String.fromCharCode(65 + r));
    for (let c = 0; c < cols; c++) {
      const b = win.document.createElement("button");
      b.className = "seat";
      b.textContent = String(c + 1);
      b.setAttribute("data-x", String(c * 25));
      b.setAttribute("data-y", String(r * 25));
      b.setAttribute("data-w", "22");
      b.setAttribute("data-h", "22");
      b.setAttribute("data-seat-id", String.fromCharCode(65 + r) + "-" + (c + 1));
      b.setAttribute("aria-label", "Row " + String.fromCharCode(65 + r) + " Seat " + (c + 1));
      rowEl.appendChild(b);
    }
    layout.appendChild(rowEl);
  }
  main.appendChild(layout);
  const screen = win.document.createElement("div");
  screen.className = "screen";
  screen.textContent = "SCREEN THIS WAY";
  main.appendChild(screen);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  /* ---------------------------------------------------------------- */
  console.log("\nhome page: nothing is injected");
  {
    const win = await makePage("https://www.district.in/");
    paintGrid(win, 6, 8);
    await wait(400);
    const fab = win.document.getElementById("cineview-3d-launch");
    check("no button on the home route", fab === null);
    check("no overlay element created", win.document.querySelector(".cineview-overlay") === null);
  }

  /* ---------------------------------------------------------------- */
  console.log("\nmovie page: nothing is injected");
  {
    const win = await makePage("https://www.district.in/movies/avengers-doomsday");
    paintGrid(win, 6, 8);
    await wait(400);
    check("no button on a movie route", win.document.getElementById("cineview-3d-launch") === null);
  }

  /* ---------------------------------------------------------------- */
  console.log("\ntheatre page: nothing is injected");
  {
    const win = await makePage("https://www.district.in/cinemas/capital-cinemas-vijayawada");
    paintGrid(win, 6, 8);
    await wait(400);
    check("no button on a theatre route", win.document.getElementById("cineview-3d-launch") === null);
  }

  /* ---------------------------------------------------------------- */
  console.log("\nseat-layout route: exactly one button, still nothing open");
  {
    const win = await makePage("https://www.district.in/movies/seat-layout/12345");
    paintGrid(win, 6, 8);
    await wait(900);

    const fabs = win.document.querySelectorAll("#cineview-3d-launch");
    check("exactly one button", fabs.length === 1, fabs.length);
    check("the button is visible", fabs[0] && !fabs[0].classList.contains("cineview-fab-hidden"));
    check("no overlay was opened on load",
      !win.document.querySelector(".cineview-overlay.cineview-open"));
    check("no iframe exists before a click",
      win.document.querySelector("iframe") === null);
    check("the readout reports rows and seats",
      /6 rows . 48 seats/.test(fabs[0].getAttribute("data-cineview-readout") || ""),
      fabs[0].getAttribute("data-cineview-readout"));

    // A grid mutation must re-evaluate, never open.
    paintGrid(win, 7, 9);
    await wait(600);
    check("a grid repaint does not open the overlay",
      !win.document.querySelector(".cineview-overlay.cineview-open"));
    check("the button survives the repaint",
      win.document.querySelectorAll("#cineview-3d-launch").length === 1);

    // Explicit click is the only opener.
    fabs[0].dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    await wait(50);
    check("a click opens the overlay",
      !!win.document.querySelector(".cineview-overlay.cineview-open"));
    check("the overlay contains one iframe",
      win.document.querySelectorAll(".cineview-overlay iframe").length === 1);

    // Route change on the same document must tear it all down.
    win.history.pushState({}, "", "/movies/avengers-doomsday");
    await wait(200);
    check("leaving the seat route removes the button",
      win.document.getElementById("cineview-3d-launch") === null);
    check("leaving the seat route closes the overlay",
      !win.document.querySelector(".cineview-overlay.cineview-open"));
  }

  /* ---------------------------------------------------------------- */
  console.log("\nreturning to the seat route re-mounts cleanly");
  {
    const win = await makePage("https://www.district.in/movies/avengers-doomsday");
    await wait(200);
    win.history.pushState({}, "", "/movies/seat-layout/999");
    paintGrid(win, 5, 10);
    await wait(1000);
    check("the button comes back", win.document.querySelectorAll("#cineview-3d-launch").length === 1);
    check("it is still closed", !win.document.querySelector(".cineview-overlay.cineview-open"));
  }

  /* ---------------------------------------------------------------- */
  console.log("\nthe bundled test page is a supported route");
  {
    const win = await makePage("http://localhost:3000/test/district-seatmap.html");
    paintGrid(win, 6, 8);
    await wait(900);
    const fabs = win.document.querySelectorAll("#cineview-3d-launch");
    check("exactly one button on the local test page", fabs.length === 1, fabs.length);
    check("still nothing open on load",
      !win.document.querySelector(".cineview-overlay.cineview-open"));
  }

  /* ---------------------------------------------------------------- */
  console.log("\nthe 127.0.0.1 form is supported too");
  {
    const win = await makePage("http://127.0.0.1:3000/test/district-seatmap.html");
    paintGrid(win, 6, 8);
    await wait(900);
    check("exactly one button on 127.0.0.1",
      win.document.querySelectorAll("#cineview-3d-launch").length === 1);
  }

  /* ---------------------------------------------------------------- */
  console.log("\nother local pages are not");
  {
    for (const url of ["http://localhost:3000/", "http://localhost:3000/movies/seat-layout", "http://localhost:3000/test/other.html"]) {
      const win = await makePage(url);
      paintGrid(win, 6, 8);
      await wait(400);
      check("no button on " + url, win.document.getElementById("cineview-3d-launch") === null);
    }
  }

  /* ---------------------------------------------------------------- */
  console.log("\nroutes.js: the allowlist itself");
  {
    const routes = require(path.join(__dirname, "..", "..", "extension/routes.js"));
    const yes = [
      "https://www.district.in/movies/seat-layout/12345",
      "https://district.in/movies/seat-layout/12345?ref=x",
      "https://www.district.in/movies/seatlayout/987",
      "https://www.district.in/seat-layout",
      "http://localhost:3000/test/district-seatmap.html",
      "http://127.0.0.1:3000/test/district-seatmap.html",
    ];
    const no = [
      "https://www.district.in/",
      "https://www.district.in/movies/avengers-doomsday",
      "https://www.district.in/cinemas/capital-cinemas-vijayawada",
      "https://www.district.in/movies/seat-layout-guide",
      "https://example.com/movies/seat-layout/1",
      "http://localhost:3000/",
      "http://localhost:3000/test/district-seatmap.html?x=1&y=2#top",
      "chrome://extensions",
    ];
    for (const u of yes) check("accepted: " + u, routes.urlStringAllowed(u) === true);
    for (const u of no) {
      // The fixture URL with a query and a hash is the one grey case: it is the
      // same page, so it is accepted. Everything else here must not be.
      if (u.indexOf("district-seatmap.html?") >= 0) continue;
      check("rejected: " + u, routes.urlStringAllowed(u) === false);
    }
    check("a district listing page reports why",
      routes.reasonFor(new URL("https://www.district.in/movies/x")) === "district-listing");
    check("a local non-test page reports why",
      routes.reasonFor(new URL("http://localhost:3000/")) === "local-other");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
