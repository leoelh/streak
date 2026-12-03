/**
 * The keep in 3D: the valley it stands in, and (from what keep-scene.js
 * passes each frame) the obstacles, buildings, walls, ghosts and marks.
 * The people are keep-actors.js. The stage (renderer, camera, lights,
 * weather) is keep-3d.js.
 *
 * The valley is laid out from keep-world.js's own layout (worldLayout()),
 * so the river, the roads, the cliff and the forests stand where the
 * painted keep had them: a heightfield ground (grass with a little
 * variation, the plateau behind the cliff, the river's bed), water, roads
 * as ribbons, the bridge, mountains along the back, and trees, rocks, grass
 * tufts and flowers as instanced meshes (one draw call a kind).
 *
 * Models come from kit.glb (tools/pack-3d.mjs): KayKit's Medieval Hexagon
 * pack (CC0, by Kay Lousberg), all sharing one texture and one material.
 * The pack is built on hexes two units across; `kitScale` sizes a model
 * to tiles.
 */

import { loadModel, toX, toZ, disposeTree } from './keep-3d.js?v=109';
import { worldLayout } from './keep-world.js?v=109';
import { TILE } from './keep-art.js?v=109';

/** Seeded random numbers (the same valley on every phone). */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise, 0–1, for the grass's colour and the land's swell. */
function noise2(x, y) {
  const h = (i, j) => {
    const n = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const xi = Math.floor(x); const yi = Math.floor(y);
  const xf = x - xi; const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf); const v = yf * yf * (3 - 2 * yf);
  const a = h(xi, yi); const b = h(xi + 1, yi); const c = h(xi, yi + 1); const d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => noise2(x, y) * 0.55 + noise2(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + noise2(x * 4.3 + 1, y * 4.3 + 9) * 0.15;

/** Distance (tiles) from a point to a polyline (tiles). */
function distTo(x, z, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax; const dz = bz - az;
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * k, z - az - dz * k));
  }
  return best;
}

/* ============================================================= the kit == */

/**
 * The kit's models: a template per key (cloned for each use, sharing its
 * geometry and the one material) and its parts baked flat (for instancing).
 */
export async function loadKit(THREE) {
  const gltf = await loadModel('kit.glb');
  const byKey = new Map();
  for (const node of gltf.scene.children) byKey.set(node.name, node);
  const material = (() => { let m = null; gltf.scene.traverse((o) => { if (!m && o.isMesh) m = o.material; }); return m; })();
  if (material) {
    material.roughness = 0.88;
    material.metalness = 0;
  }
  const baked = new Map();
  return {
    material,
    has: (key) => byKey.has(key),
    /** A copy of a model (its meshes share geometry and material with every other copy). */
    clone(key) {
      const src = byKey.get(key);
      if (!src) return new THREE.Group();
      const c = src.clone(true);
      c.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      return c;
    },
    /** A model flattened into its meshes' geometries, in the model's own space: for instancing. */
    parts(key) {
      if (baked.has(key)) return baked.get(key);
      const src = byKey.get(key);
      const out = [];
      if (src) {
        src.updateMatrixWorld(true);
        const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
        src.traverse((o) => {
          if (!o.isMesh) return;
          const g = o.geometry.clone();
          g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
          out.push({ geometry: g, material: o.material });
        });
      }
      baked.set(key, out);
      return out;
    },
    /** A model's size (hex units): its box. */
    box(key) {
      const src = byKey.get(key);
      return src ? new THREE.Box3().setFromObject(src) : new THREE.Box3();
    },
  };
}

/**
 * Many copies of one kit model as instanced meshes (one per part of the
 * model). place(i, x, y, z, rotY, scale, color) sets copy i.
 */
