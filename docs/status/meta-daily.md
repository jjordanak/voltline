# meta-daily — handoff note (missions, achievements, cosmetics, streak, Daily Challenge, seasons, mastery)
STATUS: COMPLETE 2026-12-11 (built 2026-12-10, re-verified 2026-12-11). Review r1 (docs/status/review-meta.md): Daily
TA targets round UP to 0.01 s and laps compare in whole ms (R1-META-02); achievement goals have singular `one` texts.
- `node --test tests/meta/daily.test.mjs tests/meta/daily-rewards.test.mjs` → 22 / 22 pass, about 3.4 s.
- `node --test tests/meta/` → 48 tests, 46 pass, 2 FAIL: both in meta-core's `core.test.mjs` and both because
  it assumes no extension module is loaded (see "Core test" below). With `docs/status/meta-daily.core-test.patch`
  applied in a scratch copy: 48 / 48 pass. Whole repo `node --test tests/` → 178 tests, 176 pass (same 2).
- Browser: `python3 tools/shot.py --url http://127.0.0.1:8777/tools/preview/meta-daily.html --wait-ready
  --out /tmp/vl/md.png` → 16 / 16 checks ok in Chromium (screenshot looked at), dailySpec identical to Node.

## Files (all re-exported from src/meta/index.js by appended `export *` lines; loading index.js registers hooks)
- `data/missions.js` 33 MISSION_TEMPLATES (E/M/H, categories), FIRST_DAY_MISSIONS, missionText, streak tables
  (STREAK_COINS, STREAK_TRACK, shields start 1 / max 2), Daily constants (weekday modes, class weights, tier
  bases, field, lengths), season constants (SEASON_MIN_RACES, SEASON_PAINTS, names).
- `data/achievements.js` 45 ACHIEVEMENTS, 143 tiers, 78,550 coins; achievementDef, achievementGoal.
- `data/cosmetics.js` 131 COSMETICS (32,400 coins of shop prices), kinds / slots / source types, cosmeticDef.
- `missions.js` missionFacts, missionEligible, drawMissionSet (one E, one M, one H, three categories),
  ensureMissions, rerollMission(save, index, today) (one free reroll per day), missionsView. Hooks:
  rollDay `missions.draw`, commit:missions `missions.progress`, purchase `missions.purchase`.
- `streak.js` qualifyStreak, streakStep, streakCoins, streakView; hook `streak.tick` (commit:missions, purchase).
- `daily.js` dailySpec(dayKey), dailyWeekday, dailyEventShape, dailyTargets, dailyTierOf, dailyMetric,
  dailyRewards, newDailyRecord, dailyAttemptStart(save, today), dailyView, dailyHistory (review r2, R2-META-04: TA
  tiers DAILY_TA_FACTORS 1.08 / 1.05 / 1.03 x PL, Rush tiers DAILY_RUSH_TIER_FACTORS 0.80 / 0.90 / 1.00 x REF passes (final-meta)); seasons: seasonIdOf,
  seasonPaint, seasonView, registerSeasonReset, defaultSeasonReset; registerDailyConditions (dailyx seam).
  Hooks: `daily.tier` (commit:rewards 40), `daily.seasonCount` (commit:rewards 900), `daily.season` (rollDay 10),
  `daily.seasonStart` (rollDay:after 900).
- `achievements.js` achievementValue (derived from stored stats only), achievementTierFor, settleAchievements,
  achievementProgress, achievementsView; hook `achievements` on commit:achievements, purchase, rollDay:after.
- `cosmeticsShop.js` registerCosmeticCatalog at import; cosmeticEntry/Owned/Status/UnlockText, ownedCosmeticCount,
  cosmeticShopView, buyCosmetic(save, id) (refusals: unknown, already_owned, not_for_sale, locked,
  not_enough_coins), carLook, previewLook, registerCosmeticParams.
- `mastery.js` MASTERY_MAX_LEVEL, MASTERY_LEVEL_NAMES, masteryRewards, masteryView, masteryOverview; hook
  `mastery.settle` (rollDay:after) settles unpaid levels.
- Tests: `tests/meta/daily.test.mjs` (first session with all hooks, all 33 templates from synthetic RaceResults,
  payout + all-three bonus, 1,000-day draw, reroll, rollDay over dates, streak with / without shield, dailySpec
  determinism, Daily tiers, seasons, fuzz 600 results / 120 days), `daily-rewards.test.mjs` (data totals,
  catalog vs grants, export collisions, every achievement tier exactly at threshold, cosmetics, mastery),
  `daily-helpers.mjs`. Harness: `tools/preview/meta-daily.html`.

## Calling convention for the UI / session
Rewards are computed only inside commitResult / rollDay / purchase hooks. The app: `rollDay(save, today)` at boot
and at midnight; `dailyAttemptStart(save, today)` + write when Start is pressed on the Daily;
`commitResult(save, result, { today, extra: { dailyRef } })` where dailyRef = REF bot { parLap, parTime,
edgeScore, rushCount } for the day's loaner and track. New breakdown keys: missions, missionProgress, streak,
streakCoins, achievements, daily, season, seasonCoins. New notification types: missionsDrawn, mission,
missionBonus, streak, dailyTier, achievement, season.

## Deviations / decisions (all logged in docs/DECISIONS.md, 2026-12-10 lines)
- dailySpec draws trackSeed, class, car (02's order) then raceSeed; `conditions` (venue, grip) is null until
  dailyx.js calls registerDailyConditions(fn). dailyx adds points / first try in its own commit:rewards hook
  with order > 40, reading ctx.breakdown.daily.
- Season rating reset: ranked.js should registerSeasonReset; until then 03 §3.6 is applied here (SHIM(ranked)
  tier floors in daily.js), only if ranked.rating did not change during the roll.
- No `trail.*` cosmetics (boost trails are cut stretch). A `daily:<date>` result counts for its date and the next
  day only. Overtake missions exclude RUSH traffic; podium / comeback need a field of 4+. The first mission set is
  drawn by the commit that unlocks missions (L1E2) and that result does not count.
- First session ends 100 coins above 02 §12's 1,620 because §9's own table also pays Wrench Time I.
- src/meta imports mulberry32 from src/core/prng.js.

## Core test (meta-core's file, not edited)
Two core.test.mjs tests assume no hooks are registered: `listHooks('commit:rewards')` equality, and buyUpgrade
with hooks on after commits made with hooks off (achievements catch up +400). Fix ready:
`patch -p1 < docs/status/meta-daily.core-test.patch` (verified 48 / 48 in a copy). tools/preview/meta.html
has the same assumption in one check (10 / 11).

## Shims
SHIM(ranked) season tier floors + defaultSeasonReset in daily.js.

## Known gaps
- Daily tier targets depend on the session passing `dailyRef`; without it TA / EDGE / RUSH fall back to
  result.medal (capped at gold).
- Venue / grip conditions and daily points are dailyx.js's; not present yet.

## Three things most likely to be wrong
1. The dailyRef seam: if the session forgets `extra.dailyRef`, daily tiers fall back to medals silently.
2. Season reset double-applied if ranked.js both registers a reset and resets in its own rollDay hook.
3. Achievements after non-hook mutations (noteGhostLinkCreated, import, debugGrant) only update once
   `settleAchievements(save)` is called or the next commit / purchase / roll happens.
