// Visual director pass (2026-12-19): grade curve, car studio reflection, road / slick shading, tunnel ribs, stand rows.
// Nothing is rendered: the GLSL is checked as text and its maths re-implemented in JS where a number matters.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../lib/three.module.js';
import { getTrack, resolveSlot } from '../../src/core/track/index.js';
import { trackDims } from '../../src/render/geom/trackGeom.js';
import { FINAL_FRAG } from '../../src/render/shaders/post.js';
import { ROAD_FRAG } from '../../src/render/shaders/road.js';
import { CAR_STUDIO, setLum, injectCarStudio } from '../../src/render/carStudio.js';
import { createTrackExtras } from '../../src/render/fx/extras.js';
import { resolveStyle } from '../../src/render/sky.js';
import { style as iceStyle } from '../../src/render/venues/icecave.js';
import { style as arcadeStyle } from '../../src/render/venues/arcade.js';

// JS twin of step 8 of FINAL_FRAG (saturation left out): display-space S-curve about 0.42.
const grade = (c, k) => {
  let g = Math.max(c, 0) ** (1 / 2.2);
  g = g < 0.42 ? 0.42 * (g / 0.42) ** k : 1 - 0.58 * (Math.max(1 - g, 0) / 0.58) ** k;
  return g ** 2.2;
};

test('grade: the contrast is a display-space S-curve, not the linear 0.5 pivot that clipped the darks', () => {
  assert.ok(!FINAL_FRAG.includes('(c - 0.5) * uGrade.z'), 'the old linear pivot is gone');
  assert.ok(FINAL_FRAG.includes('vec3 cLo = 0.42 * pow(min(c, 0.42) / 0.42, vec3(uGrade.z));'));
  assert.ok(FINAL_FRAG.includes('vec3 cHi = 1.0 - 0.58 * pow(max(1.0 - c, 0.0) / 0.58, vec3(uGrade.z));'));
  // The old curve at k = 1.06 sent every value under linear 0.03 to zero; the new one keeps them (and is monotonic,
  // continuous at the pivot, and maps white to white) for every contrast a venue times the base factor can reach.
  const old = (c, k) => Math.max((c - 0.5) * k + 0.5, 0);
  assert.equal(old(0.02, 1.06), 0);
  for (const k of [1.0, 1.06 * 1.14, 1.08 * 1.14, 1.4]) {
    let prev = -1;
    for (let i = 1; i <= 400; i++) {
      const c = (i / 400) ** 3;
      const y = grade(c, k);
      assert.ok(y > 0, `k ${k}: ${c} → ${y} must stay above black`);
      assert.ok(y >= prev - 1e-12, `k ${k}: monotonic at ${c}`);
      prev = y;
    }
    assert.ok(Math.abs(grade(1, k) - 1) < 1e-9, 'white stays white');
    const p = 0.42 ** 2.2;
    assert.ok(Math.abs(grade(p * 0.9999, k) - grade(p * 1.0001, k)) < 1e-3, 'continuous at the pivot');
    assert.ok(grade(0.02, k) > 0.004 * (k < 1.5 ? 1 : 0.5), `k ${k}: near-black detail survives (${grade(0.02, k)})`);
  }
});

test('car studio: colours are scaled to a fixed luminance and spliced into the image-based specular radiance', () => {
  const c = setLum(new THREE.Color('#FFD9A8'), 2);
  assert.ok(Math.abs(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b - 2) < 1e-9);
  const black = setLum(new THREE.Color(0, 0, 0), 2);
  assert.deepEqual([black.r, black.g, black.b], [0, 0, 0]);
  assert.ok(CAR_STUDIO.HORIZON > CAR_STUDIO.TOP && CAR_STUDIO.TOP > 0);
  const shared = { uCarStudioH: { value: new THREE.Color(1, 1, 1) }, uCarStudioT: { value: new THREE.Color(0.5, 0.5, 0.5) } };
  const shader = {
    uniforms: {},
    fragmentShader: 'uniform float x;\n//<vl_pars>\nvoid main() {\n#include <lights_fragment_maps>\n#include <lights_fragment_end>\n//<vl_output>\n}',
  };
  injectCarStudio(shader, shared);
  assert.equal(shader.uniforms.uCarStudioH, shared.uCarStudioH, 'shared uniform object, not a copy');
  assert.equal(shader.uniforms.uCarStudioT, shared.uCarStudioT);
  const f = shader.fragmentShader;
  assert.ok(f.includes('//<vl_pars>') && f.includes('//<vl_output>'), 'markers kept for later hooks');
  assert.ok(f.indexOf('vec3 vlStudio(') > f.indexOf('//<vl_pars>'));
  const add = f.indexOf('radiance += vlStudio( vlR, material.roughness );');
  assert.ok(add > f.indexOf('#include <lights_fragment_maps>') && add < f.indexOf('#include <lights_fragment_end>'),
    'added after the stock IBL and before RE_IndirectSpecular weights it');
  assert.ok(f.includes('#if defined( RE_IndirectSpecular )'));
});

test('road: slick film lives in thin swirls over a blurred mirror; lanes get a broad rail wash', () => {
  assert.ok(ROAD_FRAG.includes('float slickMask = 0.0;'));
  assert.ok(ROAD_FRAG.includes('textureLod(uEnv, R, max(rough * 5.0, 2.5 * slickMask))'), 'slick reflection blurred');
  assert.ok(ROAD_FRAG.includes('(1.0 - slickMask) * (T * wob.x + Bl * wob.y)'), 'no normal wobble on the pool');
  assert.ok(ROAD_FRAG.includes('em += film * uSlickParams.y * (0.25 + 0.35 * nB) * filmK;'));
  assert.ok(!ROAD_FRAG.includes('em += film * uSlickParams.y * (0.10 + 0.25 * nB) * inside;'), 'no full-patch hue blotches');
  assert.ok(ROAD_FRAG.includes('em += railCol * 0.014 * railGain * exp(-adl * adl / 1.1) * (1.0 - slot);'));
});

test('tunnel ribs (T9) take the venue support colour, capped, never the old near-black', () => {
  const shared = { uTime: { value: 0 }, uFogColor: { value: new THREE.Color() }, uFogDensity: { value: 0.003 }, uOutMax: { value: 1e4 } };
  const t9 = getTrack(resolveSlot('T9').trackId);
  const dims = trackDims(t9);
  const ribColour = (style) => {
    const e = createTrackExtras(THREE, shared, t9, dims, resolveStyle(style));
    const col = e.mesh.geometry.getAttribute('color').array;
    // The darkest vertex colour (rib side faces at gain 0.6), per channel.
    let lo = [Infinity, Infinity, Infinity];
    for (let i = 0; i < col.length; i += 3) if (col[i] + col[i + 1] + col[i + 2] < lo[0] + lo[1] + lo[2]) lo = [col[i], col[i + 1], col[i + 2]];
    e.dispose();
    return lo;
  };
  const ice = ribColour(iceStyle);
  const sup = new THREE.Color(iceStyle.support.color);
  assert.ok(Math.abs(ice[2] - 0.6 * 1.5 * sup.b) < 1e-4, `ice ribs follow #1C4456 (${ice})`);
  assert.ok(ice[2] > 0.03 * 2, 'brighter than the old [0.016, 0.02, 0.03]');
  const chrome = ribColour(arcadeStyle);
  assert.ok(Math.max(...chrome) <= 0.16 + 1e-6, `a pale support colour is capped (${chrome})`);
});
