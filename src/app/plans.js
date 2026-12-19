// Voltline app — race plans, part 1: what every start spec turns into before the session runs it.
//
// A plan is plain data plus one `finish` function:
//   { kind, spec, title, caption, config (RaceConfig, 01 §15.2), venueId, cars[] (display + render data, in
//     config order), traffic (looks of sim-made Rush traffic), hud { medals, pb, chip, ghostLabel }, event,
//     opts { restart, record, coach, tips, commitAtDone }, ghosts[] (see ghosts.js), finish(env) → results payload }
// This file holds the shared helpers and the tutorial, career, quick and demo (all-AI) plans; plansModes.js adds
// Time Attack free play, the Daily, ranked, ghost links and versus. No DOM, no Three.js: importable in Node.

import { getTrack, resolveSlot, hash32, statsFromEffective, SLOT_MAP } from '../core/index.js';
import { buildField } from '../core/ai/index.js';
import { lapPayload } from '../core/ghost/index.js';

/** Id of the human car in every single-player plan. */
export const PLAYER_ID = 'player';
/** Shakedown rules (01 §14.1). */
export const SHAKEDOWN_RULES = Object.freeze({ stabDrainScale: 0.6, deslotTime: 0.8, startCu: 0 });
/** Timed laps of a Time Attack free-play or ghost-link session (02 §6.2.4, 03 §5.7). */
export const TA_SESSION_LAPS = 3;

let serial = 0;

/**
 * A unique result id (02 §1.5: meta ignores an id it has already committed).
 * @returns {string}
 */
export function newResultId() {
  serial = (serial + 1) % 46656;
  const t = Date.now().toString(36);
  const r = Math.floor(Math.random() * 46656).toString(36).padStart(3, '0');
  return `r_${t}_${r}${serial.toString(36)}`;
}

/**
 * A race seed from a result id: retries meet the same faces (the field is seeded by the event) but not the
 * same dice.
 * @param {string} text
 * @returns {number} u32
 */
export function seedOf(text) {
  return hash32(String(text)) >>> 0;
}

function hex2(x) {
  const n = Math.max(0, Math.min(255, Math.round(x * 255)));
  return (n < 16 ? '0' : '') + n.toString(16);
}

/**
 * HSL → `#RRGGBB`.
 * @param {number} h degrees
 * @param {number} s 0..1
 * @param {number} l 0..1
 * @returns {string}
 */
export function hslHex(h, s, l) {
  const hh = (((h % 360) + 360) % 360) / 60;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 1) { r = c; g = x; } else if (hh < 2) { r = x; g = c; } else if (hh < 3) { g = c; b = x; } else if (hh < 4) { g = x; b = c; } else if (hh < 5) { r = x; b = c; } else { r = c; b = x; }
  const m = l - c / 2;
  return `#${hex2(r + m)}${hex2(g + m)}${hex2(b + m)}`;
}

const AI_LIVERIES = ['livery.centre_stripe', 'livery.twin_stripe', 'livery.side_flash', 'livery.half_split', 'livery.chequer_band', 'livery.bolt', 'livery.fade', 'livery.hazard'];
const AI_FINISHES = ['finish.gloss', 'finish.gloss', 'finish.metallic', 'finish.matte'];

/**
 * The look of an AI car: painted from the roster hue (03 §9.1), livery and finish fixed per driver.
 * @param {{ id?: string, driverId?: string, hue?: number }} driver
 * @returns {{ paint: string, paint2: string, finish: string, livery: string, glow: string, color: string }}
 */
export function aiLook(driver) {
  const id = String(driver.driverId || driver.id || 'ai');
  const hue = typeof driver.hue === 'number' ? driver.hue : hash32(id) % 360;
  const k = hash32(`look:${id}`);
  return {
    paint: hslHex(hue, 0.78, 0.46), paint2: hslHex(hue + 28, 0.35, 0.14),
    finish: AI_FINISHES[k % AI_FINISHES.length], livery: AI_LIVERIES[(k >>> 8) % AI_LIVERIES.length],
    glow: hslHex(hue, 1, 0.6), color: hslHex(hue, 1, 0.62),
  };
}

