// Voltline render — sky dome, ground plane, the VenueStyle defaults and the neutral default venue.
//
// THE VENUE INTERFACE (what src/render/venues/<id>.js must export; renderer.js `registerVenue(id, module)`):
//
//   export const style = { …VenueStyle of 04 §6.3… };      // any field missing falls back to DEFAULT_STYLE
//   export function build(ctx) → VenueInstance
//
//   ctx = {
//     THREE, track, geom,            // geom = buildTrackGeometry(...) result: dims, bounds, center, supports, gantry
//     style,                         // the resolved style (every field present)
//     tier,                          // quality tier object (quality.js): use tier.propFraction
//     seed,                          // race seed (render-side randomness only: mulberry32(hash32(...)))
//     shared,                        // shared uniform objects (uTime, fog, pools, hemi, key): spread into ShaderMaterials
//     patchLit(material),            // adds light pools + LDR clamp to a stock Lambert / Standard material
//     envCube(),                     // the uniform object { value: cubeTexture } of the venue environment cube
//     groundY, bounds, center,       // Three-space numbers (bounds of the deck)
//     createGround(opts),            // the default M_GROUND plane, if the venue wants it
//   }
//
//   VenueInstance = {
//     group,                         // THREE.Object3D with everything the venue draws (ground, props, landmark, backdrop)
//     pools: [ { x, y, z, color: '#hex' | [r,g,b] linear, intensity, r } ],   // ≤ 4, Three world space; slots 0–3
//     sky?: { glow?: { color, dir:[x,z], width, gain } },                     // optional sky extras
//     update?(renderTime, realDt),   // ≤ 6 animated transforms / UV scrolls
//     setTier?(tier),                // set InstancedMesh.count etc.
//     dispose(),
//   }
//
// The renderer owns: the sky dome, fog, the two real lights, the environment cube, the track and the cars.

import { SKY_VERT, SKY_FRAG, GROUND_VERT, GROUND_FRAG, NEON_VERT, NEON_FRAG } from './shaders/materials.js';
import { createMeshBuilder } from './geom/ribbon.js';

/** VenueStyle of the neutral default venue; also the fallback for any field a venue omits (04 §6.3). */
export const DEFAULT_STYLE = Object.freeze({
  id: 'default', name: 'Test Circuit',
  sky: { top: '#02030A', horizon: '#0E1430', bottom: '#020308', stars: 0.7, glow: { color: '#5A3A9A', dir: [0.6, -0.8], width: 2.5, gain: 0.35 } },
  fog: { color: '#090C1B', density: 0.0030 },
  hemi: { sky: '#3A4A80', ground: '#16122A', intensity: 0.75 },
  key: { color: '#BCD0FF', intensity: 1.1, dir: [0.35, -1.0, 0.25] },
  pools: [],
  rails: ['#2DE2FF', '#FFB02E', '#FF3DAE', '#B8FF3D'],
  neonL: '#FF3DAE', neonR: '#2DE2FF', rim: '#9FB4FF',
  barrier: '#2A2F3A', kerbA: '#E3262E', kerbB: '#EDE8DC',
  road: { albedo: '#0C0E13', rough: 0.20, env: 1.0 },
  slick: { name: 'oil', albedo: '#050507', rough: 0.03, irid: 0.10 },
  support: { style: 'steel', color: '#3A4258' },
  grade: { exposure: 1.0, saturation: 1.06, contrast: 1.06, lift: '#0A1020', gain: '#FFF6EC', vignette: 0.40 },
  bloom: { strength: 0.85 },
  smoke: '#8A8F9A',
  ground: { a: '#2A2C33', b: '#474E62', fine: 2, bold: 10, gloss: 0.6 },
});

/**
 * Fill every missing VenueStyle field from DEFAULT_STYLE (one level deep).
 * @param {object} [style]
 * @returns {object} a new, complete style
 */
export function resolveStyle(style = {}) {
  const out = {};
  for (const k of Object.keys(DEFAULT_STYLE)) {
    const d = DEFAULT_STYLE[k];
    const v = style[k];
    if (v === undefined || v === null) out[k] = Array.isArray(d) ? d.slice() : (typeof d === 'object' ? { ...d } : d);
    else if (typeof d === 'object' && !Array.isArray(d)) out[k] = { ...d, ...v };
    else out[k] = v;
  }
  for (const k of Object.keys(style)) if (!(k in out)) out[k] = style[k];
  return out;
}

