# Status — hud (race HUD, input, shakedown coach; src/ui/input.js, src/ui/hud/, styles/hud.css, tools/preview/hud.html)
STATE: COMPLETE 2026-12-11; review r1 + r2 2026-12-13 (gap chip tags, divider `onPause(player)`, `input.pulse`, lone-car hero; r2: finish-frame lap column, Δ delta label, lone FINISH stamp, stacked Edge panel in portrait, 44 px divider hold box): docs/status/review-ui.md.
`node --test tests/ui/input.test.mjs tests/ui/hud-logic.test.mjs tests/ui/hud-dom.test.mjs` → 43 tests, 43 pass, 11 s
(input 20, logic 15, DOM 8). Whole repo `node --test tests/` → 229 / 231 in 68 s; the 2 failures are the meta-core tests meta-daily documented.
Every picture claim below comes from screenshots taken with `tools/shot.py --wait-ready` and looked at. No shims.

## Files
- `src/ui/input.js` — `createGesture` (pure recogniser, one per player), `createKeyboard` + `keyAction` (01 §8.3), `layoutFor` (the ONE source of
  the split rectangles), `createRouter` (pointer ownership of 01 §8.4), `createInput` (DOM binding, on-screen buttons).
- `src/ui/hud/` — `hud.js` (createHud), `view.js` (one view per human), `widgets.js` (boost, edge / stability, lanes, sign, order strip, gap chip),
  `panels.js` (TA / EDGE / RUSH / ELIM / DUEL), `minimap.js` (canvas), `dom.js` (cached-write handles, digit cells, write counter); pure logic:
  `gaps.js` (03 §8.3 / §9.2: no gaps helper existed in src/core/ai, so it lives here), `cues.js` (corner sign + brake cue), `banners.js`,
  `timing.js` (live lap delta, medalOf), `format.js`, `coach.js` (when the shakedown prompts appear).
- `styles/hud.css` (04 §2 tokens, each with a `var(--token, fallback)`), `tools/preview/hud.html`, `tests/ui/{input,hud-logic,hud-dom}.test.mjs`, `tests/ui/fake-dom.mjs`.

## API as built
- `createInput({ surface, players, sensitivity, buttons, leftHanded, haptics, onPause, onRestart })` → `sample(player) → CarInput` (call once per sim
  tick per human; reused object; lane / boost are one-tick edges, extra flicks queue), `setEnabled(on)`, `setOptions({...})`, `setRaceState(state)`,
  `setLayout(layout)`, `mountButtons(player, host, { spread })`, `unmountButtons()`, `mode() → 'touch'|'keys'` (for `app.inputMode`), `gesture(p)`, `destroy()`.
- `createHud(root)` → `show(config)`, `update(cur, events, extra)`, `hide()`, plus `banner({ text, sub, tone, duration, note }, player?)`,
  `layout()` (`{ split, line, bar, views: [{ x, y, w, h, rotate180, car }] }` → feed `renderer views[i].rect`), `brakePoint(car, player)` (station for
  `renderer.setBrakeMarker`), `resize()`, `stats` (frames, writes), `destroy()`.
  - `show({ race, cars: [{ id, name, color, rival }], medals, pb, chip: { label, value | byPos[], tone }, series: [p1, p2], input, onPause,
    settings: { touchButtons, leftHanded, reduceFlash, highContrast, brakeCue }, versusHud: 'far'|'near', players, focus, ghostLabel })`. Humans = cars whose
    driver starts with `human` (two → split); none → `focus` or car 0 (all-AI `?shot=1` races). Without `race`: `{ track, mode, cars: [{ id, driver }] }`.
  - `update(cur, events, { ghost: { delta, label, cars: [{ s, d }] }, chip, series })`: once per rendered frame with EVERY event since the last call.
- `createCoach({ track, stats, carIndex, onPrompt(id, opts), onHide(id) })` → `update(cur, events)`: wire to `ui.tutorial.prompt / hide`.
- Wiring: `const input = createInput({ surface: hudRoot, onPause: () => ui.pause(), onRestart }); hud.show({ race, input, settings: ui settings, … })`;
  per tick `inputs[i] = input.sample(k)`; per frame `hud.update(...)`; pause / menus `input.setEnabled(false)`. The HUD root is the touch surface.

