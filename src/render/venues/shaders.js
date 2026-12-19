// Voltline render — GLSL of the venues (04 §6): the venue variants of M_NEON, M_CONE, M_GROUND and the M_SKY
// extras, plus the contact-shadow disc. Strings only; props.js wraps them in ShaderMaterials.
// All of them use the shared chunks of ../shaders/common.js and the renderer's shared uniform objects.

import { COMMON_PARS, FOG_FN, POOLS_FN, LIGHT_FN, HASH_FN, BAND_FN } from '../shaders/common.js';

/**
 * Venue glow (M_NEON with per-vertex behaviour). `aFx` = (mode, p1, p2, seed):
 *   0 steady · 1 blink (p1 Hz, p2 phase) · 2 pulse (p1 Hz, p2 phase, seed = depth 0…1) · 3 flicker (neon dropouts,
 *   or with p1 > 0 a flame-like shimmer of that depth) · 4 arcade screen (p1, p2 = uv) · 5 lit windows (p1, p2 =
 *   wall metres) · 6 crowd card (p1 = blink phase).
 */
export const VGLOW_VERT = /* glsl */`
attribute vec4 aFx;
varying vec3 vCol;
varying float vDepth;
varying vec4 vFx;
void main() {
  vCol = vec3(1.0);
#ifdef USE_COLOR
  vCol *= color;
#endif
#ifdef USE_INSTANCING_COLOR
  vCol *= instanceColor;
#endif
  vFx = aFx;
  vec4 p = vec4(position, 1.0);
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
#endif
  vec4 mv = modelViewMatrix * p;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** Venue glow fragment. `uFogScale` < 1 lets far backdrops read through the fog. */
export const VGLOW_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform float uGain;
uniform float uFogScale;
varying vec3 vCol;
varying float vDepth;
varying vec4 vFx;
${FOG_FN}
${HASH_FN}
void main() {
  vec3 c = vCol * uGain;
  float mode = vFx.x;
  if (mode > 5.5) {
    // Crowd card: a camera flash now and then.
    float ph = fract(uTime * 0.35 + vFx.y);
    c *= 1.0 + 14.0 * step(ph, 0.03);
  } else if (mode > 4.5) {
    // Windows: 5 m × 7 m cells, 30 % lit, warm or cool.
    vec2 g = vFx.yz / vec2(5.0, 7.0);
    vec2 cell = floor(g);
    vec2 f = fract(g);
    float r = hash12(cell + vFx.w * 13.0);
    float lit = step(0.70, r);
    vec2 fw = fwidth(g);
    float aa = clamp(1.0 - max(fw.x, fw.y) * 1.2, 0.0, 1.0);
    float pane = smoothstep(0.12, 0.2, f.x) * smoothstep(0.88, 0.8, f.x) * smoothstep(0.2, 0.3, f.y) * smoothstep(0.85, 0.75, f.y);
    pane = mix(0.42, pane, aa);
    vec3 warm = mix(vec3(1.0, 0.70, 0.38), vec3(0.38, 0.80, 1.0), step(0.92, r));
    c = vCol * uGain + warm * lit * pane * (0.5 + 0.9 * hash12(cell + 3.0)) * 0.9;
  } else if (mode > 3.5) {
    // Arcade screen: mirrored pixel sprites, four frames at 4 fps, scanlines.
    vec2 uv = vFx.yz;
    vec2 grid = vec2(14.0, 11.0);
    vec2 cell = floor(uv * grid);
    cell.x = min(cell.x, grid.x - 1.0 - cell.x);
    float frame = mod(floor(uTime * 4.0 + vFx.w * 7.0), 4.0);
    float h = hash12(cell + vFx.w * 17.0 + frame * 3.7);
    float h2 = hash12(cell.yx * 1.7 + vFx.w * 5.0);
    vec3 a = vCol;
    vec3 b = vCol.gbr * 0.9 + 0.1;
    vec3 px = h < 0.42 ? vCol * 0.06 : (h2 < 0.55 ? a : b);
    vec2 fw = fwidth(uv * grid);
    float aa = clamp(1.0 - max(fw.x, fw.y), 0.0, 1.0);
    px = mix(vCol * 0.45, px, aa);
    float scan = 0.82 + 0.18 * sin(uv.y * grid.y * 6.2832 * 2.0);
    float vig = smoothstep(0.0, 0.08, uv.x) * smoothstep(1.0, 0.92, uv.x) * smoothstep(0.0, 0.08, uv.y) * smoothstep(1.0, 0.92, uv.y);
    c = px * uGain * mix(1.0, scan, aa) * (0.25 + 0.75 * vig);
  } else if (mode > 2.5) {
    if (vFx.y > 0.0) {
      // Flame shimmer (lanterns): depth p1.
      float n = hash12(vec2(floor(uTime * 11.0), vFx.w)) * 0.6 + hash12(vec2(floor(uTime * 23.0), vFx.w + 4.0)) * 0.4;
      c *= 1.0 - vFx.y * n;
    } else {
      // Neon tube: a 0.2 s dropout every 5 … 9 s.
      float period = 5.0 + 4.0 * fract(vFx.w * 0.37);
      float ph = fract(uTime / period + vFx.w);
      float off = step(ph, 0.2 / period);
      c *= 1.0 - off * (0.5 + 0.5 * step(0.5, fract(uTime * 23.0)));
    }
  } else if (mode > 1.5) {
    c *= 1.0 - vFx.w * (0.5 - 0.5 * sin(6.2832 * (uTime * vFx.y + vFx.z)));
  } else if (mode > 0.5) {
    c *= 0.06 + 0.94 * step(0.5, fract(uTime * vFx.y + vFx.z));
  }
  c = min(c, vec3(uOutMax));
  gl_FragColor = vec4(mix(c, uFogColor, vlFog(vDepth * uFogScale)), 1.0);
}
`;

