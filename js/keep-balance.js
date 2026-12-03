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

/** The keep's plot, in tiles: the raid's field is this plus a margin all round. */
const LAND_GRID = 32;

export const BALANCE = {
  version: 5,

  battle: {
    ticksPerSecond: 20,
    // How long a raid lasts grows with the village raided (raidSeconds): its town hall and how
    // many buildings count toward the % (walls, traps and tar pits don't). Never under `min` or
    // over `max`; rounded down to `step`. A small keep is 3:00, a full town hall 5 about 4:30,
    // the strongest Wild lands strongholds 5:00.
    duration: { min: 180, max: 300, step: 15, perTownHall: 15, perBuilding: 2, freeBuildings: 12 },
    energyStart: 5,
    energyMax: 11,
    energyPerSecond: 0.2,     // one point every 5s: a raid still comes in waves (longer raids, round 3: 0.22 before)...
    lastMinute: { seconds: 60, energyPerSecond: 0.4 },   // ...and the last minute refills nearly twice as fast
    handSize: 4,
    deckMax: 8,
    plot: LAND_GRID,          // the defender's grid (BALANCE.land.grid)
    margin: 3,                // the grass round it
    noDrop: 2,                // nothing lands closer than this to a building (hidden traps aside)
    starPercent: 50,          // one star for this much destroyed
    wallPathCost: 50,         // how far (×10) a troop walks to go round a wall instead of through it...
    wallHpCost: 0.04,         // ...plus this per point of the wall's health, so the weakest wall is the way in
    buildingPathCost: 320,    // same, for squeezing past a building
    repathSeconds: 0.5,       // a troop on the move re-plans its way this often
    idleSeconds: 1,           // a troop doing nothing this long while targets remain picks a new one
    engage: 2,                // troops turn to fight a guard (or a home hero) this close
    // Smarter troops (round 2 of the raids):
    breachDiscount: 140,      // a wall allies are already hitting costs this much less (×10) per ally, so they all go for one breach...
    breachDiscountMax: 420,   // ...up to this
    escortRadius: 6,          // a ranged troop within this of a tank on its own side marches no faster than the tank: it stays behind
    levelGrowth: 1.18,        // a hero's health, damage and special grow this much a level in raids (the campaign keeps its own 1.1)
  },

  /**
   * The attacker's tools, besides the heroes. All MIRRORED in
   * game_battle_rules (the server counts them against the attacker's town
   * hall, snapshotted when the raid starts).
   *
   * spells: cast anywhere on the field, no energy; `perRaid` is how many a
   * raid by town hall level (index 0 is town hall 1; 0 = locked).
   *   fireball   damage to buildings and guards round a point (walls too)
   *   lightning  a heavy strike on a small spot, and a short stun
   *   heal       a ring on the ground that heals troops inside, every half second
   *   freeze     stops every defence and guard in its ring
   *   rage       troops in its ring move and hit harder while they're in it
   * siege: machines that land like troops and cost energy; level = the
   * attacker's town hall. Their fighting stats are in `troops`.
   * charge: "Charge!": every troop on the field pushes, faster, to the
   * nearest building together; once every `cooldown` seconds.
   */
  spells: {
    fireball: { name: 'Fireball', blurb: 'A ball of fire: heavy damage to buildings and guards in a ring.', perRaid: [1, 1, 2, 2, 2], radius: 1.8, damage: 520, guardDamage: 320 },
    heal: { name: 'Heal', blurb: 'A ring of light: troops inside heal every half second for 6s.', perRaid: [1, 1, 1, 2, 2], radius: 2.6, heal: 65, seconds: 6 },
    lightning: { name: 'Lightning', blurb: 'A bolt from above: a huge hit on a small spot, and a 1.5s stun.', perRaid: [0, 1, 1, 2, 2], radius: 1.1, damage: 800, stun: 1.5 },
    freeze: { name: 'Freeze', blurb: 'Every defence and guard in the ring stops for 4s.', perRaid: [0, 0, 1, 1, 2], radius: 2.8, seconds: 4 },
    rage: { name: 'Rage', blurb: 'Troops in the ring move 40% faster and hit 50% harder for 10s.', perRaid: [0, 0, 0, 1, 2], radius: 3, seconds: 10, speed: 1.4, damage: 1.5 },
  },
  siege: {
    batteringram: { name: 'Battering ram', blurb: 'A roofed ram on wheels: smashes walls and gates, soaks up fire.', perRaid: [1, 1, 1, 2, 2], energy: 4 },
    catapult: { name: 'Catapult', blurb: 'Throws boulders at buildings from far away.', perRaid: [0, 1, 1, 1, 2], energy: 6 },
  },
  charge: { name: 'Charge!', blurb: 'Every troop on the field pushes to the nearest building together, half as fast again, for 5s.', cooldown: 20, seconds: 5, speed: 1.5 },

  loot: {
    vaultPercent: 20,         // of the defender's gold, scaled by % destroyed
    minePercent: 50,          // of what's waiting in each mine destroyed
    defenderFloor: 200,       // nobody is raided below this
    attackMinutes: 10,        // a raid not finished by then is abandoned
  },

  /**
   * Raid tickets: a raid costs one (revenge is free). Each day, in the
   * profile's own timezone (Morocco time by default), starts with `base`;
   * every habit done that day adds `perHabit`, and finishing all of them adds
   * `allHabits` more; never more than `maxPerDay` in a day, and what's left
   * doesn't carry over. Earned through the habit rewards' ledger (one 'habit'
   * row per habit per day, and the day's 'daily_chest'), so unticking and
   * ticking again, or a past day, earns nothing. MIRRORED in
   * game_battle_rules (`tickets`): the server counts them and spends one in
   * game_attack_start.
   */
  tickets: { base: 2, perHabit: 1, allHabits: 2, maxPerDay: 10 },

  /**
   * Each card drops `count` troops. Stats are level 1; +10% health and damage a level.
   * Extras: splash (tiles), wallMultiplier, flying / floats (traps miss them),
   * onDeath (what it breaks into), companion (who comes with it), cover (a
   * shield that takes arrows for troops behind), burn (ground left burning),
   * explode (dies in a blast on its first hit), weakTo (defences that hit it
   * harder), freezes (its shots stop a defence now and then).
   */
  troops: {
    knight: { energy: 3, count: 1, health: 700, damage: 75, hitSpeed: 1.1, speed: 1.0, range: 0.8, targets: 'any', taunt: true },
    archer: { energy: 3, count: 2, health: 210, damage: 38, hitSpeed: 1.0, speed: 1.1, range: 3.5, targets: 'any', projectile: 'arrow' },
    scout: { energy: 2, count: 1, health: 260, damage: 40, hitSpeed: 0.8, speed: 2.0, range: 1.4, targets: 'any', flying: true },
    rogue: { energy: 3, count: 1, health: 420, damage: 120, hitSpeed: 0.9, speed: 1.7, range: 0.8, targets: 'defenses' },
    bomber: { energy: 4, count: 1, health: 260, damage: 150, hitSpeed: 1.8, speed: 1.0, range: 3, targets: 'any', projectile: 'bomb', splash: 1.3, wallMultiplier: 2 },
    healer: { energy: 4, count: 1, health: 420, heal: 40, hitSpeed: 1.0, speed: 1.1, range: 2.0, targets: 'allies', floats: true },
    giant: { energy: 5, count: 1, health: 2800, damage: 110, hitSpeed: 1.5, speed: 0.7, range: 0.8, targets: 'defenses', taunt: true },
    wizard: { energy: 5, count: 1, health: 420, damage: 135, hitSpeed: 1.4, speed: 1.0, range: 3.5, targets: 'any', projectile: 'spark', splash: 1.3 },
    ram: { energy: 5, count: 1, health: 1500, damage: 260, hitSpeed: 2.0, speed: 1.3, range: 0.8, targets: 'walls', wallMultiplier: 3 },
    golem: { energy: 8, count: 1, health: 4400, damage: 210, hitSpeed: 2.5, speed: 0.5, range: 0.8, targets: 'defenses', onDeath: { key: 'mossling', count: 2 }, taunt: true },
    shieldmaiden: { energy: 4, count: 1, health: 1300, damage: 60, hitSpeed: 1.2, speed: 0.9, range: 0.8, targets: 'any', cover: { radius: 1.5, block: 0.6 }, taunt: true },
    firemage: { energy: 5, count: 1, health: 380, damage: 105, hitSpeed: 1.6, speed: 1.0, range: 3.5, targets: 'any', projectile: 'fireball', splash: 1, burn: { dps: 40, seconds: 3, radius: 1.1 } },
    wallbreaker: { energy: 2, count: 2, health: 160, damage: 60, hitSpeed: 1, speed: 2.0, range: 0.6, targets: 'walls', explode: { radius: 1.3, wallMultiplier: 16 } },
    monk: { energy: 3, count: 1, health: 520, heal: 55, hitSpeed: 1.0, speed: 1.0, range: 2.5, targets: 'allies' },
    tamer: { energy: 5, count: 1, health: 650, damage: 70, hitSpeed: 1.0, speed: 1.1, range: 1.2, targets: 'any', companion: { key: 'wolf', count: 1 } },
    skyrider: { energy: 5, count: 1, health: 700, damage: 95, hitSpeed: 1.2, speed: 1.6, range: 1.4, targets: 'any', flying: true, weakTo: { archer: 1.5 } },
    frostwitch: { energy: 6, count: 1, health: 600, damage: 85, hitSpeed: 1.3, speed: 1.0, range: 3.5, targets: 'any', projectile: 'frost', freezes: { seconds: 3, every: 8 } },
    stonegolem: { energy: 8, count: 1, health: 5200, damage: 180, hitSpeed: 2.4, speed: 0.45, range: 0.9, targets: 'defenses', onDeath: { key: 'stoneling', count: 3 }, taunt: true },
    // The six from the 24-hero roster. stealth: lands unseen for that many
    // seconds; aura: allies within `radius` hit `damage` times as hard, or heal
    // `heal` a second; berserk: below `below` of its health it rages; raise:
    // something that dies within `radius` gets up again as a skeleton (one
    // every `every` seconds, at most `max` up at once).
    shadow: { energy: 3, count: 1, health: 380, damage: 130, hitSpeed: 0.9, speed: 1.8, range: 0.8, targets: 'defenses', stealth: 2 },
    captain: { energy: 5, count: 1, health: 1100, damage: 85, hitSpeed: 1.1, speed: 1.0, range: 0.8, targets: 'any', aura: { radius: 3, damage: 1.25 } },
    necromancer: { energy: 5, count: 1, health: 460, damage: 70, hitSpeed: 1.3, speed: 1.0, range: 3.2, targets: 'any', projectile: 'orb', raise: { radius: 6, every: 3, max: 6 } },
    berserker: { energy: 4, count: 1, health: 820, damage: 95, hitSpeed: 1.0, speed: 1.3, range: 0.8, targets: 'any', berserk: { below: 0.5, damage: 1.5, speed: 1.3 } },
    paladin: { energy: 7, count: 1, health: 2600, damage: 120, hitSpeed: 1.3, speed: 0.85, range: 0.8, targets: 'any', taunt: true, aura: { radius: 2.5, heal: 18 } },
    sniper: { energy: 4, count: 1, health: 300, damage: 150, hitSpeed: 2.2, speed: 1.0, range: 6, targets: 'defenses', projectile: 'bolt' },
    // Not cards: what the golems break into, the tamer's wolves, the necromancer's skeletons.
    skeleton: { energy: 0, count: 1, health: 260, damage: 45, hitSpeed: 1.0, speed: 1.3, range: 0.8, targets: 'any' },
    mossling: { energy: 0, count: 1, health: 700, damage: 70, hitSpeed: 1.2, speed: 0.9, range: 0.8, targets: 'any' },
    stoneling: { energy: 0, count: 1, health: 600, damage: 60, hitSpeed: 1.2, speed: 0.9, range: 0.8, targets: 'any' },
    wolf: { energy: 0, count: 1, health: 480, damage: 62, hitSpeed: 0.8, speed: 1.8, range: 0.8, targets: 'any' },
    // Siege (not cards: BALANCE.siege says who may bring them). Level = the attacker's town hall.
    batteringram: { energy: 0, count: 1, health: 1700, damage: 90, hitSpeed: 2.0, speed: 0.8, range: 0.8, targets: 'walls', wallMultiplier: 6, taunt: true, siege: true },
    catapult: { energy: 0, count: 1, health: 560, damage: 170, hitSpeed: 3.0, speed: 0.5, range: 7.5, targets: 'any', projectile: 'boulder', splash: 1.1, siege: true },
  },

  /**
   * Each hero's special in a raid: once a battle, ready `charge` seconds
   * after its card is first played, on that hero's oldest troop still up.
   * at: 'self' (round the troop), 'target' (round what it's attacking),
   * 'defense' (the nearest defence within `range`), 'chain' (its target and
   * the buildings nearest it). Damage grows with the hero's level, like its
   * troops. wallDamage hits walls only; freeze stops defences; buff makes
   * troops take less damage; burn sets the ground alight; summon calls troops.
   * Since round 2 a special recharges: it can be used again `cooldown` seconds
   * after (abilityCooldown(): the charge time, at least 8s).
   * The charge and cooldown times are MIRRORED in game_battle_rules (the server checks them).
   */
  abilities: {
    knight: { name: 'Fire slam', blurb: 'Slams the ground: fire hurts every building and guard round the knight.', charge: 8, at: 'self', radius: 1.8, damage: 170 },
    archer: { name: 'Arrow rain', blurb: 'A storm of arrows on whatever the archers are shooting at.', charge: 8, at: 'target', radius: 1.6, damage: 150 },
    scout: { name: 'Kite dive', blurb: 'Dives on its target: a heavy hit, and a defence stunned for 2s.', charge: 6, at: 'target', radius: 0.5, damage: 200, freeze: 2 },
    rogue: { name: 'Blade dash', blurb: 'A flurry of blows on the defence in front of her.', charge: 6, at: 'target', radius: 0.5, damage: 280 },
    bomber: { name: 'Big fizz', blurb: 'One enormous bomb on its target. Walls take it twice as hard.', charge: 10, at: 'target', radius: 2, damage: 200, wallMultiplier: 2 },
    healer: { name: 'Lantern glow', blurb: 'Heals every troop near her by 300.', charge: 10, at: 'self', radius: 3.5, heal: 300 },
    giant: { name: 'Boulder toss', blurb: 'Throws a boulder at the nearest defence: a big hit and a 2.5s stun.', charge: 10, at: 'defense', range: 6, radius: 0.8, damage: 240, freeze: 2.5 },
    wizard: { name: 'Chain storm', blurb: 'Lightning on its target and the five buildings nearest it.', charge: 10, at: 'chain', chains: 6, hop: 3.5, damage: 110 },
    ram: { name: 'Stampede', blurb: 'Smashes every wall within 2.5 tiles.', charge: 8, at: 'self', radius: 2.5, wallDamage: 700 },
    golem: { name: 'Root grasp', blurb: 'Roots burst through every defence nearby: stunned for 3s.', charge: 12, at: 'self', radius: 4, damage: 80, freeze: 3 },
    shieldmaiden: { name: 'Shield wall', blurb: 'Troops near her take half damage for 6s.', charge: 8, at: 'self', radius: 3, buff: { take: 0.5, seconds: 6 } },
    firemage: { name: 'Fire storm', blurb: 'Sets the ground round her target ablaze for 5s.', charge: 10, at: 'target', radius: 2, burn: { dps: 55, seconds: 5 } },
    wallbreaker: { name: 'Demolish', blurb: 'Every wall within 2.5 tiles takes a huge blast. Ready the moment they land: they don’t last long.', charge: 0, at: 'self', radius: 2.5, wallDamage: 800 },
    monk: { name: 'Prayer', blurb: 'Heals every troop within 4 tiles by 400.', charge: 10, at: 'self', radius: 4, heal: 400 },
    tamer: { name: 'Pack call', blurb: 'Two more wolves join the fight.', charge: 10, at: 'self', summon: { key: 'wolf', count: 2 } },
    skyrider: { name: 'Dive bomb', blurb: 'Dives on its target: a heavy hit and a 2s stun.', charge: 8, at: 'target', radius: 1, damage: 240, freeze: 2 },
    frostwitch: { name: 'Blizzard', blurb: 'Freezes every defence within 4 tiles for 3s.', charge: 10, at: 'self', radius: 4, freeze: 3 },
    stonegolem: { name: 'Earthquake', blurb: 'Shakes every building within 3 tiles; walls crumble.', charge: 12, at: 'self', radius: 3, damage: 130, wallMultiplier: 3 },
    shadow: { name: 'Vanish', blurb: 'Every Shadow Rogue on the field turns invisible for 3s: no defence or guard can target them.', charge: 6, at: 'self', stealth: 3 },
    captain: { name: 'Rally', blurb: 'Troops within 3.5 tiles move 30% faster and hit 40% harder for 6s.', charge: 8, at: 'self', radius: 3.5, rage: { seconds: 6, damage: 1.4, speed: 1.3 } },
    necromancer: { name: 'Raise the dead', blurb: 'Three skeletons climb out of the ground and fight.', charge: 10, at: 'self', summon: { key: 'skeleton', count: 3 } },
    berserker: { name: 'Bloodlust', blurb: 'Heals a third of his health and rages for 6s.', charge: 8, at: 'self', radius: 0.5, selfHeal: 0.33, rage: { seconds: 6, damage: 1.5, speed: 1.3 } },
    paladin: { name: 'Holy light', blurb: 'Heals every troop within 4 tiles by 350, and they take half damage for 5s.', charge: 12, at: 'self', radius: 4, heal: 350, buff: { take: 0.5, seconds: 5 } },
    sniper: { name: 'Headshot', blurb: 'One huge bolt on its target: a heavy hit and a 1.5s stun.', charge: 8, at: 'target', radius: 0.5, damage: 480, freeze: 1.5 },
  },

  /**
   * Hit points per level, and for defences what they shoot. Defences take a
   * real step up every level, and the town hall shoots back like a small
   * tower. Walls: wood (levels 1-2), stone (3-4), iron (5). Traps are hidden
   * until they go off; the tar pit can't be knocked down and slows troops on
   * foot to `slow` of their speed.
   */
  buildings: {
    townhall: {
      hp: [3000, 3400, 3800, 4000, 4300],
      damage: [44, 47, 50, 51, 53], hitSpeed: 1.1, range: [5, 5, 5.5, 5.5, 6],
      air: true, ground: true, projectile: 'bolt', projectileSpeed: 14,
    },
    goldmine: { hp: [450, 600, 780, 880, 960] },
    vault: { hp: [700, 950, 1250, 1400, 1550] },
    guardpost: { hp: [800, 1000, 1250, 1400, 1550] },
    archer: {
      hp: [800, 880, 960, 1000, 1060],
      damage: [56, 60, 64, 64, 66], hitSpeed: 0.8, range: [6, 6.5, 7, 7, 7.5],
      air: true, ground: true, projectile: 'arrow', projectileSpeed: 14,
    },
    cannon: {
      hp: [900, 980, 1060, 1100, 1150],
      damage: [135, 143, 151, 152, 158], hitSpeed: 1.5, range: [5, 5, 5.5, 5.5, 6],
      air: false, ground: true, projectile: 'ball', projectileSpeed: 10,
    },
    magetower: {
      hp: [900, 1120, 1380],
      damage: [110, 116, 118], hitSpeed: 1.8, range: [5.5, 6, 6.5], splash: 1.6,
      air: true, ground: true, projectile: 'orb', projectileSpeed: 8,
    },
    crossbow: {
      hp: [850, 1050, 1300],
      damage: [28, 29, 29], hitSpeed: 0.4, range: [8, 8.5, 9],
      air: true, ground: true, projectile: 'bolt', projectileSpeed: 18,
    },
    watchtower: {
      hp: [650, 800, 1000],
      damage: [50, 52, 52], hitSpeed: 0.9, range: [6, 6.5, 7], airRange: 2.5, prefersAir: true,
      air: true, ground: true, projectile: 'arrow', projectileSpeed: 16,
    },
    wall: { hp: [800, 1000, 1250, 1450, 1650] },
    trap: { hp: [1, 1, 1], damage: [300, 420, 560], trigger: 0.8, radius: 1.0 },
    bombtrap: { hp: [1, 1, 1], damage: [180, 250, 330], trigger: 1.0, radius: 2.2 },
    tarpit: { hp: [1, 1, 1], slow: [0.5, 0.45, 0.4] },
    // the village's own buildings: they don't shoot, but a raid can knock them down
    house: { hp: [400, 520, 660, 740, 820] },
    bakery: { hp: [500, 640, 800] },
    blacksmith: { hp: [550, 700, 880, 960, 1040] },
    builderhut: { hp: [450, 600, 780] },
    market: { hp: [600, 780, 980] },
    tavern: { hp: [650, 840, 1060] },
    herohall: { hp: [1200, 1500, 1900] },
  },

  /**
   * The keep's guards, housed in guard posts. What they cost to train, how
   * long it takes and the town hall each needs are in the database
   * (game_guard_types), because the server charges for them; how they fight
   * is here. A guard stays by its post and runs out at raiders within
   * `aggro` tiles of it, chases no further than `leash`, then walks back.
   * Archer guards stand on the wall nearest their post and don't move.
   */
  guards: {
    aggro: 6.5,
    leash: 9,
    kinds: {
      spearman: { health: 480, damage: 45, hitSpeed: 1.0, speed: 1.4, range: 0.9 },
      archerguard: { health: 240, damage: 30, hitSpeed: 1.0, speed: 0, range: 4.5, projectile: 'arrow', air: true, onWalls: true },
      knightguard: { health: 1100, damage: 60, hitSpeed: 1.2, speed: 1.0, range: 0.9 },
    },
    /** A hero kept home fights like a guard by the town hall, with its own raid stats. */
    home: { aggro: 7, leash: 10 },
  },

  /** Projectile speeds for troops, in tiles per second. */
  projectiles: { arrow: 14, bomb: 7, spark: 10, ball: 10, orb: 8, fireball: 9, frost: 11, bolt: 16, boulder: 6 },

  /**
   * The campaign: waves of the Gloom march down a road and towers stop them
   * before they reach the keep. 5 worlds × 20 levels, generated from a seed
   * (keep-levels.js), plus Endless, the Daily map and the Weekly boss.
   *
   * Units: distances in pixels of the 400 × 720 map (a tile there is about
   * 40), times in seconds, speeds in pixels a second, and "battle gold",
   * which is spent inside a battle only.
   *
   * What the campaign PAYS in real gold, cards and hero XP is `rewards`
   * below, mirrored into the database row game_campaign_rules (see
   * sql/2026-11-kindlekeep-worlds.sql) and decided there. A battle refuses
   * to start if the two disagree, so change both together.
   */
  campaign: {
    lives: 20,
    starLives: { three: 18, two: 10 },   // lives left for 3 or 2 stars; any win is 1
    sellBack: 0.6,                       // of what was spent on a tower
    waveGap: 18,                         // seconds between a wave's last enemy out and the next
    earlyBonusPerSecond: 2,              // battle gold for each second a wave is called early
    slowMo: { scale: 0.28, seconds: 1.1 },
    depth: 0.8,                          // ranges are drawn and measured as ellipses this flat

    /**
     * Each tower: three levels, then a choice of two specials. A special
     * replaces the level-3 numbers with its own.
     */
    towers: {
      archer: {
        name: 'Archer tower', plural: 'archer towers', cost: [70, 110, 160], damage: [9, 15, 24], hitSpeed: [0.75, 0.65, 0.55],
        range: [120, 132, 148], air: true, ground: true, projectile: 'arrow', type: 'physical',
        specials: [
          { key: 'longbow', name: 'Longbow Lodge', blurb: 'Shoots much further, and one arrow in four hits three times as hard.', cost: 240, damage: 38, hitSpeed: 0.7, range: 196, crit: { chance: 0.25, mult: 3 } },
          { key: 'volley', name: 'Volley Tower', blurb: 'Looses three arrows at once, at three enemies.', cost: 230, damage: 22, hitSpeed: 0.6, range: 150, shots: 3 },
        ],
      },
      cannon: {
        name: 'Cannon', plural: 'cannons', cost: [110, 160, 230], damage: [26, 44, 70], hitSpeed: [2.2, 2.0, 1.8],
        range: [108, 118, 130], splash: [40, 46, 54], air: false, ground: true, projectile: 'ball', type: 'physical',
        specials: [
          { key: 'mortar', name: 'Siege Mortar', blurb: 'Enormous shells from very far away.', cost: 280, damage: 130, hitSpeed: 2.6, range: 196, splash: 74 },
          { key: 'firebrand', name: 'Firebrand Bombard', blurb: 'Its shells leave the road burning.', cost: 270, damage: 76, hitSpeed: 1.8, range: 138, splash: 58, burn: { dps: 20, seconds: 3 } },
        ],
      },
      mage: {
        name: 'Mage tower', plural: 'mage towers', cost: [100, 150, 220], damage: [20, 34, 56], hitSpeed: [1.4, 1.3, 1.15],
        range: [112, 124, 138], air: true, ground: true, projectile: 'orb', type: 'magic',
        specials: [
          { key: 'arcane', name: 'Arcane Spire', blurb: 'A bolt that melts one enemy, armour, shield and all.', cost: 280, damage: 120, hitSpeed: 1.2, range: 152, type: 'true' },
          { key: 'frost', name: 'Frost Sanctum', blurb: 'Freezing bolts that slow everything they splash.', cost: 260, damage: 50, hitSpeed: 1.2, range: 142, splash: 48, slow: { k: 0.5, seconds: 2.5 } },
        ],
      },
      barracks: {
        name: 'Barracks', plural: 'barracks', cost: [80, 120, 180], soldiers: 3, soldierHp: [70, 110, 160], soldierDamage: [5, 8, 12],
        hitSpeed: 1.0, respawn: 9, range: 110, type: 'physical',
        specials: [
          { key: 'knights', name: 'Knight Hall', blurb: 'Two knights in plate who hold almost anything.', cost: 260, soldiers: 2, soldierHp: 440, soldierDamage: 28, armor: 0.4 },
          { key: 'rangers', name: 'Ranger Lodge', blurb: 'Three rangers who shoot before the enemy reaches them.', cost: 250, soldiers: 3, soldierHp: 190, soldierDamage: 14, shoot: 110 },
        ],
      },
    },

    /**
     * The enemy kinds. Every world dresses them its own way (worlds[].skins)
     * and unlocks them at its own pace. armor and resist take that share off
     * physical and magic damage; a shield soaks damage before health does
     * (magic breaks it twice as fast); a splitter breaks into smaller ones;
     * a burrower dives under part of the road.
     */
    enemies: {
      grunt: { hp: 40, speed: 40, armor: 0, resist: 0, gold: 4, lives: 1, damage: 3, hitSpeed: 1.0, size: 26, threat: 1 },
      runner: { hp: 26, speed: 70, armor: 0, resist: 0, gold: 3, lives: 1, damage: 2, hitSpeed: 0.8, size: 22, threat: 1.3 },
      brute: { hp: 210, speed: 24, armor: 0.1, resist: 0, gold: 12, lives: 2, damage: 10, hitSpeed: 1.4, size: 38, threat: 5 },
      armored: { hp: 120, speed: 30, armor: 0.6, resist: 0, gold: 9, lives: 1, damage: 5, hitSpeed: 1.2, size: 30, threat: 3.5 },
      flyer: { hp: 55, speed: 50, armor: 0, resist: 0, gold: 6, lives: 1, damage: 0, hitSpeed: 1, size: 28, flying: true, threat: 2.4 },
      healer: { hp: 90, speed: 30, armor: 0, resist: 0.5, gold: 10, lives: 1, damage: 4, hitSpeed: 1.2, size: 32, threat: 3, heal: { amount: 14, radius: 70, every: 3 } },
      shielded: { hp: 90, speed: 30, armor: 0, resist: 0, gold: 10, lives: 1, damage: 4, hitSpeed: 1.2, size: 32, threat: 3, shield: 110 },
      splitter: { hp: 110, speed: 30, armor: 0, resist: 0, gold: 6, lives: 1, damage: 4, hitSpeed: 1.2, size: 32, threat: 3, split: { into: 'splitling', count: 3 } },
      splitling: { hp: 26, speed: 46, armor: 0, resist: 0, gold: 1, lives: 1, damage: 2, hitSpeed: 1, size: 18, threat: 0 },
      burrower: { hp: 80, speed: 34, armor: 0.2, resist: 0, gold: 8, lives: 1, damage: 4, hitSpeed: 1.2, size: 28, threat: 3, burrow: { at: 0.28, skip: 0.22, speed: 1.6 } },
    },

    /**
     * Bosses: two a world, at levels 10 and 20. `mechanics` is what they do
     * besides walk: summon (calls `summon.kind` every `every` seconds),
     * enrage (faster below half health), shield (a shield that comes back
     * every `every` seconds), freeze (stops the nearest tower for `seconds`),
     * burrow (dives under the road now and then), heal (mends every enemy
     * near it), split (breaks into lesser foes when it falls).
     */
    bosses: {
      bogTyrant: { name: 'Bog Tyrant', art: 'tyrant', hp: 1800, speed: 13, armor: 0.3, resist: 0.3, gold: 150, lives: 8, damage: 40, hitSpeed: 1.6, size: 66, mechanics: ['summon', 'enrage'], summon: { kind: 'grunt', count: 4, every: 9 } },
      thornKing: { name: 'Thorn King', art: 'tyrant', hp: 2300, speed: 12, armor: 0.4, resist: 0.2, gold: 200, lives: 10, damage: 46, hitSpeed: 1.6, size: 70, mechanics: ['shield', 'summon'], shield: { amount: 380, every: 15 }, summon: { kind: 'runner', count: 4, every: 11 } },
      sandWyrm: { name: 'Sand Wyrm', art: 'wyrm', hp: 2800, speed: 16, armor: 0.2, resist: 0.3, gold: 200, lives: 8, damage: 40, hitSpeed: 1.5, size: 64, mechanics: ['burrow', 'summon'], burrow: { every: 12, seconds: 3.5 }, summon: { kind: 'burrower', count: 3, every: 11 } },
      dustTitan: { name: 'Dust Titan', art: 'tyrant', hp: 3800, speed: 11, armor: 0.5, resist: 0.2, gold: 260, lives: 10, damage: 55, hitSpeed: 1.7, size: 74, mechanics: ['shield', 'enrage'], shield: { amount: 900, every: 15 } },
      frostGiant: { name: 'Frost Giant', art: 'giantboss', hp: 3800, speed: 11, armor: 0.3, resist: 0.4, gold: 260, lives: 8, damage: 55, hitSpeed: 1.7, size: 74, mechanics: ['freeze', 'summon'], freeze: { every: 10, seconds: 4 }, summon: { kind: 'armored', count: 2, every: 13 } },
      rimeQueen: { name: 'Rime Queen', art: 'hexer', hp: 4400, speed: 14, armor: 0.2, resist: 0.6, gold: 300, lives: 10, damage: 50, hitSpeed: 1.5, size: 64, mechanics: ['freeze', 'shield'], freeze: { every: 8, seconds: 4 }, shield: { amount: 1000, every: 14 } },
      bogHag: { name: 'Bog Hag', art: 'hexer', hp: 4600, speed: 13, armor: 0.2, resist: 0.5, gold: 300, lives: 8, damage: 50, hitSpeed: 1.5, size: 64, mechanics: ['heal', 'summon'], heal: { amount: 40, radius: 100, every: 5 }, summon: { kind: 'splitter', count: 2, every: 13 } },
      rotHydra: { name: 'Rot Hydra', art: 'wyrm', hp: 5800, speed: 11, armor: 0.4, resist: 0.3, gold: 340, lives: 10, damage: 60, hitSpeed: 1.6, size: 76, mechanics: ['split', 'enrage'], split: { into: 'splitter', count: 4 } },
      magmaColossus: { name: 'Magma Colossus', art: 'giantboss', hp: 5600, speed: 10, armor: 0.5, resist: 0.3, gold: 360, lives: 8, damage: 70, hitSpeed: 1.8, size: 80, mechanics: ['shield', 'freeze'], shield: { amount: 900, every: 16 }, freeze: { every: 10, seconds: 3.5 } },
      emberDragon: { name: 'Ember Dragon', art: 'dragon', hp: 6400, speed: 15, armor: 0.3, resist: 0.4, gold: 400, lives: 10, damage: 0, hitSpeed: 1, size: 80, flying: true, mechanics: ['summon', 'enrage'], summon: { kind: 'flyer', count: 5, every: 9 } },
      // The weekly boss: far too strong to kill outright. The score is the damage.
      worldEater: { name: 'The World-Eater', art: 'giantboss', hp: 400000, speed: 9, armor: 0.3, resist: 0.3, gold: 0, lives: 20, damage: 90, hitSpeed: 1.6, size: 96, mechanics: ['summon', 'shield', 'freeze'], summon: { kind: 'grunt', count: 6, every: 10 }, shield: { amount: 3000, every: 16 }, freeze: { every: 12, seconds: 3 } },
    },

    /**
     * The five worlds. `skins` names and colours each enemy kind there;
     * `unlock` is the level (1–20) where a kind first marches; `bosses`
     * are the level-10 and level-20 bosses.
     */
    worlds: [
      {
        key: 'valley', name: 'Green Valley', biome: 'valley', bosses: ['bogTyrant', 'thornKing'],
        unlock: { grunt: 1, runner: 2, armored: 4, flyer: 6, brute: 8, healer: 13, shielded: 16 },
        skins: { grunt: 'Gloomling', runner: 'Skitter', armored: 'Shellback', flyer: 'Duskbat', brute: 'Mudbrute', healer: 'Hexer', shielded: 'Wardling' },
      },
      {
        key: 'canyon', name: 'Desert Canyon', biome: 'canyon', bosses: ['sandWyrm', 'dustTitan'],
        unlock: { grunt: 1, runner: 1, burrower: 2, armored: 4, flyer: 6, brute: 9, splitter: 13, shielded: 16 },
        skins: { grunt: 'Dune imp', runner: 'Sand skink', burrower: 'Dune delver', armored: 'Scarab', flyer: 'Vulturling', brute: 'Sandstone brute', splitter: 'Sand blob', shielded: 'Sun warden' },
      },
      {
        key: 'frost', name: 'Frozen Peaks', biome: 'frost', bosses: ['frostGiant', 'rimeQueen'],
        unlock: { grunt: 1, armored: 2, flyer: 4, shielded: 5, runner: 7, brute: 9, healer: 12, burrower: 16 },
        skins: { grunt: 'Frost imp', armored: 'Icehide', shielded: 'Glacier warden', flyer: 'Snow wraith', runner: 'Rime fox', brute: 'Yeti', healer: 'Frost witch', burrower: 'Ice mole' },
      },
      {
        key: 'swamp', name: 'Murk Swamp', biome: 'swamp', bosses: ['bogHag', 'rotHydra'],
        unlock: { grunt: 1, splitter: 1, healer: 3, flyer: 5, burrower: 7, brute: 9, shielded: 12, runner: 15, armored: 17 },
        skins: { grunt: 'Bog imp', splitter: 'Slimeling', healer: 'Swamp shaman', flyer: 'Mire moth', burrower: 'Mud crawler', brute: 'Bog troll', shielded: 'Moss warden', runner: 'Leech', armored: 'Bog turtle' },
      },
      {
        key: 'volcano', name: 'Ember Lands', biome: 'volcano', bosses: ['magmaColossus', 'emberDragon'],
        unlock: { grunt: 1, runner: 1, armored: 1, flyer: 3, brute: 4, shielded: 6, splitter: 8, healer: 10, burrower: 12 },
        skins: { grunt: 'Cinder imp', runner: 'Ash hound', armored: 'Magma shell', flyer: 'Fire bat', brute: 'Obsidian brute', shielded: 'Flame warden', splitter: 'Lava blob', healer: 'Ember priest', burrower: 'Lava worm' },
      },
    ],

    /**
     * The level generator (keep-levels.js). A level's place in the campaign
     * is its index, 0–99 (world 1 level 1 is 0). Waves get more, bigger and
     * tougher with the index; prestige tiers make enemies tougher still.
     */
    generator: {
      waves: { base: 5, everyIndex: 20, everyLevel: 7, max: 10 },  // waves = base + index/20 + level/7 (+1 on a boss level)
      budget: { first: 9, perIndex: 0.26, perWave: 0.22 },          // threat points in a wave
      hp: { perIndex: 0.016 },                                      // enemy health × (1 + 0.016 × index)
      gold: { start: 280, perIndex: 8, max: 1100 },                 // battle gold to start with
      bounty: { perIndex: 0.016 },                                  // gold per kill × (1 + 0.016 × index): keeps pace with health
      runs: { min: 3, max: 5 },                                     // how many times the road crosses the map
      twinFrom: 25,                                                 // a second entrance can appear from this index
      bossEase: 0.85,                                               // a boss level's other waves, × budget
      enrage: 1.25,                                                 // a boss below half health walks this much faster
      spots: { base: 7, max: 11 },
    },

    modes: {
      heroic: { hp: 1.25, speed: 1.05, lives: 1 },
      iron: { kinds: ['archer', 'cannon', 'mage', 'barracks'] },   // the one allowed is picked by the level's seed
      tier: { hp: 0.35, gold: 0.08 },                               // per prestige tier: enemy health and battle gold
      endless: { gapFirst: 12, gap: 8, hpPerWave: 0.07, budgetPerWave: 0.32, mutationEvery: 10 },
      mutations: [
        { key: 'swift', name: 'Swift', blurb: 'Every enemy is a fifth faster.', speed: 1.2 },
        { key: 'armored', name: 'Ironclad', blurb: 'Every enemy wears more armour.', armor: 0.2 },
        { key: 'swarm', name: 'Swarm', blurb: 'Flyers come in clouds.', flyers: 1.8 },
        { key: 'vigour', name: 'Vigour', blurb: 'Every enemy has a third more health.', hp: 1.33 },
        { key: 'warded', name: 'Warded', blurb: 'Every enemy carries a small shield.', shield: 40 },
        { key: 'frenzy', name: 'Frenzy', blurb: 'Waves come faster.', gap: 0.7 },
      ],
      daily: { index: 34, waves: 10 },                              // as hard as world 2, level 15
      weekly: { boss: 'worldEater', escortsEvery: 22 },
    },

    /** A hero's campaign stats come from its raid stats (BALANCE.troops) at its level. */
    hero: {
      health: 0.4, damage: 0.3, heal: 0.6, speed: 48, meleeRange: 22, maxRange: 150, tile: 40,
      aggro: 80, respawn: 14, size: 36,
      // Campaign levels from campaign XP: each level adds 6% health, damage and ability strength.
      xpLevels: [0, 80, 200, 380, 620, 920, 1300, 1760, 2300, 2950, 3700, 4560, 5540, 6650, 7900, 9300, 10900, 12700, 14700, 17000],
      perLevel: 0.06,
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
      // `as` borrows another hero's way of doing it, with these numbers.
      shieldmaiden: { as: 'knight', name: 'Shield bash', blurb: 'Bashes everything round her and throws it back.', cooldown: 12, damage: 50, radius: 58, knockback: 56 },
      firemage: { as: 'bomber', name: 'Fireball', blurb: 'A great fireball on the biggest crowd in reach.', cooldown: 15, damage: 130, radius: 70, knockback: 30, range: 220 },
      wallbreaker: { as: 'bomber', name: 'Powder keg', blurb: 'Rolls a keg into the crowd. Boom.', cooldown: 14, damage: 110, radius: 64, knockback: 60, range: 170 },
      monk: { as: 'healer', name: 'Prayer', blurb: 'Heals every friend near him and slows every enemy.', cooldown: 18, heal: 140, radius: 100, slow: 0.55, slowFor: 4 },
      tamer: { as: 'rogue', name: 'Wolf pack', blurb: 'Her wolves tear through up to six enemies in a line.', cooldown: 13, damage: 60, targets: 6, range: 180 },
      skyrider: { as: 'scout', name: 'Dive bomb', blurb: 'Swoops on the toughest enemy in reach and stuns it.', cooldown: 11, damage: 120, stun: 2.2, range: 240 },
      frostwitch: { as: 'golem', name: 'Deep freeze', blurb: 'Freezes every enemy round her solid.', cooldown: 18, damage: 50, radius: 100, root: 3.5 },
      stonegolem: { as: 'giant', name: 'Boulder toss', blurb: 'Hurls a boulder that stuns everything it lands on.', cooldown: 15, damage: 95, radius: 58, stun: 2.6, range: 220 },
      shadow: { as: 'rogue', name: 'Shadow step', blurb: 'Slips through up to five enemies in a line, unseen.', cooldown: 11, damage: 60, targets: 5, range: 180 },
      captain: { as: 'knight', name: 'Rally cry', blurb: 'A war cry round him: enemies thrown back.', cooldown: 13, damage: 55, radius: 66, knockback: 50 },
      necromancer: { as: 'golem', name: 'Grasping dead', blurb: 'Bony hands hold every enemy round him to the spot.', cooldown: 17, damage: 45, radius: 95, root: 3 },
      berserker: { as: 'knight', name: 'Whirlwind', blurb: 'Spins through everything round him and throws it back.', cooldown: 11, damage: 70, radius: 60, knockback: 44 },
      paladin: { as: 'healer', name: 'Holy light', blurb: 'Heals every friend near him and slows every enemy.', cooldown: 18, heal: 160, radius: 100, slow: 0.5, slowFor: 4 },
      sniper: { as: 'scout', name: 'Headshot', blurb: 'One bolt at the toughest enemy in reach: a big hit and a stun.', cooldown: 12, damage: 140, stun: 1.8, range: 300 },
    },

    spells: {
      meteor: { name: 'Meteor rain', cooldown: 45, startCooldown: 15, meteors: 6, damage: 90, radius: 46, spread: 58, knockback: 30 },
      reinforce: { name: 'Reinforcements', cooldown: 22, startCooldown: 6, count: 2, hp: 90, damage: 7, hitSpeed: 1.0, lifetime: 18, range: 70 },
    },

    /**
     * What the campaign pays, in real gold, cards and hero XP. MIRRORED in
     * game_campaign_rules (sql/2026-11-kindlekeep-worlds.sql): the server
     * decides and pays; this copy only lets the screens say what a win is
     * worth. Change both, and bump `version`.
     *
     * Kept small on purpose: a day of habits pays a few hundred gold; the
     * whole campaign pays about 4,000 gold a prestige tier, spread over weeks,
     * and replays only a trickle.
     */
    rewards: {
      version: 1,
      star_gold_base: 8, star_gold_per_world: 2,          // each new star, the first time
      challenge_gold_base: 15, challenge_gold_per_world: 3, // the heroic and iron stars
      star_cards: 1,                                      // cards for a hero you have, per new star
      replay_gold: 3, replays_per_day: 5,                 // any other win
      tier_bonus: 0.25,                                   // rewards × (1 + 0.25 × tier)
      daily_play_gold: 10, daily_win_gold: 25,
      endless_step: 5, endless_step_gold: 5, endless_max_waves: 60,   // a week's new best pays per 5 waves
      weekly_attempts: 3,
      min_seconds_base: 30, min_seconds_per_index: 1,      // a level won sooner is refused (2× speed and early calls fit)
      seconds_per_wave: 3,                                 // endless: waves claimed ≤ time / this
      max_dps: 2500,                                       // weekly boss: damage claimed ≤ time × this
      daily_max_score: 8000,
      xp_first: 40, xp_first_per_world: 10, xp_replay: 12, xp_per_endless_wave: 3, xp_daily: 30, xp_weekly: 30,
    },
  },

  /**
   * What real life pays. The server pays it (game_claim_habit,
   * game_claim_task); this copy is what the screens and the help sheet say.
   * MIRRORED in game_rivalry_rules with `rivalry` below.
   */
  life: {
    habit_gold: 50,                       // each habit ticked today, once a day
    task_gold: 15,                        // each task completed, once
    task_window_minutes: 60,              // ...if it was completed this recently
    tasks_per_day: 10,
    streak_milestones: [3, 7, 14, 30, 60, 100],   // a streak chest at each
    habit_shield_hours: 4,                // every habit done today: a shield, once a day
  },

  /**
   * The rivalry between the profiles: trophies, leagues, seasons, shields,
   * revenge and achievements. MIRRORED in game_rivalry_rules
   * (sql/2026-12-kindlekeep-rivalry.sql): the server decides every trophy,
   * shield and chest from its own copy, and a raid refuses to start if the
   * two differ. Change both together and bump `version`. None of this
   * changes a battle, so BALANCE.version (replays) stays put.
   */
  rivalry: {
    version: 2,

    /**
     * Only the last few finished raids keep their recording (the keep's
     * snapshot, the deck, what fell): the rest are trimmed when a raid
     * finishes, to keep the database small. Their results stay.
     */
    replays_kept: 3,

    trophies: {
      win: [0, 10, 16, 24],          // gained by stars (index 0 is a failed attack)
      per_100_above: 4,              // + this per 100 trophies the defender has over the attacker (− below)
      bonus_cap: 12,                 // that bonus is at most ± this
      min_gain: 2,                   // a won raid always gains at least this
      defender_loss_percent: 60,     // a defender who loses gives up this share of the attacker's gain
      fail_loss: 5,                  // a failed attack (0 stars) costs the attacker this
      defend_gain: 3,                // and pays the defender this
    },

    /** By trophies, lowest first. A league starts at `min`. */
    leagues: [
      { key: 'bronze', name: 'Bronze', min: 0 },
      { key: 'silver', name: 'Silver', min: 100 },
      { key: 'gold', name: 'Gold', min: 300 },
      { key: 'crystal', name: 'Crystal', min: 600 },
      { key: 'legend', name: 'Legend', min: 1000 },
    ],

    /** A season is one calendar month in this timezone. */
    season: {
      timezone: 'Africa/Casablanca',
      reset_above: 300,              // at the end, trophies above this...
      keep_percent: 50,              // ...keep this share of what's above it
      chests: {
        bronze: { gold: 100, gems: 2, rarity: 'common', cards: 6 },
        silver: { gold: 200, gems: 4, rarity: 'rare', cards: 3 },
        gold: { gold: 350, gems: 8, rarity: 'rare', cards: 5 },
        crystal: { gold: 550, gems: 14, rarity: 'epic', cards: 2 },
        legend: { gold: 800, gems: 25, rarity: 'legendary', cards: 1 },
      },
    },

    shields: {
      hours_by_stars: [0, 4, 8, 12], // after a raid on you, by its stars
      max_hours: 24,                 // a shield never runs longer than this from now
      warn_minutes: 60,              // "Your shield ends in 1h"
    },

    revenge: {
      hours: 24,                     // how long after a raid on you
      min_stars: 2,                  // a revenge this good takes back what they stole...
      bonus_percent: 25,             // ...plus this much
    },

    notifications: { keep_days: 30 },

    /**
     * Each pays a chest once, claimed from the Rivalry sheet. `metric` is
     * one the server counts (game__metrics); unlocked at `goal`.
     */
    achievements: [
      { key: 'first_win', name: 'First blood', blurb: 'Win a raid.', metric: 'raid_wins', goal: 1, gold: 60, gems: 2, rarity: 'common', cards: 5 },
      { key: 'three_star', name: 'First 3-star raid', blurb: 'Flatten a whole keep.', metric: 'three_stars', goal: 1, gold: 120, gems: 5, rarity: 'rare', cards: 2 },
      { key: 'raids_25', name: 'Warlord', blurb: 'Win 25 raids.', metric: 'raid_wins', goal: 25, gold: 300, gems: 10, rarity: 'epic', cards: 1 },
      { key: 'revenge_1', name: 'An eye for an eye', blurb: 'Take revenge with 2 stars or more.', metric: 'revenges', goal: 1, gold: 80, gems: 3, rarity: 'common', cards: 6 },
      { key: 'revenge_10', name: 'Ten revenges', blurb: 'Take revenge ten times.', metric: 'revenges', goal: 10, gold: 300, gems: 12, rarity: 'epic', cards: 1 },
      { key: 'thief', name: 'Master thief', blurb: 'Steal 5,000 gold in all.', metric: 'gold_stolen', goal: 5000, gold: 250, gems: 8, rarity: 'rare', cards: 3 },
      { key: 'held_5', name: 'The keep held', blurb: 'Fight off five raids.', metric: 'defenses_held', goal: 5, gold: 150, gems: 5, rarity: 'rare', cards: 2 },
      { key: 'league_gold', name: 'Gold league', blurb: 'Reach the Gold league.', metric: 'peak_trophies', goal: 300, gold: 200, gems: 8, rarity: 'rare', cards: 3 },
      { key: 'league_legend', name: 'Legend league', blurb: 'Reach the Legend league.', metric: 'peak_trophies', goal: 1000, gold: 600, gems: 30, rarity: 'legendary', cards: 1 },
      { key: 'streak_30', name: '30-day habit streak', blurb: 'Tick a habit 30 days in a row.', metric: 'habit_streak', goal: 30, gold: 400, gems: 15, rarity: 'epic', cards: 2 },
      { key: 'world_1', name: 'Green Valley freed', blurb: 'Win the first 20 levels.', metric: 'levels_won', goal: 20, gold: 150, gems: 5, rarity: 'rare', cards: 2 },
      { key: 'level_100', name: 'Level 100', blurb: 'Win all 100 campaign levels.', metric: 'levels_won', goal: 100, gold: 600, gems: 25, rarity: 'legendary', cards: 1 },
      { key: 'prestige_1', name: 'Prestige 1', blurb: 'Start the campaign again one tier up.', metric: 'prestige', goal: 1, gold: 500, gems: 20, rarity: 'epic', cards: 3 },
      { key: 'endless_30', name: 'Thirty waves', blurb: 'Survive 30 waves of Endless.', metric: 'endless_best', goal: 30, gold: 200, gems: 8, rarity: 'rare', cards: 3 },
      { key: 'daily_7', name: 'Map of the week', blurb: 'Win the Daily map seven times.', metric: 'daily_wins', goal: 7, gold: 150, gems: 6, rarity: 'rare', cards: 2 },
      { key: 'weekly_boss', name: 'World-Eater slain', blurb: 'Win a week against the Weekly boss.', metric: 'weekly_wins', goal: 1, gold: 200, gems: 8, rarity: 'epic', cards: 1 },
      { key: 'season_1', name: 'First season', blurb: 'See a season through to the end.', metric: 'seasons', goal: 1, gold: 100, gems: 5, rarity: 'common', cards: 8 },
    ],

    /** Lets game_season_check take a fake "now". Only ever true on a test database. */
    allow_fake_time: false,
  },

  /**
   * The living village round the keep (js/keep-life.js): only looks, so
   * nothing here is mirrored on the server. Times in seconds, distances in
   * world pixels (a tile is 32 across) unless named otherwise.
   */
  /**
   * The land: a 32 × 32 plot. The middle 20 × 20 is open from the start;
   * the rest is covered by 2 × 2 obstacles (bushes, groves, pines, rocks,
   * boulders, stumps) in three rings round it, nearest first. Clearing one
   * costs gold, by its kind and ring, and opens its tiles for building; a
   * ring can only be cleared once the town hall reaches its level. A road
   * stays open through the south of the plot, `road.x` to `road.x + road.w`
   * tiles across, so the village can come and go.
   * MIRRORED in game_land_rules (sql/2026-12-kindlekeep-village.sql): the
   * server charges from its copy, so change both together and bump `version`.
   */
  land: {
    version: 1,
    grid: LAND_GRID,
    open: 20,
    obstacle: 2,
    road: { x: 14, w: 4 },
    rings: [{ town_hall: 1 }, { town_hall: 2 }, { town_hall: 4 }],
    kinds: {
      bush: { name: 'Bramble thicket', cost: [40, 90, 180], weight: 3 },
      grove: { name: 'Oak grove', cost: [80, 160, 320], weight: 3 },
      pines: { name: 'Stand of pines', cost: [90, 180, 360], weight: 2 },
      rocks: { name: 'Mossy rocks', cost: [120, 240, 480], weight: 2 },
      boulder: { name: 'Great boulder', cost: [200, 400, 800], weight: 1 },
      stump: { name: 'Old stump and logs', cost: [50, 110, 220], weight: 1 },
    },
  },

  /**
   * The keep's own economy, checked by the server: the builders (two to start,
   * a third and a fourth hired with gems at a builder's hut) and the
   * blacksmith's discount on every upgrade (% off the gold, by its level).
   * MIRRORED in game_keep_rules (sql/2026-12-kindlekeep-village.sql):
   * change both together and bump `version`.
   */
  keep: {
    version: 4,
    builders: { start: 2, max: 4, gems: [60, 150] },
    blacksmith: { discount: [5, 6, 7, 8, 10] },
    /**
     * How many live in the village: a day with every habit done brings one
     * more (up to the room: base + perTownHall a town hall level + each
     * house's), a day with none done sends one away (never below `min`).
     * Settled by game_village, a finished day at a time.
     */
    villagers: { start: 8, min: 4, base: 8, perTownHall: 2 },
    /**
     * Happiness, 0–100: the streak (full at `streakFull` days), today's
     * habits done, a bakery, a tavern, and decorations (`decor` each, up to
     * `decorMax`; a fountain counts `fountain`). From `happy` the mines pay
     * `mineBonus`% more when collected; under `unhappy` the sky greys over.
     */
    happiness: {
      streak: 25, streakFull: 14, habits: 30, noHabits: 15, bakery: 10, tavern: 10,
      decor: 3, fountain: 9, decorMax: 25, decorTypes: ['flowerbed', 'lantern', 'bench', 'tree', 'banner', 'fountain'],
      happy: 70, unhappy: 30, mineBonus: 10,
    },
    /** Built free, once, when the habit linked to it reaches a `streak`-day streak of its own. */
    habitBuildings: { streak: 7, kinds: ['library', 'training', 'mosque', 'scribe'] },
    /**
     * A travelling merchant at the market on `chance` of days (the same days
     * for everyone): `items` heroes' cards, `cards` of each for `price`
     * gold by rarity, each once a day.
     */
    merchant: {
      chance: 0.35, items: 3,
      price: { common: 250, rare: 700, epic: 1800, legendary: 4500 },
      cards: { common: 6, rare: 4, epic: 2, legendary: 1 },
    },
  },

  village: {
    villagers: {
      base: 8, perTownHall: 2, max: 24,   // 8 at town hall 1, 2 more a level, and each house's room on top; 24 at the most
      lowShare: 0.5, lowMin: 4,          // Graphics Low: half of them, never fewer than 4
      size: 30, kidSize: 24,             // drawn height (an adult's; a kid's look is shorter again)
      speed: 24, fleeSpeed: 2.1, sleepySpeed: 0.6,   // px a second; multipliers
    },
    /** Stone paths: a step costs `onPath` instead of `step` when planning a walk, and is walked `speed` times as fast. */
    paths: { step: 10, onPath: 5, speed: 1.35, wall: 90 },   // wall: climbing over one, so a walled keep is never cut off
    /** Who does what, in the order villagers are handed out. */
    roles: ['smith', 'farmer', 'miner', 'builder', 'baker', 'kid', 'kid', 'villager', 'miner', 'villager', 'builder', 'villager', 'villager', 'miner', 'villager',
      'merchant', 'builder', 'kid', 'villager', 'miner', 'baker', 'villager', 'farmer', 'villager'],
    /** The keep's real guards walk about too, by their posts: up to this many (fewer on Low). */
    guards: { shown: 7, lowShown: 3 },
    /**
     * Nobody stands inside anybody else: two people closer than `radius`
     * tiles are pushed apart (an offset that eases in at `push` a second and
     * back out at `relax` once there's room), so a crowd spreads out.
     */
    avoid: { radius: 0.5, push: 8, relax: 1.5 },
    work: {
      dig: 3, unload: 2,                 // miners: at the mine, at the vault
      hammer: [4, 9], idle: [2, 6], farm: [5, 10], salute: 1.6, forge: [5, 12], bake: [6, 12],
      stroll: [1, 2.5],                  // in the day, a villager's pause before walking on (a livelier village)
    },
    // Morocco time: villagers home, guards with torches. strength: how dark the
    // 3D night gets, 0 (as bright as noon) to 1; 0.4 keeps the village at about
    // 75% of its daytime brightness, a bright moonlit night (keep-3d.js setTime).
    night: { from: 21, to: 6, strength: 0.4 },
    evening: { from: 18.5, share: 0.6 },
    /**
     * The day, in Morocco hours: out of the houses and a stretch at sunrise,
     * lunch together in the square at noon, home at sunset (all but the
     * tavern's crowd), and z's over the houses at night.
     */
    routine: { sunrise: [6, 7.5], lunch: [12, 13.25], sunset: 20, stretch: 2.4, zzzEvery: 1.1 },  // from then until night, this share of the village heads to the tavern (if there is one)
    market: { share: 0.3, friday: 0.75 }, // of a wander, the chance it's to the market; on Fridays (market day) far more
    heroes: { shown: 3, size: 34 },       // heroes waiting outside the hero hall (the home defender as well)
    /**
     * The mosque lights up for `glowMinutes` from each prayer time (Morocco
     * time, 'HH:MM'). Prayer times move through the year: edit these to
     * match the season. Villagers walk over for a moment then too.
     */
    /** New animals in the village as the streak grows (days). */
    pets: { dog: 7, goat: 14, horse: 30 },
    /** A guest from the other keep wanders over on `chance` of days, for `stay` seconds. */
    guest: { chance: 0.4, stay: 70 },
    /**
     * Passers-by: in the day, travellers walk in from the road, stop at a few
     * places (the market, the tavern, the bakery, the town hall) and go on
     * their way. Not villagers: they don't count toward the headcount, so the
     * habits still decide who lives here. At most `count` at once (`lowCount`
     * on Graphics Low), one more every `every` seconds, `stops` stops each.
     */
    passersby: { count: 3, lowCount: 1, every: [7, 14], stops: [2, 4] },
    /** Rain: this share of the village heads home; the rest open umbrellas and hurry. Wind makes the trees sway harder. */
    rain: { homeShare: 0.35, hurry: 1.3, wind: 2.2, snowWind: 1.5 },
    prayer: { times: ['06:50', '13:25', '16:00', '18:20', '19:45'], glowMinutes: 25 },
    /** Personalities that change what a villager does: a lazy one naps now and then, a chatty one talks to itself. */
    personality: { napChance: 0.25, napSeconds: [6, 12], chattyEvery: 14 },
    /**
     * Rio and Leah, the two cats: they live in the keep of any profile named
     * here (any case), and of the owner's profile (can_clear_chats), and are
     * there when anyone scouts it. Speeds in px a second.
     */
    cats: {
      owners: ['topsy', 'mohamed'],
      list: [
        { key: 'rio', name: 'Rio', coat: 'black', eyes: 'green' },
        { key: 'leah', name: 'Leah', coat: 'calico', eyes: 'amber' },
      ],
      // speeds: a walk, a trot (a long way, a butterfly), a run (into the hall in a raid)
      walk: 12, trot: 26, run: 48, trotFrom: 12, size: 1.35, nap: [8, 16], sit: [4, 9], chase: [5, 9], chaseRadius: 0.9,
      groom: [3, 6], groomShare: 0.45, stretch: 1.8,
      avoid: 0.32,                       // tiles: how close a cat lets anyone come (it gives way to people)
      // What a cat may jump onto, and how high it stands there (tiles): walls and low things.
      // Anything else is walked round.
      // A wall's height is its look's (WALL in keep-buildings3d.js): wood (levels 1-2), stone (3+), and
      // higher on a post (where the run isn't straight through).
      perch: { wall: { wood: 1.2, stone: 1.0, woodPost: 1.5, stonePost: 1.32 }, bench: 0.26, flowerbed: 0.13 },
      // A jump: a crouch, then the leap (air[0] + air[1] × √height), a soft landing. cost: what a
      // jump counts for when planning a walk (a step is 10), so a short way round still wins.
      // Things no higher than overMax are cleared in one leap; higher ones are jumped onto, then off.
      jump: { cost: 26, crouch: 0.24, land: 0.2, air: [0.22, 0.26], clear: 0.14, overMax: 0.5 },
    },
    sleepy: { homeShare: 0.4, yawnEvery: 8 },   // no habit done yet today
    reactions: {
      bellEvery: 1.6,                    // the warning bell while a raid is on
      emergeStagger: 0.5,                // villagers coming back out, one by one
      repair: 120,                       // after a raid that got a star: repairing and sweeping
      celebrate: 12,                     // after the keep held: cheering and confetti
      confettiEvery: 0.12,
    },
    festival: { lanterns: 9, noteEvery: 0.6 },   // every habit done today
    statueTiers: [1, 7, 30, 100],        // a statue from a 1-day streak; grander at 7, 30, 100
    flame: { min: 0.45, max: 1.8, fullAt: 60 },   // the town hall's streak flame, by streak days
    chickens: 3,
    bubbleSeconds: 3.4,                  // a villager's speech bubble
    poke: { spin: 2.2, squash: 0.45, bell: 2.4 },   // a tapped building: mine wheel, bounce, bell
    particles: { high: 110, low: 36 },   // dust, sparks, confetti, notes, hearts, z's
    weather: {
      slotHours: 3,                      // the weather changes every 3 hours
      rain: 0.3, snow: 0.55,             // chance of a weather change; in winter, the share of that which is snow (it never rains: the rest stays clear)
      snowMonths: [11, 0, 1],            // December, January, February (0-based)
      drops: 90, flakes: 70, puddles: 8, // particles drawn (none on Low)
    },
    /**
     * Decorations by date (Morocco time, inclusive). Islamic dates follow the
     * moon, so these are the expected days: move them when the dates are
     * announced. `anniversary` is 'MM-DD' each year, or null for none.
     */
    events: [
      { key: 'ramadan', name: 'Ramadan', from: '2026-02-18', to: '2026-03-19' },
      { key: 'eid', name: 'Eid al-Fitr', from: '2026-03-20', to: '2026-03-22' },
      { key: 'eid', name: 'Eid al-Adha', from: '2026-05-27', to: '2026-05-29' },
      { key: 'ramadan', name: 'Ramadan', from: '2027-02-08', to: '2027-03-09' },
      { key: 'eid', name: 'Eid al-Fitr', from: '2027-03-10', to: '2027-03-12' },
      { key: 'eid', name: 'Eid al-Adha', from: '2027-05-16', to: '2027-05-18' },
      { key: 'ramadan', name: 'Ramadan', from: '2028-01-28', to: '2028-02-25' },
      { key: 'eid', name: 'Eid al-Fitr', from: '2028-02-26', to: '2028-02-28' },
      { key: 'eid', name: 'Eid al-Adha', from: '2028-05-05', to: '2028-05-07' },
    ],
    anniversary: null,
    timezone: 'Africa/Casablanca',
  },

  /**
   * Wild lands: computer villages to raid as often as you like (no raid
   * tickets), laid out from a seed by js/keep-wild.js. Every raid pays hero
   * XP and cards; gold only up to `goldPerDay` a day across them all, so
   * habits stay the main way to earn. No trophies, no shields. MIRRORED whole
   * in game_wild_rules (wildRules()): the server works out each village's
   * power and seed, checks the camp a raid is fought on against `tiers`,
   * and pays. Change both together and bump `version`.
   *
   * A village's power: the attacker's (perTownHall a town hall level, one
   * per trophiesPerPoint trophies), plus its tier's `offset`, plus perRank for every time
   * it's been beaten (Bandit camp II, III…); never under `min`. Its
   * buildings' level: floor(power / levelEvery) + the tier's levelBonus,
   * between 1 and 5 (and each type's own top level). How many of each:
   * counts[type] = [base, per 10 power, most]. Walls come from the layout
   * (rings round the core), never more than wallsMax.
   */
  wild: {
    version: 1,
    goldPerDay: 1000,
    power: { perTownHall: 4, trophiesPerPoint: 250, perRank: 2, min: 1 },
    levelEvery: 5,
    wallsMax: 200,
    beatStars: 1,                    // a raid with this many stars beats a village: it rebuilds a rank stronger
    tiers: [
      {
        key: 'bandit', name: 'Bandit camp', difficulty: 'Easy', offset: -6, levelBonus: 0, style: 'camp', rebuildMinutes: 20,
        counts: { archer: [1, 1, 3], cannon: [0, 1, 2], guardpost: [1, 0, 2], goldmine: [1, 1, 2], vault: [0, 1, 1], house: [2, 1, 4], trap: [0, 1, 2] },
        walls: [6, 4, 22], guardsPerPost: [1, 1, 3], guards: { spearman: 3, archerguard: 1 },
        pay: { gold: [30, 3], gems: 0, xp: [6, 3], cards: [1, 1, 2, 2] },
      },
      {
        key: 'skeleton', name: 'Skeleton outpost', difficulty: 'Fair', offset: -3, levelBonus: 0, style: 'ring', rebuildMinutes: 30,
        counts: { archer: [1, 2, 4], cannon: [0, 2, 3], watchtower: [0, 1, 2], guardpost: [1, 0, 2], tarpit: [0, 1, 1], goldmine: [1, 1, 2], vault: [1, 0, 1], house: [1, 1, 3], trap: [1, 1, 4] },
        walls: [0, 0, 0], guardsPerPost: [1, 1, 4], guards: { spearman: 2, archerguard: 1 },
        pay: { gold: [45, 4], gems: 1, xp: [8, 4], cards: [1, 2, 2, 3] },
      },
      {
        key: 'raider', name: 'Raider fort', difficulty: 'Tough', offset: 0, levelBonus: 0, style: 'fort', rebuildMinutes: 45,
        counts: { archer: [1, 2, 5], cannon: [1, 1, 4], watchtower: [0, 1, 2], crossbow: [0, 1, 2], magetower: [0, 1, 1], guardpost: [1, 0, 3], tarpit: [0, 1, 2], goldmine: [1, 1, 2], vault: [1, 1, 2], house: [1, 1, 3], trap: [1, 2, 5], bombtrap: [0, 1, 2] },
        walls: [0, 0, 0], guardsPerPost: [2, 1, 5], guards: { spearman: 2, archerguard: 1, knightguard: 1 },
        pay: { gold: [60, 5], gems: 1, xp: [10, 5], cards: [1, 2, 3, 4] },
      },
      {
        key: 'bone', name: 'Bone keep', difficulty: 'Hard', offset: 2, levelBonus: 0, style: 'keep', rebuildMinutes: 60,
        counts: { archer: [2, 2, 6], cannon: [1, 2, 5], watchtower: [0, 1, 3], crossbow: [0, 1, 2], magetower: [0, 1, 2], guardpost: [1, 1, 3], tarpit: [0, 1, 2], goldmine: [1, 1, 3], vault: [1, 1, 2], house: [1, 1, 3], trap: [2, 2, 6], bombtrap: [0, 1, 3] },
        walls: [0, 0, 0], guardsPerPost: [2, 1, 6], guards: { spearman: 1, archerguard: 1, knightguard: 1 },
        pay: { gold: [80, 6], gems: 2, xp: [14, 6], cards: [2, 3, 4, 5] },
      },
      {
        key: 'citadel', name: 'Dark citadel', difficulty: 'Very hard', offset: 5, levelBonus: 0, style: 'citadel', rebuildMinutes: 90,
        counts: { archer: [2, 2, 7], cannon: [2, 2, 6], watchtower: [1, 1, 3], crossbow: [0, 1, 3], magetower: [0, 1, 3], guardpost: [1, 1, 4], tarpit: [1, 1, 3], goldmine: [2, 1, 3], vault: [2, 1, 3], house: [1, 1, 5], trap: [3, 2, 8], bombtrap: [1, 1, 4] },
        walls: [0, 0, 0], guardsPerPost: [3, 1, 7], guards: { spearman: 1, archerguard: 1, knightguard: 2 },
        pay: { gold: [100, 8], gems: 3, xp: [18, 8], cards: [2, 4, 5, 6] },
      },
    ],
    /**
     * The Warlord: a stronghold far stronger than everything else, a new
     * one every week (the profile's own Monday), with a boss kept home to
     * defend it. Beaten once, it's done until next week.
     */
    warlord: {
      key: 'warlord', difficulty: 'Brutal', offset: 10, levelBonus: 1, style: 'citadel',
      counts: { archer: [3, 2, 8], cannon: [2, 2, 7], watchtower: [1, 1, 3], crossbow: [1, 1, 4], magetower: [1, 1, 3], guardpost: [2, 1, 4], tarpit: [1, 1, 3], goldmine: [2, 1, 3], vault: [2, 1, 3], house: [1, 1, 6], trap: [4, 2, 9], bombtrap: [2, 1, 5] },
      walls: [0, 0, 0], guardsPerPost: [3, 1, 7], guards: { archerguard: 1, knightguard: 2 },
      pay: { gold: [200, 10], gems: 10, xp: [30, 15], cards: [4, 6, 8, 10] },
      // by week, round and round: who holds it and the boss kept home (level 5)
      lords: [
        { name: 'Grimjaw’s stronghold', boss: 'stonegolem' },
        { name: 'Ashfang hold', boss: 'necromancer' },
        { name: 'The Hollow throne', boss: 'paladin' },
        { name: 'The Pale gate', boss: 'frostwitch' },
        { name: 'Ironmaw bastion', boss: 'golem' },
        { name: 'Gorrak’s war camp', boss: 'berserker' },
      ],
      bossLevel: 5,
    },
  },
};

