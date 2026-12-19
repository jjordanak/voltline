# Review r2 — robustness, performance and PWA

Reviewer run 2026-12-13. Review only: nothing under src/, styles/, tests/, index.html, sw.js or the manifest was touched.
Scratch scripts are in `/tmp/vlr3/`. `drv.py` is a Playwright driver that takes the same `/tmp/voltline-browser.lock` as tools/shot.py.
`rdrv.py` is a copy of the r1 fixer's private-site helpers, with its own ports and site directories. The scenarios are `s1…s17*.py`
and the Node scripts are `gov_sim.mjs` and `simcost.mjs`. Screenshots are in `/tmp/vlr3/shots/`, and every one cited here was looked at.
Machine: headless Chromium with SwiftShader. It starts on the `software` tier (low) and draws at about 4–8 fps. Phone pacing is therefore unverified.

## What was run (numbers measured here)
- `node tools/build-sw-list.mjs --check`: up to date (207 files, version a64cff7b7910, 192 modules preloaded).
  `node tools/smoke.mjs --offline`: 10/10 ok in 97 s. `node --test tests/app/`: 37/37 in 27 s.
- **First load** (fresh context, SW on): `__vl.ready` came 0.68 s after navigation, with 199 resources and 3.59 MB on the wire.
  The precache held 207/207 files in `voltline-a64cff7b7910`. CDP reported manifest errors `[]` and installability errors `[]`.
  **Later loads**: ready 0.47–0.57 s after navigation, 199/199 resources from the SW, 0 bytes transferred.
  Shipped total: 4.16 MB raw, 1.70 MB gzip.
- **Own offline run** (`s14`): private site with the server down. Boot, career L1E1 to results, plugins `venues` and `fx` loaded, the T8
  canyon venue and the garage all came from the cache. The only requests that reached the dead server were 2 × `/sw.js`. 0 errors.
- **SW update flow** (`s11`, two then three versions): v2 was running 14.7 s after the next start. v3 was found mid-race: the toast showed
  and the page kept racing. v3 was on 15.4 s after the next start. 0 page errors. **Boot guard** (`s17`): a missing module shows #fatal in 0.5 s.
- **Twelve races in a row** (`s2`: career L1E1/L1E2, quick T2/T3/T5/T6/T8/T10/T11, TA T1 ×2, Daily; garage every 3rd race; forced GC):
  - Geometries went 22 → 49 → 47. This is a plateau: the cars.js geometry cache is keyed by model × LOD.
  - Textures 31 → 39 (plateau). Programs 26 → 40 → 36 (one set per venue). Scene objects 39–64.
  - DOM: 298 on the title, 382–507 on results. Listeners were constant: window 23, document 3, #hud 5, canvas 6. Intervals: 2.
  - Audio: 158–187 nodes per race. JS heap 10.3 → 15.4 MB (race 6) → 16.9 MB (race 12), levelling off. Console 0.
- **Very long session** (`s12b`): the 99-lap attract race ran 1,807 sim s, finished, paraded and was replaced by a new one.
  Heap 10.2 → 12.3 MB, geometries 27 throughout, console 0.
- **Allocations** (`s10`, CDP sampling at 256 B):
  - Title attract: 2.1 KB per drawn frame (0.35 KB per sim step).
  - Live 6-car T11 race: 1.6 KB per frame (0.27 KB per step).
  - Idle garage: 0.4 KB per frame.
  - No HUD or loop.js site appears in the top 22. Sim cost in Node (`simcost.mjs`): 122–187 µs per tick with 6 AI cars,
    which is 15–22 ms of CPU per second behind the menus.
- **Context loss** (`s3`, `s15`): on the title, during a race load, mid-race and in the garage. Every restore draws correctly
  (`s3-title-restored`, `s3-load-after`, `s3-race-resumed`, `s3-garage-restored`). A mid-race loss pauses with sim time frozen (10.117 over 3 s).
- **Hidden tab**: during the countdown, −2.9 stayed frozen for 3 s, the audio context was suspended and the pause sheet came up.
  Resume continued the countdown (−2.18). Mid-race, 14.4 stayed frozen. Versus opens the versus pause sheet.
