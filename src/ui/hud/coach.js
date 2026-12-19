// Voltline HUD — the shakedown coach (01-gameplay.md §14.1, 02 §12): WHEN each of the three prompts appears.
// Pure (no DOM): it calls `onPrompt(id, opts)` / `onHide(id)`; the app wires those to ui.tutorial.prompt / hide.
//
//   hold     on the grid, until the car is moving
//   corner   before the first corner that needs a lift. On Lamp Loop held flat out that is corner 2: the lift
//            point is at station 195–200 (01 §14.1) and the prompt appears a reading time earlier
//   lane     on the longest lane-change zone of the track (Lamp Loop: the back straight, stations 297–432),
//            not on the short zone just after the start
// Never two at once, never pausing the race. A deslot shows the one-line explanation, the re-slot its follow-up.

import { LC_LEN } from '../../core/index.js';
import { createCornerCue } from './cues.js';

/** The corner prompt appears this long before the lift point, seconds. */
export const COACH_READ_T = 1.6;
/** Only a corner that would take the car to this load ratio without a lift earns the prompt. Lamp Loop's bowl
 *  peaks at 1.01 from a standing start (01 §14.1) and must NOT trigger it: holding through it is lesson one. */
export const COACH_RHO = 1.08;
/** Each prompt is shown at most this many times before the coach gives up on it. */
export const COACH_MAX_SHOWS = 3;

function forward(L, from, to) {
  let d = to - from;
  d -= Math.floor(d / L) * L;
  return d;
}

/**
 * Create the shakedown coach for one car.
 * @param {{ track: object, stats?: object, carIndex: number, onPrompt: (id: string, opts?: object) => void,
 *   onHide: (id: string) => void, prompts?: string[] }} o
 *   prompts: which of 'hold', 'corner', 'lane' are still to be taught (default all three)
 * @returns {{ update: (cur: object, events: object[]) => void, current: () => string|null,
 *   done: () => string[], zone: { s0: number, s1: number }|null }}
 */
export function createCoach(o) {
  const track = o.track;
  const L = track.L;
  const me = o.carIndex;
  const cue = createCornerCue(track, o.stats, { rho: COACH_RHO });
  const want = new Set(o.prompts || ['hold', 'corner', 'lane']);
  const shows = { hold: 0, corner: 0, lane: 0 };
  const done = new Set();
  let current = null;
  let shownAt = 0;
  let cornerOf = -1;

  let zone = null;
  for (const z of track.zones || []) if (!zone || z.s1 - z.s0 > zone.s1 - zone.s0) zone = z;

  function show(id, time) {
    if (current === id) return;
    if (current) o.onHide(current);
    current = id;
    shownAt = time;
    shows[id]++;
    o.onPrompt(id);
  }

  function hide(id, learned) {
    if (current !== id) return;
    current = null;
    o.onHide(id);
    if (learned || shows[id] >= COACH_MAX_SHOWS) done.add(id);
  }

  const open = (id) => want.has(id) && !done.has(id);

  function update(cur, events) {
    const car = cur.cars[me];
    const t = cur.time;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.ci !== me) continue;
      if (e.type === 'deslot') {
        if (current) hide(current, false);
        o.onPrompt('deslot', { duration: 2600 });
      } else if (e.type === 'reslot') {
        o.onPrompt('reslot', { duration: 2600 });
      } else if (e.type === 'laneArmed' && current === 'lane') {
        hide('lane', true);
      } else if (e.type === 'finish') {
        if (current) hide(current, false);
        o.onPrompt('finish', { duration: 3000 });
      }
    }
    if (car.finished || car.mode === 'DESLOTTED') return;

    // 1. Hold to go.
    if (open('hold')) {
      if (car.v > 8) hide('hold', true);
      else if (current === null && cur.state !== 'DONE') show('hold', t);
      if (current === 'hold') return;
    }
    if (cur.state !== 'RUNNING' && cur.state !== 'FINISHING') return;

    // 2. Lift before the corner.
    if (current === 'corner') {
      const c = track.corners[cornerOf];
      const pastApex = c ? forward(L, c.sApex, car.s) < L / 2 : true;
      const lifted = !car.throttle && t - shownAt > 0.3;
      if (lifted || pastApex) hide('corner', lifted);
      return;
    }
    if (open('corner') && current === null && car.throttle && car.mode === 'RACING') {
      const bp = cue.brakePoint(car, true);
      if (bp >= 0 && forward(L, car.s, bp) < COACH_READ_T * car.v) {
        // The corner the lift is for: the first one that starts at or after the lift point.
        cornerOf = -1;
        let bestD = Infinity;
        for (let i = 0; i < track.corners.length; i++) {
          const d = forward(L, bp, track.corners[i].s1);
          if (d < bestD) {
            bestD = d;
            cornerOf = i;
          }
        }
        show('corner', t);
        return;
      }
    }

    // 3. Flick to change lane, on the longest zone.
    if (zone) {
      const inZone = forward(L, zone.s0 - 30, car.s) < (zone.s1 - LC_LEN - 20) - (zone.s0 - 30);
      if (current === 'lane') {
        if (!inZone) hide('lane', false);
      } else if (open('lane') && current === null && inZone && car.mode === 'RACING') {
        show('lane', t);
      }
    }
  }

  return { update, current: () => current, done: () => Array.from(done), zone };
}
