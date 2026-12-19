# Status — review fixer, render area (r1: R1-RENDER-01 … 14; r2: R2-RENDER-01 … 07)

STATE: r2 COMPLETE 2026-12-13. All 7 r2 findings reproduced first, then fixed. `node --test tests/` → 453 pass, 0 fail
(242 s); `tests/render/` 108 pass; new `tests/render/review-r2.test.mjs` 11 pass. `node tools/smoke.mjs --all` → SMOKE OK, exit 0
(career run, offline second load: precache 208 / 208, `?shot=1` byte-identical twice). `node tools/build-sw-list.mjs`
rewritten for the new shipped file (`--check` up to date). Every picture claim comes from a `tools/shot.py` screenshot that was
looked at (SwiftShader, DPR 1). Scratch tools and frames: /tmp/rr2 (deslot.sh, trackT.sh, trackB.sh, tsweep.mjs, tsdir.mjs).

## r2 — what changed (files, API)
- 01 near-camera fade — `cameras.js`: `CAM_FADE { ON 0.3, OFF 0.15, DEPTH 1, GAIN 0.14 }`, `CAR_BOX`, `carScreenBox(vp, world,
  box, out)`, `nearCameraFade(ownBox, otherBox, wasOn)` (faded only if ≥ 1 m nearer and covering ≥ 30 % of the view car's
  projected box), `carLocalBox(obj)`, `createViewFades(THREE)` → `decide(cars, views, rigs, n)` on the final cameras (after
  the director), `apply(cars, vi)` before each view's reflection / scene pass. Split-screen fades per view. `cars.js`: hologram
  layers — `setCamFade(gain)` / `camFade`, `setHoloFlash(gain)` (ghostEnd pop), ghost via `setGhost` / `setHolo`; a racing
  car's hologram is its LOD0 body (TA / link ghosts stay LOD1). `reslot.js` uses `setHoloFlash`; `roadUniforms.js` reads
  `c.viewFade`; `fx.js` boost trails read `c.camFade` (= faded in every view, last frame's decision).
- 02 deslot camera — `DESLOT_CAM` + `FOLLOW 26, CLEAR 4, LIFTS [0,4,9,15], OFF_TAU, FRAME 16 / FRAME_WIDE 20, FOV_MIN 9, SKIP`:
  the 04 spot is pulled to ≤ 26 m from the car, 8 sight-tested candidates (side of the deck × lift), FOV from distance.
- 03 smoke — `fx/emitters.js` `SMOKE_LIFT 0.6`: puffs / slick dust spawn on the road with a negative `stretch` = lift;
  `fx/shaders.js` keeps the centre ≥ lift × size above the spawn floor and fades alpha toward it (`vFloor`).
- 04 trackside — new `src/render/camSight.js` (split from cameras.js, re-exported by it): `sightClear(…, skipEnd, barrier)`
  (+ samples every 0.5 m over the last 8 m), `siteSpot`, `buildTracksideCameras(track, dims, colliders, clutter)` (twin
  `alt` site across the track for corners whose views are cluttered), `siteSeesCar` (not under the car's deck, mid-body and
  wheel lines clear, no `frameClutter`), `frameClutter` / `CLUTTER { ONE 0.2, ALL 0.35 }`, `tracksideFov`, `placeCrane` /
  `CRANE_TRY` (last resort when no site can film the car). `geom/trackFurniture.js` support entries carry `cols`;
  `fx.js` passes `supports` and `signs` to `createDirector`.
- 05 governor — `quality.js` `lockedBeat(mean)`, `GOVERNOR.BEAT_* / HELPED / CAP_*`, `governor.capMs`, `stats.capMs`.
- 06 post — `shaders/post.js`: 6 radial taps jittered by half a spacing; blur and fringe fade over the bottom 30 % of a view.
- 07 canyon — `venues/canyon.js`: 3 strata quads per ring (continuous heights ±1 m) + a rim band per mesa block;
  `venues/shaders.js` GROUND_CANYON cracks 0.35 (was 0.7), faded by `outD` and pixel footprint.
- Preview: `tools/preview/track.html?view=split&follow=<m>` (car 1 trails the view car; `debug.js` `place(s, lane, follow)`).

## r2 — evidence (measured)
- 01: T7 t=18.7 far: car #5 in the next lane at the bottom stays solid (was an LOD1 neon slab). T2 t=4.5 chase: the pickup
  on the player's tail measured 23 % box cover → solid at ON 0.30; a car truly on the tail measures 46 % (portrait) / 63 %
  (landscape) → faint LOD0 ghost. Split (T1, follow 4.2 m, both orientations): P2 a ghost in P1's view, solid in its own.
  Re-slot hologram on T1 keeps the car's shape. Test: per-view decision, layer restore, next-lane cars solid on 3 layouts.
- 02: T8 t=46: at 49.13 the car was hidden (camera 6.1 m up, 40.6 m away) → now visible at 29.6 m, ~25 % of the width
  (camera moved to the car's side). Test scenario (car 35 m on, 1.5 m past the barrier, 1.6 m low): r1 camera blind on
  T1 / T8 / T6 in both orientations, 4-5 % of the landscape width; now in sight at 24 % / 18 %.
- 03: T8 t=42.7 far low 844×390: the stair-stepped bands behind the player are gone (soft haze). Test: every puff's quad
  stays above its road for its whole life at pitches 0-80°.
- 04: lap simulation at 40 m/s, all 11 layouts × 2 orientations, live shot judged by `siteSeesCar`: blind / cluttered frames
  1102 → 206 of 5780 (crane used only on T3). T9 landscape: the "stair-step" was a row of chevron-board backs (raycast, 11-19 m)
  → infield twin shows the car with the boards as backdrop. T3 portrait under-bridge → crane shot of both cars on the deck.
  T10 sweep cut 8: clean, car centred (needs ≥ 30 fps: at 5 fps the 50 ms dt clamp lags the long lens).
- 05: `/tmp/vlr3/gov_sim.mjs` 30 Hz cap: from med [[0,3],[4,5],[8,7],[12,8]] → [[0,3],[4,5],[8,8],[12,3],[25,2],[38,1],[51,0]];
  from high back to step 0 at 12 s. Slow-device models still reach their 60 fps step.
- 06: T9 boost (t 30.87) portrait: chequer at the bottom crisp, no stipple or red / blue fringe; upper rows a smooth blur.
- 07: T7 chase: mesa walls show 3-4 strata and a lit rim; T8 far: no black crack scribbles on the sand. Canyon still 9 draws.

## Edits outside the area
- `docs/DECISIONS.md`: 4 lines (R2-RENDER-01, 02, 04, 05). `sw-files.js` regenerated by `node tools/build-sw-list.mjs`.
- No `FIX(review-render)` code edits outside src/render, tools/preview, tests/render in r2.

## r1 summary (details in DECISIONS 2026-12-13 and the files' comments)
Boost / speed-line share by camera and vanishing point in view (01); dark-sky lift (02); trackside sight lines, banked
corners from the infield, portrait framing (03, 04); `interp.js` no lerp across `warp` (05); measured-interval governor and
`frame({ idle })` (06); road vertex columns per lane line (07); brake pool / charge strip retune (08); showroom stage at
scale 1 + 4× MSAA (09); event keys on `simTime` (fx); venue tweaks (13, 14). Edits outside: `src/app/ghosts.js` (warp),
`src/app/session.js` (`idle`), marked FIX(review-render).

## Known gaps
- The fade is still a hard switch (hysteresis, no cross-fade). Box cover over-estimates for cars seen from high above.
- `frameClutter` treats boards as vertical cylinders; a deck seen from underneath that is not over the site's road is only
  caught by the sight lines. The crane is placed at a cut only, from 4 stations × 2 sides × 2 heights.
- The governor cannot tell a 30 Hz cap from a GPU that is exactly 2 beats slow without trying the bottom step once
  (≈ 8 s of lower quality at 30 Hz, once per cap).
- Smoke on a steep bank can still touch the road on the high side (the floor is flat at the spawn point; the fade softens it).

## Three things most likely to be wrong
1. Fade thresholds (ON 0.30 / OFF 0.15, gain 0.14) and the hologram's brightness were judged on SwiftShader at DPR 1.
2. Trackside clutter thresholds (20 % / 35 %) and the twin sites change which corner shots appear; judged on a handful of cuts.
3. The governor's cap test on a real phone in Low Power Mode (only simulated here with fixed 33.3 ms intervals).
