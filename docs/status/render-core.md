# Status — render-core (renderer, post, track mesh + road shader, sky / default venue, cameras, quality)

STATE: COMPLETE for P0–P2 of the task. `node --test tests/render/` → 22 pass, 0 fail (3.1 s); whole `tests/` 108 pass (29 s).
Every picture claim below comes from screenshots that were taken with `tools/shot.py --wait-ready` and looked at.

## Files (all new)
- `src/render/renderer.js` — `createRenderer(canvas, opts)`; `quality.js` (tiers, 9-step ladder, governor; pure); `post.js` (targets, bloom chain, final pass); `track.js` (meshes, data texture, start lights); `sky.js` (sky dome, default ground, `DEFAULT_STYLE`, `defaultVenue`, **the venue interface in its header**); `cameras.js` (chase / far / overhead rig); `debug.js` (`parseFlags`, placeholder car factory + **the car-factory interface in its header**, `createFakeRace`, `installDebug`).
- `src/render/shaders/` — `common.js` (fog, pools, hash, AA band, `patchLitMaterial`, `injectPools`), `road.js` (M_ROAD), `materials.js` (M_NEON, signs, M_SKY, M_GROUND, ground strip), `post.js` (prefilter, down, up, final).
- `src/render/geom/` — `ribbon.js` (frames, mesh builder), `trackGeom.js` (dims, profiles, decimation, road / body / neon / ground strip, data texture), `trackFurniture.js` (supports, girder lights, posts, gates, boards, gantry). **`trackFurniture.js` is an extra file** (split for the 900-line rule). All pure, no Three import.
- `tools/preview/track.html`, `tests/render/{quality,trackGeom,cameras}.test.mjs`.

## API as built
`createRenderer(canvas, { quality='auto', cars='auto'|'placeholder'|fn, venues, forceLDR, dprMax, startStep })` → throws `Voltline needs WebGL 2 …` without WebGL2.
- `await loadRace({ track, venueId, cars:[{ id, carId, paint, finish, livery, glow, spark, isGhost, vTop?, number? }], seed, views })` (≤ 8 cars; views ≤ 2, `{ carId, rect (CSS px), rotate180, camera, tilt?, shake? }`).
- `frame({ prev, cur, alpha, events, realDt, views })` — snapshots / events exactly as `docs/status/sim.md`; `phi` in degrees. `resize()`, `setQuality('auto'|'low'|'med'|'high')`, `dispose()`.
- `info`: `fps, frameMs, calls, triangles, sceneCalls, sceneTriangles, reflCalls, postPasses, tier, step, scale, quality, dpr, width, height, sceneWidth/Height, hdr, msaa, gpu, software, contextLost, contextRestores, programs, geometries, textures, trackTriangles, trackSections, carsModel, venue, frames`.
- Extras: `registerVenue(id, { style, build(ctx) })`, `addSystem({ load(ctx), frame(fctx), unload, setTier, dispose, group })` (fx hook: `fctx.views[i]` = `{ camera, rig, car, rect, boostFx, speedFx, tint, tintAmt, flash, flashAmt, tiltGain, dim }` and may be overwritten; `ctx.shared.uPool*.value[5]` is the dynamic pool), `setCamera(name, view)`, `setDim`, `setHud`, `setBrakeMarker({ s, d })`, `tune { bloom, exposure }`, `gl`, `scene`, `shared`, `THREE`.
- **Not built: `showroom` / `showroomFrame`** (showroom.js is a later task).

