// Voltline — headless race runner for the AI drivers (src/core/ai). Runs any event and prints the finishing
// order, gaps, lap times, deslots, overtakes and (with --log) what happened on track.
//
//   node tools/sim-race.mjs --track T1 --class C --level 0 --skill 0.75 --laps 5 --seed 3
//   node tools/sim-race.mjs --track T6 --variant reverse --class B --skills 0.9,0.8,0.7,0.6 --mode ELIM
//   node tools/sim-race.mjs --event L3E7 --human 0.85 --log          a career event with a stand-in for the player
//   node tools/sim-race.mjs --track T2 --repeat 10                   ten seeds, one summary line each + totals
//   node tools/sim-race.mjs --track T4 --mode EDGE --duration 60     solo modes (TA, EDGE, RUSH): the REF bot, or
//   node tools/sim-race.mjs --track T4 --mode RUSH --driver wren --skill 0.8      a roster driver with --driver
//   node tools/sim-race.mjs --pace [--tracks T1,T2,T3] [--skills 0.5,0.75,1]     pace-contract table (flying laps)
//   node tools/sim-race.mjs --perf [--track T6]                      driver cost per tick and race speed
//
// Options: --track <slot>      T1 … T11; a suffix R / M / RM selects the variant (T6R), as does --variant
//          --variant forward|reverse|mirror|reverse-mirror
//          --event <id>        a career event of src/meta/data/career.js (track, class, level, skill, laps, field)
//          --class C|B|A|S     default: the class that first races on the slot
//          --level 0..6        uniform upgrade level of the AI cars (default 0)
//          --skill <lead>      skill of the best AI; the k-th gets skill − 0.03·(k − 1)   --skills a,b,… explicit
//          --laps n  --field n  --mode RACE|ELIM|DUEL|TA|EDGE|RUSH  --duration s  --seed n
//          --human <skill>     a scripted stand-in for the player, started last   --human-level n   its car level
//          --assist 0..1       pack-assist strength override   --no-noise   drivers without noise and mistakes
//          --log [--short]     event log (overtakes, deslots, bumps; without --short also lane changes, boosts)
//          --laps-table  --json  --repeat n
//
// The stand-in "human" is an AI driver with the neutral personality at the given skill, entered as
// `human:0` so that pack assist, the end-of-race rule and the grid treat it as the player. With a human in
// the field the event ends when it finishes (01 §13.1): cars still running get an estimated time, shown `~`.

import { pathToFileURL } from 'node:url';
import {
  DT, createRace, getTrack, resolveSlot, statsFromEffective, SIM_VERSION, referenceRun,
} from '../src/core/index.js';
import {
  buildField, driversForRace, flyingLap, paceSolve, modelLap, getDriver, NEUTRAL_PERSONA, trackBrain, FIELD_CARS,
} from '../src/core/ai/index.js';
import { effectiveStatsFor } from '../src/meta/stats.js';
import { eventDef } from '../src/meta/data/career.js';
import { CLASSES } from '../src/meta/data/cars.js';

const SLOT_CLASS = { T1: 'C', T2: 'C', T3: 'C', T4: 'C', T5: 'B', T6: 'B', T7: 'B', T8: 'B', T9: 'A', T10: 'A', T11: 'S' };

/**
 * Compiled track for a slot key such as 'T6' or 'T10R'.
 * @param {string} slotKey
 * @returns {{ track: object, slot: string, slotKey: string }}
 */
export function trackOf(slotKey) {
  const r = resolveSlot(slotKey);
  return { track: getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror }), slot: r.slot, slotKey };
}

/**
 * CarStats of a roster car at a uniform level with a tune.
 * @param {string} carId
 * @param {number} level
 * @param {object|null} [tune]
 * @returns {object} CarStats
 */
export function carStats(carId, level, tune) {
  return statsFromEffective(effectiveStatsFor(carId, level, tune || undefined));
}

