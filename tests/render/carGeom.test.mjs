// Car and wheel geometry builders (src/render/geom/carGeom.js, carDefs.js, wheelGeom.js) against 04 §5:
// budgets, the 4.0 × 1.8 m box, outward winding of every part type, light groups, atlas UVs, distinct silhouettes.
// Pure Node: no Three.js, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCarGeometry, subdivideRows, sectionAt, carProfile, lightPositions, partVolume, atlasPixel, swatchPixel,
  ATLAS, SWATCHES } from '../../src/render/geom/carGeom.js';
import { CAR_DEFS, CAR_DEF_IDS, getCarDef } from '../../src/render/geom/carDefs.js';
import { buildWheelGeometry, WHEEL_UV_SCALE, WHEEL_TYRE_UV_RADIUS } from '../../src/render/geom/wheelGeom.js';

const ROSTER = ['nib', 'thimble', 'ratchet', 'skitter', 'filament', 'anvil', 'glint', 'cathode', 'arclight', 'nullpoint'];
const built = {};
for (const id of CAR_DEF_IDS) built[id] = { 0: buildCarGeometry(CAR_DEFS[id], { lod: 0 }), 1: buildCarGeometry(CAR_DEFS[id], { lod: 1 }) };

/** Signed volume of an indexed triangle list (positive when closed and wound outward). */
function signedVolume(g) {
  const P = g.positions;
  const I = g.indices;
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3;
    const b = I[t + 1] * 3;
    const c = I[t + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1])
      - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c])
      + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

/** Index of the swatch cell a UV falls in, −1 for the projection regions. */
function swatchOf(u, v) {
  const px = u * 512;
  const py = (1 - v) * 512;
  if (py < ATLAS.swatch[1] || px < ATLAS.swatch[0]) return -1;
  return Math.floor((px - ATLAS.swatch[0]) / ATLAS.swatchW);
}

/** Triangles of a geometry per swatch name (and `proj` for faces with projection UVs). */
function trianglesByMaterial(g) {
  const out = { proj: 0 };
  for (const s of SWATCHES) out[s] = 0;
  for (let t = 0; t < g.indices.length; t += 3) {
    const i = g.indices[t];
    const k = swatchOf(g.uvs[i * 2], g.uvs[i * 2 + 1]);
    if (k < 0) out.proj++; else out[SWATCHES[k]]++;
  }
  return out;
}

const only = (part) => buildCarGeometry({ id: 'probe', lofts: [], parts: [part] });

test('the roster is the ten cars of 02 §3.2, in order, with class and wheel data', () => {
  assert.deepEqual(CAR_DEF_IDS, ROSTER);
  const classes = { nib: 'C', thimble: 'C', ratchet: 'C', skitter: 'B', filament: 'B', anvil: 'B', glint: 'A', cathode: 'A', arclight: 'S', nullpoint: 'S' };
  for (const id of ROSTER) {
    const d = CAR_DEFS[id];
    assert.equal(d.id, id);
    assert.equal(d.classId, classes[id]);
    assert.ok(d.lofts.length >= 1 && d.parts.length >= 4, `${id} has lofts and parts`);
    for (const key of ['front', 'rear']) {
      const a = d.wheels[key];
      assert.ok(a.r >= 0.25 && a.r <= 0.40 && a.width >= 0.2 && a.width <= 0.4, `${id} ${key} wheel size`);
      assert.ok(a.track / 2 + a.width / 2 <= 0.915, `${id} ${key} wheel inside the 1.8 m box`);
      assert.ok(Math.abs(a.x) > 0.9 && Math.abs(a.x) < 1.4, `${id} ${key} axle position`);
    }
    assert.ok(d.wheels.front.x > 0 && d.wheels.rear.x < 0);
  }
  assert.equal(getCarDef('no_such_car'), CAR_DEFS.nib, 'unknown ids fall back to the Nib');
});

