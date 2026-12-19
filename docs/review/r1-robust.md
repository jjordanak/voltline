# Review r1: robustness, performance and PWA

Reviewer run on 2026-12-13. This was a review only. No file under src/, styles/, tests/, index.html, sw.js or the manifest was touched.
The scratch scripts are in `/tmp/vlr2/` (`drv.py` is a Playwright driver that takes the same `/tmp/voltline-browser.lock` as
tools/shot.py, and `s1…s13*.py` are the scenarios). Screenshots are in `/tmp/vlr2/shots/`, and each one cited here was looked at.
Machine: headless Chromium with SwiftShader (software WebGL), so the renderer starts on the lowest step (`software` hint) and runs at about 4 fps.

## What was run
- `node tools/build-sw-list.mjs --check` reported "up to date: 202 files, version 6a48c02d3b16". `node tools/smoke.mjs --offline` gave 10/10 checks ok in 29 s.
  `node --test tests/app/` gave 20/20 passing in 19 s.
- **First load** (fresh context, SW on): ready in 3.6 s on localhost. The page loaded 189 resources, 185 of them JS, 3.35 MB raw. The precache held 202/202 files.
  The context saw **399 requests**: every file was fetched twice. The second load was ready in 2.06 s, all 190 resources from the SW, 0 bytes transferred.
  The static import graph has 163 modules, and its **longest chain is 18 modules** (main → ui → modeScreens → … → core/constants).
  Everything gzips to 1.56 MB. three.js is already minified.
- **Ten quick races in a row** (T1, T2, T3, T5, T6, T8, T10, T11, T4, T7), bot, fast-forward, with forced GC between races:
  geometries 22 → 25…36 → 35 (plateau), textures 31 → 32 (39 at a menu demo), programs 26 → 29…34 (one set per venue), scene objects 56–59,
  DOM 218, event listeners on window/document/#hud constant at 18/3/5, audio nodes 157 per race (stable), JS heap 10.0 → 15.3 MB (+0.1 MB/race
  over the last five). **No leak.** No console error.
- **Title idle, 4 min real time** (434 frames): GPU counts unchanged, DOM 105, heap 10.3 → 11.45 MB.
- **Allocation sampling** during a live 6-car race (T11, 31 frames, 186 sim steps, 512-byte sampling) came to about **1.4 KB per frame for the whole app**.
  The top items were three.js uniform upload and audio one-shots. The hot paths are effectively allocation-free.
- **WebGL context loss** came in three forms: mid-race in the app, in the garage, and on a deterministic `?shot=1` frame. The shot was compared pixel by pixel before and after the restore.
- **Hidden tab** during the countdown and mid-race was simulated by overriding `document.hidden` and dispatching `visibilitychange`.
  **Rotation**: 390×844 → 844×390 → 390×844 mid-race, plus 10 quick resizes.
- **Rapid real touch taps** on: title RACE ×5, HUD pause ×6, Restart ×7, results "First race" ×5, Quit ×6, Back ×8 plus Esc ×3.
  Realistic double taps (150 / 250 / 400 ms) on results "Next" and on the Daily Start.
- **Saves**: newest slot corrupt, both slots corrupt with a good backup, everything corrupt, seven malformed-but-checksummed saves, newer schema,
  settings with wrong types, settings with bad JSON, and garbage in ranked.pending / ghost.* / ghost.rx.order / dailyref / pace.* / ghost.daily.
  **Export/import round trip**: export → reset → preview → import → reload.
- **localStorage full** (filled to 5,242,867 chars) and **blocked** (the getter throws SecurityError): shakedown, career race, Time Attack, settings, ghosts screen.
- **Service worker update flow** with two versions: a copy of the shipped files on a private no-cache server, a "deploy" by editing a module and
  running build-sw-list in the copy, then several reloads in one browser profile.
- **Installability**: CDP `Page.getAppManifest` returned no errors and `Page.getInstallabilityErrors` returned `[]`. All icons are 200 with the right type. The maskable icon was
  checked against the 80 % safe circle (`maskable-check.png`): the car is inside it.
- **Governor**: Node simulation of `createGovernor` with the app's clamped intervals, plus a 150 s paused race in the browser.
- **Console**: the only warnings were SwiftShader's "GPU stall due to ReadPixels" (4× at the first race load, then suppressed). That is driver-specific, not a finding.

## Findings (most severe first)

