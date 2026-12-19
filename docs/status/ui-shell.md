# ui-shell — handoff note (app chrome, router, components, title / hub / career / event card / results / pause / settings)
STATUS: COMPLETE 2026-12-11; review r1 + r2 fixes 2026-12-13 (Back, tap guard, stingers, lock words, hub car slot; r2: `openSheet(n, p, { silent })` / `closeSheet(v, { silent })`, `ui.toasts.cue(name, opts, { first })` + spaced toast stingers, Elimination rows, two-line names): docs/status/review-ui.md.
- `node --test tests/ui/shell.test.mjs` → 10 tests, 10 pass, about 1 s (DOM-free helpers: formats, labels for every unlock id and
  notification type, career / hub / results helpers against the real meta, the outline of all 17 career track variants).
- Browser, all through `tools/shot.py` on `tools/preview/ui.html` (real `createUI`, real `src/meta`, fake app, hud.css linked too):
  `--eval "__vl.selfcheck()"` → 39 / 39 at 390×844, 844×390, 1280×800, 360×640, 320×568, 768×1024 (title → shakedown → results →
  L1E1 card → race → pause / Esc / quit → win → Retry → Next → hub tiles → registration points → settings → toast → back).
  `--eval "__vl.audit()"` → 180 screen × save-state combinations per viewport (7 states, all 54 event cards twice, 16 results):
  touch targets under 44 px 0, horizontal overflow 0, clipped boxes 0 at all six sizes; texts cut with an ellipsis 1 / 1 / 0 / 1 /
  29 / 0 (the 21-letter test name; a locked-tile reason in landscape; 320×568 is below the smallest phone we target).
- About 80 screenshots looked at: every screen in portrait and 844×390 at fresh / first / gate / mid / late / champ; desktop for hub,
  career, card, results, pause, title; a bright worst-case backdrop; the real renderer behind (`bg=real`); simulated safe-area insets
  (47 / 34 px); high contrast; blur tier; keyboard focus. All URL parameters are in the comment at the top of ui.html. Example:
  `python3 tools/shot.py --url "http://127.0.0.1:8777/tools/preview/ui.html?state=mid&screen=results&event=L2E3&outcome=win&finish=1" --out /tmp/x.png`