/** Wild lands' rules as the server stores them (game_wild_rules): all of BALANCE.wild. */
export function wildRules(b = BALANCE) {
  return b.wild;
}

/** True when the server's Wild lands rules are this app's. */
export function wildRulesMatch(server, local = wildRules()) {
  return Boolean(server) && deepStable(server) === deepStable(local);
}

/* --------------------------------------------------------------- helpers -- */

/** Buildings that shoot (the town hall too). */
export const DEFENSES = new Set(['townhall', 'archer', 'cannon', 'magetower', 'crossbow', 'watchtower']);
/** Hidden until they go off. */
export const TRAPS = new Set(['trap', 'bombtrap']);
/** Nothing walks into these and nothing knocks them down: traps and the tar pit. */
export const PASSIVE = new Set(['trap', 'bombtrap', 'tarpit']);
/** What the destruction % counts: everything but walls, traps and the tar pit. */
export const countsToward = (type) => type !== 'wall' && !PASSIVE.has(type);

/** growth^(level-1) by repeated multiplication: the same on every engine. */
export function levelFactor(level = 1, growth = 1.1) {
  let k = 1;
  for (let i = 1; i < level; i += 1) k *= growth;
  return k;
}

/** How much a hero grows a level in a raid (BALANCE.battle.levelGrowth). */
export const raidGrowth = (balance = BALANCE) => balance.battle.levelGrowth ?? 1.1;