/**
 * Build the RaceConfig of an all-AI (or AI + stand-in) event.
 * @param {object} o
 * @param {string} o.slotKey track slot key
 * @param {string} [o.classId] default: the class that first races on the slot
 * @param {number} [o.level] AI upgrade level (default 0)
 * @param {number} [o.skill] lead skill (default 0.75); the k-th driver gets skill − 0.03·(k − 1)
 * @param {number[]} [o.skills] explicit skills, best first (overrides `skill`)
 * @param {number} [o.laps] default round(100 / model lap), 2…8
 * @param {number} [o.field] cars on the grid (default 6; 4 on a 2-lane track)
 * @param {string} [o.mode] RACE (default) | ELIM | DUEL
 * @param {number} [o.seed]
 * @param {number|null} [o.human] skill of a stand-in for the player (omit for an all-AI field)
 * @param {number} [o.humanLevel] upgrade level of the stand-in's car (default: level)
 * @param {number} [o.gridPos] the player's grid position, 1-based (default last)
 * @param {string} [o.eventId] career event id: field faces, rival and pack assist as in that event
 * @param {number} [o.league] career league for the driver pool when there is no eventId
 * @param {number} [o.assist] pack-assist strength override
 * @returns {{ config: object, field: object[], track: object, human: object|null }}
 */
export function buildEvent(o) {
  const { track, slot } = trackOf(o.slotKey);
  const classId = o.classId || SLOT_CLASS[slot] || 'C';
  const level = o.level || 0;
  const mode = o.mode || 'RACE';
  const hasHuman = typeof o.human === 'number';
  let size = o.field || (track.lanes === 2 ? 4 : 6);
  if (mode === 'DUEL') size = 2;
  const lead = o.skills && o.skills.length ? o.skills[0] : (typeof o.skill === 'number' ? o.skill : 0.75);
  const ev = o.eventId ? eventDef(o.eventId) : null;
  const league = o.league || (ev ? ev.league : ({ C: 1, B: 3, A: 5, S: 6 })[classId]);
  const ctx = {
    kind: 'career', eventId: o.eventId || `sim:${o.slotKey}:${o.seed || 1}`, league, classId, mode,
    fieldSize: hasHuman ? size : size + 1, gridPos: hasHuman ? (o.gridPos || size) : size + 1,
    ai: ev ? { ...ev.ai, skill: typeof o.skill === 'number' ? o.skill : ev.ai.skill, level } : { level, skill: lead },
  };
  if (!ev && mode === 'DUEL') ctx.ai.rivalId = ['', 'pip', 'roxy', 'jun', 'sable', 'freya', 'cas'][league];
  let field = buildField(ctx);
  if (!hasHuman && mode === 'DUEL') {
    // An all-AI duel: the rival against the best regular of the pool.
    const other = buildField({ ...ctx, mode: 'RACE', eventId: `${ctx.eventId}:x`, fieldSize: 3, gridPos: 3 })
      .filter((d) => d.driverId !== field[0].driverId)[0];
    field = [field[0], { ...other, skill: field[0].skill - 0.03 }];
  }
  if (o.skills) for (let k = 0; k < field.length && k < o.skills.length; k++) field[k].skill = o.skills[k];
  const cars = field.map((d, k) => ({
    id: d.driverId, driver: `ai:${d.driverId}`, carId: d.carId, stats: carStats(d.carId, d.level, d.tune),
    gridSlot: mode === 'DUEL' ? undefined : d.gridSlot,
    ai: { skill: d.skill, assist: typeof o.assist === 'number' ? o.assist : (hasHuman ? d.assist : 0) },
    _k: k,
  }));
  let human = null;
  if (hasHuman) {
    const carId = CLASSES[classId].refCar;
    human = { id: 'player', driver: 'human:0', carId, stats: carStats(carId, o.humanLevel === undefined ? level : o.humanLevel),
      gridSlot: mode === 'DUEL' ? undefined : (o.gridPos || size) - 1 };
    cars.push(human);
  }
  let laps = o.laps;
  if (!laps && ev && ev.laps) laps = ev.laps;
  if (!laps) {
    const pl = modelLap(track, carStats(CLASSES[classId].refCar, level), 1.02, 1);
    laps = Math.max(2, Math.min(8, Math.round(100 / pl)));
  }
  for (const c of cars) delete c._k;
  if (mode === 'DUEL') for (const c of cars) delete c.gridSlot;
  const config = {
    mode, track, laps, seed: o.seed === undefined ? 1 : o.seed, cars,
    meta: { context: 'sim', trackSlot: slot, classId },
  };
  return { config, field, track, human, classId, level, slotKey: o.slotKey };
}

