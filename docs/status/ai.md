# Status — ai (src/core/ai, tools/sim-race.mjs, tools/ref-laps.mjs, tests/core/ai.test.mjs)

STATE: COMPLETE 2026-12-11; review r1 fixes 2026-12-13 (R1-CORE-01/02/04, details in docs/status/review-core.md): traffic keeps
the run-time free lane, a marshal ghost is passable, pushers and Roxy really make contact within 03's bounds, Roxy's pressure tell.
Review r2 (R2-CORE-02, docs/status/review-core.md): lanes.js `doomedChange` / `clearLength` (no change that cannot get clear of the car
ahead in the lane being left), stopping cars count as stopped below 10 m/s, escape from a stopped car's lane, no reversing queued edge;
relations.js: a car already clear sideways is never the lead. Its test: tests/core/ai-zones.test.mjs.
`node --test tests/core/ai.test.mjs` → 24 tests, 24 pass (2026-12-13). `node tools/ref-laps.mjs --check` → 384 values, worst drift
0.00 %. Whole repo `node --test tests/` → 374 / 374.

## Files
- `src/core/ai/`: `index.js` (public surface), `driver.js` (createDriver, throttle plan, start, governor, deslot recovery), `forward.js`
  (forward model: pulse feasibility + lead car), `relations.js` (who is around, follow rule, chain braking), `lanes.js` (lane choice,
  tow, dive, defence, fairness limits), `boost.js`, `noise.js` (noise + 6 mistake types), `perception.js` (delayed view; reads only
  p s lane d v mode ghost lc.state lc.to boosting), `profile.js`, `trackbrain.js` (corners, zones, sectors, lane plan), `pace.js`
  (pace solve), `roster.js` (24 drivers, 6 rivals, skill tables), `field.js` (buildField, pack assist), `traffic.js`, `refrun.js`, `constants.js`.
- `tools/sim-race.mjs` (headless events, see its header), `tools/ref-laps.mjs` (writes `src/meta/data/ref.generated.js`, in the shape
  that file's header and meta's `data/ref.js` loader expect: `REF_GENERATED = { simVersion, generatedAt, events{id→block}, laps{"T6R:B"→[L0,L3,L6]} }`).

## API as built (`import … from 'src/core/ai/index.js'`)
- `createDriver({ kind: 'ai'|'ref'|'traffic', driverId, skill, track, stats, carIndex, seed, assist, persona, rho, noise, mistakes,
  boost, lanes, variant: 'edge', indicators, perfectStart })` → `{ update(snapshot, carIndex) → CarInput (reused object), kind, driverId,
  skill, rho, vCapFrac, persona, stats(), debug }`. Call `update` every tick with the current snapshot.
