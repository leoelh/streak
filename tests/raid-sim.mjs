/**
 * Kindlekeep raid tests, in Node with nothing to install:
 *
 *   node tests/raid-sim.mjs            every check, and the balance table
 *   node tests/raid-sim.mjs --quick    fewer seeds
 *
 * Dev only, like serve.js: the app never loads this file.
 *
 *  1. Pathing. Every hero, dropped outside a fully walled keep, must get to
 *     the town hall in the middle and knock it down (healers bring a knight
 *     to keep alive; wall breakers must blow a hole). The town hall's bow is
 *     switched off here: this is about walking and targeting, not winning.
 *     No troop may stand idle for a second while there's something to hit,
 *     and ranged troops must shoot from their own range, not walk up to it.
 *  2. Balance lives in tests/raid-balance.mjs (hundreds of raids: careless,
 *     sensible and smart attackers on town hall 1, 3 and 5 keeps).
 *  3. Replays. Raids with drops, specials, spells, siege and Charge! replay
 *     exactly.
 *
 * Exits 1 if a check fails.
 */

import { BALANCE, serverRules, troopAt } from '../js/keep-balance.js';
import { createBattle, createReplay } from '../js/keep-sim.js';
import { rulesInSql } from '../tools/raid-rules.mjs';
import { readFileSync } from 'node:fs';
import { CHARACTERS, UNLOCKS } from '../js/keep-data.js';
process.argv.push('--lib');
const balanceLib = await import('./raid-balance.mjs');

const QUICK = process.argv.includes('--quick');
let failures = 0;
const check = (ok, label) => {
  if (!ok) { failures += 1; console.log(`  FAIL  ${label}`); }
  return ok;
};

/* ------------------------------------------------------------- layouts -- */

let ids = 0;
const id = (p) => `${p}${(ids += 1)}`;
const box = (type, x, y, w, h, level = 1) => ({ id: id(type), type, level, x, y, w, h, stock: 0 });

/** A ring of walls from (a, a) to (b, b), plot tiles. */
function ring(a, b, level = 1) {
  const out = [];
  for (let i = a; i <= b; i += 1) {
    for (const [x, y] of [[i, a], [i, b], [a, i], [b, i]]) {
      if (!out.some((w) => w.x === x && w.y === y)) out.push(box('wall', x, y, 1, 1, level));
    }
  }
  return out;
}

/** The town hall in the middle and a full ring of walls round it: nothing else. */
function walledKeep() {
  return [box('townhall', 8, 8, 4, 4), ...ring(5, 14)];
}

/**
 * A sensible town hall 1 keep: what every new keep starts with (town hall,
 * archer tower, cannon, guard post with three spearmen, a ring of walls),
 * plus the gold mine and the vault a player builds first.
 */
function starterKeep({ wallLevel = 1, level = 1 } = {}) {
  const post = box('guardpost', 6, 12, 2, 2, level);
  const layout = [
    box('townhall', 8, 8, 4, 4, level),
    box('archer', 6, 6, 2, 2, level),
    box('cannon', 12, 6, 2, 2, level),
    post,
    box('vault', 12, 12, 2, 2, level),
    box('goldmine', 1, 9, 2, 2, level),
    ...ring(5, 14, wallLevel),
  ];
  const defenders = [0, 1, 2].map(() => ({ id: id('guard'), kind: 'spearman', post: post.id }));
  return { layout, defenders };
}

/** A town hall 3 keep, built out: for the strong attacker. */
function th3Keep() {
  const post = box('guardpost', 6, 12, 2, 2, 3);
  const layout = [
    box('townhall', 8, 8, 4, 4, 3),
    box('archer', 6, 6, 2, 2, 3),
    box('archer', 12, 12, 2, 2, 3),
    box('cannon', 12, 6, 2, 2, 3),
    box('cannon', 6, 9, 2, 2, 2),
    box('magetower', 12, 9, 2, 2, 1),
    post,
    box('vault', 9, 13, 2, 2, 3),
    box('goldmine', 1, 9, 2, 2, 3),
    box('goldmine', 17, 9, 2, 2, 3),
    box('trap', 4, 10, 1, 1, 1),
    box('trap', 15, 10, 1, 1, 1),
    ...ring(5, 14, 3),
  ];
  const defenders = [
    ...[0, 1, 2].map(() => ({ id: id('guard'), kind: 'spearman', post: post.id })),
    ...[0, 1].map(() => ({ id: id('guard'), kind: 'archerguard', post: post.id })),
  ];
  return { layout, defenders };
}