test('every car, both LODs: valid typed arrays, unit normals, UVs in the atlas, no degenerate triangles', () => {
  for (const id of ROSTER) {
    for (const lod of [0, 1]) {
      const g = built[id][lod];
      const tag = `${id} lod${lod}`;
      assert.ok(g.positions instanceof Float32Array && g.normals instanceof Float32Array && g.uvs instanceof Float32Array, tag);
      assert.ok(g.indices instanceof Uint16Array, tag);
      assert.equal(g.positions.length, g.vertices * 3, tag);
      assert.equal(g.normals.length, g.vertices * 3, tag);
      assert.equal(g.uvs.length, g.vertices * 2, tag);
      assert.equal(g.indices.length, g.triangles * 3, tag);
      assert.ok(g.vertices < 65536, `${tag} fits 16-bit indices`);
      for (const v of g.positions) assert.ok(Number.isFinite(v), `${tag} finite positions`);
      for (let i = 0; i < g.vertices; i++) {
        const n = Math.hypot(g.normals[i * 3], g.normals[i * 3 + 1], g.normals[i * 3 + 2]);
        assert.ok(Math.abs(n - 1) < 1e-3, `${tag} unit normal at ${i} (${n})`);
        const u = g.uvs[i * 2];
        const v = g.uvs[i * 2 + 1];
        assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1, `${tag} uv in range at ${i} (${u}, ${v})`);
      }
      let bad = 0;
      for (let t = 0; t < g.indices.length; t += 3) {
        const [a, b, c] = [g.indices[t], g.indices[t + 1], g.indices[t + 2]];
        assert.ok(a < g.vertices && b < g.vertices && c < g.vertices, `${tag} index range`);
        const P = g.positions;
        const ux = P[b * 3] - P[a * 3]; const uy = P[b * 3 + 1] - P[a * 3 + 1]; const uz = P[b * 3 + 2] - P[a * 3 + 2];
        const vx = P[c * 3] - P[a * 3]; const vy = P[c * 3 + 1] - P[a * 3 + 1]; const vz = P[c * 3 + 2] - P[a * 3 + 2];
        const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        assert.ok(len > 1e-9, `${tag} triangle ${t / 3} has area`);
        // The shading normal of each corner is on the same side as the geometric normal.
        for (const i of [a, b, c]) {
          if (nx * g.normals[i * 3] + ny * g.normals[i * 3 + 1] + nz * g.normals[i * 3 + 2] <= 0) bad++;
        }
      }
      assert.equal(bad, 0, `${tag} shading normals agree with the winding`);
    }
  }
});

test('budgets (04 §5.1): LOD0 ≤ 1,500 triangles, LOD1 ≤ 450, LOD1 well under LOD0', () => {
  for (const id of ROSTER) {
    const t0 = built[id][0].triangles;
    const t1 = built[id][1].triangles;
    assert.ok(t0 <= 1500, `${id} LOD0 ${t0}`);
    assert.ok(t0 >= 600, `${id} LOD0 ${t0} is not a box`);
    assert.ok(t1 <= 450, `${id} LOD1 ${t1}`);
    assert.ok(t1 < t0 * 0.5, `${id} LOD1 ${t1} vs LOD0 ${t0}`);
  }
});

test('every car fills the 4.0 × 1.8 m contact box, stands on the road and is mirror-symmetric', () => {
  for (const id of ROSTER) {
    const { min, max } = built[id][0].bounds;
    assert.ok(min[0] <= -1.99 && min[0] >= -2.06, `${id} tail at ${min[0]}`);
    assert.ok(max[0] >= 1.99 && max[0] <= 2.06, `${id} nose at ${max[0]}`);
    assert.ok(max[2] <= 0.925 && max[2] >= 0.85, `${id} half width ${max[2]}`);
    assert.ok(Math.abs(max[2] + min[2]) < 1e-6, `${id} symmetric in z`);
    assert.ok(min[1] >= 0 && min[1] < 0.36, `${id} underside at ${min[1]}`);
    assert.ok(max[1] >= 1.0 && max[1] <= 1.7, `${id} height ${max[1]} (atlas side view covers 1.7 m)`);
    // LOD1 keeps the silhouette.
    const b1 = built[id][1].bounds;
    assert.ok(Math.abs(b1.max[1] - max[1]) < 0.12 && Math.abs(b1.max[0] - max[0]) < 0.1 && Math.abs(b1.min[0] - min[0]) < 0.1, `${id} LOD1 bounds`);
  }
});

test('builds are deterministic', () => {
  for (const id of ROSTER) {
    const again = buildCarGeometry(CAR_DEFS[id], { lod: 0 });
    assert.deepEqual(again.positions, built[id][0].positions, id);
    assert.deepEqual(again.indices, built[id][0].indices, id);
    assert.deepEqual(again.uvs, built[id][0].uvs, id);
  }
});

