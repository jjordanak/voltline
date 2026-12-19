// Voltline — ghost link codec (03-competitive.md §5.3–5.5): the version 1 byte format, the base64url payload,
// link ids and the checks that run before a link may be raced. Pure functions over bytes; obeys 01 §1.2.
//
// BYTES   HEADER(22) OPTIONAL NAME TRACE EVENTS CHECK(4), all integers little-endian, uvar = unsigned LEB128.
// PAYLOAD base64url of the bytes without padding (alphabet A–Z a–z 0–9 - _), at most 1,534 characters.
// LINK    <site>#g=<payload>; `extractPayload` also takes ?g=<payload> and a bare payload.
// ID      fnv32 of the whole byte string as 8 hex digits: the <hash> of the result context `ghost:<hash>`.
//
// Format promise for later versions: CHECK stays the last four bytes (fnv32 of everything before it, XOR
// 0x564C4731). That is how this version tells a damaged link ("corrupt") from an intact newer one
// ("newer_version"), so a single flipped bit anywhere is never reported as a newer version.
//
// SPEC §2 cuts the physical-plausibility pass (5.5 step 7): `validate` runs checks 1–6 and 8. `verified` is true
// when the link's simVer is this build's (03 §12: a lap from other physics is playable but unverified).

import { SIM_VERSION } from '../constants.js';
import { LAYOUT_LIST, VENUES, getTrack, compileTrack, generateTrackDef, GENERATOR_VERSION } from '../track/index.js';
import {
  GHOST_MIN_SAMPLES, GHOST_MAX_SAMPLES, GHOST_DT, GHOST_Q, GHOST_DT5, GHOST_Q5, EV_BOOST, EV_DESLOT, isLaneEvent,
  walkTrace, checkTrace,
} from './trace.js';

/** Format version written and read by this build. */
export const GHOST_VERSION = 1;
/** XOR mask of the checksum ("VLG1"). */
export const GHOST_MAGIC = 0x564c4731;
/** Hard caps of 5.4. */
export const GHOST_MAX_BYTES = 1150;
export const GHOST_MAX_CHARS = 1534;
export const GHOST_MIN_CHARS = 40;
/** Longest name in UTF-8 bytes. */
export const GHOST_NAME_MAX = 24;
/** Header size in bytes. */
export const GHOST_HEADER = 22;
/** Roster index → car id (5.3 `car`). */
export const GHOST_CARS = Object.freeze([
  'nib', 'thimble', 'ratchet', 'skitter', 'filament', 'anvil', 'glint', 'cathode', 'arclight', 'nullpoint',
]);
/** Day 0 of the `day` field. */
export const GHOST_EPOCH = '2026-01-01';

/** Player-facing text for every rejection (5.5). */
export const GHOST_MESSAGES = Object.freeze({
  bad_link: 'This link is not a Voltline challenge',
  newer_version: 'Update the game to open this challenge',
  corrupt: 'The link was cut off or changed',
  track_mismatch: 'This challenge is for a different version of the track',
});

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_VALUE = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64_VALUE[B64.charCodeAt(i)] = i;

// ---- hashes, text, base64url ---------------------------------------------------------------------------------------

/**
 * 32-bit FNV-1a of a byte range.
 * @param {Uint8Array|number[]} bytes
 * @param {number} [start]
 * @param {number} [end] exclusive
 * @returns {number} unsigned 32-bit
 */
export function fnv32Bytes(bytes, start = 0, end = bytes.length) {
  let h = 0x811c9dc5;
  for (let i = start; i < end; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * UTF-8 bytes of a string (lone surrogates become U+FFFD, as TextEncoder does).
 * @param {string} str
 * @returns {number[]}
 */
export function utf8Encode(str) {
  const out = [];
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      } else c = 0xfffd;
    } else if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/**
 * Strict UTF-8 decoding of a byte range.
 * @param {Uint8Array|number[]} bytes
 * @param {number} [start]
 * @param {number} [end] exclusive
 * @returns {string|null} null if the bytes are not well-formed UTF-8
 */
export function utf8Decode(bytes, start = 0, end = bytes.length) {
  let out = '';
  let i = start;
  while (i < end) {
    const b = bytes[i++];
    let c;
    let need;
    let min;
    if (b < 0x80) { c = b; need = 0; min = 0; }
    else if (b >= 0xc2 && b < 0xe0) { c = b & 31; need = 1; min = 0x80; }
    else if (b >= 0xe0 && b < 0xf0) { c = b & 15; need = 2; min = 0x800; }
    else if (b >= 0xf0 && b < 0xf5) { c = b & 7; need = 3; min = 0x10000; }
    else return null;
    if (i + need > end) return null;
    for (let k = 0; k < need; k++) {
      const x = bytes[i++];
      if ((x & 0xc0) !== 0x80) return null;
      c = (c << 6) | (x & 63);
    }
    if (c < min || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return null;
    if (c < 0x10000) out += String.fromCharCode(c);
    else out += String.fromCharCode(0xd800 + ((c - 0x10000) >> 10), 0xdc00 + ((c - 0x10000) & 0x3ff));
  }
  return out;
}

/**
 * 32-bit FNV-1a of the UTF-8 bytes of a string (the `fnv32` of 03 §0.4).
 * @param {string} str
 * @returns {number} unsigned 32-bit
 */
export function fnv32(str) {
  return fnv32Bytes(utf8Encode(str));
}

/**
 * Eight lower-case hex digits of an unsigned 32-bit number.
 * @param {number} n
 * @returns {string}
 */
export function hex8(n) {
  const s = (n >>> 0).toString(16);
  return '00000000'.slice(s.length) + s;
}

/**
 * base64url without padding.
 * @param {Uint8Array|number[]} bytes
 * @returns {string}
 */
export function toBase64Url(bytes) {
  let out = '';
  const n = bytes.length;
  let i = 0;
  for (; i + 2 < n; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63];
  }
  if (n - i === 1) {
    const v = bytes[i] << 16;
    out += B64[v >> 18] + B64[(v >> 12) & 63];
  } else if (n - i === 2) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63];
  }
  return out;
}

