// Voltline render — GLSL of the effect materials (04 §3.2, §8): M_PART_ADD / M_PART_ALPHA (particle pools),
// M_RIBBON (boost trails, lane traces), M_SKID (skid marks), M_CONE (re-slot beam) and the tunnel / pinch neon.
// Strings only. Every material is handed the renderer's shared uniform objects (uTime, fog, pools, hemi, key).

import { COMMON_PARS, FOG_FN, POOLS_FN, LIGHT_FN } from '../shaders/common.js';

/** Sprite atlas layout (04 §8.2): 4 × 2 cells. */
export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 2;

/**
 * Particle vertex shader. Motion is closed-form from the birth time, so a frame at any `uTime` needs no history:
 *   pos = aPos + aVel·(1 − e^(−k·age))/k − Y·9.81·g·age²/2
 * Instance attributes: aPos, aVel, aTime (birth, life), aSize (birth, death), aColA / aColB (rgb + a: see the
 * fragment shaders), aMisc (gravity scale, drag k, stretch, sprite index + seed in the fraction).
 * `#define ALPHA_POOL` selects the lit, alpha-blended variant.
 */
export const PARTICLE_VERT = /* glsl */`
uniform float uTime;
uniform vec3 uCamVel;   // velocity of the camera (≈ the view car's): streaks are drawn as that camera sees them move
attribute vec3 aPos;
attribute vec3 aVel;
attribute vec2 aTime;
attribute vec2 aSize;
attribute vec4 aColA;
attribute vec4 aColB;
attribute vec4 aMisc;
varying vec2 vUv;
varying vec4 vCol;
varying float vDepth;
#ifdef ALPHA_POOL
varying vec3 vWorld;
varying float vLit;
varying float vFloor;
#endif
void main() {
  float age = uTime - aTime.x;
  float life = aTime.y;
  vUv = vec2(0.0);
  vCol = vec4(0.0);
  vDepth = 0.0;
#ifdef ALPHA_POOL
  vWorld = vec3(0.0);
  vLit = 0.0;
  vFloor = 10.0;
#endif
  if (age < 0.0 || age >= life || life <= 0.0) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);   // dead: collapsed outside the clip volume
    return;
  }
  float k = max(aMisc.y, 1e-3);
  float e = exp(-k * age);
  vec3 P = aPos + aVel * ((1.0 - e) / k) + vec3(0.0, -4.905 * aMisc.x * age * age, 0.0);
  vec3 V = aVel * e + vec3(0.0, -9.81 * aMisc.x * age, 0.0);
  float u = age / life;
  float size = mix(aSize.x, aSize.y, u);
  float sprite = floor(aMisc.w + 1e-4);
  float seed = fract(aMisc.w);
#ifdef ALPHA_POOL
  // A negative stretch is a lift (R2-RENDER-03): the centre stays at least -aMisc.z x the size above the point the
  // particle was spawned at (the road), so a growing smoke puff does not sink into the road.
  float lift = aMisc.z < 0.0 ? -aMisc.z : 0.0;
  if (lift > 0.0) P.y = max(P.y, aPos.y + lift * size);
#endif
  vec4 mv = viewMatrix * vec4(P, 1.0);
  vec2 c = position.xy;
  vec2 off;
  if (aMisc.z > 0.0) {
    // Streak: the long axis follows the velocity as seen from the camera.
    vec3 Vr = V - uCamVel;
    vec3 vv = (viewMatrix * vec4(Vr, 0.0)).xyz;
    float sp = length(Vr);
    float l2 = length(vv.xy);
    vec2 dir = l2 > 1e-4 ? vv.xy / l2 : vec2(1.0, 0.0);
    float len = size + aMisc.z * sp * 0.03 * (sp > 1e-4 ? l2 / sp : 0.0);
    off = dir * (c.x * len) + vec2(-dir.y, dir.x) * (c.y * size);
  } else if (sprite > 5.5 && sprite < 6.5) {
    // Rectangle (confetti, flakes, debris): spins in the view plane and flutters edge-on.
    float ang = seed * 6.2831853 + age * (2.0 + 5.0 * seed);
    float flut = sin(age * (6.0 + 8.0 * seed) + seed * 40.0);
    vec2 q = vec2(c.x, c.y * 0.57 * flut) * size;
    float ca = cos(ang);
    float sa = sin(ang);
    off = vec2(ca * q.x - sa * q.y, sa * q.x + ca * q.y);
  } else if (sprite > 4.5 && sprite < 5.5) {
    float ang = seed * 6.2831853;
    float ca = cos(ang);
    float sa = sin(ang);
    off = vec2(ca * c.x - sa * c.y, sa * c.x + ca * c.y) * size;
  } else {
    off = c * size;
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  vDepth = -mv.z;
#ifdef ALPHA_POOL
  // Height of this quad corner above that floor, in units of 0.35 x size (the world y of the view-plane offset is
  // its dot product with the camera's right / up axes' y, i.e. column 1 of the view rotation): the fragment fades
  // the puff out toward the road instead of letting it be cut.
  if (lift > 0.0) vFloor = (P.y + viewMatrix[1].x * off.x + viewMatrix[1].y * off.y - aPos.y) / max(0.35 * size, 1e-3);
#endif
  vUv = vec2((mod(sprite, ${ATLAS_COLS}.0) + c.x + 0.5) / ${ATLAS_COLS}.0,
             1.0 - (floor(sprite / ${ATLAS_COLS}.0) + 0.5 - c.y) / ${ATLAS_ROWS}.0);
  float fade = smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.6, 1.0, u));
#ifdef ALPHA_POOL
  vec3 rgb = mix(aColA.rgb, aColB.rgb, u);
  vCol = vec4(rgb, aColA.a * fade);
  vLit = aColB.a;
  vWorld = P;
#else
  // aColB.a > 0 is an exponent on the colour ramp: below 1 the particle reaches its death colour early (guide
  // sparks flash white-hot for an instant, then fly as their tail colour).
  vec3 rgb = mix(aColA.rgb, aColB.rgb, aColB.a > 0.0 ? pow(u, aColB.a) : u);
  vCol = vec4(rgb * (fade * aColA.a), 1.0);
#endif
}
`;

