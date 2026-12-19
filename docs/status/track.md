# Status — track (constants, deterministic maths, PRNG, track compiler, layouts, generator)

STATE: COMPLETE. Tests pass (19/19, 1.7 s). All 11 layouts × 4 variants and 10,000 generated tracks compile and validate.

## Files
- `src/core/constants.js` — every constant of 01 §17 (physics included) + the track limits of §9. Sim may append.
- `src/core/math.js` — `dsin dcos dtan datan datan2 dhypot` (radians), `dsinDeg dcosDeg dtanDeg` (exact at 90° multiples), `clamp lerp sign wrap wrapDelta quintic`, `PI TAU HALF_PI DEG2RAD RAD2DEG SQRT2 SQRT1_2`. fdlibm kernels, only + − × ÷ and sqrt.
- `src/core/prng.js` — `mulberry32(seed)` → `{ next, int(n), chance(p), pick(arr), weighted([[v,w]]), shuffle(arr), state }`; `hash32(str)` (FNV-1a), `mixSeed(a, b)`.
- `src/core/track/` — `resolve.js` (def checks, auto-close, piece walk, variants), `compile.js`, `analyze.js` (corners, hazards, overlaps), `validate.js` (V1–V9), `sample.js` (lookups), `author.js` (waypoint helper), `layouts.js` (T1–T3, registry), `layouts-b.js` (T4–T11), `generator.js`, `index.js`.
- `tools/track-preview.mjs`, `tests/core/track.test.mjs`.

## API (import from `src/core/track/index.js`)
- `compileTrack(def, { reverse, mirror, strict = true }) → Track`; throws `TrackError` (`.errors = [{ code: 'V0'…'V9', msg }]`). `strict: false` returns the track with `track.errors` (tools only).
- `poseAt(track, s, d, out?) → { x, y, z, heading, tx, ty, nx, ny, grade, tanBank }`; `sampleAt(track, s, out?) → { i, f, kGeom, kPhys, tanBank, grade, kVert, z }`; `lanePosAt(track, lane, s)`; `wrapS`, `deltaS`, `cellAt`, `zoneAt`, `cornerAt`, `sectorAt`, `laneOffset(lanes, lane)`.
- `LAYOUT_LIST`, `LAYOUTS[id]`, `SLOT_MAP` (`T1…T11 → { trackId, venueId, lanes }`), `VENUES`, `getTrackDef(id)`, `getTrack(id, { reverse, mirror })` (cached, shared), `resolveSlot('T6R')`, `compileSlot('T6R')`.
- `generateTrackDef({ seed, tier, vTopRef, lanes? }) → TrackDef` (no venue; caller sets `venue` / `trackGrip`), `GENERATOR_VERSION = 1`, `GENERATOR_TIERS`.
- Authoring: `waypointPieces({ points: [{ id, x, y, r, bank?, turns? }], start, grid, chicanes }) → { pieces, c, s, s2, ch, len }`, `S(len)`, `C(r, a, bank)`, `busStop(side, r, a)`.

## Track object (01 §9.7 field for field, plus additions)
`id name venue lanes offsets trackGrip difficulty L N ds turning`; Float64Array(N) `x y z heading kGeom kPhys tanBank grade kVert`; `laneS[lane]` Float64Array(N+1); `surf[lane]` Float32Array(N) (1 or 0.7 as float32: test `< 1`); `strip[lane]` Uint8Array(N); `zones [{s0,s1}]`; `features [{type,s0,s1,lane}]` (tunnel: lane −1); `corners [{id,s0,s1,dir,angle,rMin,bank,vRef,severity}]` (+ `sApex`, `pieces`); `hazards [{type:'crest'|'slick'|'pinch',s0,s1,lane?,inPinch?}]`; `bridges [{upper:[s0,s1],lower:[s0,s1],clearance}]` (+ `sUpper`, `sLower`); `grid [{s,lane}]` ×6; `par { bestLane: middle, lap: {} }` (empty = not computed).
Additions: `key` (`id`, `id:r`, `id:m`, `id:rm`), `slot`, `layout` (1–11), `variant {reverse,mirror}`, `sectors [0, L/3, 2L/3]`, `laneLen[]`, `deckHalf`, `zMin`, `zMax`, `bounds`, `pieces[]` (`{index,t,len,r,a,bank,s0,s1,x0,y0,h0,x1,y1,h1}`, h in degrees), `pieceAt` Int16Array(N), `def` (the input TrackDef).

## Things to know before building on it
- `heading` is unwrapped radians: after sample N−1 comes `heading[0] + 2π·turning`. Use `poseAt` / `sampleAt`.
- `grid[k].s` is negative (−6, −13, …): the car's initial progress `p`.
- `surf` / `strip` cells cover `[i·ds, (i+1)·ds)` and are set when the cell midpoint is inside the feature; `track.features` has the exact stations.
- `laneS` is the table sum of 9.7; `laneLen` differs from the closed form `L − 2π·d·turning` by up to ~0.1 m (Lamp Loop 630.01 / 648.77 / 667.53 vs 629.92 / 648.77 / 667.62).
- `vRef` = min over the corner's samples of `sqrt(max(12, 24 + a_bank) / |kPhys|)` using the smoothed tables (bowl of T1: 43.1, not 44.2). Severities of T1 are 1, 2, 3, 5 as in 01.
- Auto zones: a straight run directly before the grid piece needs no 15 m lead-out; the grid piece never holds a zone.
- `elevation[].at` and `features[].from` may be negative or run past their piece.