export function instanced(THREE, kit, key, count, { shadow = true, receive = true } = {}) {
  const group = new THREE.Group();
  const meshes = kit.parts(key).map((p) => {
    const m = new THREE.InstancedMesh(p.geometry, p.material, Math.max(1, count));
    m.castShadow = shadow;
    m.receiveShadow = receive;
    m.count = 0;
    group.add(m);
    return m;
  });
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const col = new THREE.Color();
  return {
    group,
    meshes,
    set count(n) { for (const m of meshes) m.count = Math.min(n, m.instanceMatrix.count); },
    place(i, x, y, z, rot = 0, s = 1, color = null, sy = s, sz = s) {
      mat.compose(pos.set(x, y, z), q.setFromEuler(e.set(0, rot, 0)), scl.set(s, sy, sz));
      for (const m of meshes) {
        m.setMatrixAt(i, mat);
        if (color !== null) m.setColorAt(i, col.set(color));
      }
    },
    done() {
      for (const m of meshes) {
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        m.computeBoundingSphere();
      }
    },
  };
}

/* ============================================================ the valley == */

const CLIFF_UP = 2.6;     // the plateau behind the cliff, in tiles (the painted cliff stood 52 px)

/**
 * Builds the valley into `root`. Returns heightAt(x, z) (tiles) for placing
 * things on the ground.
 */
