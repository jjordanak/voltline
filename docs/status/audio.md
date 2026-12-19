# Status — audio (src/audio, tools/preview/audio.html, tools/audio-check.*, tests/audio)

STATE: COMPLETE 2026-12-12; review r1 fixes 2026-12-13 (mix levels, phone-speaker cues, position tones, solo finish, Versus) and review r2 fixes 2026-12-13 (ghost cue vs lap figures, per-race finish guard, results-screen ticks, last-15-s cue, volume 0 costs nothing, rivalIntro, push scrape loop): docs/status/review-audio.md.
**Nobody has heard any of this.** It was built on a machine with no speakers and verified only by numbers (offline renders, spectra, levels, a fake-context test). Balance, timbre and whether the music is any good are unjudged; expect a listening pass to change gains and patches (all in tables, see the end).

## Files
- `src/audio/index.js` createAudio (lifecycle, events → sound, listener geometry, automatic music) · `engine.js` buses, soft limiter, echo send, one-shot builder, voice caps, node accounting ·
  `motor.js` 4 motor voices · `carfx.js` listener loops (squeal, scrub, sparks, wind, draft, boost jet, strip hum, push scrape) · `sfx.js` 36 race one-shots · `uisfx.js` 26 interface sounds + 13 stingers ·
  `music.js` sequencer + `songs.js` songs / patterns (pure data) · `ambience.js` venue beds, spots, echo character. No imports outside src/audio except `src/core/prng.js`. No shims.
- `tools/audio-check.html` + `.js` (the automated check), `tools/audio-fake-race.js` (scripted 26 s race: snapshots + every handled event), `tools/preview/audio.html`,
  `tests/audio/audio.test.mjs` + `review-r1.test.mjs` + `review-r2.test.mjs` + `review-helpers.mjs` (phone model, frame() rig) + `fake-context.mjs`, `docs/status/audio-check.txt` (the full report of the last run).

