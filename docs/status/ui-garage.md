# ui-garage — handoff note (garage, missions, Daily, ranked, ghosts, Time Attack, versus, awards, profile, share)
STATUS: COMPLETE 2026-12-12. Continued from an interrupted run that had left the screens, `styles/modes.css` and half of the
harness with no note and nothing verified; every file was read, run, looked at and reworked.
- `node --test tests/ui/modes.test.mjs` → 16 tests, 16 pass, 0.6 s (the DOM-free helpers against the real src/meta: prices, refusal
  texts, unlock conditions, before → after rows, ghost links, share fallbacks). `node --test tests/ui/` → 69 / 69, about 20 s.
- Browser, all through `tools/shot.py` on `tools/preview/ui.html` (real `createUI`, real meta, fake app):
  `--eval "__vl.modecheck()"` → 92 / 92 at 390×844, 844×390 and 1280×800; 95 / 95 at 360×640 with `showroom=fake` (buy / refuse /
  max an upgrade, guided once, drag, tuning, paint preview and purchase, dealership, swap a mission, Daily start → results → share,
  ranked start → pause → results, forfeit, paste / tune / race / send back a ghost, Time Attack ghost choice, versus READY hold →
  pause → series, awards, rename, export, import, reset). `--eval "__vl.maudit()"` → 264 visits per viewport (44 screens × 6 save
  states, top and bottom of each page): touch targets under 44 px 0, horizontal overflow 0, clipped boxes 0 at all four sizes; texts
  cut with an ellipsis 2 / 1 / 2 / 0 (the harness's 21-letter name; A's hub tile sub in landscape). A's `selfcheck()` still 39 / 39.
  The four full runs were made before the last two small changes (the challenge card's foot in landscape, one heading); after them
  modecheck (92 / 92) and a 132-visit audit of the gate / mid / late saves (0 / 0 / 0) were re-run at 390×844 and 844×390.
- About 75 images looked at, most of them contact sheets with two or three save states (fresh / first / gate, mid, late): every
  screen and sheet in portrait and 844×390, results panels scrolled to the end, 360×640 and 1280×800 for the garage / ranked / Time
  Attack, the bright worst-case backdrop, a stand-in showroom renderer, other Daily days (TA, Edge Run, "surveying"), coach marks.
  Example: `python3 tools/shot.py --url "http://127.0.0.1:8777/tools/preview/ui.html?state=mid&screen=garage&tab=dealer&carId=ratchet" --out /tmp/x.png`
## Files
`src/ui/screens/` garage.js (frame, stage, car strip) + `garage/` upgrades, tuning, paint, mastery, dealer; missions.js (+ streak
panel), daily.js, ranked.js, ghosts.js (list, challenge card, link intake), timeAttack.js (list + `taCard` sheet), versus.js (setup,
READY, result), achievements.js, profile.js (+ `titlePicker`, `importSave` sheets); modeKit.js (stat rows, refusal words, swatches,
flat car drawing, outline of a compiled track, ghost payload store); modeScreens.js (registration). `src/ui/share.js` `copyText`,
`readClipboard`, `shareText` → `{ ok, via: share | clipboard | cancelled | manual }`, `shareWithUi`, sheet `shareManual`.
`styles/modes.css` (658 one-rule lines, classes `vm-`). `tools/preview/ui-modes.js` + additions to ui.html. `tests/ui/modes.test.mjs`.
Lines added to engineer A's files: the import and the call `registerModeScreens(ui)` in `src/ui/ui.js`. Nothing of A's is restyled.
## App seams (full list: the two 2026-12-12 ui-garage "seams" lines of docs/DECISIONS.md and each file's header)
- `ui.startEvent(spec)`: `{ kind: 'timeAttack', slotKey, classId, carId, ghosts: { a, b } }`, `{ kind: 'daily', dayKey, attempt }` (the
  attempt is already counted and saved), `{ kind: 'ranked', carId }`, `{ kind: 'ghost', id, payload, tune }`, `{ kind: 'versus', setup }`.
- Results panels read A's payload: `kind` ranked (needs `commit.breakdown.ranked` with `pairs`), daily (`breakdown.daily`), ghost
  (`result.ghostBeaten`, `ghostMargin`; `payload.ghost = { id, payload, replyPayload?, lapPayload? }`), any `ta:` result (share panel).
- `ui.modes`: `showroomDrag()`, `showroomRect()`, `ghosts` (`pb`, `pbPut`, `pbs`, `daily`, `dailyPut`, `rx*`), `receiveLink(text,
  { fromLocation })` (boot: pass `location.href`; handles `#g=`, `?g=`, `#d=`), `shareLap(payload, { reply })`, `rankedNotice(...)`,
  `versusReady({ series, config, resume })`, `versusResult({ series, race })`, `versusPause(player)`, `pauseVariants`.
- Optional on `app`: `dailyRef(dayKey)` (value or Promise; targets read "Surveying the track…" until it answers), `storage`,
  `siteUrl()`, `importPreview`, `importSave`, `resetProgress`, `forfeitRace()`, `showroom(look)`, `showroomDrag(d)`.
- Garage: `ui.go('garage', { tab, carId, track, slot, paint })`. The look goes to `app.showroom` or `app.renderer.showroom`; with
  neither the stage draws the car flat from `src/render/geom/carDefs.js`. The page should link `styles/modes.css` (else it is injected
  at `createUI`, which is too late only if a mode screen is the very first thing shown) and the service worker should cache it.
Review r1 (2026-12-13, docs/status/review-ui.md): `showroomRect()` = garage stage else the hub's car slot; `pendingChallenge()` /
`openPendingChallenge()`; sheet `driverName`; `renamedPayload`; `tutorial.point(…, { place: 'below' })`; `g.revealGuide()`. Review r2: every share goes
through `ui.modes.prepareShare` (ghosts.js `prepareShare`, `lapIds`); `showroomRect()` falls back to `parkedShowroomRect()` (never null).
## Deviations (all in docs/DECISIONS.md, 2026-12-12 ui-garage)
- Pause in ranked and versus is a variant registered over A's `pause` sheet (A's sheet still serves every other mode).
- A locked or prize car is a silhouette on the stage as well as on its dealership card; the dealer detail puts the reason and the
  button above the stat comparison. Stats are indices (100 = stock Nib); Acceleration = motor / mass.
