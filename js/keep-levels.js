/**
 * The campaign's levels: 5 worlds × 20, generated from a seed, so the same
 * level is the same road, the same build spots and the same waves for every
 * profile, every time. Plus the maps for Endless, the Daily map and the
 * Weekly boss.
 *
 * A level's place in the campaign is its index, 0–99. Everything that makes
 * it hard ramps with that index (BALANCE.campaign.generator): more waves,
 * bigger waves, tougher enemies, and each world brings its own kinds in at
 * its own pace (worlds[].unlock). Levels 10 and 20 of a world end with its
 * boss. World 1's first five levels are written by hand, as the tutorial.
 * A prestige tier keeps the maps and makes the enemies tougher.
 *
 * Pure: no DOM, no Math.random. A seeded generator (mulberry32 over a hash
 * of the level's key) makes every choice.
 */

import { BALANCE } from './keep-balance.js?v=101';

const C = BALANCE.campaign;
const G = C.generator;
export const WORLDS = C.worlds;
export const LEVELS_PER_WORLD = 20;
export const LEVEL_COUNT = WORLDS.length * LEVELS_PER_WORLD;

/* ================================================================ random == */

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rngFor(key) {
  let a = hash(key) || 1;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rnd, list) => list[Math.floor(rnd() * list.length) % list.length];

/* ============================================================ addressing == */

export const indexOf = (world, level) => (world - 1) * LEVELS_PER_WORLD + (level - 1);
export const fromIndex = (index) => ({ world: Math.floor(index / LEVELS_PER_WORLD) + 1, level: (index % LEVELS_PER_WORLD) + 1 });
export const levelKey = (world, level) => `${world}-${level}`;
export const isBossLevel = (level) => level % 10 === 0;

/* ================================================================= roads == */

/**
 * A road that crosses the map `runs` times on its way down, turning at the
 * sides, so it never crosses itself and there's room for towers between the
 * runs. Optionally a second entrance that joins the first on its second run.
 */
function makeRoads(rnd, runs, twin) {
  const top = 70;
  const bottom = 600;
  const rows = [];
  for (let i = 0; i < runs; i += 1) rows.push(top + ((bottom - top) * (i + 0.5)) / runs + (rnd() - 0.5) * 18);
  let left = rnd() < 0.5;
  const sideX = (isLeft) => (isLeft ? 72 + rnd() * 40 : 288 + rnd() * 40);
  const start = sideX(left);
  const main = [[start, -40], [start + (rnd() - 0.5) * 20, rows[0] - 40]];
  for (let i = 0; i < runs; i += 1) {
    const y = rows[i];
    main.push([sideX(left), y + (rnd() - 0.5) * 14]);
    left = !left;
    main.push([sideX(left), y + (rnd() - 0.5) * 14]);
  }
  main.push([200 + (rnd() - 0.5) * 30, 662]);
  main.push([200, 712]);
  main.push([200, 790]);
  const roads = [main];
  roads.rows = rows;
  if (twin && runs >= 3) {
    // The second entrance comes down the other side and joins at the start of run 2.
    const joinAt = 4;   // index in `main` of run 2's first point
    const [jx, jy] = main[joinAt];
    const otherX = main[0][0] < 200 ? 300 + rnd() * 30 : 70 + rnd() * 30;
    roads.push([[otherX, -40], [otherX + (rnd() - 0.5) * 16, (rows[0] + rows[1]) / 2], [jx, jy], ...main.slice(joinAt + 1)]);
  }
  return roads;
}

/**
 * A river across the map, in the gap between two runs of the road, so it
 * only ever crosses the road where the road turns down the side (and there
 * the bridge stands across it, never along it).
 */
function makeRiver(rnd, rows) {
  const k = Math.max(0, Math.min(rows.length - 2, Math.floor(rows.length / 2) - 1 + Math.floor(rnd() * 2)));
  const y = (rows[k] + rows[k + 1]) / 2;
  const tilt = (rnd() - 0.5) * 14;
  return [[-700, y + tilt * 2], [-200, y + tilt], [60, y + tilt * 0.4 + (rnd() - 0.5) * 6], [200, y + (rnd() - 0.5) * 8], [340, y - tilt * 0.4 + (rnd() - 0.5) * 6], [600, y - tilt], [1100, y - tilt * 2]];
}

