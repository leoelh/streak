/**
 * Kindlekeep: your base, your heroes, and a look at theirs.
 *
 * Round 1 of the game. Gold comes from real life (rewards.js); here it is
 * spent. Every change goes through a Postgres function (game_build,
 * game_upgrade, game_move, game_collect, game_finish_now,
 * game_upgrade_character) that checks the rules and moves the gold; this page
 * only reads tables and shows the result.
 *
 * Built to grow: the scene (keep-scene.js) already has a scout mode, and the
 * same scene will host raids in round 2. The data layer below is the one
 * place this page talks to Supabase.
 */

import { supabase, describeError } from './supabase.js?v=50';
import { requireSession } from './auth.js?v=50';
import { requireActiveProfile, listProfiles } from './profiles.js?v=50';
import { el, clear, toast, setBusy, applyProfileTheme, emptyState, initials } from './ui.js?v=50';
import { announceWallet, COIN_SVG } from './gold.js?v=50';
import { deviceTimezone } from './rewards.js?v=50';
import {
  GAME_NAME, CHARACTERS, RARITIES, BUILDING_INFO, BUILDERS, MAX_CHARACTER_LEVEL, GRID,
  characterInfo, statsAt, levelNow, isBuilding, secondsLeft, formatDuration, gemsToFinish,
  mineStock, formatNumber,
} from './keep-data.js?v=50';
import { readKeepPalette, characterCanvas, buildingIcon } from './keep-art.js?v=50';
import { createBaseScene } from './keep-scene.js?v=50';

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
  scouting: null,       // { profile, buildings, wallet } while looking at someone else's keep
  sheet: null,          // 'building' | 'build' | 'heroes' | 'scout'
  selected: null,
  placing: null,        // building type being placed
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

async function call(fn, args, failure) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    // Our functions raise sentences meant for a person; show those as they are.
    throw new KeepError(error.code === 'P0001' ? error.message : describeError(error, failure), error.code);
  }
  return data;
}

