# Status — competitive-meta (ghost codec / recorder / player / pace ghosts, ranked ladder, Daily conditions, versus)

STATE: COMPLETE 2026-12-12 (continued an interrupted run that had left `src/core/ghost/codec.js` and `trace.js`).
- `node --test tests/core/ghost.test.mjs` → 12 tests, 12 pass, about 6 s (the real-lap test ran: src/core/index.js exists).
- `node --test tests/meta/competitive.test.mjs` → 25 tests, 25 pass, about 7 s.
- `node --test tests/` → 281 tests, 278 pass, 3 fail, 87 s. The 3 are in other engineers' files and fail by construction:
  two in `tests/meta/core.test.mjs` (already failing before this task; DECISIONS 2026-12-10 meta-daily) and one assertion pair
  in `tests/meta/daily.test.mjs` ("dailySpec … draw order" expects `conditions: null`; dailyx.js now supplies them).
  Fix ready: `patch -p1 < docs/status/competitive-meta.daily-test.patch`; with it and meta-daily's patch a scratch copy gave 72 / 72 meta tests.
- Browser: `python3 tools/shot.py --url http://127.0.0.1:8777/tools/preview/competitive.html --wait-ready --eval "JSON.stringify(window.__vl.fingerprint)" --out /tmp/vl/comp.png`
  → 9 / 9 checks in 338 ms (screenshot looked at); fingerprint identical to `node tools/preview/competitive-check.mjs`.

## Files and API as built
- `src/core/ghost/` (import from `index.js`; obeys the src/core determinism rules, scan test passes):
  `trace.js` sampling, lane distance, station walk, distance curve, check 6. `codec.js` `buildGhost`, `encode` → `{ bytes, payload, id, size, chars }`,
  `decode` (checks 1–4), `validate(link, { created, dailyTrack, track })` → `{ ok, playable, reason: bad_link | newer_version | corrupt | track_mismatch, message,
  ghost, id, track, walk, lapTime, own, verified, replyToOwn }`, `extractPayload` (`#g=`, `?g=`, bare), `linkUrl`, `trackHash`, `linkId`,
  `safeName` (r1, R1-CORE-05: drops control / zero-width / bidi characters; `decode` applies it to `ghost.name` after the byte checks, and
  `parseDailyLink` uses it too, so a U+202E name can no longer reverse a card; old links still validate).
  `recorder.js` `createRecorder(track, { car, keep })` (= `record`): `push(snapshotAfterStep, events)` → lap `{ ok, lapTime, lapMs, trace }` or null, `flush`, `best`, `last`;
  `buildTrace`, `retimeTrace`. `player.js` `createPlayer(ghost, track, { walk, stats })` (= `player`): `poseAt(t, out)` → `{ p, s, lane, d, slope, changing, v, brake,
  boosting, boostT, deslotted, deslotT, deslotV, started, finished, visible, rho, edge, over, phi, stab }`, `timeAtProgress(p)` (live delta), `progressAt(t)`, `events`.
  `pace.js` `paceGhostFace(slot, medal)`, `paceGhost({ track, slot, classId, medal, medalTime, stats })` (03 §4.3). `index.js` adds `lapPayload`, `ghostOutcome`, `replyInfo`.
- `src/meta/ranked.js`: `expectedScore`, `ratingDelta`, `deltaByPosition`, `rankedK`, `tierOf(R, currentTier)`, `divisionOf`, `rungOf`, `driverRating`, `skillOfRating`,
  `ratedDrivers`, `rankedCard(save, today, carId, { parLap })`, `rankedPending(card)`, `rankedRaceConfig(save, card)`, `rankedApply(save, result, pending)`,
  `rankedForfeit`, `rankedResume(save, pending, today)` (discard | no_contest | forfeit), `rankedSeasonReset`, `standings` (25 rows), `nemesisOf`, `rankedView`; hook `ranked.apply`.
  Review r2 (R2-META-01): every AI car copies the player's six upgrade levels (`card.aiLevels`, `opponents[].levels`); `card.aiLevel` = the build's lap-equivalent level (`lapLevel`), used for the lap count only.
- `src/meta/dailyx.js`: `dailyConditions(dayKey)`, `dailyTrackInfo(dayKey)`, `dailyTrack(dayKey)` (the resolver for Daily ghost links), `dailyRaceRules`,
  `dailyPoints(mode, result, ref)`, `dailyShareText(record, spec, { siteUrl, payload, name })`, `dailyLink`, `parseDailyLink`, `dailyLinkBanner`, `formatLapTime`, `formatRaceTime`;
  hook `dailyx.points` (order 45) writes `points`, `first`, `conditions` on the day's record and `points`, `first`, `newBestLap` on `breakdown.daily`.
- `src/meta/versus.js`: `versusDefaults`, `versusOptions(save)`, `normaliseVersusSetup(save, setup)`, `versusConfig(setup, raceIndex, { seed, power })` → RaceConfig,
  `versusHandicapStats`, `versusAutoLaps`, `versusSeriesStart(save, setup)`, `versusSeries(state, result)`, `versusNext`, `versusRematch`, `versusCommit`; hook `versus.series`.