/* ---------------------------------------------------------- 1. pathing -- */

function pathingBalance() {
  // Energy without limit and a town hall that doesn't shoot back.
  return {
    ...BALANCE,
    battle: { ...BALANCE.battle, energyStart: 10, energyPerSecond: 10 },
    buildings: { ...BALANCE.buildings, townhall: { ...BALANCE.buildings.townhall, damage: [0, 0, 0, 0, 0] } },
  };
}

function pathingTest() {
  console.log('\n1. Pathing: each hero dropped west of a fully walled keep, town hall in the middle\n');
  const balance = pathingBalance();
  const idleLimit = Math.round(balance.battle.idleSeconds * balance.battle.ticksPerSecond);
  const cards = Object.entries(BALANCE.troops).filter(([, t]) => t.energy > 0).map(([k]) => k);
  const rows = [];
  for (const key of cards) {
    const healer = BALANCE.troops[key].targets === 'allies';
    const deck = healer ? [{ key: 'knight', level: 1 }, { key, level: 1 }] : [{ key, level: 1 }];
    const layout = walledKeep();
    const battle = createBattle({ layout, seed: 7, deck, balance });
    const at = { x: 1, y: 13 };   // field tiles: the plot starts at 3
    if (healer) check(battle.deploy('knight', at.x, at.y) === null, `${key}: the knight drops`);
    check(battle.deploy(key, at.x + (healer ? -0.5 : 0), at.y) === null, `${key}: drops outside the keep`);
    let thDown = null;
    // How close ranged troops stand while hitting the town hall: at their own range, not at the wall.
    const ranged = BALANCE.troops[key].range >= 2 && BALANCE.troops[key].targets !== 'allies';
    const th = battle.buildings.find((x) => x.type === 'townhall');
    let nearest = Infinity;
    while (!battle.state.over) {
      battle.step();
      if (thDown === null && battle.state.townHallDestroyed) thDown = battle.state.tick / balance.battle.ticksPerSecond;
      if (!ranged) continue;
      for (const u of battle.state.units) {
        if (u.team !== 'atk' || u.key !== key || !u.attacking || u.target !== th.idx) continue;
        const dx = Math.max(th.x - u.x, 0, u.x - (th.x + th.w));
        const dy = Math.max(th.y - u.y, 0, u.y - (th.y + th.h));
        nearest = Math.min(nearest, Math.sqrt(dx * dx + dy * dy));
      }
    }
    const walls = battle.buildings.filter((b) => b.type === 'wall' && b.destroyed).length;
    const { maxIdle, watchdog } = battle.state.stats;
    const breaker = Boolean(BALANCE.troops[key].explode);
    let ok = breaker ? walls > 0 : thDown !== null;
    ok = check(ok, `${key}: ${breaker ? 'blows a hole in the wall' : 'destroys the town hall'}`) && ok;
    ok = check(maxIdle < idleLimit, `${key}: never idle for ${idleLimit} ticks (max ${maxIdle})`) && ok;
    // Ranged troops stop at their own range: nobody walks up to the town hall to shoot it.
    const range = BALANCE.troops[key].range;
    if (ranged) ok = check(nearest >= range - 1, `${key}: shoots from its own range (${nearest.toFixed(1)} of ${range} tiles)`) && ok;
    rows.push([key, thDown === null ? '-' : `${thDown.toFixed(1)}s`, walls, ranged && nearest < Infinity ? `${nearest.toFixed(1)} / ${range}` : '-', maxIdle, watchdog, ok ? 'ok' : 'FAIL']);
  }
  table(['hero', 'town hall down', 'walls broken', 'shoots from', 'max idle (ticks)', 'watchdog', ''], rows);
}

/* ---------------------------------------------------------- 2. balance -- */

const TANKS = new Set(['knight', 'giant', 'golem', 'shieldmaiden', 'stonegolem']);
const BREAKERS = new Set(['wallbreaker', 'ram']);

/**
 * Where an attack comes from: a side of the keep and a row along it, by the
 * seed, so the seeds try every side. Returns the first spot on that side
 * where troops may land, `back` tiles further out.
 */
