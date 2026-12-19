// Voltline render — car studio reflection (visual director, 2026-12-19): a procedural horizon band and overhead
// softbox added to M_CAR's image-based specular radiance through the car factory's shader hook (renderer.js).

/**
 * Car studio reflection (visual director, 2026-12-19). The venue environment cube is captured from the track centre
 * and is dim in every night venue, so paint reflected almost nothing: metallic paints went muddy brown, gloss paint
 * read flat and glass was black. A procedural studio term joins the image-based specular radiance of M_CAR (so the
 * BRDF's Fresnel and the finish's roughness / metalness weight it): a soft horizon band (the light line along the
 * flanks of a car render) and an overhead softbox. Luminances in linear radiance before the paint's F0.
 */
export const CAR_STUDIO = { HORIZON: 3.2, TOP: 1.2 };

/**
 * Scale a THREE.Color to a given Rec.709 luminance (black stays black).
 * @param {object} c THREE.Color (linear)
 * @param {number} lum target luminance
 * @returns {object} c
 */
export function setLum(c, lum) {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return l > 1e-6 ? c.multiplyScalar(lum / l) : c;
}

const CAR_STUDIO_PARS = /* glsl */`
uniform vec3 uCarStudioH;
uniform vec3 uCarStudioT;
vec3 vlStudio(vec3 R, float rough) {
  float w = 0.07 + 0.45 * rough;
  float band = exp(-(R.y - 0.06) * (R.y - 0.06) / (w * w)) * (1.0 - 0.6 * rough);
  float top = smoothstep(0.45 - 0.3 * rough, 0.85, R.y) * (1.0 - 0.4 * rough);
  return uCarStudioH * band + uCarStudioT * top;
}
`;

/**
 * Splice the studio reflection into an M_CAR fragment shader (after the stock image-based lighting).
 * @param {object} shader the object three.js passes to onBeforeCompile
 * @param {object} shared the renderer's shared uniforms
 */
export function injectCarStudio(shader, shared) {
  shader.uniforms.uCarStudioH = shared.uCarStudioH;
  shader.uniforms.uCarStudioT = shared.uCarStudioT;
  shader.fragmentShader = shader.fragmentShader
    .replace('//<vl_pars>', `//<vl_pars>\n${CAR_STUDIO_PARS}`)
    .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( RE_IndirectSpecular )
{
  vec3 vlR = reflect( - geometryViewDir, geometryNormal );
  vlR = normalize( mix( vlR, geometryNormal, pow4( material.roughness ) ) );
  vlR = transformDirectionByInverseViewMatrix( vlR, viewMatrix );
  radiance += vlStudio( vlR, material.roughness );
}
#endif`);
}
