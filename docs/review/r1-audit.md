# Review r1 — code audit across module seams (2026-12-13)

Lens: what each consumer reads from the sim snapshot and events against what `src/core/sim` writes; RaceConfig from
`src/app/session.js` / `plans*.js` against `createRace`; meta in / out against the UI; units and angles; every SHIM /
FIX / TODO marker; src/core determinism (ai and ghost included); storage and URL input; ghost-link and import trust;
listeners and timers; DECISIONS lines that ask for follow-up. Nothing under src/, styles/, tests/ was edited.
Scratch scripts: `/tmp/r1audit/*.mjs` (each finding names the one that shows it).

## What was run
- `node --test tests/` → **361 / 361 pass**, 160 s. `node tools/build-sw-list.mjs --check` → up to date (202 files).
  `node tools/ref-laps.mjs --check` → 384 values, worst drift 0.00 %.
- Node scripts against the real sim / meta / ghost / audio / session (with `tests/app/fakes.mjs`): event times,
  Rush re-placement, `?today=` damage, versus pause routing, reduce-flash routing, ghost-link names, UI sound names.
- One browser run (`tools/shot.py`, 390×844): `index.html?nosw=1&today=2099-01-01` (no `debug`), then read
  localStorage. Title screen looked at (`/tmp/r1audit/today-title.png`: normal title over the attract race).
- Read: every docs/status note, DECISIONS.md, the four other r1 reviews (no finding below repeats one of theirs),
  session / plans / plansModes / ghosts / raceView / persist / main / debug / loop, sim snapshot / events / race /
  modes / traffic, ghost codec / recorder / player, renderer frame + event handling, fx event handling, audio frame,
  HUD show / bar / carTable, input sample, UI ghosts / daily / profile / modeKit store, meta store import, versus /
  ranked config.

## Findings (most severe first)

### 1. MAJOR (app) — the `?today=` switch works in the shipped app and is written into the real save
`parseFlags` (src/app/debug.js:30) accepts `today=YYYY-MM-DD` without `debug=1`; main.js uses it for `persist` and
`rollDay`. Browser: `index.html?nosw=1&today=2099-01-01` → `localStorage['voltline.save.a']` has `clock.day =
"2099-01-01"`. Node (`today.mjs`): on the next real day `rollDay` → `clockBack: true`, `missionsView().available = 0`,
and `dailyAttemptStart(save, '2026-12-14')` → `{ ok: false, reason: 'clock_back' }` (same on 2027-06-01): the Daily
card says "Cannot start", missions are frozen and the streak cannot tick **until 2099**. One tap on a link that
carries the parameter (e.g. appended to a `#g=` challenge) does this; only "Reset progress" undoes it.
Fix: honour `today` only with `debug=1` (or `shot=1`), and when it is overridden run `persist` on `memoryStorage`
(or read-only) so a test date never reaches localStorage. Optional meta hardening: repair a `clock.day` far ahead
of the device date.

### 2. MINOR (render) — fx treats `e.time` as the event's sim time, but `lap` / `finish` carry a payload time
Since the lead's fix (DECISIONS 2026-12-12) `lap.time` is the lap time and `finish.time` the total time; the step
time is `simTime`. src/render/fx.js:215-245 passes `e.time` to `fireFlash`, `firePool` and `emit.confetti`, which
compare it with render time (fx.js:458, 490; confetti life 3.5 s, emitters.js:591). Measured (`evtime.mjs`, REF bot,
T1): TA lap 2 `time` 17.86 vs `simTime` 36.70 (effect 18.8 s in the past), lap 3 → 36.7 s; TA finish 53.54 vs 72.38;
RACE lap 2 → 18.8 s, lap 3 → 36.7 s. So the lap flash and line pool show on lap 1 only, a Time Attack finish never
gets confetti, and the stale `firePool` overwrites the single dynamic pool slot, cancelling a pool that a bump or
deslot fired in the same frame. Root cause: docs/status/sim.md still says every event's `time` is the step time.
Fix: `const at = typeof e.simTime === 'number' ? e.simTime : e.time;` for every event in fx; correct sim.md.

