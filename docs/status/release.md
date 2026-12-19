# Status — release (publish as a static site at https://jjordanak.github.io/voltline/)

STATE: COMPLETE 2026-12-19. Every check below passed on the final tree (after the fixes); every screenshot named was
looked at. Machine: 2 cores, headless Chromium, software WebGL (2–3 fps at DPR 2).

## Checklist with evidence (final runs)
1. Tests and tooling
   - `node --test tests/` → 508 tests, 508 pass, 0 fail (213 s). Run before and after the fixes.
   - `node tools/build-sw-list.mjs --check` → up to date, 209 files, version ab99b34b0a3a, 197 modules preloaded
     (regenerated twice: the manifest changed).
   - `node tools/smoke.mjs --all` → SMOKE OK, 41 ok / 0 failed (portrait 390×844); `--all --size 844x390` → 41 ok / 0.
2. Sub-path (`python3 -m http.server 8791` from ~/code, app at `/voltline/`)
   - /tmp/rel/smoke-sub.mjs = tools/smoke.mjs with its URLs moved under `/voltline/` (main + shot through the python
     server, offline through a quit-able server rooted at ~/code, second load at the directory URL `/voltline/?debug=1`,
     i.e. the manifest's start_url). `--all` → 41 ok / 0: first session, reload keeps the save, SW scope
     `http://127.0.0.1:…/voltline/`, precache 209/209, offline boot + 3D scene + lazily imported cars + shakedown,
     `?shot=1` twice byte-identical. Landscape first session → 28 ok / 0. Screenshots offline.png, shot-1.png looked at.
   - Audit (/tmp/rel/audit.py: every request and console message through boot, a quick race on T6 to results, garage):
     205 requests, 0 off-origin, 0 outside `/voltline/`, 0 failed. Same in 844×390.
   - Code grep: no absolute path in index.html, sw.js, manifest, src/, styles/ (only `location.origin + pathname` for
     share links, which gives `https://jjordanak.github.io/voltline/`). No absolute path needed fixing.
3. Manifest / head (Chrome's own parse via CDP `Page.getAppManifest` under `/voltline/`: 0 errors,
   `Page.getInstallabilityErrors`: none)
   - name, short_name, description, start_url `./`, scope `./`, display fullscreen + display_override
     [fullscreen, standalone, minimal-ui], orientation any, background/theme #05070D, icons 192 + 512 as any and
     maskable (sizes match the PNGs, shell test), SVG any. icon-512 looked at: full-bleed, car inside the safe zone.
   - FIXED: `id` was `./` → parsed as `http://host/` (an id resolves against the start URL's ORIGIN): on
     jjordanak.github.io every PWA with that id would share one identity. Now `voltline/` → parsed `…/voltline/`.
   - ADDED: `screenshots`, three narrow 780×1688 PNGs (icons/screenshot-1..3.png) of real races (debug flow: quick race,
     bot driving, quality high, HUD + touch buttons, 390×844 DPR 2): Grand Volt finale (wheel to wheel, sparks), Dry
     Wash canyon (three-car pack into a crest), Glacier Helix ice cave (leading on the edge). Chosen from 10 candidates,
     all looked at; the `?shot=1` stills were rejected because their HUD reads "LAP 1/99". Not precached.
   - index.html already had apple-touch-icon (180 RGB), apple-mobile-web-app-capable / status-bar-style / title,
     mobile-web-app-capable, theme-color, viewport-fit=cover. Unchanged.
4. Console: 0 errors, 0 page errors, 0 app warnings on boot, in a race and in the garage (both orientations). The only
   warnings are 4 × "GL Driver Message … GPU stall due to ReadPixels" from Chromium itself: a bare page that only
   clears a WebGL2 canvas (/tmp/rel/bare.py) prints the same 4 lines, and hooking readPixels / getImageData showed no
   app call before the first one (software compositing reads the WebGL frame back). Not reproducible from app code.
5. README.md written (what it is, live link, iPhone / Android / desktop install, controls, modes, local run, tests,
   credits: three.js r187 MIT, everything else procedural, built with Claude). Every feature named was checked in code.
6. This note.

## Edits (smallest safe; JSON cannot hold a comment, so manifest edits are listed here)
- manifest.webmanifest: `id` "./" → "voltline/"; `screenshots` block added.
- icons/screenshot-1.png, -2.png, -3.png (new, 1.2–1.3 MB each, RGB).
- tests/app/shell.test.mjs (two `// FIX(release)`): a PNG in icons/ may be a manifest screenshot; screenshots must
  exist, match their `sizes`, two or more narrow.
- .nojekyll (new, empty): GitHub Pages serves the tree as it is, no Jekyll pass.
- sw-files.js regenerated (tool). README.md, docs/status/release.md new. docs/DECISIONS.md one 2026-12-19 line.

## Test on a real phone (nothing here has a GPU, a touch screen or Safari)
- iPhone Safari: Share → Add to Home Screen; icon and name right; launches full screen with the notch / home bar
  clear (viewport-fit=cover, safe-area insets); progress survives closing it; offline in flight mode after one visit.
- Android Chrome: install prompt shows the three screenshots and the icon; installed app opens at `/voltline/`
  full screen; maskable icon not cropped badly by the launcher's shape.
- Frame rate on a mid-range phone (Settings → Show frame rate), the first-frame shader stall, rotation mid-race,
  sound actually audible and balanced (nobody has heard it), one-thumb flicks (lane / boost) feel right.
- Two-player Versus on one phone in portrait (top half rotated), and a ghost link opened from a messaging app.
- After a later deploy: the update toast appears on the title screen and the new version loads (never run on a CDN).

## Known gaps
- The sub-path harness and audit live in /tmp/rel (not in the repo); recipe above. tools/smoke.mjs itself still only
  serves the repo root.
- GitHub Pages caching (max-age 600) and HTTP/2 were not reproduced; the SW install retries past caches by design.

## Three things most likely to be wrong
1. Another engineer changes a shipped file after this note without re-running `node tools/build-sw-list.mjs`
   (a visual-director pass landed today); smoke and the shell test catch it, so re-run both right before the push.
2. The `display: fullscreen` default hides the Android status bar; if players dislike it, swap to standalone.
3. Store screenshots are taken in software WebGL at quality high; a real phone on auto quality may look a little
   different (less bloom) from them.
