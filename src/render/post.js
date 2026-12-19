// Voltline render — render targets and the custom post chain (04 §7). No EffectComposer.
//
//   rtScene (HDR, MSAA per tier)  →  prefilter → B0 → B1 … (dual-filter down)  →  additive tent upsample back to B0
//   →  final composite (tilt-shift, boost treatment, bloom add, ACES, grade, vignette, dither) on the canvas.
//
// Three.js is injected so this module has no import of its own from 'three'.

import { FS_VERT, PREFILTER_FRAG, DOWN_FRAG, UP_FRAG, FINAL_FRAG } from './shaders/post.js';

const MAX_VIEWS = 2;

// Visual director (2026-12-19): contrast is a power curve about display mid grey now (shaders/post.js step 8); it
// no longer clips, so a base factor restores the night punch the clipping used to give. Venue styles keep their numbers.
const CONTRAST_BASE = 1.14;

/**
 * Create the post chain.
 * @param {object} THREE the Three.js module
 * @param {object} renderer THREE.WebGLRenderer
 * @param {{hdr: boolean}} caps `hdr` false selects the LDR fallback (RGBA8 targets, no ACES, lower bloom threshold)
 * @returns {object} `{ setSize, configure, beginScene, setView, reflTarget, sceneTarget, finish, dispose, stats }`
 */
