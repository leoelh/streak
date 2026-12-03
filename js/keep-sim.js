/**
 * Kindlekeep's battle, as pure, deterministic logic. No DOM, no drawing.
 *
 * The same inputs — the server's seed, the defender's layout snapshot and
 * guards, the attacker's deck and the list of drops and specials (card, x,
 * y, tick) — always produce the same battle, on any phone. That is what
 * makes replays exact and lets the server check a raid's record. It holds
 * only because:
 *   - time moves in fixed ticks (BALANCE.battle.ticksPerSecond), never by frame;
 *   - the only randomness is a seeded mulberry32;
 *   - the maths is + − × ÷ and Math.sqrt, which every engine rounds the same
 *     way (no sin/cos/atan2/pow, which engines are free to round differently);
 *   - energy is counted in whole thousandths, as on the server;
 *   - every list is walked in a fixed order (by id).
 *
 * Coordinates are in tiles on the battlefield: the defender's 20×20 plot sits
 * at (margin, margin) inside the field, with grass all round it.
 *
 * Troops pick their target by how far it is to WALK (A* cost, walls and
 * buildings in the way included), not as the crow flies, and walk until the
 * target is inside their own range: an archer stops at 4.5 tiles, a knight at
 * the wall. A wall in the way is broken (the path prefers the weakest one).
 * Every troop re-plans its way every half second and re-picks its target when
 * it falls, and a watchdog gives any troop idle for a second a new target.
 *
 * Round 2: tanks draw fire (defences shoot a tank in reach first), ranged
 * troops near a tank march no faster than it (they stay behind), and a wall
 * allies are already hitting is the cheaper way in (they break through
 * together). The attacker also has spells, siege and Charge! (castSpell,
 * deploySiege, charge), recorded in the drops as 'spell:<key>',
 * 'siege:<key>' and 'charge', and heroes' specials recharge.
 *
 * Used by the live battle, the replay, and the balance tests (tests/).
 */

import {
  BALANCE, DEFENSES, TRAPS, PASSIVE, countsToward, troopAt, buildingAt, abilityAt, guardAt, serverRules, toolsFor, raidGrowth, levelFactor, raidSeconds, battleRules,
} from './keep-balance.js?v=111';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sq = (v) => v * v;

