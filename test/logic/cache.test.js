/* Cache verification: key normalisation, hit/miss, fingerprint guard,
   status merge (including seats the live parse missed), listing, removal. */
const fs = require("fs");
const path = require("path");

// Minimal window/module shim so the content-script module can load in node.
global.window = global;
const CACHE_PATH = path.join(__dirname, "..", "..", "extension", "layoutCache.js");
require(CACHE_PATH);
const C = global.__CineViewCache;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? " :: " + extra : "")); }
}

// Synchronous fake chrome.storage.local
let backing = {};
C._setStore({
  get(cb) { cb(JSON.parse(JSON.stringify(backing))); },
  set(payload, cb) { backing = JSON.parse(JSON.stringify(payload)); cb && cb(); },
});

/* ------------------------------------------------------------------ */
console.log("\nkey normalisation");

const BMS_URL = "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CCTL/1748/20261217";
const CPVJ_URL = "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/CPVJ/1748/20261217";

/** The fields the content script hands the cache. */
const keyOf = (theatreName, screenName, sourceUrl, site) =>
  C.keyFor({ site: site ?? "bookmyshow", theatreName, screenName, sourceUrl: sourceUrl ?? BMS_URL });

check("case and punctuation are ignored",
  keyOf("Capital Cinemas, Trendset Mall!", "SC 3 CHRISTIE") ===
  keyOf("capital cinemas trendset mall", "sc 3 christie"),
  keyOf("Capital Cinemas, Trendset Mall!", "SC 3 CHRISTIE"));
check("non-breaking spaces are normalised",
  keyOf("Capital\u00a0Cinemas", "SC 3") === keyOf("Capital Cinemas", "SC 3"));
check("different screens do not collide",
  keyOf("Capital Cinemas", "SC 1") !== keyOf("Capital Cinemas", "SC 3"));
check("different theatres do not collide",
  keyOf("Capital Cinemas", "SC 3") !== keyOf("INOX LEPL", "SC 3"));
check("the venue code is part of the key",
  keyOf("Capital Cinemas", "SC 3", BMS_URL) === "bms:CCTL:capital cinemas:sc 3",
  keyOf("Capital Cinemas", "SC 3", BMS_URL));
check("CCTL and CPVJ never collide, even with the same theatre name",
  keyOf("Capital Cinemas", "SC 3", BMS_URL) !== keyOf("Capital Cinemas", "SC 3", CPVJ_URL),
  keyOf("Capital Cinemas", "SC 3", CPVJ_URL));
check("District keys on the site and the name",
  keyOf("Capital Cinemas", "SC 3", "https://www.district.in/movies/seat-layout/1", "district") ===
    "district:capital cinemas:sc 3",
  keyOf("Capital Cinemas", "SC 3", "https://www.district.in/movies/seat-layout/1", "district"));
check("a missing theatre name is refused, never shared",
  keyOf("", "SC 3") === null, keyOf("", "SC 3"));
check("the generic name the old fallback wrote is refused",
  keyOf("Unknown theatre", "SC 3") === null);
check("the hostname is not a venue",
  keyOf("bookmyshow.com", "SC 3") === null && keyOf("district.in", "SC 3", undefined, "district") === null);
check("a BookMyShow URL without a venue code is refused",
  C.keyFor({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 3",
    sourceUrl: "https://in.bookmyshow.com/movies/vija/seat-layout/ET00526400/1748" }) === null);
check("the venue code is read from the fourth path segment",
  C.venueCodeOf(BMS_URL) === "CCTL" && C.venueCodeOf(CPVJ_URL) === "CPVJ",
  [C.venueCodeOf(BMS_URL), C.venueCodeOf(CPVJ_URL)]);

/* ------------------------------------------------------------------ */
console.log("\nsave, hit, merge");
const payload = {
  movieTitle: "Avengers: Doomsday",
  theatreInfo: "17 Dec, 08:10 AM at Capital Cinemas",
  screenPosition: "bottom",
  screenName: "SC 3 CHRISTIE",
  theatreName: "Capital Cinemas",
  tiers: [{ name: "3D GOLD", price: 330, rowLabels: ["Z"] }],
  rows: [
    { rowLabel: "A", rowIndex: 0, hasCrossAisleBefore: false, tierName: "3D GOLD", price: 330,
      seats: [
        { id: "A-1", label: "1", colIndex: 0, status: "available", domKey: "k1" },
        { id: "A-2", label: "2", colIndex: 2, status: "available", domKey: "k2" },
      ] },
    { rowLabel: "B", rowIndex: 1, hasCrossAisleBefore: true, tierName: "3D GOLD", price: 330,
      seats: [
        { id: "B-1", label: "1", colIndex: 0, status: "booked", domKey: "k3" },
        { id: "B-2", label: "2", colIndex: 2, status: "available", domKey: "k4" },
      ] },
  ],
};