/**
 * Decode base64url without padding. Strict: any other character, an impossible length or unused bits that
 * are not zero give null, so two different strings never decode to the same bytes.
 * @param {string} str
 * @returns {Uint8Array|null}
 */
export function fromBase64Url(str) {
  const n = str.length;
  const rem = n & 3;
  if (rem === 1) return null;
  const out = new Uint8Array((n >> 2) * 3 + (rem === 0 ? 0 : rem - 1));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < n; i++) {
    const c = str.charCodeAt(i);
    const v = c < 128 ? B64_VALUE[c] : -1;
    if (v < 0) return null;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  if ((acc & ((1 << bits) - 1)) !== 0) return null;
  return out;
}

/**
 * Canonical JSON: object keys sorted, no whitespace, `undefined` members dropped (5.3 `canon`).
 * @param {*} value JSON data
 * @returns {string}
 */
export function canon(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) {
    let s = '[';
    for (let i = 0; i < value.length; i++) s += (i ? ',' : '') + canon(value[i]);
    return s + ']';
  }
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  let s = '{';
  for (let i = 0; i < keys.length; i++) s += (i ? ',' : '') + JSON.stringify(keys[i]) + ':' + canon(value[keys[i]]);
  return s + '}';
}

// ---- dates -----------------------------------------------------------------------------------------------------------

function daysFromCivil(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

const EPOCH_DAYS = daysFromCivil(2026, 1, 1);

/**
 * Days from 2026-01-01 to a local day key (the `day` field), clamped to 0 … 65535.
 * @param {string} dayKey YYYY-MM-DD
 * @returns {number} 0 for anything that is not a day key
 */
export function dayNumber(dayKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey));
  if (!m) return 0;
  const n = daysFromCivil(Number(m[1]), Number(m[2]), Number(m[3])) - EPOCH_DAYS;
  return n < 0 ? 0 : (n > 65535 ? 65535 : n);
}

/**
 * Day key of a `day` field.
 * @param {number} n days since 2026-01-01
 * @returns {string} YYYY-MM-DD
 */
export function dayKeyOfNumber(n) {
  const z = Math.floor(n) + EPOCH_DAYS + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  const p2 = (v) => (v < 10 ? '0' : '') + v;
  return `${y}-${p2(m)}-${p2(d)}`;
}

/**
 * The 16-bit sender tag of a save seed: the low 16 bits of fnv32("tag:" + seed).
 * @param {number|string} seed `save.seed`
 * @returns {number}
 */
export function senderTag(seed) {
  return fnv32(`tag:${seed}`) & 0xffff;
}

// ---- track identity --------------------------------------------------------------------------------------------------

const hashCache = new WeakMap();

/**
 * Whether a compiled track is one of the shipped layouts (otherwise it came from the generator).
 * @param {object} track compiled Track
 * @returns {boolean}
 */
export function isBuiltIn(track) {
  return Number.isInteger(track.layout) && track.layout >= 1;
}

/**
 * The signature string a track hash is taken from (5.3 `trackSig`).
 * @param {object} track compiled Track (`track.def` is the TrackDef it was compiled from)
 * @returns {string}
 */
export function trackSig(track) {
  const v = track.variant || {};
  if (isBuiltIn(track)) return `L${track.layout}${v.reverse ? 'r' : ''}${v.mirror ? 'm' : ''}:${canon(track.def)}`;
  return `G${GENERATOR_VERSION}:${canon(track.def)}`;
}

/**
 * `fnv32(trackSig)` of a compiled track, cached per track object.
 * @param {object} track compiled Track
 * @returns {number} unsigned 32-bit
 */
export function trackHash(track) {
  let h = hashCache.get(track);
  if (h === undefined) {
    h = fnv32(trackSig(track));
    hashCache.set(track, h);
  }
  return h;
}

