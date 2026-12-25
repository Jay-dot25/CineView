# Cross-instance browser replay investigation

Status: **partial; original timeout not explained**. This is not a payment-durability completion claim.

## Original evidence and actual topology

`/tmp/cineview-p2-final-test-browser-replay.log` shows the second browser's seat was still available after the existing nine-second assertion. It does not contain outbox identity, browser-specific stream frames, snapshot revisions, checkpoints, or server timing. Three immediate unchanged reruns passed, but neither those passes nor the original output can distinguish a database, server, transport, browser, client-reconciliation, or scheduler cause.

The original fixture explicitly sets `CINEVIEW_INSTANCE_ID` to the empty string on both Next processes. Therefore **no durable consumer is active in that test**: the browser's SSE route directly calls `readReplayBatch` against PostgreSQL on its own poll timer. There is no consumer checkpoint or local consumer publication in that path. The mutating browser uses instance 0; the observing browser uses instance 1. The consumer-enabled path is separately exercised by `test:multi-instance-durable` and `test:consumer`; it cannot be retroactively inferred from the original failure.

## Scoped diagnostic instrumentation

`test/integration/browser-replay.mjs` keeps the original nine-second UI assertion and records only test-instance labels, showtime, revision, opaque outbox ID, per-page EventSource sequence number, event type/time, snapshot revision/status, server SSE event categories, and final seat state. It does not log cookie, customer, booking, hold, or payment data. A successful first hold checks that the corresponding durable outbox event exists, and independently requires that the specific observing browser's EventSource reports that revision. Browser UI may reconcile from a snapshot before the particular inventory frame arrives; receipt and UI observation are measured separately.

Set `CINEVIEW_REPLAY_PROXY_TRACE=1` to route the observing browser's SSE requests through a test-only, streaming local proxy. Each browser EventSource carries a test-scoped connection number in its query and the proxy records only frame type, revision, sequence and time; it does not buffer or forward sensitive event payloads to logs. This correlates the recorded server-to-proxy frame with the browser EventSource frame for that same connection, not with a global process log. The proxy changes the experiment's transport and therefore proxy measurements do not prove timings in the original direct connection. In direct mode no proxy-frame time or checkpoint is invented.

`test:multi-instance-durable` now independently captures the observer's checkpoint before/after, outbox ID, revision and SSE snapshot revision. This verifies that a durable consumer can catch up, but it is a different configuration from the failed browser run. Its restart and checkpoint tests and `test:consumer` cover restart, progress isolation, ordered retry and duplicate callbacks. An HTTP SSE snapshot is not evidence of an individual browser's receipt.

## Measurements and limits

After instrumentation, direct diagnostic runs 1–6 passed; commit-response-to-browser inventory receipt was 48–6,828 ms and commit-response-to-disabled UI 108–6,937 ms. A later five direct runs with pending-allocation checks passed, with receipt 256–6,122 ms and disabled UI 100–6,631 ms. In five instrumented-proxy runs the specific server-to-proxy frame arrived 351–990 ms after the mutation response; proxy-to-browser callback ranged 0–3,214 ms, and UI observation 1,319–4,076 ms. Time origins are local wall-clock observations; the mutation response itself follows the actual commit, callbacks can be scheduled later, and UI can update through another snapshot before the measured frame. These are individual synthetic samples, not an SLO or proof of the original failure's layer.

The original timeout has **not been reproduced with these diagnostics** and its cause is unknown. The timing spread makes it inappropriate to classify the original as a harness race, scheduler contention or server defect solely from subsequent passes. No production SSE behavior or nine-second assertion was changed. `/tmp/cv-cross-trace-{1..6}.log` and `/tmp/cv-cross-final-{direct,proxy}-{1..5}.log` contain the individual observations.

## Scenario coverage and remaining gaps

The real two-browser/two-application test covers bidirectional mutations, three ordered revisions after offline disconnect, reconnect, one server restart while the peer remains live, and pending-allocation creation/release observed by the other browser. The second instance's durable checkpoint restart is independently covered by the durable-consumer integration test, not the original direct-poll browser. Browser-injected duplicate and revision-gap handling, SSE replay, and account-switch ownership tests exist. The account-switch test additionally verifies that the first new showtime EventSource after switching does not contain the previous account's cursor.

