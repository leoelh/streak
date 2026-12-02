/**
 * Games: something to do together when there's nothing to do.
 *
 * Two kinds live on one page:
 *  - Turn-based (tic-tac-toe, Connect 4) against another profile. Every move
 *    is a row update in game_matches, so a game can sit for hours between
 *    moves. Whoever is waiting gets a dot on the Games tab (turns.js) and a
 *    line in the bell (notifications.js). Never in the chat: the chat holds
 *    only what people type.
 *  - Solo (spear fishing, archery) for a high score, drawn on a canvas.
 *    Each also has a daily round built from a seed of the date, so everyone
 *    gets the same fish and the same targets, once.
 *
 * The canvas games run on a fixed 120 Hz physics step inside a fixed-size
 * world (400 × 720), scaled to fit the screen. Both matter for the daily
 * round: the same seed and the same step give the same fish on every phone,
 * whatever its size or frame rate.
 *
 * Colours are tokens. The canvas reads them through getComputedStyle and
 * re-reads them when the theme flips, so dark mode is dusk on the reef
 * rather than a dimmed copy.
 */

import { supabase, describeError } from './supabase.js?v=106';
import { requireSession, signOut, goTo, PICKER_PAGE } from './auth.js?v=106';
import { requireActiveProfile, listProfiles } from './profiles.js?v=106';
import {
  el, clear, toast, topbar, emptyState, skeletonList, setBusy,
  todayISO, formatDate, initials, applyProfileTheme, prefersReducedMotion,
  fireConfetti, streakMark, countUp,
} from './ui.js?v=106';
import { refreshTurnDot } from './turns.js?v=106';
import { notify } from './notifications.js?v=106';
import { mountGreeting } from './greetings.js?v=106';
import { GAME_NAME as KEEP_NAME, CHARACTERS } from './keep-data.js?v=106';
import { readKeepPalette, drawCharacter, coin } from './keep-art.js?v=106';
import { drawBuilding } from './keep-art-buildings.js?v=106';

/* ------------------------------------------------------------- catalogue -- */

export const GAMES = {
  tictactoe: {
    key: 'tictactoe', kind: 'board', title: 'Tic-tac-toe', icon: '⭕',
    blurb: 'Three in a row. Over in a minute, argued about for longer.',
  },
  connect4: {
    key: 'connect4', kind: 'board', title: 'Connect 4', icon: '🔴',
    blurb: 'Drop discs, line up four. Think two moves ahead.',
  },
  fishing: {
    key: 'fishing', kind: 'solo', title: 'Spear fishing', icon: '🐟',
    blurb: 'Sixty seconds on the reef. Small fish pay more, gold pays most.',
  },
  archery: {
    key: 'archery', kind: 'solo', title: 'Archery', icon: '🎯',
    blurb: 'Ten arrows, a crosswind, and targets that won’t sit still.',
  },
};
const GAME_ORDER = ['fishing', 'archery', 'connect4', 'tictactoe'];
const SOLO = ['fishing', 'archery'];

/** Board sizes. Connect 4 is stored row by row from the top-left. */
const C4_COLS = 7;
const C4_ROWS = 6;

const TAU = Math.PI * 2;
const STEP = 1 / 120;          // physics step, seconds
const WORLD = { w: 400, h: 720 };

const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

/* ------------------------------------------------------------- utilities -- */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;

/** A string to a 32-bit seed (cyrb53's mixing, folded to 32 bits). */
export function hashString(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  return h1 >>> 0;
}

/** Small, fast, seedable. Everything that must match between two phones
    on the daily round draws from one of these; effects use Math.random. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function dailySeed(game, date) {
  return hashString(`streak.daily:${game}:${date}`);
}

function randomSeed() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0];
}

/** ISO day `n` days before `iso`. Noon, so no zone can move it a day. */
function shiftISO(iso, n) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d - offset).toISOString().slice(0, 10);
}

function relativeTime(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).valueOf()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function avatar(profile, extra = '') {
  return el('span', {
    class: `avatar avatar--sm ${extra}`.trim(),
    style: `--avatar: ${profile?.avatar_color ?? 'var(--neutral)'}`,
    'aria-hidden': 'true',
    text: initials(profile?.name ?? '?'),
  });
}

const formatScore = (n) => Math.round(n).toLocaleString();

/* Canvas roundRect arrived in iOS 16. A spec-shaped stand-in for older
   phones, used only by the game scenes. */
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function roundRect(x, y, w, h, r = 0) {
    const radius = Math.min(Number(r) || 0, w / 2, h / 2);
    this.moveTo(x + radius, y);
    this.arcTo(x + w, y, x + w, y + h, radius);
    this.arcTo(x + w, y + h, x, y + h, radius);
    this.arcTo(x, y + h, x, y, radius);
    this.arcTo(x, y, x + w, y, radius);
    this.closePath();
    return this;
  };
}

/* --------------------------------------------------------------- palette -- */

/* Every colour the canvases use, by token name. Read once per round and again
   whenever the theme changes — never cached across a theme flip. */
const PALETTE_TOKENS = [
  'game-sky-top', 'game-sky-bottom', 'game-sun', 'game-cloud', 'game-hill-far',
  'game-hill-near', 'game-grass', 'game-water-top', 'game-water-mid',
  'game-water-deep', 'game-ray', 'game-bubble', 'game-sand', 'game-sand-shade',
  'game-kelp', 'game-kelp-dark', 'game-rock', 'game-coral', 'game-fish-1',
  'game-fish-2', 'game-fish-3', 'game-fish-4', 'game-fish-5', 'game-gold',
  'game-gold-deep', 'game-puffer', 'game-puffer-spot', 'game-ink', 'game-white',
  'game-wood', 'game-wood-dark', 'game-string', 'game-steel', 'accent', 'info',
];

function parseColor(value) {
  const v = value.trim();
  if (v.startsWith('#')) {
    const hex = v.length === 4 ? v.slice(1).split('').map((c) => c + c).join('') : v.slice(1, 7);
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  }
  const nums = v.match(/[\d.]+/g);
  return nums ? nums.slice(0, 3).map(Number) : [128, 128, 128];
}

export function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  const palette = {};
  for (const token of PALETTE_TOKENS) {
    const name = token.replace(/^game-/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
    palette[name] = parseColor(cs.getPropertyValue(`--${token}`) || '#888888');
  }
  palette.font = (cs.getPropertyValue('--font-display') || 'system-ui').trim();
  return palette;
}

/** rgba() string for a parsed colour. */
const rgba = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
/** Mix two parsed colours; t = 0 is all `a`. */
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)].map(Math.round);

/* ----------------------------------------------------------------- sound -- */

/**
 * Sound effects, synthesised with Web Audio — no files to load. Off by
 * default; the choice is remembered on this device. iPhone Safari only lets
 * audio start inside a tap, so the context is created by the toggle itself
 * and woken again on every press in a game (it suspends in the background).
 */
const SOUND_KEY = 'streak.games.sound';

export const sound = {
  on: false,
  ctx: null,

  load() {
    try { this.on = localStorage.getItem(SOUND_KEY) === 'on'; } catch { this.on = false; }
  },

  set(on) {
    this.on = on;
    try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* private mode: session only */ }
    if (on) this.wake();
  },

  wake() {
    if (!this.on) return null;
    try {
      if (!this.ctx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        this.ctx = new Ctx();
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch {
      return null;
    }
    return this.ctx;
  },

  play(name) {
    if (!this.on) return;
    const ctx = this.wake();
    if (!ctx || ctx.state !== 'running') return;
    try { SFX[name]?.(ctx); } catch { /* a sound effect is never worth an error */ }
  },
};

function tone(ctx, { type = 'sine', from, to = from, dur = 0.15, gain = 0.2, delay = 0 }) {
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t0 + dur);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

let noiseBuffer = null;
function noise(ctx, { dur = 0.2, gain = 0.2, filter = 'bandpass', from = 1200, to = from, q = 1, delay = 0 }) {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  }
  const t0 = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const biquad = ctx.createBiquadFilter();
  biquad.type = filter;
  biquad.Q.value = q;
  biquad.frequency.setValueAtTime(from, t0);
  biquad.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t0 + dur);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(biquad).connect(amp).connect(ctx.destination);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

const SFX = {
  throw: (c) => noise(c, { dur: 0.22, gain: 0.25, from: 700, to: 2600, q: 0.8 }),
  catch: (c) => { tone(c, { from: 420, to: 880, dur: 0.12, gain: 0.18 }); tone(c, { from: 880, to: 1320, dur: 0.1, gain: 0.12, delay: 0.08 }); },
  gold: (c) => [660, 880, 1320, 1760].forEach((f, i) => tone(c, { type: 'triangle', from: f, dur: 0.16, gain: 0.16, delay: i * 0.07 })),
  puffer: (c) => { tone(c, { type: 'square', from: 160, to: 70, dur: 0.3, gain: 0.08 }); noise(c, { dur: 0.25, gain: 0.12, filter: 'lowpass', from: 600, to: 200 }); },
  splash: (c) => noise(c, { dur: 0.3, gain: 0.18, filter: 'lowpass', from: 2200, to: 300 }),
  reel: (c) => noise(c, { dur: 0.18, gain: 0.05, filter: 'highpass', from: 3000, q: 0.5 }),
  twang: (c) => { tone(c, { type: 'triangle', from: 240, to: 150, dur: 0.22, gain: 0.2 }); noise(c, { dur: 0.12, gain: 0.08, from: 1800, to: 900 }); },
  thunk: (c) => { tone(c, { from: 180, to: 70, dur: 0.14, gain: 0.3 }); noise(c, { dur: 0.06, gain: 0.15, filter: 'lowpass', from: 1500 }); },
  bull: (c) => { tone(c, { from: 1046, dur: 0.5, gain: 0.14 }); tone(c, { from: 1568, dur: 0.6, gain: 0.1, delay: 0.06 }); },
  pop: (c) => { noise(c, { dur: 0.07, gain: 0.4, filter: 'highpass', from: 1200 }); tone(c, { from: 900, to: 300, dur: 0.06, gain: 0.1 }); },
  ground: (c) => noise(c, { dur: 0.1, gain: 0.12, filter: 'lowpass', from: 800, to: 200 }),
  place: (c) => tone(c, { type: 'triangle', from: 620, to: 520, dur: 0.08, gain: 0.18 }),
  drop: (c) => { tone(c, { type: 'triangle', from: 200, to: 120, dur: 0.09, gain: 0.25 }); noise(c, { dur: 0.05, gain: 0.08, filter: 'lowpass', from: 1200 }); },
  win: (c) => [523, 659, 784, 1046].forEach((f, i) => tone(c, { type: 'triangle', from: f, dur: 0.22, gain: 0.16, delay: i * 0.09 })),
  lose: (c) => { tone(c, { from: 392, to: 330, dur: 0.3, gain: 0.12 }); tone(c, { from: 330, to: 262, dur: 0.4, gain: 0.1, delay: 0.2 }); },
  tick: (c) => tone(c, { from: 1400, dur: 0.035, gain: 0.08 }),
  start: (c) => { tone(c, { from: 523, dur: 0.1, gain: 0.12 }); tone(c, { from: 784, dur: 0.14, gain: 0.12, delay: 0.1 }); },
};

/* ------------------------------------------------------------ data layer -- */

class GamesError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

function fail(error, fallback) {
  return new GamesError(describeError(error, fallback), error?.code);
}

export function isMissingTable(error) {
  return MISSING_TABLE.has(error?.code);
}

/** PostgREST returns 1,000 rows at most; anything that can grow pages. */
async function fetchAllPages(build, fallback, pageSize = 1000) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build().range(from, from + pageSize - 1);
    if (error) throw fail(error, fallback);
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return rows;
  }
}

async function fetchBest(profileId, game) {
  const { data, error } = await supabase
    .from('game_scores')
    .select('score')
    .eq('profile_id', profileId)
    .eq('game', game)
    .order('score', { ascending: false })
    .limit(1);
  if (error) throw fail(error, 'Couldn’t load the high scores.');
  return data?.[0]?.score ?? null;
}

async function fetchBests(profiles) {
  const bests = { fishing: {}, archery: {} };
  await Promise.all(profiles.flatMap((p) => SOLO.map(async (game) => {
    bests[game][p.id] = await fetchBest(p.id, game);
  })));
  return bests;
}

const SCORE_FIELDS = 'id, profile_id, game, score, daily_date, finished_at, created_at';

function fetchDailyRows() {
  return fetchAllPages(
    () => supabase
      .from('game_scores')
      .select(SCORE_FIELDS)
      .not('daily_date', 'is', null)
      .order('daily_date', { ascending: false }),
    'Couldn’t load the daily challenge.',
  );
}

async function saveFreeScore(profileId, game, score) {
  const { error } = await supabase
    .from('game_scores')
    .insert({ profile_id: profileId, game, score, finished_at: new Date().toISOString() });
  if (error) throw fail(error, 'Couldn’t save that score.');
}

/**
 * Claims today's one try *before* the round starts. The unique index on
 * (profile_id, game, daily_date) turns a second attempt into a 23505.
 */
async function claimDailyTry(profileId, game, date) {
  const { data, error } = await supabase
    .from('game_scores')
    .insert({ profile_id: profileId, game, score: 0, daily_date: date })
    .select(SCORE_FIELDS)
    .single();
  if (error) {
    if (error.code === '23505') {
      throw new GamesError('You’ve already had today’s try at this one. A new round opens at midnight.', '23505');
    }
    throw fail(error, 'Couldn’t start today’s round.');
  }
  return data;
}

async function saveDailyScore(id, score, finished) {
  const values = { score };
  if (finished) values.finished_at = new Date().toISOString();
  const { error } = await supabase.from('game_scores').update(values).eq('id', id);
  if (error) throw fail(error, 'Couldn’t save today’s score.');
}

const MATCH_FIELDS = 'id, game, player_one, player_two, board, moves, move_count, turn, winner, win_line, status, rematch_of, created_at, updated_at, finished_at';

function fetchMatches(profileId) {
  return fetchAllPages(
    () => supabase
      .from('game_matches')
      .select(MATCH_FIELDS)
      .or(`player_one.eq.${profileId},player_two.eq.${profileId}`)
      .order('updated_at', { ascending: false }),
    'Couldn’t load your games.',
  );
}

async function fetchMatch(id) {
  const { data, error } = await supabase.from('game_matches').select(MATCH_FIELDS).eq('id', id).maybeSingle();
  if (error) throw fail(error, 'Couldn’t load that game.');
  return data;
}

async function insertMatch(values) {
  const { data, error } = await supabase.from('game_matches').insert(values).select(MATCH_FIELDS).single();
  if (error) throw fail(error, 'Couldn’t start that game.');
  return data;
}

/**
 * Writes a move only if the board is still the one it was played on. A
 * second device (or a double tap) finds move_count already moved on, gets
 * no row back, and reloads instead of overwriting.
 */
async function writeMove(previous, next) {
  const { data, error } = await supabase
    .from('game_matches')
    .update({
      board: next.board,
      moves: next.moves,
      move_count: next.move_count,
      turn: next.turn,
      winner: next.winner,
      win_line: next.win_line,
      status: next.status,
      updated_at: new Date().toISOString(),
      finished_at: next.status === 'active' ? null : new Date().toISOString(),
    })
    .eq('id', previous.id)
    .eq('move_count', previous.move_count)
    .eq('status', 'active')
    .select(MATCH_FIELDS)
    .maybeSingle();
  if (error) throw fail(error, 'Couldn’t save that move.');
  if (!data) throw new GamesError('That board changed on another device. Here’s the latest.', 'stale');
  return data;
}

async function resignMatch(match, loserId) {
  const winner = match.player_one === loserId ? match.player_two : match.player_one;
  const { data, error } = await supabase
    .from('game_matches')
    .update({
      status: 'resigned',
      winner,
      turn: null,
      updated_at: new Date().toISOString(),
      finished_at: new Date().toISOString(),
    })
    .eq('id', match.id)
    .eq('status', 'active')
    .select(MATCH_FIELDS)
    .maybeSingle();
  if (error) throw fail(error, 'Couldn’t resign that game.');
  if (!data) throw new GamesError('That game has already finished.', 'stale');
  return data;
}

/**
 * A match's news, to the other player's bell. Each new line about a match
 * replaces their unread ones about it, so a long game leaves one line, not
 * one per move. A failure here never undoes the move.
 */
function tellMatch(match, from, to, event) {
  return notify(to, 'match', { match: match.id, game: match.game, event, by: from }, { replaceMatch: match.id });
}

/**
 * A solo round's news, to every other profile's bell: a daily score to
 * beat, and a record taken from them. Never in the chat.
 */
function tellSolo({ me, key, score, daily, date, previous, others, bests, todays }) {
  const jobs = [];
  for (const o of others) {
    if (daily) {
      const theirs = todays[o.id] && roundSettled(todays[o.id]) ? todays[o.id].score : null;
      jobs.push(notify(o.id, 'daily_score', { game: key, by: me.id, score, date, mine: theirs }, { key: `daily_score:${key}:${date}:${me.id}` }));
    }
    // Only when the record changes hands: beating them again from above isn't news.
    const best = bests[o.id];
    if (best !== null && best !== undefined && score > best && (previous === null || previous <= best)) {
      jobs.push(notify(o.id, 'record', { game: key, by: me.id, score }));
    }
  }
  return Promise.all(jobs);
}

/* ------------------------------------------------------------ board logic -- */

const TTT_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export function emptyBoard(game) {
  return new Array(game === 'connect4' ? C4_COLS * C4_ROWS : 9).fill(0);
}

/** { piece, line } for a won board, { piece: 0, full } otherwise. */
export function tttOutcome(board) {
  for (const line of TTT_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { piece: board[a], line };
  }
  return { piece: 0, line: null, full: board.every(Boolean) };
}

/** The cell a disc dropped in `col` lands in, or -1 if the column is full. */
export function c4Landing(board, col) {
  for (let row = C4_ROWS - 1; row >= 0; row -= 1) {
    const index = row * C4_COLS + col;
    if (!board[index]) return index;
  }
  return -1;
}

/** Checks only through the disc just played — a win always includes it. */
export function c4Outcome(board, last) {
  const piece = board[last];
  const row = Math.floor(last / C4_COLS);
  const col = last % C4_COLS;
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const line = [last];
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (r >= 0 && r < C4_ROWS && c >= 0 && c < C4_COLS && board[r * C4_COLS + c] === piece) {
        line.push(r * C4_COLS + c);
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (line.length >= 4) return { piece, line: line.sort((a, b) => a - b) };
  }
  return { piece: 0, line: null, full: board.every(Boolean) };
}

export function pieceOf(match, profileId) {
  if (match.player_one === profileId) return 1;
  if (match.player_two === profileId) return 2;
  return 0;
}

export function opponentOf(match, profileId) {
  return match.player_one === profileId ? match.player_two : match.player_one;
}

/**
 * The match after `profileId` plays `target` (a cell for tic-tac-toe, a
 * column for Connect 4). Null for an illegal move.
 */
export function applyMove(match, profileId, target) {
  if (match.status !== 'active' || match.turn !== profileId) return null;
  const piece = pieceOf(match, profileId);
  const board = [...match.board];
  let cell = target;

  if (match.game === 'connect4') {
    cell = c4Landing(board, target);
    if (cell < 0) return null;
  } else if (board[cell]) {
    return null;
  }

  board[cell] = piece;
  const outcome = match.game === 'connect4' ? c4Outcome(board, cell) : tttOutcome(board);
  const next = {
    ...match,
    board,
    moves: [...(match.moves ?? []), cell],
    move_count: match.move_count + 1,
    cell,
  };

  if (outcome.piece) {
    Object.assign(next, { status: 'won', winner: profileId, win_line: outcome.line, turn: null });
  } else if (outcome.full) {
    Object.assign(next, { status: 'draw', winner: null, win_line: null, turn: null });
  } else {
    Object.assign(next, { turn: opponentOf(match, profileId) });
  }
  return next;
}

