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

import { troopAt, BALANCE, raidGrowth } from './keep-balance.js?v=106';

export const GAME_NAME = 'Kindlekeep';
/** The plot, tiles across and down (BALANCE.land.grid). */
export const GRID = BALANCE.land.grid;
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
 * Eighteen characters: who they are. What they can DO in a raid
 * (health, damage, speed, range, energy) is in BALANCE.troops in
 * keep-balance.js, the one place combat numbers live; statsAt reads it.
 */
export const CHARACTERS = [
  {
    key: 'knight', name: 'Ember Knight', rarity: 'common', role: 'Frontline fighter',
    blurb: 'Steady, armoured and first through the gate. Holds the line while the others work.',
  },
  {
    key: 'archer', name: 'Reed Archer', rarity: 'common', role: 'Ranged support',
    blurb: 'Shoots from behind the knights. Can hit anything that flies.',
  },
  {
    key: 'scout', name: 'Kite Scout', rarity: 'common', role: 'Fast flyer',
    blurb: 'Glides over walls on a paper kite. Fragile, quick, and very hard for cannons to reach.',
  },
  {
    key: 'rogue', name: 'Quickblade', rarity: 'rare', role: 'Assassin',
    blurb: 'Dashes to the nearest defence and takes it apart before anyone notices.',
  },
  {
    key: 'bomber', name: 'Fizzbomb', rarity: 'rare', role: 'Splash vs buildings',
    blurb: 'Lobs fizzing bombs over walls. Every building nearby feels it.',
  },
  {
    key: 'healer', name: 'Lantern Mender', rarity: 'rare', role: 'Healer',
    blurb: 'Her lantern mends whoever stands in its light. Doesn’t fight; keeps everyone else fighting.',
  },
  {
    key: 'giant', name: 'Boulder Giant', rarity: 'epic', role: 'Tank',
    blurb: 'Walks straight at the nearest building and soaks up everything the towers throw at him.',
  },
  {
    key: 'wizard', name: 'Storm Wizard', rarity: 'epic', role: 'Area damage',
    blurb: 'Calls down little storms that hit everything in a circle. Keep him behind the tanks.',
  },
  {
    key: 'ram', name: 'Oakhorn Ram', rarity: 'epic', role: 'Wall breaker',
    blurb: 'A horned brute behind a spiked shield, with a very hard head. Goes for walls first and hits them three times as hard.',
  },
  {
    key: 'golem', name: 'Moss Golem', rarity: 'legendary', role: 'Unstoppable tank',
    blurb: 'An old warrior grown over with moss, fists like boulders. Slow, enormous, and when it finally falls it breaks into mosslings.',
  },
  {
    key: 'wallbreaker', name: 'Wall Breaker', rarity: 'common', role: 'Demolition',
    blurb: 'Little skeleton sappers with a powder bomb in each hand. Run at the wall in the way and blow a hole in it.',
  },
  {
    key: 'shieldmaiden', name: 'Shield Maiden', rarity: 'rare', role: 'Shield tank',
    blurb: 'Plants a great round shield and walks into the arrows, so the troops behind her don’t have to.',
  },
  {
    key: 'monk', name: 'Healer Monk', rarity: 'rare', role: 'Healer',
    blurb: 'Walks with the army humming a slow tune that closes wounds. Never lifts a hand against anyone.',
  },
  {
    key: 'firemage', name: 'Fire Mage', rarity: 'epic', role: 'Fire splash',
    blurb: 'Her fireballs burst over a whole group of buildings and leave the ground burning for a few seconds.',
  },
  {
    key: 'tamer', name: 'Beast Tamer', rarity: 'epic', role: 'Fighter with a wolf',
    blurb: 'Never goes anywhere without her wolf, Bramble, who fights at her side and bites twice as fast.',
  },
  {
    key: 'skyrider', name: 'Sky Rider', rarity: 'epic', role: 'Flying raider',
    blurb: 'Flies a great hawk over every wall. Archer towers love an easy target, so she takes extra from them.',
  },
  {
    key: 'frostwitch', name: 'Frost Witch', rarity: 'legendary', role: 'Freezes defences',
    blurb: 'Her bolts frost over whatever they hit, and every so often one freezes a defence solid for three seconds.',
  },
  {
    key: 'stonegolem', name: 'Stone Golem', rarity: 'legendary', role: 'Huge tank',
    blurb: 'A giant of old bone and stone with a skull shield. Very slow, very hard, and it breaks into three stonelings when it falls.',
  },
  {
    key: 'shadow', name: 'Shadow Rogue', rarity: 'rare', role: 'Stealth assassin',
    blurb: 'A hooded skeleton with two blades. Lands unseen, and goes for the defences before they know she’s there.',
  },
  {
    key: 'captain', name: 'Banner Captain', rarity: 'epic', role: 'Leader (aura)',
    blurb: 'A great two-handed sword and a voice that carries: troops near him hit a quarter harder.',
  },
  {
    key: 'necromancer', name: 'Necromancer', rarity: 'epic', role: 'Raises the dead',
    blurb: 'Whoever falls near him, friend or foe, gets up again as a skeleton on his side.',
  },
  {
    key: 'berserker', name: 'Berserker', rarity: 'rare', role: 'Rages when hurt',
    blurb: 'An axe in each hand. Hurt him past half and he only gets faster and angrier.',
  },
  {
    key: 'paladin', name: 'Paladin', rarity: 'legendary', role: 'Holy tank',
    blurb: 'Shield, sword and a quiet light round him that heals everyone close every second.',
  },
  {
    key: 'sniper', name: 'Bone Sniper', rarity: 'rare', role: 'Long-range vs defences',
    blurb: 'A skeleton with a heavy crossbow. Picks defences off from six tiles away, slowly and very hard.',
  },
];

