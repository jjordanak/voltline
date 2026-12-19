# Review r2 — audio, by numbers (2026-12-13)

Lens: does every sim event and UI action that should make a sound make it; levels and gain staging per bus over whole
races; music follows the race; unlock, hidden, voice caps, long-race stability, settings volumes; phone-speaker risk.
Also: did the round-1 audio fixes (R1-AUDIO-01…05, and the sound parts of R1-UI-02/03/26) hold?
Nobody listened (no speakers here). Every claim below comes from an offline render or a probe of the real app.
I edited nothing under src/, styles/, tests/, index.html, sw.js or the manifest.

## How it was measured (can be rerun)
- `node --test tests/audio/` → 19 / 19 pass (4.8 s). `tools/audio-check.html` → 185 rows ok, "RESULT: all checks passed"
  (55.7 s; same rows as docs/status/audio-check.txt).
- Harness `/tmp/r2a/` (copied from the r1 one and checked against the current tree): `prelude.js` (an AudioWorklet that taps
  every bus of `audio._.eng` and keeps peak, RMS, NaN, samples over the 0.70 knee and band energies per 0.25 s), `race.js`
  (real `src/core` races with AI drivers. The listener is a bot in the player's seat. Audio is driven the way
  `src/app/session.js` drives it: setRace, `setMusic race`, one `frame()` per 60 Hz frame with every drained event, a
  2 s hold, `setMusic results`, stopRace, then the results-screen calls), `part*.js`, `run.sh <part> <out.json>`.
  OfflineAudioContext at 44.1 kHz. Volumes are the shipped 0.9 / 0.7 / 0.9 unless noted.
  The new parts for this round are `partH` (a listener that rams traffic, to get contact), `partS` (stacked cues and the
  fanfare guard), `partT` (toast bursts over the menu music) and `partM` (UI cues against the menu and results music, per
  band). There is also `node/ta-laps.mjs`.
- Real app (`index.html?debug=1&nosw=1&q=low`, through shot.py, `/tmp/r2a/app/p*.js`): every audio entry point is wrapped
  and logged. The probes tap the title, emulate `document.hidden`, call `app.setSettings`, run a career race (L1E1), a
  Time Attack (T1) and a ghost race. Each race is fast-forwarded to about 60 m before the line, then runs live to the results.
  They also open the L1B duel card and buy upgrades in the garage. This machine runs the app at 2–3 fps, so the sim runs
  at about 0.1× (MAX_STEPS_PER_FRAME 6). Real-time races cannot finish here; the last lap and the results run live.

## Per-bus levels, full race (Glacier Helix, icecave, 3 laps, 6 cars, racing phase 4 → 151.7 s; dB re full scale)
| bus | peak | RMS | loudest 0.25 s | energy < 300 Hz | samples over knee / ≥ 1.0 | NaN |
|---|---|---|---|---|---|---|
| master (output) | 0.438 | −24.7 | −19.3 | 39 % | 0 / 0 | 0 |
| sum before limiter | 0.541 | −22.9 | −17.4 | 39 % | 0 / 0 | 0 |
| music (after vol) | 0.303 | −27.5 | −24.4 | 55 % | 0 / 0 | 0 |
| sfx (after vol) | 0.512 | −24.8 | −17.8 | 30 % | 0 / 0 | 0 |
| motors / carfx / shots | 0.451 / 0.270 / 0.423 | −25.5 / −35.5 / −40.5 | | 32 / 4 / 45 % | 0 | 0 |
| ui / amb / echo | 0.206 (0.509 at GO) / 0.059 / 0.084 | −43.7 / −41.6 / −54.1 | | | 0 | 0 |
Before the final lap: music −27.7 dB, sfx −24.4 dB. Final lap: music −27.0 dB, sfx −25.6 dB. Results: music −25.6 dB,
sum peak 0.314. Whole-race output peak 0.45. The edge cue (carfx) against the music, by band (0.3–0.7 / 0.7–1.5 / 1.5–3 /
3–6 kHz): upper edge band +5.3 / +5.2 / +9.6 dB; over the limit +6.0 / +9.0 / +11.7 dB. The motor against the music through
the phone model, car planted: +2.3 dB.
- Volumes 1 / 1 / 1: sum peak 0.718, final lap 0.696, 0.000 % over the knee, 0 samples ≥ 1.0. Music at 1.0 alone: 0.686.
- Grand Volt, 6 laps, 330 s with a 6 s pause: racing sum 0.552 / −22.5 dB, music −27.6 dB, sfx −24.2 dB. 156 persistent nodes
  from start to finish, transient nodes ≤ 19. At most 5 world + 3 ui voices; 0 stolen, 0 dropped. 0 NaN on every bus.
  Render cost stays flat (2.6–4.3 s per 10 s of audio). JS heap 148 MB. States: grid → racing → racing+paused → racing →
  final (265 s) → results (315.4 s) → menu.
