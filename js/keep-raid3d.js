/**
 * A raid in 3D: what the battle (keep-sim.js) has on the field, drawn into
 * the raid scene's 3D stage (keep-3d.js), over the defender's keep that
 * keep-world3d.js already draws. Nothing here decides anything: it reads the
 * battle's state each frame (interpolating between its 20 ticks a second)
 * and its events, and shows them.
 *
 *   troops and guards   KayKit people (keep-actors.js) with their weapons,
 *                       playing the clip for what they're doing: running,
 *                       a melee chop, a bow drawn and loosed, a spell, a hit,
 *                       a death (they fall, then sink away)
 *   the big ones        giants and golems drawn bigger and tinted; the
 *                       wolves are the low-poly animals
 *   siege               the battering ram and the catapult, built here by hand
 *   projectiles         arrows and bolts that point along their flight,
 *                       cannonballs, bombs and boulders that arc, glowing
 *                       spells
 *
 * Everything is pooled: actors by look, projectile meshes by kind, and every
 * kind has a cap. dispose() gives back what this layer made (the stage's
 * dispose frees the GL side).
 *
 * Field tiles (the battle's) to 3D: X = x - margin, Z = y - margin.
 */

import { loadCast, BODY, SIZES, createAnimal, animalMaterials } from './keep-actors.js?v=95';

/** Who each troop is, and how big: a hero's look, a scale over SIZES.hero, a tint. */
const LOOK = {
  giant: { body: 'Barbarian', scale: 1.55, tint: 0xd9c6a8 },
  golem: { body: 'Barbarian', scale: 1.75, tint: 0x9fc98f },
  stonegolem: { body: 'Barbarian', scale: 1.85, tint: 0xb4b0a8 },
  mossling: { body: 'Barbarian', scale: 0.7, tint: 0x9fc98f },
  stoneling: { body: 'Barbarian', scale: 0.65, tint: 0xb4b0a8 },
  ram: { body: 'Barbarian', scale: 1.15, tint: 0xe2c9a6 },
  wallbreaker: { body: 'Barbarian', scale: 0.85 },
  bomber: { body: 'Barbarian', scale: 0.95 },
};
/** What each body carries into a raid. */
const GEAR = {
  Knight: { r: 'sword_1handed', l: 'shield_round_color' },
  Ranger: { l: 'bow_withString' },
  Mage: { r: 'staff' },
  Rogue: { r: 'sword_1handed' },
  Rogue_Hooded: { l: 'bow_withString' },
};
const FLYERS = new Set(['scout', 'skyrider']);
const MAX = { people: 70, shots: 90, fallen: 24 };
/** A raid is seen from further out than the keep: everyone on the field is drawn this much bigger. */
const RAID_SCALE = 1.3;

/** The clip for a person by what it's doing (the battle's unit). */
function clipFor(u, moving, body, events) {
  if (moving) return u.charging > 0 || u.rage > 0 || FLYERS.has(u.key) ? 'Running_A' : 'Running_A';
  if (u.attacking) {
    if (u.targets === 'allies') return 'Ranged_Magic_Spellcasting';
    if (u.projectile) {
      if (body === 'Mage') return events?.shot ? 'Ranged_Magic_Shoot' : 'Ranged_Magic_Spellcasting';
      if (body === 'Ranger' || body === 'Rogue_Hooded') return events?.shot ? 'Ranged_Bow_Release' : 'Ranged_Bow_Aiming_Idle';
      return 'Ranged_2H_Aiming';
    }
    return 'Melee_1H_Attack_Chop';
  }
  return body === 'Knight' ? 'Melee_2H_Idle' : 'Idle_A';
}