test('the hulls are closed and wound outward (positive volume of each loft on its own)', () => {
  for (const id of ROSTER) {
    const def = CAR_DEFS[id];
    def.lofts.forEach((loft, i) => {
      const g = buildCarGeometry({ ...def, lofts: [loft], parts: [] }, { lod: 0 });
      const v = signedVolume(g);
      assert.ok(v > (i === 0 ? 0.5 : 0.05), `${id} loft ${i} volume ${v.toFixed(3)} m³`);
      const g1 = buildCarGeometry({ ...def, lofts: [loft], parts: [] }, { lod: 1 });
      assert.ok(signedVolume(g1) > (i === 0 ? 0.5 : 0.05), `${id} loft ${i} LOD1 volume`);
    });
  }
});

test('part vocabulary (04 §5.3): triangle counts and outward winding, also mirrored and rotated', () => {
  const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
  const box = { t: 'box', c: [0.3, 0.5, 0.2], s: [0.6, 0.2, 0.4], mat: 'paint' };
  let g = only(box);
  assert.equal(g.triangles, 12);
  near(signedVolume(g), 0.048, 1e-6, 'box volume');
  near(signedVolume(only({ ...box, rot: [20, 30, 40] })), 0.048, 1e-6, 'rotated box');
  g = only({ ...box, mirror: true });
  assert.equal(g.triangles, 24);
  near(signedVolume(g), 0.096, 1e-6, 'mirrored box');
  for (const dir of ['+x', '-x']) {
    g = only({ t: 'wedge', c: [0, 0.5, 0.3], s: [0.6, 0.2, 0.4], dir, mat: 'trim', mirror: true });
    assert.equal(g.triangles, 16, `wedge ${dir}`);
    near(signedVolume(g), 0.048, 1e-6, `wedge ${dir} volume (two halves of a box)`);
    // The top falls to nothing at the `dir` end: the highest vertices are all at the other end.
    let hi = -Infinity;
    for (let i = 0; i < g.vertices; i++) hi = Math.max(hi, g.positions[i * 3 + 1]);
    for (let i = 0; i < g.vertices; i++) {
      if (g.positions[i * 3 + 1] > hi - 1e-6) assert.ok(g.positions[i * 3] * (dir === '+x' ? -1 : 1) > 0, `wedge ${dir} high end`);
    }
  }
  for (const axis of ['x', 'y', 'z']) {
    g = only({ t: 'cyl', c: [0, 0.5, 0], r: 0.2, len: 0.5, axis, mat: 'chrome' });
    assert.equal(g.triangles, 40, `cyl ${axis}`);
    near(signedVolume(g), 5 * 0.2 * 0.2 * Math.sin(Math.PI / 5) * 0.5, 1e-6, `cyl ${axis} volume`);
    const k = { x: 0, y: 1, z: 2 }[axis];
    near(g.bounds.max[k] - g.bounds.min[k], 0.5, 1e-6, `cyl ${axis} length along its axis`);
  }
  g = only({ t: 'sph', c: [0, 0.5, 0], rad: [0.5, 0.3, 0.2], mat: 'paint' });
  assert.equal(g.triangles, 100);
  const ell = 4 / 3 * Math.PI * 0.5 * 0.3 * 0.2;
  assert.ok(signedVolume(g) > 0.8 * ell && signedVolume(g) < ell, `sph volume ${signedVolume(g)} of ${ell}`);
  g = only({ t: 'sph', c: [0, 0.5, 0.3], rad: [0.5, 0.3, 0.2], mat: 'paint', latMin: 0, mirror: true });
  assert.ok(g.bounds.min[1] >= 0.5 - 1e-6, 'a dome stops at its equator');
  g = only({ t: 'torus', c: [0, 0.8, 0], R: 0.36, r: 0.035, mat: 'strip' });
  assert.equal(g.triangles, 240);
  const tor = 2 * Math.PI * Math.PI * 0.36 * 0.035 * 0.035;
  assert.ok(signedVolume(g) > 0.75 * tor && signedVolume(g) < tor, `torus volume ${signedVolume(g)} of ${tor}`);
  const thick = g.bounds.max[1] - g.bounds.min[1];
  assert.ok(thick > 0.06 && thick <= 0.0701, `a torus lies flat, axis up (${thick})`);
  near(g.bounds.max[0] - g.bounds.min[0], 2 * (0.36 + 0.035), 1e-6, 'torus diameter');
  for (const pts of [[[0, 0], [1, 0], [1, 0.5], [0, 0.5]], [[0, 0], [0, 0.5], [1, 0.5], [1, 0]]]) {
    g = only({ t: 'prism', pts, c: [0, 0, 0.4], thickness: 0.1, mat: 'paint2', mirror: true });
    assert.equal(g.triangles, 2 * (2 * 4 + 2 * 2), 'prism: 2n + 2(n − 2) per copy');
    near(signedVolume(g), 2 * 0.5 * 0.1, 1e-6, 'prism volume, either polygon winding');
  }
  g = only({ t: 'bar', a: [0, 0.2, 0.1], b: [0.3, 0.6, 0.5], thick: 0.03, mat: 'trim', mirror: true });
  near(signedVolume(g), 2 * Math.hypot(0.3, 0.4, 0.4) * 0.03 * 0.03, 1e-6, 'bar volume');
  for (const facing of ['+x', '-x']) {
    g = only({ t: 'disc', c: [0, 0.5, 0], r: 0.17, facing, mat: 'head' });
    assert.equal(g.triangles, 12);
    for (let i = 0; i < g.vertices; i++) near(g.normals[i * 3], facing === '+x' ? 1 : -1, 1e-6, `disc faces ${facing}`);
  }
  assert.throws(() => only({ t: 'box', c: [0, 0, 0], s: [1, 1, 1], mat: 'gold' }), /unknown part material/);
  assert.throws(() => only({ t: 'blob', c: [0, 0, 0], mat: 'paint' }), /unknown part type/);
  near(partVolume(box), 0.048, 1e-9, 'partVolume box');
});

