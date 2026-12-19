// Voltline render — post-processing shaders (04 §7): bright prefilter, dual-filter down / up, final composite.
// GLSL strings only; post.js owns the targets and the pass order.

import { HASH_FN } from './common.js';

/** Full-screen triangle vertex shader (positions are already clip space). */
export const FS_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * Bright prefilter + downsample (04 §7.2). Four taps on the four source pixels under the destination pixel;
 * each tap is thresholded before averaging (one-pixel neon lines survive) and Karis-weighted (no fireflies).
 */
export const PREFILTER_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uTexel;      // 1 / source size
uniform vec2 uThresh;     // T, K
uniform float uSpread;    // tap offset in source texels (0.5 at half res, 1.0 straight to quarter res)
varying vec2 vUv;
vec4 tap(vec2 uv) {
  vec3 c = min(texture2D(uSrc, uv).rgb, vec3(16.0));
  float b = max(c.r, max(c.g, c.b));
  float soft = clamp(b - uThresh.x + uThresh.y, 0.0, 2.0 * uThresh.y);
  float w = max(soft * soft / (4.0 * uThresh.y), b - uThresh.x) / max(b, 1e-4);
  c *= w;
  float k = 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)));
  return vec4(c * k, k);
}
void main() {
  vec2 o = uTexel * uSpread;
  vec4 s = tap(vUv + vec2(-o.x, -o.y)) + tap(vUv + vec2(o.x, -o.y)) + tap(vUv + vec2(-o.x, o.y)) + tap(vUv + vec2(o.x, o.y));
  gl_FragColor = vec4(s.rgb / max(s.a, 1e-4), 1.0);
}
`;

/** Dual-filter downsample: (4·centre + 4 diagonal taps) / 8. */
export const DOWN_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uTexel;      // 1 / source size
varying vec2 vUv;
void main() {
  vec2 o = uTexel;
  vec3 c = texture2D(uSrc, vUv).rgb * 4.0;
  c += texture2D(uSrc, vUv + vec2(-o.x, -o.y)).rgb;
  c += texture2D(uSrc, vUv + vec2(o.x, -o.y)).rgb;
  c += texture2D(uSrc, vUv + vec2(-o.x, o.y)).rgb;
  c += texture2D(uSrc, vUv + vec2(o.x, o.y)).rgb;
  gl_FragColor = vec4(c * 0.125, 1.0);
}
`;