/* ================================================================= waves == */

/** Kinds this world marches by this level, newest last. */
function roster(world, level) {
  const unlock = WORLDS[world - 1].unlock;
  return Object.entries(unlock).filter(([, at]) => at <= level).sort((a, b) => a[1] - b[1]).map(([kind]) => kind);
}

/**
 * Waves from a budget of threat points. Each wave spends its budget on one
 * to three groups, favouring the kinds this world has just brought in.
 */
function makeWaves(rnd, { index, world, level, roads, count, flyers = 1, ease = 1 }) {
  const kinds = roster(world, level);
  const waves = [];
  for (let w = 0; w < count; w += 1) {
    let budget = (G.budget.first + G.budget.perIndex * index) * (1 + G.budget.perWave * w) * ease;
    const groups = [];
    const nGroups = Math.min(kinds.length, 1 + Math.floor(rnd() * Math.min(3, 1 + w / 2)));
    let delay = 0;
    for (let g = 0; g < nGroups && budget > 0.5; g += 1) {
      // Newer kinds are likelier; the first wave of a level keeps to the basics.
      const weights = kinds.map((k, i) => (w === 0 && i > 1 ? 0.15 : 1 + i * 0.35) * (k === 'flyer' ? flyers : 1));
      let roll = rnd() * weights.reduce((a, b) => a + b, 0);
      let kind = kinds[0];
      for (let i = 0; i < kinds.length; i += 1) { roll -= weights[i]; if (roll <= 0) { kind = kinds[i]; break; } }
      const def = C.enemies[kind];
      const share = g === nGroups - 1 ? budget : budget * (0.4 + rnd() * 0.3);
      const n = Math.max(1, Math.round(share / def.threat));
      // Big groups come thicker, so a late wave doesn't take minutes to arrive.
      const gap = Math.max(0.3, Math.min(2.6, (1.3 * (36 / def.speed) * (def.threat > 3 ? 1.6 : 1)) / Math.sqrt(Math.max(1, n / 8))));
      groups.push([kind, n, Math.round(gap * 100) / 100, Math.floor(rnd() * roads.length), Math.round(delay * 10) / 10]);
      budget -= n * def.threat;
      delay += n * gap * 0.55 + 1;
    }
    waves.push(groups);
  }
  return waves;
}

/* ============================================================== tutorial == */