/** M_PART_ADD fragment: HDR colour × sprite, additive, fogged by (1 − f). */
export const PARTICLE_ADD_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform sampler2D uSprites;
varying vec2 vUv;
varying vec4 vCol;
varying float vDepth;
${FOG_FN}
void main() {
  float a = texture2D(uSprites, vUv).r;
  vec3 c = vCol.rgb * a * (1.0 - vlFog(vDepth));
  gl_FragColor = vec4(min(c, vec3(uOutMax)), 1.0);
}
`;

/** M_PART_ALPHA fragment: albedo lit by the hemisphere, key and light pools; `aColB.a` is the self-lit share. */
export const PARTICLE_ALPHA_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform sampler2D uSprites;
varying vec2 vUv;
varying vec4 vCol;
varying float vDepth;
varying vec3 vWorld;
varying float vLit;
varying float vFloor;
${FOG_FN}
${POOLS_FN}
${LIGHT_FN}
void main() {
  float a = texture2D(uSprites, vUv).r * vCol.a * smoothstep(0.0, 1.0, vFloor);
  if (a < 0.004) discard;
  vec3 light = (vlHemi(vec3(0.0, 1.0, 0.0)) + 0.5 * uKeyCol) * 3.14159265 + vlPools(vWorld) + vec3(0.10);
  vec3 c = vCol.rgb * mix(light, vec3(1.0), vLit);
  c = mix(c, uFogColor, vlFog(vDepth));
  gl_FragColor = vec4(min(c, vec3(uOutMax)), a);
}
`;

/** M_RIBBON vertex: world-space strips with an HDR colour per vertex and a side coordinate for the soft edge. */
export const RIBBON_VERT = /* glsl */`
attribute vec4 aCol;    // rgb (linear, HDR), side (−1 … +1 across the ribbon)
varying vec3 vCol;
varying float vSide;
varying float vDepth;
void main() {
  vCol = aCol.rgb;
  vSide = aCol.a;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** M_RIBBON fragment: additive, bright core, soft edges. */
export const RIBBON_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
varying vec3 vCol;
varying float vSide;
varying float vDepth;
${FOG_FN}
void main() {
  float e = 1.0 - vSide * vSide;
  vec3 c = vCol * e * (0.55 + 0.45 * e) * (1.0 - vlFog(vDepth));
  gl_FragColor = vec4(min(c, vec3(uOutMax)), 1.0);
}
`;

