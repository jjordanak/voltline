# Status — visual director (look pass over src/render/**)

STATE: COMPLETE 2026-12-19. `node --test tests/` → 508 pass, 0 fail (215 s); new `tests/render/visual-director.test.mjs` 4 pass.
`node tools/smoke.mjs` → SMOKE OK; `node tools/smoke.mjs --shot` → the two `?shot=1` pictures byte-identical.
Every picture claim comes from `tools/shot.py` screenshots (SwiftShader, DPR 1) that were looked at.

## Battery (before / after, same script, same frames)
- Driver `/tmp/vd/battery.py <out> portrait|landscape [tracks] [cams]`: one shot.py browser per orientation; each frame is the
  app's own `runShot` (`?shot=1&track=T&t=…&cam=…&q=high`) re-run in the page. T1–T11 × chase / far / trackside × 390×844 and
  844×390 (66 frames), plus `/tmp/vd/extras.sh` (title over the attract race, garage showroom, `hud=1` on T3 / T7 / T11 portrait,
  T5 / T9 landscape). Stats: `/tmp/vd/stats.py` (share of pixels with every channel < 10, mean luma).
- Before: `/tmp/vd/before/*.png`; after: `/tmp/vd/after/*.png`. Side by side: `/tmp/vd/cmp_p_T1.png … cmp_p_T11.png`,
  `cmp_l_T1_T2.png … cmp_l_T11.png`, `cmp_l_T9T11_final.png`, `cmp_ui_p.png`, `cmp_ui_l.png`; crops `crop_slick2.png` (T2 oil),
  `crop_st.png` (car studio gain 0 / 1 / 2.5), `exp_env.png` (road env × 1 / 4 / 12).
- Pure-black share of race frames: portrait mean 24.8 % → 3.7 % (worst 40.7 → 18.5 %), landscape 16.8 → 3.1 % (42.8 → 24.5 %);
  mean luma 41.9 → 55.8 / 50.1 → 63.0; pixels clipped at white unchanged (0.2–1.3 %).
- Budgets unchanged: draw calls, triangles and post passes identical frame for frame (e.g. T11 33 / 73.9k / 10, T7 41 / 65.0k / 10
  at high; T2 low 28 / 36.4k / 6). No new draw call, pass or target; three `pow`s per pixel in the final pass, a few ALU ops in
  the road and car shaders.

## The five things that hurt the look most (as found) and what was done
1. **Crushed blacks.** The grade's contrast pivoted at 0.5 in LINEAR light (sRGB 0.735): at k 1.06 everything under linear 0.03
   (sRGB ≈ 48) became (0, 0, 0), 20–40 % of every frame: road, barriers, plinths, dark paint. FIXED: display-space S-curve about
   0.42 (power below, mirror above, white stays white), × `CONTRAST_BASE` 1.14 (post.js) to keep the night punch.
2. **The road was a flat black void** in the lower third of every chase frame. FIXED: `ROAD_ENV_GAIN` 3 (track.js; × 4 looked
   wetter, × 12 went milky and blotchy) and a broad faint rail wash over each lane (road.js §8). Wet sheen and blurred lights
   now show (best on T9 / T10 / T5 / T6).
3. **Cars read flat, metallics muddy, glass black** (the env cube is dim in every night venue). FIXED: `carStudio.js` adds a
   horizon band + overhead softbox to M_CAR's image-based specular radiance (so Fresnel / roughness / metalness weight it),
   colours from each venue's key / sky / hemisphere at fixed luminance (`CAR_STUDIO { HORIZON 3.2, TOP 1.2 }`).
4. **The workshop oil slick (T2) looked like a rendering glitch** (red / green / blue blotches over the whole patch). FIXED:
   thin-film colour only in thin swirls and along the rim over a dark pool; the pool's env reflection blurred (LOD ≥ 2.5, no
   wobble): the cube is captured at the track centre, so a sharp mirror showed unrelated scenery as noise.
5. **Black silhouettes in venue foregrounds**: T9's tunnel ribs read as black hooks over a third of the frame; Finals Night stands
   were black monoliths. FIXED: ribs in the venue support colour × 1.5 (capped 0.16 linear; fx/extras.js); five row-light strips
   per stand (venues/finale.js, in the existing glow mesh).
NOT fixed (judged too risky to retune in this pass): trackside site choice in portrait sometimes frames the cars small behind a
nearer deck's supports with a building filling half the frame (T5, T10); see known gaps.

## Files changed
src/render/shaders/post.js (grade), src/render/post.js (`CONTRAST_BASE`), src/render/track.js (`ROAD_ENV_GAIN`),
src/render/shaders/road.js (slick, rail wash), src/render/carStudio.js (NEW: `CAR_STUDIO`, `setLum(color, lum)`,
`injectCarStudio(shader, shared)`), src/render/renderer.js (shared `uCarStudioH / uCarStudioT`, set in `applyStyle`; car hook
key `vl-pools-2`), src/render/fx/extras.js, src/render/venues/finale.js, tests/render/visual-director.test.mjs (NEW).
Outside my area: `node tools/build-sw-list.mjs` regenerated sw-files.js and index.html's modulepreload block (new shipped file);
3 lines in docs/DECISIONS.md. No styles/** change was needed: HUD, title and garage text stay readable over the new frames.

## Review fixes held (re-checked in the battery)
Near-camera fade (T11 chase: the faded open-wheeler stays a faint LOD0 ghost), smoke lift, boost blur / chequer, trackside sight
lines and deslot-camera code untouched; `?shot=1` deterministic; showroom renders as before (its grade goes through the new curve).

## Known gaps
- Trackside portrait framing (above). Title attract race and garage barely change (the attract scene is lit by its own venue).
- T11 / rooftop road still reads mostly black in chase views (the rooftop env cube has little to reflect); low tier reads a
  little lighter grey than high (smaller, blurrier env cube).
- Never seen on a real GPU / phone or at DPR > 1. The S-curve and studio gains were judged on SwiftShader only.
- The static server on :8777 started by my first shot.py call was still serving another engineer's browser at the end; not killed.

## Three things most likely to be wrong
1. `CONTRAST_BASE` 1.14 and the lifted shadows on a real OLED phone: if night venues look grey, raise the base (no clipping risk).
2. `CAR_STUDIO` gains in bright venues (canyon, workshop): paint may look slightly chalky on flat roofs; lower `TOP` first.
3. `ROAD_ENV_GAIN` 3 under a venue whose env cube is bright (none today): would turn the road milky; make it per-venue then.
