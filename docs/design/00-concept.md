# Voltline — concept brief (v0, creative direction)

This is the fixed creative direction. Domain designers deepen it; they do not replace it.

## Pitch
A 3D slot-racing game for phones. Cars are locked into lanes of a miniature raceway; you control the **throttle**, **lane changes** and a **boost**. Too fast into a corner and the tail slides out; stay over the limit and the car **deslots** and flies off the track. The fastest way round is to ride the very edge of grip, and riding that edge is also what charges your boost.

Original game. No real brands, no real car names, no recreation of any existing slot-racing game or toy line.

## Pillars
1. **One thumb, real skill.** Hold to go, release to brake. Easy to start, hard to master. Every corner is a small bet.
2. **Wheel-to-wheel racing, not a parallel time trial.** Cars share lanes, bump, draft, block and overtake.
3. **A spectacle.** Glowing rails, sparks, glossy track, night-lit miniature venues, a dramatic chase camera. It must look impressive in a screenshot and in motion.
4. **Always another reason to race.** Stars, medals, upgrades, tuning, rivals, rating ladder, daily challenge, ghosts, local head-to-head.

## Platform constraints (hard)
- Static site, installable PWA, hosted on GitHub Pages. No backend, no accounts, no network needed after first load.
- Plain ES modules, no build step. Three.js vendored locally (three 0.187, import map). Persistent data in localStorage.
- Phone first, portrait first (one-thumb play). Must also work in landscape and on desktop (keyboard).
- Target 60 fps on a mid-range phone from the last four years. Adaptive quality.
- All art, geometry, textures, sounds and music are procedural (generated in code). No downloaded assets.

## Core loop (moment to moment)
- The car follows its lane automatically. Input is throttle (binary: held or not), lane change request (left/right), boost.
- **Grip.** Lateral demand is v²·κ (κ = lane curvature). Each car has a grip limit a_max (tires, magnet downforce, banking, surface).
  ρ = v²|κ| / a_max.
  - ρ < ~0.85: planted.
  - ~0.85–1.0, the **edge**: tail slides out, sparks fly, boost charges faster the closer to 1.0. This is where good drivers live.
  - ρ > 1.0: a **stability** buffer drains (faster the further over). At zero the car deslots. Stability recovers when back under the limit. Brief overshoots are survivable; sustained ones are not.
- **Deslot.** The car tumbles off in 3D, then is re-slotted where it left after a time penalty, briefly intangible.
- **Lanes.** Tracks have 3 lanes (some 2 or 4). Lane changes happen only in marked **lane-change zones** on straights, so you commit to a lane before each corner. Inside lane is shorter but tighter (slower); outside is longer but faster. A request is "armed" and executes at the next zone if the target lane is clear.
- **Same-lane contact.** Cars cannot pass through each other. Rear-ending transfers some speed to the car ahead and destabilises both; a hit mid-corner can deslot the car in front (or you).
- **Drafting.** Close behind a car in the same lane: less drag, faster boost charge.
- **Boost.** A meter charged by edge-riding, drafting, clean laps and charge strips. Firing it raises power for a short time. Boosting into a corner is how you deslot.
- **Track features** (candidates; the gameplay designer picks the v1 set): banked curves, hills and crests (car goes light at a crest = less grip), bridges/overpasses (figure-8 layouts), chicanes, hairpins, charge strips in one lane, slick patches in one lane, squeeze sections (lanes merge), jumps (minimum speed gate), tunnels.

## Controls
- Touch, one thumb: hold anywhere = throttle; flick left/right while holding or not = lane request; flick up = boost. Optional on-screen lane/boost buttons for the other thumb.
- Keyboard: Space/Up = throttle, Left/Right = lane, Shift/X = boost.
- Local versus: two players on one phone, one at each end, each with their own half of the screen (top half rotated 180°).

## Modes (candidates)
Race (vs 5 AI), Time Attack (medal times + ghost), Elimination, Duel (1v1 rival/boss), Edge Run (style/drift score), Overtake Rush. Plus Daily Challenge (seeded track, same for everyone that day), Ranked ladder (endless, adaptive), Versus (2 players, one device), Ghost challenge links (a URL that carries a lap so a friend can race it).

## Meta (candidates)
- **Career:** leagues of events on hand-built tracks; each event has 3 star objectives; stars unlock leagues; each league ends in a rival duel.
- **Cars:** several original cars with different base stats and silhouettes, unlocked through career and coins.
- **Upgrades:** per car: Motor, Tires, Magnet/Guide (stability), Brakes, Boost capacitor, Chassis. **Tuning:** gear ratio (acceleration vs top speed) and magnet strength (grip vs drag) per track.
- **Cosmetics:** paint, rail-glow colour, spark colour.
- **Missions & achievements:** three daily missions, long-term achievements.
- **Driver rating:** an Elo-style number and rank tiers from ranked races against rated AI drivers.

## Competitive design intent
- AI drivers use the same physics and the same inputs as the player. Named drivers with distinct styles (late brakers, blockers, clean and consistent, wild). They make human mistakes. No hidden speed cheats; any catch-up assist must be mild and must be off in ranked play.
- Time Attack has fixed medal times per track per car class, plus a personal-best ghost.
- Ghost challenge links must work with no server: the lap is encoded in the URL.

## Art direction seed
"Electric miniature raceway at night." Glossy dark track, each lane's rail glows; neon-edged barriers; cars with emissive light strips, headlights and brake lights; sparks from the guide when sliding; bloom; a slight tilt-shift miniature look; fog and depth. Venues change the palette, lighting and props: for example a workshop table under a lamp, a neon arcade, a night city rooftop, a desert canyon at dusk, an ice cave. Everything procedural.

## Audio seed
Web Audio only. Electric motor whine per car (pitch follows speed, louder on boost), tyre/guide squeal on the edge, sparks, bumps, deslot crash, crowd/air on passes, UI sounds, adaptive synth soundtrack that intensifies with position and final lap.

## Technical seed
- `src/core/*`: deterministic, fixed-timestep simulation with **no DOM and no Three.js imports**, runnable in Node for automated balance tests and bots. Track = pieces → sampled per-lane tables (position, tangent, curvature, bank, elevation, arc length), zones and features.
- `src/render/*`: Three.js scene, post-processing, cameras, effects. Reads sim state, never mutates it.
- `src/meta/*`: save data, career, economy, missions, rating (no DOM, Node-testable).
- `src/ui/*`: DOM screens and the in-race HUD.
- `src/audio/*`: Web Audio.
- Units: metres and seconds, "full-scale equivalent" (car about 4 m long, lane spacing about 3 m, corner radii 10–60 m, top speeds 40–90 m/s, laps 15–45 s).

## Non-goals
Online multiplayer, accounts, ads, in-app purchases, real brands, free steering, car damage models.
