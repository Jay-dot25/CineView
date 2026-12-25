# CineView 3D extension readiness

## Assessment

**Experimental demonstration, not production-ready.** Subjective progress estimates, not measured guarantees: local fixture/snapshot demonstration 70%; public/store and real-cinema readiness 25%. The extension has not been verified against current live cinema pages or in a full installed-extension browser journey. Automated fixture results cannot establish those claims. The actual extension service worker did not start in the available headless Chromium during the attempted installed-extension test. A supported desktop Chrome/Edge manual run and store review remain necessary.

## Changes in this pass

- Redesigned popup, onboarding, supported/unsupported states, URL validation, settings and snapshot preview: `extension/popup.html`, `popup.css`, `popup.js`.
- Matched popup route detection to manifest protocols, corrected District HTTP messaging, applied saved viewer URL on next overlay open and cleaned overlay message/keyboard listeners on rebuild: `extension/routes.js`, `content.js`. Removed unused web-accessible resource declaration and clarified manifest description; retained existing permissions and existing icon.
- Added persistent modeled-layout/booking-site warning, unavailable-price handling, cautious status and accessibility language, disabled budget filtering for incomplete prices, and clarified standalone sample data: `src/components/{HUD,booking/SeatMatrix,embed/EmbedApp,viewer/ViewerShell,viewer/ExperienceIntelligence,viewer/ViewingControls}.tsx`, `src/app/embed/page.tsx`.
- Added popup and route unit coverage and browser snapshot/unknown-price coverage: `test/logic/popup.test.js`, `test/logic/route.test.js`, `e2e/embed-and-health.spec.ts`. Corrected bridge documentation in `README.md` and expanded `extension/README.md`.
- Preserved existing backend, payment work, migrations, 3D features and unrelated uncommitted changes. The archive `cineview-extension-unpacked.zip` contains the extension directory contents and README; it is an unsigned unpacked build, not a store release.

## Boundaries and blockers

- BookMyShow and District parsers have synthetic DOM/canvas/Konva test coverage only; current live integrations and synthetic seat clicks are unverified. Unknown status is conservatively unavailable. Selection, availability, price and payment must be confirmed on the actual booking site. CineView does not reserve or pay for a cinema seat.
- Geometry, category, sightlines, acoustics, recommendations and accessibility/route data are modeled, not a measured hall or accessibility survey. A zero parser price may mean unknown; this preview treats zero as unavailable rather than asserting it is free.
- A running Next.js viewer is required. A CineView account, booking database, PostgreSQL, booking/payment API, SSE and workers are **not** required for the extension viewer; those systems serve the separate sandbox app and remain experimental where documented. Real payment provider safety is not established.
- Viewer/content messages verify allowed origin and window source. The page-world hook is forgeable by host scripts; it wraps canvas drawing on BookMyShow pages and can record drawing text and shapes beyond seats. A remote viewer receives the map and must be trusted. Snapshot JSON enters the URL fragment and can persist in browser history. Review host permissions, page-world data minimization and disclosures before any release.
- `npm audit` reports 13 affected package entries: 3 critical, 4 high, 6 moderate. No forced upgrades or suppression were applied; see `docs/DEPENDENCY_AUDIT.md`. `npm ls --all` exits 1 due to the existing Vite/@types/node peer mismatch.
- Durable multi-instance consumer checkpoint deadline failed in final sequential regression, as in prior runs; cause is unresolved. Docker and graceful watchdog shutdown were not verified. The browser viewer test observed 401/404 and blocked external sample-video requests while still passing; no assumption that external media works in this sandbox.

## Final sequential validation

The final run used the dedicated local PostgreSQL test database and the available headless Chromium; scripts ran one at a time. Results:

- Passed: `typecheck`, `lint`, `test:logic` (19 files), `test:engine` (154 tests / 30 files), `build`.
- Passed: `test:production-api`, `test:postgres`, `test:booking-recovery`, `test:payment-operations`, `test:pending-payment`, `test:pending-conversion-release`, `test:release-identity`, `test:release-concurrency`, `test:multi-instance`, `test:outbox`, `test:expiry`, `test:atomic-hold-expiry`, `test:expiry-worker`, `test:expiry-worker-partial`, `test:consumer`, `test:snapshot`, `test:durable-snapshot-expiry`, `test:durable-expiry-clock`, `test:replay`, `test:sse-replay`, `test:browser-replay`, `test:cross-instance-stale`, `test:browser-overflow`, `test:sse-outage`, `test:sse-backpressure`, `test:sse-shutdown`, `test:http-entrypoint`, `test:supervisor-entrypoint`.
- Failed: `test:multi-instance-durable`: observer consumer checkpoint did not reach committed revision by the unchanged deadline. The suite continued after this failure, so the overall regression is not green.
- Playwright: 7/7 passed, including standalone snapshot/unknown price and responsive viewer tests; this is not an installed-extension test. Earlier iterations of the new test timed out due to incorrect navigation locators; corrected to follow the actual tools/analysis/details path, without weakening assertions.
- Manifest referenced files exist (15 references); ZIP integrity passed; `npx drizzle-kit check` and `git diff --check` passed. Dependency audit and `npm ls` findings above remain open.

## Install and demonstrate

1. In the project root run `npm ci` and `npm run dev`. The default viewer is `http://localhost:3000/embed`. If you use a different viewer, configure it in the popup; non-loopback viewer URLs require HTTPS.
2. In Chrome go to `chrome://extensions` (Edge: `edge://extensions`), enable Developer mode and select **Load unpacked**, choosing the repository's `extension/` directory. Alternatively extract `cineview-extension-unpacked.zip` and select the extracted directory. Reload any already-open fixture/booking tab.
3. For a controlled local demonstration, open `http://localhost:3000/test/district-seatmap.html`, wait for its synthetic map, and open CineView. This is a fixture, not real inventory. `/embed` opened alone shows a synthetic sample; snapshot preview accepts a CineView layout JSON payload. Browser extension flow remains to be manually verified in the target browser.
4. For a live page experiment, set `EMBED_ALLOWED_ORIGINS` to its exact trusted parent origin (for example `https://in.bookmyshow.com`), restart the viewer and visit that site's seat-selection page. Add only origins you trust. No live site compatibility is claimed; if extraction, framing or selections fail, use the cinema site directly and verify all choices there.
