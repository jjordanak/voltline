# review-ui — handoff note (review fixer, ui area: src/ui/**, styles/**, tests/ui/**)
STATUS: R2 COMPLETE 2026-12-13. All 16 items fixed (R2-UI-01…16); none deferred. R1 (26 items) stays done, summary at the end.
- `node --test tests/ui/` → 97 / 97 (new tests/ui/review-r2.test.mjs, 13 tests). `node --test tests/` → 453 / 453 (179 s).
  `node tools/smoke.mjs` → SMOKE OK. `node tools/build-sw-list.mjs` re-run (no file added; sums only) → 208 files, `--check` OK.
- tools/preview/ui.html: `selfcheck()` 39 / 39; `modecheck()` (showroom=fake) 97 / 97 at 390×844 and 844×390; `audit()` 180 screens,
  0 small targets / overflow / clipped both ways, 1 ellipsis in portrait (the harness's 21-letter test name); `maudit()` 264
  screens, 0 errors / small / overflow / clipped / halves both ways (ellipses: the same test name only).
- Real app (index.html?debug=1&nosw=1 through /tmp/rui2/drive.py, the shot.py lock), every finding re-run after the fix:
  Daily TA (2026-12-13) → results Share → name sheet Skip → `ghostLinks.created` = [edbb69b2], `ghostLinksCreated` 1; the link
  pasted back opens "Your own lap … beating it pays nothing" (01). Hub tile "Placement 1 / 5", Season "Peak rating / tier: After
  placement", reward line without the tier (02). L1E2 finish frame LAP 18.83 = lastLap, BEST 18.83 = bestLap; mid-race "BEST 19.03"
  over "Δ −0.08" (03). L1E6: P2 "Out on lap 5", rows Out L5…L1; not driving: P6 "Out on lap 1", the five others "Running" (04).
  L1E5 portrait: chain panel 10–106 px, every child ≤ 100, plate at 115; landscape 112–230, clock at ~357 (05). Divider hold box
  64×44 / 44×64, no overlap with the 6 HUD buttons (06). Fresh save + #g= link: shakedown stamp FINISH / BEST 18.62 (11), results
  "RACE ANA'S LAP" 147/147 px (07), bot ties the 18.377 ghost → "DEAD HEAT — ANA KEEPS IT … level to the millisecond", no medal on
  the stamp or the laps, rewards "Raced for the time only. Wins start to pay coins once ghost challenges are unlocked: finish Lamp
  Light Laps." (12). Garage buys: 'purchase' on the tap, one achievementTier ≥ 0.9 s later (1.9–2.8 s on this loaded machine), no
  'toast' blips (was achievementTier +0 / +1 ms, purchase +9 ms) (08).
  Pause → only 'pause'; Resume → only 'resume' (16). Garage → TA / Settings / Ranked / Career: no car behind the glass; garage and
  hub still frame it (15). Ghosts "Your laps": "Sawhorse Switchback" on two lines, audit clean (10); ranked title on two lines (10).

## What changed, by item (files under src/ui unless noted)
- 01 / 09 one share path: ghosts.js `prepareShare(env, payload, name)` (rename, write the renamed bytes back over the stored PB /
  Daily lap, `noteGhostLinkCreated` + `settleAchievements`) behind `ui.modes.prepareShare` (asks the name first); shareLap, copyCode
  and daily.js `share` use it. `lapIds(payload, name)` = stored id + renamed id: replies find "your 18.960", "· shared" shows, also
  for links shared before the fix. daily.js `dailyLapOf(ui, day)`: only that day's lap is sent.
- 02 home.js `rankedTileSub` ("Placement n / 5"); ranked.js Season hides peak rating / tier and the tier in the reward line.
- 03 hud/view.js `writeDone` on the first finished / knocked-out frame (final lap, best lap, clock); delta label "Δ"; hud.css hides
  the column BEST when the hero is BEST (lone car).
- 04 results.js `rowTime` / `elimOutLap`: "Out on lap N" header, "Running" for cars still racing in a cut-short Elimination, never
  `fmtGap(NaN)`.
- 05 hud.css: portrait Edge panel stacks CHAIN / ×n.n (24 u) / heat bar / label; chain punch 1.15 (own keyframes); landscape keeps
  side by side in a panel that grows to its content (the app's fallback font here is wide: "CHAIN" 44 px, not 33).
- 06 hud.css `.vl-hud__barpause`: 64×44 / 44×64 box, drawn plate (::after) and hold fill (::before) inset to the old 34 px.
- 07 results.js `challengeLabel` ("Race Ana's lap" / "Race the challenge"), `.vl-btn--long` steps a long label to 16 u.
- 08 toast.js `createStingerQueue` + `toasts.cue(name, opts, { first })` (a `first` stinger plays at once when the line is free;
  the rest wait ≥ 900 ms from when the last one really played); `silent` toasts (explain, lock toasts, purchase
  confirmations); garage upgrades / paint / dealer cue their stinger `first`. Rank table moved to labels.js `STINGER_RANK`.
- 10 theme.css `.vl-2l`; ranked title two lines; modes.css `.vm-mylap__track` two lines; components.css every hub tile sub may
  take two lines (landscape after L1E1: "Finish Lamp Light Laps" 30 / 30 px, not cut).
- 11 hud/banners.js `lone` → FINISH / BEST. 12 ghosts.js `ghostVerdict` (dead heat), results.js no medal without a medal table,
  `noCoinsLine` (card's words for a locked ghost run). 13 versus.js `verdictText`. 14 missions.js `swapQuestion` → `ctx.confirm`.
- 15 modeScreens.js `parkedShowroomRect` (below the bottom edge) as the last fallback of `ui.modes.showroomRect()`.
- 16 ui.js `openSheet(n, p, { silent })`, `closeSheet(v, { silent })`; pause / ranked / versus resume and `ui.pause` use them.

## Files outside src/ui, styles, tests/ui
tools/preview/ui-modes.js (FIX(review-ui): modecheck answers the swap confirm, expects Won / Lost for a single race);
docs/DECISIONS.md (4 lines); sw-files.js regenerated (sums only); docs/status/ui-shell.md, ui-garage.md, hud.md
(pointer lines). No src/meta, src/app or src/core edit.

## Deviations
- UI-09 matches a lap by its two possible ids, not by (trackHash, carId, lapMs): replies and the created list carry only ids.
- UI-01's optional meta backstop (sender tag = own) not added: a 16-bit tag collides with a friend 1 in 65,536 (DECISIONS).
- UI-15 parks the car out of view instead of dimming: the no-backdrop screens show the showroom floor.

## Known gaps
- No real phone: the wide fallback font that broke the Edge panel was seen only on this machine; the stacked layout fits both.
- Stinger spacing judged from logs, not by ear. A second burst of toasts (the next two in the queue) sounds its own stinger later.

## Three things most likely to be wrong
1. The Daily share on a day whose stored lap is stale (`dailyLapOf` → null) falls back to the `#d=` result link, as non-TA days do.
2. A cut-short Elimination lists the leader as "Running" too: correct by 01 §13.5, but the winner's row has no time.
3. The parked showroom rect assumes the renderer accepts an off-screen rect (it does today: only fw / fh are clamped).

## R1 (2026-12-13, 26 items, all fixed; 415 / 415 then): Back guard (nav.js), tap guard, reward stingers and sound options,
midnight roll lines, gap words, pending challenge on the shakedown results, driver name + renamed payload, gap tags, versus
divider side, haptics, settings rows, ranked tier marks and placement standings, mode rule lines, lock words, rival intro,
paint reveal, garage guide, hub car slot. Details in docs/DECISIONS.md (review-ui r1 lines).
