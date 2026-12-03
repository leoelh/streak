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

import { loadCast, SIZES, createAnimal, animalMaterials, heroLook, bodiesFor, wildLookKey } from './keep-actors.js?v=110';

const FLYERS = new Set(['scout', 'skyrider']);
const MAX = { people: 70, shots: 90, fallen: 24 };
/** A raid is seen from further out than the keep: everyone on the field is drawn this much bigger. */
const RAID_SCALE = 1.3;

/** The clip for a person by what it's doing (the battle's unit): its own look's attack, shot and stance. */
function clipFor(u, moving, look, events) {
  if (moving) return 'Running_A';
  if (u.attacking) {
    if (u.targets === 'allies') return 'Ranged_Magic_Spellcasting';
    if (events?.shot && look.shot) return look.shot;
    return look.attack ?? 'Melee_1H_Attack_Chop';
  }
  return look.idle === 'Melee_2H_Idle' || look.idle === 'Melee_Blocking' || look.idle === 'Melee_Unarmed_Idle' ? look.idle : 'Idle_A';
}

export async function createRaid3d(stage, { margin, P, field, rects = [], noDrop = 2, keys = [], wild = false }) {
  const { THREE } = stage;
  const cast = await loadCast(stage);
  // the bodies this raid's heroes, guards and what they call up are made of (the Skeletons only if needed)
  // (a Wild lands camp's guards are skeletons: wild_spearman…)
  const guardKeys = ['spearman', 'archerguard', 'knightguard'];
  await cast.need(bodiesFor([...keys, 'mossling', 'stoneling', 'skeleton', ...guardKeys, ...(wild ? guardKeys.map(wildLookKey) : [])]));
  const lookOf = (u) => (wild && u.team === 'def' && u.ref !== 'hero' ? wildLookKey(u.key) : u.key);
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
  const lookKey = (u) => `${lookOf(u)}:${u.team}`;
  function makeActor(u) {
    const key = lookKey(u);
    const pool = free.get(key);
    if (pool?.length) { const a = pool.pop(); a.object.visible = true; return a; }
    if (u.key === 'wolf') return { animal: createAnimal(THREE, 'dog', mats), get object() { return this.animal.object; } };
    if (u.key === 'batteringram') return siegeRam();
    if (u.key === 'catapult') return siegeCatapult();
    const actor = cast.hero(lookOf(u), (u.team === 'def' && u.ref !== 'hero' ? SIZES.guard : SIZES.hero) * RAID_SCALE);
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

  /* --- damage: cracks, smoke, fire, dust. Fixed pools of sprites, each with its own material (opacity), made once --- */
  const paint = (w, h, fn) => {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    fn(cv.getContext('2d'), w, h);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { tex, cv };
  };
  // jagged dark cracks, on a clear ground
  const crackArt = paint(64, 64, (c) => {
    c.strokeStyle = 'rgba(30,22,26,0.9)';
    c.lineCap = 'round';
    let r = 7;
    const rnd = () => { r = (r * 9301 + 49297) % 233280; return r / 233280; };
    for (let k = 0; k < 3; k += 1) {
      let x = 32; let y = 30;
      c.lineWidth = 3 - k * 0.7;
      c.beginPath(); c.moveTo(x, y);
      for (let i = 0; i < 6; i += 1) { x += (rnd() - 0.5) * 18; y += (k - 1) * 4 + (rnd() - 0.3) * 9; c.lineTo(x, y); }
      c.stroke();
    }
  });
  // a flame: a teardrop, white-gold at its heart
  const flameArt = paint(48, 72, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h * 0.68, 2, w / 2, h * 0.6, h * 0.55);
    g.addColorStop(0, 'rgba(255,250,210,1)');
    g.addColorStop(0.35, 'rgba(255,190,70,0.95)');
    g.addColorStop(0.7, 'rgba(240,90,30,0.6)');
    g.addColorStop(1, 'rgba(200,40,20,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(w / 2, 2);
    c.bezierCurveTo(w * 0.95, h * 0.45, w * 0.95, h * 0.95, w / 2, h - 2);
    c.bezierCurveTo(w * 0.05, h * 0.95, w * 0.05, h * 0.45, w / 2, 2);
    c.fill();
  });
  function spritePool(n, base) {
    const list = [];
    for (let i = 0; i < n; i += 1) {
      const sp = new THREE.Sprite(base.clone());
      sp.visible = false;
      sp.renderOrder = 3;
      group.add(sp);
      list.push(sp);
    }
    let used = 0;
    return {
      begin() { used = 0; },
      put(x, y, z, sx, sy, opacity, rot = 0) {
        if (used >= list.length) return;
        const sp = list[used];
        used += 1;
        sp.visible = true;
        sp.position.set(x, y, z);
        sp.scale.set(sx, sy, 1);
        sp.material.opacity = opacity;
        sp.material.rotation = rot;
      },
      end() { for (let i = used; i < list.length; i += 1) list[i].visible = false; },
      dispose() { for (const sp of list) sp.material.dispose(); base.dispose(); },
    };
  }
  const CAP = { cracks: 40, smoke: 70, fire: 50, dust: 90 };
  const cracks = spritePool(CAP.cracks, new THREE.SpriteMaterial({ map: crackArt.tex, transparent: true, depthWrite: false }));
  const smoke = spritePool(CAP.smoke, new THREE.SpriteMaterial({ map: glowTex, color: 0x3a3438, transparent: true, depthWrite: false }));
  const fire = spritePool(CAP.fire, new THREE.SpriteMaterial({ map: flameArt.tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const dust = spritePool(CAP.dust, new THREE.SpriteMaterial({ map: glowTex, color: rgb(P.dirtLight ?? [214, 190, 150]), transparent: true, depthWrite: false }));
  const clouds = [];   // { x, z, size, at }: dust clouds, at most 14
  // Your troops stand on a soft ring (one instanced mesh, one draw call), so they read apart from the defenders.
  const ringMesh = new THREE.InstancedMesh(
    new THREE.RingGeometry(0.3, 0.42, 28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: rgb(P.positive ?? [80, 190, 110]), transparent: true, opacity: 0.55, depthWrite: false }),
    MAX.people,
  );
  ringMesh.count = 0;
  ringMesh.renderOrder = 2;
  ringMesh.frustumCulled = false;
  group.add(ringMesh);
  const ringM = new THREE.Matrix4();
  // Level of detail: zoomed right out, nobody on the field casts a shadow (they're specks anyway)
  let farLod = false;
  const shadowsOn = (obj, on) => obj.traverse((o) => { if (o.isMesh) o.castShadow = on; });
  const hash = (n) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
  const NO_DAMAGE = new Set(['wall', 'trap', 'tarpit', 'spiketrap', 'bombtrap']);

  /** Cracks, then smoke, then fire on every building by how hurt it is. */
  function damage(buildings, heightOf, t, low) {
    cracks.begin(); smoke.begin(); fire.begin();
    for (const b of buildings) {
      if (b.destroyed || b.passive || b.trap || NO_DAMAGE.has(b.type) || !b.maxHp) continue;
      const hp = b.hp / b.maxHp;
      if (hp >= 0.75) continue;
      const x = b.cx - M;
      const z = b.cy - M;
      const top = heightOf?.(b.id) ?? 1;
      const w = Math.min(b.w, b.h);
      const sd = hash(b.x * 31 + b.y);
      // cracks on its front, more as it weakens
      cracks.put(x - w * 0.18, top * 0.45, z + b.h * 0.42, w * 0.5, w * 0.5, 0.9, sd * 6);
      if (hp < 0.5) cracks.put(x + w * 0.22, top * 0.62, z + b.h * 0.4, w * 0.42, w * 0.42, 0.85, sd * 3 + 2);
      if (hp < 0.3) cracks.put(x + w * 0.02, top * 0.28, z + b.h * 0.45, w * 0.46, w * 0.46, 0.9, sd * 5 + 1);
      // smoke off the top, darker and thicker as it weakens
      if (hp < 0.55) {
        const n = low ? 2 : hp < 0.3 ? 5 : 3;
        for (let k = 0; k < n; k += 1) {
          const ph = (t * 0.45 + k / n + sd) % 1;
          const s = (0.5 + ph * 1.4) * (0.6 + w * 0.25);
          smoke.put(x + (sd - 0.5) * w * 0.4 + ph * 0.5, top * 0.85 + ph * 2.2, z - ph * 0.3, s, s, (1 - ph) * (hp < 0.3 ? 0.75 : 0.5), ph * 2);
        }
      }
      // fire: flames licking up its walls
      if (hp < 0.35) {
        const n = low ? 2 : hp < 0.15 ? 5 : 3;
        for (let k = 0; k < n; k += 1) {
          const fx = x + (hash(sd * 50 + k) - 0.5) * w * 0.8;
          const fz = z + (hash(sd * 70 + k) - 0.3) * b.h * 0.6;
          const flick = 0.8 + Math.sin(t * 14 + k * 2.1 + sd * 9) * 0.15 + Math.sin(t * 23 + k) * 0.08;
          const s = (0.45 + w * 0.12) * flick;
          fire.put(fx, top * (0.35 + hash(sd * 90 + k) * 0.5) + s * 0.5, fz, s * 0.75, s * 1.15, 0.95);
        }
      }
    }
    cracks.end(); smoke.end(); fire.end();
  }

  /** Dust clouds: where something fell, a ring of dust that billows out and settles. */
  function dustUpdate(t) {
    dust.begin();
    for (let i = clouds.length - 1; i >= 0; i -= 1) {
      const c = clouds[i];
      const age = t - c.at;
      if (age > 2.2) { clouds.splice(i, 1); continue; }
      const p = age / 2.2;
      const n = c.n;
      for (let k = 0; k < n; k += 1) {
        const a = (k / n) * Math.PI * 2 + c.spin;
        const r = c.size * (0.25 + Math.sqrt(p) * 0.6);
        const s = c.size * (0.7 + p * 1.0);
        dust.put(c.x + Math.cos(a) * r, 0.3 + p * c.size * 0.45 + (k % 2) * 0.25, c.z + Math.sin(a) * r * 0.8, s, s * 0.85, Math.min(1, (1 - p) * 1.6) * 0.95, a);
      }
    }
    dust.end();
  }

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
      if (e.type === 'destroyed' && e.kind !== 'trap') this.dust(e.x - M, e.y - M, e.kind === 'wall' ? 1 : e.big ? 2.6 : 1.6);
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
    /** A dust cloud (tiles, plot coordinates; size in tiles). */
    dust(x, z, size = 1.5) {
      if (clouds.length >= 14) clouds.shift();
      clouds.push({ x, z, size, at: now, n: size > 2 ? 11 : 7, spin: Math.random() * 6 });
    },

    update({ S, alpha, t, view, buildings, heightOf, low = false }) {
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
          const clip = now - en.hitAt < 0.25 && !moving && !u.attacking ? 'Hit_A' : clipFor(u, moving, en.actor.look ?? heroLook(u.key), recent);
          en.actor.play(clip, 0.15);
        }
        en.actor.update(dt, moving ? step / Math.max(dt, 0.001) : 0, yaw);
      }
      // the gone without a death event (a wall breaker's blast): away
      for (const [id, en] of live) if (!seen.has(id)) { live.delete(id); release(en.look, en.actor); }
      // the rings under your troops, and shadows by how far out the camera is
      let rn = 0;
      const far = Boolean(view && view.s < 0.6);
      for (const en of live.values()) {
        if (far !== farLod || en.lod !== far) { shadowsOn(en.actor.object, !far); en.lod = far; }
        if (en.team !== 'atk' || !en.actor.object.visible || rn >= MAX.people) continue;
        const sc = en.actor.machine ? 2.2 : 1;
        ringM.makeScale(sc, 1, sc);
        ringM.setPosition(en.x, 0.04, en.z);
        ringMesh.setMatrixAt(rn, ringM);
        rn += 1;
      }
      farLod = far;
      ringMesh.count = rn;
      ringMesh.instanceMatrix.needsUpdate = true;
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

      if (buildings) damage(buildings, heightOf, t, low);
      dustUpdate(t);
    },

    /** The drop zone: shown while the battle runs, brighter while a card is picked. */
    zone(show, strong) {
      zoneMesh.visible = show;
      zoneMat.opacity = strong ? 0.8 : 0.38;
    },

    get counts() { return { people: live.size, fallen: fallen.length, shots: shots.size, clouds: clouds.length }; },

    dispose() {
      ringMesh.geometry.dispose();
      ringMesh.material.dispose();
      ringMesh.dispose?.();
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
      for (const p of [cracks, smoke, fire, dust]) p.dispose();
      for (const a of [crackArt, flameArt]) { a.tex.dispose(); a.cv.width = 0; a.cv.height = 0; }
      clouds.length = 0;
      zoneCanvas.width = 0; zoneCanvas.height = 0;
    },
  };
}