### 1. MAJOR (app): stale-while-revalidate writes into the version-named cache. An interrupted refresh then hangs the game offline on the splash.
`sw.js:71-76` answers from `voltline-<hash>` and then `cache.put`s whatever the network returns into **the same version-named cache**.
After a deploy, the cache named after v1 therefore holds v2 files: in the update run, `voltline-6a48c02d3b16` contained the v2 `loop.js` and the v2 `sw-files.js`.
If any one refresh fails (flaky mobile network, app closed mid-refresh, or `cache.put` not awaited when the SW is stopped), the cache holds a
mix of versions. Repro (`/tmp/vlr2/s10_mixed.py`):
1. Install v1.
2. Deploy v2, where `loop.js` gains an export that `main.js` imports.
3. Reload while the server fails just `loop.js`.
4. Reload offline.

The page threw "The requested module './loop.js' does not provide an export named 'VL_V2'" and stayed on the spinning splash forever,
with no message (`mixed-offline.png`). A second offline reload was the same. It recovered only on the second online load.
Offline play is a never-cut requirement.
**Fix**: serve cache-first from the versioned cache and never write network responses into it. A new version arrives only through a new
SW install, which caches a complete, consistent set. Optionally fall back to the network for listed files that are missing from the cache.

### 2. MINOR (app): the update path to a new version does not work as documented
- Nothing calls `registration.update()`. In `s9` and `s9b`, three reloads in a row (6–8 s each) made **no request for sw.js**. A new worker installed
  only after an explicit `reg.update()` (`s9b`). In `s10` the browser's own check did happen, on the fourth navigation. So whether and when an update is
  found depends on the browser's irregular checks. An installed PWA that is resumed from the background never navigates, so it may not check at all.
- The boot-time `skip-waiting` (`main.js:285`) was posted to the waiting worker, but the worker **stayed "installed"**: after 6 s (`s9c`), after 58 s
  (`s9e`, while network activity stopped at 1.3 s), and once it worked (`s9f`). The same message posted mid-session activated it in 458 ms (`s9d`).
  So the "switch on at the next start, then reload once on the title" path is unreliable. Because of finding 1, players get the new
  files anyway, one load late, through the v1-named cache.
- **Fix**: call `reg.update()` at boot and on `visibilitychange` → visible. With finding 1 fixed, accept that a waiting worker activates when all
  clients close, or post `skip-waiting` from an idle moment (title screen, no fetches in flight) and keep the one-time reload guard.
  The "Update downloaded" toast was not confirmed: it lasts 2.6 s and my poll came later.

### 3. MINOR (app): network cost. The first visit downloads everything twice, and every launch re-requests every file.
- On the first visit there were 399 requests: the page loads its 189 files, and install re-fetches all 202 with `cache: 'reload'` (`sw.js:34`), which bypasses the HTTP
  cache. That is about 7.4 MB raw (about 3 MB gzip) where about 4 MB would do. `cache: 'no-cache'` gets 304s for files the page has just loaded and
  still avoids stale HTTP-cache entries.
- On every later launch the SWR refresh issued **195 background requests within 1.3 s** of a reload (`s9e` server log). When the HTTP cache has
  been evicted (common on iOS), that is the full 3.35 MB again, on every start. The fix for finding 1 removes this.

### 4. MINOR (app): a module that fails to load leaves the splash spinning with no message
The only error UI (`#fatal`) is driven from `main.js`. When the module graph fails to link, `main.js` never runs: the mixed cache in finding 1,
a 404 for a module, or a browser without import maps (Safari < 16.4) all end the same way. Evidence: `mixed-offline.png`, 12 s and then 10 s, splash only.
**Fix**: a tiny classic script listed in sw-files (index.html has no inline scripts by rule). It shows `#fatal` with "could not start, reload / update
your browser" if `main.js` has not cleared a flag within about 15 s or a module `error` event fires.

### 5. MINOR (app): the race keeps running while the WebGL context is lost
Mid-race `loseContext()`: during 3 s of black screen the sim ran 11.5 → 14.5 s and the race was not paused (`s3_ctxloss.py`, `ctx-lost.png`
shows the HUD over black). The player drives blind. **Fix**: pause on `webglcontextlost` (`ui.pause()`, the same path as a hidden tab). Restore itself
works well (see praise).

### 6. MINOR (render): the governor's "slow device" stall rule cannot fire in the app
`loop.js:54` clamps `realDt` to 0.25 s and passes the clamped value on. `renderer.js:707` feeds it to the governor, whose stall rule needs intervals
**> 250 ms** (`quality.js:35`). Node simulation of a 2.5 fps device from step 0:
- unclamped (the preview harness, as in render-core.md): 0→2→4→6→8 in **20 frames / 8 s**
- with the app's clamp: the same path in **480 frames / 192 s**

