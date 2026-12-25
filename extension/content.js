/**
 * ---------------------------------------------------------------------------
 * CineView 3D: content script
 * ---------------------------------------------------------------------------
 * Injects one compact "View in 3D" button on a live seat-layout page, opens the
 * `/embed` viewer in an overlay when (and only when) the user presses it, and
 * applies the user's 3D selection back onto the page's real seat buttons.
 *
 * Rules this file exists to enforce:
 *   • No uninvited popups. Nothing opens on load, on navigation or on a timer.
 *     The overlay is opened by a button press or a popup request, nothing else.
 *   • No injection off the seat-layout route. The home page, a movie page and a
 *     theatre page get exactly zero added DOM.
 *   • Route changes unmount the button and close the overlay, because a single
 *     page app keeps the same document while the user moves between movies.
 *   • The overlay is a chrome extension surface: it never inherits the page's
 *     styles, and its own CSS is scoped under `.cineview-*`.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  var DEFAULT_VIEWER = "http://localhost:3000/embed";

  /** Route rules live in routes.js so the popup cannot disagree with us. */
  var ROUTES = window.CineViewRoutes || null;

  function urlAllowed(url) {
    if (ROUTES) return ROUTES.urlAllowed(url || location);
    // Fail closed: without the rule set, touch nothing.
    return false;
  }

  function routeReason() {
    return ROUTES ? ROUTES.reasonFor(location) : "unsupported-host";
  }

  /** Which parser to run: "bookmyshow", "district", or "" when refused. */
  function currentSite() {
    return ROUTES ? ROUTES.siteOf(location) : "unknown";
  }

  /* ------------------------------------------------------------------ */
  /* BookMyShow canvas capture bridge                                    */
  /* ------------------------------------------------------------------ */

  /**
   * The seat grid on BookMyShow exists only as draw calls in the page's own
   * JavaScript world. `bmsCanvasHook.js` records them and answers a message;
   * this is the isolated-world side of that conversation.
   *
   * Only ever asked when the user has already pressed a button, so nothing here
   * runs while the page is merely open.
   */
  var CAPTURE_REQUEST = "CINEVIEW_SCAN_KONVA";
  var CAPTURE_RESPONSE = "cineview:bms-capture-response";
  /** One attempt: long enough for a busy main thread, short enough to retry. */
  var CAPTURE_TIMEOUT = 250;
  /** Attempts per scan. Four of them is one second of a page that is asleep. */
  var CAPTURE_ATTEMPTS = 4;
  /** Click one seat on the page's own Konva seat handler, by seat id. */
  var CLICK_REQUEST = "CINEVIEW_CLICK_KONVA_SEAT";
  var CLICK_RESPONSE = "cineview:bms-click-seat-response";
  var CLICK_TIMEOUT = 700;

  /**
   * One request to the main world, with its own short deadline.
   *
   * Short on purpose: the caller retries, so a lost message costs a quarter of
   * a second rather than a whole scan, and the retry is also what covers a
   * handler that was still being installed when the first message arrived.
   */
  function requestCaptureOnce(cb) {
    var settled = false;
    var timer = null;
    var requestId = "cap-" + Date.now() + "-" + Math.floor(Math.random() * 1e6);

    function finish(result) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      cb(result);
    }

    function onMessage(event) {
      var data = event && event.data;
      if ((event.source && event.source !== window) || !data || data.type !== CAPTURE_RESPONSE) return;
      if (data.requestId !== requestId) return;
      finish(data);
    }

    window.addEventListener("message", onMessage);
    try {
      window.postMessage({ type: CAPTURE_REQUEST, requestId: requestId }, "*");
    } catch (e) {
      finish(null);
      return;
    }
    timer = setTimeout(function () {
      finish(null);
    }, CAPTURE_TIMEOUT);
  }

  /** Ask the service worker to inject the main-world hook into this tab. */
  function injectHook(cb) {
    var done = false;
    function finish(result) {
      if (done) return;
      done = true;
      cb(result);
    }
    try {
      chrome.runtime.sendMessage({ type: "CINEVIEW_INJECT_HOOK" }, function (res) {
        // Reading lastError is what keeps a missing worker quiet.
        void chrome.runtime.lastError;
        finish(res || { ok: false });
      });
      setTimeout(function () {
        finish({ ok: false, reason: "inject timeout" });
      }, 800);
    } catch (e) {
      finish({ ok: false, reason: String(e) });
    }
  }

  /**
   * The capture, with the retry and injection the live site needs.
   *
   * The failure this replaces: a tab opened before the extension (re)loaded has
   * no hook in its main world, so every request went unanswered. The content
   * script treated silence as "no capture", parsed the DOM, found nothing, and
   * was asked again by the overlay's own wake-ups, which is how one click
   * produced forty empty scans in under a second. Now silence is retried, then
   * the hook is injected into the live page (Konva keeps every `seatObj` in
   * memory, so nothing has to be reloaded), and only then is a scan reported
   * as empty, with the reason attached.
   */
  function requestCanvasCapture(cb) {
    if (currentSite() !== "bookmyshow") return cb(null);

    var attempts = 0;
    var injected = false;

    function attempt() {
      attempts += 1;
      requestCaptureOnce(function (result) {
        if (result) {
          result.attempts = attempts;
          cb(result);
          return;
        }
        if (!injected && attempts >= 2) {
          // Two silences in a row means nobody is listening, not a busy page.
          injected = true;
          injectHook(function (res) {
            if (res && res.ok) {
              attempt();
              return;
            }
            cb({
              hookAlive: false,
              captured: false,
              attempts: attempts,
              injectError: (res && (res.error || res.reason)) || "injection failed",
            });
          });
          return;
        }
        if (attempts >= CAPTURE_ATTEMPTS) {
          // Every attempt was answered with silence: nobody is in the main
          // world, and the overlay says so rather than showing an empty room.
          cb({
            hookAlive: false,
            captured: false,
            attempts: attempts,
            error: "no reply from the page hook after " + attempts + " attempts",
          });
          return;
        }
        attempt();
      });
    }

    attempt();
  }

  /**
   * Ask the main world to click one seat by id.
   *
   * BookMyShow keeps every seat as a Konva group carrying its own `seatObj`, so
   * the page's real handler can be invoked exactly, without a coordinate that a
   * zoom or a pan could send to the wrong chair. The reply says whether the
   * group was found; the status is then re-read and the layout is resent, so
   * both surfaces end up on what the page actually did.
   */
  function requestSeatClick(seatId, cb, selected) {
    if (currentSite() !== "bookmyshow" || !seatId) return cb(null);
    var settled = false;
    var timer = null;
    var requestId = "seat-" + Date.now() + "-" + Math.floor(Math.random() * 1e6);

    function finish(result) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      cb(result);
    }

    function onMessage(event) {
      var data = event && event.data;
      if ((event.source && event.source !== window) || !data || data.type !== CLICK_RESPONSE) return;
      if (data.requestId !== requestId) return;
      finish(data);
    }

    window.addEventListener("message", onMessage);
    try {
      window.postMessage({ type: CLICK_REQUEST, requestId: requestId, seatId: seatId, selected: selected }, "*");
    } catch (e) {
      finish(null);
      return;
    }
    timer = setTimeout(function () {
      finish(null);
    }, CLICK_TIMEOUT);
  }

  var BUTTON_ID = "cineview-3d-launch";

  function toArray(list) {
    return Array.prototype.slice.call(list || []);
  }

  var state = {
    viewerUrl: DEFAULT_VIEWER,
    viewerNeedsReload: false,
    viewerOrigin: null,
    frameUrl: null,
    iframe: null,
    host: null,
    ready: false,
    pending: null,
    /** The last parse result for this route, invalidated on any DOM change. */
    parsed: null,
    /** Canvas seat id to click action, from the BookMyShow parser. */
    seatActions: null,
    liveSeats: null,
    parsing: false,
    lastPath: "",
    /** Set while the user has explicitly asked for the overlay. */
    open: false,
    observer: null,
    routeTimer: null,
    /** Overlay chrome, kept so a status or an error can be shown in place. */
    loader: null,
    loaderText: null,
    errorEl: null,
    statusEl: null,
    /** What the last main-world capture reported, for the overlay's diagnostics. */
    lastCapture: null,
    /** True while a scan is in flight, so two triggers cannot run at once. */
    scanning: false,
    /** Handshake bookkeeping. */
    frameLoaded: false,
    loadTimer: null,
    ackTimer: null,
    scanCount: 0,
  };

  /* ------------------------------------------------------------------ */
  /* Settings                                                            */
  /* ------------------------------------------------------------------ */

  function loadSettings() {
    try {
      chrome.storage.sync.get({ viewerUrl: DEFAULT_VIEWER }, function (v) {
        if (v && v.viewerUrl) state.viewerUrl = String(v.viewerUrl);
        sync();
      });
    } catch (e) {
      sync();
    }
  }

  // A saved viewer preference takes effect the next time the overlay opens.
  // Do not tear down an active interaction while the popup is being edited.
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area === "sync" && changes.viewerUrl) {
        state.viewerUrl = String(changes.viewerUrl.newValue || DEFAULT_VIEWER);
        state.viewerNeedsReload = true;
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Route awareness                                                     */
  /* ------------------------------------------------------------------ */

  function onSeatRoute() {
    return urlAllowed(location);
  }

  function currentPath() {
    return location.pathname + location.search;
  }

  /**
   * Single page apps swap the document contents without a navigation event, so
   * `pushState` / `replaceState` / `popstate` are all watched, and a light timer
   * catches the routers that replace the history object wholesale.
   */
  function installRouteWatcher() {
    function wrap(name) {
      var original = history[name];
      if (typeof original !== "function") return;
      history[name] = function () {
        var out = original.apply(this, arguments);
        queueRouteCheck();
        return out;
      };
    }
    wrap("pushState");
    wrap("replaceState");
    window.addEventListener("popstate", queueRouteCheck);
    window.addEventListener("hashchange", queueRouteCheck);
    // A router that swaps `history` wholesale defeats the wrapper above.
    state.routeTimer = setInterval(function () {
      if (currentPath() !== state.lastPath) queueRouteCheck();
    }, 700);
  }

  var routeQueued = false;
  function queueRouteCheck() {
    if (routeQueued) return;
    routeQueued = true;
    setTimeout(function () {
      routeQueued = false;
      checkRoute();
    }, 60);
  }

  /** Called on every route change: tear everything down, then re-evaluate. */
  function checkRoute() {
    var path = currentPath();
    if (path === state.lastPath) return;
    state.lastPath = path;
    state.parsed = null;
    closeOverlay();
    unmountButton();
    sync();
  }

  /* ------------------------------------------------------------------ */
  /* The button                                                          */
  /* ------------------------------------------------------------------ */

  function mountButton() {
    if (!document.body) return null;
    var existing = document.getElementById(BUTTON_ID);
    if (existing) return existing;

    var btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.className = "cineview-fab";
    btn.setAttribute("aria-label", "Open this seat map in 3D");
    btn.innerHTML =
      '<span class="cineview-fab-icon" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" ' +
      'stroke="currentColor" stroke-width="1.6" stroke-linejoin="miter">' +
      '<path d="M12 3 3.5 7.6v8.8L12 21l8.5-4.6V7.6L12 3Z"/>' +
      '<path d="M3.5 7.6 12 12.2l8.5-4.6M12 12.2V21"/>' +
      "</svg></span>" +
      '<span class="cineview-fab-text">View Screen in 3D</span>';

    btn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      openOverlay();
    });

    var header = document.querySelector('[data-testid="seat-layout-header"], .seat-layout-header, .seat-map-header');
    if (header) { btn.classList.add("cineview-inline"); header.appendChild(btn); }
    else document.body.appendChild(btn);
    return btn;
  }

  function unmountButton() {
    var btn = document.getElementById(BUTTON_ID);
    if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
  }

  /** Mount, unmount or hide the button so it always matches the route. */
  function sync() {
    if (!onSeatRoute()) {
      unmountButton();
      return;
    }
    var btn = mountButton();
    if (!btn) return;
    var found = parseNow();
    // On BookMyShow the grid may be canvas-only, which a synchronous parse
    // cannot see. The button is shown on the route regardless, and the parse
    // happens when the user presses it.
    var waiting = currentSite() === "bookmyshow" ? false : !found;
    btn.classList.toggle("cineview-fab-hidden", waiting);
    btn.title = found
      ? "Open this exact seat map in 3D"
      : "Waiting for the seat grid to render";
    // Readout for the console and for the tests: theatre, screen, rows, seats.
    if (found && found.summary) {
      var p = found.payload;
      state.readout =
        (p.theatreName || "this theatre") +
        " · " +
        (p.screenLabel || p.screenName || "screen") +
        " · " +
        found.summary.rows +
        " rows · " +
        found.summary.seats +
        " seats";
      btn.setAttribute("data-cineview-readout", state.readout);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Parsing                                                             */
  /* ------------------------------------------------------------------ */

  /**
   * The synchronous half: enough to mount the button and show a readout.
   *
   * It is cached, and it is quiet. BookMyShow churns its DOM continuously, so a
   * probe that re-parsed and logged on every mutation produced forty identical
   * `scan canvases=0` lines in under a second, which reads exactly like a
   * broken loop. The probe only decides whether the button has something to
   * say; the real, logged parse is the one the click runs.
   */
  var PARSE_PROBE_MS = 400;

  function parseNow() {
    if (state.parsed) return state.parsed;
    if (state.parsing) return null;
    var now = Date.now();
    if (state.lastProbeAt && now - state.lastProbeAt < PARSE_PROBE_MS) return null;
    state.lastProbeAt = now;
    state.parsing = true;
    try {
      if (currentSite() === "bookmyshow") {
        // Canvas seats are not in the DOM, so a capture-less parse can only
        // report the DOM path. The button still mounts: the real parse happens
        // on the click, once the capture has been asked for.
        state.parsed = window.__CineViewBmsParser
          ? window.__CineViewBmsParser.parse({ captured: null, quiet: true })
          : null;
        if (state.parsed && !state.parsed.payload) state.parsed = null;
      } else if (window.__CineViewSeatParser) {
        state.parsed = window.__CineViewSeatParser.parse(document);
      }
    } catch (e) {
      state.parsed = null;
    }
    state.parsing = false;
    return state.parsed;
  }

  /**
   * The asynchronous parse used when the overlay opens: DOM first, then the
   * canvas capture, then whichever of the two actually found seats.
   */
  function parseFull(done) {
    var site = currentSite();
    if (site !== "bookmyshow" || !window.__CineViewBmsParser) {
      done(parseNow());
      return;
    }
    requestCanvasCapture(function (captured) {
      /* The capture carries telemetry even when it carries no seats, and the
         telemetry is what makes an empty scan explainable instead of a mystery:
         a hook that never answered, a page with no Konva, and a stage with no
         seat records are three different problems with three different fixes. */
      state.lastCapture = {
        hookAlive: !!(captured && captured.hookAlive),
        captured: !!(captured && captured.captured),
        hasKonva: !!(captured && captured.hasKonva),
        stageCount: (captured && captured.stageCount) || 0,
        seatGroupCount: (captured && captured.seatGroupCount) || 0,
        konvaError: (captured && captured.konvaError) || "",
        mapperCanvases: (captured && captured.mapperCanvases) || 0,
        mapperError: (captured && captured.mapperError) || "",
        injectError: (captured && captured.injectError) || "",
        attempts: (captured && captured.attempts) || 0,
      };
      var result = null;
      var parseError = "";
      try {
        result = window.__CineViewBmsParser.parse({ captured: captured });
      } catch (e) {
        // A parser that throws is not an empty page, and saying so is the
        // difference between "this map has no seats" and a bug to go and fix.
        parseError = String((e && e.message) || e);
        try {
          console.error("[CineView 3D BMS] the parser threw", e);
        } catch (e2) {
          /* no console */
        }
        result = null;
      }
      if (result && result.payload) {
        done(result);
        return;
      }
      // Nothing to build, but the reason still has to reach the overlay.
      var fallbackReason;
      if (parseError) fallbackReason = "the parser failed: " + parseError;
      else if (captured && captured.hookAlive === false) fallbackReason = "the page hook did not answer";
      else fallbackReason = "no seats found";
      done(
        result || {
          payload: null,
          reason: fallbackReason,
          diagnostics: parseError ? { parseError: parseError } : {},
        }
      );
      if (parseError) state.lastParseError = parseError;
    });
  }

  /**
   * A seat grid renders after the route change, so watch the DOM but only act
   * on a route we are allowed to touch. Mutation callbacks are coalesced: a
   * grid that mounts 200 buttons in one frame produces one re-evaluation.
   */
  function watchGrid() {
    if (!document.body || state.observer) return;
    /* A trailing debounce, one timer, and a floor between re-evaluations. The
       old version scheduled a timer per mutation because its guard only fired
       when a parse had already succeeded, which on a canvas-only page is never:
       a grid that mounts two hundred nodes in one frame produced two hundred
       timers and two hundred parses. */
    var timer = null;
    var lastRun = 0;
    var COOLDOWN_MS = 600;
    state.observer = new MutationObserver(function (records) {
      if (!onSeatRoute()) return;
      if (!records.some(function (record) { return !(state.host && state.host.contains(record.target)) && !(record.target.id === BUTTON_ID); })) return;
      if (timer) clearTimeout(timer);
      var wait = Math.max(300, COOLDOWN_MS - (Date.now() - lastRun));
      timer = setTimeout(function () {
        timer = null;
        lastRun = Date.now();
        // Invalidate and re-evaluate; never open anything.
        state.parsed = null;
        sync();
        if (state.open && state.ready) runScan(true);
      }, wait);
    });
    state.observer.observe(document.body, { childList: true, subtree: true, attributes:true, attributeFilter:["class","aria-pressed","aria-selected","aria-disabled","disabled","data-status"] });
    // Konva repaints without DOM mutations. Re-read after a host canvas gesture
    // so selections made on the booking page can flow back to the viewer.
    var canvasTimer = null;
    function canvasChanged(event) {
      if (!state.open || !state.ready || !onSeatRoute() || currentSite() !== "bookmyshow") return;
      var target = event.target;
      if (!target || String(target.tagName).toLowerCase() !== "canvas" || (state.host && state.host.contains(target))) return;
      if (canvasTimer) clearTimeout(canvasTimer);
      canvasTimer = setTimeout(function () { canvasTimer = null; if (state.open && state.ready && onSeatRoute()) runScan(true); }, 250);
    }
    document.addEventListener("click", canvasChanged, true);
    document.addEventListener("touchend", canvasChanged, true);
  }

  /* ------------------------------------------------------------------ */
  /* Overlay                                                             */
  /* ------------------------------------------------------------------ */

  /**
   * Open the viewer. This is the ONLY entry point, and both callers are user
   * actions: the button click and the popup's "Open 3D View".
   *
   * The rule here is that a click always produces something visible. The
   * overlay mounts and paints before a single seat is parsed, so a slow canvas
   * capture, a parse that finds nothing, or a viewer that never answers all end
   * in a readable message inside the overlay rather than in silence.
   */
  function openOverlay(forceFresh) {
    if (forceFresh) state.parsed = null;
    beginOverlay();
    runScan(false);
    return true;
  }

  /** Mount, show, and start the connection watchdog. */
  function beginOverlay() {
    if (!state.host || !state.host.isConnected || state.viewerNeedsReload) {
      destroyOverlay();
      state.viewerNeedsReload = false;
      buildOverlay();
    }
    state.host.classList.add("cineview-open");
    state.open = true;
    document.documentElement.classList.add("cineview-locked");
    // A visible loading state, immediately.
    setStatus("loading", "Reading the seat map");
    showError(null);
    armViewerWatchdog();
  }

  /**
   * The whole scan, in the order the user experiences it: parse, report, then
   * hand the layout to the viewer.
   */
  function runScan(isRescan) {
    /* One scan at a time. The overlay, the Retry button, the mutation watcher
       and the viewer's own re-scan can all ask for a fresh parse within the
       same second, and running them concurrently is how one click turns into a
       burst of identical empty scans in the console. A request that arrives
       during a scan is remembered and honoured once, after it finishes. */
    if (state.scanning) {
      state.scanQueued = true;
      return;
    }
    state.scanning = true;
    state.scanQueued = false;
    setScanning(true);
    var started = Date.now();
    parseFull(function (result) {
      state.scanning = false;
      state.scanCount += 1;
      var elapsed = Date.now() - started;
      setScanning(false);

      if (!result || !result.payload) {
        /* A queued scan is dropped here on purpose: the next one would find the
           same empty page and the overlay would only flicker. The user has a
           Retry button, and a real change in the page re-triggers a scan. */
        state.scanQueued = false;
        var d = (result && result.diagnostics) || {};
        var cap = state.lastCapture || {};
        var counts = [
          ["Hook replied", cap.hookAlive ? "yes" : "no"],
          ["Konva stages", String(cap.stageCount || 0)],
          ["Konva seats", String(cap.seatGroupCount || 0)],
          ["Konva rows", String(d.konvaRoom && d.konvaRoom.used ? d.konvaRoom.used + " seats used" : "0")],
          ["Konva drop", (d.konvaRoom && d.konvaRoom.dropReason) || "none"],
          ["Mapper canvases", String(cap.mapperCanvases || 0)],
          [
            "Mapper seats",
            d.mapperRoom
              ? d.mapperRoom.used + " of " + d.mapperRoom.extracted + " (" + (d.mapperRoom.dropReason || "none") + ")"
              : "0",
          ],
          ["Hook error", cap.konvaError || cap.mapperError || cap.injectError || "none"],
          ["Seats in the page", String(d.domSeats || 0)],
          ["Boxes captured", String(d.rawBoxes || 0)],
          ["Numbers captured", String(d.rawTexts || 0)],
          ["Rows found", String(d.rows || 0)],
          ["Scan time", elapsed + " ms"],
        ];
        if (d.parseError) counts.push(["Parser error", d.parseError]);
        /* The message must match the telemetry. If the hook saw seat groups,
           "this map had no seat records" is a lie that hides a reader bug, so
           that case says exactly what happened instead. */
        var detail;
        if (cap.seatGroupCount > 0) {
          detail =
            "CineView read " +
            cap.seatGroupCount +
            " seat records from the page but could not build a room from them. " +
            (d.konvaRoom && d.konvaRoom.dropReason && d.konvaRoom.dropReason !== "none"
              ? "Dropped seats: " + d.konvaRoom.dropReason + ". "
              : "") +
            (d.parseError ? "Parser error: " + d.parseError + ". " : "") +
            (result && result.reason ? "Reason: " + result.reason + "." : "");
        } else {
          detail =
            "CineView looked for the seat map and found nothing to read. " +
            (result && result.reason ? "Reason: " + result.reason + ". " : "") +
            (cap.hookAlive
              ? "The page hook answered but this map had no seat records in it."
              : "The page hook did not answer, so the map was read from the page itself.");
        }
        showError({
          title: "No seat grid found on this page",
          detail: detail,
          counts: counts,
        });
        return;
      }

      setStatus("loading", "Building the 3D auditorium");
      deliver(result, isRescan);
      if (state.scanQueued) {
        state.scanQueued = false;
        runScan(true);
      }
    });
  }

  /** Hand a parse to the viewer, now or as soon as the frame is ready. */
  function deliver(live, isRescan) {
    if (!live) return;
    state.parsed = live;
    state.liveSeats = live.payload ? live.payload.rows.flatMap(function(row){return row.seats;}) : [];
    state.seatActions = live.seatActions || state.seatActions;
    var summary = live.summary || {};
    setStatus(
      "loading",
      "Building the 3D auditorium: " + (summary.rows || 0) + " rows, " + (summary.seats || 0) + " seats"
    );
    // Regardless of handshake state, the retry loop below will land this; but if
    // the viewer is already talking, send at once to avoid a visible delay.
    if (state.ready) {
      sendWithCache(live, isRescan);
    } else {
      state.pending = live;
    }
  }

  /** Always send the current page snapshot; never persist theater geometry. */
  function sendWithCache(live, rescan) {
    if (!live || !live.payload) return;
    sendLayout({type:"CINEVIEW_LOAD_LAYOUT",payload:live.payload,summary:live.summary,
      layoutSource:"live",seatActions:live.seatActions || null,
      site:live.payload.site || currentSite(),rescan:!!rescan});
  }

  /* ------------------------------------------------------------------ */
  /* Overlay chrome                                                      */
  /* ------------------------------------------------------------------ */

  function buildOverlay() {
    var host = document.createElement("div");
    host.className = "cineview-overlay";
    host.setAttribute("role", "dialog");
    host.setAttribute("aria-modal", "true");
    host.setAttribute("aria-label", "CineView 3D seat map");

    var backdrop = document.createElement("div");
    backdrop.className = "cineview-backdrop";
    backdrop.addEventListener("click", function () {
      closeOverlay();
    });

    var panel = document.createElement("div");
    panel.className = "cineview-panel";

    /* The close control exists before anything else in the panel, so there is
       always a way out, even when the viewer never loads. */
    var bar = document.createElement("div");
    bar.className = "cineview-bar";

    var title = document.createElement("span");
    title.className = "cineview-bar-title";
    title.textContent = "CineView 3D";
    bar.appendChild(title);

    var status = document.createElement("span");
    status.className = "cineview-bar-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    bar.appendChild(status);

    var close = document.createElement("button");
    close.type = "button";
    close.className = "cineview-close";
    close.setAttribute("aria-label", "Close the 3D view");
    close.title = "Close";
    close.innerHTML =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" ' +
      'stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true">' +
      '<path d="M6 6l12 12M18 6L6 18"/></svg>';
    close.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      closeOverlay();
    });
    bar.appendChild(close);
    panel.appendChild(bar);

    var iframe = document.createElement("iframe");
    iframe.className = "cineview-iframe";
    iframe.title = "CineView 3D seat map";
    iframe.allow = "autoplay; fullscreen; encrypted-media";
    panel.appendChild(iframe);

    var loader = document.createElement("div");
    loader.className = "cineview-loader";
    var spinner = document.createElement("span");
    spinner.className = "cineview-spinner";
    spinner.setAttribute("aria-hidden", "true");
    var loaderText = document.createElement("span");
    loaderText.className = "cineview-loader-text";
    loaderText.textContent = "Opening the 3D auditorium";
    loader.appendChild(spinner);
    loader.appendChild(loaderText);
    panel.appendChild(loader);

    /* The error surface lives inside the overlay and replaces the loader when
       something goes wrong. It is never a silent failure and never a silent
       close. */
    var error = document.createElement("div");
    error.className = "cineview-error";
    error.setAttribute("role", "alert");
    error.hidden = true;
    panel.appendChild(error);

    host.appendChild(backdrop);
    host.appendChild(panel);
    document.body.appendChild(host);

    state.host = host;
    state.iframe = iframe;
    state.loader = loader;
    state.loaderText = loaderText;
    state.errorEl = error;
    state.statusEl = status;

    iframe.addEventListener("load", function () {
      // The frame exists and has navigated. Whether /embed is reachable is a
      // separate question, answered by the watchdog and by CINEVIEW_ACK.
      state.frameLoaded = true;
      onFrameLoaded();
    });

    window.addEventListener("message", onViewerMessage);
    document.addEventListener("keydown", onOverlayKeydown);

    // Start loading the viewer only now that the chrome is in the document, so
    // a slow navigation never holds up the visible overlay.
    try {
      var frameUrl = new URL(state.viewerUrl);
      var loopback = ["localhost", "127.0.0.1", "[::1]"].indexOf(frameUrl.hostname) !== -1;
      if (frameUrl.username || frameUrl.password || (frameUrl.protocol !== "https:" && !(frameUrl.protocol === "http:" && loopback))) throw new Error("Viewer must use HTTPS or loopback HTTP");
      frameUrl.searchParams.set("parentOrigin", location.origin);
      state.viewerOrigin = frameUrl.origin;
      state.frameUrl = frameUrl.href;
      iframe.src = state.frameUrl;
    } catch (e) {
      showError({title:"Invalid viewer URL",detail:"Use HTTPS, or HTTP on localhost."});
    }
  }

  function setStatus(kind, text) {
    if (state.statusEl) state.statusEl.textContent = text || "";
    if (state.loaderText) state.loaderText.textContent = text || "";
    if (state.loader) {
      state.loader.classList.toggle("cineview-loader-hidden", kind === "done");
    }
  }

  function setScanning(scanning) {
    var retry = state.errorEl && state.errorEl.querySelector(".cineview-retry");
    if (retry) {
      retry.disabled = scanning;
      retry.textContent = scanning ? "Scanning" : "Retry Scan";
    }
  }

  /** Show, or clear, the inline error with its counts and its Retry button. */
  function showError(info) {
    if (!state.errorEl) return;
    var el = state.errorEl;
    el.textContent = "";
    if (!info) {
      el.hidden = true;
      return;
    }
    var head = document.createElement("p");
    head.className = "cineview-error-title";
    head.textContent = info.title;
    el.appendChild(head);

    var detail = document.createElement("p");
    detail.className = "cineview-error-detail";
    detail.textContent = info.detail;
    el.appendChild(detail);

    if (info.counts && info.counts.length) {
      var dl = document.createElement("dl");
      dl.className = "cineview-counts";
      info.counts.forEach(function (pair) {
        var dt = document.createElement("dt");
        dt.textContent = pair[0];
        var dd = document.createElement("dd");
        dd.textContent = pair[1];
        dl.appendChild(dt);
        dl.appendChild(dd);
      });
      el.appendChild(dl);
    }

    var actions = document.createElement("div");
    actions.className = "cineview-error-actions";

    var retry = document.createElement("button");
    retry.type = "button";
    retry.className = "cineview-retry";
    retry.textContent = "Retry Scan";
    retry.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      showError(null);
      state.parsed = null;
      state.scanCount = 0;
      if (state.iframe && !state.frameLoaded) {
        // The viewer itself never came up: reload the frame before retrying.
        state.frameLoaded = false;
        state.ready = false;
        state.iframe.src = state.frameUrl;
      }
      beginOverlay();
      runScan(true);
    });
    actions.appendChild(retry);

    var dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "cineview-dismiss";
    dismiss.textContent = "Close";
    dismiss.addEventListener("click", function (ev) {
      ev.preventDefault();
      closeOverlay();
    });
    actions.appendChild(dismiss);

    el.appendChild(actions);
    el.hidden = false;
    if (state.loader) state.loader.classList.add("cineview-loader-hidden");
    if (state.statusEl) state.statusEl.textContent = "Something went wrong";
  }

  /* ------------------------------------------------------------------ */
  /* Viewer connection                                                   */
  /* ------------------------------------------------------------------ */

  var VIEWER_LOAD_TIMEOUT = 5000;
  var ACK_RETRY_MS = 300;
  var ACK_RETRY_FOR = 3000;

  function clearViewerTimers() {
    if (state.loadTimer) clearTimeout(state.loadTimer);
    state.loadTimer = null;
    if (state.ackTimer) clearInterval(state.ackTimer);
    state.ackTimer = null;
  }

  /** Give the frame five seconds to prove it reached the viewer. */
  function armViewerWatchdog() {
    clearViewerTimers();
    state.loadTimer = setTimeout(function () {
      if (!state.open || state.ready) return;
      showError({
        title: "The 3D viewer did not respond",
        detail:
          "This overlay embeds " + state.viewerUrl + " and it did not answer within five seconds. " +
          "Start the CineView app, check the viewer address in the extension popup, then retry.",
        counts: [
          ["Viewer address", state.viewerUrl],
          ["Frame loaded", state.frameLoaded ? "yes" : "no"],
          ["Handshake", state.ready ? "done" : "waiting"],
        ],
      });
    }, VIEWER_LOAD_TIMEOUT);
  }

  /**
   * The frame navigated. Keep asking it to acknowledge until it does.
   *
   * The race this closes: the viewer announces readiness as soon as it mounts,
   * which can be before this script has attached its message listener, and the
   * host's first post can land before the viewer's listener exists. So the host
   * re-sends the pending layout every 300ms for three seconds, and stops the
   * moment `CINEVIEW_ACK` arrives.
   */
  function onFrameLoaded() {
    clearViewerTimers();
    state.ready = false;
    var started = Date.now();
    var attempts = 0;

    function pump() {
      if (!state.open) {
        if (state.ackTimer) clearInterval(state.ackTimer);
        state.ackTimer = null;
        return;
      }
      attempts++;
      // A ping asks the viewer to re-announce; the layout itself follows the
      // instant it does, and is also sent here in case it already has.
      sendRaw({ type: "CINEVIEW_PING" });
      if (state.pending) sendWithCache(state.pending);
      if (Date.now() - started > ACK_RETRY_FOR) {
        if (state.ackTimer) clearInterval(state.ackTimer);
        state.ackTimer = null;
        if (!state.ready && state.open) {
          showError({
            title: "The 3D viewer is not answering",
            detail:
              "The frame loaded but never acknowledged the seat map. The app at " +
              state.viewerUrl +
              " may be down, or the extension may need the tab reloaded.",
            counts: [
              ["Viewer address", state.viewerUrl],
              ["Handshake attempts", String(attempts)],
              ["Seats parsed", String((state.parsed && state.parsed.summary && state.parsed.summary.seats) || 0)],
            ],
          });
        }
      }
    }

    pump();
    if (!state.ackTimer) state.ackTimer = setInterval(pump, ACK_RETRY_MS);
  }

  function onOverlayKeydown(e) {
    if (e.key === "Escape" && state.open) closeOverlay();
  }

  function closeOverlay() {
    if (state.host) state.host.classList.remove("cineview-open");
    state.open = false;
    document.documentElement.classList.remove("cineview-locked");
  }

  function destroyOverlay() {
    closeOverlay();
    window.removeEventListener("message", onViewerMessage);
    document.removeEventListener("keydown", onOverlayKeydown);
    clearViewerTimers();
    if (state.host && state.host.parentNode) {
      state.host.parentNode.removeChild(state.host);
    }
    state.host = null;
    state.iframe = null;
    state.loader = null;
    state.loaderText = null;
    state.errorEl = null;
    state.statusEl = null;
    state.ready = false;
    state.pending = null;
    state.frameLoaded = false;
  }

  function flashNoLayout() {
    var btn = document.getElementById(BUTTON_ID);
    if (!btn) return;
    btn.classList.add("cineview-shake");
    setTimeout(function () {
      btn.classList.remove("cineview-shake");
    }, 420);
  }

  /* ------------------------------------------------------------------ */
  /* Viewer <-> page messages                                            */
  /* ------------------------------------------------------------------ */

  /** Post any message to the viewer frame. */
  function sendRaw(bundle) {
    if (!state.iframe || !state.iframe.contentWindow || !state.viewerOrigin) return false;
    try {
      state.iframe.contentWindow.postMessage(bundle, state.viewerOrigin);
      return true;
    } catch (e) {
      return false;
    }
  }

  function sendLayout(bundle) {
    return sendRaw(bundle);
  }

  function onViewerMessage(event) {
    var data = event.data;
    if (!data || typeof data !== "object") return;
    // Only trust our own iframe.
    if (!state.open || !state.iframe || event.source !== state.iframe.contentWindow || event.origin !== state.viewerOrigin) return;

    if (data.type === "CINEVIEW_EMBED_READY") {
      state.ready = true;
      if (state.ackTimer) {
        clearInterval(state.ackTimer);
        state.ackTimer = null;
      }
      if (state.loadTimer) {
        clearTimeout(state.loadTimer);
        state.loadTimer = null;
      }
      if (state.pending) {
        sendWithCache(state.pending);
        state.pending = null;
      } else if (state.open && state.parsed) {
        // Re-announced after a reload inside the frame: resend the live map.
        sendWithCache(state.parsed);
      }
      return;
    }

    /* The viewer confirming it accepted a layout. This is what stops the retry
       loop, and what lets the loading state clear with confidence. */
    if (data.type === "CINEVIEW_ACK") {
      state.ready = true;
      if (state.ackTimer) {
        clearInterval(state.ackTimer);
        state.ackTimer = null;
      }
      if (state.loadTimer) {
        clearTimeout(state.loadTimer);
        state.loadTimer = null;
      }
      showError(null);
      setStatus("done", "");
      return;
    }

    if (data.type === "CINEVIEW_ERROR") {
      clearViewerTimers();
      showError({title:"Unable to display this map",detail:String(data.error || "The layout was rejected.")});
      return;
    }

    if (data.type === "CINEVIEW_TOGGLE_SEAT" || data.type === "CINEVIEW_TOGGLE_SEAT_APPLY") {
      var seat = state.liveSeats && state.liveSeats.find(function (s) { return s.id === data.seatId && s.domKey === data.domKey; });
      if (seat && seat.status !== "booked" && typeof data.selected === "boolean" && (seat.status === "selected") !== data.selected) applyToggle(data);
      return;
    }

    if (data.type === "CINEVIEW_APPLY") { closeOverlay(); return; }

    if (data.type === "CINEVIEW_RESCAN") {
      // The user asked for a fresh parse. Force a new one and re-send it as a
      // rescan, so the viewer keeps their selection and only refreshes status.
      state.parsed = null;
      runScan(true);
      return;
    }
  }

  /**
   * Mirror one seat toggle onto the real page.
   *
   * The page is the source of truth for what is selected, so the click is only
   * dispatched when the page disagrees with the intent. That makes a repeated
   * or echoed message harmless.
   */
  function applyToggle(msg) {
    var wantSelected = msg.selected === true;

    var action = state.seatActions && (state.seatActions[msg.seatId] || state.seatActions[msg.domKey]);

    /* A Konva seat is clicked through the page's own seat id. The click is
       driven exactly, then the room is re-read: whatever the page did is what
       gets sent back, so 3D and BookMyShow cannot drift apart. */
    if (action && action.kind === "konva") {
      var seatId = action.seatId || msg.domKey || msg.seatId;
      requestSeatClick(seatId, function (reply) {
        var clicked = !!(reply && reply.ok === true);
        // The hook prefers a direct Konva Group event. If even that was
        // unavailable and this action happens to carry a page point, click
        // the canvas there instead — then re-read either way, so a failed,
        // rate-limited or capped toggle still refreshes what the viewer
        // shows rather than leaving it stale.
        if (
          !clicked &&
          typeof action.x === "number" &&
          typeof action.y === "number"
        ) {
          clickCanvasAt(action.x, action.y, action.canvasIdx);
        }
        setTimeout(function () {
          parseFull(function (full) {
            if (!full) return;
            var merged = mergeStatuses(full);
            if (merged) sendLayout(merged);
          });
        }, 120);
      }, wantSelected);
      return;
    }

    // A canvas seat has no element: the action is a pointer gesture at the
    // seat's stored position on its own canvas — the mapper engine's route
    // back to the page's seat — followed by a fresh read of the room.
    if (action && action.kind === "canvas") {
      clickCanvasAt(action.x, action.y, action.canvasIdx);
      // The page repaints after the synthetic click; re-read once it has, so
      // the 3D room shows whatever BookMyShow actually did.
      setTimeout(function () {
        parseFull(function (full) {
          if (!full) return;
          var merged = mergeStatuses(full);
          if (merged) sendLayout(merged);
        });
      }, 120);
      return;
    }

    var el = findByDomKey(msg.domKey);
    if (!el) return;
    var isSelected = pageSeatSelected(el);
    if (isSelected === wantSelected) return;
    try {
      el.click();
    } catch (e) {
      /* ignore */
    }
    /* The DOM seat is the mapper's own element ref (tagged with
       `data-cineview-seat` by the parser), and the page owns its state: after
       the click the room is re-read and only the statuses are resent, exactly
       as the canvas and Konva paths do. */
    setTimeout(function () {
      parseFull(function (full) {
        if (!full) return;
        var merged = mergeStatuses(full);
        if (merged) sendLayout(merged);
      });
    }, 120);
  }

  /**
   * Click a canvas seat at a page point.
   *
   * BookMyShow listens for pointer events on the canvas, so a bare `click()` is
   * not enough: the full pointer sequence is dispatched in order, bubbling, at
   * the seat's own coordinates. The mapper engine knows *which* canvas drew
   * the seat, so that element is preferred; without an index the largest
   * canvas is the map, which is what a page with one canvas always has.
   */
  function clickCanvasAt(clientX, clientY, canvasIdx) {
    var canvas = null;
    var canvases = toArray(document.querySelectorAll("canvas"));
    if (typeof canvasIdx === "number" && canvasIdx >= 0 && canvasIdx < canvases.length) {
      canvas = canvases[canvasIdx];
    }
    if (!canvas) {
      var bestArea = 0;
      for (var i = 0; i < canvases.length; i++) {
        var b = canvases[i].getBoundingClientRect();
        var area = b.width * b.height;
        if (area > bestArea) {
          bestArea = area;
          canvas = canvases[i];
        }
      }
    }
    if (!canvas) return;

    var base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: clientX,
      clientY: clientY,
      button: 0,
      buttons: 1,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      view: window,
    };
    var sequence = [
      ["pointerover", base],
      ["pointerenter", base],
      ["pointermove", base],
      ["pointerdown", base],
      ["mousedown", base],
      ["pointerup", Object.assign({}, base, { buttons: 0 })],
      ["mouseup", Object.assign({}, base, { buttons: 0 })],
      ["click", Object.assign({}, base, { buttons: 0 })],
    ];
    for (var s = 0; s < sequence.length; s++) {
      var name = sequence[s][0];
      var init = sequence[s][1];
      var ev;
      try {
        if (name.indexOf("pointer") === 0 && typeof window.PointerEvent === "function") {
          ev = new window.PointerEvent(name, init);
        } else if (name.indexOf("mouse") === 0 || name === "click") {
          ev = new window.MouseEvent(name, init);
        } else {
          ev = new window.PointerEvent(name, init);
        }
      } catch (e) {
        ev = new window.Event(name, { bubbles: true, cancelable: true });
      }
      canvas.dispatchEvent(ev);
    }
  }

  /**
   * Re-send the live layout with only the statuses refreshed.
   *
   * The geometry the viewer is showing is still valid, so a toggle must not
   * rebuild the room: only `status`, and only for the seats in the new parse.
   */
  function mergeStatuses(fresh) {
    var payload = fresh && fresh.payload;
    if (!payload) return null;
    state.parsed = fresh;
    state.liveSeats = payload.rows.flatMap(function(row){return row.seats;});
    state.seatActions = fresh.seatActions || state.seatActions;
    return {
      type: "CINEVIEW_LOAD_LAYOUT",
      payload: payload,
      summary: fresh.summary,
      layoutSource: "live",
      /* This bundle is a status refresh of the screen already loaded, never
         a new map: the embed must preserve the user's selection, focus and
         camera across it. */
      rescan: true,
      seatActions: state.seatActions || null,
      site: "bookmyshow",
    };
  }

  /** Is this page seat currently in a selected state, by the page's own marks? */
  function pageSeatSelected(el) {
    if (!el) return false;
    if (el.getAttribute("aria-pressed") === "true") return true;
    if (el.getAttribute("aria-checked") === "true") return true;
    if (el.getAttribute("aria-selected") === "true") return true;
    var cls = typeof el.className === "string" ? el.className : "";
    return /(^|[\s_-])(selected|chosen|active)([\s_-]|$)/i.test(cls);
  }

  function findByDomKey(key) {
    if (!key) return null;
    try {
      return document.querySelector('[data-cineview-seat="' + cssEscape(key) + '"]');
    } catch (e) {
      return null;
    }
  }

  function cssEscape(v) {
    if (window.CSS && CSS.escape) return CSS.escape(v);
    return String(v).replace(/["\\]/g, "\\$&");
  }

  /* ------------------------------------------------------------------ */
  /* Popup / service-worker requests                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Service-worker requests.
   *
   * Every reply here is synchronous, so the listener returns `false` on every
   * path. Returning `true` promises an asynchronous response, and Chrome logs
   * "a listener indicated an asynchronous response by returning true, but the
   * message channel closed" the moment the reply does not arrive in the same
   * turn. `false` plus an immediate `sendResponse` is the contract this file
   * keeps, and the try/catch means a failure still answers.
   */
  try {
    chrome.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
      if (!msg || !msg.type) return false;
      try {
        if (msg.type === "CINEVIEW_OPEN_OVERLAY") {
          if (!onSeatRoute()) {
            sendResponse({
              ok: false,
              error:
                routeReason() === "bookmyshow-listing"
                  ? "Open a seat-layout page on bookmyshow.com first."
                  : routeReason() === "district-listing"
                  ? "Open a seat-layout page on district.in first."
                  : "Open a seat-layout page, or the local test page, first.",
            });
            return false;
          }
          state.parsed = null; // the page may have moved on
          var ok = openOverlay(true);
          sendResponse(ok ? { ok: true } : { ok: false, error: "No seat grid found." });
          return false;
        }

        if (msg.type === "CINEVIEW_CLOSE_OVERLAY") {
          closeOverlay();
          sendResponse({ ok: true });
          return false;
        }

        if (msg.type === "CINEVIEW_RESCAN") {
          if (onSeatRoute()) runScan(true);
          sendResponse({ ok: onSeatRoute() });
          return false;
        }

        sendResponse({ ok: false, error: "Unknown message" });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
      return false;
    });
  } catch (e) {
    /* not running as an extension */
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  function boot() {
    state.lastPath = currentPath();
    installRouteWatcher();
    watchGrid();
    loadSettings();
    /* Re-evaluate when the grid appears well after DOMContentLoaded.
       On BookMyShow the grid lives in the canvas, so a DOM-only parse can never
       find it and this must not stop trying: the interval is cheap, it only
       re-syncs the button, and it stops the moment the route is no longer a
       seat map. It is bounded on every other site, where a missing grid really
       does mean there is nothing to show. */
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (!onSeatRoute()) {
        clearInterval(iv);
        return;
      }
      var found = parseNow();
      if (found) {
        sync();
        clearInterval(iv);
        return;
      }
      if (currentSite() !== "bookmyshow" && tries > 20) clearInterval(iv);
    }, 500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.__CineViewState = state;
  // Exposed so the popup contract and the tests can check the allowlist.
  window.__CineViewRoutes = {
    urlAllowed: urlAllowed,
    onSeatRoute: onSeatRoute,
    routeReason: routeReason,
    currentSite: currentSite,
  };
  // Test surface: the async paths are not reachable from a button in jsdom.
  window.__CineViewContent = {
    parseFull: parseFull,
    requestCanvasCapture: requestCanvasCapture,
    applyToggle: applyToggle,
    mergeStatuses: mergeStatuses,
    onViewerMessage: onViewerMessage,
    runScan: runScan,
    openOverlay: openOverlay,
    showError: showError,
    clickCanvasAt: clickCanvasAt,
    state: state,
  };
})();
