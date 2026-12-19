// Voltline — the AI driver (03-competitive.md §1): createDriver(spec) → { update(snapshot, carIndex) → CarInput }.
// One object per non-human car. It reads the snapshot (its own car in full, the others only as far as 1.1
// rule 2 allows) and returns throttle, lane edges and boost edges. Nothing else of the sim is touched: a slow
// AI is slow because it drives slowly.
//
// This file is the glue: set-up, the per-tick cadence, launch, deslot recovery, the speed factor (noise,
// mistakes, rattle, governor, pack assist) and the pulse-feasibility throttle rule of 1.5. Following and the
// view of the other cars are in relations.js / perception.js, lanes and defence in lanes.js, boost in boost.js.

import { DT, TICK_HZ, CELL_CU } from '../constants.js';
import { clamp } from '../math.js';
import { mulberry32, hash32 } from '../prng.js';
import { resolveStats } from '../sim/stats.js';
import { trackBrain, lanePlan } from './trackbrain.js';
import { buildProfiles } from './profile.js';
import { paceSolve, paceFactor } from './pace.js';
import { createForward, feasible } from './forward.js';
import { createPerception, delayTicks } from './perception.js';
import { createRelations, updateRelations, followRule } from './relations.js';
import { createLaneState, laneTrack, laneDecision, laneReset, laneGuard } from './lanes.js';
import { boostDecision } from './boost.js';
import { trafficFactor, trafficLaneEdge, trafficWallCap } from './traffic.js';
import {
  drawLap, n4, MK_NONE, MK_OVERCOOK, MK_LATE_BRAKE, MK_EARLY_LIFT, MK_SLOW_EXIT, MK_MISSED_LANE, MK_BOOST_MISFIRE,
  MK_LOST_DELAY, MK_LOST_SKILL,
} from './noise.js';
import { getDriver, skillParams, NEUTRAL_PERSONA, REF_PERSONA, TRAFFIC_PERSONA } from './roster.js';
import {
  AI_DECISION_TICKS, AI_OWN_LAT, AI_PULSE_MIN, AI_LIFT_MIN, AI_PRESS_FIT, AI_LANE_EVERY, AI_SEES_ARMED,
  REF_RHO_STAR, EDGE_REF_RHO_STAR, EDGE_REF_FLOOR, F_MIN, F_MAX, PRESSURE_GAP, PRESSURE_HOLD, PUNT_GUARD,
  START_SIGMA, START_MIN, REF_START, GOV_HI, GOV_FLOOR, GOV_F_LO, GOV_F_MIN, GOV_RELEASE_RHO, GOV_RELEASE_STAB,
  RATTLE_F, RATTLE_K, ANGRY_F, ANGRY_K, ASSIST_EASE, ASSIST_PUSH, ASSIST_AHEAD_0, ASSIST_AHEAD_SPAN,
  ASSIST_BEHIND_0, ASSIST_BEHIND_SPAN, SKILL_MIN,
} from './constants.js';

/** Own speed lost in one tick above which the car has just rear-ended somebody (braking takes ~0.25 m/s a tick). */
const OWN_BUMP_DV = 1.0;
const THR_SIZE = 64;
const THR_MASK = 63;
const PLAN_TICKS = 20;
const TRAFFIC_RHO = 0.80;
/** Largest speed factor of an overcooked corner; after a caught slide: factor for the rest of the corner and
 * seconds of hesitation on its exit (before SLOW_EXIT_SCALE). */
const MK_F_MAX = 1.45;
const MK_SHAKEN_F = 0.93;
const MK_SHAKEN_EXIT = 0.20;
const LOST_TICKS = Math.round(MK_LOST_DELAY * TICK_HZ);
/** A slow exit holds the apex speed for this multiple of the drawn 0.25–0.60 s (tuned to cost 0.2–0.4 s). */
const SLOW_EXIT_SCALE = 1.5;