export function createPost(THREE, renderer, caps) {
  const hdr = !!caps.hdr;
  const texType = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const cfg = { bloomLevels: 5, upTaps: 8, tiltTaps: 8, radial: true, quarter: false, msaa: 4, reflections: true };
  const size = { bw: 0, bh: 0, w: 0, h: 0, scale: 1 };

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geo, null);
  mesh.frustumCulled = false;
  const fsScene = new THREE.Scene();
  fsScene.add(mesh);
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const mat = (fragmentShader, uniforms, extra = {}) => new THREE.ShaderMaterial({
    vertexShader: FS_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
    blending: THREE.NoBlending, ...extra,
  });
  const prefilter = mat(PREFILTER_FRAG, {
    uSrc: { value: null }, uTexel: { value: new THREE.Vector2() },
    uThresh: { value: new THREE.Vector2(hdr ? 1.0 : 0.72, hdr ? 0.5 : 0.20) }, uSpread: { value: 0.5 },
  });
  const down = mat(DOWN_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const up = mat(UP_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 0.85 } }, {
    defines: { UP_TAPS: 8 }, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true,
  });
  const vec4s = () => Array.from({ length: MAX_VIEWS }, () => new THREE.Vector4());
  const vec3s = () => Array.from({ length: MAX_VIEWS }, () => new THREE.Vector3());
  const final = mat(FINAL_FRAG, {
    uScene: { value: null }, uBloom: { value: null }, uOutSize: { value: new THREE.Vector4() },
    uViews: { value: 1 }, uViewRect: { value: vec4s() }, uViewFx: { value: vec4s() }, uViewFocus: { value: vec4s() },
    uViewMisc: { value: vec4s() }, uViewTint: { value: vec3s() }, uViewFlash: { value: vec3s() },
    uBloomGain: { value: 0.25 }, uGrade: { value: new THREE.Vector4(1, 1, 1, 0.4) },
    uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) },
    uSeed: { value: 0 }, uTime: { value: 0 }, uLdr: { value: hdr ? 0 : 1 },
  }, { defines: { TILT_TAPS: 8, RADIAL: 1 } });

  let rtScene = null;
  let rtRefl = null;
  const bloom = [];
  const black = new THREE.Color(0, 0, 0);
  const stats = { passes: 0, sceneW: 0, sceneH: 0, bloomLevels: 0, msaa: 0 };

  const makeTarget = (w, h, o = {}) => {
    const t = new THREE.WebGLRenderTarget(w, h, {
      type: o.type || texType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping, depthBuffer: !!o.depth, stencilBuffer: false, samples: o.samples || 0,
      generateMipmaps: false,
    });
    t.texture.name = o.name || 'vl-rt';
    return t;
  };

  const rebuild = () => {
    const w = Math.max(8, Math.round(size.bw * size.scale));
    const h = Math.max(8, Math.round(size.bh * size.scale));
    size.w = w;
    size.h = h;
    const samples = cfg.msaa;
    if (!rtScene || rtScene.samples !== samples) {
      if (rtScene) rtScene.dispose();
      rtScene = makeTarget(w, h, { depth: true, samples, name: 'vl-scene' });
    } else if (rtScene.width !== w || rtScene.height !== h) {
      rtScene.setSize(w, h);
    }
    const rw = Math.max(4, w >> 2);
    const rh = Math.max(4, h >> 2);
    if (cfg.reflections) {
      if (!rtRefl) rtRefl = makeTarget(rw, rh, { depth: true, type: THREE.UnsignedByteType, name: 'vl-refl' });
      else if (rtRefl.width !== rw || rtRefl.height !== rh) rtRefl.setSize(rw, rh);
    } else if (rtRefl) {
      rtRefl.dispose();
      rtRefl = null;
    }
    const first = cfg.quarter ? 2 : 1;
    for (let i = 0; i < cfg.bloomLevels; i++) {
      const bw = Math.max(2, w >> (first + i));
      const bh = Math.max(2, h >> (first + i));
      if (!bloom[i]) bloom[i] = makeTarget(bw, bh, { name: `vl-bloom${i}` });
      else if (bloom[i].width !== bw || bloom[i].height !== bh) bloom[i].setSize(bw, bh);
    }
    while (bloom.length > cfg.bloomLevels) bloom.pop().dispose();
    stats.sceneW = w;
    stats.sceneH = h;
    stats.bloomLevels = cfg.bloomLevels;
    stats.msaa = samples;
  };

  const pass = (material, target) => {
    mesh.material = material;
    renderer.setRenderTarget(target);
    renderer.render(fsScene, fsCam);
    stats.passes++;
  };

  const api = {
    /** True when the chain runs on half-float targets. */
    hdr,
    stats,

    /** The HDR scene target (valid after the first `setSize`). */
    get sceneTarget() { return rtScene; },

    /** The quarter-resolution mirrored-proxy target, or null when reflections are off. */
    get reflTarget() { return rtRefl; },

    /** Scene target size in pixels. */
    get sceneWidth() { return size.w; },
    get sceneHeight() { return size.h; },

    /**
     * Set the canvas backbuffer size and the render scale; (re)allocates targets as needed.
     * @param {number} bw backbuffer width, px
     * @param {number} bh backbuffer height, px
     * @param {number} scale render scale (1 = backbuffer resolution)
     */
    setSize(bw, bh, scale) {
      size.bw = bw;
      size.bh = bh;
      size.scale = scale;
      rebuild();
    },

    /**
     * Apply a quality tier's post features (04 §7.5).
     * @param {{bloomLevels:number, upTaps:number, tiltTaps:number, radial:boolean, bloomQuarter:boolean, msaa:number,
     *   reflections:boolean}} tier
     */
    configure(tier) {
      cfg.bloomLevels = tier.bloomLevels;
      cfg.upTaps = tier.upTaps;
      cfg.tiltTaps = tier.tiltTaps;
      cfg.radial = !!tier.radial;
      cfg.quarter = !!tier.bloomQuarter;
      cfg.msaa = tier.msaa;
      cfg.reflections = !!tier.reflections;
      if (up.defines.UP_TAPS !== cfg.upTaps) { up.defines.UP_TAPS = cfg.upTaps; up.needsUpdate = true; }
      if (final.defines.TILT_TAPS !== cfg.tiltTaps || final.defines.RADIAL !== (cfg.radial ? 1 : 0)) {
        final.defines.TILT_TAPS = cfg.tiltTaps;
        final.defines.RADIAL = cfg.radial ? 1 : 0;
        final.needsUpdate = true;
      }
      if (size.bw) rebuild();
    },

    /**
     * Bind the scene target and clear all of it.
     * @param {object} clearColor THREE.Color (linear) — normally the fog colour
     */
    beginScene(clearColor) {
      rtScene.scissorTest = false;
      rtScene.viewport.set(0, 0, size.w, size.h);
      renderer.setRenderTarget(rtScene);
      renderer.setClearColor(clearColor, 1);
      renderer.clear(true, true, false);
    },

    /**
     * Restrict the bound target to one view. `rect` is in uv (0–1, origin bottom-left).
     * @param {object} target rtScene or rtRefl
     * @param {{x:number, y:number, w:number, h:number}} rect
     */
    setView(target, rect) {
      const x = Math.round(rect.x * target.width);
      const y = Math.round(rect.y * target.height);
      const w = Math.round(rect.w * target.width);
      const h = Math.round(rect.h * target.height);
      target.viewport.set(x, y, w, h);
      target.scissor.set(x, y, w, h);
      target.scissorTest = true;
      renderer.setRenderTarget(target);
    },

    /**
     * Bind the reflection target and clear it to black.
     */
    beginReflection() {
      rtRefl.scissorTest = false;
      rtRefl.viewport.set(0, 0, rtRefl.width, rtRefl.height);
      renderer.setRenderTarget(rtRefl);
      renderer.setClearColor(black, 1);
      renderer.clear(true, true, false);
    },

    /**
     * Run the bloom chain and the final composite to the canvas.
     * @param {object} p
     * @param {number} p.time render time, s
     * @param {Array<object>} p.views per view: `{ rect:{x,y,w,h} uv, focusY, tiltGain, vpx, vpy, boostFx, speedFx,
     *   tint:[r,g,b], tintAmt, flash:[r,g,b], flashAmt, rotate180, dim }`
     * @param {{exposure:number, saturation:number, contrast:number, vignette:number, lift:number[], gain:number[]}} p.grade
     * @param {number} p.bloomStrength venue.bloom.strength
     */
    finish(p) {
      stats.passes = 0;
      const n = bloom.length;
      prefilter.uniforms.uSrc.value = rtScene.texture;
      prefilter.uniforms.uTexel.value.set(1 / size.w, 1 / size.h);
      prefilter.uniforms.uSpread.value = cfg.quarter ? 1.0 : 0.5;
      pass(prefilter, bloom[0]);
      for (let i = 1; i < n; i++) {
        down.uniforms.uSrc.value = bloom[i - 1].texture;
        down.uniforms.uTexel.value.set(1 / bloom[i - 1].width, 1 / bloom[i - 1].height);
        pass(down, bloom[i]);
      }
      for (let i = n - 2; i >= 0; i--) {
        up.uniforms.uSrc.value = bloom[i + 1].texture;
        up.uniforms.uTexel.value.set(1 / bloom[i + 1].width, 1 / bloom[i + 1].height);
        pass(up, bloom[i]);
      }
      const u = final.uniforms;
      u.uScene.value = rtScene.texture;
      u.uBloom.value = bloom[0].texture;
      u.uOutSize.value.set(size.bw, size.bh, 1 / size.bw, 1 / size.bh);
      u.uViews.value = Math.min(MAX_VIEWS, p.views.length);
      for (let i = 0; i < u.uViews.value; i++) {
        const v = p.views[i];
        u.uViewRect.value[i].set(v.rect.x, v.rect.y, v.rect.w, v.rect.h);
        u.uViewFx.value[i].set(v.boostFx || 0, v.speedFx || 0, v.tintAmt || 0, v.flashAmt || 0);
        u.uViewFocus.value[i].set(v.focusY, v.tiltGain === undefined ? 1 : v.tiltGain, v.vpx, v.vpy);
        u.uViewMisc.value[i].set(v.rotate180 ? 1 : 0, v.dim || 0, 0, 0);
        if (v.tint) u.uViewTint.value[i].set(v.tint[0], v.tint[1], v.tint[2]);
        if (v.flash) u.uViewFlash.value[i].set(v.flash[0], v.flash[1], v.flash[2]);
      }
      const g = p.grade;
      u.uGrade.value.set(g.exposure, g.saturation, g.contrast * CONTRAST_BASE, g.vignette);
      u.uLift.value.set(g.lift[0], g.lift[1], g.lift[2]);
      u.uGain.value.set(g.gain[0], g.gain[1], g.gain[2]);
      u.uBloomGain.value = 0.15 * p.bloomStrength;
      u.uTime.value = p.time;
      u.uSeed.value = (((p.time * 7.31) % 1) + 1) % 1 * 100;
      pass(final, null);
    },

    /** Free every target and material. */
    dispose() {
      if (rtScene) rtScene.dispose();
      if (rtRefl) rtRefl.dispose();
      for (const b of bloom) b.dispose();
      bloom.length = 0;
      rtScene = null;
      rtRefl = null;
      for (const m of [prefilter, down, up, final]) m.dispose();
      geo.dispose();
    },
  };
  return api;
}
