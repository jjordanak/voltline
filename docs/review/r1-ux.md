# Review r1 — UX lens: first session and every UI flow (2026-12-13)

Played in the real game (`index.html?debug=1&nosw=1`) through `tools/shot.py`, 390×844 and 844×390, fresh save first, then the
saves the first session produced (restored with `__vl.persist.write`) and `__vl.grant` for later states. Races were driven by
`__vl.setBot(true)` + `fastForward` (4 fps software WebGL makes real-time thumb play impossible here); real taps (`--tap`) and keys
were used for RACE on the title, the HUD pause button, Escape and Space. About 120 screenshots looked at (scratch: /tmp/r1ux).
Audits on every screen: tap targets under 44 px 0, horizontal page overflow 0 (both orientations). No console errors in any run.
Nothing under src/, styles/, tests/ was edited.

## What was exercised
Title (fresh, returning, after reset with "Skip shakedown"), title settings sheet → profile; shakedown (real tap, coach prompt,
bot finish, pause → quit); shakedown results; L1E1 card → race → results → Next → L1E2 card; L1E2 and L1E3 (TA) through the real
flow (missions, TA, Daily, ghosts, streak unlock for real); hub (fresh, first, mid, all unlocked), every hub tile, goal rows, locked
tile toast, header profile button; career map, league tabs incl. locked leagues, locked event card; event cards of RACE, TA, EDGE,
ELIM, RUSH, DUEL, class B TA, Grand Prix with car picker; races + results of EDGE, ELIM, RUSH, DUEL, a race with no input at all;
garage (first visit coach, buy motor + tires, tune locked and unlocked, paint booth, glow, mastery, dealer, buy Thimble, buy Teal);
missions; Daily start → race → results → share → Daily card "Try 2"; Time Attack list → card → free play → results → share lap →
ghosts "your laps"; a `#g=` challenge link opened on a fresh save → shakedown → hub → challenge card → race → results; ranked
start → pause variant → race → results → standings / season; versus setup → READY (both holds) → split race → result; awards
filters; profile rename, title picker, export, import (preview + confirm + coins restored), reset (two confirms → title);
settings (every toggle, quality, sliders) from title, hub and the in-race pause; pause / restart / quit confirm in a race;
browser back from the garage.

## Findings (most severe first)
1. MAJOR · ui — No history integration: the system Back gesture leaves the game. `history.length` stays 2 through any number of
   screen changes and nothing listens to `popstate`; `history.back()` from the garage went to about:blank (game gone). In an
   installed Android PWA Back closes the app from any screen, mid-race included (ranked = forfeit next boot). Fix: push a state per
   `ui.go` / sheet, map `popstate` to `ui.back()` (pause in a race, close sheets first). Files: src/ui/ui.js.
2. MAJOR · app — "Reduce motion" (subtitle: "No sliding screens or camera shake") does nothing in a race. The renderer reads
   `views[i].shake` (cameras.js: undefined → 1) and the app never sets it: with the setting on, `__vl.session.run.views[0].shake`
   was undefined. Speed lines / FOV kick are also untouched. Fix: in raceView.makeViews / session.applySettings set
   `shake: settings.reduceMotion ? 0 : 1`, and pass a reduced `topSpeedLines` / FOV kick to fx. Files: src/app/raceView.js, session.js.
3. MINOR · ui — Paint booth: tapping a swatch below the first two rows previews it on the car, but the name + Buy / Fit card is
   scrolled out of the 337 px panel (scrollTop 260 → Buy at y 328, panel 507–844). Nothing on screen says how to buy it.
   Fix: `g.reveal('.vm-pick')` on pick, or make the pick card sticky. File: src/ui/screens/garage/paint.js:69. (/tmp/r1ux/paint-farpick.png)
4. MINOR · ui — Locked leagues 3–6 say "Beat Pip Tamsin to open" on the league card and every event row, while Time Attack says
   "Opens with League 3: beat Roxy Halide (League 2 rival)". meta reports the first unbeaten rival; the wording reads as if Pip
   opens League 3. Fix: "Opens after League 2 (beat Roxy Halide)" or "Beat Pip Tamsin, then Roxy Halide". File: labels.js lockReason.
5. MINOR · ui — HUD gap chips clip opponent names at about 4 letters, no ellipsis: "BENN", "HOLLI", "WREI", "ROXY" cut mid-letter
   (seen in career, ranked, ELIM, landscape; 2x shot /tmp/r1ux/hud-elim-2x-crop.png). `.vh-gap` is 96 u wide, name `text-overflow:
   clip`. Fix: widen the chip or cut the name to 4 chars + ellipsis in JS. Files: styles/hud.css:163-171, src/ui/hud/widgets.js.
6. MINOR · ui — Ranked header title is truncated "PLACEMENT 1..." / "PLACEMENT 2..." in portrait (259 > 252 px). It is the main
   line of the screen. Fix: step down to vl-d-m or drop "Placement" (caption already says it). File: src/ui/screens/ranked.js:161.
7. MINOR · ui — Ranked during placement: header and results hide the tier and rating (03 §8.8), but Standings lists "19 · S ·
   Player · 1,045" with a tier badge. Also the tier letters are ambiguous: S = Spark, Surge and Storm, C = Current (reads like class
   C next to a car). Fix: hide own rating/badge until placed; use tier icons or two letters. File: src/ui/screens/ranked.js.
8. MINOR · ui — New-mode event cards (Edge Run, Elimination, Overtake Rush, Duel) never say how the mode works: the EDGE card shows
   "Score 20,030" and nothing about what scores; the in-race tip ("Ride the edge… boost charges faster") does not explain the score
   either. Fix: one rule line per mode on the card (e.g. "Score points while sliding on the edge; chains multiply"). eventCard.js.
