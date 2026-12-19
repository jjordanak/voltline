// Pure track geometry of the render core (src/render/geom/trackGeom.js, trackFurniture.js, ribbon.js),
// the camera rig (cameras.js) and the preview's stand-in race (debug.js). No browser needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUT_LIST, getTrack, zoneAt } from '../../src/core/track/index.js';
import { buildTrackGeometry, trackDims, TRACK_GEOM, FEATURE_CODE } from '../../src/render/geom/trackGeom.js';
import { createMeshBuilder, smoothCircular, inRange, rangeDistance, hexToLinear } from '../../src/render/geom/ribbon.js';
import { SIGN } from '../../src/render/geom/trackFurniture.js';
import { createFakeRace, parseFlags } from '../../src/render/debug.js';

const built = new Map();
const geomOf = (id) => {
  if (!built.has(id)) built.set(id, buildTrackGeometry(getTrack(id)));
  return built.get(id);
};
const finite = (arr) => { for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false; return true; };

// Every triangle's geometric normal must agree with its vertex normals (so back-face culling shows the right side).
function windingErrors(mesh) {
  const { positions: p, normals: n, indices: ix } = mesh;
  let bad = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3; const b = ix[t + 1] * 3; const c = ix[t + 2] * 3;
    const ux = p[b] - p[a]; const uy = p[b + 1] - p[a + 1]; const uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a]; const vy = p[c + 1] - p[a + 1]; const vz = p[c + 2] - p[a + 2];
    const gx = uy * vz - uz * vy; const gy = uz * vx - ux * vz; const gz = ux * vy - uy * vx;
    const len = Math.hypot(gx, gy, gz);
    if (len < 1e-9) continue; // degenerate (zero-height lip segments)
    const dot = (gx * (n[a] + n[b] + n[c]) + gy * (n[a + 1] + n[b + 1] + n[c + 1]) + gz * (n[a + 2] + n[b + 2] + n[c + 2])) / (3 * len);
    if (dot < 0.2) bad++;
  }
  return bad;
}

test('every shipped layout builds within the budgets of 04 §4.2 and §4.10', () => {
  let maxMs = 0;
  for (const d of LAYOUT_LIST) {
    const track = getTrack(d.id);
    const t0 = performance.now();
    const g = buildTrackGeometry(track);
    maxMs = Math.max(maxMs, performance.now() - t0);
    built.set(d.id, g);
    assert.ok(g.sections <= TRACK_GEOM.MAX_SECTIONS, `${d.id}: ${g.sections} sections`);
    assert.ok(g.triangles.total <= 42000, `${d.id}: ${g.triangles.total} triangles`);
    for (const part of [g.road, g.body, g.neon, g.ground]) {
      assert.ok(finite(part.positions), `${d.id}: positions finite`);
      let maxIndex = 0;
      for (const i of part.indices) if (i > maxIndex) maxIndex = i;
      assert.ok(maxIndex < part.vertexCount, `${d.id}: indices in range`);
    }
    assert.ok(finite(g.tex.data));
    assert.equal(g.tex.data.length, g.tex.width * g.tex.height * 4);
    assert.equal(g.tex.rows, track.lanes + 2);
  }
  assert.ok(maxMs < 400, `slowest build ${maxMs.toFixed(1)} ms (Node, cold)`);
});

test('the road ribbon closes, faces up and carries (d, s) in its uvs', () => {
  for (const id of ['lamp_loop', 'coin_op_crossover', 'glacier_helix']) {
    const track = getTrack(id);
    const g = geomOf(id);
    const r = g.road;
    const m = r.columns;
    const last = (g.sections - 1) * m;
    for (let k = 0; k < 3 * m; k++) assert.ok(Math.abs(r.positions[k] - r.positions[last * 3 + k]) < 1e-3, `${id}: loop closes`);
    assert.equal(r.uvs[1], 0);
    assert.ok(Math.abs(r.uvs[last * 2 + 1] - track.L) < 1e-3, 'last cross-section has s = L');
    assert.equal(r.uvs[0], g.dims.WR);
    assert.ok(Math.abs(r.uvs[(m - 1) * 2] + g.dims.WR) < 1e-6);
    // R1-RENDER-07: every rail (lane centre) and divider / lane edge is a vertex column, so it lies on mesh edges
    // and cannot jog at the triangles' diagonals.
    const colD = Array.from({ length: m }, (_, c) => r.uvs[c * 2]);
    for (let k = 0; k <= 2 * track.lanes; k++) {
      const d = ((track.lanes - 1) / 2 - k / 2 + 0.5) * 3;
      assert.ok(colD.some((x) => Math.abs(x - d) < 1e-5), `${id}: a column at d = ${d}`);
    }
    assert.equal(r.triangles, (g.sections - 1) * (m - 1) * 2);
    for (let v = 0; v < r.vertexCount; v++) assert.ok(r.normals[v * 3 + 1] > 0.85, 'normal points up (bank ≤ 30°)');
    assert.equal(windingErrors(r), 0, `${id}: road winding`);
    // Stations increase and no gap exceeds the 8 m rule (+ one sample).
    for (let j = 1; j < g.sections; j++) {
      const ds = g.frames.s[j] - g.frames.s[j - 1];
      assert.ok(ds > 0 && ds <= 8 + track.ds + 1e-6, `${id}: section gap ${ds}`);
    }
  }
});

