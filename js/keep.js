/**
 * Kindlekeep: your base, your heroes, and a look at theirs.
 *
 * Round 1 of the game. Gold comes from real life (rewards.js); here it is
 * spent. Every change goes through a Postgres function (game_build,
 * game_upgrade, game_move, game_collect, game_finish_now,
 * game_upgrade_character) that checks the rules and moves the gold; this page
 * only reads tables and shows the result.
 *
 * Round 2 adds raids: Attack scouts another keep, picks a deck and opens the
 * battle (keep-battle.js, over the same scene in 'attack' mode); the server
 * starts and settles every raid (game_attack_start, game_attack_finish). The
 * Log keeps both sides' raids, with replays. The data layer below is the one
 * place this page talks to Supabase.
 *
 * The last round is the rivalry: revenge from the Log (or the "While you
 * were away" screen), shields (a dome over the keep and a countdown),
 * trophies and leagues, monthly seasons (game_season_check closes one
 * whenever anyone opens the game), achievements, and the Rivalry and help
 * sheets. The server decides every one of those numbers; the bell
 * (notifications.js) carries the news, never the chat.
 *
 * Defenders: guards trained at a guard post (game_train_guard), a hero kept
 * home (game_set_home_hero), new defences that unlock by town hall, every
 * hero's raid special, and a tip in the defence log on where raids came from.
 */

import './keep-debug.js?v=111';   // ?debug=1 only: the memory overlay; first, to see every canvas
import { supabase, describeError } from './supabase.js?v=111';
import { requireSession } from './auth.js?v=111';
import { requireActiveProfile, listProfiles } from './profiles.js?v=111';
import { el, clear, toast, setBusy, applyProfileTheme, emptyState, initials, skeletonList, fireConfetti } from './ui.js?v=111';
import { announceWallet, COIN_SVG } from './gold.js?v=111';
import { deviceTimezone, openChest } from './rewards.js?v=111';
import { initNotifications, refreshNotifications, notify } from './notifications.js?v=111';
import { createVillage } from './keep-life.js?v=111';
import { enablePortraits, warmPortraits, heroViewer } from './keep-portraits.js?v=111';
import { leagueBadge, leagueOf, nextLeague, spanText, shieldLeft, seasonName, LEAGUES } from './keep-league.js?v=111';
import { drawShieldDome } from './keep-world.js?v=111';
import {
  GAME_NAME, CHARACTERS, RARITIES, BUILDING_INFO, BUILDERS, MAX_CHARACTER_LEVEL, GRID, GUARDS, BUILD_CATEGORIES, categoryOf, PAINTABLE,
  characterInfo, statsAt, levelNow, isBuilding, secondsLeft, formatDuration, gemsToFinish,
  mineStock, formatNumber, unlockText, unlockShort,
} from './keep-data.js?v=111';
import { readKeepPalette, characterCanvas, paintPortrait, TILE, TILT } from './keep-art.js?v=111';
import { buildingIcon } from './keep-art-buildings.js?v=111';
import { createBaseScene } from './keep-scene.js?v=111';
import {
  BALANCE, buildingAt, troopAt, rulesMatch, rulesBehind, DEFENSES, TRAPS, wallMaterial, clearCost, landRulesMatch,
  upgradeCost, smithDiscount,
  campaignRulesMatch, rivalryRulesMatch, trophyPreview, achievementInfo, abilityCooldown, toolsFor,
  raidSeconds, clockText, wildRulesMatch,
} from './keep-balance.js?v=111';
import { wildLayout, wildName, wildPayPreview, difficultyOf } from './keep-wild.js?v=111';
import { openWildMap, villageName } from './keep-wildmap.js?v=111';
import { openRaid, shortName } from './keep-battle.js?v=111';
import { openCampaign, mapThumbnail, spritesFor } from './keep-campaign.js?v=111';
import { enableSprites, prepareSprites } from './keep-sprites.js?v=111';
import { openWorldMap } from './keep-worldmap.js?v=111';
import { WORLDS, levelSpec, dailySpec, endlessSpec, weeklySpec, fromIndex, indexOf } from './keep-levels.js?v=111';
import { heroStats, heroLevelFor } from './keep-td.js?v=111';
import { keepSound } from './keep-sound.js?v=111';
import { releaseCanvases, graphics, setGraphics } from './keep-paint.js?v=111';
import { rangeOf, heroReach } from './keep-ranges.js?v=111';

const NOT_SET_UP = new Set(['PGRST202', '42883', '42P01', 'PGRST205']);

const state = {
  profile: null,
  others: [],
  wallet: { gold: 0, gems: 0, trophies: 0 },
  types: new Map(),
  levels: new Map(),
  limits: new Map(),
  charLevels: new Map(),
  buildings: [],
  characters: [],
  scouting: null,       // { profile, buildings, wallet, loot } while looking at someone else's keep
  sheet: null,          // 'building' | 'heroes' | 'attack' | 'deck' | 'log' | 'campaign' | 'rivalry' | 'help'
  selected: null,
  buildMode: false,     // the Build tab: the card bar along the bottom
  buildCat: 'defense',  // its open tab
  pop: null,            // the card whose details are showing
  editing: false,       // something is being placed or moved (scene.edit)
  selectMode: false,    // selecting several buildings
  moveMode: false,      // the bar's Move: any building lifts with a tap or a drag
  selection: new Set(),
  ranges: false,        // every defence's range on the ground
  deck: [],             // the raid deck being picked, in cycle order
  raid: null,           // the open raid or replay
  raids: { loaded: false, missing: false, defense: [], attack: [], today: 0, unseen: 0 },
  // raid tickets (game_raid_tickets): how many are left today, and how they were earned
  tickets: { loaded: false, missing: false, left: 0, earned: 0, spent: 0, habits: 0, allDone: false },
  logView: 'defense',
  campaign: { loaded: false, missing: false, tier: 0, progress: new Map(), daily: [], endless: [], weekly: [] },
  battleOpen: false,
  // The rivalry: this season, its rules, and the chests waiting (game_season_check).
  league: { loaded: false, missing: false, season: null, endsAt: null, unclaimed: [], rules: null },
  rivalry: { loaded: false, other: null, data: null, at: 0, error: null },
  rivalryView: 'rivals',
  focusRaid: null,      // a raid to point at in the log (from the bell)
  // Guards (game_guards), their kinds (game_guard_types) and the hero kept home.
  guardTypes: new Map(),
  guards: [],
  homeHero: null,
  defenders: { missing: false },
  // The land outside the open middle: what still covers it (game_obstacles),
  // and the server's copy of BALANCE.land (game_land_rules).
  obstacles: [],
  land: { missing: false, rules: null },
  // The village's mood and headcount (game_village): { score, parts }, and how many live there.
  happiness: null,
  villagers: null,
  // Habit buildings (game_habit_buildings): { needed, kinds: [{ kind, habit, streak, built }] }, and the habits to link.
  habitBuildings: null,
  habits: [],
  // The travelling merchant today (game_merchant): { here, items: [{ character, rarity, price, cards, bought }] }.
  merchant: null,
  // Wild lands (game_wild_open): the villages, today's gold, the board; and which Attack tab is open
  wild: { loaded: false, missing: false, data: null, rules: null },
  attackTab: 'rival',
  // The zoom each screen was last left at, a share of its fitted zoom (profiles.view_prefs): { keep, raid }
  view: { keep: null, raid: null, loaded: false },
};

let refs = {};
let scene = null;
let P = null;
let life = null;          // the living village (keep-life.js)
let leagueMonth = -1;

/* ================================================================== data == */

class KeepError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/**
 * A promise that gives up after `ms`. Used by the campaign, whose screens
 * must never sit waiting on a request that a phone's connection lost.
 */
