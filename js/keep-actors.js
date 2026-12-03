/**
 * Kindlekeep's people in 3D, and its animals: reusable by every 3D screen
 * (the keep now; raids and the campaign next).
 *
 * People are KayKit's Adventurers (CC0, by Kay Lousberg): six characters on
 * one 23-bone rig, and the clips in anims.glb (tools/pack-3d.mjs) play on any
 * of them. Each character's parts are merged into one skinned mesh per look
 * (one draw call a person, one for its shadow), and a look can leave parts
 * off (a villager without the knight's helmet) and tint the clothes.
 *
 * An actor plays one clip at a time and cross-fades to the next
 * (AnimationMixer). Walking and running play at the rate their feet were
 * animated for: each clip's natural speed is measured once from how far a
 * foot travels while it's planted, so feet don't slide at any speed. It
 * turns gradually toward the way it's going.
 *
 * Animals (Rio and Leah, the dog, the goat, the horse, chickens) are
 * low-poly figures built here from boxes, with their own walk cycle (legs
 * in diagonal pairs), sitting, and a curl-up.
 */

import { loadModel, toX, toZ, ELEVATION } from './keep-3d.js?v=111';
import { TILE } from './keep-art.js?v=111';

/**
 * How tall people stand, in tiles, next to buildings: a cottage is about 1.9
 * tiles to its roof, so a grown-up is about half of that (the chibi heads
 * read big, so not more). Defenders are a little smaller again, to stand
 * inside their towers' battlements.
 */
export const SIZES = { villager: 0.92, villagerSpread: 0.1, kid: 0.7, guard: 1.0, hero: 1.05, defender: 0.85 };
/** Parts that are drawn smaller than the pack made them (the mage's hat was as big as the rest of him). */
const SHRINK = [[/Mage_Hat/, 0.65]];

/** Which character each kind of person is. */
export const BODY = {
  knight: 'Knight', shieldmaiden: 'Knight', spearman: 'Knight', knightguard: 'Knight', soldierKnight: 'Knight', soldier: 'Knight',
  archer: 'Ranger', archerguard: 'Ranger', ranger: 'Ranger', tamer: 'Ranger',
  wizard: 'Mage', firemage: 'Mage', frostwitch: 'Mage', healer: 'Mage', monk: 'Mage',
  rogue: 'Rogue', scout: 'Rogue_Hooded', skyrider: 'Rogue_Hooded', bomber: 'Barbarian',
  giant: 'Barbarian', golem: 'Barbarian', stonegolem: 'Barbarian', wallbreaker: 'Barbarian',
};
const BODIES = ['Knight', 'Barbarian', 'Mage', 'Ranger', 'Rogue', 'Rogue_Hooded'];
/** The Skeletons pack's bodies: loaded only when someone needs one (cast.need), so the keep doesn't carry them. */
const SKELETON_BODIES = ['Skeleton_Warrior', 'Skeleton_Mage', 'Skeleton_Rogue', 'Skeleton_Minion'];

/**
 * Every hero's own look, built from the KayKit Adventurers and Skeletons:
 * a body, the parts it leaves off (hide), what it holds in each hand, a tint
 * over the body's texture, a size (× SIZES.hero), and the clips it fights
 * with (attack: a melee swing or a shot; shot: the loosing clip of a ranged
 * attack; idle: how it stands in a portrait). Two heroes never share all of
 * body, gear, headwear and tint. Spawned troops (mosslings, stonelings,
 * skeletons) are here too.
 */