/**
 * Create a driver.
 *
 * @param {object} spec
 * @param {'ai'|'ref'|'traffic'} [spec.kind] default 'ai'
 * @param {string} [spec.driverId] roster id ('jun' or 'ai:jun'); an unknown or missing id drives with the neutral
 *   personality
 * @param {number} [spec.skill] 0.45 … 1.10 (ai); the REF bot is always 1.00
 * @param {object} spec.stats CarStats or EffectiveStats of the car
 * @param {object} spec.track compiled Track
 * @param {number} [spec.carIndex] default car index for `update(snapshot)`
 * @param {number} [spec.seed] the race seed; the driver's generator is mulberry32(seed XOR fnv32(driverId))
 * @param {number} [spec.assist] pack-assist strength 0 … 1 (1.14); 0 = off
 * @param {object} [spec.persona] personality overrides (any of aggr, defend, consist, composure, beta, dive,
 *   draft, boost, startShift, profile, traits, blockBudget)
 * @param {number} [spec.rho] fixed target ratio (skips the pace solve)
 * @param {boolean} [spec.noise] false: no judgement noise and no mistakes (flying laps, pace ghosts)
 * @param {boolean} [spec.mistakes] false: noise but no mistakes
 * @param {boolean} [spec.boost] false: never boosts
 * @param {boolean} [spec.lanes] false: holds its lane
 * @param {'edge'} [spec.variant] the Edge Run REF of 1.6.3 (ρ* 1.06, governor floor 0.55)
 * @param {boolean} [spec.indicators] true when the renderer draws the armed-lane indicator (1.10.5)
 * @param {boolean} [spec.perfectStart] false: a REF that reacts like a skill 1.00 driver instead of at GO + 0.10 s
 * @returns {{ update: (snapshot: object, carIndex?: number) => { throttle: boolean, lane: number, boost: boolean },
 *   kind: string, driverId: string, skill: number, rho: number, vCapFrac: number, persona: object,
 *   stats: () => object, debug: object }}
 */