/** Dual-filter upsample (tent). Drawn with additive blending onto the next larger level. Define UP_TAPS 8 or 4. */
export const UP_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uTexel;      // 1 / source size
uniform float uGain;
varying vec2 vUv;
void main() {
  vec2 h = uTexel * 0.5;
  vec3 c;
#if UP_TAPS > 4
  c = texture2D(uSrc, vUv + vec2(-2.0 * h.x, 0.0)).rgb + texture2D(uSrc, vUv + vec2(2.0 * h.x, 0.0)).rgb
    + texture2D(uSrc, vUv + vec2(0.0, -2.0 * h.y)).rgb + texture2D(uSrc, vUv + vec2(0.0, 2.0 * h.y)).rgb;
  c += 2.0 * (texture2D(uSrc, vUv + vec2(-h.x, h.y)).rgb + texture2D(uSrc, vUv + vec2(h.x, h.y)).rgb
    + texture2D(uSrc, vUv + vec2(-h.x, -h.y)).rgb + texture2D(uSrc, vUv + vec2(h.x, -h.y)).rgb);
  c /= 12.0;
#else
  c = 0.25 * (texture2D(uSrc, vUv + vec2(-h.x, h.y)).rgb + texture2D(uSrc, vUv + vec2(h.x, h.y)).rgb
    + texture2D(uSrc, vUv + vec2(-h.x, -h.y)).rgb + texture2D(uSrc, vUv + vec2(h.x, -h.y)).rgb);
#endif
  gl_FragColor = vec4(c * uGain, 1.0);
}
`;

/**
 * Final composite (04 §7.3, §7.4): tilt-shift, boost treatment, bloom, speed lines, tint, flash, ACES, grade,
 * vignette, dim, sRGB encode, dither. Per-view values are chosen by the rectangle the pixel is in.
 * Defines: TILT_TAPS (0, 5, 8), RADIAL (0 / 1).
 */
export const FINAL_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec4 uOutSize;       // backbuffer w, h, 1 / w, 1 / h
uniform int uViews;
uniform vec4 uViewRect[2];   // x0, y0, w, h in uv (origin bottom-left)
uniform vec4 uViewFx[2];     // boostFx, speedFx, tintAmt, flashAmt
uniform vec4 uViewFocus[2];  // focus y (0 bottom … 1 top of the view), tilt gain, vanishing point x, y (view uv)
uniform vec4 uViewMisc[2];   // rotate180, dim, -, -
uniform vec3 uViewTint[2];
uniform vec3 uViewFlash[2];
uniform float uBloomGain;
uniform vec4 uGrade;         // exposure, saturation, contrast, vignette
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uSeed;
uniform float uTime;
uniform float uLdr;
varying vec2 vUv;
${HASH_FN}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
vec3 aces(vec3 c) {
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
}
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  int vi = 0;
  if (uViews > 1) {
    vec4 r1 = uViewRect[1];
    if (vUv.x >= r1.x && vUv.y >= r1.y && vUv.x < r1.x + r1.z && vUv.y < r1.y + r1.w) vi = 1;
  }
  vec4 rect = uViewRect[vi];
  vec4 fx = uViewFx[vi];
  vec4 focus = uViewFocus[vi];
  vec4 misc = uViewMisc[vi];
  vec2 vuv = (vUv - rect.xy) / rect.zw;
  if (misc.x > 0.5) vuv = 1.0 - vuv;
  vec2 lo = rect.xy + uOutSize.zw;
  vec2 hi = rect.xy + rect.zw - uOutSize.zw;
  float viewH = rect.w * uOutSize.y;
  float aspect = (rect.z * uOutSize.x) / max(viewH, 1.0);

  // 1. Tilt-shift: a sharp band around the car, blur growing above (far) and below (near).
  vec3 c;
#if TILT_TAPS > 0
  float yF = focus.x;
  float band = 0.20;
  float tUp = clamp((vuv.y - yF - band) / max(1.0 - yF - band, 1e-3), 0.0, 1.0);
  float tDown = clamp((yF - band - vuv.y) / max(yF - band, 1e-3), 0.0, 1.0);
  float t = max(0.60 * tUp * tUp, tDown * tDown) * focus.y;
  if (t > 0.02) {
    float radius = t * 0.0055 * viewH;
    float rot = ign(gl_FragCoord.xy) * 6.2831853;
    vec3 sum = vec3(0.0);
    for (int k = 0; k < TILT_TAPS; k++) {
      float a = float(k) * 2.3999632 + rot;
      float rr = sqrt((float(k) + 0.5) / float(TILT_TAPS)) * radius;
      sum += texture2D(uScene, clamp(vUv + vec2(cos(a), sin(a)) * rr * uOutSize.zw, lo, hi)).rgb;
    }
    c = sum / float(TILT_TAPS);
  } else {
    c = texture2D(uScene, vUv).rgb;
  }
#else
  c = texture2D(uScene, vUv).rgb;
#endif

  // 2. Boost treatment around the vanishing point: radial blur and a chromatic fringe. The point is kept inside
  // the view and the blur vector capped: from an off-screen point the four taps were 12+ px apart (stepped copies).
  vec2 vp = clamp(focus.zw, vec2(0.0), vec2(1.0));
  vec2 toVp = vp - vuv;
  if (misc.x > 0.5) toVp = -toVp;
  toVp *= rect.zw;                       // back to screen uv units
  float lv = length(toVp);
  if (lv > 0.8) toVp *= 0.8 / lv;
  float rr = length((vuv - vp) * vec2(aspect, 1.0)) / max(0.5 * sqrt(1.0 + aspect * aspect), 1e-3);
#if RADIAL > 0
  if (fx.x > 0.003) {
    // Eight taps along the ray, 0.0036 · |vp − uv| apart (at most 2.4 px on a phone: bilinear filtering joins them
    // into one smooth streak) and NOT jittered per pixel. Final round (R2-RENDER-06): four, then six taps a whole /
    // half spacing apart and jittered by interleaved-gradient noise turned a chequered line into a screen-door
    // stipple of offset copies; the streak is 0.7 × 04's length so that eight taps cover it without gaps.
    vec3 acc = vec3(0.0);
    vec3 accOut = vec3(0.0); // taps 0-5: the streak shifted one tap away from the vanishing point
    vec3 accIn = vec3(0.0);  // taps 2-7: one tap toward it
    for (int i = 0; i < 8; i++) {
      vec3 sm = texture2D(uScene, clamp(vUv + toVp * (0.004 + 0.0036 * float(i)) * fx.x, lo, hi)).rgb;
      acc += sm;
      if (i < 6) accOut += sm;
      if (i > 1) accIn += sm;
    }
    // Fade the blur and the fringe out over the bottom 30 % of the view: the near road (a chequered line right under
    // the camera) is where the rays are longest and the contrast highest.
    float nearK = smoothstep(0.0, 0.3, vuv.y);
    float k = smoothstep(0.25, 0.75, rr) * 0.7 * fx.x * nearK;
    c = mix(c, acc / 8.0, k);
    // Chromatic fringe: red from the streak shifted out, blue from the streak shifted in, about ±0.0036 · (uv − vp)
    // · boostFx — 04's ±0.004 — and as smooth as the streak. (It mixed single unblurred taps 0.012 out into the
    // blurred colour: a hard red line under every row of a chequered line, purple along its lower edge.)
    float fk = 0.6 * fx.x * smoothstep(0.2, 0.9, rr) * nearK;
    c.r = mix(c.r, accOut.r / 6.0, fk);
    c.b = mix(c.b, accIn.b / 6.0, fk);
  }
#endif

  // 3. Bloom.
  c += texture2D(uBloom, vUv).rgb * uBloomGain * (1.0 + 0.25 * fx.x);

  // 4. Speed lines in polar coordinates about the vanishing point (2° cells). Their width is capped in pixels, so a
  // line far from the point stays a thin streak instead of a wedge tens of pixels wide.
  if (fx.y > 0.003) {
    vec2 pv = (vuv - vp) * vec2(aspect, 1.0);
    float ang = atan(pv.y, pv.x) * 90.0 / 3.14159265;
    float cell = floor(ang);
    float cellPx = length(pv) * viewH * 0.0349066;
    float halfW = min(0.5 * cellPx, max(1.5, 0.006 * viewH));
    float line = step(0.86, hash12(vec2(cell, floor(uTime * 14.0)))) * smoothstep(0.45, 0.95, rr)
      * smoothstep(halfW, 0.0, abs(fract(ang) - 0.5) * cellPx);
    c += vec3(0.75, 0.9, 1.0) * 0.35 * line * fx.y;
  }

  // 5-6. Screen tint toward the edges, flash.
  c = mix(c, c * uViewTint[vi] * 1.6, fx.z * smoothstep(0.3, 1.0, rr));
  c += uViewFlash[vi] * fx.w;

  // 7. Tone map (the LDR fallback renders display-referred and skips it).
  if (uLdr < 0.5) c = aces(c * uGrade.x);
  else c = clamp(c, 0.0, 1.0);

  // 8. Grade.
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uGrade.y);
  // Contrast as a power curve about a display-space mid grey (visual director, 2026-12-19). The old linear
  // (c − 0.5)·k + 0.5 pivoted at 0.5 in LINEAR light, which is sRGB 0.735: with k = 1.06 every value under linear
  // 0.03 (sRGB ≈ 48 / 255) clipped to pure black, so road, barriers, plinths and dark paint were flat (0, 0, 0) voids
  // (20-40 % of every race frame). The power curve darkens the low end smoothly and never clips.
  c = max(c, 0.0);
  c = pow(c, vec3(1.0 / 2.2));
  // S-curve: a power below the pivot, its mirror image above it (white stays white: highlights do not clip earlier).
  vec3 cLo = 0.42 * pow(min(c, 0.42) / 0.42, vec3(uGrade.z));
  vec3 cHi = 1.0 - 0.58 * pow(max(1.0 - c, 0.0) / 0.58, vec3(uGrade.z));
  c = mix(cLo, cHi, step(0.42, c));
  c = pow(c, vec3(2.2));
  c = c * uGain + uLift * 0.06 * (1.0 - c);

  // 9-10. Vignette per view, countdown / pause dim.
  vec2 vv = (vuv - 0.5) * 2.0 * (aspect < 1.0 ? vec2(1.0, 0.84) : vec2(0.9, 1.0));
  c *= 1.0 - uGrade.w * smoothstep(0.45, 1.05, length(vv));
  c *= 1.0 - misc.y;

  // 11-12. Encode, then dither in display space (a fixed pattern per render time: reproducible).
  c = toSrgb(clamp(c, 0.0, 1.0));
  float n1 = hash12(gl_FragCoord.xy + uSeed);
  float n2 = hash12(gl_FragCoord.xy + uSeed + 61.7);
  c += (n1 + n2 - 1.0) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;
