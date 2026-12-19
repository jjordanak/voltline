// Voltline render — the track as Three.js objects (04 §4): wraps the pure arrays of geom/trackGeom.js into
// seven draw calls (road, body, neon, ground strip, signs, gantry lamps, gantry board), owns the data texture
// and the start lights. Three.js is injected.

import { buildTrackGeometry } from './geom/trackGeom.js';
import { ROAD_VERT, ROAD_FRAG, ROAD_MAX_CARS } from './shaders/road.js';
import { NEON_VERT, NEON_FRAG, SIGN_VERT, SIGN_FRAG, STRIP_VERT, STRIP_FRAG } from './shaders/materials.js';
import { patchLitMaterial } from './shaders/common.js';

// Visual director (2026-12-19): the venue environment cube is dim in every night venue, so at the styles' env
// gains (0.9-1.4) the road showed no reflection at all and read as a flat black void. × 3 gives the wet, glossy
// deck of the concept (blurred skyline windows, lamp and sky sheen toward the horizon) without milky blotches (× 12 had them).
const ROAD_ENV_GAIN = 3.0;

/** Layer of everything that is drawn only into the mirrored-proxy reflection buffer (same value as cars.js). */
export const REFLECTION_LAYER = 2;

const LAMP_OFF = [0.0144, 0.0018, 0.0024]; // #200608
const LAMP_RED = [4.0, 0.052, 0.12]; // #FF2030 × 4
const LAMP_GREEN = [0.235, 5.0, 1.6]; // #3DFF9A × 5
const LAMP_IDLE = [0.016, 0.457, 0.6]; // #2DE2FF × 0.6
const LAMP_WHITE = [4, 4, 4];

const lin = (THREE, hex, k = 1) => {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
};

function geometryFrom(THREE, g, extra = {}) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  if (g.normals) geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
  if (g.colors) geo.setAttribute('color', new THREE.BufferAttribute(g.colors, 3));
  if (g.uvs) geo.setAttribute('uv', new THREE.BufferAttribute(g.uvs, 2));
  for (const [name, [arr, n]] of Object.entries(extra)) geo.setAttribute(name, new THREE.BufferAttribute(arr, n));
  geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

