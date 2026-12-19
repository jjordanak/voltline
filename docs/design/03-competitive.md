# Voltline — 03 Competition: AI drivers, rivals, ranked ladder, ghosts, versus, daily challenge

Domain design, v1. Deepens `00-concept.md`; does not replace it. Read with `01-gameplay.md` (physics, tracks, modes, sim interface) and `02-progression.md` (career, cars, rewards, save).

Precedence: 01 wins on physics, track content, mode rules and what the sim exposes. 02 wins on rewards, prices, unlock order, objectives and the save document. This document wins on how AI drivers behave, rating maths, the ghost link format, versus options and race presentation logic. Where this document needs something the other two do not yet give, it is listed in section 9.

The AI controller, the pace calibration, the ghost codec and the rating schedule were checked in a throwaway Node model of 01's rules (not in the repo). That model reproduces 01's reference laps on Lamp Loop (18.70 / 18.82 / 18.94 s by lane against 01's 18.71 / 18.79 / 18.92). Numbers marked "(model)" come from it; section 13 lists them as acceptance tests.

---

## 0. Scope and decisions

### 0.1 What this document owns

| Owns (decided here) | Consumes (decided elsewhere) |
|---|---|
| AI drivers: control, lanes, racecraft, boost, mistakes, roster, fairness policy | Physics, `CarInput`, snapshot, events, track tables, generator (01) |
| The REF bot of 02 §1.3 and the traffic driver of 01 §13.8 | Event tables, `ai.level`, `ai.skill`, medal factors, purses (02) |
| Rivals: behaviour and lines | Rival names, cars, tuning, duel skill, rewards (02 §2.5) |
| Ranked: rating maths, tiers, fields, tracks, seasons reset rule | Ranked coins, season rewards, month roll (02 §6.2.6, §8.5) |
| Time Attack ghosts (personal best, medal pace ghosts) | Medal factors and medal coins (02 §1.3, §6.2.4), TA mode rules (01 §13.4) |
| Ghost challenge links: binary format, validation, receive and reply flows | Link rewards and limits (02 §6.2.5) |
| Daily Challenge: conditions, points, attempt honesty, share text | Day key, `dailySpec` draws 1–3, tier rewards, streak (02 §8) |
| Versus: setup, handicaps, series, fillers, HUD | Split layout and touch ownership (01 §8.4), sim rules (01 §13.9) |
| Race presentation logic: grid intro, gaps, position changes, final lap, photo finish, results, rating animation | Look of HUD and screens (UI), cameras and effects (render), sounds (audio) |

### 0.2 Decisions at a glance

| Topic | Decision |
|---|---|
| AI control | Per-lane speed profiles from 01's `limitSpeed` at a target ratio `ρ*`, plus a **pulse-feasibility** throttle rule: press only if a forward simulation of "one more pulse, then brake" stays under the profile. No steering, no analog throttle, no physics access |
| Skill | One scalar 0.45–1.10. Skill sets `ρ*` through a **pace solve** that hits 02's contract (`lap = PL / (0.86 + 0.14·skill)`) to ±0.4 % on any track and car; it also sets noise, reaction and mistake rate |
| REF bot | Skill 1.00, `ρ* = 1.02` (peak), no noise, no mistakes. Laps within 1 % of 01's reference driver (model: +0.7 % on Lamp Loop) |
| Racecraft | Lane choice by expected seconds over the next sector (racing line + traffic + draft + defence). **One defensive move per zone**, block budget per lap, no move onto an overlapping car, no brake checks, no dice-roll punts |
| Roster | **24 named drivers** (6 rivals from 02 + 18 regulars), each with 8 personality numbers, a boost style and a mistake profile |
| Catch-up | "Pack assist": AI effective skill −0.08 … +0.04 by gap, career leagues 1–4 only, strength 100/75/50/25 %. Off in ranked, daily, duels, ghosts, versus |
| Ranked | Elo against the 24 rated drivers. Start 1000, K = 80 / 40 / 24, six tiers at 1100 / 1250 / 1400 / 1550 / 1700, three divisions each, 30-point demotion buffer, monthly soft reset of 25 % toward 1100 |
| Ranked honesty | Next race (track, opponents) fixed by seed before entry; no restart; quit or close = last place; AI cars mirror the player's class and mean upgrade level; assists off |
| Time Attack | Medal times as in 02 from REF laps at L0 / L0 / L3 / L6. Each medal has a named **pace ghost** generated on the device. Up to 2 ghosts on track |
| Ghost trace | Distance driven sampled at 10 Hz, 1 cm quanta, second-difference coding, **1 byte per sample**; lane, boost and deslot events; slide and sparks recomputed on playback |
| Ghost link | `#g=` + base64url. 60 s lap = about 690 bytes = **about 920 characters**. Carries track key, car + levels + tuning, name, lap ms, date, rally round, checksum. Validated for structure and physical plausibility |
| Daily | 02's draws + venue and grip condition; points 0–1100 per day for comparison; first-try result recorded honestly; three-line share text |
| Versus | Even cars by default (class pick, level 3), power handicap in 5 % steps (about 1.2 % lap time each), start delay, best-of 1/3/5/7, 0/2/4 AI fillers |
| Presentation | Live gaps from 10 m micro-gates, official margins from 01's checkpoints, photo finish under 0.150 s, results cascade, rating roll with pairwise chips |

### 0.3 Where the code lives

| Path | Content | Rules |
|---|---|---|
| `src/core/ai/` | `trackbrain.js` (sectors, lane values), `profile.js`, `driver.js`, `pace.js`, `roster.js`, `field.js`, `traffic.js` | No DOM, no Three.js. Obeys 01 §1.2: no `Math.random`, no `sin/cos/pow/exp/log`; only `+ − × ÷` and `Math.sqrt` |
| `src/core/ghost/` | `codec.js` (encode, decode, validate), `recorder.js`, `player.js` | Same rules; pure functions over bytes and snapshots |
| `src/meta/ranked.js` | Rating, tiers, field and track selection, season reset | No DOM; `Math.pow` allowed here |
| `src/meta/dailyx.js` | Daily conditions, points, share text | No DOM |
| `src/meta/versus.js` | Versus setup → `RaceConfig`, series state | No DOM |
| `src/ui/race/` | HUD logic of section 8, results and rating screens | DOM |

### 0.4 Notation

- `ρ`, `κ`, `s`, `p`, `d`, lane index 0 = leftmost, `DT = 1/120 s`, `CAR_LEN`, `LC_LEN` and all physics constants are 01's.
- "Tick" = one sim step. Times in this document are given in seconds and, where the code needs it, in ticks.
- Skill is written `skill`; rating is `R`.
- `fnv32(x)` = 32-bit FNV-1a of the UTF-8 bytes of string `x` (the hash 02 already uses).
- `n4()` = approximately normal random number with standard deviation 1, built without transcendental functions: `(u1 + u2 + u3 + u4 − 2) × 1.7320508` with four uniform draws (range ±3.46).

---

## 1. AI drivers

### 1.1 Principles

1. **Same car, same inputs.** An AI driver is a function from observations to `CarInput { throttle, lane, boost }` (01 §2.4). It has no other effect on the sim. A slow AI is slow because it drives slowly.
2. **Sees what a player sees.** Own car: full snapshot. Other cars: only `p, s, lane, d, v, mode, ghost, lc.state, lc.to, boosting` (01 §15.3), and those arrive late by the driver's perception delay. Rule added here: `lc.state == ARMED` on another car is treated as `IDLE` unless the armed-lane indicator of 1.10.5 ships and the driver has the `reads` trait.
3. **Human-shaped errors.** Per-corner misjudgement, late braking, timid lifts, slow exits, wasted boost. Errors come from a seeded generator, so a headless run is reproducible.
4. **Identical treatment.** No rule in this section looks at whether another car is human or AI, with one exception: pack assist (1.14) measures the gap to the human.
5. **Deterministic.** Each driver owns `mulberry32(config.seed XOR fnv32(driverId))`. Decisions depend only on tick-indexed state.

### 1.2 Structure and cadence

The host (mode controller) owns one driver object per non-human car and calls it every tick:

```
driver = createDriver({ kind, driverId, skill, persona, stats, track, raceConfig, carIndex, assist })
input  = driver.update(snapshot)          // returns the CarInput for this tick
```

`kind`: `ai` (roster driver), `ref` (1.6.3), `traffic` (1.13.4). `RaceConfig.cars[i]` gains an optional block that the host passes through: `"ai": { "skill": 0.62, "assist": 0.75 }`.

- **Decision tick**: every `AI_DECISION_TICKS = 4` ticks (30 Hz), car `i` decides when `(tick + i) mod 4 == 0`. Between decision ticks the throttle level is held; `lane` and `boost` edges are emitted only on decision ticks, at most one lane edge per decision tick.
- **Own latency**: a throttle decision takes effect `AI_OWN_LAT = 5` ticks (42 ms) after it is made (a small queue).
- **Minimum pulse**: once pressed, the throttle stays pressed at least `AI_PULSE_MIN = 10` ticks (83 ms); once released it stays released at least `AI_LIFT_MIN = 6` ticks (50 ms). A release for safety (1.5) is never delayed by the pulse minimum. This keeps AI tapping inside what 01 §2.5 calls a playable rate (model: 35–55 throttle changes per 20 s lap).
- **Perception buffer**: a ring of the last 48 decision-tick views of the other cars (1.6 s). The driver reads the entry `τ_p` seconds old (1.7).
- **Cost**: per decision one forward simulation of at most 36 steps (1.5), so about 6,500 small steps per second for 6 cars.

### 1.3 Track analysis (once per compiled track)

`trackbrain(track)` adds nothing to `Track`; it builds a side table.

**Corners.** Use `track.corners` (01 §9.7). For each add `sApex` = station of the largest `|kPhys|` inside `[s0, s1]` and `inside` = lane index 0 if `dir > 0` (left turn), `lanes − 1` otherwise. `nextCorner(s)` = the first corner whose `s1` is ahead of `s`.

**Sectors.** One sector per lane-change zone. With zones `z_0 … z_{Z−1}` in station order, decision station `D_k = z_k.s1 − LC_LEN` (the end of the zone's start window, 01 §5.3). Sector `k` is the stretch from `D_k` to `D_{k+1}`. A lane chosen in zone `k` is the lane driven through sector `k`.

**Lane cost per sector**, computed per driver after its profiles exist (1.4):

```
Tsec[k][l]   = sum over stations i in sector k of  dl[l][i] / vFly[l][i]              // seconds
stripCu[k][l]= STRIP_RATE * (metres of charge strip in lane l inside sector k) * chargeMul
C[k][l]      = Tsec[k][l] - CU_VALUE * stripCu[k][l]                                   // CU_VALUE = 0.012 s per cu (one cell = 0.30 s)
```

Slick patches are already inside `Tsec` (they lower `vLim`).

**Lane value (the racing line).** A lane can change by at most 2 per zone (01 `LC_MAX_PER_ZONE`). Backward value iteration over two laps of sectors:

```
V[l] = 0 for all l
for j = 1 .. 2Z:            k = (Z - j) mod Z, going backwards from the last sector
    V'[l] = C[k][l] + min over l' with |l' - l| <= 2 of V[l']
    if j > Z:  laneLoss[k][l] = V'[l] - min_l V'[l]          // seconds lost over the coming lap by being in lane l during sector k
               line[k]        = argmin_l V'[l]               // ties: lower index
    V = V'
```

`line[k]` is the driver's racing line. `laneLoss` is what leaving it costs. On Lamp Loop the model gives the inside lane as `line` everywhere except the back straight, where the strip lane wins when the meter is not full.

### 1.4 Speed profiles (per driver, per lane)

Three arrays of length `track.N` per lane `l`, built from the driver's resolved `CarStats`, its target ratio `ρ*` (1.6) and its brake confidence `β` (personality, 1.17):

```
dl[l][i]     = 1 - offsets[l] * kGeom[i]                                 // lane metres per station sample
vLim[l][i]   = min( 1.3 * vTop, limitSpeed(track, stats, i, l, ρ*) )     // 01 §3.1 helper: bank, crest, slick, trackGrip included

vBrake[l]    = vLim[l];  three backward passes round the loop:
               aB = β * brake + c0 + AERO * vBrake[i+1]^2 + G * grade[i]         (floor 2.0)
               vBrake[i] = min( vLim[i], sqrt( vBrake[i+1]^2 + 2 * aB * dl[i] * ds ) )

vFly[l]      = min(vBrake[l], vTop);  two forward passes round the loop:
               aD = accel * (1 - vFly[i] / vFree) - c0 - AERO * vFly[i]^2 - G * grade[i]
               vFly[i+1] = min( vFly[i+1], sqrt( max(1, vFly[i]^2 + 2 * aD * dl[i] * ds) ) )
```

- `vLim` is the corner limit, `vBrake` the highest speed from which the coming corners can still be made, `vFly` the expected flying-lap speed (used only for time estimates in 1.3 and 1.10).
- Transient changes (noise, mistakes, pack assist, governor) do **not** rebuild profiles. They multiply lookups by a **speed factor** `f` (1.7): `f · vLim`, `f · vBrake`. `f` stays within 0.80 … 1.20.
- During a lane change use the smaller of the two lanes' values at that station.
- Memory: 3 arrays × lanes × N floats per driver (4 lanes, 1,750 m: 21,000 floats).

### 1.5 Throttle rule: pulse feasibility

Binary throttle with ramps (01 §2.5) means the question on every decision tick is "can I afford one more pulse?".

```
canPulse(f):
    x = copy of own { v, s, motor, brakeLvl, tRel, boostT, launch }             // current state
    pulse = max(AI_OWN_LAT + AI_DECISION_TICKS, AI_PULSE_MIN) ticks              // = 10 ticks
    step x with 01's longitudinal model (2.5, 2.6) at h = 2*DT, using the present draft value, scrub = 0, grade from the table:
        throttle = true for the first `pulse` ticks, then false
        after every step:
            if x.v > f * vLim[lane][x.s]:                      return false     // would exceed the corner limit
            if lead car exists and predictedGap(x) < gDes:     return false     // would run into the car ahead (1.9)
            if throttle is false and x.brakeLvl >= 1:          return x.v <= f * vBrake[lane][x.s - v*eb]   // back under the braking curve once the brake is fully built
        stop after 0.6 s:                                      return true

each decision tick:
    want = canPulse(f)
    if governor demands a lift (1.12):  want = false
    apply AI_PULSE_MIN / AI_LIFT_MIN, then queue `want` for AI_OWN_LAT ticks
```

- The forward model must be 01's own longitudinal step (requested as a pure export, section 9). `β` multiplies `brake` inside it, so a cautious driver believes its brakes are weaker and lifts earlier.
- Result (model): peak `ρ` stays within 0.03 of `ρ*` with no overshoot at corner entry, where a plain "compare speed with the profile" rule overshot to `ρ` 1.2–1.4. Speed ripple in a corner is under 1 m/s (01 §2.5: a 100 ms tap is about 0.8 m/s).
- `eb` is the brake-point timing error of 1.7 (seconds; positive = late).

### 1.6 Skill

#### 1.6.1 What skill sets

`u = clamp((skill − 0.50) / 0.50, 0, 1.2)`.

| Parameter | Formula | 0.50 | 0.75 | 1.00 | 1.10 |
|---|---|---|---|---|---|
| Initial target ratio `ρ*₀` | `1.02 × (0.86 + 0.14·skill)³` | 0.820 | 0.917 | 1.020 | 1.063 |
| Corner judgement noise `σ_c` (speed factor, per corner) | `max(0.006, 0.030 − 0.022·u)` | 3.0 % | 1.9 % | 0.8 % | 0.6 % |
| Brake-point timing noise `σ_b` | `max(0.010, 0.060 − 0.045·u)` s | 0.060 | 0.038 | 0.015 | 0.010 |
| Perception delay `τ_p` (other cars) | `max(0.12, 0.34 − 0.20·u)` s | 0.34 | 0.24 | 0.14 | 0.12 |
| Start reaction mean | `0.30 − 0.16·u` s | 0.30 | 0.22 | 0.14 | 0.11 |
| Lane indecision `laneEps` | `max(0.03, 0.25 − 0.20·u)` s | 0.25 | 0.15 | 0.05 | 0.03 |
| Mistake chance per corner `M` | table below, linear between rows | 5.0 % | 2.4 % | 1.0 % | 0.7 % |

`M` table: skill 0.45 → 6.0 %, 0.50 → 5.0 %, 0.60 → 3.8 %, 0.70 → 2.8 %, 0.80 → 2.0 %, 0.90 → 1.4 %, 1.00 → 1.0 %, 1.10 → 0.7 %.

Skills above 1.00 exist only in Ranked (drivers rated above 1640) and in the Volt pace ghost. They hold `ρ*` above 1 and spend stability on purpose; the governor of 1.12 keeps them on the track.

#### 1.6.2 Pace solve (meets 02 §1.4)

02's contract: a clean lap at skill `s` takes `PL / (0.86 + 0.14·s)`. The solve finds the `ρ*` that does exactly that for this driver, car and track:

```
paceSolve(track, stats, persona, skill):
    Tref = flyingLap(track, stats, REF settings)                 // cached per (track key, stats hash)
    Ttar = Tref / (0.86 + 0.14 * skill)
    lo = 0.55; hi = 1.10
    x  = clamp(1.02 * (0.86 + 0.14*skill)^3, lo, hi)             // cube by multiplication
    best = none
    repeat at most 5 times:
        T = flyingLap(track, stats, persona with ρ* = x)
        e = T / Ttar - 1;  remember x if |e| is the smallest so far
        if |e| <= 0.004: stop
        if e > 0: lo = x  else: hi = x
        x' = x * (T / Ttar)^3                                    // lap time varies as ρ*^(-1/3)
        if x' is not strictly inside (lo, hi): x' = (lo + hi) / 2
        if hi - lo < 0.004: stop
        x = x'
    return best x
```

`flyingLap` = headless sim, this car alone, noise, mistakes and boost off, lane changes on (it follows its own `line`), grid slot 0, 2 laps, return lap 2.

Measured (model; 5 layouts × 3 car levels × 8 skills = 120 solves): **1.8 sim evaluations on average, worst error 0.66 %** (one solve stopped at the upper bound), all others within 0.4 %. Solved `ρ*` by skill: 0.78–0.86 at 0.50, 0.87–0.92 at 0.70, 0.96–1.00 at 0.90, 1.02 at 1.00, 1.06–1.10 at 1.10.

Cost: a flying-lap pair is about 3 ms on a desktop in the model; assume 20–60 ms with the full sim on a phone. Five drivers need about 9 pairs plus one REF pair. Run the solves **time-sliced during the grid intro** (8.1): at most 6 ms of headless stepping per frame, drivers in grid order. Memoise by `(track key, stats hash, driverId, skill rounded to 0.005)` for the session. (Because `src/core` has no DOM, a module Worker is a drop-in alternative.)

Scope of the contract: it is met for **boost-free clean laps**. In a race, low-skill drivers also earn less boost (no edge charge below `ρ` 0.85) and make more mistakes, which makes them up to 1 % slower still. That is the intended direction and 02's `ai.skill` values absorb it.

If the target cannot be reached at `ρ* = 0.55` (a layout with no limiting corner), cap straight-line speed instead: solve `vCapFrac` in 0.80 … 1.00 the same way and clamp profiles at `vCapFrac · vTop`. Not expected on any shipped layout.

#### 1.6.3 The REF bot (02 §1.3) and its relation to 01 §15.7

`kind: "ref"` is a roster-less driver with fixed settings:

| Setting | Value |
|---|---|
| Skill | 1.00, `ρ* = 1.02` exactly (no solve), `β = 1.00` |
| Noise, mistakes, pack assist | off (`σ_c = σ_b = 0`, `M = 0`) |
| Launch | throttle on at GO + 0.10 s (always a perfect launch) |
| Lanes | follows `line[k]`, `laneEps = 0` |
| Boost | The `early` style of 1.11 (fires on a corner exit when a cell is available and 0.8 of a burst fits), using triggers 4 and 5 only |
| Traffic | personality `aggr 0.8, defend 0, composure 1`; used only in Overtake Rush |

`ρ* = 1.02` is the **peak** of the ripple; the mean while cornering is about 0.95 and stability stays above 0.98. Measured on Lamp Loop, Nib L0, lane 0: **18.84 s against 01's reference 18.71 s (+0.7 %)**; middle lane 18.86 against 18.79 (+0.4 %). That satisfies 01 §15.7 ("within 1 %"). Edge income (model, Nib): 18–23 cu per lap on technical 19–33 s layouts, which matches 01 §7.2's 17–24 (about 40 on a fast banked oval).

Mode variants used for 02's `ref` blocks and Daily thresholds:

- **Edge Run** (`ref` in an EDGE event): `ρ* = 1.06`, governor floor 0.55 (1.12), same lanes and boost. Holding the peak at 1.06 keeps `e_s` of 01 §13.7 at or near 1 through each corner and the chain hot.
- **Overtake Rush**: the standard REF with the lane logic of 1.10 against the traffic cars.

### 1.7 Noise, reaction, pressure

**Speed factor.** On every lookup the driver uses

```
f = cornerFactor[c] × mistakeFactor × rattleFactor × governorFactor × assistFactor          clamped to 0.80 … 1.20
```

with `c = nextCorner(s)` (so the approach to a corner and the corner itself share one factor).

**Corner judgement.** Each time the car crosses the start line, draw for every corner of the coming lap:

```
cornerFactor[c] = clamp(1 + σ_c × conK × pressK × n4(), 0.90, 1.05)
eb[c]           = clamp(σ_b × conK × pressK × n4(), -0.15, 0.15)              // seconds
conK   = 1.5 - consist                    // personality, 0.5 … 1.5
pressK = 1 + 0.8 × (0.5 - composure)      // only while under pressure, else 1; 0.6 … 1.4
```

**Under pressure** = a tangible car has been within 1.0 s behind for more than 3 s, or it is the final lap and any car is within 1.0 s ahead or behind. Drivers with composure above 0.5 get *better* under pressure, the others worse.

**Perception delay.** Other cars are seen `τ_p` late (1.6.1). Own state is current.

**Normal draws** use `n4()`; all draws come from the driver's own generator in a fixed order (lap start: corners in index order; then events as they occur).

### 1.8 Mistakes

At the lap-start draw, each corner independently becomes a **mistake corner** with probability

```
M_eff = min(0.15, M(skill) × (1.6 - 1.2 × consist) × pressK × rattleK × personaK)
```

The type is drawn from the driver's mistake profile (weights in 1.17):

| Type | What the driver does | Typical cost |
|---|---|---|
| `overcook` | Enters with `mistakeFactor = sqrt(ρm / ρ*)`, `ρm` uniform in 1.05 … 1.30. Notices `τ_p` after `ρ` passes 1.0, then lifts until `ρ < 0.92` | Slide; 0.2–0.8 s; deslot when `ρm` is high and reaction slow |
| `lateBrake` | `eb[c]` = +0.12 … +0.30 s for this corner | Hot entry, scrub, sometimes a deslot at a hairpin |
| `earlyLift` | `cornerFactor[c]` = 0.88 … 0.94 | 0.2–0.5 s |
| `slowExit` | After `sApex`, throttle stays released 0.25 … 0.60 s longer than needed | 0.2–0.4 s and a weak following straight |
| `missedLane` | Skips the lane decision at the next zone (keeps its lane) | Position |
| `boostMisfire` | If a cell is available: fires on this corner's approach without the window test of 1.11; then behaves as `overcook` with `ρm ≥ 1.10` | Signature error of the wild drivers |

Fairness guard: a speed-raising mistake (`overcook`, `lateBrake`, `boostMisfire`) is converted to `earlyLift` if, when its corner approach begins (the first decision tick with `vBrake` ahead below current speed), any tangible car is within 14 m ahead in the same lane. Nobody is punted by a dice roll.

Tuning targets (acceptance, 200 solo laps on Sawhorse Switchback, neutral personality): deslots per 10 laps 0.6–1.2 at skill 0.50, 0.3–0.6 at 0.75, 0.05–0.2 at 1.00; mean time lost to mistakes per lap 1.5 % / 0.8 % / 0.3 %. `M` is the knob.

### 1.9 Traffic: following and contact limits

**Lead car** = the nearest tangible car ahead within 60 m of lane distance that claims my lane (01 §5.5 definition), as perceived `τ_p` ago and advanced to now at its perceived speed.

```
gap   = lane distance between centres - CAR_LEN                    // bumper to bumper
gMin  = 1.0 + 2.0 × (1 - aggr)                                     // 1.0 … 3.0 m
gDes  = gMin + (0.25 + 0.35 × (1 - aggr)) × max(0, v - vLead)      // grows with closing speed
```

Inside `canPulse` the lead car is predicted at `min(vLead, f · vBrake_mine[lane][s_lead])` (it will slow for the corner at least as I would) and the test fails when the predicted gap falls below `gDes`. So an AI lifts for the car ahead the same way it lifts for a corner.

Contact rules, all drivers:

| Rule | Value |
|---|---|
| No-punt zone | Inside a braking zone (`vBrake` 30 m ahead is below current speed) `gDes ≥ 3.0 m` whatever the aggression |
| Push | Only drivers with the `pusher` trait, only when the next 60 m are straight: `gMin = 0`, closing speed kept at or below 1.2 m/s (01's push band, no stability loss) |
| Bump | Only Roxy Halide (section 2): closing at most 3 m/s, straights only, at least 8 s apart |
| Brake check | Never. Defence logic cannot release the throttle; only corners, the car ahead, the governor and mistakes can |
| Ghost state | While its own car is a ghost (01 §3.6) an AI still follows and yields as if tangible; it does not drive through cars on purpose |

### 1.10 Lanes: racing line, overtaking, defending

#### 1.10.1 When and how a lane is chosen

- Evaluated every third decision tick (10 Hz) while the car is between `z_k.s0 − 120 m` and `D_k`, and once right after each corner exit.
- The choice is for sector `k`. For each lane `l`:

```
J(l) = laneLoss[k][l]                       // racing line, 1.3
     + trafficLoss(l)                       // 1.10.2
     - draftGain(l)                         // 1.10.2
     - defendGain(l)                        // 1.10.4, only when permitted
     - diveGain(l)                          // 1.10.3
     + 0.03 × |l - current lane|            // seconds; hysteresis
     + laneEps × n4()                       // drawn once per zone and lane (1.6.1)
target = argmin J
arm toward target only if J(current) - J(target) > 0.04 s
```

- Arming uses lane edges exactly as a player does (01 §5.2): one edge per decision tick, a second edge for a double change, an opposite edge to cancel. A request the sim denies is not repeated in the same zone.
- **No chop**: a move is not armed (and is cancelled if already armed) while a tangible car behind in the target lane is closer than `CAR_LEN + 2 m + 0.25 s × its speed` and faster than me. The sim's clear test (01 §5.5) is the hard limit; this is the polite one.

#### 1.10.2 Traffic and tow

For the nearest tangible car `j` ahead in lane `l` within `max(40 m, 2.5 s × v)`:

```
paceRatio_j = 2-second average of v_j / vFly_mine[lane_j][s_j], clamped 0.5 … 1.15
if paceRatio_j >= 1:            trafficLoss = 0
else:
    catchDist   = gap / (1 - paceRatio_j)
    trafficLoss = 0                                                         if catchDist > sectorLen
                = (sectorLen - catchDist) / vAvg × (1 / paceRatio_j - 1)     otherwise        // seconds lost stuck behind it
draftGain(l)    = 0.10 s × draft                                             if gap <= DRAFT_LEN and paceRatio_j >= 0.97, else 0
```

`draft` is the personality number. Deslotted and ghosted cars are ignored. A car slower than 5 m/s counts as `paceRatio 0.5`.

Passing is what falls out of this: tow through the corner, `trafficLoss` of the own lane grows as the gap closes, the other lane wins at the next zone, boost trigger "attack" (1.11) completes it.

#### 1.10.3 Dive

`diveGain(l) = 0.20 s × dive` for the lane that is `inside` for the next corner, when that corner has severity ≥ 4 and a car is within 15 m ahead. Late brakers go for the short way round into hairpins. Once two cars are side by side through a corner neither changes lane until the next zone (the sim forbids it anyway).

#### 1.10.4 Defending, and its limits

A driver is **under attack** when a tangible car on the same lap is within 25 m behind and closing by more than 0.5 m/s, or within 10 m behind.

`defendGain(l) = 0.30 s × defend` for one lane: the lane the attacker is moving to if its `lc.state` is `CHANGING` (or `ARMED`, for `reads` drivers with indicators on), otherwise the `inside` lane of the next corner if the attacker is in my lane.

A defensive move is allowed only if **all** of these hold:

| # | Limit |
|---|---|
| 1 | At most **one** defensive move per zone, and no further lane change of any kind in that zone after it (no weaving). The sim allows two; AI never uses the second to defend |
| 2 | At most `blockBudget` defensive moves per lap: 1 if `defend < 0.7`, 2 if `defend ≥ 0.7`, 3 for Sable Reyes |
| 3 | The attacker's front bumper is at least `2 m + 0.30 s × closing speed` behind my rear bumper when I arm, and still when the change starts; otherwise cancel. Never onto a car that is alongside |
| 4 | Not in the last 28 m of the start window if the attacker is within 8 m (no late chop) |
| 5 | Not against a car that is lapping me. A lapped AI holds its lane, and if the lapping car is within 15 m behind in its lane at a zone it moves off the racing line when a lane with `laneLoss < 0.3 s` is free |
| 6 | Not in the first zone after the start on lap 1, not while a ghost |
| 7 | Reaction is late by `τ_p + 0.10 s` |
| 8 | No use of brakes or lifts to defend (1.9) |

What this leaves the attacker: the second lane (a double change beats a single mirror), a feint (start one way, queue the other; the defender has spent its move), a late change inside the zone, the draft, and the outside line.

#### 1.10.5 Armed-lane indicator (requested from render)

Every car, human or AI, blinks the light strip on the side of an armed lane request. Players can then read AI intent, and two drivers (`reads` trait: Sable Reyes, Cas Halloran) react to the player's indicator after `τ_p + 0.15 s`. If the indicator is cut, set `AI_SEES_ARMED = false`: those drivers react to `CHANGING` like everyone else. Nothing else changes.

### 1.11 Boost

**Window test.** `canPulse` with the boost multiplier on and `pulse = need × boostDur`: can I hold full throttle for that share of the burst and still make the next corner?

| Style | `need` | Fires on a corner exit when | Used by |
|---|---|---|---|
| `saver` | 1.0 | meter is full (75 cu) | cautious drivers |
| `standard` | 0.8 | meter ≥ 50 cu (keeps one cell in reserve for attack and defence) | most |
| `early` | 0.8 | meter ≥ 25 cu | chargers |
| `wild` | 0.5 | meter ≥ 25 cu, the moment a cell fills, exit or not | Roxy, Benny, Teo |

Triggers, checked on decision ticks in this order; the first that holds emits one `boost` edge (only when `boostT < 0.3 s`, so bursts are not stacked except on the final lap):

1. **Launch**: `early` and `wild` styles fire the starting cell within 0.5 s of their launch, if the launch was not `HELD`.
2. **Attack**: a car is 3–20 m ahead in my lane or an adjacent one, I am in or within 40 m of a zone, the window test passes, and a draw `< aggr` succeeds (one draw per zone).
3. **Defend**: `defend ≥ 0.4`, an attacker is within 8 m behind and closing by more than 1 m/s on a straight, or is `boosting` within 15 m; window test passes.
4. **Exit**: first decision tick after a corner's `s1` where the style's meter condition and the window test both hold.
5. **Final lap**: reserves are ignored on every exit, and after the last corner of the race every cell is fired without a window test.
6. **Elimination**: a driver that is last and within 1.5 s of the car ahead behaves as on the final lap.

Expected use: about one cell per lap at skill 1.00, about half a cell at 0.50 (which has no edge income).

### 1.12 Start, governor, deslot recovery

**Start.** Reaction `tStart = max(0.05, startMean + startShift + 0.06 × n4())` after GO, throttle released until then. `tStart ≤ 0.20 s` is a perfect launch by 01's rule: 84 % of starts at skill 1.00, 5 % at 0.50. With probability `0.10 × (1 − consist)` the driver holds the throttle through the lights instead (`HELD`, wheelspin). During the countdown, 0.5 s before GO, the driver may arm its first lane request.

**Stability governor** (all drivers):

```
sf = S / stabMax
governorFactor = 1                                  if sf >= 0.60
               = lerp(0.97, 1, (sf - floor) / (0.60 - floor))   if floor <= sf < 0.60        // floor = 0.35 (0.55 for the Edge Run REF, 0.60 for Freya)
               = 0.94                               if sf < floor
if sf < floor and ρ > 1.0:  force the throttle released until ρ < 0.92 or sf > 0.50          // noticed τ_p late
```

Drivers with `ρ* ≤ 1` never reach it except after a mistake or a hit.

**After a deslot.** Armed requests and the boost plan are dropped. At re-slot the throttle goes on after `0.10 + 0.25 × (1 − composure)` s. Then the driver is **rattled** for `2 + round(2 × (1 − composure))` corners: `rattleFactor = 0.96`, `rattleK = 1.3`. Drivers with the `hothead` trait are instead **angry** for 3 corners: `rattleFactor = 1.02`, `rattleK = 1.5`, `aggr + 0.2`.

### 1.13 Mode notes

1. **Race, Duel**: everything above.
2. **Elimination**: the last-place rule of 1.11; in addition a driver in second-to-last place with the last car within 1.0 s gets `defend + 0.3` (capped at 1).
3. **Edge Run, Time Attack**: no AI on track. REF variants (1.6.3) produce thresholds and pace ghosts (4.3).
4. **Overtake Rush traffic** (`kind: "traffic"`, rules from 01 §13.8): profiles built once at `ρ* = 0.80`; at lookup the speed factor is `f = sqrt(ρ_t / 0.80)` (the 0.80–1.20 clamp of 1.7 does not apply to traffic) and the result is clamped at `f_v · vTop`, so a level change needs no rebuild. The throttle rule of 1.5 with the following rule of 1.9 at `aggr = 0`; no boost, no noise, no mistakes, no defence; from level 3 on, when entering a zone, with probability 0.3 (race PRNG) one lane edge in a drawn direction.
5. **Versus fillers**: roster drivers at the chosen tier (7.5); they treat both humans as any other car.

### 1.14 Pack assist (the only catch-up, and it is driving)

Purpose: keep a new player inside the pack in early career races. It changes how well AI drivers drive, never the physics (01 §2.4).

For AI driver `i`, at each of its own line crossings (so at most once per lap):

```
gap = seconds from AI i to the human at that line (gaps module, 8.3); positive = AI ahead
Δ   = -0.08 × strength × clamp((gap - 2.0) / 4.0, 0, 1)         if gap > 0       // AI ahead: eases off, full effect at 6 s
    = +0.04 × strength × clamp((-gap - 3.0) / 5.0, 0, 1)        if gap < 0       // AI behind: pushes, full effect at 8 s
skillEff     = clamp(skill + Δ, 0.45, 1.00)
r            = (0.86 + 0.14 × skillEff) / (0.86 + 0.14 × skill)
assistFactor = r × sqrt(r)                                       // speed factor for a pace ratio r
```

On the final lap `Δ` keeps the value from the previous crossing. Maximum effect: an AI that is 6 s clear drives about 1.2 % slower (about 1 s per 90 s); an AI that is 8 s behind drives about 0.6 % faster.

| Context | `strength` |
|---|---|
| Career RACE and ELIM, league 1 / 2 / 3 / 4 | 1.0 / 0.75 / 0.5 / 0.25 |
| Career leagues 5 and 6, every DUEL, Overdrive (02 §2.8, stretch) | 0 |
| Ranked, Daily Challenge, ghost races, Versus, every `ref` and `traffic` driver | 0 |

Settings has "Pack assist: on / off" (default on). The event card shows a small `PACK` tag when it is active. It never changes rewards or objectives.

### 1.15 Fairness policy

| Item | Rule |
|---|---|
| AI physics | Identical to the player's for the same `CarStats`. No grip, power, drag, stability or boost bonus, anywhere, ever |
| AI information | 1.1 rule 2. Never the player's input, meter, stability, or armed request (unless the indicator is on screen) |
| AI inputs | `CarInput` only, at human-plausible rates (1.2) |
| Catch-up | Pack assist only (1.14), bounded, visible on the event card, switchable, forbidden in every competitive mode |
| Mistakes | On for every roster driver in every mode; off only for `ref` and `traffic` |
| Contact | No deliberate bumps except Roxy's bounded signature; no brake checks; no dice-roll punts (1.8, 1.9) |
| Blocking | Limits of 1.10.4 |
| Car spec | Career: AI at the event's `ai.level`; the player may out-upgrade them (that is the progression). Ranked: mirrored (3.4). Daily: same loaner level. Ghost links: matched car (5.7). Versus: even by default (7.2) |
| Grid | Career and Daily: player last (02). Ranked: reverse rating order (3.4). Duel and Versus: side by side (01 §9.6, §13.9) |
| Player aids | Brake markers and corner signs (01, UI) are presentation and are allowed everywhere. There is no auto-brake or steering help in v1. `stabDrainScale < 1` exists only in the shakedown (01 §14.1) and as the Versus "Grip assist" (stretch, 7.3) |
| Difficulty inside a race | Fixed at the start, apart from pack assist. No hidden adjustment after repeated failures (02 §2.2 rule 15 gives an upgrade hint instead) |

### 1.16 Difficulty tiers and car spec

Labels for a skill value (UI, Versus fillers, free play):

| Label | Skill | Clean-lap pace against REF |
|---|---|---|
| Rookie | 0.55 | 6.7 % slower |
| Club | 0.65 | 5.2 % slower |
| Pro | 0.78 | 3.2 % slower |
| Expert | 0.90 | 1.4 % slower |
| Master | 1.00 | REF |
| Elite (Ranked only) | 1.01–1.10 | up to 1.4 % faster |

A field led by skill `S` uses `S − 0.03 × (k − 1)` for the k-th best driver (02 §1.4).

| Context | AI car | AI upgrade level | AI tuning | Driver skill |
|---|---|---|---|---|
| Career | Driver's car of the event class (1.17) | Event `ai.level`, uniform | Neutral; rivals per 02 §2.5 | Event `ai.skill` ladder |
| Ranked | Driver's car of the player's class | Round-half-up of the mean of the player's six levels | Neutral | From the driver's rating (3.3) |
| Daily Challenge | Driver's car of the loaner's class | 3 | Neutral | Lead 0.82 (02 §8.3) |
| Versus fillers | Driver's car of the match class | Match level | Neutral | Chosen tier |
| Pace ghosts | Class reference car | 0 / 0 / 3 / 6 | Neutral | Solved for the medal time (4.3) |

### 1.17 Roster

24 drivers. `rating` is the base ranked rating (3.3). Personality: `aggr` (gap accepted, attack boost), `defend`, `consist` (noise and mistake scale), `composure` (pressure and recovery), `β` (brake confidence; low = brakes early and carries more corner speed, high = brakes late), `dive`, `draft`, boost style, `startShift` (s). Cars are listed as C / B / A / S. Hue is the car's signature paint hue in degrees (render picks the exact paint).

| id | Name | Rating | Pools | Profile | Cars C / B / A / S | aggr | defend | consist | compos. | β | dive | draft | Boost | start | Hue | Traits |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `dot` | Dot Marlowe | 780 | 1 | steady | Thimble / Skitter / Cathode / Arclight | 0.15 | 0.10 | 0.70 | 0.40 | 0.88 | 0.0 | 0.3 | saver | +0.04 | 45 | |
| `benny` | Benny Quill | 830 | 1 | wild | Ratchet / Anvil / Glint / Nullpoint | 0.80 | 0.20 | 0.20 | 0.30 | 0.98 | 0.6 | 0.5 | wild | −0.02 | 5 | hothead |
| `ines` | Ines Calloway | 880 | 1 | drafter | Nib / Filament / Glint / Arclight | 0.45 | 0.30 | 0.55 | 0.55 | 0.93 | 0.2 | 0.9 | standard | 0 | 190 | |
| `tomas` | Tomas Brink | 930 | 1, 2 | blocker | Ratchet / Anvil / Cathode / Nullpoint | 0.40 | 0.80 | 0.60 | 0.60 | 0.92 | 0.1 | 0.3 | standard | 0 | 25 | |
| `wren` | Wren Abara | 980 | 1, 2 | charger | Nib / Skitter / Glint / Arclight | 0.70 | 0.35 | 0.50 | 0.50 | 1.00 | 0.8 | 0.4 | early | −0.03 | 150 | |
| `hollis` | Hollis Pike | 1030 | 1, 2 | steady | Thimble / Filament / Cathode / Arclight | 0.30 | 0.40 | 0.85 | 0.75 | 0.90 | 0.1 | 0.5 | saver | +0.01 | 215 | |
| `pip` | **Pip Tamsin** | 1080 | 1, 6 | steady | Thimble / Skitter / Cathode / Arclight | 0.20 | 0.10 | 0.90 | 0.65 | 0.88 | 0.0 | 0.4 | saver | −0.02 | 40 | rival 1 |
| `mika` | Mika Sorrel | 1120 | 2, 3 | allround | Nib / Filament / Glint / Nullpoint | 0.50 | 0.50 | 0.65 | 0.60 | 0.95 | 0.4 | 0.6 | standard | 0 | 280 | |
| `dario` | Dario Fenn | 1165 | 2, 3 | wild | Ratchet / Anvil / Glint / Nullpoint | 0.85 | 0.40 | 0.35 | 0.35 | 0.99 | 0.7 | 0.5 | early | −0.04 | 340 | hothead |
| `roxy` | **Roxy Halide** | 1210 | 2, 6 | wild | Ratchet / Anvil / Glint / Nullpoint | 0.90 | 0.30 | 0.30 | 0.20 | 0.97 | 0.5 | 0.6 | wild | −0.03 | 315 | rival 2, pusher, hothead |
| `lux` | Lux Okonjo | 1250 | 2, 3 | drafter | Thimble / Skitter / Cathode / Arclight | 0.55 | 0.35 | 0.70 | 0.70 | 0.94 | 0.3 | 1.0 | standard | 0 | 170 | |
| `arvid` | Arvid Stroud | 1295 | 3, 4 | blocker | Nib / Anvil / Cathode / Nullpoint | 0.45 | 0.85 | 0.70 | 0.65 | 0.92 | 0.2 | 0.3 | standard | +0.01 | 100 | |
| `jun` | **Jun Okabe** | 1340 | 3, 6 | charger | Nib / Filament / Glint / Arclight | 0.75 | 0.45 | 0.70 | 0.70 | 1.00 | 1.0 | 0.5 | standard | −0.02 | 265 | rival 3 |
| `nell` | Nell Castellan | 1380 | 3, 4 | steady | Thimble / Skitter / Cathode / Arclight | 0.35 | 0.30 | 0.90 | 0.80 | 0.90 | 0.1 | 0.6 | saver | 0 | 200 | |
| `kofi` | Kofi Lanz | 1415 | 3, 4 | charger | Ratchet / Filament / Glint / Nullpoint | 0.80 | 0.50 | 0.60 | 0.55 | 1.00 | 0.9 | 0.4 | early | −0.03 | 20 | pusher |
| `sable` | **Sable Reyes** | 1450 | 4, 6 | blocker | Ratchet / Anvil / Cathode / Nullpoint | 0.50 | 1.00 | 0.80 | 0.85 | 0.93 | 0.3 | 0.3 | standard | 0 | 15 | rival 4, reads |
| `yara` | Yara Voss | 1490 | 4, 5 | drafter | Nib / Skitter / Glint / Arclight | 0.65 | 0.45 | 0.75 | 0.75 | 0.96 | 0.4 | 1.0 | standard | −0.01 | 130 | |
| `emeric` | Emeric Dunn | 1530 | 4, 5 | allround | Thimble / Filament / Cathode / Nullpoint | 0.55 | 0.60 | 0.80 | 0.70 | 0.95 | 0.5 | 0.6 | standard | 0 | 230 | |
| `sunniva` | Sunniva Rask | 1570 | 4, 5 | steady | Thimble / Skitter / Cathode / Arclight | 0.40 | 0.40 | 0.95 | 0.90 | 0.91 | 0.2 | 0.5 | saver | 0 | 180 | |
| `teo` | Teo Marchetti | 1610 | 5, 6 | wild | Ratchet / Anvil / Glint / Nullpoint | 0.90 | 0.55 | 0.55 | 0.45 | 0.99 | 0.8 | 0.6 | wild | −0.04 | 355 | hothead |
| `freya` | **Freya Isdal** | 1650 | 5, 6 | steady | Thimble / Skitter / Cathode / Arclight | 0.30 | 0.00 | 1.00 | 1.00 | 0.94 | 0.0 | 0.4 | saver | −0.01 | 195 | rival 5 |
| `priya` | Priya Kestrel | 1695 | 5, 6 | charger | Nib / Filament / Glint / Arclight | 0.80 | 0.60 | 0.80 | 0.80 | 1.00 | 0.9 | 0.6 | standard | −0.03 | 300 | |
| `ansel` | Ansel Rook | 1740 | 5, 6 | blocker | Ratchet / Anvil / Cathode / Nullpoint | 0.60 | 0.90 | 0.85 | 0.85 | 0.94 | 0.4 | 0.5 | standard | 0 | 240 | |
| `cas` | **Cas Halloran** | 1800 | 6 | allround | Nib / Filament / Glint / Nullpoint | 0.75 | 0.70 | 0.90 | 0.95 | 0.97 | 0.6 | 0.8 | standard | −0.03 | 50 | rival 6, reads |

In a rival duel the rival drives the car, level and tuning of 02 §2.5 whatever this table says.

Mistake profiles (weights, sum 100):

| Profile | overcook | lateBrake | earlyLift | slowExit | missedLane | boostMisfire |
|---|---|---|---|---|---|---|
| steady | 10 | 10 | 45 | 30 | 5 | 0 |
| charger | 20 | 40 | 5 | 20 | 10 | 5 |
| blocker | 15 | 15 | 20 | 35 | 10 | 5 |
| wild | 35 | 20 | 0 | 10 | 10 | 25 |
| drafter | 20 | 20 | 15 | 20 | 20 | 5 |
| allround | 20 | 20 | 20 | 20 | 10 | 10 |

One-line characters, for the grid plates: Dot, retired clockmaker, never in a hurry. Benny sends it into every corner and comes out of about half. Ines lives in your slipstream. Tomas parks on the inside line. Wren brakes when she sees the apex. Hollis has not surprised anyone in years. Mika is good at everything and best at nothing. Dario thinks lifting is a rumour. Lux only ever leads the last straight. Arvid makes his car very wide. Nell, tidy to a fault. Kofi leans on people. Yara waits, then goes. Emeric, the textbook. Sunniva, cold hands, perfect laps. Teo, fastest car control in the paddock, least patience. Priya, the latest brakes outside the Rooftop. Ansel, the last door before the Champion.

Driver record (`roster.js`):

```json
{ "id": "jun", "name": "Jun Okabe", "tag": "the Night Owl", "rating": 1340, "pools": [3, 6],
  "cars": { "C": "nib", "B": "filament", "A": "glint", "S": "arclight" }, "hue": 265,
  "persona": { "aggr": 0.75, "defend": 0.45, "consist": 0.70, "composure": 0.70, "beta": 1.00,
               "dive": 1.0, "draft": 0.5, "boost": "standard", "startShift": -0.02,
               "profile": "charger", "traits": [], "blockBudget": 1 },
  "rival": { "league": 3, "exitDelay": 0.12 } }
```

### 1.18 Who is on the grid

**Career.** League pool = the drivers whose `pools` contain the league (7 for leagues 1–5, 9 for league 6).

1. The league's rival takes part in the league's **last three** RACE or ELIM events before the duel (league 1: E4, E6, E8; leagues 2–5: E6, E7, E8; league 6: E3, E6, E8) and takes the top skill slot there.
2. The other opponents: Fisher–Yates shuffle of the pool's regulars with `mulberry32(fnv32("field:" + eventId))`, take as many as needed. Fixed per event, so retries meet the same faces. In league 6 the earlier rivals in the pool count as regulars.
3. Sort the chosen drivers by `rating`, best first, and give them the skill slots in that order.
4. At most three cars of one model per field; from the fourth on, the lowest-rated driver of that model takes the other model(s) of the class.
5. Grid (01 §9.6): the player on the event's `gridPos`; AI fill the remaining slots in skill order, **best AI on pole**. Starting last, the player passes the slow cars first and meets the leaders at the end of the race.

**Ranked**: 3.4. **Daily**: as career rule 2–5 with the pool = all 24 drivers and seed `fnv32("field:daily:" + dayKey)`; no rival behaviours are switched off. **Versus**: 7.5.

### 1.19 What the player should see (acceptance by observation)

- In a league 1 race at least one AI deslots or visibly slides in most races, and none of them ever out-accelerates the player's identical car.
- A faster player stuck behind Tomas Brink is covered once per zone, never twice.
- Following Jun Okabe into a hairpin, he takes the inside lane; on the exit he is slow to pick up the throttle.
- Roxy Halide's boost flame appears within a second of every cell filling.
- With pack assist off (or in ranked) the gap to an AI that is clear ahead grows or shrinks only because of driving.

---

## 2. Rivals

One per career league. Names, duel cars, tuning, skill, tracks and rewards are 02 §2.5 and are not repeated as decisions here. This section defines how each one drives, how the player can tell, how to beat them, and what they say.

A rival is the roster driver of 1.17 plus a **signature**: a few fixed overrides. Signatures are active wherever the driver appears (career events, duel, ranked, daily, versus fillers).

| # | Rival | Duel (02) | Signature | Overrides and special rule | Tell | Counter |
|---|---|---|---|---|---|---|
| 1 | **Pip Tamsin**, the Tinkerer | Thimble L2, skill 0.64, T2, 5 laps | **Measure twice** | `β 0.88`; `gMin` fixed at 3.0 m; never makes a defensive move against a car within 12 m (leaves the door open); `laneEps = 0`, so she is always on the computed racing line; `saver` boost | Brake lights 10–15 m before the player needs them; always in the right lane for the next corner | Follow her to learn the lanes, then out-brake her into the hairpin. She will not fight back |
| 2 | **Roxy Halide**, the Arcade Kid | Ratchet L5, skill 0.72, T3, 5 laps | **Button masher** | `wild` boost: fires within one decision tick of a cell filling if half a burst fits; mistake multiplier `personaK = 1.6`; `pusher`; may **bump** on a straight (closing ≤ 3 m/s, ≥ 8 s apart, never within braking distance + 40 m of a corner); `hothead` | Boost flame at odd moments; she arrives at corners sideways | Stay out of her lane on straights. Sit behind into the tight loop: pressure makes her worse (composure 0.20). Expect 0.6–1.4 self-inflicted deslots in the duel |
| 3 | **Jun Okabe**, the Night Owl | Filament L3, skill 0.80, T5, 4 laps | **Inside dive** | `dive 1.0`; `σ_b × 0.5` (his braking points are exact); if within 12 m of a car at the last zone before a severity ≥ 4 corner he fires one cell regardless of reserve to draw alongside on the inside; when leading under attack his defensive move is always "cover the inside"; `exitDelay 0.12 s`: after the apex of a severity ≥ 4 corner his throttle comes 0.12 s late | He moves to the inside lane before every hairpin and brakes later than anyone | The switchback: take the outside, get the better exit, pass on the next straight. His exits are the slowest in the league |
| 4 | **Sable Reyes**, the Wall | Anvil L5, skill 0.86, T8, 4 laps | **Mirror** | `defend 1.0`, `blockBudget 3`, `reads` trait; when under attack her one move per zone is always used (no draw) and mirrors the attacker's indicated or started change, else covers the inside. Heaviest car in class: rear-ending her costs the attacker nearly twice the stability it costs her (01 §6.1) | Her light strip blinks to your side a moment after yours | She has **one** move per zone: feint and cancel, go two lanes over with a double flick, or change late in the zone. After moving she is off the racing line and pays for it in the next corner |
| 5 | **Freya Isdal**, the Metronome | Cathode L4, skill 0.92, T10, 4 laps | **Clockwork** | `σ_c` and `σ_b × 0.4`; `personaK = 0.2`; governor floor 0.60; `defend 0`; attacks only when `trafficLoss > 0.25 s`; `saver` boost | Lap times within 0.15 s of each other; never in the slick lane, always on the strip | She will not block or fight. Tow her on the long descent and slingshot with a saved cell; then you must match her pace for the rest of the race |
| 6 | **Cas Halloran**, the Champion | Nullpoint L3, skill 0.97, T11, 5 laps | **Reads you** | `reads` trait; `personaK = 0.5`; keeps one cell in reserve until the final lap unless defending, then fires on every exit; **adaptive cover**: counts, per zone, the lane of each of the player's pass attempts (a lane change started within 20 m behind him); when under attack at that zone he pre-covers the most used lane (this is his one move, block budget 2) | He is where you went last time | Do not repeat a move at the same zone. His car has the longest braking distances: the inside into the crest hairpin is always on |

Acceptance: Freya's flying laps in her duel, excluding lap 1 and laps with a car within 10 m, spread by at most 0.15 s. Sable never makes two lane changes in one zone while under attack.

**Lines.** Shown on the grid intro card (pre), and on the results screen (post). Text ids `rival.<id>.pre | .lose | .win` (`lose` = the rival lost).

| Rival | Before the duel | Player wins | Player loses |
|---|---|---|---|
| Pip | "I rebuilt this guide blade four times this week. Let's find out if five was the number." | "Lovely line through the hairpin. I'm writing that down." | "Don't fret. Brake a touch earlier, then come and find me." |
| Roxy | "Three cells, zero brakes, one winner. Insert coin!" | "No way. Best of three? Best of five?" | "GAME OVER! Continue? Ten... nine... eight..." |
| Jun | "The city's asleep. Nobody will hear you lift." | "You braked later than me. Nobody brakes later than me." | "You left a door open. I only ever need one." |
| Sable | "There's one fast way through this canyon. I'm standing in it." | "Hm. You found a way round. Don't expect it twice." | "Every lane you wanted, I was already in." |
| Freya | "My last forty laps were within a tenth of each other. Yours?" | "Faster, and cleaner. I'll have to recalibrate." | "You were quick in places. I was quick everywhere." |
| Cas | "I've watched every race you ran to get here. Show me something I haven't seen." | "That was it. The lap I've been waiting for someone to drive. The line is yours." | "Close. You drive like the others, only better. Come back when you drive like yourself." |

In league 6 the returning rivals carry a `RIVAL` badge on their name plate and use one extra line each on the grid of their first appearance (`rival.<id>.return`): Pip "Still writing things down." Roxy "Rematch! I've been practising. A bit." Jun "Brakes are for the last metre." Sable "The canyon was the easy version." Freya "Recalibrated."

---

## 3. Ranked ladder

Unlocks when rival 1 is beaten (02 §1.7). An endless ladder of single races against five rated drivers from the roster, with no server. Money, promotion bonuses and season rewards are 02 §6.2.6 and §8.5.

### 3.1 The rating update

`R` is an integer. Start 1000. Floor 600. No ceiling.

```
E_j  = 1 / (1 + 10^((R_j - R) / 400))                   // expected score against opponent j
E    = sum of E_j over the N opponents                   // N = 5; 3 on a 2-lane track
S    = number of opponents the player finished ahead of  // 0 … N
ΔR   = clamp( round( K × (S - E) / (N / 2) ), -K, +K )
       then: a win (S = N) is at least +1; last place (S = 0) is at most -1
R    = max(600, R + ΔR)
```

Winning a field of equally rated drivers pays `+K`, finishing last costs `−K`, mid-field is about zero.

| Phase | Races | K |
|---|---|---|
| Placement | ranked races 1–5 ever | 80 |
| Settling | 6–20 | 40 |
| Established | 21 and later | 24 |
| Season seeding | first 2 races of each new season (after the first) | 48 |

Check values for `E_j` by rating difference `R − R_j`: 0 → 0.500, 25 → 0.536, 50 → 0.571, 100 → 0.640, 150 → 0.703, 200 → 0.760, 300 → 0.849, 400 → 0.909 (negative differences: `1 −` these).

Worked example. `R = 1284`, K = 24, opponents Jun 1340, Arvid 1295, Lux 1250, Roxy 1210, Nell 1380: `E = 0.420 + 0.484 + 0.549 + 0.605 + 0.365 = 2.423`. Rating change by finishing position P1 … P6: **+24, +15, +6, −4, −14, −23**.

### 3.2 Tiers and divisions

| Tier index (02) | Name | Rating | Divisions (III / II / I) | AI skill at the floor |
|---|---|---|---|---|
| 0 | Spark | below 1100 | below 1000 / 1000–1049 / 1050–1099 | 0.45 |
| 1 | Current | 1100–1249 | 1100 / 1150 / 1200 | 0.66 |
| 2 | Surge | 1250–1399 | 1250 / 1300 / 1350 | 0.76 |
| 3 | Arc | 1400–1549 | 1400 / 1450 / 1500 | 0.85 |
| 4 | Storm | 1550–1699 | 1550 / 1600 / 1650 | 0.94 |
| 5 | Volt | 1700 and above | none; shows the rating and the standings rank | 1.04 |

- **Promotion** to a tier happens when `R` reaches its floor. **Demotion** happens only when `R` falls more than 30 points below the floor of the current tier (`tier` is stored; `tierOf(R, tier)` applies the buffer). Divisions have no buffer.
- 15 divisions plus Volt = 16 rungs, each about two wins wide at K = 24.
- `ranked.peakTier` and `promoPaid` behave as 02 describes; `peak` is the highest `R` ever.
- Before placement is complete the tier is hidden ("Placement 3 / 5").

### 3.3 Rated drivers

Each roster driver has a base rating (1.17). The rating shown in standings and used in a race is

```
formSeason(j) = (fnv32("form:" + seasonId + ":" + j) mod 81) - 40        // -40 … +40;  rivals: mod 41, - 20
formDay(j)    = (fnv32("day:" + dayKey + ":" + j) mod 25) - 12           // -12 … +12
R_j           = base_j + formSeason(j) + formDay(j)
skill_j       = clamp(0.60 + (R_j - 1000) / 1600, 0.45, 1.10)            // 16 rating points per 0.01 skill
```

Stateless: nothing about AI ratings is saved. Standings reshuffle a little every day and more every month; the Champion can be off the top spot for a day.

Why this scale: the model's race-outcome simulation gives a win probability of 0.64 / 0.77 for a skill gap of 0.05 / 0.10, against Elo's 0.61 / 0.72 for 80 / 160 points. Close enough, and whatever the true spread turns out to be, the player's rating converges to the rating of the drivers they beat half the time.

### 3.4 One ranked race

Everything about the next race is derived from the save, not chosen:

```
n    = ranked.races                                   // ranked races completed, forfeits included
rng  = mulberry32(fnv32("ranked:" + save.seed + ":" + n))
```

1. **Track.** Draw 1: `generated` if `rng < 0.5` and the generator ships, else `layout`.
   - `layout`: uniform among (slot, forward | reverse) pairs whose slot is unlocked for Time Attack (02 §1.7), excluding the keys in `ranked.recent` (the last 2 ranked tracks).
   - `generated`: `trackSeed = floor(rng × 2³²)`; `generateTrackDef({ seed: trackSeed, tier: [2, 4, 5, 6, 8, 10][player tier], vTopRef })` (01 §12) with `vTopRef` = top speed of the class reference car at the AI level; venue drawn uniformly from the five venues.
2. **Field.** Candidates = the 9 drivers (7 on a 2-lane track) with the smallest `|R_j − R|`. Fisher–Yates shuffle with `rng`; take the first 5 (3). Balance: if every chosen driver is on the same side of `R` and a candidate exists on the other side, replace the chosen driver farthest from `R` with the nearest candidate on the other side.
3. **Cars.** The player picks any owned car. AI drivers use their car of that class (1.17) at uniform level `floor(mean of the player's six upgrade levels + 0.5)`, neutral tuning (02 §6.2.6). The player's tuning is allowed (02 §5.3). Changing car changes the opponents' cars and, for a generated track, its length; never the seed, the drivers or the layout.
4. **Format.** RACE. `laps = clamp(round(90 / PL), 3, 8)` with `PL` = REF flying lap for the class reference car at the AI level on this track (one headless lap pair, cached). `nominalSeconds = round(laps × PL + 3)` for 02's purse.
5. **Grid.** Reverse rating order: lowest rated on pole, highest rated last, the player placed by `R` (ties: AI ahead). Why: the favourites have to come through the field, so every ranked race has overtaking, and nobody gets a clear track by out-rating the room.
6. **Rules.** Pack assist off. Mistakes and signatures on. Standard `rules` block.

The **race card** shows all of it before the player commits: track (with a minimap), laps, the five opponents with tier badge and rating, and the rating change for each finishing position (the table of 3.1). There is no reroll. Leaving the card and coming back shows the same race.

**Start, finish, forfeit.**

```
CARD --Start--> write localStorage "voltline.ranked.pending" = { n, R, K, opp: [{id, r}], go: false }
     --GO-----> set go = true (one small write to that key; not the save)
     --finish-> commitResult(context "ranked") calls ranked.apply(save, result, pending): rating, races + 1, wins, h2h, recent, season counters; delete the key
     --pause menu "Forfeit" (there is no Restart)--> ranked.forfeit(save, pending): S = 0, races + 1, no RaceResult, no coins; delete the key
on boot with a pending key:   go == false → delete it, nothing happened
                              go == true  → the first time on a calendar day: "no contest" (delete the key, races unchanged, the same card returns), set ranked.noContestDay
                                            any further time that day: ranked.forfeit
```

Why one "no contest" a day: phone browsers kill background tabs. One free interruption a day forgives that; a second one is a forfeit.

### 3.5 Placement and convergence

Races 1–5 are placement: normal races, K = 80, tier hidden, opponents chosen around the provisional rating. After the fifth the tier is revealed (8.8). Model results (400 simulated players per row, race-time noise 1.3 s, schedule 80 / 40 / 24; median, and the 10–90 % band after 5 races):

| True skill (rating where the player beats equals half the time) | After 5 | After 15 | After 30 | After 60 |
|---|---|---|---|---|
| 0.50 (840) | 888 [804–990] | 859 | 845 | 835 |
| 0.60 (1000) | 989 [892–1084] | 1002 | 1002 | 1000 |
| 0.70 (1160) | 1102 [985–1196] | 1131 | 1153 | 1154 |
| 0.80 (1320) | 1211 [1107–1298] | 1286 | 1304 | 1313 |
| 0.90 (1480) | 1301 [1218–1373] | 1417 | 1462 | 1474 |
| 1.00 (1640) | 1372 [1311–1392] | 1558 | 1620 | 1646 |
| 1.07 (1752) | 1382 [1351–1395] | 1639 | 1743 | 1789 |

A player who has just beaten rival 1 (skill about 0.6) is placed correctly at once. An expert climbs for about 30 races (about 50 minutes of racing), which is the intended first ranked journey. Once settled, the rating wobbles by about ±30 (one standard deviation), which is why tiers have a 30-point buffer.

### 3.6 Seasons

A season is a calendar month in local time (02 §8.5). At the month roll, step 2 of 02 §8.5 is:

```
R ← R                                  if R < 1100
R ← 1100 + round(0.75 × (R - 1100))    otherwise
tier ← tier by plain thresholds (no buffer);  ranked.seedRaces ← 2;  ranked.h2h ← {}
```

Examples: 1820 → 1640 (Volt to Storm II), 1600 → 1475, 1400 → 1325, 1250 → 1213 (Surge III to Current I), 1090 → 1090. A settled player drops about one tier at the top and needs 10–15 races to return; `peak` and `peakTier` are lifetime values and do not reset.

### 3.7 Standings and reasons to come back

- **Standings**: the 24 drivers and the player sorted by rating (3.3 ratings for today). Each row: rank, name, tier badge, rating, head-to-head record against the player this season. The row above the player is the **next target** ("Mika Sorrel, 38 to go").
- **Head to head**: `ranked.h2h[driverId] = [timesPlayerAhead, timesDriverAhead]`, this season. The **nemesis** is the driver with the most `timesDriverAhead` (at least 3) and a losing balance for the player; they get a marker on the race card and beating them is called out on the results screen.
- **Rungs**: 16 of them; the results screen always shows the distance to the next.
- **Streak**: consecutive ranked races with `ΔR > 0`, shown as a counter from 3 up. No effect on rating.
- **Season recap** at the roll: peak tier, races, wins, best scalp (highest-rated driver beaten), plus 02's coins and paint.
- **At the top**: with `R` above every driver, wins still pay (a clean sweep of a field 150–300 points below pays about +10 at K = 24) and one bad race costs more, so holding rank #1 is its own game.

### 3.8 Keeping it honest

| Risk | Rule |
|---|---|
| Fishing for an easy track or field | The race is a function of `save.seed` and the race count (3.4). No reroll, no skip |
| Restarting a bad start | No restart in ranked. Forfeit = last place |
| Closing the tab | Pending key; one "no contest" per day, then forfeits |
| Buying rating in the garage | AI mirror class and mean upgrade level (02). Uneven upgrades do not help: the mean is what counts |
| Hidden help | No pack assist, no dynamic difficulty. The card shows the stakes before the race; the results show every pairwise outcome (8.8) |
| Clock changes | Seasons follow 02's `clock.day` rule; the day form of AI ratings uses `clock.day` |
| Edited saves | Not defended, as in 02 §6.5: it is a local ladder |

### 3.9 Data and functions (`src/meta/ranked.js`)

Added to 02's `ranked` object (additive, no schema bump): `"recent": ["T3", "gen:9f31c2aa"]`, `"h2h": { "mika": [3, 1] }`, `"seedRaces": 0`, `"noContestDay": "2026-12-14"`, `"streak": 2`, `"bestScalp": { "id": "sable", "r": 1462 }` (season).

| Function | Returns |
|---|---|
| `rankedCard(save, today, carId)` | Track key or generator inputs, laps, opponents `[ { id, r, skill, carId } ]`, AI level, grid order, `deltaByPos[]`, K |
| `rankedApply(save, result, pending)` | New save, `{ delta, E, S, pairs: [ { id, r, e, won } ], tierBefore, tierAfter, divBefore, divAfter }` |
| `rankedForfeit(save, pending)` | New save and the same summary with `S = 0` |
| `rankedSeasonReset(save)` | New save (called from 02's `rollDay`) |
| `standings(save, today)` | 25 rows |
| `tierOf(R, currentTier)`, `divisionOf(R)` | Tier index with buffer; 0–2 |

---

## 4. Time Attack and ghosts

Mode rules are 01 §13.4: an out-lap, then timed laps; the meter is set to exactly 25 cu at the start of every timed lap; up to 2 ghosts are drawn and do not exist in the sim.

### 4.1 Medal times

Factors are 02 §1.3. The exact derivation, run by the Node tool `tools/ref-laps.mjs` for every (layout, variant, class) that an event or free play can reach:

1. For `k` in 0, 3, 6: `stats = effectiveStatsFor(class reference car, k, neutral tuning)` (C Nib, B Filament, A Glint, S Arclight).
2. Run a Time Attack session with the REF bot (1.6.3): out-lap plus 4 timed laps. `PLk` = best timed lap, rounded to 0.001 s. REF boosts by its rule, with the 25 cu it is given each lap.
3. `bronze = round2(1.08 × PL0)`, `silver = round2(1.03 × PL0)`, `gold = round2(PL3)`, `volt = round2(0.985 × PL6)`.
4. The build fails unless `bronze > silver`, `silver ≥ 1.005 × gold` and `gold ≥ 1.005 × volt`.

The values ship as literals (02's rule); a test re-runs the tool and fails on a drift above 1.5 %.

What the medals mean, in driver terms:

| Medal | Equals | With a stock (L0) car | With a maxed (L6) car |
|---|---|---|---|
| Bronze | skill 0.47 pace at L0 | finish clean laps | trivial |
| Silver | skill 0.79 pace at L0 | drive at "Pro" level | easy |
| Gold | REF at L3 | out of reach (about 5 % faster than REF at L0) | drive at about skill 0.65 |
| Volt | 1.5 % faster than REF at L6 | out of reach | beat the reference: ride above the limit and spend stability, every corner |

Illustration with 01's reference laps for Lamp Loop, class C (18.71 / 17.78 / 16.92 s at L0 / L3 / L6): bronze 20.21, silver 19.27, gold 17.78, volt 16.67.

### 4.2 Personal-best ghost

- On every timed lap the recorder (5.2) keeps a trace. When a lap beats the stored best for its (slot + variant, class) pair, the trace is encoded as a link payload (5.3) and written to `voltline.ghost.<slot>.<class>` (02 §11.1; reverse variants use the slot name with its suffix, for example `T10R`). About 0.4–1 KB each.
- The same payload is what "Share" sends. A personal-best ghost is always a valid challenge link.
- The Daily Challenge best ghost goes to `voltline.ghost.daily`.

### 4.3 Pace ghosts (the medal ghosts, with faces)

Each medal time has a ghost driven by a roster driver, generated on the device the first time it is needed and cached in memory:

| Medal | Driver | Car | First skill guess |
|---|---|---|---|
| Bronze | lowest-rated regular of the layout's home league pool | class reference car, L0 | 0.47 |
| Silver | highest-rated regular of that pool | L0 | 0.79 |
| Gold | the home league's rival | L3 | 1.00 |
| Volt | Cas Halloran | L6 | 1.10 |

Home league: T1, T2 → 1; T3, T4 → 2; T5, T6 → 3; T7, T8 → 4; T9, T10 → 5; T11 → 6 (bronze Teo Marchetti, silver Priya Kestrel, gold Ansel Rook, volt Cas Halloran). Reserve layouts and generated tracks use league 3's faces.

```
paceGhost(track, class, medal):
    drive a Time Attack session headless with that driver: noise and mistakes off, boost by its style, 2 timed laps; record the better one
    c = medalTime / recordedLap
    if |c - 1| > 0.03: adjust skill by (1 - c) / 0.14 and repeat (at most 3 times)
    retime the trace by c (resample positions at t / c), set lapMs = medalTime
```

Retiming by up to 3 % is not visible and makes the ghost cross the line exactly on the medal time. Beating the gold ghost is, literally, beating the league rival's lap; the track card says so ("Beat Jun Okabe's lap: 27.41").

### 4.4 Which ghosts are on track

Two slots (01's limit), chosen on the pre-race panel and remembered per track:

| Slot | Options | Default |
|---|---|---|
| A | None, Personal best, a received link ghost for this track and class (5.7) | Personal best if one exists |
| B | None, Bronze, Silver, Gold, Volt, Next medal | Next medal (the lowest medal not yet earned; Volt when all are) |

- A ghost starts its lap on the tick the player starts a timed lap. On the out-lap ghosts are hidden. A ghost that finishes before the player disappears 1.0 s after crossing the line.
- **Live delta**: every 0.1 s, `Δ = playerLapClock − ghostTimeAt(player station since the line)`, where `ghostTimeAt` inverts the ghost trace (binary search, linear interpolation). Shown to 0.01 s against slot A (slot B if A is empty), green when negative. Sector splits (01's three sectors) flash the same delta for 1.5 s.
- A lap that beats a ghost flashes "Ghost beaten" with the margin; beating a medal ghost is the same event as earning the medal.

---

## 5. Ghost challenge links

A link carries one lap. Opening it on any device, with no server, lets a friend race that lap in the same car on the same track, and send theirs back.

### 5.1 Decisions

| Topic | Decision |
|---|---|
| What is recorded | The distance the car has driven since the line, 10 samples per second, plus its lane changes, boost firings and deslots. Station is rebuilt from distance and lanes with `track.laneS`. Slide angle, sparks and brake glow are **recomputed** on playback from speed, curvature and the car's stats |
| Relation to 01 §15.6 | 01 sketches a gate-based `LapTrace` (one entry per 10 m, time in ticks). **This document's trace replaces it for stored ghosts and links.** Why: a time to beat needs millisecond accuracy (ticks are 8.3 ms), plausibility checks need speed and acceleration at fixed time steps, and exact lane-change starts need better than 10 m. The cost is about 10 bytes per second of lap instead of 1.5 bytes per 10 m, still far inside a URL. The recorder reads only snapshot fields (`v, lane, lc, throttle, boosting, mode`) and the `lap` events, so the sim needs no recording code; `flags.traceKind = 1` is reserved for 01's format should the team prefer it |
| Where the lap comes from | A timed lap of a Time Attack session (free play, career TA event, Daily Challenge on TA days, or a ghost race). Always a flying lap that started with exactly 25 cu (01 §13.4), so laps are comparable |
| URL | `<site URL>#g=<payload>`. The fragment never reaches a server and does not disturb the service worker's cache key. The parser also accepts `?g=<payload>` and a bare payload pasted into the game |
| Car in the race | The receiver drives a **loaner identical to the ghost's car** (model and six upgrade levels). The garage is neutral; only driving and tuning differ |

### 5.2 Recording (`recorder.js`)

- While a human car is on a timed lap, store every tick: `t` (sim time) and `odo` = distance driven, the running sum of `v·DT` (lane metres, not station: on an inside lane station runs ahead of distance, 01 §2.7). Note events. Memory for a 60 s lap: 7,200 samples.
- When the lap completes, with `t0` the interpolated line-crossing time that started it (01 §13.1) and `T` the lap time:

```
Δ    = 0.1 s (10 Hz);  q = 0.01 m.      If T > 100 s: Δ = 0.2 s (5 Hz), q = 0.04 m, flags.hz5 = 1.
N    = floor(T / Δ) + 2                                      // the last two samples bracket the finish line
P[k] = round( (odo(t0 + k·Δ) - odo(t0)) / q ),  k = 0 … N-1   // odo(·) by linear interpolation between ticks;  P[0] = 0
```

- Why distance and not station: its second difference is the car's real acceleration, bounded and smooth, so one byte per sample is enough and the plausibility checks of 5.5 read speed and acceleration straight from the numbers.
- The recorder keeps running for 0.2 s after the line so that `P[N−1]` exists (the car is still moving after a timed lap; 01 §1.3).
- Events, each with the sample index `k` and the fraction `frac` (0–255) of the way to sample `k + 1` at which it happened: `laneStart` (target lane), `boostFire`, `deslot`.
- Brake bit for sample `k`: throttle was released for more than half of the interval `[k, k+1)`.

### 5.3 Binary format (version 1)

All integers little-endian. `uvar` = unsigned LEB128. The byte string is `HEADER, OPTIONAL, NAME, TRACE, EVENTS, CHECK`.

**HEADER (22 bytes)**

| Offset | Size | Field | Content |
|---|---|---|---|
| 0 | 1 | `ver` | 1 |
| 1 | 1 | `flags` | bit 0 `hz5`; bit 1 `daily`; bit 2 `reply`; bit 3 `generated`; bit 4 `look`; bits 5–6 `traceKind` (0); bit 7 zero |
| 2 | 1 | `simVer` | Physics compatibility number. 1 at launch; raised whenever a change alters 01 §16's acceptance laps |
| 3 | 1 | `trackRef` | Built-in layout: bits 0–4 layout number 1–16 (01 §11), bit 5 reverse, bit 6 mirror. Generated: generator version (1 at launch) |
| 4 | 4 | `trackHash` | `fnv32(trackSig)` (below) |
| 8 | 1 | `car` | Roster index: 0 Nib, 1 Thimble, 2 Ratchet, 3 Skitter, 4 Filament, 5 Anvil, 6 Glint, 7 Cathode, 8 Arclight, 9 Nullpoint |
| 9 | 3 | `levels` | 18 bits, 3 per upgrade track in the order motor, tires, magnet, brakes, cap, chassis, least significant first; upper 6 bits zero |
| 12 | 1 | `tune` | low nibble `gear + 4`, high nibble `magnet + 4` (each 0–8) |
| 13 | 3 | `lapMs` | Lap time in milliseconds |
| 16 | 2 | `day` | Days since 2026-01-01 of the local date the lap was set (for `daily`: the Daily's date) |
| 18 | 2 | `sender` | Low 16 bits of `fnv32("tag:" + save.seed)` |
| 20 | 1 | `round` | 0 for a fresh challenge; +1 for every "send it back" (5.8); stops at 255 |
| 21 | 1 | `lanes` | bits 0–1 lane at the line; bits 2–3 lane count − 1; bits 4–7 zero |

**OPTIONAL**, in this order:

| Present when | Size | Content |
|---|---|---|
| `generated` and not `daily` | 10 | `genSeed` u32, `genTier` u8, `genVTop` u16 (0.01 m/s), `genLanes` u8 (0 = generator's choice), `venue` u8 (index in 01 §9.10's list), `grip` u8 (`trackGrip × 100`) |
| `reply` | 4 | `replyTo`: link id (5.5) of the challenge being answered |
| `look` (stretch) | 3 | paint hue, second hue, rail-glow hue (each `hue × 256 / 360`) |

A `daily` link carries no track bytes: `dailySpec(day)` regenerates track, car and conditions (6.1).

**NAME**: 1 length byte `n` (0–24), then `n` bytes of UTF-8: `profile.name` cut at a character boundary.

**TRACE**

| Part | Size | Content |
|---|---|---|
| `nSamples` | uvar | `N` (3 … 1,200) |
| `v0` | 2 | `P[1] − P[0]`, unsigned |
| samples `k = 2 … N−1` | 1 each | bit 7 = brake bit of sample `k − 1`; bits 0–6 = `d2 = P[k] − 2·P[k−1] + P[k−2]` as a 7-bit two's-complement number, −63 … +63. The value −64 (bits `1000000`) is an escape: the next 2 bytes are `d2` as int16 |

One unit of `d2` is 1 m/s² of acceleration at either sample rate, so ±63 covers thrust and braking (model: largest magnitude 55 for the fastest reference car). Escapes occur at a deslot and, rarely, under full braking from a boosted top speed in the fastest cars.

**EVENTS**: `nEvents` uvar, then per event: `dk` uvar (samples since the previous event, or since sample 0), one code byte, one `frac` byte.

| Code | Event |
|---|---|
| `0x00`–`0x03` | lane change starts toward lane (code & 3) |
| `0x10` | boost fired |
| `0x20` | deslot (re-slot follows `DESLOT_TIME` later at the same station) |

**CHECK**: 4 bytes: `fnv32` of all preceding bytes, XOR `0x564C4731`.

**Payload** = base64url of the byte string (alphabet `A–Z a–z 0–9 - _`), padding removed.

`trackSig`: built-in `"L" + layout number + ("r" if reverse) + ("m" if mirror) + ":" + canon(TrackDef)`; generated `"G" + generator version + ":" + canon(TrackDef with venue and trackGrip applied)`. `canon` = `JSON.stringify` with object keys sorted alphabetically and no whitespace. A layout edited in a later release therefore changes the hash.

### 5.4 Size budget

| Lap | Samples | Bytes (8-character name, typical events) | Payload characters |
|---|---|---|---|
| 20 s | 202 | about 265 | about 355 |
| 30 s | 302 | about 370 | about 495 |
| 45 s | 452 | about 530 | about 705 |
| **60 s** | 602 | about **690** | about **920** |
| 90 s | 902 | about 1,000 | about 1,335 |
| 100–210 s (5 Hz) | 502–1,052 | 600–1,150 | 800–1,534 |

Hard cap: 1,150 bytes (1,534 characters). Laps longer than 210 s cannot be shared (not reachable on shipped tracks: reference laps are 15–45 s). With the site URL a 60 s lap is under 1,000 characters, inside what messengers, mail clients and `navigator.share` carry.

Accuracy (model, five car and track pairs): reconstruction error of the position at most 2.5 cm at 10 Hz and 11 cm at 5 Hz (cubic interpolation); lap time re-derived from the trace within 1 ms of the true time at 10 Hz and 1.2 ms at 5 Hz.

### 5.5 Decoding and validation (`codec.js`)

Run in this order; the first failure decides the outcome.

| # | Check | On failure |
|---|---|---|
| 1 | Payload is 40–1,534 base64url characters | `bad_link`: "This link is not a Voltline challenge" |
| 2 | `ver == 1` | `newer_version`: "Update the game to open this challenge" (if greater), else `bad_link` |
| 3 | `CHECK` matches | `corrupt`: "The link was cut off or changed" |
| 4 | Structure: every field in range (`car ≤ 9`, levels ≤ 6, tune nibbles ≤ 8, start lane < lane count, `N` and events inside bounds, events in order, the whole byte string consumed exactly) | `corrupt` |
| 5 | Track: layout exists in this build / generator version supported / `dailySpec(day)` resolvable; compiled track's `trackHash` equals the header's | `track_mismatch`: "This challenge is for a different version of the track" (not playable) |
| 6 | Trace consistency: `P` never decreases; after converting distance to station (5.6) the car is at or before the line at sample `N − 2` and at or past it at sample `N − 1` (tolerance 2 quanta), having covered exactly one lap; the crossing time interpolated from the trace is within 30 ms of `lapMs` | `corrupt` |
| 7 | Plausibility (only if `simVer` equals the game's): see below | Playable, but `verified = false` ("unverified lap") |
| 8 | Link id is in `ghostLinks.created` (02) | Playable; `own = true` |

**Link id** = `fnv32` of the whole byte string, 8 hex digits. It is the `<hash>` of 02's `ghost:<hash>` context and of the storage key `voltline.ghost.rx.<hash>`.

**Plausibility** (step 7) with the `CarStats` resolved from `car`, `levels`, `tune` through 02's and 01's functions, speed `v_k = (P[k+1] − P[k−1])·q / (2Δ)` and acceleration `a_k = d2_k·q / Δ²` (both are true values, because `P` is distance driven):

| Quantity | Must hold |
|---|---|
| Speed | `v_k ≤ 1.06 × vTop`, or `≤ 1.06 × 1.15 × vTop` within `boostDur + 3 s` after a boost event and in the first `3·boostDur + 3 s` of the lap (a burst may be running across the line, 01 §13.4) |
| Acceleration | `a_k ≤ 1.10 × BOOST_POW × accel + 2` |
| Deceleration | `a_k ≥ −(1.10 × (brake + c0 + AERO·v² + 14.5) + 3.2)`, except in the 0.3 s after a deslot event; in the following `DESLOT_TIME` the car must not move |
| Grip | Run 01 §3.1–3.2 along the trace (lane curvature at each station, load, bank, surface) with drain × 0.85 and recovery × 1.15. Stability may reach zero only within 0.2 s of a deslot event |
| Lane changes | Each starts inside a zone's start window (± 2 m), moves by one lane, at most 2 per zone |
| Boost | Number of boost events `≤ 1 + floor((6 × T + 0.3 × strip metres on the track) × chargeMul / 25)` |

**Tamper tolerance, stated plainly.** There is no secret in a static site, so a link cannot be made forgery-proof. The checksum catches damage (truncated or mangled links) with probability 1 − 2⁻³². The plausibility pass means a hand-built trace can only claim a lap that the stated car could physically drive on the stated track: the worst forgery is a perfect lap. Rewards for beating a link are capped by 02 (once per link, three a day, none for unverified or own links), so there is nothing worth forging.

### 5.6 Playback (`player.js`)

- Distance at time `t`: Catmull-Rom through `P` (end tangents by reflection). Station from distance: walk the lap once at decode time and store the station of every sample: `s[k+1] = invLaneS(lane, laneS[lane](s[k]) + (P[k+1] − P[k])·q)`, where `lane` is the logical lane during that interval (lane changes happen only on straights, where all lanes advance alike) and `invLaneS` is a binary search in 01's `track.laneS[lane]`. Between samples, station is interpolated with the same weights as distance. Lateral offset from the lane sequence with 01 §5.4's curve starting at each `laneStart` station.
- Slide angle, sparks, edge glow: run 01 §3.1–3.3 on the playback speed with the ghost's stats (stability simulated from full at the line). Brake light from the brake bit. Boost flame for `boostDur` after each boost event. A deslot event plays the tumble and the drop-in.
- Ghost cars never collide, draft or block (01 §13.4).

### 5.7 Receiving a link

```
BOOT: read location.hash (#g=…), else location.search (?g=…)
  → none: normal start
  → decode + validate (5.5)
       → not playable: toast with the reason; normal start
       → playable: store payload at voltline.ghost.rx.<id> (keep the 10 most recently used); remove the fragment with history.replaceState
            → tutorial not finished: remember the id in voltline.settings.pendingLink; after the shakedown show the card
            → otherwise show the CHALLENGE CARD at once

CHALLENGE CARD:  "<name> challenges you"  ·  track name + minimap  ·  car and levels  ·  time to beat  ·  round n (if a rally)
                 badges: "unverified" (step 7 failed or other simVer), "your own lap" (own)
                 [Race]  [Later] (it stays in the Ghosts list)

RACE:   a Time Attack session (01 §13.4): out-lap + 3 timed laps, the link ghost in slot A, nothing in slot B
        car: loaner = the ghost's car and levels. Tuning: the ghost's tuning by default; the receiver may change the sliders they have unlocked (02 §5.3)
        a challenge is always playable, whatever the receiver has unlocked in career

RESULT: best timed lap against lapMs → WON (strictly faster) or LOST, with the margin
        RaceResult.context = "ghost:<id>", extra fields ghostBeaten, ghostMargin, verified, own (02 decides coins)
        WON  → [Send it back] [Race again] [Done]
        LOST → [Race again] [Share my lap] (a fresh challenge with the receiver's own lap, round 0) [Done]
```

Also reachable without a URL: Ghosts menu → "Paste challenge" (reads the clipboard on tap, or a text field) accepts a full link or a bare payload. This matters on iOS, where an installed web app and the browser do not share storage: the link opens in the browser, and "Copy code" there plus "Paste challenge" in the installed app moves it across.

### 5.8 Sending, and sending it back

- **Share** (after any personal best, on the Time Attack results screen, or from the Ghosts list): build the payload, add its id to `ghostLinks.created`, then `navigator.share({ text, url })` where available, else copy to the clipboard with a confirmation. A second button, "Copy code", copies the bare payload.
- Share text: `Beat my lap! <track name> · <car> · <m:ss.mmm>` followed by the URL.
- **Send it back** (only after a win): a new payload from the winner's best lap of that session, same track and same loaner car, with `flags.reply = 1`, `replyTo` = the id of the link just beaten, `round` = its round + 1, the winner's `name` and `sender`.
- When the original sender opens the reply, `replyTo` is found in their `ghostLinks.created`, so the card reads "**<name> beat your 28.412 with 28.105. Round 2**" and the race is in the same matched car. Each exchange raises `round`; the card shows "Rally ×3" from round 3.
- Rally state (for the Ghosts list): `ghostLinks.rallies[rootId] = { peer, round, lastId, theirBest, myBest }`, last 10, where `rootId` is the id of the round-0 link (followed through `replyTo` as far as the device knows it).

---

## 6. Daily Challenge

02 §8.3 owns the event: one per local date, loaner car at level 3 with neutral tuning, mode by weekday, unlimited attempts, tier rewards, streak. This section adds the conditions, a comparable score, attempt honesty and the share format.

### 6.1 What the seed defines

02's `dailySpec(dayKey)` draws track seed, class and car from `mulberry32(fnv32("voltline-daily-" + dayKey))`. The conditions use a **second, independent stream** so that neither document's draws can shift the other's: `rng2 = mulberry32(fnv32("voltline-daily-cond-" + dayKey))`, draws in this fixed order.

| Source | Value | Rule |
|---|---|---|
| 02, draw 1 | `trackSeed` | u32 |
| 02, draw 2 | Class | C 25 %, B 30 %, A 30 %, S 15 % |
| 02, draw 3 | Car | Uniform among the class's cars |
| `rng2`, draw 1 | Venue | Uniform among `workshop, arcade, rooftop, canyon, icecave` |
| `rng2`, draw 2 | Grip | Ice cave: `trackGrip` 0.86 ("Frost") if the draw is below 0.6, else 0.93 ("Cold"). Other venues: 1.00 ("Clean") if below 0.7, else 0.93 ("Dusty") |
| `rng2`, draw 3 (stretch) | Twist | none below 0.5; "Full cells" below 0.75 (`rules.startCu = 75`); else "Long tow" (draft length × 1.5; only on RACE, ELIM and RUSH days, otherwise none). The draw is always consumed |
| not drawn | Mode | By weekday (02): Mon TA, Tue RACE, Wed EDGE, Thu RUSH, Fri ELIM, Sat RACE, Sun TA |

Track: `generateTrackDef({ seed: trackSeed, tier: { C: 3, B: 5, A: 7, S: 9 }[class], vTopRef: the loaner's top speed })` (01 §12), then `def.venue` and `def.trackGrip` from the venue and grip draws, then compile. If the generator does not ship, 02's fallback picks a layout and the conditions are ignored (the layout keeps its own venue and grip).

Field (RACE, ELIM): 1.18's Daily rule. Lengths, AI level 3, lead skill 0.82: 02.

Because 01's sim is bit-reproducible, the track, the REF targets and therefore the medal thresholds are identical on every device for a date.

### 6.2 Targets and score

Tiers are 02's table. `PL`, `P` (REF total time from a standing start), `ref.edgeScore` and `ref.rushCount` come from the REF bot in the loaner on the day's track with the day's conditions, computed on the device when the Daily card first opens (about 6 headless laps; show a short "surveying track" state).

| Mode | Result metric (stored as `best`) | Bronze / Silver / Gold (02) | Points |
|---|---|---|---|
| TA | best lap, lower is better | `1.08 PL` / `1.03 PL` / `1.00 PL` | `round(1000 × PL / bestLap)` |
| RACE | position, then total time | top 4 (top 3 of 4) / top 2 / win | `round(1000 × P / totalTime) − 50 × (position − 1)` |
| ELIM | position, then total time | same | survived to the end: as RACE; eliminated at the end of lap `e`: `300 + 60 × (e − 1)` |
| EDGE | score, higher is better | `0.50` / `0.72` / `0.92 × ref.edgeScore` | `round(1000 × score / ref.edgeScore)` |
| RUSH | passes, higher is better | `0.55` / `0.75` / `0.95 × ref.rushCount` | `round(1000 × passes / ref.rushCount)` |

Points are clamped to 0 … 1,100. They put every day on one scale (1,000 = REF level) for the calendar view and for friends comparing different days; tiers and coins never depend on them.

"Better result" for the stored best: higher tier first, then the metric (for RACE and ELIM: better position, then lower total time).

### 6.3 Attempts

- Unlimited (02). `attempts` is increased **when the player presses Start**, with a save write before the race is created, so a restart or a quit counts as an attempt.
- The **first-try result** is the result of attempt 1 if it was finished, else "none". It is stored once and never changes: `daily.records[dayKey].first = { tier, points }`.
- Added to 02's daily record (additive): `points` (of the best result), `first`, `conditions` (venue, grip, twist, for the calendar).
- A new best on a TA day overwrites `voltline.ghost.daily` with that lap (5.3 payload, `flags.daily = 1`).

### 6.4 Share text

Three lines, plain text. Line 1 is exactly 02's format.

```
Voltline Daily 2026-12-09 | TA | Cathode | 27.412 | Gold
Try 4 | 1012 pts | first try: Silver
https://<site>/#g=AQIB…
```

| Part | Format |
|---|---|
| Metric | TA `ss.mmm` (`m:ss.mmm` from 60 s); RACE and ELIM `P1 1:43.2`; EDGE score with thousands separators; RUSH `31 passes` |
| Tier | `Gold`, `Silver`, `Bronze`, `No medal` |
| Line 2 | `Try <attempts>`, a separator, `<points> pts`, a separator, then `first try` if `attempts` is 1, otherwise `first try: <tier of attempt 1>` (`first try: none` if attempt 1 was not finished). The separator is space, vertical bar, space, as in line 1 |
| Line 3, TA days | The ghost link of the best lap (5.3 with `daily`) |
| Line 3, other modes | `https://<site>/#d=<dayKey>.<points>.<base64url(name)>` |

Opening a `#d=` link shows the Daily card with a banner "Beat <name>: 1012 pts" if the receiver's date equals `dayKey`; on another date it says the challenge was for that day and offers today's Daily. Opening a daily **ghost** link on another date works as an ordinary challenge on that day's regenerated track (5.7) and does not touch the receiver's Daily record.

---

## 7. Local versus (two players, one device)

Unlocks after `L1E1` (02). The sim side is 01 §13.9: a race with two human cars and 0, 2 or 4 AI cars, humans side by side at the front in the two outer lanes, AI on grid slots 2 and up. The split layout and touch ownership are 01 §8.4. No coins (02 §6.2.5).

### 7.1 Flow

```
VERSUS MENU → SETUP (one upright screen, player 1 holds the phone) → put the phone down
           → READY: each half shows "Hold to ready"; when both halves have been held for 0.8 s the countdown starts
           → RACE → RACE RESULT (in each half, upright for its player) → next race of the series, or SERIES RESULT
           → SERIES RESULT: Rematch (same setup) / Change setup / Exit
```

### 7.2 Setup

| Option | Values | Default |
|---|---|---|
| Track | Any layout unlocked for Time Attack (02 §1.7); at least T1 and T2 | Last used, else T1 |
| Laps | Auto (`round(75 / PL)` clamped 2–6, 01 §13.9) or 2 … 6 | Auto |
| Class | Any class the save holds a licence for (02 §1.7) | C |
| Car rule | **Even**: each player picks any car of the class, owned or not, both at the match level, neutral tuning. **Mirror**: player 2 gets player 1's pick | Even |
| Match level | 0, 3 or 6 (uniform) | 3 |
| AI fillers | 0, 2 or 4, with a tier (1.16) | 0 |
| Series | Single race, best of 3, 5 or 7 | Best of 3 |
| Handicap | Per player, 7.3 | None |
| Auto-balance | On / off: after each race of a series the winner moves one Power step down (to at most −15 %) and the loser one step up (to at most 0); resets with the series | Off |

Why all cars of a class are offered: both players must have the same choice whatever the save owns, and it lets a friend try a car. Classes stay gated, so career reveals are not spoiled.

The last setup is remembered in `versus.last`.

### 7.3 Handicaps

| Handicap | Steps | Mechanism | Effect (model) |
|---|---|---|---|
| **Power** | 0, −5, −10, −15 % | `EffectiveStats.motor × h` and `topSpeed × (0.5 + 0.5h)` for that player's car, `h` = 1.00 / 0.95 / 0.90 / 0.85 | Lap time +1.1 % / +2.3 % / +3.6 %: about 1 / 2 / 3.3 s per 90 s race |
| **Start delay** | 0, 1, 2, 3 s | The input layer holds that player's throttle released until GO + delay; their own lights finish late. No sim change (the launch is then a normal one) | Exactly the delay |
| **Grip assist** (stretch) | on / off | `stabDrainScale = 0.6` for that car only (needs a per-car rule from 01) | Twice the time over the limit before a deslot |

Handicaps are shown as a badge next to the player's position for the whole race.

### 7.4 Screen and input zones

Portrait (phone flat between the players), complementing 01 §8.4:

```
+--------------------------------+
|  player 2's view, rotated 180° |   P2's HUD sits along the screen's top edge (P2's bottom edge)
|  (throttle surface = this half)|
+--- 2 : 1 ---[ pause ]--- 2 : 1 +   divider bar, 40 CSS px: series score drawn twice (one facing each player), pause in the middle (hold 0.3 s)
|  player 1's view               |
|  (throttle surface = this half)|   P1's HUD along the bottom edge
+--------------------------------+
```

- Each half is a full throttle surface with flicks (01 §8.1). Optional buttons per half (off by default): lane left and lane right in that player's bottom corners, boost between them; 56 CSS px targets.
- HUD per half, largest first: position (`1st` / `2nd`, or `3 / 6` with fillers), signed gap to the other human in seconds, lap `2 / 4`, three boost cells, stability bar. No minimap in Versus.
- Landscape and desktop: left and right halves, both upright, keyboard per 01 §8.3; the divider is vertical.
- Two views are rendered every frame. The renderer drops one quality step in Versus and disables depth of field (request to render).

### 7.5 AI fillers

- `n` = 2 or 4 drivers drawn from the whole roster by Fisher–Yates with the race seed; skills `tier − 0.03 × (k − 1)` in rating order; cars of the match class at the match level.
- They race both humans by the ordinary rules of section 1, pack assist off. Their finishing positions are shown but do not score.
- With fillers the humans still start side by side on the front row (01 §13.9).

### 7.6 Rules and series

- Winner of a race = the human who is classified ahead (01 §13.1; a tie is impossible). Fillers do not matter for the series.
- Series: first to 2, 3 or 4 race wins. Lanes swap every race (01 §13.9). Track, cars and fillers stay.
- Pause: either player (divider button). The pause menu is upright for the player who paused: Resume, Restart race (both halves must confirm), End series.
- If the page is hidden the race pauses (01 §1.1) and returns to READY-style "hold to resume" for both halves.
- A human who finishes sees "Finished: 1st, waiting" in their half; the other half keeps racing until 01's end rule.
- Photo finish between the two humans (8.6) shows in both halves.
- Stats: `versus.matches + 1` and `p1Wins` or `p2Wins + 1` once per completed **series** (a single race counts as a series of one). Results commit with context `versus` as 02 expects.

---

## 8. Race presentation

What makes a race read as a contest. This section fixes the logic, timings and thresholds; UI, render and audio own the look and sound.

### 8.1 Timeline of a race

| Phase | Length | What happens |
|---|---|---|
| Load | as needed | Track compiled, drivers created, pace solves queued |
| **Grid intro** | 4.0 s (tap to skip after 0.8 s; never shorter than the pace solves need) | Camera travels from pole to the player's car. A name plate appears over each car as it passes: grid position, driver name, car, and in ranked the tier badge and rating. The pace solves run behind it, 6 ms per frame (1.6.2) |
| Rival card | 2.5 s, duels only | Rival name, tag, car, pre-race line (section 2) |
| Countdown | 3.0 s (01) | Three lights with a tone each, GO flash. Lane flicks already arm (01 §8.1) |
| Launch call | 0.9 s | "PERFECT LAUNCH +10" or "WHEELSPIN", from the `launch` event |
| Race | | 8.2–8.5 |
| Finish | | 8.6 |
| Results | | 8.7, 8.8 |

### 8.2 The competitive HUD

| Element | Content | Update |
|---|---|---|
| Position | `3 / 6`, the largest text on screen | on `position` events |
| Lap | `2 / 5`; time-limited modes show the clock | on `lap` events |
| Gap ahead | name of the car ahead, `−0.84` | 5 Hz |
| Gap behind | name of the car behind, `+0.31` | 5 Hz |
| Order strip | six pips in race order, each in its driver's hue, the player's larger; a pip blinks while that car is deslotted | on `position`, `deslot`, `reslot` |
| Ranked chip | tier badge and "P1 +24 … P6 −23" collapsed to the value for the current position | on `position` |
| Daily / medal chip | current tier reached and the next target | on change |
| Duel bar | a horizontal bar: the rival's gap from −3 s to +3 s, centre = level | 5 Hz |

### 8.3 Gaps

- **Live gaps (HUD).** A small pure module (`gaps.js`, also used by pack assist) records for every car the sim time at which its progress `p` crossed each multiple of 10 m (ring of 256 per car). Gap from a car to the car ahead of it = now − the time the car ahead was at my `p` (linear interpolation between its two neighbouring marks). More than a lap apart: shown as `+1 LAP`.
- Shown to 0.1 s, and to 0.01 s below 1.00 s. Values are smoothed (`shown += 0.5 × (gap − shown)` at each 5 Hz update).
- **Colour**: the gap ahead turns green while it shrinks faster than 0.05 s per second (measured over the last second); the gap behind turns red while the car behind closes at that rate. The gap ahead pulses once when the player enters that car's draft (`draftEnter`).
- **Official margins** (results, photo finish, `marginToNext`) are 01's interpolated finish and checkpoint times, never the live estimate.

### 8.4 Position changes and battles

| Trigger | Presentation |
|---|---|
| `overtake{by: player}` | Position number flips with a 0.25 s scale punch (1 → 1.35 → 1); banner "PASSED <name>" for 1.2 s; "+5" flies to the boost meter; rising tone. Several within 0.6 s merge into one banner ("PASSED 2 CARS") |
| `overtake{of: player}` | Number flips; smaller red banner "<name> passes you" for 1.0 s; falling tone |
| Position gained while the other car is deslotted (01 §13.2: not an overtake) | Number flips; "+1 (off track: <name>)" for 1.0 s; no "+5" |
| Player deslots | On `reslot`: "−2 places" (the count lost while off) for 1.2 s |
| Car alongside | Chevrons at the left or right screen edge while another tangible car overlaps the player's car lengthwise in an adjacent lane |
| Threat behind | An arrow at the bottom edge, placed by the chasing car's lane, when it is within 0.6 s; it grows as the gap falls and shows a flame while that car boosts |
| Armed lane (1.10.5) | Every car's side strip blinks toward its armed lane |
| Nemesis or rival nearby | Their name plate (a tag over the car) appears when they are within 30 m ahead |
| Lapping | Lapped cars are tagged "+1 LAP" and drawn 30 % dimmer in the order strip |

### 8.5 Final lap and elimination

- When the first car starts its final lap: "FINAL LAP" banner for 1.5 s to everyone.
- When the **player** starts their final lap (`finalLap`): lap counter turns amber and pulses once per second; gap chips grow 20 %; the music moves to its final layer (audio hook `race.finalLap`); in a duel within 1.0 s of the rival the duel bar flashes.
- On the last straight, if any car is within 0.5 s of the player, the camera pulls back slightly to hold both in frame (request to render).
- **Elimination**: while the player is last, a red vignette pulses and the gap ahead becomes "LAST · 0.8 s to safety"; each `eliminated` event shows "OUT: <name>" for 1.5 s and removes that pip from the order strip. With "Reduce flashing" on (settings), pulses become a steady tint.

### 8.6 Finish and photo finish

- On the player's `finish`: checkered flash, position stamp ("2nd"), the car keeps rolling (01 auto-brake).
- **Photo finish** when the player and the car classified directly ahead or behind finish within `PHOTO_T = 0.150 s` of each other (interpolated times, 01 §13.1):
  1. Wait until both cars have crossed.
  2. Show a still for 2.5 s (tap to skip): a side-on, orthographic view across the finish line at the instant the first of the two crossed. Both cars are posed from the snapshot pair around that instant; the second car sits `v × margin` metres short of the line.
  3. Caption: the two names, the margin to **three decimals** ("+0.043 s") and in metres ("1.4 m").
- Dead heats cannot occur (01 orders equal ticks by interpolated time, then car index); if two interpolated times are equal to the microsecond the caption reads "0.000 s" and the classification stands.
- In Versus the still is shown in both halves, upright for each.

### 8.7 Results screen

Sequence (each step can be skipped by a tap):

| At | Step |
|---|---|
| 0.0 s | Position stamp and event name; in a duel, WIN or LOSS |
| 0.6 s | Classification rows cascade in, 80 ms apart: position, driver, car, total time for the winner and `+gap` for the rest (or `+1 LAP`, `OUT lap 3`), best lap. The player's row is highlighted; the fastest lap of the race is marked. Cars cut off by 01's 30 s timeout are listed by distance with "running" |
| 1.6 s | Highlights, at most three, in this priority: Photo finish; Fastest lap; Clean race (no deslot); Hard charger (places gained from the grid, at least 3); Edge rider (seconds on the edge); Most overtakes; Comeback (last at the end of lap 1, podium at the flag); Nemesis beaten |
| 2.4 s | 02's reward breakdown, then stars or medal |
| after | Ranked: the rating panel (8.8). Duel: the rival's line (section 2). Ghost race: margin and "Send it back" (5.8). Daily: tier, points, "Share" |
| buttons | Next, Retry (absent in ranked), Garage |

### 8.8 Rating change (ranked)

| At | Step |
|---|---|
| 0.0 s | Old tier badge, division and rating |
| 0.2 s | Five opponent chips in finishing order, one every 0.2 s: name, rating, the expected score as a percentage, and a green "ahead" or red "behind" mark (`pairs` from `rankedApply`) |
| 1.3 s | One line: "Expected 2.4 of 5 · You beat 4" |
| 1.6 s | The rating number rolls from old to new over 1.0 s (ease-out) with a tick per point; `+15` or `−14` pops beside it; the division bar fills or drains in step |
| 2.6 s | Division change: the bar wraps and the numeral flips (0.6 s). **Tier promotion**: flash, the badge morphs, a fanfare, "PROMOTED: SURGE" for 1.8 s, then 02's promotion coins. Demotion: the badge changes without flash, one low tone |
| 3.4 s | Standings strip: the two drivers above and below the player; any driver just passed slides beneath the player's row ("You passed Mika Sorrel") |
| placement | Races 1–4: "Placement 3 / 5" with a hidden bar and only the chips. After race 5: a 2.0 s reveal of the tier badge and rating |
| forfeit | On the next visit to Ranked: a plain panel "Forfeit: −23" with the same chips, no animation |

### 8.9 Audio hooks requested

`race.gridPlate` (per plate), `race.lights` (three) and `race.go`, `race.launchPerfect`, `race.positionUp`, `race.positionDown`, `race.finalLap`, `race.elimOut`, `race.finish`, `race.photoFinish`, `results.row`, `results.highlight`, `rank.tick` (per rating point, pitch rising for gains), `rank.division`, `rank.promote`, `rank.demote`, `rank.reveal`, `ghost.beaten`, `ghost.received`, `rival.intro`, `versus.ready`. The adaptive soundtrack takes the player's position and the final-lap flag as inputs (00, audio seed).

---

## 9. Interfaces

### 9.1 What this domain needs

| From | Need | If it is not provided |
|---|---|---|
| Sim (01) | The longitudinal step of 01 §2.5–2.6 as a pure export: `stepLongitudinal(stats, { v, motor, brakeLvl, tRel, boostT, launch }, throttle, { draft, grade }, dt)` | The AI keeps its own copy of those formulas; a test compares the two |
| Sim (01) | Everything already in 01 §15: `createRace`, `step`, `snapshot` (with `throttle`, `stab`, `lc`, `launch` for the own car), `drainEvents`, `limitSpeed`, `statsFromEffective`, the compiled `Track` with `corners`, `zones`, `laneS`, `surf`, `strip`, and `generateTrackDef` | — |
| Sim (01) | Exported constants `SIM_VERSION` (the `simVer` of 5.3) and `GENERATOR_VERSION`, raised by 01 whenever lap times or generated layouts change | Ghost links cannot detect stale laps |
| Sim (01) | Agreement that the trace of section 5 replaces the `LapTrace` of 01 §15.6 (`recordLap` is then not needed) | Keep 01's trace under `traceKind = 1`; lap time still comes from `lapMs`; plausibility checks are weaker |
| Sim (01) | `RaceConfig.cars[i].ai` passed through untouched; driver ids `ai:<id>`, `ref`, `traffic` | — |
| Sim (01) | (stretch) per-car `stabDrainScale`; a draft-length multiplier in `rules` | Versus "Grip assist" and the Daily "Long tow" twist are cut |
| Meta (02) | `effectiveStatsFor(carId, levels, tune)` accepting six explicit levels as well as a uniform level (ghost loaners) | Loaners use the rounded mean level |
| Meta (02) | Store the additive keys of 9.3; call `rankedApply` from `commitResult` for context `ranked` and `rankedSeasonReset` from `rollDay` | — |
| Meta (02) | Write `daily.records[day].attempts + 1` when Start is pressed, before the race exists | First-try results are not trustworthy and the badge is dropped |
| Meta (02) | Pay a ghost win only if `verified && !own`; accept `ghostBeaten`, `ghostMargin` on the result | — |
| Meta (02) | `tools/ref-laps.mjs` output (4.1) shipped as the medal tables and `ref` blocks | — |
| Render | Armed-lane indicator on every car (1.10.5); up to 2 ghost cars, translucent, in their owner's hue, fading within 6 m of the player's car; AI cars painted from the roster hue | Indicator: `AI_SEES_ARMED = false` |
| Render | Two viewports for Versus (top one rotated 180° in portrait) with one quality step down | Versus is landscape-only |
| Render | Grid-intro camera path and screen positions of cars for name plates; the photo-finish still (orthographic side view at the line from given poses); the final-straight pull-back | Plain cut to the chase camera; a text-only photo finish |
| UI | Screens: ranked card, standings, rating panel, ghost list with paste and share, challenge card, daily card with targets and share, versus setup, ready and series screens; HUD elements of 8.2–8.5 | — |
| Audio | The hooks of 8.9 | — |

### 9.2 What this domain provides

| Function | For | Purpose |
|---|---|---|
| `createDriver(spec) → { update(snapshot): CarInput }` | Mode controller, tools | Any AI, REF or traffic car |
| `buildField(context) → [ { driverId, skill, carId, gridSlot } ]` | Meta, mode controller | Career, Daily, Versus fields (1.18, 7.5) |
| `paceSolve(track, stats, persona, skill) → ρ*` | Driver setup | 1.6.2 |
| `refRun(config) → { parTime, parLap, edgeTime, edgeScore, rushCount }` | 02's tool, Daily card | REF results for an event |
| `paceGhost(track, class, medal) → payload` | Time Attack | 4.3 |
| `ghost.record`, `ghost.encode`, `ghost.decode`, `ghost.validate`, `ghost.player` | TA, links | Section 5 |
| `rankedCard`, `rankedApply`, `rankedForfeit`, `rankedSeasonReset`, `standings`, `tierOf` | Meta, UI | Section 3 |
| `dailyConditions(dayKey)`, `dailyPoints(mode, result, ref)`, `dailyShareText(record, spec)` | Meta, UI | Section 6 |
| `versusConfig(setup, raceIndex) → RaceConfig`, `versusSeries(state, result)` | UI | Section 7 |
| `gaps.create()`, `gaps.update(snapshot)`, `gaps.between(a, b)` | HUD, pack assist | 8.3 |

Driver spec:

```json
{ "kind": "ai", "driverId": "jun", "skill": 0.80, "assist": 0.5, "carIndex": 3,
  "stats": { "accel": 35.0, "vTop": 56.6, "grip": 29.4, "brake": 33.5, "stabMax": 1.18, "stabRec": 0.575,
             "boostDur": 1.56, "chargeMul": 1.12, "mass": 1.0 },
  "seed": 123456789 }
```

### 9.3 Data this domain adds

| Where | Key | Content |
|---|---|---|
| Save (additive) | `ranked.recent`, `h2h`, `seedRaces`, `noContestDay`, `streak`, `bestScalp` | 3.9 |
| Save (additive) | `daily.records[day].points`, `.first`, `.conditions` | 6.3 |
| Save (additive) | `ghostLinks.rallies` | 5.8 |
| Save (additive) | `versus.last` | 7.2 |
| localStorage | `voltline.ranked.pending` | 3.4; at most 300 bytes; never part of the save |
| localStorage | `voltline.ghost.<slot>.<class>`, `voltline.ghost.daily`, `voltline.ghost.rx.<id>` | 02 §11.1's keys; the value is a section 5 payload string (0.4–1.5 KB each, well under 02's 8 KB budget) |
| `voltline.settings` | `pendingLink`, `packAssist`, per-track ghost slot choices | 5.7, 1.14, 4.4 |

### 9.4 Sim telemetry and events this domain reads

Everything here already exists in 01 §15.3–15.4; the table says which parts are load-bearing for this domain, so they are not changed without notice.

| Consumer | Snapshot fields | Events |
|---|---|---|
| AI driver, own car | `p, s, lane, d, v, motor, brakeLvl, throttle, rho, stab, cu, boosting, boostT, lc.*, draft, mode, ghost, lapsDone, pos`; race `time`, `tick`, `rush.level` | `go`, `launch`, `lap`, `deslot`, `reslot`, `laneStart`, `laneEnd`, `laneDenied`, `cellFilled`, `finalLap` |
| AI driver, other cars | `p, s, lane, d, v, mode, ghost, lc.state, lc.to, boosting` only | none |
| Gaps module (HUD, pack assist) | `p` of every car, `time` | `lap`, `finish` |
| Ghost recorder | `v, lane, lc, throttle, boosting, mode`, `time` | `lap`, `laneStart`, `boostFire`, `deslot` |
| Ranked, Daily, Versus wrappers | none | `finish`, `eliminated`, `raceEnd`; the `RaceResult` |
| Presentation (section 8) | `pos, lapsDone, cu, stab, draft, draftTarget, lc`, mode blocks (`edge`, `rush`, `elim`, `clock`) | `countdown`, `go`, `launch`, `overtake`, `position`, `deslot`, `reslot`, `draftEnter`, `laneArmed`, `finalLap`, `eliminated`, `finish`, `lap`, `sector`, `raceEnd` |

The forward model of 1.5 also needs `tRel` and the launch multiplier of the own car. The snapshot does not carry them; the driver tracks both from its own inputs and the `launch` event.

### 9.5 Points to reconcile with 01 and 02

| # | Topic | This document | Affects |
|---|---|---|---|
| 1 | Ghost trace | Time-sampled trace of section 5 instead of the gate-based `LapTrace` | 01 §15.6, `recordLap` |
| 2 | AI view of armed requests | Ignored unless the indicator is drawn | 01 §15.3 allows `lc.state` in general |
| 3 | REF bot | Peak `ρ* = 1.02` with pulse limits; +0.7 % against 01's reference on Lamp Loop in the model. Must be re-measured on tracks B and C with the real sim | 01 §15.7, 02's `ref` blocks |
| 4 | Pace contract | Guaranteed for boost-free clean laps; race pace of low skills is up to 1 % slower still | 02 §1.4 |
| 5 | Ranked forfeit | Changes the rating outside `commitResult` (no result is committed, so no coins or stats) | 02 §2.2 rule 7, §6.5 |
| 6 | Daily attempts | Counted at Start with a save write before the race | 02 §8.3, §11.4 ("never write during a running event" still holds) |
| 7 | Daily conditions | Venue and grip from a second seed stream; `dailySpec` should return them alongside its own draws | 02 §8.3 |
| 8 | Versus cars | Unowned cars of licensed classes can be picked | 02 §3.4 (ownership) |
| 9 | Medal tables | Needed per variant actually used (for example `T10R` for `L6E5`), not only for the 44 forward pairs | 02 §6.2.4 |
| 10 | Tier names | Spark, Current, Surge, Arc, Storm, Volt replace 02's working names; indices and coin tables unchanged | 02 §6.2.6 |

---

## 10. Constants

| Name | Value | Section |
|---|---|---|
| `AI_DECISION_TICKS`, `AI_OWN_LAT`, `AI_PULSE_MIN`, `AI_LIFT_MIN` | 4, 5, 10, 6 ticks | 1.2 |
| Perception ring | 48 entries at 30 Hz | 1.2 |
| `CU_VALUE` | 0.012 s per cu | 1.3 |
| Profile cap; passes | `1.3 · vTop`; 3 backward, 2 forward | 1.4 |
| `canPulse` step, horizon | `2·DT`, 0.6 s | 1.5 |
| Skill range; REF `ρ*`; `ρ*` bounds | 0.45–1.10; 1.02; 0.55–1.10 | 1.6 |
| Pace solve tolerance, iterations | 0.4 %, 5 | 1.6.2 |
| Speed factor clamp | 0.80–1.20 | 1.7 |
| Corner factor clamp; brake error clamp | 0.90–1.05; ±0.15 s | 1.7 |
| Pressure | car within 1.0 s behind for 3 s, or final lap within 1.0 s | 1.7 |
| Mistake cap; punt guard | 15 % per corner; 14 m | 1.8 |
| Lead range; `gMin`; no-punt gap | 60 m; 1.0–3.0 m; 3.0 m | 1.9 |
| Push closing limit; Roxy's bump | 1.2 m/s; ≤ 3 m/s, ≥ 8 s apart | 1.9, 2 |
| Lane decision rate; window | 10 Hz; from 120 m before a zone to `z1 − LC_LEN` | 1.10 |
| Switch hysteresis; switch cost | 0.04 s; 0.03 s per lane | 1.10 |
| `defendGain`, `diveGain`, `draftGain` | `0.30·defend`, `0.20·dive`, `0.10·draft` s | 1.10 |
| Attack range; defensive moves per zone | 25 m closing, or 10 m; 1 | 1.10.4 |
| Boost `need` | saver 1.0, standard 0.8, early 0.8, wild 0.5 | 1.11 |
| Governor floor | 0.35 (Edge REF 0.55, Freya 0.60) | 1.12 |
| Pack assist | −0.08 / +0.04 skill; 2–6 s ahead, 3–8 s behind; strengths 1 / 0.75 / 0.5 / 0.25 | 1.14 |
| Rating start, floor | 1000, 600 | 3.1 |
| K | 80 (races 1–5), 40 (6–20), 24, 48 (2 seeding races) | 3.1 |
| Tier floors; buffer | 1100, 1250, 1400, 1550, 1700; 30 | 3.2 |
| Rating per skill | 1600 per 1.00; skill 0.60 = 1000 | 3.3 |
| Form | season ±40 (rivals ±20), day ±12 | 3.3 |
| Ranked race length | `round(90 / PL)`, 3–8 laps | 3.4 |
| Season reset | 25 % toward 1100, above 1100 only | 3.6 |
| Medal check | `silver ≥ 1.005·gold`, `gold ≥ 1.005·volt` | 4.1 |
| Pace-ghost retime limit | 3 % | 4.3 |
| Ghost sampling | 10 Hz and 1 cm; 5 Hz and 4 cm above 100 s | 5.2 |
| Link cap | 1,150 bytes, 1,534 characters | 5.4 |
| Plausibility margins | speed 6 %, acceleration and braking 10 %, drain × 0.85 | 5.5 |
| Received ghosts kept | 10 | 5.7 |
| Daily points | 1000 = REF; clamp 0–1,100; −50 per place | 6.2 |
| Versus Power steps | 5 % (about 1.2 % lap time each) | 7.3 |
| Ready hold | 0.8 s | 7.1 |
| Gap marks; HUD rate | 10 m; 5 Hz | 8.3 |
| `PHOTO_T` | 0.150 s | 8.6 |

---

## 11. Stretch items (cut cleanly)

| Item | Section | What is lost if cut |
|---|---|---|
| Armed-lane indicator and the `reads` trait | 1.10.5 | Sable and Cas react to started changes only |
| Daily twists ("Full cells", "Long tow") | 6.1 | Conditions are venue and grip only |
| `look` bytes in ghost links | 5.3 | Friend ghosts use the car's default paint |
| QR code for a link (in-person sharing; needs a hand-written encoder) | 5.8 | Share and paste only |
| Versus "Grip assist" | 7.3 | Power and start delay remain |
| Versus Elimination and track rotation in a series | 7 | Race only, one track per series |
| Ranked variety: an Elimination or Duel ranked race every fifth race | 3.4 | Ranked is Race only |
| Mid-race rival callouts (text toasts such as "Roxy is out of cells") | 2 | Pre- and post-race lines only |
| Rally list with history in the Ghosts menu | 5.8 | The reply card still shows the round |
| Final-straight camera pull-back | 8.5 | Normal chase camera |

Required for v1: sections 1–3 in full, medal pace ghosts, personal-best ghosts, links with validation, receive and reply flows, Daily conditions (venue, grip), points and share text, Versus with Power and start-delay handicaps and series, and all of section 8 except the pull-back.

---

## 12. Edge cases

| Case | Rule |
|---|---|
| Pace solve cannot finish inside the grid intro | The intro is extended (the camera holds on the player's car) until all drivers are solved; a driver is never started with the initial guess |
| An AI is stuck behind a stationary car | It follows at `gMin`, pushes if it has the trait, and changes lane at the next zone (`paceRatio` 0.5 makes any other lane cheaper) |
| Two AI want the same lane on the same tick | The sim's claim order (01 §5.5) decides; the loser's request is denied and not repeated in that zone |
| An AI's lane request is denied all zone long | Dropped by the sim (01 §5.3); the AI re-evaluates at the next zone |
| AI ghost overlapping a car when its ghost timer ends | 01 §3.6's cap handles it; the AI has been following as if tangible, so overlap is rare |
| Field smaller than the roster pool, or 2-lane tracks | Fields of 4 (3 AI); ranked uses 3 opponents and `N/2 = 1.5` in the rating formula |
| Player rated above every driver | Candidates are simply the top nine; expected scores are high, gains small (3.7) |
| Player rating at the floor | 600 is the minimum; losses stop there |
| Ranked race on a generated track that fails validation | 01 §12.4 says this is a bug; the race falls back to the `layout` branch with the same `rng` |
| Month changes during a ranked race | The result belongs to the season in which it is committed (02's rule for days) |
| Ghost link for a layout the build does not have (a cut reserve layout) | `track_mismatch`; the card explains and offers the sender's time as text |
| Ghost link from another `simVer` | Playable, marked unverified, pays nothing |
| Link opened while a race is running | Not possible: links are read at boot only; "Paste challenge" is a menu action |
| Lap with a deslot becomes the personal best (first lap ever on a track) | Valid; the ghost shows the tumble; the trace uses escapes |
| Two links with the same lap | Same bytes, same id: stored once, paid once |
| Daily card opened before the REF targets are ready | The card shows "surveying track" and the Start button stays disabled (about 0.1–0.5 s) |
| Device date changes between Start and finish of a Daily | 02 §6.5: the result belongs to the day on which it is committed; the attempt count stays on the day it was started |
| Versus player lifts both thumbs for a long time | Nothing special; the car brakes to a stop and can be pushed |
| Versus with fillers on a 2-lane track | Fillers limited to 2 (field of 4) |

---

## 13. Acceptance tests

Node, headless, unless noted. Tolerances are part of the test.

| # | Test | Expected |
|---|---|---|
| 1 | REF bot against 01's reference driver, Nib L0, best lane, tracks A, B, C | within 1.0 % (model: A 18.84 s against 18.71 s) |
| 2 | REF bot, any shipped layout, 20 flying laps | peak `ρ` ≤ 1.05; stability never below 0.90; no deslot |
| 3 | Pace contract: for skills 0.50 … 1.00 in steps of 0.10, class reference cars at L0, L3, L6, every shipped layout | boost-free flying lap within 1.0 % of `Tref / (0.86 + 0.14·skill)` |
| 4 | Pace solve cost | mean ≤ 2.5 sim evaluations per driver, never more than 5 |
| 5 | Skill 1.10 on every layout, 20 laps, mistakes off | no deslot; lap within 1.0 % of target or `ρ*` at its bound |
| 6 | Mistake rates, 200 solo laps on Sawhorse Switchback, neutral personality | deslots per 10 laps: 0.6–1.2 (skill 0.50), 0.3–0.6 (0.75), 0.05–0.2 (1.00) |
| 7 | Throttle changes of any AI | never two changes closer than 6 ticks; at most 6 changes per second averaged over a lap |
| 8 | Blocking: a scripted attacker changes lane twice in every zone behind each roster driver for 20 laps | no driver makes more than one lane change in a zone while under attack; per-lap counts within `blockBudget` |
| 9 | Contact: 200 six-car races, mixed skills | no bump with closing ≥ 3 m/s caused by an AI as rear car inside a braking zone; Roxy's bumps only on straights |
| 10 | Information: instrument the driver's view | no read of another car's `cu`, `stab`, `rho`, `throttle` or `lc.dir` while `ARMED` (indicator off) |
| 11 | Determinism: same `RaceConfig` twice, and on two JavaScript engines | identical input streams for every AI car |
| 12 | Pack assist bounds | effective skill never outside `[skill − 0.08, skill + 0.04]`; zero in every forbidden context |
| 13 | Field building for all 54 career events | sizes match 02; rival present exactly in the events of 1.18; at most three cars of a model |
| 14 | Freya's duel laps (excluding lap 1 and traffic) | spread ≤ 0.15 s |
| 15 | Rating maths: the worked example of 3.1 | +24, +15, +6, −4, −14, −23 |
| 16 | Rating convergence with the statistical model of 3.5 | medians within 40 points of the table after 30 races |
| 17 | Tier buffer | a rating path 1099 → 1102 → 1085 → 1069 gives tiers 0, 1, 1, 0 |
| 18 | Season reset | 1820 → 1640, 1250 → 1213, 1090 → 1090 |
| 19 | Ranked card is a pure function | same save and date give the same track, field and deltas; `races + 1` changes them |
| 20 | Ghost codec round trip on 1,000 recorded laps (all cars, all layouts, with and without deslots) | decode(encode(x)) equal field by field; position error ≤ 3 cm at 10 Hz; lap time from the trace within 2 ms |
| 21 | Ghost size | 60 s lap ≤ 720 bytes; 30 s lap ≤ 400 bytes; never above 1,150 |
| 22 | Validation: flip any single bit of 1,000 valid payloads | every one rejected as `corrupt` or `bad_link` |
| 23 | Plausibility: real laps from every car pass; a trace scaled to be 3 % faster fails | as stated |
| 24 | Reply chain: A → B → A | `round` 0, 1, 2; `replyTo` resolves on the device that created the previous link |
| 25 | Daily: `dailyConditions` and REF targets for 365 dates on two engines | identical |
| 26 | Daily share text for each mode | matches the format of 6.4 byte for byte against fixtures |
| 27 | Versus Power handicap, REF bot in both cars | lap-time ratio 1.012 ± 0.006 per 5 % step |
| 28 | Gaps module against 01's checkpoint times | within 0.03 s at every checkpoint |
| 29 | (browser) Grid intro with 5 pace solves on a mid-range phone | solving never takes more than 6 ms of a frame; the intro is not extended beyond 6.0 s |