export function buildValley(THREE, kit, root, P, { high = true } = {}) {
  const L = worldLayout();
  const D = L.D;
  const river = L.RIVER_PTS.map(([x, y]) => [x / TILE, y / D]);
  const roads = L.ROAD_PTS.map((r) => ({ pts: r.pts.map(([x, y]) => [x / TILE, y / D]), w: r.w / TILE }));
  const W = L.WORLD;
  const RW = L.RIVER_W;
  const cliffAt = (x) => L.cliffBase(x) - L.CLIFF_H / D;   // the painted cliff's top edge, in tiles

  function heightAt(x, z) {
    // the plateau behind the cliff
    const edge = cliffAt(x);
    let h = z < edge - 0.35 ? CLIFF_UP : z < edge + 0.35 ? CLIFF_UP * (1 - (z - (edge - 0.35)) / 0.7) : 0;
    // a gentle swell outside the keep's plot
    const outside = x < -1 || x > L.PLOT + 1 || z < -1 || z > L.PLOT + 1;
    if (outside && h === 0) h += Math.max(-0.08, (fbm(x * 0.18, z * 0.18) - 0.5) * 0.35);
    // the river's bed
    const r = distTo(x, z, river);
    if (r < RW * 0.5 + 0.6) h -= 0.45 * Math.max(0, Math.min(1, (RW * 0.5 + 0.6 - r) / 0.9));
    return h;
  }

  /* --- the ground: a heightfield coloured by its vertices --- */
  const step = high ? 0.5 : 1;
  const nx = Math.ceil((W.x1 - W.x0) / step) + 1;
  const nz = Math.ceil((W.y1 - W.y0) / step) + 1;
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const c = new THREE.Color();
  const grass = [new THREE.Color().setRGB(...P.grassDark.map((v) => v / 255), THREE.SRGBColorSpace),
    new THREE.Color().setRGB(...P.grass.map((v) => v / 255), THREE.SRGBColorSpace),
    new THREE.Color().setRGB(...P.grassLight.map((v) => v / 255), THREE.SRGBColorSpace)];
  const rock = new THREE.Color().setRGB(...P.cliff.map((v) => v / 255), THREE.SRGBColorSpace);
  const bed = new THREE.Color().setRGB(...P.dirt.map((v) => v / 255), THREE.SRGBColorSpace);
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const x = W.x0 + i * step;
      const z = W.y0 + j * step;
      const h = heightAt(x, z);
      const k = (j * nx + i) * 3;
      pos[k] = x; pos[k + 1] = h; pos[k + 2] = z;
      // grass: darker and lighter patches, a touch richer inside the plot
      const n = fbm(x * 0.22 + 3, z * 0.22 + 11);
      const t = Math.min(1, Math.max(0, (n - 0.25) * 1.6));
      c.copy(grass[0]).lerp(grass[1], Math.min(1, t * 1.6));
      if (t > 0.62) c.lerp(grass[2], (t - 0.62) * 1.4);
      // the cliff's face is rock
      const edge = cliffAt(x);
      if (Math.abs(z - edge) < 0.4) c.lerp(rock, 0.85);
      // the river bed under the water, sandy at its banks
      const r = distTo(x, z, river);
      if (r < RW * 0.5 + 0.35) c.lerp(bed, Math.min(1, (RW * 0.5 + 0.35 - r) / 0.5));
      col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
    }
  }
  const idx = [];
  for (let j = 0; j < nz - 1; j += 1) {
    for (let i = 0; i < nx - 1; i += 1) {
      const a = j * nx + i; const b = a + 1; const d = a + nx; const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const ground = new THREE.BufferGeometry();
  ground.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  ground.setAttribute('color', new THREE.BufferAttribute(col, 3));
  ground.setIndex(idx);
  ground.computeVertexNormals();
  const groundMesh = new THREE.Mesh(ground, new THREE.MeshLambertMaterial({ vertexColors: true }));
  groundMesh.receiveShadow = true;
  groundMesh.name = 'ground';
  root.add(groundMesh);

  /* --- water: the river below, and on the plateau behind the cliff --- */
  const waterColor = new THREE.Color().setRGB(...P.water.map((v) => v / 255), THREE.SRGBColorSpace);
  const water = new THREE.MeshStandardMaterial({ color: waterColor, roughness: 0.18, metalness: 0.05, transparent: true, opacity: 0.86 });
  const plane = (y, z0, z1) => {
    const g = new THREE.PlaneGeometry(W.x1 - W.x0, z1 - z0);
    g.rotateX(-Math.PI / 2);
    g.translate((W.x0 + W.x1) / 2, y, (z0 + z1) / 2);
    const m = new THREE.Mesh(g, water);
    m.receiveShadow = true;
    m.renderOrder = 1;
    root.add(m);
    return m;
  };
  let plateauMin = Infinity;
  for (let x = W.x0; x <= W.x1; x += 1) plateauMin = Math.min(plateauMin, cliffAt(x));
  plane(-0.16, Math.min(...river.map((p) => p[1])) - 1, W.y1);
  plane(CLIFF_UP - 0.16, W.y0, plateauMin - 0.4);
  // the waterfall where the river comes over the cliff
  const fallX = (() => { let best = river[0]; for (const p of river) if (Math.abs(p[1] - cliffAt(p[0])) < Math.abs(best[1] - cliffAt(best[0]))) best = p; return best[0]; })();
  const fall = new THREE.PlaneGeometry(RW * 0.9, CLIFF_UP + 0.3, 1, 4);
  const fallCol = new Float32Array(fall.attributes.position.count * 3);
  const foam = new THREE.Color().setRGB(...P.foam.map((v) => v / 255), THREE.SRGBColorSpace);
  for (let i = 0; i < fall.attributes.position.count; i += 1) {
    const yy = fall.attributes.position.getY(i);
    c.copy(waterColor).lerp(foam, 0.35 + (0.5 - yy / (CLIFF_UP + 0.3)) * 0.5);
    fallCol[i * 3] = c.r; fallCol[i * 3 + 1] = c.g; fallCol[i * 3 + 2] = c.b;
  }
  fall.setAttribute('color', new THREE.BufferAttribute(fallCol, 3));
  const fallMesh = new THREE.Mesh(fall, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 }));
  const fz = cliffAt(fallX) + 0.05;
  fallMesh.position.set(fallX, (CLIFF_UP - 0.1) / 2, fz);
  fallMesh.rotation.x = -0.35;
  root.add(fallMesh);

  /* --- roads: ribbons laid on the ground --- */
  const roadColor = new THREE.Color().setRGB(...P.dirtLight.map((v) => v / 255), THREE.SRGBColorSpace);
  const roadEdge = new THREE.Color().setRGB(...P.dirt.map((v) => v / 255), THREE.SRGBColorSpace);
  const roadMat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const r of roads) {
    const v = []; const cc = []; const ii = [];
    for (let i = 0; i < r.pts.length; i += 1) {
      const [x, z] = r.pts[i];
      const [px, pz] = r.pts[Math.max(0, i - 1)];
      const [qx, qz] = r.pts[Math.min(r.pts.length - 1, i + 1)];
      let dx = qx - px; let dz = qz - pz;
      const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
      // across the road: edge, middle, edge
      for (const k of [-0.5, -0.36, 0.36, 0.5]) {
        const ax = x - dz * r.w * k;
        const az = z + dx * r.w * k;
        v.push(ax, Math.max(heightAt(ax, az), -0.05) + 0.03, az);
        const e = Math.abs(k) > 0.4 ? roadEdge : roadColor;
        const n = (fbm(ax * 0.9, az * 0.9) - 0.5) * 0.12;
        cc.push(e.r + n, e.g + n, e.b + n);
      }
      if (i > 0) {
        const a = (i - 1) * 4;
        for (let k = 0; k < 3; k += 1) ii.push(a + k, a + k + 4, a + k + 1, a + k + 1, a + k + 4, a + k + 5);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
    g.setIndex(ii);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, roadMat);
    m.receiveShadow = true;
    root.add(m);
  }

  /* --- the bridge over the river, where the east road crosses --- */
  if (kit.has('building_bridge_A')) {
    const b = kit.clone('building_bridge_A');
    b.position.set(L.BRIDGE.x, -0.1, L.BRIDGE.y);
    b.scale.setScalar(1.6);
    b.rotation.y = Math.PI / 2;
    root.add(b);
  }

  /* --- mountains along the back, on the plateau --- */
  const rnd = seeded(20261201);
  const peaks = ['mountain_A_grass_trees', 'mountain_B_grass_trees', 'mountain_C_grass', 'hills_A_trees', 'hills_B_trees'];
  for (let x = W.x0 - 2; x < W.x1 + 4; x += 6 + rnd() * 3) {
    const key = peaks[Math.floor(rnd() * peaks.length)];
    const m = kit.clone(key);
    const big = key.startsWith('mountain');
    const s = big ? 3.4 + rnd() * 1.6 : 3 + rnd();
    const z = W.y0 + 1 + rnd() * 2.5;
    if (Math.abs(x - fallX) < 3) continue;   // leave the river's way through
    m.position.set(x, CLIFF_UP - 0.2, z);
    m.scale.setScalar(s);
    m.rotation.y = rnd() * Math.PI * 2;
    m.traverse((o) => { if (o.isMesh) o.receiveShadow = true; });
    root.add(m);
  }

  /* --- trees: one instanced mesh a kind --- */
  const kinds = { oak: 'tree_single_A', pine: 'tree_single_B', autumn: 'tree_single_A' };
  const autumn = new THREE.Color().setRGB(...P.leafAutumn.map((v) => v / 255), THREE.SRGBColorSpace).getHex();
  for (const [kind, key] of Object.entries(kinds)) {
    const list = L.TREES.filter((t) => t.kind === kind);
    if (!list.length) continue;
    const inst = instanced(THREE, kit, key, list.length, { shadow: high });
    list.forEach((t, i) => {
      const x = t.x / TILE; const z = t.y / D;
      const s = (kind === 'pine' ? 2.1 : 1.9) * t.size;
      inst.place(i, x, heightAt(x, z) - 0.05, z, t.phase, s, kind === 'autumn' ? autumn : 0xffffff);
    });
    inst.count = list.length;
    inst.done();
    root.add(inst.group);
  }

  /* --- rocks --- */
  const rockKeys = ['rock_single_A', 'rock_single_B', 'rock_single_C', 'rock_single_D', 'rock_single_E'];
  rockKeys.forEach((key, k) => {
    const list = L.ROCKS.filter((r) => r.seed % rockKeys.length === k);
    if (!list.length) return;
    const inst = instanced(THREE, kit, key, list.length, { shadow: false });
    list.forEach((r, i) => {
      const x = r.x / TILE; const z = r.y / D;
      inst.place(i, x, heightAt(x, z) - 0.02, z, r.seed, 0.9 + r.r * 0.22);
    });
    inst.count = list.length;
    inst.done();
    root.add(inst.group);
  });

  /* --- grass tufts and flowers (fewer on Low) --- */
  const tuftGeo = (() => {
    // three thin blades, crossed
    const v = []; const cc = [];
    const dark = grass[1]; const light = grass[2].clone().lerp(new THREE.Color(1, 1, 0.85), 0.15);
    for (let b = 0; b < 5; b += 1) {
      const a = (b / 5) * Math.PI * 2;
      const bx = Math.cos(a) * 0.05; const bz = Math.sin(a) * 0.05;
      const tx = Math.cos(a) * 0.12; const tz = Math.sin(a) * 0.12;
      const w = 0.025;
      v.push(bx - Math.sin(a) * w, 0, bz + Math.cos(a) * w, bx + Math.sin(a) * w, 0, bz - Math.cos(a) * w, tx, 0.16 + (b % 2) * 0.05, tz);
      cc.push(dark.r, dark.g, dark.b, dark.r, dark.g, dark.b, light.r, light.g, light.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
    g.computeVertexNormals();
    return g;
  })();
  const tufts = L.TUFTS.filter((t, i) => high || i % 3 === 0);
  const tuftMesh = new THREE.InstancedMesh(tuftGeo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), tufts.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  tufts.forEach((t, i) => {
    const x = t.x / TILE; const z = t.y / D;
    m4.compose(new THREE.Vector3(x, heightAt(x, z), z), q.setFromEuler(e.set(0, t.tone * 6, 0)), new THREE.Vector3(t.s * 1.4, t.s * 1.4, t.s * 1.4));
    tuftMesh.setMatrixAt(i, m4);
  });
  tuftMesh.instanceMatrix.needsUpdate = true;
  tuftMesh.receiveShadow = true;
  root.add(tuftMesh);

  if (high) {
    const flowers = L.FLOWERS;
    const fl = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.06, 0), new THREE.MeshLambertMaterial(), flowers.length);
    const tones = [P.flower1, P.flower2, P.flower3].map((v) => new THREE.Color().setRGB(...v.map((n) => n / 255), THREE.SRGBColorSpace));
    flowers.forEach((f, i) => {
      const x = f.x / TILE; const z = f.y / D;
      m4.makeTranslation(x, heightAt(x, z) + 0.12, z);
      fl.setMatrixAt(i, m4);
      fl.setColorAt(i, tones[(f.color - 1) % 3]);
    });
    fl.instanceMatrix.needsUpdate = true;
    if (fl.instanceColor) fl.instanceColor.needsUpdate = true;
    root.add(fl);
  }

  return { heightAt, river, roads, cliffAt, CLIFF_UP };
}