- Tests: `tests/core/ghost.test.mjs`, `tests/meta/competitive.test.mjs`. Harness: `tools/preview/competitive.html` + `competitive-check.mjs`. `src/meta/index.js`: three appended `export *` lines.
- Call sequences for the session are in the header comment of each module; the cross-module rules are the five 2026-12-12 competitive-meta lines of docs/DECISIONS.md.

## Measured (all from the test output of this run)
- Size: 19.8 s → 249 bytes / 332 chars; 30.3 s → 354; 44.9 s → 507; **60.2 s → 661 bytes / 882 chars** (limit 1,150; design 720); 90.1 s → 961; 205 s at 5 Hz → 1,085;
  an 86 s lap with 13 deslots → 994; past the byte cap (laps of about 215 s and up) `encode` refuses with `too_long`. Real REF laps: T1 18.4 s 224 bytes, T6 26.8 s 335, T11 40.7 s 473.
- Round trip: 66 synthetic laps (11 layouts × forward / reverse / mirror, half with two deslots) and 16 real laps equal field by field; re-encoding gives the same payload.
- Accuracy, synthetic (22 laps): position ≤ 2.47 cm at 10 Hz, ≤ 2.25 cm at 5 Hz, lap time from the trace within 1.08 ms, lateral ≤ 1.2 cm.
  Real sim laps (REF on T1, T2R, T6, T9, T11; flat-out laps with 3–14 deslots each on T1, T2, T9): position 0.8–7.1 cm (worst T11), lateral ≤ 0.9 cm, lap time within 0.27 ms,
  logical lane and deslot flag equal to the sim at every tick.
- Damage: 8,112 single-bit flips, 452 character swaps, 1,353 truncations and 400 random strings: every one rejected (`corrupt` or `bad_link`), none threw.
- Rating: check values and the worked example reproduce (+24, +15, +6, −4, −14, −23); tier path 1099 → 1102 → 1085 → 1069 = 0, 1, 1, 0; 1820 → 1640, 1250 → 1213, 1090 → 1090,
  also through `rollDay` across a month. Convergence with 3.5's model (300 players per row), medians after 5 / 15 / 30 / 60 races: skill 0.60 995 / 997 / 996 / 999,
  0.80 1228 / 1296 / 1314 / 1319, 1.00 1366 / 1563 / 1623 / 1644 (design 989…1000, 1211…1313, 1372…1646).
- Cards: 70 consecutive races of one save → 41 generated tracks, 29 layouts, 52 different fields; identical on a second call; the sim starts both kinds on the card's grid.
- Daily 2026: venues 64–86 days each; Clean 200, Dusty 79, Frost 55, Cold 31; 24 December tracks all generated (2 / 3 / 4 lanes: 3 / 14 / 7).
- Versus Power on Lamp Loop (REF, Nib L3): −5 / −10 / −15 % → +1.24 / +2.19 / +3.30 % lap time (design +1.1 / +2.3 / +3.6).
- Pace ghosts, T1 class C and T6 class B, four medals each: one try (T1 bronze two), retime 0.974–1.006, trace lap within 2 ms of the medal time.

## Deviations (all in docs/DECISIONS.md, 2026-12-12 competitive-meta)
- Trace distance is lane-table distance, not Σ v·DT; position error up to 7 cm at tight corner entries on real laps (design 3 cm). The plausibility pass is cut (SPEC §2).
- Placement keeps the stored tier at 0 until race 5. Forfeits do not count toward the season's 5 races. Seeding K = max(schedule, 48).
- `bestScalp` / `versus.last` defaults are objects, not null. Daily twists cut. Versus Grip assist included (free in the sim). ELIM points: only the winner "survived".
- Files beyond the task list: `src/core/ghost/trace.js` (previous run), `pace.js`, `tools/preview/competitive.*`, `docs/status/competitive-meta.daily-test.patch`.

## Shims
None.

## Known gaps
- Not built here (app / UI work): storing payloads under `voltline.ghost.*` and `voltline.ghost.rx.<id>` (keep 10), `voltline.ranked.pending`, `settings.pendingLink`,
  `navigator.share`, the challenge / ranked / versus screens, per-track ghost slot choices. `ghostLinks.rallies` and the `look` bytes (both stretch) are never written.
- Pace ghosts are not cached here (0.1–1 s each): the caller keeps them per (slot, class, medal).
- Acceptance tests run smaller than 03 §13 states: #20 on 82 laps instead of 1,000, #22 on 3 payloads (all bits) instead of 1,000, #25 on V8 only (Node 18 and Chromium).
- The season recap has no wins or best scalp (`bestScalp` is cleared by the reset). Ranked ELIM / DUEL variety (stretch) is cut: ranked is RACE only.
- The player's `rho` / `phi` / `stab` are recomputed, not recorded: in a scratch run on REF laps they were within about 0.1 ρ and 1° of the sim; no test asserts that.

## Three things most likely to be wrong
1. The ranked seam with the session: it must pass `extra: { ranked: pending + ahead }` and `nominalS`; without them the rating still moves but head-to-head is guessed,
   and if the day rolled between Start and the commit the rebuilt field can differ by a driver.
2. Daily targets under conditions: the session must compute `dailyRef` on `dailyTrackInfo(day).track` (venue and grip applied), otherwise tiers and points use the wrong REF.
3. Ghost replay near the line: a lane change under way at the line is replayed from the line (a few metres late), and a lap whose car was re-slotted across the line
   comes back `ok: false` from the recorder and must be dropped.