`test/engine/inventoryReconciliation.test.ts` and `snapshotRevision.test.ts` exercise delayed older snapshot ordering in the actual client store, and the account-switch browser test holds an old authorized response across a switch. A same-account, cross-instance browser test in which an already-applied newer snapshot is followed by a delayed older snapshot is **not yet demonstrated**. There is no exactly-once delivery claim. A full regression and its individual results must be reported separately; passing it cannot determine the original failure's root cause.

## Final regression

After the diagnostic and test additions, typecheck, lint, logic, full Vitest (146 tests), production build, payment-operation and pending-allocation PostgreSQL tests, both allocation lock-order tests, booking/release, expiry, outbox, consumer and multi-instance suites, SSE replay/outage/backpressure/shutdown, browser replay/overflow, HTTP entrypoint tests, full Playwright (6 tests, including account switching), `drizzle-kit check`, and `git diff --check` passed. A separate proxy-traced browser replay also passed. The original nine-second replay failure remains unexplained, so this passing regression is not a root-cause determination.

In that final proxy-traced run, the matching frame appeared at the test proxy 472 ms after the mutation response and its matching browser callback 4,946 ms later; the UI assertion passed 5,928 ms after the response. These observations localize this particular sample's delay to somewhere after the proxy recorded the frame and before the browser callback, including proxy forwarding, socket buffering, browser delivery and JavaScript scheduling. They do not determine the root cause of the earlier uninstrumented timeout. The direct final run observed the browser event at 1,662 ms and the UI assertion at 2,168 ms. Final logs are under `/tmp/cv-cross-regression-*.log`.

## Adversarial stale snapshot browser fixture

`npm run test:cross-instance-stale` starts two independent Next instances and a test-only Vite page using the actual booking store and `useSeatSync`. It holds an authenticated GET response from the reader instance, performs a peer mutation, verifies the corresponding PostgreSQL outbox row and strictly newer **same-showtime** revision, and waits for the real inventory SSE event and authoritative refresh to apply that revision to the browser store. It then releases and applies the held response through the store's ordinary snapshot reconciliation and checks both store state and rendered fixture outputs. Duplicate and older inventory frames are dispatched to the hook afterward. The fixture is an adversarial test: its delayed GET deliberately bypasses the normal serialized GET lane. It is not evidence that ordinary production GETs overlap, nor does it exercise the full auditorium UI for this particular delayed-response scenario. Existing browser replay separately exercises that UI, reconnect, and pending-allocation events.

Four successful runs observed older/newer revisions 1523/1524 through 1526/1527, with end-to-end mutation-start-to-final-check times of 974, 934, 944, and 925 ms respectively. The original nine-second browser assertion was not changed. These observations do not reproduce or explain the historical timeout. The fixture records the outbox row after the mutation response and browser event receipt and store/rendered state, but does not instrument the exact transaction commit instant, each direct polling query, SSE enqueue/write, or separate browser parsing from callback; therefore the complete requested timing path remains unobservable. Earlier optional proxy measurements and their limits remain as documented above. This is not a basis for claiming the timing gap closed.


## Final observability investigation (supersedes earlier status statements)

The opt-in direct-path diagnostics use `NEXT_PUBLIC_CINEVIEW_TEST_TRACE=1 npm run build` followed by `CINEVIEW_REPLAY_STAGE_TRACE=1 npm run test:browser-replay` with the usual test PostgreSQL and Chromium environment. The first flag compiles in a guarded, exception-isolated callback immediately after a snapshot's seats are applied; a normal build leaves it disabled (the guarded branch remains in the bundle). The second flag loads `test/integration/direct-poll-trace.cjs` only in the two test Next processes. It wraps HTTP, PostgreSQL and Web Streams APIs and records no request bodies, credentials, seat identities or payment details. A run UUID plus showtime/revision and independently verified outbox UUID correlate records. Observer instance 1 directly polls PostgreSQL; the durable consumer is disabled, and no checkpoint is used. The prior durable-consumer tests are independent. `CINEVIEW_REPLAY_PROXY_TRACE=1` adds the existing optional proxy and changes the transport; the table below is **without** that proxy.

