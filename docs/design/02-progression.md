# Voltline — 02 Progression, Economy and Long-Term Replayability

Status: design v1, implementable. Owner domain: `src/meta/*` (save data, career, economy, missions, achievements) plus the data the garage, results and menu screens display.
Reads from: `00-concept.md` (fixed direction). This document deepens it; it does not change the direction.

Every number in this document is a shipped default. Every table is meant to be copied into a data module as literals. Items marked **(stretch)** can be cut without touching anything else.

Precedence if two design documents disagree: the gameplay document wins on physics, track content and mode rules; this document wins on rewards, prices, unlock order, objectives and the persistent state of the meta game.

---

## 0. Decisions at a glance

| Topic | Decision |
|---|---|
| Career size | 6 leagues x 9 events (8 regular + 1 rival duel) = **54 events, 162 stars** |
| Progress chain | Stars open the rival duel; beating the rival opens the next league. Total-star gates: **12 / 30 / 50 / 72 / 96 / 122** |
| Car classes | 4: **C** (Club), **B** (Sport), **A** (Pro), **S** (Hyper). Every event is single-class |
| Cars | **10** original cars: C x3, B x3, A x2, S x2. 1 starter, 5 bought with coins, 4 won from rivals |
| Upgrades | **6 tracks x 6 levels** per car (36 purchases per car, 360 in the game). Cost = level base x track weight x class multiplier |
| Tuning | 2 free sliders, each -4..+4: **Gear ratio** (after rival 1) and **Magnet strength** (after rival 3), saved per car per track |
| Currency | **One currency: coins.** No premium currency, no real money, no timers, no energy, no random loot boxes, no ads |
| Player level / XP | **Cut** (section 10). The only XP-like system is per-car **mastery**, driven by that car's odometer and paying cosmetics |
| Daily loop | 3 daily missions (from 33 templates) + 1 Daily Challenge in a loaner car + a 7-day streak cycle with shields |
| Achievements | **45 achievements, 143 tiers**, 78,550 coins in total |
| Day boundary | **Local calendar date** of the device (`YYYY-MM-DD`). One clock for missions, streak, Daily Challenge |
| Expected pace | Beat the final rival: **~7.4 h**. All 162 stars: **~13.3 h**. Own and max everything: **~26-31 h** |
| Total coin sink | **568,840** coins (upgrades 493,540, cars 42,900, cosmetics 32,400) |
| Save | One JSON document, `schema: 1`, written to two alternating localStorage slots with a checksum |

Design rules that hold everywhere:

1. **Everything pays.** Every finished event gives coins, even last place. Nothing the player does can reduce coins, stars, medals or unlocks. There is no softlock: a player who cannot pass an event can always replay earlier events, buy upgrades and return.
2. **Skill first, garage second.** Upgrades help by roughly 4% of performance rating per uniform level. Star objectives 2 and 3 are driving-skill objectives, and the competitive modes (Ranked, Daily Challenge, ghost links) neutralise the garage (section 6.2.6 and 8.3).
3. **Deterministic rewards.** The player always sees exactly what an action will pay before doing it.
4. **Derived, not stored.** Anything that can be computed from stored state (unlock status, total stars, mastery level, achievement progress, performance rating) is computed, never saved.

---

## 1. Contracts with the other domains

This section is the interface. If you are implementing gameplay, AI, UI or rendering, this is the part you need.

### 1.1 Notation and global constants

| Symbol | Meaning | Value |
|---|---|---|
| `M[L]` | League economy multiplier, L = 1..6 | 1.0, 1.3, 1.7, 2.2, 2.8, 3.5 |
| `EM` | Player's economy multiplier = `M[highest league unlocked]` | 1.0 .. 3.5 |
| `KM[class]` | Class multiplier for non-career purses | C 1.0, B 1.7, A 2.8, S 3.5 |
| `TM[tier]` | Ranked tier multiplier, tier index 0..5 | 1.2, 1.7, 2.2, 2.8, 3.4, 4.0 |
| `PURSE_RATE` | First-place coins per 100 s of event at multiplier 1.0 | 150 |
| `round10(x)` | Round to the nearest 10, halves up, minimum 10: `max(10, floor(x / 10 + 0.5) x 10)` | |
| `P`, `PL` | Reference total time and reference lap for an event (1.3) | per event |
| `RE` | Reference edge time for an event (1.3) | per event |
| Upgrade level | Integer 0..6 per upgrade track; "uniform level k" = all six tracks at k | |

All coin values are integers. Every multiplied coin amount is passed through `round10`.

### 1.2 Track slots (what this document calls the tracks)

The gameplay designer names and builds the tracks. Career data refers to **track slots** `T1`..`T11`; one mapping table `slot -> trackId (+variant)` binds them to real tracks. Lanes are numbered **1..N from left to right in the direction of travel**.

| Slot | Concept | Venue | Lanes | Signature features this design relies on | Assumed lap (class first used) | First used |
|---|---|---|---|---|---|---|
| T1 | Short oval | Workshop table | 3 | Two banked 180-degree turns, one lane-change zone on each straight | 16 s (C) | League 1 |
| T2 | Hairpin kidney: a kidney-shaped loop with one hairpin and one chicane | Workshop table | 3 | First real braking zone | 22 s (C) | League 1 |
| T3 | Figure-8 with bridge | Neon arcade | 3 | Overpass; each lane is inside for one loop and outside for the other | 24 s (C) | League 2 |
| T4 | Charge-strip triangle: three corners of different radius | Neon arcade | 3 | Charge strip in one lane of the main straight | 20 s (C) | League 2 |
| T5 | Crest and hairpins: technical circuit | Night city rooftop | 3 | Two hairpins, one blind crest before a corner | 28 s (B) | League 3 |
| T6 | Four-lane sweeper: fast open curves and a long back straight | Night city rooftop | 4 | Drafting and wide overtaking | 25 s (B) | League 3 |
| T7 | Hill circuit with jump | Desert canyon at dusk | 3 | Two crests, one jump with a minimum-speed gate | 30 s (B) | League 4 |
| T8 | Double figure-8 with squeeze | Desert canyon at dusk | 3 | Two bridges, one squeeze section (3 lanes merge to 2) | 33 s (B) | League 4 |
| T9 | Two-lane tunnel circuit | Ice cave | 2 | Tunnel, slick patches alternating between the two lanes | 27 s (A) | League 5 |
| T10 | Endurance spiral: the longest regular lap | Ice cave | 3 | Banked spiral climb, chicanes, one slick patch | 36 s (A) | League 5 |
| T11 | Grand circuit | Finale (see note) | 4 | At least one of every feature that ships | 36 s (S) | League 6 |

Rules for the mapping:

- **Reverse variants.** League 6 uses `T2R, T4R, T6R, T8R, T9R, T10R` (the same layout driven the other way). If a layout cannot be reversed (the jump on T7 is the reason T7R is not used), substitute the mirrored layout; if mirroring is not available either, use the forward layout. Reference values (1.3) are regenerated for whatever is shipped.
- **Fewer than 11 layouts.** Must-have slots are T1, T2, T3, T5, T6, T8, T10, T11. If the others are cut, map T4 -> T1 with a charge strip added, T7 -> T5 reversed, T9 -> T10 reversed. Event data does not change.
- **Lap-time drift.** The "Length" column in the event tables is authoritative for laps. If a shipped track's reference lap differs from the assumed lap by more than 20%, recompute that event's laps as `round(nominalSeconds / PL)` clamped to 2..8, and its purse from the new nominal seconds.
- **Finale venue.** T11 wants its own venue (a "grand arena"). **(stretch)** If a sixth venue is cut, T11 uses the rooftop venue with a distinct "finals night" palette.

### 1.3 The reference bot and the `ref` block

Time, edge and score objectives are written as multiples of reference values so that this document does not depend on final track geometry.

**REF bot** = the AI driver at `skill = 1.00` (1.4), with mistake injection off and any catch-up assist off, driving the **class reference car** (C: Nib, B: Filament, A: Glint, S: Arclight) at a given uniform upgrade level with neutral tuning, alone on the track.

A Node tool in `tools/` runs the REF bot through the headless sim and writes, for every career event:

```json
"ref": { "level": 3, "parTime": 103.4, "parLap": 20.1, "edgeTime": 31.0, "edgeScore": null, "rushCount": null }
```

| Field | Definition |
|---|---|
| `level` | Uniform upgrade level used = the event's "AI / ref level" column |
| `parTime` (`P`) | REF total time for the event's lap count from a standing start, seconds |
| `parLap` (`PL`) | REF best lap in that run, seconds |
| `edgeTime` (`RE`) | Seconds the REF bot spent in the edge band during that run |
| `edgeScore` | EDGE events only: REF bot's Edge Run score over the event duration |
| `rushCount` | RUSH events only: REF bot's pass count over the event duration, with the event's standard traffic |

The tool's output is the starting point; shipped values are literals in the career data and may be hand-tuned after playtests. A unit test fails if a stored value differs from a fresh simulation by more than 1.5% (so a physics change cannot silently invalidate the objectives).

**Medal thresholds derived from the REF bot** (`PLk` = REF flying lap at uniform level k for that track and class):

| Medal table | Bronze | Silver | Gold | Volt |
|---|---|---|---|---|
| Time Attack, per track per class (lap time, lower is better) | 1.08 x PL0 | 1.03 x PL0 | 1.00 x PL3 | 0.985 x PL6 |
| Edge Run, per event (score, higher is better) | 0.50 x ref.edgeScore | 0.72 x | 0.92 x | - |
| Overtake Rush, per event (passes, higher is better) | 0.55 x ref.rushCount | 0.75 x | 0.95 x | - |

Time medals round to 0.01 s. Edge scores round to the nearest 10 points. Rush counts round to the nearest integer and are then forced strictly increasing (silver >= bronze + 1, gold >= silver + 1). Medal indices everywhere: `0` none, `1` bronze, `2` silver, `3` gold, `4` volt.

### 1.4 AI difficulty parameters set by this document

Each event sets two numbers; the AI designer owns everything else about how drivers behave.

| Parameter | Range | Meaning |
|---|---|---|
| `ai.level` | 0..6 | Uniform upgrade level applied to every AI car in the event. AI cars are real roster cars of the event's class, using the same upgrade math as the player (section 4) |
| `ai.skill` | 0.50..1.00 | Skill of the **best** AI driver in the field. The k-th best AI driver has `skill - 0.03 x (k - 1)` |

Calibration contract for skill (the AI designer must hit this within 1%): a clean lap by an AI of skill `s` takes `PL / (0.86 + 0.14 x s)`. So skill 1.00 = REF pace, 0.75 = 3.6% slower, 0.50 = 7.5% slower. Lower skill also means more frequent human-style mistakes; that is the AI designer's curve.

Other fixed rules: AI use neutral tuning except rivals, whose setups are listed in 2.5. In career the player starts **last on the grid** (P6 of 6, P4 of 4) unless the event table says otherwise; in a duel the two cars start side by side with the rival on the better lane. The "Rec. PR" shown to the player for an event is the performance rating (3.3) of the class reference car, or the rival's car, at `ai.level`.

### 1.5 The `RaceResult` this domain consumes

The sim (or the mode controller on top of it) hands exactly one `RaceResult` to `src/meta` when an event ends. Meta never looks at sim internals.

```json
{
  "resultId": "r_18f3a9c2_0412",
  "context": "career:L2E3",
  "mode": "RACE",
  "trackId": "<gameplay id>", "trackSlot": "T4", "classId": "C", "carId": "nib",
  "finished": true,
  "fieldSize": 6, "gridPos": 6, "position": 2,
  "positionAtLapEnd": [5, 4, 3, 2, 2],
  "totalTime": 104.82, "lapTimes": [23.9, 20.4, 20.1, 20.3, 20.1], "bestLap": 20.1,
  "marginToNext": -1.34,
  "fastestLapOfRace": true,
  "deslots": 1, "nearSaves": 2, "maxDeslotSpeedFrac": 0.81,
  "edgeTime": 27.4, "longestEdgeChain": 3.1, "edgeScore": 0,
  "overtakes": 6, "boostOvertakes": 2, "draftOvertakes": 1, "timesPassed": 2,
  "boostsFired": 5, "draftTime": 11.2,
  "laneChanges": 7, "laneTime": [12.0, 61.3, 31.5],
  "hitsGiven": 1, "hitsTaken": 0, "cleanLaps": 3, "ledLaps": 0,
  "medal": 0, "lapsUnder": { "bronze": 0, "silver": 0, "gold": 0 },
  "distanceM": 4710
}
```

| Field | Exact definition |
|---|---|
| `resultId` | Unique per run. Meta ignores a result whose id it has already committed (idempotent commit) |
| `context` | `career:<eventId>`, `daily:<YYYY-MM-DD>`, `ranked`, `ta:<slot>:<class>`, `ghost:<hash>`, `versus` |
| `finished` | `false` if the player quit, restarted, or the app was closed mid-event. An unfinished result commits **nothing** (no coins, stats, mission progress or stars) |
| `fieldSize`, `gridPos` | Cars that started including the player (1 in solo modes), and the player's grid position |
| `position` | Final rank, 1-based. Solo modes: 1. Elimination: 1 = winner, `fieldSize` = first car eliminated. Ties are resolved by the sim |
| `positionAtLapEnd` | Player's rank at the end of each completed lap |
| `totalTime`, `lapTimes`, `bestLap` | Seconds. Time Attack: timed laps only (the out-lap is excluded from all three). EDGE and RUSH: `totalTime` is the event duration |
| `marginToNext` | If `position == 1`: seconds between the player and second place at the flag (positive). Otherwise: minus the gap to the winner |
| `fastestLapOfRace` | Player set the best single lap of all cars |
| `deslots` | Number of times the player's car deslotted |
| `nearSaves` | Times the stability buffer fell to 10% or less and then recovered to 50% or more without a deslot |
| `maxDeslotSpeedFrac` | Highest `speed / car top speed` at the moment of any deslot in this run (0 if none) |
| `edgeTime` | Seconds with `0.85 <= rho <= 1.00` (the gameplay document owns the exact band; this document only needs the total) |
| `longestEdgeChain` | Longest uninterrupted stretch inside the edge band, seconds |
| `edgeScore` | Edge Run score. 0 in other modes |
| `overtakes` | Times the player moved ahead of another car on track position. In RUSH this is the rush count. Passing a car that is deslotted or re-slotting does not count |
| `boostOvertakes` | Overtakes completed while the player's boost was active |
| `draftOvertakes` | Overtakes completed within 2.0 s of leaving a draft ("slingshot") |
| `boostsFired` | Number of boost activations |
| `draftTime` | Seconds inside another car's draft zone |
| `laneChanges` | Executed lane changes (armed requests that never executed do not count) |
| `laneTime[i]` | Seconds spent in lane i+1, counted from the first crossing of the start line. Time while mid-change counts toward the destination lane |
| `hitsGiven` / `hitsTaken` | Same-lane contacts where the player was the rear car / the front car |
| `cleanLaps` | Completed laps with no deslot and no contact given or taken |
| `ledLaps` | Number of entries equal to 1 in `positionAtLapEnd` |
| `medal`, `lapsUnder` | Time Attack and time-based Daily Challenge only: medal index for `bestLap`, and how many timed laps were at or under each medal time, computed by the mode controller from the medal times in `eventConfig` (it needs them for the HUD anyway). Meta recomputes both from `lapTimes` and treats its own values as authoritative |
| `timesPassed` | Times another car moved ahead of the player. Informational |
| `distanceM` | Metres driven by the player in this run |

### 1.6 The `EffectiveStats` this domain provides

Before every event, meta gives the sim one `EffectiveStats` object per car (player and AI use the same function). All values are dimensionless multipliers; **1.00 = the gameplay baseline, and the baseline is defined as a stock Nib with neutral tuning.**

```json
{
  "motor": 1.105, "topSpeed": 1.05, "grip": 1.05, "stability": 1.12, "stabilityRecovery": 1.10,
  "braking": 1.10, "boostCap": 1.06, "boostCharge": 1.04, "mass": 0.95, "contactMass": 1.00
}
```

(The example is a Nib with Motor 3, Tires 2, Magnet 2, Brakes 2, Capacitor 1, Chassis 2 and neutral tuning.)

| Field | The gameplay baseline constant it multiplies |
|---|---|
| `motor` | Drive force. Straight-line acceleration must scale with `motor / mass` |
| `topSpeed` | Terminal speed on a flat straight without boost |
| `grip` | `a_max`, the lateral grip limit |
| `stability` | Capacity of the stability buffer |
| `stabilityRecovery` | Refill rate of the stability buffer when back under the limit |
| `braking` | Off-throttle deceleration |
| `boostCap` | Boost meter capacity (seconds of boost from a full meter). Boost thrust itself is not changed by anything in this document |
| `boostCharge` | Boost charge rate from every source |
| `mass` | Mass used for acceleration only |
| `contactMass` | Mass used for car-to-car contact. Equals the car's base `mass` and ignores the Chassis upgrade, so an upgrade can never make a car worse in contact |

How the object is computed is specified in sections 3 (base stats), 4 (upgrades) and 5 (tuning).

### 1.7 Feature unlock schedule

Unlocks are derived from career state. Nothing unlocks by timer.

| Feature | Unlocks when |
|---|---|
| Career, League 1 | After the shakedown tutorial (section 12) |
| Garage: upgrades, paint | First finish of `L1E1` |
| Versus (two players, one device) | First finish of `L1E1` |
| Daily missions | First finish of `L1E2` |
| Time Attack free play, ghost challenge links | First finish of `L1E3` |
| Daily Challenge, streak | First finish of `L1E3` |
| Ranked ladder | Rival 1 beaten |
| Gear ratio tuning | Rival 1 beaten |
| Magnet strength tuning | Rival 3 beaten |
| Class B / A / S licence | Rival 2 / 4 / 5 beaten |
| Overdrive **(stretch)** | Rival 6 beaten |

A track slot is available in Time Attack free play once the league that introduces it is unlocked; a class is available once the player holds its licence and owns a car of that class.

### 1.8 What `src/meta` exposes

