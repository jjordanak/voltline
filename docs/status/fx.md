# Status — fx (effects of 04 §8, cameras of 04 §9.4–9.6, garage showroom of 04 §9.9)

STATE: COMPLETE 2026-12-13 (+ review r1 fixes, last section). Every picture claim comes from a `tools/shot.py` screenshot
that was looked at (SwiftShader only, never a real GPU). Test / smoke results: see the review-render note.

## Files and API as built
- `src/render/fx.js` — `registerFx(renderer, opts)` (what src/app/plugins.js calls first: creates, `addSystem`s, sets
  `renderer.fx`), `createFx`, `FX_DEFAULTS { intro, deslotCamera, countdownDim 0.25, topSpeedLines 0.35, flash 1 }`.
  System: `group load frame unload setTier dispose info options setOptions(o) playIntro(s) skipIntro() stats(t) director parts`.
- `src/render/fx/` — `particles.js` (2 instanced pools, sprite atlas), `emitters.js` (04 §8.3 + confetti), `ribbons.js`
  (skids, boost trails, draft wake, lane traces, flipper blades), `reslot.js` (shrink + puff, beam, hologram descent,
  touchdown, ghostEnd pop, elimination hologram), `extras.js` (T9 tunnel ribs, pinch arrows + beacons on T8 / T11),
  `carframe.js`, `sched.js` (1/120 s slots, hashes, prewarm), `shaders.js`.
- `src/render/cameras.js` — appended from line 256 (rig maths untouched; `'trackside'` added to `CAMERA_MODES`):
  `createDirector`, `buildTracksideCameras`, `pickTrackside`, `buildIntroPath`, `cameraSpotClear`, `TRACKSIDE`, `DESLOT_CAM`, `INTRO`.
- `src/render/showroom.js` — `createShowroom(THREE, { gl, post, info, canvas })` → `show(look)`, `frame(dt, drag, rect)`;
  `createOrbit` (pure), `presetAim`, `SHOWROOM`, `SHOWROOM_PRESETS`. look = `{ carId, paint, paint2, finish, livery, glow,
  focus, reveal, silhouette, az/el/dist (pin), fallback }`. Own scene, factory, lights: a loaded race is untouched.
- `src/render/renderer.js` (smallest edit): line 14 import, 142 `let showroomObj`, 790–815 `showroom` / `showroomFrame(realDt, drag, rect)`, 819 dispose.
- `tools/preview/fx.html` (still + real-sim modes, `until=<event>`), `tools/preview/showroom.html`, `tests/render/fx.test.mjs` (16 tests).
- `FIX(fx)` edits in `src/app/session.js` (plugins.js needed none): trackside joins the attract cycle (far without fx);
  results parade uses trackside; `reduceFlash` → `fx.setOptions({ flash: 0.3 })`; showroom backdrop sends `fallback: true`
  (the garage sets focus / silhouette / paint preview *before* its backdrop is applied, the saved car must not replace it);
  `showroomFrame` gets `ui.modes.showroomRect()`.

## What is drawn (snapshot fields + events + render time only; pooled; nothing allocated per frame; hashed per slot)
Guide sparks scaling with edge + over (rate, size, brightness, a warm slot-5 road glow), white-hot then tail colour, 6
spark styles; barrier scrape; slide smoke; skid marks; slick spray / dust; strip motes + pickup flash; cell ring; boost
embers, trails, screen treatment, pool, flash; draft streaks + wake + leader pulse (view car only); lane trace + flipper
blade; bump sparks + ring + flash; deslot burst + debris with the cars.js tumble, bounce sparks, puff, beam, hologram,
touchdown; launch dots; lap flash; confetti (≤ P3); countdown dim; tunnel / pinch; intro, deslot and trackside cameras.
Showroom: studio cube, satin floor + turntable rim in the rail colour, orbit / drag inertia / idle turn / reveal,
silhouette, 7 presets each aimed at its part of the car (wheel, guide, rear, tail, centre) with a framing width.