/**
 * Run an event built by `buildEvent` and collect what happened.
 * @param {object} ev from buildEvent
 * @param {{ human?: number|null, noise?: boolean, log?: boolean, maxTime?: number }} [opts]
 * @returns {object} { race, drivers, ticks, ms, done, rows, log, counts, overtakes, deslots, bumps, laps, … }
 */
export function runEvent(ev, opts = {}) {
  const race = createRace(ev.config);
  const overrides = opts.noise === false ? { noise: false } : undefined;
  const set = driversForRace(race, {
    overrides,
    human: (i) => (typeof opts.human === 'number'
      ? { kind: 'ai', driverId: 'player', skill: opts.human, persona: NEUTRAL_PERSONA } : null),
  });
  const brain = trackBrain(race.track);
  const log = [];
  const counts = {};
  const perCar = race.carIds.map(() => ({ overtakes: 0, passed: 0, bumpsRear: 0, bumpsFront: 0, laneStarts: 0, denied: 0, boosts: 0 }));
  const posAtLap = race.carIds.map(() => []);
  let brakeZoneBumps = 0;
  let hardBumps = 0;
  let afterFlagBumps = 0;
  const maxTicks = Math.ceil((opts.maxTime || 1500) / DT);
  let ticks = 0;
  let aiNs = 0n;
  const t0 = process.hrtime.bigint();
  while (race.state !== 'DONE' && ticks < maxTicks) {
    const snap = race.snapshot();
    const a = process.hrtime.bigint();
    const inputs = set.inputs(snap);
    aiNs += process.hrtime.bigint() - a;
    race.step(inputs);
    ticks++;
    const events = race.drainEvents();
    for (let k = 0; k < events.length; k++) {
      const e = events[k];
      counts[e.type] = (counts[e.type] || 0) + 1;
      if (e.type === 'overtake') {
        const by = race.carIndex(e.by);
        const of = race.carIndex(e.of);
        perCar[by].overtakes++;
        perCar[of].passed++;
        if (opts.log) log.push(`${e.time.toFixed(2).padStart(7)}  overtake  ${e.by} passes ${e.of}${e.draft ? ' (draft)' : ''}${e.boost ? ' (boost)' : ''} at s ${snap.cars[by].s.toFixed(0)}`);
      } else if (e.type === 'deslot') {
        const c = brain.cornerIn[Math.min(brain.N - 1, Math.floor(e.s / brain.ds))];
        if (opts.log) log.push(`${e.time.toFixed(2).padStart(7)}  DESLOT    ${e.car} at s ${e.s.toFixed(0)}${c >= 0 ? ` (corner ${c})` : ''} v ${e.v.toFixed(1)} cause ${e.cause}${e.by ? ' by ' + e.by : ''}`);
      } else if (e.type === 'bump' && e.kind === 'bump') {
        const rr = race.carIndex(e.rear);
        perCar[rr].bumpsRear++;
        perCar[race.carIndex(e.front)].bumpsFront++;
        const d = set.drivers[rr];
        // After the flag the sim drives the cars (01 §13.1): a bump between finished cars is not the driver's.
        const after = race.internal.cars[rr].finished;
        const inBrake = !after && d && d.debug.braking;
        if (after) afterFlagBumps++;
        else if (e.closing >= 3) {
          hardBumps++;
          if (inBrake) brakeZoneBumps++;
        }
        if (opts.log) log.push(`${e.time.toFixed(2).padStart(7)}  bump      ${e.rear} hits ${e.front}, closing ${e.closing.toFixed(1)} m/s${inBrake ? ' (braking zone)' : ''}${after ? ' (after the flag)' : ''}`);
      } else if (e.type === 'laneStart') {
        perCar[e.ci].laneStarts++;
        if (opts.log && opts.log !== 'short') log.push(`${e.time.toFixed(2).padStart(7)}  lane      ${e.car} ${e.from}->${e.to}`);
      } else if (e.type === 'laneDenied') {
        perCar[e.ci].denied++;
      } else if (e.type === 'boostFire') {
        perCar[e.ci].boosts++;
        if (opts.log && opts.log !== 'short') log.push(`${e.time.toFixed(2).padStart(7)}  boost     ${e.car}`);
      } else if (e.type === 'sideRub') {
        if (opts.log) log.push(`${e.time.toFixed(2).padStart(7)}  side rub  ${e.car} on ${e.other}`);
      } else if (e.type === 'lap') {
        posAtLap[e.ci].push(race.internal.cars[e.ci].pos);
      } else if (e.type === 'eliminated') {
        if (opts.log) log.push(`${e.time.toFixed(2).padStart(7)}  OUT       ${e.car} eliminated in P${e.pos}`);
      }
    }
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const R = race.internal;
  const rows = R.cars.filter((c) => !c.traffic).map((c) => {
    const res = race.result(c.index);
    const d = set.drivers[c.index];
    const f = ev.field.find((x) => x.driverId === c.id);
    return {
      id: c.id, index: c.index, carId: c.carId, skill: d ? d.skill : null, rho: d ? d.rho : null, grid: c.gridSlot + 1,
      pos: res.position, total: res.totalTime, finished: res.didFinish !== false && res.finished !== false, best: res.bestLap,
      laps: res.lapTimes.slice(), deslots: res.deslots, overtakes: res.overtakes, passed: res.timesPassed,
      hitsGiven: res.hitsGiven, hitsTaken: res.hitsTaken, boosts: res.boostsFired, laneChanges: res.laneChanges,
      draft: res.draftTime, edge: res.edgeTime, mistakes: d ? d.stats().mistakes : 0, blocks: d ? d.stats().blocks : 0,
      posAtLap: posAtLap[c.index], rating: f ? f.rating : 0, progress: c.p, changes: d ? d.stats().throttleChanges : 0,
      minChangeGap: d ? d.stats().minChangeGap : 0,
    };
  }).sort((a, b) => a.pos - b.pos);
  let overtakes = 0;
  let deslots = 0;
  for (const r of rows) {
    overtakes += r.overtakes;
    deslots += r.deslots;
  }
  return {
    race, drivers: set.drivers, ticks, ms, aiMs: Number(aiNs) / 1e6, done: race.state === 'DONE', rows, log, counts,
    overtakes, deslots, bumps: counts.bump || 0, brakeZoneBumps, hardBumps, afterFlagBumps, simSeconds: ticks * DT,
    speed: (ticks * DT) / (ms / 1000),
  };
}

function fmtT(x) {
  return x > 0 ? x.toFixed(2) : '   -  ';
}

/**
 * Print the result table of a run.
 * @param {object} ev from buildEvent
 * @param {object} run from runEvent
 * @param {{ lapsTable?: boolean }} [opts]
 * @returns {void}
 */
export function printRun(ev, run, opts = {}) {
  const c = ev.config;
  console.log(`\n${c.mode} ${ev.slotKey} "${ev.track.name}" class ${ev.classId} L${ev.level}, ${c.laps} laps, seed ${c.seed}, ${c.cars.length} cars` +
    ` — ${run.simSeconds.toFixed(1)} s sim in ${run.ms.toFixed(0)} ms (${run.speed.toFixed(0)}x real time; drivers ${run.aiMs.toFixed(0)} ms)` +
    `${run.done ? '' : '  ** NOT FINISHED **'}`);
  console.log('  pos driver    car       skill  rho*  grid   total     gap    best  desl ovt psd hit/tkn bst  lc  mist blk  positions by lap');
  const lead = run.rows[0];
  for (const r of run.rows) {
    let gap = '';
    if (r !== lead) {
      if (c.mode === 'ELIM') gap = 'out';
      else if (r.total > 0 && lead.total > 0) gap = `${r.finished ? '' : '~'}+${(r.total - lead.total).toFixed(2)}`;
      else gap = '-';
    }
    console.log(`  ${String(r.pos).padStart(2)}  ${r.id.padEnd(9)} ${String(r.carId || '').padEnd(9)} ${r.skill === null ? '  -  ' : r.skill.toFixed(2).padStart(5)} ${r.rho === null ? '  -  ' : r.rho.toFixed(3)}` +
      `  ${String(r.grid).padStart(2)}  ${fmtT(r.total).padStart(7)} ${gap.padStart(7)} ${fmtT(r.best).padStart(7)}  ${String(r.deslots).padStart(3)} ${String(r.overtakes).padStart(3)} ${String(r.passed).padStart(3)}` +
      `  ${String(r.hitsGiven).padStart(2)}/${String(r.hitsTaken).padEnd(2)}  ${String(r.boosts).padStart(2)} ${String(r.laneChanges).padStart(3)}  ${String(r.mistakes).padStart(3)} ${String(r.blocks).padStart(3)}  ${r.posAtLap.join(' ')}`);
  }
  if (opts.lapsTable) {
    console.log('  lap times:');
    for (const r of run.rows) console.log(`    ${r.id.padEnd(9)} ${r.laps.map((x) => x.toFixed(2)).join('  ')}`);
  }
  const k = run.counts;
  console.log(`  overtakes ${run.overtakes}, deslots ${run.deslots}, bumps ${k.bump || 0} (closing ≥ 3 m/s: ${run.hardBumps}, of those in a braking zone: ${run.brakeZoneBumps}; after the flag: ${run.afterFlagBumps}), side rubs ${k.sideRub || 0}, ` +
    `lane changes ${k.laneStart || 0}, denied ${k.laneDenied || 0}, boosts ${k.boostFire || 0}, draft entries ${k.draftEnter || 0}`);
}

function paceTable(argv) {
  const slots = (arg(argv, '--tracks', 'T1,T2,T3')).split(',');
  const skills = (arg(argv, '--skills', '0.5,0.6,0.7,0.75,0.8,0.9,1.0,1.1')).split(',').map(Number);
  const level = Number(arg(argv, '--level', 0));
  console.log(`Pace contract: boost-free clean flying lap against Tref / (0.86 + 0.14·skill), neutral personality, class reference car L${level}`);
  let worst = 0;
  for (const key of slots) {
    const { track, slot } = trackOf(key);
    const classId = arg(argv, '--class', SLOT_CLASS[slot] || 'C');
    const stats = carStats(CLASSES[classId].refCar, level);
    const ref = flyingLap(track, stats, { kind: 'ref' }, { laps: 3 });
    const oracle = referenceRun(track, stats, {});
    let line = `${key.padEnd(4)} ${classId} REF ${ref.lap.toFixed(3)} (oracle ${oracle.bestLap.toFixed(3)}, ${((ref.lap / oracle.bestLap - 1) * 100).toFixed(2)} %)`;
    for (const sk of skills) {
      const fl = flyingLap(track, stats, { kind: 'ai', skill: sk, persona: NEUTRAL_PERSONA }, { laps: 3 });
      const err = (fl.lap / (ref.lap / (0.86 + 0.14 * sk)) - 1) * 100;
      if (Math.abs(err) > Math.abs(worst)) worst = err;
      line += ` | ${sk.toFixed(2)}: ${fl.lap.toFixed(2)} ${err >= 0 ? '+' : ''}${err.toFixed(2)}% rho ${fl.rho.toFixed(3)}${fl.deslots ? ' DESLOT' : ''}`;
    }
    console.log(line);
  }
  console.log(`worst error ${worst.toFixed(2)} %`);
}

function arg(argv, name, def) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
}

