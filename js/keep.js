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
 */

import './keep-debug.js?v=57';   // ?debug=1 only: the memory overlay; first, to see every canvas
import { supabase, describeError } from './supabase.js?v=57';
import { requireSession } from './auth.js?v=57';
import { requireActiveProfile, listProfiles } from './profiles.js?v=57';
import { el, clear, toast, setBusy, applyProfileTheme, emptyState, initials, skeletonList, fireConfetti } from './ui.js?v=57';
import { announceWallet, COIN_SVG } from './gold.js?v=57';
import { deviceTimezone } from './rewards.js?v=57';
import {
  GAME_NAME, CHARACTERS, RARITIES, BUILDING_INFO, BUILDERS, MAX_CHARACTER_LEVEL, GRID,
  characterInfo, statsAt, levelNow, isBuilding, secondsLeft, formatDuration, gemsToFinish,
  mineStock, formatNumber,
} from './keep-data.js?v=57';
import { readKeepPalette, characterCanvas, paintPortrait } from './keep-art.js?v=57';
import { buildingIcon } from './keep-art-buildings.js?v=57';
import { createBaseScene } from './keep-scene.js?v=57';
import { BALANCE, buildingAt, troopAt, rulesMatch, DEFENSES, campaignRulesMatch } from './keep-balance.js?v=57';
import { openRaid, shortName } from './keep-battle.js?v=57';
import { openCampaign, mapThumbnail } from './keep-campaign.js?v=57';
import { openWorldMap } from './keep-worldmap.js?v=57';
import { WORLDS, levelSpec, dailySpec, endlessSpec, weeklySpec, fromIndex, indexOf } from './keep-levels.js?v=57';
import { heroStats, heroLevelFor } from './keep-td.js?v=57';
import { keepSound } from './keep-sound.js?v=57';
import { releaseCanvases, graphics, setGraphics } from './keep-paint.js?v=57';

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
  sheet: null,          // 'building' | 'build' | 'heroes' | 'attack' | 'deck' | 'log'
  selected: null,
  placing: null,        // building type being placed
  deck: [],             // the raid deck being picked, in cycle order
  raid: null,           // the open raid or replay
  raids: { loaded: false, missing: false, defense: [], attack: [], today: 0, unseen: 0 },
  logView: 'defense',
  campaign: { loaded: false, missing: false, tier: 0, progress: new Map(), daily: [], endless: [], weekly: [] },
  battleOpen: false,
};

let refs = {};
let scene = null;
let P = null;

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

async function loadKeep(profileId) {
  const [buildings, characters, wallets] = await Promise.all([
    read(supabase.from('game_buildings').select('*').eq('profile_id', profileId), 'Couldn’t load the keep.'),
    read(supabase.from('game_characters').select('*').eq('profile_id', profileId), 'Couldn’t load the heroes.'),
    read(supabase.from('game_profiles').select('gold, gems, trophies').eq('profile_id', profileId), 'Couldn’t load the gold.'),
  ]);
  return { buildings, characters, wallet: wallets[0] ?? null };
}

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
  if (next.build_seconds > 0 && busyBuilders() >= BUILDERS) return 'Both builders are busy.';
  if (state.wallet.gold < next.cost) return `You need ${formatNumber(next.cost - state.wallet.gold)} more gold.`;
  return null;
}