### 3. MINOR (render) — cars are interpolated across teleports (Rush re-placement, TA ghost restart)
renderer.js:446-457 lerps `p` between `prev` and `cur` and never reads `warp`, although sim.md says a re-placed car's
`warp` increments "do not interpolate across it". `warp.mjs` (Rush on T1, 75 s): 10 re-placements, worst jump 400 m;
tick 1454: traffic car p 281.8 → 609.0 with the player at 332.0, so at alpha 0.5 it is drawn at 445.4, 113 m in
front of the player, for one frame. TA ghosts (src/app/ghosts.js) do the same at every line crossing: the restarted
ghost is at p ≈ 0 in `cur` and ≈ L (slower, or inside GHOST_LINGER) in `prev`, so it flashes about L/2 away.
Fix: in `frame`, `if (a.warp !== b.warp) a = b` (and reset that car's body motion / trails); ghosts.js bumps the
ghost car's `warp` whenever it restarts.

### 4. MINOR (ui) — the versus divider's pause always opens the sheet facing player 1
DECISIONS 2026-12-12 ui-garage: the divider button "should call `ui.modes.versusPause(player)` (0 | 1) so the sheet
faces whoever paused". The bar's hold timer calls `cfg.onPause()` with no player (src/ui/hud/hud.js:150-170); the
session's `requestPause` (session.js:212) and main.js:85 / 200 pass 0. `vspause.mjs`: live versus,
`hud.shown.onPause()` → `versusPause` called with `[0]`; no path can give 1. In portrait, player 2 (top, rotated)
gets an upside-down sheet at the other end. Fix: work out the player from the pointerdown position against the
layout seam, call `cfg.onPause(player)`; session `requestPause(player)` → `versusPause(player)`.

### 5. MINOR (app) — "Reduce flashing" changed in the pause sheet does not reach the effects
The fx flash level is set once at stage time (session.js:181); `applySettings` (session.js:675-684) rebuilds the HUD
but never calls `renderer.fx.setOptions`. `flash.mjs`: after staging `setOptions` calls = `[{flash:1}]`; toggle
reduceFlash while paused → HUD rebuilt with `reduceFlash: true`, fx calls still `[{flash:1}]`: full-strength fx
flashes for the rest of the race and the parade. Fix: in `applySettings`, when `reduceFlash` changed, call
`renderer.fx.setOptions({ flash: s.reduceFlash ? 0.3 : 1 })` (live or not).

### 6. MINOR (ui) — no settings row for flick sensitivity (01 §8) or the brake cue
01 §8: gesture distances are "multiplied by a sensitivity setting (0.75, 1.0 default, 1.5)". input.js implements it,
session passes `s.sensitivity`, the HUD reads `brakeCue`, but settings.js has no row for either and
`DEFAULT_SETTINGS` (ui.js:40) lists neither (grep: no `sensitivity` / `brakeCue` in src/ui/screens/settings.js).
DECISIONS 2026-12-11 hud flags both as missing rows; the HUD note's fallback for an over-helpful cue is "default it
off", which a player cannot do. Fix: segmented "Flick sensitivity" 0.75 / 1 / 1.5 and a "Brake cue" toggle.

### 7. POLISH (render) — render-core's GO / boost screen flash ignores "Reduce flashing"
renderer.js:505-508 sets `race.flash` 0.06 (GO) / 0.08 (every boost) and fx keeps the larger of the two
(fx.js:456-465), so with reduceFlash on (fx scaled to 0.3) a boost still flashes at render-core's full 0.08.
The renderer has no option for it (`tune` is bloom / exposure). Fix: a `flash` scale on the renderer (or let fx
own the whole flash) that the app sets from `reduceFlash`.

### 8. POLISH (core) — ghost / Daily link names keep bidi controls
`ghostname.mjs`: a lap encoded with name `'‮redloh…'` validates as playable and decodes with U+202E intact;
`parseDailyLink` (src/meta/dailyx.js:333) keeps it too (it strips C0 only; codec `decode` strips nothing, so a
hand-made payload can carry C0 as well). Shown with textContent this reverses the rest of the run, e.g. the
challenge card's "… CHALLENGES YOU". Fix: in `decode` (and parseDailyLink) drop C0 / C1, U+200B–200F,
U+202A–202E, U+2066–2069 from `name`.

## Checked and correct (do not break)
- **Snapshot / event seam**: every field the renderer, fx, HUD, audio, AI perception, recorder and app read exists
  in snapshot.js / the emitters, with the same meaning; everyone maps cars by id (renderer, fx, audio) so the app's
  ghost cars appended to the snapshot never confuse indices; no consumer mutates the shared event array.
  The double-buffered snapshot is used exactly as DECISIONS says (prev/cur pair, AI/HUD re-reads same tick).
- **Units and angles**: `phi` degrees in the sim, converted once (renderer.js:554, 629; fx; carframe), sign "+ =
  nose left" everywhere; `d` + = left (offsets T1 = [3, 0, −3]) and audio pans with that; lane 0 leftmost; rects in
  CSS px from the HUD's `layoutFor`; sim → Three mapping (x, z, −y) consistent in fx.
- **RaceConfig seam**: every plan (tutorial, career, TA, Daily, ranked, ghost, versus, quick, demo) builds what
  createRace accepts; tuning per base slot is used everywhere (`T2R` → `T2`); human / AI / ref / traffic tags route
  correctly; per-driver AI seeds are mixed with driverId and car index; `nominalS`, `extra.ranked {ahead, order}`,
  `extra.dailyRef` computed on `dailyTrackInfo(day).track`, `dailyAttemptStart` on Retry, PB ghost store all wired.
- **Determinism**: the track test's lint covers all of src/core (ai and ghost included) and passes; no `Date`,
  `performance`, `crypto`, `Math` aliasing or unstable sorts in src/core.
- **Trust boundaries**: no `innerHTML` anywhere (dom.js has an unused `html` prop: keep it unused); ghost decode is
  strict (checksum, ranges for car, levels ≤ 6, tune ≤ 8, generator inputs, name length / UTF-8, sample counts) and
  `resolveTrack` is wrapped; every stored payload (PB, pace cache, received) is re-validated against the race's
  track before use; imports go through `normaliseSave`; all storage access is wrapped and degrades to memory.
- **Listeners / timers**: per-screen listeners live on their elements, sheets / screens are destroyed by the router,
  HUD observer / hold timer / buttons are torn down on `show`, the coach mark clears its interval, audio clears its
  timers; page-level listeners are created once.
- **Session robustness**: serialised staging with supersede tokens and a fallback to parade on a failed build;
  writes held while live and flushed on pause / finish / hide; ranked pending key written unheld at Start and GO.
- Markers: SHIM(cosmetics) / SHIM(ranked) are dormant fallbacks now that the catalog and ranked reset register;
  the FIX(fx) / FIX(integrator) edits match their DECISIONS lines. No TODO / FIXME in shipped code.
- Audio's `ui()` maps 03 §8.9's `ghost.beaten`, `rank.reveal`, `rank.promote`, `race.finish`, `rival.intro` onto
  stingers, so every name the UI and session use plays (checked with the fake context; a bogus name returns false).

## Not covered
Real devices, real touch, Safari / Firefox. Visual proof of findings 2 and 3 is numeric (one-frame and missing
effects are not reliable in 4-fps SwiftShader stills). r1-ux #2 (reduceMotion never reaches the camera shake) was
re-confirmed in the code and is not repeated here.
