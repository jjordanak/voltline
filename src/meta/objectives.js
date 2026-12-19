// Voltline meta — star objective grammar (02 §2.3): parse the table notation, evaluate against a RaceResult,
// describe for the UI. A star is the logical AND of 1..3 clauses.
//
// Machine form of one clause: { k, op, v, unit?, lane?, at? }
//   k     one of CLAUSE_KINDS
//   op    '<=' | '>=' | '=='
//   v     number, or a tier name ('bronze' | 'silver' | 'gold' | 'volt') when unit === 'tier'
//   unit  'P' (x ref.parTime) | 'PL' (x ref.parLap) | 'RE' (x ref.edgeTime) | 's' (seconds) | 'tier'
//   lane  1-based lane number as shown to players (avoidLane, laneShare); code lane index = lane - 1
//   at    tier name for lapsUnder ("at or under medal X's time")

/** The 18 clause kinds of 02 §2.3. */
export const CLAUSE_KINDS = [
  'pos', 'win', 'time', 'bestLap', 'medal', 'lapsUnder', 'score', 'passes', 'deslots', 'edge', 'boosts', 'draft',
  'laneChanges', 'avoidLane', 'laneShare', 'hitsGiven', 'ledLaps', 'margin',
];

/** Medal / tier names by index (0 none .. 4 volt). */
export const TIER_NAMES = ['none', 'bronze', 'silver', 'gold', 'volt'];

/**
 * Tier index of a tier name.
 * @param {string} name
 * @returns {number} 1..4, or 0 if unknown
 */
export function tierIndex(name) {
  const i = TIER_NAMES.indexOf(name);
  return i > 0 ? i : 0;
}

const OPS = { '<=': '<=', '>=': '>=', '=': '==', '==': '==' };
// Which operators each kind accepts and which value form it takes.
const SPEC = {
  pos: { ops: ['<=', '=='], form: 'int' },
  win: { ops: [], form: 'none' },
  time: { ops: ['<='], form: 'unit', unit: 'P' },
  bestLap: { ops: ['<='], form: 'unit', unit: 'PL' },
  medal: { ops: ['>='], form: 'tier' },
  lapsUnder: { ops: ['>='], form: 'at' },
  score: { ops: ['>='], form: 'tier' },
  passes: { ops: ['>='], form: 'tierOrInt' },
  deslots: { ops: ['<=', '=='], form: 'int' },
  edge: { ops: ['>='], form: 'unit', unit: 'RE' },
  boosts: { ops: ['<=', '>=', '=='], form: 'int' },
  draft: { ops: ['>='], form: 'unit', unit: 's' },
  laneChanges: { ops: ['<='], form: 'int' },
  avoidLane: { ops: [], form: 'lane' },
  laneShare: { ops: ['>='], form: 'laneNum' },
  hitsGiven: { ops: ['=='], form: 'int' },
  ledLaps: { ops: ['>=', '=='], form: 'int' },
  margin: { ops: ['>='], form: 'unit', unit: 's' },
};

function fail(text, why) {
  throw new Error(`objective "${text}": ${why}`);
}

/**
 * Parse one clause in table notation, e.g. `pos<=3`, `time<=1.06P`, `lapsUnder>=2@silver`, `laneShare(3)>=0.60`.
 * The printed forms `≤` and `≥` are accepted.
 * @param {string} text
 * @returns {{k:string, op?:string, v?:number|string, unit?:string, lane?:number, at?:string}}
 */
