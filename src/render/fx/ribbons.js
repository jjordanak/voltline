// Voltline render — the ribbon effects: skid marks (04 §8.4), boost trails (§8.5), the draft wake, lane-change traces
// and the flipper blades (§4.8). Three dynamic meshes, one draw call each, all buffers allocated once. Three.js is injected.

import { RIBBON_VERT, RIBBON_FRAG, SKID_VERT, SKID_FRAG } from './shaders.js';
import { NEON_VERT, NEON_FRAG } from '../shaders/materials.js';
import { newFrame } from './carframe.js';

const MAX_CARS = 8;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** Skid-mark constants (04 §8.4; the ring is longer than 04's 64 × 0.5 m so a whole corner keeps its marks). */
export const SKID = Object.freeze({ SEGMENTS: 96, SEGMENTS_LOW: 48, STEP: 0.6, WIDTH: 0.24, MIN_PHI: 8, FADE_S: 12, LIFT: 0.03, BACKFILL_M: 12 });
/** Boost-trail constants (04 §8.5). */
export const TRAIL = Object.freeze({ SEGMENTS: 24, SPAN_S: 0.26, W0: 0.32, W1: 0.05, GAIN: 4 });
/** Lane-trace and flipper constants (04 §4.8). */
/** Draft wake: two faint ribbons from the leader's tail to the follower's nose (the draft indicator). */
export const WAKE = Object.freeze({ SEGMENTS: 12, WIDTH: 0.2, HALF: 0.78, HEIGHT: 0.6, GAIN: 3.2, MAX_GAP: 40 });
export const TRACE = Object.freeze({ COUNT: 8, SEGMENTS: 12, LEN: 18, WIDTH: 0.30, GAIN: 2.5, FADE_S: 0.6, RED_S: 0.25, BLADES: 12, BLADE_YAW: 17.4 * Math.PI / 180 });

const quintic = (u) => u * u * u * (u * (6 * u - 15) + 10);

/**
 * Create the skid-mark mesh.
 * @param {object} THREE the Three.js module
 * @param {object} shared the renderer's shared uniform objects
 * @returns {object} `{ mesh, load, update, clear, setLow, stats, dispose }`
 */
export function createSkids(THREE, shared) {
  const N = SKID.SEGMENTS;
  const ribbons = MAX_CARS * 2;
  const verts = ribbons * N * 4;
  const pos = new Float32Array(verts * 3);
  const att = new Float32Array(verts * 3);
  const idx = new Uint16Array(ribbons * N * 6);
  for (let q = 0; q < ribbons * N; q++) {
    const v = q * 4;
    idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], q * 6);
  }
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3);
  const aSkid = new THREE.BufferAttribute(att, 3);
  aPos.setUsage(THREE.DynamicDrawUsage);
  aSkid.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', aPos);
  geo.setAttribute('aSkid', aSkid);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const material = new THREE.ShaderMaterial({
    // Matte rubber: a touch lighter than the bare road, far darker than anything the road reflects or emits.
    name: 'M_SKID', vertexShader: SKID_VERT, fragmentShader: SKID_FRAG,
    uniforms: { ...shared, uSkidCol: { value: new THREE.Vector3(0.022, 0.022, 0.026) } },
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'fx-skids';
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.visible = false;

  const fr = newFrame();
  const c3 = [0, 0, 0];
  // Per car: travel of the last cross-section, whether a run is open, ring heads, and the last cross-section
  // (2 wheels × 2 edges × xyz) with its alpha.
  const lastP = new Float64Array(MAX_CARS);
  const open = new Uint8Array(MAX_CARS);
  const head = new Uint16Array(ribbons);
  const laid = new Uint16Array(MAX_CARS);
  const prev = new Float32Array(MAX_CARS * 12);
  const prevA = new Float32Array(MAX_CARS);
  const rangeP = { start: 0, count: 0 };
  const rangeA = { start: 0, count: 0 };
  let frames = null;
  let low = false;
  let lastBirth = -Infinity;
  let dirtyLo = Infinity;
  let dirtyHi = -1;
  const stats = { segments: 0 };

  const section = (cf, st, age, out, o) => {
    frames.at(st, age, fr);
    const rad = (st.phi || 0) * Math.PI / 180;
    const hw = 0.5 * SKID.WIDTH * (1 + 0.6 * Math.abs(Math.sin(rad)));
    for (let w = 0; w < 2; w++) {
      frames.point(fr, cf.rearX, (w ? -1 : 1) * cf.rearHalf, SKID.LIFT, c3);
      const b = o + w * 6;
      out[b] = c3[0] + fr.lx * hw; out[b + 1] = c3[1] + fr.ly * hw; out[b + 2] = c3[2] + fr.lz * hw;
      out[b + 3] = c3[0] - fr.lx * hw; out[b + 4] = c3[1] - fr.ly * hw; out[b + 5] = c3[2] - fr.lz * hw;
    }
  };
  const cur = new Float32Array(12);

  const lay = (ci, alpha, birth) => {
    const segs = low ? SKID.SEGMENTS_LOW : N;
    const a0 = prevA[ci];
    for (let w = 0; w < 2; w++) {
      const r = ci * 2 + w;
      const v = (r * N + head[r]) * 4;
      head[r] = head[r] + 1 >= segs ? 0 : head[r] + 1;
      const p = v * 3;
      const o = ci * 12 + w * 6;
      for (let k = 0; k < 6; k++) { pos[p + k] = prev[o + k]; pos[p + 6 + k] = cur[w * 6 + k]; }
      att[p] = a0; att[p + 1] = birth; att[p + 2] = 1;
      att[p + 3] = a0; att[p + 4] = birth; att[p + 5] = -1;
      att[p + 6] = alpha; att[p + 7] = birth; att[p + 8] = 1;
      att[p + 9] = alpha; att[p + 10] = birth; att[p + 11] = -1;
      if (v < dirtyLo) dirtyLo = v;
      if (v + 4 > dirtyHi) dirtyHi = v + 4;
    }
    for (let k = 0; k < 12; k++) prev[ci * 12 + k] = cur[k];
    prevA[ci] = alpha;
    if (birth > lastBirth) lastBirth = birth;
    stats.segments++;
  };

  return {
    mesh,
    stats,

    /**
     * Bind to a race.
     * @param {object} carFrames from `createCarFrames(track)`
     * @returns {void}
     */
    load(carFrames) {
      frames = carFrames;
      this.clear();
    },

    /**
     * Low tier: marks for the view's car only, half the ring.
     * @param {boolean} on
     * @returns {void}
     */
    setLow(on) {
      low = !!on;
    },

    /** Remove every mark. */
    clear() {
      att.fill(0);
      pos.fill(0);
      open.fill(0);
      head.fill(0);
      laid.fill(0);
      lastBirth = -Infinity;
      dirtyLo = 0;
      dirtyHi = verts;
      stats.segments = 0;
    },

    /**
     * Lay the marks of one car for this frame. Cross-sections sit on multiples of `SKID.STEP` metres of travel,
     * so the marks do not depend on the frame rate.
     * @param {object} cf fx record (`index`, `c.st`, `rearX`, `rearHalf`, `isView`)
     * @param {number} time render time
     * @param {boolean} jumped true on the first frame and after a jump in time (back-fills the last metres)
     * @returns {void}
     */
    update(cf, time, jumped) {
      const ci = cf.index;
      if (ci >= MAX_CARS) return;
      const st = cf.c.st;
      const phi = st.phi < 0 ? -st.phi : st.phi;
      const sliding = !st.missing && !st.removed && !st.ghost && !cf.c.isGhost && st.mode === 'RACING' && phi >= SKID.MIN_PHI && st.v > 3
        && (!low || cf.isView);
      if (!sliding) { open[ci] = 0; return; }
      const p = st.p;
      const v = st.v;
      if (!open[ci] || p < lastP[ci] || p - lastP[ci] > 40) {
        open[ci] = 1;
        laid[ci] = 0;
        const back = jumped ? SKID.BACKFILL_M : 0;
        lastP[ci] = Math.floor((p - back) / SKID.STEP) * SKID.STEP;
        section(cf, st, (p - lastP[ci]) / v, prev, ci * 12);
        prevA[ci] = 0;
      }
      const alpha = clamp((phi - SKID.MIN_PHI) / 20, 0.15, 0.6);
      while (lastP[ci] + SKID.STEP <= p) {
        lastP[ci] += SKID.STEP;
        const age = (p - lastP[ci]) / v;
        section(cf, st, age, cur, 0);
        laid[ci]++;
        lay(ci, alpha * Math.min(1, laid[ci] / 4), time - age);
      }
    },

    /**
     * End the car's current strip (it teleported: the next mark starts where it is now).
     * @param {object} cf fx record
     * @returns {void}
     */
    cut(cf) {
      if (cf.index < MAX_CARS) open[cf.index] = 0;
    },

    /**
     * Upload this frame's new segments and hide the mesh when every mark has faded.
     * @param {number} time render time
     * @returns {void}
     */
    flush(time) {
      if (dirtyHi > dirtyLo) {
        rangeP.start = dirtyLo * 3; rangeP.count = (dirtyHi - dirtyLo) * 3;
        rangeA.start = dirtyLo * 3; rangeA.count = (dirtyHi - dirtyLo) * 3;
        aPos.updateRanges.length = 0;
        aPos.updateRanges.push(rangeP);
        aSkid.updateRanges.length = 0;
        aSkid.updateRanges.push(rangeA);
        aPos.needsUpdate = true;
        aSkid.needsUpdate = true;
        dirtyLo = Infinity;
        dirtyHi = -1;
      }
      mesh.visible = time - lastBirth < SKID.FADE_S && time >= lastBirth - 1e-6;
    },

    /** Free the geometry and the material. */
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}

/**
 * Create the additive ribbon mesh that holds the boost trails of every car and the lane-change traces, plus the
 * instanced flipper blades.
 * @param {object} THREE the Three.js module
 * @param {object} shared the renderer's shared uniform objects
 * @returns {object} `{ mesh, blades, load, trail, wake, laneStart, laneEnd, laneAbort, update, clear, stats, dispose }`
 */
export function createRibbons(THREE, shared) {
  const TS = TRAIL.SEGMENTS + 1; // cross-sections per trail ribbon
  const CS = TRACE.SEGMENTS + 1;
  const WS = WAKE.SEGMENTS + 1;
  const trailVerts = MAX_CARS * 2 * TS * 2;
  const traceVerts = TRACE.COUNT * CS * 2;
  const wakeBase = trailVerts + traceVerts;
  const verts = wakeBase + MAX_CARS * 2 * WS * 2;
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 4);
  const idx = [];
  const strip = (base, sections) => {
    for (let i = 0; i < sections - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  };
  for (let r = 0; r < MAX_CARS * 2; r++) strip(r * TS * 2, TS);
  for (let t = 0; t < TRACE.COUNT; t++) strip(trailVerts + t * CS * 2, CS);
  for (let r = 0; r < MAX_CARS * 2; r++) strip(wakeBase + r * WS * 2, WS);
  for (let v = 0; v < verts; v++) col[v * 4 + 3] = (v & 1) ? -1 : 1;
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3);
  const aCol = new THREE.BufferAttribute(col, 4);
  aPos.setUsage(THREE.DynamicDrawUsage);
  aCol.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', aPos);
  geo.setAttribute('aCol', aCol);
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
  const material = new THREE.ShaderMaterial({
    name: 'M_RIBBON', vertexShader: RIBBON_VERT, fragmentShader: RIBBON_FRAG, uniforms: { ...shared },
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'fx-ribbons';
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  mesh.visible = false;

  // Flipper blade: a wedge 1.2 m long, 0.25 m wide at the root, 0.06 m high (model: +X along the blade, +Y up).
  const bladeGeo = new THREE.BufferGeometry();
  {
    const L = 1.2;
    const h = 0.06;
    const w0 = 0.125;
    const w1 = 0.02;
    const p = [0, 0, -w0, 0, 0, w0, L, 0, w1, L, 0, -w1, 0, h, -w0, 0, h, w0, L, h, w1, L, h, -w1];
    bladeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
    bladeGeo.setIndex([4, 5, 6, 4, 6, 7, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2]);
  }
  const bladeMat = new THREE.ShaderMaterial({
    name: 'M_NEON(flipper)', vertexShader: NEON_VERT, fragmentShader: NEON_FRAG, uniforms: { ...shared, uGain: { value: 1 } },
    side: THREE.DoubleSide,
  });
  const blades = new THREE.InstancedMesh(bladeGeo, bladeMat, TRACE.BLADES);
  blades.name = 'fx-flippers';
  blades.frustumCulled = false;
  blades.visible = false;
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const mat4 = new THREE.Matrix4();
  const colTmp = new THREE.Color();
  for (let i = 0; i < TRACE.BLADES; i++) { blades.setMatrixAt(i, zero); blades.setColorAt(i, colTmp.setRGB(0, 0, 0)); }

  const fr = newFrame();
  const c3 = [0, 0, 0];
  let frames = null;
  let track = null;
  const trailLive = new Uint8Array(MAX_CARS);
  const wakeLive = new Uint8Array(MAX_CARS);
  // Lane traces and blades: plain records, allocated once.
  const traces = Array.from({ length: TRACE.COUNT }, () => ({ on: false, cf: null, p0: 0, endAt: -1, redAt: -1e9, startAt: 0 }));
  const bladeRecs = Array.from({ length: TRACE.BLADES }, () => ({
    on: false, cf: null, startAt: 0, endAt: -1, x: 0, y: 0, z: 0, xx: 1, xy: 0, xz: 0, ux: 0, uy: 1, uz: 0, zx: 0, zy: 0, zz: 1,
  }));
  let nextTrace = 0;
  let nextBlade = 0;
  let dirty = false;
  const rangeP = { start: 0, count: 0 };
  const rangeC = { start: 0, count: 0 };
  const stats = { trails: 0, traces: 0, blades: 0, wakes: 0 };

  const collapseWake = (ci) => {
    const v0 = wakeBase + ci * 2 * WS * 2;
    for (let v = v0; v < v0 + 2 * WS * 2; v++) {
      pos[v * 3] = 0; pos[v * 3 + 1] = 0; pos[v * 3 + 2] = 0;
      col[v * 4] = 0; col[v * 4 + 1] = 0; col[v * 4 + 2] = 0;
    }
    dirty = true;
  };

  const collapseTrail = (ci) => {
    const v0 = ci * 2 * TS * 2;
    for (let v = v0; v < v0 + 2 * TS * 2; v++) {
      pos[v * 3] = 0; pos[v * 3 + 1] = 0; pos[v * 3 + 2] = 0;
      col[v * 4] = 0; col[v * 4 + 1] = 0; col[v * 4 + 2] = 0;
    }
    dirty = true;
  };
  const collapseTrace = (t) => {
    const v0 = trailVerts + t * CS * 2;
    for (let v = v0; v < v0 + CS * 2; v++) {
      pos[v * 3] = 0; pos[v * 3 + 1] = 0; pos[v * 3 + 2] = 0;
      col[v * 4] = 0; col[v * 4 + 1] = 0; col[v * 4 + 2] = 0;
    }
    dirty = true;
  };
  const traceOf = (cf) => {
    let best = null;
    for (const t of traces) if (t.on && t.cf === cf && t.endAt < 0 && (!best || t.startAt > best.startAt)) best = t;
    return best;
  };

  return {
    mesh,
    blades,
    stats,

    /**
     * Bind to a race.
     * @param {object} carFrames from `createCarFrames(track)`
     * @param {object} trk compiled Track
     * @returns {void}
     */
    load(carFrames, trk) {
      frames = carFrames;
      track = trk;
      this.clear();
    },

    /** Hide everything. */
    clear() {
      for (let ci = 0; ci < MAX_CARS; ci++) { collapseTrail(ci); trailLive[ci] = 0; collapseWake(ci); wakeLive[ci] = 0; }
      traces.forEach((t, i) => { t.on = false; t.cf = null; collapseTrace(i); });
      for (let i = 0; i < TRACE.BLADES; i++) { bladeRecs[i].on = false; bladeRecs[i].cf = null; blades.setMatrixAt(i, zero); }
      blades.instanceMatrix.needsUpdate = true;
      blades.visible = false;
      stats.trails = 0; stats.traces = 0; stats.blades = 0;
    },

    /**
     * Rebuild the two boost-trail ribbons of one car from its present state (04 §8.5): no history is kept.
     * @param {object} cf fx record (`index`, `c.st`, `c.color`, `trail`, `tailX`, `tailY`, `tailHalf`)
     * @param {number} env boost envelope 0 … 1
     * @param {number} grown seconds since the burst started (the trail grows out of the car)
     * @returns {void}
     */
    trail(cf, env, grown) {
      const ci = cf.index;
      if (ci >= MAX_CARS) return;
      const st = cf.c.st;
      if (!(env > 0.01) || st.missing || st.mode === 'DESLOTTED' || st.removed || !(st.v > 2)) {
        if (trailLive[ci]) { collapseTrail(ci); trailLive[ci] = 0; }
        return;
      }
      trailLive[ci] = 1;
      dirty = true;
      const span = TRAIL.SPAN_S * clamp(grown / TRAIL.SPAN_S, 0.08, 1);
      const tr = cf.trail;
      const r = (tr ? tr[0] : cf.c.color.r) * TRAIL.GAIN * env;
      const g = (tr ? tr[1] : cf.c.color.g) * TRAIL.GAIN * env;
      const b = (tr ? tr[2] : cf.c.color.b) * TRAIL.GAIN * env;
      const base = ci * 2 * TS * 2;
      for (let i = 0; i < TS; i++) {
        const u = i / TRAIL.SEGMENTS;
        frames.at(st, u * span, fr);
        const hw = 0.5 * (TRAIL.W0 + (TRAIL.W1 - TRAIL.W0) * u);
        const k = Math.pow(1 - u, 2.6) * (i === 0 ? 0.6 : 1);
        for (let side = 0; side < 2; side++) {
          frames.point(fr, cf.tailX - 0.05, (side ? -1 : 1) * cf.tailHalf, cf.tailY, c3);
          const v = base + (side * TS + i) * 2;
          pos[v * 3] = c3[0] + fr.blx * hw; pos[v * 3 + 1] = c3[1] + fr.bly * hw; pos[v * 3 + 2] = c3[2] + fr.blz * hw;
          pos[v * 3 + 3] = c3[0] - fr.blx * hw; pos[v * 3 + 4] = c3[1] - fr.bly * hw; pos[v * 3 + 5] = c3[2] - fr.blz * hw;
          col[v * 4] = r * k; col[v * 4 + 1] = g * k; col[v * 4 + 2] = b * k;
          col[v * 4 + 4] = r * k; col[v * 4 + 5] = g * k; col[v * 4 + 6] = b * k;
        }
      }
    },

    /**
     * Draft indicator: two ribbons along the lane from the leader's tail back to the follower's nose, brighter the
     * deeper the follower sits in the draft, with a pulse running toward the follower. Rebuilt from the present
     * state every frame (no history).
     * @param {object} cf fx record of the follower
     * @param {object|null} leader fx record of the car it drafts (null hides the wake)
     * @param {number} draft 0 … 1
     * @param {number} time render time
     * @returns {void}
     */
    wake(cf, leader, draft, time) {
      const ci = cf.index;
      if (ci >= MAX_CARS) return;
      const st = cf.c.st;
      let gap = 0;
      if (leader && draft > 0.03 && !st.missing && st.mode === 'RACING') {
        const L = track.L;
        gap = ((leader.c.st.s - st.s) % L + L) % L - 4.4; // nose to tail
      }
      if (!(gap > 0.4) || gap > WAKE.MAX_GAP) {
        if (wakeLive[ci]) { collapseWake(ci); wakeLive[ci] = 0; }
        return;
      }
      wakeLive[ci] = 1;
      dirty = true;
      const dF = st.d;
      const dL = leader.c.st.d;
      const g = WAKE.GAIN * (0.25 + 0.75 * draft);
      const base = wakeBase + ci * 2 * WS * 2;
      const hw = WAKE.WIDTH / 2;
      for (let i = 0; i < WS; i++) {
        const u = i / WAKE.SEGMENTS;
        frames.road(st.s + 2.2 + u * gap, dF + (dL - dF) * u, fr);
        // Faded at both ends; a bright band travels from the leader back to the follower.
        const wave = 0.55 + 0.45 * Math.sin((u * gap) * 0.9 + time * 26);
        const k = g * Math.sin(Math.PI * u) * wave;
        for (let side = 0; side < 2; side++) {
          const off = (side ? -1 : 1) * WAKE.HALF;
          const x = fr.gx + fr.lx * off + fr.ux * WAKE.HEIGHT;
          const y = fr.gy + fr.ly * off + fr.uy * WAKE.HEIGHT;
          const z = fr.gz + fr.lz * off + fr.uz * WAKE.HEIGHT;
          const v = base + (side * WS + i) * 2;
          pos[v * 3] = x + fr.lx * hw; pos[v * 3 + 1] = y + fr.ly * hw; pos[v * 3 + 2] = z + fr.lz * hw;
          pos[v * 3 + 3] = x - fr.lx * hw; pos[v * 3 + 4] = y - fr.ly * hw; pos[v * 3 + 5] = z - fr.lz * hw;
          col[v * 4] = 0.62 * k; col[v * 4 + 1] = 0.86 * k; col[v * 4 + 2] = k;
          col[v * 4 + 4] = 0.62 * k; col[v * 4 + 5] = 0.86 * k; col[v * 4 + 6] = k;
        }
      }
    },

    /**
     * A lane change began (`laneStart`): lay the trace along the switch curve and raise the flipper blade.
     * @param {object} cf fx record
     * @param {number} from origin lane index
     * @param {number} to target lane index
     * @param {number} time render time
     * @returns {void}
     */
    laneStart(cf, from, to, time) {
      const st = cf.c.st;
      const lc = st.lc;
      const u = lc && (lc.state === 'CHANGING' || lc.state === 'ABORTING') ? clamp(lc.u || 0, 0, 1) : 0;
      const p0 = st.p - u * TRACE.LEN;
      const dF = track.offsets[clamp(from, 0, track.lanes - 1)];
      const dT = track.offsets[clamp(to, 0, track.lanes - 1)];
      const ti = nextTrace;
      nextTrace = (nextTrace + 1) % TRACE.COUNT;
      const t = traces[ti];
      t.on = true; t.cf = cf; t.p0 = p0; t.endAt = -1; t.redAt = -1e9; t.startAt = time;
      const v0 = trailVerts + ti * CS * 2;
      for (let i = 0; i < CS; i++) {
        const ui = i / TRACE.SEGMENTS;
        frames.road(p0 + ui * TRACE.LEN, dF + (dT - dF) * quintic(ui), fr);
        const v = v0 + i * 2;
        const hw = TRACE.WIDTH / 2;
        const x = fr.gx + fr.ux * 0.04;
        const y = fr.gy + fr.uy * 0.04;
        const z = fr.gz + fr.uz * 0.04;
        pos[v * 3] = x + fr.lx * hw; pos[v * 3 + 1] = y + fr.ly * hw; pos[v * 3 + 2] = z + fr.lz * hw;
        pos[v * 3 + 3] = x - fr.lx * hw; pos[v * 3 + 4] = y - fr.ly * hw; pos[v * 3 + 5] = z - fr.lz * hw;
      }
      // The blade sits on the origin lane's slot at the start of the change, yawed toward the target lane.
      const bi = nextBlade;
      nextBlade = (nextBlade + 1) % TRACE.BLADES;
      const b = bladeRecs[bi];
      frames.road(p0, dF, fr);
      const dir = dT > dF ? 1 : -1;
      const cy = Math.cos(TRACE.BLADE_YAW);
      const sy = Math.sin(TRACE.BLADE_YAW) * dir;
      b.on = true; b.cf = cf; b.startAt = time; b.endAt = -1;
      b.x = fr.gx + fr.ux * 0.02; b.y = fr.gy + fr.uy * 0.02; b.z = fr.gz + fr.uz * 0.02;
      b.xx = fr.fx * cy + fr.lx * sy; b.xy = fr.fy * cy + fr.ly * sy; b.xz = fr.fz * cy + fr.lz * sy;
      b.ux = fr.ux; b.uy = fr.uy; b.uz = fr.uz;
      // model +Z = to the right of the blade: −(left rotated by the same yaw)
      b.zx = -(fr.lx * cy - fr.fx * sy); b.zy = -(fr.ly * cy - fr.fy * sy); b.zz = -(fr.lz * cy - fr.fz * sy);
      dirty = true;
    },

    /**
     * A lane change ended (`laneEnd`): the trace starts to fade, the blade folds away.
     * @param {object} cf fx record
     * @param {boolean} aborted true flashes the trace red
     * @param {number} time render time
     * @returns {void}
     */
    laneEnd(cf, aborted, time) {
      const t = traceOf(cf);
      if (t) { t.endAt = time; if (aborted) t.redAt = time; }
      for (const b of bladeRecs) if (b.on && b.cf === cf && b.endAt < 0) b.endAt = time;
    },

    /**
     * A side rub aborted the change (`sideRub`): flash the trace red for 0.25 s.
     * @param {object} cf fx record
     * @param {number} time render time
     * @returns {void}
     */
    laneAbort(cf, time) {
      const t = traceOf(cf);
      if (t) t.redAt = time;
    },

    /**
     * Per-frame update of the traces and blades, upload, visibility.
     * @param {number} time render time
     * @returns {void}
     */
    update(time) {
      let nTraces = 0;
      for (let ti = 0; ti < TRACE.COUNT; ti++) {
        const t = traces[ti];
        if (!t.on) continue;
        const st = t.cf.c.st;
        const fade = t.endAt < 0 ? 1 : 1 - (time - t.endAt) / TRACE.FADE_S;
        if (fade <= 0 || time < t.startAt - 1e-6 || time - t.startAt > 6 || st.mode === 'DESLOTTED') {
          t.on = false;
          collapseTrace(ti);
          continue;
        }
        nTraces++;
        const uCar = t.endAt < 0 ? clamp((st.p - t.p0) / TRACE.LEN, 0, 1) : 1;
        const red = time - t.redAt < TRACE.RED_S;
        const cc = t.cf.c.color;
        const r = red ? 2.6 : cc.r * TRACE.GAIN;
        const g = red ? 0.05 : cc.g * TRACE.GAIN;
        const b = red ? 0.1 : cc.b * TRACE.GAIN;
        const v0 = trailVerts + ti * CS * 2;
        for (let i = 0; i < CS; i++) {
          const ui = i / TRACE.SEGMENTS;
          // Revealed up to the car, brightest just behind it.
          const shown = clamp((uCar - ui) * TRACE.SEGMENTS + 1, 0, 1);
          const k = shown * fade * (0.4 + 0.6 * Math.exp(-(uCar - ui) * 5)) * Math.min(1, ui * 6 + 0.25);
          const v = v0 + i * 2;
          col[v * 4] = r * k; col[v * 4 + 1] = g * k; col[v * 4 + 2] = b * k;
          col[v * 4 + 4] = r * k; col[v * 4 + 5] = g * k; col[v * 4 + 6] = b * k;
        }
        dirty = true;
      }
      let nBlades = 0;
      let bladeDirty = false;
      for (let bi = 0; bi < TRACE.BLADES; bi++) {
        const b = bladeRecs[bi];
        if (!b.on) continue;
        let s = clamp((time - b.startAt) / 0.06, 0, 1);
        if (b.endAt >= 0) s *= 1 - clamp((time - b.endAt) / 0.2, 0, 1);
        if (s <= 0 && b.endAt >= 0 || time < b.startAt - 1e-6 || time - b.startAt > 6) {
          b.on = false;
          blades.setMatrixAt(bi, zero);
          bladeDirty = true;
          continue;
        }
        nBlades++;
        mat4.set(
          b.xx * s, b.ux * s, b.zx * s, b.x,
          b.xy * s, b.uy * s, b.zy * s, b.y,
          b.xz * s, b.uz * s, b.zz * s, b.z,
          0, 0, 0, 1,
        );
        blades.setMatrixAt(bi, mat4);
        const cc = b.cf.c.color;
        blades.setColorAt(bi, colTmp.setRGB(cc.r * 3, cc.g * 3, cc.b * 3));
        bladeDirty = true;
      }
      if (bladeDirty) {
        blades.instanceMatrix.needsUpdate = true;
        if (blades.instanceColor) blades.instanceColor.needsUpdate = true;
      }
      blades.visible = nBlades > 0;
      let nTrails = 0;
      let nWakes = 0;
      for (let ci = 0; ci < MAX_CARS; ci++) { nTrails += trailLive[ci]; nWakes += wakeLive[ci]; }
      if (dirty) {
        rangeP.start = 0; rangeP.count = verts * 3;
        rangeC.start = 0; rangeC.count = verts * 4;
        aPos.updateRanges.length = 0;
        aPos.updateRanges.push(rangeP);
        aCol.updateRanges.length = 0;
        aCol.updateRanges.push(rangeC);
        aPos.needsUpdate = true;
        aCol.needsUpdate = true;
        dirty = false;
      }
      mesh.visible = nTrails + nTraces + nWakes > 0;
      stats.trails = nTrails; stats.traces = nTraces; stats.blades = nBlades; stats.wakes = nWakes;
    },

    /** Free geometries and materials. */
    dispose() {
      geo.dispose();
      material.dispose();
      bladeGeo.dispose();
      bladeMat.dispose();
      blades.dispose();
    },
  };
}
