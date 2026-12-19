# Review r2 — visual quality

Reviewer run 2026-12-13. Review only: nothing under src/, styles/, tests/, index.html, sw.js or the manifest was touched.
Every picture comes from `python3 tools/shot.py --wait-ready` (headless Chromium, SwiftShader, DPR 1) and every one was
looked at. Screenshots and contact sheets: `/tmp/vr2v/*.png`. Drivers: `/tmp/vr2v/track.sh <T> <WxH> <tag>` (grid, mid-corner
chase, far, boost, overhead, trackside, a forced deslot rendered at 20 fps, tumble, re-slot), `deslot2.sh <T> <t>` (deslot with a
camera / car projection probe), `tsweep.sh` (9 consecutive trackside cuts), `hud.sh`, `menus.sh`, `finish.sh` (live quick race to the
flag and results), `garage2.sh`; in-page helpers `helper.js` (`__r.until / play / cam`), `force.js` (focus car flat out + boost),
`probe.js` (adds a render system that projects the view car through the final camera).

## What was captured
- All 11 layouts in their venues, portrait 390×844, q=high: 9 moments each (99 frames). Landscape 844×390 for one layout per
  venue (T1, T3, T5, T7, T9, T11: 54 frames).
- HUD over bright scenes (`hud=1`): T7 and T11 portrait, T8 and T9 landscape (chase, boost, far on the edge); a live quick race
  on T3 (HUD, finish banner, confetti, results over the parade).
- Menus over the 3D backdrop, portrait and landscape: title, home, career, garage, Time Attack, settings, ranked, daily; garage
  showroom with Nib (upgrade and paint presets), Glint, Arclight.
- Deterministic repros through `?shot=1` URLs (`/tmp/vr2v/u_*.png`), deslot probes on T6 and T8, trackside sweeps on T3 and T10,
  fx isolation runs (hiding one fx material at a time, raycasts into the scene).
- Not covered: a real GPU / phone / DPR > 1, motion at 60 fps (stills at 5–20 simulated fps), split-screen versus, the intro
  fly-in, Time Attack ghost view, Rush traffic, the photo finish (stretch).

## Earlier fixes re-checked (held unless noted)
R1-RENDER-01 (boost on Far / Overhead) held: every overhead frame after a boost is clean, far boost is mild. R1-RENDER-02 held: the
Workbench shows a navy wall and window, the title attract race reads. R1-RENDER-07 held at DPR 1 (T11 rails smooth). R1-RENDER-08
reduced (a car-sized red pool remains behind braking cars, e.g. T10_p_2edge; acceptable). R1-RENDER-13 held (T11 stands, searchlights
and FINAL board are in the race cameras). R1-RENDER-14 held (dark helix underside with cyan edge, streaky embers, slate studio).
R1-RENDER-03 mostly held; one new failure class is finding R2-VIS-04. R1-RENDER-11's fix causes finding R2-VIS-01.

## Findings (most severe first)

### R2-VIS-01 · major · render — The near-camera fade turns nearby cars into big neon translucent slabs in a third of race frames
- Repro: `index.html?shot=1&nosw=1&track=T7&t=18.7&cam=far&q=high` (also `cam=chase`): the red car behind the player is a large
  flat pink translucent box at the bottom of the frame (`u_T7far.png`, `u_T7chase.png`).
- Evidence: a faded car shows in 16 of 51 chase / far / boost frames: portrait T1 far (teal disc, lower left), T2 edge (pink slab),
  T3 far + boost (teal), T7 edge + far + boost (pink), T8 edge + far (green slab ~120×200 px), T10 far (green), T11 edge (cyan
  open-wheeler); landscape T1 far, T3 boost, T7 far, T11 chase + far. Also in deslot shots (T4 tumble, T10 deslot / tumble, T3 landscape
  tumble). In most of them the faded car does not overlap the player's car at all.
- Cause: `renderer.js:606-623` fades any car for which `cameras.js:280 nearCameraFade` is true; its first rule fades a car closer
  to the camera than 0.72 × the player's distance whatever its lateral offset, so a car one length behind in the next lane fades.
  The fade switches the car to M_HOLO (LOD1, additive) at gain 0.4, which after bloom and ACES reads as a solid saturated box. The
  re-slot hologram (same material) also reads as a flat magenta box on every layout (`T*_p_9reslot.png`).
