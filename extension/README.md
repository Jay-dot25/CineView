# CineView 3D: Chrome extension (Manifest V3)

Adds one compact **View in 3D** button to a live seat-layout page on
**BookMyShow** and **District**, and opens *that exact auditorium* in a
real-time 3D viewer.

```
district.in seat layout                  /embed (Next.js route)

  [seat][seat][seat] ...                  AuditoriumGrid
        View in 3D    ---- scrape ---->    buildGridLayout()
                      ---- post ------->    R3F 3D hall
  real seat buttons  <--- selection --     selection mirror
```

## Behaviour guarantees

| Guarantee | Where it is enforced |
| --- | --- |
| Nothing opens without a click | `content.js` has no auto-open path at all; `openOverlay` is reached only from the button and the popup |
| A click always shows something | the overlay mounts and paints before the parse; a failed scan shows an inline error with counts and Retry, never a blank frame |
| Nothing is injected off the seat route | `routes.js` allowlist, checked by `sync()` and by the popup before it asks the tab to do anything; `unmountButton()` on every route change |
| A supported tab that will not answer is explained, not dismissed | `popup.js` and `background.js` separate "no content script in this tab" (reload needed) from "this page is not supported" |
| Route changes are noticed | `pushState` / `replaceState` wrappers, `popstate`, `hashchange`, plus a 700 ms path poll |
| No phantom seat counts | container scoping from the screen caption, leaf-only candidates, a seat-signal test (number, mark, border or fill), 16 to 48px tile window, 8px centre dedupe |
| District's aisles survive | spacer cells are rejected before measuring, and columns come from the fixed cell grid, so a 2 cell aisle is two missing columns, not one |
| No guessed seat status | `statusFor()` requires a disabled mark, a booked class/aria token, or a fill that differs from both reference fills |
| A saved layout cannot go stale | cache entries carry a structural fingerprint and a schema version; a mismatch or an old version is a miss |
| A saved layout belongs to one hall | the key carries the BookMyShow venue code, and a hit must match the live row and seat counts |

## Install (unpacked)

1. Start the viewer:

   ```bash
   npm run dev          # http://localhost:3000
   ```

2. Open `chrome://extensions` and enable **Developer mode**.
3. **Load unpacked**, then select this `extension/` directory.
4. Visit a seat-layout page. A single button appears bottom-right; the toolbar
   popup can also open the viewer.

Set the viewer origin in the popup (defaults to `http://localhost:3000/embed`).

### Where the button appears

| Page | Support |
| --- | --- |
| `https://in.bookmyshow.com/.../seat-layout/...` | yes, the only BookMyShow route that gets a button |
| `https://district.in/.../seat-layout/...` | yes, the only District route that gets a button |
| `http://localhost:3000/test/district-seatmap.html` | yes, the bundled test page |
| `http://127.0.0.1:3000/test/district-seatmap.html` | yes, the same page by IP |
| any other `district.in` page (film, theatre, listing) | no |
| any other page | no |

The rule lives in one file, `routes.js`, and the content script and the popup
both call it, so they cannot disagree about a URL. `isSupportedSeatLayoutUrl()`
is the single predicate: a supported host **and** a `/seat-layout` pathname. A tab that was open before
the extension loaded has no content script in it: the popup then says
"Reload this tab once to connect CineView 3D" rather than pretending the page is
unsupported.
For a deployed viewer use e.g. `https://cineview.vercel.app/embed`, then add
that origin to `host_permissions` and `web_accessible_resources` in
`manifest.json`.

## How a live map reaches the 3D engine

`seatParser.js` runs five stages, each of which exists to stop a specific bug:

