# final-ui — handoff note (final-round fixer, ui area: src/ui/**, styles/**, tests/ui/**)
STATUS: COMPLETE 2026-12-18. R1-UI-08, R3-SE-04, -06, -07, -08 fixed; R3-SE-02 was already fixed on the meta / core side
(the UI compare matched); its remaining UI gap (Daily "V" badges) fixed and locked by a test. One more bug found while
re-running R3-SE-04 and fixed: the Daily Edge / Rush stamp said "no medal" after a gold.
- `node --test tests/ui/final-ui.test.mjs` → 8 / 8; 7 of them fail on the pre-fix files (a HEAD copy, since deleted, with
  export shims that keep the old behaviour); the medal sweep passes there too (meta / core had already moved).
- `node --test tests/ui/` → 105 / 105. `node --test tests/` → 497 / 497 (5 m 25 s).
- tools/preview/ui.html?showroom=fake at 390×844 and 844×390: selfcheck 39 / 39, modecheck 97 / 97, audit 180 visits
  0 small / hscroll / clipped (portrait: 1 ellipsis, the harness's long test name), maudit 264 visits 0 errors / small /
  hscroll / clipped / halves (portrait: the same name twice), both ways.
- `node tools/build-sw-list.mjs` re-run (content sums only, no file added): 207 files, version 8896b8cbedae, --check OK.
- `node tools/smoke.mjs --all` → SMOKE OK (boot / career / reload, offline 207 / 207 precached, ?shot=1 byte-identical).

## Repro first, then after (real app: /tmp/fui/drive.py, private server, shot.py's lock; "before" = /tmp/fui/site-before, rebuilt by /tmp/fui/mksite.py)
- R1-UI-08 (ranked.js `standingsRows`): before, races 1, rating 1045: "18 Pip Tamsin 1,097", "20 Hollis Pike 1,023",
  "? Player Placing" (19 missing). After: drivers 1..24 without a gap, player last "?" / violet "?" / "Placing", no
  to-go tag (after_stand2.png looked at). Placed (races 5): "18 … Next: 53 to go", "19 Player 1,045" as before.
- R3-SE-02: /tmp/vlv/dailyui.mjs → all four agree on all 5 days (gold 3/3/3/3/3). meta's tables carry the half-ms margin
  (final-meta `lapLimit`), so the UI's plain `medalOf` already agreed. Changes: results lap badges call `medalOf`
  (`lapBadgeTier`, no second copy of the compare); `runMedals`: a Daily is judged without the payload's Volt (plansModes
  adds gold × 0.97; the Daily HUD has volt 0, the Daily pays no Volt): a lap under 0.97 × gold read "V" on the lap list.
- Daily stamp (results.js `soloTierOf`): Daily Rush 2026-12-17, 12 passes, gold. Before: "CARS PASSED · NO MEDAL, Bronze
  at 10 · 1 short" over a GOLD Daily panel and +1,230 coins (`breakdown.tier` is the career-threshold tier, 0 on a Daily).
  After: stamp G "CARS PASSED · GOLD, Top tier reached" (after2_daily390.png). `nextTargetText` never says "n short" /
  "to find" of a mark the value already reaches.
- R3-SE-04 (results.js `captionParts`, components.css): before, 390: "Daily · Thu 17 Dec · Overtake Rush" 265 px in 252
  (cut "OVERTAKE R…"); 360: Rush, TA, Elimination cut; 320: all but Race cut. After: the caption breaks only between
  " · " parts, two lines at most: 0 clipped at 390 / 360 / 320 / 844 for all six Daily captions; header 60 → 66 px when
  two lines are needed (after_daily390_head.png, after_daily360.png).
- R3-SE-06 (input.js `canVibrate`): before, hud.html?mode=ELIM&track=T2&until=last: "Blocked call to navigator.vibrate…",
  shot.py exit 1. After: ELIM T2 until=last portrait + landscape, RACE T9 until=finalLap, RACE T9 t=20: exit 0, no error.
- R3-SE-07 (modes.css sticky `.vm-pick`, paint.js, garage.js `holdSwatch` / `holdDelta`): before, Pearl White at
  scrollTop 260: scroll 260 → 72, swatch 661 → 863 (below 844); landscape 260 → 61, swatch below 390; a second pick the
  same. After: portrait swatch 661 → 661, second pick 701 → 701, card visible (sticky); landscape a swatch half under the
  card is put just below it (176 → 217), second pick 312 → 312 (after_paint*.png looked at).
- R3-SE-08 (hud.css): before, "LAST" 32 px in 29 ("LA… 0.10 S"). After: the arrows go while last, "LAST" 45 / 45 px
  (portrait, dpr 2), 39 / 39 (landscape); the closing colour stays on the value (se08_after_*_crop.png looked at).

## Files
src/ui/screens/ranked.js, results.js, garage.js, garage/paint.js, src/ui/hud/timing.js (doc), src/ui/input.js,
styles/components.css, modes.css, hud.css, tests/ui/final-ui.test.mjs (new). Outside: docs/DECISIONS.md (3 lines),
sw-files.js (regenerated, sums only). No src/app, src/meta or src/core edit; no FIX(final-ui) marker needed.

## Deviations
- R3-SE-02 had nothing left to change in the compare itself (meta and core moved first); the Daily Volt handling is
  the UI's, the app's payload is unchanged (it may drop its `volt: gold × 0.97` line; the UI ignores it for a Daily).
- R3-SE-07 keeps the note ("How to get it", "Shown on the car as a preview") inside the sticky card: 102 / 116 px of a
  243 / 337 px panel in landscape / portrait; about two rows of swatches stay visible in landscape.

## Known gaps
- No real phone: sticky-in-scroll and `-webkit-line-clamp` on the caption were checked in Chromium only.
- `navigator.userActivation` is missing in older Safari / Firefox: there the vibrate call is tried as before (no-op).

## Three things most likely to be wrong
1. A pick whose card grows (a note appears) on a short landscape panel can leave the tapped swatch near the bottom edge.
2. A Daily whose commit was skipped (past day) shows tier 0 on the stamp while the value reaches a mark ("Bronze at 10").
3. Header captions with other separators than " · " still wrap only where the browser chooses (none ship today).