/** Wins and draws between two profiles at one game. */
export function headToHead(matches, a, b, game) {
  const tally = { [a]: 0, [b]: 0, draws: 0 };
  for (const m of matches) {
    if (m.game !== game || m.status === 'active') continue;
    const pair = (m.player_one === a && m.player_two === b) || (m.player_one === b && m.player_two === a);
    if (!pair) continue;
    if (m.status === 'draw') tally.draws += 1;
    else if (m.winner === a || m.winner === b) tally[m.winner] += 1;
  }
  return tally;
}

/* ------------------------------------------------------------ daily logic -- */

/**
 * A round counts once it's finished, or once it has been sitting for ten
 * minutes — a round is a minute long, so that's an abandoned one, and what
 * it saved is what it scored. Until then it reads "Playing now".
 */
const ABANDONED_MS = 10 * 60 * 1000;
export function roundSettled(row, now = Date.now()) {
  return Boolean(row.finished_at) || now - new Date(row.created_at).valueOf() > ABANDONED_MS;
}

/** date → game → profileId → row */
export function groupDaily(rows) {
  const days = new Map();
  for (const row of rows) {
    if (!days.has(row.daily_date)) days.set(row.daily_date, { fishing: {}, archery: {} });
    const day = days.get(row.daily_date);
    if (day[row.game]) day[row.game][row.profile_id] = row;
  }
  return days;
}

/**
 * Who took one game on one day: the highest settled score among those who
 * played. Not playing is not a tie, it's a forfeit. A shared top score is.
 */
export function gameWinner(byProfile, now = Date.now()) {
  const settled = Object.values(byProfile ?? {}).filter((row) => roundSettled(row, now));
  if (!settled.length) return null;
  const top = Math.max(...settled.map((r) => r.score));
  const leaders = settled.filter((r) => r.score === top);
  return leaders.length === 1 ? leaders[0].profile_id : 'tie';
}

/**
 * The day's winner is whoever took more of the two games; one each is a tie.
 * Today is only decided once everyone has a settled round in both — until
 * then it's still being played and neither counts for nor breaks a streak.
 */
export function dayResult(day, profileIds, { isToday = false, now = Date.now() } = {}) {
  const games = {};
  const won = Object.fromEntries(profileIds.map((id) => [id, 0]));
  for (const game of SOLO) {
    games[game] = gameWinner(day?.[game], now);
    if (games[game] && games[game] !== 'tie') won[games[game]] = (won[games[game]] ?? 0) + 1;
  }
  const decided = !isToday || profileIds.every((id) => SOLO.every((game) => {
    const row = day?.[game]?.[id];
    return row && roundSettled(row, now);
  }));
  const top = Math.max(0, ...Object.values(won));
  const leaders = Object.keys(won).filter((id) => won[id] === top && top > 0);
  return { games, won, decided, winner: leaders.length === 1 ? leaders[0] : (top > 0 ? 'tie' : null) };
}

/**
 * Daily-win streaks, counted the way habit streaks are: back from today if
 * today is decided, otherwise from yesterday, stopping at the first day the
 * profile didn't win outright.
 */
export function dailyStreaks(rows, profileIds, today, now = Date.now()) {
  const days = groupDaily(rows);
  const result = Object.fromEntries(profileIds.map((id) => [id, { streak: 0, total: 0 }]));
  const resultCache = new Map();
  const resultFor = (iso) => {
    if (!resultCache.has(iso)) {
      resultCache.set(iso, dayResult(days.get(iso), profileIds, { isToday: iso === today, now }));
    }
    return resultCache.get(iso);
  };

  for (const [iso] of days) {
    const r = resultFor(iso);
    if (r.decided && r.winner && r.winner !== 'tie' && result[r.winner]) result[r.winner].total += 1;
  }

  const oldest = [...days.keys()].sort()[0];
  for (const id of profileIds) {
    let cursor = resultFor(today).decided ? today : shiftISO(today, -1);
    while (oldest && cursor >= oldest) {
      if (resultFor(cursor).winner !== id) break;
      result[id].streak += 1;
      cursor = shiftISO(cursor, -1);
    }
  }
  return result;
}

/* ------------------------------------------------------------------ page -- */

const state = {
  profile: null,
  profiles: [],
  others: [],
  bests: { fishing: {}, archery: {} },
  daily: [],
  matches: [],
  ready: false,
  keep: null,
};

let refs = {};
let activeStage = null;

const profileById = (id) => state.profiles.find((p) => p.id === id) ?? null;
const nameOf = (id) => (id === state.profile?.id ? 'You' : profileById(id)?.name ?? 'Someone');

/* Card art. Inline SVG painted with the same --game-* tokens as the canvas,
   so the cards follow the theme without a second set of pictures. Every
   gradient id is unique to its card. */
const ART = {
  fishing: `
<svg viewBox="0 0 320 132" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><linearGradient id="art-fish-water" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" style="stop-color:var(--game-water-top)"/><stop offset="1" style="stop-color:var(--game-water-deep)"/>
  </linearGradient></defs>
  <rect width="320" height="132" fill="url(#art-fish-water)"/>
  <g style="fill:var(--game-ray)" opacity=".13"><path d="M40 0h42L44 132H-6z"/><path d="M150 0h30l-6 132h-52z"/><path d="M252 0h36l26 132h-62z"/></g>
  <path d="M0 116 Q40 104 80 113 T160 110 T240 114 T320 108 V132 H0z" style="fill:var(--game-sand)"/>
  <g style="stroke:var(--game-kelp)" fill="none" stroke-width="6" stroke-linecap="round">
    <path d="M24 130 C14 108 34 94 22 66"/><path d="M300 130 C292 112 310 96 300 74"/></g>
  <g transform="translate(212 60)"><path d="M24 0 L42 -14 L42 14 Z" style="fill:var(--game-fish-2)"/><ellipse rx="29" ry="16" style="fill:var(--game-fish-2)"/>
    <circle cx="-15" cy="-4" r="4.5" style="fill:var(--game-white)"/><circle cx="-16" cy="-4" r="2.2" style="fill:var(--game-ink)"/></g>
  <g transform="translate(112 86)"><path d="M-17 0 L-29 -10 L-29 10 Z" style="fill:var(--game-fish-1)"/><ellipse rx="19" ry="10" style="fill:var(--game-fish-1)"/>
    <path d="M-2 -10 v20 M7 -9 v18" style="stroke:var(--game-white)" stroke-width="3"/>
    <circle cx="11" cy="-3" r="3" style="fill:var(--game-white)"/><circle cx="12" cy="-3" r="1.5" style="fill:var(--game-ink)"/></g>
  <g transform="translate(272 96)"><path d="M10 0 L18 -6 L18 6 Z" style="fill:var(--game-fish-4)"/><ellipse rx="11" ry="5.5" style="fill:var(--game-fish-4)"/><circle cx="-6" cy="-1.5" r="1.6" style="fill:var(--game-ink)"/></g>
  <g transform="translate(70 40)"><circle r="16" style="fill:var(--game-gold)" opacity=".25"/><path d="M-12 0 L-21 -8 L-21 8 Z" style="fill:var(--game-gold-deep)"/><ellipse rx="13" ry="7" style="fill:var(--game-gold)"/><circle cx="7" cy="-2" r="1.8" style="fill:var(--game-ink)"/>
    <path d="M18 -14 l2 4 4 2 -4 2 -2 4 -2 -4 -4 -2 4 -2z" style="fill:var(--game-white)"/></g>
  <g style="stroke:var(--game-bubble)" fill="none" stroke-width="1.5" opacity=".8"><circle cx="160" cy="40" r="4"/><circle cx="166" cy="26" r="2.5"/><circle cx="246" cy="30" r="3"/></g>
  <path d="M160 132 L176 82" style="stroke:var(--game-steel)" stroke-width="3" stroke-linecap="round"/><path d="M176 82 l-5 6 8 1z" style="fill:var(--game-steel)"/>
</svg>`,
  archery: `
<svg viewBox="0 0 320 132" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><linearGradient id="art-arch-sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" style="stop-color:var(--game-sky-top)"/><stop offset="1" style="stop-color:var(--game-sky-bottom)"/>
  </linearGradient></defs>
  <rect width="320" height="132" fill="url(#art-arch-sky)"/>
  <circle cx="276" cy="30" r="16" style="fill:var(--game-sun)"/>
  <g style="fill:var(--game-cloud)" opacity=".9"><ellipse cx="60" cy="28" rx="26" ry="9"/><ellipse cx="76" cy="22" rx="14" ry="9"/><ellipse cx="200" cy="18" rx="20" ry="6"/></g>
  <path d="M0 104 Q60 80 120 100 T240 92 T320 98 V132 H0z" style="fill:var(--game-hill-far)"/>
  <path d="M0 116 Q80 100 160 114 T320 110 V132 H0z" style="fill:var(--game-hill-near)"/>
  <g transform="translate(196 62)">
    <circle r="31" style="fill:var(--game-white)"/><circle r="24.5" style="fill:var(--game-ink)"/><circle r="18" style="fill:var(--info)"/>
    <circle r="11.5" style="fill:var(--accent)"/><circle r="5.5" style="fill:var(--game-gold)"/></g>
  <path d="M194 63 L146 96" style="stroke:var(--game-wood)" stroke-width="3" stroke-linecap="round"/>
  <path d="M150 93 l-10 -1 4 9z M146 96 l-10 2 6 7z" style="fill:var(--accent)"/>
  <g transform="translate(92 54)"><ellipse rx="13" ry="16" style="fill:var(--game-fish-3)"/><ellipse cx="-4" cy="-6" rx="3.5" ry="5" style="fill:var(--game-white)" opacity=".5"/>
    <path d="M0 16 q-4 10 2 18 t-2 18" style="stroke:var(--game-string)" fill="none" stroke-width="1.2"/></g>
  <g transform="translate(40 76)"><ellipse rx="10" ry="12.5" style="fill:var(--game-fish-5)"/><path d="M0 12.5 q4 8 -1 16" style="stroke:var(--game-string)" fill="none" stroke-width="1.2"/></g>
</svg>`,
  tictactoe: `
<svg viewBox="0 0 320 132" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect width="320" height="132" style="fill:var(--accent-soft)"/>
  <g style="stroke:var(--border-strong)" stroke-width="4" stroke-linecap="round">
    <path d="M144 22 v88 M176 22 v88 M116 50 h88 M116 82 h88"/></g>
  <g fill="none" stroke-width="7" stroke-linecap="round">
    <path d="M122 28 l16 16 M138 28 l-16 16 M182 88 l16 16 M198 88 l-16 16 M154 56 l12 12 M166 56 l-12 12" style="stroke:var(--accent)"/>
    <circle cx="190" cy="36" r="9" style="stroke:var(--info)"/><circle cx="130" cy="96" r="9" style="stroke:var(--info)"/></g>
  <path d="M118 24 L202 108" style="stroke:var(--accent)" stroke-width="4" stroke-linecap="round" opacity=".55"/>
  <g style="fill:var(--accent)" opacity=".18"><circle cx="40" cy="30" r="18"/><circle cx="284" cy="104" r="24"/></g>
</svg>`,
  connect4: `
<svg viewBox="0 0 320 132" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect width="320" height="132" style="fill:var(--game-sky-bottom)"/>
  <rect x="68" y="30" width="184" height="112" rx="14" style="fill:var(--game-board)"/>
  <g style="fill:var(--bg)">
    ${[0, 1, 2, 3, 4, 5, 6].map((c) => [0, 1, 2].map((r) => `<circle cx="${88 + c * 24}" cy="${52 + r * 26}" r="9"/>`).join('')).join('')}
  </g>
  <g>
    <circle cx="112" cy="104" r="9" style="fill:var(--accent)"/><circle cx="136" cy="104" r="9" style="fill:var(--game-gold)"/>
    <circle cx="136" cy="78" r="9" style="fill:var(--accent)"/><circle cx="160" cy="104" r="9" style="fill:var(--accent)"/>
    <circle cx="160" cy="78" r="9" style="fill:var(--game-gold)"/><circle cx="184" cy="104" r="9" style="fill:var(--game-gold)"/>
    <circle cx="160" cy="52" r="9" style="fill:var(--accent)"/></g>
  <circle cx="208" cy="14" r="9" style="fill:var(--game-gold)"/>
</svg>`,
};

function artButton(key, onClick, label) {
  const button = el('button', {
    class: 'game-card__art',
    type: 'button',
    'aria-label': label,
    onclick: onClick,
  });
  button.innerHTML = ART[key];
  return button;
}

function scoreLine(profile, value, { lead = false, none = false } = {}) {
  return el('div', {
    class: `score-line${lead ? ' score-line--lead' : ''}${none ? ' score-line--none' : ''}`,
    role: 'listitem',
  }, [
    avatar(profile),
    el('span', { class: 'score-line__name', text: profile.id === state.profile.id ? `${profile.name} (you)` : profile.name }),
    el('span', { class: 'score-line__value' }, value),
  ]);
}

function soloCard(key) {
  const g = GAMES[key];
  const bests = state.bests[key] ?? {};
  const top = Math.max(-1, ...state.profiles.map((p) => bests[p.id] ?? -1));
  const ranked = [...state.profiles].sort((a, b) => (bests[b.id] ?? -1) - (bests[a.id] ?? -1));
  const start = () => playSolo(key);

  return el('article', { class: `game-card game-card--${key}`, dataset: { focusKey: `card:${key}` } }, [
    artButton(key, start, `Play ${g.title}`),
    el('div', { class: 'game-card__body' }, [
      el('div', {}, [
        el('h3', { class: 'game-card__title', text: g.title }),
        el('p', { class: 'game-card__blurb', text: g.blurb }),
      ]),
      el('div', { class: 'game-card__scores', role: 'list', 'aria-label': 'Best scores' }, [
        el('p', { class: 'eyebrow', text: 'Best scores' }),
        ...ranked.map((p) => {
          const best = bests[p.id];
          return best === null || best === undefined
            ? scoreLine(p, 'No score yet', { none: true })
            : scoreLine(p, formatScore(best), { lead: best === top && best > 0 });
        }),
      ]),
      el('div', { class: 'game-card__actions' }, [
        el('button', { class: 'btn btn--primary', type: 'button', text: 'Play', dataset: { focusKey: `play:${key}` }, onclick: start }),
      ]),
    ]),
  ]);
}

function headToHeadLine(game, other) {
  const me = state.profile;
  const tally = headToHead(state.matches, me.id, other.id, game);
  return el('div', {
    class: 'head-to-head',
    role: 'img',
    'aria-label': `${me.name} ${tally[me.id]}, ${other.name} ${tally[other.id]}${tally.draws ? `, ${tally.draws} drawn` : ''}`,
    title: tally.draws ? `${tally.draws} draw${tally.draws === 1 ? '' : 's'}` : null,
  }, [
    el('span', { class: 'head-to-head__side' }, [avatar(me), el('span', { class: 'score-line__name', text: me.name })]),
    el('span', { class: 'head-to-head__score' }, [String(tally[me.id]), el('i', { text: '–' }), String(tally[other.id])]),
    el('span', { class: 'head-to-head__side head-to-head__side--right' }, [el('span', { class: 'score-line__name', text: other.name }), avatar(other)]),
  ]);
}

function boardCard(key) {
  const g = GAMES[key];
  const me = state.profile.id;
  const active = state.matches.filter((m) => m.game === key && m.status === 'active');
  const mine = active.filter((m) => m.turn === me);
  const start = () => startNewMatch(key);
  const resume = mine.length ? () => openMatch(mine[0]) : start;

  let badge = null;
  if (mine.length) {
    badge = el('span', { class: 'game-card__badge', text: mine.length > 1 ? `Your turn · ${mine.length}` : 'Your turn' });
  } else if (active.length) {
    badge = el('span', { class: 'game-card__badge game-card__badge--quiet', text: `${active.length} going` });
  }

  const art = artButton(key, state.others.length ? resume : () => goTo(PICKER_PAGE), mine.length ? `Your move in ${g.title}` : `New game of ${g.title}`);
  if (badge) art.append(badge);

  const actions = !state.others.length
    ? [el('button', { class: 'btn btn--secondary', type: 'button', text: 'Add a second profile', onclick: () => goTo(PICKER_PAGE) })]
    : mine.length
      ? [
          el('button', { class: 'btn btn--primary', type: 'button', text: 'Your move', dataset: { focusKey: `move:${key}` }, onclick: resume }),
          el('button', { class: 'btn btn--secondary', type: 'button', text: 'New game', dataset: { focusKey: `new:${key}` }, onclick: start }),
        ]
      : [el('button', { class: 'btn btn--primary', type: 'button', text: 'New game', dataset: { focusKey: `new:${key}` }, onclick: start })];

  return el('article', { class: `game-card game-card--${key}` }, [
    art,
    el('div', { class: 'game-card__body' }, [
      el('div', {}, [
        el('h3', { class: 'game-card__title', text: g.title }),
        el('p', { class: 'game-card__blurb', text: g.blurb }),
      ]),
      el('div', { class: 'game-card__scores' }, state.others.length
        ? [el('p', { class: 'eyebrow', text: 'Games won' }), ...state.others.map((o) => headToHeadLine(key, o))]
        : [el('p', { class: 'faint', text: 'Two players, taking turns — this needs a second profile.' })]),
      el('div', { class: 'game-card__actions' }, actions),
    ]),
  ]);
}

/* Kindlekeep has its own page; on the Games page it gets the big card. */
function paintKeepArt(box) {
  const canvas = box.querySelector('canvas') ?? box.appendChild(document.createElement('canvas'));
  const w = box.clientWidth;
  const h = box.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const c = canvas.getContext('2d');
  const KP = readKeepPalette();
  const sky = c.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, `rgb(${KP.skyTop})`);
  sky.addColorStop(0.55, `rgb(${KP.skyBottom})`);
  sky.addColorStop(0.551, `rgb(${KP.lawn})`);
  sky.addColorStop(1, `rgb(${KP.lawnAlt})`);
  c.fillStyle = sky;
  c.fillRect(0, 0, canvas.width, canvas.height);
  const k = (dpr * h) / 230;
  c.setTransform(k, 0, 0, k, (canvas.width - 128 * k) / 2, 96 * k);
  drawBuilding(c, { type: 'townhall', x: 0, y: 0 }, { width: 4, height: 4 }, KP, { t: 0.6, level: 3, walls: new Set(), flag: state.profile.avatar_color, scale: k, dpr: 1 });
  drawCharacter(c, 'knight', -30, 118, 62, KP);
  drawCharacter(c, 'archer', 156, 116, 58, KP);
  drawCharacter(c, 'wizard', 64, 140, 64, KP);
  coin(c, 196, -40, 11, KP);
  coin(c, -58, -24, 8, KP);
}

function keepCard() {
  const k = state.keep;
  const art = el('a', { class: 'keep-card__art', href: 'keep.html', 'aria-label': `Open ${KEEP_NAME}`, tabindex: '-1' });
  requestAnimationFrame(() => paintKeepArt(art));
  const chips = k
    ? [
        el('span', { class: 'chip chip--accent', text: `${formatScore(k.gold)} gold` }),
        el('span', { class: 'chip', text: `Town hall ${k.townHall}` }),
        el('span', { class: 'chip', text: `${k.heroes} of ${CHARACTERS.length} heroes` }),
      ]
    : [el('span', { class: 'chip chip--accent', text: 'New' })];
  return el('article', { class: 'keep-card' }, [
    art,
    el('div', { class: 'keep-card__body' }, [
      el('p', { class: 'eyebrow', text: 'Strategy · your habits pay for it' }),
      el('h3', { class: 'keep-card__name', text: KEEP_NAME }),
      el('p', { class: 'game-card__blurb', text: 'Build a keep with the gold real life earns: 50 for every habit ticked today, a chest when they’re all done, and a new hero at every streak milestone.' }),
      el('div', { class: 'keep-card__stats' }, chips),
      el('div', { class: 'game-card__actions' }, [
        el('a', { class: 'btn btn--primary btn--lg', href: 'keep.html', text: k ? 'Open your keep' : `Start ${KEEP_NAME}` }),
      ]),
    ]),
  ]);
}

