# review-audio — handoff note (review fixer, audio area: src/audio/**, tests/audio/**)
STATUS: round 2 COMPLETE 2026-12-13. R2-AUDIO-01…07 all fixed, each reproduced first, each with a Node regression test
(each test fails when its fix is taken out: checked with one mutant per fix, and the old rivalIntro for -06). Nobody has
*heard* it (no speakers here): every claim is a measurement from an offline render in headless Chromium or the fake context.
- `node --test tests/audio/` → 26 / 26 (19 + 7 in tests/audio/review-r2.test.mjs). `node --test tests/` → 470 / 470 (222 s).
- `node tools/smoke.mjs` → SMOKE OK (audio running, 46 sounds, 216 nodes peak). `node tools/build-sw-list.mjs` re-run (the
  content hashes of the changed modules; no file added or removed) → `--check` up to date, 207 files.
- tools/audio-check.html → 185 rows ok, "RESULT: all checks passed" (56 s), saved as docs/status/audio-check.txt;
  tools/preview/audio.html lifecycleTest (real AudioContext) → pass.
- Repro: the reviewer's /tmp/r2a harness copied to /tmp/r2afix (its prelude also logs `sfx.voice`, the lap figures' new path);
  new parts: partS2 (figures via frame()), partM2 (cues during the count), partK (results at 1/1/1), node/vol0.mjs, app/p4b.js.

## R2-AUDIO-01 ghost stinger on top of the lap / final-lap / finish figure (minor)
- uisfx.js `lapFigure(name)` plays lap / finalLap / finishLine (frame() and the `race.lap` / `race.finalLap` hooks go through
  it) unless a ghostBeaten stinger played within `GHOST_MERGE` 0.25 s; ghostBeaten cuts a figure started within 0.25 s
  (`Shot.kill`, which now mutes a voice that has not started yet at once). Side effects stay (final-lap music, solo finish guard).