- Rammer (Lamp Loop, the listener pins the throttle behind traffic): 21 contact events gave 2 `bump` and 19 `push` sounds,
  5 deslots, sum peak 0.579, sfx −22.9 dB, 0 over the knee.
- Versus (Cold Snap, 2 listeners): music goes to results at 83.2 s (when player 2 finishes), and both finish stingers play.

## Round-1 fixes: all held
R1-AUDIO-01 (mix levels above; the limiter is never driven). R1-AUDIO-02: worst phone loss among gameplay cues is
−4.4 dB (bump −4.4 / −4.2 at 12 m/s, laneSeat −4.2, boostEmpty −3.3, crash −3.1, crashFar −3.9, denied −1.6).
R1-AUDIO-03: Glacier, 10 tones for 6 overtakes, each overtake voiced once. Grand Volt, 18 tones for 15 overtakes and 38
position events. Rush, 0 position tones. R1-AUDIO-04: EDGE, RUSH and TA end on `finishLine`, and the results-screen fanfare
is swallowed. R1-AUDIO-05 (Versus, above). R1-UI-02/03 in the app: the career win plays `achievementTier {tier:3}` and
`starEarned {n:2}`. The TA silver plays `medal {tier:2}` on the stamp. `results.row` gets index 0–3. R1-UI-26: opening the
L1B card plays `rival.intro` (ok).

## Findings (most severe first)
1. **minor · audio — the ghost-beaten stinger lands on top of the lap cue in Time Attack, the Daily TA and ghost races.**
   session.js:280/312 calls `ui('ghost.beaten')` (a stinger that ducks the music −6 dB for 1 s) on every lap that beats a
   ghost. In the same tick, frame() plays the lap cue (index.js:428: the best-lap bells, `finalLap`, or the solo
   `finishLine`). The session ghost is the run's best lap so far, so every best lap from lap 2 on gets both cues. A lap
   that beats the medal pace ghost (plansModes.js:119–130) gets both too, and so does every lap of a won ghost race.
   A won ghost race also plays `ghostBeaten` again on the results screen (results.js:328).
   Real app TA: `ghost.beaten` at 159 759 ms, `finishLine` at 159 789 ms. Offline, each pair rendered alone:
   | pair | peak (alone → together) | distinct note onsets (alone → together) |
   |---|---|---|
   | lap(best) + ghostBeaten | 0.129 / 0.135 → 0.189 | 3 / 4 → 2 |
   | finishLine + ghostBeaten | 0.151 → 0.213 | |
   | finalLap + ghostBeaten | 0.135 → 0.262 | 6 → 2 |
   The two figures smear into one. In bot TA runs, 1–2 laps per 5-lap session got both cues (`node/ta-laps.mjs`).
   Fix: in audio, when a ghostBeaten stinger has played within ~0.25 s, play it instead of the lap / finalLap /
   finishLine figure, not over it. Have results skip `ghostBeaten` if the race already voiced it.
2. **minor · audio — the results screen plays the win fanfare a second time after a pause during the finish hold.**
   The repeat guard is wall-clock (uisfx.js:15/287, FINISH_REPEAT 8 s). The race stays live and pausable for the 2 s hold
   (session.js:291), and hiding the tab pauses it automatically. Offline (`partS`, P1 duel): pause 0 s or 4 s → the results
   call is swallowed; pause 7 s → `stinger('finish',{pos:1})` plays (true); 20 s → also plays. In the real app on this slow
   machine, the 2 s hold took 14 s of wall time and the full P1 fanfare played twice: `{pos:1,car:'player'}` at 128 658 ms,
   then `{pos:1}` ok at 142 433 ms. Fix: guard per race (reset in setRace), not by time, or drop results.js:571's call.
3. **minor · ui — two toasts appear together and each plays its stinger at once; purchases add theirs on top.**
   toast.js:48 voices each toast as it shows (MAX_VISIBLE 2), and upgrades.js:69 / paint.js:83 play `purchase` in the same
   tick as the toasts that applyMeta flushes. Real app, first upgrade buy: `achievementTier ×2` and `purchase` within 9 ms.
   On a later buy, two `toast` sounds came 1 ms apart. Over the menu music (`partT`): ui peak 0.534 against 0.262 for one
   `achievementTier`; two toasts 0.22 against 0.11 (+6 dB). Fix: space toast stingers like results.js does (STINGER_GAP_MS
   900), or play only the top-ranked one per burst; no `toast` sound for a confirm toast that follows an explicit stinger.