## What is drawn
Track in 7 draw calls: road (all paint in the shader: braided rails + slot, dividers, dashed zone dividers with amber last-18 m and entry chevrons, kerbs, chequered line, grid brackets with slot pips, scrolling charge chevrons, slick with thin-film sheen and dashed outline, per-car shadow / underglow / lit rail / headlight / brake pools, halo ring, armed-lane chevrons, brake marker, env cube + analytic barrier-neon + mirrored-proxy reflections), body (barriers, deck sides or plinth, underside, supports with X-braces, posts, gantry frame), neon (barrier bands, red severity ≥ 4 warning, post caps, girder lights, gantry accents), ground shadow + neon glow strip, sign boards (instanced, glyphs in the shader), 24 start lamps (red 1-2-3 → green → idle, pool slot 4, mirrored into the reflection buffer), name board (canvas). Sky dome with stars; default venue = gridded floor, light masts, 4 pools.
Post: RGBA16F MSAA scene → thresholded prefilter → dual-filter bloom (5 / 4 / 3 levels) → final (tilt-shift 8 / 5 / 0 taps, boost radial blur + fringe, speed lines, tint, flash, ACES, grade, vignette, dim, sRGB, dither). LDR fallback (`forceLDR` / no float targets): RGBA8, clamp, T 0.72 / K 0.20, no ACES, low tier only. Context loss: frames skipped, on restore the env cube is re-rendered and cameras snap.

## Measured (headless Chromium, SwiftShader, 390×844 and 844×390, DPR 1; never run on a real GPU)
- Draw calls per frame (T11, far camera, six cars from cars.js): **high 32** (16 scene + 6 reflection buffer + 10 post), **med 30** (16 + 6 + 8), **low 22** (16 + 0 + 6); split-screen 39 (29 scene, reflections off). Cars behind the camera are culled, so the scene count moves by a few.
- Triangles per frame 21.0k (T1) … 35.6k (T10), 34.8k on T11 (33.0k on low: no reflection pass); track alone 7.4k (T1), 13.3k (T3R), 20.6k (T11); cross-sections 163–535 (cap 1,200); 22 programs, 31 textures.
- Build: all 11 layouts < 100 ms each in Node cold. Governor in the browser from step 0: 0 → 2 → 4 → 6 → 8 in 21 frames (0.7–0.9 s frames), ending low @ 0.7 (273×591).
- `track.html?sim=14` (real `createRace`, T2 and T8): 2,040 ticks, 173 rendered frames, 3 deslots / 2 re-slots through the cars.js tumble, no console errors. `lose=1`: context lost and restored once, the next frames render normally (looked at, not pixel-compared). `dispose()` leaves 0 textures, 0 geometries.

## How to run
`python3 tools/shot.py --url "http://127.0.0.1:8777/tools/preview/track.html?track=T3&s=415&cars=6" --out /tmp/a.png --wait-ready [--size 844x390]`
Flags (full list in the page header): `track=<id|slot> reverse= mirror= cam=chase|far|overhead s= cars= q= t= lane= view=split carmodel=placeholder ldr=1 lose=1 gov=<n> sim=<s> run=<s> boost=1 rho= stab= arm=±1 hud=0 tilt=0 free=x,y,z,tx,ty,tz[,fov]`.

## The look, honestly
Screenshots looked at — portrait 390×844: T1 (grid with red lights, straight, bowl), T2 (halo + armed lane, low, LDR, after context loss, real sim), T3 (under and on the bridge), T5 (split), T6, T8, T10 (helix), T11 (boost); landscape 844×390: T1, T3, T3R, T5 (split after a 2 s run), T6, T8 (real sim, med), T11, plus four aerials; chase, far and overhead.
Good: the chase view reads at once — three saturated rails, magenta / cyan barrier neon with coloured sheen on the road and glow on the floor, dark glossy deck, banked bowls, the helix and the bridge give real depth, bloom glows without washing out, tilt-shift softens the near and far field.
Weak: (1) the default venue is only a grid floor, masts and stars — aerial and overhead views are mostly dark, plinth walls and barriers are black silhouettes; (2) headlight pools read as pale haze, and under a braking car the brake pool plus the quarter-res proxy reflection make a blotchy red-orange smear; (3) no MSAA on low: thin neon lines stair-step and distant rails are only a pixel wide; (4) the slick patch is carried by its dashed outline, its body is subtle; (5) charge-strip chevrons are large and loud; (6) the env-cube reflection is practically invisible in this dark venue (it does sample: checked at ×12 gain).

