# meta-core — handoff note (career, cars, upgrades, economy, save)
STATUS: COMPLETE 2026-12-09; review r1 fixes 2026-12-13 (R1-META-01…07, docs/status/review-meta.md): `node --test
tests/meta/` → 80 / 80, whole repo 374 / 374.
Browser: `tools/preview/meta.html` via tools/shot.py → 11 / 11 checks on real localStorage (keys `vltest.*`).

## Files (under src/meta unless noted; import everything from `src/meta/index.js`, 212 exports)
- `data/economy.js` coin tables and formulas; `data/upgrades.js` 6 tracks, price literals + integer formula, tuning
  coefficients; `data/cars.js` 10 cars; `data/career.js` 11 slots → layout ids, 6 leagues, 6 rivals and their reward
  bundles, 54 events, unlock schedule; `data/ref.js` ref blocks, REF laps, medal and score thresholds;
  `data/ref.generated.js` SHIM(ai-tools) stub `REF_GENERATED = null`: the REF tool overwrites it (shape in its header).
- `stats.js` effectiveStats(save, carId, slot); effectiveStatsFor(carId, levels, tune) with levels = uniform number |
  six-array in UPGRADE_TRACKS order | object; performanceRating, ratingFor, carRating, tuneFor, meanLevel, levelArray, lapLevel.
  `objectives.js` parseStar, evalStars(eventConfig, result), starPending, describeStar (18 clause kinds).
