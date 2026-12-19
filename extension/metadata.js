/**
 * ---------------------------------------------------------------------------
 * CineView 3D: page metadata (theatre, screen, film, date and time)
 * ---------------------------------------------------------------------------
 * Metadata is the cache key. Getting it wrong does not lose a seat, it silently
 * files a layout under a name nobody will ever look up again.
 *
 * Two real failures drove this file:
 *
 *   1. `textContent` concatenates adjacent nodes with no separator, so a header
 *      made of three spans came out as
 *          "08:50 AMSC 6 CHRISTIE 4K"       and
 *          "Capital Cinemas Trendset Mall, VijayawadaLogin"
 *      The fixes are: read leaf text nodes and join them with a space, then
 *      strip the UI chrome words (`Login`, `Sign in`, `Tickets`, ...) that are
 *      siblings of the real content.
 *
 *   2. Both sites print the showtime and the screen in one pill
 *          "11:10 AM SC 3 Christie 4K"
 *      and the screen is what belongs in the key, so the time has to come off
 *      first and the label kept on its own.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  /* Words that belong to the site's chrome, never to a theatre name. */
  var CHROME = [
    "login", "log in", "sign in", "signin", "sign up", "signup", "register",
    "logout", "log out", "my account", "profile", "notifications", "help",
    "support", "download app", "download the app", "offers", "offers for you",
    "tickets", "2 tickets", "tickets:", "book now", "buy tickets", "share",
    "copy link", "report", "back", "close", "menu", "search", "search for movies",
    "english", "hindi", "telugu", "tamil",
  ];

  /* A time, with or without a meridiem, and not part of a longer word. */
  var TIME = /\b\d{1,2}[:.]\d{2}\s*(?:[AaPp]\.?[Mm]\.?)?/g;

  /** Leaf text nodes joined with spaces. This is the whole bug, in one line. */
  function textOf(el) {
    if (!el) return "";
    try {
      var doc = el.ownerDocument;
      var walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */, null);
      var parts = [];
      var node = walker.nextNode();
      var guard = 0;
      while (node && guard < 500) {
        var t = node.nodeValue;
        if (t && t.replace(/\s+/g, "")) parts.push(t.replace(/\s+/g, " ").trim());
        node = walker.nextNode();
        guard++;
      }
      if (parts.length) return parts.join(" ").replace(/\s+/g, " ").trim();
    } catch (e) {
      /* fall through */
    }
    // A value node (input, select) or an exotic document: plain textContent,
    // still whitespace-collapsed.
    return String(el.textContent || "").replace(/\s+/g, " ").trim();
  }

  /** Drop the site's chrome tokens from a string, at word boundaries. */
  function stripChrome(text) {
    var s = " " + String(text || "") + " ";
    for (var i = 0; i < CHROME.length; i++) {
      var w = CHROME[i];
      // Escape nothing: every token is plain letters, digits, spaces or colon.
      var re = new RegExp("(^|\\s)" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\s|$)", "gi");
      var before = s;
      s = s.replace(re, " ");
      // A single pass can leave two chrome words adjacent; repeat until stable.
      if (s !== before) i = -1;
    }
    return s.replace(/\s+/g, " ").trim();
  }

  /** Remove every clock time from a label. */
  function stripTime(text) {
    return String(text || "")
      .replace(TIME, " ")
      .replace(/\s*[|·•]\s*/g, " ")
      .replace(/\(\s*\)/g, " ")
      .replace(/\s{2,}/g, " ")
      .replace(/^[\s,:-]+|[\s,:-]+$/g, "")
      .trim();
  }

  /** The first clock time in a string, normalised ("11:10 AM"), or "". */
  function timeIn(text) {
    var m = String(text || "").match(TIME);
    return m ? m[0].replace(/\s+/g, " ").toUpperCase().trim() : "";
  }

  /**
   * Normalise a screen label to the token that identifies the room.
   *
   *   "SC 3 CHRISTIE 4K"      → "SC 3"
   *   "SC 3 Christie 4K"      → "SC 3"
   *   "AUDI 7 DOLBY ATMOS"    → "AUDI 7"
   *   "4K DOLBY, Screen 2"    → "SCREEN 2"
   *
   * Keying on the full label would split one room across two entries the
   * moment the site reformats its capitalisation, so the key uses the token and
   * the display keeps the full label.
   */
  function screenToken(text) {
    var s = stripTime(text || "");
    if (!s) return "";
    var m = s.match(/\b(SC|AUDI|SCREEN|SALA|HALL)\s*[-:#]?\s*(\d{1,2})\b/i);
    if (m) {
      var word = m[1].toUpperCase();
      if (word === "AUDI") word = "AUDI";
      return word + " " + m[2];
    }
    return s.replace(/\s+/g, " ").trim();
  }

  /** A display label for the screen: the pill text with the time taken off. */
  function screenLabel(text) {
    return stripTime(text || "");
  }

  /** Theatre name from the text after "at", used by District's subtitle. */
  function theatreFromAt(text) {
    var t = String(text || "").replace(/\s+/g, " ").trim();
    var m = t.match(/\bat\s+(.+?)(?:\s*[|·•]|$)/i);
    var name = m ? m[1] : "";
    name = stripChrome(name).replace(/[,\s]+$/, "");
    if (!name || name.length < 3) return "";
    if (/^(the\s+)?(cinema|theatre|theater|venue)$/i.test(name)) return "";
    return name;
  }

  /**
   * Theatre name from a BookMyShow subtitle, which prints
   *
   *   "Capital Cinemas: Trendset Mall, Vijayawada | Thu, 17 December, 2026 | 11:10 AM"
   *
   * The first pipe-separated field is the venue, and only the venue. A missing
   * pipe means the whole line is the venue, still with any date tail removed.
   */
  function theatreFromBms(text) {
    var t = String(text || "").replace(/\s+/g, " ").trim();
    if (!t) return "";
    var first = t.split("|")[0];
    first = stripChrome(stripTime(first));
    first = first.replace(/\s*[|·•]\s*$/, "").replace(/[,\s]+$/, "");
    if (first.length < 3) return "";
    return first;
  }

  /**
   * Film title, with the site's trailing language suffix trimmed.
   *
   * BookMyShow prints `Avengers: Doomsday (3D)(Telugu) - Telugu`: the language is
   * already in the brackets, so the dash suffix is redundant. The title has to
   * survive chrome stripping, which is why the trim happens first and the
   * strip second, and why a bare trailing dash is cleaned up at the end.
   */
  function cleanTitle(text) {
    var t = String(text || "").replace(/\s+/g, " ").trim();
    t = t.replace(/\s*[-–|]\s*(Telugu|Hindi|Tamil|English|Kannada|Malayalam)\s*$/i, "");
    t = stripChrome(t);
    return t.replace(/\s*[-–|:]\s*$/, "").trim();
  }

  /**
   * BookMyShow's venue code from a seat-layout URL.
   *
   *   /movies/{city}/seat-layout/{eventCode}/{venueCode}/{sessionCode}/{date}
   *
   * `venueCode` is four letters and uniquely names the venue, which is what the
   * layout cache keys on. A path that does not match yields "" and the caller
   * must then refuse to cache rather than guess.
   */
  function venueCodeFrom(rawUrl) {
    var path = "";
    try {
      if (typeof rawUrl === "string") {
        path = rawUrl;
        var m = path.match(/^[a-z]+:\/\/[^/]+(\/[^?#]*)/i);
        if (m) path = m[1];
      } else if (rawUrl && rawUrl.pathname) {
        path = rawUrl.pathname;
      }
    } catch (e) {
      return "";
    }
    var parts = String(path).split("?")[0].split("#")[0].split("/").filter(Boolean);
    var at = -1;
    for (var i = 0; i < parts.length; i++) {
      if (/^seat-?layout$/i.test(parts[i])) {
        at = i;
        break;
      }
    }
    if (at < 0 || parts.length < at + 3) return "";
    var code = parts[at + 2];
    return /^[A-Za-z]{2,6}\d*$/.test(code) ? code.toUpperCase() : "";
  }

  var api = {
    textOf: textOf,
    venueCodeFrom: venueCodeFrom,
    stripChrome: stripChrome,
    stripTime: stripTime,
    timeIn: timeIn,
    screenToken: screenToken,
    screenLabel: screenLabel,
    theatreFromAt: theatreFromAt,
    theatreFromBms: theatreFromBms,
    cleanTitle: cleanTitle,
    CHROME: CHROME,
  };

  if (typeof window !== "undefined") window.CineViewMeta = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