export const HERO_LOOKS = {
  knight: { body: 'Knight', gear: [['sword_1handed', 'r'], ['shield_round_color', 'l']], tint: 0xffd2bc, scale: 1, attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking' },
  archer: { body: 'Ranger', hide: /Cape/, gear: [['bow_withString', 'l']], tint: 0xd2eec0, scale: 0.95, attack: 'Ranged_Bow_Aiming_Idle', shot: 'Ranged_Bow_Release', idle: 'Ranged_Bow_Idle' },
  scout: { body: 'Rogue', hide: /Cape/, gear: [['dagger', 'r']], tint: 0xc4dcff, scale: 0.82, attack: 'Melee_1H_Attack_Stab', idle: 'Idle_B' },
  rogue: { body: 'Rogue', gear: [['dagger', 'r'], ['dagger', 'l']], tint: 0xe2caff, scale: 0.95, attack: 'Melee_Dualwield_Attack_Slice', idle: 'Idle_A' },
  bomber: { body: 'Barbarian', hide: /BearHat/, gear: [['smokebomb', 'r']], tint: 0xffd29a, scale: 0.85, attack: 'Idle_A', shot: 'Throw', idle: 'Idle_B' },
  healer: { body: 'Mage', hide: /Hat/, gear: [['wand', 'r'], ['spellbook_open', 'l']], tint: 0xfff0b4, scale: 0.95, attack: 'Ranged_Magic_Spellcasting', idle: 'Idle_A' },
  giant: { body: 'Barbarian', gear: [['axe_2handed', 'r']], tint: 0xe0c4a0, scale: 1.55, attack: 'Melee_2H_Attack_Chop', idle: 'Melee_2H_Idle' },
  wizard: { body: 'Mage', gear: [['staff', 'r']], tint: 0xb2caff, scale: 1, attack: 'Ranged_Magic_Spellcasting', shot: 'Ranged_Magic_Shoot', idle: 'Idle_A' },
  ram: { body: 'Barbarian', gear: [['axe_1handed', 'r'], ['shield_spikes_color', 'l']], tint: 0xd4b088, scale: 1.2, attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking' },
  golem: { body: 'Skeleton_Warrior', hide: /Cloak/, gear: [], tint: 0x9fd08a, scale: 1.75, attack: 'Melee_Unarmed_Attack_Punch_A', idle: 'Melee_Unarmed_Idle' },
  wallbreaker: { body: 'Skeleton_Minion', gear: [['smokebomb', 'r'], ['smokebomb', 'l']], tint: 0xffe0c4, scale: 0.8, attack: 'Melee_Unarmed_Attack_Punch_A', idle: 'Idle_B' },
  shieldmaiden: { body: 'Knight', hide: /Helmet/, gear: [['sword_1handed', 'r'], ['shield_square_color', 'l']], tint: 0xd2dcee, scale: 1.05, attack: 'Melee_Block_Attack', idle: 'Melee_Blocking' },
  monk: { body: 'Rogue_Hooded', hide: /Mask/, gear: [['staff', 'r']], tint: 0xead0aa, scale: 0.98, attack: 'Ranged_Magic_Spellcasting', idle: 'Idle_A' },
  firemage: { body: 'Mage', hide: /Cape/, gear: [['wand', 'r'], ['spellbook_closed', 'l']], tint: 0xffaa92, scale: 0.98, attack: 'Ranged_Magic_Spellcasting', shot: 'Ranged_Magic_Shoot', idle: 'Idle_B' },
  tamer: { body: 'Ranger', hide: /Quiver/, gear: [['axe_1handed', 'r']], tint: 0xe6d0aa, scale: 1, attack: 'Melee_1H_Attack_Slice_Diagonal', idle: 'Idle_A' },
  skyrider: { body: 'Rogue_Hooded', gear: [['crossbow_1handed', 'r']], tint: 0xb0ecdf, scale: 0.95, attack: 'Ranged_1H_Aiming', shot: 'Ranged_1H_Shoot', idle: 'Idle_B' },
  frostwitch: { body: 'Mage', hide: /Cape/, gear: [['Skeleton_Staff', 'r']], tint: 0xd4f6ff, scale: 1.02, attack: 'Ranged_Magic_Spellcasting', shot: 'Ranged_Magic_Shoot', idle: 'Idle_A' },
  stonegolem: { body: 'Skeleton_Warrior', gear: [['Skeleton_Axe', 'r'], ['Skeleton_Shield_Large_A', 'l']], tint: 0xbab4aa, scale: 1.9, attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking' },
  shadow: { body: 'Skeleton_Rogue', gear: [['Skeleton_Blade', 'r'], ['dagger', 'l']], tint: 0x9a90c0, scale: 0.95, attack: 'Melee_Dualwield_Attack_Slice', idle: 'Idle_B' },
  captain: { body: 'Knight', hide: /Visor/, gear: [['sword_2handed_color', 'r']], tint: 0xffe49a, scale: 1.08, attack: 'Melee_2H_Attack_Chop', idle: 'Melee_2H_Idle' },
  necromancer: { body: 'Skeleton_Mage', gear: [['Skeleton_Staff', 'r'], ['spellbook_open', 'l']], tint: 0xd0b0ff, scale: 1, attack: 'Ranged_Magic_Spellcasting', shot: 'Ranged_Magic_Shoot', idle: 'Idle_A' },
  berserker: { body: 'Barbarian', gear: [['axe_1handed', 'r'], ['axe_1handed', 'l']], tint: 0xffb8a4, scale: 1.12, attack: 'Melee_Dualwield_Attack_Slice', idle: 'Idle_B' },
  paladin: { body: 'Knight', gear: [['sword_1handed', 'r'], ['shield_badge_color', 'l']], tint: 0xfff6dc, scale: 1.12, attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking' },
  sniper: { body: 'Skeleton_Rogue', hide: /Cape/, gear: [['Skeleton_Crossbow', 'r']], tint: 0xece2c6, scale: 1, attack: 'Ranged_2H_Aiming', shot: 'Ranged_2H_Shoot', idle: 'Ranged_2H_Aiming' },
  // what heroes leave behind or call up
  mossling: { body: 'Skeleton_Minion', hide: /Cloak/, gear: [], tint: 0x9fd08a, scale: 0.7, attack: 'Melee_Unarmed_Attack_Punch_A', idle: 'Idle_A' },
  stoneling: { body: 'Skeleton_Minion', hide: /Cloak/, gear: [], tint: 0xbab4aa, scale: 0.68, attack: 'Melee_Unarmed_Attack_Punch_A', idle: 'Idle_A' },
  skeleton: { body: 'Skeleton_Minion', gear: [['Skeleton_Blade', 'r']], tint: 0xffffff, scale: 0.85, attack: 'Melee_1H_Attack_Chop', idle: 'Idle_A' },
  // the keep's guards
  spearman: { body: 'Knight', hide: /Cape|Visor/, gear: [['sword_1handed', 'r'], ['shield_round_color', 'l']], tint: 0xffffff, scale: 1, attack: 'Melee_1H_Attack_Stab', idle: 'Idle_A' },
  archerguard: { body: 'Ranger', gear: [['bow_withString', 'l']], tint: 0xffffff, scale: 1, attack: 'Ranged_Bow_Aiming_Idle', shot: 'Ranged_Bow_Release', idle: 'Ranged_Bow_Idle' },
  knightguard: { body: 'Knight', gear: [['sword_1handed', 'r'], ['shield_square_color', 'l']], tint: 0xffffff, scale: 1.05, attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking' },
  // Wild lands camps are garrisoned by the Skeletons: bone, a dusky archer, a dark-iron brute
  wild_spearman: { body: 'Skeleton_Warrior', gear: [['Skeleton_Blade', 'r'], ['Skeleton_Shield_Small_B', 'l']], tint: 0xf2e8d4, scale: 1, attack: 'Melee_1H_Attack_Chop', idle: 'Idle_A' },
  wild_archerguard: { body: 'Skeleton_Rogue', gear: [['Skeleton_Crossbow', 'r']], tint: 0xc8bce0, scale: 0.98, attack: 'Ranged_2H_Aiming', shot: 'Ranged_2H_Shoot', idle: 'Ranged_2H_Aiming' },
  wild_knightguard: { body: 'Skeleton_Warrior', gear: [['Skeleton_Axe', 'r'], ['Skeleton_Shield_Large_A', 'l']], tint: 0x8c93a8, scale: 1.12, attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking' },
  // ...and the skeleton lookouts on their towers
  wild_tower: { body: 'Skeleton_Rogue', gear: [['Skeleton_Crossbow', 'r']], tint: 0xe6dcc6, scale: 1, attack: 'Ranged_2H_Aiming', shot: 'Ranged_2H_Shoot', idle: 'Ranged_2H_Aiming' },
  wild_mage: { body: 'Skeleton_Mage', gear: [['Skeleton_Staff', 'r']], tint: 0xd8c8ff, scale: 1, attack: 'Ranged_Magic_Spellcasting', shot: 'Ranged_Magic_Shoot', idle: 'Idle_A' },
};

/** The Wild lands look for a guard kind (spearman → wild_spearman). */
export const wildLookKey = (kind) => (HERO_LOOKS[`wild_${kind}`] ? `wild_${kind}` : kind);

/** A hero's look (a spare Knight for anyone without one). */
export function heroLook(key) {
  return HERO_LOOKS[key] ?? { body: BODY[key] ?? 'Knight', gear: [], tint: 0xffffff, scale: 1, attack: 'Melee_1H_Attack_Chop', idle: 'Idle_A' };
}

/** The bodies a set of heroes needs (to load before cast.hero). */
export function bodiesFor(keys) {
  return [...new Set(keys.map((k) => heroLook(k).body))];
}
// villagers wear plain clothes: the adventurers' armour and hats left off
const VILLAGER_BODIES = ['Rogue', 'Ranger', 'Barbarian', 'Rogue_Hooded', 'Mage', 'Rogue'];
const VILLAGER_HIDE = /Helmet|Visor|Hat|Cape|Quiver|Mask|BearHat/;

/** The tints villagers' clothes are dyed (multiplied over the texture): undyed, madder, woad, weld, moss, russet, plum. */
const DYES = [0xffffff, 0xf2c4b8, 0xc4d4ef, 0xf4e3b2, 0xcfe0bd, 0xe6cbb0, 0xe2c4dc];

/* ================================================================ cast == */

/**
 * The characters and the clips, loaded once per stage. Returns the cast:
 * cast.person(look) makes an actor.
 */
export async function loadCast(stage) {
  const { THREE, lib } = stage;
  const { SkeletonUtils, BufferGeometryUtils } = lib;
  const [anims, gearFile, ...models] = await Promise.all([loadModel('anims.glb'), loadModel('gear.glb'), ...BODIES.map((b) => loadModel(`${b}.glb`))]);
  const byBody = new Map(BODIES.map((b, i) => [b, models[i]]));
  // gear (gear.glb) carries no texture: each piece wears the material of the
  // character whose texture it's painted on (tools/pack-3d.mjs names them)
  const gearByKey = new Map(gearFile.scene.children.map((n) => [n.name, n]));
  const bodyMaterial = new Map();
  const TEXTURE_BODY = [['ranger', 'Ranger'], ['rogue', 'Rogue'], ['mage', 'Mage'], ['knight', 'Knight'], ['barbarian', 'Barbarian'],
    ['skeleton', 'Skeleton_Warrior'], ['skeleton', 'Skeleton_Mage'], ['skeleton', 'Skeleton_Rogue'], ['skeleton', 'Skeleton_Minion']];
  function findMaterials() {
    for (const [texture, body] of TEXTURE_BODY) {
      if (bodyMaterial.has(texture) || !byBody.has(body)) continue;
      let m = null;
      byBody.get(body).scene.traverse((o) => { if (!m && o.isMesh && o.material?.name !== 'Glow') m = o.material; });
      if (m) bodyMaterial.set(texture, m);
    }
  }
  findMaterials();
  const gearTemplates = new Map();
  function gearTemplate(key) {
    if (gearTemplates.has(key)) return gearTemplates.get(key);
    const src = gearByKey.get(key);
    let tpl = null;
    if (src) {
      tpl = src.clone(true);
      tpl.traverse((o) => {
        if (!o.isMesh) return;
        const own = o.material;
        o.material = bodyMaterial.get(own?.name) ?? own;
        if (own && own !== o.material) own.dispose();
        o.castShadow = true;
        o.receiveShadow = false;
      });
    }
    gearTemplates.set(key, tpl);
    return tpl;
  }
  const clips = new Map(anims.animations.map((c) => [c.name, c]));
  const templates = new Map();
  const tinted = new Map();

  /** A character with some parts left off, merged into one skinned mesh. */
  function template(body, hide) {
    const key = `${body}:${hide ? hide.source : ''}`;
    if (templates.has(key)) return templates.get(key);
    const root = SkeletonUtils.clone(byBody.get(body).scene);
    const parts = [];
    const rigid = [];   // a Skeleton's helmet, hat or hood: a plain mesh riding the head bone
    root.traverse((o) => { if (o.isSkinnedMesh) parts.push(o); else if (o.isMesh) rigid.push(o); });
    if (hide) for (const o of rigid) if (hide.test(o.name)) o.parent.remove(o);
    const keep = parts.filter((p) => !(hide && hide.test(p.name)));
    // a part drawn smaller: scaled round the middle of its base (a hat stays on the head)
    const shrunk = [];
    for (const p of keep) {
      const rule = SHRINK.find(([re]) => re.test(p.name));
      if (!rule) continue;
      const g = p.geometry.clone();   // the cached model's geometry stays as it was
      g.computeBoundingBox();
      const b = g.boundingBox;
      const cx = (b.min.x + b.max.x) / 2; const cz = (b.min.z + b.max.z) / 2;
      g.translate(-cx, -b.min.y, -cz).scale(rule[1], rule[1], rule[1]).translate(cx, b.min.y, cz);
      p.geometry = g;
      shrunk.push(g);
    }
    let merged = null;
    // one material (the Adventurers), or one group per material (a skeleton's glowing eyes)
    const mats = [...new Set(keep.map((p) => p.material))];
    const ordered = mats.length > 1 ? mats.flatMap((m) => keep.filter((p) => p.material === m)) : keep;
    try {
      merged = BufferGeometryUtils.mergeGeometries(ordered.map((p) => p.geometry), mats.length > 1);
      if (merged && mats.length > 1) {
        // mergeGeometries makes a group per part: give each the index of its part's material
        merged.groups.forEach((g, i) => { g.materialIndex = mats.indexOf(ordered[i].material); });
      }
    } catch { merged = null; }
    if (merged) {
      const mesh = new THREE.SkinnedMesh(merged, mats.length > 1 ? mats : keep[0].material);
      mesh.name = `${body}_merged`;
      keep[0].parent.add(mesh);
      mesh.bind(keep[0].skeleton, keep[0].bindMatrix);
      for (const p of parts) p.parent.remove(p);
      for (const g of shrunk) g.dispose();   // merged in: the copies aren't needed
    } else {
      for (const p of parts) if (!keep.includes(p)) p.parent.remove(p);
    }
    root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false; } });
    templates.set(key, root);
    return root;
  }

  /** The body's material dyed a colour (shared by everyone wearing it). */
  function dyed(material, tint) {
    if (tint === 0xffffff) return material;
    const key = `${material.uuid}:${tint}`;
    if (!tinted.has(key)) { const m = material.clone(); m.color.setHex(tint); tinted.set(key, m); }
    return tinted.get(key);
  }

  // How fast each moving clip's feet travel: units of the model per second.
  const natural = new Map();
  function measure(name, duty) {
    const clip = clips.get(name);
    if (!clip) return 1;
    const root = SkeletonUtils.clone(byBody.get('Rogue').scene);
    const mixer = new THREE.AnimationMixer(root);
    const action = mixer.clipAction(clip);
    action.play();
    let foot = null;
    let hips = null;
    // (Three.js drops the dot from node names: foot.l is footl)
    root.traverse((o) => { if (/^foot.?l$/.test(o.name)) foot = o; if (o.name === 'hips') hips = o; });
    if (!foot || !hips) return 1.2;
    const v = new THREE.Vector3();
    const h = new THREE.Vector3();
    let lo = Infinity; let hi = -Infinity;
    const n = 40;
    for (let i = 0; i < n; i += 1) {
      action.time = (clip.duration * i) / n;
      mixer.update(0);
      root.updateMatrixWorld(true);
      foot.getWorldPosition(v);
      hips.getWorldPosition(h);
      const z = v.z - h.z;   // forward is +z
      lo = Math.min(lo, z); hi = Math.max(hi, z);
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    return (hi - lo) / (clip.duration * duty);
  }
  natural.set('Walking_A', measure('Walking_A', 0.62));
  natural.set('Running_A', measure('Running_A', 0.45));

  return {
    THREE, clips, natural,
    /**
     * A piece of gear to hold (actor.hold): 'bow_withString', 'arrow_bow',
     * 'crossbow_2handed', 'arrow_crossbow', 'staff', 'wand', 'sword_1handed',
     * 'shield_round_color', 'spellbook_open', 'mug_full'. Shares geometry and
     * material with every other copy.
     */
    gear(key) {
      const tpl = gearTemplate(key);
      return tpl ? tpl.clone(true) : new THREE.Group();
    },
    /**
     * A person. look: { body, hide (RegExp of parts to leave off), tint,
     * height (tiles) }.
     */
    person(look) {
      if (!byBody.has(look.body)) look = { ...look, body: 'Knight' };   // not loaded (cast.need first): never a blank
      const tpl = template(look.body, look.hide ?? null);
      const root = SkeletonUtils.clone(tpl);
      // the tint dyes the body's texture; a skeleton's glowing eyes keep their glow
      const dye = (m) => (m.name === 'Glow' ? m : dyed(m, look.tint));
      if (look.tint && look.tint !== 0xffffff) root.traverse((o) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(dye) : dye(o.material); });
      return createPerson(THREE, root, clips, natural, look);
    },
    /** Whether a body is loaded (cast.need loads it). */
    has(body) { return byBody.has(body); },
    /** Loads the bodies these looks need (the Skeletons on demand). */
    async need(bodies) {
      const missing = bodies.filter((b) => !byBody.has(b) && (BODIES.includes(b) || SKELETON_BODIES.includes(b)));
      if (!missing.length) return;
      const got = await Promise.all(missing.map((b) => loadModel(`${b}.glb`)));
      missing.forEach((b, i) => byBody.set(b, got[i]));
      findMaterials();
      // gear made before its texture's body was here wore a stand-in: make it again
      for (const [key, tpl] of gearTemplates) if (tpl && /^Skeleton_/.test(key)) gearTemplates.delete(key);
    },
    /**
     * A hero as it looks (HERO_LOOKS): its body, tint and size, its gear in
     * its hands. height: tiles for SIZES.hero (× the look's scale).
     */
    hero(key, height = SIZES.hero) {
      const L = heroLook(key);
      const actor = this.person({ body: L.body, hide: L.hide ?? null, tint: L.tint, height: height * (L.scale ?? 1) });
      for (const [g, hand] of L.gear ?? []) actor.hold(this.gear(g), hand);
      actor.look = L;
      return actor;
    },
    dispose() {
      for (const t of templates.values()) t.traverse((o) => { if (o.isSkinnedMesh) o.geometry.dispose(); });
      for (const m of tinted.values()) m.dispose();
      templates.clear();
      tinted.clear();
    },
  };
}

/** The look of a villager, from its name's seed and its job. */
export function villagerLook(seed) {
  const r = (k) => { const x = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
  return {
    body: VILLAGER_BODIES[Math.floor(r(1) * VILLAGER_BODIES.length)],
    hide: VILLAGER_HIDE,
    tint: DYES[Math.floor(r(2) * DYES.length)],
    height: SIZES.villager + r(3) * SIZES.villagerSpread,
  };
}

/* ============================================================= people == */

const TALL = 2.35;     // a character's height in its own units

function createPerson(THREE, root, clips, natural, look) {
  const holder = new THREE.Group();
  holder.add(root);
  const scale = (look.height ?? 0.7) / TALL;
  root.scale.setScalar(scale);
  const mixer = new THREE.AnimationMixer(root);
  const actions = new Map();
  let current = null;
  let currentName = '';
  let yaw = 0;
  let wantYaw = 0;
  // the rig's hand slots (the loader drops the dot: handslot.r is handslotr): what it holds hangs there
  const hands = {};
  root.traverse((o) => { if (o.name === 'handslotr') hands.r = o; else if (o.name === 'handslotl') hands.l = o; });
  const action = (name) => {
    if (!actions.has(name)) {
      const clip = clips.get(name) ?? clips.get('Idle_A');
      const a = mixer.clipAction(clip);
      if (/Down$|StandUp$|Death|Hit_A|PickUp|Throw|Release|_Shoot$|_Draw$/.test(name)) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      actions.set(name, a);
    }
    return actions.get(name);
  };

  return {
    object: holder,
    get clip() { return currentName; },
    /** Plays a clip, cross-fading from the last over `fade` seconds. */
    play(name, fade = 0.25) {
      if (name === currentName) return;
      const next = action(name);
      next.reset();
      next.setEffectiveTimeScale(1);
      next.setEffectiveWeight(1);
      next.play();
      if (current) current.crossFadeTo(next, fade, false);
      current = next;
      currentName = name;
    },
    /**
     * Each frame: dt seconds, the ground speed (tiles a second) if moving,
     * and the way to face (a yaw, radians) if it's changed.
     */
    update(dt, speed = 0, face = null) {
      if (face !== null) wantYaw = face;
      // turn the short way round, at a pace: never a snap
      let d = wantYaw - yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      yaw += d * Math.min(1, dt * 9);
      holder.rotation.y = yaw;
      // a walk or a run plays at the speed its feet were made for
      if (current && (currentName === 'Walking_A' || currentName === 'Running_A') && speed > 0) {
        const nat = (natural.get(currentName) ?? 1) * scale;
        current.setEffectiveTimeScale(Math.max(0.35, Math.min(2.2, speed / nat)));
      }
      mixer.update(dt);
    },
    /** Sets where it stands: tiles, and how high (tiles). */
    place(x, z, y = 0) { holder.position.set(x, y, z); },
    face(y) { yaw = y; wantYaw = y; holder.rotation.y = y; },
    /**
     * Holds a clip still at a share k (0–1) of its length, nothing blended:
     * one frame of a sprite sheet (keep-sprites.js). Returns false if the
     * rig has no such clip.
     */
    pose(name, k) {
      if (!clips.has(name)) return false;
      mixer.stopAllAction();
      const a = action(name);
      a.reset();
      a.setEffectiveTimeScale(1);
      a.setEffectiveWeight(1);
      a.play();
      a.time = Math.max(0, Math.min(1, k)) * a.getClip().duration * 0.999;
      current = a;
      currentName = name;
      mixer.update(0);
      return true;
    },
    /**
     * Puts something in a hand ('r' or 'l'), or takes it away (null). It's
     * in the model's own units (a character is 2.35 tall) and follows the
     * hand through every clip.
     */
    hold(obj, side = 'r') {
      const slot = hands[side];
      if (!slot) return;
      for (const c of [...slot.children]) slot.remove(c);
      if (obj) slot.add(obj);
    },
    dispose() { mixer.stopAllAction(); mixer.uncacheRoot(root); },
  };
}

/* ============================================================ animals == */

/**
 * A low-poly animal from boxes: body, head, ears, tail, four legs on hips
 * and shoulders that swing in diagonal pairs. kind: 'dog' | 'goat' | 'horse' |
 * 'chicken', or 'rio' | 'leah' (the cats: createCat).
 */
export function createAnimal(THREE, kind, mats) {
  if (kind === 'rio' || kind === 'leah') return createCat(THREE, kind, mats);
  const S = {
    dog: { len: 0.42, h: 0.2, leg: 0.15, head: 0.15, coat: 'tan', size: 1 },
    goat: { len: 0.44, h: 0.22, leg: 0.18, head: 0.14, coat: 'cream', size: 1 },
    horse: { len: 0.85, h: 0.36, leg: 0.42, head: 0.22, coat: 'bay', size: 1 },
    chicken: { len: 0.14, h: 0.12, leg: 0.06, head: 0.07, coat: 'hen', size: 1 },
  }[kind];
  const M = mats;
  const coat = M[S.coat];
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(1.35);   // in scale with the people
  root.add(body);
  const box = (w, h, d, m, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    return mesh;
  };
  const legY = S.leg;
  // the trunk, along +z (forward)
  const trunk = box(S.h * 0.95, S.h, S.len, coat, 0, legY + S.h / 2, 0);
  body.add(trunk);
  if (kind === 'horse') body.add(box(S.h * 0.3, S.h * 0.5, S.len * 0.5, M.mane, 0, legY + S.h * 1.05, S.len * 0.25));
  // the head, on a neck for the big ones
  const head = new THREE.Group();
  head.position.set(0, legY + S.h * (kind === 'horse' ? 1.35 : kind === 'chicken' ? 1.1 : 1.0), S.len / 2 + S.head * 0.3);
  body.add(head);
  const headMat = coat;
  head.add(box(S.head, S.head * 0.9, S.head * (kind === 'horse' ? 1.6 : 1.05), headMat, 0, 0, S.head * (kind === 'horse' ? 0.4 : 0.15)));
  if (kind === 'goat') for (const sx of [-1, 1]) head.add(box(0.025, 0.12, 0.025, M.horn, sx * 0.04, S.head * 0.6, -0.02));
  if (kind === 'chicken') { head.add(box(0.03, 0.04, 0.04, M.red, 0, S.head * 0.6, 0.01)); head.add(box(0.025, 0.02, 0.04, M.amber, 0, 0, S.head * 0.65)); }
  // the tail: two pieces that sway
  const tail = new THREE.Group();
  tail.position.set(0, legY + S.h * 0.8, -S.len / 2);
  body.add(tail);
  const tailMat = coat;
  const t1 = box(0.035, 0.035, S.len * 0.45, tailMat, 0, 0, -S.len * 0.2);
  tail.add(t1);
  // legs: hips and shoulders, each a pivot
  const legs = [];
  for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * S.h * 0.32, legY, sz * S.len * 0.36);
    const leg = box(S.h * 0.22, legY, S.h * 0.22, kind === 'chicken' ? M.amber : coat, 0, -legY / 2, 0);
    pivot.add(leg);
    body.add(pivot);
    legs.push({ pivot, phase: (sx > 0) === (sz > 0) ? 0 : Math.PI });
  }
  let t = 0;
  let pose = 'walk';
  let yaw = 0;
  let wantYaw = 0;
  let curl = 0;      // 0 standing … 1 curled up
  let sit = 0;
  return {
    object: root,
    setPose(p) { pose = p; },
    update(dt, speed = 0, face = null) {
      t += dt;
      if (face !== null) wantYaw = face;
      let d = wantYaw - yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      yaw += d * Math.min(1, dt * 8);
      root.rotation.y = yaw;
      const lying = pose === 'curl' || pose === 'nap';
      curl += ((lying ? 1 : 0) - curl) * Math.min(1, dt * 3);
      sit += ((pose === 'sit' ? 1 : 0) - sit) * Math.min(1, dt * 4);
      // the walk: legs swing in diagonal pairs at the pace of the ground
      const stride = S.len * 0.9;
      const rate = speed > 0 ? (speed / stride) * Math.PI * 2 : 0;
      const swing = speed > 0 ? Math.min(0.7, 0.35 + speed * 0.4) : 0;
      for (const l of legs) {
        l.phase += rate * dt;
        l.pivot.rotation.x = Math.sin(l.phase) * swing * (1 - curl);
      }
      body.position.y = 1.35 * ((speed > 0 ? Math.abs(Math.sin(legs[0].phase)) * 0.012 : 0) - curl * S.leg * 0.95 - sit * S.leg * 0.4);
      body.rotation.x = -sit * 0.45;
      // curled up: legs tucked, head down on the paws, the tail wrapped round
      for (const l of legs) l.pivot.rotation.z = curl * (l.pivot.position.x > 0 ? -1.2 : 1.2);
      head.rotation.x = curl * 0.6 + Math.sin(t * 0.7) * 0.05 * (1 - curl);
      tail.rotation.y = curl * 1.9 + Math.sin(t * (speed > 0 ? 5 : 1.8)) * 0.35 * (1 - curl);
      tail.rotation.x = -0.5 * (1 - curl) + curl * 0.2;
    },
    place(x, z, y = 0) { root.position.set(x, y, z); },
    dispose() { root.traverse((o) => { if (o.isMesh) o.geometry.dispose(); }); },
  };
}

/**
 * Rio and Leah: low-poly cats, in tiles. Real cat proportions: short legs
 * (about a third of its height), a long low body, a round head with pointed
 * ears, a long thin tail; ears up at about 0.21 tiles, under a villager's knee
 * (SIZES.villager ≈ 0.92: the knee is at about 0.27). Plain cat eyes: small,
 * dark and round, with a tiny white catch-light (CAT_SCALE sets the size). Rio is black with a white
 * chest patch and white paw tips; Leah is white with orange ears, an orange
 * patch on her back and an orange tail.
 *
 * The rig: the body pivots at the hips (sitting tips the front up), each leg
 * hangs from its shoulder or hip and is as long as it needs to be to reach
 * the ground, so feet stay planted. Poses, blended (setPose(pose, k)): walk
 * and trot (legs in diagonal pairs, the stride timed to the ground covered,
 * the moving foot lifted), sit, groom (sitting, licking a raised paw), stretch
 * (front down, rump up), curl (asleep, legs tucked, tail wrapped round),
 * crouch, leap (k: 0 → 1 through the air) and land.
 */
// The model is built at about 0.21 tiles to the ear tips; it stands SCALE times that:
// about a villager's knee (SIZES.villager ≈ 0.92 tiles, the knee at ≈ 0.27).
const CAT_SCALE = 1.3;
const CAT = {
  leg: 0.075,          // shoulder or hip above the ground, standing (before CAT_SCALE)
  hipZ: -0.06,         // the hips, behind the middle
  shoulder: 0.13,      // the shoulders, in front of the hips
  tail: 7, tailLen: 0.03,
};
const catGeos = new WeakMap();
function catGeometry(THREE) {
  let g = catGeos.get(THREE);
  if (!g) {
    g = {
      ball: new THREE.IcosahedronGeometry(1, 1),
      eye: new THREE.SphereGeometry(1, 8, 6),
      ear: new THREE.ConeGeometry(1, 1, 4).translate(0, 0.5, 0),
      leg: new THREE.CylinderGeometry(0.85, 1, 1, 6).translate(0, -0.5, 0),
      tail: new THREE.CylinderGeometry(0.8, 1, 1, 5).translate(0, 0.5, 0),
      box: new THREE.BoxGeometry(1, 1, 1),
    };
    catGeos.set(THREE, g);
  }
  return g;
}

/** The pose targets: hips height and pitch (− front up), legs (− forward), head, tail. */
const POSES = {
  stand: { hipY: CAT.leg + 0.005, pitch: 0, roll: 0, turn: 0, round: 0, front: 0, hind: 0, grounded: 1, frontFold: 0, hindFold: 0, headX: 0, headY: 0, tailBase: -0.95, tailBend: 0.16, tailSide: 0, sway: 0.16 },
  // sitting: haunches down, front legs straight, hind legs folded under, the tail round the feet
  sit: { hipY: 0.048, pitch: -0.45, roll: 0, turn: 0, round: 0, front: -0.03, hind: -0.95, grounded: 1, frontFold: 0, hindFold: 1, headX: 0.45, headY: 0, tailBase: -1.55, tailBend: 0.05, tailSide: 0.32, sway: 0.05 },
  // asleep: a round loaf, legs tucked away, head turned onto the paws, the tail wrapped round
  curl: { hipY: 0.036, pitch: 0, roll: 0.12, turn: 0.32, round: 1, front: 1.4, hind: -1.4, grounded: 0, frontFold: 1, hindFold: 1, headX: 0.35, headY: 1.3, tailBase: -1.62, tailBend: 0, tailSide: 0.55, sway: 0 },
  stretch: { hipY: CAT.leg + 0.012, pitch: 0.42, roll: 0, turn: 0, round: 0, front: -1.05, hind: 0.05, grounded: 1, frontFold: 0, hindFold: 0, headX: -0.55, headY: 0, tailBase: -0.6, tailBend: 0.12, tailSide: 0, sway: 0.08 },
  crouch: { hipY: CAT.leg - 0.022, pitch: 0.06, roll: 0, turn: 0, round: 0, front: -0.18, hind: -0.45, grounded: 1, frontFold: 0, hindFold: 0, headX: -0.25, headY: 0, tailBase: -1.45, tailBend: 0.04, tailSide: 0, sway: 0.35 },
  leap: { hipY: CAT.leg + 0.005, pitch: 0, roll: 0, turn: 0, round: 0, front: -1.05, hind: 1.1, grounded: 0, frontFold: 0, hindFold: 0, headX: -0.1, headY: 0, tailBase: -1.35, tailBend: 0.04, tailSide: 0, sway: 0.02 },
  land: { hipY: CAT.leg - 0.016, pitch: 0.1, roll: 0, turn: 0, round: 0, front: -0.3, hind: -0.3, grounded: 1, frontFold: 0, hindFold: 0, headX: -0.1, headY: 0, tailBase: -1.2, tailBend: 0.08, tailSide: 0, sway: 0.1 },
};
POSES.groom = { ...POSES.sit, headX: 0.95, headY: 0.3, sway: 0.03 };
POSES.walk = POSES.stand;
POSES.trot = POSES.stand;
POSES.run = POSES.stand;
const KEYS = Object.keys(POSES.stand);

function createCat(THREE, kind, M) {
  const G = catGeometry(THREE);
  const rio = kind === 'rio';
  const coat = rio ? M.catBlack : M.catWhite;
  const accent = rio ? M.catWhite : M.catOrange;     // Rio's chest and paws; Leah's ears, patch and tail
  const root = new THREE.Group();
  const cat = new THREE.Group();
  cat.scale.setScalar(CAT_SCALE);
  root.add(cat);
  const mesh = (geo, mat, parent, x, y, z, sx, sy, sz) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  // the body, from the hips forward: haunches, a long back, the chest
  const hips = new THREE.Group();
  cat.add(hips);
  mesh(G.ball, coat, hips, 0, 0.022, -0.005, 0.044, 0.044, 0.056);
  mesh(G.ball, coat, hips, 0, 0.02, 0.06, 0.039, 0.037, 0.1);
  mesh(G.ball, coat, hips, 0, 0.026, CAT.shoulder - 0.005, 0.037, 0.042, 0.048);
  if (rio) mesh(G.ball, accent, hips, 0, 0.012, CAT.shoulder + 0.032, 0.024, 0.03, 0.016);     // the white chest
  else mesh(G.ball, accent, hips, 0.006, 0.054, 0.035, 0.03, 0.014, 0.058);                    // the orange patch on her back
  // the head: round, a small muzzle, pointed ears, dark eyes with a catch-light
  const head = new THREE.Group();
  head.position.set(0, 0.066, CAT.shoulder + 0.042);
  hips.add(head);
  mesh(G.ball, coat, head, 0, 0, 0, 0.045, 0.04, 0.042);
  mesh(G.ball, rio ? coat : M.catWhite, head, 0, -0.014, 0.031, 0.022, 0.016, 0.016);
  mesh(G.box, M.catNose, head, 0, -0.006, 0.046, 0.009, 0.006, 0.005).castShadow = false;
  for (const sx of [-1, 1]) {
    const ear = mesh(G.ear, rio ? coat : accent, head, sx * 0.024, 0.026, -0.004, 0.017, 0.034, 0.012);
    ear.rotation.z = -sx * 0.3;
    ear.rotation.y = sx * 0.35;
    const eye = mesh(G.eye, M.catEye, head, sx * 0.018, 0.007, 0.034, 0.0095, 0.0105, 0.0065);
    eye.castShadow = false;
    const glint = mesh(G.eye, M.catGlint, head, sx * 0.018 + sx * 0.003, 0.011, 0.04, 0.0026, 0.0026, 0.0015);
    glint.castShadow = false;
  }
  // the tail: joints from the rump, each a pivot
  const tail = [];
  let joint = new THREE.Group();
  joint.position.set(0, 0.04, -0.058);
  hips.add(joint);
  for (let i = 0; i < CAT.tail; i += 1) {
    const r = 0.0095 - i * 0.0005;
    mesh(G.tail, rio ? coat : accent, joint, 0, 0, 0, r, CAT.tailLen + 0.002, r);
    tail.push(joint);
    const next = new THREE.Group();
    next.position.set(0, CAT.tailLen, 0);
    joint.add(next);
    joint = next;
  }
  mesh(G.ball, rio ? coat : accent, joint, 0, 0.002, 0, 0.008, 0.01, 0.008);
  // four legs, each from its shoulder or hip: the leg's length is set every frame (it reaches the ground)
  const legs = [];
  for (const [sx, front] of [[-1, true], [1, true], [-1, false], [1, false]]) {
    const pivot = new THREE.Group();
    cat.add(pivot);
    const shin = mesh(G.leg, coat, pivot, 0, 0, 0, front ? 0.0105 : 0.012, CAT.leg, front ? 0.0105 : 0.012);
    const paw = mesh(G.ball, rio ? accent : coat, pivot, 0, -CAT.leg + 0.006, 0.004, 0.0125, 0.008, 0.016);
    // diagonal pairs: front left with hind right
    legs.push({ pivot, shin, paw, front, sx, phase: (sx < 0) === front ? 0 : Math.PI });
  }

  const cur = { ...POSES.sit };
  let target = POSES.sit;
  let poseName = 'sit';
  let leapK = 0;
  let t = Math.random() * 10;
  let yaw = 0;
  let wantYaw = 0;
  let stride = 0;
  let gaitW = 0;      // 0 standing still … 1 walking or trotting
  const tmp = { y: 0, z: 0 };
  // where a point on the body (hips' local y, z) is, with the hips where they are
  const onBody = (y, z) => {
    const c = Math.cos(cur.pitch); const s = Math.sin(cur.pitch);
    tmp.y = cur.hipY + y * c - z * s;
    tmp.z = CAT.hipZ + y * s + z * c;
    return tmp;
  };
  return {
    object: root,
    setPose(p, k = 0) {
      if (POSES[p]) { target = POSES[p]; poseName = p; }
      leapK = k;
    },
    update(dt, speed = 0, face = null) {
      t += dt;
      if (face !== null) wantYaw = face;
      let d = wantYaw - yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      yaw += d * Math.min(1, dt * 8);
      root.rotation.y = yaw;
      // ease every number toward the pose: quick into and out of a jump, gentle otherwise
      const quick = poseName === 'crouch' || poseName === 'leap' || poseName === 'land';
      const k = 1 - Math.exp(-dt * (quick ? 16 : 6));
      for (const key of KEYS) cur[key] += (target[key] - cur[key]) * k;
      if (poseName === 'leap') cur.pitch = -0.5 * (1 - 2 * leapK);   // nose up rising, down falling
      // the gait: walking or trotting, legs in diagonal pairs; the stride is timed to the ground
      // covered (a planted foot sweeps 2·leg·tan(swing) while the body moves half a stride)
      const gait = poseName === 'walk' || poseName === 'trot' || poseName === 'run';
      const moving = gait && speed > 0.02;
      gaitW += ((moving ? 1 : 0) - gaitW) * Math.min(1, dt * 8);
      const A = poseName === 'walk' ? 0.5 : 0.68;
      if (moving) stride += (speed / (4 * CAT.leg * CAT_SCALE * Math.tan(A))) * Math.PI * 2 * dt;
      // the body: a little bob with the step
      hips.position.set(0, cur.hipY + gaitW * Math.sin(stride * 2) * 0.003, CAT.hipZ);
      hips.rotation.set(cur.pitch, cur.turn, cur.roll);
      hips.scale.set(1 + cur.round * 0.14, 1, 1 - cur.round * 0.2);   // curled up, rounder
      for (const l of legs) {
        const base = l.front ? cur.front : cur.hind;
        const swing = Math.sin(stride + l.phase) * A * gaitW;
        // grooming: the left front paw comes up to the face
        const groom = poseName === 'groom' && l.front && l.sx < 0 ? -1.5 : 0;
        const ang = base + swing + groom;
        const at = l.front ? onBody(-0.004, CAT.shoulder - 0.005) : onBody(-0.005, 0);
        l.pivot.position.set(l.sx * (l.front ? 0.022 : 0.026), at.y, at.z);
        l.pivot.rotation.x = ang;
        // long enough to reach the ground, shorter while the foot swings forward
        const ground = Math.max(0.4 * CAT.leg, Math.min(1.7 * CAT.leg, at.y / Math.max(0.3, Math.cos(ang))));
        const lift = Math.max(0, -Math.cos(stride + l.phase)) * gaitW * CAT.leg * 0.32;
        // folded legs are short: hind legs under a sitting cat, every leg tucked under a sleeping one
        const fold = l.front ? cur.frontFold : cur.hindFold;
        const free = (cur.grounded * ground + (1 - cur.grounded) * CAT.leg) - lift;
        const len = groom ? CAT.leg * 0.7 : free * (1 - fold) + fold * CAT.leg * (l.front ? 0.55 - cur.round * 0.2 : 0.78 - cur.round * 0.3);
        l.shin.scale.y = len - 0.006;
        l.paw.position.y = -len + 0.006;
      }
      // the head: looks about, washes with little bobs, rests on the paws asleep
      const asleep = poseName === 'curl' ? 1 : 0;
      head.rotation.x = cur.headX + (poseName === 'groom' ? Math.sin(t * 9) * 0.1 : Math.sin(t * 0.8) * 0.04 * (1 - asleep));
      head.rotation.y = cur.headY + (1 - asleep) * Math.sin(t * 0.45) * (moving ? 0.08 : 0.3);
      head.position.y = 0.066 - asleep * 0.035;
      // the tail: a long curve that sways, faster on the move
      const rate = moving ? 4 : poseName === 'crouch' ? 7 : 1.4;
      for (let i = 0; i < tail.length; i += 1) {
        const sway = Math.sin(t * rate - i * 0.55) * cur.sway * (0.4 + i * 0.12);
        tail[i].rotation.x = i === 0 ? cur.tailBase : cur.tailBend;
        tail[i].rotation.z = sway + (i === 0 ? 0 : cur.tailSide);
      }
    },
    place(x, z, y = 0) { root.position.set(x, y, z); },
    dispose() {},
  };
}

/** The animals' shared materials (from the palette). */
export function animalMaterials(THREE, P) {
  const c = (v) => new THREE.Color().setRGB(v[0] / 255, v[1] / 255, v[2] / 255, THREE.SRGBColorSpace);
  const m = (v, extra = {}) => new THREE.MeshStandardMaterial({ color: c(v), roughness: 0.9, ...extra });
  return {
    black: m([38, 34, 40]), white: m([244, 240, 232]), orange: m([226, 132, 52]),
    amber: m([240, 178, 54]), tan: m(P.dirtLight), cream: m([236, 228, 206]), bay: m([110, 66, 38]),
    mane: m([44, 30, 24]), horn: m([200, 190, 170]), hen: m([238, 232, 220]), red: m([214, 58, 44]),
    // the cats: faceted, low-poly fur
    catBlack: m([40, 36, 44], { flatShading: true, roughness: 0.8 }), catWhite: m([246, 242, 236], { flatShading: true }),
    catOrange: m([232, 138, 58], { flatShading: true }), catNose: m([232, 150, 160]),
    // plain cat eyes: dark and glossy, with a tiny white catch-light (never glowing)
    catEye: m([20, 16, 18], { roughness: 0.2 }), catGlint: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  };
}

/* ======================================================= the village == */

/** 2D world pixels to 3D: where a person or an animal stands (lift: pixels up off the ground). */
export function groundOf(x, y, lift = 0) {
  return [toX(x), toZ(y), lift / (TILE * Math.cos(ELEVATION))];
}