function sideOf(seed) {
  return { side: seed % 4, along: 7 + ((seed * 7) % 9) };
}
function dropPoint(battle, plan, back = 0) {
  const F = battle.field;
  const M = battle.margin;
  const a = plan.along + M;   // field tiles along the side
  for (let d = 6; d >= 0; d -= 0.5) {
    const out = d - back;
    const p = [
      { x: out, y: a }, { x: a, y: out }, { x: F - out, y: a }, { x: a, y: F - out },
    ][plan.side];
    if (battle.canDrop(p.x, p.y)) return p;
  }
  return [{ x: 0.5, y: a }, { x: a, y: 0.5 }, { x: F - 0.5, y: a }, { x: a, y: F - 0.5 }][plan.side];
}

/** Drops whatever it can afford, the moment it can, all in one place. Never uses a special. */
function careless(seed) {
  const side = sideOf(seed);
  return (b) => {
    const hand = b.hand();
    for (const key of hand) {
      if (b.state.energy >= b.rules.energy[key]) {
        const p = dropPoint(b, side);
        b.deploy(key, p.x, p.y);
        return;
      }
    }
  };
}

/** The side whose landing spot the fewest defences can reach (a smart player looks first). */
function quietSide(battle, along) {
  let best = 0;
  let bestThreat = Infinity;
  for (let side = 0; side < 4; side += 1) {
    const p = dropPoint(battle, { side, along });
    let threat = 0;
    for (const d of battle.buildings) {
      if (!d.defense) continue;
      const dist = Math.sqrt((d.cx - p.x) ** 2 + (d.cy - p.y) ** 2);
      if (dist < d.defense.range + 6) threat += d.defense.damage / d.defense.hitSpeed;
    }
    if (threat < bestThreat) { bestThreat = threat; best = side; }
  }
  return { side: best, along };
}

/**
 * Saves up for a wave, then: a tank first, wall breakers right behind it,
 * damage and healers further back; specials as soon as they're ready; the
 * quietest side of the keep.
 */
function smart(seed) {
  let side = null;
  let wave = -1;     // tick the current wave's tank landed
  let broke = -1;    // the wave a breaker went in with
  return (b) => {
    const S = b.state;
    if (S.tick % 4) return;
    side ??= quietSide(b, sideOf(seed).along);
    for (const key of new Set(S.deploys.map((d) => d.card))) {
      if (b.abilityState(key)?.ready) b.useAbility(key);
    }
    const hand = b.hand();
    const cost = (k) => b.rules.energy[k];
    const afford = (k) => S.energy >= cost(k);
    const front = dropPoint(b, side);
    const back = dropPoint(b, side, 1.5);
    const tankUp = S.units.some((u) => u.team === 'atk' && TANKS.has(u.key));
    const tank = hand.find((k) => TANKS.has(k));
    if (!tankUp) {
      if (tank) {
        // A wave: enough for the tank and something behind it.
        if (S.energy >= Math.min(b.rules.energy_max, cost(tank) + 4000)) { b.deploy(tank, front.x, front.y); wave = S.tick; }
        return;
      }
      if (S.energy < b.rules.energy_max * 0.8) return;
    }
    if (S.tick - wave < 30 && tankUp) return;   // let the tank take the first shots
    const breaker = hand.find((k) => BREAKERS.has(k));
    if (breaker && broke !== wave && afford(breaker)) { b.deploy(breaker, front.x, front.y); broke = wave; return; }
    // The strongest card behind the tank; worth waiting a little for.
    const best = hand.filter((k) => !TANKS.has(k) && !BREAKERS.has(k)).sort((x, y) => cost(y) - cost(x))[0];
    if (best && afford(best)) { b.deploy(best, back.x, back.y); return; }
    if (S.energy >= b.rules.energy_max - 1000) {
      const any = hand.filter(afford).sort((x, y) => cost(y) - cost(x))[0];
      if (any) b.deploy(any, TANKS.has(any) || BREAKERS.has(any) ? front.x : back.x, TANKS.has(any) || BREAKERS.has(any) ? front.y : back.y);
    }
  };
}

function runMany({ keep, deck, plan, seeds }) {
  const out = [];
  for (const seed of seeds) {
    const { layout, defenders } = keep();
    const battle = createBattle({ layout, seed, deck, defenders });
    const p = plan(seed);
    while (!battle.state.over) { p(battle); battle.step(); }
    out.push({ ...battle.result(), idle: battle.state.stats.maxIdle });
  }
  return out;
}

