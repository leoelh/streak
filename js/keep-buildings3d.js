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

import { HIDDEN_FROM_SCOUTS, levelNow, isBuilding, buildProgress } from './keep-data.js?v=111';
import { rangeOf } from './keep-ranges.js?v=111';
import { instanced } from './keep-world3d.js?v=111';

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
let flatShared = null;
const flatGeo = () => flatShared;   // set in createBuildings (needs THREE)
const ROOF = /_top_/;   // a kit tower's roof: its own node
const STAGES = {
  // The town hall: the biggest thing in the keep, and one look per level (not
  // per third): a little bigger and taller each time, turrets, then curtain
  // walls, then great roofed towers, and more and grander flags. `main` marks
  // the keep itself (flags with y: 'top' fly from its roof).
  townhall: [
    [{ key: 'building_castle', z: -0.1, size: 3.0, tall: 0.9, main: true }, banner(0, -0.1, 'btnRed', 'top', 0.9)],
    [{ key: 'building_castle', z: -0.15, size: 3.15, tall: 0.98, main: true },
      ['building_tower_A', -1.55, 1.45, 0.95], ['building_tower_A', 1.55, 1.45, 0.95],
      banner(0, -0.15, 'btnRed', 'top', 1), banner(-1.55, 1.45, 'btnBlue', 'turret', 0.8), banner(1.55, 1.45, 'btnBlue', 'turret', 0.8)],
    [{ key: 'building_castle', z: -0.2, size: 3.3, tall: 1.05, main: true },
      ['building_tower_B', -1.6, 1.5, 1], ['building_tower_B', 1.6, 1.5, 1], ['building_tower_A', -1.6, -1.6, 0.85], ['building_tower_A', 1.6, -1.6, 0.85],
      banner(0, -0.2, 'btnRed', 'top', 1.1), banner(-1.6, 1.5, 'btnBlue', 'turret', 0.85), banner(1.6, 1.5, 'btnBlue', 'turret', 0.85)],
    [{ key: 'building_castle', z: -0.2, size: 3.4, tall: 1.12, main: true },
      ['building_tower_B', -1.62, 1.55, 1.05], ['building_tower_B', 1.62, 1.55, 1.05], ['building_tower_B', -1.62, -1.62, 0.95], ['building_tower_B', 1.62, -1.62, 0.95],
      banner(0, -0.2, 'btnGold', 'top', 1.2), banner(-1.62, 1.55, 'btnRed', 'turret', 0.9), banner(1.62, 1.55, 'btnRed', 'turret', 0.9),
      banner(-1.62, -1.62, 'btnBlue', 'turret', 0.8), banner(1.62, -1.62, 'btnBlue', 'turret', 0.8)],
    [{ key: 'building_castle', z: -0.25, size: 3.55, tall: 1.22, main: true },
      { key: 'building_tower_B', x: -1.65, z: 1.6, size: 1.12, tall: 1.15 }, { key: 'building_tower_B', x: 1.65, z: 1.6, size: 1.12, tall: 1.15 },
      { key: 'building_tower_B', x: -1.65, z: -1.65, size: 1.02, tall: 1.1 }, { key: 'building_tower_B', x: 1.65, z: -1.65, size: 1.02, tall: 1.1 },
      { key: 'building_tower_A', x: -1.85, z: 0, size: 0.75, tall: 0.95 }, { key: 'building_tower_A', x: 1.85, z: 0, size: 0.75, tall: 0.95 },
      banner(0, -0.25, 'btnGold', 'top', 1.35), banner(-1.65, 1.6, 'btnGold', 'turret', 1), banner(1.65, 1.6, 'btnGold', 'turret', 1),
      banner(-1.65, -1.65, 'btnRed', 'turret', 0.85), banner(1.65, -1.65, 'btnRed', 'turret', 0.85)],
  ],
  goldmine: [
    [['building_mine', 0, -0.15, FIT], mineCart],
    [['building_mine', 0, -0.15, FIT], mineCart, ['resource_stone', -0.75, 0.72, 0.5]],
    [['building_mine', 0, -0.15, FIT], mineCart, ['resource_stone', -0.75, 0.72, 0.5], ['bucket_empty', 0.82, -0.2, 0.25]],
  ],
  vault: [[strongroom], [strongroom], [strongroom]],
  // a guard camp: striped army tents, a weapon rack, shields, a brazier, a bench; a palisade corner at the top stage
  guardpost: [[guardCamp], [guardCamp], [guardCamp, banner(-0.82, 0.78, 'btnRed', null, 0.8)]],
  // The defences are the only towers. Their roofs are left off (`hide`), so
  // whoever defends stands on top in plain view: `perch` marks the part they
  // stand on (keep-village3d.js puts them there).
  archer: [
    [{ key: 'building_tower_A', size: FIT, tall: 0.78, hide: ROOF, perch: true }],
    [{ key: 'building_tower_A', size: FIT, tall: 0.9, hide: ROOF, perch: true }, ['bucket_arrows', 0.72, 0.72, 0.32]],
    [{ key: 'building_tower_A', size: FIT, tall: 1, hide: ROOF, perch: true }, ['bucket_arrows', 0.72, 0.72, 0.32], banner(-0.78, 0.72, 'btnBlue', null, 0.85)],
  ],
  crossbow: [
    [{ key: 'building_tower_B_red', size: FIT, tall: 0.66, hide: ROOF, perch: true }, ['crate_long_A', 0.75, 0.75, 0.45, 1]],
    [{ key: 'building_tower_B_red', size: FIT, tall: 0.74, hide: ROOF, perch: true }, ['crate_long_A', 0.75, 0.75, 0.45, 1], banner(-0.78, 0.72, 'btnRed', null, 0.85)],
    [{ key: 'building_tower_B_red', size: FIT, tall: 0.82, hide: ROOF, perch: true }, ['crate_long_A', 0.75, 0.75, 0.45, 1], banner(-0.78, 0.72, 'btnRed', null, 0.85), banner(0.78, -0.72, 'btnRed', null, 0.85)],
  ],
  watchtower: [[lookout], [lookout], [lookout]],
  magetower: [
    [{ key: 'building_tower_B_green', size: FIT, tall: 0.85, hide: ROOF, perch: true }, orb],
    [{ key: 'building_tower_B_green', size: FIT, tall: 0.95, hide: ROOF, perch: true }, orb],
    [{ key: 'building_tower_B_green', size: FIT, tall: 1.05, hide: ROOF, perch: true }, orb, banner(-0.78, 0.72, 'btnGreen', null, 0.85)],
  ],
  cannon: [[cannon], [cannon], [cannon, ['resource_stone', 0.8, 0.8, 0.45]]],
  // cottages in four colours, picked per house ({c}: the building's own colour)
  house: [
    [['building_home_A{c}', 0, 0, FIT]],
    [['building_home_B{c}', 0, 0, FIT], ['barrel', 0.78, 0.72, 0.28]],
    [['building_home_B{c}', -0.12, -0.12, 1.55], ['building_well_red', 0.68, 0.66, 0.55], ['crate_B_small', -0.78, 0.78, 0.28]],
  ],
  bakery: [
    [['building_home_A_yellow', -0.3, -0.28, 1.3], oven],
    [['building_home_A_yellow', -0.3, -0.28, 1.35], oven, ['sack', -0.75, 0.75, 0.32]],
    [['building_home_A_yellow', -0.3, -0.28, 1.4], oven, ['sack', -0.75, 0.75, 0.32], ['sack', -0.55, 0.85, 0.28], ['crate_open', 0.1, 0.85, 0.3]],
  ],
  blacksmith: [
    [['building_blacksmith_red', 0, -0.15, 1.75], anvil],
    [['building_blacksmith_red', 0, -0.15, 1.8], anvil, ['barrel', -0.8, 0.75, 0.28]],
    [['building_blacksmith_red', 0, -0.15, 1.85], anvil, ['barrel', -0.8, 0.75, 0.28], ['weaponrack', -0.45, 0.85, 0.5]],
  ],
  builderhut: [
    [['building_lumbermill', 0, 0, FIT]],
    [['building_lumbermill', 0, 0, FIT], ['resource_lumber', 0.7, 0.75, 0.55]],
    [['building_lumbermill', 0, 0, FIT], ['resource_lumber', 0.7, 0.75, 0.55], ['ladder', -0.8, 0.7, 0.5]],
  ],
  farm: [[field], [field, scarecrow], [field, scarecrow, ['building_windmill_yellow', -0.6, -0.58, 0.95]]],
  // the kit's market at the back, and stalls with striped awnings and goods in front
  market: [
    [['building_market', -0.15, -0.3, 1.45], stall(0.45, 0.5, 'btnRed', 'fruit')],
    [['building_market', -0.15, -0.3, 1.45], stall(0.45, 0.5, 'btnRed', 'fruit'), stall(-0.5, 0.55, 'btnBlue', 'bread')],
    [['building_market', -0.15, -0.3, 1.45], stall(0.45, 0.5, 'btnRed', 'fruit'), stall(-0.5, 0.55, 'btnBlue', 'bread'), stall(0.72, -0.55, 'btnGreen', 'cloth'), banner(-0.85, -0.85, 'btnGold', null, 0.8)],
  ],
  tavern: [
    [['building_tavern_green', 0, -0.1, FIT]],
    [['building_tavern_green', 0, -0.1, FIT], ['barrel', 0.8, 0.75, 0.32]],
    [['building_tavern_green', 0.2, -0.15, 1.6], stable, ['barrel', 0.8, 0.75, 0.32]],
  ],
  herohall: [
    [['building_barracks_red', 0, 0, FIT]],
    [['building_barracks_red', 0, 0, FIT], banner(1.2, 1.2, 'btnRed', null, 0.85)],
    [['building_barracks_red', 0, 0, FIT], banner(1.2, 1.2, 'btnRed', null, 0.85), banner(-1.2, 1.2, 'btnRed', null, 0.85)],
  ],
  barracks: [[['building_barracks_red', 0, 0, FIT]]],
  tree: [[['tree_single_A', 0, 0, 1.4]]],
  banner: [[banner(-0.15, 0, 'btnBlue', null, 1.3)]],
  trap: [[['crate_long_empty', 0, 0, 0.75]]],
  bombtrap: [[['barrel', 0, 0, 0.55]]],
  library: [[library]],
  training: [[['building_archeryrange_red', 0, 0, FIT]]],
  scribe: [[desk]],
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
/** The watchtower: a tall wooden lookout on four legs, a railed platform, a ladder and a pennant. */
function lookout(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const wood = mat(THREE, ctx, P.wood);
  const dark = mat(THREE, ctx, P.woodDark);
  const stage = ctx.stage;
  const H = 1.55 + stage * 0.2;          // the platform's height grows with the stage (kept low: it stands in front of what's behind it)
  const W = Math.min(ctx.w, ctx.h) * 0.62;
  const legGeo = ctx.geo('lookoutLeg', () => new THREE.CylinderGeometry(0.07, 0.09, 1, 6));
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const leg = solid(THREE, legGeo, dark, sx * W * 0.46, H / 2, sz * W * 0.46);
    leg.scale.y = H;
    leg.rotation.z = -sx * 0.06;
    leg.rotation.x = sz * 0.06;
    g.add(leg);
  }
  // cross braces
  for (const sz of [-1, 1]) {
    const brace = solid(THREE, ctx.geo('lookoutBrace', () => new THREE.BoxGeometry(1, 0.06, 0.06)), wood, 0, H * 0.45, sz * W * 0.46);
    brace.scale.x = W * 1.25;
    brace.rotation.z = 0.7;
    g.add(brace);
  }
  const deck = solid(THREE, ctx.geo('lookoutDeck', () => new THREE.BoxGeometry(1, 0.1, 1)), wood, 0, H, 0);
  deck.scale.set(W * 1.15, 1, W * 1.15);
  g.add(deck);
  // the railing round the deck
  const railGeo = ctx.geo('lookoutRail', () => new THREE.BoxGeometry(1, 0.05, 0.05));
  for (const [x, z, r] of [[0, -1, 0], [0, 1, 0], [-1, 0, 1], [1, 0, 1]]) {
    const rail = solid(THREE, railGeo, dark, x * W * 0.56, H + 0.32, z * W * 0.56);
    rail.scale.x = W * 1.12;
    rail.rotation.y = r * Math.PI / 2;
    g.add(rail);
  }
  const postGeo = ctx.geo('lookoutPost', () => new THREE.BoxGeometry(0.06, 0.36, 0.06));
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(solid(THREE, postGeo, dark, sx * W * 0.56, H + 0.18, sz * W * 0.56));
  // a pennant on a pole at the back corner
  const pole = solid(THREE, ctx.geo('lookoutPole', () => new THREE.CylinderGeometry(0.025, 0.025, 1.2, 5)), dark, -W * 0.56, H + 0.6, -W * 0.56);
  g.add(pole);
  const flag = solid(THREE, ctx.geo('lookoutFlag', () => new THREE.BoxGeometry(0.34, 0.2, 0.02)), mat(THREE, ctx, P.btnGold), -W * 0.56 + 0.18, H + 1.05, -W * 0.56);
  g.add(flag);
  g.userData.flag = flag;
  // the ladder up the front
  if (ctx.kit.has('ladder')) {
    const l = ctx.kit.clone('ladder');
    const b = ctx.kit.box('ladder');
    const k = H / Math.max(0.01, b.max.y - b.min.y);
    l.scale.setScalar(k);
    l.position.set(W * 0.15, 0, W * 0.62);
    l.rotation.x = -0.12;
    g.add(l);
  }
  g.userData.perch = H + 0.05;
  return g;
}

