// Voltline meta — Daily Challenge extras (03-competitive.md §6): the day's conditions (venue, grip), the day's
// track, a comparable score, the honest first-try record and the share text. No DOM.
//
// 02's `dailySpec(dayKey)` (daily.js) draws track seed, class and car; the conditions here come from a second,
// independent stream so that neither document's draws can shift the other's. Loading this module registers the
// conditions with daily.js (`dailySpec(day).conditions`) and adds one 'commit:rewards' hook (`dailyx.points`,
// order 45, after `daily.tier`) that keeps `points`, `first` and `conditions` on `daily.records[day]`.
//
// For the mode controller:
//   dailyTrackInfo(dayKey)            the day's compiled track (generated, with venue and grip applied)
//   dailyRaceRules(dayKey)            `rules` additions for the RaceConfig (only with twists enabled: none in v1)
//   validate(link, { dailyTrack })    ghost links with the `daily` flag resolve their track through `dailyTrack`
//   after a TA-day commit with `breakdown.daily.newBestLap`, store the lap's payload at `voltline.ghost.daily`

import { registerHook } from './commit.js';
import { registerRepair, fnv1a, isDayKey } from './save.js';
import { registerDailyConditions, dailySpec, dailyWeekday } from './daily.js';
import { DAILY_MEDAL_NAMES, DAILY_MODE_BY_WEEKDAY } from './data/missions.js';
import { mulberry32 } from '../core/prng.js';
import { generateTrackDef, compileTrack, compileSlot, statsFromEffective } from '../core/index.js';
import { toBase64Url, fromBase64Url, utf8Encode, utf8Decode, safeName } from '../core/ghost/index.js';

/** Seed prefix of the conditions stream (6.1). */
export const DAILY_COND_SEED_PREFIX = 'voltline-daily-cond-';
/** Venues a Daily can use, in draw order. */
export const DAILY_VENUES = Object.freeze(['workshop', 'arcade', 'rooftop', 'canyon', 'icecave']);
/** Grip conditions: `trackGrip` and its name. */
export const DAILY_GRIPS = Object.freeze({
  clean: Object.freeze({ id: 'clean', name: 'Clean', grip: 1.0 }),
  dusty: Object.freeze({ id: 'dusty', name: 'Dusty', grip: 0.93 }),
  cold: Object.freeze({ id: 'cold', name: 'Cold', grip: 0.93 }),
  frost: Object.freeze({ id: 'frost', name: 'Frost', grip: 0.86 }),
});
/** Twists (6.1 draw 3) are a stretch item and cut (SPEC §2): the draw is consumed, the twist is always "none". */
export const DAILY_TWISTS_ENABLED = false;
export const DAILY_TWISTS = Object.freeze({
  none: Object.freeze({ id: 'none', name: null, rules: Object.freeze({}) }),
  full_cells: Object.freeze({ id: 'full_cells', name: 'Full cells', rules: Object.freeze({ startCu: 75 }) }),
  long_tow: Object.freeze({ id: 'long_tow', name: 'Long tow', rules: Object.freeze({ draftLen: 1.5 }) }),
});
/** Points: 1000 = REF level, clamped to 0..1100, −50 per place in a race, 300 + 60 per lap survived (6.2). */
export const DAILY_POINTS_REF = 1000;
export const DAILY_POINTS_MAX = 1100;
export const DAILY_POINTS_PER_PLACE = 50;
export const DAILY_ELIM_BASE = 300;
export const DAILY_ELIM_PER_LAP = 60;

const TOW_MODES = ['RACE', 'ELIM', 'RUSH'];

// ---------------------------------------------------------------------------------------------------------------
// Conditions and the day's track (6.1)

/**
 * Venue and grip of a date's Daily Challenge: `mulberry32(fnv32("voltline-daily-cond-" + dayKey))`, draws in the
 * fixed order venue, grip, twist. Identical on every device.
 * @param {string} dayKey YYYY-MM-DD
 * @returns {{venue:string, venueIndex:number, grip:number, gripId:string, gripName:string, twist:string,
 *   twistName:(string|null), rules:Object}|null} null for something that is not a day key. `grip` is the
 *   track's `trackGrip`; `rules` are RaceConfig rule overrides of the twist (empty in v1)
 */