/**
 * How each hero is found (the server enforces it: game_character_types'
 * unlock and unlock_at, the same table). starter: every keep starts with
 * them; streak: the habit streak chest at that many days; townhall: in
 * chests once your town hall reaches that level; campaign: beating that
 * world's boss (level 20); achievement: that achievement's chest; season:
 * a season chest from that league or higher.
 */
export const UNLOCKS = {
  knight: { kind: 'starter' }, archer: { kind: 'starter' }, scout: { kind: 'starter' }, wallbreaker: { kind: 'starter' },
  shieldmaiden: { kind: 'streak', at: 3 }, berserker: { kind: 'streak', at: 7 }, firemage: { kind: 'streak', at: 14 },
  captain: { kind: 'streak', at: 30 }, frostwitch: { kind: 'streak', at: 60 }, paladin: { kind: 'streak', at: 100 },
  rogue: { kind: 'townhall', at: 1 }, healer: { kind: 'townhall', at: 1 }, monk: { kind: 'townhall', at: 1 },
  bomber: { kind: 'townhall', at: 2 }, sniper: { kind: 'townhall', at: 2 }, wizard: { kind: 'townhall', at: 3 }, skyrider: { kind: 'townhall', at: 4 },
  shadow: { kind: 'campaign', at: 1 }, ram: { kind: 'campaign', at: 2 }, tamer: { kind: 'campaign', at: 3 }, giant: { kind: 'campaign', at: 4 }, golem: { kind: 'campaign', at: 5 },
  stonegolem: { kind: 'achievement', key: 'raids_25' },
  necromancer: { kind: 'season', key: 'gold' },
};
const WORLD_NAMES = ['Green Valley', 'Desert Canyon', 'Frozen Peaks', 'Murk Swamp', 'Ember Lands'];

/** How to find a hero, in a few words for a card ("7-day streak"). */
export function unlockShort(key) {
  const u = UNLOCKS[key];
  if (!u) return 'In chests';
  switch (u.kind) {
    case 'starter': return 'Starter';
    case 'streak': return `${u.at}-day streak`;
    case 'townhall': return u.at <= 1 ? 'In chests' : `Town hall ${u.at} chests`;
    case 'campaign': return `World ${u.at} boss`;
    case 'achievement': return BALANCE.rivalry.achievements.find((a) => a.key === u.key)?.name ?? 'Achievement';
    case 'season': return `${u.key[0].toUpperCase()}${u.key.slice(1)} league season`;
    default: return 'In chests';
  }
}

/** How to find a hero, in words ("Reach a 7-day habit streak"). */
export function unlockText(key) {
  const u = UNLOCKS[key];
  if (!u) return 'Found in chests.';
  switch (u.kind) {
    case 'starter': return 'Every keep starts with this hero.';
    case 'streak': return `Reach a ${u.at}-day habit streak: the streak chest brings this hero.`;
    case 'townhall': return u.at <= 1 ? 'Found in chests from the start: tick habits for daily chests.' : `Found in chests once your town hall reaches level ${u.at}.`;
    case 'campaign': return `Beat the boss of ${WORLD_NAMES[u.at - 1]} (world ${u.at}, level 20) in the campaign.`;
    case 'achievement': return `Unlock the “${BALANCE.rivalry.achievements.find((a) => a.key === u.key)?.name ?? u.key}” achievement and open its chest.`;
    case 'season': return `Finish a season in the ${u.key[0].toUpperCase()}${u.key.slice(1)} league or higher and open the season chest.`;
    default: return 'Found in chests.';
  }
}

