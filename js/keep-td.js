/**
 * The campaign battle: pure logic, no DOM.
 *
 * Enemies walk the map's road toward the keep; towers on build spots shoot
 * them; barracks soldiers, the hero and reinforcements stand in the road and
 * hold them; the player spends battle gold on towers and calls the waves.
 * Every number comes from BALANCE.campaign (keep-balance.js).
 *
 * The renderer (keep-campaign.js) reads the state to draw it and takes
 * events (shots, hits, deaths, explosions…) from drain() to turn into
 * effects and sounds. The battle steps in fixed 1/60s ticks, so speed
 * doesn't depend on the screen's refresh rate.
 *
 * Unlike a raid this isn't replayed or checked by the server (a campaign win
 * pays a small, capped amount; see sql/2026-11-kindlekeep-campaign.sql), so
 * it may use Math.random for spread.
 */

import { BALANCE, troopAt } from './keep-balance.js?v=52';
import { prepareMap, along } from './keep-maps.js?v=52';

const C = BALANCE.campaign;
const STEP = 1 / 60;
const RANGED = new Set(['archer', 'wizard', 'bomber', 'healer', 'scout']);

/** Distance as the battle measures it: the ground is drawn flattened by `depth`. */
function reach(ax, ay, bx, by) {
  return Math.hypot(bx - ax, (by - ay) / C.depth);
}

export function towerStats(kind, level) {
  const t = C.towers[kind];
  const i = Math.max(0, Math.min(level, t.cost.length) - 1);
  const pick = (v) => (Array.isArray(v) ? v[Math.min(i, v.length - 1)] : v);
  return {
    kind, level, name: t.name,
    cost: t.cost[i],
    nextCost: level < t.cost.length ? t.cost[level] : null,
    damage: pick(t.damage ?? 0),
    hitSpeed: pick(t.hitSpeed ?? 1),
    range: pick(t.range ?? 0),
    splash: pick(t.splash ?? 0),
    air: Boolean(t.air), ground: t.ground !== false,
    projectile: t.projectile ?? null, speed: t.speed ?? 0, type: t.type ?? 'physical',
    soldiers: t.soldiers ?? 0, soldierHp: pick(t.soldierHp ?? 0), soldierDamage: pick(t.soldierDamage ?? 0),
    respawn: t.respawn ?? 0,
  };
}

/** A hero's campaign stats, from its raid stats at its level. */
export function heroStats(key, level = 1) {
  const t = troopAt(key, level);
  const H = C.hero;
  const ranged = RANGED.has(key);
  return {
    key, level,
    hp: Math.round(t.health * H.health),
    damage: Math.round((t.damage || 0) * H.damage),
    heal: Math.round((t.heal || 0) * H.heal),
    hitSpeed: t.hitSpeed,
    range: ranged ? Math.min(H.maxRange, Math.max(56, t.range * H.tile)) : H.meleeRange,
    speed: H.speed * t.speed,
    flying: Boolean(t.flying),
    ranged,
    ability: C.abilities[key] ?? null,
  };
}

