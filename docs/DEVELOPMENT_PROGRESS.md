# Multi-instance milestone — transactional foundation only

**Status: PARTIALLY COMPLETE; not ready for multi-instance production.** Historical entries below describe earlier stages. Existing uncommitted work was preserved.

Added `inventory_revisions` and `inventory_outbox` through Drizzle migration `0001_inventory_outbox`. Successful hold, release, confirmation and cancellation transactions atomically increment the showtime-scoped revision and insert one UUID-identified, empty-payload event; replayed idempotency keys do not create another event. The PostgreSQL `test:outbox` suite uses two pools to verify concurrent revisions, payment rollback, duplicate confirmation, privacy payload and an injected outbox-insert failure that rolls back the hold and revision. Existing local post-commit hub notification remains unchanged.

No outbox publisher or durable delivery has been implemented. Hold expiry occurs as a function of database time without a mutation/event; the read snapshot is also multi-query READ COMMITTED. Therefore these revisions are not a complete inventory history and must not be exposed as a client reconciliation baseline yet. Publisher leasing/retry, durable per-instance cursors, consistent snapshots, expiry strategy, LISTEN/NOTIFY, client gap handling, distributed rate limits, operational metrics and retention remain open. Pending rows currently accumulate without bound: **do not deploy this intermediate stage as production infrastructure**. See `docs/DISTRIBUTED_SYNC_PLAN.md` for the design decisions required before delivery.

Sequential verification on this stage: typecheck passed; lint passed with zero warnings; `npm test` passed (22 Vitest files, 128 tests, plus logic tests); build passed; production API integration passed; PostgreSQL booking, new outbox and two-process HTTP/SSE integration tests passed against PostgreSQL 17.12. The two-process test continues to show no immediate cross-instance SSE and later heartbeat convergence. `npm run test:e2e -- --config /tmp/cineview-playwright.config.cjs` passed 5 tests using fallback Chromium 158 and software SwiftShader; Playwright's pinned browser was unavailable. Viewer diagnostics included an unauthenticated 401, a 404 and a network-blocked sample trailer. Docker, hosted CI, real deployment proxy and real provider workflows were not tested. No outbox/SSE performance or reliability load measurement was performed.

---

# Development progress — Phase 0 security and verification follow-up

**Current status: PARTIALLY COMPLETE.** Earlier entries below are historical. Preserve their clock and PostgreSQL tests; no real payment was integrated.

- The limiter now ignores arbitrary forwarded IPs by default. The opt-in `CINEVIEW_TRUST_EDGE_CLIENT_IP=1` accepts only a validated single `X-CineView-Client-IP`; the edge must replace the header and block direct access. With no opt-in all clients share the `unknown` bucket. `test/engine/rateLimit.test.ts` exercises spoofing, malformed IPs, reset and trusted-edge behavior. No real proxy or shared distributed limiter was tested or implemented.
- Reviewed auth cookies, Origin checks, CSP and extension boundaries. Same-page extension messages remain forgeable; no claim of authenticated page-world commands. CSP remains unchanged. See `docs/SECURITY.md` and `docs/DEPENDENCY_AUDIT.md`.
- Audit before and after: 13 entries (3 critical, 4 high, 6 moderate). No dependency was changed or suppressed. `npm ls --all` exited 1: installed `@types/node@20.16.10` does not meet Vite's optional peer requirement `^20.19.0 || >=22.12.0`; `npm outdated` exited 1. Major upgrades require explicit approval.
- Added a two-process, shared-PostgreSQL test (`test:multi-instance`). Concurrent same-seat and overlapping-group requests had one winner; other-user and guest views did not disclose hold ownership. Cross-instance SSE did not deliver immediately; heartbeat eventually converged and a restarted instance sent a fresh snapshot. This does not verify durable delivery, publisher failure/retry, out-of-order events, gap detection, database outage or multiple-process migrations.
- No outbox, revisions, retries, durable dispatcher or gap recovery were implemented. `docs/DISTRIBUTED_SYNC_PLAN.md` remains a design only. Do not claim distributed synchronization complete.

### Actual verification

Sequential baseline and post-change checks: typecheck passed; lint passed with zero warnings; logic and engine tests passed (post-change 22 Vitest files / 128 tests); build passed; production API sandbox test passed; real PostgreSQL 17.12 booking test passed; two-process PostgreSQL test passed. A Zustand deprecation warning remains in test output.

Playwright's normal `npx playwright install chromium` failed with `ECONNRESET` to `cdn.playwright.dev`. A separate npm-registry-hosted Chromium 158.0.8127.0 and bundled SwiftShader/system libraries in `/tmp` were used with a temporary Playwright configuration; all five actual-browser specs passed. This differs from Playwright's pinned Chromium 161. The new viewer test confirms a WebGL canvas and 2D selection persists when switching tabs, not 3D mesh picking. In that test browser diagnostics recorded an unauthenticated 401, a 404, and failure loading the external sample trailer (`net::ERR_CONNECTION_CLOSED`); trailer playback was not verified. Browser test coverage of ownership, expiry countdown, two-user conflicts and real BMS remains incomplete. Docker and hosted CI were not run.

The default per-process rate bucket can throttle unrelated clients; the edge opt-in is spoofable without network isolation. Critical/high advisories, process-local SSE/rate limits, CSRF review, page-world message trust and durable distributed sync remain blockers. Do not mark Phase 0 complete or advance to advanced development.

---

# Development progress — Phase 0 audit follow-up

**Current status: Phase 0 remains incomplete and the application is not production-ready.** This entry supersedes historical status statements below; the earlier entries remain a chronology, not a description of the current backend.

### Scope and actual changes

- Investigated the dependency audit: 13 advisory entries (6 moderate, 4 high, 3 critical). Next 14.2.35 and Vitest 3.2.7 are latest in their existing major versions. Registry-proposed fixes for the critical entries and remaining high transitives require major upgrades or incompatible overrides; none were forced or misrepresented as resolved. Scope and proxy/message trust review are documented in `docs/SECURITY.md`.
- Added `docker-compose.test.yml`, isolated `test:postgres` script, and an independent CI PostgreSQL 17 job. The test requires an explicit `CINEVIEW_TEST_DATABASE_URL` whose database name is `cineview_booking_test`; this is a guard, not proof of safety. Docker and hosted CI were not run locally.
- Against real PostgreSQL 17.12 and two independent connection pools, tested 20 contending holds (one winner), overlapping groups and all-or-none behavior, foreign ownership denial, expiration/reacquisition, expiration after row-lock waiting, duplicate confirmation and conflicting key, payment failure rollback, and cancellation ownership. Sandbox only; no external payment.
- Reproduced a bug with the application clock ten minutes behind PostgreSQL: a new hold appeared expired. After correcting its expiry, another test reproduced an incorrect UI countdown because the snapshot reported the skewed application clock. Hold expiry and response clock now use PostgreSQL time, with a common expiry for each group; expiry checks use wall-clock time after row-lock acquisition. Both regressions pass against PostgreSQL. This does not prove distributed booking safety under all failure modes.
- Documented an outbox/revision/reconciliation design in `docs/DISTRIBUTED_SYNC_PLAN.md` without deploying an unverified implementation. Corrected outdated embed, test-database and accessibility documentation.

### Sequential verification results

- `npm run typecheck`: pass. `npm run lint`: pass, zero ESLint warnings.
- `npm test`: pass; logic suite plus 21 Vitest files / 124 tests. Existing Zustand deprecation warning remains in test output.
- `npm run build`: pass. `npm run test:production-api`: pass, using PGlite and sandbox payment.
- `npm run test:postgres`: pass against a disposable local PostgreSQL 17.12 server and dedicated test database, with an explicitly supplied test URL. The binary was obtained from the npm-hosted `@embedded-postgres/linux-x64` package into `/tmp`; no database binary or data was added to the repository. This setup is separate from the unexecuted Docker Compose/CI job.
- Browser E2E was not run: the Playwright Chromium executable is absent; no live BMS or mobile browser verification. Docker is unavailable. No deployment or real-payment test.

### Open gates

Critical/high dependency remediation requires an approved breaking-version migration; browser E2E and Docker/hosted CI remain unverified. Real PostgreSQL results cover the stated scenarios, not sustained multi-process stress, distributed events, outbox recovery or production safety. SSE/rate limiting remain process-local, the forwarding-header trust boundary remains an operational risk, and the host page can forge extension page-world messages. Real payment, authoritative provider integration and measured venue validation remain absent. No advanced phase is authorized by this entry.

