// Voltline — fingerprint of the competitive modules (ghost codec, ranked card, Daily conditions, versus), computed
// the same way in Node and in the browser so that the two can be compared:
//     node tools/preview/competitive-check.mjs                      prints the JSON
//     tools/preview/competitive.html                                shows it and puts it in window.__vl.fingerprint
// Everything here is deterministic; no storage is touched.

import * as M from '../../src/meta/index.js';
import * as C from '../../src/core/index.js';
import * as AI from '../../src/core/ai/index.js';
import * as G from '../../src/core/ghost/index.js';

/**
 * Run the checks.
 * @returns {{ checks: Array<{ name: string, ok: boolean, detail: string }>, fingerprint: Object }}
 */
export function competitiveFingerprint() {
  const checks = [];
  const fp = {};
  const check = (name, ok, detail = '') => checks.push({ name, ok: !!ok, detail: String(detail) });
  const TODAY = '2026-12-12';

  // 1. a real Time Attack lap by the REF bot: record → link → validate → replay
  const race = C.createRace({ mode: 'TA', track: { slot: 'T1' }, laps: 2, seed: 7,
    cars: [{ id: 'p', driver: 'ref', stats: C.makeStats(), gridSlot: 0 }], rules: { countdown: 0 } });
  const set = AI.driversForRace(race, {});
  const rec = G.createRecorder(race.track, { car: 'p' });
  let tail = 0;
  for (let i = 0; i < 120 * 300; i++) {
    race.step(set.inputs(race.snapshot()));
    rec.push(race.snapshot(), race.drainEvents());
    if (race.state === 'DONE' && ++tail > 30) break;
  }
  const lap = rec.best;
  const enc = G.lapPayload(lap, { track: race.track, carId: 'nib', levels: 0, dayKey: TODAY, seed: 12345, name: 'Tester' });
  const v = G.validate(enc.payload, { created: [] });
  const pl = v.ok ? G.createPlayer(v.ghost, v.track, { walk: v.walk, stats: C.makeStats() }) : null;
  check('ghost: a simulated lap becomes a playable link', enc.ok && v.ok && v.verified && !v.own,
    `${lap.lapTime.toFixed(3)} s, ${enc.size} bytes, ${enc.chars} chars, id ${enc.id}`);
  check('ghost: the trace crosses the line on the lap time', Math.abs(v.lapTime - lap.lapTime) < 0.002, `${((v.lapTime - lap.lapTime) * 1000).toFixed(3)} ms`);
  const mid = pl.poseAt(lap.lapTime / 2);
  check('ghost: the player returns a pose', mid.p > 100 && mid.p < race.track.L && mid.v > 5, `p ${mid.p.toFixed(2)} m, v ${mid.v.toFixed(2)} m/s, lane ${mid.lane}`);
  const flipped = Uint8Array.from(enc.bytes);
  flipped[40] ^= 4;
  check('ghost: a flipped bit and a cut link are rejected', G.validate(G.toBase64Url(flipped)).reason === 'corrupt'
    && !G.validate(enc.payload.slice(0, -7)).ok, G.validate(enc.payload.slice(0, -7)).reason);
  fp.ghost = { id: enc.id, size: enc.size, payloadHash: G.hex8(G.fnv32(enc.payload)), lapMs: lap.lapMs, midP: Math.round(mid.p * 1e6) / 1e6 };

  // 2. ranked: the card is a function of the save; rating maths
  let save = M.completeTutorial(M.defaultSave({ today: TODAY, seed: 4242 })).save;
  save = M.debugGrant(save, { unlockAll: true }, TODAY);
  save = M.rollDay(save, TODAY, { hooks: false }).save;
  const cards = [];
  for (let n = 0; n < 6; n++) {
    save.ranked.races = n;
    const c = M.rankedCard(save, TODAY, 'nib');
    cards.push([c.track.key, c.laps, c.parLap, c.nominalS, c.grid.join('>'), c.deltaByPos.join(','), c.raceSeed]);
  }
  check('ranked: six race cards', cards.length === 6 && cards.every((c) => c[1] >= 3 && c[1] <= 8), cards.map((c) => `${c[0]} ×${c[1]}`).join(', '));
  check('ranked: the worked example of 3.1', M.deltaByPosition(1284, [1340, 1295, 1250, 1210, 1380], 24).join() === '24,15,6,-4,-14,-23');
  check('ranked: season reset 1820 → 1640', M.rankedSeasonReset({ ...save, ranked: { ...save.ranked, rating: 1820 } }).ranked.rating === 1640);
  fp.ranked = G.hex8(G.fnv32(JSON.stringify(cards)));

  // 3. Daily: conditions and the day's track
  const cond = M.dailyConditions(TODAY);
  const info = M.dailyTrackInfo(TODAY);
  check('daily: conditions and track of the day', !!cond && info.ok && info.track.venue === cond.venue, `${cond.venue}, ${cond.gripName}, ${info.lanes} lanes, ${info.track.L.toFixed(1)} m`);
  fp.daily = { cond: `${cond.venue}/${cond.gripId}`, trackHash: G.hex8(G.trackHash(info.track)),
    year: G.hex8(G.fnv32(Array.from({ length: 365 }, (_, i) => { const c = M.dailyConditions(G.dayKeyOfNumber(i)); return c.venueIndex + c.gripId; }).join('')) ) };

  // 4. versus: config and a series
  let series = M.versusSeriesStart(save, { slotKey: 'T6', classId: 'B', cars: ['skitter', 'anvil'], fillers: 2, series: 3 });
  const cfg = M.versusNext(series);
  const vr = C.createRace(cfg);
  series = M.versusSeries(M.versusSeries(series, { winner: 0 }), { winner: 0 });
  check('versus: the sim takes the config; best of 3 ends 2 : 0', vr.snapshot().cars.length === 4 && series.done && series.winner === 0, `${cfg.laps} laps, fillers ${cfg.meta.versus.fillers.map((f) => f.id).join(' ')}`);
  fp.versus = G.hex8(G.fnv32(JSON.stringify(cfg)));

  return { checks, fingerprint: fp };
}

// Node: print the result.
if (typeof process !== 'undefined' && process.argv && process.argv[1] && process.argv[1].endsWith('competitive-check.mjs')) {
  const out = competitiveFingerprint();
  for (const c of out.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}  ${c.detail}`);
  console.log(JSON.stringify(out.fingerprint));
}