/**
 * The `trackRef` byte of a compiled track: layout number with the reverse (bit 5) and mirror (bit 6) flags, or
 * the generator version for a generated track.
 * @param {object} track compiled Track
 * @returns {number}
 */
export function trackRefOf(track) {
  if (!isBuiltIn(track)) return GENERATOR_VERSION;
  const v = track.variant || {};
  return (track.layout & 31) | (v.reverse ? 32 : 0) | (v.mirror ? 64 : 0);
}

// ---- building and encoding ------------------------------------------------------------------------------------------

function levelsArray(levels) {
  const out = [0, 0, 0, 0, 0, 0];
  const keys = ['motor', 'tires', 'magnet', 'brakes', 'cap', 'chassis'];
  for (let i = 0; i < 6; i++) {
    let v = 0;
    if (Array.isArray(levels)) v = levels[i];
    else if (levels && typeof levels === 'object') v = levels[keys[i]];
    else v = levels;
    v = Math.round(Number(v) || 0);
    out[i] = v < 0 ? 0 : (v > 6 ? 6 : v);
  }
  return out;
}

// Not shown in a name from a link: C0 / C1 controls and DEL, U+200B–200F, U+202A–202E (U+202E reverses the card
// text), U+2066–2069, U+061C, U+2028–2029, U+FEFF.
function unsafeNameUnit(c) {
  return c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2066 && c <= 0x2069) || c === 0x061c || c === 0x2028 || c === 0x2029 || c === 0xfeff;
}

/**
 * A display-safe name (R1-CORE-05): drops control, zero-width and bidi characters and unpaired surrogates. `decode`
 * applies it after the byte checks (checksum and link id cover the bytes as sent, so old links still validate),
 * `buildGhost` / `encode` before writing, src/meta/dailyx.js `parseDailyLink` to the Daily name.
 * @param {*} name
 * @returns {string}
 */
export function safeName(name) {
  const s = String(name === undefined || name === null ? '' : name);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (d >= 0xdc00 && d <= 0xdfff) {
        out += s[i] + s[i + 1];
        i++;
      }
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    if (unsafeNameUnit(c)) continue;
    out += s[i];
  }
  return out;
}

function cutName(name) {
  const s = safeName(name);
  let bytes = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const pair = c >= 0xd800 && c <= 0xdbff && i + 1 < s.length;
    const ch = pair ? s.slice(i, i + 2) : s[i];
    if (pair) i++;
    const add = utf8Encode(ch);
    if (bytes.length + add.length > GHOST_NAME_MAX) break;
    bytes = bytes.concat(add);
  }
  return bytes;
}

/**
 * Assemble a ghost (the object `encode` takes) from a recorded lap and what the game knows about it.
 * @param {object} trace a lap from the recorder: { lapMs, hz5, dt, q, n, P, brake, events, startLane, lanes }
 * @param {object} info
 * @param {object} info.track compiled Track the lap was driven on
 * @param {string} info.carId roster id of the car
 * @param {number|number[]|object} [info.levels] the six upgrade levels (uniform number, array in the order
 *   motor, tires, magnet, brakes, cap, chassis, or an object keyed by track)
 * @param {{ gear?: number, magnet?: number }} [info.tune] tuning steps −4 … +4
 * @param {string} [info.dayKey] local date of the lap (a Daily link: the Daily's date)
 * @param {number|string} [info.seed] `save.seed`, for the sender tag (or pass `info.sender`)
 * @param {string} [info.name] `profile.name`
 * @param {number} [info.round] 0 for a fresh challenge
 * @param {string|null} [info.replyTo] id of the link this lap answers ("send it back")
 * @param {boolean} [info.daily] the lap was set in the Daily Challenge
 * @param {{ seed: number, tier: number, vTop: number, lanes?: number, venue?: string|number, grip?: number }} [info.gen]
 *   generator inputs of a generated track that is not the Daily's (default: read from `track.def`). `lanes` is
 *   the lane override given to the generator, 0 for none; `vTop` must be a multiple of 0.01 m/s
 * @param {number[]|null} [info.look] three hue bytes (stretch)
 * @param {number} [info.simVer] default this build's SIM_VERSION
 * @returns {object} ghost
 */