export function dailyConditions(dayKey) {
  if (!isDayKey(dayKey)) return null;
  const rng = mulberry32(fnv1a(DAILY_COND_SEED_PREFIX + dayKey));
  const venueIndex = rng.int(DAILY_VENUES.length);                 // draw 1
  const venue = DAILY_VENUES[venueIndex];
  const u = rng.next();                                            // draw 2
  const g = venue === 'icecave' ? (u < 0.6 ? DAILY_GRIPS.frost : DAILY_GRIPS.cold) : (u < 0.7 ? DAILY_GRIPS.clean : DAILY_GRIPS.dusty);
  const t = rng.next();                                            // draw 3: always consumed
  let twist = DAILY_TWISTS.none;
  if (DAILY_TWISTS_ENABLED) {
    if (t >= 0.75) {
      const mode = DAILY_MODE_BY_WEEKDAY[dailyWeekday(dayKey)];
      twist = TOW_MODES.includes(mode) ? DAILY_TWISTS.long_tow : DAILY_TWISTS.none;
    } else if (t >= 0.5) twist = DAILY_TWISTS.full_cells;
  }
  return {
    venue, venueIndex, grip: g.grip, gripId: g.id, gripName: g.name, twist: twist.id, twistName: twist.name,
    rules: { ...twist.rules },
  };
}

registerDailyConditions(dailyConditions);

const trackCache = new Map();
const TRACK_CACHE_MAX = 4;

/**
 * The compiled track of a date's Daily Challenge (6.1): `generateTrackDef({ seed: trackSeed, tier, vTopRef: the
 * loaner's top speed })`, then the day's venue and grip, then compile. If the generator cannot produce the track,
 * 02's fallback layout is used and the conditions are ignored (the layout keeps its own venue and grip).
 * Cached (the last 4 dates).
 * @param {string} dayKey
 * @returns {{ok:true, dayKey:string, kind:'generated'|'layout', track:Object, key:string, venue:string,
 *   trackGrip:number, lanes:number, conditions:(Object|null),
 *   gen:({seed:number, tier:number, vTopRef:number, venue:string, trackGrip:number}|null),
 *   slotKey:(string|null), spec:Object}|{ok:false, reason:'invalid'}} `track` is a compiled Track (give it to
 *   `RaceConfig.track`); `spec` is what `RaceConfig.track` also accepts as plain data
 */
export function dailyTrackInfo(dayKey) {
  if (trackCache.has(dayKey)) return trackCache.get(dayKey);
  const spec = dailySpec(dayKey);
  if (!spec) return { ok: false, reason: 'invalid' };
  const cond = dailyConditions(dayKey);
  let out = null;
  try {
    const vTopRef = Math.round(statsFromEffective(spec.loaner.stats).vTop * 100) / 100;
    const def = generateTrackDef({ seed: spec.trackSeed, tier: spec.track.tier, vTopRef });
    def.venue = cond.venue;
    def.trackGrip = cond.grip;
    const track = compileTrack(def);
    out = {
      ok: true, dayKey, kind: 'generated', track, key: `daily:${dayKey}`, venue: cond.venue, trackGrip: cond.grip,
      lanes: track.lanes, conditions: cond,
      gen: { seed: spec.trackSeed, tier: spec.track.tier, vTopRef, venue: cond.venue, trackGrip: cond.grip },
      slotKey: null, spec: { def },
    };
  } catch (e) {
    const track = compileSlot(spec.track.fallbackSlotKey);
    out = {
      ok: true, dayKey, kind: 'layout', track, key: spec.track.fallbackSlotKey, venue: track.venue,
      trackGrip: track.trackGrip, lanes: track.lanes, conditions: null, gen: null, slotKey: spec.track.fallbackSlotKey,
      spec: { slot: spec.track.fallbackSlotKey },
    };
  }
  if (trackCache.size >= TRACK_CACHE_MAX) trackCache.delete(trackCache.keys().next().value);
  trackCache.set(dayKey, out);
  return out;
}

