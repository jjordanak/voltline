# Voltline — 04 Art direction, rendering, camera, UI look, audio direction, performance

Domain design, v1. Deepens `00-concept.md`; does not replace it. Owner domain: `src/render/*`, `src/audio/*`, and the **look** (tokens, layout, wireframes) of `src/ui/*`. Reads `01-gameplay.md` (track tables, snapshot, events) and `02-progression.md` (roster, cosmetics ids, screens that must exist) as given.

Every number here is a shipped default. Items marked **(stretch)** can be cut without touching anything else. Shader formulas are written as maths or GLSL-like expressions; they are specification, not code to paste.

Precedence: `01` wins on anything the sim does; `02` wins on what exists in the catalog and what it costs; this document wins on how anything looks, sounds, is framed, and on the frame budget.

---

## 0. Decisions at a glance

| Topic | Decision | Why (one line) |
|---|---|---|
| World concept | Every venue is **a 1:32 toy raceway laid out in a real place** (workbench, arcade floor, rooftop, canyon ledge, ice cave). World units stay full-scale-equivalent; household objects are drawn 32× real size | One rule explains every prop size and makes the "miniature" read instantly |
| Renderer | Three.js 0.187 `WebGLRenderer`, WebGL2 only, linear HDR scene target (RGBA16F), tone mapping in our own final pass | Bloom on real emissive values; one place owns the picture |
| Post chain | **Custom, 3 stages**: bright-prefilter + dual-filter bloom, then one final composite (tilt-shift, bloom add, boost treatment, ACES, grade, vignette, dither). The vendored `EffectComposer`/`UnrealBloomPass` are **not** used in the shipped game | Split-screen viewports, resolution scaling and tier dropping need direct control; about half the texture taps of UnrealBloom |
| Real lights | 1 directional + 1 hemisphere. No point lights, **no shadow maps** | Mobile fill-rate; everything else is faked (below) |
| Fake lighting | "Light pools" (≤ 6 Gaussian spots as uniforms shared by all materials), car shadows / underglow / headlight pools / brake pools drawn **inside the road shader** from a per-car uniform array | Zero extra draw calls, correct on bridges |
| Glossy track | Road is one custom shader: env-cube reflection with Fresnel + analytic reflection of the barrier neon + a quarter-res **mirrored-proxy reflection buffer** for cars | The screenshot look, for ~8 extra draw calls |
| Track mesh | Built once from the 1 m tables, decimated to ≤ 1,200 cross-sections; all paint (rails, slots, dividers, zones, kerbs, strips, slicks, grid) is procedural in the road shader, driven by one small float texture | ≤ 30k triangles, 13 draw calls for the whole track |
| Cars | 10 silhouettes from one **loft + parts** recipe (section tables in §5), one material and 3 small canvas textures per car, wheels for all cars in one instanced draw | 1 draw call per car body |
| Venues | 5 + a re-lit "Finals Night" variant of the rooftop for `finale`; a full sixth venue is (stretch) | Matches 02's fallback rule |
| Diegetic HUD | Edge/stability is a **halo ring on the road around the player's car**; armed lane change is a chevron on the road and a pulsing target rail. The DOM HUD repeats them small at the top | Eyes stay on the car; the thumb never covers the critical gauge |
| Cameras | Chase camera parameterised by **aspect ratio** (one formula covers portrait, landscape, both split-screen layouts) | No special cases |
| Particles | Two GPU-simulated instanced-quad pools (additive, alpha), closed-form motion from birth time | No per-frame CPU work, and a frame at time `t` is reproducible |
| Quality | 3 tiers × render-scale steps = a 9-step ladder, stepped automatically from measured frame intervals; 60 fps cap | 60 fps on a mid-range phone; battery |
| Audio | All synthesis in Web Audio; per-car motor voices for the player + 3 nearest; generative 5-layer step-sequenced music with a key/tempo per venue | Procedural-only constraint |
| Verification | `?shot=1` family of query flags: fast-forward the sim headless to `t`, render exactly N frames from a fixed camera with render-time derived only from sim time, then set `window.__vl.ready` | Deterministic screenshots under SwiftShader at 100–500 ms per frame |

---

## 1. Scope, conventions, module map

### 1.1 Owns / consumes

| Owns (decided here) | Consumes (decided elsewhere) |
|---|---|
| Everything drawn in WebGL; camera; post; effects | `Track` tables, snapshot, events, `poseAt` (01 §9.7, §15) |
| Palette, type, component look, screen wireframes, HUD layout | Which screens exist and what data they show (02 §15.1), input capture (01 §8) |
| `params` of every cosmetic id | Cosmetic ids, sources, prices (02 §7) |
| Synthesis recipes, mix, music system | Which events/stingers exist (01 §15.4, 02 §15.1) |
| Quality tiers, budgets, the frame governor, debug/shot flags | The fixed-step loop and `MAX_STEPS_PER_FRAME` (01 §1.1) |

### 1.2 Coordinates

- Sim `(x, y, z)` (x east, y north, z up) maps to Three.js `(X, Y, Z) = (x, z, −y)`. Y is up.
- Heading `θ` (CCW from +x): forward `F = (cos θ, 0, −sin θ)`, left `Lh = (−sin θ, 0, −cos θ)`, world up `Yw = (0, 1, 0)`.
- Car model space: **+X forward, +Y up, +Z right**, origin on the road surface under the car centre. `rotation.order = 'YZX'`: yaw about Y, then pitch about Z (`+` = nose up), then roll about X.
- A point at station `s`, lateral `d`: `P = C(s) + Lh·d + Yw·(−d·tanBank)` with `C = (x, z, −y)` from the tables. This is exactly 01 §9.7; render never invents its own banking geometry.
- Road surface normal: `n = normalize(Yw + Lh·tanBank − F·grade)`.
- No recentring: the start line is the world origin. Tracks stay within ±1.3 km, where float32 keeps 0.1 mm.

### 1.3 Time

- `simTime` = `race.time` (seconds since GO, negative in the countdown).
- `renderTime = simTime_prev + alpha·DT·(steps this frame)` i.e. the interpolated sim time. **Every shader `uTime`, every particle clock and every animated prop uses `renderTime`**, never `performance.now()`. Menus (no race) use a menu clock that advances by `min(realDt, 1/30)` and can be pinned by the shot flags (§13).
- Render-side randomness: `mulberry32` instances seeded from `hash32(race seed, purpose string)`. Never `Math.random`, never the sim's PRNG instances.

### 1.4 Module map (indicative names, the split is the contract)

```
src/render/
  renderer.js        WebGLRenderer setup, resize, context loss, frame entry point
  quality.js         tiers, ladder, governor (§12)
  post.js            targets + passes (§7)
  shaders/           GLSL chunks as JS strings: common (fog, pools, hash), road, neon, car patch, sky, particles, final
  geom/              PURE builders, no three import, return typed arrays (Node-testable):
                       trackGeom.js  carGeom.js  wheelGeom.js  propGeom.js  ribbon.js
  track.js           wraps geom into meshes; trackTex; gantry; supports; signs
  cars.js            car instances, atlases (canvas), wheels, ghost material, tumble
  venues/            workshop.js arcade.js rooftop.js canyon.js icecave.js finale.js + scatter.js sky.js
  fx.js              particle pools, ribbons (skid, trail, lane trace), beam, confetti
  cameras.js         chase / far / overhead / trackside / deslot / intro / showroom
  showroom.js        garage scene
  debug.js           query flags, window.__vl (§13)
src/audio/
  engine.js (context, buses, voices)  motor.js  sfx.js  music.js  ambience.js
src/ui/
  theme.css (tokens of §2)  components.css  hud.css   + screen modules (UI engineer)
```

### 1.5 The one render entry point

```
render.frame({ prev, cur, alpha, events, realDt, views })
```

- `prev`, `cur`: the last two snapshots (01 §15.3). `alpha` ∈ [0,1).
- `events`: everything drained since the last rendered frame (01 §15.4), in order.
- `views`: `[ { carId, rect:{x,y,w,h} in CSS px, rotate180:false, camera:"chase" } ]`, one entry in single player, two in Versus.
- Render never writes to the sim, the save, or the DOM (except its own `<canvas>`).

Per car, render interpolates `p` (unwrapped), `d`, `v`, `phi`, `aLong`, `rho`, `edge`, `over`, `stab`, `load`, `draft`, `cu`, `brakeLvl`, `motor` linearly; booleans and enums come from `cur`.

---

## 2. Visual identity

Mood: **a toy you are not supposed to touch, lit like a concert.** Deep blue-black, thin hot lines of light, one acid accent. Nothing is grey: shadows lean blue or violet, highlights lean warm.

### 2.1 Brand and UI palette (CSS custom properties in `theme.css`)

| Token | Hex | Use |
|---|---|---|
| `--vl-ink-0` | `#05070D` | Page background, letterbox, PWA `background_color` and `theme_color` |
| `--vl-ink-1` | `#0A0E1A` | Panels (used at 78 % alpha over 3D, 100 % over nothing) |
| `--vl-ink-2` | `#121829` | Raised cards, list rows |
| `--vl-ink-3` | `#1C2540` | Pressed state, bar tracks, empty pips |
| `--vl-line` | `#2B3760` | 1 px hairlines and borders |
| `--vl-text` | `#F3F6FF` | Primary text (17.6:1 on ink-1) |
| `--vl-text-2` | `#A9B4D0` | Secondary text (9:1) |
| `--vl-text-3` | `#6B7696` | Disabled and captions ≥ 13 px bold only (4.2:1) |
| `--vl-volt` | `#D9FF3A` | **The** accent: primary buttons, the player, "new", Volt medal |
| `--vl-volt-ink` | `#0C1000` | Text on volt |
| `--vl-arc` | `#2DE2FF` | Information, planted grip, links, default rail |
| `--vl-pulse` | `#FF3DAE` | Rivals, opponents' markers, Versus player 2 |
| `--vl-amber` | `#FFAA1F` | The edge zone, warnings |
| `--vl-red` | `#FF4258` | Over the limit, stability, deslot, destructive actions |
| `--vl-green` | `#3DFF9A` | Success, clean lap, gains |
| `--vl-coin` | `#FFC83D` | Coins, gold medal |
| `--vl-violet` | `#9B6CFF` | Ranked, seasons |

Fixed semantic sets (used by UI and by render):

| Set | Values |
|---|---|
| Medals 1–4 | bronze `#D08A4E`, silver `#CBD5E6`, gold `#FFC83D`, volt `#D9FF3A` |
| Class C / B / A / S | `#3DDC97`, `#2DB8FF`, `#B07CFF`, `#FF6A3D` |
| Corner severity 1–5 | `#3DFF9A`, `#B8FF3D`, `#FFD23D`, `#FF8A2A`, `#FF4258` |
| Ranked tier 0–5 (02 working names) | `#D08A4E`, `#CBD5E6`, `#FFC83D`, `#7FE7E0`, `#8FB8FF`, `#D9FF3A` |

Rule: **never colour alone.** Every state that uses one of these colours also has a shape, an icon or a word (severity has its digit, the edge has chevrons, over-limit has hatching, medals have a letter B/S/G/V inside the disc). The "High-contrast cues" setting (§10.13) thickens those shapes and swaps `--vl-amber` for `#FFD23D` and `--vl-green` for `--vl-arc`.

### 2.2 Typography (system fonts only)

| Role | `font-family` stack | Treatment |
|---|---|---|
| Display (titles, numerals, buttons) | `"Avenir Next Condensed", "DIN Condensed", "Bahnschrift", "Roboto Condensed", "sans-serif-condensed", "Arial Narrow", system-ui, sans-serif` | weight 800 (falls back to 700), `font-stretch: condensed`, uppercase, `letter-spacing: 0.04em`, slanted with `transform: skewX(-8deg)` on the label element (not `font-style`, so every platform slants the same) |
| Body | `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` | weight 400 / 600, sentence case |
| Timers and counters | Display stack | each character in its own inline-block cell `0.58em` wide (`:` and `.` cells `0.30em`), so digits never jitter whatever the font |

Scale in "units" (`1u = 1 CSS px` at the 390-wide reference; `--u` is defined in §10.1):

| Token | Size / line | Use |
|---|---|---|
| `display-xl` | 56 / 52 | Position numeral, result position, countdown |
| `display-l` | 34 / 36 | Screen titles, lap time at the line |
| `display-m` | 24 / 26 | Card titles, timer, coins |
| `display-s` | 17 / 20 | Buttons, tabs, HUD labels |
| `body-m` | 15 / 21 | Text |
| `body-s` | 13 / 18 | Secondary text, objective lines |
| `caption` | 11 / 14, uppercase, `0.08em` | Labels above values. Minimum size anywhere |

### 2.3 UI style: "instrument glass"

- **Panels**: `--vl-ink-1` at 78 % alpha, 1 px `--vl-line` border, no rounded corners; instead a **10u chamfer** on the top-right and bottom-left corners (`clip-path: polygon(0 0, calc(100% - 10u) 0, 100% 10u, 100% 100%, 10u 100%, 0 calc(100% - 10u))`). A 2u "rail" in the panel's accent colour runs along the left edge with a `box-shadow: 0 0 12u` glow of the same colour at 60 %. This rail is the UI echo of the slot rail.
- `backdrop-filter: blur(14px)` on panels **only** at quality tier High and never in the race HUD (it forces a full-screen readback on many phones). Elsewhere the alpha rises to 88 %.
- **Primary button**: `--vl-volt` fill, `--vl-volt-ink` label, height 56u, parallelogram via `transform: skewX(-10deg)` on the button box (label counter-skewed to −8° net as above), full width minus 2 × 16u. Pressed: scale 0.97, fill `#F0FF8A`, 80 ms.
- **Secondary button**: transparent, 1.5u `--vl-text-2` border, same shape, height 48u. **Destructive**: border and label `--vl-red`.
- **Tabs**: display-s labels in a row; active tab has a 3u volt underline that slides (160 ms).
- **Pips** (upgrade levels, laps, cells): parallelograms 14u × 8u, gap 3u; filled = accent, empty = `--vl-ink-3`.
- **Bars**: track `--vl-ink-3`, height 6u, fill accent, a brighter 2u "head" at the leading end; a pending change is drawn as a second, 50 %-alpha fill.
- **Icons**: drawn by code as inline SVG on a 24 grid, 2 px round-capped strokes, no fills except state dots. Required set (22): play, pause, back, close, gear, coin, star, star-empty, lock, bolt (boost), lane-left, lane-right, flag, stopwatch, trophy, wrench, palette, sliders, calendar, flame (streak), shield, share.
- **Motion**: screens enter with a 160 ms ease-out `translateX(24u)` + fade, children staggered 30 ms (max 8). Coins and scores count up over 600 ms with an ease-out. `prefers-reduced-motion` or the "Reduce motion" setting removes transforms and keeps 80 ms fades.
- **Focus** (keyboard, desktop): 2u volt outline offset 3u. All controls reachable by Tab; Enter/Space activate; Esc = back.
- Touch targets ≥ 48u × 48u, spaced ≥ 8u.

### 2.4 Logo

A **neon-tube monoline wordmark** built from polylines, so it is identical on every platform and needs no font. Cap height = 1 unit; `x` grows right, `y` up. Glyphs are placed left to right with a gap of 0.28 between glyph boxes, then the whole word is sheared `x' = x + 0.21·y` (12°).

| Glyph | Box width | Polylines (in the glyph box) |
|---|---|---|
| V | 0.70 | `(0,1) (0.35,0) (0.70,1)` |
| O | 0.70 | closed: `(0.15,0) (0.55,0) (0.70,0.15) (0.70,0.85) (0.55,1) (0.15,1) (0,0.85) (0,0.15)` |
| L | 0.50 | `(0,1) (0,0) (0.50,0)` |
| T | 0.60 | `(0,1) (0.60,1)` and `(0.30,1) (0.30,0)` |
| I | 0.00 | `(0,1) (0,0)` |
| N | 0.60 | `(0,0) (0,1) (0.60,0) (0.60,1)` |
| E | 0.50 | `(0.50,1) (0,1) (0,0) (0.50,0)` and `(0,0.5) (0.40,0.5)` |

Word `VOLTLINE` is 6.06 units wide before shear. Under it, at `y = −0.32`, runs **the line**: a straight stroke from `x = −0.4` to `x = 6.5` ending in a filled dot of radius 0.09 (the guide pin).

Stroke width 0.15, round caps and joins. Drawn three times, back to front: glow (width 0.50, colour at 22 % alpha, blurred 0.12), tube (width 0.15, colour), core (width 0.05, `#FFFFFF` at 90 %). Colours: `V` and the line's dot in `--vl-volt`; `OLTLINE` in `--vl-text` with `--vl-arc` glow; the line in `--vl-arc`.

Implementations: inline SVG on the title and loading screens (glow via `feGaussianBlur`; a 2.4 s "power-on" animation strokes the line left to right, then lights the letters with a 2-frame flicker each); a canvas-drawn copy for the gantry board texture and the showroom wall.

Compact mark (small sizes, favicon): the `V` alone over a short piece of the line with the dot.

### 2.5 App icon

Source `icons/icon.svg` (hand-written SVG, counts as code), 512 × 512 user units:

1. Background: square `#05070D` with a radial gradient to `#121829` centred at (30 %, 75 %).
2. Three concentric quarter-arcs centred on the bottom-left corner (0, 512), from 8° to 82°, radii 235, 310, 385, stroke width 26, round caps, colours `#2DE2FF`, `#FF3DAE`, `#D9FF3A` (outer). Each is drawn twice: a 60-wide copy at 25 % alpha blurred 14 (glow) under the solid stroke, and a 6-wide white core at 70 % on top.
3. On the outer arc at 45°: a car "pill" (rounded rect 78 × 40, radius 14, white, rotated to the tangent) with a comet tail: the 30° of arc behind it overdrawn in white fading from 80 % to 0 %.
4. Four spark dots (radius 5–8, `#FFC83D`) fanning outward from the pill.

Exports committed to `icons/`: `icon-192.png`, `icon-512.png`, `maskable-512.png` (same art scaled to 80 % on a full-bleed `#05070D` square), `apple-touch-180.png`, `favicon.svg` (compact mark). They are rendered from the SVG with the screenshot harness (a `tools/` script), not drawn by hand.

---

## 3. Rendering architecture

### 3.1 Renderer setup

| Setting | Value |
|---|---|
| Context | WebGL2 required. No WebGL2 → static message screen "Voltline needs WebGL 2" with the logo; no fallback renderer |
| `WebGLRenderer` options | `{ antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false }` (the default framebuffer only ever receives the final full-screen triangle) |
| Colour | `outputColorSpace = SRGBColorSpace`, `toneMapping = NoToneMapping` (the final pass tone-maps and encodes, §7.4). Albedo canvas textures `colorSpace = SRGBColorSpace`; data textures linear |
| Canvas backbuffer | `cssSize × min(devicePixelRatio, tier DPR cap)`; changed only on resize/orientation/tier change |
| Scene target `rtScene` | `backbuffer × renderScale`, `RGBA16F` (`HalfFloatType`), depth 24, MSAA per tier (§12.2) |
| HDR support test | needs `EXT_color_buffer_float` or `EXT_color_buffer_half_float`. If neither: **LDR fallback**: all targets `RGBA8`, emissive output clamped to 1.0, bloom threshold 0.72 / knee 0.20, tier locked to Low |
| Sorting | default. Sky `renderOrder −100`, road `−10`, transparent FX use explicit `renderOrder` (§8.1) |
| Frustum culling | off for the track meshes and instanced meshes (one bounding volume each is useless); on for cars and landmark parts |

### 3.2 Materials (the complete list; no other material may be introduced without a budget review)

| Id | Three type | Used by | Notes |
|---|---|---|---|
| `M_ROAD` | `ShaderMaterial` | road ribbon | §4.4. Unlit + analytic terms. Writes HDR |
| `M_BODY` | `MeshLambertMaterial`, `vertexColors`, patched with pools + fog | deck sides, barriers, supports, gantry frame, sign backs | one instance per race |
| `M_NEON` | `ShaderMaterial` (unlit: `vertexColor × uGain`, fog) | barrier neon, marker caps, sign faces, gantry lamps, prop emissives, girder lights | `uGain` 1.0 normally; HDR colours are baked in vertex colours / instance colours |
| `M_CAR` | `MeshStandardMaterial` patched (§5.6) | one per car | 3 maps: albedo 512², ORM 256², light-mask 256² |
| `M_WHEEL` | `MeshStandardMaterial` | one `InstancedMesh` for all wheels | atlas 256 × 256 |
| `M_HOLO` | `ShaderMaterial`, additive, no depth write | ghosts (re-slot ghost, Time Attack ghosts), beam-in | Fresnel hologram, §5.8 |
| `M_PROP` | `MeshLambertMaterial`, `vertexColors`, patched with pools | all venue props (instanced) | one instance per venue |
| `M_GROUND` | `ShaderMaterial` | venue ground | tiling canvas texture × pools, distance fade to fog |
| `M_SKY` | `ShaderMaterial`, `depthWrite: false`, `fog: false` | sky dome | gradient + stars + per-venue extras |
| `M_CONE` | `ShaderMaterial`, additive, no depth write | light cones, shafts, searchlights, re-slot beam | view-angle fade |
| `M_PART_ADD`, `M_PART_ALPHA` | `ShaderMaterial` | particle pools | §8.2 |
| `M_RIBBON` | `ShaderMaterial`, additive | boost trails, lane traces | vertex alpha, age fade in shader |
| `M_SKID` | `ShaderMaterial`, normal blend, `polygonOffset −2` | skid marks, ground shadow ribbon | age fade in shader |

### 3.3 Shared GLSL chunks (`shaders/common`)

**Fog** — the same exponential-squared fog in every material, custom or patched: `f = 1 − exp(−(uFogDensity · viewDepth)²)`; `rgb = mix(rgb, uFogColor, f)`. Additive materials multiply their output by `(1 − f)` instead. The scene uses `THREE.FogExp2` with the venue's values so stock materials match.

**Light pools** — the substitute for point lights. Up to 6 pools, uniforms `uPoolPos[6]` (xyz), `uPoolCol[6]` (rgb, HDR, already multiplied by intensity), `uPoolR[6]` (radius, m):

```
pools(P) = Σ_i  uPoolCol[i] · exp( −|P.xz − uPoolPos[i].xz|² / uPoolR[i]² ) · clamp(1 − (P.y − uPoolPos[i].y) / 60, 0, 1)
```

Slots 0–3 belong to the venue (§6), slot 4 to the start gantry (red, then green, §4.9), slot 5 is dynamic (boost flash, re-slot beam, finish flash; the most recent wins). Pools are added to the diffuse irradiance of `M_ROAD`, `M_GROUND`, `M_BODY`, `M_PROP`, `M_CAR` and tint `M_PART_ALPHA`. Patches go in with `onBeforeCompile`: declare the uniforms and add `pools(vWorldPosition)` to `irradiance` right after `#include <lights_fragment_begin>` (Standard) / to `reflectedLight.indirectDiffuse` (Lambert).

**Hash / noise** — `hash12`, `hash22` (integer-style sine-free hashes), `vnoise(p)` (value noise, 2 octaves max). No texture-based noise.

### 3.4 Real lights and environment

- `HemisphereLight(venue.hemi.sky, venue.hemi.ground, venue.hemi.intensity)` and `DirectionalLight(venue.key.color, venue.key.intensity)` aimed along `venue.key.dir`. Nothing else in `scene.lights`.
- **Venue environment cube**: after the venue and track are built (no cars, no particles), a `CubeCamera` at the track bounding-box centre, 6 m above the highest deck point, renders once into a `WebGLCubeRenderTarget(128, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter })`. It is assigned to `scene.environment` (Three converts it to PMREM for `M_CAR`/`M_WHEEL`) and passed raw to `M_ROAD` as `uEnv`. Re-rendered only on venue rebuild and context restore. Low tier: 64².
- Showroom has its own cube (§9.9).

### 3.5 Frame order (render side)

1. Interpolate car states; compute poses (§5.9).
2. Apply events: spawn FX, trigger camera reactions, forward to audio (`audio.frame`).
3. Update cameras per view (§9).
4. Update dynamic geometry (skid, trails, lane traces), instance matrices (wheels), uniform arrays (`uCar[]`, pools, halo, arm).
5. If reflections are on: render the mirrored proxies to `rtRefl` (§4.5).
6. For each view: set viewport + scissor on `rtScene`, render the scene.
7. Post chain (§7) to the canvas.
8. Governor sample (§12.3); update `window.__vl.info`.

No allocation inside steps 1–8: all vectors, matrices and arrays are created at load.

---

## 4. The track

Built once per race by `geom/trackGeom.js` (pure) and `track.js`. Inputs: the compiled `Track` (01 §9.7) and the venue style. Build budget: ≤ 40 ms on a mid phone for a 1,750 m track.

### 4.1 Dimensions (render adds an apron; the sim deck is unchanged)

| Name | Value | Meaning |
|---|---|---|
| `W` | `(lanes − 1)/2 · 3.0 + 2.0` | sim deck half-width: 3.5 / 5.0 / 6.5 m |
| `WR` | `W + 0.5` | rendered road half-width (0.5 m apron so a tail at 30° slide does not cut the wall) |
| `WB` | `WR + 0.30` | outer face of the barrier |
| Deck thickness `TD` | 0.35 m; 1.10 m inside `bridges[].upper` ± 10 m, blended over 6 m | the bridge girder |
| `groundY` | `min(z) − 0.40` | venue ground plane; a track at z = 0 sits on the ground on its 0.35 m deck |
| Barrier height `hb(s, side)` | 0.55 m on the **outside** of any corner (`abs(kPhys) > 1/80`) and on both sides wherever `z − (groundY + 0.40) > 0.5`; else a 0.18 m lip. Smoothed with a 6 m moving average | tall wall = outside of a corner: a readable cue |
| Slot | 0.10 m dark groove on the lane centre | |
| Rail braids | two strips 0.13 m wide, centred ±0.115 m from the lane centre | the glowing rails |

Everything stays inside `W + 2 m` of the centreline, as 01 §9.5 requires for bridge clearance.

### 4.2 Cross-section list (decimation)

Walk the 1 m tables once and keep sample `i` when **any** holds since the last kept sample: accumulated `|Δheading| ≥ 3°`; accumulated `|Δgrade| ≥ 0.012`; accumulated `|Δatan(tanBank)| ≥ 1.5°`; distance ≥ 8 m; `kGeom[i] ≠ kGeom[i−1]` (piece joint); `i` is the first or last sample of a zone, feature, bridge range or of the start line. Sample 0 is always kept and repeated at the end with `v = L` so UVs close.

Result: 350–700 cross-sections for shipped layouts. Hard cap 1,200: if exceeded, rebuild with 4.5° / 0.018 / 2.2° / 10 m.

### 4.3 Meshes built from the cross-sections

| Mesh | Vertices per cross-section | Material | Triangles at 600 sections |
|---|---|---|---|
| **Road** | 2: `d = +WR`, `d = −WR`. Attributes: `position`, `normal`, `uv = (d, s)` in metres | `M_ROAD` | 1,200 |
| **Body** (both sides + underside) | per side 3 face strips with split vertices: inner wall `(WR, 0)→(WR+0.05, hb)`, cap `(WR+0.05, hb)→(WB, hb)`, outer wall `(WB, hb)→(WB, −TD)`; plus underside `(+WB, −TD)→(−WB, −TD)`. 14 vertices. Vertex colours: wall = `venue.barrier`, cap = wall × 0.6, underside = wall × 0.25 | `M_BODY` | 8,400 |
| **Neon** | per side 2 strips: on the inner wall from `hb − 0.09` to `hb − 0.01`, and on the cap from `WR + 0.05` to `WR + 0.13` (lifted 5 mm). 8 vertices per side. Vertex colour = side colour × 2.6 (HDR) | `M_NEON` | 4,800 |
| **Ground shadow** | 4 across at `y = groundY + 0.02`: `d = ±(WR + 1.5)` alpha 0, `d = ±(WR − 0.5)` alpha `0.5 · clamp(1 − h/14, 0.3, 1)` with `h` = deck height above ground | `M_SKID` (black) | 3,600 |

(lateral positions are `d`, heights are relative to the road surface at that `d`, i.e. they follow the bank.)

Neon colour by side: left `venue.neonL`, right `venue.neonR`. Baked override: on the **outside** wall of a corner with severity ≥ 4, the first 20 m of the corner blend to `#FF4258 × 3.0` and back (a static red warning).

Track total: ≤ 18k triangles at 600 sections, ≤ 36k at the cap. One draw call each.

### 4.4 The road shader `M_ROAD`

One fragment shader paints everything that lies on the deck. Inputs per fragment: `d` (m, left positive), `s` (m), world position, normal, view vector.

**Data texture `uTrackTex`** — `RGBA32F`, `NEAREST`, no mipmaps. Cell `(i, row)` describes station `i` (1 m). If `N > 2048` the table wraps: column `i mod 2048`, row block `floor(i / 2048)`. Rows:

| Row | R | G | B | A |
|---|---|---|---|---|
| `lane` (0 … lanes−1) | feature type: 0 none, 1 charge strip, 2 slick, 3 grid box | feature start station (m) | feature end station (m) | per-feature random 0–1 |
| `lanes` | 1 inside a lane-change zone | zone `s0` | zone `s1` | — |
| `lanes + 1` | kerb on the left edge (0/1) | kerb on the right edge (0/1) | corner severity here (0–5) | under-bridge shade 0–1 (1 = open sky; 0.55 inside `bridges[].lower`, 6 m ramps) |

Kerb rule: the **inside** edge of every corner with `abs(kPhys) > 1/80`, extended 6 m before and after; plus the outside edge for 12 m after the corner ends. Grid boxes: stations `gridS ± 2.3 m` in the slot's lane.

**Uniform car array** (8 entries: 6 slotted cars + 2 ghosts; unused entries have `active = 0`):

```
uCarA[i] = ( s, d, phi (rad), active )          // from the interpolated state; active = 0 while deslotted
uCarB[i] = ( v / vTop, brakeLvl, boosting?1:0, kind )   // kind 0 car, 1 ghost
uCarCol[i] = rail-glow colour (linear RGB, §5.7)
```

For a fragment and car `i`: `Δs = mod(s − s_i + L/2, L) − L/2` (skip if `abs(Δs) > 22`), `Δd = d − d_i`, then rotate `(Δs, Δd)` by `−phi` about the guide `(+1.4, 0)` to get car-local `(a, b)` (`a` forward, `b` left). Low tier evaluates only the 3 entries nearest the view's car.

**Layers, in order** (`alb` = albedo, `em` = emissive, both linear):

1. **Base**: `alb = venue.road.albedo · (0.92 + 0.16·vnoise(vec2(d·3, s·0.7)))`. A "rubbered" band: `alb *= 1 − 0.25·smoothstep(0.75, 0.25, |d − laneCentre|)` for the nearest lane. Roughness `r = venue.road.rough + 0.10·vnoise(vec2(d·9, s·9))`.
2. **Lane dividers** at `d = laneOffset ± 1.5` between lanes and at `d = ±(W − 0.6)` as edge lines: width 0.08 m, anti-aliased with `fwidth(d)`. Outside zones: solid, `alb += 0.20`. Inside a zone: dashed 2 m on / 2 m off, `em += vec3(0.75, 0.95, 1.0) · 0.9`; in the **last 18 m** of the zone (`s > s1 − 18`, where a change can no longer start) the dashes become 0.6 m on / 1.4 m off and amber `(1.0, 0.67, 0.12) · 0.9`. Zone entry (`s0 … s0 + 3`): a row of double chevrons `‹ ›` centred on each divider, same emissive.
3. **Kerbs**: where row `lanes+1` flags a side, the band `|d| ∈ [W − 0.1, WR − 0.05]` on that side alternates `venue.kerbA` / `venue.kerbB` every 2 m of `s`; the kerbA blocks get `em += kerbA · 0.35`.
4. **Start line**: `s ∈ [0, 3)` (and `(L − 0.2, L)`): chequer of 0.5 m squares, white `0.9` / black `0.02`, across `|d| < W − 0.6`.
5. **Grid boxes** (type 3): a white bracket open to the rear, line width 0.10 m, 2.2 m wide, with the slot number's pips (k+1 small squares) behind it. `alb += 0.6` on the lines.
6. **Charge strip** (type 1), lane band `|d − laneCentre| < 1.2`: chevrons pointing forward, period 3 m, scrolling forward at 12 m/s: `c = fract((s − 12·uTime)/3 − |d − laneCentre|/2.4)`; `em += vec3(0.85, 1.0, 0.23) · 2.2 · smoothstep(0.55, 0.45, c) · edgeFade` plus a constant floor `· 0.25`. `edgeFade` ramps over the first and last 1.5 m. Side border lines 0.06 m, same colour · 3.
7. **Slick patch** (type 2), lane band `|d − laneCentre| < 1.25`, with an irregular inner outline: inside when `1.25 − |d − laneCentre| > 0.18·vnoise(...)` and `min(s − start, end − s) > 0.5·vnoise(...)` (the visual patch never extends outside the sim range). Inside: `alb = venue.slick.albedo`, `r = venue.slick.rough`, optional thin-film tint `alb += venue.slick.irid · (0.5 + 0.5·cos(6.28·(vec3(0, 0.33, 0.67) + 2.5·(1 − N·V) + vnoise)))`. Always, in every venue: a dashed outline 0.06 m wide in `--vl-amber · 1.2` (4 short dashes per metre) so a slick is recognisable whatever the reskin.
8. **Rails**: for each lane, braids at `|d − laneCentre| ∈ [0.05, 0.18]`: `em += uRail[lane] · 1.3`, plus a hot core line 0.03 m wide at the inner edge `· 2.6`. The slot `|d − laneCentre| < 0.05` is `alb = 0.01`, no reflection. Rails are **not** drawn under layers 6 (they stay on top: draw after).
9. **Per-car terms** (loop):
   - Contact shadow: `alb *= 1 − 0.65·E(a/2.3, b/1.15)`, reflections `*= 1 − 0.8·E(...)`, where `E(x, y) = smoothstep(1.25, 0.55, length(vec2(x, y)))`. Not for ghosts.
   - Underglow: `em += uCarCol · 0.55 · (1 + 1.6·boost) · E(a/2.9, b/1.5) · (1 − E(a/2.0, b/0.95))`.
   - Lit rail: on the car's lane braids, `em += uCarCol · 3.2 · g(Δs)` with `g` = 1 for `Δs ∈ [−4, 10]`, falling linearly to 0 at −8 and at +20. Ghosts × 0.3.
   - Headlight pool: for `a ∈ [2.2, 13]`, `|b| < 0.7 + 0.13·a`: `em += vec3(1.0, 0.96, 0.86) · 0.42 · (1 − (a − 2.2)/10.8)² · smoothstep(edge)`. Player × 1.0, others × 0.6.
   - Brake pool: for `a ∈ [−6, −2.1]`, `|b| < 1.1`: `em += vec3(1.0, 0.08, 0.05) · 0.9 · brakeLvl · falloff`.
