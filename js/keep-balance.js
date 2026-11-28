/**
 * Kindlekeep's balance: every combat number in one place.
 *
 * Troops, defences, the battle's clock and energy, loot. Change a number here
 * and the battle, the replays, the Heroes screen and the building sheets all
 * follow. Two things live elsewhere on purpose:
 *   - what buildings COST and how long they take: the database
 *     (game_building_levels), because the server charges for them;
 *   - the numbers the server CHECKS after a raid (energy costs, battle length,
 *     hand size, the deploy band, loot rules): mirrored in the database row
 *     game_battle_rules. A raid refuses to start if the two disagree, so
 *     change both together (sql/2026-11-kindlekeep-attacks.sql).
 *
 * Units: health and damage in points; hitSpeed in seconds between hits;
 * speed in tiles per second; range, splash and radius in tiles; energy in
 * whole points of the 10-point bar. Building arrays are indexed by level - 1.
 *
 * `version` goes up whenever a change would make an old replay play out
 * differently; a replay recorded under another version says so.
 */

export const BALANCE = {
  version: 1,

  battle: {
    ticksPerSecond: 20,
    battleSeconds: 150,
    energyStart: 5,
    energyMax: 10,
    energyPerSecond: 0.34,    // one point every ~2.9s
    handSize: 4,
    deckMax: 8,
    plot: 20,                 // the defender's grid
    margin: 3,                // the deploy band around it
    wallPathCost: 70,         // how far (×10) a troop walks to go round a wall instead of through it
    buildingPathCost: 320,    // same, for squeezing past a building
  },

  loot: {
    vaultPercent: 20,         // of the defender's gold, scaled by % destroyed
    minePercent: 50,          // of what's waiting in each mine destroyed
    defenderFloor: 200,       // nobody is raided below this
    attacksPerDay: 3,
    attackMinutes: 10,        // a raid not finished by then is abandoned
  },

  /** Each card drops `count` troops. Stats are level 1; +10% health and damage a level. */
  troops: {
    knight: { energy: 3, count: 1, health: 700, damage: 75, hitSpeed: 1.1, speed: 1.0, range: 0.8, targets: 'any' },
    archer: { energy: 3, count: 2, health: 210, damage: 42, hitSpeed: 1.0, speed: 1.1, range: 4.5, targets: 'any', projectile: 'arrow' },
    scout: { energy: 2, count: 1, health: 200, damage: 36, hitSpeed: 0.8, speed: 2.0, range: 1.4, targets: 'any', flying: true },
    rogue: { energy: 3, count: 1, health: 340, damage: 120, hitSpeed: 0.9, speed: 1.7, range: 0.8, targets: 'defenses' },
    bomber: { energy: 4, count: 1, health: 260, damage: 150, hitSpeed: 1.8, speed: 1.0, range: 3, targets: 'any', projectile: 'bomb', splash: 1.3, wallMultiplier: 2 },
    healer: { energy: 4, count: 1, health: 420, heal: 40, hitSpeed: 1.0, speed: 1.1, range: 2.0, targets: 'allies', floats: true },
    giant: { energy: 5, count: 1, health: 2800, damage: 110, hitSpeed: 1.5, speed: 0.7, range: 0.8, targets: 'defenses' },
    wizard: { energy: 5, count: 1, health: 420, damage: 135, hitSpeed: 1.4, speed: 1.0, range: 4.5, targets: 'any', projectile: 'spark', splash: 1.3 },
    ram: { energy: 5, count: 1, health: 1500, damage: 260, hitSpeed: 2.0, speed: 1.3, range: 0.8, targets: 'walls', wallMultiplier: 3 },
    golem: { energy: 8, count: 1, health: 4400, damage: 210, hitSpeed: 2.5, speed: 0.5, range: 0.8, targets: 'defenses', onDeath: { key: 'mossling', count: 2 } },
    // Not a card: what a golem breaks into.
    mossling: { energy: 0, count: 1, health: 700, damage: 70, hitSpeed: 1.2, speed: 0.9, range: 0.8, targets: 'any' },
  },

  /** Hit points per level, and for defences what they shoot. */
  buildings: {
    townhall: { hp: [2000, 2600, 3300, 4100, 5200] },
    goldmine: { hp: [450, 560, 680, 820, 980] },
    vault: { hp: [700, 900, 1120, 1380, 1650] },
    archer: {
      hp: [650, 780, 920, 1080, 1250],
      damage: [34, 42, 54, 68, 84], hitSpeed: 0.8, range: [6, 6, 6.5, 6.5, 7],
      air: true, ground: true, projectile: 'arrow', projectileSpeed: 14,
    },
    cannon: {
      hp: [760, 900, 1060, 1240, 1450],
      damage: [90, 116, 150, 190, 236], hitSpeed: 1.5, range: [5, 5, 5, 5.5, 5.5],
      air: false, ground: true, projectile: 'ball', projectileSpeed: 10,
    },
    magetower: {
      hp: [860, 1040, 1220],
      damage: [95, 124, 156], hitSpeed: 1.8, range: [5.5, 5.5, 6], splash: 1.6,
      air: true, ground: true, projectile: 'orb', projectileSpeed: 8,
    },
    wall: { hp: [380, 680, 1100, 1700, 2500] },
    trap: { hp: [1, 1, 1], damage: [260, 380, 500], trigger: 0.8, radius: 1.6 },
  },

  /** Projectile speeds for troops, in tiles per second. */
  projectiles: { arrow: 14, bomb: 7, spark: 10, ball: 10, orb: 8 },
};

