# cars — handoff note (car models, wheels, liveries, cosmetics params, hologram, tumble)

STATE: COMPLETE. `node --test tests/render/` → 48 pass, 0 fail (26 of them mine: `carGeom.test.mjs` 13, `cars.test.mjs` 13); whole `tests/` 134 pass (17 s).
Every statement about the look comes from screenshots taken with `tools/shot.py --wait-ready` and looked at. Run 1 was cut off after writing most files; run 2 verified, fixed and finished them.

## Files
- `src/render/geom/carGeom.js` — pure loft + parts builder (`buildCarGeometry(def, { lod })`, `carProfile`, `lightPositions`, `subdivideRows`, `sectionAt`, `partVolume`, `atlasPixel`, `swatchPixel`, `ATLAS`, `SWATCHES`).
- `src/render/geom/carDefs.js` — **extra file**: the ten definitions (`CAR_DEFS`, `CAR_DEF_IDS`, `getCarDef`). `src/render/geom/wheelGeom.js` — unit wheel (`buildWheelGeometry({ segments })`).
- `src/render/cosmetics.js` — params of every id of 02 §7 (`PAINTS` 40, `FINISHES` 6, `LIVERIES` 13 + 2 per car, `RAILS` 15, `SPARKS` 12, `TRAILS` 8, `COSMETIC_PARAMS`, `cosmeticParams(id)`, `DEFAULT_LOOKS`, `defaultLook`, `resolvePaint/Finish/Livery/Glow/Spark/Trail`, `evalGlow(params, t, out)`, `SEASON_PAINT_IDS`, `hexToRgb`, `rgbToHex`, `mixHex`). Pure, Node-importable: the meta cosmetics catalog can merge it.
- `src/render/cars.js` — `createCarFactory(THREE, opts)`; **extra files** split out for the 900-line rule: `carAtlas.js` (canvas painters: albedo 512², ORM 256², light mask 256², wheel atlas), `carShaders.js` (GLSL patches, M_HOLO), `carTumble.js` (pure rigid body of 04 §8.6).
- `tools/preview/car.html`, `tests/render/carGeom.test.mjs`, `tests/render/cars.test.mjs`.

## Interface as built (renderer.js already integrates against it; `info.carsModel === 'cars.js'`)
`createCarFactory(THREE, { maxWheels = 32, anisotropy = 4, wheelSegments = 16 })` →
- `build({ carId, paint, paint2, finish, livery, glow, number, isGhost, ghostColor, lod })` → car. Each cosmetic is an id (`paint.copper` or `copper`), a `#RRGGBB` (paint, glow) or a raw params object; omitted = the car's default look; unknown ids fall back, nothing throws. `isGhost` = LOD1 + M_HOLO, no wheels, no textures (`ghostColor` default `#F3F6FF`; pass `#FF3DAE` for rival ghosts).
- `wheels` — the one `InstancedMesh` (M_WHEEL) for every car: add it to the scene once, identity transform. `setRimColor(c)` (venue rim light, shared uniform). `triangles(carId)` → `{ lod0, lod1, wheel }`. `dispose()`.
- `setShaderHook(fn, key)` — `fn(shader, kind, material)` runs at the end of my `onBeforeCompile`, `kind` = `'car' | 'wheel' | 'holo'`. Guaranteed in every fragment shader: the line `//<vl_pars>` (global scope) and `//<vl_output>` (`outgoingLight` in scope, before `<opaque_fragment>` / before the fog of M_HOLO); in car and wheel also `//<vl_irradiance>` right after `<lights_fragment_begin>`; `varying vec3 vVlWorld` (world position) in all three. Fog: stock `FogExp2` chunk in car / wheel, `× (1 − f)` in M_HOLO. Changing the hook recompiles live materials (`key` goes into the program cache key).