export async function createRaid3d(stage, { margin, P, field, rects = [], noDrop = 2 }) {
  const { THREE } = stage;
  const cast = await loadCast(stage);
  const group = new THREE.Group();
  group.name = 'raid';
  stage.scene.add(group);
  const mats = animalMaterials(THREE, P);
  const M = margin;
  const live = new Map();       // unit id -> { look, actor, kind, x, z, yaw, shotAt, hitAt }
  const free = new Map();       // look key -> [actor] waiting to be used again
  const fallen = [];            // { entry, at }
  let now = 0;

  /* --- people and things --- */
  const lookKey = (u) => `${u.key}:${u.team}`;
  function makeActor(u) {
    const key = lookKey(u);
    const pool = free.get(key);
    if (pool?.length) { const a = pool.pop(); a.object.visible = true; return a; }
    if (u.key === 'wolf') return { animal: createAnimal(THREE, 'dog', mats), get object() { return this.animal.object; } };
    if (u.key === 'batteringram') return siegeRam();
    if (u.key === 'catapult') return siegeCatapult();
    const L = LOOK[u.key] ?? { body: BODY[u.key] ?? 'Knight', scale: 1 };
    const height = (u.team === 'def' && u.ref !== 'hero' ? SIZES.guard : SIZES.hero) * (L.scale ?? 1) * RAID_SCALE;
    const actor = cast.person({ body: L.body, height, tint: L.tint });
    const g = GEAR[L.body];
    if (g?.r) actor.hold(cast.gear(g.r), 'r');
    if (g?.l) actor.hold(cast.gear(g.l), 'l');
    actor.body = L.body;
    return actor;
  }
  function release(key, a) {
    a.object.visible = false;
    if (!free.has(key)) free.set(key, []);
    const pool = free.get(key);
    if (pool.length < 6) pool.push(a);
    else { group.remove(a.object); a.dispose?.(); }
  }

  /* --- siege machines, by hand (shared geometry and materials) --- */
  const box = new THREE.BoxGeometry(1, 1, 1);
  const wheelGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.1, 12).rotateZ(Math.PI / 2);
  const logGeo = new THREE.CylinderGeometry(0.11, 0.13, 1.4, 8).rotateX(Math.PI / 2);
  const rgb = (c) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);
  const wood = new THREE.MeshStandardMaterial({ color: rgb(P.wood), roughness: 0.9 });
  const dark = new THREE.MeshStandardMaterial({ color: rgb(P.woodDark), roughness: 0.9 });
  const roof = new THREE.MeshStandardMaterial({ color: rgb(P.roofDark ?? P.woodDark), roughness: 0.9, flatShading: true });
  const iron = new THREE.MeshStandardMaterial({ color: rgb(P.outline), metalness: 0.5, roughness: 0.5 });
  const part = (geo, m, x, y, z, sx = 1, sy = 1, sz = 1) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.castShadow = true; return o; };
  function machine(build) {
    const holder = new THREE.Group();
    holder.scale.setScalar(RAID_SCALE);
    const inner = new THREE.Group();
    holder.add(inner);
    const extra = build(inner);
    let yaw = 0;
    return {
      object: holder, machine: true, ...extra,
      place(x, z, y = 0) { holder.position.set(x, y, z); },
      update(dt, speed, face) { if (face !== null && face !== undefined) { let d = face - yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); yaw += d * Math.min(1, dt * 4); holder.rotation.y = yaw; } extra.step?.(dt, speed); },
      play() {}, hold() {}, dispose() {},
    };
  }
  function siegeRam() {
    return machine((g) => {
      for (const sx of [-1, 1]) for (const sz of [-0.35, 0.35]) g.add(part(wheelGeo, dark, sx * 0.42, 0.2, sz));
      g.add(part(box, wood, 0, 0.35, 0, 0.75, 0.12, 1.1));
      for (const sx of [-1, 1]) g.add(part(box, dark, sx * 0.33, 0.7, 0, 0.08, 0.7, 1.0));
      const r1 = part(box, roof, -0.22, 1.08, 0, 0.55, 0.06, 1.2); r1.rotation.z = 0.6; g.add(r1);
      const r2 = part(box, roof, 0.22, 1.08, 0, 0.55, 0.06, 1.2); r2.rotation.z = -0.6; g.add(r2);
      const ram = part(logGeo, wood, 0, 0.62, 0.15);
      g.add(ram);
      g.add(part(new THREE.SphereGeometry(0.15, 8, 6), iron, 0, 0.62, 0.86));
      let t = 0;
      return { step(dt) { t += dt; ram.position.z = 0.15 + Math.max(0, Math.sin(t * 3)) * 0.25; } };
    });
  }
  function siegeCatapult() {
    return machine((g) => {
      for (const sx of [-1, 1]) for (const sz of [-0.35, 0.35]) g.add(part(wheelGeo, dark, sx * 0.4, 0.2, sz));
      g.add(part(box, wood, 0, 0.35, 0, 0.7, 0.12, 1.0));
      for (const sx of [-1, 1]) g.add(part(box, dark, sx * 0.25, 0.65, -0.05, 0.08, 0.6, 0.1));
      const arm = new THREE.Group();
      arm.position.set(0, 0.9, -0.05);
      arm.add(part(box, wood, 0, 0, 0.45, 0.08, 0.08, 1.0));
      arm.add(part(box, dark, 0, 0.05, 0.92, 0.22, 0.1, 0.22));
      g.add(arm);
      let swing = 0;
      return {
        arm,
        fire() { swing = 1; },
        step(dt) { swing = Math.max(0, swing - dt * 1.6); arm.rotation.x = -0.9 + Math.sin(Math.min(1, swing) * Math.PI) * 1.6; },
      };
    });
  }

  /* --- projectiles: pooled meshes by kind --- */
  const ballGeo = new THREE.SphereGeometry(0.11, 10, 8);
  const ballMat = new THREE.MeshStandardMaterial({ color: 0x2b2830, roughness: 0.5, metalness: 0.4 });
  const boulderGeo = new THREE.DodecahedronGeometry(0.2, 0);
  const boulderMat = new THREE.MeshStandardMaterial({ color: rgb(P.stoneDark ?? [120, 110, 100]), roughness: 0.9, flatShading: true });
  const glowTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const c = cv.getContext('2d');
    const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.3, 'rgba(255,255,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gr;
    c.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const glowColour = { orb: 0xc07bff, spark: 0x9fd8ff, frost: 0xbfe8ff, fireball: 0xff8a3a, bomb: 0xffb050 };
  const glowMats = new Map();
  const glowMat = (kind) => {
    if (!glowMats.has(kind)) glowMats.set(kind, new THREE.SpriteMaterial({ map: glowTex, color: glowColour[kind] ?? 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    return glowMats.get(kind);
  };
  const shotPool = new Map();   // kind -> [mesh]
  const shots = new Map();      // the battle's projectile object -> mesh
  function shotMesh(kind) {
    const pool = shotPool.get(kind);
    if (pool?.length) { const m = pool.pop(); m.visible = true; return m; }
    let m;
    if (kind === 'arrow') { m = cast.gear('arrow_bow'); m.scale.setScalar(0.55); }
    else if (kind === 'bolt') { m = cast.gear('arrow_crossbow'); m.scale.setScalar(0.6); }
    else if (kind === 'ball') m = new THREE.Mesh(ballGeo, ballMat);
    else if (kind === 'boulder') m = new THREE.Mesh(boulderGeo, boulderMat);
    else if (kind === 'bomb') { m = new THREE.Group(); m.add(new THREE.Mesh(ballGeo, ballMat)); const s = new THREE.Sprite(glowMat('bomb')); s.scale.set(0.3, 0.3, 1); s.position.y = 0.12; m.add(s); }
    else { m = new THREE.Sprite(glowMat(kind)); m.scale.set(0.55, 0.55, 1); }
    m.userData.kind = kind;
    group.add(m);
    return m;
  }
  function freeShot(m) {
    m.visible = false;
    const k = m.userData.kind;
    if (!shotPool.has(k)) shotPool.set(k, []);
    shotPool.get(k).push(m);
  }
  const ARC = { ball: 0.9, bomb: 1.4, boulder: 2.2, fireball: 0.8 };
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();

  /* --- where troops may land, on the ground: the field, red round every building --- */
  const PX = 8;   // texture pixels a tile
  const zoneCanvas = document.createElement('canvas');
  zoneCanvas.width = field * PX;
  zoneCanvas.height = field * PX;
  {
    // faint white over the field where troops may land, red round every building
    const c = zoneCanvas.getContext('2d');
    c.fillStyle = 'rgba(255,255,255,0.3)';
    c.fillRect(0, 0, zoneCanvas.width, zoneCanvas.height);
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = '#000';
    c.beginPath();
    for (const b of rects) c.rect((b.x + M - noDrop) * PX, (b.y + M - noDrop) * PX, (b.w + 2 * noDrop) * PX, (b.h + 2 * noDrop) * PX);
    c.fill('nonzero');
    c.globalCompositeOperation = 'source-over';
    // red, hatched, so it reads as "not here" and never as a patch of earth
    const red = (a) => `rgba(${P.negative[0]},${P.negative[1]},${P.negative[2]},${a})`;
    c.save();
    c.beginPath();
    for (const b of rects) c.rect((b.x + M - noDrop) * PX, (b.y + M - noDrop) * PX, (b.w + 2 * noDrop) * PX, (b.h + 2 * noDrop) * PX);
    c.fillStyle = red(0.55);
    c.fill('nonzero');
    c.clip('nonzero');
    c.strokeStyle = red(1);
    c.lineWidth = PX * 0.28;
    c.beginPath();
    for (let d = -zoneCanvas.height; d < zoneCanvas.width; d += PX * 0.9) { c.moveTo(d, 0); c.lineTo(d + zoneCanvas.height, zoneCanvas.height); }
    c.stroke();
    c.restore();
    // the field's edge, a bright rim
    c.strokeStyle = 'rgba(255,255,255,0.9)';
    c.lineWidth = 2;
    c.strokeRect(1, 1, zoneCanvas.width - 2, zoneCanvas.height - 2);
  }
  const zoneTex = new THREE.CanvasTexture(zoneCanvas);
  zoneTex.colorSpace = THREE.SRGBColorSpace;
  const zoneMat = new THREE.MeshBasicMaterial({ map: zoneTex, transparent: true, opacity: 0.38, toneMapped: false, fog: false, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const zoneMesh = new THREE.Mesh(new THREE.PlaneGeometry(field, field).rotateX(-Math.PI / 2), zoneMat);
  zoneMesh.position.set(field / 2 - M, 0.05, field / 2 - M);
  zoneMesh.renderOrder = 1;
  group.add(zoneMesh);

  /* --- the frame --- */

  const shotNow = new Set();    // unit ids that loosed a shot this frame
  const seen = new Set();

  return {
    /** A battle event (keep-battle passes them all): who shot, who was hit, who died. */
    event(e) {
      if (e.type === 'shot' && e.team === 'atk') {
        // the unit that shot: the nearest attacker standing where the shot left
        for (const [id, en] of live) if (en.team === 'atk' && Math.abs(en.fx - e.x) < 0.05 && Math.abs(en.fy - e.y) < 0.05) { shotNow.add(id); en.shotAt = now; en.actor.fire?.(); break; }
      }
      if (e.type === 'hitUnit') { const en = live.get(e.id); if (en) en.hitAt = now; }
      if (e.type === 'died') {
        const en = live.get(e.id);
        if (!en) return;
        live.delete(e.id);
        if (fallen.length >= MAX.fallen) { const old = fallen.shift(); release(old.entry.look, old.entry.actor); }
        if (en.actor.machine || en.actor.animal) { release(en.look, en.actor); return; }
        en.actor.play('Death_A', 0.1);
        fallen.push({ entry: en, at: now });
      }
    },

    /**
     * Each frame: the battle's state S, how far between ticks (alpha), the
     * clock (seconds), the view (cull what's off screen).
     */
    update({ S, alpha, t, view }) {
      const dt = Math.min(0.1, Math.max(0, t - now));
      now = t;
      seen.clear();
      let count = 0;
      for (const u of S.units) {
        if (!u.alive) continue;
        if (count >= MAX.people) break;
        count += 1;
        seen.add(u.id);
        let en = live.get(u.id);
        const fx = u.px + (u.x - u.px) * alpha;
        const fy = u.py + (u.y - u.py) * alpha;
        const x = fx - M;
        const z = fy - M;
        if (!en) {
          const actor = makeActor(u);
          if (!actor.object.parent) group.add(actor.object);
          en = { look: lookKey(u), actor, team: u.team, x, z, yaw: u.team === 'def' ? Math.PI : 0, shotAt: -1, hitAt: -1, fx, fy };
          live.set(u.id, en);
          actor.place(x, z, 0);
        }
        const dx = x - en.x;
        const dz = z - en.z;
        const step = Math.hypot(dx, dz);
        const moving = u.x !== u.px || u.y !== u.py;
        en.x = x; en.z = z; en.fx = u.x; en.fy = u.y;
        const lift = FLYERS.has(u.key) ? 1.6 : 0;
        en.actor.place(x, z, lift);
        const shown = !view || (x > view.x0 - 2 && x < view.x1 + 2 && z > view.z0 - 2 && z < view.z1 + 3);
        en.actor.object.visible = shown;
        if (!shown) continue;
        // facing: the way it's going, or what it's hitting
        let yaw = null;
        if (step > 0.002) yaw = Math.atan2(dx, dz);
        else if (u.attacking) {
          const foe = u.foe ? S.units.find((o) => o.id === u.foe) : null;
          if (foe) yaw = Math.atan2(foe.x - u.x, foe.y - u.y);
          else if (u.target >= 0 && u.targetX !== undefined) yaw = Math.atan2(u.targetX - u.x, u.targetY - u.y);
          else if (u.facing) yaw = u.facing > 0 ? Math.PI / 2 : -Math.PI / 2;
        }
        if (en.actor.animal) {
          en.actor.animal.setPose('walk');
          en.actor.animal.update(dt, moving ? step / Math.max(dt, 0.001) : 0, yaw);
          continue;
        }
        if (!en.actor.machine) {
          const recent = { shot: now - en.shotAt < 0.35 };
          const clip = now - en.hitAt < 0.25 && !moving && !u.attacking ? 'Hit_A' : clipFor(u, moving, en.actor.body, recent);
          en.actor.play(clip, 0.15);
        }
        en.actor.update(dt, moving ? step / Math.max(dt, 0.001) : 0, yaw);
      }
      // the gone without a death event (a wall breaker's blast): away
      for (const [id, en] of live) if (!seen.has(id)) { live.delete(id); release(en.look, en.actor); }
      // the fallen: the death plays out, then they sink and go
      for (let i = fallen.length - 1; i >= 0; i -= 1) {
        const f = fallen[i];
        const age = now - f.at;
        f.entry.actor.update(dt, 0, null);
        if (age > 1.6) f.entry.actor.object.position.y = -Math.min(1, (age - 1.6) / 1.2) * 0.9;
        if (age > 2.8) { fallen.splice(i, 1); f.entry.actor.object.position.y = 0; release(f.entry.look, f.entry.actor); }
      }
      shotNow.clear();

      // projectiles
      const active = new Set();
      let n = 0;
      for (const p of S.projectiles) {
        if (n >= MAX.shots) break;
        n += 1;
        active.add(p);
        let m = shots.get(p);
        if (!m) { m = shotMesh(p.kind); shots.set(p, m); }
        const ox = p.ox ?? p.x; const oy = p.oy ?? p.y;
        const px = ox + (p.x - ox) * alpha - M;
        const pz = oy + (p.y - oy) * alpha - M;
        // height: a straight shot at chest height; heavy shots arc by how far along they are
        const total = Math.hypot(p.tx - p.sx, p.ty - p.sy) || 1;
        const done = Math.min(1, Math.hypot(p.x - p.sx, p.y - p.sy) / total);
        const base = p.team === 'def' && !p.targetUnit ? 1.2 : p.team === 'def' ? 1.6 - done * 0.9 : 0.8 - done * 0.2;
        const y = base + Math.sin(done * Math.PI) * (ARC[p.kind] ?? 0.25) * Math.min(1.5, total / 4);
        if (m.isSprite || m.userData.kind === 'ball' || m.userData.kind === 'boulder' || m.userData.kind === 'bomb') m.position.set(px, y, pz);
        else {
          dir.set(p.tx - p.sx, 0, p.ty - p.sy).normalize();
          dir.y = Math.cos(done * Math.PI) * 0.35;
          dir.normalize();
          m.quaternion.setFromUnitVectors(up, dir);
          m.position.set(px, y, pz);
        }
      }
      for (const [p, m] of shots) if (!active.has(p)) { shots.delete(p); freeShot(m); }
    },

    /** The drop zone: shown while the battle runs, brighter while a card is picked. */
    zone(show, strong) {
      zoneMesh.visible = show;
      zoneMat.opacity = strong ? 0.8 : 0.38;
    },

    get counts() { return { people: live.size, fallen: fallen.length, shots: shots.size }; },

    dispose() {
      for (const en of live.values()) en.actor.dispose?.();
      for (const f of fallen) f.entry.actor.dispose?.();
      for (const pool of free.values()) for (const a of pool) a.dispose?.();
      live.clear(); free.clear(); fallen.length = 0; shots.clear(); shotPool.clear();
      stage.scene.remove(group);
      cast.dispose();
      for (const g of [box, wheelGeo, logGeo, ballGeo, boulderGeo]) g.dispose();
      for (const m of [wood, dark, roof, iron, ballMat, boulderMat, ...glowMats.values(), ...Object.values(mats)]) m.dispose();
      glowTex.dispose();
      zoneTex.dispose(); zoneMat.dispose(); zoneMesh.geometry.dispose();
      zoneCanvas.width = 0; zoneCanvas.height = 0;
    },
  };
}
