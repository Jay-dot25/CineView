# Final Chrome/Edge demo verification

**Classification: Experimental demo ready.** This is a classification of the existing demo implementation, not a claim that an installed extension journey or live cinema page has been verified. Neither limited beta nor production readiness is established.

## Package and permissions

- `extension/` is an unpacked Manifest V3 source package; it does not have a separate extension build output. `cineview-extension-unpacked.zip` contains the same 20 files as the directory, byte for byte, plus the directory entry; ZIP integrity passed. It is not a signed or store-reviewed package. The viewer is a separate Next.js application.
- Static inspection found the background module (`background.js`), action popup (`popup.html`), popup CSS/scripts/icons, all manifest-declared content JS/CSS, and dynamically injected `bmsMapperHook.js` / `bmsCanvasHook.js`. No referenced files were missing. Every extension JavaScript file passed `node --check`. PNG headers report 16×16, 48×48 and 128×128 as declared. The JSON says manifest version 3 and its entry-point structure is consistent with MV3, but static checks are not Chrome's complete manifest validator.
- `storage` is used for viewer preferences and onboarding; `scripting` is used for MAIN-world injection. `activeTab` supports user-gesture tab access, though existing site host permissions may make it redundant for supported hosts; removal must be tested in Chrome/Edge rather than assumed safe. There is no blanket `<all_urls>` or `tabs` permission. BookMyShow host access covers HTTP and HTTPS, District covers HTTPS; localhost/127.0.0.1 access supports local test pages and is broader than fixture paths at the manifest level. Content-script match patterns also cover entire specified hosts, with route gating in code. Base-domain and wildcard entries may overlap. Permission minimization and reducing BookMyShow page-world capture scope need a browser-tested review; no claim of proven minimal permissions. `layoutCache.js` is present but not listed in the manifest or referenced by production extension scripts, so its packaging need should also be reviewed. None were removed without verification.
- The source/ZIP static checks do **not** prove the directory loads in Chrome or Edge. No installed Chrome/Edge binary was available in the sandbox. The available `/tmp/cineview-browser/chromium` was launched as a persistent context with unpacked-extension flags, both in the earlier attempt and again with Playwright's default `--disable-extensions` argument explicitly removed. In both attempts no extension service worker appeared within 12 seconds. This does not establish whether the package would load in a full desktop browser.

## Journey evidence

Actual unpacked load, popup, onboarding completion, real active-tab page detection, viewer launch, seat interaction, recommendation/seat details, warning checks, navigation away/back, reload and extension/service-worker console inspection: **not verified in an installed extension environment**. The separate jsdom popup tests and website Playwright snapshot/2D tests cover portions of the UI but are not substitutes. The local fixture is synthetic and no BookMyShow or District live site was exercised. Manual steps are in the root and extension READMEs; inspect `chrome://extensions` / `edge://extensions` errors and service-worker console as well as the tab console during a real test.

## Optional durable consumer assessment

The extension preview reads a host-page layout and uses `/embed`; it does not depend on the CineView inventory consumer, PostgreSQL, booking SSE, or payments. The optional `CINEVIEW_INSTANCE_ID`-gated consumer is a separate experimental multi-instance sandbox booking subsystem. There is an indirect viewer dependency on the Next.js server; not all other viewer concerns or server exposure disappear with the consumer disabled.

Three fresh sequential runs of `npm run test:multi-instance-durable` against the dedicated local PostgreSQL database with existing diagnostics gave **fail, pass, fail**. Both failures were the unchanged observer checkpoint deadline; the pass reached revision 2664 from checkpoint 9. In each run the test had observed the changed seat in the remote SSE snapshot before checking the checkpoint. This does not prove the consumer delivered that particular snapshot: snapshot refresh/polling may observe current DB state. The test consumer reads at most one next event per showtime per poll and this database has a substantial historical outbox; catch-up backlog is plausible context, not an established cause. The failure is intermittent, and unresolved. It can affect durability/replay and cross-instance notification latency in the separate multi-instance booking product; actual customer impact, frequency and root cause are unproven. It does not block a local extension fixture preview by dependency. Full regression must not be called green.

## Dependency audit — 13 affected package entries

`npm audit --json` currently reports 3 critical, 4 high and 6 moderate entries. Direct/transitive is relative to this project. Exposure refers to the unpacked extension *and its separately hosted viewer*, not a claim of exploitability. No affected npm dependencies are bundled into the plain extension package. `npm audit` proposed fixes are not automatically proven safe. The current lockfile was not modified.