/** Converts a 2D world point (pixels) to tiles: the 3D ground's units. */
export const tiles = (x, y) => [toX(x), toZ(y)];

/* =========================================================== obstacles == */

// What covers the land outside the open middle: 2 × 2 patches, each a
// clump from the kit by its kind (BALANCE.land.kinds), turned by its id.
const OBSTACLE_ART = {
  bush: [['trees_A_small', 1.05, 0]],
  grove: [['trees_A_medium', 1.1, 0]],
  pines: [['trees_B_medium', 1.12, 0]],
  stump: [['trees_A_cut', 1.05, 0]],
  rocks: [['rock_single_B', 3.2, [-0.35, -0.2]], ['rock_single_D', 2.6, [0.4, 0.15]], ['rock_single_A', 2.4, [-0.1, 0.45]]],
  boulder: [['rock_single_E', 6.2, 0], ['rock_single_C', 2.2, [0.65, 0.5]]],
};

function createObstacles(THREE, kit, root, valley) {
  const group = new THREE.Group();
  group.name = 'obstacles';
  root.add(group);
  const sets = new Map();     // model key -> instanced set
  let sig = '';
  const hash = (n) => { const x = Math.sin(n * 91.7) * 43758.5; return x - Math.floor(x); };
  function rebuild(list) {
    const want = new Map();
    for (const o of list) for (const [key] of OBSTACLE_ART[o.kind] ?? OBSTACLE_ART.bush) want.set(key, (want.get(key) ?? 0) + 1);
    // instanced sets grow, never shrink (a cleared patch only drops a copy)
    for (const [key, n] of want) {
      const old = sets.get(key);
      if (old && old.cap >= n) continue;
      if (old) { group.remove(old.group); }
      const set = instanced(THREE, kit, key, n + 8);
      set.cap = n + 8;
      sets.set(key, set);
      group.add(set.group);
    }
    const used = new Map();
    for (const o of list) {
      const cx = o.x + 1;
      const cz = o.y + 1;
      const turn = hash(o.id + 1) * Math.PI * 2;
      for (const [key, size, off] of OBSTACLE_ART[o.kind] ?? OBSTACLE_ART.bush) {
        const set = sets.get(key);
        const i = used.get(key) ?? 0;
        used.set(key, i + 1);
        const ox = off ? off[0] * Math.cos(turn) - off[1] * Math.sin(turn) : 0;
        const oz = off ? off[0] * Math.sin(turn) + off[1] * Math.cos(turn) : 0;
        const x = cx + ox;
        const z = cz + oz;
        set.place(i, x, valley.heightAt(x, z) - 0.03, z, turn + i, size * (0.92 + hash(o.id * 3 + i) * 0.16));
      }
    }
    for (const [key, set] of sets) { set.count = used.get(key) ?? 0; set.done(); }
  }
  return {
    update(list = [], mode = 'own') {
      const shown = mode === 'attack' ? [] : list;
      const next = `${shown.length}:${shown.length ? shown[0].id + ',' + shown[shown.length - 1].id : ''}:${shown.reduce((n, o) => (n + o.id * 7 + o.x) % 1000003, 0)}`;
      if (next === sig) return;
      sig = next;
      rebuild(shown);
    },
  };
}

