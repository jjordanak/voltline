# Review r2 — UX lens: first session and every UI flow (2026-12-13)

Played the real game (`index.html?debug=1&nosw=1`) in headless Chromium at 390×844 and 844×390, one browser at a time under
the shot.py lock (scenario driver /tmp/r2ux/drive.py, scenarios /tmp/r2ux/s*.py, every save state carried between runs as a
localStorage dump). Fresh save first, then the saves the real first session produced (after shakedown, L1E1, L1E2 + L1E3), then
`__vl.grant({ unlockAll: true, coins: 20000 })` for late states. Real touch (CDP touchStart / touchMove), real taps and keys
for RACE, START, the HUD pause button, Escape, the versus READY pads and the divider hold; races were finished by
`setBot(true)` + `fastForward` (the sim runs at about 0.1 s per real second here). About 150 screenshots looked at
(/tmp/r2ux/shots, `p-P*` portrait, `p-L*` landscape). A DOM audit ran on every screen (targets under 44 px, page overflow,
text cut with an ellipsis). No console errors or page errors in any run. Nothing under src/, styles/, tests/ was edited.

## What was exercised
Title (fresh, returning, after reset with Skip shakedown); shakedown (real hold, coach prompts 1/3 and 3/3, finish) and its
results, also with a `#g=` challenge pending; L1E1 card → race → results → Next → L1E2 → Next → L1E3 (TA) through the real
flow, unlocking missions, TA, Daily, ghosts, streak; a career race lost by not driving; hub at four save states; career map,
league tabs, locked event card, locked league; garage first visit (coach, buy Motor), Tune (locked and unlocked sliders),
Paint (pick a locked swatch), Mastery, Dealer, buy Thimble (confirm, auto-equip, hub follows); missions + swap; Daily start →
race → results → share → Daily screen "Try 2"; Time Attack list → card (ghost A / B) → race → results → Continue; Ghosts paste
(bad text, a real code) and share with the driver-name sheet; ranked placement start → ranked pause → race → results →
standings / season; versus setup → READY (two-finger hold) → split race (portrait and landscape) → divider hold-to-pause →
result; awards filters; profile rename, title picker, export, import (bad text, preview, confirm), reset (two confirms →
title); settings from title and hub (every toggle checked against the DOM / renderer / audio state; quality High / Low;
music slider reaches `audio.info().volumes`); in-race settings (buttons off, left-handed, brake cue); pause → Restart, Quit →
Keep racing → Quit; system Back (history.back) from profile, settings, title, mid-race, results; Edge Run, Elimination,
Overtake Rush and Duel cards, races and results; HUD over the canyon, ice cave, finale and arcade venues.

## Findings (most severe first; no blocker or major found)
1. MINOR · ui — The HUD's right column freezes on the frame the car finishes, so the finish shows a stale LAP and BEST,
   and BEST appears twice with different numbers. `view.js` updates the lap clock / BEST only inside
   `if (!me.finished …)`; the final lap completes on the finish tick, so it never reaches the right column. Repro: Solder
   Sprint, stop at the player's finish: `me.bestLap` = 23.213 (the last lap), the right column says LAP 23.14, BEST 23.50
   (p-P271-finish-frame.png). Shakedown finish: hero BEST 18.21, right column LAP 18.16, BEST 24.09 (p-P06/07). During a race
   the live delta is labelled BEST too: "BEST 26.87" above "BEST −2.97" (p-P270-lap2.png, landscape p-L208). Fix: on the
   finish tick write `lastLap` / `bestLap` once before the gate; label the delta "Δ" or "VS BEST". src/ui/hud/view.js:405-470.
2. MINOR · app — In a ghost challenge the HUD hero says "BEST 22.67" before the player has set any timed lap: it is the
   friend's lap (the ghost plan passes `pb: lapS`), shown rounded to 22.67 next to the chip "BEAT 22.665" (p-P96-link-mid.png,
   lap 1 of 3, LAST --.--). It reads as the player's own record. Fix: do not pass the ghost's lap as `pb` (the Beat chip
   already carries it). src/app/plansModes.js:398 (hero logic src/ui/hud/view.js:382).
3. MINOR · ui — Edge Run, portrait: the CHAIN panel overflows its 96-u box and sits on top of the instrument plate: "×3.0"
   covers the plate's left edge and lane pips, the heat bar runs over the stability bar and its shield icon (2× crop
   /tmp/r2ux/shots/crop-edge-chain.png from p-P261-race-L1E5.png). Stability is the deslot warning, so it should not be
   covered. Landscape is fine (p-L261). Fix: widen the panel or drop the chain size in portrait. styles/hud.css:318-346.
4. MINOR · ui — The R1-UI-15 call to action on the shakedown results is cut in portrait: "RACE YOUR FRIEND'S CHALLEN…"
   (p-P92-link-shake-res.png). This is the first screen a friend-invited player sees after the first drive. Landscape fits
   (p-L203). Fix: shorter label ("Race the challenge" / "Race Ana's lap") or allow a smaller size. src/ui/screens/results.js:481.
5. MINOR · ui — Ranked placement still leaks the hidden rating: the ranked screen says "?" and "Your tier appears after race
   5", but the hub tile reads "Spark · 1,000" before race 1 and "Spark · 1,080" after it (p-P101-hub-late-bottom.png,
   `__vl` read of the tile text), and Season → "Peak rating 1,080" (p-P116-ranked-season.png). Fix: tile sub "Placement 2 / 5",
   hide peak rating until placed. src/ui/screens/home.js:66, src/ui/screens/ranked.js:263.
