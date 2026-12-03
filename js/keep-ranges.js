/**
 * Ranges on the ground: how far a defence reaches, what a guard post's guards
 * protect, where a trap goes off, and a hero's reach before it's dropped.
 *
 * Drawn on the scene's own canvas, under the buildings, as soft ellipses (a
 * tile is TILE wide and TILE × TILT deep, so a circle on the ground is an
 * ellipse on screen). Each fill is faint, so where ranges overlap the ground
 * looks darker and a gap nobody covers stays clear. Nothing here makes a
 * canvas or keeps anything between frames.
 */

import { TILE, TILT } from './keep-art.js?v=109';
import { rgba, mix, TAU } from './keep-paint.js?v=109';
import { BALANCE, buildingAt, DEFENSES, TRAPS } from './keep-balance.js?v=109';

const D = TILE * TILT;

/** Each kind of range in its own colour (a palette key, so both themes follow). */
const COLOUR = {
  townhall: 'btnGold', archer: 'leaf', cannon: 'fire', magetower: 'magic', crossbow: 'btnBlue',
  watchtower: 'water', guardpost: 'shield', trap: 'btnRed', bombtrap: 'btnRed', hero: 'btnGold',
};

/**
 * What a building covers at a level, in tiles from its centre, or null if
 * nothing: { r, outer?, label, hits, colour, tiles }. `outer` is a second,
 * further ring (the watchtower reaches flyers further). Measured the way the
 * raid measures it (keep-sim.js): a defence reaches its range past half its
 * footprint (`half`); guards run out from their post; a trap's blast is
 * round its middle. `tiles` is the plain range, for the words.
 */
export function rangeOf(type, level = 1, half = 0) {
  const lv = Math.max(1, level);
  if (DEFENSES.has(type)) {
    const s = buildingAt(type, lv);
    if (!s?.range) return null;
    return {
      r: s.range + half,
      tiles: s.range,
      outer: s.airRange ? s.range + s.airRange + half : 0,
      hits: s.prefersAir ? 'Flyers first, then ground' : s.air && s.ground ? 'Ground and air' : s.air ? 'Air only' : 'Ground only',
      label: 'Range',
      colour: COLOUR[type] ?? 'btnGold',
    };
  }
  if (type === 'guardpost') {
    return { r: BALANCE.guards.aggro, tiles: BALANCE.guards.aggro, outer: 0, hits: 'Guards run out at raiders in here', label: 'Guards protect', colour: COLOUR.guardpost };
  }
  if (TRAPS.has(type)) {
    const s = buildingAt(type, lv);
    return { r: s.radius, tiles: s.radius, outer: 0, hits: 'Troops on foot', label: 'Blast', colour: COLOUR[type] };
  }
  return null;
}

/** A hero's reach, for its card and the press-and-hold preview: melee, short or long. */
export function heroReach(troop) {
  if (!troop) return null;
  const r = troop.range ?? 0;
  const kind = r <= 1 ? 'Melee' : r < 3 ? 'Short' : 'Long';
  const targets = {
    any: 'Anything nearest', defenses: 'Defences first', walls: 'Walls in the way', allies: 'Heals allies',
  }[troop.targets] ?? 'Anything nearest';
  const short = { any: 'Any', defenses: 'Defences', walls: 'Walls', allies: 'Allies' }[troop.targets] ?? 'Any';
  return { r, kind, targets, short, flying: Boolean(troop.flying) };
}

/** A ring's colour as rgb, from a palette key. */
export function rangeColour(P, key) {
  return P[key] ?? P.btnGold;
}

/**
 * One range on the ground, centred on (x, y) in world pixels.
 * strong: the one the player is looking at (a brighter edge, a little pulse).
 * k: world pixels per screen pixel, so the dashes and lines stay the same
 * width on screen at any zoom.
 */
export function drawRange(c, P, x, y, spec, { strong = false, t = 0, k = 1, alpha = 1 } = {}) {
  if (!spec || !spec.r) return;
  const col = rangeColour(P, spec.colour);
  const edge = mix(col, P.outline, 0.4);
  const pulse = strong ? 1 + Math.sin(t * 3) * 0.012 : 1;
  const rx = spec.r * TILE * pulse;
  const ry = spec.r * D * pulse;
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, TAU);
  c.fillStyle = rgba(mix(col, P.outline, 0.15), (strong ? 0.26 : 0.17) * alpha);
  c.fill();
  c.setLineDash([10 * k, 6 * k]);
  c.lineDashOffset = strong ? -t * 14 * k : 0;
  c.lineWidth = (strong ? 3 : 2.2) * k;
  c.strokeStyle = rgba(edge, (strong ? 0.95 : 0.8) * alpha);
  c.stroke();
  if (spec.outer) {
    c.beginPath();
    c.ellipse(x, y, spec.outer * TILE * pulse, spec.outer * D * pulse, 0, 0, TAU);
    c.setLineDash([3 * k, 6 * k]);
    c.lineWidth = 1.4 * k;
    c.strokeStyle = rgba(edge, 0.6 * alpha);
    c.stroke();
  }
  c.setLineDash([]);
  c.lineDashOffset = 0;
}