/* =============================================================== marks == */

/**
 * Lines on the ground while building: the grid over the plot, and the
 * dashed gold edge of the land this town hall may clear.
 */
function createMarks(THREE, root) {
  const G = 32;
  const pts = [];
  for (let i = 0; i <= G; i += 1) {
    pts.push(i, 0.03, 0, i, 0.03, G);
    pts.push(0, 0.03, i, G, 0.03, i);
  }
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const grid = new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }));
  grid.visible = false;
  grid.renderOrder = 2;
  root.add(grid);

  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Array(15).fill(0), 3));
  const edge = new THREE.Line(edgeGeo, new THREE.LineDashedMaterial({ color: 0xffc933, dashSize: 0.45, gapSize: 0.3, transparent: true, opacity: 0.95, depthWrite: false }));
  edge.visible = false;
  edge.renderOrder = 3;
  root.add(edge);
  let edgeSig = '';

  return {
    update(f) {
      const building = f.building && f.data.mode !== 'attack';
      grid.visible = building;
      const r = f.data.landEdge;
      edge.visible = Boolean(building && r);
      if (edge.visible) {
        const sig = `${r.x0},${r.y0},${r.x1},${r.y1}`;
        if (sig !== edgeSig) {
          edgeSig = sig;
          const a = edgeGeo.attributes.position;
          const ring = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1], [r.x0, r.y0]];
          ring.forEach(([x, z], i) => a.setXYZ(i, x, 0.05, z));
          a.needsUpdate = true;
          edge.computeLineDistances();
        }
      }
    },
  };
}

