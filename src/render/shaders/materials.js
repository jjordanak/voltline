// Voltline render — the small custom materials of 04 §3.2: M_NEON, the sign boards, M_SKY, M_GROUND and the
// ground shadow / glow strip. GLSL strings only; track.js and sky.js wrap them in ShaderMaterials.

import { COMMON_PARS, FOG_FN, POOLS_FN, LIGHT_FN, HASH_FN, BAND_FN } from './common.js';

/** M_NEON vertex: unlit `color × uGain`, optional instancing and instance colour, optional texture. */
export const NEON_VERT = /* glsl */`
varying vec3 vCol;
varying float vDepth;
#ifdef USE_MAP
varying vec2 vUv;
#endif
void main() {
  vCol = vec3(1.0);
#ifdef USE_COLOR
  vCol *= color;
#endif
#ifdef USE_INSTANCING_COLOR
  vCol *= instanceColor;
#endif
#ifdef USE_MAP
  vUv = uv;
#endif
  vec4 p = vec4(position, 1.0);
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
#endif
  vec4 mv = modelViewMatrix * p;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** M_NEON fragment. */
export const NEON_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform float uGain;
#ifdef USE_MAP
uniform sampler2D map;
varying vec2 vUv;
#endif
varying vec3 vCol;
varying float vDepth;
${FOG_FN}
void main() {
  vec3 c = vCol * uGain;
#ifdef USE_MAP
  c *= texture2D(map, vUv).rgb;
#endif
  c = min(c, vec3(uOutMax));
  gl_FragColor = vec4(mix(c, uFogColor, vlFog(vDepth)), 1.0);
}
`;

/** Sign boards (04 §4.7): one instanced quad; the glyph is drawn from the UVs, no texture. */
export const SIGN_VERT = /* glsl */`
attribute vec4 aSign;   // r, g, b, glyph + 8·flip
varying vec2 vUv;
varying vec4 vSign;
varying float vDepth;
void main() {
  vUv = uv;
  vSign = aSign;
  vec4 mv = modelViewMatrix * (instanceMatrix * vec4(position, 1.0));
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** Sign fragment: glyph 0 chevron, 1 crest, 2 zone open, 3 zone closed. */
export const SIGN_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
varying vec2 vUv;
varying vec4 vSign;
varying float vDepth;
${FOG_FN}
float seg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
void main() {
  float flip = step(7.5, vSign.a);
  float glyph = vSign.a - 8.0 * flip;
  vec2 p = vUv * 2.0 - 1.0;
  p.x = mix(p.x, -p.x, flip);
  float aa = max(fwidth(p.x), fwidth(p.y));
  float dist = 9.0;
  float w = 0.13;
  if (glyph < 0.5) {
    for (int k = 0; k < 2; k++) {
      vec2 o = vec2(-0.45 + 0.75 * float(k), 0.0);
      dist = min(dist, min(seg(p, o + vec2(-0.2, 0.62), o + vec2(0.3, 0.0)), seg(p, o + vec2(-0.2, -0.62), o + vec2(0.3, 0.0))));
    }
  } else if (glyph < 1.5) {
    dist = min(seg(p, vec2(-0.6, -0.4), vec2(0.0, 0.45)), seg(p, vec2(0.6, -0.4), vec2(0.0, 0.45)));
  } else if (glyph < 2.5) {
    dist = min(min(seg(p, vec2(-0.25, 0.6), vec2(-0.7, 0.0)), seg(p, vec2(-0.25, -0.6), vec2(-0.7, 0.0))),
               min(seg(p, vec2(0.25, 0.6), vec2(0.7, 0.0)), seg(p, vec2(0.25, -0.6), vec2(0.7, 0.0))));
    w = 0.15;
  } else {
    dist = min(seg(p, vec2(-0.55, -0.55), vec2(0.55, 0.55)), seg(p, vec2(-0.55, 0.55), vec2(0.55, -0.55)));
    w = 0.15;
  }
  float m = clamp((w - dist) / max(aa, 1e-4) + 0.5, 0.0, 1.0);
  if (m < 0.02) discard;
  vec3 c = min(vSign.rgb * m, vec3(uOutMax));
  gl_FragColor = vec4(mix(c, uFogColor, vlFog(vDepth)), 1.0);
}
`;