- `driversForRace(race, opts)` → one driver per non-human car (`cars[i].ai` spec passed through) + `inputs(snapshot)`.
- `buildField(context)` → `[{ driverId, skill, carId, level, gridSlot, … }]` for career / daily / versus / custom; `assistStrength`, `rivalEvents`.
- `refRun({ mode, track, laps|duration, stats, trafficStats, … })` → `{ parTime, parLap, edgeTime, edgeScore, rushCount, … }`; `refLap`.
- `paceSolve(track, stats, persona, skill)` (model form, SPEC §2), `paceSolveSim` (the design's sim solve, tests only), `flyingLap`, `runHeadless`.
- Data: `ROSTER`, `getDriver`, `leaguePool`, `skillParams`, `SKILL_TIERS`, `MISTAKE_TYPES` (6), `NEUTRAL/REF/TRAFFIC_PERSONA`, constants.

## How to run
- `node --test tests/core/ai.test.mjs` (prints every measured number with `# ai:`).
- `node tools/sim-race.mjs --track T6 --repeat 6 --laps 5` | `--event L3E7 --human 0.85 --log --short` | `--mode RUSH|EDGE|TA|ELIM|DUEL` | `--pace` | `--perf`.
- `node tools/ref-laps.mjs` (about 19 s; write) | `--check` | `--dry` | `--only T3,T10R` | `--event L1E5`.

## Measured (this run)
- Pace contract (flying laps, real sim): T1/T2/T3 at skills 0.5 / 0.75 / 1.0, worst 0.87 % (limit 2 %). Roster drivers, other classes and levels: ≤ 0.59 %.
- REF bot against referenceRun, all 11 layouts: worst −1.27 % (T11); A/B/C −0.34 / −0.74 / −0.14 %. Peak ρ ≤ 1.02 (T10 helix 1.047), stability ≥ 0.97, no deslot.
- 30 six-car races (T1/T2/T3 × 10 seeds, skills 0.60–0.75): all finish, 305 overtakes (10.2 per race, none without), 0.18 deslots per 10 car-laps,
  0 bumps, 0 side rubs, mean spread first to last 5.3 s. Solo mistakes on Sawhorse: 0.95 / 0.20 / 0.15 deslots per 10 laps at skill 0.5 / 0.75 / 1.0.
- Blocking test, all 24 drivers vs a scripted weaving attacker: never more than 1 change in a zone under attack, per-lap blocks ≤ budget.
- Recovery: re-slot → throttle 0.27 s later, pace back within 2 laps. Stand-in at skill 0.95 from P6: mean finish 1.33, 5.2 overtakes per race.
- Cost: 2.2–2.4 µs per driver per tick; 6-driver race 265× (T6) to 411× (T1) real time in Node (budget 20×).

## How the racing looks (sim-race logs, T2/T6/T8/T11 × 6 seeds, 5 laps)
- Field spread 5–15 s over 5 laps, about what the pace contract predicts (2–3 % between first and last skill) plus deslot losses.
- Order follows skill closely: the top-skill driver wins about 4 races in 6; upsets come from deslots and the start. 7–34 overtakes per race (count includes
  passes on deslotted cars). Faster cars get through (stand-in test, player from P6 to P1 in L3E7). Nobody trapped; no unfinished race.
- Contact (r1): Roxy behind a slower car on Lamp Loop bumps 7 times in 80 s at 2.2–2.6 m/s, ≥ 8 s apart, never near a corner;
  Kofi pushes at 0.4–0.8 m/s; a non-pusher never touches. In career fields contact stays rare (60 races: 2 Kofi pushes, 0 bump deslots).

## Changes this run (continuing an interrupted run)
- Fixed a trap (03 §12): an AI behind a stopped car waited for good. Now a stopped car ahead before the next zone window makes its lane cost 5 s (and lanes
  a double change crosses), and a car in the lane being left only counts as lead if it would be reached before the AI is laterally clear of it.
  Test rewritten: 21 parked placements (7 stations × 3 lanes), all passed without a hit. The old test asked for something impossible: a parked grid car before the first zone.
- REF test: 1 % on A/B/C as 03 §13 #1 states, 2 % on all layouts (task). ref.generated.js regenerated (L5E5 rushCount 8 → 7).

## Deviations (DECISIONS.md, 2026-12-11 ai)
- Pace solve is the calibrated model form (SPEC §2), not a per-race headless solve; `paceSolveSim` exists for the test only.
- Pushing never frees a stuck AI: a braked car cannot be pushed in this sim. A car parked within about LC_LEN after a zone start, in the arrival lane, is impassable for everyone.
- REF is 0.1–1.3 % *quicker* than 01's reference driver (design model said +0.7 % slower), because ρ* 1.02 peak beats a constant 0.96.

## Shims
- None.

## Known gaps
- 03 §13 #9 run at 30 races, not 200; #2 / #5 at 4–20 laps per layout, not 20 on all; #3 sampled (3 tracks × 3 skills + 6 roster/class/level cases), not the full grid.
- Contact needs the AI to be faster on a straight than the car ahead (corner closings are inside the no-punt zone), so in
  equal-car racing pushes and bumps are still rare; their feel is untested by a person. #29 (browser solve cost) not run.
- A rare hard rear-end in a braking zone behind a stand-in that brakes early (1 in 60 career races, before and after r1).

## Three things most likely to be wrong
1. Overtake counts include passes on cars that deslotted, so on-track passing is lower than the totals suggest; lane changes are frequent (about 4.5 per car-lap on T6).
2. Pack assist and the career skill tables decide how close races feel with a real player; only judged with an AI stand-in here.
3. RUSH ref values (rushCount, edgeTime) react to any change in lane logic: re-run `tools/ref-laps.mjs` after touching lanes.js or relations.js.