The measured boundaries are: HTTP POST dispatch to Node; outbox INSERT completion (not commit); COMMIT query acknowledgement on the same PostgreSQL connection; start of the metadata query within the polling cycle (not the exact timer wake); completion of the outbox replay query with the matching revision visible; enqueue entry and completion; Node response `write` return and write callback; Chromium DevTools `Network.eventSourceMessageReceived` timestamp; first test EventSource listener entry and its JSON parse; guarded client snapshot/seat application; and a MutationObserver seeing the seat button's `disabled` attribute. CDP monotonic timestamps are calibrated against the local wall clock using `Performance.getMetrics` and record half the calibration round trip as uncertainty. The CDP event has already been parsed enough to identify an SSE event; it is not an independently measured raw packet arrival. `Network.dataReceived` is additionally captured but cannot reliably be correlated to a specific frame without its bytes; its nearest candidate is not treated as proof of packet timing. Node's write callback is not a TCP acknowledgement. Enqueue can invoke response writing synchronously before enqueue returns. Outbox identity is confirmed through a separate post-response query; COMMIT acknowledgement is not an independently measured storage-flush instant. All clocks are local; millisecond resolution and calibration uncertainty make near-zero negative values noise, not time reversal. Logs match the relevant instance and revision, but do not attach an explicit per-connection token to the internal poll/enqueue.

### Ten sequential direct runs, after adding write callbacks

All ten completed the complete browser replay, including the unchanged nine-second assertion. Values are milliseconds. `response→query` means mutation response to the poll query that observed the matching revision; `query→write` is the matching query completion to Node response write; `write→CDP` is response write to the browser's CDP SSE-event timestamp; `callback→apply` is the test EventSource callback to matching snapshot application; `apply→DOM` is application to the observed disabled DOM attribute; `response→DOM` is total. `pre` means a separate authoritative refresh applied the revision before the measured SSE callback; it must not be interpreted as negative delivery latency.

| Run (revision) | response→query | query→write | write→CDP | callback→apply | apply→DOM | response→DOM |
|---|---:|---:|---:|---:|---:|---:|
| 1 (1960) | 726 | 18 | 3874 | 35 | 6 | 4659 |
| 2 (1973) | 286 | 19 | -1 | 27 | 3 | 336 |
| 3 (1986) | 786 | 9 | 0 | 124 | 4 | 923 |
| 4 (1999) | 95 | 53 | -1 | 35 | 2 | 186 |
| 5 (2012) | 271 | 21 | 1 | 1519 | 2 | 1813 |
| 6 (2025) | 709 | 9 | 1 | 202 | 5 | 926 |
| 7 (2038) | 642 | 9 | 1 | 213 | 4 | 869 |
| 8 (2051) | 319 | 9 | 0 | 774 | 6 | 1108 |
| 9 (2064) | 677 | 13 | 2 | 292 | 12 | 995 |
| 10 (2077) | 666 | 9 | 0 | pre | 3 | 79 |

Median / nearest-rank p95 (ms): response→query **654 / 786**; query→write **11 / 53**; write→CDP **0.5 / 3,874**; callback→apply **202 / 1,519** among nine runs where application followed the callback; apply→DOM **4 / 12**; response→DOM **924.5 / 4,659**. With only ten samples p95 is the sample maximum, not a reliable population percentile. A pre-callback application is excluded only from callback→apply, not the other summaries. The preceding ten proxy runs passed; a preceding direct batch passed 2/3, and a separate CDP-enabled direct batch passed 7/10. A further five direct runs with timer/fetch diagnostics passed 5/5. One initial diagnostic run failed due to the test's attempted webpack cache inspection; that approach was replaced by the explicitly opt-in build hook and was not an application failure.

### Reproduced timeouts and investigation

The pre-CDP direct batch's third run reproduced the original *symptom*: the nine-second UI assertion failed, the committed outbox was present, and the observer server logged its replay batch approximately 9.7 seconds before the browser callback. The ten-run CDP batch had three additional failures. In two (revisions 1814 and 1815), browser CDP and callback observed the event within approximately 1 ms of the observer's Node write, but the logged observer snapshot remained at the previous revision and the UI assertion timed out. In the third (1816), the matching observer write was at 1798022276145 and CDP reported the event at 1798022284794, about 8,649 ms later; the assertion failed before reconciliation. Later instrumentation reports browser fetch/timer/visibility boundaries on failures. The exact reason for either pattern remains unproven. In a later passing run (1960), the server write callback completed in the same millisecond as the write, while CDP reported the SSE event 3,874 ms later; this rules neither TCP/transport buffering nor Chromium/DevTools scheduling in or out. A prior run (1908) had a 7,204 ms write-to-CDP interval. These repeatable *intervals* are not a demonstrated actionable production defect. No production SSE behavior was changed and no timeout was extended. The historical uninstrumented failure cannot be attributed to these later cases.