test('every car has head, tail and strip light groups, glass where it has a cabin, and painted panels with livery UVs', () => {
  for (const id of ROSTER) {
    const m = trianglesByMaterial(built[id][0]);
    assert.ok(m.head >= 2, `${id} headlights (${m.head})`);
    assert.ok(m.tail >= 2, `${id} tail lights (${m.tail})`);
    assert.ok(m.strip >= 2, `${id} light strips (${m.strip})`);
    assert.ok(m.proj >= 200, `${id} painted panels (${m.proj})`);
    assert.ok(m.trim >= 10, `${id} trim (${m.trim})`);
    if (id !== 'arclight') assert.ok(m.glass >= 16, `${id} glass (${m.glass})`);
    // Light groups survive in LOD1 (holograms and reflections keep the signature).
    const m1 = trianglesByMaterial(built[id][1]);
    assert.ok(m1.head >= 2 && m1.tail >= 2 && m1.strip >= 2, `${id} LOD1 lights`);
    assert.ok(lightPositions(CAR_DEFS[id], 'head').length >= 1, `${id} head positions`);
    assert.ok(lightPositions(CAR_DEFS[id], 'tail').length >= 1, `${id} tail positions`);
    for (const p of lightPositions(CAR_DEFS[id], 'head')) assert.ok(p[0] > 0, `${id} headlights are at the front`);
    for (const p of lightPositions(CAR_DEFS[id], 'tail')) assert.ok(p[0] < -1.5, `${id} tail lights are at the back`);
  }
});

test('tail-light signatures differ (04 §5.4): the set of tail parts is unique per car', () => {
  const sig = (id) => CAR_DEFS[id].parts.filter((p) => p.mat === 'tail')
    .map((p) => `${p.t}:${(p.s || [p.r]).join('x')}@${p.c[1]},${Math.abs(p.c[2])}${p.mirror ? 'm' : ''}`).sort().join('|');
  const seen = new Map();
  for (const id of ROSTER) {
    const s = sig(id);
    assert.ok(!seen.has(s), `${id} shares a tail signature with ${seen.get(s)}`);
    seen.set(s, id);
  }
});