// World 1's first five levels, written by hand: a gentle road, one new idea each.
const TUTORIAL = [
  {
    tip: 'Tap a build spot and pick a tower. Archers hit anything, even flyers.',
    roads: [[[210, -40], [205, 40], [150, 95], [95, 150], [110, 222], [200, 252], [300, 272], [320, 340], [250, 395], [130, 410], [80, 472], [120, 540], [220, 560], [290, 600], [262, 660], [200, 712], [200, 790]]],
    gold: 230, spots: 6,
    waves: [
      [['grunt', 4, 1.6, 0, 0]],
      [['grunt', 6, 1.3, 0, 0]],
      [['grunt', 8, 1.1, 0, 0]],
      [['grunt', 10, 0.9, 0, 0]],
    ],
  },
  {
    tip: 'Skitters are quick. Barracks soldiers stand in the road and stop them.',
    roads: [[[90, -40], [95, 60], [160, 108], [290, 120], [322, 190], [262, 250], [180, 290], [160, 362], [205, 420], [300, 450], [312, 520], [222, 568], [120, 590], [110, 650], [200, 712], [200, 790]]],
    gold: 250, spots: 7,
    waves: [
      [['grunt', 6, 1.3, 0, 0]],
      [['runner', 6, 1.0, 0, 0]],
      [['grunt', 8, 1.1, 0, 0], ['runner', 4, 0.9, 0, 6]],
      [['runner', 10, 0.7, 0, 0]],
      [['grunt', 10, 0.9, 0, 0], ['runner', 8, 0.7, 0, 5]],
    ],
  },
  {
    tip: 'Upgrade a tower by tapping it. Level 3 unlocks two specials to choose from.',
    roads: [[[310, -40], [305, 70], [200, 110], [90, 150], [100, 230], [220, 260], [310, 320], [290, 400], [170, 430], [90, 500], [150, 570], [250, 600], [230, 660], [200, 712], [200, 790]]],
    gold: 260, spots: 7,
    waves: [
      [['grunt', 8, 1.1, 0, 0]],
      [['runner', 8, 0.9, 0, 0], ['grunt', 6, 1, 0, 4]],
      [['grunt', 12, 0.8, 0, 0]],
      [['runner', 12, 0.6, 0, 0], ['grunt', 8, 0.9, 0, 5]],
      [['grunt', 16, 0.6, 0, 0], ['runner', 10, 0.6, 0, 6]],
    ],
  },
  {
    tip: 'Shellbacks shrug off arrows and cannonballs. A mage tower’s magic goes straight through.',
    roads: [[[100, -40], [110, 80], [250, 110], [320, 180], [240, 260], [110, 290], [90, 370], [200, 410], [310, 450], [300, 540], [190, 580], [140, 640], [200, 712], [200, 790]]],
    gold: 280, spots: 7,
    waves: [
      [['grunt', 8, 1, 0, 0]],
      [['armored', 3, 2.2, 0, 0]],
      [['grunt', 10, 0.9, 0, 0], ['armored', 3, 2, 0, 5]],
      [['runner', 10, 0.7, 0, 0], ['armored', 4, 1.8, 0, 4]],
      [['armored', 6, 1.6, 0, 0], ['grunt', 12, 0.7, 0, 3]],
    ],
  },
  {
    tip: 'Tap the skull to call a wave early for bonus gold. Use your hero’s special and the spells.',
    roads: [[[200, -40], [200, 60], [100, 110], [90, 200], [200, 240], [310, 290], [300, 380], [190, 420], [90, 470], [110, 560], [220, 590], [290, 640], [200, 712], [200, 790]]],
    gold: 300, spots: 8,
    waves: [
      [['grunt', 10, 0.9, 0, 0]],
      [['armored', 4, 1.8, 0, 0], ['runner', 8, 0.7, 0, 4]],
      [['grunt', 14, 0.7, 0, 0]],
      [['armored', 5, 1.6, 0, 0], ['grunt', 10, 0.8, 0, 3]],
      [['runner', 16, 0.5, 0, 0], ['armored', 4, 1.6, 0, 6]],
      [['grunt', 18, 0.55, 0, 0], ['armored', 6, 1.4, 0, 4], ['runner', 10, 0.6, 0, 10]],
    ],
  },
];

/* ================================================================ levels == */

function tierScale(tier) {
  return { hp: 1 + C.modes.tier.hp * tier, gold: 1 + C.modes.tier.gold * tier };
}

/**
 * Everything a campaign level is. mode: 'normal' | 'heroic' | 'iron'.
 * The map (roads, river, biome) depends only on world and level; the waves
 * too; tier and mode change how tough the enemies are and the rules.
 */
