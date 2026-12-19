# Review r2 — code audit across module seams (2026-12-13)

Lens: what each consumer reads from the sim snapshot and events against what `src/core/sim` writes; RaceConfig from
`src/app/session.js` / `plans*.js` against `createRace`; meta in / out against the UI; units and angles; every SHIM /
FIX / TODO marker; src/core determinism (ai and ghost included); storage and URL input; ghost-link and import trust;
listeners and timers; DECISIONS lines that ask for follow-up. This review edited nothing under src/, styles/, tests/,
index.html, sw.js or the manifest. The scratch scripts are in `/tmp/r2audit/` (each finding names the one that shows it).

## What was run
- `node --test tests/`: **422 / 422 pass** (281 s). `node tools/build-sw-list.mjs --check`: up to date (207 files,
  version a64cff7b7910, 192 modules preloaded).
- Node scripts against the real session (`tests/app/fakes.mjs`; `fakes2.mjs` is a copy with a settable date), meta,
  sim, AI and ghost code:
  - `finishpause.mjs`: pause inside the finish hold.
  - `dailyedge.mjs`: Daily Edge Run targets, 8 days × 16 seeds × 2 skills.
  - `dailyshare.mjs`: the player's own Daily link.
  - `rename.mjs`: renamed laps.
  - `loadfail.mjs`: a failed race load.
  - `importfuzz.mjs`, `importclock.mjs`: hand-edited imports.
  - `metanames.mjs`, `arity.mjs`, `sigs.mjs`: every meta name the app and UI call exists, and its arguments fit.
  - `resultkeys.mjs`: RaceResult fields read by meta.
  - `configs.mjs`: every plan's RaceConfig keys.
- Two browser runs (`tools/shot.py`, 390×844, `?debug=1&nosw=1`), each screenshot looked at:
  - Esc during the finish hold, then Quit (`/tmp/r2audit/finish-*.png`).
  - A `#g=` link opened by a fragment change, then by a reload (`/tmp/r2audit/hash-*.png`).
- Read:
  - Every docs/status note, DECISIONS.md, r1-audit and the other r2 reports. No finding below repeats one of theirs.
  - App: session, plans / plansModes, ghosts, raceView, persist, main, debug.
  - Sim: snapshot, events, createRace, the marshal and finished-car code, `pass`.
  - Ghost: recorder, codec extract / decode / venue checks.
  - Render: interp, the renderer's loadRace / frame view args, cameras' shake.
  - Audio: event switch and names.
  - HUD: show / update / banners / view gaps and sides.
  - UI: router (go / back / sheets / pause), pause and ranked pause, nav guards, ghosts, daily share, profile import,
    settings timers, results timers / stingers.
  - Meta: commit (ghost / TA / daily), store import / reset / quota, dailyx links, daily tiers.

## Findings (most severe first)

### R2-AUD-01 · minor · app — Pausing in the 2 s finish hold loses the results screen; Quit then says "this run will not count" for a result already paid
The session commits the result on the DONE tick (`finishLive`) and shows results 2.0 sim s later (`FINISH_HOLD_S`). It
pauses a finished run all the same (`session.pause()`, session.js:597, has no `r.finished` check), and a paused run never
reaches `present()`. In that window, Esc (ui.js `onKey` → `ui.back()` → `mode === 'race'` → `ui.pause()`; input is
disabled at the flag, so the key reaches the router), system Back, the HUD pause button (still shown) and a hidden tab
all open the pause sheet. From there:
- Restart and Quit leave without results. The pause sheet's Quit says "This run will not count: no coins, stars or
  progress." (pause.js:39), which is false.
- The ranked variant builds its card from the already committed save. It shows the next race's track and stake and
  offers Forfeit, which `session.forfeit()` turns into a plain quit.
- In versus the decided race never reaches `afterVersusRace`, so the series score skips it.
Evidence:
- Node (`finishpause.mjs`), L1E1 with the bot: DONE at 58.48 s with +490 coins committed. pause() → 5 s of ticks →
  results shown 0. restart() → a new race RUNNING, results never shown, the coins and 3 stars kept. Quit variant:
  `log = [["showHud"]]`, never `showResults`.
- Browser: Esc after DONE → `.vl-sheet--pause` (`finish-esc.png`). Quit → the confirm text above over a pause sheet
  with all 3 stars ticked (`finish-quit-confirm.png`). Confirm → title screen, "3 stars", 13 toasts left in the save
  (`finish-after-quit.png`).
Fix: a finished run is not pausable. In `session.pause()`, `if (r.finished) { present now or ignore; return; }`. Or
call `present(r)` at once when a pause arrives during the hold, and have `requestPause` / main.js's pauseLiveRace
check `session.run.finished`.