/**
 * A troop's stats at a level, rounded the way the battle uses them. Raids
 * pass `raidGrowth()`; the campaign keeps the default 10% a level.
 */
export function troopAt(key, level = 1, balance = BALANCE, growth = 1.1) {
  const t = balance.troops[key];
  if (!t) return null;
  const k = levelFactor(level, growth);
  return {
    ...t,
    health: Math.round(t.health * k),
    damage: t.damage ? Math.round(t.damage * k) : 0,
    heal: t.heal ? Math.round(t.heal * k) : 0,
  };
}

/** A building's combat stats at a level. */
export function buildingAt(type, level = 1, balance = BALANCE) {
  const b = balance.buildings[type];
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
    airRange: b.airRange ?? 0,
    prefersAir: Boolean(b.prefersAir),
    slow: b.slow ? b.slow[Math.min(i, b.slow.length - 1)] : 1,
  };
}

/** A hero's raid special at its level: damage and healing grow like its troops. */
export function abilityAt(key, level = 1, balance = BALANCE) {
  const a = balance.abilities[key];
  if (!a) return null;
  const k = levelFactor(level, raidGrowth(balance));
  return {
    ...a,
    damage: a.damage ? Math.round(a.damage * k) : 0,
    wallDamage: a.wallDamage ? Math.round(a.wallDamage * k) : 0,
    heal: a.heal ? Math.round(a.heal * k) : 0,
    burn: a.burn ? { ...a.burn, dps: Math.round(a.burn.dps * k) } : null,
    rage: a.rage ?? null,
  };
}