/**
 * M_CONE vertex (light cones, shafts, searchlights). `uv.y` = 0 at the lamp, 1 at the far end.
 * With USE_SWING each vertex swings about `aPivot` round the axis `aSwing.xyz` (phase `aSwing.w`).
 */
export const CONE_VERT = /* glsl */`
uniform float uTime;
uniform vec2 uSwing;   // amplitude (rad), angular speed (rad/s)
#ifdef USE_SWING
attribute vec3 aPivot;
attribute vec4 aSwing;
#endif
varying vec3 vN;
varying vec3 vV;
varying vec3 vCol;
varying float vT;
varying float vDepth;
void main() {
  vec3 p = position;
  vec3 n = normal;
#ifdef USE_SWING
  vec3 k = aSwing.xyz;
  float a = uSwing.x * sin(uTime * uSwing.y + aSwing.w) * step(0.5, dot(k, k));
  vec3 q = p - aPivot;
  float c = cos(a);
  float s = sin(a);
  p = aPivot + q * c + cross(k, q) * s + k * dot(k, q) * (1.0 - c);
  n = n * c + cross(k, n) * s + k * dot(k, n) * (1.0 - c);
#endif
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vN = mat3(modelMatrix) * n;
  vV = cameraPosition - wp.xyz;
  vCol = color;
  vT = uv.y;
  vec4 mv = viewMatrix * wp;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** M_CONE fragment: additive, fades where the view grazes the cone and toward its far end. */
export const CONE_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform float uOpacity;
varying vec3 vN;
varying vec3 vV;
varying vec3 vCol;
varying float vT;
varying float vDepth;
${FOG_FN}
void main() {
  float ndv = abs(dot(normalize(vN), normalize(vV)));
  float a = ndv * ndv * mix(1.0, 0.18, smoothstep(0.0, 1.0, vT)) * smoothstep(0.0, 0.04, vT) * uOpacity;
  vec3 c = min(vCol * a, vec3(uOutMax)) * (1.0 - vlFog(vDepth * 0.6));
  gl_FragColor = vec4(c, 1.0);
}
`;

