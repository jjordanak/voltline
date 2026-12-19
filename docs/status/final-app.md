# Status — final-round fixer, app area (R1-APP-05, R2-APP-13, R3-SE-03, R3-SE-05, R3-SE-12, R3-SE-13)

STATE: COMPLETE 2026-12-14; re-verified 2026-12-18 (see Final runs: no code change needed). Every item was reproduced with the verifier's own script first, fixed at the cause, given a
Node regression test (tests/app/final-app.test.mjs, 9 tests: 8 of them fail on the pre-fix files, checked on a copy),
and re-run with the verifier's script. R3-SE-05 did not reproduce as stated (R2-APP-11 had fixed it); the remaining
loading-window hole of the same queue was real and is fixed. Scripts: /tmp/fapp/*.py (shot.py's lock, private servers
shut down). Every screenshot named here was looked at.

## R1-APP-05 + R3-SE-03 — boot guard box over a working game (src/app/boot.js)
- Repro (verifier's /tmp/vfy-app/s05c_trickle.py, lib/three.core.js trickled over 24 s): before #fatal at 19.1 s, title
  ready under it at 25.0 s, box still on top. After: no box at all, title at 24.4 s (05c-after.png).
- Cause: the 15 s / 4 s-quiet timeout treated "nothing finished for 4 s" as a failure even with a file still arriving,
  and `started()` only set a flag. Fix: two kinds of box. ERROR (module load / link / evaluation error, an early
  same-site error, no ES modules at all: now told at once) stays. STALL (the timeout) is a guess: `started()` hides
  it and un-hides the splash (it is only hidden for a stall). The timeout waits 4 s of silence only when every
  modulepreload and main.js has arrived (resource timing entries, which hold files that arrived before boot.js ran,
  or their load / error events, captured on window); with one still on its way it waits 30 s and says "Voltline is
  still loading … starts by itself". `window.__vlBoot.state()` → '' | 'stall' | 'error' for scripted checks.
- Re-runs: 404 prng.js box 1.5 s, missing export 1.2 s, throwing module 1.1 s, no import map 1.0 s, healthy none
  (/tmp/fapp/s05_fatal.py, s05b). HTTP/2 + gzip 240 kbps: real 5.0 s gap 38.5–43.5 s, ready 44.4 s, no box; 400 kbps
  ready 27.2 s, no box. 40 s stop mid-file (s05d_stall.py): "still loading" at 31.1 s, gone at 40.2 s when main.js
  started, title 40.8 s (05d-stall-box.png, 05d-stall-end.png). Healthy page: 195 preloads, 0 without an entry.
- DECISIONS line (30 s while a file is on its way: a dead connection is reported after 30 s, not 4 s).

## R2-APP-13 + R3-SE-12 — #fps over the mode chip in portrait (index.html)
- Repro: r2 verifier's /tmp/v2app/b4.py: box (193,196) over 'BEAT', 'DAILY', 'PLACEMENT' chips by 3–4 px.
- Fix: portrait top = st + 188u + max(44px, 44u): the chip's own bottom (hud.css `.vh-chip`, inside `.vh-top`) + 4u.
  Landscape (aspect ≥ 23/20, the HUD's 1.15 switch in view.js) keeps min(196px, 45 %). Test evaluates both CSS sums
  for 9 portrait and 5 landscape sizes, with and without a 47 px notch (fails if hud.css moves the chip).
- Re-run b4.py (portrait, landscape, portrait left-handed; career, TA, ghost, Daily, ranked, versus): box at
  (193,232) 191×19 portrait, (647,176) landscape; no control or text hit in any mode. The only "hits" are the two
  full-screen containers `div.vh` and `div.vh-btns` that the probe's `[class*=btn]` selector matches (0,0 390×844).
  Screenshots b4-13-{ranked,ghost,daily,versus}-390.png, -ranked-390-left.png, -ghost-844.png: clear under the chip.

## R3-SE-13 — context lost in the finish hold (src/app/session.js `frame`)
- Repro (b1.py variant D, /tmp/fapp/r13_hold.py): L1E1 and L1E2, lost in the hold: stuck 3.5 s, results only after
  Escape. Cause: the hold counts sim ticks; canStep() is false while lost. Fix: `frame()` presents a live finished,
  unpresented run when the context is lost (the display loop calls frame every rAF). After: results 0.0 s / 0.2 s
  after the loss (r13-career-lost.png), still right after restore, 0 errors. Tests: career + versus.

## R3-SE-05 — update toast over a live race (src/app/session.js `starting`, src/app/main.js)
- Verifier's s04 parts A–C (/tmp/fapp/r05_toast.py, fresh file list): v3 found mid-race → announced 2.2 s, no toast
  (r05-race-after.png); toast 0.4 s after quitting. NOT REPRODUCIBLE: R2-APP-11's menu queue already holds it.
- Same-queue hole found and fixed: while a race was LOADING (Start pressed, veil up) `session.live` was false, so a
  toast showed under the veil into the race start, and a #g= link opened its card there and the HUD closed it
  (never seen). New getter `session.starting` (live stages pending); the queue waits for `live || starting`.
  /tmp/fapp/r05b_loading.py, loadRace slowed 4 s: old build rx 1 during the load, no card ever (r05b-old-after.png);
  new build rx 0 during load and race, card after quitting (r05b-new-after.png). Test (Node).

## Edits outside the area
- None outside src/app, index.html, sw-files.js (regenerated), tests/app. docs/DECISIONS.md: two 2026-12-14 lines.
- tests/app/shell.test.mjs: its boot-guard fake now reports ES module support (boot.js tells a module-less browser
  at once).

## Final runs (2026-12-18, tree as committed in a5baaab; no code changed in this pass; scripts /tmp/fapp2/*.py)
- node --test tests/: 489 tests, 489 pass, 0 fail (5 m 18 s). tests/app: 56/56; final-app.test.mjs 9/9.
- node tools/smoke.mjs --all: SMOKE OK (boot/career/reload, offline 207/207 precached, ?shot=1 byte-identical).
- node tools/build-sw-list.mjs --check: up to date, 207 files, version 0dcd26632c96 (no shipped file added).
- Verifier repros re-run: trickle no box, title 25.5 s (05c-after.png); 404 1.6 s, missing export 1.0 s, throwing
  module 1.4 s, no import map 0.7 s, healthy none; 240 kbps real 4.9 s gap, ready 45.2 s, no box; 400 kbps 28.2 s;
  40 s stop: "still loading" 32.4 s, gone + title 41.0 s (05d-stall-box.png looked at). b4.py portrait and
  landscape: only the two full-screen containers hit, 0 errors (b4-13-ranked-390/-ghost-390/-ranked-844 looked at).
  r13_hold: results 0.2 s after the loss (twice), still after restore. r05_toast: v3 announced mid-race, no toast;
  toast 1.0 s after quitting. r05b_loading: new build rx 0 while loading / racing, card after quitting (looked at).

## Known gaps
- In portrait on short viewports (below about 760 px tall) a centred HUD banner at 30 % (count, GO, FINAL LAP) can
  pass under the right half of the readout for its second or two; the readout is above the HUD (z 60). Not probed.
- Boot: a browser that has modules but no modulepreload waits the 4 s rule as before; a stalled connection that the
  browser never errors is reported after 30 s. Never on a real phone, Safari or a CDN.
- R3-SE-05: a toast shown on a menu less than 2.6 s before Start still lasts into the countdown (all toasts do; ui.js).

## Three things most likely to be wrong
1. The 30 s stall wait is a judgement call; a real network with longer silent gaps would still show the (now
   self-clearing) "still loading" box.
2. The #fps sum mirrors hud.css by hand; the test catches drift, but a new HUD piece below the chip would not be.
3. `session.starting` counts every pending live stage; a loadRace that never settles would hold the queue forever.
