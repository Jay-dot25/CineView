/**
 * ---------------------------------------------------------------------------
 * CineView 3D: which pages the extension may act on
 * ---------------------------------------------------------------------------
 * One list, used by the content script, the popup and the tests. Keeping it in
 * one file is not tidiness: three copies of a path rule drift, and a drifted
 * rule shows the button on a film listing.
 *
 *   bookmyshow.com   only `/seat-layout` routes. A showtime listing, a film page
 *                    or a cinema page carries the word "seat" everywhere, and
 *                    an overlay there is exactly the uninvited popup this
 *                    extension exists not to do.
 *   district.in      only `/seat-layout` routes, for the same reason.
 *   localhost        only the bundled test page, so the parsers can be exercised
 *  127.0.0.1         without an account on either site.
 *   anything else    never.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  /* Both sites use the same route token, with or without the hyphen. */
  var SEAT_LAYOUT_PATH = /\/(?:seat-?layout|seat-?selection|booktickets)(\/|$|\?)/i;
  var LOCAL_TEST_ROUTE = /^\/test\/district-seatmap\.html$/i;
  var LOCAL_BMS_TEST_ROUTE = /^\/test\/bms-seatmap\.html$/i;

  function isBookMyShowHost(host) {
    return /(^|\.)bookmyshow\.com$/i.test(String(host || ""));
  }

  function isDistrictHost(host) {
    return /(^|\.)district\.in$/i.test(String(host || ""));
  }

  function isLocalHost(host) {
    var h = String(host || "");
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  }

  /** Hostname with any port stripped, from a Location, a URL or a string. */
  function hostOf(url) {
    if (!url) return "";
    var host = url.hostname !== undefined ? url.hostname : url.host;
    if (host === undefined) return "";
    return String(host).replace(/:\d+$/, "").toLowerCase();
  }

  /**
   * The single public rule: is this a page whose seat map we may read?
   *
   * Both supported sites put the map on a `/seat-layout` route and nowhere
   * else, so the host decides the site and the path decides the page.
   */
  function isSupportedSeatLayoutUrl(url) {
    if (!url) return false;
    var host = hostOf(url);
    var path = url.pathname || "/";
    if (!host) return false;
    if (isBookMyShowHost(host)) return SEAT_LAYOUT_PATH.test(path);
    if (isDistrictHost(host)) return SEAT_LAYOUT_PATH.test(path);
    if (isLocalHost(host)) {
      return LOCAL_TEST_ROUTE.test(path) || LOCAL_BMS_TEST_ROUTE.test(path);
    }
    return false;
  }

  /** Back-compat alias: the content script and earlier tests use this name. */
  function urlAllowed(url) {
    return isSupportedSeatLayoutUrl(url);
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
    if (isDistrictHost(parsed.hostname) && parsed.protocol !== "https:") return false;
    if (isLocalHost(parsed.hostname) && (parsed.protocol !== "http:" || parsed.hostname === "[::1]")) return false;
    return isSupportedSeatLayoutUrl(parsed);
  }

  /** Which site a URL belongs to, for choosing a parser. */
  function siteOf(url) {
    var host = hostOf(url);
    if (isBookMyShowHost(host)) return "bookmyshow";
    if (isDistrictHost(host)) return "district";
    if (isLocalHost(host)) {
      var path = (url && url.pathname) || "/";
      return LOCAL_BMS_TEST_ROUTE.test(path) ? "bookmyshow" : "district";
    }
    return "unknown";
  }

  /** Why a page was refused, so the popup can say something useful. */
  function reasonFor(url) {
    if (!url) return "unsupported-host";
    var host = hostOf(url);
    if (isBookMyShowHost(host)) return "bookmyshow-listing";
    if (isDistrictHost(host)) return "district-listing";
    if (isLocalHost(host)) return "local-other";
    return "unsupported-host";
  }

  /** Path of the seat-layout route, used by the canvas hook to stay idle. */
  function isSeatLayoutPath(path) {
    return SEAT_LAYOUT_PATH.test(String(path || ""));
  }

  var api = {
    SEAT_LAYOUT_PATH: SEAT_LAYOUT_PATH,
    LOCAL_TEST_ROUTE: LOCAL_TEST_ROUTE,
    LOCAL_BMS_TEST_ROUTE: LOCAL_BMS_TEST_ROUTE,
    /* The old names, kept because the docs and earlier tests use them. */
    DISTRICT_SEAT_ROUTE: SEAT_LAYOUT_PATH,
    isBookMyShowHost: isBookMyShowHost,
    isDistrictHost: isDistrictHost,
    isLocalHost: isLocalHost,
    hostOf: hostOf,
    isSeatLayoutPath: isSeatLayoutPath,
    isSupportedSeatLayoutUrl: isSupportedSeatLayoutUrl,
    urlAllowed: urlAllowed,
    urlStringAllowed: urlStringAllowed,
    siteOf: siteOf,
    reasonFor: reasonFor,
  };

  if (typeof window !== "undefined") window.CineViewRoutes = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
