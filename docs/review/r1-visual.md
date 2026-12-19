# Review r1 — visual quality

Reviewer run 2026-12-13. Review only: nothing under src/, styles/, tests/, index.html, sw.js or the manifest was touched.
All pictures come from `python3 tools/shot.py --wait-ready` (headless Chromium, SwiftShader, DPR 1 unless noted) and every
one was looked at. Screenshots are in `/tmp/vlr/*.png`; the shell drivers are `/tmp/vlr/track{2,3,4}.sh`, the in-page helper
is `/tmp/vlr/helper.js` (`__r.until / play / cam / focus`) and `/tmp/vlr/force.js` (holds the focus car flat out so it
deslots naturally and the real deslot camera runs). Every `?shot=1` URL below is deterministic: same URL, same picture.

## What was captured
- All 11 layouts in their venues, portrait 390×844, q=high: grid (t −1.5), mid-corner on the edge (chase + far), boost (chase),
  overhead, trackside; full deslot → tumble → re-slot sequences on T2, T3, T5, T7, T9, T11.
- Landscape 844×390: T1 full set, 9 consecutive trackside cuts on T1, T11 / T6 far, HUD shots.
- HUD over bright scenes (`hud=1`): T7, T8 (portrait + landscape), T9 countdown, T11 boost, T3 landscape boost; a live
  quick race (T6) and its results screen.
- Menus over the 3D backdrop: title, home, career, garage (portrait + landscape), garage at the governor's tier (low)
  and at a forced `setQuality('high')` with Nib, Arclight, Cathode.
- Tier comparison T5 corner at low / med / high-DPR2; T11 bowl at DPR 2; banding check (contrast-stretched skies).
- Not covered: split-screen versus, the intro fly-in, photo-finish (stretch), anything on a real GPU / phone, motion
  (only stills at 10–30 simulated fps).

## Findings (most severe first)

### 1. MAJOR (render) — boost turns the Far and Overhead cameras into an unreadable smear
- Repro: `index.html?shot=1&nosw=1&track=T3&t=10.3&cam=overhead&q=high` (boost active) vs `…&t=9.5…` (no boost).
  Same on Far: `…&t=10.3&cam=far…`. Seen on T1 landscape overhead after a boost too (diagonal streaks).
- Evidence: `/tmp/vlr/T3_overboost_pure.png` — whole frame stepped into 4 ghost copies ~12 px apart, red/blue fringe, six
  20–40 px wide diagonal white bars across the screen; the cars cannot be found. Control `T3_over_noboost.png` is clean.
  `T3_farboost_pure.png` (Far) is nearly as bad.
- Cause: `fx.js:449-452` sets `vo.boostFx / speedFx` for every non-cinematic camera; the vanishing point (`cameras.js:248-250`,
  projected 60 m ahead) is off-screen for Overhead and clamped to 1.5, so `post.js` radial blur offsets reach 0.04·1.5 of the
  screen (4 discrete taps → stair-step ghosts) and the 2°-wide polar speed-line cells become fat bars.
- Fix: scale bfx / speed lines by camera (chase 1, far 0.5, overhead 0), clamp vp into the view and cap |toVp|.

### 2. MAJOR (render) — Workbench venue (T1, T2: the first league and the title attract race) shows a pure black void
- Whenever the camera faces away from the window wall the top 25–50 % of the frame is RGB (0,0,1).
  Measured share of near-black pixels in the top 35 % of the frame: T1 portrait corner chase 83 %, T1 re-slot 82 %,
  T1 landscape deslot 100 %, title screen 84 %. Arcade / icecave / canyon shots: 0–40 %.
- Evidence: `T1_p_3edge.png`, `T1_p_9reslot.png`, `T1_l_8deslot.png`, `T2_fd_5.png`, `m_title.png`.
- Cause: `venues/workshop.js:18-19` sky top / horizon / bottom `#06070C / #141826 / #030407`, fog `#0B0D15`, shelves `#131826`:
  after ACES + contrast these are black. Only the window side has content.