- Through frame() (partS2), alone ghostBeaten = peak 0.135, 4 note onsets. Before (partS, the same cues stacked): + lap 0.188 /
  2 onsets, + finishLine 0.213 / 2, + finalLap 0.262 / 3. After, ghost first (the session's order): 0.135 / 4 for all three;
  ghost one frame after the figure: 0.141 / 4 (5 ms of the figure, then a 6 ms fade). TA bots: 6 of 25 timed laps were stacked.
- `audio.voiced(name)` (stinger played since setRace). FIX(review-audio) src/ui/screens/results.js: the rewards step skips
  `ghostBeaten` when `ctx.app.audio.voiced('ghostBeaten')` (the race voiced it on the lap). 4 lines, marked.

## R2-AUDIO-02 win fanfare again after a pause in the finish hold (minor)
- The 8 s wall-clock guard is gone: per race (`uis.newRace()` from setRace and frame()'s new-race check). Each player's fanfare
  once per race; a call without `car` (results screen) is quiet if the race voiced any finish (fanfare or finishLine). Before
  any race (preview page) a no-car call is not remembered. partS guard(pause 0 / 4 / 7 / 20 s): results repeat
  false / false / true / true → false ×4. R2-APP-01 (the finished run cannot be paused) has landed beside it.

## R2-AUDIO-03 results-screen ticks under the results music (minor)
- results.row, rank.tick +6 dB (0.05 → 0.1, 0.055 → 0.11); rank.tick gains hz(5) rising 1.5 octaves over 48 points, losses
  hz(10) falling one: never under the tonic's octave (0.93-1.76 kHz). Both dip the music 4 dB (held 0.35 s past the last tick).
  STATE_MIX.results.out 0.8 → 0.63 (racing level: results −24.5…−25.1 → −26.5…−27.1 dB). select +3 dB, open / close +4 dB.
- Best-band SNR, reviewer's partM (cues in the workshop key, music undipped), workshop / rooftop / arcade: rank.tick +0
  −7.0 / −4.9 / −6.5 → +7.2 / +6.5 / +4.1, results.row(0) −1.7 / −2.4 / −4.9 → +5.9 / +5.2 / +2.7, (5) +2.8 / +1.6 / +1.8 →
  +10.4 / +9.1 / +9.4; the dip measures −3.4…−4.0 dB in every band, so while counting: rank.tick ≥ +7.9, results.row ≥ +6.5.
  partM2 (cues in each venue's key, as played): during the count rank.tick ≥ +6.9, results.row ≥ +6.7 dB.
- select −0.2 / −0.8 / −3.3 → +4.8 / +4.1 / +1.7; open −7.0 / −4.9 / −6.5 → −1.0 / +1.0 / −0.5 (not counting cues, not dipped).
- Busy results screen (partK: fanfare, cascade, three stingers, roll, promote, buttons; 4 venues): pre-limiter peak 0.34-0.39 at
  shipped volumes, 0.46-0.50 at 1/1/1, 0 samples over the knee, 0 NaN. partF results phase at 1/1/1: 0.566 → 0.446.

## R2-AUDIO-04 no cue at 15 s left in Edge Run / Overtake Rush (polish)
- index.js `lastSecondsCue`: sfx finalLap once per run when the clock enters its last 15 s, listener still racing (a join more
  than 5 s late lets it pass). partE: EDGE and RUSH finalLap 0 → 1 at 27.99 s (music final at 28 s); TA, Duel, ELIM 1 each, as before.

## R2-AUDIO-05 a silent bus kept running (polish)
- setVolumes: music 0 → `music.mute(true)` (fade, cancel, off the bus after 0.3 s, nothing scheduled; song and state kept and
  restarted on a fresh bar when raised). Master 0 → `shouldRun()` false → the context suspends like a hidden tab; a gesture does
  not wake it; ui() / stinger() / sfx() start nothing while it waits (they would play late in a burst). Unlock at master 0
  creates the context in the gesture, then suspends it.
- App, Chromium (p4b.js): music 0 → connected false, playing false, a tap still plays; back to 0.7 → connected, playing, gain
  0.49; master 0 → context suspended, clock still, tap not started; back to 0.9 → running, master 0.81. Before: connected true,
  57 nodes scheduled, context running at master 0.

## R2-AUDIO-06 rivalIntro the most bass-heavy cue (polish)
- An octave-up saw and a 1.4 kHz crack on the hit, the held third doubled an octave up (low-pass 1.2 → 2.2 kHz), sub thump
  0.3 → 0.2. partD: phone loss −4.8 → −3.4 dB; < 150 Hz 36 → 19 %, > 700 Hz 6 → 17 %; peak 0.347 → 0.262. No cue loses > 4.4 dB.

## R2-AUDIO-07 sustained push = 2 Hz click track (polish)
- index.js: per pair (rear|front), the push one-shot only when the last push of that pair is > `PUSH_HOLD` 0.65 s of sim time
  old (`e.simTime`); the listener's pushes hold a contact-scrape loop in carfx.js (white noise, band 0.95-1.5 kHz with speed,
  RMS 0.03, +2 persistent nodes per listener set: 156 → 158 in a race, flat). partH: 18 one-shots 0.50 s apart → 1, the loop
  carries 7.65-16.8 s; voices max world 5 / ui 3 as before.
- Same partH run: the sum peaked 0.78 once (52.27 s, a 12 m/s bump; 0.563 before), over the knee for 0.000 % of samples: the
  17 fewer push one-shots shift the shared noise-offset PRNG, so that bump drew another stretch of noise. Not a level change.

## Must-not-break re-checked
partB (shipped volumes): unchanged, sum 0.556 / −22.9 dB, 0 % over the knee, grid → racing → final → results → menu.
partF (1/1/1): race unchanged (sum 0.718, final lap 0.696, 0 NaN). Phone catalogue: every cue ≤ 4.4 dB.

## Files outside src/audio and tests/audio
src/ui/screens/results.js (FIX(review-audio), 4 lines), sw-files.js (regenerated), docs/DECISIONS.md (two review-audio r2
lines), docs/status/audio.md, docs/status/audio-check.txt. tests/audio: review-helpers.mjs (shared rig + phone model, moved
out of review-r1.test.mjs), review-r1 updated for voice() and the per-race guard, audio.test.mjs node budget 158.

## Known gaps / most likely wrong
1. Taste, unheard: the scrape loop's colour and level (RMS 0.03), the 4 dB counting dip (could pump on a long cascade), the
   brighter rivalIntro. select / open are better but not +5 dB over the results music in every venue (not counting cues).
2. The ghost-after-figure order still lets about 5 ms of the figure through before the 6 ms fade (the session never uses it).
3. Round 1 (R1-AUDIO-01…05) is unchanged; its numbers are in docs/status/audio.md and DECISIONS (review-audio r1 lines).