The previous audit's 36-control sample retains 9 completed controls: 25.0% simple and 17.3% illustrative weighted, with the browser/real-DB combined testing control now partially implemented rather than blocked. Original-plan completion remains indeterminate because the complete original requirements are unavailable.

---

# Development progress — Phase 1 stabilization

Date: 2026-12-20. Branch: `arena/603e321e-cineview`. Base: `52725e28ce40d68e11ce56df4e34125cc3c8da85`.

**Status: implementation and automated checks performed; Phase 1 verification gate is NOT complete.** The required interactive mobile, drag and two-browser-tab tests, WebGL failure test, and before/after performance measurements could not be run: no browser executable was found in the environment. Do not interpret the HTTP or unit checks as a substitute. No Phase 2 work was started.

## Changes

* In-process API validates actions, IDs and owner capability; checks the full requested set before changing it; returns a conflict for another tab's lock, invalid/expired ownership, or unavailable seats; expires after three minutes and returns `serverTime`/`expiresAt`. The capability is randomly generated per page in memory and is **not authentication**. Guarantees apply only inside a single server process.
* Booking keeps a frozen selection through the pending lock and modal. Own locked statuses from polling/broadcast no longer prune it. Modal requests are guarded against duplication and stale showtime completions; success requires a validated HTTP success and all expected seat statuses. Errors and uncertain network outcomes are displayed; confirmed lock conflicts offer refresh/retry. Countdown uses the server interval and a conservative local request-start anchor. Checkout is labeled demo; ticket pattern is not a QR code, and there is no actual payment.
* Status refresh recalculates seat scores, best available seat, flags and the layout seat list. Recommendations are checked against currently available seats. Screen scaling is derived from unscaled geometry to avoid cumulative scaling. Removed the HUD's unsupported acoustic-score claim.
* Reused Three.js scratch vectors/matrices/Euler in camera hot paths and used the aerial branch if a first-person seat is missing. Added a WebGL error boundary and context-loss fallback with an interactive 2D map. The existing mobile map and first-person drag threshold were retained without rewrite.
* Added non-interactive Next ESLint configuration, fixed a previously conditional-hook component and an unescaped apostrophe, removed unused `@fontsource` dependencies (local woff2 assets remain), declared direct `three-stdlib` dependency, and updated README API/demo descriptions. Existing trailer/extension code was not intentionally changed.

## Files changed

* `README.md`
* `.eslintrc.json`
* `package.json`, `package-lock.json`
* `src/app/api/seats/route.ts`, `src/app/privacy/page.tsx`
* `src/components/BookingModal.tsx`, `src/components/CameraRig.tsx`, `src/components/CinemaEnvironment.tsx`, `src/components/HUD.tsx`, `src/components/SceneCanvas.tsx`
* `src/lib/seatApi.ts`, `src/store/useBookingStore.ts`
* `test/logic/stabilization.test.js`
* `docs/ARCHITECTURE_PLAN.md` (previously approved plan), `docs/DEVELOPMENT_PROGRESS.md` (this log)

## Commands and actual results

Environment: Node `v22.22.3`, npm `10.9.8`.

* `npm ci` — exit 0; 215 packages installed, audit reported **4 vulnerabilities (2 moderate, 1 high, 1 critical)** before tooling changes.
* `npm install --save-dev eslint@^8.57.1 eslint-config-next@14.2.35` — exit 0; added 276 packages; audit reported **12 vulnerabilities (7 moderate, 4 high, 1 critical)**. `npm uninstall @fontsource/ibm-plex-mono @fontsource/ibm-plex-sans` and `npm install three-stdlib@2.36.1` — exit 0. No forced audit fixes applied. ESLint 8 install emitted a deprecation warning.
* `npm run typecheck` — exit 0, `tsc --noEmit`, no errors.
* `npm run lint` — exit 0. Warnings: `src/components/HUD.tsx:177` and `src/components/booking/BookingScreen.tsx:92`, `react-hooks/exhaustive-deps` regarding the `seats` expression. The initial run failed due to four conditional hooks and an unescaped apostrophe; those were fixed before the successful run.
* `node test/logic/stabilization.test.js` — exit 0: `stabilization: ownership, TTL, validation, race, errors, rescoring and recommendation passed`. Includes simulated pending-lock polling, ownership, all-or-none validation, expiry, conflict, network/malformed/partial responses, front-row obstruction and score recomputation. It does **not** execute actual browsers or BroadcastChannel delivery timing.
* `npm run test:logic` — exit 0: `all test files passed`, including existing `seat-look.test.js` (33 passed, 0 failed), `camera-refresh.test.js` (15 passed, 0 failed), `screen-scaling.test.js` (56 passed, 0 failed), and the new stabilization test. Existing `bms-mapper.test.js` emitted numerous jsdom `HTMLCanvasElement's getContext() method` not-implemented warnings but reported 94 passed, 0 failed. Test harness output was captured in `/tmp/cineview-final-tests.log` for this environment; it is not a versioned artifact.
* `npm run build` — exit 0: `✓ Compiled successfully`, `✓ Generating static pages (385/385)`, with the same two lint warnings. App route table included dynamic `/api/seats`, dynamic `/api/trailer`, and 372 generated booking paths. The final subsequent change was test-only.
* `npm run start -- --hostname 0.0.0.0` — production server started on port 3000. A Node HTTP script requested a booking page with an iPhone user-agent and received HTTP 200 containing `Screen this way`; independent owner tokens then exercised lock (200), observed locked status, competing lock (409), unauthorized unlock (409), and owner unlock (200). Output: `Runtime HTTP: mobile user-agent booking HTML 200 with map label; two independent owner tokens lock/conflict/unlock passed. Not a browser/two-tab test.` The server was stopped afterwards.
* `find /usr /opt /home/user -type f \( -name chromium -o -name chrome -o -name firefox -o -name 'headless_shell' \) -print` found no browser executable. No real mobile viewport, pointer drag, actual two-tab UI, WebGL context or browser accessibility verification was performed.

## Remaining limitations / required review before declaring Phase 1 complete

1. Run actual browser tests at mobile viewport and on a physical device for the existing 2D map, touch scroll, first-person click-versus-drag behavior, seat picking, and WebGL-disabled/context-loss fallback. The 3D mesh click handler still does not explicitly consume a shared camera drag threshold; whether R3F suppresses all unwanted clicks remains unverified. No claim is made that this possible bug is fixed.
2. Run a real two-tab test: same seat competing, selection retained through own lock and modal, expiry, cancel, confirmation, conflicts, network interruption, and showtime switches. The test simulates an own-lock poll but cannot prove browser BroadcastChannel scheduling.
3. Inventory has no durable DB, authentication or cross-instance atomicity. Tokens are in-memory demo capabilities; refresh loses ownership, server restart loses inventory. Network failures can leave an unknown outcome; no idempotent reconciliation exists. Unversioned polling and broadcasts can still arrive out of order. Do not use for real bookings or payments.
4. Validate keyboard focus, screen reader behavior, error retry, countdown/expiry, and actual WebGL fallback in browsers. A failed refresh in the retry button currently leaves the error visible rather than reporting a second error separately.
5. Profile camera allocations, frame times, GC, interaction latency and memory on representative devices before/after. No quantitative performance baseline or improvement claim is available. Rescoring all seats per changed snapshot may be costly for large halls.
6. Review the 12 reported dependency vulnerabilities and the unsupported ESLint version; resolve under a separately reviewed dependency upgrade rather than force-installing breaking fixes. The two lint warnings remain.

## Phase 2 prerequisites

Complete the remaining Phase 1 browser/device, concurrency, accessibility and performance verification, resolve or explicitly accept outstanding defects and dependency risks, review this log, and obtain explicit user approval. Phase 2's spec/geometry contracts, provenance, fixture tolerances and migration strategy still need agreement; none are implemented here.

## Phase 2 work in progress — 2026-12-20

**Status: incomplete; not ready for review as a completed booking system.** The app still uses the Phase 1 in-memory demo API. No authenticated, persistent or real-time booking path has been wired. Do not use for real reservations. The user-approved Phase 1 baseline is preserved; no Phase 3+ work started.

### Audit and lint triage

Initial `npm audit --json` reported 12 findings: 7 moderate, 4 high, 1 critical. The initial non-forced `npm audit fix` returned exit 1, “up to date,” and suggested breaking `--force` updates. Updated `@react-three/drei` 9.114.0 to 9.122.0 (same major, peer requirements still React 18 / R3F 8) and direct PostCSS 8.4.47 to 8.5.35; audit fell to 10 (5 moderate, 4 high, 1 critical). Existing local woff2 fonts and video/trailer setup remain untouched.