/** M_SKID vertex: quads on the road; `aSkid` = (alpha, birth time, side). */
export const SKID_VERT = /* glsl */`
uniform float uTime;
attribute vec3 aSkid;
varying float vAlpha;
varying float vSide;
varying float vDepth;
void main() {
  float age = uTime - aSkid.y;
  vAlpha = age < 0.0 ? 0.0 : aSkid.x * (1.0 - clamp(age / 12.0, 0.0, 1.0));
  vSide = aSkid.z;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** M_SKID fragment: near-black rubber, normal blend. */
export const SKID_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
uniform vec3 uSkidCol;
varying float vAlpha;
varying float vSide;
varying float vDepth;
${FOG_FN}
void main() {
  float a = vAlpha * (1.0 - smoothstep(0.55, 1.0, abs(vSide)));
  if (a < 0.004) discard;
  vec3 c = mix(uSkidCol, uFogColor, vlFog(vDepth));
  gl_FragColor = vec4(c, a);
}
`;

/** M_CONE vertex (re-slot beam): an instanced open cylinder; instance colour = rgb × gain. */
export const BEAM_VERT = /* glsl */`
varying vec3 vCol;
varying float vH;
varying float vFacing;
varying float vDepth;
void main() {
  vCol = vec3(1.0);
#ifdef USE_INSTANCING_COLOR
  vCol = instanceColor;
#endif
  vH = uv.y;
  vec4 wp = modelMatrix * (instanceMatrix * vec4(position, 1.0));
  vec3 wn = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * vec3(normal.x, 0.0, normal.z)));
  vec3 toCam = normalize(cameraPosition - wp.xyz);
  vFacing = abs(dot(wn, normalize(vec3(toCam.x, 0.0, toCam.z))));
  vec4 mv = viewMatrix * wp;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** M_CONE fragment: additive; bright where the cylinder faces the camera, fading with height, with rising bands. */
export const BEAM_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
varying vec3 vCol;
varying float vH;
varying float vFacing;
varying float vDepth;
${FOG_FN}
void main() {
  // A soft shaft: densest on its axis as seen from the camera, brightest at the foot, gone well before the top,
  // and faint enough (both faces add up) that the track stays readable through it.
  float core = vFacing * vFacing * vFacing;
  float up = pow(1.0 - vH, 3.0);
  float foot = smoothstep(0.0, 0.012, vH);
  float bands = 0.88 + 0.12 * sin(vH * 110.0 - uTime * 16.0);
  vec3 c = vCol * 0.15 * (0.05 + 0.95 * core) * (0.02 + 0.98 * up) * foot * bands * (1.0 - vlFog(vDepth));
  gl_FragColor = vec4(min(c, vec3(uOutMax)), 1.0);
}
`;

/**
 * Tunnel ribs and pinch gates: unlit vertex colour like M_NEON, plus a light pulse that runs along the track.
 * `aPulse` = (station along the feature in metres, pulse weight 0 … 1, kind: 0 tunnel chase light, 1 blink).
 */
export const EXTRAS_VERT = /* glsl */`
uniform float uTime;
attribute vec3 aPulse;
varying vec3 vCol;
varying float vDepth;
void main() {
  float wave = 0.5 + 0.5 * sin(aPulse.x * 0.18 - uTime * 5.5);
  float blink = step(0.5, fract(uTime * 2.0 + aPulse.x * 0.05));
  float m = aPulse.z < 0.5 ? mix(0.45, 1.6, wave * wave) : mix(0.35, 1.5, blink);
  vCol = color * mix(1.0, m, aPulse.y);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** Fragment of the tunnel / pinch mesh. */
export const EXTRAS_FRAG = /* glsl */`
precision highp float;
${COMMON_PARS}
varying vec3 vCol;
varying float vDepth;
${FOG_FN}
void main() {
  vec3 c = min(vCol, vec3(uOutMax));
  gl_FragColor = vec4(mix(c, uFogColor, vlFog(vDepth)), 1.0);
}
`;
