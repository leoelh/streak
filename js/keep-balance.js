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

  /**
   * The campaign: waves of the Gloom march down a road and the towers stop
   * them before they reach the keep. Its own units: distances in pixels of
   * the 400 × 720 map (a tile there is about 40), times in seconds, speeds
   * in pixels a second, gold in battle gold (spent inside the battle only).
   * What a win PAYS in real gold and cards is decided by the server
   * (game_campaign_maps), never here.
   */
  campaign: {
    lives: 20,
    starLives: { three: 18, two: 10 },   // lives left for 3 or 2 stars; any win is 1
    sellBack: 0.6,                       // of what was spent on a tower
    waveGap: 20,                         // seconds between one wave's last enemy out and the next
    earlyBonusPerSecond: 2,              // battle gold for each second a wave is called early
    slowMo: { scale: 0.28, seconds: 1.1 },
    depth: 0.8,                          // ranges are drawn and measured as ellipses this flat

    towers: {
      archer: {
        name: 'Archer tower', cost: [70, 110, 160], damage: [9, 15, 24], hitSpeed: [0.75, 0.65, 0.55],
        range: [120, 132, 148], air: true, ground: true, projectile: 'arrow', speed: 560, type: 'physical',
      },
      cannon: {
        name: 'Cannon', cost: [110, 160, 230], damage: [26, 44, 70], hitSpeed: [2.2, 2.0, 1.8],
        range: [108, 118, 130], splash: [40, 46, 54], air: false, ground: true, projectile: 'ball', speed: 300, type: 'physical',
      },
      mage: {
        name: 'Mage tower', cost: [100, 150, 220], damage: [20, 34, 56], hitSpeed: [1.4, 1.3, 1.15],
        range: [112, 124, 138], air: true, ground: true, projectile: 'orb', speed: 380, type: 'magic',
      },
      barracks: {
        name: 'Barracks', cost: [80, 120, 180], soldiers: 3, soldierHp: [70, 110, 160], soldierDamage: [5, 8, 12],
        hitSpeed: 1.0, respawn: 9, range: 110, type: 'physical',
      },
    },

    /** armor and resist take that share off physical and magic damage. */
    enemies: {
      gloomling: { name: 'Gloomling', hp: 40, speed: 42, armor: 0, resist: 0, gold: 4, lives: 1, damage: 3, hitSpeed: 1.0, size: 26 },
      mudbrute: { name: 'Mudbrute', hp: 210, speed: 24, armor: 0.1, resist: 0, gold: 12, lives: 2, damage: 10, hitSpeed: 1.4, size: 38 },
      shellback: { name: 'Shellback', hp: 120, speed: 30, armor: 0.6, resist: 0, gold: 9, lives: 1, damage: 5, hitSpeed: 1.2, size: 30 },
      duskbat: { name: 'Duskbat', hp: 55, speed: 52, armor: 0, resist: 0, gold: 6, lives: 1, damage: 0, hitSpeed: 1, size: 28, flying: true },
      hexer: {
        name: 'Hexer', hp: 90, speed: 30, armor: 0, resist: 0.5, gold: 10, lives: 1, damage: 4, hitSpeed: 1.2, size: 32,
        heal: { amount: 14, radius: 70, every: 3 },
      },
      tyrant: { name: 'Bog Tyrant', hp: 2200, speed: 17, armor: 0.3, resist: 0.3, gold: 150, lives: 10, damage: 40, hitSpeed: 1.6, size: 66, boss: true },
    },

    /** A hero's campaign stats come from its raid stats (BALANCE.troops) at its level. */
    hero: {
      health: 0.4, damage: 0.3, heal: 0.6, speed: 48, meleeRange: 22, maxRange: 150, tile: 40,
      aggro: 80, respawn: 14, size: 36,
    },

    /** Each hero's special: what it does and how long until it's ready again. */
    abilities: {
      knight: { name: 'Fire slam', blurb: 'Slams the ground: fire round the knight, enemies thrown back.', cooldown: 14, damage: 60, radius: 62, knockback: 46 },
      archer: { name: 'Arrow rain', blurb: 'A storm of arrows on the biggest crowd in reach.', cooldown: 16, damage: 15, arrows: 14, radius: 56, range: 230 },
      scout: { name: 'Kite dive', blurb: 'Dives on the toughest enemy in reach and stuns it.', cooldown: 12, damage: 95, stun: 2, range: 230 },
      rogue: { name: 'Blade dash', blurb: 'Dashes through up to five enemies in a line.', cooldown: 12, damage: 55, targets: 5, range: 170 },
      bomber: { name: 'Big fizz', blurb: 'One enormous bomb on the biggest crowd in reach.', cooldown: 18, damage: 120, radius: 72, knockback: 52, range: 210 },
      healer: { name: 'Lantern glow', blurb: 'Heals every friend near her and slows every enemy.', cooldown: 20, heal: 120, radius: 95, slow: 0.5, slowFor: 4 },
      giant: { name: 'Boulder toss', blurb: 'Throws a boulder that stuns everything it lands on.', cooldown: 16, damage: 80, radius: 52, stun: 2.5, range: 210 },
      wizard: { name: 'Chain storm', blurb: 'Lightning that jumps between six enemies.', cooldown: 15, damage: 55, chains: 6, range: 210, hop: 95 },
      ram: { name: 'Stampede', blurb: 'Charges back up the road, bowling enemies over.', cooldown: 18, damage: 70, length: 210, width: 40, knockback: 70 },
      golem: { name: 'Root grasp', blurb: 'Roots every enemy round the golem to the spot.', cooldown: 20, damage: 40, radius: 92, root: 3 },
    },

    spells: {
      meteor: { name: 'Meteor rain', cooldown: 45, startCooldown: 15, meteors: 6, damage: 90, radius: 46, spread: 58, knockback: 30 },
      reinforce: { name: 'Reinforcements', cooldown: 22, startCooldown: 6, count: 2, hp: 90, damage: 7, hitSpeed: 1.0, lifetime: 18, range: 70 },
    },

    /**
     * Every map: battle gold to start with, how much tougher its enemies
     * are, and its waves. A wave is groups of [enemy, count, seconds apart,
     * path, seconds before the group starts].
     */
    maps: {
      meadow: {
        gold: 260, hp: 1,
        waves: [
          [['gloomling', 6, 1.4, 0, 0]],
          [['gloomling', 10, 1.0, 0, 0]],
          [['gloomling', 6, 1.2, 0, 0], ['mudbrute', 2, 3, 0, 6]],
          [['shellback', 4, 2, 0, 0], ['gloomling', 8, 0.9, 0, 3]],
          [['mudbrute', 4, 3, 0, 0], ['gloomling', 10, 0.8, 0, 2]],
          [['gloomling', 12, 0.7, 0, 0], ['shellback', 5, 1.6, 0, 4], ['mudbrute', 3, 2.6, 0, 10]],
        ],
      },
      river: {
        gold: 300, hp: 1.2,
        waves: [
          [['gloomling', 8, 1.1, 0, 0]],
          [['gloomling', 8, 1.0, 0, 0], ['shellback', 3, 2, 0, 6]],
          [['duskbat', 6, 1.3, 0, 0], ['gloomling', 6, 1, 0, 4]],
          [['mudbrute', 4, 2.6, 0, 0], ['gloomling', 10, 0.8, 0, 2]],
          [['hexer', 2, 4, 0, 0], ['shellback', 6, 1.5, 0, 1]],
          [['duskbat', 10, 0.9, 0, 0], ['mudbrute', 3, 3, 0, 5]],
          [['gloomling', 16, 0.55, 0, 0], ['hexer', 3, 3, 0, 3], ['shellback', 5, 1.5, 0, 8]],
          [['mudbrute', 6, 2.2, 0, 0], ['duskbat', 8, 1, 0, 4], ['hexer', 3, 3, 0, 8]],
        ],
      },
      hollows: {
        gold: 360, hp: 1.35,
        waves: [
          [['gloomling', 6, 1.2, 0, 0], ['gloomling', 6, 1.2, 1, 2]],
          [['shellback', 4, 2, 0, 0], ['gloomling', 8, 1, 1, 0]],
          [['duskbat', 6, 1.2, 1, 0], ['mudbrute', 3, 3, 0, 2]],
          [['hexer', 2, 4, 0, 0], ['gloomling', 12, 0.7, 1, 0], ['shellback', 4, 1.8, 0, 4]],
          [['mudbrute', 5, 2.4, 1, 0], ['duskbat', 8, 0.9, 0, 3]],
          [['gloomling', 14, 0.6, 0, 0], ['gloomling', 14, 0.6, 1, 0], ['hexer', 3, 3, 0, 6]],
          [['shellback', 8, 1.3, 1, 0], ['mudbrute', 4, 2.5, 0, 2], ['duskbat', 8, 0.9, 1, 8]],
          [['hexer', 4, 2.5, 0, 0], ['mudbrute', 6, 2, 1, 0], ['gloomling', 16, 0.5, 0, 4]],
          [['duskbat', 14, 0.6, 0, 0], ['shellback', 8, 1.2, 1, 2], ['mudbrute', 4, 2.4, 0, 8]],
          [['mudbrute', 8, 1.8, 0, 0], ['mudbrute', 8, 1.8, 1, 0], ['hexer', 5, 2.5, 0, 6], ['duskbat', 10, 0.8, 1, 8]],
        ],
      },
      ember: {
        gold: 420, hp: 1.5,
        waves: [
          [['gloomling', 10, 0.9, 0, 0]],
          [['shellback', 6, 1.5, 0, 0], ['gloomling', 8, 0.9, 0, 4]],
          [['duskbat', 10, 0.9, 0, 0]],
          [['mudbrute', 5, 2.2, 0, 0], ['hexer', 2, 4, 0, 3]],
          [['gloomling', 20, 0.45, 0, 0], ['shellback', 6, 1.4, 0, 5]],
          [['hexer', 4, 2.5, 0, 0], ['mudbrute', 6, 2, 0, 2], ['duskbat', 8, 0.9, 0, 6]],
          [['shellback', 12, 1, 0, 0], ['hexer', 3, 3, 0, 4]],
          [['mudbrute', 8, 1.8, 0, 0], ['duskbat', 12, 0.7, 0, 3]],
          [['gloomling', 24, 0.4, 0, 0], ['mudbrute', 6, 2, 0, 4], ['hexer', 4, 2.4, 0, 8]],
          [['duskbat', 16, 0.55, 0, 0], ['shellback', 10, 1.1, 0, 3]],
          [['mudbrute', 10, 1.5, 0, 0], ['hexer', 6, 2, 0, 3], ['gloomling', 20, 0.5, 0, 6]],
          [['tyrant', 1, 0, 0, 0], ['gloomling', 16, 0.8, 0, 3], ['hexer', 4, 3, 0, 6], ['mudbrute', 6, 2.4, 0, 9]],
        ],
      },
    },
  },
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