export function createDriver(spec) {
  if (!spec || !spec.track || !spec.stats) throw new Error('createDriver: spec.track and spec.stats are required');
  const kind = spec.kind || 'ai';
  if (kind !== 'ai' && kind !== 'ref' && kind !== 'traffic') throw new Error(`createDriver: unknown kind "${kind}"`);
  const track = spec.track;
  const brain = trackBrain(track);
  const stats = resolveStats(spec.stats);
  const rosterEntry = kind === 'ai' ? getDriver(spec.driverId) : null;
  const base = kind === 'ref' ? REF_PERSONA : (kind === 'traffic' ? TRAFFIC_PERSONA : (rosterEntry ? rosterEntry.persona : NEUTRAL_PERSONA));
  const P = Object.assign({}, base, spec.persona || {});
  const sig = (rosterEntry && rosterEntry.rival) || {};
  const traits = P.traits || [];
  const driverId = kind === 'ai' ? (rosterEntry ? rosterEntry.id : String(spec.driverId || 'ai')) : kind;
  const skill = kind === 'ai' ? clamp(typeof spec.skill === 'number' ? spec.skill : 0.75, SKILL_MIN, 1.10) : 1.0;
  const sp = skillParams(skill);
  const noiseOn = kind === 'ai' && spec.noise !== false;
  const mistakesOn = noiseOn && spec.mistakes !== false;
  const seed = ((spec.seed === undefined ? 1 : spec.seed) ^ hash32(driverId) ^ Math.imul((spec.carIndex || 0) + 1, 0x9e3779b1)) >>> 0;
  const rng = mulberry32(seed);

  // ---- pace: target ratio and profiles -------------------------------------------------------------------------
  let rho;
  let vCapFrac = 1;
  if (typeof spec.rho === 'number') rho = spec.rho;
  else if (kind === 'ref') rho = spec.variant === 'edge' ? EDGE_REF_RHO_STAR : REF_RHO_STAR;
  else if (kind === 'traffic') rho = TRAFFIC_RHO;
  else {
    const sol = paceSolve(track, stats, P, skill);
    rho = sol.rho;
    vCapFrac = sol.vCapFrac;
  }
  const prof = buildProfiles(track, stats, rho, P.beta, { vCapFrac });
  const plan = lanePlan(brain, prof, stats);
  const statsB = Object.assign({}, stats, { brake: stats.brake * P.beta });
  const ctx = createForward(track, statsB, prof);

  const nc = brain.corners.length;
  const lap = {
    cornerF: new Float64Array(nc).fill(1), eb: new Float64Array(nc), kind: new Uint8Array(nc),
    param: new Float64Array(nc), aux: new Float64Array(nc), lost: new Uint8Array(nc),
  };
  const noiseCfg = {
    rng, sigmaC: sp.sigmaC * (sig.sigmaC || 1), sigmaB: sp.sigmaB * (sig.sigmaB || 1), consist: P.consist,
    composure: P.composure, mistake: sp.mistake, personaK: sig.personaK || 1, pressMul: sig.pressMul || 1, profile: P.profile,
    lostK: 1 - MK_LOST_SKILL * (sp.u > 1 ? 1 : sp.u), noise: noiseOn, mistakes: mistakesOn,
  };

  /** The driver's whole state. Sub-modules (relations, lanes, boost) read and write it. */
  const D = {
    kind, driverId, skill, sp, P, sig, track, brain, stats, statsB, prof, plan, ctx, rng, rho,
    carIndex: spec.carIndex === undefined ? 0 : spec.carIndex,
    isRef: kind === 'ref', isTraffic: kind === 'traffic',
    pusher: traits.indexOf('pusher') >= 0, hothead: traits.indexOf('hothead') >= 0,
    reads: traits.indexOf('reads') >= 0 && (spec.indicators === true || AI_SEES_ARMED),
    noiseOn, mistakesOn,
    boostOn: kind !== 'traffic' && spec.boost !== false,
    lanesOn: spec.lanes !== false && brain.Z > 0 && track.lanes > 1,
    assist: kind === 'ai' && spec.assist > 0 ? (spec.assist > 1 ? 1 : spec.assist) : 0,
    laneEps: !noiseOn ? 0 : (sig.laneEps !== undefined ? sig.laneEps : sp.laneEps),
    delayP: delayTicks(sp.tauP),
    govFloor: sig.govFloor !== undefined ? sig.govFloor : (spec.variant === 'edge' ? EDGE_REF_FLOOR : GOV_FLOOR),
    aggr: P.aggr, defend: P.defend,
    // --- clock / snapshot of this update ---
    inited: false, tick: 0, time: 0, idx: 0, nCars: 0, lapsTotal: 0, mode: '',
    per: null, rel: null, lane: null,
    // --- throttle plan ---
    thr: new Uint8Array(THR_SIZE), cmd: 0, cmdSince: -1000, committed: -1,
    holdUntil: -1, holdCap: Infinity, forceLift: false,
    // --- launch / recovery ---
    launched: false, launchTick: -1, tStart: 0, heldStart: false,
    deslotted: false, reslotUntil: -1, warp: 0, deslots: 0,
    rattle: 0, angry: 0,
    // --- lap / corner state ---
    lapNo: 0, lap, noiseCfg, finalLap: false, desperate: false,
    cNext: -2, cIn: -1, exitTick: -100000, exitCorner: -1, exits: 0, lastCornerDone: false,
    mk: MK_NONE, mkParam: 0, mkCorner: -1, mkResolved: false, mkFactor: 1, mkEb: 0, mkNotice: -1, mkLift: false,
    mkLost: false,
    mkSlowArmed: false, exitDelayArmed: false, exitDelayPending: false, missZone: -1, launchBoost: false,
    // --- governor / pressure / assist ---
    govNotice: -1, govLift: false, pressT: 0, pressure: false, assistFactor: 1, assistDelta: 0, human: -2,
    // --- factor of this decision ---
    f: 1, eb: 0, vCap: Infinity, braking: false,
    // --- outputs of this tick ---
    laneEdge: 0, boostEdge: false,
    // --- counters (tests, tools) ---
    nDecisions: 0, nChanges: 0, minChangeGap: 1e9, forwardCalls: 0, mistakesMade: 0,
    blocks: 0, lastBump: -1e9,
    // --- own rear-end contact (lanes.js doomedFrom): when, and the speed seen on the tick before ---
    ownBumpT: -1e9, vSeen: 0, vSeenTick: -2,
  };
  D.lane = createLaneState(D);

  // Start reaction (1.12). All draws of the start come first, in a fixed order.
  if (kind === 'ref') {
    D.tStart = spec.perfectStart === false ? Math.max(START_MIN, sp.startMean) : REF_START;
  } else if (kind === 'traffic') {
    D.tStart = 0;
  } else {
    const z = noiseOn ? n4(rng) : 0;
    const u = noiseOn ? rng.next() : 1;
    D.tStart = Math.max(START_MIN, sp.startMean + (P.startShift || 0) + START_SIGMA * z);
    D.heldStart = u < 0.10 * (1 - P.consist);
  }
  drawLap(noiseCfg, lap, false, 1);
  applyLapMistakes();

  const out = { throttle: false, lane: 0, boost: false };

  function applyLapMistakes() {
    // An early lift is simply a worse corner factor; it needs no runtime state.
    for (let c = 0; c < nc; c++) if (lap.kind[c] === MK_EARLY_LIFT) lap.cornerF[c] = lap.param[c];
  }

  function init(snap, ci) {
    D.inited = true;
    D.carIndex = ci;
    D.nCars = snap.cars.length;
    D.mode = snap.mode;
    D.lapsTotal = snap.lapsTotal || 0;
    D.per = createPerception(track, D.nCars, ci, D.reads);
    D.rel = createRelations(D.nCars, track.lanes);
    D.warp = snap.cars[ci].warp || 0;
    D.human = -1;
    let humans = 0;
    for (let j = 0; j < snap.cars.length; j++) {
      const dr = snap.cars[j].driver;
      if (typeof dr === 'string' && dr.indexOf('human') === 0) {
        humans++;
        if (D.human < 0) D.human = j;
      }
    }
    if (humans !== 1) D.human = -1;                        // pack assist needs exactly one human
  }

  function fillPlan(tick, value) {
    for (let k = 0; k < THR_SIZE; k++) D.thr[k] = value;
    D.cmd = value;
    D.cmdSince = tick;
    D.committed = tick + AI_OWN_LAT - 1;
  }

  function onDeslot(tick) {
    D.deslotted = true;
    D.deslots++;
    fillPlan(tick, 0);
    D.mk = MK_NONE;
    D.mkFactor = 1;
    D.mkEb = 0;
    D.mkLift = false;
    D.mkLost = false;
    D.mkNotice = -1;
    D.mkSlowArmed = false;
    D.govLift = false;
    D.govNotice = -1;
    D.forceLift = false;
    D.holdUntil = -1;
    laneReset(D);
  }

  function onReslot(tick) {
    D.deslotted = false;
    fillPlan(tick, 0);
    D.reslotUntil = tick + Math.round((0.10 + 0.25 * (1 - P.composure)) * TICK_HZ);
    if (D.hothead) {
      D.angry = 3;
      D.rattle = 0;
    } else {
      D.rattle = 2 + Math.round(2 * (1 - P.composure));
      D.angry = 0;
    }
    D.aggr = clamp(P.aggr + (D.angry > 0 ? 0.2 : 0), 0, 1);
  }

  function onLap(snap, me) {
    D.lapNo = me.lapsDone;
    const rk = D.angry > 0 ? ANGRY_K : (D.rattle > 0 ? RATTLE_K : 1);
    drawLap(noiseCfg, lap, D.pressure, rk);
    applyLapMistakes();
    D.lane.lapBlocks = 0;
    const total = D.lapsTotal;
    D.finalLap = total > 0 && (D.mode === 'RACE' || D.mode === 'DUEL' || D.mode === 'VERSUS' || D.mode === 'ELIM') &&
      me.lapsDone >= total - 1;
    // Pack assist (1.14): once per own line crossing; on the final lap it keeps the previous value.
    if (D.assist > 0 && D.human >= 0 && !D.finalLap) updateAssist(snap, me);
  }

  function updateAssist(snap, me) {
    const h = snap.cars[D.human];
    if (!h || h.mode === 'FINISHED' || h.mode === 'ELIMINATED') return;
    const vRef = track.L / plan.lapTime;
    const gap = (me.p - h.p) / vRef;                         // seconds; positive = this AI is ahead of the human
    let delta = 0;
    if (gap > 0) delta = -ASSIST_EASE * D.assist * clamp((gap - ASSIST_AHEAD_0) / ASSIST_AHEAD_SPAN, 0, 1);
    else if (gap < 0) delta = ASSIST_PUSH * D.assist * clamp((-gap - ASSIST_BEHIND_0) / ASSIST_BEHIND_SPAN, 0, 1);
    const eff = clamp(skill + delta, SKILL_MIN, 1.0 > skill ? 1.0 : skill);
    D.assistDelta = eff - skill;
    const r = paceFactor(eff) / paceFactor(skill);
    D.assistFactor = r * Math.sqrt(r);
  }

  // ---- corners: mistakes come alive, exits are noted ---------------------------------------------------------
  function onNextCorner(c) {
    D.cNext = c;
    D.mk = MK_NONE;
    D.mkFactor = 1;
    D.mkEb = 0;
    D.mkLift = false;
    D.mkLost = false;
    D.mkNotice = -1;
    D.mkResolved = false;
    D.mkSlowArmed = false;
    D.exitDelayArmed = false;
    D.mkCorner = c;
    if (c < 0) return;
    const kind2 = lap.kind[c];
    if (kind2 === MK_NONE || kind2 === MK_EARLY_LIFT) {
      if (kind2 === MK_EARLY_LIFT) D.mistakesMade++;
      return;
    }
    D.mk = kind2;
    D.mkParam = lap.param[c];
    if (kind2 === MK_MISSED_LANE) {
      D.missZone = brain.zoneNext[D.idx];
      D.mistakesMade++;
      D.mk = MK_NONE;
    }
  }

  function resolveMistake(me) {
    // The approach begins (or the corner itself, if it needs no braking): the dice roll may not punt anybody.
    D.mkResolved = true;
    const kind2 = D.mk;
    if (kind2 !== MK_OVERCOOK && kind2 !== MK_LATE_BRAKE && kind2 !== MK_BOOST_MISFIRE) return;
    const r = D.rel;
    if (r.lead >= 0 && r.leadGap < PUNT_GUARD) {
      // Fairness guard: a speed-raising mistake behind a car becomes an early lift.
      D.mk = MK_NONE;
      D.mkFactor = 0.91;
      D.mistakesMade++;
      return;
    }
    D.mistakesMade++;
    D.mkLost = lap.lost[D.mkCorner] === 1;
    if (kind2 === MK_LATE_BRAKE) D.mkEb = lap.aux[D.mkCorner];
    if (kind2 === MK_BOOST_MISFIRE && me.cu >= CELL_CU && D.boostOn) D.boostEdge = true;
    D.mkFactor = Math.sqrt(D.mkParam / rho);
    if (D.mkFactor > MK_F_MAX) D.mkFactor = MK_F_MAX;
    D.mk = MK_OVERCOOK;
  }

  /**
   * Slow exit (a mistake) or Jun's late exit: for a moment the driver does not pick the throttle up, it only
   * holds the speed it has. (With a binary throttle "staying off it" would be a full brake application in the
   * face of the car behind, which is not what a hesitant exit is.)
   */
  function startHold(me, tick) {
    const wait = D.mkSlowArmed ? D.mkParam * SLOW_EXIT_SCALE : sig.exitDelay;
    D.holdCap = me.v + 0.5;
    D.holdUntil = tick + Math.round(wait * TICK_HZ);
    D.mkSlowArmed = false;
    D.exitDelayPending = false;
    if (D.mk === MK_SLOW_EXIT) D.mk = MK_NONE;
  }

  function onCornerExit(c, tick, me) {
    if (D.mkSlowArmed || D.exitDelayPending) startHold(me, tick);
    D.exitTick = tick;
    D.exitCorner = c;
    D.exits++;
    if (D.rattle > 0) D.rattle--;
    if (D.angry > 0) {
      D.angry--;
      if (D.angry === 0) D.aggr = P.aggr;
    }
    D.lane.evalOnce = true;
  }

  // ---- the speed factor of 1.7 ---------------------------------------------------------------------------------
  function speedFactor(snap, me, tick) {
    if (D.isTraffic) {
      const t = trafficFactor(snap, stats);
      D.f = t.f;
      D.vCap = t.cap;
      D.eb = 0;
      if (!me.ghost) {
        const w = trafficWallCap(D, snap, me);
        if (w < D.vCap) D.vCap = w;
      }
      return;
    }
    const c = D.cNext;
    let f = c >= 0 ? lap.cornerF[c] : 1;
    let eb = c >= 0 ? lap.eb[c] : 0;
    let mkF = 1;
    // Mistakes.
    if (D.mk !== MK_NONE || D.mkFactor !== 1 || D.mkEb !== 0) {
      if (!D.mkResolved && D.mk !== MK_NONE && D.mk !== MK_SLOW_EXIT) {
        const look = lookBrake(me, 0.5 * me.v + 8);
        if (look < me.v || D.cIn === c) resolveMistake(me);
      }
      if (D.mk === MK_OVERCOOK && D.cIn === c) {
        if (D.mkNotice < 0) {
          // Noticed the perception delay after the car goes over the limit; a lost corner much later.
          if (me.rho > 1.0) D.mkNotice = tick + D.delayP * AI_DECISION_TICKS + (D.mkLost ? LOST_TICKS : 0);
        } else if (!D.mkLift && tick >= D.mkNotice) {
          D.mkLift = true;
        }
        if (D.mkLift && me.rho < GOV_RELEASE_RHO) {
          // Caught it: the rest of this corner is taken with care, and the exit is hesitant.
          D.mkLift = false;
          D.mk = MK_NONE;
          D.mkLost = false;
          D.mkFactor = MK_SHAKEN_F;
          D.mkSlowArmed = true;
          D.mkParam = MK_SHAKEN_EXIT;
        }
      }
      if (D.mkLift) D.mkFactor = 1;
      mkF = D.mkFactor;
      if (D.mkEb !== 0) eb = D.mkEb;
    }
    // Slow exit: armed once the apex of its corner is behind.
    if (D.mk === MK_SLOW_EXIT && D.cIn === c && !D.mkSlowArmed && pastApex(me, c)) {
      D.mkSlowArmed = true;
      D.mistakesMade++;
    }
    if (sig.exitDelay && D.cIn === c && c >= 0 && brain.corners[c].severity >= 4 && !D.exitDelayArmed && pastApex(me, c)) {
      D.exitDelayArmed = true;
      D.exitDelayPending = true;
    }
    // ... and it starts when the corner opens up (the limit leaves room to accelerate) or ends.
    if ((D.mkSlowArmed || D.exitDelayPending) && D.cIn === c && c >= 0 && prof.vLim[me.lane][D.idx] * f * mkF > me.v + 2) {
      startHold(me, tick);
    }
    // Rattled or angry after a deslot.
    if (D.angry > 0) f *= ANGRY_F; else if (D.rattle > 0) f *= RATTLE_F;
    // Stability governor (asleep while a corner is being lost: that is what losing it means).
    const sf = me.stab;
    const floor = D.govFloor;
    const lostNow = D.mkLost && D.mk === MK_OVERCOOK && !D.mkLift;
    if (lostNow) {
      D.govNotice = -1;
    } else if (sf < GOV_HI) {
      f *= sf >= floor ? GOV_F_LO + (1 - GOV_F_LO) * ((sf - floor) / (GOV_HI - floor)) : GOV_F_MIN;
    }
    if (lostNow) {
      // nothing: no lift before the notice
    } else if (sf < floor && me.rho > 1.0) {
      if (D.govNotice < 0) D.govNotice = tick + D.delayP * AI_DECISION_TICKS;
      else if (tick >= D.govNotice) D.govLift = true;
    } else if (!D.govLift) {
      D.govNotice = -1;
    }
    if (D.govLift && (me.rho < GOV_RELEASE_RHO || sf > GOV_RELEASE_STAB)) {
      D.govLift = false;
      D.govNotice = -1;
    }
    f *= D.assistFactor;
    f = f < F_MIN ? F_MIN : (f > F_MAX ? F_MAX : f);
    // A mistake is not held back by the clamp: an overcooked corner is entered at the ratio that was drawn.
    D.f = f * mkF;
    D.eb = eb;
    D.vCap = tick < D.holdUntil ? D.holdCap : Infinity;
  }

  function pastApex(me, c) {
    const co = brain.corners[c];
    let a = me.s - co.sApex;
    if (a < -0.5 * track.L) a += track.L; else if (a > 0.5 * track.L) a -= track.L;
    return a >= 0;
  }

  /** The driver's braking curve `ahead` metres in front of the car, times the corner's judgement factor. */
  function lookBrake(me, ahead) {
    let s = me.s + ahead;
    if (s >= track.L) s -= track.L;
    let i = Math.floor(s / track.ds);
    if (i >= track.N) i = track.N - 1;
    const c = D.cNext;
    return prof.vBrake[me.lane][i] * (c >= 0 ? lap.cornerF[c] : 1);
  }

  // ---- lanes the forward model must respect ----------------------------------------------------------------------
  function setLanes(me) {
    const lanes = ctx.lanes;
    lanes[0] = me.lane;
    ctx.d = me.d;
    ctx.vCap = D.vCap;
    const lc = me.lc;
    const st = lc.state;
    if (st === 'CHANGING' || st === 'ABORTING') {
      lanes[1] = me.lane === lc.to ? lc.from : lc.to;
      let n = 2;
      if (lc.count > 0) {
        const t = lc.to + lc.dir;
        if (t >= 0 && t < track.lanes) lanes[n++] = t;
      }
      ctx.nLanes = 2;
      ctx.nLanesLate = n;
      ctx.lateDist = 0;
    } else if (st === 'ARMED') {
      let n = 1;
      for (let k = 1; k <= lc.count; k++) {
        const t = me.lane + lc.dir * k;
        if (t >= 0 && t < track.lanes) lanes[n++] = t;
      }
      ctx.nLanes = 1;
      ctx.nLanesLate = n;
      // The change can start at the next start window: from there on the target lane's limits count too.
      const zi = brain.zoneIn[D.idx];
      if (zi >= 0 && me.s <= brain.zones[zi].D) {
        ctx.lateDist = 0;
      } else {
        const z = brain.zones[brain.zoneNext[D.idx]];
        let dz = z.s0 - me.s;
        if (dz < 0) dz += track.L;
        ctx.lateDist = dz;
      }
    } else {
      ctx.nLanes = 1;
      ctx.nLanesLate = 1;
      ctx.lateDist = 0;
    }
  }

  // ---- the throttle rule of 1.5 ------------------------------------------------------------------------------------
  function writePlan(tick, changeAt, after) {
    // Levels for ticks tick+5 … : the present command until `changeAt`, `after` from there on.
    const before = D.cmd;
    for (let k = AI_OWN_LAT; k < AI_OWN_LAT + PLAN_TICKS; k++) {
      const t = tick + k;
      D.thr[t & THR_MASK] = t >= changeAt ? after : before;
    }
  }

  function throttleDecision(me, tick) {
    // What is already committed: the levels of ticks up to tick + 4.
    const upto = tick + AI_OWN_LAT - 1;
    for (let t = D.committed + 1; t <= upto; t++) {
      const val = D.thr[t & THR_MASK];
      if (val !== D.cmd) {
        const gap = t - D.cmdSince;
        if (gap < D.minChangeGap && D.nChanges > 0) D.minChangeGap = gap;
        D.cmd = val;
        D.cmdSince = t;
        D.nChanges++;
      }
    }
    D.committed = upto;
    for (let k = 0; k < AI_OWN_LAT; k++) ctx.queued[k] = D.thr[(tick + k) & THR_MASK];

    const forced = D.govLift || D.mkLift || D.forceLift || tick < D.reslotUntil;
    const earliest = tick + AI_OWN_LAT;
    if (D.cmd === 1) {
      const minEnd = D.cmdSince + AI_PULSE_MIN;
      const holdEnd = minEnd > earliest + AI_DECISION_TICKS ? minEnd : earliest + AI_DECISION_TICKS;
      let ok = false;
      if (!forced) {
        D.forwardCalls++;
        ok = feasible(ctx, me, D.f, D.eb, AI_OWN_LAT, holdEnd - tick);
      }
      if (ok) {
        writePlan(tick, earliest, 1);
      } else {
        // Normally the pulse minimum is honoured; when the committed pulse itself no longer fits (or a lift
        // is forced) the release comes as soon as the hard minimum between two changes allows.
        const emergency = forced || minEnd >= earliest + AI_DECISION_TICKS;
        let rel = emergency ? D.cmdSince + AI_LIFT_MIN : minEnd;
        if (rel < earliest) rel = earliest;
        writePlan(tick, rel, 0);
      }
    } else {
      let press = D.cmdSince + AI_LIFT_MIN;
      if (press < earliest) press = earliest;
      let ok = !forced;
      if (ok) {
        D.forwardCalls++;
        ok = feasible(ctx, me, D.f, D.eb, press - tick, press - tick + AI_PRESS_FIT);
      }
      if (ok) writePlan(tick, press, 1);
      else writePlan(tick, earliest, 0);
    }
  }

  // ---- pressure (1.7) ---------------------------------------------------------------------------------------------------
  function updatePressure(me) {
    const r = D.rel;
    const dtDec = AI_DECISION_TICKS * DT;
    const v = me.v > 5 ? me.v : 5;
    const close = r.att >= 0 && r.attGap / v <= PRESSURE_GAP;
    if (close) D.pressT += dtDec; else D.pressT = 0;
    let p = D.pressT > PRESSURE_HOLD;
    if (!p && D.finalLap) {
      if (close) p = true;
      else if (r.aheadAll >= 0 && r.aheadAllGap / v <= PRESSURE_GAP) p = true;
    }
    D.pressure = p;
  }

  // ---- one decision tick ----------------------------------------------------------------------------------------------------
  function decide(snap, me, tick) {
    D.nDecisions++;
    D.per.push(snap);
    let idx = Math.floor(me.s / track.ds);
    if (idx >= track.N) idx = track.N - 1;
    D.idx = idx;
    const cIn = brain.cornerIn[idx];
    const cNext = brain.cornerNext[idx];
    if (cIn !== D.cIn) {
      if (D.cIn >= 0) onCornerExit(D.cIn, tick, me);
      D.cIn = cIn;
    }
    if (cNext !== D.cNext) onNextCorner(cNext);
    updateRelations(D, snap, me);
    updatePressure(me);
    if (D.mode === 'ELIM' && snap.elim) {
      const alive = snap.elim.alive;
      D.desperate = me.pos === alive && D.rel.aheadAll >= 0 && D.rel.aheadAllGap / (me.v > 5 ? me.v : 5) <= 1.5;
      D.defend = me.pos === alive - 1 && D.rel.att >= 0 && D.rel.attGap / (me.v > 5 ? me.v : 5) <= 1.0
        ? clamp(P.defend + 0.3, 0, 1) : P.defend;
    }
    speedFactor(snap, me, tick);
    setLanes(me);
    followRule(D, me);
    throttleDecision(me, tick);
    if (D.isTraffic) {
      const e = trafficLaneEdge(D, snap, me);
      if (e !== 0) D.laneEdge = e;
    } else {
      if (D.lanesOn && (D.nDecisions % AI_LANE_EVERY === 0 || D.lane.evalOnce)) laneDecision(D, snap, me);
      if (D.boostOn && !D.boostEdge) boostDecision(D, snap, me);
    }
  }

  /**
   * The CarInput for this tick.
   * @param {object} snap race snapshot of the tick about to be stepped
   * @param {number} [carIndex] index of this driver's car (default: spec.carIndex)
   * @returns {{ throttle: boolean, lane: number, boost: boolean }} reused object
   */
  function update(snap, carIndex) {
    const ci = carIndex === undefined ? D.carIndex : carIndex;
    if (!D.inited) init(snap, ci);
    const me = snap.cars[ci];
    const tick = snap.tick;
    D.tick = tick;
    D.time = snap.time;
    out.lane = 0;
    out.boost = false;
    const state = snap.state;
    if (state === 'GRID' || state === 'COUNTDOWN') {
      out.throttle = D.heldStart && snap.time > -0.25;
      return out;
    }
    const decision = ((tick + ci) % AI_DECISION_TICKS) === 0;
    if (state === 'DONE' || me.mode !== 'RACING') {
      if (me.mode === 'DESLOTTED' && !D.deslotted) onDeslot(tick);
      if (decision && D.per) D.per.push(snap);
      out.throttle = false;
      return out;
    }
    if (D.deslotted) onReslot(tick);
    if (me.warp !== D.warp) {
      // A traffic car was re-placed at speed (01 §13.8): carry on with the throttle open.
      D.warp = me.warp;
      fillPlan(tick, 1);
      laneReset(D);
    }
    if (me.lapsDone !== D.lapNo) onLap(snap, me);
    laneTrack(D, me);
    if (!D.launched) {
      if (D.heldStart || snap.time + 1e-9 >= D.tStart) {
        D.launched = true;
        D.launchTick = tick;
        fillPlan(tick, 1);
        D.nChanges++;
      } else {
        if (decision) D.per.push(snap);
        out.throttle = false;
        return out;
      }
    }
    // My own speed falling more than OWN_BUMP_DV in one tick: I have just run into the car ahead (lanes.js).
    if (D.vSeenTick === tick - 1 && D.vSeen - me.v > OWN_BUMP_DV) D.ownBumpT = snap.time;
    D.vSeen = me.v;
    D.vSeenTick = tick;
    if (decision) decide(snap, me, tick);
    // An armed request that has become a doomed change is cancelled before the sim can start it (lanes.js).
    if (D.lanesOn && !D.isTraffic && D.nDecisions > 0) {
      const g = laneGuard(D, me);
      if (g !== 0) D.laneEdge = g;
    }
    out.throttle = D.thr[tick & THR_MASK] === 1;
    if (D.laneEdge !== 0) {
      out.lane = D.laneEdge;
      D.laneEdge = 0;
    }
    if (D.boostEdge) {
      out.boost = true;
      D.boostEdge = false;
    }
    return out;
  }

  return {
    update,
    kind,
    driverId,
    skill,
    rho,
    vCapFrac,
    persona: P,
    /** Counters for tests and tools: decisions, throttle changes, forward-model calls, mistakes, blocks. */
    stats: () => ({
      decisions: D.nDecisions, throttleChanges: D.nChanges, minChangeGap: D.minChangeGap, forwardCalls: D.forwardCalls,
      mistakes: D.mistakesMade, blocks: D.blocks, deslots: D.deslots, assistDelta: D.assistDelta, rho, vCapFrac,
      laneMoves: D.lane.moves, defensiveMoves: D.lane.defMoves, maxZoneMovesUnderAttack: D.lane.maxAttackMoves,
      maxLapBlocks: D.lane.maxLapBlocks,
    }),
    debug: D,
  };
}