| Stage | Rule | Bug it prevents |
| --- | --- | --- |
| Scope | Start at the "SCREEN THIS WAY" caption and keep the tightest ancestor that still grows | The navbar, date pills, filters and footer all contain the word "seat": that is the `1121 seats` bug |
| Leaves | One candidate per seat region; ancestors of an accepted candidate are dropped | A `button > span > svg` seat counted three times |
| Tiles | Rendered width and height in 16 to 48px, aspect 0.75 to 1.35, then within 25% of the modal tile | Filter pills (wide), logos (huge) and decorative dots (tiny) |
| Status | Disabled / `aria-disabled` / cross glyph / booked token, then an active fill that differs from **both** the available and booked fills | Grey text read as "booked", and every active tile read as "selected" |
| Geometry | Seat positions measured in the scroll container's content box, columns snapped to the smallest observed pitch | Rows that scroll out of view landing on the wrong `rowIndex`, aisles collapsing |

Tier names and prices come from `data-price` / `data-tier` attributes, a legend
row printed above each block (`3D GOLD ₹330`), or the nearest preceding sibling
that names a class, in that order.

Every seat element is stamped with `data-cineview-seat="cv-…"` so a click in 3D
can find and click the **real** DOM node afterwards.

Each parse returns a summary the caller uses for the header readout:

```js
{ rows: 11, seats: 196, columns: 23, selected: 0 }
```

## Saved layouts

`layoutCache.js` keeps room structure in `chrome.storage.local`, never seat
status. That is what makes a repeat visit instant and, more importantly, immune
to a page that virtualises rows while you scroll.

```
bms:{venueCode}:{normalize(theatreName)}:{normalize(screenName)}
district:{normalize(theatreName)}:{normalize(screenName)}
value    savedScreens[key] = {
           theatreKey, theatreName, screenName, venueCode, savedAt,
           structure: { screenPosition, tiers, columns, rowCount, seatCount,
                        fingerprint, rows: [{ rowLabel, rowIndex,
                        hasCrossAisleBefore, tierName, price,
                        seats: [{ id, label, colIndex }] }] }
         }
```

The venue code is the fourth segment of a BookMyShow seat-layout URL:

```
in.bookmyshow.com/movies/{city}/seat-layout/{eventCode}/{venueCode}/{sessionCode}/{date}
                                                                 ^^^^^^^^
```

- **Why the code**: Cinepolis PVP Square Mall (`CPVJ`) and Capital Cinemas
  Trendset Mall (`CCTL`) both print `SC 3`, so a key of theatre and screen
  served one venue the other's saved room. The code is the only identifier
  BookMyShow guarantees.
- **No key, no cache**: a missing or generic venue name (`Unknown theatre`,
  `bookmyshow.com`, `district.in`) and a BookMyShow URL with no venue code all
  produce no key at all. The room is parsed fresh and not saved; a shared
  fallback entry is exactly how one hall's seats reach another.
- **Shape guard**: a hit is only usable when the cached `rowCount` and
  `seatCount` match the live frame. Two venues printing the same screen name
  cannot agree on 20 rows of 274 seats, and a truncated capture is caught the
  same way. A mismatch discards the entry and parses fresh.

- **Hit**: the viewer receives the cached geometry with the live status map
  merged in, and the header shows a `Saved layout` badge. Seats the live parse
  did not see keep their previous status; they are never offered as available.
- **Miss**: the fresh structure is written and the viewer gets live geometry.
- **Re-scan**: the header button posts `CINEVIEW_RESCAN`; the content script
  re-parses, overwrites the cache and replies with `rescan: true` so the viewer
  keeps the user's selection.
- **Fingerprint guard**: if the room was re-seated, the geometry fingerprint no
  longer matches and the entry is treated as a miss. Stale chairs never render.
- The popup lists every saved screen with row and seat counts, and offers
  per-entry delete and Clear saved screens.

## Seats the user already picked

BookMyShow lets a user choose seats before pressing **View in 3D**, and those
picks are what they opened the viewer to look at.

- The parser reports them as `selected`, reading the solid medium green BMS
  paints a picked seat (`#1ea83c` to `#2dc44d`, `g > r + 20 && g > b + 20`,
  alpha >= 0.5). An on-sale seat is the other way round: a white fill with a
  green or amber hairline, so the two never trade places.