function summary(name, results) {
  const stars = [0, 0, 0, 0];
  for (const r of results) stars[r.stars] += 1;
  const avg = results.reduce((s, r) => s + r.destruction, 0) / results.length;
  const th = results.filter((r) => r.townHallDestroyed).length;
  const lo = Math.min(...results.map((r) => r.destruction));
  const hi = Math.max(...results.map((r) => r.destruction));
  return [name, `${stars[0]} / ${stars[1]} / ${stars[2]} / ${stars[3]}`, `${avg.toFixed(0)}%`, `${lo}–${hi}%`, `${th}/${results.length}`];
}

const deckOf = (keys, level) => keys.map((key) => ({ key, level }));

const SCENARIOS = [
  { name: 'careless, knight + archer lv1', keep: starterKeep, deck: deckOf(['knight', 'archer'], 1), plan: careless, expect: [0, 1] },
  { name: 'careless, 4 commons lv2', keep: starterKeep, deck: deckOf(['knight', 'archer', 'scout', 'wallbreaker'], 2), plan: careless, expect: [0, 1] },
  { name: 'smart, knight + archer lv1', keep: starterKeep, deck: deckOf(['knight', 'archer'], 1), plan: smart, expect: [1, 2] },
  { name: 'smart, 4 commons lv2', keep: starterKeep, deck: deckOf(['knight', 'wallbreaker', 'archer', 'scout'], 2), plan: smart, expect: [1, 2] },
  { name: 'smart, 4 commons + rogue lv2', keep: starterKeep, deck: deckOf(['knight', 'wallbreaker', 'archer', 'scout', 'rogue'], 2), plan: smart, expect: [1, 2] },
  { name: 'smart, strong army lv4', keep: starterKeep, deck: deckOf(['giant', 'wallbreaker', 'wizard', 'healer', 'archer', 'knight', 'bomber', 'shieldmaiden'], 4), plan: smart, expect: [2.5, 3] },
  { name: 'smart, strong army lv4 vs maxed TH3', keep: th3Keep, deck: deckOf(['giant', 'wallbreaker', 'wizard', 'healer', 'archer', 'knight', 'bomber', 'shieldmaiden'], 4), plan: smart, expect: [0, 1] },
];

function balanceTest() {
  const seeds = Array.from({ length: QUICK ? 6 : 16 }, (_, i) => 101 + i * 7);
  console.log(`\n2. Balance: raids on a sensible keep, ${seeds.length} seeds each (stars 0 / 1 / 2 / 3)\n`);
  const rows = [];
  for (const sc of SCENARIOS) {
    const results = runMany({ ...sc, seeds });
    const row = summary(sc.name, results);
    const avgStars = results.reduce((s, r) => s + r.stars, 0) / results.length;
    const ok = avgStars >= sc.expect[0] - 0.01 && avgStars <= sc.expect[1] + 0.01;
    check(ok, `${sc.name}: average ${avgStars.toFixed(2)} stars, expected ${sc.expect[0]}–${sc.expect[1]}`);
    check(results.every((r) => r.idle < 20), `${sc.name}: nobody idle for a second`);
    rows.push([...row, avgStars.toFixed(2), `${sc.expect[0]}–${sc.expect[1]}`, ok ? 'ok' : 'off']);
  }
  table(['attack', 'stars 0/1/2/3', 'avg %', 'range', 'TH down', 'avg ★', 'aim', ''], rows);
}

/* ---------------------------------------------------------- 3. replays -- */

