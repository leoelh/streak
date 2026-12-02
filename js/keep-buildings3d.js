/**
 * Kindlekeep's buildings in 3D: each type is a kit model (or a few) sized to
 * its footprint, grander at each third of its levels (`STAGES`), the pack's
 * own build stages while it's going up, scaffolding while it's upgraded.
 * Walls and stone paths are instanced pieces (one draw call a kind). While
 * placing or moving, the ghosts are see-through copies, green where they
 * fit and red where they don't. Ranges lie on the ground as flat rings, and
 * a selected building gets a gold ring round its foot.
 *
 * One object per building id, rebuilt only when what it looks like
 * changes (type, stage, a build's phase); moved every frame for free.
 * Colours: the kit's one texture, and for the few things built here by
 * hand (the mosque, the fountain, lamps, benches) flat materials from the
 * palette, shared.
 */

import { HIDDEN_FROM_SCOUTS, levelNow, isBuilding, buildProgress } from './keep-data.js?v=77';
import { rangeOf } from './keep-ranges.js?v=77';
import { instanced } from './keep-world3d.js?v=77';

const rgb = (THREE, c) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

/** Which third of its levels a building is in: 1, 2 or 3. */
export function stageOf(level, max = 5) {
  if (max <= 3) return Math.max(1, Math.min(3, level));
  return level >= 5 ? 3 : level >= 3 ? 2 : 1;
}

/**
 * Each type's look by stage: a list of parts. A part is
 *   [key, x, z, size, turn]   a kit model; x, z from the footprint's middle
 *                             (tiles); size: 'fit' (fills the footprint) or
 *                             tiles across; turn in quarter turns
 *   or a function (THREE, ctx) returning an Object3D (built by hand).
 */
