/**
 * The village in 3D: keep-life.js still runs the village (who goes where,
 * when they work, eat, sleep, flee a raid); this draws it. Every villager,
 * guard, the messenger and a guest is a KayKit person (keep-actors.js)
 * playing the clip that matches what it's doing, cross-faded; Rio and Leah,
 * the pets and the chickens are low-poly animals; the heroes wait by the
 * hero hall, the one kept home on a gold ring.
 *
 * People off screen aren't animated. Each person's look is picked once from
 * its name, so it's the same person every visit.
 *
 * The defenders: every defence has someone on it (keep-buildings3d.js says
 * where: its `perches`). An archer with a bow on the archer tower, a
 * crossbowman on the crossbow tower, a hooded lookout on the watchtower, a
 * mage with a staff under the mage tower's orb. In the keep they keep watch:
 * they turn to look out over the land, now and then raise their weapon. A
 * raid (round 2) turns them with defend.aim(id, x, z) and shoots with
 * defend.fire(id, x, z): arrows, bolts, magic and cannonballs fly in an arc.
 * Guards carry their weapons (sword and shield, or a bow), and so do the
 * heroes by the hall.
 */

import { loadCast, villagerLook, BODY, SIZES, createAnimal, animalMaterials, groundOf, heroLook, wildLookKey } from './keep-actors.js?v=109';

/** The clip for what a person is doing (keep-life's anim and doing). */
function clipFor(v) {
  if (v.anim === 'walk') return v.speedK > 1.5 || v.doing === 'flee' ? 'Running_A' : 'Walking_A';
  const d = v.doing;
  if (v.anim === 'attack') {
    switch (d) {
      case 'hammer': case 'forge': case 'build': case 'repair': return 'Hammering';
      case 'dig': case 'farm': return 'Digging';
      case 'lift': return 'Push_Ups';
      case 'read': return 'Holding_A';
      case 'write': return 'Use_Item';
      case 'stretch': case 'cheer': case 'dance': return 'Cheering';
      case 'salute': return 'Waving';
      case 'pray': return 'Sit_Floor_Idle';
      default: return 'Working_A';
    }
  }
  switch (d) {
    case 'nap': return 'Sit_Floor_Idle';
    case 'lunch': case 'tavern': return 'Sit_Chair_Idle';
    case 'cheer': case 'dance': return 'Cheering';
    case 'pray': return 'Sit_Floor_Idle';
    case 'sell': case 'shop': return 'Interact';
    default: return v.i % 3 === 1 ? 'Idle_B' : 'Idle_A';
  }
}

/** Who stands on each defence, what they hold, and how they move. */
const DEFENDERS = {
  archer: { body: 'Ranger', gear: [['bow_withString', 'l']], idle: 'Ranged_Bow_Idle', aim: 'Ranged_Bow_Aiming_Idle', draw: 'Ranged_Bow_Draw', shoot: 'Ranged_Bow_Release', shot: 'arrow' },
  crossbow: { body: 'Rogue', gear: [['crossbow_2handed', 'r']], idle: 'Ranged_2H_Aiming', aim: 'Ranged_2H_Aiming', shoot: 'Ranged_2H_Shoot', shot: 'bolt' },
  watchtower: { body: 'Rogue_Hooded', gear: [['bow_withString', 'l']], idle: 'Idle_B', aim: 'Ranged_Bow_Aiming_Idle', draw: 'Ranged_Bow_Draw', shoot: 'Ranged_Bow_Release', shot: 'arrow' },
  magetower: { body: 'Mage', gear: [['staff', 'r']], idle: 'Idle_A', aim: 'Ranged_Magic_Spellcasting', shoot: 'Ranged_Magic_Shoot', shot: 'magic' },
};
/** In a Wild lands camp the defences are manned by skeletons (HERO_LOOKS' wild_tower and wild_mage). */
const WILD_DEFENDERS = {
  archer: 'wild_tower', crossbow: 'wild_tower', watchtower: 'wild_tower', magetower: 'wild_mage',
};
/** What the keep's guards and the heroes carry. */
const GUARD_GEAR = {
  spearman: { r: 'sword_1handed', l: 'shield_round_color' },
  knightguard: { r: 'sword_1handed', l: 'shield_round_color' },
  archerguard: { l: 'bow_withString' },
};