/** Contact-shadow disc (04 §6.1): instanced unit quads on the ground, 45 % black with a soft edge. */
export const SHADOW_VERT = /* glsl */`
varying vec2 vP;
varying float vDepth;
void main() {
  vP = position.xz;
  vec4 mv = modelViewMatrix * (instanceMatrix * vec4(position, 1.0));
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** Contact-shadow fragment. */
export const SHADOW_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform float uShadow;
varying vec2 vP;
varying float vDepth;
${FOG_FN}
void main() {
  float r = length(vP);
  float a = uShadow * (1.0 - smoothstep(0.55, 1.0, r)) * (1.0 - vlFog(vDepth));
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

/** Sky extras vertex: a dome centred on the camera, drawn at the far plane behind everything. */
export const SKYX_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w * 0.99998;
}
`;

/**
 * Sky extras fragment around a venue chunk that defines `vec4 skyExtra(vec3 dir)`: rgb is added to the sky,
 * a (0 … 1) hides what is behind (stars) first. Premultiplied blending.
 * @param {string} chunk GLSL
 * @returns {string}
 */
export function skyExtraFrag(chunk) {
  return /* glsl */`
precision highp float;
uniform float uTime;
uniform float uOutMax;
uniform vec3 uSkyA;
uniform vec3 uSkyB;
uniform vec3 uSkyC;
uniform vec4 uSkyP;
uniform vec3 uSkyDir;
varying vec3 vDir;
${HASH_FN}
${chunk}
void main() {
  vec4 e = skyExtra(normalize(vDir));
  gl_FragColor = vec4(min(e.rgb, vec3(uOutMax)), clamp(e.a, 0.0, 1.0));
}
`;
}

/** Arcade ceiling: five soft colour blobs drifting across the dome. */
export const SKY_ARCADE = /* glsl */`
vec4 skyExtra(vec3 d) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float az = fi * 1.2566 + uTime * (0.011 + 0.004 * fi) + 0.6;
    float el = 0.42 + 0.22 * sin(fi * 2.4 + uTime * 0.021);
    vec3 b = vec3(cos(az) * cos(el), sin(el), sin(az) * cos(el));
    float k = max(dot(d, b), 0.0);
    vec3 tint = i == 0 ? uSkyA : (i == 1 ? uSkyB : (i == 2 ? uSkyC : (i == 3 ? uSkyA.brg : uSkyB.grb)));
    c += tint * (pow(k, 22.0) * 0.55 + pow(k, 90.0) * 0.5);
  }
  return vec4(c * uSkyP.x, 0.0);
}
`;

/** Rooftop: the moon with a halo, and drifting clouds lit from below. uSkyDir = moon, uSkyA = moon, uSkyB = cloud. */
export const SKY_ROOFTOP = /* glsl */`
vec4 skyExtra(vec3 d) {
  float m = dot(d, uSkyDir);
  float disc = smoothstep(0.99700, 0.99745, m);
  vec2 mq = (d - uSkyDir * m).xy * 60.0;
  float mare = 0.82 + 0.18 * vnoise(mq * 0.35 + 4.0);
  vec3 c = uSkyA * disc * mare;
  float mm = max(m, 0.0);
  c += uSkyA * (pow(mm, 260.0) * 0.20 + pow(mm, 28.0) * 0.045);
  vec2 q = d.xz / (d.y + 0.32);
  float n = vnoise(q * vec2(0.9, 2.4) + vec2(uTime * 0.006, 1.3));
  float cl = smoothstep(0.50, 0.78, n) * smoothstep(0.02, 0.16, d.y) * (1.0 - smoothstep(0.45, 0.85, d.y));
  float lit = 0.55 + 0.45 * smoothstep(0.4, 0.0, d.y);
  c = mix(c, uSkyB * lit * uSkyP.x, cl * 0.85) + uSkyA * cl * pow(mm, 6.0) * 0.12;
  return vec4(c, max(cl * 0.85, disc));
}
`;