export function buildGhost(trace, info) {
  const track = info.track;
  const builtIn = isBuiltIn(track);
  const daily = !!info.daily;
  const generated = !builtIn;
  let gen = null;
  if (generated && !daily) {
    const g = info.gen || {};
    const dg = (track.def && track.def.gen) || {};
    const venue = g.venue !== undefined ? g.venue : (track.def ? track.def.venue : 0);
    const grip = g.grip !== undefined ? g.grip : (track.def && track.def.trackGrip !== undefined ? track.def.trackGrip : 1);
    const venueIndex = typeof venue === 'number' ? venue : Math.max(0, VENUES.indexOf(venue));
    gen = {
      seed: (g.seed !== undefined ? g.seed : dg.seed) >>> 0,
      tier: g.tier !== undefined ? g.tier : dg.tier,
      vTop: g.vTop !== undefined ? g.vTop : dg.vTopRef,
      lanes: g.lanes || 0,
      venue: venueIndex,
      venueId: VENUES[venueIndex],
      grip,
    };
  }
  const car = typeof info.car === 'number' ? info.car : GHOST_CARS.indexOf(info.carId);
  const v = track.variant || {};
  return {
    ver: GHOST_VERSION,
    flags: { hz5: !!trace.hz5, daily, reply: !!info.replyTo, generated, look: !!info.look },
    simVer: info.simVer === undefined ? SIM_VERSION : info.simVer,
    trackRef: trackRefOf(track),
    layout: builtIn ? track.layout : 0,
    reverse: builtIn && !!v.reverse,
    mirror: builtIn && !!v.mirror,
    trackHash: trackHash(track),
    car,
    carId: GHOST_CARS[car] || null,
    levels: levelsArray(info.levels),
    tune: { gear: Math.round(Number(info.tune && info.tune.gear) || 0), magnet: Math.round(Number(info.tune && info.tune.magnet) || 0) },
    lapMs: info.lapMs === undefined ? trace.lapMs : info.lapMs,
    day: info.day === undefined ? dayNumber(info.dayKey) : info.day,
    dayKey: info.day === undefined ? dayKeyOfNumber(dayNumber(info.dayKey)) : dayKeyOfNumber(info.day),
    sender: info.sender === undefined ? senderTag(info.seed === undefined ? 0 : info.seed) : info.sender & 0xffff,
    round: Math.min(255, Math.max(0, Math.round(Number(info.round) || 0))),
    startLane: trace.startLane,
    lanes: track.lanes,
    gen,
    replyTo: info.replyTo || null,
    look: info.look ? info.look.slice(0, 3) : null,
    name: utf8Decode(cutName(info.name)),
    hz5: !!trace.hz5,
    dt: trace.hz5 ? GHOST_DT5 : GHOST_DT,
    q: trace.hz5 ? GHOST_Q5 : GHOST_Q,
    n: trace.n,
    P: trace.P,
    brake: trace.brake,
    events: trace.events,
  };
}

function fail(reason, detail) {
  return { ok: false, reason, detail: detail || null, message: GHOST_MESSAGES[reason] || null };
}

function pushUvar(out, n) {
  let v = n >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
}

/**
 * Encode a ghost into the version 1 byte string and its payload (5.3).
 * @param {object} ghost from `buildGhost` (or a decoded ghost: decode(encode(x)) reproduces x)
 * @returns {{ ok: true, bytes: Uint8Array, payload: string, id: string, size: number, chars: number }
 *   | { ok: false, reason: 'invalid'|'too_long', detail: string }} `too_long`: over 1,150 bytes or 1,200
 *   samples (a lap of more than about 210 s cannot be shared)
 */