/** Why a new building of this type can't be placed, or null. */
function buildBlock(type) {
  const first = levelRow(type, 1);
  const th = townHall();
  if (!first) return 'Not available.';
  if (first.town_hall > th) return `Needs a level ${first.town_hall} town hall.`;
  const count = state.buildings.filter((b) => b.type === type).length;
  const max = state.limits.get(`${type}:${th}`) ?? 0;
  if (count >= max) return max ? 'All built for this town hall level.' : `Needs a level ${th + 1} town hall.`;
  if (first.build_seconds > 0 && busyBuilders() >= BUILDERS) return 'Both builders are busy.';
  if (state.wallet.gold < first.cost) return `You need ${formatNumber(first.cost - state.wallet.gold)} more gold.`;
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
  refs.title.textContent = scouting ? `${scouting.profile.name}’s keep` : GAME_NAME;
  refs.sub.textContent = scouting
    ? `Town hall ${townHall(buildings)} · scouting`
    : `${state.profile.name} · Town hall ${townHall()}${state.campaign.tier ? ` · ★ Prestige ${state.campaign.tier}` : ''}`;

  clear(refs.res);
  if (scouting) {
    refs.res.append(el('span', { class: 'keep-res', title: 'Trophies' }, [el('span', { class: 'keep-res__icon', 'aria-hidden': 'true', text: '🏆' }), el('b', { text: String(scouting.wallet?.trophies ?? 0) })]));
    return;
  }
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
        'aria-label': `${BUILDERS - busyBuilders()} of ${BUILDERS} builders free`,
        title: 'Builders: one build or upgrade each',
      }, [el('span', { class: 'keep-res__icon', 'aria-hidden': 'true', text: '🔨' }), el('b', { class: 'num', text: `${BUILDERS - busyBuilders()}/${BUILDERS}` })]),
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
  if (state.sheet === 'build' || state.sheet === 'heroes' || state.sheet === 'log' || state.sheet === 'campaign') return state.sheet;
  return 'keep';
}

function renderTabs() {
  clear(refs.tabs);
  const active = activeTab();
  for (const tab of TABS) {
    const dot = tab.key === 'log' && state.raids.unseen > 0;
    refs.tabs.append(el('button', {
      class: 'keep-tab',
      type: 'button',
      'aria-pressed': String(tab.key === active),
      'aria-label': dot ? `${tab.label}, ${state.raids.unseen} new raid${state.raids.unseen > 1 ? 's' : ''} on your keep` : null,
      onclick: () => onTab(tab.key),
    }, [
      el('span', { class: 'keep-tab__icon', 'aria-hidden': 'true', text: tab.icon }),
      el('span', { text: tab.label }),
      dot ? el('span', { class: 'keep-tab__dot', 'aria-hidden': 'true' }) : null,
    ]));
  }
}

function onTab(key) {
  cancelPlacing();
  if (key === 'keep') {
    if (state.scouting) stopScouting();
    closeSheet();
  } else if (key === 'build') {
    if (state.scouting) stopScouting();
    openSheet('build');
  } else if (key === 'heroes') {
    if (state.scouting) stopScouting();
    openSheet('heroes');
  } else if (key === 'attack') {
    if (state.scouting) openSheet('deck');
    else if (state.others.length === 1 && !state.raids.missing) startScouting(state.others[0]);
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
  else if (state.sheet === 'build') renderBuildSheet();
  else if (state.sheet === 'heroes') renderHeroesSheet();
  else if (state.sheet === 'attack') renderAttackSheet();
  else if (state.sheet === 'deck') renderDeckSheet();
  else if (state.sheet === 'log') renderLogSheet();
  else if (state.sheet === 'campaign') renderCampaignSheet();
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
  if (type === 'goldmine') {
    add('Makes', cur.gold_per_hour, nx.gold_per_hour, ' gold/h');
    add('Holds', cur.capacity, nx.capacity, ' gold');
  }
  if (DEFENSES.has(type) && fight) {
    add('Damage', fight.damage, fightNext?.damage, ' a shot');
    add('Fires every', fight.hitSpeed, null, 's', plain);
    add('Range', fight.range, fightNext?.range, ' tiles', plain);
    add('Hits', fight.air ? 'Ground and air' : 'Ground only', null, '', plain);
    if (fight.splash) add('Splash', fight.splash, null, ' tiles', plain);
  }
  if (type === 'trap' && fight) add('Damage', fight.damage, fightNext?.damage, ' to all nearby');
  if (type !== 'trap' && fight) add('Health', fight.hp, fightNext?.hp);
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
      }, [`Upgrade to level ${next.level} · `, coinIcon(), ` ${formatNumber(next.cost)}`, next.build_seconds ? ` · ${formatDuration(next.build_seconds)}` : '']));
      if (block) actions.append(el('p', { class: 'keep-reason', text: block }));
    } else {
      actions.append(el('p', { class: 'keep-reason', text: 'At its highest level.' }));
    }
    body.append(el('p', { class: 'faint keep-hint', text: 'Drag it to move it anywhere on the grid.' }));
  }
  body.append(actions);

  refs.sheet.append(sheetHead(`${BUILDING_INFO[b.type]?.icon ?? ''} ${name}`.trim(), sub), body);
}