- "Garage, guided once" (02 §12) is two coach marks, `garage.motor` then `garage.tires`, shown when no upgrade was ever bought.
- Mode pages use a stronger scrim (`.vm-page`) than the hub; versus setup groups sit on panels. Ghost link rows show the time in its
  own column so it is never cut. A challenge can be opened before ghost challenges unlock; the card says wins pay nothing until then.
- Versus pause: "both halves must confirm" a restart is two toggle buttons in the one sheet, not one in each half.
- Files beyond the task list: modeKit.js, modeScreens.js, `garage/*.js` (size rule), styles/modes.css, tools/preview/ui-modes.js.
## Shims
None. (The flat car on the stage is the asked-for fallback, not a stand-in for another module's API.)
## Known gaps
- `renderer.showroom` / `showroomFrame` do not exist in src/render yet: the garage was verified over the flat stage and a 2D stand-in
  with the same two calls (`showroom=fake`), never over the real 3D car. Framing inside `showroomRect()` is the renderer's job.
- No real session exists: every start spec, results payload, the versus loop and the forfeit were driven by the harness's canned runs
  through the real `commitResult`. Nobody stores a personal-best ghost yet (`ui.modes.ghosts.pbPut` is there for the session).
- Web Share and the clipboard were exercised with mocks in Node and in headless Chromium only (where the clipboard is denied, so the
  browser runs took the "copy by hand" sheet). No Safari / Firefox / touch device. `:has()` (versus pause for player 2) needs
  Safari 15.4 / Chrome 105 / Firefox 121; older browsers show that sheet at player 1's end.
- `ghostLinks.rallies` (stretch) is not shown; a rally only reads as "Round n" / "Rally ×n" on the card. The season recap card and the
  promotion coins on the results screen are A's reward lines.
- Stat bars are linear to the largest car, so a starter upgrade (+3 of 340) moves the bar by a few pixels; the numbers carry it.
- Harness artefact: with the enriched late save A's Time Attack hub tile shows NEW next to "120 / 176 medals" and cuts the text.
## Three things most likely to be wrong
1. The seams with the session: spec and payload shapes are only what my harness and the meta headers agree on. If the session
   names a kind differently (`ta` vs `timeAttack`) or omits `payload.ghost`, "Send it back" and the share panel silently do not show.
2. The pause dispatcher: it keys on `ui.lastStart().kind`. A race started without `ui.startEvent` (a boot-time resume, a debug
   `start(spec)`) falls back to A's sheet, which offers Restart and a no-penalty Quit in a ranked race.
3. The garage over the real showroom: the top-left car name and PR rely on a text shadow and a 0.86 → 0 gradient, and "Drag to turn"
   sits on a pill; if the showroom is bright behind them, or the car is framed under the panel, it needs `showroomRect()` and a scrim.
