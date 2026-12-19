# final-meta — handoff note (final-round fixer, meta area: src/meta/**, tests/meta/**)
STATUS: COMPLETE 2026-12-14. R1-META-02 fixed; R2-META-02 fixed (Sable, Roxy; L6E3 decided); R2-META-04 Rush half
partly fixed and ruled; R3-SE-09 decided (conflicts with R2-META-02); R3-SE-10 re-measured, no change. Four DECISIONS lines.
- `node --test tests/` → 480 / 480 (4 m 46 s). `node --test tests/meta/` → 87 / 87 (new tests/meta/review-final.test.mjs, 3).
  `node --test tests/balance/` → 6 / 6. `node tools/balance.mjs --checks --funded-order` → CHECKS OK (701 s); duel floor
  re-run on the latest core at 02:58: same numbers. No browser code touched (no smoke); no shipped file added or removed.

## R1-META-02 medal agreement — src/meta/data/ref.js, daily.js, index.js
- New `REF_LAP_ROUNDING_S` (0.0005) and `lapLimit(factor, refLap) = ceilLap2(factor × (refLap + 0.0005))`: every medal
  table (`medalTimesFromLaps`) and Daily TA target (`dailyTargets`). `lapWithin` is now a plain `lap <= limit`, the same
  compare as core `medalsFor` (the core fixer mirrored it, tests/core/medals.test.mjs), the HUD `medalOf` and the results
  badges. A REF lap 18.96036807 stored as 18.960 now gets gold 18.97 and every display says gold.
- Proof: /tmp/fm/taagree.mjs (real session, REF bot in the class car at L3, 10 slots × C/B): meta / HUD / badge / sim agree
  20 / 20, REF gold 18 / 20 (the 2 silvers are REF runs 15–85 ms slower than the table: noise, not rounding). Verifier's
  /tmp/vlv/dailyui.mjs: all four agree on all 5 days; /tmp/vlp/reflap.mjs T1 C L3 → medal 3.
- Test: review-final "R1-META-02 (final)" sweeps 400 REF laps × sub-ms offsets and 9,600 boundary laps: meta = HUD = core.
- Side effect: exact-hundredth REF laps move a gold up 0.01 s (17.78 → 17.79); medals only get easier.
- The typical career's December TA Dailies are now silver / bronze / silver / silver, later gold (r1 run: 4 bronze).

## R2-META-02 Sable wall — src/meta/data/career.js (RIVALS + rows), tools/balance-checks.mjs, tools/balance.mjs
- Sable Anvil 5 (−1, +4) 1.00 → 0.95; Roxy Ratchet 5 (−1, 0) 0.90 → 0.885. Levels, tunes, refs, Rec. PR unchanged.
- Verifier's repros after: `duels.mjs L2B,L4B,L5B,L6B … 16 max`: L4B 0/0/2/12/15 (was 0/0/0/4/12), L5B 0/1/4/6/15,
  L6B 0/0/6/12/15. Real session `sessduel L4B skitter 6`: 2/16, 3/16, 11/16 at 0.70/0.75/0.80. `tunedduel 0.75 8`:
  neutral 2/8, magnet +3 5/8. Weak career (`career.mjs weak 30 60`): Sable first attempt (6 wins in 7), Roxy 3rd,
  champion 1,092 min (r2: Sable 46th, 1,289 min). 48-seed duel table and before/after rows: docs/status/balance-table.md.
- Checks: new gate `duelFloorCheck` (maxed main car at typical − 0.10 wins ≥ 10 % of every duel: L2B 19 %, L4B 13 %; the
  old Sable / Roxy gave 4 % / 4 %). `duelWallCheck` prints the maxed-car duel table (information). The r2 gate
  `duelOrderCheck` (funded garage) is information behind `--funded-order`: it held only while Sable walled the maxed
  Skitter (L3B funded 23 % vs any wall-free Sable ≥ 60 % at 0.80). tools/balance.mjs `careerConfig` takes a garage `tune`.
- L6E3 unchanged: its star 1 is a podium, 7 / 24 at skill 0.79 in the real session; the verifier's 1 / 16 counted wins.
- Test: review-final "R2-META-02 (final)" (data, rival table = rows, 24-seed sim lock: L4B 5/24 at 0.75, L2B 4/24 at 0.68;
  r2 data gave 0 and 1).

## R2-META-04 Daily Rush — src/meta/data/missions.js (`DAILY_RUSH_TIER_FACTORS` bronze 0.75 → 0.80), daily.js doc
- 24 Thursdays × 4 tries × skill 0.6/0.75/0.9/1.0 (/tmp/fm/rush.json, verifier's dailyrate.mjs): bronze+/silver+/gold
  0.6 41/13/3 %, 0.75 69/31/16 %, 0.9 94/73/40 % (others' mean 21/0/0, 84/15/0, 100/92/66 %). The verifier's 8-day
  gold rates (8 %, 29 %) were REF-count noise. Ruled (DECISIONS): no factor set or robust REF fixes Rush's weak skill
  dependence (grid search 0.282 → 0.211, median-of-4 REF 0.207). `dailymode.mjs` Thursdays: 2026-12-17 (REF 12) still
  gives skill 0.6 gold. TA half held: `dailyta.mjs` skill 1.0 gold on every TA day. Tests: daily, review-r2, review-final.

## R3-SE-09 / R3-SE-10 — decisions, no further data change
- SE-09: L4B typical 69 → 92 % (seeds 1–48; 85 % on 144 others), L2B 52 → 67 %; the rival band 30–50 % cannot coexist
  with a duel floor when the funded car is already maxed (duel curve ~9 points per 0.01 skill). Floor chosen (02 §2.5).
- SE-10: L4E7 / L4E8 typical 69 / 75 % (seeds 1–48), pooled over 144 seeds 75 / 74 %: in band; the 81 % was 16-seed noise.

## Files outside src/meta and tests/meta (FIX(final-meta))
tools/balance.mjs (garage tune, usage line), tools/balance-checks.mjs (floor gate, info tables), docs/DECISIONS.md
(4 lines), docs/status/balance-table.md (final-round section), docs/status/balance.md (1 line), meta-daily.md (1 number).

## Known gaps
- Typical players beat Sable on most first tries and Roxy two times in three (above the rival band, by decision).
- The verifier's 12-try `sessduel L2B nib 6` at 0.65 can still read 1/12 (true rate ~5–9 %; the floor skill is 0.68).
- Daily Rush stays more generous than other weekdays at low skill (0.75: 16 % gold vs 0 %), by decision.
- ref-laps --check: events.L6E4.rushCount shipped 15, fresh 13 — the core fixer's Rush traffic change (01:51); their note
  says they regenerate ref.generated.js. Not caused here (rival skills are not in any ref block); not regenerated by me.
- sw.js content hash: run `node tools/build-sw-list.mjs` once all final-round fixes are in (no file added / removed here).
- The rule-15 hint does not suggest another car when the car used is maxed (Thimble 6 beats Roxy 28 % at 0.65); UI work.

## Three things most likely to be wrong
1. Duel rates move 10–20 points between 48-seed sets; L4B's floor (13 % at 0.74) is close to its 10 % gate.
2. Numbers were measured while the core fixer was editing src/core/ai (01:51–02:34); the floor re-run at 02:58 matched.
3. All balance is against the AI stand-in player; Sable / Roxy and the Rush tiers need a human playtest.
