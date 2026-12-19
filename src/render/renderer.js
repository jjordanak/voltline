// Voltline render — the renderer (04 §3): WebGLRenderer setup, race loading, the frame entry point, resize,
// quality, context loss. One object from `createRenderer(canvas)` (SPEC §5).
//
// Frame order (04 §3.5): interpolate cars → events → cameras → uniforms → reflection buffer → scene per view →
// post chain → governor. Render never writes to the sim, the save or the DOM (except its own canvas).

import * as THREE from 'three';
import { createPost } from './post.js';
import { TIERS, LADDER, GOVERNOR, createGovernor, initialStep, stepOfTier, governorInterval } from './quality.js';
import { createTrackView, REFLECTION_LAYER } from './track.js';
import { createSky, createGround, resolveStyle, defaultVenue } from './sky.js';
import { createCameraRig, CAMERA_MODES, carLocalBox, createViewFades } from './cameras.js';
import { createPlaceholderCarFactory } from './debug.js';
import { createShowroom } from './showroom.js';
import { POOL_COUNT, patchLitMaterial, injectPools } from './shaders/common.js';
import { ROAD_MAX_CARS } from './shaders/road.js';
import { interpolateCar } from './interp.js';
import { createDeckFloor } from './carTumble.js';
import { writeRoadUniforms } from './roadUniforms.js';
import { poseAt, sampleAt } from '../core/track/sample.js';
import { mulberry32, hash32 } from '../core/prng.js';
import { CAR_STUDIO, setLum, injectCarStudio } from './carStudio.js';

const DEG = Math.PI / 180;
const GUIDE = 1.4;
const INV_PI = 1 / Math.PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * Create the Voltline renderer on a canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {object} [opts]
 * @param {'auto'|'low'|'med'|'high'} [opts.quality] initial quality (default 'auto')
 * @param {'auto'|'placeholder'|Function} [opts.cars] car factory: 'auto' loads src/render/cars.js and falls back to
 *   placeholders; a function `(THREE, { shared }) → factory` is used as is
 * @param {Object<string, object>} [opts.venues] venue modules by id (see sky.js for the interface)
 * @param {boolean} [opts.forceLDR] run the LDR fallback even when float targets exist (testing)
 * @param {number} [opts.dprMax] extra cap on the device pixel ratio
 * @param {number} [opts.startStep] ladder index to start `auto` from (e.g. remembered by the app)
 * @returns {object} `{ loadRace, frame, resize, setQuality, dispose, info, registerVenue, addSystem, setCamera, setDim,
 *   setHud, setBrakeMarker, gl, scene, THREE }`
 * @throws {Error} when WebGL 2 is not available
 */
