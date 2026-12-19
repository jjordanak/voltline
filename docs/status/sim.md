# Status — sim (race, car physics, lanes, contact, boost, modes, result, reference; src/core/index.js)

STATE: COMPLETE 2026-12-10; review r1 fixes 2026-12-13 (R1-CORE-01/02/03, see docs/status/review-core.md): run-time free lane and
time-based re-placement in Rush, the marshal rule, finished cars keep their distance. SIM_VERSION = 1 (GOLDEN re-recorded). No shims.
Review r2 (R2-CORE-01): a non-human car cut off at the end gets the leader's line time + its road gap (modes.js `passingTime`), times
never fall down the classification; 01's pace estimate stays for a human cut off by the timeout. SIM_VERSION still 1.

## Files
- `src/core/index.js` — the ONLY import point for everyone outside src/core (291 names: all constants, math, prng, the whole track module, the sim).
- `src/core/sim/`: `stats.js` (adapter 2.1/2.2), `physics.js` (longitudinal step, grip / ρ, stability, limit speed, brakeDist, laneGap), `car.js` (state),
  `lanes.js` (5), `contact.js` (6), `boost.js` (7), `progress.js` (laps, sectors, checkpoints, ranks, overtakes), `modes.js` (grid, ELIM, EDGE, end rule),
  `traffic.js` (RUSH), `result.js`, `snapshot.js`, `events.js`, `profile.js` + `reference.js` (15.7), `race.js` (createRace, tick order of 1.4).
- `tools/ref-run.mjs`, `tools/sim-smoke.mjs` (exports `createScriptedDriver`, `runRace`), `tests/core/sim.test.mjs` (§16 + invariants),
  `tests/core/sim-systems.test.mjs` (systems, modes, shapes, fuzz). Constants appended at the end of `src/core/constants.js`.

## API as built (import from `src/core/index.js`)
- `createRace(config)` → `{ step(inputs?), snapshot(), drainEvents(), result(idOrIndex), results(), carIndex(id), track, mode, config, carIds[], stats[] (CarStats per car), state, tick, time, internal }`.
  `inputs[carIndex] = { throttle, lane: -1|0|1 (one tick), boost (one tick) }`; null = no input. `internal` is for tests / tools only.
- RaceConfig = 01 §15.2 plus optional: `track` as `{ id, reverse, mirror }` | `{ slot: 'T6R' }` | `{ def }` | compiled Track; car `stats` as EffectiveStats or CarStats;
  car `gridSlot` (default index), `lane`, `startS`, `carId`, `stabDrainScale`; `rules { stabDrainScale 1, deslotTime 1.8, startCu 25, countdown 3, launch true, maxTime 1800, draftLen 1 }`;
  `meta { resultId, context, trackSlot, classId }` (copied to the result); `medals` (TA); `traffic { stats, count }` (RUSH). `cars[i].ai` is passed through untouched.
- `statsFromEffective(e)`, `makeStats(abs)`, `resolveStats(x)`, `checkStats`, `statsOutOfRange`, `STAT_RANGE`. CarStats = `{ accel, vTop, grip, brake, stabMax, stabRec, boostDur, chargeMul, mass, c0, vFree, vTopB, vFreeB, motorRamp }`.
- `stepLongitudinal(stats, st, throttle, env, dt = DT)` mutates and returns `st = { v, motor, brakeLvl, tRel, boostT, launchMul, launchT }` (+ `a`); `env = { draft, grade, scrub }`. The race calls this same function (tested bit-equal).
- `limitSpeed(track, stats, s, lane, rho = 0.96)` (station in metres, not a sample index), `limitSpeedRaw`, `brakeDist(stats, v0, v1)`, `gripState`, `stepStability`, `scrubOf`, `laneGap(track, sA, sB, d)`.
- `referenceProfile(track, stats, lane, { rho, brakeFactor, features }) → { vLim, vT }` (Float64Array(N)), `referenceThrottle(track, profile, s, v, factor?)`, `limitTable`, `tableAt`, `estimateLap`, `bestLaneOf`.
- `referenceRun(track, stats, { rho, laps = 3, lane | lanes, features, startS = 0, onTick }) → { lanes: [{ lane, standing, flying, lapTimes, deslots, minStab, maxRho, edgeTime, edgePoints, edgeCu }], bestLane, bestLap, lap[] }`, `withoutFeatures(track)`, `fillPar(track, key, run)`.
- `MODES`, `rushPace(count)`, `edgeFactor(car)`, `tangible(car)`, `SIM_VERSION`, `GENERATOR_VERSION`.

