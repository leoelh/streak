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
 */

import { loadCast, villagerLook, BODY, createAnimal, animalMaterials, groundOf } from './keep-actors.js?v=77';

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
      if (v.role === 'kid') look.height *= 0.72;
      return { key: `v:${v.name}:${v.role}`, look };
    }
    return { key: `g:${v.key}`, look: { body: BODY[v.key] ?? 'Knight', height: 1.2 } };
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
      if (!scene) { group.visible = false; return; }
      group.visible = true;
      const view = f.view;

      /* --- people --- */
      const seen = new Set();
      for (const v of scene.pool) {
        if (!v.active || v.hidden) continue;
        const [x, z, y] = groundOf(v.x + (v.ix ?? 0) + (v.sx ?? 0), v.y + (v.iy ?? 0) + (v.sy ?? 0), v.lift ?? 0);
        const { key, look } = lookFor(v);
        let entry = people.get(v);
        if (entry && entry.key !== key) { group.remove(entry.actor.object); entry.actor.dispose(); people.delete(v); entry = null; }
        const { e, dx, dz, step } = track(people, v, () => cast.person(look), x, z, y, dt);
        e.key = key;
        seen.add(v);
        const shown = inView(view, x, z);
        e.actor.object.visible = shown;
        if (!shown) continue;
        const clip = clipFor(v);
        e.actor.play(clip, 0.3);
        // a torch in the right hand while it carries one, flickering
        const torch = v.item === 'torch';
        if (torch && !e.torch) { e.torch = makeTorch(); e.actor.hold(e.torch, 'r'); }
        else if (!torch && e.torch) { e.actor.hold(null, 'r'); e.torch = null; }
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
          const actor = cast.person({ body: BODY[h.key] ?? 'Knight', height: 1.3 });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.visible = h.home;
          group.add(actor.object, ring);
          e = { actor, ring };
          heroes.set(id, e);
          actor.play(h.k % 2 ? 'Idle_B' : 'Idle_A', 0);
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
      const animal = (o, kind, pose, x, z, y) => {
        pets.add(o);
        const { e, dx, dz, step } = track(animals, o, () => createAnimal(THREE, kind, mats), x, z, y, dt);
        const shown = inView(view, x, z);
        e.actor.object.visible = shown;
        if (!shown) return;
        e.actor.setPose(pose);
        e.actor.update(dt, step > 0.001 ? e.speed : 0, step > 0.001 ? Math.atan2(dx, dz) : null);
      };
      for (const c of scene.cats) {
        if (c.hidden) continue;
        const [x, z, y] = groundOf(c.x + (c.ix ?? 0), c.y + (c.iy ?? 0), c.lift ?? 0);
        const pose = c.pose === 'curl' || c.pose === 'nap' ? 'curl' : c.pose === 'sit' ? 'sit' : 'walk';
        animal(c, c.coat === 'black' ? 'rio' : 'leah', pose, x, z, y);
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
    get counts() { return { people: people.size + heroes.size, animals: animals.size }; },
    dispose() {
      for (const e of people.values()) e.actor.dispose();
      for (const e of heroes.values()) e.actor.dispose();
      for (const e of animals.values()) e.actor.dispose();
      people.clear(); heroes.clear(); animals.clear();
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