Remaining Next 14 critical advisories include denial of service, SSRF, cache poisoning and RCE reports, some configuration-dependent; the audit suggests a major Next 16 upgrade. Nested Next PostCSS remains flagged high. The Next 14 ESLint chain includes `glob`/`minimatch`; ESLint 8's development-only `file-entry-cache`/`flat-cache`/`rimraf` chain remains flagged. Do not infer deploy safety from dependency type or that every advisory is exploitable in this app. The earlier Drei `uuid` advisory is no longer reported after the compatible Drei update. The new `drizzle-kit` development tooling adds four moderate findings through `@esbuild-kit`/`esbuild`; final `npm audit --json` reports **14 (9 moderate, 4 high, 1 critical)**. A subsequent non-forced `npm audit fix` returned exit 1, with no automatic remediation. No breaking `--force` upgrade was applied. A proper upgrade/security review is required before deployment.

The two `react-hooks/exhaustive-deps` warnings were fixed by memoizing the empty-seat fallback in `HUD.tsx` and `BookingScreen.tsx`. `npm run lint` now says `✔ No ESLint warnings or errors`.

### Implemented groundwork

* Added draft `src/db/schema.ts`, Drizzle configuration and generated SQL migration for users, sessions, showtimes, seats, seat locks, bookings, booking seats and idempotency keys. Lock uniqueness and seat/booking foreign keys are checked by SQL; **cross-table lock-versus-booking invariants and atomic lifecycle are not yet implemented**. The schema needs review before production use, particularly cancellation and active booking semantics.
* Added PostgreSQL compose and example environment file. These are **not integrated into app runtime**; no automatic DB selection, migration or seed is currently performed.
* Added `test/logic/db-schema.test.js` and `npm test`. PGlite executes the generated migration and fixture seats using real SQL, checking a single-seat unique-lock race and foreign key rejection. It is a schema test, not a production concurrency or booking integration test. The first migration failed because a composite foreign key referenced a unique index generated later in the migration; changed it to an inline unique constraint, regenerated, and reran successfully.
* The current first `capital-sc3` built-in screening has **210** seats, not 204: the schema test reports `PGlite schema: 210 actual fixture seats; unique-lock race and foreign key checks passed`. The expected 204-seat fixture must be clarified before changing existing seating geometry.

### Verification run

* `npm run typecheck` — exit 0, `tsc --noEmit`.
* `npm run lint` — exit 0, `✔ No ESLint warnings or errors`.
* `node test/logic/db-schema.test.js` — exit 0, output above after migration fix.
* `npm test` — exit 0, `all test files passed`, including existing Phase 1 tests and the new schema test. Existing jsdom canvas warnings remain in the captured full log (`/tmp/cv-phase2-test.log`); no native canvas was installed.
* `npm run build` — exit 0, `✓ Compiled successfully`, `✓ Generating static pages (385/385)`.

These passing checks do **not** satisfy the requested Phase 2 integration gate. Manual browser verification of actual login cookies and multi-tab SSE is not possible yet because those features have not been implemented.

### Remaining Phase 2 work

1. Implement transactional persistence against `DATABASE_URL` and persistent local PGlite fallback, migrations and deterministic seeding; resolve the 204/210 discrepancy without altering the existing viewer unexpectedly. Lock and booking operations need a common row-lock/constraint design that prevents cross-table double claims under real concurrent PostgreSQL connections, and a cancellation-safe active-seat representation.
2. Implement registration, password hashing, signed HTTP-only sessions, sign-in/out UI, authenticated user ownership checks, session rehydration, CSRF protections and appropriate rate limiting.
3. Add Zod API validation, expiration, idempotent confirmation, payment-provider sandbox, rollback/reconciliation and cancellation. Preserve selection during sign-in.
4. Replace the client polling hook with SSE, snapshots/reconnect and a multi-instance-compatible change delivery design.
5. Add real SQL integration tests for the requested authenticated races, expiry, unauthorized ownership, idempotency, payment rollback and session lifecycle; perform manual browser verification for cookie and SSE flows. Update setup docs only when these paths actually work.

New/changed Phase 2 files: `src/components/HUD.tsx`, `src/components/booking/BookingScreen.tsx`, `package.json`, `package-lock.json`, `src/db/schema.ts`, `drizzle.config.ts`, generated `drizzle/` migration and metadata, `docker-compose.yml`, `.env.example`, `test/logic/db-schema.test.js`, `README.md`, and this progress log.

## Phase 2B — backend services (2026-12-20)

**Scope:** separate backend services; no Phase 2C frontend/cutover or Phase 3 work. The existing `src/app/api/seats/route.ts` and `src/store/useBookingStore.ts` were not changed in this step. Therefore the existing UI still uses its process-local Phase 1 demo inventory, not these services or their SSE stream. Never use the UI as real booking.

### Implemented

* `src/server/db/index.ts` provides one Drizzle interface over PostgreSQL (`DATABASE_URL`) or PGlite (persistent `.data/pglite` by default; `memory://` for tests), runs migrations and idempotently seeds the first built-in showtime using `getGrid` + `buildGridLayout`. The requested `buildSeats()` does **not** exist in `theatreConfig.ts`; the existing application uses grid-derived seats, so the runner uses that source of truth and no hardcoded 204/210 count. `next.config.mjs` externalizes PGlite for Next's Node runtime; `.env.example` documents DB/secret configuration.
* `src/server/auth/` and `/api/auth/{register,login,logout,me}`: Zod validation, per-user random salt + Node scrypt, timing-safe password/signature checks, hashed opaque session-token storage, HMAC-signed HTTP-only SameSite=Lax cookie, server-side expiry/lookup/logout, origin check and process-local IP-based auth rate limiter. `SESSION_SECRET` must be at least 32 characters in production; without it development generates an ephemeral secret. No authentication UI is wired.
* `src/server/booking/`: seat-row locks in deterministic order serialize writers; transactional expiration, availability/ownership checks, group holds, confirmation and cancellation; schema unique constraints backstop competing seat locks/bookings; idempotency replays are serialized per user and request-hash checked. Active locks and bookings can be queried for rehydration. `SandboxPaymentProvider` is simulated only; its failure rolls back the transaction. There are no public booking mutation endpoints in this step.
* `src/server/realtime/hub.ts` defines a process-local event adapter, and `/api/seats/stream` sends an initial full snapshot, post-commit change snapshots and 15-second heartbeat/resync; it does not read the legacy UI's demo inventory.
* `test/logic/phase2b.test.js` uses real Drizzle/PGlite SQL and exercises auth route cookie lifecycle, two authenticated users racing for one hold, wrong-owner unlock/confirm/cancel, expired hold reuse, concurrent idempotency replay with one sandbox charge, failed sandbox payment rollback, rehydration and SSE snapshot/update. It runs as part of `npm test` along with all existing tests.

### Exact verification results

* `npm run typecheck` — exit 0, `tsc --noEmit`.
* `npm run lint` — exit 0, `✔ No ESLint warnings or errors`.
* `node test/logic/phase2b.test.js` — exit 0, `phase2b: auth cookie lifecycle, SQL race, ownership, expiry, idempotency, sandbox rollback, rehydration, SSE and persistent PGlite reopen passed`.
* `npm test` — exit 0, `all test files passed`; includes `db-schema.test.js` (`PGlite schema: 210 actual fixture seats; unique-lock race and foreign key checks passed`), the Phase 2B test and the existing Phase 1 stabilization tests. The pre-existing jsdom canvas not-implemented messages continue in the captured `/tmp/cineview-2b-final-tests.log`.
* `npm run build` — exit 0, `✓ Compiled successfully` and `✓ Generating static pages (388/388)`; output includes four dynamic auth routes and the dynamic SSE route.
* Local on-disk PGlite close/reopen check initially failed with `ENOENT` because the parent directory did not exist. The runtime now creates the parent, and the persistence check passed (`PGlite close/reopen persisted user: true`); the check is included in `phase2b.test.js`.
* Production-mode HTTP smoke test: `SESSION_SECRET=development-verification-secret-123456789 PGLITE_DIR=memory:// npm run start -- --hostname 0.0.0.0`; register 201, login 200 with cookie, `/me` 200; SSE HTTP 200 `text/event-stream`, first event `snapshot`. Server stopped after the test. The first smoke test failed with HTTP 500 due to Next bundling PGlite's WASM loader; adding `experimental.serverComponentsExternalPackages` and rebuilding fixed the issue and the subsequent test passed.

### Files changed in Phase 2B