## Deviations from 04 (the first four are also in docs/DECISIONS.md)
1. `groundY = min(z − WB·|tanBank|) − 0.40`; flat track on a solid plinth, open deck + supports only where the track climbs (banked inside edges were under the floor on 9 of 11 layouts).
2. Gantry 10.4 m with light trees on the posts; marker posts and zone gates on the barrier cap.
3. Overhead lead `4 + 0.10·v` (≤ 10 m); dither after the sRGB encode; hemi / key divided by π like stock materials.
4. Furniture merged into the body / neon meshes: 7 track draw calls instead of 15. Decimation at 2.5° heading (smoother rails).
5. Gains retuned by eye: bloom composite 0.15·strength (04: 0.25), rails 1.0 / 2.2 (1.3 / 2.6), lit rail 1.5 over −7…+14 m (3.2 over −8…+20), headlights 0.21 two-lobed (0.42), underglow 0.45, 30 % tighter (0.55; review r1), brake pool 0.28 over half the size + two tail-light streaks (0.9; review r1), charge 0.6 over 1.8 m (2.2; review r1); barrier-neon and proxy reflections keep a Fresnel floor (0.3 / 0.14) or a 7 m-high camera would never see them; speed lines only on boost.
6. Added: neon glow on the floor inside the shadow strip, a faint rail spill, the governor's stall rule (5 frames > 250 ms in a row = slow device, drop two steps). DPR caps 2 / 1.5 / 1.25 and MSAA 4 / 2 / 0 are mine (04 §12 does not exist).

## Shims
- Placeholder cars (`debug.js`) when `./cars.js` fails to import or a car fails to build. `// SHIM(cars)` in spirit; with cars.js present it is unused (`info.carsModel === 'cars.js'`).

## Known gaps
- Showroom; deslot, intro and trackside cameras; all of 04 §8 (particles, skids, flipper blade, lane trace, beam) — the core only starts / ends the cars.js tumble, adds trauma and a flash.
- Nothing is drawn for `tunnel` (T9) or `pinch` hazards. Support styles are plain prisms (no splay, no paint tins). Venue sky "extras" are limited to one horizon glow.
- Split-screen switches reflections off and halves FOV kicks but does not cap the tier at medium.
- `?shot=1` / `window.__vl.start` belong to the app; this module supplies `parseFlags` and `installDebug` only.

## Three things most likely to be wrong
1. **Cost on a real phone.** The road shader (8-car loop, ~10 noise lookups, cube + 4 reflection taps) and 4× MSAA on RGBA16F have only run on SwiftShader. If it is too heavy, lower `TIERS` in quality.js first (roadCars, msaa, dprCap); governor thresholds assume the app caps at 60 fps.
2. **Balance under real venue styles.** Every gain was tuned against the default venue at DPR 1; a venue with bright props, `bloom.strength` 0.85 and strong pools may need `renderer.tune.bloom` or the constants of deviation 5 revisited.
3. **The plinth / ground decision.** Venue code that assumes the floor is 0.4 m under the road (prop heights, landmark placement, cameras near banked corners) will be wrong by up to 3.4 m; use `ctx.groundY`.

## Review r1 (2026-12-13) — see docs/status/review-render.md for the full list
`frame({ …, idle })`; `info.fps` / the governor use the renderer's own measured interval (quality.js `governorInterval`);
`setFlashScale(k)`; the showroom renders at scale 1 with 4× MSAA whatever the race tier; boost / speed lines scale by
camera (`rig.focus.fx`: chase 1, far 0.5, overhead 0) and the vanishing point stays in the view; cars are not lerped across
a `warp` bump (interp.js); near-camera cars become holograms; road ribbon has one vertex column per lane line
(`roadColumns`); per-view road uniforms moved to roadUniforms.js (no per-frame closure any more).

## Review r2 (2026-12-13) — see docs/status/review-render.md
Near-camera fade per view on the final cameras (`createViewFades` in cameras.js; screen-box cover, faint LOD0 hologram);
deslot camera follows the car with sight-tested lift / side and FOV from distance; trackside site / sight-line code moved to
the new `src/render/camSight.js` (re-exported by cameras.js) with clutter, under-deck and wheel-line tests, twin sites and a
last-resort crane; governor learns a 30 Hz display cap (`lockedBeat`, `governor.capMs`); boost blur 6 taps, faded at the bottom.
