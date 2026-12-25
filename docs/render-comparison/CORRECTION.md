# Auditorium photorealism correction — partial

**Acceptance: rejected / not photorealistic.** The inspected result has more legible seating but still resembles a modeled scene, not a professional architectural photograph. Hardware visual quality, texture appearance and GPU performance remain unverified.

## Diagnosis

- In the earlier comparison, near-black burgundy albedos (`#6b1420` / `#521019`), dark tread colours and very low environment reflections made chair and floor detail fall into black. Ambient/fill alone did not bring out the rows. The environment intensity and per-material environment intensity were both 0.08, substantially limiting specular contribution.
- The screen placeholder is saturated and animated; its changing image and fluctuating point light attract the eye. ACES Filmic at exposure 1.05 and the existing sRGB output path are already in use; no second tone mapper was found. Screen/video materials explicitly opt out of tone mapping. A blanket exposure or global light increase would affect the screen/walls and was not used.
- Fabric roughness was already relatively high, but the nominal velvet finish was 0.38 and charcoal leather 0.45, risking a hard/plastic sheen. The procedural normal map was assigned at 0.22 scale. The 128px tile's high-frequency waves could alias or disappear under mipmaps; the loft UV seam wraps from 11/12 to 0 without duplicated seam vertices, potentially smearing one strip. The software fallback disables maps altogether, so neither the previous screenshot nor this one proves their texture quality. No claim that seams or repetition have been visually cleared is possible without hardware inspection.
- Screenshot shadow darkness is principally low albedo/illumination, not excessive shadow-map occlusion: the SwiftShader fallback disables dynamic shadows. The unchanged establishing camera makes each chair only a few pixels across, so it cannot demonstrate fine fabric detail.

## Corrections

- Raised upholstery albedo while keeping its burgundy/charcoal family, made leather/velvet rougher (0.62 / 0.78), reduced normal strength (0.22 → 0.12), and added deterministic neutral per-chair variation of ±3% for cushion, bolsters and backrest. Acoustic recommendation colours and availability/selection overlays are still applied via their existing separate logic.
- Changed scene environment intensity to 0.20 and chair material environment strength to 0.4, replacing an effectively negligible reflection contribution with restrained broad PMREM highlights. No additional light sources or exposure changes were added in this pass.
- Modestly lifted carpet tread and acoustic-panel albedos. Preserved previous procedural material maps, increased their resolution to 256px and made fabric waves less prone to undersampling. The maps remain disabled in the existing mobile/software fallback and need real-GPU evaluation.
- No auditorium, screen, chair, floor, camera, seat-data or recommendation geometry/placement was changed. No dependency was added. Dynamic shadows/PCF fallback are unchanged from the previous pass. No SSAO or planar reflection was introduced: their cost and visual benefit could not be demonstrated here; carpets and upholstery should not become mirrors.

## Before / after

- [Before](correction-before.png) and [after](correction-after.png): same flagship `/auditoriums` scene, default establishing camera, 800×600 viewport, DPR 1, production build, Chromium 158 with ANGLE SwiftShader, and four-second post-canvas wait. The screenshots were inspected: rows are more distinguishable and walls/riser separation is slightly clearer, but the scene remains dark and game-like.
- The animated fallback screen and screen-light intensity were **not frozen**, so frame timing, screen colours and lighting are not strictly identical; these are an approximate rather than perfectly controlled A/B. Pixel means from the fixed seat-region crop (x=300–499, y=355–509, 8-bit sRGB) changed from RGB 13.9/5.0/5.6 to 29.9/10.7/13.3; the crop includes carpet and does not prove correct material reflectance. Screen crop changed too because it is animated. The matched-angle captures do not resolve or verify individual weave detail.

## Browser, performance and validation

- No `/dev/dri` hardware device was present. WebGL reported `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)`, WebGL 2.0 in headless Chromium 158. This is CPU software rendering, not a representative hardware GPU. Hardware scene load, idle/camera frame rate, memory, visual normal maps, shadow filtering and Chrome/Edge differences are **unverified**; no GPU performance estimate is made.
- Sequential `npm run typecheck`, `lint`, `test:logic`, `test:engine` (155/155), `build`, and Playwright website suite (7/7) passed. The suite logged 401/404 and a blocked external sample-video request in existing viewer diagnostics. `git diff --check` passed.
- Additional software-Chromium interaction smoke: hovering and clicking a 3D seat selected C-5, first-person and aerial controls set their pressed states, a pointer drag was issued in seat view, and the Best Overall finder control was exercised; no page errors were reported. Existing browser tests cover 2D selection and view switching. This is not exhaustive verification of every seat state, actual visual camera motion, recommendation quality, or native Chrome/Edge.
- Hardware review must check real close-up upholstery, seams, repetition, shadow contacts and falloff, material differentiation and responsive frame rates. The 2D-only fallback remains available. Performance and the photorealistic acceptance criteria are not met by the evidence in this environment.
