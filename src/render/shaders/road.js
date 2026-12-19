// Voltline render — M_ROAD (04 §4.4): one fragment shader paints everything that lies on the deck.
// Inputs per fragment: d (m, left positive), s (m), world position, the road frame, the view vector.
// Paint comes from the RGBA32F data texture built by geom/trackGeom.js `buildTrackTex`.

import { COMMON_PARS, FOG_FN, POOLS_FN, LIGHT_FN, HASH_FN, BAND_FN } from './common.js';

/** Entries of the per-car uniform arrays (6 slotted cars + 2 ghosts). */
export const ROAD_MAX_CARS = 8;

/** Vertex shader of M_ROAD. */
export const ROAD_VERT = /* glsl */`
attribute vec3 aTan;
attribute vec2 aWall;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vT;
varying vec2 vWall;
varying float vDepth;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vN = normal;
  vT = aTan;
  vWall = aWall;
  vec4 mv = viewMatrix * wp;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

/** Fragment shader of M_ROAD. Defines: N_CARS (3 or 8), REFL_TAPS (0, 1 or 4). */
export const ROAD_FRAG = /* glsl */`
precision highp float;
precision highp int;
${COMMON_PARS}
uniform sampler2D uTrackTex;
uniform vec4 uTexInfo;     // width, rows per block, 1 / ds, N
uniform vec4 uDims;        // W, WR, lanes, L
uniform vec3 uRail[4];
uniform vec3 uRoadAlb;
uniform vec3 uRoadParams;  // roughness, env gain, rail gain
uniform vec3 uSlickAlb;
uniform vec3 uSlickParams; // roughness, iridescence, -
uniform vec3 uKerbA;
uniform vec3 uKerbB;
uniform vec3 uNeonL;
uniform vec3 uNeonR;
uniform samplerCube uEnv;
uniform sampler2D uRefl;
uniform vec4 uReflInfo;    // 1 / target width, 1 / target height, gain (0 = off), -
uniform vec4 uCarA[${ROAD_MAX_CARS}];   // s, d, phi (rad), active
uniform vec4 uCarB[${ROAD_MAX_CARS}];   // v / vTop, brakeLvl, boost 0..1, kind (0 car, 1 ghost)
uniform vec3 uCarCol[${ROAD_MAX_CARS}];
uniform vec4 uHalo;        // rho, stab, edge, over
uniform vec4 uHaloCar;     // s, d, halo on, index of the view's car
uniform vec4 uArm;         // target d, zone s0, zone s1 - 18, on (1 armed, 2 denied)
uniform vec3 uViewCol;     // rail-glow colour of the view's car
uniform vec4 uBrakeMark;   // s, lane d, on, -
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vT;
varying vec2 vWall;
varying float vDepth;
${FOG_FN}
${POOLS_FN}
${LIGHT_FN}
${HASH_FN}
${BAND_FN}

const float PI = 3.14159265;
const vec3 C_ARC = vec3(0.027, 0.761, 1.0);
const vec3 C_AMBER = vec3(1.0, 0.402, 0.014);
const vec3 C_VOLT = vec3(0.694, 1.0, 0.042);
const vec3 C_RED = vec3(1.0, 0.054, 0.098);
const vec3 C_CHARGE = vec3(0.72, 1.0, 0.10);

vec4 cellRow(int i, int row) {
  int w = int(uTexInfo.x);
  int blk = i / w;
  return texelFetch(uTrackTex, ivec2(i - blk * w, blk * int(uTexInfo.y) + row), 0);
}
// Anti-aliased square wave: 1 on the first half of each period. fw = pixel footprint in the units of x.
float vlSquare(float x, float period, float fw) {
  float dEdge = (0.25 - abs(fract(x / period + 0.25) - 0.5)) * period;
  return clamp(dEdge / max(fw, 1e-5) + 0.5, 0.0, 1.0);
}
float vlEll(float x, float y) {
  return smoothstep(1.25, 0.55, length(vec2(x, y)));
}
float wrapS(float x, float L) {
  return mod(x + 0.5 * L, L) - 0.5 * L;
}