function replayTest() {
  // How each hero is found: the server's table (sql/2026-12-kindlekeep-heroes.sql) mirrors UNLOCKS.
  {
    const sql = readFileSync(new URL('../sql/2026-12-kindlekeep-heroes.sql', import.meta.url), 'utf8');
    const block = sql.slice(sql.indexOf('-- unlocks:begin'), sql.indexOf('-- unlocks:end'));
    const rows = [...block.matchAll(/\('(\w+)', '(\w+)', (null|\d+)(?:::integer)?, (null|'\w+')(?:::text)?\)/g)]
      .map((m) => [m[1], { kind: m[2], at: m[3] === 'null' ? undefined : Number(m[3]), key: m[4] === 'null' ? undefined : m[4].slice(1, -1) }]);
    const same = rows.length === CHARACTERS.length && rows.every(([k, u]) => UNLOCKS[k] && UNLOCKS[k].kind === u.kind && UNLOCKS[k].at === u.at && UNLOCKS[k].key === u.key);
    check(same, 'the heroes migration\'s unlock table matches UNLOCKS in keep-data.js');
    console.log(`  unlock paths: ${rows.length} heroes, ${same ? 'match' : 'DIFFER'}`);
  }
  console.log('\n3. Replays\n');
  for (const seed of [3, 17, 99]) {
    const { layout, defenders } = starterKeep();
    const deck = deckOf(['giant', 'wallbreaker', 'wizard', 'healer', 'archer', 'knight', 'tamer', 'frostwitch'], 3);
    const live = createBattle({ layout, seed, deck, defenders });
    const p = smart(seed);
    while (!live.state.over) { p(live); live.step(); }
    const a = live.result();
    const replay = createReplay({ layout, seed, deck, defenders, deploys: live.state.deploys });
    while (!replay.state.over && replay.state.tick < a.ticks) replay.step();
    if (!replay.state.over) replay.retreat();
    const b = replay.result();
    const same = a.stars === b.stars && a.destruction === b.destruction && JSON.stringify(a.destroyed) === JSON.stringify(b.destroyed)
      && JSON.stringify(a.fallen) === JSON.stringify(b.fallen);
    const specials = live.state.deploys.filter((d) => d.ability).length;
    check(same, `seed ${seed}: replay matches (${a.stars}★ ${a.destruction}% vs ${b.stars}★ ${b.destruction}%)`);
    console.log(`  seed ${seed}: ${a.stars}★ ${a.destruction}%, ${live.state.deploys.length - specials} drops, ${specials} specials, ${a.fallen.length} guards fell, replay ${same ? 'matches' : 'DIFFERS'}`);
  }
  // Spells, siege and Charge! too: the smart attacker on a town hall 5 keep, replayed.
  for (const seed of [11, 52]) {
    const row = balanceLib.ROWS[2];
    const { layout, defenders, th } = row.keep();
    const live = createBattle({ layout, seed, deck: row.deck, defenders, tools: { th } });
    const p = balanceLib.smart(seed);
    while (!live.state.over) { p(live); live.step(); }
    const a = live.result();
    const replay = createReplay({ layout, seed, deck: row.deck, defenders, deploys: live.state.deploys, tools: { th } });
    while (!replay.state.over && replay.state.tick < a.ticks) replay.step();
    if (!replay.state.over) replay.retreat();
    const b = replay.result();
    const same = a.stars === b.stars && a.destruction === b.destruction && JSON.stringify(a.destroyed) === JSON.stringify(b.destroyed) && JSON.stringify(a.fallen) === JSON.stringify(b.fallen);
    const kinds = (pre) => live.state.deploys.filter((d) => String(d.card).startsWith(pre)).length;
    const tools = `${kinds('spell:')} spells, ${kinds('siege:')} siege, ${live.state.deploys.filter((d) => d.card === 'charge').length} charges, ${live.state.deploys.filter((d) => d.ability).length} specials`;
    check(same && kinds('spell:') > 0 && kinds('siege:') > 0, `town hall 5, seed ${seed}: replay with ${tools} matches`);
    console.log(`  town hall 5, seed ${seed}: ${a.stars}★ ${a.destruction}%, ${tools}, replay ${same ? 'matches' : 'DIFFERS'}`);
  }
  // The six from the 24-hero roster: their mechanics happen, and their raids replay exactly.
  for (const seed of [5, 41]) {
    const row = balanceLib.ROWS[1];
    const { layout, defenders, th } = row.keep();
    const deck = deckOf(['captain', 'knight', 'paladin', 'berserker', 'necromancer', 'shadow', 'sniper', 'wallbreaker'], 3);
    const live = createBattle({ layout, seed, deck, defenders, tools: { th } });
    const seen = { hidden: 0, boosted: 0, raised: 0, berserk: 0, healed: 0, specials: 0 };
    const spot = [];
    for (let y = 1; y < 37 && !spot.length; y += 0.5) for (let x = 0.5; x < 4; x += 0.5) if (live.canDrop(x, y)) { spot.push(x, y); break; }
    let next = 0;
    while (!live.state.over) {
      const S = live.state;
      // the captain lands with a knight beside him (the first wave waits for both), so his aura has someone to lift
      if (S.tick >= next && (S.deploys.length || S.energy >= live.rules.energy.captain + live.rules.energy.knight)) {
        for (const key of live.hand()) if (S.energy >= (live.rules.energy[key] ?? 1e9)) { if (!live.deploy(key, spot[0], spot[1])) { next = S.tick + 40; break; } }
        for (const { key } of deck) { const st = live.abilityState(key); if (st?.ready) live.useAbility(key); }
      }
      for (const u of S.units) {
        if (!u.alive || u.team !== 'atk') continue;
        if (u.hidden > 0) seen.hidden += 1;
        if (u.boost > 1) seen.boosted += 1;
        if (u.berserk && u.rage > 0 && u.hp < u.maxHp * u.berserk.below) seen.berserk += 1;
      }
      for (const e of live.step()) {
        if (e.type === 'raise') seen.raised += 1;
        if (e.type === 'heal') seen.healed += 1;
      }
    }
    seen.specials = live.state.deploys.filter((d) => d.ability).length;
    const a = live.result();
    const replay = createReplay({ layout, seed, deck, defenders, deploys: live.state.deploys, tools: { th } });
    while (!replay.state.over && replay.state.tick < a.ticks) replay.step();
    if (!replay.state.over) replay.retreat();
    const b = replay.result();
    const same = a.stars === b.stars && a.destruction === b.destruction && JSON.stringify(a.destroyed) === JSON.stringify(b.destroyed) && JSON.stringify(a.fallen) === JSON.stringify(b.fallen);
    check(same, `new heroes, seed ${seed}: replay matches`);
    check(seen.hidden > 0 && seen.boosted > 0 && seen.healed > 0 && seen.specials > 0, `new heroes, seed ${seed}: stealth, the captain's aura, the paladin's healing and specials all happened`);
    console.log(`  new heroes, seed ${seed}: ${a.stars}★ ${a.destruction}%, stealth ${seen.hidden} troop-ticks, aura ${seen.boosted}, berserk ${seen.berserk}, raised ${seen.raised}, heals ${seen.healed}, ${seen.specials} specials, replay ${same ? 'matches' : 'DIFFERS'}`);
  }
  // The necromancer: a paladin that falls near him gets up again as a skeleton.
  {
    const row = balanceLib.ROWS[1];
    const { layout, defenders, th } = row.keep();
    const deck = deckOf(['paladin', 'necromancer', 'knight', 'berserker'], 3);
    const b = createBattle({ layout, seed: 5, deck, defenders, tools: { th } });
    let spot = null;
    for (let y = 1; y < 37 && !spot; y += 0.5) for (let x = 0.5; x < 4; x += 0.5) if (b.canDrop(x, y)) { spot = [x, y]; break; }
    let raised = 0;
    while (!b.state.over) {
      const key = b.hand()[0];
      if (b.state.energy >= (b.rules.energy[key] ?? 1e9)) b.deploy(key, spot[0], spot[1]);
      for (const e of b.step()) if (e.type === 'raise') raised += 1;
    }
    check(raised > 0, 'the necromancer raises the fallen');
    console.log(`  necromancer: ${raised} raised`);
  }
}