export function levelSpec(world, level, { tier = 0, mode = 'normal' } = {}) {
  const index = indexOf(world, level);
  const info = WORLDS[world - 1];
  const rnd = rngFor(`level:${world}-${level}`);
  const T = tierScale(tier);
  let roads;
  let waves;
  let gold;
  let spots;
  let tip = null;
  let river = null;

  if (world === 1 && level <= TUTORIAL.length) {
    const t = TUTORIAL[level - 1];
    ({ roads, waves, gold, spots, tip } = t);
  } else {
    const runs = Math.min(G.runs.max, G.runs.min + Math.floor(rnd() * (1 + Math.min(2, index / 30))));
    const twin = index >= G.twinFrom && rnd() < 0.3 + index / 400;
    roads = makeRoads(rnd, runs, twin);
    if (['valley', 'frost', 'swamp', 'volcano'].includes(info.biome) && rnd() < 0.4 && runs >= 2) river = makeRiver(rnd, roads.rows);
    const count = Math.min(G.waves.max, G.waves.base + Math.floor(index / G.waves.everyIndex) + Math.floor(level / G.waves.everyLevel)) + (isBossLevel(level) ? 1 : 0);
    // On a boss level the boss is the climax: the waves before it are a little lighter.
    waves = makeWaves(rnd, { index, world, level, roads, count, ease: isBossLevel(level) ? G.bossEase : 1 });
    if (isBossLevel(level)) {
      const boss = info.bosses[level === 10 ? 0 : 1];
      const kinds = roster(world, level);
      waves[waves.length - 1] = [['boss:' + boss, 1, 0, 0, 0], [kinds[0], 4 + Math.floor(index / 12), 1, 0, 4], [pick(rnd, kinds), 3 + Math.floor(index / 16), 1.4, 0, 12]];
    }
    gold = Math.min(G.gold.max, Math.round(G.gold.start + G.gold.perIndex * index));
    spots = Math.min(G.spots.max, G.spots.base + Math.floor(index / 18) + (roads.length > 1 ? 1 : 0));
  }

  const heroic = mode === 'heroic' ? C.modes.heroic : null;
  const ironKinds = C.modes.iron.kinds;
  const ironKind = ironKinds[Math.floor(rngFor(`iron:${world}-${level}`)() * ironKinds.length)];
  return {
    kind: 'level',
    key: levelKey(world, level),
    mapKey: `level:${world}-${level}`,
    world, level, index, tier, mode,
    name: `${info.name} ${world}-${level}`,
    biome: info.biome,
    worldInfo: info,
    roads, river, spots, waves, tip,
    boss: isBossLevel(level) && !(world === 1 && level <= TUTORIAL.length) ? info.bosses[level === 10 ? 0 : 1] : null,
    gold: Math.round(gold * T.gold),
    hp: (1 + G.hp.perIndex * index) * T.hp * (heroic ? heroic.hp : 1),
    bossHp: T.hp * (heroic ? heroic.hp : 1),
    speed: heroic ? heroic.speed : 1,
    bounty: 1 + G.bounty.perIndex * index,
    lives: heroic ? heroic.lives : C.lives,
    iron: mode === 'iron' ? ironKind : null,
    ironKind,
    skins: info.skins,
  };
}

/* ================================================================ modes == */

/** Monday of the week a date (YYYY-MM-DD) falls in, as YYYY-MM-DD. */
export function weekOf(isoDate) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/** A map for a mode, generated like a level of `world` at difficulty `index`. */
function modeMap(seedKey, world, index) {
  const rnd = rngFor(seedKey);
  const runs = 3 + Math.floor(rnd() * 3);
  const roads = makeRoads(rnd, runs, rnd() < 0.35);
  const info = WORLDS[world - 1];
  const river = ['valley', 'frost', 'swamp', 'volcano'].includes(info.biome) && rnd() < 0.4 ? makeRiver(rnd, roads.rows) : null;
  return { rnd, roads, river, info, spots: Math.min(G.spots.max, G.spots.base + 2 + (roads.length > 1 ? 1 : 0)) };
}

/** The daily map: one per date, the same for everyone, fixed waves. */
export function dailySpec(isoDate) {
  const day = Math.floor(Date.parse(`${isoDate}T12:00:00Z`) / 86400000);
  const world = (day % WORLDS.length) + 1;
  const D = C.modes.daily;
  const m = modeMap(`daily:${isoDate}`, world, D.index);
  const level = Math.min(20, (D.index % 20) + 1);
  const waves = makeWaves(m.rnd, { index: D.index, world, level: 20, roads: m.roads, count: D.waves });
  return {
    kind: 'daily', key: `daily:${isoDate}`, mapKey: `daily:${isoDate}`, date: isoDate,
    world, level, index: D.index, tier: 0, mode: 'daily',
    name: `Daily map · ${m.info.name}`, biome: m.info.biome, worldInfo: m.info,
    roads: m.roads, river: m.river, spots: m.spots, waves, tip: null, boss: null,
    gold: Math.round(G.gold.start + G.gold.perIndex * D.index), hp: 1 + G.hp.perIndex * D.index, speed: 1,
    bounty: 1 + G.bounty.perIndex * D.index, lives: C.lives, iron: null, skins: m.info.skins,
  };
}

