# Review r2: triage (lead, 2026-12-13)

Input: the seven r2 reviews (racing, ux, visual, robust, progression, audit, audio) with 54 findings.
Result: **50 items** in six owner buckets: 5 major, 25 minor and 20 polish. One finding was merged into another, one was split between two buckets, and three were dropped. Half of a fourth was also dropped. All of these are listed at the end.
Each item belongs to the area where its fix goes, which is not always the area the lens guessed.
The reviewers wrote scratch repro scripts under /tmp (vlr2, r2ux, vr2v, vlr3, vlp2, r2audit, r2a). They are not in the repo. If one is gone, the "by hand" line or the URL in the same item still reproduces the problem.

## Rules for every fixer
- SPEC.md still binds you: no build step, `src/core` determinism (no `Math.sin`/`Math.random` and so on), `src/render` never mutates state, and no git writes.
- If you change a rule another engineer could trip over, add a dated DECISIONS line. That includes any rule or table printed in 01, 02 or 03. R2-CORE-01, R2-META-01, R2-META-02, R2-META-04 and R2-APP-03 each need one.
- Before handing off:
  - Run `node --test tests/`. At review time it gave 422/422, and the full suite takes about 281 s on this machine, so run your area's `tests/<area>/` while you work and the full suite once at the end.
  - Run `node tools/build-sw-list.mjs --check` if you add, move or delete shipped files (R2-APP-07 does).
  - Run `node tools/ref-laps.mjs --check` (0.00 %) if you touch core or AI.
  - Update your module's status note.
- Use `tools/shot.py` for browser work, one browser at a time. **Never `pkill -f tools/shot.py`**: it kills other engineers' runs.
- When an item names a file outside your area, make only that small change. Mark it `FIX(<area>)` and list it in your status note.

## Order and coupling between items
1. **R2-CORE-01** (time margins from the road) changes duel margin stars, so it lands before the meta balance pass **R2-META-02** / **R2-META-03**. Re-measure L6B star 3 after it lands.
2. **R2-META-01**, **R2-META-02** and **R2-META-03** are one meta balance pass, run on the same simulated careers. Keep 02 §6.4's typical career length (about 7.8 h to champion).
3. **R2-APP-03** (Daily EDGE ref) lands before **R2-META-04**, which re-measures gold rates on every weekday.
4. **R2-APP-01** (a finished run cannot be paused) ships with **R2-AUDIO-02** (finish-fanfare guard per race).
5. **R2-UI-01** (Daily share records the link) and **R2-UI-09** (renamed lap matches the stored lap) use one shared share helper. Do them together.
6. **R2-APP-06** (tie rule for the ghost banner) and **R2-UI-12** (tie wording on results) land together, so the banner, the stinger and the result agree. **R2-AUDIO-01** touches the same `ghost.beaten` moment, so check all three together.
7. **R2-RENDER-05** (governor display beat) lands before **R2-APP-10** (remember the step). Otherwise a session in low-power mode would make the app remember the lowest step.
8. **R2-UI-08** (toast stingers) and **R2-UI-16** (pause and resume sounds) both change UI sound calls. Give them to the same fixer.

---

## core (2)

### R2-CORE-01 · major · Cars cut off at the finish get a pace-extrapolated time, so duel margin stars and results gaps disagree with the race
- Lenses: racing. Files: src/core/sim/modes.js (estimateFinish / conclude), src/core/sim/result.js (margin).
- Repro: `node /tmp/vlr2/margin_chk.mjs` runs L6B on seeds 4–8 with an AI stand-in at skill 0.97 as the player.
  - Real crossing gap: `V=1 node /tmp/vlr2/margin.mjs L6B,L3B 0.97 10`. It runs the same race on after the player's finish by clearing the humans flag.
  - The HUD's gap at the line: `node /tmp/vlr2/margin_hud.mjs`.
  - Gaps out of order: `node /tmp/vlr2/order.mjs` and `node /tmp/vlr2/rows.mjs 3`.
  - By hand: `node tools/sim-race.mjs --event L6B --human 0.97 --seed 4`, then compare `marginToNext` with `gapLeader` at the player's finish.
- Expected: 01 §13.1 says "gaps shown on the HUD and all time margins are differences of passing times at the same checkpoint or at the line".
  The winner's `marginToNext` feeds the "win + margin ≥ X s" stars of L1B, L3B, L4B and L6B and the photoFinishes stat, and it should match the gap on the road. Results gaps should rise with the classification.
- Actual: when the player finishes, every car still running gets `totalTime = tEnd + remaining / (L / lastLap)`. 01 writes that extrapolation only for a human cut off by the timeout.
  - On T11 (L6B, Cas) it under-reads the margin by 0.49–0.88 s in 10 of 10 seeds. `marginToNext` reads 2.49–2.69 s while Cas really crossed 3.05–3.31 s behind, so the player misses star 3 ("win + margin ≥ 3.0 s"). This happens in 9 of 20 L6B seeds.
  - Over L1B/L3B/L4B/L6B × 20 seeds the error runs from −0.68 s (p10) to +0.48 s (p90). The checkpoint gap `gapLeader` stayed within 0.04–0.36 s of the real gap.
  - Gaps came out in the wrong order in 3 of 144 races. In L1E8, P5 tomas at 150.38 is listed above P6 benny at 149.14. On the results screen, 1 of 108 races shows "P5 Benny Quill +6.67" above "P6 Ines Calloway +6.66".
- Fix:
  - Set each cut-off car's time to the leader's line time plus its gap at the latest common checkpoint. `gapLeader` already computes that gap. `margin()` then reads the road.
  - Clamp cut-off times so they never decrease down the classification.
  - Keep the ELIM runner-up estimate and 01's timeout extrapolation for a human who is cut off, both as designed.
  - Fallback if checkpoint gaps are too coarse on long laps: in a duel, keep stepping until the runner-up crosses (at most about 6 s) before DONE.
  - Follow sim.md's SIM_VERSION rule. Solo REF runs do not change, so `ref-laps --check` stays at 0.00 %. Add a DECISIONS line.

### R2-CORE-02 · minor · A car stopped inside a lane-change zone: AI cars freeze half-way through a lane change, or queue with a free lane beside them, until the marshal ghosts it
- Lenses: racing. Files: src/core/ai/lanes.js, src/core/ai/relations.js, src/core/ai/forward.js.
- Repro: `node /tmp/vlr2/zonestop.mjs T1` (also T6 and T3). The player brakes to a stop at 25 / 45 / 65 % of the longest zone's start window, from 3 grid slots × 4 seeds.
  - Trace: `node /tmp/vlr2/zonestop2.mjs T1 1 4 0.25`.
  - Browser: quick race on T1 with `__vl.setBot(true)` to about 10 s, then `setBot(false)` so the car stops in the zone at 297–432 m (/tmp/vlr2/shots/m2_far.png).
- Expected: with 40–100 m of start window left and an empty lane beside it, an AI car changes lanes around a stopped car. R1-CORE-02 gave a stopped car's lane a 5 s cost for this. A lane change, once started, finishes. No car stands still across two lanes.
- Actual: an AI starts a change while closing on the braking car, then stops 4–5 m behind it with `lc.state` CHANGING at v = 0.
  A change advances by distance, so it never finishes, and the car behind in the target lane waits on that lane claim. Other AI cars queue in the stopped car's lane.
  - An AI sat in CHANGING below 0.5 m/s for more than 1 s in 12/36 runs on T1, 9/36 on T6 and 10/36 on T3 (longest 4.0 s).
  - The queues ended only when the marshal ghosted the stopped car, 2.2–6.0 s after the stop.
  - In the trace, wren shows `CHANGING1` at v = 0 for 3.4 s and dot waits on wren's claim, until "marshal player" at 33.86 s.
- Fix: the AI does not start a change (and drops one that is still only armed) if its 18 m cannot finish before the car reaches braking distance of a slowing or stopped lead car in its current lane.
  Apply the stopped-car lane cost inside the zone the AI is already in, not only before the next zone window. Keep 01's zone rule (no changes outside zones) and the marshal rule. Solo REF laps must not move (`ref-laps --check` 0.00 %).

## meta (5)