export function createBattle({ mapKey, heroKey = null, heroLevel = 1 }) {
  const map = prepareMap(mapKey);
  const plan = C.maps[mapKey];
  let nextId = 1;
  const events = [];
  const emit = (type, data = {}) => events.push({ type, ...data });

  const S = {
    t: 0,
    gold: plan.gold,
    lives: C.lives,
    wave: 0,                 // waves started so far
    waves: plan.waves.length,
    queue: [],               // spawns still to come: { at, kind, path }
    nextWaveAt: null,        // when the next wave starts by itself (null: waiting for the first call)
    over: null,              // 'won' | 'lost'
    enemies: [],
    towers: new Map(),       // spot index -> tower
    soldiers: [],
    projectiles: [],
    zones: [],               // ground effects that act over time (arrow rain, meteors falling)
    hero: null,
    spells: {
      meteor: { ready: C.spells.meteor.startCooldown, total: C.spells.meteor.cooldown },
      reinforce: { ready: C.spells.reinforce.startCooldown, total: C.spells.reinforce.cooldown },
    },
    stats: { kills: 0, leaked: 0, spent: 0 },
    map,
  };

  /* --- the hero --- */
  if (heroKey) {
    const st = heroStats(heroKey, heroLevel);
    S.hero = {
      id: nextId++, kind: 'hero', key: heroKey, stats: st,
      hp: st.hp, max: st.hp,
      x: map.heroStart.x, y: map.heroStart.y, dest: { ...map.heroStart },
      target: null, cd: 0, ability: st.ability ? 3 : null, abilityTotal: st.ability?.cooldown ?? 0,
      dead: 0, facing: 1, moving: false, attackT: 0, flash: 0,
    };
  }

  /* --- helpers --- */
  const enemyAt = (id) => S.enemies.find((e) => e.id === id && e.hp > 0) ?? null;
  const alive = () => S.enemies.filter((e) => e.hp > 0);

  function damage(e, amount, type, { source = null, knock = 0, quiet = false } = {}) {
    if (!e || e.hp <= 0) return 0;
    const def = C.enemies[e.kind];
    const cut = type === 'magic' ? def.resist ?? 0 : type === 'true' ? 0 : def.armor ?? 0;
    const dealt = Math.max(1, Math.round(amount * (1 - cut)));
    e.hp -= dealt;
    e.flash = 1;
    if (knock && !def.boss) {
      e.kb = Math.max(e.kb, knock * 3.2);
      e.vz = Math.max(e.vz, knock * 4);
    }
    if (!quiet) emit('hit', { x: e.x, y: e.y - def.size * 0.6, amount: dealt, type, armored: cut >= 0.5 && type !== 'magic', source });
    if (e.hp <= 0) kill(e);
    return dealt;
  }

  function kill(e) {
    const def = C.enemies[e.kind];
    e.hp = 0;
    S.gold += def.gold;
    S.stats.kills += 1;
    emit('death', { x: e.x, y: e.y, kind: e.kind, gold: def.gold, flying: Boolean(def.flying), boss: Boolean(def.boss), facing: e.facing });
    if (e.blocker) {
      const b = blockerById(e.blocker);
      if (b) b.target = null;
    }
    if (S.queue.length === 0 && alive().length === 0) emit('lastKill', { x: e.x, y: e.y, final: S.wave >= S.waves });
  }

  function blockerById(id) {
    if (S.hero && S.hero.id === id) return S.hero;
    return S.soldiers.find((s) => s.id === id) ?? null;
  }

  /* --- waves --- */
  function startWave() {
    if (S.wave >= S.waves || S.over) return false;
    const groups = plan.waves[S.wave];
    S.wave += 1;
    for (const [kind, count, gap, path, delay] of groups) {
      for (let i = 0; i < count; i += 1) {
        S.queue.push({ at: S.t + delay + i * gap, kind, path: Math.min(path, map.paths.length - 1) });
      }
    }
    S.queue.sort((a, b) => a.at - b.at);
    S.nextWaveAt = null;
    emit('wave', { n: S.wave, of: S.waves, boss: groups.some(([k]) => C.enemies[k]?.boss) });
    return true;
  }

  function spawn({ kind, path }) {
    const def = C.enemies[kind];
    const hp = Math.round(def.hp * plan.hp);
    const lane = def.boss ? 0 : (Math.random() - 0.5) * 18;
    const e = {
      id: nextId++, kind, path, d: -10, lane, hp, max: hp,
      x: 0, y: 0, z: 0, vz: 0, kb: 0, facing: 1,
      slow: 0, slowK: 1, stun: 0, root: 0, burn: 0,
      blocker: null, cd: def.hitSpeed, attackT: 0, flash: 0, healCd: def.heal?.every ?? 0, seed: Math.random() * 10,
    };
    place(e);
    S.enemies.push(e);
  }

  function place(e) {
    const p = along(map.paths[e.path], e.d);
    const nx = -p.dy;
    const ny = p.dx;
    e.x = p.x + nx * e.lane;
    e.y = p.y + ny * e.lane;
    if (Math.abs(p.dx) > 0.2) e.facing = p.dx > 0 ? 1 : -1;
  }

  /* --- towers --- */
  function build(spot, kind) {
    if (S.over) return { ok: false, reason: 'The battle is over.' };
    if (S.towers.has(spot)) return { ok: false, reason: 'Something already stands there.' };
    const st = towerStats(kind, 1);
    if (S.gold < st.cost) return { ok: false, reason: `You need ${st.cost - S.gold} more gold.` };
    S.gold -= st.cost;
    S.stats.spent += st.cost;
    const at = map.spots[spot];
    const tower = { id: nextId++, spot, kind, level: 1, spent: st.cost, cd: 0.4, x: at.x, y: at.y, target: null, aim: -0.6, attackT: 0, recoil: 0 };
    if (kind === 'barracks') {
      tower.rally = rallyFor(at);
      tower.squad = [];
      fillSquad(tower);
    }
    S.towers.set(spot, tower);
    emit('build', { spot, kind, x: at.x, y: at.y });
    return { ok: true };
  }

  function rallyFor(at) {
    // The nearest point of road to the barracks.
    let best = null;
    for (const p of map.paths) {
      for (let d = 0; d < p.length; d += 6) {
        const q = along(p, d);
        const dd = reach(at.x, at.y, q.x, q.y);
        if (!best || dd < best.dd) best = { x: q.x, y: q.y, dd };
      }
    }
    return { x: best.x, y: best.y };
  }

  function fillSquad(tower) {
    const st = towerStats('barracks', tower.level);
    while (tower.squad.length < st.soldiers) {
      const k = tower.squad.length;
      const s = {
        id: nextId++, kind: 'soldier', tower: tower.id, slot: k,
        hp: st.soldierHp, max: st.soldierHp, damage: st.soldierDamage, hitSpeed: C.towers.barracks.hitSpeed,
        x: tower.x, y: tower.y + 10, target: null, cd: 0, dead: 0, facing: 1, moving: false, attackT: 0, flash: 0,
      };
      tower.squad.push(s);
      S.soldiers.push(s);
    }
  }

  function upgrade(spot) {
    const tower = S.towers.get(spot);
    if (!tower) return { ok: false, reason: 'Nothing to upgrade there.' };
    const st = towerStats(tower.kind, tower.level);
    if (!st.nextCost) return { ok: false, reason: 'Already at its best.' };
    if (S.gold < st.nextCost) return { ok: false, reason: `You need ${st.nextCost - S.gold} more gold.` };
    S.gold -= st.nextCost;
    S.stats.spent += st.nextCost;
    tower.spent += st.nextCost;
    tower.level += 1;
    if (tower.kind === 'barracks') {
      const nst = towerStats('barracks', tower.level);
      for (const s of tower.squad) {
        s.max = nst.soldierHp;
        s.damage = nst.soldierDamage;
        if (!s.dead) s.hp = s.max;
      }
    }
    emit('upgrade', { spot, kind: tower.kind, level: tower.level, x: tower.x, y: tower.y });
    return { ok: true };
  }

  function sell(spot) {
    const tower = S.towers.get(spot);
    if (!tower) return { ok: false, reason: 'Nothing to sell there.' };
    const back = Math.round(tower.spent * C.sellBack);
    S.gold += back;
    if (tower.squad) {
      for (const s of tower.squad) {
        const e = s.target ? enemyAt(s.target) : null;
        if (e && e.blocker === s.id) e.blocker = null;
      }
      S.soldiers = S.soldiers.filter((s) => s.tower !== tower.id);
    }
    S.towers.delete(spot);
    emit('sell', { spot, gold: back, x: tower.x, y: tower.y });
    return { ok: true, gold: back };
  }

  function setRally(spot, x, y) {
    const tower = S.towers.get(spot);
    if (!tower?.squad) return { ok: false };
    const st = towerStats('barracks', tower.level);
    const range = C.towers.barracks.range;
    if (reach(tower.x, tower.y, x, y) > range) return { ok: false, reason: 'Too far from the barracks.' };
    tower.rally = { x, y };
    for (const s of tower.squad) {
      const e = s.target ? enemyAt(s.target) : null;
      if (e && e.blocker === s.id) e.blocker = null;
      s.target = null;
    }
    void st;
    emit('rally', { x, y });
    return { ok: true };
  }

  /* --- the hero --- */
  function moveHero(x, y) {
    const h = S.hero;
    if (!h || h.dead > 0 || S.over) return { ok: false };
    h.dest = { x: Math.max(16, Math.min(384, x)), y: Math.max(30, Math.min(690, y)) };
    const e = h.target ? enemyAt(h.target) : null;
    if (e && e.blocker === h.id) e.blocker = null;
    h.target = null;
    emit('heroMove', { x: h.dest.x, y: h.dest.y });
    return { ok: true };
  }

  /** The enemy with the most others round it, within `range` of (x, y). */
  function crowd(x, y, range, radius, { air = true } = {}) {
    let best = null;
    for (const e of alive()) {
      if (!air && C.enemies[e.kind].flying) continue;
      if (reach(x, y, e.x, e.y) > range) continue;
      let n = 0;
      for (const o of alive()) if (reach(e.x, e.y, o.x, o.y) < radius) n += 1;
      if (!best || n > best.n || (n === best.n && e.d > best.e.d)) best = { e, n };
    }
    return best?.e ?? null;
  }

  function useAbility() {
    const h = S.hero;
    if (!h || !h.stats.ability || S.over) return { ok: false };
    if (h.dead > 0) return { ok: false, reason: `${h.key === 'healer' ? 'She' : 'Your hero'} is back in ${Math.ceil(h.dead)}s.` };
    if (h.ability > 0) return { ok: false, reason: `Ready in ${Math.ceil(h.ability)}s.` };
    const A = h.stats.ability;
    const lv = 1 + (h.stats.level - 1) * 0.12;   // abilities grow with the hero
    const enemiesNear = (x, y, r) => alive().filter((e) => reach(x, y, e.x, e.y) < r);
    let fired = false;
    switch (h.key) {
      case 'knight': {
        for (const e of enemiesNear(h.x, h.y, A.radius)) damage(e, A.damage * lv, 'physical', { knock: A.knockback, source: 'ability' });
        emit('ability', { key: h.key, x: h.x, y: h.y, r: A.radius });
        fired = true;
        break;
      }
      case 'archer': {
        const t = crowd(h.x, h.y, A.range, A.radius);
        if (!t) break;
        S.zones.push({ kind: 'arrows', x: t.x, y: t.y, r: A.radius, left: A.arrows, every: 0.07, cd: 0.25, damage: A.damage * lv });
        emit('ability', { key: h.key, x: t.x, y: t.y, r: A.radius, from: { x: h.x, y: h.y } });
        fired = true;
        break;
      }
      case 'scout': {
        const t = alive().filter((e) => reach(h.x, h.y, e.x, e.y) < A.range).sort((a, b) => b.hp - a.hp)[0];
        if (!t) break;
        damage(t, A.damage * lv, 'physical', { knock: 20, source: 'ability' });
        t.stun = Math.max(t.stun, A.stun);
        emit('ability', { key: h.key, x: t.x, y: t.y, r: 30, from: { x: h.x, y: h.y } });
        fired = true;
        break;
      }
      case 'rogue': {
        const t = crowd(h.x, h.y, A.range, 60, { air: false });
        if (!t) break;
        const line = alive().filter((e) => !C.enemies[e.kind].flying && reach(t.x, t.y, e.x, e.y) < 70)
          .sort((a, b) => reach(h.x, h.y, a.x, a.y) - reach(h.x, h.y, b.x, b.y)).slice(0, A.targets);
        for (const e of line) damage(e, A.damage * lv, 'physical', { source: 'ability' });
        emit('ability', { key: h.key, x: t.x, y: t.y, r: 40, from: { x: h.x, y: h.y }, path: line.map((e) => ({ x: e.x, y: e.y })) });
        h.x = t.x; h.y = t.y; h.dest = { x: t.x, y: t.y };
        fired = true;
        break;
      }
      case 'bomber': {
        const t = crowd(h.x, h.y, A.range, A.radius);
        if (!t) break;
        S.projectiles.push({ id: nextId++, kind: 'bigbomb', x: h.x, y: h.y - 20, sx: h.x, sy: h.y - 20, tx: t.x, ty: t.y, t: 0, dur: 0.9, arc: 90, damage: A.damage * lv, splash: A.radius, type: 'physical', knock: A.knockback, air: true });
        emit('throw', { key: h.key });
        fired = true;
        break;
      }
      case 'healer': {
        const friends = [h, ...S.soldiers.filter((s) => !s.dead)].filter((f) => reach(h.x, h.y, f.x, f.y) < A.radius);
        for (const f of friends) f.hp = Math.min(f.max, f.hp + A.heal * lv);
        for (const e of enemiesNear(h.x, h.y, A.radius * 1.2)) { e.slow = A.slowFor; e.slowK = A.slow; }
        emit('ability', { key: h.key, x: h.x, y: h.y, r: A.radius });
        emit('heal', { x: h.x, y: h.y, amount: Math.round(A.heal * lv) });
        fired = true;
        break;
      }
      case 'giant': {
        const t = crowd(h.x, h.y, A.range, A.radius, { air: false });
        if (!t) break;
        S.projectiles.push({ id: nextId++, kind: 'boulder', x: h.x, y: h.y - 30, sx: h.x, sy: h.y - 30, tx: t.x, ty: t.y, t: 0, dur: 0.8, arc: 70, damage: A.damage * lv, splash: A.radius, type: 'physical', stun: A.stun, knock: 20, air: false });
        emit('throw', { key: h.key });
        fired = true;
        break;
      }
      case 'wizard': {
        let from = { x: h.x, y: h.y - 30 };
        let t = crowd(h.x, h.y, A.range, A.hop);
        if (!t) break;
        const hit = new Set();
        const chain = [];
        for (let i = 0; i < A.chains && t; i += 1) {
          chain.push({ x1: from.x, y1: from.y, x2: t.x, y2: t.y - 14 });
          damage(t, A.damage * lv, 'magic', { source: 'ability' });
          hit.add(t.id);
          from = { x: t.x, y: t.y - 14 };
          const last = t;
          t = alive().filter((e) => !hit.has(e.id) && reach(last.x, last.y, e.x, e.y) < A.hop)
            .sort((a, b) => reach(last.x, last.y, a.x, a.y) - reach(last.x, last.y, b.x, b.y))[0] ?? null;
        }
        emit('lightning', { chain });
        emit('ability', { key: h.key, x: h.x, y: h.y, r: 0 });
        fired = true;
        break;
      }
      case 'ram': {
        // Charge back up the nearest road, bowling over everything on it.
        const path = map.paths[0];
        let bestD = 0;
        let bestDist = Infinity;
        for (let d = 0; d < path.length; d += 8) {
          const q = along(path, d);
          const dd = reach(h.x, h.y, q.x, q.y);
          if (dd < bestDist) { bestDist = dd; bestD = d; }
        }
        const end = along(path, Math.max(0, bestD - A.length));
        const start = along(path, bestD);
        for (const e of alive()) {
          if (C.enemies[e.kind].flying || e.path !== 0) continue;
          if (e.d <= bestD + 10 && e.d >= bestD - A.length - 10) damage(e, A.damage * lv, 'physical', { knock: A.knockback, source: 'ability' });
        }
        emit('charge', { x1: start.x, y1: start.y, x2: end.x, y2: end.y });
        h.x = end.x; h.y = end.y; h.dest = { x: end.x, y: end.y };
        emit('ability', { key: h.key, x: end.x, y: end.y, r: 30 });
        fired = true;
        break;
      }
      case 'golem': {
        for (const e of enemiesNear(h.x, h.y, A.radius)) {
          if (C.enemies[e.kind].flying) continue;
          damage(e, A.damage * lv, 'physical', { source: 'ability' });
          e.root = Math.max(e.root, A.root);
        }
        emit('ability', { key: h.key, x: h.x, y: h.y, r: A.radius });
        fired = true;
        break;
      }
      default: break;
    }
    if (!fired) return { ok: false, reason: 'No enemies in reach.' };
    h.ability = A.cooldown;
    h.attackT = 0.5;
    return { ok: true };
  }

  /* --- spells --- */
  function castSpell(key, x, y) {
    const sp = S.spells[key];
    if (!sp || S.over) return { ok: false };
    if (sp.ready > 0) return { ok: false, reason: `Ready in ${Math.ceil(sp.ready)}s.` };
    if (key === 'meteor') {
      const M = C.spells.meteor;
      for (let i = 0; i < M.meteors; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * M.spread;
        S.zones.push({ kind: 'meteor', x: x + Math.cos(a) * r, y: y + Math.sin(a) * r * C.depth, fall: 0.75, at: S.t + i * 0.2, damage: M.damage, r: M.radius, knock: M.knockback });
      }
      emit('spell', { key, x, y });
    } else if (key === 'reinforce') {
      const R = C.spells.reinforce;
      for (let i = 0; i < R.count; i += 1) {
        S.soldiers.push({
          id: nextId++, kind: 'militia', tower: null, home: { x: x + (i ? 14 : -14), y }, life: R.lifetime,
          hp: R.hp, max: R.hp, damage: R.damage, hitSpeed: R.hitSpeed,
          x: x + (i ? 14 : -14), y: y - 30, drop: 0.4, target: null, cd: 0, dead: 0, facing: 1, moving: false, attackT: 0, flash: 0,
        });
      }
      emit('spell', { key, x, y });
    }
    sp.ready = sp.total;
    return { ok: true };
  }

  function callWave() {
    if (S.over) return { ok: false };
    if (S.queue.length) return { ok: false, reason: 'This wave is still coming.' };
    if (S.wave >= S.waves) return { ok: false, reason: 'That was the last wave.' };
    let bonus = 0;
    if (S.nextWaveAt !== null) {
      bonus = Math.max(0, Math.ceil((S.nextWaveAt - S.t) * C.earlyBonusPerSecond));
      S.gold += bonus;
    }
    startWave();
    if (bonus) emit('early', { gold: bonus });
    return { ok: true, bonus };
  }

  /* ============================================================ tick == */

  function tick() {
    const dt = STEP;
    S.t += dt;

    // spawns
    while (S.queue.length && S.queue[0].at <= S.t) spawn(S.queue.shift());
    if (!S.queue.length && S.nextWaveAt === null && S.wave > 0 && S.wave < S.waves) S.nextWaveAt = S.t + C.waveGap;
    if (S.nextWaveAt !== null && S.t >= S.nextWaveAt) startWave();

    // spells and abilities cool down
    for (const sp of Object.values(S.spells)) sp.ready = Math.max(0, sp.ready - dt);
    const h = S.hero;
    if (h) {
      if (h.ability !== null) h.ability = Math.max(0, h.ability - dt);
      if (h.dead > 0) {
        h.dead -= dt;
        if (h.dead <= 0) {
          h.dead = 0;
          h.hp = h.max;
          h.x = h.dest.x;
          h.y = h.dest.y;
          emit('heroBack', { x: h.x, y: h.y });
        }
      }
    }

    // enemies
    for (const e of S.enemies) {
      if (e.hp <= 0) continue;
      const def = C.enemies[e.kind];
      e.flash = Math.max(0, e.flash - dt * 5);
      e.attackT = Math.max(0, e.attackT - dt);
      if (e.slow > 0) e.slow -= dt; else e.slowK = 1;
      if (e.stun > 0) e.stun -= dt;
      if (e.root > 0) e.root -= dt;
      // knocked back and up
      if (e.kb > 0) {
        e.d -= e.kb * dt;
        e.kb = Math.max(0, e.kb - 260 * dt);
      }
      if (e.vz > 0 || e.z > 0) {
        e.z += e.vz * dt;
        e.vz -= 700 * dt;
        if (e.z <= 0) { e.z = 0; e.vz = 0; }
      }
      // a hexer mends its friends
      if (def.heal) {
        e.healCd -= dt;
        if (e.healCd <= 0) {
          e.healCd = def.heal.every;
          let healed = false;
          for (const o of S.enemies) {
            if (o.hp > 0 && o !== e && o.hp < o.max && reach(e.x, e.y, o.x, o.y) < def.heal.radius) {
              o.hp = Math.min(o.max, o.hp + def.heal.amount * plan.hp);
              healed = true;
            }
          }
          if (healed) { emit('hex', { x: e.x, y: e.y, r: def.heal.radius }); e.attackT = 0.5; }
        }
      }
      const held = e.blocker ? blockerById(e.blocker) : null;
      const stopped = e.stun > 0 || e.root > 0;
      if (held && !held.dead && reach(e.x, e.y, held.x, held.y) < 26) {
        // fight back
        e.cd -= dt;
        if (e.cd <= 0 && !stopped) {
          e.cd = def.hitSpeed;
          e.attackT = 0.4;
          held.hp -= def.damage * (plan.hp > 1 ? Math.sqrt(plan.hp) : 1);
          held.flash = 1;
          if (held.hp <= 0) down(held);
        }
        e.facing = held.x > e.x ? 1 : -1;
      } else if (!stopped) {
        if (held && held.dead) e.blocker = null;
        e.d += def.speed * (e.slow > 0 ? e.slowK : 1) * dt;
      }
      place(e);
      if (e.d >= map.exitAt[e.path]) {
        e.hp = 0;
        S.lives = Math.max(0, S.lives - def.lives);
        S.stats.leaked += 1;
        emit('leak', { lives: def.lives, x: e.x, y: e.y });
        if (S.lives <= 0 && !S.over) { S.over = 'lost'; emit('lost'); }
        else if (S.queue.length === 0 && alive().length === 0) emit('lastKill', { x: e.x, y: e.y, final: S.wave >= S.waves, leak: true });
      }
    }

    // blockers: soldiers, militia and the hero take on enemies
    for (const s of S.soldiers) stepBlocker(s, dt);
    if (h && h.dead <= 0) stepHero(h, dt);

    // militia go home when their time is up
    for (const s of S.soldiers) {
      if (s.kind === 'militia') {
        s.life -= dt;
        if (s.life <= 0 && !s.gone) {
          s.gone = true;
          const e = s.target ? enemyAt(s.target) : null;
          if (e && e.blocker === s.id) e.blocker = null;
          emit('poof', { x: s.x, y: s.y });
        }
      }
    }
    S.soldiers = S.soldiers.filter((s) => !s.gone);

    // towers
    for (const tw of S.towers.values()) stepTower(tw, dt);

    // projectiles
    for (const p of S.projectiles) stepProjectile(p, dt);
    S.projectiles = S.projectiles.filter((p) => !p.done);

    // zones: arrow rain, meteors on their way down
    for (const z of S.zones) {
      if (z.kind === 'arrows') {
        z.cd -= dt;
        while (z.cd <= 0 && z.left > 0) {
          z.cd += z.every;
          z.left -= 1;
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * z.r;
          const x = z.x + Math.cos(a) * r;
          const y = z.y + Math.sin(a) * r * C.depth;
          S.projectiles.push({ id: nextId++, kind: 'rain', x: x - 60, y: y - 160, sx: x - 60, sy: y - 160, tx: x, ty: y, t: 0, dur: 0.35, arc: 0, damage: z.damage, splash: 22, type: 'physical', air: true });
        }
        if (z.left <= 0) z.done = true;
      } else if (z.kind === 'meteor') {
        if (S.t >= z.at && !z.launched) {
          z.launched = true;
          S.projectiles.push({ id: nextId++, kind: 'meteor', x: z.x - 140, y: z.y - 420, sx: z.x - 140, sy: z.y - 420, tx: z.x, ty: z.y, t: 0, dur: z.fall, arc: 0, damage: z.damage, splash: z.r, type: 'physical', knock: z.knock, air: true, burn: true });
          z.done = true;
        }
      }
    }
    S.zones = S.zones.filter((z) => !z.done);

    // fallen enemies leave the list
    S.enemies = S.enemies.filter((e) => e.hp > 0);

    // the end
    if (!S.over && S.wave >= S.waves && !S.queue.length && S.enemies.length === 0) {
      S.over = 'won';
      emit('won', { stars: stars() });
    }
  }

  function down(b) {
    if (b === S.hero) {
      b.dead = C.hero.respawn;
      b.hp = 0;
      emit('heroDown', { x: b.x, y: b.y });
    } else if (b.kind === 'militia') {
      b.gone = true;
      emit('poof', { x: b.x, y: b.y });
    } else {
      b.dead = C.towers.barracks.respawn;
      b.hp = 0;
      emit('soldierDown', { x: b.x, y: b.y });
    }
    const e = b.target ? enemyAt(b.target) : null;
    if (e && e.blocker === b.id) e.blocker = null;
    b.target = null;
  }

  /** Where a soldier stands when nobody needs fighting. */
  function post(s) {
    if (s.kind === 'militia') return s.home;
    const tower = [...S.towers.values()].find((t) => t.id === s.tower);
    if (!tower) return { x: s.x, y: s.y };
    const offsets = [[0, -8], [-16, 6], [16, 6]];
    const [ox, oy] = offsets[s.slot % 3];
    return { x: tower.rally.x + ox, y: tower.rally.y + oy };
  }

  function engageRange(s) {
    if (s.kind === 'militia') return C.spells.reinforce.range;
    return C.towers.barracks.range * 0.75;
  }

  function stepBlocker(s, dt) {
    s.flash = Math.max(0, (s.flash ?? 0) - dt * 5);
    s.attackT = Math.max(0, s.attackT - dt);
    if (s.drop > 0) { s.drop -= dt; return; }
    if (s.dead > 0) {
      s.dead -= dt;
      if (s.dead <= 0) {
        const tower = [...S.towers.values()].find((t) => t.id === s.tower);
        s.dead = 0;
        s.hp = s.max;
        if (tower) { s.x = tower.x; s.y = tower.y + 8; }
      }
      return;
    }
    let e = s.target ? enemyAt(s.target) : null;
    if (!e) {
      s.target = null;
      const home = post(s);
      const free = alive().filter((o) => !C.enemies[o.kind].flying && !o.blocker && reach(home.x, home.y, o.x, o.y) < engageRange(s))
        .sort((a, b) => b.d - a.d)[0];
      if (free) {
        free.blocker = s.id;
        s.target = free.id;
        e = free;
      }
    }
    const goal = e ? { x: e.x + (e.x > s.x ? -14 : 14), y: e.y } : post(s);
    const dist = Math.hypot(goal.x - s.x, goal.y - s.y);
    s.moving = dist > 2;
    if (dist > 2) {
      const sp = 60 * dt;
      s.x += ((goal.x - s.x) / dist) * Math.min(sp, dist);
      s.y += ((goal.y - s.y) / dist) * Math.min(sp, dist);
      s.facing = goal.x > s.x ? 1 : goal.x < s.x ? -1 : s.facing;
    }
    if (e && reach(s.x, s.y, e.x, e.y) < 26) {
      s.facing = e.x > s.x ? 1 : -1;
      s.cd -= dt;
      if (s.cd <= 0) {
        s.cd = s.hitSpeed;
        s.attackT = 0.45;
        damage(e, s.damage, 'physical', { quiet: false, source: 'soldier' });
        emit('clash', { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 - 12 });
      }
    }
  }

  function stepHero(h, dt) {
    const st = h.stats;
    h.flash = Math.max(0, h.flash - dt * 5);
    h.attackT = Math.max(0, h.attackT - dt);
    // Walking to where it was sent: no fighting on the way.
    const toDest = Math.hypot(h.dest.x - h.x, h.dest.y - h.y);
    let e = h.target ? enemyAt(h.target) : null;
    if (toDest > 4 && !e) {
      const sp = st.speed * dt;
      h.x += ((h.dest.x - h.x) / toDest) * Math.min(sp, toDest);
      h.y += ((h.dest.y - h.y) / toDest) * Math.min(sp, toDest);
      h.facing = h.dest.x > h.x ? 1 : h.dest.x < h.x ? -1 : h.facing;
      h.moving = true;
      return;
    }
    h.moving = false;
    // slow regeneration while nothing is near
    if (!e) h.hp = Math.min(h.max, h.hp + h.max * 0.02 * dt);
    if (!e) {
      const cand = alive().filter((o) => reach(h.dest.x, h.dest.y, o.x, o.y) < C.hero.aggro + (st.ranged ? st.range * 0.6 : 0)
        && (st.ranged || st.flying || !C.enemies[o.kind].flying)
        && (st.ranged || !o.blocker || o.blocker === h.id))
        .sort((a, b) => b.d - a.d)[0];
      if (cand) {
        h.target = cand.id;
        e = cand;
        if (!st.ranged && !C.enemies[cand.kind].flying) cand.blocker = h.id;
      }
    }
    if (!e) {
      // healer mends wounded soldiers even with no enemy about
      return;
    }
    const d = reach(h.x, h.y, e.x, e.y);
    if (!st.ranged && d > 22) {
      const sp = st.speed * dt;
      const gx = e.x + (e.x > h.x ? -16 : 16);
      const dd = Math.hypot(gx - h.x, e.y - h.y) || 1;
      h.x += ((gx - h.x) / dd) * Math.min(sp, dd);
      h.y += ((e.y - h.y) / dd) * Math.min(sp, dd);
      h.moving = true;
      h.facing = e.x > h.x ? 1 : -1;
      // Don't chase too far from where it was sent.
      if (reach(h.x, h.y, h.dest.x, h.dest.y) > C.hero.aggro * 1.6) {
        if (e.blocker === h.id) e.blocker = null;
        h.target = null;
      }
      return;
    }
    if (st.ranged && d > st.range) {
      h.target = null;
      return;
    }
    h.facing = e.x > h.x ? 1 : -1;
    h.cd -= dt;
    if (h.cd <= 0) {
      h.cd = st.hitSpeed;
      h.attackT = 0.5;
      if (h.key === 'healer') {
        for (const f of [h, ...S.soldiers.filter((s) => !s.dead)]) {
          if (reach(h.x, h.y, f.x, f.y) < st.range) f.hp = Math.min(f.max, f.hp + st.heal);
        }
        launch({ kind: 'light', from: h, to: e, damage: Math.max(6, st.heal * 0.5), type: 'magic', air: true });
      } else if (st.ranged) {
        const kind = h.key === 'archer' ? 'arrow' : h.key === 'wizard' ? 'spark' : h.key === 'bomber' ? 'bomb' : 'dart';
        launch({ kind, from: h, to: e, damage: st.damage, type: h.key === 'wizard' ? 'magic' : 'physical', splash: h.key === 'bomber' || h.key === 'wizard' ? 36 : 0, air: true });
      } else {
        damage(e, st.damage, 'physical', { knock: h.key === 'golem' || h.key === 'giant' ? 10 : 0, source: 'hero' });
        emit('clash', { x: (h.x + e.x) / 2, y: (h.y + e.y) / 2 - 14, heavy: h.key === 'golem' || h.key === 'giant' || h.key === 'ram' });
      }
    }
  }

  function launch({ kind, from, to, damage: dmg, type, splash = 0, air = true, arc = null }) {
    const sx = from.x;
    const sy = from.y - (from.kind === 'tower' ? 44 : 22);
    const dist = Math.hypot(to.x - sx, to.y - sy);
    const speed = { arrow: 560, ball: 300, orb: 380, spark: 420, bomb: 260, dart: 520, light: 400 }[kind] ?? 400;
    S.projectiles.push({
      id: nextId++, kind, x: sx, y: sy, sx, sy, target: to.id, tx: to.x, ty: to.y,
      t: 0, dur: Math.max(0.12, dist / speed), arc: arc ?? (kind === 'ball' || kind === 'bomb' ? Math.min(80, dist * 0.35) : kind === 'arrow' ? dist * 0.12 : 0),
      damage: dmg, splash, type, air,
    });
    emit('shot', { kind, x: sx, y: sy });
  }

  function stepTower(tw, dt) {
    tw.attackT = Math.max(0, tw.attackT - dt);
    tw.recoil = Math.max(0, tw.recoil - dt * 4);
    if (tw.kind === 'barracks') {
      for (const s of tw.squad) if (!S.soldiers.includes(s)) S.soldiers.push(s);
      return;
    }
    const st = towerStats(tw.kind, tw.level);
    tw.cd -= dt;
    // the first enemy along the road that it can hit
    let target = tw.target ? enemyAt(tw.target) : null;
    if (target && (reach(tw.x, tw.y, target.x, target.y) > st.range || (!st.air && C.enemies[target.kind].flying))) target = null;
    if (!target) {
      target = alive().filter((e) => reach(tw.x, tw.y, e.x, e.y) <= st.range && (C.enemies[e.kind].flying ? st.air : st.ground))
        .sort((a, b) => b.d - a.d)[0] ?? null;
      tw.target = target?.id ?? null;
    }
    if (target) tw.aim = Math.atan2(target.y - tw.y, target.x - tw.x);
    if (target && tw.cd <= 0) {
      tw.cd = st.hitSpeed;
      tw.attackT = 0.5;
      tw.recoil = 1;
      launch({ kind: st.projectile, from: { ...tw, kind: 'tower' }, to: target, damage: st.damage, type: st.type, splash: st.splash, air: st.air });
    }
  }

  function stepProjectile(p, dt) {
    p.t += dt;
    const tgt = p.target ? enemyAt(p.target) : null;
    if (tgt) { p.tx = tgt.x; p.ty = tgt.y - (C.enemies[tgt.kind].flying ? 40 : 12); }
    const k = Math.min(1, p.t / p.dur);
    p.px = p.x; p.py = p.y;
    p.x = p.sx + (p.tx - p.sx) * k;
    p.y = p.sy + (p.ty - p.sy) * k - Math.sin(k * Math.PI) * (p.arc ?? 0);
    if (k < 1) return;
    p.done = true;
    if (p.splash) {
      for (const e of alive()) {
        if (!p.air && C.enemies[e.kind].flying) continue;
        const d = reach(p.tx, p.ty, e.x, e.y);
        if (d < p.splash) {
          damage(e, p.damage * (d < p.splash * 0.4 ? 1 : 0.6), p.type, { knock: p.knock ?? (p.kind === 'ball' ? 12 : 0), source: p.kind });
          if (p.stun) e.stun = Math.max(e.stun, p.stun);
          if (p.burn) e.burn = 2;
        }
      }
      emit('explode', { x: p.tx, y: p.ty, r: p.splash, kind: p.kind, big: p.kind === 'meteor' || p.kind === 'bigbomb' || p.kind === 'boulder' });
    } else if (tgt) {
      damage(tgt, p.damage, p.type, { source: p.kind });
      emit('impact', { x: p.tx, y: p.ty, kind: p.kind });
    } else {
      emit('impact', { x: p.tx, y: p.ty, kind: p.kind, miss: true });
    }
  }

  function stars() {
    if (S.lives >= C.starLives.three) return 3;
    if (S.lives >= C.starLives.two) return 2;
    return 1;
  }

  let carry = 0;
  return {
    state: S,
    map,
    /** Advances real seconds (already scaled for slow motion and speed). */
    step(seconds) {
      if (S.over && S.over !== 'won') return;
      carry += Math.min(seconds, 0.25);
      while (carry >= STEP) {
        carry -= STEP;
        if (S.over) break;
        tick();
      }
    },
    drain() { return events.splice(0, events.length); },
    build, upgrade, sell, setRally, moveHero, useAbility, castSpell, callWave,
    stars,
    towerStats,
    /** Seconds until the next wave starts by itself, or null. */
    nextWaveIn: () => (S.nextWaveAt === null ? null : Math.max(0, S.nextWaveAt - S.t)),
    earlyBonus: () => (S.nextWaveAt === null ? 0 : Math.max(0, Math.ceil((S.nextWaveAt - S.t) * C.earlyBonusPerSecond))),
  };
}