## Deviations from the design (also in docs/DECISIONS.md)
1. Reverse keeps the forward head and grid lengths (line moves along the start straight; `s' = (L − s + len₀ − len_grid) mod L`). Literal 9.9 leaves T2R with one zone (V5).
2. Generator: no chicane on the bridge straight; its end corners keep ≥ 25 m to X; short corner strips widened to 30 m; clashing slicks skipped; straights > 400 m split in two; growth attempts that would wrap past node 0 are skipped (they always include the protected START edge). Step 7 is read as "the first 50 m of the START straight in driving order are the grid".
3. Extra V6 check "one slick per lane per corner" (4.3 placement rule). Pinch hazards only on 3- and 4-lane tracks, ≥ 20 m.
4. The determinism test also bans `**`, `Math.hypot` and every other inexact `Math.*`.
5. Layouts: T10 helix climbs 10 m (≥ 6.27 m between stacked passes); T6 back straight 335 m; T5 crest starts 10 m before the r 20 (so the hazard overlaps the corner); T8 lobes are 90 m tall with 60° crossings; T9 has one added charge strip.

## Layouts as built (length · zones · corners by severity · features)
T1 lamp_loop 648.8 · 3 · 1235 | T2 sawhorse 682.1 · 2 | T3 coin_op_crossover 879.5 · 3 · bridge 6.0
T4 bonus_round 619.9 · 3 · 523 · strip | T5 fire_escape 968.9 · 3 · 35543323 · crest, slick, strip, +5 m
T6 skyline_sweep 1140.1 · 5 · 11522 · 4 lanes, 2 strips, +4 m | T7 dry_wash 1105.0 · 4 · 3 crests, dip hairpin, slick, strip, 8 m
T8 twin_mesa 1290.4 · 4 · 2 bridges 6.0, pinch (lane 1 clean), 2 strips | T9 cold_snap 1018.3 · 4 · 2 lanes, 5 slicks 1-0-1-0-1, tunnel 200 m, grip 0.9
T10 glacier_helix 1487.5 · 4 · 540° helix (2 × C r40 270° bank 10), 2 bus-stops, turning 2, grip 0.9 | T11 grand_volt 1696.7 · 5 · 4 lanes, bridge, bowl r60/25°, crest hairpin, off-camber r24 −8°, bus-stop, pinch (lane 2 clean), 340 m straight, 3 strips
Every reverse variant keeps the same zone count.

## How to run
- `node --test tests/core/track.test.mjs` → 19 pass, 0 fail, ~1.7 s (whole `tests/` at hand-off: 44 pass).
- `node tools/track-preview.mjs [--only id] [--variants] [--gen 12 --seed 1 --tier 5] [--out dir]` → PNGs in `/tmp/voltline/tracks/` (25 files in ~6 s; needs python3 + PIL). All 11 layout pictures, the 12 generated ones (via the contact sheet and two close-ups) and a reverse variant were looked at; Twin Mesa was rebuilt after its first version came out 540 × 60 m.
- Measured: worked tracks 648.770 / 682.093 / 879.498 m; closure ≤ 5.8e-14 m over 44 layout variants and over 10,000 generated tracks (1,000 per tier, vTop 46–88), all of which compile with ≥ 2 zones and full clearance; Track C max grade 9.88 %, κ_v ±0.0043, z = 6.00 at 437.65; compile of the longest layout 2.4 ms in Node.

## Shims
None.

## Known gaps
- `par` and reference laps are not computed (15.7 belongs to sim, `ref` blocks to AI). Lap targets of 01 §11 are unverified; only lengths were matched.
- Cross-engine determinism (acceptance #17) was only exercised on V8 (Node 18); golden hashes for the generator and for two layouts' tables are in the test so a drift shows up at once in any engine that runs the suite.
- Reserve layouts 12–16 are cut (SPEC §2). Tunnel is a cosmetic feature flag. Bridge ranges that wrap the start line are represented as `s0 > s1` but no shipped track has one.

## Three things most likely to be wrong
1. Lap times and difficulty of T4–T11: geometry is validated, driving is not. T5 and T10 may run long (146 m and 306 m start straights); the crest on T5 / T7 / T11 and the two pinches may be too gentle or too harsh once the physics exists. Fix by editing waypoints in `layouts-b.js` (the helper re-closes the loop).
2. The reverse rule (deviation 1): anyone assuming `s' = L − s` or an unmoved line for T2R/T4R/T6R/T8R/T9R/T10R will be off by `len₀ − len_grid`.
3. Corner list semantics (`vRef` from smoothed tables, same-direction merging across < 10 m straights, R1 + R2 of T11 counted as one 180° corner): AI brake points and HUD signs should be checked against these on the first sim run.
