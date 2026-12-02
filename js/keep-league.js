/**
 * Kindlekeep leagues: the badges, and the small words that go with
 * trophies, shields and seasons. Shared by the keep, the raid screens, the
 * notifications and the Games page, so it stays light: no canvas, no DOM
 * beyond the SVG markup it returns.
 *
 * Each league's badge is a crest in the painterly style of the rest of the
 * game: a gradient body lit from the top-left, a warm aubergine outline,
 * a highlight, and an emblem that grows grander up the ladder (one
 * chevron, two, a crown, a gem, a winged star). Colours are the
 * --league-* tokens, so both themes follow.
 */

import { BALANCE, leagueOf, nextLeague } from './keep-balance.js?v=101';

export { leagueOf, nextLeague };

let uid = 0;

const EMBLEM = {
  bronze: '<path d="M22 31l10-7 10 7" class="lb-emb" />',
  silver: '<path d="M22 27l10-7 10 7M22 35l10-7 10 7" class="lb-emb" />',
  gold: '<path d="M21 36l-2-13 7 6 6-9 6 9 7-6-2 13z" class="lb-emb lb-emb--fill" />',
  crystal: '<path d="M32 17l9 10-9 15-9-15z M23 27h18 M32 17v25" class="lb-emb lb-emb--gem" />',
  legend: '<path d="M32 15l3.6 8.2 8.9.8-6.7 5.9 2 8.7L32 34l-7.8 4.6 2-8.7-6.7-5.9 8.9-.8z" class="lb-emb lb-emb--fill" />',
};

/**
 * The badge for a league key, as SVG markup. `size` in CSS pixels. Legend
 * gets wings and a moving shine (still under reduced motion, via CSS).
 */
export function leagueBadgeSvg(key, size = 40) {
  const k = EMBLEM[key] ? key : 'bronze';
  const id = `lb${(uid += 1)}`;
  const wings = k === 'legend'
    ? '<path d="M12 22c-6 2-9 8-8 14 3-3 6-4 9-4-2 3-2 6-1 9 3-4 5-6 8-7z" class="lb-wing" /><path d="M52 22c6 2 9 8 8 14-3-3-6-4-9-4 2 3 2 6 1 9-3-4-5-6-8-7z" class="lb-wing" />'
    : '';
  return `<svg class="league-badge league-badge--${k}" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="${id}" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" style="stop-color: var(--league-${k}-hi)" />
      <stop offset="0.55" style="stop-color: var(--league-${k})" />
      <stop offset="1" style="stop-color: color-mix(in srgb, var(--league-${k}) 70%, var(--keep-outline))" />
    </linearGradient>
  </defs>
  ${wings}
  <path d="M32 5l22 8v17c0 14-9.5 23-22 29C19.5 53 10 44 10 30V13z" fill="url(#${id})" class="lb-body" />
  <path d="M32 10l17 6.2V30c0 10.6-7 18-17 23" class="lb-shine" />
  ${EMBLEM[k]}
</svg>`;
}

/** A badge element: the SVG inside a span, with the league named for screen readers elsewhere. */
export function leagueBadge(key, size = 40, extra = '') {
  const span = document.createElement('span');
  span.className = `league-badge-wrap ${extra}`.trim();
  span.innerHTML = leagueBadgeSvg(key, size);
  return span;
}

/** "Gold league · 412 trophies". */
export function leagueLine(trophies = 0) {
  return `${leagueOf(trophies).name} league · ${trophies} troph${trophies === 1 ? 'y' : 'ies'}`;
}

/** "3h 12m", "45m", "under a minute". */
export function spanText(ms) {
  const m = Math.max(0, Math.ceil(ms / 60000));
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Milliseconds of shield left, or 0. */
export function shieldLeft(until, now = Date.now()) {
  const t = until ? Date.parse(until) : NaN;
  return Number.isFinite(t) && t > now ? t - now : 0;
}

/** "November" for a season's first day ('2026-11-01'). */
export function seasonName(day) {
  const d = new Date(`${day}T12:00:00Z`);
  return Number.isFinite(d.valueOf()) ? d.toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' }) : String(day);
}

export const LEAGUES = BALANCE.rivalry.leagues;