export function parseClause(text) {
  const src = String(text).replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/\s+/g, '');
  const m = /^([A-Za-z]+)(?:\((\d+)\))?(?:(<=|>=|==|=)(.+))?$/.exec(src);
  if (!m) fail(text, 'cannot be parsed');
  const k = m[1];
  const spec = SPEC[k];
  if (!spec) fail(text, `unknown clause "${k}"`);
  const lane = m[2] === undefined ? null : Number(m[2]);
  const op = m[3] === undefined ? null : OPS[m[3]];
  const raw = m[4] === undefined ? null : m[4];

  if (spec.form === 'none') {
    if (lane !== null || op !== null) fail(text, 'takes no argument');
    return { k };
  }
  if (spec.form === 'lane') {
    if (lane === null || lane < 1 || op !== null) fail(text, 'needs a lane number in brackets and nothing else');
    return { k, lane };
  }
  if (op === null || raw === null) fail(text, 'needs an operator and a value');
  if (!spec.ops.includes(op)) fail(text, `operator ${op} is not allowed`);
  if (spec.form === 'laneNum') {
    if (lane === null || lane < 1) fail(text, 'needs a lane number in brackets');
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0 || v > 1) fail(text, 'share must be 0..1');
    return { k, lane, op, v };
  }
  if (lane !== null) fail(text, 'takes no lane');
  if (spec.form === 'int') {
    if (!/^\d+$/.test(raw)) fail(text, 'needs a whole number');
    return { k, op, v: Number(raw) };
  }
  if (spec.form === 'tier' || (spec.form === 'tierOrInt' && !/^\d+$/.test(raw))) {
    if (!tierIndex(raw)) fail(text, `unknown tier "${raw}"`);
    return { k, op, v: raw, unit: 'tier' };
  }
  if (spec.form === 'tierOrInt') return { k, op, v: Number(raw) };
  if (spec.form === 'at') {
    const mm = /^(\d+)@([a-z]+)$/.exec(raw);
    if (!mm || !tierIndex(mm[2])) fail(text, 'needs N@tier');
    return { k, op, v: Number(mm[1]), at: mm[2] };
  }
  // unit form: a number followed by the unit
  const unit = spec.unit;
  if (!raw.endsWith(unit)) fail(text, `value must end in ${unit}`);
  const v = Number(raw.slice(0, raw.length - unit.length));
  if (!Number.isFinite(v) || v < 0) fail(text, 'needs a number');
  return { k, op, v, unit };
}

/**
 * Parse one star: clauses joined with `+`.
 * @param {string} text e.g. `pos<=3 + boosts>=3`
 * @returns {{all: Array<Object>}}
 */
export function parseStar(text) {
  const parts = String(text).split('+').map((s) => s.trim()).filter((s) => s.length > 0);
  if (parts.length < 1 || parts.length > 3) fail(text, 'a star has 1 to 3 clauses');
  return { all: parts.map(parseClause) };
}

function cmp(a, op, b) {
  if (op === '<=') return a <= b;
  if (op === '>=') return a >= b;
  return a === b;
}

function num(x) {
  return typeof x === 'number' && Number.isFinite(x) ? x : 0;
}

function laneSum(r) {
  if (!Array.isArray(r.laneTime)) return 0;
  let s = 0;
  for (const t of r.laneTime) s += num(t);
  return s;
}

/**
 * Whether a clause can be judged with the data at hand. A clause that depends on a missing `ref` value,
 * threshold or medal time is "pending": it cannot be earned and the UI shows "target pending" (02 §6.5).
 * @param {Object} clause
 * @param {{ref?:Object|null, thresholds?:Object|null, medals?:Object|null}} ctx
 * @returns {boolean}
 */
export function clausePending(clause, ctx = {}) {
  const ref = ctx.ref || null;
  switch (clause.k) {
    case 'time': return !(ref && ref.parTime > 0);
    case 'bestLap': return !(ref && ref.parLap > 0);
    case 'edge': return !(ref && ref.edgeTime > 0);
    case 'medal': return !(ctx.medals && ctx.medals[clause.v] > 0);
    case 'lapsUnder': return !(ctx.medals && ctx.medals[clause.at] > 0);
    case 'score': return !(ctx.thresholds && ctx.thresholds[clause.v] > 0);
    case 'passes': return clause.unit === 'tier' && !(ctx.thresholds && ctx.thresholds[clause.v] > 0);
    default: return false;
  }
}

