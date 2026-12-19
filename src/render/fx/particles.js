// Voltline render — GPU particle pools (04 §8.2): two instanced quads, one draw call each. The CPU only writes
// spawns into a ring buffer; the vertex shader moves every particle in closed form from its birth time.
// Three.js is injected.

import { PARTICLE_VERT, PARTICLE_ADD_FRAG, PARTICLE_ALPHA_FRAG, ATLAS_COLS, ATLAS_ROWS } from './shaders.js';

/** Sprite indices of the atlas (04 §8.2). */
export const SPRITE = Object.freeze({ DOT: 0, STREAK: 1, SMOKE: 2, RING: 3, STAR: 4, SHARD: 5, RECT: 6, FLARE: 7 });

/** Pool capacities and the emission-rate scale per quality tier (04 §8.2). */
export const PARTICLE_BUDGET = Object.freeze({
  high: Object.freeze({ additive: 1536, alpha: 512, rate: 1.0 }),
  med: Object.freeze({ additive: 1024, alpha: 320, rate: 0.65 }),
  low: Object.freeze({ additive: 512, alpha: 160, rate: 0.35 }),
});

/** Floats per particle: aPos 3, aVel 3, aTime 2, aSize 2, aColA 4, aColB 4, aMisc 4. */
export const PARTICLE_STRIDE = 22;

const CELL = 64;

/**
 * Paint the sprite atlas (256 × 128, 4 × 2 cells, white on black: the shaders read the red channel).
 * @param {HTMLCanvasElement} canvas a canvas to paint into
 * @returns {HTMLCanvasElement} `canvas`
 */
export function paintSpriteAtlas(canvas) {
  canvas.width = CELL * ATLAS_COLS;
  canvas.height = CELL * ATLAS_ROWS;
  const g = canvas.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  const cell = (i, fn) => {
    g.save();
    g.beginPath();
    g.rect((i % ATLAS_COLS) * CELL, Math.floor(i / ATLAS_COLS) * CELL, CELL, CELL);
    g.clip();
    g.translate((i % ATLAS_COLS) * CELL + CELL / 2, Math.floor(i / ATLAS_COLS) * CELL + CELL / 2);
    fn();
    g.restore();
  };
  const radial = (r, stops) => {
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, r);
    for (const [at, a] of stops) gr.addColorStop(at, `rgba(255,255,255,${a})`);
    return gr;
  };
  // 0 soft dot
  cell(0, () => {
    g.fillStyle = radial(28, [[0, 1], [0.25, 0.85], [0.6, 0.22], [1, 0]]);
    g.fillRect(-32, -32, 64, 64);
  });
  // 1 streak: a hot core with a long soft falloff along x
  cell(1, () => {
    g.save();
    g.scale(1, 0.3);
    g.fillStyle = radial(29, [[0, 1], [0.35, 0.8], [0.75, 0.22], [1, 0]]);
    g.fillRect(-32, -110, 64, 220);
    g.restore();
  });
  // 2 smoke puff: one very soft body with a few fainter lobes, no visible rim
  cell(2, () => {
    g.fillStyle = radial(30, [[0, 0.5], [0.3, 0.36], [0.6, 0.15], [0.85, 0.04], [1, 0]]);
    g.fillRect(-32, -32, 64, 64);
    const lobes = [[-8, -5, 15, 0.16], [9, 4, 16, 0.16], [3, -10, 13, 0.14], [-5, 9, 14, 0.14]];
    for (const [x, y, r, a] of lobes) {
      g.save();
      g.translate(x, y);
      g.fillStyle = radial(r, [[0, a], [0.5, a * 0.5], [1, 0]]);
      g.fillRect(-r, -r, 2 * r, 2 * r);
      g.restore();
    }
  });
  // 3 ring
  cell(3, () => {
    const gr = g.createRadialGradient(0, 0, 14, 0, 0, 29);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.55, 'rgba(255,255,255,0.12)');
    gr.addColorStop(0.8, 'rgba(255,255,255,1)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(-32, -32, 64, 64);
  });
  // 4 four-point star
  cell(4, () => {
    g.fillStyle = radial(12, [[0, 1], [0.5, 0.5], [1, 0]]);
    g.fillRect(-32, -32, 64, 64);
    for (const rot of [0, Math.PI / 2]) {
      g.save();
      g.rotate(rot);
      g.scale(1, 0.09);
      g.fillStyle = radial(29, [[0, 1], [0.4, 0.6], [1, 0]]);
      g.fillRect(-32, -340, 64, 680);
      g.restore();
    }
  });
  // 5 diamond shard
  cell(5, () => {
    const gr = g.createLinearGradient(-10, -26, 10, 26);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    gr.addColorStop(1, 'rgba(255,255,255,0.9)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, -27);
    g.lineTo(11, 0);
    g.lineTo(0, 27);
    g.lineTo(-11, 0);
    g.closePath();
    g.fill();
  });
  // 6 rectangle (confetti, flakes, debris): the quad is squashed to 0.57 in the shader
  cell(6, () => {
    g.fillStyle = '#fff';
    g.fillRect(-27, -27, 54, 54);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(-27, 4, 54, 23);
  });
  // 7 cross flare
  cell(7, () => {
    g.fillStyle = radial(9, [[0, 1], [1, 0]]);
    g.fillRect(-32, -32, 64, 64);
    for (const rot of [Math.PI / 4, -Math.PI / 4, 0]) {
      g.save();
      g.rotate(rot);
      g.scale(1, rot === 0 ? 0.05 : 0.07);
      g.fillStyle = radial(29, [[0, 0.9], [0.5, 0.4], [1, 0]]);
      g.fillRect(-32, -640, 64, 1280);
      g.restore();
    }
  });
  return canvas;
}

