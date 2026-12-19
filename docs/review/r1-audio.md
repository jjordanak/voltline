# Review r1 — audio, by numbers (2026-12-13)

Lens: does every sim event / UI action make the sound it should; levels and gain staging per bus over whole races;
music follows the race; unlock, hidden, voice caps, long-race stability, settings volumes; phone-speaker risk.
Nobody listened: everything below is measured. Nothing under src/, styles/, tests/ etc. was edited.

## How it was measured (rerunnable)
- Existing checks re-run: `node --test tests/audio/` → 13/13 pass (2.9 s). `tools/audio-check.html` → 184 rows ok, "all checks passed" (64 s).
  `tools/preview/audio.html` `lifecycleTest()` (real AudioContext) → pass.
- Own harness (scratch, `/tmp/r1a/`: `prelude.js`, `race.js`, `part*.js`, `run.sh`): real `src/core` races with AI drivers (the listener is
  an AI bot in the player's seat), audio driven the way `src/app/session.js` drives it (setRace, `setMusic({state:'race'})`, one `frame()` per
  60 Hz frame with every drained event, then hold 2 s, `setMusic results`, `stopRace`, the results screen's row/highlight/stinger calls,
  then menu). OfflineAudioContext 44.1 kHz, rendered with suspend/resume. An AudioWorklet taps every bus of `audio._.eng`
  (master, pre-limiter sum, music after volume, sfx after volume, world, motors, carfx, ui, amb, echo return; shots = world − motors − carfx)
  and keeps peak / RMS / NaN / over-knee counts and band energies (<300 Hz, >300 Hz, 2–5 kHz, 0.3–0.7 / 0.7–1.5 / 1.5–3 / 3–6 kHz) per 0.25 s.
  Every `sfx.play` / `uis.ui` / `uis.stinger` / duck call was wrapped and logged next to the listener's events.
  App default volumes used unless noted: master 0.9, music 0.7, sfx 0.9 (`src/ui/ui.js:41`; square law → 0.81 / 0.49 / 0.81).
- Phone model: 4th-order high-pass at 350 Hz applied to each cue's spectrum (Welch 4096), reported as the level change.
- Real app (`index.html?debug=1&nosw=1&q=low`, shot.py): wrapped `__vl.audio`, tapped the title, emulated `document.hidden`, changed
  settings, paused/resumed a live Time Attack and fast-forwarded it to the results screen.

## Per-bus levels, full race (Glacier Helix, icecave, 3 laps, 6 cars, 146 s of racing; dB re full scale)
| bus (racing phase) | peak | RMS | loudest 0.25 s | energy <300 Hz | samples ≥ knee / ≥1.0 | NaN |
|---|---|---|---|---|---|---|
| master (output) | 0.567 | −22.7 | −19.3 | 48 % | 0 / 0 | 0 |
| sum before limiter | 0.700 | −20.8 | −17.4 | 48 % | 0 / 0 | 0 |
| music (after vol) | 0.605 | −22.2 | −18.3 | 55 % | 0 / 0 | 0 |
| sfx (after vol) | 0.532 | −26.5 | −19.6 | 30 % | 0 / 0 | 0 |
| motors / carfx / shots (pre vol) | 0.451 / 0.217 / 0.625 | −25.4 / −36.0 / −41.5 | | 32 / 4 / 52 % | 0 | 0 |
| ui / amb / echo (pre vol) | 0.206 (0.576 at GO+launch) / 0.059 / 0.058 | −42.7 / −41.7 / −54.6 | | | 0 | 0 |
Before the final lap: music −23.2, sfx −26.2. Final lap: music −20.7, sfx −27.3. Results: sum −25.1 (music).
Versus (Cold Snap, 2 listeners): sum peak 0.678, RMS −19.6, world peak 0.786 pre-vol, 0 over knee. Max volumes (1/1/1): sum peak 1.303.
Long race (Grand Volt, 6 laps, 330 s incl. a 6 s pause, results, menu): 155 persistent nodes at 0 s and at 330 s, transient back to 0,
0 NaN on every bus, peak voices 6 (caps 12+6), render cost flat 2.6–3.2 s per 10 s of audio, JS heap 148 MB, music states
grid → racing → racing+paused → racing → final (263.1) → results (313.3) → menu (321.4).

## Findings (most severe first)
1. **major · ui — reward stingers never play after a race.** `results.js:441` clears the saved toasts on enter and shows the commit
   notifications as cards; the only reward sounds are `starEarned` or `coin` (`results.js:410-411`). So `medal`, `achievementTier`,
   `missionComplete`, `rivalBeaten`, `streakDay` and a won `carWon` (02 §15.1) are silent in normal play. Real app, Time Attack T1 → silver,
   notifications: medal bronze + silver, Star Collector I, Rival Slayer I–III, Tightrope I, Garage Builder I; calls logged on results:
   `stinger finish`, `ui nav, results.highlight, results.row×3, coin`; toasts left 0. Fix: play one stinger per reward card (highest first,
   with its tier) in the rewards step.
2. **major · audio — at default volumes the music is louder than the whole game.** Numbers above: music +3.0 dB over all effects combined
   before the final lap, +6.6 dB on it (long race: +1.9 / +4.9). The edge cue (carfx) against the music in its own bands
   (0.3–0.7 / 0.7–1.5 / 1.5–3 / 3–6 kHz): entering the edge (edge 0.05–0.5, 92 windows) −19 / −15 / −9.5 / −4.9 dB; upper band (edge ≥ 0.5)
   −9.7 / −1.1 / −1.1 / +3.3; over the limit −9.7 / −0.5 / +2.9 / +6.4. Player motor vs music 1.5–6 kHz: −5.5 to −6.9 dB. The tuned basis in
   `docs/status/audio.md` was sfx 1.0; the app ships sfx 0.9 (−1.8 dB). Fix: about −4 to −6 dB on the music in racing/final
   (`songs.js` STATE_MIX `out`/`final`, or `music.js` TRIM), sfx default 1.0, and/or duck the music by the edge-loop level.