## Looked at (preview: real renderer + venues + sim; game: index.html?debug=1&nosw=1 through window.__vl)
Preview T1: mid-corner sparks, boost, deslot tumble + camera, re-slot beam and touchdown, finish confetti, draft, lane
trace, strip pickup, bump (t 336 s), intro, trackside, split view; T9 tunnel; T8 pinch. Game: plugins `{loaded: venues, fx}`,
quick race at high tier (six cars sparking mid-corner = the money shot, rails still readable; draft; boost trail),
attract on trackside, results parade on trackside; garage portrait + 844×390: idle, drag (turns), tires / motor
presets, paint booth, locked Glint silhouette, home backdrop. Showroom preview: all 7 presets + silhouette.

## Budgets (measured)
Pools additive 1536 / 1024 / 512, alpha 512 / 320 / 160 (high / med / low), rate × 1 / 0.65 / 0.35. Alive: one car deep in
the edge 107–266; six cars sparking 213; deslot 85 + 49 alpha; confetti 150 alpha; `overwritten` 0 in every run.
Extra draw calls ≤ 7 (skids, ribbons, blades, alpha, additive, beams, tunnel/pinch), 2–5 at once; frame 30–41 calls (high,
6 cars). Showroom 13 calls, 2.6k tris. The app's governor drops to low (0.7 scale) on this machine.

## Deviations from 04 (why)
Sparks keep 50–88 % of car speed (04's world-frame −F·v left them 20 m behind), ×1.5 for a view car, colour ramp exponent
0.45; smoke ×1.5, skid ring 96 × 0.6 m; draft streaks in a sleeve round the car, (20+90·draft)/s, view car only; confetti
mostly from the barrier tops 45 / 90 m past the line (the finisher's camera has the gantry behind it), 0.5 m pieces; top-speed
lines 0.35 (0.6 was busy); intro over the first 2.1 s of the countdown (the session never holds the grid), K0 behind the
grid; trackside low cameras 6 m up (2.2 m looked level across the deck, the barrier hid the sparks) and aimed 16 % of the
frame below the car; showroom presets gained aim points + framing, camera backs off only when the free area needs it.

## Known gaps
- Not built: finished cars at 70 % emissive and the 0.5 s light fade before the elimination hologram (cars.js has no emissive
  scale); chequer × 2 on a lap (road shader is render-core's: a white pool stands in); photo finish (stretch).
- Events skipped by `fastForward` (all but `deslot`) play no effect afterwards (e.g. no confetti after a fast-forwarded finish).
- The deslot camera's 9 m back / 7 m up point is not checked against venue colliders (trackside and intro are).
- Home / career screens: the showroom car sits behind the hub panels (they pass no rect).

## Three things most likely to be wrong
1. Balance on a real phone / display: spark and pool gains were judged on SwiftShader at high in T1 / T8 / T9.
2. Camera feel at 60 fps: intro, deslot and trackside smoothing were only seen at 4–10 fps with fast-forwards.
3. The garage seam: `fallback` relies on ui.js mounting the screen (and its `showroom` call) before `setBackdrop`.

## Results (run 2)
- `node --test tests/render/fx.test.mjs` 16 / 16; `tests/render/ + tests/app/` 107 / 107 (30 s).
- `node --test tests/` 358 / 360 (216 s): the 2 failures are in `tests/meta/core.test.mjs` (lifetime stats, unlock schedule)
  and come from the balance engineer's uncommitted `src/meta/data/career.js` / `ref.generated.js` edits made during this run
  (the same test passes 23 / 23 on a `git archive HEAD` copy); nothing of fx is involved.
- `node tools/build-sw-list.mjs` → 202 files. `node tools/smoke.mjs --all` → SMOKE OK, 41 checks ok, 0 failed
  (`optional modules attached: {loaded: [venues, fx], failed: []}`, offline 202 / 202 precached, `?shot=1` byte-identical).
  The balance work keeps editing shipped files: whoever finishes last must run `node tools/build-sw-list.mjs` again.

## Reviews r1 + r2 (2026-12-13) — details in docs/status/review-render.md
r1: events key on `e.simTime`; newest flash / pool wins; boost / speed lines scale by camera; `warp` ends skids; trackside
infield on banked corners; jittered embers; showroom scale 1 + 4× MSAA; `setOptions({ flash })`. r2: smoke / dust lift
(`SMOKE_LIFT`, negative `stretch`, `vFloor` fade); `setHoloFlash` pop; director gets `supports` + `signs` (camSight.js).