const VARIANT_SUFFIX = { forward: '', reverse: 'R', mirror: 'M', 'reverse-mirror': 'RM', rm: 'RM', r: 'R', m: 'M' };

/**
 * Run a solo event (TA, EDGE, RUSH): the REF bot, or a roster driver, alone on the track (plus the traffic of
 * Overtake Rush, driven by the AI's traffic driver).
 * @param {object} o { slotKey, classId, level, mode, laps, duration, seed, driver, skill }
 * @returns {object} { result, events, ms, simSeconds, driver }
 */
export function runSolo(o) {
  const { track, slot } = trackOf(o.slotKey);
  const classId = o.classId || SLOT_CLASS[slot] || 'C';
  const stats = carStats(CLASSES[classId].refCar, o.level || 0);
  const car = o.driver
    ? { id: o.driver, driver: `ai:${o.driver}`, stats, gridSlot: 0, ai: { skill: typeof o.skill === 'number' ? o.skill : 0.75 } }
    : { id: 'ref', driver: 'ref', stats, gridSlot: 0, ai: o.mode === 'EDGE' ? { variant: 'edge' } : {} };
  const config = { mode: o.mode, track, seed: o.seed === undefined ? 1 : o.seed, cars: [car], meta: { context: 'sim', trackSlot: slot, classId } };
  if (o.mode === 'TA') config.laps = o.laps || 4; else config.duration = o.duration || (o.mode === 'EDGE' ? 60 : 75);
  if (o.mode === 'RUSH') config.traffic = { stats };
  const race = createRace(config);
  const set = driversForRace(race);
  const counts = {};
  let ticks = 0;
  const t0 = process.hrtime.bigint();
  while (race.state !== 'DONE' && ticks < 1500 / DT) {
    race.step(set.inputs(race.snapshot()));
    ticks++;
    const events = race.drainEvents();
    for (let k = 0; k < events.length; k++) counts[events[k].type] = (counts[events[k].type] || 0) + 1;
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { result: race.result(0), counts, ms, simSeconds: ticks * DT, driver: set.drivers[0], config, classId, level: o.level || 0 };
}

function printSolo(o, run) {
  const r = run.result;
  const c = run.config;
  console.log(`\n${c.mode} ${o.slotKey} class ${run.classId} L${run.level}, ${c.mode === 'TA' ? c.laps + ' timed laps' : c.duration + ' s'}, seed ${c.seed}, driver ${c.cars[0].id}` +
    `${run.driver ? ` (skill ${run.driver.skill.toFixed(2)}, rho* ${run.driver.rho.toFixed(3)})` : ''} — ${run.simSeconds.toFixed(1)} s sim in ${run.ms.toFixed(0)} ms`);
  if (c.mode === 'TA') console.log(`  best lap ${r.bestLap.toFixed(3)}   laps ${r.lapTimes.map((x) => x.toFixed(3)).join('  ')}`);
  if (c.mode === 'EDGE') console.log(`  edge score ${r.edgeScore}   edge time ${r.edgeTime.toFixed(1)} s   longest chain ${r.longestEdgeChain.toFixed(1)} s`);
  if (c.mode === 'RUSH') console.log(`  passes ${r.overtakes}   hits given ${r.hitsGiven}   lane changes ${r.laneChanges}   distance ${r.distanceM.toFixed(0)} m`);
  console.log(`  deslots ${r.deslots}, boosts ${r.boostsFired}, near saves ${r.nearSaves}, edge time ${r.edgeTime.toFixed(1)} s, draft time ${r.draftTime.toFixed(1)} s`);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('see the header of tools/sim-race.mjs');
    return;
  }
  if (argv.includes('--pace')) {
    paceTable(argv);
    return;
  }
  const eventId = arg(argv, '--event', null);
  const evd = eventId ? eventDef(eventId) : null;
  if (eventId && !evd) throw new Error(`unknown event ${eventId}`);
  const humanArg = arg(argv, '--human', null);
  let slotKey = arg(argv, '--track', evd ? evd.slotKey : 'T1');
  if (argv.includes('--variant')) {
    const v = String(arg(argv, '--variant', 'forward')).toLowerCase();
    if (VARIANT_SUFFIX[v] === undefined) throw new Error(`unknown variant "${v}" (forward, reverse, mirror, reverse-mirror)`);
    slotKey = slotKey.replace(/[RM]+$/, '') + VARIANT_SUFFIX[v];
  }
  const o = {
    slotKey,
    classId: arg(argv, '--class', evd ? evd.classId : undefined),
    level: Number(arg(argv, '--level', evd ? evd.ai.level : 0)),
    skill: argv.includes('--skill') ? Number(arg(argv, '--skill', 0.75)) : (evd ? evd.ai.skill : 0.75),
    skills: argv.includes('--skills') ? arg(argv, '--skills', '').split(',').map(Number) : undefined,
    laps: argv.includes('--laps') ? Number(arg(argv, '--laps', 0)) : (evd && evd.laps ? evd.laps : undefined),
    duration: argv.includes('--duration') ? Number(arg(argv, '--duration', 60)) : (evd && evd.durationS ? evd.durationS : undefined),
    field: argv.includes('--field') ? Number(arg(argv, '--field', 6)) : (evd ? evd.fieldSize : undefined),
    mode: arg(argv, '--mode', evd ? evd.mode : 'RACE'),
    seed: Number(arg(argv, '--seed', 1)),
    human: humanArg === null ? null : Number(humanArg),
    humanLevel: argv.includes('--human-level') ? Number(arg(argv, '--human-level', 0)) : undefined,
    gridPos: evd ? evd.gridPos : undefined,
    eventId: eventId || undefined,
    assist: argv.includes('--assist') ? Number(arg(argv, '--assist', 0)) : undefined,
    driver: arg(argv, '--driver', null),
  };
  const repeat = Number(arg(argv, '--repeat', 1));
  const runOpts = { human: o.human, noise: !argv.includes('--no-noise'), log: argv.includes('--log') ? (argv.includes('--short') ? 'short' : true) : false };
  console.log(`Voltline sim-race — SIM_VERSION ${SIM_VERSION}`);
  if (o.mode === 'TA' || o.mode === 'EDGE' || o.mode === 'RUSH') {
    const run = runSolo(o);
    if (argv.includes('--json')) console.log(JSON.stringify({ event: { mode: o.mode, track: o.slotKey, classId: run.classId, level: run.level }, result: run.result }, null, 1));
    else printSolo(o, run);
    return;
  }
  if (['RACE', 'ELIM', 'DUEL'].indexOf(o.mode) < 0) throw new Error(`unknown mode "${o.mode}" (RACE, ELIM, DUEL, TA, EDGE, RUSH)`);
  if (argv.includes('--perf')) {
    const ev = buildEvent(o);
    runEvent(ev, runOpts);                                  // warm-up
    const run = runEvent(buildEvent(o), runOpts);
    const n = run.drivers.filter(Boolean).length;
    console.log(`${o.slotKey}: ${run.ticks} ticks, ${n} drivers: race ${run.speed.toFixed(0)}x real time; drivers ${(run.aiMs * 1e3 / run.ticks).toFixed(1)} us per tick ` +
      `(${(run.aiMs * 1e3 / run.ticks / n).toFixed(2)} us per driver per tick), sim ${((run.ms - run.aiMs) * 1e3 / run.ticks).toFixed(1)} us per tick`);
    return;
  }
  if (repeat > 1) {
    const tot = { overtakes: 0, deslots: 0, bumps: 0, hard: 0, brake: 0, unfinished: 0 };
    for (let k = 0; k < repeat; k++) {
      const ev = buildEvent({ ...o, seed: o.seed + k });
      const run = runEvent(ev, runOpts);
      const order = run.rows.map((r) => `${r.id}${r.deslots ? '*' + r.deslots : ''}`).join(' ');
      const last = run.rows[run.rows.length - 1];
      const spread = last.total > 0 && ev.config.mode !== 'ELIM' ? (last.total - run.rows[0].total).toFixed(1) : '-';
      console.log(`seed ${String(o.seed + k).padStart(3)}: ${run.done ? 'done' : 'STUCK'} ${run.simSeconds.toFixed(0).padStart(4)} s  overtakes ${String(run.overtakes).padStart(2)}  deslots ${String(run.deslots).padStart(2)}  bumps ${String(run.bumps).padStart(2)}  spread ${String(spread).padStart(5)} s  ${run.speed.toFixed(0).padStart(4)}x  ${order}`);
      tot.overtakes += run.overtakes;
      tot.deslots += run.deslots;
      tot.bumps += run.bumps;
      tot.hard += run.hardBumps;
      tot.brake += run.brakeZoneBumps;
      if (!run.done) tot.unfinished++;
    }
    console.log(`total over ${repeat} races: overtakes ${tot.overtakes}, deslots ${tot.deslots}, bumps ${tot.bumps} (closing ≥ 3 m/s: ${tot.hard}, of those in a braking zone: ${tot.brake}), unfinished ${tot.unfinished}`);
    return;
  }
  const ev = buildEvent(o);
  const run = runEvent(ev, runOpts);
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ event: { mode: ev.config.mode, track: ev.slotKey, classId: ev.classId, level: ev.level, laps: ev.config.laps, seed: ev.config.seed },
      rows: run.rows, counts: run.counts, speed: run.speed }, null, 1));
    return;
  }
  printRun(ev, run, { lapsTable: argv.includes('--laps-table') });
  if (runOpts.log) {
    console.log('  log:');
    for (const l of run.log) console.log('   ' + l);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

export { getDriver, paceSolve, FIELD_CARS };
