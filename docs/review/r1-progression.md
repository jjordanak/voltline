# Review r1 — progression, economy and competitive meta (end to end on the real sim)

Reviewer run 2026-12-13. Review only: nothing under src/, styles/, tests/, index.html, sw.js or the manifest was touched.
Scratch scripts are in `/tmp/vlp/` (not in the repo). `harness.mjs` is the real meta + persist + session + sim + AI with a fake
renderer / HUD / UI (the same idea as tests/app/fakes.mjs). It adds a clock you can move, and an AI driver in the player's
car whose skill is set for each race (objective strategy copied from tools/balance.mjs).

## What was run
- `career.mjs <profile> 30 …`: a whole career through `session.start(...)` → sim → `commitResult` → `persist.write`. The day loop:
  roll the day, Daily (up to 3 tries), 2 ranked races, chase a mission's mode, TA free play every other day, then career events
  until 30 minutes of play are used up (race sim seconds + 35 s per attempt). Spending: cheapest upgrade first on the car of the
  next event, up to one level over 02 §6.4 parity, more after repeated failures, and the upgrade hint after 3 fails. Days 5 and
  19–21 are skipped. Skill grows with races: typical 0.68→0.91, weak 0.58→0.79, strong 0.86→0.97.
  Every commit was checked: wallet delta = `breakdown.total` = sum of lines; `newStars` = the mask bits that changed;
  `starCoins` = stars × star value; purse recomputed from position / tier / bonuses; `eventState` of all 54 events checked against an
  independent reading of 02 §2.2 rules 1–3 at the start and end of every day. **0 mismatches in 317 + 403 + 113 races.**
- `metacheck.mjs` (locked starts, export / import / migration, season roll, clock back, stale Daily, ranked resume), `ghost.mjs` (two
  devices, real TA laps → links), `ranked50.mjs 0.85` (50 races from 1000), `volt.mjs` / `reflap.mjs` / `dailyta.mjs` (medal reach),
  `overlevel.mjs` / `edge.mjs` (tools/balance.mjs `simulate`, 8–12 seeds), `midnight.mjs`, `importghost.mjs`.

## How long the career takes (30 min a day; times include the side modes, about 35 % of play)
| Profile | Champion (L6B) | Calendar | Rival beaten at (min) L1 / L2 / L3 / L4 / L5 / L6 | Stars at duels (gates 12/30/50/72/96/122) | 162 stars |
|---|---|---|---|---|---|
| strong | 267 min (4.5 h; 02: 3.9 h) | day 10 | 18 / 48 / 77 / 114 / 180 / 267 | 21 / 37 / 52 / 75 / 98 / 124 | not run |
| typical | **470 min (7.8 h; 02: 7.4 h)** | day 16 | 18 / 90 / 123 / 213 / 309 / 470 | 14 / 33 / 51 / 74 / 98 / 126 | **788 min (13.1 h; 02: 13.3 h), day 29** |
| weak | 911 min (15.2 h; 02: 13.2 h) | day 33 | 28 / 127 / 310 / 347 / 582 / 911 | — | 130 at day 36 |
Typical, per league: 18 / 72 / 33 / 90 / 96 / 161 min (02: 35 / 45 / 52 / 67 / 111 / 137). Of the 470 min to champion, 308 were career
racing (118 attempts), 162 side modes. Coins earned by the champion: 140,550 (02: 126,807); spent 137,010 (Nib, Skitter, Glint maxed,
Arclight L4); all 162 stars at 256,790 earned. **Where it is trivial:** league 1 (7 attempts, the rival beaten at once) and league 3
(9 attempts, every event first try). Typical passed 46 of 52 events on the first attempt and beat 5 of 6 rivals on the first attempt (finding 1).
**Where it stalls:** the Edge Run gold stars: L4E2 took 20 attempts, L5E3 21, L6E7 14, which is 55 of 213 career attempts (finding 4).
After that come race edge-share stars (L6E1 14 attempts, L6E6 12) and the L6B margin star (11). Weak player: the L3 gate
(44 → 50 stars took days 4–9) plus 8 tries at Jun, then 5 tries at Freya. Part of that is the scripted event picker being slow to go back
for easy league-1 stars; it is not a game fault.

## Findings (most severe first)

### 1. MAJOR (meta) — One upgrade level over parity makes rival duels and finals walkovers, and the economy pays for it
- The balance pass tuned every AI for a player exactly at 02 §6.4 parity. The economy pays 2.0–2.6× parity in leagues 2–5
  (docs/status/balance.md). A player who spends on the car they race (cheapest first, at most one level over parity) still had
  coins left at every duel, and sat at Rec. PR **+2 / +11 / +15 / +10 / +6 / +11** for L1B…L6B (mean +11.3 over all career attempts).
