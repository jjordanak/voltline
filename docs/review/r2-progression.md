# Review r2: progression, economy and competitive meta, run end to end on the real sim

Reviewer run on 2026-12-13. This is a review only: nothing under src/, styles/, tests/, index.html, sw.js or the manifest was touched.
The scratch scripts are in `/tmp/vlp2/`, not in the repo. `harness.mjs` wires together the real meta, persist, session, sim and AI with a fake renderer, HUD and UI (the same idea as
tests/app/fakes.mjs). It adds a clock that can be moved and an AI driver in the player's car, with the skill set for each race. Every commit is checked twice:
the wallet delta must equal `breakdown.total` and the sum of the lines, and it must also equal the sum of the **results screen's own** `rewardLines()` / `rewardTotal()`
(src/ui/screens/results.js, imported in Node). The lock state of all 54 events is checked against an independent reading of 02 §2.2 at the start and end of every day.
`node --test tests/meta/` → 80 / 80.

## What was run
- `career.mjs <profile> 30 60`: a whole career through `session.start` → sim → `commitResult` → `persist.write`, 30 minutes a day, and days 5 and 19–21 are skipped.
  Each day the player does the Daily (up to 3 tries), 2 ranked races, chases missions, plays TA free play every other day, and then career events.
  Spending: cheapest upgrade first, up to parity + 1, the upgrade hint after 3 fails. Skill grows with races: typical 0.68→0.91, weak 0.58→0.79, strong 0.86→0.97.
  **Result: 920 commits (305 + 148 + 467), 0 ledger mismatches, 0 results-screen mismatches, 0 lock mismatches.**
