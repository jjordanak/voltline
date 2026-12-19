# Voltline

An original 3D slot-racing game for phones, made as an installable web app. Your car is locked into a lane of a
glowing miniature raceway; you work the throttle, the lane changes and a boost. Too fast into a corner and the tail
slides out; stay over the limit and the car leaves the slot and tumbles off the track. Riding the edge of grip is the
fastest way round, and it is also what charges your boost.

**Play: https://jjordanak.github.io/voltline/**

It runs in the browser on phones, tablets and desktops, and works offline after the first visit. No account, no
ads, no network needed once installed. Progress is kept on the device.

<p>
  <img src="icons/screenshot-1.png" width="200" alt="Wheel to wheel at the Grand Volt finale">
  <img src="icons/screenshot-2.png" width="200" alt="A three-car pack on the canyon track">
  <img src="icons/screenshot-3.png" width="200" alt="Leading through the ice cave">
</p>

## Install it

- **iPhone / iPad (Safari):** open the link, tap **Share**, then **Add to Home Screen**. Launch it from the new icon.
  Do this if you want to keep your progress: Safari deletes a website's saved data when you have not opened it for
  7 days, but not the data of a Home Screen app. (Profile → save data also lets you export and import a save.)
- **Android (Chrome):** open the link, then tap **Install app** (or menu ⋮ → **Add to Home screen** → Install).
- **Desktop (Chrome / Edge):** use the install icon in the address bar, or just play in the tab.

## Controls

| | Touch (one thumb) | Keyboard |
|---|---|---|
| Throttle | hold anywhere; let go to brake | Space, ↑ or W (hold) |
| Change lane | flick left / right | ← / →, A / D |
| Boost | flick up | Shift or X |
| Pause | the pause button | Esc or P |
| Restart | from the pause menu | hold R |

Lane changes happen only in the marked change zones on straights: a flick arms the change and it happens at the next
zone if the lane is clear. On-screen lane and boost buttons are on by default (Settings can hide them or mirror them
for the left hand). In two-player Versus each player has half the screen: on a phone in portrait the top half is
turned round for the player opposite; on a keyboard player 1 uses W / A / D and S or Left Shift, player 2 the arrow
keys and ↓ or Right Shift.

## Modes

- **Career:** six leagues of events across six venues, three stars to win in every event, each league closed by a
  duel with its rival. Events are Race, Time Attack, Elimination, Edge Run (style score), Overtake Rush and Rival Duel.
- **Garage:** ten cars in four classes, upgrades, per-track tuning (gearing and magnet), paint, glow and spark colours.
- **Time Attack:** bronze, silver, gold and Volt medal times per track and car class, racing your best-lap ghost or a medal ghost.
- **Ranked:** an endless rating ladder of races against AI drivers.
- **Daily:** a challenge on a seeded track that is the same for everyone that day, plus three daily missions.
- **Ghosts:** share a lap as a link; a friend who opens it races your ghost.
- **Versus:** two players on one device.

## Run it locally

There is no build step and nothing to install: it is plain ES modules plus a vendored copy of three.js. Serve the
folder with any static web server and open `index.html`, for example:

```sh
python3 -m http.server 8000      # then open http://localhost:8000/index.html
```

All URLs are relative, so it also works from a sub-folder (that is how GitHub Pages serves it at `/voltline/`).
While developing, add `?nosw=1` to the URL: the service worker serves cached files first, so an edit is not seen
until `node tools/build-sw-list.mjs` has rebuilt the file list and the new worker has taken over.
`?debug=1` exposes a debug handle (`window.__vl`); `?shot=1&track=T3&t=14` renders a deterministic still of an
all-AI race. Both are described at the top of `src/app/debug.js`.

## Tests

Needs Node 18 or newer.

```sh
node --test tests/                    # unit and integration tests (physics, AI, career, saves, UI logic, ...)
node tools/build-sw-list.mjs --check  # the offline file list matches the shipped files
node tools/smoke.mjs --all            # the whole game in headless Chromium: first session, offline reload,
                                      # deterministic screenshot (needs Python 3 with Playwright and Chromium)
```

Run `node tools/build-sw-list.mjs` after adding, removing or changing any shipped file.

## Credits

- [three.js](https://threejs.org/) r187, MIT licence (`lib/THREE-LICENSE.txt`), vendored in `lib/`.
- Everything else is made in code: the tracks, cars, venues, textures, effects, sound effects and music are all
  procedural. There are no downloaded assets, sound files or web fonts (the only image files are the app icons and
  these screenshots, rendered from the game itself), and the game makes no requests to other sites.
- Voltline is an original game: no real brands, cars or existing slot-racing games are depicted.

Built with [Claude](https://claude.com/claude-code), Anthropic's AI model, working as a team of coding agents.
