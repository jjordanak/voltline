# Status — review fixer, app area (r1: R1-APP-01 … 10; r2: R2-APP-01 … 13)

STATE: r2 COMPLETE 2026-12-13. All 13 r2 findings reproduced first (Node repro or browser), then fixed; none deferred.
- `node --test tests/app/` → 47 / 47 (new tests/app/review-r2.test.mjs: 9 tests). Full suite and smoke: "Final runs" below.
- `node tools/ref-laps.mjs --check` → 384 values, worst drift 0.00 %. `node tools/build-sw-list.mjs --check` → up to date.
- Browser scripts (shot.py's lock; private site + own server for the SW, shut down): /tmp/rapp2/s_r2.py, s13b_fps.py, s_sw.py,
  s_sw2.py, s_ios.py; Node: /tmp/rapp2/dailyedge2.mjs, ghosttie.mjs. Every screenshot named here was looked at.

## r2 — what changed (files, API) and the evidence
- 01 finish hold — session.js: `pause()` on a DONE run presents the results at once and returns false; `pause()` / `resume()`
  return booleans; `restart()` / `quit()` in the hold present too; getter `finished`. requestPause (HUD) and main.js input
  onPause / pauseLiveRace skip a finished run. FIX(review-app) ui.js `pause()`: no sheet when `app.pauseRace()` is false.
  Repro /tmp/r2audit/finishpause.mjs: results 0 → 1 after pause / restart / quit (+490 kept once). Browser: L1E1 to DONE,
  Escape → results screen, no pause sheet (r2-01-escape-hold.png). Test: versus race in the hold reaches versusResult.
- 02 lost context — `canStep()` also needs `!renderer.info.contextLost`; Resume while lost keeps the race paused, toast
  "Restoring graphics", resumes after the first frame drawn on the restored context (cancelled by pausing again); main.js
  pauses a race that goes live while lost (onLive) and a live unpaused race on `webglcontextrestored`. Browser case A: sim
  −3.0 → −3.0 over 4 s, paused, stays paused after restore, Resume runs it; case B: 3.917 → 3.917 for 3 s after Resume
  while lost, then runs (frames 151 → 152 → 160) after restore (was −2.93 → 1.08 and 7.82 → 10.88 blind).
- 03 Daily EDGE ref — new src/app/edgeRef.js (`edgeRefRun`, `medianScore`, `createEdgeRefJob`, `edgeRefScore`, `EDGE_REF_RULES`),
  used by tools/ref-laps.mjs (career, unchanged values) and plansModes.js (`dailyRefFor`, new `dailyRefStep`,
  `DAILY_EDGE_RUNS` 11; stored block `v: 2`); session.dailyRef computes one REF run per timer turn. 8 Edge days × 16 seeds
  (dailyedge2.mjs): gold at skill 0.9 11/7/5/6/4/3/10/6 (was 7/0/0/3/2/1/3/0); new score 0.80–0.95 of the old. Warm
  cost of a day's whole block 350–530 ms here, in slices. DECISIONS line added.
- 04 hashchange — main.js listens for `hashchange` (only #g= / #d=), via new src/app/menuQueue.js `createMenuQueue`: at once
  on a menu, held during a live race, opened at the first menu screen that is not the results. Browser: hub rx 0 → 1, card
  open, fragment stripped (r2-04-hub-card.png); during L1E2 rx 0 and no sheet, after quitting rx 1 and the card (r2-04-*).
- 05 ghost HUD — plansModes.js ghostPlan passes no `pb` (TA / Daily TA pass only the player's own best). Test.
- 06 tie rule — ghosts.js `beatenBy` compares whole ms with the ghost's `lapMs` (ghostOutcome's rule). ghosttie.mjs: bot ties
  18.376895 vs 18.377 (T1) and 22.664952 vs 22.665 (T2): no banner, result not beaten: AGREE. Unit test.
- 07 icons — manifest: icon-192 / icon-512 each as "any" and "maskable"; maskable-*.png deleted; render-icons.sh quantises
  to 256 colours (Pillow median cut + k-means; libimagequant left stray pixels, octree banded), run for real:
  192: 46,951 → 17,565 B, 512: 234,133 → 64,966 B, apple-touch unchanged (byte-identical re-render, RGB). build-sw-list:
  icons only the manifest names are not precached (`collect().manifestIcons`). First visit 208 files / 1.73 MB gzip →
  206 / 1.19 MB (icons 605 → 60 KB). shell.test: no copies, maskable reuse, apple RGB, 512 not listed.
- 08 storage — main.js asks `navigator.storage.persist()` once per launch after the first presented race (`voltline.persistask`,
  a refusal re-asked after 7 days); `app.storageNote()` + FIX(review-app) profile.js line next to Export in an iOS browser
  tab. Browser: persistask `{granted:false}` written (headless Chromium refuses); iOS UA → note shown (r2-08-ios-profile.png).
- 09 SW navigations — sw.js `isAppPage`: index.html only for the scope root and unlisted top-level paths without an extension
  other than .html. Private site with the SW on: tools/preview/hud.html and docs/SPEC.md load themselves, 0 404s; offline
  second load ready in 6.5 s. Test (fails on the old rule: checked on a scratch copy).
- 10 governor step — `voltline.qstep` per screen bucket after a live race ≥ 15 sim s in auto (not versus split, ?q, ?shot),
  `startStep` at boot, cleared on a fixed quality. Browser: stored `{"840x400@1":8}`; with 5 stored, boot info.step 5 (med).
- 11 update toast — announce goes through menuQueue (results count). Private site: v2 found during a quick T3 race → state
  announced, no toast; `.vl-toast.is-in` "Update downloaded" 0.86 s after the hub (r2-11-race.png; SwiftShader's screenshot is
  slower than the 2.6 s toast, so the DOM is the evidence there). Unit test of the queue.
- 12 failed load — session.js `loadFailed`: HUD hidden, stale run dropped (the renderer had unloaded it), a live failure re-applies
  the backdrop (demo) once; a failed demo does not retry. loadfail.mjs: hud shown false (was 4 cars). Test.
- 13 frame rate — index.html `#fps` at the right edge `min(196px, 45%)` down, only with `html.vl-live` (main.js). Overlap
  probe 390×844 / 844×390, right- and left-handed: no control or text hit (before: both lane buttons by 7 px); hidden on the hub.

## Edits outside the area (all marked FIX(review-app))
- src/ui/ui.js `pause()` one line (01). src/ui/screens/profile.js one note line (08). r1's renderer.js line stays.
- docs/DECISIONS.md: four 2026-12-13 "review-app r2" lines.

## Final runs (2026-12-13, after the last edit)
- `node --test tests/` → 470 tests, 470 pass, 0 fail (180 s). `node --test tests/ui/` → 97 / 97 (ui.js, profile.js edits).
- `node tools/smoke.mjs --all` → SMOKE OK, exit 0: 41 checks ok, 0 FAIL (first session, offline second load from a 207-file
  precache, `?shot=1` byte-identical twice). A first attempt was cut by my own 900 s `timeout` under another fixer's suite.
- `node tools/build-sw-list.mjs --check` → up to date (207 files, 195 modules preloaded; the audio fixer was still editing
  shipped files, so re-run it before release).

## Known gaps
- R2-APP-01 is meant to ship with R2-AUDIO-02 (finish-fanfare guard per race, audio fixer): not done here; this fix removes
  its usual trigger. Versus split-screen #fps placement not probed (no scripted versus READY in the probe).
- Daily EDGE skill 0.75 still gets no tier on 1–9 of 16 per day: tier factors are meta's (R2-META-04 ran before this landed).
- Never on a real phone, Safari or a CDN; the iOS note was checked with a spoofed UA only; persist() was only refused.

## Three things most likely to be wrong
1. Resume while the context is lost waits silently after its toast; if a browser never restores, the player must press pause.
2. The `min(196px, 45%)` #fps spot assumes the HUD's top block ends above 196 px on every portrait phone and mode.
3. The 11-run Daily EDGE median is noisier than the career's 41 (about ±2 % of a REF score day to day).

## r1 (R1-APP-01 … 10, done 2026-12-13), in short
Cache-first sw.js with checked installs (sums, `?v=` retry, all-or-nothing cache); swupdate.js update flow (boot / visible
checks, idle apply on the title within 30 s, else toast); build-sw-list writes sums and index.html's modulepreload block;
boot.js guard (#fatal on a module error or a stalled start); `?today=` only with debug / shot, on a sandbox; Reduce motion /
flashing reach views and fx live; webglcontextlost pauses; Daily results caption; menus drawn at ≤ 30 fps.