- Fix: lift the sky / fog / shelf colours to a visible dark navy (horizon ≈ `#26304F`), or give the room's other walls a dim
  lit band (shelf LEDs already exist; make the shelves catch light).

### 3. MAJOR (render) — Trackside camera (title attract, results parade) crops cars in portrait and is blocked by the plinth
- Portrait: `cameras.js:618` uses a fixed 12 m *vertical* frame, so a 390×844 view spans only ~5.5 m across: cars are cut at
  the sides (`T3_p_7trackside.png`, `T5_p_7trackside.png`, `T9_p_7trackside.png`, `T11_p_7trackside.png`), and `AIM_LOW`
  (line 622) puts the lower 40–60 % of the frame on the black deck side (`T3_p_7trackside` 62 % near-black pixels).
- Occlusion: site → car sight line is never tested against the track's own deck / plinth. T1 landscape, 9 consecutive cuts
  (`/tmp/vlr/sheet_ts_T1_l.png`): 2 of 9 show only the car's roof over a black plinth wall (47 % and 72 % near-black,
  `ts_T1_l_1.png`, `ts_T1_l_8.png`); also `T1_l_7trackside.png` (t 81 s, 69 % black).
  Repro: `index.html?shot=1&nosw=1&track=T1&t=2&cam=trackside&q=high` at 844×390, then step 2.2 s at a time.
- Fix: frame on the short side (`FRAME / min(1, aspect)`), AIM_LOW only for aspect ≥ 1; in `pickTrackside` skip a site whose
  segment to the car dips under the deck + barrier top (sample ~6 points vs `poseAt` road height).

### 4. MINOR (render) — rails and lane dividers zigzag in wide curves (clearest on T11)
- `T11_p_3edge.png` / DPR 2 `T11_dpr2_495.png`, crop `crop_t11_dpr2.png`: cyan rail and beige dividers have a regular sawtooth
  jog every ~25 CSS px. Repro `index.html?shot=1&nosw=1&track=T11&t=4.95&cam=chase&q=high` (`--dpr 2` shows it best).
- Cause: `geom/trackGeom.js:259 buildRoad` makes the road two vertices wide; the shader paints every line from the affinely
  interpolated lateral coordinate, which kinks at each trapezoid's diagonal in a curve.
- Fix: subdivide the road laterally (a column per lane line, ~8 columns; road is 7–20k tris now) or reconstruct d per pixel.

### 5. MINOR (render) — brake pool + underglow make a red / magenta smear behind the camera car in every corner
- In nearly every chase corner shot a soft red-orange blotch ~1.5 car widths × 3 car lengths trails the car and washes the
  lane behind it: `T5_p_3edge.png`, `T8_p_3edge.png`, `T10_p_3edge.png`, `T11_p_3edge.png`, all three tiers (`q_T5_cmp.png`).
  Underglow pools on the grid are 2–2.5× the car's width (`T1_p_3edge.png` teal pool). Render-core flagged it as weak.
- Fix: halve the brake-pool gain / radius and keep the proxy tail-light reflection tight; shrink underglow radius ~30 %.

### 6. MINOR (render) — garage showroom inherits the race governor's tier
- On a device the governor drops to low (this machine: `tier low, scale 0.7, msaa 0`), the hero car in the garage is
  upscaled and stair-stepped (`m_garage.png`, `crop_garage_car.png`) though the showroom is 13 calls / 2.6k tris.
  With `__vl.renderer.setQuality('high')` the same car is clean (`g_high_nib.png`).
- Fix: `showroomFrame` renders at scale 1 with MSAA regardless of the race tier.

### 7. MINOR (ui) — home hub draws the showroom car behind its cards
- `m_home.png`, `m_home_l.png`: a large chunky yellow car shows in the gaps between the hub panels (landscape: centre-left,
  half covered). fx.md lists it ("they pass no rect"). Fix: pass a free rect, or use the race backdrop on home.