/* -------------------------------------------------------------- output -- */

function table(head, rows) {
  const w = head.map((h, i) => Math.max(String(h).length, ...rows.map((r) => String(r[i]).length)));
  const line = (r) => `  ${r.map((c, i) => String(c).padEnd(w[i])).join('  ')}`;
  console.log(line(head));
  console.log(`  ${w.map((n) => '-'.repeat(n)).join('  ')}`);
  for (const r of rows) console.log(line(r));
}

export { starterKeep, th3Keep, walledKeep, careless, smart, deckOf, SCENARIOS };
if (process.argv[1] && !process.argv[1].endsWith('raid-sim.mjs')) { /* imported */ } else {
const rules = serverRules();
console.log(`Kindlekeep raid sim · BALANCE v${BALANCE.version} · energy ${rules.energy_start / 1000} start, +${(rules.energy_regen_per_tick * rules.ticks_per_second) / 1000}/s · star at ${rules.star_percent}% · no drops within ${rules.no_drop} tiles`);
void troopAt;
// The server's rules row is exactly serverRules() (node tools/raid-rules.mjs writes it).
console.log(`\n0. The rules row in sql/2026-12-kindlekeep-raids.sql`);
check(JSON.stringify(rulesInSql()) === JSON.stringify(rules), 'the SQL rules match serverRules(): run node tools/raid-rules.mjs');
pathingTest();
console.log('\n2. Balance: node tests/raid-balance.mjs (hundreds of raids, careless / sensible / smart on town hall 1, 3 and 5)');
replayTest();
console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
}