- Fix: fade only when the car's projected box overlaps the player car's projected box (or the sight-line rule alone); for the
  camera fade use the real material with a dithered alpha (~0.35) or M_HOLO on LOD0 at gain ≤ 0.15. A solid car cropped by the
  bottom edge looks better than a neon slab.

### R2-VIS-02 · major · render — The deslot camera loses the car behind the track's own barrier / deck, or leaves it a speck
- Repro: `/tmp/vr2v/deslot2.sh T8 46` and `deslot2.sh T6 15` (`?shot=1&track=T8&t=46&cam=chase&q=high`, then hold the focus car flat
  out with boost until it deslots, render at 20 fps). Same in the main runs: `T6_p_8tumble.png`, `T8_p_8tumble.png`.
- Evidence (`ds2_T8_46_b/c.png`, `ds2_T6_15_c.png`): the probe puts the car exactly at the screen centre (NDC x 0.00, y 0.03) yet
  nothing of it is visible: the frame centre is the barrier. Car y −0.5…−1.7 m (below the road, behind the deck edge), camera 6.1–7.7 m
  up and 35–41 m away. Of 14 deslots filmed, 4 show no car at ~0.8 s and 2 more show it 10–12 px wide (T9_p_7deslot: the car is 80 m
  down the straight; T11_p_8tumble). On T8 at t 20 the car shrinks from 158 to 58 px (per 2 m) over 1.2 s while it flies 15→51 m away.
- Cause: `cameras.js:719-733 onDeslot` aims the camera at a fixed point 9 m back / 7 m up from where the car left (04 §9.4) and
  only the look-at follows the car; nothing tests the sight line (fx.md lists it as a known gap) and the zoom is a fixed −12°.
