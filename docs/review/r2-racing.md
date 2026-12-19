# Review r2 — racing, physics and AI (as a player would feel them)

Reviewer run 2026-12-13. Review only: nothing under src/, styles/, tests/, index.html, sw.js or the manifest was touched.
Scratch scripts: `/tmp/vlr2/*.mjs` (they import the repo's own modules, tools/sim-race.mjs `buildEvent`, and a copy of the
tests/app fake harness in `/tmp/vlr2/daily.mjs` that takes any day). Screenshots: `/tmp/vlr2/shots/*.png` (all looked at).

## What was run
- `node tools/sim-smoke.mjs --modes`: all seven modes DONE, 300–1984× real time.
- `node tools/sim-race.mjs --track T1…T11 --repeat 8`: 88 all-AI races, 1,037 overtakes, 54 deslots, 2 bumps, 0 unfinished.
  `--mode TA|EDGE|RUSH` on all 11 layouts (33 REF runs): no deslot, sane laps / scores.
- `field.mjs`: all 36 career RACE / ELIM / DUEL events × 3 seeds with an AI stand-in (108 races), per-tick checks: 0 teleports,
  0 overlaps of solid racing cars, 0 NaN, 0 overspeed, 0 order / pos / lap-count mismatches, 0 stuck cars, 70 grip deslots, 0 bump deslots.
- `player.mjs` (a scripted "player": reference throttle at ρ*, human follow distance, lane change to pass, boosts) in all
  24 career races × 2 seeds at ρ* 0.92 / 0.96 / 1.0; `ram.mjs` / `ram2.mjs` (never lifts for the car ahead); `elim.mjs` (ELIM from last);
  `rushcut.mjs` (Rush, 6 events × 4 seeds); `marshal.mjs` (48 stop-and-go runs); `zonestop.mjs` (108 stops inside a zone).
