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

import { loadModel, toX, toZ, ELEVATION } from './keep-3d.js?v=101';
import { TILE } from './keep-art.js?v=101';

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
  golem: { body: 'Skeleton_Warrior', hide: /Helmet|Cloak/, gear: [], tint: 0x9fd08a, scale: 1.75, attack: 'Melee_Unarmed_Attack_Punch_A', idle: 'Melee_Unarmed_Idle' },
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
};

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
 * and shoulders that swing in diagonal pairs. kind: 'rio' | 'leah' | 'dog' |
 * 'goat' | 'horse' | 'chicken'.
 */
export function createAnimal(THREE, kind, mats) {
  if (kind === 'rio' || kind === 'leah') return createCat(THREE, kind, mats);
  const S = {
    rio: { len: 0.34, h: 0.17, leg: 0.11, head: 0.13, coat: 'black', size: 1 },
    leah: { len: 0.33, h: 0.16, leg: 0.11, head: 0.13, coat: 'white', size: 1 },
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
  if (kind === 'rio') body.add(box(S.h * 0.7, S.h * 0.55, 0.05, M.white, 0, legY + S.h * 0.42, S.len / 2 + 0.005));   // the white chest
  if (kind === 'leah') {
    body.add(box(S.h * 0.97, S.h * 0.45, S.len * 0.45, M.orange, 0, legY + S.h * 0.8, -S.len * 0.08));   // the orange patch on her back
  }
  if (kind === 'horse') body.add(box(S.h * 0.3, S.h * 0.5, S.len * 0.5, M.mane, 0, legY + S.h * 1.05, S.len * 0.25));
  // the head, on a neck for the big ones
  const head = new THREE.Group();
  head.position.set(0, legY + S.h * (kind === 'horse' ? 1.35 : kind === 'chicken' ? 1.1 : 1.0), S.len / 2 + S.head * 0.3);
  body.add(head);
  const headMat = kind === 'leah' ? M.white : coat;
  head.add(box(S.head, S.head * 0.9, S.head * (kind === 'horse' ? 1.6 : 1.05), headMat, 0, 0, S.head * (kind === 'horse' ? 0.4 : 0.15)));
  if (kind === 'rio' || kind === 'leah') {
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(S.head * 0.22, S.head * 0.42, 4), kind === 'leah' ? M.orange : coat);
      ear.position.set(sx * S.head * 0.28, S.head * 0.6, 0);
      ear.castShadow = true;
      head.add(ear);
      const eye = box(S.head * 0.14, S.head * 0.14, 0.01, kind === 'rio' ? M.green : M.amber, sx * S.head * 0.22, S.head * 0.08, S.head * 0.68);
      eye.castShadow = false;
      head.add(eye);
    }
    if (kind === 'rio') head.add(box(S.head * 0.5, S.head * 0.32, 0.02, M.white, 0, -S.head * 0.25, S.head * 0.66));
  }
  if (kind === 'goat') for (const sx of [-1, 1]) head.add(box(0.025, 0.12, 0.025, M.horn, sx * 0.04, S.head * 0.6, -0.02));
  if (kind === 'chicken') { head.add(box(0.03, 0.04, 0.04, M.red, 0, S.head * 0.6, 0.01)); head.add(box(0.025, 0.02, 0.04, M.amber, 0, 0, S.head * 0.65)); }
  // the tail: two pieces that sway
  const tail = new THREE.Group();
  tail.position.set(0, legY + S.h * 0.8, -S.len / 2);
  body.add(tail);
  const tailMat = kind === 'leah' ? M.orange : coat;
  const t1 = box(0.035, 0.035, S.len * 0.45, tailMat, 0, 0, -S.len * 0.2);
  tail.add(t1);
  // legs: hips and shoulders, each a pivot
  const legs = [];
  for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * S.h * 0.32, legY, sz * S.len * 0.36);
    const paw = (kind === 'rio') ? M.white : kind === 'chicken' ? M.amber : coat;
    const leg = box(S.h * 0.22, legY, S.h * 0.22, kind === 'chicken' ? M.amber : coat, 0, -legY / 2, 0);
    pivot.add(leg);
    if (kind === 'rio') pivot.add(box(S.h * 0.24, 0.03, S.h * 0.26, paw, 0, -legY + 0.015, 0.01));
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
 * Rio and Leah: proper low-poly cats. A rounded, faceted body and head,
 * pointed ears, a muzzle and a pink nose, eyes that catch the light, four
 * legs with round paws, and a tail of five joints that curves and sways.
 * Three poses, blended: walking (legs in diagonal pairs, a little bob, the
 * tail up), sitting (haunches folded, front legs straight, tail round the
 * feet) and curled up (lying down, head turned onto the paws, the tail
 * wrapped round). Rio is black with a white chest and white paws and green
 * eyes; Leah is white with orange ears, an orange patch on her back and an
 * orange tail, and amber eyes.
 */
