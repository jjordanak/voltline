# Status — venues (six venues, prop kit, scatter, prop geometry)

STATE: COMPLETE. `node --test tests/render/venues.test.mjs` → 23 pass, 0 fail (9 s); `tests/render/` 71 pass; whole `tests/` 320 pass (82 s).
Every picture claim below comes from `tools/shot.py --wait-ready` screenshots that were looked at. Never run on a real GPU.

## Files
- `src/render/venues/index.js` — `VENUE_MODULES`, `VENUE_IDS`, **`registerVenues(renderer)`**, `venueFor(track, seed)` (04 §6.10).
- `workshop.js`, `arcade.js`, `rooftop.js` (`buildRooftop(ctx, opts)` is also the finale's base), `canyon.js`, `icecave.js`, `finale.js` — each exports `style` (VenueStyle) and `build(ctx)` → VenueInstance (interface in `src/render/sky.js`).
- `props.js` — `createVenueKit(ctx, id, opts)`: `lit` / `glow` / `backdrop` builders, `prop(fn)` (tiered static), `instances(...)`, `cone`, `swing`, `shadow`, `collider`, `ground(chunk, palette)`, `skyExtras(chunk, …)`, `add`, `onUpdate`, `finish({ pools, sky })`; `toBufferGeometry`, `placeBoth`.
- `scatter.js` (pure) — `createScatter(track, dims, bounds, venueId)`: occupancy grid, `place(spec)`, `findSite`, `isFree(Line)`, `reserve(Line)`, `cameraSafe`, `beside`, `straights`, `outerSide`, `clearRun`, `byImportance`, `exactDist`; `SCATTER` constants.
- `kitbits.js` (**extra file**) — `neonWord`, `wordWidth`, `logoMark`, `heroSites`, `vistaSite`, `boxThirds`, `yawTo`, `faceTo`. `shaders.js` (**extra file**) — venue glow (7 per-vertex behaviours), cone, contact shadow, sky extras, six ground chunks, aurora, cave shell.
- `src/render/geom/propGeom.js` (pure, no Three) — `createPropBuilder({ fx })` with a transform stack (`box cyl lathe sphere ico torus beam bar tube quad vertex tri aim place`), `mergeGeoms`, `lin mul mixRgb hash3`, `lanternRecipe`, `rockRecipe`.
- `tools/preview/venue.html` — harness. `tests/render/venues.test.mjs` (new). `tools/preview/track.html` untouched.

## What each venue is (draws / triangles of the venue alone, High; frame = whole frame, six cars)
| Venue | Layouts | Venue draws · tris · instances | Frame calls · k tris |
|---|---|---|---|
| workshop: cutting mat on a plywood table, Anglepoise + 2 pendants with cones, window and shelves, tools, mug, iron, oscilloscope | T1 T2 | 8 · 16.2–16.5k · 100 | 33–39 · 34–41 |
| arcade: glowing confetti carpet, two cabinet rows with animated screens, prize crane with a moving claw, neon signs, tokens | T3 T4 | 10 · 20.9–21.8k · 72–73 | 35–40 · 38–49 |
| rooftop: wet slab with seams and puddles, parapet neon, 70-tower skyline, water tower with the logo + mast, 9 skylights, helipad | T5 T6 | 7 · 12.9k · 80 | 32–37 · 37–40 |
| canyon: dusk sky (shader), three mesa rings, rock arch over the track, lantern, cacti, 80 boulders, long shadows on the sand | T7 T8 | 9 · 19.3–19.5k · 186 | 34–39 · 46–51 |
| icecave: faceted shell with veins and a crevasse, aurora, frozen waterfall, crystal clusters, stalagmites / stalactites, ice plates | T9 T10 | 11 · 12.4k · 140 | 36–41 · 38–46 |
| finale: rooftop re-lit gold (both barrier neons warm since review r1), start-straight stand + up to 3 closer stands on the long straights (150 + 3×48 crowd), VOLTLINE / FINAL jumbotron, 4 sweeping searchlights | T11 | 9 · 32.5k · 374 (r1; was 23.4k · 230) | 34–39 · 54–57 |
Render-core's default venue: 32 calls. Low tier (30 % props): 26–31 calls, 31–37k tris (T3, T7, T9 looked at); med T11 32–37.
Budget of 04 §6.1 (≤ 28 draws, ≤ 78k tris, ≤ 400 instances) is asserted per layout in the test.

## How to run
`python3 tools/shot.py --url "http://127.0.0.1:8777/tools/preview/venue.html?track=T7&sheet=1&q=high" --out /tmp/a.png --size 1624x844 --wait-ready` (six views: portrait chase / far / overhead, landscape chase / far / overhead, numbers). Other flags: `venue=<id>` (any venue on any layout), `near=<collider>&back=<m>`, `look=<collider>&n=&dist=&h=&az=` (free close-up), `aerial=1`, plus track.html's (`cam s cars q free …`).
Looked at: sheets of all 11 layouts (twice, before and after tuning), low / med sheets, aerials of all 11, ~35 close-ups of props and landmarks, grid and approach views of every landmark.

## Clearance (the hard requirement)
Every prop declares a collider. The test builds each venue on T1–T11, T2R T4R T6R T8R T9R T10R and 15 generated tracks, drives the real camera rig (chase / far / overhead × portrait / landscape × 3 lane-speed cases, every 5 m) and asserts: no collider within WB + 3 m of the deck below 46 m (deck, supports, gantry), no camera inside a collider (+1.5 m), nothing on the camera→car sight line; plus budgets, tiers, determinism, finite data.

## Deviations from 04 §6 (first three also in docs/DECISIONS.md)
1. Grade contrast 1.04 (rooftop, finale, arcade) and 1.02 (canyon); canyon hemisphere `#8A6A9A` × 1.5; ground albedos brighter than the swatches. Reason: the final pass's contrast pivots at 0.5 in linear light and clips dark channels to zero.
2. Rock arch 72 × 74 m ellipse over the track (04: R 30, which the 41 m overhead camera would fly through). Tower / mast and waterfall stand in the start straight's line of sight, not beside another straight.
3. No canvas textures at all: windows, screens, confetti, logo, ruler ticks are vertex colour, tube geometry or shader. Small-count props are baked into two static meshes with tiered draw ranges; only many-instance kits are InstancedMesh.
4. Scatter: track band W + 9 (+3.2 cell slack), and a camera rule 04 does not have: anything taller than 2.9 m stands ≥ 23 m + its radius from the centreline. §9.6 trackside camera reservations are not made (those cameras do not exist yet).
5. Icecave: shell is its own material (crevasse by `discard`); mist is in the ground shader, not sprites; a fourth pool under a light shaft. Workshop: pendants at 68 m, Anglepoise head never over the deck. Rooftop: parapet 7 m; six extra skylights and a helipad. Finale: figures instead of 300 cards.

## Shims
None.

## Known gaps
- No particles (mug steam, solder smoke, moths, mist sprites, double confetti): they belong to the fx system. No rolling tumbleweed, no rotating AC fans, no glass panes on the crane, no crowd flash on `overtake` (the venue's `update(time, dt)` gets no events; flashes are periodic).
- `style.road.sparkle`, `style.slick.frost`, the sand slick's ripple and the support styles' looks are render-core's road / furniture shaders; the venues only supply the style fields.
- Ground shaders have no tier switch (icecave: 9-cell plates + ~8 noise lookups per ground pixel).
- Venues were viewed on the 11 layouts in the forward direction only; reverse variants and generated tracks are covered by the clearance test, not by eye. A landmark that finds no site is skipped silently.
- The cutting mat / roof / table edges are sized from the track's box; nothing follows the track's shape. Terrain (04 stretch) not built.

## Which venue is weakest
**Rooftop** (and with it Finals Night away from the start straight). Its ground is the plainest of the six, its props are few and dark (moonlight only), and most of its character sits in the skyline backdrop; from the overhead camera it is a grey-blue slab with seams and the odd warm skylight. Runner-up: the canyon arch is so tall that a portrait chase view shows two rock legs, not an arch; it reads as an arch only from 200 m away or in landscape.

## Three things most likely to be wrong
1. **Colour on a real display / after any change to the grade.** Everything was tuned by eye on SwiftShader through render-core's ACES + contrast; the dark ends sit close to the clip point (see deviation 1). If the look shifts, retune the `kit.ground(...)` palettes and `style.grade` first.
2. **Fragment cost on phones.** Six ground shaders, the shell and the sky extras are procedural noise over most of the screen; none has been timed on a GPU. Cheapest cuts: drop the fine noise octaves in `shaders.js`, or draw the sky extras only on High.
3. **Placement on tracks nobody looked at.** The rules are geometric (free cells, camera envelope); a generated track with a short start straight or a crowded infield can push the vista landmarks far to one side, or lose the arch's straddle site and fall back to the plain.

## Review r1 (2026-12-13, docs/status/review-render.md)
Workbench sky / fog / shelves lifted to authored greys that display as dim navy (near-black share of the top 35 % of the T1
chase frame 81.6 % → 1.3 %); Finals Night per the table row above (T11: 4 stands, 12 of 12 trackside sites kept);
Glacier Cave supports #1C4456 + neon rings (track furniture adds neon under cross-beams and under raised deck edges).
## Review r2 (2026-12-13, R2-RENDER-07)
Canyon backdrop: 3 strata quads per ring (heights continuous across blocks ±1 m; dark seams / pale afterglow ledges) and a
rim band in `rimCol` on every mesa block; GROUND_CANYON cracks darken 35 % (was 70 %), fading with `outD` and pixel footprint.