## API as built
`createAudio({ context?, tap?, autoUnlock? })` → `unlock()` (Promise<boolean>), `frame({ cur, events, listenerCarId (id or [id, id]), realDt, trackLength? })`, `ui(name, opts?)`, `stinger(name, opts?)`,
`setMusic({ venueId, intensity, state })`, `setVolumes({ master, music, sfx })` (music 0 = music off the bus, master 0 = context suspended; both restore on raise), `suspend()`, `resume()`; extras `setRace`, `stopRace`, `tick(lookahead)`, `info()`, `trim`, `sfx(name, opts)`, `voiced(name)` (stinger played since setRace: the results screen skips a repeat), `names`, `dispose()`.
Also exported: `VOLUME_DEFAULTS` (= ui.js DEFAULT_SETTINGS 0.9 / 0.7 / 0.9, the engine's start volumes), `SFX_REF` 0.9, `volumeGains(v)` (square law; sfx gain (sfx/0.9)², unity at the shipped value), `POSITION_SETTLE` 2 s, `GHOST_MERGE` 0.25 s, `PUSH_HOLD` 0.65 s.
- Music `state`: `menu grid racing final results off`, overlay `paused`, or `race` (automatic from the snapshot: see DECISIONS 2026-12-12 audio, two lines the integrator must read).
- `ui` names: tap select back nav tick toggleOn toggleOff slider error open close coin equip pause resume toast star + every hook of 03 §8.9 (`race.*`, `results.*`, `rank.*`, `ghost.*`, `rival.intro`, `versus.ready`).
  `stinger` names (02 §15.1): starEarned rivalBeaten carWon purchase missionComplete achievementTier streakDay medal, + finish promote reveal ghostBeaten rivalIntro. Options: `{ n }`, `{ tier }`, `{ pos }`, `{ day }`, finish `{ pos, car }` (frame() passes `car`: once per player per race; without it, quiet if the race voiced any finish; the guard resets in setRace). Unknown names return false.
  Solo runs (one real car, or TA / EDGE / RUSH) finish on sfx `finishLine`, never the fanfare; position tones follow `overtake` events, an unexplained change is voiced after 2 s (DECISIONS 2026-12-13 review-audio). A ghostBeaten stinger within 0.25 s of the listener's lap / finalLap / finishLine figure plays instead of it (either order); EDGE / RUSH play finalLap once at 15 s left; a sustained push = one push one-shot + the carfx scrape loop (DECISIONS 2026-12-13 review-audio r2).

## How to run
- `node --test tests/audio/` → 26 tests, 26 pass, 6 s (song tables against 04 §6 keys and tempi; every scheduled pitch of every song and state is in its scale and range; every sound's automation is valid,
  starts and ends at zero and stops its sources; caps; lifecycle with a fake window; review r1: phone-speaker model of 18 cues, shipped volumes and taper, position tones, solo finish, Versus, edge duck; review r2: ghost cue vs lap figures both orders, per-race finish guard, counting ticks and their dip, last-15-s cue, music / master 0 lifecycle, rivalIntro phone loss, push scrape).
- `python3 tools/shot.py --url "http://127.0.0.1:8777/tools/audio-check.html" --wait 2 --wait-ready --timeout 400 --eval "window.__audioCheck.text"` → 56 s, **185 rows ok, all checks passed** at 44.1 kHz (2026-12-13, after the r2 fixes). `?only=shots,music,layers,transitions,ambience,car,mix,sim,caps,cost`.
- `tools/preview/audio.html`: buttons for every sound, song, state, layer solo, sliders for the car telemetry, the scripted race, live meter and node counts (looked at in 390×844 and 844×390). With shot.py:
  `--eval "window.__audioPreview.lifecycleTest()"` (real AudioContext, headless Chromium) → pass: `none` before unlock, running after, suspended after suspend() and while hidden (clock stopped), a gesture does not wake a hidden or suspended context; `--eval "window.__audioPreview.runSweep()"` → 26 s in real time, output peak 0.63, 39 sounds, 203 nodes peak (2026-12-12, before the review mix).

## Audio direction (the missing audio section of 04)
A toy heard from a few centimetres: dry, close, electrical. The motor is a saw + detuned square body (62 Hz at rest → 426 Hz at 80 m/s) with a whine partial at 4.5–7× in the 0.8–3 kHz band a phone speaker plays;
load opens its filter, lifting leaves a whirr, boost adds 18 % pitch. The grip edge is the lesson: scrub "shh" from ρ 0.85, a wavering tone from a fifth of the way in rising 760 → 1,180 Hz at the limit, then louder,
higher (1,600 Hz) and shaking with spark crackle past it. Pitched cues (countdown, cells, laps, positions, stingers) are tuned to the venue's key. Music: 5 layers (drums, bass, pad, arp, lead), one song per venue
(04 §6: workshop D dorian 112, arcade A minor 128, rooftop F♯ minor 122, canyon E Phrygian dominant 104, icecave C♯ minor 134, finale D minor 140; menu D dorian 108), 5 drum and 4 bass styles, seeded lead motifs;
state picks patterns, levels, tempo (final ×1.05) and a bus filter; intensity (race position, countdown) brings in lead, sixteenth hats, brightness. Levels and filters move at once, patterns on the bar line, GO is a hard cut.
While racing the music sits under the cars (racing −4 dB, final −6 dB from the first mix; the final lap lifts by density, tempo and filter). Ducks: deslot −10 dB 1.1 s, boost −3 dB, GO −4.4 dB, stingers −4 to −10 dB,
solo finish −4.4 dB, results-screen counting (row cascade, rating roll) −4 dB, and up to −3 dB under the listener's grip-edge sounds. The results song sits at the racing level. Gameplay cues carry a 0.5–3 kHz body (≤ 4.4 dB lost through a 350 Hz high-pass). Ambience per venue (bed + clock, cabinets, horn, crickets, drips, crowd) and a venue-sized echo send.

## Measured (pre-limiter bus, dB re full scale, shipped volumes 0.9 / 0.7 / 0.9: sfx unity, music 0.49; limiter is the identity below 0.70, ceiling 0.98). One-shots, `peak / rms dB` while sounding; all start at zero (first sample ≤ 0.0013) and are silent by the end of the render:
beep 0.30/−21 · go 0.47/−21 · launchPerfect 0.17/−29 · wheelspin 0.20/−28 · overLimit 0.17/−33 · crash 0.44–0.49/−28 · crashFar 0.35/−33 · reslot 0.28/−28 · ghostEnd 0.05/−39 · laneArmed 0.10/−35 · laneCancel 0.06/−37 ·
laneClick 0.33/−34 · laneSeat 0.23/−30 · denied 0.09/−27 · rub 0.23/−28 · bump 0.26/−30 (6 m/s) to 0.49/−25 (12 m/s) · push 0.14/−33 · draftIn 0.08/−38 · boostFire 0.34/−25 · boostFar 0.18/−30 · boostEnd 0.10/−39 ·
boostEmpty 0.15/−33 · cell 0.12/−33 · strip 0.10/−32 · slick 0.22/−30 · sector 0.04/−41 · lap 0.14/−31 (best 0.17/−30) · finalLap 0.17/−25 · positionUp 0.14/−33 · positionDown 0.12/−33 · whoosh 0.10/−37 · elimOut 0.12/−28 · elimOther 0.07/−38 · edgeScore 0.10/−35 · rushPass 0.13/−35 · finishLine 0.19/−30
UI: tap 0.12/−32 · select 0.19/−33 · back 0.11/−34 · nav, tick 0.07/−36 · toggleOn/Off 0.11/−33 · slider 0.05/−38 · error 0.11/−25 · open, close 0.11/−33 · coin 0.09/−35 · equip 0.28/−31 · pause, resume 0.11/−34 ·
toast 0.11/−33 · star 0.16/−31 · race.gridPlate 0.19/−35 · results.row 0.12/−32 · results.highlight 0.14/−30 · rank.tick 0.14/−30 (1.2-2 kHz) · rank.division 0.15/−30 · rank.demote 0.16/−28 · versus.ready 0.13/−35 · race.photoFinish 0.19/−34 · ghost.received 0.11/−30
Stingers: starEarned 0.21–0.23/−27 · rivalBeaten 0.38/−22 · carWon 0.39/−21 · purchase 0.21/−28 · missionComplete 0.23/−29 · achievementTier 0.27–0.29/−24 · streakDay 0.28/−29 · medal 0.16/−30 (bronze) to 0.28/−25 (volt) ·
finish P1 0.34/−23, P3 0.32/−24, P5 0.19/−24 · promote 0.33/−24 · reveal 0.36/−28 · ghostBeaten 0.17/−26 · rivalIntro 0.30/−23 (phone loss −3.4 dB, was −4.8). Largest one-shot: 54 nodes.
Music alone, 10 s per state at intensity 1, `peak / rms dB / spectral centroid Hz` (results column after R2-AUDIO-03, −2 dB):
| song (BPM) | menu | grid | racing | final | results |
|---|---|---|---|---|---|
| menu 108 | 0.27/−25.5/276 | 0.28/−26.9/193 | 0.27/−27.1/436 | 0.26/−27.0/548 | 0.22/−26.7/403 |
| workshop 112 | 0.27/−25.5/278 | 0.29/−26.8/194 | 0.29/−27.0/443 | 0.27/−27.0/561 | 0.26/−26.7/419 |
| arcade 128 | 0.22/−25.5/429 | 0.24/−27.2/299 | 0.29/−27.0/578 | 0.25/−27.3/688 | 0.22/−26.7/589 |
| rooftop 122 | 0.33/−25.4/403 | 0.28/−27.1/287 | 0.32/−26.8/584 | 0.29/−27.0/684 | 0.26/−26.6/572 |
| canyon 104 | 0.28/−25.4/275 | 0.29/−26.4/178 | 0.28/−26.8/320 | 0.28/−26.3/503 | 0.23/−26.5/359 |
| icecave 134 | 0.26/−25.5/324 | 0.26/−27.1/261 | 0.28/−26.9/513 | 0.29/−26.6/597 | 0.22/−26.6/460 |
| finale 140 | 0.29/−26.1/447 | 0.33/−27.1/320 | 0.34/−26.8/653 | 0.27/−27.3/784 | 0.25/−27.1/668 |
Layers alone (racing, every song within 0.2 dB): drums −33.1, bass −32.2, pad −35.6, arp −35.6, lead −34.1, all −26.9. Paused −34.7. Duck 0.3 measured −10.3 dB, back within 0.2 dB. After `off`: silent, graph off the bus. Ambience beds −39 to −44 dB.
Motor alone: pitch within 0.4 % of the mapping at every speed (131 Hz at 10 m/s, 282 at 46, 426 at 80; boost 333 / 503); −24.5 dB at full load, lifted −13.2 dB, boost +3.5 dB, grid rev 93 Hz −31 dB, parked and deslotted silent.
Squeal at 30 m/s: ρ-band 0.25 / 0.5 / 0.75 / 1.0 → −38 / −32 / −27 / −25 dB, tone at 967 / 1,068 / 1,169 Hz (wanted 970 / 1,075 / 1,180); over 0.3 / 0.6 / 1.0 → −23 / −22 / −21 dB; on a crest (load 0.4) −36 dB. Wind −55 / −44 / −37 / −29 dB at 15 / 30 / 46 / 80 m/s; draft −28.5; boost jet −29.7; strip −30.9.
Whole mixes: scripted race 26 s → rms −21.6 dB, peak 0.64, 0.000 % of samples over the knee, music states grid → racing → final → results. Real sim race (Sawhorse, 6 AI cars, 58 s, 134 sounds) → −22.3 dB, peak 0.61, at most 10 one-shot voices, 241 nodes peak. Flat-out listener on Lamp Loop (4 deslots, 9 over-limits, 2 bumps) → −22.1 dB, peak 0.55, 262 nodes peak. Limiter at 1 / 1 / 1 (Glacier Helix, 3 laps): peak 0.72, final lap 0.70.

## Mobile realities
- Created on the first gesture only (own capture-phase listeners; `unlock()` also public); when hidden or on `suspend()` the output fades (12 ms time constant) and the context is suspended 70 ms later; iOS empty-buffer unlock; no context, no cost before that.
- Caps: 12 world + 6 interface one-shots (lowest priority, then earliest-ending, is stolen with a 6 ms fade; a lower-priority newcomer is dropped), 4 motor voices (2 listeners max). Pile-up test, 60 sounds in one instant over final-lap music: 12 + 6 sounding, 29 stolen, 10 dropped, bus sum 2.86 → output peak 0.79.
- No steps anywhere: one-shots are linear-attack / exponential-decay envelopes ending in a ramp to zero; continuous sounds and all music notes are time-constant glides; song changes fade first.
- Nodes: 22 engine + 57 music + 41 motors + 27 listener loops (+24 for a second listener) + 11 ambience = **158 persistent in a race**, 211–264 at peak with one-shots; menus run 79 (engine + music). Idle motor voices, the listener loops, silent music (state `off` or music volume 0) and ambience are disconnected (not processed): a solo run costs one motor voice. Master volume 0 suspends the context. Pitch / filter / pan parameters are k-rate (the same race graph at a-rate rendered at 8× real time instead of 12×).
- Cost on this machine (one slow x86 thread): the whole race graph renders at 12–13× real time (about 8 % of a core); of that music 3.4 %, cars 2.8 %, idle engine 0.7 %. Not measured on a phone.

## Deviations, decisions
- `frame()` makes the event sounds itself; hooks via `ui()` are for UI-driven moments (DECISIONS). Kick drums are 2-node one-shots of a rendered buffer (fixed phase, click for small speakers): the only music nodes created while playing.
- No DynamicsCompressor: fixed gain staging + a wave-shaper soft limiter. Final-lap tempo ×1.05, menu/results ×0.88. A first lap never plays the "best lap" figure. 04 names no ambience per venue except `room`; the six are mine. Renders are bit-identical run to run except through the echo send (the browser's processing order in the feedback loop varies; ≤ 0.004 difference).

## Known gaps
- Never heard (above). No `fx.*` events exist in src/render yet, so crash bounces are scripted in the crash recipe, not synced to the tumble. iPhone's silent switch mutes Web Audio (not overridden).
  The TA ghost car and Rush traffic have no special voice (traffic gets normal motor voices when near). No per-car motor timbre from stats: character is a hash of the car id (`setRace` cars) → ±7 % pitch, whine ratio. sw.js precache must list the 9 files of src/audio (integrator).

## Three things most likely to be wrong
1. Taste: whether the motor whine is pleasant or piercing at speed (pure-ish tone at 1.3–3 kHz, 9–13 dB under the body) and whether the generated lead motifs are musical. Knobs: `motor.js` drive(), `songs.js` patches, `LEAD_RHYTHMS`, `mix`.
2. Balance on a real phone speaker: under about 300 Hz vanishes there (the gameplay cues now carry a mid body; bass and kick may read thin). The music now sits 1–3 dB under the effects while racing and the race level is −22 to −23 dB RMS at the sum: it may be too far back on headphones, and +1 to +2 dB at the bus sum is all the limiter leaves at 1 / 1 / 1.
3. Real-time behaviour under main-thread stalls (track load, GC): music is scheduled 0.2 s ahead from a 50 ms timer and from every frame; a longer stall skips to the next bar line by design. Only measured offline and for 26 s live in headless Chromium.