- Through the real session controller (`daily.mjs` harness, bot / REF in the player's car): 30 Dailies (every mode), 5 ranked
  races, 4 versus series (fillers 0 / 2 / 4, handicaps), 108 career races (`rows.mjs`, results-screen rows), shakedown flat out.
- `duel.mjs`, `margin.mjs`, `margin_hud.mjs` (cut-off estimates), `order.mjs` (144 races, result consistency), `flip.mjs`
  (side-by-side re-passes), `edge.mjs` (Edge Run chain per corner), `tadump.mjs` (TA boost carry-over), `gen*.mjs` (AI on
  generated tracks, tiers 2–10, 116 races), `pace.mjs` (pace-ghost retime), `deslots.mjs` (where deslots happen), `start*.mjs`.
- Browser (`index.html?debug=1&nosw=1`, tools/shot.py, real keys): single-player keys, versus keys in 844×390, Esc pause,
  hold-R restart, a `#g=` ghost link from a fresh save to "Ghost beaten", Rush spawn moments, the marshal ghost on screen.
- `node --test tests/core/ tests/ui/input.test.mjs` subsets: sim + sim-systems + input 64 / 64, ai + ghost 37 / 37.

## Findings (most severe first)

### R2-RACE-01 · major · core — Cut-off cars get a pace-extrapolated time: duel margin stars and results gaps disagree with the race
- When the player finishes, every car still running gets `totalTime = tEnd + remaining / (L / lastLap)` (src/core/sim/modes.js
  `estimateFinish`, `conclude`), and the winner's `marginToNext` is `second.totalTime − totalTime` (src/core/sim/result.js `margin`).
  01 §13.1 says "gaps … and all time margins are differences of passing times at the same checkpoint or at the line"; the
  extrapolation formula is only written for a human cut off by the timeout.
- The extrapolation is biased by where the car is in the lap. Same race kept running past the player's finish (`margin.mjs`, stand-in
  0.97, the sim's own `humans` flag cleared so the rival crosses for real): L6B (Cas, T11) 10 / 10 seeds underestimate the margin by
  0.49–0.88 s; L3B −0.09…+0.14 s (one +1.11 s). Over L1B/L3B/L4B/L6B × 20 seeds: error p10 −0.68 s, median 0.00, p90 +0.48.
- Player impact: L6B star 3 is "win + margin ≥ 3.0 s". Normal runs (`margin_chk.mjs`), seeds 4–8: marginToNext 2.49 / 2.52 / 2.69 /
  2.57 / 2.60 s → star denied, while Cas really crossed 3.10 / 3.05 / 3.31 / 3.09 / 3.27 s later and the HUD's own gap chip
  (src/ui/hud/gaps.js fed the same snapshots, `margin_hud.mjs`) read 2.82 / 2.81 / 3.23 / 2.98 / 3.18 s at the line. 9 of 20 seeds
  lose the star this way. The results screen shows the same wrong "+2.49". L1B, L3B and L4B also have margin stars.
- Side effect: estimates can be out of order with the classification (which is by progress): 3 / 144 races in `order.mjs`
  (L1E8: P5 tomas +150.38 above P6 benny +149.14), 1 / 108 through the session (`rows.mjs`, L1E8 "+6.67 above +6.66").
- Fix: margin and cut-off gaps from the latest common checkpoint (`gapLeader` already exists), or let a duel run until the
  runner-up crosses (bounded, about 6 s) before DONE; clamp cut-off times to be non-decreasing in classification order.

### R2-RACE-02 · minor · core (src/core/ai) — A car stopped inside a lane-change zone: AI cars freeze half-way through a lane change, or queue with a free lane beside them, until the marshal ghosts it
- `zonestop.mjs` (player brakes to a stop at 25 / 45 / 65 % of the longest zone's start window, 3 grid slots × 4 seeds):
  an AI car sat in `CHANGING` at < 0.5 m/s for more than 1 s in 12 / 36 runs on T1, 9 / 36 on T6, 10 / 36 on T3 (longest 4.0 s);
  AI queued behind the stopped car in 13 / 36, 19 / 36, 9 / 36 runs; it ended only when the marshal fired 2.2–6.0 s after the stop.
- Trace (`zonestop2.mjs T1 1 4 0.25`, stop at s 323 in zone 297–432): wren starts 1→2 while closing on the braking player, stops
  4–5 m behind him with `lc.state CHANGING`, v 0, for 3.4 s (a lane change advances by distance, so it never progresses);
  dot in lane 2 waits behind wren's claim at v 0; both move only after `marshal player` at 33.86.
- On screen (`/tmp/vlr2/shots/m2_far.png`, quick race on T1, player stopped at s 371 in the zone): an AI car stands yawed
  across two lanes inside the ghosted player car. Only a human can stop on track, so this is the beginner who lets go on a straight.
- Fix: do not start (or drop) a change whose 18 m cannot be completed before reaching a slowing lead car in the origin lane;
  let the 5 s stopped-car lane cost of R1-CORE-02 apply in the zone the AI is already in, not only before the next one.

## Checked and correct (do not break)
- R1 fixes held: Rush free lane (T9 wall 0.1 % of the time, longest 0.2 s; REF passes T1 13–15, T9 10–12); marshal (30 / 30 park runs
  DONE, 0 overlaps when the stopped car drives on, never stuck as a ghost); finished cars (36 races, 0 overlap ticks); AI contact
  stays inside 03's bounds (2 hard bumps in 108 races, 0 bump deslots, 0 cut-ins in Rush).
- Physics: all deslots are in corners (11 layouts, AI and overdriving scripts); flat-out shakedown deslots at 233 m, 7.06 s, back
  0.8 s later (01 §14.1); constant ρ* 0.96 / 1.00 / 1.04 on L1E5 scores 17.6k / 28.7k / 32.6k with an unbroken chain; the REF edge
  bot heats even T10's 10 m chicane kinks (104k vs 44k for constant 1.00), so the chain rewards skill, not luck.
- A boost cell is worth about 0.35 s per lap in TA (T1 17.85 → 17.50); dumping cells across the line gives no edge (−0.12…+0.14 s).
- Controls in the browser match 01 §8.3: held Space throttles (pressed 0.2 s before GO = HELD launch), ArrowLeft arms, a second
  press makes a double, opposite presses cancel, a press toward the wall gives `laneDenied edge`, ShiftLeft fires. Versus: W and
  ArrowUp throttle only their own car, D / ArrowLeft arm, S / ArrowDown / ShiftRight boost (a second press buffers, then `boostEmpty`).
  Boost before GO is ignored, a lane flick at −1 s arms the first zone (Node). Esc pauses (sim time frozen), hold R restarts.
- Mode rules (01 §13): ELIM ends 1.5 s after the player is out with that position; TA sets 25 cu at each timed lap; Duel puts the
  rival on the best lane (T2 lane 1, T8 lane 1, T10 lane 0, T11 lane 2); Versus humans at −6 m in lanes 0 / N−1, swapped every race,
  laps round(75 / PL), fillers behind; ranked grid in reverse rating order; Daily 30 / 30 days DONE in every mode.
- Ghost link round trip: Node replay of the same driver 0.00 m mean gap after lap 1; browser `#g=` link → card (19.159, matched
  loaner, 350 coins) → race → the ghost replays its lane change → "Ghost beaten +350". Pace ghosts retime ≤ 2.9 % (03 §4.3).
- AI: no stuck cars, all races finish, persona deslot rates 0–1.3 per 10 laps (wild drivers highest); on generated tracks every
  reverse-grid race has overtakes and the 0.95 favourite wins 29 / 36; ELIM from last is winnable (scripted ρ* 0.85–0.88).

## Not covered
Real-time feel at 60 fps (this machine renders 3–5 fps; key timing in headless Chromium is distorted by 250–500 ms frames, so
a 0.3 s R hold once registered as a restart there — not reported, it needs a normal frame rate to judge), real touch hardware,
audio, two people playing versus. "Player" behaviour comes from scripts and AI stand-ins, not from a person.