/**
 * The compiled track of a date's Daily, or null: the `dailyTrack` resolver `ghost.validate` asks for when a link
 * carries the `daily` flag.
 * @param {string} dayKey
 * @returns {Object|null} compiled Track
 */
export function dailyTrack(dayKey) {
  const info = dailyTrackInfo(dayKey);
  return info.ok ? info.track : null;
}

/**
 * Rule overrides the day's conditions add to the RaceConfig (`rules.startCu`, `rules.draftLen`). Empty in v1.
 * @param {string} dayKey
 * @returns {Object}
 */
export function dailyRaceRules(dayKey) {
  const c = dailyConditions(dayKey);
  return c ? { ...c.rules } : {};
}

// ---------------------------------------------------------------------------------------------------------------
// Points (6.2)

function clampPoints(x) {
  if (!Number.isFinite(x)) return 0;
  return Math.min(DAILY_POINTS_MAX, Math.max(0, Math.round(x)));
}

/**
 * Points of a Daily result: one scale for every mode and day, 1000 = REF level, clamped to 0..1100.
 *   TA    round(1000 × PL / bestLap)
 *   RACE  round(1000 × P / totalTime) − 50 × (position − 1)
 *   ELIM  the winner as RACE; a car eliminated at the end of lap e: 300 + 60 × (e − 1)
 *   EDGE  round(1000 × score / ref.edgeScore)        RUSH  round(1000 × passes / ref.rushCount)
 * Tiers and coins never depend on points.
 * @param {string} mode TA | RACE | ELIM | EDGE | RUSH
 * @param {Object} result RaceResult (bestLap, totalTime, position, fieldSize, edgeScore, overtakes, eliminated)
 * @param {{parLap?:number, parTime?:number, edgeScore?:number, rushCount?:number}|null} ref REF block of the
 *   loaner on the day's track with the day's conditions
 * @returns {number} integer 0..1100 (0 when the result is unfinished or the ref value is missing)
 */