/**
 * Evaluate one clause against a (sanitised) RaceResult.
 * @param {Object} clause machine form
 * @param {Object} r RaceResult (02 §1.5); `medal` and `lapsUnder` must already be meta's own values
 * @param {{ref?:Object|null, thresholds?:Object|null, medals?:Object|null}} [ctx] event data the clause may need
 * @returns {boolean}
 */
export function evalClause(clause, r, ctx = {}) {
  if (clausePending(clause, ctx)) return false;
  const c = clause;
  switch (c.k) {
    case 'pos': return r.position >= 1 && cmp(r.position, c.op, c.v);
    case 'win': return r.position === 1;
    case 'time': return num(r.totalTime) > 0 && r.totalTime <= c.v * ctx.ref.parTime;
    case 'bestLap': return num(r.bestLap) > 0 && r.bestLap <= c.v * ctx.ref.parLap;
    case 'medal': return num(r.medal) >= tierIndex(c.v);
    case 'lapsUnder': return num(r.lapsUnder && r.lapsUnder[c.at]) >= c.v;
    case 'score': return num(r.edgeScore) >= ctx.thresholds[c.v];
    case 'passes':
      return c.unit === 'tier' ? num(r.overtakes) >= ctx.thresholds[c.v] : num(r.overtakes) >= c.v;
    case 'deslots': return cmp(num(r.deslots), c.op, c.v);
    case 'edge': return num(r.edgeTime) >= c.v * ctx.ref.edgeTime;
    case 'boosts': return cmp(num(r.boostsFired), c.op, c.v);
    case 'draft': return num(r.draftTime) >= c.v;
    case 'laneChanges': return cmp(num(r.laneChanges), c.op, c.v);
    case 'avoidLane': return laneSum(r) > 0 && num(r.laneTime[c.lane - 1]) === 0;
    case 'laneShare': {
      const sum = laneSum(r);
      return sum > 0 && num(r.laneTime[c.lane - 1]) / sum >= c.v;
    }
    case 'hitsGiven': return cmp(num(r.hitsGiven), c.op, c.v);
    case 'ledLaps': return cmp(num(r.ledLaps), c.op, c.v);
    case 'margin': return r.position === 1 && num(r.marginToNext) >= c.v;
    default: return false;
  }
}

/**
 * Evaluate one star (all clauses must hold).
 * @param {{all:Object[]}} star
 * @param {Object} r RaceResult
 * @param {Object} [ctx]
 * @returns {boolean}
 */
export function evalStar(star, r, ctx = {}) {
  if (!star || !Array.isArray(star.all) || star.all.length === 0) return false;
  for (const clause of star.all) if (!evalClause(clause, r, ctx)) return false;
  return true;
}

/**
 * Evaluate the three stars of an event independently (02 §2.2 rule 12).
 * @param {{stars:Object[], ref?:Object, thresholds?:Object, medals?:Object}} event event record
 * @param {Object} r RaceResult
 * @returns {boolean[]} one flag per star
 */
export function evalStars(event, r) {
  const ctx = { ref: event.ref, thresholds: event.thresholds, medals: event.medals };
  return event.stars.map((star) => evalStar(star, r, ctx));
}

/**
 * Whether any clause of a star is pending (missing ref / threshold / medal data).
 * @param {{all:Object[]}} star
 * @param {Object} [ctx]
 * @returns {boolean}
 */