/**
 * The look of the player's car from the save (paint, finish, livery, rail glow, spark).
 * @param {object} M meta namespace
 * @param {object} save
 * @param {string} carId
 * @returns {object}
 */
export function playerLook(M, save, carId) {
  let look = null;
  try { look = M.carLook ? M.carLook(save, carId) : null; } catch (e) { look = null; }
  if (!look) {
    const def = M.carDef(carId);
    look = { ...(def ? def.look : {}), glow: 'rail.cyan', spark: 'spark.white_gold' };
  }
  return { paint: look.paint, paint2: look.paint2, finish: look.finish, livery: look.livery, glow: look.glow || look.rail, spark: look.spark, color: '#D9FF3A' };
}

/**
 * One entry of `plan.cars`.
 * @param {object} o { id, carId, name, carName, look, isPlayer, isRival, driverId, hue }
 * @returns {object}
 */
export function carEntry(o) {
  return {
    id: o.id, carId: o.carId, name: o.name || o.id, carName: o.carName || '', look: o.look || {}, isPlayer: !!o.isPlayer,
    isRival: !!o.isRival, driverId: o.driverId || null, hue: o.hue,
  };
}

/**
 * RaceConfig car + plan car of one `buildField` entry.
 * @param {object} M meta namespace
 * @param {object} f field entry { driverId, name, skill, carId, level, tune, gridSlot, isRival, assist, hue }
 * @param {{ duel?: boolean, assist?: number }} [o]
 * @returns {{ car: object, entry: object }}
 */
export function aiCar(M, f, o = {}) {
  const def = M.carDef(f.carId);
  const car = {
    id: f.driverId, driver: `ai:${f.driverId}`, carId: f.carId, stats: M.effectiveStatsFor(f.carId, f.level || 0, f.tune || undefined),
    ai: { skill: f.skill, assist: typeof o.assist === 'number' ? o.assist : (f.assist || 0) },
  };
  if (!o.duel) car.gridSlot = f.gridSlot;
  const entry = carEntry({ id: f.driverId, carId: f.carId, name: f.name, carName: def ? def.name : '', look: aiLook(f), isRival: f.isRival, driverId: f.driverId, hue: f.hue });
  return { car, entry };
}

/**
 * Classification rows for the results screen (03 §8.7) from `race.results()`.
 * @param {object} plan
 * @param {object} race
 * @returns {object[]} `{ id, name, carName, isPlayer, isRival, position, totalTime, gap, bestLap, lapsDown,
 *   eliminated, outLap, didFinish }` sorted by position
 */
export function fieldRows(plan, race) {
  const all = race.results().filter((r) => r && String(r.id).indexOf('traffic') !== 0);
  if (all.length < 2) return [];
  const byId = new Map(plan.cars.map((c) => [c.id, c]));
  const snap = race.snapshot();
  const laps = snap.lapsTotal || race.config.laps || 0;
  let winner = all[0];
  for (const r of all) if (r.position < winner.position) winner = r;
  const rows = all.map((r) => {
    const info = byId.get(r.id) || {};
    const car = snap.cars[race.carIndex(r.id)] || {};
    const timed = Number.isFinite(r.totalTime) && r.totalTime > 0;
    let lapsDown = 0;
    if (!r.didFinish && !r.eliminated && laps > 0 && race.mode !== 'ELIM') lapsDown = Math.max(0, laps - 1 - (car.lapsDone || 0));
    return {
      id: r.id, name: info.name || r.id, carName: info.carName || '', isPlayer: !!info.isPlayer, isRival: !!info.isRival,
      position: r.position, totalTime: r.totalTime, bestLap: r.bestLap,
      gap: timed && Number.isFinite(winner.totalTime) ? Math.max(0, r.totalTime - winner.totalTime) : undefined,
      lapsDown, eliminated: !!r.eliminated, outLap: r.eliminated ? (r.lapTimes ? r.lapTimes.length : 0) + 1 : undefined,
      // a car cut off when the player finished has an estimated time (01 §13.1): show the gap, not "running"
      didFinish: r.didFinish || timed,
    };
  });
  rows.sort((a, b) => a.position - b.position);
  return rows;
}

