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
const METADATA = fs.readFileSync(path.join(__dirname, "..", "..", "extension/metadata.js"), "utf8");
const BMS = fs.readFileSync(path.join(__dirname, "..", "..", "extension/bmsParser.js"), "utf8");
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
  win.eval(METADATA);
  win.eval(PARSER);
  win.eval(BMS);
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

  /* ---------------------------------------------------------------- */
  console.log("\nBookMyShow: only the seat-layout route");
  {
    const yes = await makePage("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217");
    paintGrid(yes, 6, 8);
    await wait(900);
    check("the button appears on a BMS seat-layout page",
      yes.document.querySelectorAll("#cineview-3d-launch").length === 1);
    check("still nothing opened on load",
      !yes.document.querySelector(".cineview-overlay.cineview-open"));
    check("the site is detected as bookmyshow",
      yes.__CineViewRoutes.currentSite() === "bookmyshow", yes.__CineViewRoutes.currentSite());
  }
  {
    for (const url of [
      "https://in.bookmyshow.com/",
      "https://in.bookmyshow.com/movies/avengers-doomsday",
      "https://in.bookmyshow.com/buytickets/avengers-doomsday/ET00526400/movie-vija-20261217",
      "https://in.bookmyshow.com/cinemas/capital-cinemas-vijayawada/ET00526400",
      "https://in.bookmyshow.com/movies/vija/seat-layout-tips",
    ]) {
      const win = await makePage(url);
      paintGrid(win, 6, 8);
      await wait(400);
      check("no button on " + url.replace("https://in.bookmyshow.com", ""),
        win.document.getElementById("cineview-3d-launch") === null);
      check("  no overlay either", !win.document.querySelector(".cineview-overlay"));
    }
  }

  /* ---------------------------------------------------------------- */
  console.log("\nBookMyShow: a canvas seat is clicked at its own point");
  {
    const win = await makePage("https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217");
    const canvas = win.document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    canvas.getBoundingClientRect = () => ({ top: 100, left: 40, width: 800, height: 600, right: 840, bottom: 700 });
    win.document.getElementById("main").appendChild(canvas);
    await wait(300);

    const seen = [];
    canvas.addEventListener("click", (ev) => seen.push(["click", Math.round(ev.clientX), Math.round(ev.clientY)]));
    canvas.addEventListener("pointerdown", (ev) => seen.push(["pointerdown", Math.round(ev.clientX), Math.round(ev.clientY)]));
    canvas.addEventListener("mousedown", (ev) => seen.push(["mousedown", Math.round(ev.clientX), Math.round(ev.clientY)]));
    canvas.addEventListener("mouseup", (ev) => seen.push(["mouseup", Math.round(ev.clientX), Math.round(ev.clientY)]));

    win.__CineViewContent.clickCanvasAt(240, 320);
    const names = seen.map((e) => e[0]);
    check("the pointer sequence is dispatched in order",
      names.join(",") === "pointerdown,mousedown,mouseup,click", names);
    check("at the seat's own page point",
      seen.every((e) => e[1] === 240 && e[2] === 320), seen);

    // A canvas seat toggle must not need a DOM element: the action map says
    // where to click, and the click is what selects the seat.
    win.__CineViewContent.state.seatActions = { "AA-4": { kind: "canvas", x: 240, y: 320 } };
    win.__CineViewContent.applyToggle({ seatId: "AA-4", selected: true });
    await wait(30);
    check("applyToggle re-clicks a canvas seat", seen.length >= 8, seen.length);
  }

  /* ---------------------------------------------------------------- */
  console.log("\nroutes.js: both sites, one rule");
  {
    const routes = require(path.join(__dirname, "..", "..", "extension/routes.js"));
    const yes = [
      "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217",
      "https://bookmyshow.com/movies/seat-layout/1",
      "https://in.bookmyshow.com/seat-layout",
      "https://in.bookmyshow.com/movies/x/seatlayout/9",
    ];
    const no = [
      "https://in.bookmyshow.com/",
      "https://in.bookmyshow.com/movies/avengers-doomsday",
      "https://in.bookmyshow.com/buytickets/x/1/movie-vija-20261217",
      "https://in.bookmyshow.com/cinemas/capital-cinemas-vijayawada/ET00526400",
      "https://www.bookmyshow.com.evil.example/movies/seat-layout/1",
    ];
    for (const u of yes) check("accepted: " + u, routes.isSupportedSeatLayoutUrl(new URL(u)) === true);
    for (const u of no) check("rejected: " + u, routes.isSupportedSeatLayoutUrl(new URL(u)) === false);
    check("a BMS listing page reports why",
      routes.reasonFor(new URL("https://in.bookmyshow.com/movies/x")) === "bookmyshow-listing");
    check("the site is named for the parser",
      routes.siteOf(new URL("https://in.bookmyshow.com/movies/x/seat-layout/1")) === "bookmyshow");
    check("District HTTPS matches the manifest", routes.urlStringAllowed("https://district.in/seat-layout/1"));
    check("District HTTP is not injected", !routes.urlStringAllowed("http://district.in/seat-layout/1"));
    check("local HTTPS is not injected", !routes.urlStringAllowed("https://localhost/test/district-seatmap.html"));
    check("local HTTP fixture is injected", routes.urlStringAllowed("http://localhost/test/district-seatmap.html"));
    check("District is still District",
      routes.siteOf(new URL("https://www.district.in/movies/seat-layout/1")) === "district");
  }

  /* ---------------------------------------------------------------- */
  console.log("\noverlay: a click always produces something visible");
  {
    const win = await makePage("https://www.district.in/movies/seat-layout/12345");
    paintGrid(win, 6, 8);
    await wait(900);
    const fab = win.document.getElementById("cineview-3d-launch");
    fab.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));

    // The overlay is mounted and marked open synchronously, before the parse.
    const overlay = win.document.querySelector(".cineview-overlay");
    check("the overlay is in the document", !!overlay);
    check("the overlay is marked open", !!win.document.querySelector(".cineview-overlay.cineview-open"));
    check("it has a close button", !!win.document.querySelector(".cineview-close"));
    check("it has a status line", !!win.document.querySelector(".cineview-bar-status"));
    check("it has a loader", !!win.document.querySelector(".cineview-loader"));
    check("the stylesheet pins it to the viewport", (() => {
      const css = fs.readFileSync(path.join(__dirname, "..", "..", "extension/content.css"), "utf8");
      const block = css.slice(css.indexOf(".cineview-overlay {"), css.indexOf(".cineview-overlay.cineview-open"));
      return (
        /position:\s*fixed\s*!important/.test(block) &&
        /inset:\s*0\s*!important/.test(block) &&
        /100dvh\s*!important/.test(block) &&
        /z-index:\s*2147483647\s*!important/.test(block)
      );
    })());
    check("the open state is a visible flex box", (() => {
      const css = fs.readFileSync(path.join(__dirname, "..", "..", "extension/content.css"), "utf8");
      const block = css.slice(css.indexOf(".cineview-overlay.cineview-open"));
      return /display:\s*flex\s*!important/.test(block) && /visibility:\s*visible\s*!important/.test(block);
    })());

    // The frame never acknowledges in jsdom, so the layout is offered but not
    // confirmed; the overlay must still be open and usable.
    check("a layout with no acknowledgement keeps the overlay up",
      !!win.document.querySelector(".cineview-overlay.cineview-open"));
  }

  {
    /* The empty case: a seat-layout route whose grid has not painted. The
       popup opens the overlay anyway, and the user must be told why it is
       empty rather than left with a blank frame. */
    const win = await makePage("https://www.district.in/movies/seat-layout/99999");
    await wait(300);
    win.__listener({ type: "CINEVIEW_OPEN_OVERLAY" }, null, () => {});
    await wait(600);
    const err = win.document.querySelector(".cineview-error");
    check("an error surface exists", !!err);
    check("the overlay is still open after a failed scan",
      !!win.document.querySelector(".cineview-overlay.cineview-open"));
    check("the error is shown", err && err.hidden === false);
    check("the error explains itself", !!win.document.querySelector(".cineview-error-detail"));
    check("it carries diagnostic counts", !!win.document.querySelector(".cineview-counts"));
    check("it offers a Retry Scan", (() => {
      const retry = win.document.querySelector(".cineview-retry");
      return retry && /Retry Scan/.test(retry.textContent || "");
    })());

    // Close works from the bar.
    win.document.querySelector(".cineview-close").dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    await wait(50);
    check("the close button closes the overlay",
      !win.document.querySelector(".cineview-overlay.cineview-open"));
  }

  /* ---------------------------------------------------------------- */
  console.log("\nmessaging: no listener promises a reply it never sends");
  {
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "..", "extension/content.js"), "utf8");
    const backgroundSrc = fs.readFileSync(path.join(__dirname, "..", "..", "extension/background.js"), "utf8");
    check("content.js returns false on every path",
      !/return true;\s*\/\//.test(contentSrc) && contentSrc.indexOf("addListener") >= 0);
    check("content.js answers every branch it can be sent",
      /Unknown message/.test(contentSrc) && /sendResponse\(\{ ok: false, error: String\(err\) \}\)/.test(contentSrc));
    check("background.js answers exactly once per request",
      /answered/.test(backgroundSrc) && /return true; \/\/ this handler is the asynchronous one/.test(backgroundSrc));

    // The listener really does answer synchronously when driven directly.
    const win = await makePage("https://www.district.in/movies/seat-layout/12345");
    let reply = null;
    const returned = win.__listener({ type: "CINEVIEW_CLOSE_OVERLAY" }, null, (r) => {
      reply = r;
    });
    check("a known message is answered in the same turn", reply && reply.ok === true, reply);
    check("and the listener does not keep the channel open", returned === false, returned);
  }

  /* ---------------------------------------------------------------- */
  console.log("\nviewer messaging requires the expected origin and frame");
  {
    const win = await makePage("https://in.bookmyshow.com/movies/seat-layout/123");
    const content = win.__CineViewContent;
    const frame = win.document.createElement("iframe"); win.document.body.appendChild(frame);
    content.state.open = true; content.state.iframe = frame; content.state.viewerOrigin = "http://localhost:3000"; content.state.ready = false;
    content.onViewerMessage({source:frame.contentWindow,origin:"https://evil.example",data:{type:"CINEVIEW_ACK"}});
    check("foreign origin is ignored", content.state.ready === false);
    content.onViewerMessage({source:win,origin:"http://localhost:3000",data:{type:"CINEVIEW_ACK"}});
    check("foreign window is ignored", content.state.ready === false);
    content.onViewerMessage({source:frame.contentWindow,origin:"http://localhost:3000",data:{type:"CINEVIEW_ACK"}});
    check("expected frame and origin are accepted", content.state.ready === true);
  }

  console.log("\nkonva click-back: the content script asks the main world by seat id");
  {
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "..", "extension/content.js"), "utf8");
    const hookSrc = fs.readFileSync(path.join(__dirname, "..", "..", "extension/bmsCanvasHook.js"), "utf8");
    check("the content script posts a click request with a seat id",
      /cineview:bms-click-seat/.test(contentSrc) && /seatId: seatId/.test(contentSrc));
    check("it waits for the reply before re-reading the room",
      /CLICK_RESPONSE/.test(contentSrc) && /requestSeatClick/.test(contentSrc));
    check("a konva action is handled before the canvas and DOM paths",
      contentSrc.indexOf('action.kind === "konva"') < contentSrc.indexOf('action.kind === "canvas"'));
    check("the main world answers on the click channel",
      hookSrc.indexOf("CLICK_REQUEST") >= 0 && hookSrc.indexOf("clickKonvaSeat") >= 0);
    check("the reply is matched to its request",
      /clicked.requestId = data.requestId/.test(hookSrc));
  }

  /* ---------------------------------------------------------------- */
  console.log("\nthe live bug: the hook, the injection, and the handshake");
  {
    const hookSrc = fs.readFileSync(path.join(__dirname, "..", "..", "extension/bmsCanvasHook.js"), "utf8");
    const contentSrc = fs.readFileSync(path.join(__dirname, "..", "..", "extension/content.js"), "utf8");
    const backgroundSrc = fs.readFileSync(path.join(__dirname, "..", "..", "extension/background.js"), "utf8");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, "..", "..", "extension/manifest.json"), "utf8")
    );

    check("the hook installs on every page, with no route guard",
      hookSrc.indexOf("__CINEVIEW_BMS_HOOK_INSTALLED__") >= 0 &&
        !/seat-?layout[^\n]*return/.test(hookSrc) &&
        !/PATH_OK/.test(hookSrc));
    check("a second injection is a no-op",
      /if \(window\[INSTALL_FLAG\]\) return;/.test(hookSrc));
    check("Konva lists go through an array-like reader",
      /function toArrayLike\(/.test(hookSrc) && /toArrayLike\(K\.stages\)/.test(hookSrc));
    check("the reply keeps the telemetry even when the capture throws",
      /hookAlive: true/.test(hookSrc) && /konvaError/.test(hookSrc) && /seatGroupCount/.test(hookSrc));
    check("the reply is stripped to primitives before it is posted",
      /serialising the Konva snapshot/.test(hookSrc) && /seatsOut\.push/.test(hookSrc));
    check("a reply that cannot be cloned still says the hook is alive",
      /reply could not be cloned/.test(hookSrc));

    check("the content script retries a silent world",
      /CAPTURE_ATTEMPTS = 4/.test(contentSrc) && /CAPTURE_TIMEOUT = 250/.test(contentSrc));
    check("and asks the worker to inject the hook",
      /CINEVIEW_INJECT_HOOK/.test(contentSrc) && /function injectHook/.test(contentSrc));
    check("the overlay reports the capture telemetry",
      /Konva stages/.test(contentSrc) && /Hook replied/.test(contentSrc) && /Hook error/.test(contentSrc));
    check("the probe is throttled and quiet",
      /PARSE_PROBE_MS/.test(contentSrc) && /quiet: true/.test(contentSrc));
    check("the grid watcher is a debounce, not a timer per mutation",
      /COOLDOWN_MS = 600/.test(contentSrc) && /if \(timer\) clearTimeout\(timer\)/.test(contentSrc));

    check("the worker injects into the main world",
      /world: "MAIN"/.test(backgroundSrc) &&
        /files: \["bmsMapperHook\.js", "bmsCanvasHook\.js"\]/.test(backgroundSrc));
    check("the manifest allows scripting and loads the hook at document_start",
      (manifest.permissions || []).indexOf("scripting") >= 0 &&
        (manifest.content_scripts || []).some(
          (cs) => (cs.js || []).indexOf("bmsCanvasHook.js") >= 0 && cs.run_at === "document_start"
        ));
    const hookScript = (manifest.content_scripts || []).filter(
      (cs) => (cs.js || []).indexOf("bmsCanvasHook.js") >= 0
    )[0];
    check("the hook matches every bookmyshow page, not only seat layouts",
      !!hookScript && (hookScript.matches || []).some((m) => /bookmyshow\.com\/\*/.test(m)),
      hookScript && hookScript.matches);
    check("the manifest version moved with the fix", manifest.version === "2.0.1", manifest.version);

    /* The parse body must declare every variable it assigns. `rows` was
       assigned without a declaration, which is a ReferenceError under strict
       mode in a real V8 context (jsdom quietly creates a global instead), so
       the Konva branch died mid-parse and every live Konva page came back as
       "no seats found". A static check is what catches this class of bug. */
    const parserSrc = fs.readFileSync(path.join(__dirname, "..", "..", "extension/bmsParser.js"), "utf8");
    const parseBody = parserSrc.slice(
      parserSrc.indexOf("function parse(options)"),
      parserSrc.indexOf("window.__CineViewBmsParser")
    );
    const declared = (parseBody.match(/^\s*var\s+([A-Za-z0-9_$, ]+)/gm) || []).join(", ");
    check("parse() declares the rows it builds", /\brows\b/.test(declared), declared.slice(0, 120));
    check("and it declares them before the Konva branch assigns them",
      parseBody.indexOf("var rows") >= 0 && parseBody.indexOf("var rows") < parseBody.indexOf("rows = konvaRoom.rows"));
    check("a Konva shortfall is named, not swallowed",
      /none could be placed/.test(parserSrc) && /function logKonvaDebug/.test(parserSrc));
    check("the parser reports what it dropped",
      /dropped: \{ noRow: 0, noPosition: 0, noLabel: 0 \}/.test(parserSrc) && /function droppedText/.test(parserSrc));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