### R2-AUD-02 · minor · ui — The Daily share sends the TA ghost link without recording it as made here: beating your own Daily lap pays coins
SPEC §2 says ghost wins pay only for links not created on this device. Every share path in ghosts.js calls
`noteGhostLinkCreated` first ("remember first"). The Daily screen's two Share buttons (daily.js:96–104, used at :195 and
:225) send `dailyShareText(...)` with the stored TA-day payload as the `#g=` link and record nothing.
Evidence (`dailyshare.mjs`, `VL_TODAY=2026-12-07` = a TA day):
- After the bot's Daily run the shared link validates with `own false` and `created []`.
- Committing the player's win over it by 0.05 s (what `ghostPlan.finish` builds) pays `ghostCoins 350`.
- The same win after `noteGhostLinkCreated` pays 0.
Also:
- The challenge card for that link says "Beat it for … coins" instead of "This is your own lap".
- `stats.ghostLinksCreated` and its achievement never count Daily shares.
- The lap keeps the name it was recorded with (no R1-UI-16 `renamedPayload`).
Up to 3 paid wins a day, and each improved Daily best is a new link id.
Fix: in `share()`, when a payload is used, run it through `renamedPayload` / `namedPayload` (exported or shared from
ghosts.js), then `ui.update(s => M.settleAchievements(M.noteGhostLinkCreated(s, id), …).save)` before sharing.
Optional backstop in meta / codec: treat `ghost.sender === senderTag(save.seed)` as own.

### R2-AUD-03 · minor · app — Daily Edge Run tiers still come from the mistake-free REF that R1-META-04 replaced for career events
DECISIONS 2026-12-13 R1-META-04 left this open in its own words: "The Daily Challenge's EDGE targets still come from
the session's mistake-free REF run (not changed here). Needs a human playtest." `dailyRefFor` (plansModes.js:176–177)
takes `edgeScore` from one `refRun`, and the Daily uses the same tier factors. That REF never breaks its ×5 chain.
Measured (`dailyedge.mjs`, 8 Edge days from 2026-12-02, 16 seeds; the scripted player is tools/balance.mjs's model,
skill 0.9, ρ* 1.06·√pace):
- The day's mistake-free REF is 3–20 % above the median of 21 mistake-on REF runs (ratio 0.80–0.97 by day).
- Gold at skill 0.9: 7 / 0 / 0 / 3 / 2 / 1 / 3 / 0 of 16 (mean 12 %).
- Against targets built the career way (the median of 21 mistake-on REF runs, tools/ref-laps.mjs `edgeRefScore`):
  12 / 7 / 5 / 4 / 6 / 3 / 10 / 4 of 16.
- 2026-12-16: skill 0.9 never gets gold and gets bronze 11 times of 16.
This is the "tiers swing by day at constant skill" problem R1-META-04 fixed for career events.
Fix: compute the Daily EDGE `edgeScore` like `edgeRefScore` does. A median of 9–21 mistake-on REF runs costs about
0.1 s each and is cached per day with the rest of the REF block. The median of 21 took about 2 s here.

### R2-AUD-04 · minor · app — A challenge link opened while the game is already open in that tab is ignored
`receiveLink(location.href, { fromLocation: true })` runs once, at boot (main.js:267). Opening a `#g=` / `#d=` link in a
tab already on the game is a same-document fragment navigation: no reload, and no `hashchange` handler anywhere in src.
nav.js deliberately leaves such popstates alone. Browser: on the title with the tutorial done, setting
`location.hash = '#g=<valid payload>'` → `hashchange` fired once, `ghosts.rx()` 0, no sheet, title still up, and the
`#g=…` stays in the address bar (`hash-after.png`). A reload of the same URL opens the challenge card (`hash-reload.png`).
Affected cases:
- Pasting a challenge into the game's own tab on desktop.
- An installed app whose window is navigated to the link without a reload.
Fix: `window.addEventListener('hashchange', () => ui.modes.receiveLink(location.href, { fromLocation: true }))`. Not
while a race is live: keep it for the next menu, as `pendingLink` does.

### R2-AUD-05 · polish · ui — A renamed shared lap (R1-UI-16) no longer matches the stored lap: replies lose "your 18.960", and "· shared" never shows
`shareLap` and `copyCode` re-encode the payload with the profile name, so the link id changes, and record the new id. The
stored PB / Daily payload keeps the old name and id.
- `myLapFor(replyTo)` (ghosts.js:126–131) scans only stored payloads, so a reply to a renamed link always reads
  "<name> beat your lap with …" instead of "beat your 18.960 with …" (ghosts.js:75).
- The "Your laps" row's `· shared` tag tests `created.includes(<stored id>)` (ghosts.js:423) and never shows.
Evidence (`rename.mjs`): stored PB id 932138a3 "Player", shared id c0e0e320 "Josh", same lap; a reply carries
`replyTo c0e0e320`; the lookup finds nothing.
It hits every lap recorded before the player named themselves, which includes the first one ever shared.
Fix: write the renamed payload back into the store (`pbPut` / `dailyPut`) when it is shared. Or match by
`(trackHash, carId, lapMs)`, or decode with the name ignored.