## Snapshot as built (two alternating buffers: the previous snapshot stays valid for exactly one more call; see DECISIONS)
`{ state: GRID|COUNTDOWN|RUNNING|FINISHING|DONE, mode, time, tick, trackId, trackKey, lanes, L, lapsTotal, duration, clock, deslotTime, order[] (car indices by position), cars[],
edge: { score, M, heat, corner } | null, rush: { count, level, fv, rhoT } | null, elim: { alive, lap } | null }`
car: `{ id, index, driver, carId, mode: GRID|RACING|DESLOTTED|FINISHED|ELIMINATED, ghost, p, s, lane, d, v, aLong, throttle, motor, brakeLvl, rho, edge, over, stab (0..1), phi (degrees, + = nose left),
load, draft, draftTarget (id | null), cu, boosting, boostT, lc: { state: IDLE|ARMED|CHANGING|ABORTING, dir, count, u, from, to, slope }, onStrip, onSlick, light, lapsDone, lastLap, bestLap, pos,`
additions: `cells, tRel, launch (NONE|HELD|PERFECT|NORMAL), launchMul, launchT, deslotT, ghostT, removed, finished, warp, lapTime, sector, gapAhead, gapLeader, lapClean }`.
While DESLOTTED the car keeps `p`, sits at `d` = its re-slot lane, `v = 0`, `stab = 0`; draw the tumble from the `deslot` event. World pose: `poseAt(track, s, d)`.

## Events as built (every event has `type`, `tick`, `simTime` = start of its tick, and `time` = the same EXCEPT on `lap` / `sector` / `finish`, where it is the lap / sector / total time (DECISIONS 2026-12-12; key effects on `simTime`; FIX(review-render)); `car` = id string, `ci` = car index)
`countdown{n}` `go` `launch{car,ci,kind}` `edgeEnter{car,ci}` `edgeExit{car,ci}` `overLimit{car,ci,rho}`
`deslot{car,ci,pos:{x,y,z},v,vFrac,tangent:{x,y,z = grade},normal:{x,y},side (+1 left, −1 right),cause:'grip'|'bump',by: id|null,s,d,lane,heading,phi}` `reslot{car,ci}` `ghostEnd{car,ci}` `marshal{car,ci}`
`laneArmed{car,ci,dir,count}` `laneCancel{car,ci}` `laneStart{car,ci,from,to}` `laneEnd{car,ci,lane,aborted}` `laneDenied{car,ci,reason:'edge'|'blocked'}` `sideRub{car,ci,other}`
`bump{rear,front,closing,kind:'push'|'bump',hitFront?,hitRear?}` `draftEnter{car,ci,target}` `draftExit{car,ci}` `boostFire{car,ci,boostT,cu}` `boostEnd{car,ci}` `boostEmpty{car,ci}` `cellFilled{car,ci,cells}`
`stripEnter{car,ci}` `stripExit{car,ci}` `slickEnter{car,ci}` `light{car,ci,on}` `sector{car,ci,index,time,best,at}` `lap{car,ci,lap,time,clean,best,outLap,at}` `finalLap{car,ci}`
`overtake{by,of,boost,draft}` `position{car,ci,from,to}` `finish{car,ci,pos,time}` `eliminated{car,ci,pos}` `edgeCorner{car,ci,corner,index,heat,M}` `rushPass{count,level}` `trafficSpawn{car,ci,s,lane}` `raceEnd{at}`
RaceResult: every key of 02 §1.5 (medal 0–4 and lapsUnder from `config.medals`), plus `id, trackKey, didFinish, eliminated, simVersion, ticks`. Before DONE `result()` is provisional with `finished: false`.

## How to run
- `node --test tests/core/sim.test.mjs tests/core/sim-systems.test.mjs`
- `node tools/ref-run.mjs [--only T6] [--variants] [--rho 1.04] [--no-features] [--json f]` — 11 layouts in 1.8 s; all 44 variants (72 runs) in 8.7 s, none deslots, every lane completes.
- `node tools/sim-smoke.mjs [--modes] [--track T8] [--laps n] [--seed n]` — measured, 6 cars with scripted drivers and a snapshot per tick: T1 213×, T6 487×, T11 895× real time (target 50×).
- Browser: the module graph loads in headless Chromium and a scripted 6-car race gives the same hash as Node (10446 ticks, hash 326739236; reference lap 18.69830077313027 in both).