| Affected entry | Severity | Relationship / scope | Extension / viewer exposure | Available fix and safety assessment |
|---|---|---|---|---|
| `next` | Critical | Direct production | The viewer server uses Next; advisory-specific reachability is unproven, server exposure matters. | Audit suggests Next 16.5.3, a breaking major; no safe in-range fix verified. Review migration and advisories. |
| `postcss` (nested under Next) | High | Transitive production/build | Used by Next build/toolchain; specific runtime reachability unproven. Not in extension. | Audit suggests Next 16.5.3; no safe compatible override verified. |
| `vitest` | Critical | Direct development | Test runner only, not shipped extension or viewer runtime. | Audit suggests Vitest 5.1.2 major; review compatibility. |
| `tinypool` | Critical | Transitive development via Vitest | Test worker only, not shipped runtime. | Audit suggests Vitest 5.1.2 major; no tested safe override. |
| `@vitest/mocker` | Moderate | Transitive development via Vitest | Test mocking only, not shipped runtime. | Audit suggests Vitest 5.1.2 major; no tested safe override. |
| `eslint-config-next` | High | Direct development | Lint only, not shipped runtime. | Audit suggests 16.5.3 major; review alongside Next migration. |
| `@next/eslint-plugin-next` | High | Transitive development via ESLint config | Lint only. | Audit suggests eslint-config-next 16.5.3; no tested safe override. |
| `glob` | High | Transitive development via Next ESLint plugin | Lint tooling; CLI advisory preconditions not established. | Audit suggests eslint-config-next 16.5.3; no tested safe override. |
| `minimatch` | Moderate | Transitive development via glob | Lint tooling only. | Audit suggests eslint-config-next 16.5.3; no tested safe override. |
| `drizzle-kit` | Moderate | Direct development | Migration/DB tooling; extension preview does not require it. | Audit proposes 0.18.1, a backwards major/downgrade, not accepted as safe; assess newer compatible migration path. |
| `@esbuild-kit/esm-loader` | Moderate | Transitive development via drizzle-kit | Migration tooling only. | Audit points to drizzle-kit 0.18.1 downgrade; no tested safe fix. |
| `@esbuild-kit/core-utils` | Moderate | Transitive development via loader | Migration tooling only. | Audit points to drizzle-kit 0.18.1 downgrade; no tested safe fix. |
| `esbuild` (nested under core-utils) | Moderate | Transitive development via loader | Migration tooling; vulnerable dev-server conditions not established. | Audit points to drizzle-kit 0.18.1 downgrade; no tested safe fix. |

Detailed advisory links and reachability analysis are in `docs/DEPENDENCY_AUDIT.md`. `npm ls --all` exits 1 on the existing Vite/@types/node peer mismatch; no forced install or audit suppression was used.

## Release blockers

Run the actual unpacked Chrome and Edge journey with console inspection and navigation/reload; verify real site permission prompts and rendering. Test live site adapters only with normal authorized access and no checkout/payment bypass. Review permissions, data minimization, privacy policy and signed/store packaging. Address the viewer's dependency advisories and independently investigate the optional backend's intermittent checkpoint lag before relying on that subsystem. Actual live pricing/availability and physical accessibility must never be inferred from model outputs.

## Checks in this verification pass

- Passed: package file/ZIP byte comparison, ZIP integrity, declared PNG dimensions, referenced entry points and popup assets present, `node --check extension/*.js`, `git diff --check`.
- Passed: `node test/logic/popup.test.js` (jsdom/mock extension APIs), `node test/logic/route.test.js` (117 assertions), `npm run typecheck`, `npm run lint`, `npm run test:logic` (19 files), `npm run test:engine` (154 tests in 30 files), and website Playwright suite `npx playwright test --config=/tmp/cineview-playwright.config.cjs` (7/7). These do not prove an installed-extension journey. The passing browser suite logged 401/404 responses and a blocked external sample-video request in viewer diagnostics.
- Failed: `npm run test:multi-instance-durable` in two of three fresh runs; one passed. Previous final sequential run also failed this checkpoint assertion. `npm audit` reports the 13 entries above, and `npm ls --all` exits 1 on the peer mismatch.
- No extension or viewer code was changed in this verification pass. The previous final sequential run's build and other backend suites are listed in `docs/EXTENSION_READINESS.md`; they were not re-run here.
