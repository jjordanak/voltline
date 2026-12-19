// Voltline render — GLSL of the car materials (04 §5.6 M_CAR patch, §5.8 M_HOLO, §5.10 M_WHEEL patch).
// Strings only. The M_CAR and M_WHEEL pieces are spliced into MeshStandardMaterial by cars.js.
//
// Contract for the render core's shared-chunk hook (see cars.js `setShaderHook`):
//   every fragment shader contains the marker lines `//<vl_pars>` (global scope) and `//<vl_output>`;
//   M_CAR and M_WHEEL also contain `//<vl_irradiance>` right after `#include <lights_fragment_begin>`;
//   `varying vec3 vVlWorld` (world position) is declared in all three materials.

/** Vertex declarations of M_CAR. */
export const CAR_VERT_PARS = /* glsl */`
varying vec3 vVlWorld;
varying float vVlLocalY;
`;

/** After `<project_vertex>`: world position and the local height (rail tint fades with it). */
export const CAR_VERT_MAIN = /* glsl */`
vVlLocalY = position.y;
{
  vec4 vlW = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    vlW = instanceMatrix * vlW;
  #endif
  vVlWorld = ( modelMatrix * vlW ).xyz;
}
`;

/** Fragment declarations of M_CAR. */
export const CAR_FRAG_PARS = /* glsl */`
uniform sampler2D uMask;
uniform vec3 uHeadCol;
uniform float uHead;
uniform vec3 uTailCol;
uniform float uTail;
uniform vec3 uStripCol;
uniform float uStrip;
uniform vec3 uRimCol;
uniform vec3 uRailTint;
uniform vec3 uShiftCol;
uniform float uShiftAmt;
uniform float uEmGain;
uniform float uOutGain;
varying vec3 vVlWorld;
varying float vVlLocalY;
//<vl_pars>
`;

/** Replaces `<emissivemap_fragment>`: light groups, rim light, rail tint, pearl shift (04 §5.6). */
export const CAR_FRAG_EMISSIVE = /* glsl */`
{
  vec3 vlMask = texture2D( uMask, vMapUv ).rgb;
  float vlNV = saturate( dot( normal, normalize( vViewPosition ) ) );
  // Pearl: the paint shifts hue at grazing angles (ORM red = paint mask).
  diffuseColor.rgb = mix( diffuseColor.rgb, uShiftCol, uShiftAmt * texelRoughness.r * pow( 1.0 - vlNV, 2.5 ) );
  totalEmissiveRadiance += ( vlMask.r * uHeadCol * uHead + vlMask.g * uStripCol * uStrip + vlMask.b * uTailCol * uTail ) * uEmGain;
  totalEmissiveRadiance += uRimCol * ( 0.55 * pow( 1.0 - vlNV, 3.0 ) );
  totalEmissiveRadiance += uRailTint * ( 0.22 * smoothstep( 0.60, 0.10, vVlLocalY ) );
}
`;

/** Vertex declarations of M_WHEEL (instanced attributes: atlas cell, rim tint, rim glow). */
export const WHEEL_VERT_PARS = /* glsl */`
attribute float aCell;
attribute vec3 aTint;
attribute vec3 aGlow;
varying vec3 vVlWorld;
varying float vVlLocalY;
varying vec3 vVlTint;
varying vec3 vVlGlow;
`;

/** After `<uv_vertex>`: move the unit-cell UVs into the instance's atlas cell (4 × 4, row 0 at the top). */
export const WHEEL_VERT_UV = /* glsl */`
{
  vec2 vlUv = ( uv + vec2( mod( aCell, 4.0 ), 3.0 - floor( aCell / 4.0 ) ) ) * 0.25;
  vMapUv = vlUv;
  vRoughnessMapUv = vlUv;
  vMetalnessMapUv = vlUv;
  vVlTint = aTint;
  vVlGlow = aGlow;
}
`;

/** Fragment declarations of M_WHEEL. */
export const WHEEL_FRAG_PARS = /* glsl */`
varying vec3 vVlWorld;
varying float vVlLocalY;
varying vec3 vVlTint;
varying vec3 vVlGlow;
//<vl_pars>
`;

/** After `<metalnessmap_fragment>`: the instance colour tints the metal of the rim only (ORM blue). */
export const WHEEL_FRAG_TINT = /* glsl */`
diffuseColor.rgb *= mix( vec3( 1.0 ), vVlTint, texelMetalness.b );
`;

/** Replaces `<emissivemap_fragment>`: the rim ring of the glow styles (ORM red). */
export const WHEEL_FRAG_EMISSIVE = /* glsl */`
totalEmissiveRadiance += vVlGlow * texelRoughness.r;
`;

/** M_HOLO vertex shader. */
export const HOLO_VERT = /* glsl */`
varying vec3 vVlWorld;
varying vec3 vVlNormal;
varying vec3 vVlView;
#include <fog_pars_vertex>
void main() {
  vec4 vlW = modelMatrix * vec4( position, 1.0 );
  vVlWorld = vlW.xyz;
  vVlNormal = mat3( modelMatrix ) * normal;
  vVlView = cameraPosition - vlW.xyz;
  vec4 mvPosition = viewMatrix * vlW;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

/** M_HOLO fragment shader: Fresnel hologram with faint scan lines, additive (04 §5.8). */
export const HOLO_FRAG = /* glsl */`
uniform vec3 uColor;
uniform float uGain;
uniform float uTime;
varying vec3 vVlWorld;
varying vec3 vVlNormal;
varying vec3 vVlView;
#include <fog_pars_fragment>
//<vl_pars>
void main() {
  float vlNV = abs( dot( normalize( vVlNormal ), normalize( vVlView ) ) );
  float vlScan = 0.85 + 0.15 * sin( vVlWorld.y * 40.0 - uTime * 6.0 );
  vec3 outgoingLight = uColor * ( 0.20 + 1.6 * pow( 1.0 - vlNV, 2.0 ) ) * vlScan * uGain;
  //<vl_output>
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float vlFog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    #else
      float vlFog = smoothstep( fogNear, fogFar, vFogDepth );
    #endif
    outgoingLight *= 1.0 - vlFog;
  #endif
  gl_FragColor = vec4( outgoingLight, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