- Same skill, parity garage vs parity+1 (`node /tmp/vlp/overlevel.mjs`, tools/balance.mjs `simulate`, objective strategy):
  L3B 1/10 → **7/10** wins, L4B 4/10 → **10/10**, L5B 4/10 → **10/10**, L6B 4/10 → **9/10**; L4E8 4/8 → 8/8, L5E7 0/8 → 4/8, L6E3 6/8 → 8/8,
  L6E8 5/8 → 8/8. In the typical career, rivals 1, 3, 4, 5 and 6 fell at the first attempt. L6B (the Champion) was won in 10 of 11 tries.
- Fix: re-tune against the garage the economy actually produces. Either run `tools/balance.mjs` with the `over` garage (or `garagePlan`
  without the parity cap) as the typical player's car and raise `ai.skill` / `ai.level` (duels and finals first), or make the duel AI level
  `max(event level, player's mean level)`. That second option is a mild form of rubber-banding, so 02 §2.2 rule 15 would need a ruling.

### 2. MINOR (meta) — A ghost link beaten once the day's 3 paid wins are used up can never pay
- `ghost.mjs`: device B beats 4 different links on one day: 100 / 100 / 100 / **0** (cap of 3). The next day it beats link 4 again: **0**.
  commit.js adds the hash to `ghostLinks.beaten` even when the cap stops the payment, so the "not beaten before" check fails forever.
  02 §6.2.5 says "once per distinct link … at most 3 paid links per day", and this link has never been paid. Fix: record paid hashes
  separately from beaten ones, or only push to `beaten` when paid. Keep `stats.ghostLinksBeaten` counting as now.

### 3. MINOR (meta) — Medal and target times round to the nearest 0.01 s, so a REF-level lap misses gold by a few ms
- Daily TA, real session, the session's own REF bot: 23.562 vs gold 23.56, 18.960 vs 18.96, 25.424 vs 25.42, 25.623 vs 25.62,
  23.851 vs 23.85 → **silver on 5 of 5 days** (`dailyta.mjs`). Career TA, REF at L3 (`reflap.mjs`): T1 17.525 vs gold 17.52, T2 21.284 vs
  21.28 → silver. Only skill 1.10 (above REF) reaches Daily TA gold. For typical players (≤ 0.9) every TA Daily paid bronze: 220 / 350 coins
  against 560–1,230 on other weekdays. "Gold = 1.00 × PL" means a REF-equal lap should get gold. Fix: round time targets up
  (`ceil` to 0.01) in `medalTimesFromLaps` and `dailyTargets`, or compare at ms precision.

### 4. MINOR (meta) — Edge Run tiers swing wildly at constant skill; the late EDGE gold stars are a 15–20 try lottery
- L5E3 at skill 0.9, 12 seeds: score 38k–98k (bronze 52k, gold 96k), tiers none / bronze / silver / gold = **5 / 4 / 2 / 1**, while
  edge time was 45–47 s in every run and 11 of 12 runs had 0 deslots (`edge2.mjs`). The ×5 chain resets to ×1 on a single cold
  corner (modes.js `judge`), but the tiers are fractions of a REF run that never breaks its chain. So even the pass star is a coin flip,
  and gold depends on when one mistake happens, not on how much edge was ridden. L4E2 at 0.9: 1 / 0 / 9 / 2.
- Fix options: base `EDGE_TIER_FACTORS` (or the EDGE ref) on a REF run with the mistake model, or soften the reset (drop one step instead
  of to ×1; that is a core rule from 01). Check with a human playtest first, because the AI stand-in's mistakes set this variance.

### 5. MINOR (ui) — A race committed after midnight pays roll-day rewards that the results screen does not list
- `midnight.mjs`: L6E8 started 2027-01-31, committed 2027-02-01. `commitResult` rolls the day, pays the season coins (1,400) in
  `commit.rolled.breakdown`, and the results total shows 1,100 while the wallet rises by 2,500. results.js reads only
  `commit.breakdown` / `commit.notifications`; the season reward reaches the player later as a saved toast. Fix: append
  `commit.rolled.breakdown` lines (and its notifications) to the results screen.

### 6. POLISH (meta) — Importing a save keeps the old save's personal-best ghosts
- `importghost.mjs`: own save T1:C best 19.538 → import a save whose T1:C best is 17.785 → the TA HUD shows PB 17.785 but "Your best"
  replays the old 19.538 lap. `storeBestLap` only replaces it once a lap beats 17.785. Fix: `store.importApply` (or `persist.importSave`)
  drops `voltline.ghost.<slot>.<class>` keys, as `reset()` already does.