/**
 * Endless: one map a week. Waves never stop; every few waves bring a new
 * mutation, and they stack. waveAt(n) builds wave n (0-based) on demand.
 */
export function endlessSpec(week) {
  const seed = `endless:${week}`;
  const wk = Math.floor(Date.parse(`${week}T12:00:00Z`) / (86400000 * 7));
  const world = (wk % WORLDS.length) + 1;
  const m = modeMap(seed, world, 20);
  const E = C.modes.endless;
  const kinds = Object.keys(WORLDS[world - 1].unlock);
  const order = [];
  const rnd = rngFor(`${seed}:mutations`);
  const pool = [...C.modes.mutations];
  while (pool.length) order.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  const mutationsAt = (n) => order.slice(0, Math.min(order.length, Math.floor(n / E.mutationEvery)));
  const waveAt = (n) => {
    const r = rngFor(`${seed}:wave:${n}`);
    const muts = mutationsAt(n);
    const flyers = muts.some((x) => x.flyers) ? 1.8 : 1;
    const index = Math.min(99, 6 + n * 2);
    const level = Math.min(20, 1 + Math.floor(n / 2));
    const all = makeWaves(r, { index, world, level, roads: m.roads, count: 1, flyers })[0];
    // Past the generator's ramp, waves just keep growing.
    const extra = 1 + Math.max(0, n - 40) * 0.05;
    return all.map(([k, c, g, p, d]) => [k, Math.ceil(c * extra), g, p, d]);
  };
  void kinds;
  return {
    kind: 'endless', key: seed, mapKey: seed, week,
    world, level: 20, index: 20, tier: 0, mode: 'endless',
    name: `Endless · ${m.info.name}`, biome: m.info.biome, worldInfo: m.info,
    roads: m.roads, river: m.river, spots: m.spots, waves: null, waveAt, mutationsAt, tip: null, boss: null,
    gold: G.gold.start + 140, hp: 1, hpPerWave: E.hpPerWave, speed: 1, bounty: 1, lives: C.lives, iron: null, skins: m.info.skins,
    endless: true,
  };
}

/**
 * The weekly boss: one giant that walks a long road, too strong to kill.
 * The score is the damage dealt before it reaches the keep.
 */
export function weeklySpec(week) {
  const seed = `weekly:${week}`;
  const wk = Math.floor(Date.parse(`${week}T12:00:00Z`) / (86400000 * 7));
  const world = ((wk + 2) % WORLDS.length) + 1;
  const rnd = rngFor(seed);
  const roads = makeRoads(rnd, 5, false);
  const info = WORLDS[world - 1];
  const W = C.modes.weekly;
  const kinds = Object.keys(info.unlock).slice(0, 4);
  const waves = [[['boss:' + W.boss, 1, 0, 0, 0], [kinds[0], 6, 1, 0, 3]]];
  for (let i = 1; i < 8; i += 1) waves.push([[kinds[i % kinds.length], 6 + i * 2, 0.9, 0, 0]]);
  return {
    kind: 'weekly', key: seed, mapKey: seed, week,
    world, level: 20, index: 40, tier: 0, mode: 'weekly',
    name: `Weekly boss · ${C.bosses[W.boss].name}`, biome: info.biome, worldInfo: info,
    roads, river: null, spots: G.spots.max, waves, tip: null, boss: W.boss,
    // Lives don't matter here: the battle ends when the boss falls or reaches the keep.
    gold: 700, hp: 1 + G.hp.perIndex * 40, speed: 1, bounty: 1, lives: 999, iron: null, skins: info.skins,
    waveGap: W.escortsEvery, weekly: true,
  };
}

/* ================================================================ naming == */

/** What an enemy kind is called in a world ("Dune imp"), or the boss's name. */
export function enemyName(kind, world) {
  if (kind.startsWith('boss:')) return C.bosses[kind.slice(5)]?.name ?? 'Boss';
  return WORLDS[world - 1]?.skins?.[kind] ?? kind;
}