/* --- the build list --- */

function renderBuildSheet() {
  const th = townHall();
  const body = el('div', { class: 'keep-sheet__body' });
  const list = el('ul', { class: 'build-list' });
  for (const type of state.types.values()) {
    if (type.type === 'townhall') continue;
    const first = levelRow(type.type, 1);
    if (!first) continue;
    const count = state.buildings.filter((b) => b.type === type.type).length;
    const max = state.limits.get(`${type.type}:${th}`) ?? 0;
    const block = buildBlock(type.type);
    const item = el('li', { class: `build-item${block ? ' is-blocked' : ''}` }, [
      el('span', { class: 'build-item__art' }, buildingIcon(type.type, type, 56, P)),
      el('div', { class: 'build-item__text' }, [
        el('span', { class: 'build-item__name', text: type.name }),
        el('span', { class: 'build-item__meta' }, [
          coinIcon(), el('span', { class: 'num', text: ` ${formatNumber(first.cost)}` }),
          el('span', { text: first.build_seconds ? ` · ${formatDuration(first.build_seconds)}` : ' · instant' }),
          el('span', { class: 'num', text: ` · ${count}/${max}` }),
        ]),
        block ? el('span', { class: 'build-item__why', text: block }) : null,
      ]),
      el('button', {
        class: 'btn btn--primary',
        type: 'button',
        disabled: Boolean(block),
        'aria-label': `Build a ${type.name.toLowerCase()} for ${first.cost} gold`,
        onclick: () => startPlacing(type.type),
      }, ['Build']),
    ]);
    list.append(item);
  }
  body.append(list);
  refs.sheet.append(sheetHead('Build', `Town hall ${th} · ${BUILDERS - busyBuilders()} of ${BUILDERS} builders free`), body);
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
      ? `${info.name}, ${rarity.label.toLowerCase()}, level ${owned.level}${ready ? ', ready to upgrade' : ''}`
      : `Not found yet, ${rarity.label.toLowerCase()}`,
    onclick: () => openHero(info.key),
  }, [
    el('span', { class: 'hero-card__frame' }, [
      el('span', { class: 'hero-card__glow', 'aria-hidden': 'true' }),
      portrait,
      owned ? el('span', { class: 'hero-card__level num', text: `${owned.level}` }) : null,
      el('span', { class: 'hero-card__gem', 'aria-hidden': 'true' }),
    ]),
    el('span', { class: 'hero-card__name', text: owned ? info.name : '???' }),
    el('span', { class: 'hero-card__role', text: owned ? info.role : rarity.label }),
    owned
      ? cost
        ? el('span', { class: 'hero-card__bar', 'aria-hidden': 'true' }, [
            el('span', { style: `transform: scaleX(${Math.min(1, owned.pieces / cost.pieces).toFixed(3)})` }),
            el('i', { class: 'num', text: `${owned.pieces}/${cost.pieces}` }),
          ])
        : el('span', { class: 'hero-card__max', text: 'Max level' })
      : el('span', { class: 'hero-card__bar is-empty', 'aria-hidden': 'true' }, el('i', { text: 'Not found yet' })),
  ]);
}

function renderHeroesSheet() {
  const owned = new Map(state.characters.map((c) => [c.character, c]));
  const sorted = [...CHARACTERS].sort((a, b) =>
    Number(owned.has(b.key)) - Number(owned.has(a.key)) || RARITIES[b.rarity].rank - RARITIES[a.rarity].rank);
  const body = el('div', { class: 'keep-sheet__body' }, [
    el('div', { class: 'hero-grid' }, sorted.map((info) => heroCard(info, owned.get(info.key)))),
    el('p', { class: 'faint keep-hint', text: 'Daily chests can hold any hero. Streak chests (3, 7, 14, 30, 60 and 100 days) always bring one you don’t have yet. Campaign stars bring cards too.' }),
  ]);
  refs.sheet.append(sheetHead('Heroes', `${owned.size} of ${CHARACTERS.length} found`), body);
}