4. **minor · audio — results-screen ticks are buried under the results music.** At the shipped volumes (`partM`), best-band
   SNR against the results music, for workshop / rooftop / arcade:
   | cue | workshop | rooftop | arcade |
   |---|---|---|---|
   | `rank.tick` +0 points | −7.0 | −4.9 | −6.5 |
   | `rank.tick` +24 points | −0.4 | −1.0 | −3.5 |
   | `rank.tick` −12 points | −2.8 | −3.5 | −6.0 |
   | `results.row` | +2.8 | +1.6 | +1.8 |
   | `select` | −0.1 | −0.8 | −3.3 |
   | `open` | −7 | | |
   Over the menu music the same cues measure +5 to +10 dB, so the problem is the results mix: its music is about 2 dB louder
   than racing (−25.6 against −27.5 dB). The rating roll is the moment 03 §8.8 voices "a tick per point".
   Fix: raise `rank.tick` and `results.row` about 6 dB and start the tick at 1 kHz or above, or dip the results music
   about 4 dB while the roll runs.
5. **minor · app — "Ghost beaten" (banner and stinger) on a millisecond tie that the result calls not beaten.**
   ghosts.js:185 compares the raw lap time with the ghost's `lapMs / 1000`. ghostOutcome (core/ghost/index.js:61) rounds the
   lap to the millisecond first. Real app, racing a link of my own TA lap: the bot drove 18.376895 s against a ghost of 18.377 s.
   In the race `ghost.beaten` fired, but the result says `ghostBeaten: false, margin 0`. Fix: apply the same rounding in
   beatenBy.
6. **polish · audio — Edge Run and Overtake Rush switch to the final music at 15 s left with no cue.** `partE`: both go
   racing → final at 28 s of 40 s. No `finalLap` or other cue plays (races and TA get `finalLap`). Fix: play `finalLap` or a
   short "15 s" figure when `lastSeconds` first becomes true (index.js:558).
7. **polish · ui — pausing and resuming play two interface sounds at once.** ui.js:401 plays `pause` and then openSheet
   (:280) plays `open`. pause.js:25–26 plays `close` (via closeSheet) and then `resume`. They move in opposite directions:
   `pause` falls 5 → 3 while `open` rises 0 → 3. Offline, pause + open: 3 + 1 onsets → 1. Fix: skip the sheet's own sound
   when the caller plays one.
8. **polish · audio — music volume 0 (or master 0) keeps the whole graph running.** Real app, `setSettings({music: 0})`:
   musicVol is 0 but the music is still connected and scheduling (57 nodes, about 3.4 % of a core here per the audio
   status note). Master 0 keeps every bus running. Fix: treat music 0 as state `off`, and suspend the context at master 0.
9. **polish · audio — `rivalIntro`, now played on the duel card (R1-UI-26), is the most bass-heavy cue.** It has 55 % of its
   energy below 300 Hz and loses −4.8 dB through the phone model, the most of all ~75 cues (centroid 325 Hz). On a phone
   speaker it is a thin rumble. Fix: give it a 0.6–2 kHz body, as was done for the R1-AUDIO-02 cues.
10. **polish · audio — a sustained push is a 2 Hz click track.** The core rate-limits `push` to one per 0.5 s per pair, and
    each one is a one-shot. Rammer run: 18 `push` sounds, 7.65 → 16.15 s, exactly 0.50 s apart. Fix: a contact-scrape loop in
    carfx, driven while push events keep coming.

## Works well (do not break)
- Event coverage: every 01 §15.4 event that should sound does. Edge, draft, strip and crest are continuous loops, and
  that is correct. The lap cue is held off on the final-lap start and the finish. Solo runs end on `finishLine`. The
  03 §8.9 race hooks come from frame(). The UI hooks for results, ranked, ghost and versus exist. Every 02 §15.1 stinger is
  reached in the real app.
- Gain staging: no bus goes over the knee at the shipped volumes or at 1 / 1 / 1. 0 NaN anywhere. The music sits 2.8 dB
  under the effects while racing, and the edge cue comes up through it.
- Music follows the race (in the harness and in the app): grid → racing (hard cut at GO) → final (last lap, or the last
  15 s in EDGE / RUSH) → results (on the player's finish or elimination; Versus waits for both players) → menu. The pause
  overlay and resume work, and the motors go to 0 while paused.
- Lifecycle in the app: no context before the first tap and `running` after it, with the menu music starting. Hidden →
  `suspended` with gain 0, and the clock stops (0 s advanced in 0.5 s). A gesture while hidden does not wake it. Visible →
  running, gain 0.81. Settings apply live: 0.5 / 0.2 / 0.6 → 0.25 / 0.04 / 0.444 (sfx is (v/0.9)²); 0 → 0.
- Voice caps and nodes hold over 330 s. The phone-safe recipes of R1-AUDIO-02 hold (≤ 4.4 dB lost).

## Not covered
Real phone speakers and taste. The browser's real autoplay gating: shot.py launches Chromium with
`--autoplay-policy=no-user-gesture-required`, so only the code path was checked. iOS silent switch and the `interrupted`
state. The 300 ms frame watchdog (index.js:136) against real main-thread stalls, which cannot be measured offline (`offline`
turns it off), and this machine's 2 fps sets it off on every frame. Live ghost-race audio after a win: the bot tied the ghost.
