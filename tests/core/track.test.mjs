// Track module tests: deterministic maths, PRNG, compiler, validation, layouts, generator.
// Run: node --test tests/core/track.test.mjs   (about 3 s)

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import * as K from '../../src/core/constants.js';
import { dsin, dcos, dtan, datan, datan2, dsinDeg, dcosDeg, wrap, wrapDelta, quintic } from '../../src/core/math.js';
import { mulberry32, hash32, mixSeed } from '../../src/core/prng.js';
import {
  compileTrack, TrackError, poseAt, sampleAt, lanePosAt, zoneAt, cornerAt, sectorAt, laneOffset,
  LAYOUTS, LAYOUT_LIST, SLOT_MAP, VENUES, getTrack, getTrackDef, resolveSlot, compileSlot,
  generateTrackDef, GENERATOR_VERSION, waypointPieces, S, C, busStop,
} from '../../src/core/track/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const VARIANTS = [{}, { reverse: true }, { mirror: true }, { reverse: true, mirror: true }];
const closure = (t) => {
  const p = t.pieces[t.pieces.length - 1];
  return Math.hypot(p.x1, p.y1);
};
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} ± ${tol}, got ${a}`);
const codes = (def, opts) => {
  try { compileTrack(def, opts); } catch (e) { assert.ok(e instanceof TrackError, String(e)); return e.errors.map((x) => x.code); }
  return [];
};
const clone = (d) => JSON.parse(JSON.stringify(d));

// ---- determinism rules ------------------------------------------------------------------------------------------

test('src/core uses no non-deterministic Math functions (01 §1.2)', () => {
  const allowed = new Set(['abs', 'floor', 'ceil', 'round', 'trunc', 'sqrt', 'min', 'max', 'imul', 'sign', 'fround', 'clz32',
    'PI', 'SQRT2', 'SQRT1_2', 'E', 'LN2', 'LN10', 'LOG2E', 'LOG10E']);
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.m?js$/.test(name)) files.push(p);
    }
  };
  walk(join(ROOT, 'src', 'core'));
  assert.ok(files.length >= 8);
  const bad = [];
  for (const file of files) {
    const code = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/.*$/gm, ' ')
      .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''");
    for (const m of code.matchAll(/Math\s*\.\s*([A-Za-z0-9_]+)/g)) {
      if (!allowed.has(m[1])) bad.push(`${file.slice(ROOT.length + 1)}: Math.${m[1]}`);
    }
    if (/Math\s*\[/.test(code)) bad.push(`${file.slice(ROOT.length + 1)}: computed Math[...] access`);
    if (/\*\*/.test(code)) bad.push(`${file.slice(ROOT.length + 1)}: ** operator (same as Math.pow)`);
  }
  assert.deepEqual(bad, []);
});

test('deterministic trig matches Math.* to 1e-15 and is exact at right angles', () => {
  let e = 0;
  for (let i = 0; i <= 20000; i++) {
    const x = (i / 20000 - 0.5) * 60;
    e = Math.max(e, Math.abs(dsin(x) - Math.sin(x)), Math.abs(dcos(x) - Math.cos(x)), Math.abs(datan(x) - Math.atan(x)));
    e = Math.max(e, Math.abs(datan2(Math.sin(x), Math.cos(x)) - Math.atan2(Math.sin(x), Math.cos(x))));
  }
  assert.ok(e < 1e-15, `max error ${e}`);
  near(dtan(0.5), Math.tan(0.5), 1e-15);
  for (let q = -8; q <= 8; q++) {
    assert.equal(dsinDeg(90 * q), [0, 1, 0, -1][((q % 4) + 4) % 4]);
    assert.equal(dcosDeg(90 * q), [1, 0, -1, 0][((q % 4) + 4) % 4]);
  }
  near(dsinDeg(30), 0.5, 1e-15);
  near(dcosDeg(45), Math.SQRT1_2, 1e-15);
  assert.equal(wrap(-1, 10), 9);
  assert.equal(wrap(10, 10), 0);
  assert.equal(wrapDelta(1, 9, 10), 2);
  assert.equal(quintic(0), 0);
  assert.equal(quintic(1), 1);
  assert.equal(quintic(0.5), 0.5);
});

test('mulberry32 is the documented sequence and its helpers behave', () => {
  const r = mulberry32(12345);
  assert.deepEqual([r.next(), r.next(), r.next()], [0.9797282677609473, 0.3067522644996643, 0.484205421525985]);
  assert.equal(r.int(1000), 817);
  assert.equal(r.shuffle([0, 1, 2, 3, 4, 5, 6, 7]).join(''), '15673024');
  const a = mulberry32(7);
  const b = mulberry32(7);
  for (let i = 0; i < 100; i++) assert.equal(a.next(), b.next());
  const c = mulberry32(99);
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const v = c.int(6);
    assert.ok(Number.isInteger(v) && v >= 0 && v < 6);
    seen.add(c.weighted([[12, 1], [15, 3], [60, 2]]));
  }
  assert.deepEqual([...seen].sort((x, y) => x - y), [12, 15, 60]);
  assert.equal(hash32('lamp_loop'), hash32('lamp_loop'));
  assert.notEqual(hash32('lamp_loop'), hash32('lamp_loop:workshop'));
  assert.notEqual(mixSeed(1, 2), mixSeed(2, 1));
});

test('constants of 01 §17 are present with their values', () => {
  assert.equal(K.DT, 1 / 120);
  assert.deepEqual([K.G, K.LANE_W, K.CAR_LEN, K.CAR_WID, K.GUIDE_FWD], [9.81, 3, 4, 1.8, 1.4]);
  assert.deepEqual([K.BASE_ACCEL, K.BASE_VTOP, K.BASE_GRIP, K.BASE_BRAKE, K.BASE_STAB, K.BASE_STAB_REC, K.BASE_BOOST_DUR], [24, 46, 24, 26, 1, 0.5, 1.2]);
  assert.deepEqual([K.BOOST_POW, K.BOOST_TOP, K.MAG_SHARE, K.AERO, K.DRAG_ROLL, K.MAG_DRAG, K.MOTOR_RAMP], [1.6, 1.15, 0.45, 0.0016, 1, 0.06, 0.09]);
  assert.deepEqual([K.EDGE_LO, K.LOAD_MIN, K.LOAD_MAX, K.BANK_GAIN, K.DRAIN_1, K.DRAIN_2], [0.85, 0.2, 1.8, 1.5, 5.5, 7]);
  assert.deepEqual([K.DESLOT_TIME, K.GHOST_MIN, K.SLICK_GRIP, K.STRIP_RATE], [1.8, 1.2, 0.7, 0.3]);
  assert.deepEqual([K.ZONE_LEAD_IN, K.ZONE_LEAD_IN_LINE, K.ZONE_LEAD_OUT, K.ZONE_MIN, K.LC_LEN, K.LC_MARGIN, K.LC_MAX_PER_ZONE], [10, 20, 15, 40, 18, 2, 2]);
  assert.deepEqual([K.BUMP_PUSH_DV, K.RESTITUTION, K.BUMP_HIT, K.DRAFT_LEN, K.DRAFT_FULL, K.DRAFT_AERO, K.DRAFT_MIN_V, K.DRAFT_CHARGE], [1.5, 0.25, 0.03, 28, 6, 0.5, 15, 3]);
  assert.deepEqual([K.METER_MAX, K.CELL_CU, K.START_CU, K.EDGE_CHARGE, K.BOOST_BUFFER], [75, 25, 25, 6, 0.35]);
  assert.deepEqual([K.BRIDGE_HEIGHT, K.BRIDGE_MIN_CLEAR, K.GRADE_MAX, K.KV_MIN, K.KV_MAX, K.GEN_LATTICE, K.FINISH_TIMEOUT, K.GHOST_GATE], [6, 5, 0.12, -0.012, 0.02, 30, 30, 10]);
});

// ---- the compiled format (01 §9.7) --------------------------------------------------------------------------------

test('Track has every field of 01 §9.7 with the right table types', () => {
  const t = getTrack('coin_op_crossover');
  for (const k of ['id', 'name', 'venue', 'lanes', 'offsets', 'trackGrip', 'difficulty', 'L', 'N', 'ds', 'turning',
    'x', 'y', 'z', 'heading', 'kGeom', 'kPhys', 'tanBank', 'grade', 'kVert', 'laneS', 'surf', 'strip',
    'zones', 'features', 'corners', 'hazards', 'bridges', 'grid', 'par', 'sectors']) assert.ok(k in t, `missing ${k}`);
  assert.equal(t.N, Math.round(t.L));
  near(t.ds, t.L / t.N, 0);
  for (const k of ['x', 'y', 'z', 'heading', 'kGeom', 'kPhys', 'tanBank', 'grade', 'kVert']) {
    assert.ok(t[k] instanceof Float64Array && t[k].length === t.N, k);
  }
  assert.deepEqual(t.offsets, [3, 0, -3]);
  assert.deepEqual([laneOffset(2, 0), laneOffset(2, 1), laneOffset(4, 0), laneOffset(4, 3)], [1.5, -1.5, 4.5, -4.5]);
  for (let l = 0; l < t.lanes; l++) {
    assert.ok(t.laneS[l] instanceof Float64Array && t.laneS[l].length === t.N + 1);
    assert.ok(t.surf[l] instanceof Float32Array && t.surf[l].length === t.N);
    assert.ok(t.strip[l] instanceof Uint8Array && t.strip[l].length === t.N);
    assert.equal(t.laneS[l][t.N], t.laneLen[l]);
  }
  assert.deepEqual(t.grid.map((g) => g.s), [-6, -13, -20, -27, -34, -41]);
  assert.deepEqual(t.grid.map((g) => g.lane), [1, 0, 2, 1, 0, 2]);
  assert.deepEqual(getTrack('cold_snap').grid.map((g) => g.lane), [0, 1, 0, 1, 0, 1]);
  assert.deepEqual(getTrack('grand_volt').grid.map((g) => g.lane), [1, 2, 0, 3, 1, 2]);
  assert.deepEqual(t.sectors, [0, t.L / 3, (2 * t.L) / 3]);
  assert.equal(t.corners[0].id, 0);
  for (const k of ['id', 's0', 's1', 'dir', 'angle', 'rMin', 'bank', 'vRef', 'severity']) assert.ok(k in t.corners[0], k);
  assert.deepEqual(Object.keys(t.zones[0]), ['s0', 's1']);
  assert.deepEqual(Object.keys(t.features[0]), ['type', 's0', 's1', 'lane']);
});

test('worked tracks of 01 §10: lengths, closure, zones, corners, lane lengths (acceptance #6)', () => {
  const a = getTrack('lamp_loop');
  const b = getTrack('sawhorse');
  const c = getTrack('coin_op_crossover');
  near(a.L, 648.770, 0.001);
  near(b.L, 682.093, 0.001);
  near(c.L, 879.498, 0.001);
  for (const t of [a, b, c]) assert.ok(closure(t) < 0.001, `${t.id} closure ${closure(t)}`);
  assert.deepEqual([a.turning, b.turning, c.turning], [1, -1, 0]);
  const zs = (t) => t.zones.map((z) => [Math.round(z.s0 * 100) / 100, Math.round(z.s1 * 100) / 100]);
  assert.deepEqual(zs(a), [[20, 85], [297.08, 432.08], [494.78, 561.78]]);
  assert.deepEqual(zs(b), [[20, 65], [374.69, 546.69]]);
  assert.deepEqual(zs(c), [[20, 145], [383.65, 502.65], [630.96, 685.96]]);
  assert.deepEqual(a.corners.map((q) => q.severity), [1, 2, 3, 5]);
  assert.equal(b.corners.length, 8);
  assert.deepEqual(b.corners.slice(0, 3).map((q) => [q.dir, q.angle]), [[1, 30], [-1, 60], [1, 30]]);
  // Lane lengths: the table sum of 9.7 is within one sample of curvature of the closed form L − 2π·d·turning.
  for (const [t, want] of [[a, [629.92, 648.77, 667.62]], [b, [700.94, 682.09, 663.24]], [c, [879.5, 879.5, 879.5]]]) {
    t.laneLen.forEach((v, l) => near(v, want[l], 0.3, `${t.id} lane ${l}`));
  }
  // End points of §10.1's table.
  const ends = a.pieces.map((p) => [Math.round(p.x1 * 1e6) / 1e6 + 0, Math.round(p.y1 * 1e6) / 1e6 + 0]);
  assert.deepEqual(ends, [[100, 0], [160, 60], [160, 90], [120, 130], [-40, 130], [-64, 106], [-64, 14], [-50, 0], [0, 0]]);
  // Features.
  assert.equal(a.strip[2][Math.floor(340 / a.ds)], 1);
  assert.equal(a.strip[1][Math.floor(340 / a.ds)], 0);
  assert.equal(b.surf[2][Math.floor(350 / b.ds)], Math.fround(K.SLICK_GRIP));
  assert.equal(b.surf[1][Math.floor(350 / b.ds)], 1);
});

test('Track C elevation and bridge (acceptance #7)', () => {
  const c = getTrack('coin_op_crossover');
  let maxG = 0;
  let minK = 0;
  let maxK = 0;
  for (let i = 0; i < c.N; i++) {
    maxG = Math.max(maxG, Math.abs(c.grade[i]));
    minK = Math.min(minK, c.kVert[i]);
    maxK = Math.max(maxK, c.kVert[i]);
  }
  near(maxG, 0.099, 0.0005);
  assert.ok(minK > -0.0044 && minK < -0.0042 && maxK < 0.0044 && maxK > 0.0042, `${minK} ${maxK}`);
  near(sampleAt(c, 437.65).z, 6.0, 1e-9);
  near(sampleAt(c, 110).z, 0, 1e-12);
  assert.equal(c.bridges.length, 1);
  const br = c.bridges[0];
  near(br.clearance, 6, 1e-9);
  near(br.sUpper, 437.65, 1.0);
  near(br.sLower, 110, 1.0);
  assert.ok(br.upper[0] < 437.65 && br.upper[1] > 437.65 && br.lower[0] < 110 && br.lower[1] > 110);
});

test('smoothing, banking and corner reference speeds follow 9.7', () => {
  const a = getTrack('lamp_loop');
  const i = Math.round(150 / a.ds);
  near(a.kGeom[i], 1 / 60, 1e-15);
  near(a.kPhys[i], 1 / 60, 1e-15);
  near(a.tanBank[i], Math.tan((30 * Math.PI) / 180), 1e-12);
  // kPhys ramps in over 9 samples centred on the joint at station 100.
  const j = Math.ceil(100 / a.ds); // first sample on the curve
  assert.equal(a.kGeom[j - 1], 0);
  near(a.kPhys[j], (5 / 9) / 60, 1e-12);
  near(a.kPhys[j - 4], (1 / 9) / 60, 1e-12);
  assert.equal(a.kPhys[j - 5], 0);
  near(a.kPhys[j + 4], 1 / 60, 1e-15);
  assert.equal(a.tanBank[j - 7], 0);
  assert.ok(a.tanBank[j - 6] > 0 && a.tanBank[j] > a.tanBank[j - 6] && a.tanBank[j] < a.tanBank[j + 6]);
  near(a.tanBank[j + 6], Math.tan((30 * Math.PI) / 180), 1e-12);
  // Sawhorse banked U-turn is a right-hander: signed roll is negative.
  const b = getTrack('sawhorse');
  assert.ok(b.tanBank[Math.round(600 / b.ds)] < -0.3);
  near(a.corners[1].vRef, Math.sqrt(24 * 40), 1e-9);
  near(a.corners[3].vRef, Math.sqrt(24 * 14), 1e-9);
  assert.ok(a.corners[0].vRef > 42 && a.corners[0].vRef < Math.sqrt((24 + 1.5 * 9.81 * Math.tan(Math.PI / 6)) * 60) + 1e-9);
  for (const z of a.zones) for (let s = z.s0; s <= z.s1; s += 1) assert.equal(sampleAt(a, s).tanBank, 0);
});

test('poseAt and lookups', () => {
  const a = getTrack('lamp_loop');
  let p = poseAt(a, 0, 0);
  assert.deepEqual([p.x, p.y, p.z, p.heading], [0, 0, 0, 0]);
  p = poseAt(a, 50, 3);
  near(p.x, 50, 1e-9);
  near(p.y, 3, 1e-9);
  // Middle of the banked bowl: 45° round a circle of radius 60 centred on (100, 60); left lane is lower.
  const mid = 100 + (60 * Math.PI) / 4;
  p = poseAt(a, mid, 0);
  near(p.x, 100 + 60 * Math.SQRT1_2, 0.01);
  near(p.y, 60 - 60 * Math.SQRT1_2, 0.01);
  near(p.heading, Math.PI / 4, 1e-3);
  const pl = poseAt(a, mid, 3);
  near(Math.hypot(pl.x - 100, pl.y - 60), 57, 0.01);
  near(pl.z, -3 * Math.tan(Math.PI / 6), 1e-6);
  // Continuous across the line, including the unwrapped heading.
  const e = poseAt(a, a.L - 0.25, -3);
  near(e.x, -0.25, 1e-9);
  near(e.y, -3, 1e-9);
  near(e.heading, 2 * Math.PI, 1e-12);
  const n = poseAt(a, -0.25, -3);
  near(n.x, e.x, 1e-9);
  assert.equal(zoneAt(a, 50), 0);
  assert.equal(zoneAt(a, 90), -1);
  assert.equal(cornerAt(a, 150), 0);
  assert.equal(cornerAt(a, 50), -1);
  assert.deepEqual([sectorAt(a, 10), sectorAt(a, 300), sectorAt(a, 600)], [0, 1, 2]);
  near(lanePosAt(a, 0, a.L - 1e-9), a.laneLen[0], 1e-6);
  near(lanePosAt(a, 1, 123.4), 123.4, 1e-9);
});

// ---- variants (01 §9.9) -------------------------------------------------------------------------------------------

test('every layout compiles and validates in all four variants; closure under 1 mm', () => {
  assert.equal(LAYOUT_LIST.length, 11);
  for (const def of LAYOUT_LIST) {
    for (const v of VARIANTS) {
      const t = compileTrack(def, v);
      assert.ok(closure(t) < 1e-9, `${def.id} ${JSON.stringify(v)} closure ${closure(t)}`);
      assert.ok(t.zones.length >= 2);
      assert.equal(t.errors, undefined);
      near(t.L, getTrack(def.id).L, 1e-9);
    }
  }
});

test('mirror and reverse map geometry, lanes and features as specified', () => {
  const fwd = getTrack('sawhorse');
  const mir = getTrack('sawhorse', { mirror: true });
  const rev = getTrack('sawhorse', { reverse: true });
  assert.equal(mir.turning, 1);
  assert.equal(rev.turning, 1);
  for (let i = 0; i < fwd.N; i += 7) {
    near(mir.x[i], fwd.x[i], 1e-9);
    near(mir.y[i], -fwd.y[i], 1e-9);
    assert.equal(mir.strip[0][i], fwd.strip[2][i]);
    assert.equal(mir.surf[0][i], fwd.surf[2][i]);
  }
  assert.deepEqual(mir.zones, fwd.zones);
  // Reverse keeps the head and grid lengths (DECISIONS.md), so the first zone is still [20, 65].
  assert.equal(rev.pieces[0].len, 80);
  assert.equal(rev.pieces[rev.pieces.length - 1].len, 45);
  assert.deepEqual(rev.zones[0], { s0: 20, s1: 65 });
  assert.equal(rev.zones.length, 2);
  // The hairpin strip (forward lane 0, stations 267.3 … 310.3) is on lane 2 at L − s + 35 in reverse.
  const strip = rev.features.find((q) => q.type === 'charge');
  const fstrip = fwd.features.find((q) => q.type === 'charge');
  assert.equal(strip.lane, 2);
  near(strip.s0, fwd.L - fstrip.s1 + 35, 1e-9);
  near(strip.s1 - strip.s0, 43, 1e-9);
  // Same physical place: forward station s and reverse station L − s + 35 are the same point up to the frame.
  const d = (t, s1, s2) => {
    const p = poseAt(t, s1, 0);
    const q = poseAt(t, s2, 0);
    return Math.hypot(p.x - q.x, p.y - q.y);
  };
  near(d(fwd, 280, 500), d(rev, fwd.L - 280 + 35, fwd.L - 500 + 35), 0.02); // chords of the 1 m tables
  // Elevation follows the road: the deck of the crossover is still 6 m up when driven backwards.
  const cr = getTrack('coin_op_crossover', { reverse: true });
  near(cr.zMax, 6, 1e-9);
  near(cr.bridges[0].clearance, 6, 1e-9);
  // Banking is relative to the inside of its curve: still helpful in every variant.
  for (const v of VARIANTS) {
    const t = getTrack('lamp_loop', v);
    const bowl = t.corners.find((q) => q.rMin === 60);
    assert.ok(t.tanBank[Math.round((0.5 * (bowl.s0 + bowl.s1)) / t.ds)] * bowl.dir > 0.5);
  }
});

// ---- auto-close and the authoring helper -------------------------------------------------------------------------

test('"auto" straights close the loop (01 §9.3)', () => {
  const t = getTrack('bonus_round');
  // 30-60-90 triangle: hypotenuse c = main straight + the tangent lengths of its two corners.
  const t75 = 14 * Math.tan((75 * Math.PI) / 180);
  const t60 = 24 * Math.tan(Math.PI / 3);
  const hyp = 218 + t75 + t60;
  near(t.pieces[2].len, hyp * Math.cos(Math.PI / 6) - t75 - 40, 1e-9);
  near(t.pieces[4].len, hyp / 2 - t60 - 40, 1e-9);
  assert.ok(closure(t) < 1e-9);
  const parallel = { id: 'x', lanes: 3, pieces: [S(100), C(20, 180), S('auto'), C(20, 180), S('auto')] };
  assert.deepEqual(codes(parallel), ['V2']);
  const three = { id: 'x', lanes: 3, pieces: [S('auto'), C(20, 180), S('auto'), C(20, 180), S('auto')] };
  assert.deepEqual(codes(three), ['V0']);
  const short = { id: 'x', lanes: 3, pieces: [S(200), C(20, 90), S('auto'), C(20, 90), S(300), C(20, 90), S('auto'), C(20, 90), S(50)] };
  assert.deepEqual(codes(short), ['V2']); // the two autos are parallel here as well
});

test('waypoint helper: closes, merges hairpins, splits helices, places chicanes', () => {
  const w = waypointPieces({
    points: [
      { id: 'a', x: 200, y: 0, r: 20 }, { id: 'b', x: 200, y: 40, r: 20 },
      { id: 'c', x: -100, y: 40, r: 20, turns: 1 }, { id: 'd', x: -100, y: 0, r: 20 },
    ],
    start: 'd',
    chicanes: { b: { at: 100 } },
  });
  assert.deepEqual(w.pieces.map((p) => (p.t === 'S' ? 'S' : `C${p.a}`)).join(' '), 'S C180 S C30 C-30 C-30 C30 S C270 C270 S');
  assert.equal(w.pieces[w.c.a].a, 180);
  assert.equal(w.c.a, w.c.b);
  assert.equal(w.pieces[w.s.b].len, 100);
  near(w.pieces[w.s2.b].len, 300 - 40 - 100 - 40, 1e-9);
  near(w.len(w.c.c), (20 * 270 * Math.PI) / 180, 1e-9);
  const def = { id: 'helper', lanes: 3, pieces: w.pieces, elevation: [{ piece: w.c.c, at: 0, z: 0 }, { piece: w.c.c, at: 180, z: 9 }, { piece: w.s.d, at: 0, z: 9 }, { piece: 0, at: 60, z: 0 }] };
  const t = compileTrack(def, { strict: false });
  assert.ok(closure(t) < 1e-9);
  assert.equal(t.turning, 2);
  assert.throws(() => waypointPieces({ points: [{ x: 0, y: 0, r: 30 }, { x: 40, y: 0, r: 30 }, { x: 40, y: 40, r: 30 }, { x: 0, y: 40, r: 30 }] }), /overlap|start straight/);
  assert.equal(busStop().length, 4);
});

// ---- validation (01 §9.10) ---------------------------------------------------------------------------------------

test('validation reports each class of error with a clear message', () => {
  const base = getTrackDef('lamp_loop');
  const mod = (fn) => { const d = clone(base); fn(d); return d; };
  assert.deepEqual(codes(base), []);
  assert.ok(codes(mod((d) => { d.pieces[7].r = 8; })).includes('V1'));
  assert.ok(codes(mod((d) => { d.pieces[7].bank = 10; })).includes('V1'));           // bank on r < 20
  assert.ok(codes(mod((d) => { d.pieces[3].bank = -5; })).includes('V1'));           // off-camber below difficulty 4
  assert.ok(codes(mod((d) => { d.pieces[4].len = 150; })).includes('V2'));
  assert.ok(codes(mod((d) => { d.pieces[8].len = 40; d.pieces[0].len = 110; })).includes('V3'));
  assert.ok(codes(mod((d) => { d.pieces.unshift(d.pieces.pop()); })).includes('V3'));
  assert.ok(codes(mod((d) => { d.zones = [{ piece: 4, from: 10, len: 135 }]; })).includes('V5'));          // one zone only
  assert.ok(codes(mod((d) => { d.zones = [{ piece: 0, from: 10, len: 60 }, { piece: 4, from: 10, len: 135 }]; })).includes('V5')); // 20 m after the line
  assert.ok(codes(mod((d) => { d.zones = [{ piece: 0, from: 20, len: 65 }, { piece: 4, from: 10, len: 150 }]; })).includes('V5')); // runs into the curve
  assert.deepEqual(codes(mod((d) => { d.zones = [{ piece: 0, from: 20, len: 65 }, { piece: 4, from: 10, len: 135 }]; })), []);
  assert.ok(codes(mod((d) => { d.features.push({ type: 'slick', piece: 0, from: 10, len: 20, lane: 0 }); })).includes('V6')); // within 40 m of the line
  assert.ok(codes(mod((d) => { d.features.push({ type: 'slick', piece: 4, from: 40, len: 20, lane: 2 }); })).includes('V6')); // on the strip
  assert.ok(codes(mod((d) => { d.features.push({ type: 'slick', piece: 3, from: 5, len: 50, lane: 0 }); })).includes('V6'));  // too long
  assert.ok(codes(mod((d) => { d.features.push({ type: 'charge', piece: 6, from: 5, len: 20, lane: 5 }); })).includes('V6')); // no such lane
  assert.ok(codes(mod((d) => { for (let l = 0; l < 3; l++) d.features.push({ type: 'slick', piece: 3, from: 5, len: 20, lane: l }); })).includes('V6'));
  assert.ok(codes(mod((d) => { d.features.push({ type: 'charge', piece: 8, from: 20, len: 40, lane: 0 }); })).includes('V6')); // crosses the line
  assert.ok(codes(mod((d) => { d.elevation = [{ piece: 4, at: 0, z: 0 }, { piece: 4, at: 20, z: 4 }, { piece: 4, at: 80, z: 0 }]; })).includes('V7'));
  assert.ok(codes({ id: 'tiny', lanes: 3, pieces: [S(60), C(20, 180), S(110), C(20, 180), S(50)] }).includes('V4'));
  // A figure-8 with no bridge is a same-level crossing.
  const flat8 = clone(getTrackDef('coin_op_crossover'));
  flat8.elevation = [];
  assert.ok(codes(flat8).includes('V8'));
  // A bank of more than 10° inside an overlap region.
  const banked = clone(getTrackDef('glacier_helix'));
  banked.pieces.forEach((p) => { if (p.bank) p.bank = 20; });
  assert.ok(codes(banked).includes('V9'));
  // Messages carry stations and limits.
  try { compileTrack(flat8); assert.fail('should throw'); } catch (e) {
    assert.ok(e instanceof TrackError);
    assert.match(e.message, /coin_op_crossover/);
    assert.match(e.message, /V8: stations \d+ and \d+ are [\d.]+ m apart in plan/);
  }
  assert.throws(() => compileTrack({ id: 'Bad Id', lanes: 3, pieces: [] }), TrackError);
  assert.ok(compileTrack(flat8, { strict: false }).errors.length > 0);
});

// ---- the shipped layouts (01 §11, 02 §1.2) -------------------------------------------------------------------------

test('SLOT_MAP covers T1 … T11 with the venues and lane counts of 02 §1.2', () => {
  const want = {
    T1: ['lamp_loop', 'workshop', 3], T2: ['sawhorse', 'workshop', 3], T3: ['coin_op_crossover', 'arcade', 3],
    T4: ['bonus_round', 'arcade', 3], T5: ['fire_escape', 'rooftop', 3], T6: ['skyline_sweep', 'rooftop', 4],
    T7: ['dry_wash', 'canyon', 3], T8: ['twin_mesa', 'canyon', 3], T9: ['cold_snap', 'icecave', 2],
    T10: ['glacier_helix', 'icecave', 3], T11: ['grand_volt', 'finale', 4],
  };
  assert.deepEqual(Object.keys(SLOT_MAP), Object.keys(want));
  for (const [slot, [trackId, venueId, lanes]] of Object.entries(want)) {
    assert.deepEqual(SLOT_MAP[slot], { trackId, venueId, lanes });
    const def = LAYOUTS[trackId];
    assert.equal(def.slot, slot);
    assert.equal(def.layout, Number(slot.slice(1)));
    assert.ok(VENUES.includes(def.venue));
    assert.equal(getTrack(trackId).slot, slot);
  }
  assert.deepEqual(resolveSlot('T6R'), { slot: 'T6', trackId: 'skyline_sweep', venueId: 'rooftop', lanes: 4, reverse: true, mirror: false });
  for (const key of ['T2R', 'T4R', 'T6R', 'T8R', 'T9R', 'T10R']) assert.equal(compileSlot(key).variant.reverse, true);
  assert.throws(() => resolveSlot('T12'));
});

test('layouts 4 … 11 match their concepts (01 §11)', () => {
  const target = { bonus_round: 620, fire_escape: 1000, skyline_sweep: 1150, dry_wash: 1150, twin_mesa: 1250, cold_snap: 1050, glacier_helix: 1500, grand_volt: 1750 };
  for (const [id, len] of Object.entries(target)) {
    const t = getTrack(id);
    assert.ok(Math.abs(t.L / len - 1) <= 0.05, `${id} length ${t.L.toFixed(1)} vs target ${len}`);
    assert.ok(t.L / t.zones.length <= 420, `${id}: ${t.zones.length} zones on ${t.L.toFixed(0)} m`);
  }
  const haz = (t, type) => t.hazards.filter((h) => h.type === type);
  const feats = (t, type) => t.features.filter((f) => f.type === type);
  const has = (t, fn) => t.corners.some(fn);

  const t4 = getTrack('bonus_round');
  assert.deepEqual(t4.corners.map((c) => [c.angle, c.rMin]), [[150, 14], [90, 40], [120, 24]]);
  assert.equal(t4.zones.length, 3);
  assert.deepEqual(feats(t4, 'charge').map((f) => [f.lane, f.s1 - f.s0]), [[2, 50]]);

  const t5 = getTrack('fire_escape');
  assert.deepEqual(t5.corners.filter((c) => c.angle === 180).map((c) => c.rMin), [12, 14]);
  near(t5.zMax, 5, 1e-9);
  assert.equal(haz(t5, 'crest').length, 1);
  const crestCorner = t5.corners[cornerAt(t5, haz(t5, 'crest')[0].s1)];
  assert.deepEqual([crestCorner.rMin, crestCorner.dir], [20, -1]);
  assert.ok(Math.min(...t5.kVert) < -0.0085 && Math.min(...t5.kVert) > -0.0095);
  assert.equal(feats(t5, 'slick').length, 1);
  assert.equal(feats(t5, 'charge').length, 1);

  const t6 = getTrack('skyline_sweep');
  assert.equal(t6.lanes, 4);
  assert.equal(t6.zones.length, 5);
  assert.deepEqual(t6.corners.filter((c) => c.bank).map((c) => c.bank).sort(), [15, 20]);
  assert.ok(t6.pieces.some((p) => p.t === 'S' && p.len >= 300));
  assert.ok(has(t6, (c) => c.angle === 180 && c.rMin === 14));
  assert.deepEqual(feats(t6, 'charge').map((f) => f.lane).sort(), [0, 3]);

  const t7 = getTrack('dry_wash');
  near(t7.zMax - t7.zMin, 8, 1e-9);
  assert.equal(haz(t7, 'crest').length, 3);
  const hp = t7.corners.find((c) => c.angle === 180);
  assert.ok(sampleAt(t7, 0.5 * (hp.s0 + hp.s1)).kVert > 0.004 && sampleAt(t7, hp.s0 + 2).kVert > 0, 'the hairpin sits in a dip');
  assert.equal(feats(t7, 'slick').length, 1);

  const t8 = getTrack('twin_mesa');
  assert.equal(t8.bridges.length, 2);
  for (const b of t8.bridges) near(b.clearance, 6, 1e-6);
  assert.equal(haz(t8, 'pinch').length, 1);
  assert.equal(haz(t8, 'pinch')[0].lane, 1);
  near(haz(t8, 'pinch')[0].s1 - haz(t8, 'pinch')[0].s0, 30, 1.01);
  assert.equal(feats(t8, 'charge').length, 2);
  assert.equal(t8.turning, 1);

  const t9 = getTrack('cold_snap');
  assert.deepEqual([t9.lanes, t9.trackGrip, t9.zones.length], [2, 0.9, 4]);
  assert.deepEqual(feats(t9, 'slick').sort((a, b) => a.s0 - b.s0).map((f) => f.lane), [1, 0, 1, 0, 1]);
  near(feats(t9, 'tunnel')[0].s1 - feats(t9, 'tunnel')[0].s0, 200, 1e-9);
  assert.equal(haz(t9, 'pinch').length, 0);

  const t10 = getTrack('glacier_helix');
  assert.deepEqual([t10.turning, t10.trackGrip], [2, 0.9]);
  const helix = t10.corners.find((c) => c.angle === 540);
  assert.deepEqual([helix.rMin, helix.bank], [40, 10]);
  assert.equal(t10.pieces.filter((p) => p.t === 'C' && p.a === 270 && p.r === 40).length, 2);
  assert.ok(t10.bridges.length >= 1 && Math.min(...t10.bridges.map((b) => b.clearance)) >= 6, 'passes at least 6 m above itself');
  assert.equal(t10.corners.filter((c) => c.angle === 60 && c.rMin === 20).length, 2); // two bus-stops
  assert.deepEqual([feats(t10, 'slick').length, feats(t10, 'charge').length], [1, 2]);

  const t11 = getTrack('grand_volt');
  assert.equal(t11.lanes, 4);
  assert.equal(t11.bridges.length, 1);
  assert.ok(has(t11, (c) => c.rMin === 60 && c.bank === 25));
  assert.ok(has(t11, (c) => c.rMin === 24 && c.bank === -8));
  assert.ok(has(t11, (c) => c.angle === 60 && c.rMin === 20));
  assert.equal(haz(t11, 'pinch').length, 1);
  assert.equal(haz(t11, 'crest').length, 1);
  assert.equal(t11.corners[cornerAt(t11, haz(t11, 'crest')[0].s0)].angle, 180);
  near(t11.pieces[0].len + t11.pieces[t11.pieces.length - 1].len, 340, 1e-9);
  assert.equal(feats(t11, 'charge').length, 3);
  assert.ok(feats(t11, 'charge').reduce((s, f) => s + f.s1 - f.s0, 0) <= 150);
});

// ---- generator (01 §12, acceptance #16 / #17) -------------------------------------------------------------------

test('generator: 300 seeds across tiers compile, close, keep clearance, have ≥ 2 zones', () => {
  const tops = [46, 56.6, 67.3, 72.2, 82.4, 64, 88];
  let fig8 = 0;
  let total = 0;
  for (let tier = 1; tier <= 10; tier++) {
    for (let k = 0; k < 30; k++) {
      const spec = { seed: (tier * 7919 + k * 104729 + 12345) >>> 0, tier, vTopRef: tops[(k + tier) % tops.length] };
      if (k % 10 === 9) spec.lanes = 2 + (k % 3);
      const def = generateTrackDef(spec);
      const t = compileTrack(def); // throws on any V1 … V9 failure, including V8 self-clearance
      assert.ok(closure(t) < 1e-9, `${JSON.stringify(spec)} closure ${closure(t)}`);
      assert.ok(t.zones.length >= 2);
      assert.ok(t.L >= 500 && t.L <= 2200);
      assert.ok(t.pieces[0].len >= 45 && t.pieces[t.pieces.length - 1].len === 50);
      assert.equal(def.zones, 'auto');
      assert.equal(def.gen.version, GENERATOR_VERSION);
      if (spec.lanes) assert.equal(t.lanes, spec.lanes);
      if (def.gen.fig8) {
        fig8++;
        assert.equal(t.turning, 0);
        assert.ok(t.bridges.length >= 1 && t.bridges[0].clearance >= 5.9);
      } else {
        assert.equal(Math.abs(t.turning), 1);
        assert.equal(t.bridges.length, 0);
      }
      total++;
    }
  }
  assert.equal(total, 300);
  assert.ok(fig8 > 40 && fig8 < 160, `figure-8 share ${fig8}/300`);
});

test('generator is deterministic; GENERATOR_VERSION guards the output', () => {
  const specs = [
    [{ seed: 1, tier: 1, vTopRef: 46 }, 39556057],
    [{ seed: 20261209, tier: 5, vTopRef: 56.6 }, 4077122846],
    [{ seed: 4000000000, tier: 10, vTopRef: 82.4 }, 576102841],
    [{ seed: 77, tier: 7, vTopRef: 67.3, lanes: 2 }, 2393910113],
  ];
  for (const [spec, golden] of specs) {
    const a = JSON.stringify(generateTrackDef(spec));
    const b = JSON.stringify(generateTrackDef({ ...spec }));
    assert.equal(a, b);
    // If this fails the generator's output changed: raise GENERATOR_VERSION and update the numbers.
    assert.equal(hash32(a), golden, `generator output changed for ${JSON.stringify(spec)}`);
  }
  assert.notEqual(JSON.stringify(generateTrackDef({ seed: 1, tier: 1, vTopRef: 46 })), JSON.stringify(generateTrackDef({ seed: 2, tier: 1, vTopRef: 46 })));
  assert.equal(GENERATOR_VERSION, 1);
  assert.throws(() => generateTrackDef({ seed: 1, tier: 3 }));
  // The caller applies venue and grip before compiling (03 §3.4).
  const def = generateTrackDef({ seed: 5, tier: 6, vTopRef: 64 });
  def.venue = 'icecave';
  def.trackGrip = 0.9;
  const t = compileTrack(def);
  assert.deepEqual([t.venue, t.trackGrip], ['icecave', 0.9]);
});

test('compiled tables are bit-stable (regression guard for sim, AI and ghosts)', () => {
  const tableHash = (t) => {
    let h = 0x811c9dc5;
    const f = new Float64Array(1);
    const b = new Uint8Array(f.buffer);
    for (const arr of [t.x, t.y, t.z, t.heading, t.kGeom, t.kPhys, t.tanBank, t.grade, t.kVert]) {
      for (let i = 0; i < arr.length; i++) {
        f[0] = arr[i];
        for (let k = 0; k < 8; k++) { h ^= b[k]; h = Math.imul(h, 0x01000193); }
      }
    }
    return h >>> 0;
  };
  // If one of these fails the compiler's output changed: every reference lap and ghost is stale. Update on purpose only.
  assert.equal(tableHash(getTrack('lamp_loop')), 3662352656);
  assert.equal(tableHash(getTrack('coin_op_crossover')), 4068470879);
  assert.equal(tableHash(compileTrack(getTrackDef('lamp_loop'))), tableHash(getTrack('lamp_loop')));
});