/**
 * The cannon: a low round stone bastion with a gun on a wooden carriage on
 * top. The carriage turns (userData.turret, a yaw) and the barrel kicks back
 * when it fires (userData.barrel, slid along its length).
 */
function cannon(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const stage = ctx.stage;
  const W = Math.min(ctx.w, ctx.h);
  // the bastion: the kit's tower base, cut down low
  let top = 0.45;
  if (ctx.kit.has('building_tower_base')) {
    const b = ctx.kit.box('building_tower_base');
    const sx = (W * 0.86) / (b.max.x - b.min.x);
    const sz = (W * 0.86) / (b.max.z - b.min.z);
    const k = Math.min(sx, sz);
    const sy = (0.32 + stage * 0.07) / (b.max.y - b.min.y);
    const base = ctx.kit.clone('building_tower_base');
    base.scale.set(k, sy, k);
    base.position.set(-(b.max.x + b.min.x) / 2 * k, 0, -(b.max.z + b.min.z) / 2 * k);
    g.add(base);
    top = (b.max.y - b.min.y) * sy;
  }
  const iron = mat(THREE, ctx, P.outline, { metalness: 0.5, roughness: 0.45 });
  const brass = mat(THREE, ctx, P.btnGold, { metalness: 0.6, roughness: 0.35 });
  const wood = mat(THREE, ctx, P.wood);
  const dark = mat(THREE, ctx, P.woodDark);
  const turret = new THREE.Group();
  turret.position.set(0, top, 0);
  g.add(turret);
  const size = 0.85 + stage * 0.12;
  // the carriage: cheeks and wheels
  const cheekGeo = ctx.geo('cannonCheek', () => new THREE.BoxGeometry(0.09, 0.3, 0.72));
  for (const sx of [-1, 1]) turret.add(solid(THREE, cheekGeo, wood, sx * 0.2 * size, 0.2 * size, 0));
  const wheelGeo = ctx.geo('cannonWheel', () => new THREE.CylinderGeometry(0.17, 0.17, 0.07, 10).rotateZ(Math.PI / 2));
  for (const sx of [-1, 1]) for (const sz of [-0.22, 0.24]) {
    const w = solid(THREE, wheelGeo, dark, sx * 0.27 * size, 0.17 * size, sz * size);
    w.scale.setScalar(size);
    turret.add(w);
  }
  // the barrel, pointing along +z, on a pivot that kicks back
  const barrel = new THREE.Group();
  barrel.position.set(0, 0.36 * size, 0);
  barrel.rotation.x = -0.12;
  turret.add(barrel);
  const tubeGeo = ctx.geo('cannonTube', () => new THREE.CylinderGeometry(0.1, 0.15, 0.95, 12).rotateX(Math.PI / 2));
  const tube = solid(THREE, tubeGeo, iron, 0, 0, 0.18);
  tube.scale.setScalar(size);
  barrel.add(tube);
  const ringGeo = ctx.geo('cannonRing', () => new THREE.TorusGeometry(0.12, 0.03, 6, 14));
  for (const [z, r] of [[0.62, 1], [0.05, 1.25], [-0.2, 1.35]]) {
    const ring = solid(THREE, ringGeo, stage >= 3 ? brass : iron, 0, 0, z * size);
    ring.scale.set(size * r, size * r, size);
    barrel.add(ring);
  }
  const knob = solid(THREE, ctx.geo('cannonKnob', () => new THREE.SphereGeometry(0.1, 10, 8)), iron, 0, 0, -0.32 * size);
  knob.scale.setScalar(size);
  barrel.add(knob);
  // a few balls stacked by it
  const ballGeo = ctx.geo('cannonBall', () => new THREE.SphereGeometry(0.08, 10, 8));
  for (const [x, y, z] of [[0.55, 0.08, 0.5], [0.71, 0.08, 0.5], [0.63, 0.08, 0.36], [0.63, 0.21, 0.45]]) g.add(solid(THREE, ballGeo, iron, x * W * 0.5, top + y, z * W * 0.5));
  g.userData.turret = turret;
  g.userData.barrel = barrel;
  g.userData.muzzle = 0.75 * size;
  return g;
}

/* --- the village's own pieces, built by hand --- */

/** A pyramid roof over w × d (tiles), `h` high. */
const roofGeo = (THREE, ctx) => ctx.geo('pyramid', () => new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4));

/**
 * The vault: a stone treasury that fills its plot. Corner pillars, a red
 * hipped roof with a gold ridge and a gold coin on its gable, an arched iron
 * door studded with gold between two gold banners; in front, open chests of
 * gold, gold piles and stacked bars, more by stage.
 */
