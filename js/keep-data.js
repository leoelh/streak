/**
 * Kindlekeep's catalogue: the characters, the building descriptions, and the
 * small rules the screens need to show what the server will say.
 *
 * Costs, build times, limits and level stats for buildings are NOT here:
 * they live in the database (game_building_* tables) so the client shows
 * exactly the numbers the server enforces. Character battle stats are here
 * because only the battle (round 2) uses them; the server only needs to
 * know each character's rarity (game_character_types), and the keys below
 * must match those rows.
 *
 * Shared by the Kindlekeep page, the base scene and the chest screen, so it
 * imports nothing.
 */

export const GAME_NAME = 'Kindlekeep';
export const GRID = 20;
export const BUILDERS = 2;
export const MILESTONES = [3, 7, 14, 30, 60, 100];
export const HABIT_GOLD = 50;
export const TASK_GOLD = 15;

export const RARITIES = {
  common: { label: 'Common', token: '--rarity-common', rank: 0 },
  rare: { label: 'Rare', token: '--rarity-rare', rank: 1 },
  epic: { label: 'Epic', token: '--rarity-epic', rank: 2 },
  legendary: { label: 'Legendary', token: '--rarity-legendary', rank: 3 },
};

/**
 * Ten characters to start. Stats are at level 1; every level adds 10% to
 * health and damage (statsAt). Units: health and damage in points, hit speed
 * in seconds between hits, speed and range in tiles (per second), energy is
 * the card's cost from the 10-point energy bar in a raid.
 * targets: 'ground' | 'air-ground' | 'buildings' — what it will attack.
 */
export const CHARACTERS = [
  {
    key: 'knight', name: 'Ember Knight', rarity: 'common', role: 'Frontline fighter',
    blurb: 'Steady, armoured and first through the gate. Holds the line while the others work.',
    health: 640, damage: 72, hitSpeed: 1.1, speed: 1.0, range: 0.8, energy: 3, targets: 'ground', flying: false,
  },
  {
    key: 'archer', name: 'Reed Archer', rarity: 'common', role: 'Ranged support',
    blurb: 'Shoots from behind the knights. Can hit anything that flies.',
    health: 230, damage: 46, hitSpeed: 1.0, speed: 1.1, range: 5, energy: 3, targets: 'air-ground', flying: false,
  },
  {
    key: 'scout', name: 'Kite Scout', rarity: 'common', role: 'Fast flyer',
    blurb: 'Glides over walls on a paper kite. Fragile, quick, and very hard for cannons to reach.',
    health: 180, damage: 32, hitSpeed: 0.8, speed: 2.0, range: 2, energy: 2, targets: 'ground', flying: true,
  },
  {
    key: 'rogue', name: 'Quickblade', rarity: 'rare', role: 'Assassin',
    blurb: 'Dashes to the nearest defence and takes it apart before anyone notices.',
    health: 320, damage: 125, hitSpeed: 0.9, speed: 1.7, range: 0.8, energy: 3, targets: 'ground', flying: false,
  },
  {
    key: 'bomber', name: 'Fizzbomb', rarity: 'rare', role: 'Splash vs buildings',
    blurb: 'Lobs fizzing bombs over walls. Every building nearby feels it.',
    health: 260, damage: 160, hitSpeed: 1.8, speed: 1.0, range: 3, energy: 4, targets: 'buildings', flying: false,
  },
  {
    key: 'healer', name: 'Lantern Mender', rarity: 'rare', role: 'Healer',
    blurb: 'Her lantern mends whoever stands in its light. Doesn’t fight; keeps everyone else fighting.',
    health: 420, damage: 60, hitSpeed: 1.0, speed: 1.0, range: 3, energy: 4, targets: 'heal', flying: false,
  },
  {
    key: 'giant', name: 'Boulder Giant', rarity: 'epic', role: 'Tank',
    blurb: 'Walks straight at the nearest building and soaks up everything the towers throw at him.',
    health: 2300, damage: 115, hitSpeed: 1.5, speed: 0.7, range: 1, energy: 5, targets: 'buildings', flying: false,
  },
  {
    key: 'wizard', name: 'Storm Wizard', rarity: 'epic', role: 'Area damage',
    blurb: 'Calls down little storms that hit everything in a circle. Keep him behind the tanks.',
    health: 400, damage: 140, hitSpeed: 1.4, speed: 1.0, range: 4.5, energy: 5, targets: 'air-ground', flying: false,
  },
  {
    key: 'ram', name: 'Oakhorn Ram', rarity: 'epic', role: 'Wall breaker',
    blurb: 'A log on wheels with a very hard head. Walls are its favourite thing to hit, twice as hard.',
    health: 1450, damage: 380, hitSpeed: 2.0, speed: 1.3, range: 1, energy: 5, targets: 'buildings', flying: false,
  },
  {
    key: 'golem', name: 'Moss Golem', rarity: 'legendary', role: 'Unstoppable tank',
    blurb: 'An old hill that woke up. Slow, enormous, and when it finally falls it breaks into mosslings.',
    health: 4300, damage: 210, hitSpeed: 2.5, speed: 0.5, range: 1, energy: 8, targets: 'buildings', flying: false,
  },
];