## Files
`styles/theme.css` tokens + type classes; `styles/components.css` components and screens (686 one-rule lines). `src/ui/ui.js` createUI,
router, sheets, veil, settings; `components/` dom, format, icons (the 22 of 04 §2.3 + 22), labels, logo (04 §2.4; `logoGeometry()` for
canvas copies), trackMap, widgets; `screens/` title, home, career, eventCard, results, pause, settings, toast, tutorial; `tests/ui/shell.test.mjs`.
## App interface (short form: the comment at the top of ui.js; everything but getSave is optional)
UI → app: `getSave()`, `setSave(save) → written save`, `today()`, `startEvent(spec) → Promise<boolean>` (`{ kind: 'tutorial' }`,
`{ kind: 'career', eventId, carId }`, B's kinds pass through; false / throw = veil off + error toast), `pauseRace()`, `resumeRace()`,
`restartRace()`, `quitRace()`, `setBackdrop(name, params)` (`attract` title, `showroom` hub + career, `track` results),
`getSettings()` / `setSettings(all)` (else localStorage `voltline.settings` and `applySettings(all)`), `qualityTier()`,
`inputMode() → 'touch'|'keys'`, `renderer.info`, `audio.ui(name)` / `audio.stinger(name)` (names match src/audio/uisfx.js).
app → UI: `ui.showTitle()` at boot (fresh save: one RACE button → `startEvent({ kind: 'tutorial' })`), `ui.showHud()` when the race is
on screen (hides menus and veil), `ui.showResults(payload)`, `ui.showMenus()` after a quit or failed start, `ui.pause()` (HUD button,
tab hidden; Esc does it too), `ui.tutorial.prompt(id, { step, duration, title, text })` / `.hide(id)` / `.tip(id)` (once per save via
`tutorial.tipsSeen`; ids hold, corner, lane, boost, deslot, reslot, draft, edge, elimination, tuning, finish), `ui.notify(notes)`,
`ui.flushSavedToasts()`, `ui.refresh()` after the app changes the save, `ui.showVeil(text)` / `hideVeil()`. `ui.mode` = `menu | race |
results`; `ui.on('mode' | 'screen' | 'save' | 'settings', fn)` returns an unsubscribe function.
Results payload: `{ kind?, result, commit (whole commitResult return), field: [{ name, carName, isPlayer, isRival, position, totalTime,
gap?, bestLap, lapsDown?, eliminated?, outLap?, didFinish? }], event?, spec?, title?, caption?, medals?, thresholds? }`; shakedown:
`{ kind: 'tutorial', coins, notifications }`. kind defaults from `result.context`; Retry uses `spec` and is hidden for `ranked`.
Settings keys: master, music, sfx, quality, reduceMotion, reduceFlash, highContrast, touchButtons, leftHanded, haptics, showFps, sensitivity, brakeCue.
## Router and registration points (for engineer B)
- `ui.registerScreen(name, (ui, params) => ({ el, refresh?, onEnter?, onLeave?, onBack?() → handled, destroy?, modal? }), { backdrop?,
  sheet? })`. Page skeleton: `h('div.vl-page', null, c.topBar({ title, sub, onBack: () => ui.back(), right }), h('div.vl-scroll', null,
  h('div.vl-wrap', null, …)))`. Without `refresh` the screen is rebuilt on `ui.refresh()` (scroll position is kept).
- `ui.go(name, params, { replace, root, under, asScreen })`, `ui.back()`, `ui.current()`, `ui.openSheet(name, params) → Promise<value>`,
  `ui.closeSheet(value)`, `ui.confirm({ title, text, ok, cancel, danger }) → Promise<boolean>`, `ui.hasScreen(name)`. Unregistered names show
  "Not built yet"; two of the same screen never stack. `ui.update((save) => newSave)` is how a screen changes the save.
- Hub: `ui.registerHubTile({ id, label, icon, screen, params?, feature?, order, size?, accent, sub(save, ui), badge(save, ui), onOpen? })`
  merges by id. Defaults (screen names are the contract): career 10, garage 20, daily 30, missions 40, timeAttack 50, ranked 60, ghosts
  70, versus 80, achievements 90, profile 100; locked tiles show the 02 §1.7 condition; NEW until opened (`ui.seen` `feature.<id>`).
  Links into B's screens: hub goals → `garage` `{ tab: 'dealership', carId }` and `missions`; event card and results → `garage`
  `{ carId, track }`; hub header → `profile` once registered; settings → `profile` ("Profile and save data").
- Results: `ui.registerResultsPanel(id, (payload, ui) => Element | null, { order })` (rating panel, "send it back", daily share).
- Coach mark for "guided once": `ui.tutorial.point(selector, { text, id })` (id = once per save), `ui.tutorial.unpoint()`.
- Components (`ui.c`): button (kind primary | secondary | ghost | danger; icon, sub, price, wide), iconButton, panel, row, tabs,
  segmented, toggle, slider, textInput, pips, bar, meter, prGauge, stars, medal, tierBadge, classBadge, modeChip, chip, newTag, coins,
  starTotal, walletChip, topBar, countUp, railRule, emptyState, title (one line, ellipsis), sizeFor. Also `ui.h`, `ui.fmt` (fmtInt,
  fmtTime, fmtGap, fmtSeconds, fmtDistance, fmtPct, ordinal, numCells), `ui.icon(name)`, `ui.labels`, `ui.logo(opts)`, `ui.toasts.push`,
  `ui.trackMap(ref, { detail })` with ref = `meta.slotTrack(slotKey)` or `eventConfig.track`.
- Tokens: 04 §2.1's 17 colours by their names (`--vl-ink-0` … `--vl-violet`, plus `--vl-volt-hi`); sets `--vl-medal-1..4 --vl-class-C|B|A|S
  --vl-sev-1..5 --vl-tier-0..5 --vl-venue-<id>`; surfaces `--vl-panel --vl-panel-blur --vl-card --vl-scrim --vl-scrim-soft --vl-hatch --vl-rails
  --vl-shadow-text`; scale `--u` (1 px at 390 wide) `--tap --gap-1..6 --chamfer --rail-w`; type `--vl-font-display --vl-font-body
  --fs-display-xl|l|m|s --fs-body-m|s --fs-caption`; motion `--t-press 80 --t-fade 120 --t-enter 160 --t-slide 160 --t-sheet 220 --t-count 600
  --ease-out`; `--z-hud 10 --z-screen 20`; `--safe-t|r|b|l`. Classes `.vl-display .vl-slant .vl-1l .vl-d-xl|l|m|s .vl-body-m|s .vl-caption
  .vl-num .vl-t2 .vl-sr`; per-element accent = `--accent`. Root: `.vl-reduce-motion .vl-high-contrast .vl-glass-blur .vl-landscape-short`.
## Deviations (also in docs/DECISIONS.md, 2026-12-11 ui-shell lines) and shims
- 04's screen wireframes do not exist; the screens are mine. Pushed beyond 04 §2: real circuit outlines (severity-coloured corners on the
  event card), a ruled Rec. PR gauge, hatching for every locked state, a checkered position stamp.
- Results toast nothing: everything a commit produced is a reward line or an unlock card (03 §8.7 order kept: stamp 0.0 s, rows 0.6 s at
  80 ms, highlights 1.6 s, rewards 2.4 s, then panels; a tap finishes it). The photo-finish still is cut (SPEC §2).
- Long names step down a display size instead of being cut; a destructive dialog focuses Cancel. `.vl-ibtn` became `.vl-iconbtn` (hud.css
  uses `.vl-ibtn` for the HUD's on-screen buttons); the flashing setting is `reduceFlash`, as in the HUD.
- No shims. `components/trackMap.js` imports `getTrack` from src/core/index.js (the documented surface).
## Known gaps
- Only headless Chromium was available: no Safari / Firefox run, no real touch device. `env(safe-area-inset-*)` was simulated by overriding
  `--safe-*`. `color-mix()` has plain fallbacks for backgrounds; `inert` (sheets) needs iOS 15.5 / Chrome 102. Fonts here are Nimbus Sans
  Narrow and DejaVu Sans (wide); the stack picks other fonts on phones, so line fits will differ a little.
- The shakedown's prompt order, the garage's "guided once", the ranked rating panel (03 §8.8), ghost and daily result blocks belong to other
  modules; their hooks are above. The harness race is a stub: buttons that return canned RaceResults.
- The static server on port 8777 that shot.py starts was left running because other engineers were using it at the same time.
## Three things most likely to be wrong
1. The real app's `field` rows and `spec` kinds: results and Retry were only driven by the harness's canned payloads.
2. `ui.update()` re-renders the top screen; a screen without its own `refresh` loses transient state such as an open picker.
3. Contrast of loose text over very bright 3D frames: panels are 88 % opaque and captions sit on dark pills, but the hub and title rely
   on the page scrim (35 % in the middle). If a venue is much brighter than the night scenes, raise `--vl-scrim-soft`.
