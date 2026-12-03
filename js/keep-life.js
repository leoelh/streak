/**
 * Kindlekeep's living village: the people, animals and weather round a keep.
 *
 * One `createVillage()` per scene. It owns a fixed pool of villagers, made
 * once and reused (no objects per frame, no canvases at all: everything is
 * drawn straight onto the scene's canvas with paths and the shared soft
 * blobs). The scene asks it for depth-sorted items each frame (collect),
 * and for the layers round them (drawGround, drawAir, drawLabels, drawSky).
 *
 * Villagers have jobs: miners push carts from the mines to a vault, builders
 * climb the scaffolding of whatever is being upgraded, the keep's real guards
 * (setGuards: the ones trained at its guard posts) keep watch by their post,
 * archer guards on the nearest wall, a smith hammers at a forge, a farmer hoes a field, kids play tag in
 * the square, and the rest wander between buildings. They walk the plot's
 * grid (a breadth-first search round buildings and walls), and the world
 * changes what they do:
 *   - a raid on the keep: the bell rings, flags turn red, everyone runs into
 *     the town hall and the doors shut, guards take torches to the walls;
 *     afterwards they come back out, then repair and sweep (a raid that got a
 *     star) or cheer under confetti (the keep held)
 *   - real time in Morocco: lamps at dusk, home at night, torches
 *   - the owner's day: every habit done is a festival in the square; none
 *     done yet is a sleepy, quieter keep; the streak raises a statue and
 *     feeds a flame on the town hall
 *   - weather every few hours (rain, snow in winter),
 *     and decorations for the dates in BALANCE.village.events
 *
 * Every number is BALANCE.village. Graphics Low keeps fewer villagers (never
 * under 4) and drops weather and most particles; the reactions to a raid
 * always happen. Reduced motion holds everything still.
 */

import { TILE, TILT, drawCharacter } from './keep-art.js?v=110';
import { villagerLook } from './keep-rig.js?v=110';
import { footprint, heightOf } from './keep-art-buildings.js?v=110';
import { rgba, mix, circle, ellipse, line, blob, rrect, paint, hash2, TAU } from './keep-paint.js?v=110';
import { BALANCE } from './keep-balance.js?v=110';
import { VILLAGER_LINES, VILLAGERS, GUARD_NAMES, PERSONALITY_LINES, TIME_LINES, CAT_LINES, TRAVELLERS } from './keep-data.js?v=110';
import { keepSound } from './keep-sound.js?v=110';

const V = BALANCE.village;
const D = TILE * TILT;
const PLOT = BALANCE.land.grid;
const MID = (PLOT - BALANCE.land.open) / 2;                       // where the land open from the start begins
const ROAD = BALANCE.land.road.x + BALANCE.land.road.w / 2;       // the road in from the south, tiles across
const OLD = 20;                                                   // props were placed round a 20-tile plot
const S = (v) => (v <= 0 ? v : v >= OLD ? v + (PLOT - OLD) : (v * PLOT) / OLD);
const M = 3;                     // the margin round the plot that villagers may use
const N = PLOT + 2 * M;          // the pathing grid is N × N tiles, from -M to PLOT + M - 1
const CELLS = N * N;
const PATH_MAX = 200;

const idx = (tx, ty) => (ty + M) * N + (tx + M);
const txOf = (i) => (i % N) - M;
const tyOf = (i) => Math.floor(i / N) - M;
const inGrid = (tx, ty) => tx >= -M && ty >= -M && tx < PLOT + M && ty < PLOT + M;
const cx = (tx) => (tx + 0.5) * TILE;
const cy = (ty) => (ty + 0.5) * D;
const tileAt = (x, y) => idx(Math.max(-M, Math.min(PLOT + M - 1, Math.floor(x / TILE))), Math.max(-M, Math.min(PLOT + M - 1, Math.floor(y / D))));
// A height in tiles as a lift in world pixels (the 3D village turns it back: groundOf in keep-actors.js)
const LIFT = TILE * Math.sqrt(1 - TILT * TILT);

// Scratch for the searches, shared: a search runs to completion, synchronously.
const prev = new Int16Array(CELLS);
const seen = new Uint16Array(CELLS);
const goal = new Uint16Array(CELLS);
const queue = new Int16Array(CELLS);
const dist = new Int32Array(CELLS);
// A binary heap of (cost, tile) for the walking search; stale entries are skipped.
const HEAP = CELLS * 8;
const heapCost = new Int32Array(HEAP);
const heapTile = new Int16Array(HEAP);
let stamp = 1;
let goalStamp = 1;
const STEP = V.paths.step;
const STEP_PATH = V.paths.onPath;

/* ------------------------------------------------------------ the clock -- */

const zoneParts = (() => {
  try {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: V.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return (d) => Object.fromEntries(f.formatToParts(d).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  } catch {
    return (d) => ({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes() });
  }
})();

/** The hour (0–24, with minutes) and date in Morocco right now. */
export function villageClock(date = new Date()) {
  const p = zoneParts(date);
  const pad = (n) => String(n).padStart(2, '0');
  return { hour: (p.hour % 24) + p.minute / 60, month: p.month - 1, iso: `${p.year}-${pad(p.month)}-${pad(p.day)}`, mmdd: `${pad(p.month)}-${pad(p.day)}` };
}

const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);

/** The weather now: changes every slotHours, the same on every device. ?weather= previews one. */
export function weatherAt(date = new Date()) {
  // No rain in the keep (only clear skies, and snow in winter): ?weather=rain shows a clear day
  const forced = params.get('weather');
  if (forced) return { kind: forced === 'rain' ? 'clear' : forced };
  const W = V.weather;
  const slotMs = W.slotHours * 3600000;
  const slot = Math.floor(date.getTime() / slotMs);
  const month = villageClock(date).month;
  const kindOf = (s) => {
    const r = hash2(s, 77);
    if (r >= W.rain) return 'clear';
    return W.snowMonths.includes(month) && hash2(s, 78) < W.snow ? 'snow' : 'clear';
  };
  return { kind: kindOf(slot) };
}

/** Today's decoration, if any (?event= previews one). */
export function eventAt(date = new Date()) {
  const forced = params.get('event');
  if (forced) return forced;
  const { iso, mmdd } = villageClock(date);
  if (V.anniversary && V.anniversary === mmdd) return 'anniversary';
  return V.events.find((e) => iso >= e.from && iso <= e.to)?.key ?? null;
}

/* ------------------------------------------------------------- drawings -- */

const CONFETTI = ['flower1', 'flower2', 'btnGold', 'btnBlue', 'leafLight', 'magic'];

function drawCart(c, x, y, facing, full, P) {
  const fx = x + facing * 11;
  c.save();
  c.translate(fx, y);
  ellipse(c, 0, 1, 9, 2.6, rgba(P.outline, 0.22));
  c.beginPath(); rrect(c, -7, -9, 14, 7, 2); paint(c, rgba(P.wood), P, 1.1);
  line(c, -7, -6, 7, -6, rgba(P.woodDark), 0.8);
  if (full) {
    circle(c, -3, -10, 2.6, rgba(P.btnGold)); circle(c, 2, -11, 2.8, rgba(P.btnGold)); circle(c, 0, -9, 2.2, rgba(P.goldDeep ?? P.btnGold));
  }
  for (const wx of [-4.5, 4.5]) { circle(c, wx, -1.5, 2.6, rgba(P.outline)); circle(c, wx, -1.5, 1.6, rgba(P.woodDark)); }
  line(c, -facing * 7, -7, -facing * 12, -10, rgba(P.woodDark), 1.4);
  c.restore();
}

/** An umbrella over a villager in the rain, in one of the palette's bright colours. */
function drawUmbrella(c, v, P) {
  const x = v.x - v.facing * 2;
  const y = v.y - v.lift - v.size * 1.08;
  const col = [P.btnRed, P.btnBlue, P.btnGold, P.flower2][v.i % 4];
  line(c, x, y, x, y + v.size * 0.55, rgba(P.outline), 1.2);
  c.beginPath(); c.moveTo(x - 9, y + 1); c.quadraticCurveTo(x, y - 10, x + 9, y + 1);
  c.quadraticCurveTo(x + 4.5, y - 1, x, y + 1); c.quadraticCurveTo(x - 4.5, y - 1, x - 9, y + 1); c.closePath();
  paint(c, rgba(col), P, 0.9);
}

/** What a villager's work looks like (keep-rig.js's work poses), by what it's doing. */
const WORK = {
  dig: 'hoe', farm: 'hoe', hammer: 'hammer', forge: 'hammer', sweep: 'sweep', bake: 'knead',
  lift: 'lift', write: 'write', stretch: 'stretch', salute: 'salute',
};
/** What a villager's item is in its hand. */
const HELD = { hammer: 'hammer', broom: 'broom', hoe: 'hoe', torch: 'torch', book: 'book', weights: 'weights', bread: 'loaf' };

/** A villager's look: picked once from its name (the same person every visit), dressed for its job, holding its item. */
function lookOf(v) {
  const held = HELD[v.item] ?? null;
  if (!v.look || v.lookRole !== v.role || v.lookHeld !== held) {
    let seed = 0;
    for (const ch of v.name || `v${v.i}`) seed = (seed * 31 + ch.charCodeAt(0)) % 100003;
    v.look = villagerLook(seed / 100003, v.role === 'messenger' ? 'villager' : v.role, held);
    v.lookRole = v.role;
    v.lookHeld = held;
  }
  return v.look;
}

/** Only the messenger's heart is drawn here now: tools are in the villagers' hands. */
function drawTool(c, v, P, t) {
  if (!v.item || v.item === 'cart') return;
  const hx = v.x + v.facing * v.size * 0.3;
  const hy = v.y - v.lift - v.size * 0.52;
  const swing = v.anim === 'attack' ? Math.sin(v.phase * TAU) * 0.9 : 0;
  c.save();
  c.translate(hx, hy);
  c.rotate(v.facing * (-0.5 + swing));
  if (v.item === 'hammer') {
    line(c, 0, 0, 0, -8, rgba(P.woodDark), 1.6);
    c.beginPath(); rrect(c, -3, -11, 6, 3.4, 1); paint(c, rgba(P.stone), P, 0.9);
  } else if (v.item === 'broom') {
    line(c, 0, 2, 0, -11, rgba(P.wood), 1.4);
    c.beginPath(); c.moveTo(-3, 2); c.lineTo(3, 2); c.lineTo(4, 7); c.lineTo(-4, 7); c.closePath(); paint(c, rgba(P.flower2), P, 0.7);
  } else if (v.item === 'hoe') {
    line(c, 0, 4, 0, -12, rgba(P.wood), 1.4);
    line(c, 0, -12, 4, -10, rgba(P.stone), 2);
  } else if (v.item === 'torch') {
    line(c, 0, 2, 0, -9, rgba(P.woodDark), 1.8);
    const f = 1 + Math.sin(t * 17 + v.i) * 0.12;
    blob(c, 0, -12, 6 * f, 7 * f, P.fire, 0.8);
    blob(c, 0, -11.5, 3 * f, 3.6 * f, P.fireCore, 0.95);
  } else if (v.item === 'book') {
    c.rotate(-v.facing * (-0.5 + swing));
    c.beginPath(); rrect(c, -4, -6, 8, 6, 1); paint(c, rgba(P.btnRed), P, 0.8);
    line(c, 0, -6, 0, 0, rgba(P.white), 0.9);
  } else if (v.item === 'weights') {
    c.rotate(-v.facing * (-0.5 + swing));
    const up = v.anim === 'attack' ? Math.sin(v.phase * Math.PI) * 9 : 0;
    line(c, -8, -4 - up, 8, -4 - up, rgba(P.outline), 1.6);
    c.beginPath(); c.ellipse(-8, -4 - up, 1.8, 3.4, 0, 0, TAU); paint(c, rgba(P.outline), P, 0.6);
    c.beginPath(); c.ellipse(8, -4 - up, 1.8, 3.4, 0, 0, TAU); paint(c, rgba(P.outline), P, 0.6);
  } else if (v.item === 'bread') {
    c.rotate(v.facing * 0.5);
    c.beginPath(); c.ellipse(0, -4, 5, 2.6, 0, 0, TAU); paint(c, rgba(P.dirtLight), P, 0.9);
    line(c, -2, -5, -1, -3, rgba(P.dirtDark), 0.8); line(c, 1, -5, 2, -3, rgba(P.dirtDark), 0.8);
  } else if (v.item === 'heart') {
    c.rotate(-v.facing * (-0.5 + swing));
    heart(c, 0, -14 - Math.abs(Math.sin(t * 4)) * 2, 4.2, rgba(P.flower2), P);
  }
  c.restore();
}

function heart(c, x, y, r, fill, P) {
  c.beginPath();
  c.moveTo(x, y + r);
  c.bezierCurveTo(x - r * 1.6, y - r * 0.2, x - r * 0.6, y - r * 1.4, x, y - r * 0.5);
  c.bezierCurveTo(x + r * 0.6, y - r * 1.4, x + r * 1.6, y - r * 0.2, x, y + r);
  c.closePath();
  paint(c, fill, P, 0.9);
}

function drawCottage(c, p, P, lit, t) {
  const { x, y } = p;   // foot, front middle
  ellipse(c, x + 3, y + 1, 26, 6, rgba(P.outline, 0.2));
  c.beginPath(); rrect(c, x - 22, y - 22, 44, 22, 2); paint(c, rgba(p.variant ? P.stoneLight : P.woodLight), P, 1.3);
  c.beginPath(); c.moveTo(x - 27, y - 20); c.lineTo(x, y - 40); c.lineTo(x + 27, y - 20); c.closePath();
  paint(c, rgba(p.variant ? P.roofAlt : P.roof), P, 1.3);
  c.beginPath(); rrect(c, x + 10, y - 44, 6, 12, 1); paint(c, rgba(P.stone), P, 1);
  c.beginPath(); rrect(c, x - 5, y - 13, 10, 13, 4); paint(c, rgba(P.woodDark), P, 1);
  c.beginPath(); rrect(c, x - 18, y - 16, 8, 7, 1.5); paint(c, rgba(lit ? P.fireCore : mix(P.waterLight, P.white, 0.3)), P, 0.9);
  c.beginPath(); rrect(c, x + 10, y - 16, 8, 7, 1.5); paint(c, rgba(lit ? P.fireCore : mix(P.waterLight, P.white, 0.3)), P, 0.9);
}

function drawForge(c, p, P, t, hot) {
  const { x, y } = p;
  ellipse(c, x + 2, y + 1, 15, 4, rgba(P.outline, 0.22));
  c.beginPath(); rrect(c, x - 13, y - 14, 18, 14, 3); paint(c, rgba(P.stoneDark), P, 1.2);
  const glow = 0.7 + Math.sin(t * 5) * 0.15 + hot * 0.3;
  c.beginPath(); rrect(c, x - 10, y - 13, 12, 5, 2); paint(c, rgba(mix(P.fire, P.fireCore, glow * 0.5)), P, 0.8);
  blob(c, x - 4, y - 12, 9 + hot * 6, 6 + hot * 4, P.fire, 0.35 * glow);
  c.beginPath(); rrect(c, x + 6, y - 8, 9, 3.4, 1.2); paint(c, rgba(P.stone), P, 0.9);
  c.beginPath(); rrect(c, x + 8.5, y - 5, 4, 5, 1); paint(c, rgba(P.stoneDark), P, 0.9);
}

/** The long table set out in the square at lunchtime: a cloth, loaves, a jug. */
function drawTable(c, x, y, P) {
  ellipse(c, x + 3, y + 3, 50, 7, rgba(P.outline, 0.2));
  for (const lx of [x - 38, x + 38]) { line(c, lx, y + 2, lx, y - 7, rgba(P.outline), 2.6); line(c, lx, y + 2, lx, y - 7, rgba(P.woodDark), 1.4); }
  c.beginPath(); rrect(c, x - 44, y - 12, 88, 7, 2); paint(c, rgba(P.wood), P, 1.1);
  c.beginPath(); rrect(c, x - 40, y - 13, 80, 5, 2); c.fillStyle = rgba(P.white, 0.9); c.fill();
  for (let k = 0; k < 4; k += 1) { c.beginPath(); c.ellipse(x - 30 + k * 20, y - 14, 4.5, 2.2, 0, 0, TAU); paint(c, rgba(P.dirtLight), P, 0.8); }
  c.beginPath(); rrect(c, x - 2, y - 21, 5, 8, 1.5); paint(c, rgba(P.btnBlue), P, 0.8);
}

function drawLamp(c, p, P, on) {
  const { x, y } = p;
  ellipse(c, x, y + 1, 5, 1.6, rgba(P.outline, 0.25));
  line(c, x, y, x, y - 26, rgba(P.outline), 2.6);
  line(c, x, y, x, y - 26, rgba(P.woodDark), 1.4);
  c.beginPath(); rrect(c, x - 3.5, y - 33, 7, 8, 2); paint(c, rgba(on ? P.fireCore : P.stoneLight), P, 1);
}

