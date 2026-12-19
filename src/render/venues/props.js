// Voltline render — the venue kit: the Three.js side shared by all venues (04 §6.1).
//
// A venue's `build(ctx)` creates one kit, draws into its builders and returns `kit.finish(...)`:
//   kit.lit / kit.glow          static builders that are ALWAYS drawn (landmark, structures, backdrop pieces)
//   kit.prop(fn)                a small-count prop baked into the tiered static mesh (drawn by importance order)
//   kit.instances(...)          a many-instance kit as one InstancedMesh (count follows the quality tier)
//   kit.backdrop                far silhouettes (unlit, own fog scale so they read through the haze)
//   kit.cone(...) / kit.shadow(...) / kit.collider(...) / kit.ground(...) / kit.skyExtras(...)
// Draw calls per venue: ground 1 · static lit 1 · static glow 1 · backdrop 0–1 · shadows 1 · cones 0–1 ·
// sky extras 0–1 · one or two per instanced kit · the venue's own animated meshes.
//
// Materials (04 §3.2): M_PROP (Lambert + pools), M_NEON(venue) / M_NEON(backdrop) (unlit glow with behaviours),
// M_CONE, M_GROUND(<venue>), M_SKY(extras), M_SKID(shadow). One instance of each per venue.

import { createPropBuilder, mergeGeoms } from '../geom/propGeom.js';
import {
  VGLOW_VERT, VGLOW_FRAG, CONE_VERT, CONE_FRAG, SHADOW_VERT, SHADOW_FRAG, SKYX_VERT, skyExtraFrag,
  VGROUND_VERT, groundFrag,
} from './shaders.js';

const TAU = Math.PI * 2;

/**
 * Turn a finished prop geometry into a THREE.BufferGeometry.
 * @param {object} THREE
 * @param {object} geom result of a prop builder's `finish()`
 * @returns {object} BufferGeometry
 */
export function toBufferGeometry(THREE, geom) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(geom.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(geom.normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(geom.colors, 3));
  if (geom.fx) geo.setAttribute('aFx', new THREE.BufferAttribute(geom.fx, 4));
  geo.setIndex(new THREE.BufferAttribute(geom.indices, 1));
  return geo;
}

/**
 * Create the kit of one venue instance.
 * @param {object} ctx venue build context (src/render/sky.js)
 * @param {string} id venue id
 * @param {{glowFog?: number, backdropFog?: number, shadow?: number}} [opts] fog scales of the glow and backdrop
 *   materials (1 = scene fog) and the contact-shadow opacity
 * @returns {object} kit
 */