export const MAX_CHARACTER_LEVEL = 5;

export function characterInfo(key) {
  return CHARACTERS.find((c) => c.key === key) ?? null;
}

/** Health and damage grow 10% a level; speed, range and energy don't. */
export function statsAt(character, level = 1) {
  const k = 1.1 ** (Math.max(1, level) - 1);
  return {
    health: Math.round(character.health * k),
    damage: Math.round(character.damage * k),
    hitSpeed: character.hitSpeed,
    speed: character.speed,
    range: character.range,
    energy: character.energy,
  };
}

/** What each building does, in a sentence. Names and numbers come from the database. */
export const BUILDING_INFO = {
  townhall: { blurb: 'The heart of the keep. Its level is the highest any other building can reach, and it stores some gold of its own.', icon: '🏰' },
  goldmine: { blurb: 'Digs up a little gold every hour. Tap it to collect before it fills up.', icon: '⛏️' },
  vault: { blurb: 'Stores gold. More room in the vaults means more gold the mines can fill you up to, and, later, more to defend.', icon: '🔒' },
  archer: { blurb: 'Long range, and the only defence that hits flyers.', icon: '🏹' },
  cannon: { blurb: 'Hits hard, close and on the ground only.', icon: '💣' },
  magetower: { blurb: 'Splash damage: one spell hits a whole group.', icon: '🔮' },
  wall: { blurb: 'Slows raiders down while your towers work. Walls next to each other join up.', icon: '🧱' },
  trap: { blurb: 'Hidden spikes. Nobody scouting your keep can see them.', icon: '⚠️' },
};

/** Building types a scout doesn't get to see. */
export const HIDDEN_FROM_SCOUTS = new Set(['trap']);

/* ------------------------------------------------------------- timings -- */

const ms = (iso) => (iso ? Date.parse(iso) : NaN);

/** True while a build or upgrade is still running. */
export function isBuilding(b, now = Date.now()) {
  return Boolean(b.upgrade_ends_at) && ms(b.upgrade_ends_at) > now;
}

/**
 * The level a building is at right now. The server finishes upgrades lazily
 * (on the next game call), so a finished one may still read as upgrading in
 * the row; this is the same rule the server applies.
 */
export function levelNow(b, now = Date.now()) {
  if (b.upgrade_ends_at && ms(b.upgrade_ends_at) <= now) return b.upgrading_to;
  return b.level;
}

/** 0–1 through the current build, or null when nothing is being built. */
export function buildProgress(b, totalSeconds, now = Date.now()) {
  if (!isBuilding(b, now) || !totalSeconds) return null;
  const left = (ms(b.upgrade_ends_at) - now) / 1000;
  return Math.min(1, Math.max(0, 1 - left / totalSeconds));
}

export function secondsLeft(b, now = Date.now()) {
  return Math.max(0, Math.ceil((ms(b.upgrade_ends_at) - now) / 1000));
}

/** "45s", "12m", "2h 5m", "1d 3h". */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 && m < 10 ? ` ${s % 60}s` : ''}`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`;
  const d = Math.floor(h / 24);
  return `${d}d${h % 24 ? ` ${h % 24}h` : ''}`;
}

/** Gems to finish now — the server's rule: one per started ten minutes. */
export function gemsToFinish(b, now = Date.now()) {
  return Math.max(1, Math.ceil(secondsLeft(b, now) / 600));
}

/** Gold waiting in a mine (same sum the server does when you collect). */
export function mineStock(b, level, now = Date.now()) {
  if (!level || levelNow(b, now) < 1) return 0;
  const since = b.upgrade_ends_at && b.level === 0 ? ms(b.upgrade_ends_at) : ms(b.collected_at);
  const made = Math.floor((level.gold_per_hour * Math.max(0, now - since)) / 3600000);
  return Math.min(level.capacity, made);
}

export const formatNumber = (n) => Math.round(Number(n) || 0).toLocaleString();