- A repaint of one seat, with no `clearRect`, updates that seat's fill in the
  last full frame instead of being lost: the hook overlays the burst by
  position, so a single click on the page flips one chair in the 3D room.
- `/embed` turns each `selected` seat into a real store selection: it appears in
  the 2D map, the 3D hall and the bottom bar with its own price and Seat Quality
  Score, and can be removed one chip at a time.
- One or more picks opens the viewer in **Seat View** focused on the first of
  them; zero picks opens in **Aerial**. The two are never confused, because a
  camera inside the hall with no seat to sit in shows nothing.
- A re-scan preserves the user's selection and never re-adds the page's original
  picks, since the user may have removed them on purpose.

## Seat numbers are printed, not generated

A seat's label is the `fillText` string the page drew inside its box, and the id
is built from it. Deriving the number from the grid column is wrong on any hall
that numbers right to left: Cinepolis PVP Square Mall prints `20` on the
leftmost seat of a row and `1` on the rightmost, and rows restart their count
across aisles. `M` runs `13` to `1`, `L` to `H` run `17` to `1`, and `G` to `E`
run `20` to `4`, an aisle, then `3` to `1`. A duplicate label inside one row is
disambiguated in the id only, never in the label.

Front-row wheelchair spaces carry no number at all, just an icon in a
green-bordered box. They are kept as `W1`, `W2` and placed by their drawn
position rather than at the end of the row.

## Message contract

The viewer (`src/embed/bridge.ts`) and the content script share one contract:

```ts
// host page  ->  /embed
{ type: "CINEVIEW_LOAD_LAYOUT", payload: { … }, rescan?: boolean, layoutSource?: "live" | "cached" }

// /embed  ->  host page          one message per seat toggle
{ type: "CINEVIEW_TOGGLE_SEAT_APPLY", seatId, domKey, selected }

// host page  ->  /embed          the page's own 2D map was clicked
{ type: "CINEVIEW_TOGGLE_SEAT", seatId }

// /embed  ->  host page          ask for a fresh parse
{ type: "CINEVIEW_RESCAN" }

// /embed  ->  host page          handshake, repeated on request
{ type: "CINEVIEW_EMBED_READY" }

// host page  ->  /embed          "are you there?"
{ type: "CINEVIEW_PING" }
```

Selection is sent per seat rather than as a diff, so the content script can skip
a redundant click when the page already agrees with the intent. That makes an
echoed or repeated message harmless.

Because the content script may attach *after* the iframe loads, `/embed`
announces readiness three times (0 ms / 400 ms / 1200 ms) and also answers a
`CINEVIEW_PING`. The content script stores the parse until the handshake
completes, so a map is never dropped.

### Payload

```ts
{
  type: "CINEVIEW_LOAD_LAYOUT",
  payload: {
    movieTitle: string,
    theatreInfo: string,            // "17 Dec, 08:10 AM at Capital Cinemas Trendset Mall, Vijayawada"
    screenPosition: "bottom" | "top",
    tiers: Array<{ name: string; price: number; rowLabels: string[] }>,
    rows: Array<{
      rowLabel: string,
      rowIndex: number,             // physical order, 0 = closest to the screen
      hasCrossAisleBefore: boolean,
      tierName: string,
      price: number,
      seats: Array<{
        id: string,                 // "F-10"
        label: string,              // "10"
        colIndex: number,           // 0-based; gaps ARE the aisles
        status: "available" | "booked" | "selected",
        domKey: string              // maps back to the page's real DOM node
      }>
    }>
  }
}
```

Two details the converter handles so the 3D hall matches the page:

- **`colIndex` gaps are preserved.** `gridCols` is the maximum column seen, not
  `seats.length`, so a 3-seat wing + a 2-column aisle + a 14-seat block stays
  exactly that in 3D.
