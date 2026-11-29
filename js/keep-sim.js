/**
 * Kindlekeep's battle, as pure, deterministic logic. No DOM, no drawing.
 *
 * The same inputs — the server's seed, the defender's layout snapshot, the
 * attacker's deck and the list of drops (card, x, y, tick) — always produce
 * the same battle, on any phone. That is what makes replays exact and lets
 * the server check a raid's record. It holds only because:
 *   - time moves in fixed ticks (BALANCE.battle.ticksPerSecond), never by frame;
 *   - the only randomness is a seeded mulberry32;
 *   - the maths is + − × ÷ and Math.sqrt, which every engine rounds the same
 *     way (no sin/cos/atan2/pow, which engines are free to round differently);
 *   - energy is counted in whole thousandths, as on the server;
 *   - every list is walked in a fixed order (by id).
 *
 * Coordinates are in tiles on the battlefield: the defender's 20×20 plot sits
 * at (margin, margin), and the margin band around it is where troops drop.
 *
 * Used by the live battle, the replay, and the balance tests.
 */

import { BALANCE, DEFENSES, troopAt, buildingAt, serverRules } from './keep-balance.js?v=58';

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

/** Inside the drop band: on the field, outside the plot. */
export function inDeployZone(x, y, rules = serverRules()) {
  const M = rules.margin;
  const P = rules.plot;
  const F = P + 2 * M;
  if (!(x >= 0 && y >= 0 && x <= F && y <= F)) return false;
  return x < M || x > M + P || y < M || y > M + P;
}

/** The record's position precision: one decimal, as stored. */
export const roundPos = (v) => Math.round(v * 10) / 10;

/* ================================================================ battle == */

/**
 * layout: [{ id, type, level, x, y, w, h, stock }] in plot tiles (server snapshot)
 * deck:   [{ key, level }] in cycle order
 */
