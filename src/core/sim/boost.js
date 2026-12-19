// Voltline — the boost meter (01-gameplay.md §7): charge sources, cells, firing, the 0.35 s request buffer.

import {
  DT, METER_MAX, CELL_CU, EDGE_CHARGE, EDGE_CHARGE_RHO_MAX, EDGE_HI, DRAFT_CHARGE, STRIP_RATE, BOOST_BUFFER,
  BOOST_STACK_MAX,
} from '../constants.js';
import { RACING } from './car.js';
import { emit } from './events.js';

/**
 * Add charge to a car's meter (already multiplied by chargeMul by the caller where the rule says so). Charge
 * above the capacity is lost; `cellFilled` fires each time the meter crosses a multiple of 25 cu upward.
 * @param {object} R race internals
 * @param {object} car
 * @param {number} amount cu to add (> 0)
 * @returns {void}
 */
export function addCharge(R, car, amount) {
  if (!(amount > 0)) return;
  const before = car.cu;
  let cu = before + amount;
  if (cu > METER_MAX) cu = METER_MAX;
  car.cu = cu;
  const c0 = Math.floor(before / CELL_CU + 1e-9);
  const c1 = Math.floor(cu / CELL_CU + 1e-9);
  if (c1 > c0) emit(R, { type: 'cellFilled', car: car.id, ci: car.index, cells: c1 });
}

function fire(R, car) {
  car.cu -= CELL_CU;
  if (car.cu < 0) car.cu = 0;
  const dur = car.stats.boostDur;
  let t = car.boostT + dur;
  if (t > BOOST_STACK_MAX * dur) t = BOOST_STACK_MAX * dur;
  car.boostT = t;
  car.boostsFired += 1;
  car.boostReq = -1;
  emit(R, { type: 'boostFire', car: car.id, ci: car.index, boostT: t, cu: car.cu });
}

/**
 * A boost request (CarInput.boost) arrives (01 §7.3). Ignored unless the car is racing.
 * @param {object} R race internals
 * @param {object} car
 * @returns {void}
 */
export function boostInput(R, car) {
  if (car.mode !== RACING) return;
  if (car.cu >= CELL_CU - 1e-9) fire(R, car);
  else car.boostReq = BOOST_BUFFER;
}

/**
 * Advance a buffered boost request: it fires as soon as the meter holds a cell, or expires with `boostEmpty`.
 * @param {object} R race internals
 * @param {object} car
 * @returns {void}
 */
export function boostBufferTick(R, car) {
  if (car.boostReq < 0) return;
  if (car.mode !== RACING) {
    car.boostReq = -1;
    return;
  }
  if (car.cu >= CELL_CU - 1e-9) {
    fire(R, car);
    return;
  }
  car.boostReq -= DT;
  if (car.boostReq <= 1e-9) {
    car.boostReq = -1;
    emit(R, { type: 'boostEmpty', car: car.id, ci: car.index });
  }
}

/**
 * Edge charge rate factor e_s of 01 §7.2 / §13.7: edge for ρ ≤ 1, 1 for 1 < ρ ≤ 1.15, 0 above.
 * @param {object} car car with `rho` and `edge`
 * @returns {number} 0..1
 */
export function edgeFactor(car) {
  if (car.rho <= EDGE_HI) return car.edge;
  return car.rho <= EDGE_CHARGE_RHO_MAX ? 1 : 0;
}

/**
 * Tick step 4, charge part: edge riding, drafting and charge strips (01 §7.2). Nothing charges during a burst.
 * @param {object} R race internals
 * @param {object} car a racing car
 * @param {boolean} bursting whether a burst was active this tick
 * @returns {void}
 */
export function chargeTick(R, car, bursting) {
  if (bursting) return;
  const es = edgeFactor(car);
  let gain = EDGE_CHARGE * es * es * DT + DRAFT_CHARGE * car.draft * DT;
  if (car.onStrip) gain += STRIP_RATE * car.dist;
  if (gain > 0) addCharge(R, car, gain * car.stats.chargeMul);
}