- **Rotation**: 390×844 → 844×390 → back, plus 8 quick resizes mid-race. Render buffers followed, and screenshots look right.
  Versus split views re-laid out: portrait `[0,422,390,422] + [0,0,390,422 rot]`, landscape `[0,0,422,390] + [422,0,422,390]`.
- **Rapid taps** (`s5`, `s5c`, `s5d`): each burst gave exactly one result.
  - Garage Buy ×5 → 1 level. TA START ×5 → one `startEvent`. HUD pause ×6 → one sheet. Retry ×5 → one race. Quit ×3+×3 was clean.
  - System Back in a race opens the pause sheet; ×4 toggles. Back ×8 from Settings ends on home, and further Backs stay in the app.
- **Saves**:
  - The r1 corruption suite (`s7`) passed again: newest slot corrupt, both slots corrupt with a backup, everything corrupt,
    7 malformed but checksummed saves, newer schema, bad settings, garbage in every auxiliary key.
  - Quota (`s8`): warns once, memory holds 150 vs stored 0, and writing resumes once space is freed.
  - Export: 12,473 chars. The round trip has 0 field diffs. 76-column wrapping is accepted, a bad tail gives `checksum`,
    a truncation gives `format`. Import removed the PB ghost; only the regenerable pace cache stays.
  - Blocked storage: memory mode with a toast, and the shakedown, TA and settings all work. Storage after a session: 20.6 KB.

## Findings (most severe first)

### R2-ROB-01 · minor · app — A context lost outside a live race, or still lost at Resume, lets the race run blind
R1-APP-06 pauses only on a `webglcontextlost` event that arrives *during* a live race. Two cases slip through (`s15`):
- **A.** The context is lost on the home screen. The player then starts L1E1 while it is still lost. The race goes live unpaused:
  sim time −2.93 → 1.08 s in 4 s, renderer frames 7 → 7. The canvas is **white**, with the HUD and the "DOT PASSES YOU" banner over it
  (`s15-started-while-lost.png`).