test('projection UVs land in the view the face looks at (04 §5.6)', () => {
  const g = built.anvil[0];
  const P = g.positions;
  let checked = 0;
  for (let t = 0; t < g.indices.length; t += 3) {
    const [a, b, c] = [g.indices[t], g.indices[t + 1], g.indices[t + 2]];
    if (swatchOf(g.uvs[a * 2], g.uvs[a * 2 + 1]) >= 0) continue;
    const ux = P[b * 3] - P[a * 3]; const uy = P[b * 3 + 1] - P[a * 3 + 1]; const uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3]; const vy = P[c * 3 + 1] - P[a * 3 + 1]; const vz = P[c * 3 + 2] - P[a * 3 + 2];
    let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    nx /= len; ny /= len; nz /= len;
    const view = ny >= 0.6 ? 'top' : Math.abs(nx) > Math.abs(nz) ? (nx > 0 ? 'front' : 'rear') : (nz < 0 ? 'left' : 'right');
    for (const i of [a, b, c]) {
      const want = view === 'top' ? atlasPixel('top', P[i * 3], P[i * 3 + 2])
        : view === 'left' || view === 'right' ? atlasPixel(view, P[i * 3], P[i * 3 + 1]) : atlasPixel(view, P[i * 3 + 2], P[i * 3 + 1]);
      assert.ok(Math.abs(g.uvs[i * 2] * 512 - want[0]) < 0.1 && Math.abs((1 - g.uvs[i * 2 + 1]) * 512 - want[1]) < 0.1, `uv of a ${view} face`);
      const r = ATLAS[view];
      assert.ok(want[0] >= r[0] - 0.01 && want[0] <= r[2] + 0.01 && want[1] >= r[1] - 0.01 && want[1] <= r[3] + 0.01, `${view} pixel inside its region`);
    }
    checked++;
  }
  assert.ok(checked > 200, `checked ${checked} painted triangles`);
  assert.deepEqual(swatchPixel('paint'), [272, 480]);
  assert.deepEqual(swatchPixel('tail'), [256 + 32 * 7 + 16, 480]);
});

test('subdivision: hard breaks are kept, stations stay ordered, sections stay legal', () => {
  const rows = CAR_DEFS.ratchet.lofts[0].rows;
  for (const n of [0, 1, 2]) {
    const rings = subdivideRows(rows, n);
    for (let i = 1; i < rings.length; i++) assert.ok(rings[i][0] > rings[i - 1][0], `x strictly increasing (subdiv ${n})`);
    for (const r of rows) assert.ok(rings.some((q) => q.every((v, k) => Math.abs(v - r[k]) < 1e-12)), 'every design row survives');
    // The cab back wall (rows 2 and 3, 0.05 m apart) is a hard break: nothing is inserted between them.
    const i2 = rings.findIndex((q) => q[0] === rows[2][0]);
    assert.equal(rings[i2 + 1][0], rows[3][0]);
    for (const s of rings) assert.ok(s[1] > 0 && s[3] > s[2] && s[4] >= s[3] && s[5] >= 0 && s[5] <= s[1], 'legal section');
  }
  assert.equal(subdivideRows(CAR_DEFS.thimble.lofts[0].rows, 2).length, 10 + 9 * 2);
  const s = sectionAt(subdivideRows(rows, 0), 0.0);
  assert.equal(s[0], 0);
  assert.ok(s[4] > 1.5 && s[4] < 1.52, 'the cab roof between its two rows');
  const pr = carProfile(CAR_DEFS.glint, 32);
  assert.equal(pr.x.length, 32);
  assert.ok(Math.abs(pr.x[0] + 2) < 1e-6 && Math.abs(pr.x[31] - 2) < 1e-6);
  assert.ok(Math.max(...pr.yr) < 1.07 && Math.max(...pr.yr) > 1.05, 'the Glint roof peak');
});

// Silhouettes: rasterise every car from the side, from behind and from above and compare the masks.
function mask(g, ax, ay, x0, x1, y0, y1, W, H) {
  const grid = new Uint8Array(W * H);
  const P = g.positions;
  const I = g.indices;
  for (let t = 0; t < I.length; t += 3) {
    const p = [0, 1, 2].map((k) => [(P[I[t + k] * 3 + ax] - x0) / (x1 - x0) * W, (P[I[t + k] * 3 + ay] - y0) / (y1 - y0) * H]);
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(area) < 1e-9) continue;
    const minX = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0])));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
    const minY = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1])));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = ((p[1][0] - x - 0.5) * (p[2][1] - y - 0.5) - (p[2][0] - x - 0.5) * (p[1][1] - y - 0.5)) / area;
        const w1 = ((p[2][0] - x - 0.5) * (p[0][1] - y - 0.5) - (p[0][0] - x - 0.5) * (p[2][1] - y - 0.5)) / area;
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) grid[y * W + x] = 1;
      }
    }
  }
  return grid;
}