test('body and neon triangles are wound to match their normals', () => {
  for (const id of ['lamp_loop', 'twin_mesa', 'grand_volt']) {
    const g = geomOf(id);
    assert.equal(windingErrors(g.body), 0, `${id}: body`);
    assert.equal(windingErrors(g.neon), 0, `${id}: neon`);
  }
});

test('the ground lies below every deck edge, banked corners included', () => {
  for (const d of LAYOUT_LIST) {
    const track = getTrack(d.id);
    const dims = trackDims(track);
    for (let i = 0; i < track.N; i++) {
      const lowEdge = track.z[i] - dims.WB * Math.abs(track.tanBank[i]);
      assert.ok(lowEdge - dims.groundY >= TRACK_GEOM.GROUND_DROP - 1e-9, `${d.id} sample ${i}`);
    }
    const g = geomOf(d.id);
    // Nothing of the body mesh pokes through the ground (plinth walls stop at it).
    let minY = Infinity;
    for (let v = 1; v < g.body.positions.length; v += 3) if (g.body.positions[v] < minY) minY = g.body.positions[v];
    assert.ok(minY >= dims.groundY - 0.06, `${d.id}: body min y ${minY} vs ground ${dims.groundY}`);
  }
});

test('barriers are tall on the outside of corners and on raised decks, a lip elsewhere', () => {
  const track = getTrack('lamp_loop');
  const g = geomOf('lamp_loop');
  const hairpin = track.corners.find((c) => c.severity === 5);
  const i = Math.round(hairpin.sApex / track.ds);
  const outside = hairpin.dir > 0 ? g.prof.hbR : g.prof.hbL;
  const inside = hairpin.dir > 0 ? g.prof.hbL : g.prof.hbR;
  assert.ok(Math.abs(outside[i] - TRACK_GEOM.HB_HIGH) < 1e-6);
  assert.ok(Math.abs(inside[i] - TRACK_GEOM.HB_LOW) < 1e-6);
  assert.ok(Math.abs(g.prof.hbL[40] - TRACK_GEOM.HB_LOW) < 1e-6 && Math.abs(g.prof.hbR[40] - TRACK_GEOM.HB_LOW) < 1e-6, 'start straight');
  const bridge = getTrack('coin_op_crossover');
  const gb = geomOf('coin_op_crossover');
  const up = Math.round(((bridge.bridges[0].upper[0] + bridge.bridges[0].upper[1]) / 2) / bridge.ds);
  assert.ok(gb.prof.hbL[up] > 0.5 && gb.prof.hbR[up] > 0.5, 'both walls tall on the bridge');
  assert.ok(Math.abs(gb.prof.td[up] - TRACK_GEOM.TD_BRIDGE) < 1e-6, 'girder depth on the bridge');
  assert.equal(gb.prof.skirt[up], 0, 'open deck on the bridge');
  const low = Math.round(((bridge.bridges[0].lower[0] + bridge.bridges[0].lower[1]) / 2) / bridge.ds);
  assert.ok(Math.abs(gb.prof.shade[low] - 0.55) < 1e-6, 'under-bridge shade');
  assert.ok(gb.supports.length > 4, 'the ramps and the bridge stand on supports');
  assert.equal(geomOf('bonus_round').supports.length, 0, 'a flat track needs none');
});

test('the data texture matches the sim tables (zones, strips, slicks, grid, kerbs)', () => {
  for (const id of ['sawhorse', 'cold_snap', 'grand_volt']) {
    const track = getTrack(id);
    const g = geomOf(id);
    const { data, width, rows } = g.tex;
    const at = (i, row) => (((Math.floor(i / width) * rows + row) * width) + (i % width)) * 4;
    for (let i = 0; i < track.N; i++) {
      const mid = (i + 0.5) * track.ds;
      const z = zoneAt(track, mid);
      const o = at(i, track.lanes);
      if (z >= 0) {
        assert.equal(data[o], 1, `${id}: zone flag at ${i}`);
        assert.ok(data[o + 1] <= mid && data[o + 2] >= mid, 'zone stations bracket the cell');
      }
      for (let lane = 0; lane < track.lanes; lane++) {
        const code = data[at(i, lane)];
        if (track.strip[lane][i]) assert.equal(code, FEATURE_CODE.charge, `${id}: strip lane ${lane} cell ${i}`);
        if (track.surf[lane][i] < 1) assert.equal(code, FEATURE_CODE.slick, `${id}: slick lane ${lane} cell ${i}`);
      }
    }
    track.grid.forEach((slot, k) => {
      const s = ((slot.s % track.L) + track.L) % track.L;
      const o = at(Math.floor(s / track.ds), slot.lane);
      assert.equal(data[o], FEATURE_CODE.grid);
      assert.equal(data[o + 3], k, 'grid slot number');
      assert.ok(Math.abs(data[o + 1] - (s - 2.3)) < 1e-3 && Math.abs(data[o + 2] - (s + 2.3)) < 1e-3);
    });
    // Kerb on the inside of the tightest corner, at its apex.
    const c = track.corners.reduce((a, b) => (b.severity > a.severity ? b : a));
    const edge = at(Math.round(c.sApex / track.ds) % track.N, track.lanes + 1);
    assert.equal(data[edge + (c.dir > 0 ? 0 : 1)], 1, `${id}: inside kerb`);
    assert.equal(data[edge + 2], c.severity, 'severity');
  }
});

