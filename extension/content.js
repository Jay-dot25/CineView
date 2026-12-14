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
  var CAPTURE_REQUEST = "cineview:bms-capture-request";
  var CAPTURE_RESPONSE = "cineview:bms-capture-response";
  var CAPTURE_TIMEOUT = 900;

  function requestCanvasCapture(cb) {
    if (currentSite() !== "bookmyshow") return cb(null);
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
      if (!data || data.type !== CAPTURE_RESPONSE) return;
      if (data.requestId && data.requestId !== requestId) return;
      finish(data);
    }

    window.addEventListener("message", onMessage);
    try {
      window.postMessage({ type: CAPTURE_REQUEST, requestId: requestId }, "*");
    } catch (e) {
      finish(null);
      return;
    }
    // A page without the hook never answers, and the DOM path still works, so
    // this is a wait with a floor, not a failure.
    timer = setTimeout(function () {
      finish(null);
    }, CAPTURE_TIMEOUT);
  }

  var BUTTON_ID = "cineview-3d-launch";

  function toArray(list) {
    return Array.prototype.slice.call(list || []);
  }

  var state = {
    viewerUrl: DEFAULT_VIEWER,
    iframe: null,
    host: null,
    ready: false,
    pending: null,
    /** The last parse result for this route, invalidated on any DOM change. */
    parsed: null,
    /** Canvas seat id to click action, from the BookMyShow parser. */
    seatActions: null,
    parsing: false,
    lastPath: "",
    /** Set while the user has explicitly asked for the overlay. */
    open: false,
    observer: null,
    routeTimer: null,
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
      '<span class="cineview-fab-text">View in 3D</span>';

    btn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      openOverlay();
    });

    document.body.appendChild(btn);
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

  /** The synchronous half: enough to mount the button and show a readout. */
  function parseNow() {
    if (state.parsed) return state.parsed;
    if (state.parsing) return null;
    state.parsing = true;
    try {
      if (currentSite() === "bookmyshow") {
        // Canvas seats are not in the DOM, so a capture-less parse can only
        // report the DOM path. The button still mounts: the real parse happens
        // on the click, once the capture has been asked for.
        state.parsed = window.__CineViewBmsParser
          ? window.__CineViewBmsParser.parse({ captured: null })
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
      var result = null;
      try {
        result = window.__CineViewBmsParser.parse({ captured: captured });
      } catch (e) {
        result = null;
      }
      done(result && result.payload ? result : null);
    });
  }

  /**
   * A seat grid renders after the route change, so watch the DOM but only act
   * on a route we are allowed to touch. Mutation callbacks are coalesced: a
   * grid that mounts 200 buttons in one frame produces one re-evaluation.
   */
  function watchGrid() {
    if (!document.body || state.observer) return;
    var pending = false;
    state.observer = new MutationObserver(function () {
      if (!onSeatRoute()) return;
      if (state.parsed && pending) return;
      pending = true;
      setTimeout(function () {
        pending = false;
        // Invalidate and re-evaluate; never open anything.
        state.parsed = null;
        sync();
      }, 350);
    });
    state.observer.observe(document.body, { childList: true, subtree: true });
  }

  /* ------------------------------------------------------------------ */
  /* Overlay                                                             */
  /* ------------------------------------------------------------------ */

  /**
   * Open the viewer. This is the ONLY entry point, and both callers are user
   * actions: the button click and the popup's "Open 3D View".
   */
  function openOverlay(forceFresh) {
    if (forceFresh) state.parsed = null;
    var site = currentSite();
    var live = parseNow();

    if (site === "bookmyshow") {
      // One frame out, so the capture request can be answered before the
      // overlay appears; the button press is the only reason we ask at all.
      var opened = beginOverlay();
      parseFull(function (full) {
        if (full) {
          deliver(full);
        } else {
          if (opened) closeOverlay();
          flashNoLayout();
        }
      });
      void live;
      return opened;
    }

    if (!live) {
      flashNoLayout();
      return false;
    }
    beginOverlay();
    deliver(live);
    return true;
  }

  /** Build and reveal the overlay. No parsing happens here. */
  function beginOverlay() {
    if (!state.host) buildOverlay();
    state.host.classList.add("cineview-open");
    state.open = true;
    document.documentElement.classList.add("cineview-locked");
    return true;
  }

  /** Hand a parse to the viewer, now or as soon as the frame is ready. */
  function deliver(live) {
    if (!live) return;
    state.parsed = live;
    state.seatActions = live.seatActions || state.seatActions;
    if (state.ready) {
      sendWithCache(live);
    } else {
      // The iframe announces readiness on its own schedule; hold the parse and
      // resolve the cache in `onViewerMessage`.
      state.pending = live;
    }
  }

  /**
   * Send one parse to the viewer, using the saved layout when there is one.
   *
   * The cache is keyed by theatre and screen, so two showtimes in the same room
   * share an entry: the geometry cannot differ, only the occupancy can. On a hit
   * the viewer gets cached structure with live statuses merged in and shows a
   * "Saved layout" badge.
   */
  function sendWithCache(live, rescan) {
    var payload = live.payload;
    var cache = window.__CineViewCache;
    var fresh = {
      type: "CINEVIEW_LOAD_LAYOUT",
      payload: payload,
      summary: live.summary,
      layoutSource: "live",
      // Canvas seats have no element to click, so the viewer needs to know how
      // to reach each one. Only the BMS parser produces this.
      seatActions: live.seatActions || null,
      site: (payload && payload.site) || currentSite(),
    };
    if (rescan) fresh.rescan = true;

    if (!cache) {
      sendLayout(fresh);
      return;
    }

    // The key is theatre + screen, and both come from the header, never from
    // the hostname: `district.in` as a theatre name would collide every venue
    // into one entry.
    var theatre = payload.theatreName || "";
    var screen = payload.screenKey || payload.screenLabel || payload.screenName || "";

    cache.load(theatre, screen, live.fingerprint, function (hit) {
      if (hit && hit.hit && !rescan) {
        var merged = cache.merge(hit.structure, live);
        if (merged) {
          sendLayout({
            type: "CINEVIEW_LOAD_LAYOUT",
            payload: merged,
            summary: live.summary,
            layoutSource: "cached",
            savedAt: hit.record.savedAt,
            seatActions: live.seatActions || null,
            site: (payload && payload.site) || currentSite(),
          });
          return;
        }
      }
      // Miss or forced re-scan: persist the structure we just measured.
      cache.save({
        theatreName: theatre,
        screenName: screen,
        site: (payload && payload.site) || currentSite(),
        showTime: (payload && payload.showTime) || "",
        payload: payload,
        fingerprint: live.fingerprint,
      });
      sendLayout(fresh);
    });
  }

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

    var iframe = document.createElement("iframe");
    iframe.className = "cineview-iframe";
    iframe.title = "CineView 3D seat map";
    iframe.allow = "autoplay; fullscreen";
    iframe.src = state.viewerUrl;
    panel.appendChild(iframe);

    var loader = document.createElement("div");
    loader.className = "cineview-loader";
    loader.textContent = "Opening the 3D auditorium";
    panel.appendChild(loader);

    iframe.addEventListener("load", function () {
      loader.classList.add("cineview-loader-hidden");
    });

    host.appendChild(backdrop);
    host.appendChild(panel);
    document.body.appendChild(host);

    state.host = host;
    state.iframe = iframe;

    window.addEventListener("message", onViewerMessage);
    document.addEventListener("keydown", function (e) {
      // Escape closes, and only Escape. No autoplay, no focus stealing.
      if (e.key === "Escape" && state.open) closeOverlay();
    });
  }

  function closeOverlay() {
    if (state.host) state.host.classList.remove("cineview-open");
    state.open = false;
    document.documentElement.classList.remove("cineview-locked");
  }

  function destroyOverlay() {
    closeOverlay();
    if (state.host && state.host.parentNode) {
      state.host.parentNode.removeChild(state.host);
    }
    state.host = null;
    state.iframe = null;
    state.ready = false;
    state.pending = null;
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

  function sendLayout(bundle) {
    if (!state.iframe || !state.iframe.contentWindow) return;
    state.iframe.contentWindow.postMessage(bundle, "*");
  }

  function onViewerMessage(event) {
    var data = event.data;
    if (!data || typeof data !== "object") return;
    // Only trust our own iframe.
    if (!state.iframe || event.source !== state.iframe.contentWindow) return;

    if (data.type === "CINEVIEW_EMBED_READY") {
      state.ready = true;
      if (state.pending) {
        sendWithCache(state.pending);
        state.pending = null;
      } else if (state.open) {
        // Re-announced after a reload inside the frame: resend the live map.
        var live = parseNow();
        if (live) sendWithCache(live);
      }
      return;
    }

    if (data.type === "CINEVIEW_TOGGLE_SEAT_APPLY") {
      applyToggle(data);
      return;
    }

    if (data.type === "CINEVIEW_RESCAN") {
      // The user asked for a fresh parse. Force a new one and re-send it as a
      // rescan, so the viewer keeps their selection and only refreshes status.
      state.parsed = null;
      var fresh = parseNow();
      if (fresh) sendWithCache(fresh, true);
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

    // A canvas seat has no element: the action is a pointer gesture at the
    // seat's stored page position, followed by a fresh capture.
    var action = state.seatActions && (state.seatActions[msg.seatId] || state.seatActions[msg.domKey]);
    if (action && action.kind === "canvas") {
      clickCanvasAt(action.x, action.y);
      // The page repaints after the synthetic click; re-read once it has.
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
  }

  /**
   * Click a canvas seat at a page point.
   *
   * BookMyShow listens for pointer events on the canvas, so a bare `click()` is
   * not enough: the full pointer sequence is dispatched in order, bubbling, at
   * the seat's own coordinates.
   */
  function clickCanvasAt(clientX, clientY) {
    var canvas = null;
    var canvases = toArray(document.querySelectorAll("canvas"));
    var bestArea = 0;
    for (var i = 0; i < canvases.length; i++) {
      var b = canvases[i].getBoundingClientRect();
      var area = b.width * b.height;
      if (area > bestArea) {
        bestArea = area;
        canvas = canvases[i];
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
    state.seatActions = fresh.seatActions || state.seatActions;
    return {
      type: "CINEVIEW_LOAD_LAYOUT",
      payload: payload,
      summary: fresh.summary,
      layoutSource: "live",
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

  try {
    chrome.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
      if (!msg) return false;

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
    // Also re-evaluate when the grid appears well after DOMContentLoaded.
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (onSeatRoute() && parseNow()) {
        sync();
        clearInterval(iv);
        return;
      }
      if (tries > 20) clearInterval(iv);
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
    clickCanvasAt: clickCanvasAt,
    state: state,
  };
})();