/** Seconds before a hero's special can be used again. */
export function abilityCooldown(key, balance = BALANCE) {
  const a = balance.abilities[key];
  return a ? Math.max(8, a.cooldown ?? a.charge) : 0;
}

/** What an attacker of this town hall may bring to a raid: { spells: { key: n }, siege: { key: n } }. */
export function toolsFor(th = 1, balance = BALANCE) {
  const i = Math.max(0, Math.min(4, (th ?? 1) - 1));
  const pick = (table) => Object.fromEntries(Object.entries(table).map(([k, v]) => [k, v.perRaid[i] ?? 0]).filter(([, n]) => n > 0));
  return { spells: pick(balance.spells), siege: pick(balance.siege) };
}

/** A guard's fighting stats (kind: spearman, archerguard, knightguard). */
export function guardAt(kind, balance = BALANCE) {
  return balance.guards.kinds[kind] ?? null;
}

/** Wood, stone or iron, by a wall's level. */
export function wallMaterial(level = 1) {
  return level >= 5 ? 'iron' : level >= 3 ? 'stone' : 'wood';
}

/**
 * The subset the server checks, in the server's units (energy ×1000 so the
 * sums are whole numbers on both sides). Compared with game_battle_rules.
 */
export function serverRules(b = BALANCE) {
  const tps = b.battle.ticksPerSecond;
  const D = b.battle.duration;
  return {
    version: b.version,
    ticks_per_second: tps,
    // a raid's length, by the village (raidSeconds; the server's game__raid_seconds)
    duration: { min: D.min, max: D.max, step: D.step, per_town_hall: D.perTownHall, per_building: D.perBuilding, free_buildings: D.freeBuildings },
    energy_start: b.battle.energyStart * 1000,
    energy_max: b.battle.energyMax * 1000,
    energy_regen_per_tick: Math.round((b.battle.energyPerSecond * 1000) / tps),
    // the last minute refills faster: from `last_minute` seconds before the end, this much a tick
    last_minute: b.battle.lastMinute.seconds,
    energy_boost_regen_per_tick: Math.round((b.battle.lastMinute.energyPerSecond * 1000) / tps),
    hand_size: b.battle.handSize,
    deck_max: b.battle.deckMax,
    plot: b.battle.plot,
    margin: b.battle.margin,
    no_drop: b.battle.noDrop,
    star_percent: b.battle.starPercent,
    level_growth: b.battle.levelGrowth,
    tickets: { base: b.tickets.base, per_habit: b.tickets.perHabit, all_habits: b.tickets.allHabits, max_per_day: b.tickets.maxPerDay },
    attack_minutes: b.loot.attackMinutes,
    vault_loot_percent: b.loot.vaultPercent,
    mine_loot_percent: b.loot.minePercent,
    defender_floor: b.loot.defenderFloor,
    energy: Object.fromEntries(Object.entries(b.troops)
      .filter(([, t]) => t.energy > 0)
      .map(([k, t]) => [k, t.energy * 1000])),
    // Ticks from a hero's first drop until its special may be used.
    charge: Object.fromEntries(Object.entries(b.abilities)
      .map(([k, a]) => [k, Math.round(a.charge * tps)])),
    // ...and from one use to the next
    cooldown: Object.fromEntries(Object.keys(b.abilities).map((k) => [k, Math.round(abilityCooldown(k, b) * tps)])),
    // spells and siege: how many a raid, by the attacker's town hall (index 0 = town hall 1); siege energy ×1000
    spells: Object.fromEntries(Object.entries(b.spells).map(([k, v]) => [k, { per_raid: v.perRaid }])),
    siege: Object.fromEntries(Object.entries(b.siege).map(([k, v]) => [k, { per_raid: v.perRaid, energy: v.energy * 1000 }])),
    charge_cooldown: b.charge.cooldown * tps,
  };
}

