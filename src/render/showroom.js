// Voltline render — the garage showroom (04 §9.9): one car on a turntable in a dark studio, an orbit camera with
// drag, inertia and per-upgrade presets, the reveal orbit of a new car. It has its own scene, its own car factory
// and its own lighting uniforms, so a race that is loaded at the same time is neither touched nor needed.
// It draws through the renderer's post chain (bloom, tone map, grade). Three.js is injected.
//
//   const room = createShowroom(THREE, { gl, post, info, canvas })
//   room.show({ carId, paint, paint2, finish, livery, glow, focus, reveal, silhouette, az, el, dist })
//   room.frame(realDt, { dx, dy, active }, rect)      // rect: optional free area in CSS px to centre the car in

import { POOLS_FN, POOL_COUNT, injectPools } from './shaders/common.js';
import { getCarDef } from './geom/carDefs.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };
const wrapDeg = (a) => ((a + 180) % 360 + 360) % 360 - 180;

/** Orbit parameters at the two ends of the aspect blend (04 §9.9). */
export const SHOWROOM = Object.freeze({
  portrait: Object.freeze({ dist: 8.2, fov: 38, shiftX: 0, shiftY: 0.22, freeW: 1, freeH: 0.56 }),
  landscape: Object.freeze({ dist: 7.0, fov: 30, shiftX: 0.18, shiftY: 0, freeW: 0.64, freeH: 1 }),
  target: Object.freeze([0, 0.55, 0]),
  idleSpeed: 12, idleEl: 16, elMin: 6, elMax: 35, friction: 3, resume: 3, presetEase: 0.5,
  floorR: 9, tableR: 3.4, reveal: Object.freeze({ seconds: 2, from: 200, to: 35 }),
  // Metres of scene the free area must hold across (a 4 m car at any azimuth, with margins), and the share of it
  // that must fit vertically (half-height / width). The camera backs away from 04's distance only when needed.
  fitWidth: 6.0, fitTall: 0.3,
  dragAz: 0.35, dragEl: 0.2, // degrees per CSS pixel
  backEase: 3, // 1/s: how fast the look-at point and framing return to the whole car after a preset is cancelled
});

/**
 * Camera presets per garage context (04 §9.9): azimuth and elevation in degrees, distance in metres (portrait).
 * Additions to 04: `aim`, the part of the car looked at (resolved per car from its definition: the front wheel on
 * the camera's side, the guide blade, the rear axle, the tail), and `frame`, the metres that must stay in view —
 * so the wheel close-up is a close-up of the wheel and not of the door, on any screen.
 */
export const SHOWROOM_PRESETS = Object.freeze({
  motor: Object.freeze({ az: 150, el: 10, dist: 6.5, aim: 'rear', frame: 4.6 }),
  tires: Object.freeze({ az: 70, el: 6, dist: 4.2, aim: 'wheel', frame: 2.3 }),
  magnet: Object.freeze({ az: 15, el: 4, dist: 5.5, aim: 'guide', frame: 3.0 }),
  brakes: Object.freeze({ az: 55, el: 8, dist: 4.6, aim: 'wheel', frame: 2.5 }),
  cap: Object.freeze({ az: 180, el: 22, dist: 6.0, aim: 'tail', frame: 4.2 }),
  chassis: Object.freeze({ az: 90, el: 10, dist: 7.5, aim: 'centre', frame: 5.6 }),
  paint: Object.freeze({ az: 35, el: 18, dist: 8.2, aim: 'centre', frame: 6.0 }),
});
const PRESET_ALIASES = { capacitor: 'cap', boost: 'cap', tyres: 'tires', guide: 'magnet' };

/**
 * The point a preset looks at, in showroom space (the car sits with its centre on the turntable axis, nose
 * toward +X, its right side toward +Z, the camera of every preset on the +Z side).
 * @param {string} aim 'wheel' | 'guide' | 'rear' | 'tail' | 'centre'
 * @param {object|null} def car definition (src/render/geom/carDefs.js), for the wheel positions
 * @param {number[]} [out]
 * @returns {number[]} `[x, y, z]`
 */
