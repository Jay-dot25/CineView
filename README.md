# CineView 3D

**Pick a seat by actually sitting in it.**

CineView 3D is a District-style movie booking app for **Vijayawada, Andhra
Pradesh**. Pick a film, pick a theatre and showtime, tap a seat on the 2D map,
then press **View in 3D** and walk into the *exact same* auditorium, where the
very seat you tapped is waiting for you. The 2D matrix stays on screen beside the
3D hall, so either view can drive the other. A geometry-aware recommender can find
the best spot for how *you* like to watch a film, and you book it without ever
leaving the flow.

CineView also ships as a **Manifest V3 Chrome extension**: on a live seat-layout
page (District) it scrapes the real matrix and opens *that* auditorium in 3D
through a dedicated [`/embed`](#chrome-extension) route.

> Prototype scope: no auth, payments, multi-city or database. Seat inventory is
> an in-memory server store keyed by showtime, with 2.5-second polling +
> `BroadcastChannel` sync across tabs.

---

## Highlights

| Milestone | Feature |
| --------- | ------- |
| 1 | Parametric auditorium, 2D seat map to 3D scene, camera rig, live trailer, geometry seat score |
| 2 | Contoured instanced chairs, booked-seat silhouettes, multi-seat selection, lock, book, ticket |
| **3** | **Three auditorium presets, Compare Screens drawer, preference-based seat recommender** |
| **4** | Sculpted chairs, anatomically proportioned audience, cinematic lighting |
| **5** | District-style Vijayawada app + an explicit 2D seat matrix that drives the 3D hall |
| **6** | **`/embed` viewer + Chrome extension that turns a live District seat map into the same 3D hall** |
| **7** | **Saved-layout cache, persistent 2D panel inside 3D, per-seat undo, and a design pass with a measured type and colour system** |

### Milestone 7 in detail, one surface, two views

The 3D view is no longer a takeover. It is a frame with an opaque header, a
collapsible 2D seat matrix on the left of a desktop canvas, and a `2D Map` /
`3D View` pair of tabs on a phone. Both views read one store, so a seat clicked
in either place is the same seat, and every selected seat appears as a removable
chip in the HUD alongside **Undo** and **Clear**.

Selection is never carried across rooms. Opening a seat map always starts empty,
the camera always starts in Aerial, and the only things that move it into Seat
View are a seat click and **Suggest seats**. The extension follows the same rule:
it injects one button on a seat-layout route, injects nothing anywhere else, and
never opens the overlay without a click.

### Design system

| Token | Value |
| --- | --- |
| Type | IBM Plex Sans 400/500/600/700, IBM Plex Mono 400/500/600, self-hosted woff2 |
| Dark surfaces | `#0E0F11`, `#111214`, `#18191C`, `#202226`, `#2A2D32`, `#3A3E45` |
| Light surfaces | `#FBFAF7`, `#F5F3EE`, `#ECEAE3`, `#DFDCD2`, `#C8C4B8` |
| Accent | muted cinema crimson `#C4645E` / `#AE4B45` / `#94403B` / `#783532` |
| Status | matte `#4F7D5C`, `#9A7B3F`, `#A4544C` |
| Radii | 2px, 4px, 6px. Nothing rounder |
| Elevation | four single shadows, no glow and no coloured halos |

No gradients as decoration, no glassmorphism, no icon library, no emoji, no
pill-shaped controls, and motion is limited to a 140ms colour transition.

### Milestone 5 in detail, the 2D map *is* the source of truth

Real halls are not symmetric. Capital Cinemas SC 3 prints a back row of 14 GOLD
seats, a 6-seat left wing on rows J–H that shrinks to 3 seats from row G onward,
a 2-column centre aisle and a cross-aisle between F and E. Milestone 4's
parametric generator could describe none of that.

So the generator is gone. Every screen is now authored as a literal seat matrix:

```ts
// src/data/vijayawadaData.ts
function capitalSc3Grid(): AuditoriumGrid {
  const COLS = 22;
  const blank = () => Array.from({ length: COLS }, () => null);
  // null  to void: walkway, cut-out, or aisle
  // seat  to { kind: "seat", number, tier }
}
```

`buildGridLayout()` (`src/config/theatreGeometry.ts`) is the single place that
turns that matrix into world coordinates, so the two views cannot disagree:

| Concern | Rule derived from the matrix |
| ------- | ---------------------------- |
| X position | `x = (col − centreOfOccupiedCols) · pitch`, an asymmetric wing lands off-axis |
| Z position | rows walked **front to back**; each cross-aisle adds its own landing depth |
| Y (rake) | `y = physicalRowIndex · riserHeight`, cross-aisles excluded from the count |
| Chairs | one per non-null cell, nothing anywhere else |
| People | one per `booked` seat, at that seat's exact `(x, y, z)` |
| Walkways | interior void runs become lit floor strips **on their own tread**, so they step with the rake |
| Tier prices | `3D GOLD : ₹330` / `3D EXECUTIVE : ₹212` come straight from the grid's tiers |

Because rows are authored the way a booking page prints them (back row first)
but the rake must be built from the screen backwards, `AuditoriumGrid.rowOrder`
declares the authoring order and the layout sorts by *physical* index. Without
that, Row Z, the gold back row, would have been rendered in front of Row AA.

Everything else survives from earlier milestones: sculpted instanced chairs,
proportioned audience, Seat Quality Score, Seat/Aerial/Side cameras and trailer
playback all operate on the new grid seats.

### Milestone 4 in detail, visual realism

The bright seat-map colours are now **2D-only**. In the 3D hall every surface is
a real material and every chair is a sculpted, instanced mesh:

| Tier | Upholstery | Detail |
| ---- | ---------- | ------ |
| Normal | crimson woven fabric `#6b1420`, roughness 0.86 | waterfall pan, side bolsters, lumbar curve |
| Executive | deeper burgundy weave `#521019`, roughness 0.88 | deeper pan, taller back |
| Premium | charcoal stitched leather `#23262e`, roughness 0.45 | sheen via IBL, sculpted headrest cheeks |
| Recliner | espresso/obsidian leather `#1c1917`, roughness 0.38 | calf-rest, centre console, amber under-glow |

Every hard edge is bevelled or lofted (`src/utils/proceduralGeometry.ts`):
`loftGeometry` sweeps a rounded-rectangle cross-section along the cushion or
backrest curve, `slab` extrudes a rounded profile with bevelled caps, and `limb`
tapers between two points for stanchions, necks and limbs. Both chairs and
people are merged into **one geometry per part** and drawn with a single
`InstancedMesh`, a 210-seat house is ~25 draw calls.

**Selection is light, not paint.** Selected seats get an illuminated seat-frame
outline, a soft cyan rim wash behind the headrest and a floating `G-10`-style
tag above the chair. The upholstery colour never changes.

**The audience is anatomical.** Heads are a 0.19 × 0.23 m squashed cranium with
a tapered jaw, ears and nose, topped by a hair dome; necks are 0.11 m; shoulders
span 0.44 m; upper arms angle down and forearms rest on the armrests; thighs,
knees and shins are seated. Eight merged parts per person, one `InstancedMesh`
each, with per-instance skin, hair and attire colours from muted palettes
(charcoal, navy, olive, burgundy, denim, grey) plus ±4 cm stature and ±4° head
yaw. The seated eye line lands on **1.13 m** and the crown on **1.25 m**, which
is exactly what the obstruction maths in `seatScoring.ts` assumes.

Two physical constraints were measured, not guessed:
- chairs must fit their row pitch (widest standard chair 0.55 m against a
  0.55 m pitch, recliner 0.77 m against 0.80 m, bolsters and armrests are
  tucked *inside* the seat width so neighbours never interpenetrate), and
- **no chair may rise above the sightline of the seat behind it.** The reclining
  backrest pivots at the seat pan so a deep recline travels backwards instead of
  upwards; in the gentlest hall (0.24 m rake) every headrest stays ~0.17 m below
  the eye.

Lighting is now a four-source rig rather than flat ambient: the screen
(`RectAreaLight` + wide bounce), warm aisle step lights, recessed wall sconces,
and sparse cool ceiling downlights, with a procedural `RoomEnvironment` IBL so
leather and metal have something to reflect. Fixtures are emissive discs
wherever a real light would not pay for itself, the hall runs on ~17 point
lights instead of 40. Milestone 5 keeps that rig and simply derives its
geometry (aisle positions, hall length, sconce count) from the grid instead of a
preset.

### Milestone 3 in detail, the geometry engine

The Seat Quality Score and the four recommendation presets were introduced
here, and they now run unchanged on the new grid seats:

- **Best Overall (THX sweet spot)**, highest composite score.
- **Best Adjacent Pair (2 Together)**, contiguous pair, no aisle split.
- **Max Screen Immersion**, widest useful FOV without neck strain.
- **Easy Aisle Access**, best seat on a walkway.

A fixed 40° "sweet spot" cannot describe a hall this wide (a 20 m screen
subtends ~99° from the middle of the rake), so each screen declares a *design
row*, and the reference FOV and eye-to-screen distance are measured there. Seats
that reproduce those reference values score highest. Verified on SC 3: the
sweet spot lands on Row F, the front two rows bottom out at 23–32/100, and the
₹330 GOLD back row scores ~60, real, not marketing.

---

## Architecture

```mermaid
flowchart TD
    subgraph Data["Catalogue"]
        V["vijayawadaData.ts<br/>5 movies · 3 theatres · 4 screens<br/>literal AuditoriumGrid seat matrices"]
        M["Movie pages<br/>dates · filters · showtime pills"]
    end

    subgraph Grid["Grid engine"]
        B["buildGridLayout(grid, showtimeId, occupancy)<br/>x · y · z · risers · aisles · tiers"]
        P["presetFromLayout()"]
        S["seatScoring.ts<br/>FOV · neck tilt · off-axis · distance · sightline"]
        R["recommendSeats()<br/>4 preference presets"]
    end

    subgraph State["Shared state"]
        Z["useBookingStore (Zustand)<br/>showtimeId · screening · seats · selection<br/>cameraMode · recommendMode · booking"]
    end

    subgraph View["React view layer"]
        MAT["SeatMatrix.tsx<br/>the matrix, cell for cell"]
        O3["View3DOverlay.tsx<br/>full-screen hall"]
        R3["R3F Canvas<br/>CinemaEnvironment · Screen3D · Seats3D · CameraRig"]
        D["HUD.tsx<br/>modes · quality card · recommender · checkout"]
    end

    subgraph API["Server"]
        A["/api/seats?showtime=…<br/>in-memory inventory, 3 min locks"]
    end

    V --> M --> Z
    V --> B
    B --> MAT
    B --> R3
    B --> P --> S --> R
    R --> Z
    Z --> MAT
    Z --> O3 --> R3
    Z --> D
    A <-->|"poll 2.5 s + BroadcastChannel"| Z
    MAT -->|"toggleSeat(id)"| Z
    R3 -->|"toggleSeat(id)"| Z
```

**Data flow, once per showtime:** `loadScreening(showtimeId)`  to 
`buildGridLayout(grid, id, occupancy)` to `presetFromLayout`  to 
`scoreAllSeats` to `findBestAvailable` to store update. The **2D map and the 3D
hall render the very same `Seat[]`**, which is why a selection survives the trip
into 3D and back, and why occupancy can never drift between the two views.

---

## The grid engine

Nothing in the scene is hand-placed, but nothing is invented either. A screen is
a matrix, and one function resolves it:

```
AuditoriumGrid = {
  gridCols, rows: [ { kind: "row",   label, cells: (SeatCell|null)[] }
                  | { kind: "aisle", label } ],
  tiers:   [{ id, label, price, category }],
  seatPitch, rowSpacing, aisleRowDepth, riserHeight, startZ,
  screenWidth, screenHeight, ceilingHeight, sideMargin,
  rowOrder?: "backToFront" | "frontToBack",
}
```

Resolved per seat row `p` (0 = front):

```
y(p)      = p · riserHeight
x(col)    = (col − centreOfOccupiedCols) · seatPitch
z         = runs front to back, + rowSpacing per seat row,
                            + aisleRowDepth per cross-aisle landing
screenZ   = startZ − max(3.2, rowSpacing · 2.4)
```

A cross-aisle landing sits at the level of the **row in front of it**, so the
row behind steps up one riser off the landing, the step you actually walk up.
Treads are solid from the ground to their top (a real raked floor, no floating
slabs), the front row's tread *is* the floor plane, and treads are emitted
front to back so render order matches the house.

`presetFromLayout()` projects a resolved grid into the row table the scoring and
camera modules consume, so `seatScoring.ts` never needs to know which hall it is
looking at. Adjacency and aisle tests are now matrix-based
(`gridCol ± 1`, neighbour column is void) rather than world-space gap thresholds
,  which is why a cut-out can never be mistaken for an aisle.

### Occupancy

`occupancyFor(showtimeId, row, col, …)` is a `mulberry32` hash of
`showtimeId:row:col`, blended with a centrality weight so the middle fills first
and the front corners stay empty. It is calibrated so the *mean* over the house
reproduces the requested ratio, which is what the availability pills
(`Available` / `Filling fast` / `Almost full`) then report, the pill always
describes the hall you are about to open.

### Verified for Capital Cinemas SC 3

| Check | Result |
| ----- | ------ |
| Row Z | 14 seats, `3D GOLD`, ₹330, highest `y`, farthest from screen |
| Rows J / I / H | 20 seats, 6-seat left wing (cols 1–6) + 14-seat right block |
| Rows G / F / E–AA | 17 seats, 3-seat left wing (cols 4–6), cols 1–3 void |
| Centre aisle | cols 7–8 void in every row |
| Cross-aisle | between E and F, landing 1.50 m, row F steps up 0.30 m |
| Treads | 13 solid, front to back, none below ground |
| Chairs / people | 0 overlap at 0.56 m pitch; one person per booked seat |

---

## SMPTE / THX geometric scoring formulas

Every seat is scored on five measurable quantities.

**Horizontal field of view**, the angle the screen's left and right edges
subtend at the eye:

```
vL = (−W/2 − ex, cy − ey, sz − ez)      vR = (+W/2 − ex, cy − ey, sz − ez)
FOV = acos( (vL · vR) / (|vL| · |vR|) )
```

**Neck tilt**, upward angle to the screen centre; **off-axis**, horizontal
deviation from the screen's centre line:

```
neckTilt = atan2(cy − ey, |ez − sz|)
offAxis  = atan2(|ex|, |ez − sz|)
distance = |screenCentre − eye|
```

**Sightline obstruction**, the booked seat in the row ahead (same column, with
a `0.9 · pitch` tolerance) blocks the view when the top of its head rises above
the sightline to the bottom of the screen:

```
atan2(headTopY − ey, ez − z_front)  ≥  atan2(screenBottomY − ey, |ez − sz|)
```

### Sub-scores

The key design decision is that a fixed THX angle cannot describe a
premium-large-format hall: a 22 m IMAX screen subtends ≈ 93° in the middle of
the rake, so a fixed 40° target would always elect the back wall. Instead each
preset declares a **design row** (default `rowFraction = 0.68`, the classic
≈ two-thirds-back sweet spot) and the reference FOV and distance are *measured*
there. Overridable via `preset.scoring`.

```
reference.FOV      = 2 · atan( (W/2) / hypot(dz, cy − ey) )   at the design row
reference.distance = |screenCentre − eye_design|

fovScore(f)   = 100 · exp( −((f − refFOV) / σ)² )      σ = 13° if f > ref else 18°
neckScore(t)  = 100                        for −20° ≤ t ≤ 15°
                100 − 3(t − 15)            for t > 15°
                100 − 2.5(−t − 20)         for t < −20°
centerScore(o)= 100 − 3·o
distScore(d)  = 100 − 6·|d − refDistance|
obstructed    to 35
```

> The FOV curve is deliberately asymmetric: going wider than the design angle
> becomes head-turning quickly (tight σ), going narrower slowly loses immersion , 
> which is why rear rows of an IMAX still score well.

### Composite

```
score = 0.34·fovScore + 0.24·neckScore + 0.16·centerScore
      + 0.13·distScore + 0.13·sightlineScore        to clamped 0…100
```

| Sub-score | Weight | Rationale |
| --------- | ------ | --------- |
| FOV | 34 % | Immersion is the primary job of seat geometry |
| Neck tilt | 24 % | Fatigue accumulates over a 2 h runtime |
| Centre alignment | 16 % | Off-axis seats distort and lose LFE imaging |
| Distance | 13 % | THX reference seat ≈ 1.8 × screen height |
| Sightline | 13 % (0 or 100 · 35 when blocked) | Hard penalty, but rare |

---

## Run it locally

```bash
npm install
npm run dev          # http://localhost:3000
```

Walk the three steps: **`/`** to pick a film to **`/movie/[id]`** to pick a
showtime to **`/book/[showtimeId]`** to tap seats to **View in 3D**.

The booking page renders the matrix server-side, so the seat grid is in the HTML
on first paint; the 3D hall is a client-only R3F canvas and is code-split.

| Script | What it does |
| ------ | ------------ |
| `npm run dev` | Next.js dev server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint (configure on first run) |

### Custom trailer

Each film in `src/data/vijayawadaData.ts` carries a `trailerUrl`; drop an MP4 at
`public/trailer.mp4` to override them all. The video is mapped onto the screen
mesh with `THREE.VideoTexture`; if it is missing or blocked the screen falls back
to an animated canvas so the app always works offline. The in-3D HUD controls
play/pause and mute.

## Deploy to Vercel

The app is a stock Next.js 14 App Router project, no environment variables.

```bash
npm i -g vercel
vercel              # preview deployment
vercel --prod       # production
```

Or import the GitHub repo at <https://vercel.com/new>: the framework preset is
detected automatically, `npm run build` is the build command and `.next` the
output. Note the `/api/seats` route keeps inventory **in memory per serverless
instance**, so on Vercel it behaves as a demo consistent within an instance and
across tabs (via `BroadcastChannel` + polling). Swap `src/app/api/seats/route.ts`
for Redis/Postgres if you need multi-instance persistence.

---

## Project layout

```
src/
  app/
    page.tsx                          step 1, hero + movie grid
    embed/page.tsx                    full-screen 3D viewer for the extension
    movie/[id]/page.tsx               step 2, dates, filters, theatre cards
    book/[showtimeId]/page.tsx        step 3, 2D seat map + "View in 3D"
    terms/page.tsx                    terms of use
    privacy/page.tsx                  privacy notice
    api/seats/route.ts                per-showtime in-memory inventory + locks
  data/vijayawadaData.ts              movies, theatres, screens, literal seat matrices
  config/
    theatreGeometry.ts                the grid engine: buildGridLayout, occupancy, adapter
    theatreConfig.ts                  shared seat/human geometry + palette
  types/index.ts                      AuditoriumGrid, GridLayout, Seat, Showtime, Movie…
  store/useBookingStore.ts            Zustand: showtime-scoped screening, selection, booking
  utils/
    gridScene.ts                      grid to treads, walkways, row spans
    seatScoring.ts                    geometry scores + recommendation presets
    proceduralGeometry.ts             loft / bevel-slab / limb builders + geometry merge
  hooks/useSeatSync.ts                per-showtime polling + BroadcastChannel
  lib/seatApi.ts                      typed client for /api/seats
  components/
    ui/icons.tsx                      inline geometric SVG set (no icon library)
    ui/skeletons.tsx                  skeleton loaders for every async surface
    viewer/ViewerShell.tsx            header + 2D panel + pane switcher, shared
  fonts/                              self-hosted IBM Plex Sans/Mono woff2
  embed/
    bridge.ts                         postMessage contract + runtime guard
    payloadToGrid.ts                  scraped payload to AuditoriumGrid
    embedScreening.ts                 payload to scored Screening
  components/
    embed/EmbedApp.tsx                /embed shell: handshake + selection mirror
    site/Navbar.tsx                   locked Vijayawada location, search, Movies tab
    site/Poster.tsx                   procedural poster art (no licensed stills)
    site/ShowtimeList.tsx             date strip, filter pills, theatre cards
    booking/BookingScreen.tsx         step 3 shell: switcher, tiers, CTA, checkout bar
    booking/SeatMatrix.tsx            the printed matrix, rendered cell for cell
    booking/View3DOverlay.tsx         full-screen 3D hall + HUD
    SceneCanvas.tsx                   R3F <Canvas> (client-only)
    CinemaEnvironment.tsx             grid-derived treads, walkways, lighting rig
    Screen3D.tsx                      trailer + glow, sized from the layout
    Seats3D.tsx                       sculpted chairs, seated audience, selection overlays
    CameraRig.tsx                     grid-framed Aerial / Side / Seat View
    HUD.tsx                           modes, quality card, recommender, trailer, checkout
    BookingModal.tsx                lock to confirm to ticket
bms-seat-mapper/
  hook.js, content.js, …            the standalone BookMyShow seat-mapper
                                    reference this project forked its canvas
                                    extraction from — kept byte-for-byte
                                    untouched as the upstream reference; the
                                    maintained copy lives in extension/
                                    (bmsMapperHook.js, bmsMapperEngine.js,
                                    bmsParser.js). Do not edit this folder.
```

## Chrome extension

The extension injects a **View in 3D** button on seat-layout pages and hosts a
full-screen `/embed` viewer in an overlay iframe. The scraped page becomes an
`AuditoriumGrid` exactly like the built-in screens, so the 3D hall, the Seat
Quality Score and the camera rig all work unmodified.

```
district.in seat layout  ->  scrape  ->  payload  ->  postMessage  ->  /embed  ->  3D hall
                                                                        |
                                     selection mirrored back as clicks  |
                                the page's own seat buttons, kept in sync

Install (unpacked):

```bash
npm run dev                                  # serves /embed on :3000
# chrome://extensions to Developer mode to Load unpacked to ./extension
```

Then open `test/fixtures/district-seatmap.html` over http (content scripts do
not run on `file://`) and press **View in 3D**. Full details, the message
contract and the payload schema live in
[`extension/README.md`](extension/README.md).

### What the scraper has to get right

| Concern | Handling |
| ------- | -------- |
| Row labels | Majority vote of each seat's own id/aria label (`"H-12"` to `H`), then the row container, then a letter fallback |
| Aisles & cut-outs | `colIndex` is derived from on-screen X, so gaps survive as **missing** columns, `gridCols` is the max column, not `seats.length` |
| Row order | Payload rows are physical front to back; `AuditoriumGrid` is authored back to front, so the converter reverses and declares `rowOrder` |
| Tiers & prices | `data-price`/`data-tier` attributes to a legend row printed above the block (`3D GOLD ₹330`) to nearest preceding named sibling |
| Selecting in 3D | Every seat DOM node gets `data-cineview-seat`, so the content script clicks the real button rather than faking state |
| Scope | The tightest ancestor of the "SCREEN THIS WAY" caption that still holds the grid: navbars, date pills, filters and the footer never enter the candidate set |
| Double counting | One candidate per seat region (an accepted element drops its descendants), then centres within 8px are merged |
| Tile size | Rendered 16 to 48px square-ish, within 25% of the modal tile: filter pills and logos are excluded by geometry, not by name |
| Status | Disabled / `aria-disabled` / cross glyph / booked token, then a verified active fill that differs from both the available and booked fills |
| Scrolled rows | Positions come from the scroll container's content box, so an off-screen row still lands on the right `rowIndex` and the aisle keeps its width |

## Seat inventory API

`/api/seats` is keyed by **showtime**, so two shows in the same hall never share
inventory. Starting occupancy is the deterministic `mulberry32` pattern, and
mutations are applied on top:

| Request | Effect |
| ------- | ------ |
| `GET /api/seats?showtime=<id>` | full `{ seatId: "available" \| "locked" \| "booked" }` snapshot |
| `POST { action: "lock",   showtime, ids }` | available to locked, 3-minute TTL |
| `POST { action: "unlock", showtime, ids }` | locked to available |
| `POST { action: "book",   showtime, ids }` | available/locked to booked |

Expired locks are swept on every request, and the client mirrors the server in
other tabs over `BroadcastChannel` while polling every 2.5 s.

## Chrome extension (source)

```
extension/
  manifest.json      MV3: permissions, content scripts, popup, icons
  seatParser.js      scoping, leaf/tile filtering, status, scroll-safe geometry
  layoutCache.js     savedScreens structure cache in chrome.storage.local
  content.js         route watcher, the one button, the overlay, the mirror
  content.css        scoped high-specificity styling
  background.js      stateless service worker (popup to tab)
  popup.html/js      viewer URL, saved-screen list, manual launch
  icons/             generated 16/48/128 px badges
test/fixtures/
  district-seatmap.html   static District-shaped page for local testing
```

## Tech

Next.js 14 (App Router) · TypeScript · Tailwind CSS · Three.js ·
React Three Fiber / drei · Zustand