/** The keep's guards, by kind. Cost, training time and town hall come from game_guard_types. */
export const GUARDS = {
  spearman: { name: 'Spearman', plural: 'Spearmen', blurb: 'Waits by the post, then runs out with a long spear at anything on foot that comes close.', icon: '🔱' },
  archerguard: { name: 'Archer guard', plural: 'Archer guards', blurb: 'Stands on the wall nearest the post and shoots anything in range, flyers too.', icon: '🏹' },
  knightguard: { name: 'Knight guard', plural: 'Knight guards', blurb: 'Plate armour and a big shield: holds a raid up for a long time.', icon: '🛡️' },
};

export const MAX_CHARACTER_LEVEL = 5;

export function characterInfo(key) {
  return CHARACTERS.find((c) => c.key === key) ?? null;
}

/** A hero's raid stats at a level, from BALANCE: health and damage grow BALANCE.battle.levelGrowth a level. */
export function statsAt(character, level = 1) {
  const t = troopAt(character.key, Math.max(1, level), BALANCE, raidGrowth());
  return {
    health: t.health,
    damage: t.damage,
    heal: t.heal,
    count: t.count,
    hitSpeed: t.hitSpeed,
    speed: t.speed,
    range: t.range,
    energy: t.energy,
    flying: Boolean(t.flying),
    targets: TARGETS[t.targets] ?? t.targets,
  };
}

const TARGETS = {
  any: 'Whatever is nearest',
  defenses: 'Defences first',
  walls: 'The wall in the way',
  allies: 'Heals your troops',
};

/** What each building does, in a sentence. Names and numbers come from the database. */
export const BUILDING_INFO = {
  townhall: { blurb: 'The heart of the keep. Its level is the highest any other building can reach, it stores some gold of its own, and it shoots back at raiders.', icon: '🏰' },
  guardpost: { blurb: 'Houses your guards. They wait by it and run out at raiders who come close. Train more here; guards killed in a raid must be trained again.', icon: '⚔️' },
  watchtower: { blurb: 'Watches the sky: shoots flyers first, and reaches them from further away.', icon: '🗼' },
  crossbow: { blurb: 'A heavy crossbow that fires very fast and very far, at troops and flyers alike.', icon: '🎯' },
  bombtrap: { blurb: 'A hidden powder keg. It goes off when raiders step near, hurting everyone on foot in a wide circle.', icon: '💥' },
  tarpit: { blurb: 'A pool of sticky tar. Troops on foot wade through it at half speed while your towers work. Can’t be knocked down.', icon: '🛢️' },
  goldmine: { blurb: 'Digs up a little gold every hour. Tap it to collect before it fills up.', icon: '⛏️' },
  vault: { blurb: 'Stores gold. More room in the vaults means more gold the mines can fill you up to, and more for raiders to aim at.', icon: '🔒' },
  archer: { blurb: 'Long range and quick. Hits flyers as well as troops on foot.', icon: '🏹' },
  cannon: { blurb: 'Hits hard, close and on the ground only.', icon: '💣' },
  magetower: { blurb: 'Splash damage: one spell hits a whole group, flyers included.', icon: '🔮' },
  wall: { blurb: 'Slows raiders down while your towers work. Walls next to each other join up.', icon: '🧱' },
  house: { blurb: 'Villagers live here. Every house makes room for more of them, and more as it grows; they go home at night.', icon: '🏠' },
  bakery: { blurb: 'Bread for the village: smoke from the chimney, a warm oven, and a baker who chats to everyone. Makes the village happier.', icon: '🥖' },
  blacksmith: { blurb: 'A forge and an anvil. The smith takes a share off the gold every upgrade costs, more as it grows.', icon: '⚒️' },
  builderhut: { blurb: 'Where the builders live. Hire a third and a fourth builder here with gems, so more can be built at once.', icon: '🪜' },
  farm: { blurb: 'A field of crops that grow a little every day: sown, sprouting, leafy, then ready to harvest. Farmers tend it.', icon: '🌾' },
  market: { blurb: 'Stalls under striped awnings. Villagers come to shop, and on Fridays the whole village turns out.', icon: '🛒' },
  tavern: { blurb: 'Where the village gathers in the evening: music, songs, warm windows. Makes the village happier.', icon: '🍺' },
  herohall: { blurb: 'Your heroes wait outside it, and the one you keep home lives here. Open it to see and upgrade your heroes.', icon: '🛡️' },
  flowerbed: { blurb: 'A bed of flowers. Decorations make the village happier.', icon: '🌷' },
  lantern: { blurb: 'A lantern on a post that lights up at night. Decorations make the village happier.', icon: '🏮' },
  bench: { blurb: 'Somewhere to sit and watch the keep go by. Decorations make the village happier.', icon: '🪑' },
  tree: { blurb: 'A young tree for shade. Decorations make the village happier.', icon: '🌳' },
  banner: { blurb: 'A banner in your own colour. Decorations make the village happier.', icon: '🚩' },
  fountain: { blurb: 'A stone fountain for the square. It counts for a lot of happiness.', icon: '⛲' },
  library: { blurb: 'Shelves of books behind tall windows; villagers come here to read.', icon: '📚' },
  training: { blurb: 'A sand yard with a straw dummy and a rack of weights; villagers come to lift.', icon: '🏋️' },
  mosque: { blurb: 'A small white mosque with a green dome and a minaret; it lights up at the five prayer times.', icon: '🕌' },
  scribe: { blurb: 'A writing desk under a little awning, a scroll and a quill; a dreamy villager writes here.', icon: '🪶' },
  path: { blurb: 'A stone path. Villagers go out of their way to walk on paths, and walk quicker on them. Draw a line of them between the places they go.', icon: '🪨' },
  trap: { blurb: 'Hidden spikes that hurt every troop on foot nearby. Raiders and scouts can’t see them until one goes off.', icon: '⚠️' },
};