/**
 * How long a raid on this layout lasts, in seconds: the town hall's level
 * and how many buildings count toward the %, between the duration's min and
 * max, rounded down to its step. Whole numbers only, so the server's
 * game__raid_seconds gets the same answer.
 */
export function raidSeconds(layout, b = BALANCE) {
  const D = b.battle.duration;
  let th = 1;
  let n = 0;
  for (const r of layout ?? []) {
    if (r.type === 'townhall') th = Math.max(th, r.level ?? 1);
    if (countsToward(r.type)) n += 1;
  }
  const raw = D.min + D.perTownHall * (th - 1) + D.perBuilding * Math.max(0, n - D.freeBuildings);
  return Math.max(D.min, Math.min(D.max, Math.floor(raw / D.step) * D.step));
}

/** The rules for one raid: serverRules with its length, and when its last minute starts (ticks). */
export function battleRules(rules, seconds) {
  const tps = rules.ticks_per_second;
  return { ...rules, battle_seconds: seconds, energy_boost_from: Math.max(0, seconds - rules.last_minute) * tps };
}

/** "4:30" */
export function clockText(seconds) {
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
}

/** True when the server's row says exactly what this app was built with. */
export function rulesMatch(server, local = serverRules()) {
  return Boolean(server) && deepStable(server) === deepStable(local);
}

