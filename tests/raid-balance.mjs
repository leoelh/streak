/**
 * Kindlekeep raid balance, in Node with nothing to install:
 *
 *   node tests/raid-balance.mjs                  the table (24 seeds a row: 216 raids)
 *   node tests/raid-balance.mjs --seeds 8        fewer
 *   node tests/raid-balance.mjs --modules <dir>  against another copy of keep-sim.js
 *                                                and keep-balance.js (a "before")
 *
 * Dev only: the app never loads this file. Three attackers on three keeps,
 * each over many seeds, and what they score:
 *
 *   careless   everything it can afford, the moment it can, all in one spot;
 *              never a special, a spell, siege or Charge!
 *   sensible   a tank first, the rest behind it, in waves, from one side;
 *              specials when they're ready; no spells, siege or Charge!
 *   smart      the weakest side (the fewest defences reach it); a tank first,
 *              wall breakers and the battering ram on the wall, the catapult
 *              and the ranged behind; specials whenever ready; freeze and
 *              fireball on the defences that reach the attack, heal on a
 *              hurt crowd, rage on the push; Charge! once the wall is down
 *
 * The aims: careless 0-1 stars, sensible 1-2, smart 2-3. Exits 1 when a row
 * misses its aim (unless --no-aims).
 */

import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const DIR = path.resolve(arg('--modules', fileURLToPath(new URL('../js', import.meta.url))));
const SEEDS = Number(arg('--seeds', 24));
const AIMS = !process.argv.includes('--no-aims');
const { BALANCE, serverRules, raidSeconds = () => 180, clockText = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` } = await import(pathToFileURL(path.join(DIR, 'keep-balance.js')).href);
const { createBattle } = await import(pathToFileURL(path.join(DIR, 'keep-sim.js')).href);

/* ------------------------------------------------------------- the keeps -- */

let ids = 0;
const id = (p) => `${p}${(ids += 1)}`;
const box = (type, x, y, w, h, level = 1) => ({ id: id(type), type, level, x, y, w, h, stock: type === 'goldmine' ? 300 : 0 });
function ring(a, b, level) {
  const out = [];
  for (let i = a; i <= b; i += 1) for (const [x, y] of [[i, a], [i, b], [a, i], [b, i]]) if (!out.some((w) => w.x === x && w.y === y)) out.push(box('wall', x, y, 1, 1, level));
  return out;
}
const guards = (post, kinds) => kinds.map((kind) => ({ id: id('guard'), kind, post: post.id }));

/** Town hall 1, as every new keep starts, with the mine and vault a player builds first. */
function th1() {
  const post = box('guardpost', 6, 12, 2, 2);
  return {
    th: 1,
    layout: [box('townhall', 8, 8, 4, 4), box('archer', 6, 6, 2, 2), box('cannon', 12, 6, 2, 2), post,
      box('vault', 12, 12, 2, 2), box('goldmine', 1, 9, 2, 2), box('house', 16, 3, 2, 2), ...ring(5, 14, 1)],
    defenders: guards(post, ['spearman', 'spearman', 'spearman']),
  };
}

/** Town hall 3, built out sensibly. */
function th3() {
  const post = box('guardpost', 6, 12, 2, 2, 3);
  return {
    th: 3,
    layout: [box('townhall', 8, 8, 4, 4, 3), box('archer', 6, 6, 2, 2, 3), box('archer', 12, 12, 2, 2, 3),
      box('cannon', 12, 6, 2, 2, 3), box('cannon', 6, 9, 2, 2, 2), box('magetower', 12, 9, 2, 2, 1), box('watchtower', 9, 5, 2, 2, 1), post,
      box('vault', 9, 13, 2, 2, 3), box('goldmine', 1, 9, 2, 2, 3), box('goldmine', 17, 9, 2, 2, 3), box('house', 16, 2, 2, 2, 2),
      box('trap', 4, 10, 1, 1, 1), box('trap', 15, 10, 1, 1, 1), box('tarpit', 15, 4, 2, 2, 1), ...ring(4, 15, 3)],
    defenders: [...guards(post, ['spearman', 'spearman', 'archerguard', 'archerguard'])],
  };
}

/** Town hall 5, maxed: every defence at its top, iron walls, a full guard. */
function th5() {
  const post1 = box('guardpost', 6, 14, 2, 2, 5);
  const post2 = box('guardpost', 16, 6, 2, 2, 5);
  return {
    th: 5,
    layout: [box('townhall', 10, 10, 4, 4, 5),
      box('archer', 7, 7, 2, 2, 5), box('archer', 15, 15, 2, 2, 5), box('archer', 7, 15, 2, 2, 5),
      box('cannon', 15, 7, 2, 2, 5), box('cannon', 10, 7, 2, 2, 5), box('cannon', 10, 15, 2, 2, 4),
      box('magetower', 7, 11, 2, 2, 3), box('magetower', 15, 11, 2, 2, 3),
      box('crossbow', 12, 7, 2, 2, 3), box('crossbow', 12, 15, 2, 2, 3),
      box('watchtower', 17, 9, 2, 2, 3), box('watchtower', 5, 9, 2, 2, 3),
      post1, post2, box('vault', 13, 13, 2, 2, 5), box('vault', 9, 13, 1, 1, 5),
      box('goldmine', 1, 10, 2, 2, 5), box('goldmine', 21, 10, 2, 2, 5), box('goldmine', 11, 1, 2, 2, 5),
      box('house', 1, 1, 2, 2, 5), box('house', 21, 1, 2, 2, 5), box('blacksmith', 21, 20, 2, 2, 5), box('herohall', 1, 20, 3, 3, 3),
      box('trap', 5, 12, 1, 1, 3), box('trap', 18, 12, 1, 1, 3), box('bombtrap', 12, 5, 1, 1, 3), box('bombtrap', 12, 18, 1, 1, 3),
      box('tarpit', 3, 4, 2, 2, 3), ...ring(4, 19, 5)],
    defenders: [...guards(post1, ['knightguard', 'spearman', 'archerguard']), ...guards(post2, ['knightguard', 'spearman', 'archerguard']),
      { id: 'hero', hero: 'knight', level: 4 }],
  };
}

/* ---------------------------------------------------------- the plans -- */

const TANKS = new Set(['knight', 'giant', 'golem', 'shieldmaiden', 'stonegolem']);
const BREAKERS = new Set(['wallbreaker', 'ram']);
const HEALERS = new Set(['healer', 'monk']);

function dropPoint(battle, side, along, back = 0) {
  const F = battle.field;
  const M = battle.margin;
  const a = along + M;
  for (let d = 8; d >= 0; d -= 0.5) {
    const out = d - back;
    const p = [{ x: out, y: a }, { x: a, y: out }, { x: F - out, y: a }, { x: a, y: F - out }][side];
    if (out >= 0 && battle.canDrop(p.x, p.y)) return p;
  }
  return [{ x: 0.5, y: a }, { x: a, y: 0.5 }, { x: F - 0.5, y: a }, { x: a, y: F - 0.5 }][side];
}
const seedSide = (seed) => ({ side: seed % 4, along: 8 + ((seed * 7) % 8) });

/** The side whose landing spot the fewest defences reach. */
function quietSide(battle, along) {
  let best = 0;
  let bestThreat = Infinity;
  for (let side = 0; side < 4; side += 1) {
    for (const a of [along - 4, along - 2, along, along + 2, along + 4]) {
      const p = dropPoint(battle, side, a);
      let threat = 0;
      for (const d of battle.buildings) {
        if (!d.defense) continue;
        const dist = Math.sqrt((d.cx - p.x) ** 2 + (d.cy - p.y) ** 2);
        // what the army walks into from here, not only what reaches the landing square
        if (dist < d.defense.range + 9) threat += (d.defense.damage / d.defense.hitSpeed) * (1 + Math.max(0, d.defense.range + 9 - dist) / 9);
      }
      if (threat < bestThreat) { bestThreat = threat; best = { side, along: a }; }
    }
  }
  return best;
}

const cost = (b, k) => b.rules.energy[k];

function careless(seed) {
  const s = seedSide(seed);
  return (b) => {
    for (const key of b.hand()) {
      if (b.state.energy >= cost(b, key)) { const p = dropPoint(b, s.side, s.along); b.deploy(key, p.x, p.y); return; }
    }
  };
}

function useAbilities(b) {
  for (const key of new Set(b.state.deploys.filter((d) => !d.ability && !String(d.card).includes(':') && d.card !== 'charge').map((d) => d.card))) {
    if (b.abilityState(key)?.ready) b.useAbility(key);
  }
}

/** Waves from one side: a tank first, the rest behind it. Specials when ready. */
function sensible(seed) {
  const s = seedSide(seed);
  let wave = -1;
  return (b) => {
    const S = b.state;
    if (S.tick % 4) return;
    useAbilities(b);
    const hand = b.hand();
    const front = dropPoint(b, s.side, s.along);
    const back = dropPoint(b, s.side, s.along, 1.5);
    const tankUp = S.units.some((u) => u.team === 'atk' && TANKS.has(u.key));
    const tank = hand.find((k) => TANKS.has(k));
    if (!tankUp && tank) {
      if (S.energy >= Math.min(b.rules.energy_max, cost(b, tank) + 3000)) { b.deploy(tank, front.x, front.y); wave = S.tick; }
      return;
    }
    if (S.tick - wave < 25) return;
    const pick = hand.filter((k) => S.energy >= cost(b, k)).sort((x, y) => cost(b, y) - cost(b, x))[0];
    if (pick && S.energy >= b.rules.energy_max * 0.5) b.deploy(pick, BREAKERS.has(pick) ? front.x : back.x, BREAKERS.has(pick) ? front.y : back.y);
  };
}

/** Everything a good player does. Uses the new tools when the sim has them. */
function smart(seed) {
  let side = null;
  let wave = -1;        // tick the current wave's tank landed
  let broke = -1;       // the wave the breakers went in with
  let spellAt = -999;   // the last spell (one every 4s at most: they're spent, not sprayed)
  let charged = -999;
  return (b) => {
    const S = b.state;
    if (S.tick % 4) return;
    side ??= quietSide(b, seedSide(seed).along);
    useAbilities(b);
    const hand = b.hand();
    const afford = (k) => S.energy >= cost(b, k);
    const front = dropPoint(b, side.side, side.along);
    const back = dropPoint(b, side.side, side.along, 2);
    const atk = S.units.filter((u) => u.team === 'atk');
    const tanks = atk.filter((u) => u.taunt || TANKS.has(u.key));
    const tankUp = tanks.length > 0;
    const breached = b.buildings.some((w) => w.type === 'wall' && w.destroyed);
    const tools = b.tools?.() ?? null;

    // spells wait for the main push: an army on the field, not a lone tank
    if (tools && atk.length >= 3 && S.tick - spellAt >= 80) {
      const cast = (k, x, y) => {
        if (!((tools.spells[k] ?? 0) > 0) || b.castSpell(k, x, y) !== null) return false;
        spellAt = S.tick;
        return true;
      };
      // the defences shooting at the front (the tank, or the army's head)
      const head = tankUp ? tanks[0] : atk[0];
      const reaching = b.buildings.filter((d) => d.defense && !d.destroyed && d.frozen <= 0
        && Math.hypot(d.cx - head.x, d.cy - head.y) < d.defense.range + Math.max(d.w, d.h) / 2 + 0.5)
        .sort((p, q) => q.defense.damage / q.defense.hitSpeed - p.defense.damage / p.defense.hitSpeed);
      const hurt = atk.filter((u) => u.hp < u.maxHp * 0.6);
      if (reaching.length >= 2) {
        const mx = (reaching[0].cx + reaching[1].cx) / 2; const my = (reaching[0].cy + reaching[1].cy) / 2;
        if (cast('freeze', mx, my)) return;
      }
      if (reaching.length && (cast('lightning', reaching[0].cx, reaching[0].cy) || cast('fireball', reaching[0].cx, reaching[0].cy))) return;
      if (hurt.length >= 2) {
        const hx = hurt.reduce((n, u) => n + u.x, 0) / hurt.length; const hy = hurt.reduce((n, u) => n + u.y, 0) / hurt.length;
        if (cast('heal', hx, hy)) return;
      }
      if (breached && atk.length >= 4) {
        const cx = atk.reduce((n, u) => n + u.x, 0) / atk.length; const cy = atk.reduce((n, u) => n + u.y, 0) / atk.length;
        if (cast('rage', cx, cy)) return;
      }
    }
    // Charge! when the wall is open and there's an army to push through it
    if (tools && breached && atk.length >= 4 && S.tick - charged > 200 && b.charge() === null) { charged = S.tick; return; }

    const tank = hand.filter((k) => TANKS.has(k)).sort((x, y) => cost(b, x) - cost(b, y))[0];
    if (!tankUp) {
      // a new wave: the tank, once there's energy for some support behind it too
      if (tank) { if (S.energy >= Math.min(b.rules.energy_max, cost(b, tank) + 3000)) { b.deploy(tank, front.x, front.y); wave = S.tick; } return; }
      if (tools && (tools.siege.batteringram ?? 0) > 0 && S.energy >= tools.siegeCost.batteringram) {
        if (b.deploySiege('batteringram', front.x, front.y) === null) { wave = S.tick; return; }
      }
      if (S.energy < b.rules.energy_max * 0.7) return;
    }
    // the wall: breakers and the ram right behind the tank
    if (!breached) {
      const breaker = hand.find((k) => BREAKERS.has(k));
      if (breaker && broke !== wave && afford(breaker)) { b.deploy(breaker, front.x, front.y); broke = wave; return; }
      if (tools && (tools.siege.batteringram ?? 0) > 0 && S.energy >= tools.siegeCost.batteringram && b.deploySiege('batteringram', front.x, front.y) === null) return;
    }
    // the ram goes in with the wave whatever the wall: it soaks fire and smashes the next wall in
    if (tools && tankUp && (tools.siege.batteringram ?? 0) > 0 && S.energy >= tools.siegeCost.batteringram && b.deploySiege('batteringram', front.x, front.y) === null) return;
    if (tools && (tools.siege.catapult ?? 0) > 0 && S.energy >= tools.siegeCost.catapult && b.deploySiege('catapult', back.x, back.y) === null) return;
    // the main force behind the tank: healers once there's a crowd, then the strongest
    const healer = hand.find((k) => HEALERS.has(k));
    if (healer && afford(healer) && atk.length >= 3 && !atk.some((u) => HEALERS.has(u.key))) { b.deploy(healer, back.x, back.y); return; }
    const best = hand.filter((k) => !TANKS.has(k) && !BREAKERS.has(k) && !HEALERS.has(k)).sort((x, y) => cost(b, y) - cost(b, x))[0];
    if (best && afford(best)) { b.deploy(best, back.x, back.y); return; }
    if (S.energy >= b.rules.energy_max - 500) {
      const any = hand.filter(afford).sort((x, y) => cost(b, y) - cost(b, x))[0];
      if (any) { const p = TANKS.has(any) || BREAKERS.has(any) ? front : back; b.deploy(any, p.x, p.y); }
    }
  };
}

/* -------------------------------------------------------------- the runs -- */

const deckOf = (keys, level) => keys.map((key) => ({ key, level }));
const ROWS = [
  { keep: th1, deck: deckOf(['knight', 'archer', 'wallbreaker', 'scout'], 1) },
  { keep: th3, deck: deckOf(['giant', 'wallbreaker', 'wizard', 'healer', 'archer', 'knight', 'bomber', 'shieldmaiden'], 3) },
  { keep: th5, deck: deckOf(['golem', 'wallbreaker', 'wizard', 'monk', 'firemage', 'giant', 'frostwitch', 'shieldmaiden'], 5) },
];
const PLANS = { careless: [careless, [0, 1]], sensible: [sensible, [1, 2]], smart: [smart, [2, 3]] };

function run(row, plan, seed) {
  const { layout, defenders, th } = row.keep();
  const battle = createBattle({ layout, seed, deck: row.deck, defenders, tools: { th } });
  const p = plan(seed);
  while (!battle.state.over) { p(battle); battle.step(); }
  return { ...battle.result(), idle: battle.state.stats.maxIdle };
}

export { th1, th3, th5, careless, sensible, smart, ROWS };
if (process.argv.includes('--lib')) { /* imported by raid-sim.mjs */ } else {
const rules = serverRules();
console.log(`Kindlekeep raid balance · ${path.relative(process.cwd(), DIR) || DIR} · BALANCE v${BALANCE.version} · energy ${rules.energy_start / 1000} start, max ${rules.energy_max / 1000}, +${(rules.energy_regen_per_tick * rules.ticks_per_second) / 1000}/s${rules.energy_boost_regen_per_tick ? `, +${(rules.energy_boost_regen_per_tick * rules.ticks_per_second) / 1000}/s in the last ${rules.last_minute}s` : ''} · raids ${rules.duration.min}-${rules.duration.max}s by the village`);
console.log(`${SEEDS} seeds a row, ${SEEDS * ROWS.length * Object.keys(PLANS).length} raids\n`);
const head = ['keep', 'time', 'attack', 'stars 0/1/2/3', 'avg ★', 'avg %', 'TH down', 'aim', ''];
const out = [];
let misses = 0;
const t0 = Date.now();
for (const row of ROWS) {
  for (const [name, [plan, aim]] of Object.entries(PLANS)) {
    const stars = [0, 0, 0, 0];
    let pct = 0; let th = 0; let idle = 0;
    for (let i = 0; i < SEEDS; i += 1) {
      const r = run(row, plan, Number(arg('--base', 101)) + i * 7);
      stars[r.stars] += 1; pct += r.destruction; th += r.townHallDestroyed ? 1 : 0; idle = Math.max(idle, r.idle);
    }
    const avg = (stars[1] + 2 * stars[2] + 3 * stars[3]) / SEEDS;
    const ok = avg >= aim[0] - 0.01 && avg <= aim[1] + 0.01;
    if (!ok) misses += 1;
    out.push([`TH${row.keep().th}`, clockText(raidSeconds(row.keep().layout)), name, stars.join(' / '), avg.toFixed(2), `${Math.round(pct / SEEDS)}%`, `${th}/${SEEDS}`, `${aim[0]}-${aim[1]}`, ok ? 'ok' : 'off']);
  }
}
const w = head.map((h, i) => Math.max(h.length, ...out.map((r) => String(r[i]).length)));
const line = (r) => `  ${r.map((c, i) => String(c).padEnd(w[i])).join('  ')}`;
console.log(line(head));
console.log(`  ${w.map((n) => '-'.repeat(n)).join('  ')}`);
for (const r of out) console.log(line(r));
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)}s · ${misses ? `${misses} row(s) off their aim` : 'every row on its aim'}`);
if (AIMS && misses) process.exit(1);
}