* `.gitignore`, `.env.example`, `next.config.mjs`, `README.md`, `docs/DEVELOPMENT_PROGRESS.md`.
* `src/server/db/index.ts`, `src/server/auth/index.ts`, `src/server/auth/http.ts`, `src/server/booking/service.ts`, `src/server/booking/payment.ts`, `src/server/realtime/hub.ts`.
* `src/app/api/auth/register/route.ts`, `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts`, `src/app/api/auth/me/route.ts`, `src/app/api/seats/stream/route.ts`.
* `test/logic/phase2b.test.js`.

### Limitations and prerequisites before Phase 2C / production

* PostgreSQL driver/migration/locking path has not been tested against a running PostgreSQL server or multiple processes; PGlite tests execute real SQL but do not reproduce independent PostgreSQL connections. Migrations are launched on first use without multi-instance migration coordination. The in-process SSE hub and in-memory IP limiter are not shared across instances; `x-forwarded-for` must not be trusted without a trusted proxy configuration. Public mutation endpoint limits must be added when those endpoints are introduced.
* Only the first generated showtime is seeded; other showtimes require an explicit safe seeding strategy. The dated generated catalogue and 204/210 discrepancy need product review. PGlite local files are not a multi-process database.
* Auth endpoints are separate from the current viewer, and booking services take a trusted server-side `userId`; future API handlers **must** resolve the session themselves rather than accept a client-provided user ID. No frontend sign-in, booking rehydration, SSE reconnect logic, or cutover is present. Browser-based cookie, reverse-proxy origin and live multi-tab SSE verification remains outstanding.
* Snapshots use multiple queries, not a versioned consistent snapshot; SSE delivery is process-local and heartbeat-based expiry visibility can lag up to 15 seconds. No durable outbox or event replay exists. Do not call a real payment provider inside the transaction: an external payment needs a separate idempotent state machine and reconciliation.
* `SESSION_SECRET` must be provisioned consistently across instances; dev's ephemeral secret invalidates cookies on restart. Password reset, email verification, distributed rate limits, cleanup of expired sessions and operational/security reviews are not implemented. See prior audit triage: critical Next 14 advisories and 14 dependency findings remain.

## Phase 2C — frontend cutover (2026-12-20)

This section supersedes the earlier Phase 2B statements that the UI uses the legacy API. Phase 3 was not started.

### Changes

* `/api/seats` now uses the Drizzle booking service; the old in-memory seat Map, tab capability and inventory BroadcastChannel were removed. Public GET returns statuses, `serverTime`, and only the requesting user's active locks. Authenticated POST supports lock, unlock, sandbox confirmation with `Idempotency-Key`, and cancellation. `GET /api/seats?reservations=1` returns the authenticated user's locks/bookings. Existing catalogue showtimes are seeded lazily from their actual grid instead of only the first showtime. Authenticated mutations enforce the session's user ID; the client cannot supply one.
* The SSE endpoint sends a full initial snapshot, personalized own locks and incremental status updates with heartbeat. The client uses EventSource with exponential reconnect and a fresh snapshot on each reconnect; it reports connection status and protects own locks. Store snapshot handling restores own locks and expiration and offers Resume Checkout. Selection is retained through the inline account step.
* Added account controls, sign-in/register, My Bookings and sandbox booking cancellation. Checkout displays approved/declined sandbox choices and reuses the same idempotency key when retrying an uncertain confirmation. Declined sandbox payments retain the hold. No real payment occurs; the decorative pattern is not a valid admission QR code.
* Updated the old in-memory API regression tests to exercise the persistent auth-gated route, ownership visibility, rollback, replay, reservations, SSE/store rehydration and selection protection. Existing scoring and other Phase 1 regressions remain.

### Commands and exact results

* `npm run typecheck` — exit 0, `tsc --noEmit`.
* `npm run lint` — exit 0, `✔ No ESLint warnings or errors`.
* `npm test` — exit 0, `all test files passed`. Relevant outputs: `PGlite schema: 210 actual fixture seats; unique-lock race and foreign key checks passed`; `phase2b: auth cookie lifecycle, SQL race, ownership, expiry, idempotency, sandbox rollback, rehydration, SSE and persistent PGlite reopen passed`; `stabilization: lock race, rehydration, errors, rescoring and recommendation passed`. Existing jsdom canvas not-implemented warnings are emitted in the full test log (`/tmp/cv-2c-final-test.log`).
* `npm run build` — exit 0, `✓ Compiled successfully`, `✓ Generating static pages (387/387)`. The generated route count can change with the date-dependent catalogue.
* Production-mode HTTP smoke: `SESSION_SECRET=development-verification-secret-123456789 PGLITE_DIR=memory:// npm run start -- --hostname 0.0.0.0` and a Node HTTP client. Results: public snapshot 200; unauthenticated lock 401; register 201; login 200; SSE initial snapshot 200; lock 200 with own-lock metadata; live SSE `update` showing locked seat; declined payment 402; approved confirmation 200 with persistent booking ID and booked status; reservation rehydration 200 containing booking; owner cancellation 200. The server was stopped. This used HTTP with a manually forwarded cookie, not a real browser Secure-cookie test.

### Exact Phase 2C files changed

* `README.md`, `docs/DEVELOPMENT_PROGRESS.md`.
* `src/app/api/seats/route.ts`, `src/app/api/seats/stream/route.ts`.
* `src/server/db/index.ts`, `src/server/booking/service.ts`, `src/server/booking/payment.ts`.
* `src/lib/seatApi.ts`, `src/hooks/useSeatSync.ts`, `src/store/useBookingStore.ts`, new `src/store/useAuthStore.ts`.
* `src/components/BookingModal.tsx`, `src/components/booking/BookingScreen.tsx`, `src/components/site/Navbar.tsx`, new `src/components/account/AccountBar.tsx` and `src/components/account/AuthForm.tsx`.
* `test/logic/phase2b.test.js`, `test/logic/stabilization.test.js`.

### Manual browser checks required to close Phase 2

1. Over HTTPS in desktop and mobile browsers, open a show while signed out; select seats in 2D and 3D, click Book Seats, register/sign in inline, and verify the same selected seats are held and countdown starts. Verify sign-out/sign-in and Secure/HttpOnly/SameSite cookies.
2. In two independent browser sessions, view the same show: hold in one and verify the other updates without reload; attempt conflicting holds and check the visible error. Release/expire and verify availability returns. Check a second show remains isolated.
3. While a hold is active, refresh and verify selected own locks, countdown and Resume Checkout; simulate declined payment and verify the lock remains, then approve, refresh and verify My Bookings. Cancel and verify both tabs update. Confirm that booking references/patterns are clearly sandbox-only and not valid for entry.
4. Interrupt network/SSE, verify reconnect indicator and automatic fresh snapshot, repeat while switching showtimes; check no other user's lock is treated as yours. Exercise unknown confirmation outcome with same-key retry.
5. Check mobile 2D map, 3D drag versus tap, WebGL-disabled fallback, keyboard focus, screen-reader announcements, account/dialog navigation and reduced motion. Physical iOS/Android and Safari have not been tested here.

### Remaining limitations

* The event hub and rate limiter are process-local; cross-instance SSE updates are not guaranteed, and no durable outbox/replay or versioned snapshot protocol exists. Reverse proxy buffering, origin handling and trusted client-IP configuration require deployment-specific testing. PostgreSQL concurrent multi-connection behavior and migration coordination have not been exercised here; PGlite tests are real SQL but not a substitute for that test.
* Cookie/session UX and the requested manual browser flows are not verified in an actual browser. Resume currently combines all of one user's active locks for a showtime; independent holds that total more than the per-request eight-seat limit require a group-hold model before supporting that scenario.
* Idempotency retry survives in the active client attempt; after a full refresh the UI reconciles through active reservations rather than persisting the original retry key. Auth lacks email verification/password reset, distributed brute-force protection and production security review. Existing dependency audit issues from Phase 2 remain, including critical Next 14 advisories.
* This is a sandbox prototype: there is no real payment, fulfillment, refund, validated ticket/QR, accessibility certification, or production deployment approval. Do not sell real seats with it.

## Phase 3A — accepted by user