/** Older than the app: the new migration hasn't been run yet. */
export function rulesBehind(server, local = serverRules()) {
  return Boolean(server) && Number(server.version) < Number(local.version);
}

/** The campaign rewards as the server stores them: compared with game_campaign_rules. */
export function campaignRules(b = BALANCE) {
  return b.campaign.rewards;
}

/** True when the server's campaign rules are the ones this app was built with. */
export function campaignRulesMatch(server, local = campaignRules()) {
  const stable = (o) => JSON.stringify(Object.keys(o ?? {}).sort().map((k) => [k, o[k]]));
  return stable(server) === stable(local);
}

/** The keep's economy, as game_keep_rules stores it. */
export function keepRulesMatch(server, local = BALANCE.keep) {
  return Boolean(server) && deepStable(server) === deepStable(local);
}

/** % off an upgrade's gold with a blacksmith of this level (0 without one). */
export function smithDiscount(level = 0) {
  if (!level) return 0;
  const d = BALANCE.keep.blacksmith.discount;
  return d[Math.min(level, d.length) - 1];
}

/** An upgrade's gold after the blacksmith's discount, rounded the server's way. */
export function upgradeCost(cost, smithLevel = 0) {
  return Math.floor((cost * (100 - smithDiscount(smithLevel))) / 100);
}

