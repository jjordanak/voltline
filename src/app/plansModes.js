// Voltline app — race plans, part 2: Time Attack free play (03 §4), the Daily Challenge (02 §8.3, 03 §6), a ranked
// race (03 §3.4), a ghost challenge link (03 §5.7) and one race of a versus series (03 §7). See plans.js for the
// shape of a plan. No DOM, no Three.js.

import { SIM_VERSION, hash32 } from '../core/index.js';
import { buildField, refLap, refRun } from '../core/ai/index.js';
import {
  validate, createPlayer, paceGhost, paceGhostFace, lapPayload, ghostOutcome, replyInfo,
} from '../core/ghost/index.js';
import {
  PLAYER_ID, TA_SESSION_LAPS, newResultId, seedOf, hslHex, aiLook, playerLook, carEntry, aiCar, fieldRows,
  commitThrough, storeBestLap, slotOfKey, trackOfSlotKey,
} from './plans.js';
import { MODE_NAMES } from '../ui/components/format.js';
import { createEdgeRefJob, EDGE_REF_RULES } from './edgeRef.js';

const MEDAL_ORDER = ['bronze', 'silver', 'gold', 'volt'];
const PACE_KEY = 'voltline.pace.';
const DAILY_REF_KEY = 'voltline.dailyref';
const paceMemo = new Map();
const dailyRefMemo = new Map();
const dailyRefJobs = new Map();
/** Edge Run Dailies: REF runs (noise and mistakes on) behind the day's edgeScore, their median (R2-APP-03; odd). */
export const DAILY_EDGE_RUNS = 11;
/** Version of the stored REF block: 2 = an EDGE edgeScore is the median of DAILY_EDGE_RUNS mistake-on REF runs. */
const DAILY_REF_V = 2;

function defaultLookOf(M, carId) {
  const def = M.carDef(carId);
  return { ...(def ? def.look : {}), glow: 'rail.cyan', spark: 'spark.white_gold' };
}

/**
 * Turn a stored payload into a ghost player on a known track.
 * @param {object} env planner environment
 * @param {string|null} payload
 * @param {object} track compiled Track the session runs on
 * @returns {{ player: object, ghost: object, id: string }|null} null when there is no payload or it does not fit
 */
export function playerFromPayload(env, payload, track) {
  if (!payload) return null;
  let v = null;
  try { v = validate(payload, { track, created: env.persist.save.ghostLinks.created }); } catch (e) { v = null; }
  if (!v || !v.playable || !v.ghost) return null;
  const stats = env.meta.effectiveStatsFor(v.ghost.carId, v.ghost.levels, v.ghost.tune);
  return { player: createPlayer(v.ghost, track, { walk: v.walk, stats }), ghost: v.ghost, id: v.id };
}

/**
 * The pace ghost of one medal (03 §4.3): generated once per (track, class, medal time), kept in memory and in
 * localStorage (`voltline.pace.<slotKey>.<class>.<medal>`).
 * @param {object} env
 * @param {{ slotKey: string, classId: string, medal: string, medalTime: number, track: object }} o
 * @returns {{ player: object, ghost: object, face: object }|null}
 */
export function paceGhostFor(env, o) {
  const face = paceGhostFace(slotOfKey(o.slotKey), o.medal);
  if (!face || !(o.medalTime > 0)) return null;
  const key = `${o.slotKey}.${o.classId}.${o.medal}`;
  const tag = `${SIM_VERSION}:${o.medalTime}`;
  const memo = paceMemo.get(key);
  if (memo && memo.tag === tag) return memo.value;
  const stats = env.meta.effectiveStatsFor(face.carOf(o.classId), face.level);
  let ghost = null;
  let walk;
  const stored = env.persist.getJson(PACE_KEY + key);
  if (stored && stored.tag === tag && stored.payload) {
    let v = null;
    try { v = validate(stored.payload, { track: o.track }); } catch (e) { v = null; }
    if (v && v.playable) { ghost = v.ghost; walk = v.walk; }
  }
  if (!ghost) {
    let made = null;
    try { made = paceGhost({ track: o.track, slot: slotOfKey(o.slotKey), classId: o.classId, medal: o.medal, medalTime: o.medalTime, stats }); } catch (e) { made = null; }
    if (!made || !made.ok) { paceMemo.set(key, { tag, value: null }); return null; }
    ghost = made.ghost;
    env.persist.setJson(PACE_KEY + key, { tag, payload: made.payload });
  }
  const value = { player: createPlayer(ghost, o.track, { walk, stats }), ghost, face };
  paceMemo.set(key, { tag, value });
  return value;
}

