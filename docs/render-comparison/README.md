# Auditorium rendering comparison

**Status: partial, not photorealistic or performance-accepted.** The screenshots expose a scene that remains very dark and visually stylized. The low-quality fallback omits the new detail maps and shadows in this software renderer, so it cannot validate their appearance on a GPU. It would be misleading to claim that the photographic target or performance acceptance has been reached.

## Comparison method and limitations

`before.png` and `after-final.png` show the same `/auditoriums` flagship layout, default establishing camera, 800×600 viewport, device pixel ratio 1, headless Chromium 158, ANGLE SwiftShader, same Next production-mode server and PGlite memory data. Both were taken after the canvas appeared and a four-second wait. The fallback screen is animated and is not frozen, so the image content/lighting phase is not strictly identical. Browser screenshot timing and software scheduling also varied; the render conditions are only approximately matched. The comparison was inspected: seating and layout appear unchanged, and a subtle increase in house fill is visible, but upholstery, carpet and contact depth are not visually demonstrated at this scale. The visual target is not met.

## Implementation

- The interactive `SceneCanvas` already used React Three Fiber, instanced chairs, standard PBR materials, a PMREM room environment, antialiasing, ACES Filmic mapping, and 1.05 exposure. No second tone mapping pass was added; Three/R3F's existing sRGB output behavior remains unchanged. Camera, chair positions, room and screen dimensions, seating states, and recommendation calculations were not changed.
- `surfaceMaps.ts` creates small deterministic 128×128 repeatable fabric, carpet and acoustic normal/roughness textures with mipmaps and 2× anisotropy; maps are reused within each scene surface group and disposed on unmount. Chair lofts receive UV coordinates without changing vertex positions or topology. Fabric/velvet upholstery, carpet/floor treads, acoustic panels and ceiling receive maps on the higher-quality path. Box-geometry UVs are reused; seams and visual tiling need hardware inspection. No third-party texture assets were downloaded.
- The existing room lighting was adjusted and a single 512×512 PCF soft directional shadow source with bias/normal bias was added for the regular and spec auditorium paths. Seats already cast shadows and row floors receive them. Hardware shadow softness, frustum coverage, artifacts and contact quality remain unverified. Software/mobile quality detection disables the added light, shadow map and detail maps; existing 2D-only fallback remains available.
- No SSAO/contact-AO pass, planar reflections, roughness-aware planar reflections, demand rendering, extra post-processing, compressed textures or special metal/armrest maps were implemented. Existing PMREM environment reflections remain; they are not planar reflections. Leather and metallic pieces use existing PBR settings. No claim of physically verified or photorealistic materials is made.

## Measurements and tests

One crude `requestAnimationFrame` sample in this shared headless SwiftShader environment: before 18 frames over 6.181 s (~2.9 fps); final 6 frames over 5.810 s (~1.0 fps). The samples were not controlled benchmarks (different settling points and load) and cannot isolate the cause. Both are poor, and the result does **not** establish acceptable performance, desktop GPU performance, or an exact regression. Native Chrome/Edge, mobile GPU, memory and long-session disposal profiling remain required.

- Final sequential `typecheck`, `lint`, `test:logic`, `test:engine` (155/155 in 31 files), `build`, and Playwright website suite (7/7) passed. The existing suite reports 401/404 and a blocked external sample-video request in viewer diagnostics.
- Real browser/SwiftShader check: 3D hover tooltip and clicking a chair selected C-5; 2D hover and selection, switching to 3D, first-person mode, aerial mode and the Best Overall recommendation control were exercised. 3D seat availability/overlays and full navigation across browsers remain incompletely validated. A focused test verifies generated loft UV count/finite values and topology.
- Chrome/Edge hardware paths, mobile graphics, normal/roughness maps, shadow quality, reflection quality and installed browser-extension rendering were not verified in this environment.

## Subsequent correction

The follow-up correction increased material-map resolution and adjusted upholstery, environment reflections, and surface albedos. The measurements and implementation values above describe the earlier pass. See [CORRECTION.md](CORRECTION.md) for the newer before/after images, actual validation, and unresolved visual/performance limitations.