/** M_SKY vertex: the dome is centred on the camera. */
export const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w * 0.99999;
}
`;

/** M_SKY fragment: three-stop gradient, hashed stars, an optional soft glow low in one direction. */
export const SKY_FRAG = /* glsl */`
precision highp float;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyBottom;
uniform float uStars;
uniform vec4 uGlow;      // direction xz (unit), width, gain
uniform vec3 uGlowCol;
uniform float uOutMax;
varying vec3 vDir;
${HASH_FN}
void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;
  vec3 c = h >= 0.0 ? mix(uSkyHorizon, uSkyTop, pow(h, 0.55)) : mix(uSkyHorizon, uSkyBottom, pow(-h, 0.4));
  if (uGlow.w > 0.0) {
    float az = max(dot(normalize(dir.xz + 1e-5), uGlow.xy), 0.0);
    c += uGlowCol * uGlow.w * pow(az, uGlow.z) * exp(-abs(h) * 9.0);
  }
  if (uStars > 0.0 && h > 0.02) {
    // Stars live on a cube-mapped grid so they do not stretch at the zenith.
    vec3 a = abs(dir);
    vec2 uv = a.y > a.x && a.y > a.z ? dir.xz / a.y : (a.x > a.z ? dir.zy / a.x : dir.xy / a.z);
    float face = a.y > a.x && a.y > a.z ? 0.0 : (a.x > a.z ? 1.0 : 2.0);
    vec2 g = uv * 90.0 + face * 37.0;
    vec2 cell = floor(g);
    float r = hash12(cell);
    if (r > 1.0 - 0.06 * uStars) {
      vec2 o = hash22(cell + 3.0) * 0.6 + 0.2;
      float dd = length(g - cell - o);
      float px = max(fwidth(g.x), fwidth(g.y));
      float size = 0.5 * px + 0.04;
      c += vec3(0.8, 0.88, 1.0) * (0.25 + 0.75 * hash12(cell + 9.0)) * smoothstep(size, 0.0, dd) * smoothstep(0.02, 0.2, h) * 0.9;
    }
  }
  gl_FragColor = vec4(min(c, vec3(uOutMax)), 1.0);
}
`;

/** M_GROUND vertex. */
export const GROUND_VERT = /* glsl */`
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
 * M_GROUND fragment of the neutral venue: a dark studio floor with a fine and a bold grid, lit by the hemisphere,
 * the key and the pools, with a faint glossy sheen, fading into the fog colour away from the track's box.
 */
export const GROUND_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform vec3 uGroundA;     // floor albedo
uniform vec3 uGroundB;     // grid line albedo
uniform vec4 uGroundBox;   // centre x, centre z, half x, half z of the track's box
uniform vec4 uGroundGrid;  // fine spacing, bold spacing, fade start, fade end
uniform samplerCube uEnv;
uniform float uGroundGloss;
varying vec3 vWorld;
varying float vDepth;
${FOG_FN}
${POOLS_FN}
${LIGHT_FN}
${HASH_FN}
${BAND_FN}
float gridLine(vec2 p, float spacing, float hw) {
  vec2 q = abs(fract(p / spacing + 0.5) - 0.5) * spacing;
  vec2 fw = fwidth(p);
  return max(vlBand(q.x, hw, fw.x), vlBand(q.y, hw, fw.y));
}
void main() {
  vec2 p = vWorld.xz;
  float fine = gridLine(p, uGroundGrid.x, 0.03);
  float bold = gridLine(p, uGroundGrid.y, 0.07);
  float mott = vnoise(p * 0.11) * 0.6 + vnoise(p * 0.9) * 0.4;
  vec3 alb = uGroundA * (0.75 + 0.5 * mott);
  alb = mix(alb, uGroundB, clamp(0.4 * fine + bold, 0.0, 1.0));
  vec3 n = vec3(0.0, 1.0, 0.0);
  vec3 col = alb * (vlHemi(n) + vlKey(n) + vlPools(vWorld));
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(V.y, 0.0), 5.0);
  col += textureLod(uEnv, reflect(-V, n), 3.5).rgb * fres * uGroundGloss;
  vec2 q = max(abs(p - uGroundBox.xy) - uGroundBox.zw, 0.0);
  float away = smoothstep(uGroundGrid.z, uGroundGrid.w, length(q));
  col = mix(col, uFogColor, max(vlFog(vDepth), away));
  gl_FragColor = vec4(min(col, vec3(uOutMax)), 1.0);
}
`;

/** Ground shadow + neon glow strip under and beside the deck (premultiplied blending: glow adds, shadow darkens). */
export const STRIP_VERT = /* glsl */`
attribute vec4 aStrip;    // t (0 deck edge … 1 outer edge), side (+1 left, −1 right), shadow, glow
varying vec4 vStrip;
varying float vDepth;
void main() {
  vStrip = aStrip;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** Ground strip fragment. */
export const STRIP_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform vec3 uNeonL;
uniform vec3 uNeonR;
uniform float uGlowGain;
varying vec4 vStrip;
varying float vDepth;
${FOG_FN}
void main() {
  float t = vStrip.x;
  float fog = 1.0 - vlFog(vDepth);
  float shadow = vStrip.z * (1.0 - smoothstep(0.0, 0.32, t));
  vec3 neon = mix(uNeonR, uNeonL, clamp(vStrip.y * 0.5 + 0.5, 0.0, 1.0));
  float fall = exp(-t * 5.0) * (1.0 - t) * smoothstep(0.0, 0.04, t);
  vec3 glow = min(neon * uGlowGain * vStrip.w * fall, vec3(uOutMax)) * fog;
  gl_FragColor = vec4(glow, shadow * fog);
}
`;