/** The land, as game_land_rules stores it. */
export function landRules(b = BALANCE) {
  return b.land;
}

/** True when the server's land rules are this app's. */
export function landRulesMatch(server, local = landRules()) {
  return Boolean(server) && deepStable(server) === deepStable(local);
}

/** What clearing an obstacle costs, and the town hall its ring needs. */
export function clearCost(kind, ring) {
  const k = BALANCE.land.kinds[kind];
  const r = Math.max(1, Math.min(ring, BALANCE.land.rings.length));
  return { cost: k ? k.cost[r - 1] : 0, townHall: BALANCE.land.rings[r - 1].town_hall, name: k?.name ?? 'Overgrowth' };
}

/** Real life and the rivalry, as game_rivalry_rules stores them. */
export function rivalryRules(b = BALANCE) {
  return { version: b.rivalry.version, life: b.life, rivalry: b.rivalry };
}

/* Key order never matters (jsonb sorts keys its own way); array order does. */
function deepStable(v) {
  if (Array.isArray(v)) return `[${v.map(deepStable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${deepStable(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

/**
 * True when the server's rivalry rules are this app's. allow_fake_time is
 * left out: a test database turns it on without the app being different.
 */
export function rivalryRulesMatch(server, local = rivalryRules()) {
  if (!server) return false;
  const strip = (o) => ({ ...o, rivalry: { ...o.rivalry, allow_fake_time: undefined } });
  return deepStable(strip(server)) === deepStable(strip(local));
}

/* ---------------------------------------------------- leagues and trophies -- */

/** The league a trophy count is in. */
export function leagueOf(trophies = 0) {
  const list = BALANCE.rivalry.leagues;
  let found = list[0];
  for (const l of list) if (trophies >= l.min) found = l;
  return found;
}

/** The next league up and how far off it is, or null at the top. */
export function nextLeague(trophies = 0) {
  const next = BALANCE.rivalry.leagues.find((l) => l.min > trophies);
  return next ? { ...next, need: next.min - trophies } : null;
}

/**
 * What a raid would do to trophies: the server's rule, worked out ahead for
 * the scout bar. The server decides the real numbers.
 */
export function trophyPreview(attacker = 0, defender = 0, stars = 3) {
  const T = BALANCE.rivalry.trophies;
  if (stars < 1) return { gain: -T.fail_loss, loss: -T.defend_gain };
  const raw = Math.round(((defender - attacker) * T.per_100_above) / 100);
  const bonus = Math.max(-T.bonus_cap, Math.min(T.bonus_cap, raw));
  const gain = Math.max(T.min_gain, T.win[stars] + bonus);
  return { gain, loss: Math.floor((gain * T.defender_loss_percent) / 100) };
}

export function achievementInfo(key) {
  return BALANCE.rivalry.achievements.find((a) => a.key === key) ?? null;
}