### R2-META-01 · major · Ranked AI cars copy the mean upgrade level, so a Motor 6 + Tires 6 car races level-2 AI and rates 200–320 points higher than the same driver in a uniform car
- Lenses: progression. Files: src/meta/ranked.js (rankedCard `aiLevel`, rankedRaceConfig), src/meta/stats.js (PR, optional).
- Repro: `node /tmp/vlp2/rankgarage.mjs 0.8 30` (also 0.7 and 0.9). It plays two saves with the same skill: Nib at uniform [2,2,2,2,2,2] against [6,6,0,0,0,0], 30 ranked races each through the real session. REF laps: `node /tmp/vlp2/lapcmp.mjs`.
- Expected: 02 §6.2.6 says "Rating must measure driving, not the garage", and 03 §3.8 says "Uneven upgrades do not help". The same driver should land at the same rating whatever the build.
- Actual: `aiLevel = meanLevel(levels)`, and every AI car gets `effectiveStatsFor(car, aiLevel)`.
  - The focused build laps like a uniform level-4 car but meets level-2 opponents. On T1 it laps 17.301 s, against 17.829 s for uniform 2 and 17.258 s for uniform 4. On T3: 25.533, 26.483 and 25.367 s.
  - Mean rating over the last 10 races, uniform against focused: 1205 vs 1400 at skill 0.7, 1333 vs 1554 at 0.8, and 1441 vs 1760 at 0.9.
  - PR misreads the build too: 221, against 217 for uniform 2 and 234 for uniform 4.
- Fix: give each ranked AI car the player's exact six levels (`effectiveStatsFor` already accepts the six-level array). This keeps 02 §6.2.6's intent but replaces its literal "uniform level", so add a DECISIONS line.
  If the ranked card prints an opponent level, update that line. Re-run rankgarage.mjs: the two builds should end within about 30 points.
  Also re-run the 50-race ladder: skill 0.6 / 0.85 / 1.0 should still give about 960 / 1350 / 1630.
  Optional, in the same pass: weight Motor and Tires in PR by their lap value. PR feeds the Rec. PR gauge and the Underdog achievement, so re-check the gauges against the balance table afterwards.