/**
 * Create one particle pool.
 * @param {object} THREE the Three.js module
 * @param {object} o
 * @param {boolean} o.alpha true = the lit, alpha-blended pool (M_PART_ALPHA); false = additive HDR (M_PART_ADD)
 * @param {number} o.capacity largest number of instances (the High tier's)
 * @param {object} o.shared the renderer's shared uniform objects
 * @param {object} o.sprites `{ value: texture }` uniform object of the sprite atlas
 * @param {object} o.camVel `{ value: Vector3 }` uniform object: the camera's velocity (streak direction)
 * @returns {object} `{ mesh, spawn, flush, clear, setCapacity, capacity, stats, dispose }`
 */
export function createParticlePool(THREE, o) {
  const S = PARTICLE_STRIDE;
  const max = o.capacity;
  const data = new Float32Array(max * S);
  const buffer = new THREE.InstancedInterleavedBuffer(data, S, 1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
  let off = 0;
  for (const [name, size] of [['aPos', 3], ['aVel', 3], ['aTime', 2], ['aSize', 2], ['aColA', 4], ['aColB', 4], ['aMisc', 4]]) {
    geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, size, off));
    off += size;
  }
  geo.instanceCount = max;
  const material = new THREE.ShaderMaterial({
    name: o.alpha ? 'M_PART_ALPHA' : 'M_PART_ADD',
    vertexShader: PARTICLE_VERT,
    fragmentShader: o.alpha ? PARTICLE_ALPHA_FRAG : PARTICLE_ADD_FRAG,
    uniforms: { ...o.shared, uSprites: o.sprites, uCamVel: o.camVel },
    defines: o.alpha ? { ALPHA_POOL: 1 } : {},
    transparent: true, depthTest: true, depthWrite: false,
    blending: o.alpha ? THREE.NormalBlending : THREE.CustomBlending,
    blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = o.alpha ? 'fx-particles-alpha' : 'fx-particles-add';
  mesh.frustumCulled = false;
  mesh.renderOrder = o.alpha ? 7 : 8;
  mesh.visible = false;

  let cap = max;
  let head = 0;
  let dirtyStart = 0;
  let dirtyCount = 0;
  let lastDeath = -Infinity;
  const rangeA = { start: 0, count: 0 };
  const rangeB = { start: 0, count: 0 };
  const stats = { capacity: max, spawned: 0, frameSpawned: 0, overwritten: 0 };

  const pool = {
    mesh,
    stats,
    /** Instances in use at the current tier. */
    get capacity() { return cap; },

    /**
     * Write one particle (04 §8.2). Colours are linear; the additive pool takes HDR values.
     * `a0` is the intensity multiplier (additive) or the opacity (alpha pool); `a1` is the alpha pool's self-lit share,
   * or in the additive pool an exponent on the birth → death colour ramp (0 = linear; 0.4 = reaches the tail early).
     * @returns {void}
     */
    spawn(px, py, pz, vx, vy, vz, birth, life, size0, size1, r0, g0, b0, a0, r1, g1, b1, a1, gravity, drag, stretch, sprite, seed) {
      const i = head * S;
      if (data[i + 6] + data[i + 7] > birth && data[i + 7] > 0) stats.overwritten++;
      data[i] = px; data[i + 1] = py; data[i + 2] = pz;
      data[i + 3] = vx; data[i + 4] = vy; data[i + 5] = vz;
      data[i + 6] = birth; data[i + 7] = life;
      data[i + 8] = size0; data[i + 9] = size1;
      data[i + 10] = r0; data[i + 11] = g0; data[i + 12] = b0; data[i + 13] = a0;
      data[i + 14] = r1; data[i + 15] = g1; data[i + 16] = b1; data[i + 17] = a1;
      data[i + 18] = gravity; data[i + 19] = drag; data[i + 20] = stretch;
      data[i + 21] = sprite + (seed < 0.999 ? seed : 0.999);
      if (dirtyCount === 0) dirtyStart = head;
      if (dirtyCount < cap) dirtyCount++;
      head = head + 1 === cap ? 0 : head + 1;
      if (birth + life > lastDeath) lastDeath = birth + life;
      stats.spawned++;
      stats.frameSpawned++;
    },

    /**
     * Upload what was spawned since the last call (at most two sub-ranges of the ring) and hide the mesh when
     * nothing can be alive.
     * @param {number} time render time
     * @returns {void}
     */
    flush(time) {
      if (dirtyCount > 0) {
        const ranges = buffer.updateRanges;
        ranges.length = 0;
        if (dirtyCount >= cap) {
          rangeA.start = 0; rangeA.count = cap * S;
          ranges.push(rangeA);
        } else if (dirtyStart + dirtyCount <= cap) {
          rangeA.start = dirtyStart * S; rangeA.count = dirtyCount * S;
          ranges.push(rangeA);
        } else {
          rangeA.start = dirtyStart * S; rangeA.count = (cap - dirtyStart) * S;
          rangeB.start = 0; rangeB.count = (dirtyStart + dirtyCount - cap) * S;
          ranges.push(rangeB, rangeA);
        }
        buffer.needsUpdate = true;
        dirtyCount = 0;
      }
      mesh.visible = time < lastDeath;
      stats.frameSpawned = 0;
    },

    /**
     * Number of particles alive at `time` (walks the buffer: for tests and the debug readout, not per frame).
     * @param {number} time
     * @returns {number}
     */
    alive(time) {
      let n = 0;
      for (let k = 0; k < cap; k++) {
        const age = time - data[k * S + 6];
        if (age >= 0 && age < data[k * S + 7]) n++;
      }
      return n;
    },

    /** Kill every particle (race unload, time rewind). */
    clear() {
      for (let k = 0; k < max; k++) data[k * S + 7] = 0;
      head = 0;
      dirtyStart = 0;
      dirtyCount = cap;
      lastDeath = -Infinity;
    },

    /**
     * Change the number of instances in use (quality tier). Live particles are dropped.
     * @param {number} n
     * @returns {void}
     */
    setCapacity(n) {
      const next = Math.max(1, Math.min(max, n | 0));
      if (next === cap) return;
      cap = next;
      geo.instanceCount = cap;
      stats.capacity = cap;
      pool.clear();
    },

    /** Free the geometry and the material. */
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
  return pool;
}

/**
 * Create the sprite atlas texture and the two pools.
 * @param {object} THREE the Three.js module
 * @param {object} shared the renderer's shared uniform objects
 * @returns {{additive: object, alpha: object, texture: object, camVel: object, setTier: (name: string) => number,
 *   dispose: () => void}}
 *   `setTier` returns the tier's emission-rate scale
 */
export function createParticles(THREE, shared) {
  const texture = new THREE.CanvasTexture(paintSpriteAtlas(document.createElement('canvas')));
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  const sprites = { value: texture };
  const camVel = { value: new THREE.Vector3() };
  const additive = createParticlePool(THREE, { alpha: false, capacity: PARTICLE_BUDGET.high.additive, shared, sprites, camVel });
  const alpha = createParticlePool(THREE, { alpha: true, capacity: PARTICLE_BUDGET.high.alpha, shared, sprites, camVel });
  return {
    additive,
    alpha,
    texture,
    /** Velocity of the camera, m/s (Vector3): set once per frame; streaks stretch along `velocity − camVel`. */
    camVel: camVel.value,
    /**
     * Apply a quality tier's pool sizes.
     * @param {string} name 'high' | 'med' | 'low'
     * @returns {number} the tier's emission-rate scale
     */
    setTier(name) {
      const b = PARTICLE_BUDGET[name] || PARTICLE_BUDGET.med;
      additive.setCapacity(b.additive);
      alpha.setCapacity(b.alpha);
      return b.rate;
    },
    /** Free both pools and the atlas. */
    dispose() {
      additive.dispose();
      alpha.dispose();
      texture.dispose();
    },
  };
}
