# Review r1 — racing, physics and AI (as a player would feel them)

Reviewer run 2026-12-13. Review only: no file under src/, styles/, tests/, index.html, sw.js or the manifest was touched.
Scratch scripts live in `/tmp/vlr/*.mjs` (harness.mjs = real AI field + a scripted "human" car with per-tick sanity checks).
They import the repo's own modules and tools (tools/sim-race.mjs `buildEvent` / `runEvent`, tests/app/fakes.mjs `makeHarness`).

## What was run
- `node tools/sim-race.mjs --track Tn --repeat 8`, all 11 layouts (88 all-AI races): 1,000 overtakes, 54 deslots, **0 bumps**, 0 unfinished.
- `node tools/sim-smoke.mjs --modes`: all seven modes run; 143–1948× real time.
- `node --test tests/core/ tests/app/` → 114 / 114 pass, 83 s.
- ~250 headless races with a scripted human in real AI fields (flat-out, rammer at ρ* 0.93–1.0, slow ρ* 0.6–0.82, random lane
  requests, random boosts, parked), checking every tick for teleports, same-lane interpenetration of racing cars, NaN, negative speed.
- Every career mode through the real session controller (makeHarness + bot or scripted input): L1E6 ELIM, L1B DUEL, L1E3 TA,
  L1E5 EDGE, L1E7 RUSH, versus series on T1 / T6 / T9, ghost link record → payload → validate → race (T2, T8), Daily specs over 200 days.
- Browser (`index.html?debug=1&nosw=1`, tools/shot.py, every screenshot looked at): quick race with real held Space (0 → 21.8 m/s),
  release (→ 0 in 1 s), ArrowLeft arms lane, ArrowRight in the right-most lane refused, ShiftLeft fires boost; pointer events on #hud:
  hold = throttle, flick right / up = lane / boost, a flick from a lifted thumb changes lane with throttle off; flat-out deslot at
  231 m on Lamp Loop with tip and holo re-slot; ELIM L1E6, RUSH L3E3, EDGE L3E5 to results; a `#g=` link on a fresh save → deferred →
  challenge card after unlock → race → "Ghost beaten +350" results.

## Findings (most severe first)

### 1. MAJOR (core) — Overtake Rush: skill barely moves the score; on a 2-lane track traffic walls the player off
- Pass count is set by how fast recycled traffic is met, not by driving. AI stand-in (`ai:wren`) 80 s, seeds 1–2:
  T1 skill 0.4 → 7 / 8 passes, skill 1.0 → **10 in 6 of 6 seeds**; T3 5–8 vs 10 (6 of 6); T6 10 vs 11–14; T8 6 vs 9–11.
  Daily Rush on generated 2-lane tracks: 2026-12-10 skill 0.6 = 4 = skill 1.0; 2026-12-31 8 = 8.
- T9 Cold Snap (2 lanes, career L5E5 "Avalanche"): two traffic cars run abreast and block both lanes within 40 m ahead
  **29.5 % of the session, longest wall 34.6 s** (skill 1.0, 6 seeds; passes 5–9). Same measure: T1 0.3 %, T3 0.8 %, T8 0.5 %, T6 / T11 0 %.
  Trace (`node /tmp/vlr/rush9.mjs T9 glint 1`): 45.8 → 66.9 s the player sits 6–9 m behind traffic0 (lane 0) with traffic1 alongside
  in lane 1, both at the same speed; traffic even re-passes the player. A perfect driver queues 38.6 s of 80.
- 1 in 5 Daily Rush days is on a 2-lane generated track (6 of 29 Rush days in 200 days), so this reaches the Daily too.
- Why it matters: Rush is a score mode; medal bands cannot separate players when the count saturates (the balance note already sees
  L5E5 / L6E4 saturating). Repro: `/tmp/vlr/rushwall.mjs`, `/tmp/vlr/rush.mjs`, `/tmp/vlr/dailyrush.mjs`.
