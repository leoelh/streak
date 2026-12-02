/**
 * The campaign battle: pure logic, no DOM.
 *
 * Enemies walk a level's road toward the keep; towers on build spots shoot
 * them; barracks soldiers, the hero and reinforcements stand in the road and
 * hold them; the player spends battle gold on towers (three levels, then one
 * of two specials) and calls the waves. A level comes from keep-levels.js;
 * every number comes from BALANCE.campaign (keep-balance.js).
 *
 * The same engine runs campaign levels (normal, heroic, iron), the Daily
 * map, Endless (waves never stop, mutations stack) and the Weekly boss (the
 * score is the damage dealt to a boss too strong to kill).
 *
 * The renderer (keep-campaign.js) reads the state and takes events (shots,
 * hits, deaths…) from drain() to turn into effects and sounds. It steps in
 * fixed 1/60s ticks, so speed doesn't depend on the screen. What a battle
 * pays is the server's to decide, so this may use Math.random for spread.
 */

import { BALANCE, troopAt } from './keep-balance.js?v=106';
import { prepareLevelMap, along } from './keep-maps.js?v=106';

const C = BALANCE.campaign;
const STEP = 1 / 60;
const RANGED = new Set(['archer', 'wizard', 'bomber', 'healer', 'scout', 'firemage', 'frostwitch', 'monk']);
/** Heroes whose basic move is to heal, not hit. */
const HEALERS = new Set(['healer', 'monk']);
/** Heroes who swing something heavy. */
const HEAVY = new Set(['golem', 'giant', 'ram', 'stonegolem']);

/** Distance as the battle measures it: the ground is drawn flattened by `depth`. */
function reach(ax, ay, bx, by) {
  return Math.hypot(bx - ax, (by - ay) / C.depth);
}

/** An enemy kind's definition: a regular kind, or 'boss:<key>'. */
export function enemyDef(kind) {
  return kind.startsWith('boss:') ? { ...C.bosses[kind.slice(5)], boss: true, threat: 0 } : C.enemies[kind];
}

/** A tower's numbers at a level (1–3), or with a special (level 4). */
export function towerStats(kind, level, special = null) {
  const t = C.towers[kind];
  const i = Math.max(0, Math.min(level, 3) - 1);
  const pick = (v) => (Array.isArray(v) ? v[Math.min(i, v.length - 1)] : v);
  const sp = special ? t.specials.find((s) => s.key === special) : null;
  const base = {
    kind, level, special: null, name: t.name,
    cost: t.cost[i],
    nextCost: level < 3 ? t.cost[level] : null,
    specials: level === 3 && !sp ? t.specials : [],
    damage: pick(t.damage ?? 0),
    hitSpeed: pick(t.hitSpeed ?? 1),
    range: pick(t.range ?? 0),
    splash: pick(t.splash ?? 0),
    air: Boolean(t.air), ground: t.ground !== false,
    projectile: t.projectile ?? null, type: t.type ?? 'physical',
    soldiers: t.soldiers ?? 0, soldierHp: pick(t.soldierHp ?? 0), soldierDamage: pick(t.soldierDamage ?? 0),
    respawn: t.respawn ?? 0, shots: 1, crit: null, burn: null, slow: null, armor: 0, shoot: 0,
  };
  if (!sp) return base;
  return { ...base, ...sp, kind, level: 4, special: sp.key, name: sp.name, nextCost: null, specials: [] };
}

/** A hero's campaign level from its campaign XP. */
export function heroLevelFor(xp = 0) {
  const L = C.hero.xpLevels;
  let n = 1;
  for (let i = 1; i < L.length; i += 1) if (xp >= L[i]) n = i + 1;
  return n;
}

/** A hero's campaign stats, from its raid stats at its level, grown by its campaign level. */
export function heroStats(key, level = 1, xp = 0) {
  const t = troopAt(key, level);
  const H = C.hero;
  const ranged = RANGED.has(key);
  const campLevel = heroLevelFor(xp);
  const grow = 1 + H.perLevel * (campLevel - 1);
  return {
    key, level, campLevel, grow,
    hp: Math.round(t.health * H.health * grow),
    damage: Math.round((t.damage || 0) * H.damage * grow),
    heal: Math.round((t.heal || 0) * H.heal * grow),
    hitSpeed: t.hitSpeed,
    range: ranged ? Math.min(H.maxRange, Math.max(56, t.range * H.tile)) : H.meleeRange,
    speed: H.speed * t.speed,
    flying: Boolean(t.flying),
    ranged,
    ability: C.abilities[key] ?? null,
  };
}