- **`rowIndex` is physical, front to back**, while `AuditoriumGrid` is authored
  back to front the way a booking page prints. The converter reverses on the way
  in and declares `rowOrder: "backToFront"`.

`hasCrossAisleBefore` means the walkway is **in front of** that row (closer to
the screen), so it is emitted between it and the row below it.

## BookMyShow

BookMyShow draws its seat map with **Konva**, and every seat is a `Group` whose
`attrs.seatObj` is the page's own decoded seat record. That is the primary
source: exact ids, exact rows, exact printed numbers, exact prices, exact
positions. Canvas draw-call scraping is kept as the fallback for a build with no
`window.Konva` (the local fixtures, and any A/B build that is not Konva), and the
DOM path stays for a venue that renders real elements.

| File | World | Role |
| --- | --- | --- |
| `bmsCanvasHook.js` | `MAIN`, `document_start` | Always installed, idempotent: reads the Konva stage on demand, and wraps the canvas methods as a fallback |
| `bmsParser.js` | isolated, `document_idle` | Turns the Konva seats, the recorded draw calls or the DOM into the viewer payload |

### The Konva scene graph

`window.Konva.stages` holds every stage on the page. The reader picks the one
with the most `attrs.seatObj` groups (falling back to the largest by stage area),
which is the room and not the minimap, then reads each seat directly:

| Field | Source |
| --- | --- |
| `seatId` | `seatObj.seatId`, also used as `domKey` |
| `rowLabel` | `seatObj.rowNumber` |
| `label` | `seatObj.displaySeatNumber`, else `cinemaSeatNumber`, else the child `Text` |
| `price` | `seatObj.curPrice` |
| `x`, `y` | `group.x() + rect.x()`, unzoomed stage coordinates |
| `fill`, `stroke` | the child `Rect`'s attrs |
| status | fill first (solid green is `selected`), then `seatType`, then `seatStatus` (1 on sale, 2 taken) |

Because the coordinates are the page's own and are not the current transform, a
pinch zoom, a pan, a showtime switch inside the SPA or a mobile re-layout cannot
change what the reader reports. A snapshot is taken **on demand**, when the user
clicks, so nothing depends on having caught the first paint.

### Installing on every page, and surviving a route change

The hook registers its `message` listener at `document_start` on **every**
bookmyshow.com page and never returns early on a route it does not recognise.
BookMyShow reaches `/seat-layout/...` by client-side routing, so a hook that ran
on the film page and bailed out because the URL had no seat layout in it would
be absent for the entire visit: the content script would then ask a world
nobody was listening in and every scan would come back with zero seats. Reading
the scene graph costs nothing until it is asked for, so the route decides when
the reader is used, not whether it exists.

A second copy of the file is a no-op, because `window.__CINEVIEW_BMS_HOOK_INSTALLED__`
is checked first. That matters for the injection below: two listeners would
answer each request twice.

### The handshake

One capture is one request per attempt, each with a **250ms** deadline, and at
most **four** attempts per scan. A silent world is retried, not trusted:

1. attempt 1 and 2 are plain requests;
2. if both go unanswered, the content script sends `CINEVIEW_INJECT_HOOK` to
   the service worker, which runs
   `chrome.scripting.executeScript({ target: { tabId }, files: ["bmsCanvasHook.js"], world: "MAIN" })`
   and answers `{ ok: true }`. Nothing is reloaded: Konva keeps every `seatObj`
   in memory, so the room is readable the moment the file lands;
3. the request is repeated. Four unanswered attempts end the scan with
   `hookAlive: false` and a reason, which the overlay prints.

Every reply carries telemetry, even a failing one, and the overlay's
diagnostics box shows it:

| Field | Meaning |
| --- | --- |
| `hookAlive` | the main world answered at all |
| `hasKonva`, `stageCount` | whether the page uses Konva, and how many stages it has |
| `seatGroupCount` | groups carrying `attrs.seatObj` on the chosen stage |
| `konvaError` | the error text, when reading the stage threw |

