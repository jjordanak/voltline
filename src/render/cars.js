// Voltline render — car instances (04 §5): one body draw call per car (M_CAR), one instanced draw for every wheel
// (M_WHEEL), the hologram look (M_HOLO), the pose node tree of §5.9 and the deslot tumble of §8.6.
//
// Three.js is injected (`createCarFactory(THREE)`), so this file has no import of its own from 'three'.
// Nothing here reads or writes sim or save state.

import { buildCarGeometry, lightPositions } from './geom/carGeom.js';
import { getCarDef } from './geom/carDefs.js';
import { buildWheelGeometry } from './geom/wheelGeom.js';
import { paintCarTextures, paintWheelAtlas, WHEEL_STYLES } from './carAtlas.js';
import { resolvePaint, resolveFinish, resolveLivery, resolveGlow, defaultLook, evalGlow } from './cosmetics.js';
import { createTumble, tumbleScale } from './carTumble.js';
import { CAR_VERT_PARS, CAR_VERT_MAIN, CAR_FRAG_PARS, CAR_FRAG_EMISSIVE, WHEEL_VERT_PARS, WHEEL_VERT_UV,
  WHEEL_FRAG_PARS, WHEEL_FRAG_TINT, WHEEL_FRAG_EMISSIVE, HOLO_VERT, HOLO_FRAG } from './carShaders.js';

/** The guide sits this far ahead of the car centre (04 §5.1). */
export const GUIDE_X = 1.4;
/** Height of the tumble's rigid-body centre above the model origin. */
export const TUMBLE_CENTRE_Y = 0.45;
/** Layer of the mirrored LOD1 proxies for the road reflection buffer (04 §4.5). Normal cameras do not see it. */
export const REFLECTION_LAYER = 2;
/** Above this speed (m/s) the spin-blurred wheel art is used (04 §5.10). */
export const WHEEL_BLUR_SPEED = 28;

const HEAD_COL = '#FFF4DC';
const TAIL_COL = '#FF1E2A';
const RIM_TINT = '#C9CED8';
const HEAD_GAIN = 2.2;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * One critically damped spring step (ω = 14 rad/s) for the render-only body motion of 04 §5.9.
 * @param {{roll:number, rollV:number, pitch:number, pitchV:number, lift:number, liftV:number}} m state (start at zeros)
 * @param {number} dt real frame time, s
 * @param {{v:number, kappa:number, aLong:number, load:number}} c speed, signed lane curvature (+ = left turn),
 *   longitudinal acceleration, vertical load factor (1 = normal, < 0.7 = light over a crest)
 * @returns {object} `m`, whose `roll`, `pitch`, `lift` go to `setPose({ bodyRoll, bodyPitch, lift })`
 */
export function stepBodyMotion(m, dt, c) {
  const w = 14;
  const h = Math.min(Math.max(dt, 0), 0.05);
  const targetRoll = Math.min(0.07, Math.max(-0.07, c.v * c.v * c.kappa * 0.0022));
  const targetPitch = Math.min(0.04, Math.max(-0.05, (c.aLong || 0) * 0.0016));
  const targetLift = 0.22 * Math.min(1, Math.max(0, (0.7 - (c.load === undefined ? 1 : c.load)) / 0.5));
  // Semi-implicit Euler, written out per channel: this runs per car per frame and must not allocate.
  m.rollV += (w * w * (targetRoll - m.roll) - 2 * w * m.rollV) * h;
  m.roll += m.rollV * h;
  m.pitchV += (w * w * (targetPitch - m.pitch) - 2 * w * m.pitchV) * h;
  m.pitch += m.pitchV * h;
  m.liftV += (w * w * (targetLift - m.lift) - 2 * w * m.liftV) * h;
  m.lift += m.liftV * h;
  return m;
}

/** A fresh body-motion state for `stepBodyMotion`. */
export function newBodyMotion() {
  return { roll: 0, rollV: 0, pitch: 0, pitchV: 0, lift: 0, liftV: 0 };
}

/**
 * Create the car factory.
 * @param {object} THREE the Three.js module (0.187)
 * @param {{maxWheels?: number, anisotropy?: number, wheelSegments?: number}} [opts] `maxWheels` instances in the
 *   shared wheel mesh (default 32 = 8 cars)
 * @returns {object} `{ build, wheels, setShaderHook, setRimColor, triangles, dispose }` — see docs/status/cars.md
 */