const seedOf = (name) => { let s = 0; for (const ch of name) s = (s * 31 + ch.charCodeAt(0)) % 100003; return s / 100003; };

export async function createVillage3d(stage, P) {
  const { THREE } = stage;
  const cast = await loadCast(stage);
  const group = new THREE.Group();
  group.name = 'village';
  stage.scene.add(group);
  const mats = animalMaterials(THREE, P);
  const people = new Map();    // pool entry -> { key, actor, px, pz, speed }
  const animals = new Map();   // cat / pet / chicken object -> { actor, px, pz, speed }
  const heroes = new Map();    // `${key}:${k}` -> { actor, ring }
  const ringGeo = new THREE.RingGeometry(0.22, 0.27, 32).rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(P.btnGold[0] / 255, P.btnGold[1] / 255, P.btnGold[2] / 255, THREE.SRGBColorSpace), transparent: true, opacity: 0.9, depthWrite: false });
  let lastT = null;

  // a torch for whoever carries one (guards on watch at night, villagers in a raid):
  // a stick, a flame and a warm glow, in the model's own units (a person is 2.35 tall)
  const glowTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const c = cv.getContext('2d');
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const torchGeo = { stick: new THREE.CylinderGeometry(0.05, 0.06, 0.95, 6), flame: new THREE.ConeGeometry(0.13, 0.32, 7) };
  const torchMats = {
    stick: new THREE.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.9 }),
    flame: new THREE.MeshBasicMaterial({ color: 0xffb340 }),
    glow: new THREE.SpriteMaterial({ map: glowTex, color: 0xffa040, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.85 }),
  };
  /* --- the defenders on the defences --- */
  const defenders = new Map();   // building id -> { actor, kind, cfg, x, z, y, yaw, next, mode, until, target }
  const SHOTS = 24;
  const shots = [];              // pooled projectiles
  const ballGeo = new THREE.SphereGeometry(0.09, 10, 8);
  const ballMat = new THREE.MeshStandardMaterial({ color: 0x2b2830, roughness: 0.5, metalness: 0.4 });
  const magicMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xc07bff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  let now = 0;
  const rnd = (seed, k) => { const x = Math.sin(seed * 9301 + k * 49297) * 233280; return x - Math.floor(x); };

  function shot(kind, from, to) {
    let s = shots.find((p) => !p.live);
    if (!s) {
      if (shots.length >= SHOTS) s = shots.reduce((a, b) => (a.t0 < b.t0 ? a : b));
      else { s = { obj: null, kind: '' }; shots.push(s); }
    }
    if (s.kind !== kind || !s.obj) {
      if (s.obj) group.remove(s.obj);
      if (kind === 'ball') s.obj = new THREE.Mesh(ballGeo, ballMat);
      else if (kind === 'magic') { s.obj = new THREE.Sprite(magicMat); s.obj.scale.set(0.55, 0.55, 1); }
      else { s.obj = cast.gear(kind === 'bolt' ? 'arrow_crossbow' : 'arrow_bow'); s.obj.scale.setScalar(0.75); }
      s.kind = kind;
      group.add(s.obj);
    }
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    Object.assign(s, { live: true, t0: now, from: { ...from }, to: { x: to.x, y: to.y ?? 0.3, z: to.z }, dur: Math.max(0.25, d / (kind === 'ball' ? 7 : kind === 'magic' ? 9 : 14)), arc: kind === 'magic' ? 0.2 : kind === 'ball' ? 0.8 + d * 0.1 : 0.3 + d * 0.05 });
    s.obj.visible = true;
  }
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  function stepShots() {
    for (const s of shots) {
      if (!s.live) continue;
      const k = (now - s.t0) / s.dur;
      if (k >= 1) { s.live = false; s.obj.visible = false; continue; }
      const x = s.from.x + (s.to.x - s.from.x) * k;
      const z = s.from.z + (s.to.z - s.from.z) * k;
      const y = s.from.y + (s.to.y - s.from.y) * k + Math.sin(k * Math.PI) * s.arc;
      if (s.kind === 'arrow' || s.kind === 'bolt') {
        // point along the flight: the arrow model runs along +y
        const k2 = Math.min(1, k + 0.02);
        dir.set(s.from.x + (s.to.x - s.from.x) * k2 - x, s.from.y + (s.to.y - s.from.y) * k2 + Math.sin(k2 * Math.PI) * s.arc - y, s.from.z + (s.to.z - s.from.z) * k2 - z).normalize();
        s.obj.quaternion.setFromUnitVectors(up, dir);
      }
      s.obj.position.set(x, y, z);
    }
  }

  // Idle defenders face out, away from the town hall (where attackers come
  // from), and look slowly round: a sweep of LOOK radians either side, each
  // on its own rhythm. Raising the weapon, they keep to a narrower arc.
  const LOOK = 0.7;
  const outward = (p, hall) => Math.atan2(p.x - hall.x, p.z - hall.z);
  const sweep = (d, k = 1) => Math.sin(now * (0.18 + d.seed * 0.12) + d.seed * 40) * LOOK * k;

  function updateDefenders(perches, view, dt, hall = { x: 16, z: 16 }, wild = false) {
    const seen = new Set();
    for (const p of perches ?? []) {
      const base = DEFENDERS[p.type];
      if (!base) continue;
      // a Wild lands camp: the same post, a skeleton on it (its body is fetched the first time)
      const wl = wild ? heroLook(WILD_DEFENDERS[p.type]) : null;
      if (wl && !cast.has(wl.body)) { cast.need([wl.body]).catch(() => {}); continue; }
      const cfg = wl ? { ...base, body: wl.body, gear: wl.gear, idle: wl.idle, aim: wl.attack, draw: null, shoot: wl.shot ?? base.shoot } : base;
      const key = `${p.id}:${wild ? 'w' : ''}`;
      seen.add(key);
      let d = defenders.get(key);
      if (!d) {
        const actor = wl ? cast.hero(WILD_DEFENDERS[p.type], SIZES.defender) : cast.person({ body: cfg.body, height: SIZES.defender });
        if (!wl) for (const [k, hand] of cfg.gear) actor.hold(cast.gear(k), hand);
        group.add(actor.object);
        // to start with, looking out from the middle of the keep
        const yaw = outward(p, hall);
        actor.face(yaw);
        actor.play(cfg.idle, 0);
        d = { actor, cfg, id: p.id, seed: p.seed, yaw, next: now + 1 + rnd(p.seed, 1) * 4, mode: 'idle', until: 0, target: null };
        defenders.set(key, d);
      }
      d.x = p.x; d.z = p.z; d.y = p.y;
      d.actor.place(p.x, p.z, p.y);
      const shown = p.x > view.x0 - 2 && p.x < view.x1 + 2 && p.z > view.z0 - 2 && p.z < view.z1 + 4;
      d.actor.object.visible = shown;
      // what it's doing: told to aim or shoot (a raid), or keeping watch
      if (d.target && now - d.target.at < 6) {
        d.yaw = Math.atan2(d.target.x - p.x, d.target.z - p.z);
        if (d.mode !== 'shoot' || now > d.until) { d.mode = 'aim'; d.actor.play(cfg.aim, 0.2); }
      } else {
        if (now >= d.next) {
          d.target = null;
          const r = rnd(d.seed, Math.floor(now * 7));
          if (d.mode !== 'idle') {
            d.mode = 'idle'; d.actor.play(cfg.idle, 0.4);
            d.next = now + 4 + r * 5;
          } else {
            // now and then, raise the weapon and watch for a while
            d.mode = 'watch';
            d.actor.play(cfg.draw && r > 0.6 ? cfg.draw : cfg.aim, 0.35);
            d.next = now + 3 + r * 3;
          }
        }
        // facing out from the town hall, looking slowly round
        d.yaw = outward(p, hall) + sweep(d, d.mode === 'watch' ? 0.5 : 1);
      }
      if (d.mode === 'watch' && cfg.draw && d.actor.clip === cfg.draw && now > d.next - 1.5) d.actor.play(cfg.aim, 0.3);
      if (shown) d.actor.update(dt, 0, d.yaw);
    }
    for (const [id, d] of defenders) if (!seen.has(id)) { group.remove(d.actor.object); d.actor.dispose(); defenders.delete(id); }
  }

  // defenders are kept by perch id and whether the camp is wild (a skeleton or a person on the same post)
  const defOf = (id) => defenders.get(`${id}:`) ?? defenders.get(`${id}:w`);

  function makeTorch() {
    const g = new THREE.Group();
    const stick = new THREE.Mesh(torchGeo.stick, torchMats.stick);
    stick.position.y = 0.25;
    const flame = new THREE.Mesh(torchGeo.flame, torchMats.flame);
    flame.position.y = 0.86;
    const glow = new THREE.Sprite(torchMats.glow);
    glow.position.y = 0.9;
    glow.scale.set(2.4, 2.4, 1);
    glow.renderOrder = 7;
    g.add(stick, flame, glow);
    g.userData.flame = flame;
    g.userData.glow = glow;
    return g;
  }

  const inView = (view, x, z) => x > view.x0 - 2 && x < view.x1 + 2 && z > view.z0 - 2 && z < view.z1 + 3;

  function lookFor(v) {
    if (v.key === 'villager') {
      const look = villagerLook(seedOf(v.name || `v${v.i}`));
      if (v.role === 'kid') look.height *= SIZES.kid;
      return { key: `v:${v.name}:${v.role}`, look };
    }
    return { key: `g:${v.key}`, look: { body: BODY[v.key] ?? 'Knight', height: SIZES.guard } };
  }
  /** A Wild lands guard: its skeleton look (HERO_LOOKS wild_*), or null until that body has loaded. */
  function wildGuard(v) {
    const lk = wildLookKey(v.key);
    const look = heroLook(lk);
    if (!cast.has(look.body)) { cast.need([look.body]).catch(() => {}); return null; }
    return lk;
  }

  function track(map, o, make, x, z, y, dt) {
    let e = map.get(o);
    if (!e) {
      e = { actor: make(), px: x, pz: z, speed: 0, yaw: null };
      group.add(e.actor.object);
      map.set(o, e);
      e.actor.place(x, z, y);
    }
    const dx = x - e.px;
    const dz = z - e.pz;
    const step = Math.hypot(dx, dz);
    e.speed += ((dt > 0 ? step / dt : 0) - e.speed) * Math.min(1, dt * 8);
    e.px = x; e.pz = z;
    e.actor.place(x, z, y);
    return { e, dx, dz, step };
  }

  return {
    update(f) {
      const scene = f.life?.scene3d?.();
      const dt = lastT === null ? 0 : Math.min(0.1, Math.max(0, f.t - lastT));
      lastT = f.t;
      now = f.t;
      updateDefenders(f.perches, f.view, dt, f.hall ?? undefined, Boolean(scene?.wild));
      stepShots();
      if (!scene) { for (const [v, e] of people) e.actor.object.visible = false; return; }
      const view = f.view;

      /* --- people --- */
      const seen = new Set();
      for (const v of scene.pool) {
        if (!v.active || v.hidden) continue;
        const [x, z, y] = groundOf(v.x + (v.ix ?? 0) + (v.sx ?? 0), v.y + (v.iy ?? 0) + (v.sy ?? 0), v.lift ?? 0);
        const wl = scene.wild && v.key !== 'villager' ? wildGuard(v) : null;
        if (scene.wild && v.key !== 'villager' && !wl) continue;
        const { key, look } = wl ? { key: `w:${wl}`, look: null } : lookFor(v);
        let entry = people.get(v);
        if (entry && entry.key !== key) { group.remove(entry.actor.object); entry.actor.dispose(); people.delete(v); entry = null; }
        const { e, dx, dz, step } = track(people, v, () => (wl ? cast.hero(wl, SIZES.guard) : cast.person(look)), x, z, y, dt);
        e.key = key;
        seen.add(v);
        const shown = inView(view, x, z);
        e.actor.object.visible = shown;
        if (!shown) continue;
        const clip = clipFor(v);
        e.actor.play(clip, 0.3);
        // a torch in the right hand while it carries one, flickering
        if (!e.geared) {
          e.geared = true;
          if (wl) { e.gearR = null; }
          else {
          const g = GUARD_GEAR[v.key];
          if (g?.r) { e.gearR = cast.gear(g.r); e.actor.hold(e.gearR, 'r'); }
          if (g?.l) e.actor.hold(cast.gear(g.l), 'l');
          }
        }
        const torch = v.item === 'torch';
        if (torch && !e.torch) { e.torch = makeTorch(); e.actor.hold(e.torch, 'r'); }
        else if (!torch && e.torch) { e.actor.hold(e.gearR ?? null, 'r'); e.torch = null; }
        if (e.torch) {
          const k = 0.85 + Math.sin(f.t * 13 + v.i) * 0.08 + Math.sin(f.t * 21 + v.i * 2) * 0.05;
          e.torch.userData.flame.scale.set(1, k * 1.1, 1);
          e.torch.userData.glow.scale.setScalar(2.2 + (k - 0.85) * 4);
        }
        // facing: the way it's going; at work, toward what it works at (keep-life's facing)
        let yaw = null;
        if (step > 0.0015) yaw = Math.atan2(dx, dz);
        else if (v.anim === 'attack' || clip === 'Interact') yaw = v.facing > 0 ? Math.PI / 2 : -Math.PI / 2;
        e.actor.update(dt, e.speed, yaw);
      }
      for (const [v, e] of people) if (!seen.has(v)) { group.remove(e.actor.object); e.actor.dispose(); people.delete(v); }

      /* --- the heroes by the hall --- */
      const want = new Set();
      for (const h of scene.heroes) {
        const id = `${h.key}:${h.k}`;
        want.add(id);
        let e = heroes.get(id);
        if (!e) {
          // each hero in its own look; a Skeleton body is fetched the first time one's needed
          const look = heroLook(h.key);
          if (!cast.has(look.body)) { cast.need([look.body]).catch(() => {}); continue; }
          const actor = cast.hero(h.key, SIZES.hero);
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.visible = h.home;
          group.add(actor.object, ring);
          e = { actor, ring };
          heroes.set(id, e);
          actor.play(look.idle ?? (h.k % 2 ? 'Idle_B' : 'Idle_A'), 0);
          actor.face(h.k % 2 ? -0.35 : 0.35);
        }
        const [x, z] = groundOf(h.x, h.y);
        e.actor.place(x, z);
        e.ring.position.set(x, 0.03, z);
        e.ring.visible = h.home;
        if (inView(view, x, z)) e.actor.update(dt);
      }
      for (const [id, e] of heroes) if (!want.has(id)) { group.remove(e.actor.object, e.ring); e.actor.dispose(); heroes.delete(id); }

      /* --- animals --- */
      const pets = new Set();
      const animal = (o, kind, pose, x, z, y, k = 0, aim = null) => {
        pets.add(o);
        const { e, dx, dz, step } = track(animals, o, () => createAnimal(THREE, kind, mats), x, z, y, dt);
        const shown = inView(view, x, z);
        e.actor.object.visible = shown;
        if (!shown) return;
        e.actor.setPose(pose, k);
        // facing: where it's going (only along the ground: a jump's height isn't a direction), or a jump's aim
        const flat = Math.hypot(dx, dz);
        e.actor.update(dt, flat > 0.001 ? e.speed : 0, aim ?? (flat > 0.001 ? Math.atan2(dx, dz) : null));
      };
      for (const c of scene.cats) {
        if (c.hidden) continue;
        // drawn where it is plus the nudge that keeps it out of everyone's way (keep-life's avoid)
        const [x, z, y] = groundOf(c.x + (c.sx ?? 0), c.y + (c.sy ?? 0), c.lift ?? 0);
        animal(c, c.coat === 'black' ? 'rio' : 'leah', c.pose, x, z, y, c.jump?.k ?? 0, c.jump ? c.aim : null);
      }
      for (const p of scene.pets) {
        const [x, z] = groundOf(p.x + (p.ix ?? 0), p.y + (p.iy ?? 0));
        animal(p, p.kind, 'walk', x, z, 0);
      }
      for (const h of scene.chickens) {
        const [x, z] = groundOf(h.x + (h.ix ?? 0), h.y + (h.iy ?? 0));
        animal(h, 'chicken', 'walk', x, z, 0);
      }
      for (const [o, e] of animals) if (!pets.has(o)) { group.remove(e.actor.object); e.actor.dispose(); animals.delete(o); }
    },
    /** How many people and animals are in the scene (for the debug overlay). */
    get counts() { return { people: people.size + heroes.size + defenders.size, animals: animals.size }; },
    /**
     * The defenders, for a raid: aim turns one toward a point (tiles) for a
     * few seconds; fire plays its shot and sends its arrow, bolt or spell
     * there. shoot(kind, from, to) sends any shot ('ball' for the cannon).
     */
    defend: {
      aim(id, x, z) { const d = defOf(id); if (d) d.target = { x, z, at: now }; },
      fire(id, x, z, quiet = false) {
        const d = defOf(id);
        if (!d) return false;
        d.target = { x, z, at: now };
        d.yaw = Math.atan2(x - d.x, z - d.z);
        d.mode = 'shoot';
        d.until = now + 0.8;
        d.actor.play(d.cfg.shoot, 0.1);
        // quiet: a raid draws the battle's own shot, so the defender only looses it
        if (!quiet) shot(d.cfg.shot, { x: d.x, y: d.y + 0.75, z: d.z }, { x, z, y: 0.35 });
        return true;
      },
      shoot(kind, from, to) { shot(kind, from, to); },
      get list() { return [...defenders.values()].map((d) => d.id); },
      /** For tests: each defender's facing now and the way out from the town hall (radians). */
      facing(hall) { return [...defenders.values()].map((d) => ({ id: d.id, now: d.actor.object.rotation.y, out: outward(d, hall) })); },
    },
    dispose() {
      for (const e of people.values()) e.actor.dispose();
      for (const e of heroes.values()) e.actor.dispose();
      for (const e of animals.values()) e.actor.dispose();
      for (const d of defenders.values()) d.actor.dispose();
      people.clear(); heroes.clear(); animals.clear(); defenders.clear();
      ballGeo.dispose(); ballMat.dispose(); magicMat.dispose();
      stage.scene.remove(group);
      cast.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      for (const g of Object.values(torchGeo)) g.dispose();
      for (const m of Object.values(torchMats)) m.dispose();
      glowTex.dispose();
      for (const m of Object.values(mats)) m.dispose();
    },
  };
}