9. MINOR · ui — A challenge link opened by a brand-new player only shows a 2.6 s toast over the title ("Challenge saved — finish the
   first drive"), then the shakedown results push "First race" into the career; the challenge waits until the first hub visit,
   which the Next → Next flow may not reach for many events. Fix: after the shakedown results, open the waiting challenge card (or
   make it the primary CTA). File: src/ui/screens/ghosts.js:172-195, results.js.
10. MINOR · ui — Nothing ever asks for a driver name, so shared laps say "PLAYER CHALLENGES YOU" / "PLAYER KEEPS IT" and results show
    "Player". Fix: ask for a name the first time the player shares a lap (or after the first race). Files: ghosts.js / share flow.
11. MINOR · ui — Settings: the Vibration subtitle says "On deslots, bumps and boosts", but the only vibrate call is an 8 ms buzz per
    flick (src/ui/input.js:530-537). Fix the text ("A short buzz on each flick") or add the event buzzes. File: settings.js:41.
12. MINOR · ui — Ghosts "Your laps" row cuts the name and hides the lap time entirely ("Sawhorse Switchb…", 258 > 174 px) — the
    time is the point of the row. File: src/ui/screens/ghosts.js (own-lap row). (/tmp/r1ux/fta-07-ghosts.png)
13. POLISH · ui — Time Attack card: the "MEDAL LAPS" caption (y 268) sits under the Direction buttons (y 239–287); only the "M"
    peeks out (/tmp/r1ux/ta-card-2x-crop.png). At full scroll the last note ("Tuning is locked … League 1 rival.") is still cut by
    the START footer. File: src/ui/screens/timeAttack.js (taCard), styles/modes.css.
14. POLISH · ui — Garage first visit: the panel reveals the Buy button, so the first upgrade row is clipped (prices without
    "MOTOR / TIRES / MAGNET"), and the "MOTOR FIRST" / "THEN TIRES" captions cover the stat being taught ("Top speed 100 →", in
    landscape "PR 200 → 202"). Place the caption below or beside the button. Files: garage.js onEnter, components.css .vl-coach__text.
15. POLISH · ui — Settings "Now: LOW · 4 fps" line is built once: after choosing High the renderer reported tier high and the line
    still said LOW. Refresh on setSettings. File: src/ui/screens/settings.js.
16. POLISH · ui — Settings opened from the title is a sheet; "Profile and save data" → Back returns to the title, not to Settings.
17. POLISH · app — Daily results header caption is the raw key "2026-12-13 · TA" (the Daily screen says "Sunday 13 December",
    the results panel "Daily · Sun 13 Dec · try 1"). File: src/app/plansModes.js:234 (`${dayKey} · ${mode}`).
18. POLISH · meta — Award texts with n = 1 read "Win 1 career events…", "Win 1 Elimination events", "Create 1 ghost challenge
    links". File: src/meta/data/achievements.js:54, 80, 89 (needs a singular form).
19. POLISH · ui — Toast subs are cut with an ellipsis ("It is on the clipboard: paste it into a me…"); allow two lines.
20. POLISH · ui — A player who never touches the screen (cut off by the timeout, 0 laps) gets "CLEAN RACE · No deslots", +15 %,
    and the header "+2:52.82 s to the winner" (m:ss plus "s"); the row says "+4 laps" in a 5-lap race. Per 02 §6.2.2 this is a
    "finished run", so it pays; the presentation should at least say "Did not finish the distance". Files: results.js (meta for pay).
21. POLISH · ui — Shakedown HUD shows "1ST /1" (solo); hide the position block when the field is 1.

## Works well (do not break)
- First session is a single clear path with no dead end: title RACE → shakedown with a coach prompt → results (+150, unlock cards,
  one "First race · Switch On" CTA) → event card → race → results (stamp, rows, rewards, stars, unlock cards) → Next → next card.
  Every screen has Back or Home; quit / restart / settings from pause all return correctly; shakedown quit goes back to the title.
- Event cards: star objectives with coin values, the Rec. PR gauge ("17 below: upgrade first"), medal laps, rival quote, car picker.
- Results: reward breakdown with bonus chips, count-up totals, mode-specific heads (EDGE score, TA laps with medals, WIN/RIVAL BEATEN,
  ranked placement chips), share panels; Retry hidden in ranked.
- Hub: next-event hero, "Within reach" goals that link to career / dealership, locked tiles that state the condition and toast it.
- Garage: 3D showroom with presets, upgrade before → after rows, car purchase confirm ("Cars cannot be sold"), paint preview on the
  car, tuning sliders with honest trade-offs, dealership comparison against the current car.
- Real-flow unlocks are correct (missions drawn when unlocked, TA / Daily / ghosts / streak after Lamp Light Laps).
- Profile export → import (preview of both saves, confirm, coins restored) → reset (two confirms, back to title with Skip shakedown).
- Settings take effect live: quality tier, frame-rate box, on-screen buttons off, left-handed mirror, high contrast and reduce flash
  (HUD gets vl-hud--contrast / --steady), menus honour reduce motion.
- Ranked pause variant (no restart, forfeit warning with the exact −80), versus READY hold on both halves and the rotated split HUD.
- Landscape: every screen re-flows into two columns with nothing off screen; tap targets ≥ 44 px everywhere.

## Could not check
Real-time thumb play and coach timing (4 fps), real touch hardware, iOS / Android back gesture itself (simulated with
history.back()), sound (no speakers; only that setVolumes is wired), clipboard reads (denied headless), safe-area insets.