// ---------------------------------------------------------------------------------------------------------------
// Time Attack free play

/**
 * A Time Attack free-play session: out-lap + 3 timed laps, up to two ghosts (03 §4.4).
 * @param {object} env
 * @param {object} spec { kind: 'timeAttack', slotKey, classId, carId, ghosts: { a, b } }
 * @returns {object} plan
 */
export function timeAttackPlan(env, spec) {
  const M = env.meta;
  const save = env.persist.save;
  const slotKey = spec.slotKey || 'T1';
  const classId = spec.classId || 'C';
  const pair = M.timeAttackPair(save, slotKey, classId);
  if (!pair || !pair.available) throw new Error('This track and class are not open in Time Attack yet');
  const carId = spec.carId || save.garage.lastByClass[classId] || save.garage.current;
  const def = M.carDef(carId);
  if (!def || def.classId !== classId || !save.garage.cars[carId]) throw new Error('Pick a car of this class that you own');
  const t = trackOfSlotKey(slotKey);
  const resultId = newResultId();
  const config = {
    mode: 'TA', track: t.track, seed: seedOf(resultId), laps: TA_SESSION_LAPS, duration: 0,
    cars: [{ id: PLAYER_ID, driver: 'human:0', carId, stats: M.effectiveStats(save, carId, t.slot), gridSlot: 0 }],
    rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 }, medals: { ...pair.medals },
    meta: { resultId, context: `ta:${slotKey}:${classId}`, trackSlot: slotKey, classId },
  };
  const record = pair.record || null;
  const prevBest = record ? record.bestLap : 0;
  const want = spec.ghosts || {};
  const ghosts = [];
  // slot A: personal best (default when one exists), or a received link for this track
  let a = null;
  const aSel = want.a === undefined ? 'pb' : String(want.a);
  if (aSel.indexOf('rx:') === 0 && env.ghosts) {
    const id = aSel.slice(3);
    a = playerFromPayload(env, env.ghosts.rxGet(id), t.track);
    if (a) { env.ghosts.rxTouch(id); ghosts.push({ slot: 'a', kind: 'fixed', carId: a.ghost.carId, label: a.ghost.name || 'Friend', color: '#FF3DAE', player: a.player }); }
  }
  if (!a && aSel !== 'none') {
    a = aSel === 'pb' && env.ghosts ? playerFromPayload(env, env.ghosts.pb(slotKey, classId), t.track) : null;
    ghosts.push({ slot: 'a', kind: 'session', carId: a ? a.ghost.carId : carId, label: 'Your best', color: '#F3F6FF', player: a ? a.player : null });
  }
  // slot B: a medal's pace ghost
  let bSel = want.b === undefined ? 'next' : String(want.b);
  if (bSel === 'next') bSel = MEDAL_ORDER[Math.min(MEDAL_ORDER.length - 1, record ? record.medal : 0)];
  if (MEDAL_ORDER.indexOf(bSel) >= 0) {
    const pg = paceGhostFor(env, { slotKey, classId, medal: bSel, medalTime: pair.medals[bSel], track: t.track });
    if (pg) ghosts.push({ slot: 'b', kind: 'fixed', carId: pg.ghost.carId, label: pg.ghost.name || pg.face.name, color: hslHex(pg.face.hue, 1, 0.62), player: pg.player });
  }
  const title = t.track.name || M.parseSlotKey(slotKey).def.name;
  return {
    kind: 'timeAttack', spec: { ...spec, slotKey, classId, carId }, title, caption: `Time Attack · class ${classId}`, config, venueId: t.track.venue,
    cars: [carEntry({ id: PLAYER_ID, carId, name: save.profile.name, carName: def.name, look: playerLook(M, save, carId), isPlayer: true })],
    traffic: null, hud: { medals: pair.medals, pb: prevBest, ghostLabel: ghosts.length ? ghosts[0].label : undefined }, event: null, ghosts,
    opts: { restart: true, record: true, coach: false, tips: true },
    finish(run) {
      const result = run.race.result(PLAYER_ID);
      const commit = commitThrough(env, result);
      const payload = { kind: 'ta', result, commit, field: [], medals: pair.medals, title, caption: this.caption, spec: this.spec };
      const lap = run.recorder ? storeBestLap(env, {
        slotKey, classId, carId, track: run.race.track, lap: run.recorder.best, prevBest,
        levels: save.garage.cars[carId].up, tune: M.tuneFor(save, carId, t.slot),
      }) : null;
      if (lap) payload.ghost = { lapPayload: lap };
      return payload;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Daily Challenge

/**
 * A date's REF block if it is already known (memory, or `voltline.dailyref` written by this version for this day).
 * @param {object} env
 * @param {string} dayKey
 * @returns {object|null|undefined} undefined: not computed yet; null: no Daily for that date
 */
function knownDailyRef(env, dayKey) {
  if (dailyRefMemo.has(dayKey)) return dailyRefMemo.get(dayKey);
  const M = env.meta;
  const spec = M.dailySpec(dayKey);
  const info = spec ? M.dailyTrackInfo(dayKey) : null;
  if (!spec || !info || !info.ok) return null;
  const stored = env.persist.getJson(DAILY_REF_KEY);
  if (stored && stored.day === dayKey && stored.sim === SIM_VERSION && stored.key === info.key && stored.v === DAILY_REF_V && stored.ref) {
    dailyRefMemo.set(dayKey, stored.ref);
    return stored.ref;
  }
  return undefined;
}

function dailyRefJob(env, dayKey) {
  let job = dailyRefJobs.get(dayKey);
  if (job) return job;
  const M = env.meta;
  const spec = M.dailySpec(dayKey);
  job = { dayKey, spec, info: M.dailyTrackInfo(dayKey), base: null, edge: null, ref: null };
  if (dailyRefJobs.size >= 2) dailyRefJobs.delete(dailyRefJobs.keys().next().value);
  dailyRefJobs.set(dayKey, job);
  return job;
}

// One slice of the work: first the REF lap and the mistake-free REF run (parLap, parTime, rushCount), then, on an
// Edge Run day, one mistake-on REF run per call (R2-APP-03). Returns true once the block is complete (and stored).
function dailyRefSlice(env, job) {
  if (job.ref) return true;
  const M = env.meta;
  const { spec, info, dayKey } = job;
  const stats = spec.loaner.stats;
  if (!job.base) {
    let parLap = 0;
    try { parLap = refLap(info.track, stats).lap; } catch (e) { parLap = 0; }
    const shape = M.dailyEventShape(spec, { lanes: info.lanes, parLap });
    let base = { parLap, parTime: 0, edgeScore: null, rushCount: null };
    try {
      const trafficStats = M.effectiveStatsFor(M.CLASSES[spec.classId].refCar, spec.loaner.level);
      const run = refRun({ mode: spec.mode, track: info.track, laps: shape.laps || 3, duration: shape.seconds || 0, stats, trafficStats, seed: spec.raceSeed });
      base = { parLap: run.parLap > 0 ? Math.min(run.parLap, parLap > 0 ? parLap : run.parLap) : parLap, parTime: run.parTime, edgeScore: run.edgeScore, rushCount: run.rushCount };
    } catch (e) { /* keep the lap-only block: position targets do not need more */ }
    job.base = base;
    if (spec.mode === 'EDGE' && shape.seconds > 0) {
      // the career's method (tools/ref-laps.mjs, R1-META-04) on the day's track, loaner and race rules; seeds from the date
      job.edge = createEdgeRefJob({
        track: info.track, duration: shape.seconds, stats, runs: DAILY_EDGE_RUNS,
        seedOf: (k) => hash32(`edgeref:daily:${dayKey}:${k}`), rules: { ...EDGE_REF_RULES, ...M.dailyRaceRules(dayKey) },
      });
      return false;
    }
  } else if (job.edge && !job.edge.done) {
    try { job.edge.step(); } catch (e) { console.error(e); job.edge = null; }   // keep the mistake-free score
    if (job.edge && !job.edge.done) return false;
  }
  const ref = { ...job.base };
  const median = job.edge && job.edge.done ? job.edge.result().score : 0;
  if (median > 0) ref.edgeScore = Math.round(median / 10) * 10;         // to 10 points, as the career's blocks
  job.ref = ref;
  dailyRefMemo.set(dayKey, ref);
  dailyRefJobs.delete(dayKey);
  env.persist.setJson(DAILY_REF_KEY, { day: dayKey, sim: SIM_VERSION, key: info.key, v: DAILY_REF_V, ref });
  return true;
}

/**
 * The REF block of a date's Daily: the REF bot in the loaner on the day's track with the day's conditions
 * (parLap, parTime, edgeScore, rushCount), cached in memory and in localStorage for the day. parLap / parTime /
 * rushCount come from one mistake-free REF run (0.1–0.5 s); an Edge Run day's edgeScore is the median of
 * DAILY_EDGE_RUNS REF runs with noise and mistakes on (about 80 ms each here), the career's method (R2-APP-03).
 * Deterministic per date: every device gets the same targets. `dailyRefStep` does the same work in slices.
 * @param {object} env
 * @param {string} dayKey
 * @returns {object|null} null for an invalid date
 */
export function dailyRefFor(env, dayKey) {
  const known = knownDailyRef(env, dayKey);
  if (known !== undefined) return known;
  const job = dailyRefJob(env, dayKey);
  while (!dailyRefSlice(env, job)) { /* the remaining runs */ }
  return job.ref;
}

/**
 * Do one slice of a date's REF block (see dailyRefFor), so a page can spread it over frames while the Daily card
 * shows "surveying". `dailyRefFor` picks up the work done so far.
 * @param {object} env
 * @param {string} dayKey
 * @returns {{ done: boolean, ref: object|null }} ref once done (null for an invalid date)
 */
export function dailyRefStep(env, dayKey) {
  const known = knownDailyRef(env, dayKey);
  if (known !== undefined) return { done: true, ref: known };
  const job = dailyRefJob(env, dayKey);
  return dailyRefSlice(env, job) ? { done: true, ref: job.ref } : { done: false, ref: null };
}

/**
 * The results caption of a Daily: "Daily · Sun 13 Dec · Time Attack" (the day as the Daily screen writes it,
 * src/ui/screens/modeKit.js `dayLabel`, without its locale-free date code pulling in that DOM module).
 * @param {string} dayKey YYYY-MM-DD
 * @param {string} mode RaceConfig mode
 * @returns {string}
 */
export function dailyCaption(dayKey, mode) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey));
  let day = String(dayKey || '');
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    day = `${'SunMonTueWedThuFriSat'.substr(d.getUTCDay() * 3, 3)} ${d.getUTCDate()} ${'JanFebMarAprMayJunJulAugSepOctNovDec'.substr(d.getUTCMonth() * 3, 3)}`;
  }
  return `Daily · ${day} · ${MODE_NAMES[mode] || mode}`;
}

