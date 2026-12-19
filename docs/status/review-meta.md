# review-meta — handoff note (review fixer, meta area: src/meta/**, tests/meta/**)
STATUS r2: COMPLETE 2026-12-13 (R2-META-01…05; r1's R1-META-01…07 summary at the end). Landed on the core with
R2-CORE-01 (modes.js 19:01) and the core fixer's AI edits (lanes.js 19:11); every balance number below is on that core.
- Tests: `node --test tests/meta/` → 84 / 84; `node --test tests/balance/` → 6 / 6; new file tests/meta/review-r2.test.mjs (4).
- `node tools/ref-laps.mjs --check` → 384 values, worst drift 0.00 % (refs regenerated 19:07 for the level changes).
- `node tools/balance.mjs --checks` → CHECKS OK (data rules; maxed car ≥ 15 % everywhere, lowest 19 %; duel order).
- `node --test tests/` → 430 / 433: the 3 failures are not meta (2 × sw-files stale from everyone's edits, fixed by
  `node tools/build-sw-list.mjs`; tests/render/review-r1 R1-RENDER-11 near-field fade, render fixer's R2-RENDER-01 work).
  `node tools/smoke.mjs` → SMOKE OK after build-sw-list; a re-run failed only on sw-files again (render edits at 20:12).
  Screenshots looked at: ranked card note (390×844), import preview with a 2099 calendar (390×844 and 844×390).

## What changed, by item
- META-01 (major): ranked AI cars copy the player's six levels (`card.aiLevels`, `opponents[].levels`), not the rounded
  mean. `card.aiLevel` = lap-equivalent level (`lapLevel`, weights from REF laps over T1–T11 × 4 class cars: Motor .24,
  Tires .42, Brakes .06, Cap .06, Chassis .22, Magnet 0) for the lap count only. `rankgarage.mjs` last-10 mean rating,
  uniform-2 vs Motor 6 + Tires 6: 1148 vs 1186 (skill 0.7), 1361 vs 1320 (0.8), 1478 vs 1481 (0.9) (was +195/+221/+319).
  Uniform builds are untouched (identical stats and laps): ladder 0.6 / 0.85 / 1.0 → 983 / 1416 / 1653 after 50 races,
  card delta = applied delta in all 150 (the r2 review measured 959 / 1351 / 1633; the shift is not from this change).
- META-02 (major) + META-03 (minor), one balance pass: funded garage = `CAREER_INCOME` (a simulated career's real
  income, Skitter maxed for league 4); AI levels follow (L2E3 6, L3E3 4, L4E1 6, L5E1 4); level-6 rule (lead skill ≤ the
  league's typical skill); no rival at level 6 (Roxy Ratchet 5 @ 0.90; Sable Anvil 5 @ 1.00, gear −1 / magnet +4);
  L4E1 0.825, L4E4 0.79, L4E6 0.84, L4E7 / E8 0.84, L6E3 0.855; 8 more skills back into band. Sable, maxed Skitter at
  0.80: 0 / 16 → 31 % (48 seeds). Typical regular wins 66 % (17 / 30 in band) → 62 % (23 / 30); league 4
  94 / 100 / 69 / 50 / 50 → 69 / 50 / 63 / 81 / 81 %. Careers (r2 harness, real session): typical champion 519 → 504
  min, rival tries 6 / 1 / 3 / 1 / 1 / 5 (was 5 / 2 / 5 / 3 / 1 / 3), L4E1 / E4 / E6 now take 2 / 2 / 3 tries; weak
  champion 1,095 → 1,041 min, Sable on attempt 19 of 24 (was 23). Table: docs/status/balance-table.md.
- META-04 (minor): `DAILY_TA_FACTORS` 1.08 / 1.05 / 1.03 (was 1.00 gold) and Daily-only `DAILY_RUSH_TIER_FACTORS`
  0.75 / 0.90 / 1.00. Single tries over 18 TA days, real session (`/tmp/vlmeta2/dailyrate.mjs`): skill 0.9 gold 0 → 37 %
  (RACE / ELIM 50 / 67 %); RUSH gold at 0.6 / 0.75 / 0.9: 42 / 63 / 71 → 21 / 42 / 46 %. New typical career: Daily TA
  tries 3 bronze / 3 silver / 1 gold (r2 review run 12 / 2 / 0). Career MEDAL_FACTORS and RUSH_TIER_FACTORS unchanged.
- META-05 (polish): importPreview rewinds a `clock.day` more than 1 day ahead (`rewindCalendar`: clock → yesterday,
  streak / missions / Daily records / season id / paid-link day / car dates follow), preview `summary.calendar`, sheet
  note. `importclock.mjs`: clock 2026-12-12, rollDay rolls, clockBack false, missions 1,750 coins on offer. Profile
  name: codec `safeName` in repairSave ('profile.name cleaned') and setProfileName → 'evilname'.

## Files touched outside src/meta and tests/meta (all marked FIX(review-meta))
- tools/balance.mjs (CAREER_INCOME, garagePlan income, aiLevelFor rival cap, --checks), tools/balance-checks.mjs (new
  tool, not shipped), tools/balance-report.mjs (table text), tests/balance/balance.test.mjs (career garage, data-rule
  test), src/ui/screens/ranked.js (card note: "the same six part levels as yours"), src/ui/screens/profile.js (import
  preview note), docs/DECISIONS.md (4 lines), docs/status/{balance,balance-table,meta-core,meta-daily,competitive-meta}.md.

## Deviations
- Sable is a level-5 car with magnet +4 (the level-6 rule allows 0.84 at level 6, where she was a pushover); Roxy level 5.
- RUSH: the Daily got its own factors instead of tightening the shared RUSH_TIER_FACTORS (career Rush stays as tuned).
- PR re-weighting (META-01 optional) not done: PR is display only; it still reads Motor 6 + Tires 6 as 221 (u2 217).
- META-05 rewinds on import only; store.load keeps 02 §8.1's clock-back rule for the device's own calendar.

## Known gaps
- 15 / 54 events outside a target (listed under the table): L4E7 / L4E8 81 % are held there by the level-6 rule
  against a maxed Skitter; L4B 69 % for the typical 0.84 player is what 30 % at skill 0.80 costs on a steep duel curve;
  L6E3 88 % on the table's seeds (72–79 % on 24–32), lower fails the maxed-car check; L1B 25 % (40 % on 48 seeds).
- The weak career still loses most Sable races below skill 0.75 (0 % at 0.75): the garage is maxed, only skill helps.
- Daily RUSH stays outside the 2× band at low skill: Rush passes barely depend on skill (median 0.88 × REF at 0.6).
  Daily EDGE was not re-measured: R2-APP-03 (plansModes.js) had not landed. Both need a human playtest.
- The typical career's free-play TA medals came out 3 gold / 10 silver (r2 review 9 / 6): a different path through
  the career (more S-class sessions); career TA events gave 6 / 6 gold. MEDAL_FACTORS did not change.
- sw-files: build-sw-list re-run twice (no file added / removed; content hash only); re-run once all r2 fixes are in.
- Found, UI area: the import sheet at 844×390 puts Cancel / Import at 401 px (cut off, no scroll) for ANY valid
  preview; the calendar sentence is folded into the existing note so it adds no height.

## Three things most likely to be wrong
1. Win rates swing 30–40 points for 0.02 of AI skill in this sim; 16-seed table rows are ±12 points.
2. CAREER_INCOME is two simulated careers; a real player who buys cosmetics or cars meets AI above their car.
3. The Daily factors and Sable's tune are tuned against an AI stand-in, not people: playtest TA days and Sable first.

## r1 (kept for reference)
R1-META-01…07 fixed 2026-12-13: funded garage + aiLevelFor, ceilLap2 / lapWithin, ghostLinks.paid, Edge refs from 41
mistake-on REF runs, import removes the PB / Daily ghosts, whitespace-tolerant import, singular `one` goal texts.