function drawStatue(c, p, P, tier, color, t) {
  const { x, y } = p;
  const gold = tier >= 4;
  const stone = gold ? P.btnGold : tier >= 3 ? mix(P.stoneLight, P.white, 0.3) : P.stoneLight;
  const deep = gold ? (P.goldDeep ?? P.btnGold) : P.stone;
  ellipse(c, x + 2, y + 1, 14, 4, rgba(P.outline, 0.22));
  if (gold) blob(c, x, y - 26, 26, 30, P.glow, 0.35 + Math.sin(t * 2) * 0.08);
  const plinthH = tier >= 3 ? 10 : 7;
  c.beginPath(); rrect(c, x - 11, y - plinthH, 22, plinthH, 2); paint(c, rgba(tier >= 2 ? deep : P.stoneDark), P, 1.1);
  if (tier >= 2) line(c, x - 10, y - plinthH + 2.5, x + 10, y - plinthH + 2.5, rgba(P.btnGold), 1.4);
  const top = y - plinthH;
  c.beginPath(); c.moveTo(x - 6, top); c.lineTo(x - 4.5, top - 15); c.lineTo(x + 4.5, top - 15); c.lineTo(x + 6, top); c.closePath();
  paint(c, rgba(stone), P, 1.1);
  line(c, x - 4.5, top - 13, x + 5, top - 4, rgba(color), 2.2);   // a sash in the owner's colour
  c.beginPath(); c.arc(x, top - 19, 4.4, 0, TAU); paint(c, rgba(stone), P, 1.1);
  if (tier >= 3) {   // laurels
    for (const s of [-1, 1]) { c.beginPath(); c.ellipse(x + s * 3.6, top - 21, 2.4, 1.2, s * 0.7, 0, TAU); paint(c, rgba(gold ? P.leafLight : P.leaf), P, 0.6); }
  }
  if (gold && Math.sin(t * 3) > 0.7) circle(c, x + 6, top - 24, 1.4, rgba(P.white, 0.9));
}

function drawFlame(c, x, y, s, P, t) {
  const w = Math.sin(t * 9) * 1.4;
  blob(c, x, y - 8 * s, 14 * s, 16 * s, P.fire, 0.5);
  c.beginPath();
  c.moveTo(x - 6 * s, y);
  c.quadraticCurveTo(x - 7 * s, y - 10 * s, x + w * s, y - 20 * s);
  c.quadraticCurveTo(x + 7 * s, y - 10 * s, x + 6 * s, y);
  c.closePath();
  paint(c, rgba(P.fire), P, 1);
  c.beginPath();
  c.moveTo(x - 3 * s, y);
  c.quadraticCurveTo(x - 3.5 * s, y - 6 * s, x + w * 0.6 * s, y - 12 * s);
  c.quadraticCurveTo(x + 3.5 * s, y - 6 * s, x + 3 * s, y);
  c.closePath();
  c.fillStyle = rgba(P.fireCore); c.fill();
}

function drawBell(c, x, y, swing, P) {
  line(c, x - 7, y - 8, x + 7, y - 8, rgba(P.woodDark), 2);
  c.save();
  c.translate(x, y - 8);
  c.rotate(swing);
  c.beginPath(); c.moveTo(-4, 9); c.quadraticCurveTo(-4, 1, 0, 1); c.quadraticCurveTo(4, 1, 4, 9); c.closePath();
  paint(c, rgba(P.btnGold), P, 1);
  circle(c, 0, 10, 1.4, rgba(P.outline));
  c.restore();
}

function drawDoors(c, x, y, P) {
  c.beginPath(); rrect(c, x - 8, y - 17, 16, 17, 3); paint(c, rgba(P.woodDark), P, 1.2);
  line(c, x, y - 17, x, y, rgba(P.outline), 1);
  line(c, x - 8, y - 9, x + 8, y - 9, rgba(P.stone), 2.2);
}

function drawCat(c, x, y, P, t) {
  const tail = Math.sin(t * 2.2) * 4;
  c.beginPath(); c.moveTo(x + 5, y - 2); c.quadraticCurveTo(x + 11, y - 3 + tail * 0.3, x + 10 + tail * 0.4, y - 11); c.lineWidth = 2.2; c.strokeStyle = rgba(P.outline); c.stroke();
  c.beginPath(); c.ellipse(x, y - 4, 6, 4.4, 0, 0, TAU); paint(c, rgba(P.woodDark), P, 1);
  c.beginPath(); c.arc(x - 4, y - 9, 3.6, 0, TAU); paint(c, rgba(P.woodDark), P, 1);
  for (const s of [-1, 1]) { c.beginPath(); c.moveTo(x - 4 + s * 1.2, y - 11); c.lineTo(x - 4 + s * 3.4, y - 14.5); c.lineTo(x - 4 + s * 3.6, y - 10.6); c.closePath(); paint(c, rgba(P.woodDark), P, 0.8); }
  if (Math.sin(t * 0.7) > -0.9) { circle(c, x - 5.3, y - 9.4, 0.7, rgba(P.eye)); circle(c, x - 2.7, y - 9.4, 0.7, rgba(P.eye)); }
}

function drawChicken(c, h, P, t) {
  const peck = h.peck > 0 ? Math.sin(h.peck * 12) * 2 : 0;
  c.save();
  c.translate(h.x, h.y);
  if (h.facing < 0) c.scale(-1, 1);
  ellipse(c, 0, 0.6, 5, 1.6, rgba(P.outline, 0.2));
  c.beginPath(); c.ellipse(0, -4, 5, 3.8, 0, 0, TAU); paint(c, rgba(P.white), P, 0.9);
  c.beginPath(); c.arc(4, -7 + peck, 2.4, 0, TAU); paint(c, rgba(P.white), P, 0.9);
  circle(c, 4.2, -9.6 + peck, 1.2, rgba(P.btnRed));
  c.beginPath(); c.moveTo(6, -7 + peck); c.lineTo(8, -6.4 + peck); c.lineTo(6, -6 + peck); c.closePath(); c.fillStyle = rgba(P.btnGold); c.fill();
  line(c, -1, -0.6, -1, 0.6, rgba(P.btnGold), 0.9);
  line(c, 1.4, -0.6, 1.4, 0.6, rgba(P.btnGold), 0.9);
  c.restore();
}

function drawCoinPile(c, x, y, fill, P) {
  const n = Math.round(Math.max(0, Math.min(1, fill)) * 10);
  let k = 0;
  for (let row = 0; row < 4 && k < n; row += 1) {
    for (let col = 0; col < 4 - row && k < n; col += 1, k += 1) {
      const px = x + (col - (3 - row) / 2) * 4.6;
      const py = y - row * 3.4;
      circle(c, px, py + 0.6, 2.7, rgba(P.outline, 0.8));
      circle(c, px, py, 2.4, rgba(P.btnGold));
      circle(c, px - 0.7, py - 0.8, 0.7, rgba(P.white, 0.8));
    }
  }
}

function drawField(c, f, P, t) {
  c.beginPath(); rrect(c, f.x, f.y, f.w, f.d, 6); paint(c, rgba(mix(P.dirt, P.dirtDark, 0.3)), P, 1.1);
  for (let r = 0; r < 4; r += 1) {
    const y = f.y + 8 + r * ((f.d - 14) / 3);
    line(c, f.x + 6, y, f.x + f.w - 6, y, rgba(P.dirtDark), 1.4);
    for (let i = 0; i < 4; i += 1) {
      const x = f.x + 11 + i * ((f.w - 22) / 3);
      const sway = Math.sin(t * 1.6 + r + i) * 0.8;
      c.beginPath(); c.ellipse(x + sway, y - 3, 2.4, 3.6, sway * 0.2, 0, TAU); paint(c, rgba(P.leafLight), P, 0.6);
    }
  }
}

function drawGarland(c, a, b, kind, P, t, lit) {
  const sag = 12;
  const at = (k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k + Math.sin(Math.PI * k) * sag });
  c.beginPath();
  for (let i = 0; i <= 12; i += 1) { const p = at(i / 12); if (i) c.lineTo(p.x, p.y); else c.moveTo(p.x, p.y); }
  c.lineWidth = 1; c.strokeStyle = rgba(P.outline, 0.8); c.stroke();
  const n = V.festival.lanterns;
  for (let i = 1; i < n; i += 1) {
    const p = at(i / n);
    const sw = Math.sin(t * 2 + i) * 1.2;
    if (kind === 'eid') {
      c.beginPath(); c.moveTo(p.x - 3.5, p.y); c.lineTo(p.x + 3.5, p.y); c.lineTo(p.x + sw * 0.3, p.y + 8); c.closePath();
      paint(c, rgba(P[CONFETTI[i % CONFETTI.length]]), P, 0.7);
    } else if (kind === 'anniversary') {
      heart(c, p.x + sw * 0.3, p.y + 4, 3, rgba(i % 2 ? P.flower2 : P.btnRed), P);
    } else if (kind === 'ramadan') {
      // a fanous: a little star-topped lantern
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x + 3.4, p.y + 4); c.lineTo(p.x + 2.4, p.y + 11); c.lineTo(p.x - 2.4, p.y + 11); c.lineTo(p.x - 3.4, p.y + 4); c.closePath();
      paint(c, rgba(lit ? P.fireCore : mix(P.btnGold, P.white, 0.2)), P, 0.8);
      if (lit) blob(c, p.x, p.y + 6, 8, 8, P.glow, 0.55);
    } else {
      // festival lanterns, round and warm
      c.beginPath(); c.ellipse(p.x + sw * 0.3, p.y + 5, 3.4, 4.2, 0, 0, TAU);
      paint(c, rgba(i % 2 ? P.btnRed : P.btnGold), P, 0.8);
      if (lit) blob(c, p.x, p.y + 5, 8, 8, P.glow, 0.5);
    }
  }
}

function drawCrescent(c, x, y, P) {
  line(c, x, y + 7, x, y + 16, rgba(P.woodDark), 1.6);
  // the outer edge, then back along an inner arc: a crescent with no fill behind it
  c.beginPath();
  c.arc(x, y, 6, Math.PI * 0.3, Math.PI * 1.7, false);
  c.arc(x + 2.8, y, 4.6, Math.PI * 1.62, Math.PI * 0.38, true);
  c.closePath();
  paint(c, rgba(P.btnGold), P, 0.9);
  circle(c, x + 5.5, y - 1, 1.5, rgba(P.btnGold));
}

function drawBubble(c, x, y, text, P, k, title = '') {
  const size = 10.5 * k;
  c.font = `${size}px ${P.font}`;
  let w = c.measureText(text).width + 12 * k;
  if (title) { c.font = `${size * 0.95}px ${P.game}`; w = Math.max(w, c.measureText(title).width + 12 * k); c.font = `${size}px ${P.font}`; }
  const h = size + 9 * k + (title ? size * 1.05 : 0);
  const bx = x - w / 2;
  const by = y - h - 6 * k;
  c.beginPath(); rrect(c, bx, by, w, h, 6 * k);
  c.fillStyle = rgba(P.white, 0.96); c.fill();
  c.lineWidth = 1.2 * k; c.strokeStyle = rgba(P.outline); c.stroke();
  c.beginPath(); c.moveTo(x - 4 * k, by + h); c.lineTo(x, by + h + 5 * k); c.lineTo(x + 4 * k, by + h); c.closePath();
  c.fillStyle = rgba(P.white, 0.96); c.fill();
  c.fillStyle = rgba(P.outline);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  if (title) {
    c.font = `${size * 0.95}px ${P.game}`;
    c.fillStyle = rgba(P.btnRed);
    c.fillText(title, x, by + 4.5 * k + size * 0.5);
    c.font = `${size}px ${P.font}`;
    c.fillStyle = rgba(P.outline);
    c.fillText(text, x, by + h - 4.5 * k - size * 0.5);
    return;
  }
  c.fillText(text, x, by + h / 2 + 0.5);
}

/* ------------------------------------------------------------- the cats -- */

/*
 * Rio (black, a white chest and white paw tips, green eyes) and Leah (white,
 * orange ears, an orange patch on her back and an orange tail, amber eyes).
 * Paths only, on the scene's canvas; poses: walking, sitting, napping or
 * curled up.
 */
function drawPetCat(c, cat, P, t) {
  const rio = cat.coat === 'black';
  const body = rio ? mix(P.outline, P.ink ?? P.outline, 0.35) : P.white;
  const orange = mix(P.fire, P.btnGold, 0.35);
  const eye = cat.eyes === 'green' ? P.leafLight : P.btnGold;
  const x = cat.x;
  const y = cat.y - cat.lift;
  const f = cat.facing;
  ellipse(c, x + 1, cat.y + 1, 7, 2, rgba(P.outline, cat.lift > 2 ? 0 : 0.25));
  c.save();
  c.translate(x, y);
  // cats stand about a quarter of a person high
  c.scale((cat.size ?? 1) * 0.72, (cat.size ?? 1) * 0.72);
  if (f < 0) c.scale(-1, 1);
  const pose = cat.pose === 'trot' || cat.pose === 'leap' ? 'run' : cat.pose === 'curl' ? 'curl' : cat.pose === 'walk' || cat.pose === 'run' ? cat.pose : 'sit';
  if (pose === 'curl') {
    // a round loaf with the tail wrapped round the front
    c.beginPath(); c.ellipse(0, -3.6, 7.5, 4.6, 0, 0, TAU); paint(c, rgba(body), P, 1);
    if (!rio) { c.beginPath(); c.ellipse(-1.5, -5.6, 3.8, 2, 0, 0, TAU); c.fillStyle = rgba(orange); c.fill(); }
    c.beginPath(); c.arc(4.6, -4.6, 3.2, 0, TAU); paint(c, rgba(body), P, 1);
    for (const s of [-1, 1]) { c.beginPath(); c.moveTo(4.6 + s * 1.2, -7); c.lineTo(4.6 + s * 2.8, -9.6); c.lineTo(4.6 + s * 3.2, -6.4); c.closePath(); paint(c, rgba(rio ? body : orange), P, 0.7); }
    c.beginPath(); c.moveTo(-7, -2); c.quadraticCurveTo(-2, 2.4, 6, 0); c.lineWidth = 2.4; c.strokeStyle = rgba(P.outline); c.stroke();
    c.lineWidth = 1.4; c.strokeStyle = rgba(rio ? body : orange); c.stroke();
    line(c, 3.4, -4.6, 4.4, -4.4, rgba(P.outline), 0.8); line(c, 5.2, -4.4, 6.2, -4.6, rgba(P.outline), 0.8);   // eyes shut
    c.restore();
    return;
  }
  const walking = pose === 'walk' || pose === 'run';
  const step = walking ? Math.sin(t * (pose === 'run' ? 22 : 12) + cat.i) : 0;
  const sit = pose === 'sit' || pose === 'nap';
  // tail
  const sway = Math.sin(t * 2.4 + cat.i * 2) * 2.4;
  c.beginPath();
  if (sit) { c.moveTo(-4, -1.5); c.quadraticCurveTo(-10, -1, -8 + sway * 0.4, 1.6); }
  else { c.moveTo(-6, -6); c.quadraticCurveTo(-12, -9 + sway * 0.4, -11 + sway * 0.6, -15); }
  c.lineWidth = 2.6; c.strokeStyle = rgba(P.outline); c.stroke();
  c.lineWidth = 1.5; c.strokeStyle = rgba(rio ? body : orange); c.stroke();
  // legs, then the body
  if (!sit) {
    for (const [lx, k] of [[-4, 1], [3.6, -1]]) {
      line(c, lx, -3, lx + step * k * 1.6, 0, rgba(P.outline), 2.4);
      line(c, lx, -3, lx + step * k * 1.6, 0, rgba(body), 1.3);
      if (rio) circle(c, lx + step * k * 1.6, 0, 0.9, rgba(P.white));
    }
  }
  if (sit) { c.beginPath(); c.ellipse(-0.5, -5, 4.6, 5.4, 0, 0, TAU); paint(c, rgba(body), P, 1); }
  else { c.beginPath(); c.ellipse(0, -5.6, 7, 3.8, 0, 0, TAU); paint(c, rgba(body), P, 1); }
  if (!rio) { c.beginPath(); c.ellipse(sit ? -1.6 : -1.5, sit ? -7.4 : -7.6, sit ? 2.6 : 3.6, 1.8, 0, 0, TAU); c.fillStyle = rgba(orange); c.fill(); }
  if (rio) { c.beginPath(); c.ellipse(sit ? 2 : 4.4, sit ? -4.6 : -4.8, 1.8, 2.4, 0, 0, TAU); c.fillStyle = rgba(P.white); c.fill(); }
  if (sit && rio) { circle(c, 1.4, -0.4, 0.9, rgba(P.white)); circle(c, 3.2, -0.4, 0.9, rgba(P.white)); }
  // head and ears
  const hx = sit ? 2.4 : 6;
  const hy = sit ? -11 : -8.6;
  c.beginPath(); c.arc(hx, hy, 3.6, 0, TAU); paint(c, rgba(body), P, 1);
  for (const s of [-1, 1]) {
    c.beginPath(); c.moveTo(hx + s * 1.3, hy - 2.4); c.lineTo(hx + s * 3.2, hy - 6); c.lineTo(hx + s * 3.6, hy - 1.8); c.closePath();
    paint(c, rgba(rio ? body : orange), P, 0.8);
  }
  if (pose === 'nap') {
    line(c, hx - 1.8, hy, hx - 0.6, hy + 0.3, rgba(P.outline), 0.8);
    line(c, hx + 0.8, hy + 0.3, hx + 2, hy, rgba(P.outline), 0.8);
  } else if (Math.sin(t * 0.9 + cat.i * 3) > -0.92) {
    circle(c, hx - 1.2, hy - 0.2, 0.95, rgba(eye));
    circle(c, hx + 1.4, hy - 0.2, 0.95, rgba(eye));
    circle(c, hx - 1.2, hy - 0.2, 0.4, rgba(P.outline));
    circle(c, hx + 1.4, hy - 0.2, 0.4, rgba(P.outline));
  }
  c.restore();
  // a butterfly just ahead while she's chasing one
  if (cat.doing === 'chase') {
    const bx = x + f * 12 + Math.sin(t * 5) * 4;
    const by = y - 14 + Math.cos(t * 7) * 4;
    const flap = Math.abs(Math.sin(t * 18)) * 2.6 + 0.6;
    c.beginPath(); c.ellipse(bx - 1.6, by, flap, 2.2, 0.4, 0, TAU); c.ellipse(bx + 1.6, by, flap, 2.2, -0.4, 0, TAU);
    c.fillStyle = rgba(P.flower2); c.fill();
  }
}