Pure functions over the save object, no DOM, Node-testable. Names are indicative; the shapes are the contract.

| Function | Returns |
|---|---|
| `effectiveStats(save, carId, trackSlot)` and `effectiveStatsFor(carId, uniformLevel, tune)` | `EffectiveStats` for the player's car / for an AI car |
| `performanceRating(stats)` | Integer PR (3.3) |
| `eventConfig(eventId)` | The event record of section 2.7 including `ref`, thresholds and purse |
| `careerView(save)` | Per league and event: locked / open / passed, stars, what is missing for the next unlock |
| `commitResult(save, result)` | New save + `RewardBreakdown` (6.2.8) + list of notifications |
| `buyUpgrade`, `buyCar`, `buyCosmetic`, `setTuning`, `equip` | New save or a typed refusal (`not_enough_coins`, `locked`, `max_level`, `already_owned`) |
| `rollDay(save, today)` | New save with missions, streak, Daily Challenge and season rolled to `today` |
| `dailySpec(dayKey)` | The Daily Challenge definition for that date (8.3) |

---

## 2. Career

### 2.1 Structure

| # | League | Venue | Class | Track slots | AI level range | Lead AI skill range | `M` | Coins per star | Rival gate (total career stars) | Rival |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Workbench Cup | Workshop table under a lamp | C | T1, T2 | 0-2 | 0.50-0.64 | 1.0 | 60 | 12 | Pip Tamsin |
| 2 | Arcade Series | Neon arcade | C | T3, T4 | 2-5 | 0.60-0.72 | 1.3 | 80 | 30 | Roxy Halide |
| 3 | Rooftop League | Night city rooftop | B | T5, T6 | 0-3 | 0.66-0.80 | 1.7 | 100 | 50 | Jun Okabe |
| 4 | Canyon Trophy | Desert canyon at dusk | B | T7, T8 | 3-5 | 0.74-0.86 | 2.2 | 130 | 72 | Sable Reyes |
| 5 | Glacier Masters | Ice cave | A | T9, T10 | 0-4 | 0.80-0.92 | 2.8 | 170 | 96 | Freya Isdal |
| 6 | Voltline Grand Prix | All five venues + finale | C, B, A, S (two events each, then the final) | T2R, T4R, T6R, T8R, T10R, T9R, T11 | C 6, B 5, A 5, S 2-3 | 0.86-0.97 | 3.5 | 210 | 122 | Cas Halloran, the Champion |

Why League 6 is multi-class: it makes every class the player has invested in matter again at the end, and it turns the upgraded early cars into something other than museum pieces.

### 2.2 Rules

**Unlocking**

1. League 1 is open after the tutorial. League N+1 opens when the rival of league N has been beaten (star 1 of `L<N>B`).
2. Inside an open league, regular events `E1` and `E2` are open immediately. Event `Ek` (k = 3..8) opens when at least `k - 2` regular events of that league have star 1. So the player always has up to two unbeaten events to choose from and is never stuck behind a single event.
3. The rival duel `L<N>B` opens when **both** hold: total career stars >= the league's gate, and at least 6 of the league's 8 regular events have star 1.
4. Entering an event needs an owned car of the event's class. This can never block progress: the starter is class C, and the first car of classes B, A and S is the prize for beating rivals 2, 4 and 5.
5. Gates count stars from every league, so going back to earlier events for missed stars always helps.

