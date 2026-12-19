# Review r1: triage (lead, 2026-12-13)

Input: the seven r1 reviews (racing, ux, visual, robust, progression, audit, audio) and 76 findings.
Result: **67 items** (12 major, 34 minor, 21 polish) in six owner buckets. 5 findings were merged into others as duplicates, and 4 were dropped (see the end).
Each item is assigned to the area where the fix belongs, which is not always the area the lens guessed. Scratch repro scripts live under /tmp (vlr, vlr2, vlp, r1a, r1ux, r1audit).
They were written by the reviewers and are not in the repo. If one is gone, the "by hand" line or the URL in the same item still reproduces the problem.

## Rules for every fixer
- SPEC.md still binds you: no build step, `src/core` determinism (no `Math.sin`/`Math.random` and so on), `src/render` never mutates state, and no git writes.
- If you change a rule another engineer could trip over, add a dated DECISIONS line. That includes any rule printed in 01, 02 or 03.
- Before handing off, run `node --test tests/` (361/361 at review time), `node tools/build-sw-list.mjs --check` if you add or move shipped files, and `node tools/ref-laps.mjs --check` (0.00 %) if you touch core or AI.
  Then update your module's status note.
- Use `tools/shot.py` for browser work, one browser at a time. **Never `pkill -f tools/shot.py`**: it kills other engineers' runs (r1-visual process note).
- When an item names a file outside your area, make only that small change. Mark it `FIX(<area>)` and list it in your status note.

## Order and coupling between items
1. **R1-CORE-01** (Rush traffic) and **R1-CORE-04** (AI contact) change race results. They land before the balance pass **R1-META-01** / **R1-META-04**. CORE-01 also regenerates the RUSH refs.
2. **R1-APP-01** (cache-first SW) must land with **R1-APP-04** (update flow). Otherwise cache-first leaves players on an old version.
3. **R1-UI-03** (forward sound options) comes before **R1-UI-02** (reward stingers). Ship **R1-AUDIO-04** (no solo P1 fanfare) together with UI-02 so solo runs still get a sound.
4. **R1-RENDER-10** adds a renderer flash scale, and **R1-APP-07** wires it from the setting.
5. **R1-RENDER-05** includes a one-line `warp` bump in `src/app/ghosts.js`. **R1-UI-06** includes a two-line player forward in `src/app/session.js` / `main.js`.
6. **R1-AUDIO-01** (mix levels) comes before the acceptance numbers of **R1-AUDIO-02** (phone-speaker cues).
7. **R1-UI-01** (history / Back) and **R1-UI-24** (Settings sheet Back) should be done together.

---

## core (5)

### R1-CORE-01 · major · Overtake Rush: skill hardly changes the pass count, and on 2-lane tracks two traffic cars running abreast wall the player off
- Lenses: racing. Files: src/core/sim/traffic.js, src/core/ai/traffic.js, src/core/sim/modes.js, then tools/ref-laps.mjs → src/meta/data/ref.generated.js.
- Repro: `node /tmp/vlr/rushwall.mjs` (6 seeds per layout, ai:wren at skill 1.0, 80 s Rush). By hand: `node tools/sim-race.mjs --track T9 --mode RUSH --duration 80 --driver wren --skill 1.0 --seed N`.
  Also `/tmp/vlr/rush.mjs` (skill 0.4 vs 1.0), `/tmp/vlr/rush9.mjs T9 glint 1` (a trace of the wall) and `/tmp/vlr/dailyrush.mjs`.
- Expected: the score rises with driving skill (01 §13.8, 02 score tiers), and 01 §13.8's rule that recycling "keeps at least one lane free" holds the whole time traffic is near the player.
- Actual: on T1, skill 0.4 gets 7–8 passes and skill 1.0 gets exactly 10 in 6 of 6 seeds. T3: 5–8 vs 10. Daily Rush on 2-lane days: skill 0.6 scores the same as skill 1.0.
  T9 (career L5E5, 2 lanes): two traffic cars sit abreast within 40 m ahead of the player for 29.5 % of the session, with a longest wall of 34.6 s.
  A perfect driver queues for 38.6 s of 80 and gets 5–9 passes. 6 of 29 Daily Rush days are on 2-lane tracks.
- Fix: (1) Extend the free-lane rule from placement time to the whole run. A traffic car must never close to within ±30 m of another traffic car so that every lane is blocked: the later or faster one holds back, matching speed at least 30 m behind, or is re-placed.
  (2) Measure skill 0.4 against 1.0 again. If the count still saturates, make the re-placement distance time-based: a few seconds ahead at the player's current speed. That changes 01's literal "+240 m", so it needs a DECISIONS line.
  (3) Regenerate the RUSH refs (`tools/ref-laps.mjs`) and re-run the Rush medal thresholds in tools/balance.mjs.

### R1-CORE-02 · minor · A stopped car is a permanent wall outside zones, and the race can stall forever
- Lenses: racing. Files: src/core/sim/race.js, contact.js, snapshot.js; src/core/ai/relations.js, lanes.js.
- Repro: `node /tmp/vlr/park.mjs`. The scripted player never launches (park:0) or lets go of the throttle at 20 s (park:20), from grid slots 1–3 on T1/T2/T3/T6/T9, in a real AI field.
- Expected: 01 §14.2 #4 says traffic never traps a car for good. A car standing on the track must not freeze everyone behind it, versus included.
- Actual: 1–5 AI cars were trapped in 26 of 30 runs. On T1, a player who never launches keeps the car behind him on the grid all race (ines ends at p −12).
  T6 park:20 from grid 1 and 3: "race NOT DONE at 397 s", with all five AI cars queued.
- Fix: a marshal rule in the sim, counted in ticks and deterministic. It applies only while RUNNING, never in the countdown.
  A car that has been below about 0.5 m/s for 2 s while another tangible car waits behind it in its lane becomes intangible and is drawn as a ghost. It turns solid again once it is moving and overlaps nobody.
  Check that the AI's 5 s lane penalty for a stopped car no longer holds cars back once that car is a ghost. Do not allow lane changes outside zones: that breaks 01's zone rule.
  Solo REF runs are unaffected, so `ref-laps --check` stays at 0.00 %. Follow sim.md's SIM_VERSION rule.

### R1-CORE-03 · minor · Finished cars drive into each other after the flag and stay merged, drawn solid, for the whole parade
- Lenses: racing. Files: src/core/sim/race.js, car.js, snapshot.js.
- Repro: `node /tmp/vlr/postfinish2.mjs` (T6 seed 1, stand-in player at skill 0.6, AI at 0.75; prints nell and arvid once per second after 114 s). Survey: `/tmp/vlr/postfinish.mjs`.
- Expected: cars never visibly overlap.
- Actual: the nell/arvid gap goes +9.07 → +5.66 → −2.39 m, then stays −2.51 m every second to 150 s. Both are FINISHED, ghost=false, at 15 m/s.
  This happened in 4 of 36 races. 142–604 ticks of overlap happen before DONE, in front of a player who is still racing.
