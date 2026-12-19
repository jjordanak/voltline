// Voltline — same-lane contact and drafting (01-gameplay.md §6).

import {
  CAR_LEN, CONTACT_DD, BUMP_PUSH_DV, RESTITUTION, BUMP_HIT, BUMP_FRONT_FACTOR, BUMP_FRONT_CAP, BUMP_REAR_FACTOR,
  BUMP_REAR_CAP, BUMP_COOLDOWN, BUMP_PHI_KICK, BUMP_PHI_KICK_DV, PUSH_EVENT_INTERVAL, CONTACT_PASSES,
  DRAFT_FULL, DRAFT_MIN_V, DRAFT_DD,
} from '../constants.js';
import { wrap } from '../math.js';
import { laneGap } from './physics.js';
import { RACING, tangible } from './car.js';
import { emit } from './events.js';

const NEAR = CAR_LEN + 8;

/**
 * Tick step 2, draft part (01 §6.3): for every tangible racing car find the nearest tangible car directly
 * ahead (|Δd| < 1 m) and set `draft` 0..1 and `draftTarget`. Uses the positions of the end of the last tick.
 * @param {object} R race internals
 * @returns {void}
 */
export function computeDraft(R) {
  const track = R.track;
  const cars = R.cars;
  const n = cars.length;
  const L = track.L;
  const len = R.draftLen;
  for (let i = 0; i < n; i++) {
    const r = cars[i];
    let draft = 0;
    let target = -1;
    if (r.mode === RACING && !r.ghost && r.v >= DRAFT_MIN_V) {
      let best = len + CAR_LEN;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const f = cars[j];
        if (!tangible(f)) continue;
        let dd = r.d - f.d;
        if (dd < 0) dd = -dd;
        if (dd >= DRAFT_DD) continue;
        let ds = f.s - r.s;
        if (ds < 0) ds += L;
        if (ds > len + NEAR) continue;
        const g = laneGap(track, r.s, f.s, 0.5 * (r.d + f.d));
        if (g > 0 && g < best) {
          best = g;
          target = j;
        }
      }
      if (target >= 0) {
        const gap = best - CAR_LEN;
        draft = (len - gap) / (len - DRAFT_FULL);
        if (draft > 1) draft = 1; else if (draft < 0) draft = 0;
        if (draft === 0) target = -1;
      }
    }
    if (draft > 0) {
      if (r.draft <= 0) emit(R, { type: 'draftEnter', car: r.id, ci: r.index, target: cars[target].id });
      r.lastDraftTime = R.time;
    } else if (r.draft > 0) {
      emit(R, { type: 'draftExit', car: r.id, ci: r.index });
    }
    r.draft = draft;
    r.draftTarget = target;
  }
}

function kick(car, amount) {
  if (car.phi > 0) car.phi += amount;
  else if (car.phi < 0) car.phi -= amount;
  else if (car.kPhys > 0) car.phi = amount;
  else if (car.kPhys < 0) car.phi = -amount;
  else car.phi = car.index % 2 === 0 ? amount : -amount;
}

/**
 * Tick step 5 (01 §6.1): resolve same-lane contacts among tangible cars on their current positions. Position
 * fix, push below 1.5 m/s closing, partly elastic bump above with stability hits, a slide kick and a 0.35 s
 * pair cooldown. Up to three passes so chains settle front to back.
 * @param {object} R race internals
 * @returns {void}
 */
