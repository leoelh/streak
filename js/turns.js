/**
 * The red dot on the Games tab.
 *
 * A turn-based match can wait hours for a move, a raid on your keep can
 * happen while you're in Finances, and a season chest can sit unopened: the
 * nudge has to reach you wherever you are in the app. The dot lights up when
 * any of these is waiting:
 *   - an active match where it's your move
 *   - a raid on your keep you haven't looked at
 *   - a revenge you can still take
 *   - a season or achievement chest to open
 *
 * It doesn't poll on its own any more: the bell's poll (notifications.js,
 * game_notify_poll, every 30 seconds) brings all four numbers in one
 * request and paints the dot. Before the rivalry migration is run, the
 * bell falls back to countMyTurns() so the dot still shows turns.
 * games.js calls refreshTurnDot() straight after a move so the dot never
 * lags behind the board you're looking at.
 */

import { supabase, describeError } from './supabase.js?v=110';

/* PostgREST's "no such table": the games migration hasn't been run yet, so
   there is nothing to count and nothing worth a toast on every page. */
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

let refresher = null;

/** Active matches where it's this profile's move. */
export async function countMyTurns(profileId) {
  const { count, error } = await supabase
    .from('game_matches')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'active')
    .eq('turn', profileId);

  if (error) {
    if (MISSING_TABLE.has(error.code)) return 0;
    throw new Error(describeError(error, 'Couldn’t check whose turn it is in Games.'));
  }
  return count ?? 0;
}

function plural(n, one, many) {
  return n === 1 ? one : many.replace('#', n);
}

/**
 * Paints the dot on `link` (the Games nav anchor). The words travel with it
 * for screen readers, so the dot is never colour alone.
 * waiting: { turns, raids, revenge, rewards }, any of them missing is 0.
 */
export function paintGamesDot(link, waiting = {}) {
  if (!link) return;
  const { turns = 0, raids = 0, revenge = 0, rewards = 0 } = waiting;
  const words = [
    turns ? `your turn in ${plural(turns, 'a game', '# games')}` : '',
    raids ? plural(raids, 'a raid on your keep', '# raids on your keep') : '',
    revenge ? plural(revenge, 'a revenge to take', '# revenges to take') : '',
    rewards ? plural(rewards, 'a chest to open', '# chests to open') : '',
  ].filter(Boolean);
  const lit = words.length > 0;
  link.toggleAttribute('data-your-turn', turns > 0);
  link.toggleAttribute('data-waiting', lit);
  let dot = link.querySelector('.nav__dot');
  let label = link.querySelector('.nav__dot-label');
  if (!dot) {
    dot = document.createElement('span');
    dot.className = 'nav__dot';
    dot.setAttribute('aria-hidden', 'true');
    label = document.createElement('span');
    label.className = 'sr-only nav__dot-label';
    link.append(dot, label);
  }
  dot.hidden = !lit;
  label.textContent = lit ? ` — ${words.join(', ')}` : '';
  if (lit) reveal(link);
}

/*
 * On a phone the nav scrolls sideways and Games sits just past the edge, so
 * a dot there would be invisible. The first time it lights up on a page, the
 * nav slides just far enough to show the tab. Once per page, so a poll never
 * yanks the nav back after you've scrolled it yourself.
 */
let revealed = false;
function reveal(link) {
  if (revealed) return;
  revealed = true;
  const nav = link.closest('.nav');
  if (!nav || nav.scrollWidth <= nav.clientWidth) return;
  const box = nav.getBoundingClientRect();
  const tab = link.getBoundingClientRect();
  const motion = document.documentElement.dataset.motion === 'system'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  if (tab.right > box.right) nav.scrollBy({ left: tab.right - box.right + 12, behavior: motion });
  else if (tab.left < box.left) nav.scrollBy({ left: tab.left - box.left - 12, behavior: motion });
}

/** The bell hands over how to re-poll. */
export function setGamesDotRefresher(fn) {
  refresher = fn;
}

/** Re-count now: after a move, a new match, a rematch, a raid, a claimed chest. */
export function refreshTurnDot() {
  return refresher?.();
}