const FIT = 'fit';
const STAGES = {
  townhall: [
    [['building_castle', 0, -0.1, 3.1]],
    [['building_castle', 0, -0.2, 3.2], ['building_tower_A', -1.55, 1.45, 0.95], ['building_tower_A', 1.55, 1.45, 0.95], ['flag_blue', -1.55, 1.45, 0.5, 0, 2.2]],
    [['building_castle', 0, -0.2, 3.3], ['building_tower_B', -1.6, 1.5, 1], ['building_tower_B', 1.6, 1.5, 1], ['building_tower_A', -1.6, -1.6, 0.85], ['building_tower_A', 1.6, -1.6, 0.85]],
  ],
  goldmine: [
    [['building_mine', 0, 0, FIT]],
    [['building_mine', 0, -0.1, FIT], ['resource_stone', 0.7, 0.7, 0.7]],
    [['building_mine', 0, -0.1, FIT], ['resource_stone', 0.7, 0.7, 0.75], ['wheelbarrow', -0.7, 0.75, 0.6, 1]],
  ],
  vault: [
    [['building_tower_base', 0, 0, 1.35], ['crate_A_big', 0.7, 0.6, 0.45]],
    [['building_tower_base', 0, -0.1, 1.45], ['crate_A_big', 0.7, 0.6, 0.45], ['sack', -0.7, 0.65, 0.4]],
    [['building_tower_A', 0, -0.1, 1.45], ['crate_A_big', 0.7, 0.6, 0.45], ['sack', -0.7, 0.65, 0.4], ['barrel', 0.75, -0.6, 0.35]],
  ],
  guardpost: [
    [['tent', -0.35, -0.2, 1.2], ['weaponrack', 0.6, 0.55, 0.7]],
    [['tent', -0.4, -0.25, 1.2], ['tent', 0.6, -0.4, 0.9, 1], ['weaponrack', 0.55, 0.6, 0.7]],
    [['tent', -0.45, -0.3, 1.25], ['tent', 0.6, -0.45, 1, 1], ['weaponrack', 0.6, 0.6, 0.75], ['flag_blue', -0.8, 0.7, 0.4, 0, 2]],
  ],
  archer: [[['building_tower_A', 0, 0, FIT]], [['building_tower_A', 0, 0, FIT], ['bucket_arrows', 0.7, 0.7, 0.35]], [['building_tower_B', 0, 0, FIT]]],
  cannon: [[['building_tower_catapult', 0, 0, FIT]], [['building_tower_catapult', 0, 0, FIT]], [['building_tower_catapult', 0, 0, FIT], ['resource_stone', 0.75, 0.75, 0.5]]],
  watchtower: [[['building_tower_base', 0, 0, FIT], ['flag_blue', 0, 0, 0.45, 0, 2.6]], [['building_tower_A', 0, 0, FIT]], [['building_tower_B', 0, 0, FIT]]],
  crossbow: [[['building_archeryrange', 0, 0, FIT]], [['building_archeryrange', 0, 0, FIT]], [['building_archeryrange', 0, 0, FIT], ['target', 0.8, 0.8, 0.5]]],
  magetower: [[['building_tower_B', 0, 0, FIT], orb], [['building_tower_B', 0, 0, FIT], orb], [['building_tower_B', 0, 0, FIT], orb]],
  house: [[['building_home_A', 0, 0, FIT]], [['building_home_B', 0, 0, FIT]], [['building_home_B', 0, -0.1, FIT], ['barrel', 0.75, 0.7, 0.3], ['crate_B_small', -0.75, 0.75, 0.3]]],
  bakery: [[['building_windmill', 0, 0, FIT]], [['building_windmill', 0, 0, FIT], ['sack', 0.75, 0.7, 0.35]], [['building_windmill', 0, 0, FIT], ['sack', 0.75, 0.7, 0.35], ['sack', 0.55, 0.85, 0.3]]],
  blacksmith: [[['building_blacksmith', 0, 0, FIT]], [['building_blacksmith', 0, 0, FIT], ['barrel', 0.8, 0.7, 0.3]], [['building_blacksmith', 0, 0, FIT], ['barrel', 0.8, 0.7, 0.3], ['weaponrack', -0.75, 0.75, 0.55]]],
  builderhut: [[['building_lumbermill', 0, 0, FIT]], [['building_lumbermill', 0, 0, FIT], ['resource_lumber', 0.7, 0.75, 0.55]], [['building_lumbermill', 0, 0, FIT], ['resource_lumber', 0.7, 0.75, 0.55], ['ladder', -0.8, 0.7, 0.5]]],
  farm: [[['building_grain', 0, 0, 'stretch']], [['building_grain', 0, 0, 'stretch']], [['building_grain', 0, 0, 'stretch'], ['wheelbarrow', 0.8, 0.8, 0.5]]],
  market: [[['building_market', 0, 0, FIT]], [['building_market', 0, 0, FIT], ['crate_A_big', 0.85, 0.8, 0.35]], [['building_market', 0, 0, FIT], ['crate_A_big', 0.85, 0.8, 0.35], ['barrel', -0.85, 0.8, 0.3]]],
  tavern: [[['building_tavern', 0, 0, FIT]], [['building_tavern', 0, 0, FIT], ['barrel', 0.8, 0.75, 0.32]], [['building_tavern', 0, 0, FIT], ['barrel', 0.8, 0.75, 0.32], ['barrel', 0.6, 0.9, 0.3]]],
  herohall: [[['building_barracks', 0, 0, FIT]], [['building_barracks', 0, 0, FIT], ['flag_blue', 1.2, 1.2, 0.45, 0, 2.2]], [['building_barracks', 0, 0, FIT], ['flag_blue', 1.2, 1.2, 0.45, 0, 2.2], ['flag_blue', -1.2, 1.2, 0.45, 0, 2.2]]],
  barracks: [[['building_barracks', 0, 0, FIT]]],
  tree: [[['tree_single_A', 0, 0, 1.4]]],
  banner: [[['flag_blue', 0, 0, 0.45, 0, 2.4]]],
  trap: [[['crate_long_empty', 0, 0, 0.75]]],
  bombtrap: [[['barrel', 0, 0, 0.55]]],
  library: [[['building_church', 0, 0, FIT]], [['building_church', 0, 0, FIT], ['crate_B_small', 0.7, 0.75, 0.3]], [['building_church', 0, 0, FIT], ['crate_B_small', 0.7, 0.75, 0.3], ['sack', -0.7, 0.75, 0.3]]],
  training: [[['target', -0.4, -0.3, 0.8], ['weaponrack', 0.5, 0.3, 0.75], ['crate_A_big', -0.5, 0.6, 0.35]]],
  scribe: [[['crate_long_empty', 0, 0, 0.9], ['sack', 0.55, 0.45, 0.35]]],
  mosque: [[mosque]],
  fountain: [[fountain]],
  lantern: [[lantern]],
  bench: [[bench]],
  flowerbed: [[flowerbed]],
  tarpit: [[tarpit]],
};
// what goes up while a new building is being built, by how far along it is
const SITE = ['building_stage_A', 'building_stage_B', 'building_stage_C'];