export function presetAim(aim, def, out = [0, 0, 0]) {
  const w = def && def.wheels ? def.wheels : { front: { x: 1.28, r: 0.31, track: 1.56 }, rear: { x: -1.3, r: 0.31, track: 1.56 } };
  const T = SHOWROOM.target;
  out[0] = T[0]; out[1] = T[1]; out[2] = T[2];
  if (aim === 'wheel') { out[0] = w.front.x; out[1] = w.front.r * 1.1; out[2] = w.front.track / 2; }
  else if (aim === 'guide') { out[0] = 1.45; out[1] = 0.22; out[2] = 0; }
  else if (aim === 'rear') { out[0] = w.rear.x * 0.75; out[1] = 0.5; out[2] = 0.2; }
  else if (aim === 'tail') { out[0] = -1.2; out[1] = 0.62; out[2] = 0; }
  return out;
}

/**
 * The orbit state machine, separate from Three.js so it can be tested in Node.
 * @returns {object} `{ az, el, dist, tx, ty, tz, frame, light, setPreset, reveal, pin, update }` (angles in degrees,
 *   `dist` in metres, `tx/ty/tz` the look-at point, `frame` the metres that must stay in view)
 */
export function createOrbit() {
  const S = SHOWROOM;
  const T = SHOWROOM.target;
  const o = {
    az: 35, el: S.idleEl, dist: SHOWROOM.portrait.dist, // metres, as 04 §9.9 gives them (the caller backs off for narrow screens)
    tx: T[0], ty: T[1], tz: T[2], frame: S.fitWidth,
    light: 1, velAz: 0, sinceDrag: 99, preset: null, presetT: 1, fromAz: 0, fromEl: 0, fromDist: SHOWROOM.portrait.dist, held: false,
    from: [T[0], T[1], T[2], S.fitWidth], to: [T[0], T[1], T[2], S.fitWidth],
    revealT: -1, pinned: false,

    /**
     * Ease to a context preset (0.5 s), or back to the idle orbit with `null`.
     * @param {string|null} name key of SHOWROOM_PRESETS (aliases: capacitor, boost, tyres, guide)
     * @param {number[]} [aim] the preset's look-at point for this car (`presetAim`); default: the car's centre
     * @returns {void}
     */
    setPreset(name, aim) {
      const key = name && (SHOWROOM_PRESETS[name] ? name : PRESET_ALIASES[name]);
      const p = key ? SHOWROOM_PRESETS[key] : null;
      const ax = p && aim ? aim[0] : T[0];
      const ay = p && aim ? aim[1] : T[1];
      const az = p && aim ? aim[2] : T[2];
      const fr = p ? (p.frame || S.fitWidth) : S.fitWidth;
      if (p === o.preset && ax === o.to[0] && ay === o.to[1] && az === o.to[2]) return;
      o.from[0] = o.tx; o.from[1] = o.ty; o.from[2] = o.tz; o.from[3] = o.frame;
      o.to[0] = ax; o.to[1] = ay; o.to[2] = az; o.to[3] = fr;
      if (p !== o.preset || !p) { o.fromAz = o.az; o.fromEl = o.el; o.fromDist = o.dist; }
      o.preset = p;
      o.presetT = 0;
      o.held = !!p;
      o.velAz = 0;
    },

    /** Start the 2 s reveal orbit (az 200° → 35°, lights fading up). */
    reveal() {
      o.revealT = 0;
      o.light = 0;
      o.preset = null;
      o.held = false;
      o.velAz = 0;
      o.tx = T[0]; o.ty = T[1]; o.tz = T[2]; o.frame = S.fitWidth;
    },

    /**
     * Pin the camera (screenshots): no idle motion until the next drag.
     * @param {number} az degrees
     * @param {number} [el] degrees
     * @param {number} [dist] metres (default: the idle distance)
     * @returns {void}
     */
    pin(az, el, dist) {
      o.az = az;
      if (el !== undefined) o.el = el;
      o.dist = dist === undefined ? -1 : dist;
      o.pinned = true;
      o.preset = null;
      o.held = false;
      o.revealT = -1;
      o.light = 1;
      o.velAz = 0;
      o.tx = T[0]; o.ty = T[1]; o.tz = T[2]; o.frame = S.fitWidth;
    },

    /**
     * Advance the orbit.
     * @param {number} dt seconds (already clamped by the caller)
     * @param {{dx:number, dy:number, active:boolean}|null} drag pointer movement since the last frame, CSS px
     * @param {number} [idle] idle orbit distance for the current aspect, metres
     * @returns {void}
     */
    update(dt, drag, idle = SHOWROOM.portrait.dist) {
      if (o.dist <= 0 && !o.pinned) o.dist = idle;
      const dragging = !!drag && (drag.active || drag.dx !== 0 || drag.dy !== 0);
      if (o.revealT >= 0) {
        if (dragging) { o.revealT = -1; o.light = 1; } else {
          o.revealT += dt;
          const u = clamp(o.revealT / S.reveal.seconds, 0, 1);
          const e = 1 - (1 - u) * (1 - u) * (1 - u);
          o.az = mix(S.reveal.from, S.reveal.to, e);
          o.el = S.idleEl;
          o.dist = idle;
          o.light = smooth(u * 1.4);
          if (u >= 1) { o.revealT = -1; o.sinceDrag = S.resume - 0.8; }
          return;
        }
      }
      o.light = Math.min(1, o.light + dt * 2.5);
      if (o.preset && o.held && !dragging && !o.pinned) {
        o.sinceDrag += dt;
        o.presetT = Math.min(1, o.presetT + dt / S.presetEase);
        const e = smooth(o.presetT);
        o.az = wrapDeg(o.fromAz + wrapDeg(o.preset.az - o.fromAz) * e);
        o.el = mix(o.fromEl, o.preset.el, e);
        o.dist = mix(o.fromDist, o.preset.dist, e);
        o.tx = mix(o.from[0], o.to[0], e); o.ty = mix(o.from[1], o.to[1], e); o.tz = mix(o.from[2], o.to[2], e);
        o.frame = mix(o.from[3], o.to[3], e);
        return;
      }
      // No preset (or it was cancelled): the look-at point and the framing glide back to the whole car.
      const kb = Math.min(1, dt * S.backEase);
      o.tx += (T[0] - o.tx) * kb; o.ty += (T[1] - o.ty) * kb; o.tz += (T[2] - o.tz) * kb;
      o.frame += (S.fitWidth - o.frame) * kb;
      if (dragging) {
        // A drag cancels a preset and takes over the camera.
        o.held = false;
        o.preset = null;
        o.pinned = false;
        o.presetT = 1;
        o.sinceDrag = 0;
        const dAz = -drag.dx * S.dragAz;
        o.az = wrapDeg(o.az + dAz);
        o.el = clamp(o.el + drag.dy * S.dragEl, S.elMin, S.elMax);
        if (dt > 0) o.velAz = mix(o.velAz, dAz / dt, 0.5);
        return;
      }
      if (o.pinned) return;
      o.sinceDrag += dt;
      // Inertia after a drag, then the idle turn resumes (eased in) and the elevation drifts home.
      o.velAz *= Math.exp(-S.friction * dt);
      const turn = smooth((o.sinceDrag - S.resume) / 0.8);
      o.az = wrapDeg(o.az + (o.velAz + S.idleSpeed * turn) * dt);
      o.el += (S.idleEl - o.el) * turn * Math.min(1, dt * 1.5);
      o.dist += (idle - o.dist) * Math.min(1, dt * 3);
    },
  };
  return o;
}
const FLOOR_VERT = /* glsl */`
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

// M_GROUND variant of 04 §9.9: dark disc, Fresnel reflection of the studio cube, a turntable with a glowing rim,
// a soft contact shadow and the underglow of the car. The disc fades out at its rim so it has no edge.
const FLOOR_FRAG = /* glsl */`
precision highp float;
uniform vec3 uPoolPos[${POOL_COUNT}];
uniform vec3 uPoolCol[${POOL_COUNT}];
uniform float uPoolR[${POOL_COUNT}];
uniform float uOutMax;
uniform samplerCube uEnv;
uniform vec3 uRail;
uniform vec3 uBack;
uniform vec4 uCar;      // half length, half width, shadow strength, underglow strength
uniform float uLight;
uniform float uTime;
varying vec3 vWorld;
${POOLS_FN}
void main() {
  float r = length(vWorld.xz);
  vec3 V = normalize(cameraPosition - vWorld);
  float table = 1.0 - smoothstep(${SHOWROOM.tableR.toFixed(2)} - 0.03, ${SHOWROOM.tableR.toFixed(2)}, r);
  vec3 alb = mix(vec3(0.0030, 0.0044, 0.0103), vec3(0.0052, 0.0070, 0.0140), table);   // #0A0E1A, the table a shade lighter
  // Fine concentric grooves and 24 index marks on the turntable.
  float groove = 0.5 + 0.5 * sin(r * 46.0);
  alb *= mix(1.0, 0.82 + 0.18 * groove, table);
  float ang = atan(vWorld.z, vWorld.x);
  float tick = smoothstep(0.035, 0.0, abs(fract(ang * 24.0 / 6.2831853 + 0.5) - 0.5)) * smoothstep(0.30, 0.0, abs(r - 3.05) - 0.02);
  vec3 c = alb * (vlPools(vWorld) * 7.0 + 0.8) * uLight;
  // Satin reflection of the studio lights with a Fresnel floor: a blurred mip of the cube, so the strip lights
  // read as a soft sheen and not as hard-edged shapes on the floor.
  vec3 R = reflect(-V, vec3(0.0, 1.0, 0.0));
  float F = 0.035 + 0.965 * pow(1.0 - max(V.y, 0.0), 5.0);
  c += textureCube(uEnv, R, 4.0).rgb * F * (0.40 + 0.15 * table) * uLight;
  // Contact shadow and underglow, in the car's frame (the car does not turn: the camera orbits).
  vec2 q = vWorld.xz / vec2(uCar.x, uCar.y);
  float sh = exp(-dot(q, q) * 1.25);
  c *= 1.0 - uCar.z * sh;
  c += uRail * uCar.w * exp(-dot(q, q) * 1.9) * (0.9 + 0.1 * sin(uTime * 2.0));
  // The rim of the turntable glows in the car's rail colour; a faint second ring further out.
  float rim = smoothstep(0.055, 0.0, abs(r - ${SHOWROOM.tableR.toFixed(2)}));
  float halo = exp(-abs(r - ${SHOWROOM.tableR.toFixed(2)}) * 4.0) * 0.035;
  c += uRail * (rim * 1.8 + halo + tick * 0.22) * (0.25 + 0.75 * uLight);
  float edge = 1.0 - smoothstep(${(SHOWROOM.floorR * 0.62).toFixed(2)}, ${SHOWROOM.floorR.toFixed(2)}, r);
  c = mix(uBack, c, edge);
  gl_FragColor = vec4(min(c, vec3(uOutMax)), 1.0);
}
`;

const BACK_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;
// Vertical gradient #05070D → #121829 (04 §9.9).
const BACK_FRAG = /* glsl */`
precision highp float;
uniform float uLight;
varying vec3 vDir;
void main() {
  // A lit studio cyclorama, not a void: dark floor, a soft bright band just above the horizon, a dimmer zenith.
  // The paint reflects it through the environment cube. (Linear values above the final pass's contrast clip:
  // they display as about #10101A, #2C3349, #454D67 and #242937.)
  float y = normalize(vDir).y;
  vec3 floorC = vec3(0.034, 0.034, 0.038);
  vec3 horizon = vec3(0.050, 0.055, 0.074);
  vec3 band = vec3(0.072, 0.080, 0.112);
  vec3 zenith = vec3(0.044, 0.047, 0.058);
  vec3 c = y < 0.0 ? mix(horizon, floorC, smoothstep(0.0, 0.25, -y))
    : mix(mix(horizon, band, smoothstep(0.0, 0.3, y)), zenith, smoothstep(0.3, 0.95, y));
  gl_FragColor = vec4(c * (0.4 + 0.6 * uLight), 1.0);
}
`;
const STRIP_FRAG = /* glsl */`
precision highp float;
uniform float uLight;
uniform float uGain;
void main() {
  gl_FragColor = vec4(vec3(uGain * uLight), 1.0);
}
`;

/**
 * Create the showroom.
 * @param {object} THREE the Three.js module
 * @param {object} env
 * @param {object} env.gl THREE.WebGLRenderer
 * @param {object} env.post the renderer's post chain (`beginScene`, `setView`, `sceneTarget`, `finish`, `hdr`)
 * @param {object} env.info the renderer's info object (`width`, `height`, `calls`, `triangles` are read / written)
 * @param {HTMLCanvasElement} env.canvas the canvas (CSS size for drag scale and the framing rect)
 * @param {Function} [env.carFactory] `(THREE) → factory`, for tests; default: src/render/cars.js, then placeholders
 * @returns {object} `{ show, frame, dispose, orbit, scene, camera, state }`
 */
export function createShowroom(THREE, env) {
  const { gl, post, info, canvas } = env;
  const hdr = post.hdr !== false;
  // The showroom's own lighting uniforms (same names as the renderer's shared set, different objects).
  const lit = {
    uPoolPos: { value: Array.from({ length: POOL_COUNT }, () => new THREE.Vector3()) },
    uPoolCol: { value: Array.from({ length: POOL_COUNT }, () => new THREE.Vector3()) },
    uPoolR: { value: new Array(POOL_COUNT).fill(1) },
    uOutMax: { value: hdr ? 1e4 : 1.0 },
  };
  lit.uPoolPos.value[0].set(0, 0, 0);
  lit.uPoolR.value[0] = 8;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.3, 200);
  const key = new THREE.DirectionalLight(0xffffff, 1.3);
  key.position.set(-0.4, 1, -0.5).multiplyScalar(30); // light travels along (0.4, −1, 0.5)
  scene.add(key, key.target);
  const fill = new THREE.HemisphereLight(0x8fa4d8, 0x05070d, 0.25);
  scene.add(fill);

  const uLight = { value: 1 };
  const uTime = { value: 0 };
  const disposables = [];
  const own = (x) => { disposables.push(x); return x; };

  // ---- studio: gradient dome and three strip lights (14 × 1.2 m at 6 m: left, right, overhead) ----
  const dome = new THREE.Mesh(own(new THREE.SphereGeometry(90, 24, 12)), own(new THREE.ShaderMaterial({
    name: 'M_SKY(studio)', vertexShader: BACK_VERT, fragmentShader: BACK_FRAG, uniforms: { uLight }, side: THREE.BackSide, depthWrite: false,
  })));
  dome.renderOrder = -100;
  dome.frustumCulled = false;
  const stripGain = { value: 4 };
  const stripMat = own(new THREE.ShaderMaterial({
    name: 'M_NEON(studio)', vertexShader: BACK_VERT, fragmentShader: STRIP_FRAG, uniforms: { uLight, uGain: stripGain }, side: THREE.DoubleSide,
  }));
  const strips = new THREE.Group();
  const stripGeo = own(new THREE.PlaneGeometry(14, 1.2));
  for (const [x, y, z, rx, rz] of [[0, 6.4, 0, Math.PI / 2, 0], [0, 6, -7.5, Math.PI / 2 - 0.5, 0], [0, 6, 7.5, Math.PI / 2 + 0.5, 0]]) {
    const m = new THREE.Mesh(stripGeo, stripMat);
    m.position.set(x, y, z);
    m.rotation.set(rx, 0, rz);
    strips.add(m);
  }
  scene.add(dome, strips);

  // The studio cube, rendered once from the dome and the strips (re-rendered after a context restore).
  const envRT = own(new THREE.WebGLCubeRenderTarget(128, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
  }));
  const cubeCam = new THREE.CubeCamera(0.5, 200, envRT);
  cubeCam.position.set(0, 0.8, 0);
  let envRestores = -1;

  // ---- floor ----
  const floorUniforms = {
    ...lit, uEnv: { value: envRT.texture }, uRail: { value: new THREE.Color(0.03, 0.6, 1) },
    uBack: { value: new THREE.Vector3(0.0015, 0.0021, 0.0040) }, uCar: { value: new THREE.Vector4(2.5, 1.25, 0.9, 0.5) }, uLight, uTime,
  };
  const floorGeo = own(new THREE.CircleGeometry(SHOWROOM.floorR, 64));
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, own(new THREE.ShaderMaterial({ name: 'M_GROUND(showroom)', vertexShader: FLOOR_VERT, fragmentShader: FLOOR_FRAG, uniforms: floorUniforms })));
  floor.renderOrder = -10;
  scene.add(floor);

  // ---- car ----
  let factory = null;
  let factoryPromise = null;
  let car = null;
  let shown = null; // the look that is on stage
  let wanted = null; // the latest look asked for
  let lastShow = Promise.resolve();
  let token = 0;
  let disposed = false;
  let clock = 0;
  const orbit = createOrbit();
  const poseArgs = { x: 1.4, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, slide: 0, spin: 0, speed: 0, brake: 0.12, boost: 0, edge: 0, over: 0, time: 0 };
  const fullRect = { x: 0, y: 0, w: 1, h: 1 };
  const view = {
    rect: fullRect, focusY: 0.5, tiltGain: 0, vpx: 0.5, vpy: 0.5, boostFx: 0, speedFx: 0, tint: [1, 1, 1], tintAmt: 0,
    flash: [1, 1, 1], flashAmt: 0, rotate180: false, dim: 0,
  };
  const viewList = [view];
  const grade = { exposure: 1.0, saturation: 1.05, contrast: 1.04, vignette: 0.34, lift: [0.0015, 0.0021, 0.004], gain: [1, 1, 1] };
  const bg = new THREE.Color(0.0015, 0.0021, 0.0040);
  const target = new THREE.Vector3(SHOWROOM.target[0], SHOWROOM.target[1], SHOWROOM.target[2]);
  const aim3 = [0, 0, 0];
  const state = { carId: null, ready: false, model: 'none', preset: null, az: 35, el: 16, dist: 8.2, frames: 0 };

  const getFactory = () => {
    if (factory) return Promise.resolve(factory);
    if (!factoryPromise) {
      const hook = (f) => {
        if (f.setShaderHook) {
          f.setShaderHook((shader, kind) => {
            if (kind !== 'car' && kind !== 'wheel') return;
            injectPools(shader, lit, { worldVarying: 'vVlWorld', irradianceMarker: '//<vl_irradiance>', parsMarker: '//<vl_pars>', outputMarker: '//<vl_output>' });
          }, 'vl-showroom-1');
        }
        if (f.setRimColor) f.setRimColor('#9FB4FF');
        if (f.wheels) scene.add(f.wheels);
        return f;
      };
      const placeholder = () => import('./debug.js').then((d) => { state.model = 'placeholder'; return hook(d.createPlaceholderCarFactory(THREE, { shared: lit })); });
      factoryPromise = (env.carFactory
        ? Promise.resolve(env.carFactory(THREE)).then((f) => { state.model = 'custom'; return hook(f); })
        : import('./cars.js').then((m) => { state.model = 'cars.js'; return hook(m.createCarFactory(THREE, { maxWheels: 8 })); }).catch((err) => {
          console.warn('[voltline showroom] cars.js not usable, using a placeholder car:', err && err.message ? err.message : err);
          return placeholder();
        })
      ).then((f) => { factory = f; return f; });
    }
    return factoryPromise;
  };

  const sig = (l) => `${l.paint}|${l.paint2}|${l.finish}|${l.livery}`;
  const applyLook = (look) => {
    if (disposed) return;
    const sameCar = car && shown && shown.carId === look.carId;
    if (sameCar) {
      if (sig(shown) !== sig(look) && car.setLook) car.setLook({ paint: look.paint, paint2: look.paint2, finish: look.finish, livery: look.livery });
      if (shown.glow !== look.glow && car.setGlow) car.setGlow(look.glow);
    } else {
      if (car) car.dispose();
      car = null;
      try {
        car = factory.build({ carId: look.carId, paint: look.paint, paint2: look.paint2, finish: look.finish, livery: look.livery, glow: look.glow });
        scene.add(car.root);
      } catch (err) {
        console.warn(`[voltline showroom] car "${look.carId}" failed to build:`, err && err.message ? err.message : err);
      }
    }
    shown = { carId: look.carId, paint: look.paint, paint2: look.paint2, finish: look.finish, livery: look.livery, glow: look.glow, silhouette: !!look.silhouette };
    state.carId = look.carId;
    state.ready = !!car;
  };

  const renderEnv = () => {
    floor.visible = false;
    if (car) car.root.visible = false;
    const wheels = factory && factory.wheels;
    if (wheels) wheels.visible = false;
    const light = uLight.value;
    uLight.value = 1;
    const saveClear = gl.autoClear;
    const saveEnv = scene.environment;
    scene.environment = null;
    gl.autoClear = true;
    gl.setClearColor(bg, 1);
    cubeCam.update(gl, scene);
    gl.autoClear = saveClear;
    scene.environment = saveEnv || envRT.texture;
    uLight.value = light;
    floor.visible = true;
    if (car) car.root.visible = true;
    if (wheels) wheels.visible = true;
    gl.setRenderTarget(null);
  };

  const api = {
    scene,
    camera,
    orbit,
    state,

    /**
     * Put a car on the turntable, or change its look / the camera context.
     * @param {object} look
     * @param {string} look.carId one of the ten car ids
     * @param {*} [look.paint] cosmetic ids, `#RRGGBB` or params (see cars.js `build`)
     * @param {*} [look.paint2]
     * @param {*} [look.finish]
     * @param {*} [look.livery]
     * @param {*} [look.glow]
     * @param {string|null} [look.focus] camera preset: motor | tires | magnet | brakes | cap | chassis | paint; null = idle orbit
     * @param {boolean} [look.reveal] play the 2 s reveal orbit (new car)
     * @param {boolean} [look.silhouette] a locked car: lit only by its own lights and the rim of the table
     * @param {number} [look.az] pin the camera (degrees) — for stills; with optional `el` and `dist` (metres)
     * @param {boolean} [look.fallback] the app's default car for a menu backdrop: ignored when the last look asked
     *   for was the same car without this flag (the garage drives the stage itself: focus preset, silhouette,
     *   paint preview, and it sets its look before the app applies the backdrop)
     * @returns {Promise<void>} resolves when the car is on stage
     */
    show(look) {
      if (disposed || !look || !look.carId) return Promise.resolve();
      if (look.fallback && wanted && !wanted.fallback && wanted.carId === look.carId) return lastShow;
      wanted = { ...look };
      const my = ++token;
      const changedCar = !shown || shown.carId !== look.carId;
      if (look.reveal) orbit.reveal();
      else if (look.az !== undefined) orbit.pin(look.az, look.el, look.dist);
      else {
        if (orbit.pinned) orbit.pinned = false;
        const key = look.focus && (SHOWROOM_PRESETS[look.focus] ? look.focus : PRESET_ALIASES[look.focus]);
        orbit.setPreset(look.focus || null, key ? presetAim(SHOWROOM_PRESETS[key].aim, getCarDef(look.carId), aim3) : null);
        if (changedCar && shown) orbit.light = Math.min(orbit.light, 0.35); // a quick fade-up on a car swap
      }
      state.preset = look.focus || null;
      lastShow = getFactory().then(() => {
        if (my !== token || disposed) return;
        applyLook(wanted);
      });
      return lastShow;
    },

    /**
     * Draw one frame of the showroom to the canvas.
     * @param {number} [realDt] real seconds since the last frame (the menu clock advances by min(realDt, 1/30))
     * @param {{dx:number, dy:number, active:boolean}} [drag] pointer movement since the last frame, CSS px
     * @param {{x:number, y:number, width:number, height:number}} [rect] free area of the screen in CSS px: the car is
     *   centred in it. Default: 04 §9.9 (image shifted up by 22 % in portrait, left by 18 % in landscape)
     * @returns {void}
     */
    frame(realDt = 1 / 60, drag, rect) {
      if (disposed) return;
      const dt = clamp(realDt, 0, 1 / 30);
      clock += dt;
      uTime.value = clock;
      const W = Math.max(1, info.width);
      const H = Math.max(1, info.height);
      const A = W / H;
      const q = clamp((A - 0.75) / 0.55, 0, 1);
      const P = SHOWROOM.portrait;
      const L = SHOWROOM.landscape;
      const idle = mix(P.dist, L.dist, q);
      orbit.update(dt, drag || null, idle);
      camera.fov = mix(P.fov, L.fov, q);
      // Framing: the car is centred in the free part of the screen (the garage's `rect`, else 04 §9.9: the upper
      // part in portrait, the left part in landscape), and the camera keeps 04's distance unless that free area
      // could not hold `orbit.frame` metres across (and a share of it high): then it backs away (same FOV).
      let fw = mix(P.freeW, L.freeW, q);
      let fh = mix(P.freeH, L.freeH, q);
      let sx = mix(P.shiftX, L.shiftX, q) * W;
      let sy = mix(P.shiftY, L.shiftY, q) * H;
      if (rect && rect.width > 0 && rect.height > 0) {
        const cw = canvas.clientWidth || W;
        const ch = canvas.clientHeight || H;
        fw = clamp(rect.width / cw, 0.05, 1);
        fh = clamp(rect.height / ch, 0.05, 1);
        sx = (0.5 - (rect.x + rect.width / 2) / cw) * W;
        sy = (0.5 - (rect.y + rect.height / 2) / ch) * H;
      }
      const tanH = Math.tan(camera.fov * DEG / 2);
      const needW = (orbit.frame / 2) / (tanH * A * fw);
      const needH = (orbit.frame * SHOWROOM.fitTall) / (tanH * fh);
      const dist = Math.max(orbit.dist > 0 ? orbit.dist : idle, needW, needH);
      target.set(orbit.tx, orbit.ty, orbit.tz);
      const az = orbit.az * DEG;
      const el = orbit.el * DEG;
      camera.position.set(target.x + dist * Math.cos(el) * Math.cos(az), target.y + dist * Math.sin(el), target.z + dist * Math.cos(el) * Math.sin(az));
      camera.up.set(0, 1, 0);
      camera.lookAt(target);
      camera.aspect = A;
      camera.setViewOffset(W, H, sx, sy, W, H);
      camera.updateMatrixWorld(true);

      const silhouette = !!(shown && shown.silhouette);
      const lightK = orbit.light * (silhouette ? 0.06 : 1);
      uLight.value = orbit.light;
      key.intensity = 1.3 * lightK;
      fill.intensity = 0.25 * lightK;
      scene.environmentIntensity = lightK;
      lit.uPoolCol.value[0].set(1.2 * lightK, 1.2 * lightK, 1.2 * lightK);
      lit.uPoolPos.value[0].set(0, 0, 0);
      if (car) {
        poseArgs.time = clock;
        poseArgs.spin = 0;
        car.setPose(poseArgs);
        if (car.light && car.light.color) floorUniforms.uRail.value.copy(car.light.color);
        floorUniforms.uCar.value.set(2.45, 1.2, 0.88, silhouette ? 0.08 : 0.22);
      } else {
        floorUniforms.uCar.value.set(2.45, 1.2, 0, 0);
      }
      state.az = orbit.az; state.el = orbit.el; state.dist = dist;

      if (envRestores !== info.contextRestores) {
        envRestores = info.contextRestores;
        scene.environment = envRT.texture;
        renderEnv();
      }
      gl.info.reset();
      post.beginScene(bg);
      post.setView(post.sceneTarget, fullRect);
      gl.render(scene, camera);
      gl.setRenderTarget(null);
      post.finish({ time: clock, views: viewList, grade, bloomStrength: 0.8 });
      info.calls = gl.info.render.calls;
      info.triangles = gl.info.render.triangles;
      state.frames++;
    },

    /** Free the car, the studio and the environment cube. */
    dispose() {
      if (disposed) return;
      disposed = true;
      if (car) car.dispose();
      if (factory) factory.dispose();
      for (const d of disposables) d.dispose();
      scene.environment = null;
    },
  };
  return api;
}