let portraitLoop = 0;

function openHero(key, { celebrate = false } = {}) {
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
    actions.append(el('p', { class: 'keep-reason', text: 'Not found yet. Keep your streak going: every streak chest brings a hero you don’t have.' }));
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
  if (owned && !reducedMotion()) {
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
  dialog.append(
    el('div', { class: 'hero-modal__art' }, [
      el('span', { class: 'hero-modal__rays', 'aria-hidden': 'true' }),
      art,
      celebrate ? el('span', { class: 'hero-modal__levelup', text: `Level ${level}!` }) : null,
    ]),
    el('div', { class: 'modal__body hero-modal__body' }, [
      el('span', { class: 'hero-modal__rarity', text: rarity.label }),
      el('h2', { class: 'modal__title hero-modal__title', id: 'hero-title', text: owned ? info.name : 'Not found yet' }),
      owned ? el('p', { class: 'hero-modal__role', text: `${info.role} · level ${level}` }) : null,
      el('p', { class: 'muted', text: owned ? info.blurb : `A ${rarity.label.toLowerCase()} hero, still out there.` }),
      owned ? el('div', { class: 'hero-stats' }, [
        bar('Health', now.health, next?.health, STAT_MAX.health),
        now.heal ? bar('Heals', now.heal, next?.heal, STAT_MAX.damage / 3) : bar('Damage', now.damage, next?.damage, STAT_MAX.damage),
        bar('Speed', now.speed, null, STAT_MAX.speed),
        bar('Range', now.range, null, STAT_MAX.range),
      ]) : null,
      owned ? el('dl', { class: 'keep-stats' }, [
        el('div', { class: 'keep-stat' }, [el('dt', { text: 'Energy' }), el('dd', { class: 'num', text: String(now.energy) })]),
        el('div', { class: 'keep-stat' }, [el('dt', { text: 'Goes for' }), el('dd', { text: now.targets })]),
        el('div', { class: 'keep-stat' }, [el('dt', { text: 'Hits every' }), el('dd', { class: 'num', text: `${now.hitSpeed}s` })]),
      ]) : null,
      owned && camp.ability ? el('div', { class: 'hero-ability' }, [
        el('span', { class: 'hero-ability__icon', 'aria-hidden': 'true', text: '✨' }),
        el('span', { class: 'hero-ability__text' }, [
          el('b', { text: `Campaign: ${camp.ability.name}` }),
          el('span', { text: `${camp.ability.blurb} Every ${camp.ability.cooldown}s.` }),
        ]),
      ]) : null,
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
const raidsLeft = () => Math.max(0, LOOT.attacksPerDay - state.raids.today);
const profileOf = (id) => (id === state.profile.id ? state.profile : state.others.find((p) => p.id === id)) ?? null;
const nameOf = (id) => profileOf(id)?.name ?? 'Someone';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a full-destruction raid could take: the server's rule, worked out ahead for show. */
function lootFor(buildings, wallet) {
  const gold = wallet?.gold ?? 0;
  const vault = Math.max(0, Math.min(Math.floor((gold * LOOT.vaultPercent) / 100), gold - LOOT.defenderFloor));
  const mines = buildings
    .filter((b) => b.type === 'goldmine' && levelNow(b) >= 1)
    .reduce((sum, b) => sum + Math.floor((mineStock(b, levelRow('goldmine', levelNow(b))) * LOOT.minePercent) / 100), 0);
  return { vault, mines, total: vault + mines };
}

function avatarFor(p) {
  return el('span', { class: 'avatar avatar--sm', style: `--avatar: ${p.avatar_color}`, 'aria-hidden': 'true', text: initials(p.name) });
}

function renderAttackSheet() {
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
  refs.sheet.append(sheetHead('Attack', left
    ? `${left} of ${LOOT.attacksPerDay} raids left today. Scout a keep first; traps stay hidden.`
    : `All ${LOOT.attacksPerDay} raids used today. More tomorrow.`), body);
}

async function startScouting(other) {
  try {
    const keep = await loadKeep(other.id);
    if (!keep.buildings.length) {
      toast(`${other.name} hasn’t started a keep yet. It appears the first time they open ${GAME_NAME} or earn a reward.`, { type: 'info' });
      return;
    }
    state.scouting = { profile: other, buildings: keep.buildings, wallet: keep.wallet, loot: lootFor(keep.buildings, keep.wallet) };
    closeSheet();
    refs.banner.hidden = false;
    clear(refs.banner).append(
      el('span', { text: `Scouting ${other.name}. Traps stay hidden.` }),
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
  const left = raidsLeft();
  refs.place.hidden = false;
  refs.place.dataset.kind = 'raid';
  clear(refs.place).append(
    el('div', { class: 'keep-place__text' }, [
      el('span', { class: 'keep-place__cost' }, [
        coinIcon(), el('span', { text: '\u00a0Up to\u00a0' }), el('b', { class: 'num', text: formatNumber(s.loot.total) }), el('span', { text: '\u00a0to take' }),
      ]),
      el('span', { class: `keep-place__hint${left ? '' : ' is-bad'}`, text: left
        ? `${formatNumber(s.wallet?.gold ?? 0)} gold in ${s.profile.name}’s vault · ${left} of ${LOOT.attacksPerDay} raids left today`
        : `All ${LOOT.attacksPerDay} raids used today. More tomorrow.` }),
    ]),
    el('button', { class: 'btn btn--primary', type: 'button', disabled: !left, onclick: () => { openSheet('deck'); renderTabs(); } }, ['Pick troops']),
  );
}

function stopScouting() {
  state.scouting = null;
  refs.banner.hidden = true;
  if (refs.place.dataset.kind === 'raid') { refs.place.hidden = true; delete refs.place.dataset.kind; }
  closeSheet();
  pushScene();
  scene.fit();
  renderHud();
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
  const kept = Array.isArray(saved) ? saved.filter((k) => owned.has(k)) : [];
  return (kept.length ? kept : ownedHeroes().map((c) => c.character)).slice(0, BALANCE.battle.deckMax);
}

function toggleDeck(key) {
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
    return el('button', {
      class: `deck-card${pos >= 0 ? ' is-in' : ''}`,
      type: 'button',
      style: `--rarity: var(${RARITIES[info.rarity].token})`,
      'aria-pressed': String(pos >= 0),
      'aria-label': `${info.name}, level ${c.level}, ${t.energy} energy${pos >= 0 ? `, card ${pos + 1} in the deck` : ''}`,
      onclick: () => toggleDeck(c.character),
    }, [
      el('span', { class: 'deck-card__cost num', 'aria-hidden': 'true', text: String(t.energy) }),
      pos >= 0 ? el('span', { class: 'deck-card__pos num', 'aria-hidden': 'true', text: String(pos + 1) }) : null,
      characterCanvas(c.character, 56, P),
      el('span', { class: 'deck-card__name', text: shortName(c.character) }),
      el('span', { class: 'deck-card__level num', 'aria-hidden': 'true', text: `Lv ${c.level}` }),
    ]);
  }));
  const avg = state.deck.length
    ? (state.deck.reduce((sum, k) => sum + troopAt(k).energy, 0) / state.deck.length).toFixed(1)
    : '–';
  const left = raidsLeft();
  const body = el('div', { class: 'keep-sheet__body' }, [
    grid,
    el('p', { class: 'faint keep-hint', text: 'Cards come round in the order you pick them; the first four start in your hand. Energy refills as the raid goes on.' }),
  ]);
  const foot = el('div', { class: 'keep-sheet__foot' }, [
    el('button', {
      class: 'btn btn--primary btn--lg btn--block',
      type: 'button',
      disabled: !state.deck.length || !left,
      onclick: (e) => startRaid(e.currentTarget),
    }, [left ? `Raid ${target.name}` : 'No raids left today']),
  ]);
  refs.sheet.append(sheetHead('Pick your troops', `${state.deck.length} of ${max} · average ${avg} energy`, {
    onClose: () => { closeSheet(); renderRaidBar(); },
  }), body, foot);
}

async function loadRules() {
  const rows = await read(supabase.from('game_battle_rules').select('rules').eq('id', 1), 'Couldn’t load the raid rules.');
  return rows[0]?.rules ?? null;
}

async function startRaid(button) {
  const target = state.scouting?.profile;
  if (!target || !state.deck.length) return;
  setBusy(button, true, 'Opening the gates…');
  try {
    // Checked before the raid exists, so a stale page never wastes one of the day's raids.
    if (!rulesMatch(await loadRules())) {
      throw new KeepError('Raid rules changed since this page loaded. Reload the page, then raid again.');
    }
    const res = await call('game_attack_start', { p_attacker: state.profile.id, p_defender: target.id, p_deck: state.deck }, 'Couldn’t start the raid.');
    try { localStorage.setItem(deckStore(), JSON.stringify(state.deck)); } catch { /* a convenience only */ }
    state.raids.today += 1;
    closeSheet();
    beginRaid(res.attack, target);
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

function beginRaid(attack, target) {
  const th = townHall(state.scouting?.buildings ?? []);
  renderRaidBar();
  refs.place.hidden = true;
  scene.suspend(true);
  state.raid = openRaid({
    mode: 'live',
    attack,
    P,
    title: `${target.name}’s keep`,
    subtitle: `Town hall ${th} · up to ${formatNumber(attack.loot_available)} gold`,
    defs: state.types,
    levels: state.levels,
    flag: target.avatar_color,
    inert: refs.keep,
    async finish(record) {
      const res = await call('game_attack_finish', {
        p_attacker: state.profile.id,
        p_attack: attack.id,
        p_deploys: record.deploys,
        p_destroyed: record.destroyed,
        p_ticks: record.ticks,
      }, 'Couldn’t save the raid.');
      if (res?.wallet) setWallet(res.wallet);
      return res;
    },
    onClose() {
      state.raid = null;
      scene.suspend(false);
      stopScouting();
      renderTabs();
      refreshRaids();
    },
  });
}

/* --- the log --- */

const LOG_COLUMNS = 'id, attacker, defender, stars, destruction, gold_stolen, defender_seen_at, created_at, sim_version';

async function loadRaids() {
  const me = state.profile.id;
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const [defense, attack, today] = await Promise.all([
    read(supabase.from('game_attacks').select(LOG_COLUMNS).eq('defender', me).eq('status', 'finished')
      .order('created_at', { ascending: false }).limit(30), 'Couldn’t load the defence log.'),
    read(supabase.from('game_attacks').select(LOG_COLUMNS).eq('attacker', me).eq('status', 'finished')
      .order('created_at', { ascending: false }).limit(30), 'Couldn’t load the attack log.'),
    // The server counts the day in this profile's own timezone; this is the device's, close enough to show.
    read(supabase.from('game_attacks').select('id').eq('attacker', me).gte('created_at', midnight.toISOString()), 'Couldn’t count today’s raids.'),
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
    const r = state.raids.defense.find((x) => !x.defender_seen_at);
    const more = state.raids.unseen > 1 ? ` (and ${plural(state.raids.unseen - 1, 'more raid')})` : '';
    toast(`${nameOf(r.attacker)} raided your keep: ${plural(r.stars, 'star')}, ${r.destruction}%, ${formatNumber(r.gold_stolen)} gold taken${more}. See the Log.`, { type: 'info', duration: 7000 });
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
  return side === 'defense'
    ? `${nameOf(r.attacker)} raided you — ${score}, stole ${formatNumber(r.gold_stolen)} gold`
    : `You raided ${nameOf(r.defender)} — ${score}, took ${formatNumber(r.gold_stolen)} gold`;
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
        return el('li', { class: `raid-log__row${fresh ? ' is-new' : ''}` }, [
          who ? avatarFor(who) : el('span', { class: 'avatar avatar--sm', 'aria-hidden': 'true', text: '?' }),
          el('div', { class: 'raid-log__text' }, [
            el('span', { class: 'raid-log__line', text: logLine(r, view) }),
            el('span', { class: 'raid-log__meta' }, [
              el('span', { class: 'raid-log__stars', 'aria-hidden': 'true', text: '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars) }),
              ` ${ago(r.created_at)}`,
              fresh ? el('span', { class: 'raid-log__new', text: ' · new' }) : null,
            ]),
          ]),
          el('button', { class: 'btn btn--sm btn--secondary', type: 'button', text: 'Watch replay', onclick: (e) => watchReplay(r, e.currentTarget) }),
        ]);
      })));
    }
  }
  refs.sheet.append(sheetHead('Log', 'Every raid, both ways. Replays show exactly how it went.'), body);
}

let marking = false;
async function markSeen() {
  if (marking || state.logView !== 'defense' || !state.raids.unseen) return;
  marking = true;
  try {
    await call('game_mark_defenses_seen', { p_profile: state.profile.id }, 'Couldn’t mark the raids as seen.');
    state.raids.unseen = 0;   // the rows keep their "new" until the log next loads
    renderTabs();
    if (state.sheet === 'log') renderSheet();
  } catch (error) {
    toast(error.message, { type: 'error' });
  } finally {
    marking = false;
  }
}

async function watchReplay(row, button) {
  setBusy(button, true, 'Loading…');
  try {
    const [full] = await read(supabase.from('game_attacks').select('*').eq('id', row.id), 'Couldn’t load that replay.');
    setBusy(button, false);
    if (!full) throw new KeepError('That raid isn’t there any more.');
    scene.suspend(true);
    const mine = full.defender === state.profile.id;
    const line = mine
      ? `${nameOf(full.attacker)} raided you`
      : full.attacker === state.profile.id ? `You raided ${nameOf(full.defender)}` : `${nameOf(full.attacker)} raided ${nameOf(full.defender)}`;
    state.raid = openRaid({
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
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

/* ============================================================= placing == */

function startPlacing(type) {
  state.placing = type;
  closeSheet();
  scene.startPlacing(type);
  renderPlaceBar();

}

function renderPlaceBar() {
  const g = scene.ghost;
  if (!state.placing || !g) {
    refs.place.hidden = true;
    return;
  }
  const first = levelRow(state.placing, 1);
  refs.place.hidden = false;
  clear(refs.place).append(
    el('div', { class: 'keep-place__text' }, [
      el('b', { text: typeName(state.placing) }),
      el('span', { class: 'keep-place__cost' }, [coinIcon(), el('span', { class: 'num', text: ` ${formatNumber(first.cost)}` })]),
      el('span', { class: `keep-place__hint${g.valid ? '' : ' is-bad'}`, text: g.valid ? 'Drag it into place' : 'That spot is taken — drag it somewhere clear' }),
    ]),
    el('button', { class: 'btn btn--secondary', type: 'button', text: 'Cancel', onclick: cancelPlacing }),
    el('button', {
      class: 'btn btn--primary',
      type: 'button',
      disabled: !g.valid,
      onclick: (e) => confirmPlacing(e.currentTarget),
    }, ['Build here']),
  );
}

function cancelPlacing() {
  if (!state.placing) return;
  state.placing = null;
  scene.clearGhost();
  refs.place.hidden = true;
}

async function confirmPlacing(button) {
  const g = scene.ghost;
  if (!g || !g.valid) return;
  setBusy(button, true, 'Building…');
  try {
    const result = await call('game_build', { p_profile: state.profile.id, p_type: g.type, p_x: g.x, p_y: g.y }, 'Couldn’t build that.');
    state.buildings.push(result.building);
    setWallet(result.wallet);
    const name = typeName(g.type);
    cancelPlacing();
    pushScene();
    select(result.building.id);
    const left = isBuilding(result.building) ? secondsLeft(result.building) : 0;
    toast(left ? `${name} under way. Ready in ${formatDuration(left)}.` : `${name} built.`, { type: 'success' });
  } catch (error) {
    setBusy(button, false);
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
    toast(`${typeName(b.type)} is ready: level ${result.building.level}.`, { type: 'success' });
    renderSheet();
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

async function collect(b, button) {
  setBusy(button, true, 'Collecting…');
  try {
    const result = await call('game_collect', { p_profile: state.profile.id, p_building: b.id }, 'Couldn’t collect that gold.');
    // The server wound the mine's clock forward; read the row back so the
    // bubble empties exactly as far as the gold that was taken.
    const [row] = await read(supabase.from('game_buildings').select('*').eq('id', b.id), 'Couldn’t refresh the mine.');
    if (row) replaceBuilding(row);
    setWallet(result.wallet);
    toast(result.collected ? `+${formatNumber(result.collected)} gold collected.` : 'Nothing to collect yet.', { type: result.collected ? 'success' : 'info', duration: 2200 });
    renderSheet();
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
  }
}

async function moveBuilding(b, x, y, valid) {
  if (!valid) {
    toast('That spot is taken. Drag it somewhere clear.', { type: 'info', duration: 2200 });
    return;
  }
  const before = { x: b.x, y: b.y };
  Object.assign(b, { x, y });
  pushScene();
  try {
    await call('game_move', { p_profile: state.profile.id, p_building: b.id, p_x: x, p_y: y }, 'Couldn’t move that.');
  } catch (error) {
    Object.assign(b, before);
    pushScene();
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
  });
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
      toast(`${typeName(b.type)} level ${levelNow(b)} is ready.`, { type: 'success', duration: 2600 });
    }
    renderHud();
    if (state.sheet === 'build') renderSheet();
  }
  lastBusy = busy;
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
    sheet: document.getElementById('keep-sheet'),
    tabs: document.getElementById('keep-tabs'),
    heroModal: document.getElementById('hero-modal'),
  };
  refs.sub.textContent = 'Opening the gates…';
  P = readKeepPalette();

  try {
    state.wallet = await call('game_open', { p_profile: profile.id, p_timezone: deviceTimezone() }, `Couldn’t open ${GAME_NAME}.`);
    const [keep, profiles] = await Promise.all([loadKeep(profile.id), listProfiles(), loadCatalogue()]);
    state.buildings = keep.buildings;
    state.characters = keep.characters;
    if (keep.wallet) state.wallet = keep.wallet;
    state.others = profiles.filter((p) => p.id !== profile.id);
  } catch (error) {
    renderSetupNeeded(error);
    return;
  }
  announceWallet(profile.id, state.wallet, { animate: false });

  scene = createBaseScene(refs.canvas, {
    onTap(b) {
      cancelPlacing();
      if (!b) { closeSheet(); return; }
      select(b.id);
    },
    onMove: moveBuilding,
    onGhost() { if (state.placing) renderPlaceBar(); },
    locked: () => Boolean(state.scouting),
    // The world runs under the tab bar, and under the sheet when one is open.
    bottomInset: () => refs.tabs.offsetHeight + 12 + (refs.sheet.hidden ? 0 : refs.sheet.offsetHeight + 8),
  });
  pushScene();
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
    if (state.placing) cancelPlacing();
    else if (state.sheet) closeSheet();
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
      state.characters = keep.characters;
      pushScene();
      renderHud();
      if (state.sheet) renderSheet();
    } catch (error) {
      toast(error.message, { type: 'error' });
    }
    refreshRaids({ announce: true });
  });

  refreshRaids({ announce: true });
  if (recall(PLACE_KEY) === 'campaign') {
    // iOS reloaded the page in the campaign: back to the world map, with
    // any save that was cut off sent first.
    resumeCampaign();
  } else {
    loadCampaign({ boot: true }).then(resendPendingFinish);
  }

  // First visit: open the Build list so there's an obvious first move.
  if (state.buildings.length === 1) {
    openSheet('build', { focus: false });
    toast(`Welcome to ${GAME_NAME}. Every habit you tick pays 50 gold; spend it here.`, { type: 'info', duration: 6000 });
  }
}

export { GRID };