- Added a JSON-serializable Zod auditorium contract, deterministic row/seat generator, geometry sanity validator, three illustrative presets and a `theatreConfig` adapter. The flagship captures the resolved `capital-sc3` grid; an exact 210-seat deep-equality regression checks it against the existing grid renderer. The renderer remains grid-driven and unchanged. The snapshot is not automatically synchronized if the source grid changes; parity tests flag drift.
- Added deterministic, non-destructive preset seeding, `/api/showtimes`, `showtimeId` and the legacy `showtime` parameter, defaulting to `imax-flagship` when omitted. Cancellation accepts an optional showtime constraint; without one, the owned booking ID determines its showtime for compatibility. The showtime metadata describes illustrative screenings, not scheduled movies. Existing catalogue seeding remains lazy.
- PGlite integration exercises identical seat IDs in two presets, isolated stream updates, locks, bookings and scoped cancellation. This is a single-process test, not proof of multi-process PostgreSQL concurrency or distributed SSE.
- Added import interface only: external tools must convert IFC/BIM/CAD to GLB, glTF or OBJ, normalize units and coordinates, and map geometry to the contract. No importer/parser or safety certification is implemented.
- Gates: `npm run typecheck` passed; `npm run lint` passed with `✔ No ESLint warnings or errors`; `npm test` passed (`all test files passed`, Vitest 1 file/7 tests); `npm run build` passed (`✓ Compiled successfully`, `✓ Generating static pages (387/387)`). Existing jsdom canvas not-implemented messages remain in test output. Dependency audit last reported 17 vulnerabilities (10 moderate, 4 high, 3 critical).

### Geometry validation update — accepted scope

Added footprint-based wall, obstacle and seat overlap checks; aisle and screen clearances; balcony headroom and physical front-railing checks. The physical seat envelopes are **assumed** 0.50 m wide, 0.70 m deep and 1.20 m high; obstacles have a 0.05 m margin. Curved seat footprints and path/box checks use conservative axis-aligned envelopes. Minimum screen gap is 1 m, aisle width 0.915 m, headroom 2.03 m and rail height 1.067 m; these are prototype geometric thresholds, not a code determination.

Wheelchair spaces now have actual rectangular clear-floor footprints checked against seats, obstacles and walls; companion seats must be adjacent and on the same tier and level. The model uses side entry: minimum 0.9144 m (36 in) width, 1.524 m (60 in) depth, and 0.9144 m (36 in) accessible-route width. These are geometric rule checks informed by ADA 2010 §§ 802.1.2–802.1.4 and 403.5.1, not a compliance claim. See the U.S. Access Board comparison: https://www.access-board.gov/ada/ada-ibc-comparison/chapter-8/ . Routes end outside and adjoin bays, and may not overlap bay footprints. The documented path graph checks physical obstacles, seat envelopes, explicit steps, slope (at most 1:12 for a segment marked step-free), width and connectivity from accessible entrances to each bay, plus an exit connection from each bay. It also checks that an entrance has a route to an exit. Presets use explicit routes; the two new illustrative halls have redesigned bays. The flagship's exact 210-seat parity remains unchanged.

Final verification (all exit 0):

- `npm run typecheck`: `tsc --noEmit`.
- `npm run lint`: `✔ No ESLint warnings or errors`.
- `npm test`: `all test files passed`; Vitest `Test Files  1 passed (1)`, `Tests  15 passed (15)`. Existing jsdom canvas not-implemented messages still occur.
- `npm run build`: `✓ Compiled successfully`, `✓ Generating static pages (387/387)`.

**Accepted limitations:** Exit connectivity is checked for the explicit entrance/bay graph, not from every seat or row; the spec does not model a complete walkable floor, all row access, doors or evacuation routes. Route checks can only detect steps and obstacles actually included in the input and cannot independently establish that a declared segment follows the floor or that unmodeled changes of level do not exist. The validator does not evaluate ramp landings, turning spaces, door maneuvering, sightlines, or ADA scoping and cannot certify accessibility or life safety. The user accepted Phase 3A with these modeled-obstacle assumptions; full seat-to-exit pathfinding is deferred to Phase 5. The flagship snapshot still requires the parity regression to detect source-grid drift. PostgreSQL multi-connection behavior, browser/mobile flows and production infrastructure remain unverified; sandbox booking and process-local SSE are not production-ready. Dependency audit last reported 17 vulnerabilities (10 moderate, 4 high, 3 critical).

## Phase 3B — accepted by user (browser checks remain outstanding)

The new `/auditoriums` demo (linked as “Hall demos”) fetches specifications from `GET /api/showtimes` and starts at `imax-flagship`. The header switches between the three illustrative showtimes. The spec adapter generates seat positions, preserves per-seat yaw and accessibility metadata, builds a compatible 2D layout and recalculates existing heuristic scores for each screen. Switching clears transient selection, focus, hover and prior-showtime hold state; the existing SSE hook reconnects using `showtimeId` and the personalized snapshot restores holds and booked statuses. Signed-in reservations are refreshed. The separate demo avoids changing dated catalogue showtimes into fictional scheduled movies. Switching is disabled during checkout. Sandbox bookings remain illustrative and not valid tickets.

The spec renderer supplies room shell, row platforms and edge lights, balcony deck, railing, obstacles and exit/accessible-entrance markers; aerial ceiling and side-wall hiding remain. Camera framing is derived from room bounds, and first-person targets the active screen at the chosen seat elevation. Category instances are recreated on hall/count changes; curved rows use their generated yaw; wheelchair bays and companion positions have distinct cues. The 2D matrix adds main/balcony headers, screen-shape indicator and accessibility/obstacle cues, including in the mobile sheet. Flat and curved spec screen geometries use the existing video/canvas pipeline. The YouTube iframe remains a **flat overlay** even on a curved screen: browser security prevents using cross-origin iframe pixels as a WebGL texture. It preserves the flagship YouTube behavior but does not visually follow the curve. The 3D model importer remains available in the canvas; no IFC/BIM/CAD parser was added.

R3F declarative room objects are released on unmount; explicit cleanup handles screen arc geometry, video/canvas textures, chair/person meshes and materials, imported model resources and consumed temporary procedural geometries. Tests cover helper disposal, but there has been no actual browser/GPU profiling: disposal in every driver and asynchronous parser failure remains unverified. Imported models are visual overlays, not editable auditorium geometry, and external glTF resources remain blocked. 3D markers and the scoring are illustrative, not safety or accessibility certification. The existing scorer is reused; it is not the deferred Phase 4 optical rewrite. No Phase 4, 5 or 6 work was started.

### Verification (all exit 0)

- `npm run typecheck`: `tsc --noEmit`.
- `npm run lint`: `✔ No ESLint warnings or errors`.
- `npm test`: `all test files passed`; Vitest `Test Files  4 passed (4)`, `Tests  31 passed (31)`. Existing jsdom canvas diagnostics remain in the full log.
- `npm run build`: `✓ Compiled successfully`, `✓ Generating static pages (388/388)`; `/auditoriums` is included.
- Production-mode HTTP check using in-memory PGlite: `GET /auditoriums: 200`; `GET /api/showtimes: 200 count 3`; `imax-flagship: 200 snapshot imax-flagship seats 210`; `curved-dolby: 200 snapshot curved-dolby seats 84`; `balcony-multiplex: 200 snapshot balcony-multiplex seats 112`. These HTTP reads do not prove interactive browser behavior or cross-process isolation. Server stopped after the check.

### Manual browser verification still required

1. On desktop and mobile, visit **Hall demos**, switch all three halls, and confirm selection reset, live SSE updates, own-hold rehydration, sandbox booking and separation from dated cinema showtimes. Check the mobile 2D sheet, accessibility labels and drag threshold.
2. Select main-floor and balcony seats in first-person and check framing, eye elevation, railing and screen sightline. Test curved-screen MP4/canvas playback and the intentionally flat YouTube overlay; verify flagship trailer controls are unchanged.
3. Import local self-contained `.glb` and `.obj` models, adjust controls, clear and switch halls repeatedly. Profile GPU memory and test loading failures in real browsers. No browser executable was available for this verification here.
4. Re-test signed-out selection, inline auth, checkout and reservation recovery in actual browsers. Process-local SSE, sandbox payments and unverified production-security assumptions remain as documented above.

## Phase 4A — pure viewing engine and recommender (review requested)

Added `src/engine/viewing/optics.ts`: typed individual metrics with units and calculated/approximation tags, viewer profiles above an assumed 0.43 m cushion, 3D flat and sampled curved FOV, gaze/tilt, deterministic sampled screen visibility and structured modeled obstruction causes for booked heads, boxes/cylinders, railings and balcony slabs. The bottom-centre-ray clearance mixes signed head-top vertical gaps with sampled signed distances to structural solids; it is an approximate diagnostic, not a code C-value or proof of visibility. Incomplete occupancy is explicitly flagged. See `docs/CALCULATIONS.md` for formulas, sources and limitations, including the withdrawal of SMPTE EG 18:1994.

Added `src/engine/viewing/recommender.ts` with eight named profiles, customizable weights, normalized objective values, ranked explanations and a same-assumptions comparison helper. It recommends only seats explicitly marked available; unknown availability fails closed. Accessibility is only a result of the modeled geometry validator and is not real-world certification. Group contiguity is a run-length heuristic, not the Phase 5 group solver. Tests cover analytical centered/curved angles, modeled pillar, box, overhang, railing and head obstruction, viewer height, all profiles across the three presets, availability, profile differences, price/weight override, comparison and contiguous runs.