10. **Halo** (player's car of this view only; uniform `uHalo = (rho, stab, edge, over)`): a ring `2.25 < ρr < 2.45` with `ρr = length(vec2(a + 1.4·0, b))` measured from the car centre in road metres (not rotated by `phi`). Angle `ψ` is 0 at the rear, ±π at the front.
    - **Fill** grows symmetrically from the rear: lit where `|ψ| ≤ π · clamp((rho − 0.5)/0.6, 0.08, 1)` (so it closes at the front exactly at `rho = 1.1`).
    - **Colour and gain**: planted `--vl-arc · 0.7`; edge `mix(--vl-amber, --vl-volt, edge) · (1.6 + 0.6·sin(38·uTime))` with chevron notches every 20°; over `--vl-red · 3.0`, hatched (lit only where `fract(ψ·8/π) < 0.6`) and blinking at 10 Hz.
    - **Stability**: the ring is cut away from the front: unlit where `|ψ| > π · stab`. Below `stab = 1` the remaining ring is drawn red regardless of zone, and a thin (0.05 m) white outline of the full ring stays visible so the missing part reads as "lost".
    - Hidden during the countdown, while deslotted, and in `?hud=0`.
11. **Armed lane change** (uniform `uArm = (dTarget, zoneS0, zoneS1 − 18, on)` and the view car's `(s, d)`): chevrons in the gap between the current and the target lane, `a ∈ [−1, 4]`, pointing at the target, `em += uCarCol · 2.5 · (0.6 + 0.4·sin(12·uTime))`; and the target lane's braids inside the start window pulse `em += uCarCol · 2.0 · (0.5 + 0.5·sin(9·uTime − 0.6·s))` (a wave running toward the driver). On `laneDenied` render sets `on = 2` for 0.35 s: chevrons turn `--vl-red` and blink at 14 Hz.
12. **Brake marker** (optional assist; uniform `uBrakeMark = (s, laneD, on)` supplied by the HUD module, §10.3): a transverse bar 0.25 m long across the lane, `em += --vl-volt · 2.0`, with three 1 m countdown bars at +10, +20, +30 m before it at 40 % gain.
13. **Lighting**: `diffuse = alb · (hemiApprox(n) + pools(P) + key · max(n·L, 0)) · shade` with `hemiApprox = mix(hemi.ground, hemi.sky, 0.5 + 0.5·n.y) · hemi.intensity` and `shade` from row `lanes+1`.
14. **Reflections** (all multiplied by Fresnel `F = 0.05 + 0.95·(1 − n·V)^5`, by `venue.road.env`, by `shade`, and by `(1 − r)`):
    - Environment: `textureLod(uEnv, R', r · 5.0)`, `R' = reflect(−V, n')`, where `n'` is `n` perturbed by `0.03·vnoise` (wet look).
    - **Analytic barrier neon**: express `R'` in the road frame `(Rt, Rn, Rb)` (tangent, normal, left). For each side `σ ∈ {+1, −1}` with wall plane `D = σ·(WR + 0.05)`: `t = (D − d)/Rb` (skip if `t ≤ 0`), `h = t·Rn`, `glow = neonColor[σ] · 2.6 · exp(−((h − hbHere)/(0.10 + 0.35·r·t + 0.02·t))²)`. `hbHere` is 0.55 or 0.18 from the kerb/outside rule (approximated per fragment from the severity and side; exactness is not needed).
    - **Proxy reflections**: `texture(uRefl, gl_FragCoord.xy / uRes + n'.xz·0.004) · 2.0` (§4.5), averaged over 4 taps at ±1.5 texels on High, 1 tap on Medium, absent on Low.
15. `out = diffuse + em + reflections`, then fog. Alpha 1.

Emissive gains above are in scene-linear units where 1.0 = paper white before exposure; bloom starts at 1.0 (§7.2).

### 4.5 Mirrored-proxy reflection buffer

- `rtRefl`: `RGBA8`, ¼ of `rtScene` in each dimension, no depth test needed beyond its own depth buffer.
- Content: for every slotted car within 60 m of the view car, its **LOD1** mesh (§5.5) with `scale.y = −1` in the car's own road frame (so it mirrors about the banked, graded road plane), drawn with the view's camera, material = `M_CAR` of that car with emissive gain ×1.5 and output ×0.5 (stored value = colour / 2). Plus mirrored copies of the gantry lamps and, while it exists, the re-slot beam.
- Cleared to black. Only `M_ROAD` reads it. Occlusion is automatic because only visible road fragments sample it.
- Tiers: High and Medium on; Low off; off in split-screen.

### 4.6 Supports for elevated sections

- Wherever `deckBottom − groundY > 0.8 m` (deckBottom = road z − TD): a support every 12 m of station (stations that are multiples of 12 inside the range, plus one at each end).
- A support is skipped when its footprint centre is within `W_lower + 1.5 m` in plan of any track sample that is ≥ 3 m lower (it would stand on the road below). Skipped spans are what the 1.10 m girder of §4.1 is for.
- Geometry: two columns at `d = ±(W − 0.6)` from `groundY` to the deck bottom, and a cross-beam `0.5 × 0.4 × (2·WB)` directly under the deck. Two `InstancedMesh`es (unit column scaled in Y; unit box), `M_BODY`, instance colour = `venue.support.color`.
- Venue style (`venue.support`): `workshop` square timber blocks 1.2 m, alternate instances yawed 15°, every third column replaced by a paint-tin prop stack; `arcade` chrome cylinders r 0.35 with a `M_NEON` ring (torus r 0.42, tube 0.05) at half height; `rooftop` and `finale` steel box columns 0.5 m with one X-brace (two thin boxes) between the pair; `canyon` timber posts 0.45 m with X-braces and a 4° outward splay; `icecave` hexagonal ice prisms r 0.6 tapering to 0.4, `M_PROP` with emissive tint.
- Girder lights: along both skirts inside each `bridges[].upper` range, one warm emissive quad (0.25 × 0.12 m, `#FFD9A8 × 2.5`) every 4 m, one `InstancedMesh`, `M_NEON`.

### 4.7 Trackside furniture (all instanced, all `M_NEON` or `M_BODY`)

| Item | Rule | Geometry |
|---|---|---|
| **Marker posts** (speed parallax) | every 20 m of station, alternating sides, at `d = ±(WB + 0.4)`; skipped on bridges' lower ranges | box 0.10 × 0.60 × 0.10 (`M_BODY`, dark) with an emissive cap 0.10 × 0.08 (`M_NEON`, side neon colour × 2) |
| **Corner chevron boards** | on the outside wall through the first third of every corner of severity ≥ 2: `clamp(round(angle / 15°), 2, 8)` boards, evenly spaced, at `d = ±(WB + 0.15)`, bottom at `hb + 0.1`, facing oncoming cars (yaw = heading + 180° ∓ 25°) | quad 1.6 × 1.0 m, emissive chevron `›` drawn in the vertex shader of a 2-triangle quad using UVs (no texture), colour = severity colour × 2.2 |
| **Zone gates** | at each zone's `s0` and at `s1 − 18`, on both sides at `d = ±(WB + 0.3)` | post 0.12 × 1.4 m with an emissive arrow head: `s0` shows `‹›` in arc cyan, `s1 − 18` shows `×` in amber |
| **Crest signs** | at the start of each `hazards[type = crest]` | board as the chevron board but showing `∧`, amber |

### 4.8 Lane-change "flipper"

The sim's lane change starts anywhere in the start window and follows the quintic of 01 §5.4, so there is no fixed crossover rail. The switch is shown as:

- **Flipper blade**: a wedge 1.2 m long, 0.25 m wide at the root, 0.06 m high, emissive in the car's rail colour × 3. On `laneStart` it appears at the change's `s0` on the origin lane's slot, yawed 17.4° toward the target lane, scales in over 60 ms, and scales out 200 ms after `laneEnd`. Pool of 12 instances (one `InstancedMesh`, `M_NEON`).
- **Lane trace**: a ribbon 0.30 m wide following `d(u)` over the 18 m, 12 segments, `M_RIBBON`, rail colour × 2.5, revealed with the car's progress `u` and fading over 0.6 s after `laneEnd`. Pool: 8 traces × 12 segments in one mesh.
- An aborted change (`sideRub`) flashes the trace red for 0.25 s.

### 4.9 Start gantry and countdown lights

- Position: station `+4 m` (just past the line, so the grid looks at it), yaw = heading.
- Frame (`M_BODY`): two posts 0.5 × 6.5 × 0.5 m at `d = ±(WB + 0.8)`, a truss beam 0.8 × 0.8 m spanning them at height 6.5 m (top face), four diagonal braces.
- **Light pods**: 3 pods hung under the beam at `d = +2.4, 0, −2.4` (2 lanes: ±1.2 and 0), each a dark box 1.2 × 1.2 × 0.3 with a 2 × 2 grid of lamps (discs r 0.22, facing the grid). 12 lamp instances, `M_NEON`, instance colour set by state:

| Race time | Pod 1 | Pod 2 | Pod 3 | Pool slot 4 |
|---|---|---|---|---|
| before −3.0 s | off (`#200608`) | off | off | off |
| −3.0 … −2.0 | red `#FF2030 × 4` | off | off | red, intensity 0.5, r 24 |
| −2.0 … −1.0 | red | red | off | 0.8 |
| −1.0 … 0 | red | red | red | 1.1 |
| 0 … +1.5 | green `#3DFF9A × 5` | green | green | green 1.6, fading to 0 by +1.5 |
| after | idle `#2DE2FF × 0.6` | idle | idle | off |

  On the player's `finalLap` the pods blink white × 4 at 4 Hz for 2 s; on the player's `finish` they run a chequer pattern (alternate lamps white/off at 6 Hz) for 4 s.
- **Board**: a quad 9 × 1.6 m on the beam facing the grid, canvas texture 512 × 96: the track name in the display face, flanked by the compact logo mark. Emissive × 1.2.
- **Confetti cannons**: the tops of the two posts (§8.7).

### 4.10 Geometry and draw-call summary (track only)

| Part | Draw calls | Triangles (typical / cap) |
|---|---|---|
| Road, body, neon, ground shadow | 4 | 18k / 36k |
| Supports (columns, beams), girder lights | 3 | ≤ 3k |
| Marker posts (2), chevron boards, zone gates + crest signs | 4 | ≤ 2k |
| Gantry frame, lamps, board | 3 | 0.4k |
| Flipper blades | 1 | 0.1k |
| **Total** | **15** | **≤ 24k / 42k** |

---

## 5. Cars

Ten silhouettes (02 §3.2) from one recipe: a **lofted body** described by a table of cross-sections, plus a short list of **parts** from a fixed vocabulary, plus instanced wheels. `geom/carGeom.js` is pure and returns positions, normals, UVs and indices; the same function builds LOD0 and LOD1.

### 5.1 Common rules

- Visual length exactly 4.0 m (`x ∈ [−2, +2]`), maximum width 1.8 m including wheels and parts. The sim's contact box is 4.0 × 1.8, so bumpers touch when the sim says contact.
- Origin on the road under the car centre. The guide is at `x = +1.4`.
- Proportions are deliberately toy-like: roofs 10–15 % taller and wheels 10 % larger than a real car of that type. Cars must be identifiable from **behind and above at 12 m** (the chase camera): each has a unique roofline and a unique tail-light signature.
- Budget per car: LOD0 ≤ 1,500 triangles + wheels; LOD1 ≤ 450 triangles; 1 draw call for the body.

### 5.2 The loft

A section row is `[x, w, yb, ys, yr, wr]` (metres): station, half-width at the widest point, underside height, shoulder (beltline, or bonnet/deck top where there is no cabin), roof height, half-width of the top surface. The ring at a station has 14 vertices: 8 on the right half, mirrored (the two centreline points are shared).

| # | z | y | Name |
|---|---|---|---|
| 0 | 0 | `yb` | keel |
| 1 | `0.80·w` | `yb` | chine |
| 2 | `w` | `yb + 0.30·(ys − yb)` | rocker |
| 3 | `w` | `ys − 0.12·(ys − yb)` | upper side |
| 4 | `0.93·w` | `ys` | shoulder |
| 5 | `wr` | `ys + 0.82·(yr − ys)` | cant rail |
| 6 | `0.62·wr` | `yr` | roof edge |
| 7 | 0 | `yr` | roof centre |

- Consecutive rings are joined with quads. The first and last ring are closed with a fan (rear and front fascia).
- `subdiv` (0, 1 or 2): number of extra rings inserted per span by centripetal Catmull-Rom interpolation of each of the five parameters. Two rows whose `x` differ by ≤ 0.06 form a **hard break** (no interpolation across it).
- `crease` (degrees): vertices are split where adjacent face normals differ by more than this; otherwise normals are averaged. Faceted cars use 15–25, rounded cars 60–70.
- **Face classes** decide the UVs: `paint` faces get projection UVs into the atlas (§5.6); `glass` faces are those between ring points 4→5 for stations inside `sideGlass`, and all faces between points 4→7 on spans listed in `screens`; downward faces (`n.y < −0.6`) are `trim`.

### 5.3 Parts vocabulary

| Type | Parameters | Triangles |
|---|---|---|
| `box` | centre `c`, size `s` (x, y, z), optional `rot` (deg) | 12 |
| `wedge` | as box; the top face falls to zero height at the `+x` or `−x` end (`dir`) | 8 |
| `cyl` | centre, radius, length, axis, 10 segments | 40 |
| `disc` | centre, radius, facing axis, 12 segments (one-sided) | 12 |
| `sph` | centre, radii (x, y, z), 10 × 6 segments | 100 |
| `torus` | centre, major R, tube r, tilt, 20 × 6 | 240 |
| `prism` | polygon in the XY plane, z centre, thickness (fins, end plates) | 2n + 2·(n−2) |
| `seam` | a ribbon following ring point 2 of every section at `y + yOff`, width | 2 per span per side |

Every part has a `mat`: `paint`, `paint2`, `glass`, `trim` (`#101216`, rough 0.6), `chrome`, or a light group `head`, `strip`, `tail` (§5.6). `mirror: true` duplicates it at `−z`. Parts are merged into the body geometry.

### 5.4 The ten cars

Rows are rear to front. Positions of parts are `(x, y, z)`; sizes `(length x, height y, width z)`. `±` in z means `mirror`.

**Nib** (C) — tiny wedge hatchback. `subdiv 1`, `crease 40`.
```
[-2.00, 0.80, 0.34, 0.78, 0.82, 0.62]
[-1.90, 0.86, 0.22, 0.86, 1.30, 0.66]     upright tail
[-1.30, 0.90, 0.18, 0.88, 1.38, 0.68]
[-0.40, 0.90, 0.18, 0.84, 1.40, 0.68]     roof peak
[ 0.30, 0.90, 0.18, 0.78, 1.30, 0.66]
[ 0.95, 0.89, 0.18, 0.72, 0.76, 0.70]     windscreen base
[ 1.55, 0.86, 0.20, 0.62, 0.65, 0.66]
[ 1.92, 0.80, 0.24, 0.52, 0.54, 0.60]
[ 2.00, 0.74, 0.30, 0.46, 0.48, 0.52]
sideGlass [-1.85, 0.95]   screens [[0.30, 0.95], [-2.00, -1.90]]
wheels: r 0.31, width 0.26, x +1.28 / -1.30, track 1.56, style disc5
```
Parts: two oversized round headlights `disc r 0.17` at `(2.00, 0.50, ±0.48)` (`head`) in `cyl r 0.19, len 0.08` chrome bezels; one tail strip `box (−2.01, 0.72, 0)` size `(0.04, 0.07, 1.30)` (`tail`); sill strips `box (0, 0.22, ±0.905)` size `(2.4, 0.04, 0.02)` (`strip`); mirrors `box (0.75, 0.84, ±0.93)` size `(0.12, 0.08, 0.10)` (`paint`).

**Thimble** (C) — bubble-roof micro coupe, narrow body, bulging fenders. `subdiv 2`, `crease 70`.
```
[-2.00, 0.50, 0.40, 0.62, 0.66, 0.40]
[-1.80, 0.66, 0.26, 0.74, 0.80, 0.46]
[-1.30, 0.76, 0.20, 0.80, 1.20, 0.50]
[-0.70, 0.78, 0.18, 0.80, 1.46, 0.54]
[-0.10, 0.78, 0.18, 0.78, 1.52, 0.56]     bubble peak
[ 0.50, 0.78, 0.18, 0.76, 1.40, 0.52]
[ 1.00, 0.76, 0.20, 0.74, 0.98, 0.50]
[ 1.35, 0.72, 0.22, 0.70, 0.73, 0.50]
[ 1.80, 0.62, 0.28, 0.62, 0.65, 0.42]
[ 2.00, 0.46, 0.38, 0.54, 0.56, 0.30]
sideGlass [-1.55, 1.30]   screens [[0.50, 1.35], [-1.80, -1.30]]
wheels: r 0.30, width 0.22, x ±1.22, track 1.50, style disc5
```
Parts: four fenders `sph` radii `(0.52, 0.36, 0.24)` at `(±1.22, 0.36, ±0.72)` (`paint`); single centre tail light `disc r 0.13` at `(−2.02, 0.56, 0)` (`tail`); headlights `disc r 0.10` at `(1.93, 0.56, ±0.36)` (`head`); a roof-edge strip `box (−0.10, 1.535, 0)` size `(0.9, 0.02, 0.06)` (`strip`).

**Ratchet** (C) — boxy mini pickup. `subdiv 0`, `crease 20`.
```
[-2.00, 0.88, 0.30, 0.86, 0.88, 0.84]     tailgate
[-1.95, 0.90, 0.28, 0.88, 0.90, 0.86]
[-0.45, 0.90, 0.28, 0.88, 0.90, 0.86]     bed
[-0.40, 0.90, 0.28, 0.90, 1.50, 0.80]     cab back wall (hard break)
[ 0.45, 0.90, 0.28, 0.90, 1.52, 0.80]
[ 0.80, 0.90, 0.28, 0.90, 0.94, 0.82]     upright windscreen
[ 1.85, 0.90, 0.30, 0.86, 0.90, 0.82]     flat bonnet
[ 2.00, 0.88, 0.34, 0.78, 0.80, 0.80]
sideGlass [-0.35, 0.80]   screens [[0.45, 0.80], [-0.45, -0.40]]
wheels: r 0.36, width 0.30, x ±1.25, track 1.50, style steel8
```
Parts: bed floor painted `trim` in the atlas top view for `x ∈ [−1.9, −0.5]`, `|z| < 0.78` with five rib lines; roof light bar `box (0.30, 1.59, 0)` size `(0.14, 0.10, 0.90)` (`trim`) carrying four `disc r 0.09` at `(0.38, 1.59, ±0.14 and ±0.38)` (`head`); square headlights `box (2.01, 0.66, ±0.62)` size `(0.04, 0.16, 0.22)` (`head`); vertical tail lights `box (−2.01, 0.62, ±0.80)` size `(0.04, 0.30, 0.10)` (`tail`); bumper `box (2.03, 0.42, 0)` size `(0.10, 0.16, 1.70)` (`trim`); bed-rail strips `box (−1.20, 0.905, ±0.87)` size `(1.4, 0.02, 0.04)` (`strip`).

**Skitter** (B) — short-wheelbase rally hatch. `subdiv 1`, `crease 30`.
```
[-2.00, 0.80, 0.32, 0.80, 0.84, 0.64]
[-1.90, 0.84, 0.22, 0.86, 1.22, 0.66]
[-1.20, 0.84, 0.18, 0.86, 1.34, 0.68]
[-0.30, 0.84, 0.18, 0.82, 1.36, 0.68]
[ 0.35, 0.84, 0.18, 0.78, 1.26, 0.66]
[ 0.95, 0.84, 0.18, 0.74, 0.78, 0.70]
[ 1.60, 0.84, 0.20, 0.68, 0.71, 0.68]
[ 1.95, 0.82, 0.24, 0.60, 0.62, 0.64]
[ 2.00, 0.78, 0.30, 0.52, 0.54, 0.60]
sideGlass [-1.85, 0.95]   screens [[0.35, 0.95], [-2.00, -1.90]]
wheels: r 0.33, width 0.26, x ±1.15, track 1.52, style rally6
```
Parts: box arches `box (±1.15, 0.60, ±0.87)` size `(0.84, 0.26, 0.08)` (`paint2`); roof scoop `wedge (0.20, 1.41, 0)` size `(0.36, 0.10, 0.30)` dir `−x` (`trim`); spoiler `box (−1.93, 1.32, 0)` size `(0.20, 0.05, 1.50)` (`paint2`) on two `box` stands `(−1.90, 1.27, ±0.55)` size `(0.06, 0.08, 0.04)`; four rally lights `cyl r 0.11, len 0.10, axis x` at `(1.80, 0.80, ±0.16 and ±0.42)` (`trim`) with `disc r 0.10` faces (`head`); tail lights `box (−2.01, 0.70, ±0.64)` size `(0.04, 0.12, 0.18)` (`tail`); mud flaps `box (−1.52, 0.22, ±0.80)` size `(0.03, 0.22, 0.24)` (`trim`); roof strip as Thimble's at `y 1.375` (`strip`).

**Filament** (B) — long-bonnet fastback GT. `subdiv 2`, `crease 45`.
```
[-2.00, 0.82, 0.34, 0.74, 0.77, 0.66]
[-1.85, 0.88, 0.22, 0.80, 0.84, 0.66]
[-1.10, 0.90, 0.17, 0.80, 1.04, 0.60]     fastback
[-0.45, 0.90, 0.16, 0.78, 1.16, 0.60]     roof peak, set back
[ 0.10, 0.90, 0.16, 0.76, 1.10, 0.60]
[ 0.60, 0.90, 0.16, 0.74, 0.78, 0.66]
[ 1.40, 0.88, 0.17, 0.68, 0.71, 0.64]     long bonnet
[ 1.90, 0.84, 0.20, 0.58, 0.60, 0.60]
[ 2.00, 0.78, 0.28, 0.48, 0.50, 0.54]
sideGlass [-1.20, 0.60]   screens [[0.10, 0.60], [-1.85, -0.45]]
wheels: r 0.34, width 0.28, x +1.30 / -1.20, track 1.54, style turbine10
```
Parts: front light blade `box (2.01, 0.50, 0)` size `(0.03, 0.035, 1.50)` (`head`); rear light blade `box (−2.01, 0.72, 0)` size `(0.03, 0.035, 1.56)` (`tail`); ducktail `box (−1.95, 0.86, 0)` size `(0.10, 0.03, 1.40)` (`paint`); sill strips as Nib (`strip`).

**Anvil** (B) — wide slab-sided muscle coupe. `subdiv 0`, `crease 25`.
```
[-2.00, 0.90, 0.32, 0.80, 0.83, 0.82]
[-1.90, 0.90, 0.24, 0.84, 0.87, 0.82]
[-1.15, 0.90, 0.20, 0.84, 0.88, 0.80]     boot deck
[-0.85, 0.90, 0.20, 0.84, 1.16, 0.66]
[-0.20, 0.90, 0.20, 0.82, 1.22, 0.66]     chopped roof
[ 0.25, 0.90, 0.20, 0.82, 1.18, 0.66]
[ 0.65, 0.90, 0.20, 0.82, 0.86, 0.74]
[ 1.85, 0.90, 0.22, 0.80, 0.83, 0.78]     long high bonnet
[ 2.00, 0.90, 0.30, 0.72, 0.74, 0.80]
sideGlass [-0.85, 0.65]   screens [[0.25, 0.65], [-1.15, -0.85]]
wheels: r 0.34 front / 0.38 rear, width 0.32, x +1.28 / -1.22, track 1.48, style deepdish5
```
Parts: bonnet intake `box (1.15, 0.92, 0)` size `(0.70, 0.14, 0.46)` (`trim`) with a slit `box (1.51, 0.92, 0)` size `(0.02, 0.05, 0.36)` (`strip`); quad tail lights `box (−2.01, 0.66, ±0.34 and ±0.64)` size `(0.04, 0.14, 0.20)` (`tail`); quad headlights `box (2.01, 0.62, ±0.50 and ±0.72)` size `(0.04, 0.10, 0.14)` (`head`); side pipes `cyl r 0.05, len 0.6, axis x` at `(−0.40, 0.16, ±0.86)` (`chrome`); squared arch lips painted `trim` in the side views (rectangles 0.95 × 0.10 above each wheel).

**Glint** (A) — low wedge supercar, cab-forward, folded flat surfaces. `subdiv 0`, `crease 15`.
```
[-2.00, 0.88, 0.30, 0.74, 0.76, 0.80]
[-1.80, 0.90, 0.18, 0.78, 0.80, 0.78]
[-0.90, 0.90, 0.14, 0.74, 0.92, 0.60]
[-0.20, 0.90, 0.13, 0.68, 1.06, 0.56]     roof peak
[ 0.35, 0.90, 0.13, 0.62, 1.00, 0.54]
[ 1.10, 0.88, 0.13, 0.52, 0.55, 0.62]     windscreen base, far forward
[ 1.70, 0.86, 0.14, 0.40, 0.42, 0.66]
[ 2.00, 0.82, 0.18, 0.30, 0.31, 0.70]     knife-edge nose
sideGlass [-0.20, 1.10]   screens [[0.35, 1.10], [-0.90, -0.20]]
wheels: r 0.32 front / 0.35 rear, width 0.30, x +1.22 / -1.25, track 1.52, style blade7
```
Parts: vertical tail slits `box (−2.01, 0.52, ±0.74)` size `(0.04, 0.34, 0.04)` (`tail`); front slit pairs `box (2.01, 0.245, ±0.62 and ±0.72)` size `(0.03, 0.12, 0.04)` (`head`); side intakes `wedge (−0.55, 0.45, ±0.905)` size `(0.60, 0.22, 0.03)` dir `+x` (`trim`); four diffuser fins `box (−1.92, 0.24, ±0.20 and ±0.50)` size `(0.30, 0.14, 0.03)` (`trim`); spine strip `box (−1.35, 0.93, 0)` size `(0.9, 0.02, 0.05)` rot z 8° (`strip`).

**Cathode** (A) — closed-cockpit endurance prototype: two lofts. `subdiv 1`, `crease 40`.
```
main body
[-2.00, 0.90, 0.24, 0.62, 0.64, 0.86]
[-1.70, 0.90, 0.14, 0.66, 0.68, 0.86]
[-0.60, 0.90, 0.12, 0.60, 0.62, 0.84]
[ 0.40, 0.90, 0.12, 0.50, 0.52, 0.82]
[ 1.30, 0.90, 0.12, 0.46, 0.48, 0.80]
[ 1.85, 0.88, 0.13, 0.36, 0.38, 0.78]
[ 2.00, 0.84, 0.16, 0.26, 0.27, 0.74]
canopy (second loft)
[-1.50, 0.10, 0.60, 0.70, 0.74, 0.06]
[-0.60, 0.34, 0.58, 0.86, 1.02, 0.20]
[ 0.00, 0.42, 0.50, 0.84, 1.08, 0.26]
[ 0.55, 0.40, 0.48, 0.72, 0.94, 0.24]
[ 1.05, 0.26, 0.46, 0.52, 0.56, 0.16]
canopy sideGlass [-0.30, 1.05]   screens [[0.00, 1.05]]
wheels: r 0.34, width 0.30, x +1.25 / -1.20, track 1.50 front / 1.36 rear (rear wheels sit inside the body sides), style aero
```
Parts: front fender pods `sph` radii `(0.62, 0.20, 0.20)` at `(1.25, 0.50, ±0.70)` (`paint`); dorsal fin `prism [(−0.35, 0.68), (−0.35, 1.00), (−1.85, 1.02), (−1.85, 0.68)]`, thickness 0.03 (`paint2`); rear wing `box (−1.85, 1.00, 0)` size `(0.30, 0.03, 1.78)` (`paint2`) with end plates `box (−1.85, 0.83, ±0.88)` size `(0.36, 0.38, 0.03)`; rear **U** signature: `box (−2.01, 0.34, 0)` size `(0.03, 0.03, 1.50)` and `box (−2.01, 0.48, ±0.75)` size `(0.03, 0.28, 0.03)` (`tail`); front U on each pod: `box (1.86, 0.46, ±0.62)`, `(1.86, 0.46, ±0.78)` size `(0.03, 0.14, 0.03)` and `box (1.86, 0.40, ±0.70)` size `(0.03, 0.03, 0.16)` (`head`); fin-edge strip `box (−1.10, 1.02, 0)` size `(1.5, 0.02, 0.04)` (`strip`).

**Arclight** (S) — open-wheel single-seater. `subdiv 1`, `crease 35`.
```
fuselage
[-2.00, 0.16, 0.30, 0.50, 0.52, 0.12]
[-1.50, 0.30, 0.16, 0.66, 0.70, 0.18]
[-0.80, 0.42, 0.12, 0.70, 0.96, 0.14]     airbox
[-0.30, 0.46, 0.12, 0.62, 0.66, 0.30]     cockpit rear
[ 0.30, 0.42, 0.12, 0.56, 0.58, 0.28]     cockpit front
[ 1.00, 0.26, 0.14, 0.46, 0.48, 0.18]
[ 1.70, 0.14, 0.18, 0.34, 0.35, 0.10]
[ 2.00, 0.08, 0.20, 0.26, 0.27, 0.05]
no glass
wheels: r 0.33 front / 0.36 rear, width 0.30 front / 0.38 rear, x +1.25 / -1.30, track 1.50 front / 1.42 rear, style slick (emissive rim ring)
```
Parts: sidepods `wedge (−0.55, 0.32, ±0.62)` size `(1.30, 0.34, 0.36)` dir `−x` (`paint`); floor `box (−0.30, 0.12, 0)` size `(2.6, 0.04, 1.50)` (`trim`); front wing `box (1.80, 0.16, 0)` size `(0.42, 0.04, 1.76)` (`paint2`), flap `box (1.72, 0.22, 0)` size `(0.22, 0.03, 1.70)` rot z −12° and end plates `box (1.80, 0.22, ±0.88)` size `(0.42, 0.20, 0.03)`; rear wing main plane `box (−1.80, 1.05, 0)` size `(0.36, 0.04, 1.30)`, upper element `box (−1.92, 1.16, 0)` size `(0.20, 0.03, 1.30)` (`paint2`), end plates `box (−1.84, 0.87, ±0.66)` size `(0.50, 0.62, 0.03)` (`paint`), pylon `box (−1.75, 0.80, 0)` size `(0.08, 0.50, 0.06)` (`trim`); **halo** `torus` R 0.36, r 0.035, centre `(0.00, 0.84, 0)`, tilted 8° nose-down (`strip`) with a strut `box (0.36, 0.72, 0)` size `(0.04, 0.24, 0.04)` (`trim`); exposed guide blade `box (1.40, 0.07, 0)` size `(0.50, 0.14, 0.03)` (`trim`) with a glow `box (1.40, 0.02, 0)` size `(0.30, 0.02, 0.05)` (`strip`); helmet `sph r 0.14` at `(−0.05, 0.70, 0)` (`paint2`); eight wishbones `box` 0.03 × 0.03 from the fuselage side to each wheel centre (`trim`); rain light `box (−2.02, 0.40, 0)` size `(0.04, 0.12, 0.08)` (`tail`); nose-tip lights `disc r 0.04` at `(2.00, 0.24, ±0.05)` (`head`).

**Nullpoint** (S) — teardrop hypercar, enclosed wheels. `subdiv 2`, `crease 70`.
```
[-2.00, 0.22, 0.36, 0.52, 0.54, 0.14]     tail point
[-1.60, 0.48, 0.24, 0.62, 0.66, 0.28]
[-1.00, 0.74, 0.16, 0.70, 0.86, 0.40]
[-0.30, 0.88, 0.13, 0.72, 1.06, 0.50]
[ 0.30, 0.90, 0.12, 0.68, 1.06, 0.52]
[ 0.95, 0.90, 0.12, 0.58, 0.72, 0.56]
[ 1.50, 0.86, 0.13, 0.48, 0.52, 0.58]
[ 1.90, 0.72, 0.16, 0.38, 0.40, 0.48]
[ 2.00, 0.56, 0.22, 0.32, 0.33, 0.36]
sideGlass [-0.90, 0.95]   screens [[0.30, 1.50], [-1.00, -0.30]]
wheels: r 0.33, width 0.28, x ±1.20, track 1.30 (hidden inside the body; only the bottom 0.12 m shows)
```
Parts: **glowing seam** `seam` at `yOff +0.06`, width 0.035, all the way round (`strip`); tail blade `box (−2.02, 0.44, 0)` size `(0.03, 0.16, 0.20)` (`tail`); headlight slits `box (1.97, 0.40, ±0.34)` size `(0.03, 0.025, 0.30)` (`head`); dorsal ridge `box (−1.25, 0.80, 0)` size `(1.3, 0.03, 0.04)` rot z 9° (`paint2`).

Tail-light signatures at a glance (what the chase camera sees): Nib one wide bar; Thimble one dot; Ratchet two tall bars at the corners; Skitter two small squares + spoiler; Filament one hair-thin full-width blade; Anvil four squares; Glint two tall slits; Cathode a wide U; Arclight one centre block under a tall wing; Nullpoint one vertical blade on a point.

### 5.5 Level of detail

| LOD | Built how | Used for |
|---|---|---|
| LOD0 | as specified | every slotted car, the showroom, the tumble |
| LOD1 | `subdiv 0`; ring reduced to 8 vertices (points 0, 2, 4, 5, 7 and mirrors); parts with volume < 0.02 m³ dropped except light groups | the reflection buffer (§4.5), all holograms (re-slot ghosts, Time Attack ghosts) |

There is no distance LOD: six LOD0 cars are ≤ 9k triangles. Wheels have a single LOD.

### 5.6 Car material, atlas and light groups

**Atlas layout** (albedo 512 × 512; ORM and light-mask use the same layout at 256 × 256):

| Region | Pixels (x0, y0)–(x1, y1) | Maps |
|---|---|---|
| Top view | (0, 0)–(512, 192) | car `x ∈ [−2.1, 2.1]` → u, `z ∈ [−1, 1]` → v |
| Left side | (0, 192)–(512, 320) | `x` → u, `y ∈ [0, 1.7]` → v |
| Right side | (0, 320)–(512, 448) | same, not mirrored (numbers read correctly) |
| Front, rear | (0, 448)–(128, 512), (128, 448)–(256, 512) | `z` → u, `y` → v |
| Swatches | (256, 448)–(512, 512), eight 32 × 64 cells | flat colours: paint, paint2, glass, trim, chrome, head, strip, tail |

Projection per `paint` face by its normal: `n.y ≥ 0.6` → top; else `|n.x| > |n.z|` → front or rear; else left (`n.z < 0`) or right. Parts with `mat paint`/`paint2` use the swatch cells (parts never carry livery), all other mats use their swatch.

**Albedo canvas** is painted in this order: fill every projection region with the paint colour; run the livery's draw ops in the second colour (§5.7); soft ambient occlusion (a 25 %-black vertical gradient over the lowest 0.25 m of the side, front and rear views; 20 %-black ellipses over the wheel positions in the side views); panel lines (1 px, 20 % black: door cut at the cabin ends, bonnet and boot shut lines in the top view); the race number (§5.7); swatches.

**ORM canvas**: G = roughness, B = metalness, from the finish (§5.7); glass rough 0.05 / metal 0.9 with albedo `#0A0F18`; trim 0.6 / 0; chrome 0.08 / 1.0; tyres 0.9 / 0.

**Light-mask canvas**: R = `head`, G = `strip`, B = `tail`. Swatch cells are pure channels; some finishes and cars also draw into the projection regions (Neon Wire, §5.7).

**Shader patch on `MeshStandardMaterial`** (per car uniforms):

```
emissive  = mask.r · uHeadCol · uHead  +  mask.g · uStripCol · uStrip  +  mask.b · uTailCol · uTail
rim       = uRimCol · 0.55 · pow(1 − saturate(dot(N, V)), 3.0)                 // venue rim colour, pops the silhouette
railTint  = uRailTint · 0.22 · smoothstep(0.60, 0.10, vLocalY)                 // lane rail colour bleeding onto the lower body
pearl     : diffuseColor.rgb = mix(diffuseColor.rgb, uShiftCol, uShiftAmt · pow(1 − saturate(dot(N, V)), 2.5))
irradiance += pools(vWorldPosition)
```

| Uniform | Value |
|---|---|
| `uHeadCol`, `uHead` | `#FFF4DC`; 2.2 (always on; it is night) |
| `uTailCol`, `uTail` | `#FF1E2A`; `0.5 + 3.5 · smoothstep(0.05, 0.4, brakeLvl)` |
| `uStripCol`, `uStrip` | the car's rail-glow colour (§5.7); `1.4 + 0.8·edge + 2.6·boost`, where `boost` rises to 1 in 60 ms on `boostFire` and falls over 250 ms on `boostEnd`; `× (0.6 + 0.4·sin(40·t))` flicker while `over > 0` |
| `uRailTint` | colour of the rail of the lane under the car, blended by `lc.u` during a change |
| `uRimCol` | `venue.rim` |

### 5.7 Cosmetic parameters (`params` of every id in 02 §7)

**Paint** `{ "color": "#RRGGBB", "shiftTo": null | "#RRGGBB", "shiftAmt": 0..1, "metal": 0..1 }` (`metal` is added to the finish's metalness, clamped to 1).

| Group | id suffix: colour |
|---|---|
| Free | `volt_yellow` `#F4E61E`, `signal_red` `#E3262E`, `cobalt` `#1F4FD8`, `bone_white` `#EDE8DC`, `graphite` `#3A3E48`, `leaf_green` `#3FA63A` |
| Coins | `tangerine` `#FF7A1A`, `teal` `#12A5A0`, `violet` `#7A3FE0`, `hot_pink` `#FF3D9A`, `sky_blue` `#56B8FF`, `burgundy` `#7A1230`, `mint` `#8EF0C8`, `copper` `#C0703A` (metal 0.5), `midnight_blue` `#101B4A`, `pearl_white` `#F6F4EE` (shiftTo `#CFE3FF`, 0.5) |
| League mastery | `workbench_amber` `#FFB33A`, `neon_fuchsia` `#F218C8`, `skyline_indigo` `#3B2FB8`, `canyon_rust` `#B5472A`, `glacier_mint` `#9FF5E6` (shiftTo `#BFD8FF`, 0.5), `grand_prix_gold` `#E8B62A` (metal 0.7) |
| Rival 6 / 162 stars | `champion_black` `#0B0B0E` (metal 0.2), `volt_chrome` `#D9FF3A` (metal 1.0) |
| Streak | `sunrise_coral` `#FF6F61`, `deep_teal` `#0B5D66`, `ultraviolet` `#5B1FFF` (shiftTo `#C81FFF`, 0.6), `polar_shift` `#19C8B4` (shiftTo `#7A3FE0`, 1.0) |
| Season Jan–Dec | `#DCEBFA`, `#8E3B4F`, `#8FD14F`, `#5F8FB8`, `#3FBF6F`, `#FFD447`, `#E2471C`, `#D8B27A`, `#C98A1E`, `#6E6A72`, `#4A5568`, `#1F6B45` |

**Finish**

| id | roughness | metalness | `envMapIntensity` | Extra |
|---|---|---|---|---|
| `gloss` | 0.22 | 0.10 | 1.0 | — |
| `matte` | 0.75 | 0.0 | 0.35 | — |
| `metallic` | 0.32 ± 0.08 (2 px noise in the ORM map = flake) | 0.85 | 1.2 | — |
| `pearlescent` | 0.25 | 0.35 | 1.1 | `uShiftAmt = max(paint.shiftAmt, 0.7)`, `uShiftCol = paint.shiftTo ?? second colour` |
| `chrome` | 0.06 | 1.0 | 1.6 | albedo = `mix(#D8DCE4, paint, 0.30)` |
| `neon_wire` | 0.50 | 0.0 | 0.4 | albedo `#07080C`; the car's construction lines are drawn 3 px wide into the light mask **G** channel: in the side views the curves `yb(x)`, `ys(x)`, `yr(x)` and a circle round each wheel; in the top view `±w(x)` and `±wr(x)`. `uStripCol` = paint colour instead of rail colour |

**Livery** — a list of draw ops in car metres, executed in the second colour in each named view (`T` top, `S` both sides, `F` front, `R` rear). `band(a, b)` is a rectangle between two coordinates across the whole view.

| id | Ops |
|---|---|
| `solid` | none |
| `centre_stripe` | T, F, R: `z ∈ [−0.18, 0.18]` |
| `twin_stripe` | T, F, R: `z ∈ [0.10, 0.34]` and `[−0.34, −0.10]` |
| `side_flash` | S: parallelogram from `(x −1.9, y 0.30)`–`(−1.9, 0.55)` rising to `(1.6, 0.55)`–`(1.9, 0.62)`, i.e. a wedge that thins toward the nose |
| `half_split` | T, F, R: `z > 0`; right side view entirely |
| `chequer_band` | S and T: band `x ∈ [−1.25, −0.65]`, chequered in 0.20 m squares |
| `bolt` | S: lightning polygon `(−1.6, 0.75) (−0.3, 0.75) (−0.6, 0.55) (0.9, 0.55) (−0.9, 0.25) (−0.5, 0.48) (−1.9, 0.48)`; T: the same shape scaled into `x ∈ [0.9, 1.9]`, `z ∈ [−0.4, 0.4]` on the bonnet |
| `fade` | all views: linear gradient along `x` from paint at `+2` to second colour at `−2`, dithered with a 2 px ordered pattern |
| `pinstripe_grid` | all views: 1.5 px lines every 0.30 m in both directions |
| `hazard` | all views, `x < −0.7`: 45° stripes, 0.22 m on / 0.22 m off |
| `mesa_bands` | S, F, R: horizontal bands `y ∈ [0.18, 0.30]`, `[0.36, 0.42]`, `[0.50, 0.64]` |
| `lightning_fork` | S: three 2.5 px polylines forking from `(1.8, 0.5)` toward the tail with 4 random-looking but fixed kinks each; T: the mirror pair |
| `circuit_trace` | T and S: 2 px right-angled traces on a 0.15 m grid (fixed list of 14 polylines) ending in 5 px pads |
| `works.<car>` | S, F, R: everything below `y = 0.45` in the second colour with a 3 px pinline above it; number roundels enlarged × 1.3 |
| `master.<car>` | paint forced to `#0B0B0E`; 2 px lines in `#E8B62A` along `ys(x)` and `yb(x)` and round the wheels in S, along `±wr(x)` in T; gold number |

**Race number**: a roundel on both doors (side views, centre `x = −0.2`, `y = 0.5`, radius 0.26 m) and on the roof or bonnet (top view, `x = +1.1`, radius 0.30 m): white disc, 2 px dark ring, number in the display face, `#0A0E1A`. The player's number comes from `save.profile.number` (request to 02; fallback `1 + save.seed mod 98`). AI numbers come from the AI roster.

**Default look of a new car** (free items only): Nib volt_yellow / graphite / centre_stripe; Thimble leaf_green / bone_white / solid; Ratchet signal_red / graphite / solid; Skitter cobalt / bone_white / centre_stripe; Filament bone_white / cobalt / solid; Anvil graphite / signal_red / centre_stripe; Glint signal_red / graphite / solid; Cathode cobalt / volt_yellow / solid; Arclight bone_white / signal_red / centre_stripe; Nullpoint graphite / volt_yellow / solid. Finish gloss.

**Rail glow** `{ "color": "#RRGGBB", "anim": null | "rainbow" | "pulse" | "heartbeat", "period": s }`. The value is evaluated per frame into the car's rail colour (used by `uCarCol`, `uStripCol`, trails, lane traces).

| id suffix | Colour | Animation |
|---|---|---|
| `cyan`, `white`, `magenta` | `#2DE2FF`, `#F3F6FF`, `#FF3DAE` | — |
| `orange`, `violet`, `red`, `gold`, `ice_blue` | `#FF8A1F`, `#9B6CFF`, `#FF3344`, `#FFC83D`, `#A8E8FF` | — |
| `lamp_amber`, `rooftop_ultraviolet`, `lime` | `#FFB347`, `#7A3CFF`, `#B8FF3D` | — |
| `rainbow_cycle` | hue = `360° · fract(t / 4)`, S 0.9, V 1 | rainbow, 4 s |
| `slow_pulse_cyan` | `#2DE2FF` × `(0.55 + 0.45·sin(2π t / 2.4))` | pulse, 2.4 s |
| `pulse_white` | `#F3F6FF` × `(0.60 + 0.40·sin(2π t / 1.2))` | pulse, 1.2 s |
| `heartbeat_red` | `#FF3344` × envelope: peaks of 1.0 at 0 s and 0.22 s, each decaying to 0.35 in 0.12 s; period 1.1 s | heartbeat |

**Spark** `{ "core": hex, "tail": hex, "style": "streak" | "star" | "shard" | "ember" | "prism" | "leaf" }` (how styles differ: §8.3).

| id suffix | core / tail | style |
|---|---|---|
| `white_gold` | `#FFFFFF` / `#FFC83D` | streak |
| `blue`, `green`, `pink`, `purple`, `red` | `#E8F6FF`/`#3D8BFF`, `#F0FFE8`/`#3DFF6A`, `#FFF0F8`/`#FF4FB0`, `#F6EEFF`/`#9B4DFF`, `#FFEDE8`/`#FF3322` | streak |
| `arcade_magenta` | `#FFE8FF` / `#FF2FE0` | star |
| `glacier_ice` | `#FFFFFF` / `#8FE9FF` | shard |
| `ember_orange` | `#FFF2D8` / `#FF6A1F` | ember |
| `prismatic` | `#FFFFFF` / random hue per particle | prism |
| `starlight` | `#FFFFFF` / `#CFE0FF` | star |
| `gold_leaf` | `#FFF6D0` / `#E8B62A` | leaf |

**Boost trail (stretch)** `{ "color": hex }`: cyan, white, magenta, volt for coins; amber, violet, red, ice for achievements. Without the slot, the trail uses the rail colour.

**AI drivers** carry a fixed look in the AI roster in the same shape as `look` plus `rail`, `spark`, `number` (ids from this catalog or raw `params`). Render treats player and AI looks identically.

### 5.8 Hologram look (`M_HOLO`)

`rgb = uColor · (0.20 + 1.6 · pow(1 − |N·V|, 2.0)) · (0.85 + 0.15·sin(vWorldPos.y · 40 − t · 6))` (faint scan lines), additive, depth test on, depth write off, LOD1 mesh.

| Use | `uColor` | Notes |
|---|---|---|
| Re-slot ghost (`ghost = true`) | that car's rail colour | on `ghostEnd`: 150 ms flash (gain × 3) while swapping back to `M_CAR`, body scale 1.06 → 1.0 |
| Personal-best ghost (Time Attack) | `#F3F6FF` | 60 % gain when within 8 m of the player so it never hides the road |
| Rival / challenge-link ghost | `#FF3DAE` | same rule |
| Beam-in (§8.6) | rail colour | |

### 5.9 Pose and body motion

For each car, from the interpolated `(p, d, phi)` and the track tables:

1. `s = p mod L`. `Δ = 1.4 / (1 − d · kGeom(s))` (station step that is 1.4 m along the lane).
2. Guide point `G = P(s + Δ, d_g)`, rear point `Rr = P(s − Δ, d_r)`. Outside a lane change `d_g = d_r = d`. During `CHANGING`/`ABORTING`, `d_g` and `d_r` come from the lane-change curve of 01 §5.4 evaluated at `u ± Δ/18` (clamped to 0…1), where `u = lc.u`.
3. Base yaw `ψ0 = atan2(−(G.z − Rr.z), G.x − Rr.x)`; pitch `= atan2(G.y − Rr.y, |G − Rr|_xz)`; roll `= −atan(tanBank(s))`.
4. Node tree: `root` (position `G`, yaw `ψ0`, pitch, roll) → `slide` (rotation Y = `phi` in radians) → `body` (position `(−1.4, 0, 0)`, plus body motion below). The body therefore pivots about the guide, as 01 §3.3 asks, and a car sitting still in a 7 m radius corner has both ends on its lane.
5. **Body motion** (render-only, each through a critically damped spring, ω = 14 rad/s): roll `+clamp(v²·κ_lane · 0.0022, −0.07, 0.07)` rad (leans out of the turn); pitch `clamp(aLong · 0.0016, −0.05, 0.04)` rad (dives under braking, squats under power); on a crest, `light` adds pitch `−atan(lift / 2.8)` with `lift = 0.22 · clamp((0.7 − load)/0.5, 0, 1)` m (the tail floats up while the guide stays in the slot).
6. Bump: on `bump` both cars get a 90 ms positional jolt of `0.10 · min(1, closing/8)` m (front car forward, rear car back), eased out; the sim's `phi` kick supplies the rotation.

### 5.10 Wheels

- One unit wheel (radius 1, width 1, axle on Z): a lathe of 8 profile points × 12 segments (168 triangles) with a recessed outer face. One `InstancedMesh` holds up to 32 wheels (6 cars + 2 ghosts use LOD1 without wheels, so 24 are live; the showroom uses 4).
- Instance matrix = car body world matrix × local `(x_axle, r, ±track/2)` × spin about Z × scale `(r, r, width)`. Spin angle advances by `v · dt / r`. Wheels follow the body in the tumble.
- Texture atlas 256 × 256, 4 × 4 cells: rows 0–1 hold the eight spoke styles (`disc5`, `steel8`, `rally6`, `turbine10`, `deepdish5`, `blade7`, `aero`, `slick`), each drawn on canvas as N wedges on a dark disc; rows 2–3 hold the same styles radially blurred (the sharp cell drawn 12 times at 30° / 12 steps with 12 % alpha). Instance attribute `aCell` selects the cell; above 28 m/s the blurred row is used.
- Instance colour tints the rim (default `#C9CED8`; `paint2` for `rally6` and `deepdish5`). `aero` and `slick` add an emissive ring in the rail colour (a ring of the atlas cell flagged through a second instance attribute `aGlow`).

---

## 6. Venues

The rule of the world: **the raceway is a 1:32 toy set; the venue is the real place it has been laid out in.** Track and cars keep full-scale-equivalent units; everything that is not track is 32× its real size (a 95 mm mug is 3 m tall, a pencil is 6 m long). A 650 m lap is a 20 m club layout. This is what makes the tilt-shift believable and gives every venue free, legible scale cues.

### 6.1 Structure shared by all venues

| Layer | What | Budget (High) |
|---|---|---|
| Sky dome | inverted sphere r 1,400 m, 24 × 12, `M_SKY`: three-stop vertical gradient, optional stars (`hash` cells, density `sky.stars`), per-venue extras | 1 draw |
| Backdrop | far silhouettes on rings 400–1,000 m from the track centre (instanced or one merged mesh), fogged heavily | 1–3 draws, ≤ 6k tris |
| Ground | one plane, track bounding box + 160 m, at `groundY`, `M_GROUND`: tiling canvas texture 512² × pools × hemi, fading to fog colour between 250 and 400 m from the box | 1 draw |
| Props | instanced primitives from the venue kit, placed by the scatter (6.2) | ≤ 14 draws, ≤ 400 instances, ≤ 60k tris |
| Landmark | one signature structure, hand-placed by rule | ≤ 8 draws, ≤ 12k tris |
| Light cones / shafts | `M_CONE` truncated cones under real "lamps" | ≤ 2 draws |
| Ambient motion | at most 6 animated transforms + UV scrolls; particles ≤ 3 per second | — |

Prop instances are ordered so that the first 30 % are the visually most important (largest, nearest the start straight); tiers draw the first 100 % / 60 % / 30 % by setting `InstancedMesh.count`.

Contact shadows: every prop instance with footprint radius ≥ 1 m gets a dark disc (radius 1.3 × footprint, 45 % black, soft edge) in one extra instanced draw at `groundY + 0.01`.

### 6.2 Scatter (deterministic prop placement)

Seed: `hash32(track.id + ":" + venue.id)`.

1. Occupancy grid, 4 m cells, over the bounding box + 170 m. Mark every cell within `W + 8 m` (plan distance) of any track sample, at any height, as **track**.
2. Placement classes, processed in this order: `landmark` (6.4–6.8 rules), `hero` (one large kit prop at the centre of curvature of every corner with angle ≥ 150°, if the circle of radius `rMin − W − 3` fits the prop; else skipped), `near` (8–35 m from a track cell), `mid` (35–90 m), `far` (90–160 m outside the bounding box).
3. Within a class: jittered-grid candidates (cell = 1.5 × the prop's footprint diameter, min 4 m), visited in Fisher–Yates order; accept if every cell under the footprint is free and in the class's distance band; mark the cells; stop at the count. Each instance: yaw uniform, scale 0.85–1.15, colour variant from the kit.
4. Trackside camera positions (§9.6) are reserved as occupied (radius 3 m) before step 2.

### 6.3 `VenueStyle` (one object per venue; the values of 6.4–6.9)

```json
{
  "id": "workshop", "name": "The Workbench",
  "sky":  { "top": "#06070C", "horizon": "#141826", "bottom": "#030407", "stars": 0.0 },
  "fog":  { "color": "#0B0D15", "density": 0.0032 },
  "hemi": { "sky": "#33406A", "ground": "#2A1A0E", "intensity": 0.60 },
  "key":  { "color": "#FFD9A8", "intensity": 1.5, "dir": [0.35, -1.0, 0.25] },
  "pools": [ { "at": "landmark", "color": "#FFC98A", "intensity": 1.6, "r": 46 } ],
  "rails": ["#2DE2FF", "#FFB02E", "#FF3DAE", "#B8FF3D"],
  "neonL": "#FFB347", "neonR": "#2DE2FF", "rim": "#FFC98A",
  "barrier": "#2A2F3A", "kerbA": "#E3262E", "kerbB": "#EDE8DC",
  "road":  { "albedo": "#0C0E13", "rough": 0.20, "env": 1.0 },
  "slick": { "name": "oil", "albedo": "#050507", "rough": 0.03, "irid": 0.10 },
  "support": { "style": "blocks", "color": "#8A5A30" },
  "grade": { "exposure": 1.00, "saturation": 1.05, "contrast": 1.06, "lift": "#0A1020", "gain": "#FFF4E6", "vignette": 0.42 },
  "bloom": { "strength": 0.85 },
  "smoke": "#8A8F9A",
  "music": { "bpm": 112, "root": "D", "scale": "dorian" },
  "ambience": "room"
}
```

`rails[i]` is the base colour of lane `i`'s rail (4 entries; 2- and 3-lane tracks use the first ones).

### 6.4 The Workbench (`workshop`)

**Mood**: late night in a maker's workshop; one warm lamp, cool moonlight from a window, tools left where they fell. Friendly, the tutorial venue. Values: the example in 6.3, with three more pools: two pendant lamps `#FFD9A8`, intensity 1.0, r 60, placed over the two track-bounding-box thirds farthest from the landmark; and the oscilloscope `#5CFF9A`, 0.35, r 18.

**Ground**: a green cutting mat (`#1E4B3C`, grid lines `#2F6B55` every 1.6 m thin and every 8 m bold) covering the box + 20 m, on bare plywood (`#7A4E2A`, grain = stretched noise) to box + 40 m, where the table ends (a 3 m-thick edge box) and drops into black. **Backdrop**: a tall window quad 60 × 90 m, 450 m away (`#6F8CFF × 0.8`, four mullions), and six shelf silhouettes (dark boxes) each carrying two pin-point standby LEDs (red, green; emissive × 3).

**Landmark: the Anglepoise.** Base `cyl r 3, h 0.6`; two arms, each a pair of `box 0.25 × 22 × 0.25` with a spring (`cyl r 0.2`); joints `cyl r 0.6`; shade = open lathe cone (r 1.2 → 4.5 over 5.5 m), inner face emissive `#FFD9A8 × 2`; bulb `sph r 1.1`, emissive × 6 (the brightest thing in the venue); an `M_CONE` from the shade to the ground (opacity 5 %). The base stands 14 m outside the start straight at station 30 m; the head hangs 34 m above the start line. Pool 0 is centred under the head.

| Prop | Recipe | Colour | Class × count |
|---|---|---|---|
| Hex nut | 6-sided `cyl r 0.21, h 0.20`, darker inset disc | steel `#9AA3AD` | near × 40 |
| Machine screw | `cyl r 0.10, len 1.6` lying + hex head | steel | near × 24 |
| Battery cell | `cyl r 0.23, len 1.6` + cap; half of them standing | `#1C1F26`, band `#C0703A` | near × 10 |
| Pencil | 6-sided `cyl r 0.11, len 5.2` + cone tip + eraser | `#F2B632`, `#2A2A2A`, `#E87A8A` | near × 6 |
| Steel ruler | `box 9.6 × 0.03 × 0.8`, tick texture (canvas 512 × 32) | `#C9CED8` | near × 1, parallel to the longest straight, 9 m off the deck |
| Screwdriver | lathe handle (max r 0.5, len 3.2) + shaft `cyl r 0.10, len 3.5` | `#D9362B`, steel | mid × 3 |
| Paint tin | `cyl r 1.75, h 3.5` + rim torus | label = a random catalog paint | mid × 5 |
| Solder spool | lathe: flanges r 1.0, core r 0.5, h 1.3 | `#2B6FD6`, wire `#B9BEC6` | mid × 2 |
| Circuit board | `box 3.2 × 0.05 × 2.2`, 8 chip boxes, 3 capacitor cylinders, 3 LED discs (emissive, blinking 0.5–2 Hz) | `#0F5B3A` | mid × 3 |
| Wood off-cut | `box (2–5) × 0.8 × 1.2` | `#8A5A30` | mid × 6 |
| Mug | lathe `r 1.3, h 3.0` + handle torus; 2 steam sprites per second | `#E8E2D4`, volt band | hero × 1 |
| Soldering iron on a spring stand | handle `cyl r 0.3, len 3.5` (`#2F58C8`), barrel `cyl r 0.12, len 2.2`, tip cone emissive `#FF6A1F × 2.5`, stand = 5 stacked tori; one smoke wisp per second | | hero × 1 |
| Oscilloscope | `box 9 × 6 × 5`, screen quad 4.2 × 3.2 emissive canvas (green trace, UV-scrolled) | `#2A2F3A` | far × 1 |

### 6.5 Neon Arcade (`arcade`)

**Mood**: closing time in an arcade; blacklight carpet, cabinets still humming. Loud, saturated, playful.

| Key | Value |
|---|---|
| sky | top `#0A0318`, horizon `#2A0B4A`, bottom `#05020C`, stars 0; extras: five soft colour blobs drifting across the dome (ceiling lights) |
| fog | `#1A0A30`, 0.0055 |
| hemi / key | `#6A3CFF` / `#1A0630` / 0.70; key `#FF7AE0`, 1.1, dir `(−0.3, −1, 0.4)` |
| pools | cabinet row A `#FF3DAE` 1.2 r 50; cabinet row B `#2DE2FF` 1.0 r 50; crane `#FFE14A` 0.8 r 30 |
| rails | `#FF3DAE`, `#2DE2FF`, `#FFE14A`, `#7CFF6B` |
| neon / rim | L `#FF3DAE`, R `#2DE2FF`; rim `#B07CFF` |
| barrier, kerbs | `#1A1238`; `#FF3DAE` / `#2DE2FF` |
| road | albedo `#0B0A14`, rough 0.16, env 1.2 |
| slick | "spilled soda": albedo `#3A0A2A`, rough 0.05, irid 0 |
| support | chrome posts with neon rings, `#C9CED8` |
| grade | exposure 0.95, saturation 1.18, contrast 1.08, lift `#12062A`, gain `#FFE8FF`, vignette 0.48 |
| bloom, smoke | 1.05; `#B07CFF` |
| music | 128 BPM, A minor |

**Ground**: carpet, `#0E1030`, canvas 512² of 90s confetti (triangles, squiggles, rings in `#FF3DAE`, `#2DE2FF`, `#FFE14A`, `#7CFF6B`); the shapes are emissive × 0.35 (blacklight). **Backdrop**: forty emissive rectangles at 300–500 m (other cabinets' screens), random hues.

**Landmark: Cabinet Row and the Prize Crane.** Six to ten cabinets stand in a row 60 m outside the longest side of the bounding box: body `box 18 × 54 × 22 m`, angled screen quad 14 × 11 m (emissive canvas 128 × 96, four frames of abstract pixel art cycling at 4 fps), marquee quad (emissive), control-deck wedge, side-art quads. The crane stands at the opposite corner: a frame of twelve chrome boxes 40 × 60 × 40 m with four glass quads (additive, 6 %), a pile of 20 capsules inside, and a three-finger claw on a cable that drifts on a 14 s Lissajous and dips every 20 s; a cone from its roof lights pool 2.

| Prop | Recipe | Colour | Class × count |
|---|---|---|---|
| Token | `cyl r 0.40, h 0.06`, lying; 3 stacks of 3–8 | `#FFC83D`, metal | near × 30 |
| Gumball | `sph r 0.42`, glossy | 6 neon colours | near × 18 |
| Ticket strip | chain of 6–10 `box 1.6 × 0.01 × 0.8` along a wavy line | `#FFE14A` | mid × 4 |
| Game cartridge | `box 2.2 × 0.5 × 3.0` + label quad | `#6B7696` | mid × 4 |
| Neon sign | 3–5 `cyl r 0.12` tubes forming an arrow or zigzag on two posts, emissive × 3 | magenta, cyan, yellow | hero and mid × 4 |
| Joystick | `sph r 0.55` on `cyl r 0.12, len 1.6` on a base box | `#FF3344` | mid × 2 |
| Soda cup | lathe `r 1.2 → 1.5, h 5.0`, lid, tilted straw | white, magenta stripes | mid × 2 |
| Prize capsule | `sph r 0.9`, two-tone | random | mid × 6 |

### 6.6 Night Rooftop (`rooftop`)

**Mood**: thirty floors up after rain; the city is the backdrop and the wind is the soundtrack. Cool, sharp, fast.

| Key | Value |
|---|---|
| sky | top `#050818`, horizon `#1B2A5C`, bottom `#04050C`, stars 0.4; extras: moon disc (r 60 m at 800 m, elevation 35°, `#DCE8FF × 1.4`), five drifting cloud quads lit from below (`#3A2A55`) |
| fog | `#0C1230`, 0.0042 |
| hemi / key | `#4A64B8` / `#141018` / 0.65; key (moon) `#BFD4FF`, 1.2, dir `(0.5, −1, −0.2)` |
| pools | three skylights `#FFB86A` 0.9 r 22; mast beacon `#FF3344` 0.5 r 30, pulsing 1 Hz |
| rails | `#2DE2FF`, `#9B6CFF`, `#FF8A1F`, `#F3F6FF` |
| neon / rim | L `#7A3CFF`, R `#2DE2FF`; rim `#8FB8FF` |
| barrier, kerbs | `#20242E`; `#F3F6FF` / `#1F4FD8` |
| road | albedo `#0A0C12`, rough 0.12 (wet), env 1.4 |
| slick | "puddle": albedo `#04060A`, rough 0.01, irid 0 |
| support | steel box columns with X-braces, `#59606E` |
| grade | exposure 1.00, saturation 1.00, contrast 1.10, lift `#081028`, gain `#EAF0FF`, vignette 0.45 |
| bloom, smoke | 0.95; `#9AA7C7` |
| music | 122 BPM, F♯ minor |

**Ground**: roofing slab `#23262E` with seams every 16 m and a noise-masked puddle layer (inside the mask the ground shader adds `sky.horizon · Fresnel`). A parapet wall (0.9 m thick, 10 m high, a violet neon line on top) runs round the box + 70 m. **Backdrop: skyline.** Seventy instanced boxes on rings at 400 m and 650 m, 60–260 m tall, sharing one window texture (canvas 128², 30 % of cells lit `#FFD9A8` or `#A8E8FF`, emissive × 0.9); red beacons on the eight tallest.

**Landmark: water tower and antenna mast.** Tank: lathe `r 11, h 16` with a conical roof on four legs (`box 0.8 × 22`) with X-braces and a ladder. Mast: a 70 m lattice (four thin boxes + rungs) with three red beacons and guy wires. On the tank hangs a neon sign: the compact logo mark, canvas on a quad, emissive × 2.5, with a 0.2 s flicker every 5–9 s. Placed 25 m outside the longest straight that is not the start straight.

| Prop | Recipe | Colour | Class × count |
|---|---|---|---|
| Gravel | squashed icosahedron `r 0.15–0.5` | `#5A5F6B` | near × 60 |
| Bottle cap | 16-gon `cyl r 0.42, h 0.2`, crimped radius | `#C83A3A` | near × 8 |
| Vent pipe | `cyl r 1.2, h 4–7` + cone cap | `#7C8594` | mid × 6 |
| Brick | `box 6.9 × 2.1 × 3.3` | `#8A3F2E` | mid × 5 |
| Pipe run | `cyl r 0.6, len 20–60` lying, flange rings every 8 m | `#A9743A` | mid × 3 |
| Skylight | frame `box 16 × 1.2 × 10`, top quad emissive `#FFB86A × 1.6` | | mid × 3 (they own pools 0–2) |
| AC unit | `box 14 × 9 × 9`, fan disc `r 3.2` on top (texture rotates 2 rev/s), grille lines | `#8E97A6` | mid and far × 4 |
| Cable reel | lathe, flanges `r 4`, `h 3` | `#6B4A2A` | far × 2 |
| Satellite dish | lathe bowl `r 5` on a post | `#C9CED8` | far × 1 |

### 6.7 Dusk Canyon (`canyon`)

**Mood**: the last ten minutes of light on a sandstone ledge; a camp lantern, long shadows, warm rim light on everything. Wide and quiet.

| Key | Value |
|---|---|
| sky | four stops: top `#1B1F4B`, upper-mid `#B13C6E` (at 25° elevation), horizon `#FF8A3D`, bottom `#2A1420`; stars 0.25 above 30°; extras: thin crescent |
| fog | `#3A1E2C`, 0.0038 |
| hemi / key | `#7A4A8A` / `#3A1A10` / 0.75; key (afterglow) `#FF9A5A`, 1.4, dir `(−0.8, −0.35, 0.1)` (low: strong rim on cars) |
| pools | lantern `#FFB04A` 1.4 r 40 (flickers ±8 % at 8–12 Hz) |
| rails | `#FF8A1F`, `#2DE2FF`, `#FF3DAE`, `#FFE14A` |
| neon / rim | L `#FF6A3D`, R `#FFC83D`; rim `#FF9A5A` |
| barrier, kerbs | `#3A2420`; `#FF6A3D` / `#F2E2C4` |
| road | albedo `#100C10`, rough 0.24, env 0.9 |
| slick | "sand": albedo `#B88A5A`, rough 0.95, irid 0 (the one matte slick; ripple noise) |
| support | timber trestles, `#6B4A2A` |
| grade | exposure 1.05, saturation 1.10, contrast 1.05, lift `#1A0A24`, gain `#FFE9D0`, vignette 0.40 |
| bloom, smoke | 0.80; `#C9A88A` (dust) |
| music | 104 BPM, E Phrygian dominant |

**Ground**: sandstone `#A85A32` with horizontal strata bands and ripple noise, dark cracks. **Backdrop: mesas.** Three rings (500, 750, 1,000 m) of extruded silhouettes whose top profile is a sum of three stepped hashes (flat tops, vertical sides), 60–220 m tall, coloured `#5A2A3A`, `#4A2440`, `#3A2048` (farther = closer to the sky).

**Landmark: the rock arch and the lantern.** Arch: half-torus `R 30, r 7`, 16 × 8 segments, vertices displaced ±12 %, straddling the longest straight that is not the start straight (plane perpendicular to the track, 23 m of clearance). Lantern, 9 m tall, 12 m outside the first corner: base cylinder, glass cylinder (emissive `#FFB04A × 3`), eight cage bars, cone cap, half-torus handle; twelve moth particles orbit it.

| Prop | Recipe | Colour | Class × count |
|---|---|---|---|
| Pebbles | squashed icosahedron `r 0.2–0.5` | `#C98A5A` | near × 60 |
| Dry shrub | 5–7 thin cones radiating from a point | `#8A6A3A` | near × 20 |
| Boulder | icosahedron (1 subdivision) displaced ±18 %, 3 variants, `r 1–6`, darker at the base | `#B5653A` | near × 30, mid × 30, far × 20 |
| Cactus | 8-sided trunk `r 1.1, h 14`; 1–3 arms (`cyl r 0.7`: 2 m out, 4–6 m up) | `#2F6B3F` | mid × 7 |
| Tumbleweed | six tori `R 1.2` in random planes; one of them rolls across at 3 m/s | `#B89A6A` | mid × 3 |
| Rope coil | four stacked tori `R 3, r 0.4` | `#C9A86A` | mid × 1 |
| Tin cup | lathe `r 1.4, h 2.6` | `#9AA3AD` | mid × 1 |
| Canteen | flattened lathe `r 4, h 7`, cap, strap box | `#3F5A4A` | far × 1 |

### 6.8 Glacier Cave (`icecave`)

**Mood**: inside a glacier; blue light that comes from the ice itself, one warm lantern, an aurora through a crack in the roof. The sim's `trackGrip` is 0.90 here; the look says "cold and precise", not "slippery chaos".

| Key | Value |
|---|---|
| sky | (seen only through the crevasse) top `#020A12`, horizon `#0B3A4A`, bottom `#02080C`, stars 0.6 |
| fog | `#0A2A3A`, 0.0065 |
| hemi / key | `#5AD8FF` / `#0A2030` / 0.80; key (crevasse light) `#CFF6FF`, 1.0, dir `(0.1, −1, 0.3)` |
| pools | lantern `#FFA24A` 1.2 r 34; waterfall `#5AF0FF` 1.0 r 45; violet crystals `#9B6CFF` 0.6 r 30 |
| rails | `#A8E8FF`, `#9B6CFF`, `#3DFF9A`, `#F3F6FF` |
| neon / rim | L `#5AF0FF`, R `#9B6CFF`; rim `#8FE9FF` |
| barrier, kerbs | `#123040`; `#2DE2FF` / `#F3F6FF` |
| road | albedo `#0A1218`, rough 0.28, env 1.1; plus sparkle: `em += 0.6 · step(0.997, hash12(floor(vec2(d, s) · 40)))` gated by `(1 − n·V)` |
| slick | "black ice": albedo `#0A2430`, rough 0.02, irid 0.04, white frost rim 0.15 m |
| support | hexagonal ice pillars, `#9FD8F0`, emissive tint × 0.3 |
| grade | exposure 1.00, saturation 0.95, contrast 1.08, lift `#041420`, gain `#E6FAFF`, vignette 0.50 |
| bloom, smoke | 1.00; `#DDEFF8` (ice dust) |
| music | 134 BPM, C♯ minor |

**Ground**: ice `#0E2A36` with thin white crack lines and frosted noise patches; Fresnel reflection of `sky.horizon`. Twelve large mist sprites drift along the floor at 0.5 m/s. **Backdrop: the cave shell**, an inverted ellipsoid dome (box + 250 m, 110 m high, 24 × 12) displaced by noise, vertex colours `#06202C` (low) to `#0B3A4A`, with forty emissive "vein" streaks (cyan × 0.6) and forty stalactites hanging from 60–90 m. A 40 × 260 m slot in the roof (the crevasse) shows the sky.

**Landmark: the frozen waterfall and the aurora.** Waterfall: thirty narrow prisms (0.8–2.5 m wide, 40–70 m tall) in a 60 m arc against the shell behind the longest straight, emissive from within (`#5AF0FF × 1.2` at the base to × 0.3 at the top). Aurora: three ribbon meshes (40 segments) above the crevasse with a vertical gradient `#3DFF9A → #9B6CFF`, swaying at 0.1 Hz. Two `M_CONE` shafts fall from the crevasse to the floor.

| Prop | Recipe | Colour | Class × count |
|---|---|---|---|
| Stalagmite | 8-sided cone `r 0.8–3, h 3–16`, displaced | `#9FD8F0` | near × 30, mid × 40 |
| Snow mound | squashed `sph r 3–8` | `#DDEFF8` | near × 16 |
| Crystal cluster | 5–9 pointed hex prisms `r 0.6–1.6, len 4–12` fanned from a point, emissive × 0.8–1.5 | cyan or violet | hero and mid × 10 |
| Carabiner | torus `R 2.2, r 0.25`, stretched × 1.6 | chrome | mid × 2 |
| Lantern | the canyon lantern mesh | | hero × 1 (owns pool 0) |
| Ice axe | shaft `cyl r 0.5, len 22`, wedge pick + adze box; leaning on a stalagmite | shaft `#FF8A1F`, steel head | far × 1 |

### 6.9 Finals Night (`finale`)

v1: the **rooftop kit re-lit**, so T11 looks like an occasion without a sixth prop kit. Overrides: sky top `#080410`, horizon `#3A1A4A`; key `#FFE9C0` 1.5; rails `#FFC83D`, `#F3F6FF`, `#2DE2FF`, `#FF3DAE`; neon L `#FFC83D`, R `#F3F6FF`; kerbs `#FFC83D` / `#0A0E1A`; rim `#FFE9C0`; bloom 1.10; grade saturation 1.08, gain `#FFF2D8`; music 140 BPM, D minor. Additions: four searchlights (`M_CONE`, sweeping ±30° at 0.15 Hz from the corners of the box); two grandstand blocks (stepped boxes 60 × 18 × 20 m) along the start straight, 14 m off the deck, with 300 instanced crowd cards (0.5 × 0.9 m, four colours), 10 % of which carry a blinking emissive dot; on every `overtake` three random dots flash × 6 for 80 ms; a jumbotron quad 30 × 17 m showing the logo and the word FINAL; double confetti.

A full "Grand Arena" venue with its own kit is **(stretch)**.

### 6.10 Venue of a generated track

`TrackDef.venue` decides. If it is absent (the generator of 01 §12 does not set it), render uses `["workshop", "arcade", "rooftop", "canyon", "icecave"][seed mod 5]`. The choice is cosmetic: render never changes `trackGrip`.

**(stretch)** Terrain: in `canyon` and `icecave` the ground becomes a 128 × 128 height field that rises to `z − 0.4` under the track (distance-weighted from the nearest samples, relaxed 8 times), so hill circuits sit on rock instead of trestles. v1 keeps a flat ground and supports.

---

## 7. Post-processing

Custom pipeline in `post.js`: a full-screen triangle, hand-managed render targets, no `EffectComposer`. All intermediate targets are `RGBA16F`, linear filtering, clamp-to-edge (`RGBA8` in the LDR fallback).

### 7.1 The chain

| # | Pass | Reads → writes | Size | Taps |
|---|---|---|---|---|
| 0 | Scene (per view, scissored) | → `rtScene` (resolved if MSAA) | 1 | — |
| 1 | Bright prefilter + downsample | `rtScene` → `B0` | ½ | 4 |
| 2–5 | Dual-filter downsample | `B0 → B1 → B2 → B3 → B4` | ¼, ⅛, 1/16, 1/32 | 5 each |
| 6–9 | Dual-filter upsample, additive | `B4 → B3' → B2' → B1' → B0'` | 1/16 … ½ | 8 each |
| 10 | Final composite | `rtScene`, `B0'` → canvas | backbuffer | 2 + tilt-shift taps (+ 4 on boost) |

### 7.2 Bloom

- **Prefilter** (pass 1): four bilinear taps at ±0.5 source texel offsets (each covers 2 × 2 pixels). Each tap is thresholded **before** averaging, so one-pixel neon lines survive: `b = max(r, g, b)`; `soft = clamp(b − T + K, 0, 2K)`; `w = max(soft² / (4K), b − T) / max(b, 1e−4)`; `c *= w`; then clamp to 16 and weight each tap by `1 / (1 + luma)` (Karis average, kills fireflies). `T = 1.0`, `K = 0.5`.
- **Down** (dual filter): `(4·c(0,0) + c(±1, ±1 half-texels)) / 8`.
- **Up**: eight taps (four at ±1 texel on the axes × 1/12 … the standard dual-filter tent: four edge-midpoints × 1/6 and four corners × 1/12), then `Bi' = Bi + 0.85 · up(B(i+1)')`.
- **Composite**: `scene += B0' · 0.25 · venue.bloom.strength · (1 + 0.25·boostFx)`.

### 7.3 Tilt-shift (the miniature)

Done inside the final pass, screen-space, no depth buffer needed. Per view:

```
yF      = screen-space y of the view's car (projected, smoothed with τ = 0.2 s); 0 = bottom, 1 = top of the view
band    = 0.20                                    // half-height of the sharp band, in view heights
tUp     = clamp((y − yF − band) / (1 − yF − band), 0, 1)        // above the car: the far track
tDown   = clamp((yF − band − y) / (yF − band), 0, 1)            // below the car: the near ground
t       = max(0.60 · tUp², tDown²)                              // far field capped at 60 % so corners stay readable
radius  = t · 0.0055 · viewHeightPx                             // ≈ 6 px at 1080 px
```

Where `t > 0.02` the scene is sampled with a disc of `n` taps (8 High, 5 Medium) scaled by `radius` and rotated per pixel by interleaved-gradient noise (fixed pattern, no time term); elsewhere a single tap. Menus and trackside cameras multiply `radius` by 1.8 (long lens, stronger miniature). The setting "Miniature blur" turns it off.

### 7.4 Final composite, in order

1. `c = tiltShift(rtScene)`.
2. **Boost treatment** (`boostFx` 0–1, §8.5), relative to the view's vanishing point `vp` (the projected point 60 m ahead on the car's lane) and `rr = |uv − vp|`:
   - radial blur: `c = mix(c, avg of 4 taps of rtScene at uv + (vp − uv) · {0.01, 0.02, 0.03, 0.04} · boostFx, smoothstep(0.25, 0.75, rr) · 0.7 · boostFx)`;
   - chromatic fringe: red and blue channels sampled at `uv ± (uv − vp) · 0.004 · boostFx` (reusing two of the taps above).
3. `c += bloom`.
4. **Speed lines** (`speedFx` 0–1): in polar coordinates about `vp`, `cell = floor(angle · 90/π)`, `line = step(0.86, hash12(vec2(cell, floor(uTime · 14)))) · smoothstep(0.45, 0.95, rr) · smoothstep(0.5, 0.0, |fract(angle · 90/π) − 0.5|)`; `c += vec3(0.75, 0.9, 1.0) · 0.35 · line · speedFx`.
5. **Screen tint** (`tint` rgb, `tintAmt`): `c = mix(c, c · tint · 1.6, tintAmt · smoothstep(0.3, 1.0, rr))` — rail colour at 0.12 on boost; `--vl-red` at `0.25 · over` when over the limit (edges of the screen only).
6. **Flash**: `c += flashCol · flashAmt` (≤ 0.10; boost fire, finish line, GO). Zero when "Reduce flashes" is on.
7. **Tone map**: `c *= venue.grade.exposure`; ACES fit `c = clamp((c·(2.51·c + 0.03)) / (c·(2.43·c + 0.59) + 0.14), 0, 1)`.
8. **Grade**: `c = mix(vec3(luma(c)), c, saturation)`; `c = (c − 0.5) · contrast + 0.5`; `c = c · gain + lift · 0.06 · (1 − c)`.
9. **Vignette**: `c *= 1 − vignette · smoothstep(0.45, 1.05, length((uv − 0.5) · vec2(aspectFix, 1) · 2))`, per view.
10. **Countdown / pause dim** (`dim` 0–0.6): `c *= 1 − dim`.
11. **Dither**: `c += (tri(hash12(gl_FragCoord.xy + frameSeed)) − 0.5) / 255`.
12. sRGB encode, write. In split-screen every `per view` quantity is chosen by which half the pixel is in.

The LDR fallback skips step 7's exposure/ACES (scene is already display-referred) and uses `T = 0.72`, `K = 0.20` in 7.2.

### 7.5 What each tier runs

| | High | Medium | Low |
|---|---|---|---|
| Bloom levels | 5 (`B0…B4`), up to ½ res, 8-tap up | 4 (`B0…B3`), up to ½ res, 4-tap up | 3, prefilter straight to ¼ res, up to ¼ res, 4-tap up |
| Tilt-shift | 8 taps | 5 taps | off |
| Radial blur + fringe on boost | on | on | off (speed lines and tint stay) |
| Speed lines, tint, vignette, grade, dither | on | on | on |
| Film grain | none on any tier (it fights the miniature look and costs determinism) | | |
| Motion blur | none. The speed feeling comes from marker posts, FOV, lines and radial blur. A velocity-buffer blur is **(stretch)** and High-only | | |

Cost guide, in texture taps per backbuffer pixel at render scale 1: High ≈ 4.1 (bloom) + 3–11 (final); Medium ≈ 2.8 + 3–8; Low ≈ 0.7 + 2.

---

## 8. Effects

Everything here is driven by the interpolated snapshot and the event list, and by `renderTime` (§1.3). Nothing here feeds back into the sim. Effects that audio must hear are re-emitted as `fx` events (§11.1).

### 8.1 Draw order of blended effects (`renderOrder`)

1 ground shadow ribbon · 2 skid marks · 3 lane traces · 5 holograms · 6 boost trails · 7 alpha particles · 8 additive particles · 9 cones and beams. All: depth test on, depth write off.

### 8.2 Particle pools

Two `InstancedBufferGeometry` quads, one draw call each. Motion is **closed-form in the vertex shader** from the birth time, so the CPU only writes spawns into a ring buffer (`addUpdateRange`) and a frame at any `renderTime` can be drawn without history.

| Instance attribute | Content |
|---|---|
| `aPos` vec3, `aVel` vec3 | birth position and velocity (world) |
| `aTime` vec2 | birth `renderTime`, life (s) |
| `aSize` vec2 | size at birth and at death (m) |
| `aColA`, `aColB` vec3 | colour at birth and at death (linear, HDR for the additive pool) |
| `aMisc` vec4 | gravity scale, drag `k`, stretch, sprite index + per-particle seed in the fraction |

```
age  = uTime − birth;  dead (collapsed to a point) if age < 0 or age > life
pos  = aPos + aVel · (1 − exp(−k·age)) / k + (0, −9.81 · gScale · age² / 2, 0)
vel  = aVel · exp(−k·age) + (0, −9.81 · gScale · age, 0)
quad: camera-facing; if stretch > 0 its long axis follows the screen-projected vel and its length is size + stretch · |vel| · 0.03
fade = smoothstep(0, 0.1, age/life) · (1 − smoothstep(0.6, 1, age/life));  colour = mix(aColA, aColB, age/life)
```

Sprite atlas (canvas 256 × 128, 4 × 2 cells): 0 soft dot, 1 streak, 2 smoke puff, 3 ring, 4 four-point star, 5 diamond shard, 6 rectangle (confetti, flakes; the alpha shader spins it with `sin(age · (6 + 8·seed))` to flutter), 7 cross flare.

| | High | Medium | Low |
|---|---|---|---|
| Additive pool (instances) | 1,536 | 1,024 | 512 |
| Alpha pool | 512 | 320 | 160 |
| Emission-rate scale | 1.0 | 0.65 | 0.35 |

When a pool is full the ring buffer overwrites the oldest particles. Rates below are for High; "player" means the car of any view, other cars emit at half rate.

### 8.3 Emitters

| Effect | Trigger | Rate / count | Spawn | Motion | Look |
|---|---|---|---|---|---|
| **Guide sparks** | `edge > 0.05` or `over > 0` | `30 + 170·edge + 250·over` per s | guide point, 3 cm above the road | `−F · v · rand(0.15, 0.35) + out · rand(2, 6) + up · rand(1, 4)`; `out` = outside of the corner; g 1.4, k 1.5 | sprite 1, stretch 1, size 0.07 → 0.03, life 0.25–0.55 s, colour spark `core` × 6 → `tail` × 2 |
| Barrier scrape | the body's rear outer corner is beyond `WR − 0.1` (from `phi`) | 80 per s | that corner, 0.3 m up | along the wall backwards 3–8 m/s, up 1–3 | as guide sparks, white-gold fixed |
| **Bump sparks** | `bump` (kind `bump`) | `clamp(round(4 · closing), 6, 40)` | midpoint between the bumpers, 0.4 m up | cone ±40° about `F`, 4–12 m/s | sprite 1, `#FFFFFF × 6 → #FFC83D × 2`, life 0.2–0.4 |
| **Slide smoke** | `abs(phi) > 12°` | `12 + 30·over` per s per rear wheel | rear wheel contact points | `0.2 · carVel + up · 0.6`, k 1.0, g −0.05 | alpha pool, sprite 2, size 0.6 → 2.2, life 0.7–1.1, `venue.smoke` × pools, alpha 0.22 |
| Slick spray | `onSlick` | 30 per s | all four wheels | sideways ±3, up 2 | wet venues: additive dots `#CFEFFF × 1.5`; canyon: alpha dust |
| Strip motes | `onStrip` | 20 per s | random point of the strip within 2 m of the car | toward the car + up 2 | sprite 0, `--vl-volt × 4`, life 0.4, size 0.12 → 0 |
| Cell filled | `cellFilled` | 1 ring + 12 dots | car centre | ring 1 → 4 m in 0.3 s; dots outward 5 m/s | rail colour × 3 |
| **Draft streaks** | `draft > 0` | `24 · draft` per s | a 1.4 × 0.9 m window 2–6 m ahead of the follower's nose | `F · 0.5 · v` (they stream back past the car) | sprite 1, stretch 3, `#CFEFFF × 1.2`, alpha by `draft`, life 0.3. At `draft ≥ 0.95`: a ring pulse on the leader's tail every 0.5 s |
| Boost embers | `boosting` | 60 per s | tail-light positions | `−F · 4` + spread 2, g −0.2 | sprite 0, rail colour × 5 → × 0, life 0.5 |
| Deslot burst | `deslot` | 40 sparks, 12 debris, 1 ring | event `pos` | sparks: hemisphere 5–14 m/s; debris: with the car's velocity ± 4 | debris in the alpha pool, sprite 6, paint colour |
| Tumble bounce | `fx.tumbleBounce` | 8 sparks | contact point | hemisphere 2–6 m/s | white-gold |
| Re-slot | `reslot` | 1 ring + 24 dots | re-slot pose | ring 0 → 4 m, 0.3 s; dots rise 6 m/s along the beam | rail colour × 3 |
| Confetti | 8.7 | 240 | gantry post tops | 8.7 | alpha pool, sprite 6 |

**Spark styles** (the `style` of the equipped spark, §5.7), applied to guide sparks only: `streak` as above; `star` 20 % of particles use sprite 4, size × 2.2, no stretch, life × 1.4; `shard` 25 % use sprite 5, velocity × 0.4, g 0.3, life × 2; `ember` 30 % use sprite 0, velocity × 0.3, g −0.2 (they float up), life 0.9 s; `prism` every particle gets a random hue for `tail`; `leaf` 25 % go to the alpha pool as sprite 6 flakes, velocity × 0.5, life 0.8 s.

### 8.4 Skid marks

One dynamic mesh for all cars: per car two ribbons (rear wheels), each a ring buffer of 64 segments (Low: the view's car only, 32). A segment is appended every 0.5 m of travel while `abs(phi) ≥ 8°`; width 0.24 m, laid 1 cm above the road along the wheel's actual path. Vertex attributes: alpha `clamp((abs(phi) − 8)/20, 0.15, 0.6)` and birth time; `M_SKID` fades each segment to zero over 12 s. Colour `#020203`. A new run starts with a zero-alpha vertex pair so runs do not join.

### 8.5 Boost

- Envelopes: `boostFx` rises 0 → 1 in 80 ms on `boostFire`, holds while `boosting`, decays in 350 ms after `boostEnd`. `speedFx = max(boostFx, 0.6 · clamp((v/vTop − 0.88)/0.12, 0, 1))`.
- **Trail**: two ribbons from the tail-light positions, 24 segments each, sampling the car's last 0.35 s of positions; width 0.35 m at the car to 0.05 m at the tail; `M_RIBBON`, colour = trail cosmetic or rail colour, × 4 at the car to × 0. All cars' trails share one mesh (6 × 2 × 24 segments).
- **Car**: `uStrip` up (§5.6), underglow × 2.6 (§4.4), embers (8.3).
- **Screen** (own view only): radial blur, fringe, speed lines, rail-colour tint 0.12, bloom + 25 % (§7.4); FOV kick and pull-back (§9.2); camera trauma + 0.25; flash 0.08 for 60 ms; dynamic pool (slot 5) at the car, rail colour, intensity 1.0, r 14, for the burst.

### 8.6 Deslot tumble and re-slot beam

The sim reports the deslot and the car's re-slot point; the flight is render's. **Assumption stated to 01**: while a car is `DESLOTTED`, its snapshot `s`, `lane`, `d` are the re-slot station and lane of 01 §3.5.

**Tumble** — a rigid body integrated at fixed 1/120 s steps from the deslot tick (so it is identical at any frame rate and reproducible for a screenshot). `r1, r2` are draws from `mulberry32(hash32(raceSeed, carIndex, deslotCount))`; `side` = +1 when the outside is to the left.

| Quantity | Value |
|---|---|
| Initial position | event `pos` + 0.3 m up; initial orientation = the car's pose |
| Initial velocity | `tangent · 0.75·v + Lh · side · (4 + 6·vFrac) + Yw · (5 + 5·vFrac)` m/s |
| Angular velocity (body axes) | roll `−side · (6 + 6·vFrac)`, yaw `side · (2 + 3·r1)`, pitch `(r2 − 0.5) · 4` rad/s |
| Gravity, linear drag | 22 m/s² (deliberately heavy: toys fall fast), 0.4 /s |
| Collision | the car centre against the plane `groundY + 0.5`; during the first 0.25 s also against `road height + 0.5` at the launch point. Restitution 0.35; tangential and angular velocity × 0.6 per bounce; after the third bounce it slides to rest at 12 m/s² |
| Bounce event | impact speed > 2 m/s → `fx.tumbleBounce { car, strength: clamp(vImpact/12, 0, 1) }` |

**Timeline** with `T = rules.deslotTime` (1.8 s; 0.8 s in the shakedown), measured from the deslot tick:

| Time | What |
|---|---|
| 0 → `T − 0.55` | tumble visible (real `M_CAR` materials, wheels attached) |
| `T − 0.55 → T − 0.40` | the tumbling car scales to 0 with a 16-dot puff in the rail colour |
| `T − 0.40` | **beam** at the re-slot pose: an `M_CONE` cylinder r 1.3 m, 16 m tall, rail colour × 2, in over 80 ms. The car (LOD1, `M_HOLO`) descends from +3.0 m to +0.6 m by `T − 0.10` (ease-out) |
| `reslot` event | touchdown in 100 ms, ring + dots (8.3), pool slot 5 flash (rail colour, 1.2, r 12, 0.2 s), beam radius → 0 in 150 ms, camera trauma + 0.15. The car stays a hologram until `ghostEnd` (§5.8) |
| no `reslot` by `T` (blocked, 01 §3.6) | hover at +0.6 m, beam pulsing at 3 Hz, until the event arrives |

Minimum tumble display is 0.25 s (the shakedown case).

### 8.7 Confetti

On the player's `finish` with position ≤ 3 (and at the end of a won Duel/Versus for the winner's view): 240 pieces (Low 80) in two volleys 0.25 s apart from the tops of the gantry posts. Velocity: up 14–22 m/s, toward the track centre 3–8 m/s, along the track ±5 m/s; g 0.6, k 0.9, life 3.5 s, size 0.35 × 0.2 m. Colours: equal parts paint, second colour, `--vl-volt`, white. `finale` doubles the count on High.

### 8.8 Small things

| Effect | Rule |
|---|---|
| Finish-line crossing (any `lap` of a view's car) | flash 0.05, 80 ms; the start-line chequer in the road shader lights × 2 for 0.3 s |
| Perfect launch | 20 volt dots from the rear wheels + HUD toast |
| Overtake | none in the 3D scene (HUD toast and audio whoosh) |
| Elimination | the eliminated car's lights fade to 0 over 0.5 s, it becomes a red hologram for 1.5 s, then is removed |
| Finished cars | keep full look; after becoming intangible they are drawn at 70 % emissive |
| Countdown | gantry (§4.9); the final-pass `dim` is 0.25 until GO |

---

## 9. Cameras

All cameras are `PerspectiveCamera`, near 0.5 m, far 1,800 m. A view's camera is chosen by `views[i].camera` and by events (deslot, intro). `A` = view width / height.

### 9.1 Aspect blend

`q = clamp((A − 0.75) / 0.55, 0, 1)`: 0 for portrait phones, 1 at 1.30 and wider. Every chase parameter is `mix(portrait, landscape, q)`, so the two Versus layouts (A ≈ 0.92 and ≈ 1.08) need no special case.

| Parameter | Portrait (q = 0) | Landscape (q = 1) |
|---|---|---|
| Distance behind `D0` | 11.5 m | 8.5 m |
| Height `H0` | 7.0 m | 3.6 m |
| Pitch down `θp` | 22° | 13° |
| Vertical FOV, base | 70° | 55° |
| FOV added at top speed | 6° | 5° |
| FOV added on boost | 8° | 7° |
| Lateral follow `kd` | 0.50 | 0.70 |
| Per lane above 3: `D0`, `H0` | +1.5, +1.0 m | +0.8, +0.4 m |

Resulting framing: portrait, the car sits 63 % down the view and the horizon 18 % down, 4.3 m of road visible either side of the car at its own station; landscape, car 68 % down, horizon 26 % down, the whole deck visible.

### 9.2 Chase camera (per frame, `dt` = real frame time clamped to 50 ms)

```
a        = clamp(6 + 0.45·v, 6, 40)                                   // look-ahead distance, m
ψ*       = θ(s) + clamp(0.55 · wrap(θ(s + a) − θ(s)), −50°, +50°)     // turn toward where the track goes
ψc      += wrap(ψ* − ψc) · (1 − exp(−dt / 0.16))
dCam    += (kd · d − dCam) · (1 − exp(−dt / 0.22))                    // the car moves on screen when it changes lane
yCam    += (roadY(s) − yCam) · (1 − exp(−dt / 0.25))                  // crests and dips are felt
aF      += (aLong − aF) · (1 − exp(−dt / 0.25))
kick     : spring toward (boosting ? 1 : 0), ω = 10 rad/s, damping ratio 0.55 (overshoots once)
D        = D0 + clamp(0.035 · aF, −0.5, 1.0) + 1.2 · kick             // the car pulls away under power, comes back under braking
anchor   = C(s) + Lh(s) · dCam,  with its y replaced by yCam
Fh       = (cos ψc, 0, −sin ψc)
position = anchor − Fh · D + Yw · H0
yaw      = ψc;   pitch = −θp + 0.5 · atan(gradeF);   roll = −0.25 · atan(tanBankF)      // gradeF, tanBankF: τ = 0.3 s
fov      = base + addSpeed · smoothstep(0.5, 1.0, v / vTop) + addBoost · kick
```

**Ducking under decks.** For every `bridges[]` entry, `duck` is 1 while the camera's own station (`s − D`) is inside `lower ± 4 m` and ramps to 0 over 25 m either side. With `clear` = upper deck underside − lower road height: `H = mix(H0, min(H0, clear − 1.6), duck)`, `θp ← mix(θp, 0.55·θp, duck)`, `D ← mix(D, 0.85·D, duck)`. Far and Overhead cameras fall back to this ducked chase while `duck > 0`.

**Shake** (trauma model): `trauma` ∈ [0, 1] decays at 1.6 /s. Offset = `trauma² · 0.25 m · (n1, n2, 0)` in camera space and roll `trauma² · 1.2° · n3`, where `n1..n3` are smooth noises of `renderTime · 22`. Sources: `bump` + `clamp(closing/12, 0.1, 0.6)` (own car involved); `boostFire` + 0.25; `deslot` + 0.8; re-slot + 0.15; tumble bounce + `0.3 · strength`; while over the limit trauma is held ≥ `0.25 · over`. A separate **edge rumble** adds `0.015 m · edge` at 45 Hz. The "Camera shake" setting scales all of it by 1, 0.5 or 0.

### 9.3 Far and Overhead (player-selectable; HUD camera button or key `C` cycles Chase → Far → Overhead)

| | Far | Overhead |
|---|---|---|
| Position | chase formula with `D0 × 1.5`, `H0 × 1.7`, `θp` 30° (portrait) / 22° (landscape) | `H` = 38 m (portrait) / 30 m (landscape) above the point `10 + 0.25·v` m ahead of the car along the track |
| Orientation | as chase | heading-up: yaw `ψc` with τ = 0.35 s, pitch −78° |
| FOV | base − 6°, same kicks × 0.5 | 50°, no kicks |
| Shake | × 0.5 | × 0.25 |

The choice is stored in settings per orientation.

### 9.4 Deslot camera (own car only)

| Phase | Time from the deslot tick | Behaviour |
|---|---|---|
| Hold | 0 → 0.15 s | position frozen; look-at snaps to the tumbling car (τ = 0.08 s) |
| Track | 0.15 s → `T − 0.50` | position eases (τ = 0.5 s) toward the point 9 m back along the exit tangent and 7 m up from the deslot position; look-at follows the tumbling car; FOV eases to base − 12° (a zoom) |
| Return | `T − 0.50` → `T − 0.05` | smoothstep blend of position, orientation and FOV to the chase pose computed for the re-slot point; springs are snapped to it at the end |

In Versus the deslot camera is reduced to: chase pose at the re-slot point, look-at blended 50 % toward the tumbling car.

### 9.5 Intro fly-in (state GRID, before the countdown)

3.2 s (1.2 s for restarts, Daily and Ranked retries; skipped by a tap). A Catmull-Rom path through: `K0` = 45 m from the venue landmark on the track side, 12 m up, looking at the landmark; `K1` = 40 m above the start line looking down the grid; `K2` = the chase pose. FOV 40° → base. The HUD fades in during the last 0.6 s. The countdown starts when it ends.

### 9.6 Trackside cameras (title attract mode, results backdrop, paused "look around" (stretch))

- **Placement** (built with the track): for every corner in `track.corners` at its apex station (middle of `[s0, s1]`), on the **outside**, at `d = ±(WB + 6)`, 2.2 m above the road; for every straight ≥ 150 m, at its midpoint, alternately low (2.2 m, 8 m off the deck) and "crane" (11 m up, 14 m off). A position is discarded if any other track sample is within `W + 2` in plan and within 8 m in height (it would be under or on another deck).
- **Framing**: look at the target car (τ = 0.10 s); `fov = clamp(2·atan(6 / distance), 12°, 50°)` (the car fills a constant 12 m frame: a long lens); tilt-shift radius × 1.8.
- **Switching**: the active camera is the one whose station is nearest ahead of the target car within [−20, +80] m; minimum shot length 2.5 s; hard cuts. Target: the leader in attract mode, the player on the results screen.
- Attract mode is a real race of six AI cars on the current league's first track with `render` at the current tier and the sim at normal speed; it restarts every 90 s.

### 9.7 Versus

Two views, each a chase camera with its own springs and its own `q`. Portrait device: bottom half player 1; top half player 2 with `rotate180` (render applies a 180° roll to that view's projection, so no CSS transform touches the canvas). Landscape: left / right, both upright. FOV kicks × 0.5. Reflections off, props at the Low count, tier features capped at Medium (§12.2).

### 9.8 Portrait and landscape

Handled entirely by §9.1. On rotation or resize the camera springs are **not** reset (parameters blend over 0.3 s). The minimum supported view is 280 CSS px on its short side (01 §8.4).

### 9.9 Showroom (garage, dealership, paint booth, car reveal)

Scene: a dark disc floor r 9 m (`M_GROUND` variant: `#0A0E1A`, Fresnel reflection of the studio cube, a soft contact shadow under the car), a turntable disc r 3.4 m with an emissive rim in the car's rail colour, and a studio environment cube rendered once from three emissive strip lights (14 × 1.2 m, `#FFFFFF × 4`, at 6 m height: left, right, overhead) on a vertical gradient `#05070D → #121829`; pools: one white, 1.2, r 8, above the car. Key light white 1.3 from `(0.4, −1, 0.5)`.

| Parameter | Portrait | Landscape |
|---|---|---|
| Orbit distance, FOV | 8.2 m, 38° | 7.0 m, 30° |
| Target | `(0, 0.55, 0)` | same |
| Framing | `setViewOffset` shifts the image up by 22 % of the view height (the panel covers the lower half) | shifts left by 18 % of the width (panel on the right) |
| Idle | azimuth turns 12°/s; elevation 16° | same |
| Drag | horizontal: azimuth (inertia, friction 3 /s); vertical: elevation 6°–35°; idle rotation resumes after 3 s | same |

Context presets (0.5 s ease, cancel on drag): Motor: az 150°, el 10°, 6.5 m (rear three-quarter, low). Tires: az 70°, el 6°, 4.2 m (wheel close-up). Magnet: az 15°, el 4°, 5.5 m (the guide). Brakes: az 55°, el 8°, 4.6 m. Capacitor: az 180°, el 22°, 6.0 m (light strips). Chassis: az 90°, el 10°, 7.5 m (profile). Paint: az 35°, el 18°, 8.2 m. A new car is revealed with a 2 s orbit from az 200° to 35° while the studio lights fade up.