/**
 * Canyon: the dusk sky of 04 §6.7. The base gradient gives the orange horizon and the indigo top; this adds the
 * magenta upper-mid stop, dims the low sky away from the afterglow (uSkyC = its direction) so the horizon burns
 * on one side only, streaks of high cloud and a thin crescent (uSkyDir, uSkyB). uSkyA = the magenta stop.
 */
export const SKY_CANYON = /* glsl */`
vec4 skyExtra(vec3 d) {
  float h = d.y;
  float az = 0.5 + 0.5 * dot(normalize(d.xz + 1e-5), normalize(uSkyC.xz));
  float up = smoothstep(-0.01, 0.05, h);
  float mid = smoothstep(0.02, uSkyP.y, h) * (1.0 - smoothstep(uSkyP.y + 0.08, uSkyP.y + uSkyP.z * 2.4, h));
  // How much of the base gradient is replaced: most of the mid sky, and the low sky away from the sun.
  float cover = up * max(mid * 0.78, (1.0 - az * az) * 0.82 * (1.0 - smoothstep(0.25, 0.6, h)));
  vec3 c = uSkyA * uSkyP.x * (mid * (0.30 + 0.95 * az * az) + (1.0 - mid) * up * (1.0 - smoothstep(0.0, 0.3, h)) * 0.22 * (1.0 - az));
  float m = dot(d, uSkyDir);
  vec3 off = normalize(uSkyDir + vec3(0.016, 0.010, 0.004));
  float disc = smoothstep(0.99905, 0.99925, m) * (1.0 - smoothstep(0.99880, 0.99905, dot(d, off)));
  c += uSkyB * disc + uSkyB * pow(max(m, 0.0), 500.0) * 0.08;
  vec2 q = d.xz / (d.y + 0.2);
  float n = vnoise(q * vec2(0.6, 3.2) + 7.0);
  float cl = smoothstep(0.58, 0.8, n) * smoothstep(0.03, 0.14, h) * (1.0 - smoothstep(0.3, 0.6, h));
  c += mix(uSkyA, vec3(1.0, 0.42, 0.14), az * az) * cl * (0.2 + 0.5 * az * az) * 0.5;
  return vec4(c, max(cover, disc));
}
`;

/** Ground vertex (same as the neutral M_GROUND). */
export const VGROUND_VERT = /* glsl */`
varying vec3 vWorld;
varying float vDepth;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mv = viewMatrix * wp;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/**
 * Venue ground fragment around a chunk that defines `Surf groundSurf(vec2 p, float outD)`; `outD` is the
 * distance outside the track's bounding box. Lighting: hemisphere + key + pools, Fresnel sheen from the venue
 * cube, fade into the fog colour between uGFade.x and uGFade.y metres from the box.
 * @param {string} chunk GLSL
 * @returns {string}
 */
export function groundFrag(chunk) {
  return /* glsl */`
