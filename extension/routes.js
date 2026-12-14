/**
 * ---------------------------------------------------------------------------
 * CineView 3D: which pages the extension may act on
 * ---------------------------------------------------------------------------
 * One list, used by the content script, the popup and the tests. Keeping it in
 * one file is not tidiness: three copies of a path rule drift, and a drifted
 * rule shows the button on a film listing.
 *
 *   district.in      only `/seat-layout` routes. A film page, a theatre page or
 *                    a listing page carries the word "seat" everywhere, and an
 *                    overlay there is exactly the uninvited popup this
 *                    extension exists not to do.
 *   localhost        only the bundled test page, so the parser can be exercised
 *  127.0.0.1         without a District account.
 *   anything else    never.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  var DISTRICT_SEAT_ROUTE = /\/seat-?layout(\/|$|\?)/i;
  var LOCAL_TEST_ROUTE = /^\/test\/district-seatmap\.html$/i;

  function isDistrictHost(host) {
    return /(^|\.)district\.in$/i.test(String(host || ""));
  }

  function isLocalHost(host) {
    var h = String(host || "");
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  }

  /**
   * True when this page may be touched.
   *
   * Accepts a Location, a URL, or a URL string, because the content script has
   * a Location, the popup has `tab.url`, and the tests have both.
   */
  function urlAllowed(url) {
    if (!url) return false;
    var host = url.hostname;
    var path = url.pathname || "/";
    if (host === undefined && typeof url === "object") {
      // A Location exposes these directly; nothing to do.
      host = url.host;
      path = url.pathname || "/";
    }
    host = String(host || "").replace(/:\d+$/, "");
    if (isDistrictHost(host)) return DISTRICT_SEAT_ROUTE.test(path);
    if (isLocalHost(host)) return LOCAL_TEST_ROUTE.test(path);
    return false;
  }

  /** Convenience for the popup, which only has a URL string. */
  function urlStringAllowed(raw) {
    var parsed;
    try {
      parsed = new URL(String(raw));
    } catch (e) {
      return false;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return urlAllowed(parsed);
  }

  /** Why a page was refused, so the popup can say something useful. */
  function reasonFor(url) {
    if (!url) return "unsupported-host";
    var host = String(url.hostname || url.host || "").replace(/:\d+$/, "");
    if (isDistrictHost(host)) return "district-listing";
    if (isLocalHost(host)) return "local-other";
    return "unsupported-host";
  }

  var api = {
    DISTRICT_SEAT_ROUTE: DISTRICT_SEAT_ROUTE,
    LOCAL_TEST_ROUTE: LOCAL_TEST_ROUTE,
    isDistrictHost: isDistrictHost,
    isLocalHost: isLocalHost,
    urlAllowed: urlAllowed,
    urlStringAllowed: urlStringAllowed,
    reasonFor: reasonFor,
  };

  if (typeof window !== "undefined") window.CineViewRoutes = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