function strongroom(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const W = Math.min(ctx.w, ctx.h);
  const st = ctx.stage;
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const stone = mat(THREE, ctx, P.stone);
  const stoneLight = mat(THREE, ctx, P.stoneLight);
  const roofM = mat(THREE, ctx, P.roofDark, { flatShading: true });
  const iron = mat(THREE, ctx, P.outline, { metalness: 0.5, roughness: 0.5 });
  const gold = mat(THREE, ctx, P.btnGold, { metalness: 0.7, roughness: 0.3, emissive: rgb(THREE, P.btnGold), emissiveIntensity: 0.12 });
  const wood = mat(THREE, ctx, P.woodDark);
  const bw = W * 0.74; const bd = W * 0.5; const bh = 0.95 + st * 0.12; const z0 = -W * 0.14;
  const plinth = solid(THREE, box, stoneLight, 0, 0.07, z0); plinth.scale.set(bw + 0.14, 0.14, bd + 0.14); g.add(plinth);
  const body = solid(THREE, box, stone, 0, bh / 2 + 0.1, z0); body.scale.set(bw, bh, bd); g.add(body);
  // pillars at the corners, capped
  const pillar = ctx.geo('vaultPillar', () => new THREE.CylinderGeometry(0.09, 0.1, 1, 8));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const p = solid(THREE, pillar, stoneLight, sx * bw / 2, (bh + 0.1) / 2, z0 + sz * bd / 2); p.scale.y = bh + 0.1; g.add(p);
    const cap = solid(THREE, box, stoneLight, sx * bw / 2, bh + 0.14, z0 + sz * bd / 2); cap.scale.set(0.24, 0.08, 0.24); g.add(cap);
  }
  // the hipped roof with a gold ridge, and a gold coin on the front
  const roof = solid(THREE, roofGeo(THREE, ctx), roofM, 0, bh + 0.42, z0); roof.scale.set(bw + 0.2, 0.62, bd + 0.2); g.add(roof);
  const ridge = solid(THREE, box, gold, 0, bh + 0.74, z0); ridge.scale.set(0.08, 0.06, 0.08); g.add(ridge);
  const coin = solid(THREE, ctx.geo('vaultCoin', () => new THREE.CylinderGeometry(0.16, 0.16, 0.04, 16).rotateX(Math.PI / 2)), gold, 0, bh - 0.12, z0 + bd / 2 + 0.03);
  g.add(coin);
  const trim = solid(THREE, box, gold, 0, bh + 0.08, z0); trim.scale.set(bw + 0.06, 0.06, bd + 0.06); g.add(trim);
  // the arched iron door, studded
  const door = solid(THREE, box, iron, 0, 0.42, z0 + bd / 2 + 0.01); door.scale.set(0.36, 0.62, 0.05); g.add(door);
  const arch = solid(THREE, ctx.geo('vaultArch', () => new THREE.CylinderGeometry(0.18, 0.18, 0.05, 12, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2)), iron, 0, 0.73, z0 + bd / 2 + 0.01);
  g.add(arch);
  const stud = ctx.geo('stud', () => new THREE.SphereGeometry(0.022, 6, 4));
  for (const y of [0.22, 0.42, 0.62]) for (const x of [-0.12, 0, 0.12]) g.add(solid(THREE, stud, gold, x, y, z0 + bd / 2 + 0.04));
  // gold banners either side of the door
  for (const sx of [-1, 1]) g.add(banner(sx * 0.42 - 0.1, z0 + bd / 2 + 0.16, 'btnGold', null, 0.6)(THREE, ctx));   // kept inside the plot (the cloth hangs to +x)
  // in front: chests of gold, piles and bars
  const chest = (x, z, turn) => {
    const c = new THREE.Group();
    const b = solid(THREE, box, wood, 0, 0.1, 0); b.scale.set(0.34, 0.2, 0.22); c.add(b);
    const band = solid(THREE, box, gold, 0, 0.1, 0); band.scale.set(0.36, 0.04, 0.24); c.add(band);
    const lid = solid(THREE, box, wood, 0, 0.27, -0.12); lid.scale.set(0.34, 0.2, 0.04); lid.rotation.x = -0.35; c.add(lid);
    const heap = solid(THREE, ctx.geo('heap', () => new THREE.SphereGeometry(0.15, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2)), gold, 0, 0.19, 0); heap.scale.set(1, 0.5, 0.7); c.add(heap);
    c.position.set(x, 0, z);
    c.rotation.y = turn;
    return c;
  };
  g.add(chest(-W * 0.3, W * 0.3, 0.3));
  if (st >= 2) g.add(chest(W * 0.08, W * 0.4, -0.2));
  const pile = ctx.geo('pile', () => new THREE.ConeGeometry(0.26, 0.26, 9));
  for (const [x, z, k] of [[W * 0.33, W * 0.28, 1], [W * 0.4, W * 0.06, 0.75], [-W * 0.42, W * 0.02, 0.7]].slice(0, st)) {
    const p = solid(THREE, pile, gold, x, 0.13 * k, z); p.scale.setScalar(k); g.add(p);
  }
  // a little stack of gold bars
  const bar = ctx.geo('goldBar', () => new THREE.BoxGeometry(0.16, 0.05, 0.08));
  for (const [x, y, z, r] of [[0, 0.025, 0, 0], [0.09, 0.025, 0.02, 0.1], [0.045, 0.075, 0.01, -0.1]]) {
    const m = solid(THREE, bar, gold, W * 0.2 + x, y, W * 0.12 + z); m.rotation.y = r; g.add(m);
  }
  return g;
}

/** A coloured stripe of canvas: a cone whose faces alternate two colours (made once a pair). */
function stripedCone(THREE, ctx, a, b, segments = 8) {
  return ctx.geo(`stripe:${a}:${b}:${segments}`, () => {
    const geo = new THREE.ConeGeometry(1, 1, segments, 1, true).toNonIndexed();
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    const ca = rgb(THREE, ctx.P[a]); const cb = rgb(THREE, ctx.P[b] ?? ctx.P.stoneLight);
    for (let i = 0; i < n; i += 1) {
      const face = Math.floor(i / 3);
      const c = Math.floor(face / 1) % 2 ? ca : cb;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    return geo;
  });
}

/** The guard camp: striped army tents, a weapon rack, shields on a stand, a brazier and a bench; a palisade corner at the top stage. */
function guardCamp(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const st = ctx.stage;
  const W = Math.min(ctx.w, ctx.h);
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const canvas = ctx.mats.get('stripes') ?? (() => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, flatShading: true }); ctx.mats.set('stripes', m); return m; })();
  const wood = mat(THREE, ctx, P.wood);
  const dark = mat(THREE, ctx, P.woodDark);
  const tent = (x, z, r, h) => {
    const t = new THREE.Group();
    const cone = new THREE.Mesh(stripedCone(THREE, ctx, 'btnRed', 'linen', 10), canvas);
    cone.scale.set(r, h, r);
    cone.position.y = h / 2;
    cone.castShadow = true; cone.receiveShadow = true;
    t.add(cone);
    // the door: a dark flap on the front
    const flap = solid(THREE, ctx.geo('flap', () => new THREE.ConeGeometry(0.5, 1, 3).rotateY(Math.PI / 6)), dark, 0, h * 0.25, r * 0.62);
    flap.scale.set(r * 0.6, h * 0.5, 0.08);
    t.add(flap);
    const pole = solid(THREE, ctx.geo('tentPole', () => new THREE.CylinderGeometry(0.02, 0.02, 0.4, 5)), dark, 0, h + 0.18, 0);
    t.add(pole);
    const pennant = solid(THREE, ctx.geo('pennant', () => new THREE.ConeGeometry(0.06, 0.22, 3).rotateZ(-Math.PI / 2).translate(0.11, 0, 0)), mat(THREE, ctx, P.btnGold), 0, h + 0.32, 0);
    t.add(pennant);
    t.position.set(x, 0, z);
    return t;
  };
  g.add(tent(-W * 0.18, -W * 0.18, W * 0.3, 1.05));
  if (st >= 2) g.add(tent(W * 0.3, -W * 0.28, W * 0.2, 0.78));
  // the weapon rack and a stand of round shields
  if (ctx.kit.has('weaponrack')) {
    const rack = ctx.kit.clone('weaponrack');
    const b = ctx.kit.box('weaponrack');
    const k = 0.62 / Math.max(b.max.x - b.min.x, b.max.z - b.min.z);
    rack.scale.setScalar(k);
    rack.position.set(W * 0.32 - (b.max.x + b.min.x) / 2 * k, 0, W * 0.2 - (b.max.z + b.min.z) / 2 * k);
    g.add(rack);
  }
  const shieldGeo = ctx.geo('shield', () => new THREE.CylinderGeometry(0.13, 0.13, 0.03, 12).rotateX(Math.PI / 2));
  const bossGeo = ctx.geo('boss', () => new THREE.SphereGeometry(0.035, 6, 4));
  [['btnRed', -0.12], ['btnBlue', 0.12]].forEach(([c, x]) => {
    const sh = solid(THREE, shieldGeo, mat(THREE, ctx, P[c]), -W * 0.38 + x, 0.2, W * 0.36);
    sh.rotation.x = -0.25;
    g.add(sh);
    g.add(solid(THREE, bossGeo, mat(THREE, ctx, P.btnGold, { metalness: 0.5, roughness: 0.4 }), -W * 0.38 + x, 0.21, W * 0.38));
  });
  // a brazier: an iron bowl on legs with a fire in it (it glows at night)
  const bowl = solid(THREE, ctx.geo('brazier', () => new THREE.CylinderGeometry(0.13, 0.07, 0.1, 8)), mat(THREE, ctx, P.outline, { metalness: 0.4 }), W * 0.02, 0.3, W * 0.3);
  g.add(bowl);
  const stand = solid(THREE, box, mat(THREE, ctx, P.outline), W * 0.02, 0.13, W * 0.3); stand.scale.set(0.04, 0.26, 0.04); g.add(stand);
  const fire = new THREE.Mesh(ctx.geo('flame', () => new THREE.ConeGeometry(0.08, 0.2, 6)), ctx.fireMat);
  fire.position.set(W * 0.02, 0.43, W * 0.3);
  g.add(fire);
  // a log to sit on
  const log = solid(THREE, ctx.geo('log', () => new THREE.CylinderGeometry(0.07, 0.07, 0.5, 7).rotateZ(Math.PI / 2)), wood, -W * 0.05, 0.07, W * 0.44);
  g.add(log);
  // at the top stage, a palisade corner at the back
  if (st >= 3) {
    const stake = ctx.geo('stake', () => new THREE.CylinderGeometry(0.06, 0.06, 0.7, 6).translate(0, 0.35, 0));
    for (let i = 0; i < 7; i += 1) {
      const along = i < 4;
      const sx = along ? -W * 0.46 + i * 0.16 : -W * 0.46;
      const sz = along ? -W * 0.46 : -W * 0.46 + (i - 3) * 0.16;
      g.add(solid(THREE, stake, dark, sx, 0, sz));
    }
  }
  g.userData.glow = [W * 0.02, 0.45, W * 0.3];
  return g;
}

/**
 * A market stall: four posts, a striped awning and a counter of goods
 * (fruit: red, yellow and green; bread: loaves; cloth: bolts in colours).
 */