export function resolveContacts(R) {
  const track = R.track;
  const cars = R.cars;
  const n = cars.length;
  const list = R.scratch;
  let m = 0;
  for (let i = 0; i < n; i++) if (tangible(cars[i])) list[m++] = cars[i];
  if (m < 2) return;
  // Front to back: insertion sort by progress, ties to the lower index.
  for (let i = 1; i < m; i++) {
    const c = list[i];
    let j = i - 1;
    while (j >= 0 && (list[j].p < c.p || (list[j].p === c.p && list[j].index > c.index))) {
      list[j + 1] = list[j];
      j--;
    }
    list[j + 1] = c;
  }
  const L = track.L;
  for (let pass = 0; pass < CONTACT_PASSES; pass++) {
    let any = false;
    for (let i = 0; i < m - 1; i++) {
      for (let j = i + 1; j < m; j++) {
        const a = list[i];
        const b = list[j];
        let dd = a.d - b.d;
        if (dd < 0) dd = -dd;
        if (dd >= CONTACT_DD) continue;
        let ds = a.s - b.s;
        if (ds < 0) ds = -ds;
        if (ds > 8 && ds < L - 8) continue;
        const g = laneGap(track, a.s, b.s, 0.5 * (a.d + b.d));
        const dist = g < 0 ? -g : g;
        if (dist >= CAR_LEN) continue;
        // b ahead of a when g > 0; exactly level: the car listed first (further along) is the front car.
        const F = g > 0 ? b : a;
        const Rr = g > 0 ? a : b;
        // Position fix: the rear car is moved back until the lane distance is exactly CAR_LEN. The station
        // step uses the curvature under the rear car; one correction covers a curve starting inside the gap.
        Rr.p -= (CAR_LEN - dist) / (1 - Rr.d * Rr.kGeom);
        Rr.s = wrap(Rr.p, L);
        for (let it = 0; it < 2; it++) {
          const g2 = laneGap(track, Rr.s, F.s, 0.5 * (a.d + b.d));
          if (g2 >= CAR_LEN - 1e-9) break;
          Rr.p -= (CAR_LEN - g2) / (1 - Rr.d * Rr.kGeom);
          Rr.s = wrap(Rr.p, L);
        }
        any = true;
        const c = Rr.v - F.v;
        if (c <= 0) continue;
        const mR = Rr.stats.mass;
        const mF = F.stats.mass;
        const vcm = (mR * Rr.v + mF * F.v) / (mR + mF);
        const key = Rr.index < F.index ? Rr.index * n + F.index : F.index * n + Rr.index;
        if (c < BUMP_PUSH_DV || R.time < R.pairCool[key]) {
          Rr.v = vcm;
          F.v = vcm;
          if (R.time >= R.pairPush[key]) {
            R.pairPush[key] = R.time + PUSH_EVENT_INTERVAL;
            emit(R, { type: 'bump', rear: Rr.id, front: F.id, closing: c, kind: 'push' });
          }
          continue;
        }
        Rr.v = vcm - (RESTITUTION * c * mF) / (mR + mF);
        F.v = vcm + (RESTITUTION * c * mR) / (mR + mF);
        const base = BUMP_HIT * c;
        let hitF = (base * BUMP_FRONT_FACTOR * 2 * mR) / (mR + mF);
        let hitR = (base * BUMP_REAR_FACTOR * 2 * mF) / (mR + mF);
        if (hitF > BUMP_FRONT_CAP) hitF = BUMP_FRONT_CAP;
        if (hitR > BUMP_REAR_CAP) hitR = BUMP_REAR_CAP;
        if (F.mode === RACING) F.S -= hitF;
        if (Rr.mode === RACING) Rr.S -= hitR;
        const k = BUMP_PHI_KICK * (c < BUMP_PHI_KICK_DV ? c / BUMP_PHI_KICK_DV : 1);
        kick(F, k);
        kick(Rr, k);
        R.pairCool[key] = R.time + BUMP_COOLDOWN;
        R.pairPush[key] = R.time + PUSH_EVENT_INTERVAL;
        F.lapClean = false;
        Rr.lapClean = false;
        Rr.hitsGiven += 1;
        F.hitsTaken += 1;
        F.hitBy = Rr.index;
        F.hitTime = R.time;
        Rr.hitBy = F.index;
        Rr.hitTime = R.time;
        emit(R, { type: 'bump', rear: Rr.id, front: F.id, closing: c, kind: 'bump', hitFront: hitF, hitRear: hitR });
      }
    }
    if (!any) break;
  }
}
