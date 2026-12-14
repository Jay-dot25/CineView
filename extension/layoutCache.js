/**
 * ---------------------------------------------------------------------------
 * CineView 3D: saved seat-layout cache (content-script world)
 * ---------------------------------------------------------------------------
 * Re-parsing a live seat map on every visit is wasteful and, worse, fragile:
 * the page may virtualise rows while the user scrolls, so a re-parse can see
 * fewer seats than the room really has.
 *
 * This module keeps the *structure* of a room and nothing else: row labels,
 * column indices, vertical aisles, cross-aisles, tier bands, screen orientation
 * and the time it was saved. Seat status is never cached, because it is the one
 * thing that is guaranteed to be stale.
 *
 *   key      normalize(theatreName) + "::" + normalize(screenName)
 *   value    savedScreens[key] = { structure, savedAt, ... }
 *
 * On a hit the viewer receives the saved geometry with the live status map
 * merged in, and the UI shows a "Saved layout" badge plus a Re-scan action.
 * ---------------------------------------------------------------------------
 */
(function () {
  "use strict";

  var STORE_KEY = "savedScreens";
  /**
   * Schema version.
   *
   * v1 was written by a parser that counted District's empty spacer cells as
   * seats: those entries hold 399 "seats" with no aisles.
   * v2 was keyed on a concatenated header, so entries exist under names like
   * `VijayawadaLogin` that no lookup will ever produce again.
   * v3 was saved from a BookMyShow capture that kept two frames side by side,
   * so entries exist with 339 seats, a duplicated row Z and no walkways.
   *
   * Bumping the version invalidates every older entry on sight, so a stale
   * cache can never outlive the bug that produced it.
   */
  var CACHE_VERSION = 4;
  var MAX_ENTRIES = 40;

  /* A test or the service worker can swap the backing store. */
  var memory = {};
  var adapter = null;

  function chromeStore() {
    try {
      return typeof chrome !== "undefined" && chrome.storage && chrome.storage.local
        ? chrome.storage.local
        : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * Read the store, dropping anything written by an older schema.
   *
   * The purge happens on read rather than on install, because a service worker
   * update and a content-script update do not land at the same moment: until
   * this code runs, the old entries are simply ignored, and they are removed
   * the first time anything reads or writes.
   */
  function readAll(cb) {
    if (adapter) {
      return adapter.get(function (v) {
        cb(migrate(v || {}));
      });
    }
    var store = chromeStore();
    if (!store) return cb(migrate(memory));
    store.get({ [STORE_KEY]: {} }, function (o) {
      cb(migrate((o && o[STORE_KEY]) || {}));
    });
  }

  /** Keep only entries this schema understands; report if anything was dropped. */
  function migrate(all) {
    var out = {};
    var dropped = 0;
    Object.keys(all).forEach(function (k) {
      var rec = all[k];
      if (rec && rec.version === CACHE_VERSION && rec.structure) out[k] = rec;
      else dropped++;
    });
    if (dropped) {
      // Persist the purge, through whichever store is active, so the old
      // 399-seat geometry cannot come back on the next read.
      memory = out;
      if (adapter) {
        adapter.set(out, function () {});
      } else {
        var store = chromeStore();
        var payload = {};
        payload[STORE_KEY] = out;
        if (store) store.set(payload, function () {});
      }
    }
    return out;
  }

  function writeAll(all, cb) {
    if (adapter) return adapter.set(all, cb || function () {});
    memory = all;
    var store = chromeStore();
    if (!store) return cb && cb({ ok: true });
    var payload = {};
    payload[STORE_KEY] = all;
    store.set(payload, function () {
      if (cb) cb({ ok: true });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Keys                                                                */
  /* ------------------------------------------------------------------ */

  /**
   * Normalise a name for use in a key.
   *
   * Case, punctuation, repeated whitespace and non-breaking spaces all drift
   * between page loads, and a theatre that renames itself "Capital Cinemas-"
   * once must not fragment the cache. Words are preserved verbatim: dropping
   * "cinemas" would merge two genuinely different venues.
   */
  function normalize(s) {
    return String(s || "")
      .replace(/\u00a0/g, " ")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function keyFor(theatreName, screenName) {
    var t = normalize(theatreName) || "unknown theatre";
    var s = normalize(screenName) || "default screen";
    return t + "::" + s;
  }

  /* ------------------------------------------------------------------ */
  /* Structure extraction                                                */
  /* ------------------------------------------------------------------ */

  /**
   * Reduce a parse result to the geometry that does not change between visits.
   *
   * `payload` is the parser's `CINEVIEW_LOAD_LAYOUT` payload; `summary` and
   * `fingerprint` come from the same parse call. Every seat keeps its id so the
   * merge can find it again, but its status is dropped.
   */
  function structureFrom(payload, fingerprint) {
    var rows = payload.rows.map(function (r) {
      return {
        rowLabel: r.rowLabel,
        rowIndex: r.rowIndex,
        hasCrossAisleBefore: !!r.hasCrossAisleBefore,
        tierName: r.tierName,
        price: r.price,
        seats: r.seats.map(function (s) {
          return { id: s.id, label: s.label, colIndex: s.colIndex };
        }),
      };
    });

    var maxCol = 0;
    var seatCount = 0;
    rows.forEach(function (r) {
      seatCount += r.seats.length;
      r.seats.forEach(function (s) {
        if (s.colIndex + 1 > maxCol) maxCol = s.colIndex + 1;
      });
    });

    return {
      screenPosition: payload.screenPosition,
      tiers: payload.tiers,
      rows: rows,
      columns: maxCol,
      seatCount: seatCount,
      rowCount: rows.length,
      fingerprint: fingerprint || "",
    };
  }

  /* ------------------------------------------------------------------ */
  /* Save / load                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Save a layout.
   *
   * `entry` = { theatreName, screenName, payload, fingerprint }
   * Returns the stored record, so the caller can badge the UI immediately.
   */
  function save(entry, cb) {
    var key = keyFor(entry.theatreName, entry.screenName);
    readAll(function (all) {
      var rec = {
        version: CACHE_VERSION,
        theatreKey: key,
        theatreName: entry.theatreName || "",
        screenName: entry.screenName || "",
        // Which site the room came from, so saved screens can be grouped and
        // the same theatre name on two sites cannot be confused for one room.
        site: entry.site || "",
        showTime: entry.showTime || "",
        savedAt: Date.now(),
        structure: structureFrom(entry.payload, entry.fingerprint),
      };
      all[key] = rec;
      all = trim(all);
      writeAll(all, function () {
        if (cb) cb({ ok: true, key: key, record: rec });
      });
    });
  }

  /** Keep the cache bounded: drop the least recently saved entries. */
  function trim(all) {
    var keys = Object.keys(all);
    if (keys.length <= MAX_ENTRIES) return all;
    keys.sort(function (a, b) {
      return (all[a].savedAt || 0) - (all[b].savedAt || 0);
    });
    var drop = keys.length - MAX_ENTRIES;
    for (var i = 0; i < drop; i++) delete all[keys[i]];
    return all;
  }

  /**
   * Look up a layout.
   *
   * A hit requires the same key AND the same structural fingerprint. If the
   * venue re-seated the room the fingerprint changes, and returning stale
   * geometry would put chairs where the room has none, so it reports a miss.
   */
  function load(theatreName, screenName, liveFingerprint, cb) {
    var key = keyFor(theatreName, screenName);
    readAll(function (all) {
      var rec = all[key];
      if (!rec || !rec.structure) return cb({ hit: false, key: key });
      if (rec.version !== CACHE_VERSION) {
        return cb({ hit: false, key: key, reason: "cache version changed" });
      }
      if (liveFingerprint && rec.structure.fingerprint &&
          liveFingerprint !== rec.structure.fingerprint) {
        return cb({ hit: false, key: key, reason: "layout changed" });
      }
      cb({ hit: true, key: key, record: rec, structure: rec.structure });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Merge                                                               */
  /* ------------------------------------------------------------------ */

  /**
   * Build a fresh payload from cached geometry plus live seat statuses.
   *
   * `live` is a parse result of the same screen (payload + fingerprint). Its
   * rows may be missing some seats if the page virtualised a block, so the
   * cached geometry is authoritative for *which seats exist* and the live
   * parse is authoritative for *what state they are in*.
   *
   * Returns a payload identical in shape to the parser's, ready to post.
   */
  function merge(structure, live) {
    if (!structure || !live || !live.payload) return null;

    var statusById = {};
    var labelById = {};
    var domKeyById = {};
    live.payload.rows.forEach(function (r) {
      r.seats.forEach(function (s) {
        statusById[s.id] = s.status;
        domKeyById[s.id] = s.domKey;
        labelById[s.id] = s.label;
      });
    });

    var rows = structure.rows.map(function (r) {
      return {
        rowLabel: r.rowLabel,
        rowIndex: r.rowIndex,
        hasCrossAisleBefore: !!r.hasCrossAisleBefore,
        tierName: r.tierName,
        price: r.price,
        seats: r.seats.map(function (s) {
          return {
            id: s.id,
            label: s.label,
            colIndex: s.colIndex,
            // Unknown status means the live parse did not see that seat at
            // all. Reporting it as available would offer a seat that may be
            // gone, so it stays booked until a status arrives.
            status: statusById[s.id] || "booked",
            domKey: domKeyById[s.id] || "",
          };
        }),
      };
    });

    return {
      movieTitle: live.payload.movieTitle,
      theatreInfo: live.payload.theatreInfo,
      screenPosition: structure.screenPosition || live.payload.screenPosition,
      screenName: live.payload.screenName,
      sourceUrl: live.payload.sourceUrl,
      theatreName: live.payload.theatreName,
      screenLabel: live.payload.screenLabel,
      tiers: structure.tiers && structure.tiers.length ? structure.tiers : live.payload.tiers,
      rows: rows,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Listing / removal                                                   */
  /* ------------------------------------------------------------------ */

  function list(cb) {
    readAll(function (all) {
      var out = Object.keys(all).map(function (k) {
        var r = all[k];
        return {
          key: k,
          theatreKey: r.theatreKey || k,
          theatreName: r.theatreName || "",
          screenName: r.screenName || "",
          savedAt: r.savedAt || 0,
          seatCount: (r.structure && r.structure.seatCount) || 0,
          rowCount: (r.structure && r.structure.rowCount) || 0,
        };
      });
      out.sort(function (a, b) {
        return b.savedAt - a.savedAt;
      });
      cb(out);
    });
  }

  function remove(key, cb) {
    readAll(function (all) {
      delete all[key];
      writeAll(all, function () {
        if (cb) cb({ ok: true });
      });
    });
  }

  function clear(cb) {
    writeAll({}, function () {
      if (cb) cb({ ok: true });
    });
  }

  /** Test hook: swap in a synchronous fake store. */
  function setStore(store) {
    adapter = store || null;
  }

  var api = {
    STORE_KEY: STORE_KEY,
    CACHE_VERSION: CACHE_VERSION,
    _migrate: migrate,
    normalize: normalize,
    keyFor: keyFor,
    structureFrom: structureFrom,
    save: save,
    load: load,
    merge: merge,
    list: list,
    remove: remove,
    clear: clear,
    _setStore: setStore,
  };

  if (typeof window !== "undefined") {
    window.__CineViewCache = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
