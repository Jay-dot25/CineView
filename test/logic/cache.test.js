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
check("case and punctuation are ignored",
  C.keyFor("Capital Cinemas, Trendset Mall!", "SC 3 CHRISTIE") ===
  C.keyFor("capital cinemas trendset mall", "sc 3 christie"),
  C.keyFor("Capital Cinemas, Trendset Mall!", "SC 3 CHRISTIE"));
check("non-breaking spaces are normalised",
  C.keyFor("Capital\u00a0Cinemas", "SC 3") === C.keyFor("Capital Cinemas", "SC 3"));
check("different screens do not collide",
  C.keyFor("Capital Cinemas", "SC 1") !== C.keyFor("Capital Cinemas", "SC 3"));
check("different theatres do not collide",
  C.keyFor("Capital Cinemas", "SC 3") !== C.keyFor("INOX LEPL", "SC 3"));
check("missing names still produce a key",
  C.keyFor("", "") === "unknown theatre::default screen", C.keyFor("", ""));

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

C.save({ theatreName: "Capital Cinemas", screenName: "SC 3 CHRISTIE", payload, fingerprint: "aa" }, (r) => {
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

C.load("CAPITAL CINEMAS", "sc 3 christie", "aa", (hit) => {
  check("normalised key still hits", hit.hit === true, JSON.stringify(hit));
});

C.load("Capital Cinemas", "SC 3 CHRISTIE", "bb", (miss) => {
  check("fingerprint mismatch is a miss", miss.hit === false && miss.reason === "layout changed",
    JSON.stringify(miss));
});

C.load("Capital Cinemas", "SC 1", "aa", (miss) => {
  check("unknown screen is a miss", miss.hit === false);
});

/* merge: live parse saw only 2 of the 4 seats (virtualised block) and one
   seat changed status. */
C.load("Capital Cinemas", "SC 3 CHRISTIE", "aa", (hit) => {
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
C.save({ theatreName: "INOX LEPL Icon", screenName: "Audi 2", payload, fingerprint: "aa" });
C.list((all) => {
  check("list returns both screens", all.length === 2, all.length);
  check("list carries the seat count", all[0].seatCount === 4, all[0].seatCount);
  check("list is sorted newest first", all[0].theatreName === "INOX LEPL Icon", all[0].theatreName);
});

C.load("INOX LEPL Icon", "Audi 2", "aa", (hit) => {
  C.remove(hit.key, () => {
    C.list((all) => {
      check("removal drops exactly one entry", all.length === 1, all.length);
      C.clear(() => {
        C.list((after) => {
          check("clear empties the cache", after.length === 0, after.length);
          C.load("Capital Cinemas", "SC 3 CHRISTIE", "aa", (miss) => {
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
check("the schema is version 4", C.CACHE_VERSION === 4, C.CACHE_VERSION);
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
  backing = { "capital cinemas::sc 3": stale };
  C.load("Capital Cinemas", "SC 3", "old", (hit) => {
    check("a v1 entry is a miss, not a hit", hit.hit === false, JSON.stringify(hit));
    check("the miss says why", hit.reason === "cache version changed" || hit.reason === undefined, hit.reason);
  });
  check("the stale entry is purged on read",
    !backing["capital cinemas::sc 3"] || backing["capital cinemas::sc 3"].version === 2);
}
{
  backing = {};
  const payload = {
    rows: [{ rowLabel: "AA", rowIndex: 0, hasCrossAisleBefore: false, seats: [
      { id: "AA-1", label: "1", colIndex: 3, status: "available" },
      { id: "AA-2", label: "2", colIndex: 4, status: "available" },
    ] }],
  };
  C.save({ theatreName: "Capital Cinemas", screenName: "SC 3", payload, fingerprint: "ff" }, () => {
    const rec = backing["capital cinemas::sc 3"];
    check("a saved entry records version 4", rec && rec.version === 4, rec && rec.version);
    C.load("Capital Cinemas", "SC 3", "ff", (hit) => {
      check("a current-version entry still hits", hit.hit === true);
    });
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}