void main() {
  float d = vUv.x;
  float s = vUv.y;
  float W = uDims.x;
  float WR = uDims.y;
  float nl = uDims.z;
  float L = uDims.w;
  float fwd = fwidth(d);
  float fws = fwidth(s);
  float fwm = max(fwd, fws);
  float ad = abs(d);

  float fi = s * uTexInfo.z;
  int N = int(uTexInfo.w);
  int ci = int(clamp(floor(fi), 0.0, uTexInfo.w - 1.0));
  int cj = ci + 1 >= N ? 0 : ci + 1;
  float lf = clamp(floor((nl - 1.0) * 0.5 - d / 3.0 + 0.5), 0.0, nl - 1.0);
  int lane = int(lf);
  float dc = ((nl - 1.0) * 0.5 - lf) * 3.0;
  float dl = d - dc;
  float adl = abs(dl);
  int rowZ = int(nl);
  vec4 feat = cellRow(ci, lane);
  vec4 zone = cellRow(ci, rowZ);
  vec4 edge = cellRow(ci, rowZ + 1);
  float shade = mix(edge.a, cellRow(cj, rowZ + 1).a, fract(fi));

  vec3 n = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  float nv = max(dot(n, V), 0.0);

  // 1. Base: dark glossy surface with a faint grain and a rubbered band along each lane.
  float grainFade = clamp(1.0 - fwm * 2.5, 0.0, 1.0);
  float g1 = vnoise(vec2(d * 3.0, s * 0.7));
  float g2 = vnoise(vec2(d * 9.0, s * 9.0));
  vec3 alb = uRoadAlb * (1.0 + 0.16 * (g1 - 0.5) * grainFade);
  alb *= 1.0 - 0.25 * smoothstep(0.75, 0.25, adl);
  float rough = uRoadParams.x + 0.10 * (g2 - 0.5) * grainFade;
  vec3 em = vec3(0.0);
  float refl = 1.0;

  // 2. Lane dividers and edge lines; dashed and lit inside a lane-change zone.
  bool hasDiv = dl > 0.0 ? lf > 0.5 : lf < nl - 1.5;
  float divMask = hasDiv ? vlBand(1.5 - adl, 0.04, fwd) : 0.0;
  float edgeMask = vlBand(ad - (W - 0.6), 0.04, fwd);
  bool inZone = zone.r > 0.5 && s >= zone.g && s <= zone.b;
  if (inZone) {
    float last = step(zone.b - 18.0, s);
    float period = mix(4.0, 2.0, last);
    float onLen = mix(2.0, 0.6, last);
    float ph = mod(s - zone.g, period);
    float dash = clamp((0.5 * onLen - abs(ph - 0.5 * onLen)) / max(fws, 1e-5) + 0.5, 0.0, 1.0);
    dash = mix(dash, onLen / period, smoothstep(0.4 * period, period, fws));
    vec3 zc = mix(vec3(0.75, 0.95, 1.0), vec3(1.0, 0.67, 0.12), last) * 0.9;
    em += zc * divMask * dash;
    // Zone entry: a row of double chevrons centred on each divider.
    float u = (s - zone.g) / 3.0;
    if (hasDiv && u < 1.0) {
      float x = 1.5 - adl;
      float xc = 0.85 - 0.5 * abs(2.0 * u - 1.0);
      em += zc * 1.4 * vlBand(x - xc, 0.07, fwd + 0.3 * fws) * step(0.0, u);
    }
  } else {
    alb += 0.20 * divMask;
    em += vec3(0.020, 0.024, 0.030) * divMask;
  }
  alb += 0.20 * edgeMask;
  em += vec3(0.020, 0.024, 0.030) * edgeMask;

  // 3. Kerbs.
  float kerbSide = d > 0.0 ? edge.r : edge.g;
  if (kerbSide > 0.5) {
    float kb = vlStep(W - 0.1, ad, fwd) * (1.0 - vlStep(WR - 0.05, ad, fwd));
    float sq = vlSquare(s, 4.0, fws);
    alb = mix(alb, mix(uKerbB, uKerbA, sq), kb);
    em += uKerbA * 0.35 * sq * kb;
    rough = mix(rough, 0.6, kb);
  }

  // 4. Start line: chequer of 0.5 m squares.
  float lineMask = ((1.0 - vlStep(3.0, s, fws)) + vlStep(L - 0.2, s, fws)) * (1.0 - vlStep(W - 0.6, ad, fwd));
  if (lineMask > 0.001) {
    float qa = vlSquare(d, 1.0, fwd);
    float qb = vlSquare(s, 1.0, fws);
    float chq = qa * (1.0 - qb) + (1.0 - qa) * qb;
    alb = mix(alb, vec3(mix(0.02, 0.9, chq)), lineMask);
    em += vec3(0.05) * chq * lineMask;
    rough = mix(rough, 0.5, lineMask);
  }

  // 5-7. Lane features: grid box, charge strip, slick patch.
  float chargeMask = 0.0;
  float slickMask = 0.0;
  if (feat.r > 0.5 && s >= feat.g && s <= feat.b) {
    if (feat.r > 2.5) {
      float a = s - (feat.g + 2.3);
      float box = vlBand(a - 2.25, 0.05, fws) * (1.0 - vlStep(1.1, adl, fwd));
      box += vlBand(adl - 1.05, 0.05, fwd) * vlStep(0.4, a, fws) * (1.0 - vlStep(2.3, a, fws));
      float k = feat.a;
      float px = dl / 0.34 + 0.5 * k;
      float m = clamp(floor(px + 0.5), 0.0, k);
      box += (1.0 - vlStep(0.09, abs(px - m) * 0.34, fwd)) * vlBand(a + 1.9, 0.09, fws) * step(0.5, adl / 0.05);
      box = min(box, 1.0);
      alb += 0.6 * box;
      em += vec3(0.05) * box;
    } else if (feat.r < 1.5) {
      // Charge strip: scrolling chevrons between two thin edge lines, secondary to the rails (gain 0.6, was 1.25,
      // over 1.8 m of the lane, was 2.4 m) but still easy to spot: it carries gameplay.
      float edgeFade = smoothstep(0.0, 1.5, min(s - feat.g, feat.b - s));
      float band = 1.0 - vlStep(0.9, adl, fwd);
      float c = fract((s - 12.0 * uTime) / 3.0 + adl / 2.4);
      float chev = smoothstep(0.0, 0.04, c) * smoothstep(0.20, 0.15, c);
      chev = mix(chev, 0.17, smoothstep(0.6, 2.2, fws));
      em += C_CHARGE * (0.6 * chev * edgeFade + 0.05) * band * step(0.2, adl);
      em += C_CHARGE * 1.8 * vlBand(adl - 0.9, 0.03, fwd) * edgeFade;
      chargeMask = band;
    } else {
      float nA = vnoise(vec2(d * 1.3 + feat.a * 40.0, s * 0.8));
      float nB = vnoise(vec2(d * 2.1 - feat.a * 17.0, s * 0.37 + 5.0));
      float inner = min(1.25 - adl - 0.18 * nA, min(s - feat.g, feat.b - s) - 0.5 * nB);
      float inside = vlStep(0.0, inner, fwm);
      alb = mix(alb, uSlickAlb, inside);
      rough = mix(rough, uSlickParams.x, inside);
      // Thin film in narrow swirls (contours of the noise) and along the rim, over a dark mirror. Visual director
      // (2026-12-19): the film's hue followed the noise over the whole patch, so an oil slick read as red / green /
      // blue camouflage blotches, a rendering glitch rather than oil.
      vec3 film = 0.5 + 0.5 * cos(6.2832 * (vec3(0.0, 0.33, 0.67) + 1.5 * (1.0 - nv) + 0.8 * nA));
      float swirl = smoothstep(0.30, 0.0, abs(fract(nA * 3.0 + 0.4 * nB) - 0.5) * 2.0);
      float filmK = max(0.75 * swirl, smoothstep(0.30, 0.0, inner)) * inside;
      alb += uSlickParams.y * film * 0.25 * filmK;
      em += film * uSlickParams.y * (0.25 + 0.35 * nB) * filmK;
      slickMask = inside;
      float dashS = vlSquare(s + 0.6 * d, 0.5, fwm);
      em += C_AMBER * 1.2 * vlBand(inner - 0.03, 0.03, fwm) * mix(dashS, 0.5, smoothstep(0.2, 0.5, fwm));
    }
  }

  // 8. Rails: two glowing braids either side of the slot, with a hot core at the inner edge.
  float braid = vlBand(adl - 0.115, 0.065, fwd);
  float core = vlBand(adl - 0.062, 0.016, fwd);
  float slot = 1.0 - vlStep(0.05, adl, fwd);
  vec3 railCol = uRail[lane];
  float railGain = uRoadParams.z;
  vec3 railEm = railCol * (1.0 * braid + 2.2 * core) * railGain;
  alb = mix(alb, vec3(0.01), slot);
  refl *= 1.0 - slot;
  // A soft spill of rail light onto the road beside it (the glow you would get from a real light strip).
  em += railCol * 0.035 * railGain * exp(-adl * adl / 0.10) * (1.0 - slot);
  // Visual director (2026-12-19): and a broad, faint wash over the whole lane, so the deck between the rails reads as
  // a glossy surface lit by its light strips instead of a flat black void (the bottom third of every chase frame).
  em += railCol * 0.014 * railGain * exp(-adl * adl / 1.1) * (1.0 - slot);

  // 9. Per-car terms: contact shadow, underglow, lit rail, headlight pool, brake pool.
  float viewIdx = uHaloCar.w;
  for (int i = 0; i < N_CARS; i++) {
    vec4 A = uCarA[i];
    if (A.w < 0.5) continue;
    float cs = wrapS(s - A.x, L);
    if (abs(cs) > 22.0) continue;
    vec4 B = uCarB[i];
    vec3 col = uCarCol[i];
    float cp = cos(A.z);
    float sp = sin(A.z);
    vec2 q = vec2(cs - 1.4, d - A.y);
    float a = cp * q.x + sp * q.y + 1.4;
    float b = -sp * q.x + cp * q.y;
    float ghost = B.w;
    float e1 = vlEll(a / 2.3, b / 1.15);
    alb *= 1.0 - 0.65 * e1 * (1.0 - ghost);
    refl *= 1.0 - 0.8 * e1 * (1.0 - ghost);
    // Underglow: a rim of the car's colour just outside its body (30 % tighter than at first: 2-2.5 car widths of
    // glow trailed every chase shot as a smear).
    em += col * 0.45 * (1.0 + 1.6 * B.z) * vlEll(a / 2.05, b / 1.05) * (1.0 - vlEll(a / 1.6, b / 0.7)) * mix(1.0, 0.3, ghost);
    if (abs(A.y - dc) < 1.5) {
      float g = clamp(min((cs + 7.0) / 4.0, (14.0 - cs) / 8.0), 0.0, 1.0);
      railEm += col * 1.5 * g * braid * mix(1.0, 0.3, ghost);
    }
    if (ghost < 0.5) {
      float mine = abs(float(i) - viewIdx) < 0.5 ? 1.0 : 0.6;
      float hx = (a - 2.2) / 10.8;
      if (hx > 0.0 && hx < 1.0) {
        // Two beams that merge with distance; the light shows the road's grain rather than a flat haze.
        float hw = 0.34 + 0.085 * a;
        float lobe = max(smoothstep(hw, hw * 0.3, abs(b - 0.5)), smoothstep(hw, hw * 0.3, abs(b + 0.5)));
        em += vec3(1.0, 0.95, 0.84) * 0.21 * mine * (1.0 - hx) * (1.0 - hx) * lobe * smoothstep(0.0, 0.06, hx)
          * (0.9 + 0.35 * (g1 - 0.5) * grainFade);
      }
      if (a < -2.0 && a > -4.2) {
        // Brake light on the road: a small pool (half the gain and size it had) and two tight tail-light streaks,
        // so braking reads without a red smear over the lane behind the car.
        float tail = smoothstep(-4.1, -2.3, a) * smoothstep(-2.0, -2.25, a);
        em += vec3(1.0, 0.08, 0.05) * B.y * tail * (0.28 * smoothstep(0.75, 0.25, abs(b))
          + 0.3 * smoothstep(0.13, 0.03, abs(abs(b) - 0.6)) * smoothstep(-3.3, -2.4, a));
      }
    }
  }
  // Rails stay on top of the charge strip; under a strip they take its colour so the lane still reads.
  em += railEm;

  // 10. Halo: the edge / stability gauge on the road around the view's car.
  float hs = wrapS(s - uHaloCar.x, L);
  float hd = d - uHaloCar.y;
  if (uHaloCar.z > 0.5 && abs(hs) < 3.2 && abs(hd) < 3.2) {
    float rr = length(vec2(hs, hd));
    float fr = max(fwm, 1e-4);
    float psi = atan(hd, -hs);
    float ring = vlBand(rr - 2.35, 0.10, fr);
    float lit = step(abs(psi), PI * clamp((uHalo.x - 0.5) / 0.6, 0.08, 1.0)) * step(abs(psi), PI * uHalo.y);
    vec3 hc = C_ARC * 0.7;
    if (uHalo.w > 0.0) {
      hc = C_RED * 3.0 * step(fract(psi * 8.0 / PI), 0.6) * step(0.5, fract(uTime * 10.0));
    } else if (uHalo.z > 0.0) {
      hc = mix(C_AMBER, C_VOLT, uHalo.z) * (1.6 + 0.6 * sin(38.0 * uTime)) * step(0.12, fract(psi * 9.0 / PI));
    }
    if (uHalo.y < 0.999 && uHalo.w <= 0.0) hc = C_RED * 2.0;
    em += hc * ring * lit;
    em += vec3(0.55) * vlBand(rr - 2.35, 0.025, fr) * step(uHalo.y, 0.999) * (1.0 - lit);
  }

  // 11. Armed lane change: chevrons toward the target lane and a pulse on its rail.
  if (uArm.w > 0.5) {
    float dir = sign(uArm.x - uHaloCar.y);
    float t = (d - uHaloCar.y) * dir;
    vec3 ac = uArm.w > 1.5 ? C_RED * 2.5 * step(0.5, fract(uTime * 14.0)) : uViewCol * 2.5 * (0.6 + 0.4 * sin(12.0 * uTime));
    if (hs > -1.0 && hs < 4.0 && t > 0.45 && t < 2.55) {
      float c = fract((t - 0.45) / 0.7 + abs(hs - 1.5) * 0.22 - uTime * 1.5);
      float tip = smoothstep(0.0, 0.1, c) * smoothstep(0.5, 0.36, c);
      em += ac * tip * smoothstep(-1.0, -0.4, hs) * smoothstep(4.0, 3.2, hs);
    }
    if (abs(d - uArm.x) < 0.3 && s >= uArm.y && s <= uArm.z && uArm.w < 1.5) {
      em += uViewCol * 2.0 * (0.5 + 0.5 * sin(9.0 * uTime - 0.6 * s)) * braid;
    }
  }

  // 12. Brake marker (optional assist).
  if (uBrakeMark.z > 0.5) {
    float bs = wrapS(s - uBrakeMark.x, L);
    float bd = abs(d - uBrakeMark.y);
    if (bs > -31.0 && bs < 0.5) {
      float bar = vlBand(bs, 0.125, fws) * (1.0 - vlStep(1.3, bd, fwd));
      bar += 0.4 * vlBand(bs + 10.0, 0.5, fws) * (1.0 - vlStep(1.0, bd, fwd));
      bar += 0.4 * vlBand(bs + 20.0, 0.5, fws) * (1.0 - vlStep(0.7, bd, fwd));
      bar += 0.4 * vlBand(bs + 30.0, 0.5, fws) * (1.0 - vlStep(0.4, bd, fwd));
      em += C_VOLT * 2.0 * bar * step(0.2, bd);
    }
  }

  // 13. Lighting.
  rough = clamp(rough, 0.02, 1.0);
  vec3 diffuse = alb * (vlHemi(n) + vlKey(n) + vlPools(vWorld)) * shade;

  // 14. Reflections: environment cube, analytic barrier neon, mirrored-proxy buffer.
  float fres = 0.05 + 0.95 * pow(1.0 - nv, 5.0);
  vec2 wob = vec2(vnoise(vec2(d * 1.7, s * 0.9)), vnoise(vec2(d * 1.7 + 31.0, s * 0.9 + 7.0))) - 0.5;
  vec3 T = normalize(vT);
  vec3 Bl = cross(n, T);
  vec3 n2 = normalize(n + 0.03 * grainFade * (1.0 - slickMask) * (T * wob.x + Bl * wob.y));
  vec3 R = reflect(-V, n2);
  // A slick is a flat mirror, but the cube is captured from the track centre: sharp, it showed unrelated scenery as
  // coloured noise. Blurred, it reads as a glossy dark pool.
  vec3 env = textureLod(uEnv, R, max(rough * 5.0, 2.5 * slickMask)).rgb;
  float Rn = max(dot(R, n), 1e-3);
  float Rb = dot(R, Bl);
  vec3 neon = vec3(0.0);
  if (abs(Rb) > 1e-3) {
    float sgn = Rb > 0.0 ? 1.0 : -1.0;
    float tt = (sgn * (WR + 0.05) - d) / Rb;
    float hb = sgn > 0.0 ? vWall.x : vWall.y;
    // The lobe is stretched along the plane of incidence (the long streaks of a wet road), so the height
    // uncertainty at the wall grows quickly with distance; the peak falls as the lobe widens.
    float w = 0.10 + (0.15 + 0.35 * rough) * tt;
    float x = (tt * Rn - hb) / w;
    neon = (sgn > 0.0 ? uNeonL : uNeonR) * 2.6 * exp(-x * x) * min(1.0, 0.5 / w);
  }
  vec3 prox = vec3(0.0);
#if REFL_TAPS > 0
  if (uReflInfo.z > 0.0) {
    vec2 ruv = gl_FragCoord.xy * uReflInfo.xy + n2.xz * 0.004;
  #if REFL_TAPS > 1
    vec2 o = uReflInfo.xy * 6.0;
    prox = 0.25 * (texture2D(uRefl, ruv + vec2(o.x, 0.0)).rgb + texture2D(uRefl, ruv - vec2(o.x, 0.0)).rgb
      + texture2D(uRefl, ruv + vec2(0.0, o.y)).rgb + texture2D(uRefl, ruv - vec2(0.0, o.y)).rgb);
  #else
    prox = texture2D(uRefl, ruv).rgb;
  #endif
    prox *= 2.0 * uReflInfo.z;
  }
#endif
  vec3 reflections = env * uRoadParams.y * fres * (1.0 - rough) + neon * (0.3 + 0.7 * fres) * (1.0 - rough)
    + prox * (0.14 + 0.86 * fres);
  reflections *= shade * refl;

  // 15. Output, fog.
  vec3 col = min(diffuse + em + reflections, vec3(uOutMax));
  col = mix(col, uFogColor, vlFog(vDepth));
  gl_FragColor = vec4(col, 1.0);
}
`;