### R2-AUD-06 · polish · app — A race whose load fails leaves its HUD on screen over the menus
`doStage` calls `hud.show(...)` (session.js:188) before `await renderer.loadRace(...)` (:195). `loadRace` has no guard
around the venue `build`, `createTrackView` or a system's `load`, and it unloads the old scene first. If any of those
throw, the start fails with the "Could not start" toast, but the new HUD stays shown (input off, no race behind it).
Nothing hides it until another race is staged; the showroom backdrop never stages one. Node (`loadfail.mjs`, a renderer
whose loadRace rejects): start rejects "venue build failed", `hud.shown` still set with 4 cars, `run` null, UI in menu
mode. No shipped trigger was found. This is the error path of the seam.
Fix: show the HUD after the load succeeds (or `hud.hide()` in a catch around the load), and stage a demo again after a
failed live stage.

### R2-AUD-07 · polish · meta — Import accepts a save whose calendar is far in the future (the R1-APP-02 damage by another door)
r1-audit #1 suggested "repair a `clock.day` far ahead of the device date" as meta hardening. It was not done, and
`importApply` keeps any `clock.day`. `importclock.mjs`: an export with `clock.day 2099-01-01` imports `ok`; then
`rollDay(…, '2026-12-13')` reports `clockBack: true` and missions `available 0`. The streak and dated rewards wait for
the device date to catch up (to 2099).
Realistic sources:
- A save exported from a `?debug=1&today=` session: the sandbox's Profile → Export works.
- A device whose date was wrong.
The same import keeps control characters in `profile.name` (U+202E and NUL survive). Links strip them at encode, but
the player's own screens show them.
Fix: in `normaliseSave` (or `importPreview`), clamp a `clock.day` more than a day ahead of `today` to `today` (warn in
the preview). Apply `safeName` to `profile.name` in repair and in `setProfileName`.

## Checked and correct (do not break)
- **Snapshot and events.** fx keys effects on `simTime` (fx.js:161). The session's ghost banner and the HUD read the
  lap time correctly. The recorder uses `lap.at` / `simTime`. Audio filters `finalLap` / `lap` / `launch` by
  listener, and the HUD shows "FINAL LAP" on the first car's `finalLap` as 03 §8.5 asks. `pass()` never counts a ghost
  car as an overtake. HUD side cues skip ghost cars. Renderer and HUD read `ghost`, `warp`, `removed` as the sim means
  them, and TA ghost cars bump `warp` at every restart (ghosts.js:83 / :117).
- **RaceConfig.** Tutorial, career RACE and RUSH, TA, Daily, ranked, quick, demo and versus build only keys `createRace`
  reads (`configs.mjs`: no unread config, rules or car keys).
- **Meta and app / UI.** All 393 meta exports cover every `M.` / `meta.` name src/app and src/ui call. Every call with
  more arguments than `fn.length` lands on a defaulted parameter (`sigs.mjs`). Every RaceResult field meta reads is
  written by the sim or added by the plans (`nominalS`, `own`, `ghostBeaten`, `verified`, `dailyRef`). Ghost-link
  payment uses `paid`, the card shows "already beaten" only when paid, and Retry on a Daily recounts the attempt.
- **Units and angles.** `phi` is in degrees in the sim and the ghost player, converted once by the renderer. `view.shake`
  / `fovKick` reach the camera rig, so Reduce motion holds.
- **Determinism.** The lint passes over all of src/core. No `Math.random`, `Date`, `performance` or `Math.sin`
  outside comments. Every sort has a comparator.
- **Trust boundaries.**
  - No `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval` or `new Function` anywhere in src.
  - Ghost decode checks length, charset, checksum and structure, and validates generator venue and tier.
  - `parseDailyLink` limits sizes and applies `safeName`.
  - Imports of an unknown current car, an empty garage, negative or huge coins, or bad upgrade levels are all repaired
    by `normaliseSave` (`importfuzz.mjs`).
- **Storage.** Every key starts with `voltline.`. Every get / set is wrapped. On quota, received ghosts go first and PB
  ghosts are kept. Import clears the old save's PB and Daily ghosts but keeps received ones.
- **Listeners and timers.** The settings "Now:" interval and `on('settings')` are removed on leave. Results timers are
  cleared on leave. The HUD's hold timer, ResizeObserver and buttons are torn down on `show` / `hide`. Versus READY
  removes its key listeners and rAF. Page-level listeners are installed once.
- **Markers.** FIX(review-render / review-app / review-ui / review-meta / review-core / fx / integrator) match their
  DECISIONS lines. SHIM(cosmetics) and SHIM(ranked) are dormant now that the catalog and the ranked reset register. No
  TODO or FIXME in shipped code.
- **Sound names.** Every UI / app `sound` / `stinger` name exists in src/audio, including `rival.intro`,
  `ghost.beaten`, `rank.reveal`, `rank.promote` and the reward stingers.

## Not covered
Real devices, real touch, Safari / Firefox, installed-PWA link capturing (for R2-AUD-04). Nobody has played R2-AUD-03's
numbers: they are scripted-player numbers, like R1-META-04's. The ranked and versus parts of R2-AUD-01 come from
reading the code; only the career path was run.