The existing `src/utils/seatScoring.ts` retains its legacy fixed bands and adjacent-row obstruction heuristic to preserve Phase 2/3 behavior, with its planar projection and compatibility composite now delegated to the viewing-engine module. It can also delegate to full optics when a caller explicitly supplies `OpticalContext`, leaving `cValueMm` null rather than mislabeling sampled clearance. **The legacy HUD does not yet supply that context or consume the new sampled occlusion, viewer profiles or multi-objective rankings.** An old `ScreenPreset` does not contain a complete `AuditoriumSpec` or occupancy provenance; it cannot faithfully reconstruct curved screens, structures or new eye-height assumptions. Wiring the full engine into that pathway requires an explicit spec/context integration and regression/performance validation; this remains Phase 4B work rather than silently claiming equivalence.

### Verification (all exit 0)

- `npm run typecheck`: `tsc --noEmit`.
- `npm run lint`: `✔ No ESLint warnings or errors`.
- `npm test`: `all test files passed`; Vitest `Test Files  6 passed (6)`, `Tests  46 passed (46)`. Existing jsdom canvas diagnostics remain in the full test log.
- `npm run build`: `✓ Compiled successfully`, `✓ Generating static pages (388/388)`.

### Phase 4B (not started; await review)

Integrate the full spec, live occupancy and selectable viewer profile into the existing store/UI without changing dated booking identity; synchronize camera eye height, show individual metrics and explanatory recommendations, and add side-by-side comparison UI. Ensure scores and camera share the exact same floor/cushion convention. Measure responsiveness in populated halls and address sampling/cache strategy as needed. Browser/mobile, real venues, human viewing preferences, code compliance and production operation remain unverified.

### Phase 4B — viewing integration

- The shared floor-to-eye convention (cushion plus viewer seated eye height) drives first-person camera and optical calculation, including raised decks. The viewer exposes four presets and a bounded custom eye slider, eight recommendation profiles and adjustable/resettable objective weights.
- While a viewer is mounted, the store debounces recomputation for screen geometry/scale, inventory, viewer and weights; stale results are discarded and the best marker is cleared while calculating. Rankings exclude booked/locked inventory. Dated grid seats are converted to an explicitly estimated spec; demo screens retain their curved geometry and aspect. Comparison uses the same occupancy, screen and viewer as ranking; optical deltas are relative to the first seat. Price and score deltas are shown when available. Preview changes focus only.
- Legacy HUD estimates and suggestions remain separately labeled. Optical values distinguish calculations from modeled approximations. No clinical, accessibility or building-code claim is made; absent dated architectural details are not inferred. Sampled heads, obstruction geometry and group contiguity are simplified. Accessibility scoring is not route validation. Seat-to-exit pathfinding, dynamic audience heights, group constraint solving and acoustics remain Phase 5.
- Automated gates: typecheck and lint (zero warnings) passed; logic suite and Vitest passed (7 files, 49 tests); production build passed. jsdom emits pre-existing canvas `getContext` diagnostics. No real browser/GPU or mobile interaction validation was available in this environment.
- Manual review checklist: open a dated showtime and each illustrative hall; change eye presets/custom height and verify first-person movement, screen scale and recomputed best on both maps; try all profiles and custom/reset weights; lock/book a top seat in another session and verify it disappears from results; add four selected/focused seats, compare and preview without changing booking selection; switch halls and verify comparison reset; test mobile layout, dragging, inline auth, booking and trailer playback. Check actual device responsiveness/performance, especially recomputation on larger halls.
- Prototype locks and sandbox payment are not production-safe. Existing modeled-obstacle route checks are not seat-to-exit pathfinding, evacuation analysis or accessibility certification.

### Phase 5A — incomplete engine work; review/continuation required

Added pure TypeScript audience scenarios and an optional head-top input to optics; added an uncalibrated geometric acoustics prototype with illustrative speakers and a future measurement-adapter interface. Added deliberately limited same-row group enumeration and declared-route evidence, plus dedicated unit tests. No React components, meshes or Phase 6 work were changed.

**Not complete:** the group module is not a general exact group optimizer (it searches only same-row windows). The accessibility module only checks existing declared route segments; it does not build a full row/cross-aisle/seat graph, verify companion routes or establish egress from every seat. The existing best-accessibility recommender still uses Phase 4 bay validation, not route-level scoring. The current schema/presets lack surveyed walkway surfaces and complete elevation/transition data; absence of a declared route is not proof of an inaccessible or unsafe physical route. Preset height distributions are illustrative assumptions rather than sourced demographic statistics. No Phase 5B UI/overlays have been started; finish and verify these Phase 5A engine gaps before Phase 5B.

Phase 5A work-in-progress verification: `npm run typecheck` passed; `npm run lint` passed with zero warnings; `npm test` passed (11 Vitest files, 68 tests, plus the logic suite; pre-existing jsdom canvas diagnostics remain); `npm run build` passed and generated 388/388 pages. Changes in this step: `src/engine/viewing/optics.ts`, `src/engine/auditorium/presets.ts`, `src/engine/occupancy/simulator.ts`, `src/engine/grouping/optimizer.ts`, `src/engine/accessibility/routes.ts`, `src/engine/acoustics/estimator.ts`, `test/engine/{occupancy,groupOptimizer,accessibilityRoutes,acoustics}.test.ts`, and `docs/CALCULATIONS.md` and this file. These passing checks do **not** close the functional gaps listed above.

Verification note: a concurrent typecheck/build attempt hit transient missing `.next/types` files because Next build regenerates that directory. After the build completed, typecheck, zero-warning lint and the full test suite were rerun sequentially and passed; the final build succeeded (388/388 pages).

### Phase 5A continuation — still incomplete

The group engine now enumerates consecutive-row, column-overlapping stacked blocks and same-row windows, supports explicit multi-row selection and near-match fallback, and considers worst-member score and physical proximity. This is exact within that candidate class, not arbitrary noncontiguous groups. Tests cover blocked same-row availability, a 2+2 block, budget and bay/companion constraints. Audience presets now use stated ANSUR II active-duty and Zhuzhou age-six sitting-height figures, converted by an assumed 0.43 m cushion; mixtures are moment-matched assumptions. The distinct Phase 4 viewer eye assumption can be higher than the modeled occupants' head tops and remains uncalibrated.

The accessibility scorer now requires a clear declared entrance/exit **approach** in addition to whole-spec validation, scores this partial evidence at 0.5, and warns that a companion or bay route is not verified. It fails closed when modeled route validation fails. **Phase 5A remains incomplete:** no full seat-to-exit/row graph, surveyed walkway transitions, bay-entry route or companion route exists, so the requested full route signals and acceptance tests cannot honestly be claimed. The current demo presets and flagship geometry do not contain that evidence. Do not start Phase 5B or mark Phase 5A accepted on this basis.

Continuation gates were run sequentially: `npm run typecheck` → `tsc --noEmit` passed; `npm run lint` → `✔ No ESLint warnings or errors`; `npm test` → logic suite passed and Vitest `Test Files 11 passed (11)`, `Tests 72 passed (72)` (existing jsdom canvas diagnostics); `npm run build` → `✓ Compiled successfully`, `✓ Generating static pages (388/388)`. These do not close the missing route graph or companion-route requirements.

### Walkway graph continuation — historical status (superseded below)

Added optional typed modeled walkway nodes and edges, generated explicit candidate graphs for the three presets without changing seats, and added Dijkstra-based graph inspection, partial/missing-data handling and modeled bay/companion signals in the recommender. Graph checks include doorway and seat identity, row access, steps, slope, width, bounds, modeled obstacles and seat footprints. New tests cover incomplete data, blocked/severed graph links, stairs, obstacle collisions and recommendation signals.

**Unresolved:** conservative seat-footprint intersection checks reveal that the generated curved-dolby row walkways cross modeled seats; many seats therefore have `unreachable-in-model` rather than a verified path. Some edges in the other halls are blocked as well, although alternate graph paths exist. This fails the requested all-preset modeled seat-to-exit reachability criterion; do not mark Phase 5A complete. The generated waypoints, assumed stairs and narrow 0.30 m row links are design-model assumptions, not surveyed or code-compliant walkways. No Phase 5B/6 work has started.

