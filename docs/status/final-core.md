# Status — final-round fixer, core area (src/core/**, tests/core/**)

STATE: COMPLETE 2026-12-14. Four items: R2-CORE-02 fixed, R3-SE-01 fixed, R3-SE-MEDAL-CORE fixed, R1-CORE-04 partly fixed
(Roxy's bump margin) and partly decided (contact frequency, Roxy's duel tell). DECISIONS: four "2026-12-14 final-core" lines.
SIM_VERSION stays 1 (no lap time changes; solo REF laps unchanged; two Overtake Rush REF events moved, see below).

## R2-CORE-02 car stopped in a zone — src/core/ai/lanes.js, driver.js, relations.js, perception.js
- `laneGuard(D, me)` (exported, called every tick from driver.js `update`): an ARMED request that is a doomed change is cancelled
  with the opposite edge before the sim's start test (inputs come first in a tick). Catches route (a): the sim re-arms a double's
  second leg / a queued edge when the first leg ends and starts it on the next tick. `L.guards` counts them.
- `doomedFrom(D, me, lane, pre)` (exported; `doomedChange` = `doomedFrom(D, me, me.lane, 0)`): every car ahead in or moving into
  the lane (a car alongside pulling out hid a stopped car 3.3 m on); shove = perceived a above my boosted thrust at its pre-shove
  speed × 1.15 (taken at that pre-shove speed, braking hard); for (delayP + 3) decision ticks after my own speed drops > 1 m/s in a
  tick (driver.js `ownBumpT`) any car within the clear length dooms it (route b, small shoves read +19 m/s²). steer(): doubles,
  their re-check and queued edges are judged from the lane in between (`pre` = rest of the first leg).
- relations.js stores the perceived lateral offset `r.d` (used by the traffic wall cap).
- Measured with the r2 verifier's /tmp/vlv2/zsq.mjs (36 runs each): stands mid-change > 1 s T2 0.75 2 → 0, T10 0.75 2 → 0,
  T3 0.95 1 → 0, T2 0.95 3 → 0. Full sweep (/tmp/fc/sweep.sh: T1–T11 × skill 0.6/0.75/0.95 × stop 0.1/0.3/0.5/0.7/0.9 × 4 seeds ×
  grid 1–3, longest and shortest zone, 3,960 runs): 0 stalls, longest 0.46 s. Marshal queues on the verifier's sets unchanged
  (zsq 17/9/11/12); r2's zonestop.mjs T1/T6/T3: 0 stalls, marshal queues 11/14/11 (r2 10/13/9).
- Later in the round: a car coming to rest first needs max(1 m, gMin or 3 m braking) + 0.5 m (`restMargin`; the follow rule stops
  gMin short: a change stood at u 0.48), no car is taken past the nearest car standing in that lane, gaps are advanced over the
  ticks since the tables (`r.time`), and perception.js keeps a re-slotted ghost passable while I am within CAR_LEN + 1 m of it
  (the sim keeps it a ghost then; braking for it held a car inside it at u 0.17 for 4 s).
- Not fixed (01's rule): a car that arrives within the clear length (9.6 m) of the stopped car, or with the free lane occupied
  alongside, queues until the marshal. The r2 trace claim "every car goes round" (zonestop2.mjs T1 1 4 0.25) was wrong: wren
  arrives with hollis alongside in lane 0 and tomas 30 m back in lane 2, then hits the player at 23 m/s and is 1 m behind it.
- Tests: tests/core/ai-zones.test.mjs: unit cases updated to the new relations shape + "doomed changes, final round" (hidden car,
  third-party shove at +119, own-bump window, second leg, laneGuard, stopped-car bound) + 12 replayed runs (longest 0.46 s; were 1.2–4.1 s).

## R3-SE-01 Rush wall on four lanes — src/core/sim/traffic.js, sim/lanes.js, ai/traffic.js
- `centreSpeed(track, s, d, v)` / `laneScale(track, s, d)` (sim/traffic.js, exported): wallCap gets centreline speeds (its gaps are
  centreline) from both the sim's and the AI's traffic driver; the cap is turned back into the rear car's lane.
- sim/lanes.js `nearTrafficBits(R, car)` (moved from traffic.js, exported) and `startLaneChanges`: a traffic car's change that would
  leave traffic claiming every lane within ±30 m is blocked at START (true state, cars in order); dropped at the window's end.
- wall.mjs (80 s, 12 seeds): T6 skill 0.6/0.8/0.9/1.0 and built-in driver 0.00 % under 30 m, shortest 33.9 m (was 18.6 m at 0.9,
  29.2 m for 0.64 s at 1.0). All 11 layouts at 0.4/1.0 (3 seeds): 0.00 %, shortest 31.6 m. Passes unchanged (T6 16.5 vs 16.4).
- Test: new tests/core/rush-wall.test.mjs (centreSpeed; T6 seed 2 @ 0.9, seed 3 @ 1.0, built-in seed 3: shortest wall ≥ 30 m).

## R3-SE-MEDAL-CORE — src/core/sim/result.js
- `lapWithin`, `medalsFor` exported; core copies meta's rule. Meta changed it during this round (ms compare → plain `lap <= limit`,
  margin moved into `lapLimit` thresholds), so core mirrors the plain compare and skips laps ≤ 0 like applyMedals.