- `rankgarage.mjs` (ranked with two garages that have the same mean level), `ranked50.mjs` (50 races at 0.6 / 0.85 / 1.0), `duels.mjs` / `evwin.mjs` / `margin.mjs`
  (tools/balance.mjs `simulate`, objective strategy, the player's car at level 6), `sessduel.mjs` / `tunedduel.mjs` (the same duels through the real session, with tuning),
  `dailymode.mjs` / `dailyta.mjs` (the Daily for each weekday mode at several skills), `ghost.mjs`, `importghost.mjs`, `midnight.mjs`, `metacheck.mjs`, `reroll.mjs`,
  `shop.mjs`, `versus.mjs`, `lapcmp.mjs` / `trackval.mjs` / `pr.mjs` (REF laps and PR of upgrade builds).

## How long the career takes (30 minutes a day; the times include the side modes)
| Profile | Champion | Rivals beaten at, in minutes (tries) | Stars at the duels | End |
|---|---|---|---|---|
| strong | 272 min (4.5 h, day 9; 02 expert: 3.9 h) | 18 (1) / 50 (2) / 84 (1) / 124 (1) / 183 (2) / 272 (4) | 21/37/51/75/98/124 | 156 stars at 376 min |
| typical | **519 min (8.65 h, day 17; 02: 7.4 h; after the r1 fix: 525–529)** | 45 (5) / 109 (2) / 217 (5) / 269 (3) / 332 (1) / 519 (3) | 17/34/53/76/98/124 | **159 stars at 782 min (13.0 h)** |
| weak | 1,095 min (18.3 h, day 38; 02 struggling: 13.2 h; r1: 911) | 88 (10) / 146 (3) / 306 (7) / **592 (23)** / 752 (15) / 1,095 (10) | 20/35/53/84/106/124 | 127 stars at 1,202 min |

Typical minutes per league: 45 / 64 / 108 / **52** / 63 / 187 (02: 35 / 45 / 52 / 67 / 111 / 137).
- **Trivial:** League 4 for the typical player. Events L4E1–E8 were all passed at the first attempt, with 23 of 24 stars on first tries (finding 3).
  League 5's regular events also mostly fall at the first try. The strong player beat rivals 1, 3 and 4 at the first try.
- **Stalls:**
  - Sable (L4B) for the weak player: 23 tries over 9 calendar days, with a maxed car and 44,640 coins piling up (finding 2).
  - League 6 for everyone: typical L6E1 9 tries, L6E3 11, L6E8 10; weak L6E3 22 tries to pass.
  - The typical player's L3 gate: 49 → 50 stars took 15 attempts, partly because the scripted event picker stays in League 3.
  - After 782 minutes the typical player is still missing L3E1★3 (draft, a known gap) and the margin stars of L4B and L6B. These are reachable with a maxed car (L6B at 0.9: 11/12),
    and R2-RACE-01 covers the margin measurement.
- Coins (typical, by the champion): 150,180 earned (02: 126,807), 137,010 spent. Lines over the whole run: purse 120,170, stars 19,810, rivals 10,600, league mastery 4,500,
  medals 5,300, Daily 16,220, streak 10,340, promotions 5,200, achievements 22,250, missions 20,940, car mastery 7,700.

## Findings (most severe first)

### R2-PROG-01 · major · meta: ranked opponents mirror the *mean* upgrade level, so a Motor 6 + Tires 6 car races level-2 AI and rates 200–320 points higher
- `rankedCard` sets `aiLevel = meanLevel(player's six levels)` and `rankedRaceConfig` gives every AI `effectiveStatsFor(car, aiLevel)` (src/meta/ranked.js about lines 322 and 466).
  A Nib at [6,6,0,0,0,0] has mean 2, so the opponents are uniform level 2. Its REF laps match a uniform level-4 car: T1 17.301 vs 17.829 s at level 2 (−3.0 %), T3 −3.6 %, T6 −3.1 %,
  T9 −2.3 % (uniform 4: 17.258 / 25.367 / 27.604 / 31.636). PR also misreads the build: 221, against 217 for uniform 2 and 234 for uniform 4. The build costs 4,510 coins in class C.
- Same driver, 30 ranked races from 1000 (`node /tmp/vlp2/rankgarage.mjs <skill> 30`), last-10 mean rating, uniform-2 vs Motor+Tires-6:
  skill 0.7 **1205 vs 1400**, 0.8 **1333 vs 1554**, 0.9 **1441 vs 1760**. Wins went from 4 to 7, 5 to 12 and 11 to 14 of 30.
- Expected: 02 §6.2.6 "Rating must measure driving, not the garage" and 03 §3.8 "Uneven upgrades do not help: the mean is what counts".
- Fix: give each ranked AI car the player's exact six levels (`effectiveStatsFor` already takes the six-array). Another option is the uniform level whose REF lap on the card's track
  matches the player's car, cached like `parLap`. 02 says "uniform", so log a DECISIONS line. The PR formula also under-reads Motor and Tires (Rec. PR gauge, Underdog achievement).

### R2-PROG-02 · major · meta: Sable (L4B) is a wall that no upgrade or tuning moves. She is harder than rival 5 and the Champion at every skill below 0.85, and L2B and L6E3 repeat the pattern
- Win rate with the player's car maxed (`duels.mjs`, objective strategy; 16 or 24 seeds per cell):
  - L4B, Skitter 6 (PR 294, Rec. PR 284): skill 0.65–0.75 0/16, **0.78 1/24, 0.80 1/24**, 0.82 5/24, 0.84 10/24, 0.86 19/24.
  - L5B, Glint 6: 0.75 2/16, 0.80 5/16, 0.85 16/16.
  - L6B, Arclight 6: 0.75 7/16, 0.80 12/16, 0.85 15/16.
- The real session agrees: 1/8 at 0.80. Tuning does not help: gear +2 / −2 / +2 with magnet −2, and magnet +3 / −3, gave 0–2 wins of 8 each (`tunedduel.mjs`).
- The same pattern with the AI at the maximum level: L2B (Roxy 0.875 at level 6) vs Nib 6 in the session: 1/12 at 0.65 and 0.70, 3/12 at 0.75. Pip at 0.60 is 14/16.
  L6E3 (B class, AI level 6, skill 0.88) vs Skitter 6: pass 0/12 at 0.75, 1/12 at 0.80, 4/12 at 0.85.
- Weak career:
  - Sable took 23 attempts (days 13–22, skill 0.72–0.76). The car's PR stayed 294 (maxed) while coins rose from 21,950 to 44,640 with nothing that helps. The upgrade hint never appears
    (no upgrade is left), and the event card reads Rec. PR 284 against the player's 294, which looks over-equipped.
  - L6E3 took 22 attempts and Freya 15. The champion came at 18.3 h.
  - Contrast: Pip took 10 tries, and there the hint lifted PR from 225 to 237 before the win, which is the intended lever. Cas can be out-levelled by 28 PR.
- Expected: 02 §6.1 "Losing still funds the next attempt… buys the upgrades that close the gap", §6.4 "the struggling player… can afford to be over-levelled", and difficulty
  that rises with the rival number.
- Fix:
  - Bring L4B down (skill about 0.90–0.92, or level 5 / magnet 2) until a maxed Skitter at 0.80 wins about as often as at L5B (about 30 %).
  - Where the AI already sits at level 6, keep the skill at or below the league's typical skill, so that a garage answer exists. Re-check L2B and L6E3.
  - Add a balance check: win rate with a maxed main car at typical − 0.05 of at least 15 %, and duel win rates that do not rise with the rival index at a fixed skill.

### R2-PROG-03 · minor · meta: League 4's regular events are walkovers for the typical player, because the class B car is maxed before L4E1
- In the typical career the Skitter was at 6 (PR 294) from L4E1 on. 39,120 coins had been earned by the start of League 4 (02 model: 26,241), because League 3 took 108 minutes.
  L4E1–E8 all fell at the first try, with 23 of 24 stars on first tries; the league took 52 minutes including Sable.
- `evwin.mjs` with Skitter 6 at the typical 0.84: L4E1 12/12 wins, L4E4 12/12, L4E6 9/12, L4E7 10/12, L4E8 8/12. That is 85 %, against the balance table's 63–69 %, which was measured
  with `garageFor('L4E1','funded')` = mean 4.83, PR 281.
- Together with R2-PROG-02, difficulty inside League 4 is inverted: eight walkovers, then the hardest duel in the game. R1-META-01 held for the duels (typical rival tries 5/2/5/3/1/3).
- Fix: raise the AI skill of L4E1 / E4 / E6 (and the level where it is below 6) against a Skitter 6 garage. Do it in the same pass as L4B.

### R2-PROG-04 · minor · meta (the Daily EDGE ref is in src/app/plansModes.js): Daily Challenge difficulty depends far more on the weekday than on the driver
- Best tier per day over the three careers:
  - TA days: **0 gold in 17 days** (typical 4 bronze and 2 silver after 3 tries a day; strong 1 bronze and 1 silver; weak 8 bronze and 1 none).
  - RUSH: weak 3 gold and 3 silver; typical 3 gold of 4.
  - ELIM: typical 3 gold of 4.
  - EDGE: strong bronze and bronze; typical b/b/s/g.
- At EM 3.5 a gold day pays 1,230 coins and a bronze day 350.
- `dailymode.mjs`:
  - TA: a REF-equal lap now gets gold (R1-META-02 holds), but skill 0.9 gets bronze and 1.0 silver. By the pace contract, TA gold needs skill 1.00 and silver 0.79, while RACE
    gold is beating a field led by 0.82.
  - EDGE: four Wednesdays, single tries: 0.9 b/b/s/g, 1.0 s/s/g/g. The Daily keeps the mistake-free REF score (`dailyRefFor`), unlike the career Edge refs after R1-META-04.
  - RUSH: 0.6 → 1 gold, 2 silver, 3 bronze over six Thursdays; 0.7 → mostly silver.
- Fix (needs a ruling on 02 §8.3): ease the Daily TA tiers (for example 1.09 / 1.045 / 1.015 × PL), and give the Daily EDGE a ref built the same way as `edgeRefScore`
  (median of mistake-on REF runs). Aim for gold rates per weekday within about 2× of each other at the same skill.

## Earlier fixes re-checked (all held)
- META-02: on 2026-12-20 and 12-28 the REF bot gets Daily TA gold (25.424 vs 25.43 and 25.623 vs 25.63).
- META-03: device B beats 4 links on one day and is paid 100 / 100 / 100 / 0. The next day link 4 pays 100.
- META-04: career Edge at skill 0.9 (none / b / s / g): L4E2 1/0/1/10, L5E3 0/5/4/3, L6E7 0/2/6/4. In the typical career every Edge event was passed at the first try.
- META-05: after an import the old personal-best ghost is gone (the HUD shows PB 18.450 and the ghost slot is empty).
- META-06: CRLF-wrapped (64 columns) and indented export text imports.
- META-07: 0 of 143 goals read "1 …s".
- META-01: held for the duels (typical rival tries 5/2/5/3/1/3).
- UI-07: a race committed after midnight: results lines 1,100 + 180 + 420 + 1,400 ("New day · Peak: Arc") = 3,100 = the wallet delta.

## Checked and correct (do not break)
- **Ledger and results screen:** 920 commits with wallet delta = `breakdown.total` = the sum of the lines = the sum of `rewardLines()`. Car, cosmetic and upgrade purchases debit exactly and run the hooks
  (garage_builder II and III paid on car purchases).
- **Locks:** `eventState` matches the rules at every day boundary of all three careers. The session refuses locked starts with readable messages, a refused Daily records no attempt,
  and a forged L1E4 commit is refused. The feature unlock order matches 02 §1.7.
- **Ranked over 50 races:**
  - Skill 0.6 / 0.85 / 1.0 → last-10 mean 959 / 1351 / 1633 (03: 1000 / ~1400 / 1640). Card delta = applied delta in 150 of 150 races.
  - "Placement n / 5" is shown before the tier, and the divisions change correctly (Spark III … Storm II).
  - Promotions of 400 / 800 / 1,500 / 2,500 are each paid once.
  - Season roll on 1 January: 1438 → 1354, two K-48 seeding races, the December paint, seasonsPlayed 1.
  - The first interruption is a no-contest, the second the same day a forfeit (−24).
- **Daily and streak:** the missed day 5 is covered by a shield. Three missed days with 2 shields reset the streak to 1, and the shields are kept. Cycle items are granted (Ember Orange,
  Sunrise Coral), and day-7 coins are 400 × EM. Yesterday's Daily counts once, one 2 days old is `stale`, and with the clock moved back no dated reward is paid.
- **Ghost links:** own link 0, lost 0, a first win pays 100 × EM, a repeat 0, at most 3 a day. A reply pays the sender 350 at EM 3.5. A win is refused before L1E3 and pays after.
- **Missions and achievements:** typical 57 of 75 missions and the all-three bonus on 8 of 25 days. The reroll works once a day. 32 of 33 templates appear over 400 days; `earn_stars` is correctly
  withheld at 159 of 162 stars. 72 achievement tiers were paid.
- **TA medals:** typical 14 golds and 6 silvers over 20 pairs. Volt is out of reach, as designed.
- **Save:** an export of 32,905 characters imports with 0 differences and the backup kept. Checksum and newer-schema texts are refused, migration runs, and a duplicate commit is refused.
- **Versus:** pays nothing and does not move missions, streak or stats (only the house_rules achievement, +100).

## Coverage and limits
The player is an AI stand-in. It never tunes (except in `tunedduel.mjs`), does not chase draft or near-save objectives, and boosts by the AI rule. Its TA laps at skill 0.9 are 3.3 % off the
REF, while the pace contract says 1.4 %. Stall times and Daily TA rates are therefore upper bounds, and a human playtest of Sable and the Daily TA tiers should confirm them. Each profile was run
once; event win rates are ±12 points at 12–16 seeds. Not covered: browser UI (other r2 lenses), overdrive (cut).
