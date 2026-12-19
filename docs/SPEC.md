# Voltline — binding build spec

This file is the contract between everyone building Voltline. Where it disagrees with a design document, **this file wins**.
Design documents (read only the sections your task names; they are about 30k tokens each):

| Doc | Owns |
|---|---|
| `docs/design/00-concept.md` | Creative direction (short; everyone reads it) |
| `docs/design/01-gameplay.md` | Physics, controls, track format, layouts, generator, mode rules, sim interfaces (§15), constants (§17) |
| `docs/design/02-progression.md` | Career, cars, upgrades, tuning, economy, cosmetics, missions, achievements, save, meta interfaces (§1) |
| `docs/design/03-competitive.md` | AI drivers, rivals, ranked, Time Attack ghosts, ghost links, daily conditions, versus, race presentation, interfaces (§9) |
| `docs/design/04-art-tech.md` | Visual identity (§2), rendering (§3), track mesh (§4), cars (§5), venues (§6), post (§7), effects (§8), cameras (§9). **It stops at §9**: its HUD/screens, audio, performance and debug sections were never written. This spec and the engineers fill those gaps. |

## 1. Precedence and conflict rulings

1. `SPEC.md` > the document that owns the topic (table above, and each document's own §0.1 table) > any other document.
2. Rulings on known conflicts:
   - **Gear tuning**: top-speed factor is `1 + 0.010·g` (01 §15.8), not 02's 0.025.
   - **Ghost trace**: 03 §5 (time-sampled, 1 byte per sample) is the only ghost format. 01 §15.6 `LapTrace` / `recordLap` is dropped.
   - **Squeeze, jump, tunnel**: stretch. Use 01's v1 stand-ins (pinch on T8, third crest on T7, cosmetic tunnel flag on T9).
   - **boostCap**: lengthens each burst; the meter is always 3 cells (01).
   - **edgeTime band**: 0.85 ≤ ρ ≤ 1.15 (01).
   - **Ranked tier names**: Spark, Current, Surge, Arc, Storm, Volt (03).
   - **REF bot**: the AI at skill 1.00 (03) produces all `ref` blocks and medal tables; 01 §15.7 `referenceRun` stays as the physics regression oracle.
   - **Lanes**: index 0 = leftmost in code (01); shown to players as 1..N (02).
3. If you find a new conflict or must make a decision another engineer could trip over, append one dated line to `docs/DECISIONS.md` (what, why, files affected) and carry on. Do not stop to ask.

## 2. Scope for the first release

Build everything the design documents mark as v1, with these simplifications (cost a lot, add little):
- **AI pace solve** (03 §1.6): allowed to be a calibrated formula or lookup instead of a per-race headless solve, as long as the pace contract `lap = PL / (0.86 + 0.14·skill)` holds within 2 % on the shipped layouts. Mistake model may ship with 3 mistake types instead of 6.
- **Ghost link validation** (03 §5): checksum, structure, track hash and trace consistency only. The physical-plausibility steps are cut; every link that passes is playable, and ghost wins pay only when the link was not created on this device.
- **Photo-finish still, grid-intro camera path, final-straight pull-back** (03 §8): stretch. A plain cut and a text margin are acceptable.
- **Layouts**: T1–T11 are wanted; the eight must-haves are T1, T2, T3, T5, T6, T8, T10, T11 (02 §1.2 gives the fallback mapping). Reserve layouts 12–16 are cut.
- Everything any document marks "(stretch)" is cut unless it is free.

Never cut: the grip edge / stability / deslot model, lane changes and same-lane contact, AI racing with the same physics, three-star career events, upgrades, Time Attack medals with ghost, ranked ladder, daily challenge, local versus, ghost links, installable offline PWA.

## 3. Hard technical rules

- Plain ES modules, no build step, no dependencies other than the vendored Three.js (`lib/three.module.js`, import map key `three`). Node 18 is available for tests (`node --test`); test files are `*.test.mjs` under `tests/`.
- `src/core/**` and `src/meta/**`: no DOM, no Three.js, importable in Node. `src/core/**` additionally follows 01 §1.2 (fixed 1/120 s step, own PRNG, no `Math.random`, no `Math.sin/cos/tan/pow/exp/log`; only `+ − × ÷` and `Math.sqrt`) so results are identical on every browser.
- `src/render/**` never mutates sim or save state. `src/render/geom/**` are pure builders returning typed arrays (no Three import).
- Everything visual and audible is procedural. No downloaded assets, no external requests at runtime, no web fonts.
- Coordinates, units, lane numbering: 01 §0.2. Sim→Three mapping: 04 §1.2.
- localStorage keys all start with `voltline.`.
- Code style: 2-space indent, semicolons, single quotes, `const`/`let`, named exports, JSDoc on every exported function. No file over about 900 lines; split instead.
- Do not run `git commit`, `git add` or any git write. The lead commits between phases.
- Stay inside the files your task owns. If you need something from another module, code against its documented interface; if it is missing, write the smallest local shim, mark it `// SHIM(<module>)`, and list it in your status note.

## 4. Module map and ownership

```
index.html, manifest.webmanifest, sw.js, icons/              app shell (integrator)
styles/theme.css components.css (UI engineer A), styles/hud.css (HUD engineer)
lib/                                                          vendored three.js (do not edit)
src/core/constants.js  math.js  prng.js                      shared numerics (track engineer)
src/core/track/      compile, validate, layouts, generator    (track engineer)
src/core/sim/        race, car physics, lanes, contact, boost, modes, result, reference   (sim engineer)
src/core/index.js    the public surface of 01 §15.1 + stepLongitudinal, SIM_VERSION, GENERATOR_VERSION   (sim engineer)
src/core/ai/         03 §0.3                                  (AI engineer)
src/core/ghost/      codec, recorder, player                  (competitive-meta engineer)
src/meta/            02 §1.8 surface; data/ tables            (meta engineers)
src/meta/ranked.js dailyx.js versus.js                        (competitive-meta engineer)
src/render/          04 §1.4                                  (render engineers)
src/audio/           engine, motor, sfx, music, ambience      (audio engineer)
src/ui/              theme, components, screens, hud, input   (UI engineers)
src/app/             main.js (boot, loop), session.js (mode controller: RaceConfig → race → RaceResult), router   (integrator)
tools/               Node and browser tooling; tools/preview/*.html are standalone harness pages
tests/               node --test suites
docs/status/<module>.md   one handoff note per task (see §8)
```

## 5. Cross-module interfaces (names are binding)

- **core** — 01 §15.1–15.5 exactly, plus `stepLongitudinal` (03 §9.1), `SIM_VERSION`, `GENERATOR_VERSION`. `CarInput = { throttle: boolean, lane: -1|0|1, boost: boolean }` per 01 §1 and §8.
- **ai** — 03 §9.2: `createDriver(spec) → { update(snapshot, carIndex) → CarInput }`, `buildField(context)`, `refRun(config)`.
- **ghost** — 03 §5 and §9.2: `record`, `encode`, `decode`, `validate`, `player`.
- **meta** — 02 §1.8, plus 03 §9.2 ranked / daily / versus functions.
- **render** — one object from `createRenderer(canvas)`:
  - `await loadRace({ track, venueId, cars: [{ id, carId, paint, finish, livery, glow, spark, isGhost }], seed, views })`
  - `frame({ prev, cur, alpha, events, realDt, views })` (04 §1.5)
  - `showroom({ carId, paint, finish, livery, glow })` / `showroomFrame(realDt, drag)` for the garage
  - `resize()`, `setQuality('auto'|'low'|'med'|'high')`, `dispose()`, `info` (fps, draw calls, tier)
- **audio** — `createAudio()` → `unlock()`, `frame({ cur, events, listenerCarId, realDt })`, `ui(name)`, `stinger(name)`, `setMusic({ venueId, intensity, state })`, `setVolumes({ master, music, sfx })`, `suspend()`, `resume()`.
- **ui** — `createUI({ meta, app })` owning all DOM screens; `hud.update(cur, events, extra)`; `input` produces one `CarInput` per human per tick (01 §8), including the split-screen ownership rules.
- **app/session** — builds `RaceConfig` from a meta event (or daily / ranked / versus / ghost / time-attack spec), creates drivers, runs the fixed-step loop, hands the `RaceResult` to `meta.commitResult`.

## 6. Debug and screenshot contract (replaces the missing 04 §13)

- `?debug=1` exposes `window.__vl`: `{ app, meta, race, renderer, info, ready, start(spec), fastForward(seconds), setBot(on), setCamera(name), grant({ coins, stars, unlockAll }), goto(screen) }`.
- `?shot=1&track=<id>&venue=<id>&t=<seconds>&cam=chase|far|overhead|trackside&car=<carId>&q=low|med|high` boots straight into an all-AI race, fast-forwards the sim to `t` without rendering, renders 3 frames with render time derived only from sim time, then sets `window.__vl.ready = true`. Same inputs must give the same picture.
- Standalone harness pages under `tools/preview/` (same import map) are the way to test a render module before the app exists.

## 7. Testing on this machine (read this; it has bitten people)

- 2 CPU cores, about 3 GB free RAM, no GPU. Headless Chromium renders WebGL2 in software (SwiftShader): **100–500 ms per frame**. Float render targets work.
- Use `python3 tools/shot.py` for every browser run. It serialises all browser use behind a lock, starts the static server on port 8777 itself, prints console errors, and exits non-zero on page errors. See its docstring. Add `--wait-ready` to wait for `window.__vl.ready`.
- Look at your screenshots (the Read tool shows PNGs). Do not claim something looks right without having looked.
- Never leave a browser, server or long loop running. Never run more than one browser at a time. Keep Node tests under a minute.
- Agents' default screenshot size is 390×844 (phone portrait); also check 844×390 for anything layout-related.

## 8. Handoff note (every task ends by writing one)

`docs/status/<module>.md`, under 80 lines: what exists (files, exported API as actually built), how to run its tests or preview, deviations from the design and why, shims you created, known gaps, and the three things most likely to be wrong. If a status note for your module already exists, a previous run was interrupted: read it and the existing files, then continue rather than restart.