From the mobile start step (3), at 8 fps the low tier takes 43 s. **Fix**: the renderer measures its own interval (`performance.now()` between `frame()`
calls) for the governor and `info.fps`. Alternatively the app passes the raw interval alongside the clamped one.

### 7. MINOR (render): while paused, the governor and the fps readout see only idle frames
The session draws a paused race on every 4th rAF (`session.js:458`), but the renderer samples the interval since the previous rAF, which was an idle one.
In the browser, during a 150 s pause, `info.fps` read **60** and `frameMs` read 17, while only 240 frames were actually drawn (about 1.6 fps; `s13`, `paused-gov.png`).
On a 60 Hz phone the governor therefore sees perfect windows and **climbs one step about every 26 s of pause**, to the top in about 3.5 min (simulated). The player
then resumes on a tier the device cannot hold, and stutters until windows pull it down again. The REGRET ban does not apply because the last climb was long ago. The same fix as finding 6 covers it.
Alternatively, `governor.reset()` on pause and resume.

### 8. MINOR (app): the first visit is an 18-deep module waterfall
There is no `modulepreload`. On a cold load the browser discovers the graph one level at a time: index.html → main.js → 18 levels, about 20 round trips.
At a 100 ms mobile RTT that is about 2 s of pure latency before the bytes. Locally the resources finished at 0.7 s and ready came at 3.6 s.
**Fix**: have `tools/build-sw-list.mjs` also write the `<link rel="modulepreload">` list for the static graph into index.html (or a generated
include). That keeps the no-build-step rule.

### 9. POLISH (ui): a burst of taps on a results button falls through to the next screen
Five rapid taps on results "First race" mounted the L1E1 event card under the finger, and the later taps pressed its START. The race started
without the player seeing the card (`s5_rapid.py`). Realistic double taps at 150, 250 and 400 ms on "Next" did **not** fall through, and Daily Start
double-tapped at 120 ms counted one attempt. **Fix**: ignore taps on a freshly mounted screen's primary button for about 250 ms.

### 10. POLISH (meta): import rejects save text that a mail or chat app wrapped
`parseExport` only trims the ends (`store.js:96`). The same export with a newline every 76 chars gives `format` ("not a save"). Base64url
never contains whitespace, so strip all of it before splitting.

### 11. POLISH (render, outside this lens): a car right behind the player sits in front of the chase camera
`rot-portrait2.png` / `rot-landscape.png`: the drafting car #5 fills the lower third of the view. Fade or dither cars inside the near zone of the camera.

### 12. POLISH (app): menus redraw the full race scene at display rate
The attract or parade race renders every rAF behind menus that mostly cover it (the profile screen shows only a strip). Drawing it at half or quarter rate
in menus, as is already done for pause, would save battery where players spend a lot of time.

## What works well (do not break)
- **Context loss and restore**: the `?shot=1` frame after loss and restore matches the frame before it (mean diff 0.65/255, only fx time drift).
  A mid-race restore, and a loss and restore in the garage, both look right with no errors (`ctx-after.png`, `shot-T3-med-b.png`).
- **No leaks** over ten races and the venue changes. GPU counts plateau, listeners are constant, DOM is stable.
- **Hot paths are allocation-light**: double-buffered snapshots, a quantised HUD with change-only DOM writes, and fx/renderer scratch objects add up to about 1.4 KB per frame in total.
- **Save system**: every corruption case recovers with the right toast ("Save repaired", "Backup restored", "Save could not be read").
  A newer schema goes read-only and its slot is left untouched. Malformed checksummed content is repaired and stays playable. Garbage in every
  auxiliary key is ignored. Export/import is exact (0 field differences, 11.8 KB text), and a bad checksum or truncation is rejected. The backup is kept.
- **Storage full**: warns once ("Storage is full"), keeps playing from memory, and writes resume as soon as space is back. **Blocked storage**: memory mode
  with a toast, and the shakedown, Time Attack, settings and ghosts all work.
- **Hidden tab** during the countdown or mid-race: sim time frozen, pause sheet up, audio context suspended, and a clean resume.
- **Rotation and resize** mid-race: renderer buffers and HUD re-lay out correctly (844×390 and back), and 10 quick resizes leave no errors.
- **Rapid tapping**: pause ×6 gives one sheet, Restart ×7 gives one reload, and Quit / Back / Esc storms all end in a consistent state.
- **Offline second load** (smoke) and **installability** (no manifest errors, a maskable icon inside the safe zone, iOS apple-touch-icon 180 RGB).
- `sw-files.js` is current, and optional modules (venues, fx) attach with nothing failing.