/* ------------------------------------------------- pets and the merchant -- */

/** A dog, a goat or a horse: simple shapes on the scene's canvas, by kind. */
function drawPet(c, pet, P, t) {
  const walking = pet.moving;
  const step = walking ? Math.sin(t * 12 + pet.i) : 0;
  c.save();
  c.translate(pet.x, pet.y);
  if (pet.facing < 0) c.scale(-1, 1);
  const s = pet.kind === 'horse' ? 1.7 : pet.kind === 'goat' ? 1.05 : 1;
  c.scale(s, s);
  ellipse(c, 1, 0.6, 8, 2, rgba(P.outline, 0.22));
  const coat = pet.kind === 'dog' ? P.dirtLight : pet.kind === 'goat' ? P.white : P.woodDark;
  const dark = pet.kind === 'dog' ? P.woodDark : pet.kind === 'goat' ? P.stone : P.outline;
  for (const [lx, k] of [[-4, 1], [4, -1]]) {
    line(c, lx, -4, lx + step * k * 1.5, 0, rgba(P.outline), 2.4);
    line(c, lx, -4, lx + step * k * 1.5, 0, rgba(coat), 1.3);
  }
  // tail
  const wag = pet.kind === 'dog' ? Math.sin(t * 14) * 2 : Math.sin(t * 3) * 0.8;
  line(c, -6, -6, -9, -9 + wag * 0.4, rgba(P.outline), 2.4);
  line(c, -6, -6, -9, -9 + wag * 0.4, rgba(pet.kind === 'horse' ? P.outline : coat), 1.3);
  c.beginPath(); c.ellipse(0, -6.5, 7, 3.8, 0, 0, TAU); paint(c, rgba(coat), P, 1);
  // head on a neck
  const hx = pet.kind === 'horse' ? 7 : 6;
  const hy = pet.kind === 'horse' ? -12 : -9.5;
  if (pet.kind === 'horse') { line(c, 5, -8, hx, hy, rgba(P.outline), 4.2); line(c, 5, -8, hx, hy, rgba(coat), 3); }
  c.beginPath(); c.ellipse(hx + 1, hy, pet.kind === 'horse' ? 3.6 : 3.2, 2.6, 0.2, 0, TAU); paint(c, rgba(coat), P, 1);
  if (pet.kind === 'dog') { c.beginPath(); c.ellipse(hx - 0.5, hy - 1, 1.4, 2.6, -0.4, 0, TAU); c.fillStyle = rgba(dark); c.fill(); }
  if (pet.kind === 'goat') { line(c, hx, hy - 2, hx - 2, hy - 5, rgba(P.stoneDark), 1.2); line(c, hx + 2.6, hy + 2, hx + 2.6, hy + 4, rgba(P.stone), 1); }
  if (pet.kind === 'horse') { line(c, 4, -10, 6.5, -14, rgba(P.outline), 1.6); }   // a mane
  circle(c, hx + 2, hy - 0.6, 0.7, rgba(P.outline));
  c.restore();
}

/** The travelling merchant's wagon: a striped canvas top on wheels, crates on the step. */
function drawWagon(c, x, y, P, t) {
  ellipse(c, x + 3, y + 2, 24, 5, rgba(P.outline, 0.22));
  c.beginPath(); rrect(c, x - 20, y - 14, 40, 10, 2); paint(c, rgba(P.wood), P, 1.1);
  c.beginPath(); c.moveTo(x - 20, y - 14); c.quadraticCurveTo(x, y - 40, x + 20, y - 14); c.closePath();
  paint(c, rgba(P.btnBlue), P, 1.1);
  for (let k = -1; k <= 1; k += 2) { c.beginPath(); c.moveTo(x + k * 7, y - 14); c.quadraticCurveTo(x + k * 7, y - 30, x + k * 3, y - 33); c.lineWidth = 2.4; c.strokeStyle = rgba(P.white, 0.9); c.stroke(); }
  for (const wx of [x - 12, x + 12]) { circle(c, wx, y - 2, 5, rgba(P.outline)); circle(c, wx, y - 2, 3.6, rgba(P.woodDark)); circle(c, wx, y - 2, 1, rgba(P.outline)); }
  c.beginPath(); rrect(c, x + 14, y - 10, 9, 7, 1.4); paint(c, rgba(P.woodLight), P, 0.9);
  circle(c, x + 16, y - 11.5, 1.8, rgba(P.btnRed)); circle(c, x + 20, y - 11.5, 1.8, rgba(P.btnGold));
  // a pennant that flutters
  line(c, x - 18, y - 22, x - 18, y - 34, rgba(P.woodDark), 1.2);
  c.beginPath(); c.moveTo(x - 18, y - 34); c.lineTo(x - 9 + Math.sin(t * 6) * 1.5, y - 32); c.lineTo(x - 18, y - 30); c.closePath(); c.fillStyle = rgba(P.btnGold); c.fill();
}

/* ------------------------------------------------------------ the village -- */

/**
 * mode: 'own' (my keep: everything), 'scout' (someone else's: they go about
 * their day, no mood), 'raid' (a battle: they run into the town hall).
 */