### R2-META-02 · major · Sable (L4B) is a wall no upgrade or tuning gets past: she is harder than rival 5 and the Champion at every skill below 0.85, and L2B and L6E3 do the same to weaker players
- Lenses: progression. Files: src/meta/data/career.js, tools/balance.mjs (new checks).
- Repro: `node /tmp/vlp2/duels.mjs L4B,L5B,L6B 0.65,0.70,0.75,0.80,0.85 16 max` (tools/balance.mjs simulate with the player's car maxed at level 6).
  - Real session: `node /tmp/vlp2/tunedduel.mjs 0.8 8` and `node /tmp/vlp2/sessduel.mjs L2B nib 6 0.65,0.70,0.75 12`.
  - Whole career of a weak player: `node /tmp/vlp2/career.mjs weak 30 60`.
- Expected: rivals get harder with the rival number. 02 §6.1 says losing funds the upgrades that close the gap. 02 §6.4 says a struggling player can afford to be over-levelled. The rule-15 upgrade hint offers a way forward.
- Actual: L4B runs Anvil at level 6 (the maximum), skill 1.00 and magnet +3.
  - Maxed Skitter (PR 294, while the card shows Rec. PR 284): 0/16 wins at skill 0.65–0.75, 1/24 at 0.80, 10/24 at 0.84 and 19/24 at 0.86.
  - For comparison, L5B with Glint 6 gives 5/16 at 0.80, and L6B with Arclight 6 gives 12/16.
  - Tuning does not help: gear ±2 and magnet ±3 give 0–2 wins of 8.
  - L2B with Nib 6 gives 1/12 at skill 0.65–0.70. L6E3 with Skitter 6 passes 1/12 at 0.80.
  - Weak career: Sable took 23 attempts over 10 days, with PR stuck at 294 while coins grew from 21,950 to 44,640. The Champion fell at 18.3 h; 02's struggling player gets there in 13.2 h.
- Fix:
  - Lower L4B (skill about 0.90–0.92, or level 5 with magnet 2) until a maxed Skitter at skill 0.80 wins about 30 % of the time, as at L5B.
  - New rule for every event whose AI is at level 6: its skill stays at or below the league's typical skill, so upgrades can still answer it. Apply the rule to L2B and L6E3.
  - Add two tools/balance.mjs checks:
    - A maxed main car at (typical skill − 0.05) wins at least 15 % of every racing event.
    - At a fixed skill, duel win rates do not rise with the rival index.
  - Keep R1-META-01's typical duel tries (5/2/5/3/1/3). Add a DECISIONS line for the new level-6 rule.

### R2-META-03 · minor · League 4's regular events are walkovers for the typical player, because the class B car is maxed before L4E1
- Lenses: progression. Files: src/meta/data/career.js, tools/balance.mjs, docs/status/balance-table.md.
- Repro: `node /tmp/vlp2/career.mjs typical 30 60`, then `node /tmp/vlp2/analyze.mjs /tmp/vlp2/career-typical.json`, then `node /tmp/vlp2/evwin.mjs L4E1,L4E4,L4E6,L4E7,L4E8 0.78,0.84 12 max`.
- Expected: the typical player wins 45–75 % of regular events. The balance table claims 63–69 % for League 4.
- Actual:
  - Real income maxes the Skitter (PR 294) during League 3: the typical career has earned 39,120 coins by League 4, where the 02 model gives 26,241.
  - The balance table was measured with a funded garage at mean level 4.8–5.5 (PR 281–287).
  - L4E1–E8 were all passed at the first try, with 23 of 24 stars on first tries. With Skitter 6 at skill 0.84: L4E1 12/12 wins, L4E4 12/12, L4E6 9/12, L4E8 8/12.
  - League 4 took 52 min (02: 67) and then hit the Sable wall, so difficulty inside the league runs backwards.
- Fix: build the balance garage from the income a simulated career really earns by each league. Then raise the AI skill of L4E1, E4 and E6 (and their level, where it is below 6) against a Skitter 6 garage until they land in the 45–75 % band.
  Regenerate docs/status/balance-table.md. Do this in the same pass as R2-META-02.

### R2-META-04 · minor · Daily TA tiers are far harder than every other weekday: TA days never reach gold, while RUSH days give gold to the weakest player
- Lenses: progression. The EDGE half of this finding moved to R2-APP-03.
- Files: src/meta/data/missions.js (`DAILY_TA_FACTORS`), src/meta/daily.js, docs/DECISIONS.md.
- Repro: `node /tmp/vlp2/dailyta.mjs` (TA). `node /tmp/vlp2/dailymode.mjs <Thursdays> 0.6,0.7` (RUSH). For the best tier per weekday, use the three career JSONs from `node /tmp/vlp2/career.mjs weak|typical|strong 30 60`.
- Expected: the Daily rewards driving on a comparable scale every day, and 03 §6.2 puts every mode on 1,000 = REF. At the same skill, tier rates should be roughly similar across weekdays.
- Actual: 02 §8.3 sets TA gold at 1.00 × PL in a level-3 loaner, so gold needs a REF-equal lap with no garage help. In career TA an upgraded car beats the L0 par, which is why the typical player gets 14 golds there.
  - Over three careers there were 0 TA golds in 17 TA days. The typical player got 4 bronze and 2 silver after 3 tries a day.
  - In single tries, skill 0.9 gives bronze and skill 1.0 gives silver.
  - RACE, ELIM and RUSH give gold at much lower skill. The weak player got 3 gold and 3 silver on RUSH days, and the typical player 3 gold of 4 on ELIM days.
  - At EM 3.5 a gold day pays 1,230 coins and a bronze day 350.
- Fix (lead ruling on 02 §8.3, as SPEC §1.3 allows):
  - Ease the Daily TA factors, starting from 1.09 / 1.045 / 1.015 × PL. Tune them until the typical profile's TA gold rate is within about 2× of its RACE/ELIM gold rate.
  - Career TA medals (`MEDAL_FACTORS`) do not change.
  - After R2-APP-03 lands, re-measure every weekday at skill 0.6 / 0.75 / 0.9. Tighten `RUSH_TIER_FACTORS` only if RUSH stays outside the 2× band.
  - Add a DECISIONS line. The new numbers need a human playtest.

### R2-META-05 · polish · Import accepts a save whose calendar is far in the future, and keeps control characters in the profile name
- Lenses: audit. Files: src/meta/store.js, src/meta/save.js, src/meta/shop.js (setProfileName).
- Repro: `node /tmp/r2audit/importclock.mjs` exports a save with `clock.day` '2099-01-01' and profile name '‮evil\u0000name', imports it with `createStore(...).importApply`, then runs rollDay and missionsView for 2026-12-13.
- Expected: a `clock.day` far ahead of the device date is repaired, or at least flagged in the import preview. The profile name gets the same control-character cleanup as link names.
- Actual: `clock.day` stays 2099-01-01, and rollDay reports `clockBack: true`. Missions show 0 available, and the streak and dated rewards wait until 2099.
  This is the R1-APP-02 damage arriving by another door: a save exported from a `?debug=1&today=` sandbox or from a device with the wrong date. U+202E and NUL survive in `profile.name`.
- Fix: in normaliseSave / importPreview (today is passed in), clamp a `clock.day` more than one day ahead of today to today, and say so in the preview. Apply the codec's safeName (from R1-CORE-05) to `profile.name` in repair and in setProfileName.

## render (7)

### R2-RENDER-01 · major · The near-camera fade turns nearby cars into big neon translucent slabs in about a third of race frames, and split-screen gets no fade at all
- Lenses: visual, robust (robust's split-screen finding is merged here). Files: src/render/cameras.js (`nearCameraFade`, `CAM_FADE`), src/render/renderer.js (606–623).
- Repro: `python3 tools/shot.py 'index.html?shot=1&nosw=1&track=T7&t=18.7&cam=far&q=high' --wait-ready` at 390×844, and the same with cam=chase.
  Frames: /tmp/vr2v/u_T7far.png, u_T7chase.png, T8_p_2edge.png and the crop c_T2edge_pink.png. Versus: `/tmp/vlr3/s13_versus.py`, frame /tmp/vlr3/shots/s13-landscape.png.
- Expected: a car near the chase or far camera stays solid (the frame edge crops it) unless it actually hides the player's car. A faded car is a faint ghost. In versus, each player's view fades a rival right behind that player, as the single view does.
- Actual:
  - Any car closer to the camera than 0.72 × the player's distance becomes a flat, saturated M_HOLO box (LOD1, additive, gain 0.4). This happens even when it is in another lane and nowhere near the player's car on screen.
  - It shows in 16 of 51 chase, far and boost frames, across T1, T2, T3, T7, T8, T10 and T11 in both orientations.
  - The re-slot hologram uses the same LOD1 additive material and reads as a flat magenta box on every layout.
  - The fade runs only when `nViews === 1`, so in versus P2's pink car fills the lower centre of P1's half.
- Fix:
  - (1) Fade a car only when its projected screen box overlaps the projected box of the view's own car. The alternative is to drop the distance test and keep only the sight-line rule.
  - (2) Draw the camera fade with the real material at a dithered alpha of about 0.35, or with M_HOLO on LOD0 at gain 0.15 or less. Do not use LOD1 additive at 0.4.
  - (3) Decide the fade per view, and set each car's fade state just before that view's render pass (only flags change between the two passes), so versus gets it too.
  - Optional: let the re-slot hologram use LOD0 so it keeps the car's shape.
  - Keep R1-RENDER-11's intent: nothing solid hides the player's car.

### R2-RENDER-02 · major · The deslot camera loses the car behind the track's own barrier or deck, or leaves it a speck
- Lenses: visual. Files: src/render/cameras.js (onDeslot at 719–733, deslot framing at about 821–852).
- Repro: `/tmp/vr2v/deslot2.sh T8 46` and `/tmp/vr2v/deslot2.sh T6 15`. Each loads `?shot=1&track=T8&t=46&cam=chase&q=high`, holds the focus car flat out with boost until it deslots, renders at 20 fps, and probes the camera and the car's projection.
  Frames: T6_p_8tumble.png, T8_p_8tumble.png, T9_p_7deslot.png, T11_p_8tumble.png.
- Expected: 04 §9.4: the deslot shot shows the car flipping and tumbling, large enough to read.
- Actual:
  - The look-at puts the car at screen centre, but the barrier or deck edge hides it. On T8 at t 48.8–49.1, the car is at NDC (0.00, 0.03) and 0.5–1.1 m below the road, and the camera is 6.1 m up and 35–41 m away. Nothing of the car is visible.
  - In other deslots the camera stays about 9 m behind the deslot point while the car flies 40–80 m on, so the car ends up 10–12 px wide.
  - Of 14 deslots filmed, 4 show no car at about 0.8 s, and 2 more show it as a speck.
- Fix: in the deslot branch, run the existing `sightClear` on the camera-to-car line every frame, and raise the camera (or move it to the car's side of the deck) until the line is clear.
  Set the FOV from distance as trackside does (`2·atan(6/dist)`, clamped), so the car keeps about a quarter of the frame width. Keep the flip, tumble and re-slot beam sequence, which reviewers praised.

### R2-RENDER-03 · minor · Slide smoke is cut by the road into hard-edged stacked bands
- Lenses: visual. Files: src/render/fx/emitters.js (smokePuff at 137–145), src/render/fx/particles.js (166), src/render/fx/shaders.js (`PARTICLE_ALPHA_FRAG`).
- Repro: `python3 tools/shot.py 'index.html?shot=1&nosw=1&track=T8&t=42.7&cam=far&q=low' --wait-ready` at 844×390: look at the lower left, behind the player. q=high shows the same. Crops: /tmp/vr2v/c_T8low.png, c_T3puffs.png, and the isolation run c_iso2.png.
- Expected: soft, round smoke puffs trailing a sliding car.
- Actual: the smoke shows as stair-stepped, flat-coloured rectangles on the road. In deslot shots it becomes stacked purple, blue or brown blocks over the lower third of the frame, and in trackside cuts large coloured clouds.
  Hiding only the alpha particle material removes the bands. The low tier has no reflection pass and still shows them.
- Fix: puffs spawn 0.1 m above the road, grow from 0.9 to 2.8 m and rise at only 0.6 m/s. Their camera-facing quads dip into the road, and the depth test clips them along a straight line.
  Keep each puff's centre at least 0.55 × its current size above the road (spawn higher and rise as it grows), and/or fade alpha by height above the road in the fragment shader.

### R2-RENDER-04 · minor · Some trackside cuts film the track from below, or past its own supports and props
- Lenses: visual. Files: src/render/cameras.js (`sightClear` at 441, and the trackside site choice).
- Repro:
  - `/tmp/vr2v/track.sh T3 390x844 p`, step 6 (trackside at t 14.72).
  - `/tmp/vr2v/tsweep.sh T10`, cut 8 (t 25.4).
  - `/tmp/vr2v/track.sh T9 844x390 l`, step 6.
  - Frames: T3_p_6trackside.png, T9_l_6trackside.png, ts_T10_p_8.png.
- Expected: every trackside cut (title attract, results parade) shows the car's body clearly.
- Actual:
  - On T3, a low camera under the bridge sees only the car roofs over the upper deck's black side, and 70 % of the frame is dark.
  - On T9 and T10, support prisms seen end-on fill a quarter of the frame as black stair-steps. A raycast at those pixels hits track body 14–27 m from the camera.
  - On T10, a lit lantern prop fills the lower left of one cut.
  - This is occasional: all 9 T3 sweep cuts did show the cars.
- Fix: `sightClear` aims 0.8 m above the guide and skips the last 1.5 m before the car, so a view of only the roof passes. Also test a point at wheel height.
  Reject sites whose road is more than 2 m below the car's road unless the camera is above that deck. Add support prisms and props within about 8 m of the camera to the rejection test. Keep the landscape trackside cuts and the portrait framing as they are.

### R2-RENDER-05 · minor · A 30 Hz frame cap (iOS Low Power Mode, Chrome Energy Saver) drives the quality governor to low @ 0.7 for no frame-rate gain
- Lenses: robust. Files: src/render/quality.js.
- Repro: `node /tmp/vlr3/gov_sim.mjs` feeds the real createGovernor / governorInterval 33.3 ms intervals. That is what a 30 Hz-capped requestAnimationFrame delivers, however light the GPU load.
- Expected: with intervals pinned at the display cap and an idle GPU, the governor keeps its tier or climbs.
- Actual: `DOWN_TWO` is 30 ms, so every window drops two steps until the bottom of the ladder, and `UP_MEAN` 17.4 can never be met to climb back.
  - From med the steps go [[0,3],[4,5],[8,7],[12,8]].
  - From high the governor reaches `{tier:'low', scale:0.7}` in 16 s.
  - A capable phone in low-power mode renders the lowest step, with no MSAA, no reflections and a blurry picture, at the same 30 fps.
- Fix: estimate the display beat (a low percentile of recent intervals, snapped to 16.7 or 33.3 ms) and judge DOWN and UP against that beat.
  Alternatively, if a step down did not shorten the mean interval, undo it and stop stepping down at that beat. Add a unit test with 33.3 ms intervals. Land before R2-APP-10.

### R2-RENDER-06 · polish · The chequered line under boost becomes a stippled, colour-fringed white band
- Lenses: visual. Files: src/render/shaders/post.js.
- Repro: `/tmp/vr2v/track.sh T9 390x844 p`, step 4 (boost on the start straight, t 30.87). T2 and T11 at step 4 show the same. Crop: /tmp/vr2v/c_T9check.png.
- Expected: the finish line stays crisp, or blurs smoothly.
- Actual: the bottom 15–25 % of the frame is a blown-out chequer with a screen-door stipple (per-pixel jittered radial taps) and a red/blue fringe.
- Fix: add two taps (or use a stable rather than per-pixel jitter) so the stipple averages out, and fade the radial blur and the fringe toward the bottom of the view. Keep R1-RENDER-01: the Far and Overhead cameras stay clean under boost.

### R2-RENDER-07 · polish · Canyon mesas are flat cardboard walls, and sand cracks read as black ink scribbles
- Lenses: visual. Files: src/render/venues/canyon.js (backdrop rings at about 370–412), src/render/venues/shaders.js (`GROUND_CANYON`).
- Repro: `python3 tools/shot.py 'index.html?shot=1&nosw=1&track=T7&t=18.7&cam=chase&q=high' --wait-ready`. Frames: T7_p_2edge.png, u_T7chase.png, T8_p_7deslot.png.
- Expected: dusk canyon walls with strata and form.
- Actual: the mesa rings fill the top quarter of every canyon chase frame as flat gradient planes with at most one terrace line. The crack lines darken the sand by 70 % at every distance.
- Fix (only this cheap version; r1 dropped the full art pass as vague):
  - On each mesa block, add 2–3 thin strata quads at hashed heights, like the existing terrace line, and a thin rim-lit quad along the top edge in `rimCol`.
  - In `GROUND_CANYON`, cut the crack darkening from 0.7 to about 0.35 and fade it out with `outD`.
  - No new geometry types and no textures.

## ui (16)

### R2-UI-01 · minor · The Daily share sends the TA ghost link without recording it as made here, so beating your own Daily lap pays coins
- Lenses: audit. Files: src/ui/screens/daily.js (share() at 96–104, Share buttons at 195 and 225), src/ui/screens/ghosts.js (namedPayload / renamedPayload), src/meta/commit.js (optional backstop).
- Repro: `VL_TODAY=2026-12-07 node /tmp/r2audit/dailyshare.mjs`. It plays the TA Daily with the bot, builds the share text exactly as daily.js share() does and validates the link. Then it commits a win over the link by 0.05 s, built the way ghostPlan.finish builds it.
- Expected: SPEC §2 says ghost wins pay only when the link was not created on this device. Every share path should record the link id first, as all ghosts.js share paths do ("remember first"), and send the renamed payload.
- Actual: the player's own Daily link validates as `own: false`, and a win over it pays (`ghostCoins` 350).
  The challenge card says "Beat it for … coins" instead of "This is your own lap". `stats.ghostLinksCreated` and its achievement never count Daily shares.
  A player can collect up to 3 paid wins a day, and each improved Daily best is a new link id.
- Fix: in share(), pass the payload through namedPayload / renamedPayload, then call `ui.update(s => M.settleAchievements(M.noteGhostLinkCreated(s, id), { today }).save)` before sharing.
  Use one share helper with ghosts.js (see R2-UI-09). Optional backstop in meta: treat `ghost.sender === senderTag(save.seed)` as own.

### R2-UI-02 · minor · During ranked placement the hub tile and the Season tab still show the hidden rating and tier
- Lenses: ux. Files: src/ui/screens/home.js (66), src/ui/screens/ranked.js (Season tab).
- Repro: `__vl.grant({unlockAll:true})`, then read the hub's Ranked tile ("Spark · 1,000"). Play ranked race 1 and read the tile again ("Spark · 1,080"). Then open Ranked → Season ("Peak rating 1,080").
- Expected: 03 §8.8 says no rating or tier is shown anywhere during placement. The ranked header and results already hide them, and this is on r1's must-not-break list.
- Actual: home.js:66 is `` sub: (s) => `${tierName(s.ranked.tier)} · ${fmtInt(s.ranked.rating)}` ``. It runs while rankedView reports placement `{done:false, race:2, of:5}` and the ranked screen shows "?" and "Your tier appears after race 5".
- Fix: until placement is done, the tile sub reads "Placement n / 5" (from rankedView's placement), and Season hides peak rating and tier.

### R2-UI-03 · minor · The HUD's right column freezes on the finish frame: LAP and BEST are stale, and BEST shows up two or three times with different values
- Lenses: ux. Files: src/ui/hud/view.js.
- Repro: `index.html?debug=1&nosw=1` with the after-L1E3 save: hub hero RACE (Solder Sprint) → START → `__vl.setBot(true)` → fastForward until the player has finished. The shakedown finish and any race on lap 2+ show it too.
- Expected: at the finish, the right column shows the final lap and the new best, the same numbers as the hero and the results. The live delta has a label that can't be confused with the best lap.
- Actual: the lap clock and BEST update only inside `if (!me.finished ...)`, and the last lap completes on the finish tick.
  - Solder Sprint: `bestLap` is 23.213, but the column shows LAP 23.14 and BEST 23.50.
  - Shakedown: the hero shows BEST 18.21, the column BEST 24.09.
  - Mid-race, "BEST 26.87" sits right above "BEST −2.97".
- Fix: on the tick the car finishes, write lastLap and bestLap once, before the `!finished` gate. Label the delta "Δ" or "VS BEST". It must still fit the 96 u column.

### R2-UI-04 · minor · Elimination results: a knocked-out player reads "+0.52 s to the winner", and the runner-up row shows "+—"
- Lenses: ux. Files: src/ui/screens/results.js (164, 181–185). The row data comes from src/app/plans.js (158).
- Repro: late save, career L1E6 "Last Car Standing" → START → setBot → fastForward to the results. The player went out on lap 4.
- Expected: the header says the player went out on lap 4. Each row shows a place, a time or "Out L n".
- Actual: the header uses `marginToNext`, which in ELIM is the gap to the leader when the player was knocked out, worded as a finish gap ("P3 · 3RD OF 6 · ELIMINATION · +0.52 s to the winner").
  The second-place row has no eliminated flag and no finite time, so `fmtGap(NaN)` prints "+—".
- Fix: for ELIM non-winners, the header says "Out on lap N". In rows, fall back to "Out L n" or the place when the time is not finite; never print `fmtGap(NaN)`.

### R2-UI-05 · minor · Edge Run in portrait: the CHAIN panel overflows onto the instrument plate and covers the stability bar
- Lenses: ux. Files: styles/hud.css, src/ui/hud/panels.js.
- Repro: late save, career L1E5 "Edge of the Desk" → START → setBot → fastForward 22 s, at 390×844. 2× crop: /tmp/r2ux/shots/crop-edge-chain.png. Landscape is fine.
- Expected: the mode panel stays inside its 96 u column, left of the central plate, as the TA, RUSH and ELIM panels do.
- Actual: the edge grid ("CHAIN", the ×3.0 multiplier at 26 u and the heat bar) overflows to about x = 140. The multiplier digits sit over the plate's border and lane pips, and the heat bar runs over the stability bar and its shield icon.
- Fix: shrink `.vh-chain` and move the heat bar under the caption so the grid fits 96 u in portrait. Do not widen the column; r1 rejected 112 u.

### R2-UI-06 · minor · The versus divider's hold-to-pause target is 34 px (64×34 in portrait, 34×56 in landscape)
- Lenses: ux. Files: styles/hud.css (`.vl-hud__barpause`).
- Repro: Versus setup → START → both players hold READY → race. Then measure `.vl-hud__barpause`, or run the tap-target audit.
- Expected: every touch target is at least 44 px in both dimensions. Every other control in the game passed the audit.
- Actual: the only pause control in versus is 34 px on one side. The hold itself works ("PAUSED BY PLAYER 2").
- Fix: grow the hit area to at least 44 px with padding or a `::after` hit box, and keep the drawn strip thin. Check that the bigger box does not overlap either player's lane or boost buttons.

### R2-UI-07 · minor · The shakedown results challenge button is cut off in portrait: "RACE YOUR FRIEND'S CHALLEN…"
- Lenses: ux. Files: src/ui/screens/results.js (481), styles/components.css.
- Repro: fresh save, open `index.html?debug=1&nosw=1#g=<payload>` (make a payload with `node /tmp/r2audit/mklink.mjs`), RACE, finish the shakedown, then look at the results footer at 390×844.
- Expected: the primary call to action, the first thing a friend-invited player sees after the first drive, can be read in full. It fits in landscape.
- Fix: use a shorter label ("Race the challenge", or "Race <name>"), or step the button text down one size when it overflows.

### R2-UI-08 · minor · Two toasts appear together and each plays its stinger at once, with the purchase stinger on top
- Lenses: audio. Files: src/ui/screens/toast.js (48), src/ui/screens/garage/upgrades.js (69), src/ui/screens/garage/paint.js, src/ui/screens/modeKit.js.
- Repro: in the Garage, buy an upgrade that completes achievements. applyMeta flushes the saved toasts, two show at once (MAX_VISIBLE 2), each plays its stinger in show(), and then upgrades.js plays "purchase". Probe: /tmp/r2a/app/p10.js.
- Expected: reward sounds are spaced out, as on the results screen (`STINGER_GAP_MS` 900 ms, highest first).
- Actual: achievementTier at +0 ms, a second achievementTier at +1 ms and purchase at +9 ms. The UI peak is 0.534, against 0.262 for one achievementTier (+6.2 dB).
- Fix: in toast.js, queue toast stingers at least 0.9 s apart, or play only the highest-ranked one per burst. Play "purchase" first. Skip the "toast" sound for a confirm toast that follows an explicit stinger.

### R2-UI-09 · polish · A shared lap that was renamed (R1-UI-16) no longer matches the stored lap: replies lose "your 18.960", and "· shared" never shows
- Lenses: audit. Files: src/ui/screens/ghosts.js (75, 126–131, 423).
- Repro: `node /tmp/r2audit/rename.mjs` takes a PB payload recorded as "Player", applies `renamedPayload(pb, 'Josh')` as shareLap does, builds the reply's replyTo, and runs the myLapFor lookup.
- Expected: a friend's reply reads "<name> beat your 18.960 with …", and the "Your laps" row shows "· shared" after a share.
- Actual: shareLap and copyCode re-encode the payload with the profile name, which changes the id, and record the new id. The stored PB and Daily payloads keep the old name and id.
  So myLapFor(replyTo) finds nothing, the title falls back to "beat your lap with …", and the row's "· shared" test never matches.
  This affects every lap recorded before the player named themselves, which includes the first share ever made.
- Fix: match laps by (trackHash, carId, lapMs) instead of by id, which also covers links shared before this fix. Additionally write the renamed payload back to the store (pbPut / dailyPut). Put this in the share helper shared with R2-UI-01.

### R2-UI-10 · polish · Important text is cut with an ellipsis: the ranked race title, the ghost "Your laps" track name, and the landscape hub lock reasons
- Lenses: ux. Files: src/ui/screens/ranked.js, src/ui/screens/ghosts.js, styles/components.css.
- Repro: Ranked's next-race title (late save, portrait). The Ghosts "Your laps" row (portrait). The hub at 844×390 with the after-L1E1 save: the Daily, Time Attack and Ghosts tiles. The ellipsis audit hits are listed in docs/review/r2-ux.md.
- Expected: names and lock conditions can be read in full.
- Actual: "SKYLINE SWEEP · REVE…" (211 > 204 px) and "Sawhorse …" (184 > 108 px). The landscape tile subs ("Finish Lamp Light…") are the only place on screen that says what opens those modes.
- Fix: allow two lines (or a smaller size) for the ranked title and the lap's track name. Let the tile sub wrap to two lines in landscape.

### R2-UI-11 · polish · The shakedown finish stamp says "1ST · FINISH" for a one-car drive
- Lenses: ux. Files: src/ui/hud/banners.js (100).
- Repro: fresh save → RACE → finish the shakedown → look at the finish stamp.
- Fix: when the field is one car, use the TA branch (FINISH / BEST x.xx), matching the R1-UI-21 hero fix.

### R2-UI-12 · polish · Ghost challenge results wording: "slower by 0.000 s" on a tie, a "NO MEDAL" stamp, and "This event is still locked"
- Lenses: ux. Files: src/ui/screens/ghosts.js (460–461), src/ui/screens/results.js (344), src/ui/components/labels.js (64).
- Repro: fresh save with a `#g=` link → shakedown → race the challenge with the bot, which matches the lap exactly → results.
- Expected: a tie reads as a dead heat. A challenge without medals shows no medal row. A run whose win can't pay yet says wins pay once ghost challenges unlock, as the card did.
- Actual: "PLAYER KEEPS IT · 22.665 against 22.665: slower by 0.000 s" (lap times are tick-quantised, so ties happen). "BEST LAP · NO MEDAL" with "–" on every lap. The Rewards block says "Not counted. This event is still locked."
- Fix: on margin 0, show "Dead heat — <name> keeps it". Hide the medal row in ghost results. Use the card's wording for the locked refusal. Land together with R2-APP-06.

### R2-UI-13 · polish · A single versus race ends with "SERIES WON" / "SERIES LOST"
- Lenses: ux. Files: src/ui/screens/versus.js (272).
- Repro: Versus → Series: Single → START → race → result. The verdict "Series won" sits under the header "SINGLE RACE FINISHED".
- Fix: use the series wording only when the series has more than one race. A single race gets "WON" / "LOST".

### R2-UI-14 · polish · One tap on mission Swap throws away its progress without asking
- Lenses: ux (the pause-Restart half of this finding was dropped). Files: src/ui/screens/missions.js.
- Repro: Missions: tap Swap on the hard mission at 42.3 / 100 s (/tmp/r2ux/shots/p-P333-swap.png).
- Actual: the mission is replaced at once and the one free swap is spent. The toast says "Its progress starts from zero" only after the fact.
- Fix: when the mission has progress, confirm the swap first, and say the progress is lost and the free swap is used.

### R2-UI-15 · polish · Screens without their own backdrop show the garage showroom car through their glass panels
- Lenses: visual. Files: src/ui/screens/timeAttack.js, settings.js, ranked.js, career.js.
- Repro: `index.html?debug=1&nosw=1`: `__vl.goto('garage')`, then `__vl.goto('timeAttack' | 'settings' | 'ranked')`. For career, `__vl.goto('career')` at 844×390.
- Expected: menu text sits on a calm background, with the car parked out of the way, as R1-UI-14 did for home.
- Actual: a large yellow car sits behind the Time Attack class tabs, the Settings Music slider and the Ranked tabs, and in landscape between the career cards.
- Fix: screens with `backdrop: null` park the showroom car the way home does (or dim the backdrop further). Career passes `ui.modes.showroomRect()`.

### R2-UI-16 · polish · Pause and resume each play two interface sounds at once
- Lenses: audio. Files: src/ui/ui.js (280, 401), src/ui/screens/pause.js (25–26).
- Repro: pause a race: `ui.pause()` plays "pause", then openSheet plays "open" 13 ms later. Press Resume: closeSheet plays "close", then "resume" plays. Offline check: /tmp/r2a/partS.js.
- Actual: two figures with opposite pitch movement play at once ("pause" falls 5 → 3 while "open" rises 0 → 3), and they merge into one onset.
- Fix: openSheet and closeSheet take a `silent` option for callers that play their own sound (pause and resume).

## app (13)

### R2-APP-01 · minor · Pausing in the 2 s finish hold loses the results screen, and Quit then says "this run will not count" for a result already paid
- Lenses: audit (it is also the usual trigger of R2-AUDIO-02). Files: src/app/session.js (pause at 597), src/ui/screens/pause.js (39), src/ui/screens/ranked.js, src/ui/ui.js, src/app/main.js (`pauseLiveRace`).
- Repro: `node /tmp/r2audit/finishpause.mjs` (L1E1 with the bot: step the sim to DONE, call `session.pause()`, then `restart()` or `quit()`).
  Browser: `tools/shot.py index.html?debug=1&nosw=1`, complete the tutorial, start L1E1, run `setBot(true)`, tick until `race.state === 'DONE'`, press Escape, click Quit and confirm.
- Expected: the result is committed on the DONE tick, so the 2 s hold always ends on the results screen.
  Back, Esc, the HUD pause button or a hidden tab should never open a pause sheet that offers Restart, Quit or Forfeit for a race that is already scored.
- Actual: session.pause() pauses a finished run, and a paused run never reaches present().
  - Restart and Quit then leave without results, while the coins (+490) and the 3 stars stay paid.
  - The Quit confirm says "This run will not count: no coins, stars or progress."
  - The ranked variant builds its card from the committed save, so it shows the next race's track and stake and offers Forfeit.
  - A decided versus race never reaches afterVersusRace.
- Fix: a finished run cannot be paused. In `session.pause()`, if `r.finished`, call `present(r)` at once (or ignore the pause). `requestPause` and main.js `pauseLiveRace` skip a finished run.
  A hidden tab during the hold still suspends the audio, but no pause sheet opens. Ship together with R2-AUDIO-02.

### R2-APP-02 · minor · If the WebGL context is lost outside a live race, or is still lost at Resume, the race runs blind
- Lenses: robust. Files: src/app/main.js, src/app/session.js.
- Repro: `/tmp/vlr3/s15_lostresume.py`.
  - Case A: `index.html?debug=1&nosw=1`, go to home, call `WEBGL_lose_context.loseContext()`, then start career L1E1 while the context is still lost.
  - Case B: call `loseContext()` mid-race (the race pauses correctly), then tap Resume without restoring.
- Expected: sim time stays still (the race stays paused) until `webglcontextrestored` arrives and a frame is drawn, as R1-APP-06 does for a loss during a live race.
- Actual:
  - Case A: the race goes live unpaused. Sim time runs from −2.93 to 1.08 s in 4 s of real time while `renderer.info.frames` stays at 7. The canvas is white, with the HUD and the "DOT PASSES YOU" banner over it.
  - Case B: sim time runs from 7.82 to 10.88 s while frames stay at 21.
  - main.js pauses only from the `webglcontextlost` listener when `session.live` is true, and `canStep` ignores `renderer.info.contextLost`.
- Fix:
  - In the main.js loop, `canStep` also requires `!renderer.info.contextLost`.
  - On `webglcontextrestored`, if a race went live meanwhile, pause it through `pauseLiveRace`.
  - While the context is lost, Resume waits, or stays disabled with a "Restoring graphics…" line.
  - Keep R1-APP-06 and the pixel-equal restore.

### R2-APP-03 · minor · Daily Edge Run tiers still come from the mistake-free REF that R1-META-04 replaced for career events
- Lenses: audit, progression (the EDGE half of its weekday finding). Files: src/app/plansModes.js (dailyRefFor at 158–177), src/meta/daily.js, tools/ref-laps.mjs (`edgeRefScore`), docs/DECISIONS.md.
- Repro: `node /tmp/r2audit/dailyedge.mjs 8 16` takes the first 8 Edge Run Dailies from 2026-12-02 and runs 16 seeds of the tools/balance.mjs scripted player at skill 0.9 and 0.75. It scores them against today's targets and against targets built from the median of 21 mistake-on REF runs.
  Also `node /tmp/vlp2/dailymode.mjs 2026-12-16,2026-12-23,2026-12-30,2027-01-06 0.8,0.9,1.0`.
- Expected: R1-META-04's method (tiers from the median of a REF that makes human mistakes) also applies to the Daily, which uses the same tier factors. The R1-META-04 DECISIONS line itself says the Daily was "not changed here".
- Actual: dailyRefFor takes `edgeScore` from a single mistake-free refRun. That score is 3–20 % above the mistake-on median, and the ratio swings by day (0.80–0.97).
  - Gold at skill 0.9, out of 16 per day: 7/0/0/3/2/1/3/0. With the career method: 12/7/5/4/6/3/10/4.
  - On 2026-12-16, skill 0.9 never gets gold and gets bronze 11 times of 16.
  - Skill 0.75 often gets no tier at all (6–11 of 16 on four days).
- Fix: compute the Daily EDGE `edgeScore` as the median of 9–21 mistake-on REF runs, using edgeRefScore's method, and cache it in the day's REF block.
  Keep one implementation shared with the career, and keep it deterministic per date, so every device gets the same tiers.
  Keep the first open of the Daily screen under about 1 s on a mid phone: use 9 runs, or compute while the card is shown.
  Add a DECISIONS line that closes R1-META-04's "not changed here". Lands before R2-META-04.

### R2-APP-04 · minor · A challenge link opened while the game is already open in that tab is ignored
- Lenses: audit. Files: src/app/main.js (267), src/ui/screens/ghosts.js, src/ui/nav.js.
- Repro: `python3 tools/shot.py` on `index.html?debug=1&nosw=1`. Complete the tutorial, then set `location.hash = '#g=' + payload` (make a payload with `node /tmp/r2audit/mklink.mjs`). Wait 3 s and read `__vl.ui.modes.ghosts.rx().length` and the open sheets. Then `location.reload()` and read them again.
- Expected: any `#g=` or `#d=` link that reaches the page opens the challenge card or the Daily banner, whether it comes with a page load or as a fragment change.
- Actual: `receiveLink(location.href)` runs only once, at boot. A fragment navigation causes no reload, nothing in src handles `hashchange`, and nav.js deliberately ignores such popstates.
  After the hash change: rx 0, no sheet, and the `#g=` stays in the address bar. After a reload: rx 1, and the card opens.
- Fix: add `window.addEventListener('hashchange', () => ui.modes.receiveLink(location.href, { fromLocation: true }))`. While a race is live, defer the link to the next menu, as `settings.pendingLink` does. Make sure nav.js's popstate handling does not handle the same link twice.

### R2-APP-05 · minor · The ghost challenge HUD hero shows the friend's lap as the player's "BEST"
- Lenses: ux. Files: src/app/plansModes.js (398); the hero reads it at src/ui/hud/view.js (382).
- Repro: open `index.html?debug=1&nosw=1#g=<payload>` on a fresh save → shakedown → "Race your friend's challenge" → RACE → fastForward 30 s (timed lap 1, no timed lap finished yet).
- Expected: the hero BEST shows "--.--" until the player sets a timed lap. The friend's time appears only as the target ("BEAT 22.665").
- Actual: the ghost plan passes `pb: lapS` (the friend's lap), and the hero shows min(bestLap, pb). During lap 1 the hero reads "BEST 22.67" while LAST is --.--, rounded differently from the chip.
- Fix: don't pass the ghost lap as `pb` in the ghost plan; the Beat chip already carries it. Check that the TA plans pass only the player's own PB.

### R2-APP-06 · minor · The "Ghost beaten" banner and stinger fire on a millisecond tie that the official result calls not beaten
- Lenses: audio. Files: src/app/ghosts.js (185). The authoritative rule is in src/core/ghost/index.js (ghostOutcome at 61).
- Repro: run a TA with the bot, then race the resulting lap as a ghost link with the bot (/tmp/r2a/app/p8.js, then p9.js). The deterministic bot repeats the lap exactly.
- Expected: the banner, the stinger and the result agree.
- Actual: ghosts.js:185 compares the raw lap time with the ghost's `lapMs / 1000`, while ghostOutcome rounds the lap to whole milliseconds first.
  The race shows "Ghost beaten −0.000" and plays the stinger, while the result says `ghostBeaten: false`, margin 0 (bestLap 18.376895 s against a ghost of 18.377 s).
- Fix: in `beatenBy`, compare `Math.round(lapTime * 1000)` with the ghost's `lapMs` (the ghostOutcome rule). Land together with R2-UI-12.

### R2-APP-07 · minor · A third of the first download is PNG icons, and half of those are byte-identical copies
- Lenses: robust. Files: icons/maskable-192.png, icons/maskable-512.png, icons/icon-512.png, manifest.webmanifest, tools/render-icons.sh, tools/build-sw-list.mjs, sw-files.js.
- Repro: `md5sum icons/*.png` shows maskable-192 = icon-192 and maskable-512 = icon-512. Size the shipped list from sw-files.js, raw and gzip.
- Expected: icons are a small part of the first visit, with no duplicates and no needless precache.
- Actual: the PNG icons are 562 KB, which does not compress, out of a 1.70 MB gzip first visit, and all of them are precached. icon-512.png alone is 234 KB of RGB. A 256-colour quantise of it is 65,673 bytes and looks the same.
- Fix:
  - Point the maskable manifest entries at the same files and delete the copies. Keep separate `any` and `maskable` entries rather than one `"any maskable"` entry.
  - Quantise in tools/render-icons.sh. The icons are committed build output, so this adds nothing at runtime.
  - Leave the 512 icons out of sw-files, because the browser fetches manifest icons itself at install.
  - Run `node tools/build-sw-list.mjs --check`.
  - Keep these working: the manifest installs with no errors, the maskable icon stays inside the safe zone, and the apple-touch-icon stays 180 px RGB.
  - This saves about 450 KB on every first visit.

### R2-APP-08 · minor · The save lives in best-effort storage: `navigator.storage.persist()` is never requested
- Lenses: robust. Files: src/app/main.js, src/app/persist.js, plus a one-line FIX(ui) in the profile screen.
- Repro: boot `index.html?debug=1&nosw=1`, start the shakedown, then evaluate `navigator.storage.persisted()`: it returns false. `grep -rn "storage.persist\|standalone" src` finds nothing.
- Expected: once the player has progress worth keeping, the app asks for persistent storage. In an iOS Safari tab it points to Add to Home Screen (or Export).
- Actual: nothing asks for persistence.
  - In a Safari tab, WebKit's 7-day cap on script-writable storage clears localStorage after a week without a visit. Home-screen apps are exempt.
  - Chrome and Android may evict best-effort origins under storage pressure.
  - In both cases all progress is lost.
- Fix: after the first committed race, call `navigator.storage.persist()` once: feature-detect it and ignore failures.
  In iOS Safari when not standalone, show a one-time "Add to Home Screen keeps your progress" line next to Export in the profile. No install-prompt UI is needed.

### R2-APP-09 · polish · The service worker answers every navigation in its scope with index.html (harness pages, docs, mistyped deep links)
- Lenses: robust. Files: sw.js.
- Repro: `/tmp/vlr3/s16_nav.py`: load `index.html?debug=1` with the SW on, then navigate to tools/preview/hud.html, tools/audio-check.html and docs/SPEC.md.
- Expected: as sw.js's own header says ("Anything else … is not touched"), those pages load from the network.
- Actual: all three show the game. index.html is served at a nested path, its relative module paths resolve under that path, and it fails with about 600 404s.
- Fix: rewrite to index.html only for the scope root (`rel === ''`) and in-scope paths with no '/'. Every other navigation goes to the network untouched. Test an offline second load afterwards.

### R2-APP-10 · polish · The quality governor relearns from the user-agent guess at every launch
- Lenses: robust. Files: src/app/main.js. The renderer already documents `opts.startStep`.
- Repro: `grep -rn startStep src/app src/ui` finds nothing. `node /tmp/vlr3/gov_sim.mjs`: a mid phone reaches step 8 in 10–16 s.
- Expected: the step learned in earlier sessions is the starting point, so the first race of a session starts near the right quality.
- Actual: each launch starts from initialStep(UA, cores, memory), and menus never feed the governor, so the first race of every session spends 10–20 s on a step that is too high.
- Fix: after each live race, store `renderer.info.step` under a `voltline.` key (per screen-size and DPR bucket). Pass it as `startStep` at boot when quality is auto, and clear it when the player picks a fixed quality. Land after R2-RENDER-05.

### R2-APP-11 · polish · The "Update downloaded" toast can pop up over the race HUD, with its sound
- Lenses: robust. Files: src/app/swupdate.js, src/app/main.js.
- Repro: `/tmp/vlr3/s11_update.py`: v2 running, start a quick T3 race, deploy v3, then `__vl.sw.check(true)`.
- Fix: in main.js's announce callback, hold the toast while `session.live`, and show it at the session's end event or the next showMenus.

### R2-APP-12 · polish · A race whose load fails leaves its HUD on screen over the menus
- Lenses: audit. Files: src/app/session.js (doStage: `hud.show` at 188, `await renderer.loadRace` at 195).
- Repro: `node /tmp/r2audit/loadfail.mjs` uses the tests/app fakes with `renderer.loadRace` replaced by a function that rejects, then calls `session.start({ kind: 'career', eventId: 'L1E1' })`.
- Actual: the start rejects with "venue build failed", but `hud.shown` is still set with 4 cars, run is null, the UI is in menu mode and input is off. Nothing hides the HUD until another race is staged, and the showroom backdrop never stages one.
- Fix: call `hud.show` after `loadRace` resolves (or `hud.hide()` in a catch around it), re-stage a demo after a failed live stage, and show a toast. Add a test with the rejecting fake.

### R2-APP-13 · polish · The "Show frame rate" box overlaps the lane buttons in a race and the Garage tile on the hub
- Lenses: ux. Files: index.html (the `#fps` style at line 35).
- Repro: Settings → Show frame rate on → start a race in portrait, and look at the hub.
- Actual: `#fps` at (6, 821), 191×19, covers the bottom 7 px of the Lane left / Lane right buttons (12, 770, 58×58) and the Garage tile caption. Taps still work because pointer-events is none.
- Fix: move `#fps` to a spot clear of both the HUD and the menus, inside the safe-area insets. Check both orientations so the overlap does not just move somewhere else. Keep pointer-events none.

## audio (7)

### R2-AUDIO-01 · minor · The ghost-beaten stinger plays on top of the lap, final-lap or finish cue in Time Attack, the Daily TA and ghost races
- Lenses: audio. Files: src/audio/index.js (428), src/audio/uisfx.js. Callers: src/app/session.js (280, 312) and, for a FIX(ui), src/ui/screens/results.js (328).
- Repro: run a Time Attack on T1 with the bot. Offline: `/tmp/r2a/run.sh /tmp/r2a/partS.js /tmp/r2a/S.json`. Bot sessions: `node /tmp/r2a/node/ta-laps.mjs`.
- Expected: one clear "you beat the ghost" cue per lap, replacing the lap or finish figure.
- Actual: any lap faster than a ghost makes the session call `audio.ui('ghost.beaten')`, and in the same tick frame() plays the lap cue.
  - Two pitched figures start within 30 ms (ghost.beaten at 159759 ms, finishLine at 159789 ms) and smear into one. Peaks rise from 0.135 alone to 0.262 together, and 6 distinct note onsets collapse to 2.
  - The session ghost is the run's best lap so far, so every best lap from lap 2 on gets both cues. 1–2 laps per 5-lap session got both.
  - A won ghost race plays ghostBeaten again on the results screen.
- Fix: in audio, remember when a ghostBeaten stinger played. If it was within about 0.25 s, play it instead of the lap / finalLap / finishLine figure, not on top. It must work whichever of the two arrives first in the tick.
  In results.js, skip ghostBeaten when the race already voiced it. Keep the existing lap-cue rules (no lap cue at the final-lap start or the finish).

### R2-AUDIO-02 · minor · The results screen plays the P1 win fanfare a second time if the race was paused during the 2 s finish hold
- Lenses: audio. Files: src/audio/uisfx.js (`FINISH_REPEAT` at 15, guard at 287); caller src/ui/screens/results.js (571).
- Repro: win a race with 2 or more cars, then pause during the 2 s hold, or hide the tab. Wait more than about 6 s and resume. Offline: `/tmp/r2a/partS.js guard(pauseS)` (a 7 s pause gets through).
- Actual: the repeat guard is wall-clock, 8 s. After a long enough pause (or a slow device: here the hold took 14 s of wall time), the results screen's `stinger('finish', {pos: 1})` plays the full 2 s fanfare again.
- Fix: make the guard per race. Reset it in setRace, and swallow a finish stinger call without `car` if any finish fanfare has played since setRace. Ship with R2-APP-01: that fix removes the usual path, but a hidden tab or a slow device can still stretch the hold.

### R2-AUDIO-03 · minor · Results-screen ticks (rank.tick, results.row, select, open) sit at or below the results music
- Lenses: audio. Files: src/audio/uisfx.js, src/audio/songs.js; the rating roll is at src/ui/screens/ranked.js (345–348).
- Repro: `/tmp/r2a/run.sh /tmp/r2a/partM_workshop.js` (also `_rooftop` and `_arcade`). Each UI cue is rendered alone at the shipped volumes, and its power in each band is compared with the results music.
- Expected: the rating roll's "tick per point" (03 §8.8) and the row cascade can be heard over the results music.
- Actual: best-band SNR against the results music, for workshop / rooftop / arcade:
  - rank.tick at +0 points: −7.0 / −4.9 / −6.5 dB.
  - results.row: +2.8 / +1.6 / +1.8 dB.
  - select: −0.1 / −0.8 / −3.3 dB.
  - open: −7.0 dB.
  - Over the menu music the same cues measure +5 to +10 dB. The results music is about 2 dB louder than the racing music.
- Fix: dip the results music by about 4 dB while the rating roll and row cascade run (or bring the results song down to the racing level). Raise rank.tick and results.row by about 6 dB, with rank.tick's body at 1 kHz or above.
  Target at least +5 dB best-band SNR, and keep 0 samples over the knee at 1/1/1.

### R2-AUDIO-04 · polish · Edge Run and Overtake Rush switch to the final music at 15 s left with no cue
- Lenses: audio. Files: src/audio/index.js (558).
- Repro: `/tmp/r2a/run.sh /tmp/r2a/partE.js /tmp/r2a/E.json`. Music goes racing → final at 28 s, and no finalLap plays. TA and Duel each play finalLap once.
- Fix: play sfx finalLap (or a short "15 s" figure) the first time `lastSeconds` becomes true, once per run, for the listener's car only.

### R2-AUDIO-05 · polish · With music volume 0 (or master 0) the whole audio graph keeps running
- Lenses: audio. Files: src/audio/engine.js, src/audio/music.js, src/audio/index.js.
- Repro: `__vl.app.setSettings({...s, music: 0})`, then read `__vl.audio.info().music` (/tmp/r2a/app/p4.js). It reports connected: true and 57 nodes. At master 0 the context stays running.
- Expected: a silent bus costs nothing, as idle motors, loops and "off" music already don't. The music costs about 3.4 % of a core here.
- Fix: treat music volume 0 as music state "off": disconnect, stop scheduling, and restore the current state when the volume comes back up. At master 0, suspend the context and resume it when master comes back, consistent with the unlock and hidden-tab logic.

### R2-AUDIO-06 · polish · rivalIntro, now played on the duel card, is the most bass-heavy cue
- Lenses: audio. Files: src/audio/uisfx.js.
- Repro: `/tmp/r2a/run.sh /tmp/r2a/partD.js /tmp/r2a/D.json` renders every cue alone through a phone-speaker model (4th-order 350 Hz high-pass).
- Actual: 36 % of its energy is below 150 Hz and 6 % above 700 Hz. It loses 4.8 dB through the phone model, the most of all ~75 cues.
- Fix: add a 0.6–2 kHz layer (an octave-up saw or a bright hit) under the low hit and the rumble. Target a phone-model loss of 4.4 dB or less, like R1-AUDIO-02's cues.

### R2-AUDIO-07 · polish · A sustained push plays the push one-shot every 0.5 s, like a 2 Hz click track
- Lenses: audio. Files: src/audio/sfx.js, src/audio/index.js, src/audio/carfx.js.
- Repro: `/tmp/r2a/run.sh /tmp/r2a/partH.js /tmp/r2a/H.json`, where the listener keeps the throttle pinned behind traffic. It plays 19 identical push sounds exactly 0.50 s apart from 7.65 to 16.15 s.
- Fix: while push events keep coming for a pair (each within about 0.6 s of the last), drive a contact-scrape loop in carfx, and play the push one-shot only on first contact. Keep voice caps and node counts flat.

---

## Dropped or merged
- **Merged:** robust's "split-screen versus still draws the opponent's car solid" into R2-RENDER-01, as part (3). It is the same fade code, and fixing them apart would mean two conflicting edits in renderer.js.
- **Split:** progression's "Daily Challenge difficulty depends on the weekday". Its EDGE half is the same defect as audit's Daily EDGE finding and is now R2-APP-03. Its TA half stays as R2-META-04.
- **Dropped:** ux's "L1E1 star 3 'No deslots' is paid to a player who never moves".
  - 02's career table (line 341) gives L1E1 exactly `pos≤3 | pos=1 | deslots=0`. 02 §4 rule 12 says "most", not all, stars include a position clause.
  - The star pays 60 coins once, on the first career event.
  - R1 already ruled that the never-drove clean-run pay stays (the rejected option in R1-UI-20).
- **Partly dropped:** the pause-Restart half of ux's "One tap throws away progress". Restart is a deliberate and frequent action for a star-chasing player, and it discards nothing that was paid (the run is not committed). Hold-R restarts on a keyboard too, and Quit asks only because it leaves the event. The mission Swap half is kept as R2-UI-14.
- **Dropped:** visual's "The governor's lowest step looks pixelated". It was seen only on SwiftShader, and the reviewer says a phone may never reach that step.
  An FXAA pass adds GPU cost on exactly the tier that is shedding cost. R2-RENDER-05 removes the realistic way capable phones get there. Revisit with a real phone.
- **Dropped:** robust's "After a WebGL context restore, every race change floods the console". There is no player-visible effect, and browsers cap WebGL warnings per context.
  The suggested fix (rebuild everything at restore) puts at risk the pixel-equal context restore that both r1 and r2 praised.

## Must not break (praise from the reviews)
- **R1 fixes that held.** Rush free lane: the T9 wall is 0.1 % of the time. Marshal: 30/30 park runs reach DONE, and no car is left stuck as a ghost. Finished cars: 0 overlap ticks.
  AI contact stays inside 03's bounds, with 0 cut-ins. Duel tries 5/2/5/3/1/3. Career Edge passes at the first try. All META-02…07, UI-07, RENDER-01/02/13/14 and APP fixes also held.
- **Physics and racing.**
  - All deslots happen in corners. Flat out on the shakedown it deslots at 233 m and is back 0.8 s later.
  - Constant ρ* 0.96 / 1.00 / 1.04 scores 17.6k / 28.7k / 32.6k, so the Edge chain rewards skill.
  - A boost cell is worth about 0.35 s a lap.
  - Controls match 01 §8.3, including versus key ownership.
  - The mode rules of 01 §13 hold (ELIM, TA meter, Duel lane, Versus grid, swap and laps, ranked reverse grid). Daily is DONE on 30/30 days in every mode.
- **AI.** No stuck cars, and every race finishes. Persona deslot rates are 0–1.3 per 10 laps. Every reverse-grid race has overtakes, and ELIM from last is winnable.
- **Determinism.** The `src/core` lint passes. `ref-laps --check` gives 0.00 %. The pace contract holds within 2 %. `?shot=1` gives the same picture for the same URL. Every sort has a comparator.
- **Ghost links.**
  - A round trip replays at a 0.00 m mean gap, and a browser `#g=` link goes card → race → "Ghost beaten +350".
  - Validation is strict.
  - Payouts are right: own link 0, at most 3 a day, a reply pays the sender. Pace ghosts retime by 2.9 % or less.
- **The commit ledger.** Wallet delta = `breakdown.total` = the sum of the lines, over 920 commits. Purchases debit exactly. Locks, the unlock order and refusal messages agree across meta, the session and commit.
- **Ranked.**
  - Correct Elo: skill 0.6 / 0.85 / 1.0 lands at about 960 / 1350 / 1630.
  - Card delta = applied delta.
  - "Placement n / 5" shows before any tier.
  - Promotions are paid once, the season rolls on 1 January, and the no-contest and forfeit rules hold.
- **Daily, streak and missions.** Shields, resets and cycle items are right. Stale and clock-back days pay nothing. 32 of 33 mission templates appear, and achievement tiers pay. Typical TA medals: 14 gold and 6 silver over 20 layout pairs.
- **Save system.** Every corruption case recovers with the right toast. A newer schema is left untouched. Export and import round-trip exactly, accept wrapped text and keep the backup. Quota and blocked storage keep the game playable.
- **Trust boundaries.** There is no `innerHTML`, `eval` or `new Function` anywhere. Every storage key starts with `voltline.`, and every get and set is wrapped. Listeners and timers are torn down on leave.
- **The first session.** It is one clear path with no dead end, in both orientations. System Back is integrated: it pauses in a race and never leaves the app from home.
  The pause sheets are right: career Quit confirms, ranked shows the exact forfeit cost, versus shows who paused. Import and reset ask safely.
- **UI.**
  - Settings apply live.
  - Event cards, results and the hub reflow to two columns in landscape with nothing off screen.
  - Tap targets are at least 44 px everywhere except the versus divider.
  - The HUD stays readable over every venue.
- **The look.**
  - The mid-corner chase shot with sparks is the money shot on every venue, with readable rails.
  - Venues are distinct.
  - Overhead is crisp.
  - The landscape trackside cuts are the best images in the game.
  - The deslot flip, tumble and re-slot beam read well when the car is visible.
  - The garage showroom is crisp at 4× MSAA and scale 1.
- **Robustness and PWA.**
  - The cache-first worker has checked installs, offline boot and a full race from cache, and updates switch on at the next start.
  - The boot guard catches a missing module in 0.5 s.
  - There are no leaks over 12 races, and hot paths allocate 0.4–2.1 KB per frame.
  - Hidden tabs, mid-race context loss, rotation and resize storms are all clean, and every rapid-tap burst lands exactly once.
  - The manifest is installable, the maskable icon is safe-zone clean, and the apple-touch-icon is 180 px.
- **Audio.**
  - Every 01 §15.4 event that should sound does, and every 02 §15.1 stinger is reached.
  - No bus goes over the knee at the shipped volumes or at 1/1/1, with 0 NaN.
  - The music follows grid → racing → final → results → menu, with the pause overlay.
  - The hidden-tab suspend works, and volumes apply live.
  - Voice caps and node counts stay flat over 330 s, and the phone-safe recipes lose 4.4 dB or less.
