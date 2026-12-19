# Career balance: before / after the r2 pass (tools/balance.mjs, R2-META-02 / R2-META-03)

Before = the r1 data (AI levels, skills and Sable's tune as shipped after review r1) raced in the r2 garage, i.e. with the coins a simulated career really earns (`CAREER_INCOME`; typical profile for all events, strong / weak only for the 11 events r2 changed, the rest show "–"). After = the r2 data. Same tool, same seeds (1–16), the same core (with R2-CORE-01 and the r2 AI edits of the core fixer as of 19:01–19:20); unchanged events give identical numbers in both runs.


Before: 2026-12-13T19:24:46.847Z (16 seeds, garage funded (r2 career income), r1 AI data). After: 2026-12-13T19:48:16.067Z (16 seeds, garage funded).
Garage `model` = 02 §6.4 income spent on the main car up to parity; `funded` = the income a simulated career really earns by each league (tools/balance.mjs CAREER_INCOME, R2-META-03) up to parity + 1 (duels at least parity + 1).
Rates in %. Stars = star 1 / star 2 / star 3 rate. Win / pod = typical player (skill 0.75 + 0.03 per league).
`mode extra` = EDGE score / REF score, RUSH passes, TA best lap / ref lap (typical); RACE: clean overtakes, field spread s.

Weak+ = the weak player with one upgrade level past parity (02 §6.4's struggling player), after only.

| Event | Mode | AI before → after | Typical win | Typical pod | Typical stars | Strong stars | Weak stars | Weak+ | Mode extra (after) | Star texts after (changed: *) |
|---|---|---|---|---|---|---|---|---|---|---|
| L1E1 | RACE | L0 0.60 → L0 0.60 | 88 → 88 | 94 → 94 | 100/88/100 → 100/88/100 | – → 100/100/100 | – → 94/31/94 | – | ovt 1.8, spread 3.3 s | pos<=3 · pos=1 · deslots=0 |
| L1E2 | RACE | L0 0.79 → L0 0.79 | 75 → 75 | 94 → 94 | 94/75/94 → 94/75/94 | – → 100/100/100 | – → 63/0/63 | – | ovt 5.7, spread 3.7 s | pos<=3 · pos=1 · pos<=3 + boosts>=3 |
| L1E3 | TA | L0 → L0 | – | – | 100/94/88 → 100/94/88 | – → 100/100/100 | – → 100/6/0 | – | lap 1.019 PL | medal>=bronze · medal>=silver · lapsUnder>=2@silver |
| L1E4 | RACE | L3 0.55 → L3 0.55 | 69 → 69 | 94 → 94 | 94/81/69 → 94/81/69 | – → 100/100/100 | – → 75/31/0 | – | ovt 5.9, spread 5.2 s | pos<=3 · pos<=2 + deslots=0 · pos=1 |
| L1E5 | EDGE | L0 → L0 | – | – | 100/100/88 → 100/100/88 | – → 100/100/100 | – → 75/31/6 | – | score 1.01 REF | score>=bronze · score>=silver · score>=gold + deslots=0 |
| L1E6 | ELIM | L3 0.56 → L3 0.56 | 50 → 50 | 88 → 88 | 88/50/38 → 88/50/38 | – → 94/94/94 | – → 75/0/0 | – | ovt 5.7 | pos<=3 · pos=1 · ledLaps>=3 |
| L1E7 | RUSH | L3 → L3 | – | – | 100/75/0 → 100/75/0 | – → 100/94/31 | – → 100/44/0 | – | 11.3 passes | passes>=bronze · passes>=silver · passes>=gold + hitsGiven=0 |
| L1E8 | RACE | L3 0.57 → L3 0.57 | 56 → 56 | 100 → 100 | 100/56/56 → 100/56/56 | – → 100/94/94 | – → 88/0/0 | – | ovt 6.6, spread 10.2 s | pos<=3 · pos=1 · time<=1.08P |
| L1B | DUEL | L3 0.64 → L3 0.64 | 25 → 25 | 100 → 100 | 25/0/25 → 25/0/25 | – → 100/100/100 | – → 0/0/0 | – | ovt 1.1, spread 1.1 s | win · win + margin>=2.0s · win + deslots=0 |
| L2E1 | RACE | L5 0.62 → L5 0.61 | 44 → 69 | 94 → 100 | 94/44/38 → 100/69/44 | – → 100/100/56 | – → 13/0/6 | – | ovt 5.6, spread 5.5 s | pos<=3 · pos=1 · passes>=6 |
| L2E2 | TA | L3 → L3 | – | – | 100/100/0 → 100/100/0 | – → 100/100/100 | – → 100/100/0 | – | lap 1.023 PL | medal>=bronze · medal>=silver · medal>=gold |
| L2E3 | RACE | L5 0.68 → L6 0.62 | 75 → 63 | 100 → 94 | 100/100/75 → 94/94/63 | 100/100/94 → 100/100/100 | 38/31/6 → 13/6/6 | – | ovt 5.7, spread 4.2 s | pos<=3 · pos<=3 + boosts>=5 · pos=1 + deslots=0 |
| L2E4 | EDGE | L3 → L3 | – | – | 100/75/13 → 100/75/13 | – → 100/100/75 | – → 50/6/0 | – | score 0.78 REF | score>=bronze · score>=silver · score>=gold |
| L2E5 | RUSH | L6 → L6 | – | – | 100/88/6 → 100/88/6 | – → 100/100/81 | – → 100/63/0 | – | 12.1 passes | passes>=bronze · passes>=silver · passes>=gold |
| L2E6 | ELIM | L6 0.67 → L6 0.72 | 88 → 63 | 100 → 81 | 100/88/0 → 81/63/0 | – → 100/100/81 | – → 31/0/0 | – | ovt 5.6 | pos<=3 · pos=1 · pos=1 + boosts=0 |
| L2E7 | RACE | L6 0.75 → L6 0.75 | 50 → 50 | 81 → 81 | 81/50/69 → 81/50/69 | – → 100/100/100 | – → 6/0/0 | – | ovt 4.1, spread 5.3 s | pos<=3 · pos=1 · pos<=2 + avoidLane(1) |
| L2E8 | RACE | L6 0.70 → L6 0.70 | 69 → 69 | 94 → 94 | 94/69/44 → 94/69/44 | – → 100/100/100 | – → 25/0/0 | – | ovt 5.6, spread 5.0 s | pos<=3 · pos=1 · bestLap<=1.05PL |
| L2B | DUEL | L6 0.88 → L5 0.90 | 31 → 50 | 100 → 100 | 31/31/19 → 50/50/13 | 100/100/100 → 100/94/100 | 0/0/0 → 0/0/0 | – | ovt 0.4, spread 1.3 s | win · win + deslots=0 · win + ledLaps>=4 |
| L3E1 | RACE | L3 0.66 → L3 0.74 | 94 → 44 | 94 → 88 | 94/94/19 → 88/44/63 | – → 100/100/19 | – → 0/0/0 | – | ovt 5.8, spread 5.2 s | pos<=3 · pos=1 · pos<=3 + draft>=25s |
| L3E2 | TA | L0 → L0 | – | – | 100/94/0 → 100/94/0 | – → 100/100/100 | – → 100/75/0 | – | lap 0.965 PL | medal>=silver · lapsUnder>=3@silver · medal>=gold |
| L3E3 | RUSH | L3 → L4 | – | – | 100/88/0 → 100/75/0 | 100/100/75 → 100/100/75 | 100/56/0 → 100/31/0 | – | 14.4 passes | passes>=bronze · passes>=silver · passes>=gold + deslots=0 |
| L3E4 | RACE | L4 0.70 → L4 0.79 | 100 → 56 | 100 → 100 | 100/100/94 → 100/56/31 | – → 100/100/100 | – → 0/0/0 | – | ovt 5.3, spread 6.2 s | pos<=3 · pos=1 · pos=1 + laneChanges<=3 |
| L3E5 | EDGE | L1 → L1 | – | – | 100/100/75 → 100/100/75 | – → 100/100/100 | – → 63/31/6 | – | score 0.99 REF | score>=bronze · score>=silver · score>=gold + deslots<=1 |
| L3E6 | ELIM | L4 0.78 → L4 0.78 | 56 → 56 | 75 → 75 | 75/56/56 → 75/56/56 | – → 100/100/100 | – → 0/0/0 | – | ovt 5.6 | pos<=3 · pos=1 · pos=1 + hitsGiven=0 |
| L3E7 | RACE | L4 0.80 → L4 0.79 | 38 → 63 | 100 → 88 | 100/38/63 → 88/63/63 | – → 100/100/100 | – → 0/0/0 | – | ovt 6.8, spread 3.9 s | pos<=3 · pos=1 + deslots=0 · time<=1.06P |
| L3E8 | RACE | L4 0.85 → L4 0.85 | 56 → 56 | 88 → 88 | 88/56/13 → 88/56/13 | – → 100/100/100 | – → 0/0/0 | – | ovt 5.3, spread 4.4 s | pos<=3 · pos=1 · pos<=3 + edge>=0.65RE |
| L3B | DUEL | L4 0.92 → L4 0.92 | 44 → 44 | 100 → 100 | 44/6/6 → 44/6/6 | – → 100/94/100 | – → 0/0/0 | – | ovt 1.2, spread 1.0 s | win · win + margin>=3.0s · win + boosts<=2 |
| L4E1 | RACE | L5 0.81 → L6 0.82 | 94 → 69 | 94 → 100 | 94/94/19 → 100/69/81 | 100/100/25 → 100/100/31 | 13/0/6 → 0/0/0 | – | ovt 5.6, spread 5.9 s | pos<=3 · pos=1 · pos<=3 + draft>=30s |
| L4E2 | EDGE | L2 → L2 | – | – | 100/94/69 → 100/94/69 | – → 100/100/100 | – → 56/25/6 | – | score 0.94 REF | score>=bronze · score>=silver · score>=gold |
| L4E3 | TA | L4 → L4 | – | – | 100/100/100 → 100/100/100 | – → 100/100/100 | – → 100/0/0 | – | lap 0.990 PL | medal>=bronze · medal>=gold · lapsUnder>=2@gold |
| L4E4 | RACE | L6 0.70 → L6 0.79 | 100 → 50 | 100 → 88 | 100/100/100 → 88/50/50 | 100/100/100 → 100/100/100 | 19/0/0 → 0/0/0 | – | ovt 5.4, spread 7.8 s | pos<=3 · pos=1 · pos=1 + hitsGiven=0 |
| L4E5 | RUSH | L6 → L6 | – | – | 100/94/56 → 100/94/56 | – → 100/100/88 | – → 100/75/44 | – | 13.0 passes | passes>=bronze · passes>=silver · passes>=gold |
| L4E6 | ELIM | L6 0.82 → L6 0.84 | 69 → 63 | 88 → 75 | 88/69/69 → 75/63/63 | 100/100/100 → 94/94/94 | 0/0/0 → 0/0/0 | – | ovt 5.2 | pos<=3 · pos=1 · pos=1 + deslots=0 |
| L4E7 | RACE | L6 0.87 → L6 0.84 | 50 → 81 | 81 → 88 | 81/50/75 → 88/81/63 | 100/100/100 → 100/100/100 | 0/0/0 → 0/0/0 | – | ovt 5.3, spread 4.4 s | pos<=3 · pos=1 · pos=1 + laneShare(3)>=0.60 |
| L4E8 | RACE | L6 0.85 → L6 0.84 | 50 → 81 | 81 → 88 | 81/50/25 → 88/81/13 | 100/100/100 → 100/100/100 | 0/0/0 → 0/0/0 | – | ovt 5.6, spread 8.3 s | pos<=3 · pos=1 · time<=1.03P |
| L4B | DUEL | L6 1.00 → L5 1.00 | 31 → 69 | 100 → 100 | 31/31/0 → 69/69/0 | 100/94/94 → 100/94/94 | 0/0/0 → 0/0/0 | – | ovt 0.9, spread 0.7 s | win · win + deslots=0 · win + margin>=2.5s |
| L5E1 | RACE | L2 0.68 → L4 0.68 | 100 → 75 | 100 → 100 | 100/100/94 → 100/75/75 | 100/100/94 → 100/100/100 | 31/13/13 → 6/6/6 | – | ovt 3.9, spread 3.5 s | pos<=2 · pos=1 · pos=1 + deslots=0 |
| L5E2 | TA | L3 → L3 | – | – | 100/100/0 → 100/100/0 | – → 100/100/94 | – → 100/88/0 | – | lap 1.016 PL | medal>=bronze · medal>=silver · medal>=gold |
| L5E3 | EDGE | L1 → L1 | – | – | 88/56/25 → 88/56/25 | – → 100/88/63 | – → 6/6/0 | – | score 0.77 REF | score>=bronze · score>=silver · score>=gold + deslots=0 |
| L5E4 | RACE | L4 0.66 → L4 0.70 | 88 → 44 | 100 → 81 | 100/88/63 → 81/44/69 | – → 100/100/69 | – → 0/0/0 | – | ovt 6.1, spread 4.5 s | pos<=3 · pos=1 · passes>=6 |
| L5E5 | RUSH | L4 → L4 | – | – | 100/94/13 → 100/94/13 | – → 100/100/56 | – → 100/31/0 | – | 11.5 passes | passes>=bronze · passes>=silver · passes>=gold + hitsGiven=0 |
| L5E6 | ELIM | L5 0.69 → L5 0.69 | 69 → 69 | 75 → 75 | 75/69/19 → 75/69/19 | – → 94/94/69 | – → 0/0/0 | – | ovt 6.1 | pos<=3 · pos=1 · ledLaps>=4 |
| L5E7 | RACE | L5 0.65 → L5 0.65 | 25 → 25 | 100 → 100 | 100/25/56 → 100/25/56 | – → 100/100/100 | – → 13/0/0 | – | ovt 3.2, spread 7.1 s | pos<=2 · pos=1 · pos<=2 + laneChanges<=2 |
| L5E8 | RACE | L5 0.75 → L5 0.68 | 31 → 50 | 75 → 100 | 75/31/0 → 100/50/0 | – → 100/100/75 | – → 0/0/0 | – | ovt 6.1, spread 6.8 s | pos<=3 · pos=1 + deslots=0 · time<=1.03P |
| L5B | DUEL | L5 0.82 → L5 0.82 | 38 → 38 | 100 → 100 | 38/38/0 → 38/38/0 | – → 100/100/44 | – → 0/0/0 | – | ovt 1.0, spread 0.9 s | win · win + deslots=0 · win + bestLap<=1.00PL |
| L6E1 | RACE | L6 0.82 → L6 0.82 | 50 → 50 | 94 → 94 | 94/50/6 → 94/50/6 | – → 100/100/94 | – → 0/0/0 | – | ovt 6.1, spread 5.1 s | pos<=3 · pos=1 · pos<=3 + edge>=0.90RE |
| L6E2 | ELIM | L6 0.83 → L6 0.83 | 50 → 50 | 69 → 69 | 69/50/25 → 69/50/25 | – → 100/100/56 | – → 0/0/0 | – | ovt 4.7 | pos<=3 · pos=1 · ledLaps>=4 |
| L6E3 | RACE | L6 0.88 → L6 0.85 | 44 → 88 | 94 → 100 | 94/44/31 → 100/88/38 | 94/94/94 → 100/100/100 | 0/0/0 → 0/0/0 | – | ovt 6.6, spread 4.3 s | pos<=3 · pos=1 · time<=1.04P |
| L6E4 | RUSH | L6 → L6 | – | – | 100/100/56 → 100/100/56 | – → 100/94/81 | – → 100/81/6 | – | 14.1 passes | passes>=bronze · passes>=silver · passes>=gold |
| L6E5 | TA | L5 → L5 | – | – | 100/100/94 → 100/100/94 | – → 100/100/100 | – → 100/0/0 | – | lap 1.007 PL | medal>=silver · medal>=gold · lapsUnder>=2@gold |
| L6E6 | RACE | L6 0.74 → L6 0.74 | 69 → 69 | 88 → 88 | 88/69/25 → 88/69/25 | – → 100/100/100 | – → 0/0/0 | – | ovt 3.8, spread 4.5 s | pos<=2 · pos=1 · pos<=2 + edge>=0.85RE |
| L6E7 | EDGE | L2 → L2 | – | – | 94/75/25 → 94/75/25 | – → 100/94/63 | – → 44/0/0 | – | score 0.80 REF | score>=bronze · score>=silver · score>=gold |
| L6E8 | RACE | L3 0.86 → L3 0.86 | 75 → 75 | 88 → 88 | 88/75/75 → 88/75/75 | – → 100/94/94 | – → 0/0/0 | – | ovt 7.2, spread 6.3 s | pos<=3 · pos=1 · pos=1 + deslots=0 + hitsGiven=0 |
| L6B | DUEL | L4 0.93 → L4 0.93 | 31 → 31 | 100 → 100 | 31/31/0 → 31/31/0 | – → 94/94/81 | – → 0/0/0 | – | ovt 1.3, spread 1.6 s | win · win + deslots=0 · win + margin>=3.0s |

## Summary (16 seeds per event and profile)

| | Before (r1 data, r2 garage) | After (r2) |
|---|---|---|
| Typical: regular-event wins, mean (events in the 45–75 % band) | 66 % (17 / 30) | 62 % (23 / 30) |
| Typical: regular wins by league | 68 / 65 / 69 / 73 / 63 / 57 % | 68 / 63 / 55 / 69 / 53 / 66 % |
| Typical: league 4 regular events (L4E1 / E4 / E6 / E7 / E8) | 94 / 100 / 69 / 50 / 50 % | 69 / 50 / 63 / 81 / 81 % (E7 / E8 at the level-6 cap) |
| Typical: rival duels won (L1B … L6B), table seeds 1–16 | 25 / 31 / 44 / 31 / 38 / 31 % | 25 / 50 / 44 / 69 / 38 / 31 % (L1B 40 % over 48 seeds) |
| Maxed main car at typical − 0.05, lowest racing event (32 seeds) | Sable 0 / 16 at 0.65–0.75 (r2 review) | 19 % (L4E4, L4E6, L6E3); every event ≥ 15 % |
| Duels at skill 0.80, funded garage (48 seeds) | L4B 0–4 % below L5B 31 % (maxed cars, r2 review) | 83 / 69 / 23 / 31 / 2 / 0 % (never +10 points from one rival to the next) |
| Typical: podium in regular events | 91 % | 90 % |
| Typical: expected first-try stars held at each duel (gates 12 / 30 / 50 / 72 / 96 / 122) | – | 19 / 36 / 53 / 72 / 88 / 106 |
| Typical: third-star rate, mean (events over 85 %) | 42 % (9) | 41 % (6) |
| Strong: expected stars on a first try | – | 153 / 162 |
| Weak (0.60): star 1 by league | – | 74 / 38 / 29 / 28 / 25 / 27 % |
| RACE events, typical: clean overtakes / field spread / leader changes; AI deslots per 10 car-laps | – | 5.4 / 5.4 s / 5.8; 0.45 (0.03–1.11) |
| Whole career, typical (r2 harness `career.mjs typical 30 60`, real session) | champion 519 min, rival tries 5 / 2 / 5 / 3 / 1 / 3, L4E1–E8 all first-try | champion 504 min, rival tries 6 / 1 / 3 / 1 / 1 / 5, L4E1 / E4 / E6 need 2 / 2 / 3 tries |
| Whole career, weak (`career.mjs weak 30 60`) | champion 1,095 min, Sable 23 attempts | champion 1,041 min, Sable passed on attempt 19 of 24 (skill 0.74: the duel curve is steep) |

Events outside a target after r2 (15 / 54): L1E1 88 % (the gimme), L1E2 / L1E3 / L1E5 / L4E3 / L6E5 star 3 over 85 % (as r1), L2E2 weak star 2 free (as r1), L1B 25 % (40 % on 48 seeds), L3E1 44 % and L5E4 44 % (one race under the band), L4E7 / L4E8 81 % (held at the league's typical skill by the level-6 rule against a maxed Skitter), L4B 69 % (the asked-for 30 % at skill 0.80 puts the typical 0.84 player here), L5E7 25 % (r1 known gap: 63 % on held-out seeds), L6E3 88 % (72–79 % on 24–32 seeds; lower would fail the maxed-car check).

## Final round (final-meta, 2026-12-14): Sable and Roxy re-tuned, L4E7 / L4E8 / L6E3 re-measured

Data change: L4B Sable Anvil 5 (−1, +4) skill 1.00 → 0.95; L2B Roxy Ratchet 5 (−1, 0) 0.90 → 0.885. Nothing else.
`tools/balance.mjs --events L2B,L4B,L4E7,L4E8,L6E3 --seeds 48` (seeds 1–48, funded garage = the maxed main car for
all five; L2B row at Roxy 0.87, rerun at 0.885 below) and `tools/balance-checks.mjs` (gates OK in 701 s).

| Event | AI | Typical win (48 seeds) | Strong | Weak 0.60 | Maxed car at typical − 0.10 (floor gate ≥ 10 %) | Maxed at 0.75 / 0.80 |
|---|---|---|---|---|---|---|
| L2B | Ratchet 5 0.90 → 0.885 | 52 → 67 % | 100 % | 6 % (at 0.87) | 4 → 19 % at 0.68 | 44 / 85 % |
| L4B | Anvil 5 1.00 → 0.95 | 69 → 92 % (144 other seeds: 85 %) | 100 % | 0 % | 4 → 13 % at 0.74 | 0 → 17 % / 31 → 73 % |
| L4E7 | level 6, 0.84 (unchanged) | 69 % (96 other seeds 78 %, pooled 75 %) | 100 % | 0 % | – | – |
| L4E8 | level 6, 0.84 (unchanged) | 75 % (96 other seeds 74 %, pooled 74 %) | 100 % | 0 % | – | – |
| L6E3 | level 6, 0.855 (unchanged) | 75 % (podium 96 %) | 100 % | 0 % | – | podium at 0.79, real session 7 / 24 |

Duels with the main car maxed, 48 seeds (information line of the checks; ≥ = a later rival is easier):

| Skill | L1B | L2B | L3B | L4B | L5B | L6B |
|---|---|---|---|---|---|---|
| 0.70 | 100 | 29 | 79 | 6 | 2 | 2 |
| 0.75 | 100 | 44 | 92 | 17 | 10 | 31 |
| 0.80 | 100 | 85 | 96 | 73 | 46 | 79 |
| 0.85 | 100 | 96 | 100 | 90 | 83 | 96 |

Funded garage (the r2 order gate, now information): L3B → L4B rises +13 / +50 / +10 points at 0.75 / 0.80 / 0.85
(the funded Skitter is level 4 at Jun and maxed at Sable). Real session (verifier's `sessduel` / `tunedduel`): maxed
Skitter vs Sable 2 / 16, 3 / 16, 11 / 16 at 0.70 / 0.75 / 0.80 (r2: 0 / 16, 0 / 16, 4 / 16); at 0.75 magnet +3 wins
5 / 8. Weak career (`career.mjs weak 30 60`): Sable passed on the first attempt (6 wins in 7), Roxy on the 3rd,
champion 1,092 min (r2 runs 1,289 / 1,119). Typical career: Sable first try, champion 564 min (r2 run 510; Cas took
10 tries, an unchanged event reached with fewer races, i.e. at lower harness skill).
Outside a target after this round: L2B 67 % and L4B 85–92 % typical (rival band 30–50 %), a deliberate trade for the
duel floor (DECISIONS 2026-12-14 final-meta, R3-SE-09). L4E7 / L4E8 / L6E3 are inside or on the edge of the 45–75 %
band on 48–144 seeds; the 81–88 % of the 16-seed table above was noise (R3-SE-10).