6. MINOR · ui — Elimination results: a player knocked out on lap 4 gets the header "+0.52 s to the winner" (it is
   `marginToNext` = the gap to the leader when knocked out, not a finish gap), and the runner-up's row reads "+—"
   (p-P262-res-L1E6.png). Fix: header "Out on lap 4" for an eliminated player; the runner-up row "Out L5" (or 2nd) when it has
   no finite time. src/ui/screens/results.js:164, 181-185 (row data src/app/plans.js:158).
7. MINOR · ui — Versus divider "Pause (hold)" target is 64×34 px in portrait and 34×56 px in landscape (audit, p-P133,
   p-L245); every other control is ≥ 44 px. It is a hold target, but a 34 px strip on a phone held flat is hard to find.
   styles/hud.css:537.
8. POLISH · ui — Text cut with an ellipsis: ranked next race "SKYLINE SWEEP · REVE…" (p-P102-ranked.png); Ghosts "Your laps"
   "Sawhorse …" (p-P53-ghosts.png); landscape hub lock reasons "Finish Lamp Light…" on Daily / Time Attack / Ghosts after L1E1
   — the only place that says what opens them (p-L22-hub.png). Files: ranked.js, ghosts.js:421, components.css:327.
9. POLISH · ui — The shakedown finish stamp says "1ST · FINISH" for a one-car drive (p-P06-shake-results.png); the R1-UI-21 fix
   changed the hero only. src/ui/hud/banners.js:100 (use FINISH + BEST as TA does).
10. POLISH · ui — Ghost challenge result wording: an exact tie reads "PLAYER KEEPS IT · 22.665 against 22.665: slower by
    0.000 s" (lap times are tick-quantised, ties happen); the stamp says "BEST LAP · NO MEDAL" with "–" on every lap although
    the challenge has no medals; rewards say "Not counted. This event is still locked." to a player who just raced it
    (p-P97/98-link-res*.png). src/ui/screens/ghosts.js:460-461, results.js:344, labels.js:64.
11. POLISH · ui — Versus single race ends with "SERIES WON" / "SERIES LOST" (p-P134-vs-result.png, p-L247). versus.js:272.
12. POLISH · ui — One tap destroys progress without a confirm: pause Restart (Quit asks, Restart does not) and mission Swap
    (swapped "Spend 100 seconds on the edge" at 42.3 / 100 s; the toast says "Its progress starts from zero" afterwards,
    p-P333-swap.png). pause.js, missions.js:86.
13. POLISH · app — "Show frame rate" box (6,821 191×19) overlaps the bottom of the lane buttons (12,770 58×58) in the race and
    the Garage tile on the hub (p-P310-race-fps-hc.png, p-P64-hub-hc.png). index.html:35 `#fps`.
14. POLISH · meta — L1E1 star 3 is a bare "No deslots" (the only one of 54 events without a position clause, 02 §4 rule 12):
    a player who never touches the screen gets P4, "Did not finish the distance", star 3 +60 and "+15 % Clean run"
    (p-P340-loss-res.png). src/meta/data/career.js:163.

## Works well (do not break)
- The first session is one clear path, no dead end, both orientations: title RACE → shakedown with numbered coach prompts →
  results (+150, unlock cards, one CTA) → event card → race → results (stamp, rows, rewards, stars, unlock cards) → Next.
- R1 fixes that held: system Back (profile → settings → title, stays on title; Back in a race pauses, again resumes);
  Settings → Profile → Back returns to Settings; ranked header "1 / 5" fits; TA card medal caption and footer; paint pick card
  scrolls into view; garage first-visit coach below the button; 3-letter gap tags; challenge CTA after the shakedown;
  driver-name sheet on first share; mode rule lines on every card; Daily caption "Daily · Sun 13 Dec · Time Attack".
- Settings all take effect live: frame-rate box, high contrast and reduce-motion root classes, quality tier (High adds blur,
  "Now" line follows), volumes reach the audio engine, on-screen buttons off / left-handed mirror / brake cue in a race;
  reduce motion sets `views[].shake = 0`.
- Pause sheets: career (stars, Resume / Restart / Settings / Quit with confirm), ranked (no restart, exact forfeit cost),
  versus (who paused, two-tap restart). Quit → Keep racing stays paused.
- Import / reset safety: bad text gets a clear reason, preview compares both saves, confirm, backup kept; reset asks twice
  with the exact stars and coins.
- Ghost paste errors are explained; the challenge card states car, tuning and pay rules; locked features say what opens them.
- HUD stays readable over every venue tried (canyon, ice cave, finale, arcade); event cards, results and hub reflow to two
  columns in landscape with nothing off screen; tap targets ≥ 44 px everywhere except the versus divider.

## Could not check
Real-time thumb play (4 fps), real touch hardware, iOS / Android back gesture (history.back only), sound, haptics, clipboard
reads, safe-area insets. Note: the title-screen "Challenge saved" toast for a new player is pushed at the end of boot and here
was removed (2.6 s timer) before it ever drew (opacity 0 at first look); on a phone the boot stall is shorter, so this was
not filed — the shakedown results CTA now carries the challenge anyway.