/* --------------------------------------------------------------- helpers -- */

export const DEFENSES = new Set(['archer', 'cannon', 'magetower']);

/** 1.1^(level-1) by repeated multiplication: the same on every engine. */
export function levelFactor(level = 1) {
  let k = 1;
  for (let i = 1; i < level; i += 1) k *= 1.1;
  return k;
}

/** A troop's stats at a level, rounded the way the battle uses them. */
export function troopAt(key, level = 1) {
  const t = BALANCE.troops[key];
  if (!t) return null;
  const k = levelFactor(level);
  return {
    ...t,
    health: Math.round(t.health * k),
    damage: t.damage ? Math.round(t.damage * k) : 0,
    heal: t.heal ? Math.round(t.heal * k) : 0,
  };
}

/** A building's combat stats at a level. */
export function buildingAt(type, level = 1) {
  const b = BALANCE.buildings[type];
  if (!b) return null;
  const i = Math.max(0, Math.min(level, b.hp.length) - 1);
  return {
    hp: b.hp[i],
    damage: b.damage ? b.damage[Math.min(i, b.damage.length - 1)] : 0,
    hitSpeed: b.hitSpeed ?? 0,
    range: Array.isArray(b.range) ? b.range[Math.min(i, b.range.length - 1)] : b.range ?? 0,
    splash: b.splash ?? 0,
    air: Boolean(b.air),
    ground: Boolean(b.ground),
    projectile: b.projectile ?? null,
    projectileSpeed: b.projectileSpeed ?? 0,
    trigger: b.trigger ?? 0,
    radius: b.radius ?? 0,
  };
}

/**
 * The subset the server checks, in the server's units (energy ×1000 so the
 * sums are whole numbers on both sides). Compared with game_battle_rules.
 */
export function serverRules(b = BALANCE) {
  const tps = b.battle.ticksPerSecond;
  return {
    version: b.version,
    ticks_per_second: tps,
    battle_seconds: b.battle.battleSeconds,
    energy_start: b.battle.energyStart * 1000,
    energy_max: b.battle.energyMax * 1000,
    energy_regen_per_tick: Math.round((b.battle.energyPerSecond * 1000) / tps),
    hand_size: b.battle.handSize,
    deck_max: b.battle.deckMax,
    plot: b.battle.plot,
    margin: b.battle.margin,
    attacks_per_day: b.loot.attacksPerDay,
    attack_minutes: b.loot.attackMinutes,
    vault_loot_percent: b.loot.vaultPercent,
    mine_loot_percent: b.loot.minePercent,
    defender_floor: b.loot.defenderFloor,
    energy: Object.fromEntries(Object.entries(b.troops)
      .filter(([, t]) => t.energy > 0)
      .map(([k, t]) => [k, t.energy * 1000])),
  };
}

/** True when the server's row says exactly what this app was built with. */
export function rulesMatch(server, local = serverRules()) {
  const stable = (o) => JSON.stringify(o, Object.keys(o).sort());
  const energy = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  const { energy: se, ...sr } = server ?? {};
  const { energy: le, ...lr } = local;
  return stable(sr) === stable(lr) && energy(se ?? {}) === energy(le);
}
