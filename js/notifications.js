/**
 * The bell: game events, kept out of the chat.
 *
 * The chat is for what the profiles type to each other, and nothing else.
 * Everything the games have to say (a raid on your keep, a move in Connect
 * 4, a daily score to beat, a season chest) is a row in game_notifications,
 * shown here: a bell in the top bar of every page (and in Kindlekeep's
 * HUD), a red badge with the unread count, and a panel like the chat's,
 * newest first and grouped by day. Tapping a line goes straight to where it
 * happened.
 *
 * One request every 30 seconds while the page is visible, on the same beat
 * as presence: game_notify_poll answers with the unread count and what the
 * Games tab's dot needs (your turns, unseen raids, revenge, chests to
 * claim), so the dot no longer polls on its own. The list itself is read
 * only when the panel opens.
 *
 * Kindlekeep's notifications are written by the server's functions. The
 * board games and the daily challenge write theirs from the app, through
 * notify() below.
 */

import { supabase, describeError } from './supabase.js?v=111';
import { listProfiles } from './profiles.js?v=111';
import { paintGamesDot, countMyTurns, setGamesDotRefresher } from './turns.js?v=111';

const POLL_MS = 30_000;
const MIN_GAP_MS = 10_000;        // coming back to the app polls at once, but never in bursts
const LIST_LIMIT = 50;
const FIELDS = 'id, type, payload, read_at, created_at';
const NOT_SET_UP = new Set(['PGRST202', '42883', '42P01', 'PGRST205']);

const GAME_TITLE = { tictactoe: 'Tic-tac-toe', connect4: 'Connect 4', fishing: 'fishing', archery: 'archery' };
// Kindlekeep's heroes by key (a new hero's line in the bell). Mirrors CHARACTERS in keep-data.js, which every page shouldn't load.
const HERO_NAME = {
  knight: 'Ember Knight', archer: 'Reed Archer', scout: 'Kite Scout', rogue: 'Quickblade', bomber: 'Fizzbomb', healer: 'Lantern Mender',
  giant: 'Boulder Giant', wizard: 'Storm Wizard', ram: 'Oakhorn Ram', golem: 'Moss Golem', wallbreaker: 'Wall Breaker', shieldmaiden: 'Shield Maiden',
  monk: 'Healer Monk', firemage: 'Fire Mage', tamer: 'Beast Tamer', skyrider: 'Sky Rider', frostwitch: 'Frost Witch', stonegolem: 'Stone Golem',
  shadow: 'Shadow Rogue', captain: 'Banner Captain', necromancer: 'Necromancer', berserker: 'Berserker', paladin: 'Paladin', sniper: 'Bone Sniper',
};
const WORLD_NAME = ['Green Valley', 'Desert Canyon', 'Frozen Peaks', 'Murk Swamp', 'Ember Lands'];
const ACHIEVEMENT_NAME = {
  first_win: 'First blood', three_star: 'First 3-star raid', raids_25: 'Warlord', revenge_1: 'An eye for an eye',
  revenge_10: 'Ten revenges', thief: 'Master thief', held_5: 'The keep held', league_gold: 'Gold league',
  league_legend: 'Legend league', streak_30: '30-day habit streak', world_1: 'Green Valley freed', level_100: 'Level 100',
  prestige_1: 'Prestige 1', endless_30: 'Thirty waves', daily_7: 'Map of the week', weekly_boss: 'World-Eater slain',
  season_1: 'First season',
};
const LEAGUE_NAME = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', crystal: 'Crystal', legend: 'Legend' };
// Kindlekeep's Wild lands villages (BALANCE.wild's tiers' names: the bell's every page shouldn't load the balance)
const WILD_NAME = { bandit: 'Bandit camp', skeleton: 'Skeleton outpost', raider: 'Raider fort', bone: 'Bone keep', citadel: 'Dark citadel' };
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/* ------------------------------------------------------------ writing -- */

