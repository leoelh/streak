/**
 * The "your move" dot on the Games tab.
 *
 * A turn-based match can wait hours for a move, so the nudge has to reach you
 * wherever you are in the app, not only on the Games page. Every page's top
 * bar asks one cheap question — is any active match waiting on this profile?
 * — on load, every 30 seconds while visible, and whenever the app comes back
 * to the foreground. games.js calls refreshTurnDot() straight after a move so
 * the dot never lags behind the board you're looking at.
 *
 * Lives beside presence.js rather than in games.js: ui.js builds the bar on
 * every page, and pulling the whole games module into every page for one
 * count would be the wrong trade.
 */

import { supabase, describeError } from './supabase.js?v=53';

const POLL_MS = 30_000;

/* PostgREST's "no such table": the games migration hasn't been run yet, so
   there is nothing to count and nothing worth a toast on every page. */
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

let current = null;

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

/**
 * Paints the dot on `link` (the Games nav anchor). The words travel with it
 * for screen readers, so the dot is never colour alone.
 */
function paint(link, count) {
  const waiting = count > 0;
  link.toggleAttribute('data-your-turn', waiting);
  let dot = link.querySelector('.nav__dot');
  let words = link.querySelector('.nav__dot-label');
  if (!dot) {
    dot = document.createElement('span');
    dot.className = 'nav__dot';
    dot.setAttribute('aria-hidden', 'true');
    words = document.createElement('span');
    words.className = 'sr-only nav__dot-label';
    link.append(dot, words);
  }
  dot.hidden = !waiting;
  words.textContent = waiting
    ? ` — your turn in ${count} game${count === 1 ? '' : 's'}`
    : '';
  if (waiting) reveal(link);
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

export function initTurnDot(link, profile, toastFn) {
  if (!link || !profile) return;
  let ok = true;

  async function check() {
    try {
      paint(link, await countMyTurns(profile.id));
      ok = true;
    } catch (error) {
      // One toast per outage, not one every 30 seconds.
      if (ok) toastFn?.(error.message, { type: 'error' });
      ok = false;
    }
  }

  current = check;
  check();
  setInterval(() => { if (document.visibilityState === 'visible') check(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
}

/** Re-count now — after a move, a new match, or a rematch. */
export function refreshTurnDot() {
  return current?.();
}