function stall(x, z, colour, goods) {
  return (THREE, ctx) => {
    const g = new THREE.Group();
    const P = ctx.P;
    const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
    const wood = mat(THREE, ctx, P.wood);
    const dark = mat(THREE, ctx, P.woodDark);
    const canvas = ctx.mats.get('stripes') ?? (() => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, flatShading: true }); ctx.mats.set('stripes', m); return m; })();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const p = solid(THREE, box, dark, sx * 0.24, 0.32, sz * 0.15); p.scale.set(0.04, 0.64, 0.04); g.add(p); }
    const counter = solid(THREE, box, wood, 0, 0.26, 0.04); counter.scale.set(0.56, 0.08, 0.34); g.add(counter);
    const front = solid(THREE, box, dark, 0, 0.13, 0.2); front.scale.set(0.56, 0.24, 0.03); g.add(front);
    // the awning: a striped canopy, tipped toward the front
    const awning = new THREE.Mesh(stripedCone(THREE, ctx, colour, 'linen', 4), canvas);
    awning.rotation.y = Math.PI / 4;
    awning.scale.set(0.46, 0.2, 0.34);
    awning.position.set(0, 0.74, 0);
    awning.castShadow = true;
    g.add(awning);
    // the goods
    if (goods === 'fruit') {
      const ball = ctx.geo('fruit', () => new THREE.SphereGeometry(0.04, 6, 5));
      const tones = [P.btnRed, P.btnGold, P.leaf, P.btnRed];
      for (let i = 0; i < 12; i += 1) g.add(solid(THREE, ball, mat(THREE, ctx, tones[i % 4]), -0.2 + (i % 6) * 0.08, 0.33, -0.04 + Math.floor(i / 6) * 0.1));
    } else if (goods === 'bread') {
      const loaf = ctx.geo('loaf', () => new THREE.SphereGeometry(0.06, 7, 5));
      for (let i = 0; i < 5; i += 1) { const l = solid(THREE, loaf, mat(THREE, ctx, P.woodLight ?? P.wood), -0.18 + i * 0.09, 0.33, 0.02 + (i % 2) * 0.06); l.scale.set(1.3, 0.7, 0.8); g.add(l); }
    } else {
      const bolt = ctx.geo('bolt', () => new THREE.CylinderGeometry(0.04, 0.04, 0.24, 7).rotateZ(Math.PI / 2));
      const tones = [P.btnBlue, P.btnRed, P.btnGreen, P.btnGold];
      for (let i = 0; i < 4; i += 1) g.add(solid(THREE, bolt, mat(THREE, ctx, tones[i]), -0.12 + (i % 2) * 0.25, 0.34 + Math.floor(i / 2) * 0.07, 0.02));
    }
    g.position.set(x, 0, z);
    return g;
  };
}

/** A mine cart full of gold on the mine's rails. */
function mineCart(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const wood = mat(THREE, ctx, P.woodDark);
  const iron = mat(THREE, ctx, P.outline, { metalness: 0.5, roughness: 0.5 });
  const gold = mat(THREE, ctx, P.btnGold, { metalness: 0.7, roughness: 0.3, emissive: rgb(THREE, P.btnGold), emissiveIntensity: 0.15 });
  const tub = solid(THREE, box, wood, 0, 0.2, 0); tub.scale.set(0.36, 0.2, 0.46); g.add(tub);
  const rim = solid(THREE, box, iron, 0, 0.31, 0); rim.scale.set(0.38, 0.03, 0.48); g.add(rim);
  const wheel = ctx.geo('cartWheel', () => new THREE.CylinderGeometry(0.075, 0.075, 0.04, 10).rotateZ(Math.PI / 2));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(solid(THREE, wheel, iron, sx * 0.19, 0.075, sz * 0.15));
  const nug = ctx.geo('nugget', () => new THREE.IcosahedronGeometry(0.075, 0));
  for (const [x, z] of [[-0.08, -0.1], [0.08, -0.05], [0, 0.1], [-0.07, 0.12], [0.09, 0.13]]) g.add(solid(THREE, nug, gold, x, 0.34, z));
  g.position.set(0.42, 0, 0.62);
  g.rotation.y = 0.15;
  return g;
}

/** The bakery's brick oven: a dome with a glowing mouth and a chimney that smokes. */
function oven(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const brick = mat(THREE, ctx, P.roof);
  const stone = mat(THREE, ctx, P.stone);
  const dome = solid(THREE, ctx.geo('ovenDome', () => new THREE.SphereGeometry(0.4, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2)), brick, 0, 0.12, 0);
  g.add(dome);
  const base = solid(THREE, ctx.geo('ovenBase', () => new THREE.CylinderGeometry(0.44, 0.46, 0.14, 14)), stone, 0, 0.07, 0);
  g.add(base);
  const mouth = new THREE.Mesh(ctx.geo('ovenMouth', () => new THREE.CircleGeometry(0.14, 10, 0, Math.PI)), ctx.fireMat);
  mouth.position.set(0, 0.13, 0.4);
  g.add(mouth);
  const chimney = solid(THREE, ctx.geo('ovenChimney', () => new THREE.BoxGeometry(0.14, 0.5, 0.14)), brick, -0.12, 0.55, -0.15);
  g.add(chimney);
  g.position.set(0.5, 0, 0.42);
  g.userData.smoke = [0.5 - 0.12, 0.85, 0.42 - 0.15];
  return g;
}

/** An anvil on a stump by the forge. */
function anvil(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const iron = mat(THREE, ctx, P.outline, { metalness: 0.6, roughness: 0.4 });
  const stump = solid(THREE, ctx.geo('stump', () => new THREE.CylinderGeometry(0.14, 0.16, 0.24, 8)), mat(THREE, ctx, P.wood), 0, 0.12, 0);
  g.add(stump);
  const top = solid(THREE, box, iron, 0, 0.3, 0); top.scale.set(0.34, 0.1, 0.14); g.add(top);
  const waist = solid(THREE, box, iron, 0, 0.25, 0); waist.scale.set(0.14, 0.06, 0.1); g.add(waist);
  const horn = solid(THREE, ctx.geo('horn', () => new THREE.ConeGeometry(0.05, 0.16, 6).rotateZ(-Math.PI / 2)), iron, 0.24, 0.31, 0);
  g.add(horn);
  g.position.set(0.68, 0, 0.7);
  g.rotation.y = -0.4;
  g.userData.smoke = [-0.2, 1.75, -0.45];
  return g;
}

/** A small stable with hay, by the tavern. */
function stable(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const wood = mat(THREE, ctx, P.wood);
  const dark = mat(THREE, ctx, P.woodDark);
  const hay = mat(THREE, ctx, P.btnGold, { roughness: 1 });
  for (const [x, z, h] of [[-0.32, 0.22, 0.72], [0.32, 0.22, 0.72], [-0.32, -0.22, 0.92], [0.32, -0.22, 0.92]]) {
    const p = solid(THREE, box, dark, x, h / 2, z); p.scale.set(0.06, h, 0.06); g.add(p);
  }
  const roof = solid(THREE, box, mat(THREE, ctx, P.roofAlt ?? P.roof), 0, 0.84, 0); roof.scale.set(0.8, 0.05, 0.62); roof.rotation.x = 0.32; g.add(roof);
  const back = solid(THREE, box, wood, 0, 0.42, -0.24); back.scale.set(0.66, 0.84, 0.04); g.add(back);
  const bale = solid(THREE, box, hay, -0.12, 0.1, 0.02); bale.scale.set(0.3, 0.2, 0.22); g.add(bale);
  const bale2 = solid(THREE, box, hay, 0.16, 0.1, -0.04); bale2.scale.set(0.24, 0.2, 0.2); g.add(bale2);
  const trough = solid(THREE, box, dark, 0.05, 0.08, 0.36); trough.scale.set(0.42, 0.12, 0.12); g.add(trough);
  g.position.set(-0.66, 0, 0.5);
  return g;
}

/** The library: a columned stone hall with a pediment, on steps. */
function library(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const W = Math.min(ctx.w, ctx.h);
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const marble = mat(THREE, ctx, P.stoneLight);
  const stone = mat(THREE, ctx, P.stone);
  const roofM = mat(THREE, ctx, P.roofAltDark, { flatShading: true });
  const hall = solid(THREE, box, stone, 0, 0.55, -W * 0.14); hall.scale.set(W * 0.72, 0.9, W * 0.46); g.add(hall);
  for (const [y, k] of [[0.05, 1], [0.13, 0.94]]) { const step = solid(THREE, box, marble, 0, y, W * 0.02); step.scale.set(W * 0.86 * k, 0.1, W * 0.78 * k); g.add(step); }
  // the portico: four columns under a pediment
  const col = ctx.geo('column', () => new THREE.CylinderGeometry(0.07, 0.08, 0.82, 10));
  for (let i = 0; i < 4; i += 1) g.add(solid(THREE, col, marble, (-0.5 + i / 3) * W * 0.6, 0.6, W * 0.22));
  const beam = solid(THREE, box, marble, 0, 1.04, W * 0.04); beam.scale.set(W * 0.76, 0.1, W * 0.56); g.add(beam);
  // a gable running front to back, so the triangle of the pediment faces the street
  const ped = solid(THREE, ctx.geo('pediment', () => new THREE.CylinderGeometry(0.5, 0.5, 1, 3).rotateX(-Math.PI / 2)), roofM, 0, 1.2, W * 0.04);
  ped.scale.set(W * 0.9, 0.5, W * 0.62);
  g.add(ped);
  // a book over the door
  const book = solid(THREE, box, mat(THREE, ctx, P.btnRed), 0, 0.9, W * 0.1); book.scale.set(0.26, 0.18, 0.04); g.add(book);
  return g;
}

/** The scribe's desk: a table with paper, ink, a candle, and a stool. */
function desk(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const wood = mat(THREE, ctx, P.wood);
  const top = solid(THREE, box, wood, 0, 0.36, -0.05); top.scale.set(0.6, 0.05, 0.34); g.add(top);
  for (const [x, z] of [[-0.26, -0.18], [0.26, -0.18], [-0.26, 0.08], [0.26, 0.08]]) { const l = solid(THREE, box, wood, x, 0.17, z); l.scale.set(0.05, 0.34, 0.05); g.add(l); }
  const paper = solid(THREE, box, mat(THREE, ctx, P.linen ?? P.stoneLight), -0.05, 0.395, -0.04); paper.scale.set(0.22, 0.01, 0.16); g.add(paper);
  const ink = solid(THREE, box, mat(THREE, ctx, P.outline), 0.18, 0.42, -0.12); ink.scale.set(0.06, 0.07, 0.06); g.add(ink);
  const candle = new THREE.Mesh(box, ctx.lampMat); candle.position.set(-0.22, 0.44, -0.14); candle.scale.set(0.04, 0.1, 0.04); g.add(candle);
  const stool = solid(THREE, ctx.geo('stool', () => new THREE.CylinderGeometry(0.11, 0.11, 0.22, 8)), mat(THREE, ctx, P.woodDark), 0, 0.11, 0.3);
  g.add(stool);
  return g;
}