## What is on screen (portrait: instruments in the top 24 %, banners at 30 %; below that only two thin battle cues and the optional buttons)
Left: position + field (or BEST / EDGE SCORE / PASSED), gap chips ahead / behind (5 Hz, smoothed, green when closing, red when chased), order strip
(blink = deslotted, dim = lapped, red line = knockout), mode panel. Centre: lap n/N or clock, race time (TA: lap clock), a plate with lane pips + armed
arrows (1 or 2 chevrons, red cross + NO LANE / BLOCKED on denial), the edge gauge (chevrons = edge band, hatch = over) with GRIP / EDGE / OVER / OFF,
stability bar (re-slot progress while off), 3 boost cells + burn bar + "+5" pop; under it the corner sign (arrow, severity digit and colour, metres,
READY frame / red LIFT) and a hazard tag (CREST, SLICK L3, PINCH). Right: pause, minimap (corners ≥ 3 in severity colours, cars, ghosts), running lap,
best, live delta (ghost delta from `extra`, else against this session's best lap), chip. Banners: 3-2-1-GO, launch call, PASSED (merged within 0.6 s),
"X PASSES YOU", "+1 (OFF TRACK: X)", DESLOTTED / −2 PLACES, lap time at the line, medal earned, FINAL LAP, OUT: X, finish stamp, chequered flash.
Battle cues: chevrons at the screen edge for a car alongside, an arrow at the bottom edge for a car within 0.6 s (by lane, grows, flame on boost).
Versus (compact): position, signed gap to the other human, lap, the plate, the sign; divider with the series score twice and hold-to-pause (0.3 s).

## Measured
- DOM mutations per frame, headless Chromium, MutationObserver over 900 frames: RACE 2.60, TA 2.40, ELIM 2.89, DUEL 2.72, EDGE 1.92, RUSH 1.52,
  VERSUS 2.58 (two views); 0 child-list changes; equal to the HUD's own counter. Median 1–2, 95th percentile 3–6, worst frame 41 (a TA lap line).
  `hud.update` itself takes 0.03–0.04 ms of script per frame there (style and paint not measured: software rendering). No layout read outside
  resize (3 call sites), no innerHTML anywhere (the fake DOM of the tests throws on it).
- Gaps against the sim's checkpoint gaps, 6-car race: mean error 0.001 s, worst 0.007 s (199 samples).
- Brake cue on Lamp Loop held flat out: READY at 149 m, LIFT at 190 m, deslot at 231 m (01 §14.1: lift 195–200, deslot 231). Obeying it 0.10 s late
  on T1 / T2 / T3: LIFT → 19.39 / 24.33 / 29.21 s laps, stability ≥ 0.81; READY → 20.77 / 25.70 / 31.25, stability ≥ 0.92; no deslot in either.
- Coach on Lamp Loop, throttle held: hold on the grid, corner at 143 m (5.4 s), deslot / reslot lines, lane at 267 m (zone 297–432).
- Real pointer and key events in the browser (`hud.html?live=1`): hold → 24 m/s after 1.5 s; flick right while holding → lane change, throttle kept;
  flick up → boost; release → brake; Space, ArrowLeft, the on-screen button and the pause button all reach the sim.

## How to run
`python3 tools/shot.py --url "http://127.0.0.1:8777/tools/preview/hud.html?mode=ELIM&track=T2&until=last&after=0.5" --out /tmp/a.png --wait-ready [--size 844x390]`
Flags (full list in the page header): `mode= track= t= until=<event|lift|ready|last|over|armed|passed> after= human=bot|hold|slow press=left@6,boost@9
orient=portrait|landscape|WxH bg=bright|dark|grid render=1 buttons=1 lefty=1 steady=1 contrast=1 theme=0 ghost=1 chip=1 vs=near live=1 slot= laps=`. `window.__vl.hudStats`, `__vl.measure(n)`.
Looked at: all seven modes in 390×844 and 844×390, both versus splits (and `vs=near`), countdown, GO + launch, lift / over / deslot, denial, final lap, passed,
threat + alongside, finish, buttons (both hands, versus spread), `theme=0`, 320×568, 768×1024, 1280×720; with `render=1`: portrait and landscape race, portrait split.

## Deviations (all in docs/DECISIONS.md, 2026-12-11 hud) and extra files
Versus HUD at the far edge (03 §7.4: near edge; `versusHud: 'near'`); gap chips +8 % on the final lap (03: 20 %); the brake cue is my design (two
curves, ρ* 0.92 and 1.00); elimination warning in two chips; sensitivity multiplies the measured distance; queued edge events. Tests live in `tests/ui/`.

## Known gaps
- **Sim bug, not mine to fix**: `emit()` overwrites the payload `time` of `lap`, `sector` and `finish` with the tick time (DECISIONS). The HUD reads
  `car.lastLap` instead; sector splits only pulse the delta chip.
- The ghost delta and ghost positions must come from the session (`extra.ghost`); the HUD has no ghost code. Photo finish, name plates over cars,
  armed-lane strips on other cars: render-side, not built here. Down-flick cancel and gamepad (both stretch): not built.
- The settings screen has no `sensitivity` or `brakeCue` row. Haptics are one 8 ms buzz per flick. Driver names are cut to the first word (10 characters).
- Never run on a phone: touch behaviour, safe areas and the condensed system fonts were only seen in headless Chromium (Linux fallback font).

## Three things most likely to be wrong
1. **The brake cue's tuning and its effect on the game.** Lead time 0.14 s, READY at ρ* 0.92, LIFT at 1.00 were judged by numbers and a scripted
   follower, never by a thumb. If it makes corners too easy or flashes too much, change the constants at the top of `cues.js` or default `brakeCue` off.
2. **Gestures on real touch hardware.** Thresholds are 01's and are tested at their boundaries with synthetic sequences; coalesced events, palm
   touches, iOS edge swipes and `timeStamp` quirks were not seen. `createGesture` is pure, so a recorded real sequence can be replayed in a test.
3. **Fonts and safe areas.** Offsets are fixed in `--u` units around the fallback font's metrics; a wider system font (or a notch in landscape) can
   make the hero numeral, the lap line or the gap chips collide. Check `hud.html` on a device before tuning anything else.