- Fix: a FINISHED car follows the finished car ahead in its lane at a gap of at least CAR_LEN + 3 m, capped at FINISHED_SPEED, instead of holding a flat 15 m/s.
  Fallback: set `ghost: true` only while a finished car actually overlaps another. Do not set it for every finished car: the whole results parade would turn translucent.
  Update the DECISIONS 2026-12-10 "after the flag" line.

### R1-CORE-04 · minor · The AI never makes contact: Roxy's bump signature and the pusher trait never fire
- Lenses: racing (this also absorbs the concrete part of the dropped "duels are processional" finding). Files: src/core/ai/relations.js, driver.js, forward.js.
- Repro: `for t in T1..T11: node tools/sim-race.mjs --track $t --repeat 8`. Roxy: `node tools/sim-race.mjs --event L2B --human 0.8 --seed 1..6 --log --short`.
  Player taking hits: `/tmp/vlr/run1.mjs <tracks> slow:0.82 2` and `/tmp/vlr/slowlead.mjs`.
- Expected: 03 §1.9 and §2 say pushers (Roxy, Kofi) push on straights at a closing speed of 1.2 m/s or less.
  Roxy may also bump on a straight: closing at 3 m/s or less, at least 8 s apart, and never within braking distance + 40 m of a corner.
- Actual: 88 all-AI races had 1,000 overtakes and 0 bumps. In about 70 races with a scripted player, hitsTaken was 0. Roxy's duel L2B over 6 seeds: 0 bumps.
- Fix: instrument the push and bump gates (straight window, closing band, perception delay, interaction with the no-chop rule) and find the gate that never opens.
  Test with a player sitting in Roxy's lane on a long straight. Keep every bound from 03 and the AI's no-cut-in cleanliness.
  While there, check 03 §2's Roxy tell: 0.6–1.4 self-inflicted deslots per duel when she is followed closely. REF solo laps must not change.

### R1-CORE-05 · polish · Ghost and Daily link names keep bidi and control characters (U+202E reverses the card text)
- Lenses: audit. Files: src/core/ghost/codec.js, src/meta/dailyx.js.
- Repro: `node /tmp/r1audit/ghostname.mjs`. The decoded name keeps U+202E. parseDailyLink strips C0 only, and codec decode strips nothing.
- Fix: one exported sanitiser in codec.js, also used by `parseDailyLink`. It drops C0/C1, U+200B–200F, U+202A–202E and U+2066–2069 from the name.
  Run it after the checksum and track-hash checks so existing links still validate.

## meta (7)

### R1-META-01 · major · One upgrade level over parity makes rival duels and finals walkovers, and the economy pays for that level
- Lenses: progression. Files: src/meta/data/career.js, tools/balance.mjs, src/meta/data/ref.generated.js, docs/status/balance-table.md.
- Repro: `node /tmp/vlp/overlevel.mjs L3B,L4B,L5B,L6B 10` and `node /tmp/vlp/overlevel.mjs L3E4,L3E8,L4E4,L4E8,L5E7,L5E8,L6E3,L6E8 8`.
  Whole career: `node /tmp/vlp/career.mjs typical 30 60 /tmp/vlp/career-typical.json 10`.
- Expected: a typical player wins 30–50 % of duels and 45–75 % of regular events (DECISIONS 2026-12-13 balance) in the garage the economy actually funds.
- Actual: income runs 2.0–2.6× parity in leagues 2–5. A cheapest-first spender capped at parity +1 had coins left at every duel and sat at Rec. PR +2/+11/+15/+10/+6/+11 for L1B–L6B.
  Duel wins, parity → over (out of 10): L3B 1→7, L4B 4→10, L5B 4→10, L6B 4→9. Regular events (out of 8): L4E8 4→8, L6E8 5→8.
  The typical career passed 46 of 52 events on the first try. Rivals 1, 3, 4, 5 and 6 fell at the first attempt, and the Champion was won in 10 of 11 tries.
- Fix: make balance.mjs's typical player race the "over" garage (garagePlan without the parity cap), at least for duels and league finals. Then raise ai.skill and ai.level until the targets hold, duels and finals first.
  Afterwards regenerate the refs, update balance-table.md and add a DECISIONS line.
  **Rejected:** "duel AI level = max(event level, player level)". That changes difficulty based on the player's car, against 02 §2.2 rule 15 ("a hint, not a change in difficulty").
  Land this after R1-CORE-01 and R1-CORE-04. Keep the L1E2 locks in tests/meta/core.test.mjs.

### R1-META-02 · minor · Medal and target times round to the nearest 0.01 s, so a lap equal to the REF misses gold by a few ms
- Lenses: progression. Files: src/meta/data/ref.js (`medalTimesFromLaps`), src/meta/daily.js (`dailyTargets`).
- Repro: `node /tmp/vlp/dailyta.mjs 2026-12-20,2026-12-21,2026-12-27,2026-12-28,2027-01-03` and `node /tmp/vlp/reflap.mjs`.
- Expected: 02 §8.3 says "Gold = 1.00 × PL", so a lap equal to the REF earns gold.
- Actual: the REF bot gets silver on 5 of 5 Daily TA days (23.562 vs 23.56, and so on). Career TA at level 3 on T1: 17.525 vs 17.52.
  Typical players got bronze on every TA Daily: 220–350 coins against 560–1,230 on other days.
- Fix: round time thresholds up to the next 0.01 with a float guard, `ceil(x·100 − 1e-9)/100`, for all four medals and the Daily tiers. Update any test that locks medal tables.

### R1-META-03 · minor · A ghost link beaten after the day's 3 paid wins is marked beaten and can never pay later
- Lenses: progression. Files: src/meta/commit.js (plus a save default).
- Repro: `node /tmp/vlp/ghost.mjs`. Link 4 pays 0 on day 1 (the cap, correct) and still 0 on day 2.
- Expected: 02 §6.2.5 pays once per distinct link, at most 3 paid links per day.
- Fix: decide payment from a separate `ghostLinks.paid` list. It is a migration default seeded from `beaten`, so nothing already paid can pay twice.
  Keep `beaten` and `stats.ghostLinksBeaten` counting every win. Own links and repeats still pay 0.