/** The farm: tilled rows of crops (taller by stage), a fence round two sides. */
function field(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const W = ctx.w; const D = ctx.h;
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const soil = solid(THREE, box, mat(THREE, ctx, P.dirt), 0, 0.03, 0); soil.scale.set(W * 0.94, 0.06, D * 0.94); soil.castShadow = false; g.add(soil);
  const rows = 5;
  const crop = ctx.geo('crop', () => new THREE.ConeGeometry(0.09, 0.32, 5));
  const tones = [mat(THREE, ctx, P.leaf), mat(THREE, ctx, P.leafLight ?? P.leaf), mat(THREE, ctx, P.btnGold, { roughness: 1 })];
  const inst = new THREE.InstancedMesh(crop, tones[Math.min(2, ctx.stage - 1)], rows * 7);
  inst.castShadow = true;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  let n = 0;
  for (let r = 0; r < rows; r += 1) {
    const z = (-0.5 + (r + 0.5) / rows) * D * 0.85;
    const ridge = solid(THREE, box, mat(THREE, ctx, P.dirtDark), 0, 0.075, z); ridge.scale.set(W * 0.86, 0.05, 0.16); ridge.castShadow = false; g.add(ridge);
    for (let i = 0; i < 7; i += 1) {
      const x = (-0.5 + (i + 0.5) / 7) * W * 0.82;
      if (ctx.stage >= 3 && x < -W * 0.18 && z < -D * 0.18) continue;   // the windmill's corner
      const h = 0.55 + ctx.stage * 0.25 + ((r * 7 + i) % 3) * 0.08;
      m4.compose(v.set(x, 0.1 + 0.16 * h, z), q, sc.set(1, h, 1));
      inst.setMatrixAt(n, m4);
      n += 1;
    }
  }
  inst.count = n;
  inst.instanceMatrix.needsUpdate = true;
  g.add(inst);
  // a low wooden fence along the front and one side
  const rail = solid(THREE, box, mat(THREE, ctx, P.wood), 0, 0.2, D * 0.49); rail.scale.set(W * 0.96, 0.05, 0.04); g.add(rail);
  const rail2 = solid(THREE, box, mat(THREE, ctx, P.wood), W * 0.49, 0.2, 0); rail2.scale.set(0.04, 0.05, D * 0.96); g.add(rail2);
  for (let i = 0; i <= 4; i += 1) {
    const a = solid(THREE, box, mat(THREE, ctx, P.woodDark), (-0.48 + i * 0.24) * W, 0.14, D * 0.49); a.scale.set(0.06, 0.28, 0.06); g.add(a);
    const b = solid(THREE, box, mat(THREE, ctx, P.woodDark), W * 0.49, 0.14, (-0.48 + i * 0.24) * D); b.scale.set(0.06, 0.28, 0.06); g.add(b);
  }
  return g;
}

/** A scarecrow in the field. */
function scarecrow(THREE, ctx) {
  const g = new THREE.Group();
  const P = ctx.P;
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const wood = mat(THREE, ctx, P.woodDark);
  const post = solid(THREE, box, wood, 0, 0.45, 0); post.scale.set(0.05, 0.9, 0.05); g.add(post);
  const arms = solid(THREE, box, wood, 0, 0.66, 0); arms.scale.set(0.5, 0.04, 0.04); g.add(arms);
  const coat = solid(THREE, box, mat(THREE, ctx, P.btnRed), 0, 0.6, 0); coat.scale.set(0.22, 0.26, 0.12); g.add(coat);
  g.add(solid(THREE, ctx.geo('ball', () => new THREE.SphereGeometry(0.1, 10, 8)), mat(THREE, ctx, P.btnGold, { roughness: 1 }), 0, 0.86, 0));
  g.add(solid(THREE, ctx.geo('hat', () => new THREE.ConeGeometry(0.15, 0.16, 8)), mat(THREE, ctx, P.wood), 0, 0.98, 0));
  g.position.set(ctx.w * 0.18, 0, ctx.h * 0.12);
  return g;
}

/**
 * A banner on a pole: a coloured cloth that waves (userData.flags). It
 * stands on the ground, on the keep's roof ('top') or on the turret at the
 * same spot ('turret'); `k` sizes it.
 */
function banner(x, z, colour, on = null, k = 1) {
  return (THREE, ctx) => {
    const g = new THREE.Group();
    const P = ctx.P;
    const lift = on === 'top' ? ctx.mainTop * 0.98 : on === 'turret' ? (ctx.turretTop.get(`${x},${z}`) ?? 0) * 0.98 : 0;
    const pole = solid(THREE, ctx.geo('bannerPole', () => new THREE.CylinderGeometry(0.03, 0.035, 1, 6)), mat(THREE, ctx, P.woodDark), 0, 0.55 * k, 0);
    pole.scale.y = 1.1 * k;
    g.add(pole);
    g.add(solid(THREE, ctx.geo('bannerKnob', () => new THREE.SphereGeometry(0.055, 8, 6)), mat(THREE, ctx, P.btnGold, { metalness: 0.5, roughness: 0.35 }), 0, 1.12 * k, 0));
    // the cloth hangs off the pole on a hinge, so it can wave
    const hinge = new THREE.Group();
    hinge.position.set(0, 0.92 * k, 0);
    const cloth = solid(THREE, ctx.geo('bannerCloth', () => new THREE.BoxGeometry(0.62, 0.36, 0.025).translate(0.31, 0, 0)), mat(THREE, ctx, P[colour] ?? P.btnRed), 0, 0, 0);
    cloth.scale.setScalar(k);
    hinge.add(cloth);
    g.add(hinge);
    g.position.set(x, lift, z);
    g.userData.flags = [hinge];
    g.userData.on = on;
    return g;
  };
}

/**
 * What's drawn when a model is missing (a key the kit doesn't have, or a
 * type with no look yet): a plain little stone house with a red roof sized
 * to the footprint, so it's never a blank square. A warning names what's
 * missing (once per key).
 */
function standIn(THREE, ctx) {
  const g = new THREE.Group();
  const W = Math.min(ctx.w, ctx.h);
  const box = ctx.geo('box', () => new THREE.BoxGeometry(1, 1, 1));
  const body = solid(THREE, box, mat(THREE, ctx, ctx.P.stone), 0, 0.4, 0);
  body.scale.set(W * 0.62, 0.8, W * 0.62);
  g.add(body);
  const roof = solid(THREE, roofGeo(THREE, ctx), mat(THREE, ctx, ctx.P.roof, { flatShading: true }), 0, 1.05, 0);
  roof.scale.set(W * 0.74, 0.5, W * 0.74);
  g.add(roof);
  const door = solid(THREE, box, mat(THREE, ctx, ctx.P.woodDark), 0, 0.22, W * 0.31 + 0.01);
  door.scale.set(0.22, 0.44, 0.03);
  g.add(door);
  return g;
}
const warned = new Set();
function warnMissing(what) {
  if (warned.has(what)) return;
  warned.add(what);
  console.warn(`Kindlekeep 3D: ${what}; drawing a stand-in instead`);
}

function orb(THREE, ctx) {
  // a glowing orb floating over the mage's head, with a ring of light round it
  const g = new THREE.Group();
  const glow = mat(THREE, ctx, ctx.P.magic, { emissive: rgb(THREE, ctx.P.magic), emissiveIntensity: 1.6, roughness: 0.3 });
  g.add(new THREE.Mesh(ctx.geo('orb', () => new THREE.SphereGeometry(0.2, 14, 10)), glow));
  const ring = new THREE.Mesh(ctx.geo('orbRing', () => new THREE.TorusGeometry(0.34, 0.025, 6, 28)), glow);
  ring.rotation.x = Math.PI / 2.4;
  g.add(ring);
  g.position.set(0.25, ctx.top + 1.55, -0.2);
  g.userData.orb = ring;
  return g;
}

/* ================================================================ layer == */