/**
 * The build bar's tabs, in order. A type not listed goes under Village. A
 * tab with nothing in it yet isn't shown.
 */
export const BUILD_CATEGORIES = [
  { key: 'defense', label: 'Defense', icon: '🏹', types: ['archer', 'cannon', 'watchtower', 'crossbow', 'magetower', 'wall', 'trap', 'bombtrap', 'tarpit'] },
  { key: 'resources', label: 'Resources', icon: '⛏️', types: ['goldmine', 'vault'] },
  { key: 'village', label: 'Village', icon: '🏡', types: ['house', 'bakery', 'blacksmith', 'builderhut', 'farm', 'market', 'tavern'] },
  { key: 'army', label: 'Army', icon: '⚔️', types: ['guardpost', 'herohall'] },
  { key: 'decor', label: 'Decor', icon: '🌷', types: ['path', 'flowerbed', 'lantern', 'bench', 'tree', 'banner', 'fountain'] },
  { key: 'habits', label: 'Habits', icon: '🔥', types: ['library', 'training', 'mosque', 'scribe'] },
];

/** Placed in a line: drag from one to draw more along the finger. */
export const PAINTABLE = new Set(['wall', 'path']);

/** Which build tab a type sits under. */
export function categoryOf(type) {
  return BUILD_CATEGORIES.find((c) => c.types.includes(type))?.key ?? 'village';
}

/** Building types a scout doesn't get to see. */
export const HIDDEN_FROM_SCOUTS = new Set(['trap', 'bombtrap']);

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

/**
 * What villagers say when tapped (keep-life.js adds lines about your day:
 * habits left, the streak, a full vault). Short enough for a bubble.
 */
/**
 * The villagers, by their place in the village (the first is the smith, and
 * so on: BALANCE.village.roles), each with a name and a personality. The
 * personality decides what they say and a habit or two (a lazy one naps).
 */
export const VILLAGERS = [
  { name: 'Hollis', personality: 'grumpy' }, { name: 'Clover', personality: 'cheerful' }, { name: 'Barnaby', personality: 'proud' },
  { name: 'Ned', personality: 'lazy' }, { name: 'Poppy', personality: 'chatty' }, { name: 'Pip', personality: 'brave' },
  { name: 'Finch', personality: 'cheerful' }, { name: 'Hazel', personality: 'dreamy' }, { name: 'Tobin', personality: 'lazy' },
  { name: 'Mabel', personality: 'chatty' }, { name: 'Rowan', personality: 'proud' }, { name: 'Wren', personality: 'shy' },
  { name: 'Rufus', personality: 'grumpy' }, { name: 'Tilly', personality: 'cheerful' }, { name: 'Juniper', personality: 'dreamy' },
  { name: 'Bess', personality: 'chatty' }, { name: 'Alder', personality: 'proud' }, { name: 'Ivy', personality: 'brave' },
  { name: 'Otto', personality: 'lazy' }, { name: 'Maple', personality: 'shy' }, { name: 'Basil', personality: 'cheerful' },
  { name: 'Willa', personality: 'chatty' }, { name: 'Fenn', personality: 'dreamy' }, { name: 'Nettle', personality: 'grumpy' },
  { name: 'Bramble', personality: 'cheerful' },
];