Gate arithmetic (stars available before each rival, counting earlier rivals' stars): 24, 51, 78, 105, 132, 159. Gates are 50%, 59%, 64%, 69%, 73%, 77% of that. A player averaging 2 stars per event clears the first three gates without revisiting anything and needs about 2, 6 and 8 extra stars for gates 4, 5 and 6.

**Playing**

6. Any open event can be replayed without limit. Every finished run pays its full purse (6.2.1). There is no retry cost.
7. Restart and quit are always available from the pause menu. A restarted or quit run is not `finished` and commits nothing.
8. Grid: the player starts last (P6 of 6, P4 of 4). `L1E1` is the exception (P3 of 4). On the 2-lane slot T9 the field is 4 cars and the pass condition is top 2. Duels start side by side.
9. If an objective restricts lanes (`avoidLane`), the player's grid slot is placed in an allowed lane.
10. Elimination: at the end of each lap the last car still running is eliminated; with a field of 6 the event lasts 5 laps. When the player is eliminated the event ends immediately as `finished` with that position.

**Stars**

11. Every event has exactly 3 stars. Star 1 is the **pass condition** and is always an outcome (position, medal, score tier). Stars 2 and 3 are harder or sideways objectives.
12. Each star is evaluated independently on every finished run. A run can earn several stars; a star, once earned, is permanent. Stars 2 and 3 do not require star 1 in the same run unless their own expression says so (most include a position clause to prevent crawling for a "no deslots" star).
13. Each star pays its league's star value once, at the moment it is first earned.
14. Stored as a 3-bit mask per event: bit 0 = star 1, bit 1 = star 2, bit 2 = star 3.

**Help when stuck**

15. No rubber-band on rewards or objectives. If the player fails star 1 of the same event 3 times in a row and can afford at least one upgrade for the car used, the results screen highlights the cheapest upgrade with its PR gain ("Rec. PR 234, yours 217"). This is a hint, not a change in difficulty.

### 2.3 Star objective grammar

A star is the logical AND of 1 to 3 clauses. In the event tables clauses are joined with `+`.

| Clause | True when | `RaceResult` field |
|---|---|---|
| `pos<=N`, `pos=1` | Final rank is N or better | `position` |
| `win` | Duel only: player finished ahead of the rival (same as `pos=1`) | `position` |
| `time<=k P` | `totalTime <= k x ref.parTime` | `totalTime` |
| `bestLap<=k PL` | `bestLap <= k x ref.parLap` | `bestLap` |
| `medal>=X` | Time Attack medal for the best lap is X or better (medal table of the event's track and class) | `medal` |
| `lapsUnder>=N@X` | At least N timed laps of this session are at or under medal X's time | `lapsUnder[X]` |
| `score>=X` | Edge Run score reaches this event's X threshold | `edgeScore` |
| `passes>=N` | At least N overtakes. In RUSH events: `passes>=X` uses this event's bronze / silver / gold pass thresholds | `overtakes` |
| `deslots=0`, `deslots<=N` | Deslot count | `deslots` |
| `edge>=k RE` | `edgeTime >= k x ref.edgeTime` | `edgeTime` |
| `boosts>=N`, `boosts<=N`, `boosts=0` | Number of boost activations | `boostsFired` |
| `draft>=Ns` | Seconds spent drafting | `draftTime` |
| `laneChanges<=N` | Executed lane changes | `laneChanges` |
| `avoidLane(i)` | Zero seconds in lane i | `laneTime[i-1] == 0` |
| `laneShare(i)>=x` | `laneTime[i-1] / sum(laneTime) >= x` | `laneTime` |
| `hitsGiven=0` | The player never rear-ended another car | `hitsGiven` |
| `ledLaps>=N`, `ledLaps=N` | Lap ends at which the player was first | `ledLaps` |
| `margin>=Ns` | Won by at least N seconds | `marginToNext` |

In the tables `<=` and `>=` are printed as ≤ and ≥. Machine form (one star):

```json
{ "all": [ { "k": "pos", "op": "<=", "v": 3 }, { "k": "edge", "op": ">=", "v": 0.70, "unit": "RE" } ] }
```

Clause census over all 162 stars: `pos` 78, `passes` 20, `score` 18, `win` 18, `deslots` 17, `medal` 14, `hitsGiven` 5, `time` 5, `boosts` 4, `lapsUnder` 4, `ledLaps` 4, `margin` 4, `edge` 3, `bestLap` 2, `draft` 2, `laneChanges` 2, `avoidLane` 1, `laneShare` 1. The pattern the player learns: star 1 = get on the podium (or bronze), star 2 = usually win (or silver), star 3 = a twist on how you drive.

### 2.4 Every event

Column notes. **Length**: laps with nominal seconds, or a fixed duration for EDGE and RUSH; Time Attack counts timed laps after one out-lap. **Field (grid)**: cars including the player, and the player's grid position. **AI / ref level**: uniform upgrade level of the AI cars; for EDGE and RUSH the level of the REF bot that sets the thresholds (and of RUSH traffic); for Time Attack the upgrade level the star objectives are tuned around. **AI skill**: the best AI driver (1.4). **Rec. PR**: shown to the player. **Purse**: coins for first place / gold tier.

#### League 1 — Workbench Cup (Class C)

| ID | Event | Mode | Track slot | Class | Length | Field (grid) | AI / ref level | AI skill | Rec. PR | Purse | Star 1 (pass) | Star 2 | Star 3 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L1E1 | Switch On | RACE | T1 short oval | C | 3 laps (~51 s) | 4 (P3) | 0 | 0.50 | 200 | 80 | `pos≤3` | `pos=1` | `deslots=0` |
| L1E2 | Table Stakes | RACE | T1 short oval | C | 5 laps (~83 s) | 6 (P6) | 0 | 0.53 | 200 | 120 | `pos≤3` | `pos=1` | `pos≤3 + boosts≥3` |
| L1E3 | Lamp Light Laps | TA | T2 hairpin kidney | C | 4 timed laps (~106 s) | solo | 0 (rec) | - | 200 | 160 | `medal≥bronze` | `medal≥silver` | `lapsUnder≥2@silver` |
| L1E4 | Solder Sprint | RACE | T2 hairpin kidney | C | 4 laps (~91 s) | 6 (P6) | 1 | 0.55 | 208 | 140 | `pos≤3` | `pos≤2 + deslots=0` | `pos=1` |
| L1E5 | Edge of the Desk | EDGE | T1 short oval | C | 60 s | solo | 0 (ref) | - | 200 | 90 | `score≥bronze` | `score≥silver` | `score≥silver + deslots=0` |
| L1E6 | Last Car Standing | ELIM | T2 hairpin kidney | C | 5 laps (~113 s) | 6 (P6) | 1 | 0.56 | 208 | 170 | `pos≤3` | `pos=1` | `ledLaps≥3` |
| L1E7 | Rush Hour | RUSH | T1 short oval | C | 75 s | solo | 0 (ref) | - | 200 | 110 | `passes≥bronze` | `passes≥silver` | `passes≥silver + hitsGiven=0` |
| L1E8 | Workbench Final | RACE | T2 hairpin kidney | C | 6 laps (~135 s) | 6 (P6) | 2 | 0.60 | 217 | 200 | `pos≤3` | `pos=1` | `time≤1.06P` |
| L1B | Rival: Pip Tamsin | DUEL | T2 hairpin kidney | C | 5 laps (~113 s) | 2 (P2) | 2 (Thimble) | 0.64 | 223 | 170 | `win` | `win + margin≥2.0s` | `win + deslots=0` |

#### League 2 — Arcade Series (Class C)

| ID | Event | Mode | Track slot | Class | Length | Field (grid) | AI / ref level | AI skill | Rec. PR | Purse | Star 1 (pass) | Star 2 | Star 3 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L2E1 | Insert Coin | RACE | T3 figure-8 + bridge | C | 4 laps (~99 s) | 6 (P6) | 2 | 0.60 | 217 | 190 | `pos≤3` | `pos=1` | `passes≥6` |
| L2E2 | Crossover | TA | T3 figure-8 + bridge | C | 4 timed laps (~115 s) | solo | 3 (rec) | - | 225 | 220 | `medal≥bronze` | `medal≥silver` | `medal≥gold` |
| L2E3 | Charge Lane | RACE | T4 charge-strip triangle | C | 5 laps (~103 s) | 6 (P6) | 3 | 0.62 | 225 | 200 | `pos≤3` | `pos≤3 + boosts≥5` | `pos=1 + deslots=0` |
| L2E4 | Neon Drift | EDGE | T4 charge-strip triangle | C | 70 s | solo | 3 (ref) | - | 225 | 140 | `score≥bronze` | `score≥silver` | `score≥gold` |
| L2E5 | High Score | RUSH | T3 figure-8 + bridge | C | 80 s | solo | 3 (ref) | - | 225 | 160 | `passes≥bronze` | `passes≥silver` | `passes≥gold` |
| L2E6 | Sudden Death | ELIM | T4 charge-strip triangle | C | 5 laps (~103 s) | 6 (P6) | 3 | 0.64 | 225 | 200 | `pos≤3` | `pos=1` | `pos=1 + boosts=0` |
| L2E7 | Keep Right | RACE | T3 figure-8 + bridge | C | 5 laps (~123 s) | 6 (P6) | 4 | 0.66 | 234 | 240 | `pos≤3` | `pos=1` | `pos≤3 + avoidLane(1)` |
| L2E8 | Arcade Final | RACE | T4 charge-strip triangle | C | 7 laps (~143 s) | 6 (P6) | 4 | 0.68 | 234 | 280 | `pos≤3` | `pos=1` | `bestLap≤1.02PL` |
| L2B | Rival: Roxy Halide | DUEL | T3 figure-8 + bridge | C | 5 laps (~123 s) | 2 (P2) | 5 (Ratchet) | 0.72 | 240 | 240 | `win` | `win + deslots=0` | `win + ledLaps≥4` |

#### League 3 — Rooftop League (Class B)

| ID | Event | Mode | Track slot | Class | Length | Field (grid) | AI / ref level | AI skill | Rec. PR | Purse | Star 1 (pass) | Star 2 | Star 3 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L3E1 | Skyline Opener | RACE | T6 four-lane sweeper | B | 4 laps (~102 s) | 6 (P6) | 0 | 0.66 | 229 | 260 | `pos≤3` | `pos=1` | `pos≤3 + draft≥10s` |
| L3E2 | Hairpin Heights | TA | T5 crest & hairpins | B | 3 timed laps (~105 s) | solo | 0 (rec) | - | 229 | 270 | `medal≥bronze` | `medal≥silver` | `lapsUnder≥3@silver` |
| L3E3 | Updraft | RUSH | T6 four-lane sweeper | B | 80 s | solo | 1 (ref) | - | 239 | 200 | `passes≥bronze` | `passes≥silver` | `passes≥silver + deslots=0` |
| L3E4 | Rooftop Run | RACE | T5 crest & hairpins | B | 4 laps (~113 s) | 6 (P6) | 1 | 0.69 | 239 | 290 | `pos≤3` | `pos=1` | `pos≤3 + laneChanges≤3` |
| L3E5 | Ledge Walk | EDGE | T5 crest & hairpins | B | 75 s | solo | 1 (ref) | - | 239 | 190 | `score≥bronze` | `score≥silver` | `score≥gold + deslots≤1` |
| L3E6 | Penthouse Knockout | ELIM | T6 four-lane sweeper | B | 5 laps (~127 s) | 6 (P6) | 2 | 0.71 | 248 | 320 | `pos≤3` | `pos=1` | `pos=1 + hitsGiven=0` |
| L3E7 | Night Shift | RACE | T6 four-lane sweeper | B | 5 laps (~127 s) | 6 (P6) | 2 | 0.73 | 248 | 320 | `pos≤3` | `pos=1 + deslots=0` | `time≤1.05P` |
| L3E8 | Rooftop Final | RACE | T5 crest & hairpins | B | 5 laps (~141 s) | 6 (P6) | 3 | 0.75 | 258 | 360 | `pos≤3` | `pos=1` | `pos≤3 + edge≥0.70RE` |
| L3B | Rival: Jun Okabe | DUEL | T5 crest & hairpins | B | 4 laps (~113 s) | 2 (P2) | 3 (Filament) | 0.80 | 258 | 290 | `win` | `win + margin≥3.0s` | `win + boosts≤2` |

#### League 4 — Canyon Trophy (Class B)

| ID | Event | Mode | Track slot | Class | Length | Field (grid) | AI / ref level | AI skill | Rec. PR | Purse | Star 1 (pass) | Star 2 | Star 3 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L4E1 | Dust Devil | RACE | T7 hill circuit + jump | B | 4 laps (~124 s) | 6 (P6) | 3 | 0.74 | 258 | 410 | `pos≤3` | `pos=1` | `pos≤3 + draft≥15s` |
| L4E2 | Crest Control | EDGE | T7 hill circuit + jump | B | 80 s | solo | 3 (ref) | - | 258 | 260 | `score≥bronze` | `score≥silver` | `score≥gold` |
| L4E3 | Switchback Sprint | TA | T8 double figure-8 + squeeze | B | 3 timed laps (~126 s) | solo | 4 (rec) | - | 268 | 420 | `medal≥bronze` | `medal≥gold` | `lapsUnder≥2@gold` |
| L4E4 | Squeeze Play | RACE | T8 double figure-8 + squeeze | B | 4 laps (~135 s) | 6 (P6) | 4 | 0.77 | 268 | 450 | `pos≤3` | `pos=1` | `pos≤3 + hitsGiven=0` |
| L4E5 | Stampede | RUSH | T8 double figure-8 + squeeze | B | 90 s | solo | 4 (ref) | - | 268 | 300 | `passes≥bronze` | `passes≥silver` | `passes≥gold` |
| L4E6 | Canyon Cull | ELIM | T7 hill circuit + jump | B | 5 laps (~155 s) | 6 (P6) | 4 | 0.79 | 268 | 510 | `pos≤3` | `pos=1` | `pos=1 + deslots=0` |
| L4E7 | Long Shadow | RACE | T7 hill circuit + jump | B | 5 laps (~155 s) | 6 (P6) | 5 | 0.81 | 278 | 510 | `pos≤3` | `pos=1` | `pos≤3 + laneShare(3)≥0.60` |
| L4E8 | Canyon Final | RACE | T8 double figure-8 + squeeze | B | 5 laps (~169 s) | 6 (P6) | 5 | 0.83 | 278 | 560 | `pos≤3` | `pos=1` | `time≤1.04P` |
| L4B | Rival: Sable Reyes | DUEL | T8 double figure-8 + squeeze | B | 4 laps (~135 s) | 2 (P2) | 5 (Anvil) | 0.86 | 274 | 450 | `win` | `win + deslots=0` | `win + margin≥2.5s` |

#### League 5 — Glacier Masters (Class A)

| ID | Event | Mode | Track slot | Class | Length | Field (grid) | AI / ref level | AI skill | Rec. PR | Purse | Star 1 (pass) | Star 2 | Star 3 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L5E1 | Cold Start | RACE | T9 two-lane tunnel, slick | A | 4 laps (~112 s) | 4 (P4) | 0 | 0.80 | 261 | 470 | `pos≤2` | `pos=1` | `pos≤2 + deslots=0` |
| L5E2 | Black Ice | TA | T9 two-lane tunnel, slick | A | 3 timed laps (~103 s) | solo | 3 (rec) | - | 294 | 430 | `medal≥bronze` | `medal≥silver` | `medal≥gold` |
| L5E3 | Glacier Glide | EDGE | T10 endurance spiral | A | 90 s | solo | 1 (ref) | - | 272 | 380 | `score≥bronze` | `score≥silver` | `score≥gold + deslots=0` |
| L5E4 | Whiteout | RACE | T10 endurance spiral | A | 3 laps (~110 s) | 6 (P6) | 1 | 0.83 | 272 | 460 | `pos≤3` | `pos=1` | `passes≥8` |
| L5E5 | Avalanche | RUSH | T9 two-lane tunnel, slick | A | 90 s | solo | 2 (ref) | - | 283 | 380 | `passes≥bronze` | `passes≥silver` | `passes≥gold + hitsGiven=0` |
| L5E6 | Thin Ice | ELIM | T10 endurance spiral | A | 5 laps (~181 s) | 6 (P6) | 2 | 0.85 | 283 | 760 | `pos≤3` | `pos=1` | `ledLaps≥4` |
| L5E7 | Deep Freeze | RACE | T9 two-lane tunnel, slick | A | 6 laps (~166 s) | 4 (P4) | 3 | 0.87 | 294 | 700 | `pos≤2` | `pos=1` | `pos≤2 + laneChanges≤2` |
| L5E8 | Glacier Final | RACE | T10 endurance spiral | A | 4 laps (~146 s) | 6 (P6) | 3 | 0.89 | 294 | 610 | `pos≤3` | `pos=1 + deslots=0` | `time≤1.03P` |
| L5B | Rival: Freya Isdal | DUEL | T10 endurance spiral | A | 4 laps (~146 s) | 2 (P2) | 4 (Cathode) | 0.92 | 311 | 610 | `win` | `win + deslots=0` | `win + bestLap≤1.00PL` |

#### League 6 — Voltline Grand Prix (Classes C, B, A, S)

| ID | Event | Mode | Track slot | Class | Length | Field (grid) | AI / ref level | AI skill | Rec. PR | Purse | Star 1 (pass) | Star 2 | Star 3 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L6E1 | Homecoming | RACE | T2 hairpin kidney (reverse) | C | 6 laps (~135 s) | 6 (P6) | 6 | 0.86 | 251 | 710 | `pos≤3` | `pos=1` | `pos≤3 + edge≥0.75RE` |
| L6E2 | Arcade Encore | ELIM | T4 charge-strip triangle (reverse) | C | 5 laps (~103 s) | 6 (P6) | 6 | 0.88 | 251 | 540 | `pos≤3` | `pos=1` | `ledLaps=5` |
| L6E3 | Skyline Reversed | RACE | T6 four-lane sweeper (reverse) | B | 5 laps (~127 s) | 6 (P6) | 5 | 0.88 | 278 | 670 | `pos≤3` | `pos=1` | `time≤1.03P` |
| L6E4 | Canyon Stampede | RUSH | T8 double figure-8 + squeeze (reverse) | B | 90 s | solo | 5 (ref) | - | 278 | 470 | `passes≥bronze` | `passes≥silver` | `passes≥gold` |
| L6E5 | Glacier Record | TA | T10 endurance spiral (reverse) | A | 3 timed laps (~136 s) | solo | 5 (rec) | - | 317 | 710 | `medal≥silver` | `medal≥gold` | `lapsUnder≥2@gold` |
| L6E6 | Tunnel Vision | RACE | T9 two-lane tunnel, slick (reverse) | A | 6 laps (~166 s) | 4 (P4) | 5 | 0.91 | 317 | 870 | `pos≤2` | `pos=1` | `pos≤2 + edge≥0.80RE` |
| L6E7 | Live Wire | EDGE | T11 grand circuit | S | 100 s | solo | 2 (ref) | - | 328 | 530 | `score≥bronze` | `score≥silver` | `score≥gold` |
| L6E8 | The Grand Prix | RACE | T11 grand circuit | S | 4 laps (~145 s) | 6 (P6) | 2 | 0.93 | 328 | 760 | `pos≤3` | `pos=1` | `pos=1 + deslots=0 + hitsGiven=0` |
| L6B | Champion: Cas Halloran | DUEL | T11 grand circuit | S | 5 laps (~181 s) | 2 (P2) | 3 (Nullpoint) | 0.97 | 340 | 950 | `win` | `win + deslots=0` | `win + margin≥3.0s` |

Totals per league:

| League | Events | Sum of nominal event time | Sum of purses (all first place) | Star value | Stars available | Star coins | Rival bonus | Mastery bonus |
|---|---|---|---|---|---|---|---|---|
| 1 | 9 | 13.8 min | 1,240 | 60 | 27 | 1,620 | 500 | 800 |
| 2 | 9 | 16.0 min | 1,870 | 80 | 27 | 2,160 | 800 | 1,100 |
| 3 | 9 | 16.4 min | 2,500 | 100 | 27 | 2,700 | 1,200 | 1,500 |
| 4 | 9 | 19.5 min | 3,870 | 130 | 27 | 3,510 | 1,700 | 2,000 |
| 5 | 9 | 19.1 min | 4,800 | 170 | 27 | 4,590 | 2,400 | 2,600 |
| 6 | 9 | 19.7 min | 6,210 | 210 | 27 | 5,670 | 4,000 | 4,000 |
| **Total** | **54** | **104.4 min** | **20,490** | | **162** | **20,250** | **10,600** | **12,000** |

Purse formula used for the table: `purse = round10(150 x M[league] x nominalSeconds / 100)`, where `nominalSeconds` is the whole number of seconds shown in the Length column. It was derived as `laps x assumedLap + 3` for lap events and `(timedLaps + 0.8) x assumedLap` for Time Attack, using the unrounded assumed laps behind table 1.2, and is the fixed duration for EDGE and RUSH. The Length column and the purses are the literals to ship; `nominalS` is stored with each event.

### 2.5 Rivals and what each one unlocks

The six rivals must exist in the AI driver roster with these personalities (the AI designer owns the behaviour; the roster can contain more drivers). Each rival also appears as a regular opponent in their league's races so the player meets them before the duel.

| # | Rival | Style (from the brief's archetypes) | Duel car, level, tuning (gear, magnet) | Skill | Track, laps | Gate |
|---|---|---|---|---|---|---|
| 1 | Pip Tamsin, "the Tinkerer" | Clean and consistent; brakes early, never bumps | Thimble L2 (0, 0) | 0.64 | T2, 5 | 12 stars |
| 2 | Roxy Halide, "the Arcade Kid" | Wild; boosts early, bumps, sometimes deslots herself | Ratchet L5 (-1, 0) | 0.72 | T3, 5 | 30 |
| 3 | Jun Okabe, "the Night Owl" | Late braker; dives for the short lane into hairpins | Filament L3 (-2, 0) | 0.80 | T5, 4 | 50 |
| 4 | Sable Reyes, "the Wall" | Blocker; mirrors lane requests at lane-change zones | Anvil L5 (+1, +2) | 0.86 | T8, 4 | 72 |
| 5 | Freya Isdal, "the Metronome" | Near-perfect and almost never deslots; does not defend | Cathode L4 (+1, +1) | 0.92 | T10, 4 | 96 |
| 6 | Cas Halloran, "the Champion" | Complete driver; uses every tactic above | Nullpoint L3 (+1, -1) | 0.97 | T11, 5 | 122 |

Rewards for the **first** win against each rival (later wins pay only the normal purse):

| Rival beaten | Coins | Opens | Prize car | Dealership adds | Feature | Cosmetic |
|---|---|---|---|---|---|---|
| 1 Pip | 500 | League 2 | - | Ratchet (C) | Gear ratio tuning; Ranked ladder | Rail glow "Lamp Amber" |
| 2 Roxy | 800 | League 3 | **Skitter** (B) | Filament (B) | Class B licence | Spark "Arcade Magenta" |
| 3 Jun | 1,200 | League 4 | - | Anvil (B) | Magnet strength tuning | Rail glow "Rooftop Ultraviolet" |
| 4 Sable | 1,700 | League 5 | **Glint** (A) | Cathode (A) | Class A licence | Livery "Mesa Bands" |
| 5 Freya | 2,400 | League 6 | **Arclight** (S) | - | Class S licence | Spark "Glacier Ice" |
| 6 Cas | 4,000 | Credits; Overdrive **(stretch)** | **Nullpoint** (S) | - | - | Paint "Champion Black"; title "Voltline Champion" |

Every rival win therefore changes what the player can do next session: a new venue, and alternately a new system or a new car class.

A rival duel is a normal DUEL event: the loser still gets 35% of the purse, the duel can be retried freely, and the rival's car and skill never change. Because the rival is fixed and the player's car can always be upgraded further, every rival is beatable by any player eventually.

### 2.6 League mastery

Earning all 27 stars of a league pays a one-time bonus and a paint.

| League | Coins | Paint |
|---|---|---|
| 1 | 800 | Workbench Amber |
| 2 | 1,100 | Neon Fuchsia |
| 3 | 1,500 | Skyline Indigo |
| 4 | 2,000 | Canyon Rust |
| 5 | 2,600 | Glacier Mint |
| 6 | 4,000 | Grand Prix Gold |

All 162 stars additionally completes achievement `star_collector` tier IV (paint "Volt Chrome").

### 2.7 Event record (data shape)

```json
{
  "id": "L2E3", "league": 2, "index": 3, "name": "Charge Lane",
  "mode": "RACE", "trackSlot": "T4", "variant": "forward", "classId": "C",
  "laps": 5, "durationS": null, "nominalS": 103,
  "fieldSize": 6, "gridPos": 6, "gridLane": null,
  "ai": { "level": 3, "skill": 0.62, "skillStep": 0.03, "rivalId": null, "rivalCar": null, "rivalTune": null },
  "purse": 200,
  "stars": [
    { "all": [ { "k": "pos", "op": "<=", "v": 3 } ] },
    { "all": [ { "k": "pos", "op": "<=", "v": 3 }, { "k": "boosts", "op": ">=", "v": 5 } ] },
    { "all": [ { "k": "pos", "op": "==", "v": 1 }, { "k": "deslots", "op": "==", "v": 0 } ] }
  ],
  "ref": { "level": 3, "parTime": 103.4, "parLap": 20.1, "edgeTime": 31.0, "edgeScore": null, "rushCount": null },
  "thresholds": null
}
```

`thresholds` is `{ "bronze": n, "silver": n, "gold": n }` for EDGE and RUSH events and `null` otherwise. Time Attack events read the medal table of their track and class.

### 2.8 Overdrive (stretch)

After rival 6, every career event gains a fourth "Overdrive" star, shown as a bolt. For RACE, ELIM and DUEL events the Overdrive run uses `ai.level + 2` (capped at 6) and `ai.skill + 0.06` (capped at 1.00), and the objective is star 2's expression against that tougher field. For TA, EDGE and RUSH events the objective is the gold threshold with zero deslots. Each Overdrive star pays `2 x` the league's star value; all 54 pay a title, "Overdriven". Overdrive stars are stored as bit 3 of the event mask and do not count toward gates. Cost to build: no new content, one flag in the event runner.

---

## 3. Cars

### 3.1 Classes

| Class | Name | Role | Where it races in career | Typical stock PR |
|---|---|---|---|---|
| C | Club | Learn the edge at low speed | Leagues 1, 2 and events 1-2 of League 6 | 200 |
| B | Sport | Straights become long enough to need real braking | Leagues 3, 4 and events 3-4 of League 6 | 230 |
| A | Pro | Top speed outgrows grip; every corner needs a lift | League 5 and events 5-6 of League 6 | 264 |
| S | Hyper | The limit of the game | Events 7-8 and the final of League 6; top of Ranked | 302 |

Higher classes gain top speed faster than they gain grip (top speed x1.5 from C to S, corner speed only about x1.2), which is what makes them harder to drive without any hidden difficulty.

### 3.2 Roster and base stats

Multipliers over the gameplay baseline. **A stock Nib is the baseline (all 1.00).** `boost` multiplies `boostCap`.

| Car | Class | motor | topSpeed | grip | stability | braking | boost | mass | accel (motor/mass) | Stock PR |
|---|---|---|---|---|---|---|---|---|---|---|
| Nib | C | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 200 |
| Thimble | C | 0.94 | 0.96 | 1.08 | 1.12 | 1.06 | 0.90 | 0.92 | 1.02 | 205 |
| Ratchet | C | 1.14 | 1.05 | 0.95 | 0.90 | 0.94 | 1.15 | 1.15 | 0.99 | 198 |
| Skitter | B | 1.16 | 1.11 | 1.20 | 1.05 | 1.18 | 1.00 | 0.90 | 1.29 | 234 |
| Filament | B | 1.22 | 1.16 | 1.14 | 1.00 | 1.12 | 1.10 | 1.00 | 1.22 | 229 |
| Anvil | B | 1.45 | 1.23 | 1.08 | 0.92 | 1.06 | 1.30 | 1.25 | 1.16 | 226 |
| Glint | A | 1.50 | 1.38 | 1.27 | 0.95 | 1.24 | 1.20 | 1.00 | 1.50 | 261 |
| Cathode | A | 1.40 | 1.29 | 1.38 | 1.08 | 1.32 | 1.10 | 0.94 | 1.49 | 266 |
| Arclight | S | 1.60 | 1.48 | 1.56 | 0.90 | 1.50 | 1.15 | 0.82 | 1.95 | 303 |
| Nullpoint | S | 1.90 | 1.60 | 1.46 | 1.00 | 1.40 | 1.45 | 1.05 | 1.81 | 302 |

| Car | Silhouette (for the procedural modeller) | Character on track |
|---|---|---|
| **Nib** | Tiny wedge hatchback: short overhangs, upright tail, two oversized round headlights, one light strip across the tail | The reference. Neutral, forgiving, no weakness and no strength |
| **Thimble** | Bubble-roof micro coupe: tall rounded glasshouse, narrow body, bulging round fenders, single centre tail light | Light and sticky. Best C car in corners and under braking, slowest on a straight, small boost |
| **Ratchet** | Boxy mini pickup: flat bed, slab sides, square cab, roof light bar | Heavy bruiser. Strong motor, big boost, wins shoving matches; loose and nervous in corners |
| **Skitter** | Short-wheelbase rally hatch: box wheel arches, roof scoop, big rear spoiler lip, four round rally lights | The agile B car: best grip and brakes in class, light, gives up top speed |
| **Filament** | Long-bonnet fastback GT: low roof, one thin full-width light blade front and rear | The balanced B car and the class reference |
| **Anvil** | Wide slab-sided muscle coupe: raised bonnet intake, square quad tail lights, squared-off arches | Heaviest car in the game. Most power and biggest boost in class, weakest brakes and stability; a wall in contact |
| **Glint** | Low wedge supercar: cab-forward, sharply folded flat surfaces, vertical light slits | Top-speed A car and the class reference. Fast in a line, average in corners |
| **Cathode** | Closed-cockpit endurance prototype: dorsal fin, covered rear wheels, U-shaped light signature | The downforce A car: best grip, brakes and stability in class, lower top speed |
| **Arclight** | Open-wheel single-seater: exposed guide blade, glowing halo ring over the cockpit, tall rear wing | Featherweight. Highest grip and braking in the game, least stable: tiny margin past the limit |
| **Nullpoint** | Teardrop hypercar: fully enclosed wheels, long tapering tail, a glowing seam around the underbody | The champion's car. Highest motor, top speed and boost; needs the longest braking distances |

Within a class the cars are sidegrades (stock PR within 9 points). Class steps are large (about 30-40 PR).

### 3.3 Performance rating (PR)

One number for the garage, the event card and the "recommended" hint. Computed from `EffectiveStats` with neutral tuning:

```
PR = round( 200 x (motor / mass)^0.22 x topSpeed^0.24 x grip^0.30 x braking^0.10
                x stability^0.08 x (boostCap x boostCharge)^0.06 )
```

PR by uniform upgrade level:

| Car | Class | Stock | L1 | L2 | L3 | L4 | L5 | L6 (max) |
|---|---|---|---|---|---|---|---|---|
| Nib | C | 200 | 208 | 217 | 225 | 234 | 243 | 251 |
| Thimble | C | 205 | 214 | 223 | 231 | 240 | 249 | 258 |
| Ratchet | C | 198 | 206 | 214 | 223 | 231 | 240 | 249 |
| Skitter | B | 234 | 243 | 253 | 263 | 273 | 284 | 294 |
| Filament | B | 229 | 239 | 248 | 258 | 268 | 278 | 288 |
| Anvil | B | 226 | 235 | 244 | 254 | 264 | 274 | 284 |
| Glint | A | 261 | 272 | 283 | 294 | 305 | 317 | 328 |
| Cathode | A | 266 | 277 | 288 | 299 | 311 | 323 | 334 |
| Arclight | S | 303 | 315 | 328 | 341 | 354 | 367 | 381 |
| Nullpoint | S | 302 | 315 | 327 | 340 | 353 | 367 | 380 |

One uniform upgrade level is worth 8-14 PR (about 4%). A maxed car reaches roughly the stock PR of the next class plus 20-30. PR is display only; it never changes rewards or matchmaking.

### 3.4 How cars are obtained

| Car | Class | Becomes available | Price |
|---|---|---|---|
| Nib | C | Starter, owned from the first launch | free |
| Thimble | C | In the dealership from the start | 1,500 |
| Ratchet | C | Dealership after rival 1 | 2,400 |
| Skitter | B | **Prize** for beating rival 2 | prize |
| Filament | B | Dealership after rival 2 | 7,500 |
| Anvil | B | Dealership after rival 3 | 9,500 |
| Glint | A | **Prize** for beating rival 4 | prize |
| Cathode | A | Dealership after rival 4 | 22,000 |
| Arclight | S | **Prize** for beating rival 5 | prize |
| Nullpoint | S | **Prize** for beating rival 6 | prize |

Rules: cars cannot be sold. A purchase is refused unless `coins >= price` and the unlock condition holds. A new car arrives stock (all upgrade tracks at 0) with its default paint. Locked cars are visible in the dealership as silhouettes with their unlock condition, and every locked car can be seen on track earlier because AI drivers and rivals use the full roster of the event's class. Total price of all purchasable cars: **42,900**.

### 3.5 Car mastery

The one XP-like system, kept because it answers a question nothing else does: "why would I drive my other cars?"

Each car has an odometer (`odoM`, metres driven in finished events in every mode except Versus). Mastery level is derived from it.

| Mastery level | Odometer | Reward (granted once per car) |
|---|---|---|
| 1 | 15 km | 100 x `RM` coins |
| 2 | 40 km | "Works" livery for that car (a unique two-tone factory scheme) |
| 3 | 90 km | 300 x `RM` coins |
| 4 | 180 km | 600 x `RM` coins |
| 5 | 320 km | "Master" livery for that car (black with gold line work) and the title "<Car> Master" |

`RM` (one-time reward multiplier by class) = C 1.0, B 1.5, A 2.2, S 3.0. A typical event is 3 km in a class C car and up to 7 km in a class S car, so level 5 is roughly 50-100 events (2.5 to 4.5 hours of driving) in one car. Total mastery coins over all ten cars: **17,900**. Mastery never changes performance.

---

## 4. Upgrades

### 4.1 Tracks and effects

Six tracks per car, six levels each, bought in order. Effects are linear per level; costs rise, so the last levels are the long-term sink.

| Track | Effect per level | At level 6 | What the player feels |
|---|---|---|---|
| **Motor** | `motor` +3.5%, `topSpeed` +1.0% | +21% motor, +6% top speed | Faster out of corners, slightly higher top end |
| **Tires** | `grip` +2.5% | +15% grip (about +7% corner speed) | Later lift, higher corner speed, the edge moves up |
| **Magnet / Guide** | `stability` +6%, `stabilityRecovery` +5% | +36% buffer, +30% recovery | More time over the limit before a deslot; forgives mistakes and contact |
| **Brakes** | `braking` +5% | +30% | Shorter braking distances |
| **Boost Capacitor** | `boostCap` +6%, `boostCharge` +4% | +36% capacity, +24% charge rate | Longer boosts, available more often |
| **Chassis** | `mass` -2.5%, `topSpeed` +1.0% | -15% mass, +6% top speed | Lighter (better acceleration) and cleaner through the air |

Combined at uniform level 6: acceleration (`motor / mass`) x1.42, top speed x1.12, grip x1.15, braking x1.30, stability x1.36.

### 4.2 Computing `EffectiveStats`

With `L.x` the level (0..6) of track x, `base` the car's row in 3.2, and the tuning factors of section 5 (all 1.0 at neutral):

```
motor             = base.motor     x (1 + 0.035 L.motor)                    x gearAccel x magAccel
topSpeed          = base.topSpeed  x (1 + 0.010 L.motor + 0.010 L.chassis)  x gearTop   x magTop
grip              = base.grip      x (1 + 0.025 L.tires)                    x magGrip
stability         = base.stability x (1 + 0.060 L.magnet)
stabilityRecovery =                  (1 + 0.050 L.magnet)
braking           = base.braking   x (1 + 0.050 L.brakes)
boostCap          = base.boost     x (1 + 0.060 L.cap)
boostCharge       =                  (1 + 0.040 L.cap)                      x magCharge
mass              = base.mass      x (1 - 0.025 L.chassis)
contactMass       = base.mass
```

Bonuses from different tracks to the same stat add inside the bracket (Motor and Chassis both feed `topSpeed`). Values are not rounded before being handed to the sim.

### 4.3 Costs

```
cost(track, level, class) = round10( LEVEL_BASE[level] x TRACK_WEIGHT[track] x CLASS_MULT[class] )
```

| Level | 1 | 2 | 3 | 4 | 5 | 6 | Sum |
|---|---|---|---|---|---|---|---|
| `LEVEL_BASE` | 50 | 90 | 160 | 280 | 470 | 750 | 1,800 |
| Share of the total | 3% | 5% | 9% | 16% | 26% | 42% | |

| Track | Motor | Tires | Magnet / Guide | Brakes | Boost Capacitor | Chassis |
|---|---|---|---|---|---|---|
| `TRACK_WEIGHT` | 1.30 | 1.20 | 0.90 | 0.80 | 0.90 | 1.10 |

| Class | C | B | A | S |
|---|---|---|---|---|
| `CLASS_MULT` | 1.0 | 2.4 | 5.0 | 12.0 |

Resulting price lists (these are the literals; cars of the same class share a price list):

**Class C** (class multiplier x1)

| Track | L1 | L2 | L3 | L4 | L5 | L6 | Track total |
|---|---|---|---|---|---|---|---|
| Motor | 70 | 120 | 210 | 360 | 610 | 980 | 2,350 |
| Tires | 60 | 110 | 190 | 340 | 560 | 900 | 2,160 |
| Magnet / Guide | 50 | 80 | 140 | 250 | 420 | 680 | 1,620 |
| Brakes | 40 | 70 | 130 | 220 | 380 | 600 | 1,440 |
| Boost Capacitor | 50 | 80 | 140 | 250 | 420 | 680 | 1,620 |
| Chassis | 60 | 100 | 180 | 310 | 520 | 830 | 2,000 |
| **All six tracks, this level** | **330** | **560** | **990** | **1,730** | **2,910** | **4,670** | **11,190** |
| Cumulative to reach uniform level | 330 | 890 | 1,880 | 3,610 | 6,520 | 11,190 | |

**Class B** (class multiplier x2.4)

| Track | L1 | L2 | L3 | L4 | L5 | L6 | Track total |
|---|---|---|---|---|---|---|---|
| Motor | 160 | 280 | 500 | 870 | 1,470 | 2,340 | 5,620 |
| Tires | 140 | 260 | 460 | 810 | 1,350 | 2,160 | 5,180 |
| Magnet / Guide | 110 | 190 | 350 | 600 | 1,020 | 1,620 | 3,890 |
| Brakes | 100 | 170 | 310 | 540 | 900 | 1,440 | 3,460 |
| Boost Capacitor | 110 | 190 | 350 | 600 | 1,020 | 1,620 | 3,890 |
| Chassis | 130 | 240 | 420 | 740 | 1,240 | 1,980 | 4,750 |
| **All six tracks, this level** | **750** | **1,330** | **2,390** | **4,160** | **7,000** | **11,160** | **26,790** |
| Cumulative to reach uniform level | 750 | 2,080 | 4,470 | 8,630 | 15,630 | 26,790 | |

**Class A** (class multiplier x5)

| Track | L1 | L2 | L3 | L4 | L5 | L6 | Track total |
|---|---|---|---|---|---|---|---|
| Motor | 330 | 590 | 1,040 | 1,820 | 3,060 | 4,880 | 11,720 |
| Tires | 300 | 540 | 960 | 1,680 | 2,820 | 4,500 | 10,800 |
| Magnet / Guide | 230 | 410 | 720 | 1,260 | 2,120 | 3,380 | 8,120 |
| Brakes | 200 | 360 | 640 | 1,120 | 1,880 | 3,000 | 7,200 |
| Boost Capacitor | 230 | 410 | 720 | 1,260 | 2,120 | 3,380 | 8,120 |
| Chassis | 280 | 500 | 880 | 1,540 | 2,590 | 4,130 | 9,920 |
| **All six tracks, this level** | **1,570** | **2,810** | **4,960** | **8,680** | **14,590** | **23,270** | **55,880** |
| Cumulative to reach uniform level | 1,570 | 4,380 | 9,340 | 18,020 | 32,610 | 55,880 | |

**Class S** (class multiplier x12)

| Track | L1 | L2 | L3 | L4 | L5 | L6 | Track total |
|---|---|---|---|---|---|---|---|
| Motor | 780 | 1,400 | 2,500 | 4,370 | 7,330 | 11,700 | 28,080 |
| Tires | 720 | 1,300 | 2,300 | 4,030 | 6,770 | 10,800 | 25,920 |
| Magnet / Guide | 540 | 970 | 1,730 | 3,020 | 5,080 | 8,100 | 19,440 |
| Brakes | 480 | 860 | 1,540 | 2,690 | 4,510 | 7,200 | 17,280 |
| Boost Capacitor | 540 | 970 | 1,730 | 3,020 | 5,080 | 8,100 | 19,440 |
| Chassis | 660 | 1,190 | 2,110 | 3,700 | 6,200 | 9,900 | 23,760 |
| **All six tracks, this level** | **3,720** | **6,690** | **11,910** | **20,830** | **34,970** | **55,800** | **133,920** |
| Cumulative to reach uniform level | 3,720 | 10,410 | 22,320 | 43,150 | 78,120 | 133,920 | |

Reading the tables: reaching uniform level 4 costs about a third of a full build and gives two thirds of the benefit. Full builds cost 11,190 (C), 26,790 (B), 55,880 (A), 133,920 (S). All ten cars: **493,540** coins (33,570 + 80,370 + 111,760 + 267,840).

### 4.4 Rules

- Available after the first finish of `L1E1`, for any owned car, on all six tracks. There are **no level gates**: the only requirement for level k+1 is owning level k and having the coins. Reason: one rule fewer, and single-class events already stop an over-upgraded car from skipping content.
- Purchases are immediate and permanent. No refunds, no downgrades, no selling, no fitting time.
- The garage shows, for the next level of each track: price, the stat change as bars, and the PR change.
- Levels are named in pairs for flavour: 1-2 "Street", 3-4 "Sport", 5-6 "Race". **(stretch)** Visible parts on the car model: Chassis 3 adds a front splitter, Chassis 6 a rear wing; Motor 6 adds a glowing motor housing; Boost Capacitor 3 and 6 add one and two capacitor fins.
- AI cars use the same function with a uniform level; there are no AI-only parts.

---

## 5. Tuning

Two sliders, free to change at any time outside an event, integer steps from -4 to +4, default 0. They are sidegrades: each trades one thing for another, and the best setting depends on the track.

### 5.1 Gear ratio (unlocks after rival 1)

Negative = short gearing (punch), positive = tall gearing (top end).

```
gearAccel = 1 - 0.040 g        gearTop = 1 + 0.025 g        g in {-4 .. +4}
```

| g | -4 | -3 | -2 | -1 | 0 | +1 | +2 | +3 | +4 |
|---|---|---|---|---|---|---|---|---|---|
| Acceleration (`motor`) | x1.16 | x1.12 | x1.08 | x1.04 | x1.00 | x0.96 | x0.92 | x0.88 | x0.84 |
| Top speed | x0.900 | x0.925 | x0.950 | x0.975 | x1.000 | x1.025 | x1.050 | x1.075 | x1.100 |

Trade-off: acceleration changes 1.6 times as fast as top speed, so tall gearing only pays on tracks where the car actually reaches top speed for a meaningful part of the lap (T6, T10, T11); short gearing wins on T1, T2, T5.

### 5.2 Magnet strength (unlocks after rival 3)

Negative = weak magnet (free-rolling, slides more), positive = strong magnet (planted, draggy).

```
magGrip = 1 + 0.015 m     magTop = 1 - 0.015 m     magAccel = 1 - 0.010 m     magCharge = 1 - 0.030 m     m in {-4 .. +4}
```

| m | -4 | -3 | -2 | -1 | 0 | +1 | +2 | +3 | +4 |
|---|---|---|---|---|---|---|---|---|---|
| Grip | x0.940 | x0.955 | x0.970 | x0.985 | x1.000 | x1.015 | x1.030 | x1.045 | x1.060 |
| Top speed | x1.060 | x1.045 | x1.030 | x1.015 | x1.000 | x0.985 | x0.970 | x0.955 | x0.940 |
| Acceleration | x1.04 | x1.03 | x1.02 | x1.01 | x1.00 | x0.99 | x0.98 | x0.97 | x0.96 |
| Boost charge rate | x1.12 | x1.09 | x1.06 | x1.03 | x1.00 | x0.97 | x0.94 | x0.91 | x0.88 |

Trade-off: +6% grip is only about +3% corner speed, bought with -6% top speed, -4% acceleration and -12% boost charge. Strong magnet is the safe setup for twisty or slick tracks (T5, T9); weak magnet is the fast, stylish setup for flowing tracks and for Edge Run, for drivers who can hold the edge.

### 5.3 Rules

- Stored per car **per track slot**: `tune.byTrack[slot]`, falling back to `tune.def`. The pre-event screen shows both sliders (once unlocked) with the saved setup for that car and track, live stat bars, and two buttons: "Reset" and "Use for all tracks" (copies to `def` and clears `byTrack`).
- Both factors multiply (a tall gear and a weak magnet stack on top speed: x1.10 x x1.06).
- Tuning does not change PR and costs nothing.
- Allowed in career, Time Attack, Ranked and ghost links. **Forced to neutral** in the Daily Challenge (loaner car) so that every player's result is comparable.
- AI drivers use neutral tuning; rivals use the fixed setups in 2.5.

---

## 6. Economy

### 6.1 Principles

- **One currency, coins.** Earned only by playing; spent on cars, upgrades and cosmetics. Nothing can be bought with real money, nothing regenerates on a timer, nothing is random.
- **The frontier pays best.** Purses scale with league (`M`), so the most rewarding thing to play is the newest thing unlocked. Replaying old events is allowed and paid in full, but is never the best rate.
- **Coins per second is the same for every event in a league.** Purses are proportional to nominal event length, so there is no single best event to farm.
- **Losing still funds the next attempt.** A player who needs more attempts earns more coins per event passed, which buys the upgrades that close the gap (see the archetype table in 6.4).

### 6.2 Sources

#### 6.2.1 Purse

Every finished event pays `purse x payoutFraction`, where `purse` is the event's first-place value (2.4 for career).

| Mode | Payout fraction |
|---|---|
| RACE, ELIM, Ranked: by final position | 1st 1.00, 2nd 0.75, 3rd 0.55, 4th 0.40, 5th 0.30, 6th 0.20 |
| DUEL | win 1.00, loss 0.35 |
| TA, EDGE, RUSH: by the medal tier reached **in this run** | gold or volt 1.00, silver 0.70, bronze 0.50, none 0.25 |

Fields of 4 use the first four position fractions. The Daily Challenge pays tier rewards instead of a purse (8.3).

#### 6.2.2 Style bonuses

Added to the payout fraction, as a percentage of the event's purse, on finished runs only:

| Bonus | Condition | Applies to | Bonus |
|---|---|---|---|
| Clean run | `deslots == 0` | all modes | +15% |
| Fastest lap | `fastestLapOfRace` | RACE, ELIM, DUEL, Ranked | +10% |
| Edge rider | `edgeTime >= 0.15 x totalTime` | all modes | +10% |
| Hard charger | `overtakes >= 5` | RACE, ELIM, Ranked | +10% |
| Personal best | New best lap (TA) or best score (EDGE, RUSH) on this event, not on the first run | TA, EDGE, RUSH | +10% |

Maximum +45% in races, +35% in solo modes. Paid amount for the run:

```
purseCoins = round10( purse x (payoutFraction + sum of bonus fractions) )
```

#### 6.2.3 One-time career rewards

| Reward | Amount | Total available |
|---|---|---|
| Each star, by league | 60 / 80 / 100 / 130 / 170 / 210 | 20,250 |
| First win against each rival | 500 / 800 / 1,200 / 1,700 / 2,400 / 4,000 | 10,600 |
| League mastery (all 27 stars) | 800 / 1,100 / 1,500 / 2,000 / 2,600 / 4,000 | 12,000 |
| Shakedown tutorial completed | 150 | 150 |

#### 6.2.4 Time Attack medals

For every (track slot, class) pair, the first time each medal tier is reached:

| Class | Bronze | Silver | Gold | Volt | All four |
|---|---|---|---|---|---|
| C | 30 | 60 | 120 | 250 | 460 |
| B | 50 | 90 | 180 | 380 | 700 |
| A | 70 | 130 | 260 | 550 | 1,010 |
| S | 90 | 180 | 360 | 750 | 1,380 |

(Base values 30 / 60 / 120 / 250 times `RM[class]` = C 1.0, B 1.5, A 2.2, S 3.0, through `round10`.) Skipped tiers are paid together: going from no medal straight to gold pays bronze + silver + gold. 11 slots x 4 classes = 44 pairs; all 176 medals pay **39,050** coins. Career Time Attack events read and write the same medal table, so a medal earned in career counts in free play and the other way round.

#### 6.2.5 Other modes

| Mode | Coins |
|---|---|
| Time Attack free play | A session is one out-lap plus 3 timed laps. `purse = round10(150 x KM[class] x 3.8 x PL0 / 100)`; payout by the best medal of this session; bonuses of 6.2.2 apply |
| Daily Challenge | Tier rewards only (8.3) |
| Ghost challenge link | Beating a friend's ghost pays `round10(100 x EM)`, once per distinct link, never for links created on this device, at most 3 paid links per day |
| Versus (two players, one device) | **No coins** (an idle second player would make it free money). Counts only for the `house_rules` achievement |
| Ranked | 6.2.6 |

#### 6.2.6 Ranked

The rating rules belong to the ranked design. This document fixes the money and one fairness requirement.

- Purse per ranked race: `round10(150 x TM[tier] x nominalSeconds / 100)` with the position fractions and bonuses above. `TM` = 1.2 / 1.7 / 2.2 / 2.8 / 3.4 / 4.0 for tier index 0..5 (working names: Bronze, Silver, Gold, Platinum, Diamond, Volt; the ranked document owns names and thresholds).
- First time each tier is reached: 400 / 800 / 1,500 / 2,500 / 4,000 coins for tiers 1..5 (total 9,200).
- Season reward (8.5): 200 / 400 / 800 / 1,400 / 2,200 / 3,200 coins by the season's peak tier.
- **Requirement on the ranked design:** in a ranked race the AI cars are of the same class as the player's car and at a uniform upgrade level equal to the rounded mean of the player's six track levels, with all assists off. Rating must measure driving, not the garage; upgrades still matter for which class a player can compete in and for coins per race, not for rating.

#### 6.2.7 Recurring daily sources

| Source | Per day at multiplier `EM` | At `EM` 1.0 | At `EM` 3.5 |
|---|---|---|---|
| 3 missions (80 + 120 + 180) + all-three bonus 120 | 500 x `EM` | 500 | 1,750 |
| Daily Challenge to gold (100 + 100 + 150) | 350 x `EM` | 350 | 1,230 |
| Streak, average over the 7-day cycle (1,100 x `EM` per cycle) | 157 x `EM` | 157 | 550 |
| **All of it** | **1,007 x `EM`** | **1,007** | **3,530** |

#### 6.2.8 `RewardBreakdown` and a worked example

`commitResult` returns the full breakdown so the results screen can show every line. Example: the `RaceResult` of section 1.5 (event `L2E3`, purse 200, finished 2nd, one deslot, fastest lap, 26% edge time, 6 overtakes, 5 boosts; first time stars 1 and 2 are met; `EM` = 1.3):

```json
{
  "purse": 200, "payoutFraction": 0.75,
  "bonuses": [ { "id": "fastest_lap", "pct": 10 }, { "id": "edge_rider", "pct": 10 }, { "id": "hard_charger", "pct": 10 } ],
  "purseCoins": 210,
  "newStars": [1, 2], "starCoins": 160,
  "rivalBonus": 0, "leagueMastery": 0, "medalCoins": 0, "dailyTierCoins": 0, "streakCoins": 0,
  "missions": [ { "tpl": "overtakes_total", "coins": 100 } ],
  "achievements": [ { "id": "overtaker", "tier": 1, "coins": 100 } ],
  "carMastery": [],
  "total": 570,
  "unlocks": [ "event:L2E5" ]
}
```

`purseCoins = round10(200 x (0.75 + 0.30)) = 210`; stars `2 x 80 = 160`.

Order of operations in `commitResult` (each step sees the state left by the previous one):

1. Reject if `!finished` or `resultId` already committed. Sanitise numbers (6.5).
2. Add the run to lifetime stats, the car's odometer and per-event bests.
3. Purse and style bonuses.
4. Stars, rival first-win reward, league mastery, medals, Daily Challenge tier, ranked promotion (whichever apply to this context).
5. Mission progress and completions; streak tick.
6. Car mastery levels crossed.
7. Achievements: evaluate every achievement against the updated stats; pay each newly reached tier.
8. Record `resultId`, bump `rev`, write the save.

Every reward is **granted automatically** at commit. There is no "claim" step that a player could miss; the UI only has to show what happened.

### 6.3 Sinks

| Sink | Coins | Share |
|---|---|---|
| Upgrades, 3 class C cars | 33,570 | 5.9% |
| Upgrades, 3 class B cars | 80,370 | 14.1% |
| Upgrades, 2 class A cars | 111,760 | 19.6% |
| Upgrades, 2 class S cars | 267,840 | 47.1% |
| 5 purchasable cars | 42,900 | 7.5% |
| 30 purchasable cosmetics | 32,400 | 5.7% |
| **Everything** | **568,840** | 100% |

### 6.4 Pacing math

**Model of a median player** (the knobs are listed so the numbers can be re-derived; the same model is meant to become a Node test in `tools/`):

| Assumption | Value |
|---|---|
| Overhead per attempt (countdown, results, menus) | 40 s |
| Garage and menu time on top of racing | +12% |
| Time in side modes (Ranked, Time Attack, Daily Challenge) earning at the same purse rate | +15% |
| Attempts per regular event on the first pass, League 1..6 | 1.3, 1.5, 1.7, 1.9, 2.1, 2.3 (rival duels: x1.5) |
| Average payout fraction per attempt, League 1..6 | 0.80, 0.75, 0.70, 0.68, 0.66, 0.64 |
| Average style bonus | +15% |
| Stars per event from the first pass, League 1..6 | 2.2, 2.1, 2.0, 1.9, 1.9, 1.8 |
| Cost of each extra star needed for a gate | 1.6 attempts on an average event of the current league |
| Daily play | 30 minutes |
| Dailies collected | 80% of missions, 70% of the Daily Challenge, 90% of the streak = 786 x `EM` coins per day |
| Achievement coins during career, League 1..6 | 1,800, 1,500, 2,000, 2,500, 3,000, 3,500 |

**Parity cost** = coins needed to hold one main car per class at the highest AI level the league throws at it: Nib to level 2 (League 1) then 5 (League 2); one B car to 3 then 5; one A car to 4; and for League 6: C to 6, B at 5, A to 5, S to 3.

Result, league by league:

| League | Play time | Purses (career + side modes) | Stars + rival bonus | Dailies | Achievements | League total | Coins / min | Purse-only coins / min | Cumulative hours | Cumulative coins | Stars held at the rival duel | Top-up stars needed | Parity cost (cumulative) | Income / parity |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 35 min | 1,837 | 1,688 | 924 | 1,800 | 6,250 | 177 | 52 | 0.6 h | 6,250 | 18 / gate 12 | 0 | 890 | 7.02x |
| 2 | 45 min | 3,020 | 2,312 | 1,537 | 1,500 | 8,369 | 186 | 67 | 1.3 h | 14,619 | 37 / gate 30 | 0 | 6,520 | 2.24x |
| 3 | 52 min | 4,314 | 3,000 | 2,308 | 2,000 | 11,623 | 224 | 83 | 2.2 h | 26,241 | 55 / gate 50 | 0 | 10,990 | 2.39x |
| 4 | 67 min | 7,349 | 3,936 | 3,835 | 2,500 | 17,621 | 265 | 110 | 3.3 h | 43,862 | 72 / gate 72 | 0 | 22,150 | 1.98x |
| 5 | 111 min | 15,808 | 6,480 | 8,149 | 3,000 | 33,437 | 301 | 142 | 5.2 h | 77,299 | 96 / gate 96 | 7 | 40,170 | 1.92x |
| 6 | 137 min | 24,030 | 9,439 | 12,540 | 3,500 | 49,509 | 362 | 176 | 7.4 h | 126,807 | 122 / gate 122 | 10 | 81,750 | 1.55x |

Reading it:

- **Expected coins per minute**, everything included: about **175-185 in Leagues 1-2, 225-265 in Leagues 3-4, 300-360 in Leagues 5-6**. From purses alone: about 50 rising to about 175.
- **Expected time to beat the final rival: about 7.4 hours**, i.e. about 15 days at 30 minutes a day, arriving with about 124 of 162 stars and 126,807 coins earned in total.
- Income stays ahead of parity cost throughout (1.55x at the end, 45,057 coins of free choice). Early leagues are deliberately generous so the first sessions are full of purchases; the ratio tightens toward the end so that late upgrades are real decisions. The surplus is about the price of all five purchasable cars (42,900), but a stock car is not competitive late in its class, so in practice it buys two or three well-upgraded alternative cars or a wide garage of stock ones. That is the intended choice.

**Sensitivity to skill.** The same model with three kinds of player:

| Player | Attempts per event (L1 .. L6) | Avg payout fraction | Stars per event on first pass | Hours to beat rival 6 | Coins earned by then | Coins / parity cost |
|---|---|---|---|---|---|---|
| Expert | 1.05 .. 1.4 | 0.95 .. 0.84 | 2.7 .. 2.4 | 3.9 h | 86,781 | 1.06x |
| Median (the model above) | 1.3 .. 2.3 | 0.80 .. 0.64 | 2.2 .. 1.8 | 7.4 h | 126,807 | 1.55x |
| Struggling | 1.8 .. 3.8 | 0.62 .. 0.48 | 1.7 .. 1.3 | 13.2 h | 173,941 | 2.13x |

The economy is self-balancing: the expert finishes in half the time with barely enough coins for parity (and does not need parity), the struggling player takes longer but can afford to be over-levelled.

**Time to all 162 stars.** After the career the median player is missing about 38 stars, the hard ones. At 3.0 attempts per star this is about 5.9 more hours: **about 13.3 hours in total.**

**Time to own and max everything.**

| Step | Coins |
|---|---|
| Total sink | 568,840 |
| One-time sources that exist in total (stars 20,250, rivals 10,600, league mastery 12,000, achievements 78,550, medals 39,050, car mastery 17,900, ranked promotions 9,200, tutorial 150) | 187,700 |
| One-time sources a player has realistically collected by then (all stars, rivals and league mastery; 70% of achievement coins; 60% of medal coins; 50% of car mastery; 60% of promotions) | 135,885 |
| Needed from recurring sources (purses and dailies) | 432,955 |
| Recurring coins already earned during the career | 85,652 |
| **Still to earn after the career** | **347,303** |

After the career the player earns at the top multiplier (League 6 replays or upper ranked tiers): an average event of 125 s has a purse of 656; with an average payout fraction of 0.80 plus 0.20 of bonuses this is 656 coins per 185 s of real time, **about 213 coins per minute (12,784 per hour)**, plus 2,752 coins of dailies per day.

| Daily play | Purse coins / day | Dailies / day | Total / day | Days after career | Hours after career | Total hours to max everything | Total calendar days |
|---|---|---|---|---|---|---|---|
| 30 min | 6,392 | 2,752 | 9,144 | 38 | 19.0 h | 26.4 h | 53 |
| 45 min | 9,588 | 2,752 | 12,340 | 28 | 21.1 h | 28.5 h | 38 |
| 90 min | 19,176 | 2,752 | 21,928 | 16 | 23.8 h | 31.2 h | 21 |

So **owning and maxing everything takes about 26-31 hours of play**, three to eight weeks depending on how much the player plays per day. Dailies make short daily sessions the most efficient way to play, without ever blocking a long session.

Purchase cadence (a check that the game never feels dry): 360 upgrade levels, 5 cars and 30 cosmetics are 395 purchases over roughly 28 hours and 570 event attempts: one purchase every 1.4 attempts on average, about one per attempt in the first hour, and one per 7-18 attempts for the level 5 and 6 parts of class S cars (the single most expensive item in the game is Motor 6 on a class S car at 11,700 coins, about 18 average League 6 purses).

### 6.5 Guard rails and edge cases

| Case | Rule |
|---|---|
| Coin range | Integer, clamped to 0..9,999,999. A purchase is refused, never partially applied, if `coins < price` |
| Double commit (reload on the results screen, duplicate callback) | `resultId` is remembered for the last 20 commits; a repeat is ignored |
| Quit, restart, crash, tab closed mid-event | Nothing is committed. Not even deslot statistics, so achievements cannot be farmed by quitting |
| Bad numbers in a result | Negative or non-finite numeric fields become 0; `position` outside 1..`fieldSize` becomes `fieldSize`; `fieldSize` outside 1..8 voids the purse |
| Event with a missing `ref` or threshold | Stars that depend on it cannot be earned and the UI shows "target pending". A release build test asserts every event has complete data |
| Day changes during an event | The result belongs to the day on which it is committed |
| Prize car already owned | Cannot happen (prize cars are not sold). If a later version changes that: pay 50% of the car's price instead |
| Coins the player cannot spend (everything owned) | Coins keep accumulating and are shown; nothing else happens |
| Purchase atomicity | Check, deduct and grant happen in one mutation of the in-memory save followed by one write |
| Device clock moved | See 8.1. Rewards keyed by date are granted once per date key |
| Edited save or forged ghost link | Not defended against. It is an offline single-player economy; a forged link is worth at most `3 x 100 x EM` coins a day |
| Stuck player | Section 2.2 rule 15 (upgrade hint). Rewards and objectives never change with performance |

---

## 7. Cosmetics

Cosmetics never change performance. All are procedural parameter sets; the rendering designer owns the `params`, this document owns ids, sources and prices.

### 7.1 Slots

| Slot | Scope | What it changes |
|---|---|---|
| Paint | per car | Primary body colour |
| Second colour | per car | Colour used by the livery pattern; any owned paint |
| Finish | per car | Material response: gloss, matte, metallic, pearlescent, chrome, neon wire |
| Livery | per car | Pattern drawn in the second colour |
| Rail glow | profile | Colour (or animation) of the lit rail segment around the player's car and of the car's emissive strips |
| Spark | profile | Colour and style of guide sparks when on the edge |
| Title | profile | Text under the player's name on results, Versus and ghost-link screens |
| Boost trail **(stretch)** | profile | Colour of the boost streak; 8 colours, 4 for coins (800 each) and 4 from achievements |

### 7.2 Catalog

**Paint (40)**

| Source | Items |
|---|---|
| Free from the start (6) | Volt Yellow, Signal Red, Cobalt, Bone White, Graphite, Leaf Green |
| Coins (10, total 6,000) | Tangerine 300, Teal 300, Violet 400, Hot Pink 400, Sky Blue 500, Burgundy 500, Mint 600, Copper 800, Midnight Blue 1,000, Pearl White 1,200 |
| League mastery (6) | Workbench Amber, Neon Fuchsia, Skyline Indigo, Canyon Rust, Glacier Mint, Grand Prix Gold |
| Rival 6 / all 162 stars (2) | Champion Black / Volt Chrome |
| Streak track (4) | Sunrise Coral, Deep Teal, Ultraviolet, Polar Shift (colour-shifting) |
| Season (12, one per calendar month, 8.5) | Jan Frost, Feb Rosewood, Mar Sprout, Apr Rainfall, May Meadow, Jun Solstice, Jul Ember, Aug Dune, Sep Harvest, Oct Smoke, Nov Slate, Dec Evergreen |

**Finish (6)**: Gloss (free); Matte 1,500, Metallic 2,500, Pearlescent 4,000 (coins, total 8,000); Chrome (achievement `maxed_out` II); Neon Wire, a dark body with glowing edges (achievement `volt_hunter` II). A finish, once owned, can be used on every car.

**Livery (13 global + 2 per car)**: Solid and Centre Stripe (free); Twin Stripe 400, Side Flash 400, Half Split 600, Chequer Band 800, Bolt 1,000, Fade 1,200, Pinstripe Grid 1,500, Hazard 1,800 (coins, total 7,700); Mesa Bands (rival 4); Lightning Fork and Circuit Trace (streak track); plus "Works" and "Master" for each car (car mastery 2 and 5), usable only on that car.

**Rail glow (15)**: Cyan, White, Magenta (free); Orange 800, Violet 800, Red 1,200, Gold 1,800, Ice Blue 2,400 (coins, total 7,000); Lamp Amber (rival 1), Rooftop Ultraviolet (rival 3); Lime, Rainbow Cycle (animated hue), Slow Pulse Cyan (animated) from the streak track; Pulse White (`climber` III), Heartbeat Red (`regular` IV).

**Spark (12)**: White-Gold, Blue (free); Green 600, Pink 600, Purple 1,000, Red 1,500 (coins, total 3,700); Arcade Magenta (rival 2), Glacier Ice (rival 5); Ember Orange, Prismatic, Starlight from the streak track; Gold Leaf (`edge_dweller` III).

**Titles (25)**: "Rookie" (default); 13 from achievements (section 9, "Extra reward" column); "Voltline Champion" (rival 6); ten "<Car> Master" titles (car mastery 5). **(stretch)** "Overdriven".

Coin-priced cosmetics: 30 items, **32,400** coins. Earned cosmetics: 62 items (not counting titles).

### 7.3 Rules

- Bought in the paint booth of the garage. Anything can be previewed on the car before buying. Equipping is free and unlimited.
- Catalog entry shape: `{ "id": "paint.copper", "kind": "paint", "name": "Copper", "source": { "type": "coins", "price": 800 }, "params": { } }`. Source types: `free`, `coins`, `rival`, `leagueMastery`, `achievement`, `streak`, `season`, `carMastery`.
- Ids are namespaced by kind: `paint.*`, `finish.*`, `livery.*`, `rail.*`, `spark.*`, `title.*`, `trail.*`. Per-car liveries are `livery.works.<carId>` and `livery.master.<carId>`.
- AI drivers have fixed identity colours owned by the AI roster; they never use the player's equipped paint.
- Loaner cars in the Daily Challenge use the car's default paint with the player's rail glow and spark.
- Earned cosmetics are shown locked with their exact unlock condition; none are hidden except the reward of the hidden achievement.

---

## 8. Daily systems: missions, Daily Challenge, streak, seasons

### 8.1 What a "day" is

- The day key is the device's **local calendar date** as `YYYY-MM-DD`. Why local and not UTC: a UTC day changes in the middle of the afternoon or evening for much of the world, which breaks streaks for people who play at the same local time every day. "Same Daily Challenge for everyone" still holds per date: everybody whose calendar says 2026-12-09 gets the same challenge, and ghost links carry their date key, so they work across time zones.
- `rollDay(save, today)` runs at app start, whenever the app becomes visible again, and whenever the main menu is shown. It never runs during an event.
- `clock.day` is the latest day the game has ever seen. It never moves backwards.
- `today == clock.day`: nothing happens.
- `today > clock.day`: roll forward. In order: settle the season if the month changed (8.5); draw new missions (8.2); prune Daily Challenge records older than 60 days; set `clock.day = today`.
- `today < clock.day` (the device clock was moved back): nothing rolls, and **no date-keyed reward is paid** (mission rewards, Daily Challenge tiers, streak ticks, paid ghost links) until the device date reaches `clock.day` again. Purses, stars and everything else are unaffected.
- Moving the clock forward to collect future days cannot be prevented offline and is not defended against.

### 8.2 Daily missions

Three missions a day: one **Easy**, one **Medium**, one **Hard**.

| Difficulty | Reward | Design intent |
|---|---|---|
| Easy | `round10(80 x EM)` | Done by simply playing 2-3 events |
| Medium | `round10(120 x EM)` | Done in a normal 20-minute session |
| Hard | `round10(180 x EM)` | Needs intent or a longer session |
| All three completed | `round10(120 x EM)` bonus | |

`EM` is read when the missions are drawn and stored with them. Rewards are paid automatically at the moment a mission completes. Unfinished missions disappear at the next roll with no penalty.

**Templates (33).** Targets are given as Easy / Medium / Hard; "-" means the template is not offered at that difficulty. Scope `day` accumulates over all events finished today; scope `single` must be reached inside one event.

| # | Template id | Category | Text | Scope | Easy / Medium / Hard | Offered only if |
|---|---|---|---|---|---|---|
| 1 | `finish_events` | volume | Finish {n} events | day | 3 / 5 / 8 | always |
| 2 | `drive_km` | volume | Drive {n} km | day | 10 / 20 / 35 | always |
| 3 | `win_events` | results | Win {n} events against opponents | day | 1 / 2 / 4 | always |
| 4 | `podiums` | results | Finish in the top 3 against opponents {n} times | day | 2 / 4 / 6 | always |
| 5 | `earn_stars` | results | Earn {n} new career stars | day | 1 / 2 / 3 | at least 6 unearned stars in open events |
| 6 | `lead_laps` | results | Lead {n} laps | day | 3 / 6 / 10 | always |
| 7 | `comeback` | results | Finish top 3 (Medium) or win (Hard) after being last at the end of lap 1 | single | - / 1 / 1 | always |
| 8 | `overtakes_total` | overtaking | Make {n} overtakes | day | 10 / 20 / 35 | always |
| 9 | `overtakes_single` | overtaking | Make {n} overtakes in one event | single | 4 / 6 / 8 | always |
| 10 | `boost_passes` | overtaking | Overtake {n} cars while boosting | day | 2 / 4 / 7 | always |
| 11 | `rush_passes` | overtaking | Pass {n} cars in Overtake Rush | day | 15 / 30 / 50 | a RUSH event is open |
| 12 | `edge_time` | edge | Spend {n} seconds on the edge | day | 30 / 60 / 100 | always |
| 13 | `edge_share` | edge | Spend at least {n}% of one event on the edge | single | 15 / 20 / 25 | always |
| 14 | `edge_chain` | edge | Hold one edge slide for {n} seconds | single | 2.0 / 3.0 / 4.0 | always |
| 15 | `edge_medal` | edge | Score Silver or better in {n} Edge Run events | day | 1 / 2 / 3 | an EDGE event is open |
| 16 | `clean_events` | clean | Finish {n} events without deslotting | day | 1 / 3 / 5 | always |
| 17 | `clean_laps` | clean | Complete {n} clean laps (no deslot, no contact) | day | 5 / 10 / 18 | always |
| 18 | `no_contact` | clean | Finish {n} races without rear-ending anyone | day | 1 / 2 / 4 | always |
| 19 | `near_saves` | clean | Save {n} near-deslots (stability at 10% or less, then recover) | day | 2 / 4 / 7 | always |
| 20 | `boosts_fired` | boost | Fire boost {n} times | day | 5 / 10 / 18 | always |
| 21 | `no_boost_win` | boost | Win {n} events against opponents without boosting | day | - / 1 / 2 | always |
| 22 | `draft_time` | draft | Draft for {n} seconds | day | 15 / 30 / 50 | always |
| 23 | `slingshots` | draft | Make {n} slingshot passes | day | 1 / 3 / 5 | always |
| 24 | `fastest_laps` | pace | Set the fastest lap in {n} races | day | 1 / 2 / 3 | always |
| 25 | `pb_laps` | pace | Beat {n} of your Time Attack personal bests | day | 1 / 2 / 3 | Time Attack unlocked and at least 3 personal bests exist |
| 26 | `daily_tier` | modes | Daily Challenge: finish it (Easy), reach Silver (Medium), reach Gold (Hard) | day | 1 / 1 / 1 | Daily Challenge unlocked |
| 27 | `ranked_finish` | modes | Finish {n} ranked races | day | 1 / 2 / 4 | Ranked unlocked |
| 28 | `ranked_top2` | modes | Finish in the top 2 in {n} ranked races | day | 1 / 2 / 3 | Ranked unlocked |
| 29 | `elim_final` | modes | Reach the final two in {n} Elimination events | day | 1 / 2 / 3 | an ELIM event is open |
| 30 | `class_events` | garage | Finish {n} events in a Class {X} car | day | 2 / 4 / 6 | X = a random class in which the player owns a car |
| 31 | `car_variety` | garage | Finish events in {n} different cars | day | 2 / 3 / 4 | the player owns at least n cars |
| 32 | `buy_upgrades` | garage | Buy {n} upgrade levels | day | 1 / 2 / - | at least n levels are affordable when drawn |
| 33 | `tuned_win` | garage | Win {n} events with non-neutral tuning | day | 1 / 2 / - | tuning unlocked |

**Drawing.** At the first roll of a day, with a PRNG seeded from `hash(save.seed, dayKey)`:

1. For each difficulty in the order Easy, Medium, Hard: collect templates that have a target at that difficulty, whose "offered only if" holds now, whose category has not been used by an earlier slot today, and which were not among yesterday's three. Pick one uniformly.
2. If the filtered list is empty, drop the "not yesterday" filter, then the category filter. (`finish_events`, `overtakes_total` and `edge_time` are always eligible, so a pick always exists.)
3. Store `tpl`, `diff`, `target`, `param` (the class for `class_events`), `reward`, `progress = 0`.

**First day.** The first set is fixed so that it teaches: Easy `finish_events` (3), Medium `boosts_fired` (10), Hard `edge_time` (100 s).

**Reroll.** Once per day, free: the player replaces one uncompleted mission with another of the same difficulty (same filters, excluding the three currently shown). Its progress starts at 0.

**Counting.** Progress is added in `commitResult`, from finished events in every mode except Versus. Events finished before a mission was drawn or rerolled do not count toward it.

### 8.3 Daily Challenge

One event per day, the same for everyone with that date, always in a **loaner car** so that a new player and a veteran are compared on driving alone.

`dailySpec(dayKey)`: seed a PRNG with the 32-bit FNV-1a hash of `"voltline-daily-" + dayKey` and draw, in this order:

| Draw | Rule |
|---|---|
| 1. Track | A 32-bit `trackSeed` handed to the gameplay designer's seeded track generator. If no generator ships in v1: pick one of the 11 slots uniformly, then forward or reverse |
| 2. Class | C 25%, B 30%, A 30%, S 15% |
| 3. Car | Uniform among that class's cars |
| Mode (not drawn) | By weekday of the date: Mon TA, Tue RACE, Wed EDGE, Thu RUSH, Fri ELIM, Sat RACE, Sun TA |

Fixed settings: loaner at uniform level 3, neutral tuning, tuning sliders disabled. AI (RACE, ELIM): same class, level 3, lead skill 0.82, field 6 (4 on a 2-lane track), assists off, player starts last. Length: RACE `round(100 / PL)` laps clamped to 2..8; ELIM `fieldSize - 1` laps; TA 3 timed laps; EDGE 75 s; RUSH 80 s.

| Mode | Bronze | Silver | Gold |
|---|---|---|---|
| TA (best lap) | 1.08 x PL | 1.03 x PL | 1.00 x PL |
| RACE, ELIM (position) | top 4 (top 3 of 4) | top 2 | win |
| EDGE (score) | 0.50 x ref | 0.72 x ref | 0.92 x ref |
| RUSH (passes) | 0.55 x ref | 0.75 x ref | 0.95 x ref |

`PL` and `ref` here come from the REF bot driving **the loaner car itself** at level 3 on the day's track. They are computed on the device by fast-forwarding the headless sim when the Daily screen is first opened, and cached in memory for the day.

Reward loop:

- Unlimited attempts. Each tier pays once per date, the first time it is reached: Bronze `round10(100 x EM)`, Silver `+round10(100 x EM)`, Gold `+round10(150 x EM)`. Reaching Gold directly pays all three.
- No purse and no style bonuses, so retrying for a better result is never "wasted coin time" compared with a result already banked, and nobody needs to grind it.
- The first finished attempt of the day ticks the streak (8.4), whatever the result.
- The best result of the day is stored with its tier, and can be shared as a text line and a ghost challenge link (ghost format is not owned here). Example share text: `Voltline Daily 2026-12-09 | EDGE | Cathode | 18,450 | Gold`.
- The Daily doubles as the showroom: for a player who only owns class C cars, three days in four it is a drive in a car from a higher class.

### 8.4 Streak

A streak day is any day on which the player **completes at least one mission or finishes the Daily Challenge once**. Either takes under five minutes.

On the first qualifying action of day `D`:

```
gap = whole days between streak.lastDay and D        (1 = consecutive; no lastDay = first ever)
if first ever or gap == 1:        current += 1
else if gap - 1 <= shields:       shields -= (gap - 1);  current += 1
else:                             current = 1
lastDay = D;  best = max(best, current)
cycleDay = ((current - 1) mod 7) + 1
pay round10(STREAK[cycleDay] x EM)
if cycleDay == 7:  cycles += 1;  grant streak-track item number `cycles`;  shields = min(2, shields + 1)
```

| Cycle day | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|
| `STREAK` coins (x `EM`) | 50 | 70 | 100 | 130 | 150 | 200 | 400 + streak-track item + 1 shield |

- **Shields.** The player starts with 1 and holds at most 2. A missed day silently consumes a shield and the streak continues. Two shields cover a weekend away. Shields cannot be bought.
- **Streak track.** `cycles` counts completed 7-day cycles over the lifetime of the save and never decreases, so a broken streak delays the next item but never takes anything away. Items in order: 1 spark Ember Orange, 2 paint Sunrise Coral, 3 rail glow Lime, 4 livery Lightning Fork, 5 spark Prismatic, 6 paint Deep Teal, 7 rail glow Rainbow Cycle, 8 livery Circuit Trace, 9 paint Ultraviolet, 10 spark Starlight, 11 rail glow Slow Pulse Cyan, 12 paint Polar Shift. From cycle 13 on: `round10(1000 x EM)` coins.
- The menu shows the current streak, the shields held, and before today's tick either "play today to keep your streak" or "a shield will cover yesterday".
- Nothing is ever lost except the position in the 7-day cycle. There are no countdown timers on screen.

### 8.5 Seasons

A season is a calendar month, local time (`season.id = "YYYY-MM"`). It exists to give Ranked a monthly reason to return, without a server.

At the first roll in a new month, for the stored (closing) season:

1. If it has at least 5 ranked races: pay the season coins for its peak tier (200 / 400 / 800 / 1,400 / 2,200 / 3,200 for tier 0..5), grant that month's season paint (7.2), and add 1 to `ranked.seasonsPlayed`.
2. Apply the ranked document's season reset to the rating (default proposal if that document is silent: move the rating halfway back toward the starting rating).
3. Start the new season with `races = 0` and `peakTier` = the tier after the reset.

If several months were skipped, only the stored season is settled. The same month's paint returns every year, so a missed paint is never gone for good.

### 8.6 Weekly Gauntlet (stretch)

Seeded by ISO week. Five events back to back in one loaner car at level 3, rising AI skill (0.70, 0.76, 0.82, 0.88, 0.94), no restarts; the run ends at the first event not finished in the top 3. Pays `round10(300 x EM)` per event cleared, once per week per event index, and the title "Gauntlet Runner" for clearing all five. Needs one more record in the save (`gauntlet: { week, bestCleared }`).

---

## 9. Achievements

45 achievements with 143 tiers. Tiers are numbered I to IV and must be earned in order (reaching a high value at once pays all skipped tiers).

Rules:

- Progress is **derived from stored state** (the key in brackets), never stored separately. Keys starting with `stats.`, `streak.`, `daily.`, `ranked.` and `versus.` are stored counters; keys starting with `career.`, `garage.`, `ta.` and `cosmetics.` are computed from the save on demand. The save holds only the highest paid tier per achievement.
- Evaluated after every `commitResult`, every purchase and every `rollDay`. Newly reached tiers pay immediately and queue a notification.
- Coins are flat (not multiplied by `EM`): 100 / 300 / 800 / 2,000 for tiers I / II / III / IV unless the table says otherwise. Total: **78,550** coins.
- Tier I of `winners_circle`, `podium_regular`, `edge_dweller`, `full_send`, `clean_sheet` and `overtaker` is reachable in the first session on purpose.
- One achievement is hidden (shown as "???" until earned).
- Versus results never feed any stat except `versus.matches`.

| # | ID | Name | Counts (stat key) | Tier thresholds | Coins per tier | Extra reward |
|---|---|---|---|---|---|---|
| 1 | `star_collector` | Star Collector | Career stars earned (`career.stars`) | 20 / 60 / 110 / 162 | 100 / 300 / 800 / 2,000 | IV: paint Volt Chrome |
| 2 | `rival_slayer` | Rival Slayer | Rivals beaten (`career.rivalsBeaten`) | 1 / 3 / 6 | 100 / 300 / 800 | III: title "Rival Slayer" |
| 3 | `clean_sweep` | Clean Sweep | Leagues with all 27 stars (`career.leaguesMastered`) | 1 / 3 / 6 | 100 / 300 / 800 | III: title "Completionist" |
| 4 | `podium_regular` | Podium Regular | Top-3 finishes against opponents (`stats.podiums`) | 3 / 30 / 100 / 250 | 100 / 300 / 800 / 2,000 | - |
| 5 | `winners_circle` | Winner's Circle | Wins against opponents (`stats.wins`) | 1 / 15 / 60 / 150 | 100 / 300 / 800 / 2,000 | IV: title "Serial Winner" |
| 6 | `underdog` | Underdog | Career wins with car PR at least 8 below the event's recommended PR (`stats.underdogWins`) | 1 / 5 / 20 | 100 / 300 / 800 | III: title "Underdog" |
| 7 | `edge_dweller` | Edge Dweller | Total seconds on the edge (`stats.edgeTime`) | 60 / 1,000 / 4,000 / 12,000 | 100 / 300 / 800 / 2,000 | III: spark Gold Leaf |
| 8 | `tightrope` | Tightrope | Longest single edge chain, seconds (`stats.bestEdgeChain`) | 2 / 4 / 6 | 100 / 300 / 800 | - |
| 9 | `clean_sheet` | Clean Sheet | Events finished with 0 deslots (`stats.cleanEvents`) | 3 / 30 / 120 / 250 | 100 / 300 / 800 / 2,000 | - |
| 10 | `untouchable` | Untouchable | Best run of consecutive finished events with 0 deslots (`stats.bestCleanStreak`) | 3 / 8 / 15 | 100 / 300 / 800 | III: title "Untouchable" |
| 11 | `flying_lessons` | Flying Lessons | Total deslots (`stats.deslots`) | 10 / 100 / 500 | 50 / 100 / 200 | III: title "Frequent Flyer" |
| 12 | `saved_it` | Saved It | Recoveries from stability at or below 10% without deslotting (`stats.nearSaves`) | 10 / 100 / 500 | 100 / 300 / 800 | - |
| 13 | `full_send` | Full Send | Boosts fired (`stats.boostsFired`) | 10 / 250 / 1,500 | 100 / 300 / 800 | - |
| 14 | `battery_saver` | Battery Saver | Wins against opponents without firing boost (`stats.noBoostWins`) | 1 / 10 / 30 | 100 / 300 / 800 | - |
| 15 | `air_mail` | Air Mail (hidden) | Deslot while at or above 95% of your car's top speed (`stats.airMail`) | 1 | 200 | title "Air Mail" |
| 16 | `overtaker` | Overtaker | Total overtakes (`stats.overtakes`) | 25 / 300 / 1,500 / 4,000 | 100 / 300 / 800 / 2,000 | IV: title "Overtaker" |
| 17 | `slipstreamer` | Slipstreamer | Total seconds drafting (`stats.draftTime`) | 60 / 600 / 3,000 | 100 / 300 / 800 | - |
| 18 | `slingshot` | Slingshot | Slingshot passes (overtake within 2.0 s of leaving a draft) (`stats.draftOvertakes`) | 5 / 50 / 250 | 100 / 300 / 800 | - |
| 19 | `comeback_kid` | Comeback Kid | Wins after being last at the end of lap 1 (field of 4 or more) (`stats.comebackWins`) | 1 / 5 / 20 | 100 / 300 / 800 | - |
| 20 | `photo_finish` | Photo Finish | Wins by less than 0.20 s (`stats.photoFinishes`) | 1 / 5 / 15 | 100 / 300 / 800 | - |
| 21 | `lights_to_flag` | Lights to Flag | Wins leading at every lap end (4+ laps, field of 4+) (`stats.lightsToFlag`) | 1 / 8 / 25 | 100 / 300 / 800 | - |
| 22 | `paint_intact` | Paint Intact | Wins with zero contact given or taken (field of 4+) (`stats.noContactWins`) | 3 / 20 / 60 | 100 / 300 / 800 | - |
| 23 | `last_one_standing` | Last One Standing | Elimination wins (`stats.elimWins`) | 1 / 8 / 25 | 100 / 300 / 800 | - |
| 24 | `rush_royalty` | Rush Royalty | Total passes in Overtake Rush (`stats.rushPasses`) | 50 / 500 / 2,000 | 100 / 300 / 800 | - |
| 25 | `medal_cabinet` | Medal Cabinet | Time Attack medals of any tier (track x class pairs) (`ta.medals>=1`) | 5 / 20 / 44 | 100 / 300 / 800 | - |
| 26 | `gold_standard` | Gold Standard | Gold or Volt medals (`ta.medals>=3`) | 3 / 15 / 44 | 100 / 300 / 800 | III: title "Gold Standard" |
| 27 | `volt_hunter` | Volt Hunter | Volt medals (`ta.medals>=4`) | 1 / 11 / 44 | 300 / 1,200 / 4,000 | II: finish Neon Wire; III: title "Voltmaster" |
| 28 | `ghostbuster` | Ghostbuster | Personal-best laps improved in Time Attack (`stats.pbImproved`) | 5 / 40 / 120 | 100 / 300 / 800 | - |
| 29 | `challenger` | Challenger | Friends' ghost challenge links beaten (`stats.ghostLinksBeaten`) | 1 / 5 / 20 | 100 / 300 / 800 | - |
| 30 | `gauntlet_thrown` | Gauntlet Thrown | Ghost challenge links created (`stats.ghostLinksCreated`) | 1 / 10 | 100 / 300 | - |
| 31 | `garage_builder` | Garage Builder | Cars owned (`garage.owned`) | 3 / 6 / 10 | 100 / 300 / 800 | - |
| 32 | `wrench_time` | Wrench Time | Upgrade levels bought (`stats.upgradesBought`) | 6 / 60 / 180 / 360 | 100 / 300 / 800 / 2,000 | IV: title "Chief Mechanic" |
| 33 | `maxed_out` | Maxed Out | Cars with all 36 upgrade levels (`garage.maxed`) | 1 / 4 / 10 | 100 / 300 / 800 | II: finish Chrome |
| 34 | `car_whisperer` | Car Whisperer | Total car mastery levels (`garage.masteryLevels`) | 5 / 20 / 50 | 100 / 300 / 800 | - |
| 35 | `setup_artist` | Setup Artist | Different tracks won on with non-neutral tuning (`size of stats.tunedTracks`) | 3 / 11 | 100 / 300 | - |
| 36 | `dressed_to_win` | Dressed to Win | Cosmetic items owned (`cosmetics.owned`) | 10 / 30 / 60 | 100 / 300 / 800 | - |
| 37 | `regular` | Regular | Best daily streak, days (`streak.best`) | 3 / 7 / 30 / 100 | 100 / 300 / 800 / 2,000 | III: title "Regular"; IV: rail glow Heartbeat Red |
| 38 | `mission_control` | Mission Control | Daily missions completed (`stats.missionsCompleted`) | 9 / 60 / 200 / 500 | 100 / 300 / 800 / 2,000 | - |
| 39 | `daily_driver` | Daily Driver | Daily Challenges finished (`daily.completedTotal`) | 3 / 30 / 100 / 200 | 100 / 300 / 800 / 2,000 | IV: title "Daily Driver" |
| 40 | `daily_gold` | Daily Gold | Daily Challenge golds (`daily.goldTotal`) | 3 / 20 / 60 | 100 / 300 / 800 | - |
| 41 | `odometer` | Odometer | Total distance driven, km (`stats.distanceM / 1000`) | 50 / 500 / 1,500 / 3,000 | 100 / 300 / 800 / 2,000 | - |
| 42 | `climber` | Climber | Highest ranked tier reached (tier index 1-5) (`ranked.peakTier`) | 1 / 2 / 4 / 5 | 100 / 300 / 800 / 2,000 | III: rail glow Pulse White |
| 43 | `ranked_veteran` | Ranked Veteran | Ranked races finished (`ranked.races`) | 10 / 100 / 300 | 100 / 300 / 800 | - |
| 44 | `season_ticket` | Season Ticket | Seasons with at least 5 ranked races (`ranked.seasonsPlayed`) | 1 / 3 / 12 | 100 / 300 / 800 | - |
| 45 | `house_rules` | House Rules | Local Versus matches finished (`versus.matches`) | 1 / 10 / 50 | 100 / 300 / 500 | - |

Definitions of the stats that are not obvious from `RaceResult`:

| Stat | Increment rule |
|---|---|
| `stats.wins` | `position == 1` in RACE, ELIM, DUEL, Ranked or a race-type Daily Challenge |
| `stats.podiums` | `position <= 3` with `fieldSize >= 4` |
| `stats.underdogWins` | A career win in RACE, ELIM or DUEL where the PR of the player's car is at most the event's Rec. PR minus 8 |
| `stats.cleanEvents`, `stats.bestCleanStreak` | Finished events with `deslots == 0`; the running streak resets on any finished event with a deslot |
| `stats.bestEdgeChain` | Maximum of `longestEdgeChain` |
| `stats.noBoostWins` | A win (as above) with `boostsFired == 0` |
| `stats.airMail` | Set to 1 when `maxDeslotSpeedFrac >= 0.95` |
| `stats.comebackWins` | A win with `fieldSize >= 4` and `positionAtLapEnd[0] == fieldSize` |
| `stats.photoFinishes` | A win with `0 < marginToNext < 0.20` |
| `stats.lightsToFlag` | A win with `fieldSize >= 4`, at least 4 laps and every entry of `positionAtLapEnd` equal to 1 |
| `stats.noContactWins` | A win with `fieldSize >= 4`, `hitsGiven == 0` and `hitsTaken == 0` |
| `stats.pbImproved` | A Time Attack session (career or free play) that beats an existing best lap for that slot and class |
| `stats.tunedTracks` | The set of track slots on which the player has won with gear or magnet not 0; the achievement counts its size |
| `career.rivalsBeaten` | Number of rival duels with star 1 |
| `garage.owned` | Number of owned cars |
| `ta.medals>=k` | Number of (slot, class) pairs whose medal index is at least k |
| `garage.maxed` | Cars with all six tracks at level 6 |
| `garage.masteryLevels` | Sum of mastery levels over all cars |
| `cosmetics.owned` | Owned cosmetic items excluding free ones and titles |
| `career.leaguesMastered` | Leagues with all 27 stars |

---

## 10. Player level and XP: cut

There is no account level and no XP bar.

1. **The jobs a level does are already done.** Stars say how far the player is. Coins are spending power. Rating is skill. Medals and achievement tiers are mastery. A level would be a fifth number that only measures time played.
2. **It would carry no decision.** A level that gates content duplicates the star gates; a level that pays coins duplicates purses. Either way the player never chooses anything because of it.
3. **Named feats beat numbers.** "Beat Roxy to unlock Class B" is clearer and more motivating than "reach level 12".
4. **Results screen budget.** After a race the player already sees position, purse with bonuses, stars, mission progress and achievement pops. Another bar would dilute them.

What covers the "always something filling up" role instead, at no extra stored state:

- **Car mastery** (3.5): per car, from its odometer, cosmetic rewards only.
- **Completion percentage** on the profile, derived: `(career stars + Time Attack medal tiers + achievement tiers + upgrade levels owned + cars owned) / (162 + 176 + 143 + 360 + 10)`.

---

## 11. Save data

### 11.1 Storage layout

| localStorage key | Owner | Content | Size budget |
|---|---|---|---|
| `voltline.save.a`, `voltline.save.b` | this document | The save, in two alternating slots (11.4) | 40 KB each |
| `voltline.save.backup` | this document | The previous save, kept when the player imports or resets | 40 KB |
| `voltline.settings` | UI and audio | Controls, audio volumes, quality, accessibility. Never touched by save reset or import | 2 KB |
| `voltline.ghost.<slot>.<class>` | ghost system | Personal-best lap ghost for a Time Attack pair. At most 44 | about 8 KB each |
| `voltline.ghost.daily` | ghost system | Today's Daily Challenge best ghost; overwritten daily | 8 KB |
| `voltline.ghost.rx.<hash>` | ghost system | Ghosts received through challenge links; least recently used, at most 10 | 8 KB each |

Total target: under 1 MB (localStorage allows about 5 MB). The save refers to ghosts only by their derivable key, never embeds them.

### 11.2 The save document (schema 1)

A complete example: a player on their sixth day, at the start of League 3, saving up for the Filament. `career.events` and `timeAttack` are abridged to representative entries; every key that can exist is present and the numbers are mutually consistent (spent = Nib upgrades 7,600 + Skitter upgrades 1,180 + Thimble 1,500 + two cosmetics 700).

```json
{
  "schema": 1,
  "rev": 1287,
  "appVersion": "1.0.0",
  "createdAt": "2026-12-09T15:04:11Z",
  "updatedAt": "2026-12-14T20:41:55Z",
  "seed": 3812290417,

  "profile": { "name": "Player", "title": "title.rookie" },

  "wallet": { "coins": 4270, "earned": 15250, "spent": 10980 },

  "clock": { "day": "2026-12-14" },

  "career": {
    "events": {
      "L1E1": { "stars": 7, "plays": 3, "bestPos": 1, "bestTime": 47.82, "bestLap": 15.31, "bestScore": 0, "failStreak": 0 },
      "L1E5": { "stars": 3, "plays": 2, "bestPos": 1, "bestTime": 60.0, "bestLap": 15.02, "bestScore": 14200, "failStreak": 0 },
      "L2B": { "stars": 1, "plays": 4, "bestPos": 1, "bestTime": 121.4, "bestLap": 23.6, "bestScore": 0, "failStreak": 0 },
      "L3E2": { "stars": 0, "plays": 2, "bestPos": 1, "bestTime": 0, "bestLap": 30.42, "bestScore": 0, "failStreak": 2 }
    },
    "rivalRewards": 2,
    "masteryPaid": [true, false, false, false, false, false]
  },

  "garage": {
    "current": "skitter",
    "lastByClass": { "C": "nib", "B": "skitter", "A": null, "S": null },
    "cars": {
      "nib": {
        "acquired": "2026-12-09",
        "up": { "motor": 6, "tires": 6, "magnet": 5, "brakes": 4, "cap": 4, "chassis": 5 },
        "tune": { "def": { "gear": 0, "magnet": 0 }, "byTrack": { "T1": { "gear": -2, "magnet": 0 } } },
        "odoM": 189400, "masteryPaid": 4, "events": 61, "wins": 22,
        "look": { "paint": "paint.volt_yellow", "paint2": "paint.graphite", "finish": "finish.gloss", "livery": "livery.works.nib" }
      },
      "thimble": {
        "acquired": "2026-12-10",
        "up": { "motor": 0, "tires": 0, "magnet": 0, "brakes": 0, "cap": 0, "chassis": 0 },
        "tune": { "def": { "gear": 0, "magnet": 0 }, "byTrack": {} },
        "odoM": 43400, "masteryPaid": 2, "events": 14, "wins": 4,
        "look": { "paint": "paint.leaf_green", "paint2": "paint.bone_white", "finish": "finish.gloss", "livery": "livery.works.thimble" }
      },
      "skitter": {
        "acquired": "2026-12-13",
        "up": { "motor": 2, "tires": 2, "magnet": 1, "brakes": 1, "cap": 0, "chassis": 1 },
        "tune": { "def": { "gear": -1, "magnet": 0 }, "byTrack": {} },
        "odoM": 24000, "masteryPaid": 1, "events": 6, "wins": 2,
        "look": { "paint": "paint.teal", "paint2": "paint.bone_white", "finish": "finish.gloss", "livery": "livery.twin_stripe" }
      }
    }
  },

  "cosmetics": {
    "owned": ["paint.teal", "livery.twin_stripe", "rail.lamp_amber", "spark.arcade_magenta", "livery.works.nib", "livery.works.thimble"],
    "equipped": { "rail": "rail.lamp_amber", "spark": "spark.white_gold", "trail": null }
  },

  "timeAttack": {
    "T2:C": { "bestLap": 21.874, "medal": 2, "medalPaid": 2, "carId": "nib", "sessions": 5, "day": "2026-12-10" },
    "T3:C": { "bestLap": 23.02, "medal": 3, "medalPaid": 3, "carId": "nib", "sessions": 8, "day": "2026-12-12" }
  },

  "missions": {
    "day": "2026-12-14",
    "em": 1.7,
    "slots": [
      { "tpl": "overtakes_total", "diff": "E", "target": 10, "param": null, "progress": 10, "reward": 140, "done": true },
      { "tpl": "class_events", "diff": "M", "target": 4, "param": "B", "progress": 1, "reward": 200, "done": false },
      { "tpl": "no_boost_win", "diff": "H", "target": 2, "param": null, "progress": 0, "reward": 310, "done": false }
    ],
    "rerolled": false,
    "bonusPaid": false,
    "prevTpls": ["finish_events", "edge_time", "fastest_laps"],
    "scratch": { "cars": ["skitter"] }
  },

  "streak": { "current": 6, "best": 6, "lastDay": "2026-12-14", "shields": 1, "cycles": 0 },

  "daily": {
    "records": {
      "2026-12-12": { "mode": "RACE", "best": 2, "tier": 2, "paidTier": 2, "attempts": 2 },
      "2026-12-14": { "mode": "TA", "best": 27.412, "tier": 3, "paidTier": 3, "attempts": 4 }
    },
    "completedTotal": 5,
    "goldTotal": 1
  },

  "ranked": {
    "rating": 1085, "peak": 1102, "tier": 1, "peakTier": 1, "promoPaid": 1,
    "races": 14, "wins": 5, "seasonsPlayed": 0,
    "season": { "id": "2026-12", "races": 14, "peakTier": 1 }
  },

  "ghostLinks": { "beaten": ["a91f03c2"], "created": ["77e0b1d4"], "paidDay": "2026-12-12", "paidCount": 1 },

  "versus": { "matches": 3, "p1Wins": 2, "p2Wins": 1 },

  "stats": {
    "events": 96, "playTimeS": 12480, "distanceM": 309300,
    "wins": 31, "podiums": 52, "underdogWins": 2, "elimWins": 3,
    "overtakes": 402, "boostOvertakes": 61, "draftOvertakes": 38, "rushPasses": 120,
    "edgeTime": 2890.5, "bestEdgeChain": 4.3,
    "deslots": 74, "nearSaves": 45, "airMail": 0,
    "cleanEvents": 39, "cleanStreak": 2, "bestCleanStreak": 6,
    "boostsFired": 388, "noBoostWins": 1, "draftTime": 610.2,
    "comebackWins": 4, "photoFinishes": 1, "lightsToFlag": 0, "noContactWins": 5,
    "pbImproved": 9, "ghostLinksBeaten": 1, "ghostLinksCreated": 1,
    "upgradesBought": 37, "tunedTracks": ["T1", "T3"], "missionsCompleted": 13
  },

  "achievements": {
    "paid": {
      "star_collector": 1, "rival_slayer": 1, "clean_sweep": 1, "podium_regular": 2, "winners_circle": 2, "underdog": 1,
      "edge_dweller": 2, "tightrope": 2, "clean_sheet": 2, "untouchable": 1, "flying_lessons": 1, "saved_it": 1,
      "full_send": 2, "battery_saver": 1, "overtaker": 2, "slipstreamer": 2, "slingshot": 1, "comeback_kid": 1,
      "photo_finish": 1, "paint_intact": 1, "last_one_standing": 1, "rush_royalty": 1, "ghostbuster": 1,
      "challenger": 1, "gauntlet_thrown": 1, "garage_builder": 1, "wrench_time": 1, "car_whisperer": 1,
      "regular": 1, "mission_control": 1, "daily_driver": 1, "odometer": 1, "climber": 1, "ranked_veteran": 1,
      "house_rules": 1
    }
  },

  "tutorial": { "step": 7, "done": true, "tipsSeen": ["boost", "laneChange", "draft", "edge", "deslot", "elimination"] },

  "ui": { "seen": ["unlock.ranked", "car.skitter", "league.3"], "toasts": [] },

  "commits": ["r_18f3a9c2_0412", "r_18f3a9d0_0007"]
}
```

### 11.3 Field reference

| Path | Type | Meaning and rules |
|---|---|---|
| `schema` | int | Version of this structure. 1 at launch |
| `rev` | int | +1 on every write. Decides which slot is newer and guards against stale tabs |
| `appVersion` | string | Version that last wrote the save; diagnostics only |
| `createdAt`, `updatedAt` | ISO UTC | Diagnostics only; never used for rewards |
| `seed` | uint32 | Random, fixed at creation. Seeds mission draws so they are stable across reloads within a day |
| `profile.name` | string, 1-12 chars | Shown in results, Versus and ghost links. Default "Player" |
| `profile.title` | cosmetic id | Equipped title |
| `wallet.coins` | int 0..9,999,999 | Spendable coins |
| `wallet.earned`, `wallet.spent` | int | Lifetime totals. Invariant: `coins == earned - spent` (checked on load; on mismatch trust `coins`) |
| `clock.day` | date key | Latest local date ever seen, and the day the daily systems are rolled to. Never decreases; date-keyed rewards are paid only while the device date equals it (8.1) |
| `career.events[id]` | object | Exists only for events finished at least once |
| `...stars` | int 0..7 (0..15 with Overdrive) | Bit mask: 1 = star 1, 2 = star 2, 4 = star 3, 8 = Overdrive star (stretch) |
| `...plays` | int | Finished runs |
| `...bestPos`, `bestTime`, `bestLap`, `bestScore` | number | Best final position, best total time (0 if not a lap event), best lap, best Edge score or Rush count |
| `...failStreak` | int | Consecutive finished runs without star 1; reset when star 1 is met. Drives the upgrade hint |
| `career.rivalRewards` | int 0..6 | Number of rival first-win reward bundles already granted. Rival N's bundle is granted when star 1 of `L<N>B` is set and `rivalRewards < N` |
| `career.masteryPaid[6]` | bool | League mastery bonus paid |
| `garage.current` | car id | Car shown in the garage and preselected |
| `garage.lastByClass` | map | Last car used per class, preselected for events of that class |
| `garage.cars[id]` | object | Exists only for owned cars |
| `...acquired` | date key | Diagnostics |
| `...up` | six ints 0..6 | Upgrade levels: `motor`, `tires`, `magnet`, `brakes`, `cap`, `chassis` |
| `...tune.def`, `...tune.byTrack[slot]` | `{gear, magnet}` ints -4..+4 | Tuning; a slider that is still locked is treated as 0 whatever is stored |
| `...odoM` | number | Odometer in metres; mastery level is derived from it |
| `...masteryPaid` | int 0..5 | Highest mastery level whose reward has been granted |
| `...events`, `...wins` | int | Per-car counters for the garage card |
| `...look` | object | Equipped `paint`, `paint2`, `finish`, `livery` ids |
| `cosmetics.owned` | id list | Every non-free cosmetic owned, including titles. Free items are implicitly owned |
| `cosmetics.equipped` | object | Profile-wide `rail`, `spark`, `trail` (stretch) |
| `timeAttack["<slot>:<class>"]` | object | Best lap, medal index, `medalPaid` (highest tier already paid), car used, session count, date of the best |
| `missions.day`, `em` | date key, number | Day the set was drawn for and the `EM` used |
| `missions.slots[3]` | object | `tpl`, `diff` (`E`, `M`, `H`), `target`, `param`, `progress`, `reward`, `done` |
| `missions.rerolled`, `bonusPaid` | bool | Daily reroll used; all-three bonus paid |
| `missions.prevTpls` | id list | Yesterday's templates, excluded from today's draw |
| `missions.scratch` | object | Per-day helper sets for missions that count distinct things (`cars`) |
| `streak` | object | `current`, `best`, `lastDay`, `shields` (0..2), `cycles` (lifetime completed 7-day cycles) |
| `daily.records[dayKey]` | object | `mode`, `best` (lap seconds, position, score or passes depending on mode), `tier`, `paidTier`, `attempts`. Last 60 days kept |
| `daily.completedTotal`, `goldTotal` | int | Lifetime counters (survive pruning) |
| `ranked.rating`, `peak`, `tier`, `races`, `wins` | numbers | Owned by the ranked design; listed so the save is complete |
| `ranked.peakTier`, `promoPaid` | int 0..5 | Highest tier ever reached; highest tier whose one-time bonus is paid |
| `ranked.seasonsPlayed` | int | Seasons settled with at least 5 races |
| `ranked.season` | object | `id` (`YYYY-MM`), `races`, `peakTier` of the running season |
| `ghostLinks.beaten`, `created` | hash lists, last 50 each | For once-per-link rewards and for refusing own links |
| `ghostLinks.paidDay`, `paidCount` | date key, int | Enforces 3 paid links per day |
| `versus` | object | Local match counters |
| `stats.*` | numbers | Lifetime counters, only ever increased (except `cleanStreak`). `tunedTracks` is a set of slot ids. Source of truth for achievements |
| `achievements.paid[id]` | int | Highest tier paid. Absent = 0 |
| `tutorial` | object | `step` reached, `done`, contextual tips already shown |
| `ui.seen` | id list | "New" badges already dismissed |
| `ui.toasts` | list | Notifications produced by commits that the UI has not shown yet; survives a reload |
| `commits` | id list, last 20 | Committed `resultId`s for idempotency |

**Never stored (always derived):** total stars; which leagues, events, rivals, modes, tuning sliders, licences and dealership cars are unlocked; `EM`; PR; mastery level; achievement progress; completion percentage; ownership of free cosmetics; mission eligibility.

### 11.4 Writing, loading, versioning

**Slot format.** Each slot holds `{ "rev": 1287, "sum": "9c1f33a0", "save": { ... } }`, where `sum` is the 32-bit FNV-1a hash (hex) of `JSON.stringify(save)`.

**Write.** After every committed mutation (result commit, purchase, equip, tuning change, day roll, tutorial step): bump `rev`, set `updatedAt`, serialise, write to the slot that does **not** hold the current highest `rev`. Never write during a running event. Before writing, re-read both slots' `rev`; if a stored `rev` is higher than the in-memory one (another tab wrote), discard the in-memory mutation and reload instead.

**Load.** Parse both slots; keep those whose `sum` matches; take the higher `rev`. If neither is valid: try `voltline.save.backup`; if that fails, start a fresh save and tell the player once.

**Quota errors.** On a failed write: delete received ghosts (`ghost.rx.*`), then the daily ghost, retry once. If it still fails, keep playing from memory and show a non-blocking warning.

**Other tabs.** On the `storage` event and when the tab becomes visible, reload if a slot has a higher `rev`.

**Versioning.**

- Additive changes (new keys) do **not** bump `schema`: on load the save is deep-merged over a default save, so missing keys get defaults. Unknown keys are preserved.
- Breaking changes (rename, removal, change of meaning or units) bump `schema` and add one migration function `migrate[n]: save(n) -> save(n+1)`. Load runs them in sequence. Each migration ships with a fixture save and a test.
- A save with a `schema` **newer** than the app understands is never modified: the game offers "export" and "start fresh in a separate slot", and keeps the newer data in `voltline.save.backup`.
- After migration and merge, a `repair` pass enforces invariants: levels clamped to 0..6, tuning to -4..+4, coins to range, unknown car, event and cosmetic ids dropped, equipped items that are not owned reset to defaults, `rivalRewards` bundles re-granted if missing.

**Export / import / reset.** Settings offers: "Export save" (text `VL1.<base64url(JSON)>.<sum>`, copy or share), "Import save" (validates the sum and schema, shows coins and stars of the incoming save, asks to confirm, stores the current save in `voltline.save.backup`), and "Reset progress" (double confirmation; clears save slots and ghosts, keeps settings, keeps a backup).

---

## 12. First session, minute by minute

Goals for the first 15 minutes: the player is racing within 20 seconds, has felt the edge and one deslot within 2 minutes, has bought something within 4, has seen every core system by 13, and leaves with three goals each less than ten minutes away.

Coins are the typical outcome for a new player using the tables above.

| Time | What the player does | What the game introduces | Coins earned (running) | Stars |
|---|---|---|---|---|
| 0:00-0:15 | Launch. Title over a live attract-mode race. One button: RACE | Nothing to read, no name entry, no settings | 0 | 0 |
| 0:15-1:30 | **Shakedown**: alone on T1 in the Nib, 2 laps | Three prompts, one at a time: "Hold to go"; "Let go before the corner. Sparks mean the edge, and the edge charges boost"; "Flick to change lane" at the first zone. Cannot be failed: a deslot here re-slots with no penalty and a one-line explanation | +150 (150) | 0 |
| 1:30-2:45 | **L1E1 Switch On**: 3 laps against 3 slow cars, starting P3 | A real race and a real finish position. Typical result: a win | | |
| 2:45-3:15 | Results | Purse with one bonus (`round10(80 x 1.10)` = 90), stars 1 and 2 (120), achievement Winner's Circle I (100) | +310 (460) | 2 |
| 3:15-3:50 | Garage, guided once | Arrow on Motor 1 (70) and Tires 1 (60); stat bars and PR move (200 to 204). Paint booth is visible, not forced | spent 130 | |
| 3:50-5:35 | **L1E2 Table Stakes**: 5 laps, full field, starting last | Overtaking, drafting tip the first time the player sits behind a car, boost prompt on the first full meter ("Flick up. Not into a corner"). Typical: P3 with 3 boosts | | |
| 5:35-6:05 | Results | P3 purse 70, stars 1 and 3 (120). **Daily missions** appear: finish 3 events, fire boost 10 times, spend 100 s on the edge | +190 (650) | 4 |
| 6:05-8:15 | **L1E3 Lamp Light Laps**: Time Attack on T2 | First new track (hairpin: real braking). Own ghost appears from the second timed lap. Typical: Bronze | | |
| 8:15-8:45 | Results | Purse 80, star 1 (60), Bronze medal for T2 class C (30). Unlock cards: **Time Attack**, **Daily Challenge**, **streak** | +170 (820) | 5 |
| 8:45-10:35 | **L1E4 Solder Sprint**: race on T2, AI one level up | First event where the AI has upgrades; the event card shows "Rec. PR 208, yours 204". Typical: P3 | | |
| 10:35-11:05 | Results, then garage | Purse 80, star 1 (60), achievement Podium Regular I (100). Buys Magnet 1, Brakes 1, Capacitor 1, Chassis 1, Motor 2 (320); PR 204 to 210 | +240 (1,060), spent 450 | 6 |
| 11:05-12:20 | **L1E5 Edge of the Desk**: Edge Run, 60 s | The edge as the whole objective: big edge meter, score chain. Typical: Bronze with the edge-rider bonus | | |
| 12:20-12:50 | Results | Purse 50, star 1 (60), achievements Edge Dweller I and Full Send I (200), missions "fire boost 10 times" (120) and "finish 3 events" (80) complete, **streak day 1** (50) | +560 (1,620) | 7 |
| 12:50-15:00 | Free choice between three lit tiles: next career event (Elimination), **Daily Challenge** in a loaner car, dealership | Typical: the Daily Challenge, Bronze (100). The loaner is usually a faster class: a taste of what is ahead | +100 (1,720) | 7 |

State at minute 15: about 1,720 coins earned, 450 spent, **1,270 in hand**; 7 stars; 7 upgrade levels bought; 4 achievement tiers; 2 of 3 missions done; streak started.

Three hooks, all visible on the main menu when the player leaves:

1. **Thimble, 1,500 coins. "230 to go."** One or two events.
2. **Rival Pip Tamsin: "5 more stars."** Three more events, or go back for the stars missed.
3. **Hard mission: "62 / 100 s on the edge."** One Edge Run or two races.

Tutorial rules: prompts are contextual and shown once each (`tutorial.tipsSeen`): boost, lane change, draft, edge, first deslot ("Too fast for too long. Sparks are fine. The red bar is not."), elimination, tuning. The shakedown can be skipped only on a save that has completed it before (after a reset or import). No prompt ever pauses a race after the shakedown.

---

## 13. What brings a player back

### Day 2

- **Unfinished business from day 1**: the Thimble is one event away, the first rival a few stars away.
- **Three new missions** and a **new Daily Challenge** (different track, mode and loaner car). Streak day 2.
- Beating Pip (usually within the first 15 minutes of day 2) opens three things at once: **League 2** in a completely different venue (the first big visual change), **gear ratio tuning**, and the **Ranked ladder**.
- First real garage decision: buy the Thimble or the Ratchet, or keep pouring coins into the Nib.

By the end of day 2 (about an hour of total play): League 2 under way, first ranked races, 2-4 Time Attack medals.

### Day 7

At 30 minutes a day the median player has about 3.5 hours and is finishing League 4.

- **Streak day 7**: the largest daily payout (`400 x EM`, 880 coins at this point), the **first streak-track cosmetic** (Ember Orange sparks) and a second shield.
- **A second car class**: the Skitter was won from Roxy; Class B upgrades are a new, bigger shopping list. The next rival, Sable, pays the first Class A car.
- **Magnet tuning** has just unlocked, so every track has a setup question again.
- **Star gates start to bite** (gate 72): the first reason to go back to Leagues 1-2 with better skills and collect stars 2 and 3. Old events feel different after a week of practice.
- **Ranked**: first promotions (each pays 400-800 coins and raises the purse multiplier).
- **Tier II achievements** start to land (15 wins, 300 overtakes, 30 clean events) and the Nib reaches mastery 3-4 with its Works livery.

### Day 30

The career was beaten around day 15. What is left is the long game, all of it optional and all of it visible as progress bars:

- **The class S garage**: Arclight and Nullpoint together are 267,840 coins of upgrades, 47% of the whole economy. This is the main coin goal for weeks 3-6.
- **The last stars**: the median player is still missing a few of the 162, and each league's mastery paint and the Volt Chrome paint sit behind them.
- **Volt medals**: 44 of them, calibrated to a maxed car driven better than the reference bot. The hardest pure-driving content in the game.
- **Seasons**: a month boundary has passed, so the first season reward and month paint have been paid and a new season has begun. Peak ranked tiers pay the best purses in the game (`TM` up to 4.0).
- **Streak**: four cycles completed, four streak cosmetics, and achievement Regular III (30 days) with its title.
- **Dailies at full value**: up to 3,530 coins a day at `EM` 3.5, so a ten-minute visit is still worth making.
- **Completion percentage** around 60%, with the profile showing exactly what the other 40% is.
- **Ghost links**: asynchronous duels with friends cost nothing to make and never run out.
- **Overdrive (stretch)**: 54 harder versions of the career events.

| After | Typical state (median player, 30 min a day) |
|---|---|
| 15 minutes | 7 stars, Nib at level 1-2, first missions done |
| 1 hour (day 2) | League 2, about 30 stars, gear tuning, Ranked open, 2 C cars |
| 3.5 hours (day 7) | League 4-5, about 75 stars, Skitter mid-upgrade, magnet tuning |
| 7.4 hours (day 15) | Champion beaten, about 124 stars, 4 prize cars, 126,807 coins earned |
| 13.3 hours | All 162 stars |
| 26-31 hours (week 5-8) | Every car owned and maxed |
| Beyond | Volt medals, tier IV achievements (30-45 hours), 100-day streak, ranked top tier |

---

## 14. Stretch items (cut list)

All are isolated; cutting any of them changes no number elsewhere.

| Item | Section | Cost to build |
|---|---|---|
| Overdrive: fourth star on every career event | 2.8 | One flag in the event runner, one extra bit per event |
| Sixth venue for T11 | 1.2 | Art only |
| Visible upgrade parts on car models | 4.4 | Procedural model variants |
| Boost trail cosmetics (8) | 7.1 | One more cosmetic slot |
| Weekly Gauntlet | 8.6 | One mode wrapper, one save record |
| Titles "Overdriven" and "Gauntlet Runner" | 7.2, 8.6 | Follow their features |

Not stretch (required for v1): all 54 events, 10 cars, 6x6 upgrades, both tuning sliders, missions, Daily Challenge, streak with shields, seasons, all 45 achievements, car mastery, the save system with two slots, export and import.

---

## 15. Dependencies, tuning knobs and tests

### 15.1 What this design needs from other domains

| From | Need |
|---|---|
| Gameplay | The baseline constants that `EffectiveStats` multiplies, with stock Nib = 1.00 everywhere; acceleration proportional to `motor / mass`; contact using `contactMass` |
| Gameplay | 11 track layouts matching the slot concepts of 1.2 (8 at minimum), reverse or mirror variants for six of them, and the slot-to-track mapping |
| Gameplay | The six modes with the rules assumed here: Elimination removes the last car each lap; Time Attack is an out-lap plus N timed laps; Edge Run produces a score; Overtake Rush produces a pass count against standard traffic; Duel is 1v1 |
| Gameplay | A seeded track generator for the Daily Challenge, or confirmation that the fallback (seeded pick among shipped layouts) is used |
| Gameplay / sim | Every `RaceResult` field of 1.5, with exactly those definitions |
| Sim | Headless fast-forward of a full event in Node and in the browser (for `ref` blocks and Daily thresholds), and results identical across browsers for the same seed and inputs |
| AI | A skill scalar 0.50-1.00 meeting the pace contract of 1.4; a REF bot (skill 1.00, no mistakes, no assist) that can also play Edge Run and Overtake Rush sensibly; the six rival personalities of 2.5; AI cars built from roster cars at a uniform upgrade level |
| Ranked | Tier index 0..5 and peak tier; AI cars mirroring the player's class and mean upgrade level; a season reset rule |
| Ghost links | A stable hash per link, a flag for "created on this device", and the result of a ghost race as a normal `RaceResult` with `context: "ghost:<hash>"` |
| UI | Screens for: career map with gates, event card (Rec. PR, stars, purse), results breakdown, garage (upgrades, tuning, paint booth, mastery), dealership, missions and streak panel, Daily Challenge card, achievements list, profile with completion percentage, export and import |
| Rendering | Parameters for every cosmetic id in section 7; ten car silhouettes per 3.2; the player's rail glow and spark applied in the race scene |
| Audio | Stingers for: star earned, rival beaten, car won, purchase, mission complete, achievement tier, streak day, medal |

### 15.2 Tuning knobs

Every constant lives in one data module. The ones most likely to move after playtests:

| Knob | Default | Turn it if |
|---|---|---|
| `PURSE_RATE` | 150 | Everything feels too slow or too fast everywhere |
| `M[1..6]` | 1.0, 1.3, 1.7, 2.2, 2.8, 3.5 | Late leagues feel poor or rich compared with early ones |
| `CLASS_MULT` | 1, 2.4, 5, 12 | A class's upgrades feel out of reach or trivial. The S value sets the length of the endgame almost alone |
| `LEVEL_BASE` | 50, 90, 160, 280, 470, 750 | The first levels should be cheaper, or the last ones a longer chase |
| Rival gates | 12, 30, 50, 72, 96, 122 | Players are forced to revisit too much or too little |
| `ai.skill` per event | section 2.4 | An event's pass rate on the first attempt is outside 45-80% |
| Time factors (`1.06 P` .. `1.03 P`) and edge factors (`0.70 RE` .. `0.80 RE`) | section 2.4 | A third star is earned by fewer than 10% or more than 60% of players who try for it |
| Medal factors | 1.08, 1.03, 1.00 (L3), 0.985 (L6) | Gold should need more or less than a mid-level car; Volt should stay rare |
| Upgrade effect per level | section 4.1 | Skill matters too little (lower them) or upgrades feel invisible (raise them). Keep one uniform level near 4% PR |
| Mission rewards and streak table | 80 / 120 / 180 / +120; 1,100 per cycle | Dailies exceed about half of a 30-minute session's income, or are ignored |

### 15.3 Automated checks (Node, `src/meta` only)

1. Every event references an existing slot, class and objective keys; every star expression parses; every event that needs `ref` or thresholds has them.
2. Each league's rival gate is at most the stars available before that rival, and the class of every event has a car the player is guaranteed to own by then.
3. Every purse literal equals `round10(150 x M x nominalS / 100)` for its stored `nominalS`.
4. Upgrade price literals equal the formula of 4.3 (computed in integer arithmetic so that halves round up identically everywhere); the grand totals equal 493,540 (upgrades), 42,900 (cars), 32,400 (cosmetics).
5. Every cosmetic id granted anywhere exists in the catalog, and every catalog item has exactly one source.
6. Mission drawing always returns three missions of three different categories for a fresh save, a mid-career save and a completed save, for 1,000 consecutive days.
7. `commitResult` is idempotent for a repeated `resultId`, commits nothing for `finished: false`, and never decreases coins, stars, medals or any stat except `cleanStreak`.
8. The pacing simulation of 6.4 reproduces: career within 10% of 7.4 hours and 126,807 coins for the median profile, and income / parity of at least 1.0 at every league for all three profiles.
9. Save round trip (`load(write(save))` is identical), slot fallback when one slot is corrupted, deep-merge of a save with missing keys, and one fixture per migration.
10. Streak logic over scripted calendars: consecutive days, one missed day with and without a shield, three missed days, clock moved back, month and year boundaries.