export function createBuildings(THREE, kit, root, valley, P) {
  const group = new THREE.Group();
  group.name = 'buildings';
  root.add(group);
  flatShared = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const geos = new Map();
  const fireMat = new THREE.MeshBasicMaterial({ color: 0xffa040, side: THREE.DoubleSide });
  const ctx = { P, kit, fireMat, geo: (key, make) => { if (!geos.has(key)) geos.set(key, make()); return geos.get(key); }, mats: new Map(), lampMat: new THREE.MeshStandardMaterial({ color: 0xffd28a, emissive: 0xffa040, emissiveIntensity: 0.2 }) };
  const boxes = new Map();
  const size = (key) => { if (!boxes.has(key)) { const b = kit.box(key); boxes.set(key, { x: b.max.x - b.min.x, y: b.max.y - b.min.y, z: b.max.z - b.min.z, cx: (b.max.x + b.min.x) / 2, cz: (b.max.z + b.min.z) / 2 }); } return boxes.get(key); };
  const objects = new Map();   // id -> { sig, obj, spin: [], orb }
  for (const [type, looks] of Object.entries(STAGES)) {
    for (const parts of looks) {
      for (const part of parts) {
        const key = typeof part === 'function' ? null : (Array.isArray(part) ? part[0] : part.key).replace('{c}', '');
        if (key && !kit.has(key)) warnMissing(`no model "${key}" (for ${type})`);
      }
    }
  }

  /** A building's look as an object sitting on its footprint's middle. */
  // each house wears its own colour, picked from its id
  const COLOURS = ['', '_red', '_green', '_yellow'];
  function build(type, level, max, w, h, site, seed = 0) {
    const colour = COLOURS[Math.floor(seed * COLOURS.length) % COLOURS.length];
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
    if (!STAGES[type]) warnMissing(`no 3D look for the building type "${type}"`);
    const looks = STAGES[type] ?? [[standIn]];
    const stage = stageOf(level, max);
    const parts = looks.length >= max && max > 3 ? looks[Math.max(1, Math.min(looks.length, level)) - 1] : looks[Math.min(looks.length, stage) - 1];
    let top = 1;
    let mainTop = 0;
    const turretTop = new Map();   // `${x},${z}` -> how tall the part standing there is
    let perch = null;
    const live = {};
    for (const part of parts) {
      if (typeof part === 'function') {
        const o = part(THREE, { ...ctx, w, h, top, stage, mainTop, turretTop });
        obj.add(o);
        if (o.userData.perch) perch = o.userData.perch;
        for (const k of ['turret', 'barrel', 'muzzle', 'orb', 'flag', 'smoke', 'glow']) if (o.userData[k] !== undefined) live[k] = o.userData[k];
        if (o.userData.flags) (live.flags ??= []).push(...o.userData.flags);
        if (type === 'townhall' && o.userData.on === 'top') live.mainFlag = o;
        if (type === 'townhall' && o.userData.on === 'turret') {
          const c = (live.corners ?? []).find((k) => Math.abs(k.x - o.position.x) < 0.01 && Math.abs(k.z - o.position.z) < 0.01);
          if (c) c.flag = o;
        }
        continue;
      }
      const spec = Array.isArray(part) ? { key: part[0], x: part[1], z: part[2], size: part[3], turn: part[4], tall: part[5] } : part;
      const { x: px = 0, z: pz = 0, size: want, turn = 0, tall = 1, hide = null } = spec;
      const key = spec.key.replace('{c}', kit.has(spec.key.replace('{c}', colour)) ? colour : '');
      if (!kit.has(key)) {
        warnMissing(`no model "${key}" (for ${type})`);
        // a missing main part stands in as a whole building; a missing prop is just left out
        if (want === FIT || spec.main || spec.perch) obj.add(standIn(THREE, { ...ctx, w, h }));
        continue;
      }
      const s = size(key);
      let k;
      let sx = 1;
      let sz = 1;
      if (want === FIT) k = Math.min((w * 0.86) / s.x, (h * 0.86) / s.z);
      else if (want === 'stretch') { k = 1; sx = (w * 0.98) / s.x; sz = (h * 0.98) / s.z; }
      else k = want / Math.max(s.x, s.z);
      const m = kit.clone(key);
      if (hide) {
        const drop = [];
        m.traverse((o) => { if (o !== m && hide.test(o.name)) drop.push(o); });
        for (const o of drop) o.parent?.remove(o);
      }
      m.scale.set(k * sx, k * tall, k * sz);
      m.rotation.y = (turn * Math.PI) / 2;
      // the model's middle on the spot asked for
      const cx = s.cx * k * sx; const cz = s.cz * k * sz;
      const c = Math.cos(m.rotation.y); const sn = Math.sin(m.rotation.y);
      // standing on the keep's roof, or on the turret below it
      const lift = spec.y === 'top' ? mainTop * 0.78 : spec.y === 'turret' ? (turretTop.get(`${px},${pz}`) ?? 0) * 0.92 : 0;
      m.position.set(px - (cx * c + cz * sn), lift, pz - (-cx * sn + cz * c));
      obj.add(m);
      const height = hide ? new THREE.Box3().setFromObject(m).max.y : s.y * k * tall;
      if (spec.main) mainTop = height;
      if (!spec.y) turretTop.set(`${px},${pz}`, height);
      if (want === FIT) top = Math.max(top, height);
      // a roofless tower's floor sits a little under its battlements
      if (spec.perch) perch = height - 0.2 * k * tall;
      m.traverse((o) => { if (/fan|saw|wheel/.test(o.name)) spin.push(o); });
      // the castle's towers fall one by one in a raid: front ones first (they're listed first)
      if (type === 'townhall' && !spec.main) (live.corners ??= []).push({ obj: m, x: px, z: pz, height, fell: -1 });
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
    // Nothing reaches past its own footprint: a model wider than its tiles
    // (a banner, a prop at the edge, a kit model's eaves) is scaled down as a
    // whole until it fits, so buildings that don't overlap on the grid never
    // overlap in 3D either.
    obj.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(obj);
    const over = Math.max(bb.max.x / (w / 2), -bb.min.x / (w / 2), bb.max.z / (h / 2), -bb.min.z / (h / 2));
    if (over > 1.02) {
      const k = 1.0 / over;
      const inner = new THREE.Group();
      for (const c of [...obj.children]) inner.add(c);
      inner.scale.setScalar(k);
      obj.add(inner);
      top *= k;
      if (perch !== null) perch *= k;
      if (live.muzzle) live.muzzle *= k;
      if (live.smoke) live.smoke = live.smoke.map((v) => v * k);
    }
    return { obj, spin, top, perch, live };
  }

  /** What's left of a building that fell in a raid: the kit's ruin, low, with stones round it. */
  function rubble(w, h, seed) {
    const obj = new THREE.Group();
    const key = 'building_destroyed';
    if (kit.has(key)) {
      const s = size(key);
      const k = Math.min((w * 0.9) / s.x, (h * 0.9) / s.z);
      const m = kit.clone(key);
      m.scale.set(k, k * 0.8, k);
      m.rotation.y = Math.floor(seed * 4) * (Math.PI / 2);
      m.position.set(-s.cx * k, 0, -s.cz * k);
      obj.add(m);
    }
    if (kit.has('resource_stone')) {
      for (const [x, z] of [[-0.35, 0.4], [0.4, 0.3]]) {
        const st = kit.clone('resource_stone');
        st.scale.setScalar(0.5 * Math.min(w, h) / 2);
        st.position.set(x * w / 2, 0, z * h / 2);
        obj.add(st);
      }
    }
    return { obj, spin: [], top: 0.6, perch: null, live: {} };
  }

  /* --- walls and paths: instanced --- */
  // Walls join up by themselves: a segment from each wall tile to its east and
  // south neighbours, and a post wherever the run isn't straight through (a
  // corner, a T, a crossing, an end, a wall standing alone). Every wall of a
  // kind is the same model, and wood is as tall and solid as stone:
  //   wood (levels 1-2)  a palisade: two staggered rows of pointed logs bound
  //                      by two beams, thick log posts at its corners
  //   stone (3-4)        the kit's wall, with small round turrets at its posts
  //   iron (5)           the same stone, tinted steel
  // Logs sit at quarter-tile steps measured from the tile centres, so a long
  // run has no seam where one segment meets the next. One draw call a kind.
  const WALL = { height: 1.0, thick: 0.5, logs: 4, logRow: 0.11, backHeight: 0.9, post: 0.72, postHeight: 1.32, logPost: 1.55, logPostHeight: 1.25 };
  const IRON = 0x9aa6bc;
  const wallSets = {
    stone: instanced(THREE, kit, 'wall_straight', 600),
    turret: instanced(THREE, kit, 'building_tower_base', 300),
  };
  for (const s of Object.values(wallSets)) group.add(s.group);
  const logGeo = (() => {
    const shaft = new THREE.CylinderGeometry(0.13, 0.14, 1, 7).translate(0, 0.5, 0);
    const tip = new THREE.ConeGeometry(0.13, 0.22, 7).translate(0, 1.11, 0);
    const g = new THREE.BufferGeometry();
    const merge = [shaft, tip].map((x) => x.toNonIndexed());
    const n = merge.reduce((k, x) => k + x.attributes.position.count, 0);
    const pos = new Float32Array(n * 3); const nor = new Float32Array(n * 3);
    let o = 0;
    for (const x of merge) { pos.set(x.attributes.position.array, o * 3); nor.set(x.attributes.normal.array, o * 3); o += x.attributes.position.count; x.dispose(); }
    shaft.dispose(); tip.dispose();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return g;
  })();
  const logs = new THREE.InstancedMesh(logGeo, new THREE.MeshStandardMaterial({ color: rgb(THREE, P.wood), roughness: 0.9, flatShading: true }), 3000);
  logs.castShadow = true;
  logs.receiveShadow = true;
  logs.count = 0;
  group.add(logs);
  // the two beams that bind a palisade's logs, on its outer face
  const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.08, 0.07), new THREE.MeshStandardMaterial({ color: rgb(THREE, P.woodDark), roughness: 0.9 }), 800);
  beams.castShadow = true;
  beams.receiveShadow = true;
  beams.count = 0;
  group.add(beams);
  // stone paths: four flagstones a tile, each a little different in size,
  // turn and shade, with earth showing between them (the ground patch below)
  const pathMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  const pathMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.52, 1, 6), pathMat, 3200);
  pathMesh.receiveShadow = true;
  pathMesh.count = 0;
  group.add(pathMesh);
  const pathBed = new THREE.InstancedMesh(flatGeo(), new THREE.MeshLambertMaterial({ color: rgb(THREE, P.dirt), transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 800);
  pathBed.count = 0;
  pathBed.receiveShadow = true;
  group.add(pathBed);
  const stoneTones = [P.stone, P.stoneDark, P.stone.map((v, i) => Math.round((v + P.stoneLight[i]) / 2))].map((c) => rgb(THREE, c));
  let wallSig = '';
  const stone = size('wall_straight');
  const turretBox = size('building_tower_base');
  const kindOf = (level) => (level >= 5 ? 'iron' : level >= 3 ? 'stone' : 'wood');

  function layWalls(walls, paths) {
    const at = new Map(walls.map((w) => [`${w.x},${w.y}`, w]));
    const counts = { stone: 0, turret: 0 };
    let logN = 0;
    let beamN = 0;
    const log = (x, z, r, h) => {
      if (logN >= logs.instanceMatrix.count) return;
      m4.makeScale(r, h, r);
      m4.setPosition(x, 0, z);
      logs.setMatrixAt(logN, m4);
      logN += 1;
    };
    // a palisade from one tile centre (ax, az) one tile along (dx, dz)
    const palisade = (ax, az, dx, dz) => {
      const nx = -dz; const nz = dx;          // across the wall
      const n = WALL.logs;
      for (let i = 0; i < n; i += 1) {
        const jitter = (Math.sin((ax + dx * i) * 12.9898 + (az + dz * i) * 78.233) * 43758.5453) % 1;
        const tf = (i + 0.5) / n; const tb = i / n;
        log(ax + dx * tf + nx * WALL.logRow, az + dz * tf + nz * WALL.logRow, 1, WALL.height - 0.08 + Math.abs(jitter) * 0.1);
        log(ax + dx * tb - nx * WALL.logRow, az + dz * tb - nz * WALL.logRow, 1, WALL.backHeight);
      }
      for (const y of [0.3, 0.72]) {
        if (beamN >= beams.instanceMatrix.count) break;
        m4.makeRotationY(dx ? 0 : Math.PI / 2);
        m4.setPosition(ax + dx * 0.5 + nx * (WALL.logRow + 0.15), y, az + dz * 0.5 + nz * (WALL.logRow + 0.15));
        beams.setMatrixAt(beamN, m4);
        beamN += 1;
      }
    };
    const seg = (kind, x, z, rot, len) => {
      const k = len / stone.x;
      const sz = WALL.thick / stone.z;
      const c = Math.cos(rot); const sn = Math.sin(rot);
      const mx = stone.cx * k * c + stone.cz * sz * sn;
      const mz = -stone.cx * k * sn + stone.cz * sz * c;
      wallSets.stone.place(counts.stone, x - mx, 0, z - mz, rot, k, kind === 'iron' ? IRON : 0xffffff, WALL.height / stone.y, sz);
      counts.stone += 1;
    };
    const post = (kind, x, z) => {
      if (kind === 'wood') { log(x, z, WALL.logPost, WALL.logPostHeight); return; }
      const k = WALL.post / Math.max(turretBox.x, turretBox.z);
      wallSets.turret.place(counts.turret, x - turretBox.cx * k, 0, z - turretBox.cz * k, 0, k, kind === 'iron' ? IRON : 0xffffff, WALL.postHeight / turretBox.y);
      counts.turret += 1;
    };
    for (const w of walls) {
      const kind = kindOf(w.level);
      const n = at.get(`${w.x},${w.y - 1}`); const e = at.get(`${w.x + 1},${w.y}`);
      const sth = at.get(`${w.x},${w.y + 1}`); const wst = at.get(`${w.x - 1},${w.y}`);
      // segments to the east and the south: the humbler of the two kinds where they differ
      for (const [nb, dx, dy, rot] of [[e, 1, 0, 0], [sth, 0, 1, Math.PI / 2]]) {
        if (!nb) continue;
        const k2 = kindOf(nb.level);
        const kind2 = kind === 'wood' || k2 === 'wood' ? 'wood' : kind === 'stone' || k2 === 'stone' ? 'stone' : 'iron';
        if (kind2 === 'wood') palisade(w.x + 0.5, w.y + 0.5, dx, dy);
        else seg(kind2, w.x + 0.5 + dx * 0.5, w.y + 0.5 + dy * 0.5, -rot, 1.02);
      }
      // a post unless the run goes straight through
      const straight = (e && wst && !n && !sth) || (n && sth && !e && !wst);
      if (!straight) post(kind, w.x + 0.5, w.y + 0.5);
    }
    for (const k of ['stone', 'turret']) { wallSets[k].count = counts[k]; wallSets[k].done(); }
    logs.count = logN;
    logs.instanceMatrix.needsUpdate = true;
    logs.computeBoundingSphere();
    beams.count = beamN;
    beams.instanceMatrix.needsUpdate = true;
    beams.computeBoundingSphere();
    let slabN = 0;
    const tmpC = new THREE.Color();
    paths.forEach((p, i) => {
      if (i < pathBed.instanceMatrix.count) { m4.makeScale(1, 1, 1); m4.setPosition(p.x + 0.5, 0.01, p.y + 0.5); pathBed.setMatrixAt(i, m4); }
      for (let q = 0; q < 4 && slabN < pathMesh.instanceMatrix.count; q += 1) {
        const r = (k) => { const v = Math.sin((p.x * 7 + p.y * 13 + q * 3 + k) * 12.9898) * 43758.5453; return v - Math.floor(v); };
        const qx = (q % 2) - 0.5; const qz = Math.floor(q / 2) - 0.5;
        m4.makeRotationY(r(1) * Math.PI);
        m4.scale(new THREE.Vector3(0.42 + r(2) * 0.08, 0.06, 0.4 + r(3) * 0.08));
        m4.setPosition(p.x + 0.5 + qx * 0.48 + (r(4) - 0.5) * 0.05, 0.03, p.y + 0.5 + qz * 0.48 + (r(5) - 0.5) * 0.05);
        pathMesh.setMatrixAt(slabN, m4);
        pathMesh.setColorAt(slabN, tmpC.copy(stoneTones[Math.floor(r(6) * 3)]));
        slabN += 1;
      }
    });
    pathMesh.count = slabN;
    pathMesh.instanceMatrix.needsUpdate = true;
    if (pathMesh.instanceColor) pathMesh.instanceColor.needsUpdate = true;
    pathMesh.computeBoundingSphere();
    pathBed.count = Math.min(paths.length, pathBed.instanceMatrix.count);
    pathBed.instanceMatrix.needsUpdate = true;
    pathBed.computeBoundingSphere();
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
  // The ground under a building: no square pad, but a patch shaped to its
  // footprint (rounded, its edge fading into the grass) of packed earth, or
  // of stone under the town hall, the defences and the grand buildings; and
  // a soft dark contact shadow round its foot, so it sits in the ground
  // instead of floating on it. Two small masks, painted once; instanced.
  const mask = (inner, soft, dark) => {
    const S = 64;
    const cv = document.createElement('canvas');
    cv.width = S; cv.height = S;
    const c = cv.getContext('2d');
    const img = c.createImageData(S, S);
    for (let y = 0; y < S; y += 1) {
      for (let x = 0; x < S; x += 1) {
        // distance outside a rounded square of half-size `inner` (0-0.5 of the tile)
        const u = Math.abs((x + 0.5) / S - 0.5); const v = Math.abs((y + 0.5) / S - 0.5);
        const r = 0.12;
        const dx = Math.max(0, u - (inner - r)); const dy = Math.max(0, v - (inner - r));
        const out = Math.hypot(dx, dy) - r;
        let a = 1 - Math.min(1, Math.max(0, out / soft + 0.5));
        a = a * a * (3 - 2 * a);
        // a little noise in the edge, so the earth isn't a perfect shape
        const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        a *= 0.9 + (n - Math.floor(n)) * 0.1;
        const i = (y * S + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = dark ? 0 : 255;
        img.data[i + 3] = Math.round(a * 255);
      }
    }
    c.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const patchTex = mask(0.4, 0.14, false);
  const aoTex = mask(0.3, 0.32, true);
  const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const groundMat = (color, opacity, map, offset) => new THREE.MeshLambertMaterial({ color, map, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
  const patches = {
    earth: new THREE.InstancedMesh(flat, groundMat(rgb(THREE, P.dirtLight), 0.75, patchTex, -1), 300),
    stone: new THREE.InstancedMesh(flat, groundMat(rgb(THREE, P.stone), 0.7, patchTex, -1), 300),
    ao: new THREE.InstancedMesh(flat, groundMat(0x000000, 0.32, aoTex, -2), 300),
  };
  for (const m of Object.values(patches)) { m.receiveShadow = true; m.count = 0; m.renderOrder = 1; group.add(m); }
  // what stands on what (anything not listed and not flat stands on earth)
  const STONE_GROUND = new Set(['townhall', 'archer', 'crossbow', 'magetower', 'cannon', 'vault', 'library', 'mosque', 'herohall', 'fountain']);
  const NO_GROUND = new Set(['tree', 'banner', 'lantern', 'flowerbed', 'bench', 'trap', 'bombtrap', 'tarpit', 'farm']);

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
  // chimney smoke: three puffs per chimney on a loop (each phase shares one material, so their fade is shared)
  const smokeMats = [0, 1, 2].map(() => new THREE.SpriteMaterial({ map: glowTex, color: 0xdcdad6, transparent: true, depthWrite: false, opacity: 0.4 }));
  const puffs = [];
  let puffN = 0;
  const puffAt = (i, x, y, z, s) => {
    let sp = puffs[i];
    if (!sp) { sp = new THREE.Sprite(smokeMats[i % 3]); sp.renderOrder = 5; group.add(sp); puffs.push(sp); }
    sp.position.set(x, y, z);
    sp.scale.set(s, s, 1);
    sp.visible = true;
  };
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
  const hashId = (id) => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return (h % 10007) / 10007; };

  /**
   * What moves on a defence: the cannon sweeps the land (or turns to what it
   * was told to aim at) and its barrel kicks back when it fires; the mage
   * tower's ring spins; the lookout's pennant flutters.
   */
  function animateLive(e, t, dt) {
    const L = e.live;
    if (L.turret) {
      let want;
      if (e.aim && t - e.aim.at < 6) want = Math.atan2(e.aim.x - e.x, e.aim.z - e.z);
      else {
        // idle: look out away from the middle of the keep, sweeping slowly
        const out = Math.atan2(e.x - hall.x, e.z - hall.z);
        want = out + Math.sin(t * 0.25 + e.seed * 20) * 0.9;
      }
      let d = want - L.turret.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      L.turret.rotation.y += d * Math.min(1, dt * 2.5);
      e.kick = Math.max(0, e.kick - dt * 2.2);
      L.barrel.position.z = -0.22 * Math.sin(Math.min(1, e.kick) * Math.PI / 2) * (e.kick > 0.85 ? 1 : e.kick / 0.85);
    }
    if (L.orb) { L.orb.rotation.z = t * 1.6; L.orb.parent.position.y += Math.sin(t * 2 + e.seed * 9) * 0.0015; }
    if (L.flag) L.flag.rotation.y = Math.sin(t * 3 + e.seed * 7) * 0.35;
    if (L.flags) for (let i = 0; i < L.flags.length; i += 1) L.flags[i].rotation.y = Math.sin(t * 2.6 + e.seed * 7 + i * 1.3) * 0.38 + 0.25;
  }

  /**
   * A raid: a building that's fallen sinks into the ground and tips over
   * (0.7s; the castle first drops its flag, 1.5s in all) before it's swapped
   * for rubble. Returns true while it's still coming down. battle.fell(x, z,
   * size, kind) is told when it starts and when a tower goes, for the dust
   * and the shake.
   */
  function collapse(e, b, d, t, battle) {
    const hallDown = e.type === 'townhall';
    const long = hallDown ? 1.5 : 0.7;
    if (e.falling < 0) {
      e.falling = t;
      battle?.fell?.(b.x + d.width / 2, b.y + d.height / 2, Math.max(d.width, d.height), hallDown ? 'castle' : 'building');
    }
    const age = t - e.falling;
    if (age >= long) return false;
    let k = age;
    if (hallDown) {
      // the flag goes first: it tips over and drops
      const flag = e.live.mainFlag;
      if (flag) { const a = Math.min(1, age / 0.8); flag.rotation.z = a * a * 1.5; flag.position.y = (flag.userData.y0 ??= flag.position.y) - a * a * 0.5; }
      k = Math.max(0, age - 0.7);
    }
    const p = Math.min(1, k / 0.7);
    e.obj.position.y = -p * p * e.top * 0.85;
    e.obj.rotation.z = Math.sin(e.seed * 40) * p * 0.18;
    e.obj.rotation.x = Math.cos(e.seed * 40) * p * 0.12;
    return true;
  }

  /** The castle loses its towers as its health drops: of n, one more for every 1/(n+1) gone. */
  function towersFall(e, hp, t, battle) {
    const corners = e.live.corners;
    const n = corners.length;
    const lost = Math.min(n, Math.floor((1 - hp) * (n + 1)));
    for (let i = 0; i < n; i += 1) {
      const c = corners[i];
      if (i < lost && c.fell < 0) {
        c.fell = t;
        battle?.fell?.(e.x + c.x, e.z + c.z, 1.2, 'tower');
      }
      if (c.fell < 0) continue;
      const p = Math.min(1, (t - c.fell) / 0.8);
      c.y0 ??= c.obj.position.y;
      c.obj.position.y = c.y0 - p * p * c.height;
      c.obj.rotation.z = (i % 2 ? -1 : 1) * p * 0.35;
      if (c.flag) { c.flag.rotation.z = (i % 2 ? 1 : -1) * Math.min(1, p * 1.5) * 1.4; c.flag.visible = p < 0.95; }
      c.obj.visible = p < 1;
    }
  }

  let lastT = null;
  const perchList = [];
  const hall = { x: 16, z: 16 };   // the town hall's middle (tiles): the defences look away from it
  function update(f) {
    const { data, now, t } = f;
    const dt = lastT === null ? 0 : Math.min(0.1, Math.max(0, t - lastT));
    lastT = t;
    const attack = data.mode === 'attack';
    const seen = new Set();
    const walls = [];
    const paths = [];
    let padN = 0;
    let earthN = 0;
    let stoneN = 0;
    for (const b of data.buildings) {
      const d = def(f, b.type);
      if (!d || !f.visible(b)) continue;
      if (f.moved(b.id)) continue;
      const level = attack ? b.level : levelNow(b, now);
      // in a raid: what's fallen (the battle's state; a shared object, read at once)
      const fallen = attack ? Boolean(data.battle?.stateOf(b.id)?.destroyed) : false;
      if (b.type === 'wall') { if (!fallen) walls.push({ x: b.x, y: b.y, level }); continue; }
      if (b.type === 'path') { paths.push({ x: b.x, y: b.y }); continue; }
      seen.add(b.id);
      const building = !attack && isBuilding(b, now);
      const total = building ? (data.levels.get(`${b.type}:${b.upgrading_to}`)?.build_seconds ?? 0) : 0;
      const site = building ? (buildProgress(b, total, now) ?? 0) : null;
      const perLevel = (STAGES[b.type]?.length ?? 0) >= d.max_level && d.max_level > 3;
      // a building that's just fallen collapses first (sinks and tips behind its dust), then it's rubble
      const st = attack ? data.battle?.stateOf(b.id) : null;
      let e0 = objects.get(b.id);
      if (fallen && e0 && !e0.sig.startsWith('rubble') && collapse(e0, b, d, t, data.battle)) {
        seen.add(b.id);
        continue;
      }
      if (attack && !fallen && e0?.live?.corners && st) towersFall(e0, st.hp ?? 1, t, data.battle);
      const sig = fallen ? `rubble:${d.width}x${d.height}` : `${b.type}:${perLevel ? `L${level}` : stageOf(level, d.max_level)}:${level < 1 ? Math.floor((site ?? 0) * 3) : ''}:${site !== null}:${d.width}x${d.height}`;
      let e = objects.get(b.id);
      if (!e || e.sig !== sig) {
        if (e) group.remove(e.obj);
        const seed = hashId(b.id);
        const made = fallen ? rubble(d.width, d.height, seed) : build(b.type, level, d.max_level, d.width, d.height, site, seed);
        e = { sig, obj: made.obj, spin: made.spin, type: b.type, perch: made.perch ?? null, live: made.live ?? {}, seed: hashId(b.id), aim: null, kick: 0, top: made.top ?? 1, falling: -1 };
        group.add(e.obj);
        objects.set(b.id, e);
      }
      e.obj.position.set(b.x + d.width / 2, 0, b.y + d.height / 2);
      e.obj.rotation.x = 0; e.obj.rotation.z = 0;
      // a tapped building bounces on its foot
      const sq = f.life?.squash?.(b.id);
      e.obj.scale.set(sq ? sq.sx : 1, sq ? sq.sy : 1, sq ? sq.sx : 1);
      for (const o of e.spin) o.rotation.z = t * (/saw/.test(o.name) ? 6 : 1.2);
      e.x = b.x + d.width / 2;
      e.z = b.y + d.height / 2;
      e.level = level;
      if (b.type === 'townhall') { hall.x = e.x; hall.z = e.z; }
      animateLive(e, t, dt);
      // the ground it stands on, and its contact shadow
      if (!NO_GROUND.has(b.type) && padN < 300) {
        const set = STONE_GROUND.has(b.type) && level >= 1 ? patches.stone : patches.earth;
        const k = b.type === 'townhall' ? 1.12 : 1.02;
        m4.makeScale(d.width * k + 0.2, 1, d.height * k + 0.2);
        m4.setPosition(e.x, 0.012, e.z);
        set.setMatrixAt(set === patches.stone ? stoneN : earthN, m4);
        if (set === patches.stone) stoneN += 1; else earthN += 1;
        m4.makeScale(d.width * 1.3 + 0.3, 1, d.height * 1.3 + 0.3);
        m4.setPosition(e.x, 0.016, e.z);
        patches.ao.setMatrixAt(padN, m4);
        padN += 1;
      }
    }
    patches.ao.count = padN;
    patches.earth.count = earthN;
    patches.stone.count = stoneN;
    // chimney smoke
    puffN = 0;
    for (let k = 0; k < 3; k += 1) { const ph = ((t * 0.35) + k / 3) % 1; smokeMats[k].opacity = 0.45 * Math.sin(ph * Math.PI); }
    for (const e of objects.values()) {
      const sm = e.live?.smoke;
      if (!sm || e.x === undefined || !e.obj.visible) continue;
      for (let k = 0; k < 3; k += 1) {
        const ph = ((t * 0.35) + k / 3) % 1;
        puffAt(puffN, e.x + sm[0] + ph * 0.25, sm[1] + ph * 1.1, e.z + sm[2] - ph * 0.15, 0.3 + ph * 0.55);
        puffN += 1;
      }
    }
    for (let i = puffN; i < puffs.length; i += 1) puffs[i].visible = false;
    // lit windows: only once the light's going
    let gi = 0;
    if (f.night > 0.05) {
      // warm lamplight at doors and windows: it's what makes a bright night read as night
      glowMat.opacity = Math.min(1, f.night * 1.4) * 0.95;
      for (const b of data.buildings) {
        if (!LIT.has(b.type) || !objects.has(b.id)) continue;
        const d = def(f, b.type);
        const lamp = b.type === 'lantern';
        const own = objects.get(b.id).live?.glow;   // a fire of its own (the guard camp's brazier)
        if (own) glowAt(gi, b.x + d.width / 2 + own[0], own[1], b.y + d.height / 2 + own[2], 1.8);
        else glowAt(gi, b.x + d.width / 2, lamp ? 1.2 : 0.6, b.y + d.height - (lamp ? 0.5 : 0.1), lamp ? 2.2 : 1.6 + d.width * 0.5);
        gi += 1;
      }
    }
    for (let i = gi; i < glows.length; i += 1) glows[i].visible = false;
    for (const m of Object.values(patches)) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
    for (const [id, e] of objects) if (!seen.has(id)) { group.remove(e.obj); objects.delete(id); }
    ctx.lampMat.emissiveIntensity = 0.2 + f.night * 2.2;

    // walls and paths, ghosts included
    if (f.edit) for (const it of f.edit.items) { if (it.type === 'wall') walls.push({ x: it.x, y: it.y, level: 1 }); else if (it.type === 'path') paths.push({ x: it.x, y: it.y }); }
    const sig = walls.map((w) => `${w.x},${w.y},${kindOf(w.level)}`).join(';') + '|' + paths.map((p) => `${p.x},${p.y}`).join(';');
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
    /** The town hall's middle (tiles): what the defences face away from. */
    hall,
    /** Where each defence's defender stands: [{ id, type, x, z, y, level, seed }] (tiles). */
    perches() {
      perchList.length = 0;
      for (const [id, e] of objects) {
        if (e.perch === null || e.x === undefined) continue;
        const p = e.perchInfo ?? (e.perchInfo = { id, type: e.type, seed: e.seed });
        p.x = e.x; p.z = e.z; p.y = e.perch; p.level = e.level;
        perchList.push(p);
      }
      return perchList;
    },
    /** Turns a defence (the cannon) toward a point (tiles), for a few seconds. */
    aim(id, x, z, t) { const e = objects.get(id); if (e) e.aim = { x, z, at: t }; },
    /** Fires it: the cannon kicks back. Returns where the shot leaves from, or null. */
    fire(id, x, z, t) {
      const e = objects.get(id);
      if (!e) return null;
      e.aim = { x, z, at: t };
      if (!e.live.turret) return null;
      e.kick = 1;
      const yaw = e.live.turret.rotation.y;
      const m = e.live.muzzle ?? 0.7;
      return { x: e.x + Math.sin(yaw) * m, y: e.live.turret.position.y + 0.4, z: e.z + Math.cos(yaw) * m };
    },
    /** How tall a building stands (tiles), for overlays over it. */
    topOf(id) { const e = objects.get(id); if (!e) return 1; const box = new THREE.Box3().setFromObject(e.obj); return box.max.y; },
    /** How tall a building stands, as built (cheap: no measuring). */
    heightOf(id) { return objects.get(id)?.top ?? 1; },
  };
}

export { HIDDEN_FROM_SCOUTS };