/** Distance from a point to a building's rectangle (0 inside it). */
function distToRect(px, py, b) {
  const dx = Math.max(b.x - px, 0, px - (b.x + b.w));
  const dy = Math.max(b.y - py, 0, py - (b.y + b.h));
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * May troops land at (x, y)? On the field, and at least `no_drop` tiles from
 * every building a raider can see (hidden traps don't count, or the red area
 * would give them away). `layout` is the server's snapshot, in plot tiles; a
 * building that has fallen still counts, because the server checks the drops
 * against the snapshot. A hair stricter than the server, so a drop the app
 * allows is never refused for rounding.
 */
export function dropAllowed(x, y, layout, rules = serverRules()) {
  const M = rules.margin;
  const F = rules.plot + 2 * M;
  if (!(x >= 0 && y >= 0 && x <= F && y <= F)) return false;
  const min = sq(rules.no_drop ?? 0) + 1e-6;
  for (const b of layout) {
    if (TRAPS.has(b.type)) continue;
    const bx = b.x + M;
    const by = b.y + M;
    const dx = Math.max(bx - x, 0, x - (bx + b.w));
    const dy = Math.max(by - y, 0, y - (by + b.h));
    if (dx * dx + dy * dy < min) return false;
  }
  return true;
}

/** The record's position precision: one decimal, as stored. */
export const roundPos = (v) => Math.round(v * 10) / 10;

// Where a post's guards wait, round its front, in tiles from its centre.
const GUARD_SLOTS = [[-0.6, 1.4], [0.6, 1.4], [0, 1.9], [-1.4, 0.6], [1.4, 0.6], [-1.2, 1.9], [1.2, 1.9], [0, 2.5]];

/* ================================================================ battle == */

/**
 * layout:    [{ id, type, level, x, y, w, h, stock }] in plot tiles (server snapshot)
 * deck:      [{ key, level }] in cycle order
 * defenders: [{ id, kind, post }] guards ready at their posts, and
 *            [{ id: 'hero', hero, level }] the hero kept home (server snapshot)
 * tools:     { th } the attacker's town hall when the raid started (server
 *            snapshot): which spells and siege it brings (toolsFor)
 */
export function createBattle({ layout, seed, deck, defenders = [], balance = BALANCE, tools = null }) {
  // this raid's length comes from the village (the server works it out from the same snapshot)
  const R = battleRules(serverRules(balance), raidSeconds(layout, balance));
  const B = balance.battle;
  const G = balance.guards;
  const tps = R.ticks_per_second;
  const dt = 1 / tps;
  const M = R.margin;
  const F = R.plot + 2 * M;
  const maxTicks = R.ticks_per_second * R.battle_seconds;
  const rng = mulberry32(seed);
  const repathTicks = Math.max(1, Math.round(B.repathSeconds * tps));
  const idleTicks = Math.max(1, Math.round(B.idleSeconds * tps));
  const starPct = R.star_percent;
  const th = Math.max(1, Math.min(5, tools?.th ?? 1));
  const allowed = toolsFor(th, balance);
  const boostFrom = R.energy_boost_from ?? Infinity;
  const boostRegen = R.energy_boost_regen_per_tick ?? R.energy_regen_per_tick;

  /* --- buildings --- */
  const buildings = layout.map((row, idx) => {
    const stats = buildingAt(row.type, row.level, balance);
    return {
      idx,
      id: row.id,
      type: row.type,
      level: row.level,
      x: row.x + M,
      y: row.y + M,
      w: row.w,
      h: row.h,
      cx: row.x + M + row.w / 2,
      cy: row.y + M + row.h / 2,
      hp: stats.hp,
      maxHp: stats.hp,
      destroyed: false,
      countable: countsToward(row.type),
      passive: PASSIVE.has(row.type),
      defense: DEFENSES.has(row.type) ? stats : null,
      trap: TRAPS.has(row.type) ? stats : null,
      revealed: !TRAPS.has(row.type),
      cooldown: 0,
      target: -1,
      frozen: 0,
      stock: row.stock ?? 0,
    };
  });
  const countable = buildings.filter((b) => b.countable).length;
  const dropRects = layout.filter((b) => !TRAPS.has(b.type));

  // Which building sits on each tile (traps and tar don't block), and how
  // much a tar pit slows whoever walks there.
  const occ = new Int32Array(F * F).fill(-1);
  const slowAt = new Float64Array(F * F).fill(1);
  for (const b of buildings) {
    for (let ty = b.y; ty < b.y + b.h; ty += 1) {
      for (let tx = b.x; tx < b.x + b.w; tx += 1) {
        if (b.type === 'tarpit') slowAt[ty * F + tx] = buildingAt('tarpit', b.level, balance).slow;
        else if (!b.passive) occ[ty * F + tx] = b.idx;
      }
    }
  }
  const blockerAt = (cell) => {
    const i = occ[cell];
    return i >= 0 && !buildings[i].destroyed ? buildings[i] : null;
  };
  const cellOf = (x, y) => Math.min(F - 1, Math.max(0, Math.floor(y))) * F + Math.min(F - 1, Math.max(0, Math.floor(x)));

  /* --- state --- */
  const state = {
    tick: 0,
    energy: R.energy_start,
    queue: deck.map((d) => d.key),
    units: [],          // both sides: team 'atk' (the raid) and 'def' (guards, the home hero)
    projectiles: [],
    zones: [],          // burning ground
    destroyedCount: 0,
    destruction: 0,
    townHallDestroyed: false,
    stars: 0,
    over: false,
    reason: null,
    deploys: [],
    fallen: [],         // guard ids that died
    stats: { maxIdle: 0, watchdog: 0 },
    spellsLeft: { ...allowed.spells },
    siegeLeft: { ...allowed.siege },
    lastCharge: -Infinity,
  };
  const levels = Object.fromEntries(deck.map((d) => [d.key, d.level ?? 1]));
  const firstPlayed = new Map();   // card -> tick of its first drop
  const lastUsed = new Map();      // card -> tick its special was last used
  const pressure = new Int32Array(buildings.length);   // allies hitting each wall this tick (the breach)
  let nextUnitId = 1;
  let events = [];

  const hand = () => state.queue.slice(0, R.hand_size);
  const unitById = (id) => state.units.find((u) => u.id === id) ?? null;

  /* --- pathfinding: A* (Dijkstra with several goals) on the tile grid ---
     Walking costs 10 a tile (14 diagonally). Entering a wall costs extra
     (wallPathCost, plus wallHpCost per point of its health, so the weakest
     wall is the way in), a building far more: a troop goes round when the
     detour is cheaper and breaks through when it isn't. */
  const gScore = new Int32Array(F * F);
  const came = new Int32Array(F * F);
  const closed = new Uint8Array(F * F);

  function enterCost(cell) {
    const b = blockerAt(cell);
    if (!b) return 0;
    if (b.type !== 'wall') return B.buildingPathCost;
    const breach = Math.min(B.breachDiscountMax ?? 0, pressure[b.idx] * (B.breachDiscount ?? 0));
    return Math.max(10, B.wallPathCost + Math.floor(b.hp * B.wallHpCost) - breach);
  }

  /** goal(cx, cy) returns what it reached (truthy) or null. */
  function findPath(sx, sy, goal, heuristic) {
    gScore.fill(0x7fffffff);
    came.fill(-1);
    closed.fill(0);
    const start = sy * F + sx;
    gScore[start] = 0;
    // Binary heap of [f, h, cell]; ties broken by h then cell, so the
    // result never depends on insertion order.
    const heap = [];
    const less = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    const push = (n) => {
      heap.push(n);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (less(heap[i], heap[p]) >= 0) break;
        [heap[i], heap[p]] = [heap[p], heap[i]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && less(heap[l], heap[m]) < 0) m = l;
          if (r < heap.length && less(heap[r], heap[m]) < 0) m = r;
          if (m === i) break;
          [heap[i], heap[m]] = [heap[m], heap[i]];
          i = m;
        }
      }
      return top;
    };
    const h0 = heuristic(sx, sy);
    push([h0, h0, start]);
    while (heap.length) {
      const [, , cell] = pop();
      if (closed[cell]) continue;
      closed[cell] = 1;
      const cx = cell % F;
      const cy = (cell - cx) / F;
      const hit = goal(cx, cy);
      if (hit) {
        const path = [];
        for (let c = cell; c !== start; c = came[c]) path.push(c);
        return { path: path.reverse(), hit, cost: gScore[cell] };
      }
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= F || ny >= F) continue;
          const n = ny * F + nx;
          if (closed[n]) continue;
          // No cutting corners past anything solid.
          if (dx && dy && (blockerAt(cy * F + nx) || blockerAt(ny * F + cx))) continue;
          const g = gScore[cell] + (dx && dy ? 14 : 10) + enterCost(n);
          if (g >= gScore[n]) continue;
          gScore[n] = g;
          came[n] = cell;
          const h = heuristic(nx, ny);
          push([g + h, h, n]);
        }
      }
    }
    return null;
  }

  // A tile is a goal once its centre has the building inside the troop's own
  // range (a hair inside, so standing there it can strike).
  const reachOf = (u) => Math.max(0.5, u.range - 0.05);

  /** The candidate nearest to walk to, and the way there. */
  function searchTargets(u, cands) {
    const reach = reachOf(u);
    const goal = (cx, cy) => {
      for (const b of cands) if (distToRect(cx + 0.5, cy + 0.5, b) <= reach) return b;
      return null;
    };
    return findPath(Math.min(F - 1, Math.max(0, Math.floor(u.x))), Math.min(F - 1, Math.max(0, Math.floor(u.y))), goal, () => 0);
  }

  /** A* to the current target only (the half-second re-plan). */
  function planPath(u) {
    const t = buildings[u.target];
    const reach = reachOf(u);
    const res = findPath(
      Math.min(F - 1, Math.max(0, Math.floor(u.x))),
      Math.min(F - 1, Math.max(0, Math.floor(u.y))),
      (cx, cy) => (distToRect(cx + 0.5, cy + 0.5, t) <= reach ? t : null),
      (cx, cy) => Math.max(0, Math.floor((distToRect(cx + 0.5, cy + 0.5, t) - reach) * 10)),
    );
    u.path = res ? res.path : [];
    u.pathPos = 0;
    u.repath = repathTicks;
  }

  /**
   * Picks what to go for: the troop's own preference first (defences,
   * walls), then anything that counts, and with `any` (the watchdog) walls
   * too. Nearest by the walk for troops on foot, as the crow flies for flyers.
   */
  function chooseTarget(u, { any = false } = {}) {
    u.blocker = -1;
    // Wall breakers go for the wall standing between them and the nearest
    // building (the first one on the walk there), or the building itself
    // once nothing is in the way.
    if (!any && u.targets === 'walls' && !u.flying) {
      const cands = buildings.filter((b) => !b.destroyed && b.countable);
      const res = cands.length ? searchTargets(u, cands) : null;
      if (res) {
        const wall = res.path.map((c) => blockerAt(c)).find((b) => b && b.type === 'wall');
        if (!wall) {
          u.target = res.hit.idx;
          u.path = res.path;
          u.pathPos = 0;
          u.repath = repathTicks;
          return true;
        }
        u.target = wall.idx;
        planPath(u);
        return true;
      }
    }
    const sets = [];
    if (!any && u.targets === 'defenses') sets.push((b) => Boolean(b.defense));
    if (!any && u.targets === 'walls') sets.push((b) => b.type === 'wall');
    sets.push((b) => b.countable);
    if (any) sets.push((b) => !b.passive);
    u.blocker = -1;
    for (const f of sets) {
      const cands = buildings.filter((b) => !b.destroyed && f(b));
      if (!cands.length) continue;
      if (u.flying) {
        let best = null;
        let bestD = Infinity;
        for (const b of cands) {
          const d = distToRect(u.x, u.y, b);
          if (d < bestD) { bestD = d; best = b; }
        }
        u.target = best.idx;
        u.path = null;
        return true;
      }
      const res = searchTargets(u, cands);
      if (res) {
        u.target = res.hit.idx;
        u.path = res.path;
        u.pathPos = 0;
        u.repath = repathTicks;
        return true;
      }
    }
    u.target = -1;
    u.path = null;
    return false;
  }

  const targetsLeft = () => state.destroyedCount < countable;

  /* --- damage --- */

  function hurtBuilding(b, amount, from) {
    if (b.destroyed || b.passive) return;
    const dmg = Math.max(1, Math.round(amount));
    b.hp -= dmg;
    events.push({ type: 'hitBuilding', id: b.id, amount: dmg, x: b.cx, y: b.cy, from });
    if (b.hp <= 0) {
      b.hp = 0;
      b.destroyed = true;
      events.push({ type: 'destroyed', id: b.id, kind: b.type, x: b.cx, y: b.cy, big: b.w >= 2 });
      if (b.countable) {
        state.destroyedCount += 1;
        state.destruction = Math.floor((100 * state.destroyedCount) / Math.max(1, countable));
        if (b.type === 'townhall') state.townHallDestroyed = true;
        state.stars = (state.destruction >= starPct ? 1 : 0) + (state.townHallDestroyed ? 1 : 0) + (state.destruction === 100 ? 1 : 0);
      }
    }
  }

  function hurtUnit(u, amount, from) {
    if (!u.alive) return;
    const dmg = Math.max(1, Math.round(u.takeTicks > 0 ? amount * u.take : amount));
    u.hp -= dmg;
    events.push({ type: 'hitUnit', id: u.id, amount: dmg, x: u.x, y: u.y, from, team: u.team });
    if (u.hp <= 0) {
      u.hp = 0;
      u.alive = false;
      events.push({ type: 'died', id: u.id, key: u.key, x: u.x, y: u.y, team: u.team });
      if (u.team === 'def' && u.ref && u.ref !== 'hero') state.fallen.push(u.ref);
    }
  }

  // rage makes a troop hit harder while it's in the ring
  const hitOf = (u) => (u.rage > 0 ? u.damage * u.rageDamage : u.damage) * u.boost;
  const damageTo = (u, b) => (b.type === 'wall' && u.wallMultiplier ? hitOf(u) * u.wallMultiplier : hitOf(u));

  /** Who can hit whom: nothing on foot without a bow reaches a flyer. */
  const canStrike = (a, b) => !b.flying || a.flying || Boolean(a.projectile) || Boolean(a.air);

  /* --- units --- */

  function spawn(team, key, level, x, y, s, extra = {}) {
    const u = {
      id: nextUnitId,
      team,
      key,
      level,
      x, y, px: x, py: y,
      hp: s.health,
      maxHp: s.health,
      damage: s.damage ?? 0,
      heal: s.heal ?? 0,
      hitTicks: Math.max(1, Math.round(s.hitSpeed * tps)),
      step: (s.speed ?? 0) / tps,
      range: s.range,
      splash: s.splash ?? 0,
      projectile: s.projectile ?? null,
      air: Boolean(s.air),
      flying: Boolean(s.flying),
      floats: Boolean(s.floats),
      targets: s.targets ?? 'any',
      wallMultiplier: s.wallMultiplier ?? 0,
      onDeath: s.onDeath ?? null,
      cover: s.cover ?? null,
      burn: s.burn ?? null,
      explode: s.explode ?? null,
      weakTo: s.weakTo ?? null,
      freezes: s.freezes ?? null,
      freezeCd: 0,
      taunt: Boolean(s.taunt),
      hidden: Math.round((s.stealth ?? 0) * tps),   // ticks unseen: nothing can target it
      aura: s.aura ?? null,
      berserk: s.berserk ?? null,
      raise: s.raise ?? null,
      raiseCd: 0,
      siege: Boolean(s.siege),
      boost: 1,           // a captain's aura on it this tick
      rage: 0,            // ticks of rage left (refreshed while in a rage ring)
      rageDamage: 1,
      rageSpeed: 1,
      charging: 0,        // ticks of Charge! left
      frozen: 0,          // a defender stopped by the freeze spell or lightning
      take: 1,
      takeTicks: 0,
      alive: true,
      cooldown: 0,
      target: -1,
      foe: 0,
      ignoreFoeUntil: 0,
      blocker: -1,
      path: null,
      pathPos: 0,
      repath: 0,
      idle: 0,
      facing: 1,
      attacking: false,
      ...extra,
    };
    nextUnitId += 1;
    state.units.push(u);
    events.push({ type: 'spawn', id: u.id, key, x, y, team });
    return u;
  }

  const growth = raidGrowth(balance);
  const spawnTroop = (key, level, x, y) => spawn('atk', key, level, x, y, troopAt(key, level, balance, growth));

  function moveToward(u, tx, ty, cap = Infinity) {
    const dx = tx - u.x;
    const dy = ty - u.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (dx > 0.01) u.facing = 1;
    else if (dx < -0.01) u.facing = -1;
    // Tar holds back anyone on foot; rage and Charge! hurry them on.
    let step = u.flying || u.floats ? u.step : u.step * slowAt[cellOf(u.x, u.y)];
    if (u.rage > 0) step *= u.rageSpeed;
    if (u.charging > 0) step *= balance.charge.speed;
    if (step > cap) step = cap;
    if (d <= step) {
      u.x = tx;
      u.y = ty;
      return true;
    }
    u.x += (dx / d) * step;
    u.y += (dy / d) * step;
    return false;
  }

  function shoot(u, extra) {
    state.projectiles.push({
      kind: u.projectile, team: u.team, x: u.x, y: u.y - 0.3, sx: u.x, sy: u.y,
      speed: balance.projectiles[u.projectile] / tps, from: u.key,
      ...extra,
    });
    events.push({ type: 'shot', kind: u.projectile, team: u.team, x: u.x, y: u.y });
  }

  function explodeAt(u, x, y) {
    const E = u.explode;
    events.push({ type: 'explode', x, y, r: E.radius });
    for (const b of buildings) {
      if (b.destroyed || b.passive || distToRect(x, y, b) > E.radius) continue;
      hurtBuilding(b, b.type === 'wall' ? u.damage * E.wallMultiplier : u.damage, u.key);
    }
    for (const o of state.units) {
      if (o.team === 'def' && o.alive && sq(o.x - x) + sq(o.y - y) <= sq(E.radius)) hurtUnit(o, u.damage, u.key);
    }
    u.hp = 0;
    u.alive = false;
    events.push({ type: 'died', id: u.id, key: u.key, x: u.x, y: u.y, team: u.team });
  }

  function strike(u, b) {
    u.attacking = true;
    if (b.cx > u.x + 0.05) u.facing = 1;
    else if (b.cx < u.x - 0.05) u.facing = -1;
    if (u.cooldown > 0) return;
    u.cooldown = u.hitTicks;
    if (u.explode) { explodeAt(u, b.cx, b.cy); return; }
    if (u.projectile) {
      let freeze = 0;
      if (u.freezes && b.defense && u.freezeCd <= 0) {
        freeze = Math.round(u.freezes.seconds * tps);
        u.freezeCd = Math.round(u.freezes.every * tps);
      }
      shoot(u, {
        targetBuilding: b.idx, tx: b.cx, ty: b.cy,
        damage: damageTo(u, b), splash: u.splash, wallMultiplier: u.wallMultiplier, unitDamage: hitOf(u),
        burn: u.burn, freeze,
      });
    } else {
      hurtBuilding(b, damageTo(u, b), u.key);
    }
  }

  function strikeUnit(u, o) {
    u.attacking = true;
    if (o.x > u.x + 0.05) u.facing = 1;
    else if (o.x < u.x - 0.05) u.facing = -1;
    if (u.cooldown > 0) return;
    u.cooldown = u.hitTicks;
    if (u.explode) { explodeAt(u, o.x, o.y); return; }
    if (u.projectile) {
      shoot(u, { targetUnit: o.id, tx: o.x, ty: o.y, damage: hitOf(u), splash: u.splash, burn: u.burn, unitDamage: hitOf(u) });
    } else {
      hurtUnit(o, hitOf(u), u.key);
    }
  }

  /** Healers (and a healer kept home) mend their own side. */
  function stepHealer(u) {
    let best = null;
    let bestD = Infinity;
    for (const o of state.units) {
      if (!o.alive || o === u || o.team !== u.team || o.targets === 'allies') continue;
      const hurt = o.hp < o.maxHp ? 0 : 1000;
      const d = Math.sqrt(sq(o.x - u.x) + sq(o.y - u.y)) + hurt;
      if (d < bestD) { bestD = d; best = o; }
    }
    if (u.cooldown <= 0) {
      let healed = false;
      for (const o of state.units) {
        if (!o.alive || o === u || o.team !== u.team || o.hp >= o.maxHp) continue;
        if (sq(o.x - u.x) + sq(o.y - u.y) <= sq(u.range)) {
          o.hp = Math.min(o.maxHp, o.hp + u.heal);
          healed = true;
        }
      }
      if (healed) {
        u.cooldown = u.hitTicks;
        u.attacking = true;
        events.push({ type: 'heal', id: u.id, x: u.x, y: u.y, r: u.range, team: u.team });
      }
    }
    const anchor = u.team === 'def' && (!best || bestD >= 1000) ? u.home : best;
    if (anchor) {
      const d = Math.sqrt(sq(anchor.x - u.x) + sq(anchor.y - u.y));
      if (d > (anchor === u.home ? 0.1 : 1.2)) moveToward(u, anchor.x, anchor.y);
    }
  }

  /**
   * A raider with a guard (or a home hero) close by fights it before going
   * on, unless it only cares about defences or walls. Returns true while busy.
   */
  function engage(u) {
    if (u.targets !== 'any' || u.explode) return false;
    let foe = u.foe ? unitById(u.foe) : null;
    if (foe && (!foe.alive || sq(foe.x - u.x) + sq(foe.y - u.y) > sq(B.engage + 1.5))) foe = null;
    if (!foe && state.tick >= u.ignoreFoeUntil) {
      let bestD = sq(B.engage);
      for (const o of state.units) {
        if (o.team !== 'def' || !o.alive || !canStrike(u, o)) continue;
        const d = sq(o.x - u.x) + sq(o.y - u.y);
        if (d <= bestD) { bestD = d; foe = o; }
      }
    }
    u.foe = foe ? foe.id : 0;
    if (!foe) return false;
    if (sq(foe.x - u.x) + sq(foe.y - u.y) <= sq(u.range + 0.3)) { strikeUnit(u, foe); return true; }
    // Step toward it, but never into a wall: a guard behind one is left for later.
    const ox = u.x;
    const oy = u.y;
    moveToward(u, foe.x, foe.y);
    if (!u.flying && blockerAt(cellOf(u.x, u.y))) {
      u.x = ox;
      u.y = oy;
      u.foe = 0;
      u.ignoreFoeUntil = state.tick + tps;
      return false;
    }
    return true;
  }

  function stepUnit(u) {
    u.attacking = false;
    if (u.cooldown > 0) u.cooldown -= 1;
    if (u.repath > 0) u.repath -= 1;
    if (u.freezeCd > 0) u.freezeCd -= 1;
    if (u.takeTicks > 0) u.takeTicks -= 1;
    if (u.rage > 0) u.rage -= 1;
    if (u.charging > 0) u.charging -= 1;
    if (u.hidden > 0) u.hidden -= 1;
    if (u.raiseCd > 0) u.raiseCd -= 1;
    // a berserker hurt below half rages until he's healed
    if (u.berserk && u.hp < u.maxHp * u.berserk.below) { u.rage = Math.max(u.rage, 2); u.rageDamage = u.berserk.damage; u.rageSpeed = u.berserk.speed; }
    if (u.targets === 'allies') { stepHealer(u); return; }

    if (!engage(u)) march(u);

    // The watchdog: nobody stands about while there's something to hit.
    const busy = u.attacking || u.x !== u.px || u.y !== u.py;
    if (busy || !targetsLeft()) {
      u.idle = 0;
    } else {
      u.idle += 1;
      if (u.idle > state.stats.maxIdle) state.stats.maxIdle = u.idle;
      if (u.idle >= idleTicks) {
        state.stats.watchdog += 1;
        u.idle = 0;
        u.foe = 0;
        u.ignoreFoeUntil = state.tick + tps;
        chooseTarget(u, { any: true });
      }
    }
  }

  function march(u) {
    if (u.target < 0 || buildings[u.target].destroyed) {
      if (!chooseTarget(u)) return;
    }
    const t = buildings[u.target];

    if (u.flying) {
      if (distToRect(u.x, u.y, t) <= u.range) strike(u, t);
      else moveToward(u, t.cx, t.cy);
      return;
    }

    // Breaking through something on the way.
    if (u.blocker >= 0 && buildings[u.blocker].destroyed) u.blocker = -1;
    if (u.blocker >= 0) {
      const w = buildings[u.blocker];
      if (distToRect(u.x, u.y, w) <= u.range + 0.6) { strike(u, w); return; }
      u.blocker = -1;
    }
    if (distToRect(u.x, u.y, t) <= u.range) { strike(u, t); return; }

    // A ranged troop near a tank on its side stays behind it: it marches no
    // faster than the tank while it would otherwise get there first.
    let cap = Infinity;
    if (u.projectile && !u.taunt && u.charging <= 0) {
      const myLeft = distToRect(u.x, u.y, t) - u.range;
      for (const o of state.units) {
        if (!o.alive || o.team !== 'atk' || !o.taunt || o.flying) continue;
        if (sq(o.x - u.x) + sq(o.y - u.y) > sq(B.escortRadius ?? 0)) continue;
        if (o.target !== u.target && !(o.blocker >= 0)) continue;
        const tankLeft = o.target >= 0 ? distToRect(o.x, o.y, buildings[o.target]) - o.range : 0;
        if (tankLeft > myLeft - 0.5) { cap = Math.max(o.step * 0.9, u.step * 0.35); break; }
      }
    }

    if (!u.path || u.repath <= 0) planPath(u);
    if (u.pathPos < u.path.length) {
      const cell = u.path[u.pathPos];
      const b = blockerAt(cell);
      const cx = cell % F;
      const cy = (cell - cx) / F;
      if (b && b.idx !== t.idx) {
        u.blocker = b.idx;
        if (distToRect(u.x, u.y, b) <= u.range + 0.6) strike(u, b);
        else moveToward(u, cx + 0.5, cy + 0.5, cap);
        return;
      }
      if (moveToward(u, cx + 0.5, cy + 0.5, cap)) u.pathPos += 1;
      return;
    }
    // Out of path but not yet in range: straight at the nearest point of it.
    moveToward(u, Math.max(t.x, Math.min(u.x, t.x + t.w)), Math.max(t.y, Math.min(u.y, t.y + t.h)));
  }

  /* --- the defenders: guards and the hero kept home --- */

  function stepDefender(u) {
    u.attacking = false;
    if (u.frozen > 0) { u.frozen -= 1; return; }
    if (u.cooldown > 0) u.cooldown -= 1;
    if (u.targets === 'allies') { stepHealer(u); return; }
    let foe = u.foe ? unitById(u.foe) : null;
    if (foe && (!foe.alive || foe.hidden > 0 || sq(foe.x - u.home.x) + sq(foe.y - u.home.y) > sq(u.leash))) foe = null;
    if (!foe) {
      let bestD = sq(u.aggro);
      for (const o of state.units) {
        if (o.team !== 'atk' || !o.alive || o.hidden > 0 || !canStrike(u, o)) continue;
        // Archer guards on the wall shoot what's in range; the rest guard their post.
        const d = u.step > 0 ? sq(o.x - u.home.x) + sq(o.y - u.home.y) : sq(o.x - u.x) + sq(o.y - u.y);
        const limit = u.step > 0 ? bestD : Math.min(bestD, sq(u.range));
        if (d <= limit) { bestD = d; foe = o; }
      }
    }
    u.foe = foe ? foe.id : 0;
    if (foe) {
      if (sq(foe.x - u.x) + sq(foe.y - u.y) <= sq(u.range + 0.3)) strikeUnit(u, foe);
      else if (u.step > 0) moveToward(u, foe.x, foe.y);
      return;
    }
    if (u.step > 0 && sq(u.home.x - u.x) + sq(u.home.y - u.y) > 0.0025) moveToward(u, u.home.x, u.home.y);
  }

  // Everyone defending is on the field from the first tick.
  {
    const posts = new Map(buildings.filter((b) => b.type === 'guardpost').map((b) => [b.id, b]));
    const walls = buildings.filter((b) => b.type === 'wall');
    const th = buildings.find((b) => b.type === 'townhall');
    const perPost = new Map();
    for (const d of defenders) {
      if (d.hero) {
        const s = troopAt(d.hero, d.level ?? 1, balance, growth);
        if (!s) continue;
        const at = th ? { x: th.cx, y: th.y + th.h + 0.6 } : { x: F / 2, y: F / 2 };
        spawn('def', d.hero, d.level ?? 1, at.x, at.y, s, {
          ref: 'hero', home: at, aggro: G.home.aggro, leash: G.home.leash, onDeath: null, explode: null, cover: null,
        });
        continue;
      }
      const post = posts.get(d.post);
      const g = guardAt(d.kind, balance);
      if (!post || !g) continue;
      const n = perPost.get(post.id) ?? 0;
      perPost.set(post.id, n + 1);
      let at;
      if (g.onWalls && walls.length) {
        // The nth nearest wall to the post: archers spread along it.
        const sorted = walls.map((w) => ({ w, d: sq(w.cx - post.cx) + sq(w.cy - post.cy) }))
          .sort((a, b) => a.d - b.d || a.w.idx - b.w.idx);
        const w = sorted[Math.min(n, sorted.length - 1)].w;
        at = { x: w.cx, y: w.cy };
      } else {
        const [ox, oy] = GUARD_SLOTS[n % GUARD_SLOTS.length];
        at = { x: post.cx + ox, y: post.cy + oy };
      }
      spawn('def', d.kind, 1, at.x, at.y, { ...g, targets: 'any' }, {
        ref: d.id, home: at, aggro: G.aggro, leash: G.leash, onWall: Boolean(g.onWalls && walls.length),
      });
    }
  }

  /* --- defences --- */

  function stepDefense(b) {
    const d = b.defense;
    if (b.frozen > 0) { b.frozen -= 1; b.target = -1; return; }
    if (b.cooldown > 0) b.cooldown -= 1;
    const half = Math.max(b.w, b.h) / 2;
    const reachG = d.range + half;
    const reachA = d.range + d.airRange + half;
    const inReach = (u) => u.alive && u.team === 'atk' && u.hidden <= 0 && (u.flying ? d.air : d.ground)
      && sq(u.x - b.cx) + sq(u.y - b.cy) <= sq(u.flying ? reachA : reachG);
    let target = b.target >= 0 ? unitById(b.target) : null;
    if (target && !inReach(target)) target = null;
    // A watchtower drops a troop on foot the moment a flyer comes in reach.
    // A watchtower drops a troop on foot for a flyer; every defence drops
    // anything else for a tank in reach (tanks draw fire).
    const rank = (u) => (d.prefersAir && !u.flying ? 2e6 : 0) + (u.taunt ? 0 : 1e6) + sq(u.x - b.cx) + sq(u.y - b.cy);
    if (!target || (d.prefersAir && !target.flying) || !target.taunt) {
      let best = target;
      let bestKey = target ? rank(target) : Infinity;
      for (const u of state.units) {
        if (!inReach(u)) continue;
        const key = rank(u);
        if (key < bestKey) { bestKey = key; best = u; }
      }
      target = best;
    }
    b.target = target ? target.id : -1;
    if (!target || b.cooldown > 0) return;
    b.cooldown = Math.max(1, Math.round(d.hitSpeed * tps));
    state.projectiles.push({
      kind: d.projectile, team: 'def', x: b.cx, y: b.cy - 0.8, sx: b.cx, sy: b.cy,
      speed: d.projectileSpeed / tps, from: b.type,
      targetUnit: target.id, tx: target.x, ty: target.y,
      damage: d.damage, splash: d.splash, air: d.air, ground: d.ground,
    });
    events.push({ type: 'shot', kind: d.projectile, team: 'def', id: b.id, x: b.cx, y: b.cy });
  }

  function stepTraps() {
    for (const b of buildings) {
      if (!b.trap || b.destroyed) continue;
      const hit = state.units.some((u) => u.alive && u.team === 'atk' && !u.flying && !u.floats
        && sq(u.x - b.cx) + sq(u.y - b.cy) <= sq(b.trap.trigger));
      if (!hit) continue;
      b.revealed = true;
      b.destroyed = true;
      b.hp = 0;
      events.push({ type: 'trap', id: b.id, kind: b.type, x: b.cx, y: b.cy, r: b.trap.radius });
      for (const u of state.units) {
        if (!u.alive || u.team !== 'atk' || u.flying) continue;
        if (sq(u.x - b.cx) + sq(u.y - b.cy) <= sq(b.trap.radius)) hurtUnit(u, b.trap.damage, b.type);
      }
    }
  }

  /* --- burning ground --- */

  function addBurn(x, y, r, dps, seconds) {
    const pulse = Math.max(1, Math.round(tps / 2));
    state.zones.push({ kind: 'fire', x, y, r, left: Math.round(seconds * tps), pulse, cd: 0, damage: (dps * pulse) / tps });
    events.push({ type: 'burn', x, y, r });
  }

  function stepZones() {
    let n = 0;
    for (const z of state.zones) {
      z.left -= 1;
      if (z.kind === 'rage') {
        // everyone of the raid inside is raging, while inside (and a moment after)
        for (const u of state.units) {
          if (u.alive && u.team === 'atk' && sq(u.x - z.x) + sq(u.y - z.y) <= sq(z.r)) { u.rage = 2; u.rageDamage = z.damage; u.rageSpeed = z.speed; }
        }
      } else if (z.cd > 0) z.cd -= 1;
      else {
        z.cd = z.pulse - 1;
        if (z.kind === 'heal') {
          for (const u of state.units) {
            if (u.alive && u.team === 'atk' && u.hp < u.maxHp && sq(u.x - z.x) + sq(u.y - z.y) <= sq(z.r)) u.hp = Math.min(u.maxHp, u.hp + z.heal);
          }
        } else {
          for (const b of buildings) {
            if (!b.destroyed && !b.passive && distToRect(z.x, z.y, b) <= z.r) hurtBuilding(b, z.damage, 'fire');
          }
          for (const u of state.units) {
            if (u.alive && u.team === 'def' && sq(u.x - z.x) + sq(u.y - z.y) <= sq(z.r)) hurtUnit(u, z.damage, 'fire');
          }
        }
      }
      if (z.left > 0) state.zones[n++] = z;
    }
    state.zones.length = n;
  }

  /* --- projectiles --- */

  function landOnUnit(p, u) {
    let hit = u;
    let dmg = p.damage;
    // A shield maiden in front takes the arrow for whoever is behind her.
    if (p.team === 'def' && (p.kind === 'arrow' || p.kind === 'bolt')) {
      const dTarget = sq(u.x - p.sx) + sq(u.y - p.sy);
      for (const m of state.units) {
        if (!m.alive || !m.cover || m === u || m.team !== u.team) continue;
        if (sq(m.x - u.x) + sq(m.y - u.y) > sq(m.cover.radius)) continue;
        if (sq(m.x - p.sx) + sq(m.y - p.sy) >= dTarget) continue;
        hit = m;
        dmg = p.damage * (1 - m.cover.block);
        events.push({ type: 'block', id: m.id, x: m.x, y: m.y });
        break;
      }
    }
    if (hit.weakTo && hit.weakTo[p.from]) dmg *= hit.weakTo[p.from];
    hurtUnit(hit, dmg, p.kind);
  }

  function stepProjectiles() {
    const keep = [];
    for (const p of state.projectiles) {
      if (p.targetUnit) {
        const u = unitById(p.targetUnit);
        if (u && u.alive) { p.tx = u.x; p.ty = u.y; }
      }
      const dx = p.tx - p.x;
      const dy = p.ty - p.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > p.speed) {
        p.x += (dx / d) * p.speed;
        p.y += (dy / d) * p.speed;
        keep.push(p);
        continue;
      }
      p.x = p.tx;
      p.y = p.ty;
      const foes = p.team === 'def' ? 'atk' : 'def';
      if (p.targetUnit) {
        if (p.splash) {
          events.push({ type: 'blast', x: p.x, y: p.y, r: p.splash, team: p.team });
          for (const u of state.units) {
            if (!u.alive || u.team !== foes) continue;
            if (p.team === 'def' && !(u.flying ? p.air : p.ground)) continue;
            if (sq(u.x - p.x) + sq(u.y - p.y) <= sq(p.splash)) hurtUnit(u, p.damage, p.kind);
          }
        } else {
          const u = unitById(p.targetUnit);
          if (u && u.alive) landOnUnit(p, u);
        }
        if (p.burn) addBurn(p.x, p.y, p.burn.radius, p.burn.dps, p.burn.seconds);
        continue;
      }
      // A raider's shot at a building.
      const b = buildings[p.targetBuilding];
      if (p.splash) {
        events.push({ type: 'blast', x: p.x, y: p.y, r: p.splash, team: 'atk' });
        for (const o of buildings) {
          if (o.destroyed || o.passive) continue;
          if (distToRect(p.x, p.y, o) <= p.splash) {
            hurtBuilding(o, o.type === 'wall' && p.wallMultiplier ? p.unitDamage * p.wallMultiplier : p.unitDamage, p.kind);
          }
        }
        for (const u of state.units) {
          if (u.alive && u.team === 'def' && sq(u.x - p.x) + sq(u.y - p.y) <= sq(p.splash)) hurtUnit(u, p.unitDamage, p.kind);
        }
      } else if (!b.destroyed) {
        hurtBuilding(b, p.damage, p.kind);
      }
      if (p.freeze && b.defense && !b.destroyed) {
        b.frozen = Math.max(b.frozen, p.freeze);
        events.push({ type: 'freeze', id: b.id, x: b.cx, y: b.cy });
      }
      if (p.burn) addBurn(p.x, p.y, p.burn.radius, p.burn.dps, p.burn.seconds);
    }
    state.projectiles = keep;
  }

  /* --- specials --- */

  function nearestBuilding(x, y, filter) {
    let best = null;
    let bestD = Infinity;
    for (const b of buildings) {
      if (b.destroyed || b.passive || !filter(b)) continue;
      const d = distToRect(x, y, b);
      if (d < bestD || (d === bestD && best && b.idx < best.idx)) { bestD = d; best = b; }
    }
    return best ? { b: best, d: bestD } : null;
  }

  /** Where a special stands: 0–1 charged, whether it's ready or spent. */
  function abilityState(key) {
    const A = balance.abilities[key];
    if (!A) return null;
    const first = firstPlayed.get(key);
    const last = lastUsed.get(key);
    // first the charge after the hero lands, then the cooldown after each use
    const need = last === undefined ? R.charge[key] ?? 0 : R.cooldown?.[key] ?? Infinity;
    const from = last === undefined ? first : last;
    const charge = from === undefined ? 0 : Math.min(1, (state.tick - from) / Math.max(1, need));
    const alive = state.units.some((u) => u.alive && u.team === 'atk' && u.key === key);
    const left = from === undefined ? 0 : Math.max(0, need - (state.tick - from));   // ticks until ready (for the screen)
    return { key, played: first !== undefined, charge, left, need, used: last !== undefined && charge < 1, uses: last === undefined ? 0 : 1, alive, ready: first !== undefined && charge >= 1 && alive };
  }

  /**
   * Uses a hero's special now, on its oldest troop still standing. Checks
   * what the server will: the card was played, the special has charged and
   * hasn't been used. Returns an error sentence, or null.
   */
  function useAbility(key) {
    if (state.over) return 'The battle is over.';
    const st = abilityState(key);
    if (!st) return 'That hero has no special.';
    if (!st.played) return 'Drop the hero first.';
    if (st.charge < 1) return 'Still charging.';
    const u = state.units.find((x) => x.alive && x.team === 'atk' && x.key === key);
    if (!u) return 'None of them are left on the field.';
    const A = abilityAt(key, levels[key] ?? 1, balance);
    let cx = u.x;
    let cy = u.y;
    let focus = null;
    if (A.at === 'target' || A.at === 'chain') {
      focus = u.target >= 0 && !buildings[u.target].destroyed ? buildings[u.target] : nearestBuilding(u.x, u.y, (b) => b.countable)?.b ?? null;
      if (!focus) return 'Nothing left to aim at.';
    } else if (A.at === 'defense') {
      const near = nearestBuilding(u.x, u.y, (b) => Boolean(b.defense));
      if (!near || near.d > A.range) return 'No defence in reach yet.';
      focus = near.b;
    }
    if (focus) { cx = focus.cx; cy = focus.cy; }
    lastUsed.set(key, state.tick);
    state.deploys.push({ card: key, ability: true, tick: state.tick });
    events.push({ type: 'ability', key, x: cx, y: cy, r: A.radius ?? 0, from: { x: u.x, y: u.y } });

    if (A.at === 'chain') {
      const hit = new Set();
      let at = focus;
      const chain = [];
      for (let i = 0; i < A.chains && at; i += 1) {
        hit.add(at.idx);
        chain.push({ x: at.cx, y: at.cy });
        hurtBuilding(at, A.damage, key);
        const last = at;
        at = nearestBuilding(last.cx, last.cy, (b) => !hit.has(b.idx) && b.type !== 'wall');
        at = at && at.d <= A.hop ? at.b : null;
      }
      events.push({ type: 'chain', points: chain });
      return null;
    }
    const r = A.radius ?? 0;
    if (A.damage || A.wallDamage) {
      for (const b of buildings) {
        if (b.destroyed || b.passive || distToRect(cx, cy, b) > r) continue;
        const amount = b.type === 'wall' ? (A.wallDamage || A.damage * (A.wallMultiplier ?? 1)) : A.damage;
        if (amount > 0) hurtBuilding(b, amount, key);
      }
    }
    for (const o of state.units) {
      if (!o.alive || sq(o.x - cx) + sq(o.y - cy) > sq(r)) continue;
      if (o.team === 'def' && A.damage) hurtUnit(o, A.damage, key);
      if (o.team === 'atk' && A.heal) {
        o.hp = Math.min(o.maxHp, o.hp + A.heal);
        events.push({ type: 'heal', id: o.id, x: o.x, y: o.y, r: 0.6, team: 'atk' });
      }
      if (o.team === 'atk' && A.buff) {
        o.take = A.buff.take;
        o.takeTicks = Math.round(A.buff.seconds * tps);
      }
    }
    if (A.freeze) {
      for (const b of buildings) {
        if (b.destroyed || !b.defense || distToRect(cx, cy, b) > Math.max(r, 0.5)) continue;
        b.frozen = Math.max(b.frozen, Math.round(A.freeze * tps));
        events.push({ type: 'freeze', id: b.id, x: b.cx, y: b.cy });
      }
    }
    if (A.burn) addBurn(cx, cy, r, A.burn.dps, A.burn.seconds);
    if (A.stealth) {
      for (const o of state.units) if (o.alive && o.team === 'atk' && o.key === key) o.hidden = Math.max(o.hidden, Math.round(A.stealth * tps));
    }
    if (A.rage) {
      for (const o of state.units) {
        if (!o.alive || o.team !== 'atk' || (o !== u && sq(o.x - cx) + sq(o.y - cy) > sq(r))) continue;
        o.rage = Math.max(o.rage, Math.round(A.rage.seconds * tps));
        o.rageDamage = A.rage.damage;
        o.rageSpeed = A.rage.speed;
      }
    }
    if (A.selfHeal) {
      u.hp = Math.min(u.maxHp, u.hp + Math.round(u.maxHp * A.selfHeal));
      events.push({ type: 'heal', id: u.id, x: u.x, y: u.y, r: 0.6, team: 'atk' });
    }
    if (A.summon) {
      for (let i = 0; i < A.summon.count; i += 1) {
        spawnTroop(A.summon.key, levels[key] ?? 1, Math.min(F, Math.max(0, u.x + (rng() - 0.5) * 1.2)), Math.min(F, Math.max(0, u.y + (rng() - 0.5) * 1.2)));
      }
    }
    return null;
  }

  /* --- the tick --- */

  function step() {
    if (state.over) return [];
    // events from between ticks (a spell, a special, a drop) are kept: this tick's come after them
    for (const u of state.units) { u.px = u.x; u.py = u.y; }
    // the breach: how many of the raid are hitting each wall
    pressure.fill(0);
    for (const u of state.units) {
      if (!u.alive || u.team !== 'atk') continue;
      const w = u.blocker >= 0 ? u.blocker : u.target;
      if (w >= 0 && buildings[w].type === 'wall' && !buildings[w].destroyed) pressure[w] += 1;
    }

    // auras: a captain's makes allies near him hit harder; a paladin's heals them every second
    for (const u of state.units) u.boost = 1;
    for (const c of state.units) {
      if (!c.alive || c.team !== 'atk' || !c.aura) continue;
      const r2 = sq(c.aura.radius);
      const healNow = c.aura.heal && state.tick % tps === 0;
      for (const o of state.units) {
        if (!o.alive || o.team !== 'atk' || sq(o.x - c.x) + sq(o.y - c.y) > r2) continue;
        if (c.aura.damage && o !== c && o.boost < c.aura.damage) o.boost = c.aura.damage;
        if (healNow && o.hp < o.maxHp) {
          o.hp = Math.min(o.maxHp, o.hp + Math.round(c.aura.heal * levelFactor(c.level, growth)));
          events.push({ type: 'heal', id: o.id, x: o.x, y: o.y, r: 0.4, team: 'atk' });
        }
      }
    }

    for (const u of state.units) {
      if (!u.alive) continue;
      if (u.team === 'atk') stepUnit(u);
      else stepDefender(u);
    }
    for (const b of buildings) if (b.defense && !b.destroyed) stepDefense(b);
    stepProjectiles();
    stepZones();
    stepTraps();

    // The dead leave; a golem leaves smaller ones behind.
    const born = [];
    for (const u of state.units) {
      if (!u.alive && u.team === 'atk' && u.onDeath && !u.split) {
        u.split = true;
        for (let i = 0; i < u.onDeath.count; i += 1) {
          const ox = u.onDeath.count === 1 ? 0 : (i / (u.onDeath.count - 1) - 0.5) * 0.9;
          born.push([u.onDeath.key, u.level, u.x + ox, u.y + 0.2]);
        }
      }
    }
    // a necromancer near someone who fell this tick raises a skeleton there
    let raised = state.units.filter((o) => o.alive && o.key === 'skeleton').length + born.filter((b) => b[0] === 'skeleton').length;
    for (const dead of state.units) {
      if (dead.alive || dead.raisedFrom || dead.key === 'skeleton' || dead.siege) continue;
      dead.raisedFrom = true;
      for (const n of state.units) {
        if (!n.alive || !n.raise || n.raiseCd > 0 || raised >= n.raise.max) continue;
        if (sq(n.x - dead.x) + sq(n.y - dead.y) > sq(n.raise.radius)) continue;
        n.raiseCd = Math.round(n.raise.every * tps);
        raised += 1;
        born.push(['skeleton', n.level, dead.x, dead.y]);
        events.push({ type: 'raise', id: n.id, x: dead.x, y: dead.y });
        break;
      }
    }
    state.units = state.units.filter((u) => u.alive);
    for (const [key, level, x, y] of born) spawnTroop(key, level, x, y);

    state.energy = Math.min(R.energy_max, state.energy + (state.tick >= boostFrom ? boostRegen : R.energy_regen_per_tick));
    state.tick += 1;
    if (state.destroyedCount >= countable && countable > 0) end('destroyed');
    else if (state.tick >= maxTicks) end('time');
    const out = events;
    events = [];
    return out;
  }

  function end(reason) {
    if (state.over) return;
    state.over = true;
    state.reason = reason;
    events.push({ type: 'over', reason });
  }

  const canDrop = (x, y) => dropAllowed(x, y, dropRects, R);

  /**
   * Plays a card at (x, y) now. Checks exactly what the server will: the card
   * is in hand, there's energy for it, and the spot is clear of the keep.
   * Returns an error sentence, or null when the troops are on the field.
   */
  function deploy(key, x, y) {
    if (state.over) return 'The battle is over.';
    const pos = hand().indexOf(key);
    if (pos < 0) return 'That card isn’t in your hand.';
    const cost = R.energy[key];
    if (cost === undefined) return 'That card can’t be played.';
    if (state.energy < cost) return 'Not enough energy yet.';
    const rx = roundPos(x);
    const ry = roundPos(y);
    if (!canDrop(rx, ry)) return 'Too close to the keep. Drop troops outside the red area.';
    state.energy -= cost;
    state.queue.splice(pos, 1);
    state.queue.push(key);
    state.deploys.push({ card: key, x: rx, y: ry, tick: state.tick });
    if (!firstPlayed.has(key)) firstPlayed.set(key, state.tick);
    const t = balance.troops[key];
    const level = levels[key] ?? 1;
    for (let i = 0; i < t.count; i += 1) {
      const ox = i ? (rng() - 0.5) * 0.9 : 0;
      const oy = i ? (rng() - 0.5) * 0.9 : 0;
      spawnTroop(key, level, Math.min(F, Math.max(0, rx + ox)), Math.min(F, Math.max(0, ry + oy)));
    }
    if (t.companion) {
      for (let i = 0; i < t.companion.count; i += 1) {
        spawnTroop(t.companion.key, level, Math.min(F, Math.max(0, rx + 0.5)), Math.min(F, Math.max(0, ry + 0.3 * i)));
      }
    }
    return null;
  }

  /* --- the attacker's tools: spells, siege, Charge! --- */

  const onField = (x, y) => x >= 0 && y >= 0 && x <= F && y <= F;

  /**
   * Casts a spell at (x, y), anywhere on the field. Checks what the server
   * will: this attacker's town hall brings it, and there's one left.
   */
  function castSpell(key, x, y) {
    if (state.over) return 'The battle is over.';
    const sp = balance.spells[key];
    if (!sp) return 'There’s no such spell.';
    if (!(state.spellsLeft[key] > 0)) return allowed.spells[key] ? 'None of those left this raid.' : `Your town hall can’t cast ${sp.name} yet.`;
    const rx = roundPos(x);
    const ry = roundPos(y);
    if (!onField(rx, ry)) return 'Cast it on the field.';
    state.spellsLeft[key] -= 1;
    state.deploys.push({ card: `spell:${key}`, x: rx, y: ry, tick: state.tick });
    events.push({ type: 'spell', key, x: rx, y: ry, r: sp.radius });
    const r = sp.radius;
    // a spell's level is the caster's town hall: it grows like a hero does
    const lk = levelFactor(th, raidGrowth(balance));
    const dmg = Math.round((sp.damage ?? 0) * lk);
    if (key === 'fireball' || key === 'lightning') {
      for (const b of buildings) {
        if (b.destroyed || b.passive || distToRect(rx, ry, b) > r) continue;
        hurtBuilding(b, dmg, key);
        if (sp.stun && b.defense) { b.frozen = Math.max(b.frozen, Math.round(sp.stun * tps)); events.push({ type: 'freeze', id: b.id, x: b.cx, y: b.cy }); }
      }
      for (const o of state.units) {
        if (!o.alive || o.team !== 'def' || sq(o.x - rx) + sq(o.y - ry) > sq(r)) continue;
        hurtUnit(o, Math.round((sp.guardDamage ?? sp.damage) * lk), key);
        if (sp.stun && o.alive) o.frozen = Math.max(o.frozen, Math.round(sp.stun * tps));
      }
    } else if (key === 'freeze') {
      const ticks = Math.round(sp.seconds * tps);
      for (const b of buildings) {
        if (b.destroyed || !b.defense || distToRect(rx, ry, b) > r) continue;
        b.frozen = Math.max(b.frozen, ticks);
        events.push({ type: 'freeze', id: b.id, x: b.cx, y: b.cy });
      }
      for (const o of state.units) if (o.alive && o.team === 'def' && sq(o.x - rx) + sq(o.y - ry) <= sq(r)) o.frozen = Math.max(o.frozen, ticks);
    } else if (key === 'heal') {
      const pulse = Math.max(1, Math.round(tps / 2));
      state.zones.push({ kind: 'heal', x: rx, y: ry, r, left: Math.round(sp.seconds * tps), pulse, cd: 0, heal: Math.round(sp.heal * lk) });
    } else if (key === 'rage') {
      state.zones.push({ kind: 'rage', x: rx, y: ry, r, left: Math.round(sp.seconds * tps), pulse: 1, cd: 0, damage: sp.damage, speed: sp.speed });
    }
    return null;
  }

  /** Lands a siege machine at (x, y): energy, one left, clear of the keep (as for troops). */
  function deploySiege(key, x, y) {
    if (state.over) return 'The battle is over.';
    const sg = balance.siege[key];
    if (!sg) return 'There’s no such machine.';
    if (!(state.siegeLeft[key] > 0)) return allowed.siege[key] ? 'None of those left this raid.' : `Your town hall can’t bring a ${sg.name.toLowerCase()} yet.`;
    const cost = R.siege?.[key]?.energy ?? sg.energy * 1000;
    if (state.energy < cost) return 'Not enough energy yet.';
    const rx = roundPos(x);
    const ry = roundPos(y);
    if (!canDrop(rx, ry)) return 'Too close to the keep. Land it outside the red area.';
    state.energy -= cost;
    state.siegeLeft[key] -= 1;
    state.deploys.push({ card: `siege:${key}`, x: rx, y: ry, tick: state.tick });
    spawnTroop(key, th, rx, ry);
    return null;
  }

  /** Charge!: every troop on the field pushes to the building nearest the army, faster, for a few seconds. */
  function charge() {
    if (state.over) return 'The battle is over.';
    const C = balance.charge;
    const army = state.units.filter((u) => u.alive && u.team === 'atk' && u.targets !== 'allies');
    if (!army.length) return 'Nobody on the field to charge.';
    if (state.tick - state.lastCharge < (R.charge_cooldown ?? C.cooldown * tps)) return 'Your troops are catching their breath.';
    state.lastCharge = state.tick;
    state.deploys.push({ card: 'charge', tick: state.tick });
    let sx = 0; let sy = 0;
    for (const u of army) { sx += u.x; sy += u.y; }
    const goal = nearestBuilding(sx / army.length, sy / army.length, (b) => b.countable);
    const ticks = Math.round(C.seconds * tps);
    for (const u of army) {
      u.charging = ticks;
      if (goal && u.targets !== 'walls' && !u.flying) { u.target = goal.b.idx; u.foe = 0; planPath(u); }
      else if (goal && u.flying) { u.target = goal.b.idx; u.path = null; }
    }
    events.push({ type: 'charge', x: sx / army.length, y: sy / army.length, to: goal ? { x: goal.b.cx, y: goal.b.cy } : null });
    return null;
  }

  /** What's left of the tools, for the screen and the plans. */
  function toolsLeft() {
    return {
      th,
      spells: { ...state.spellsLeft },
      siege: { ...state.siegeLeft },
      siegeCost: Object.fromEntries(Object.keys(balance.siege).map((k) => [k, R.siege?.[k]?.energy ?? balance.siege[k].energy * 1000])),
      charge: Math.min(1, (state.tick - state.lastCharge) / Math.max(1, R.charge_cooldown ?? balance.charge.cooldown * tps)),
    };
  }

  return {
    state,
    buildings,
    rules: R,
    field: F,
    margin: M,
    maxTicks,
    dt,
    hand,
    next: () => state.queue[R.hand_size] ?? null,
    step,
    deploy,
    canDrop,
    useAbility,
    abilityState,
    castSpell,
    deploySiege,
    charge,
    tools: toolsLeft,
    retreat: () => end('retreat'),
    destroyedIds: () => buildings.filter((b) => b.destroyed && !TRAPS.has(b.type)).map((b) => b.id),
    result: () => ({
      stars: state.stars,
      destruction: state.destruction,
      townHallDestroyed: state.townHallDestroyed,
      destroyed: buildings.filter((b) => b.destroyed && !TRAPS.has(b.type)).map((b) => b.id),
      fallen: [...state.fallen],
      reason: state.reason,
      ticks: state.tick,
    }),
  };
}