### 8. MINOR (ui) — garage "MOTOR FIRST" hint covers the stat row
- `crop_garage_badge.png`: the badge sits over "Top speed 100 →" (portrait) and over the PR "+2" (landscape `m_garage_l.png`).

### 9. POLISH (ui) — HUD gap chips clip rival names mid-letter
- "DARI(" for Dario, "SUNN" for Sunniva (`crop_hud_names.png`): `styles/hud.css:171 .vh-gap__name { text-overflow: clip }`.
  Use a 3-letter tag or an ellipsis.

### 10. POLISH (render) — canyon charge-strip chevrons dominate the road
- `T7_p_7trackside.png`, `T7_p_8deslot.png`, `T8_p_7trackside.png`: huge yellow-green chevron blocks out-shout the rails.
  Lower the charge gain (1.25) and narrow the chevrons.

### 11. POLISH (render) — Finals Night looks like the rooftop again
- `T11_far_20.png`, `T11_far_33.png` vs `T6_far_12.png`, grids `T11_p_1grid` vs `T5_p_1grid`: same slab, same skyline; the
  grandstands / jumbotron / searchlights are off-frame most of the lap. Put a grandstand along the main straight on the
  camera side, sweep a searchlight beam through the chase sky, warm the barrier neon.

### 12. POLISH (render) — small things that cheapen a screenshot
- Canyon mesas are flat untextured boxes; the sand "cracks" read as uniform black ink scribbles (`T7_p_1grid`, `T8_p_3edge`).
- Boost ember trail is rows of evenly spaced capsule dots, like tracer rain (`T1_p_5boost`, `T7_p_5boost`, `T11_p_5boost`).
- T10 helix underside and pillars are flat light grey, unlit, in every chase shot under the helix (`T10_p_3edge`).
- Showroom: upper half of the frame is pure black behind the car; glass near-black, paint has no reflections (`g_high_*`).

## Three cheapest changes that would most improve the look (ranked)
1. Finding 1: multiply boostFx / speedFx by 0 on Overhead and 0.5 on Far in `fx.js`, clamp vp in the view (≈5 lines).
2. Finding 2: lift the Workbench sky / fog / shelf colour constants in `workshop.js` (≈4 constants) — the first venue a new
   player and the title screen show.
3. Finding 3a: aspect-aware trackside framing (`FRAME / min(1, aspect)`, AIM_LOW only in landscape) — one line each in
   `cameras.js`; the occlusion test (3b) is the bigger follow-up.

## What works well (do not break it)
- Mid-corner chase with sparks is the money shot: arcade T3, rooftop T5, icecave T9 edge shots read instantly, sparks are
  bright but the rails stay readable (`T3_p_3edge`, `T5_p_3edge`, `T9_p_3edge`).
- Venues are clearly distinct: arcade carpet + animated cabinets, rooftop skyline with wet-slab reflections, faceted ice
  shell with aurora and frozen waterfall, dusk canyon with the trestle bridge.
- Deslot sequence: flip, tumble, deslot camera zoom, beam and hologram re-slot all read well (`T2_fd_0..5`).
- Unoccluded trackside cuts in landscape are the best images in the game (`ts_T1_l_2..7`).
- Bloom is balanced (no wash-out even on T11 boost); no banding in any sky (dither works); low / med / high look alike.
- HUD stays readable over bright canyon and icecave scenes thanks to the glass panels; countdown number reads.
- Start gantry with name board and lamp trees, grid brackets, chequered line; overhead camera (without boost) is clean.
- `?shot=1` is deterministic and fast enough to review with.

## Process note
- Early in this run I stopped my own background scouting loop with `pkill -f tools/shot.py`; that pattern would also have
  killed another engineer's shot.py had one been running at that second. Afterwards only my own runs were touched.