## Acceptance values of 01 §16 (tolerance ±1.5 % unless §16 prints its own; measured → printed)
#1 0–20 1.225 → 1.22, 0–40 4.033 → 4.03, 39.71 → 39.7 after 100 m, top 46.00. #2 46→20 0.983 s / 33.6 m → 0.98 / 34; 46→0 1.683 s / 40.35 m → 1.68 / 40. #3 52.90 / 49.59 → 52.9 / 49.6.
#4 1.008 s, 82.40, 94.76, ramp 0.1854 → 1.01, 82.4, 94.8, 0.185. #5 1.617 s → 1.61 ± 0.02. #8 A 18.70 (lane 0), B 22.85 (lane 2), C 28.03 (lane 1) → 18.71 / 22.86 / 28.01; standing A 20.30.
#9 13.10 / 16.24 / 19.63 → 13.09 / 16.27 / 19.66. #10 peak ρ 1.012, deslot at 230.8 m, 7.01 s → 1.01, 231, 7.0. #12 at 1.04: 18.41 / 22.41 / 27.45, no deslot → 18.40 / 22.41 / 27.45; at 1.15 all three deslot.
#14 5.30 m, 13.81 m → 5.3, 13.9. #15 exact (∓3.125 m/s, −0.225 / −0.15). #18 1.30× survives (stability low 0.46), 1.40× deslots (threshold between 1.36 and 1.38). #6, #7, #16 are the track tests.
#17: run-twice identity + a golden hash of a scripted race (`GOLDEN` in sim.test.mjs); only V8 was available (Node 18, Chromium).
NOT reproduced as printed: **#11** lane 0 peak ρ 1.08 / stability 0.83, lane 2 1.01 / 1.00 (printed 1.16 / 0.63, 1.05 / > 0.98; ρ 1.16 needs 46.4 m/s, above the Nib's top speed).
**#8 best lane of C**: lane 2 (27.98) not lane 1 (28.03). **#13**: 2.24–2.73 s at the eight corner mid-points, mean 2.56 (printed 2.3–2.6). Also: `brakeDist` is 5–8 % long (printed "within 5 %");
Edge Run base points of the reference at 0.96, 60 s / 75 s: A 5045 / 6835, B 4342 / 5424, C 4251 / 5561 (printed 4550 / 6140, 3710 / 4570, 4190 / 5470); mean heat 0.40 / 0.29 / 0.31 (printed 0.29–0.35).
Reference laps of T4–T11 against 01 §11's targets (class reference car, best lane): T4 18.67 / 20, T5 27.84 / 28, T6 26.33 / 25, T7 30.12 / 30, T8 34.48 / 33, T9 28.17 / 27, T10 37.54 / 36, T11 35.00 / 36.

## Deviations from the design (all in docs/DECISIONS.md, 2026-12-10 sim)
Snapshot double buffer and time convention; no brake build-up before the first throttle on the grid; finished cars cruise 1 s then self-drive at 15 m/s, ≥ 3 m behind the car ahead, never deslot;
marshal ghost for a stalled car with a queue behind it; Rush: free lane for the whole run, re-placement 4 s ahead (≥ 120 m) (DECISIONS 2026-12-13 review-core);
the race keeps stepping after DONE; `limitSpeed` honours the load clamps; Rush traffic is created and (by default) driven by the sim, counts once per placement, no `position` events;
third lane request in a zone stays armed; bump blame window 1.0 s; DUEL best lane from `estimateLap` unless `track.par.lap` is filled; `RaceConfig.grid` (9.6) is not read (per-car `gridSlot`, 15.2);
`avoidLane` lane swaps are the session's job (pass `lane` for both cars); phi swings through zero between opposite corners instead of jumping sign.

## Known gaps
- Squeeze, jump, tunnel, per-lane banking: no sim code (cut by SPEC). `recordLap` / `LapTrace` dropped (SPEC §1). `track.par` is only filled in memory by `tools/ref-run.mjs`.
- Side rubs and bump-caused deslots are unit-tested but almost never occur in scripted or fuzzed races (0 side rubs in 60 random races); their feel is untested.
- `gapAhead` / `gapLeader` update only at 50 m checkpoints and are 0 in RUSH. ELIM `marginToNext` for non-winners is minus the checkpoint gap to the leader at elimination.
- No balance work: Rush pace levels, Edge thresholds and lap targets of T4–T11 are as measured above, not tuned (T4 is 6.6 % quick, T6 5.3 % slow).

## Three things most likely to be wrong
1. Edge Run chain: corners taken under braking for the next corner come out cold even for the reference at ρ* 0.96 (B: 3 of 22, C: 2 of 18), which resets M to 1; 02's score thresholds must come from the REF bot on the real sim, not from 01's printed base points.
2. Overtake Rush: pass counts now rise with skill (wren 0.4 → 1.0: 8.8 → 14.3 on T1, 9.0 → 11.5 on T9) but were only judged by numbers; a re-placed car pops in 120–240 m ahead.
3. The launch rule (no brake before the first throttle) and the finished-car behaviour are my readings of 2.5 / 1.3; if the HUD or AI assumes the brake builds on the grid, or that a finished car brakes at once, they will be off by up to 0.25 s.