- **B.** The context is lost mid-race (paused correctly). The player taps Resume while it is still lost. Time runs 7.82 → 10.88 s with frames 21 → 21.
On phones a backgrounded tab often loses its context, and the restore plus shader recompile can take seconds.
**Fix**:
1. main.js `canStep`: also require `!renderer.info.contextLost`.
2. On `webglcontextrestored`, pause through `pauseLiveRace` if a race went live meanwhile.
3. Make `session.resume()` (or the sheet's Resume) wait until the context is back.

### R2-ROB-02 · minor · render — A 30 Hz frame cap drives the governor to the lowest step for no gain
`quality.js` judges intervals against a fixed 60 Hz beat (`DOWN_MEAN 19.5`, `DOWN_TWO 30`, `UP_MEAN 17.4`).
Two common modes cap `requestAnimationFrame` at 30 Hz: iOS Low Power Mode in Safari, and Chrome's Energy Saver.
In both, every interval is 33.3 ms however light the GPU load is. `gov_sim.mjs` feeds the real `createGovernor`/`governorInterval` 33.3 ms intervals:
- from med: 3 → 5 → 7 → 8 by 12 s;
- from high: 0 → 2 → 4 → 6 → 8 by 16 s.
It never comes back up. A capable phone in low-power mode therefore renders low tier at 0.7 scale (no MSAA, no reflections, blurry) at the same 30 fps.
**Fix**: estimate the display beat (for example the low percentile of recent intervals, snapped to 16.7 / 33.3 ms) and compare the means
with that beat. Alternatively, treat a step-down that did not shorten the mean interval as wrong: undo it and stop stepping down at that beat.

### R2-ROB-03 · minor · app — A third of the first download is PNG icons, half of them byte-identical copies
- `maskable-192.png` = `icon-192.png` and `maskable-512.png` = `icon-512.png` (same md5).
- The PNG icons total 562 KB, all precached, out of a 1.70 MB gzip first visit. `icon-512.png` alone is 234 KB of RGB.
- PIL's 256-colour quantise brings it to 66 KB, and the result is visually the same (`/tmp/vlr3/shots/icon-q256.png` vs the original, both looked at).
**Fix**:
- Point the two maskable manifest entries at the same files and delete the copies.
- Quantise in `tools/render-icons.sh`.
- Leave the 512 icons out of the precache: the browser fetches manifest icons itself at install. This saves about 450 KB.

### R2-ROB-04 · minor · app — The save lives in best-effort storage
`navigator.storage.persisted()` is `false` after a race, and nothing in src/ calls `navigator.storage.persist()` (no install hint either).
- Chrome and Android evict best-effort origins under storage pressure.
- In a Safari tab (not the home-screen app), WebKit's 7-day cap on script-writable storage clears localStorage after a week without a visit.
Either way all progress is lost. The wipe itself cannot be reproduced on this machine.
**Fix**:
- Call `navigator.storage.persist()` after the first committed race. Chrome grants it silently to installed or engaged sites.
- In iOS Safari when not standalone, show a one-time "Add to Home Screen keeps your progress" line next to Export.

### R2-ROB-05 · polish · app — The service worker answers every navigation in its scope with index.html
`sw.js` maps any navigation that is not a listed file to `index.html`. The header comment says harness pages are not touched.
With the SW active (`s16`), `tools/preview/hud.html`, `tools/audio-check.html` and `docs/SPEC.md` all showed the game.
Its relative paths then resolve under `/tools/preview/`, which gave 597 × 404.
This affects anyone who opened the game once in a normal profile on :8777 or on the deployed site, and also mistyped deep links.
**Fix**: rewrite only the scope root (`rel === ''`) and in-scope paths without a `/`, and let other navigations go to the network.

### R2-ROB-06 · polish · render — After a context restore, every race change floods the console with WebGL warnings
After any restore, the next race load logs about 100 × `WebGL: INVALID_OPERATION: delete: object does not belong to this context`:
- 106 after a restore on the title;
- 100 after a mid-race restore;
- 18 per resize;
- 9 when entering the garage (`s3.out`).
The cause: three.js disposal handlers still hold objects created before the loss. The game is unaffected, but a phone that loses its context
on every backgrounding fills the console. **Fix**: at restore, dispose and rebuild the race on stage once (or recreate the renderer), so the stale objects go at once.

### R2-ROB-07 · polish · render — Split-screen still draws the opponent's car solid in front of the chase camera
The near-camera hologram fade (R1-RENDER-11) runs only when `nViews === 1` (renderer.js).
In versus, the rival's car right behind a player fills the lower centre of that player's half (`s13-landscape.png`: P2's pink car in P1's view).
**Fix**: decide the fade per view and set the hologram state before each view's `gl.render` (only visibility flags change).

### R2-ROB-08 · polish · app — The governor relearns from the user-agent guess at every launch
`createRenderer` accepts `startStep`, but main.js never passes it, and menus never feed the governor. So the first race of every session
spends 10–20 s on too high a step (`gov_sim.mjs`: mid phone 4 → 8 in 10–16 s; iPad-like desktop UA 0 → 8 in 20 s).
**Fix**: store `renderer.info.step` after a race, under a `voltline.` key, and pass `startStep` at boot.

### R2-ROB-09 · polish · app — "Update downloaded" toast can pop over the race HUD
`swupdate.js` announces as soon as an install finishes. In `s11` the toast was in the DOM during a live race. It sits at the top over the
position and lap row for 2.6 s and plays the toast sound. **Fix**: hold `announce` until `!session.live` (it is shown on the results or menus).

## What works well (do not break)
- Cache-first worker with checked installs. Offline boot and a full race from cache: smoke and the own run both passed, 0 requests besides sw.js.
  Updates arrive whole and switch on at the next start. The boot guard catches a missing module in 0.5 s. The modulepreload block is current.
- No leaks over 12 mixed races, garage visits and a 30-minute attract race: GPU counts plateau, listeners and timers are constant, the heap levels off.
- Hot paths allocate 0.4–2.1 KB per frame in total. HUD and loop are not visible in the profile.
- Hidden tab, mid-race context loss, rotation and resize storms (single view and versus): all clean, with correct restores.
- Every rapid-tap burst lands exactly once. System Back is integrated: pause sheet in a race, it never leaves the app from home.
- The save system:
  - every corruption case recovers with the right toast, and a newer schema is left untouched;
  - quota and blocked storage keep the game playable;
  - the export/import round trip is exact, accepts wrapped text and clears the old PB ghosts.
- The manifest is installable (no CDP errors). The maskable icon is safe-zone clean, and the apple-touch-icon is 180 px RGB.