precision highp float;
${COMMON_PARS}
uniform vec4 uGBox;     // centre x, centre z, half x, half z of the track's box
uniform vec2 uGFade;    // fade start, fade end (m outside the box)
uniform vec3 uGA;
uniform vec3 uGB;
uniform vec3 uGC;
uniform vec3 uGD;
uniform vec4 uGP;
uniform samplerCube uEnv;
varying vec3 vWorld;
varying float vDepth;
${FOG_FN}
${POOLS_FN}
${LIGHT_FN}
${HASH_FN}
${BAND_FN}
struct Surf { vec3 alb; vec3 emis; vec3 sheen; float gloss; float lod; };
float gridLine(vec2 p, float spacing, float hw) {
  vec2 q = abs(fract(p / spacing + 0.5) - 0.5) * spacing;
  vec2 fw = fwidth(p);
  return max(vlBand(q.x, hw, fw.x), vlBand(q.y, hw, fw.y));
}
${chunk}
void main() {
  vec2 p = vWorld.xz;
  vec2 q = max(abs(p - uGBox.xy) - uGBox.zw, 0.0);
  float outD = length(q);
  Surf s = groundSurf(p, outD);
  vec3 n = vec3(0.0, 1.0, 0.0);
  vec3 col = s.alb * (vlHemi(n) + vlKey(n) + vlPools(vWorld)) + s.emis;
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(V.y, 0.0), 5.0);
  col += (textureLod(uEnv, reflect(-V, n), s.lod).rgb * s.gloss + s.sheen) * (0.03 + 0.97 * fres);
  float away = smoothstep(uGFade.x, uGFade.y, outD);
  col = mix(col, uFogColor, max(vlFog(vDepth), away));
  gl_FragColor = vec4(min(col, vec3(uOutMax)), 1.0);
}
`;
}

/** Workbench: green cutting mat (uGA, lines uGB) to uGP.x m outside the box, then plywood (uGC). */
export const GROUND_WORKSHOP = /* glsl */`
Surf groundSurf(vec2 p, float outD) {
  Surf s;
  vec2 fw2 = fwidth(p);
  float fw = max(fw2.x, fw2.y);
  float onMat = 1.0 - vlStep(uGP.x, outD, fw);
  float fine = gridLine(p, 1.6, 0.035);
  float bold = gridLine(p, 8.0, 0.075);
  float mott = vnoise(p * 0.07) * 0.7 + vnoise(p * 0.9) * 0.3;
  vec3 mat = uGA * (0.80 + 0.40 * mott);
  mat = mix(mat, uGB, clamp(0.5 * fine + bold, 0.0, 1.0));
  mat = mix(mat, uGB * 1.25, vlBand(outD - (uGP.x - 2.4), 0.10, fw) * step(0.01, outD));
  float grain = vnoise(vec2(p.x * 0.045, p.y * 1.3)) * 0.7 + vnoise(vec2(p.x * 0.4, p.y * 7.0)) * 0.3;
  float ply = smoothstep(0.42, 0.5, abs(fract(p.y / 38.0) - 0.5));
  vec3 wood = uGC * (0.62 + 0.62 * grain) * (1.0 - 0.35 * ply * vnoise(p * 0.02));
  wood *= 1.0 - 0.5 * smoothstep(uGP.x + 1.6, uGP.x, outD);
  s.alb = mix(wood, mat, onMat);
  s.emis = vec3(0.0);
  s.sheen = vec3(0.0);
  s.gloss = mix(0.30, 0.16, onMat);
  s.lod = 4.0;
  return s;
}
`;

/** Arcade: blacklight carpet (uGA) with glowing 90s confetti; uGP.x = emissive gain. */
export const GROUND_ARCADE = /* glsl */`
vec3 confettiCol(float h) {
  return h < 0.25 ? vec3(1.0, 0.045, 0.42) : (h < 0.5 ? vec3(0.027, 0.76, 1.0) : (h < 0.75 ? vec3(1.0, 0.75, 0.07) : vec3(0.2, 1.0, 0.15)));
}
Surf groundSurf(vec2 p, float outD) {
  Surf s;
  vec3 base = uGA * (0.75 + 0.5 * vnoise(p * 0.6));
  base *= 0.85 + 0.3 * vnoise(p * 0.03);
  vec2 g = p / 3.6;
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5;
  vec2 rnd = hash22(cell);
  float kind = hash12(cell + 7.3);
  float ang = rnd.x * 6.2832;
  float ca = cos(ang);
  float sa = sin(ang);
  vec2 q = mat2(ca, -sa, sa, ca) * (f - (rnd - 0.5) * 0.24);
  float aa = max(fwidth(g.x), fwidth(g.y));
  float d = 1.0;
  if (kind < 0.26) d = abs(length(q) - 0.2) - 0.04;
  else if (kind < 0.5) d = max(abs(q.x) * 0.866 + q.y * 0.5, -q.y) - 0.13;
  else if (kind < 0.74) d = max(abs(q.y - 0.075 * sin(q.x * 21.0)) - 0.034, abs(q.x) - 0.3);
  else if (kind < 0.86) d = length(q) - 0.07;
  float m = 1.0 - clamp(d / max(aa, 1e-4) + 0.5, 0.0, 1.0);
  float keep = 1.0 - smoothstep(0.2, 0.55, aa);
  vec3 cc = confettiCol(rnd.y);
  // Beyond the distance where the shapes resolve, keep their average energy so the carpet does not go flat.
  vec3 far = (confettiCol(0.1) + confettiCol(0.3) + confettiCol(0.6) + confettiCol(0.9)) * 0.25 * 0.055;
  s.alb = mix(base, cc * 0.45, m * keep);
  s.emis = (cc * m * keep + far * (1.0 - keep)) * uGP.x;
  s.sheen = vec3(0.0);
  s.gloss = 0.10;
  s.lod = 4.5;
  return s;
}
`;

/**
 * Rooftop: roofing slab (uGA) with seams every 16 m, a paler worn field between them, and rain puddles that
 * mirror the sky (uGB): a little of it straight up, most of it at grazing angles. uGC tints the city's glow on
 * the wet slab.
 */
export const GROUND_ROOFTOP = /* glsl */`
Surf groundSurf(vec2 p, float outD) {
  Surf s;
  float seam = gridLine(p, 16.0, 0.13);
  float n1 = vnoise(p * 0.03 + 3.1);
  float n2 = vnoise(p * 0.35);
  float n3 = vnoise(p * 2.1);
  vec2 cell = floor(p / 16.0 + 0.5);
  float tone = 0.82 + 0.36 * hash12(cell);
  vec3 slab = uGA * tone * (0.72 + 0.32 * n2 + 0.22 * n3);
  slab *= 1.0 - 0.6 * seam;
  float puddle = smoothstep(0.54, 0.60, n1 + 0.07 * n2) * (1.0 - seam);
  float damp = smoothstep(0.40, 0.56, n1);
  s.alb = mix(slab, slab * 0.45, max(puddle, damp * 0.4));
  s.emis = (uGB * 0.20 + uGC * 0.06) * puddle + uGC * 0.012 * (1.0 - puddle);
  s.sheen = uGB * (puddle + 0.12 * damp) * uGP.x;
  s.gloss = mix(0.22 + 0.5 * damp, 1.7, puddle);
  s.lod = mix(4.0, 0.5, puddle);
  return s;
}
`;

/**
 * Canyon: sandstone (uGA) with strata bands (uGB), wind ripples and dark cracks. uGC is the light the dusk sky
 * itself throws on open ground (the hemisphere term alone leaves the low key light's red on everything).
 */
export const GROUND_CANYON = /* glsl */`
Surf groundSurf(vec2 p, float outD) {
  Surf s;
  float n = vnoise(p * 0.018);
  float w = p.y * 0.045 + n * 2.6 + vnoise(p * 0.006 + 5.0) * 5.0;
  float b = fract(w);
  float band = smoothstep(0.0, 0.08, b) * (1.0 - smoothstep(0.45, 0.6, b));
  float ripple = vnoise(vec2(p.x * 0.35 + n * 5.0, p.y * 1.9));
  float grit = vnoise(p * 2.3);
  float patchy = vnoise(p * 0.004 + 40.0);
  vec3 rock = mix(uGA, uGB, band * 0.5) * (0.62 + 0.3 * ripple + 0.14 * grit) * (0.75 + 0.5 * patchy);
  float c1 = abs(vnoise(p * 0.05 + 9.0) - 0.5);
  float fwc = max(fwidth(p.x), fwidth(p.y)) * 0.05;
  float crack = 1.0 - smoothstep(0.004, 0.012 + fwc, c1);
  crack *= smoothstep(0.35, 0.6, vnoise(p * 0.011 + 2.0));
  // R2-RENDER-07: the cracks darken the sand by 35 % (70 % read as black ink), and fade out away from the track and
  // where one pixel covers more than a few decimetres of sand (they were one-pixel scribbles at every distance).
  crack *= (1.0 - smoothstep(15.0, 120.0, outD)) * (1.0 - smoothstep(0.008, 0.02, fwc));
  s.alb = rock * (1.0 - 0.35 * crack);
  // Long shadows: the mesas block most of the low key light in streaks that run along its direction.
  vec2 sd = normalize(uKeyDir.xz + 1e-5);
  float streak = vnoise(vec2(dot(p, sd) * 0.0035, dot(p, vec2(-sd.y, sd.x)) * 0.021) + 3.0);
  float block = mix(0.30, 0.93, smoothstep(0.40, 0.56, streak));
  s.emis = s.alb * (uGC - block * uKeyCol * max(-uKeyDir.y, 0.0));
  s.sheen = vec3(0.0);
  s.gloss = 0.05;
  s.lod = 5.0;
  return s;
}
`;

/**
 * Glacier: dark ice (uGA) broken into plates by straight white cracks (cell noise), each plate its own depth of
 * blue; frost patches (uGB), fine hairline cracks, slow floor mist (uGC), a mirror sheen of the cave (uGD).
 */
export const GROUND_ICECAVE = /* glsl */`
vec3 icePlates(vec2 p) {
  vec2 g = floor(p);
  vec2 f = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  float id = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 r = o + hash22(g + o) - f;
      float d = dot(r, r);
      if (d < f1) { f2 = f1; f1 = d; id = hash12(g + o + 7.0); } else if (d < f2) { f2 = d; }
    }
  }
  return vec3(sqrt(f1), sqrt(f2), id);
}
Surf groundSurf(vec2 p, float outD) {
  Surf s;
  float fwc = max(fwidth(p.x), fwidth(p.y));
  vec2 pw = p + 3.0 * vec2(vnoise(p * 0.03), vnoise(p * 0.03 + 9.0));
  vec3 cell = icePlates(pw / 23.0);
  float gap = cell.y - cell.x;
  float crack = 1.0 - smoothstep(0.012, 0.03 + fwc / 23.0 * 1.5, gap);
  float halo = 1.0 - smoothstep(0.0, 0.16, gap);
  float c2 = abs(vnoise(p * 0.16 + 11.0) - 0.5);
  float hair = (1.0 - smoothstep(0.004, 0.016 + fwc * 0.16, c2)) * (1.0 - smoothstep(0.3, 1.2, fwc));
  float frost = smoothstep(0.56, 0.82, vnoise(p * 0.025 + 7.0) + 0.15 * vnoise(p * 0.5));
  float depth = vnoise(p * 0.012 + 20.0);
  vec3 ice = uGA * (0.45 + 0.5 * depth) * (0.55 + 0.9 * cell.z);
  s.alb = mix(ice, uGB, frost * 0.28) + uGB * (crack * 0.42 + halo * 0.05 + hair * 0.12);
  float mist = smoothstep(0.45, 0.85, vnoise(p * 0.014 + vec2(uTime * 0.012, uTime * 0.007)));
  s.emis = uGC * (mist * 0.022 + (1.0 - frost) * depth * 0.02 + crack * 0.02);
  s.sheen = uGD * (1.0 - frost) * uGP.x;
  s.gloss = mix(1.1, 0.15, frost);
  s.lod = mix(1.5, 4.5, frost);
  return s;
}
`;

/** Aurora ribbons (icecave): additive, a vertical gradient that sways in the vertex shader. uv = (along, up). */
export const AURORA_VERT = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying vec3 vCol;
void main() {
  vUv = uv;
  vCol = color;
  vec3 p = position;
  float ph = uv.x * 9.0 + color.r * 6.0;
  p.x += sin(uTime * 0.63 + ph) * 7.0 * uv.y + sin(uTime * 0.21 + ph * 0.37) * 5.0;
  p.z += cos(uTime * 0.44 + ph * 0.7) * 6.0 * uv.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

/** Aurora fragment: green at the foot to violet at the top, with vertical rays. */
export const AURORA_FRAG = /* glsl */`
precision highp float;
uniform float uTime;
uniform float uOutMax;
uniform vec3 uColLow;
uniform vec3 uColHigh;
varying vec2 vUv;
varying vec3 vCol;
${HASH_FN}
void main() {
  float rays = 0.55 + 0.45 * vnoise(vec2(vUv.x * 70.0 + uTime * 0.15, vCol.r * 9.0));
  float a = smoothstep(0.0, 0.12, vUv.y) * pow(1.0 - vUv.y, 1.4) * smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.94, vUv.x);
  vec3 c = mix(uColLow, uColHigh, smoothstep(0.1, 0.9, vUv.y)) * a * rays * vCol.g;
  gl_FragColor = vec4(min(c, vec3(uOutMax)), 1.0);
}
`;

/** Cave shell vertex (icecave): world position for the crevasse cut and the facet shading. */
export const SHELL_VERT = /* glsl */`
varying vec3 vWorld;
varying vec3 vCol;
varying float vDepth;
void main() {
  vCol = color;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mv = viewMatrix * wp;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/**
 * Cave shell fragment: faceted glacier ice seen from inside. Flat facets from screen-space derivatives, glowing
 * veins along noise isolines, and the crevasse: a jagged lens-shaped slot in the roof that is simply not drawn,
 * so the sky dome and the aurora show through, with cold light spilling round its edge.
 */
export const SHELL_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform vec4 uSlot;      // centre x, centre z, half width, half length of the crevasse
uniform vec3 uSlotDir;   // x, z: unit vector along the crevasse; y: the height above which it opens
uniform vec3 uVein;
uniform vec3 uRim;
uniform float uFogScale;
varying vec3 vWorld;
varying vec3 vCol;
varying float vDepth;
${FOG_FN}
${HASH_FN}
void main() {
  vec2 rel = vWorld.xz - uSlot.xy;
  float along = dot(rel, uSlotDir.xz);
  float across = dot(rel, vec2(-uSlotDir.z, uSlotDir.x));
  float t = clamp(1.0 - abs(along) / uSlot.w, 0.0, 1.0);
  float halfW = uSlot.z * sqrt(t) * (0.65 + 0.7 * vnoise(vec2(along * 0.035, 1.5)));
  float wob = (vnoise(vec2(along * 0.02, 7.0)) - 0.5) * uSlot.z * 2.2;
  float edge = abs(across - wob) - halfW;
  float open = step(uSlotDir.y, vWorld.y) * step(0.001, t);
  if (open > 0.5 && edge < 0.0) discard;
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (dot(n, cameraPosition - vWorld) < 0.0) n = -n;
  float facet = 0.5 + 0.5 * dot(n, normalize(vec3(0.45, 0.55, 0.7)));
  float shade = 0.45 + 1.25 * facet * facet;
  // Wall coordinates in metres: round the cave and up it.
  vec2 wp = vec2(atan(rel.y, rel.x) * 240.0, vWorld.y * 1.7 + length(rel) * 0.35);
  float grain = 0.8 + 0.4 * vnoise(wp * 0.06);
  float iso = abs(vnoise(wp * 0.011 + 3.0) - 0.5);
  float fw = fwidth(wp.x) * 0.011;
  float vein = (1.0 - smoothstep(0.012, 0.03 + fw, iso)) * smoothstep(0.42, 0.62, vnoise(wp * 0.0045 + 9.0));
  float breathe = 0.75 + 0.25 * sin(uTime * 0.45 + wp.x * 0.012);
  float rim = exp(-max(edge, 0.0) / 26.0) * open;
  vec3 c = vCol * shade * grain * (1.0 + 1.6 * rim) + uVein * vein * breathe + uRim * rim * rim;
  c = min(c, vec3(uOutMax));
  gl_FragColor = vec4(mix(c, uFogColor, vlFog(vDepth * uFogScale)), 1.0);
}
`;