3. **major · audio — cues that matter put most of their energy below 300 Hz (phone first).** Through the 350 Hz phone model:
   `laneSeat` 95 % <300 Hz → −13.1 dB · `bump` 6 m/s 92 % → −11.1 (12 m/s −9.5) · `boostEmpty` 93 % → −10.7 · `crashFar` 89 % → −9.8 ·
   `denied` and `ui:error` (square 165 Hz) 83 % → −7.7 · `rank.demote` −7.1 · `push` −6.3 · `strip` −5.7 · `crash` −5.6 · `boostFire` −4.5 ·
   motor at 10 m/s −6.1. On a phone, `bump` sounds at −40 dB RMS vs the phone-filtered music −26 dB (14 dB under); `laneSeat` 17 dB under;
   `denied` 6 dB under; the 1.2 kHz `laneArmed` blip ends up louder than a car-to-car hit. Fix: give each a 0.6–3 kHz body (bump: raise the
   950 Hz noise band and add a click; denied/error: move to ~330/440 Hz square with LP 2.5 kHz; laneSeat/boostEmpty: add a 1.5–3 kHz tick).
4. **minor · ui — hook options are dropped.** `ui.sound(name)` / `ui.stinger(name)` (`ui.js:97-103`, `toast.js:47`) forward only the name:
   `rank.tick` never gets `dir/step` so it plays one constant pitch (03 §8.9 asks for pitch rising with gains); toast `medal`/`dailyTier`
   always play the bronze figure, `achievementTier` tier 1, `streakDay` never adds the day-7 bell, `starEarned` n = 1, `results.row` no index.
5. **minor · audio — every overtake plays the position tone twice, and battles chatter.** `position` (rank change at 0 m) and `overtake`
   (2 m later) both play `positionUp/Down` (`index.js:423-436`, cooldown 0.25 s). Glacier: 6/6 overtakes double-toned 0.36–1.95 s apart;
   Grand Volt: 21/22; 63 position tones in 310 s; 19 up/down flips within 3 s (side-by-side rank flicker). Rush: each pass plays
   `positionUp` + `rushPass` together. Fix: tones only on `overtake` (and on `position` when no overtake follows within ~2 s), none in Rush.
6. **minor · audio — solo runs always get the P1 win fanfare.** A single-car race emits `finish{pos:1}` → `stinger('finish',{pos:1})`
   (brass + crash, 2 s) for every Time Attack / Edge Run / Overtake Rush, medal or not (harness: TA, EDGE, RUSH all `finish` o=1; app TA silver
   → `finish`). With finding 1 the medal is never voiced. Fix: in solo modes skip the fanfare and let results play `medal(tier)`.
7. **minor · audio — music slider at 100 % drives the limiter.** Volumes 0.9/1.0/0.9: the final-lap music alone peaks 1.235 (145 samples
   ≥ 1.0), sum 1.27, 0.49 % of final-lap samples over the 0.70 knee (kick peaks compressed ≈ 2.6 dB by the shaper). All at 1.0: sum 1.303.
   Fix: ~3 dB less music bus gain (pairs with finding 2).
8. **minor · audio — Versus music follows player 1 only.** `autoMusic` uses `listeners[0]`: player 1 finished at 75.6 s and the music went to
   `results` while player 2 raced on to 83.2 s; player 2's finish stinger was dropped by the 8 s `finish` cooldown (`uisfx.js:272`).
9. **polish · ui — built hooks with no caller:** `rival.intro` (no rival card exists, 03 §8.1), `race.gridPlate`, `race.photoFinish` (stretch).

## Works well (do not break)
- Event coverage: every 01 §15.4 event that should sound does (edge/draft/strip/crest are continuous loops, correctly); 03 §8.9 race hooks
  come from `frame()`; ui hooks for results/ranked/ghost/versus exist. Lap cue suppressed on final-lap start and finish (correct).
- Gain staging at defaults: no bus clips, 0 samples over the knee in any race at default volumes, 0 NaN anywhere, DC ≈ 0.
- Music follows the race: grid → racing (hard cut at GO) → final (last lap; last 15 s in Edge/Rush; TA last lap) → results (player finished
  or eliminated) → menu; pause overlay and resume; Retry resets. Checked offline and in the real app.
- Lifecycle in the real app: context `none` until the first tap, `running` after; hidden → `suspended`, master 0, clock stopped; visible →
  running, gain back to 0.81. Settings apply live with square law (0.5/0.2/0.6 → gains 0.25/0.04/0.36) and persist in `voltline.settings`.
  Pause silences the motors (gains 0) and resume restores 0.23.
- Voice caps held everywhere (max 5 world + 6 ui seen; pile-up test 12+6); node count flat over 330 s; motor voices capped at 4.
- All 9 audio files are in `sw-files.js` (offline OK). Determinism and onset/tail checks of the audio-check all pass.

## Not covered
Real phone speakers, taste (whine/squeal tonal fatigue is not judgeable by numbers: whine 1.3–3 kHz, squeal 0.76–1.6 kHz narrow band; edge
time 18–33 % of race time), Safari automation-timeline growth, CPU on a phone.