/* ============================================================ the keep == */

/**
 * The keep's 3D world on a stage: the valley now; buildings, obstacles and
 * marks are added by update(frame), which keep-scene.js calls every frame
 * with what it knows (the buildings, what's selected or being placed, the
 * time, the village).
 */
export async function createKeep3d(stage, P, { life = null } = {}) {
  const { THREE, scene } = stage;
  const kit = await loadKit(THREE);
  const root = new THREE.Group();
  root.name = 'keep';
  scene.add(root);
  const valley = buildValley(THREE, kit, root, P, { high: stage.high });
  const obstacles = createObstacles(THREE, kit, root, valley);
  const marks = createMarks(THREE, root);
  // a shield: a glass dome over the keep, and a glowing ring where it meets the ground
  const shieldCol = new THREE.Color().setRGB(P.shield[0] / 255, P.shield[1] / 255, P.shield[2] / 255, THREE.SRGBColorSpace);
  const dome = new THREE.Group();
  const glass = new THREE.MeshBasicMaterial({ color: shieldCol, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), glass);
  shell.scale.set(19, 11, 19);
  shell.renderOrder = 8;
  const rimMat = new THREE.MeshBasicMaterial({ color: shieldCol, transparent: true, opacity: 0.55, depthWrite: false });
  const rim = new THREE.Mesh(new THREE.RingGeometry(18.6, 19, 96).rotateX(-Math.PI / 2), rimMat);
  rim.position.y = 0.06;
  rim.renderOrder = 8;
  dome.add(shell, rim);
  dome.position.set(16, 0, 16);
  dome.visible = false;
  root.add(dome);
  const { createBuildings } = await import('./keep-buildings3d.js?v=109');
  const buildings = createBuildings(THREE, kit, root, valley, P);
  // the people come in a moment later: the keep shows as soon as it's built
  let village = null;
  let gone = false;
  import('./keep-village3d.js?v=109').then((m) => m.createVillage3d(stage, P)).then((v) => {
    if (gone) v.dispose(); else village = v;
  }).catch((error) => console.warn('Kindlekeep 3D: the village could not load', error));
  let lastT = 0;
  return {
    kit, valley, root, life,
    get village() { return village; },
    /**
     * The defences in a raid (round 2 drives these; ?debug=1 can too through
     * window.__three.keep.defend): aim(id, x, z) turns a defence and its
     * defender toward a point (tiles); fire(id, x, z) shoots at it: the
     * cannon turns and kicks back and its ball flies, the others' defender
     * looses an arrow, a bolt or a spell.
     */
    defend: {
      aim(id, x, z) { buildings.aim(id, x, z, lastT); village?.defend.aim(id, x, z); },
      fire(id, x, z, quiet = false) {
        const from = buildings.fire(id, x, z, lastT);
        if (from) { if (!quiet) village?.defend.shoot('ball', from, { x, z, y: 0.2 }); }
        else village?.defend.fire(id, x, z, quiet);
      },
      list: () => buildings.perches().map((p) => p.id),
    },
    /** How tall a building stands (tiles): a raid's smoke and fire sit on it. */
    heightOf: (id) => buildings.heightOf(id),
    update(f) {
      obstacles.update(f.data.obstacles, f.data.mode);
      marks.update(f);
      dome.visible = Boolean(f.shield) && f.data.mode !== 'attack';
      if (dome.visible) { const k = 0.5 + 0.5 * Math.sin(f.t * 1.7); glass.opacity = 0.08 + k * 0.04; rimMat.opacity = 0.4 + k * 0.25; }
      lastT = f.t;
      buildings.update(f);
      f.perches = buildings.perches();
      f.hall = buildings.hall;
      village?.update(f);
    },
    dispose() {
      gone = true;
      village?.dispose();
      scene.remove(root);
      disposeTree(root);
    },
  };
}