- `save.js` defaultSave, mergeDefaults, migrateSave, repairSave, normaliseSave; creditCoins, debitCoins, grantCosmetic,
  grantCar, grantRivalBundles, pushToasts; fnv1a, dayDiff, softUpgrade; r2 cleanProfileName, rewindCalendar (importPreview). **Save shape as built: the comment at the top of
  save.js plus `defaultSave()`** (02 §11.2 key for key, plus `tutorial.skippable` and r1's `ghostLinks.paid`).
- `store.js` (new, split from save.js for the 900-line rule) createStore(storage, { now, today, random }) →
  load() { status, save, source a|b|backup|fresh, notice, corrupt, fixes }; write(save) { ok, save, slot | reason
  stale|quota|newer_schema }; isStale, exportText, importPreview, importApply, reset, startFresh; memoryStorage().
  Import text may carry any whitespace (wrapped mail text); importApply drops the PB / Daily ghosts, keeps `ghost.rx.*`.
- `career.js` eventConfig(id) (frozen 02 §2.7 record + ref, thresholds, medals, track, starLabels, leagueRivalId),
  careerView, eventStatus, canEnterEvent, unlocks, isUnlocked, unlockIds, carStatus, dealershipView, masteryLevel,
  upgradeHint, completion, timeAttackPair / timeAttackView, economyMultiplier, debugGrant.
- `commit.js` commitResult, rollDay, hook registry, completeTutorial, skipTutorial, setTutorialStep, markTipSeen,
  markSeen, clearToasts, noteGhostLinkCreated, sanitiseResult, payCarMastery.
- `shop.js` buyUpgrade, buyCar, setTuning, resetTuning, useTuningForAll, equip, selectCar, setProfileName,
  upgradeOffer(s), runPurchaseHooks. Refusals `{ ok: false, reason }`: not_enough_coins | locked | max_level |
  already_owned | not_owned | unknown | invalid. Tests: `tests/meta/{core,career}.test.mjs`, `helpers.mjs`.

## Calling convention
All functions are pure. `out = commitResult(save, result, { today, extra })` → `{ ok, reason, save, breakdown,
notifications, rolled }`, then `save = store.write(out.save).save` (only `store.write` bumps `rev`). Refusals:
bad_result, unfinished, duplicate, bad_context, unknown_event, locked, invalid_car. `breakdown` = 02 §6.2.8 + ghostCoins,
rankedPromoCoins, stars[3], starMask, tier, medal, position. `rollDay(save, today)` → `{ ok, save, rolled, clockBack, ... }`.

## For the engineers who plug in (missions / achievements / cosmetics / streak / daily; ranked / dailyx / versus)
- At import time call `registerHook(point, fn, { id, order })`. Points: commit:stats, commit:rewards, commit:missions,
  commit:achievements, purchase, rollDay, rollDay:after. The ctx contract is the comment block at the top of commit.js
  (ctx.save is a draft to mutate; ctx.pay(line, coins, detail), ctx.grant(id), ctx.notify(note), ctx.dated, ctx.em,
  ctx.extra, ctx.result, ctx.kind, ctx.event). Hooks may add keys to ctx.breakdown.
- Your save keys: `registerSaveDefaults((defaults) => {...})`, `registerRepair((save, fixes) => {...})`. Cosmetics:
  `registerCosmeticCatalog({ has, isFree })`; buyCosmetic = debitCoins + grantCosmetic + runPurchaseHooks.
  Add `export * from './yourmodule.js';` at the bottom of index.js so that loading index.js registers you.
- Core already pays: ranked purse (`result.nominalS`), promotion coins (when `ranked.peakTier > promoPaid`), ghost links
  (`ghostBeaten`, `own`, `verified` on the result), TA medals, car mastery; daily and versus get no core coins.

## Measured (career.test.mjs: median profile of 02 §6.4, core only, hooks off) against 02's numbers in brackets
| League | minutes | purses: career + TA free play | stars + rival | parity spend, cumulative |
|---|---|---|---|---|
| 1 | 33 (35) | 1,480 + 170 = 1,650 (1,837) | 1,700 (1,688) | 890 (890) |
| 2 | 47 (45) | 2,710 + 260 = 2,970 (3,020) | 2,320 (2,312) | 6,520 (6,520) |
| 3 | 50 (52) | 3,730 + 350 = 4,080 (4,314) | 3,000 (3,000) | 10,990 (10,990) |
| 4 | 65 (67) | 6,320 + 770 = 7,090 (7,349) | 3,910 (3,936) | 22,150 (22,150) |
| 5 | 106 (111) | 13,930 + 2,000 = 15,930 (15,808) | 6,480 (6,480) | 40,170 (40,170) |
| 6 | 139 (137) | 23,470 + 3,490 = 26,960 (24,030) | 9,460 (9,439) | 81,750 (81,750) |
Totals: 7.34 h (7.4); 124 stars (about 124); stars held at each duel 18/37/55/72/89/112 and top-ups 0/0/0/0/7/10
(identical to 02); purses 58,680 (56,358, +4.1 %); stars + rival 26,870 (26,855); medals 2,360; car mastery 5,300;
core coins earned 93,360 (02's 126,807 also holds 43,594 of dailies and achievements, not core). Parity upgrades were
affordable from core income in every league (11,610 left). Expert 3.90 h (3.9), struggling 14.68 h (13.2); both beat
the champion. Fuzz: 3,000 random results, 1,949 committed, nothing decreased, no save needed repair.

## Deviations (also in docs/DECISIONS.md) and shims
- Ref estimates use 01 §11's reference laps for T1-T3 (measured) instead of 02's assumed laps; lap ∝ PR^-0.44.
- Reverse-variant TA records (`T10R:A`) keep their own best and medal but pay no medal coins (02 counts 44 pairs).
  `bestTime` is 0 for EDGE / RUSH (02's field reference; its example shows 60.0). commitResult rolls the day itself.
  Results for locked events / modes or unowned / wrong-class cars are refused. Absurd values are capped (1 h, 500 km).
- Files outside the task list: store.js (size rule), data/ref.generated.js, tests/meta/helpers.mjs, tools/preview/meta.html.
  Shims: SHIM(ai-tools) `data/ref.generated.js`; SHIM(cosmetics) `FREE_COSMETICS` + id namespace check in save.js.

## Known gaps
- Every ref block, medal time and EDGE / RUSH threshold is an estimate until the REF tool runs (`REF_INFO.source`);
  02's "stored value within 1.5 % of a fresh simulation" test cannot exist before that. Overdrive (stretch) is not built.
- Not in core (hooks are ready): missions, achievements, cosmetics catalog and buyCosmetic, streak, dailySpec and
  daily tiers, ranked rating, versus series. Their breakdown lines stay empty until those modules register.
- The store detects a stale tab on write and via `isStale`; listening to `storage` / visibility events is the app's job.

## Three things most likely to be wrong
1. The estimated `edgeScore` and `rushCount` (so star 1 of the 12 EDGE / RUSH events) until ref.generated.js is real.
2. Strict refusals: a debug flow that commits a locked event or an unowned car gets `ok: false`; use `debugGrant` first.
3. Ranked money is split: core pays purse and promotion coins, the ranked module moves rating / tier. If both pay, it doubles.
