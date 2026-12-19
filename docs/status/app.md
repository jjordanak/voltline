# Status — app (integration: index.html, src/app, service worker, manifest, icons, smoke test)

STATE: COMPLETE 2026-12-12. The modules are a game: cold load → title over a live attract race → shakedown → career event one with HUD, sound and results → coins, stars → next event; pause / quit / restart / tab-hide / resize; reload keeps the save; offline on the second load; `?shot=1` is byte-deterministic. Everything below was run on this machine (headless Chromium, software WebGL, 4 fps) and every screenshot was looked at.
- `node --test tests/app/` → 20 tests, 20 pass, 10 s. Whole repo `node --test tests/` → 340 / 340, 98 s.
- Review r1 (2026-12-13, docs/status/review-app.md): cache-first service worker with checked installs and a real update flow, boot guard, modulepreload block, `?today=` gated and sandboxed, Reduce motion / flashing reach the race, menus drawn at 30 fps. Now `tests/app/` 37 tests, 37 pass; whole repo 416 tests (414–416 pass: tests/audio was mid-edit by its fixer), smoke `--all` OK.
- Review r2 (2026-12-13, docs/status/review-app.md, R2-APP-01…13): a finished race cannot be paused (results come), no sim step
  while the WebGL context is lost, Daily EDGE ref = median of 11 mistake-on REF runs (shared src/app/edgeRef.js), #g= / #d=
  fragment changes, tie rule of the ghost banner, icons quantised / deduplicated / 512 not precached, persistent storage,
  SW navigations, remembered governor step, update toast held during races, failed loads cleaned up, #fps only in races.
- `node tools/smoke.mjs --all` → **41 checks ok, 0 failed, no console error, 2 min** (portrait 390×844; the first-session part also passes at `--size 844x390`: 28 checks).

## Files
- `index.html` (import map, GENERATED modulepreload block, `#stage > canvas#scene + #hud`, `#ui`, boot splash, `src/app/boot.js` boot guard (classic script), no inline handlers or scripts), `manifest.webmanifest`, `sw.js`, `sw-files.js` (GENERATED), `icons/` (`icon.svg` original art; PNG 192 / 512 (256-colour, each used as "any" and "maskable") / apple-touch 180 (RGB) rendered by `tools/render-icons.sh` through shot.py on `tools/icon.html` + Pillow).
- `src/app/main.js` boot and wiring, app object for the UI, settings, visibility / storage / resize / orientation, wake lock, day roll, service-worker registration. `loop.js` `createLoop` (fixed 1/120 s, max 6 steps per frame, owed time discarded, alpha; `advance(s)`). `persist.js` save store + stale check + settings + keyed values, writes held during a race. `session.js` the controller. `plans.js` (tutorial, career, quick, demo + helpers) and `plansModes.js` (Time Attack free play, Daily, ranked, ghost link, versus) turn a start spec into `{ config, cars, hud, ghosts, finish() }`. `ghosts.js` ghost players → extra cars on the renderer's snapshots, live delta, "ghost beaten". `raceView.js` render cars, HUD config, split views. `plugins.js` optional modules. `debug.js` `window.__vl` and the shot flow.
- `swupdate.js` the page side of the service worker (register, update checks, switching a waiting version on).
- `edgeRef.js` the Edge Run REF score (median of mistake-on REF runs; also used by tools/ref-laps.mjs). `menuQueue.js` work held
  until no race is live (hashchange links, the update toast).