function paintBoard(track, style) {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 96;
  const g = cv.getContext('2d');
  g.fillStyle = '#05070D';
  g.fillRect(0, 0, 512, 96);
  g.strokeStyle = '#2B3760';
  g.lineWidth = 3;
  g.strokeRect(3, 3, 506, 90);
  // Compact logo mark either side: the V over a short piece of the line with the guide-pin dot (04 §2.4).
  const mark = (x0, flip) => {
    g.save();
    g.translate(x0, 0);
    if (flip) g.scale(-1, 1);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [w, col, a] of [[11, '#D9FF3A', 0.25], [5, '#D9FF3A', 1], [1.6, '#FFFFFF', 0.9]]) {
      g.globalAlpha = a;
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(14, 22); g.lineTo(32, 62); g.lineTo(50, 22);
      g.stroke();
    }
    for (const [w, col, a] of [[9, '#2DE2FF', 0.25], [3.5, '#2DE2FF', 1]]) {
      g.globalAlpha = a;
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(6, 76); g.lineTo(60, 76);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.fillStyle = '#D9FF3A';
    g.beginPath();
    g.arc(64, 76, 5, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
  mark(8, false);
  mark(504, true);
  const name = String(track.name || track.id || 'VOLTLINE').toUpperCase();
  g.save();
  g.translate(256, 50);
  g.transform(1, 0, -0.14, 1, 0, 0);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let px = 54;
  const font = (p) => `800 ${p}px "Avenir Next Condensed", "DIN Condensed", "Bahnschrift", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif`;
  g.font = font(px);
  while (px > 20 && g.measureText(name).width > 350) { px -= 2; g.font = font(px); }
  g.shadowColor = style.neonR || '#2DE2FF';
  g.shadowBlur = 14;
  g.fillStyle = '#F3F6FF';
  g.fillText(name, 0, 0);
  g.shadowBlur = 0;
  g.fillText(name, 0, 0);
  g.restore();
  return cv;
}

/**
 * Build the track's meshes and materials.
 * @param {object} THREE the Three.js module
 * @param {object} track compiled Track (01 §9.7)
 * @param {object} style resolved VenueStyle (04 §6.3)
 * @param {{shared: object, tier: object, envUniform: object}} ctx `shared` = the renderer's shared uniform objects;
 *   `tier` from quality.js; `envUniform` = `{ value: cubeTexture }` of the venue environment cube
 * @returns {object} `{ group, geom, road, uniforms, materials, extraTriangles, setTier, setReflection, update, dispose }`
 */
export function createTrackView(THREE, track, style, ctx) {
  const { shared } = ctx;
  const neonL = lin(THREE, style.neonL);
  const neonR = lin(THREE, style.neonR);
  const geom = buildTrackGeometry(track, {
    barrier: lin(THREE, style.barrier),
    support: lin(THREE, style.support.color),
    post: lin(THREE, style.barrier, 0.45),
    gantry: lin(THREE, style.barrier, 1.1),
    neonL, neonR,
    warn: lin(THREE, '#FF4258'),
    girder: lin(THREE, '#FFD9A8'),
    supportStyle: style.support.style,
  });
  const { dims } = geom;
  const group = new THREE.Group();
  group.name = 'track';
  const disposables = [];
  const own = (x) => { disposables.push(x); return x; };

  // ---- data texture ----
  const tex = own(new THREE.DataTexture(geom.tex.data, geom.tex.width, geom.tex.height, THREE.RGBAFormat, THREE.FloatType));
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  // ---- M_ROAD ----
  const rails = [];
  for (let i = 0; i < 4; i++) rails.push(new THREE.Color(style.rails[i % style.rails.length]));
  const v4s = () => Array.from({ length: ROAD_MAX_CARS }, () => new THREE.Vector4());
  const uniforms = {
    ...shared,
    uTrackTex: { value: tex },
    uTexInfo: { value: new THREE.Vector4(geom.tex.width, geom.tex.rows, 1 / track.ds, track.N) },
    uDims: { value: new THREE.Vector4(dims.W, dims.WR, track.lanes, track.L) },
    uRail: { value: rails },
    uRoadAlb: { value: new THREE.Color(style.road.albedo) },
    uRoadParams: { value: new THREE.Vector3(style.road.rough, style.road.env * ROAD_ENV_GAIN, 1.0) },
    uSlickAlb: { value: new THREE.Color(style.slick.albedo) },
    uSlickParams: { value: new THREE.Vector3(style.slick.rough, style.slick.irid, 0) },
    uKerbA: { value: new THREE.Color(style.kerbA) },
    uKerbB: { value: new THREE.Color(style.kerbB) },
    uNeonL: { value: new THREE.Color(style.neonL) },
    uNeonR: { value: new THREE.Color(style.neonR) },
    uEnv: ctx.envUniform,
    uRefl: { value: null },
    uReflInfo: { value: new THREE.Vector4(1, 1, 0, 0) },
    uCarA: { value: v4s() },
    uCarB: { value: v4s() },
    uCarCol: { value: Array.from({ length: ROAD_MAX_CARS }, () => new THREE.Color(0, 0, 0)) },
    uHalo: { value: new THREE.Vector4(0, 1, 0, 0) },
    uHaloCar: { value: new THREE.Vector4(0, 0, 0, -1) },
    uArm: { value: new THREE.Vector4(0, 0, 0, 0) },
    uViewCol: { value: new THREE.Color(0, 0, 0) },
    uBrakeMark: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const roadMat = own(new THREE.ShaderMaterial({
    name: 'M_ROAD', vertexShader: ROAD_VERT, fragmentShader: ROAD_FRAG, uniforms,
    defines: { N_CARS: ctx.tier.roadCars, REFL_TAPS: ctx.tier.reflTaps },
  }));
  const roadGeo = own(geometryFrom(THREE, geom.road, { aTan: [geom.road.tangents, 3], aWall: [geom.road.walls, 2] }));
  const road = new THREE.Mesh(roadGeo, roadMat);
  road.name = 'road';
  road.renderOrder = -10;
  road.frustumCulled = false;
  group.add(road);

  // ---- M_BODY ----
  const bodyMat = own(patchLitMaterial(new THREE.MeshLambertMaterial({ name: 'M_BODY', vertexColors: true }), shared, 'vl-body-1'));
  const body = new THREE.Mesh(own(geometryFrom(THREE, geom.body)), bodyMat);
  body.name = 'body';
  body.frustumCulled = false;
  group.add(body);

  // ---- M_NEON ----
  const neonUniforms = () => ({ ...shared, uGain: { value: 1 } });
  const neonMat = own(new THREE.ShaderMaterial({
    name: 'M_NEON', vertexShader: NEON_VERT, fragmentShader: NEON_FRAG, uniforms: neonUniforms(), vertexColors: true,
  }));
  const neon = new THREE.Mesh(own(geometryFrom(THREE, { ...geom.neon, normals: null })), neonMat);
  neon.name = 'neon';
  neon.frustumCulled = false;
  group.add(neon);

  // ---- ground shadow + glow strip ----
  const stripMat = own(new THREE.ShaderMaterial({
    name: 'M_STRIP', vertexShader: STRIP_VERT, fragmentShader: STRIP_FRAG,
    uniforms: { ...shared, uNeonL: uniforms.uNeonL, uNeonR: uniforms.uNeonR, uGlowGain: { value: 0.16 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  const strip = new THREE.Mesh(own(geometryFrom(THREE, geom.ground, { aStrip: [geom.ground.data, 4] })), stripMat);
  strip.name = 'ground-strip';
  strip.renderOrder = -5;
  strip.frustumCulled = false;
  group.add(strip);

  // ---- signs: one instanced quad ----
  let signs = null;
  if (geom.signs.length) {
    const plane = own(new THREE.PlaneGeometry(1, 1));
    const aSign = new Float32Array(geom.signs.length * 4);
    const signMat = own(new THREE.ShaderMaterial({ name: 'M_SIGN', vertexShader: SIGN_VERT, fragmentShader: SIGN_FRAG, uniforms: { ...shared } }));
    signs = new THREE.InstancedMesh(plane, signMat, geom.signs.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    geom.signs.forEach((sg, i) => {
      q.setFromAxisAngle(up, sg.yaw);
      m.compose(new THREE.Vector3(sg.x, sg.y, sg.z), q, new THREE.Vector3(sg.w, sg.h, 1));
      signs.setMatrixAt(i, m);
      aSign.set([sg.color[0], sg.color[1], sg.color[2], sg.type + (sg.flip ? 8 : 0)], i * 4);
    });
    plane.setAttribute('aSign', new THREE.InstancedBufferAttribute(aSign, 4));
    signs.name = 'signs';
    signs.frustumCulled = false;
    group.add(signs);
  }

  // ---- start gantry: lamps (instanced discs), their mirror for the reflection buffer, and the name board ----
  const gy = geom.gantry;
  const lampGeo = own(new THREE.CircleGeometry(gy.lampRadius, 14));
  const lampMat = own(new THREE.ShaderMaterial({ name: 'M_NEON(lamps)', vertexShader: NEON_VERT, fragmentShader: NEON_FRAG, uniforms: neonUniforms() }));
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, gy.lamps.length);
  const lampsMirror = new THREE.InstancedMesh(lampGeo, lampMat, gy.lamps.length);
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(gy.lampNormal[0], gy.lampNormal[2]));
    const one = new THREE.Vector3(1, 1, 1);
    const c = new THREE.Color();
    gy.lamps.forEach((l, i) => {
      m.compose(new THREE.Vector3(l.x, l.y, l.z), q, one);
      lamps.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(l.x, 2 * gy.roadY - l.y, l.z), q, one);
      lampsMirror.setMatrixAt(i, m);
      lamps.setColorAt(i, c.setRGB(LAMP_OFF[0], LAMP_OFF[1], LAMP_OFF[2]));
    });
    lampsMirror.instanceColor = lamps.instanceColor;
  }
  lamps.name = 'gantry-lamps';
  lamps.frustumCulled = false;
  lampsMirror.name = 'gantry-lamps-mirror';
  lampsMirror.frustumCulled = false;
  lampsMirror.layers.set(REFLECTION_LAYER);
  group.add(lamps, lampsMirror);

  const boardTex = own(new THREE.CanvasTexture(paintBoard(track, style)));
  boardTex.colorSpace = THREE.SRGBColorSpace;
  boardTex.anisotropy = 4;
  const boardMat = own(new THREE.ShaderMaterial({
    name: 'M_NEON(board)', vertexShader: NEON_VERT, fragmentShader: NEON_FRAG,
    uniforms: { ...shared, uGain: { value: 1.2 }, map: { value: boardTex } }, defines: { USE_MAP: 1 },
  }));
  const board = new THREE.Mesh(own(new THREE.PlaneGeometry(gy.board.w, gy.board.h)), boardMat);
  board.position.set(gy.board.centre[0], gy.board.centre[1], gy.board.centre[2]);
  board.rotation.y = Math.atan2(gy.board.normal[0], gy.board.normal[2]);
  board.name = 'gantry-board';
  group.add(board);

  const lampColor = new THREE.Color();
  let lampKey = '';
  const setLamps = (fn, key) => {
    if (key === lampKey) return;
    lampKey = key;
    for (let i = 0; i < gy.lamps.length; i++) {
      const rgb = fn(gy.lamps[i].pod, i);
      lamps.setColorAt(i, lampColor.setRGB(rgb[0], rgb[1], rgb[2]));
    }
    lamps.instanceColor.needsUpdate = true;
  };

  return {
    group,
    geom,
    road,
    uniforms,
    materials: { road: roadMat, body: bodyMat, neon: neonMat, strip: stripMat },
    /** Triangles drawn by the instanced gantry lamps and signs (not part of `geom.triangles`). */
    extraTriangles: gy.lamps.length * 14 + geom.signs.length * 2 + 2,

    /**
     * Apply a quality tier to the road shader.
     * @param {object} tier from quality.js
     */
    setTier(tier) {
      if (roadMat.defines.N_CARS !== tier.roadCars || roadMat.defines.REFL_TAPS !== tier.reflTaps) {
        roadMat.defines.N_CARS = tier.roadCars;
        roadMat.defines.REFL_TAPS = tier.reflTaps;
        roadMat.needsUpdate = true;
      }
    },

    /**
     * Bind (or unbind) the mirrored-proxy reflection buffer.
     * @param {object|null} texture
     * @param {number} sceneW scene target width in px (the buffer is sampled with gl_FragCoord of the scene pass)
     * @param {number} sceneH
     */
    setReflection(texture, sceneW, sceneH) {
      uniforms.uRefl.value = texture;
      uniforms.uReflInfo.value.set(1 / sceneW, 1 / sceneH, texture ? 1 : 0, 0);
    },

    /**
     * Start lights and their light pool (04 §4.9). Pool slot 4 of the shared uniforms belongs to the gantry.
     * @param {number} time race time (s since GO, negative in the countdown)
     * @param {{finalLapAt?: number, finishAt?: number}} [marks] render times of the view car's finalLap / finish events
     */
    update(time, marks = {}) {
      const pos = shared.uPoolPos.value[4];
      const col = shared.uPoolCol.value[4];
      pos.set(gy.pool[0], gy.pool[1], gy.pool[2]);
      shared.uPoolR.value[4] = 24;
      col.set(0, 0, 0);
      const sinceFinal = marks.finalLapAt === undefined ? -1 : time - marks.finalLapAt;
      const sinceFinish = marks.finishAt === undefined ? -1 : time - marks.finishAt;
      if (sinceFinish >= 0 && sinceFinish < 4) {
        const ph = Math.floor(time * 6) & 1;
        setLamps((pod, i) => (((i + (i >> 1)) & 1) === ph ? LAMP_WHITE : LAMP_OFF), `finish${ph}`);
      } else if (sinceFinal >= 0 && sinceFinal < 2) {
        const ph = Math.floor(time * 8) & 1;
        setLamps(() => (ph ? LAMP_WHITE : LAMP_OFF), `final${ph}`);
      } else if (time < -3) {
        setLamps(() => LAMP_OFF, 'off');
      } else if (time < 0) {
        const lit = time < -2 ? 1 : time < -1 ? 2 : 3;
        setLamps((pod) => (pod < lit ? LAMP_RED : LAMP_OFF), `red${lit}`);
        const k = lit === 1 ? 0.5 : lit === 2 ? 0.8 : 1.1;
        col.set(1.0 * k, 0.03 * k, 0.05 * k);
      } else if (time < 1.5) {
        setLamps(() => LAMP_GREEN, 'green');
        const k = 1.6 * (1 - time / 1.5);
        col.set(0.05 * k, 1.0 * k, 0.32 * k);
      } else {
        setLamps(() => LAMP_IDLE, 'idle');
      }
    },

    /** Free geometries, materials and textures. */
    dispose() {
      for (const d of disposables) d.dispose();
      lamps.dispose();
      lampsMirror.dispose();
      if (signs) signs.dispose();
      if (group.parent) group.parent.remove(group);
    },
  };
}