test('ten distinct silhouettes: no two cars overlap by 90 % in all of side, rear and top view', () => {
  const VIEWS = { side: [0, 1, -2.1, 2.1, 0, 1.7, 168, 68], rear: [2, 1, -1, 1, 0, 1.7, 80, 68], top: [0, 2, -2.1, 2.1, -1, 1, 168, 80] };
  const sil = {};
  for (const id of ROSTER) {
    sil[id] = {};
    for (const v of Object.keys(VIEWS)) sil[id][v] = mask(built[id][0], ...VIEWS[v]);
  }
  const iou = (a, b) => {
    let both = 0;
    let any = 0;
    for (let k = 0; k < a.length; k++) { if (a[k] && b[k]) both++; if (a[k] || b[k]) any++; }
    return both / any;
  };
  let closest = [0, ''];
  for (let i = 0; i < ROSTER.length; i++) {
    for (let j = i + 1; j < ROSTER.length; j++) {
      const a = ROSTER[i];
      const b = ROSTER[j];
      const side = iou(sil[a].side, sil[b].side);
      const least = Math.min(side, iou(sil[a].rear, sil[b].rear), iou(sil[a].top, sil[b].top));
      assert.ok(least < 0.90, `${a} / ${b} overlap ${least.toFixed(3)} in their most different view`);
      assert.ok(side < 0.92, `${a} / ${b} side profiles overlap ${side.toFixed(3)}`);
      if (least > closest[0]) closest = [least, `${a}/${b}`];
    }
  }
  // Each class reads differently in profile: roof heights span from the single-seater to the pickup.
  const height = (id) => built[id][0].bounds.max[1];
  assert.ok(height('ratchet') > 1.5 && height('thimble') > 1.5 && height('glint') < 1.1 && height('nullpoint') < 1.12);
  assert.ok(closest[0] > 0.5, `closest pair ${closest[1]} ${closest[0].toFixed(3)}`);
});

test('unit wheel (04 §5.10): radius 1, width 1, axle on Z, outward winding, face UVs inside one atlas cell', () => {
  const w = buildWheelGeometry();
  assert.ok(w.triangles <= 240 && w.triangles >= 150, `wheel triangles ${w.triangles}`);
  assert.equal(buildWheelGeometry({ segments: 12 }).triangles, 168);
  assert.equal(w.indices.length, w.triangles * 3);
  let rMax = 0;
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let i = 0; i < w.vertices; i++) {
    const x = w.positions[i * 3];
    const y = w.positions[i * 3 + 1];
    const z = w.positions[i * 3 + 2];
    rMax = Math.max(rMax, Math.hypot(x, y));
    zMin = Math.min(zMin, z);
    zMax = Math.max(zMax, z);
    const n = Math.hypot(w.normals[i * 3], w.normals[i * 3 + 1], w.normals[i * 3 + 2]);
    assert.ok(Math.abs(n - 1) < 1e-5, 'unit normal');
    const u = w.uvs[i * 2];
    const v = w.uvs[i * 2 + 1];
    assert.ok(Math.hypot(u - 0.5, v - 0.5) <= 0.5 * Math.max(WHEEL_UV_SCALE, WHEEL_TYRE_UV_RADIUS) + 1e-6, 'uv inside the cell disc');
  }
  assert.ok(Math.abs(rMax - 1) < 1e-6, `radius ${rMax}`);
  assert.ok(Math.abs(zMax - 0.5) < 1e-6 && Math.abs(zMin + 0.5) < 1e-6, `width ${zMin} … ${zMax}`);
  const vol = signedVolume(w);
  assert.ok(vol > 0.75 * Math.PI && vol < Math.PI, `wheel volume ${vol} (a unit cylinder is π)`);
  let bad = 0;
  for (let t = 0; t < w.indices.length; t += 3) {
    const [a, b, c] = [w.indices[t], w.indices[t + 1], w.indices[t + 2]];
    const P = w.positions;
    const ux = P[b * 3] - P[a * 3]; const uy = P[b * 3 + 1] - P[a * 3 + 1]; const uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3]; const vy = P[c * 3 + 1] - P[a * 3 + 1]; const vz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) if (nx * w.normals[i * 3] + ny * w.normals[i * 3 + 1] + nz * w.normals[i * 3 + 2] <= 0) bad++;
  }
  assert.equal(bad, 0, 'wheel shading normals agree with the winding');
});