### R1-META-04 · minor · Edge Run tiers swing wildly at constant skill: late EDGE gold stars take 15–20 tries and even the pass star is a coin flip
- Lenses: progression. Files: src/meta/data/economy.js (`EDGE_TIER_FACTORS`), src/meta/data/ref.js, tools/ref-laps.mjs, tools/balance.mjs.
- Repro: `node /tmp/vlp/edge.mjs` and `node /tmp/vlp/edge2.mjs` (L4E2, L5E3, L6E7, L2E4; 12 seeds; skill 0.9; "over" garage).
- Actual: L5E3 at skill 0.9 scores 38k–98k with 45–47 s of edge time in every run and 0 deslots in 11 of 12. Tiers none/bronze/silver/gold: 5/4/2/1.
  The typical career spent 55 of 213 career attempts on L4E2, L5E3 and L6E7.
- Fix: keep 01's chain reset to ×1. It is a core rule and is not to be softened. Fix the thresholds instead: derive the EDGE ref from a REF run with the mistake model on (median of N seeds), or lower the silver and gold factors.
  Target: at skill ~0.9 a player clears the pass star at least 80 % of the time and gets gold within a few tries. Do this in the same balance pass as META-01, then confirm with a human playtest.

### R1-META-05 · polish · Importing a save keeps the previous save's personal-best ghosts
- Lenses: progression. Files: src/meta/store.js (`importApply`).
- Repro: `node /tmp/vlp/importghost.mjs`. The HUD shows a PB of 17.785 while "Your best" replays the old 19.538 lap.
- Fix: `importApply` removes the PB ghost keys `voltline.ghost.<slot>.<class>` and the daily ghost, as `reset()` does. Keep received challenges (`voltline.ghost.rx.*`): they belong to the device.

### R1-META-06 · polish · Import rejects export text that a mail or chat app line-wrapped
- Lenses: robust. Files: src/meta/store.js (`parseExport`).
- Repro: `app.importPreview(text.replace(/(.{76})/g, '$1\n'))` returns reason `format`.
- Fix: strip all whitespace before splitting on '.'. base64url never contains whitespace.

### R1-META-07 · polish · Award texts read "Win 1 career events", "Win 1 Elimination events", "Create 1 ghost challenge links"
- Lenses: ux. Files: src/meta/data/achievements.js (lines 54, 80 and 89) and its label formatter.
- Fix: add a singular/plural template (`{n} event|events`), or special-case n = 1. Sweep the other achievement texts as well.

## render (14)

### R1-RENDER-01 · major · Boost post effects wreck the Far and Overhead cameras (stepped ghost copies, fringing, fat bars)
- Lenses: visual. Files: src/render/fx.js (lines 449-452), src/render/cameras.js (lines 248-250), src/render/shaders/post.js.
- Repro: `python3 tools/shot.py --url 'http://127.0.0.1:8777/index.html?shot=1&nosw=1&track=T3&t=10.3&cam=overhead&q=high' --wait-ready --out /tmp/a.png`. Compare with t=9.5, and with cam=far at t=10.3.
- Expected: 04 §9.3: overhead and far stay readable while boosting.
- Actual: 4 ghost copies about 12 px apart, red/blue fringe and six 20–40 px diagonal bars. The cars cannot be found.
- Fix: scale bfx and the speed lines, top-speed lines included, by camera: chase 1, far 0.5, overhead 0. In the final pass, clamp the vanishing point to the view and cap |toVp|.