export function createRenderer(canvas, opts = {}) {
  let gl;
  try {
    gl = new THREE.WebGLRenderer({
      canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance',
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
    });
  } catch (err) {
    throw new Error(`Voltline needs WebGL 2 (${err && err.message ? err.message : err})`);
  }
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.NoToneMapping;
  gl.autoClear = false;
  gl.info.autoReset = false;
  const ctx = gl.getContext();
  const hdr = !opts.forceLDR && !!(ctx.getExtension('EXT_color_buffer_float') || ctx.getExtension('EXT_color_buffer_half_float'));
  const dbgInfo = ctx.getExtension('WEBGL_debug_renderer_info');
  const gpuName = dbgInfo ? String(ctx.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL)) : '';
  const software = /swiftshader|llvmpipe|software/i.test(gpuName);

  // ---- shared uniform objects: every custom and patched material holds these same objects ----
  const shared = {
    uTime: { value: 0 },
    uFogColor: { value: new THREE.Color(0, 0, 0) },
    uFogDensity: { value: 0.003 },
    uPoolPos: { value: Array.from({ length: POOL_COUNT }, () => new THREE.Vector3()) },
    uPoolCol: { value: Array.from({ length: POOL_COUNT }, () => new THREE.Vector3()) },
    uPoolR: { value: new Array(POOL_COUNT).fill(1) },
    uHemiSky: { value: new THREE.Color() },
    uHemiGround: { value: new THREE.Color() },
    uKeyDir: { value: new THREE.Vector3(0, -1, 0) },
    uKeyCol: { value: new THREE.Color() },
    uOutMax: { value: hdr ? 1e4 : 1.0 },
    // Car studio reflection (visual director): horizon band colour, overhead softbox colour (linear radiance).
    uCarStudioH: { value: new THREE.Color() },
    uCarStudioT: { value: new THREE.Color() },
  };

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0.003);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  const key = new THREE.DirectionalLight(0xffffff, 1);
  hemi.layers.enable(REFLECTION_LAYER);
  key.layers.enable(REFLECTION_LAYER);
  scene.add(hemi, key, key.target);
  const sky = createSky(THREE, shared);
  scene.add(sky.mesh);
  const carGroup = new THREE.Group();
  carGroup.name = 'cars';
  scene.add(carGroup);

  const post = createPost(THREE, gl, { hdr });
  const blackCubeRT = new THREE.WebGLCubeRenderTarget(1);
  const envUniform = { value: blackCubeRT.texture };
  const initBlackCube = () => {
    gl.setClearColor(0x000000, 1);
    for (let face = 0; face < 6; face++) {
      gl.setRenderTarget(blackCubeRT, face);
      gl.clear(true, false, false);
    }
    gl.setRenderTarget(null);
  };
  initBlackCube();
  let envRT = null;
  let cubeCam = null;
  let envDirty = false;

  // ---- quality ----
  const tierRange = hdr ? [0, LADDER.length - 1] : [stepOfTier('low'), LADDER.length - 1];
  let qualityMode = opts.quality || 'auto';
  const governor = createGovernor({
    step: qualityMode === 'auto'
      ? (opts.startStep === undefined ? initialStep({
        mobile: typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || ''),
        cores: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 4,
        memoryGb: typeof navigator !== 'undefined' ? navigator.deviceMemory : 4,
        software,
      }) : opts.startStep)
      : stepOfTier(qualityMode),
    min: tierRange[0], max: tierRange[1], enabled: qualityMode === 'auto',
  });
  let tier = TIERS[LADDER[governor.step].tier];
  let scale = LADDER[governor.step].scale;

  const info = {
    fps: 0, frameMs: 0, calls: 0, triangles: 0, sceneCalls: 0, sceneTriangles: 0, reflCalls: 0, postPasses: 0,
    tier: tier.name, step: governor.step, scale, quality: qualityMode, dpr: 1, width: 0, height: 0, sceneWidth: 0, sceneHeight: 0,
    hdr, msaa: 0, gpu: gpuName, software, contextLost: false, contextRestores: 0, programs: 0, geometries: 0, textures: 0,
    trackTriangles: 0, trackSections: 0, carsModel: 'none', venue: '', frames: 0,
  };

  // ---- race state ----
  const venues = { ...(opts.venues || {}) };
  const systems = [];
  let race = null; // { track, style, trackView, venue, cars[], rigs[], views[], seed, marks }
  let factory = null;
  let fallbackFactory = null;
  let carsModule = null;
  let cssW = 0;
  let cssH = 0;
  let lost = false;
  let disposed = false;
  let dim = 0;
  let flashScale = 1; // "Reduce flashing" (0.3) scales the core's GO / boost flashes; fx forwards its `flash` option
  let hudOn = true;
  let showroomObj = null; // garage scene (showroom.js), created on first use
  // What the post chain is set up for. The garage's hero car always renders at scale 1 with 4× MSAA (and at least
  // the medium tier's DPR cap) whatever tier the governor chose for races; the race tier is restored on its next frame.
  let stage = 'race';
  const showroomCfg = {};
  const postTier = () => (stage === 'showroom' ? Object.assign(showroomCfg, tier, { msaa: Math.max(tier.msaa, 4) }) : tier);
  const brakeMark = { s: 0, d: 0, on: 0 };
  // The renderer's own frame clock (the app's realDt is clamped and is one display beat even on paused redraws).
  const clockMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  let lastFrameAt = -1;
  let skipped = false;
  const cameraOverride = [null, null];
  const pose = {};
  const sample = {};
  const colTmp = new THREE.Color();
  const order = new Int32Array(ROAD_MAX_CARS);
  const roadArgs = { cars: null, order, track: null, hudOn: true, curTime: 0, time: 0, brakeMark };
  const fullRect = { x: 0, y: 0, w: 1, h: 1 };
  const viewOut = [
    { rect: { x: 0, y: 0, w: 1, h: 1 }, tint: [1, 1, 1], flash: [1, 1, 1] },
    { rect: { x: 0, y: 0, w: 1, h: 1 }, tint: [1, 1, 1], flash: [1, 1, 1] },
  ];
  const viewList = [];
  const poseArgs = {};
  const rigArgs = {};
  const idleCar = { s: 0, d: 0, v: 0, aLong: 0, boosting: false, over: 0, edge: 0 };
  const fades = createViewFades(THREE); // near-camera fade, per view (R2-RENDER-01)
  const gradeOut = { exposure: 1, saturation: 1, contrast: 1, vignette: 0.4, lift: [0, 0, 0], gain: [1, 1, 1] };

  const applyStyle = (style) => {
    shared.uFogColor.value.set(style.fog.color);
    shared.uFogDensity.value = style.fog.density;
    scene.fog.color.set(style.fog.color);
    scene.fog.density = style.fog.density;
    hemi.color.set(style.hemi.sky);
    hemi.groundColor.set(style.hemi.ground);
    hemi.intensity = style.hemi.intensity;
    key.color.set(style.key.color);
    key.intensity = style.key.intensity;
    const d = shared.uKeyDir.value.set(style.key.dir[0], style.key.dir[1], style.key.dir[2]).normalize();
    key.position.copy(d).multiplyScalar(-200);
    key.target.position.set(0, 0, 0);
    // The analytic twin of the two lights (stock materials turn irradiance into radiance with albedo / π).
    shared.uHemiSky.value.set(style.hemi.sky).multiplyScalar(style.hemi.intensity * INV_PI);
    shared.uHemiGround.value.set(style.hemi.ground).multiplyScalar(style.hemi.intensity * INV_PI);
    shared.uKeyCol.value.set(style.key.color).multiplyScalar(style.key.intensity * INV_PI);
    // Car studio reflection colours: a horizon band between the key light and the sky's horizon colour, and an
    // overhead softbox in the hemisphere's sky colour, both at a fixed luminance so every venue gets glossy paint.
    setLum(shared.uCarStudioH.value.set(style.key.color).lerp(colTmp.set(style.sky.horizon), 0.35), CAR_STUDIO.HORIZON);
    setLum(shared.uCarStudioT.value.set(style.hemi.sky).lerp(colTmp.set(style.key.color), 0.3), CAR_STUDIO.TOP);
    const g = style.grade;
    gradeOut.exposure = g.exposure;
    gradeOut.saturation = g.saturation;
    gradeOut.contrast = g.contrast;
    gradeOut.vignette = g.vignette;
    colTmp.set(g.lift);
    gradeOut.lift = [colTmp.r, colTmp.g, colTmp.b];
    // The gain is a display-space tint: use the authored sRGB numbers as they are.
    colTmp.set(g.gain);
    colTmp.convertLinearToSRGB();
    gradeOut.gain = [colTmp.r, colTmp.g, colTmp.b];
  };

  const setPools = (pools) => {
    for (let i = 0; i < 4; i++) {
      const p = pools && pools[i];
      if (!p) {
        shared.uPoolCol.value[i].set(0, 0, 0);
        shared.uPoolR.value[i] = 1;
        continue;
      }
      shared.uPoolPos.value[i].set(p.x, p.y, p.z);
      if (Array.isArray(p.color)) shared.uPoolCol.value[i].set(p.color[0], p.color[1], p.color[2]);
      else { colTmp.set(p.color); shared.uPoolCol.value[i].set(colTmp.r, colTmp.g, colTmp.b); }
      shared.uPoolCol.value[i].multiplyScalar(p.intensity === undefined ? 1 : p.intensity);
      shared.uPoolR.value[i] = p.r;
    }
    shared.uPoolCol.value[5].set(0, 0, 0);
    shared.uPoolR.value[5] = 1;
  };

  const renderEnv = () => {
    if (!race) return;
    const size = hdr ? tier.envSize : 64;
    if (!envRT || envRT.width !== size) {
      if (envRT) envRT.dispose();
      envRT = new THREE.WebGLCubeRenderTarget(size, {
        type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      });
      cubeCam = new THREE.CubeCamera(1, 1800, envRT);
    }
    const c = race.trackView.geom.center;
    cubeCam.position.set(c[0], c[1] + 6, c[2]);
    // Capture the venue and the track without cars, particles or reflections feeding back.
    envUniform.value = blackCubeRT.texture;
    scene.environment = null;
    carGroup.visible = false;
    const wheels = factory && factory.wheels;
    if (wheels) wheels.visible = false;
    for (const sys of systems) if (sys.group) sys.group.visible = false;
    race.trackView.setReflection(null, 1, 1);
    const saveClear = gl.autoClear;
    gl.autoClear = true;
    gl.setClearColor(scene.fog.color, 1);
    cubeCam.update(gl, scene);
    gl.autoClear = saveClear;
    carGroup.visible = true;
    if (wheels) wheels.visible = true;
    for (const sys of systems) if (sys.group) sys.group.visible = true;
    envUniform.value = envRT.texture;
    scene.environment = envRT.texture;
    envDirty = false;
  };

  const applyStep = (step) => {
    const rung = LADDER[step];
    const next = TIERS[rung.tier];
    const tierChanged = next !== tier;
    tier = next;
    scale = rung.scale;
    info.tier = tier.name;
    info.step = step;
    info.scale = scale;
    post.configure(postTier());
    if (race && tierChanged) {
      race.trackView.setTier(tier);
      if (race.venue.setTier) race.venue.setTier(tier);
      for (const sys of systems) if (sys.setTier) sys.setTier(tier);
      if (envRT && envRT.width !== (hdr ? tier.envSize : 64)) envDirty = true;
    }
    api.resize();
  };

  const resolveFactory = async () => {
    const want = opts.cars === undefined ? 'auto' : opts.cars;
    if (typeof want === 'function') return want(THREE, { shared });
    if (want === 'auto') {
      try {
        carsModule = await import('./cars.js');
        if (typeof carsModule.createCarFactory === 'function') {
          const f = carsModule.createCarFactory(THREE, {});
          info.carsModel = 'cars.js';
          return f;
        }
      } catch (err) {
        carsModule = null;
        console.warn('[voltline render] cars.js not usable, using placeholder cars:', err && err.message ? err.message : err);
      }
    }
    info.carsModel = 'placeholder';
    return createPlaceholderCarFactory(THREE, { shared });
  };

  const hookCars = (f) => {
    if (!f.setShaderHook) return;
    f.setShaderHook((shader, kind) => {
      if (kind !== 'car' && kind !== 'wheel') return;
      injectPools(shader, shared, {
        worldVarying: 'vVlWorld', irradianceMarker: '//<vl_irradiance>', parsMarker: '//<vl_pars>', outputMarker: '//<vl_output>',
      });
      if (kind === 'car') injectCarStudio(shader, shared);
    }, 'vl-pools-2');
  };

  const unloadRace = () => {
    if (!race) return;
    for (const sys of systems) if (sys.unload) sys.unload();
    for (const c of race.cars) c.obj.dispose();
    race.trackView.dispose();
    race.venue.dispose();
    scene.environment = null;
    envUniform.value = blackCubeRT.texture;
    race = null;
  };

  const makeViews = (views, n) => {
    const out = [];
    const list = views && views.length ? views : [{ carId: null, camera: 'chase' }];
    for (let i = 0; i < Math.min(2, list.length); i++) out.push({ ...list[i] });
    return out.slice(0, Math.max(1, Math.min(2, n ? out.length : 1)));
  };

  const api = {
    THREE,
    gl,
    scene,
    info,
    shared,
    /** Calibration multipliers (debug, and the hook for a future "bloom" setting): `{ bloom, exposure }`. */
    tune: { bloom: 1, exposure: 1 },

    /**
     * Register a venue module (see sky.js for the interface). Unknown venue ids use the neutral default venue.
     * @param {string} id venue id (`workshop`, `arcade`, …)
     * @param {{style: object, build: Function}} module
     */
    registerVenue(id, module) {
      venues[id] = module;
    },

    /**
     * Add a render system (effects, HUD-in-world, …). `sys.load(ctx)` runs at the end of every `loadRace`,
     * `sys.frame(fctx)` every frame after the cameras are placed and before anything is drawn.
     * Optional: `group` (hidden while the environment cube is captured), `unload()`, `setTier(tier)`, `dispose()`.
     * @param {object} sys
     */
    addSystem(sys) {
      systems.push(sys);
      if (race && sys.load) sys.load(race.ctx);
    },

    /**
     * Build everything for a race: venue, track, cars, environment cube, cameras.
     * @param {object} cfg
     * @param {object} cfg.track compiled Track (01 §9.7)
     * @param {string} [cfg.venueId] defaults to `track.venue`
     * @param {Array<{id:string, carId:string, paint?:*, finish?:*, livery?:*, glow?:*, spark?:*, isGhost?:boolean,
     *   vTop?:number, number?:number}>} cfg.cars in snapshot order; at most 8
     * @param {number} [cfg.seed] race seed (render-side randomness)
     * @param {Array<{carId:string, rect?:object, rotate180?:boolean, camera?:string}>} [cfg.views] default: one
     *   full-canvas chase view on the first car
     * @returns {Promise<void>}
     */
    async loadRace(cfg) {
      if (disposed) throw new Error('renderer disposed');
      unloadRace();
      lastFrameAt = -1;
      const track = cfg.track;
      const venueId = cfg.venueId || track.venue || 'default';
      const module = venues[venueId] || defaultVenue;
      const style = resolveStyle(module.style);
      info.venue = venues[venueId] ? venueId : `default(${venueId})`;
      applyStyle(style);
      const trackView = createTrackView(THREE, track, style, { shared, tier, envUniform });
      scene.add(trackView.group);
      const geom = trackView.geom;
      const seed = cfg.seed === undefined ? 1 : cfg.seed;
      const vctx = {
        THREE, track, geom, style, tier, seed, shared,
        patchLit: (material) => patchLitMaterial(material, shared, 'vl-prop-1'),
        envCube: () => envUniform,
        groundY: geom.dims.groundY, bounds: geom.bounds, center: geom.center,
        createGround: (o) => createGround(THREE, vctx, o),
      };
      const venue = module.build(vctx);
      scene.add(venue.group);
      setPools(venue.pools);
      sky.apply(style, venue.sky || {});

      if (!factory) {
        factory = await resolveFactory();
        hookCars(factory);
        if (factory.wheels) scene.add(factory.wheels);
      }
      if (factory.setRimColor) factory.setRimColor(style.rim);
      const cars = [];
      const specs = (cfg.cars || []).slice(0, ROAD_MAX_CARS);
      specs.forEach((spec, index) => {
        let obj;
        try {
          obj = factory.build(spec);
        } catch (err) {
          console.warn(`[voltline render] car "${spec.carId}" failed to build, using a placeholder:`, err && err.message ? err.message : err);
          if (!fallbackFactory) fallbackFactory = createPlaceholderCarFactory(THREE, { shared });
          obj = fallbackFactory.build(spec);
        }
        carGroup.add(obj.root);
        cars.push({
          id: spec.id, index, spec, obj, isGhost: !!spec.isGhost, vTop: spec.vTop || 60,
          st: { s: 0, boosting: false, mode: 'GRID', ghost: false, lane: 0, lcSlope: 0, lc: null },
          boostEnv: 0, color: new THREE.Color(1, 1, 1), motion: carsModule && carsModule.newBodyMotion ? carsModule.newBodyMotion() : null,
          deslotAt: -1, deslots: 0, ghostShown: !!spec.isGhost, deniedAt: -10, snapIndex: index,
          fadeV: [false, false], camFade: false, viewFade: false, fadeBox: carLocalBox(obj),
        });
      });
      const views = makeViews(cfg.views, cars.length);
      const rigs = views.map(() => createCameraRig(THREE, track, geom.dims));
      race = {
        track, style, trackView, venue, cars, rigs, views, seed, first: true,
        marks: { finalLapAt: undefined, finishAt: undefined }, flash: [0, 0], rails: trackView.uniforms.uRail.value,
      };
      race.ctx = {
        THREE, gl, scene, track, geom, style, shared, tier, seed, cars, trackView, venue, rigs,
        patchLit: vctx.patchLit, envCube: vctx.envCube, REFLECTION_LAYER, carGroup,
      };
      info.trackTriangles = geom.triangles.total + trackView.extraTriangles;
      info.trackSections = geom.sections;
      for (const sys of systems) if (sys.load) sys.load(race.ctx);
      api.resize();
      renderEnv();
    },

    /**
     * Render one frame (04 §1.5).
     * @param {object} f
     * @param {object} f.prev previous snapshot (01 §15.3): `{ time, state, cars: [...] }`
     * @param {object} f.cur current snapshot
     * @param {number} f.alpha interpolation factor in [0, 1)
     * @param {object[]} [f.events] events drained since the last rendered frame (01 §15.4)
     * @param {number} [f.realDt] real seconds since the last rendered frame
     * @param {object[]} [f.views] overrides the views given to `loadRace`
     * @param {boolean} [f.idle] a deliberately throttled redraw (paused race, menu backdrop): it does not feed the
     *   quality governor
     */
    frame(f) {
      if (!race || lost || disposed) return;
      if (stage !== 'race') { stage = 'race'; post.configure(tier); api.resize(); }
      const nowMs = clockMs();
      const measuredMs = lastFrameAt < 0 ? -1 : nowMs - lastFrameAt;
      lastFrameAt = nowMs;
      const realDt = f.realDt === undefined ? 1 / 60 : f.realDt;
      const dt = clamp(realDt, 0, 0.05);
      const cur = f.cur;
      const prev = f.prev || cur;
      const alpha = f.alpha === undefined ? 1 : f.alpha;
      const time = prev.time + (cur.time - prev.time) * alpha;
      const { track, trackView, cars, rigs } = race;
      const L = track.L;
      if (f.views && f.views.length) {
        for (let i = 0; i < race.views.length && i < f.views.length; i++) Object.assign(race.views[i], f.views[i]);
      }
      if (envDirty) renderEnv();
      gl.info.reset();
      shared.uTime.value = time;

      // 1. Interpolate car states.
      for (const c of cars) {
        let b = cur.cars[c.snapIndex];
        if (!b || b.id !== c.id) {
          c.snapIndex = cur.cars.findIndex((x) => x.id === c.id);
          b = cur.cars[c.snapIndex];
        }
        if (!b) { c.st.missing = true; continue; }
        // A teleport (Rush re-placement, a Time Attack ghost restarting at the line) bumps `warp`: the car is
        // never drawn between the two places, its body springs restart, and effects read `c.warped` (skids, traces).
        const st = c.st;
        c.warped = interpolateCar(st, prev.cars[c.snapIndex], b, alpha, L);
        if (c.warped && c.motion && carsModule && carsModule.newBodyMotion) c.motion = carsModule.newBodyMotion();
        c.boostEnv += ((st.boosting ? 1 : 0) - c.boostEnv) * (1 - Math.exp(-dt / (st.boosting ? 0.06 : 0.25)));
        if (race.first) c.boostEnv = st.boosting ? 1 : 0;
      }

      // 2. Events: the baseline reactions the core owns (tumble start / end, gantry marks, camera trauma, flash).
      const events = f.events || [];
      for (const e of events) {
        const viewIdx = (id) => race.views.findIndex((v, i) => (v.carId || (cars[0] && cars[0].id)) === id && i < rigs.length);
        if (e.type === 'deslot') {
          const c = cars.find((x) => x.id === e.car);
          if (c) {
            c.deslotAt = time;
            c.deslots++;
            if (c.obj.startTumble) {
              const rnd = mulberry32(hash32(`${race.seed}:${c.index}:${c.deslots}`));
              // The car collides with the deck it is over, and with the ground once it has left it (final round:
              // 04's ground plane let it sink into a bank or a plinth, out of every camera's sight).
              c.obj.startTumble({
                v: e.v, vFrac: e.vFrac === undefined ? e.v / c.vTop : e.vFrac, side: e.side || 1,
                groundY: trackView.geom.dims.groundY, r1: rnd.next(), r2: rnd.next(),
                floor: createDeckFloor(track, trackView.geom.dims),
              });
            }
            const vi = viewIdx(e.car);
            if (vi >= 0) rigs[vi].addTrauma(0.8);
          }
        } else if (e.type === 'reslot') {
          const c = cars.find((x) => x.id === e.car);
          if (c) {
            c.deslotAt = -1;
            if (c.obj.endTumble) c.obj.endTumble();
            const vi = viewIdx(e.car);
            if (vi >= 0) rigs[vi].addTrauma(0.15);
          }
        } else if (e.type === 'bump') {
          for (const id of [e.rear, e.front]) {
            const vi = viewIdx(id);
            if (vi >= 0) rigs[vi].addTrauma(clamp((e.closing || 0) / 12, 0.1, 0.6));
          }
        } else if (e.type === 'boostFire') {
          const vi = viewIdx(e.car);
          if (vi >= 0) { rigs[vi].addTrauma(0.25); race.flash[vi] = 0.08; }
        } else if (e.type === 'go') {
          race.flash[0] = 0.06;
          race.flash[1] = 0.06;
        } else if (e.type === 'laneDenied') {
          const c = cars.find((x) => x.id === e.car);
          if (c) c.deniedAt = time;
        } else if (e.type === 'finalLap' && viewIdx(e.car) >= 0) {
          race.marks.finalLapAt = time;
        } else if (e.type === 'finish' && viewIdx(e.car) >= 0) {
          race.marks.finishAt = time;
        }
      }
      trackView.update(time, race.marks);
      if (race.venue.update) race.venue.update(time, dt);

      // Car poses (04 §5.9) and the per-car road uniforms.
      for (const c of cars) {
        const st = c.st;
        if (st.missing) { if (c.obj.setVisible) c.obj.setVisible(false); continue; }
        const deslotted = st.mode === 'DESLOTTED';
        const gone = st.removed || (st.mode === 'ELIMINATED' && st.v < 0.5);
        // A tumble whose `reslot` event never arrived must not run for ever.
        if (!deslotted && c.obj.tumbling && c.obj.endTumble) c.obj.endTumble();
        if (c.obj.updateTumble && c.obj.tumbling) {
          c.obj.updateTumble(Math.max(0, time - c.deslotAt));
        } else if (c.obj.setVisible) {
          c.obj.setVisible(!(deslotted && !c.obj.startTumble) && !gone);
        }
        const dG = st.d + st.lcSlope * GUIDE;
        poseAt(track, st.s + GUIDE, dG, pose);
        const gx = pose.x;
        const gy = pose.z;
        const gz = -pose.y;
        const grade = pose.grade;
        const tanBank = pose.tanBank;
        const heading = poseAt(track, st.s + GUIDE * 0.5, 0, pose).heading + Math.atan(st.lcSlope);
        sampleAt(track, st.s, sample);
        const kLane = sample.kPhys / (1 - st.d * sample.kPhys);
        if (c.motion && carsModule && carsModule.stepBodyMotion) {
          carsModule.stepBodyMotion(c.motion, race.first ? 0 : dt, { v: st.v, kappa: kLane, aLong: st.aLong, load: st.load });
        }
        const laneIdx = clamp(Math.round((track.lanes - 1) / 2 - st.d / 3), 0, track.lanes - 1);
        const pa = poseArgs;
        pa.x = gx; pa.y = gy; pa.z = gz; pa.heading = heading; pa.pitch = Math.atan(grade); pa.roll = -Math.atan(tanBank);
        pa.slide = st.phi * DEG;
        pa.bodyRoll = c.motion ? c.motion.roll : 0; pa.bodyPitch = c.motion ? c.motion.pitch : 0; pa.lift = c.motion ? c.motion.lift : 0;
        pa.travel = st.p; pa.speed = st.v; pa.brake = st.brakeLvl; pa.boost = c.boostEnv; pa.edge = st.edge; pa.over = st.over;
        pa.time = time; pa.railTint = race.rails[laneIdx];
        c.obj.setPose(pa);
        if (c.obj.light && c.obj.light.color) c.color.copy(c.obj.light.color);
      }

      // 3. Cameras, then the systems (effects) that need them.
      const nViews = race.views.length;
      for (let vi = 0; vi < nViews; vi++) {
        const view = race.views[vi];
        const car = cars.find((x) => x.id === view.carId) || cars[0];
        const vo = viewOut[vi];
        const rect = vo.rect;
        if (view.rect && cssW) {
          rect.x = view.rect.x / cssW; rect.y = 1 - (view.rect.y + view.rect.h) / cssH; rect.w = view.rect.w / cssW; rect.h = view.rect.h / cssH;
        } else {
          rect.x = 0; rect.y = 0; rect.w = 1; rect.h = 1;
        }
        vo.car = car;
        const aspect = (rect.w * info.width) / Math.max(1, rect.h * info.height);
        const rig = rigs[vi];
        if (race.first) rig.snap();
        const stc = car ? car.st : idleCar;
        const ra = rigArgs;
        ra.mode = cameraOverride[vi] || view.camera || 'chase'; ra.aspect = aspect; ra.rotate180 = !!view.rotate180;
        ra.vTop = car ? car.vTop : 60; ra.time = time; ra.shake = view.shake;
        ra.fovKick = (nViews > 1 ? 0.5 : 1) * (view.fovKick === undefined ? 1 : view.fovKick); // FIX(review-app): "Reduce motion" (R1-APP-03)
        rig.update(stc, ra, race.first ? 0 : dt);
        // Baseline screen effects of the view's car (the effects system may overwrite these on `fctx.views`).
        const boost = car ? car.boostEnv : 0;
        vo.boostFx = boost * rig.focus.fx;
        vo.speedFx = vo.boostFx;
        const overAmt = car ? clamp(stc.over * 4, 0, 1) : 0;
        if (overAmt > 0.01) { vo.tint[0] = 1.0; vo.tint[1] = 0.054; vo.tint[2] = 0.098; vo.tintAmt = 0.25 * overAmt; } else if (car) { vo.tint[0] = car.color.r; vo.tint[1] = car.color.g; vo.tint[2] = car.color.b; vo.tintAmt = 0.12 * boost; } else vo.tintAmt = 0;
        race.flash[vi] = Math.max(0, race.flash[vi] - dt * 0.6);
        vo.flashAmt = race.flash[vi] * flashScale;
        vo.focusY = rig.focus.y;
        vo.vpx = rig.focus.vpx;
        vo.vpy = rig.focus.vpy;
        vo.tiltGain = view.tilt === false ? 0 : (view.tiltGain === undefined ? 1 : view.tiltGain);
        vo.rotate180 = !!view.rotate180;
        vo.dim = dim;
        vo.rig = rig;
        vo.camera = rig.camera;
      }
      // Hologram state from the sim: intangible after a re-slot (`ghost`). The near-camera fade is a separate layer
      // of the car (`setCamFade`), decided per view below once the cameras are final.
      for (const c of cars) {
        const want = !!c.st.ghost;
        if (c.obj.setGhost && !c.isGhost && want !== c.ghostShown) {
          c.ghostShown = want;
          c.obj.setGhost(want, { gain: 1 });
        }
      }
      if (systems.length) {
        const fctx = race.fctx || (race.fctx = { views: viewOut });
        fctx.time = time; fctx.dt = dt; fctx.realDt = realDt; fctx.events = events; fctx.cars = cars; fctx.nViews = nViews;
        fctx.cur = cur; fctx.prev = prev; fctx.alpha = alpha;
        for (const sys of systems) if (sys.frame) sys.frame(fctx);
      }
      fades.decide(cars, viewOut, rigs, nViews);

      const ra2 = roadArgs;
      ra2.cars = cars; ra2.track = track; ra2.hudOn = hudOn; ra2.curTime = cur.time; ra2.time = time;

      // 5. Mirrored-proxy reflection buffer (single view only).
      const useRefl = tier.reflections && nViews === 1 && !!post.reflTarget;
      if (useRefl) {
        if (!race.proxies) {
          race.proxies = true;
          for (const c of cars) if (c.obj.getReflectionProxy) c.obj.getReflectionProxy();
        }
        const cam = viewOut[0].camera;
        fades.apply(cars, 0);
        post.beginReflection();
        post.setView(post.reflTarget, fullRect);
        cam.layers.set(REFLECTION_LAYER);
        gl.render(scene, cam);
        cam.layers.set(0);
        trackView.setReflection(post.reflTarget.texture, post.sceneWidth, post.sceneHeight);
      } else {
        trackView.setReflection(null, 1, 1);
      }
      info.reflCalls = gl.info.render.calls;

      // 6. Scene, per view.
      post.beginScene(scene.fog.color);
      for (let vi = 0; vi < nViews; vi++) {
        fades.apply(cars, vi);
        writeRoadUniforms(trackView.uniforms, viewOut[vi].car, roadArgs);
        post.setView(post.sceneTarget, viewOut[vi].rect);
        gl.render(scene, viewOut[vi].camera);
      }
      info.sceneCalls = gl.info.render.calls - info.reflCalls;
      info.sceneTriangles = gl.info.render.triangles;

      // 7. Post chain to the canvas.
      gl.setRenderTarget(null);
      gradeOut.exposure = race.style.grade.exposure * api.tune.exposure;
      viewList.length = nViews;
      for (let vi = 0; vi < nViews; vi++) viewList[vi] = viewOut[vi];
      post.finish({ time, views: viewList, grade: gradeOut, bloomStrength: race.style.bloom.strength * api.tune.bloom });
      info.calls = gl.info.render.calls;
      info.triangles = gl.info.render.triangles;
      info.postPasses = post.stats.passes;

      // 8. Governor sample, info. Both use the measured, unclamped interval between frame() calls: info.fps is the
      // rate frames are really drawn at, and the stall rule (> 250 ms) can fire. Idle and throttled redraws and the
      // first frame after a long gap feed nothing; the first sampled frame after them restarts the window.
      race.first = false;
      info.frames++;
      if (measuredMs > 0 && measuredMs <= GOVERNOR.RESUME_MS) {
        info.frameMs += (measuredMs - info.frameMs) * (info.frames < 4 ? 1 : 0.1);
        info.fps = info.frameMs > 0 ? 1000 / info.frameMs : 0;
      }
      info.programs = gl.info.programs ? gl.info.programs.length : 0;
      info.geometries = gl.info.memory.geometries;
      info.textures = gl.info.memory.textures;
      const ms = governorInterval(measuredMs, f.realDt === undefined ? 0 : f.realDt * 1000, !!f.idle);
      if (ms < 0) {
        skipped = true;
      } else {
        if (skipped) { governor.reset(); skipped = false; }
        const changed = governor.sample(ms);
        if (changed !== null) applyStep(changed);
      }
    },

    /**
     * Re-read the canvas' CSS size and the device pixel ratio; call on resize / orientation change.
     */
    resize() {
      if (disposed) return;
      const w = Math.max(1, Math.round(canvas.clientWidth || canvas.width || 1));
      const h = Math.max(1, Math.round(canvas.clientHeight || canvas.height || 1));
      const garage = stage === 'showroom';
      const dprCap = garage ? Math.max(tier.dprCap, TIERS.med.dprCap) : tier.dprCap;
      const dpr = Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, dprCap, opts.dprMax || 8);
      cssW = w;
      cssH = h;
      gl.setPixelRatio(dpr);
      gl.setSize(w, h, false);
      const bw = Math.max(1, Math.floor(w * dpr));
      const bh = Math.max(1, Math.floor(h * dpr));
      post.setSize(bw, bh, garage ? 1 : scale);
      info.dpr = dpr;
      info.width = bw;
      info.height = bh;
      info.sceneWidth = post.sceneWidth;
      info.sceneHeight = post.sceneHeight;
      info.msaa = post.stats.msaa;
      governor.reset();
    },

    /**
     * Choose the quality: `auto` lets the frame-time governor walk the 9-step ladder; a tier name pins that
     * tier at render scale 1. The LDR fallback is locked to the low tier.
     * @param {'auto'|'low'|'med'|'high'} q
     */
    setQuality(q) {
      qualityMode = ['auto', 'low', 'med', 'high'].includes(q) ? q : 'auto';
      info.quality = qualityMode;
      governor.setEnabled(qualityMode === 'auto');
      if (qualityMode !== 'auto') applyStep(governor.set(stepOfTier(qualityMode)));
      else applyStep(governor.step);
    },

    /**
     * Override a view's camera (HUD camera button, debug `setCamera`).
     * @param {'chase'|'far'|'overhead'|null} name null returns control to `views[i].camera`
     * @param {number} [viewIndex]
     */
    setCamera(name, viewIndex = 0) {
      cameraOverride[viewIndex] = CAMERA_MODES.includes(name) ? name : null;
    },

    /**
     * Countdown / pause dim of the final image.
     * @param {number} amount 0 … 0.6
     */
    setDim(amount) {
      dim = clamp(amount, 0, 0.6);
    },

    /**
     * Scale every full-screen flash the renderer itself fires (GO, boost); the "Reduce flashing" setting passes 0.3.
     * `renderer.fx.setOptions({ flash })` forwards here too, so one call covers the effects' flashes as well.
     * @param {number} k 0 … 1
     */
    setFlashScale(k) {
      flashScale = Number.isFinite(k) ? clamp(k, 0, 1) : 1;
    },

    /**
     * Show or hide the diegetic HUD on the road (halo, armed-lane chevrons, brake marker): `?hud=0`.
     * @param {boolean} on
     */
    setHud(on) {
      hudOn = !!on;
    },

    /**
     * Brake-marker assist (04 §4.4 layer 12), supplied by the HUD module.
     * @param {{s:number, d:number}|null} mark station and lateral of the bar, or null to hide it
     */
    setBrakeMarker(mark) {
      if (!mark) { brakeMark.on = 0; return; }
      brakeMark.s = mark.s;
      brakeMark.d = mark.d;
      brakeMark.on = 1;
    },

    /**
     * Garage showroom (04 §9.9, SPEC §5): put a car on the turntable or change its look / camera context.
     * Independent of any loaded race; the next `frame()` simply draws the race again.
     * @param {{carId:string, paint?:*, paint2?:*, finish?:*, livery?:*, glow?:*, focus?:string|null, reveal?:boolean,
     *   silhouette?:boolean, az?:number, el?:number, dist?:number}} look see showroom.js `show`
     * @returns {Promise<void>} resolves when the car is on stage
     */
    showroom(look) {
      if (disposed) return Promise.resolve();
      if (!showroomObj) showroomObj = createShowroom(THREE, { gl, post, info, canvas });
      return showroomObj.show(look);
    },

    /**
     * Draw one frame of the showroom instead of the race.
     * @param {number} [realDt] real seconds since the last frame
     * @param {{dx:number, dy:number, active:boolean}} [drag] pointer movement since the last frame, CSS px
     * @param {{x:number, y:number, width:number, height:number}} [rect] free screen area (CSS px) to centre the car in
     */
    showroomFrame(realDt, drag, rect) {
      if (lost || disposed) return;
      if (!showroomObj) showroomObj = createShowroom(THREE, { gl, post, info, canvas });
      if (stage !== 'showroom') { stage = 'showroom'; post.configure(postTier()); api.resize(); }
      showroomObj.frame(realDt, drag, rect);
      info.frames++;
    },

    /** Free every GPU resource and listener. The canvas is left in place. */
    dispose() {
      if (disposed) return;
      if (showroomObj) showroomObj.dispose();
      unloadRace();
      for (const sys of systems) if (sys.dispose) sys.dispose();
      systems.length = 0;
      if (factory) factory.dispose();
      if (fallbackFactory) fallbackFactory.dispose();
      sky.dispose();
      post.dispose();
      if (envRT) envRT.dispose();
      blackCubeRT.dispose();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      gl.dispose();
      disposed = true;
    },
  };

  function onLost(e) {
    e.preventDefault();
    lost = true;
    info.contextLost = true;
  }
  function onRestored() {
    // three.js has re-created its GL state by now; every texture, target and program is rebuilt lazily.
    lost = false;
    info.contextLost = false;
    info.contextRestores++;
    initBlackCube();
    envDirty = true;
    if (race) race.first = true;
    api.resize();
  }
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  post.configure(tier);
  api.resize();
  return api;
}