export function createCarFactory(THREE, opts = {}) {
  const maxWheels = opts.maxWheels || 32;
  const anisotropy = opts.anisotropy || 4;
  const geoCache = new Map();
  const liveMaterials = new Set();
  const liveCars = new Set();
  let hook = null;
  let hookKey = '';
  const shared = { uRimCol: { value: new THREE.Color(0, 0, 0) } };

  const toGeometry = (g) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(g.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    geo.userData.triangles = g.triangles;
    return geo;
  };

  const geometryFor = (carId, lod) => {
    const key = `${carId}:${lod}`;
    let geo = geoCache.get(key);
    if (!geo) {
      geo = toGeometry(buildCarGeometry(getCarDef(carId), { lod }));
      geoCache.set(key, geo);
    }
    return geo;
  };

  const canvasTexture = (canvas, srgb) => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = anisotropy;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    return t;
  };

  const runHook = (shader, kind, material) => {
    if (hook) hook(shader, kind, material);
  };

  // ---- M_WHEEL: one InstancedMesh for every wheel of every car ----
  const wheelGeo = toGeometry(buildWheelGeometry({ segments: opts.wheelSegments || 16 }));
  const aCell = new THREE.InstancedBufferAttribute(new Float32Array(maxWheels), 1);
  const aTint = new THREE.InstancedBufferAttribute(new Float32Array(maxWheels * 3), 3);
  const aGlow = new THREE.InstancedBufferAttribute(new Float32Array(maxWheels * 3), 3);
  for (const a of [aCell, aTint, aGlow]) a.setUsage(THREE.DynamicDrawUsage);
  wheelGeo.setAttribute('aCell', aCell);
  wheelGeo.setAttribute('aTint', aTint);
  wheelGeo.setAttribute('aGlow', aGlow);
  const wheelArt = paintWheelAtlas(512);
  const wheelAlbedo = canvasTexture(wheelArt.albedo, true);
  const wheelOrm = canvasTexture(wheelArt.orm, false);
  const wheelMat = new THREE.MeshStandardMaterial({ map: wheelAlbedo, roughnessMap: wheelOrm, metalnessMap: wheelOrm, roughness: 1, metalness: 1 });
  wheelMat.name = 'M_WHEEL';
  wheelMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WHEEL_VERT_PARS}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n${WHEEL_VERT_UV}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${CAR_VERT_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WHEEL_FRAG_PARS}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${WHEEL_FRAG_TINT}`)
      .replace('#include <emissivemap_fragment>', WHEEL_FRAG_EMISSIVE)
      .replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n//<vl_irradiance>')
      .replace('#include <opaque_fragment>', '//<vl_output>\n#include <opaque_fragment>');
    runHook(shader, 'wheel', wheelMat);
  };
  wheelMat.customProgramCacheKey = () => `vl-wheel-1|${hookKey}`;
  liveMaterials.add(wheelMat);
  const wheels = new THREE.InstancedMesh(wheelGeo, wheelMat, maxWheels);
  wheels.name = 'voltline-wheels';
  wheels.frustumCulled = false;
  wheels.count = 0;
  wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const freeSlots = [];
  for (let i = maxWheels - 1; i >= 0; i--) freeSlots.push(i);
  const usedSlots = new Set();
  const ZERO = new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1);
  const takeSlot = () => {
    const s = freeSlots.pop();
    if (s === undefined) return -1;
    usedSlots.add(s);
    wheels.setMatrixAt(s, ZERO);
    let top = 0;
    for (const u of usedSlots) if (u + 1 > top) top = u + 1;
    wheels.count = top;
    return s;
  };
  const dropSlot = (s) => {
    if (s < 0 || !usedSlots.has(s)) return;
    usedSlots.delete(s);
    freeSlots.push(s);
    freeSlots.sort((a, b) => b - a);
    wheels.setMatrixAt(s, ZERO);
    wheels.instanceMatrix.needsUpdate = true;
    let top = 0;
    for (const u of usedSlots) if (u + 1 > top) top = u + 1;
    wheels.count = top;
  };

  // ---- materials ----
  const makeCarMaterial = (tex, uniforms, env) => {
    const m = new THREE.MeshStandardMaterial({ map: tex.albedo, roughnessMap: tex.orm, metalnessMap: tex.orm, roughness: 1, metalness: 1 });
    m.name = 'M_CAR';
    m.envMapIntensity = env;
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${CAR_VERT_PARS}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${CAR_VERT_MAIN}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${CAR_FRAG_PARS}`)
        .replace('#include <emissivemap_fragment>', CAR_FRAG_EMISSIVE)
        .replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n//<vl_irradiance>')
        .replace('#include <opaque_fragment>', 'outgoingLight *= uOutGain;\n//<vl_output>\n#include <opaque_fragment>');
      runHook(shader, 'car', m);
    };
    m.customProgramCacheKey = () => `vl-car-1|${hookKey}`;
    liveMaterials.add(m);
    return m;
  };

  const makeHoloMaterial = (uniforms) => {
    const m = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
      vertexShader: HOLO_VERT,
      fragmentShader: HOLO_FRAG,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: true,
    });
    Object.assign(m.uniforms, uniforms);
    m.name = 'M_HOLO';
    m.onBeforeCompile = (shader) => runHook(shader, 'holo', m);
    m.customProgramCacheKey = () => `vl-holo-1|${hookKey}`;
    liveMaterials.add(m);
    return m;
  };

  const dropMaterial = (m) => {
    if (!m) return;
    liveMaterials.delete(m);
    m.dispose();
  };

  const scratch = {
    m: new THREE.Matrix4(), q: new THREE.Quaternion(), v: new THREE.Vector3(), c: new THREE.Color(),
    glow: { r: 0, g: 0, b: 0, k: 1 },
  };

  /**
   * Build one car.
   * @param {object} spec
   * @param {string} spec.carId one of the ten car ids
   * @param {string|object} [spec.paint] paint id, `#RRGGBB` or params (default: the car's default look)
   * @param {string|object} [spec.paint2] second colour (livery and `paint2` parts)
   * @param {string|object} [spec.finish] finish id or params
   * @param {string|object} [spec.livery] livery id or params
   * @param {string|object} [spec.glow] rail-glow id, `#RRGGBB` or params
   * @param {number|string|null} [spec.number] race number for the roundels (none when omitted)
   * @param {boolean} [spec.isGhost] hologram only: LOD1 mesh, M_HOLO, no wheels, no textures
   * @param {string} [spec.ghostColor] hologram colour for a ghost (default `#F3F6FF`)
   * @param {0|1} [spec.lod] body LOD (default 0; 1 is for tools)
   * @returns {object} the car (see docs/status/cars.md for the full list of members)
   */
  const build = (spec) => {
    const def = getCarDef(spec.carId);
    const carId = def.id;
    const isGhost = !!spec.isGhost;
    const root = new THREE.Group();
    root.name = `car:${carId}`;
    root.rotation.order = 'YZX';
    const slide = new THREE.Group();
    slide.rotation.order = 'YZX';
    const body = new THREE.Group();
    body.rotation.order = 'YZX';
    body.position.set(-GUIDE_X, 0, 0);
    root.add(slide);
    slide.add(body);

    const railColor = new THREE.Color();
    const light = { color: railColor, strip: 1.4, head: HEAD_GAIN, tail: 0.5, boost: 0 };
    const uniforms = {
      uMask: { value: null },
      uHeadCol: { value: new THREE.Color(HEAD_COL) }, uHead: { value: HEAD_GAIN },
      uTailCol: { value: new THREE.Color(TAIL_COL) }, uTail: { value: 0.5 },
      uStripCol: { value: new THREE.Color() }, uStrip: { value: 1.4 },
      uRimCol: shared.uRimCol,
      uRailTint: { value: new THREE.Color(0, 0, 0) },
      uShiftCol: { value: new THREE.Color() }, uShiftAmt: { value: 0 },
      uEmGain: { value: 1 }, uOutGain: { value: 1 },
    };
    const holoUniforms = { uColor: { value: new THREE.Color(spec.ghostColor || '#F3F6FF') }, uGain: { value: 1 }, uTime: { value: 0 } };

    let look = null;
    let glowParams = resolveGlow(spec.glow);
    let wireColor = null; // Neon Wire: the strips take the paint colour
    let tex = null;
    let canvases = null;
    let material = null;
    let mesh = null;
    let holo = null;
    let holoMat = null;
    let holoFixedColor = isGhost || !!spec.ghostColor;
    let ghostOn = isGhost;
    // Hologram layers (R2-RENDER-01): `ghostOn` / `ghostGain` (re-slot ghost, beam-in, elimination: `setGhost`),
    // `flashGain` (the ghostEnd flash over the solid car: `setHoloFlash`) and `fadeGain` (the near-camera fade,
    // decided per view: `setCamFade`). The fade wins while it is on; turning it off restores the other layers.
    let ghostGain = 1;
    let flashGain = 0;
    let fadeGain = 0;
    let proxy = null;
    let mirror = null;
    let proxyMat = null;
    let tumble = null;
    let tumbleT = 0;
    let tumbleAt = 0; // time of the last updateTumble
    let peek = null; // a second copy of the flight for peekTumble
    let disposed = false;
    const slots = [-1, -1, -1, -1];
    const axles = [def.wheels.front, def.wheels.rear];
    const tint = new THREE.Color(RIM_TINT);
    const cellBase = Math.max(0, WHEEL_STYLES.indexOf(def.wheels.style));
    const state = { travel: 0, speed: 0, spin: null };

    const resolveLook = (s) => {
      const d = defaultLook(carId);
      const livery = resolveLivery(s.livery ?? d.livery, carId);
      return {
        paint: resolvePaint(s.paint ?? d.paint, d.paint),
        paint2: resolvePaint(s.paint2 ?? d.paint2, d.paint2),
        finish: resolveFinish(s.finish ?? d.finish),
        livery,
        number: s.number,
      };
    };

    const applyLook = () => {
      const painted = paintCarTextures({ def, paint: look.paint, paint2: look.paint2, finish: look.finish, livery: look.livery,
        number: look.number, into: canvases });
      canvases = { albedo: painted.albedo, orm: painted.orm, mask: painted.mask };
      if (!tex) {
        tex = { albedo: canvasTexture(painted.albedo, true), orm: canvasTexture(painted.orm, false), mask: canvasTexture(painted.mask, false) };
        uniforms.uMask.value = tex.mask;
      } else {
        tex.albedo.needsUpdate = true;
        tex.orm.needsUpdate = true;
        tex.mask.needsUpdate = true;
      }
      const f = look.finish;
      // Neon Wire is a black body: no colour shift. A Master livery forces the paint, so the paint's own shift goes too.
      const plain = f.wire || !!look.livery.forcePaint;
      const shiftTo = plain ? null : look.paint.shiftTo || (f.pearl ? painted.paint2Hex : null);
      uniforms.uShiftAmt.value = shiftTo ? Math.max(look.paint.shiftAmt || 0, f.pearl || 0) : 0;
      if (shiftTo) uniforms.uShiftCol.value.set(shiftTo);
      wireColor = f.wire ? new THREE.Color(look.paint.color) : null;
      tint.set(def.wheels.tint === 'paint2' ? painted.paint2Hex : RIM_TINT);
      if (material) material.envMapIntensity = f.env;
      return f.env;
    };

    const ensureHolo = () => {
      if (holo) return;
      holoMat = makeHoloMaterial(holoUniforms);
      // A Time Attack / link ghost is LOD1 (04 §5.5). A racing car's hologram (re-slot ghost, near-camera fade)
      // uses the car's own LOD0 body: on the faceted LOD1 every face had one Fresnel value and the car read as a
      // flat neon box (R2-RENDER-01; deviation in docs/DECISIONS.md).
      holo = new THREE.Mesh(geometryFor(carId, isGhost ? 1 : 0), holoMat);
      holo.name = 'holo';
      holo.renderOrder = 5;
      holo.visible = false;
      body.add(holo);
    };

    if (isGhost) {
      ensureHolo();
      holo.visible = true;
    } else {
      look = resolveLook(spec);
      const env = applyLook();
      material = makeCarMaterial(tex, uniforms, env);
      mesh = new THREE.Mesh(geometryFor(carId, spec.lod === 1 ? 1 : 0), material);
      mesh.name = 'body';
      body.add(mesh);
      for (let i = 0; i < 4; i++) slots[i] = takeSlot();
    }

    const syncWheels = () => {
      if (mesh === null) return;
      root.updateWorldMatrix(true, true);
      const hide = ghostOn || fadeGain > 0 || !root.visible;
      const blur = state.speed > WHEEL_BLUR_SPEED ? 8 : 0;
      const glowOn = def.wheels.glow ? 1.6 * light.strip / 1.4 : 0;
      for (let i = 0; i < 4; i++) {
        const s = slots[i];
        if (s < 0) continue;
        if (hide) { wheels.setMatrixAt(s, ZERO); continue; }
        const ax = axles[i >> 1];
        const sign = (i & 1) ? -1 : 1;
        const ang = state.spin !== null ? -state.spin : -state.travel / ax.r;
        const c = Math.cos(ang) * ax.r;
        const sn = Math.sin(ang) * ax.r;
        // local = T(axle) · Rz(spin) · [Ry(π) on the left] · S(r, r, width)
        scratch.m.set(
          sign * c, -sn, 0, ax.x,
          sign * sn, c, 0, ax.r,
          0, 0, sign * ax.width, sign * ax.track / 2,
          0, 0, 0, 1,
        );
        scratch.m.premultiply(body.matrixWorld);
        wheels.setMatrixAt(s, scratch.m);
        aCell.array[s] = cellBase + blur;
        aTint.array[s * 3] = tint.r; aTint.array[s * 3 + 1] = tint.g; aTint.array[s * 3 + 2] = tint.b;
        aGlow.array[s * 3] = railColor.r * glowOn; aGlow.array[s * 3 + 1] = railColor.g * glowOn; aGlow.array[s * 3 + 2] = railColor.b * glowOn;
      }
      wheels.instanceMatrix.needsUpdate = true;
      aCell.needsUpdate = true;
      aTint.needsUpdate = true;
      aGlow.needsUpdate = true;
    };

    const syncLights = (p) => {
      const t = p.time || 0;
      const g = evalGlow(glowParams, t, scratch.glow);
      railColor.setRGB(g.r, g.g, g.b, THREE.SRGBColorSpace).multiplyScalar(g.k);
      const edge = p.edge || 0;
      const boost = p.boost || 0;
      let strip = 1.4 + 0.8 * edge + 2.6 * boost;
      if ((p.over || 0) > 0) strip *= 0.6 + 0.4 * Math.sin(40 * t);
      const tail = 0.5 + 3.5 * smooth(0.05, 0.4, p.brake || 0);
      light.strip = strip;
      light.tail = tail;
      light.boost = boost;
      uniforms.uStrip.value = strip;
      uniforms.uTail.value = tail;
      if (wireColor) uniforms.uStripCol.value.copy(wireColor).multiplyScalar(g.k);
      else uniforms.uStripCol.value.copy(railColor);
      if (p.railTint) uniforms.uRailTint.value.copy(p.railTint);
      holoUniforms.uTime.value = t;
      if (!holoFixedColor) holoUniforms.uColor.value.copy(railColor);
    };

    const syncMirror = () => {
      if (!mirror) return;
      // mirror = S · slide · body with S = diag(1, −1, 1): the body reflected in the road plane of the root frame.
      slide.updateMatrix();
      body.updateMatrix();
      mirror.matrix.set(1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1).multiply(slide.matrix).multiply(body.matrix);
      mirror.matrixWorldNeedsUpdate = true;
      mirror.visible = !ghostOn && !(fadeGain > 0) && !tumble;
    };

    // Mesh / hologram visibility and the hologram gain from the three layers.
    const syncHolo = () => {
      const fade = fadeGain > 0 && !isGhost;
      const holoOn = ghostOn || fade || flashGain > 0;
      if (holoOn) ensureHolo();
      if (mesh) mesh.visible = !ghostOn && !fade;
      if (holo) holo.visible = holoOn;
      holoUniforms.uGain.value = fade ? fadeGain : !ghostOn && flashGain > 0 ? flashGain : ghostGain;
    };

    const car = {
      carId,
      def,
      root,
      body,
      isGhost,
      light,
      /** Static facts the road shader and the cameras need (model space, metres). */
      spec: Object.freeze({
        length: 4.0,
        width: 1.8,
        guideX: GUIDE_X,
        head: Object.freeze(lightPositions(def, 'head')),
        tail: Object.freeze(lightPositions(def, 'tail')),
        wheelbase: def.wheels.front.x - def.wheels.rear.x,
      }),
      triangles: { lod0: geometryFor(carId, 0).userData.triangles, lod1: geometryFor(carId, 1).userData.triangles },
      get mesh() { return mesh; },
      get holo() { return holo; },
      get material() { return material; },
      get holoMaterial() { return holoMat; },

      /**
       * Pose the car and update its lights and wheels (04 §5.6, §5.9). Call once per rendered frame.
       * Position / angles are ignored while a tumble is running (use `updateTumble`).
       * @param {object} p
       * @param {number} p.x Three world position of the GUIDE point G
       * @param {number} p.y
       * @param {number} p.z
       * @param {number} p.heading base yaw ψ0, radians about +Y (0 = +X, CCW seen from above)
       * @param {number} [p.pitch] road pitch about Z, + = nose up
       * @param {number} [p.roll] road roll about X (= −atan(tanBank))
       * @param {number} [p.slide] slide angle `phi` about the guide, radians
       * @param {number} [p.bodyRoll] render-only lean, radians (see `stepBodyMotion`)
       * @param {number} [p.bodyPitch] render-only dive / squat, radians
       * @param {number} [p.lift] tail lift over a crest, metres at 2.8 m behind the guide
       * @param {number} [p.travel] distance rolled, metres (e.g. the interpolated progress `p`): wheel angle = travel / r
       * @param {number} [p.spin] explicit wheel angle in radians (overrides `travel`)
       * @param {number} [p.speed] m/s; above 28 the blurred wheel art is used
       * @param {number} [p.brake] brakeLvl 0 … 1 (tail lights)
       * @param {number} [p.boost] boost glow 0 … 1 (already enveloped: 60 ms up, 250 ms down)
       * @param {number} [p.edge] edge 0 … 1
       * @param {number} [p.over] > 0 while over the limit (strip flicker)
       * @param {number} [p.time] renderTime, s (glow animation, flicker, hologram scan lines)
       * @param {object} [p.railTint] THREE.Color (linear) of the rail under the car
       */
      setPose(p) {
        if (!tumble) {
          root.position.set(p.x || 0, p.y || 0, p.z || 0);
          root.rotation.set(p.roll || 0, p.heading || 0, p.pitch || 0);
          const lift = p.lift || 0;
          slide.rotation.set(0, p.slide || 0, lift ? -Math.atan(lift / 2.8) : 0);
          body.position.set(-GUIDE_X, 0, 0);
          body.rotation.set(p.bodyRoll || 0, 0, p.bodyPitch || 0);
        }
        if (p.travel !== undefined) state.travel = p.travel;
        state.spin = p.spin === undefined ? null : p.spin;
        if (p.speed !== undefined) state.speed = p.speed;
        syncLights(p);
        syncMirror();
        syncWheels();
      },

      /**
       * Change paint, second colour, finish, livery or number (repaints the three canvases in place).
       * @param {{paint?:*, paint2?:*, finish?:*, livery?:*, number?:*}} next fields omitted keep their value
       */
      setLook(next) {
        if (isGhost || disposed) return;
        const d = defaultLook(carId);
        if (next.paint !== undefined) look.paint = resolvePaint(next.paint, d.paint);
        if (next.paint2 !== undefined) look.paint2 = resolvePaint(next.paint2, d.paint2);
        if (next.finish !== undefined) look.finish = resolveFinish(next.finish);
        if (next.livery !== undefined) look.livery = resolveLivery(next.livery, carId);
        if (next.number !== undefined) look.number = next.number;
        applyLook();
      },

      /**
       * Change the rail glow.
       * @param {string|object} glow rail-glow id, `#RRGGBB` or params
       */
      setGlow(glow) {
        glowParams = resolveGlow(glow);
      },

      /**
       * Switch between the solid car and its hologram (re-slot ghost, beam-in: 04 §5.8).
       * @param {boolean} on
       * @param {{color?: string|object|null, gain?: number}} [o] `color`: hex or THREE.Color; null / omitted = the
       *   rail colour, tracked every frame. `gain` multiplies the brightness (0.6 near the player, 3 for the flash).
       */
      setGhost(on, o = {}) {
        if (disposed) return;
        ghostOn = isGhost ? true : !!on;
        if (o.color !== undefined) {
          holoFixedColor = o.color !== null;
          if (o.color !== null) holoUniforms.uColor.value.set(o.color);
        }
        if (o.gain !== undefined) ghostGain = o.gain;
        syncHolo();
        syncMirror();
        syncWheels();
      },

      /**
       * Near-camera fade (R1-RENDER-11, R2-RENDER-01): draw this car as a faint hologram of its own body for the
       * view about to be rendered, whatever its ghost state; 0 restores the car. Cheap when nothing changes, so the
       * renderer may call it before every view's pass.
       * @param {number} gain hologram gain while faded (0 = not faded)
       */
      setCamFade(gain) {
        const g = gain > 0 ? gain : 0;
        if (disposed || isGhost || g === fadeGain) return;
        const was = fadeGain > 0;
        fadeGain = g;
        syncHolo();
        if (was !== g > 0) { syncMirror(); syncWheels(); }
      },

      /** Current near-camera fade gain (0 = not faded). */
      get camFade() { return fadeGain; },

      /**
       * The ghostEnd flash (04 §5.8): the hologram drawn over the solid car at this gain; 0 ends it.
       * @param {number} gain
       */
      setHoloFlash(gain) {
        if (disposed) return;
        flashGain = gain > 0 ? gain : 0;
        syncHolo();
      },

      /**
       * Hologram brightness and colour without toggling it.
       * @param {{color?: string|object|null, gain?: number}} o
       */
      setHolo(o) {
        if (o.color !== undefined) {
          holoFixedColor = o.color !== null;
          if (o.color !== null) holoUniforms.uColor.value.set(o.color);
        }
        if (o.gain !== undefined) ghostGain = o.gain;
        syncHolo();
      },

      /**
       * Uniform scale of the body about the car centre (ghostEnd pop 1.06 → 1.0, tumble shrink).
       * @param {number} s
       */
      setBodyScale(s) {
        body.scale.setScalar(s);
        syncMirror();
        syncWheels();
      },

      /**
       * Show or hide the whole car including its wheels.
       * @param {boolean} v
       */
      setVisible(v) {
        root.visible = !!v;
        syncWheels();
      },

      /**
       * Start the deslot tumble (04 §8.6) from the car's current pose.
       * @param {object} o
       * @param {number} o.v speed at the deslot, m/s
       * @param {number} o.vFrac v / top speed
       * @param {number} o.side +1 when the outside of the corner is to the left
       * @param {number} o.groundY venue ground height
       * @param {number} o.r1 draw from `mulberry32(hash32(raceSeed, carIndex, deslotCount))`
       * @param {number} o.r2 second draw
       * @param {number} [o.heading] road heading at the deslot (default: the car's current base yaw)
       * @param {number} [o.roadY] road height at the launch point (default: the guide's y)
       * @param {number[]} [o.pos] start of the car centre (default: the centre of the car as posed, so nothing jumps)
       * @param {Function} [o.floor] collision floor under the car (carTumble.js `createDeckFloor`)
       * @param {number} [o.T] rules.deslotTime: with it, `updateTumble` also shrinks the car over T−0.55 … T−0.40
       * @returns {object} the tumble (`advance(t)`), should a caller want to query it
       */
      startTumble(o) {
        root.updateWorldMatrix(true, true);
        const c = scratch.v.set(0, TUMBLE_CENTRE_Y, 0).applyMatrix4(body.matrixWorld);
        const q = body.getWorldQuaternion(scratch.q);
        tumble = createTumble({
          pos: o.pos || [c.x, c.y, c.z],
          quat: [q.x, q.y, q.z, q.w],
          heading: o.heading === undefined ? root.rotation.y : o.heading,
          v: o.v, vFrac: o.vFrac, side: o.side, groundY: o.groundY,
          roadY: o.roadY === undefined ? root.position.y : o.roadY,
          r1: o.r1, r2: o.r2, floor: o.floor,
        });
        tumbleT = o.T || 0;
        slide.rotation.set(0, 0, 0);
        body.position.set(0, -TUMBLE_CENTRE_Y, 0);
        body.rotation.set(0, 0, 0);
        car.updateTumble(0);
        return tumble;
      },

      /**
       * Place the tumbling car `t` seconds after the deslot tick (deterministic in `t`).
       * @param {number} t
       * @param {(strength: number, time: number) => void} [onBounce] fires once per bounce with impact > 2 m/s
       * @returns {{bounces: number, atRest: boolean}|null} null when no tumble is running
       */
      updateTumble(t, onBounce) {
        if (!tumble) return null;
        tumbleAt = t;
        const s = tumble.advance(t, onBounce);
        root.position.set(s.x, s.y, s.z);
        root.quaternion.set(s.qx, s.qy, s.qz, s.qw);
        if (tumbleT) {
          const k = tumbleScale(t, tumbleT);
          // Scale about the rigid-body centre: the body node hangs TUMBLE_CENTRE_Y below it.
          body.scale.setScalar(k);
          body.position.set(0, -TUMBLE_CENTRE_Y * k, 0);
        }
        syncMirror();
        syncWheels();
        return s;
      },

      /**
       * Where the tumbling car's centre will be `dt` seconds after its last `updateTumble` (a separate copy of the
       * deterministic flight, so the car itself is not disturbed): the deslot camera aims its sight tests ahead.
       * @param {number} dt seconds ahead
       * @param {{x:number, y:number, z:number}} out
       * @returns {{x:number, y:number, z:number}|null} `out`, or null when no tumble is running
       */
      peekTumble(dt, out) {
        if (!tumble) return null;
        if (!peek || peek.init !== tumble.init) peek = createTumble(tumble.init);
        const s = peek.advance(tumbleAt + Math.max(0, dt));
        out.x = s.x; out.y = s.y; out.z = s.z;
        return out;
      },

      /** Leave tumble mode: the next `setPose` places the car normally again. */
      endTumble() {
        tumble = null;
        peek = null;
        tumbleT = 0;
        body.scale.setScalar(1);
        body.position.set(-GUIDE_X, 0, 0);
        root.rotation.set(0, 0, 0);
      },

      /** True while a tumble is running. */
      get tumbling() { return !!tumble; },

      /**
       * The mirrored LOD1 proxy for the road reflection buffer (04 §4.5), created on first use. It lives under the
       * car's own road frame with `scale.y = −1`, is on `REFLECTION_LAYER` only, and uses this car's M_CAR uniforms
       * with emissive ×1.5 and output ×0.5.
       * @returns {object} THREE.Mesh
       */
      getReflectionProxy() {
        if (proxy || isGhost) return proxy;
        proxyMat = makeCarMaterial(tex, { ...uniforms, uEmGain: { value: 1.5 }, uOutGain: { value: 0.5 } }, look.finish.env);
        proxyMat.name = 'M_CAR(reflection)';
        proxy = new THREE.Mesh(geometryFor(carId, 1), proxyMat);
        proxy.name = 'reflection-proxy';
        proxy.layers.set(REFLECTION_LAYER);
        mirror = new THREE.Group();
        mirror.matrixAutoUpdate = false;
        mirror.add(proxy);
        root.add(mirror);
        syncMirror();
        return proxy;
      },

      /** Free this car's textures, materials and wheel slots and detach it from its parent. */
      dispose() {
        if (disposed) return;
        disposed = true;
        liveCars.delete(car);
        for (let i = 0; i < 4; i++) { dropSlot(slots[i]); slots[i] = -1; }
        if (tex) { tex.albedo.dispose(); tex.orm.dispose(); tex.mask.dispose(); }
        dropMaterial(material);
        dropMaterial(holoMat);
        dropMaterial(proxyMat);
        if (root.parent) root.parent.remove(root);
      },
    };

    liveCars.add(car);
    syncLights({});
    syncWheels();
    return car;
  };

  return {
    build,
    /** The one InstancedMesh for all wheels. Add it to the scene root with an identity transform. */
    wheels,

    /**
     * Install the shared-chunk patch of the render core (fog, light pools). `fn(shader, kind, material)` runs at
     * the end of this module's own `onBeforeCompile` for `kind` = 'car' | 'wheel' | 'holo'. See docs/status/cars.md
     * for the markers and varyings it can rely on. Call before the first frame, or any time: live materials recompile.
     * @param {((shader: object, kind: string, material: object) => void)|null} fn
     * @param {string} [key] cache key for the patch; change it when the injected GLSL changes
     */
    setShaderHook(fn, key = 'hook') {
      hook = fn || null;
      hookKey = fn ? String(key) : '';
      for (const m of liveMaterials) m.needsUpdate = true;
    },

    /**
     * Venue rim-light colour shared by every car (04 §5.6 `uRimCol`).
     * @param {string|number|object} color hex or THREE.Color
     */
    setRimColor(color) {
      shared.uRimCol.value.set(color);
    },

    /**
     * Triangle counts of a car without building it.
     * @param {string} carId
     * @returns {{lod0: number, lod1: number, wheel: number}}
     */
    triangles(carId) {
      return { lod0: geometryFor(carId, 0).userData.triangles, lod1: geometryFor(carId, 1).userData.triangles,
        wheel: wheelGeo.userData.triangles };
    },

    /** Dispose everything the factory owns (every live car, shared geometry, the wheel mesh and its atlas). */
    dispose() {
      for (const c of Array.from(liveCars)) c.dispose();
      for (const g of geoCache.values()) g.dispose();
      geoCache.clear();
      wheelGeo.dispose();
      wheelAlbedo.dispose();
      wheelOrm.dispose();
      wheelMat.dispose();
      liveMaterials.clear();
      if (wheels.parent) wheels.parent.remove(wheels);
      wheels.dispose();
    },
  };
}