/** The card's numbers. Missing game tables just mean the card says "New". */
async function fetchKeepSummary(profileId) {
  const [wallet, hall, heroes] = await Promise.all([
    supabase.from('game_profiles').select('gold').eq('profile_id', profileId).maybeSingle(),
    supabase.from('game_buildings').select('level').eq('profile_id', profileId).eq('type', 'townhall').maybeSingle(),
    supabase.from('game_characters').select('character', { count: 'exact', head: true }).eq('profile_id', profileId),
  ]);
  const failed = [wallet, hall, heroes].find((r) => r.error);
  if (failed) {
    if (isMissingTable(failed.error)) return null;
    throw fail(failed.error, `Couldn’t load your ${KEEP_NAME} gold.`);
  }
  if (!wallet.data) return null;
  return { gold: wallet.data.gold, townHall: Math.max(1, hall.data?.level ?? 1), heroes: heroes.count ?? 0 };
}

function renderGrid() {
  clear(refs.grid);
  refs.grid.append(keepCard());
  for (const key of GAME_ORDER) {
    refs.grid.append(GAMES[key].kind === 'solo' ? soloCard(key) : boardCard(key));
  }
}

/* ------------------------------------------------------- daily challenge -- */

function dailyGameBlock(game, byProfile, winner) {
  const g = GAMES[game];
  const me = state.profile.id;
  const mine = byProfile?.[me];
  const everyone = state.profiles.every((p) => byProfile?.[p.id] && roundSettled(byProfile[p.id]));

  let chip = null;
  if (winner && winner !== 'tie') {
    chip = el('span', {
      class: 'chip chip--accent daily-game__winner',
      text: everyone ? `🏆 ${nameOf(winner)}` : `${nameOf(winner)} ${winner === me ? 'lead' : 'leads'}`,
    });
  } else if (winner === 'tie') {
    chip = el('span', { class: 'chip daily-game__winner', text: everyone ? 'Tied' : 'Level' });
  }

  const lines = state.profiles.map((p) => {
    const row = byProfile?.[p.id];
    if (!row) return scoreLine(p, 'Not played yet', { none: true });
    if (!roundSettled(row)) return scoreLine(p, 'Playing now…', { none: true });
    return scoreLine(p, formatScore(row.score), { lead: winner === p.id });
  });

  return el('div', { class: 'daily-game' }, [
    el('div', { class: 'daily-game__head' }, [
      el('span', { class: 'daily-game__icon', 'aria-hidden': 'true', text: g.icon }),
      el('span', { class: 'daily-game__title', text: g.title }),
      chip,
    ]),
    el('div', { class: 'game-card__scores', role: 'list', 'aria-label': `Today’s ${g.title} scores` }, lines),
    mine
      ? el('p', { class: 'faint', text: 'You’ve had today’s try. A new round opens at midnight.' })
      : el('button', {
          class: 'btn btn--primary',
          type: 'button',
          text: 'Play today’s round',
          dataset: { focusKey: `daily:${game}` },
          onclick: () => playSolo(game, { daily: true }),
        }),
  ]);
}

function verdictText(result, day) {
  const me = state.profile.id;
  const anyone = SOLO.some((game) => Object.keys(day?.[game] ?? {}).length);
  if (!anyone) return 'Nobody has played today yet. Go first and set the score to beat.';
  if (result.decided) {
    if (result.winner === 'tie') return 'One game each — today is a tie.';
    if (result.winner === me) return 'You win the day 🏆';
    if (result.winner) return `${nameOf(result.winner)} wins the day 🏆`;
    return 'No winner today.';
  }
  if (result.winner === 'tie') return 'Level so far. It comes down to the rounds still to play.';
  if (result.winner === me) return 'You’re ahead so far.';
  if (result.winner) return `${nameOf(result.winner)} is ahead so far.`;
  return 'Still being played.';
}

function renderDaily() {
  const today = todayISO();
  const ids = state.profiles.map((p) => p.id);
  const day = groupDaily(state.daily).get(today);
  const result = dayResult(day, ids, { isToday: true });
  const streaks = dailyStreaks(state.daily, ids, today);

  clear(refs.daily).append(
    el('div', { class: 'daily__head' }, [
      el('div', {}, [
        el('h2', { class: 'card__title', id: 'daily-title', text: 'Daily challenge' }),
        el('p', { class: 'muted', text: 'The same fish and the same targets for everyone today, one try each. The higher score takes each game.' }),
      ]),
      el('span', { class: 'daily__date', text: formatDate(today, { weekday: 'long', day: 'numeric', month: 'long' }) }),
    ]),
    el('div', { class: 'daily__games' }, SOLO.map((game) => dailyGameBlock(game, day?.[game], result.games[game]))),
    el('p', { class: 'daily__verdict', 'aria-live': 'polite', text: verdictText(result, day) }),
    el('div', {}, [
      el('p', { class: 'eyebrow', text: 'Daily wins' }),
      el('div', { class: 'daily__streaks' }, state.profiles.map((p) => {
        const s = streaks[p.id] ?? { streak: 0, total: 0 };
        return el('div', { class: 'daily-streak' }, [
          avatar(p),
          el('div', { class: 'daily-streak__who' }, [
            el('span', { class: 'daily-streak__name', text: p.name }),
            el('span', { class: 'daily-streak__total', text: `${s.total} day${s.total === 1 ? '' : 's'} won` }),
          ]),
          streakMark(s.streak, { small: true, unit: s.streak === 1 ? 'day in a row' : 'days in a row' }),
        ]);
      })),
    ]),
  );
}

/* ---------------------------------------------------------- match lists -- */

function lastMover(match) {
  return match.move_count % 2 === 1 ? match.player_one : match.player_two;
}

function matchOutcome(match) {
  const me = state.profile.id;
  if (match.status === 'draw') return 'Draw';
  if (match.status === 'resigned') return match.winner === me ? `${nameOf(opponentOf(match, me))} resigned — you won` : 'You resigned';
  return match.winner === me ? 'You won' : `${nameOf(match.winner)} won`;
}

function matchRow(match) {
  const me = state.profile.id;
  const g = GAMES[match.game];
  const other = profileById(opponentOf(match, me));
  const active = match.status === 'active';
  const mine = active && match.turn === me;

  let meta;
  if (mine) meta = match.move_count ? `Your move · ${other?.name ?? 'They'} played ${relativeTime(match.updated_at)}` : 'Your move · you go first';
  else if (active) meta = `Waiting for ${other?.name ?? 'them'} · ${relativeTime(match.updated_at)}`;
  else meta = `${matchOutcome(match)} · ${formatDate((match.finished_at ?? match.updated_at).slice(0, 10), { day: 'numeric', month: 'short' })}`;

  return el('div', { class: `match-row${mine ? ' match-row--mine' : ''}` }, [
    el('span', { class: 'match-row__icon', 'aria-hidden': 'true', text: g.icon }),
    el('div', { class: 'match-row__text' }, [
      el('span', { class: 'match-row__title', text: `${g.title} vs ${other?.name ?? 'a removed profile'}` }),
      el('span', { class: 'match-row__meta', text: meta }),
    ]),
    el('button', {
      class: `btn btn--sm ${mine ? 'btn--primary' : 'btn--secondary'}`,
      type: 'button',
      text: mine ? 'Play' : 'View',
      'aria-label': `${mine ? 'Play' : 'View'} ${g.title} vs ${other?.name ?? 'them'}`,
      dataset: { focusKey: `match:${match.id}` },
      onclick: () => openMatch(match),
    }),
  ]);
}

function renderMatches() {
  const me = state.profile.id;
  const active = state.matches
    .filter((m) => m.status === 'active')
    .sort((a, b) => Number(b.turn === me) - Number(a.turn === me) || b.updated_at.localeCompare(a.updated_at));
  const finished = state.matches.filter((m) => m.status !== 'active').slice(0, 40);

  clear(refs.matches);
  if (!active.length) {
    refs.matches.append(state.others.length
      ? emptyState({
          title: 'No games going',
          body: 'Moves save as you go, so you can play hours apart. You get a message when it’s your turn.',
          actionLabel: 'Start Connect 4',
          onAction: () => startNewMatch('connect4'),
        })
      : emptyState({
          title: 'No one to play yet',
          body: 'Two-player games need a second profile.',
          actionLabel: 'Add a profile',
          onAction: () => goTo(PICKER_PAGE),
        }));
  } else {
    refs.matches.append(el('div', { class: 'match-list' }, active.map(matchRow)));
  }

  refs.historyCount.textContent = String(finished.length);
  refs.historyWrap.hidden = !finished.length;
  clear(refs.history).append(el('div', { class: 'match-list' }, finished.map(matchRow)));
}

function renderAll() {
  renderGrid();
  renderDaily();
  renderMatches();
}

function renderLoading() {
  clear(refs.grid).append(...GAME_ORDER.map(() => el('div', { class: 'skeleton', style: 'height: 300px; border-radius: var(--radius-lg)', 'aria-hidden': 'true' })));
  clear(refs.daily).append(skeletonList(2, 'skeleton--card'));
  clear(refs.matches).append(skeletonList(2, 'skeleton--text'));
  refs.historyWrap.hidden = true;
}

function renderFailure(error) {
  const setup = isMissingTable(error);
  clear(refs.grid).append(el('div', { class: 'card', style: 'grid-column: 1 / -1' }, emptyState(setup
    ? {
        title: 'Games need one database step',
        body: 'Run sql/2026-11-games.sql in the Supabase SQL editor, then reload this page.',
        actionLabel: 'Reload',
        onAction: () => window.location.reload(),
      }
    : {
        title: 'Couldn’t load the games',
        body: error.message,
        actionLabel: 'Try again',
        onAction: () => window.location.reload(),
      })));
  refs.daily.hidden = true;
  refs.matches.closest('.card').hidden = true;
}

async function loadAll() {
  const me = state.profile.id;
  state.profiles = await listProfiles();
  state.others = state.profiles.filter((p) => p.id !== me);
  const [bests, daily, matches, keep] = await Promise.all([
    fetchBests(state.profiles),
    fetchDailyRows(),
    fetchMatches(me),
    fetchKeepSummary(me).catch((error) => { toast(error.message, { type: 'error' }); return null; }),
  ]);
  state.keep = keep;
  state.bests = bests;
  state.daily = daily;
  state.matches = matches;
  state.ready = true;
}