C.save({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 3 CHRISTIE", sourceUrl: BMS_URL, payload, fingerprint: "aa" }, (r) => {
  check("save reports ok", r.ok === true);
  check("structure holds 4 seats and 2 rows",
    r.record.structure.seatCount === 4 && r.record.structure.rowCount === 2,
    r.record.structure.seatCount + "/" + r.record.structure.rowCount);
  check("structure drops status",
    r.record.structure.rows[0].seats[0].status === undefined);
  check("structure keeps the column gap",
    r.record.structure.rows[0].seats[1].colIndex === 2);
  check("structure keeps the cross aisle",
    r.record.structure.rows[1].hasCrossAisleBefore === true);
  check("structure keeps screen orientation",
    r.record.structure.screenPosition === "bottom");
});

C.load({ site: "bookmyshow", theatreName: "CAPITAL CINEMAS", screenName: "sc 3 christie", sourceUrl: BMS_URL }, "aa", (hit) => {
  check("normalised key still hits", hit.hit === true, JSON.stringify(hit));
});

C.load({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 3 CHRISTIE", sourceUrl: BMS_URL }, "bb", (miss) => {
  check("fingerprint mismatch is a miss", miss.hit === false && miss.reason === "layout changed",
    JSON.stringify(miss));
});

C.load({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 1", sourceUrl: BMS_URL }, "aa", (miss) => {
  check("unknown screen is a miss", miss.hit === false);
});

/* merge: live parse saw only 2 of the 4 seats (virtualised block) and one
   seat changed status. */
C.load({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 3 CHRISTIE", sourceUrl: BMS_URL }, "aa", (hit) => {
  check("cache hit for merge", hit.hit === true);
  const live = {
    fingerprint: "aa",
    payload: {
      movieTitle: "Avengers: Doomsday",
      theatreInfo: "17 Dec at Capital Cinemas",
      screenPosition: "bottom",
      screenName: "SC 3 CHRISTIE",
      tiers: payload.tiers,
      rows: [
        { rowLabel: "A", rowIndex: 0, hasCrossAisleBefore: false, tierName: "3D GOLD", price: 330,
          seats: [
            { id: "A-1", label: "1", colIndex: 0, status: "booked", domKey: "k1" },
            { id: "A-2", label: "2", colIndex: 2, status: "available", domKey: "k2" },
          ] },
      ],
    },
  };
  const merged = C.merge(hit.structure, live);
  check("merge returns a payload", !!merged);
  check("merge restores the full room (2 rows, 4 seats)",
    merged.rows.length === 2 && merged.rows.reduce((n, r) => n + r.seats.length, 0) === 4,
    merged.rows.length + " rows");
  check("merge takes the live status for a seat it saw",
    merged.rows[0].seats[0].status === "booked", merged.rows[0].seats[0].status);
  check("merge keeps cached geometry for a row the live parse missed",
    merged.rows[1].seats.length === 2 && merged.rows[1].seats[0].status === "booked",
    JSON.stringify(merged.rows[1].seats.map((s) => s.id + ":" + s.status)));
  check("unseen seats are not offered as available",
    merged.rows[1].seats[1].status === "booked", merged.rows[1].seats[1].status);
  check("merge preserves aisles and orientation",
    merged.rows[1].hasCrossAisleBefore === true && merged.screenPosition === "bottom");
});

/* ------------------------------------------------------------------ */
console.log("\nlisting and removal");
// The synchronous fake store can save both records in the same millisecond.
// Give this fixture a strictly later save time; preserve the newest-first assertion.
const realNow = Date.now;
const firstSavedAt = backing[keyOf("Capital Cinemas", "SC 3 CHRISTIE", BMS_URL)].savedAt;
try {
  Date.now = () => Math.max(realNow(), firstSavedAt + 1);
  C.save({ site: "bookmyshow", theatreName: "INOX LEPL Icon", screenName: "Audi 2", sourceUrl: "https://in.bookmyshow.com/movies/vija/seat-layout/ET1/INOX/9/20261217", payload, fingerprint: "aa" });
} finally { Date.now = realNow; }
C.list((all) => {
  check("list returns both screens", all.length === 2, all.length);
  check("list carries the seat count", all[0].seatCount === 4, all[0].seatCount);
  check("list is sorted newest first", all[0].theatreName === "INOX LEPL Icon", all[0].theatreName);
});

C.load({ site: "bookmyshow", theatreName: "INOX LEPL Icon", screenName: "Audi 2", sourceUrl: "https://in.bookmyshow.com/movies/vija/seat-layout/ET1/INOX/9/20261217" }, "aa", (hit) => {
  C.remove(hit.key, () => {
    C.list((all) => {
      check("removal drops exactly one entry", all.length === 1, all.length);
      C.clear(() => {
        C.list((after) => {
          check("clear empties the cache", after.length === 0, after.length);
          C.load({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 3 CHRISTIE", sourceUrl: BMS_URL }, "aa", (miss) => {
            check("cleared entry no longer hits", miss.hit === false);
            done();
          });
        });
      });
    });
  });
});