- `tools/build-sw-list.mjs` (`--check`, `--list`; writes sw-files.js and index.html's preload block), `tools/smoke.mjs` (`--offline`, `--shot`, `--all`, `--size WxH`, `--verbose`), `tests/app/` (`loop`, `session`, `modes`, `shell`, `sw`, `settings` + `fakes.mjs`).

## API as built
- `createSession({ meta, persist, renderer, audio, ui, hud, input, settings(), today(), onLive, beforeStart })` → `start(spec)`, `pause / resume` (booleans; a finished run presents its results instead, Resume waits while the context is lost), `restart / quit / forfeit`, `setBackdrop(name, params)`, `tick()`, `frame(alpha, realDt)`, `canStep()`, `fastForward(s)`, `setBot`, `setCamera`, `stage(plan, role, opts)`, `buildPlan(spec)`, `dailyRef(day)` (in slices: plansModes `dailyRefStep`), `resumeRanked()`, `applySettings`, `resize`, getters `run race live paused finished versus`. All dependencies injected: the whole controller runs in Node with fakes.
- Start specs, roles (live / parade / demo), commit timing, storage hold, extra storage keys, debug switches, service-worker policy: the seven `2026-12-12 app` lines of docs/DECISIONS.md.
- App object given to `createUI`: every member of docs/status/ui-shell.md and ui-garage.md (`forfeitRace`, `dailyRef`, `siteUrl`, `importPreview / importSave / resetProgress`, `renderer`, `audio`, `store`, `storageNote` (iOS-tab warning or null); `storage` only when localStorage is blocked).

## How to run
- Play: any static server at the repo root, open `index.html`. Dev: add `?nosw=1` (the worker is cache-first: an edit is not seen until the list is rebuilt and the new worker has switched on).
- `node tools/build-sw-list.mjs` after adding / removing / changing any shipped file (207 files, 4.0 MB, 192 preloaded modules now).
- `node tools/smoke.mjs [--all]`; screenshots land in `/tmp/voltline/smoke`.
- Scripted checks: `python3 tools/shot.py --url "http://127.0.0.1:8777/index.html?debug=1&nosw=1" --wait-ready --eval "JSON.stringify(__vl.state())"`; `__vl.start({ kind: 'quick', track: 'T6' })`, `__vl.setBot(true)`, `__vl.fastForward(60)`, `__vl.grant({ unlockAll: true })`, `__vl.goto('garage')`.
- Stills: `…/index.html?shot=1&track=T3&t=14&cam=chase&q=med` + `--wait-ready`.

## Proven, and how
- First session in the browser (portrait and landscape): title → RACE → shakedown (coach prompts hold / corner / lane) → results +150 → "First race" → event card → L1E1, 4 cars, P3 on the grid → bot wins in 60 sim s → classification with gaps, purse 110 + 3 stars 180 + 2 awards = 490, unlock cards → Next → L1E2 card → starts with 6 cars. Real pointer and key events reach the sim (hold → 10.7 m/s, release → 0, Space, HUD pause button, Esc toggles).
- Pause freezes sim time (8.45 s across 2 s), resume continues; a hidden tab pauses and stays paused; Restart returns to the grid; Quit commits nothing; a stage resized to 300×390 re-lays out renderer and HUD; reload → 647 coins, 3 stars, rev 7 unchanged; a newer save written "by another tab" is adopted with a toast.
- Offline: first load precaches 192 / 192 files; with the server stopped a reload boots, loads the 3D scene and the lazily imported car models from the cache and runs the shakedown.
- Shot: two runs of the same URL give the same PNG hash (T2 low, T3 med).
- Also driven through the real UI and looked at: garage (flat stage), Daily card with REF targets, Time Attack with the gold pace ghost on track and live delta, ranked race + pause variant + forfeit (1000 → 920, notice on the Ranked screen), versus READY → split-screen race → result halves, a `#g=` ghost link on a fresh save → pending → challenge card → race → results, attract-mode camera cuts.
- In Node (tests/app): all six career modes, TA free play (PB ghost stored, pace ghost cached), Daily (REF block, attempt counted), ranked (pending key, go flag, exact order, forfeit), ghost link, a versus series with one commit, quick race, demo.
- Audio: context running in the browser run, 47–60 sounds played during a race, 213 nodes peak. **Nobody has heard it** (no speakers here).

## Edits in other engineers' files (all marked `FIX(integrator)`)
- `styles/components.css` `.vl-tut` (two rules): the tutorial prompt moved to the lower part of the view; at top 19 % it covered the real HUD's lane plate, corner sign and the countdown. Nothing else outside my files was touched.

## Deviations
- Optional modules are discovered through the generated file list, not by trying an import (a missing module would print a 404 console error on every load).
- Backdrops: `showroom` without `renderer.showroom` keeps a race on stage (the finished race parades, replaced by a fresh demo race after 30 sim seconds); with nothing on stage a demo race is loaded. No reload on the way back to a menu.
- Grid intro, rival card and photo-finish still are not built (SPEC §2 stretch): plain cut to the countdown, text margin on the results.
- `?shot=1` draws no HUD unless `hud=1` (HUD banners are wall-clock animated); `debug.js` accepts `cam=trackside` and passes it on, the renderer falls back to chase until that camera exists.
- The road brake marker is off unless `settings.brakeMarker` is true (the HUD's own cue is the default).

## Shims
None.

## Known gaps
- `src/render/fx.js` and `renderer.showroom` did not exist when this was finished: the attach code and the showroom backdrop path are written against SPEC §5 and the fx task description and have **never run**. After fx lands: run `node tools/build-sw-list.mjs`, then `node tools/smoke.mjs --all`, and read `__vl.state().plugins`.
- Never run on a real phone or GPU: 60 fps pacing, the first-frame shader stall, the wake lock, touch on iOS, install prompt and iOS standalone storage are unverified. A real viewport resize / rotation was only simulated (stage resized + `resize` event; both orientations run separately).
- Versus on a hidden tab opens the versus pause sheet, not 03 §7.6's "hold to resume" READY screen. The parade behind versus results is still split in two views.
- Restart reloads the whole race in the renderer (no cheaper reset exists): about as slow as the first load.
- `quick` races have no menu entry; `package.json` has no `smoke` script (not my file).
- Service-worker update flow: run with two and three versions in the browser in review r1 (/tmp/rapp/s_update.py, s_mixed.py); never on a real phone or behind a CDN.

## Three things most likely to be wrong
1. **A stale `sw-files.js` at release.** Any engineer finishing after this note changes shipped files; until the tool is run again the offline cache misses new files and a new optional module (fx) is silently not loaded. The Node test catches a wrong file list, only the smoke test catches an old hash.
2. **Real-time feel at 60 fps.** Everything was verified by fast-forward at 4 fps: the finish hold (2 s), the tip timing, the attract cuts every 13 s, the paused redraw at quarter rate and the camera snap after `fastForward` are numbers chosen blind.
3. **The fx / showroom seam.** If fx.js exports another name than the four tried, or `showroom()` needs the race unloaded / reloaded around it, effects or the garage car will not appear (reported in `__vl.plugins.failed`, or a dark garage): adjust `RENDER_PLUGINS` in plugins.js and `applyBackdrop` / `frame` in session.js.