- Fix ideas: never let two traffic cars sit abreast within ±30 m (re-place the later one, or have it hold back) — on 2-lane tracks
  always; make the re-placement distance time-based (a few seconds ahead at the player's speed) so a faster driver meets traffic
  sooner; then re-run tools/ref-laps.mjs (RUSH ref values) and the balance thresholds.

### 2. MINOR (core) — Finished cars drive into each other and stay merged for the whole parade
- After 1 s a finished car is intangible and cruises at 15 m/s, but the snapshot keeps `ghost: false`, so the renderer
  (renderer.js 534, 636) draws it solid. A finisher that arrives behind another passes into it and both then hold the same speed.
- T6 seed 1, stand-in skill 0.6 (`node /tmp/vlr/postfinish2.mjs`): nell / arvid lane gap +5.66 m at 117 s, −2.51 m from 118 s to
  150 s (4 m cars, 1.5 m interpenetration, both FINISHED, both ghost=false). 4 of 36 races show it (`/tmp/vlr/postfinish.mjs`);
  142–604 ticks of it happen before DONE, i.e. ahead of a player who is still racing to the line, the rest behind the results card.
- Fix: flag finished-intangible cars `ghost: true` (drawn translucent like a re-slot), or let finished cars keep a gap to the
  finished car ahead (follow it instead of a flat 15 m/s).

### 3. MINOR (core) — A stopped car is a permanent wall; the race can stall for ever
- Outside a zone nobody can leave the lane and a braked car cannot be pushed, so every car arriving behind a stopped car in its lane
  waits until it moves. `/tmp/vlr/park.mjs` (player releases throttle at 20 s, or never launches):
  T1 / T2 / T3 / T6 / T9, grid 1–3: 1–5 AI cars trapped per race; a player who does not launch keeps the car behind him on the grid
  for the whole race (ines p −12 at the end on T1); **T6 grid 1 and grid 3, stop at 20 s: no car ever finishes, race not DONE at 397 s**
  (all five AI queued behind the stopped player on two laps).
- Who meets it: a beginner who lets go in a corner for a while, a distracted player (only a hidden tab pauses), a versus player who
  stops in front of the other (the one behind can do nothing). Fix idea: a car stationary for more than ~2 s while others queue behind
  it turns ghost (marshal rule) until it moves, or allow a lane change from (near) standstill outside zones.

### 4. MINOR (core: src/core/ai) — The AI never makes contact; Roxy's bump and the `pusher` trait never show
- 0 bump events in 88 all-AI races; the scripted player took **0 hits in ~70 races** (rammer, slow, blocking from pole); Roxy's duel
  L2B, 6 seeds: 0 bumps (`node tools/sim-race.mjs --event L2B --human 0.8 --seed n --log --short`). Bumps only ever come from the player.
- 03 §1.9 / §2 give Roxy a bounded bump on straights and `pusher` drivers (Roxy, Kofi) pushes; without them the named drivers feel the
  same in traffic and pillar 2's "cars bump" only exists when the player does it. Not unfair, just sterile.

### 5. POLISH (core: src/core/ai) — Rival duels are often processional
- 60 duels (L1B–L6B × 10 seeds, stand-in 0.85, `/tmp/vlr/duel.mjs`): 26 had zero overtakes, the lap-1 leader won 45, 6 of the
  15 lead changes came from a deslot. With two cars of equal pace the start decides most duels.

### 6. POLISH (core: src/core/ai) — AI boosts are worth little
- Skill 0.9, no noise, 5 laps, boost on vs off (`/tmp/vlr/boost.mjs`): T1 0.38 s for 6 cells (0.06 s per cell), T2 0.07, T10 0.07,
  T3 0.21, T6 0.12, T8 0.16, T11 0.24 s per cell. A scripted "fire at the exit before the longest straight" gets 0.20–0.26 s per cell
  (`/tmp/vlr/boost2.mjs`: T1 1.44 s for 6), which is 01 §7.4's 0.2–0.5. The AI's flames mostly come at moments that do not pay.

### 7. POLISH (core: src/core/ai) — Constant lane hopping on 4-lane tracks
- Lane changes per car-lap with a stand-in: T6 ≈ 3.9 (378 in 4 races), T11 ≈ 4.4, T1 ≈ 1.8 (`/tmp/vlr/trains.mjs`); a car moves in
  almost every zone of a 5-zone lap. Rational per corner, but on screen the field looks twitchy. A small hysteresis would calm it.

## Checked and correct (do not break)
- Physics sanity, ~250 races: 0 teleports, 0 NaN / negative speeds, 0 same-lane interpenetration of racing cars (lane-gap measure),
  0 speeds above vTop·1.15. All 54 AI deslots and every flat-out deslot are in corners, cause `grip`; flat out on Lamp Loop deslots at
  231 m exactly as 01 §14.1; a deslot costs ≈ 2.4 s; re-slot is a translucent holo, then throttle.
- Riding the limit is rewarding and has a real cliff: best lap vs constant ρ* (`/tmp/vlr/over.mjs`) improves 0.96 → 1.00 → 1.06
  (T1 18.80 / 18.63 / 18.49) and falls off a track-dependent cliff (T2 deslots at 1.10, T9 / T10 at 1.06, T1 survives 1.13 with
  stability 0.02). Edge Run: T1 ρ* 0.90 → 1,229 pts, 0.94 → 10,946, 0.97 → 20,434, 1.00 → 28,650; deslot resets M.
- Lane changes: 1,193 starts, all start and end inside zones, 0 ticks changing on a curve, denials with the right reason
  (`edge` / `blocked`), lane flick arms during the countdown, boost ignored before GO, max 2 armed.
- AI is clean and fair: no cut-ins (0 of 13 player rear-endings followed an AI lane change), passes slow cars cleanly from any grid
  slot, launches like people (50 PERFECT / 124 NORMAL / 6 HELD of 180), trains of 3 are short, no unfinished race.
- Mode rules match 01 §13: ELIM runs F−1 laps, removes the last car at each lap, classifies n-th, ends 1.5 s after the player is out;
  TA adds the out-lap and sets the meter to exactly 25 cu at every timed lap; Duel side-by-side (rival lane 1, player lane 2 on T2);
  Rush traffic at +60…+260 m with neighbours in different lanes; Versus humans at −6 m in lanes 0 and N−1, swapped every rematch,
  laps round(75 / PL), fillers from slot 2.
- Results agree with the race: 132 races × 3 modes, positions a permutation, times ordered, lap sums = total, best = min lap,
  Σ overtakes = Σ timesPassed; a cut-off human gets cut-off time + remaining / lap pace (T1: 128.72 + 2.84 = 131.57).
- Ghost link round trip: same driver against own ghost → identical lap times, ghost within 0.01 m of the car, margin 0; faster lap →
  ghostBeaten true; browser link → card (time to beat, loaner, coins) → race (pink ghost, live delta) → results.
- Controls do what 01 §8 says, keyboard and touch (see "What was run").

## Not covered
Real-time feel at 60 fps (this machine runs the loop at about 0.16× real time: 4 fps, 6 ticks per frame), real touch hardware,
audio, landscape layout. Versus was run by bots, not two people.