car: `root` (add to scene; `rotation.order 'YZX'`), `body`, `mesh`, `holo`, `material`, `holoMaterial`, `carId`, `def`, `isGhost`, `triangles`, `tumbling`,
`light { color (THREE.Color, linear rail colour this frame), strip, head, tail, boost }` and `spec { length 4, width 1.8, guideX 1.4, wheelbase, head[[x,y,z]], tail[[x,y,z]] }` (the underglow / headlight-pool hooks for the road shader), and:
- `setPose({ x, y, z, heading, pitch, roll, slide, bodyRoll, bodyPitch, lift, travel | spin, speed, brake, boost, edge, over, time, railTint })` — `x,y,z` = Three position of the **guide point**; `heading` rad about +Y (0 = +X, forward = (cos, 0, −sin)); `pitch` + = nose up; `roll` = −atan(tanBank); `slide` = phi in **radians** about the guide (+ = nose left); `travel` metres rolled (wheel angle = travel / r) or `spin` rad; `speed` > 28 m/s switches to the blurred wheel art; `brake` = brakeLvl → `uTail = 0.5 + 3.5·smoothstep(0.05, 0.4)`; `boost` 0…1 already enveloped by the caller; strip = `1.4 + 0.8·edge + 2.6·boost`, flicker while `over > 0`; `time` = renderTime. Ignores position / angles while tumbling, still updates lights and wheels. No allocation.
- `setLook({ paint, paint2, finish, livery, number })` repaints the canvases in place; `setGlow(glow)`; `setGhost(on, { color, gain })` (colour null = follow the rail colour); `setHolo({ color, gain })`; `setBodyScale(s)`; `setVisible(v)`.
- `startTumble({ v, vFrac, side, groundY, r1, r2, heading?, roadY?, pos?, T? })` from the current pose, `updateTumble(t, onBounce(strength, time))` (pure in `t`; with `T` it also shrinks the car over T−0.55…T−0.40), `endTumble()`.
- `getReflectionProxy()` — mirrored LOD1 mesh on layer `REFLECTION_LAYER` (2), emissive ×1.5, output ×0.5, hidden for holograms / tumbles. `dispose()`.
Module exports: `GUIDE_X`, `TUMBLE_CENTRE_Y`, `REFLECTION_LAYER`, `WHEEL_BLUR_SPEED`, `newBodyMotion()`, `stepBodyMotion(m, dt, { v, kappa, aLong, load })` (04 §5.9 springs → `bodyRoll / bodyPitch / lift`).

## Triangles (LOD0 / LOD1; budget 1,500 / 450; one draw call per body, wheel 224 × 4, one instanced draw for all wheels)
Nib 1112 / 304 · Thimble 1484 / 390 · Ratchet 900 / 328 · Skitter 1356 / 304 · Filament 1160 / 240 · Anvil 992 / 296 · Glint 816 / 268 · Cathode 1132 / 436 · Arclight 1040 / 332 · Nullpoint 912 / 256.
Ten-car sheet: 26 draw calls in the preview (10 bodies + 1 wheels + floor + post), 40 wheel instances.

## How to run
`python3 tools/shot.py --url "http://127.0.0.1:8777/tools/preview/car.html?sheet=1" --out /tmp/a.png --wait-ready [--size 844x390]`
`car.html?car=<id>&paint=&paint2=&livery=&finish=&glow=&number=&view=front|side|rear|top|three-quarter|rear-quarter|chase`; `?sheet=1[&view=]`; `?turn=1&car=` (six sides); `?car=&cycle=livery|finish|paint|glow`; `?atlas=1&car=` (flat canvases); extras `ghost=1 ghostColor= brake= boost= edge= over=1 t= slide= speed= tumble=<s> lod=1 proxy=1 floor=0 hook=1 bloom=0 az= el= dist= live=1`. `window.__vl.info` = triangles, draw calls. The page tone-maps and thresholds bloom like the game (04 §7.2, §7.4).

