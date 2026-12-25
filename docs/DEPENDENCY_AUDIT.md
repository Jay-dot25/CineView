# Phase 0 dependency advisory register

Snapshot: `npm audit` and `npm audit --json` against the current lockfile: 13 entries, 3 critical, 4 high, 6 moderate. Entries are affected packages, not unique exploits. No advisory was suppressed or fixed in this step. `npm ls --all` reported ELSPROBLEMS because Vite expects `@types/node` ^20.19.0 or >=22.12.0 while the project pins 20.16.10. `npm outdated` reports no compatible update for Next, Vitest or eslint-config-next under current ranges. Reachability below is an assessment, not exploit verification.

## next

- Severity / directness / path: critical; direct runtime: next.
- Installed: 14.2.35 (node_modules/next). Aggregate audit range: <=16.3.0-preview.10.
- Reachability: Application runs Next App Router and API routes; specific exploit preconditions are not established. Windows-specific advisory does not apply to this Linux test host; no production-wide claim.
- npm proposed remediation: next@16.5.3 (major: true). No compatible patch/minor is provided for the affected tree by the current audit. Individual transitive patched releases cannot be substituted safely under incompatible parent constraints without a reviewed upgrade.
- Direct advisories (including moderate ones contributing to this package):
  - [GHSA-9g9p-9gw9-jx7f](https://github.com/advisories/GHSA-9g9p-9gw9-jx7f) — moderate; affected >=10.0.0 <15.5.10; Next.js self-hosted applications vulnerable to DoS via Image Optimizer remotePatterns configuration.
  - [GHSA-h25m-26qc-wcjf](https://github.com/advisories/GHSA-h25m-26qc-wcjf) — high; affected >=13.0.0 <15.0.8; Next.js HTTP request deserialization can lead to DoS when using insecure React Server Components.
  - [GHSA-ggv3-7p47-pfv8](https://github.com/advisories/GHSA-ggv3-7p47-pfv8) — moderate; affected >=9.5.0 <15.5.13; Next.js: HTTP request smuggling in rewrites.
  - [GHSA-3x4c-7xq6-9pq8](https://github.com/advisories/GHSA-3x4c-7xq6-9pq8) — moderate; affected >=10.0.0 <15.5.14; Next.js: Unbounded next/image disk cache growth can exhaust storage.
  - [GHSA-q4gf-8mx6-v5v3](https://github.com/advisories/GHSA-q4gf-8mx6-v5v3) — high; affected >=13.0.0 <15.5.15; Next.js has a Denial of Service with Server Components.
  - [GHSA-8h8q-6873-q5fj](https://github.com/advisories/GHSA-8h8q-6873-q5fj) — high; affected >=13.0.0 <15.5.16; Next.js Vulnerable to Denial of Service with Server Components.
  - [GHSA-3g8h-86w9-wvmq](https://github.com/advisories/GHSA-3g8h-86w9-wvmq) — low; affected >=12.2.0 <15.5.16; Next.js's Middleware / Proxy redirects can be cache-poisoned.
  - [GHSA-ffhc-5mcf-pf4q](https://github.com/advisories/GHSA-ffhc-5mcf-pf4q) — moderate; affected >=13.4.0 <15.5.16; Next.js vulnerable to cross-site scripting in App Router applications using CSP nonces.
  - [GHSA-vfv6-92ff-j949](https://github.com/advisories/GHSA-vfv6-92ff-j949) — low; affected >=13.4.6 <15.5.16; Next.js vulnerable to cache poisoning via collisions in React Server Component cache-busting.
  - [GHSA-gx5p-jg67-6x7h](https://github.com/advisories/GHSA-gx5p-jg67-6x7h) — moderate; affected >=13.0.0 <15.5.16; Next.js has cross-site scripting in beforeInteractive scripts with untrusted input.
  - [GHSA-h64f-5h5j-jqjh](https://github.com/advisories/GHSA-h64f-5h5j-jqjh) — moderate; affected >=10.0.0 <15.5.16; Next.js has a Denial of Service in the Image Optimization API.
  - [GHSA-c4j6-fc7j-m34r](https://github.com/advisories/GHSA-c4j6-fc7j-m34r) — high; affected >=13.4.13 <15.5.16; Next.js vulnerable to server-side request forgery in applications using WebSocket upgrades.
  - [GHSA-wfc6-r584-vfw7](https://github.com/advisories/GHSA-wfc6-r584-vfw7) — moderate; affected >=14.2.0 <15.5.16; Next.js vulnerable to cache poisoning in React Server Component responses.
  - [GHSA-36qx-fr4f-26g5](https://github.com/advisories/GHSA-36qx-fr4f-26g5) — high; affected >=12.2.0 <15.5.16; Next.js has a Middleware / Proxy bypass in Pages Router applications using i18n.
  - [GHSA-m99w-x7hq-7vfj](https://github.com/advisories/GHSA-m99w-x7hq-7vfj) — high; affected >=13.0.0 <15.5.21; Next.js: Denial of Service in App Router using Server Actions.
  - [GHSA-89xv-2m56-2m9x](https://github.com/advisories/GHSA-89xv-2m56-2m9x) — high; affected >=14.1.1 <15.5.21; Next.js: Server-Side Request Forgery in Server Actions on custom servers.
  - [GHSA-68g3-v927-f742](https://github.com/advisories/GHSA-68g3-v927-f742) — moderate; affected >=13.0.0 <15.5.21; Next.js: Cache confusion of response bodies for requests with bodies.
  - [GHSA-4633-3j49-mh5q](https://github.com/advisories/GHSA-4633-3j49-mh5q) — moderate; affected >=13.0.0 <15.5.21; Next.js: Cache confusion of response bodies for requests with bodies containing invalid UTF-8 byte sequences.
  - [GHSA-4c39-4ccg-62r3](https://github.com/advisories/GHSA-4c39-4ccg-62r3) — moderate; affected >=13.0.0 <15.5.21; Next.js: Unbounded Server Action payload in Edge runtime.
  - [GHSA-p9j2-gv94-2wf4](https://github.com/advisories/GHSA-p9j2-gv94-2wf4) — high; affected >=12.0.0 <15.5.21; Next.js: Server-Side Request Forgery in rewrites via attacker-controlled destination hostname.
  - [GHSA-955p-x3mx-jcvp](https://github.com/advisories/GHSA-955p-x3mx-jcvp) — moderate; affected >=13.0.0 <15.5.21; Next.js: Unauthenticated disclosure of internal Server Function endpoints.
  - [GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36) — critical; affected >=13.4.0 <15.5.24; Next.js: Unauthenticated Remote Code Execution on windows-hosted servers.
  - [GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4) — critical; affected >=10.0.0 <15.5.24; Next.js: Unauthenticated Remote Code Execution in Image Optimization API when AVIF files are used.
  - [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) — critical; affected >=10.0.0 <=15.5.27; Next.js: Unauthenticated Remote Code Execution in Image Optimization API when SVG files are used.
  - [GHSA-p3m5-59mp-jv5r](https://github.com/advisories/GHSA-p3m5-59mp-jv5r) — high; affected >=13.0.0 <=15.5.27; Next.js: Denial of Service in App Router using Server Actions.
  - [GHSA-pc58-hwjq-p385](https://github.com/advisories/GHSA-pc58-hwjq-p385) — moderate; affected <=15.5.28; Next.js: Cross-client response injection and disclosure in self-hosted Next.js applications forwarding fetched responses.
- Inherited advisory paths: postcss; see those package sections or audit output.

## vitest

- Severity / directness / path: critical; direct dev: vitest.
- Installed: 3.2.7 (node_modules/vitest). Aggregate audit range: 0.0.95 - 4.1.10.
- Reachability: Used by local/CI test runner; not a production dependency. Exploit preconditions not established.
- npm proposed remediation: vitest@5.1.2 (major: true). No compatible patch/minor is provided for the affected tree by the current audit. Individual transitive patched releases cannot be substituted safely under incompatible parent constraints without a reviewed upgrade.
- Direct advisories (including moderate ones contributing to this package):
  - [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) — moderate; affected >=2.1.0 <4.1.11; Vitest: Path Traversal / Arbitrary File Read via @vitest/mocker Redirect Mock.
- Inherited advisory paths: @vitest/mocker, tinypool; see those package sections or audit output.

## tinypool

- Severity / directness / path: critical; dev: vitest → tinypool.
- Installed: 1.1.1 (node_modules/tinypool). Aggregate audit range: <=2.1.1.
- Reachability: Loaded by Vitest tests; prototype-pollution precondition not established.
- npm proposed remediation: vitest@5.1.2 (major: true). No compatible patch/minor is provided for the affected tree by the current audit. Individual transitive patched releases cannot be substituted safely under incompatible parent constraints without a reviewed upgrade.
- Direct advisories (including moderate ones contributing to this package):
  - [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3) — critical; affected <=2.1.0; Tinypool: Prototype Pollution gadget in worker options leads to Remote Code Execution.
  - [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr) — critical; affected <2.1.2; Tinypool: Prototype Pollution Gadget to RCE in run() options.

## glob

- Severity / directness / path: high; dev: eslint-config-next → @next/eslint-plugin-next → glob.
- Installed: 10.3.10 (node_modules/glob). Aggregate audit range: 9.0.0 - 13.0.7.
- Reachability: Used under ESLint plugin. No application invocation of vulnerable glob CLI with attacker-controlled command was established; other advisory conditions unverified.
- npm proposed remediation: eslint-config-next@16.5.3 (major: true). No compatible patch/minor is provided for the affected tree by the current audit. Individual transitive patched releases cannot be substituted safely under incompatible parent constraints without a reviewed upgrade.
- Direct advisories (including moderate ones contributing to this package):
  - [GHSA-5j98-mcp5-4vw2](https://github.com/advisories/GHSA-5j98-mcp5-4vw2) — high; affected >=10.2.0 <10.5.0; glob CLI: Command injection via -c/--cmd executes matches with shell:true.
  - [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) — moderate; affected >=9.0.0 <13.0.7; Glob: AbortSignal cancellation bypass allows post-timeout filesystem traversal.
- Inherited advisory paths: minimatch; see those package sections or audit output.

## @next/eslint-plugin-next

- Severity / directness / path: high; dev: eslint-config-next → @next/eslint-plugin-next → glob.
- Installed: 14.2.35 (node_modules/@next/eslint-plugin-next). Aggregate audit range: 14.0.5-canary.0 - 15.0.0-rc.1.
- Reachability: Development lint plugin; inherits glob findings. Reachability as glob.
- npm proposed remediation: eslint-config-next@16.5.3 (major: true). No compatible patch/minor is provided for the affected tree by the current audit. Individual transitive patched releases cannot be substituted safely under incompatible parent constraints without a reviewed upgrade.
- Inherited advisory paths: glob; see those package sections or audit output.

## eslint-config-next

- Severity / directness / path: high; direct dev: eslint-config-next → @next/eslint-plugin-next → glob.
- Installed: 14.2.35 (node_modules/eslint-config-next). Aggregate audit range: 14.0.5-canary.0 - 15.0.0-rc.1.
- Reachability: Development lint config; inherits plugin/glob findings. Reachability as glob.
- npm proposed remediation: eslint-config-next@16.5.3 (major: true). No compatible patch/minor is provided for the affected tree by the current audit. Individual transitive patched releases cannot be substituted safely under incompatible parent constraints without a reviewed upgrade.
- Inherited advisory paths: @next/eslint-plugin-next; see those package sections or audit output.

## postcss

- Severity / directness / path: high; runtime/build: next → postcss.
- Installed: 8.4.31 (node_modules/next/node_modules/postcss). Aggregate audit range: <=8.5.22.
- Reachability: Bundled under Next; app builds CSS. No attacker-controlled CSS source-map processing established; runtime reachability unverified.
- npm proposed remediation: next@16.5.3 (major: true). No compatible patch/minor is provided for the affected tree by the current audit. Individual transitive patched releases cannot be substituted safely under incompatible parent constraints without a reviewed upgrade.
- Direct advisories (including moderate ones contributing to this package):
  - [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93) — moderate; affected <8.5.10; PostCSS has XSS via Unescaped </style> in its CSS Stringify Output.
  - [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q) — high; affected <=8.5.11; PostCSS: Arbitrary file read and information disclosure via attacker-controlled sourceMappingURL in CSS comments.
  - [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp) — moderate; affected <=8.5.22; PostCSS: incomplete fix of GHSA-6g55-p6wh-862q — attacker-controlled sourceMappingURL reads arbitrary .map files when `from` is unset.
  - [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849) — high; affected <=8.5.17; PostCSS: Path Traversal in Previous Source Map Auto-Loading (sourceMappingURL) leads to Arbitrary .map File Disclosure.

## Approval-gated migration proposal

1. Obtain explicit approval for a Next and ESLint major migration. Inventory Next configuration, middleware, routes, React compatibility, image/trailer/embed CSP and deployment. Upgrade in isolation; preserve 2D/3D, auth, SSE, extension and sandbox workflows.
2. Separately obtain approval for a Vitest major migration; verify Node/TypeScript, jsdom, mocks, workers and CI compatibility. Review the transitive tree, not only the top-level count.
3. Re-run lockfile and production-only audit, full sequential gates, PostgreSQL and multi-instance failure tests, and browser tests on the pinned browser and real devices. Document residual findings and independent security review. Do not use force, peer-dependency bypasses, suppressions or unvalidated overrides.

## Individual high/critical advisory version boundaries

These are the first versions outside the **reported individual affected range**, not a guarantee that the entire dependency tree is clean or compatible. Applying them to the current exact dependency pins would require a reviewed parent upgrade or incompatible override. In particular, fixing the glob CLI advisory alone does not resolve the remaining glob/minimatch findings.

| Package | Advisory | Affected range | First outside reported range |
|---|---|---|---|
| next | [GHSA-h25m-26qc-wcjf](https://github.com/advisories/GHSA-h25m-26qc-wcjf) | >=13.0.0 <15.0.8 | 15.0.8 |
| next | [GHSA-q4gf-8mx6-v5v3](https://github.com/advisories/GHSA-q4gf-8mx6-v5v3) | >=13.0.0 <15.5.15 | 15.5.15 |
| next | [GHSA-8h8q-6873-q5fj](https://github.com/advisories/GHSA-8h8q-6873-q5fj) | >=13.0.0 <15.5.16 | 15.5.16 |
| next | [GHSA-c4j6-fc7j-m34r](https://github.com/advisories/GHSA-c4j6-fc7j-m34r) | >=13.4.13 <15.5.16 | 15.5.16 |
| next | [GHSA-36qx-fr4f-26g5](https://github.com/advisories/GHSA-36qx-fr4f-26g5) | >=12.2.0 <15.5.16 | 15.5.16 |
| next | [GHSA-m99w-x7hq-7vfj](https://github.com/advisories/GHSA-m99w-x7hq-7vfj) | >=13.0.0 <15.5.21 | 15.5.21 |
| next | [GHSA-89xv-2m56-2m9x](https://github.com/advisories/GHSA-89xv-2m56-2m9x) | >=14.1.1 <15.5.21 | 15.5.21 |
| next | [GHSA-p9j2-gv94-2wf4](https://github.com/advisories/GHSA-p9j2-gv94-2wf4) | >=12.0.0 <15.5.21 | 15.5.21 |
| next | [GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36) | >=13.4.0 <15.5.24 | 15.5.24 |
| next | [GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4) | >=10.0.0 <15.5.24 | 15.5.24 |
| next | [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) | >=10.0.0 <=15.5.27 | 15.5.28 |
| next | [GHSA-p3m5-59mp-jv5r](https://github.com/advisories/GHSA-p3m5-59mp-jv5r) | >=13.0.0 <=15.5.27 | 15.5.28 |
| tinypool | [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3) | <=2.1.0 | 2.1.1 |
| tinypool | [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr) | <2.1.2 | 2.1.2 |
| glob | [GHSA-5j98-mcp5-4vw2](https://github.com/advisories/GHSA-5j98-mcp5-4vw2) | >=10.2.0 <10.5.0 | 10.5.0 |
| postcss | [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q) | <=8.5.11 | 8.5.12 |
| postcss | [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849) | <=8.5.17 | 8.5.18 |

Registry metadata also lists Next 15.5.31 (still a major upgrade from 14, and still pins PostCSS 8.4.31), Vitest 4.1.12 and tinypool 2.1.2; these are candidates for a separate compatibility and full-tree audit, not upgrades performed here. npm proposes Next/ESLint 16.5.3 and Vitest 5.1.2 for this lockfile.