/* --- built by hand --- */

function mat(THREE, ctx, color, extra = {}) {
  const key = `${color.join(',')}:${JSON.stringify(extra)}`;
  let m = ctx.mats.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color: rgb(THREE, color), roughness: 0.85, ...extra }); ctx.mats.set(key, m); }
  return m;
}
function solid(THREE, geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function mosque(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const wall = mat(THREE, ctx, P.stoneLight);
  const dome = mat(THREE, ctx, P.shell);
  const gold = mat(THREE, ctx, P.btnGold, { metalness: 0.4, roughness: 0.4 });
  const W = Math.min(ctx.w, ctx.h);
  g.add(solid(THREE, new THREE.BoxGeometry(W * 0.62, 0.9, W * 0.62), wall, 0, 0.45, 0.1));
  g.add(solid(THREE, new THREE.SphereGeometry(W * 0.26, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), dome, 0, 0.9, 0.1));
  g.add(solid(THREE, new THREE.SphereGeometry(0.07, 8, 6), gold, 0, 0.9 + W * 0.26 + 0.05, 0.1));
  // the minaret
  const mx = W * 0.36; const mz = -W * 0.3;
  g.add(solid(THREE, new THREE.CylinderGeometry(0.17, 0.2, 2.1, 10), wall, mx, 1.05, mz));
  g.add(solid(THREE, new THREE.CylinderGeometry(0.26, 0.26, 0.1, 10), wall, mx, 1.7, mz));
  g.add(solid(THREE, new THREE.ConeGeometry(0.2, 0.42, 10), dome, mx, 2.31, mz));
  // the door arch
  g.add(solid(THREE, new THREE.BoxGeometry(0.3, 0.5, 0.05), mat(THREE, ctx, P.woodDark), 0, 0.25, 0.1 + W * 0.31));
  return g;
}
function fountain(THREE, ctx) {
  const g = new THREE.Group();
  const stone = mat(THREE, ctx, ctx.P.stone);
  const water = mat(THREE, ctx, ctx.P.water, { roughness: 0.15 });
  const r = Math.min(ctx.w, ctx.h) * 0.42;
  g.add(solid(THREE, new THREE.CylinderGeometry(r, r * 1.05, 0.28, 20), stone, 0, 0.14, 0));
  g.add(solid(THREE, new THREE.CylinderGeometry(r * 0.86, r * 0.86, 0.05, 20), water, 0, 0.27, 0));
  g.add(solid(THREE, new THREE.CylinderGeometry(0.09, 0.12, 0.7, 8), stone, 0, 0.55, 0));
  g.add(solid(THREE, new THREE.CylinderGeometry(0.32, 0.2, 0.1, 12), stone, 0, 0.9, 0));
  return g;
}
function lantern(THREE, ctx) {
  const g = new THREE.Group();
  g.add(solid(THREE, new THREE.CylinderGeometry(0.04, 0.05, 1.1, 6), mat(THREE, ctx, ctx.P.woodDark), 0, 0.55, 0));
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.16), ctx.lampMat);
  lamp.position.set(0, 1.15, 0);
  g.add(lamp);
  g.userData.lamp = lamp;
  return g;
}
function bench(THREE, ctx) {
  const g = new THREE.Group();
  const wood = mat(THREE, ctx, ctx.P.wood);
  g.add(solid(THREE, new THREE.BoxGeometry(0.75, 0.06, 0.22), wood, 0, 0.22, 0));
  g.add(solid(THREE, new THREE.BoxGeometry(0.75, 0.2, 0.05), wood, 0, 0.36, -0.1));
  for (const x of [-0.3, 0.3]) g.add(solid(THREE, new THREE.BoxGeometry(0.05, 0.2, 0.2), wood, x, 0.1, 0));
  return g;
}
function flowerbed(THREE, ctx) {
  const g = new THREE.Group();
  g.add(solid(THREE, new THREE.BoxGeometry(0.82, 0.12, 0.82), mat(THREE, ctx, ctx.P.dirtDark), 0, 0.06, 0));
  const tones = [ctx.P.flower1, ctx.P.flower2, ctx.P.flower3];
  const geo = ctx.flowerGeo ?? (ctx.flowerGeo = new THREE.IcosahedronGeometry(0.09, 0));
  for (let i = 0; i < 9; i += 1) {
    const f = solid(THREE, geo, mat(THREE, ctx, tones[i % 3]), -0.27 + (i % 3) * 0.27, 0.2, -0.27 + Math.floor(i / 3) * 0.27);
    f.castShadow = false;
    g.add(f);
  }
  return g;
}
function tarpit(THREE, ctx) {
  const g = new THREE.Group();
  const r = Math.min(ctx.w, ctx.h) * 0.45;
  const pit = solid(THREE, new THREE.CylinderGeometry(r, r, 0.06, 20), mat(THREE, ctx, ctx.P.outline, { roughness: 0.2 }), 0, 0.03, 0);
  pit.castShadow = false;
  g.add(pit);
  return g;
}
function orb(THREE, ctx) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 10), new THREE.MeshStandardMaterial({ color: rgb(THREE, ctx.P.magic), emissive: rgb(THREE, ctx.P.magic), emissiveIntensity: 1.4, roughness: 0.3 }));
  m.position.set(0, ctx.top + 0.25, 0);
  m.userData.orb = true;
  return m;
}