const catGeos = new WeakMap();
function catGeometry(THREE) {
  let g = catGeos.get(THREE);
  if (!g) {
    g = {
      ball: new THREE.SphereGeometry(1, 9, 7),
      ear: new THREE.ConeGeometry(1, 1, 4).translate(0, 0.5, 0),
      leg: new THREE.CylinderGeometry(1, 0.85, 1, 6).translate(0, -0.5, 0),
      tail: new THREE.CylinderGeometry(0.85, 1, 1, 6).translate(0, 0.5, 0),
      box: new THREE.BoxGeometry(1, 1, 1),
    };
    catGeos.set(THREE, g);
  }
  return g;
}

function createCat(THREE, kind, M) {
  const G = catGeometry(THREE);
  const rio = kind === 'rio';
  const coat = rio ? M.catBlack : M.catWhite;
  const accent = rio ? M.catWhite : M.catOrange;     // Rio's chest and paws; Leah's ears, patch and tail
  const SCALE = 1.12;            // next to people about knee-high to shoulder (SIZES)
  const LEG = 0.13;              // leg length
  const H = LEG + 0.075;         // the body's middle above the ground
  const root = new THREE.Group();
  const cat = new THREE.Group();
  cat.scale.setScalar(SCALE);
  root.add(cat);
  const mesh = (geo, mat, x, y, z, sx, sy, sz, parent) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    (parent ?? cat).add(m);
    return m;
  };
  // the body pivots at the hips, so sitting tips the front up
  const hips = new THREE.Group();
  hips.position.set(0, H, -0.1);
  cat.add(hips);
  const torso = mesh(G.ball, coat, 0, 0.005, 0.1, 0.1, 0.085, 0.19, hips);
  mesh(G.ball, coat, 0, 0.02, 0.2, 0.085, 0.08, 0.09, hips);          // the shoulders
  if (rio) mesh(G.ball, accent, 0, -0.02, 0.255, 0.06, 0.065, 0.04, hips);   // white chest
  else mesh(G.ball, accent, 0.01, 0.065, 0.06, 0.065, 0.035, 0.09, hips);      // orange patch on her back
  // the head, on the shoulders
  const head = new THREE.Group();
  head.position.set(0, 0.075, 0.27);
  hips.add(head);
  mesh(G.ball, coat, 0, 0.02, 0, 0.078, 0.068, 0.072, head);
  mesh(G.ball, rio ? coat : M.catWhite, 0, -0.008, 0.055, 0.04, 0.03, 0.03, head);   // muzzle
  mesh(G.box, M.catNose, 0, 0.004, 0.083, 0.016, 0.011, 0.01, head);
  for (const sx of [-1, 1]) {
    const ear = mesh(G.ear, rio ? coat : accent, sx * 0.042, 0.065, -0.008, 0.03, 0.055, 0.022, head);
    ear.rotation.z = -sx * 0.32;
    ear.rotation.y = sx * 0.3;
    const eye = mesh(G.ball, rio ? M.green : M.amber, sx * 0.03, 0.03, 0.06, 0.016, 0.019, 0.01, head);
    eye.castShadow = false;
  }
  // four legs, each from its own hip or shoulder, with a paw
  const legs = [];
  for (const [sx, front] of [[-1, true], [1, true], [-1, false], [1, false]]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.055, H - 0.02, front ? 0.15 : -0.08);
    cat.add(pivot);
    mesh(G.leg, coat, 0, 0, 0, 0.024, LEG, 0.024, pivot);
    mesh(G.ball, rio ? accent : coat, 0, -LEG + 0.01, 0.01, 0.03, 0.022, 0.036, pivot);
    legs.push({ pivot, front, phase: (sx > 0) === front ? 0 : Math.PI });
  }
  // the tail: five joints from the base, each a pivot
  const tail = [];
  let joint = new THREE.Group();
  joint.position.set(0, 0.035, -0.075);   // on the rump (the torso's back end)
  hips.add(joint);
  for (let i = 0; i < 5; i += 1) {
    const r = 0.022 - i * 0.002;
    mesh(G.tail, rio ? coat : accent, 0, 0, 0, r, 0.065, r, joint);
    tail.push(joint);
    const next = new THREE.Group();
    next.position.set(0, 0.062, 0);
    joint.add(next);
    joint = next;
  }
  mesh(G.ball, rio ? coat : accent, 0, 0.01, 0, 0.018, 0.022, 0.018, joint);   // the tip

  let t = Math.random() * 10;
  let pose = 'walk';
  let yaw = 0;
  let wantYaw = 0;
  let sit = 0;
  let curl = 0;
  let stride = 0;
  return {
    object: root,
    setPose(p) { pose = p; },
    update(dt, speed = 0, face = null) {
      t += dt;
      if (face !== null) wantYaw = face;
      let d = wantYaw - yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      yaw += d * Math.min(1, dt * 7);
      root.rotation.y = yaw;
      const lying = pose === 'curl' || pose === 'nap';
      curl += ((lying ? 1 : 0) - curl) * Math.min(1, dt * 3);
      sit += ((pose === 'sit' && !lying ? 1 : 0) - sit) * Math.min(1, dt * 4);
      const moving = speed > 0.02 && curl < 0.5 && sit < 0.5;
      // walking: legs in diagonal pairs at the pace of the ground
      stride += moving ? (speed / (0.32 * SCALE)) * Math.PI * 2 * dt : 0;
      const swing = moving ? Math.min(0.75, 0.4 + speed * 0.5) : 0;
      for (const l of legs) {
        const walk = Math.sin(stride + l.phase) * swing;
        // sitting folds the hind legs forward and keeps the front ones upright; curled up, all tucked
        const sitK = l.front ? 0.55 : -1.25;
        const curlK = l.front ? 1.45 : -1.45;   // tucked under: front paws back, hind paws forward
        l.pivot.rotation.x = walk * (1 - sit) * (1 - curl) + sit * sitK * (1 - curl) + curl * curlK;
        l.pivot.position.y = H - 0.02 - curl * (LEG - 0.02) - (l.front ? 0 : sit * 0.06);
      }
      // the body: a bob when walking, tipped up when sitting, down on the ground when curled
      hips.rotation.x = -sit * 0.62 * (1 - curl);
      hips.position.y = H - sit * 0.06 - curl * (LEG - 0.005) + (moving ? Math.abs(Math.sin(stride)) * 0.008 : 0);
      hips.rotation.y = curl * 0.35;
      hips.rotation.z = curl * 0.22;
      head.rotation.x = sit * 0.5 + curl * 0.45 + Math.sin(t * 0.8) * 0.04 * (1 - curl);
      head.rotation.y = curl * 1.25 + (1 - curl) * Math.sin(t * 0.5) * 0.25 * (moving ? 0.3 : 1);
      head.position.y = 0.075 - curl * 0.05;
      // the tail: up and curving when walking, round the feet when sitting, wrapped round when curled
      for (let i = 0; i < tail.length; i += 1) {
        const sway = Math.sin(t * (moving ? 4.5 : 1.6) - i * 0.6) * (0.18 + i * 0.05) * (1 - curl);
        const up = i === 0 ? -0.6 : 0.18;                      // the base rises, the rest curls over
        const down = i === 0 ? -0.95 : 0.06;                   // sitting: out along the ground
        const wrap = i === 0 ? -1.75 : 0;                      // curled: flat behind
        tail[i].rotation.x = up * (1 - sit) * (1 - curl) + down * sit * (1 - curl) + wrap * curl;
        tail[i].rotation.z = sway + curl * (i === 0 ? 0 : 0.55) + sit * (i === 0 ? 0 : 0.5);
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
    black: m([38, 34, 40]), white: m([244, 240, 232]), orange: m([226, 132, 52]), green: m([120, 214, 96], { emissive: c([60, 120, 40]) }),
    amber: m([240, 178, 54], { emissive: c([110, 70, 10]) }), tan: m(P.dirtLight), cream: m([236, 228, 206]), bay: m([110, 66, 38]),
    mane: m([44, 30, 24]), horn: m([200, 190, 170]), hen: m([238, 232, 220]), red: m([214, 58, 44]),
    // the cats: faceted, low-poly fur
    catBlack: m([40, 36, 44], { flatShading: true, roughness: 0.8 }), catWhite: m([246, 242, 236], { flatShading: true }),
    catOrange: m([232, 138, 58], { flatShading: true }), catNose: m([232, 150, 160]),
  };
}

/* ======================================================= the village == */

/** 2D world pixels to 3D: where a person or an animal stands (lift: pixels up off the ground). */
export function groundOf(x, y, lift = 0) {
  return [toX(x), toZ(y), lift / (TILE * Math.cos(ELEVATION))];
}
