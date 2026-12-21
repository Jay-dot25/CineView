# Phase 7A performance measurements

Command: `npm run bench`; Node v22.22.3, Linux x64 sandbox. One cold, sequential wall-clock run per revision; these are not statistically rigorous comparisons. The synthetic workload has 25 × 40 straight-row seats (1,000), no occupancy, and no graph; it is a computational stress fixture, not a validated auditorium. The preset optics runs generate seats and evaluate all seats with empty occupancy. Worst-case, four-person multi-row grouping, graph traversal and the default eight-point Studio sweep use curved Dolby (84 seats). Browser scheduling, render work, JIT warmup, parallel load and CPU hardware affect these numbers.

| Workload | Before ms | After ms |
|---|---:|---:|
| Generate + optics, flagship 210 | 52.80 | 53.37 |
| Generate + optics, balcony 112 | 85.66 | 77.87 |
| Generate + optics, synthetic 1,000 | 347.40 | 351.95 |
| Worst-case audience, curved | 191.08 | 170.11 |
| Multi-row group, curved | 120.44 | 124.44 |
| Walkway traversal, curved | 63.83 | 61.15 |
| Studio default sweep, curved | 1890.30 | 1738.65 |

Only the conservative head-sphere Z-envelope broad phase was changed in the optical kernel. It leaves clearance checks unfiltered and is tested against the unpruned kernel over every seat of all presets. The roughly 21 ms crowd and 152 ms sweep differences are single-run observations, not proven speedups; empty-occupancy workloads show no claimed improvement. Studio analysis and optimizer now run in a cancellable Web Worker where supported, with synchronous Node/non-Worker fallback; elapsed sweep time is not reduced by moving work off the UI thread. Stale worker results are discarded. Studio tabs now select only the state they render and `SeatMatrix` is memoized. Existing ViewerShell and HUD already use per-field selectors. The renderer DPR is clamped to 1–1.5 and requests a low-power GPU; 2D-only mode avoids a WebGL context. CameraRig and StudioViewport frame callbacks reuse Three.js scratch objects; browser/runtime/library allocations have not been profiled.

Production `next build` route sizes (Next 14.2.35, same sandbox, before → after initial change): `/` 2.46 kB / 164 kB first-load → 2.87 kB / 165 kB; `/auditoriums` 2.55 kB / 183 kB → 2.55 kB / 184 kB; `/studio` 15.8 kB / 149 kB → 18.9 kB / 152 kB. Shared first-load JS remained 87.5 kB. These are Next's route output, not a network trace; worker chunks and dynamic code are not fully reflected by route first-load sizes.

**Still manual:** use browser DevTools Performance and Memory/GPU tooling on desktop and mobile to measure frame rate, interaction latency, GPU heap, context loss and retained resources. No FPS or GPU-memory figures are claimed here. The benchmark is single-sample and should be repeated on representative production hardware before performance conclusions.

Final verification run (`npm run bench`, ms in the same order): **53.23, 92.92, 345.54, 165.54, 114.36, 73.46, 1769.31**. Final `next build`: `/` 2.87 kB / 165 kB first-load; `/auditoriums` 2.55 kB / 184 kB; `/studio` 19 kB / 152 kB; shared 87.5 kB. Variability reinforces that single samples do not establish a regression or speedup.

Phase 7B final gate single-run timings, in table order: 44.03, 112.91, 346.38, 166.90, 119.73, 85.16, 1824.09 ms. Hardware/browser/GPU caveats above still apply.