The final sequential regression is reported separately. Docker was unavailable; watchdog shutdown has not been shown graceful. Given the observed assertion failures, Phase 2 remains **PARTIAL**, not a claim that the nine-second reliability criterion is satisfied. No real-provider execution or payment-durability claim follows from these tests.


### Final regression after the diagnostic changes

The first attempt stopped at logic tests: three isolated compiler test files lacked Node ambient types for the diagnostic flag. A module-local declaration corrected that compile-only issue; the isolated logic suite then passed, and a fresh trace-enabled build and browser replay passed. The subsequent complete sequential default-build regression passed all 32 `test:*` scripts, typecheck, lint, production build, Playwright **6/6**, Drizzle check and diff check. Vitest was **146/146** across 29 files; payment operations were **17/17 grouped scenarios**, pending allocation **15/15 grouped scenarios**, and both deterministic lock orders passed. The default direct browser replay, two-cycle overflow and stale-snapshot fixture all passed. These successes do not erase the four instrumented nine-second failures documented above. Logs are `/tmp/cv-finalobs2-*.log`; normal builds leave the diagnostic hook disabled.


## Focused browser reconciliation investigation

With the test-only `NEXT_PUBLIC_CINEVIEW_TEST_TRACE=1` build and `CINEVIEW_REPLAY_STAGE_TRACE=1`, the actual hook, serialized snapshot lane and booking store emit bounded, exception-isolated client trace events. They include the showtime, revision, synthetic run UUID, per-read ID, generation number, status and inventory **counts**, never customer, seat, booking or payment data. Events record effect lifecycle, cursor/comparison decision, refresh request and timer, lane queue/dispatch, HTTP result/body, epoch/supersession guards, store prior/rejection/application, and the separately observed DOM. They do not change the GET serialization or SSE transport. `docs/diagnostics/reconciliation-runs.jsonl` preserves the full sanitized per-run client traces and the full sanitized failure diagnostic, including server/CDP and browser-runtime boundaries. Raw CDP event timestamps are not packet-arrival times; Node write callbacks are not receipt acknowledgements.

### Reproduction

In the first of 23 direct runs, revision 2167 reached the browser promptly. The client compared it against 2166 and scheduled a refresh timer for 529.7 ms. That timer actually fired **8,510 ms after scheduling**, then the serialized read dispatched, returned HTTP 200 with revision 2167, and the store applied it. The unchanged nine-second Playwright assertion failed; a later diagnostic DOM read saw the seat disabled. The DOM observation after the failed assertion does not establish exactly when the assertion's deadline occurred relative to the subsequent application. The earliest observed delayed transition was the browser timer callback, not a rejected revision or an undispatched queue after the timer fired. The instrumentation does not identify why the callback was delayed. This reproduction had not enabled the later Long Tasks observer; 13 subsequent runs with that observer passed, so they do not explain the failed timer. It is not evidence that the older uninstrumented timeout had the same cause.

The other 22/23 full direct runs passed. The inventory event in three passed runs arrived after an independent refresh had already applied that revision; the inventory comparison correctly did not require a new refresh, though a separate SSE update can schedule one. The table's HTTP result is the read that returned the target revision, not necessarily a read caused by the event. `disabled*` was measured after the failed assertion, not at its deadline.

