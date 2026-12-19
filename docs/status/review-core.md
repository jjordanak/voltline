# Status — review fixer, core area (src/core/**, tests/core/**)

STATE: round 2 COMPLETE 2026-12-13 (R2-CORE-01, R2-CORE-02, both with regression tests). Round 1 (R1-CORE-01…05) below, condensed.
Final runs: see "Tests run" at the end. DECISIONS: two 2026-12-13 "review-core r2" lines, and the 2026-12-10 "after the flag" line
annotated. SIM_VERSION stays 1 (no lap time changed; golden race of sim.test.mjs unchanged).

## R2-CORE-01 Cut-off times from the road (major) — src/core/sim/modes.js
- `passingTime(R, lead, p)` (exported from modes.js, not from index.js): when a finished car passed progress p, from its 50 m
  checkpoint times, linear in between, its line crossing closing the table; −1 outside the table.
- `conclude`: a non-human car still running gets `lead.finishTime + (tEnd − passingTime(lead, car.p))` (leader = first classified,
  lap modes except TA). 01's `t + remaining / (L / last lap)` stays for a human cut off by the timeout, a car the table does not cover
  (never crossed the line) and races with no finisher. Then every cut-off time is raised to the time of the car classified just ahead
  (eliminated cars skipped). ELIM runner-up estimate (result.js) untouched; result.js needed no change (margin reads totalTime).
- Measured, stand-in 0.97 (/tmp/vlr2fix/stars.mjs, same race run on until the rival crosses): L1B/L3B/L4B/L6B × 20 seeds, 72 wins,
  margin − real gap p10 −0.36 / median −0.12 / p90 +0.08 s (min −0.43, max +0.31); before p10 −0.68 / p90 +0.48 (min −2.83, max +2.54).
  Margin stars decided differently: 0 of 72 wins (before 10 of 74, 9 of them L6B star 3). L6B seeds 4–8: margin 3.03 / 3.01 / 3.55 /
  2.95 / 3.71 s vs HUD chip 3.01 / 2.99 / 3.66 / 2.90 / 3.84 (before 2.49–2.69 vs 2.81–3.23). The −0.1 s median is real: the trailing
  car keeps losing time between where it stands and the line. Linear 50 m interpolation costs ~0.05 s (absP90 0.35 vs 0.30 per tick).
- /tmp/vlr2/order.mjs 0 / 144 races out of order (was 3); /tmp/vlr2/rows.mjs 3: 0 / 108 results screens (was 1).
- Test: sim-systems "cut off at the finish: …" (road time exact to passingTime and within 0.15 s of the leader's per-tick trace,
  margin = road gap, order, passingTime table; a human cut off by the timeout keeps 01's estimate and the AI car behind it is raised to
  its time). Fails on the old conclude. For meta (R2-META-02/03): L6B star 3 is now decided on the road gap; re-measure there.