This continuation's gates were run sequentially: `npm run typecheck` → `tsc --noEmit` passed; `npm run lint` → `✔ No ESLint warnings or errors`; `npm test` → `Test Files 11 passed (11)`, `Tests 81 passed (81)` plus the passing logic suite (existing jsdom canvas diagnostics remain); `npm run build` → `✓ Compiled successfully`, `✓ Generating static pages (388/388)`. These are not Phase 5A acceptance: the curved preset's generated graph still fails modeled seat-to-exit reachability for 82 of 84 seats under the conservative seat-intersection check.

### Phase 5A — ready for acceptance

The curved preset now uses 1.40 m row spacing (formerly 1.10 m), since modeled chair exclusion envelopes overlap at the previous spacing for a 0.30 m clearway; flagship geometry and all 210 seat positions remain unchanged. Curved clearways follow per-seat arc waypoints and midpoint subdivisions through the legroom strip; straight clearways use their row strip. Zone-wide longitudinal aisles avoid chairs and balcony railings. Seat entry stubs exempt only the originating seat; neighboring seats and obstacles remain checked. Declared bay and companion links have explicit pair-specific endpoint handling.

Strict modeled graph results: `imax-flagship` 210/210 seats, `curved-dolby` 84/84, `balcony-multiplex` 112/112; all generated edges clear and each of the three declared bays has a modeled step-free entrance, egress and companion link. Regression tests reject a chord crossing seats, another-seat entry, pillar collisions, and stairs on a step-free path; absent graph remains unverified. The earlier curved-hall failure notes above are historical.

Boundaries: this is an illustrative parametric graph, not a physical survey or legal certification. Its 0.30 m row clearway is a model parameter, not a determination of adequate real-world egress; human widths, evacuation capacity and timing, movable furniture and unmodeled obstructions are not assessed. Curved spacing is an illustrative design change, not a claim about an actual venue. No Phase 5B visual overlays or Phase 6 Studio work has begun.

Sequential verification for the clearway fix: `npm run typecheck` → `tsc --noEmit` passed; `npm run lint` → `✔ No ESLint warnings or errors`; `npm test` → logic suite passed and Vitest `Test Files 11 passed (11)`, `Tests 85 passed (85)` (existing jsdom canvas diagnostics remain); `npm run build` → `✓ Compiled successfully`, `✓ Generating static pages (388/388)`.

## Phase 5B — Experience Intelligence

Added shared transient scenario/group/overlay state, tabbed viewer controls, synthetic occupants and shared optical head heights, group previews and availability-checked application, modeled graph/egress overlays, and uncalibrated speaker/seat acoustics visualizations. No simulated scenario updates authoritative inventory. Hall changes clear group and overlay highlights. The ADA 2010 reference is the only implemented standard. Graphs describe modeled geometry, not surveyed premises or certification; dated estimated maps without graph/speaker data remain unverified/unavailable. Group search is limited to contiguous same-row windows and aligned consecutive-row blocks; sampled height/visibility and geometric acoustic scores are approximations. Dynamic Three.js overlay resources are explicitly disposed, but require real-browser GPU verification. See README for the manual mobile, Crowd Seat View, group, accessibility, acoustic and regression checklist.

Sequential verification (final run): `npm run typecheck` → `tsc --noEmit`, exit 0; `npm run lint` → `✔ No ESLint warnings or errors`; `npm test` → all logic test files passed and Vitest **12 files, 88 tests passed** (existing jsdom canvas `getContext` not-implemented diagnostics); `npm run build` → compiled successfully, **388/388 static pages generated**, exit 0. The first sequential attempt exposed a legacy recommendation regression; it was corrected before the final passing run. Manual browser/GPU checklist remains unverified.

## Phase 6A — Pure Studio analysis

Added immutable spec editor and complete-modeled-graph synchronization, deterministic whole-hall analysis, bounded objective sweeps, same-assumptions A/B comparison, and versioned JSON / self-contained printable HTML report builders. Studio is pure TypeScript and does not change consumer routes, store or inventory. Editor diagnostics include blocked walkway checks; missing/incomplete custom graph data stays unverified. The optimizer is a bounded discrete search, not a global optimum; its current parameter grid does not add capacity. The ADA 2010 dimensional subset, simulated anthropometry, visibility sampling, and uncalibrated direct-field acoustics are not physical survey, certification, or safety assessment. See `docs/CALCULATIONS.md` for definitions, bounds and assumptions. Phase 6B UI is not included.

Phase 6A final sequential gate: `npm run typecheck` → `tsc --noEmit`, exit 0; `npm run lint` → `✔ No ESLint warnings or errors`; `npm test` → all logic test files passed and **15 Vitest files / 95 tests passed**, with existing jsdom canvas `getContext` diagnostics; `npm run build` → `✓ Compiled successfully` and **388/388 static pages generated**, exit 0. `npm ci` was required in the restored workspace and reported 17 dependency vulnerabilities (10 moderate, 4 high, 3 critical); no dependency remediation was attempted in this phase.

## Phase 6B — Studio operator workspace

Added an isolated in-memory Studio Zustand store, `/studio` route and distinct navigation entry. The workspace loads cloned presets or schema-validated local JSON; edits go through Phase 6A helpers with undo, reset, promote, validation, asynchronous scheduling of derived analysis, What-If comparison and bounded optimization. The responsive 3D/2D workspace includes quality, sightline, accessibility and uncalibrated acoustics overlays, eye-height seat inspection, simulated occupants, local model overlay, report downloads and an HTML print/open action. A WebGL failure/context-loss fallback exposes the 2D map. Analysis and optimizer execute on the main thread after scheduling, not a worker. Imported GLB/glTF/OBJ is visual context only and does not change analysis geometry. Studio uses the shared spec shell, screen geometry, importer, and engine kernels; its simplified instanced seats and camera are independent of consumer booking-dependent render components. No live booking state or SSE is used. In-memory state is not persisted across reloads. See README for the manual browser/GPU checklist; browser review remains outstanding.

Phase 6B final sequential verification: `npm run typecheck` → `tsc --noEmit`, exit 0; `npm run lint` → `✔ No ESLint warnings or errors`; `npm test` → all logic test files passed, **16 Vitest files / 98 tests passed**, with existing jsdom canvas `getContext` diagnostics; `npm run build` → `✓ Compiled successfully`, **389/389 static pages generated**, `/studio` included. Production-mode `next start` HTTP smoke: `GET /studio` **200**, `/` **200**, `/auditoriums` **200**, `/api/showtimes` **200**. This does not validate interactive WebGL, file downloads, drag behavior or mobile presentation; the manual checklist remains outstanding.

## Phase 7A — performance, graphics fallback and security hardening

Captured before/after benchmark and route sizes in `docs/PERFORMANCE.md`; the conservative optical broad phase is regression-tested against the unpruned kernel. Studio analysis/optimization can run in cancellable Workers with synchronous fallback. Added persistent opt-in low-graphics 2D mode, context-loss fallback, clamped DPR, selected subscriptions, seat focus labels/rings and dialog focus management. Added security headers, environment checks, limited streamed JSON request bodies, additional API rate limits, structured error logging and database health endpoint; API audit and unresolved npm advisories are in `docs/SECURITY.md`. Security headers intentionally block third-party framing of `/embed`; a compatible allowlist requires follow-up. Real browser/GPU, YouTube/CSP, file import/download, accessibility and iframe integration testing remain outstanding. Phase 7B has not started.

Phase 7A final sequential gate: `npm run typecheck` → `tsc --noEmit`, exit 0; `npm run lint` → `✔ No ESLint warnings or errors`; `npm test` → all logic test files passed, **17 Vitest files / 106 tests passed** (existing jsdom canvas diagnostics remain); `npm run bench` → flagship 53.23 ms, balcony 92.92 ms, 1,000-seat 345.54 ms, crowd 165.54 ms, group 114.36 ms, graph 73.46 ms, Studio sweep 1769.31 ms; `npm run build` → compiled and **389/389 pages generated**. Production-mode HTTP smoke: `/api/health` 200 with `status: ok, db: up`; `/`, `/auditoriums`, `/studio`, `/api/showtimes` all 200; required security headers present on `/` and `/studio`. This verifies HTTP responses, not interactive browser functionality. Audit before/after non-forced fix remains **17 (10 moderate, 4 high, 3 critical)**. Cross-origin `/embed` is blocked by the requested global framing policy. No Phase 7B E2E or packaging work was performed.

## Phase 7B — scoped framing, browser suite and deployment packaging

