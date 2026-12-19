// Voltline — public surface of the ghost domain (03-competitive.md §5, §9.2; SPEC §5: record, encode, decode,
// validate, player). Import everything ghost-related from this file.
//
//   record(track, { car }) / createRecorder     snapshots + events → one trace per flying lap      recorder.js
//   buildGhost(trace, info)                     trace + track, car, levels, name … → ghost object  codec.js
//   encode(ghost)                               → { bytes, payload (base64url), id, size, chars }
//   decode(linkOrPayload)                       checks 1–4 of 5.5 → { ok, ghost, id, payload } | { ok: false, reason }
//   validate(linkOrPayload, { created, … })     checks 1–6, 8 → { playable, reason, ghost, track, walk, own, verified }
//   player(ghost, track, { walk, stats })       → { poseAt(t), timeAtProgress(p), lapTime, events }  player.js
//   lapPayload(lap, info)                       recorded lap → payload in one call
//   paceGhost({ track, medal, medalTime, stats, slot, classId })   the medal ghosts of 4.3           pace.js
//   retimeTrace(track, trace, lapTime)          the same lap, stretched to another lap time
//
// SPEC §2: the physical-plausibility pass of 5.5 (step 7) is cut. Every link that passes `validate` is playable;
// `verified` only says that the lap was driven on this build's physics (same SIM_VERSION).

import { buildGhost, encode } from './codec.js';

export {
  GHOST_DT, GHOST_Q, GHOST_DT5, GHOST_Q5, GHOST_HZ5_ABOVE, GHOST_MIN_SAMPLES, GHOST_MAX_SAMPLES, EV_LANE, EV_BOOST,
  EV_DESLOT, GHOST_DESLOT_TIME, isLaneEvent, samplingFor, laneDistAt, progressAtLaneDist, buildCurve, curveAt,
  curveSpeedAt, intervalLanes, walkStations, walkTrace, progressAt, sampleTimeAtProgress, checkTrace,
} from './trace.js';
export {
  GHOST_VERSION, GHOST_MAGIC, GHOST_MAX_BYTES, GHOST_MAX_CHARS, GHOST_MIN_CHARS, GHOST_NAME_MAX, GHOST_HEADER,
  GHOST_CARS, GHOST_EPOCH, GHOST_MESSAGES, fnv32Bytes, fnv32, hex8, utf8Encode, utf8Decode, toBase64Url,
  fromBase64Url, canon, dayNumber, dayKeyOfNumber, senderTag, isBuiltIn, trackSig, trackHash, trackRefOf,
  buildGhost, encode, linkId, extractPayload, linkUrl, decode, resolveTrack, validate, safeName,
} from './codec.js';
export { RECORD_MAX_LAP, buildTrace, createRecorder, record, retimeTrace } from './recorder.js';
export { GHOST_LINGER, newPose, createPlayer, player } from './player.js';
export { PACE_MEDALS, PACE_RETIME_MAX, PACE_TRIES, paceGhostFace, paceGhost } from './pace.js';

/**
 * Encode a recorded lap as a link payload in one call (4.2: what is stored as the personal-best ghost and what
 * "Share" sends).
 * @param {{ trace: object }|object} lap a lap from the recorder, or its trace
 * @param {object} info see `buildGhost` (track, carId, levels, tune, dayKey, seed, name, round, replyTo, daily, gen)
 * @returns {{ ok: true, bytes: Uint8Array, payload: string, id: string, size: number, chars: number, ghost: object }
 *   | { ok: false, reason: string, detail: string }}
 */
export function lapPayload(lap, info) {
  const trace = lap && lap.trace ? lap.trace : lap;
  const ghost = buildGhost(trace, info);
  const out = encode(ghost);
  return out.ok ? { ...out, ghost } : out;
}

/**
 * The outcome of racing a link (5.7): WON only if the best timed lap is strictly faster than the ghost's.
 * Spread the returned fields onto the RaceResult handed to meta (02 decides the coins: a win pays once per
 * link, never for a link made on this device, never for a lap from other physics).
 * @param {{ id: string, ghost: object, own: boolean, verified: boolean }} link the result of `validate`
 * @param {number} bestLap the player's best timed lap of the session, seconds (0 if none)
 * @returns {{ context: string, ghostBeaten: boolean, ghostMargin: number, verified: boolean, own: boolean,
 *   target: number }} context `ghost:<id>`; ghostMargin: seconds by which the player was faster (negative: slower;
 *   0 without a lap); target: the lap to beat, seconds
 */
export function ghostOutcome(link, bestLap) {
  const target = link.ghost.lapMs / 1000;
  const mine = Number(bestLap) > 0 ? Math.round(Number(bestLap) * 1000) / 1000 : 0;
  return {
    context: `ghost:${link.id}`, ghostBeaten: mine > 0 && mine < target,
    ghostMargin: mine > 0 ? Math.round((target - mine) * 1000) / 1000 : 0,
    verified: link.verified === true, own: link.own === true, target,
  };
}

/**
 * The `info` for `buildGhost` / `lapPayload` when a beaten link is sent back (5.8): same track and car, `replyTo`
 * the link just beaten, `round` one higher. Add the winner's `seed`, `name`, `tune` and today's `dayKey`.
 * @param {{ id: string, ghost: object, track: object }} link the result of `validate`
 * @returns {{ track: object, carId: string, levels: number[], replyTo: string, round: number, daily: boolean,
 *   dayKey: (string|undefined), gen: (object|undefined) }} a Daily link keeps its date (it names the track)
 */
export function replyInfo(link) {
  const g = link.ghost;
  const info = {
    track: link.track, carId: g.carId, levels: g.levels.slice(), replyTo: link.id, round: g.round >= 255 ? 255 : g.round + 1,
    daily: !!g.flags.daily,
  };
  if (g.flags.daily) info.dayKey = g.dayKey;
  if (g.gen) info.gen = { ...g.gen };
  return info;
}