/**
 * Re-runs a saved raid. Drops and specials are applied at the start of their
 * tick, which is exactly when the live battle applied them (between steps).
 */
export function createReplay({ layout, seed, deck, deploys, defenders = [], balance = BALANCE, tools = null }) {
  const battle = createBattle({ layout, seed, deck, defenders, balance, tools });
  const pending = [...deploys].sort((a, b) => a.tick - b.tick);
  let i = 0;
  const step = () => {
    const out = [];
    while (i < pending.length && pending[i].tick === battle.state.tick) {
      const d = pending[i];
      i += 1;
      if (d.ability) {
        const error = battle.useAbility(d.card);
        out.push({ type: 'usedAbility', card: d.card, error });
      } else if (d.card === 'charge') {
        out.push({ type: 'charged', error: battle.charge() });
      } else if (String(d.card).startsWith('spell:')) {
        out.push({ type: 'cast', card: d.card, x: d.x, y: d.y, error: battle.castSpell(d.card.slice(6), d.x, d.y) });
      } else if (String(d.card).startsWith('siege:')) {
        out.push({ type: 'deployed', card: d.card, x: d.x, y: d.y, error: battle.deploySiege(d.card.slice(6), d.x, d.y) });
      } else {
        const error = battle.deploy(d.card, d.x, d.y);
        out.push({ type: 'deployed', card: d.card, x: d.x, y: d.y, error });
      }
    }
    return out.concat(battle.step());
  };
  return { ...battle, step, pendingDeploys: () => pending.slice(i) };
}

/** Runs a whole battle with no screen: tests and checks. */
export function simulate({ layout, seed, deck, defenders = [], plan, balance = BALANCE, retreatAt = null, tools = null }) {
  const battle = createBattle({ layout, seed, deck, defenders, balance, tools });
  while (!battle.state.over) {
    plan?.(battle);
    if (retreatAt !== null && battle.state.tick >= retreatAt) battle.retreat();
    else battle.step();
  }
  return { ...battle.result(), deploys: battle.state.deploys, battle };
}