/**
 * The Daily Challenge of a date: the day's generated track, conditions, loaner and field.
 * @param {object} env
 * @param {object} spec { kind: 'daily', dayKey, attempt } (the UI has already counted the attempt)
 * @returns {object} plan
 */
export function dailyPlan(env, spec) {
  const M = env.meta;
  const save = env.persist.save;
  const dayKey = spec.dayKey || env.today();
  const ds = M.dailySpec(dayKey);
  const info = ds ? M.dailyTrackInfo(dayKey) : null;
  if (!ds || !info || !info.ok) throw new Error('No Daily Challenge for this date');
  if (!M.isUnlocked(save, 'dailyChallenge')) throw new Error('The Daily Challenge is still locked');
  const ref = dailyRefFor(env, dayKey);
  const shape = M.dailyEventShape(ds, { lanes: info.lanes, parLap: ref ? ref.parLap : 0 });
  const targets = M.dailyTargets(ds, ref, { fieldSize: shape.fieldSize });
  const carId = ds.carId;
  const def = M.carDef(carId);
  const resultId = newResultId();
  const player = { id: PLAYER_ID, driver: 'human:0', carId, stats: ds.loaner.stats, gridSlot: Math.max(0, shape.gridPos - 1) };
  const cars = [player];
  const look = { ...defaultLookOf(M, carId), ...(ds.loaner.look || {}), color: '#D9FF3A' };
  const entries = [carEntry({ id: PLAYER_ID, carId, name: save.profile.name, carName: def.name, look, isPlayer: true })];
  const mode = ds.mode;
  const config = {
    mode, track: info.track, seed: ds.raceSeed >>> 0, laps: shape.laps || 0, duration: shape.seconds || 0, cars,
    rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25, ...M.dailyRaceRules(dayKey) },
    meta: { resultId, context: `daily:${dayKey}`, trackSlot: info.slotKey, classId: ds.classId },
  };
  let traffic = null;
  let medals = null;
  if (mode === 'TA') {
    medals = { bronze: targets.bronze, silver: targets.silver, gold: targets.gold, volt: 0 };
    if (!targets.pending) config.medals = { bronze: targets.bronze, silver: targets.silver, gold: targets.gold };
  } else if (mode === 'RUSH') {
    const refCar = M.CLASSES[ds.classId].refCar;
    config.traffic = { stats: M.effectiveStatsFor(refCar, ds.loaner.level) };
    traffic = { carId: refCar };
  } else if (mode === 'RACE' || mode === 'ELIM') {
    const field = buildField({ kind: 'daily', dayKey, classId: ds.classId, mode, fieldSize: shape.fieldSize, gridPos: shape.gridPos, ai: ds.ai, playerCarId: carId });
    for (const f of field) {
      const a = aiCar(M, f, { assist: 0 });
      cars.push(a.car);
      entries.push(a.entry);
    }
  }
  const record = save.daily && save.daily.records ? save.daily.records[dayKey] : null;
  const ghosts = mode === 'TA' ? [{ slot: 'a', kind: 'session', carId, label: 'Your best', color: '#F3F6FF', player: (() => {
    const g = env.ghosts ? playerFromPayload(env, env.ghosts.daily(), info.track) : null;
    return g ? g.player : null;
  })() }] : [];
  const caption = dailyCaption(dayKey, mode);
  return {
    kind: 'daily', spec: { ...spec, dayKey }, title: 'Daily Challenge', caption, config, venueId: info.venue, cars: entries, traffic,
    hud: { medals, pb: mode === 'TA' && record && record.best > 0 ? record.best : 0, chip: { label: 'Daily', value: ds.carName || def.name, tone: '' } },
    event: null, ghosts, opts: { restart: true, record: mode === 'TA', coach: false, tips: true },
    finish(run) {
      const result = run.race.result(PLAYER_ID);
      const commit = commitThrough(env, result, { dailyRef: ref });
      const payload = {
        kind: 'daily', result, commit, field: fieldRows(this, run.race), medals: medals ? { ...medals, volt: medals.gold * 0.97 } : null,
        thresholds: targets, title: 'Daily Challenge', caption, spec: { kind: 'daily', dayKey },
      };
      if (mode === 'TA' && run.recorder && run.recorder.best && run.recorder.best.ok) {
        const bd = commit && commit.breakdown && commit.breakdown.daily;
        let out = null;
        try {
          out = lapPayload(run.recorder.best, { track: run.race.track, carId, levels: ds.loaner.level, tune: ds.loaner.tune, dayKey, seed: save.seed, name: save.profile.name, round: 0, daily: true });
        } catch (e) { out = null; }
        if (out && out.ok) {
          if (env.ghosts && (!env.ghosts.daily() || (bd && bd.newBestLap))) env.ghosts.dailyPut(out.payload);
          payload.ghost = { lapPayload: out.payload };
        }
      }
      return payload;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Ranked

/**
 * The player's next ranked race (03 §3.4). Writes the pending key; the session marks it `go` at the lights.
 * @param {object} env
 * @param {object} spec { kind: 'ranked', carId }
 * @returns {object} plan
 */
export function rankedPlan(env, spec) {
  const M = env.meta;
  const save = env.persist.save;
  const carId = spec.carId || save.garage.current;
  const card = M.rankedCard(save, env.today(), carId);
  if (!card.ok) throw new Error(card.reason === 'locked' ? 'Ranked opens when the first rival is beaten' : `No ranked race (${card.reason})`);
  const resultId = newResultId();
  const config = M.rankedRaceConfig(save, card, { resultId });
  const pending = M.rankedPending(card);
  const def = M.carDef(carId);
  const entries = [carEntry({ id: M.RANKED_PLAYER_ID, carId, name: save.profile.name, carName: def.name, look: playerLook(M, save, carId), isPlayer: true })];
  for (const o of card.opponents) {
    const od = M.carDef(o.carId);
    entries.push(carEntry({ id: o.id, carId: o.carId, name: o.name, carName: od ? od.name : '', look: aiLook({ id: o.id, hue: o.hue }), isRival: !!o.nemesis, driverId: o.id, hue: o.hue }));
  }
  const view = M.rankedView ? M.rankedView(save, env.today()) : null;
  const chipLabel = view && view.label ? view.label : 'Ranked';
  const title = card.track.name || 'Ranked circuit';
  return {
    kind: 'ranked', spec: { ...spec, carId }, title, caption: `Ranked · race ${card.n + 1}`, config, venueId: card.track.venue, cars: entries,
    traffic: null, event: null, ghosts: [], card, pending,
    hud: { chip: { label: chipLabel, byPos: card.deltaByPos.map((d) => (d > 0 ? `+${d}` : String(d))), tone: '' } },
    opts: { restart: false, record: false, coach: false, tips: true, ranked: true },
    /** Start pressed: the pending key exists from now on (a closed tab before GO costs nothing). */
    arm() { env.persist.setJson(M.RANKED_PENDING_KEY, pending); },
    /** Lights out: from here an interrupted race is a no-contest or a forfeit (03 §3.4). */
    go() { env.persist.setJson(M.RANKED_PENDING_KEY, { ...pending, go: true }); },
    /** Forfeit from the pause menu. @returns {{ ok: boolean, summary: object|null }} */
    forfeit() {
      const out = M.rankedForfeit(env.persist.save, pending, { today: env.today() });
      if (out.ok) env.persist.write(out.save);
      env.persist.removeItem(M.RANKED_PENDING_KEY);
      return out;
    },
    /** Quit before the lights went out: nothing happened. */
    disarm() { env.persist.removeItem(M.RANKED_PENDING_KEY); },
    finish(run) {
      const result = run.race.result(M.RANKED_PLAYER_ID);
      result.nominalS = card.nominalS;
      const all = run.race.results().slice().sort((x, y) => x.position - y.position);
      const order = all.map((r) => r.id);
      const ahead = order.slice(0, Math.max(0, order.indexOf(M.RANKED_PLAYER_ID)));
      const commit = commitThrough(env, result, { ranked: { ...pending, go: true, ahead, order } });
      env.persist.removeItem(M.RANKED_PENDING_KEY);
      return { kind: 'ranked', result, commit, field: fieldRows(this, run.race), title, caption: this.caption, spec: this.spec };
    },
  };
}

/**
 * Deal with a pending ranked race found at boot (03 §3.4).
 * @param {object} env
 * @returns {{ action: string, summary: object|null }|null} null when there was no key
 */
export function resumeRanked(env) {
  const M = env.meta;
  if (!M.RANKED_PENDING_KEY || !M.rankedResume) return null;
  const raw = env.persist.getItem(M.RANKED_PENDING_KEY);
  if (!raw) return null;
  let pending = null;
  try { pending = JSON.parse(raw); } catch (e) { pending = null; }
  env.persist.removeItem(M.RANKED_PENDING_KEY);
  let out = null;
  try { out = M.rankedResume(env.persist.save, pending, env.today()); } catch (e) { out = null; }
  if (!out) return null;
  if (out.save && out.save !== env.persist.save) env.persist.write(out.save);
  return { action: out.action, summary: out.summary || null };
}

// ---------------------------------------------------------------------------------------------------------------
// Ghost challenge link

/**
 * Race a ghost link: a Time Attack session in the ghost's car against the ghost (03 §5.7).
 * @param {object} env
 * @param {object} spec { kind: 'ghost', id, payload, tune: { gear, magnet } }
 * @returns {object} plan
 */
export function ghostPlan(env, spec) {
  const M = env.meta;
  const save = env.persist.save;
  const payloadText = spec.payload || (env.ghosts && spec.id ? env.ghosts.rxGet(spec.id) : null);
  let v = null;
  try { v = validate(payloadText, { created: save.ghostLinks.created, dailyTrack: M.dailyTrack }); } catch (e) { v = null; }
  if (!v || !v.playable) throw new Error((v && v.message) || 'This challenge link cannot be raced');
  if (env.ghosts && v.id) env.ghosts.rxTouch(v.id);
  const g = v.ghost;
  const carId = g.carId;
  const def = M.carDef(carId);
  const tune = spec.tune || g.tune || { gear: 0, magnet: 0 };
  const stats = M.effectiveStatsFor(carId, g.levels, tune);
  const ghostStats = M.effectiveStatsFor(carId, g.levels, g.tune);
  const resultId = newResultId();
  const lapS = g.lapMs / 1000;
  const config = {
    mode: 'TA', track: v.track, seed: seedOf(resultId), laps: TA_SESSION_LAPS, duration: 0,
    cars: [{ id: PLAYER_ID, driver: 'human:0', carId, stats, gridSlot: 0 }],
    rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 },
    meta: { resultId, context: `ghost:${v.id}`, trackSlot: v.track.slot || null, classId: def ? def.classId : 'C' },
  };
  const owned = !!save.garage.cars[carId];
  const look = owned ? playerLook(M, save, carId) : { ...defaultLookOf(M, carId), color: '#D9FF3A' };
  const name = g.name || 'A friend';
  const title = v.track.name || 'Ghost challenge';
  return {
    kind: 'ghost', spec: { ...spec, id: v.id, payload: v.payload || payloadText }, title, caption: `${name} · ${lapS.toFixed(3)}`, config,
    venueId: (g.gen && g.gen.venueId) || v.track.venue, link: v,
    cars: [carEntry({ id: PLAYER_ID, carId, name: save.profile.name, carName: def ? def.name : '', look, isPlayer: true })],
    // R2-APP-05: no `pb`: the HUD's BEST is the player's own lap (--.-- until one is set); the friend's is the Beat chip
    traffic: null, hud: { ghostLabel: name, chip: { label: 'Beat', value: lapS.toFixed(3), tone: '' } }, event: null,
    ghosts: [{ slot: 'a', kind: 'fixed', carId, label: name, color: '#FF3DAE', player: createPlayer(g, v.track, { walk: v.walk, stats: ghostStats }) }],
    opts: { restart: true, record: true, coach: false, tips: false },
    finish(run) {
      const base = run.race.result(PLAYER_ID);
      const outcome = ghostOutcome(v, base.bestLap);
      const result = { ...base, context: outcome.context, ghostBeaten: outcome.ghostBeaten, ghostMargin: outcome.ghostMargin, verified: outcome.verified, own: outcome.own };
      const commit = commitThrough(env, result);
      const ghost = { id: v.id, payload: this.spec.payload };
      const best = run.recorder ? run.recorder.best : null;
      if (best && best.ok) {
        const mine = { seed: env.persist.save.seed, name: env.persist.save.profile.name, tune, dayKey: env.today() };
        try {
          if (outcome.ghostBeaten) {
            const reply = lapPayload(best, { ...replyInfo(v), ...mine });
            if (reply.ok) ghost.replyPayload = reply.payload;
          }
          const info = replyInfo(v);
          const fresh = lapPayload(best, { track: v.track, carId, levels: info.levels, daily: info.daily, dayKey: info.daily ? info.dayKey : mine.dayKey, gen: info.gen, seed: mine.seed, name: mine.name, tune, round: 0 });
          if (fresh.ok) ghost.lapPayload = fresh.payload;
        } catch (e) { /* a lap that will not encode is simply not offered for sharing */ }
      }
      return { kind: 'ghost', result, commit, field: [], title: 'Ghost challenge', caption: this.caption, spec: this.spec, ghost };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Versus

const VERSUS_COLORS = ['#D9FF3A', '#FF3DAE'];
const VERSUS_PAINTS = ['paint.volt_yellow', '#FF3DAE'];

/**
 * One race of a versus series (03 §7): two humans, split screen, 0–4 AI fillers.
 * @param {object} env
 * @param {object} series series state from meta.versusSeriesStart / versusSeries
 * @param {object} spec the start spec ({ kind: 'versus', setup })
 * @returns {object} plan (its `finish` returns the race summary for `ui.modes.versusResult`, not a results payload)
 */
export function versusPlan(env, series, spec) {
  const M = env.meta;
  const resultId = newResultId();
  const config = M.versusNext(series, { resultId });
  if (!config) throw new Error('The series is over');
  const vs = config.meta.versus;
  const entries = [];
  config.cars.forEach((c, i) => {
    const def = M.carDef(c.carId);
    if (i < 2) {
      const look = { ...defaultLookOf(M, c.carId), paint: VERSUS_PAINTS[i], glow: VERSUS_COLORS[i], color: VERSUS_COLORS[i] };
      entries.push(carEntry({ id: c.id, carId: c.carId, name: `P${i + 1}`, carName: def ? def.name : '', look, isPlayer: true }));
    } else {
      const f = vs.fillers.find((x) => x.id === c.id) || { id: c.id };
      entries.push(carEntry({ id: c.id, carId: c.carId, name: f.name || c.id, carName: def ? def.name : '', look: aiLook({ id: c.id, hue: f.hue }), driverId: c.id, hue: f.hue }));
    }
  });
  return {
    kind: 'versus', spec, title: 'Versus', caption: null, config, venueId: config.meta.venue, cars: entries, traffic: null, event: null,
    ghosts: [], series, hud: { series: series.score.slice() },
    opts: { restart: true, record: false, coach: false, tips: false, startDelay: vs.startDelay || [0, 0] },
    finish(run) {
      const results = run.race.results();
      const p = M.VERSUS_HUMANS.map((id) => results.find((r) => r.id === id));
      const positions = [p[0] ? p[0].position : 1, p[1] ? p[1].position : 2];
      const winner = positions[0] < positions[1] ? 0 : 1;
      const t0 = p[0] ? p[0].totalTime : 0;
      const t1 = p[1] ? p[1].totalTime : 0;
      const gap = Number.isFinite(t0) && Number.isFinite(t1) ? Math.abs(t0 - t1) : 0;
      return { winner, positions, fieldSize: config.cars.length, gap, photo: gap > 0 && gap < 0.15, results };
    },
  };
}