/**
 * Sends a notification to another profile. `replaceMatch` first clears that
 * profile's unread lines about the same match, so twenty moves in Connect 4
 * leave one "your turn", not twenty. A failure throws; callers that must
 * not be undone by it (a move already saved) catch it.
 */
export async function notify(profileId, type, payload = {}, { key = null, replaceMatch = null } = {}) {
  if (replaceMatch) {
    await supabase.from('game_notifications').delete()
      .eq('profile_id', profileId).eq('type', 'match').is('read_at', null)
      .eq('payload->>match', replaceMatch);
  }
  const row = { profile_id: profileId, type, payload };
  if (key) row.key = key;
  const { error } = await supabase.from('game_notifications').insert(row);
  // A key already there is an event already told: not a failure.
  if (error && error.code !== '23505' && !NOT_SET_UP.has(error.code)) {
    throw new Error(describeError(error, 'The move saved, but the notification didn’t send.'));
  }
}

/* ------------------------------------------------------------ the words -- */

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function left(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!(ms > 0)) return null;
  const m = Math.ceil(ms / 60000);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
}

function number(n) {
  return new Intl.NumberFormat().format(n ?? 0);
}

/**
 * What a notification says, its icon, and where tapping it goes.
 * Returns { icon, text, href }.
 */
export function describe(n, nameOf, meId) {
  const p = n.payload ?? {};
  const by = nameOf(p.by);
  const game = GAME_TITLE[p.game] ?? p.game ?? 'the game';
  switch (n.type) {
    case 'raid':
      if (p.revenge && !p.stars) {
        return { icon: '🛡️', text: `${by} tried to take revenge and your keep held${p.trophies > 0 ? ` — +${p.trophies} trophies` : ''}`, href: `keep.html?raid=${p.attack}` };
      }
      if (p.revenge) {
        return { icon: '🔥', text: `${by} took revenge — ${plural(p.stars, 'star')}, took ${number(p.gold)} gold`, href: `keep.html?raid=${p.attack}` };
      }
      if (!p.stars) {
        return { icon: '🛡️', text: `${by} raided your keep and it held${p.trophies > 0 ? ` — +${p.trophies} trophies` : ''}`, href: `keep.html?raid=${p.attack}` };
      }
      return { icon: '⚔️', text: `${by} raided your keep — ${plural(p.stars, 'star')}, stole ${number(p.gold)} gold`, href: `keep.html?raid=${p.attack}` };
    case 'revenge': {
      const t = left(p.until);
      return t
        ? { icon: '🔥', text: `Revenge available for ${t} — hit back at ${by}`, href: `keep.html?revenge=${p.attack}` }
        : { icon: '🔥', text: `Your revenge on ${by} ran out`, href: `keep.html?raid=${p.attack}` };
    }
    case 'shield': {
      const t = left(p.until);
      return { icon: '🛡️', text: t ? `Your shield ends in ${t}` : 'Your shield has ended', href: 'keep.html' };
    }
    case 'season':
      return { icon: '🏆', text: `Season over — claim your ${LEAGUE_NAME[p.league] ?? ''} chest`.replace('  ', ' '), href: `keep.html?season=${p.season}` };
    case 'achievement':
      return { icon: '🎁', text: `Achievement unlocked: ${ACHIEVEMENT_NAME[p.key] ?? p.key}`, href: `keep.html?open=achievements` };
    case 'hero':
      return {
        icon: '🦸',
        text: `New hero: ${HERO_NAME[p.hero] ?? 'a hero'} joins you${p.how === 'campaign' && WORLD_NAME[p.world - 1] ? ` — you freed ${WORLD_NAME[p.world - 1]}` : ''}`,
        href: `keep.html?hero=${p.hero}`,
      };
    case 'match': {
      const href = `games.html?match=${p.match}`;
      if (p.event === 'start') return { icon: '🎯', text: `${by} started a game of ${game} — your turn`, href };
      if (p.event === 'won') return { icon: '🏁', text: `${by} won the ${game} match`, href };
      if (p.event === 'draw') return { icon: '🤝', text: `Your ${game} match with ${by} ended in a draw`, href };
      if (p.event === 'resigned') return { icon: '🏳️', text: `${by} resigned — you win the ${game} match`, href };
      if (p.event === 'rematch') return { icon: '🔁', text: `${by} wants a rematch — your turn in ${game}`, href };
      return { icon: '🎯', text: `${by} played — your turn in ${game}`, href };
    }
    case 'daily_score': {
      const icon = p.game === 'archery' ? '🏹' : '🎣';
      const tail = p.mine === null || p.mine === undefined ? 'beat it?' : `you scored ${number(p.mine)}`;
      return { icon, text: `${by} scored ${number(p.score)} in today’s ${game} — ${tail}`, href: p.mine === null || p.mine === undefined ? `games.html?daily=${p.game}` : 'games.html#daily' };
    }
    case 'record':
      return { icon: '👑', text: `${by} beat your ${game} record (${number(p.score)})`, href: `games.html?play=${p.game}` };
    case 'daily_result':
      if (!p.winner) return { icon: '🤝', text: 'Yesterday’s daily challenge was a tie', href: 'games.html#daily' };
      return { icon: '🏅', text: p.winner === meId ? 'You won yesterday’s daily challenge' : `${nameOf(p.winner)} won yesterday’s daily challenge`, href: 'games.html#daily' };
    case 'wild':
      if (p.slot === 'warlord') return { icon: '👑', text: `${by} defeated this week’s Warlord in the Wild lands`, href: 'keep.html?open=wild' };
      return { icon: '🗺️', text: `${by} beat the ${WILD_NAME[p.slot] ?? 'village'}${p.rank > 1 ? ` ${ROMAN[p.rank] ?? p.rank}` : ''} in the Wild lands`, href: 'keep.html?open=wild' };
    case 'visit':
      return { icon: '💌', text: `${by} came by to look at your keep`, href: 'keep.html' };
    case 'legacy':
      return { icon: '🎮', text: p.body ?? 'A game update', href: 'games.html' };
    default:
      return { icon: '🔔', text: 'Something happened in the games', href: 'games.html' };
  }
}