/**
 * Commit a RaceResult through meta and write the save.
 * @param {object} env { meta, persist, today }
 * @param {object} result
 * @param {object} [extra] `opts.extra` of commitResult
 * @returns {object} the whole commitResult return
 */
export function commitThrough(env, result, extra) {
  const out = env.meta.commitResult(env.persist.save, result, { today: env.today(), extra });
  if (out && out.ok) env.persist.write(out.save);
  return out;
}

/**
 * Store the personal-best ghost of a Time Attack session when its best lap beats the stored one (03 §4.2).
 * @param {object} env { meta, persist, today, ghosts (store) }
 * @param {object} o { slotKey, classId, carId, track, lap (recorder lap), prevBest, levels, tune }
 * @returns {string|null} payload of the session's best lap (also when it was not a new best), or null
 */
export function storeBestLap(env, o) {
  const lap = o.lap;
  if (!lap || !lap.ok) return null;
  const save = env.persist.save;
  let out = null;
  try {
    out = lapPayload(lap, {
      track: o.track, carId: o.carId, levels: o.levels, tune: o.tune, dayKey: env.today(), seed: save.seed, name: save.profile.name,
      round: 0, daily: !!o.daily,
    });
  } catch (e) { out = null; }
  if (!out || !out.ok) return null;
  const store = env.ghosts;
  if (store && o.slotKey && o.classId) {
    const stored = store.pb(o.slotKey, o.classId);
    const better = !(o.prevBest > 0) || lap.lapTime < o.prevBest - 1e-6;
    if (!stored || better) store.pbPut(o.slotKey, o.classId, out.payload);
  }
  return out.payload;
}

function slotOfKey(slotKey) {
  return String(slotKey || '').replace(/[RM]+$/, '');
}

function trackOfSlotKey(slotKey) {
  const r = resolveSlot(slotKey);
  return { track: getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror }), slot: r.slot };
}

// ---------------------------------------------------------------------------------------------------------------
// Tutorial (the shakedown, 01 §14.1, 02 §12)

/**
 * The shakedown: alone on T1 in the Nib, 2 laps, softened rules, cannot be failed.
 * @param {object} env planner environment
 * @param {object} spec { kind: 'tutorial' }
 * @returns {object} plan
 */