The reply is stripped to JSON primitives in the main world before it is posted:
seat nodes stay in-world, every seat field is a string, number or boolean, and
a page record holding a function or a nested object cannot make `postMessage`
throw `DataCloneError`. Konva's `getChildren()` collections go through an
array-like reader for the same reason they break naive code: they are not
`Array`s.

The DOM probe is a different path and is deliberately quiet: it is throttled to
one parse per 400ms and passes `{ quiet: true }`, so the page's own churn cannot
produce the forty identical `scan canvases=0` lines per second that read like a
broken loop. The logged parse is the one a click runs. The grid watcher is one
trailing debounce (300ms) with a 600ms floor between re-evaluations.

Tier headers and the screen caption come from the same stage: `Text` nodes that
are not inside a seat group, and an `Image` whose `alt` names the screen. The
caption's height decides `screenPosition`, so a flipped map is not silently
inverted.

Clicking a seat in 3D sends `cineview:bms-click-seat` with the seat id; the main
world finds that exact group, fires its own `click` and `tap`, and falls back to
a pointer sequence at the seat's live screen position only if the page ignored
it. The room is re-read after 120ms and the statuses are sent back, so the two
surfaces agree on what the page actually did.

```
[CineView 3D BMS] source=konva seats=274 rows=12 avail=40 booked=234 selected=0
  screen=bottom stages=2 tiers=3D EXECUTIVE 212 | 3D GOLD 330
```

### When Konva reports seats and the payload is still empty

The first live run of this reader reported `Konva seats: 274` in the overlay and
`source=konva` never appeared in the console. The parse body assigned `rows`
without declaring it, which is a `ReferenceError` under strict mode in the
isolated world, so the Konva branch died and the overlay could only say "no
seats found". The lesson is in the code now:

- `parse()` declares `rows` once, before any branch assigns it, and a static
  test asserts it. jsdom quietly creates a global for an undeclared assignment,
  a real V8 context throws, which is why this only appeared live.
- `konvaRows()` returns a report, not just rows: `extracted`, `used`,
  `dropped { noRow, noPosition, noLabel }` and a `dropReason`. A seat is kept
  when it has a row and a position; a missing number is only accepted for a
  wheelchair space the hook marked `accessible`.
- whenever the hook reported seat groups, one line is logged:

```
[CineView 3D BMS] konva debug: seatGroupCount=274 extractedSeats=274 usableSeats=274 parsedRows=12 dropReason=none sampleSeat={"seatId":"CCTL:Z:1","rowLabel":"Z","label":"1","x":186,"y":137,"width":22,"height":22,"price":227,"status":"available"}
```

- the overlay's diagnostics box shows `Konva rows` and `Konva drop` beside the
  hook telemetry, and when `Konva seats` is above zero the message says the
  records were read but could not be placed, with the drop reason, instead of
  "this map had no seat records in it".
- a parser that throws is reported as a parser error, not as an empty map.

Seat geometry is read defensively: the child `Rect` is found among direct
children and, failing that, inside a child sub-group (its offset summed in), and
every coordinate comes from `x()`/`y()`/`width()`/`height()` with the `attrs`
fallback, so a `NaN` can never quietly drop a seat.

### What the canvas fallback records

`clearRect`, `beginPath`, `rect`, `roundRect`, `moveTo`, `lineTo`, `arcTo`,
`fill`, `stroke`, `fillRect`, `strokeRect` and `fillText`. Every recorded
position is pushed through `ctx.getTransform()`, so the capture is in canvas
pixels and survives the page's own pan and zoom.

A frame ends, and the buffer resets, on four signals:

1. a `clearRect` covering at least half the canvas **after its rectangle is
   transformed**, which is what makes it work at any device pixel ratio and
   while the map is zoomed;
2. `canvas.width` or `canvas.height` being reassigned, which wipes the backing
   store;
3. a full-canvas background `fillRect`, also tested in transformed space;
4. more than 40ms with no draw calls: the next burst is a new paint tick.