export function starPending(star, ctx = {}) {
  return star.all.some((c) => clausePending(c, ctx));
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Format seconds as m:ss.cc (or s.cc under a minute).
 * @param {number} t seconds
 * @returns {string}
 */
export function formatTime(t) {
  const cs = Math.round(t * 100);
  const m = Math.floor(cs / 6000);
  const s = (cs - m * 6000) / 100;
  return m > 0 ? `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}` : s.toFixed(2);
}

/**
 * Short player-facing text for one clause. With `ctx` the reference multiples become real targets.
 * @param {Object} c clause
 * @param {{ref?:Object|null, thresholds?:Object|null, medals?:Object|null}} [ctx]
 * @returns {string}
 */
export function describeClause(c, ctx = {}) {
  const pending = clausePending(c, ctx);
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  switch (c.k) {
    case 'pos':
      if (c.v === 1) return 'Win';
      return c.op === '==' ? `Finish exactly ${ordinal(c.v)}` : `Finish ${ordinal(c.v)} or better`;
    case 'win': return 'Beat the rival';
    case 'time': return pending ? 'Total time: target pending' : `Total time ${formatTime(c.v * ctx.ref.parTime)} or less`;
    case 'bestLap': return pending ? 'Best lap: target pending' : `Best lap ${formatTime(c.v * ctx.ref.parLap)} or less`;
    case 'medal': return pending ? `${cap(c.v)} medal: target pending` : `${cap(c.v)} medal (${formatTime(ctx.medals[c.v])})`;
    case 'lapsUnder':
      return pending ? `${count(c.v, 'lap', 'laps')} at ${c.at} pace: target pending`
        : `${count(c.v, 'lap', 'laps')} of ${formatTime(ctx.medals[c.at])} or less`;
    case 'score': return pending ? `${cap(c.v)} score: target pending` : `Score ${ctx.thresholds[c.v].toLocaleString('en-US')}`;
    case 'passes':
      if (c.unit !== 'tier') return `${c.v} overtakes`;
      return pending ? `${cap(c.v)} passes: target pending` : `${ctx.thresholds[c.v]} passes`;
    case 'deslots': return c.v === 0 ? 'No deslots' : `At most ${count(c.v, 'deslot', 'deslots')}`;
    case 'edge':
      return pending ? 'Edge time: target pending' : `${Math.ceil(c.v * ctx.ref.edgeTime)} s on the edge`;
    case 'boosts':
      if (c.op === '>=') return `Fire boost ${count(c.v, 'time', 'times')}`;
      return c.v === 0 ? 'No boost' : `At most ${count(c.v, 'boost', 'boosts')}`;
    case 'draft': return `Draft for ${c.v} s`;
    case 'laneChanges': return `At most ${count(c.v, 'lane change', 'lane changes')}`;
    case 'avoidLane': return `Stay out of lane ${c.lane}`;
    case 'laneShare': return `${Math.round(c.v * 100)}% of the time in lane ${c.lane}`;
    case 'hitsGiven': return 'No rear-ending';
    case 'ledLaps': return c.op === '==' ? `Lead every lap (${c.v})` : `Lead ${count(c.v, 'lap', 'laps')}`;
    case 'margin': return `Win by ${c.v.toFixed(1)} s`;
    default: return '';
  }
}

/**
 * Player-facing text for a star: clause texts joined with ", ".
 * @param {{all:Object[]}} star
 * @param {Object} [ctx]
 * @returns {string}
 */
export function describeStar(star, ctx = {}) {
  const parts = star.all.map((c) => describeClause(c, ctx));
  // "Win" + other clauses reads better as "Win, no deslots".
  return parts.map((p, i) => (i === 0 ? p : p.charAt(0).toLowerCase() + p.slice(1))).join(', ');
}

/**
 * Table notation of a star (the inverse of parseStar), for tests and debugging.
 * @param {{all:Object[]}} star
 * @returns {string}
 */
export function starToText(star) {
  return star.all.map((c) => {
    const op = c.op === '==' ? '=' : c.op;
    switch (SPEC[c.k].form) {
      case 'none': return c.k;
      case 'lane': return `${c.k}(${c.lane})`;
      case 'laneNum': return `${c.k}(${c.lane})${op}${c.v.toFixed(2)}`;
      case 'at': return `${c.k}${op}${c.v}@${c.at}`;
      case 'unit': return `${c.k}${op}${c.unit === 's' ? c.v.toFixed(c.k === 'margin' ? 1 : 0) : c.v.toFixed(2)}${c.unit}`;
      default: return `${c.k}${op}${c.v}`;
    }
  }).join(' + ');
}