### 7. POLISH (meta) — The Easy "Save 2 near-deslots" mission made no progress on any of 3 days
- `near_saves` E: 0/2, 0/2, 0/2. The AI stand-in made 3 near-saves in 316 events (26 deslots). Stability has to fall to 10 % and recover
  to 50 % (constants NEAR_SAVE_LO / HI). A human may overshoot more often, so this needs a playtest. If confirmed, lower the E/M
  targets or make it Hard only. (`tuned_win`, `comeback` and `pb_laps` misses come from the scripted player, not from the game.)

## Checks that passed (numbers)
- **Locks and order:** before the shakedown and right after it, the real session refuses L1E1 (before), L1E3, L1B, L2E1, L3E1, TA free play,
  Daily and ranked with player-readable messages. A refused Daily start records no attempt. A forged L1E4 result → `locked`. Features
  unlock exactly at UNLOCK_SCHEDULE (garage / versus @L1E1, missions @L1E2, TA / ghosts / Daily / streak @L1E3, ranked + gear @L1B,
  B @L2B, magnet @L3B, A @L4B, S @L5B, credits @L6B). No car purchase was ever needed.
- **Rewards = breakdown:** 0 mismatches (above). Typical lines: purse 125,060, stars 20,250 (all 162 × value), rivals 10,600, league
  mastery 12,000, medals 4,200, Daily 16,450, streak 10,960, ranked promotions 2,700 (400 / 800 / 1,500, each once), achievements 23,950,
  missions 21,270, car mastery 7,700.
- **Missions / achievements:** 52/75 missions done (69 %), all-three bonus on 9/25 days. Achievements 72/143 tiers, 24,050 coins. Every
  achievement with matching play progressed.
- **Daily + streak over 29 days:** 24 completions. Each tier paid once (bronze → gold in one run pays 350 + 530 at EM 3.5). The missed day 5
  was covered by a shield (state `shield`). Three missed days (19–21) with 2 shields → `broken`, current 1, shields kept 2, cycles 3. Yesterday's
  Daily after midnight counts with no double pay; a 2-day-old Daily → `stale`; clock moved back → `clock_back`, no dated pay.
- **Ranked:** 50 races at skill 0.85 → 1320 / 1409 / 1416 / 1429 after 5 / 15 / 30 / 50 (last-10 mean 1394, SD 24; scale target 1400). The card's
  delta equals the applied delta in 50/50. Demotion buffer: 1377 stays Arc, 1363 → Surge I. The season roll 1455 → 1366 matches
  03 §3.6, followed by K 48 seeding, the December paint and 1,400 season coins. Jan→Apr settles only the stored month. Pending key →
  no-contest once per day, then a forfeit (−23).
- **Ghost links:** own link beaten → 0. Lost → 0. First win → round10(100 × EM) (100 at EM 1, 350 at EM 3.5). Repeat → 0. 3 a day.
  The reply carries `replyToOwn`, round 1, and pays the original sender. Before L1E3 a win is refused `locked` (the card warns);
  after the unlock it pays.
- **TA medals:** bronze to gold reached on most pairs. Volt = 0.985 × PL6: REF at level 6 misses it (as designed); skill 1.10 on a maxed car
  reached it in 4 of 24 runs (T1, T6, T9).
- **Save:** export of a full career is 32,541 chars. Import gives 0 field diffs, equal views, the backup kept, and a reboot loads it. Tampered
  text → `checksum`; schema 2 → `schema_newer`; a save without the extension keys merges defaults; an injected migration runs; a duplicate
  commit after import is refused.

## Praise (do not break)
- The commit ledger is exact: every coin is on a breakdown line, purchases run hooks the same way, nothing double-pays (promotions,
  tiers, medals, stars, mastery).
- The lock rules, feature schedule and refusal messages are consistent between meta, the session and commit (no way to sneak into an event).
- Ranked is clean: correct Elo, a placement that hides the tier, the demotion buffer, the season reset, the no-contest rule, and the card
  delta always matches the applied delta.
- Daily, streak and seasons are robust to missed days, midnight, clock changes and stale dates.
- Save export / import / repair is lossless and safe; ghost-link validation and payout rules (bar finding 2) match 03 §5.
- Total career length (7.8 h to champion, 13.1 h to 162 stars for the typical profile) lands on 02 §6.4's numbers.

## Coverage and limits
The player is the AI driver as a stand-in for a person: it does not chase edge or draft stars on purpose, never tunes, and boosts by AI rule.
So objective-specific stall times (edge-share stars, near-saves) are upper bounds. One run per profile; event win rates are ±12 points at
8–12 seeds. Not exercised: versus economy (no coins by design), cosmetics purchases, overdrive (cut).
