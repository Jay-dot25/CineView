# CineView

CineView is a cinema-seat visualization and operator-analysis prototype. A shared seat geometry model powers a 2D seat map, an interactive 3D viewer, modeled sightlines and recommendations, while **CineView Studio** provides isolated auditorium editing, analysis and What-If reports.

> **Not production-ready.** Checkout is a development-only payment simulation; tickets are not valid for entry. Modeled accessibility and acoustics are not physical surveys, legal certification or calibrated measurements. Security advisories, process-local SSE and rate limiting, browser/GPU validation and distributed booking races remain unresolved. Do not use this prototype for real sales or safety decisions.

## Quickstart

Requires Node 22 and npm:

```sh
npm ci
npm run dev
# http://localhost:3000
```

With no configuration, the server uses persistent local PGLite in `.data/pglite` and initializes schema and seed data on first database access. See `.env.example` and [deployment](docs/DEPLOYMENT.md) for optional PostgreSQL, production-mode secrets, Compose, and embed framing settings. `/api/health` reports database reachability without exposing credentials. The current environment has not run Docker/Compose or the Playwright browser suite.

## Experiences

- **Consumer:** `/` and dated showtimes, `/auditoriums` for three modeled halls. Explore 2D or 3D, use the low-graphics fallback, inspect sightlines, simulate crowds, preview groups, and perform sandbox-only booking.
- **Studio:** `/studio` maintains an isolated in-memory draft and baseline; edit a preset or local JSON, analyze and compare the model, run a bounded optimizer, and export JSON or printable HTML. Imported GLB/glTF/OBJ is a visual overlay, not analysis geometry. Studio state is lost on refresh.
- **Embed:** `/embed` receives a seat layout from the Chrome extension. Same-origin framing works by default; a deployment must explicitly configure exact host origins using `EMBED_ALLOWED_ORIGINS` for cross-origin embedding. The current postMessage bridge does not authenticate message origins; see [security](docs/SECURITY.md) before allowing a host.

## Architecture

- `src/engine/auditorium`, `viewing`, `occupancy`, `grouping`, `accessibility`, `acoustics`: shared model and analysis kernels.
- `src/engine/studio` and `src/workers`: deterministic editor, analyzer, bounded optimization, comparison, reports and browser worker adapter.
- `src/components` and `src/store`: Consumer UI and booking state; Studio uses its own store and does not access booking inventory.
- `src/server`, `src/db`, `src/app/api`: sessions, persistent prototype booking, SSE and database access. PGlite is local; PostgreSQL is supported but distributed correctness and SSE remain unproven.
- `extension`, `src/app/embed`: browser extension and viewer bridge. `e2e` contains Playwright browser scenarios.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Local Next development server |
| `npm run typecheck` | TypeScript validation, including Playwright configuration/specs |
| `npm run lint` | ESLint |
| `npm test` | Logic and Vitest engine/integration suites |
| `npm run bench` | Reproducible single-run engine benchmark |
| `npm run build` | Production Next build |
| `npm run start` | Serve an existing build |
| `npm run test:e2e` | Playwright Chromium browser suite (requires installed browser and a build) |

Run verification commands sequentially; Next regenerates `.next/types` during builds. To install the browser on a supported machine, run `npx playwright install --with-deps chromium`, then `npm run build && npm run test:e2e`. E2E uses its own local database and must not target production data.

## Documentation

- [Architecture and phase plan](docs/ARCHITECTURE_PLAN.md)
- [Calculations, geometry and assumptions](docs/CALCULATIONS.md)
- [Measured performance and profiling limits](docs/PERFORMANCE.md)
- [Security review and audit triage](docs/SECURITY.md)
- [Deployment, environment and Compose](docs/DEPLOYMENT.md)
- [Final acceptance evidence and limitations](docs/FINAL_ACCEPTANCE.md)
- [Development progress and exact verification](docs/DEVELOPMENT_PROGRESS.md)

## Manual browser checklist

On desktop and mobile, check 2D-only booking, viewer focus and keyboard navigation; switch halls; try Group Finder and declined/approved sandbox checkout; refresh and cancel. In Studio, edit geometry, inspect modeled accessibility, compare drafts, apply an optimizer candidate, and download both reports. Verify WebGL context loss, memory disposal, Worker CSP, YouTube, model imports, cross-origin embed allowlisting, and screen-reader behavior in actual browsers. These checks are not replaced by HTTP smoke tests or typechecking.
"# CineView" 
