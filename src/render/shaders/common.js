// Voltline render — shared GLSL chunks (04 §3.3): fog, light pools, hashes, value noise.
// Strings only. Every custom material declares the same uniform names and is handed the SAME uniform objects
// (see renderer.js `shared`), so one write per frame updates them all.

/** Number of light pools (0–3 venue, 4 start gantry, 5 dynamic). */
export const POOL_COUNT = 6;

/** Uniform declarations of the shared lighting state. */
export const COMMON_PARS = /* glsl */`
uniform float uTime;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uPoolPos[${POOL_COUNT}];
uniform vec3 uPoolCol[${POOL_COUNT}];
uniform float uPoolR[${POOL_COUNT}];
uniform vec3 uHemiSky;
uniform vec3 uHemiGround;
uniform vec3 uKeyDir;
uniform vec3 uKeyCol;
uniform float uOutMax;
`;

/** Exponential-squared fog, identical to THREE.FogExp2 so stock materials match. */
export const FOG_FN = /* glsl */`
float vlFog(float viewDepth) {
  float f = uFogDensity * viewDepth;
  return 1.0 - exp(-f * f);
}
`;

/** Light pools: Gaussian spots on the ground plane that fade with height above the pool (04 §3.3). */
export const POOLS_FN = /* glsl */`
vec3 vlPools(vec3 P) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${POOL_COUNT}; i++) {
    vec2 dxz = P.xz - uPoolPos[i].xz;
    float r = max(uPoolR[i], 1e-3);
    sum += uPoolCol[i] * exp(-dot(dxz, dxz) / (r * r)) * clamp(1.0 - (P.y - uPoolPos[i].y) / 60.0, 0.0, 1.0);
  }
  return sum;
}
`;

/** Hemisphere + key light, the analytic twin of the two real lights (04 §3.4). */
export const LIGHT_FN = /* glsl */`
vec3 vlHemi(vec3 n) {
  return mix(uHemiGround, uHemiSky, 0.5 + 0.5 * n.y);
}
vec3 vlKey(vec3 n) {
  return uKeyCol * max(dot(n, -uKeyDir), 0.0);
}
`;

/** Sine-free hashes and 2-octave value noise. */
export const HASH_FN = /* glsl */`
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise1(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float vnoise(vec2 p) {
  return 0.667 * vnoise1(p) + 0.333 * vnoise1(p * 2.03 + 17.1);
}
`;

/** Energy-preserving anti-aliased band: 1 inside |x| < hw, filtered over the pixel footprint fw. */
export const BAND_FN = /* glsl */`
float vlBand(float x, float hw, float fw) {
  float f = max(fw, 1e-5);
  float t = clamp((hw - abs(x)) / f + 0.5, 0.0, 1.0);
  float e = hw + 0.5 * f;
  return t * (f > 2.0 * hw ? 2.0 * hw * f / (e * e) : 1.0);
}
float vlStep(float edge, float x, float fw) {
  return clamp((x - edge) / max(fw, 1e-5) + 0.5, 0.0, 1.0);
}
`;

/**
 * Patch a stock lit material (Lambert / Standard / Phong) so the light pools join its diffuse irradiance and the
 * LDR clamp applies to its output. Works through `onBeforeCompile`; the material must not already use it.
 * @param {object} material THREE material
 * @param {object} shared the renderer's shared uniform objects (`uPoolPos`, `uPoolCol`, `uPoolR`, `uOutMax`)
 * @param {string} [key] program cache key suffix
 * @returns {object} the material
 */
export function patchLitMaterial(material, shared, key = 'vl-lit-1') {
  material.onBeforeCompile = (shader) => {
    injectPools(shader, shared);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/**
 * The shader edit behind `patchLitMaterial`, for callers that have their own `onBeforeCompile`
 * (the car factory's shader hook). Adds a world-position varying when the shader has none.
 * @param {object} shader the object three.js passes to `onBeforeCompile`
 * @param {object} shared shared uniform objects
 * @param {{worldVarying?: string, irradianceMarker?: string, parsMarker?: string, outputMarker?: string}} [o]
 *   use an existing world-position varying / marker lines instead of the stock chunk names
 */
export function injectPools(shader, shared, o = {}) {
  shader.uniforms.uPoolPos = shared.uPoolPos;
  shader.uniforms.uPoolCol = shared.uPoolCol;
  shader.uniforms.uPoolR = shared.uPoolR;
  shader.uniforms.uOutMax = shared.uOutMax;
  const world = o.worldVarying || 'vVlPoolWorld';
  const pars = /* glsl */`
uniform vec3 uPoolPos[${POOL_COUNT}];
uniform vec3 uPoolCol[${POOL_COUNT}];
uniform float uPoolR[${POOL_COUNT}];
uniform float uOutMax;
${o.worldVarying ? '' : `varying vec3 ${world};`}
${POOLS_FN}
`;
  if (!o.worldVarying) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 ${world};`)
      .replace('#include <project_vertex>', /* glsl */`#include <project_vertex>
{
  vec4 vlW = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    vlW = instanceMatrix * vlW;
  #endif
  ${world} = (modelMatrix * vlW).xyz;
}`);
  }
  let frag = shader.fragmentShader;
  frag = o.parsMarker ? frag.replace(o.parsMarker, `${o.parsMarker}\n${pars}`) : frag.replace('#include <common>', `#include <common>\n${pars}`);
  // Stock materials turn irradiance into radiance with albedo / π; pools are specified as radiance per unit albedo.
  const add = `irradiance += vlPools(${world}) * 3.14159265;`;
  if (o.irradianceMarker) frag = frag.replace(o.irradianceMarker, `${o.irradianceMarker}\n${add}`);
  else frag = frag.replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n${add}`);
  const clampOut = 'outgoingLight = min(outgoingLight, vec3(uOutMax));';
  if (o.outputMarker) frag = frag.replace(o.outputMarker, `${clampOut}\n${o.outputMarker}`);
  else frag = frag.replace('#include <opaque_fragment>', `${clampOut}\n#include <opaque_fragment>`);
  shader.fragmentShader = frag;
}