A frame is judged by what it drew. A burst with **15 or more seat-number
`fillText` calls** is a whole room and replaces the frame; a smaller burst is an
incremental repaint (a selection highlight, a hover, a minimap tick) and is
painted onto the last full room by position. Merging *every* frame was the
`339 seats` bug; dropping the room for every small repaint was the `0 seats`
bug, and the threshold is what separates them.

The frame is also discarded outright when `canvas.width`/`height` is
reassigned, and when the page URL changes: a showtime switch inside BookMyShow's
SPA (`/1748/` to `/1749/`) paints a different room in the same canvas.

Every parse logs one line, whether or not it found anything:

```
[CineView 3D BMS] scan canvases=2 #0 1200x900 boxes=274 texts=289
  seatTexts=274 ACCEPTED | #1 150x110 boxes=8 texts=0 seatTexts=0
  rejected: too few numbers
[CineView 3D BMS] source=canvas seats=274 rows=12 labels=AA,...,Z status=263/9/2
[CineView 3D BMS] no seats: domSeats=0 canvasBoxes=0 canvasTexts=0 orphanNumbers=0
```

It wraps only, never redirects: every call still reaches the page with its
original arguments and return value, and a capture failure is swallowed rather
than thrown. It installs itself **only** on a `/seat-layout` pathname.

### Why there are no phantom seats

Every real BookMyShow seat, available and sold, prints a 1 to 2 digit number.
An aisle, an empty wing or the cross-aisle has no number and no box. The parser
pairs each number with the **smallest painted box containing it**, so a seat is
a numbered box and a gap is nothing at all. There is no spacer to mistake for a
chair.

Statuses come from the box colours, matching BookMyShow's own legend:

| State | Test |
| --- | --- |
| selected | solid green, `g > r + 25 && g > b + 25`, with light text |
| available | light fill with a green hairline, or the amber `Bestseller` border |
| booked | neutral grey, channel spread <= 18, luminance 140 to 246, no green or amber hairline |

The grey band matters: BookMyShow draws Sold seats at `#e0e0e0` to `#eeeeee`,
and an earlier version tested "is the fill light" before "is the fill grey",
so nearly every sold chair read as available.

### Diagnostics

Every parse logs one line, and a Konva parse logs its own because it is a
different kind of evidence:

```
[CineView 3D BMS] source=konva seats=274 rows=12 avail=40 booked=234 selected=0
screen=bottom stages=2 tiers=3D EXECUTIVE 212 | 3D GOLD 330
[CineView 3D BMS] source=canvas boxes=274 texts=289 dupes=0 seats=274 rows=12
labels=AA,A,B,C,D,E,F,H,I,J,Z status=263/9/2 tiers=3D EXECUTIVE 212 | 3D GOLD 330
```

`avail`, `booked` and `selected` are exact counts from the page's own records.
On the canvas fallback, `boxes` and `texts` are what the capture held, `dupes`
is how many coincident boxes were folded together, and `status` is available /
booked / selected.

### Coordinates

Canvas backing pixels are never compared with DOM client pixels directly. Both
go through the canvas's own measured box:

```
clientY = rect.top  + (canvasY / canvas.height) * rect.height
clientX = rect.left + (canvasX / canvas.width)  * rect.width
```

Row labels, tier headers and seats all end up in that one space, which is what
lets a sticky DOM rail label a canvas row at a device pixel ratio of 3.

### The overlay

A click on **View in 3D** mounts a full-screen overlay first and parses second,
so nothing can fail invisibly. The overlay carries a title bar with a live
status line and a close button, a loader with a spinner, and an error surface
that replaces the loader when something goes wrong.

| Failure | What the user sees |
| --- | --- |
| no seats found | "No seat grid found on this page", the reason, seat/box/number/row counts, **Retry Scan** |
| the viewer never answers in 5s | "The 3D viewer did not respond", the address, frame and handshake state, **Retry Scan** |
| the frame loads but never acknowledges | "The 3D viewer is not answering", handshake attempts, seats parsed |