export function dailyPoints(mode, result, ref) {
  if (!result || result.finished === false) return 0;
  const r = ref || {};
  const pos = Math.max(1, Math.floor(Number(result.position) || 1));
  if (mode === 'TA') {
    const lap = Number(result.bestLap);
    return lap > 0 && r.parLap > 0 ? clampPoints((DAILY_POINTS_REF * r.parLap) / lap) : 0;
  }
  if (mode === 'RACE' || mode === 'ELIM') {
    const field = Math.max(pos, Math.floor(Number(result.fieldSize) || pos));
    const out = mode === 'ELIM' && (result.eliminated === true || (result.eliminated === undefined && pos > 1));
    if (out) return clampPoints(DAILY_ELIM_BASE + DAILY_ELIM_PER_LAP * (Math.max(1, field - pos + 1) - 1));
    const total = Number(result.totalTime);
    if (!(total > 0) || !(r.parTime > 0)) return 0;
    return clampPoints(Math.round((DAILY_POINTS_REF * r.parTime) / total) - DAILY_POINTS_PER_PLACE * (pos - 1));
  }
  if (mode === 'EDGE') {
    const score = Number(result.edgeScore);
    return score > 0 && r.edgeScore > 0 ? clampPoints((DAILY_POINTS_REF * score) / r.edgeScore) : 0;
  }
  if (mode === 'RUSH') {
    const passes = Number(result.overtakes);
    return passes > 0 && r.rushCount > 0 ? clampPoints((DAILY_POINTS_REF * passes) / r.rushCount) : 0;
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Record keys: points, first try, conditions (6.3)

registerHook('commit:rewards', (ctx) => {
  if (ctx.kind !== 'daily') return;
  const sum = ctx.breakdown.daily;
  if (!sum || sum.skipped) return;
  const rec = ctx.save.daily.records[sum.day];
  if (!rec) return;
  const ref = (ctx.extra && ctx.extra.dailyRef) || ctx.result.dailyRef || null;
  const points = dailyPoints(sum.mode, ctx.result, ref);
  // `points` belongs to the stored best result (higher tier first, then the metric: daily.js decides `improved`).
  if (sum.improved || !Number.isFinite(rec.points)) rec.points = points;
  // The first-try result is attempt 1 if it was finished, else "none". Stored once, never changed.
  if (sum.firstFinish && (rec.first === undefined || rec.first === null)) {
    rec.first = sum.attempt === 1 ? { finished: true, tier: sum.tier, points } : { finished: false, tier: 0, points: 0 };
  }
  if (!rec.conditions) {
    const c = dailyConditions(sum.day);
    rec.conditions = c ? { venue: c.venue, grip: c.gripId, twist: c.twist } : null;
  }
  sum.points = points;
  sum.bestPoints = rec.points;
  sum.first = rec.first ? { ...rec.first } : null;
  sum.newBestLap = sum.mode === 'TA' && sum.improved === true && Number(ctx.result.bestLap) > 0;
}, { id: 'dailyx.points', order: 45 });

registerRepair((save, fixes) => {
  const records = save.daily && save.daily.records;
  if (!records || typeof records !== 'object') return;
  for (const key of Object.keys(records)) {
    const rec = records[key];
    if (!rec || typeof rec !== 'object') continue;
    const before = JSON.stringify(rec);
    if (rec.points !== undefined) rec.points = clampPoints(Number(rec.points));
    if (rec.first !== undefined && rec.first !== null) {
      const f = rec.first;
      if (typeof f !== 'object' || Array.isArray(f)) delete rec.first;
      else {
        rec.first = {
          finished: f.finished === true, tier: Math.min(3, Math.max(0, Math.floor(Number(f.tier) || 0))),
          points: clampPoints(Number(f.points)),
        };
      }
    }
    if (rec.conditions !== undefined && rec.conditions !== null && (typeof rec.conditions !== 'object' || Array.isArray(rec.conditions))) {
      delete rec.conditions;
    }
    if (JSON.stringify(rec) !== before) fixes.push(`daily.records.${key} extras repaired`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Share text (6.4)

function pad(n, width) {
  let s = String(n);
  while (s.length < width) s = `0${s}`;
  return s;
}

/**
 * A lap time: `ss.mmm`, or `m:ss.mmm` from 60 s.
 * @param {number} seconds
 * @returns {string}
 */
export function formatLapTime(seconds) {
  const ms = Math.max(0, Math.round(Number(seconds) * 1000));
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms - m * 60000) / 1000);
  const rest = ms - m * 60000 - s * 1000;
  return m > 0 ? `${m}:${pad(s, 2)}.${pad(rest, 3)}` : `${s}.${pad(rest, 3)}`;
}

/**
 * A race time to a tenth: `m:ss.d`.
 * @param {number} seconds
 * @returns {string}
 */
export function formatRaceTime(seconds) {
  const tenths = Math.max(0, Math.round(Number(seconds) * 10));
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths - m * 600) / 10);
  return `${m}:${pad(s, 2)}.${tenths % 10}`;
}

function thousands(n) {
  const s = String(Math.max(0, Math.round(Number(n) || 0)));
  let out = '';
  for (let i = 0; i < s.length; i++) out += (i > 0 && (s.length - i) % 3 === 0 ? ',' : '') + s[i];
  return out;
}

/**
 * The metric part of line 1: TA `27.412`, RACE and ELIM `P1 1:43.2`, EDGE `12,340`, RUSH `31 passes`.
 * @param {string} mode
 * @param {{best:number, bestTime?:number}} record
 * @returns {string}
 */
export function dailyMetricText(mode, record) {
  const best = Number(record.best) || 0;
  if (mode === 'TA') return formatLapTime(best);
  if (mode === 'RACE' || mode === 'ELIM') return `P${Math.max(1, Math.round(best))} ${formatRaceTime(record.bestTime)}`;
  if (mode === 'EDGE') return thousands(best);
  return `${Math.round(best)} passes`;
}

/**
 * The `#d=` link of a non-TA day: `<site>#d=<dayKey>.<points>.<base64url(name)>`.
 * @param {string} siteUrl
 * @param {string} dayKey
 * @param {number} points
 * @param {string} name
 * @returns {string}
 */
export function dailyLink(siteUrl, dayKey, points, name) {
  const base = String(siteUrl || '');
  const at = base.indexOf('#');
  const text = String(name === undefined || name === null ? '' : name).slice(0, 24);
  return `${at >= 0 ? base.slice(0, at) : base}#d=${dayKey}.${clampPoints(Number(points))}.${toBase64Url(utf8Encode(text))}`;
}

/**
 * Read a `#d=` link (or its bare `<dayKey>.<points>.<name>` part).
 * @param {string} text
 * @returns {{dayKey:string, points:number, name:string}|null}
 */
export function parseDailyLink(text) {
  const s = String(text === undefined || text === null ? '' : text).trim();
  const m = /(?:[#?&]d=|^)(\d{4}-\d{2}-\d{2})\.(\d{1,4})\.([A-Za-z0-9_-]{0,64})(?:$|[&#\s])/.exec(s);
  if (!m || !isDayKey(m[1]) || !dailySpec(m[1])) return null;
  const bytes = fromBase64Url(m[3]);
  const name = bytes ? utf8Decode(bytes) : null;
  if (name === null) return null;
  // FIX(review-core) R1-CORE-05: the one sanitiser of src/core/ghost/codec.js (C0/C1, zero-width and bidi controls).
  return { dayKey: m[1], points: clampPoints(Number(m[2])), name: safeName(name).slice(0, 24) };
}

/**
 * What the Daily card says when a `#d=` link was opened (6.4).
 * @param {{dayKey:string, points:number, name:string}} link from `parseDailyLink`
 * @param {string} today device day key
 * @returns {{sameDay:boolean, text:string}} same day: a banner to beat; another day: the challenge was for that
 *   day (offer today's Daily)
 */
export function dailyLinkBanner(link, today) {
  const who = link.name || 'A friend';
  if (link.dayKey === today) return { sameDay: true, text: `Beat ${who}: ${link.points} pts` };
  return { sameDay: false, text: `${who}'s challenge was for ${link.dayKey}. Try today's Daily instead.` };
}

/**
 * The three-line share text of a Daily (6.4). Line 1 is 02's format.
 *     Voltline Daily 2026-12-09 | TA | Cathode | 27.412 | Gold
 *     Try 4 | 1012 pts | first try: Silver
 *     https://<site>/#g=AQIB…            (TA days: the ghost link of the best lap; other modes: the #d= link)
 * @param {Object} record `save.daily.records[dayKey]` (mode, best, bestTime, tier, attempts, points, first)
 * @param {Object} spec `dailySpec(dayKey)`
 * @param {{siteUrl?:string, payload?:string, name?:string}} [opts] siteUrl: the game's URL; payload: the ghost
 *   payload of the best lap on a TA day (`voltline.ghost.daily`); name: `profile.name` for the `#d=` link
 * @returns {string} three lines separated by "\n" (two if no site URL is given)
 */
export function dailyShareText(record, spec, opts = {}) {
  const mode = spec.mode;
  const tier = Math.min(3, Math.max(0, Math.floor(Number(record.tier) || 0)));
  const points = clampPoints(Number(record.points));
  const attempts = Math.max(1, Math.floor(Number(record.attempts) || 1));
  const line1 = `Voltline Daily ${spec.dayKey} | ${mode} | ${spec.carName} | ${dailyMetricText(mode, record)} | ${DAILY_MEDAL_NAMES[tier]}`;
  let first = 'first try';
  if (attempts > 1) {
    const f = record.first;
    const firstTier = Math.min(3, Math.max(0, Math.floor(Number(f && f.tier) || 0)));
    first = f && f.finished ? `first try: ${DAILY_MEDAL_NAMES[firstTier]}` : 'first try: none';
  }
  const line2 = `Try ${attempts} | ${points} pts | ${first}`;
  const site = opts.siteUrl ? String(opts.siteUrl) : '';
  if (!site) return `${line1}\n${line2}`;
  const at = site.indexOf('#');
  const base = at >= 0 ? site.slice(0, at) : site;
  const line3 = mode === 'TA' && opts.payload ? `${base}#g=${opts.payload}` : dailyLink(base, spec.dayKey, points, opts.name || '');
  return `${line1}\n${line2}\n${line3}`;
}