## What was looked at
Contact sheets at 390×844 and 844×390 (three-quarter, rear-quarter with brakes, side, plan, chase angle, LOD1, holograms), three-quarter front and rear of all ten at 550 px per car (1100×1700 sheets), six-side turnarounds of all ten, single perspective shots (front three-quarter: Nib, Thimble, Filament, Anvil, Glint, Cathode, Nullpoint; rear with brakes: Ratchet, Skitter, Filament, Glint, Arclight, Nullpoint), all 15 liveries, 6 finishes, 15 rail glows, the flat atlases, tumble, reflection proxy + shader hook, and `track.html` (T1, T2, real sim 14 s: 3 deslots / 2 re-slots through the tumble, no console errors).
Good: ten silhouettes that read apart at phone size (wedge van, bubble, pickup, winged rally hatch, fastback, muscle, folded wedge, prototype, open-wheeler, teardrop); every tail signature of 04 §5.4 is recognisable with the brakes on; lights bloom; liveries land where intended on all five views.
Weak: glass is near-black; metallic flake is gritty close up; under the dark default venue the bodies look flatter than in the studio preview; holograms are quite solid (04's formula, additive).

## Deviations from 04 §5 (first three also in docs/DECISIONS.md)
1. **Nib and Skitter lofts changed** (as specified their profiles overlapped 94 %): Nib is a one-box wedge whose roof peaks at an upright tail; Skitter has a raked glass hatch and its wing stands on two plates.
2. Wheels that poked through bodywork: Glint front r 0.30 under folded fender blades; Cathode rear r 0.32, blunt pods carrying the front U; **Nullpoint r 0.27, track 1.26 / 1.10, rear axle at −0.95** (invisible: only the bottom shows).
3. LOD1 keeps parts flagged `lod1: true` although under 0.02 m³ (wings, fins, bed walls): the volume rule removed exactly the silhouette parts.
4. Extra part types `flare` (box arches) and `bar` (wishbones); loft options `pillars`, `wrapScreens`, `arches`; Ratchet's bed is a lowered floor plus wall parts; mirrors / bumpers pulled inside 4.0 × 1.8 (max overhang 6 cm / 2 cm).
5. Wheel: 16 segments, 224 triangles (04: 12 / 168; `wheelSegments: 12` gives 168). Metallic flake is per ORM texel. Neon Wire and Master liveries switch the paint's colour shift off.

## Shims: none. Reads `mulberry32 / hash32` from `src/core/prng.js` (flake noise).

## Known gaps
- Never run on a real GPU (SwiftShader only). Textures are canvases: `setLook` repaints 3 canvases (tens of ms), do not call it per frame.
- Caller's job, not done here: the bump jolt (04 §5.9.6), the boost envelope, the ghostEnd flash / 1.06 pop timeline, puff / beam FX (helpers exist: `setHolo`, `setBodyScale`).
- Arclight has no side number (no door); parts never carry livery (04); spark and trail params are data only (fx).
- `showroom` is not mine; the page's studio lighting is a stand-in for 04 §9.9.

## Three things most likely to be wrong
1. **Balance in real venues**: emissive gains are 04's numbers and were judged in a studio preview; in a bright venue head / strip lights may bloom too much, in the dark default venue paint looks flat.
2. **The Nib / Skitter redesign** is my reading of "clearly different"; if 04's tables must hold, restore their rows in `carDefs.js` (the silhouette test will then fail at 0.92).
3. **Canvas text and filtering on phones**: roundel numbers use system condensed fonts, and 512² atlases with anisotropy 4 have only been seen at DPR 1.
## Review r2 (2026-12-13, docs/status/review-render.md)
Hologram layers: `setGhost` / `setHolo` (ghost gain), `setHoloFlash(gain)` (ghostEnd pop, 0 = off) and `setCamFade(gain)` /
`camFade` (near-camera fade, set per view by the renderer; wins while on). A racing car's hologram uses its LOD0 body (it read
as a flat neon box on LOD1); `isGhost` cars stay LOD1. Wheels and the reflection proxy hide while faded.