const NETWORK_TIMEOUT_MS = 15000;
function withTimeout(promise, ms, message) {
  if (!ms) return promise;
  let timer = 0;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new KeepError(message, 'timeout')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** A request that threw (no network, a timeout) instead of answering with an error. */
function thrown(error, failure) {
  return error instanceof KeepError ? error : new KeepError(describeError(error, failure), error?.code);
}

async function call(fn, args, failure, { timeout = 0 } = {}) {
  let answer;
  try {
    answer = await withTimeout(supabase.rpc(fn, args), timeout, `${failure} The connection timed out; try again.`);
  } catch (error) {
    throw thrown(error, failure);
  }
  const { data, error } = answer;
  if (error) {
    // Our functions raise sentences meant for a person; show those as they are.
    throw new KeepError(error.code === 'P0001' ? error.message : describeError(error, failure), error.code);
  }
  return data;
}

async function read(query, failure, { timeout = 0 } = {}) {
  let answer;
  try {
    answer = await withTimeout(query, timeout, `${failure} The connection timed out; try again.`);
  } catch (error) {
    throw thrown(error, failure);
  }
  const { data, error } = answer;
  if (error) throw new KeepError(describeError(error, failure), error.code);
  return data ?? [];
}

async function loadCatalogue() {
  const [types, levels, limits, charLevels] = await Promise.all([
    read(supabase.from('game_building_types').select('*').order('sort'), 'Couldn’t load the buildings.'),
    read(supabase.from('game_building_levels').select('*'), 'Couldn’t load the building levels.'),
    read(supabase.from('game_building_limits').select('*'), 'Couldn’t load the building limits.'),
    read(supabase.from('game_character_levels').select('*'), 'Couldn’t load the hero levels.'),
  ]);
  state.types = new Map(types.map((t) => [t.type, t]));
  state.levels = new Map(levels.map((l) => [`${l.type}:${l.level}`, { ...l, range: Number(l.range) }]));
  state.limits = new Map(limits.map((l) => [`${l.type}:${l.town_hall}`, l.max_count]));
  state.charLevels = new Map(charLevels.map((l) => [`${l.rarity}:${l.level}`, l]));
}

/**
 * Puts buildings the server just returned into the keep's list, replacing
 * any already there with the same id. A plain push counted a building twice
 * when the keep was re-read (the app coming back to the foreground) while
 * its build was being saved: that was the Build bar's "Watchtower 3/2".
 */
/**
 * Buildings whose footprints overlap: none should (the server refuses them,
 * and sql/2026-12-kindlekeep-overlaps.sql moved any old ones). A console
 * warning names them if one ever turns up, rather than drawing one inside
 * another in silence.
 */
function warnOverlaps(buildings) {
  const size = (b) => state.types.get(b.type) ?? { width: 1, height: 1 };
  for (let i = 0; i < buildings.length; i += 1) {
    const a = buildings[i]; const sa = size(a);
    for (let j = i + 1; j < buildings.length; j += 1) {
      const b = buildings[j]; const sb = size(b);
      if (a.x < b.x + sb.width && b.x < a.x + sa.width && a.y < b.y + sb.height && b.y < a.y + sa.height) {
        console.warn(`Kindlekeep: the ${a.type} at ${a.x}, ${a.y} overlaps the ${b.type} at ${b.x}, ${b.y}. Run sql/2026-12-kindlekeep-overlaps.sql.`);
      }
    }
  }
}

function mergeBuildings(rows) {
  for (const row of rows) {
    if (!row) continue;
    const i = state.buildings.findIndex((b) => b.id === row.id);
    if (i >= 0) state.buildings[i] = row; else state.buildings.push(row);
  }
}

async function loadKeep(profileId) {
  const [buildings, characters, wallets, defenders, obstacles] = await Promise.all([
    read(supabase.from('game_buildings').select('*').eq('profile_id', profileId), 'Couldn’t load the keep.'),
    read(supabase.from('game_characters').select('*').eq('profile_id', profileId), 'Couldn’t load the heroes.'),
    read(supabase.from('game_profiles').select('*').eq('profile_id', profileId), 'Couldn’t load the gold.'),
    loadDefenders(profileId),
    loadObstacles(profileId),
  ]);
  return { buildings, characters, wallet: wallets[0] ?? null, guards: defenders.guards, home: defenders.home, obstacles };
}

/**
 * What still covers a keep's land: a small row each (id, kind, x, y, ring).
 * Before the village migration there's no such table; the plot is then the
 * old 20 × 20 and nothing covers it.
 */
async function loadObstacles(profileId) {
  if (state.land.missing) return [];
  try {
    return await read(supabase.from('game_obstacles').select('id, kind, x, y, ring').eq('profile_id', profileId).is('cleared_at', null), 'Couldn’t load the land.');
  } catch (error) {
    if (NOT_SET_UP.has(error.code) || error.code === '42703') { state.land.missing = true; return []; }
    throw error;
  }
}

async function loadLandRules() {
  if (state.land.missing) return;
  try {
    const rows = await read(supabase.from('game_land_rules').select('rules').eq('id', 1), 'Couldn’t load the land rules.');
    state.land.rules = rows[0]?.rules ?? null;
  } catch (error) {
    if (NOT_SET_UP.has(error.code)) state.land.missing = true;
    else throw error;
  }
}

/**
 * A keep's guards (on duty and in training) and the hero it keeps home.
 * Before the defenders migration there are none, and the page says so where
 * it matters instead of failing.
 */
async function loadDefenders(profileId) {
  if (state.defenders.missing) return { guards: [], home: null };
  try {
    const [guards, home] = await Promise.all([
      read(supabase.from('game_guards').select('id, post, kind, ready_at, created_at').eq('profile_id', profileId).order('created_at'), 'Couldn’t load the guards.'),
      read(supabase.from('game_profiles').select('home_hero').eq('profile_id', profileId), 'Couldn’t load the home defender.'),
    ]);
    return { guards, home: home[0]?.home_hero ?? null };
  } catch (error) {
    if (NOT_SET_UP.has(error.code) || error.code === '42703') {
      state.defenders.missing = true;
      return { guards: [], home: null };
    }
    throw error;
  }
}

/** What each guard costs and needs (game_guard_types). */
async function loadGuardTypes() {
  try {
    const rows = await read(supabase.from('game_guard_types').select('*').order('sort'), 'Couldn’t load the guards.');
    state.guardTypes = new Map(rows.map((g) => [g.kind, g]));
  } catch (error) {
    if (NOT_SET_UP.has(error.code)) state.defenders.missing = true;
    else throw error;
  }
}

const guardReady = (g, now = Date.now()) => Date.parse(g.ready_at) <= now;

/* ================================================================ rules == */

const typeName = (type) => state.types.get(type)?.name ?? type;
const levelRow = (type, level) => state.levels.get(`${type}:${level}`);

function townHall(buildings = state.buildings) {
  const th = buildings.find((b) => b.type === 'townhall');
  return th ? Math.max(1, levelNow(th)) : 1;
}

/** Gold the mines may fill up to: the town hall's store plus every finished vault. */
function capacity(buildings = state.buildings) {
  return buildings
    .filter((b) => (b.type === 'townhall' || b.type === 'vault') && levelNow(b) >= 1)
    .reduce((sum, b) => sum + (levelRow(b.type, levelNow(b))?.capacity ?? 0), 0);
}

/** The keep's builders: two, and up to two more hired at a builder's hut. */
function builders() {
  return state.wallet.builders ?? BALANCE.keep.builders.start;
}

/** The finished blacksmith's level (0 without one): it takes a share off every upgrade. */
function smithLevel() {
  const b = state.buildings.find((x) => x.type === 'blacksmith' && levelNow(x) >= 1);
  return b ? levelNow(b) : 0;
}

/** What a level costs to reach by upgrading, after the blacksmith's discount. */
function costOf(next) {
  return upgradeCost(next.cost, smithLevel());
}

function busyBuilders() {
  return state.buildings.filter((b) => isBuilding(b)).length;
}

/** Why a building can't go up a level right now, or null if it can. */
function upgradeBlock(b) {
  const level = levelNow(b);
  if (isBuilding(b)) return 'It’s being built right now.';
  const next = levelRow(b.type, level + 1);
  if (!next) return 'Already at its highest level.';
  const th = townHall();
  if (b.type !== 'townhall' && next.level > th) return `Upgrade the town hall to level ${next.level} first.`;
  if (next.town_hall > th) return `Needs a level ${next.town_hall} town hall.`;
  if (next.build_seconds > 0 && busyBuilders() >= builders()) return 'Every builder is busy.';
  const cost = costOf(next);
  if (state.wallet.gold < cost) return `You need ${formatNumber(cost - state.wallet.gold)} more gold.`;
  return null;
}

/** Habit buildings: not bought, built free at a streak of their habit. */
const HABIT_KINDS = new Set(BALANCE.keep.habitBuildings.kinds);
const habitInfo = (kind) => state.habitBuildings?.kinds?.find((k) => k.kind === kind) ?? null;

/** Why a habit building can't be placed yet, or null. */
function habitBlock(kind) {
  const h = habitInfo(kind);
  const need = state.habitBuildings?.needed ?? BALANCE.keep.habitBuildings.streak;
  if (!h) return 'Open the Habits tab to see it.';
  if (h.built) return 'Already built.';
  if (!h.habit) return 'Link a habit to it first.';
  if (h.streak < need) return `Opens at a ${need}-day streak of its habit: ${h.streak} so far.`;
  return null;
}

/** Why a new building of this type can't be placed, or null. */
function buildBlock(type) {
  if (HABIT_KINDS.has(type)) return habitBlock(type);
  const first = levelRow(type, 1);
  const th = townHall();
  if (!first) return 'Not available.';
  if (first.town_hall > th) return `Needs town hall ${first.town_hall}`;
  const count = state.buildings.filter((b) => b.type === type).length;
  const max = state.limits.get(`${type}:${th}`) ?? 0;
  if (count >= max) {
    if (max) return 'All built for this town hall level.';
    const need = unlockAt(type);
    return need ? `Needs town hall ${need}` : 'Not available.';
  }
  if (first.build_seconds > 0 && busyBuilders() >= builders()) return 'Every builder is busy.';
  if (state.wallet.gold < first.cost) return `You need ${formatNumber(first.cost - state.wallet.gold)} more gold.`;
  return null;
}

/** The first town hall level that allows a building type. */
function unlockAt(type) {
  for (let th = 1; th <= 5; th += 1) {
    if ((state.limits.get(`${type}:${th}`) ?? 0) > 0 && (levelRow(type, 1)?.town_hall ?? 1) <= th) return th;
  }
  return null;
}

/* ================================================================== HUD == */

function coinIcon() {
  const span = el('span', { class: 'keep-res__coin', 'aria-hidden': 'true' });
  span.innerHTML = COIN_SVG;
  return span;
}

let shownGold = null;

function renderHud() {
  const scouting = state.scouting;
  const buildings = scouting ? scouting.buildings : state.buildings;
  refs.title.textContent = scouting ? (scouting.wild ? scouting.wild.name : `${scouting.profile.name}’s keep`) : GAME_NAME;
  refs.sub.textContent = scouting
    ? (scouting.wild ? `${difficultyOf(scouting.wild.slot)} · power ${scouting.wild.power} · scouting` : `Town hall ${townHall(buildings)} · scouting`)
    : `${state.profile.name} · Town hall ${townHall()}${state.campaign.tier ? ` · ★ Prestige ${state.campaign.tier}` : ''}`;

  renderChips();
  clear(refs.res);
  if (scouting) return;
  const cap = capacity();
  const gold = state.wallet.gold;
  const number = el('b', { class: 'num', text: formatNumber(shownGold ?? gold) });
  const pill = el('span', {
    class: `keep-res keep-res--gold${gold >= cap ? ' is-full' : ''}`,
    title: `${formatNumber(gold)} gold. Mines can fill you up to ${formatNumber(cap)}.`,
    'aria-label': `${formatNumber(gold)} gold, storage ${formatNumber(cap)}`,
  }, [coinIcon(), number, el('small', { class: 'num', text: `/${formatNumber(cap)}` })]);
  refs.res.append(
    el('div', { class: 'keep-res-row' }, [pill]),
    el('div', { class: 'keep-res-row' }, [
      el('span', { class: 'keep-res', 'aria-label': `${state.wallet.gems} gems`, title: 'Gems: finish a build early' }, [
        el('span', { class: 'keep-res__icon', 'aria-hidden': 'true', text: '💎' }), el('b', { class: 'num', text: formatNumber(state.wallet.gems) }),
      ]),
      el('span', {
        class: 'keep-res',
        'aria-label': `${builders() - busyBuilders()} of ${builders()} builders free`,
        title: 'Builders: one build or upgrade each',
      }, [el('span', { class: 'keep-res__icon', 'aria-hidden': 'true', text: '🔨' }), el('b', { class: 'num', text: `${builders() - busyBuilders()}/${builders()}` })]),
    ]),
  );
  // More gold than last time: the counter bounces and counts up to it.
  const from = shownGold;
  shownGold = gold;
  if (from !== null && gold > from && !reducedMotion()) {
    pill.classList.add('is-bump');
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / 650);
      number.textContent = formatNumber(from + (gold - from) * (1 - (1 - k) ** 3));
      if (k < 1 && number.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  } else {
    number.textContent = formatNumber(gold);
  }
}

function reducedMotion() {
  return document.documentElement.dataset.motion === 'system'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function setWallet(wallet) {
  if (!wallet) return;
  state.wallet = { ...state.wallet, ...wallet };
  if (life && !state.scouting) life.setWallet({ gold: state.wallet.gold, cap: capacity() });
  announceWallet(state.profile.id, state.wallet);
  renderHud();
}

/* ================================================================ tabs == */

const TABS = [
  { key: 'keep', label: 'Keep', icon: '🏰' },
  { key: 'build', label: 'Build', icon: '🔨' },
  { key: 'heroes', label: 'Heroes', icon: '🛡️' },
  { key: 'campaign', label: 'Campaign', icon: '🗺️' },
  { key: 'attack', label: 'Attack', icon: '⚔️' },
  { key: 'log', label: 'Log', icon: '📜' },
];

function activeTab() {
  if (state.scouting || state.sheet === 'attack' || state.sheet === 'deck') return 'attack';
  if (state.buildMode) return 'build';
  if (state.sheet === 'heroes' || state.sheet === 'log' || state.sheet === 'campaign') return state.sheet;
  return 'keep';
}

function renderTabs() {
  clear(refs.tabs);
  const active = activeTab();
  for (const tab of TABS) {
    const dot = tab.key === 'log' && (state.raids.unseen > 0 || revengeCount() > 0);
    const tickets = tab.key === 'attack' && state.tickets.loaded && !state.tickets.missing ? raidsLeft() : null;
    let label = null;
    if (dot) label = `${tab.label}, ${state.raids.unseen} new raid${state.raids.unseen > 1 ? 's' : ''} on your keep`;
    else if (tickets !== null) label = `${tab.label}, ${ticketText(tickets)} left`;
    refs.tabs.append(el('button', {
      class: 'keep-tab',
      type: 'button',
      'aria-pressed': String(tab.key === active),
      'aria-label': label,
      onclick: () => onTab(tab.key),
    }, [
      el('span', { class: 'keep-tab__icon', 'aria-hidden': 'true', text: tab.icon }),
      el('span', { text: tab.label }),
      dot ? el('span', { class: 'keep-tab__dot', 'aria-hidden': 'true' }) : null,
      tickets !== null ? el('span', { class: `keep-tab__count num${tickets ? '' : ' is-empty'}`, 'aria-hidden': 'true', text: `🎟️${tickets}` }) : null,
    ]));
  }
}

function onTab(key) {
  if (key !== 'build') exitBuildMode();
  if (key === 'keep') {
    if (state.scouting) stopScouting();
    closeSheet();
  } else if (key === 'build') {
    if (state.buildMode) exitBuildMode();
    else enterBuildMode();
  } else if (key === 'heroes') {
    if (state.scouting) stopScouting();
    openSheet('heroes');
  } else if (key === 'attack') {
    if (state.scouting) openSheet('deck');
    else openSheet('attack');
  } else if (key === 'log') {
    if (state.scouting) stopScouting();
    openSheet('log');
  } else if (key === 'campaign') {
    if (state.scouting) stopScouting();
    openSheet('campaign');
  }
  renderTabs();
}

/* =============================================================== sheets == */

function openSheet(kind, { focus = true } = {}) {
  state.sheet = kind;
  clearTimeout(sheetLeaving);
  delete refs.sheet.dataset.leaving;
  refs.sheet.hidden = false;
  refs.sheet.dataset.kind = kind;
  refs.keep.dataset.sheet = kind;
  closePop();
  if (refs.place.dataset.kind === 'raid') refs.place.hidden = true;
  renderSheet();
  renderTabs();
  if (kind === 'log') markSeen();
  if (focus) requestAnimationFrame(() => refs.sheet.querySelector('h2')?.focus({ preventScroll: true }));
}

/* The sheet leaves the way it came in: down and out, quicker than it arrived. */
let sheetLeaving = 0;
function closeSheet() {
  const was = state.sheet;
  state.sheet = null;
  state.selected = null;
  scene?.select(null);
  renderTabs();
  if (was === 'log') markSeen();
  if (refs.sheet.hidden) return;
  const reduced = document.documentElement.dataset.motion === 'system'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  delete refs.keep.dataset.sheet;
  const finish = () => {
    if (state.sheet) return;          // reopened while it was leaving
    refs.sheet.hidden = true;
    delete refs.sheet.dataset.leaving;
    releaseCanvases(refs.sheet);   // portraits, icons, thumbnails: zeroed before they're dropped
    clear(refs.sheet);
    if (state.scouting) renderRaidBar();
  };
  if (reduced) { finish(); return; }
  refs.sheet.dataset.leaving = 'true';
  clearTimeout(sheetLeaving);
  sheetLeaving = setTimeout(finish, 200);
}

function sheetHead(title, sub, { onClose = closeSheet } = {}) {
  return el('div', { class: 'keep-sheet__head' }, [
    el('span', { class: 'keep-sheet__grip', 'aria-hidden': 'true' }),
    el('div', { class: 'keep-sheet__titles' }, [
      el('h2', { class: 'keep-sheet__title', id: 'sheet-title', tabindex: '-1', text: title }),
      sub ? el('p', { class: 'keep-sheet__sub', text: sub }) : null,
    ]),
    el('button', { class: 'btn btn--icon keep-sheet__close', type: 'button', 'aria-label': 'Close', text: '×', onclick: onClose }),
  ]);
}

function renderSheet() {
  if (!state.sheet) return;
  const scroll = refs.sheet.querySelector('.keep-sheet__body')?.scrollTop ?? 0;
  releaseCanvases(refs.sheet);
  clear(refs.sheet);
  if (state.sheet === 'building') renderBuildingSheet();
  else if (state.sheet === 'heroes') renderHeroesSheet();
  else if (state.sheet === 'attack') renderAttackSheet();
  else if (state.sheet === 'deck') renderDeckSheet();
  else if (state.sheet === 'log') renderLogSheet();
  else if (state.sheet === 'campaign') renderCampaignSheet();
  else if (state.sheet === 'rivalry') renderRivalrySheet();
  else if (state.sheet === 'help') renderHelpSheet();
  else if (state.sheet === 'merchant') renderMerchantSheet();
  const body = refs.sheet.querySelector('.keep-sheet__body');
  if (body) body.scrollTop = scroll;
}

/* --- one building --- */

function statRows(type, level, next) {
  const now = levelRow(type, level);
  const rows = [];
  const add = (label, value, nextValue, unit = '', fmt = formatNumber) => {
    if (value === undefined || value === null) return;
    rows.push(el('div', { class: 'keep-stat' }, [
      el('dt', { text: label }),
      el('dd', {}, [
        el('span', { class: 'num', text: `${fmt(value)}${unit}` }),
        nextValue !== undefined && nextValue !== null && nextValue !== value
          ? el('span', { class: 'keep-stat__next num', text: ` → ${fmt(nextValue)}${unit}` })
          : null,
      ]),
    ]));
  };
  if (!now && !next) return null;
  const cur = now ?? {};
  const nx = next ?? {};
  // Combat numbers come from BALANCE (keep-balance.js), the same ones a raid uses.
  const fight = buildingAt(type, Math.max(1, level));
  const fightNext = next ? buildingAt(type, next.level) : null;
  const plain = (v) => String(v);
  if (type === 'townhall' || type === 'vault') add('Stores', cur.capacity, nx.capacity, ' gold');
  if (type === 'house') add('Room for', cur.capacity, nx.capacity, ' villagers');
  if (type === 'blacksmith') add('Upgrades cost', smithDiscount(Math.max(1, level)), next ? smithDiscount(next.level) : null, '% less', plain);
  if (type === 'bakery') add('Bread for', 'the whole village', null, '', plain);
  if (type === 'guardpost') {
    add('Houses', cur.capacity, nx.capacity, ' guards');
    add('Guards protect', BALANCE.guards.aggro, null, ' tiles round it', plain);
  }
  if (type === 'wall') {
    const cap = (w) => w[0].toUpperCase() + w.slice(1);
    add('Made of', cap(wallMaterial(Math.max(1, level))), next ? cap(wallMaterial(next.level)) : null, '', plain);
  }
  if (type === 'goldmine') {
    add('Makes', cur.gold_per_hour, nx.gold_per_hour, ' gold/h');
    add('Holds', cur.capacity, nx.capacity, ' gold');
  }
  if (DEFENSES.has(type) && fight) {
    add('Damage', fight.damage, fightNext?.damage, ' a shot');
    add('Fires every', fight.hitSpeed, null, 's', plain);
    add('Range', fight.range, fightNext?.range, ' tiles', plain);
    add('Hits', fight.prefersAir ? 'Flyers first, then ground' : fight.air ? 'Ground and air' : 'Ground only', null, '', plain);
    if (fight.airRange) add('Reaches flyers', fight.range + fight.airRange, fightNext ? fightNext.range + fightNext.airRange : null, ' tiles', plain);
    if (fight.splash) add('Splash', fight.splash, null, ' tiles', plain);
  }
  if (TRAPS.has(type) && fight) {
    add('Damage', fight.damage, fightNext?.damage, ' to all nearby');
    add('Blast', fight.radius, null, ' tiles', plain);
  }
  if (type === 'tarpit' && fight) add('Troops wade at', Math.round(fight.slow * 100), fightNext ? Math.round(fightNext.slow * 100) : null, '% speed', plain);
  if (!TRAPS.has(type) && type !== 'tarpit' && fight) add('Health', fight.hp, fightNext?.hp);
  return el('dl', { class: 'keep-stats' }, rows);
}

function renderBuildingSheet() {
  const scouting = state.scouting;
  const list = scouting ? scouting.buildings : state.buildings;
  const b = list.find((x) => x.id === state.selected);
  if (!b) { closeSheet(); return; }
  const level = levelNow(b);
  const name = typeName(b.type);
  const building = isBuilding(b);
  const next = levelRow(b.type, (building ? b.upgrading_to : level) + (building ? 0 : 1));

  const sub = level === 0 ? 'Under construction' : `Level ${level}${building ? ` → ${b.upgrading_to}` : ''}`;
  const body = el('div', { class: 'keep-sheet__body' }, [
    el('p', { class: 'keep-sheet__blurb', text: BUILDING_INFO[b.type]?.blurb ?? '' }),
    statRows(b.type, level, scouting ? null : next),
    b.type === 'guardpost' && level >= 1 ? guardSection(b, scouting) : null,
    b.type === 'builderhut' && level >= 1 && !scouting ? builderSection() : null,
    b.type === 'market' && level >= 1 && !scouting && state.merchant?.here ? el('div', { class: 'guard-box' }, [
      el('p', { class: 'guard-box__title' }, [el('b', { text: 'The travelling merchant is here today.' })]),
      el('button', { class: 'btn btn-game btn-game--gold btn-game--small', type: 'button', onclick: () => openSheet('merchant') }, ['See his wares']),
    ]) : null,
    b.type === 'herohall' && level >= 1 && !scouting ? el('div', { class: 'guard-box' }, [
      el('p', { class: 'guard-box__title' }, [el('b', { text: `${state.characters.length} heroes` }), state.homeHero ? ` · ${characterInfo(state.homeHero)?.name ?? ''} lives here, guarding the keep` : ' · keep one home to guard the keep']),
      el('button', { class: 'btn btn-game btn-game--gold btn-game--small', type: 'button', onclick: () => { exitBuildMode(); openSheet('heroes'); renderTabs(); } }, ['See and upgrade heroes']),
    ]) : null,
  ]);
  const actions = el('div', { class: 'keep-actions' });

  if (scouting) {
    body.append(el('p', { class: 'faint', text: 'Scouting: you can look, not touch.' }));
  } else if (building) {
    const total = levelRow(b.type, b.upgrading_to)?.build_seconds ?? 1;
    const left = secondsLeft(b);
    const done = Math.min(1, Math.max(0, 1 - left / total));
    body.append(el('div', { class: 'keep-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(done * 100)), 'aria-label': 'Build progress' }, [
      el('span', { style: `transform: scaleX(${done.toFixed(3)})` }),
    ]));
    body.append(el('p', { class: 'keep-countdown num', 'data-countdown': b.id, text: `Ready in ${formatDuration(left)}` }));
    const gems = gemsToFinish(b);
    actions.append(el('button', {
      class: 'btn btn--primary btn--lg',
      type: 'button',
      disabled: state.wallet.gems < gems,
      onclick: (e) => finishNow(b, e.currentTarget),
    }, [`Finish now · 💎 ${gems}`]));
    if (state.wallet.gems < gems) actions.append(el('p', { class: 'keep-reason', text: `You have ${state.wallet.gems} gems. Chests sometimes hold more.` }));
  } else {
    if (b.type === 'goldmine' && level >= 1) {
      const stock = mineStock(b, levelRow('goldmine', level));
      actions.append(el('button', {
        class: 'btn btn--primary btn--lg',
        type: 'button',
        disabled: stock < 1,
        onclick: (e) => collect(b, e.currentTarget),
      }, [stock < 1 ? 'Nothing to collect yet' : `Collect ${formatNumber(stock)} gold`]));
    }
    if (next) {
      const block = upgradeBlock(b);
      actions.append(el('button', {
        class: `btn btn--lg ${b.type === 'goldmine' ? 'btn--secondary' : 'btn--primary'}`,
        type: 'button',
        disabled: Boolean(block),
        onclick: (e) => upgrade(b, e.currentTarget),
      }, [`Upgrade to level ${next.level} · `, coinIcon(), ` ${formatNumber(costOf(next))}`, next.build_seconds ? ` · ${formatDuration(next.build_seconds)}` : '']));
      if (smithLevel() && costOf(next) < next.cost) actions.append(el('p', { class: 'faint keep-hint', text: `The blacksmith takes ${smithDiscount(smithLevel())}% off: ${formatNumber(next.cost)} → ${formatNumber(costOf(next))}.` }));
      if (block) actions.append(el('p', { class: 'keep-reason', text: block }));
    } else {
      actions.append(el('p', { class: 'keep-reason', text: 'At its highest level.' }));
    }
    actions.append(el('button', {
      class: 'btn btn-game btn-game--blue btn-game--small keep-move-btn', type: 'button',
      onclick: () => { const id = b.id; closeSheet(); scene.beginMove([id]); },
    }, ['Move']));
    body.append(el('p', { class: 'faint keep-hint', text: 'Or drag it: it follows your finger, and ✓ puts it down.' }));
  }
  body.append(actions);

  refs.sheet.append(sheetHead(`${BUILDING_INFO[b.type]?.icon ?? ''} ${name}`.trim(), sub), body);
}

/* --- heroes --- */

function piecesFor(c) {
  const info = characterInfo(c.character);
  return state.charLevels.get(`${info?.rarity}:${c.level + 1}`) ?? null;
}

/** The biggest of each stat any hero can reach: what the stat bars are measured against. */
const STAT_MAX = (() => {
  const m = { health: 1, damage: 1, speed: 1, range: 1 };
  for (const c of CHARACTERS) {
    const s = statsAt(c, MAX_CHARACTER_LEVEL);
    m.health = Math.max(m.health, s.health);
    m.damage = Math.max(m.damage, s.damage || s.heal * 3);
    m.speed = Math.max(m.speed, s.speed);
    m.range = Math.max(m.range, s.range);
  }
  return m;
})();

function heroCard(info, owned) {
  const rarity = RARITIES[info.rarity];
  const cost = owned ? piecesFor(owned) : null;
  const ready = cost && owned.pieces >= cost.pieces;
  const portrait = characterCanvas(info.key, 112, P, { silhouette: !owned });
  return el('button', {
    class: `hero-card hero-card--${info.rarity}${owned ? '' : ' is-locked'}${ready ? ' is-ready' : ''}`,
    type: 'button',
    style: `--rarity: var(${rarity.token})`,
    'aria-label': owned
      ? `${info.name}, ${rarity.label.toLowerCase()}, level ${owned.level}${ready ? ', ready to upgrade' : ''}${state.homeHero === info.key ? ', guarding your keep' : ''}`
      : `${info.name}, ${rarity.label.toLowerCase()}, locked. ${unlockText(info.key)}`,
    onclick: () => openHero(info.key),
  }, [
    el('span', { class: 'hero-card__frame' }, [
      el('span', { class: 'hero-card__glow', 'aria-hidden': 'true' }),
      portrait,
      owned ? el('span', { class: 'hero-card__level num', text: `${owned.level}` }) : null,
      el('span', { class: 'hero-card__gem', 'aria-hidden': 'true' }),
      state.homeHero === info.key ? el('span', { class: 'hero-card__home', text: 'Home' }) : null,
    ]),
    el('span', { class: 'hero-card__name', text: info.name }),
    el('span', { class: 'hero-card__role', text: owned ? info.role : rarity.label }),
    owned ? reachChip(info.key) : null,
    owned
      ? cost
        ? el('span', { class: 'hero-card__bar', 'aria-hidden': 'true' }, [
            el('span', { style: `transform: scaleX(${Math.min(1, owned.pieces / cost.pieces).toFixed(3)})` }),
            el('i', { class: 'num', text: `${owned.pieces}/${cost.pieces}` }),
          ])
        : el('span', { class: 'hero-card__max', text: 'Max level' })
      : el('span', { class: 'hero-card__unlock', 'aria-hidden': 'true' }, [el('span', { class: 'hero-card__lock', text: '🔒' }), unlockShort(info.key)]),
  ]);
}

/** A hero's reach in a few words: melee, short or long, its range, and what it goes for. */
function reachChip(key) {
  const r = heroReach(BALANCE.troops[key]);
  if (!r) return null;
  return el('span', { class: 'hero-card__reach', title: `${r.kind} range (${r.r} tiles) · ${r.targets}` }, [
    el('span', { class: 'hero-card__reach-ring', 'aria-hidden': 'true', style: `--reach: ${Math.min(1, r.r / 4).toFixed(2)}` }),
    el('span', { text: `${r.kind} ${r.r}` }),
    el('span', { class: 'hero-card__reach-sep', 'aria-hidden': 'true', text: '·' }),
    el('span', { text: r.short }),
  ]);
}

function renderHeroesSheet() {
  const owned = new Map(state.characters.map((c) => [c.character, c]));
  const sorted = [...CHARACTERS].sort((a, b) =>
    Number(owned.has(b.key)) - Number(owned.has(a.key)) || RARITIES[b.rarity].rank - RARITIES[a.rarity].rank);
  const body = el('div', { class: 'keep-sheet__body' }, [
    el('div', { class: 'hero-grid' }, sorted.map((info) => heroCard(info, owned.get(info.key)))),
    el('p', { class: 'faint keep-hint', text: 'Every hero has its own way in: four start with you, chests hold more as your town hall grows, each habit streak milestone (3, 7, 14, 30, 60, 100 days) brings its own, each campaign world’s boss frees one, and an achievement and a season chest bring the last two. Tap a locked hero to see how. Open a hero you have to keep it home as your keep’s defender.' }),
  ]);
  refs.sheet.append(sheetHead('Heroes', `${owned.size} of ${CHARACTERS.length} found`), body);
}

let portraitLoop = 0;
// the hero window's live 3D model (keep-portraits.js heroViewer): one at a time, given back on close
let heroView = null;
let heroViewToken = 0;
function dropHeroView() {
  heroViewToken += 1;
  heroView?.dispose();
  heroView = null;
}

function openHero(key, { celebrate = false } = {}) {
  dropHeroView();
  const info = characterInfo(key);
  const owned = state.characters.find((c) => c.character === key);
  const rarity = RARITIES[info.rarity];
  const dialog = refs.heroModal;
  releaseCanvases(dialog);
  clear(dialog);
  const level = owned?.level ?? 1;
  const now = statsAt(info, level);
  const next = owned && level < MAX_CHARACTER_LEVEL ? statsAt(info, level + 1) : null;
  const cost = owned ? piecesFor(owned) : null;
  const camp = heroStats(key, level);

  // A stat as a bar: the filled part now, a paler part for the next level.
  const bar = (label, value, nextValue, max, unit = '') => el('div', { class: 'hero-stat' }, [
    el('span', { class: 'hero-stat__label', text: label }),
    el('span', { class: 'hero-stat__track', 'aria-hidden': 'true' }, [
      nextValue && nextValue !== value ? el('span', { class: 'hero-stat__next', style: `transform: scaleX(${Math.min(1, nextValue / max).toFixed(3)})` }) : null,
      el('span', { class: 'hero-stat__fill', style: `transform: scaleX(${Math.min(1, value / max).toFixed(3)})` }),
    ]),
    el('span', { class: 'hero-stat__value num' }, [
      `${value}${unit}`,
      nextValue && nextValue !== value ? el('small', { text: ` → ${nextValue}${unit}` }) : null,
    ]),
  ]);

  const actions = el('div', { class: 'modal__foot hero-modal__foot' });
  if (!owned) {
    actions.append(el('p', { class: 'keep-reason hero-modal__unlock' }, [el('b', { text: 'How to unlock: ' }), unlockText(key)]));
  } else if (cost) {
    const short = owned.pieces < cost.pieces ? `${cost.pieces - owned.pieces} more cards needed` : state.wallet.gold < cost.gold ? `${formatNumber(cost.gold - state.wallet.gold)} more gold needed` : null;
    if (short) actions.append(el('p', { class: 'keep-reason', text: short }));
    actions.append(el('button', {
      class: 'btn btn--primary btn--lg',
      type: 'button',
      disabled: Boolean(short),
      onclick: (e) => { keepSound.wake(); upgradeHero(key, e.currentTarget); },
    }, [`Upgrade to level ${level + 1} · `, coinIcon(), ` ${formatNumber(cost.gold)}`]));
  } else {
    actions.append(el('p', { class: 'keep-reason', text: 'At the highest level for now.' }));
  }
  actions.prepend(el('button', { class: 'btn btn--ghost', type: 'button', text: 'Close', onclick: () => dialog.close() }));

  // The portrait breathes and blinks while the card is open.
  const size = 168;
  const art = characterCanvas(key, size, P, { silhouette: !owned, className: 'hero-modal__portrait' });
  cancelAnimationFrame(portraitLoop);
  if (owned && !reducedMotion() && !art.dataset.portrait) {
    const c = art.getContext('2d');
    const start = performance.now();
    const loop = (t) => {
      if (!dialog.open || !art.isConnected) return;
      const k = art.width / size;   // the scale characterCanvas picked
      c.setTransform(k, 0, 0, k, 0, 0);
      paintPortrait(c, key, size, size, P, { t: 0.6 + (t - start) / 1000 });
      portraitLoop = requestAnimationFrame(loop);
    };
    portraitLoop = requestAnimationFrame(loop);
  }

  dialog.style.setProperty('--rarity', `var(${rarity.token})`);
  dialog.dataset.rarity = info.rarity;
  // a hero you have turns in 3D over its still picture; a locked one stays a silhouette
  const live3d = owned ? el('canvas', { class: 'hero-modal__portrait hero-modal__3d', 'aria-hidden': 'true', style: `width: ${size}px; height: ${size}px` }) : null;
  if (live3d) {
    const token = heroViewToken;
    requestAnimationFrame(() => {
      heroViewer(live3d, key, { reduced: reducedMotion() }).then((view) => {
        if (!view) return;
        if (token !== heroViewToken || !dialog.open) { view.dispose(); return; }
        heroView = view;
        live3d.classList.add('is-on');
        art.classList.add('is-under');
      }).catch((error) => console.warn('Kindlekeep hero view unavailable', error));
    });
    if (!dialog.dataset.viewClose) {
      dialog.dataset.viewClose = '1';
      dialog.addEventListener('close', dropHeroView);
    }
  }
  dialog.append(
    el('div', { class: 'hero-modal__art' }, [
      el('span', { class: 'hero-modal__rays', 'aria-hidden': 'true' }),
      art,
      live3d,
      celebrate ? el('span', { class: 'hero-modal__levelup', text: `Level ${level}!` }) : null,
    ]),
    el('div', { class: 'modal__body hero-modal__body' }, [
      el('span', { class: 'hero-modal__rarity', text: rarity.label }),
      el('h2', { class: 'modal__title hero-modal__title', id: 'hero-title', text: info.name }),
      el('p', { class: 'hero-modal__role', text: owned ? `${info.role} · level ${level}` : `${info.role} · locked` }),
      el('p', { class: 'muted', text: info.blurb }),
      owned ? el('div', { class: 'hero-stats' }, [
        bar('Health', now.health, next?.health, STAT_MAX.health),
        now.heal ? bar('Heals', now.heal, next?.heal, STAT_MAX.damage / 3) : bar('Damage', now.damage, next?.damage, STAT_MAX.damage),
        bar('Speed', now.speed, null, STAT_MAX.speed),
        bar('Range', now.range, null, STAT_MAX.range),
      ]) : null,
      owned ? el('dl', { class: 'keep-stats' }, [
        el('div', { class: 'keep-stat' }, [el('dt', { text: 'Energy' }), el('dd', { class: 'num', text: String(now.energy) })]),
        el('div', { class: 'keep-stat' }, [el('dt', { text: 'Reach' }), el('dd', { text: `${heroReach(now).kind}, ${now.range} tiles` })]),
        el('div', { class: 'keep-stat' }, [el('dt', { text: 'Goes for' }), el('dd', { text: `${heroReach(now).targets}${now.flying ? ' · flies over walls' : ''}` })]),
        el('div', { class: 'keep-stat' }, [el('dt', { text: 'Hits every' }), el('dd', { class: 'num', text: `${now.hitSpeed}s` })]),
      ]) : null,
      owned && BALANCE.abilities[key] ? el('div', { class: 'hero-ability' }, [
        el('span', { class: 'hero-ability__icon', 'aria-hidden': 'true', text: '⚡' }),
        el('span', { class: 'hero-ability__text' }, [
          el('b', { text: `Raid special: ${BALANCE.abilities[key].name}` }),
          el('span', { text: `${BALANCE.abilities[key].blurb} Ready ${BALANCE.abilities[key].charge}s after the hero lands, then again every ${abilityCooldown(key)}s.` }),
        ]),
      ]) : null,
      owned && camp.ability ? el('div', { class: 'hero-ability' }, [
        el('span', { class: 'hero-ability__icon', 'aria-hidden': 'true', text: '✨' }),
        el('span', { class: 'hero-ability__text' }, [
          el('b', { text: `Campaign: ${camp.ability.name}` }),
          el('span', { text: `${camp.ability.blurb} Every ${camp.ability.cooldown}s.` }),
        ]),
      ]) : null,
      owned && !state.defenders.missing ? homeRow(key) : null,
      owned && cost ? el('div', { class: 'hero-modal__cards' }, [
        el('span', { class: 'hero-card__bar' }, [
          el('span', { style: `transform: scaleX(${Math.min(1, owned.pieces / cost.pieces).toFixed(3)})` }),
          el('i', { class: 'num', text: `${owned.pieces}/${cost.pieces} cards` }),
        ]),
      ]) : null,
    ]),
    actions,
  );
  if (!dialog.open) dialog.showModal();
  if (celebrate) {
    dialog.classList.remove('is-levelup');
    void dialog.offsetWidth;
    dialog.classList.add('is-levelup');
    keepSound.play('levelup');
    fireConfetti({ host: dialog, colours: ['--game-gold', `${rarity.token}`, '--keep-flower-1', '--keep-gem'], count: 40 });
  }
}

/* --- attack: pick a keep, scout it, pick troops, raid --- */

const LOOT = BALANCE.loot;
const TICKETS = BALANCE.tickets;
const raidsLeft = () => Math.max(0, state.tickets.left);
/** "3 raid tickets": how many are left, in words. */
const ticketText = (n = raidsLeft()) => `${n} raid ticket${n === 1 ? '' : 's'}`;
/** How to earn the next one, or that the day's are all earned. */
function ticketHint() {
  if (state.tickets.missing) return 'Raid tickets need one database step: run sql/2026-12-kindlekeep-raids.sql.';
  if (state.tickets.earned >= TICKETS.maxPerDay) return `That’s all ${TICKETS.maxPerDay} tickets for today. More tomorrow.`;
  if (state.tickets.allDone) return 'Every habit done today. More tickets tomorrow.';
  return `Do a habit for +${TICKETS.perHabit} raid ticket; finish them all for +${TICKETS.allHabits} more.`;
}

/** Today's raid tickets, from the server (it counts them; the app only shows them). */
async function loadTickets() {
  try {
    const t = await call('game_raid_tickets', { p_profile: state.profile.id }, 'Couldn’t count your raid tickets.');
    state.tickets = { loaded: true, missing: false, left: t.tickets, earned: t.earned, spent: t.spent, habits: t.habits, allDone: Boolean(t.all_done) };
  } catch (error) {
    if (NOT_SET_UP.has(error.code) || /game_raid_tickets/.test(error.message ?? '')) state.tickets = { ...state.tickets, loaded: true, missing: true, left: 0 };
    else throw error;
  }
}

async function refreshTickets() {
  try { await loadTickets(); } catch (error) { toast(error.message, { type: 'error' }); return; }
  renderTabs();
  if (state.sheet === 'attack' || state.sheet === 'deck') renderSheet();
  if (state.scouting) renderRaidBar();
}
const profileOf = (id) => (id === state.profile.id ? state.profile : state.others.find((p) => p.id === id)) ?? null;
const nameOf = (id) => profileOf(id)?.name ?? 'Someone';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a full-destruction raid could take: the server's rule, worked out ahead for show. */
function lootFor(buildings, wallet, revenge = null) {
  const gold = wallet?.gold ?? 0;
  let share = Math.floor((gold * LOOT.vaultPercent) / 100);
  if (revenge) share = Math.max(share, Math.ceil((revenge.gold_stolen * (100 + BALANCE.rivalry.revenge.bonus_percent)) / 100));
  const vault = Math.max(0, Math.min(share, gold - LOOT.defenderFloor));
  const mines = buildings
    .filter((b) => b.type === 'goldmine' && levelNow(b) >= 1)
    .reduce((sum, b) => sum + Math.floor((mineStock(b, levelRow('goldmine', levelNow(b))) * LOOT.minePercent) / 100), 0);
  return { vault, mines, total: vault + mines };
}

function avatarFor(p) {
  return el('span', { class: 'avatar avatar--sm', style: `--avatar: ${p.avatar_color}`, 'aria-hidden': 'true', text: initials(p.name) });
}

function renderAttackSheet() {
  const view = state.attackTab;
  const tab = (key, label) => el('button', {
    class: 'keep-seg__btn', type: 'button', role: 'tab', 'aria-selected': String(view === key),
    onclick: () => { state.attackTab = key; renderSheet(); if (key === 'wild' && !state.wild.loaded) refreshWild(); },
  }, [label]);
  const seg = el('div', { class: 'keep-seg', role: 'tablist', 'aria-label': 'Who to raid' }, [tab('rival', 'Rival'), tab('wild', 'Wild lands')]);
  if (view === 'wild') {
    if (!state.wild.loaded) refreshWild();
    refs.sheet.append(sheetHead('Attack', 'Wild lands: computer villages, as many raids as you like.'), el('div', { class: 'keep-sheet__body' }, [seg, wildPanel()]));
    return;
  }
  const body = el('div', { class: 'keep-sheet__body' });
  if (state.raids.missing) {
    body.append(emptyState({
      title: 'Raids need one database step',
      body: 'Run sql/2026-11-kindlekeep-attacks.sql in the Supabase SQL editor, then reload this page.',
      actionLabel: 'Reload',
      onAction: () => window.location.reload(),
    }));
  } else if (!state.others.length) {
    body.append(emptyState({ title: 'No one to raid yet', body: 'Raids need a second profile with a keep.' }));
  } else {
    body.append(el('div', { class: 'stack-sm' }, state.others.map((other) => el('button', {
      class: 'btn btn--secondary btn--lg btn--block scout-pick',
      type: 'button',
      onclick: () => startScouting(other),
    }, [avatarFor(other), `Scout ${other.name}’s keep`]))));
  }
  const left = raidsLeft();
  body.prepend(seg, el('div', { class: 'ticket-line' }, [
    el('span', { class: 'ticket-line__icon', 'aria-hidden': 'true', text: '🎟️' }),
    el('span', { class: 'ticket-line__text' }, [
      el('b', { class: 'num', text: ticketText(left) }),
      el('span', { text: ` left today. ${ticketHint()}` }),
    ]),
  ]));
  refs.sheet.append(sheetHead('Attack', left
    ? `${ticketText(left)} left. A raid costs one; revenge is free. Scout a keep first; traps stay hidden.`
    : `No raid tickets left. ${ticketHint()}`), body);
}

async function startScouting(other, { revenge = null } = {}) {
  try {
    const keep = await loadKeep(other.id);
    if (!keep.buildings.length) {
      toast(`${other.name} hasn’t started a keep yet. It appears the first time they open ${GAME_NAME} or earn a reward.`, { type: 'info' });
      return;
    }
    state.scouting = { profile: other, buildings: keep.buildings, wallet: keep.wallet, guards: keep.guards, obstacles: keep.obstacles, characters: keep.characters, home: keep.home, loot: lootFor(keep.buildings, keep.wallet, revenge), revenge };
    const day = new Date().toISOString().slice(0, 10);
    notify(other.id, 'visit', { by: state.profile.id }, { key: `visit:${state.profile.id}:${day}` }).catch(() => {});
    closeSheet();
    refs.banner.hidden = false;
    clear(refs.banner).append(
      el('span', { text: revenge
        ? `Revenge on ${other.name}: through their shield, and it doesn’t cost a raid ticket.`
        : `Scouting ${other.name}. Traps stay hidden.` }),
      el('button', { class: 'btn btn--sm btn--secondary', type: 'button', text: 'Back to mine', onclick: () => { stopScouting(); renderTabs(); } }),
    );
    renderRaidBar();
    pushScene();
    scene.fit();
    renderHud();
    renderTabs();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

/** Under a scouted keep: what's there to take, the day's raids, and the way in. */
function renderRaidBar() {
  const s = state.scouting;
  if (!s || state.raid) {
    if (refs.place.dataset.kind === 'raid') { refs.place.hidden = true; delete refs.place.dataset.kind; }
    return;
  }
  if (s.wild) { renderWildBar(s.wild); return; }
  const left = raidsLeft();
  const shielded = !s.revenge && shieldLeft(s.wallet?.shield_until);
  const can = s.revenge ? true : left > 0 && !shielded;
  const preview = trophyPreview(state.wallet.trophies ?? 0, s.wallet?.trophies ?? 0, 3);
  const fail = trophyPreview(0, 0, 0);
  let hint;
  if (s.revenge) hint = `Revenge: 2 stars takes back ${formatNumber(s.revenge.gold_stolen)} + ${BALANCE.rivalry.revenge.bonus_percent}% · 3 stars +${preview.gain} trophies`;
  else if (shielded) hint = `${s.profile.name} is shielded for ${spanText(shielded)}. Nobody can raid them until then.`;
  else if (!left) hint = `No raid tickets left. ${ticketHint()}`;
  else hint = `${formatNumber(s.wallet?.gold ?? 0)} gold in the vault · 🎟️ ${ticketText(left)} (a raid costs one) · 3 stars +${preview.gain}, a failed raid ${fail.gain} trophies`;
  refs.place.hidden = false;
  refs.place.dataset.kind = 'raid';
  clear(refs.place).append(
    el('div', { class: 'keep-place__text' }, [
      el('span', { class: 'keep-place__cost' }, [
        coinIcon(), el('span', { text: '\u00a0Up to\u00a0' }), el('b', { class: 'num', text: formatNumber(s.loot.total) }), el('span', { text: '\u00a0to take' }),
        raidTimeChip(raidTimeOf(s.buildings)),
      ]),
      el('span', { class: `keep-place__hint${can ? '' : ' is-bad'}`, 'data-shield-hint': shielded ? 'true' : null, text: hint }),
    ]),
    el('button', { class: 'btn btn--primary', type: 'button', disabled: !can, onclick: () => { openSheet('deck'); renderTabs(); } }, [shielded ? 'Shielded' : s.revenge ? 'Pick troops' : 'Pick troops']),
  );
}

/**
 * How long a raid on these buildings will last (raidSeconds), from what the
 * server will snapshot: finished buildings that take part in raids (paths,
 * decorations and habit buildings don't).
 */
function raidTimeOf(buildings) {
  return raidSeconds(buildings
    .filter((b) => levelNow(b) >= 1 && state.types.get(b.type)?.in_raids !== false)
    .map((b) => ({ type: b.type, level: levelNow(b) })));
}

/** "⏱ Raid time: 4:00", on the scout bar and the troop picker. */
function raidTimeChip(seconds) {
  return el('span', { class: 'raid-time-chip', title: 'How long the raid lasts: a bigger keep gives you longer.' }, [
    el('span', { 'aria-hidden': 'true', text: '⏱ ' }), 'Raid time: ', el('b', { class: 'num', text: clockText(seconds) }),
  ]);
}

/** Under a scouted Wild lands camp: what it pays, how long the raid lasts, the way in (no ticket). */
function renderWildBar(v) {
  const today = state.wild.data?.today ?? { gold: 0, cap: BALANCE.wild.goldPerDay };
  const pay = wildPayPreview(v.slot, v.power);
  const room = Math.max(0, today.cap - today.gold);
  refs.place.hidden = false;
  refs.place.dataset.kind = 'raid';
  clear(refs.place).append(
    el('div', { class: 'keep-place__text' }, [
      el('span', { class: 'keep-place__cost' }, [
        coinIcon(), el('span', { text: ' Up to ' }), el('b', { class: 'num', text: formatNumber(Math.min(room, pay.gold)) }), el('span', { text: ' gold' }),
        raidTimeChip(v.time),
      ]),
      el('span', { class: 'keep-place__hint', text: `${difficultyOf(v.slot)} · power ${v.power} · no raid ticket · +${pay.xp[0]}–${pay.xp[3]} XP each hero and cards every raid${room <= 0 ? ' · today’s Wild lands gold is all won' : ''}` }),
    ]),
    el('button', { class: 'btn btn--primary', type: 'button', onclick: () => { openSheet('deck'); renderTabs(); } }, ['Pick troops']),
  );
}

function stopScouting() {
  state.scouting = null;
  refs.banner.hidden = true;
  if (refs.place.dataset.kind === 'raid') { refs.place.hidden = true; delete refs.place.dataset.kind; }
  closeSheet();
  pushScene();
  frameKeep();
  renderHud();
}

/* --- Wild lands: computer villages, raided as often as you like --- */

let wildMap = null;
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** "the Bandit camp II", but just "Grimjaw’s stronghold". */
const wildThe = (v) => (v.slot === 'warlord' ? v.name : `the ${v.name}`);

async function loadWild() {
  const [data, rows] = await Promise.all([
    call('game_wild_open', { p_profile: state.profile.id }, 'Couldn’t open the Wild lands.', { timeout: NETWORK_TIMEOUT_MS }),
    read(supabase.from('game_wild_rules').select('rules').eq('id', 1), 'Couldn’t load the Wild lands rules.', { timeout: NETWORK_TIMEOUT_MS }),
  ]);
  state.wild = { loaded: true, missing: false, data, rules: rows[0]?.rules ?? null };
  return data;
}

async function refreshWild() {
  try {
    await loadWild();
  } catch (error) {
    if (NOT_SET_UP.has(error.code)) state.wild = { ...state.wild, loaded: true, missing: true };
    else toast(error.message, { type: 'error' });
  }
  if (state.sheet === 'attack') renderSheet();
}

const profileNames = () => new Map([state.profile, ...state.others].map((p) => [p.id, p.name]));

/** The Attack sheet's Wild lands tab: what it is, today's gold, the board, the way in. */
function wildPanel() {
  const W = state.wild;
  if (W.missing) {
    return emptyState({
      title: 'Wild lands need one database step',
      body: 'Run sql/2026-12-kindlekeep-raids.sql, then sql/2026-12-kindlekeep-wild.sql in the Supabase SQL editor, then reload this page.',
      actionLabel: 'Reload',
      onAction: () => window.location.reload(),
    });
  }
  if (!W.loaded) return skeletonList(3);
  const d = W.data;
  const names = profileNames();
  const best = (b) => (b.best_slot ? `the ${wildName(b.best_slot, b.best_rank)}` : 'nothing yet');
  return el('div', { class: 'stack-sm wild-panel' }, [
    el('p', { class: 'wild-panel__intro', text: 'Computer villages to raid as often as you like: no raid tickets, no trophies, no shields. Every raid pays hero XP and cards; gold too, up to a daily limit, so your habits stay the way to get rich. Beaten villages rebuild a rank stronger, and a new Warlord rises every week.' }),
    el('p', { class: 'wild-panel__gold' }, [coinIcon(), ' Wild lands gold today: ', el('b', { class: 'num', text: `${formatNumber(d.today.gold)} / ${formatNumber(d.today.cap)}` })]),
    el('ul', { class: 'wild-panel__board' }, d.board.map((b) => el('li', {}, [
      el('b', { text: names.get(b.profile_id) ?? 'Someone' }), ` beat ${best(b)}`,
      el('span', { class: 'faint', text: ` · ${plural(b.warlords, 'Warlord')} · ${b.wins} won` }),
    ]))),
    el('button', { class: 'btn btn--primary btn--lg btn--block', type: 'button', text: 'Open the Wild lands map', onclick: (e) => openWildLands(e.currentTarget) }),
  ]);
}

async function openWildLands(button = null) {
  if (button) setBusy(button, true, 'Riding out…');
  try {
    await loadWild();
    if (!wildRulesMatch(state.wild.rules)) {
      throw new KeepError(state.wild.rules && Number(state.wild.rules.version) > BALANCE.wild.version
        ? 'The Wild lands changed since this page loaded. Reload the page.'
        : 'The Wild lands changed in this update and need one database step: run sql/2026-12-kindlekeep-wild.sql in the Supabase SQL editor, then reload.');
    }
  } catch (error) {
    if (button) setBusy(button, false);
    if (NOT_SET_UP.has(error.code)) { state.wild = { ...state.wild, loaded: true, missing: true }; if (state.sheet === 'attack') renderSheet(); return; }
    toast(error.message, { type: 'error' });
    return;
  }
  if (button) setBusy(button, false);
  showWildMap();
}

function showWildMap() {
  if (state.scouting) stopScouting();
  closeSheet();
  scene.suspend(true);
  refs.keep.inert = true;
  wildMap = openWildMap({
    host: document.body,
    data: state.wild.data,
    names: profileNames(),
    me: state.profile.id,
    quality: graphics(),
    coin: coinIcon,
    onScout: (v) => scoutWild(v),
    onReplay: (id) => replayWild(id),
    onClose: () => {
      wildMap = null;
      refs.keep.inert = false;
      scene.suspend(false);
      state.attackTab = 'wild';
      openSheet('attack');
      renderTabs();
    },
  });
}

/** Closes the map without going back to the Attack sheet (a village was picked, a replay opened). */
function leaveWildMap() {
  wildMap?.close({ quiet: true });
  wildMap = null;
  refs.keep.inert = false;
  scene.suspend(false);
}

/** Looks round a Wild lands camp before raiding it: the camp laid out from its seed, traps hidden. */
function scoutWild(v) {
  leaveWildMap();
  const camp = wildLayout({ slot: v.slot, power: v.power, seed: v.seed, week: v.week });
  const name = villageName(v);
  const old = new Date(0).toISOString();
  const boss = camp.defenders.find((d) => d.id === 'hero') ?? null;
  const time = raidSeconds(camp.layout);
  state.scouting = {
    wild: { ...v, name, camp, time },
    profile: { id: null, name, avatar_color: cssVar(`--wild-${v.slot}`) || '#7a2e2e' },
    buildings: camp.layout.map((b) => ({ id: b.id, type: b.type, level: b.level, x: b.x, y: b.y, upgrading_to: null, upgrade_ends_at: null, collected_at: null, created_at: old })),
    guards: camp.defenders.filter((d) => d.id !== 'hero').map((d) => ({ id: d.id, kind: d.kind, post: d.post, ready_at: old })),
    obstacles: [],
    characters: boss ? [{ character: boss.hero, level: boss.level }] : [],
    home: boss?.hero ?? null,
    wallet: null,
    loot: null,
    time,
  };
  refs.banner.hidden = false;
  clear(refs.banner).append(
    el('span', { text: `Scouting ${wildThe(state.scouting.wild)}. Traps stay hidden.` }),
    el('button', { class: 'btn btn--sm btn--secondary', type: 'button', text: 'Back to the map', onclick: () => showWildMap() }),
  );
  renderRaidBar();
  pushScene();
  scene.fit();
  renderHud();
  renderTabs();
}

/** What a Wild lands raid shows: its gold preview (up to what's left of today's cap) and the rewards on the results. */
function wildOpts(v) {
  const today = state.wild.data?.today ?? { gold: 0, cap: BALANCE.wild.goldPerDay };
  const pay = wildPayPreview(v.slot, v.power);
  const room = Math.max(0, today.cap - today.gold);
  return {
    name: v.name,
    back: 'Back to the map',
    goldAt: (pct) => Math.min(room, Math.floor((pay.gold * pct) / 100)),
    beatenLine: () => (v.slot === 'warlord' ? 'The Warlord is down for the week. A new one rises on Monday.' : `It rebuilds a rank stronger: ${wildName(v.slot, v.rank + 1)}.`),
    rewards: (a, r) => {
      const t = r.today ?? today;
      const deck = a.deck?.length ?? state.deck.length;
      const card = a.cards ? characterInfo(a.cards.character) : null;
      return el('ul', { class: 'wild-rewards' }, [
        el('li', {}, ['⭐ ', el('b', { class: 'num', text: `+${a.xp} XP` }), ` for each of your ${deck} hero${deck === 1 ? '' : 'es'}`]),
        card ? el('li', {}, ['🃏 ', el('b', { class: 'num', text: `${a.cards.count}` }), ` ${card.name} card${a.cards.count === 1 ? '' : 's'}${a.cards.new ? ': a new hero!' : ''}`]) : null,
        a.gems ? el('li', {}, ['💎 ', el('b', { class: 'num', text: `${a.gems}` }), ` gem${a.gems === 1 ? '' : 's'} for beating it`]) : null,
        el('li', { class: a.capped || t.gold >= t.cap ? 'is-full' : '' }, [
          coinIcon(), ' Wild lands gold today: ', el('b', { class: 'num', text: `${formatNumber(t.gold)} / ${formatNumber(t.cap)}` }),
          a.capped || t.gold >= t.cap ? el('span', { class: 'faint', text: '. That’s all the gold for today; raids still pay XP and cards.' }) : null,
        ]),
      ]);
    },
  };
}

async function startWildRaid(button) {
  const v = state.scouting?.wild;
  if (!v || !state.deck.length) return;
  setBusy(button, true, 'Marching out…');
  try {
    const server = await loadRules();
    if (rulesBehind(server)) throw new KeepError('Raids changed in this update and need one database step: run sql/2026-12-kindlekeep-raids.sql in the Supabase SQL editor, then reload.');
    if (!rulesMatch(server)) throw new KeepError('Raid rules changed since this page loaded. Reload the page, then raid again.');
    const res = await call('game_wild_start', {
      p_profile: state.profile.id, p_slot: v.slot, p_deck: state.deck, p_layout: v.camp.layout, p_defenders: v.camp.defenders,
    }, 'Couldn’t start the raid.');
    try { localStorage.setItem(deckStore(), JSON.stringify(state.deck)); } catch { /* a convenience only */ }
    closeSheet();
    beginWildRaid(res.raid, v);
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

function beginWildRaid(raid, v) {
  let won = 0;
  renderRaidBar();
  refs.place.hidden = true;
  scene.suspend(true);
  const opts = wildOpts(v);
  state.raid = openRaid({
    ...raidCam(),
    mode: 'live',
    attack: raid,
    P,
    title: v.name,
    subtitle: `${difficultyOf(v.slot)} · power ${v.power} · up to ${formatNumber(opts.goldAt(100))} gold`,
    defs: state.types,
    levels: state.levels,
    flag: state.scouting?.profile.avatar_color,
    inert: refs.keep,
    wild: opts,
    async finish(record) {
      const res = await call('game_wild_finish', {
        p_profile: state.profile.id, p_raid: raid.id, p_deploys: record.deploys, p_destroyed: record.destroyed, p_ticks: record.ticks, p_fallen: record.fallen ?? [],
      }, 'Couldn’t save the raid.');
      if (res?.abandoned) return res;
      if (res?.wallet) setWallet(res.wallet);
      if (res?.today && state.wild.data) state.wild.data.today = res.today;
      won = res?.raid?.stars ?? 0;
      return { attack: res.raid, today: res.today, fought: res.fought };
    },
    onClose() {
      state.raid = null;
      scene.suspend(false);
      if (won > 0) setTimeout(() => life?.react('celebrate'), 600);
      stopScouting();
      renderTabs();
      // back to the map, with the village as it now is
      openWildLands();
    },
  });
}

async function replayWild(id) {
  let row;
  try {
    row = (await read(supabase.from('game_wild_raids').select('*').eq('id', id), 'Couldn’t load that raid.'))[0];
  } catch (error) {
    toast(error.message, { type: 'error' });
    return;
  }
  if (!row?.layout) { toast('That raid’s replay has been cleared: only the last few keep one.', { type: 'info' }); return; }
  if (row.sim_version !== BALANCE.version) toast('This raid was recorded under older rules, so its replay may play out differently.', { type: 'info', duration: 4000 });
  const v = { slot: row.slot, rank: row.rank, power: row.power, week: row.week, name: wildName(row.slot, row.rank, row.week) };
  leaveWildMap();
  scene.suspend(true);
  state.raid = openRaid({
    ...raidCam(),
    mode: 'replay',
    attack: { ...row, gold_stolen: row.gold },
    P,
    title: v.name,
    subtitle: `${row.stars} star${row.stars === 1 ? '' : 's'}, ${row.destruction}%, ${formatNumber(row.gold)} gold`,
    defs: state.types,
    levels: state.levels,
    flag: cssVar(`--wild-${row.slot}`),
    inert: refs.keep,
    wild: wildOpts(v),
    onClose() {
      state.raid = null;
      scene.suspend(false);
      showWildMap();
    },
  });
}

/* --- the deck --- */

const deckStore = () => `streak.keep.deck.${state.profile.id}`;

function ownedHeroes() {
  return [...state.characters].sort((a, b) => {
    const ia = characterInfo(a.character);
    const ib = characterInfo(b.character);
    return RARITIES[ia.rarity].rank - RARITIES[ib.rarity].rank || troopAt(a.character).energy - troopAt(b.character).energy;
  });
}

/** The last deck used (a convenience on this device), or the first eight heroes. */
function startingDeck() {
  const owned = new Set(state.characters.map((c) => c.character));
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(deckStore()) ?? '[]'); } catch { saved = []; }
  const kept = Array.isArray(saved) ? saved.filter((k) => owned.has(k) && k !== state.homeHero) : [];
  return (kept.length ? kept : ownedHeroes().map((c) => c.character).filter((k) => k !== state.homeHero)).slice(0, BALANCE.battle.deckMax);
}

function toggleDeck(key) {
  if (key === state.homeHero) {
    toast(`${characterInfo(key)?.name ?? 'That hero'} is guarding your keep. Bring them back on the Heroes screen to raid with them.`, { type: 'info', duration: 3200 });
    return;
  }
  const i = state.deck.indexOf(key);
  if (i >= 0) state.deck.splice(i, 1);
  else if (state.deck.length >= BALANCE.battle.deckMax) {
    toast(`A raid takes up to ${BALANCE.battle.deckMax} troops. Take one out first.`, { type: 'info', duration: 2600 });
    return;
  } else state.deck.push(key);
  renderSheet();
}

function renderDeckSheet() {
  const target = state.scouting?.profile;
  if (!target) { closeSheet(); return; }
  if (!state.deck.length) state.deck = startingDeck();
  const max = BALANCE.battle.deckMax;
  const grid = el('div', { class: 'deck-grid' }, ownedHeroes().map((c) => {
    const info = characterInfo(c.character);
    const pos = state.deck.indexOf(c.character);
    const t = troopAt(c.character, c.level);
    const home = c.character === state.homeHero;
    return el('button', {
      class: `deck-card${pos >= 0 ? ' is-in' : ''}${home ? ' is-home' : ''}`,
      type: 'button',
      style: `--rarity: var(${RARITIES[info.rarity].token})`,
      'aria-pressed': String(pos >= 0),
      'aria-label': `${info.name}, level ${c.level}, ${t.energy} energy${pos >= 0 ? `, card ${pos + 1} in the deck` : ''}${home ? ', guarding your keep' : ''}`,
      onclick: () => toggleDeck(c.character),
    }, [
      el('span', { class: 'deck-card__cost num', 'aria-hidden': 'true', text: String(t.energy) }),
      pos >= 0 ? el('span', { class: 'deck-card__pos num', 'aria-hidden': 'true', text: String(pos + 1) }) : null,
      characterCanvas(c.character, 56, P),
      el('span', { class: 'deck-card__name', text: shortName(c.character) }),
      el('span', { class: 'deck-card__level num', 'aria-hidden': 'true', text: home ? 'Home' : `Lv ${c.level}` }),
    ]);
  }));
  const avg = state.deck.length
    ? (state.deck.reduce((sum, k) => sum + troopAt(k).energy, 0) / state.deck.length).toFixed(1)
    : '–';
  const left = state.scouting?.revenge || state.scouting?.wild ? 1 : raidsLeft();
  const body = el('div', { class: 'keep-sheet__body' }, [
    el('p', { class: 'deck-time' }, [raidTimeChip(state.scouting.time ?? raidTimeOf(state.scouting.buildings))]),
    bringLine(),
    grid,
    el('p', { class: 'faint keep-hint', text: `Cards come round in the order you pick them; the first four start in your hand. Energy starts at ${BALANCE.battle.energyStart} and refills a point every ${(1 / BALANCE.battle.energyPerSecond).toFixed(1).replace('.0', '')} seconds (faster in the last minute), so send them in waves: a tank first. Specials charge once a hero lands and recharge after each use. Your town hall brings spells and siege.` }),
  ]);
  const foot = el('div', { class: 'keep-sheet__foot' }, [
    el('button', {
      class: 'btn btn--primary btn--lg btn--block',
      type: 'button',
      disabled: !state.deck.length || !left,
      onclick: (e) => startRaid(e.currentTarget),
    }, [state.scouting?.wild ? `Raid ${wildThe(state.scouting.wild)} (free)` : state.scouting?.revenge ? `Take revenge on ${target.name} (free)` : left ? `Raid ${target.name} · 🎟️ 1 of ${left}` : 'No raid tickets left']),
  ]);
  refs.sheet.append(sheetHead('Pick your troops', `${state.deck.length} of ${max} · average ${avg} energy`, {
    onClose: () => { closeSheet(); renderRaidBar(); },
  }), body, foot);
}

/**
 * What your town hall brings into a raid besides the heroes ("You bring: 2
 * fireballs, 1 heal… · 1 battering ram · Charge! every 20s"): used up, they
 * don't come back until the next raid.
 */
function bringLine() {
  const th = townHall();
  const T = toolsFor(th);
  const WORDS = {
    fireball: ['fireball', 'fireballs'], heal: ['heal', 'heals'], lightning: ['lightning bolt', 'lightning bolts'], freeze: ['freeze', 'freezes'],
    rage: ['rage', 'rages'], batteringram: ['battering ram', 'battering rams'], catapult: ['catapult', 'catapults'],
  };
  const words = (k, n) => `${n} ${(WORDS[k] ?? [k, `${k}s`])[n === 1 ? 0 : 1]}`;
  const spells = Object.entries(T.spells).map(([k, n]) => words(k, n));
  const siege = Object.entries(T.siege).map(([k, n]) => words(k, n));
  const next = [1, 2, 3, 4].find((i) => i > th - 1 && (Object.values(BALANCE.spells).some((v) => (v.perRaid[i] ?? 0) > (v.perRaid[th - 1] ?? 0)) || Object.values(BALANCE.siege).some((v) => (v.perRaid[i] ?? 0) > (v.perRaid[th - 1] ?? 0))));
  return el('div', { class: 'bring-line' }, [
    el('p', { class: 'bring-line__what' }, [
      el('b', { text: 'You bring: ' }),
      [...spells, ...siege].join(', ') || 'no spells yet',
      ` · ${BALANCE.charge.name} every ${BALANCE.charge.cooldown}s`,
    ]),
    el('p', { class: 'bring-line__why faint', text: `Spells and siege come from your town hall (level ${th}) and are used up in the raid${next !== undefined ? `; town hall ${next + 1} brings more` : ''}. Hero abilities and Charge! recharge.` }),
  ]);
}

async function loadRules() {
  const rows = await read(supabase.from('game_battle_rules').select('rules').eq('id', 1), 'Couldn’t load the raid rules.');
  return rows[0]?.rules ?? null;
}

async function startRaid(button) {
  if (state.scouting?.wild) { startWildRaid(button); return; }
  const target = state.scouting?.profile;
  const revenge = state.scouting?.revenge ?? null;
  if (!target || !state.deck.length) return;
  // Attacking anyone drops your own shield: ask first.
  const shield = shieldLeft(state.wallet.shield_until);
  if (shield && !(await confirmDialog({
    title: 'Drop your shield?',
    body: `Attacking will drop your shield (${spanText(shield)} left). Continue?`,
    yes: 'Attack anyway',
    no: 'Keep my shield',
  }))) return;
  setBusy(button, true, 'Opening the gates…');
  try {
    // Checked before the raid exists, so a stale page never wastes one of the day's raids.
    const server = await loadRules();
    if (rulesBehind(server)) {
      throw new KeepError('Raids changed in this update and need one database step: run sql/2026-12-kindlekeep-raids.sql in the Supabase SQL editor, then reload.');
    }
    if (!rulesMatch(server)) {
      throw new KeepError('Raid rules changed since this page loaded. Reload the page, then raid again.');
    }
    if (!state.league.missing && state.league.loaded && !rivalryRulesMatch(state.league.rules)) {
      throw new KeepError('Trophy and shield rules changed since this page loaded. Reload the page, then raid again.');
    }
    const args = { p_attacker: state.profile.id, p_defender: target.id, p_deck: state.deck };
    // The revenge argument exists only once the rivalry migration has run.
    if (!state.league.missing) args.p_revenge_of = revenge?.id ?? null;
    const res = await call('game_attack_start', args, revenge ? 'Couldn’t start the revenge.' : 'Couldn’t start the raid.');
    try { localStorage.setItem(deckStore(), JSON.stringify(state.deck)); } catch { /* a convenience only */ }
    if (!revenge) {
      state.raids.today += 1;
      if (Number.isFinite(res.tickets)) state.tickets.left = res.tickets;
      else state.tickets.left = Math.max(0, state.tickets.left - 1);
    }
    state.wallet.shield_until = null;
    renderHud();
    closeSheet();
    beginRaid(res.attack, target);
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

function beginRaid(attack, target) {
  const th = townHall(state.scouting?.buildings ?? []);
  let wonStars = 0;
  renderRaidBar();
  refs.place.hidden = true;
  scene.suspend(true);
  state.raid = openRaid({
    ...raidCam(),
    mode: 'live',
    attack,
    P,
    title: `${target.name}’s keep`,
    subtitle: `${attack.revenge_of ? 'Revenge · ' : ''}Town hall ${th} · up to ${formatNumber(attack.loot_available)} gold`,
    defs: state.types,
    levels: state.levels,
    flag: target.avatar_color,
    inert: refs.keep,
    rivals: { attacker: { trophies: state.wallet.trophies ?? 0 }, defender: { trophies: state.scouting?.wallet?.trophies ?? 0 } },
    async finish(record) {
      const res = await call('game_attack_finish', {
        p_attacker: state.profile.id,
        p_attack: attack.id,
        p_deploys: record.deploys,
        p_destroyed: record.destroyed,
        p_ticks: record.ticks,
        p_fallen: record.fallen ?? [],
      }, 'Couldn’t save the raid.');
      if (res?.wallet) setWallet(res.wallet);
      wonStars = res?.attack?.stars ?? res?.stars ?? 0;
      return res;
    },
    onClose() {
      state.raid = null;
      scene.suspend(false);
      // home from a raid that took a star: the village throws a party
      if (wonStars > 0) setTimeout(() => life?.react('celebrate'), 600);
      stopScouting();
      renderTabs();
      refreshRaids();
      refreshNotifications();
      state.rivalry.at = 0;
    },
  });
}

/* --- the log --- */

const LOG_COLUMNS = 'id, attacker, defender, stars, destruction, gold_stolen, defender_seen_at, created_at, sim_version';
// With the rivalry migration: revenge, trophies, when it ended.
const LOG_COLUMNS_RIVALRY = `${LOG_COLUMNS}, finished_at, revenge_of, revenge_attack, trophies_delta, defender_trophies_delta, shield_hours`;

async function loadRaids() {
  const me = state.profile.id;
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const cols = state.league.missing ? LOG_COLUMNS : LOG_COLUMNS_RIVALRY;
  const [defense, attack, today] = await Promise.all([
    read(supabase.from('game_attacks').select(`${cols}, deploys`).eq('defender', me).eq('status', 'finished')
      .order('created_at', { ascending: false }).limit(30), 'Couldn’t load the defence log.'),
    read(supabase.from('game_attacks').select(cols).eq('attacker', me).eq('status', 'finished')
      .order('created_at', { ascending: false }).limit(30), 'Couldn’t load the attack log.'),
    // The server counts the day in this profile's own timezone; this is the device's, close enough to show.
    // Revenge raids don't count toward the day.
    read(supabase.from('game_attacks').select('id').eq('attacker', me).is('revenge_of', null).gte('created_at', midnight.toISOString()), 'Couldn’t count today’s raids.'),
  ]);
  state.raids = {
    loaded: true,
    missing: false,
    defense,
    attack,
    today: today.length,
    unseen: defense.filter((r) => !r.defender_seen_at).length,
  };
}

async function refreshRaids({ announce = false } = {}) {
  try {
    await loadRaids();
  } catch (error) {
    if (NOT_SET_UP.has(error.code)) state.raids = { ...state.raids, loaded: true, missing: true };
    else toast(error.message, { type: 'error' });
  }
  renderTabs();
  if (state.sheet === 'log' || state.sheet === 'attack') renderSheet();
  if (state.scouting) renderRaidBar();
  if (announce && state.raids.unseen) {
    const fresh = state.raids.defense.filter((x) => !x.defender_seen_at);
    if (!state.raid && !state.battleOpen && !worldMap) showAway(fresh);
    else {
      const r = fresh[0];
      const more = fresh.length > 1 ? ` (and ${plural(fresh.length - 1, 'more raid')})` : '';
      toast(`${nameOf(r.attacker)} raided your keep: ${plural(r.stars, 'star')}, ${r.destruction}%, ${formatNumber(r.gold_stolen)} gold taken${more}. See the Log.`, { type: 'info', duration: 7000 });
    }
  }
}

function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 172800) return 'yesterday';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function logLine(r, side) {
  const score = `${plural(r.stars, 'star')}, ${r.destruction}%`;
  if (r.revenge_of) {
    // "Took back" only for a revenge good enough to take back what was stolen.
    const took = r.stars >= BALANCE.rivalry.revenge.min_stars ? 'took back' : 'took';
    if (side === 'defense' && !r.stars) return `${nameOf(r.attacker)} tried to take revenge — your keep held, ${r.destruction}%`;
    return side === 'defense'
      ? `${nameOf(r.attacker)} took revenge — ${score}, ${took} ${formatNumber(r.gold_stolen)} gold`
      : `Your revenge on ${nameOf(r.defender)} — ${score}, ${took} ${formatNumber(r.gold_stolen)} gold`;
  }
  return side === 'defense'
    ? `${nameOf(r.attacker)} raided you — ${score}, stole ${formatNumber(r.gold_stolen)} gold`
    : `You raided ${nameOf(r.defender)} — ${score}, took ${formatNumber(r.gold_stolen)} gold`;
}

/** Trophies a raid moved for this side, as "+18 🏆" / "−5 🏆", or null if none. */
function trophyText(r, side) {
  const d = side === 'defense' ? r.defender_trophies_delta : r.trophies_delta;
  if (!d) return null;
  return `${d > 0 ? '+' : '−'}${Math.abs(d)} 🏆`;
}

/** Can this raid on me still be answered? Once, within the hours, with a star. */
function revengeOpen(r) {
  if (state.league.missing || !r || r.revenge_of || r.revenge_attack || r.stars < 1 || r.defender !== state.profile.id) return false;
  const ended = Date.parse(r.finished_at ?? r.created_at);
  return Date.now() - ended < BALANCE.rivalry.revenge.hours * 3600000;
}

/**
 * Does this raid still have its replay? The server keeps only the newest
 * few finished raids' recordings (BALANCE.rivalry.replays_kept) and trims
 * the rest when a raid ends; the same rule, worked out from the log.
 */
function hasReplay(r) {
  if (state.league.missing) return true;
  const when = (x) => Date.parse(x.finished_at ?? x.created_at);
  const newest = [...state.raids.defense, ...state.raids.attack]
    .sort((a, b) => when(b) - when(a))
    .slice(0, BALANCE.rivalry.replays_kept);
  return newest.some((x) => x.id === r.id);
}

function revengeCount() {
  return state.raids.defense.filter(revengeOpen).length;
}

/** Revenge's time left on a raid, as "23h 10m". */
function revengeLeft(r) {
  return spanText(Date.parse(r.finished_at ?? r.created_at) + BALANCE.rivalry.revenge.hours * 3600000 - Date.now());
}

function renderLogSheet() {
  const view = state.logView;
  const tab = (key, label, count) => el('button', {
    class: 'keep-seg__btn',
    type: 'button',
    role: 'tab',
    'aria-selected': String(view === key),
    onclick: () => { state.logView = key; renderSheet(); markSeen(); },
  }, [label, count ? el('span', { class: 'keep-seg__dot', 'aria-label': `${count} new` }) : null]);
  const body = el('div', { class: 'keep-sheet__body' }, [
    el('div', { class: 'keep-seg', role: 'tablist', 'aria-label': 'Which raids' }, [
      tab('defense', 'Defence log', state.raids.unseen),
      tab('attack', 'Attack log', 0),
    ]),
  ]);
  if (state.raids.missing) {
    body.append(emptyState({ title: 'Raids need one database step', body: 'Run sql/2026-11-kindlekeep-attacks.sql in the Supabase SQL editor, then reload this page.' }));
  } else if (!state.raids.loaded) {
    body.append(skeletonList(3));
  } else {
    const rows = state.raids[view];
    if (!rows.length) {
      body.append(view === 'defense'
        ? emptyState({ title: 'No one has raided you yet', body: 'When someone does, it shows here with a replay, so you can see how they got in.' })
        : emptyState({ title: 'You haven’t raided anyone yet', body: 'Scout a keep and send in your heroes.', actionLabel: 'Attack', onAction: () => onTab('attack') }));
    } else {
      body.append(el('ul', { class: 'raid-log' }, rows.map((r) => {
        const who = profileOf(view === 'defense' ? r.attacker : r.defender);
        const fresh = view === 'defense' && !r.defender_seen_at;
        const trophies = trophyText(r, view);
        const answered = view === 'defense' && r.revenge_attack ? state.raids.attack.find((x) => x.id === r.revenge_attack) : null;
        return el('li', { class: `raid-log__row${fresh ? ' is-new' : ''}${state.focusRaid === r.id ? ' is-focus' : ''}`, 'data-raid': r.id }, [
          who ? avatarFor(who) : el('span', { class: 'avatar avatar--sm', 'aria-hidden': 'true', text: '?' }),
          el('div', { class: 'raid-log__text' }, [
            el('span', { class: 'raid-log__line', text: logLine(r, view) }),
            el('span', { class: 'raid-log__meta' }, [
              el('span', { class: 'raid-log__stars', 'aria-hidden': 'true', text: '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) }),
              ` ${ago(r.created_at)}`,
              trophies ? el('span', { class: 'raid-log__trophies num', text: ` · ${trophies}` }) : null,
              r.revenge_of ? el('span', { class: 'raid-log__tag', text: 'Revenge' }) : null,
              fresh ? el('span', { class: 'raid-log__new', text: ' · new' }) : null,
            ]),
            view === 'defense' && r.revenge_attack
              ? el('span', { class: 'raid-log__revenged', text: `Revenge taken ✓${answered ? ` · ${'★'.repeat(answered.stars)}${'☆'.repeat(3 - answered.stars)}` : ''}` })
              : null,
            view === 'defense' && rows.indexOf(r) < 3 && defenseTip(r)
              ? el('span', { class: 'raid-log__tip' }, [el('span', { 'aria-hidden': 'true', text: '💡 ' }), defenseTip(r)])
              : null,
          ]),
          el('div', { class: 'raid-log__actions' }, [
            revengeOpen(r) ? el('button', {
              class: 'btn btn--sm btn--primary raid-log__revenge',
              type: 'button',
              title: `Revenge lasts ${revengeLeft(r)} more`,
              onclick: () => startRevenge(r),
            }, ['🔥 Revenge', el('small', { class: 'raid-log__left', text: revengeLeft(r) })]) : null,
            hasReplay(r)
              ? el('button', { class: 'btn btn--sm btn--secondary', type: 'button', text: 'Watch replay', onclick: (e) => watchReplay(r, e.currentTarget) })
              : el('span', { class: 'raid-log__noreplay', title: `Only the last ${BALANCE.rivalry.replays_kept} raids keep a replay`, text: 'No replay' }),
          ]),
        ]);
      })));
    }
  }
  refs.sheet.append(sheetHead('Log', revengeCount()
    ? `${plural(revengeCount(), 'revenge')} waiting. Each lasts ${BALANCE.rivalry.revenge.hours} hours.`
    : 'Every raid, both ways. Replays show exactly how it went.'), body);
  if (state.focusRaid) {
    const row = body.querySelector(`[data-raid="${state.focusRaid}"]`);
    state.focusRaid = null;
    requestAnimationFrame(() => row?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }));
  }
}

let marking = false;
async function markSeen() {
  if (marking || state.logView !== 'defense' || !state.raids.unseen) return;
  marking = true;
  try {
    await call('game_mark_defenses_seen', { p_profile: state.profile.id }, 'Couldn’t mark the raids as seen.');
    state.raids.unseen = 0;   // the rows keep their "new" until the log next loads
    refreshNotifications();   // the bell's raid lines were marked read with them
    renderTabs();
    if (state.sheet === 'log') renderSheet();
  } catch (error) {
    toast(error.message, { type: 'error' });
  } finally {
    marking = false;
  }
}

async function watchReplay(row, button) {
  if (button) setBusy(button, true, 'Loading…');
  try {
    const [full] = await read(supabase.from('game_attacks').select('*').eq('id', row.id), 'Couldn’t load that replay.');
    if (button?.isConnected) setBusy(button, false);
    if (!full) throw new KeepError('That raid isn’t there any more.');
    if (!full.layout?.length) throw new KeepError(`Only the last ${BALANCE.rivalry.replays_kept} raids keep a replay. This one’s result is still in the Log.`);
    scene.suspend(true);
    const mine = full.defender === state.profile.id;
    const line = mine
      ? `${nameOf(full.attacker)} raided you`
      : full.attacker === state.profile.id ? `You raided ${nameOf(full.defender)}` : `${nameOf(full.attacker)} raided ${nameOf(full.defender)}`;
    state.raid = openRaid({
      ...raidCam(),
      mode: 'replay',
      attack: full,
      P,
      title: `Replay · ${line}`,
      subtitle: `${plural(full.stars, 'star')}, ${full.destruction}%, ${formatNumber(full.gold_stolen)} gold`,
      defs: state.types,
      levels: state.levels,
      flag: profileOf(full.defender)?.avatar_color ?? null,
      inert: refs.keep,
      onClose() { state.raid = null; scene.suspend(false); },
    });
  } catch (error) {
    if (button?.isConnected) setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/* ============================================================ defenders == */

/** A guard post's guards, and (on your own keep) training more. */
function guardSection(b, scouting) {
  const list = (scouting ? scouting.guards : state.guards) ?? [];
  const here = list.filter((g) => g.post === b.id);
  const cap = levelRow('guardpost', levelNow(b))?.capacity ?? 0;
  const box = el('section', { class: 'guard-box', 'aria-label': 'Guards' }, [
    el('h3', { class: 'guard-box__title' }, ['Guards ', el('span', { class: 'num', text: `${here.length}/${cap}` })]),
  ]);
  if (state.defenders.missing) {
    box.append(el('p', { class: 'keep-reason', text: 'Guards need one database step: run sql/2026-12-kindlekeep-defenders.sql in the Supabase SQL editor, then reload.' }));
    return box;
  }
  const now = Date.now();
  box.append(el('ul', { class: 'guard-list' }, here.length
    ? here.map((g) => {
        const ready = guardReady(g, now);
        return el('li', { class: `guard-chip${ready ? '' : ' is-training'}` }, [
          characterCanvas(g.kind, 30, P),
          el('span', { class: 'guard-chip__name', text: GUARDS[g.kind]?.name ?? g.kind }),
          ready ? null : el('small', { class: 'guard-chip__time num', 'data-guard-countdown': g.id, text: formatDuration((Date.parse(g.ready_at) - now) / 1000) }),
        ]);
      })
    : [el('li', { class: 'faint', text: 'No guards here yet.' })]));
  if (scouting) return box;
  const th = townHall();
  for (const t of state.guardTypes.values()) {
    const why = t.town_hall > th
      ? `Needs town hall ${t.town_hall}`
      : here.length >= cap ? 'The post is full. Upgrade it to house more.'
        : state.wallet.gold < t.cost ? `You need ${formatNumber(t.cost - state.wallet.gold)} more gold.` : null;
    box.append(el('div', { class: 'guard-train' }, [
      el('button', {
        class: 'btn btn--secondary',
        type: 'button',
        disabled: Boolean(why),
        'aria-label': `Train a ${t.name.toLowerCase()} for ${t.cost} gold`,
        onclick: (e) => trainGuard(b, t, e.currentTarget),
      }, [`${GUARDS[t.kind]?.icon ?? ''} Train · `, coinIcon(), ` ${formatNumber(t.cost)}`]),
      el('span', { class: 'guard-train__what' }, [
        el('b', { text: t.name }),
        el('span', { class: why ? 'keep-reason' : 'faint', text: why ?? `${GUARDS[t.kind]?.blurb ?? ''} Trains in ${formatDuration(t.train_seconds)}.` }),
      ]),
    ]));
  }
  return box;
}

/** At a builder's hut: how many builders, and hiring the next one for gems. */
function builderSection() {
  const K = BALANCE.keep.builders;
  const has = builders();
  const box = el('div', { class: 'guard-box builder-box' }, [
    el('p', { class: 'guard-box__title' }, [el('b', { text: `Builders: ${has} of ${K.max}` }), ` · ${builders() - busyBuilders()} free now`]),
  ]);
  if (has < K.max) {
    const gems = K.gems[has - K.start];
    box.append(el('button', {
      class: 'btn btn-game btn-game--blue btn-game--small', type: 'button', disabled: state.wallet.gems < gems,
      onclick: (e) => hireBuilder(e.currentTarget),
    }, [`Hire a builder · 💎 ${gems}`]));
    if (state.wallet.gems < gems) box.append(el('p', { class: 'keep-reason', text: `You have ${state.wallet.gems} gems. Chests sometimes hold more.` }));
  } else {
    box.append(el('p', { class: 'faint', text: 'Every builder there is lives here. Four things can be built at once.' }));
  }
  return box;
}

async function hireBuilder(button) {
  setBusy(button, true, 'Hiring…');
  try {
    const r = await call('game_hire_builder', { p_profile: state.profile.id }, 'Couldn’t hire a builder.');
    state.wallet.builders = r.builders;
    setWallet(r.wallet);
    keepSound.play('levelup', { volume: 0.5 });
    toast(`A new builder moved in. ${r.builders} can build at once now.`, { type: 'success' });
    renderSheet();
  } catch (error) {
    if (button.isConnected) setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

async function trainGuard(post, type, button) {
  setBusy(button, true, 'Training…');
  try {
    const res = await call('game_train_guard', { p_profile: state.profile.id, p_post: post.id, p_kind: type.kind }, 'Couldn’t train the guard.');
    state.guards = [...state.guards, res.guard];
    setWallet(res.wallet);
    toast(`${type.name} in training: on duty in ${formatDuration((Date.parse(res.guard.ready_at) - Date.now()) / 1000)}.`, { type: 'success' });
    renderSheet();
  } catch (error) {
    if (button.isConnected) setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/** On a hero's card: keep it home to defend, or bring it back to the army. */
function homeRow(key) {
  const home = state.homeHero === key;
  const other = state.homeHero && !home ? characterInfo(state.homeHero)?.name : null;
  return el('div', { class: `hero-home${home ? ' is-home' : ''}` }, [
    el('span', { class: 'hero-home__icon', 'aria-hidden': 'true', text: '🏠' }),
    el('span', { class: 'hero-home__text', text: home
      ? 'Guarding your keep: it fights raiders there, and can’t join your raids.'
      : `Keep it home and it defends your keep when you’re raided, but can’t join your raids.${other ? ` ${other} comes back to the army.` : ''}` }),
    el('button', {
      class: `btn ${home ? 'btn--secondary' : 'btn--primary'}`,
      type: 'button',
      onclick: (e) => setHomeHero(home ? null : key, key, e.currentTarget),
    }, [home ? 'Bring back to the army' : 'Keep home to defend']),
  ]);
}

async function setHomeHero(hero, shown, button) {
  setBusy(button, true, 'Saving…');
  try {
    await call('game_set_home_hero', { p_profile: state.profile.id, p_hero: hero }, 'Couldn’t change the home defender.');
    state.homeHero = hero;
    if (hero) state.deck = state.deck.filter((k) => k !== hero);
    toast(hero ? `${characterInfo(hero)?.name} is guarding your keep.` : `${characterInfo(shown)?.name} is back with the army.`, { type: 'success' });
    if (refs.heroModal.open) openHero(shown);
    if (state.sheet === 'heroes') renderSheet();
  } catch (error) {
    if (button.isConnected) setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/**
 * After a raid on you: where it came from, and what would have met it.
 * Worked out from the raid's drops and your keep as it stands now.
 */
function defenseTip(r) {
  const drops = (r?.deploys ?? []).filter((d) => !d.ability && Number.isFinite(d.x));
  if (!drops.length) return null;
  const mid = BALANCE.battle.margin + BALANCE.battle.plot / 2;
  const ax = drops.reduce((n, d) => n + d.x, 0) / drops.length - mid;
  const ay = drops.reduce((n, d) => n + d.y, 0) / drops.length - mid;
  const side = Math.abs(ax) >= Math.abs(ay) ? (ax < 0 ? 'west' : 'east') : (ay < 0 ? 'north' : 'south');
  const half = BALANCE.battle.plot / 2;
  const onSide = state.buildings.filter((b) => {
    if (!DEFENSES.has(b.type) || b.type === 'townhall' || levelNow(b) < 1) return false;
    const def = state.types.get(b.type);
    const x = b.x + (def?.width ?? 2) / 2 - half;
    const y = b.y + (def?.height ?? 2) / 2 - half;
    return side === 'west' ? x < -2 : side === 'east' ? x > 2 : side === 'north' ? y < -2 : y > 2;
  });
  const lines = [onSide.length
    ? `Most troops came from the ${side}. Upgrading the ${typeName(onSide[0].type).toLowerCase()} there would hit them harder.`
    : `Most troops came from the ${side}, where you have no tower. Add one there.`];
  const flew = drops.some((d) => BALANCE.troops[d.card]?.flying);
  const broke = drops.some((d) => BALANCE.troops[d.card]?.targets === 'walls');
  if (flew && !state.buildings.some((b) => b.type === 'watchtower')) {
    lines.push(townHall() >= (unlockAt('watchtower') ?? 2) ? 'They flew over your walls: a watchtower shoots flyers first.' : 'They flew over your walls: archer towers hit flyers, cannons can’t.');
  } else if (broke) {
    lines.push('They broke through your walls: stone and iron walls take far more.');
  }
  return lines.join(' ');
}


/* ============================================================ rivalry == */

/* --- the HUD's chips: league and trophies, a shield's countdown --- */

function renderChips() {
  if (!refs.chips) return;
  clear(refs.chips);
  if (state.league.missing) return;
  const s = state.scouting;
  const trophies = (s ? s.wallet?.trophies : state.wallet.trophies) ?? 0;
  const league = leagueOf(trophies);
  const chip = el('button', {
    class: 'keep-chip keep-chip--league',
    type: 'button',
    'aria-label': `${s ? `${s.profile.name}: ` : ''}${league.name} league, ${trophies} trophies. Open the rivalry.`,
    title: 'Rivalry, seasons and achievements',
    onclick: () => { exitBuildMode(); if (state.scouting) stopScouting(); openSheet('rivalry'); },
  }, [leagueBadge(league.key, 24), el('b', { class: 'num', text: formatNumber(trophies) })]);
  const rewards = state.league.unclaimed.length + achievementsToClaim();
  if (!s && rewards) chip.append(el('span', { class: 'keep-chip__dot', 'aria-hidden': 'true' }));
  refs.chips.append(chip);
  if (!s && state.happiness) {
    const H = BALANCE.keep.happiness;
    const score = state.happiness.score;
    const face = score >= H.happy ? '😊' : score < H.unhappy ? '☹️' : '🙂';
    refs.chips.append(el('button', {
      class: `keep-chip keep-chip--mood${score >= H.happy ? ' is-happy' : score < H.unhappy ? ' is-sad' : ''}`,
      type: 'button',
      'aria-label': `Village happiness ${score} of 100${state.villagers ? `, ${state.villagers} villagers` : ''}. What it's made of.`,
      title: 'How happy the village is',
      onclick: () => explainHappiness(),
    }, [el('span', { class: 'keep-chip__icon', 'aria-hidden': 'true', text: face }), el('b', { class: 'num', text: String(score) })]));
  }
  const left = shieldLeft(s ? s.wallet?.shield_until : state.wallet.shield_until);
  if (left) {
    refs.chips.append(el('span', {
      class: 'keep-chip keep-chip--shield',
      title: s ? `${s.profile.name} is shielded: nobody can raid them, except for revenge.` : 'Shielded: nobody can raid you, except for revenge. Attacking drops it.',
      role: 'timer',
    }, [el('span', { class: 'keep-chip__icon', 'aria-hidden': 'true', text: '🛡️' }), el('b', { class: 'num', 'data-shield': 'true', text: spanText(left) })]));
  }
}

function achievementsToClaim() {
  // The bell's poll is the freshest count; the sheet's data is up to a minute old.
  if (state.league.achievementsWaiting !== undefined) return state.league.achievementsWaiting;
  const d = state.rivalry.data;
  return d ? d.achievements.filter((a) => a.profile === state.profile.id && !a.claimed).length : 0;
}

/* --- a question, in the game's own dialog --- */

function confirmDialog({ title, body, yes, no }) {
  return new Promise((resolve) => {
    let answer = false;
    const dialog = el('dialog', { class: 'modal keep-confirm', 'aria-labelledby': 'keep-confirm-title' }, [
      el('div', { class: 'modal__head' }, [el('h2', { class: 'modal__title', id: 'keep-confirm-title', text: title })]),
      el('div', { class: 'modal__body' }, [el('p', { text: body })]),
      el('div', { class: 'modal__foot' }, [
        el('button', { class: 'btn btn--ghost', type: 'button', text: no, onclick: () => dialog.close() }),
        el('button', { class: 'btn btn--primary', type: 'button', text: yes, onclick: () => { answer = true; dialog.close(); } }),
      ]),
    ]);
    dialog.addEventListener('close', () => { dialog.remove(); resolve(answer); });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('.btn--primary').focus();
  });
}

/* --- revenge --- */

/** Answers a raid on you: scouts the raider with the revenge rules on. */
async function startRevenge(rowOrId) {
  let row = typeof rowOrId === 'string' ? state.raids.defense.find((r) => r.id === rowOrId) : rowOrId;
  try {
    if (!row || row.finished_at === undefined) {
      const rows = await read(supabase.from('game_attacks').select(LOG_COLUMNS_RIVALRY).eq('id', typeof rowOrId === 'string' ? rowOrId : row.id), 'Couldn’t load that raid.');
      row = rows[0];
    }
    if (!row) throw new KeepError('That raid isn’t there any more.');
    if (!revengeOpen(row)) {
      throw new KeepError(row.revenge_attack ? 'You’ve already taken revenge for that raid.'
        : row.revenge_of ? 'A revenge can’t be answered with another one.'
          : row.stars < 1 ? 'That raid didn’t get a star, so there’s nothing to take back.'
            : `Revenge lasts ${BALANCE.rivalry.revenge.hours} hours, and that raid is older.`);
    }
    const raider = profileOf(row.attacker);
    if (!raider) throw new KeepError('That profile isn’t here any more.');
    closeAway();
    if (state.scouting) stopScouting();
    await startScouting(raider, { revenge: row });
    renderTabs();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

/* --- "While you were away…" --- */

let away = null;

function closeAway() {
  if (!away) return;
  const { screen, inerted } = away;
  away = null;
  // the villagers come out: repairs and sweeping after a loss, a party after a defence
  if (awayReaction) { life?.react(awayReaction); awayReaction = null; }
  screen.dataset.leaving = 'true';
  setTimeout(() => {
    screen.remove();
    for (const node of inerted) node.inert = false;
  }, reducedMotion() ? 0 : 220);
}

/**
 * The raids on you since you last looked, all at once, before anything
 * else: who, how badly, what it cost, and the way back at them.
 */
function showAway(rows) {
  if (away || !rows.length) return;
  const shown = rows.slice(0, 3);
  const lost = rows.reduce((n, r) => n + (r.gold_stolen ?? 0), 0);
  const trophies = rows.reduce((n, r) => n + (r.defender_trophies_delta ?? 0), 0);
  const shield = shieldLeft(state.wallet.shield_until);
  const raider = profileOf(rows[0].attacker);
  const list = el('ul', { class: 'keep-away__list' }, shown.map((r) => {
    const who = profileOf(r.attacker);
    return el('li', { class: 'keep-away__raid' }, [
      who ? avatarFor(who) : el('span', { class: 'avatar avatar--sm', 'aria-hidden': 'true', text: '?' }),
      el('div', { class: 'keep-away__what' }, [
        el('b', { text: r.revenge_of ? `${nameOf(r.attacker)} took revenge` : `${nameOf(r.attacker)} raided you` }),
        el('span', { class: 'keep-away__stars', 'aria-label': plural(r.stars, 'star'), text: '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) }),
        el('span', { class: 'keep-away__cost num', text: `−${formatNumber(r.gold_stolen)} gold${r.defender_trophies_delta ? ` · ${r.defender_trophies_delta > 0 ? '+' : '−'}${Math.abs(r.defender_trophies_delta)} 🏆` : ''} · ${ago(r.created_at)}` }),
      ]),
      el('div', { class: 'keep-away__acts' }, [
        hasReplay(r) ? el('button', { class: 'btn btn--sm btn--secondary', type: 'button', text: 'Watch replay', onclick: (e) => { closeAway(); watchReplay(r, e.currentTarget); } }) : null,
        revengeOpen(r) ? el('button', { class: 'btn btn--sm btn--primary', type: 'button', text: '🔥 Revenge', onclick: () => startRevenge(r) }) : null,
      ]),
    ]);
  }));
  awayReaction = rows[0].stars ? 'repair' : 'celebrate';
  const screen = el('div', { class: 'keep-away', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'keep-away-title' }, [
    el('div', { class: 'keep-away__card' }, [
      el('p', { class: 'keep-away__kicker', text: 'While you were away…' }),
      el('h2', { class: 'keep-away__title', id: 'keep-away-title', text: rows.length === 1 ? `${raider?.name ?? 'Someone'} raided your keep` : `${rows.length} raids on your keep` }),
      el('div', { class: 'keep-away__sum' }, [
        el('span', { class: 'keep-away__lost' }, [coinIcon(), el('b', { class: 'num', text: `−${formatNumber(lost)}` }), ' gold']),
        trophies ? el('span', { class: 'keep-away__lost' }, [el('b', { class: 'num', text: `${trophies > 0 ? '+' : '−'}${Math.abs(trophies)}` }), ' trophies']) : null,
      ]),
      list,
      rows.length > shown.length ? el('p', { class: 'keep-away__more', text: `And ${plural(rows.length - shown.length, 'more raid')} in the Log.` }) : null,
      defenseTip(rows[0]) ? el('p', { class: 'keep-away__tip' }, [el('span', { 'aria-hidden': 'true', text: '💡 ' }), defenseTip(rows[0])]) : null,
      shield ? el('p', { class: 'keep-away__shield', text: `🛡️ Your keep is shielded for ${spanText(shield)}. Attacking anyone drops it.` }) : null,
      el('div', { class: 'keep-away__foot' }, [
        el('button', { class: 'btn btn--ghost', type: 'button', text: 'See the Log', onclick: () => { closeAway(); state.logView = 'defense'; openSheet('log'); } }),
        el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: 'Back to my keep', onclick: () => closeAway() }),
      ]),
    ]),
  ]);
  const inerted = [];
  for (const child of document.body.children) {
    if (child.classList.contains('toast-region') || child.inert) continue;
    child.inert = true;
    inerted.push(child);
  }
  document.body.append(screen);
  away = { screen, inerted };
  screen.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeAway(); } });
  requestAnimationFrame(() => screen.querySelector('.btn--primary')?.focus({ preventScroll: true }));
  keepSound.play('lose');
  state.logView = 'defense';
  markSeen();
}

/* --- the season --- */

/** ?debug=1&now=2026-12-01T09:00 runs the season check at a fake time (a test database only allows it). */
function fakeNow() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('debug') !== '1' || !params.get('now')) return null;
  const t = new Date(params.get('now'));
  return Number.isFinite(t.valueOf()) ? t.toISOString() : null;
}

/**
 * Closes last month's season if this is the first open of a new one, and
 * clears old notifications: no cron job on the free plan. One call.
 */
async function loadLeague() {
  try {
    const args = { p_profile: state.profile.id };
    const now = fakeNow();
    if (now) args.p_now = now;
    const res = await call('game_season_check', args, 'Couldn’t open this season.', T);
    state.league = {
      loaded: true,
      missing: false,
      season: res.season,
      endsAt: res.ends_at,
      now: res.now,
      unclaimed: res.unclaimed ?? [],
      rules: res.rules,
      stale: !rivalryRulesMatch(res.rules),
    };
    if (res.wallet) setWallet(res.wallet);
  } catch (error) {
    state.league = { ...state.league, loaded: true, missing: NOT_SET_UP.has(error.code), error: error.message };
  }
  renderHud();
}

function seasonEndsText() {
  const L = state.league;
  if (!L.endsAt) return '';
  const now = L.now ? Date.parse(L.now) : Date.now();
  return `ends in ${spanText(Date.parse(L.endsAt) - now)}`;
}

/* --- chests: seasons and achievements --- */

function applyCards(cards = []) {
  for (const card of cards) {
    const c = state.characters.find((x) => x.character === card.character);
    if (c) c.pieces = (c.pieces ?? 0) + (card.new ? card.count - 1 : card.count);
    else state.characters.push({ profile_id: state.profile.id, character: card.character, level: 1, pieces: Math.max(0, card.count - 1), xp: 0 });
  }
}

async function claimSeason(season, button) {
  if (button) setBusy(button, true, 'Opening…');
  try {
    const res = await call('game_claim_season', { p_profile: state.profile.id, p_season: season }, 'Couldn’t open that chest.', T);
    const league = LEAGUES.find((l) => l.key === res.chest.league);
    state.league.unclaimed = state.league.unclaimed.filter((u) => u.season !== season);
    applyCards(res.chest.cards);
    if (state.rivalry.data) {
      for (const h of state.rivalry.data.history) if (h.season === season && h.profile === state.profile.id) h.claimed = true;
    }
    await openChest({ ...res.chest, kicker: `🏆 ${seasonName(season)} season`, title: `${league?.name ?? ''} league chest` });
    setWallet(res.wallet);
    refreshNotifications();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
  if (state.sheet) renderSheet();
  renderHud();
}

async function claimAchievement(key, button) {
  if (button) setBusy(button, true, 'Opening…');
  try {
    const res = await call('game_claim_achievement', { p_profile: state.profile.id, p_key: key }, 'Couldn’t open that chest.', T);
    const info = achievementInfo(key);
    applyCards(res.chest.cards);
    const row = state.rivalry.data?.achievements.find((a) => a.profile === state.profile.id && a.key === key);
    if (row) row.claimed = true;
    await openChest({ ...res.chest, kicker: '🎁 Achievement', title: info?.name ?? 'Achievement' });
    setWallet(res.wallet);
    refreshNotifications();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
  if (state.sheet) renderSheet();
  renderHud();
}

/* --- the Rivalry sheet --- */

const RIVALRY_STALE_MS = 60 * 1000;
const METRIC_ICON = {
  raid_wins: '⚔️', three_stars: '⭐', revenges: '🔥', gold_stolen: '💰', defenses_held: '🛡️', peak_trophies: '🏆',
  habit_streak: '📅', levels_won: '🗺️', prestige: '✨', endless_best: '🌊', daily_wins: '📆', weekly_wins: '🐉', seasons: '🏅',
};

async function loadRivalry(otherId) {
  try {
    const data = await call('game_rivalry', { p_profile: state.profile.id, p_other: otherId }, 'Couldn’t load the rivalry.', T);
    state.rivalry = { loaded: true, other: otherId, data, at: Date.now(), error: null };
  } catch (error) {
    state.rivalry = { ...state.rivalry, loaded: true, other: otherId, error: error.message, missing: NOT_SET_UP.has(error.code) };
  }
  if (state.sheet === 'rivalry') renderSheet();
  renderChips();
}

function rivalryTabs() {
  const tab = (key, label, dot) => el('button', {
    class: 'keep-seg__btn', type: 'button', role: 'tab', 'aria-selected': String(state.rivalryView === key),
    onclick: () => { state.rivalryView = key; renderSheet(); },
  }, [label, dot ? el('span', { class: 'keep-seg__dot', 'aria-label': `${dot} to open` }) : null]);
  return el('div', { class: 'keep-seg keep-seg--3', role: 'tablist', 'aria-label': 'Rivalry' }, [
    tab('rivals', 'Rivals', 0),
    tab('season', 'Season', state.league.unclaimed.length),
    tab('achievements', 'Achievements', achievementsToClaim()),
  ]);
}

function renderRivalrySheet() {
  const L = state.league;
  const body = el('div', { class: 'keep-sheet__body' });
  const head = sheetHead('Rivalry', L.season ? `${seasonName(L.season)} season · ${seasonEndsText()}` : 'Trophies, seasons and achievements');
  if (L.missing || state.rivalry.missing) {
    body.append(emptyState({
      title: 'The rivalry needs one database step',
      body: 'Run sql/2026-12-kindlekeep-rivalry.sql in the Supabase SQL editor, then reload this page.',
      actionLabel: 'Reload',
      onAction: () => window.location.reload(),
    }));
    refs.sheet.append(head, body);
    return;
  }
  if (!state.others.length) {
    body.append(emptyState({ title: 'No rival yet', body: 'The rivalry needs a second profile with a keep.' }));
    refs.sheet.append(head, body);
    return;
  }
  const other = state.others.find((o) => o.id === state.rivalry.other) ?? state.others[0];
  const R = state.rivalry;
  if (!R.loaded || R.other !== other.id || (Date.now() - R.at > RIVALRY_STALE_MS && !R.loading)) {
    R.loading = true;
    loadRivalry(other.id).finally(() => { state.rivalry.loading = false; });
    if (!R.data || R.other !== other.id) {
      body.append(rivalryTabs(), skeletonList(3));
      refs.sheet.append(head, body);
      return;
    }
  }
  if (R.error && !R.data) {
    body.append(emptyState({ title: 'Couldn’t load the rivalry', body: R.error, actionLabel: 'Try again', onAction: () => { state.rivalry.at = 0; state.rivalry.loaded = false; renderSheet(); } }));
    refs.sheet.append(head, body);
    return;
  }
  body.append(rivalryTabs());
  if (state.others.length > 1) {
    body.append(el('div', { class: 'keep-rival-pick', role: 'group', 'aria-label': 'Rival' }, state.others.map((o) => el('button', {
      class: 'keep-rival-pick__btn', type: 'button', 'aria-pressed': String(o.id === other.id),
      onclick: () => { state.rivalry.other = o.id; state.rivalry.at = 0; renderSheet(); },
    }, [avatarFor(o), o.name]))));
  }
  if (state.rivalryView === 'season') body.append(...seasonView(other));
  else if (state.rivalryView === 'achievements') body.append(...achievementsView(other));
  else body.append(...headToHead(other));
  refs.sheet.append(head, body);
}

function headToHead(other) {
  const d = state.rivalry.data;
  const me = d.me;
  const them = d.them;
  const side = (p, s) => el('div', { class: 'rival-score__side' }, [
    leagueBadge(leagueOf(s.trophies).key, 44),
    el('span', { class: 'rival-score__name', text: p.name }),
  ]);
  const score = el('div', { class: 'rival-score', role: 'img', 'aria-label': `Raids won: ${state.profile.name} ${me.raid_wins}, ${other.name} ${them.raid_wins}` }, [
    side(state.profile, me),
    el('div', { class: 'rival-score__big num' }, [
      el('b', { class: me.raid_wins > them.raid_wins ? 'is-lead' : '', text: String(me.raid_wins) }),
      el('i', { text: '–' }),
      el('b', { class: them.raid_wins > me.raid_wins ? 'is-lead' : '', text: String(them.raid_wins) }),
    ]),
    side(other, them),
  ]);
  const pct = (won, tried) => (tried ? `${Math.round((100 * won) / tried)}%` : '–');
  const rows = [
    ['Raids won', me.raid_wins, them.raid_wins, formatNumber],
    ['Gold stolen', me.gold_stolen, them.gold_stolen, formatNumber],
    ['Revenge', me.revenge_tried ? me.revenge_won / me.revenge_tried : -1, them.revenge_tried ? them.revenge_won / them.revenge_tried : -1,
      (v, s) => (s.revenge_tried ? `${pct(s.revenge_won, s.revenge_tried)} · ${s.revenge_won}/${s.revenge_tried}` : '–')],
    ['Longest win streak', me.best_streak, them.best_streak, formatNumber],
    ['3-star raids', me.three_stars, them.three_stars, formatNumber],
    ['Campaign', me.tier * 100 + me.levels_won, them.tier * 100 + them.levels_won,
      (v, s) => `${s.tier ? `★${s.tier} · ` : ''}${s.levels_won}/100`],
    ['Endless best', me.endless_best, them.endless_best, (v) => (v ? `wave ${v}` : '–')],
    ['Daily map wins', me.daily_wins, them.daily_wins, formatNumber],
    ['Weekly boss wins', me.weekly_wins, them.weekly_wins, formatNumber],
    ['Trophies', me.trophies, them.trophies, formatNumber],
  ];
  const table = el('table', { class: 'rival-table' }, [
    el('thead', {}, el('tr', {}, [
      el('th', { scope: 'col', class: 'sr-only', text: 'What' }),
      el('th', { scope: 'col', text: 'You' }),
      el('th', { scope: 'col', text: other.name }),
    ])),
    el('tbody', {}, rows.map(([label, a, b, fmt]) => el('tr', {}, [
      el('th', { scope: 'row', text: label }),
      el('td', { class: `num${a > b ? ' is-lead' : ''}`, text: fmt(a, me) }),
      el('td', { class: `num${b > a ? ' is-lead' : ''}`, text: fmt(b, them) }),
    ]))),
    el('tfoot', {}, el('tr', {}, [
      el('th', { scope: 'row', text: 'League' }),
      el('td', {}, [leagueBadge(leagueOf(me.trophies).key, 20), ` ${leagueOf(me.trophies).name}`]),
      el('td', {}, [leagueBadge(leagueOf(them.trophies).key, 20), ` ${leagueOf(them.trophies).name}`]),
    ])),
  ]);
  return [score, el('p', { class: 'faint keep-hint rival-score__label', text: 'Raids won against each other, all time.' }), table];
}

function seasonView(other) {
  const d = state.rivalry.data;
  const L = state.league;
  const mine = state.wallet.trophies ?? 0;
  const league = leagueOf(mine);
  const next = nextLeague(mine);
  const ladder = el('ol', { class: 'league-ladder', 'aria-label': 'Leagues' }, LEAGUES.map((l) => el('li', {
    class: `league-ladder__step${l.key === league.key ? ' is-here' : ''}${mine >= l.min ? ' is-reached' : ''}`,
    'aria-current': l.key === league.key ? 'true' : null,
  }, [leagueBadge(l.key, 40), el('b', { text: l.name }), el('small', { class: 'num', text: `${formatNumber(l.min)}+` })])));
  const progress = next
    ? el('div', { class: 'league-progress' }, [
        el('div', { class: 'keep-progress', 'aria-hidden': 'true' }, el('span', { style: `transform: scaleX(${Math.min(1, (mine - league.min) / (next.min - league.min)).toFixed(3)})` })),
        el('p', { class: 'faint', text: `${formatNumber(next.need)} more trophies to ${next.name}.` }),
      ])
    : el('p', { class: 'faint', text: 'The top league. Hold on to it.' });
  const S = BALANCE.rivalry.season;
  const chests = L.unclaimed.map((u) => {
    const l = LEAGUES.find((x) => x.key === u.league);
    return el('div', { class: 'season-chest' }, [
      leagueBadge(u.league, 40),
      el('div', { class: 'season-chest__text' }, [
        el('b', { text: `${seasonName(u.season)}: ${l?.name ?? ''} league chest` }),
        el('span', { class: 'faint', text: `You finished with ${formatNumber(u.trophies)} trophies${u.rank ? `, #${u.rank}` : ''}.` }),
      ]),
      el('button', { class: 'btn btn--primary', type: 'button', text: 'Open chest', onclick: (e) => claimSeason(u.season, e.currentTarget) }),
    ]);
  });
  const bySeason = new Map();
  for (const h of d.history) {
    if (!bySeason.has(h.season)) bySeason.set(h.season, []);
    bySeason.get(h.season).push(h);
  }
  const history = bySeason.size
    ? el('ul', { class: 'season-history' }, [...bySeason.entries()].map(([season, list]) => el('li', {}, [
        el('b', { text: `${seasonName(season)}: ` }),
        ...list.flatMap((h, i) => [i ? ', ' : '', leagueBadge(h.league, 18), ` ${h.profile === state.profile.id ? state.profile.name : profileOf(h.profile)?.name ?? 'Someone'} ${LEAGUES.find((l) => l.key === h.league)?.name ?? ''}`]),
      ])))
    : el('p', { class: 'faint', text: 'No season has ended yet. The first one closes at the end of the month.' });
  return [
    el('div', { class: 'season-now' }, [
      leagueBadge(league.key, 64, 'season-now__badge'),
      el('div', {}, [
        el('h3', { class: 'season-now__title', text: `${league.name} league` }),
        el('p', { class: 'season-now__sub', text: `${formatNumber(mine)} trophies · ${other.name}: ${formatNumber(d.them.trophies)} (${leagueOf(d.them.trophies).name})` }),
      ]),
    ]),
    progress,
    ladder,
    chests.length ? el('div', { class: 'stack-sm' }, chests) : null,
    el('p', { class: 'faint keep-hint', text: `A season is a calendar month (${seasonEndsText()}). At the end, everyone gets a chest by league, and trophies above ${S.reset_above} keep ${S.keep_percent}% of what’s above it.` }),
    el('h3', { class: 'keep-h3', text: 'Past seasons' }),
    history,
  ];
}

function achievementsView(other) {
  const d = state.rivalry.data;
  const mineRows = new Map(d.achievements.filter((a) => a.profile === state.profile.id).map((a) => [a.key, a]));
  const theirs = new Set(d.achievements.filter((a) => a.profile === other.id).map((a) => a.key));
  const m = d.metrics ?? {};
  const cards = BALANCE.rivalry.achievements.map((a) => {
    const row = mineRows.get(a.key);
    const value = Math.min(a.goal, m[a.metric] ?? 0);
    const state_ = row ? (row.claimed ? 'claimed' : 'ready') : 'locked';
    return el('li', { class: `ach ach--${state_}` }, [
      el('span', { class: 'ach__medal', 'aria-hidden': 'true', text: METRIC_ICON[a.metric] ?? '🏅' }),
      el('div', { class: 'ach__text' }, [
        el('b', { class: 'ach__name', text: a.name }),
        el('span', { class: 'ach__blurb', text: a.blurb }),
        state_ === 'locked'
          ? el('span', { class: 'ach__progress' }, [
              el('span', { class: 'keep-progress', 'aria-hidden': 'true' }, el('span', { style: `transform: scaleX(${(value / a.goal).toFixed(3)})` })),
              el('small', { class: 'num', text: `${formatNumber(value)} / ${formatNumber(a.goal)}` }),
            ])
          : null,
        theirs.has(a.key) ? el('small', { class: 'ach__them', text: `${other.name} has it` }) : null,
      ]),
      state_ === 'ready'
        ? el('button', { class: 'btn btn--primary btn--sm', type: 'button', text: 'Open chest', onclick: (e) => claimAchievement(a.key, e.currentTarget) })
        : state_ === 'claimed'
          ? el('span', { class: 'ach__done', text: '✓ Opened' })
          : el('span', { class: 'ach__prize', title: `${a.gold} gold, ${a.gems} gems and hero cards` }, [coinIcon(), el('b', { class: 'num', text: formatNumber(a.gold) })]),
    ]);
  });
  const got = mineRows.size;
  return [
    el('p', { class: 'faint keep-hint', text: `${got} of ${BALANCE.rivalry.achievements.length} unlocked. Each one opens a chest of gold, gems and hero cards.` }),
    el('ul', { class: 'ach-list' }, cards),
  ];
}

/* --- How the game works --- */

function renderHelpSheet() {
  const life = BALANCE.life;
  const R = BALANCE.rivalry;
  const TR = R.trophies;
  const section = (icon, title, ...lines) => el('section', { class: 'help-sec' }, [
    el('h3', { class: 'help-sec__title' }, [el('span', { 'aria-hidden': 'true', text: `${icon} ` }), title]),
    ...lines.map((line) => el('p', { text: line })),
  ]);
  const leagues = LEAGUES.map((l) => `${l.name} ${formatNumber(l.min)}+`).join(' · ');
  const body = el('div', { class: 'keep-sheet__body help' }, [
    section('💰', 'Real life pays',
      `Every habit you tick today pays ${life.habit_gold} gold, and every task you finish pays ${life.task_gold} (up to ${life.tasks_per_day} a day).`,
      `Finish every habit in a day for the daily chest and a ${life.habit_shield_hours}-hour shield. Streaks of ${life.streak_milestones.join(', ')} days open a streak chest with a new hero.`,
      'Unticking and ticking again never pays twice. Habits stay the main source of gold.'),
    section('🔨', 'Build your keep',
      `Spend gold on buildings. Two builders work at once; a builder’s hut lets you hire a third and a fourth with gems (${BALANCE.keep.builders.gems.join(' and ')}). Gold mines fill by the hour; tap one to collect, up to what your town hall and vaults can store.`,
      `The Village tab has the village’s own buildings: houses make room for more villagers, the bakery feeds them, farm fields grow a little every day, the market is busiest on Fridays, the tavern fills up in the evening, and the blacksmith takes ${BALANCE.keep.blacksmith.discount[0]}% to ${BALANCE.keep.blacksmith.discount[BALANCE.keep.blacksmith.discount.length - 1]}% off every upgrade.`,
      `Your plot is ${BALANCE.land.grid} tiles square. The middle ${BALANCE.land.open} is open; the rest is covered by brambles, groves, pines and rocks. Tap one to clear it for gold: the further out, the more it costs, and the outer rings open at town hall ${BALANCE.land.rings.map((r) => r.town_hall).join(', ')}. While building, a dashed line shows how far you can clear now.`,
      'Build opens a row of cards along the bottom, by kind. Tap a card for its details; drag it up onto the map to place it. One finger moves the building, two fingers move the map, and dragging near the edge of the screen scrolls that way. ✓ builds it, ✕ puts it back.',
      'Walls, traps, paths and anything else that goes up at once can be placed again and again before you press ✓: tap to add one, tap one to take it away. With walls and paths, drag from one to draw a whole line. The total cost is in the toolbar.',
      'Stone paths (under Decor) are what the villagers walk on: they go out of their way to use them, and walk quicker on them. Move lifts any building with a tap; the grid shows while you build.',
      'Select (or a long press on the map) picks several buildings: drag a box round them or tap them. Drag one of them to move them all together, keeping their shape. A selection of walls can be upgraded in one go.',
      'Ranges shows every defence’s reach at once: darker ground is covered twice, clear ground not at all. Tap a defence to see its own, and its reach follows it while you place or move it. A guard post’s ring is where its guards run out.'),
    section('⚔️', 'Raids',
      `A raid costs a raid ticket. Every day starts with ${TICKETS.base}; each habit you do that day adds ${TICKETS.perHabit}, and finishing all of them adds ${TICKETS.allHabits} more (at most ${TICKETS.maxPerDay} a day; unused tickets don’t carry over). Revenge is free.`,
      `Scout a keep, pick up to ${BALANCE.battle.deckMax} heroes, then drop them on the grass round it, at least ${BALANCE.battle.noDrop} tiles from any building: the red area shows where they can’t land.`,
      `Energy starts at ${BALANCE.battle.energyStart} of ${BALANCE.battle.energyMax} and refills a point every ${(1 / BALANCE.battle.energyPerSecond).toFixed(1).replace('.0', '')} seconds; in the last ${BALANCE.battle.lastMinute.seconds} seconds it refills ${(BALANCE.battle.lastMinute.energyPerSecond / BALANCE.battle.energyPerSecond).toFixed(1).replace('.0', '')}× as fast, for a final push. A raid lasts ${clockText(BALANCE.battle.duration.min)} on a small keep and longer on a bigger one: ${BALANCE.battle.duration.perTownHall} seconds more a town hall level, and ${BALANCE.battle.duration.perBuilding} a building past the first ${BALANCE.battle.duration.freeBuildings} (walls and traps don't count), up to ${clockText(BALANCE.battle.duration.max)}. The raid time shows before you attack, and the clock turns red for the last 30 seconds.`,
      'Troops fight smart: defences shoot a tank (knight, giant, golems, shield maiden, battering ram) in reach first, ranged troops near a tank stay behind it, and troops at a wall join whoever is already breaking it. Send a tank first, then the rest behind it, from the side the fewest defences reach.',
      'Press and hold a card to see that hero’s reach on the map before you drop it; a dragged card shows it round where it would land. Every hero card says whether it fights close up or from afar, and what it goes for.',
      `One star at ${BALANCE.battle.starPercent}% destroyed, one for the town hall, one at 100%. The town hall shoots back.`,
      `Heroes are ${Math.round((BALANCE.battle.levelGrowth - 1) * 100)}% stronger every level in raids.`,
      `You take up to ${LOOT.vaultPercent}% of their gold (scaled by how much you destroyed) and half of what’s waiting in each mine you knock down. Nobody is raided below ${LOOT.defenderFloor} gold.`,
      `Only the last ${BALANCE.rivalry.replays_kept} raids keep a replay; older ones keep their result in the Log.`),
    section('🔮', 'Spells, siege and Charge!',
      `The kit down the left of the map has two kinds of button. Spells and siege are LIMITED: your town hall decides how many you bring (the troop picker says “You bring…”), a pip for each use left, and once they’re used they’re grey until your next raid. Abilities (each hero’s special and Charge!) RECHARGE: a dark sweep empties with the seconds left in the middle, and they glow when ready. Press and hold any of them to see what it does. Spells cost no energy: drag one onto the map, anywhere (or tap it, then the map), and a ring shows where it lands; drag it back to the kit to cancel. Your town hall decides which you have and how many a raid: ${Object.entries(BALANCE.spells).map(([k, v]) => `${v.name} (town hall ${v.perRaid.findIndex((n) => n > 0) + 1})`).join(', ')}. They grow stronger with your town hall.`,
      ...Object.values(BALANCE.spells).map((v) => `${v.name}: ${v.blurb}`),
      `Siege machines land like troops and cost energy: ${Object.values(BALANCE.siege).map((v) => `${v.name} (${v.energy} energy, town hall ${v.perRaid.findIndex((n) => n > 0) + 1}): ${v.blurb}`).join(' ')}`,
      `${BALANCE.charge.name} ${BALANCE.charge.blurb} Once every ${BALANCE.charge.cooldown} seconds.`,
      `What each town hall brings, a raid: ${[1, 2, 3, 4, 5].map((th) => `town hall ${th}: ${[...Object.entries(toolsFor(th).spells).map(([k, n]) => `${n} ${BALANCE.spells[k].name.toLowerCase()}`), ...Object.entries(toolsFor(th).siege).map(([k, n]) => `${n} ${BALANCE.siege[k].name.toLowerCase()}`)].join(', ')}`).join('; ')}.`,
      'Buildings crack, smoke and burn as they weaken, and fall into rubble. Hit a gold mine, the vault or the castle and gold bursts out: the counter under the stars is roughly what you’ve taken so far (the keep’s records decide the real amount at the end). The castle loses a tower each time its health drops a step.',
      'Sound is off until you turn it on (the speaker over the map): battle cries, the clash, and drums that quicken in the last 30 seconds.'),
    section('⚡', 'Hero specials',
      'Every hero has a special. Its button appears when the hero lands and its ring fills as it charges; tap it when it glows. It recharges after each use, so a hero that lives can use it again. It works on that hero’s oldest troop still standing.',
      ...CHARACTERS.filter((c) => BALANCE.abilities[c.key]).map((c) => `${c.name}: ${BALANCE.abilities[c.key].name}. ${BALANCE.abilities[c.key].blurb}`)),
    section('🛡️', 'Guards and the home defender',
      `A guard post houses guards: ${levelRow('guardpost', 1)?.capacity ?? 3} at level 1 and one more each level. They wait by the post and run out at raiders within ${BALANCE.guards.aggro} tiles, fight them, then walk back.`,
      `Train them at the post with gold, one at a time: ${[...state.guardTypes.values()].map((g) => `${g.name} (town hall ${g.town_hall}, ${formatNumber(g.cost)} gold)`).join(', ') || 'spearmen, archer guards and knight guards'}. Archer guards stand on the nearest wall. A guard killed in a raid is gone; train another.`,
      'Open a hero and keep it home: it fights on your keep when you’re raided, but can’t join your raids while it’s there.'),
    section('🏰', 'Defences',
      'Archer towers hit anything; cannons hit hard on the ground; the town hall shoots back. Each level is a real step up.',
      `New ones unlock as the town hall grows: ${['watchtower', 'tarpit', 'trap', 'crossbow', 'bombtrap', 'magetower'].filter((t) => state.types.get(t)).map((t) => `${typeName(t).toLowerCase()} (${unlockAt(t) ? `town hall ${unlockAt(t)}` : 'later'})`).join(', ')}.`,
      'Watchtowers shoot flyers first and reach them further. Crossbows fire fast and far. Tar slows troops on foot to half speed. Traps stay hidden until they go off; a bomb trap hits a wide circle.',
      'Walls are wood at levels 1 and 2, stone at 3 and 4, iron at 5: each much tougher. Every new keep starts with an archer tower, a cannon, a guard post with three spearmen and a ring of walls.'),
    section('🔥', 'Revenge',
      `When someone raids you and gets a star, you have ${R.revenge.hours} hours to hit back, once. A revenge goes through their shield and doesn’t cost a raid ticket.`,
      `Win it with ${R.revenge.min_stars} stars or more and you take back what they stole, plus ${R.revenge.bonus_percent}%. A revenge can’t be answered with another one.`),
    section('🛡️', 'Shields',
      `After a raid on you, your keep is shielded: ${R.shields.hours_by_stars.slice(1).map((h, i) => `${h} hours for ${plural(i + 1, 'star')}`).join(', ')}.`,
      `Finishing every habit in a day adds ${life.habit_shield_hours} hours, once a day. A shield never runs more than ${R.shields.max_hours} hours ahead.`,
      'Nobody can raid a shielded keep except for revenge. Attacking anyone drops your own shield, so the game asks first.'),
    section('🏆', 'Trophies and leagues',
      `A won raid gains ${TR.win.slice(1).join(', ')} trophies for 1, 2 or 3 stars, ${TR.per_100_above} more for every 100 trophies the other keep has over yours (fewer against a smaller one, up to ${TR.bonus_cap} either way). The defender loses ${TR.defender_loss_percent}% of that.`,
      `A failed raid costs you ${TR.fail_loss} and pays the defender ${TR.defend_gain}. Leagues: ${leagues}.`),
    section('📅', 'Seasons',
      `A season is one calendar month. When it ends, everyone opens a chest by their league, and trophies above ${R.season.reset_above} keep ${R.season.keep_percent}% of what’s above it. Past seasons stay on the Rivalry sheet.`),
    section('🗺️', 'The campaign',
      'A hundred levels against the Gloom over five worlds, plus Today’s map, Endless and the Weekly boss. It pays a little gold, cards and hero XP; real life pays more.'),
    section('🏡', 'The village',
      'Villagers live round your keep: miners cart gold to the vault, builders climb the scaffolding, and your guards keep watch by their post. When a raid comes they run into the town hall, and afterwards they repair, or celebrate if the keep held.',
      `A day with every habit done brings a new villager (if the houses have room); a day with none sends one away. The face in the top bar is the village’s happiness: your streak, today’s habits, a bakery, a tavern and decorations. From ${BALANCE.keep.happiness.happy} the mines pay ${BALANCE.keep.happiness.mineBonus}% more; under ${BALANCE.keep.happiness.unhappy} the sky turns grey.`,
      `The Habits tab has four buildings you can’t buy: a library, a training ground, a mosque and a scribe’s desk. Link one of your habits to each; a ${BALANCE.keep.habitBuildings.streak}-day streak of it builds it for free. The mosque lights up at the five prayer times.`,
      'On some days a travelling merchant sets up by your market with heroes’ cards for gold: tap his wagon. Friday is market day. Now and then someone from the other keep comes to visit. A long streak brings pets: a dog, then a goat, then a horse. When it rains, out come the umbrellas.',
      'Every villager has a name and a personality: tap one to hear what they think. Rio and Leah, the two cats, live in the keep too; tap them for a hello.',
      'They keep Morocco time: out of the houses with a stretch at sunrise, lunch together in the square at noon, the tavern in the evening, home at sunset, asleep at night with torches on the walls.',
      'Finish every habit for a festival in the square; with none done yet, the village is sleepy. Your streak raises a statue and feeds a flame on the town hall. Tap a villager to hear what’s on their mind, and tap a mine’s coin bubble to collect.'),
    section('🎁', 'Achievements',
      `${R.achievements.length} of them, from a first raid won to level 100. Each one opens a chest on the Rivalry sheet.`),
    section('🎥', 'The camera',
      'Pinch to zoom, from the whole village to a close-up; double-tap open ground to zoom in there, and again to zoom back out. Your zoom is remembered for the keep and for raids. Tap Rio or Leah and the camera comes in close for a moment. In a raid the camera looks a little lower and follows the fight once your troops are down, coming in on a breach, a tower or the castle; pan or pinch and it lets go, and Follow brings it back.'),
    section('🗺️', 'Wild lands',
      `On the Attack sheet, Wild lands are computer villages to raid as often as you like: no raid tickets, no trophies, no shields. A Bandit camp (easy), a Skeleton outpost, a Raider fort, a Bone keep and a Dark citadel (very hard), and every week a Warlord’s stronghold far stronger than the rest, with a boss kept home. They grow with your town hall and trophies, so there’s always something easy, something fair and something brutal. Every raid pays hero XP to each hero you bring and hero cards; gold too, by how much you destroy, up to ${formatNumber(BALANCE.wild.goldPerDay)} a day across the Wild lands, so habits stay the way to get rich. A raid with ${plural(BALANCE.wild.beatStars, 'star')} beats a village: it pays its gems, then rebuilds a rank stronger (Bandit camp II, III…). The Warlord, beaten once, is down until Monday. Spells, specials, siege, Charge! and replays work as in any raid.`),
    section('🔔', 'Notifications',
      'Raids, revenge, shields, seasons and achievements, and the other games’ moves and scores, go to the bell. The chat stays for what you write to each other.'),
    section('🎨', 'Credits',
      'The keep’s 3D buildings, trees, people and their animations are from the KayKit Medieval Hexagon, Adventurers, Skeletons and Character Animations packs by Kay Lousberg (kaylousberg.com), shared under CC0. 3D drawing by Three.js.'),
  ]);
  refs.sheet.append(sheetHead('How the game works', 'Everything in one place. The numbers are the ones the game uses.'), body);
}

/* --- links in: from the bell, or a URL --- */

function openFromLink(search) {
  const params = new URLSearchParams(search);
  if (params.get('raid')) {
    state.focusRaid = params.get('raid');
    state.logView = 'defense';
    if (state.scouting) stopScouting();
    openSheet('log');
  } else if (params.get('revenge')) {
    startRevenge(params.get('revenge'));
  } else if (params.get('replay')) {
    watchReplay({ id: params.get('replay') }, null);
  } else if (params.get('season')) {
    state.rivalryView = 'season';
    openSheet('rivalry');
  } else if (params.get('open') === 'achievements') {
    state.rivalryView = 'achievements';
    openSheet('rivalry');
  } else if (params.get('hero') && characterInfo(params.get('hero'))) {
    // a new hero from the bell: its own window, over the Heroes sheet
    openSheet('heroes');
    openHero(params.get('hero'));
  } else if (params.get('open') === 'build') {
    enterBuildMode();
  } else if (params.get('open') === 'wild') {
    // the bell's Wild lands line: the Attack sheet on its Wild lands tab
    if (state.scouting) stopScouting();
    state.attackTab = 'wild';
    openSheet('attack');
  } else if (['log', 'rivalry', 'help', 'campaign', 'heroes'].includes(params.get('open'))) {
    openSheet(params.get('open'));
  } else {
    return false;
  }
  renderTabs();
  return true;
}

/* ========================================================== build mode == */

/*
 * The Build tab is a mode, not a sheet: a short bar of building cards along
 * the bottom (with the map still free to pan and pinch above it), a small
 * popover for a card's details, and a floating ✕ / ✓ toolbar while
 * something is being placed, moved or selected. Drag a card up onto the map
 * to place it; walls, traps and anything else that goes up at once can be
 * tapped down again and again (walls can be drawn as a line) and are all
 * built in one go.
 */

/** Buildings that go up at once can be placed several at a time. */
const instant = (type) => (levelRow(type, 1)?.build_seconds ?? 1) === 0;

/** The build tabs with anything in them, and the types in one. */
function typesIn(cat) {
  return [...state.types.values()].filter((t) => t.type !== 'townhall' && levelRow(t.type, 1) && categoryOf(t.type) === cat);
}

/** Shows or hides the bar, the toolbar and the tabs for the mode the keep is in. */
function layoutChrome() {
  const mode = state.editing ? 'edit' : state.selectMode ? 'select' : state.buildMode ? 'build' : '';
  if (mode) refs.keep.dataset.chrome = mode; else delete refs.keep.dataset.chrome;
  refs.build.hidden = !state.buildMode;
  refs.tool.hidden = !(state.editing || state.selectMode);
  if (refs.tool.hidden) clear(refs.tool);
  if (state.editing || state.selectMode || !state.buildMode) closePop();
}

function enterBuildMode() {
  if (state.scouting) stopScouting();
  closeSheet();
  state.buildMode = true;
  if (!state.habitBuildings) loadHabitBuildings();
  layoutChrome();
  renderBuildBar();
  renderTabs();
}

function exitBuildMode() {
  if (!state.buildMode) return;
  cancelEdit();
  endSelect();
  state.buildMode = false;
  state.ranges = false;
  scene.setRanges(false);
  setMoveMode(false);
  releaseCanvases(refs.build);
  clear(refs.build);
  layoutChrome();
  renderTabs();
}

let cardDrag = null;     // a card being dragged up onto the map

function renderBuildBar() {
  if (!state.buildMode || cardDrag?.started) return;
  const scroll = refs.build.querySelector('.keep-build__row')?.scrollLeft ?? 0;
  releaseCanvases(refs.build);
  clear(refs.build);
  const cats = BUILD_CATEGORIES.filter((c) => typesIn(c.key).length);
  if (!cats.some((c) => c.key === state.buildCat)) state.buildCat = cats[0]?.key ?? 'defense';
  const tabs = el('div', { class: 'keep-build__cats', role: 'tablist', 'aria-label': 'Kinds of building' }, cats.map((c) => el('button', {
    class: 'keep-build__cat',
    type: 'button',
    role: 'tab',
    'aria-selected': String(c.key === state.buildCat),
    onclick: () => { state.buildCat = c.key; closePop(); renderBuildBar(); refs.build.querySelector('.keep-build__row')?.scrollTo({ left: 0 }); if (c.key === 'habits') loadHabitBuildings(); },
  }, [el('span', { class: 'keep-build__cat-icon', 'aria-hidden': 'true', text: c.icon }), el('span', { text: c.label })])));
  const tools = el('div', { class: 'keep-build__tools' }, [
    el('button', {
      class: 'keep-build__tool', type: 'button', 'aria-pressed': 'false', title: 'Select several buildings (or long-press the map)',
      onclick: () => startSelect(),
    }, [el('span', { 'aria-hidden': 'true', text: '⬚' }), el('span', { text: 'Select' })]),
    el('button', {
      class: 'keep-build__tool', type: 'button', 'aria-pressed': String(state.moveMode), title: 'Move any building: tap or drag it',
      onclick: () => { setMoveMode(!state.moveMode); renderBuildBar(); if (state.moveMode) toast('Tap or drag any building to move it, then ✓.', { type: 'info', duration: 2600 }); },
    }, [el('span', { 'aria-hidden': 'true', text: '✥' }), el('span', { text: 'Move' })]),
    el('button', {
      class: 'keep-build__tool', type: 'button', 'aria-pressed': String(state.ranges), title: 'Show every defence’s range',
      onclick: () => toggleRanges(),
    }, [el('span', { 'aria-hidden': 'true', text: '◎' }), el('span', { text: 'Ranges' })]),
  ]);
  const row = el('ul', { class: 'keep-build__row', 'aria-label': `${BUILD_CATEGORIES.find((c) => c.key === state.buildCat)?.label ?? ''} buildings` });
  for (const t of typesIn(state.buildCat)) row.append(buildCard(t));
  refs.build.append(el('div', { class: 'keep-build__top' }, [tabs, tools]), row);
  row.scrollLeft = scroll;
  // the card popover sits just above the bar
  requestAnimationFrame(() => { if (refs.build.offsetHeight) refs.keep.style.setProperty('--keep-build-h', `${refs.build.offsetHeight}px`); });
}

function buildCard(t) {
  if (HABIT_KINDS.has(t.type)) return habitCard(t);
  const first = levelRow(t.type, 1);
  const th = townHall();
  const count = state.buildings.filter((b) => b.type === t.type).length;
  const max = state.limits.get(`${t.type}:${th}`) ?? 0;
  const block = buildBlock(t.type);
  const need = first.town_hall > th || !max ? (unlockAt(t.type) ?? first.town_hall) : null;
  const btn = el('button', {
    class: 'build-card__btn',
    type: 'button',
    'aria-label': `${t.name}: ${formatNumber(first.cost)} gold${need ? `, needs town hall ${need}` : `, ${count} of ${max} built`}${block && !need ? `. ${block}` : ''}. Opens its details; drag it up onto the map to build.`,
    'aria-haspopup': 'dialog',
  }, [
    el('span', { class: 'build-card__art' }, buildingIcon(t.type, t, 50, P)),
    el('span', { class: 'build-card__name', text: t.name }),
    need
      ? el('span', { class: 'build-card__price is-locked' }, [el('span', { 'aria-hidden': 'true', text: '🔒' }), el('span', { text: ` TH ${need}` })])
      : el('span', { class: 'build-card__price' }, [coinIcon(), el('span', { class: 'num', text: formatNumber(first.cost) })]),
    need ? null : el('span', { class: 'build-card__count num', text: `${count}/${max}` }),
  ]);
  btn.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    cardDrag = { type: t.type, id: e.pointerId, sx: e.clientX, sy: e.clientY, started: false };
    // Captured from the start, so the finger keeps the card once it's over the map.
    try { btn.setPointerCapture(e.pointerId); } catch { /* released already */ }
  });
  btn.addEventListener('pointermove', (e) => {
    const d = cardDrag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.started) {
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      if (dy > -16 || Math.abs(dy) < Math.abs(dx) * 1.2) return;   // sideways is the row scrolling
      const why = buildBlock(t.type);
      if (why) { cardDrag = null; toast(why, { type: 'info', duration: 2400 }); return; }
      d.started = true;
      startPlacing(t.type, { at: { x: e.clientX, y: e.clientY } });
    }
    scene.dragTo(e.clientX, e.clientY);
  });
  const end = (e) => {
    const d = cardDrag;
    if (!d || d.id !== e.pointerId) return;
    cardDrag = null;
    if (d.started) {
      scene.dragEnd();
      d.done = true;
      btn.dataset.dragged = 'true';
      renderBuildBar();
    }
  };
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', end);
  btn.addEventListener('click', () => {
    if (btn.dataset.dragged) { delete btn.dataset.dragged; return; }
    openPop(t.type);
  });
  return el('li', { class: `build-card${block ? ' is-blocked' : ''}${need ? ' is-locked' : ''}` }, [btn]);
}

/** A habit building's card: its habit's streak toward it, Free when ready, or Built. */
function habitCard(t) {
  const h = habitInfo(t.type);
  const need = state.habitBuildings?.needed ?? BALANCE.keep.habitBuildings.streak;
  const ready = h && h.habit && !h.built && h.streak >= need;
  const label = !h ? '…' : h.built ? 'Built' : !h.habit ? 'Link a habit' : ready ? 'Free!' : `🔥 ${h.streak}/${need}`;
  const btn = el('button', {
    class: 'build-card__btn', type: 'button', 'aria-haspopup': 'dialog',
    'aria-label': `${t.name}: ${label}. Opens its details.`,
    onclick: () => openHabitPop(t.type),
  }, [
    el('span', { class: 'build-card__art' }, buildingIcon(t.type, t, 50, P)),
    el('span', { class: 'build-card__name', text: t.name }),
    el('span', { class: `build-card__price${ready ? '' : ' is-locked'}` }, [label]),
  ]);
  btn.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || !ready) return;
    cardDrag = { type: t.type, id: e.pointerId, sx: e.clientX, sy: e.clientY, started: false };
    try { btn.setPointerCapture(e.pointerId); } catch { /* released already */ }
  });
  btn.addEventListener('pointermove', (e) => {
    const d = cardDrag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.started) {
      if (e.clientY - d.sy > -16 || Math.abs(e.clientY - d.sy) < Math.abs(e.clientX - d.sx) * 1.2) return;
      d.started = true;
      startPlacing(t.type, { at: { x: e.clientX, y: e.clientY } });
    }
    scene.dragTo(e.clientX, e.clientY);
  });
  const end = (e) => { if (cardDrag?.id === e.pointerId) { if (cardDrag.started) { scene.dragEnd(); btn.dataset.dragged = 'true'; } cardDrag = null; } };
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', end);
  btn.addEventListener('click', (e) => { if (btn.dataset.dragged) { delete btn.dataset.dragged; e.stopImmediatePropagation(); } }, true);
  return el('li', { class: `build-card${ready ? '' : ' is-blocked'}` }, [btn]);
}

/** Which of the profile's habits fits a habit building best, by its name. */
const HABIT_WORDS = {
  library: /read|book|lire|livre|study|قراء|كتاب/i,
  training: /gym|sport|run|walk|workout|exercise|train|muscu|رياض/i,
  mosque: /pray|prayer|salat|salah|quran|coran|صلا|قرآن/i,
  scribe: /journal|write|diary|écri|ecri|note|كتاب/i,
};

async function loadHabitBuildings() {
  try {
    const [hb, habits] = await Promise.all([
      call('game_habit_buildings', { p_profile: state.profile.id }, 'Couldn’t load the habit buildings.', T),
      read(supabase.from('habits').select('id, name, icon').eq('profile_id', state.profile.id).eq('active', true).order('created_at'), 'Couldn’t load your habits.'),
    ]);
    state.habitBuildings = hb;
    state.habits = habits;
  } catch (error) {
    if (!NOT_SET_UP.has(error.code)) toast(error.message, { type: 'error' });
  }
  if (state.buildMode && state.buildCat === 'habits') renderBuildBar();
}

/** A habit building's popover: which habit it listens to, the streak so far, and Place when it's ready. */
function openHabitPop(kind) {
  const t = state.types.get(kind);
  if (!t) return;
  state.pop = `habit:${kind}`;
  releaseCanvases(refs.pop);
  clear(refs.pop);
  const h = habitInfo(kind);
  const need = state.habitBuildings?.needed ?? BALANCE.keep.habitBuildings.streak;
  const block = habitBlock(kind);
  const words = HABIT_WORDS[kind];
  const habits = [...state.habits].sort((a, b) => Number(words?.test(b.name) ?? 0) - Number(words?.test(a.name) ?? 0));
  const select = el('select', { class: 'select keep-pop__select', 'aria-label': `The habit that builds the ${t.name.toLowerCase()}` }, [
    el('option', { value: '', text: habits.length ? 'Pick a habit…' : 'No habits yet: add one on the Habits page' }),
    ...habits.map((x) => el('option', { value: x.id, text: `${x.icon ?? ''} ${x.name}`.trim(), selected: h?.habit === x.id })),
  ]);
  select.addEventListener('change', () => linkHabit(kind, select.value, select));
  refs.pop.append(...[
    el('div', { class: 'keep-pop__head' }, [
      el('span', { class: 'keep-pop__art' }, buildingIcon(kind, t, 44, P)),
      el('h2', { class: 'keep-pop__title', id: 'pop-title', tabindex: '-1', text: t.name }),
      el('button', { class: 'btn btn--icon keep-pop__close', type: 'button', 'aria-label': 'Close', text: '×', onclick: closePop }),
    ]),
    el('p', { class: 'keep-pop__blurb', text: `${BUILDING_INFO[kind]?.blurb ?? ''} Link a habit: a ${need}-day streak of it builds this for free.` }),
    h?.built ? null : el('label', { class: 'keep-pop__field' }, [el('span', { text: 'The habit' }), select]),
    h?.habit && !h.built ? el('div', { class: 'keep-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(need), 'aria-valuenow': String(Math.min(need, h.streak)), 'aria-label': 'Streak toward it' }, [
      el('span', { style: `transform: scaleX(${Math.min(1, h.streak / need).toFixed(3)})` }),
    ]) : null,
    el('p', { class: block ? 'keep-reason' : 'faint', text: block ?? 'Ready: place it anywhere, free.' }),
    el('div', { class: 'keep-pop__actions' }, [
      el('button', { class: 'btn btn--primary', type: 'button', disabled: Boolean(block), onclick: () => startPlacing(kind) }, ['Place it free']),
    ]),
  ].filter(Boolean));
  refs.pop.hidden = false;
}

async function linkHabit(kind, habit, select) {
  if (!habit) return;
  select.disabled = true;
  try {
    state.habitBuildings = await call('game_link_habit', { p_profile: state.profile.id, p_kind: kind, p_habit: habit }, 'Couldn’t link that habit.');
    toast(`Linked. Keep its streak going to ${state.habitBuildings.needed} days.`, { type: 'success', duration: 2400 });
    renderBuildBar();
    openHabitPop(kind);
  } catch (error) {
    select.disabled = false;
    toast(error.message, { type: 'error' });
  }
}

/* --- a card's details --- */

function openPop(type) {
  state.pop = type;
  renderPop();
}

function closePop() {
  if (!state.pop && refs.pop.hidden) return;
  state.pop = null;
  releaseCanvases(refs.pop);
  clear(refs.pop);
  refs.pop.hidden = true;
}

function renderPop() {
  const t = state.types.get(state.pop);
  if (!t || !state.buildMode) { closePop(); return; }
  releaseCanvases(refs.pop);
  clear(refs.pop);
  const first = levelRow(t.type, 1);
  const th = townHall();
  const count = state.buildings.filter((b) => b.type === t.type).length;
  const max = state.limits.get(`${t.type}:${th}`) ?? 0;
  const block = buildBlock(t.type);
  const range = rangeOf(t.type, 1);
  const fight = buildingAt(t.type, 1);
  const facts = [
    ['Cost', [coinIcon(), el('span', { class: 'num', text: ` ${formatNumber(first.cost)}` })]],
    ['Builds in', [first.build_seconds ? formatDuration(first.build_seconds) : 'At once']],
    ['Built', [max ? `${count} of ${max}` : `Needs town hall ${unlockAt(t.type) ?? first.town_hall}`]],
  ];
  if (range) {
    facts.push([range.label, [`${range.tiles} tiles${range.outer ? ` (flyers +${buildingAt(t.type, 1).airRange})` : ''}`]]);
    if (DEFENSES.has(t.type) || TRAPS.has(t.type)) facts.push(['Damage', [`${formatNumber(fight.damage)}${TRAPS.has(t.type) ? ' to all nearby' : ' a shot'}`]]);
    facts.push(['Hits', [range.hits]]);
  }
  if (t.type === 'goldmine') facts.push(['Makes', [`${formatNumber(first.gold_per_hour)} gold/h`]]);
  if (t.type === 'vault') facts.push(['Stores', [`${formatNumber(first.capacity)} gold`]]);
  refs.pop.append(...[
    el('div', { class: 'keep-pop__head' }, [
      el('span', { class: 'keep-pop__art' }, buildingIcon(t.type, t, 44, P)),
      el('h2', { class: 'keep-pop__title', id: 'pop-title', tabindex: '-1', text: t.name }),
      el('button', { class: 'btn btn--icon keep-pop__close', type: 'button', 'aria-label': 'Close', text: '×', onclick: closePop }),
    ]),
    el('p', { class: 'keep-pop__blurb', text: BUILDING_INFO[t.type]?.blurb ?? '' }),
    el('dl', { class: 'keep-pop__facts' }, facts.map(([k, v]) => el('div', {}, [el('dt', { text: k }), el('dd', {}, v)]))),
    block ? el('p', { class: 'keep-reason', text: block }) : null,
    el('div', { class: 'keep-pop__actions' }, [
      el('button', {
        class: 'btn btn--primary', type: 'button', disabled: Boolean(block),
        onclick: () => startPlacing(t.type),
      }, [instant(t.type) ? 'Place' : 'Build']),
      el('span', { class: 'faint keep-pop__tip', text: block ? '' : 'or drag its card up onto the map' }),
    ]),
  ].filter(Boolean));
  refs.pop.hidden = false;
  requestAnimationFrame(() => refs.pop.querySelector('h2')?.focus({ preventScroll: true }));
}

function setMoveMode(on) {
  state.moveMode = Boolean(on);
  scene?.setMoveMode(state.moveMode);
}

function toggleRanges() {
  state.ranges = !state.ranges;
  scene.setRanges(state.ranges);
  renderBuildBar();
  toast(state.ranges ? 'Every defence’s range is showing. Darker ground is covered twice; clear ground isn’t covered at all.' : 'Ranges hidden.', { type: 'info', duration: 2600 });
}

/* ============================================================ visitors == */

/** Is the travelling merchant at the market today? His wagon goes up by it, and a word says so. */
async function loadMerchant() {
  try {
    state.merchant = await call('game_merchant', { p_profile: state.profile.id }, 'Couldn’t check on the merchant.', T);
  } catch (error) {
    if (!NOT_SET_UP.has(error.code)) console.warn(error);
    return;
  }
  life?.setMerchant(Boolean(state.merchant?.here), () => { exitBuildMode(); openSheet('merchant'); renderTabs(); });
  if (state.merchant?.here && state.merchant.items.some((i) => !i.bought)) {
    toast('A travelling merchant has set up at your market today, with heroes’ cards to sell.', { type: 'info', duration: 5000 });
  }
}

function renderMerchantSheet() {
  const m = state.merchant;
  const body = el('div', { class: 'keep-sheet__body' });
  if (!m?.here) {
    body.append(el('p', { class: 'faint', text: m?.market ? 'He isn’t here today. He comes by every few days.' : 'He only stops at keeps with a market.' }));
  } else {
    const list = el('ul', { class: 'build-list merchant-list' });
    for (const item of m.items) {
      const info = characterInfo(item.character);
      const rarity = RARITIES[item.rarity];
      const owned = state.characters.find((c) => c.character === item.character);
      list.append(el('li', { class: `build-item${item.bought ? ' is-blocked' : ''}` }, [
        el('span', { class: 'build-item__art' }, characterCanvas(item.character, 56, P)),
        el('div', { class: 'build-item__text' }, [
          el('span', { class: 'build-item__name', text: info?.name ?? item.character }),
          el('span', { class: 'build-item__meta', text: `${rarity?.label ?? item.rarity} · ${item.cards} cards${owned ? '' : ' · a new hero!'}` }),
          item.bought ? el('span', { class: 'build-item__why', text: 'Bought today' }) : null,
        ]),
        el('button', {
          class: 'btn btn--primary', type: 'button', disabled: item.bought || state.wallet.gold < item.price,
          'aria-label': `Buy ${item.cards} ${info?.name ?? item.character} cards for ${item.price} gold`,
          onclick: (e) => buyFromMerchant(item, e.currentTarget),
        }, [coinIcon(), ` ${formatNumber(item.price)}`]),
      ]));
    }
    body.append(el('p', { class: 'keep-sheet__blurb', text: 'Fine wares from far away: heroes’ cards, a few of each, for gold. Each once today.' }), list);
  }
  refs.sheet.append(sheetHead('🛒 Travelling merchant', m?.here ? 'At your market today' : 'Not here today'), body);
}

async function buyFromMerchant(item, button) {
  setBusy(button, true, 'Buying…');
  try {
    const r = await call('game_buy_from_merchant', { p_profile: state.profile.id, p_character: item.character }, 'Couldn’t buy those.');
    setWallet(r.wallet);
    if (r.character) {
      const i = state.characters.findIndex((c) => c.character === item.character);
      if (i >= 0) state.characters[i] = r.character; else state.characters.push(r.character);
    }
    item.bought = true;
    keepSound.play('coin', { volume: 0.6 });
    toast(r.cards?.new ? `${characterInfo(item.character)?.name} joined your heroes!` : `${item.cards} ${characterInfo(item.character)?.name} cards added.`, { type: 'success' });
    renderSheet();
  } catch (error) {
    if (button.isConnected) setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/** Now and then someone from the other keep wanders over (the same days on both phones), once a visit. */
const GUEST_KEY = 'streak.keep.guest';
function maybeGuest() {
  if (!life || !state.others.length || state.scouting) return;
  const day = new Date().toISOString().slice(0, 10);
  let seen = '';
  try { seen = sessionStorage.getItem(GUEST_KEY) ?? ''; } catch { /* only for this visit */ }
  if (seen === day) return;
  const other = state.others[0];
  let h = 0;
  for (const ch of `${day}:${state.profile.id}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  if ((h % 1000) / 1000 >= BALANCE.village.guest.chance && !new URLSearchParams(location.search).has('guest')) return;
  const names = ['Daisy', 'Felix', 'Rosie', 'Jasper', 'Lottie', 'Milo'];
  if (life.guest(names[h % names.length], other.name)) {
    try { sessionStorage.setItem(GUEST_KEY, day); } catch { /* only for this visit */ }
  }
}

/* ========================================================== happiness == */

/** The happiness chip's popover: the score, what it's made of, and what it does. */
function explainHappiness() {
  const H = BALANCE.keep.happiness;
  const h = state.happiness;
  if (!h) return;
  exitBuildMode();
  closeSheet();
  state.pop = 'happiness';
  releaseCanvases(refs.pop);
  clear(refs.pop);
  const P2 = h.parts ?? {};
  const rows = [
    ['Your streak', P2.streak, H.streak], ['Today’s habits', P2.habits, H.habits], ['A bakery', P2.bakery, H.bakery],
    ['A tavern', P2.tavern, H.tavern], ['Decorations', P2.decor, H.decorMax],
  ];
  const mood = h.score >= H.happy ? `Happy: the mines pay ${H.mineBonus}% more when you collect.`
    : h.score < H.unhappy ? 'Unhappy: grey skies, and glum faces round the square.' : `Content. From ${H.happy} the mines pay ${H.mineBonus}% more.`;
  refs.pop.append(
    el('div', { class: 'keep-pop__head' }, [
      el('span', { class: 'keep-pop__art keep-pop__emoji', 'aria-hidden': 'true', text: h.score >= H.happy ? '😊' : h.score < H.unhappy ? '☹️' : '🙂' }),
      el('h2', { class: 'keep-pop__title', id: 'pop-title', tabindex: '-1', text: `Happiness ${h.score}/100` }),
      el('button', { class: 'btn btn--icon keep-pop__close', type: 'button', 'aria-label': 'Close', text: '×', onclick: closePop }),
    ]),
    el('p', { class: 'keep-pop__blurb', text: `${mood}${state.villagers ? ` ${state.villagers} villagers live here: a day with every habit done brings one more, a day with none sends one away.` : ''}` }),
    el('dl', { class: 'keep-pop__facts' }, rows.map(([k, v, max]) => el('div', {}, [el('dt', { text: k }), el('dd', { class: 'num', text: `${v ?? 0} / ${max}` })]))),
  );
  refs.pop.hidden = false;
}

/* =========================================================== the land == */

const OBSTACLE_ICON = { bush: '🌿', grove: '🌳', pines: '🌲', rocks: '🪨', boulder: '⛰️', stump: '🪵' };

/** A tap on what covers the land: what it is, and Clear for its price (or the town hall it needs). */
function openObstacle(o) {
  state.pop = `obstacle:${o.id}`;
  releaseCanvases(refs.pop);
  clear(refs.pop);
  const { cost, townHall: need, name } = clearCost(o.kind, o.ring);
  const th = townHall();
  const stale = !state.land.rules || !landRulesMatch(state.land.rules);
  let why = null;
  if (stale) why = 'The game was updated: reload, or run the latest Kindlekeep migration.';
  else if (need > th) why = `Needs a level ${need} town hall. More land opens as the town hall grows.`;
  else if (state.wallet.gold < cost) why = `You need ${formatNumber(cost - state.wallet.gold)} more gold.`;
  const tiles = BALANCE.land.obstacle * BALANCE.land.obstacle;
  refs.pop.append(...[
    el('div', { class: 'keep-pop__head' }, [
      el('span', { class: 'keep-pop__art keep-pop__emoji', 'aria-hidden': 'true', text: OBSTACLE_ICON[o.kind] ?? '🌿' }),
      el('h2', { class: 'keep-pop__title', id: 'pop-title', tabindex: '-1', text: name }),
      el('button', { class: 'btn btn--icon keep-pop__close', type: 'button', 'aria-label': 'Close', text: '×', onclick: closePop }),
    ]),
    el('p', { class: 'keep-pop__blurb', text: `Clearing it opens ${tiles} tiles of land to build on. Ring ${o.ring} of ${BALANCE.land.rings.length}: the further out, the more it costs.` }),
    why ? el('p', { class: 'keep-reason', text: why }) : null,
    el('div', { class: 'keep-pop__actions' }, [
      el('button', {
        class: 'btn btn--primary', type: 'button', disabled: Boolean(why),
        onclick: (e) => clearObstacle(o, e.currentTarget),
      }, ['Clear · ', coinIcon(), ` ${formatNumber(cost)}`]),
    ]),
  ].filter(Boolean));
  refs.pop.hidden = false;
  requestAnimationFrame(() => refs.pop.querySelector('h2')?.focus({ preventScroll: true }));
}

async function clearObstacle(o, button) {
  setBusy(button, true, 'Clearing…');
  try {
    const r = await call('game_clear_obstacle', { p_profile: state.profile.id, p_obstacle: o.id }, 'Couldn’t clear that.');
    state.obstacles = state.obstacles.filter((x) => x.id !== o.id);
    closePop();
    scene.puff(o);
    keepSound.play('boom', { volume: 0.35 });
    setWallet(r.wallet);
    pushScene();
    toast(`${clearCost(o.kind, o.ring).name} cleared: ${BALANCE.land.obstacle * BALANCE.land.obstacle} more tiles to build on.`, { type: 'success', duration: 2400 });
  } catch (error) {
    if (button.isConnected) setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/* ============================================================= placing == */

function startPlacing(type, { at = null } = {}) {
  const block = buildBlock(type);
  if (block) { toast(block, { type: 'info' }); return; }
  closePop();
  if (state.selectMode) endSelect();
  if (state.sheet) closeSheet();
  state.editing = true;
  scene.beginPlace(type, { multi: instant(type) && !HABIT_KINDS.has(type), paint: PAINTABLE.has(type), at });
  layoutChrome();
  renderEditBar();
}

/** The building being placed or moved: what, how much, and ✕ / ✓. */
function renderEditBar() {
  const e = scene.edit;
  if (!e || !state.editing) return;
  const n = e.items.length;
  const bad = e.items.filter((it) => !it.valid).length;
  let title;
  let cost = 0;
  let hint;
  if (e.kind === 'place') {
    const name = typeName(e.type);
    cost = HABIT_KINDS.has(e.type) ? 0 : (levelRow(e.type, 1)?.cost ?? 0) * n;
    const left = (state.limits.get(`${e.type}:${townHall()}`) ?? 0) - state.buildings.filter((b) => b.type === e.type).length;
    title = e.multi ? `${name} ×${n}` : name;
    if (bad) hint = n > 1 ? `${bad} of them ${bad === 1 ? 'is' : 'are'} on a taken spot: drag or tap ${bad === 1 ? 'it' : 'them'} away.` : 'That spot is taken. Drag it somewhere clear.';
    else if (state.wallet.gold < cost) hint = `You need ${formatNumber(cost - state.wallet.gold)} more gold.`;
    else if (e.paint) hint = n >= left ? `That’s all this town hall allows (${left}).` : `Drag from one to draw a line · tap to add one · tap one to take it away`;
    else if (e.multi) hint = n >= left ? `That’s all this town hall allows (${left}).` : 'Tap to add more · tap one to take it away';
    else hint = 'Drag it into place, or tap where it should go';
  } else {
    const moved = e.items.filter((it) => it.x !== it.fromX || it.y !== it.fromY).length;
    title = n === 1 ? `Move ${typeName(e.items[0].type).toLowerCase()}` : `Move ${n} buildings`;
    hint = bad ? 'Something’s in the way. Drag it somewhere clear.' : moved ? 'Let go anywhere green, then ✓' : 'Drag to move';
  }
  const ok = !bad && n > 0 && state.wallet.gold >= cost;
  clear(refs.tool).append(...[
    el('div', { class: 'keep-tool__text' }, [
      el('b', { text: title }),
      cost ? el('span', { class: `keep-tool__cost${state.wallet.gold < cost ? ' is-bad' : ''}` }, [coinIcon(), el('span', { class: 'num', text: formatNumber(cost) })]) : null,
      el('span', { class: `keep-tool__hint${bad ? ' is-bad' : ''}`, 'aria-live': 'polite', text: hint }),
    ]),
    el('button', { class: 'keep-tool__btn keep-tool__btn--no', type: 'button', 'aria-label': 'Cancel', title: 'Cancel', onclick: cancelEdit }, ['✕']),
    el('button', {
      class: 'keep-tool__btn keep-tool__btn--yes', type: 'button', disabled: !ok,
      'aria-label': e.kind === 'place' ? (n > 1 ? `Build all ${n}` : 'Build here') : 'Move here',
      title: e.kind === 'place' ? 'Build' : 'Move',
      onclick: (ev) => confirmEdit(ev.currentTarget),
    }, ['✓']),
  ].filter(Boolean));
}

function cancelEdit() {
  if (!state.editing && !scene?.edit) return;
  scene.endEdit();
  state.editing = false;
  layoutChrome();
  if (state.selectMode) renderSelectBar();
}

async function confirmEdit(button) {
  const e = scene.edit;
  if (!e || e.items.some((it) => !it.valid)) return;
  setBusy(button, true, '');
  if (e.kind === 'place') {
    const type = e.type;
    const name = typeName(type);
    try {
      let rows;
      let wallet;
      if (HABIT_KINDS.has(type)) {
        const r = await call('game_build_habit', { p_profile: state.profile.id, p_kind: type, p_x: e.items[0].x, p_y: e.items[0].y }, 'Couldn’t build that.');
        rows = [r.building];
        wallet = state.wallet;
        loadHabitBuildings();
      } else if (e.items.length === 1 && !e.multi) {
        const r = await call('game_build', { p_profile: state.profile.id, p_type: type, p_x: e.items[0].x, p_y: e.items[0].y }, 'Couldn’t build that.');
        rows = [r.building];
        wallet = r.wallet;
      } else {
        const r = await call('game_build_many', { p_profile: state.profile.id, p_type: type, p_spots: e.items.map((it) => ({ x: it.x, y: it.y })) }, 'Couldn’t build those.');
        rows = r.buildings;
        wallet = r.wallet;
      }
      mergeBuildings(rows);
      scene.endEdit();
      state.editing = false;
      layoutChrome();
      setWallet(wallet);
      pushScene();
      renderBuildBar();
      keepSound.play('build', { volume: 0.5 });
      const left = rows.length === 1 && isBuilding(rows[0]) ? secondsLeft(rows[0]) : 0;
      toast(rows.length > 1 ? `${rows.length} ${name.toLowerCase()}s built.` : left ? `${name} under way. Ready in ${formatDuration(left)}.` : `${name} built.`, { type: 'success' });
    } catch (error) {
      if (button.isConnected) setBusy(button, false);
      toast(error.message, { type: 'error' });
    }
    return;
  }
  // A move: shown at once, put back if the server says no.
  const moves = e.items.filter((it) => it.x !== it.fromX || it.y !== it.fromY);
  scene.endEdit();
  state.editing = false;
  layoutChrome();
  if (state.selectMode) renderSelectBar();
  if (!moves.length) return;
  const before = moves.map((m) => ({ b: state.buildings.find((x) => x.id === m.id), x: m.fromX, y: m.fromY }));
  for (const m of moves) Object.assign(state.buildings.find((x) => x.id === m.id) ?? {}, { x: m.x, y: m.y });
  pushScene();
  try {
    if (moves.length === 1) await call('game_move', { p_profile: state.profile.id, p_building: moves[0].id, p_x: moves[0].x, p_y: moves[0].y }, 'Couldn’t move that.');
    else await call('game_move_many', { p_profile: state.profile.id, p_moves: moves.map((m) => ({ id: m.id, x: m.x, y: m.y })) }, 'Couldn’t move those.');
  } catch (error) {
    for (const o of before) if (o.b) Object.assign(o.b, { x: o.x, y: o.y });
    pushScene();
    toast(error.message, { type: 'error' });
  }
}

/* ============================================================ selecting == */

function startSelect(initial = []) {
  if (!state.buildMode) enterBuildMode();
  cancelEdit();
  closePop();
  setMoveMode(false);
  state.selectMode = true;
  state.selection = new Set(initial);
  scene.setSelectMode(true);
  scene.setSelection(state.selection);
  layoutChrome();
  renderSelectBar();
}

function endSelect() {
  if (!state.selectMode) return;
  state.selectMode = false;
  state.selection = new Set();
  scene?.setSelectMode(false);
  scene?.setSelection([]);
  layoutChrome();
}

function toggleSelected(b) {
  if (!b) return;
  if (state.selection.has(b.id)) state.selection.delete(b.id);
  else state.selection.add(b.id);
  scene.setSelection(state.selection);
  keepSound.play('click', { volume: 0.4 });
  renderSelectBar();
}

/** What upgrading every selected building at once would cost, or why it can't. */
function bulkUpgrade() {
  const list = state.buildings.filter((b) => state.selection.has(b.id));
  if (!list.length) return null;
  const th = townHall();
  let cost = 0;
  for (const b of list) {
    const next = levelRow(b.type, levelNow(b) + 1);
    if (isBuilding(b)) return { why: 'Some of them are being built.' };
    if (!next) return { why: 'Some of them are at their highest level.' };
    if (next.build_seconds > 0) return { why: list.length > 1 ? 'Only walls upgrade together. Pick just walls.' : null };
    if (b.type !== 'townhall' && next.level > th) return { why: `Upgrade the town hall to level ${next.level} first.` };
    if (next.town_hall > th) return { why: `Needs a level ${next.town_hall} town hall.` };
    cost += costOf(next);
  }
  return { cost, why: state.wallet.gold < cost ? `You need ${formatNumber(cost - state.wallet.gold)} more gold.` : null, list };
}

function renderSelectBar() {
  if (!state.selectMode || state.editing) return;
  const n = state.selection.size;
  const up = n ? bulkUpgrade() : null;
  clear(refs.tool).append(...[
    el('div', { class: 'keep-tool__text' }, [
      el('b', { 'aria-live': 'polite', text: n ? `${n} selected` : 'Select' }),
      el('span', { class: 'keep-tool__hint', text: n ? 'Drag one to move them all · tap to add or take away' : 'Drag a box round buildings, or tap them' }),
      up?.why ? el('span', { class: 'keep-tool__hint is-bad', text: up.why }) : null,
    ]),
    n && up && up.cost !== undefined
      ? el('button', {
        class: 'btn btn-game btn-game--gold btn-game--small keep-tool__up', type: 'button', disabled: Boolean(up.why),
        'aria-label': `Upgrade all ${n} for ${formatNumber(up.cost)} gold`,
        onclick: (ev) => upgradeSelected(ev.currentTarget),
      }, ['Upgrade all · ', coinIcon(), ` ${formatNumber(up.cost)}`])
      : null,
    n ? el('button', { class: 'keep-tool__btn keep-tool__btn--plain', type: 'button', title: 'Clear the selection', 'aria-label': 'Clear the selection', onclick: () => { state.selection = new Set(); scene.setSelection(state.selection); renderSelectBar(); } }, ['⌫']) : null,
    el('button', { class: 'keep-tool__btn keep-tool__btn--yes', type: 'button', title: 'Done', 'aria-label': 'Done selecting', onclick: () => { endSelect(); renderBuildBar(); } }, ['✓']),
  ].filter(Boolean));
}

async function upgradeSelected(button) {
  const up = bulkUpgrade();
  if (!up || up.why || !up.list) return;
  setBusy(button, true, 'Upgrading…');
  try {
    const r = await call('game_upgrade_many', { p_profile: state.profile.id, p_buildings: up.list.map((b) => b.id) }, 'Couldn’t upgrade those.');
    for (const row of r.buildings) {
      const i = state.buildings.findIndex((b) => b.id === row.id);
      if (i >= 0) state.buildings[i] = row;
    }
    setWallet(r.wallet);
    pushScene();
    keepSound.play('build', { volume: 0.5 });
    toast(`${r.buildings.length} upgraded.`, { type: 'success' });
    renderSelectBar();
  } catch (error) {
    if (button.isConnected) setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/* ============================================================== actions == */

function replaceBuilding(row) {
  const i = state.buildings.findIndex((b) => b.id === row.id);
  if (i >= 0) state.buildings[i] = row;
  pushScene();
}

async function upgrade(b, button) {
  setBusy(button, true, 'Starting…');
  try {
    const result = await call('game_upgrade', { p_profile: state.profile.id, p_building: b.id }, 'Couldn’t start that upgrade.');
    replaceBuilding(result.building);
    setWallet(result.wallet);
    const left = isBuilding(result.building) ? secondsLeft(result.building) : 0;
    toast(left
      ? `${typeName(b.type)} upgrade started. Ready in ${formatDuration(left)}.`
      : `${typeName(b.type)} upgraded to level ${result.building.level}.`, { type: 'success' });
    renderSheet();
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

async function finishNow(b, button) {
  setBusy(button, true, 'Finishing…');
  try {
    const result = await call('game_finish_now', { p_profile: state.profile.id, p_building: b.id }, 'Couldn’t finish that now.');
    replaceBuilding(result.building);
    setWallet(result.wallet);
    scene.celebrate(result.building, result.building.level);
    keepSound.play('levelup', { volume: 0.45 });
    toast(`${typeName(b.type)} is ready: level ${result.building.level}.`, { type: 'success' });
    renderSheet();
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

async function collect(b, button) {
  if (button) setBusy(button, true, 'Collecting…');
  try {
    const result = await call('game_collect', { p_profile: state.profile.id, p_building: b.id }, 'Couldn’t collect that gold.');
    // The server wound the mine's clock forward; read the row back so the
    // bubble empties exactly as far as the gold that was taken.
    const [row] = await read(supabase.from('game_buildings').select('*').eq('id', b.id), 'Couldn’t refresh the mine.');
    if (row) replaceBuilding(row);
    setWallet(result.wallet);
    toast(result.collected ? `+${formatNumber(result.collected)} gold collected${result.bonus ? ` (${formatNumber(result.bonus)} of it from a happy village)` : ''}.` : 'Nothing to collect yet.', { type: result.collected ? 'success' : 'info', duration: 2400 });
    renderSheet();
  } catch (error) {
    if (button?.isConnected) setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

async function upgradeHero(key, button) {
  setBusy(button, true, 'Upgrading…');
  try {
    const result = await call('game_upgrade_character', { p_profile: state.profile.id, p_character: key }, 'Couldn’t upgrade that hero.');
    const i = state.characters.findIndex((c) => c.character === key);
    if (i >= 0) state.characters[i] = result.character;
    setWallet(result.wallet);
    toast(`${characterInfo(key).name} is now level ${result.character.level}.`, { type: 'success' });
    openHero(key, { celebrate: true });
    if (state.sheet === 'heroes') renderSheet();
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/* ============================================================= campaign == */

const HERO_PICK_KEY = 'streak.keep.campaignHero';

const CAMPAIGN_STALE_MS = 5 * 60 * 1000;
const T = { timeout: NETWORK_TIMEOUT_MS };

/**
 * The campaign's tier, day and rules (and the past Daily/Weekly prizes
 * settled). One call; at boot this is all that's read, for the HUD badge.
 */
async function openCampaignState() {
  const open = await call('game_campaign_open', { p_profile: state.profile.id }, 'Couldn’t open the campaign.', T);
  Object.assign(state.campaign, { tier: open.tier, today: open.today, week: open.week, stale: !campaignRulesMatch(open.rules), openedAt: Date.now() });
  if (open.wallet) setWallet(open.wallet);
  return open;
}

/**
 * Everything the campaign hub shows: progress, and both profiles' Daily,
 * Endless and Weekly. Read when the hub first opens, and again only when
 * it's more than CAMPAIGN_STALE_MS old: after a battle the result is applied
 * here locally (applyCampaignResult), never by reading it all back.
 */
async function loadCampaign({ boot = false } = {}) {
  try {
    if (boot) { await openCampaignState(); renderHud(); return; }
    const fresh = state.campaign.openedAt && Date.now() - state.campaign.openedAt < 60000;
    if (!fresh) await openCampaignState();
    const C0 = state.campaign;
    const since = new Date(Date.parse(`${C0.today}T12:00:00Z`) - 70 * 86400000).toISOString().slice(0, 10);
    const [progress, daily, endless, weekly] = await Promise.all([
      read(supabase.from('game_campaign_progress').select('profile_id, tier, world, level, stars, heroic, iron, wins').eq('profile_id', state.profile.id).eq('tier', C0.tier), 'Couldn’t load your campaign.', T),
      read(supabase.from('game_campaign_daily').select('profile_id, day, score').gte('day', since), 'Couldn’t load the Daily map.', T),
      read(supabase.from('game_campaign_endless').select('profile_id, week, best'), 'Couldn’t load Endless.', T),
      read(supabase.from('game_campaign_weekly').select('profile_id, week, attempts, damage').eq('week', C0.week), 'Couldn’t load the Weekly boss.', T),
    ]);
    state.campaign = {
      ...C0,
      loaded: true,
      loadedAt: Date.now(),
      missing: false,
      error: null,
      progress: new Map(progress.map((p) => [`${p.world}-${p.level}`, p])),
      daily,
      endless,
      weekly,
    };
    worldMap?.update(state.campaign.progress);
  } catch (error) {
    if (boot) return;   // the badge can wait; the hub says what went wrong when it opens
    state.campaign = { ...state.campaign, loaded: true, missing: NOT_SET_UP.has(error.code), error: error.message };
  }
  renderHud();
}

function heroPickedKey() {
  try { return localStorage.getItem(HERO_PICK_KEY); } catch { return null; }
}

function pickedHero() {
  const owned = ownedHeroes();
  return owned.find((c) => c.character === heroPickedKey()) ?? owned[0] ?? null;
}

/** The row of heroes to take into battle, with each one's campaign level. */
function heroPicker() {
  const hero = pickedHero();
  const row = el('div', { class: 'camp-pick', role: 'radiogroup', 'aria-label': 'Hero for the battle' });
  const caption = el('span', { class: 'camp-pick__ability' });
  const describe = (c) => {
    const info = characterInfo(c.character);
    const st = heroStats(c.character, c.level, c.xp ?? 0);
    caption.textContent = `${info.name}: ${st.ability?.name ?? ''} · campaign level ${st.campLevel}`;
  };
  for (const c of ownedHeroes()) {
    const info = characterInfo(c.character);
    const camp = heroLevelFor(c.xp ?? 0);
    const b = el('button', {
      class: `camp-pick__hero hero-card--${info.rarity}`,
      type: 'button',
      role: 'radio',
      'aria-checked': String(hero?.character === c.character),
      'aria-label': `${info.name}, campaign level ${camp}`,
      style: `--rarity: var(${RARITIES[info.rarity].token})`,
      onclick: () => {
        try { localStorage.setItem(HERO_PICK_KEY, c.character); } catch { /* a convenience only */ }
        for (const x of row.children) x.setAttribute('aria-checked', String(x === b));
        describe(c);
      },
    }, [characterCanvas(c.character, 48, P), el('span', { class: 'camp-pick__name', text: shortName(c.character) }), el('span', { class: 'camp-pick__lv num', title: 'Campaign level', text: String(camp) })]);
    row.append(b);
  }
  if (hero) describe(hero);
  return el('div', { class: 'camp-pick__wrap' }, [
    el('div', { class: 'camp-pick__head' }, [el('span', { class: 'camp-pick__title', text: 'Your hero' }), caption]),
    row,
  ]);
}

function nextLevel() {
  for (let i = 0; i < 100; i += 1) {
    const { world, level } = fromIndex(i);
    if ((state.campaign.progress.get(`${world}-${level}`)?.stars ?? 0) < 1) return { world, level };
  }
  return null;
}

/** Days in a row this profile had the best Daily score, counting back from yesterday. */
function dailyStreak() {
  const C = state.campaign;
  let n = 0;
  for (let k = 1; k < 70; k += 1) {
    const day = new Date(Date.parse(`${C.today}T12:00:00Z`) - k * 86400000).toISOString().slice(0, 10);
    const rows = C.daily.filter((r) => r.day === day && r.score !== null);
    const mine = rows.find((r) => r.profile_id === state.profile.id);
    if (!mine || mine.score < Math.max(...rows.map((r) => r.score))) break;
    n += 1;
  }
  return n;
}

const whoIs = (id) => (id === state.profile.id ? 'You' : nameOf(id));

function scoreLine(rows, field, unit) {
  if (!rows.length) return 'Nobody yet.';
  return [...rows].sort((a, b) => b[field] - a[field]).map((r) => `${whoIs(r.profile_id)} ${formatNumber(r[field])}${unit}`).join(' · ');
}

/** Graphics: High or Low, for this device. Low is lighter on memory and battery. */
function graphicsRow() {
  const choice = (value, label) => el('button', {
    class: `camp-gfx__opt${graphics() === value ? ' is-on' : ''}`, type: 'button', 'aria-pressed': String(graphics() === value), text: label,
    onclick: () => { setGraphics(value); renderSheet(); },
  });
  return el('div', { class: 'camp-gfx', role: 'group', 'aria-label': 'Graphics' }, [
    el('span', { class: 'camp-gfx__label', text: 'Graphics' }),
    choice('high', 'High'),
    choice('low', 'Low'),
  ]);
}

function renderCampaignSheet() {
  const C = state.campaign;
  if (C.loaded && !C.error && !C.refreshing && Date.now() - (C.loadedAt ?? 0) > CAMPAIGN_STALE_MS) {
    // The other profile's scores move on without us; catch up quietly.
    C.refreshing = true;
    loadCampaign().then(() => { state.campaign.refreshing = false; if (state.sheet === 'campaign' && !state.battleOpen) renderSheet(); });
  }
  if (!C.loaded) {
    loadCampaign().then(() => { if (state.sheet === 'campaign') renderSheet(); });
    refs.sheet.append(sheetHead('Campaign', 'Loading…'), el('div', { class: 'keep-sheet__body' }, skeletonList(3)));
    return;
  }
  if (C.missing || C.error) {
    refs.sheet.append(sheetHead('Campaign', C.missing ? 'One database step first' : 'Couldn’t open it'), el('div', { class: 'keep-sheet__body' }, emptyState(C.missing ? {
      title: 'The campaign needs one database step',
      body: 'Run sql/2026-11-kindlekeep-worlds.sql in the Supabase SQL editor, then reload this page.',
      actionLabel: 'Reload',
      onAction: () => window.location.reload(),
    } : { title: 'Couldn’t open the campaign', body: C.error, actionLabel: 'Try again', onAction: () => { state.campaign.loaded = false; renderSheet(); } })));
    return;
  }
  const total = [...C.progress.values()].reduce((n, p) => n + p.stars + (p.heroic ? 1 : 0) + (p.iron ? 1 : 0), 0);
  const won = [...C.progress.values()].filter((p) => p.stars >= 1).length;
  const nxt = nextLevel();
  const worldOpen = Boolean(C.progress.get('1-20')?.stars) || C.tier > 0;
  const dailyOpen = Boolean(C.progress.get('1-5')?.stars) || C.tier > 0;
  const today = C.daily.filter((r) => r.day === C.today);
  const mineToday = today.find((r) => r.profile_id === state.profile.id);
  const weekEndless = C.endless.filter((r) => r.week === C.week);
  const best = new Map();
  for (const r of C.endless) best.set(r.profile_id, Math.max(best.get(r.profile_id) ?? 0, r.best));
  const myWeekly = C.weekly.find((r) => r.profile_id === state.profile.id);
  const attemptsLeft = BALANCE.campaign.rewards.weekly_attempts - (myWeekly?.attempts ?? 0);
  const daily = dailySpec(C.today);
  const endless = endlessSpec(C.week);
  const weekly = weeklySpec(C.week);
  const streak = dailyStreak();

  const modeCard = (kind, spec, title, lines, action, extra = null) => el('article', { class: `camp-mode camp-mode--${kind}` }, [
    el('div', { class: 'camp-card__art' }, [mapThumbnail(spec, 104, 104, P), extra]),
    el('div', { class: 'camp-card__text' }, [
      el('h3', { class: 'camp-card__name', text: title }),
      ...lines.filter(Boolean).map((t) => el('p', { class: 'camp-card__meta', text: t })),
      action,
    ]),
  ]);

  const nextSpec = nxt ? levelSpec(nxt.world, nxt.level, { tier: C.tier }) : null;
  const body = el('div', { class: 'keep-sheet__body' }, [
    C.stale ? el('p', { class: 'keep-reason is-bad', text: 'The campaign’s rules were updated. Reload the page before playing.' }) : null,
    heroPicker(),
    el('article', { class: 'camp-mode camp-mode--map' }, [
      el('div', { class: 'camp-card__art' }, [mapThumbnail(nextSpec ?? levelSpec(5, 20), 104, 104, P), el('span', { class: 'camp-card__n num', text: nxt ? `${nxt.world}-${nxt.level}` : '★' })]),
      el('div', { class: 'camp-card__text' }, [
        el('h3', { class: 'camp-card__name', text: nxt ? WORLDS[nxt.world - 1].name : 'Every level won' }),
        el('p', { class: 'camp-card__meta', text: `${won} of 100 levels · ${total} of 500 stars${C.tier ? ` · tier ${C.tier}` : ''}` }),
        el('span', { class: 'camp-progress', 'aria-hidden': 'true' }, el('span', { style: `transform: scaleX(${(won / 100).toFixed(3)})` })),
        el('div', { class: 'camp-mode__actions' }, [
          nxt ? el('button', { class: 'btn-game btn-game--small', type: 'button', text: `Play ${nxt.world}-${nxt.level}`, onclick: (e) => startCampaign('normal', nxt, e.currentTarget) }) : null,
          el('button', { class: 'btn-game btn-game--blue btn-game--small', type: 'button', text: 'Open the map', onclick: () => openMap() }),
        ]),
      ]),
    ]),
    modeCard('daily', daily, 'Today’s map', [
      `${daily.worldInfo.name} · the same for everyone, one try a day.`,
      today.length ? `Today: ${scoreLine(today.filter((r) => r.score !== null), 'score', '')}` : 'Nobody has played it yet today.',
      streak ? `Daily wins in a row: ${streak}` : null,
    ], el('button', {
      class: 'btn-game btn-game--small', type: 'button', disabled: !dailyOpen || Boolean(mineToday),
      text: mineToday ? 'Played today' : dailyOpen ? 'Play today’s map' : 'Opens at 1-5',
      onclick: (e) => startCampaign('daily', null, e.currentTarget),
    })),
    modeCard('endless', endless, 'Endless', [
      `${endless.worldInfo.name} this week · a new mutation every ${BALANCE.campaign.modes.endless.mutationEvery} waves.`,
      `This week: ${scoreLine(weekEndless, 'best', ' waves')}`,
      best.size ? `Best ever: ${[...best].sort((a, b) => b[1] - a[1]).map(([id, b]) => `${whoIs(id)} ${b}`).join(' · ')}` : null,
    ], el('button', {
      class: 'btn-game btn-game--small', type: 'button', disabled: !worldOpen,
      text: worldOpen ? 'Play Endless' : 'Opens after world 1',
      onclick: (e) => startCampaign('endless', null, e.currentTarget),
    })),
    modeCard('weekly', weekly, BALANCE.campaign.bosses[weekly.boss].name, [
      'This week’s boss. Damage from every attempt adds up; most by Sunday wins a chest.',
      `This week: ${scoreLine(C.weekly, 'damage', '')}`,
      `${Math.max(0, attemptsLeft)} of ${BALANCE.campaign.rewards.weekly_attempts} attempts left`,
    ], el('button', {
      class: 'btn-game btn-game--red btn-game--small', type: 'button', disabled: !dailyOpen || attemptsLeft <= 0,
      text: !dailyOpen ? 'Opens at 1-5' : attemptsLeft > 0 ? 'Fight the boss' : 'No attempts left',
      onclick: (e) => startCampaign('weekly', null, e.currentTarget),
    })),
    won >= 100 ? el('article', { class: 'camp-mode camp-mode--prestige' }, [
      el('div', { class: 'camp-card__text' }, [
        el('h3', { class: 'camp-card__name', text: `Prestige: tier ${C.tier + 1}` }),
        el('p', { class: 'camp-card__meta', text: `Start the campaign again: enemies ${Math.round(BALANCE.campaign.modes.tier.hp * 100)}% tougher, rewards ${Math.round(BALANCE.campaign.rewards.tier_bonus * 100)}% better, and a badge for your keep.` }),
        el('button', { class: 'btn-game btn-game--gold btn-game--small', type: 'button', text: `Go to tier ${C.tier + 1}`, onclick: (e) => prestige(e.currentTarget) }),
      ]),
    ]) : null,
    graphicsRow(),
    el('p', { class: 'faint keep-hint', text: 'Gold from the campaign is a bonus. Ticking a habit still pays 50, more than any level.' }),
  ]);
  refs.sheet.append(sheetHead('Campaign', `${total} of 500 stars${C.tier ? ` · tier ${C.tier}` : ''}`), body);
}

let worldMap = null;

/*
 * Coming back after iOS reloads the page. Two notes in sessionStorage (it
 * survives the reload; the server stays the source of truth):
 *   PLACE_KEY    'campaign' while the world map or a battle is open, so a
 *                reload lands back on the map, not on the keep
 *   PENDING_KEY  a battle's result from just before it's sent until the
 *                server has answered, so a save cut off by a reload is sent
 *                again on the next load (the server refuses a second one:
 *                "That battle is already over")
 */
const PLACE_KEY = 'streak.keep.place';
const PENDING_KEY = 'streak.keep.pendingFinish';
function remember(key, value) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch { /* private mode: no resuming, nothing else lost */ }
}
function recall(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

/** A save the last page load didn't see through: send it now. */
async function resendPendingFinish() {
  let pending = null;
  try { pending = JSON.parse(recall(PENDING_KEY) ?? 'null'); } catch { pending = null; }
  if (!pending || pending.profile !== state.profile.id) return;
  try {
    const saved = await call('game_campaign_finish', { p_profile: pending.profile, p_run: pending.run, p_result: pending.result }, 'Couldn’t save your last battle.', T);
    remember(PENDING_KEY, null);
    applyCampaignResult(pending.mode, pending.at, saved);
    toast('Your last battle was saved.', { type: 'success' });
  } catch (error) {
    // Refused (P0001), usually "That battle is already over" because it was
    // saved before the reload: nothing to resend. Otherwise keep it for the next load.
    if (error.code === 'P0001') remember(PENDING_KEY, null);
  }
}

function openMap() {
  remember(PLACE_KEY, 'campaign');
  closeSheet();
  scene.suspend(true);
  refs.keep.inert = true;
  worldMap = openWorldMap({
    progress: new Map(state.campaign.progress),
    tier: state.campaign.tier,
    heroPicker,
    play: (world, level, mode) => startCampaign(mode, { world, level }, null),
    onClose: () => {
      worldMap = null;
      if (!state.battleOpen) { refs.keep.inert = false; scene.suspend(false); remember(PLACE_KEY, 'keep'); }
    },
  });
}

async function resumeCampaign() {
  await resendPendingFinish();
  await loadCampaign();
  if (state.campaign.error || state.campaign.missing || worldMap || state.battleOpen) return;
  openMap();
}

async function prestige(button) {
  setBusy(button, true, 'Starting over…');
  try {
    const result = await call('game_campaign_prestige', { p_profile: state.profile.id }, 'Couldn’t start the next tier.');
    toast(`Tier ${result.tier}: the campaign starts again, tougher and richer.`, { type: 'success' });
    fireConfetti({ colours: ['--game-gold', '--keep-btn-gold', '--keep-gem'], count: 60 });
    state.campaign.loaded = false;
    state.campaign.openedAt = 0;
    renderSheet();
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/**
 * Puts the campaign's own screens back after a battle, or after a battle
 * that never opened: the world map if it's open, otherwise the keep. It
 * never waits on the network. Every way out of startCampaign ends here,
 * because a keep left `inert` under a hidden map is a frozen app.
 */
function showCampaignHome() {
  state.battleOpen = false;
  if (worldMap) {
    worldMap.update(state.campaign.progress);
    worldMap.hide(false);
  } else {
    refs.keep.inert = false;
    scene.suspend(false);
    remember(PLACE_KEY, 'keep');
    if (state.sheet) renderSheet();
  }
  renderHud();
}

/**
 * What a saved battle changed, applied here from the server's own answer
 * (wallet, rewards, the counted result) instead of reading everything back:
 * two requests a battle, start and finish, and nothing else.
 */
function applyCampaignResult(mode, at, saved) {
  if (!saved || typeof saved !== 'object') return;
  if (saved.wallet) setWallet(saved.wallet);
  for (const r of saved.rewards ?? []) {
    const c = state.characters.find((x) => x.character === r.character);
    if (!c) continue;
    if (r.kind === 'xp') c.xp = r.total;
    if (r.kind === 'cards') c.pieces = (c.pieces ?? 0) + r.count;
  }
  const C = state.campaign;
  if (mode === 'normal' || mode === 'heroic' || mode === 'iron') {
    // A win the server counted (not refused as too quick or too late).
    if (!saved.reason && saved.result > 0) {
      const key = `${at.world}-${at.level}`;
      const prev = C.progress.get(key) ?? { profile_id: state.profile.id, tier: C.tier, world: at.world, level: at.level, stars: 0, heroic: false, iron: false, wins: 0 };
      C.progress.set(key, {
        ...prev,
        stars: mode === 'normal' ? Math.max(prev.stars, saved.result) : prev.stars,
        heroic: prev.heroic || mode === 'heroic',
        iron: prev.iron || mode === 'iron',
        wins: prev.wins + 1,
      });
      worldMap?.update(C.progress);
    }
  } else {
    // Daily, Endless and Weekly boards hold both profiles' scores: mark them
    // old, and the hub re-reads them once, the next time it opens.
    C.loadedAt = 0;
  }
  renderHud();
}

let campaignStarting = false;

/**
 * Makes a level's sprite sheets with a loading bar over everything, and
 * never holds the level up for long: after SPRITE_WAIT_MS it starts anyway
 * (the painted figures stand in for any not ready yet).
 */
const SPRITE_WAIT_MS = 12000;
async function spritesWithBar(list, world) {
  const fill = el('span', { class: 'sprite-load__fill' });
  const box = el('div', { class: 'sprite-load', role: 'status', 'aria-live': 'polite' }, [
    el('p', { class: 'sprite-load__text', text: 'Gathering the troops…' }),
    el('span', { class: 'sprite-load__bar' }, [fill]),
  ]);
  let shown = false;
  // only shown if it takes a moment (sheets already made come back at once)
  const showTimer = setTimeout(() => { shown = true; document.body.append(box); }, 250);
  try {
    await Promise.race([
      prepareSprites(list, world, (k) => { fill.style.transform = `scaleX(${k.toFixed(3)})`; }),
      new Promise((r) => setTimeout(r, SPRITE_WAIT_MS)),
    ]);
  } catch { /* the painted figures stand in */ } finally {
    clearTimeout(showTimer);
    if (shown) box.remove();
  }
}

async function startCampaign(mode, at, button) {
  if (campaignStarting || state.battleOpen) return;
  if (state.campaign.stale) { toast('The campaign’s rules were updated. Reload the page first.', { type: 'error' }); return; }
  const hero = pickedHero();
  if (!hero) { toast('Pick a hero for the campaign first.', { type: 'error' }); return; }
  campaignStarting = true;
  if (button) setBusy(button, true, 'Opening…');
  let run;
  try {
    run = await call('game_campaign_start', {
      p_profile: state.profile.id, p_mode: mode, p_world: at?.world ?? null, p_level: at?.level ?? null, p_hero: hero.character,
    }, 'Couldn’t start that battle.', T);
  } catch (error) {
    toast(error.message, { type: 'error' });
    return;
  } finally {
    campaignStarting = false;
    if (button?.isConnected) setBusy(button, false);
  }

  const following = at && mode === 'normal' ? fromIndex(indexOf(at.world, at.level) + 1) : null;
  try {
    const spec = mode === 'daily' ? dailySpec(run.today)
      : mode === 'endless' ? endlessSpec(run.week)
        : mode === 'weekly' ? weeklySpec(run.week)
          : levelSpec(at.world, at.level, { tier: run.tier, mode });
    state.battleOpen = true;
    remember(PLACE_KEY, 'campaign');
    scene.suspend(true);
    refs.keep.inert = true;
    worldMap?.hide(true);
    // the level's figures, made from the 3D models (or read back from the last time): a short bar
    await spritesWithBar(spritesFor(spec, hero.character), spec.world ?? 1);
    openCampaign({
      spec,
      heroKey: hero.character,
      heroLevel: hero.level,
      heroXp: hero.xp ?? 0,
      flag: state.profile.avatar_color,
      next: Boolean(following && following.world <= 5),
      // The save outlives the battle screen: leaving before it lands still
      // gets the gold, the XP and the stars applied when it does.
      finish: async (result) => {
        // Written down first: if iOS reloads the page mid-save, the next load sends it again.
        remember(PENDING_KEY, { profile: state.profile.id, run: run.run, result, mode, at });
        let saved;
        try {
          saved = await call('game_campaign_finish', { p_profile: state.profile.id, p_run: run.run, p_result: result }, 'Couldn’t save the result.');
        } catch (error) {
          // The server said no (P0001: one of our functions refused it): nothing
          // to resend. Anything else (no network, a timeout) and it may never
          // have arrived: keep the note, and the next load sends it again.
          if (error.code === 'P0001') remember(PENDING_KEY, null);
          throw error;
        }
        remember(PENDING_KEY, null);
        try { applyCampaignResult(mode, at, saved); } catch (error) { console.error('Kindlekeep: applying a campaign result', error); }
        return saved;
      },
      onClose: (result, { replay, next } = {}) => {
        // The screens come back first, synchronously; whatever starts next
        // starts from a working app, so its failure can't freeze anything.
        try {
          showCampaignHome();
        } finally {
          if (replay) startCampaign(mode, at, null);
          else if (next && following) startCampaign('normal', following, null);
        }
      },
    });
  } catch (error) {
    console.error('Kindlekeep: opening a campaign battle', error);
    document.querySelector('.camp')?.remove();
    showCampaignHome();
    toast('That battle couldn’t open. Try again, or reload the page.', { type: 'error' });
  }
}

/* ================================================================ scene == */

function pushScene() {
  const scouting = state.scouting;
  scene.setData({
    buildings: scouting ? scouting.buildings : state.buildings,
    defs: state.types,
    levels: state.levels,
    mode: scouting ? 'scout' : 'own',
    flag: scouting ? scouting.profile.avatar_color : state.profile.avatar_color,
    obstacles: scouting ? (scouting.obstacles ?? []) : state.obstacles,
    landEdge: scouting ? null : landEdge(),
  });
  refreshLife();
}

/** The outer edge of the rings this town hall may clear (tiles), for the dashed line while building. */
/** Is the keep on screen (yours, or the one being scouted) under a shield right now? */
function shielded() {
  const until = state.scouting ? (state.scouting.revenge ? null : state.scouting.wallet?.shield_until) : state.wallet.shield_until;
  return Boolean(shieldLeft(until));
}

function landEdge() {
  if (state.land.missing) return null;
  const L = BALANCE.land;
  const th = townHall();
  const rings = L.rings.filter((r) => r.town_hall <= th).length;
  const mid = (L.grid - L.open) / 2;
  const a = Math.max(0, mid - rings * L.obstacle);
  return { x0: a, y0: a, x1: L.grid - a, y1: L.grid - a };
}

/* ============================================================ the view == */

/**
 * The camera opens framed on what's built (the scene's fit), then at the
 * zoom this player last left it at, if they changed it: a share of the
 * fitted zoom, so it suits any screen. Kept in profiles.view_prefs (one
 * jsonb: { keep, raid }); before that column exists, nothing is saved and
 * nothing goes wrong.
 */
function frameKeep() {
  scene.fit();
  if (!state.scouting && state.view.keep) scene.setZoomRatio(state.view.keep);
}

async function loadView() {
  try {
    const { data, error } = await supabase.from('profiles').select('view_prefs').eq('id', state.profile.id).maybeSingle();
    if (error) throw error;
    const v = data?.view_prefs ?? {};
    state.view = { keep: Number(v.keep) || null, raid: Number(v.raid) || null, loaded: true };
    if (state.view.keep && !state.scouting && !state.raid) scene.setZoomRatio(state.view.keep);
  } catch {
    // the column isn't there yet (sql/2026-12-view-prefs.sql): the fitted view it is
    state.view = { ...state.view, loaded: false };
  }
}

let viewTimer = 0;
function saveView(screen, ratio) {
  if (!state.view.loaded || !Number.isFinite(ratio)) return;
  const r = Math.round(ratio * 100) / 100;
  if (state.view[screen] === r) return;
  state.view[screen] = r;
  clearTimeout(viewTimer);
  // a pinch fires this a few times as it settles: one write, a moment later
  viewTimer = setTimeout(async () => {
    const { error } = await supabase.from('profiles').update({ view_prefs: { keep: state.view.keep, raid: state.view.raid } }).eq('id', state.profile.id);
    if (error) toast(describeError(error, 'Couldn’t remember your zoom.'), { type: 'error' });
  }, 1500);
}

/** What every raid and replay opens with: the zoom last used in a raid, and where a new one goes. */
const raidCam = () => ({ zoomRatio: state.view.raid, onZoomed: (ratio) => saveView('raid', ratio) });

/* ============================================================== village == */

/** The village's view of the keep on screen: footprints, levels, what's being built. */
function refreshLife() {
  if (!life) return;
  const list = state.scouting ? state.scouting.buildings : state.buildings;
  life.setMode(state.scouting ? 'scout' : 'own');
  life.setWild(Boolean(state.scouting?.wild));
  // Rio and Leah live in the owner's keep, and are there when it's scouted
  const keeper = state.scouting ? state.scouting.profile : state.profile;
  const keeperName = String(keeper?.name ?? '').trim().toLowerCase();
  life.setCats(BALANCE.village.cats.owners.includes(keeperName) || Boolean(keeper?.can_clear_chats));
  const obstacles = (state.scouting ? state.scouting.obstacles : state.obstacles) ?? [];
  life.setLayout(list.filter((b) => state.types.get(b.type)).map((b) => ({
    id: b.id, type: b.type, x: b.x, y: b.y, w: state.types.get(b.type).width, h: state.types.get(b.type).height,
    level: levelNow(b), building: isBuilding(b), room: b.type === 'house' && levelNow(b) >= 1 ? (levelRow('house', levelNow(b))?.capacity ?? 0) : 0,
  })), obstacles.map((o) => ({ x: o.x, y: o.y, w: BALANCE.land.obstacle, h: BALANCE.land.obstacle })));
  if (!state.scouting) life.setWallet({ gold: state.wallet.gold, cap: capacity() });
  const guards = (state.scouting ? state.scouting.guards : state.guards) ?? [];
  life.setGuards(guards.filter((g) => guardReady(g)).map((g) => ({ kind: g.kind, post: g.post })));
  // heroes outside the hero hall: the home defender first, then the strongest
  const chars = state.scouting ? (state.scouting.characters ?? []) : state.characters;
  const home = state.scouting ? state.scouting.home : state.homeHero;
  life.setHeroes([...chars].sort((a, b) => (b.character === home) - (a.character === home) || b.level - a.level)
    .map((c) => ({ key: c.character, level: c.level, home: c.character === home })));
}

/** '#d9530b' → [217, 83, 11], for the statue's sash. */
function rgbOf(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return [200, 90, 40];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const VISITS_KEY = 'streak.keep.visitsShown';
let villageMissing = false;
let villageAlarm = false;
let villageLoading = false;
let awayReaction = null;

/**
 * Today's habits and streak (festival, sleepy, statue, flame), a raid being
 * played on this keep right now (the alarm), and visitors (a messenger).
 * One small read, on the bell's 30-second beat while the keep is open.
 */
async function loadVillage() {
  if (!life || villageMissing || villageLoading || state.raid || state.battleOpen) return;
  villageLoading = true;
  try {
    const v = await call('game_village', { p_profile: state.profile.id }, 'Couldn’t check on the village.', T);
    life.setMood({ total: v.habits ?? 0, done: v.done ?? 0, streak: v.streak ?? 0, color: rgbOf(state.profile.avatar_color) });
    // the headcount and the mood, both the server's
    if (v.villagers !== undefined && v.villagers !== null) {
      state.villagers = v.villagers;
      life.setPopulation(v.villagers);
      if (v.joined > 0) toast(v.joined === 1 ? 'A new villager moved in: every habit was done!' : `${v.joined} new villagers moved in: every habit done, day after day.`, { type: 'success', duration: 5000 });
      if (v.left > 0) toast(v.left === 1 ? 'A villager packed up and left: no habit done that day.' : `${v.left} villagers left: days with no habit done.`, { type: 'info', duration: 5000 });
    }
    if (v.happiness) {
      const before = state.happiness?.score;
      state.happiness = v.happiness;
      life.setHappiness(v.happiness.score);
      if (before !== v.happiness.score) renderChips();
    }
    if (v.under_attack && !villageAlarm) {
      villageAlarm = true;
      life.setAlarm(true);
      toast('Your keep is under attack! The villagers are running for the town hall.', { type: 'info', duration: 6000 });
    } else if (!v.under_attack && villageAlarm) {
      villageAlarm = false;
      life.setAlarm(false);
      // The raid is over: its "While you were away" card now (the villagers
      // react when it closes), or straight to repairs or a party if a battle
      // or the map is in the way.
      await refreshRaids({ announce: true });
      if (!away) {
        const last = state.raids.defense[0];
        if (last) life.react(last.stars ? 'repair' : 'celebrate');
      }
    }
    // a messenger for each visitor not shown yet this session
    let shown = [];
    try { shown = JSON.parse(sessionStorage.getItem(VISITS_KEY) ?? '[]'); } catch { shown = []; }
    const fresh = (v.visits ?? []).filter((x) => !shown.includes(`${x.by}:${x.at}`) && x.by !== state.profile.id);
    if (fresh.length) {
      const who = profileOf(fresh[fresh.length - 1].by);
      life.visit(who?.name ?? 'Someone', who?.avatar_color);
      try { sessionStorage.setItem(VISITS_KEY, JSON.stringify([...shown, ...fresh.map((x) => `${x.by}:${x.at}`)].slice(-20))); } catch { /* this visit only */ }
    }
  } catch (error) {
    if (NOT_SET_UP.has(error.code)) villageMissing = true;
  } finally {
    villageLoading = false;
  }
}

/** Coins from a mine's bubble fly up to the gold counter. */
function coinFlight(from, n = 6) {
  const target = refs.res.querySelector('.keep-res--gold .keep-res__coin') ?? refs.res;
  const to = target.getBoundingClientRect();
  if (reducedMotion() || !to.width) return;
  for (let i = 0; i < n; i += 1) {
    const coinEl = el('span', { class: 'keep-coin-fly', 'aria-hidden': 'true' });
    coinEl.innerHTML = COIN_SVG;
    coinEl.style.left = `${from.x - 10}px`;
    coinEl.style.top = `${from.y - 10}px`;
    document.body.append(coinEl);
    const dx = to.left + to.width / 2 - from.x;
    const dy = to.top + to.height / 2 - from.y;
    const lift = -40 - Math.random() * 40;
    coinEl.animate([
      { transform: 'translate(0, 0) scale(0.6)', opacity: 0 },
      { transform: `translate(${dx * 0.35 + (Math.random() - 0.5) * 40}px, ${lift}px) scale(1)`, opacity: 1, offset: 0.35 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.7)`, opacity: 0.9 },
    ], { duration: 620 + i * 70, easing: 'cubic-bezier(0.45, 0, 0.55, 1)', fill: 'forwards' }).finished
      .catch(() => {}).finally(() => coinEl.remove());
  }
}

/** A tap on a mine's coin bubble: collect straight away, coins to the counter. */
async function collectFromBubble(b, at) {
  if (state.scouting) return;
  keepSound.wake();
  keepSound.play('coin');
  coinFlight(at);
  await collect(b, null);
}

function select(id) {
  state.selected = id;
  scene.select(id);
  if (id) {
    openSheet('building', { focus: false });
    scene.reveal(id);
  }
}

/* A once-a-second pulse: countdowns, finished builds, mine bubbles. */
let lastBusy = null;
function tick() {
  if (document.visibilityState !== 'visible') return;
  const shieldEl = refs.chips?.querySelector('[data-shield]');
  if (shieldEl) {
    const left = shieldLeft(state.scouting ? state.scouting.wallet?.shield_until : state.wallet.shield_until);
    if (left) shieldEl.textContent = spanText(left);
    else renderHud();
  }
  if (state.scouting && !state.raid && refs.place.querySelector('[data-shield-hint]') && !shieldLeft(state.scouting.wallet?.shield_until)) renderRaidBar();
  const node = refs.sheet.querySelector('[data-countdown]');
  if (node) {
    const b = state.buildings.find((x) => x.id === node.dataset.countdown);
    if (b && isBuilding(b)) {
      node.textContent = `Ready in ${formatDuration(secondsLeft(b))}`;
      const total = levelRow(b.type, b.upgrading_to)?.build_seconds ?? 1;
      const bar = refs.sheet.querySelector('.keep-progress span');
      if (bar) bar.style.transform = `scaleX(${Math.min(1, 1 - secondsLeft(b) / total).toFixed(3)})`;
    } else if (b) {
      renderSheet();
    }
  }
  const busy = busyBuilders();
  if (lastBusy !== null && busy < lastBusy && !state.scouting) {
    const finished = state.buildings.filter((b) => b.upgrade_ends_at && !isBuilding(b) && !b.announced);
    for (const b of finished) {
      b.announced = true;
      scene.celebrate(b, levelNow(b));
      keepSound.play('levelup', { volume: 0.45 });
      toast(`${typeName(b.type)} level ${levelNow(b)} is ready.`, { type: 'success', duration: 2600 });
    }
    renderHud();
    refreshLife();
    renderBuildBar();
  }
  lastBusy = busy;
  const guardNode = refs.sheet.querySelector('[data-guard-countdown]');
  if (guardNode) {
    const g = state.guards.find((x) => x.id === guardNode.dataset.guardCountdown);
    if (g && !guardReady(g)) guardNode.textContent = formatDuration((Date.parse(g.ready_at) - Date.now()) / 1000);
    else { renderSheet(); refreshLife(); }
  }
  if (state.sheet === 'building' && !node) {
    const b = state.buildings.find((x) => x.id === state.selected);
    if (b?.type === 'goldmine') {
      const btn = refs.sheet.querySelector('.keep-actions .btn--primary');
      const stock = mineStock(b, levelRow('goldmine', levelNow(b)));
      if (btn && !btn.disabled !== stock >= 1) renderSheet();
      else if (btn && stock >= 1) btn.textContent = `Collect ${formatNumber(stock)} gold`;
    }
  }
}

/* ================================================================ setup == */

function renderSetupNeeded(error) {
  const missing = NOT_SET_UP.has(error?.code);
  refs.keep.classList.add('is-empty');
  clear(refs.stage).append(el('div', { class: 'keep-empty' }, emptyState(missing
    ? {
        title: `${GAME_NAME} needs one database step`,
        body: 'Run sql/2026-11-kindlekeep.sql in the Supabase SQL editor, then reload this page.',
        actionLabel: 'Reload',
        onAction: () => window.location.reload(),
      }
    : {
        title: `Couldn’t open ${GAME_NAME}`,
        body: error?.message ?? 'Something went wrong loading the keep.',
        actionLabel: 'Try again',
        onAction: () => window.location.reload(),
      })));
  refs.tabs.hidden = true;
}

export async function initKeepPage() {
  // The 3D keep's files start downloading now, while the session and the keep load
  if (new URLSearchParams(window.location.search).get('2d') !== '1') {
    import('./keep-3d.js?v=111').then((m) => {
      m.prefetch3d();
      // hero portraits are rendered here in 3D, and saved for every page
      enablePortraits(() => m.loadThree());
      // ...and the campaign's figures, from the same 3D models (keep-sprites.js)
      enableSprites(() => m.loadThree());
      // the rest are made in the background once the keep has settled (a card asks for its own at once)
      setTimeout(() => warmPortraits(CHARACTERS.map((c) => c.key)), 6000);
    }).catch(() => {});
  }
  await requireSession();
  const profile = await requireActiveProfile();
  state.profile = profile;
  applyProfileTheme(profile.id);
  // iPhone Safari pinch-zooms the page even with maximum-scale=1; the game
  // has its own pinch, so the page's is switched off here.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());

  refs = {
    keep: document.getElementById('keep'),
    title: document.getElementById('keep-title'),
    sub: document.getElementById('keep-sub'),
    res: document.getElementById('keep-res'),
    banner: document.getElementById('keep-banner'),
    stage: document.getElementById('keep-stage'),
    canvas: document.getElementById('keep-canvas'),
    place: document.getElementById('keep-place'),
    tool: document.getElementById('keep-tool'),
    build: document.getElementById('keep-build'),
    pop: document.getElementById('keep-pop'),
    sheet: document.getElementById('keep-sheet'),
    tabs: document.getElementById('keep-tabs'),
    heroModal: document.getElementById('hero-modal'),
    chips: document.getElementById('keep-chips'),
    bell: document.getElementById('keep-bell'),
    help: document.getElementById('keep-help'),
  };
  refs.sub.textContent = 'Opening the gates…';
  P = readKeepPalette();

  try {
    state.wallet = await call('game_open', { p_profile: profile.id, p_timezone: deviceTimezone() }, `Couldn’t open ${GAME_NAME}.`);
    const [keep, profiles] = await Promise.all([loadKeep(profile.id), listProfiles(), loadCatalogue(), loadGuardTypes(), loadLandRules()]);
    state.buildings = keep.buildings;
    warnOverlaps(state.buildings);
    state.obstacles = keep.obstacles;
    state.characters = keep.characters;
    state.guards = keep.guards;
    state.homeHero = keep.home;
    if (keep.wallet) state.wallet = keep.wallet;
    state.others = profiles.filter((p) => p.id !== profile.id);
  } catch (error) {
    renderSetupNeeded(error);
    return;
  }
  announceWallet(profile.id, state.wallet, { animate: false });

  life = createVillage({ mode: 'own' });
  if (new URLSearchParams(window.location.search).get('debug') === '1') {
    window.__village = life;
    // For tests: open a building's sheet without tapping the canvas.
    window.__keep = {
      select: (id) => select(id),
      buildings: () => state.buildings.map((b) => ({ id: b.id, type: b.type, x: b.x, y: b.y, level: b.level })),
      // where a tile is on screen (client pixels), for tests that drag and tap
      screenOf: (tx, ty) => {
        const cam = scene.camera;
        const r = refs.canvas.getBoundingClientRect();
        return { x: r.left + cam.ox + tx * TILE * cam.s, y: r.top + cam.oy + ty * TILE * TILT * cam.s };
      },
      get edit() { return scene.edit; },
      celebrate: (id) => { const b = state.buildings.find((x) => x.id === id); if (b) scene.celebrate(b, levelNow(b)); },
      obstacles: () => state.obstacles.map((o) => ({ ...o })),
      tapObstacle: (id) => { const o = state.obstacles.find((x) => x.id === id); if (o) openObstacle(o); },
      get selection() { return [...state.selection]; },
      get camera() { return scene.camera; },
      lookAt: (tx, ty) => scene.lookAt(tx, ty),
      zoomTo: (s) => scene.zoomTo(s),
      state: () => ({ buildMode: state.buildMode, editing: state.editing, selectMode: state.selectMode, ranges: state.ranges, sheet: state.sheet, pop: state.pop, gold: state.wallet.gold }),
    };
  }
  scene = createBaseScene(refs.canvas, {
    life,
    // the keep in 3D (keep-3d.js); ?2d=1 shows the painted keep instead
    three: new URLSearchParams(window.location.search).get('2d') !== '1',
    onTap(b) {
      keepSound.wake();
      closePop();
      if (!b) { closeSheet(); return; }
      life.poke(b);      // the bell rings, the mine wheel races, anything else bounces
      select(b.id);
    },
    onCollect: (b, at) => collectFromBubble(b, at),
    onObstacle(o) {
      keepSound.wake();
      if (state.scouting) { toast(`${clearCost(o.kind, o.ring).name}: ${state.scouting.profile.name} hasn’t cleared it yet.`, { type: 'info', duration: 2000 }); return; }
      closeSheet();
      openObstacle(o);
    },
    showLandEdge: () => state.buildMode,
    // the camera frames what's built (yours, or the keep being scouted), with room for the HUD and the tab bar
    bounds() {
      const list = (state.scouting ? state.scouting.buildings : state.buildings).filter((b) => b.type !== 'path' && state.types.get(b.type));
      if (!list.length) return null;
      let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
      for (const b of list) {
        const d = state.types.get(b.type);
        x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + d.width); y1 = Math.max(y1, b.y + d.height);
      }
      return { x0, y0, x1, y1 };
    },
    insets: () => ({ top: (refs.keep.querySelector('.keep-hud')?.offsetHeight ?? 70) + 8, bottom: (refs.keep.querySelector('#keep-tabs')?.offsetHeight ?? 100) + 16 }),
    // the player's zoom on their own keep, remembered in the profile
    onZoomed: (ratio) => { if (!state.scouting && !state.raid) saveView('keep', ratio); },
    // the camera opens on the town hall (yours, or the keep being scouted)
    centre() {
      const list = state.scouting ? state.scouting.buildings : state.buildings;
      const th = list.find((b) => b.type === 'townhall');
      return th ? { x: th.x + 2, y: th.y + 2 } : null;
    },
    // Before the village migration the server's plot is the old 20 × 20.
    landOk: (x, y, w, h) => !state.land.missing || (x + w <= 20 && y + h <= 20),
    // Something lifted off as a ghost (a building dragged, a card dropped): the toolbar takes over.
    onEdit(edit) {
      if (!edit) return;
      if (!state.editing) {
        state.editing = true;
        if (state.sheet) closeSheet();
        layoutChrome();
      }
      renderEditBar();
    },
    onEditBlocked: () => toast('That spot is taken.', { type: 'info', duration: 1400 }),
    onEditFull: () => toast('That’s as many as this town hall allows.', { type: 'info', duration: 2000 }),
    maxItems: (type) => (state.limits.get(`${type}:${townHall()}`) ?? 0) - state.buildings.filter((b) => b.type === type).length,
    canSelect: () => state.buildMode && !state.editing && !state.selectMode,
    onLongPress(target) {
      startSelect(target ? [target.id] : []);
      keepSound.play('click', { volume: 0.5 });
      navigator.vibrate?.(12);
    },
    onSelectToggle: toggleSelected,
    onBox(ids) {
      for (const id of ids) state.selection.add(id);
      scene.setSelection(state.selection);
      renderSelectBar();
    },
    locked: () => Boolean(state.scouting),
    // The world runs under the tab bar (or the build bar), and under the sheet when one is open.
    bottomInset: () => (state.buildMode && !state.sheet ? refs.build.offsetHeight : refs.tabs.offsetHeight) + 12 + (refs.sheet.hidden ? 0 : refs.sheet.offsetHeight + 8),
    // While dragging: the toolbar at the bottom and the HUD at the top are the screen's edges.
    editInset: () => (refs.tool.hidden ? 0 : refs.tool.offsetHeight + 20),
    topInset: () => refs.keep.querySelector('.keep-hud')?.offsetHeight ?? 0,
    // A shield is a glass dome over the keep: yours, or the one you're scouting.
    // (in 3D the dome is a glass hemisphere in the scene: keep-world3d.js)
    afterDraw(c, { t, three }) {
      if (!three && shielded()) drawShieldDome(c, P, t, { still: reducedMotion(), low: graphics() === 'low' });
    },
    shielded: () => shielded(),
  });
  pushScene();
  frameKeep();
  loadView();
  renderHud();
  renderTabs();

  // A theme switch elsewhere (another tab) or by the system repaints the keep.
  const repaint = () => {
    P = readKeepPalette();
    scene.setPalette(P);
    if (state.sheet) renderSheet();
  };
  new MutationObserver(repaint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', repaint);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || refs.heroModal.open || state.raid || state.battleOpen || worldMap) return;
    if (state.pop) closePop();
    else if (state.editing) cancelEdit();
    else if (state.selectMode) { endSelect(); renderBuildBar(); }
    else if (state.sheet) closeSheet();
    else if (state.buildMode) exitBuildMode();
    else if (state.scouting) { stopScouting(); renderTabs(); }
  });

  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || state.scouting || state.raid || state.battleOpen) return;
    // Builds finish while the app is closed; settle them and re-read.
    try {
      state.wallet = await call('game_open', { p_profile: profile.id, p_timezone: deviceTimezone() }, `Couldn’t refresh ${GAME_NAME}.`);
      const keep = await loadKeep(profile.id);
      state.buildings = keep.buildings;
      state.obstacles = keep.obstacles;
      if (keep.wallet) state.wallet = { ...state.wallet, ...keep.wallet };
      state.characters = keep.characters;
      state.guards = keep.guards;
      state.homeHero = keep.home;
      pushScene();
      renderHud();
      if (state.sheet) renderSheet();
    } catch (error) {
      toast(error.message, { type: 'error' });
    }
    // A new month while the app sat open: close the season first.
    if (new Date().getMonth() !== leagueMonth) { leagueMonth = new Date().getMonth(); await loadLeague(); }
    refreshRaids({ announce: true });
    refreshTickets();
  });

  refs.help.addEventListener('click', () => { exitBuildMode(); if (state.scouting) stopScouting(); openSheet('help'); });
  initNotifications({ host: refs.bell, profile, toastFn: toast, ui: { el, clear }, variant: 'game' });

  // The bell's poll says when a raid landed, a shield moved or a chest is waiting.
  window.addEventListener('streak:notify-poll', (event) => {
    loadVillage();
    const d = event.detail ?? {};
    state.league.achievementsWaiting = Math.max(0, (d.rewards ?? 0) - state.league.unclaimed.length);
    if (state.raid || state.battleOpen) return;
    const moved = d.trophies !== undefined && (d.trophies !== state.wallet.trophies || (d.shield_until ?? null) !== (state.wallet.shield_until ?? null));
    if (moved) { state.wallet.trophies = d.trophies; state.wallet.shield_until = d.shield_until ?? null; }
    if (d.raids > state.raids.unseen) refreshRaids({ announce: !worldMap });
    renderHud();
  });
  // A tap in the bell on something in the keep opens it here, no reload.
  window.addEventListener('streak:open-notification', (event) => {
    const url = new URL(event.detail.href, window.location.href);
    if (!url.pathname.endsWith('/keep.html') || state.raid || state.battleOpen || worldMap) return;
    event.preventDefault();
    closeAway();
    if (!openFromLink(url.search)) { if (state.scouting) stopScouting(); closeSheet(); }
  });

  // The season first (it may close last month and reset trophies), then the log.
  const linked = ['raid', 'revenge', 'replay', 'season', 'open'].some((k) => new URLSearchParams(window.location.search).has(k));
  loadLeague().then(async () => {
    leagueMonth = new Date().getMonth();
    loadVillage().then(() => { loadMerchant(); maybeGuest(); });
    await refreshRaids({ announce: !linked && recall(PLACE_KEY) !== 'campaign' });
    refreshTickets();
    if (linked) {
      openFromLink(window.location.search);
      const url = new URL(window.location.href);
      for (const k of ['raid', 'revenge', 'replay', 'season', 'open']) url.searchParams.delete(k);
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  });
  if (recall(PLACE_KEY) === 'campaign') {
    // iOS reloaded the page in the campaign: back to the world map, with
    // any save that was cut off sent first.
    resumeCampaign();
  } else {
    loadCampaign({ boot: true }).then(resendPendingFinish);
  }

  // The village migration not run yet: say exactly what's missing, once a visit.
  if (state.land.missing || !state.types.has('house')) {
    toast('This update needs one database step: run sql/2026-12-kindlekeep-village.sql in the Supabase SQL editor, then reload. Until then the new land, buildings and paths are missing.', { type: 'info', duration: 12000 });
  }

  // First visit: open the Build list so there's an obvious first move.
  if (state.buildings.length === 1) {
    enterBuildMode();
    toast(`Welcome to ${GAME_NAME}. Every habit you tick pays 50 gold; spend it here.`, { type: 'info', duration: 6000 });
  }
}

export { GRID };