export function createBattle({ spec, heroKey = null, heroLevel = 1, heroXp = 0 }) {
  const map = prepareLevelMap(spec);
  let nextId = 1;
  const events = [];
  const emit = (type, data = {}) => events.push({ type, ...data });
  const endless = Boolean(spec.endless);
  const weekly = Boolean(spec.weekly);

  const S = {
    t: 0,
    gold: spec.gold,
    lives: spec.lives,
    maxLives: spec.lives,
    wave: 0,                         // waves started so far
    waves: endless ? Infinity : spec.waves.length,
    queue: [],                       // spawns still to come: { at, kind, path, wave }
    nextWaveAt: null,                // when the next wave starts by itself (null: waiting for the first call)
    over: null,                      // 'won' | 'lost'
    enemies: [],
    towers: new Map(),               // spot index -> tower
    soldiers: [],
    projectiles: [],
    zones: [],
    hero: null,
    mutations: [],
    spells: {
      meteor: { ready: C.spells.meteor.startCooldown, total: C.spells.meteor.cooldown },
      reinforce: { ready: C.spells.reinforce.startCooldown, total: C.spells.reinforce.cooldown },
    },
    stats: { kills: 0, leaked: 0, spent: 0, bossDamage: 0 },
    map,
    spec,
  };

  if (heroKey) {
    const st = heroStats(heroKey, heroLevel, heroXp);
    S.hero = {
      id: nextId++, kind: 'hero', key: heroKey, stats: st,
      hp: st.hp, max: st.hp,
      x: map.heroStart.x, y: map.heroStart.y, dest: { ...map.heroStart },
      target: null, cd: 0, ability: st.ability ? 3 : null, abilityTotal: st.ability?.cooldown ?? 0,
      dead: 0, facing: 1, moving: false, attackT: 0, flash: 0, armor: 0,
    };
  }

  /* --- helpers --- */
  const enemyAt = (id) => S.enemies.find((e) => e.id === id && e.hp > 0) ?? null;
  const targetable = (e) => e.hp > 0 && !e.under;
  const alive = () => S.enemies.filter(targetable);
  const living = () => S.enemies.filter((e) => e.hp > 0);
  // Endless mutations stack: armour and shields add up, the rest multiply.
  const mut = (field, fallback) => S.mutations.reduce((v, m) => (m[field] === undefined ? v : field === 'armor' || field === 'shield' ? v + m[field] : v * m[field]), fallback);

  function damage(e, amount, type, { source = null, knock = 0, quiet = false } = {}) {
    if (!e || e.hp <= 0 || e.under) return 0;
    const def = e.def;
    let dealt = amount;
    // A shield soaks first; magic breaks it twice as fast; true damage ignores it.
    if (e.shield > 0 && type !== 'true') {
      const mult = type === 'magic' ? 2 : 1;
      const soak = Math.min(e.shield, dealt * mult);
      e.shield -= soak;
      dealt -= soak / mult;
      // Breaking a boss's shield counts as damage to it (the weekly boss's score).
      if (def.boss) S.stats.bossDamage += soak / mult;
      if (e.shield <= 0) emit('shieldBreak', { x: e.x, y: e.y - def.size * 0.6 });
      if (dealt <= 0.01) {
        e.flash = 0.6;
        if (!quiet) emit('hit', { x: e.x, y: e.y - def.size * 0.6, amount: Math.round(soak / mult), type: 'shield' });
        return 0;
      }
    }
    const cut = type === 'magic' ? def.resist ?? 0 : type === 'true' ? 0 : Math.min(0.85, (def.armor ?? 0) + mut('armor', 0));
    dealt = Math.max(1, Math.round(dealt * (1 - cut)));
    if (def.boss) S.stats.bossDamage += Math.min(dealt, e.hp);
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
    const def = e.def;
    e.hp = 0;
    const gold = Math.round((def.gold ?? 0) * spec.bounty);
    S.gold += gold;
    S.stats.kills += 1;
    emit('death', { x: e.x, y: e.y, kind: e.kind, gold, flying: Boolean(def.flying), boss: Boolean(def.boss), facing: e.facing });
    if (e.blocker) {
      const b = blockerById(e.blocker);
      if (b) b.target = null;
    }
    if (def.split) {
      for (let i = 0; i < def.split.count; i += 1) {
        spawn({ kind: def.split.into, path: e.path, wave: e.wave }, { d: e.d - i * 10, lane: (i - (def.split.count - 1) / 2) * 9 });
      }
      emit('split', { x: e.x, y: e.y });
    }
    if (weekly && def.boss) endBattle('won');
    else if (S.queue.length === 0 && living().length === 0) emit('lastKill', { x: e.x, y: e.y, final: !endless && S.wave >= S.waves });
  }

  function blockerById(id) {
    if (S.hero && S.hero.id === id) return S.hero;
    return S.soldiers.find((s) => s.id === id) ?? null;
  }

  /** Keeps the items that pass, in order, in the same array: a tick allocates no new lists. */
  function prune(list, keep) {
    let n = 0;
    for (let i = 0; i < list.length; i += 1) if (keep(list[i])) list[n++] = list[i];
    list.length = n;
  }

  function endBattle(result) {
    if (S.over) return;
    S.over = result;
    emit(result, { stars: result === 'won' ? stars() : 0 });
  }

  /* --- waves --- */
  function startWave() {
    if (S.wave >= S.waves || S.over) return false;
    const n = S.wave;
    if (endless) {
      const before = S.mutations.length;
      S.mutations = spec.mutationsAt(n);
      if (S.mutations.length > before) emit('mutation', { mutation: S.mutations[S.mutations.length - 1], n: S.mutations.length });
    }
    const groups = endless ? spec.waveAt(n) : spec.waves[n];
    S.wave += 1;
    for (const [kind, count, gap, path, delay] of groups) {
      for (let i = 0; i < count; i += 1) {
        S.queue.push({ at: S.t + delay + i * gap * mut('gap', 1), kind, path: Math.min(path, map.paths.length - 1), wave: n });
      }
    }
    S.queue.sort((a, b) => a.at - b.at);
    S.nextWaveAt = null;
    emit('wave', { n: S.wave, of: S.waves, boss: groups.some(([k]) => k.startsWith('boss:')) && !weekly });
    return true;
  }

  function spawn({ kind, path, wave }, { d = -10, lane = null } = {}) {
    const def = enemyDef(kind);
    // Bosses are already as strong as their world: only tier and heroic grow them.
    let hp = def.hp * (def.boss ? spec.bossHp ?? 1 : spec.hp) * mut('hp', 1);
    if (endless) hp *= 1 + (spec.hpPerWave ?? 0) * wave;
    hp = Math.round(hp);
    const e = {
      id: nextId++, kind, def, path, wave, d, lane: lane ?? (def.boss ? 0 : (Math.random() - 0.5) * 18), hp, max: hp,
      x: 0, y: 0, z: 0, vz: 0, kb: 0, facing: 1,
      slow: 0, slowK: 1, stun: 0, root: 0, burn: 0, burnDps: 0,
      shield: 0, shieldMax: 0, under: false, burrowed: false,
      blocker: null, cd: def.hitSpeed, attackT: 0, flash: 0, healCd: def.heal?.every ?? 0, seed: Math.random() * 10,
      timers: {}, enraged: false,
    };
    if (def.boss && def.shield) e.shield = def.shield.amount * spec.hp;
    else if (def.shield) e.shield = def.shield * spec.hp;
    e.shield += mut('shield', 0);
    e.shieldMax = e.shield;
    place(e);
    S.enemies.push(e);
    if (def.boss) emit('boss', { name: def.name, kind });
  }

  function place(e) {
    const p = along(map.paths[e.path], e.d);
    e.x = p.x - p.dy * e.lane;
    e.y = p.y + p.dx * e.lane;
    if (Math.abs(p.dx) > 0.2) e.facing = p.dx > 0 ? 1 : -1;
  }

  /* --- towers --- */
  const canBuild = (kind) => !spec.iron || spec.iron === kind;

  function build(spot, kind) {
    if (S.over) return { ok: false, reason: 'The battle is over.' };
    if (S.towers.has(spot)) return { ok: false, reason: 'Something already stands there.' };
    if (!canBuild(kind)) return { ok: false, reason: `Iron challenge: ${C.towers[spec.iron].plural} only.` };
    const st = towerStats(kind, 1);
    if (S.gold < st.cost) return { ok: false, reason: `You need ${st.cost - S.gold} more gold.` };
    S.gold -= st.cost;
    S.stats.spent += st.cost;
    const at = map.spots[spot];
    const tower = { id: nextId++, spot, kind, level: 1, special: null, spent: st.cost, cd: 0.4, x: at.x, y: at.y, target: null, aim: -0.6, attackT: 0, recoil: 0, frozen: 0 };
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
    const st = towerStats('barracks', tower.level, tower.special);
    const kind = tower.special === 'knights' ? 'soldierKnight' : tower.special === 'rangers' ? 'ranger' : 'soldier';
    // A special changes the squad: send the old one home and muster the new.
    if (tower.squad.length && (tower.squad.length !== st.soldiers || tower.squad[0].kind !== kind)) {
      for (const s of tower.squad) {
        const e = s.target ? enemyAt(s.target) : null;
        if (e && e.blocker === s.id) e.blocker = null;
      }
      S.soldiers = S.soldiers.filter((s) => s.tower !== tower.id);
      tower.squad = [];
    }
    while (tower.squad.length < st.soldiers) {
      const s = {
        id: nextId++, kind, tower: tower.id, slot: tower.squad.length,
        hp: st.soldierHp, max: st.soldierHp, damage: st.soldierDamage, hitSpeed: C.towers.barracks.hitSpeed, armor: st.armor ?? 0, shoot: st.shoot ?? 0,
        x: tower.x, y: tower.y + 10, target: null, cd: 0, dead: 0, facing: 1, moving: false, attackT: 0, flash: 0,
      };
      tower.squad.push(s);
      S.soldiers.push(s);
    }
    for (const s of tower.squad) {
      s.max = st.soldierHp; s.damage = st.soldierDamage; s.armor = st.armor ?? 0; s.shoot = st.shoot ?? 0;
      if (!s.dead) s.hp = s.max;
    }
  }

  function upgrade(spot, special = null) {
    const tower = S.towers.get(spot);
    if (!tower) return { ok: false, reason: 'Nothing to upgrade there.' };
    const st = towerStats(tower.kind, tower.level, tower.special);
    let cost;
    if (special) {
      const sp = st.specials.find((x) => x.key === special);
      if (!sp) return { ok: false, reason: 'Not available yet.' };
      cost = sp.cost;
    } else {
      if (!st.nextCost) return { ok: false, reason: 'Already at its best.' };
      cost = st.nextCost;
    }
    if (S.gold < cost) return { ok: false, reason: `You need ${cost - S.gold} more gold.` };
    S.gold -= cost;
    S.stats.spent += cost;
    tower.spent += cost;
    if (special) { tower.special = special; tower.level = 4; } else tower.level += 1;
    if (tower.kind === 'barracks') fillSquad(tower);
    emit('upgrade', { spot, kind: tower.kind, level: tower.level, special, x: tower.x, y: tower.y });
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
    if (reach(tower.x, tower.y, x, y) > C.towers.barracks.range) return { ok: false, reason: 'Too far from the barracks.' };
    tower.rally = { x, y };
    for (const s of tower.squad) {
      const e = s.target ? enemyAt(s.target) : null;
      if (e && e.blocker === s.id) e.blocker = null;
      s.target = null;
    }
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
    const list = alive();
    for (const e of list) {
      if (!air && e.def.flying) continue;
      if (reach(x, y, e.x, e.y) > range) continue;
      let n = 0;
      for (const o of list) if (reach(e.x, e.y, o.x, o.y) < radius) n += 1;
      if (!best || n > best.n || (n === best.n && e.d > best.e.d)) best = { e, n };
    }
    return best?.e ?? null;
  }

  function useAbility() {
    const h = S.hero;
    if (!h || !h.stats.ability || S.over) return { ok: false };
    if (h.dead > 0) return { ok: false, reason: `Your hero is back in ${Math.ceil(h.dead)}s.` };
    if (h.ability > 0) return { ok: false, reason: `Ready in ${Math.ceil(h.ability)}s.` };
    const A = h.stats.ability;
    const lv = (1 + (h.stats.level - 1) * 0.12) * h.stats.grow;
    const enemiesNear = (x, y, r) => alive().filter((e) => reach(x, y, e.x, e.y) < r);
    let fired = false;
    switch (A.as ?? h.key) {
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
        const line = alive().filter((e) => !e.def.flying && reach(t.x, t.y, e.x, e.y) < 70)
          .sort((a, b) => reach(h.x, h.y, a.x, a.y) - reach(h.x, h.y, b.x, b.y)).slice(0, A.targets);
        for (const e of line) damage(e, A.damage * lv, 'physical', { source: 'ability' });
        emit('ability', { key: h.key, x: t.x, y: t.y, r: 40, from: { x: h.x, y: h.y } });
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
        let best = { p: 0, d: 0, dist: Infinity };
        map.paths.forEach((path, pi) => {
          for (let d = 0; d < path.length; d += 8) {
            const q = along(path, d);
            const dd = reach(h.x, h.y, q.x, q.y);
            if (dd < best.dist) best = { p: pi, d, dist: dd };
          }
        });
        const path = map.paths[best.p];
        const end = along(path, Math.max(0, best.d - A.length));
        const start = along(path, best.d);
        for (const e of alive()) {
          if (e.def.flying || e.path !== best.p) continue;
          if (e.d <= best.d + 10 && e.d >= best.d - A.length - 10) damage(e, A.damage * lv, 'physical', { knock: A.knockback, source: 'ability' });
        }
        emit('charge', { x1: start.x, y1: start.y, x2: end.x, y2: end.y });
        h.x = end.x; h.y = end.y; h.dest = { x: end.x, y: end.y };
        emit('ability', { key: h.key, x: end.x, y: end.y, r: 30 });
        fired = true;
        break;
      }
      case 'golem': {
        for (const e of enemiesNear(h.x, h.y, A.radius)) {
          if (e.def.flying) continue;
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
          hp: R.hp, max: R.hp, damage: R.damage, hitSpeed: R.hitSpeed, armor: 0, shoot: 0,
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

  function bossMechanics(e, dt) {
    const def = e.def;
    const T = e.timers;
    for (const m of def.mechanics ?? []) {
      if (m === 'summon') {
        T.summon = (T.summon ?? def.summon.every * 0.6) - dt;
        if (T.summon <= 0) {
          T.summon = def.summon.every;
          for (let i = 0; i < def.summon.count; i += 1) spawn({ kind: def.summon.kind, path: e.path, wave: e.wave }, { d: e.d + 20 + i * 12 });
          emit('summon', { x: e.x, y: e.y, r: 50 });
        }
      } else if (m === 'enrage') {
        if (!e.enraged && e.hp < e.max * 0.5) { e.enraged = true; emit('enrage', { x: e.x, y: e.y, name: def.name }); }
      } else if (m === 'shield') {
        T.shield = (T.shield ?? def.shield.every) - dt;
        if (T.shield <= 0) {
          T.shield = def.shield.every;
          e.shield = def.shield.amount * spec.hp;
          e.shieldMax = e.shield;
          emit('shieldUp', { x: e.x, y: e.y });
        }
      } else if (m === 'freeze') {
        T.freeze = (T.freeze ?? def.freeze.every * 0.7) - dt;
        if (T.freeze <= 0) {
          T.freeze = def.freeze.every;
          const tw = [...S.towers.values()].filter((t) => !t.frozen).sort((a, b) => reach(e.x, e.y, a.x, a.y) - reach(e.x, e.y, b.x, b.y))[0];
          if (tw) { tw.frozen = def.freeze.seconds; emit('freeze', { x: tw.x, y: tw.y, from: { x: e.x, y: e.y } }); }
        }
      } else if (m === 'burrow') {
        T.burrow = (T.burrow ?? def.burrow.every) - dt;
        if (!e.under && T.burrow <= 0) {
          e.under = true; e.burrowLeft = def.burrow.seconds; T.burrow = def.burrow.every;
          if (e.blocker) { const b = blockerById(e.blocker); if (b) b.target = null; e.blocker = null; }
          emit('burrow', { x: e.x, y: e.y });
        }
        if (e.under && e.burrowLeft !== undefined) {
          e.burrowLeft -= dt;
          if (e.burrowLeft <= 0) { e.under = false; e.burrowLeft = undefined; emit('surface', { x: e.x, y: e.y }); }
        }
      } else if (m === 'heal') {
        T.heal = (T.heal ?? def.heal.every) - dt;
        if (T.heal <= 0) {
          T.heal = def.heal.every;
          for (const o of S.enemies) {
            if (o.hp > 0 && reach(e.x, e.y, o.x, o.y) < def.heal.radius) o.hp = Math.min(o.max, o.hp + def.heal.amount * spec.hp);
          }
          emit('hex', { x: e.x, y: e.y, r: def.heal.radius });
        }
      }
    }
  }

  function tick() {
    const dt = STEP;
    S.t += dt;

    while (S.queue.length && S.queue[0].at <= S.t) spawn(S.queue.shift());
    const gap = (spec.waveGap ?? C.waveGap) * (endless ? mut('gap', 1) : 1);
    if (!S.queue.length && S.nextWaveAt === null && S.wave > 0 && S.wave < S.waves) S.nextWaveAt = S.t + gap;
    if (S.nextWaveAt !== null && S.t >= S.nextWaveAt) startWave();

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

    const speedMut = mut('speed', 1);
    for (const e of S.enemies) {
      if (e.hp <= 0) continue;
      const def = e.def;
      e.flash = Math.max(0, e.flash - dt * 5);
      e.attackT = Math.max(0, e.attackT - dt);
      if (e.slow > 0) e.slow -= dt; else e.slowK = 1;
      if (e.stun > 0) e.stun -= dt;
      if (e.root > 0) e.root -= dt;
      if (e.burn > 0) {
        e.burn -= dt;
        e.burnTick = (e.burnTick ?? 0) - dt;
        if (e.burnTick <= 0) {
          e.burnTick = 0.5;
          damage(e, e.burnDps * 0.5, 'true', { quiet: true });
          if (e.hp <= 0) continue;
        }
      }
      if (e.kb > 0) {
        e.d -= e.kb * dt;
        e.kb = Math.max(0, e.kb - 260 * dt);
      }
      if (e.vz > 0 || e.z > 0) {
        e.z += e.vz * dt;
        e.vz -= 700 * dt;
        if (e.z <= 0) { e.z = 0; e.vz = 0; }
      }
      if (def.boss) bossMechanics(e, dt);
      else if (def.heal) {
        e.healCd -= dt;
        if (e.healCd <= 0) {
          e.healCd = def.heal.every;
          let healed = false;
          for (const o of S.enemies) {
            if (o.hp > 0 && o !== e && o.hp < o.max && reach(e.x, e.y, o.x, o.y) < def.heal.radius) {
              o.hp = Math.min(o.max, o.hp + def.heal.amount * spec.hp);
              healed = true;
            }
          }
          if (healed) { emit('hex', { x: e.x, y: e.y, r: def.heal.radius }); e.attackT = 0.5; }
        }
      }
      // A burrower dives under part of the road and comes up further on.
      if (def.burrow && !def.boss) {
        const len = map.paths[e.path].length;
        const from = len * def.burrow.at;
        const to = from + len * def.burrow.skip;
        if (!e.burrowed && !e.under && e.d >= from && e.d < to) {
          e.under = true;
          e.burrowed = true;
          if (e.blocker) { const b = blockerById(e.blocker); if (b) b.target = null; e.blocker = null; }
          emit('burrow', { x: e.x, y: e.y });
        } else if (e.under && e.d >= to) {
          e.under = false;
          emit('surface', { x: e.x, y: e.y });
        }
      }
      const held = e.blocker ? blockerById(e.blocker) : null;
      const stopped = e.stun > 0 || e.root > 0;
      let speed = def.speed * spec.speed * speedMut * (e.slow > 0 ? e.slowK : 1) * (e.enraged ? C.generator.enrage : 1);
      if (e.under && def.burrow && !def.boss) speed *= def.burrow.speed;
      if (held && !held.dead && !e.under && reach(e.x, e.y, held.x, held.y) < 26) {
        e.cd -= dt;
        if (e.cd <= 0 && !stopped) {
          e.cd = def.hitSpeed;
          e.attackT = 0.4;
          held.hp -= def.damage * Math.sqrt(spec.hp) * (1 - (held.armor ?? 0));
          held.flash = 1;
          if (held.hp <= 0) down(held);
        }
        e.facing = held.x > e.x ? 1 : -1;
      } else if (!stopped) {
        if (held && held.dead) e.blocker = null;
        e.d += speed * dt;
      }
      place(e);
      if (e.d >= map.exitAt[e.path]) {
        e.hp = 0;
        S.lives = Math.max(0, S.lives - def.lives);
        S.stats.leaked += 1;
        emit('leak', { lives: def.lives, x: e.x, y: e.y });
        if (weekly && def.boss) endBattle('won');
        else if (S.lives <= 0) endBattle('lost');
        else if (S.queue.length === 0 && living().length === 0) emit('lastKill', { x: e.x, y: e.y, final: !endless && S.wave >= S.waves, leak: true });
      }
    }
    if (S.over) return;

    for (const s of S.soldiers) stepBlocker(s, dt);
    if (h && h.dead <= 0) stepHero(h, dt);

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
    prune(S.soldiers, (s) => !s.gone);

    for (const tw of S.towers.values()) stepTower(tw, dt);
    for (const p of S.projectiles) stepProjectile(p, dt);
    prune(S.projectiles, (p) => !p.done);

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
      } else if (z.kind === 'meteor' && S.t >= z.at && !z.launched) {
        z.launched = true;
        S.projectiles.push({ id: nextId++, kind: 'meteor', x: z.x - 140, y: z.y - 420, sx: z.x - 140, sy: z.y - 420, tx: z.x, ty: z.y, t: 0, dur: z.fall, arc: 0, damage: z.damage, splash: z.r, type: 'physical', knock: z.knock, air: true, burn: { dps: 15, seconds: 2 } });
        z.done = true;
      }
    }
    prune(S.zones, (z) => !z.done);

    prune(S.enemies, (e) => e.hp > 0);

    if (!S.over && !endless && !weekly && S.wave >= S.waves && !S.queue.length && S.enemies.length === 0) endBattle('won');
    // The weekly boss's road also ends when its waves are spent and it has gone.
    if (!S.over && weekly && S.wave >= S.waves && !S.queue.length && !S.enemies.some((e) => e.def.boss)) endBattle('won');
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

  function towerOf(s) {
    return s.tower ? [...S.towers.values()].find((t) => t.id === s.tower) ?? null : null;
  }

  function post(s) {
    if (s.kind === 'militia') return s.home;
    const tower = towerOf(s);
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
    const tower = towerOf(s);
    if (s.dead > 0) {
      s.dead -= dt;
      if (s.dead <= 0) {
        s.dead = 0;
        s.hp = s.max;
        if (tower) { s.x = tower.x; s.y = tower.y + 8; }
      }
      return;
    }
    if (tower?.frozen > 0) return;
    let e = s.target ? enemyAt(s.target) : null;
    if (e && e.under) { if (e.blocker === s.id) e.blocker = null; s.target = null; e = null; }
    if (!e) {
      s.target = null;
      const home = post(s);
      // Bosses trample past soldiers: nobody holds them.
      const free = alive().filter((o) => !o.def.flying && !o.def.boss && !o.blocker && reach(home.x, home.y, o.x, o.y) < engageRange(s))
        .sort((a, b) => b.d - a.d)[0];
      if (free) {
        free.blocker = s.id;
        s.target = free.id;
        e = free;
      }
    }
    // Rangers shoot at anything in reach that isn't already in their face.
    if (s.shoot) {
      s.shotCd = (s.shotCd ?? 0) - dt;
      const close = e && reach(s.x, s.y, e.x, e.y) < 26;
      if (!close && s.shotCd <= 0) {
        const t = alive().filter((o) => reach(s.x, s.y, o.x, o.y) < s.shoot).sort((a, b) => b.d - a.d)[0];
        if (t) { s.shotCd = 1.1; s.attackT = 0.45; launch({ kind: 'arrow', from: s, to: t, damage: s.damage, type: 'physical', air: true }); }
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
        damage(e, s.damage, 'physical', { source: 'soldier' });
        emit('clash', { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 - 12 });
      }
    }
  }

  function stepHero(h, dt) {
    const st = h.stats;
    h.flash = Math.max(0, h.flash - dt * 5);
    h.attackT = Math.max(0, h.attackT - dt);
    const toDest = Math.hypot(h.dest.x - h.x, h.dest.y - h.y);
    let e = h.target ? enemyAt(h.target) : null;
    if (e && e.under) { if (e.blocker === h.id) e.blocker = null; h.target = null; e = null; }
    if (toDest > 4 && !e) {
      const sp = st.speed * dt;
      h.x += ((h.dest.x - h.x) / toDest) * Math.min(sp, toDest);
      h.y += ((h.dest.y - h.y) / toDest) * Math.min(sp, toDest);
      h.facing = h.dest.x > h.x ? 1 : h.dest.x < h.x ? -1 : h.facing;
      h.moving = true;
      return;
    }
    h.moving = false;
    if (!e) h.hp = Math.min(h.max, h.hp + h.max * 0.02 * dt);
    if (!e) {
      const cand = alive().filter((o) => reach(h.dest.x, h.dest.y, o.x, o.y) < C.hero.aggro + (st.ranged ? st.range * 0.6 : 0)
        && (st.ranged || st.flying || !o.def.flying)
        && (st.ranged || !o.blocker || o.blocker === h.id))
        .sort((a, b) => b.d - a.d)[0];
      if (cand) {
        h.target = cand.id;
        e = cand;
        if (!st.ranged && !cand.def.flying && !cand.def.boss) cand.blocker = h.id;
      }
    }
    if (!e) return;
    const d = reach(h.x, h.y, e.x, e.y);
    if (!st.ranged && d > 22) {
      const sp = st.speed * dt;
      const gx = e.x + (e.x > h.x ? -16 : 16);
      const dd = Math.hypot(gx - h.x, e.y - h.y) || 1;
      h.x += ((gx - h.x) / dd) * Math.min(sp, dd);
      h.y += ((e.y - h.y) / dd) * Math.min(sp, dd);
      h.moving = true;
      h.facing = e.x > h.x ? 1 : -1;
      if (reach(h.x, h.y, h.dest.x, h.dest.y) > C.hero.aggro * 1.6) {
        if (e.blocker === h.id) e.blocker = null;
        h.target = null;
      }
      return;
    }
    if (st.ranged && d > st.range) { h.target = null; return; }
    h.facing = e.x > h.x ? 1 : -1;
    h.cd -= dt;
    if (h.cd <= 0) {
      h.cd = st.hitSpeed;
      h.attackT = 0.5;
      if (HEALERS.has(h.key)) {
        for (const f of [h, ...S.soldiers.filter((s) => !s.dead)]) {
          if (reach(h.x, h.y, f.x, f.y) < st.range) f.hp = Math.min(f.max, f.hp + st.heal);
        }
        launch({ kind: 'light', from: h, to: e, damage: Math.max(6, st.heal * 0.5), type: 'magic', air: true });
      } else if (st.ranged) {
        const kind = { archer: 'arrow', wizard: 'spark', bomber: 'bomb', firemage: 'spark', frostwitch: 'frostbolt' }[h.key] ?? 'dart';
        const magic = h.key === 'wizard' || h.key === 'firemage' || h.key === 'frostwitch';
        launch({ kind, from: h, to: e, damage: st.damage, type: magic ? 'magic' : 'physical', splash: h.key === 'bomber' || h.key === 'wizard' || h.key === 'firemage' ? 36 : 0, air: true });
      } else {
        damage(e, st.damage, 'physical', { knock: HEAVY.has(h.key) ? 10 : 0, source: 'hero' });
        emit('clash', { x: (h.x + e.x) / 2, y: (h.y + e.y) / 2 - 14, heavy: HEAVY.has(h.key) });
      }
    }
  }

  function launch({ kind, from, to, damage: dmg, type, splash = 0, air = true, arc = null, extra = {} }) {
    const sx = from.x;
    const sy = from.y - (from.kind === 'tower' ? 44 : 22);
    const dist = Math.hypot(to.x - sx, to.y - sy);
    const speed = { arrow: 560, ball: 300, orb: 380, spark: 420, bomb: 260, dart: 520, light: 400, beam: 900, frostbolt: 400, shell: 260 }[kind] ?? 400;
    S.projectiles.push({
      id: nextId++, kind, x: sx, y: sy, sx, sy, target: to.id, tx: to.x, ty: to.y,
      t: 0, dur: Math.max(0.1, dist / speed),
      arc: arc ?? (kind === 'ball' || kind === 'bomb' || kind === 'shell' ? Math.min(90, dist * 0.38) : kind === 'arrow' ? dist * 0.12 : 0),
      damage: dmg, splash, type, air, ...extra,
    });
    emit('shot', { kind, x: sx, y: sy });
  }

  function stepTower(tw, dt) {
    tw.attackT = Math.max(0, tw.attackT - dt);
    tw.recoil = Math.max(0, tw.recoil - dt * 4);
    if (tw.frozen > 0) { tw.frozen = Math.max(0, tw.frozen - dt); return; }
    if (tw.kind === 'barracks') return;
    const st = towerStats(tw.kind, tw.level, tw.special);
    tw.cd -= dt;
    const canHit = (e) => reach(tw.x, tw.y, e.x, e.y) <= st.range && (e.def.flying ? st.air : st.ground);
    let target = tw.target ? enemyAt(tw.target) : null;
    if (target && (target.under || !canHit(target))) target = null;
    if (!target) {
      target = alive().filter(canHit).sort((a, b) => b.d - a.d)[0] ?? null;
      tw.target = target?.id ?? null;
    }
    if (target) tw.aim = Math.atan2(target.y - tw.y, target.x - tw.x);
    if (target && tw.cd <= 0) {
      tw.cd = st.hitSpeed;
      tw.attackT = 0.5;
      tw.recoil = 1;
      const targets = st.shots > 1 ? alive().filter(canHit).sort((a, b) => b.d - a.d).slice(0, st.shots) : [target];
      const kind = st.special === 'arcane' ? 'beam' : st.special === 'frost' ? 'frostbolt' : st.special === 'mortar' || st.special === 'firebrand' ? 'shell' : st.projectile;
      for (const t of targets) {
        let dmg = st.damage;
        let crit = false;
        if (st.crit && Math.random() < st.crit.chance) { dmg *= st.crit.mult; crit = true; }
        launch({ kind, from: { ...tw, kind: 'tower' }, to: t, damage: dmg, type: st.type, splash: st.splash, air: st.air, extra: { crit, burn: st.burn, slow: st.slow } });
      }
    }
  }

  function stepProjectile(p, dt) {
    p.t += dt;
    const tgt = p.target ? enemyAt(p.target) : null;
    if (tgt && !tgt.under) { p.tx = tgt.x; p.ty = tgt.y - (tgt.def.flying ? 40 : 12); }
    const k = Math.min(1, p.t / p.dur);
    p.px = p.x;
    p.py = p.y;
    p.x = p.sx + (p.tx - p.sx) * k;
    p.y = p.sy + (p.ty - p.sy) * k - Math.sin(k * Math.PI) * (p.arc ?? 0);
    if (k < 1) return;
    p.done = true;
    const affect = (e) => {
      if (p.stun) e.stun = Math.max(e.stun, p.stun);
      if (p.burn) { e.burn = p.burn.seconds; e.burnDps = Math.max(e.burnDps, p.burn.dps); }
      if (p.slow) { e.slow = p.slow.seconds; e.slowK = Math.min(e.slowK, p.slow.k); }
    };
    if (p.splash) {
      for (const e of alive()) {
        if (!p.air && e.def.flying) continue;
        const d = reach(p.tx, p.ty, e.x, e.y);
        if (d < p.splash) {
          damage(e, p.damage * (d < p.splash * 0.4 ? 1 : 0.6), p.type, { knock: p.knock ?? (p.kind === 'ball' || p.kind === 'shell' ? 12 : 0), source: p.kind });
          affect(e);
        }
      }
      emit('explode', { x: p.tx, y: p.ty, r: p.splash, kind: p.kind, big: ['meteor', 'bigbomb', 'boulder', 'shell'].includes(p.kind), fire: Boolean(p.burn), frost: Boolean(p.slow) });
    } else if (tgt && !tgt.under) {
      damage(tgt, p.damage, p.type, { source: p.kind });
      affect(tgt);
      emit('impact', { x: p.tx, y: p.ty, kind: p.kind, crit: p.crit });
    } else {
      emit('impact', { x: p.tx, y: p.ty, kind: p.kind, miss: true });
    }
  }

  function stars() {
    if (S.maxLives <= 1) return S.lives >= 1 ? 3 : 0;
    if (S.lives >= C.starLives.three) return 3;
    if (S.lives >= C.starLives.two) return 2;
    return 1;
  }

  /** What a mode is scored by: waves (Endless), damage (Weekly), points (Daily), stars (levels). */
  function score() {
    if (endless) return Math.max(0, S.wave - (living().length || S.queue.length ? 1 : 0));
    if (weekly) return Math.round(S.stats.bossDamage);
    if (spec.kind === 'daily') return S.stats.kills * 10 + S.lives * 40 + (S.over === 'won' ? 1000 : 0);
    return S.over === 'won' ? stars() : 0;
  }

  let carry = 0;
  return {
    state: S,
    map,
    spec,
    step(seconds) {
      if (S.over) return;
      carry += Math.min(seconds, 0.25);
      while (carry >= STEP) {
        carry -= STEP;
        if (S.over) break;
        tick();
      }
    },
    drain() { return events.splice(0, events.length); },
    build, upgrade, sell, setRally, moveHero, useAbility, castSpell, callWave, canBuild,
    stars, score,
    towerStats,
    /** Debug only (?debug=1): ends the battle now, as a win or a loss, through the normal ending. */
    debugEnd(result) {
      if (S.over) return;
      if (result === 'won') { S.wave = Math.max(S.wave, S.waves); S.queue = []; S.enemies = []; }
      else S.lives = 0;
      endBattle(result);
    },
    nextWaveIn: () => (S.nextWaveAt === null ? null : Math.max(0, S.nextWaveAt - S.t)),
    earlyBonus: () => (S.nextWaveAt === null ? 0 : Math.max(0, Math.ceil((S.nextWaveAt - S.t) * C.earlyBonusPerSecond))),
  };
}