export function encode(ghost) {
  const g = ghost;
  const f = g.flags || {};
  const n = g.n;
  const P = g.P;
  const bad = (detail) => ({ ok: false, reason: 'invalid', detail });
  if (!P || !(n >= GHOST_MIN_SAMPLES) || P.length < n) return bad('trace has fewer than 3 samples');
  if (n > GHOST_MAX_SAMPLES) return { ok: false, reason: 'too_long', detail: `${n} samples` };
  const car = typeof g.car === 'number' ? g.car : GHOST_CARS.indexOf(g.carId);
  if (!(car >= 0 && car < GHOST_CARS.length)) return bad('unknown car');
  const levels = levelsArray(g.levels);
  const gear = Math.round(Number(g.tune && g.tune.gear) || 0) + 4;
  const magnet = Math.round(Number(g.tune && g.tune.magnet) || 0) + 4;
  if (gear < 0 || gear > 8 || magnet < 0 || magnet > 8) return bad('tuning out of range');
  const lapMs = Math.round(Number(g.lapMs));
  if (!(lapMs > 0 && lapMs < 0x1000000)) return bad('lap time out of range');
  const laneCount = g.lanes;
  if (!(laneCount >= 2 && laneCount <= 4) || !(g.startLane >= 0 && g.startLane < laneCount)) return bad('lanes out of range');
  const hz5 = !!(f.hz5 || g.hz5);
  const generated = !!f.generated;
  const daily = !!f.daily;
  const reply = !!f.reply;
  const look = !!f.look;
  const trackRef = g.trackRef & 0xff;
  if (!generated && !((trackRef & 31) >= 1 && (trackRef & 31) <= 16 && trackRef < 128)) return bad('bad layout number');
  if (generated && trackRef < 1) return bad('bad generator version');

  const out = [];
  out.push(GHOST_VERSION);
  out.push((hz5 ? 1 : 0) | (daily ? 2 : 0) | (reply ? 4 : 0) | (generated ? 8 : 0) | (look ? 16 : 0));
  out.push(g.simVer & 0xff);
  out.push(trackRef);
  const th = g.trackHash >>> 0;
  out.push(th & 0xff, (th >>> 8) & 0xff, (th >>> 16) & 0xff, th >>> 24);
  out.push(car);
  let lv = 0;
  for (let i = 0; i < 6; i++) lv |= levels[i] << (3 * i);
  out.push(lv & 0xff, (lv >> 8) & 0xff, (lv >> 16) & 0xff);
  out.push(gear | (magnet << 4));
  out.push(lapMs & 0xff, (lapMs >> 8) & 0xff, (lapMs >> 16) & 0xff);
  const day = Math.min(65535, Math.max(0, Math.round(Number(g.day) || 0)));
  out.push(day & 0xff, day >> 8);
  const sender = (Number(g.sender) || 0) & 0xffff;
  out.push(sender & 0xff, sender >> 8);
  out.push(Math.min(255, Math.max(0, Math.round(Number(g.round) || 0))));
  out.push(g.startLane | ((laneCount - 1) << 2));

  if (generated && !daily) {
    const gen = g.gen;
    if (!gen) return bad('generated track without generator inputs');
    const seed = gen.seed >>> 0;
    const vTop = Math.round(Number(gen.vTop) * 100);
    const grip = Math.round(Number(gen.grip === undefined ? 1 : gen.grip) * 100);
    const venue = typeof gen.venue === 'number' ? gen.venue : VENUES.indexOf(gen.venue);
    if (!(gen.tier >= 1 && gen.tier <= 10) || !(vTop > 0 && vTop <= 65535) || !(venue >= 0 && venue < VENUES.length)
      || !(grip >= 80 && grip <= 100) || !(gen.lanes === 0 || gen.lanes === undefined || (gen.lanes >= 2 && gen.lanes <= 4))) {
      return bad('generator inputs out of range');
    }
    out.push(seed & 0xff, (seed >>> 8) & 0xff, (seed >>> 16) & 0xff, seed >>> 24);
    out.push(gen.tier, vTop & 0xff, vTop >> 8, gen.lanes || 0, venue, grip);
  }
  if (reply) {
    const r = typeof g.replyTo === 'number' ? g.replyTo >>> 0 : parseInt(String(g.replyTo), 16) >>> 0;
    if (!(typeof g.replyTo === 'number' || /^[0-9a-f]{8}$/.test(String(g.replyTo)))) return bad('replyTo is not a link id');
    out.push(r & 0xff, (r >>> 8) & 0xff, (r >>> 16) & 0xff, r >>> 24);
  }
  if (look) {
    const l = g.look || [];
    out.push(l[0] & 0xff, l[1] & 0xff, l[2] & 0xff);
  }

  const name = cutName(g.name);
  out.push(name.length);
  for (let i = 0; i < name.length; i++) out.push(name[i]);

  pushUvar(out, n);
  const v0 = P[1] - P[0];
  if (P[0] !== 0 || !(v0 >= 0 && v0 <= 65535)) return bad('first sample out of range');
  out.push(v0 & 0xff, v0 >> 8);
  const brake = g.brake || [];
  for (let k = 2; k < n; k++) {
    const d2 = P[k] - 2 * P[k - 1] + P[k - 2];
    const b = brake[k - 1] ? 0x80 : 0;
    if (d2 >= -63 && d2 <= 63) {
      out.push(b | (d2 & 0x7f));
    } else {
      if (d2 < -32768 || d2 > 32767) return bad('acceleration out of range');
      out.push(b | 0x40, d2 & 0xff, (d2 >> 8) & 0xff);
    }
  }

  const events = g.events || [];
  pushUvar(out, events.length);
  let prevK = 0;
  let prevFrac = 0;
  for (let e = 0; e < events.length; e++) {
    const ev = events[e];
    const frac = ev.frac & 0xff;
    const okCode = (isLaneEvent(ev.code) && (ev.code & 3) < laneCount) || ev.code === EV_BOOST || ev.code === EV_DESLOT;
    if (!okCode || !(ev.k >= prevK && ev.k <= n - 2) || (ev.k === prevK && frac < prevFrac)) return bad('events out of order or range');
    pushUvar(out, ev.k - prevK);
    out.push(ev.code, frac);
    prevK = ev.k;
    prevFrac = frac;
  }

  const check = (fnv32Bytes(out) ^ GHOST_MAGIC) >>> 0;
  out.push(check & 0xff, (check >>> 8) & 0xff, (check >>> 16) & 0xff, check >>> 24);
  if (out.length > GHOST_MAX_BYTES) return { ok: false, reason: 'too_long', detail: `${out.length} bytes` };
  const bytes = Uint8Array.from(out);
  const payload = toBase64Url(bytes);
  return { ok: true, bytes, payload, id: linkId(bytes), size: bytes.length, chars: payload.length };
}

/**
 * Link id: fnv32 of the whole byte string as 8 hex digits (5.5).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function linkId(bytes) {
  return hex8(fnv32Bytes(bytes));
}

/**
 * Pull the payload out of whatever the player pasted or the browser was opened with: a full link with
 * `#g=` or `?g=` / `&g=`, or a bare payload (5.1).
 * @param {string} text
 * @returns {string} the candidate payload (not yet checked)
 */