| Run | Revision | 9s assertion | Inventory decision | Target read dispatched | HTTP / revision | Applied | DOM |
|---|---:|---|---|---|---|---|---|
| recon-run-1 | 2167 | failed | refresh requested | yes | 200 / 2167 (post-event) | yes | disabled* |
| recon-run-2 | 2168 | passed | refresh requested | yes | 200 / 2168 (post-event) | yes | disabled |
| recon-run-3 | 2181 | passed | already applied | yes | 200 / 2181 (pre-event) | yes | disabled |
| recon-run-4 | 2194 | passed | refresh requested | yes | 200 / 2194 (post-event) | yes | disabled |
| recon-run-5 | 2207 | passed | refresh requested | yes | 200 / 2207 (post-event) | yes | disabled |
| recon-run-6 | 2220 | passed | already applied | yes | 200 / 2220 (pre-event) | yes | disabled |
| recon-run-7 | 2233 | passed | refresh requested | yes | 200 / 2233 (post-event) | yes | disabled |
| recon-run-8 | 2246 | passed | refresh requested | yes | 200 / 2246 (post-event) | yes | disabled |
| recon-run-9 | 2259 | passed | refresh requested | yes | 200 / 2259 (post-event) | yes | disabled |
| recon-run-10 | 2272 | passed | refresh requested | yes | 200 / 2272 (post-event) | yes | disabled |
| longtask-1 | 2285 | passed | refresh requested | yes | 200 / 2285 (post-event) | yes | disabled |
| longtask-2 | 2298 | passed | refresh requested | yes | 200 / 2298 (post-event) | yes | disabled |
| longtask-3 | 2311 | passed | refresh requested | yes | 200 / 2311 (post-event) | yes | disabled |
| longtask-4 | 2324 | passed | refresh requested | yes | 200 / 2324 (post-event) | yes | disabled |
| longtask-5 | 2337 | passed | already applied | yes | 200 / 2337 (pre-event) | yes | disabled |
| longtask-6 | 2350 | passed | refresh requested | yes | 200 / 2350 (post-event) | yes | disabled |
| longtask-7 | 2363 | passed | refresh requested | yes | 200 / 2363 (post-event) | yes | disabled |
| longtask-8 | 2376 | passed | refresh requested | yes | 200 / 2376 (post-event) | yes | disabled |
| longtask-9 | 2389 | passed | refresh requested | yes | 200 / 2389 (post-event) | yes | disabled |
| longtask-10 | 2402 | passed | refresh requested | yes | 200 / 2402 (post-event) | yes | disabled |
| longtask-11 | 2415 | passed | refresh requested | yes | 200 / 2415 (post-event) | yes | disabled |
| longtask-12 | 2428 | passed | refresh requested | yes | 200 / 2428 (post-event) | yes | disabled |
| longtask-13 | 2441 | passed | refresh requested | yes | 200 / 2441 (post-event) | yes | disabled |

The targeted `seatSyncReconciliation` suite uses the actual hook, store and serialized lane with **mocked EventSource/fetch**, not a real network. Eight tests pass: delayed response; deliberately held timer (test-only scheduler injection, not an assertion about actual browser scheduling); HTTP error retry; aborted-request retry; duplicate cursor; newer revision while an older refresh is in flight; auth-generation switch during a pending read; and simulated pending-allocation create/release invalidations. Actual account switching and peer pending allocation still have separate real-browser/database tests. No cause for the browser scheduler delay has been demonstrated and no speculative production correction has been made. The older transport interval and original historical failure remain separate unexplained observations.

A further full-lifecycle trace-enabled run passed: revision **2510** received its inventory callback, requested and dispatched a refresh, returned **HTTP 200 / revision 2510**, applied that revision and rendered the seat disabled. It also recorded the actual peer pending-allocation creation **2521** and release **2522**, including each inventory callback, snapshot response and store application. The appended `full-lifecycle` JSONL record contains those events. Thus this investigation's recorded direct batches total **23 passes and one timeout across 24 runs**; the first trace is from before Long Tasks observation was enabled.

### Regression for the focused investigation

The eight focused mocked-client tests passed; the full Vitest suite passed **154/154 across 30 files**. Typecheck, lint, logic and build passed, as did payment operations (17 grouped scenarios), pending allocation (15 grouped scenarios), both conversion/release lock orders, PostgreSQL booking/release/expiry, outbox, ordinary multi-instance, and the durable consumer unit/integration suite. The **durable multi-instance checkpoint** test failed on two sequential full-regression attempts: the observer checkpoint did not reach the committed revision within that test's existing polling limit. A separate debug rerun between them passed, with checkpoint 9 catching up through revision 2469. The dedicated database subsequently contained 2,533 `curved-dolby` outbox rows; the consumer delivers at most one next revision per showtime per poll. This is relevant context, not proof of the precise cause of either failure, which lacked captured checkpoint progress. No timeout, event history, or assertion was changed.

After each stop, the remaining sequential suites passed: snapshots/replay, direct SSE, browser replay and two-cycle overflow, cross-instance stale-snapshot, entrypoints, Playwright **6/6** including account switching, Drizzle and diff checks. The final complete attempt therefore was **not fully green** despite those later passes. Default browser replay passed; it cannot erase the trace-enabled timeout or establish its root cause. Docker remains unvalidated and watchdog shutdown remains unverified as graceful. Phase 2 is **PARTIAL**: deterministic reconciliation fault cases and many real direct-delivery runs passed, but browser timer scheduling and the repeated durable checkpoint deadline failures remain unresolved, and no real-provider safety or historical-failure explanation is claimed.