export function createVenueKit(ctx, id, opts = {}) {
  const { THREE, shared, groundY } = ctx;
  const group = new THREE.Group();
  group.name = `venue:${id}`;
  const owned = []; // geometries and materials to dispose
  const own = (x) => { owned.push(x); return x; };

  const propMat = own(ctx.patchLit(new THREE.MeshLambertMaterial({ name: 'M_PROP', vertexColors: true })));
  const glowMaterial = (name, fogScale, extra = {}) => own(new THREE.ShaderMaterial({
    name, vertexShader: VGLOW_VERT, fragmentShader: VGLOW_FRAG, vertexColors: true,
    uniforms: { ...shared, uGain: { value: 1 }, uFogScale: { value: fogScale } }, ...extra,
  }));
  const glowMat = glowMaterial('M_NEON(venue)', opts.glowFog === undefined ? 1 : opts.glowFog);

  const core = { lit: createPropBuilder(), glow: createPropBuilder({ fx: true }) };
  const tiered = { lit: createPropBuilder(), glow: createPropBuilder({ fx: true }) };
  const back = createPropBuilder({ fx: true });
  const propEnds = []; // per tiered prop: [lit index end, glow index end]
  const shadows = []; // { x, z, rx, rz, yaw, rank }
  const colliders = [];
  const instanced = []; // { mesh, n }
  const cones = []; // { geom parts }
  const extras = []; // custom meshes added by the venue
  const updaters = [];
  let coneSwing = null;
  let frac = ctx.tier && ctx.tier.propFraction !== undefined ? ctx.tier.propFraction : 1;
  let rankNext = 0; // rank given to shadows declared inside kit.prop()

  const addMesh = (mesh, name) => {
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  };

  const kit = {
    THREE, group, groundY,
    /** Static builders that are always drawn. */
    lit: core.lit,
    glow: core.glow,
    /** Far silhouettes: unlit colours (glow builder with fx), fogged by `opts.backdropFog`. */
    backdrop: back,
    /** The shared prop and glow materials (for the venue's own animated meshes). */
    propMat, glowMat, glowMaterial, own,

    /**
     * Bake one small-count prop into the tiered static mesh. Call in order of importance.
     * @param {(lit: object, glow: object) => void} fn draws the prop with the builders (world coordinates)
     */
    prop(fn) {
      rankNext = propEnds.length; // shadows declared by fn belong to this prop
      fn(tiered.lit, tiered.glow);
      propEnds.push([tiered.lit.indexCount, tiered.glow.indexCount]);
      rankNext = -1;
    },

    /**
     * A contact shadow on the ground (04 §6.1). Inside `kit.prop()` it follows that prop's tier.
     * @param {number} x
     * @param {number} z
     * @param {number} rx radius (already × 1.3 if wanted)
     * @param {number} [rz] second radius of an elongated shadow
     * @param {number} [yaw]
     * @param {number} [rank] 0 = always; otherwise the tier fraction above which it shows
     */
    shadow(x, z, rx, rz = rx, yaw = 0, rank) {
      shadows.push({ x, z, rx, rz, yaw, rank: rank === undefined ? (rankNext >= 0 ? -1 - rankNext : 0) : rank });
    },

    /**
     * Declare a bounding cylinder (tests and debugging: nothing may reach the track or a camera path).
     * @param {string} name
     * @param {number} x
     * @param {number} z
     * @param {number} r
     * @param {number} y0 bottom (world)
     * @param {number} y1 top (world)
     */
    collider(name, x, z, r, y0, y1) {
      colliders.push({ name, x, z, r, y0, y1 });
    },

    /**
     * A many-instance kit as InstancedMesh(es). Instances must already be in importance order.
     * @param {string} name
     * @param {{lit?: object, glow?: object}} geoms finished geometries drawn at the origin
     * @param {Array<{x: number, z: number, y?: number, yaw?: number, scale?: number, sx?: number, sy?: number,
     *   sz?: number, tilt?: number, roll?: number, tint?: number[], glowTint?: number[]}>} list placements; `y`
     *   is metres above the ground, `tilt` / `roll` rotate about local X / Z, `tint` multiplies the colours
     * @param {{shadow?: number, height?: number, radius?: number}} [o] `shadow`: contact-shadow radius factor of
     *   the footprint (0 = none); `height` / `radius` override the collider taken from the geometry
     * @returns {object[]} the meshes
     */
    instances(name, geoms, list, o = {}) {
      const n = list.length;
      if (!n) return [];
      const dummy = new THREE.Object3D();
      dummy.rotation.order = 'YXZ';
      const col = new THREE.Color();
      const meshes = [];
      for (const kind of ['lit', 'glow']) {
        const geom = geoms[kind];
        if (!geom || !geom.vertexCount) continue;
        const mesh = new THREE.InstancedMesh(own(toBufferGeometry(THREE, geom)), kind === 'lit' ? propMat : glowMat, n);
        const tintOf = (q) => (kind === 'lit' ? q.tint : (q.glowTint || q.tint));
        const anyTint = list.some(tintOf);
        list.forEach((it, i) => {
          const s = it.scale === undefined ? 1 : it.scale;
          dummy.position.set(it.x, groundY + (it.y || 0), it.z);
          dummy.rotation.set(it.tilt || 0, it.yaw || 0, it.roll || 0);
          dummy.scale.set(s * (it.sx || 1), s * (it.sy || 1), s * (it.sz || 1));
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          const tint = tintOf(it);
          if (tint) mesh.setColorAt(i, col.setRGB(tint[0], tint[1], tint[2]));
          else if (anyTint) mesh.setColorAt(i, col.setRGB(1, 1, 1));
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        addMesh(mesh, `${name}:${kind}`);
        mesh.userData.triangles = geom.triangles;
        instanced.push({ mesh, n });
        meshes.push(mesh);
      }
      const g0 = geoms.lit && geoms.lit.vertexCount ? geoms.lit : geoms.glow;
      list.forEach((it, i) => {
        const s = it.scale === undefined ? 1 : it.scale;
        const r = (o.radius === undefined ? g0.bounds.r : o.radius) * s * Math.max(it.sx || 1, it.sz || 1);
        const h = (o.height === undefined ? g0.bounds.y1 : o.height) * s * (it.sy || 1);
        if (o.shadow && r >= 0.8) shadows.push({ x: it.x, z: it.z, rx: r * o.shadow, rz: r * o.shadow, yaw: 0, rank: i / n });
        colliders.push({ name, x: it.x, z: it.z, r, y0: groundY + (it.y || 0), y1: groundY + (it.y || 0) + h });
      });
      return meshes;
    },

    /**
     * A light cone / shaft (M_CONE): a truncated cone from a lamp to the ground or to a far point.
     * @param {number[]} a the lamp end [x, y, z]
     * @param {number[]} b the far end
     * @param {number} ra radius at the lamp
     * @param {number} rb radius at the far end
     * @param {number[]} rgb linear colour (HDR ok)
     * @param {{pivot?: number[], axis?: number[], phase?: number, sides?: number}} [o] `pivot` + `axis`: the cone
     *   swings round that axis through the pivot (searchlights; see `kit.swing`)
     */
    cone(a, b, ra, rb, rgb, o = {}) {
      cones.push({ a, b, ra, rb, rgb, o });
    },

    /**
     * Swing of every cone that has a pivot: amplitude (radians) and frequency (Hz).
     * @param {number} amplitude
     * @param {number} hz
     */
    swing(amplitude, hz) {
      coneSwing = [amplitude, hz * TAU];
    },

    /**
     * The venue ground: one plane at `groundY` with the venue's M_GROUND variant.
     * @param {string} chunk GLSL defining `groundSurf` (shaders.js)
     * @param {{margin?: number, fade?: number[], a?: string, b?: string, c?: string, d?: string, p?: number[]}} o
     *   `margin`: metres beyond the track's box; `fade`: fog fade distances; `a`…`d`: palette (hex); `p`: 4 params
     * @returns {object} the mesh
     */
    ground(chunk, o = {}) {
      const b = ctx.bounds;
      const margin = o.margin === undefined ? 420 : o.margin;
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      const hx = (b.maxX - b.minX) / 2;
      const hz = (b.maxZ - b.minZ) / 2;
      const fade = o.fade || [250, 400];
      const colour = (hex) => ({ value: new THREE.Color(hex || '#000000') });
      const mat = own(new THREE.ShaderMaterial({
        name: `M_GROUND(${id})`, vertexShader: VGROUND_VERT, fragmentShader: groundFrag(chunk),
        uniforms: {
          ...shared, uGBox: { value: new THREE.Vector4(cx, cz, hx, hz) }, uGFade: { value: new THREE.Vector2(fade[0], fade[1]) },
          uGA: colour(o.a), uGB: colour(o.b), uGC: colour(o.c), uGD: colour(o.d),
          uGP: { value: new THREE.Vector4(...(o.p || [0, 0, 0, 0])) }, uEnv: ctx.envCube(),
        },
      }));
      const geo = own(new THREE.PlaneGeometry(2 * (hx + margin), 2 * (hz + margin)));
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cx, groundY, cz);
      mesh.updateMatrix();
      mesh.renderOrder = -20;
      addMesh(mesh, 'ground');
      mesh.userData.triangles = 2;
      extras.push(mesh);
      return mesh;
    },

    /**
     * Sky extras (M_SKY per-venue extras): a camera-centred dome drawn at the far plane after the opaque pass.
     * @param {string} chunk GLSL defining `skyExtra` (shaders.js)
     * @param {{a?: string|number[], b?: string|number[], c?: string|number[], p?: number[], dir?: number[]}} o
     * @returns {object} the mesh
     */
    skyExtras(chunk, o = {}) {
      const colour = (v) => ({ value: Array.isArray(v) ? new THREE.Vector3(v[0], v[1], v[2]) : new THREE.Color(v || '#000000') });
      const dir = new THREE.Vector3(...(o.dir || [0, 1, 0])).normalize();
      const mat = own(new THREE.ShaderMaterial({
        name: 'M_SKY(extras)', vertexShader: SKYX_VERT, fragmentShader: skyExtraFrag(chunk),
        uniforms: {
          uTime: shared.uTime, uOutMax: shared.uOutMax, uSkyA: colour(o.a), uSkyB: colour(o.b), uSkyC: colour(o.c),
          uSkyP: { value: new THREE.Vector4(...(o.p || [1, 0, 0, 0])) }, uSkyDir: { value: dir },
        },
        side: THREE.BackSide, depthWrite: false, depthTest: true, transparent: true, fog: false,
        blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      }));
      const mesh = new THREE.Mesh(own(new THREE.SphereGeometry(1300, 24, 12)), mat);
      mesh.renderOrder = -99;
      addMesh(mesh, 'sky-extras');
      mesh.userData.triangles = 24 * 12 * 2 - 48;
      extras.push(mesh);
      return mesh;
    },

    /**
     * Add a mesh of the venue's own (animated parts). It is disposed with the kit.
     * @param {object} mesh THREE.Mesh whose geometry / material were created with `kit.own`
     * @param {string} name
     * @param {number} triangles
     * @param {boolean} [animated] keep `matrixAutoUpdate` on
     * @returns {object} the mesh
     */
    add(mesh, name, triangles, animated = false) {
      addMesh(mesh, name);
      mesh.matrixAutoUpdate = animated;
      mesh.userData.triangles = triangles;
      extras.push(mesh);
      return mesh;
    },

    /** Register a per-frame function `(renderTime, realDt) => void` (≤ 6 animated things per venue). */
    onUpdate(fn) {
      updaters.push(fn);
    },

    /**
     * Build the meshes and return the VenueInstance.
     * @param {{pools: object[], sky?: object}} out
     * @returns {object} VenueInstance (src/render/sky.js) plus `colliders` and `stats()`
     */
    finish(out) {
      // ---- static lit and glow: always-drawn part first, then the tiered props in importance order ----
      const statics = {};
      for (const kind of ['lit', 'glow']) {
        const a = core[kind].finish();
        const b = tiered[kind].finish();
        if (!a.vertexCount && !b.vertexCount) continue;
        const { geom, starts } = mergeGeoms([a, b]);
        const mesh = new THREE.Mesh(own(toBufferGeometry(THREE, geom)), kind === 'lit' ? propMat : glowMat);
        addMesh(mesh, `static:${kind}`);
        statics[kind] = { mesh, coreEnd: starts[1], total: geom.indices.length };
      }
      if (back.vertexCount) {
        const geom = back.finish();
        const mesh = new THREE.Mesh(own(toBufferGeometry(THREE, geom)), glowMaterial('M_NEON(backdrop)', opts.backdropFog === undefined ? 0.4 : opts.backdropFog));
        mesh.renderOrder = -15;
        addMesh(mesh, 'backdrop');
        mesh.userData.triangles = geom.triangles;
        extras.push(mesh);
      }

      // ---- contact shadows: one instanced quad, ordered by the tier fraction at which the owner appears ----
      const nProps = propEnds.length;
      for (const s of shadows) if (s.rank < 0) s.rank = (-1 - s.rank) / Math.max(1, nProps);
      shadows.sort((p, q) => p.rank - q.rank);
      let shadowMesh = null;
      if (shadows.length) {
        const quad = own(new THREE.PlaneGeometry(2, 2));
        quad.rotateX(-Math.PI / 2);
        const mat = own(new THREE.ShaderMaterial({
          name: 'M_SKID(shadow)', vertexShader: SHADOW_VERT, fragmentShader: SHADOW_FRAG,
          uniforms: { ...shared, uShadow: { value: opts.shadow === undefined ? 0.45 : opts.shadow } },
          transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        }));
        shadowMesh = new THREE.InstancedMesh(quad, mat, shadows.length);
        const dummy = new THREE.Object3D();
        shadows.forEach((s, i) => {
          dummy.position.set(s.x, groundY + 0.012, s.z);
          dummy.rotation.set(0, s.yaw, 0);
          dummy.scale.set(s.rx, 1, s.rz);
          dummy.updateMatrix();
          shadowMesh.setMatrixAt(i, dummy.matrix);
        });
        shadowMesh.renderOrder = -18;
        addMesh(shadowMesh, 'contact-shadows');
      }

      // ---- cones: one additive mesh ----
      let coneMesh = null;
      if (cones.length) {
        const sides = 20;
        const pos = [];
        const nor = [];
        const col = [];
        const uv = [];
        const piv = [];
        const swg = [];
        const idx = [];
        const b = createPropBuilder();
        let swinging = false;
        for (const c of cones) {
          const base = pos.length / 3;
          b.push();
          const len = b.aim(c.a, c.b);
          const start = b.vertexCount;
          b.cyl(c.ra, c.rb, 0, len, c.o.sides || sides, c.rgb, { caps: 0, smooth: true });
          b.pop();
          const part = b.finish();
          const nv = part.vertexCount - start;
          for (let i = 0; i < nv; i++) {
            const o3 = (start + i) * 3;
            pos.push(part.positions[o3], part.positions[o3 + 1], part.positions[o3 + 2]);
            nor.push(part.normals[o3], part.normals[o3 + 1], part.normals[o3 + 2]);
            col.push(c.rgb[0], c.rgb[1], c.rgb[2]);
            uv.push(0, i % 2);
            const p = c.o.pivot || c.a;
            const ax = (c.o.pivot && c.o.axis) || [0, 0, 0];
            piv.push(p[0], p[1], p[2]);
            swg.push(ax[0], ax[1], ax[2], c.o.pivot ? (c.o.phase || 0) : 0);
            if (c.o.pivot) swinging = true;
          }
          const ns = c.o.sides || sides;
          for (let k = 0; k < ns; k++) {
            const i0 = base + k * 2;
            const i1 = base + ((k + 1) % ns) * 2;
            idx.push(i0, i1, i1 + 1, i0, i1 + 1, i0 + 1);
          }
        }
        const geo = own(new THREE.BufferGeometry());
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        if (swinging) {
          geo.setAttribute('aPivot', new THREE.Float32BufferAttribute(piv, 3));
          geo.setAttribute('aSwing', new THREE.Float32BufferAttribute(swg, 4));
        }
        geo.setIndex(idx);
        const mat = own(new THREE.ShaderMaterial({
          name: 'M_CONE', vertexShader: CONE_VERT, fragmentShader: CONE_FRAG, vertexColors: true,
          uniforms: { ...shared, uOpacity: { value: 1 }, uSwing: { value: new THREE.Vector2(...(coneSwing || [0, 0])) } },
          defines: swinging ? { USE_SWING: 1 } : {},
          transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        }));
        coneMesh = new THREE.Mesh(geo, mat);
        coneMesh.renderOrder = 4;
        addMesh(coneMesh, 'cones');
        coneMesh.userData.triangles = idx.length / 3;
      }

      const applyTier = (f) => {
        frac = f;
        const nShown = Math.ceil(nProps * f);
        for (const kind of ['lit', 'glow']) {
          const st = statics[kind];
          if (!st) continue;
          const end = nShown > 0 ? propEnds[nShown - 1][kind === 'lit' ? 0 : 1] : 0;
          st.mesh.geometry.setDrawRange(0, st.coreEnd + end);
          st.mesh.userData.triangles = (st.coreEnd + end) / 3;
        }
        for (const it of instanced) it.mesh.count = Math.max(1, Math.ceil(it.n * f));
        if (shadowMesh) {
          let n = 0;
          while (n < shadows.length && shadows[n].rank < f) n++;
          shadowMesh.count = n;
          shadowMesh.visible = n > 0;
        }
      };
      applyTier(frac);

      const instance = {
        group,
        pools: out.pools || [],
        sky: out.sky,
        colliders,
        /**
         * Per-frame update of the venue's ambient motion.
         * @param {number} time render time, s
         * @param {number} dt real frame time, s
         */
        update(time, dt) {
          for (const fn of updaters) fn(time, dt);
        },
        /**
         * Apply a quality tier: instance counts, the tiered static range, contact shadows.
         * @param {{propFraction?: number}} tier
         */
        setTier(tier) {
          applyTier(tier && tier.propFraction !== undefined ? tier.propFraction : 1);
        },
        /**
         * Draw calls and triangles of this venue as currently tiered.
         * @returns {{draws: number, triangles: number, instances: number, shadows: number, colliders: number}}
         */
        stats() {
          let draws = 0;
          let triangles = 0;
          let inst = 0;
          group.traverse((m) => {
            if (!m.isMesh || !m.visible) return;
            draws++;
            if (m.isInstancedMesh) {
              const per = m === shadowMesh ? 2 : (m.userData.triangles || 0);
              triangles += per * m.count;
              if (m !== shadowMesh) inst += m.count;
            } else {
              triangles += m.userData.triangles || 0;
            }
          });
          return { draws, triangles: Math.round(triangles), instances: inst, shadows: shadowMesh ? shadowMesh.count : 0, colliders: colliders.length };
        },
        /** Free every geometry and material of the venue. */
        dispose() {
          for (const x of owned) x.dispose();
          if (group.parent) group.parent.remove(group);
        },
      };
      return instance;
    },
  };
  return kit;
}

/**
 * Bake a recipe at a placement into the lit and glow builders at once.
 * @param {object} lit
 * @param {object} glow
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} yaw
 * @param {number} s uniform scale
 * @param {() => void} fn draws at the origin
 */
export function placeBoth(lit, glow, x, y, z, yaw, s, fn) {
  lit.push();
  glow.push();
  lit.translate(x, y, z);
  glow.translate(x, y, z);
  if (yaw) { lit.rotateY(yaw); glow.rotateY(yaw); }
  if (s !== 1) { lit.scale(s); glow.scale(s); }
  fn();
  lit.pop();
  glow.pop();
}