test('furniture: gantry, signs and girder lights', () => {
  const track = getTrack('coin_op_crossover');
  const g = geomOf('coin_op_crossover');
  assert.equal(g.gantry.lamps.length, 24);
  assert.deepEqual([...new Set(g.gantry.lamps.map((l) => l.pod))].sort(), [0, 1, 2]);
  // The beam clears the highest chase camera (portrait, 4 lanes: 8.0 m + shake).
  assert.ok(g.gantry.board.centre[1] - g.gantry.board.h / 2 - g.gantry.roadY > 8.6);
  const kinds = new Set(g.signs.map((s) => s.type));
  assert.ok(kinds.has(SIGN.chevron) && kinds.has(SIGN.zoneOpen) && kinds.has(SIGN.zoneClose));
  for (const s of g.signs) assert.ok(Number.isFinite(s.x + s.y + s.z + s.yaw) && s.color.every(Number.isFinite));
  const boards = g.signs.filter((s) => s.type === SIGN.chevron).length;
  const expected = track.corners.filter((c) => c.severity >= 2).reduce((n, c) => n + Math.min(8, Math.max(2, Math.round(c.angle / 15))), 0);
  assert.equal(boards, expected, 'chevron boards per 04 §4.7');
  assert.ok(g.triangles.furnitureNeon > 0 && g.triangles.furnitureBody > 0);
  assert.ok(geomOf('dry_wash').signs.some((s) => s.type === SIGN.crest), 'crest signs on a track with crests');
});

test('ribbon helpers', () => {
  const b = createMeshBuilder();
  b.box([0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], 1, 2, 3, [1, 1, 1]);
  const m = b.finish();
  assert.equal(m.triangles, 12);
  assert.equal(windingErrors(m), 0);
  // Outward: every vertex normal points away from the centre.
  for (let v = 0; v < m.vertexCount; v++) {
    const dot = m.positions[v * 3] * m.normals[v * 3] + m.positions[v * 3 + 1] * m.normals[v * 3 + 1] + m.positions[v * 3 + 2] * m.normals[v * 3 + 2];
    assert.ok(dot > 0);
  }
  const p = createMeshBuilder();
  p.prism(0, 0, 0, 5, 1, 0.5, 6, 0.3, [1, 1, 1], true);
  const pm = p.finish();
  assert.equal(pm.triangles, 6 * 2 + 6);
  assert.equal(windingErrors(pm), 0);
  assert.deepEqual(Array.from(smoothCircular(new Float32Array([3, 0, 0, 0, 0, 0]), 1)).map((x) => +x.toFixed(3)), [1, 1, 0, 0, 0, 1]);
  assert.ok(inRange(5, 90, 10, 100) && inRange(95, 90, 10, 100) && !inRange(50, 90, 10, 100));
  assert.equal(rangeDistance(20, 90, 10, 100), 10);
  assert.equal(rangeDistance(85, 90, 10, 100), 5);
  const c = hexToLinear('#FFFFFF', 2);
  assert.ok(Math.abs(c[0] - 2) < 1e-9 && Math.abs(hexToLinear('#808080')[1] - 0.2158) < 1e-3);
});

test('preview helpers: flags and the stand-in race produce 01 §15.3 snapshots', () => {
  const f = parseFlags('?track=T3&reverse=1&cam=far&s=120&cars=4&q=low');
  assert.deepEqual([f.track, f.reverse, f.cam, f.s, f.cars, f.q], ['T3', true, 'far', 120, 4, 'low']);
  assert.equal(parseFlags('?cam=nonsense').cam, 'chase');
  const track = getTrack('lamp_loop');
  const race = createFakeRace(track, { cars: 6 });
  race.place(300);
  race.time = 0;
  const a = race.snapshot();
  for (let i = 0; i < 240; i++) race.step(1 / 120);
  const b = race.snapshot();
  assert.equal(b.cars.length, 6);
  assert.notEqual(a, b);
  assert.ok(b.time > a.time);
  for (const c of b.cars) {
    for (const k of ['p', 's', 'd', 'v', 'aLong', 'rho', 'edge', 'over', 'stab', 'phi', 'brakeLvl', 'motor', 'load', 'cu']) {
      assert.ok(Number.isFinite(c[k]), `${c.id}.${k}`);
    }
    assert.ok(c.s >= 0 && c.s < track.L && c.v > 5 && c.v <= race.vTop + 1e-9);
    assert.ok(c.rho < 1.15, `fake cars stay near the limit (rho ${c.rho})`);
    assert.equal(typeof c.lc.state, 'string');
  }
  assert.ok(b.cars[0].p > a.cars[0].p + 30, 'the cars move');
});