export function extractPayload(text) {
  const s = String(text === undefined || text === null ? '' : text).trim();
  const m = /[#?&]g=([^&#\s]*)/.exec(s);
  return m ? m[1] : s;
}

/**
 * A shareable link for a payload.
 * @param {string} siteUrl the game's URL (anything after `#` is dropped)
 * @param {string} payload
 * @returns {string} `<site>#g=<payload>`
 */
export function linkUrl(siteUrl, payload) {
  const base = String(siteUrl || '');
  const at = base.indexOf('#');
  return `${at >= 0 ? base.slice(0, at) : base}#g=${payload}`;
}

// ---- decoding (checks 1–4) -----------------------------------------------------------------------------------------

/**
 * Decode a link, payload or byte string and run checks 1–4 of 5.5: payload shape, version, checksum, structure.
 * @param {string|Uint8Array} input
 * @returns {{ ok: true, ghost: object, bytes: Uint8Array, payload: string, id: string }
 *   | { ok: false, reason: 'bad_link'|'newer_version'|'corrupt', detail: string|null, message: string }}
 *   `ghost` has every header field (`flags`, `simVer`, `trackRef`, `layout`, `reverse`, `mirror`, `trackHash`,
 *   `car`, `carId`, `levels[6]`, `tune`, `lapMs`, `day`, `dayKey`, `sender`, `round`, `startLane`, `lanes`,
 *   `gen`, `replyTo`, `look`, `name`) and the trace (`hz5`, `dt`, `q`, `n`, `P`, `brake`, `events`)
 */
export function decode(input) {
  let bytes;
  let payload;
  if (typeof input === 'string') {
    payload = extractPayload(input);
    if (payload.length < GHOST_MIN_CHARS || payload.length > GHOST_MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(payload)) {
      return fail('bad_link', 'not a payload');
    }
    bytes = fromBase64Url(payload);
    if (!bytes) return fail(payload.length % 4 === 1 ? 'bad_link' : 'corrupt', 'base64url');
  } else if (input && typeof input.length === 'number') {
    bytes = input instanceof Uint8Array ? input : Uint8Array.from(input);
    if (bytes.length < 30 || bytes.length > GHOST_MAX_BYTES) return fail('bad_link', 'size');
    payload = toBase64Url(bytes);
  } else {
    return fail('bad_link', 'no input');
  }
  const len = bytes.length;
  const ver = bytes[0];
  if (ver === 0) return fail('bad_link', 'version 0');
  const body = len - 4;
  const want = (fnv32Bytes(bytes, 0, body) ^ GHOST_MAGIC) >>> 0;
  const got = (bytes[body] | (bytes[body + 1] << 8) | (bytes[body + 2] << 16) | (bytes[body + 3] << 24)) >>> 0;
  if (want !== got) return fail('corrupt', 'checksum');
  if (ver > GHOST_VERSION) return fail('newer_version', `version ${ver}`);

  const bad = (detail) => fail('corrupt', detail);
  if (body < GHOST_HEADER + 1) return bad('too short');
  const flagByte = bytes[1];
  if (flagByte & 0x80) return bad('flag bit 7');
  if ((flagByte >> 5) & 3) return bad('unsupported trace kind');
  const flags = {
    hz5: !!(flagByte & 1), daily: !!(flagByte & 2), reply: !!(flagByte & 4), generated: !!(flagByte & 8),
    look: !!(flagByte & 16),
  };
  const simVer = bytes[2];
  if (simVer < 1) return bad('simVer 0');
  const trackRef = bytes[3];
  let layout = 0;
  if (flags.generated) {
    if (trackRef < 1) return bad('generator version 0');
  } else {
    layout = trackRef & 31;
    if (layout < 1 || layout > 16 || (trackRef & 0x80)) return bad('layout number');
  }
  const trackHashValue = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  const car = bytes[8];
  if (car >= GHOST_CARS.length) return bad('car index');
  const lv = bytes[9] | (bytes[10] << 8) | (bytes[11] << 16);
  if (lv >>> 18) return bad('level padding');
  const levels = [];
  for (let i = 0; i < 6; i++) {
    const l = (lv >> (3 * i)) & 7;
    if (l > 6) return bad('upgrade level');
    levels.push(l);
  }
  const gear = bytes[12] & 15;
  const magnet = bytes[12] >> 4;
  if (gear > 8 || magnet > 8) return bad('tuning');
  const lapMs = bytes[13] | (bytes[14] << 8) | (bytes[15] << 16);
  if (lapMs < 1) return bad('lap time');
  if ((flags.hz5 && lapMs < 100000) || (!flags.hz5 && lapMs > 100000)) return bad('sample rate does not fit the lap time');
  const day = bytes[16] | (bytes[17] << 8);
  const sender = bytes[18] | (bytes[19] << 8);
  const round = bytes[20];
  const laneByte = bytes[21];
  if (laneByte >> 4) return bad('lane padding');
  const laneCount = ((laneByte >> 2) & 3) + 1;
  const startLane = laneByte & 3;
  if (laneCount < 2 || startLane >= laneCount) return bad('start lane');

  let at = GHOST_HEADER;
  let gen = null;
  if (flags.generated && !flags.daily) {
    if (at + 10 > body) return bad('truncated generator block');
    const seed = (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
    const tier = bytes[at + 4];
    const vTop = bytes[at + 5] | (bytes[at + 6] << 8);
    const lanes = bytes[at + 7];
    const venue = bytes[at + 8];
    const grip = bytes[at + 9];
    if (tier < 1 || tier > 10 || vTop < 1 || !(lanes === 0 || (lanes >= 2 && lanes <= 4)) || venue >= VENUES.length
      || grip < 80 || grip > 100) return bad('generator inputs');
    gen = { seed, tier, vTop: vTop / 100, lanes, venue, venueId: VENUES[venue], grip: grip / 100 };
    at += 10;
  }
  let replyTo = null;
  if (flags.reply) {
    if (at + 4 > body) return bad('truncated reply block');
    replyTo = hex8((bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0);
    at += 4;
  }
  let look = null;
  if (flags.look) {
    if (at + 3 > body) return bad('truncated look block');
    look = [bytes[at], bytes[at + 1], bytes[at + 2]];
    at += 3;
  }

  if (at + 1 > body) return bad('truncated name');
  const nameLen = bytes[at++];
  if (nameLen > GHOST_NAME_MAX || at + nameLen > body) return bad('name length');
  const name = utf8Decode(bytes, at, at + nameLen);
  if (name === null) return bad('name is not UTF-8');
  at += nameLen;

  // uvar, canonical form only (no padded continuation bytes), at most two bytes for anything in this format.
  const readUvar = () => {
    if (at >= body) return -1;
    const b0 = bytes[at++];
    if (b0 < 0x80) return b0;
    if (at >= body) return -1;
    const b1 = bytes[at++];
    if (b1 >= 0x80 || b1 === 0) return -1;
    return (b0 & 0x7f) | (b1 << 7);
  };
  const n = readUvar();
  if (n < GHOST_MIN_SAMPLES || n > GHOST_MAX_SAMPLES) return bad('sample count');
  const perSecond = flags.hz5 ? 5 : 10;
  const expect = Math.floor((lapMs * perSecond) / 1000 + 1e-9) + 2;
  if (n < expect - 1 || n > expect + 1) return bad('sample count does not fit the lap time');
  if (at + 2 > body) return bad('truncated trace');
  const P = new Int32Array(n);
  const brake = new Uint8Array(n);
  P[1] = bytes[at] | (bytes[at + 1] << 8);
  at += 2;
  for (let k = 2; k < n; k++) {
    if (at >= body) return bad('truncated trace');
    const b = bytes[at++];
    brake[k - 1] = b >> 7;
    let d2 = b & 0x7f;
    if (d2 === 0x40) {
      if (at + 2 > body) return bad('truncated escape');
      d2 = bytes[at] | (bytes[at + 1] << 8);
      if (d2 & 0x8000) d2 -= 0x10000;
      at += 2;
      if (d2 >= -63 && d2 <= 63) return bad('needless escape');
    } else if (d2 & 0x40) d2 -= 0x80;
    const p = d2 + 2 * P[k - 1] - P[k - 2];
    if (p < 0 || p > 0x3fffffff) return bad('distance out of range');
    P[k] = p;
  }
  brake[0] = brake[1];

  const nEvents = readUvar();
  if (nEvents < 0 || nEvents > 4 * n) return bad('event count');
  const events = [];
  let prevK = 0;
  let prevFrac = 0;
  for (let e = 0; e < nEvents; e++) {
    const dk = readUvar();
    if (dk < 0 || at + 2 > body) return bad('truncated events');
    const code = bytes[at++];
    const frac = bytes[at++];
    const k = prevK + dk;
    if (k > n - 2) return bad('event after the last interval');
    if (dk === 0 && frac < prevFrac) return bad('events out of order');
    if (!(code === EV_BOOST || code === EV_DESLOT || (isLaneEvent(code) && code < laneCount))) return bad('event code');
    events.push({ k, frac, code });
    prevK = k;
    prevFrac = frac;
  }
  if (at !== body) return bad('trailing bytes');

  const ghost = {
    ver, flags, simVer, trackRef, layout,
    reverse: !flags.generated && !!(trackRef & 32), mirror: !flags.generated && !!(trackRef & 64),
    trackHash: trackHashValue, car, carId: GHOST_CARS[car], levels,
    tune: { gear: gear - 4, magnet: magnet - 4 }, lapMs, day, dayKey: dayKeyOfNumber(day), sender, round,
    startLane, lanes: laneCount, gen, replyTo, look, name: safeName(name),
    hz5: flags.hz5, dt: flags.hz5 ? GHOST_DT5 : GHOST_DT, q: flags.hz5 ? GHOST_Q5 : GHOST_Q, n, P, brake, events,
  };
  return { ok: true, ghost, bytes, payload, id: linkId(bytes) };
}

// ---- validation (checks 5, 6, 8) -----------------------------------------------------------------------------------

const genCache = new Map();
const GEN_CACHE_MAX = 6;

/**
 * The compiled track a decoded ghost says it was driven on, or null when this build cannot provide it
 * (a layout that is not shipped, another generator version, a Daily without a resolver, a generator failure).
 * @param {object} ghost decoded ghost
 * @param {{ dailyTrack?: (dayKey: string, ghost: object) => (object|null) }} [ctx] the Daily Challenge track
 *   comes from meta (`dailySpec`), which this module cannot import
 * @returns {object|null} compiled Track
 */
export function resolveTrack(ghost, ctx) {
  const c = ctx || {};
  try {
    if (ghost.flags.daily) return c.dailyTrack ? c.dailyTrack(ghost.dayKey, ghost) || null : null;
    if (!ghost.flags.generated) {
      const def = LAYOUT_LIST[ghost.layout - 1];
      return def ? getTrack(def.id, { reverse: ghost.reverse, mirror: ghost.mirror }) : null;
    }
    if (ghost.trackRef !== GENERATOR_VERSION || !ghost.gen) return null;
    const g = ghost.gen;
    const key = `${g.seed}:${g.tier}:${Math.round(g.vTop * 100)}:${g.lanes}:${g.venue}:${Math.round(g.grip * 100)}`;
    let track = genCache.get(key);
    if (!track) {
      const spec = { seed: g.seed, tier: g.tier, vTopRef: g.vTop };
      if (g.lanes) spec.lanes = g.lanes;
      const def = generateTrackDef(spec);
      def.venue = VENUES[g.venue];
      def.trackGrip = g.grip;
      track = compileTrack(def);
      if (genCache.size >= GEN_CACHE_MAX) genCache.delete(genCache.keys().next().value);
      genCache.set(key, track);
    }
    return track;
  } catch (e) {
    return null;
  }
}

/**
 * Decide whether a link can be raced: checks 1–6 and 8 of 5.5, first failure wins.
 * @param {string|Uint8Array|{ ok: boolean }} input link, payload, bytes, or the result of `decode`
 * @param {object} [ctx]
 * @param {object} [ctx.track] the compiled track to check against (skips the lookup)
 * @param {(dayKey: string, ghost: object) => (object|null)} [ctx.dailyTrack] resolver for Daily links
 * @param {string[]} [ctx.created] `save.ghostLinks.created`: ids of links made on this device
 * @param {number} [ctx.simVersion] default SIM_VERSION
 * @returns {{ ok: boolean, playable: boolean, reason: (null|'bad_link'|'newer_version'|'corrupt'|'track_mismatch'),
 *   message: string|null, detail: string|null, ghost: object|null, id: string|null, payload: string|null,
 *   track: object|null, walk: object|null, lapTime: number, own: boolean, verified: boolean, replyToOwn: boolean }}
 *   `ghost` is also returned for `track_mismatch` so the card can show the sender's name and time as text;
 *   `walk` is the station walk for `player`; `replyToOwn`: the link answers a challenge made on this device
 */
export function validate(input, ctx) {
  const c = ctx || {};
  const d = input && typeof input === 'object' && typeof input.ok === 'boolean' ? input : decode(input);
  const none = {
    ok: false, playable: false, reason: null, message: null, detail: null, ghost: null, id: null, payload: null,
    track: null, walk: null, lapTime: 0, own: false, verified: false, replyToOwn: false,
  };
  if (!d.ok) return { ...none, reason: d.reason, message: d.message, detail: d.detail };
  const ghost = d.ghost;
  const known = { ...none, ghost, id: d.id, payload: d.payload };
  const track = c.track || resolveTrack(ghost, c);
  const miss = (detail) => ({ ...known, reason: 'track_mismatch', message: GHOST_MESSAGES.track_mismatch, detail });
  if (!track) return miss('track not available in this build');
  if (track.lanes !== ghost.lanes) return miss('lane count');
  if (trackHash(track) !== ghost.trackHash) return miss('track hash');
  const walk = walkTrace(track, ghost);
  const t = checkTrace(track, ghost, walk);
  if (!t.ok) return { ...known, reason: 'corrupt', message: GHOST_MESSAGES.corrupt, detail: t.why };
  const created = Array.isArray(c.created) ? c.created : [];
  const simVersion = c.simVersion === undefined ? SIM_VERSION : c.simVersion;
  return {
    ...known, ok: true, playable: true, track, walk, lapTime: t.lapTime,
    own: created.indexOf(d.id) >= 0,
    verified: ghost.simVer === simVersion,
    replyToOwn: !!ghost.replyTo && created.indexOf(ghost.replyTo) >= 0,
  };
}