export function tutorialPlan(env, spec) {
  const M = env.meta;
  const save = env.persist.save;
  const carId = M.STARTER_CAR || 'nib';
  const resultId = newResultId();
  const def = M.carDef(carId);
  const config = {
    mode: 'RACE', track: { slot: 'T1' }, seed: seedOf(resultId), laps: 2, duration: 0,
    cars: [{ id: PLAYER_ID, driver: 'human:0', carId, stats: M.effectiveStats(save, carId, 'T1'), gridSlot: 0 }],
    rules: { ...SHAKEDOWN_RULES },
    meta: { resultId, context: 'tutorial', trackSlot: 'T1', classId: 'C' },
  };
  return {
    kind: 'tutorial', spec, title: 'Shakedown', caption: 'First drive', config, venueId: SLOT_MAP.T1 ? SLOT_MAP.T1.venueId : 'workshop',
    cars: [carEntry({ id: PLAYER_ID, carId, name: save.profile.name, carName: def.name, look: playerLook(M, save, carId), isPlayer: true })],
    hud: {}, event: null, ghosts: [],
    opts: { restart: true, record: false, coach: true, tips: false },
    finish() {
      const out = M.completeTutorial(env.persist.save);
      if (out.ok) env.persist.write(out.save);
      return { kind: 'tutorial', coins: out.ok ? out.coins : 0, notifications: out.ok ? out.notifications : [], spec };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Career (02 §2, 03 §1.18)

/**
 * A career event: RACE / ELIM / DUEL against the league's field, or a solo TA / EDGE / RUSH.
 * @param {object} env
 * @param {object} spec { kind: 'career', eventId, carId }
 * @returns {object} plan
 * @throws {Error} when the event is unknown, locked, or the car cannot enter
 */
export function careerPlan(env, spec) {
  const M = env.meta;
  const save = env.persist.save;
  const ev = M.eventConfig(spec.eventId);
  if (!ev) throw new Error(`Unknown event ${spec.eventId}`);
  const carId = spec.carId || save.garage.lastByClass[ev.classId] || save.garage.current;
  const can = M.canEnterEvent(save, ev.id, carId);
  if (!can.ok) throw new Error(can.reason === 'locked' ? 'This event is still locked' : `This car cannot enter (${can.reason})`);
  const resultId = newResultId();
  const def = M.carDef(carId);
  const player = { id: PLAYER_ID, driver: 'human:0', carId, stats: M.effectiveStats(save, carId, ev.trackSlot) };
  const cars = [player];
  const entries = [carEntry({ id: PLAYER_ID, carId, name: save.profile.name, carName: def.name, look: playerLook(M, save, carId), isPlayer: true })];
  const config = {
    mode: ev.mode, track: { ...ev.track }, seed: seedOf(resultId), laps: ev.laps || 0, duration: ev.durationS || 0, cars,
    rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 },
    meta: { resultId, context: `career:${ev.id}`, trackSlot: ev.trackSlot, classId: ev.classId },
  };
  const solo = ev.mode === 'TA' || ev.mode === 'EDGE' || ev.mode === 'RUSH';
  let traffic = null;
  if (solo) {
    player.gridSlot = 0;
    if (ev.mode === 'TA') config.medals = { ...ev.medals };
    if (ev.mode === 'RUSH') {
      const refCar = M.CLASSES[ev.classId].refCar;
      config.traffic = { stats: M.effectiveStatsFor(refCar, ev.ai.level || 0) };
      traffic = { carId: refCar };
    }
  } else {
    const duel = ev.mode === 'DUEL';
    const field = buildField({
      kind: 'career', eventId: ev.id, league: ev.league, classId: ev.classId, mode: ev.mode, fieldSize: ev.fieldSize,
      gridPos: ev.gridPos, ai: ev.ai, playerCarId: carId, packAssist: env.settings().packAssist !== false,
    });
    if (!duel) player.gridSlot = ev.gridPos - 1;
    if (ev.gridLane !== null && ev.gridLane !== undefined) player.lane = ev.gridLane;
    for (const f of field) {
      const a = aiCar(M, f, { duel });
      cars.push(a.car);
      entries.push(a.entry);
    }
  }
  const slotKey = ev.slotKey;
  const pair = ev.mode === 'TA' ? M.timeAttackPair(save, slotKey, ev.classId) : null;
  const prevBest = pair && pair.record ? pair.record.bestLap : 0;
  const ghosts = ev.mode === 'TA' ? [{ slot: 'a', kind: 'session', carId, label: 'Your best', color: '#F3F6FF' }] : [];
  return {
    kind: 'career', spec: { ...spec, carId }, title: ev.name, caption: null, config, venueId: ev.venue, cars: entries, traffic,
    hud: { medals: ev.mode === 'TA' ? ev.medals : null, pb: prevBest }, event: ev, ghosts,
    opts: { restart: true, record: ev.mode === 'TA', coach: false, tips: true },
    finish(run) {
      const result = run.race.result(PLAYER_ID);
      const commit = commitThrough(env, result);
      const payload = { result, commit, field: fieldRows(this, run.race), event: ev, spec: this.spec };
      if (ev.mode === 'TA' && run.recorder) {
        const lap = storeBestLap(env, {
          slotKey, classId: ev.classId, carId, track: run.race.track, lap: run.recorder.best, prevBest,
          levels: save.garage.cars[carId] ? save.garage.cars[carId].up : 0, tune: M.tuneFor(save, carId, ev.trackSlot),
        });
        if (lap) payload.ghost = { lapPayload: lap };
      }
      return payload;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Quick race and the all-AI demo (attract mode, ?shot=1)

const SLOT_CLASS = { T1: 'C', T2: 'C', T3: 'C', T4: 'C', T5: 'B', T6: 'B', T7: 'B', T8: 'B', T9: 'A', T10: 'A', T11: 'S' };

/**
 * Resolve what a debug / quick spec calls a track: a slot key ('T6', 'T2R') or a layout id ('lamp_loop').
 * @param {string} name
 * @returns {{ slotKey: string, slot: string, track: object }}
 * @throws {Error} for an unknown name
 */
export function resolveTrackName(name) {
  const text = String(name || 'T1');
  if (/^T\d{1,2}[RM]*$/.test(text)) {
    const t = trackOfSlotKey(text);
    return { slotKey: text, slot: t.slot, track: t.track };
  }
  for (const slot of Object.keys(SLOT_MAP)) {
    if (SLOT_MAP[slot].trackId === text) return { slotKey: slot, slot, track: getTrack(text, {}) };
  }
  throw new Error(`Unknown track "${text}"`);
}

/**
 * A quick race: the player's car (or a stock class car) against AI on any shipped layout. Commits nothing.
 * @param {object} env
 * @param {object} spec { kind: 'quick', track?: 'T6'|'lamp_loop', classId?, carId?, laps?, field?, mode?: 'RACE'|'ELIM',
 *   skill?, level?, gridPos?, seed? }
 * @returns {object} plan
 */
export function quickPlan(env, spec) {
  const M = env.meta;
  const save = env.persist.save;
  const t = resolveTrackName(spec.track || spec.slotKey || 'T1');
  const classId = spec.classId || SLOT_CLASS[t.slot] || 'C';
  const owned = save.garage.cars;
  let carId = spec.carId || save.garage.lastByClass[classId] || M.CLASSES[classId].refCar;
  if (!M.carDef(carId)) carId = M.CLASSES[classId].refCar;
  const mine = !!owned[carId];
  const level = typeof spec.level === 'number' ? spec.level : (mine ? M.meanLevel(owned[carId].up) : 0);
  const size = Math.max(2, Math.min(6, spec.field || (t.track.lanes <= 2 ? 4 : 6)));
  const mode = spec.mode === 'ELIM' ? 'ELIM' : 'RACE';
  const gridPos = Math.max(1, Math.min(size, spec.gridPos || size));
  const resultId = newResultId();
  const seed = typeof spec.seed === 'number' ? spec.seed >>> 0 : seedOf(resultId);
  const field = buildField({
    kind: 'roster', classId, mode, fieldSize: size, gridPos, seed, playerCarId: carId,
    ai: { level, skill: typeof spec.skill === 'number' ? spec.skill : 0.7 },
  });
  const def = M.carDef(carId);
  const stats = mine ? M.effectiveStats(save, carId, slotOfKey(t.slotKey)) : M.effectiveStatsFor(carId, level);
  const cars = [{ id: PLAYER_ID, driver: 'human:0', carId, stats, gridSlot: gridPos - 1 }];
  const entries = [carEntry({ id: PLAYER_ID, carId, name: save.profile.name, carName: def.name, look: playerLook(M, save, carId), isPlayer: true })];
  for (const f of field) {
    const a = aiCar(M, f, { assist: 0 });
    cars.push(a.car);
    entries.push(a.entry);
  }
  const laps = spec.laps || Math.max(2, Math.min(8, Math.round(100 / (estimateLapS(M, t, classId, level) || 25))));
  const config = {
    mode, track: t.track, seed, laps, duration: 0, cars, rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 },
    meta: { resultId, context: 'quick', trackSlot: t.slotKey, classId },
  };
  return {
    kind: 'quick', spec, title: t.track.name || 'Quick race', caption: 'Quick race', config, venueId: spec.venue || t.track.venue,
    cars: entries, traffic: null, hud: {}, event: null, ghosts: [],
    opts: { restart: true, record: false, coach: false, tips: true },
    finish(run) {
      const result = run.race.result(PLAYER_ID);
      return { kind: 'quick', result, commit: null, field: fieldRows(this, run.race), spec, title: this.title, caption: 'Quick race · nothing at stake' };
    },
  };
}

function estimateLapS(M, t, classId, level) {
  try {
    const laps = M.refLaps(t.slotKey, classId);
    const v = laps ? (level >= 5 ? laps.PL6 : (level >= 2 ? laps.PL3 : laps.PL0)) : 0;
    if (v > 0) return v;
  } catch (e) { /* fall through */ }
  return t.track.L / 38;
}

/**
 * An all-AI race for the title screen's attract mode and for `?shot=1`.
 * @param {object} env
 * @param {object} spec { kind: 'demo', track?, venue?, car?: carId of the focus car, cars?: 1..6, seed?, skill?,
 *   level?, laps? }
 * @returns {object} plan (its first car, id 'focus', is the one the camera follows)
 */
export function demoPlan(env, spec) {
  const M = env.meta;
  const t = resolveTrackName(spec.track || 'T1');
  const classId = spec.classId || SLOT_CLASS[t.slot] || 'C';
  const size = Math.max(1, Math.min(6, spec.cars || (t.track.lanes <= 2 ? 4 : 6)));
  const seed = typeof spec.seed === 'number' ? spec.seed >>> 0 : 20261212;
  const level = typeof spec.level === 'number' ? spec.level : ({ C: 1, B: 3, A: 4, S: 6 })[classId];
  const field = buildField({
    kind: 'roster', classId, mode: 'RACE', fieldSize: size + 1, gridPos: size + 1, seed,
    ai: { level, skill: typeof spec.skill === 'number' ? spec.skill : 0.82, skillStep: 0.025 },
  });
  const cars = [];
  const entries = [];
  // The focus car starts mid-pack so that the picture has cars ahead of and behind it.
  const focusSlot = Math.min(field.length - 1, Math.floor(field.length / 2));
  const order = [field[focusSlot], ...field.filter((_, i) => i !== focusSlot)];
  order.forEach((f, i) => {
    const carId = i === 0 && spec.car && M.carDef(spec.car) ? spec.car : f.carId;
    const a = aiCar(M, { ...f, carId }, { assist: 0 });
    if (i === 0) { a.car.id = 'focus'; a.entry.id = 'focus'; }
    cars.push(a.car);
    entries.push(a.entry);
  });
  const config = {
    mode: 'RACE', track: t.track, seed, laps: spec.laps || 99, duration: 0, cars,
    rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 },
    meta: { resultId: null, context: 'demo', trackSlot: t.slotKey, classId },
  };
  return {
    kind: 'demo', spec, title: t.track.name || 'Demo', caption: null, config, venueId: spec.venue || t.track.venue, cars: entries,
    traffic: null, hud: { focus: 'focus' }, event: null, ghosts: [],
    opts: { restart: false, record: false, coach: false, tips: false },
    finish() { return null; },
  };
}

/**
 * vTop of a config car for the renderer's speed effects.
 * @param {object} stats EffectiveStats or CarStats
 * @returns {number}
 */
export function vTopOf(stats) {
  try { return stats && typeof stats.accel === 'number' ? stats.vTop : statsFromEffective(stats).vTop; } catch (e) { return 60; }
}

export { slotOfKey, trackOfSlotKey, SLOT_CLASS };