export function createVillage({ mode: startMode = 'own', wild: startWild = false } = {}) {
  let mode = startMode;
  // A Wild lands camp: no villagers, cats, chickens or passers-by, only its skeleton garrison (setWild)
  let wild = startWild;
  let focus = null;           // a tapped cat, for the camera (tapFocus)
  const raid = mode === 'raid';
  const blocked = new Uint8Array(CELLS);   // 1 building, 2 wall, 3 a prop, 4 something low (a bench, a flower bed)
  const onPath = new Uint8Array(CELLS);    // 1 where a stone path runs: cheaper to plan along, quicker to walk
  // How high a cat stands on a tile it can jump onto (walls and low things, tiles; 0 is the ground)
  const perchH = new Float32Array(CELLS);
  let perches = [];                        // tiles a cat may nap on
  let buildings = [];
  let townHall = null;
  let houses = [];        // where villagers live (cottages by the road until there are any)
  let bakery = null;
  let smithy = null;      // the blacksmith: the smith works there instead of at the forge
  let hut = null;         // the builder's hut: builders rest there between jobs
  let farms = [];         // farm fields: the farmers tend them instead of the field by the road
  let market = null;
  let tavern = null;      // the village gathers here in the evening
  let hall = null;        // the hero hall: the heroes wait outside it
  let library = null;     // habit buildings: reading, lifting, writing, praying
  let training = null;
  let mosque = null;
  let scribe = null;
  let heroes = [];        // [{ key, level, home }] to show there
  let evening = false;
  let friday = false;
  let dayPart = 'day';     // 'sunrise' | 'day' | 'lunch' | 'sunset' | 'night'
  let testHour = null;     // tests move the clock (?debug=1)
  let nextZzz = 0;
  let nextChat = 6;
  let nextTavernNote = 0;
  let mines = [];
  let stores = [];
  let wallSpots = [];
  let perimeter = [];
  let props = { cottages: [], forge: null, statue: null, lamps: [], square: null, field: null, smithSpot: -1 };
  const propItems = [];
  let wallet = { gold: 0, cap: 1 };
  let mood = { total: 0, done: 0, streak: 0, color: [200, 80, 40] };
  let alarm = raid;
  let reaction = null;      // { kind, until }
  let lastT = null;
  let now = 0;              // seconds, this village's own clock
  let clock = villageClock();
  let clockAt = -1;
  let weather = weatherAt();
  let event = eventAt();
  let night = false;
  let low = false;
  let bellUntil = 0;
  let nextBell = 0;
  let nextNote = 0;
  let nextConfetti = 0;
  let nextAmbient = 3;
  const pokes = new Map();   // building id -> { spin, until, squashUntil }
  const glowPool = [];
  let glowCount = 0;
  const cur = { P: null, t: 0, scale: 1 };

  /* --- the pool --- */

  // The villagers (the last is the messenger's), then a slot for each guard shown,
  // then the passers-by's.
  const GUARD_FROM = V.villagers.max + 2;
  const MESSENGER = V.villagers.max;
  const GUEST = V.villagers.max + 1;
  const PASSER_FROM = GUARD_FROM + V.guards.shown;
  let guardList = [];
  const pool = [];
  for (let i = 0; i < PASSER_FROM + V.passersby.count; i += 1) {
    const v = {
      i, role: 'villager', variant: i % 4, size: V.villagers.size, key: 'villager',
      x: cx(PLOT / 2), y: cy(PLOT / 2 + 2), facing: 1, lift: 0, liftTo: 0, ox: ((i * 37) % 11) - 5, oy: ((i * 53) % 7) - 3,
      active: false, hidden: false, where: null, path: new Int16Array(PATH_MAX), pathLen: 0, pathAt: 0,
      doing: null, target: null, timer: 0, anim: 'idle', phase: 0, rate: 1.4, item: null, full: false,
      bubble: '', bubbleUntil: 0, leg: 0, free: false, emergeAt: 0, speedK: 1, y0: 0,
      draw: null, messenger: false,
      name: '', personality: 'cheerful',
    };
    const who = i < GUARD_FROM ? VILLAGERS[i % VILLAGERS.length] : GUARD_NAMES[(i - GUARD_FROM) % GUARD_NAMES.length];
    v.name = who.name;
    v.personality = who.personality;
    v.draw = (c) => drawVillager(c, v);
    pool.push(v);
  }
  // Pets that come with the streak (BALANCE.village.pets), and the merchant's wagon
  const pets = ['dog', 'goat', 'horse'].map((kind, i) => ({ kind, i, x: cx(PLOT / 2 + i * 2), y: cy(PLOT / 2 + 5), tx: 0, ty: 0, facing: 1, wait: i, moving: false, y0: 0, draw: null, on: false }));
  for (const pet of pets) pet.draw = (c) => drawPet(c, pet, cur.P, cur.t);
  let merchantHere = false;
  let onMerchant = null;
  let guestLeaves = 0;
  let nextPasser = 4;
  // Rio and Leah: only in the owner's keep (setCats)
  let catsOn = false;
  let population = null;   // how many live here (game_village), or null to count by the buildings
  let happiness = 50;      // 0–100 (game_village): glum and grey below `unhappy`, a spring in their step from `happy`
  const cats = V.cats.list.map((d, i) => ({
    ...d, i, isCat: true, size: V.cats.size, x: cx(PLOT / 2 + i), y: cy(PLOT / 2 + 3), facing: 1, lift: 0,
    pose: 'sit', doing: 'sit', timer: 1 + i * 1.5, hidden: false, y0: 0, draw: null, bubbleUntil: 0, line: '',
    // walking the grid (like a villager), how high it stands (tiles: on a wall, a bench), a jump under way
    path: new Int16Array(PATH_MAX), pathLen: 0, pathAt: 0, h: 0, jump: null, gait: 'walk', endX: 0, endY: 0,
    act: null, actUntil: 0, chase: 0, chaseDir: 1, chaseX: 0, chaseY: 0, sx: 0, sy: 0, px: 0, py: 0,
  }));
  // everyone who keeps out of everyone else's way (avoid): the pool, then the cats
  const bodies = [...pool, ...cats];
  for (const cat of cats) cat.draw = (c) => drawPetCat(c, cat, cur.P, cur.t);
  const chickens = Array.from({ length: V.chickens }, (_, i) => ({ i, x: cx(S(4) + i), y: cy(PLOT + 1.6), tx: 0, ty: 0, facing: 1, peck: 0, wait: i, y0: 0, draw: null }));
  for (const h of chickens) h.draw = (c) => drawChicken(c, h, cur.P, cur.t);

  // particles: a fixed pool, reused
  const parts = Array.from({ length: V.particles.high }, () => ({ alive: false, kind: 0, x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, color: 0 }));
  function spawn(kind, x, y, vx, vy, life, color = 0) {
    if (cur.calm) return;
    const cap = low ? V.particles.low : V.particles.high;
    let slot = null;
    let oldest = null;
    for (let i = 0; i < cap; i += 1) {
      const p = parts[i];
      if (!p.alive) { slot = p; break; }
      if (!oldest || p.age / p.life > oldest.age / oldest.life) oldest = p;
    }
    const p = slot ?? oldest;
    if (!p) return;
    p.alive = true; p.kind = kind; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.age = 0; p.life = life; p.color = color;
  }
  const DUST = 0; const SPARK = 1; const CONF = 2; const NOTE = 3; const HEART = 4; const ZZZ = 5; const COIN = 6;

  /* --- the grid --- */

  function mark(tx, ty, value) { if (inGrid(tx, ty)) blocked[idx(tx, ty)] = value; }

  /** Nearest free tile to (tx, ty), searching outward over free tiles. */
  function nearestFree(tx, ty, avoid = null) {
    tx = Math.max(-M, Math.min(PLOT + M - 1, tx));
    ty = Math.max(-M, Math.min(PLOT + M - 1, ty));
    stamp += 1;
    let head = 0; let tail = 0;
    queue[tail++] = idx(tx, ty); seen[idx(tx, ty)] = stamp;
    while (head < tail) {
      const i = queue[head++];
      if (!blocked[i] && (!avoid || !avoid(i))) return i;
      const x = txOf(i); const y = tyOf(i);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!inGrid(x + dx, y + dy)) continue;
        const j = idx(x + dx, y + dy);
        if (seen[j] === stamp) continue;
        seen[j] = stamp; queue[tail++] = j;
      }
    }
    return idx(tx, ty);
  }

  function beginGoals() { goalStamp += 1; if (goalStamp > 60000) { goal.fill(0); goalStamp = 1; } }
  function goalTile(i) { if (i >= 0 && !blocked[i]) goal[i] = goalStamp; }
  /** Free tiles next to a building's footprint (its front row first, if `front`). */
  function goalAround(b, front = false) {
    beginGoals();
    const x0 = b.x - 1; const y0 = b.y - 1; const x1 = b.x + b.w; const y1 = b.y + b.h;
    let any = false;
    if (front) for (let x = b.x; x < x1; x += 1) if (inGrid(x, y1) && !blocked[idx(x, y1)]) { goal[idx(x, y1)] = goalStamp; any = true; }
    if (any) return;
    for (let x = x0; x <= x1; x += 1) for (let y = y0; y <= y1; y += 1) {
      if (x > x0 && x < x1 && y > y0 && y < y1) continue;
      if (inGrid(x, y)) goalTile(idx(x, y));
    }
  }

  /**
   * The cheapest walk from the villager's tile to any goal tile (Dijkstra on
   * the grid, 8 directions): a step costs STEP on grass and STEP_PATH on a
   * stone path, ×1.4 diagonally, so villagers go out of their way to use
   * the paths. Fills its path.
   */
  function route(v) {
    const cat = v.isCat === true;
    const sx = Math.max(-M, Math.min(PLOT + M - 1, Math.floor(v.x / TILE)));
    const sy = Math.max(-M, Math.min(PLOT + M - 1, Math.floor(v.y / D)));
    const start = idx(sx, sy);
    stamp += 1;
    let hn = 0;
    const push = (cost, tile) => {
      if (hn >= HEAP) return;
      let k = hn++;
      while (k > 0) {
        const up = (k - 1) >> 1;
        if (heapCost[up] <= cost) break;
        heapCost[k] = heapCost[up]; heapTile[k] = heapTile[up]; k = up;
      }
      heapCost[k] = cost; heapTile[k] = tile;
    };
    const pop = () => {
      const tile = heapTile[0];
      hn -= 1;
      const cost = heapCost[hn]; const t = heapTile[hn];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= hn) break;
        if (c + 1 < hn && heapCost[c + 1] < heapCost[c]) c += 1;
        if (heapCost[c] >= cost) break;
        heapCost[k] = heapCost[c]; heapTile[k] = heapTile[c]; k = c;
      }
      heapCost[k] = cost; heapTile[k] = t;
      return tile;
    };
    seen[start] = stamp; prev[start] = -1; dist[start] = 0;
    push(0, start);
    let found = -1;
    while (hn > 0) {
      const d0 = heapCost[0];
      const i = pop();
      if (d0 > dist[i]) continue;                 // a stale entry
      if (goal[i] === goalStamp) { found = i; break; }
      const x = txOf(i); const y = tyOf(i);
      for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) {
        if (!dx && !dy) continue;
        const nx = x + dx; const ny = y + dy;
        if (!inGrid(nx, ny)) continue;
        const j = idx(nx, ny);
        if (cat) {
          // a cat goes round anything tall, and jumps onto (or over) walls and low things:
          // a jump costs V.cats.jump.cost, so a short way round still wins
          const low = perchH[j] > 0;
          if (blocked[j] && !low) continue;
          const hop = Math.abs(perchH[j] - perchH[i]) > 0.02;
          if (dx && dy && (hop || low || perchH[i] > 0)) continue;
          if (dx && dy && (blocked[idx(x + dx, y)] || blocked[idx(x, y + dy)])) continue;
          const nd = d0 + (hop ? V.cats.jump.cost : dx && dy ? Math.round(STEP * 1.4) : STEP);
          if (seen[j] === stamp && nd >= dist[j]) continue;
          seen[j] = stamp; dist[j] = nd; prev[j] = i;
          push(nd, j);
          continue;
        }
        // walls can be climbed (steps over them), at a steep cost: a way round wins if there is one
        const wall = blocked[j] === 2;
        if (blocked[j] && !wall) continue;
        if (wall && dx && dy) continue;
        // no cutting a corner between two blocked tiles
        if (dx && dy && (blocked[idx(x + dx, y)] || blocked[idx(x, y + dy)])) continue;
        const step = wall ? V.paths.wall : onPath[j] ? STEP_PATH : STEP;
        const nd = d0 + (dx && dy ? Math.round(step * 1.4) : step);
        if (seen[j] === stamp && nd >= dist[j]) continue;
        seen[j] = stamp; dist[j] = nd; prev[j] = i;
        push(nd, j);
      }
    }
    v.pathLen = 0; v.pathAt = 0;
    if (found < 0) return false;
    let n = 0;
    for (let i = found; i !== -1 && n < PATH_MAX; i = prev[i]) n += 1;
    let k = n - 1;
    for (let i = found; i !== -1 && k >= 0; i = prev[i]) v.path[k--] = i;
    v.pathLen = n;
    v.pathAt = n > 1 ? 1 : 0;
    return true;
  }

  function go(v, doing, target = null) {
    v.doing = doing;
    v.target = target;
    v.timer = 0;
    v.anim = 'walk';
    if (!route(v)) { v.pathLen = 0; arrive(v); }
  }
  function goTile(v, i, doing, target = null) { beginGoals(); goalTile(i); if (goal[i] !== goalStamp) { const f = nearestFree(txOf(i), tyOf(i)); goal[f] = goalStamp; } go(v, doing, target); }
  function goBuilding(v, b, doing, front = false) { goalAround(b, front); go(v, doing, b); }

  /* --- layout --- */

  // The open part of the plot: round the buildings, a little margin. Wandering and night watches stay in it.
  let open = { x0: MID, y0: MID, x1: PLOT - MID - 1, y1: PLOT - MID - 1 };

  /** obstacles: [{ x, y, w, h }] still covering the land (they block walking like a building). */
  function setLayout(list, obstacles = []) {
    // paths are walked on, not round
    const paths = list.filter((b) => b.type === 'path');
    list = list.filter((b) => b.type !== 'path');
    buildings = list;
    blocked.fill(0);
    onPath.fill(0);
    perchH.fill(0);
    perches = [];
    for (const b of paths) if (inGrid(b.x, b.y)) onPath[idx(b.x, b.y)] = 1;
    const wallAt = new Set(list.filter((b) => b.type === 'wall').map((b) => `${b.x},${b.y}`));
    const wallTop = (b) => {
      const W = V.cats.perch.wall;
      const has = (dx, dy) => wallAt.has(`${b.x + dx},${b.y + dy}`);
      const straight = (has(1, 0) && has(-1, 0) && !has(0, 1) && !has(0, -1)) || (has(0, 1) && has(0, -1) && !has(1, 0) && !has(-1, 0));
      const wood = b.level < 3;
      return straight ? (wood ? W.wood : W.stone) : (wood ? W.woodPost : W.stonePost);
    };
    for (const b of list) {
      const low = b.type === 'wall' ? wallTop(b) : V.cats.perch[b.type];
      for (let x = b.x; x < b.x + b.w; x += 1) {
        for (let y = b.y; y < b.y + b.h; y += 1) {
          mark(x, y, b.type === 'wall' ? 2 : low ? 4 : 1);
          if (low && inGrid(x, y) && b.level >= 1) { perchH[idx(x, y)] = low; perches.push(idx(x, y)); }
        }
      }
    }
    for (const o of obstacles) for (let x = o.x; x < o.x + o.w; x += 1) for (let y = o.y; y < o.y + o.h; y += 1) mark(x, y, 1);
    if (list.length) {
      open = { x0: PLOT, y0: PLOT, x1: 0, y1: 0 };
      for (const b of list) {
        open.x0 = Math.min(open.x0, b.x - 2); open.y0 = Math.min(open.y0, b.y - 2);
        open.x1 = Math.max(open.x1, b.x + b.w + 1); open.y1 = Math.max(open.y1, b.y + b.h + 1);
      }
      open.x0 = Math.max(0, open.x0); open.y0 = Math.max(0, open.y0);
      open.x1 = Math.min(PLOT - 1, open.x1); open.y1 = Math.min(PLOT - 1, open.y1);
    }
    townHall = list.find((b) => b.type === 'townhall') ?? null;
    houses = list.filter((b) => b.type === 'house' && b.level >= 1);
    bakery = list.find((b) => b.type === 'bakery' && b.level >= 1) ?? null;
    smithy = list.find((b) => b.type === 'blacksmith' && b.level >= 1) ?? null;
    hut = list.find((b) => b.type === 'builderhut' && b.level >= 1) ?? null;
    farms = list.filter((b) => b.type === 'farm' && b.level >= 1);
    market = list.find((b) => b.type === 'market' && b.level >= 1) ?? null;
    tavern = list.find((b) => b.type === 'tavern' && b.level >= 1) ?? null;
    hall = list.find((b) => b.type === 'herohall' && b.level >= 1) ?? null;
    library = list.find((b) => b.type === 'library') ?? null;
    training = list.find((b) => b.type === 'training') ?? null;
    mosque = list.find((b) => b.type === 'mosque') ?? null;
    scribe = list.find((b) => b.type === 'scribe') ?? null;
    mines = list.filter((b) => b.type === 'goldmine' && b.level >= 1);
    stores = list.filter((b) => b.type === 'vault' && b.level >= 1);
    if (!stores.length && townHall) stores = [townHall];
    // props, each on the free tile nearest where it belongs
    const th = townHall ?? { x: PLOT / 2 - 2, y: PLOT / 2 - 2, w: 4, h: 4 };
    const door = nearestFree(th.x + Math.floor(th.w / 2), th.y + th.h);
    const squareI = nearestFree(txOf(door), tyOf(door) + 1);
    props = { cottages: [], lamps: [], forge: null, statue: null, square: null, field: null, smithSpot: -1, door };
    props.square = { x: cx(txOf(squareI)), y: cy(tyOf(squareI)) + D * 0.4, i: squareI };
    if (!raid) {
      if (!smithy) {
        const forgeI = nearestFree(th.x - 2, th.y + th.h - 1, (i) => i === squareI);
        mark(txOf(forgeI), tyOf(forgeI), 3);
        props.forge = { x: cx(txOf(forgeI)), y: cy(tyOf(forgeI)) + D * 0.45, i: forgeI, y0: 0, draw: null };
        props.smithSpot = nearestFree(txOf(forgeI) + 1, tyOf(forgeI), (i) => i === squareI);
      } else {
        props.smithSpot = nearestFree(smithy.x - 1, smithy.y + smithy.h, (i) => i === squareI);
      }
      const statueI = nearestFree(txOf(squareI) - 2, tyOf(squareI), (i) => i === squareI || i === props.smithSpot);
      mark(txOf(statueI), tyOf(statueI), 3);
      props.statue = { x: cx(txOf(statueI)), y: cy(tyOf(statueI)) + D * 0.45, i: statueI };
      // two cottages either side of the road in, clear of the forest edge
      for (const [x0, variant] of [[S(6), 0], [S(14), 1]]) {
        const x = Math.round(x0);
        mark(x, PLOT + 1, 3); mark(x + 1, PLOT + 1, 3);
        props.cottages.push({ x: (x + 1) * TILE, y: (PLOT + 1.95) * D, door: idx(x, PLOT + 2) - 0, variant, smoke: { x: (x + 1) * TILE + 13, y: (PLOT + 1.95) * D - 46 } });
      }
      const sq = props.square;
      props.lamps = [
        { x: sq.x - TILE * 1.6, y: sq.y + 4 }, { x: sq.x + TILE * 1.6, y: sq.y + 4 },
        { x: (ROAD - 1.7) * TILE, y: (PLOT + 1.2) * D }, { x: (ROAD + 1.7) * TILE, y: (PLOT + 1.2) * D },
      ];
      // a field by the cottages, outside the plot, where the road comes in
      props.field = { x: (S(2.5)) * TILE + 6, y: (PLOT + 0.6) * D, w: 3 * TILE - 8, d: 2.2 * D };
    }
    wallSpots = [];
    perimeter = [];
    for (const b of list) {
      if (b.type !== 'wall') continue;
      for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const x = b.x + dx; const y = b.y + dy;
        if (inGrid(x, y) && !blocked[idx(x, y)]) wallSpots.push(idx(x, y));
      }
    }
    for (let x = open.x0; x <= open.x1; x += 2) perimeter.push(idx(x, open.y0), idx(x, open.y1));
    for (let y = open.y0; y <= open.y1; y += 2) perimeter.push(idx(open.x0, y), idx(open.x1, y));
    buildPropItems();
    for (const v of pool) { v.pathLen = 0; v.timer = Math.min(v.timer, 0.3 + v.i * 0.05); }
    // the cats: off anything that's now in the way, and a fresh plan
    for (const cat of cats) {
      cat.pathLen = 0;
      if (cat.jump) continue;
      const t = tileAt(cat.x, cat.y);
      if (blocked[t] && !perchH[t]) { const f = nearestFree(txOf(t), tyOf(t)); cat.x = cx(txOf(f)); cat.y = cy(tyOf(f)); cat.h = 0; cat.lift = 0; }
      else cat.h = perchH[t];
      cat.lift = cat.h * LIFT;
      cat.timer = Math.min(cat.timer, 0.5 + cat.i);
    }
    populate();   // the town hall's level sets how many are out
  }

  function buildPropItems() {
    propItems.length = 0;
    const P = () => cur.P;
    for (const h of props.cottages) propItems.push({ y: h.y, draw: (c) => drawCottage(c, h, P(), night, cur.t) });
    if (props.forge) propItems.push({ y: props.forge.y, draw: (c) => drawForge(c, props.forge, P(), cur.t, forgeHot) });
    if (props.statue) propItems.push({ y: props.statue.y, draw: (c) => { const tier = statueTier(); if (tier) drawStatue(c, props.statue, P(), tier, mood.color, cur.t); } });
    for (const l of props.lamps) propItems.push({ y: l.y, draw: (c) => drawLamp(c, l, P(), night || duskLights > 0.3) });
    if (props.square && !raid) {
      const sq = props.square;
      propItems.push({ y: sq.y + 0.4, draw: (c) => { if (dayPart === 'lunch') drawTable(c, sq.x, sq.y, P()); } });
    }
    if (townHall) {
      const f = footprint(townHall, { width: townHall.w, height: townHall.h });
      const top = f.y + f.d * 0.42 - heightOf('townhall', townHall.level);
      propItems.push({
        y: f.y + f.d + 0.01,
        draw: (c) => {
          const PP = P();
          if (!raid) {
            const s = flameScale();
            if (s > 0) drawFlame(c, f.x + f.w * 0.5, top + 6, s, PP, cur.t);
            if (!catsOn) drawCat(c, f.x + f.w * 0.78, top + 22, PP, cur.t);
            if (event === 'ramadan') drawCrescent(c, f.x + f.w * 0.22, top + 4, PP);
          }
          const ring = alarm || now < bellUntil;
          drawBell(c, f.x + f.w * 0.16, f.y + f.d - 30, ring ? Math.sin(now * 14) * 0.55 : 0, PP);
          if (alarm) drawDoors(c, f.x + f.w / 2, f.y + f.d - 1, PP);
        },
      });
    }
    if (market && merchantHere && !raid) {
      const f = footprint(market, { width: market.w, height: market.h });
      const wx = f.x + f.w + 26;
      const wy = f.y + f.d + 6;
      props.wagon = { x: wx, y: wy };
      propItems.push({ y: wy, draw: (c) => drawWagon(c, wx, wy, P(), cur.t) });
      propItems.push({ y: wy + 0.5, draw: (c) => drawCharacter(c, 'villager', wx - 26, wy + 2, V.villagers.size, P(), { t: cur.t, anim: 'idle', seed: 7.7, facing: 1, variant: 2 }) });
    } else props.wagon = null;
    if (hall && !raid) {
      const f = footprint(hall, { width: hall.w, height: hall.h });
      const list = heroes.slice(0, V.heroes.shown + 1);
      list.forEach((h, k) => {
        const x = f.x + f.w * (0.18 + (k / Math.max(1, list.length - 1)) * 0.64);
        const y = f.y + f.d + 8 + (k % 2) * 4;
        propItems.push({
          y,
          draw: (c) => {
            const PP = P();
            if (h.home) { c.beginPath(); c.ellipse(x, y, 11, 4.4, 0, 0, TAU); c.strokeStyle = rgba(PP.btnGold, 0.9); c.lineWidth = 1.8; c.stroke(); }
            drawCharacter(c, h.key, x, y, V.heroes.size, PP, { t: cur.t, anim: 'idle', seed: k * 2.3, facing: k % 2 ? -1 : 1 });
          },
        });
      });
    }
    for (const b of stores) {
      if (b.type !== 'vault') continue;
      const f = footprint(b, { width: b.w, height: b.h });
      propItems.push({ y: f.y + f.d + 0.02, draw: (c) => drawCoinPile(c, f.x + f.w - 9, f.y + f.d + 2, wallet.gold / Math.max(1, wallet.cap), P()) });
    }
  }

  /* --- who's out --- */

  function headcount() {
    const th = townHall?.level ?? 1;
    const room = houses.reduce((sum, h) => sum + (h.room ?? 0), 0);
    // the server's headcount when there is one (habits bring villagers and send them away)
    const n = Math.min(V.villagers.max, population ?? (V.villagers.base + (th - 1) * V.villagers.perTownHall + room));
    if (wild) return 0;
    if (raid) return Math.min(n, low ? V.villagers.lowMin + 2 : 10);
    return low ? Math.max(V.villagers.lowMin, Math.round(n * V.villagers.lowShare)) : n;
  }

  function populate() {
    const n = headcount();
    // The guards: the keep's own, by their posts. In a raid the battle draws them fighting instead.
    const shown = raid ? 0 : Math.min(guardList.length, low ? V.guards.lowShown : V.guards.shown);
    for (const v of pool) {
      if (v.i < GUARD_FROM || v.i >= PASSER_FROM) continue;
      const g = guardList[v.i - GUARD_FROM];
      const on = v.i - GUARD_FROM < shown;
      if (on && (!v.active || v.key !== g.kind || v.post !== g.post)) {
        v.active = true;
        v.role = 'guard';
        v.key = g.kind;
        v.post = g.post;
        v.size = V.villagers.size + 1;
        v.item = null;
        const post = buildings.find((b) => b.id === g.post);
        const start = post ? nearestFree(post.x + (v.i % 3) - 1, post.y + post.h) : nearestFree(PLOT / 2, PLOT / 2 + 4);
        v.x = cx(txOf(start)) + v.ox; v.y = cy(tyOf(start)) + v.oy;
        v.hidden = false; v.where = null; v.pathLen = 0; v.timer = (v.i % 5) * 0.4; v.doing = null; v.free = false;
      } else if (!on && v.active) {
        v.active = false;
      }
    }
    for (const v of pool) {
      if (v.messenger || v.guest || v.i >= MESSENGER) continue;
      const on = v.i < n && v.i < MESSENGER;
      if (on && !v.active) {
        v.active = true;
        v.role = V.roles[v.i % V.roles.length];
        v.key = 'villager';
        v.size = v.role === 'kid' ? V.villagers.kidSize : V.villagers.size;
        v.variant = v.role === 'miner' ? 2 : v.role === 'kid' ? (v.i % 2 ? 0 : 3) : v.role === 'farmer' ? 0 : v.i % 4;
        v.item = v.role === 'miner' ? 'cart' : v.role === 'builder' || v.role === 'smith' ? 'hammer' : v.role === 'farmer' ? 'hoe' : null;
        // start somewhere free near the middle of things
        const start = nearestFree(open.x0 + 2 + ((v.i * 7) % Math.max(1, open.x1 - open.x0 - 3)), open.y0 + 2 + ((v.i * 5) % Math.max(1, open.y1 - open.y0 - 3)));
        v.x = cx(txOf(start)) + v.ox; v.y = cy(tyOf(start)) + v.oy;
        v.hidden = false; v.where = null; v.pathLen = 0; v.timer = (v.i % 5) * 0.4; v.doing = null; v.free = false;
      } else if (!on && v.active) {
        v.active = false;
      }
    }
  }

  /* --- moods --- */

  const festival = () => !raid && mode === 'own' && mood.total > 0 && mood.done >= mood.total;
  const sleepy = () => !raid && mode === 'own' && mood.total > 0 && mood.done === 0;
  const statueTier = () => { if (mode !== 'own') return 0; let tier = 0; for (const s of V.statueTiers) if (mood.streak >= s) tier += 1; return tier; };
  const flameScale = () => (mode !== 'own' || mood.streak < 1 ? 0 : V.flame.min + (V.flame.max - V.flame.min) * Math.min(1, mood.streak / V.flame.fullAt));
  const reacting = (kind) => reaction && reaction.kind === kind && now < reaction.until;
  const staysHome = (v) => sleepy() && (v.role === 'villager' || v.role === 'kid') && v.i % 5 < 2;
  let forgeHot = 0;
  let duskLights = 0;

  /* --- what to do next --- */

  const pick = (list, seed) => list[Math.floor(hash2(seed, Math.floor(now / 3)) * list.length) % list.length];
  const span = ([a, b], seed) => a + (b - a) * hash2(seed, Math.floor(now));

  function plan(v) {
    v.lift = 0; v.liftTo = 0; v.free = false; v.speedK = 1;
    const guard = v.role === 'guard';
    // a guest on the road out: gone
    if (v.guest && v.leg === 2) { v.active = false; v.guest = false; v.leg = 0; return; }
    if (v.messenger) {
      // in from the road with a heart, a word at the town hall, then back out
      if (v.leg === 0) { v.leg = 1; goTile(v, props.door, 'deliver'); }
      else if (v.leg === 1) { v.leg = 2; v.item = null; goTile(v, idx(Math.round(ROAD), PLOT + 2), 'leave'); }
      else { v.active = false; v.messenger = false; }
      return;
    }
    if (v.passer) {
      // a traveller: a few stops, then on their way out along the road (straight away in a raid or after dark)
      if (v.leg === 99) { v.active = false; v.passer = false; v.leg = 0; return; }
      if (alarm || night || v.leg >= v.stops) { v.leg = 99; v.item = null; v.speedK = alarm ? V.villagers.fleeSpeed : 1; goTile(v, idx(Math.round(ROAD), PLOT + 2), 'leave'); return; }
      v.leg += 1;
      const spots = [market, tavern, bakery, townHall, ...buildings.filter((b) => b.type === 'house' || b.type === 'fountain')].filter(Boolean);
      const b = spots.length ? spots[Math.floor(hash2(v.i * 13, v.leg + v.seed) * spots.length) % spots.length] : null;
      if (b) goBuilding(v, b, b === market ? 'shop' : 'idle', true);
      else goTile(v, props.square.i, 'idle');
      return;
    }
    if (alarm) {
      if (guard) {
        v.item = 'torch';
        const spots = wallSpots.length ? wallSpots : perimeter;
        if (spots.length) goTile(v, pick(spots, v.i), 'watch');
        else { v.doing = 'watch'; v.timer = 5; }
        return;
      }
      v.speedK = V.villagers.fleeSpeed;
      v.item = v.role === 'miner' ? 'cart' : null;
      if (townHall) goBuilding(v, townHall, 'flee'); else { v.hidden = true; v.where = 'hall'; }
      return;
    }
    if (night) {
      if (guard) { v.item = 'torch'; goTile(v, pick(wallSpots.length ? wallSpots : perimeter, v.i + 3), 'watch'); return; }
      goHome(v); return;
    }
    if (staysHome(v)) { goHome(v); return; }
    if (weather.kind === 'rain' && !guard && hash2(v.i, 91) < V.rain.homeShare && mode === 'own') { goHome(v); return; }
    if (v.role === 'villager' || v.role === 'kid') v.item = null;   // a broom from the repairs goes back
    if (sleepy()) v.speedK = V.villagers.sleepySpeed;
    else if (weather.kind === 'rain' && mode === 'own') v.speedK = V.rain.hurry;
    else if (mode === 'own' && happiness < BALANCE.keep.happiness.unhappy) v.speedK = V.villagers.sleepySpeed;
    else if (mode === 'own' && happiness >= BALANCE.keep.happiness.happy) v.speedK = 1.15;
    if (guard) v.item = null;
    if (reacting('celebrate') && !guard) { goTile(v, props.square.i, 'cheer'); return; }
    if (reacting('repair') && !guard && v.role !== 'kid' && buildings.length) {
      const b = pick(buildings.filter((x) => x.type !== 'wall'), v.i + 11) ?? townHall;
      v.item = v.i % 2 ? 'broom' : 'hammer';
      goBuilding(v, b, v.i % 2 ? 'sweep' : 'repair', true);
      return;
    }
    if (mosque && !guard && v.role !== 'kid' && prayerGlow() > 0 && hash2(v.i, 71) < 0.5) { v.item = null; goBuilding(v, mosque, 'pray', true); return; }
    if (scribe && v.personality === 'dreamy' && v.role === 'villager' && hash2(Math.floor(now / 25), v.i) < 0.7) { v.item = null; goBuilding(v, scribe, 'write', true); return; }
    if (dayPart === 'lunch' && !guard && props.square) {
      // lunch together: round the table in the square
      const sq = props.square.i;
      const k = v.i % 10;
      goTile(v, nearestFree(txOf(sq) - 2 + (k % 5), tyOf(sq) + (k < 5 ? -1 : 1)), 'lunch');
      return;
    }
    if (festival() && (v.role === 'villager' || v.role === 'kid')) { goTile(v, props.square.i, 'dance'); return; }
    // the evening at the tavern, for most grown-ups
    const tavernGoer = evening && tavern && v.role !== 'kid' && v.role !== 'guard' && hash2(v.i, 41) < V.evening.share;
    if (tavernGoer) { v.item = null; goBuilding(v, tavern, 'tavern', true); return; }
    // sunset: the rest walk home as the lamps come on
    if (dayPart === 'sunset' && !guard) { goHome(v); return; }
    if (v.personality === 'lazy' && !night && hash2(v.i, Math.floor(now / 30)) < V.personality.napChance) {
      v.item = null; v.doing = 'nap'; v.anim = 'idle'; v.timer = span(V.personality.napSeconds, v.i); return;
    }
    switch (v.role) {
      case 'kid': v.free = true; v.doing = 'tag'; v.timer = 10; return;
      case 'smith':
        if (props.smithSpot >= 0 && hash2(v.i, Math.floor(now / 20)) < 0.85) { v.item = 'hammer'; goTile(v, props.smithSpot, 'forge'); }
        else wander(v);
        return;
      case 'merchant':
        if (market) { v.item = null; goBuilding(v, market, 'sell', true); }
        else wander(v);
        return;
      case 'baker':
        // at the oven, then out to the square with a loaf, now and then
        if (bakery && hash2(v.i, Math.floor(now / 15)) < 0.7) { v.item = null; goBuilding(v, bakery, 'bake', true); }
        else if (bakery) { v.item = 'bread'; goTile(v, props.square.i, 'idle'); }
        else wander(v);
        return;
      case 'farmer':
        if (farms.length) { v.item = 'hoe'; goBuilding(v, pick(farms, v.i), 'farm'); }
        else if (props.field) { v.item = 'hoe'; goTile(v, idx(Math.round(S(2.5)) + Math.floor(hash2(v.i, now) * 3), PLOT + 1 + (hash2(now, v.i) < 0.5 ? 0 : 1)), 'farm'); }
        else wander(v);
        return;
      case 'miner':
        v.item = 'cart';
        if (mines.length && stores.length) {
          if (!v.full) goBuilding(v, pick(mines, v.i), 'dig', true);
          else goBuilding(v, pick(stores, v.i), 'unload', true);
        } else wander(v);
        return;
      case 'builder': {
        const sites = buildings.filter((b) => b.building);
        v.item = 'hammer';
        if (sites.length) goBuilding(v, pick(sites, v.i), 'build', true);
        else if (hut && hash2(v.i, Math.floor(now / 12)) < 0.35) goBuilding(v, hut, 'idle', true);
        else wander(v);
        return;
      }
      case 'guard': {
        // In a small formation by their own post, a slot each; archer guards a
        // spot each on the wall nearest it; now and then one salutes at the hall.
        const post = buildings.find((b) => b.id === v.post);
        const mates = pool.filter((g) => g.active && g.role === 'guard' && g.post === v.post && (g.key === 'archerguard') === (v.key === 'archerguard'));
        const k = Math.max(0, mates.indexOf(v));
        if (v.key === 'archerguard' && post && wallSpots.length) { goTile(v, nthNearest(wallSpots, post, k * 2), 'watch'); return; }
        if (townHall && hash2(v.i, Math.floor(now / 9)) < 0.15 && !pool.some((g) => g !== v && g.active && g.doing === 'salute')) { goTile(v, props.door, 'salute'); return; }
        if (post) { const [sx, sy] = guardSlot(post, k); goTile(v, nearestFree(sx, sy), 'watch'); }
        else goTile(v, pick(wallSpots.length ? wallSpots : perimeter, v.i + Math.floor(now)), 'watch');
        return;
      }
      default:
        wander(v);
    }
  }

  /** 0..1: how brightly the mosque glows now (from each prayer time for glowMinutes, fading at the end). */
  function prayerGlow() {
    const hour = testHour ?? (params.has('hour') && Number.isFinite(Number(params.get('hour'))) ? Number(params.get('hour')) : clock.hour);
    const minutes = hour * 60;
    const G = V.prayer.glowMinutes;
    let k = 0;
    for (const time of V.prayer.times) {
      const [h, m] = time.split(':').map(Number);
      const since = minutes - (h * 60 + m);
      if (since >= 0 && since < G) k = Math.max(k, Math.min(1, (G - since) / 5));
    }
    return k;
  }

  /**
   * A guard's place in the formation round its post: the row in front first
   * (left to right, a tile apart), then down the sides, then the row behind.
   */
  function guardSlot(post, k) {
    const front = [];
    for (let x = post.x - 1; x <= post.x + post.w; x += 1) front.push([x, post.y + post.h]);
    const sides = [];
    for (let y = post.y + post.h - 1; y >= post.y; y -= 1) sides.push([post.x - 1, y], [post.x + post.w, y]);
    const back = [];
    for (let x = post.x; x < post.x + post.w; x += 1) back.push([x, post.y - 1]);
    // the front row from its middle outward, so two guards stand side by side
    const mid = (front.length - 1) / 2;
    front.sort((a, b) => Math.abs(a[0] - post.x - mid + 1) - Math.abs(b[0] - post.x - mid + 1));
    const slots = [...front, ...sides, ...back];
    return slots[k % slots.length];
  }

  /** Of a list of tile indexes, the k-th nearest a building (0: the nearest). */
  function nthNearest(list, b, k) {
    const sorted = list.slice().sort((p, q) => ((txOf(p) - (b.x + b.w / 2)) ** 2 + (tyOf(p) - (b.y + b.h / 2)) ** 2) - ((txOf(q) - (b.x + b.w / 2)) ** 2 + (tyOf(q) - (b.y + b.h / 2)) ** 2));
    return sorted[Math.min(k, sorted.length - 1)];
  }

  /** Of a list of tile indexes, the one nearest a building. */
  function nearestOf(list, b) {
    let best = list[0];
    let bestD = Infinity;
    for (const i of list) {
      const d = (txOf(i) - (b.x + b.w / 2)) ** 2 + (tyOf(i) - (b.y + b.h / 2)) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function goHome(v) {
    if (houses.length) { goBuilding(v, houses[v.i % houses.length], 'home', true); return; }
    if (!props.cottages.length) { v.hidden = true; v.where = 'home'; return; }
    const h = props.cottages[v.i % props.cottages.length];
    goTile(v, h.door, 'home');
  }

  function wander(v) {
    const r = hash2(v.i * 3, Math.floor(now / 4));
    // the habit buildings: a book at the library, weights at the training ground
    const r2 = hash2(v.i * 5, Math.floor(now / 8) + 1);
    if (library && r2 < 0.18) { v.item = 'book'; goBuilding(v, library, 'read', true); return; }
    if (training && r2 > 0.82 && v.role !== 'kid') { v.item = 'weights'; goBuilding(v, training, 'lift'); return; }
    // shopping: now and then, and on Fridays (market day) most of the time
    if (market && hash2(v.i, Math.floor(now / 6) + 3) < (friday ? V.market.friday : V.market.share)) { goBuilding(v, market, 'shop', true); return; }
    if (r < 0.3 && buildings.length) { goBuilding(v, pick(buildings.filter((b) => b.type !== 'wall'), v.i + 5) ?? townHall, 'idle', true); return; }
    if (r < 0.55) { goTile(v, props.square.i, 'idle'); return; }
    if (r < 0.75 && props.cottages.length) { goTile(v, props.cottages[v.i % props.cottages.length].door, 'idle'); return; }
    goTile(v, nearestFree(open.x0 + Math.floor(hash2(v.i, now) * (open.x1 - open.x0 + 1)), open.y0 + Math.floor(hash2(now, v.i + 1) * (open.y1 - open.y0 + 1))), 'idle');
  }

  function arrive(v) {
    v.anim = 'idle';
    const W = V.work;
    switch (v.doing) {
      case 'flee': v.hidden = true; v.where = 'hall'; break;
      case 'home': v.hidden = true; v.where = 'home'; break;
      case 'dig': v.anim = 'attack'; v.rate = 1.6; v.timer = W.dig; break;
      case 'unload': v.timer = W.unload; break;
      case 'build': case 'repair': {
        v.anim = 'attack'; v.rate = 2; v.timer = span(W.hammer, v.i);
        if (v.target && v.doing === 'build') v.liftTo = heightOf(v.target.type, v.target.level) * (0.25 + hash2(v.i, 3) * 0.2);
        break;
      }
      case 'sweep': v.anim = 'attack'; v.rate = 1.2; v.timer = span(W.hammer, v.i + 1); break;
      case 'forge': v.anim = 'attack'; v.rate = 1.8; v.timer = span(W.forge, v.i); if (props.forge) v.facing = props.forge.x < v.x ? -1 : 1; break;
      case 'bake': v.anim = 'attack'; v.rate = 0.9; v.timer = span(W.bake, v.i); break;
      case 'sell': v.timer = span(W.bake, v.i + 2); if (hash2(v.i, now) < 0.4) say(v, pick(VILLAGER_LINES.merchant ?? VILLAGER_LINES.any, v.i)); break;
      case 'shop': v.timer = span(W.idle, v.i) + 1; break;
      case 'tavern': v.timer = 5 + hash2(v.i, 7) * 6; break;
      case 'read': v.timer = span(W.idle, v.i) + 3; break;
      case 'lift': v.anim = 'attack'; v.rate = 0.9; v.timer = span(W.bake, v.i); break;
      case 'write': v.anim = 'attack'; v.rate = 0.5; v.timer = span(W.forge, v.i); if (scribe) v.facing = cx(scribe.x) < v.x ? -1 : 1; break;
      case 'pray': v.timer = 8 + hash2(v.i, 72) * 6; break;
      case 'lunch': v.timer = 6 + hash2(v.i, 8) * 6; v.facing = props.square && props.square.x < v.x ? -1 : 1; v.item = v.i % 3 ? null : 'bread'; break;
      case 'stretch': v.anim = 'attack'; v.rate = 0.55; v.phase = 0; v.timer = V.routine.stretch; break;
      case 'farm': v.anim = 'attack'; v.rate = 1; v.timer = span(W.farm, v.i); break;
      case 'salute': v.timer = W.salute; v.anim = 'attack'; v.phase = 0.25; v.rate = 0; break;
      case 'watch': v.timer = span(W.idle, v.i) + 2; break;
      case 'cheer': case 'dance': v.timer = 4 + hash2(v.i, 9) * 3; break;
      case 'deliver': v.timer = 4.5; say(v, mood.visitLine ?? 'A heart for you!'); for (let k = 0; k < 6; k += 1) spawn(HEART, v.x, v.y - v.size, (k - 2.5) * 6, -22 - k * 3, 1.6, 0); break;
      default: v.timer = span(!night && dayPart === 'day' && !v.passer && (v.role === 'villager' || v.role === 'builder') ? W.stroll : W.idle, v.i);
    }
  }

  function say(v, text) { v.bubble = text; v.bubbleUntil = now + V.bubbleSeconds; }

  /* --- moving --- */

  /**
   * Local avoidance: two people closer than V.avoid.radius are pushed apart.
   * The push is an offset (sx, sy, world pixels) on top of where each one
   * logically stands, so paths and plans are untouched; it eases back to
   * nothing once there's room. Distances count a tile's depth the same as
   * its width.
   */
  function avoid(dt) {
    const A = V.avoid;
    const kIn = Math.min(1, dt * A.push);
    const kOut = Math.min(1, dt * A.relax);
    const on = (b) => (b.isCat ? catsOn && !raid && !b.hidden && !b.jump && b.h === 0 : b.active && !b.hidden);
    const radius = (b) => (b.isCat ? V.cats.avoid : A.radius) * TILE;
    for (const v of bodies) { if (v.sx === undefined) { v.sx = 0; v.sy = 0; } v.px = 0; v.py = 0; }
    for (let i = 0; i < bodies.length; i += 1) {
      const a = bodies[i];
      if (!on(a)) continue;
      for (let j = i + 1; j < bodies.length; j += 1) {
        const b = bodies[j];
        if (!on(b)) continue;
        if (a.isCat && b.isCat && a.pose === 'curl' && b.pose === 'curl') continue;   // curled up together
        const R = (radius(a) + radius(b)) / 2;
        let dx = (b.x + b.sx) - (a.x + a.sx);
        let dy = ((b.y + b.sy) - (a.y + a.sy)) / TILT;
        let d = Math.hypot(dx, dy);
        if (d >= R) continue;
        if (d < 0.01) { dx = Math.cos(a.i * 2.4 + b.i); dy = Math.sin(a.i * 2.4 + b.i); d = 1; }
        // a cat gives way to a person
        const ka = a.isCat === b.isCat ? 0.5 : a.isCat ? 0.85 : 0.15;
        const over = R - d;
        a.px -= (dx / d) * over * ka; a.py -= (dy / d) * over * ka;
        b.px += (dx / d) * over * (1 - ka); b.py += (dy / d) * over * (1 - ka);
      }
    }
    for (const v of bodies) {
      if (!on(v)) { v.sx = 0; v.sy = 0; continue; }
      if (v.px || v.py) { v.sx += v.px * kIn; v.sy += v.py * TILT * kIn; }
      else { v.sx -= v.sx * kOut; v.sy -= v.sy * kOut; }
      // never more than a radius from where it really is
      const R = radius(v);
      const m = Math.hypot(v.sx, v.sy / TILT);
      if (m > R) { v.sx *= R / m; v.sy *= R / m; }
      // and a cat is never nudged into anything
      if (v.isCat && blocked[tileAt(v.x + v.sx, v.y + v.sy)]) { v.sx = 0; v.sy = 0; }
    }
  }

  function step(v, dt) {
    if (!v.active) return;
    if (v.hidden) {
      if (v.where === 'hall' && !alarm && now >= v.emergeAt) emerge(v, props.door);
      else if (v.where === 'home' && !night && dayPart !== 'sunset' && !staysHome(v) && !(weather.kind === 'rain' && hash2(v.i, 91) < V.rain.homeShare) && now >= v.emergeAt) {
        if (houses.length) {
          const h = houses[v.i % houses.length];
          emerge(v, nearestFree(h.x + Math.floor(h.w / 2), h.y + h.h));
        } else {
          const h = props.cottages[v.i % Math.max(1, props.cottages.length)];
          emerge(v, h ? h.door : props.door);
        }
      }
      return;
    }
    v.lift += (v.liftTo - v.lift) * Math.min(1, dt * 3);
    if (v.free) { tag(v); v.timer -= dt; if (v.timer <= 0 || alarm || night) { v.free = false; plan(v); } return; }
    if (v.pathAt < v.pathLen) {
      const i = v.path[v.pathAt];
      const tx = cx(txOf(i)) + v.ox;
      const ty = cy(tyOf(i)) + v.oy;
      const dx = tx - v.x; const dy = (ty - v.y) / TILT;
      const dist = Math.hypot(dx, dy);
      const here = Math.floor(v.x / TILE);
      const hy = Math.floor(v.y / D);
      const paved = inGrid(here, hy) && onPath[idx(here, hy)];
      const move = V.villagers.speed * v.speedK * (paved ? V.paths.speed : 1) * dt;
      if (Math.abs(dx) > 0.5) v.facing = dx > 0 ? 1 : -1;
      if (dist <= move) { v.x = tx; v.y = ty; v.pathAt += 1; if (v.pathAt >= v.pathLen) arrive(v); }
      else { v.x += (dx / dist) * move; v.y += ((dy / dist) * move) * TILT; }
      v.anim = 'walk';
      return;
    }
    if (v.timer > 0) {
      v.timer -= dt;
      const before = v.phase;
      if (v.anim === 'attack' && v.rate) v.phase = (v.phase + dt * v.rate) % 1;
      if (v.anim === 'attack' && before < 0.55 && v.phase >= 0.55) impact(v);
      if (v.doing === 'watch' && hash2(v.i, Math.floor(now * 2)) > 0.985) v.facing = -v.facing;
      if (v.doing === 'cheer') v.lift = Math.abs(Math.sin(now * 8 + v.i)) * 6;
      if (v.doing === 'dance') { v.lift = Math.abs(Math.sin(now * 6 + v.i)) * 4; if (Math.sin(now * 2 + v.i) > 0.95) v.facing = -v.facing; }
      if (v.doing === 'stretch') v.lift = Math.sin(v.phase * Math.PI) * 3;
      if (v.doing === 'nap' && Math.floor(now * 10) % 18 === v.i % 18) spawn(ZZZ, v.x + 4, v.y - v.size - 2, 3, -8, 2);
      if (v.doing === 'lunch' && hash2(v.i, Math.floor(now * 1.5)) > 0.9) v.lift = 1.5; else if (v.doing === 'lunch') v.lift = 0;
      if (v.doing === 'tavern') { v.lift = Math.abs(Math.sin(now * 4 + v.i)) * 2; if (Math.sin(now * 1.3 + v.i) > 0.97) v.facing = -v.facing; }
      if (v.doing === 'unload' && v.timer <= 0) { v.full = false; spawn(COIN, v.x + v.facing * 10, v.y - 10, 0, -18, 0.8); }
      if (v.doing === 'dig' && v.timer <= 0) v.full = true;
      if (sleepy() && hash2(v.i, Math.floor(now / V.sleepy.yawnEvery)) > 0.8 && Math.floor(now * 10) % (V.sleepy.yawnEvery * 10) === 0) spawn(ZZZ, v.x + 4, v.y - v.size - 4, 4, -10, 2);
      return;
    }
    plan(v);
  }

  function emerge(v, door) {
    const fromHome = v.where === 'home';
    v.hidden = false; v.where = null;
    v.x = cx(txOf(door)) + v.ox; v.y = cy(tyOf(door)) + v.oy;
    v.pathLen = 0; v.timer = 0.2;
    if (fromHome && dayPart === 'sunrise') { v.doing = 'stretch'; arrive(v); }
    if (v.role === 'miner') v.item = 'cart';
    else if (v.role === 'builder' || v.role === 'smith') v.item = 'hammer';
    else if (v.role === 'baker') v.item = null;
    else if (v.role === 'farmer') v.item = 'hoe';
    else v.item = null;
  }

  function impact(v) {
    const x = v.x + v.facing * v.size * 0.45;
    const y = v.y - v.lift - v.size * 0.25;
    if (v.doing === 'sweep' || v.doing === 'farm' || v.doing === 'dig') {
      if (!low) for (let k = 0; k < 2; k += 1) spawn(DUST, x, v.y - 2, (k - 0.5) * 14, -8, 0.9);
    } else {
      for (let k = 0; k < (low ? 1 : 3); k += 1) spawn(SPARK, x, y, (hash2(k, now) - 0.5) * 60, -30 - hash2(now, k) * 30, 0.45);
      if (!low && v.doing !== 'forge') spawn(DUST, x, y + 4, 0, -6, 0.8);
      if (v.doing === 'forge') forgeHot = 1;
      if (onScreen(v)) keepSound.play('hammer', { gap: 0.32, volume: 0.35 });
    }
  }

  /** Kids playing tag round the square: no path, just a chase. */
  function tag(v) {
    const sq = props.square;
    const k = v.role === 'kid' ? (v.i % 2) : 0;
    const a = now * 1.9 + k * 0.85 + Math.sin(now * 0.7) * 0.3;
    const r = 20 + Math.sin(now * 1.3) * 6;
    const x = sq.x + Math.cos(a) * r;
    const y = sq.y + Math.sin(a) * r * TILT;
    v.facing = -Math.sin(a) >= 0 ? 1 : -1;
    v.x = x; v.y = y; v.anim = 'walk';
  }

  /*
   * Rio and Leah walk the grid like the villagers (route), on their own
   * terms: round anything tall, and up onto or over walls and low things in
   * a jump (a crouch, a leap in an arc, a soft landing). They nap on walls
   * and benches, sit by the bakery, chase butterflies, groom, stretch after a
   * nap, curl up together by the town hall door at night, and run inside
   * when a raid starts. cat.h is how high it stands (tiles; cat.lift is the
   * same in world pixels); cat.pose is what the 3D cat plays (keep-actors.js):
   * walk, trot, run, sit, groom, stretch, curl, crouch, leap, land.
   */

  /** Sets a cat's goal tiles for where it's going. */
  function catGoals(cat, kind) {
    beginGoals();
    const pickOf = (list, salt) => list[Math.floor(hash2(cat.i + salt, Math.floor(now / 7)) * list.length) % list.length];
    cat.endX = 0; cat.endY = 0;
    if (kind === 'bakery' && bakery) { goalAround(bakery, true); return; }
    if (kind === 'vault' && stores.length) { goalAround(pickOf(stores, 3), true); return; }
    if (kind === 'perch' && perches.length) { goal[pickOf(perches, 5)] = goalStamp; return; }
    if (kind === 'door' || kind === 'curl') {
      goal[props.door ?? nearestFree(PLOT / 2, PLOT / 2 + 3)] = goalStamp;
      // curled up together: side by side by the door
      if (kind === 'curl') { cat.endX = cat.i ? 5 : -5; cat.endY = cat.i ? 1 : -1; }
      return;
    }
    goal[nearestFree(open.x0 + 1 + Math.floor(hash2(cat.i, now) * Math.max(1, open.x1 - open.x0 - 2)), open.y0 + 1 + Math.floor(hash2(now, cat.i + 9) * Math.max(1, open.y1 - open.y0 - 2)))] = goalStamp;
  }

  function catGo(cat, doing, kind, gait = 'walk') {
    cat.doing = doing;
    cat.act = null;
    cat.gait = gait;
    cat.timer = 0;
    catGoals(cat, kind);
    if (!route(cat)) { catArrive(cat); return; }
    if (gait === 'walk' && cat.pathLen > V.cats.trotFrom) cat.gait = 'trot';   // a long way: a trot
    cat.pose = cat.gait;
  }

  /** There: what it does now it's arrived. */
  function catArrive(cat) {
    const C = V.cats;
    cat.pathLen = 0; cat.pathAt = 0;
    if (cat.doing === 'flee') { cat.hidden = true; return; }
    if (cat.doing === 'chase') {
      cat.chase = span(C.chase, cat.i); cat.chaseA = 0; cat.chaseX = cat.x - TILE * C.chaseRadius; cat.chaseY = cat.y;
      cat.pose = 'trot';
      return;
    }
    if (cat.doing === 'nap' || cat.doing === 'curl') { cat.pose = 'curl'; cat.timer = span(C.nap, cat.i + 2); return; }
    cat.pose = 'sit';
    cat.timer = span(C.sit, cat.i + 2);
    // sitting down, a wash now and then
    if (hash2(cat.i * 7, Math.floor(now)) < C.groomShare) { cat.act = 'groom'; cat.actUntil = now + span(C.groom, cat.i + 4); cat.pose = 'groom'; }
  }

  /** A jump from where the cat is to a tile's middle: up onto a wall or a bench, down, or over (over: the height cleared). */
  function catJump(cat, to, over = 0) {
    const J = V.cats.jump;
    const x1 = cx(txOf(to)); const y1 = cy(tyOf(to));
    const h1 = perchH[to];
    const far = Math.hypot(x1 - cat.x, (y1 - cat.y) / TILT) / TILE;
    const top = Math.max(cat.h, h1, over) + J.clear + far * 0.08;
    const rise = Math.abs(h1 - cat.h) + Math.max(0, top - Math.max(h1, cat.h));
    cat.jump = { k: 0, phase: 'crouch', t: 0, x0: cat.x, y0: cat.y, h0: cat.h, x1, y1, h1, top, air: J.air[0] + J.air[1] * Math.sqrt(rise + far * 0.4) };
    // which way it leaps (the 3D cat turns to it while it crouches)
    cat.aim = Math.atan2((x1 - cat.x) / TILE, (y1 - cat.y) / D);
    if (Math.abs(x1 - cat.x) > 0.5) cat.facing = x1 > cat.x ? 1 : -1;
    cat.pose = 'crouch';
  }

  function stepJump(cat, dt) {
    const J = V.cats.jump;
    const j = cat.jump;
    j.t += dt;
    if (j.phase === 'crouch') {
      if (j.t >= J.crouch) { j.phase = 'air'; j.t = 0; cat.pose = 'leap'; }
      return;
    }
    if (j.phase === 'air') {
      const k = Math.min(1, j.t / j.air);
      j.k = k;
      cat.x = j.x0 + (j.x1 - j.x0) * k;
      cat.y = j.y0 + (j.y1 - j.y0) * k;
      // the straight line from h0 to h1, lifted by a parabola through the top
      cat.h = j.h0 + (j.h1 - j.h0) * k + 4 * Math.max(0, j.top - (j.h0 + j.h1) / 2) * k * (1 - k);
      cat.lift = cat.h * LIFT;
      if (k >= 1) { j.phase = 'land'; j.t = 0; cat.h = j.h1; cat.lift = cat.h * LIFT; cat.pose = 'land'; }
      return;
    }
    if (j.t >= J.land) { cat.jump = null; cat.pose = cat.gait; }
  }

  function stepCat(cat, dt) {
    const C = V.cats;
    if (alarm) {
      if (cat.hidden) return;
      if (cat.doing !== 'flee' && !cat.jump) catGo(cat, 'flee', 'door', 'run');
    } else if (cat.hidden) {
      cat.hidden = false; cat.doing = 'sit'; cat.pose = 'sit'; cat.timer = 1 + cat.i; cat.h = 0; cat.lift = 0; cat.pathLen = 0;
    }
    if (cat.jump) {
      stepJump(cat, dt);
      if (!cat.jump && cat.pathAt >= cat.pathLen) catArrive(cat);
      return;
    }
    // night falls: whatever they're up to, they go and curl up together
    if (night && !alarm && cat.doing !== 'curl') { catGo(cat, 'curl', 'curl'); return; }
    if (cat.pathAt < cat.pathLen) {
      const i = cat.path[cat.pathAt];
      if (Math.abs(perchH[i] - cat.h) > 0.02) {
        // up, down or over: something low with the ground beyond is cleared in one leap
        const next = cat.pathAt + 1 < cat.pathLen ? cat.path[cat.pathAt + 1] : -1;
        if (cat.h === 0 && next >= 0 && perchH[next] === 0 && perchH[i] <= C.jump.overMax) { catJump(cat, next, perchH[i]); cat.pathAt += 2; }
        else { catJump(cat, i); cat.pathAt += 1; }
        return;
      }
      const last = cat.pathAt === cat.pathLen - 1;
      const tx = cx(txOf(i)) + (last ? cat.endX : 0);
      const ty = cy(tyOf(i)) + (last ? cat.endY : 0);
      const dx = tx - cat.x; const dy = (ty - cat.y) / TILT;
      const dist = Math.hypot(dx, dy);
      const move = (cat.gait === 'run' ? C.run : cat.gait === 'trot' ? C.trot : C.walk) * dt;
      if (Math.abs(dx) > 0.5) cat.facing = dx > 0 ? 1 : -1;
      cat.pose = cat.gait;
      if (dist <= move) { cat.x = tx; cat.y = ty; cat.pathAt += 1; if (cat.pathAt >= cat.pathLen) catArrive(cat); }
      else { cat.x += (dx / dist) * move; cat.y += ((dy / dist) * move) * TILT; }
      return;
    }
    if (cat.doing === 'chase' && cat.chase > 0) {
      // round and round after a butterfly, never into anything: she turns back at whatever's in the way
      cat.chase -= dt;
      const a = cat.chaseA + cat.chaseDir * dt * (C.trot / (TILE * C.chaseRadius));
      const nx = cat.chaseX + Math.cos(a) * TILE * C.chaseRadius;
      const ny = cat.chaseY + Math.sin(a) * TILE * C.chaseRadius * TILT;
      if (blocked[tileAt(nx, ny)]) cat.chaseDir = -cat.chaseDir;
      else { if (Math.abs(nx - cat.x) > 0.05) cat.facing = nx > cat.x ? 1 : -1; cat.x = nx; cat.y = ny; cat.chaseA = a; }
      cat.pose = 'trot';
      if (cat.chase <= 0) { cat.pose = 'sit'; cat.timer = 2; cat.doing = 'sit'; }
      return;
    }
    if (cat.act === 'groom' && now >= cat.actUntil) { cat.act = null; cat.pose = 'sit'; }
    if (cat.act === 'stretch') {
      if (now < cat.actUntil) return;
      cat.act = null;
    }
    cat.timer -= dt;
    if (cat.timer > 0) return;
    // up from a nap: a long stretch first
    if (cat.pose === 'curl' && !night) { cat.act = 'stretch'; cat.actUntil = now + C.stretch; cat.pose = 'stretch'; return; }
    // what next
    if (night) { if (cat.doing !== 'curl') catGo(cat, 'curl', 'curl'); else cat.timer = 5; return; }
    const r = hash2(cat.i * 13, Math.floor(now));
    if (cat.key === 'leah' && r < 0.22) { catGo(cat, 'chase', 'ground', 'trot'); return; }
    if (r < 0.36 && bakery) { catGo(cat, 'sit', 'bakery'); return; }
    if (cat.key === 'rio' && r < 0.5 && stores.length) { catGo(cat, 'sit', 'vault'); return; }
    if (r < 0.72 && perches.length) { catGo(cat, 'nap', 'perch'); return; }
    if (r < 0.86) { catGo(cat, 'nap', 'ground'); return; }
    catGo(cat, 'sit', 'ground');
  }

  /** Where a pet hangs about: the dog round the square, the goat by the farm, the horse by the road. */
  function petHome(pet) {
    if (pet.kind === 'dog' && props.square) return [props.square.x, props.square.y + 10, 70];
    if (pet.kind === 'goat') { const f = farms[0]; if (f) { const fp = footprint(f, { width: f.w, height: f.h }); return [fp.x + fp.w / 2, fp.y + fp.d + 10, 40]; } }
    return [(ROAD + 3) * TILE, (PLOT + 1.6) * D, 50];
  }

  function stepPet(pet, dt) {
    const dx = pet.tx - pet.x; const dy = pet.ty - pet.y;
    const d = Math.hypot(dx, dy);
    if (d < 1 || !pet.tx) {
      pet.moving = false;
      pet.wait -= dt;
      if (pet.wait <= 0) {
        const [hx, hy, r] = petHome(pet);
        pet.tx = hx + (hash2(pet.i, now) - 0.5) * r * 2;
        pet.ty = hy + (hash2(now, pet.i + 3) - 0.5) * r * 0.8;
        pet.wait = 1.5 + hash2(pet.i + 9, now) * 4;
      }
      return;
    }
    const sp = (pet.kind === 'dog' ? 34 : pet.kind === 'horse' ? 16 : 12) * dt;
    const m = Math.min(d, sp);
    pet.x += (dx / d) * m; pet.y += (dy / d) * m;
    pet.facing = dx >= 0 ? 1 : -1;
    pet.moving = true;
  }

  function stepChicken(h, dt) {
    if (h.peck > 0) { h.peck -= dt; return; }
    const dx = h.tx - h.x; const dy = h.ty - h.y;
    const d = Math.hypot(dx, dy);
    if (d < 1 || !h.tx) {
      h.wait -= dt;
      if (h.wait <= 0) {
        h.tx = (S(3) + hash2(h.i, now) * 6) * TILE;
        h.ty = (PLOT + 1.3 + hash2(now, h.i) * 1.4) * D;
        h.wait = 1 + hash2(h.i + 1, now) * 3;
        if (hash2(h.i, now + 1) < 0.5) h.peck = 1.2;
      }
      return;
    }
    const m = Math.min(d, 14 * dt);
    h.x += (dx / d) * m; h.y += (dy / d) * m;
    h.facing = dx >= 0 ? 1 : -1;
  }

  let view = { left: -1e9, right: 1e9, top: -1e9, bottom: 1e9 };
  const onScreen = (v) => v.x > view.left && v.x < view.right && v.y > view.top && v.y < view.bottom;

  function update(dt) {
    now += dt;
    if (now - clockAt > 30) {
      clockAt = now;
      clock = villageClock();
      if (!raid) { weather = weatherAt(); event = eventAt(); }
    }
    const hour = testHour ?? (params.has('hour') && Number.isFinite(Number(params.get('hour'))) ? Number(params.get('hour')) : clock.hour);
    const wasNight = night;
    night = !raid && (hour >= V.night.from || hour < V.night.to);
    evening = !raid && !night && hour >= V.evening.from;
    const RT = V.routine;
    const wasPart = dayPart;
    dayPart = night ? 'night'
      : hour >= RT.sunrise[0] && hour < RT.sunrise[1] ? 'sunrise'
        : hour >= RT.lunch[0] && hour < RT.lunch[1] ? 'lunch'
          : hour >= RT.sunset ? 'sunset' : 'day';
    if (!raid && dayPart !== wasPart && wasPart !== 'night') {
      // a new part of the day: everyone out looks up from what they're doing
      for (const v of pool) if (v.active && !v.hidden && !v.free) { v.pathLen = 0; v.timer = Math.min(v.timer, 0.2 + v.i * 0.12); }
    }
    // z's drifting up over the houses at night
    if (night && !raid && now >= nextZzz) {
      nextZzz = now + RT.zzzEvery;
      const homes = houses.length ? houses.map((h) => footprint(h, { width: h.w, height: h.h })) : props.cottages.map((c) => ({ x: c.x - 22, y: c.y - 40, w: 44, d: 0 }));
      if (homes.length) {
        const f = homes[Math.floor(hash2(now, 12) * homes.length) % homes.length];
        spawn(ZZZ, f.x + f.w * (0.3 + hash2(now, 13) * 0.4), f.y - 18, 3, -9, 2.4);
      }
    }
    // ?weekday=5 previews a Friday (0 Sunday … 6 Saturday)
    friday = (params.has('weekday') ? Number(params.get('weekday')) : new Date(`${clock.iso}T12:00:00Z`).getUTCDay()) === 5;
    duskLights = hour >= 18.5 || hour < 6.5 ? 1 : 0;
    if (night !== wasNight) {
      for (const v of pool) {
        if (v.active && !v.hidden) { v.pathLen = 0; v.timer = 0.1 + v.i * 0.15; }
        if (!night && v.hidden && v.where === 'home') v.emergeAt = now + v.i * V.reactions.emergeStagger;
      }
    }
    forgeHot = Math.max(0, forgeHot - dt * 2);
    for (const v of pool) step(v, dt);
    if (catsOn && !raid) for (const cat of cats) stepCat(cat, dt);
    avoid(dt);
    for (const h of chickens) stepChicken(h, dt);
    for (const p of parts) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) { p.alive = false; continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.kind === SPARK || p.kind === CONF) p.vy += 90 * dt;
      if (p.kind === CONF) p.vx *= 0.98;
    }
    // a happy village: a heart over someone now and then
    if (mode === 'own' && !raid && !night && happiness >= BALANCE.keep.happiness.happy && hash2(Math.floor(now * 2), 61) > 0.985) {
      const out = pool.filter((v) => v.active && !v.hidden && onScreen(v));
      if (out.length) { const v = out[Math.floor(hash2(now, 62) * out.length) % out.length]; spawn(HEART, v.x, v.y - v.size, 0, -12, 1.4); }
    }
    // a chatty villager says something now and then, to nobody in particular
    if (!raid && !night && now >= nextChat) {
      nextChat = now + V.personality.chattyEvery * (0.6 + hash2(now, 51) * 0.8);
      const chatty = pool.filter((v) => v.active && !v.hidden && v.personality === 'chatty' && onScreen(v));
      if (chatty.length) { const v = chatty[Math.floor(hash2(now, 52) * chatty.length) % chatty.length]; say(v, lineFor(v)); }
    }
    if (!raid && mode === 'own') {
      for (const pet of pets) { pet.on = mood.streak >= (V.pets[pet.kind] ?? Infinity); if (pet.on) stepPet(pet, dt); }
    }
    // passers-by: in the day, one more every few seconds, up to the cap
    if (!raid && !wild && !night && !alarm && dayPart === 'day' && now >= nextPasser) {
      const P_ = V.passersby;
      nextPasser = now + P_.every[0] + (P_.every[1] - P_.every[0]) * hash2(Math.floor(now), 87);
      const cap = low ? P_.lowCount : P_.count;
      const slots = pool.slice(PASSER_FROM, PASSER_FROM + cap);
      const v = slots.find((x) => !x.active);
      if (v && slots.filter((x) => x.active).length < cap) {
        const who = TRAVELLERS[Math.floor(hash2(Math.floor(now / 7), v.i) * TRAVELLERS.length) % TRAVELLERS.length];
        const seed = Math.floor(now);
        Object.assign(v, {
          active: true, passer: true, role: 'villager', key: 'villager', variant: seed % 4, size: V.villagers.size, name: who.name, personality: who.personality,
          passerLine: who.line, item: seed % 3 === 0 ? 'bread' : null, hidden: false, where: null, leg: 0, seed,
          stops: P_.stops[0] + Math.floor(hash2(seed, v.i) * (P_.stops[1] - P_.stops[0] + 1)),
          x: ROAD * TILE + v.ox, y: (PLOT + 2.6) * D, pathLen: 0, timer: 0, free: false, speedK: 1, doing: null,
        });
      }
    }
    // the guest goes home when the visit's over
    const g = pool[GUEST];
    if (g.active && g.guest && now >= guestLeaves && g.leg < 2) { g.leg = 2; g.pathLen = 0; g.timer = 0; goTile(g, idx(Math.round(ROAD), PLOT + 2), 'leave'); }
    // the bell, festival notes, confetti, ambient sound
    if ((alarm || now < bellUntil) && now >= nextBell) { nextBell = now + V.reactions.bellEvery; keepSound.play('bell', { gap: 1, volume: 0.6 }); }
    if (evening && tavern && now >= nextTavernNote) {
      nextTavernNote = now + V.festival.noteEvery * 1.6;
      const f = footprint(tavern, { width: tavern.w, height: tavern.h });
      spawn(NOTE, f.x + f.w * (0.3 + hash2(now, 9) * 0.4), f.y - 10, (hash2(now, 10) - 0.5) * 10, -14, 2, Math.floor(hash2(now, 11) * 6));
    }
    if (festival() && now >= nextNote) { nextNote = now + V.festival.noteEvery; spawn(NOTE, props.square.x + (hash2(now, 1) - 0.5) * 50, props.square.y - 26, (hash2(now, 2) - 0.5) * 10, -16, 2.2, Math.floor(hash2(now, 3) * 6)); }
    if (reacting('celebrate') && now >= nextConfetti) {
      nextConfetti = now + V.reactions.confettiEvery * (low ? 3 : 1);
      spawn(CONF, props.square.x + (hash2(now, 4) - 0.5) * 90, props.square.y - 70, (hash2(now, 5) - 0.5) * 40, 10, 2.2, Math.floor(hash2(now, 6) * 6));
    }
    if (!raid && now >= nextAmbient) {
      nextAmbient = now + 6 + hash2(now, 8) * 8;
      if (!night && weather.kind === 'clear' && !alarm) keepSound.play('chirp', { gap: 4, volume: 0.35 });
      else if (weather.kind !== 'clear') keepSound.play('wind', { gap: 6, volume: 0.3 });
    }
  }

  /* --- drawing --- */

  function drawVillager(c, v) {
    const P = cur.P;
    const t = cur.t;
    if (weather.kind === 'rain' && !raid && v.role !== 'guard' && !v.hidden) drawUmbrella(c, v, P);
    if (v.item === 'cart') drawCart(c, v.x, v.y, v.facing, v.full, P);
    // how far it has walked: the feet stay planted on the ground
    if (v.wx !== undefined) v.walked = (v.walked ?? 0) + Math.hypot(v.x - v.wx, v.y - v.wy);
    v.wx = v.x; v.wy = v.y;
    const work = v.anim === 'attack' ? WORK[v.doing] ?? 'hammer' : null;
    const anim = v.anim === 'walk' && v.speedK > 1.5 ? 'run' : v.anim;
    drawCharacter(c, v.key, v.x, v.y - v.lift, v.size, P, {
      t, anim, phase: v.phase, seed: v.i * 1.7, facing: v.facing, variant: v.key === 'villager' ? lookOf(v) : v.variant, dist: v.walked ?? 0, work,
    });
    if (v.item === 'heart') drawTool(c, v, P, t);
  }

  function collect(items, P, t, viewIn, { calm = false, scale = 1, low: lowNow = false } = {}) {
    cur.P = P; cur.t = t; cur.scale = scale; cur.calm = calm;
    view = viewIn;
    if (low !== lowNow) { low = lowNow; populate(); }
    if (!calm) {
      const dt = lastT === null ? 0 : Math.min(0.1, Math.max(0, t - lastT));
      update(dt);
    }
    lastT = t;
    for (const v of pool) {
      if (!v.active || v.hidden) continue;
      if (v.x < view.left - 30 || v.x > view.right + 30 || v.y < view.top - 40 || v.y > view.bottom + 40) continue;
      // in front of the scaffolding it climbs: sorted by its foot plus a little
      v.y0 = v.y + (v.lift > 1 ? 2 : 0);
      items.push(proxy(v));
    }
    if (catsOn && !raid) {
      for (const cat of cats) {
        if (cat.hidden || cat.x < view.left - 20 || cat.x > view.right + 20 || cat.y < view.top - 30 || cat.y > view.bottom + 20) continue;
        cat.y0 = cat.y + (cat.h > 0.3 ? 2 : 0);
        items.push(proxy(cat));
      }
    }
    if (!raid && mode === 'own') {
      for (const pet of pets) if (pet.on && pet.x > view.left - 30 && pet.x < view.right + 30 && pet.y > view.top && pet.y < view.bottom + 30) items.push(proxy(pet));
    }
    if (!raid) for (const h of chickens) { if (h.x > view.left - 20 && h.x < view.right + 20 && h.y > view.top && h.y < view.bottom + 20) items.push(proxy(h)); }
    for (const p of propItems) items.push(p);
  }

  // Items are sorted by `y`; a villager's sort key differs from its foot.
  const proxies = new Map();
  function proxy(o) {
    let p = proxies.get(o);
    if (!p) { p = { y: 0, draw: o.draw }; proxies.set(o, p); }
    p.y = o.y0 ?? o.y;
    if (p.y === 0) p.y = o.y;
    return p;
  }

  function drawGround(c, P, t, viewIn) {
    if (raid) return;
    if (props.field && props.field.x + props.field.w > viewIn.left) drawField(c, props.field, P, t);
    if (weather.kind === 'rain' && !low) {
      for (let k = 0; k < V.weather.puddles; k += 1) {
        const x = (open.x0 + hash2(k, 31) * (open.x1 - open.x0 + 4) - 2) * TILE;
        const y = (k % 2 ? open.y1 + 0.6 + hash2(k, 32) * 2 : open.y0 - 1.2 - hash2(k, 33)) * D;
        ellipse(c, x, y, 13 + hash2(k, 34) * 8, 4 + hash2(k, 35) * 2, rgba(P.water, 0.55));
        if (weather.kind === 'rain' && !cur.calm) {
          const a = (t * 0.9 + hash2(k, 36)) % 1;
          c.beginPath(); c.ellipse(x, y, 3 + a * 10, (3 + a * 10) * 0.35, 0, 0, TAU);
          c.strokeStyle = rgba(P.waterLight, 0.6 * (1 - a)); c.lineWidth = 0.8; c.stroke();
        }
      }
    }
  }

  function drawAir(c, P, t) {
    // decorations over the square
    if (!raid && props.square) {
      const sq = props.square;
      const a = { x: sq.x - TILE * 1.6, y: sq.y - 30 };
      const b = { x: sq.x + TILE * 1.6, y: sq.y - 30 };
      const lit = night || duskLights > 0;
      if (event) drawGarland(c, a, b, event, P, t, lit);
      else if (festival()) drawGarland(c, a, b, 'festival', P, t, lit);
      if (event === 'anniversary' && !cur.calm && Math.floor(t * 3) % 4 === 0) spawn(HEART, sq.x + (hash2(t, 7) - 0.5) * 60, sq.y - 20, 0, -12, 1.8);
    }
    for (const p of parts) {
      if (!p.alive) continue;
      const k = p.age / p.life;
      const fade = 1 - k;
      switch (p.kind) {
        case DUST: blob(c, p.x, p.y, 4 + k * 8, 3 + k * 6, P.dirtLight, 0.5 * fade); break;
        case SPARK: line(c, p.x, p.y, p.x - p.vx * 0.03, p.y - p.vy * 0.03, rgba(k < 0.5 ? P.fireCore : P.fire, fade), 1.4); break;
        case CONF: {
          c.save(); c.translate(p.x, p.y); c.rotate(p.age * 8 + p.color);
          c.fillStyle = rgba(P[CONFETTI[p.color % CONFETTI.length]], Math.min(1, fade * 2)); c.fillRect(-2, -1, 4, 2.2);
          c.restore(); break;
        }
        case NOTE: {
          c.font = `${11}px ${P.font}`; c.textAlign = 'center'; c.textBaseline = 'middle';
          c.fillStyle = rgba(P[CONFETTI[p.color % CONFETTI.length]], fade); c.fillText(p.color % 2 ? '♪' : '♫', p.x + Math.sin(p.age * 4) * 4, p.y); break;
        }
        case HEART: heart(c, p.x + Math.sin(p.age * 5) * 3, p.y, 3, rgba(P.flower2, fade), P); break;
        case ZZZ: c.font = `bold ${8 + k * 4}px ${P.font}`; c.textAlign = 'center'; c.fillStyle = rgba(P.white, fade); c.fillText('z', p.x, p.y); break;
        case COIN: circle(c, p.x, p.y, 2.6, rgba(P.btnGold, fade)); break;
        default: break;
      }
    }
  }

  /** Speech bubbles, after the night tint so they stay readable. */
  function drawLabels(c, P) {
    const k = 1 / Math.max(0.7, cur.scale);
    for (const v of pool) {
      if (!v.active || v.hidden || !v.bubble || now > v.bubbleUntil) continue;
      drawBubble(c, v.x, v.y - v.lift - v.size * 1.15, v.bubble, P, Math.min(1.6, k), v.name);
    }
    if (spot.text && now < spot.until) drawBubble(c, spot.x, spot.y, spot.text, P, Math.min(1.6, k));
    if (catsOn) for (const cat of cats) if (!cat.hidden && now < cat.bubbleUntil) drawBubble(c, cat.x, cat.y - cat.lift - 18, cat.line, P, Math.min(1.6, k), `${cat.name} ♥`);
  }

  /** Weather over the screen (identity transform, device pixels). */
  function drawSky(c, P, t, w, h, dpr, light) {
    if (raid) return;
    if (mode === 'own' && happiness < BALANCE.keep.happiness.unhappy) {
      c.save(); c.globalCompositeOperation = 'multiply'; c.fillStyle = rgba(mix(P.stoneLight, P.stone, 0.4), 0.3); c.fillRect(0, 0, w, h); c.restore();
    }
    if (weather.kind === 'rain') {
      c.save(); c.globalCompositeOperation = 'multiply'; c.fillStyle = rgba(mix(P.stoneLight, P.waterLight, 0.4), 0.22); c.fillRect(0, 0, w, h); c.restore();
      if (!low && !cur.calm) {
        c.strokeStyle = rgba(P.waterLight, 0.55);
        c.lineWidth = 1.2 * dpr;
        c.beginPath();
        for (let i = 0; i < V.weather.drops; i += 1) {
          const sp = 0.8 + hash2(i, 41) * 0.4;
          const x = ((hash2(i, 42) * (w + 80) + t * 70 * dpr * sp) % (w + 80)) - 40;
          const y = ((hash2(i, 43) * (h + 80) + t * 560 * dpr * sp) % (h + 80)) - 40;
          c.moveTo(x, y); c.lineTo(x - 3 * dpr, y + 13 * dpr);
        }
        c.stroke();
      }
    } else if (weather.kind === 'snow') {
      c.save(); c.globalCompositeOperation = 'screen'; c.fillStyle = rgba(P.white, 0.08); c.fillRect(0, 0, w, h); c.restore();
      if (!low && !cur.calm) {
        c.fillStyle = rgba(P.white, 0.9);
        for (let i = 0; i < V.weather.flakes; i += 1) {
          const sp = 0.6 + hash2(i, 44) * 0.6;
          const x = ((hash2(i, 45) * w + Math.sin(t * 0.8 + i) * 14 * dpr) % w + w) % w;
          const y = (hash2(i, 46) * h + t * 38 * dpr * sp) % h;
          c.beginPath(); c.arc(x, y, (1.2 + hash2(i, 47) * 1.6) * dpr, 0, TAU); c.fill();
        }
      }
    }
  }

  /** Lamps, torches and festival lanterns light up after dark. */
  function lights(points) {
    glowCount = 0;
    const add = (x, y, r) => {
      let g = glowPool[glowCount];
      if (!g) { g = { x: 0, y: 0, r: 0 }; glowPool.push(g); }
      g.x = x; g.y = y; g.r = r; glowCount += 1;
      points.push(g);
    };
    for (const l of props.lamps) add(l.x, l.y - 29, 6);
    if (props.forge) add(props.forge.x - 4, props.forge.y - 12, 7);
    for (const h of props.cottages) { add(h.x - 14, h.y - 12, 4); add(h.x + 14, h.y - 12, 4); }
    for (const v of pool) if (v.active && !v.hidden && v.item === 'torch') add(v.x + v.facing * v.size * 0.3, v.y - v.size * 0.52 - 12, 6);
  }

  function smoke(points) {
    for (const h of props.cottages) points.push(h.smoke);
  }

  /* --- taps --- */

  const spot = { x: 0, y: 0, text: '', until: 0 };

  function lineFor(v) {
    const L = VILLAGER_LINES;
    const left = mood.total - mood.done;
    const day = [];
    const part = dayPart === 'sunrise' || (clock.hour >= 6 && clock.hour < 11) ? 'morning' : dayPart === 'lunch' ? 'noon' : night ? 'night' : evening || dayPart === 'sunset' ? 'evening' : null;
    const greet = part ? pick(TIME_LINES[part], v.i) : '';
    if (mode === 'own' && mood.total > 0) {
      if (left > 0) day.push(`${greet ? `${greet} ` : ''}${left === 1 ? '1 habit to go.' : `${left} habits to go.`}`);
      else day.push(`${greet ? `${greet} ` : ''}Every habit done. Party in the square!`);
    } else if (greet) day.push(greet);
    if (v.doing === 'nap') return 'Zzz… huh? I wasn’t asleep!';
    if (v.guest) return v.guestLine;
    if (v.passer) return v.passerLine;
    if (mode === 'own' && happiness < BALANCE.keep.happiness.unhappy) day.push('Everyone’s a bit glum lately.', 'Could do with some cheering up.', 'A bakery would be nice…');
    if (mode === 'own' && happiness >= BALANCE.keep.happiness.happy) day.push('Best village in the valley!', 'Never been happier.');
    day.push(...(PERSONALITY_LINES[v.personality] ?? []));
    if (mode === 'own' && mood.streak >= 2) day.push(`${mood.streak} days in a row! Don’t stop now.`);
    if (reacting('repair')) day.push(...L.repair);
    if (wallet.gold >= wallet.cap && wallet.cap > 1) day.push('The vault is bursting!');
    const own = L[v.role] ?? [];
    const all = [...day, ...day, ...own, ...L.any];
    return all[Math.floor(hash2(v.i, Math.floor(now * 7)) * all.length) % all.length];
  }

  /** A tap on the world. True if a villager, the forge or the statue took it. */
  function tap(wx, wy) {
    let best = null;
    for (const v of pool) {
      if (!v.active || v.hidden) continue;
      const top = v.y - v.lift - v.size * 1.2;
      if (Math.abs(wx - v.x) < Math.max(9, v.size * 0.5) && wy > top && wy < v.y + 4 && (!best || v.y > best.y)) best = v;
    }
    if (best) {
      say(best, lineFor(best));
      best.named = true;
      if (best.role === 'kid') spawn(HEART, best.x, best.y - best.size, 0, -14, 1);
      keepSound.play('click', { volume: 0.5 });
      return true;
    }
    if (props.wagon && Math.abs(wx - props.wagon.x + 8) < 34 && wy > props.wagon.y - 40 && wy < props.wagon.y + 6) {
      spot.x = props.wagon.x; spot.y = props.wagon.y - 42; spot.text = 'Fine wares from far away!'; spot.until = now + V.bubbleSeconds;
      onMerchant?.();
      return true;
    }
    if (catsOn) {
      for (const cat of cats) {
        if (cat.hidden) continue;
        if (Math.abs(wx - cat.x) < 11 && wy > cat.y - cat.lift - 18 && wy < cat.y - cat.lift + 4) {
          cat.line = CAT_LINES[cat.key][Math.floor(hash2(cat.i, Math.floor(now * 3)) * CAT_LINES[cat.key].length) % CAT_LINES[cat.key].length];
          cat.bubbleUntil = now + V.bubbleSeconds;
          // the scene flies the camera onto it for a moment (tapFocus)
          focus = cat;
          spawn(HEART, cat.x, cat.y - cat.lift - 16, 0, -14, 1.4);
          spawn(HEART, cat.x + 5, cat.y - cat.lift - 14, 6, -12, 1.2);
          keepSound.play('meow', { volume: 0.6 });
          if (cat.pose === 'nap' || cat.pose === 'curl') { cat.pose = 'sit'; cat.timer = 2.5; }
          return true;
        }
      }
    }
    const f = props.forge;
    if (f && Math.abs(wx - f.x) < 16 && wy > f.y - 18 && wy < f.y + 4) {
      forgeHot = 1;
      for (let k = 0; k < 8; k += 1) spawn(SPARK, f.x - 4, f.y - 12, (hash2(k, now) - 0.5) * 90, -40 - hash2(now, k) * 40, 0.6);
      keepSound.play('hammer', { volume: 0.5 });
      return true;
    }
    const s = props.statue;
    if (s && statueTier() && Math.abs(wx - s.x) < 12 && wy > s.y - 40 && wy < s.y + 4) {
      spot.x = s.x; spot.y = s.y - 40; spot.until = now + V.bubbleSeconds;
      spot.text = mood.streak === 1 ? 'A 1-day streak. It’s a start!' : `${mood.streak}-day streak`;
      return true;
    }
    for (const h of chickens) {
      if (Math.abs(wx - h.x) < 8 && wy > h.y - 12 && wy < h.y + 3) {
        h.peck = 0.8; spot.x = h.x; spot.y = h.y - 12; spot.text = 'Bawk!'; spot.until = now + 1.6;
        return true;
      }
    }
    return false;
  }

  /** A building was tapped: the bell rings, the mine wheel races, anything else bounces. */
  function poke(b) {
    if (!b) return;
    const p = pokes.get(b.id) ?? { spin: 0, until: 0, squashUntil: 0 };
    p.until = now + V.poke.spin;
    p.squashUntil = now + V.poke.squash;
    pokes.set(b.id, p);
    if (b.type === 'townhall') { bellUntil = now + V.poke.bell; nextBell = now; }
  }

  /** Extra clock for a poked building's moving parts (the mine wheel spins faster). */
  function spin(id) {
    const p = pokes.get(id);
    if (!p) return 0;
    if (now < p.until) p.spin += 0.05;
    return p.spin;
  }

  /** A bounce for a poked building: { sx, sy } or null. */
  function squash(id) {
    const p = pokes.get(id);
    if (!p || now >= p.squashUntil) return null;
    const k = 1 - (p.squashUntil - now) / V.poke.squash;
    const e = Math.sin(k * Math.PI * 3) * (1 - k) * 0.08;
    return { sx: 1 + e, sy: 1 - e };
  }

  /* --- the outside world --- */

  function setAlarm(on) {
    if (on === alarm) return;
    alarm = on;
    for (const v of pool) {
      if (!v.active) continue;
      if (on) { if (!v.hidden || v.where !== 'home') { v.hidden = false; v.pathLen = 0; v.timer = 0; v.free = false; } }
      else if (v.hidden && v.where === 'hall') v.emergeAt = now + 0.6 + v.i * V.reactions.emergeStagger;
      else { v.pathLen = 0; v.timer = 0.2; }
    }
    if (on) { nextBell = now; keepSound.play('bell', { volume: 0.7 }); }
    buildPropItems();
  }

  function react(kind) {
    reaction = { kind, until: now + (kind === 'celebrate' ? V.reactions.celebrate : V.reactions.repair) };
    for (const v of pool) if (v.active && !v.hidden) { v.pathLen = 0; v.timer = 0.1 + v.i * 0.08; }
    if (kind === 'celebrate') keepSound.play('cheer', { volume: 0.6 });
  }

  function visit(name, color) {
    const v = pool[MESSENGER];
    if (v.active) return;
    Object.assign(v, {
      active: true, messenger: true, role: 'messenger', key: 'villager', variant: 1, size: V.villagers.size,
      item: 'heart', hidden: false, leg: 0, x: ROAD * TILE, y: (PLOT + 2.6) * D, pathLen: 0, timer: 0, free: false, speedK: 1,
    });
    mood.visitLine = `${name} sends a heart!`;
    if (color) v.variant = 1;
  }

  return {
    setLayout,
    /** The keep's guards on duty: [{ kind, post }]. They keep watch by their post. */
    setGuards(list) { guardList = list ?? []; populate(); },
    /** Rio and Leah live in this keep (the owner's: setCats(true)), and come along when it's scouted. */
    setCats(on) { catsOn = Boolean(on) && !raid; },
    /**
     * What the last tap landed on that the camera should look at for a
     * moment (a cat), once: { x, y } world px (its middle, off the ground), or null.
     */
    tapFocus() {
      const c = focus;
      focus = null;
      return c ? { x: c.x, y: c.y - c.lift - 6, follow: () => ({ x: c.x, y: c.y - c.lift - 6 }) } : null;
    },
    /** A Wild lands camp (scouting one, or raiding it): only its garrison, drawn as skeletons. */
    setWild(on) {
      if (wild === Boolean(on)) return;
      wild = Boolean(on);
      if (wild) { for (const v of pool) if (v.i < GUARD_FROM) { v.active = false; } for (const v of pool) if (v.i >= PASSER_FROM) v.active = false; }
      populate();
    },
    get wild() { return wild; },
    /** The travelling merchant is at the market today; `onTap` opens his wares. */
    setMerchant(on, onTap = null) { merchantHere = Boolean(on); onMerchant = onTap; buildPropItems(); },
    /** A villager from another keep comes to visit for a while. */
    guest(name, from) {
      const v = pool[GUEST];
      if (v.active || raid) return false;
      Object.assign(v, {
        active: true, guest: true, role: 'villager', key: 'villager', variant: 3, size: V.villagers.size, name, personality: 'chatty',
        item: null, hidden: false, leg: 0, x: ROAD * TILE, y: (PLOT + 2.6) * D, pathLen: 0, timer: 0, free: false, speedK: 1,
        guestLine: `Just visiting from ${from}’s keep! Lovely place.`,
      });
      guestLeaves = now + V.guest.stay;
      say(v, `Hello! I’m from ${from}’s keep.`);
      return true;
    },
    /** How hard the wind blows: the trees sway with it. */
    wind: () => (raid ? 1 : weather.kind === 'rain' ? V.rain.wind : weather.kind === 'snow' ? V.rain.snowWind : 1),
    /** How many live here (the server decides, by the habits). */
    setPopulation(n) { const next = Number.isFinite(n) ? n : null; if (next !== population) { population = next; populate(); } },
    /** The village's happiness, 0–100. */
    setHappiness(n) { happiness = Number.isFinite(n) ? n : 50; },
    /** For tests: where the cats are and what they're doing. */
    get cats() {
      return cats.map((c) => {
        const t = tileAt(c.x, c.y);
        // inside: what's under it, unless it's standing on top (a wall, a bench) or in the air
        return { name: c.name, x: Math.round(c.x), y: Math.round(c.y), doing: c.doing, pose: c.pose, hidden: c.hidden, h: Math.round(c.h * 100) / 100, jumping: Boolean(c.jump), under: blocked[t], perch: perchH[t], gait: c.gait };
      });
    },
    /** For tests: a tile's grid value (0 free, 1 building, 2 wall, 3 prop, 4 low) and perch height, by tile. */
    gridAt(tx, ty) { return inGrid(tx, ty) ? { blocked: blocked[idx(tx, ty)], perch: perchH[idx(tx, ty)] } : null; },
    /** 0..1: the mosque's glow at the prayer times. */
    prayer: () => (mosque && !raid ? prayerGlow() : 0),
    /**
     * What the 3D keep draws of the village (read only; the village runs it):
     * its people (pool: villagers, guards, the messenger, a guest), the cats,
     * pets and chickens, and the heroes waiting by the hero hall.
     */
    scene3d() {
      const spots = [];
      if (hall && !raid) {
        const f = footprint(hall, { width: hall.w, height: hall.h });
        const list = heroes.slice(0, V.heroes.shown + 1);
        list.forEach((h, k) => spots.push({
          key: h.key, home: Boolean(h.home), k,
          x: f.x + f.w * (0.18 + (k / Math.max(1, list.length - 1)) * 0.64), y: f.y + f.d + 8 + (k % 2) * 4,
        }));
      }
      return { pool, cats: catsOn && !raid && !wild ? cats : [], pets: !raid && !wild && mode === 'own' ? pets.filter((p) => p.on) : [], chickens: raid || wild ? [] : chickens, heroes: wild ? [] : spots, wagon: props.wagon, raid, wild };
    },
    /** 'clear' | 'rain' | 'snow': the sky the 3D keep draws. */
    weatherKind: () => (raid ? 'clear' : weather.kind),
    /** Heroes to show outside the hero hall: [{ key, level, home }]. */
    setHeroes(list) { heroes = list ?? []; buildPropItems(); },
    setMood(m) { mood = { ...mood, ...m }; },
    setWallet(w) { wallet = { gold: w.gold ?? 0, cap: Math.max(1, w.cap ?? 1) }; },
    setAlarm,
    react,
    visit,
    poke,
    tap,
    spin,
    squash,
    collect,
    drawGround,
    drawAir,
    drawLabels,
    drawSky,
    lights,
    smoke,
    // in an alarm every flag turns red (the palette's red, so both themes follow)
    flag: () => (alarm && cur.P ? rgba(cur.P.btnRed) : null),
    /** 'own' or 'scout': the same village showing my keep or someone else's (no mood, statue or flame there). */
    setMode(m) { if (!raid) mode = m; },
    /** For tests: set the village's hour (null to follow the clock again). */
    setHour(h) { testHour = h; },
    /** For tests: the walk a villager would plan from one tile to another, and how much of it is on paths. */
    plan(fx, fy, gx, gy) {
      const v = { x: cx(fx), y: cy(fy), path: new Int16Array(PATH_MAX), pathLen: 0, pathAt: 0 };
      beginGoals(); goalTile(idx(gx, gy));
      if (!route(v)) return null;
      let paved = 0;
      for (let k = 0; k < v.pathLen; k += 1) paved += onPath[v.path[k]];
      return { steps: v.pathLen, paved, tiles: Array.from(v.path.slice(0, v.pathLen), (i) => [txOf(i), tyOf(i)]) };
    },
    /** For tests (?debug=1): who is out, where, and what they last said. */
    get villagers() {
      return pool.filter((v) => v.active && !v.hidden).map((v) => ({ guest: Boolean(v.guest), umbrella: weather.kind === 'rain' && v.role !== 'guard', name: v.name, personality: v.personality, role: v.role, x: Math.round(v.x + (v.sx ?? 0)), y: Math.round(v.y + (v.sy ?? 0)), doing: v.doing, bubble: now < v.bubbleUntil ? v.bubble : '' }));
    },
    get state() {
      return {
        alarm, night, weather: weather.kind, event, festival: festival(), sleepy: sleepy(),
        out: pool.filter((v) => v.active && !v.hidden).length, inside: pool.filter((v) => v.active && v.hidden && v.where === 'hall').length,
        home: pool.filter((v) => v.active && v.hidden && v.where === 'home').length, active: pool.filter((v) => v.active).length,
        reaction: reaction && now < reaction.until ? reaction.kind : null, particles: parts.filter((p) => p.alive).length,
        statue: statueTier(), flame: flameScale(), evening, friday, dayPart, happiness, population,
        pets: pets.filter((p) => p.on).map((p) => p.kind), merchant: Boolean(props.wagon),
        at: Object.fromEntries(['tavern', 'shop', 'sell', 'farm', 'bake', 'home', 'lunch', 'stretch', 'read', 'lift', 'write', 'pray'].map((k) => [k, pool.filter((v) => v.active && v.doing === k).length])),
      };
    },
  };
}