Restored configurable cross-origin `/embed` framing: non-embed routes retain X-Frame-Options DENY and CSP `frame-ancestors 'none'`; middleware sets an exact-origin `EMBED_ALLOWED_ORIGINS` policy for `/embed` and descendants, defaulting to same-origin. The tested policy retains worker, YouTube and blob directives. The legacy embed postMessage bridge still does not authenticate origin; trusted framing is not message authentication. Added Playwright Chromium specs, TypeScript-checked but **not executed** because the Chromium executable is absent. Added multi-stage Node Dockerfile, Compose PostgreSQL/app services with healthchecks and migration/seed bootstrap, CI gates and optional scheduled/manual browser job, deployment guidance, and the Section 16 evidence/limitations matrix. Docker/Compose and hosted CI could not be run because Docker is unavailable here; no container success is claimed.

Final sequential verification (all exit 0): `npm run typecheck` → `tsc --noEmit`, including `playwright.config.ts` and `e2e/`; `npm run lint` → `✔ No ESLint warnings or errors`; `npm test` → all logic test files passed; Vitest **17 files / 106 tests passed**, with existing jsdom canvas diagnostics; `npm run bench` → flagship 44.03 ms, balcony 112.91 ms, synthetic 1,000-seat 346.38 ms, crowd 166.90 ms, group 119.73 ms, graph 85.16 ms, Studio sweep 1824.09 ms (single-run CPU measurements); `npm run build` → `✓ Compiled successfully`, **389/389 pages generated**, middleware 26.8 kB.

Production-mode Node bootstrap (`scripts/start-app.mjs`, in-memory PGLite) logged `Database migrations, seed and health check complete.` HTTP smoke: `/api/health`, `/`, `/studio`, `/embed`, `/auditoriums`, `/api/showtimes` **200**. `/` and `/studio` send DENY and `frame-ancestors 'none'`; `/embed` omits X-Frame-Options and returned `frame-ancestors 'self' https://partner.example` with the configured runtime origin. `/embed/nested` returned 404 (no route exists) but received the same embed framing policy. `npm audit` still reports **17 findings: 10 moderate, 4 high, 3 critical**. See `docs/FINAL_ACCEPTANCE.md`, `docs/SECURITY.md` and `docs/DEPLOYMENT.md` for remaining browser, security, multi-instance and production limitations.

### Chromium E2E follow-up: viewer toolbar and Studio Builder

- Moved the shared consumer/embed 2D-only / Enable 3D control into an in-flow toolbar above the viewport, outside the bottom booking HUD. Studio already uses an in-flow, wrapping viewport header. The preference and accessible button names are unchanged.
- Kept the Studio Builder obstacle selection in the workspace across tab changes; returning from What-If retains the selected obstacle and its Remove action. Added a DOM regression and strengthened desktop/mobile E2E layout and Studio assertions.
- Investigated WebGL lifetime: hall switches update the layout within the existing SceneCanvas rather than keying a new canvas to the hall. Switching to low graphics intentionally unmounts it; the installed React Three Fiber defers cleanup for 500 ms and calls `forceContextLoss`, which can cause Three.js's context-lost log. Very rapid toggles can transiently overlap during that library cleanup window. Stabilized the loss callback to avoid needless listener churn; genuine context loss still triggers the fallback, and no errors are suppressed. Browser reproduction is still needed to distinguish a particular log from unexpected GPU loss.
- Verification, sequential: typecheck passed; lint passed with zero warnings; `npm test` passed (18 Vitest files, 108 tests, plus logic suite); production build passed (389/389 static pages). Playwright Chromium is not installed here, so the updated browser E2E tests were not executed; E2E/config were included in typechecking. No physical survey, accessibility certification, or production-readiness claim is implied.

### Viewer layout follow-up

The desktop booking E2E opens both analysis sections at once. Their previous unbounded combined height could squeeze the canvas row and push its bottom-anchored HUD upward; the supplied vertical coordinates alone do not establish whether the two buttons intersect horizontally. The analysis sections now share a scrollable area capped at 40% of the viewer height, preserving room for the viewport. The desktop E2E checks full rectangle disjointness rather than assuming a vertical ordering and still clicks Proceed. The mobile booking-bar check remains in place. Sequential typecheck, zero-warning lint, tests (18 files / 108 Vitest tests plus logic suite), and build (389/389 pages) passed. Chromium is unavailable in this environment, so browser geometry and E2E execution remain to be verified locally.

### Production registration / origin follow-up

The sandbox payment control has an implicit wrapping label; the missing control was downstream of authentication. Reproduced a 403 `Invalid origin` from a real production `next start` registration request with `Origin: http://127.0.0.1:<port>`: Next normalizes the internal `nextUrl` loopback host to `localhost`, so comparing Origin to that URL incorrectly rejects the browser's same-origin POST. A server bound to `0.0.0.0` likewise uses the bind host internally rather than the browser-facing host. Mutation checks now compare the Origin against the requested Host and effective request protocol, while rejecting mismatches and malformed hosts; reverse proxies must preserve and validate Host and sanitize forwarded protocol. Origin-less requests retain existing behavior. The inline auth flow now verifies `/api/auth/me` after login and displays a session error rather than silently proceeding without a usable cookie. E2E now reports registration, login and hold HTTP failures explicitly.

Playwright still starts `npm start` (Next production server); `/api/health` initializes migrations and seed via `getDatabase`, as it does for `scripts/start-app.mjs`. Test configuration explicitly uses an empty DATABASE_URL, a test-only SESSION_SECRET, and in-memory PGLite so inherited environment and `.env.local` cannot select a real database. Next's env loader was separately checked to confirm a present empty DATABASE_URL overrides `.env.local`. `npm run test:production-api` (after build, also in CI) starts a production server without a browser and checks same-origin registration, login, session identity, dynamically selected seat hold, declined/approved sandbox booking and cancellation, plus rejected cross-origin requests. It explicitly forwards the Secure cookie rather than claiming to simulate browser cookie handling.

Sequential typecheck and zero-warning lint passed; `npm test` passed (19 Vitest files / 110 tests plus logic suite); build passed (389/389 static pages); production API test passed. Chromium is unavailable here, so Playwright E2E was not executed and browser behavior remains to be verified locally.

### Expiry worker and publisher follow-up — partially complete

An independently runnable expiry loop and Compose restart configuration now use the existing bounded transactional expiry primitive. A real PostgreSQL process test exercises two worker processes, SIGTERM, SIGKILL/restart, and a dropped/restored TCP connection to PostgreSQL. JSON logs contain batch counts and duration, not booking details. The Docker target and hosted CI have not been run in this environment. See `docs/HOLD_EXPIRY_DESIGN.md` for operation and limitations.

The durable outbox publisher and cross-instance consumers remain unimplemented. SSE is still process-local; pending outbox rows must not be pruned. This milestone is not complete and does not provide at-least-once publication or immediate cross-instance delivery.

### Experimental independent outbox consumption — partially complete

A PostgreSQL per-instance/per-showtime checkpoint primitive and opt-in HTTP-process polling bridge are present. Real two-process SSE smoke tests show bidirectional updates and an expiry-worker update before heartbeat. This is not a completed durable delivery milestone: startup is stream-triggered, SSE replay and client revision reconciliation are absent, retention is unbounded, and required failure/load tests remain. See `docs/DURABLE_EVENT_DELIVERY.md`; never infer client receipt from a consumer checkpoint.

### Revision-consistent snapshots — partially complete

Inventory snapshots now use one PostgreSQL repeatable-read snapshot, include a showtime-scoped decimal revision and fixed database-time expiry cutoff, and SSE sends full snapshots. The client rejects older snapshot revisions. PostgreSQL barrier and frontend ordering tests cover these primitives. Durable SSE replay, Last-Event-ID, handshake gap closure and browser acceptance scenarios remain unimplemented; no exactly-once or browser recovery claim is made. See `docs/DURABLE_EVENT_DELIVERY.md`.

### Experimental browser replay — verification in progress

The SSE stream now performs bounded direct outbox reads, emits showtime-scoped revision IDs and public invalidations, and resets to an authorized snapshot on missing history. Reconnect supports Last-Event-ID or the browser hook's cursor query. Snapshot-to-replay commits are covered by PostgreSQL, HTTP and two-browser tests, but this remains experimental: retention, production load, clock rollback and comprehensive outage/slow-client tests remain open. See `docs/DURABLE_EVENT_DELIVERY.md`.

Replay verification: real PostgreSQL and HTTP tests passed Last-Event-ID, missing-history fallback, event ordering and offline expiry replay. A two-process/two-browser test passed live updates, offline revisions, server restart, expiry and a snapshot-before-stream mutation; it also injected a client gap and duplicate. The browser disconnection is deliberately forced while offline, and slow-client saturation and database outage during browser replay remain unverified. Do not interpret these tests as a production readiness or exactly-once claim.