/** After a game closes: everything it might have changed, re-read. */
async function refreshPage() {
  try {
    await loadAll();
    renderAll();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
  refreshTurnDot();
}

/* Matches change while you're on the page — the other player moves. */
let pollFailed = false;
async function pollMatches() {
  if (!state.ready || activeStage || document.visibilityState !== 'visible') return;
  try {
    const fresh = await fetchMatches(state.profile.id);
    const sig = (list) => list.map((m) => `${m.id}:${m.move_count}:${m.status}`).join('|');
    if (sig(fresh) !== sig(state.matches)) {
      state.matches = fresh;
      renderGrid();
      renderMatches();
    }
    pollFailed = false;
  } catch (error) {
    if (!pollFailed) toast(error.message, { type: 'error' });
    pollFailed = true;
  }
}

function replaceMatch(match) {
  const i = state.matches.findIndex((m) => m.id === match.id);
  if (i >= 0) state.matches[i] = match;
  else state.matches.unshift(match);
}

/** One other profile: them. More than one: ask. */
function pickOpponent(title) {
  if (state.others.length === 1) return Promise.resolve(state.others[0]);
  return new Promise((resolve) => {
    let chosen = null;
    const dialog = el('dialog', { class: 'modal', 'aria-labelledby': 'pick-title' }, [
      el('div', { class: 'modal__head' }, [el('h2', { class: 'modal__title', id: 'pick-title', text: `Play ${title} with…` })]),
      el('div', { class: 'modal__body stack-sm' }, state.others.map((other) => el('button', {
        class: 'btn btn--secondary btn--lg btn--block',
        type: 'button',
        style: 'justify-content: flex-start',
        onclick: () => { chosen = other; dialog.close(); },
      }, [avatar(other), other.name]))),
      el('div', { class: 'modal__foot' }, [
        el('button', { class: 'btn btn--ghost', type: 'button', text: 'Cancel', onclick: () => dialog.close() }),
      ]),
    ]);
    dialog.addEventListener('close', () => { dialog.remove(); resolve(chosen); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

async function startNewMatch(game) {
  if (activeStage || !state.others.length) return;
  const other = await pickOpponent(GAMES[game].title);
  if (!other) return;
  try {
    const match = await insertMatch({
      game,
      player_one: state.profile.id,
      player_two: other.id,
      board: emptyBoard(game),
      moves: [],
      move_count: 0,
      turn: state.profile.id,
      status: 'active',
    });
    replaceMatch(match);
    renderGrid();
    renderMatches();
    openMatch(match);
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

/* ----------------------------------------------------------------- stage -- */

const ICON = {
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5v14M15 5v14"/></svg>',
  soundOn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
  soundOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10z"/><path d="M17 9.5l5 5M22 9.5l-5 5"/></svg>',
  wind: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M14 7l5 5-5 5"/></svg>',
};

const GAME_CONFETTI = ['--game-gold', '--game-fish-3', '--game-fish-4', '--game-fish-5', '--accent'];

/**
 * A full-screen layer over the page. Not a <dialog>: a modal dialog sits in
 * the top layer, above the toasts, and a failed save mid-game has to be
 * seen. So the stage is a fixed layer between the modals and the toasts,
 * and everything else on the page is made inert while it's up.
 */
function openStage({ variant, label }) {
  const root = el('div', {
    class: `game-stage game-stage--${variant}`,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': label,
  });
  const play = el('div', { class: 'game-stage__play' });
  const safe = el('div', { class: 'game-stage__safe', 'aria-hidden': 'true' });
  root.append(play, safe);

  const returnFocus = document.activeElement;
  // The page re-renders when a game closes, so the button that opened it is
  // replaced. Its focus key finds the new one.
  const focusKey = returnFocus?.dataset?.focusKey ?? returnFocus?.closest?.('[data-focus-key]')?.dataset.focusKey;
  const inerted = [];
  for (const child of document.body.children) {
    if (child.classList.contains('toast-region') || child.inert) continue;
    child.inert = true;
    inerted.push(child);
  }
  document.body.append(root);
  document.documentElement.classList.add('is-playing');

  const handlers = { onEscape: null, onHide: null, onClose: null, onKey: null };
  let closed = false;

  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (handlers.onEscape) handlers.onEscape();
      else stage.close();
      return;
    }
    if (handlers.onKey?.(event)) event.preventDefault();
  };
  const onHidden = () => { if (document.visibilityState === 'hidden') handlers.onHide?.(); };
  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', handlers.onHideProxy = () => handlers.onHide?.());

  const stage = {
    root,
    play,
    handlers,
    safeBottom: () => safe.offsetHeight,
    close() {
      if (closed) return;
      closed = true;
      handlers.onClose?.();
      document.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', handlers.onHideProxy);
      root.dataset.leaving = 'true';
      const done = () => root.remove();
      root.addEventListener('animationend', done, { once: true });
      setTimeout(done, 400);
      for (const node of inerted) node.inert = false;
      document.documentElement.classList.remove('is-playing');
      activeStage = null;
      activeScene = null;
      returnFocus?.focus?.({ preventScroll: true });
      refreshPage().then(() => {
        const again = focusKey && document.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`);
        again?.focus({ preventScroll: true });
      });
    },
  };
  activeStage = stage;
  return stage;
}

function chip(icon, label, onClick, extra = '') {
  const button = el('button', {
    class: `game-chip game-chip--icon ${extra}`.trim(),
    type: 'button',
    'aria-label': label,
    title: label,
    onclick: onClick,
  });
  button.innerHTML = icon;
  return button;
}

function soundChip() {
  const button = chip('', 'Sound', () => {
    sound.set(!sound.on);
    paint();
    if (sound.on) sound.play('place');
  });
  function paint() {
    button.innerHTML = sound.on ? ICON.soundOn : ICON.soundOff;
    button.setAttribute('aria-pressed', String(sound.on));
    const label = sound.on ? 'Sound is on — turn it off' : 'Sound is off — turn it on';
    button.setAttribute('aria-label', label);
    button.title = label;
  }
  paint();
  return button;
}

/** One layer of instructions, pause or results over the scene. */
function showOverlay(stage, children) {
  const node = el('div', { class: 'game-overlay' }, el('div', { class: 'game-panel', role: 'group' }, children));
  stage.root.append(node);
  requestAnimationFrame(() => node.querySelector('.btn--primary')?.focus({ preventScroll: true }));
  return node;
}

/**
 * The bar across the top of a solo game. Every setter ignores a value it is
 * already showing, so the game can call them every physics step for free.
 */
function buildHud(stage, { key, daily, onClose, onPause }) {
  const value = el('span', { class: 'game-hud__value', text: '0' });
  const label = el('span', { class: 'game-hud__label', text: daily ? 'Daily round' : 'Score' });
  const meta = el('span', { class: 'game-chip num' });
  const combo = el('span', { class: 'game-chip game-chip--small game-chip--gold game-combo', hidden: true });
  const sub = el('div', { class: 'game-hud__sub' });
  const live = el('span', { class: 'sr-only', 'aria-live': 'polite' });

  let bar = null;
  let arrows = null;
  let wind = null;
  if (key === 'fishing') {
    bar = el('div', { class: 'game-timebar', 'aria-hidden': 'true' }, el('span'));
    sub.append(el('div', { style: 'flex: 1' }, bar), combo);
  } else {
    arrows = el('span', { class: 'game-arrows', 'aria-hidden': 'true' });
    wind = el('span', { class: 'game-chip game-chip--small game-wind' });
    sub.append(arrows, wind, el('span', { class: 'spacer' }), combo);
  }

  const hud = el('div', { class: 'game-hud' }, [
    el('div', { class: 'game-hud__row' }, [
      chip(ICON.close, 'Close game', onClose),
      soundChip(),
      el('div', { class: 'game-hud__score' }, [label, value]),
      meta,
      chip(ICON.pause, 'Pause', onPause),
    ]),
    sub,
    live,
  ]);
  stage.root.append(hud);

  const shown = {};
  const changed = (k, v) => {
    if (shown[k] === v) return false;
    shown[k] = v;
    return true;
  };

  return {
    setDaily(on) { label.textContent = on ? 'Daily round' : 'Score'; },
    setScore(score) {
      const before = shown.score ?? 0;
      if (!changed('score', score)) return;
      value.textContent = formatScore(score);
      const attr = score < before ? 'drop' : 'bump';
      delete value.dataset.bump;
      delete value.dataset.drop;
      void value.offsetWidth;  // restart the pop
      value.dataset[attr] = '';
    },
    setTime(left, total) {
      const whole = Math.ceil(left);
      if (changed('time', whole)) meta.textContent = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
      const fraction = Math.round(clamp(left / total, 0, 1) * 400) / 400;
      if (changed('bar', fraction)) {
        bar.firstChild.style.transform = `scaleX(${fraction})`;
        bar.toggleAttribute('data-low', left <= 10);
      }
    },
    setArrows(left, total) {
      if (!changed('arrows', left)) return;
      if (arrows.childElementCount !== total) {
        clear(arrows).append(...Array.from({ length: total }, () => el('i')));
      }
      [...arrows.children].forEach((tick, i) => tick.toggleAttribute('data-used', i >= left));
      meta.textContent = `${left} left`;
      meta.setAttribute('aria-label', `${left} arrow${left === 1 ? '' : 's'} left`);
    },
    setWind(level) {
      if (!changed('wind', level)) return;
      const strength = Math.abs(level);
      wind.innerHTML = strength ? ICON.wind : '';
      wind.append(document.createTextNode(strength ? ` Wind ${strength}` : 'No wind'));
      wind.querySelector('svg')?.style.setProperty('transform', level < 0 ? 'scaleX(-1)' : 'none');
      wind.setAttribute('aria-label', strength ? `Wind ${strength} of 5, blowing ${level < 0 ? 'left' : 'right'}` : 'No wind');
    },
    setCombo(mult) {
      const text = mult > 1 ? `Combo ×${mult % 1 ? mult.toFixed(2).replace(/0$/, '') : mult}` : '';
      if (!changed('combo', text)) return;
      combo.hidden = !text;
      if (text) {
        combo.textContent = text;
        combo.style.animation = 'none';
        void combo.offsetWidth;
        combo.style.animation = '';
      }
    },
    announce(text) { live.textContent = text; },
    reset() { for (const k of Object.keys(shown)) delete shown[k]; },
  };
}

/* ---------------------------------------------------------------- scene -- */

let activeScene = null;

/**
 * Canvas, loop and input for one solo game.
 *
 * - Sharp on any screen: the backing store is the CSS box × devicePixelRatio.
 * - One fixed world, fitted inside the box and sat on the bottom edge, above
 *   the home bar; the scene itself still paints edge to edge.
 * - Physics runs in fixed 1/120 s steps from an accumulator, so a 60 Hz and
 *   a 120 Hz iPhone play the same round. Paused means the loop is off.
 */
function createScene(stage, firstGame) {
  let game = firstGame;
  const canvas = el('canvas', { class: 'game-canvas', tabindex: '0', role: 'img', 'aria-label': game.label });
  stage.play.append(canvas);
  const ctx = canvas.getContext('2d');

  const view = {
    scale: 1, ox: 0, oy: 0, dpr: 1, cssW: 1, cssH: 1,
    left: 0, top: 0, right: WORLD.w, bottom: WORLD.h,
    world(c, sx = 0, sy = 0) {
      const k = this.dpr * this.scale;
      c.setTransform(k, 0, 0, k, this.dpr * (this.ox + sx * this.scale), this.dpr * (this.oy + sy * this.scale));
    },
    screen(c) { c.setTransform(1, 0, 0, 1, 0, 0); },
  };

  function resize() {
    // Layout size, not getBoundingClientRect: the stage opens with a scale
    // transform, and measuring mid-entrance would size the canvas 3% small.
    const rect = { width: stage.play.clientWidth, height: stage.play.clientHeight };
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const safe = stage.safeBottom();
    view.dpr = dpr;
    view.cssW = rect.width;
    view.cssH = rect.height;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    view.scale = Math.min(rect.width / WORLD.w, (rect.height - safe) / WORLD.h);
    view.ox = (rect.width - WORLD.w * view.scale) / 2;
    view.oy = rect.height - safe - WORLD.h * view.scale;
    // A phone taller than the world has height to spare. By default it goes
    // to the top (more sky over the meadow). A game with `anchorTop` pins that
    // world line just under the HUD instead, and the spare goes to the bottom.
    if (game.anchorTop !== undefined) {
      const hud = stage.root.querySelector('.game-hud')?.offsetHeight ?? 0;
      view.oy = Math.min(view.oy, hud - game.anchorTop * view.scale);
    }
    view.left = -view.ox / view.scale;
    view.top = -view.oy / view.scale;
    view.right = (rect.width - view.ox) / view.scale;
    view.bottom = (rect.height - view.oy) / view.scale;
    game.layout?.(view);
    draw();
  }

  function draw() { game.draw(ctx, view); }

  let raf = 0;
  let last = 0;
  let acc = 0;
  let awake = false;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    acc += dt;
    // A long stall (a dropped frame burst) is capped above, so this can't spiral.
    while (acc >= STEP) {
      game.update(STEP);
      acc -= STEP;
    }
    draw();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(stage.play);

  /* One pointer at a time: a second finger never steals the aim. */
  let pointerId = null;
  const toWorld = (event) => {
    const rect = canvas.getBoundingClientRect();
    // rect.width / cssW undoes any transform still running on the stage.
    const k = rect.width / view.cssW || 1;
    return {
      x: ((event.clientX - rect.left) / k - view.ox) / view.scale,
      y: ((event.clientY - rect.top) / k - view.oy) / view.scale,
    };
  };
  canvas.addEventListener('pointerdown', (event) => {
    if (!awake || pointerId !== null) return;
    event.preventDefault();
    pointerId = event.pointerId;
    try { canvas.setPointerCapture(event.pointerId); } catch { /* already released */ }
    sound.wake();
    game.pointerDown?.(toWorld(event));
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointerId) return;
    game.pointerMove?.(toWorld(event));
  });
  canvas.addEventListener('pointerup', (event) => {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    game.pointerUp?.(toWorld(event));
  });
  const cancel = (event) => {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    game.pointerCancel?.();
  };
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('lostpointercapture', cancel);
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  const scene = {
    canvas,
    start() {
      if (awake) return;
      awake = true;
      last = performance.now();
      acc = 0;
      raf = requestAnimationFrame(frame);
    },
    pause() {
      awake = false;
      cancelAnimationFrame(raf);
      raf = 0;
      if (pointerId !== null) { pointerId = null; game.pointerCancel?.(); }
    },
    setGame(next) {
      game = next;
      canvas.setAttribute('aria-label', game.label);
      game.layout?.(view);
      draw();
    },
    repaint() {
      game.setPalette?.(readPalette());
      game.layout?.(view);
      draw();
    },
    focus() { canvas.focus({ preventScroll: true }); },
    destroy() {
      scene.pause();
      observer.disconnect();
    },
  };
  activeScene = scene;
  resize();
  return scene;
}

/** A theme flip mid-game repaints the scene in the new colours. */
function watchTheme() {
  const repaint = () => {
    activeScene?.repaint();
    document.querySelectorAll('.keep-card__art').forEach(paintKeepArt);
  };
  new MutationObserver(repaint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', repaint);
}

/* ----------------------------------------------------------- solo rounds -- */

const SOLO_TIPS = {
  fishing: {
    how: 'Tap where to throw, or drag to aim and let go. The spear comes back on its line before you can throw again. Catches in a row build a combo.',
    tips: [['🐠 Big and slow', '10'], ['🐟 Striped', '25'], ['💨 Small and quick', '50'], ['✨ Golden, rare', '150'], ['🐡 Pufferfish — leave it', '−40']],
  },
  archery: {
    how: 'Drag back from anywhere to draw the bow, aim, and let go. Pull further for more power, and watch the wind. Hits in a row build a streak bonus.',
    tips: [['🎯 Outer ring', '10'], ['🎯 Bullseye', '50'], ['🎈 Balloon (the arrow flies on)', '15'], ['🌟 Gold balloon', '60']],
  },
};

function playSolo(key, { daily: startDaily = false } = {}) {
  if (activeStage) return;
  const me = state.profile;
  const date = todayISO();
  const g = GAMES[key];
  let daily = startDaily;
  let phase = 'ready';   // ready → play ⇄ paused → over
  let dailyRow = null;
  let layer = null;

  const stage = openStage({ variant: key, label: daily ? `${g.title}, today’s round` : g.title });
  const hud = buildHud(stage, {
    key,
    daily,
    onClose: () => requestClose(),
    onPause: () => pause(),
  });

  const factory = key === 'fishing' ? createFishing : createArchery;
  const make = (seed) => factory({ seed, palette: readPalette(), hud, reduced: prefersReducedMotion(), onEnd: finish });
  let game = make(daily ? dailySeed(key, date) : randomSeed());
  const scene = createScene(stage, game);
  scene.start();

  stage.handlers.onEscape = () => {
    if (phase === 'play') pause();
    else if (phase === 'paused') resume();
    else stage.close();
  };
  stage.handlers.onHide = () => pause();
  stage.handlers.onClose = () => scene.destroy();
  stage.handlers.onKey = (event) => phase === 'play' && Boolean(game.key?.(event));

  const setLayer = (children) => {
    layer?.remove();
    layer = children ? showOverlay(stage, children) : null;
  };

  function requestClose() {
    if (phase === 'play') pause();
    else if (phase === 'paused' && daily) game.forceEnd();
    else stage.close();
  }

  function showReady() {
    const { how, tips } = SOLO_TIPS[key];
    const startButton = el('button', {
      class: 'btn btn--primary btn--lg',
      type: 'button',
      text: daily ? 'Start today’s round' : 'Start',
      onclick: () => begin(startButton),
    });
    setLayer([
      el('span', { class: 'game-panel__icon', 'aria-hidden': 'true', text: g.icon }),
      el('h2', { class: 'game-panel__title', text: daily ? `Today’s ${g.title.toLowerCase()}` : g.title }),
      el('p', { class: 'game-panel__body', text: how }),
      el('ul', { class: 'game-panel__tips' }, tips.map(([tip, points]) => el('li', {}, [tip, el('b', { text: points })]))),
      daily
        ? el('p', { class: 'game-panel__body', text: 'One try, the same round for everyone. Leaving early keeps the score you have.' })
        : null,
      el('div', { class: 'game-panel__actions' }, [
        startButton,
        el('button', { class: 'btn btn--ghost', type: 'button', text: 'Not now', onclick: () => stage.close() }),
      ]),
    ]);
  }

  async function begin(button) {
    if (daily && !dailyRow) {
      setBusy(button, true, 'Starting…');
      try {
        dailyRow = await claimDailyTry(me.id, key, date);
      } catch (error) {
        setBusy(button, false);
        toast(error.message, { type: error.code === '23505' ? 'info' : 'error' });
        if (error.code === '23505') stage.close();
        return;
      }
    }
    setLayer(null);
    phase = 'play';
    game.begin();
    sound.play('start');
    scene.focus();
  }

  function pause() {
    if (phase !== 'play') return;
    phase = 'paused';
    scene.pause();
    // Progress is kept as it goes, so a phone that dies on pause still
    // counts what was scored.
    if (daily && dailyRow) {
      saveDailyScore(dailyRow.id, game.score, false).catch((error) => toast(error.message, { type: 'error' }));
    }
    setLayer([
      el('span', { class: 'game-panel__icon', 'aria-hidden': 'true', text: '⏸️' }),
      el('h2', { class: 'game-panel__title', text: 'Paused' }),
      el('p', {
        class: 'game-panel__body',
        text: daily ? 'Today’s round is on hold. Ending it now keeps your score so far.' : 'The fish will wait.',
      }),
      el('div', { class: 'game-panel__actions' }, [
        el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: 'Resume', onclick: resume }),
        el('button', { class: 'btn btn--secondary', type: 'button', text: 'End round and save', onclick: () => game.forceEnd() }),
        daily ? null : el('button', { class: 'btn btn--ghost', type: 'button', text: 'Quit without saving', onclick: () => stage.close() }),
      ]),
    ]);
  }

  function resume() {
    if (phase !== 'paused') return;
    setLayer(null);
    phase = 'play';
    scene.start();
    scene.focus();
  }

  async function finish(score) {
    if (phase === 'over') return;
    phase = 'over';
    scene.start();  // the reef keeps moving behind the results

    const previous = state.bests[key][me.id] ?? null;
    let saved = false;
    try {
      if (daily) await saveDailyScore(dailyRow.id, score, true);
      else await saveFreeScore(me.id, key, score);
      saved = true;
    } catch (error) {
      toast(error.message, { type: 'error' });
    }
    if (saved && (previous === null || score > previous)) state.bests[key][me.id] = score;
    if (daily && dailyRow && saved) {
      state.daily = state.daily.filter((r) => r.id !== dailyRow.id);
      state.daily.push({ ...dailyRow, score, finished_at: new Date().toISOString() });
    }

    const newBest = saved && previous !== null && score > previous;
    const firstScore = saved && previous === null && score > 0;
    const todays = groupDaily(state.daily).get(date)?.[key] ?? {};
    const rivals = state.others
      .map((o) => ({ profile: o, value: daily ? (todays[o.id] && roundSettled(todays[o.id]) ? todays[o.id].score : null) : state.bests[key][o.id] ?? null }))
      .filter((r) => r.value !== null);
    const beatsAll = rivals.length > 0 && rivals.every((r) => score > r.value);

    let record = null;
    if (newBest) record = `New best — up from ${formatScore(previous)}`;
    else if (firstScore) record = 'Your first score on the board';
    if (beatsAll && saved) {
      const names = rivals.map((r) => r.profile.name).join(' and ');
      record = record
        ? `${record} · ahead of ${names}`
        : daily ? `You beat ${names} today` : `Higher than ${names}’s best`;
    }
    const celebrate = newBest || firstScore || (beatsAll && saved);
    if (saved) {
      tellSolo({
        me, key, score, daily, date, previous, others: state.others,
        bests: Object.fromEntries(state.others.map((o) => [o.id, state.bests[key][o.id] ?? null])), todays,
      }).catch((error) => toast(error.message, { type: 'error' }));
    }

    const scoreNode = el('span', { class: 'game-panel__score', text: '0' });
    const compare = el('div', { class: 'game-panel__compare', role: 'list', 'aria-label': daily ? 'Today’s scores' : 'Best scores' }, [
      el('p', { class: 'eyebrow', text: daily ? 'Today' : 'Best scores' }),
      ...state.profiles.map((p) => {
        const value = p.id === me.id
          ? (daily ? score : state.bests[key][p.id])
          : rivals.find((r) => r.profile.id === p.id)?.value ?? null;
        return value === null || value === undefined
          ? scoreLine(p, daily ? 'Not played yet' : 'No score yet', { none: true })
          : scoreLine(p, formatScore(value));
      }),
    ]);

    setLayer([
      el('span', { class: 'game-panel__icon', 'aria-hidden': 'true', text: celebrate ? '🏆' : g.icon }),
      el('h2', {
        class: 'game-panel__title',
        text: newBest ? 'New best!' : daily ? 'Today’s try is in' : score > 0 ? 'Round over' : 'Nothing caught this time',
      }),
      scoreNode,
      record ? el('span', { class: 'game-panel__record', text: record }) : null,
      compare,
      el('div', { class: 'game-panel__actions' }, daily
        ? [
            el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: 'Done', onclick: () => stage.close() }),
            el('button', { class: 'btn btn--secondary', type: 'button', text: 'Play a free round', onclick: () => restart() }),
          ]
        : [
            el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: 'Play again', onclick: () => restart() }),
            el('button', { class: 'btn btn--secondary', type: 'button', text: 'Done', onclick: () => stage.close() }),
          ]),
    ]);
    countUp(scoreNode, score, { duration: 900, format: formatScore });
    hud.announce(`Round over. ${formatScore(score)} points.${record ? ` ${record}.` : ''}`);
    if (celebrate) {
      fireConfetti({ host: stage.root, colours: GAME_CONFETTI, count: 60 });
      sound.play('win');
    }
  }

  function restart() {
    daily = false;
    dailyRow = null;
    hud.reset();
    hud.setDaily(false);
    stage.root.setAttribute('aria-label', g.title);
    game = make(randomSeed());
    scene.setGame(game);
    setLayer(null);
    phase = 'play';
    game.begin();
    sound.play('start');
    scene.focus();
  }

  showReady();
}

/* ----------------------------------------------------- shared canvas fx -- */

/**
 * Particles, rings and floating score text, shared by both scenes. Purely
 * decorative, so they use Math.random — the daily round's seed never feeds
 * them, and two phones can splash differently without playing differently.
 */
function createFx() {
  const parts = [];
  const rings = [];
  const texts = [];
  return {
    burst(x, y, { count = 12, color, speed = 160, size = [2, 5], life = 0.6, gravity = 0, kind = 'dot', up = 0 }) {
      for (let i = 0; i < count; i += 1) {
        const a = Math.random() * TAU;
        const s = speed * (0.35 + Math.random() * 0.65);
        parts.push({
          x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - up,
          r: lerp(size[0], size[1], Math.random()),
          life, max: life, color, gravity, kind, spin: Math.random() * TAU,
        });
      }
    },
    ring(x, y, { max = 40, life = 0.6, color, flat = 1, width = 2 }) {
      rings.push({ x, y, max, life, total: life, color, flat, width });
    },
    text(x, y, value, { color, size = 22, life = 0.9 }) {
      texts.push({ x, y, value, color, size, life, total: life });
    },
    update(dt) {
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0) { parts.splice(i, 1); continue; }
        p.vy += p.gravity * dt;
        p.vx *= 1 - 2 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.spin += dt * 8;
      }
      for (let i = rings.length - 1; i >= 0; i -= 1) {
        rings[i].life -= dt;
        if (rings[i].life <= 0) rings.splice(i, 1);
      }
      for (let i = texts.length - 1; i >= 0; i -= 1) {
        texts[i].life -= dt;
        if (texts[i].life <= 0) texts.splice(i, 1);
      }
    },
    draw(ctx, P) {
      for (const p of parts) {
        const a = clamp(p.life / p.max, 0, 1);
        ctx.fillStyle = rgba(p.color, a);
        if (p.kind === 'bubble') {
          ctx.strokeStyle = rgba(p.color, a);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, TAU);
          ctx.stroke();
        } else if (p.kind === 'confetti') {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.spin);
          ctx.fillRect(-p.r, -p.r * 0.5, p.r * 2, p.r);
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * (0.5 + a * 0.5), 0, TAU);
          ctx.fill();
        }
      }
      for (const r of rings) {
        const t = 1 - r.life / r.total;
        const ease = 1 - (1 - t) ** 3;
        ctx.strokeStyle = rgba(r.color, (1 - t) * 0.8);
        ctx.lineWidth = r.width;
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, Math.max(0.1, r.max * ease), Math.max(0.1, r.max * ease * r.flat), 0, 0, TAU);
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const t of texts) {
        const k = 1 - t.life / t.total;
        const rise = 1 - (1 - k) ** 2;
        const pop = k < 0.15 ? 0.7 + (k / 0.15) * 0.4 : 1.1 - Math.min(0.1, (k - 0.15));
        ctx.save();
        ctx.translate(t.x, t.y - rise * 44);
        ctx.scale(pop, pop);
        ctx.font = `800 ${t.size}px ${P.font}`;
        ctx.lineWidth = 4;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = rgba(P.ink, 0.55 * (1 - k));
        ctx.strokeText(t.value, 0, 0);
        ctx.fillStyle = rgba(t.color, 1 - k * k);
        ctx.fillText(t.value, 0, 0);
        ctx.restore();
      }
    },
  };
}

/** Overlapping ellipses filled as one shape (clouds). Each starts its own
    subpath; without the moveTo, canvas joins them with stray spikes. */
function blob(c, ellipses) {
  c.beginPath();
  for (const [x, y, rx, ry] of ellipses) {
    c.moveTo(x + rx, y);
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
  }
  c.fill();
}

/** Combo multiplier: ×1, ×1.5, ×2 … capped. */
const comboMultiplier = (count, step, cap) => Math.min(1 + step * Math.max(0, count - 1), cap);

/* ========================================================= spear fishing == */

const ROUND_SECONDS = 60;
const SURFACE = 96;
const PIVOT = { x: 212, y: 630 };        // the diver's shoulder, where the gun turns
const SPEAR_LEN = 54;
const SPEAR_SPEED = 820;
const sandY = (x) => 650 + Math.sin(x * 0.021) * 7 + Math.sin(x * 0.057 + 1) * 3;

/**
 * The fish. Big ones are slow, barely notice the spear and pay little; small
 * ones are quick, jumpy and pay more; gold is all of that again. `notice` is
 * how close the spear gets before they react, `react` how long they take to,
 * `burst` how hard they dart.
 */
const FISH = {
  big:    { len: 82, h: 42, speed: [36, 52], points: 10, notice: 64, react: 0.18, burst: 110, colors: ['fish2', 'fish5'], lane: [330, 590] },
  medium: { len: 52, h: 26, speed: [72, 98], points: 25, notice: 90, react: 0.12, burst: 190, colors: ['fish1'], lane: [200, 570] },
  small:  { len: 30, h: 14, speed: [135, 178], points: 50, notice: 112, react: 0.09, burst: 260, colors: ['fish4', 'fish3'], lane: [160, 560] },
  gold:   { len: 38, h: 19, speed: [160, 195], points: 150, notice: 140, react: 0.06, burst: 320, colors: ['gold'], lane: [150, 420] },
  puffer: { len: 36, h: 36, speed: [30, 44], points: -40, notice: 80, react: 0.1, burst: 50, colors: ['puffer'], lane: [230, 580] },
};

/**
 * Every fish of a round, decided before it starts: when it enters, from which
 * side, at what depth and speed. Same seed, same list — that is the whole
 * daily challenge. The rng is consumed in a fixed order, independent of what
 * the player does.
 */
export function fishSchedule(rng) {
  const events = [];
  let t = 0.3;
  let golds = 0;
  while (t < ROUND_SECONDS - 1.5) {
    const r = rng();
    let type = r < 0.25 ? 'big' : r < 0.55 ? 'medium' : r < 0.82 ? 'small' : r < 0.95 ? 'puffer' : 'gold';
    if (type === 'gold' && golds >= 3) type = 'small';
    if (type === 'gold') golds += 1;
    const spec = FISH[type];
    const dir = rng() < 0.5 ? 1 : -1;
    const y = lerp(spec.lane[0], spec.lane[1], rng());
    // The reef gets busier as the clock runs down.
    const speed = lerp(spec.speed[0], spec.speed[1], rng()) * (1 + 0.3 * (t / ROUND_SECONDS));
    const color = spec.colors[Math.floor(rng() * spec.colors.length)];
    const phase = rng() * TAU;
    const wobble = 3 + rng() * 9;
    const wobbleF = 1 + rng() * 1.4;
    const school = type === 'small' && rng() < 0.22;
    events.push({ t, type, dir, y, speed, color, phase, wobble, wobbleF, school });
    t += 0.5 + rng() * 0.65;
  }
  return events;
}

function makeFish(e, i = 0) {
  const spec = FISH[e.type];
  const offset = i * (spec.len * 0.8);
  return {
    type: e.type, spec, color: e.color,
    x: e.dir > 0 ? -spec.len - offset : WORLD.w + spec.len + offset,
    baseY: e.y + (i ? (i % 2 ? -14 : 14) : 0), y: e.y,
    dir: e.dir, face: e.dir, speed: e.speed, boost: 1,
    fvx: 0, fvy: 0, react: null, cool: 0,
    phase: e.phase + i, wobble: e.wobble, wobbleF: e.wobbleF,
    age: 0, caught: false, inflate: 0, inflateT: 0,
  };
}

function hitFish(f, x, y) {
  if (f.type === 'puffer') {
    const r = f.spec.h * 0.5 * (1 + f.inflate * 0.6) + 2;
    return (x - f.x) ** 2 + (y - f.y) ** 2 <= r * r;
  }
  const dx = (x - f.x) / (f.spec.len * 0.48);
  const dy = (y - f.y) / (f.spec.h * 0.56);
  return dx * dx + dy * dy <= 1;
}

const KELP = [
  { x: 22, h: 190, w: 7 }, { x: 52, h: 120, w: 6 }, { x: 96, h: 80, w: 5 },
  { x: 318, h: 96, w: 5 }, { x: 352, h: 200, w: 7 }, { x: 384, h: 132, w: 6 },
];
const RAYS = [{ x: 60, w: 34 }, { x: 150, w: 26 }, { x: 250, w: 40 }, { x: 340, w: 28 }];

function createFishing({ seed, palette, hud, reduced, onEnd }) {
  let P = palette;
  const rng = mulberry32(seed);
  const schedule = fishSchedule(rng);
  const fish = [];
  const bubbles = [];
  const fx = createFx();

  let next = 0;
  let phase = 'idle';        // idle → play → over
  let t = 0;                 // round clock
  let clock = 0;             // ambient clock: kelp, waves, bubbles
  let score = 0;
  let combo = 0;
  let shake = 0;
  let lastTick = null;
  let decorTimer = 0;
  let diverBubbles = 1;
  let bg = null;

  const aim = { active: false, angle: -Math.PI / 2, keyboard: false };
  const spear = { state: 'ready', x: 0, y: 0, vx: 0, vy: 0, angle: -Math.PI / 2, t: 0, caught: null, scored: false, hold: 0 };

  hud.setScore(0);
  hud.setTime(ROUND_SECONDS, ROUND_SECONDS);
  hud.setCombo(1);

  /* --- aim & throw --- */

  function setAim(p) {
    let angle = Math.atan2(p.y - PIVOT.y, p.x - PIVOT.x);
    // Only upward: a tap below the diver throws flat in that direction.
    if (angle > 0) angle = p.x < PIVOT.x ? -Math.PI + 0.12 : -0.12;
    aim.angle = clamp(angle, -Math.PI + 0.12, -0.12);
  }

  function launch() {
    if (phase !== 'play' || spear.state !== 'ready') return;
    const dx = Math.cos(aim.angle);
    const dy = Math.sin(aim.angle);
    spear.x = PIVOT.x + dx * (6 + SPEAR_LEN);
    spear.y = PIVOT.y + dy * (6 + SPEAR_LEN);
    spear.vx = dx * SPEAR_SPEED;
    spear.vy = dy * SPEAR_SPEED;
    spear.angle = aim.angle;
    spear.state = 'fly';
    spear.t = 0;
    spear.caught = null;
    spear.scored = false;
    sound.play('throw');
    fx.burst(spear.x, spear.y, { count: 6, color: P.bubble, speed: 60, kind: 'bubble', size: [1.5, 3.5], life: 0.7, up: 30 });
  }

  function startReel() { spear.state = 'reel'; }

  function award(f) {
    if (f.type === 'puffer') {
      f.inflateT = 1.8;
      score = Math.max(0, score + f.spec.points);
      combo = 0;
      shake = reduced ? 0 : 0.32;
      fx.text(f.x, f.y - 22, `${f.spec.points}`.replace('-', '−'), { color: P.puffer, size: 24 });
      fx.burst(f.x, f.y, { count: 10, color: P.pufferSpot, speed: 120, size: [1.5, 3], life: 0.5 });
      sound.play('puffer');
      hud.setScore(score);
      hud.setCombo(1);
      hud.announce('Pufferfish. Minus 40.');
      startReel();
      return;
    }
    f.caught = true;
    spear.caught = f;
    spear.scored = true;
    combo += 1;
    const mult = comboMultiplier(combo, 0.5, 3);
    const gained = Math.round(f.spec.points * mult);
    score += gained;
    const gold = f.type === 'gold';
    fx.text(f.x, f.y - 18, mult > 1 ? `+${gained} ×${mult}` : `+${gained}`, { color: gold ? P.gold : P.white, size: gold ? 30 : 22 });
    fx.burst(f.x, f.y, { count: 14, color: P.bubble, speed: 150, kind: 'bubble', size: [2, 5], life: 0.8, up: 30 });
    fx.ring(f.x, f.y, { max: 32, color: P.white, life: 0.5 });
    fx.ring(f.x, f.y, { max: 54, color: P.bubble, life: 0.85, width: 1.5 });
    if (gold) fx.burst(f.x, f.y, { count: 18, color: P.gold, speed: 220, size: [1.5, 3.5], life: 0.9, kind: 'confetti' });
    sound.play(gold ? 'gold' : 'catch');
    hud.setScore(score);
    hud.setCombo(mult);
    startReel();
  }

  function startle(f) {
    const ax = f.x - spear.x;
    const ay = f.y - spear.y;
    const d = Math.hypot(ax, ay) || 1;
    f.fvx += (ax / d) * f.spec.burst;
    f.fvy += (ay / d) * f.spec.burst * 0.9;
    f.boost = Math.min(f.boost * 1.3, 2);
    if (Math.sign(ax) !== f.dir && Math.abs(ax / d) > 0.5) f.dir = Math.sign(ax);
    f.cool = 0.5;
    f.react = null;
    if (f.type === 'puffer') f.inflateT = 1.6;
  }

  /* --- update --- */

  function updateSpear(dt) {
    if (spear.state === 'fly') {
      const wet = spear.y > SURFACE;
      spear.vy += (wet ? 240 : 980) * dt;
      if (wet) {
        const drag = 1 - 0.3 * dt;
        spear.vx *= drag;
        spear.vy *= drag;
      }
      const px = spear.x;
      const py = spear.y;
      spear.x += spear.vx * dt;
      spear.y += spear.vy * dt;
      spear.angle = Math.atan2(spear.vy, spear.vx);
      spear.t += dt;

      if ((py > SURFACE) !== (spear.y > SURFACE)) {
        fx.ring(spear.x, SURFACE, { max: 34, flat: 0.28, color: P.white, life: 0.7 });
        fx.burst(spear.x, SURFACE, { count: 10, color: P.bubble, speed: 120, gravity: 520, up: 80, life: 0.6 });
        sound.play('splash');
      }
      if (wet && Math.random() < 0.35) {
        bubbles.push({ x: spear.x - Math.cos(spear.angle) * SPEAR_LEN, y: spear.y - Math.sin(spear.angle) * SPEAR_LEN, r: 1 + Math.random() * 1.8, vy: 30 + Math.random() * 20, ph: Math.random() * TAU });
      }

      const mx = (px + spear.x) / 2;
      const my = (py + spear.y) / 2;
      for (const f of fish) {
        if (f.caught) continue;
        if (hitFish(f, spear.x, spear.y) || hitFish(f, mx, my)) { award(f); return; }
      }
      if (spear.y >= sandY(spear.x) - 2) {
        spear.state = 'stuck';
        spear.hold = 0.22;
        fx.burst(spear.x, spear.y, { count: 10, color: P.sandShade, speed: 90, gravity: 200, up: 50, life: 0.6 });
        sound.play('ground');
      } else if (spear.x < -60 || spear.x > WORLD.w + 60 || spear.y < -260 || spear.t > 1.8) {
        startReel();
      }
    } else if (spear.state === 'stuck') {
      spear.hold -= dt;
      if (spear.hold <= 0) startReel();
    } else if (spear.state === 'reel') {
      const dx = PIVOT.x - spear.x;
      const dy = PIVOT.y - spear.y;
      const d = Math.hypot(dx, dy) || 1;
      const rest = 6 + SPEAR_LEN;
      const step = Math.min(d - rest, 980 * dt);
      spear.x += (dx / d) * step;
      spear.y += (dy / d) * step;
      spear.angle = Math.atan2(-dy, -dx);
      if (spear.caught) {
        spear.caught.x = spear.x;
        spear.caught.y = spear.y;
      }
      if (d - rest <= 1) {
        if (spear.caught) {
          const f = spear.caught;
          fx.burst(PIVOT.x, PIVOT.y - 20, { count: 8, color: P.bubble, speed: 70, kind: 'bubble', size: [1.5, 3], life: 0.6, up: 20 });
          fish.splice(fish.indexOf(f), 1);
          sound.play('reel');
        } else if (!spear.scored && combo) {
          combo = 0;
          hud.setCombo(1);
        }
        spear.state = 'ready';
        spear.caught = null;
      }
    }
  }

  function updateFish(dt) {
    for (let i = fish.length - 1; i >= 0; i -= 1) {
      const f = fish[i];
      f.age += dt;
      if (f.caught) continue;
      f.cool -= dt;
      if (spear.state === 'fly' && f.cool <= 0 && f.react === null) {
        const d = Math.hypot(f.x - spear.x, f.y - spear.y);
        if (d < f.spec.notice + f.spec.len * 0.4) f.react = f.spec.react;
      }
      if (f.react !== null) {
        f.react -= dt;
        if (f.react <= 0) startle(f);
      }
      const decay = Math.exp(-2.4 * dt);
      f.fvx *= decay;
      f.fvy *= decay;
      const vx = f.dir * f.speed * f.boost + f.fvx;
      f.x += vx * dt;
      f.baseY = clamp(f.baseY + f.fvy * dt, 140, 600);
      f.y = f.baseY + Math.sin(f.age * f.wobbleF + f.phase) * f.wobble;
      if (Math.abs(vx) > 4) f.face = Math.sign(vx);
      if (f.type === 'puffer') {
        f.inflateT -= dt;
        f.inflate += ((f.inflateT > 0 ? 1 : 0) - f.inflate) * Math.min(1, dt * 7);
      }
      if (f.x < -150 || f.x > WORLD.w + 150) fish.splice(i, 1);
    }
  }

  function updateAmbient(dt) {
    clock += dt;
    if (Math.random() < dt * 1.6) {
      const k = KELP[Math.floor(Math.random() * KELP.length)];
      const fromKelp = Math.random() < 0.5;
      const x = fromKelp ? k.x : Math.random() * WORLD.w;
      bubbles.push({ x, y: fromKelp ? 650 - k.h * Math.random() : sandY(x) - 2, r: 1 + Math.random() * 2.6, vy: 28 + Math.random() * 30, ph: Math.random() * TAU });
    }
    diverBubbles -= dt;
    if (diverBubbles <= 0) {
      diverBubbles = 1.4 + Math.random() * 0.8;
      for (let i = 0; i < 3; i += 1) {
        bubbles.push({ x: 200 + Math.random() * 6, y: 600 - i * 7, r: 1.4 + Math.random() * 2.2, vy: 40 + Math.random() * 18, ph: Math.random() * TAU });
      }
    }
    for (let i = bubbles.length - 1; i >= 0; i -= 1) {
      const b = bubbles[i];
      b.y -= b.vy * dt;
      b.x += Math.sin(clock * 3 + b.ph) * 12 * dt;
      if (b.y < SURFACE + 2) {
        if (Math.random() < 0.3) fx.ring(b.x, SURFACE + 1, { max: 10, flat: 0.3, color: P.white, life: 0.5, width: 1 });
        bubbles.splice(i, 1);
      }
    }
    // Behind the start and results panels the reef isn't empty.
    if (phase !== 'play') {
      decorTimer -= dt;
      if (decorTimer <= 0 && fish.length < 6) {
        decorTimer = 1.1 + Math.random() * 1.2;
        const types = ['big', 'medium', 'small', 'medium', 'puffer'];
        const type = types[Math.floor(Math.random() * types.length)];
        const spec = FISH[type];
        fish.push(makeFish({
          type, dir: Math.random() < 0.5 ? 1 : -1, y: lerp(spec.lane[0], spec.lane[1], Math.random()),
          speed: lerp(spec.speed[0], spec.speed[1], Math.random()),
          color: spec.colors[Math.floor(Math.random() * spec.colors.length)],
          phase: Math.random() * TAU, wobble: 3 + Math.random() * 8, wobbleF: 1 + Math.random(),
        }));
      }
    }
    shake = Math.max(0, shake - dt);
    fx.update(dt);
  }

  function update(dt) {
    updateAmbient(dt);
    if (phase === 'play') {
      t += dt;
      while (next < schedule.length && schedule[next].t <= t) {
        const e = schedule[next];
        next += 1;
        for (let i = 0; i < (e.school ? 3 : 1); i += 1) fish.push(makeFish(e, i));
      }
      const left = Math.max(0, ROUND_SECONDS - t);
      hud.setTime(left, ROUND_SECONDS);
      const whole = Math.ceil(left);
      if (left <= 5 && whole !== lastTick && whole > 0) { lastTick = whole; sound.play('tick'); }
      if (t >= ROUND_SECONDS) {
        phase = 'over';
        aim.active = false;
        onEnd(score);
      }
    }
    updateSpear(dt);
    updateFish(dt);
  }

  /* --- drawing --- */

  function buildBackground(view) {
    bg = document.createElement('canvas');
    bg.width = Math.round(view.cssW * view.dpr);
    bg.height = Math.round(view.cssH * view.dpr);
    const c = bg.getContext('2d');
    view.world(c);
    const L = view.left - 2;
    const R = view.right + 2;

    const water = c.createLinearGradient(0, SURFACE, 0, WORLD.h);
    water.addColorStop(0, rgba(P.waterTop));
    water.addColorStop(0.45, rgba(P.waterMid));
    water.addColorStop(1, rgba(P.waterDeep));
    c.fillStyle = water;
    c.fillRect(L, SURFACE - 6, R - L, view.bottom - SURFACE + 8);

    // Coral behind the sand line.
    c.lineCap = 'round';
    c.strokeStyle = rgba(P.coral);
    c.lineWidth = 6;
    for (const [x, s] of [[76, 1], [330, -1], [262, 1]]) {
      const base = sandY(x);
      c.beginPath();
      c.moveTo(x, base);
      c.quadraticCurveTo(x - 4 * s, base - 30, x + 2 * s, base - 52);
      c.moveTo(x, base - 18);
      c.quadraticCurveTo(x + 14 * s, base - 26, x + 18 * s, base - 42);
      c.moveTo(x - 1, base - 30);
      c.quadraticCurveTo(x - 16 * s, base - 38, x - 18 * s, base - 50);
      c.stroke();
    }

    const sand = c.createLinearGradient(0, 640, 0, view.bottom);
    sand.addColorStop(0, rgba(P.sand));
    sand.addColorStop(1, rgba(P.sandShade));
    c.fillStyle = sand;
    c.beginPath();
    c.moveTo(L, view.bottom + 2);
    for (let x = L; x <= R; x += 6) c.lineTo(x, sandY(x));
    c.lineTo(R, view.bottom + 2);
    c.closePath();
    c.fill();

    c.strokeStyle = rgba(P.sandShade, 0.55);
    c.lineWidth = 1.5;
    for (const [x, y, w] of [[40, 682, 26], [150, 690, 34], [240, 680, 22], [330, 694, 30], [110, 704, 20], [280, 708, 26]]) {
      c.beginPath();
      c.moveTo(x - w / 2, y);
      c.quadraticCurveTo(x, y - 4, x + w / 2, y);
      c.stroke();
    }

    for (const [x, y, r] of [[34, 664, 30], [366, 670, 36], [122, 678, 16], [296, 676, 19]]) {
      c.fillStyle = rgba(P.rock);
      c.beginPath();
      c.ellipse(x, y, r, r * 0.72, 0, Math.PI, 0);
      c.lineTo(x + r, y + 4);
      c.lineTo(x - r, y + 4);
      c.fill();
      c.fillStyle = rgba(P.white, 0.12);
      c.beginPath();
      c.ellipse(x - r * 0.25, y - r * 0.4, r * 0.4, r * 0.18, -0.3, 0, TAU);
      c.fill();
    }

    // A starfish, because a reef deserves one.
    c.fillStyle = rgba(P.goldDeep);
    c.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 4 : 10;
      c.lineTo(250 + Math.cos(a) * r, 686 + Math.sin(a) * r);
    }
    c.closePath();
    c.fill();
  }

  function drawSky(c, view) {
    const sky = c.createLinearGradient(0, view.top, 0, SURFACE);
    sky.addColorStop(0, rgba(P.skyTop));
    sky.addColorStop(1, rgba(P.skyBottom));
    c.fillStyle = sky;
    c.beginPath();
    c.moveTo(view.left - 2, view.top - 2);
    c.lineTo(view.right + 2, view.top - 2);
    const wave = (x) => SURFACE + Math.sin(x * 0.045 + clock * 1.8) * 2.4 + Math.sin(x * 0.11 - clock * 1.1) * 1.2;
    for (let x = view.right + 2; x >= view.left - 2; x -= 8) c.lineTo(x, wave(x));
    c.closePath();
    c.fill();

    c.fillStyle = rgba(P.cloud, 0.85);
    for (const [x, y, w] of [[70, SURFACE - 40, 30], [300, SURFACE - 58, 22]]) {
      blob(c, [[x, y, w, w * 0.32], [x + w * 0.45, y - w * 0.18, w * 0.5, w * 0.32]]);
    }

    c.strokeStyle = rgba(P.white, 0.75);
    c.lineWidth = 2;
    c.beginPath();
    for (let x = view.left - 2; x <= view.right + 2; x += 8) {
      if (x === view.left - 2) c.moveTo(x, wave(x));
      else c.lineTo(x, wave(x));
    }
    c.stroke();
  }

  function drawRays(c) {
    const fade = c.createLinearGradient(0, SURFACE, 0, 560);
    fade.addColorStop(0, rgba(P.ray, 0.1));
    fade.addColorStop(1, rgba(P.ray, 0));
    c.fillStyle = fade;
    RAYS.forEach((ray, i) => {
      const sway = reduced ? 0 : Math.sin(clock * 0.35 + i * 1.7) * 14;
      c.beginPath();
      c.moveTo(ray.x - ray.w / 2, SURFACE);
      c.lineTo(ray.x + ray.w / 2, SURFACE);
      c.lineTo(ray.x + sway + ray.w * 1.8, 560);
      c.lineTo(ray.x + sway - ray.w * 1.4, 560);
      c.closePath();
      c.fill();
    });
  }

  function drawKelp(c) {
    c.lineCap = 'round';
    KELP.forEach((k, i) => {
      const base = sandY(k.x) + 4;
      const sway = reduced ? 0 : Math.sin(clock * 0.9 + i * 1.3) * 10;
      c.strokeStyle = rgba(i % 2 ? P.kelpDark : P.kelp);
      c.lineWidth = k.w;
      c.beginPath();
      c.moveTo(k.x, base);
      c.quadraticCurveTo(k.x - 12 + sway * 0.5, base - k.h * 0.5, k.x + sway, base - k.h);
      c.stroke();
      c.fillStyle = rgba(i % 2 ? P.kelp : P.kelpDark);
      for (let j = 1; j <= 3; j += 1) {
        const f = j / 4;
        const x = lerp(k.x, k.x + sway, f) - 6 * Math.sin(f * Math.PI);
        const y = base - k.h * f;
        c.beginPath();
        c.ellipse(x + (j % 2 ? 7 : -7), y, 8, 3.2, j % 2 ? -0.6 : 0.6, 0, TAU);
        c.fill();
      }
    });
  }

  function drawFish(c, f) {
    const { len: L, h: H } = f.spec;
    const color = P[f.color] ?? P.fish1;
    const dark = mix(color, P.ink, 0.32);
    c.save();
    c.translate(f.x, f.y);
    if (f.caught) {
      c.rotate(spear.angle + Math.PI / 2 + Math.sin(clock * 30) * 0.25);
    } else {
      c.scale(f.face, 1);
      c.rotate(clamp(f.fvy * 0.003, -0.45, 0.45));
    }
    const wag = Math.sin(clock * (f.caught ? 30 : 9 + f.speed * 0.05) + f.phase) * 0.3;

    if (f.type === 'puffer') {
      const s = 1 + f.inflate * 0.6;
      const r = H * 0.5 * s;
      c.fillStyle = rgba(dark);
      c.beginPath();
      c.moveTo(-r * 0.85, 0);
      c.lineTo(-r * 1.35, -r * 0.45 + wag * 6);
      c.lineTo(-r * 1.35, r * 0.45 + wag * 6);
      c.fill();
      c.strokeStyle = rgba(P.pufferSpot);
      c.lineWidth = 1.6;
      const spikes = 14;
      c.beginPath();
      for (let i = 0; i < spikes; i += 1) {
        const a = (i / spikes) * TAU;
        c.moveTo(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9);
        c.lineTo(Math.cos(a) * r * (1.12 + f.inflate * 0.18), Math.sin(a) * r * (1.12 + f.inflate * 0.18));
      }
      c.stroke();
      c.fillStyle = rgba(color);
      c.beginPath();
      c.arc(0, 0, r, 0, TAU);
      c.fill();
      c.fillStyle = rgba(P.white, 0.55);
      c.beginPath();
      c.ellipse(0, r * 0.35, r * 0.7, r * 0.42, 0, 0, TAU);
      c.fill();
      c.fillStyle = rgba(P.pufferSpot);
      for (const [x, y] of [[-0.35, -0.35], [0.05, -0.55], [-0.6, 0.05], [0.25, -0.2]]) {
        c.beginPath();
        c.arc(x * r, y * r, r * 0.09, 0, TAU);
        c.fill();
      }
      c.fillStyle = rgba(P.white);
      c.beginPath();
      c.arc(r * 0.45, -r * 0.2, r * 0.2, 0, TAU);
      c.fill();
      c.fillStyle = rgba(P.ink);
      c.beginPath();
      c.arc(r * 0.5, -r * 0.2, r * 0.1, 0, TAU);
      c.fill();
      c.restore();
      return;
    }

    if (f.type === 'gold') {
      c.fillStyle = rgba(P.gold, 0.22 + Math.sin(clock * 6) * 0.08);
      c.beginPath();
      c.arc(0, 0, L * 0.75, 0, TAU);
      c.fill();
    }

    // tail
    c.fillStyle = rgba(dark);
    c.beginPath();
    c.moveTo(-L * 0.36, 0);
    c.lineTo(-L * 0.62, -H * 0.52 + wag * H * 0.4);
    c.quadraticCurveTo(-L * 0.54, wag * H * 0.4, -L * 0.62, H * 0.52 + wag * H * 0.4);
    c.closePath();
    c.fill();
    // dorsal fin
    c.beginPath();
    c.moveTo(-L * 0.2, -H * 0.38);
    c.quadraticCurveTo(0, -H * (f.type === 'big' ? 0.95 : 0.8), L * 0.16, -H * 0.42);
    c.fill();
    // body
    c.fillStyle = rgba(color);
    c.beginPath();
    c.ellipse(0, 0, L * 0.46, H * 0.5, 0, 0, TAU);
    c.fill();

    c.save();
    c.beginPath();
    c.ellipse(0, 0, L * 0.46, H * 0.5, 0, 0, TAU);
    c.clip();
    c.fillStyle = rgba(P.white, 0.28);
    c.beginPath();
    c.ellipse(L * 0.04, H * 0.3, L * 0.38, H * 0.26, 0, 0, TAU);
    c.fill();
    if (f.type === 'medium') {
      c.fillStyle = rgba(P.white, 0.92);
      c.fillRect(-L * 0.06, -H, L * 0.09, H * 2);
      c.fillRect(L * 0.17, -H, L * 0.07, H * 2);
      c.fillStyle = rgba(P.ink, 0.5);
      c.fillRect(-L * 0.08, -H, L * 0.02, H * 2);
    } else if (f.type === 'small') {
      c.fillStyle = rgba(P.white, 0.7);
      c.fillRect(-L * 0.4, -H * 0.08, L * 0.7, H * 0.16);
    } else if (f.type === 'big') {
      c.fillStyle = rgba(P.ink, 0.12);
      for (let i = 0; i < 5; i += 1) {
        c.beginPath();
        c.arc(-L * 0.25 + i * L * 0.11, -H * 0.12 + (i % 2) * H * 0.18, H * 0.08, 0, TAU);
        c.fill();
      }
    } else if (f.type === 'gold') {
      c.fillStyle = rgba(P.white, 0.6);
      c.beginPath();
      c.ellipse(-L * 0.05, -H * 0.18, L * 0.22, H * 0.1, -0.2, 0, TAU);
      c.fill();
    }
    c.restore();

    // side fin
    c.fillStyle = rgba(dark, 0.85);
    c.beginPath();
    c.ellipse(L * 0.02, H * 0.12, L * 0.1, H * 0.12, 0.5 + wag, 0, TAU);
    c.fill();
    // eye
    c.fillStyle = rgba(P.white);
    c.beginPath();
    c.arc(L * 0.28, -H * 0.1, Math.max(2.2, H * 0.15), 0, TAU);
    c.fill();
    c.fillStyle = rgba(P.ink);
    c.beginPath();
    c.arc(L * 0.3, -H * 0.1, Math.max(1.1, H * 0.075), 0, TAU);
    c.fill();
    c.restore();

    if (f.type === 'gold' && !f.caught && Math.random() < 0.12) {
      fx.burst(f.x + (Math.random() - 0.5) * L, f.y + (Math.random() - 0.5) * H, { count: 1, color: P.white, speed: 10, size: [1, 2], life: 0.5 });
    }
  }

  function drawSpear(c) {
    if (spear.state === 'ready') return;
    const dx = Math.cos(spear.angle);
    const dy = Math.sin(spear.angle);
    const tailX = spear.x - dx * SPEAR_LEN;
    const tailY = spear.y - dy * SPEAR_LEN;
    // The line back to the gun sags a little in the water.
    const mx = PIVOT.x + Math.cos(aim.angle) * 30;
    const my = PIVOT.y + Math.sin(aim.angle) * 30;
    const d = Math.hypot(tailX - mx, tailY - my);
    c.strokeStyle = rgba(P.string, 0.8);
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(mx, my);
    c.quadraticCurveTo((mx + tailX) / 2, (my + tailY) / 2 + 10 + d * 0.06, tailX, tailY);
    c.stroke();
    spearShape(c, spear.x, spear.y, spear.angle);
  }

  function spearShape(c, x, y, angle) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.strokeStyle = rgba(P.steel);
    c.lineWidth = 2.6;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-SPEAR_LEN, 0);
    c.lineTo(-8, 0);
    c.stroke();
    c.fillStyle = rgba(P.steel);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(-11, -4.5);
    c.lineTo(-11, 4.5);
    c.closePath();
    c.fill();
    c.fillStyle = rgba(P.accent);
    c.beginPath();
    c.moveTo(-SPEAR_LEN + 9, 0);
    c.lineTo(-SPEAR_LEN, -4);
    c.lineTo(-SPEAR_LEN, 4);
    c.closePath();
    c.fill();
    c.restore();
  }

  function drawDiver(c) {
    const ink = rgba(P.ink);
    // fins
    c.fillStyle = rgba(P.info);
    for (const [x, a] of [[180, -0.5], [222, 0.5]]) {
      c.beginPath();
      c.ellipse(x, 668, 13, 5, a, 0, TAU);
      c.fill();
    }
    c.strokeStyle = ink;
    c.lineCap = 'round';
    c.lineWidth = 9;
    c.beginPath();
    c.moveTo(194, 646); c.lineTo(184, 664);
    c.moveTo(206, 646); c.lineTo(218, 664);
    c.stroke();
    // tank
    c.fillStyle = rgba(P.steel);
    c.beginPath();
    c.roundRect(176, 612, 12, 34, 6);
    c.fill();
    // body
    c.fillStyle = ink;
    c.beginPath();
    c.ellipse(200, 634, 15, 18, 0, 0, TAU);
    c.fill();
    c.fillStyle = rgba(P.accent);
    c.fillRect(186, 640, 28, 4);
    // head and mask
    c.fillStyle = ink;
    c.beginPath();
    c.arc(196, 608, 12, 0, TAU);
    c.fill();
    c.fillStyle = rgba(P.waterTop);
    c.strokeStyle = rgba(P.accent);
    c.lineWidth = 2.5;
    c.beginPath();
    c.roundRect(186, 601, 20, 11, 5);
    c.fill();
    c.stroke();
    c.fillStyle = rgba(P.white, 0.7);
    c.fillRect(189, 603, 5, 2);
    c.strokeStyle = rgba(P.steel);
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(184, 604); c.lineTo(181, 588);
    c.stroke();

    // arm and gun, turning at the shoulder
    c.save();
    c.translate(PIVOT.x, PIVOT.y);
    c.rotate(aim.angle);
    c.strokeStyle = ink;
    c.lineWidth = 7;
    c.beginPath();
    c.moveTo(-6, 4); c.lineTo(10, 0);
    c.stroke();
    c.fillStyle = rgba(P.wood);
    c.beginPath();
    c.roundRect(2, -4, 30, 8, 3);
    c.fill();
    c.fillStyle = rgba(P.woodDark);
    c.fillRect(8, 3, 5, 9);
    c.restore();

    if (spear.state === 'ready') {
      spearShape(c, PIVOT.x + Math.cos(aim.angle) * (6 + SPEAR_LEN), PIVOT.y + Math.sin(aim.angle) * (6 + SPEAR_LEN), aim.angle);
    }
  }

  function drawAim(c) {
    if (phase !== 'play' || spear.state !== 'ready' || !(aim.active || aim.keyboard)) return;
    let x = PIVOT.x + Math.cos(aim.angle) * (6 + SPEAR_LEN);
    let y = PIVOT.y + Math.sin(aim.angle) * (6 + SPEAR_LEN);
    let vx = Math.cos(aim.angle) * SPEAR_SPEED;
    let vy = Math.sin(aim.angle) * SPEAR_SPEED;
    const dt = 1 / 60;
    for (let i = 1; i <= 30; i += 1) {
      vy += (y > SURFACE ? 240 : 980) * dt;
      if (y > SURFACE) { vx *= 1 - 0.3 * dt; vy *= 1 - 0.3 * dt; }
      x += vx * dt;
      y += vy * dt;
      if (y >= sandY(x)) break;
      if (i % 2) continue;
      c.fillStyle = rgba(P.white, 0.75 * (1 - i / 32));
      c.beginPath();
      c.arc(x, y, 2.4, 0, TAU);
      c.fill();
    }
  }

  function draw(c, view) {
    if (!bg) buildBackground(view);
    view.screen(c);
    c.drawImage(bg, 0, 0);

    const sx = shake ? (Math.random() - 0.5) * 10 * (shake / 0.32) : 0;
    const sy = shake ? (Math.random() - 0.5) * 6 * (shake / 0.32) : 0;
    view.world(c, sx, sy);

    drawRays(c);
    drawKelp(c);
    c.strokeStyle = rgba(P.bubble, 0.75);
    c.lineWidth = 1;
    for (const b of bubbles) {
      c.beginPath();
      c.arc(b.x, b.y, b.r, 0, TAU);
      c.stroke();
    }
    c.save();
    c.beginPath();
    c.rect(0, view.top, WORLD.w, view.bottom - view.top);
    c.clip();
    for (const f of fish) drawFish(c, f);
    c.restore();
    drawSky(c, view);
    drawSpear(c);
    drawDiver(c);
    drawAim(c);
    fx.draw(c, P);
  }

  return {
    label: 'Spear fishing: an underwater reef with fish swimming across',
    anchorTop: SURFACE - 36,
    get score() { return score; },
    update,
    draw,
    layout() { bg = null; },
    setPalette(next) { P = next; bg = null; },
    begin() {
      phase = 'play';
      t = 0;
      fish.length = 0;
      hud.setScore(0);
      hud.setCombo(1);
    },
    forceEnd() {
      if (phase !== 'play') return;
      phase = 'over';
      onEnd(score);
    },
    pointerDown(p) {
      aim.active = true;
      aim.keyboard = false;
      setAim(p);
    },
    pointerMove(p) { if (aim.active) setAim(p); },
    pointerUp(p) {
      if (!aim.active) return;
      setAim(p);
      aim.active = false;
      launch();
    },
    pointerCancel() { aim.active = false; },
    key(event) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        aim.keyboard = true;
        aim.angle = clamp(aim.angle + (event.key === 'ArrowLeft' ? -0.07 : 0.07), -Math.PI + 0.12, -0.12);
        return true;
      }
      if (event.key === ' ' || event.key === 'Enter') {
        sound.wake();
        launch();
        return true;
      }
      return false;
    },
  };
}

/* =============================================================== archery == */

const ARROWS = 10;
const GROUND = 652;
const SHOULDER = { x: 200, y: 600 };
const ARROW_LEN = 46;
const GRAVITY = 560;
const MAX_PULL = 150;           // world units of drag for a full draw
const WIND_PER_LEVEL = 28;      // horizontal acceleration per wind step

/* Ring by ring, from the middle out: the share of the radius, and the points. */
const RINGS = [[0.2, 50], [0.45, 30], [0.7, 20], [1, 10]];

/** The round's wind, -5 … 5. Negative blows left. Drawn first from the seed. */
export function windFor(rng) {
  const raw = rng() * 2 - 1;
  return Math.round(raw * 5);
}

/**
 * Targets and balloons are drawn from the seed one at a time, as each one is
 * due, so a round can go on as long as the arrows do and still be the same
 * round for everyone.
 */
export function targetStream(rng) {
  let t = 0;
  return function next() {
    const r = rng();
    const type = r < 0.32 ? 'target' : r < 0.48 ? 'small' : r < 0.955 ? 'balloon' : 'gold';
    const dir = rng() < 0.5 ? 1 : -1;
    const lane = rng();
    const speed = rng();
    const phase = rng() * TAU;
    const x = 40 + rng() * 320;
    const color = ['fish1', 'fish2', 'fish3', 'fish4', 'fish5'][Math.floor(rng() * 5)];
    const event = { t, type, dir, lane, speed, phase, x, color };
    t += 0.7 + rng() * 0.9;
    return event;
  };
}

function makeTarget(e, wind) {
  if (e.type === 'balloon' || e.type === 'gold') {
    const gold = e.type === 'gold';
    return {
      kind: 'balloon', gold, color: gold ? 'gold' : e.color,
      x: e.x, y: WORLD.h + 40, r: gold ? 15 : 18,
      rise: gold ? lerp(95, 120, e.speed) : lerp(48, 78, e.speed),
      drift: wind * 6, phase: e.phase, age: 0, popped: false,
    };
  }
  const small = e.type === 'small';
  const R = small ? 22 : 34;
  return {
    kind: 'target', small, R,
    x: e.dir > 0 ? -R - 10 : WORLD.w + R + 10,
    baseY: small ? lerp(140, 330, e.lane) : lerp(150, 420, e.lane), y: 0,
    dir: e.dir, speed: small ? lerp(85, 125, e.speed) : lerp(32, 80, e.speed),
    bob: small ? 6 : 12, phase: e.phase, age: 0, wobble: 0,
  };
}

function createArchery({ seed, palette, hud, reduced, onEnd }) {
  let P = palette;
  const rng = mulberry32(seed);
  const wind = windFor(rng);
  const nextEvent = targetStream(rng);
  const fx = createFx();
  const targets = [];
  const stuck = [];             // arrows left in targets or the ground
  const streaks = [];           // wind streaks, decorative

  let phase = 'idle';
  let clock = 0;
  let t = 0;
  let pending = nextEvent();
  let score = 0;
  let streak = 0;
  let arrowsLeft = ARROWS;
  let reload = 0;
  let endTimer = -1;
  let bg = null;
  let hint = 0;

  const aim = { active: false, anchor: null, angle: -Math.PI / 3, power: 0, keyboard: false };
  // Arrows in the air. More than one at a time: an arrow lobbed high can be
  // up for seconds, and waiting for it to land before the next shot felt
  // like the bow had jammed.
  const flying = [];
  const RELOAD = 0.45;

  hud.setScore(0);
  hud.setArrows(ARROWS, ARROWS);
  hud.setWind(wind);
  hud.setCombo(1);

  // Something to aim at from the first second.
  const seedTargets = () => {
    for (let i = 0; i < 3; i += 1) {
      const target = makeTarget(pending, wind);
      if (target.kind === 'target') target.x = lerp(70, 330, (i + 0.5) / 3);
      else target.y = lerp(420, 620, i / 3);
      targets.push(target);
      pending = nextEvent();
    }
  };

  /* --- input --- */

  function setPull(p) {
    const dx = aim.anchor.x - p.x;
    const dy = aim.anchor.y - p.y;
    const len = Math.hypot(dx, dy);
    aim.power = clamp(len / MAX_PULL, 0, 1);
    if (len > 6) {
      let angle = Math.atan2(dy, dx);
      if (angle > 0) angle = dx < 0 ? -Math.PI + 0.05 : -0.05;
      aim.angle = clamp(angle, -Math.PI + 0.05, -0.05);
    }
  }

  function shoot() {
    if (phase !== 'play' || reload > 0 || arrowsLeft <= 0) return;
    if (aim.power < 0.12) {
      if (hint <= 0) {
        fx.text(SHOULDER.x, SHOULDER.y - 70, 'Pull back further', { color: P.white, size: 16, life: 1.2 });
        hint = 2;
      }
      return;
    }
    const speed = 360 + 640 * aim.power;
    const dx = Math.cos(aim.angle);
    const dy = Math.sin(aim.angle);
    flying.push({
      x: SHOULDER.x + dx * (24 + ARROW_LEN - 20), y: SHOULDER.y + dy * (24 + ARROW_LEN - 20),
      vx: dx * speed, vy: dy * speed, angle: aim.angle, t: 0, hits: 0,
    });
    arrowsLeft -= 1;
    reload = RELOAD;
    hud.setArrows(arrowsLeft, ARROWS);
    sound.play('twang');
    aim.power = 0;
  }

  function scoreTarget(target, x, y) {
    const d = Math.hypot(x - target.x, y - target.y) / target.R;
    const [, base] = RINGS.find(([edge]) => d <= edge) ?? RINGS[RINGS.length - 1];
    const points = target.small ? Math.round(base * 1.5) : base;
    return { points, bull: base === 50 };
  }

  function resolveArrow(arrow) {
    streak = arrow.hits ? streak + 1 : 0;
    hud.setCombo(comboMultiplier(streak + 1, 0.25, 2));
    flying.splice(flying.indexOf(arrow), 1);
    if (arrowsLeft <= 0 && !flying.length) endTimer = 0.9;
  }

  /* --- update --- */

  function updateArrow(arrow, dt) {
    arrow.vy += GRAVITY * dt;
    arrow.vx += wind * WIND_PER_LEVEL * dt;
    arrow.x += arrow.vx * dt;
    arrow.y += arrow.vy * dt;
    arrow.angle = Math.atan2(arrow.vy, arrow.vx);
    arrow.t += dt;
    const tipX = arrow.x + Math.cos(arrow.angle) * (ARROW_LEN / 2);
    const tipY = arrow.y + Math.sin(arrow.angle) * (ARROW_LEN / 2);
    const mult = comboMultiplier(streak + 1, 0.25, 2);

    for (const target of targets) {
      if (target.kind === 'balloon') {
        if (target.popped) continue;
        const dx = (tipX - target.x) / target.r;
        const dy = (tipY - target.y) / (target.r * 1.2);
        if (dx * dx + dy * dy <= 1.1) {
          target.popped = true;
          arrow.hits += 1;
          const gained = Math.round((target.gold ? 60 : 15) * mult);
          score += gained;
          hud.setScore(score);
          const color = P[target.color];
          fx.burst(target.x, target.y, { count: 16, color, speed: 210, size: [2, 4], life: 0.6, kind: 'confetti', gravity: 300 });
          fx.ring(target.x, target.y, { max: target.r * 1.8, color: P.white, life: 0.35 });
          fx.text(target.x, target.y - 18, `+${gained}`, { color: target.gold ? P.gold : P.white, size: target.gold ? 26 : 20 });
          sound.play('pop');
          if (target.gold) sound.play('gold');
        }
        continue;
      }
      if (Math.hypot(tipX - target.x, tipY - target.y) <= target.R) {
        const { points, bull } = scoreTarget(target, tipX, tipY);
        const gained = Math.round(points * mult);
        score += gained;
        arrow.hits += 1;
        hud.setScore(score);
        target.wobble = 1;
        stuck.push({ on: target, dx: tipX - target.x, dy: tipY - target.y, angle: arrow.angle });
        fx.burst(tipX, tipY, { count: bull ? 20 : 10, color: bull ? P.gold : P.wood, speed: bull ? 220 : 120, size: [1.5, 3], life: 0.6, gravity: 380, kind: bull ? 'confetti' : 'dot' });
        if (bull) fx.ring(target.x, target.y, { max: target.R * 1.6, color: P.gold, life: 0.6, width: 3 });
        fx.text(target.x, target.y - target.R - 8, bull ? `Bullseye! +${gained}` : `+${gained}`, { color: bull ? P.gold : P.white, size: bull ? 26 : 22, life: 1 });
        sound.play(bull ? 'bull' : 'thunk');
        if (bull) hud.announce(`Bullseye, ${gained} points.`);
        resolveArrow(arrow);
        return;
      }
    }

    if (tipY >= GROUND + 4 && arrow.vy > 0) {
      stuck.push({ on: null, x: tipX, y: Math.min(tipY, GROUND + 8), angle: arrow.angle });
      fx.burst(tipX, GROUND + 2, { count: 8, color: P.grass, speed: 70, gravity: 300, up: 60, life: 0.5 });
      sound.play('ground');
      resolveArrow(arrow);
    } else if (arrow.x < -80 || arrow.x > WORLD.w + 80 || arrow.t > 5) {
      resolveArrow(arrow);
    }
  }

  function updateTargets(dt) {
    for (let i = targets.length - 1; i >= 0; i -= 1) {
      const target = targets[i];
      target.age += dt;
      if (target.kind === 'balloon') {
        if (target.popped) { targets.splice(i, 1); continue; }
        target.y -= target.rise * dt;
        target.x += (target.drift + Math.sin(target.age * 1.4 + target.phase) * 10) * dt;
        if (target.y < -80) targets.splice(i, 1);
      } else {
        target.x += target.dir * target.speed * dt;
        target.y = target.baseY + Math.sin(target.age * 1.6 + target.phase) * target.bob;
        target.wobble = Math.max(0, target.wobble - dt * 3);
        if (target.x < -90 || target.x > WORLD.w + 90) {
          targets.splice(i, 1);
          for (let j = stuck.length - 1; j >= 0; j -= 1) if (stuck[j].on === target) stuck.splice(j, 1);
        }
      }
    }
  }

  function update(dt) {
    clock += dt;
    hint = Math.max(0, hint - dt);
    if (phase === 'play') {
      t += dt;
      while (pending.t <= t) {
        targets.push(makeTarget(pending, wind));
        pending = nextEvent();
      }
      reload = Math.max(0, reload - dt);
      for (const arrow of [...flying]) updateArrow(arrow, dt);
      if (endTimer >= 0) {
        endTimer -= dt;
        if (endTimer < 0) {
          phase = 'over';
          onEnd(score);
        }
      }
    }
    // Frozen until the round starts: how long the start panel was open must
    // not change where the daily round's targets are.
    if (phase !== 'idle') updateTargets(dt);
    if (Math.random() < dt * (1 + Math.abs(wind) * 1.5)) {
      streaks.push({ x: wind < 0 ? WORLD.w + 40 : -40, y: 60 + Math.random() * 500, len: 20 + Math.random() * 30, life: 3 });
    }
    for (let i = streaks.length - 1; i >= 0; i -= 1) {
      const s = streaks[i];
      s.x += (wind || 0.4) * 34 * dt;
      s.life -= dt;
      if (s.life <= 0) streaks.splice(i, 1);
    }
    fx.update(dt);
  }

  /* --- drawing --- */

  function buildBackground(view) {
    bg = document.createElement('canvas');
    bg.width = Math.round(view.cssW * view.dpr);
    bg.height = Math.round(view.cssH * view.dpr);
    const c = bg.getContext('2d');
    view.world(c);
    const L = view.left - 2;
    const R = view.right + 2;

    const sky = c.createLinearGradient(0, view.top, 0, GROUND);
    sky.addColorStop(0, rgba(P.skyTop));
    sky.addColorStop(1, rgba(P.skyBottom));
    c.fillStyle = sky;
    c.fillRect(L, view.top - 2, R - L, GROUND - view.top + 4);

    const sunX = 330;
    const sunY = 120;
    const glow = c.createRadialGradient(sunX, sunY, 10, sunX, sunY, 90);
    glow.addColorStop(0, rgba(P.sun, 0.45));
    glow.addColorStop(1, rgba(P.sun, 0));
    c.fillStyle = glow;
    c.fillRect(sunX - 90, sunY - 90, 180, 180);
    c.fillStyle = rgba(P.sun);
    c.beginPath();
    c.arc(sunX, sunY, 26, 0, TAU);
    c.fill();

    c.fillStyle = rgba(P.hillFar);
    c.beginPath();
    c.moveTo(L, GROUND);
    for (let x = L; x <= R; x += 8) c.lineTo(x, 560 + Math.sin(x * 0.012 + 0.5) * 26 + Math.sin(x * 0.031) * 10);
    c.lineTo(R, GROUND);
    c.fill();
    c.fillStyle = rgba(P.hillNear);
    c.beginPath();
    c.moveTo(L, GROUND + 2);
    for (let x = L; x <= R; x += 8) c.lineTo(x, 610 + Math.sin(x * 0.018 + 2) * 16);
    c.lineTo(R, GROUND + 2);
    c.fill();

    const grass = c.createLinearGradient(0, GROUND, 0, view.bottom);
    grass.addColorStop(0, rgba(P.grass));
    grass.addColorStop(1, rgba(mix(P.grass, P.ink, 0.35)));
    c.fillStyle = grass;
    c.fillRect(L, GROUND, R - L, view.bottom - GROUND + 2);
    c.fillStyle = rgba(P.hillNear);
    for (let x = Math.floor(L / 9) * 9; x < R; x += 9) {
      c.beginPath();
      c.moveTo(x, GROUND + 1);
      c.lineTo(x + 3, GROUND - 6 - (Math.abs(Math.sin(x)) * 5));
      c.lineTo(x + 6, GROUND + 1);
      c.fill();
    }
    // A few flowers in the token palette.
    const flowers = ['fish1', 'fish3', 'gold', 'fish5'];
    for (let i = 0; i < 14; i += 1) {
      const x = 14 + i * 28 + (i % 3) * 5;
      if (Math.abs(x - SHOULDER.x) < 30) continue;
      const y = GROUND + 14 + (i % 4) * 9;
      c.fillStyle = rgba(P[flowers[i % flowers.length]]);
      c.beginPath();
      c.arc(x, y, 3, 0, TAU);
      c.fill();
      c.fillStyle = rgba(P.white, 0.9);
      c.beginPath();
      c.arc(x, y, 1, 0, TAU);
      c.fill();
    }
    // The archer's mound.
    c.fillStyle = rgba(mix(P.grass, P.hillNear, 0.5));
    c.beginPath();
    c.ellipse(SHOULDER.x, GROUND + 4, 46, 12, 0, Math.PI, 0);
    c.fill();
  }

  function drawClouds(c, view) {
    const span = view.right - view.left + 160;
    c.fillStyle = rgba(P.cloud, 0.9);
    [[40, 90, 34, 6], [210, 60, 26, 9], [310, 210, 30, 4], [120, 300, 22, 7]].forEach(([x0, y, w, base]) => {
      const x = view.left - 80 + (((x0 - view.left + 80 + clock * (base + wind * 5)) % span) + span) % span;
      blob(c, [[x, y, w, w * 0.34], [x + w * 0.4, y - w * 0.2, w * 0.55, w * 0.36], [x - w * 0.45, y - w * 0.05, w * 0.4, w * 0.26]]);
    });
  }

  function drawFlag(c) {
    const x = 46;
    const top = GROUND - 84;
    c.strokeStyle = rgba(P.woodDark);
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(x, GROUND);
    c.lineTo(x, top);
    c.stroke();
    const strength = Math.abs(wind);
    const dir = wind < 0 ? -1 : 1;
    const len = 12 + strength * 7;
    const droop = (5 - strength) * 3;
    const flap = reduced ? 0 : Math.sin(clock * (4 + strength * 1.5)) * (1 + strength * 0.6);
    c.fillStyle = rgba(P.accent);
    c.beginPath();
    c.moveTo(x, top);
    c.quadraticCurveTo(x + dir * len * 0.5, top + flap + droop * 0.5, x + dir * len, top + 7 + droop + flap);
    c.lineTo(x, top + 16);
    c.closePath();
    c.fill();
  }

  function drawTarget(c, target) {
    const s = 1 + Math.sin(target.wobble * 12) * target.wobble * 0.06;
    c.save();
    c.translate(target.x, target.y);
    c.scale(s, s);
    const colors = [P.white, P.ink, P.info, P.accent, P.gold];
    colors.forEach((color, i) => {
      c.fillStyle = rgba(color);
      c.beginPath();
      c.arc(0, 0, target.R * (1 - i * 0.2), 0, TAU);
      c.fill();
    });
    c.strokeStyle = rgba(P.ink, 0.35);
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(0, 0, target.R, 0, TAU);
    c.stroke();
    // A tiny propeller on top: that's why it floats.
    c.strokeStyle = rgba(P.woodDark);
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, -target.R);
    c.lineTo(0, -target.R - 8);
    c.stroke();
    const spin = reduced ? 0.4 : Math.abs(Math.sin(clock * 18 + target.phase));
    c.fillStyle = rgba(P.steel);
    c.beginPath();
    c.ellipse(0, -target.R - 9, 12 * spin + 2, 2.2, 0, 0, TAU);
    c.fill();
    c.restore();
  }

  function drawBalloon(c, b) {
    const color = P[b.color] ?? P.fish3;
    c.strokeStyle = rgba(P.string, 0.85);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(b.x, b.y + b.r * 1.2);
    const sway = Math.sin(b.age * 2.2 + b.phase) * 5;
    c.bezierCurveTo(b.x + sway, b.y + b.r * 1.9, b.x - sway, b.y + b.r * 2.4, b.x + sway * 0.5, b.y + b.r * 3.1);
    c.stroke();
    if (b.gold) {
      c.fillStyle = rgba(P.gold, 0.25);
      c.beginPath();
      c.arc(b.x, b.y, b.r * 1.9, 0, TAU);
      c.fill();
    }
    c.fillStyle = rgba(mix(color, P.ink, 0.25));
    c.beginPath();
    c.moveTo(b.x, b.y + b.r * 1.15);
    c.lineTo(b.x - 4, b.y + b.r * 1.35);
    c.lineTo(b.x + 4, b.y + b.r * 1.35);
    c.fill();
    c.fillStyle = rgba(color);
    c.beginPath();
    c.ellipse(b.x, b.y, b.r, b.r * 1.2, 0, 0, TAU);
    c.fill();
    c.fillStyle = rgba(P.white, 0.45);
    c.beginPath();
    c.ellipse(b.x - b.r * 0.35, b.y - b.r * 0.45, b.r * 0.22, b.r * 0.34, -0.4, 0, TAU);
    c.fill();
  }

  function arrowShape(c, x, y, angle, tipAtOrigin = false) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    const tip = tipAtOrigin ? 0 : ARROW_LEN / 2;
    c.strokeStyle = rgba(P.wood);
    c.lineWidth = 2.4;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(tip - ARROW_LEN, 0);
    c.lineTo(tip - 6, 0);
    c.stroke();
    c.fillStyle = rgba(P.steel);
    c.beginPath();
    c.moveTo(tip + 2, 0);
    c.lineTo(tip - 8, -4);
    c.lineTo(tip - 8, 4);
    c.closePath();
    c.fill();
    c.fillStyle = rgba(P.accent);
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(tip - ARROW_LEN + 12, 0);
      c.lineTo(tip - ARROW_LEN + 2, s * 6);
      c.lineTo(tip - ARROW_LEN - 1, s * 6);
      c.lineTo(tip - ARROW_LEN + 4, 0);
      c.fill();
    }
    c.restore();
  }

  function drawArcher(c) {
    const ink = rgba(P.ink);
    c.strokeStyle = ink;
    c.lineCap = 'round';
    c.lineWidth = 6;
    c.beginPath();
    c.moveTo(194, GROUND - 2); c.lineTo(196, 626);
    c.moveTo(208, GROUND - 2); c.lineTo(204, 626);
    c.stroke();
    c.fillStyle = rgba(P.accent);
    c.beginPath();
    c.roundRect(186, 596, 28, 36, 10);
    c.fill();
    c.fillStyle = rgba(P.sand);
    c.beginPath();
    c.arc(200, 582, 12, 0, TAU);
    c.fill();
    c.fillStyle = rgba(P.info);
    c.beginPath();
    c.arc(200, 579, 12.5, Math.PI, 0);
    c.fill();
    c.fillRect(200, 576, 16, 4);
    c.fillStyle = ink;
    c.beginPath();
    c.arc(205, 584, 1.6, 0, TAU);
    c.fill();

    const pull = aim.active || aim.keyboard ? aim.power : 0;
    c.save();
    c.translate(SHOULDER.x, SHOULDER.y);
    c.rotate(aim.angle);
    const nock = 14 - pull * 24;
    c.strokeStyle = ink;
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(0, 2); c.lineTo(24, 0);
    c.moveTo(0, 2); c.lineTo(nock, 0);
    c.stroke();
    c.strokeStyle = rgba(P.string);
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(16, -30);
    c.lineTo(nock, 0);
    c.lineTo(16, 30);
    c.stroke();
    c.strokeStyle = rgba(P.wood);
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(16, -30);
    c.quadraticCurveTo(40, 0, 16, 30);
    c.stroke();
    c.restore();

    if (reload <= 0 && arrowsLeft > 0 && phase !== 'over') {
      const dx = Math.cos(aim.angle);
      const dy = Math.sin(aim.angle);
      arrowShape(c, SHOULDER.x + dx * (nock + ARROW_LEN), SHOULDER.y + dy * (nock + ARROW_LEN), aim.angle, true);
    }
  }

  function drawAim(c) {
    if (phase !== 'play' || reload > 0 || arrowsLeft <= 0 || !(aim.active || aim.keyboard) || aim.power < 0.05) return;
    // Gravity only. The wind is yours to read.
    const speed = 360 + 640 * aim.power;
    let x = SHOULDER.x + Math.cos(aim.angle) * 50;
    let y = SHOULDER.y + Math.sin(aim.angle) * 50;
    let vx = Math.cos(aim.angle) * speed;
    let vy = Math.sin(aim.angle) * speed;
    const dt = 1 / 60;
    for (let i = 1; i <= 24; i += 1) {
      vy += GRAVITY * dt;
      x += vx * dt;
      y += vy * dt;
      if (i % 2) continue;
      c.fillStyle = rgba(P.white, 0.85 * (1 - i / 26));
      c.beginPath();
      c.arc(x, y, 2.3, 0, TAU);
      c.fill();
    }
  }

  function draw(c, view) {
    if (!bg) buildBackground(view);
    view.screen(c);
    c.drawImage(bg, 0, 0);
    view.world(c);

    drawClouds(c, view);
    c.strokeStyle = rgba(P.white, 0.35);
    c.lineWidth = 1.2;
    for (const s of streaks) {
      c.globalAlpha = Math.min(1, s.life);
      c.beginPath();
      c.moveTo(s.x, s.y);
      c.lineTo(s.x - Math.sign(wind || 1) * s.len, s.y);
      c.stroke();
    }
    c.globalAlpha = 1;
    drawFlag(c);

    c.save();
    c.beginPath();
    c.rect(0, view.top, WORLD.w, view.bottom - view.top);
    c.clip();
    for (const target of targets) {
      if (target.kind === 'balloon') drawBalloon(c, target);
    }
    for (const target of targets) {
      if (target.kind === 'target') drawTarget(c, target);
    }
    for (const s of stuck) {
      if (s.on) arrowShape(c, s.on.x + s.dx, s.on.y + s.dy, s.angle, true);
    }
    c.restore();
    for (const s of stuck) {
      if (!s.on) arrowShape(c, s.x, s.y, s.angle, true);
    }
    for (const arrow of flying) arrowShape(c, arrow.x, arrow.y, arrow.angle);
    drawArcher(c);
    drawAim(c);
    fx.draw(c, P);
  }

  seedTargets();

  return {
    label: 'Archery: a meadow with floating targets and balloons',
    get score() { return score; },
    update,
    draw,
    layout() { bg = null; },
    setPalette(next) { P = next; bg = null; },
    begin() {
      phase = 'play';
      hud.setScore(0);
    },
    forceEnd() {
      if (phase !== 'play') return;
      phase = 'over';
      onEnd(score);
    },
    pointerDown(p) {
      if (phase !== 'play') return;
      aim.active = true;
      aim.keyboard = false;
      aim.anchor = p;
      aim.power = 0;
    },
    pointerMove(p) { if (aim.active) setPull(p); },
    pointerUp(p) {
      if (!aim.active) return;
      setPull(p);
      aim.active = false;
      shoot();
    },
    pointerCancel() { aim.active = false; aim.power = 0; },
    key(event) {
      const k = event.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        aim.keyboard = true;
        aim.angle = clamp(aim.angle + (k === 'ArrowLeft' ? -0.05 : 0.05), -Math.PI + 0.05, -0.05);
        return true;
      }
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        aim.keyboard = true;
        aim.power = clamp(aim.power + (k === 'ArrowUp' ? 0.05 : -0.05), 0, 1);
        return true;
      }
      if (k === ' ' || k === 'Enter') {
        sound.wake();
        // The keyboard keeps its draw between shots; a finger starts fresh.
        const power = aim.power;
        aim.keyboard = true;
        shoot();
        aim.power = power;
        return true;
      }
      return false;
    },
  };
}

/* ================================================================ boards == */

const BOARD_POLL_MS = 4000;

const X_MARK = '<svg viewBox="0 0 100 100" aria-hidden="true"><path class="piece-x" data-draw="1" pathLength="1" d="M22 22 L78 78"/><path class="piece-x" data-draw="2" pathLength="1" d="M78 22 L22 78"/></svg>';
const O_MARK = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="piece-o" data-draw="1" pathLength="1" cx="50" cy="50" r="30" transform="rotate(-90 50 50)"/></svg>';

function pieceSwatch(game, piece) {
  if (game === 'connect4') return el('span', { class: 'piece-swatch board-player__piece', dataset: { piece: String(piece) }, 'aria-hidden': 'true' });
  const node = el('span', { class: 'board-player__piece', 'aria-hidden': 'true' });
  node.innerHTML = (piece === 1 ? X_MARK : O_MARK).replace('<svg ', '<svg style="fill:none;stroke-width:14;stroke-linecap:round" ');
  return node;
}

/** A disc falls to its hole under gravity and settles with a small bounce. */
function dropDisc(disc, distance, onLand) {
  if (prefersReducedMotion() || distance <= 0) { onLand?.(); return; }
  let y = -distance;
  let v = 0;
  let landed = false;
  let last = performance.now();
  const g = 5200;
  const step = (now) => {
    const dt = Math.min((now - last) / 1000, 0.032);
    last = now;
    v += g * dt;
    y += v * dt;
    if (y >= 0) {
      y = 0;
      if (!landed) { landed = true; onLand?.(); }
      v = -v * 0.28;
      if (Math.abs(v) < 160) {
        disc.style.transform = '';
        return;
      }
    }
    disc.style.transform = `translateY(${y}px)`;
    requestAnimationFrame(step);
  };
  disc.style.transform = `translateY(${y}px)`;
  requestAnimationFrame(step);
}

function openMatch(first) {
  if (activeStage) return;
  const me = state.profile;
  let match = first;
  let busy = false;
  let timer = 0;

  const stage = openStage({ variant: 'board', label: GAMES[match.game].title });
  const title = el('span', { class: 'board-status', style: 'font-size: var(--text-md); text-align: left; flex: 1; min-width: 0' });
  stage.root.prepend(el('div', { class: 'game-hud' }, [
    el('div', { class: 'game-hud__row' }, [
      chip(ICON.close, 'Close game', () => stage.close()),
      title,
      soundChip(),
    ]),
  ]));
  stage.play.remove();
  const wrap = el('div', { class: 'board-wrap' });
  stage.root.insertBefore(wrap, stage.root.querySelector('.game-stage__safe'));

  let refs2 = {};

  stage.handlers.onClose = () => clearInterval(timer);
  stage.handlers.onKey = (event) => boardKeys(event);

  const other = () => profileById(opponentOf(match, me.id));
  const myTurn = () => match.status === 'active' && match.turn === me.id;
  const pieceName = (piece) => (match.game === 'connect4' ? (piece === 1 ? 'ember' : 'gold') : piece === 1 ? 'X' : 'O');

  function build() {
    clear(wrap);
    const g = GAMES[match.game];
    title.textContent = `${g.title} vs ${other()?.name ?? 'them'}`;
    stage.root.setAttribute('aria-label', title.textContent);

    const p1 = profileById(match.player_one);
    const p2 = profileById(match.player_two);
    const playerBlock = (profile, piece) => el('div', { class: 'board-player', dataset: { player: profile?.id ?? '' } }, [
      avatar(profile),
      el('span', { class: 'board-player__name', text: profile?.id === me.id ? 'You' : profile?.name ?? '—' }),
      pieceSwatch(match.game, piece),
    ]);

    const tallyNode = el('span', { class: 'head-to-head__score', role: 'img' });
    const players = el('div', { class: 'board-players' }, [playerBlock(p1, 1), tallyNode, playerBlock(p2, 2)]);

    const board = match.game === 'connect4' ? buildC4() : buildTtt();
    const status = el('p', { class: 'board-status', 'aria-live': 'polite' });
    const actions = el('div', { class: 'board-actions' });
    const note = el('p', { class: 'faint', style: 'text-align: center; max-width: 32ch' });

    wrap.append(players, board.node, status, actions, note);
    refs2 = { players, tallyNode, board, status, actions, note };
  }

  /* --- tic-tac-toe --- */
  function buildTtt() {
    const node = el('div', { class: 'ttt', role: 'group', 'aria-label': 'Tic-tac-toe board' });
    const cells = [];
    for (let i = 0; i < 9; i += 1) {
      const cell = el('button', { class: 'ttt__cell', type: 'button', dataset: { index: String(i) }, onclick: () => play(i) });
      cells.push(cell);
      node.append(cell);
    }
    const shown = new Array(9).fill(0);
    return {
      node,
      focusables: cells,
      paint(animate = []) {
        match.board.forEach((piece, i) => {
          const cell = cells[i];
          if (shown[i] !== piece) {
            shown[i] = piece;
            cell.innerHTML = piece ? (piece === 1 ? X_MARK : O_MARK) : '';
            cell.toggleAttribute('data-static', !animate.includes(i));
          }
          const r = Math.floor(i / 3) + 1;
          const c = (i % 3) + 1;
          cell.setAttribute('aria-label', `Row ${r}, column ${c}: ${piece ? pieceName(piece) : 'empty'}`);
          cell.disabled = !myTurn() || Boolean(piece) || busy;
          cell.toggleAttribute('data-win', Boolean(match.win_line?.includes(i)));
        });
      },
    };
  }

  /* --- Connect 4 --- */
  function buildC4() {
    const node = el('div', { class: 'c4', role: 'group', 'aria-label': 'Connect 4 board' });
    const cols = [];
    const holes = [];
    for (let c = 0; c < C4_COLS; c += 1) {
      const col = el('button', { class: 'c4__col', type: 'button', dataset: { col: String(c) }, onclick: () => play(c) });
      for (let r = 0; r < C4_ROWS; r += 1) {
        const hole = el('span', { class: 'c4__hole' });
        holes[r * C4_COLS + c] = hole;
        col.append(hole);
      }
      cols.push(col);
      node.append(col);
    }
    return {
      node,
      focusables: cols,
      paint(animate = []) {
        node.style.setProperty('--c4-next', pieceOf(match, me.id) === 1 ? 'var(--accent)' : 'var(--game-gold)');
        const last = match.moves?.[match.moves.length - 1];
        match.board.forEach((piece, i) => {
          const hole = holes[i];
          let disc = hole.firstElementChild;
          if (piece && !disc) {
            disc = el('span', { class: 'c4__disc', dataset: { piece: String(piece) } });
            hole.append(disc);
            if (animate.includes(i)) {
              const distance = hole.offsetTop + hole.offsetHeight;
              dropDisc(disc, distance, () => sound.play('drop'));
            }
          } else if (!piece && disc) {
            disc.remove();
            disc = null;
          }
          if (disc) {
            disc.dataset.piece = String(piece);
            disc.toggleAttribute('data-last', i === last && match.status === 'active');
            disc.toggleAttribute('data-win', Boolean(match.win_line?.includes(i)));
          }
        });
        cols.forEach((col, c) => {
          const free = match.board.filter((piece, i) => i % C4_COLS === c && !piece).length;
          col.disabled = !myTurn() || free === 0 || busy;
          col.setAttribute('aria-label', `Column ${c + 1}: ${free ? `${free} free` : 'full'}`);
        });
      },
    };
  }

  /* Arrow keys walk the board; the focused cell or column plays on Enter. */
  function boardKeys(event) {
    const list = refs2.board?.focusables ?? [];
    const i = list.indexOf(document.activeElement);
    if (i < 0) return false;
    const cols = match.game === 'connect4' ? C4_COLS : 3;
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: match.game === 'connect4' ? 0 : -3, ArrowDown: match.game === 'connect4' ? 0 : 3 };
    if (!(event.key in moves) || !moves[event.key]) {
      if (match.game === 'connect4' && /^[1-7]$/.test(event.key)) { play(Number(event.key) - 1); return true; }
      return false;
    }
    let j = i + moves[event.key];
    if (event.key === 'ArrowLeft' && i % cols === 0) j = i + cols - 1;
    if (event.key === 'ArrowRight' && i % cols === cols - 1) j = i - cols + 1;
    j = (j + list.length) % list.length;
    list[j].focus();
    return true;
  }

  function paint(animate = []) {
    const me2 = me.id;
    const them = other();
    refs2.board.paint(animate);
    const tally = headToHead(state.matches, me.id, opponentOf(match, me.id), match.game);
    const one = tally[match.player_one] ?? 0;
    const two = tally[match.player_two] ?? 0;
    clear(refs2.tallyNode).append(String(one), el('i', { text: '–' }), String(two));
    refs2.tallyNode.setAttribute('aria-label', `Games won: ${profileById(match.player_one)?.name} ${one}, ${profileById(match.player_two)?.name} ${two}`);
    for (const block of refs2.players.querySelectorAll('.board-player')) {
      block.toggleAttribute('data-turn', match.status === 'active' && block.dataset.player === match.turn);
    }

    const { status, actions, note } = refs2;
    clear(actions);
    note.textContent = '';
    status.dataset.tone = '';
    if (match.status === 'active') {
      if (match.turn === me2) {
        status.textContent = match.move_count ? 'Your turn' : 'You go first';
        status.dataset.tone = 'mine';
      } else {
        status.textContent = `Waiting for ${them?.name ?? 'them'}…`;
        note.textContent = 'Your move is saved and they’ve been notified. Close this whenever you like.';
      }
      actions.append(el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Resign', onclick: resign }));
    } else {
      if (match.status === 'draw') status.textContent = 'It’s a draw 🤝';
      else if (match.status === 'resigned') status.textContent = match.winner === me2 ? `${them?.name ?? 'They'} resigned — you win 🏆` : 'You resigned';
      else status.textContent = match.winner === me2 ? 'You win! 🏆' : `${them?.name ?? 'They'} wins this one`;
      status.dataset.tone = match.winner === me2 ? 'mine' : '';
      const existing = state.matches.find((m) => m.rematch_of === match.id);
      actions.append(
        el('button', {
          class: 'btn btn--primary btn--lg',
          type: 'button',
          text: existing ? 'Open the rematch' : 'Rematch',
          onclick: (event) => rematch(event.currentTarget),
        }),
        el('button', { class: 'btn btn--secondary btn--lg', type: 'button', text: 'Back to games', onclick: () => stage.close() }),
      );
    }
  }

  function celebrate(finished, byMe) {
    if (finished.status === 'active') return;
    if (finished.winner === me.id) {
      fireConfetti({ host: stage.root, colours: GAME_CONFETTI, count: 60 });
      sound.play('win');
    } else if (finished.status === 'draw') {
      sound.play('place');
    } else if (!byMe || finished.status === 'resigned') {
      sound.play('lose');
    }
  }

  function tell(event, about = match) {
    tellMatch(about, me.id, opponentOf(about, me.id), event).catch((error) => toast(error.message, { type: 'error' }));
  }

  async function play(target) {
    if (busy || !myTurn()) return;
    const next = applyMove(match, me.id, target);
    if (!next) return;
    const previous = match;
    busy = true;
    match = next;
    paint([next.cell]);
    if (match.game === 'tictactoe') sound.play('place');

    try {
      const saved = await writeMove(previous, next);
      match = saved;
      replaceMatch(saved);
      if (saved.status === 'won') tell('won', saved);
      else if (saved.status === 'draw') tell('draw', saved);
      else if (previous.move_count === 0) tell('start', saved);
      else tell('move', saved);
      refreshTurnDot();
      busy = false;
      paint();
      celebrate(saved, true);
    } catch (error) {
      toast(error.message, { type: error.code === 'stale' ? 'info' : 'error' });
      const fresh = await fetchMatch(previous.id).catch(() => null);
      match = fresh ?? previous;
      if (fresh) replaceMatch(fresh);
      busy = false;
      paint();
    }
  }

  async function poll() {
    if (busy || document.visibilityState !== 'visible' || match.status !== 'active' || match.turn === me.id) return;
    try {
      const fresh = await fetchMatch(match.id);
      if (!fresh) return;
      if (fresh.move_count === match.move_count && fresh.status === match.status) return;
      const seen = match.move_count;
      match = fresh;
      replaceMatch(fresh);
      const animate = (fresh.moves ?? []).slice(seen);
      paint(animate);
      if (fresh.game === 'tictactoe' && animate.length) sound.play('place');
      if (fresh.turn === me.id) refreshTurnDot();
      celebrate(fresh, false);
    } catch (error) {
      toast(error.message, { type: 'error' });
    }
  }

  async function resign() {
    const them = other();
    if (!window.confirm(`Resign this game? ${them?.name ?? 'They'} gets the win.`)) return;
    try {
      const saved = await resignMatch(match, me.id);
      match = saved;
      replaceMatch(saved);
      tell('resigned', saved);
      refreshTurnDot();
      paint();
      celebrate(saved, true);
    } catch (error) {
      toast(error.message, { type: 'error' });
      const fresh = await fetchMatch(match.id).catch(() => null);
      if (fresh) { match = fresh; replaceMatch(fresh); paint(); }
    }
  }

  /** Whoever went second last time goes first now. */
  async function rematch(button) {
    let existing = state.matches.find((m) => m.rematch_of === match.id);
    setBusy(button, true, 'Setting up…');
    try {
      if (!existing) {
        const { data, error } = await supabase.from('game_matches').select(MATCH_FIELDS).eq('rematch_of', match.id).limit(1);
        if (error) throw fail(error, 'Couldn’t check for a rematch.');
        existing = data?.[0];
      }
      if (!existing) {
        existing = await insertMatch({
          game: match.game,
          player_one: match.player_two,
          player_two: match.player_one,
          board: emptyBoard(match.game),
          moves: [],
          move_count: 0,
          turn: match.player_two,
          status: 'active',
          rematch_of: match.id,
        });
        if (existing.turn !== me.id) tell('rematch', existing);
      }
      replaceMatch(existing);
      match = existing;
      refreshTurnDot();
      build();
      paint();
      sound.play('start');
      refs2.board.focusables.find((b) => !b.disabled)?.focus({ preventScroll: true });
    } catch (error) {
      setBusy(button, false);
      toast(error.message, { type: 'error' });
    }
  }

  build();
  // The move you haven't seen is played out in front of you.
  const unseen = match.move_count && lastMover(match) !== me.id ? [match.moves[match.moves.length - 1]] : [];
  requestAnimationFrame(() => {
    paint(unseen);
    if (unseen.length && match.game === 'tictactoe') sound.play('place');
    refs2.board.focusables.find((b) => !b.disabled)?.focus({ preventScroll: true });
  });
  timer = setInterval(poll, BOARD_POLL_MS);
  stage.handlers.onHide = null;
}

/* ------------------------------------------------------------------ init -- */

/** Opens what a link points at: a match, a solo game, today's round, the daily board. */
async function openFromLink(href) {
  const url = new URL(href, window.location.href);
  const params = url.searchParams;
  const id = params.get('match');
  if (id) {
    let match = state.matches.find((m) => m.id === id);
    if (!match) {
      match = await fetchMatch(id).catch(() => null);
      if (match) replaceMatch(match);
    }
    if (match) openMatch(match);
    else toast('That game isn’t there any more.', { type: 'info' });
  } else if (SOLO.includes(params.get('daily'))) {
    const key = params.get('daily');
    const mine = (groupDaily(state.daily).get(todayISO())?.[key] ?? {})[state.profile.id];
    if (mine) {
      refs.daily.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      toast(`You’ve had today’s ${GAMES[key].title.toLowerCase()} try. Tomorrow brings a new one.`, { type: 'info' });
    } else {
      playSolo(key, { daily: true });
    }
  } else if (SOLO.includes(params.get('play'))) {
    playSolo(params.get('play'));
  } else if (url.hash === '#daily') {
    refs.daily.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }
}

export async function initGamesPage() {
  await requireSession();
  const profile = await requireActiveProfile();
  state.profile = profile;
  applyProfileTheme(profile.id);
  sound.load();
  mountGreeting(profile);

  document.body.prepend(topbar({
    profile,
    current: 'games.html',
    onSwitchProfile: () => goTo(PICKER_PAGE),
    onSignOut: signOut,
  }));

  refs = {
    grid: document.getElementById('game-grid'),
    daily: document.getElementById('daily'),
    matches: document.getElementById('matches'),
    history: document.getElementById('history'),
    historyWrap: document.getElementById('history-wrap'),
    historyCount: document.getElementById('history-count'),
  };
  document.getElementById('profile-name').textContent = profile.name;

  renderLoading();
  watchTheme();

  try {
    await loadAll();
  } catch (error) {
    renderFailure(error);
    return;
  }
  renderAll();

  setInterval(pollMatches, 20_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !activeStage) {
      pollMatches();
      // A new day may have started while the app sat in the background.
      renderDaily();
    }
  });

  // Deep links from elsewhere (and from the bell): ?play=fishing, ?daily=archery, ?match=<id>, #daily.
  openFromLink(window.location.href);
  window.addEventListener('streak:open-notification', (event) => {
    if (activeStage) return;
    const url = new URL(event.detail.href, window.location.href);
    if (!url.pathname.endsWith('/games.html')) return;
    event.preventDefault();
    openFromLink(url.href);
  });
}