export function createBattle({ layout, seed, deck, balance = BALANCE }) {
  const R = serverRules(balance);
  const B = balance.battle;
  const tps = R.ticks_per_second;
  const dt = 1 / tps;
  const M = R.margin;
  const F = R.plot + 2 * M;
  const maxTicks = R.ticks_per_second * R.battle_seconds;
  const rng = mulberry32(seed);

  /* --- buildings --- */
  const buildings = layout.map((row, idx) => {
    const stats = buildingAt(row.type, row.level);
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
      countable: row.type !== 'wall' && row.type !== 'trap',
      defense: DEFENSES.has(row.type) ? stats : null,
      trap: row.type === 'trap' ? stats : null,
      revealed: row.type !== 'trap',
      cooldown: 0,
      target: -1,
      stock: row.stock ?? 0,
    };
  });
  const countable = buildings.filter((b) => b.countable).length;

  // Which building sits on each tile (traps don't block).
  const occ = new Int32Array(F * F).fill(-1);
  for (const b of buildings) {
    if (b.type === 'trap') continue;
    for (let ty = b.y; ty < b.y + b.h; ty += 1) {
      for (let tx = b.x; tx < b.x + b.w; tx += 1) occ[ty * F + tx] = b.idx;
    }
  }
  const blockerAt = (cell) => {
    const i = occ[cell];
    return i >= 0 && !buildings[i].destroyed ? buildings[i] : null;
  };

  /* --- state --- */
  const state = {
    tick: 0,
    energy: R.energy_start,
    queue: deck.map((d) => d.key),
    units: [],
    projectiles: [],
    destroyedCount: 0,
    destruction: 0,
    townHallDestroyed: false,
    stars: 0,
    over: false,
    reason: null,
    deploys: [],
  };
  const levels = Object.fromEntries(deck.map((d) => [d.key, d.level ?? 1]));
  let nextUnitId = 1;
  let events = [];

  const hand = () => state.queue.slice(0, R.hand_size);

  /* --- pathfinding: A* on the tile grid ---
     Walking costs 10 a tile (14 diagonally). Entering a wall costs extra
     (wallPathCost), a building far more: a troop goes round when the detour
     is cheaper and breaks through when it isn't. */
  const gScore = new Int32Array(F * F);
  const came = new Int32Array(F * F);
  const closed = new Uint8Array(F * F);

  function enterCost(cell) {
    const b = blockerAt(cell);
    if (!b) return 0;
    return b.type === 'wall' ? B.wallPathCost : B.buildingPathCost;
  }

  function findPath(sx, sy, goalTest, heuristic) {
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
    let expanded = 0;
    while (heap.length) {
      const [, , cell] = pop();
      if (closed[cell]) continue;
      closed[cell] = 1;
      const cx = cell % F;
      const cy = (cell - cx) / F;
      if (goalTest(cx, cy, cell)) {
        const path = [];
        for (let c = cell; c !== start; c = came[c]) path.push(c);
        return path.reverse();
      }
      if ((expanded += 1) > F * F * 2) break;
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

  /* --- targets --- */

  function nearest(u, filter) {
    let best = null;
    let bestD = Infinity;
    for (const b of buildings) {
      if (b.destroyed || !filter(b)) continue;
      const d = distToRect(u.x, u.y, b);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  function chooseTarget(u) {
    let t = null;
    if (u.targets === 'defenses') t = nearest(u, (b) => Boolean(b.defense));
    else if (u.targets === 'walls') t = nearest(u, (b) => b.type === 'wall');
    if (!t) t = nearest(u, (b) => b.countable);
    u.target = t ? t.idx : -1;
    u.blocker = -1;
    u.path = null;
    u.pathPos = 0;
  }

  function planPath(u) {
    const t = buildings[u.target];
    const sx = Math.min(F - 1, Math.max(0, Math.floor(u.x)));
    const sy = Math.min(F - 1, Math.max(0, Math.floor(u.y)));
    const reach = u.range + 0.25;
    const goal = (cx, cy, cell) => {
      const b = blockerAt(cell);
      if (b && b.idx !== t.idx) return false;
      return distToRect(cx + 0.5, cy + 0.5, t) <= reach;
    };
    const heuristic = (cx, cy) => Math.max(0, Math.floor((distToRect(cx + 0.5, cy + 0.5, t) - u.range) * 10));
    u.path = findPath(sx, sy, goal, heuristic) ?? [];
    u.pathPos = 0;
    u.repath = tps;   // don't re-plan more than once a second when stuck
  }

  /* --- damage --- */

  function hurtBuilding(b, amount, from) {
    if (b.destroyed) return;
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
        state.stars = (state.destruction >= 50 ? 1 : 0) + (state.townHallDestroyed ? 1 : 0) + (state.destruction === 100 ? 1 : 0);
      }
    }
  }

  function hurtUnit(u, amount, from) {
    if (!u.alive) return;
    const dmg = Math.max(1, Math.round(amount));
    u.hp -= dmg;
    events.push({ type: 'hitUnit', id: u.id, amount: dmg, x: u.x, y: u.y, from });
    if (u.hp <= 0) {
      u.hp = 0;
      u.alive = false;
      events.push({ type: 'died', id: u.id, key: u.key, x: u.x, y: u.y });
    }
  }

  const damageTo = (u, b) => (b.type === 'wall' && u.wallMultiplier ? u.damage * u.wallMultiplier : u.damage);

  /* --- units --- */

  function spawn(key, level, x, y) {
    const s = troopAt(key, level);
    const u = {
      id: nextUnitId,
      key,
      level,
      x, y, px: x, py: y,
      hp: s.health,
      maxHp: s.health,
      damage: s.damage,
      heal: s.heal,
      hitTicks: Math.max(1, Math.round(s.hitSpeed * tps)),
      step: s.speed / tps,
      range: s.range,
      splash: s.splash ?? 0,
      projectile: s.projectile ?? null,
      flying: Boolean(s.flying),
      floats: Boolean(s.floats),
      targets: s.targets,
      wallMultiplier: s.wallMultiplier ?? 0,
      onDeath: s.onDeath ?? null,
      alive: true,
      cooldown: 0,
      target: -1,
      blocker: -1,
      path: null,
      pathPos: 0,
      repath: 0,
      facing: 1,
      attacking: false,
    };
    nextUnitId += 1;
    state.units.push(u);
    events.push({ type: 'spawn', id: u.id, key, x, y });
    return u;
  }

  function moveToward(u, tx, ty) {
    const dx = tx - u.x;
    const dy = ty - u.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (dx > 0.01) u.facing = 1;
    else if (dx < -0.01) u.facing = -1;
    if (d <= u.step) {
      u.x = tx;
      u.y = ty;
      return true;
    }
    u.x += (dx / d) * u.step;
    u.y += (dy / d) * u.step;
    return false;
  }

  function strike(u, b) {
    u.attacking = true;
    if (b.cx > u.x + 0.05) u.facing = 1;
    else if (b.cx < u.x - 0.05) u.facing = -1;
    if (u.cooldown > 0) return;
    u.cooldown = u.hitTicks;
    if (u.projectile) {
      state.projectiles.push({
        kind: u.projectile, team: 'atk', x: u.x, y: u.y - 0.3,
        speed: balance.projectiles[u.projectile] / tps,
        targetBuilding: b.idx, tx: b.cx, ty: b.cy,
        damage: damageTo(u, b), splash: u.splash, wallMultiplier: u.wallMultiplier, unitDamage: u.damage,
      });
      events.push({ type: 'shot', kind: u.projectile, team: 'atk', x: u.x, y: u.y });
    } else {
      hurtBuilding(b, damageTo(u, b), u.key);
    }
  }

  function stepHealer(u) {
    let best = null;
    let bestD = Infinity;
    for (const o of state.units) {
      if (!o.alive || o === u || o.targets === 'allies') continue;
      const hurt = o.hp < o.maxHp ? 0 : 1000;
      const d = Math.sqrt(sq(o.x - u.x) + sq(o.y - u.y)) + hurt;
      if (d < bestD) { bestD = d; best = o; }
    }
    if (u.cooldown <= 0) {
      let healed = false;
      for (const o of state.units) {
        if (!o.alive || o === u || o.hp >= o.maxHp) continue;
        if (sq(o.x - u.x) + sq(o.y - u.y) <= sq(u.range)) {
          o.hp = Math.min(o.maxHp, o.hp + u.heal);
          healed = true;
        }
      }
      if (healed) {
        u.cooldown = u.hitTicks;
        events.push({ type: 'heal', id: u.id, x: u.x, y: u.y, r: u.range });
      }
    }
    if (best) {
      const d = Math.sqrt(sq(best.x - u.x) + sq(best.y - u.y));
      if (d > 1.2) moveToward(u, best.x, best.y);
    }
  }

  function stepUnit(u) {
    u.attacking = false;
    if (u.cooldown > 0) u.cooldown -= 1;
    if (u.repath > 0) u.repath -= 1;
    if (u.targets === 'allies') { stepHealer(u); return; }

    if (u.target < 0 || buildings[u.target].destroyed) chooseTarget(u);
    if (u.target < 0) return;
    const t = buildings[u.target];

    if (u.flying) {
      if (distToRect(u.x, u.y, t) <= u.range) strike(u, t);
      else moveToward(u, t.cx, t.cy);
      return;
    }

    if (u.blocker >= 0 && buildings[u.blocker].destroyed) u.blocker = -1;
    if (u.blocker >= 0) {
      const w = buildings[u.blocker];
      if (distToRect(u.x, u.y, w) <= u.range + 0.6) { strike(u, w); return; }
      u.blocker = -1;
    }
    if (distToRect(u.x, u.y, t) <= u.range) { strike(u, t); return; }

    if (!u.path || u.pathPos >= u.path.length) {
      if (u.repath > 0 && u.path) return;
      planPath(u);
      if (!u.path.length) return;
    }
    const cell = u.path[u.pathPos];
    const b = blockerAt(cell);
    if (b && b.idx !== t.idx) {
      // Something is in the way: break it.
      u.blocker = b.idx;
      if (distToRect(u.x, u.y, b) <= u.range + 0.6) strike(u, b);
      else {
        const cx = cell % F;
        moveToward(u, cx + 0.5, (cell - cx) / F + 0.5);
      }
      return;
    }
    const cx = cell % F;
    if (moveToward(u, cx + 0.5, (cell - cx) / F + 0.5)) u.pathPos += 1;
  }

  /* --- defences --- */

  function canHit(d, u) {
    return u.alive && (u.flying ? d.air : d.ground);
  }

  function stepDefense(b) {
    const d = b.defense;
    if (b.cooldown > 0) b.cooldown -= 1;
    let target = b.target >= 0 ? state.units.find((u) => u.id === b.target) : null;
    const reach = d.range + Math.max(b.w, b.h) / 2;
    if (target && (!canHit(d, target) || sq(target.x - b.cx) + sq(target.y - b.cy) > sq(reach))) target = null;
    if (!target) {
      let bestD = Infinity;
      for (const u of state.units) {
        if (!canHit(d, u)) continue;
        const dd = sq(u.x - b.cx) + sq(u.y - b.cy);
        if (dd <= sq(reach) && dd < bestD) { bestD = dd; target = u; }
      }
    }
    b.target = target ? target.id : -1;
    if (!target || b.cooldown > 0) return;
    b.cooldown = Math.max(1, Math.round(d.hitSpeed * tps));
    state.projectiles.push({
      kind: d.projectile, team: 'def', x: b.cx, y: b.cy - 0.8,
      speed: d.projectileSpeed / tps,
      targetUnit: target.id, tx: target.x, ty: target.y,
      damage: d.damage, splash: d.splash, air: d.air, ground: d.ground,
    });
    events.push({ type: 'shot', kind: d.projectile, team: 'def', id: b.id, x: b.cx, y: b.cy });
  }

  function stepTraps() {
    for (const b of buildings) {
      if (!b.trap || b.destroyed) continue;
      const hit = state.units.some((u) => u.alive && !u.flying && !u.floats
        && sq(u.x - b.cx) + sq(u.y - b.cy) <= sq(b.trap.trigger));
      if (!hit) continue;
      b.revealed = true;
      b.destroyed = true;
      b.hp = 0;
      events.push({ type: 'trap', id: b.id, x: b.cx, y: b.cy, r: b.trap.radius });
      for (const u of state.units) {
        if (!u.alive || u.flying) continue;
        if (sq(u.x - b.cx) + sq(u.y - b.cy) <= sq(b.trap.radius)) hurtUnit(u, b.trap.damage, 'trap');
      }
    }
  }

  /* --- projectiles --- */

  function stepProjectiles() {
    const keep = [];
    for (const p of state.projectiles) {
      if (p.team === 'def') {
        const u = state.units.find((x) => x.id === p.targetUnit);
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
      if (p.team === 'def') {
        if (p.splash) {
          events.push({ type: 'blast', x: p.x, y: p.y, r: p.splash, team: 'def' });
          for (const u of state.units) {
            if (!u.alive || !(u.flying ? p.air : p.ground)) continue;
            if (sq(u.x - p.x) + sq(u.y - p.y) <= sq(p.splash)) hurtUnit(u, p.damage, p.kind);
          }
        } else {
          const u = state.units.find((x) => x.id === p.targetUnit);
          if (u && u.alive) hurtUnit(u, p.damage, p.kind);
        }
      } else if (p.splash) {
        events.push({ type: 'blast', x: p.x, y: p.y, r: p.splash, team: 'atk' });
        for (const b of buildings) {
          if (b.destroyed || b.type === 'trap') continue;
          if (distToRect(p.x, p.y, b) <= p.splash) {
            hurtBuilding(b, b.type === 'wall' && p.wallMultiplier ? p.unitDamage * p.wallMultiplier : p.unitDamage, p.kind);
          }
        }
      } else {
        const b = buildings[p.targetBuilding];
        if (!b.destroyed) hurtBuilding(b, p.damage, p.kind);
      }
    }
    state.projectiles = keep;
  }

  /* --- the tick --- */

  function step() {
    if (state.over) return [];
    events = [];
    for (const u of state.units) { u.px = u.x; u.py = u.y; }

    for (const u of state.units) if (u.alive) stepUnit(u);
    for (const b of buildings) if (b.defense && !b.destroyed) stepDefense(b);
    stepProjectiles();
    stepTraps();

    // The dead leave; a golem leaves mosslings behind.
    const born = [];
    for (const u of state.units) {
      if (!u.alive && u.onDeath && !u.split) {
        u.split = true;
        for (let i = 0; i < u.onDeath.count; i += 1) {
          born.push([u.onDeath.key, u.level, u.x + (i ? 0.45 : -0.45), u.y + 0.2]);
        }
      }
    }
    state.units = state.units.filter((u) => u.alive);
    for (const [key, level, x, y] of born) spawn(key, level, x, y);

    state.energy = Math.min(R.energy_max, state.energy + R.energy_regen_per_tick);
    state.tick += 1;
    if (state.destroyedCount >= countable && countable > 0) end('destroyed');
    else if (state.tick >= maxTicks) end('time');
    return events;
  }

  function end(reason) {
    if (state.over) return;
    state.over = true;
    state.reason = reason;
    events.push({ type: 'over', reason });
  }

  /**
   * Plays a card at (x, y) now. Checks exactly what the server will: the card
   * is in hand, there's energy for it, and the spot is in the drop band.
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
    if (!inDeployZone(rx, ry, R)) return 'Drop troops outside the keep, on the grass around it.';
    state.energy -= cost;
    state.queue.splice(pos, 1);
    state.queue.push(key);
    state.deploys.push({ card: key, x: rx, y: ry, tick: state.tick });
    const t = balance.troops[key];
    for (let i = 0; i < t.count; i += 1) {
      const ox = i ? (rng() - 0.5) * 0.9 : 0;
      const oy = i ? (rng() - 0.5) * 0.9 : 0;
      spawn(key, levels[key] ?? 1, Math.min(F, Math.max(0, rx + ox)), Math.min(F, Math.max(0, ry + oy)));
    }
    return null;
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
    retreat: () => end('retreat'),
    destroyedIds: () => buildings.filter((b) => b.destroyed && b.type !== 'trap').map((b) => b.id),
    result: () => ({
      stars: state.stars,
      destruction: state.destruction,
      townHallDestroyed: state.townHallDestroyed,
      destroyed: buildings.filter((b) => b.destroyed && b.type !== 'trap').map((b) => b.id),
      reason: state.reason,
      ticks: state.tick,
    }),
  };
}

/**
 * Re-runs a saved raid. Drops are applied at the start of their tick, which
 * is exactly when the live battle applied them (between two steps).
 */
export function createReplay({ layout, seed, deck, deploys, balance = BALANCE }) {
  const battle = createBattle({ layout, seed, deck, balance });
  const pending = [...deploys].sort((a, b) => a.tick - b.tick);
  let i = 0;
  const step = () => {
    const out = [];
    while (i < pending.length && pending[i].tick === battle.state.tick) {
      const d = pending[i];
      i += 1;
      const error = battle.deploy(d.card, d.x, d.y);
      out.push({ type: 'deployed', card: d.card, x: d.x, y: d.y, error });
    }
    return out.concat(battle.step());
  };
  return { ...battle, step, pendingDeploys: () => pending.slice(i) };
}

/** Runs a whole battle with no screen: tests and checks. */
export function simulate({ layout, seed, deck, plan, balance = BALANCE, retreatAt = null }) {
  const battle = createBattle({ layout, seed, deck, balance });
  while (!battle.state.over) {
    plan?.(battle);
    if (retreatAt !== null && battle.state.tick >= retreatAt) battle.retreat();
    else battle.step();
  }
  return { ...battle.result(), deploys: battle.state.deploys, battle };
}