## R2-CORE-02 A car stopped inside a zone (minor) — src/core/ai/lanes.js, relations.js
- lanes.js `doomedChange(D, me)` + `clearLength(track)` (exported): no change is started, and an armed one is cancelled, when the
  travel to lateral clearance (9.6 m of the 18 m) would bring me within 1 m (relations' CLEAR_MARGIN) of the car ahead in the lane I
  leave; that car keeps braking as seen, a shoved one (perceived a > 120 m/s²) brakes hard.
- `stopping()`: below 10 m/s and braking to below STOPPED_V within 0.5 s counts as stopped for the 5 s lane cost (was: below 3 m/s).
- `L.escape`: with that cost on its own lane an AI may move again in the zone with company behind, and if the step to its best lane
  is unsafe it takes the best lane on the other side. A queued edge never reverses the change under way.
- relations.js: a car already clear sideways (clearDistance 0) is never the lead. It was within 1 m of the nose or alongside, which
  stood cars 61–70 % through a change beside a stopped car for good (the marshal never fires: they are in the other lane).
- Measured (/tmp/vlr2/zonestop.mjs, 36 runs each): AI in CHANGING < 0.5 m/s for > 1 s T1 12 → 0, T6 9 → 0, T3 10 → 0; queues until the
  marshal T1 13 → 10, T6 19 → 13, T3 9 → 9. The trace run (T1 1 4 0.25): every car goes round, no marshal. 18-run version (T1/T3/T6):
  longest stand mid-change 0.00 / 0.17 / 0.13 s (was 2.57 / 2.58 / 3.59), every AI past the stopped car within 4.7 / 5.0 / 7.8 s,
  marshal needed in 7 / 6 / 10 of 18 (was 10 / 7 / 11). Every remaining queue I traced had a car alongside in the free lane, both zone
  changes already used, or was within ~10 m of the car when it stopped (01's zone rule; the marshal resolves those).
- Test: new file tests/core/ai-zones.test.mjs (ai.test.mjs was already over 900 lines), "a car stopped inside a lane-change zone: …"
  (doomedChange cases; T1 18 runs, no stand mid-change ≥ 1 s, every AI past within 10 s). The race part fails on the old AI (2.57 s).

## Must-not-break, re-checked after both fixes
ai tests: 30 races 315 overtakes (0 races without), 0.24 deslots / 10 car-laps, 0 contact; Roxy 7 bumps 2.16–2.58 m/s, Kofi 2 pushes;
REF within 2 % (worst −1.27 %). park.mjs 30 / 30 DONE, nobody stuck. postfinish.mjs 36 / 36 with 0 overlap ticks. rushwall T9 0.1 %,
longest 0.2 s. cutin.mjs T1–T6: 0 cut-ins (one flag is the scripted player rear-ending ines in her lane on the tick she pulled out).
perdriver over 8 seeds: 170 deslots in 4253 laps vs 170 in 4256 before (0.40 / 10), overtakes 2667 vs 2556; per persona within noise
(benny 1.77 vs 1.61 before, roxy 1.37 vs 1.23, dario 1.17 vs 1.29: benny was over 1.3 before too). ELIM from last winnable (0 / 8 out
on lap 1, as before). Daily 30 / 30 DONE (RACE 9, TA 8, EDGE 5, RUSH 4, ELIM 4).

## Edits outside src/core and tests/core
- src/meta/data/ref.generated.js: regenerated with `node tools/ref-laps.mjs` (generated file, no FIX marker possible). Diff against the
  19:07 regeneration: only L1E7 parLap 17.199 → 17.158 / edgeTime 26.3 → 26.2, L5E5 edgeTime 29.7 → 30.4, L6E4 parLap 32.606 → 32.581 /
  edgeTime 32.1 → 31.3 (Overtake Rush REF runs pass traffic with the new lane rules). Rush counts are the 19:07 values (15/15/18/14/14/15;
  before any r2 AI change they were L1E7 13, L6E4 11). Solo REF values unchanged.
- docs/DECISIONS.md (two lines + annotation), docs/status/sim.md, docs/status/ai.md (one line each).
- sw-files.js: `node tools/build-sw-list.mjs` run once before the smoke test (207 files, version 85034f5f3c96; no file added or
  removed by me; other engineers' later edits make it stale again).

## Round 1 (2026-12-13), condensed
R1-CORE-01 Rush free lane (traffic.js `wallCap`, time-based re-placement, RUSH_WALL_* constants); R1-CORE-02 marshal (race.js
`marshalTick` / `marshalEndTick`, perception: a marshal ghost is passable); R1-CORE-03 finished cars keep ≥ 3 m (`finishedFollow`);
R1-CORE-04 AI contact (forward.js band-aware gap, relations.js push margin, Roxy pressMul 2.5); R1-CORE-05 `safeName` for link names
(details and numbers: DECISIONS 2026-12-13 review-core lines).

## Known gaps
- Cut-off times use the gap where the car stands; the trailing car usually loses ~0.1 s more before the line (no pace model on top).
- Queues behind a car stopped right after a zone start, or with the free lane occupied alongside, still wait for the marshal (2–5 s).
- Rush REF values move with any change to AI lane choice (chaotic); the regenerated file matches this code only.

## Three things most likely to be wrong
1. `stopping()`'s 10 m/s floor assumes no corner on any layout asks for less; a generated hairpin slower than that would read a car
   braking for it as stopping and send AI cars round it.
2. The escape rule allows a second change per zone with company behind; a person may see that as a weave in close traffic.
3. A cut-off human (timeout) and AI cars behind it: the clamp makes them share the human's 01 estimate, which can be seconds off.

## Tests run (2026-12-13, after both fixes)
- `node --test tests/` → 429 / 429 pass (4 min 24 s), run before the AI test was moved to its own file; after the move
  `node --test tests/core/` → 102 / 102 (track, sim, sim-systems, ai 24, ai-zones 1, ghost).
- `node tools/ref-laps.mjs --check` → 384 values, worst drift 0.00 % (after the regeneration above).
- `node tools/smoke.mjs` → SMOKE OK, 28 checks; `--shot` → two byte-identical pictures (31f5ba7affb776fb).