- Test: new tests/core/medals.test.mjs (core vs meta on boundary laps, medalsFor vs medalForLap/applyMedals, a real TA run).

## R1-CORE-04 AI contact — src/core/ai/relations.js
- Roxy's bump window shuts `BUMP_LEAD_T` = 0.3 s of travel before 03 §2's corner margin: 2 of 7 bumps on a blocker landed 34–39 m
  beyond braking distance; now 0 of 9 (51–69 m). Push window unchanged. Lanes-off test tightened from > 25 m to ≥ 40 m.
- Decided, not changed (DECISIONS): contact frequency (opportunity-limited; a lane-hold "contact intent" was built, measured
  identical, removed) and Roxy's tell (0.42/0.37/0.33 self-deslots per duel at stand-in 0.85/0.9/0.95, 60 seeds; 2.3–2.5× per lap
  under pressure; reaching 0.6 costs the L2B duel band). New tests/core/ai-contact.test.mjs (lanes on, a blocker sits in the AI's
  lane: Roxy's own contacts inside 03's limits, ≥ 2 of them, Nell none, no contact deslots).

## Edits outside src/core and tests/core
- src/meta/data/ref.generated.js: regenerated with `node tools/ref-laps.mjs` (generated file): only the Rush events moved,
  L5E5 parLap 27.348 → 27.374 / edgeTime 30.4 → 30.2, L6E4 rushCount 15 → 13 / parLap 32.581 → 33.054 / edgeTime 31.3 → 24.3.
- sw-files.js + index.html modulepreload block: `node tools/build-sw-list.mjs` (content sums of edited core files; 207 files,
  version 62ed0faee631, no file added or removed). Other fixers' later edits make it stale again.
- docs/DECISIONS.md (four lines).

## Known gaps
- Queues behind a car that stopped within ~10 m of the follower still need the marshal (2–5 s); rear-ends at 20+ m/s into a
  suddenly stopped car are as common as before (perception delay; not touched).
- A third-party shove smaller than the thrust margin is still read as driving (the own-bump window only covers my own contacts).
- AI contact stays rare in races; Roxy's duel tell is below 03's band for AI stand-ins (decision for the lead / balance).

## Three things most likely to be wrong
1. `laneGuard` uses relations up to 3 ticks old; a request armed and started on the same decision tick is not re-checked by it.
2. The shove threshold uses MY car's thrust curve; in a mixed-class race a much stronger car could read as shoved (it then counts
   as braking hard, which only makes the AI more careful).
3. The traffic start veto can drop a level-3 traffic change for the whole window; Rush REF counts move with any traffic change.

## Tests run (2026-12-14, final code)
- `node --test tests/` → 480 / 480 pass (4 min 39 s). `node --test tests/core/` → 109 / 109 (2 min 24 s), incl. new
  medals (3), rush-wall (2), ai-contact (1), ai-zones (2).
- `node tools/ref-laps.mjs --check` → 384 values, worst drift 0.00 % (after the regeneration).
- `node tools/smoke.mjs` → SMOKE OK (after build-sw-list; before it the only failure was the stale sw-files.js).
- AI racing unchanged: 30 races 318 overtakes (r2 315), 0.23 deslots / 10 car-laps, 0 contact; park.mjs 30 / 30 DONE.
- Scratch scripts (not shipped): /tmp/fc/ (sweep.sh, zt.mjs, wallt.mjs, roxyp.mjs, roxyblock2.mjs, blockproto.mjs, pushsurvey.mjs).