/**
 * The sky dome (M_SKY): an inverted sphere that follows the camera, drawn first.
 * @param {object} THREE
 * @param {object} shared shared uniform objects (uses `uOutMax`)
 * @returns {{mesh: object, apply: (style: object, extras?: object) => void, dispose: () => void}}
 */
export function createSky(THREE, shared) {
  const uniforms = {
    uSkyTop: { value: new THREE.Color() }, uSkyHorizon: { value: new THREE.Color() }, uSkyBottom: { value: new THREE.Color() },
    uStars: { value: 0 }, uGlow: { value: new THREE.Vector4(1, 0, 2, 0) }, uGlowCol: { value: new THREE.Color() },
    uOutMax: shared.uOutMax,
  };
  const mat = new THREE.ShaderMaterial({
    name: 'M_SKY', vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms, side: THREE.BackSide,
    depthWrite: false, depthTest: true, fog: false,
  });
  const geo = new THREE.SphereGeometry(1400, 24, 12);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'sky';
  mesh.renderOrder = -100;
  mesh.frustumCulled = false;
  return {
    mesh,
    /**
     * Apply a venue's sky parameters.
     * @param {object} style resolved VenueStyle
     * @param {{glow?: object}} [extras] the venue instance's `sky` field
     */
    apply(style, extras = {}) {
      uniforms.uSkyTop.value.set(style.sky.top);
      uniforms.uSkyHorizon.value.set(style.sky.horizon);
      uniforms.uSkyBottom.value.set(style.sky.bottom);
      uniforms.uStars.value = style.sky.stars || 0;
      const glow = extras.glow || style.sky.glow;
      if (glow) {
        const len = Math.hypot(glow.dir[0], glow.dir[1]) || 1;
        uniforms.uGlow.value.set(glow.dir[0] / len, glow.dir[1] / len, glow.width || 2, glow.gain || 0);
        uniforms.uGlowCol.value.set(glow.color);
      } else {
        uniforms.uGlow.value.w = 0;
      }
    },
    /** Free the dome. */
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * The default ground plane (M_GROUND): a dark gridded floor lit by the pools, fading to fog beyond the track's box.
 * @param {object} THREE
 * @param {object} ctx venue build context (needs `shared`, `bounds`, `groundY`, `envCube`, `style`)
 * @param {{margin?: number, fadeStart?: number, fadeEnd?: number}} [opts]
 * @returns {object} THREE.Mesh (dispose its geometry and material when done)
 */
export function createGround(THREE, ctx, opts = {}) {
  const b = ctx.bounds;
  const margin = opts.margin || 420;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const hx = (b.maxX - b.minX) / 2;
  const hz = (b.maxZ - b.minZ) / 2;
  const g = ctx.style.ground || DEFAULT_STYLE.ground;
  const mat = new THREE.ShaderMaterial({
    name: 'M_GROUND', vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG,
    uniforms: {
      ...ctx.shared,
      uGroundA: { value: new THREE.Color(g.a) }, uGroundB: { value: new THREE.Color(g.b) },
      uGroundBox: { value: new THREE.Vector4(cx, cz, hx, hz) },
      uGroundGrid: { value: new THREE.Vector4(g.fine, g.bold, opts.fadeStart || 250, opts.fadeEnd || 400) },
      uEnv: ctx.envCube(), uGroundGloss: { value: g.gloss },
    },
  });
  const geo = new THREE.PlaneGeometry(2 * (hx + margin), 2 * (hz + margin));
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, ctx.groundY, cz);
  mesh.name = 'ground';
  mesh.renderOrder = -20;
  mesh.frustumCulled = false;
  return mesh;
}

function nearTrack(track, x, z, r) {
  const r2 = r * r;
  for (let i = 0; i < track.N; i += 2) {
    const dx = track.x[i] - x;
    const dz = -track.y[i] - z;
    if (dx * dx + dz * dz < r2) return true;
  }
  return false;
}

/**
 * The neutral default venue: gridded floor, a ring of light masts for depth and parallax, four light pools.
 * Used for every venue id that has no registered module.
 */
export const defaultVenue = Object.freeze({
  id: 'default',
  style: DEFAULT_STYLE,
  /**
   * @param {object} ctx venue build context (see the header of this file)
   * @returns {object} VenueInstance
   */
  build(ctx) {
    const { THREE, track, bounds, groundY, geom } = ctx;
    const group = new THREE.Group();
    group.name = 'venue:default';
    const ground = createGround(THREE, ctx);
    group.add(ground);

    // Light masts on a rounded rectangle 30 m outside the deck's box: dark poles with a bright lamp bar on top.
    const dark = createMeshBuilder();
    const glow = createMeshBuilder();
    const poleCol = [0.012, 0.014, 0.022];
    const lampCol = [2.6, 2.9, 3.6];
    const accent = [new THREE.Color(ctx.style.neonL), new THREE.Color(ctx.style.neonR)];
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const hx = (bounds.maxX - bounds.minX) / 2 + 30;
    const hz = (bounds.maxZ - bounds.minZ) / 2 + 30;
    const per = 4 * (hx + hz);
    const count = Math.max(8, Math.min(22, Math.round(per / 75)));
    const masts = [];
    for (let k = 0; k < count; k++) {
      let u = ((k + 0.5) / count) * per;
      let x;
      let z;
      if (u < 2 * hx) { x = cx - hx + u; z = cz - hz; } else if ((u -= 2 * hx) < 2 * hz) { x = cx + hx; z = cz - hz + u; } else if ((u -= 2 * hz) < 2 * hx) { x = cx + hx - u; z = cz + hz; } else { u -= 2 * hx; x = cx - hx; z = cz + hz - u; }
      if (nearTrack(track, x, z, geom.dims.WB + 10)) continue;
      const h = 16 + ((k * 7) % 5) * 1.5;
      const yaw = Math.atan2(cx - x, cz - z); // faces the centre of the track
      const ux = [Math.cos(yaw), 0, -Math.sin(yaw)];
      const uz = [Math.sin(yaw), 0, Math.cos(yaw)];
      dark.prism(x, z, groundY, groundY + h, 0.45, 0.28, 4, yaw + Math.PI / 4, poleCol);
      dark.box([x, groundY + h + 0.15, z], ux, [0, 1, 0], uz, 2.2, 0.15, 0.3, poleCol);
      glow.box([x + uz[0] * 0.2, groundY + h - 0.02, z + uz[2] * 0.2], ux, [0, 1, 0], uz, 1.9, 0.05, 0.22, lampCol);
      const ac = accent[k & 1];
      glow.box([x, groundY + h * 0.5, z], ux, [0, 1, 0], uz, 0.5, 0.04, 0.5, [ac.r * 1.6, ac.g * 1.6, ac.b * 1.6]);
      masts.push({ x, z, h });
    }
    const toMesh = (built, material, name) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(built.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(built.normals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(built.colors, 3));
      geo.setIndex(new THREE.BufferAttribute(built.indices, 1));
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = name;
      mesh.frustumCulled = false;
      return mesh;
    };
    const propMat = ctx.patchLit(new THREE.MeshLambertMaterial({ name: 'M_PROP', vertexColors: true }));
    const lampMat = new THREE.ShaderMaterial({
      name: 'M_NEON(venue)', vertexShader: NEON_VERT, fragmentShader: NEON_FRAG, uniforms: { ...ctx.shared, uGain: { value: 1 } },
      vertexColors: true,
    });
    const poles = toMesh(dark.finish(), propMat, 'masts');
    const lamps = toMesh(glow.finish(), lampMat, 'mast-lamps');
    group.add(poles, lamps);

    // Pools: a cool white wash over the start straight, three tinted washes across the rest of the box.
    const g = geom.gantry;
    const spanX = bounds.maxX - bounds.minX;
    const spanZ = bounds.maxZ - bounds.minZ;
    const long = spanX >= spanZ;
    const third = (f, off) => (long
      ? { x: bounds.minX + spanX * f, z: cz + spanZ * off }
      : { x: cx + spanX * off, z: bounds.minZ + spanZ * f });
    const r = Math.max(46, Math.min(90, Math.max(spanX, spanZ) * 0.3));
    const pools = [
      { x: g.pool[0], y: groundY, z: g.pool[2], color: '#D6DEFF', intensity: 1.7, r: 50 },
      { ...third(0.14, 0.2), y: groundY, color: '#8C7BFF', intensity: 1.5, r },
      { ...third(0.5, -0.25), y: groundY, color: '#6FC8FF', intensity: 1.2, r },
      { ...third(0.86, 0.2), y: groundY, color: '#FF8CC8', intensity: 1.3, r },
    ];
    return {
      group,
      pools,
      masts,
      dispose() {
        for (const m of [ground, poles, lamps]) {
          m.geometry.dispose();
          m.material.dispose();
        }
        if (group.parent) group.parent.remove(group);
      },
    };
  },
});