async function read(query, failure) {
  const { data, error } = await query;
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

function renderHud() {
  const scouting = state.scouting;
  const buildings = scouting ? scouting.buildings : state.buildings;
  refs.title.textContent = scouting ? `${scouting.profile.name}’s keep` : GAME_NAME;
  refs.sub.textContent = scouting
    ? `Town hall ${townHall(buildings)} · scouting`
    : `${state.profile.name}’s keep · Town hall ${townHall()}`;

  clear(refs.res);
  if (scouting) {
    refs.res.append(el('span', { class: 'keep-res', title: 'Trophies' }, [el('span', { 'aria-hidden': 'true', text: '🏆 ' }), String(scouting.wallet?.trophies ?? 0)]));
    return;
  }
  const cap = capacity();
  refs.res.append(
    el('span', {
      class: `keep-res keep-res--gold${state.wallet.gold >= cap ? ' is-full' : ''}`,
      title: `${formatNumber(state.wallet.gold)} gold. Mines can fill you up to ${formatNumber(cap)}.`,
      'aria-label': `${formatNumber(state.wallet.gold)} gold, storage ${formatNumber(cap)}`,
    }, [coinIcon(), el('b', { class: 'num', text: formatNumber(state.wallet.gold) }), el('small', { class: 'num', text: `/${formatNumber(cap)}` })]),
    el('span', { class: 'keep-res', 'aria-label': `${state.wallet.gems} gems`, title: 'Gems: finish a build early' }, [
      el('span', { 'aria-hidden': 'true', text: '💎' }), el('b', { class: 'num', text: formatNumber(state.wallet.gems) }),
    ]),
    el('span', {
      class: 'keep-res',
      'aria-label': `${BUILDERS - busyBuilders()} of ${BUILDERS} builders free`,
      title: 'Builders: one build or upgrade each',
    }, [el('span', { 'aria-hidden': 'true', text: '🔨' }), el('b', { class: 'num', text: `${BUILDERS - busyBuilders()}/${BUILDERS}` })]),
  );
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
  { key: 'scout', label: 'Scout', icon: '🔭' },
];

function renderTabs() {
  clear(refs.tabs);
  const active = state.scouting ? 'scout' : state.sheet === 'build' ? 'build' : state.sheet === 'heroes' ? 'heroes' : 'keep';
  for (const tab of TABS) {
    refs.tabs.append(el('button', {
      class: 'keep-tab',
      type: 'button',
      'aria-pressed': String(tab.key === active),
      onclick: () => onTab(tab.key),
    }, [el('span', { class: 'keep-tab__icon', 'aria-hidden': 'true', text: tab.icon }), el('span', { text: tab.label })]));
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
  } else if (key === 'scout') {
    if (state.others.length === 1) startScouting(state.others[0]);
    else openSheet('scout');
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
  renderSheet();
  renderTabs();
  if (focus) requestAnimationFrame(() => refs.sheet.querySelector('h2')?.focus({ preventScroll: true }));
}

/* The sheet leaves the way it came in: down and out, quicker than it arrived. */
let sheetLeaving = 0;
function closeSheet() {
  state.sheet = null;
  state.selected = null;
  scene?.select(null);
  renderTabs();
  if (refs.sheet.hidden) return;
  const reduced = document.documentElement.dataset.motion === 'system'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finish = () => {
    if (state.sheet) return;          // reopened while it was leaving
    refs.sheet.hidden = true;
    delete refs.sheet.dataset.leaving;
    clear(refs.sheet);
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
  clear(refs.sheet);
  if (state.sheet === 'building') renderBuildingSheet();
  else if (state.sheet === 'build') renderBuildSheet();
  else if (state.sheet === 'heroes') renderHeroesSheet();
  else if (state.sheet === 'scout') renderScoutSheet();
  const body = refs.sheet.querySelector('.keep-sheet__body');
  if (body) body.scrollTop = scroll;
}

/* --- one building --- */

function statRows(type, level, next) {
  const now = levelRow(type, level);
  const rows = [];
  const add = (label, value, nextValue, unit = '') => {
    if (value === undefined || value === null) return;
    rows.push(el('div', { class: 'keep-stat' }, [
      el('dt', { text: label }),
      el('dd', {}, [
        el('span', { class: 'num', text: `${formatNumber(value)}${unit}` }),
        nextValue !== undefined && nextValue !== null && nextValue !== value
          ? el('span', { class: 'keep-stat__next num', text: ` → ${formatNumber(nextValue)}${unit}` })
          : null,
      ]),
    ]));
  };
  if (!now && !next) return null;
  const cur = now ?? {};
  const nx = next ?? {};
  if (type === 'townhall' || type === 'vault') add('Stores', cur.capacity, nx.capacity, ' gold');
  if (type === 'goldmine') {
    add('Makes', cur.gold_per_hour, nx.gold_per_hour, ' gold/h');
    add('Holds', cur.capacity, nx.capacity, ' gold');
  }
  if (type === 'archer' || type === 'cannon' || type === 'magetower') {
    add('Damage', cur.damage, nx.damage, '/s');
    rows.push(el('div', { class: 'keep-stat' }, [el('dt', { text: 'Range' }), el('dd', { class: 'num', text: `${cur.range ?? nx.range} tiles` })]));
  }
  if (type === 'trap') add('Damage', cur.damage, nx.damage, ' per trap');
  if (type !== 'trap') add('Health', cur.hitpoints, nx.hitpoints);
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

function heroCard(info, owned) {
  const rarity = RARITIES[info.rarity];
  const cost = owned ? piecesFor(owned) : null;
  const ready = cost && owned.pieces >= cost.pieces;
  const portrait = characterCanvas(info.key, 76, P, { silhouette: !owned });
  return el('button', {
    class: `hero-card${owned ? '' : ' is-locked'}${ready ? ' is-ready' : ''}`,
    type: 'button',
    style: `--rarity: var(${rarity.token})`,
    'aria-label': owned
      ? `${info.name}, ${rarity.label.toLowerCase()}, level ${owned.level}${ready ? ', ready to upgrade' : ''}`
      : `Not found yet, ${rarity.label.toLowerCase()}`,
    onclick: () => openHero(info.key),
  }, [
    owned ? el('span', { class: 'hero-card__level num', text: `Lv ${owned.level}` }) : null,
    portrait,
    el('span', { class: 'hero-card__name', text: owned ? info.name : '???' }),
    owned
      ? cost
        ? el('span', { class: 'hero-card__bar', 'aria-hidden': 'true' }, [
            el('span', { style: `transform: scaleX(${Math.min(1, owned.pieces / cost.pieces).toFixed(3)})` }),
            el('i', { class: 'num', text: `${owned.pieces}/${cost.pieces}` }),
          ])
        : el('span', { class: 'hero-card__max', text: 'Max level' })
      : el('span', { class: 'hero-card__rarity', text: rarity.label }),
  ]);
}

function renderHeroesSheet() {
  const owned = new Map(state.characters.map((c) => [c.character, c]));
  const sorted = [...CHARACTERS].sort((a, b) =>
    Number(owned.has(b.key)) - Number(owned.has(a.key)) || RARITIES[a.rarity].rank - RARITIES[b.rarity].rank);
  const body = el('div', { class: 'keep-sheet__body' }, [
    el('div', { class: 'hero-grid' }, sorted.map((info) => heroCard(info, owned.get(info.key)))),
    el('p', { class: 'faint keep-hint', text: 'Daily chests can hold any hero. Streak chests (3, 7, 14, 30, 60 and 100 days) always bring one you don’t have yet.' }),
  ]);
  refs.sheet.append(sheetHead('Heroes', `${owned.size} of ${CHARACTERS.length} found`), body);
}

function openHero(key) {
  const info = characterInfo(key);
  const owned = state.characters.find((c) => c.character === key);
  const rarity = RARITIES[info.rarity];
  const dialog = refs.heroModal;
  clear(dialog);
  const level = owned?.level ?? 1;
  const now = statsAt(info, level);
  const next = owned && level < MAX_CHARACTER_LEVEL ? statsAt(info, level + 1) : null;
  const cost = owned ? piecesFor(owned) : null;

  const stat = (label, value, nextValue, unit = '') => el('div', { class: 'keep-stat' }, [
    el('dt', { text: label }),
    el('dd', {}, [
      el('span', { class: 'num', text: `${value}${unit}` }),
      nextValue !== undefined && nextValue !== null && nextValue !== value ? el('span', { class: 'keep-stat__next num', text: ` → ${nextValue}${unit}` }) : null,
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
      onclick: (e) => upgradeHero(key, e.currentTarget),
    }, [`Upgrade to level ${level + 1} · `, coinIcon(), ` ${formatNumber(cost.gold)}`]));
  } else {
    actions.append(el('p', { class: 'keep-reason', text: 'At the highest level for now.' }));
  }
  actions.prepend(el('button', { class: 'btn btn--ghost', type: 'button', text: 'Close', onclick: () => dialog.close() }));

  dialog.style.setProperty('--rarity', `var(${rarity.token})`);
  dialog.append(
    el('div', { class: 'hero-modal__art' }, characterCanvas(key, 150, P, { silhouette: !owned })),
    el('div', { class: 'modal__body hero-modal__body' }, [
      el('span', { class: 'hero-modal__rarity', text: rarity.label }),
      el('h2', { class: 'modal__title hero-modal__title', id: 'hero-title', text: owned ? info.name : 'Not found yet' }),
      owned ? el('p', { class: 'hero-modal__role', text: `${info.role} · level ${level}` }) : null,
      el('p', { class: 'muted', text: owned ? info.blurb : `A ${rarity.label.toLowerCase()} hero, still out there.` }),
      owned ? el('dl', { class: 'keep-stats' }, [
        stat('Health', now.health, next?.health),
        stat('Damage', now.damage, next?.damage),
        stat('Hits every', now.hitSpeed, null, 's'),
        stat('Speed', now.speed, null, ' tiles/s'),
        stat('Range', now.range, null, ' tiles'),
        stat('Energy', now.energy, null),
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
}

/* --- scout --- */

function renderScoutSheet() {
  const body = el('div', { class: 'keep-sheet__body' });
  if (!state.others.length) {
    body.append(emptyState({ title: 'No one to scout yet', body: 'Scouting needs a second profile with a keep.' }));
  } else {
    body.append(el('div', { class: 'stack-sm' }, state.others.map((other) => el('button', {
      class: 'btn btn--secondary btn--lg btn--block scout-pick',
      type: 'button',
      onclick: () => startScouting(other),
    }, [el('span', { class: 'avatar avatar--sm', style: `--avatar: ${other.avatar_color}`, 'aria-hidden': 'true', text: initials(other.name) }), `${other.name}’s keep`]))));
  }
  refs.sheet.append(sheetHead('Scout', 'Look at a keep before you raid it. Traps stay hidden.'), body);
}

async function startScouting(other) {
  try {
    const keep = await loadKeep(other.id);
    if (!keep.buildings.length) {
      toast(`${other.name} hasn’t started a keep yet. It appears the first time they open ${GAME_NAME} or earn a reward.`, { type: 'info' });
      return;
    }
    state.scouting = { profile: other, buildings: keep.buildings, wallet: keep.wallet };
    closeSheet();
    refs.banner.hidden = false;
    clear(refs.banner).append(
      el('span', { text: `Scouting ${other.name}’s keep. Traps stay hidden.` }),
      el('button', { class: 'btn btn--sm btn--secondary', type: 'button', text: 'Back to mine', onclick: () => { stopScouting(); renderTabs(); } }),
    );
    pushScene();
    scene.fit();
    renderHud();
    renderTabs();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

function stopScouting() {
  state.scouting = null;
  refs.banner.hidden = true;
  closeSheet();
  pushScene();
  scene.fit();
  renderHud();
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
    openHero(key);
    if (state.sheet === 'heroes') renderSheet();
  } catch (error) {
    setBusy(button, false);
    toast(error.message, { type: 'error' });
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
    bottomInset: () => (refs.sheet.hidden ? 0 : refs.sheet.offsetHeight),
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
    if (e.key !== 'Escape' || refs.heroModal.open) return;
    if (state.placing) cancelPlacing();
    else if (state.sheet) closeSheet();
    else if (state.scouting) { stopScouting(); renderTabs(); }
  });

  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || state.scouting) return;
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
  });

  // First visit: open the Build list so there's an obvious first move.
  if (state.buildings.length === 1) {
    openSheet('build', { focus: false });
    toast(`Welcome to ${GAME_NAME}. Every habit you tick pays 50 gold; spend it here.`, { type: 'info', duration: 6000 });
  }
}

export { GRID };