/* ================================================================ layer == */

export function createBuildings(THREE, kit, root, valley, P) {
  const group = new THREE.Group();
  group.name = 'buildings';
  root.add(group);
  const ctx = { P, mats: new Map(), lampMat: new THREE.MeshStandardMaterial({ color: 0xffd28a, emissive: 0xffa040, emissiveIntensity: 0.2 }) };
  const boxes = new Map();
  const size = (key) => { if (!boxes.has(key)) { const b = kit.box(key); boxes.set(key, { x: b.max.x - b.min.x, y: b.max.y - b.min.y, z: b.max.z - b.min.z, cx: (b.max.x + b.min.x) / 2, cz: (b.max.z + b.min.z) / 2 }); } return boxes.get(key); };
  const objects = new Map();   // id -> { sig, obj, spin: [], orb }

  /** A building's look as an object sitting on its footprint's middle. */
  function build(type, level, max, w, h, site) {
    const obj = new THREE.Group();
    const spin = [];
    if (site !== null && site !== undefined && level < 1) {
      // a new building going up: the pack's build stages
      const key = SITE[Math.min(2, Math.floor(site * 3))];
      const s = size(key);
      const k = Math.min((w * 0.95) / s.x, (h * 0.95) / s.z);
      const m = kit.clone(key);
      m.scale.setScalar(k);
      m.position.set(-s.cx * k, 0, -s.cz * k);
      obj.add(m);
      return { obj, spin };
    }
    const looks = STAGES[type] ?? [[['building_home_A', 0, 0, FIT]]];
    const parts = looks[Math.min(looks.length, stageOf(level, max)) - 1];
    let top = 1;
    for (const part of parts) {
      if (typeof part === 'function') {
        const o = part(THREE, { ...ctx, w, h, top });
        obj.add(o);
        continue;
      }
      const [key, px, pz, want, turn = 0, tall = 1] = part;
      const s = size(key);
      let k;
      let sx = 1;
      let sz = 1;
      if (want === FIT) k = Math.min((w * 0.86) / s.x, (h * 0.86) / s.z);
      else if (want === 'stretch') { k = 1; sx = (w * 0.98) / s.x; sz = (h * 0.98) / s.z; }
      else k = want / Math.max(s.x, s.z);
      const m = kit.clone(key);
      m.scale.set(k * sx, k * tall, k * sz);
      m.rotation.y = (turn * Math.PI) / 2;
      // the model's middle on the spot asked for
      const cx = s.cx * k * sx; const cz = s.cz * k * sz;
      const c = Math.cos(m.rotation.y); const sn = Math.sin(m.rotation.y);
      m.position.set(px - (cx * c + cz * sn), 0, pz - (-cx * sn + cz * c));
      obj.add(m);
      if (want === FIT) top = Math.max(top, s.y * k);
      m.traverse((o) => { if (/fan|saw|wheel/.test(o.name)) spin.push(o); });
    }
    // upgrading: scaffolding round it
    if (site !== null && site !== undefined) {
      const key = 'building_scaffolding';
      const s = size(key);
      const k = Math.min((w * 1.0) / s.x, (h * 1.0) / s.z);
      const m = kit.clone(key);
      m.scale.set(k, k * Math.max(1, top / (s.y * k) * 0.7), k);
      m.position.set(-s.cx * k, 0, -s.cz * k);
      obj.add(m);
    }
    return { obj, spin, top };
  }

  /* --- walls and paths: instanced --- */
  const wallSets = {
    wood: instanced(THREE, kit, 'fence_wood_straight', 600),
    stone: instanced(THREE, kit, 'wall_straight', 600),
  };
  for (const s of Object.values(wallSets)) group.add(s.group);
  const pathMat = new THREE.MeshStandardMaterial({ color: rgb(THREE, P.stoneLight), roughness: 0.95 });
  const pathMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.92, 0.05, 0.92), pathMat, 800);
  pathMesh.receiveShadow = true;
  pathMesh.count = 0;
  group.add(pathMesh);
  let wallSig = '';
  const wood = size('fence_wood_straight');
  const stone = size('wall_straight');

  function layWalls(walls, paths) {
    // a segment from each wall tile to its east and south neighbours, and a short stub for one standing alone
    const at = new Map(walls.map((w) => [`${w.x},${w.y}`, w]));
    const counts = { wood: 0, stone: 0 };
    const put = (kind, x, z, rot, len) => {
      const set = wallSets[kind];
      const s = kind === 'wood' ? wood : stone;
      // the fence's rails run along z in its model, the stone wall's along x
      const along = kind === 'wood' ? s.z : s.x;
      const k = len / along;
      const r = kind === 'wood' ? rot + Math.PI / 2 : rot;
      const yScale = kind === 'wood' ? 1.5 : 0.75;
      // the model's own middle (the fence stands off it) lands on the segment's middle
      const c = Math.cos(r); const sn = Math.sin(r);
      const mx = (s.cx * c + s.cz * sn) * k;
      const mz = (-s.cx * sn + s.cz * c) * k;
      set.place(counts[kind], x - mx, 0, z - mz, r, k, null, k * yScale);
      counts[kind] += 1;
    };
    for (const w of walls) {
      const kind = w.level >= 3 ? 'stone' : 'wood';
      let joined = false;
      for (const [dx, dy, rot] of [[1, 0, 0], [0, 1, Math.PI / 2]]) {
        const n = at.get(`${w.x + dx},${w.y + dy}`);
        if (!n) continue;
        joined = true;
        const k2 = (n.level >= 3 ? 'stone' : 'wood') === kind ? kind : 'wood';
        put(k2, w.x + 0.5 + dx * 0.5, w.y + 0.5 + dy * 0.5, -rot, 1.04);
      }
      const west = at.get(`${w.x - 1},${w.y}`);
      const north = at.get(`${w.x},${w.y - 1}`);
      if (!joined && !west && !north) put(kind, w.x + 0.5, w.y + 0.5, 0, 0.7);
    }
    wallSets.wood.count = counts.wood;
    wallSets.stone.count = counts.stone;
    wallSets.wood.done();
    wallSets.stone.done();
    const m4 = new THREE.Matrix4();
    paths.forEach((p, i) => { m4.makeTranslation(p.x + 0.5, 0.025, p.y + 0.5); pathMesh.setMatrixAt(i, m4); });
    pathMesh.count = paths.length;
    pathMesh.instanceMatrix.needsUpdate = true;
    pathMesh.computeBoundingSphere();
  }

  /* --- ghosts --- */
  const ghostOk = new THREE.MeshBasicMaterial({ color: 0x5fd36a, transparent: true, opacity: 0.55, depthWrite: false });
  const ghostBad = new THREE.MeshBasicMaterial({ color: 0xff5a48, transparent: true, opacity: 0.55, depthWrite: false });
  const ghostPad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const ghosts = new Map();   // `${type}:${stage}:${w}x${h}` -> template
  const live = new Map();     // an edit's item -> { key, valid, obj }: kept while it's dragged about

  function ghostOf(type, level, max, w, h) {
    const key = `${type}:${stageOf(level, max)}:${w}x${h}`;
    if (!ghosts.has(key)) {
      const { obj } = build(type, level, max, w, h, null);
      obj.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
      ghosts.set(key, obj);
    }
    return ghosts.get(key);
  }

  /* --- marks: ranges and selection rings --- */
  const ringGeo = new THREE.RingGeometry(0.965, 1, 72).rotateX(-Math.PI / 2);
  const discGeo = new THREE.CircleGeometry(1, 72).rotateX(-Math.PI / 2);
  const ringMats = new Map();
  const ringMat = (colour, a) => {
    const key = `${colour}:${a}`;
    if (!ringMats.has(key)) ringMats.set(key, new THREE.MeshBasicMaterial({ color: rgb(THREE, P[colour] ?? P.btnGold), transparent: true, opacity: a, depthWrite: false }));
    return ringMats.get(key);
  };
  const marks = new THREE.Group();
  marks.renderOrder = 4;
  group.add(marks);
  const selGeo = (() => {
    const s = new THREE.Shape();
    const r = 0.18;
    s.moveTo(-0.5 + r, -0.5); s.lineTo(0.5 - r, -0.5); s.quadraticCurveTo(0.5, -0.5, 0.5, -0.5 + r);
    s.lineTo(0.5, 0.5 - r); s.quadraticCurveTo(0.5, 0.5, 0.5 - r, 0.5); s.lineTo(-0.5 + r, 0.5);
    s.quadraticCurveTo(-0.5, 0.5, -0.5, 0.5 - r); s.lineTo(-0.5, -0.5 + r); s.quadraticCurveTo(-0.5, -0.5, -0.5 + r, -0.5);
    const hole = new THREE.Path();
    const q = 0.44;
    hole.moveTo(-q, -q); hole.lineTo(q, -q); hole.lineTo(q, q); hole.lineTo(-q, q); hole.lineTo(-q, -q);
    s.holes.push(hole);
    return new THREE.ShapeGeometry(s, 4).rotateX(-Math.PI / 2);
  })();
  const pads = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: rgb(THREE, P.dirt), transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 300);
  pads.receiveShadow = true;
  pads.count = 0;
  group.add(pads);

  const marksPool = [];
  function mark(geo, material, x, z, sx, sz, y = 0.04) {
    let m = marksPool.find((o) => !o.visible);
    if (!m) { m = new THREE.Mesh(geo, material); m.renderOrder = 4; marks.add(m); marksPool.push(m); }
    m.geometry = geo;
    m.material = material;
    m.position.set(x, y, z);
    m.scale.set(sx, 1, sz);
    m.visible = true;
    return m;
  }

  /* --- at night: a warm glow at lit doors and windows --- */
  const LIT = new Set(['house', 'tavern', 'bakery', 'market', 'blacksmith', 'townhall', 'library', 'mosque', 'herohall', 'guardpost', 'builderhut', 'lantern', 'scribe']);
  const glowTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffa84a, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 });
  const glows = [];
  const glowAt = (i, x, y, z, s) => {
    let sp = glows[i];
    if (!sp) { sp = new THREE.Sprite(glowMat); sp.renderOrder = 6; group.add(sp); glows.push(sp); }
    sp.position.set(x, y, z);
    sp.scale.set(s, s, 1);
    sp.visible = true;
    return sp;
  };

  const m4 = new THREE.Matrix4();
  const def = (f, type) => f.data.defs.get(type);

  function update(f) {
    const { data, now, t } = f;
    const attack = data.mode === 'attack';
    const seen = new Set();
    const walls = [];
    const paths = [];
    let padN = 0;
    for (const b of data.buildings) {
      const d = def(f, b.type);
      if (!d || !f.visible(b)) continue;
      if (f.moved(b.id)) continue;
      const level = attack ? b.level : levelNow(b, now);
      if (b.type === 'wall') { walls.push({ x: b.x, y: b.y, level }); continue; }
      if (b.type === 'path') { paths.push({ x: b.x, y: b.y }); continue; }
      seen.add(b.id);
      const building = !attack && isBuilding(b, now);
      const total = building ? (data.levels.get(`${b.type}:${b.upgrading_to}`)?.build_seconds ?? 0) : 0;
      const site = building ? (buildProgress(b, total, now) ?? 0) : null;
      const sig = `${b.type}:${stageOf(level, d.max_level)}:${level < 1 ? Math.floor((site ?? 0) * 3) : ''}:${site !== null}:${d.width}x${d.height}`;
      let e = objects.get(b.id);
      if (!e || e.sig !== sig) {
        if (e) group.remove(e.obj);
        const made = build(b.type, level, d.max_level, d.width, d.height, site);
        e = { sig, obj: made.obj, spin: made.spin };
        group.add(e.obj);
        objects.set(b.id, e);
      }
      e.obj.position.set(b.x + d.width / 2, 0, b.y + d.height / 2);
      // a tapped building bounces on its foot
      const sq = f.life?.squash?.(b.id);
      e.obj.scale.set(sq ? sq.sx : 1, sq ? sq.sy : 1, sq ? sq.sx : 1);
      for (const o of e.spin) o.rotation.z = t * (/saw/.test(o.name) ? 6 : 1.2);
      // the ground it stands on
      if (padN < pads.instanceMatrix.count && !['tree', 'banner', 'lantern', 'flowerbed', 'trap', 'bombtrap', 'tarpit', 'farm'].includes(b.type)) {
        m4.makeScale(d.width + 0.3, 1, d.height + 0.3);
        m4.setPosition(b.x + d.width / 2, 0.012, b.y + d.height / 2);
        pads.setMatrixAt(padN, m4);
        padN += 1;
      }
    }
    pads.count = padN;
    // lit windows: only once the light's going
    let gi = 0;
    if (f.night > 0.05) {
      // warm lamplight at doors and windows: it's what makes a bright night read as night
      glowMat.opacity = Math.min(1, f.night * 1.4) * 0.95;
      for (const b of data.buildings) {
        if (!LIT.has(b.type) || !objects.has(b.id)) continue;
        const d = def(f, b.type);
        const lamp = b.type === 'lantern';
        glowAt(gi, b.x + d.width / 2, lamp ? 1.2 : 0.6, b.y + d.height - (lamp ? 0.5 : 0.1), lamp ? 2.2 : 1.6 + d.width * 0.5);
        gi += 1;
      }
    }
    for (let i = gi; i < glows.length; i += 1) glows[i].visible = false;
    pads.instanceMatrix.needsUpdate = true;
    for (const [id, e] of objects) if (!seen.has(id)) { group.remove(e.obj); objects.delete(id); }
    ctx.lampMat.emissiveIntensity = 0.2 + f.night * 2.2;

    // walls and paths, ghosts included
    if (f.edit) for (const it of f.edit.items) { if (it.type === 'wall') walls.push({ x: it.x, y: it.y, level: 1 }); else if (it.type === 'path') paths.push({ x: it.x, y: it.y }); }
    const sig = walls.map((w) => `${w.x},${w.y},${w.level >= 3 ? 1 : 0}`).join(';') + '|' + paths.map((p) => `${p.x},${p.y}`).join(';');
    if (sig !== wallSig) { wallSig = sig; layWalls(walls, paths); }

    // ghosts of what's being placed or moved: one copy per item, kept while it's dragged about
    for (const m of marksPool) m.visible = false;
    const current = new Set(f.edit ? f.edit.items : []);
    for (const [it, g] of live) if (!current.has(it)) { group.remove(g.obj); live.delete(it); }
    if (f.edit) {
      for (const it of f.edit.items) {
        const d = def(f, it.type);
        if (!d) continue;
        // the footprint, green or red, and the building see-through over it
        mark(ghostPad, it.valid ? ghostOk : ghostBad, it.x + d.width / 2, it.y + d.height / 2, d.width, d.height, 0.05);
        if (it.type === 'wall' || it.type === 'path') continue;
        const real = it.id ? data.buildings.find((b) => b.id === it.id) : null;
        const level = real ? levelNow(real, now) : 1;
        const key = `${it.type}:${stageOf(level, d.max_level)}`;
        let g = live.get(it);
        if (!g || g.key !== key) {
          if (g) group.remove(g.obj);
          g = { key, valid: null, obj: ghostOf(it.type, level, d.max_level, d.width, d.height).clone(true) };
          group.add(g.obj);
          live.set(it, g);
        }
        if (g.valid !== it.valid) {
          g.valid = it.valid;
          g.obj.traverse((o) => { if (o.isMesh) o.material = it.valid ? ghostOk : ghostBad; });
        }
        g.obj.position.set(it.x + d.width / 2, 0.15, it.y + d.height / 2);
      }
    }

    // ranges: every defence's (Ranges), the selected one's, a ghost's
    const ranges = [];
    for (const b of data.buildings) {
      const d = def(f, b.type);
      if (!d || !f.visible(b) || f.moved(b.id)) continue;
      const strong = b.id === f.selectedId || f.selection.has(b.id);
      if (!f.rangesAll && !strong) continue;
      if (f.selection.size > 1 && !f.rangesAll) continue;
      const spec = rangeOf(b.type, attack ? b.level : levelNow(b, now), Math.max(d.width, d.height) / 2);
      if (spec) ranges.push([b.x + d.width / 2, b.y + d.height / 2, spec, strong]);
    }
    if (f.edit && (f.edit.items.length <= 6 || f.rangesAll)) {
      for (const it of f.edit.items) {
        const d = def(f, it.type);
        const spec = d && rangeOf(it.type, 1, Math.max(d.width, d.height) / 2);
        if (spec) ranges.push([it.x + d.width / 2, it.y + d.height / 2, spec, true]);
      }
    }
    for (const [x, z, spec, strong] of ranges) {
      mark(discGeo, ringMat(spec.colour, strong ? 0.13 : 0.07), x, z, spec.r, spec.r, 0.03);
      mark(ringGeo, ringMat(spec.colour, strong ? 0.95 : 0.6), x, z, spec.r, spec.r, 0.04);
      if (spec.outer) mark(ringGeo, ringMat(spec.colour, 0.45), x, z, spec.outer, spec.outer, 0.04);
    }
    // a gold ring round each selected building
    const pulse = 0.65 + Math.sin(t * 4) * 0.25;
    const gold = ringMat('btnGold', Math.round(pulse * 10) / 10);
    for (const b of data.buildings) {
      if (!(f.selection.has(b.id) || b.id === f.selectedId) || f.moved(b.id)) continue;
      const d = def(f, b.type);
      if (!d) continue;
      mark(selGeo, gold, b.x + d.width / 2, b.y + d.height / 2, d.width + 0.5, d.height + 0.5, 0.05);
    }
  }

  return {
    update,
    /** How tall a building stands (tiles), for overlays over it. */
    topOf(id) { const e = objects.get(id); if (!e) return 1; const box = new THREE.Box3().setFromObject(e.obj); return box.max.y; },
  };
}

export { HIDDEN_FROM_SCOUTS };