### R1-RENDER-02 · major · The Workbench venue (T1/T2 and the title attract race) shows a pure black void over the top 25–50 % of the frame
- Lenses: visual. Files: src/render/venues/workshop.js (lines 18-19).
- Repro: `python3 tools/shot.py --url 'http://127.0.0.1:8777/index.html?shot=1&nosw=1&track=T1&t=7.6&cam=chase&q=high' --wait-ready`, and the title screen.
- Actual: RGB (0,0,1). Share of near-black pixels in the top 35 % of the frame: 83 / 82 / 100 / 84 % (other venues 0–40 %). This is the first venue and the title screen.
- Fix: lift the sky, fog and shelf colours to a visible dark navy (horizon around #26304F). Remember that the final pass's contrast clips channels under ~4.5 % linear (DECISIONS 2026-12-12 venues).
  Or give the far walls a dim lit band. Target: the other venues' near-black share while keeping the night-workshop mood.

### R1-RENDER-03 · major · The trackside camera crops cars in portrait, fills the lower half with black deck, and the track's own plinth sometimes blocks it
- Lenses: visual. Files: src/render/cameras.js (line 618 fov, line 622 AIM_LOW, `pickTrackside`).
- Repro: portrait `index.html?shot=1&nosw=1&track=T5&t=34.6&cam=trackside&q=high` (also T3 t=12, T9 t=34.5).
  Occlusion: `track=T1&t=2&cam=trackside` at `--size 844x390`, then step 2.2 s at a time with `__vl.fastForward`. The cuts at about t=4.7 and 23.6 are blocked.
- Actual: a fixed 12 m vertical frame spans about 5.5 m across in portrait, so cars are cut at the sides, and 40–60 % of the frame is black deck. 2 of 9 landscape cuts on T1 show only the roof over the plinth.
- Fix: fov from `FRAME / min(1, aspect)`, and AIM_LOW only when aspect ≥ 1. In pickTrackside, skip a site whose sight line to the car passes below road height plus the barrier top (sample about 6 points against `poseAt`).

### R1-RENDER-04 · minor · fx uses `e.time` as the event's sim time, but lap and finish events carry the lap or total time: the lap flash shows on lap 1 only, and a TA finish never gets confetti
- Lenses: audit. Files: src/render/fx.js (lines 215-245, 458, 490), src/render/fx/emitters.js (line 591), docs/status/sim.md.
- Repro: `node /tmp/r1audit/evtime.mjs`. TA lap 2: e.time 17.86 vs simTime 36.70. TA finish: 53.54 vs 72.38.
  The stale firePool also cancels a bump or deslot pool fired in the same frame, because there is a single dynamic pool slot.
- Fix: in fx, use `const at = typeof e.simTime === 'number' ? e.simTime : e.time;` for every event. Add a test with a lap-2 event and a TA finish, and correct the events line in sim.md.
  A grep found no other consumer with this bug: session.js reads `e.time` as the lap time on purpose.

### R1-RENDER-05 · minor · The renderer interpolates cars across teleports: Rush re-placement and TA ghost restarts draw a car up to ~L/2 away for one frame
- Lenses: audit. Files: src/render/renderer.js (lines 446-457), src/render/fx.js (trails), src/app/ghosts.js (one line).
- Repro: `node /tmp/r1audit/warp.mjs`. 10 re-placements in 75 s, worst jump 400 m. At tick 1454 a car is drawn at p 445.4, 113 m ahead of the player, where no car is.
- Fix: in `frame`, when `a.warp !== b.warp` use b for both (no lerp) and reset that car's body motion, trails and sparks. Make app/ghosts.js bump the ghost car's `warp` whenever it restarts.

### R1-RENDER-06 · minor · The quality governor gets the wrong intervals: the slow-device stall rule can never fire, and during a pause it climbs tiers
- Lenses: robust (findings 6 and 7 merged; same fix). Files: src/render/renderer.js, src/render/quality.js, with small hooks in src/app/loop.js and session.js.
- Repro: `node /tmp/vlr2/js/gov.mjs` (400 ms frames, unclamped vs clamped to 250 ms). Browser: `/tmp/vlr2/s13_pausegov.py` (a 150 s pause, then read `renderer.info`).
- Actual: loop.js clamps realDt to 250 ms, but the stall rule needs more than 250 ms (DISCARD_MS). The path from step 0 to 8 therefore takes 480 frames (192 s) instead of 20 frames (8 s).
  While paused (one draw per 4 rAF), info.fps reads 60 with only about 1.6 frames drawn per second. A 60 Hz device climbs a tier about every 26 s and reaches the top in about 3.5 minutes.
- Fix: the renderer measures its own unclamped interval with `performance.now()` between `frame()` calls, for the governor and `info.fps`.
  Frames drawn while paused do not feed the governor: an optional `frame({ idle: true })` flag from the session's pause path, or `governor.reset()` on resume.

### R1-RENDER-07 · minor · Rails and lane dividers zigzag in wide curves (T11)
- Lenses: visual. Files: src/render/geom/trackGeom.js (`buildRoad`, line 259), src/render/shaders/road.js.
- Repro: `python3 tools/shot.py --url 'http://127.0.0.1:8777/index.html?shot=1&nosw=1&track=T11&t=4.95&cam=chase&q=high' --dpr 2 --wait-ready`.
- Fix: subdivide the road ribbon laterally, one vertex column per lane line (about 8 columns). Keep the geometry a pure typed-array builder and check the triangle count on the low tier.

### R1-RENDER-08 · minor · Brake pool and underglow make a large red/magenta smear behind the camera car in corners
- Lenses: visual. Files: src/render/shaders/road.js, src/render/renderer.js.
- Repro: `index.html?shot=1&nosw=1&track=T5&t=21.2&cam=chase&q=low|med|high` (also T8 t=3.4, T11 t=4.95).
- Fix: halve the brake-pool gain and radius, keep the tail-light reflection tight, and shrink the underglow radius by about 30 %. Braking must still read.

### R1-RENDER-09 · minor · The garage showroom inherits the race governor's tier (the hero car is upscaled and jagged on low)
- Lenses: visual. Files: src/render/showroom.js, src/render/renderer.js.
- Repro: `__vl.goto('garage')` when the governor sits on low (this machine: scale 0.7, msaa 0). Compare with `__vl.renderer.setQuality('high')`.
- Fix: `showroomFrame` renders at scale 1 with MSAA whatever the race tier is, without changing the governor's race tier.

### R1-RENDER-10 · polish · Render-core's GO and boost screen flash ignores "Reduce flashing"
- Lenses: audit. Files: src/render/renderer.js (lines 505-508 and 589-590), src/render/fx.js (lines 456-465).
- Fix: add a flash scale to the renderer, or let fx own the whole flash, so `flash: 0.3` also scales the 0.06 / 0.08 core flashes. R1-APP-07 wires it.

### R1-RENDER-11 · polish · A car right behind the player sits in front of the chase camera and covers the lower third
- Lenses: robust. Files: src/render/cameras.js, src/render/renderer.js.
- Repro: a quick race on T6 with a car drafting the player (/tmp/vlr2/shots/rot-portrait2.png).
- Fix: fade or dither cars, with their glow and trails, when they are within a few metres of the camera or between the camera and the target car. Reuse the ghost translucency path.

### R1-RENDER-12 · polish · Canyon charge-strip chevrons out-shout the rails
- Lenses: visual. Files: src/render/shaders/road.js.
- Repro: T7 and T8 trackside and deslot frames (/tmp/vlr/T7_p_7trackside.png).
- Fix: lower the charge gain from 1.25 to about 0.6 and narrow the chevrons. The strip carries gameplay, so it must stay easy to find.

### R1-RENDER-13 · polish · Finals Night reads as the rooftop venue again from the race cameras
- Lenses: visual. Files: src/render/venues/finale.js.
- Repro: `index.html?shot=1&nosw=1&track=T11&t=20&cam=far&q=high` at 844x390, compared with `track=T6&t=12`.
- Fix, cheap parts only: a grandstand along the main straight on the camera side, and warm or gold barrier neon. A searchlight sweep in the chase sky only if it is cheap. Hold the low-tier budget.

### R1-RENDER-14 · polish · Cheap look fixes: grey T10 helix underside, dotted boost-ember trail, black showroom backdrop
- Lenses: visual (the cheap part of finding 12; the mesas and cracks were dropped). Files: src/render/geom/trackGeom.js (deck underside material), src/render/fx/emitters.js, src/render/showroom.js.
- Repro: T10 edge chase shot; boost chase shots on T1/T7 at t=19.5 and T11 at t=11.9; the garage at high.
- Fix: a dark body material with a neon edge for deck undersides and pillars; jitter the embers and stretch them along their velocity; a gradient studio backdrop with a hint of environment reflection on the paint.

## ui (26)

### R1-UI-01 · major · System Back leaves the game from any screen (no history integration)
- Lenses: ux. Files: src/ui/ui.js.
- Repro: `python3 tools/shot.py --url 'http://127.0.0.1:8777/index.html?debug=1&nosw=1' --wait-ready`, restore a save, tap Garage, then eval `history.back()`. The page goes to about:blank.
  history.length stays 2 and nothing listens to popstate. In an installed Android PWA, Back closes the app mid-race too, and a ranked race then counts as a forfeit.
- Fix: push a state on each `ui.go` and `openSheet`, and map popstate to `ui.back()`. Back closes the top sheet first.
  In a live race it opens the pause sheet (the versus or ranked variant), never a forfeit. At the hub or title it re-pushes a state instead of leaving.

### R1-UI-02 · major · Reward stingers (medal, achievement, mission, rival, streak, car won) never play after a race
- Lenses: audio. Files: src/ui/screens/results.js (lines 404-441), src/ui/screens/toast.js, src/ui/components/labels.js.
- Repro: on `index.html?debug=1&nosw=1`, wrap `__vl.audio.stinger/ui`, tap, run `__vl.grant({unlockAll:true})` and `__vl.start({kind:'timeAttack',slotKey:'T1',classId:'C'})`, then `setBot(true)`.
  `fastForward` to the results screen and read the log (/tmp/r1a/app/e1.js, e5.js, e7b.js). Only `finish`, `results.row` and `coin` play.
- Expected: 02 §15.1: one stinger for each reward the race earned.
- Fix: as each reward card appears, play its stinger with its options: medal {tier}, achievementTier {tier}, missionComplete, rivalBeaten, streakDay {day}, carWon, starEarned {n}.
  Play the highest first, spaced, at most about 3. Needs R1-UI-03. Ship with R1-AUDIO-04.

### R1-UI-03 · minor · Sound options are dropped: rank.tick has one constant pitch, the medal toast always plays bronze, and tiers, days and star counts are lost
- Lenses: audio. Files: src/ui/ui.js (lines 97-103), src/ui/screens/toast.js (line 47), ranked.js (line 339), results.js (line 404), components/labels.js (lines 110 and 127).
- Fix: `ui.sound(name, opts)` and `ui.stinger(name, opts)` forward their options. Pass {dir, step} from the rating roll, {tier} for medal, dailyTier and achievement toasts, {day} for streak, {n} for stars and {index} for result rows.

### R1-UI-04 · minor · HUD gap chips clip opponent names mid-letter, with no ellipsis
- Lenses: ux, visual. Files: src/ui/hud/widgets.js, styles/hud.css (lines 163-171).
- Repro: `index.html?shot=1&nosw=1&track=T9&t=-1.2&cam=chase&q=high&hud=1` shows "DARI(" and "SUNN". Any race with Benny, Hollis, Wren or Roxy next to the player shows "BENN", "HOLLI", "WREI", "ROXY".
- Fix: keep the 96 u column (DECISIONS 2026-12-11 hud) and show a short tag from JS: 3–4 letters, or roster tags. Add `text-overflow: ellipsis` as a safety net. Check both orientations and the final-lap 1.08 scale.

### R1-UI-05 · minor · The settings screen has no row for flick sensitivity (01 §8) or the brake cue
- Lenses: audit. Files: src/ui/screens/settings.js, src/ui/ui.js (DEFAULT_SETTINGS).
- Fix: a segmented "Flick sensitivity" row (0.75 / 1 / 1.5, default 1) and a "Brake cue" toggle (default on), with both keys added to DEFAULT_SETTINGS.
  Check that they apply live: the session already reads `sensitivity`, and `brakeCue` must reach `hud.show`.

### R1-UI-06 · minor · The versus divider's pause always opens the sheet facing player 1
- Lenses: audit. Files: src/ui/hud/hud.js (lines 150-170), with a two-line forward in src/app/session.js (line 212) and src/app/main.js (lines 85 and 200).
- Repro: `node /tmp/r1audit/vspause.mjs`. versusPause is called with [0], and no code path can give 1.
- Fix: work out the player from the pointerdown position against the `layoutFor` seam and call `cfg.onPause(player)`. `session.requestPause(player)` then calls `ui.modes.versusPause(player)`.

### R1-UI-07 · minor · A race committed after midnight pays roll-day rewards that the results screen does not show
- Lenses: progression. Files: src/ui/screens/results.js.
- Repro: `node /tmp/vlp/midnight.mjs`. The results total shows 1,100 while the wallet rises by 2,500: 1,400 season coins sit in `commit.rolled.breakdown`.
- Fix: add the `commit.rolled.breakdown` lines and the `commit.rolled.notifications` cards to the rewards and the total, labelled as the new day's rewards. Then clear those toasts.

### R1-UI-08 · minor · Ranked standings show the player's rating and tier during placement, and the tier letters are ambiguous
- Lenses: ux. Files: src/ui/screens/ranked.js.
- Repro: finish ranked race 1 and open Standings. It lists "19 · S · Player · 1,045". S stands for Spark, Surge and Storm, and C for Current.
- Fix: until placement ends, the player's row shows '?' with no rating or badge (`rankedView` tier null, 03 §8.8). Use two-letter tier marks (Sp/Cu/Su/Ar/St/Vo) or icons.

### R1-UI-09 · minor · The ranked header is truncated to "PLACEMENT 1..." in portrait
- Lenses: ux. Files: src/ui/screens/ranked.js (line 161).
- Fix: use vl-d-m or `c.sizeFor` for the placement label, or show "1 / 5" because the caption already says "Placement races". Check 390 and 844 widths.

### R1-UI-10 · minor · Event cards for the newer modes never explain how the mode works
- Lenses: ux. Files: src/ui/screens/eventCard.js, src/ui/screens/timeAttack.js, src/ui/components/labels.js.
- Repro: open L1E5 (Edge), L1E6 (Elimination), L1E7 (Rush) and L1B (Duel). Each card shows chips and targets, with no rule.
- Fix: a one-line rule per mode, from a labels table, under the chips. Word each rule from 01 §13: scoring and chain for Edge, last car out each lap for Elimination, passes in N s for Rush, and so on.

### R1-UI-11 · minor · Locked leagues 3–6 say "Beat Pip Tamsin to open", which contradicts Time Attack's "beat Roxy Halide"
- Lenses: ux. Files: src/ui/components/labels.js (`lockReason`).
- Fix: word the lock by league: "Opens after League 2: beat Roxy Halide", the same wording as the TA list. If earlier rivals are also unbeaten, say "Beat Pip Tamsin, then Roxy Halide". Use the league data; no meta change is needed.

### R1-UI-12 · minor · Paint booth: picking a lower swatch previews it, but the name and Buy card is scrolled out of view
- Lenses: ux. Files: src/ui/screens/garage/paint.js (line 69).
- Fix: call `g.reveal('.vm-pick')` after `g.set`, or make the pick card sticky.

### R1-UI-13 · minor · Garage first visit: the "MOTOR FIRST" / "THEN TIRES" captions cover the stats they teach, and the first upgrade row loses its labels
- Lenses: ux, visual. Files: src/ui/screens/garage.js, styles/components.css (`.vl-coach__text`).
- Repro: the first garage visit after L1E1 at 390x844 and 844x390, or `__vl.grant({unlockAll:true}); __vl.goto('garage')`.
- Fix: put the caption beside or below the Buy button (`is-below`), never over stat values, and reveal the whole selected tile, labels included, not only the button.

### R1-UI-14 · minor · The home hub shows the showroom car in the gaps between its cards
- Lenses: visual. Files: src/ui/screens/home.js (`showroomRect`), src/app/session.js.
- Repro: `__vl.goto('home')` at 390x844 and 844x390 (/tmp/vlr/m_home.png, m_home_l.png).
- Fix: either give the car a real clear slot in the hub layout and pass it through `ui.modes.showroomRect()`, or use the race backdrop on home. The half-covered car is the bug.

### R1-UI-15 · minor · A challenge link opened by a new player is easy to miss and opens late
- Lenses: ux. Files: src/ui/screens/ghosts.js (lines 172-195), src/ui/screens/results.js.
- Repro: open `index.html?debug=1&nosw=1#g=<payload>` on a fresh save and play the shakedown. The only sign is a 2.6 s toast, and the card waits for the first hub visit.
- Fix: when `pendingLink` is set, the shakedown results make "Race <name>'s challenge" the primary CTA, with the career button second.

### R1-UI-16 · minor · Nothing ever asks for a driver name, so shared challenges read "PLAYER CHALLENGES YOU"
- Lenses: ux. Files: src/ui/screens/ghosts.js, src/ui/share.js, src/ui/screens/profile.js.
- Fix: ask for a name the first time the player shares a lap or creates a challenge. Prefill it, allow skipping, use the profile rename path and respect the codec's name length.

### R1-UI-17 · minor · The Vibration setting says "On deslots, bumps and boosts", but it only buzzes on flicks
- Lenses: ux. Files: src/ui/input.js (lines 530-537), src/ui/hud/hud.js, src/ui/screens/settings.js (line 41).
- Fix: add short vibrations on the player's own deslot, bump and boostFire from the events `hud.update` receives. Honour the haptics setting and check support. If that is not done, change the subtitle to "A short buzz on each flick, where supported".

### R1-UI-18 · minor · The Ghosts "Your laps" row hides the lap time
- Lenses: ux. Files: src/ui/screens/ghosts.js.
- Fix: put the time in its own non-shrinking column, as the received-challenge rows do, and let the track name take the ellipsis.

### R1-UI-19 · polish · A burst of taps on results "First race" falls through to the event card's START and starts the race
- Lenses: robust. Files: src/ui/ui.js (router), src/ui/screens/results.js.
- Repro: `/tmp/vlr2/s5_rapid.py` (5 quick taps). Realistic double taps (150–400 ms) already do not fall through.
- Fix: ignore activations on a newly mounted screen or sheet for about 250 ms.

### R1-UI-20 · polish · A player who never drives gets a "CLEAN RACE" highlight and a garbled gap line
- Lenses: ux. Files: src/ui/screens/results.js.
- Repro: start L1E2, touch nothing and fastForward to the results. The header reads "+2:52.82 s to the winner".
- Fix: write gaps of a minute or more as m:ss.cc without the "s". When lapsDone == 0, show "Did not finish the distance" and leave "Clean race" out of the highlights.
  **Keep the pay and its +15 % line**: 02 §6.2.2 pays finished runs and §6.2.x's clean-run bonus is `deslots == 0`, and the ledger must stay exact.

### R1-UI-21 · polish · The shakedown HUD shows "1ST /1"
- Lenses: ux. Files: src/ui/hud/view.js.
- Fix: hide the position block when the field is 1 car and show the lap clock, as Time Attack does.

### R1-UI-22 · polish · Time Attack card: the "MEDAL LAPS" caption sits under the Direction buttons, and the footer covers the last note
- Lenses: ux. Files: src/ui/screens/timeAttack.js, styles/modes.css.
- Fix: give the segmented control a margin-bottom, and give `.vl-ecard__body` bottom padding equal to the footer height.

### R1-UI-23 · polish · The Settings "Now: LOW · 4 fps" line does not update after a quality change
- Lenses: ux. Files: src/ui/screens/settings.js.
- Fix: re-render the line on settings change and once a second while the screen is open.

### R1-UI-24 · polish · Settings opened from the title: "Profile and save data", then Back, skips Settings
- Lenses: ux. Files: src/ui/screens/title.js, src/ui/screens/settings.js.
- Fix: open Settings as a screen from the title, as the hub does, or reopen the sheet on Back. Do it with R1-UI-01.

### R1-UI-25 · polish · Toast sub-lines are cut with an ellipsis
- Lenses: ux. Files: src/ui/screens/toast.js, styles/components.css.
- Fix: let the sub-line wrap to two lines (line-clamp 2).

### R1-UI-26 · polish · The built `rival.intro` stinger is never played
- Lenses: audio. Files: src/ui/screens/eventCard.js.
- Fix: when a DUEL event card (with the rival quote) opens, play `rival.intro` once. The gridPlate and photoFinish stingers stay unhooked because those features are stretch.

## app (10)

### R1-APP-01 · major · Stale-while-revalidate writes into the version-named cache: one failed refresh hangs the game on the splash offline, and every launch re-downloads every file
- Lenses: robust (findings 1 and 3 merged; same policy). Files: sw.js (line 34 install, lines 71-76 fetch).
- Repro: `/tmp/vlr2/s10_mixed.py` on a private copy of the shipped files:
  1. Load the game so v1 installs.
  2. Deploy v2, where loop.js gains an export that main.js imports, and run build-sw-list.
  3. Reload while the server fails loop.js only.
  4. Go offline and reload.

  The page fails with "does not provide an export named 'VL_V2'" and the splash spins forever. Cost: `/tmp/vlr2/s1_firstload.py` (399 requests on the first visit), `/tmp/vlr2/s9e_swupdate.py` (195 background requests on every launch).
- Expected: each version-named cache holds one consistent version. The game boots offline from the version it has. The first visit downloads the set about once, and later launches need little network.
- Fix: serve cache-first from the versioned cache and never write network responses into it. A new version arrives only through a new SW install that caches a complete set. Install with `cache: 'no-cache'`.
  Optionally fall back to the network for a listed file missing from the cache, without storing it in the old cache. Replace the 2026-12-12 SW policy line in DECISIONS and keep `tools/smoke.mjs --offline` green. **Land this with R1-APP-04.**

### R1-APP-02 · major · The `?today=` URL switch works in the shipped app and is written into the real save
- Lenses: audit. Files: src/app/debug.js (line 30), src/app/main.js (lines 49 and 62), src/app/persist.js.
- Repro: `python3 tools/shot.py --url "http://127.0.0.1:8777/index.html?nosw=1&today=2099-01-01" --wait 12 --eval "JSON.parse(localStorage['voltline.save.a']).clock.day"`, and `node /tmp/r1audit/today.mjs`.
- Actual: clock.day 2099-01-01 is stored. On every later real day the clock reads as moved back: missions show 0, the Daily says "Cannot start" and the streak cannot tick until 2099.
  Only Reset progress undoes it. A shared link that carries the parameter is enough to cause it.
- Fix: honour `today` only together with `debug` or `shot`. When it is overridden, run persist on `meta.memoryStorage()` so the test date never reaches localStorage.
  Update tests/app/shell.test.mjs (line 174 already uses debug=1) and the DECISIONS debug line.

### R1-APP-03 · major · "Reduce motion" does nothing in a race (camera shake is never turned off)
- Lenses: ux. Files: src/app/raceView.js (`makeViews`), src/app/session.js (`applySettings`). Read side: src/render/cameras.js line 214.
- Repro: turn Settings > Reduce motion on, start a career race, eval `__vl.session.run.views.map(v=>v.shake)`. The values are undefined, which cameras.js treats as 1.
- Fix: set `views[i].shake = reduceMotion ? 0 : 1`, live as well. Also pass fx a reduced setting for top-speed lines and FOV kick (check fx's option names).

### R1-APP-04 · minor · The SW update flow is unreliable: nothing calls `reg.update()`, and the boot-time skip-waiting often never activates the waiting worker
- Lenses: robust. Files: src/app/main.js (line 285), sw.js.
- Repro: `/tmp/vlr2/s9b`, `s9c`, `s9d`, `s9e` and `s9f.py`.
- Fix: call `reg.update()` at boot and when the page becomes visible (throttled). Post skip-waiting at an idle moment on the title and wait for activation or controllerchange before the one guarded reload.
  Otherwise accept that activation happens when all clients close. Confirm that the "Update downloaded" toast appears.

### R1-APP-05 · minor · Any module load or link failure leaves the splash spinning with no message
- Lenses: robust. Files: index.html, src/app/main.js, tools/build-sw-list.mjs (list the new file).
- Fix: a tiny classic script file (index.html has no inline scripts) listed in sw-files.js. It shows #fatal ("could not start: reload, or update your browser") on a module error event, or when main.js has not cleared a boot flag within about 15 s.

### R1-APP-06 · minor · The race keeps running while the WebGL context is lost (the player drives blind)
- Lenses: robust. Files: src/app/main.js, src/render/renderer.js (callback only if needed).
- Repro: `/tmp/vlr2/s3_ctxloss.py`. Sim time runs from 11.5 to 14.5 s during 3 s of black screen.
- Fix: on `webglcontextlost`, call `ui.pause()` when a race is live, the same path as a hidden tab. Do not auto-resume on restore.

### R1-APP-07 · minor · "Reduce flashing" changed from the pause sheet does not reach the effects for the rest of the race
- Lenses: audit. Files: src/app/session.js (lines 181 and 675-684).
- Repro: `node /tmp/r1audit/flash.mjs`.
- Fix: in `applySettings`, when reduceFlash changes, live or not, call `renderer.fx.setOptions({ flash: s.reduceFlash ? 0.3 : 1 })` and set the new renderer flash scale from R1-RENDER-10.

### R1-APP-08 · minor · The first visit is an 18-deep module import waterfall with no modulepreload
- Lenses: robust. Files: tools/build-sw-list.mjs, index.html.
- Repro: `node /tmp/vlr2/js/depth.mjs` reports 163 static modules and a longest chain of 18.
- Fix: build-sw-list.mjs also writes `<link rel="modulepreload">` tags for the static graph into index.html between marker comments, and `--check` verifies them. This keeps the no-build rule.

### R1-APP-09 · polish · The Daily results caption is the raw key "2026-12-13 · TA"
- Lenses: ux. Files: src/app/plansModes.js (line 234).
- Fix: build it from the UI's day label and MODE_NAMES ("Daily · Sun 13 Dec · Time Attack"), or pass kind:'daily' and let results.js format it.

### R1-APP-10 · polish · Menus redraw the full race scene at display rate behind mostly covered screens
- Lenses: robust. Files: src/app/session.js (line 458), src/app/main.js.
- Fix: draw the menu backdrop (title attract, hub, profile) at 30 fps or less, like pause's quarter rate. Keep full rate in races and while the showroom is dragged.

## audio (5)

### R1-AUDIO-01 · major · At default volumes the music is louder than all game sounds combined, and at 100 % it drives the limiter
- Lenses: audio (findings 2 and 7 merged; same gain). Files: src/audio/songs.js (STATE_MIX), src/audio/music.js (TRIM), src/audio/index.js (sfx bus trim).
- Repro: `/tmp/r1a/run.sh /tmp/r1a/partB.js` (Glacier Helix, 3 laps, 6 AI cars, volumes 0.9/0.7/0.9). Limiter: `/tmp/r1a/run.sh /tmp/r1a/partF.js`.
- Actual: the music is +3.0 dB over all effects before the final lap and +6.6 dB on it. Entering the edge, the edge cue sits 5–19 dB under the music in its own bands.
  The balance was tuned at sfx 1.0, but the app ships 0.9. At music 1.0 the final-lap music peaks at 1.235, with 145 samples at or above 1.0.
- Fix: take 4–6 dB off the music in racing and final. Compensate for the shipped sfx 0.9 inside audio (about +1.8 dB) instead of changing ui.js. Optionally duck the music by the edge-loop level.
  Acceptance: at defaults, music RMS is at or below sfx RMS in racing. At volumes 1/1/1 the pre-limiter final-lap peaks stay at about 0.75 or less. At defaults, still 0 samples over the knee. tests/audio and tools/audio-check.html pass.

### R1-AUDIO-02 · major · Contact, lane-denied, lane-seated and boost-empty cues carry 80–95 % of their energy below 300 Hz and mostly vanish on a phone speaker
- Lenses: audio. Files: src/audio/sfx.js, src/audio/uisfx.js.
- Repro: `/tmp/r1a/run.sh /tmp/r1a/partD.js`. Through a 350 Hz high-pass: laneSeat −13.1 dB, bump −11.1 dB, boostEmpty −10.7 dB, denied −7.7 dB. A 6 m/s bump lands 14 dB under the music.
- Fix: give each cue a 0.6–3 kHz body and keep the low thump for headphones. bump: raise the 950 Hz noise band and add a 1.5–2.5 kHz click. denied and error: a square around 330/440 Hz with a 2.5 kHz low-pass.
  laneSeat and boostEmpty: add a 1.5–3 kHz tick. Review crash, push, strip, boostFire and rank.demote the same way.
  Acceptance: each cue loses about 6 dB or less through the phone model, and a 6 m/s bump sits about 6 dB or less under phone-filtered music once AUDIO-01 is in. Keep the voice caps.

### R1-AUDIO-03 · minor · Each overtake plays the position tone twice, and side-by-side battles chatter
- Lenses: audio. Files: src/audio/index.js (lines 423-436).
- Repro: `/tmp/r1a/run.sh /tmp/r1a/partB.js` and `partC.js`.
- Fix: play the tone on the listener's `overtake` only. On `position`, play it only if no overtake follows within about 2 s. No position tones in Rush, where rushPass already plays.

### R1-AUDIO-04 · minor · Solo runs (Time Attack, Edge Run, Overtake Rush, shakedown) always get the P1 win fanfare
- Lenses: audio. Files: src/audio/index.js, src/audio/uisfx.js.
- Repro: `/tmp/r1a/run.sh /tmp/r1a/partE.js`.
- Fix: when the race has one real car, skip the fanfare and play a neutral finish cue. The results screen voices the medal (R1-UI-02).

### R1-AUDIO-05 · minor · Versus music follows player 1 only, and player 2's finish stinger is dropped
- Lenses: audio. Files: src/audio/index.js (`autoMusic`), src/audio/uisfx.js (line 272).
- Repro: `/tmp/r1a/run.sh /tmp/r1a/partG.js`.
- Fix: switch to the results music only when every listener has finished or been eliminated, and use a per-listener finish cooldown.

---

## Dropped or merged
- **Merged** visual 9 (gap chips) into R1-UI-04; visual 8 (garage hint) into R1-UI-13; audio 7 (limiter at 100 %) into R1-AUDIO-01; robust 3 (network cost) into R1-APP-01; robust 7 (governor while paused) into R1-RENDER-06.
- **Dropped** racing 5, "rival duels are processional". The stand-in follower is an AI that does not play 03 §2's counters (outside line against Jun, feints against Sable, pressure on Roxy), so equal-pace processions are expected.
  Duel balance moves anyway in R1-META-01. The one concrete check, Roxy's 0.6–1.4 self-inflicted deslots, is folded into R1-CORE-04.
- **Dropped** racing 6, "AI fires boost at moments that barely pay". The AI follows 03 §1.11's trigger rule (corner exit, window test, style thresholds), and Roxy's odd-moment flames are her designed tell.
  Changing it is a design change, and it would move every REF lap, medal table and balance threshold (the REF is the AI at 1.00) during the R1-META-01 re-tune.
- **Dropped** racing 7, "AI cars hop lanes in almost every zone on 4-lane tracks". The code matches 03 §1.10.1: 0.03 s per lane switch cost, a 0.04 s arm threshold and per-zone laneEps "indecision" noise.
  The hopping is designed. It was seen in logs, not at real-time speed. Revisit only if a human playtest finds the field twitchy.
- **Dropped** progression 7, the Easy "save 2 near-deslots" mission. Unconfirmed: the stand-in never rides into danger on purpose, and the reviewer asks for a human playtest first. Recheck it in the playtest.
- **Partly dropped** visual 12: canyon mesa texturing and the sand-crack restyle are vague art wishes, not cheap. The cheap parts are in R1-RENDER-14.
- **Partly dropped** audio 9: the `race.gridPlate` and `race.photoFinish` callers are for stretch features (SPEC §2). Only `rival.intro` is kept, as R1-UI-26.
- **Rejected fix options** (the items stay):
  - The adaptive duel AI level for META-01 breaks 02 §2.2 rule 15.
  - Softening the Edge chain reset for META-04 breaks a core rule from 01.
  - `ghost: true` for every finished car in CORE-03 would make the whole parade translucent.
  - Lane changes from standstill outside zones for CORE-02 break 01's zone rule.
  - Widening the gap chip to 112 u for UI-04 breaks the HUD's 96 u column.
  - Changing the never-drove pay in UI-20 goes against the 02 §6.2.2 clean-run rule.

## Must not break (praise from the reviews)
- Physics sanity over ~250 races: 0 teleports, 0 NaN or negative speeds, 0 same-lane interpenetration of racing cars, nothing above vTop·1.15.
  Deslots happen only in corners, from grip. Flat out on Lamp Loop deslots at 231 m (01 §14.1). A deslot costs about 2.4 s, and the re-slot shows as a translucent hologram.
- Riding the limit pays and has a real, track-dependent cliff (lap improves from ρ* 0.96 to 1.06). The Edge Run score rises steeply with ρ*, and a deslot resets the chain.
- Lane changes start and end only inside zones, never on a curve. Denials give the right reason. Lanes can be armed in the countdown, boost is ignored before GO, and at most 2 requests are armed.
- The AI is clean and fair: no cut-ins, clean passes from any grid slot, human-like launches, no unfinished races. Any contact added in CORE-04 stays within 03's bounds.
- The mode rules of 01 §13 (ELIM, the TA out-lap and the 25 cu meter, Duel grid, Rush traffic placement, the Versus grid, swap and laps) and the result invariants (positions form a permutation, lap sums equal the total, Σ overtakes = Σ timesPassed).
- Determinism: the src/core lint, `ref-laps --check` at 0.00 %, the pace contract within 2 %, and `?shot=1` giving the same picture for the same URL.
- Ghost links: racing your own ghost gives identical laps with the ghost within 0.01 m. Validation is strict, stored payloads are re-validated, and the payout rules are right apart from META-03.
- The commit ledger is exact: wallet delta = breakdown.total = the sum of the lines, and nothing pays twice. Lock rules, the unlock schedule and refusal messages agree across meta, the session and commit.
- Ranked: correct Elo, the tier hidden during placement, the demotion buffer, the season reset, the no-contest rule, and card delta = applied delta. Daily, streak and seasons survive missed days, midnight, clock changes and stale dates.
- Career length for the typical profile matches 02 §6.4: 7.8 h to champion and 13.1 h to 162 stars. Re-tunes must not stretch it much.
- Save system: every corruption case recovers with the right toast, a newer schema goes read-only, export and import round-trip exactly with the backup kept, and full or blocked storage degrades gracefully.
- The first session is one clear path with no dead end, and every screen has Back or Home. Pause, restart, quit and settings all return correctly. Retry is hidden in ranked, and ranked's pause variant warns about the forfeit.
- Event cards (stars with coin values, the Rec. PR gauge, medal laps, rival quote, car picker), the results screen (breakdown chips, count-up, mode heads, share), and the hub hero and goals.
  Garage flows: showroom presets, before → after upgrade rows, purchase confirm, paint preview, honest tuning.
- Landscape re-flows on every screen. Tap targets are at least 44 px and nothing overflows. Settings apply live: quality, fps box, buttons, left-handed, high contrast, reduce flash in the HUD, reduce motion in menus.
- The look: the mid-corner chase shot with sparks and readable rails, distinct venues, the deslot sequence, unoccluded landscape trackside cuts, balanced bloom, no banding, the HUD's glass panels, the start gantry, and the overhead camera without boost.
- Robustness: context loss and restore come back pixel-equal. No leaks over 10 races, about 1.4 KB allocated per frame, and listeners and timers are torn down.
  A hidden tab pauses sim and audio cleanly, rotation and resize work mid-race, and tap storms on pause, restart and quit end in a consistent state.
- PWA: offline second load, installable with no manifest errors, maskable icon inside the safe zone, sw-files.js current. Optional modules (venues, fx) attach safely.
- Seams: cars are mapped by id everywhere, nothing mutates the shared event array, and the double-buffered snapshot is used as DECISIONS says. Every plan builds a valid RaceConfig.
  No `innerHTML` anywhere. Writes are held while a race is live, and the ranked pending key is written at Start and at GO.
- Audio: every 01 §15.4 event sounds, and the lap cue is suppressed on the final lap and the finish. At defaults nothing clips (0 samples over the knee, 0 NaN), and voice caps and node counts stay flat over 330 s.
  The music follows grid → racing → final → results → menu, with the pause overlay. Audio unlocks on the first tap, a hidden tab suspends it, and volumes apply live with the square-law taper.