- Fix: test the camera→car line with the existing `sightClear` each frame and climb (or move toward the car's side of the deck) until
  it is clear; set FOV from distance like trackside (`2·atan(6 / dist)`, clamped) so the car keeps ~¼ of the frame width.

### R2-VIS-03 · minor · render — Slide smoke is cut by the road into hard-edged, stacked bands
- Repro: `index.html?shot=1&nosw=1&track=T8&t=42.7&cam=far&q=low` at 844×390: stair-stepped red / brown rectangles on the road
  behind the player (`u_T8far_l_low.png`, crop `c_T8low.png`; the same at q=high, so it is not the reflection buffer).
- Evidence: isolation run `c_iso2.png` — hiding only the alpha particle material removes the bands (hiding the ribbons does not).
  The same bands make the stacked purple / blue / brown blocks in the lower third of deslot shots (T3_p_7deslot crop `c_T3puffs.png`,
  T4, T5, T8, T10_p_7deslot) and large coloured clouds in trackside cuts (`s_ts_T3.png` frames 1, 2, 7, 8).
- Cause: `fx/emitters.js:137-145 smokePuff` spawns at 0.1 m above the road, grows 0.9→2.8 m and rises 0.6 m/s; the camera-facing quad
  dips into the road and the depth test (`fx/particles.js:166`) clips it along a straight line; no soft-particle fade. The puffs
  are also lit per puff by the pools (`PARTICLE_ALPHA_FRAG`, `vWorld = P`), so each band is a flat colour.
- Fix: keep the puff centre ≥ 0.55 × its current size above the road (spawn higher, rise with growth), or fade alpha by height above
  the road in the fragment shader; optionally a smaller end size for puffs near the view camera.

### R2-VIS-04 · minor · render — Some trackside cuts film the track from below or past its own supports / props
- T3: `track.sh T3 390x844 p` step 6 (t 14.72, also the landscape run `T3_l_6trackside.png`): a low camera under the bridge sees only
  the car roofs over the upper deck's black side; 70 % of the frame is dark (`T3_p_6trackside.png`).
- T9 / T10: black stair-stepped blocks fill a quarter of the frame (`T9_l_6trackside.png`, `ts_T10_p_8.png`, crop `c_T10ts8.png`);
  a raycast at those pixels hits `track / M_BODY` 14–27 m away (the helix / ramp support prisms seen end-on). T10 cut 1 has a lit
  lantern prop filling the lower left (`s_ts_T10.png`).
- Cause: `cameras.js:441 sightClear` aims 0.8 m above the guide and skips the last 1.5 m before the car, so a roof-only view passes;
  supports and fx extras are not in the test; stacked decks pick the nearest centreline sample (render's own known gap).
- Fix: also test a point at wheel height; reject sites whose road is > 2 m below the car's road unless the camera is above that deck;
  add support prisms and near props (< 8 m from the camera) to the rejection test.

### R2-VIS-05 · polish · ui — Screens without their own backdrop show the garage's showroom car through their glass panels
- Repro: `__vl.goto('garage')`, then `goto('timeAttack' | 'settings' | 'ranked')`; career in landscape (`goto('career')`).
- Evidence: a large yellow car sits behind the class tabs, the Music slider and the ranked tabs (`m_p_ta.png`, `m_p_settings.png`,
  `m_p_ranked.png`, `m_l_ta.png`, `m_l_settings.png`); career landscape shows the car between its cards (`m_l_career.png`). Same
  pattern as R1-UI-14 on other screens; from home (car parked at the top) the Daily screen is clean (`g2_p_ta_from_home.png`).
- Fix: screens with `backdrop: null` dim the backdrop further or park the car in a free rect; career passes `showroomRect()`.

### R2-VIS-06 · polish · render — Canyon mesas are flat cardboard walls; sand cracks read as black ink scribbles
- `T7_p_2edge.png`, `T7_p_4boost.png`, `T7_l_2edge.png`, `T8_p_7deslot.png`: the mesa ring fills the top quarter of every canyon chase
  frame as flat planes with one or two horizontal bands; the crack lines are uniform black. (Listed in r1 finding 12, not fixed.)
- Fix: vertical strata noise + a lit top edge on the mesa material, crack lines lighter and thinner with distance.

### R2-VIS-07 · polish · render — The chequered line under boost becomes a stippled, fringed white band
- `T2_p_4boost.png`, `T9_p_4boost.png` (crop `c_T9check.png`), `T11_p_4boost.png`: when the boosting camera passes the line, the
  bottom 15–25 % of the frame is a blown-out chequer with a screen-door stipple (per-pixel jittered radial taps, `shaders/post.js`
  radial block) and red / blue fringe.
- Fix: scale radial blur and fringe down where luminance contrast is extreme (or by `1 − vuv.y` near the bottom), or two more taps.

### R2-VIS-08 · polish · render — The governor's lowest step looks pixelated (scale 0.7, no MSAA, no AA pass)
- Live quick race on this machine (governor at low, 0.7): car edges, rails and arcade cabinets stair-step (`fin_T3_p_hud1.png`,
  `fin_T3_p_fin1.png`); forced `q=low` at scale 1 is fine (`c_T5lowhigh.png`). SwiftShader only: a phone may never reach that step.
- Fix: a cheap FXAA / edge-blend in the final pass when scale < 1, or drop features before resolution.

## Three cheapest changes that would most improve the look (ranked)
1. R2-VIS-01: restrict `nearCameraFade` to cars that overlap the player's screen box and lower the camera-fade gain (a few lines in
   cameras.js / renderer.js). Removes the neon slabs from about a third of race frames.
2. R2-VIS-03: lift smoke puffs by their size (one or two lines in `smokePuff`). Removes the stacked bands from corners and deslots.
3. R2-VIS-02: distance-based deslot zoom plus a `sightClear` climb (a handful of lines in the director). The crash becomes visible.

## What works well (do not break it)
- Mid-corner chase with sparks is the money shot on every venue: sparks bright, rails still readable (T3, T5, T7, T9 edge frames).
- Venues are distinct at a glance: green cutting mat + window, confetti carpet + animated cabinets + crane, skyline with wet-slab
  reflections, dusk canyon with trestle, ice cave with aurora and frozen waterfall, Finals Night with stands, searchlights and FINAL board.
- Workbench no longer a black void; title attract and first-league races read.
- Boost post effects are clean on Far / Overhead; overhead is crisp and readable on every layout.
- Trackside in landscape and most portrait cuts (T1, T5, T6, T7, T11) are the best images in the game; portrait framing fits the car.
- Deslot flip / tumble, re-slot beam and halo ring read well when the car is visible.
- HUD stays readable over canyon, ice cave and Finals Night in both orientations (glass panels, strong numerals).
- Garage showroom renders crisp (4× MSAA, scale 1) while the race tier is low; the paint preset front three-quarter view is lovely.
- `?shot=1` is deterministic: every `u_*` repro above gives the same picture.