/* ------------------------------------------------------------- the days -- */

function dayKey(d) { return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }

function dayLabel(iso) {
  const d = new Date(iso);
  const now = new Date();
  if (dayKey(d) === dayKey(now)) return 'Today';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}

function clock(iso) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/* --------------------------------------------------------------- the bell -- */

const BELL_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`;

let instance = null;

/**
 * Mounts the bell in `host` and starts the poll. `navLink` is the Games tab
 * on pages with the top bar (null in Kindlekeep). `ui` is { el, clear }
 * from ui.js, passed in so this module never imports it. `variant: 'game'`
 * styles the button as a Kindlekeep HUD chip.
 */
export function initNotifications({ host, navLink = null, profile, toastFn, ui, variant = 'bar' }) {
  if (!host || !profile) return null;
  const { el, clear } = ui;
  let names = new Map();
  let lastPoll = 0;
  let polling = null;
  let ok = true;
  let missing = false;
  let open = false;
  let items = [];
  let stopped = false;

  const badge = el('span', { class: 'chat-badge notif-badge', hidden: true });
  const button = el('button', {
    class: variant === 'game' ? 'game-chip game-chip--icon notif-button notif-button--game' : 'chat-button notif-button',
    type: 'button',
    'aria-label': 'Notifications',
    'aria-expanded': 'false',
    title: 'Notifications',
    onclick: () => (open ? close() : show()),
  });
  button.innerHTML = BELL_SVG;
  button.append(badge);

  const list = el('div', { class: 'chat-panel__thread notif-panel__list', role: 'list' });
  const markAll = el('button', { class: 'btn btn--ghost btn--sm notif-panel__all', type: 'button', text: 'Mark all read', onclick: () => markRead(null) });
  const panel = el('section', { class: 'chat-panel notif-panel', role: 'dialog', 'aria-label': 'Notifications', hidden: true }, [
    el('div', { class: 'chat-panel__head' }, [
      el('span', { class: 'notif-panel__bell', 'aria-hidden': 'true' }),
      el('span', { class: 'chat-panel__head-text notif-panel__titles' }, [
        el('span', { class: 'chat-panel__title', text: 'Notifications' }),
        el('span', { class: 'chat-panel__presence', text: 'Games, raids and rewards. The chat stays yours.' }),
      ]),
      markAll,
      el('button', { class: 'btn btn--icon chat-panel__close', type: 'button', 'aria-label': 'Close notifications', text: '×', onclick: () => { close(); button.focus(); } }),
    ]),
    list,
  ]);
  panel.querySelector('.notif-panel__bell').innerHTML = BELL_SVG;

  function paintBadge(count) {
    badge.hidden = !count;
    badge.textContent = count > 99 ? '99+' : count ? String(count) : '';
    button.setAttribute('aria-label', count ? `Notifications, ${count} unread` : 'Notifications');
  }

  async function loadNames() {
    try {
      const profiles = await listProfiles();
      names = new Map(profiles.map((p) => [p.id, p.name]));
    } catch { /* names fall back to "Someone" */ }
  }
  const nameOf = (id) => (id === profile.id ? 'You' : names.get(id) ?? 'Someone');

  /* --- the poll --- */

  async function poll({ force = false } = {}) {
    if (stopped || (!force && document.visibilityState !== 'visible')) return;
    if (!force && Date.now() - lastPoll < MIN_GAP_MS) return;
    if (polling) return polling;
    lastPoll = Date.now();
    polling = (async () => {
      try {
        if (missing) {
          // The rivalry migration isn't run yet: the dot still shows turns.
          if (navLink) paintGamesDot(navLink, { turns: await countMyTurns(profile.id) });
          return;
        }
        const { data, error } = await supabase.rpc('game_notify_poll', { p_profile: profile.id });
        if (error) {
          if (NOT_SET_UP.has(error.code)) {
            missing = true;
            host.hidden = true;
            if (navLink) paintGamesDot(navLink, { turns: await countMyTurns(profile.id) });
            return;
          }
          throw new Error(describeError(error, 'Couldn’t check for notifications.'));
        }
        paintBadge(data.unread);
        if (navLink) paintGamesDot(navLink, data);
        window.dispatchEvent(new CustomEvent('streak:notify-poll', { detail: data }));
        if (open && data.unread) refreshList();
        ok = true;
      } catch (error) {
        // One toast per outage, not one every 30 seconds.
        if (ok) toastFn?.(error.message, { type: 'error' });
        ok = false;
      } finally {
        polling = null;
      }
    })();
    return polling;
  }

  /* --- the list --- */

  async function fetchList() {
    const { data, error } = await supabase.from('game_notifications').select(FIELDS)
      .eq('profile_id', profile.id).order('created_at', { ascending: false }).limit(LIST_LIMIT);
    if (error) throw new Error(describeError(error, 'Couldn’t load your notifications.'));
    return data ?? [];
  }

  function render() {
    clear(list);
    if (!items.length) {
      list.append(el('div', { class: 'chat-panel__empty' }, [
        el('p', { class: 'chat-panel__empty-title', text: 'Nothing new' }),
        el('p', { class: 'chat-panel__empty-body', text: 'Raids, moves, daily scores and chests to open show up here.' }),
      ]));
      markAll.hidden = true;
      return;
    }
    markAll.hidden = !items.some((n) => n.fresh);
    let lastDay = null;
    for (const n of items) {
      const label = dayLabel(n.created_at);
      if (label !== lastDay) {
        lastDay = label;
        list.append(el('div', { class: 'chat-day' }, el('span', { text: label })));
      }
      const d = describe(n, nameOf, profile.id);
      list.append(el('a', {
        class: `notif${n.fresh ? ' is-new' : ''}`,
        href: d.href,
        role: 'listitem',
        onclick: (e) => go(e, n, d),
      }, [
        el('span', { class: 'notif__icon', 'aria-hidden': 'true', text: d.icon }),
        el('span', { class: 'notif__text', text: d.text }),
        el('time', { class: 'notif__time', datetime: n.created_at, text: clock(n.created_at) }),
        n.fresh ? el('span', { class: 'sr-only', text: ' (new)' }) : null,
      ]));
    }
  }

  async function refreshList() {
    try {
      const fresh = await fetchList();
      const wasNew = new Set(items.filter((n) => n.fresh).map((n) => n.id));
      items = fresh.map((n) => ({ ...n, fresh: !n.read_at || wasNew.has(n.id) }));
      render();
      // Seen now: read in the database, still marked new while the panel stays open.
      const unread = items.filter((n) => !n.read_at).map((n) => n.id);
      if (unread.length && document.visibilityState === 'visible') await markRead(unread, { quiet: true });
    } catch (error) {
      toastFn?.(error.message, { type: 'error' });
    }
  }

  async function markRead(ids, { quiet = false } = {}) {
    try {
      let query = supabase.from('game_notifications').update({ read_at: new Date().toISOString() })
        .eq('profile_id', profile.id).is('read_at', null);
      if (ids) query = query.in('id', ids);
      const { error } = await query;
      if (error) throw new Error(describeError(error, 'Couldn’t mark your notifications as read.'));
      for (const n of items) if (!ids || ids.includes(n.id)) n.read_at = n.read_at ?? new Date().toISOString();
      if (!ids) { for (const n of items) n.fresh = false; render(); }
      if (!ids || !quiet) paintBadge(0);
      poll({ force: true });
    } catch (error) {
      toastFn?.(error.message, { type: 'error' });
    }
  }

  /**
   * A page that can open the place itself (Kindlekeep opening its own log,
   * Games opening a match) cancels the event and does; otherwise it's a link.
   */
  function go(event, n, d) {
    const handled = !window.dispatchEvent(new CustomEvent('streak:open-notification', {
      cancelable: true, detail: { notification: n, href: d.href },
    }));
    if (handled) {
      event.preventDefault();
      close();
    }
  }

  /* --- open and close --- */

  const ac = new AbortController();

  function show() {
    open = true;
    document.dispatchEvent(new CustomEvent('streak:panel-open', { detail: 'notifications' }));
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    if (!items.length) {
      clear(list);
      list.append(el('div', { class: 'chat-panel__empty' }, el('p', { class: 'chat-panel__empty-body', text: 'Loading…' })));
    }
    refreshList();
    requestAnimationFrame(() => panel.querySelector('.chat-panel__close')?.focus({ preventScroll: true }));
  }

  function close() {
    if (!open) return;
    open = false;
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    for (const n of items) n.fresh = !n.read_at;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) { e.stopPropagation(); close(); button.focus(); }
  }, { signal: ac.signal });
  document.addEventListener('streak:panel-open', (e) => { if (e.detail !== 'notifications') close(); }, { signal: ac.signal });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); }, { signal: ac.signal });

  host.append(button);
  document.body.append(panel);
  loadNames().then(() => { if (open) render(); });
  poll({ force: true });
  const timer = setInterval(() => poll(), POLL_MS);
  setGamesDotRefresher(() => poll({ force: true }));

  instance = {
    refresh: () => poll({ force: true }),
    stop() {
      stopped = true;
      clearInterval(timer);
      ac.abort();
      button.remove();
      panel.remove();
    },
  };
  return instance;
}

/** Re-poll now: after a move, a raid, a claimed chest. */
export function refreshNotifications() {
  return instance?.refresh();
}
