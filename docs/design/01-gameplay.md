# Voltline — 01 Gameplay, physics and tracks

Domain design, v1. Deepens `00-concept.md`; does not replace it. Everything specified here lives in `src/core/*` (no DOM, no Three.js, runnable in Node) unless a section says otherwise.

The numbers in this document were checked in a throwaway Node model of exactly these rules (not in the repo). Section 16 lists the values the real `src/core` should reproduce; treat them as acceptance tests.

Relation to `02-progression.md`: that document owns cars, upgrade levels, tuning sliders, events, objectives and rewards, and states that this document wins on physics, track content and mode rules. This document takes its interfaces as given (`EffectiveStats` in, `RaceResult` out, track slots T1–T11) and says exactly what the physics does with them. Three places where this document overrides a number or an assumed feature of 02 are marked **[differs from 02]** and collected in 15.8.

---

## 0. Scope, conventions, v1 feature set

### 0.1 What this document owns

| Owns (decided here) | Consumes (decided elsewhere) |
|---|---|
| Car physics, grip, stability, deslot, lane changes, contact, drafting, boost | Car roster, upgrade levels, tuning sliders (02): arrive as `EffectiveStats` multipliers (2.1) |
| Input semantics and gesture thresholds | Screen layout, HUD art, button placement, prompt wording (UI, 02 §12) |
| Track data format, compiler rules, validation, the shipped layouts, the generator | Venue look, props, materials, camera (render) |
| Rules of the six race modes and every sim-side `RaceResult` field | Event tables, stars, medals, purses, daily and ranked wrappers (02) |
| What the sim exposes each tick, and its events | AI decision making (AI), sound design (audio) |

### 0.2 Conventions

- Units: metres, seconds, m/s, m/s². Angles are **degrees in data files, radians in maths**.
- Sim world axes: **x east, y north, z up**. Heading `θ` is measured counter-clockwise from +x. A **left turn is positive** (angle, curvature). Render maps sim `(x, y, z)` to Three.js `(x, z, −y)`.
- **Station `s`**: plan-view arc length along the track **centreline**, 0 at the start/finish line, increasing in the driving direction, wrapping at the track length `L`. Elevation does not change `s` (grades are ≤ 12 %, the error is < 0.8 % and is ignored everywhere).
- **Lateral offset `d`**: metres to the **left** of the centreline (left of the direction of travel is positive).
- **Lane index** `0` is the **leftmost** lane, `N − 1` the rightmost. `laneOffset(i) = ((N − 1)/2 − i) · LANE_W`, `LANE_W = 3.0 m`. For 3 lanes: `+3, 0, −3`. A flick to the right increases the lane index. (02 numbers lanes 1..N for players; lane `k` there is index `k − 1` here.)
- `κ` = signed centreline curvature in 1/m (positive = left turn). Lane curvature is `κ / (1 − d·κ)`: on a left turn the left lane (d > 0) has the smaller radius `R − d`.
- **cu** = charge unit of the boost meter. One **cell** = 25 cu. Every car's meter holds 3 cells.
- A car is **tangible** when it is slotted and not ghosted (3.6). Only tangible cars collide, draft or block lane changes.
- Constants are written in `CAPS` and collected in section 17.
- Car body for all sim purposes: length `CAR_LEN = 4.0 m`, width `CAR_WID = 1.8 m`. The sim position is the **car centre**. The guide (visual pivot of the slide) is `GUIDE_FWD = 1.4 m` ahead of the centre.
- Car names (Nib, Filament, Glint, Arclight, Nullpoint) and "L0…L6" (uniform upgrade level) are those of 02 §3–4.

### 0.3 Feature set decision

| Feature | Release | Where |
|---|---|---|
| Banked curves (−10° … +30°) | **v1** | 4.1 |
| Elevation: hills, crests (car goes light), dips | **v1** | 4.2 |
| Bridges / overpasses, figure-8 layouts, stacked decks (helix) | **v1** | 9.5 |
| Chicanes, hairpins, esses, doglegs | **v1** (pure geometry, no special rule) | 9.1 |
| Lane-change zones | **v1** | 5 |
| Charge strips (one lane) | **v1** | 4.4 |
| Slick patches (one lane), including the two-lane "pinch" | **v1** | 4.3 |
| Venue-wide grip multiplier (`trackGrip`) | **v1** | 4.3 |
| 2-, 3- and 4-lane tracks (lane count constant per track) | **v1** | 9.2 |
| Reverse and mirrored variants of a layout | **v1** | 9.9 |
| Squeeze sections (lanes merge) | (stretch) **[differs from 02]** | 18 |
| Jumps with a minimum-speed gate | (stretch) **[differs from 02]** | 18 |
| Tunnels | (stretch) — cosmetic flag only, no sim effect | 18 |
| Outer lanes banked steeper than inner lanes | (stretch) | 18 |
| Same-level crossings | never | — |

Why this cut: every v1 item is either pure geometry or a per-sample multiplier on grip or charge, so the sim stays one-dimensional per car. Squeezes and jumps need new car states and new failure cases; section 11 gives the v1 stand-in for each track that 02 expected to use them.

---

## 1. Simulation frame

### 1.1 Timestep and loop

- Fixed step `DT = 1/120 s`. Why 120 Hz: at 90 m/s a car moves 0.75 m per step, finer than the 1 m track tables and the 4 m car, so contacts and feature edges never tunnel; cost for 6 cars is negligible.
- The host accumulates real time and runs whole steps; at 60 fps that is 2 steps per frame. `MAX_STEPS_PER_FRAME = 6`. If more time is owed after 6 steps, the remainder is **discarded** (the game slows down, it never spirals). All timing shown to the player is sim time, so a slow frame never changes a lap time.
- Render interpolates between the previous and current snapshot with the leftover fraction. Render never writes sim state.
- The sim pauses (no steps) when the page is hidden or the pause menu is open.
- Headless fast-forward (Node and browser) is the same `step()` called in a loop with scripted inputs; nothing in `src/core` depends on wall-clock time.

### 1.2 Determinism rules

02 needs identical results across browsers for the same seed and inputs (reference laps and daily thresholds are computed on the device). Therefore:

1. No `Math.random` in `src/core`. One seeded PRNG, `mulberry32(seed)`, with separate instances for track generation and for race setup.
2. **No `Math.sin, cos, tan, atan, atan2, pow, exp, log` in `src/core`.** They are not bit-identical across JavaScript engines. `src/core/dmath` provides `dsin, dcos, dtan` built only from `+ − × ÷` (range reduction to [−π/4, π/4] plus fixed-coefficient polynomials). `Math.sqrt`, `Math.abs`, `Math.floor`, `Math.min/max`, `Math.imul` are exact and allowed. With this rule the whole sim, the track compiler and the generator are bit-reproducible.
3. Shuffles use Fisher–Yates. Never `Array.sort` with a random comparator (engine dependent).
4. Cars are always processed in **ascending car index**; where order matters across cars (contacts, lane claims) the order is stated explicitly below.
5. Reads of *other* cars inside a tick use the state from the **end of the previous tick** (double buffer), except contact resolution (6.1) which works on current positions.
6. Ghosts are recorded traces, not input replays (15.6), so a ghost link does not depend on any of the above.

### 1.3 State machines

Race:

```
GRID --(config loaded)--> COUNTDOWN (3.0 s: lights at -3, -2, -1) --(t = 0, "GO")--> RUNNING
RUNNING --(first car meets the mode's end condition)--> FINISHING --(13.1 end rule)--> DONE
```

Car:

```
GRID -> RACING <-> DESLOTTED (1.8 s) ; re-slot returns to RACING with ghost = true
RACING -> FINISHED     (met the mode's finish condition; becomes intangible 1.0 s later, auto-brakes to 15 m/s)
RACING -> ELIMINATED   (Elimination mode; intangible at once, brakes to 0, removed after 1.5 s)
```

### 1.4 Tick order

Each step, in this order:

1. **Inputs.** For every car read `CarInput` (2.4). Update launch state, motor and brake ramps (2.5), boost firing and burst timer (7.3), lane-change state machine (5.3) including starting a change.
2. **Environment.** For every racing car sample the track at its `(s, d)`: `κ_phys`, bank, vertical curvature, grade, surface flags (9.7). Compute load factor, `a_max`, `ρ` (3.1) and draft factor (6.3, from last tick's positions).
3. **Longitudinal.** Compute acceleration (2.6), integrate `v` then `p` and `d` (2.7).
4. **Stability, slide, charge.** Update stability `S` (3.2), slide angle `φ` (3.3), boost charge from edge, draft and strips (7.2).
5. **Contacts.** Resolve same-lane contacts (6.1) and lane-change side rubs (5.5).
6. **Deslot / re-slot.** Any car with `S ≤ 0` deslots (3.5). Advance deslot timers; re-slot when due (3.6). Update ghost flags.
7. **Progress.** Line crossings, sector and checkpoint times, clean-lap bonus, overtake detection (13.2).
8. **Mode rules.** Elimination, edge scoring, overtake-rush traffic, end conditions (13).
9. **Emit** events for this tick (15.4), increment the tick counter.

---

## 2. Car model along a lane

### 2.1 Baseline and stat interface

Meta hands the sim one `EffectiveStats` per car (02 §1.6): dimensionless multipliers where **1.00 = a stock Nib with neutral tuning**. The physics baseline constants are that car. The adapter below is the complete definition of what each multiplier does.

```
accel     = BASE_ACCEL    * motor / mass             // BASE_ACCEL    = 24.0 m/s^2   motor thrust at standstill
vTop      = BASE_VTOP     * topSpeed                 // BASE_VTOP     = 46.0 m/s     top speed, flat, no draft, no boost
grip      = BASE_GRIP     * grip                     // BASE_GRIP     = 24.0 m/s^2   lateral limit, flat dry track, normal load
brake     = BASE_BRAKE    * braking                  // BASE_BRAKE    = 26.0 m/s^2   full brake (drag comes on top)
stabMax   = BASE_STAB     * stability                // BASE_STAB     = 1.00         stability capacity
stabRec   = BASE_STAB_REC * stabilityRecovery        // BASE_STAB_REC = 0.50 /s      recovery when planted
boostDur  = BASE_BOOST_DUR* boostCap                 // BASE_BOOST_DUR= 1.20 s       burst length per cell
chargeMul = boostCharge                              // multiplies every boost charge source (7.2)
mass      = contactMass                              // used only in contacts (6.1)
```

Decisions inside the adapter:

- `boostCap` lengthens **each burst**; the meter itself is always 75 cu = 3 cells for every car. Full-meter boost time is therefore `3 × 1.2 s × boostCap`, which is the "seconds of boost from a full meter" 02 asks for, and the HUD always shows three cells. Why not more cells: a capacity of 1.06 × 3 cells is not a whole number of cells.
- `mass` in `EffectiveStats` only divides thrust; `contactMass` only enters contacts. Braking and grip do not depend on mass.
- Not part of the interface, the same for every car: boost thrust multiplier `BOOST_POW = 1.6`, brake build-up time `BRAKE_RAMP = 0.20 s`, magnet share of grip `MAG_SHARE = 0.45`, aero coefficient `AERO = 0.0016 /m`.

The resulting internal `CarStats` (what `src/core` works with):

```json
{ "accel": 24.0, "vTop": 46.0, "grip": 24.0, "brake": 26.0,
  "stabMax": 1.0, "stabRec": 0.5, "boostDur": 1.2, "chargeMul": 1.0, "mass": 1.0 }
```

Range the sim must accept, and the range 02's roster × upgrade levels × tuning actually produces (with the gear correction of 2.9):

| stat | unit | baseline (Nib L0) | produced by 02's tables | sim accepts |
|---|---|---|---|---|
| accel | m/s² | 24.0 | 19.2 … 80.4 | 18 … 85 |
| vTop | m/s | 46.0 | 39.9 … 90.9 | 38 … 95 |
| grip | m/s² | 24.0 | 21.4 … 45.6 | 20 … 48 |
| brake | m/s² | 26.0 | 24.4 … 50.7 | 22 … 55 |
| stabMax | – | 1.00 | 0.90 … 1.52 | 0.8 … 1.7 |
| stabRec | 1/s | 0.50 | 0.50 … 0.65 | 0.4 … 0.8 |
| boostDur | s | 1.20 | 1.08 … 2.37 | 1.0 … 2.5 |
| chargeMul | – | 1.00 | 0.88 … 1.39 | 0.8 … 1.5 |
| mass (contact) | – | 1.00 | 0.82 … 1.25 | 0.8 … 1.3 |

Validity rule asserted at race start: `DRAG_ROLL + 0.06·accel + AERO·vTop² ≤ 0.6·accel` (the motor model in 2.2 needs it). Across everything 02 can produce the left side is 17–36 % of `accel`.

### 2.2 Derived values (once, at race start)

```
c0        = DRAG_ROLL + MAG_DRAG * accel                  // constant drag, m/s^2;  DRAG_ROLL = 1.0, MAG_DRAG = 0.06
vFree     = vTop / (1 - (c0 + AERO*vTop^2) / accel)       // motor free speed that makes the car top out at exactly vTop
vTopB     = BOOST_TOP * vTop                              // BOOST_TOP = 1.15
vFreeB    = vTopB / (1 - (c0 + AERO*vTopB^2) / (accel*BOOST_POW))     // free speed during a burst
motorRamp = MOTOR_RAMP * clamp(accel / 30, 1, 2.5)        // MOTOR_RAMP = 0.09 s  -> 0.09 .. 0.225 s
```

`motorRamp` grows with thrust so that a short tap adds about the same *fraction* of corner speed in every class (2.5). Why: the strongest cars have 2.8× the baseline thrust; with a fixed 0.09 s ramp a 100 ms tap moved them by more than the whole edge zone.

Reference cars used for every balance number in this document (absolute values through the adapter):

| | Nib L0 (class C reference, the baseline) | Nib L6 | Filament L3 (B reference) | Glint L3 (A reference) | Arclight L3 (S reference) | Nullpoint L6 (fastest) |
|---|---|---|---|---|---|---|
| accel | 24.0 | 34.2 | 35.0 | 43.0 | 55.9 | 61.8 |
| vTop | 46.0 | 51.5 | 56.6 | 67.3 | 72.2 | 82.4 |
| grip | 24.0 | 27.6 | 29.4 | 32.8 | 40.2 | 40.3 |
| brake | 26.0 | 33.8 | 33.5 | 37.1 | 44.8 | 47.3 |
| stabMax | 1.00 | 1.36 | 1.18 | 1.12 | 1.06 | 1.36 |
| stabRec | 0.50 | 0.65 | 0.575 | 0.575 | 0.575 | 0.65 |
| boostDur | 1.20 | 1.63 | 1.56 | 1.70 | 1.63 | 2.37 |
| c0 | 2.44 | 3.05 | 3.10 | 3.58 | 4.36 | 4.71 |
| vFree | 60.7 | 65.5 | 73.9 | 89.9 | 93.3 | 110.2 |
| motorRamp | 0.090 | 0.102 | 0.105 | 0.129 | 0.168 | 0.185 |
| boosted top speed | 52.9 | 59.2 | 65.0 | 77.4 | 83.0 | 94.8 |
| top speed in full draft | 49.6 | 55.0 | 61.1 | 73.4 | 78.0 | 90.2 |

### 2.3 State variables (per car)

| name | type | meaning |
|---|---|---|
| `p` | float | unwrapped progress in metres of station; starts negative on the grid; `s = p mod L`; laps completed = `floor(p / L)` for `p ≥ 0` |
| `lane` | int | logical lane (switches to the target lane at half-way through a change) |
| `d` | float | lateral offset, metres |
| `v` | float ≥ 0 | speed along the lane, m/s |
| `motor` | 0..1 | motor ramp level |
| `brakeLvl` | 0..1 | brake ramp level |
| `tRel` | s | time since throttle was released |
| `S` | 0..stabMax | stability buffer |
| `phi` | deg, signed | slide angle of the body about the guide (positive = nose to the left) |
| `cu` | 0..75 | boost meter |
| `boostT` | s | remaining burst time |
| `lc` | struct | lane-change state: `state, dir, count, from, to, s0, queued, changesThisZone` (5.3) |
| `mode` | enum | `GRID, RACING, DESLOTTED, FINISHED, ELIMINATED` |
| `ghost` | bool | intangible after a re-slot |
| `deslotT`, `ghostT` | s | timers |
| `launch` | enum + timer | `NONE, HELD, PERFECT, NORMAL` (2.5) |
| bookkeeping | | lap times, sector times, `lapClean`, counters for results (15.5) |

Derived every tick and exposed in the snapshot: `rho`, `edge`, `over`, `load`, `draft`, `aLong` (15.3).

### 2.4 Inputs (per car, per tick)

```json
{ "throttle": true, "lane": 0, "boost": false }
```

- `throttle`: level. `true` = full power, `false` = brake. There is no coasting state.
- `lane`: `-1`, `0` or `+1`. An **edge event**: non-zero for exactly one tick per request.
- `boost`: edge event, `true` for exactly one tick per request.

Human input (section 8), AI drivers and traffic all produce exactly this struct and nothing else. The sim has no other way to move a car, and no hook that changes one car's physics relative to another's. Any catch-up assist must be implemented by the AI as how well it drives.

### 2.5 Control ramps and launch

Binary input is softened so that short taps trim speed and long releases brake hard. Per tick:

```
if throttle:
    motor    = min(1, motor + DT / motorRamp)
    brakeLvl = max(0, brakeLvl - DT / BRAKE_RAMP)       // brake bleeds off at the rate it builds
    tRel     = 0
else:
    motor    = 0                                         // power cuts instantly
    tRel    += DT
    if tRel > BRAKE_DELAY: brakeLvl = min(1, brakeLvl + DT / BRAKE_RAMP)   // BRAKE_DELAY = 0.05 s, BRAKE_RAMP = 0.20 s
```

Consequences: a 100 ms lift costs roughly 1 m/s; a release reaches full braking 0.25 s after the thumb leaves. For up to 0.2 s after re-pressing, a fading brake and a rising motor overlap; that is intended (smooths feathering). A 100 ms tap adds 0.8 m/s to the Nib at corner speed (3.8 % of 22 m/s) and 1.2 m/s to an Arclight L6 (3.8 % of 30 m/s).

Playability check with a driver model that may change the throttle at most once every 120 ms (about 4 taps per second): it completes laps on all three example tracks without a deslot in the slowest and the two fastest reference cars, 0.2–0.5 s per lap slower than a perfect controller (Nib: 18.90 vs 18.71 s, 23.10 vs 22.86 s, 28.35 vs 28.01 s; Nullpoint L6: 13.47 vs 13.09 s, 16.66 vs 16.27 s, 20.04 vs 19.66 s).

Launch (first throttle application of the race). `launchMul` multiplies `accel` (thrust only) for a short time:

| case | condition | effect |
|---|---|---|
| `HELD` | throttle already `true` on the GO tick | `launchMul = 0.85` for 0.6 s (wheelspin) |
| `PERFECT` | throttle goes `false → true` between GO and GO + 0.20 s | `launchMul = 1.20` for 0.8 s, and +10 cu |
| `NORMAL` | throttle first applied later than GO + 0.20 s | no change |

Before GO the car cannot move whatever the input. There is no jump-start penalty beyond `HELD`.

### 2.6 Longitudinal equation

```
A   = accel * (boosting ? BOOST_POW : 1) * launchMul
VF  = boosting ? vFreeB : vFree
a   =  motor * A * max(0, 1 - v / VF)                           // motor: full thrust at rest, falling linearly with speed
     - brakeLvl * brake                                         // dynamic brake
     - ( c0 + AERO * v^2 * (1 - DRAFT_AERO * draft) )           // constant drag + aero (draft, 6.3)
     - scrub(phi)                                               // slide speed loss (3.3)
     - G * grade / sqrt(1 + grade^2)                            // gravity along the slope, G = 9.81
v   = max(0, v + a * DT)                                        // cars never roll backwards
```

`boosting` means `boostT > 0`. `draft` is 0..1. `grade` is dz/ds at the car.

### 2.7 Kinematics

```
p += v * DT / (1 - d * κ_geom(s))        // station advances faster on an inside lane, slower on an outside lane
s  = p mod L
d  = lane offset, or the lane-change curve of 5.4 while changing
```

`κ_geom` (the true piecewise-constant curvature) is used for motion so the car's world speed is exactly `v`. Grip uses the smoothed `κ_phys` (3.1). World pose for render: 9.7.

### 2.8 Straight-line reference numbers

From a standing start on a flat straight, full throttle, `NORMAL` launch:

| | 0–20 m/s | 0–40 m/s | 90 % of vTop reached at | speed after 100 m | speed after 150 m | brake vTop → 20 m/s |
|---|---|---|---|---|---|---|
| Nib L0 | 1.22 s | 4.03 s | 4.5 s / 124 m | 39.7 | 42.7 | 0.98 s / 34 m |
| Nib L6 | 0.84 s | 2.38 s | 3.6 s / 109 m | 45.7 | 48.7 | 0.93 s / 35 m |
| Filament L3 | 0.81 s | 2.09 s | 3.8 s / 127 m | 48.6 | 52.4 | 1.06 s / 42 m |
| Glint L3 | 0.65 s | 1.52 s | 3.6 s / 143 m | 56.3 | 61.1 | 1.19 s / 54 m |
| Arclight L3 | 0.53 s | 1.17 s | 3.0 s / 127 m | 62.0 | 66.8 | 1.11 s / 53 m |
| Nullpoint L6 | 0.49 s | 1.01 s | 3.1 s / 147 m | 68.4 | 74.5 | 1.22 s / 64 m |

More Nib braking (from release, including the delay and ramp): 46 → 0 in 1.68 s / 40 m; 40 → 18 in 0.87 s / 26 m; 30 → 22 in 0.40 s / 11 m.

Braking-distance estimate for HUD brake markers and AI (within 5 % of the sim, on the safe side):

```
brakeDist(v0, v1) = v0 * (BRAKE_DELAY + BRAKE_RAMP/2) + (v0^2 - v1^2) / ( 2 * (brake + c0 + AERO * ((v0+v1)/2)^2) )
```

### 2.9 Upgrades and tuning: what 02's tables do in this physics

Upgrade span (02 §4.1), expressed in physical terms for the Nib:

| | L0 | L3 | L6 |
|---|---|---|---|
| accel (m/s²) | 24.0 | 28.7 | 34.2 |
| vTop (m/s) | 46.0 | 48.8 | 51.5 |
| grip (m/s²) | 24.0 | 25.8 | 27.6 |
| brake (m/s²) | 26.0 | 29.9 | 33.8 |
| stabMax / stabRec | 1.00 / 0.50 | 1.18 / 0.575 | 1.36 / 0.65 |
| boostDur (s) / chargeMul | 1.20 / 1.00 | 1.42 / 1.12 | 1.63 / 1.24 |
| flying lap, tracks A / B / C of section 10 | 18.71 / 22.86 / 28.01 | 17.78 / 21.77 / 26.64 | 16.92 / 20.70 / 25.38 |

So a fully upgraded car is about **9.5 % faster per lap** than stock (about 1.6 % per uniform level), and the three class C cars at L0 are within 2.5 % of each other on all three tracks (sidegrades, as 02 intends). Class steps at the reference levels: C → B −13 %, B → A −8 %, A → S −9 % lap time.

Tuning arrives already folded into the multipliers; the physics has no tuning inputs. Measured lap-time effect at the slider extremes (seconds, negative = faster; "fast oval" = two 250–300 m straights joined by banked r 60 curves; "twisty" = generated tracks with a corner every 80 m):

**Gear ratio [differs from 02].** 02 §5.1 uses `gearAccel = 1 − 0.040 g`, `gearTop = 1 + 0.025 g`. In this physics short gearing is then slower on **every** track measured, for every reference car (g = −4: +0.26 … +1.15 s per lap for the Nib, +0.08 … +0.47 s for the Nullpoint), so the slider has only one useful direction. **Use `gearTop = 1 + 0.010 g`** (acceleration term unchanged). Result with 0.010:

| | g = −4 (short) | g = +4 (tall) |
|---|---|---|
| Nib L0, fast oval (22.3 s) | +0.35 | −0.29 |
| Nib L0, twisty (26–29 s) | −0.17 | +0.19 … +0.35 |
| Filament L3, fast oval / twisty | +0.26 / −0.08 … −0.21 | −0.18 / +0.17 … +0.31 |
| Glint L3, fast oval / twisty | +0.17 / −0.12 … −0.18 | −0.10 / +0.16 … +0.29 |
| Nullpoint L6, fast oval / twisty | +0.10 / −0.07 … −0.13 | −0.06 / +0.21 … +0.27 |
| any car, tracks A / B / C | 0.00 … −0.08 | +0.09 … +0.19 |

**Magnet strength** (02 §5.2, unchanged: grip ±1.5 %, top speed ∓1.5 %, acceleration ∓1 %, charge ∓3 % per step):

| | m = −4 (weak) | m = +4 (strong) |
|---|---|---|
| Nib L0, fast oval | −0.30 | +0.34 |
| Nib L0, tracks A / B / C | −0.05 … +0.07 | +0.01 … +0.20 |
| Glint L3, fast oval / B, C, twisty | −0.10 / +0.09 … +0.14 | +0.18 / +0.02 … −0.12 |
| Nullpoint L6, fast oval / B, C, twisty | −0.04 / +0.12 … +0.17 | +0.11 / −0.05 … −0.12 |

Reading: both sliders are worth roughly 1 % of a lap when matched to the track and cost about the same when mismatched. For class C the strong magnet is close to neutral on technical tracks (it is the safe setup, not the fast one); from class B up it is a real gain there.

---

## 3. Grip, the edge, stability, slide, deslot

### 3.1 Grip limit and the load ratio ρ

```
κ_phys   = smoothed centreline curvature at s (9.7: 8 m moving average, so a corner "arrives" over 8 m)
κ_lane   = κ_phys / (1 - d * κ_phys)
load     = clamp(1 + v^2 * κ_v / G, LOAD_MIN, LOAD_MAX)          // κ_v = d²z/ds², negative on a crest;  LOAD_MIN 0.2, LOAD_MAX 1.8
a_max    = grip * trackGrip * surfaceGrip * (MAG_SHARE + (1 - MAG_SHARE) * load)
a_bank   = BANK_GAIN * G * tanBank * sign(κ_phys)      // BANK_GAIN = 1.5. tanBank is the signed table of 9.7: positive = left side low,
                                                       // so it helps a left turn (+) and hurts a right turn (−)
ρ        = v^2 * |κ_lane| / max(0.5 * a_max, a_max + a_bank)
```

Zones:

| zone | condition | what happens |
|---|---|---|
| Planted | `ρ < EDGE_LO` (0.85) | nothing; stability recovers at full rate |
| **Edge** | `0.85 ≤ ρ ≤ 1.0` | tail steps out up to 10°, sparks, boost charges, tiny speed loss; stability recovery slows to zero at 1.0 |
| Over | `ρ > 1.0` | stability drains; slide grows; real speed loss |

Exposed helpers: `edge = clamp((ρ − 0.85) / 0.15, 0, 1)`, `over = clamp((ρ − 1) / 0.5, 0, 1)`.

Because `ρ ∝ v²`, the edge zone is the top **7.8 %** of cornering speed (`√0.85 = 0.922`).

Flat-track limit speeds `√(grip · R)` in m/s, for lane radius R:

| grip | R 7 | R 10 | R 14 | R 20 | R 30 | R 40 | R 60 |
|---|---|---|---|---|---|---|---|
| 24 (Nib L0) | 13.0 | 15.5 | 18.3 | 21.9 | 26.8 | 31.0 | 37.9 |
| 30 (class B) | 14.5 | 17.3 | 20.5 | 24.5 | 30.0 | 34.6 | 42.4 |
| 40 (class S) | 16.7 | 20.0 | 23.7 | 28.3 | 34.6 | 40.0 | 49.0 |

Top speed grows 1.8× from the baseline to the fastest car while corner speed grows 1.3×: that is what makes the high classes hard, with no hidden rule.

Limit-speed helper for AI and HUD (target ratio `ρ*`, load not clamped): `v² = ρ*·(grip' + a_bank) / (|κ_lane| − ρ*·grip'·(1 − MAG_SHARE)·κ_v / G)` with `grip' = grip·trackGrip·surfaceGrip`; if the denominator is ≤ 0 the corner is not limiting.

### 3.2 Stability buffer

```
if ρ > 1:
    o = ρ - 1
    S -= (DRAIN_1 * o + DRAIN_2 * o^2) * stabDrainScale * DT        // DRAIN_1 = 5.5, DRAIN_2 = 7.0 ; stabDrainScale = 1 except in the shakedown (14.1)
else:
    S  = min(stabMax, S + stabRec * clamp((1 - ρ) / 0.15, 0, 1) * DT)
if load < 0.35: no recovery this tick (car is floating over a crest)
```

Time from a full buffer of 1.0 to deslot at constant ρ:

| ρ | speed over the limit | drain per second | time to deslot |
|---|---|---|---|
| 1.02 | 1.0 % | 0.11 | 8.9 s |
| 1.05 | 2.5 % | 0.29 | 3.4 s |
| 1.10 | 4.9 % | 0.62 | 1.6 s |
| 1.20 | 9.5 % | 1.38 | 0.72 s |
| 1.30 | 14 % | 2.28 | 0.44 s |
| 1.50 | 22 % | 4.50 | 0.22 s |
| 2.00 | 41 % | 12.5 | 0.08 s |

Reading: a 90° r 20 corner takes about 1.4 s, so 5 % too fast just survives it and 10 % too fast does not; a hairpin forgives half as much. From empty, a planted car is back to full in `stabMax / stabRec` = 2.0 s (Nib L0).

The buffer is a resource experts spend on purpose. The reference driver (15.7) at a target of ρ = 1.04 instead of 0.96 gains 0.3–0.6 s per lap on the example tracks and bottoms out at 60–75 % stability. Pushing to 1.08 gains only another 0.1 s and bottoms out at 17–49 %. At 1.10 it deslots on one of the three tracks, at 1.15 on all three.

### 3.3 Slide angle (sim state, drives visuals and costs speed)

```
target = PHI_EDGE * edge + PHI_OVER * over + (ρ > 0.85 ? PHI_STAB * (1 - S / stabMax) : 0)     // 10°, 20°, 25°  -> max 55°
rate   = target > |phi| ? PHI_RISE : PHI_FALL                                                    // 10 /s out, 6 /s back
|phi| += (target - |phi|) * min(1, rate * DT)
sign(phi) = sign(κ_phys)          // nose points into the turn, tail swings to the outside; through a chicane it passes through 0
scrub(phi) = SCRUB_LO * min(|phi|, 10) + SCRUB_HI * max(0, |phi| - 10)                           // 0.10 and 0.30 m/s² per degree
```

| situation | slide angle | speed loss |
|---|---|---|
| ρ = 0.95, full stability | 6.7° | 0.7 m/s² |
| ρ = 1.0, full stability | 10° | 1.0 m/s² |
| ρ = 1.1, stability 100 % → 50 % | 14° → 26.5° | 2.2 → 6.0 m/s² |
| ρ = 1.3, stability 20 % | 42° | 10.6 m/s² |
| maximum | 55° | 14.5 m/s² |

Design intent: on the edge the cost (≤ 1 m/s²) is far below available thrust (about 15 m/s² at corner speeds for the Nib), so riding the edge is the fastest way round. Over the limit the slide scrubs speed but **less than full throttle adds**, so holding the throttle never self-corrects: the player has to lift. Lifting while sliding stacks brake + drag + scrub, so a prompt lift always catches a small overshoot.

Render: rotate the body by `phi` about the guide point. A contact adds a kick to `phi` (6.1).

### 3.4 Deslot conditions

A racing car deslots on the tick where `S ≤ 0`. There is no other deslot condition in v1. `S` can reach 0 by overspeed (3.2), by contact hits (6.1) or a side rub (5.5).

### 3.5 Deslot

On the deslot tick:

- `mode = DESLOTTED`, `deslotT = 0`. The car is removed from the lane **immediately** (no collisions, no drafting, does not block lane changes).
- Record the re-slot point: station = `s` on this tick; lane = current lane, or while changing lanes the target lane if the change is at least half done, else the origin lane.
- Emit `deslot` with world position, speed, `v / vTop`, tangent, outward side (`−sign(κ_phys)`, or the side away from the other car for a contact on a straight), cause (`grip` or `bump`), and the other car's id for a bump. Render plays the 3D tumble from that; the sim does not simulate the flight.
- Any active burst ends (`boostT = 0`). The meter is **not** reduced. The current lap is no longer clean. Armed lane requests are cleared.

### 3.6 Penalty and re-slot

- `DESLOT_TIME = 1.8 s` from the deslot tick to being back on the track. `rules.deslotTime` overrides it (shakedown only, 14.1). Render starts the drop-in animation 0.4 s before the end.
- Re-slot: `v = 0`, `S = stabMax`, `phi = 0`, `motor = brakeLvl = 0`, `d` = lane offset, `ghost = true`, `ghostT = 0`. If the throttle is held the car launches at once.
- If another tangible car's centre is within 6 m of the re-slot point in that lane at the due time, wait (re-check every tick) up to 1.0 s extra, then re-slot regardless.
- **Ghost**: intangible, drawn translucent. Ends when `ghostT ≥ GHOST_MIN` (1.2 s) **and** no tangible car's body overlaps it (lateral gap < 1.7 m and lane distance < `CAR_LEN + 1`). Hard cap 5 s: then the car further back is moved to `CAR_LEN + 1` m behind the other and the ghost ends.
- A ghost may drive, charge from edge and strips, change lanes and fire boost. It gives and takes no draft and is ignored by other cars' lane-change checks.
- Total cost measured with the reference driver on example track B: **2.3–2.5 s** for a deslot in a corner, 3.3 s on a fast straight (one deslot ≈ 10 % of a lap, 2–3 % of a race).

---

## 4. Banking, crests, surfaces, strips

### 4.1 Banking

- Authored per curve piece as `bank` in degrees, **positive = tilted toward the inside of that curve** (helpful), negative = off-camber. Range `−10 … +30`. Only on curves with `r ≥ 20`. Off-camber (negative) values only on tracks of difficulty 4 or higher.
- The compiler converts to a signed roll, smooths it with a 12 m moving average across piece joints (so bank ramps in over 12 m centred on the joint), and stores `tanBank` per sample.
- Effect: `a_bank = 1.5 · 9.81 · tan(bank)` added to the lateral limit. Uniform across lanes in v1.

| bank | a_bank | limit speed on r 40 for the Nib (flat: 31.0) |
|---|---|---|
| 10° | 2.6 m/s² | 32.6 |
| 20° | 5.4 m/s² | 34.3 |
| 30° | 8.5 m/s² | 36.1 |
| −10° | −2.6 m/s² | 29.3 |

- Banking on a straight has no physical effect. Bank must be 0 inside lane-change zones and ≤ 10° wherever two decks overlap in plan (9.5).

### 4.2 Elevation, crests and dips

- Elevation is a smooth height profile `z(s)` from keys (9.4). The sim uses its slope `grade` (gravity term, 2.6) and its second derivative `κ_v` (load, 3.1).
- **Crest** (`κ_v < 0`): the car goes light, `load < 1`, the tire share of grip shrinks; the magnet share does not. **Dip** (`κ_v > 0`): load and grip rise, up to `LOAD_MAX`.
- Grip multiplier is `0.45 + 0.55·load`:

| κ_v (1/m) | speed | load | grip multiplier |
|---|---|---|---|
| −0.004 | 20 m/s | 0.84 | 0.91 |
| −0.004 | 40 m/s | 0.35 | 0.64 |
| −0.009 | 18 m/s | 0.70 | 0.84 |
| −0.009 | 30 m/s | 0.20 (clamped) | 0.56 |
| +0.009 | 18 m/s | 1.30 | 1.16 |

- Worst case is therefore grip × 0.56: a crest never throws a car off by itself, it shrinks the limit for a curve that is under it.
- Flags: `light = load < 0.7` (render lifts the car on its guide, audio thins the tyre noise); `load < 0.35` pauses stability recovery.
- The compiler auto-creates a `crest` hazard marker wherever `κ_v < −0.004` overlaps `|κ_phys| > 0.01` (for HUD signage and AI).
- Authoring limits: `|grade| ≤ 0.12`, `−0.012 ≤ κ_v ≤ +0.020`.

### 4.3 Surface grip

- `trackGrip` (whole track, default 1.0, range 0.80–1.0): venue character, for example the ice cave at 0.90.
- **Slick patch** feature: one lane, a station range of 15–40 m, `surfaceGrip = SLICK_GRIP = 0.70` inside (limit speed × 0.84). Hard edges. Venues reskin it (oil, coolant, sand, black ice); the rule is the same.
- Placement rules: never in every lane at the same station (there is always a clean lane); not within 40 m after the start line; at most one per lane per corner; not overlapping a charge strip.
- **Pinch**: slick patches in all lanes but one over the same 25–35 m. It is the v1 stand-in for a squeeze section: the field funnels toward the clean lane or pays 16 % of corner speed.

### 4.4 Charge strips

- One lane, a station range of 30–60 m. While a slotted car's centre is on it the meter gains `STRIP_RATE = 0.3 cu` per metre **travelled along the lane** (a 50 m strip = 15 cu), times `chargeMul`, unless a burst is active.
- 1–3 strips per track, at most 150 m in total. Placement intent: on the lane that is otherwise the slow choice for that section (outside of a hairpin, the long way round), so the meter pays for taking it.

---

## 5. Lane changes

### 5.1 Zones

A lane-change zone is a station range `[z0, z1]` on straight track. It is drawn with **dashed** lane dividers and chevrons; everywhere else dividers are solid. Lane changes can only **start** inside a zone and always **finish** inside it.

Placement rules (the compiler validates them; `"zones": "auto"`, the default, applies them):

- Only where `κ_geom = 0` and bank = 0.
- `z0` is at least `ZONE_LEAD_IN = 10 m` after the end of the previous curve (20 m after the start line on the first straight). `z1` is at least `ZONE_LEAD_OUT = 15 m` before the start of the next curve, so every car is settled in a lane before turn-in.
- Length `z1 − z0 ≥ ZONE_MIN = 40 m` (room for two consecutive changes). So a straight needs ≥ 65 m to hold a zone. The auto rule gives **every** straight run of ≥ 65 m the zone `[10, length − 15]` (consecutive straight pieces count as one run).
- No zone on the grid (the last piece) and none across the start line.
- Every track has ≥ 2 zones. Hand-built tracks should aim for one per 350 m (the three examples have one per 216–341 m).

### 5.2 Arming

A lane request is remembered ("armed") until it happens, is cancelled, or is refused:

- Input `lane = ±1` while idle: if there is no lane on that side, refuse at once (event `laneDenied`, reason `edge`). Otherwise arm one change in that direction.
- A second input in the **same** direction while armed arms a double change (`count = 2`) if two lanes exist on that side. `count` never exceeds 2.
- An input in the **opposite** direction while armed reduces `count` by one; at zero the request is cancelled (event `laneCancel`). It does not arm the opposite direction.
- There is no time limit on an armed request: players arm on corner exit and the change happens at the next zone.
- Armed requests are cleared on deslot.

### 5.3 State machine

```
IDLE --lane input--> ARMED(dir, count)
ARMED --(car inside start window [z0, z1 - LC_LEN], target clear, changesThisZone < 2)--> CHANGING(from, to, s0)
ARMED --(car passes z1 - LC_LEN having been blocked for the whole window)--> IDLE   + event laneDenied(reason "blocked")
CHANGING --(progress reaches 1)--> IDLE, or ARMED again if count/queue remains
CHANGING --(side-rub condition, 5.5)--> ABORTING --(back in origin lane)--> IDLE
```

- `LC_LEN = 18 m`. The start window is `[z0, z1 − LC_LEN]`.
- A request armed while the car is **already past** the start window of the current zone is not refused; it simply waits for the next zone.
- A request that was armed before or inside a start window and could not start anywhere in it (target never clear) is dropped at the end of that window. Why: an intent that is one corner old would fire as a surprise at the next zone.
- `LC_MAX_PER_ZONE = 2` started changes per car per zone (stops weaving on long straights).
- Input during `CHANGING`: stored as `queued` (latest wins); when the change completes it becomes a normal armed request and may start immediately if the window still has room.

### 5.4 Execution geometry and duration

The change is a fixed-length curve in **distance**, like a switch rail:

```
u  = (s - s0) / LC_LEN                    // 0..1, s0 = station where the change started
q  = 6u^5 - 15u^4 + 10u^3                 // quintic ease
d  = d_from + (d_to - d_from) * q
slope = (d_to - d_from) * (30u^4 - 60u^3 + 30u^2) / LC_LEN        // lateral metres per metre; render turns the body by atan(slope), max 17.4°
lane (logical) = to   once u ≥ 0.5
```

- Duration = 18 m / speed: 0.39 s at 46 m/s, 0.72 s at 25 m/s, 0.20 s at 88 m/s.
- A lane change costs **nothing** physically: no grip demand, no speed loss, `p` advances at `v`. Its cost is positional.
- A double change is two consecutive single changes (36 m).
- During a change the car's lateral position is the continuous `d`; contacts use it (6.1), so a car in mid-change can be hit from behind in either lane.

### 5.5 Target-clear rule, simultaneous claims, side rubs

**Clear test**, evaluated every tick while armed inside a start window. Let `T = LC_LEN / max(v, 10)` (time the change will take). For every other tangible car `c` that **claims** the target lane — its logical lane is the target lane, or it is changing into it, or it is changing out of it and is less than half done — compute `g` = signed lane distance from our centre to its centre (ahead positive, shortest way round the loop). The target is **blocked** if

```
-(CAR_LEN + LC_MARGIN + max(0, v_c - v) * T)  <  g  <  (CAR_LEN + LC_MARGIN + max(0, v - v_c) * T)        // LC_MARGIN = 2 m
```

That is: 2 m of bumper clearance plus whatever the faster car will close during the change. Ghosts, deslotted and finished cars never block.

**Two cars wanting the same lane on the same tick**: cars are evaluated in descending progress `p` (ties: lower car index); the first to start claims the lane and the second sees it as claimed.

**Adjacent lanes do not touch.** Cars in neighbouring lanes are 3.0 m apart centre to centre, 1.2 m body to body, at all times including corners. Side-by-side running is always safe.

**Side rub** (rare; only when speeds change during a change): if, while `CHANGING` with `u < 0.5`, a tangible car that claims the target lane comes within `|Δd| < 1.9 m` laterally **and** `|g| < CAR_LEN` longitudinally, the change is aborted: swap `from`/`to`, set `u ← 1 − u`, continue as `ABORTING` back to the origin lane. The aborting car loses 0.10 stability and 3 % of its speed, its lap is no longer clean, event `sideRub`. The other car is not affected. If `u ≥ 0.5` no abort happens; any contact is an ordinary front/rear bump (6.1).

---

## 6. Contact and drafting

### 6.1 Same-lane contact (the bump rule)

Detection, each tick, among tangible racing cars: two cars are in contact when their lateral separation `|d_a − d_b| < 1.7 m` **and** the lane distance between centres is `< CAR_LEN`. The car further along the lane is the **front** car `F`, the other the **rear** car `R`. Let `c = v_R − v_F` (closing speed). If `c ≤ 0` only the position fix applies. `m` is the contact mass.

Position fix: move `R` back so the lane distance is exactly `CAR_LEN`.

**Push** (`0 < c < BUMP_PUSH_DV = 1.5 m/s`): both cars take the common speed `(m_R·v_R + m_F·v_F) / (m_R + m_F)`. No stability loss, not counted as a hit. This repeats every tick while the rear car keeps pushing, so a faster car can shove a slower one along, and a pushed car brakes worse.

**Bump** (`c ≥ 1.5 m/s`): partly elastic collision, `RESTITUTION = 0.25`:

```
v_cm = (m_R*v_R + m_F*v_F) / (m_R + m_F)
v_R' = v_cm - 0.25 * c * m_F / (m_R + m_F)
v_F' = v_cm + 0.25 * c * m_R / (m_R + m_F)
```

Equal masses: the rear car loses 62.5 % of the closing speed, the front car gains 62.5 % of it.

Stability hits (applied once per pair, then a 0.35 s cooldown for that pair during which further contact between the two is treated as a push):

```
base   = BUMP_HIT * c                                            // BUMP_HIT = 0.03 per m/s
hit_F  = min(0.50, base * 1.0 * (2*m_R / (m_R + m_F)))
hit_R  = min(0.75, base * 1.5 * (2*m_F / (m_R + m_F)))
phi kick: both cars get |phi| += 6° * min(1, c / 8)  (on a straight the sign is + for even car index, − for odd)
```

| closing speed (equal masses) | front car | rear car |
|---|---|---|
| 3 m/s | +1.9 m/s, −0.09 stability | −1.9 m/s, −0.135 |
| 5 m/s | +3.1 m/s, −0.15 | −3.1 m/s, −0.225 |
| 10 m/s | +6.25 m/s, −0.30 | −6.25 m/s, −0.45 |
| ≥ 17 m/s | −0.50 (cap) | −0.75 (cap) |

Mass matters: the heaviest car (1.25) hitting the lightest (0.82) at 5 m/s closing gives the light car +3.8 m/s and −0.18; hit by the light car, the heavy one gets +2.5 m/s and −0.12.

Why these numbers:

- The rear car pays 1.5× the stability. Using the car ahead as a brake is possible but costs more than it gives.
- The caps are below the smallest `stabMax` (0.90), so **one hit can never deslot a car that had a full buffer**. A hit mid-corner still deslots a car that is already on the edge: example, front car at 21 m/s, ρ = 0.92, hit at 5 m/s closing → 24.1 m/s, ρ = 1.21, draining 1.5 /s with 0.15 already gone. It has about half a second to lift.
- A deslot caused by a hit is reported with `cause: "bump"` and `by: <other car>`.
- A bump ends the clean lap of **both** cars (same definition as `cleanLaps` in 02 §1.5). It counts as `hitsGiven` for the rear car and `hitsTaken` for the front car.

Chains: sort tangible cars by lane position and resolve adjacent overlapping pairs front to back; repeat up to 3 passes per tick.

### 6.2 What never collides

Cars in different lanes; ghosts; deslotted, finished or eliminated cars; any car during the countdown.

### 6.3 Drafting

For each tangible racing car `R` with `v ≥ DRAFT_MIN_V = 15 m/s`, find the nearest tangible car `F` ahead with `|d_R − d_F| < 1.0 m`. `gap` = bumper-to-bumper lane distance.

```
draft = clamp((DRAFT_LEN - gap) / (DRAFT_LEN - DRAFT_FULL), 0, 1)        // DRAFT_LEN = 28 m, DRAFT_FULL = 6 m
aero drag is multiplied by (1 - DRAFT_AERO * draft)                      // DRAFT_AERO = 0.5
meter gains DRAFT_CHARGE * draft * chargeMul cu per second               // DRAFT_CHARGE = 3
```

- Full draft halves aero drag: Nib top speed 46 → 49.6 m/s (+7.8 %); Nullpoint L6 82.4 → 90.2 (+9.5 %). At 40 m/s the Nib gains 1.3 m/s² of extra acceleration, about +40 % of what is available there.
- Only directly behind. No side draft, no draft while more than 1 m off the leader's line (so it ends about a third of the way through a lane change).
- `draftTime` in results counts seconds with `draft > 0`.
- Typical use: follow through the corner, gain 1–3 m/s by the end of the straight, pull out in the zone, pass.

---

## 7. Boost

### 7.1 Meter

- Capacity 75 cu = 3 cells for every car (2.1). Charge above capacity is lost. Event `cellFilled` each time `cu` crosses a multiple of 25 upward.
- Every car starts with `rules.startCu`, default `START_CU = 25` (one cell), so everyone can try boost on lap 1.

### 7.2 Charge sources

Every rate and bonus below is multiplied by the car's `chargeMul`.

| source | rate | conditions |
|---|---|---|
| Edge riding | `EDGE_CHARGE · edge²` = up to **6 cu/s** | `0.85 ≤ ρ`; full 6 cu/s for `1.0 < ρ ≤ 1.15`; **0 above 1.15** (no reward for simply crashing) |
| Drafting | `3 · draft` cu/s | 6.3 |
| Charge strip | 0.3 cu per metre | 4.4 |
| Clean lap | +10 cu at the line | the lap had no deslot, no side rub and no bump given or taken |
| On-track overtake | +5 cu | 13.2; at most once per rival per 10 s |
| Perfect launch | +10 cu | 2.5 |

No source charges while a burst is active (bonuses that arrive during a burst are still added).

Expected income for the Nib on the 23–28 s example tracks: the reference driver at ρ target 0.96 earns **17–24 cu per lap from the edge alone**; a careful beginner at 0.85–0.9 earns 0–5. Adding a clean lap (10) and one strip (about 15): a beginner makes about one cell per lap, an expert about two, more with drafting.

### 7.3 Firing and burn

- `boost` input with `cu ≥ 25`, car racing: `cu −= 25`, `boostT += boostDur` (remaining burst time is capped at `3 · boostDur`). Event `boostFire`. Counts as one `boostsFired`.
- With `cu < 25`: the request is **buffered for 0.35 s** and fires if the meter reaches 25 in that time (for example a clean-lap bonus at the line); otherwise event `boostEmpty`.
- A burst cannot be cancelled. Releasing the throttle during a burst brakes normally and the burst time keeps running out.
- Deslot ends the burst. Boost input is ignored on the grid, while deslotted, and after finishing.

### 7.4 Effect

During a burst the motor thrust is multiplied by 1.6 and the top speed rises by exactly 15 % (2.2, 2.6). Nothing else changes: same grip, same brakes.

| one cell fired at | burst length | gained 3 s after firing | notes |
|---|---|---|---|
| Nib L0, 20 m/s (corner exit) | 1.20 s | 13.9 m | 39.2 vs 31.9 m/s and +5.3 m when the burst ends |
| Nib L0, 40 m/s (mid straight) | 1.20 s | 9.0 m | 47.7 vs 42.8 m/s and +3.4 m when the burst ends |
| Nib L6, 20 / 40 m/s | 1.63 s | 20.3 m / 14.7 m | |
| Nullpoint L6, 30 / 70 m/s | 2.37 s | 39.1 m / 28.0 m | |

One cell is worth about 0.2–0.5 s. It is strongest on corner exit and it is exactly how you arrive too fast at the next corner.

---

## 8. Controls

Input code lives in `src/ui`; it produces the `CarInput` of 2.4 for each human car, sampled at the start of every sim tick. Gesture distances are **CSS pixels**, multiplied by a sensitivity setting (0.75, 1.0 default, 1.5).

### 8.1 One-thumb touch

- The whole play area is the throttle surface, except HUD buttons.
- **Throttle**: the first pointer that goes down becomes the *primary* pointer. Primary down = `throttle true` on the next tick, no delay. Primary up = `throttle false`.
- **Flicks** are detected per pointer from an *anchor* `(x, y, t)`:
  - anchor = the pointer-down sample; while moving, if the anchor is older than `FLICK_WINDOW = 180 ms`, replace it with the stored sample closest to 180 ms ago (so only the last 180 ms of motion counts);
  - with `dx, dy` measured from the anchor (screen y grows downward):
    - **lane flick** if `|dx| ≥ 28 px` and `|dx| ≥ 1.5·|dy|` → `lane = sign(dx)`;
    - **boost flick** if `dy ≤ −34 px` and `|dy| ≥ 1.5·|dx|` → `boost = true`;
    - (stretch) down flick `dy ≥ +34 px`: cancel all armed lane requests;
  - after a flick, the anchor moves to the current sample and no new flick is accepted from that pointer for 120 ms (250 ms after a boost flick).
  - Minimum speed implied: 28 px in 180 ms = **0.16 px/ms**; a resting thumb that drifts does not trigger.
- **Flick while holding**: a flick recognised more than 150 ms after that pointer went down does not touch the throttle.
- **Flick from a lifted thumb** (changing lane while braking): if a flick is recognised within 150 ms of the pointer going down, that pointer becomes *gesture-only*: throttle is released on the next tick and stays released until the pointer has moved less than 6 px for 100 ms, after which it counts as a hold. The few ticks of throttle before recognition are harmless because of the motor ramp and because the brake bleeds off gradually (2.5).
- **Second finger**: any pointer that goes down while a primary pointer is down is gesture-only for its whole life. It never becomes the throttle, even if the primary lifts.
- Optional on-screen buttons (lane left, lane right, boost; UI decides layout) generate the same edge events.
- Lane flicks are accepted during the countdown (they arm for the first zone). Boost flicks are ignored until GO.

### 8.2 Input buffering summary

| input | buffer |
|---|---|
| Throttle | none; level sampled every tick |
| Lane request | armed until executed, cancelled, or refused at the end of a blocked zone window (5.2, 5.3); max 2 armed; 1 queued during a change |
| Boost | 0.35 s if the meter is below one cell (7.3) |
| Launch | timing window 0–0.20 s after GO (2.5) |

### 8.3 Keyboard

| action | single player | versus, player 1 | versus, player 2 |
|---|---|---|---|
| Throttle (hold) | Space, ArrowUp, W | W | ArrowUp |
| Lane left / right | ArrowLeft / ArrowRight, A / D | A / D | ArrowLeft / ArrowRight |
| Boost | Shift, X | S or Left Shift | ArrowDown or Right Shift |
| Pause | Esc, P | Esc | Esc |
| Restart (hold 0.6 s) | R | — | — |

Use `keydown`/`keyup` and ignore auto-repeat. Lane and boost fire on `keydown` only. Gamepad support is (stretch).

### 8.4 Local versus, split layout

- **Portrait** (phone flat on a table, one player at each short end): the screen is split at half height. Bottom half = player 1, upright. Top half = player 2, **rotated 180°**. Each half is a complete game view with its own camera and HUD.
- **Landscape / desktop**: split at half width, both halves upright (left = player 1). Keyboard per 8.3.
- Touch ownership: a pointer belongs to the half where it **went down** and stays with it wherever it moves. Pointer-downs within 8 px of the divider are ignored. Each half runs the full 8.1 scheme independently (its own primary pointer). In the rotated half, gesture vectors are rotated 180° before detection.
- Pause: a button centred on the divider, hold 0.3 s.
- Minimum supported half size: 280 CSS px in the short direction.
- Sim side: versus is an ordinary race with two human-driven cars (13.9).

---

## 9. Track representation

A track is authored (or generated) as a small JSON `TrackDef`: an ordered list of pieces plus zones, features and elevation keys. `compileTrack(def, options)` turns it into a `Track`: fixed-step tables the sim, AI, HUD and renderer read. Hand-built tracks and generated tracks use the same format and the same compiler.

### 9.1 Piece vocabulary

Two piece types. Everything else (hairpin, chicane, esses, dogleg) is a combination.

| type | fields | limits |
|---|---|---|
| `S` straight | `len` (m), or `"auto"` (9.3) | 5 … 400 |
| `C` curve | `r` centreline radius (m); `a` signed angle in degrees, **+ = left**; optional `bank` (deg, 4.1) | `r` 10 … 60 (minimum 12 on 4-lane tracks); `abs(a)` 15 … 270; arc length `r·abs(a)·π/180 ≥ 5 m` |

Kit values used by hand-built tracks and the generator (any value inside the limits compiles): radii `10, 12, 14, 15, 18, 20, 24, 30, 40, 45, 50, 60`; angles in multiples of 15°.

Displacement of a piece that starts at heading `θ` (radians), `α = a·π/180`, `σ = sign(a)`:

```
S:  Δx = len * cos θ                      Δy = len * sin θ                      Δθ = 0
C:  Δx = σ r (sin(θ + α) − sin θ)         Δy = σ r (cos θ − cos(θ + α))         Δθ = α        length = r |α|
```

Useful combinations and their net effect (all leave the heading unchanged unless stated):

| idiom | pieces | net effect |
|---|---|---|
| Hairpin | `C(r 10–15, ±180)` | heading reversed, sideways shift `2r` |
| Sweeper | `C(r 40–60, 45–120)` | — |
| Bus-stop chicane | `C(R,+a) C(R,−a) C(R,−a) C(R,+a)` | forward `4R·sin a`, sideways 0; bulges `2R(1 − cos a)` to the left. With R 20, a 30: forward 40.000 m, bulge 5.359 m, path 41.888 m |
| Jog | `C(R,+a) C(R,−a)` | forward `2R·sin a`, sideways `2R(1 − cos a)` |
| Dogleg (chamfered corner) | `C(r,±45) S(d) C(r,±45)` | a 90° corner that uses `r + d/√2` of each adjoining straight; with `d = 20√2` exactly `r + 20` |
| Esses | alternating `C(r,+a) C(r,−a)` … | — |

Curvature is piecewise constant (no spirals). The 8 m smoothing of 9.7 gives the car a readable corner onset without changing the geometry.

### 9.2 Lanes and deck

- `lanes` = 2, 3 or 4, constant for the whole track. Lane spacing 3.0 m. Offsets as in 0.2.
- Deck half-width `= (lanes − 1)/2 · 3.0 + 2.0 m` (2 m shoulder outside the outer lane centres): 3.5 / 5.0 / 6.5 m, deck width 7 / 10 / 13 m.
- Innermost lane radius is never below 7 m: centreline `r ≥ 10` for 2 and 3 lanes, `r ≥ 12` for 4 lanes.
- Lane length differs from the centreline: `lane length = L − 2π · d · (Σa / 360)`. On a simple loop the inside lane is 18.85 m shorter per lane step; on a figure-8 (`Σa = 0`) all lanes are equal.

### 9.3 Closing the loop

The compiler starts at `(0, 0)`, heading 0 (+x), and walks the pieces. A valid track satisfies:

1. `Σ a = 360·k` for an integer `k` (+1 counter-clockwise loop, −1 clockwise, 0 figure-8, ±2 for a helix with one extra turn).
2. `Σ Δx = 0` and `Σ Δy = 0` within 0.01 m.
3. Piece 0 is a straight; it begins at the start/finish line. The last piece is a straight of ≥ 45 m; it holds the grid. (Together they are one physical straight cut by the line.)

Auto-close: a `TrackDef` may mark **exactly two** straights `"len": "auto"`. Headings do not depend on straight lengths, so the two unknown lengths `La, Lb` solve the 2×2 linear system `La·(cos θa, sin θa) + Lb·(cos θb, sin θb) = −Σ(other displacements)`. Requirements: `|sin(θa − θb)| ≥ 0.2` and both solutions ≥ 10 m, otherwise it is a compile error. This is how the remaining career layouts should be authored; the three examples in section 10 are closed by hand to show the arithmetic.

### 9.4 Elevation keys

`elevation` is a list of keys `{piece, at, z}`: height `z` (m) at `at` metres into piece `piece`. No keys = flat at 0. Keys are converted to stations and sorted; the profile is periodic (the last key connects to the first across the line), so height closure is automatic.

Between consecutive keys the profile is a cubic Hermite segment with **monotone** end slopes (no overshoot, so a bridge deck stays flat):

```
for key i:  Δ_prev = (z_i − z_{i−1}) / (s_i − s_{i−1}),   Δ_next = (z_{i+1} − z_i) / (s_{i+1} − s_i)
            m_i = 0                                   if Δ_prev · Δ_next ≤ 0
            m_i = 2 Δ_prev Δ_next / (Δ_prev + Δ_next)  otherwise          (harmonic mean)
segment i (length Lk, t = (s − s_i)/Lk, Δ = Δ_next, m0 = m_i, m1 = m_{i+1}):
  z      = z_i + Lk [ m0 (t − 2t² + t³) + Δ (3t² − 2t³) + m1 (−t² + t³) ]
  grade  = m0 (1 − 4t + 3t²) + Δ (6t − 6t²) + m1 (−2t + 3t²)
  κ_v    = [ m0 (−4 + 6t) + Δ (6 − 12t) + m1 (−2 + 6t) ] / Lk
```

For a single ramp between two flat sections (both end slopes 0) of height `h` over length `Lk`: maximum grade `1.5·h/Lk`, vertical curvature `±6·h/Lk²` at the ends (dip at the bottom, crest at the top). Limits: `|grade| ≤ 0.12`, `−0.012 ≤ κ_v ≤ 0.020`.

| ramp | max grade | κ_v at the ends |
|---|---|---|
| 6 m over 90 m (bridge approach) | 10.0 % | ±0.0044 |
| 3 m over 45 m | 10.0 % | ±0.0089 |
| 2 m over 35 m | 8.6 % | ±0.0098 |
| 4 m over 60 m | 10.0 % | ±0.0067 |

### 9.5 Bridges, figure-8s, stacked decks

- The centreline may pass over itself in plan **only with vertical separation**. There are no same-level crossings.
- Compiler check on the 1 m tables: for every pair of samples at least 40 m apart along the track (the shorter way round), either their plan distance is `≥ deck width + 4 m`, or their height difference is `≥ BRIDGE_MIN_CLEAR = 5.0 m`. Design height for a bridge deck is `BRIDGE_HEIGHT = 6.0 m` above the lower road, flat for at least 20 m either side of the crossing point.
- A figure-8 is one loop turning left and one turning right (`Σa = 0`) that cross once: one pass at ground level, the other on the deck. Example C in section 10.
- A helix (stacked decks) is the same rule applied along a whole turn: the upper turn sits ≥ 6 m above the lower one for as long as they overlap in plan.
- The compiler reports each overlap region in `track.bridges` (`{upper: [s0, s1], lower: [s0, s1], clearance}`) so render can build decks, pillars and shadows.
- Bank ≤ 10° on both decks inside an overlap region. No lane-change restriction: zones may run under or over a bridge.

### 9.6 Start line and grid

- `s = 0` is the start/finish line at the beginning of piece 0. The grid is on the last piece.
- Grid slot `k` (0 = pole) is at station `−(6 + 7k)` m (car centre): −6, −13, −20, −27, −34, −41.
- Lane of slot `k`, by lane count: 2 lanes `[0,1,0,1,0,1]`; 3 lanes `[1,0,2,1,0,2]`; 4 lanes `[1,2,0,3,1,2]`. Cars in the same lane are at least 14 m apart.
- A field of F cars (2–6) uses slots 0…F−1. `RaceConfig.grid` lists car ids by slot; the player's slot comes from the event (`gridPos`, 02).
- If the event forbids a lane for the player (`avoidLane` objective, 02 §2.2 rule 9), the player's slot keeps its station and swaps lane with the nearest slot ahead whose lane is allowed.
- **Side-by-side start** (Duel, Versus): both cars at station −6 m in adjacent lanes. Duel: the rival gets `track.par.bestLane` (the lane with the lowest reference lap; ties go to the lower index), the player the neighbouring lane on the side of the middle lane. Versus: 13.9.

### 9.7 The compiled track

`N = round(L)` samples, `ds = L / N` (≈ 1 m). Sample `i` is at station `i·ds`. Lookups interpolate linearly between `floor(s/ds)` and the next sample, wrapping at `N`; `kGeom` is read from the floor sample without interpolation.

```
Track {
  id, name, venue, lanes, offsets[lanes], trackGrip, difficulty,
  L, N, ds, turning,                               // turning = Σa / 360
  // centreline tables, Float64Array(N)
  x, y, z, heading, kGeom, kPhys, tanBank, grade, kVert,
  // per lane
  laneS[lane]   : Float64Array(N + 1)   cumulative lane length; laneS[lane][N] = lane length
  surf[lane]    : Float32Array(N)       surface grip multiplier (1 or 0.70)
  strip[lane]   : Uint8Array(N)         1 where a charge strip is
  zones    : [ { s0, s1 } ],
  features : [ { type, s0, s1, lane } ],           // resolved to stations
  corners  : [ { id, s0, s1, dir, angle, rMin, bank, vRef, severity } ],
  hazards  : [ { type: "crest" | "slick" | "pinch", s0, s1, lane? } ],
  bridges  : [ { upper: [s0, s1], lower: [s0, s1], clearance } ],
  grid     : [ { s, lane } ],                      // 6 slots
  par      : { bestLane, lap: {...} }              // filled by the reference tool (15.7), not by the compiler
}
```

Definitions:

- `kPhys[i]` = mean of `kGeom[i−4 … i+4]` (9 samples, about 8 m). `tanBank[i]` = `dtan` of the mean signed roll over `[i−6 … i+6]` (about 12 m). Signed roll: positive = left side low = helps a left turn; a curve piece with `bank b` and direction `σ` contributes roll `σ·b`.
- `laneS[lane][i+1] = laneS[lane][i] + ds·(1 − d_lane·kGeom[i])`. Lane distance between two cars in the same lane is the difference of `laneS` at their stations (wrapped by the lane length).
- **Corner** = a maximal run of curve pieces turning the same way, merged across straights shorter than 10 m. `angle` = sum of `|a|`; `rMin` = smallest radius; `vRef = sqrt((24 + a_bank) / max|kPhys|)` for the middle of the track; `severity`: 1 if `vRef ≥ 35`, 2 if ≥ 29, 3 if ≥ 23, 4 if ≥ 18.5, else 5 (thresholds sit between kit radii: flat r 60 → 1, r 40–45 → 2, r 24–30 → 3, r 15–20 → 4, r ≤ 14 → 5). HUD corner signs, AI and Edge Run scoring use this list. A bus-stop chicane is three corners (30° left, 60° right, 30° left).
- World pose of a car at `(s, d)`: centreline point `(x, y, z)` and heading `θ` by interpolation; left normal `n = (−sin θ, cos θ)`; position `= (x + d·n.x, y + d·n.y, z − d·tanBank)`; yaw `= θ + atan(lane-change slope) + phi`; pitch from `grade`; roll from `tanBank`. The yaw/pitch/roll trigonometry is render-side (it may use `Math.*`).

### 9.8 Zones and features as station ranges

Authored relative to a piece, compiled to absolute stations:

```json
{ "piece": 4, "from": 30, "len": 50 }          // starts 30 m into piece 4, runs 50 m (may run on into following pieces)
```

- `zones`: `"auto"` (default; rule of 5.1) or an explicit list of such ranges (validated against 5.1).
- `features`: list of `{ "type": "charge" | "slick" | "tunnel", "piece", "from", "len", "lane" }`. `tunnel` has no lane and no sim effect (stretch, cosmetic).
- No range may cross the start line.

### 9.9 Reverse and mirror variants

`compileTrack(def, { reverse, mirror })` derives variants without new content (02 uses reversed layouts in its last league).

- **mirror**: negate every `a`; feature lane `i → lanes − 1 − i`. Everything else unchanged. Always valid.
- **reverse** (same layout driven the other way): reverse the piece order and negate every `a`. The old first piece becomes the grid and the old last piece becomes piece 0, so the line stays where it was. Feature ranges and elevation keys map `s → L − s` with their ends swapped; feature lanes map `i → lanes − 1 − i`; `bank` is unchanged (it is relative to the inside of its curve); zones are **recomputed** by the auto rule. All validation runs again; a slick patch that ends up within 40 m after the line is a compile error to fix in the forward layout.
- Reference laps (`par`) are computed per variant.

### 9.10 `TrackDef` schema and validation

```json
{
  "id": "lamp_loop",              // unique, [a-z0-9_]
  "name": "Lamp Loop",
  "venue": "workshop",            // workshop | arcade | rooftop | canyon | icecave | finale  (render owns the look)
  "lanes": 3,                     // 2 | 3 | 4
  "trackGrip": 1.0,               // 0.80 .. 1.0, default 1.0
  "difficulty": 1,                // 1 .. 5, informational + gates off-camber
  "pieces": [ { "t": "S", "len": 100 }, { "t": "C", "r": 60, "a": 90, "bank": 30 } ],
  "elevation": [ { "piece": 5, "at": 0, "z": 0 } ],      // optional
  "zones": "auto",                                        // or [ { "piece", "from", "len" } ]
  "features": [ { "type": "charge", "piece": 4, "from": 30, "len": 50, "lane": 2 } ]
}
```

Compile errors (the build and the Node tests fail on any of these):

| # | check |
|---|---|
| V1 | every piece inside the limits of 9.1; `bank` inside −10 … 30 and only on `r ≥ 20`; negative bank only if `difficulty ≥ 4` |
| V2 | closure: position error ≤ 0.01 m, `Σa` a multiple of 360 |
| V3 | piece 0 is a straight, last piece is a straight ≥ 45 m |
| V4 | total length 400 … 2400 m |
| V5 | zones obey 5.1; at least 2 zones |
| V6 | features: lane exists; slick 15–40 m, strip 30–60 m, strips ≤ 150 m total; no slick in every lane at one station; no slick within 40 m after the line; no slick on a strip |
| V7 | elevation: `abs(grade) ≤ 0.12`, `−0.012 ≤ κ_v ≤ 0.020` at every sample |
| V8 | self-clearance rule of 9.5 at every sample pair |
| V9 | bank ≤ 10° inside overlap regions; bank = 0 inside zones |

---

## 10. Three worked tracks

Reference laps below are the reference driver of 15.7 at ρ target 0.96, flying lap, features ignored. "Standing" is the first lap from grid slot 0.

### 10.1 Track A — "Lamp Loop" (slot T1, the first track)

Counter-clockwise rounded rectangle, four corners in rising order of severity: a banked bowl that the starter takes flat out on the edge, then a lift, a brake, a hard brake. Flat. 3 lanes.

| # | piece | length | heading in → out | Δx | Δy | end point | station at end |
|---|---|---|---|---|---|---|---|
| 0 | S 100 | 100.000 | 0° | +100 | 0 | (100, 0) | 100.00 |
| 1 | C r 60, +90°, bank 30 | 94.248 | 0° → 90° | +60 | +60 | (160, 60) | 194.25 |
| 2 | S 30 | 30.000 | 90° | 0 | +30 | (160, 90) | 224.25 |
| 3 | C r 40, +90° | 62.832 | 90° → 180° | −40 | +40 | (120, 130) | 287.08 |
| 4 | S 160 | 160.000 | 180° | −160 | 0 | (−40, 130) | 447.08 |
| 5 | C r 24, +90° | 37.699 | 180° → 270° | −24 | −24 | (−64, 106) | 484.78 |
| 6 | S 92 | 92.000 | 270° | 0 | −92 | (−64, 14) | 576.78 |
| 7 | C r 14, +90° | 21.991 | 270° → 360° | +14 | −14 | (−50, 0) | 598.77 |
| 8 | S 50 (grid) | 50.000 | 0° | +50 | 0 | (0, 0) | 648.77 |

Closure arithmetic. For a rounded rectangle with corner radii `r1…r4` and sides `b, p, q, u` (bottom, right, top, left): `x: b + r1 − r2 − q − r3 + r4 = 0`, `y: r1 + p + r2 − r3 − u − r4 = 0`. Here `b = 150 (100 + 50)`, `p = 30`, radii 60, 40, 24, 14, so `q = 150 + 60 − 40 − 24 + 14 = 160` and `u = 30 + 60 + 40 − 24 − 14 = 92`.
`Σ Δx = 100 + 60 − 40 − 160 − 24 + 14 + 50 = 0`. `Σ Δy = 60 + 30 + 40 − 24 − 92 − 14 = 0`. `Σ a = 360°`.
`L = 432 + (π/2)(60 + 40 + 24 + 14) = 432 + 216.770 = 648.770 m`. Lane lengths: 629.92 (lane 0, inside), 648.77, 667.62.

```json
{
  "id": "lamp_loop", "name": "Lamp Loop", "venue": "workshop", "lanes": 3, "difficulty": 1,
  "pieces": [
    { "t": "S", "len": 100 },
    { "t": "C", "r": 60, "a": 90, "bank": 30 },
    { "t": "S", "len": 30 },
    { "t": "C", "r": 40, "a": 90 },
    { "t": "S", "len": 160 },
    { "t": "C", "r": 24, "a": 90 },
    { "t": "S", "len": 92 },
    { "t": "C", "r": 14, "a": 90 },
    { "t": "S", "len": 50 }
  ],
  "zones": "auto",
  "features": [ { "type": "charge", "piece": 4, "from": 30, "len": 50, "lane": 2 } ]
}
```

Auto zones resolve to: piece 0 `[20, 85]`, piece 4 `[10, 145]`, piece 6 `[10, 77]` (three zones). Corner severities: 1, 2, 3, 5.

Reference laps (flying, by lane 0 / 1 / 2; standing in the middle lane): Nib L0 **18.71** / 18.79 / 18.92, standing 20.30. Nib L6 16.92. Filament L3 16.23. Glint L3 14.88. Arclight L3 13.53. Driving quality for the Nib in lane 0: ρ target 0.85 → 19.30 s, 0.96 → 18.71 s, 1.04 → 18.40 s.

### 10.2 Track B — "Sawhorse Switchback" (slot T2)

Clockwise. Bus-stop chicane on the top straight, two 45° doglegs, a tight hairpin (the first real braking zone), a 197 m back straight and a banked U-turn. Flat. 3 lanes; the right lane (index 2) is the inside of the loop.

| # | piece | length | heading in → out | Δx | Δy | end point | station at end |
|---|---|---|---|---|---|---|---|
| 0 | S 80 | 80.000 | 0° | +80 | 0 | (80, 0) | 80.00 |
| 1 | C r 20, +30° | 10.472 | 0° → 30° | +10.000 | +2.679 | (90, 2.679) | 90.47 |
| 2 | C r 20, −30° | 10.472 | 30° → 0° | +10.000 | +2.679 | (100, 5.359) | 100.94 |
| 3 | C r 20, −30° | 10.472 | 0° → −30° | +10.000 | −2.679 | (110, 2.679) | 111.42 |
| 4 | C r 20, +30° | 10.472 | −30° → 0° | +10.000 | −2.679 | (120, 0) | 121.89 |
| 5 | S 30 | 30.000 | 0° | +30 | 0 | (150, 0) | 151.89 |
| 6 | C r 30, −45° | 23.562 | 0° → −45° | +21.213 | −8.787 | (171.213, −8.787) | 175.45 |
| 7 | S 20√2 | 28.284 | −45° | +20.000 | −20.000 | (191.213, −28.787) | 203.73 |
| 8 | C r 30, −45° | 23.562 | −45° → −90° | +8.787 | −21.213 | (200, −50) | 227.30 |
| 9 | S 40 | 40.000 | −90° | 0 | −40 | (200, −90) | 267.30 |
| 10 | C r 14, −180° | 43.982 | −90° → −270° | −28 | 0 | (172, −90) | 311.28 |
| 11 | S 22 | 22.000 | 90° | 0 | +22 | (172, −68) | 333.28 |
| 12 | C r 20, +90° | 31.416 | 90° → 180° | −20 | +20 | (152, −48) | 364.69 |
| 13 | S 197 | 197.000 | 180° | −197 | 0 | (−45, −48) | 561.69 |
| 14 | C r 24, −180°, bank 20 | 75.398 | 180° → 0° | 0 | +48 | (−45, 0) | 637.09 |
| 15 | S 45 (grid) | 45.000 | 0° | +45 | 0 | (0, 0) | 682.09 |

Closure arithmetic. The chicane nets `(4·20·sin 30°, 0) = (40, 0)`. The two 45° curves of equal radius net `30 sin 45° + 30(1 − cos 45°) = 30` in x and the same 30 in y, because `sin 45° = cos 45°`; the diagonal adds `(20, −20)`.
`Σ Δx = 80 + 40 + 30 + 30 + 20 − 28 − 20 − 197 + 45 = 0`. `Σ Δy = −30 − 20 − 40 + 22 + 20 + 48 = 0`. `Σ a = (30 − 30 − 30 + 30) − 45 − 45 − 180 + 90 − 180 = −360°`.
`L = 442.284 (straights) + 41.888 + 47.124 + 43.982 + 31.416 + 75.398 = 682.093 m` (unrounded 682.0925). Lane lengths: 700.94 (lane 0, outside), 682.09, 663.24.

```json
{
  "id": "sawhorse", "name": "Sawhorse Switchback", "venue": "workshop", "lanes": 3, "difficulty": 2,
  "pieces": [
    { "t": "S", "len": 80 },
    { "t": "C", "r": 20, "a": 30 }, { "t": "C", "r": 20, "a": -30 }, { "t": "C", "r": 20, "a": -30 }, { "t": "C", "r": 20, "a": 30 },
    { "t": "S", "len": 30 },
    { "t": "C", "r": 30, "a": -45 },
    { "t": "S", "len": 28.284271247461902 },
    { "t": "C", "r": 30, "a": -45 },
    { "t": "S", "len": 40 },
    { "t": "C", "r": 14, "a": -180 },
    { "t": "S", "len": 22 },
    { "t": "C", "r": 20, "a": 90 },
    { "t": "S", "len": 197 },
    { "t": "C", "r": 24, "a": -180, "bank": 20 },
    { "t": "S", "len": 45 }
  ],
  "zones": "auto",
  "features": [
    { "type": "charge", "piece": 10, "from": 0, "len": 43, "lane": 0 },
    { "type": "slick",  "piece": 12, "from": 5, "len": 22, "lane": 2 }
  ]
}
```

Auto zones: piece 0 `[20, 65]`, piece 13 `[10, 182]` (two zones). The charge strip pays for the outside lane of the hairpin (about 16 cu on that lane's 53 m arc). The slick patch sits on the popular inside-of-the-loop lane at the one left-hander, where that lane is the outside.

Reference laps (lanes 0 / 1 / 2): Nib L0 23.62 / 23.17 / **22.86**, standing 24.55. Nib L6 20.70. Filament L3 19.94. Glint L3 18.39. Arclight L3 16.71. Nib in lane 2: ρ target 0.85 → 23.65 s, 1.04 → 22.41 s.

### 10.3 Track C — "Coin-Op Crossover" (slot T3)

Figure-8 with a bridge. The main straight passes under the deck 110 m after the line; a left-hand loop (banked sweeper first) climbs and returns over the deck heading south; a right-hand loop with a chicane brings the track back. All lanes are the same length. 3 lanes.

| # | piece | length | heading in → out | Δx | Δy | end point | station at end |
|---|---|---|---|---|---|---|---|
| 0 | S 160 (under the bridge at 110) | 160.000 | 0° | +160 | 0 | (160, 0) | 160.00 |
| 1 | C r 40, +90°, bank 20 | 62.832 | 0° → 90° | +40 | +40 | (200, 40) | 222.83 |
| 2 | S 30 | 30.000 | 90° | 0 | +30 | (200, 70) | 252.83 |
| 3 | C r 24, +90° | 37.699 | 90° → 180° | −24 | +24 | (176, 94) | 290.53 |
| 4 | S 36 | 36.000 | 180° | −36 | 0 | (140, 94) | 326.53 |
| 5 | C r 30, +90° (climbing) | 47.124 | 180° → 270° | −30 | −30 | (110, 64) | 373.65 |
| 6 | S 44 (climbing) | 44.000 | 270° | 0 | −44 | (110, 20) | 417.65 |
| 7 | S 40 (deck, z = 6; crosses (110, 0)) | 40.000 | 270° | 0 | −40 | (110, −20) | 457.65 |
| 8 | S 60 (descending) | 60.000 | 270° | 0 | −60 | (110, −80) | 517.65 |
| 9 | C r 20, −90° (descending) | 31.416 | 270° → 180° | −20 | −20 | (90, −100) | 549.07 |
| 10 | S 30 | 30.000 | 180° | −30 | 0 | (60, −100) | 579.07 |
| 11–14 | bus-stop: C r 20 +30°, −30°, −30°, +30° | 41.888 | 180° → 180° | −40 | 0 | (20, −100) | 620.96 |
| 15 | S 80 | 80.000 | 180° | −80 | 0 | (−60, −100) | 700.96 |
| 16 | C r 20, −90° | 31.416 | 180° → 90° | −20 | +20 | (−80, −80) | 732.37 |
| 17 | S 50 | 50.000 | 90° | 0 | +50 | (−80, −30) | 782.37 |
| 18 | C r 30, −90° | 47.124 | 90° → 0° | +30 | +30 | (−50, 0) | 829.50 |
| 19 | S 50 (grid) | 50.000 | 0° | +50 | 0 | (0, 0) | 879.50 |

Closure arithmetic. Let X be the crossing point. Left loop from X: east `e1 = 50`, radii 40, 24, 30, north side 30: west side `= e1 + 40 − 24 − 30 = 36`, and the run south back to X `= 40 + 30 + 24 − 30 = 64` (pieces 6 and half of 7: 44 + 20). Right loop from X: south `s2 = 80` (20 + 60), radii 20, 20, 30, west side `w2 = 30 + 40 + 80 = 150`: north side `= s2 + 20 − 20 − 30 = 50`, and the run east back to X `= 20 + w2 + 20 − 30 = 160` = grid 50 + 110 of piece 0.
`Σ Δx = 160 + 40 − 24 − 36 − 30 − 20 − 30 − 40 − 80 − 20 + 30 + 50 = 0`. `Σ Δy = 40 + 30 + 24 − 30 − 44 − 40 − 60 − 20 + 20 + 50 + 30 = 0`. `Σ a = +270 − 270 = 0°`.
`L = 580 (straights) + (π/2)(40 + 24 + 30 + 20 + 20 + 30) + 41.888 = 580 + 257.611 + 41.888 = 879.498 m` (unrounded 879.4985).

Elevation: keys at stations 326.53 (z 0), 417.65 (z 6), 457.65 (z 6), 549.07 (z 0). Up-ramp 91.12 m: max grade 9.9 %, κ_v ±0.0043. Down-ramp 91.42 m: the same. Lower road at X: station 110, z 0. Upper road at X: station 437.65, z 6.00. Clearance 6.0 m; the only place the track overlaps itself.

```json
{
  "id": "coin_op_crossover", "name": "Coin-Op Crossover", "venue": "arcade", "lanes": 3, "difficulty": 2,
  "pieces": [
    { "t": "S", "len": 160 },
    { "t": "C", "r": 40, "a": 90, "bank": 20 },
    { "t": "S", "len": 30 },
    { "t": "C", "r": 24, "a": 90 },
    { "t": "S", "len": 36 },
    { "t": "C", "r": 30, "a": 90 },
    { "t": "S", "len": 44 },
    { "t": "S", "len": 40 },
    { "t": "S", "len": 60 },
    { "t": "C", "r": 20, "a": -90 },
    { "t": "S", "len": 30 },
    { "t": "C", "r": 20, "a": 30 }, { "t": "C", "r": 20, "a": -30 }, { "t": "C", "r": 20, "a": -30 }, { "t": "C", "r": 20, "a": 30 },
    { "t": "S", "len": 80 },
    { "t": "C", "r": 20, "a": -90 },
    { "t": "S", "len": 50 },
    { "t": "C", "r": 30, "a": -90 },
    { "t": "S", "len": 50 }
  ],
  "elevation": [
    { "piece": 5, "at": 0, "z": 0 }, { "piece": 7, "at": 0, "z": 6 }, { "piece": 8, "at": 0, "z": 6 }, { "piece": 10, "at": 0, "z": 0 }
  ],
  "zones": "auto",
  "features": [
    { "type": "charge", "piece": 7, "from": 0, "len": 40, "lane": 1 },
    { "type": "slick",  "piece": 3, "from": 8, "len": 22, "lane": 0 }
  ]
}
```

Auto zones: piece 0 `[20, 145]`; pieces 6–8 (one 144 m straight) `[10, 129]`, which crosses the deck; piece 15 `[10, 65]`. Three zones.

Reference laps (lanes 0 / 1 / 2): Nib L0 28.15 / **28.01** / 28.03, standing 29.62. Nib L6 25.35. Filament L3 24.33. Glint L3 22.39. Arclight L3 20.27. Nib: ρ target 0.85 → 29.00 s, 1.04 → 27.45 s.

---

## 11. The shipped layouts (16)

02 schedules its career on eleven **track slots** T1–T11 plus reverse variants. The first eleven layouts below fill those slots one to one. Layouts 12–16 are reserve layouts **(stretch)**: they add variety to Time Attack free play, Versus and the Daily fallback, and are the first content to cut.

Lengths for layouts 4–16 are targets (±5 %); the lap is the target reference lap for the class reference car at L0. All are to be authored with two `"auto"` straights (9.3) and verified by the reference tool. "Difficulty" is 1–5.

| # | Slot | id / name | Venue | Lanes | Length | Reference lap | Character | Features | Diff. |
|---|---|---|---|---|---|---|---|---|---|
| 1 | T1 | `lamp_loop` Lamp Loop | Workshop | 3 | 649 m (built, 10.1) | 18.7 s (C) | Rounded rectangle; corners get harder in order | Banked bowl r 60/30°, 3 zones, 1 charge strip | 1 |
| 2 | T2 | `sawhorse` Sawhorse Switchback | Workshop | 3 | 682 m (built, 10.2) | 22.9 s (C) | Hairpin kidney: chicane, doglegs, hairpin, long back straight | Hairpin r 14, bus-stop, banked U-turn, strip on hairpin outside, 1 slick | 2 |
| 3 | T3 | `coin_op_crossover` Coin-Op Crossover | Arcade | 3 | 880 m (built, 10.3) | 28.0 s (C) | Figure-8: every lane is inside for one loop, outside for the other | Bridge, banked sweeper, bus-stop, strip on the deck, 1 slick | 2 |
| 4 | T4 | `bonus_round` Bonus Round | Arcade | 3 | 620 m | 20 s (C) | Rounded triangle: three corners of 150°, 120°, 90° with radii 14, 24, 40 | 50 m charge strip in the right lane of the main straight; 3 zones | 2 |
| 5 | T5 | `fire_escape` Fire Escape | Rooftop | 3 | 1000 m | 28 s (B) | Technical: two stacked hairpins (r 12, r 14) climbing 5 m, then a blind crest (κ_v −0.009) 15 m before an r 20 right | Crest hazard, 2 hairpins, 1 slick on a hairpin exit, strip on the upper hairpin's outside | 4 |
| 6 | T6 | `skyline_sweep` Skyline Sweep | Rooftop | 4 | 1150 m | 25 s (B) | Fast: sweepers r 45–60, a 300 m back straight into an r 14 hairpin | 4 lanes, two banked sweepers (15°, 20°), 5 zones, 2 strips on the outer lanes | 3 |
| 7 | T7 | `dry_wash` Dry Wash | Canyon | 3 | 1150 m | 30 s (B) | Hill circuit: 8 m of height change, esses r 24–40 down the wash | Three crests (one mid-corner), dip-loaded hairpin, 1 slick ("sand"). The jump 02 expected is (stretch): v1 ships the third crest in its place, so this layout **can** be reversed | 4 |
| 8 | T8 | `twin_mesa` Twin Mesa | Canyon | 3 | 1250 m | 33 s (B) | Double figure-8: three lobes in a row, two bridges | 2 bridges, one **pinch** (slick in two of three lanes for 30 m) in place of the (stretch) squeeze, 2 strips | 4 |
| 9 | T9 | `cold_snap` Cold Snap | Ice cave | 2 | 1050 m | 27 s (A) | Two-lane: passing only in 4 zones; `trackGrip` 0.90 | Slick patches alternating between the two lanes (5), tunnel flag over 200 m (cosmetic, stretch), field of 4 | 5 |
| 10 | T10 | `glacier_helix` Glacier Helix | Ice cave | 3 | 1500 m | 36 s (A) | Endurance: a banked 540° helix (two r 40 curves of 270°, bank 10°) climbing 9 m so that it passes 6 m above itself, long descent through two chicanes; `trackGrip` 0.90 | Stacked decks, 2 bus-stops, 1 slick, 2 strips | 5 |
| 11 | T11 | `grand_volt` Grand Volt | Finale | 4 | 1750 m | 36 s (S) | One of everything that ships | Bridge, banked bowl r 60/25°, crest hairpin, off-camber r 24 (−8°), bus-stop, pinch, 340 m straight, 3 strips | 5 |
| 12 | — | `bench_bean` Bench Bean (stretch) | Workshop | 3 | 560 m | 17 s (C) | Bean: five corners, one right-hander among lefts, nothing under r 20 | First direction change, 1 slick, 1 strip | 1 |
| 13 | — | `tilt_bowl` Tilt Bowl (stretch) | Arcade | 4 | 600 m | 15.5 s (C at L6) | Tri-oval, every corner banked 20–30°, nearly flat out | Pack drafting on 4 lanes, strip on the top lane | 2 |
| 14 | — | `bumper_alley` Bumper Alley (stretch) | Arcade | 3 | 930 m | 27 s (C at L6) | Rhythm: esses and three bus-stops | Slicks on alternating lanes, 2 strips | 3 |
| 15 | — | `helipad` Helipad (stretch) | Rooftop | 3 | 820 m | 21 s (B) | A 270° banked ring (r 50) around the pad, then a tight infield | Off-camber r 20 (−8°), 1 strip, 1 slick | 4 |
| 16 | — | `vise_grip` Vise Grip (stretch) | Workshop | 2 | 720 m | 24 s (C) | Two-lane beginner track: two facing hairpins and a kink | Blocking and timing in 3 zones, field of 4 | 2 |

Notes for 02's slot table:

- Reference laps of the three built layouts versus 02's assumed laps: T1 18.7 s (assumed 16), T2 22.9 s (22), T3 28.0 s (24). All inside 02's 20 % drift rule; T1 and T3 are 17 % long, so 02's "~51 s" for three laps of T1 is about 58 s.
- T1 is a rounded rectangle with one banked bowl, not an oval with two banked 180° turns. The reason is section 14.1: the first lap needs four corners that escalate.
- Reverse variants needed by 02 (T2R, T4R, T6R, T8R, T9R, T10R) come from 9.9. No layout in the v1 list is irreversible.
- A sixth venue for T11 is 02's stretch item; the layout does not depend on it.

---

## 12. Procedural track generator

`generateTrackDef({ seed, tier, vTopRef, lanes? }) → TrackDef`. Used for the Daily Challenge and the ranked ladder. Output is an ordinary `TrackDef` with `"zones": "auto"`, compiled like any other track.

- `seed`: unsigned 32-bit. `tier`: 1–10 complexity. `vTopRef`: top speed of the car the event is built around (sets length and straight length). `lanes`: optional override.
- Suggested callers: Daily Challenge `tier` = 3 / 5 / 7 / 9 for class C / B / A / S and `vTopRef` = the loaner's top speed; ranked tier index 0–5 → `tier` 2, 4, 5, 6, 8, 10.

### 12.1 Principle: grow a loop on a lattice

The centreline is first a closed path on a square lattice with spacing `U = 30 m`, then every lattice corner is rounded. Two invariants make the result valid **by construction**, with no search and no retry:

1. **It always closes.** The lattice path is closed before and after every operation, and rounding a corner replaces "t metres in, turn, t metres out" by a curve with the same end points and end headings.
2. **It never meets itself at the same height.** No lattice node is used twice, except the single crossing node X of the figure-8 base, where the second pass is 6 m higher. Two non-adjacent parts of the path are therefore at least 30 m apart centre to centre, and every decoration stays inside its own corner square or its own straight's strip.

### 12.2 Algorithm

All random draws come from one `mulberry32(seed)` stream in exactly the order written. All arithmetic that decides anything is on integers.

**Step 1 — parameters.** Draw in this order: `lapT` = integer 22…30; `lanes` from the tier's pool (skipped if given); `fig8` = `rng < bridgeProb`; `mirror` = `rng < 0.5`.
`targetLen = clamp(round10(lapT · (20.5 + 0.185·vTopRef − 0.2·(tier − 1))), 500, 2200)`. `wx = clamp(floor((vTopRef − 40) / 10), 0, 5)`.

**Step 2 — base path** (lattice coordinates, unit = 30 m; "protected" edges cannot be modified):

- Rectangle (`fig8` false): `w = min(13, 6 + wx + int(rng·3))`, `h = 3 + int(rng·3)`. Path: `(0,0) → (w,0) → (w,h) → (0,h) → (0,0)`, counter-clockwise. The whole bottom side is the **START run**. The first 4 edges of the top side (starting at `(w,h)`) are the **ZONE2 run**.
- Figure-8 (`fig8` true): `ax = floor(wx / 2)`; draw `a1 = 4 + ax + int(rng·2)`, `b1 = 3 + int(rng·2)`, `a2 = 4 + ax + int(rng·2)`, `b2 = 3 + int(rng·2)`. X = `(0,0)`. Path: `(−a2,0) → (a1,0)` through X (whole side = **START run**, the lower pass) `→ (a1,b1) → (0,b1) → (0,−b2)` through X (the 4 edges nearest X = **BRIDGE run**, the upper pass) `→ (−a2,−b2)` (first 4 edges = **ZONE2 run**) `→ (−a2,0)`.

**Step 3 — grow.** Repeat until `nodeCount · 30 · 0.93 ≥ targetLen` or 400 attempts have been made. Each attempt draws `i` = int(rng·n), `k` = 1 + int(rng·3), `m` = 1 + int(rng·3), `side` = ±1:

- Let `A` = node `i`, `t` = direction of the edge leaving `A`, `E` = node `i + k`. The attempt is skipped unless edges `i … i+k−1` all have direction `t`, none is protected, and none of the nodes `i … i+k` is X.
- `n` = `t` rotated 90° (left if `side = +1`, right if −1). New nodes, in path order: `A + j·n` for `j = 1…m`; `A + m·n + j·t` for `j = 1…k`; `E + j·n` for `j = m−1…1`.
- The attempt is skipped if any new node is occupied (the `k − 1` interior nodes being removed do not count as occupied).
- Otherwise replace the interior nodes of the run by the new nodes. (The path gains a rectangular bump `k` cells wide and `m` cells deep.)

**Step 4 — corners and budgets.** A corner is a node where the direction changes. A run is the stretch between two consecutive corners, `e` edges long. Each corner consumes `t` metres of both adjoining runs: `t = r` for a plain 90° corner of radius `r`, `t = r + 20` for a chamfered one (dogleg of 9.1). Every corner starts plain with `r = 15` (always feasible, since every run is at least 30 m).

**Step 5 — radii.** Visit the corners in Fisher–Yates order. For each: draw `want` from the tier's weighted radius list; draw `chamfer` = `rng < chamferProb` and `18 ≤ want ≤ 30`. Try `r` in `60, 45, 30, 24, 20, 18, 15, 12`, skipping values above `want`, and take the first that satisfies all of:

- both adjoining straights `30·e − t − t_neighbour` are either exactly 0 or ≥ 10 m; a run containing START edges keeps ≥ 140 m; a run containing ZONE2 edges keeps ≥ 65 m;
- the two corners at the ends of the START run: `r ≤ 20`, never chamfered;
- `r > 30` only if the lattice node diagonally inside the corner is unoccupied;
- chamfer only applies if `r ≥ 18`.

If none passes, the corner stays plain `r = 15`.

**Step 6 — pieces.** Walk the corners in path order starting after the START run. For each corner emit `C(r, ±90)` — with `bank` drawn from `10, 15, 20, 25` if `r ≥ 30` and `rng < bankProb` — or, chamfered, `C(r, ±45), S(20√2), C(r, ±45)`. Then emit the following straight if its length is > 0. A straight of ≥ 100 m that is not a START or ZONE2 run gets a bus-stop chicane if `rng < chicaneProb`: `S(a)`, four arcs `r 20, 30°` (first arc's sign drawn), `S(len − 40 − a)`, with `a = 5·floor((len − 40) / 10)`. Consecutive plain curves of equal radius and bank turning the same way with no straight between them are merged (two 90° become one 180° hairpin).

**Step 7 — start line.** The START straight is split: its last 50 m are the grid (last piece), the rest is piece 0. Guaranteed head length ≥ 90 m.

**Step 8 — bridge** (`fig8` only). Let `sU` be the station of X on the upper pass and `sL` on the lower pass. Elevation keys: `(sU − 110, 0), (sU − 20, 6), (sU + 20, 6), (sU + 110, 0)`. Ramps are 90 m: grade ≤ 10 %, κ_v ±0.0044. Ramps may run through corners.

**Step 9 — hills.** Reserved station intervals start as `[L − 70, L]`, `[0, 70]`, and for a figure-8 `[sU − 125, sU + 125]` and `[sL − 45, sL + 45]`. Repeat `hills` times: draw `h` from `2, 3, 4` m, `plateau` from `0, 20, 40` m, and a piece index `j`. Ramp length `R` = 35 / 45 / 60 m for h = 2 / 3 / 4. The hill spans `[a, b]` with `a` = start of piece `j`, `b = a + 2R + plateau`. Skip it (no redraw) if `b > L − 70` or `[a − 10, b + 10]` touches a reserved interval; otherwise add keys `(a, 0), (a + R, h), (a + R + plateau, h)` (omit if plateau is 0), `(b, 0)` and reserve `[a, b]`. A hill laid over corners is what produces crest hazards.

**Step 10 — features.**
- Charge strips (`strips` of them): candidates are corners of ≥ 90° with `r ≤ 24`; pick by Fisher–Yates; the strip covers the corner's station range on the **outside** lane, trimmed symmetrically to at most 60 m. If candidates run out, use the longest unused straight that is not the START run: stations `[15, 55]` of it, lane drawn uniformly.
- Slick patches (`slicks` of them): candidates are corners with `r ≥ 15` that are not the first corner after the line and carry no strip; pick by Fisher–Yates; lane = inside lane for tiers ≤ 5, drawn uniformly above; range starts 20 % into the corner, length `clamp(40 % of the corner, 15, 40)` m.

**Step 11 — mirror.** If `mirror`, negate every angle and flip feature lanes (9.9).

### 12.3 Tier table

Radius weights are `radius:weight`.

| tier | lane pool | bridgeProb | radius weights | chicaneProb | chamferProb | hills | bankProb | strips | slicks |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 3 | 0 | 15:2 18:2 24:3 30:3 45:2 | 0 | 0 | 0 | 0.3 | 1 | 0 |
| 2 | 3 | 0 | 15:3 18:2 24:3 30:3 45:2 | 0.3 | 0.1 | 0 | 0.3 | 1 | 0 |
| 3 | 3, 3, 2 | 0.20 | 12:1 15:3 18:2 24:3 30:3 45:2 | 0.4 | 0.2 | 1 | 0.4 | 1 | 1 |
| 4 | 3, 3, 2 | 0.30 | 12:1 15:3 18:2 24:3 30:2 45:2 60:1 | 0.5 | 0.2 | 1 | 0.4 | 2 | 1 |
| 5 | 3, 3, 4 | 0.35 | 12:2 15:3 18:2 24:2 30:2 45:2 60:1 | 0.5 | 0.3 | 1 | 0.5 | 2 | 1 |
| 6 | 3, 4, 2 | 0.40 | as tier 5 | 0.6 | 0.3 | 2 | 0.5 | 2 | 2 |
| 7 | 3, 4, 2 | 0.45 | 12:3 15:3 18:2 24:2 30:2 45:2 60:2 | 0.6 | 0.3 | 2 | 0.5 | 2 | 2 |
| 8 | 3, 4 | 0.50 | as tier 7 | 0.7 | 0.4 | 2 | 0.6 | 2 | 2 |
| 9 | 3, 4 | 0.50 | 12:4 15:3 18:2 24:2 30:2 45:2 60:2 | 0.7 | 0.4 | 2 | 0.6 | 2 | 3 |
| 10 | 3, 4 | 0.55 | as tier 9 | 0.8 | 0.4 | 2 | 0.6 | 2 | 3 |

### 12.4 Guarantees and evidence

| guarantee | why it holds |
|---|---|
| Closes exactly | lattice path is closed; rounding preserves end points and headings (12.1) |
| No same-level self-intersection | no lattice node reused except X; decorations stay within 12 m of their own lattice line (deck half-width 6.5 + chicane bulge 5.4), lattice lines are 30 m apart; radii above 30 need a free inner node |
| Start straight ≥ 140 m, grid 50 m, head ≥ 90 m | START run is ≥ 6 edges (180 m), protected, end corners `r ≤ 20` |
| At least 2 lane-change zones | START straight (head ≥ 90 m) and the ZONE2 run (≥ 65 m) both qualify under the auto rule |
| Grade and vertical curvature inside limits | fixed ramp lengths of steps 8 and 9, reserved intervals never overlap |
| Minimum radius 12 m | smallest value in every radius list; legal for 2, 3 and 4 lanes |
| Same track on every device | integer draws and integer decisions only (1.2); the only non-integers written to the `TrackDef` are the constant `20√2` and elevation key stations, which are sums of deterministic piece lengths |

A prototype of steps 1–9 was run on 3,500 seeds (tiers 1–10; `vTopRef` 46, 64 and 88): closure error below 10⁻¹² m; smallest gap between non-adjacent parts of the track 11.6 m **beyond** the deck width (requirement 4 m); never fewer than 2 zone-capable straights; grade ≤ 10 % and κ_v inside its limits; no rejects and no exceptions. Steps 10 and 11 were not prototyped; they place features on existing geometry and cannot affect closure or clearance.

What comes out: 600–1,300 m, 7–10 lattice corners plus decorations, 2.7–3.6 zones on average. Reference laps in the prototype: 20–36 s for the Nib (`vTopRef` 46), about 18–35 s for test cars with top speeds of 64 and 88 m/s — all inside the 15–45 s window. There is deliberately **no** accept/reject loop on lap time; meta computes the lap count from the reference lap after compiling.

The compiler's validation (9.10) still runs on generated tracks as an assertion. A failure is a bug; the Daily Challenge then falls back to 02's rule (a seeded pick among shipped layouts).

---

## 13. Race modes

Event tables (which mode on which track, laps, field, durations) are 02's. This section is what the sim does for each mode. `RaceConfig` is in 15.2.

### 13.1 Rules common to all modes

- **Field**: 1–6 cars. Never more than 6 slotted cars at once in any mode (render budget).
- **Countdown**: 3.0 s, then GO. Launch rules 2.5.
- **Progress** `p` (2.3) orders the cars. Rank = descending `p`; ties to the lower car index. A deslotted car keeps its `p`.
- **Laps**: a lap is completed when `p` crosses a multiple of `L`. The crossing time is interpolated inside the tick: `t = t_tick + DT·(distance to the line at tick start) / (distance moved this tick)`. Lap 1 of a race is the standing lap (it starts at GO and includes the grid offset).
- **Sectors**: three equal thirds of `L`. **Checkpoints** every 50 m record each car's passing time; gaps shown on the HUD and all time margins are differences of passing times at the same checkpoint or at the line.
- **Finish** (lap modes): a car finishes on the tick its `p ≥ laps · L`. Its `totalTime` is the interpolated crossing time.
- **End of the event**: when every human car has finished or been eliminated, or `FINISH_TIMEOUT = 30 s` after the first finisher, whichever is first. Cars still running are ranked behind all finishers by `p`. A human cut off by the timeout gets `totalTime = time at cut-off + remaining distance / (L / its last lap time)`.
- **Results**: one `RaceResult` per human car (15.5).

### 13.2 Positions and overtakes

- `position{car, from, to}` events fire whenever rank changes.
- **Overtake** of B by A: A has been at least 2 m behind B (`p_A ≤ p_B − 2`), and now `p_A ≥ p_B + 2`, on a tick where A is slotted and B is tangible. Counted once per such crossing. If B is deslotted or ghosted on that tick it is a position gained, **not** an overtake, and the pair re-arms only after B is 2 m ahead again.
- Each overtake is tagged `boost` (A's burst active on that tick) and `draft` (A had `draft > 0` within the last 2.0 s). These feed `boostOvertakes` and `draftOvertakes`.
- The overtaking car gains 5 cu (once per rival per 10 s).

### 13.3 Race

| | |
|---|---|
| Field | 2–6 (02 uses 4 or 6); player's grid slot from the event |
| Length | `laps` from the event; for generated tracks 02's rule `round(100 / PL)` clamped 2…8 |
| Win | first car to finish; positions by finish order |
| Lose | nothing ends the race early; a deslot never retires a car |
| Notes | all contact, draft and boost rules as written; no catch-up of any kind in the physics |

### 13.4 Time Attack

| | |
|---|---|
| Field | 1 car, grid slot 0, plus up to 2 ghosts (15.6) that are drawn but do not exist in the sim |
| Length | one **out-lap** (from GO to the end of lap 1, untimed) then `laps` timed laps (02: 3 or 4); the event ends when the last timed lap is completed |
| Result | best timed lap (`bestLap`); `lapTimes` and `totalTime` cover timed laps only |
| Meter | at every line crossing that starts a timed lap the meter is set to exactly 25 cu (raised or cut), so every timed lap is comparable and a ghost link is fair. An active burst is not cancelled |
| Validity | every lap counts, including one with a deslot (it cannot be a good lap anyway) |
| Medals | thresholds come in `RaceConfig.medals`; the mode controller fills `medal` and `lapsUnder` |

### 13.5 Elimination

| | |
|---|---|
| Field | F cars (02: 6), player's grid slot from the event |
| Length | F − 1 laps |
| Rule | at the end of each lap the last car still running is eliminated. Exactly: for lap `k = 1 … F−1`, on the tick when all but one of the cars still alive have `p ≥ k·L`, the remaining one is eliminated — wherever it is, including deslotted |
| Win | the last car alive (the first of the final two across the line on lap F − 1) is 1st |
| Position | a car eliminated while `n` cars were alive is classified `n`th |
| Player out | the event ends 1.5 s after the player is eliminated, as a finished event with that position; `totalTime` = elimination time |
| Notes | an eliminated car follows the `ELIMINATED` state of 1.3. Two cars crossing in the same tick are ordered by interpolated time, then car index |

Starting last in a field of six means passing at least one car on lap 1. That is the mode's tension; the grid stagger is only 7 m per slot.

### 13.6 Duel

A Race with a field of 2 and the side-by-side start of 9.6 (rival on the best lane). Laps from the event. No other special rule.

### 13.7 Edge Run

Solo score attack on riding the edge.

| | |
|---|---|
| Field | 1 car, grid slot 0 |
| Length | fixed `duration` seconds from GO (02: 60–100 s); the score freezes on the tick the clock reaches it |
| Result | `edgeScore` = floor of the points; `totalTime` = duration |

Scoring, each tick while racing:

```
e_s    = edge            if ρ ≤ 1.0            // 0..1, section 3.1
       = 1               if 1.0 < ρ ≤ 1.15
       = 0               if ρ > 1.15
points += EDGE_PTS * e_s^2 * M * v * DT        // EDGE_PTS = 20 per metre on the edge
```

Chain multiplier `M` (starts at 1.0, maximum 5.0), judged corner by corner using `track.corners`:

- A corner is **scorable** for this car if the car can reach the edge in it: limit speed at ρ = 0.85 in the middle lane (3.1 helper, at the corner's largest `|κ_phys|`) is below the car's `vTop`. Corners the car takes flat out below the edge are ignored.
- While inside a scorable corner accumulate `heat = Σ e_s²·(v·DT) / (lane length of the corner)`.
- At the corner's exit: `heat ≥ 0.25` (hot) → `M = min(5.0, M + 0.5)`; `heat < 0.08` (cold) → `M = 1.0`; otherwise unchanged.
- A deslot sets `M = 1.0`. Nothing else is lost.
- Events: `edgeCorner{corner, heat, M}` at each exit.

Calibration from the reference driver: at ρ target 0.96 the average heat per corner is 0.29–0.35 (hot), at 0.90 it is 0.06–0.07 (cold), at 1.0 about 0.55. Reference base points at `M = 1` for the Nib: 4,550 / 3,710 / 4,190 in 60 s and 6,140 / 4,570 / 5,470 in 75 s on tracks A / B / C; with the chain a clean reference run is expected at 3–4 times that. Driving faster always scores more (more corners per second), so there is no reason to crawl.

### 13.8 Overtake Rush

Solo against recycled traffic; the score is the number of overtakes.

| | |
|---|---|
| Field | player on grid slot 0 plus **5 traffic cars** (4 on a 2-lane track) |
| Length | fixed `duration` seconds from GO (02: 75–90 s) |
| Result | `overtakes` (the rush count); ties are not broken |

Traffic:

- Stats: `RaceConfig.traffic.stats` (02: the class reference car at the event's level).
- Start: at stations +60, +110, +160, +210, +260 m; lanes drawn so that neighbours in that list are in different lanes.
- Driving (a `traffic` driver, implemented with the same `CarInput`): holds its lane, follows the lane's limit-speed profile at target ratio `ρ_t`, capped at `f_v · vTop`, never boosts.
- Pace level `k = floor(overtakes / 4)`: `f_v = min(0.92, 0.66 + 0.03·k)`, `ρ_t = min(0.80, 0.45 + 0.04·k)`. So the first passes are easy and each group of four gets harder.
- From level 3, a traffic car entering a zone arms one lane change with probability 0.3 (direction drawn); the normal clear rule applies.
- **Recycling**: a traffic car more than 50 m behind the player is removed and re-placed at the first station at or beyond `p_player + 240 + 20·int(rng·4)` that is on a straight (no curve within 10 m) with no car within 30 m in the drawn lane. The lane is drawn among lanes that keep at least one lane free of traffic within ±25 m of that station. It appears at its own target speed.
- A pass of a given traffic car counts **once per placement**, by the overtake rule of 13.2.
- Contact follows 6.1; hits count toward `hitsGiven`. A deslot costs time and nothing else.

### 13.9 Versus (two players, one device)

A Race with two human cars (inputs per 8.3/8.4) and 0, 2 or 4 AI cars. Side-by-side start: the humans at station −6 m in lanes 0 and `lanes − 1`, swapped on every rematch; AI on slots 2 and up. Laps `round(75 / PL)` clamped 2…6. `RaceResult.context = "versus"` for both.

### 13.10 Summary

| Mode | Cars | Ends when | Score | Sim extras |
|---|---|---|---|---|
| Race | 2–6 | humans finished (30 s timeout after the winner) | position | — |
| Time Attack | 1 (+ghosts) | out-lap + N timed laps done | best lap | meter reset each timed lap |
| Elimination | F | one car left, or player out | position | last car out each lap |
| Duel | 2 | as Race | win / lose | side-by-side start |
| Edge Run | 1 | clock | points | chain multiplier |
| Overtake Rush | 1 + 5 traffic | clock | overtakes | traffic pace levels, recycling |
| Versus | 2 humans + 0–4 AI | as Race | position | side-by-side start |

Daily Challenge and Ranked are wrappers (02, ranked design) around these modes on generated tracks; they add no sim rule.

---

## 14. Feel

### 14.1 What the first 60 seconds must teach

The first minute is 02's **shakedown** (alone on T1 in the Nib, 2 laps, cannot be failed) and the start of the first race. Lamp Loop (10.1) was built for it. Shakedown rules: `{ stabDrainScale: 0.6, deslotTime: 0.8, startCu: 0 }`; every other event uses the defaults.

What happens on lap 1 if the player simply holds the throttle (measured):

| time | station | what the physics does | lesson |
|---|---|---|---|
| 0.0 s | 0 | launch; 20 m/s after 1.2 s | **Hold = go.** It is immediate and strong |
| 4.0 s | 100 | enters the banked bowl at 40 m/s; ρ climbs 0.87 → 1.0 through it; tail out 9°, sparks, the meter ticks | **The edge is where the speed and the charge are.** It cannot go wrong here: from a standing start the bowl peaks at ρ = 1.01 |
| 6.3 s | 200 | 44 m/s; corner 2 (r 40) allows 31. A lift of about 0.5 s (24 m) is needed | **Release before the corner.** The "let go" prompt belongs here, at station 195–200 |
| 7.0 s | 231 | if the throttle was never released: deslot, 7 m into the corner | **Too fast for too long = off.** Back on the track in 0.8 s here (1.8 s in real events) |
| 9–13 s | 297–432 | back straight: dashed zone, glowing charge strip in the right lane | **Flick to change lane where the lines are dashed.** The strip is the reason to try it. Recommended place for the lane prompt (rather than the short zone 20 m after the start) |
| 13 s | 447 | corner 3 (r 24): 42 → 23 m/s, a 0.8 s brake starting 27 m out | **Tighter corner, longer release** |
| 17 s | 577 | corner 4 (r 14): 38 → 17 m/s, braking from 25 m out | **The slowest corner comes last**, then the main straight to recover |
| 20–24 s | 649 | lap done (reference standing lap 20.3 s) | lap time shown; lap 2 repeats the same four corners so the player beats it at once |

Requirements that make this work, all specified above: thrust is instant enough to feel (motor ramp 0.09 s) but a lift is gentle at first (brake delay 0.05 s, ramp 0.2 s); the first corner is flat out and already on the edge; the first deslot comes from the second corner, 7 s in, for exactly one reason; the four corners rise in severity 1, 2, 3, 5 and repeat every 20 s.

Boost is taught in the first race, not in the shakedown: every car starts a race with one cell, and the main straight after corner 4 is where a burst is safe (02 §12 owns the prompt).

### 14.2 The five most likely ways this feels bad, and the rules that prevent each

**1. "I flew off and I don't know why."**
- One cause only: the stability buffer reached zero (3.4). No hidden conditions.
- The limit announces itself: a corner's load arrives over 8 m (9.7); the top 7.8 % of corner speed is a visible, audible state (slide to 10°, sparks, squeal, 3.1/3.3) before anything drains.
- The buffer buys reaction time: 5 % too fast lasts 3.4 s, 10 % lasts 1.6 s (3.2). Measured for the Nib: releasing at the first metre of a corner saves an entry up to 31–42 % too fast; releasing 4–8 m into the corner still saves 25–29 %. What cannot be saved is a big overspeed the player understands.
- One contact can never take a full buffer to zero (6.1).
- Corner severity and crest hazards are in the track data for signs (9.7).

**2. "The throttle is a switch. Corners are twitchy and tiring."**
- Motor ramp, brake delay and brake ramp (2.5) turn taps into trims: a 100 ms tap or lift is about ±4 % of corner speed, half the width of the edge zone.
- The motor ramp scales with thrust (2.2), so that figure is the same in every class.
- A driver limited to 4 taps per second is within 0.2–0.5 s per lap of a perfect controller and does not deslot, in the slowest car and in the fastest (2.5).
- Long corners are usually banked (flat out or nearly) on the early tracks; hairpins are short.

**3. "One mistake ended my race" — or the opposite, "crashing doesn't matter."**
- A deslot costs 2.3–2.5 s (3.6): about 10 % of a lap, 2–3 % of a race. You lose places, not the event.
- You come back where you left, with full stability, intangible until clear, with your meter intact.
- It still matters: the clean-lap bonus is gone, an active burst is lost, and in Elimination it usually costs the round.

**4. "Traffic is unfair: I was stuck, I was punted, my lane change didn't happen."**
- Every straight of 65 m or more is a zone (5.1); the three example tracks have one zone per 216–341 m.
- A request is armed and shown until it happens; if it cannot happen the sim says so (`laneDenied` with a reason) and drops it instead of firing late (5.3).
- The clear test includes closing speed, so a change never puts a car into another (5.5); side-by-side lanes never touch.
- The car behind pays 1.5× in a bump and a nudge under 1.5 m/s costs nothing (6.1). After a crash, the returning car is a ghost, so nobody is hit while restarting (3.6).
- Draft gives the follower 1–3 m/s by the end of a straight (6.3): being behind is an opportunity, not a wall.

**5. "It's a time trial with cars in the way; everyone queues in one lane."**
- Lanes are measurably different, corner by corner (Nib, isolated corner between long straights, seconds per lane step):

| corner | faster lane | by |
|---|---|---|
| 45° (r 12–30) | outside | 0.03–0.09 s |
| 90° (any radius) | none | ≤ 0.03 s |
| 180° (any radius) | inside | 0.07–0.12 s |

- On a plain loop the lane on the inside of the loop is faster overall (track A 0.08–0.13 s per lane, track B 0.31–0.45 s); on a figure-8 all lanes are equal (track C within 0.14 s).
- The counterweights are placed on purpose: charge strips on the slow lane (15 cu ≈ 0.2–0.3 s of boost), slick patches on the popular lane, draft only directly behind, +5 cu per overtake, a zone before every corner so the choice is remade several times a lap.
- Contact is real: cars cannot pass through each other, so the fast lane is also the blocked lane.

---

## 15. Interfaces to the other domains

Names are indicative; shapes and definitions are the contract.

### 15.1 What `src/core` exposes

| function | purpose |
|---|---|
| `compileTrack(def, { reverse, mirror }) → Track` | 9.7; throws on any validation error of 9.10 |
| `generateTrackDef({ seed, tier, vTopRef, lanes }) → TrackDef` | section 12 |
| `statsFromEffective(effectiveStats) → CarStats` | 2.1, 2.2 |
| `createRace(config) → Race` | 15.2 |
| `race.step(inputs)` | one tick; `inputs[carIndex]` is a `CarInput` |
| `race.snapshot()` | 15.3 (reuses its buffers) |
| `race.drainEvents()` | 15.4 |
| `race.result(carId)` | 15.5, once the race is `DONE` |
| `limitSpeed(track, stats, s, lane, rho)`, `brakeDist(stats, v0, v1)`, `poseAt(track, s, d)` | helpers for AI, HUD, render |
| `referenceRun(track, stats, opts)` | 15.7 |
| `recordLap(race, carId) → LapTrace` | 15.6 |

### 15.2 `RaceConfig` (from meta / the mode screen)

```json
{
  "mode": "RACE",                         // RACE | TA | ELIM | DUEL | EDGE | RUSH | VERSUS
  "track": { "id": "lamp_loop", "reverse": false, "mirror": false },   // or { "def": <TrackDef> } for generated tracks
  "seed": 123456789,                      // race PRNG: traffic lanes and respawns, anything else that needs a draw
  "laps": 3,                              // RACE, DUEL, VERSUS; TA = timed laps; ELIM ignores it
  "duration": 0,                          // EDGE, RUSH: seconds
  "cars": [
    { "id": "player", "driver": "human:0", "stats": { }, "gridSlot": 5, "lane": null },
    { "id": "ai1",    "driver": "ai:pip",  "stats": { }, "gridSlot": 0, "lane": null }
  ],
  "traffic": { "stats": { }, "count": 5 },                    // RUSH only
  "rules": { "stabDrainScale": 1.0, "deslotTime": 1.8, "startCu": 25 },
  "medals": { "bronze": 0, "silver": 0, "gold": 0, "volt": 0 }   // TA only, seconds
}
```

`stats` is an `EffectiveStats` (02 §1.6). `lane` overrides the slot's lane (for `avoidLane`, 9.6). `rules` are 1.0 / 1.8 / 25 everywhere except the shakedown.

### 15.3 Snapshot (to render, HUD, audio, AI; every tick)

Per car:

```json
{
  "id": "player", "mode": "RACING", "ghost": false,
  "p": 1234.5, "s": 585.7, "lane": 1, "d": 0.0, "v": 31.2, "aLong": -12.4,
  "throttle": false, "motor": 0.0, "brakeLvl": 0.8,
  "rho": 0.93, "edge": 0.53, "over": 0.0, "stab": 0.88, "phi": 5.2, "load": 1.0,
  "draft": 0.4, "draftTarget": "ai2",
  "cu": 41.0, "boosting": false, "boostT": 0.0,
  "lc": { "state": "ARMED", "dir": 1, "count": 1, "u": 0.0, "from": 1, "to": 2, "slope": 0.0 },
  "onStrip": false, "onSlick": false, "light": false,
  "lapsDone": 1, "lastLap": 21.34, "bestLap": 21.34, "pos": 3
}
```

`stab` is `S / stabMax`. Race-level: `state`, `time` (s since GO, negative in the countdown), `tick`, and per mode `edge: { score, M }`, `rush: { count, level }`, `elim: { alive, lap }`, `clock` (remaining seconds).

AI may read: the compiled track, its own car's snapshot, and for other cars only `p, s, lane, d, v, mode, ghost, lc.state, lc.to, boosting`. That is what a human can see.

### 15.4 Events (drained every tick)

`countdown{n}`, `go`, `launch{car, kind}`, `edgeEnter{car}`, `edgeExit{car}`, `overLimit{car}`, `deslot{car, pos, v, vFrac, tangent, side, cause, by}`, `reslot{car}`, `ghostEnd{car}`, `laneArmed{car, dir, count}`, `laneCancel{car}`, `laneStart{car, from, to}`, `laneEnd{car, lane}`, `laneDenied{car, reason}`, `sideRub{car, other}`, `bump{rear, front, closing, kind}` (`kind`: `push` at most every 0.5 s per pair, or `bump`), `draftEnter{car, target}`, `draftExit{car}`, `boostFire{car}`, `boostEnd{car}`, `boostEmpty{car}`, `cellFilled{car, cells}`, `stripEnter{car}`, `stripExit{car}`, `slickEnter{car}`, `light{car, on}`, `sector{car, index, time}`, `lap{car, lap, time, clean, best}`, `finalLap{car}`, `overtake{by, of, boost, draft}`, `position{car, from, to}`, `finish{car, pos, time}`, `eliminated{car, pos}`, `edgeCorner{car, corner, heat, M}`, `rushPass{count, level}`, `trafficSpawn{car}`, `raceEnd`.

### 15.5 `RaceResult` (to meta)

Field names, types and the JSON shape are exactly 02 §1.5. Sim-side definitions, where the sim has to decide something:

| field | definition in the sim |
|---|---|
| `position`, `positionAtLapEnd` | 13.1, 13.5; rank at each of the player's own line crossings |
| `totalTime`, `lapTimes`, `bestLap` | 13.1; Time Attack: timed laps only; Edge Run and Overtake Rush: `totalTime` = duration; Elimination: time of elimination if eliminated |
| `marginToNext` | winner: second place's finish time minus the winner's (13.1 estimate if second did not finish); otherwise minus (player's time − winner's time) |
| `fastestLapOfRace` | the player's best lap is ≤ every other car's best lap |
| `deslots` | number of `deslot` events for the car |
| `nearSaves` | times `S` fell to ≤ 10 % of `stabMax` and later rose to ≥ 50 % with no deslot in between |
| `maxDeslotSpeedFrac` | largest `v / vTop` at a deslot |
| `edgeTime` | seconds racing with `0.85 ≤ ρ ≤ 1.15` — the band in which the edge charges (7.2). This is the band 02 leaves to this document |
| `longestEdgeChain` | longest uninterrupted stretch in that band, seconds |
| `edgeScore` | 13.7 (0 in other modes) |
| `overtakes`, `boostOvertakes`, `draftOvertakes`, `timesPassed` | 13.2 |
| `boostsFired` | `boostFire` events |
| `draftTime` | seconds with `draft > 0` |
| `laneChanges` | lane changes that completed (an aborted change does not count; a double change counts 2) |
| `laneTime[i]` | seconds racing in lane index `i`, from the first line crossing; while changing, the time goes to the destination lane |
| `hitsGiven`, `hitsTaken` | bumps (closing ≥ 1.5 m/s) as rear / front car; pushes are not hits |
| `cleanLaps` | completed laps with no deslot, no side rub and no bump given or taken |
| `ledLaps` | entries equal to 1 in `positionAtLapEnd` |
| `distanceM` | `Σ v·DT` while racing |
| `medal`, `lapsUnder` | mode controller, from `RaceConfig.medals` |

`resultId`, `context`, `trackSlot`, `classId`, `carId`, `finished`, `fieldSize`, `gridPos` are passed through or set by the mode controller.

### 15.6 Ghost data: `LapTrace`

A ghost is a recording of where the car was, so it replays identically everywhere. The sim records one trace per completed lap:

```
LapTrace v1
  lapTicks   uint24     lap time in ticks of 1/120 s
  v0         uint8      speed at the line, units of 0.5 m/s
  lane0      2 bits     lane at the line
  gates[]    one entry per GHOST_GATE = 10 m of station, in order:
               dt      uint8    ticks from this gate to the next; 255 = escape, followed by a uint16
               lane    2 bits   logical lane at the gate
               flags   2 bits   bit 0 burst active, bit 1 deslotted
```

About 1.5 bytes per 10 m: an 880 m lap is ~135 bytes, ~180 characters in base64url. Whoever owns the challenge link wraps this with the track key (track id + variant, or the generator inputs), the car's class and a version.

Playback (render-side, no sim car): station at time `t` by linear interpolation between gate times; lateral position from the lane sequence using the 18 m lane-change curve (5.4); slide angle recomputed from speed and curvature with full stability (visual only). A ghost never collides, drafts or blocks.

### 15.7 The reference driver

All lap times in this document come from this driver. It is the physics-side definition of a good, repeatable lap and the regression oracle for physics changes.

1. For a chosen lane, compute the limit-speed table at target ratio `ρ*` (default **0.96**) with the helper of 3.1, including bank, crest, slick and `trackGrip`, capped at `1.3·vTop`.
2. Backward pass, three times round the loop: `v_t[i] = min(v_lim[i], sqrt(v_t[i+1]² + 2·dec·Δ))` with `dec = 0.92·brake + c0 + AERO·v_t[i+1]²` and `Δ` the lane length of one sample.
3. Each tick: look ahead to station `s + 0.10·v + 1.0 m`; `throttle = (v < v_t there)`.
4. No lane changes, no boost. From a standing start on the line; lap 1 is the standing lap, lap 3 the flying lap.

`referenceRun` returns lap times per lane, the best lane, edge seconds and edge base points; the Node tool in `tools/` writes them to `track.par` for every shipped layout, variant and class reference car.

Relation to 02's REF bot (the AI at skill 1.00): the AI domain owns that bot and it produces the shipped `ref` blocks. It should lap within 1 % of this driver at ρ* 0.96 in the best lane; if it cannot, the AI designer and this document reconcile before objectives are tuned.

### 15.8 Where this document differs from 02, and requests

| # | topic | this document | 02 text affected |
|---|---|---|---|
| 1 | Gear tuning | `gearTop = 1 + 0.010 g` (measured: with 0.025 short gearing loses everywhere) | §5.1 formula and table |
| 2 | Squeeze, jump, tunnel | (stretch). v1 stand-ins: pinch on T8, third crest on T7, cosmetic tunnel flag on T9 | §1.2 slot features; T7 becomes reversible |
| 3 | T1 shape and laps | rounded rectangle with a banked bowl; reference laps T1 18.7 s, T2 22.9 s, T3 28.0 s | §1.2 assumed laps (inside the 20 % rule) |
| 4 | Boost capacity | `boostCap` lengthens each burst; the meter is always 3 cells | §1.6 wording "capacity" |
| 5 | `edgeTime` band | 0.85 ≤ ρ ≤ 1.15 | §1.5 |
| 6 | Layout count | 11 slot layouts + 5 reserve layouts (stretch) | — |

Needs from other domains:

| from | need |
|---|---|
| Meta (02) | `EffectiveStats` inside the accepted range of 2.1; `RaceConfig` per 15.2; lap counts and durations; apply the gear correction |
| AI | drivers that output only `CarInput` from the observations of 15.3; the `traffic` driver of 13.8 (lane-holding, pace by level); a skill-1.00 bot within 1 % of 15.7; launch reaction times; no more than one defensive lane change per zone is recommended (the sim allows two) |
| UI | input capture exactly per section 8; HUD for ρ / edge, stability, 3-cell meter, armed-lane arrow and denial cue, corner-severity signs and brake markers from `track.corners` and `brakeDist`; shakedown prompts at the stations of 14.1 |
| Render | interpolation between snapshots; deslot tumble and drop-in inside `deslotTime`; ghost look; dashed dividers in zones; strip, slick, pinch and crest visuals; bridge decks and pillars from `track.bridges`; body yaw from `phi` about the guide |
| Audio | hooks on the events of 15.4 (edge squeal from `edge`, sparks from `edge + over`, motor pitch from `v`, bump intensity from `closing`) |
| Tools | a Node runner for `referenceRun` over all layouts, and the acceptance tests of section 16 |

---

## 16. Acceptance values

`src/core` should reproduce these within ±1.5 % unless a tolerance is given. They were produced by the rules above with `DT = 1/120`.

| # | test | expected |
|---|---|---|
| 1 | Nib L0, flat straight, standing start | 0–20 m/s 1.22 s; 0–40 m/s 4.03 s; 39.7 m/s after 100 m; top speed 46.0 ± 0.1 |
| 2 | Nib L0 braking from release | 46 → 20 m/s in 0.98 s / 34 m; 46 → 0 in 1.68 s / 40 m |
| 3 | Nib L0, permanent burst / permanent full draft | top speed 52.9 / 49.6 m/s |
| 4 | Nullpoint L6 | 0–40 m/s 1.01 s; top 82.4; boosted 94.8; `motorRamp` 0.185 s |
| 5 | Constant ρ = 1.10 from a full buffer of 1.0 | deslot after 1.61 s ± 0.02 |
| 6 | Track lengths and closure | A 648.770 m, B 682.093 m, C 879.498 m (± 0.001); end point within 0.001 m of the start |
| 7 | Track C elevation | max grade 9.9 %; κ_v within ±0.0044; 6.00 m at station 437.65 |
| 8 | Reference flying laps, Nib L0, best lane | A 18.71 s (lane 0), B 22.86 s (lane 2), C 28.01 s (lane 1) |
| 9 | Reference flying laps, Nullpoint L6, best lane | A 13.09 s, B 16.27 s, C 19.66 s |
| 10 | Nib L0, throttle held from a standing start on track A, middle lane | peak ρ in the bowl 1.01 ± 0.02; deslot at station 231 ± 3 m, 7.0 ± 0.1 s |
| 11 | Nib L0 flying through the bowl flat out from 43.5 m/s | lane 0: peak ρ 1.16, stability falls to 0.63; lane 2: peak ρ 1.05, stability stays above 0.98 |
| 12 | Reference driver at ρ* 1.04 / 1.15 on A, B, C (Nib L0) | 1.04: no deslot, laps 18.40 / 22.41 / 27.45 s; 1.15: deslots on all three |
| 13 | Forced deslot of the reference driver on track B | lap-time cost 2.3–2.6 s in corners |
| 14 | One cell fired at 20 m/s, Nib L0, straight | 5.3 m ahead of the unboosted car when the burst ends, 13.9 m after 3 s |
| 15 | Bump, equal masses, closing 5 m/s | rear −3.125 m/s and −0.225 stability; front +3.125 m/s and −0.15 |
| 16 | Generator, 1,000 seeds per tier | every track compiles; closure < 10⁻⁹ m; clearance ≥ deck width + 4 m; ≥ 2 zones |
| 17 | Same seed, two JavaScript engines | byte-identical `TrackDef` and identical `RaceResult` for scripted inputs |
| 18 | Nib L0 arrives at an r 20, 90° corner (middle lane) and releases exactly at the corner start | at 1.30 × the limit speed: no deslot; at 1.40 ×: deslot |

---

## 17. Constants

| name | value | section |
|---|---|---|
| `DT` | 1/120 s | 1.1 |
| `MAX_STEPS_PER_FRAME` | 6 | 1.1 |
| `G` | 9.81 m/s² | 2.6 |
| `LANE_W` | 3.0 m | 0.2 |
| `CAR_LEN`, `CAR_WID`, `GUIDE_FWD` | 4.0, 1.8, 1.4 m | 0.2 |
| `BASE_ACCEL`, `BASE_VTOP`, `BASE_GRIP`, `BASE_BRAKE` | 24.0 m/s², 46.0 m/s, 24.0 m/s², 26.0 m/s² | 2.1 |
| `BASE_STAB`, `BASE_STAB_REC`, `BASE_BOOST_DUR` | 1.0, 0.50 /s, 1.20 s | 2.1 |
| `BOOST_POW`, `BOOST_TOP` | 1.6, 1.15 | 2.1, 2.2 |
| `MAG_SHARE` | 0.45 | 3.1 |
| `AERO` | 0.0016 /m | 2.6 |
| `DRAG_ROLL`, `MAG_DRAG` | 1.0 m/s², 0.06 | 2.2 |
| `MOTOR_RAMP` | 0.09 s × clamp(accel/30, 1, 2.5) | 2.2 |
| `BRAKE_DELAY`, `BRAKE_RAMP` | 0.05 s, 0.20 s | 2.5 |
| Launch | held ×0.85 for 0.6 s; perfect window 0.20 s, ×1.20 for 0.8 s, +10 cu | 2.5 |
| `EDGE_LO` | 0.85 | 3.1 |
| `LOAD_MIN`, `LOAD_MAX` | 0.2, 1.8 | 3.1 |
| `BANK_GAIN` | 1.5 | 3.1 |
| `DRAIN_1`, `DRAIN_2` | 5.5, 7.0 | 3.2 |
| `PHI_EDGE`, `PHI_OVER`, `PHI_STAB` | 10°, 20°, 25° | 3.3 |
| `PHI_RISE`, `PHI_FALL` | 10 /s, 6 /s | 3.3 |
| `SCRUB_LO`, `SCRUB_HI` | 0.10, 0.30 m/s² per degree | 3.3 |
| `DESLOT_TIME`, `GHOST_MIN` | 1.8 s, 1.2 s | 3.6 |
| `SLICK_GRIP` | 0.70 | 4.3 |
| `STRIP_RATE` | 0.3 cu/m | 4.4 |
| `ZONE_LEAD_IN`, `ZONE_LEAD_OUT`, `ZONE_MIN` | 10 m (20 m after the line), 15 m, 40 m | 5.1 |
| `LC_LEN`, `LC_MARGIN`, `LC_MAX_PER_ZONE` | 18 m, 2 m, 2 | 5.3, 5.5 |
| Side rub | −0.10 stability, speed × 0.97 | 5.5 |
| `BUMP_PUSH_DV`, `RESTITUTION`, `BUMP_HIT` | 1.5 m/s, 0.25, 0.03 per m/s | 6.1 |
| Bump hit factors and caps | front ×1.0 cap 0.50; rear ×1.5 cap 0.75; pair cooldown 0.35 s | 6.1 |
| `DRAFT_LEN`, `DRAFT_FULL`, `DRAFT_AERO`, `DRAFT_MIN_V`, `DRAFT_CHARGE` | 28 m, 6 m, 0.5, 15 m/s, 3 cu/s | 6.3 |
| Meter | 75 cu, cell 25 cu, `START_CU` 25 | 7.1 |
| `EDGE_CHARGE` | 6 cu/s, none above ρ 1.15 | 7.2 |
| Bonuses | clean lap +10, overtake +5 (10 s per rival), perfect launch +10 | 7.2 |
| Boost buffer | 0.35 s | 7.3 |
| Flick thresholds | lane 28 px, boost 34 px, window 180 ms, dominance 1.5:1, refractory 120 / 250 ms | 8.1 |
| Sample step, `κ` smoothing, bank smoothing | 1 m, 9 samples, 13 samples | 9.7 |
| `BRIDGE_HEIGHT`, `BRIDGE_MIN_CLEAR` | 6.0 m, 5.0 m | 9.5 |
| Elevation limits | grade ≤ 0.12; κ_v −0.012 … +0.020 | 9.4 |
| Grid | slot k at −(6 + 7k) m; grid piece ≥ 45 m | 9.6 |
| Generator lattice | 30 m | 12 |
| `FINISH_TIMEOUT` | 30 s | 13.1 |
| Overtake hysteresis | 2 m | 13.2 |
| `EDGE_PTS`, chain | 20 per m; hot ≥ 0.25 (+0.5, max 5.0), cold < 0.08 (reset) | 13.7 |
| Rush traffic | 5 cars; level every 4 passes; `f_v` 0.66 + 0.03k ≤ 0.92; `ρ_t` 0.45 + 0.04k ≤ 0.80; recycle 50 m behind → 240–300 m ahead | 13.8 |
| `GHOST_GATE` | 10 m | 15.6 |

---

## 18. Stretch list (cut cleanly, in this order of value)

| item | what it would add | what it needs |
|---|---|---|
| Reserve layouts 12–16 | variety for free play, Versus, Daily fallback | authoring only |
| Squeeze sections | lanes merge 3 → 2 for 60–100 m, forcing order | a merge rule (which car yields), lane tables that change count mid-track, AI support. v1 uses the pinch (4.3) |
| Jumps | a gap with a minimum entry speed; too slow = deslot | an airborne state, landing stability hit, irreversible layouts |
| Tunnels | cosmetic cover over a station range | render only (`tunnel` feature flag already in the schema) |
| Progressive banking | outer lanes banked steeper, making the outside lane of a bowl the fast one | `tanBank` per lane |
| Down-flick to cancel armed lane requests | one more gesture | UI only |
| Gamepad input | — | UI only |
| "Hold to brake" inverted throttle option | accessibility | UI only |
| Endless Overtake Rush | arcade variant: 30 s clock, +4 s per pass, traffic pace keeps rising | mode controller only |
| Duel knockout | the duel ends early if the gap exceeds 6 s | mode controller; conflicts with 02's `ledLaps` and `margin` stars, so off by default |
| Generator: larger lattice for fast classes | 40 m lattice when `vTopRef ≥ 70`, for wider corners | generator parameter; invariants unchanged |