`content.js` sends `CINEVIEW_LOAD_LAYOUT` on `CINEVIEW_EMBED_READY`, and also
re-sends every 300ms for up to 3s from the iframe's `load` until the viewer
replies `CINEVIEW_ACK`. That closes the race in both directions: the viewer may
mount before the host's listener exists, and the host may post before the
viewer's listener exists.

### Selection round trip

A DOM seat is clicked directly. A canvas seat has no element, so its page point
is stored (`seatActions`) and a full `pointerover`, `pointerenter`,
`pointermove`, `pointerdown`, `mousedown`, `pointerup`, `mouseup`, `click`
sequence is dispatched on the canvas at that coordinate; the frame is re-read
120 ms later and only the statuses are sent back.

### The minimap

Selection, not capture, ignores it: the parser picks the largest canvas that
carries at least ten seat numbers. The grey preview on the right has none.

## Testing without a real District account

No headless browser is available in this environment, so the repo ships a static
page that mimics a District seat layout (legend rows, spacer gaps, asymmetric
wings, a booked pattern and a "screen this way" marker):

```
public/test/district-seatmap.html     # served at http://localhost:3000/test/district-seatmap.html
public/test/bms-seatmap.html          # the BookMyShow room, served the same way
test/fixtures/district-seatmap.html   # the source copy
```

Start the app, load the extension, open
`http://localhost:3000/test/district-seatmap.html` and press **View in 3D**.
It must be served over **http**: content scripts do not run on `file://`. Both
`localhost:3000` and `127.0.0.1:3000` are allowed by `routes.js`.

`public/test/bms-seatmap.html` is the BookMyShow room: the grid is painted into
a canvas with its numbers, the minimap beside it has none, and clicking a seat
repaints it green. Load the extension there to exercise the canvas path.

`test/logic/bms-parser.test.js` drives the real `bmsCanvasHook.js` with
simulated draw calls and then the real `bmsParser.js` over the capture, so the
canvas path is tested without a browser. `test/logic/district-sc3.test.js` is
the same idea in a different direction: it
rebuilds the live SC 3 room cell by cell (12 rows, 271 seats, a 3 cell left wing,
two 2 cell vertical aisles and a cross aisle between F and E) and asserts the
exact row labels, seat numbers and column indices. If a spacer cell ever becomes
a seat again, that test reports 399 and the aisle assertions fail.

Clicking a seat on that page toggles it; clicking a seat in the 3D hall clicks
the matching button back on the page, which is the round trip the `domKey`
mapping exists for.

## Files

| File | Role |
| ---- | ---- |
| `manifest.json` | MV3 declaration: permissions, content scripts, popup, icons |
| `routes.js` | The single URL allowlist: BookMyShow and District seat-layout routes, plus the local test pages |
| `metadata.js` | Header text: leaf joining, chrome stripping, time and screen separation |
| `bmsCanvasHook.js` | Main-world Konva reader and canvas recorder, `document_start` on every BookMyShow page, idempotent, injectable on demand |
| `bmsParser.js` | BookMyShow parser: Konva first, then DOM, then canvas pairing |
| `seatParser.js` | Scopes, filters and measures the grid into the payload above |
| `layoutCache.js` | `chrome.storage.local` structure cache, hit/miss/merge |
| `content.js` | Route watcher, the one button, the overlay, the selection mirror |
| `content.css` | Scoped, high-specificity styling for the button and overlay |
| `background.js` | Stateless service worker; routes popup requests to the tab |
| `popup.html/js` | Viewer URL, saved-screen list, manual launch |
| `icons/` | Generated 16/48/128 px mark |

## Privacy

The extension reads only the page it runs on. It stores the viewer URL in
`chrome.storage.sync` and layout structures in `chrome.storage.local`, both on
your device. No analytics, no third-party requests, no credentials, and no page
content is ever transmitted off the machine. See `/privacy` for the full notice.