/** The keep's guards, by their place at their posts. */
export const GUARD_NAMES = [
  { name: 'Gus', personality: 'lazy' }, { name: 'Edwin', personality: 'proud' }, { name: 'Greta', personality: 'brave' },
  { name: 'Marta', personality: 'proud' }, { name: 'Bruno', personality: 'lazy' }, { name: 'Hilde', personality: 'brave' }, { name: 'Brock', personality: 'grumpy' },
];

/** Passers-by (BALANCE.village.passersby): travellers on the road, and what they say when tapped. */
export const TRAVELLERS = [
  { name: 'Tamsin', personality: 'chatty', line: 'Just passing through. Fine market you have!' },
  { name: 'Odo', personality: 'cheerful', line: 'On my way to the coast. Lovely keep!' },
  { name: 'Ysolde', personality: 'dreamy', line: 'I heard the bread here is the best in the valley.' },
  { name: 'Corwin', personality: 'grumpy', line: 'Long road. Is the tavern open?' },
  { name: 'Mireille', personality: 'shy', line: 'Oh! Just looking, thank you.' },
  { name: 'Bastian', personality: 'proud', line: 'I’ve seen bigger keeps. Not many, mind.' },
];

/** What each personality says, whatever the job. */
export const PERSONALITY_LINES = {
  lazy: ['Five more minutes…', 'Is it lunch yet?', 'I’m resting my eyes, not sleeping.', 'Work? Today?'],
  chatty: ['Did you hear about the miller’s goat?', 'Lovely weather! Well, mostly.', 'Have I told you about my cousin?', 'Guess what I saw at the market!'],
  brave: ['I’m not scared of raiders!', 'One day I’ll guard the walls.', 'Let them come!'],
  grumpy: ['Hmph.', 'Too noisy round here.', 'Back in my day, walls were walls.', 'What now?'],
  cheerful: ['What a day!', 'Everything’s coming up roses.', 'Hello hello!'],
  proud: ['Finest keep in the valley.', 'Built that myself. Mostly.', 'Our walls are the talk of the road.'],
  dreamy: ['I wonder what’s past the river.', 'Clouds look like dragons today.', 'One day I’ll see the sea.'],
  shy: ['Oh! Um… hello.', '…', 'Nice day. Sorry.'],
};

/** What the villagers say about the time of day. */
export const TIME_LINES = {
  morning: ['Morning, boss!', 'Up with the sun!'],
  noon: ['Lunch is on the table!', 'Smells like fresh bread.'],
  evening: ['See you at the tavern?', 'Long day. Good day.'],
  night: ['Shh, it’s late.', 'Sleep well, boss.'],
};

/** The two cats that live in the owner's keep (BALANCE.village.cats). */
export const CAT_LINES = {
  rio: ['Rio is guarding the vault. Very seriously.', 'Rio blinks slowly at you. That’s love.', 'Rio is plotting something.', 'Rio would like you to know the roof is his.'],
  leah: ['Leah wants a snack.', 'Leah is chasing a butterfly. Again.', 'Leah purrs so loudly the guards look round.', 'Leah has found the warmest spot in the keep.'],
};

export const VILLAGER_LINES = {
  any: ['Is it payday?', 'Lovely day for a walk.', 'Have you seen my chicken?', 'I could do with a nap.', 'Nice keep you’ve got.', 'Mind the puddles!', 'Who left this cart here?'],
  miner: ['Gold doesn’t dig itself.', 'Another cartful, boss!', 'My back, my poor back.'],
  builder: ['Almost done… probably.', 'Measure twice, hammer once.', 'Hard hat? What hard hat?'],
  guard: ['All quiet on the wall.', 'Halt! Oh, it’s you.', 'I saw a bird. Very suspicious.'],
  smith: ['Hot iron, mind your fingers!', 'Need a new sword?', 'Clang! Clang!'],
  farmer: ['The carrots are coming along.', 'Rain would be nice.', 'Don’t step on the beans!'],
  kid: ['You’re it!', 'Can’t catch me!', 'Tag! Tag!'],
  baker: ['Fresh loaves, still warm!', 'Flour everywhere. Again.', 'Try the honey bun!'],
  merchant: ['Apples! Fresh apples!', 'Two for one, today only!', 'Friday is market day!'],
  messenger: ['Special delivery!'],
  villager: ['Fresh bread at the square!', 'Did you hear the bell earlier?'],
  repair: ['They knocked over my cabbages!', 'Good as new in no time.', 'Who does this to a wall?'],
};