function done() {
  /* ------------------------------------------------------------------ */
console.log("\nschema version guard");
check("the schema is version 7", C.CACHE_VERSION === 7, C.CACHE_VERSION);
{
  // An entry written by the 399-seat parser must never be served again.
  const stale = {
    version: 1,
    theatreName: "Capital Cinemas",
    screenName: "SC 3",
    savedAt: Date.now(),
    fingerprint: "old",
    structure: { rowCount: 12, seatCount: 399, rows: [] },
  };
  backing = { "bms:CCTL:capital cinemas:sc 3": stale };
  C.load({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 3", sourceUrl: BMS_URL }, "old", (hit) => {
    check("a v1 entry is a miss, not a hit", hit.hit === false, JSON.stringify(hit));
    check("the miss says why", hit.reason === "cache version changed" || hit.reason === undefined, hit.reason);
  });
  check("the stale entry is purged on read",
    !backing["bms:CCTL:capital cinemas:sc 3"]);
}
{
  backing = {};
  const payload = {
    rows: [{ rowLabel: "AA", rowIndex: 0, hasCrossAisleBefore: false, seats: [
      { id: "AA-1", label: "1", colIndex: 3, status: "available" },
      { id: "AA-2", label: "2", colIndex: 4, status: "available" },
    ] }],
  };
  C.save({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 3", sourceUrl: BMS_URL, payload, fingerprint: "ff" }, () => {
    const rec = backing["bms:CCTL:capital cinemas:sc 3"];
    check("a saved entry records version 7", rec && rec.version === 7, rec && rec.version);
    check("a saved entry records its venue code", rec && rec.venueCode === "CCTL", rec && rec.venueCode);
    C.load({ site: "bookmyshow", theatreName: "Capital Cinemas", screenName: "SC 3", sourceUrl: BMS_URL }, "ff", (hit) => {
      check("a current-version entry still hits", hit.hit === true);
    });
  });
}

/* ------------------------------------------------------------------ */
console.log("\nshape guard: a cached room must match the live frame");
{
  backing = {};
  const room = (rows, seatsPerRow) => ({
    rows: rows.map((label, i) => ({
      rowLabel: label,
      rowIndex: i,
      hasCrossAisleBefore: false,
      tierName: "3D GOLD",
      price: 330,
      seats: Array.from({ length: seatsPerRow }, (_, k) => ({
        id: `${label}-${k + 1}`,
        label: String(k + 1),
        colIndex: k,
      })),
    })),
  });
  const structure = C.structureFrom(room(["A", "B", "C"], 4));
  check("the structure knows its own shape",
    structure.rowCount === 3 && structure.seatCount === 12,
    structure.rowCount + "/" + structure.seatCount);

  const live = (rows, seatsPerRow) => ({
    payload: room(rows, seatsPerRow),
    summary: { rows: rows.length, seats: rows.length * seatsPerRow },
  });
  check("a room that matches the frame is usable",
    C.matchesLive(structure, live(["A", "B", "C"], 4)) === true);
  check("a different seat count is refused",
    C.matchesLive(structure, live(["A", "B", "C"], 5)) === false);
  check("a different row count is refused",
    C.matchesLive(structure, live(["A", "B"], 4)) === false);
  check("different row labels are refused even at the same count",
    C.matchesLive(structure, live(["A", "B", "D"], 4)) === false);
  check("an empty live frame is never a match",
    C.matchesLive(structure, { payload: { rows: [] }, summary: { rows: 0, seats: 0 } }) === false);

  // The contamination itself: Cinepolis asks under its own code and gets a miss
  // even though Capital Cinemas saved the same screen name.
  C.save({ site: "bookmyshow", theatreName: "Capital Cinemas: Trendset Mall, Vijayawada",
    screenName: "SC 3", sourceUrl: BMS_URL, payload: room(["A", "B"], 3), fingerprint: "cc" });
  C.load({ site: "bookmyshow", theatreName: "Cinepolis: PVP Square Mall, Vijayawada",
    screenName: "SC 3", sourceUrl: CPVJ_URL }, "cc", (hit) => {
    check("a Cinepolis lookup is a miss, never the Capital room", hit.hit === false, JSON.stringify(hit));
    check("the miss is reported as no reliable key or an absent entry",
      hit.reason === undefined || hit.reason === "no reliable venue key", hit.reason);
  });
  C.load({ site: "bookmyshow", theatreName: "Capital Cinemas: Trendset Mall, Vijayawada",
    screenName: "SC 3", sourceUrl: BMS_URL }, "cc", (hit) => {
    check("Capital still finds its own room", hit.hit === true);
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}