/**
 * The land round the keep, and the life in it.
 *
 * The keep's plot (BALANCE.land.grid tiles square) sits in a valley: a cliff along the back with a
 * plateau and hills above it, a river coming over the cliff as a waterfall
 * and running down the right side under a bridge, a dirt road up to the keep
 * from the south, forests on every side and fog where the world ends.
 * The plot itself is a mown meadow with soft edges; the grid only shows
 * while something is being placed.
 *
 * Two layers, for speed:
 *   - the ground (grass, road, river bed, cliff, rocks, flowers) is painted
 *     once into 256-pixel chunks, cached per zoom bucket (keep-paint.js);
 *   - everything that moves is drawn every frame: water shimmer, the
 *     waterfall, trees swaying, smoke, birds, butterflies, villagers on their
 *     rounds, fireflies at night, the fog, and a tint from the real time of day.
 *
 * Positions are in tiles (TILE across, TILE×TILT deep), like the buildings.
 */

import { TILE, TILT, drawCharacter } from './keep-art.js?v=103';
import { BALANCE } from './keep-balance.js?v=103';
import {
  TAU, rgba, mix, shade, rrect, circle, ellipse, paint, texture, blob,
  sprite, drawSprite, seeded, hash2,
} from './keep-paint.js?v=103';

const D = TILE * TILT;           // world pixels per tile, going down
export const PLOT = BALANCE.land.grid;

/*
 * The valley was laid out round a 20-tile plot. Its tile positions are
 * kept as they were and stretched onto the plot as it is now: the middle
 * stretches with the plot, and anything outside keeps its distance from
 * the plot's edge, so the river, the roads, the cliff and the forests stay
 * where they belong round a bigger keep.
 */
const OLD = 20;
const S = (v) => (v <= 0 ? v : v >= OLD ? v + (PLOT - OLD) : (v * PLOT) / OLD);
const SP = ([x, y]) => [S(x), S(y)];

/** The world's edge, in tiles: how far the camera may roam. */
export const WORLD = { x0: -14, x1: S(34), y0: -12, y1: S(31) };
export const WORLD_PX = { left: WORLD.x0 * TILE, right: WORLD.x1 * TILE, top: WORLD.y0 * D, bottom: WORLD.y1 * D };

/* ============================================================== layout == */

const px = ([x, y]) => [x * TILE, y * D];

// Polylines in tiles.
const RIVER = [[23.6, -12.5], [24.6, -8.5], [25.4, -5.8], [25.1, -1], [26.2, 4], [25.5, 9], [26.4, 14], [25.6, 20], [27, 26], [26.2, 32]].map(SP);
const RIVER_W = 2.7;
const ROAD_IN = BALANCE.land.road.x + BALANCE.land.road.w / 2;   // where the south road meets the plot
const ROADS = [
  // up from the south and on through the plot's own open road to the keep
  { pts: [...[[8.6, 32], [9.2, 28.5], [11.2, 25.4], [10.2, 22.4]].map(SP), [ROAD_IN, PLOT + 0.4], [ROAD_IN, PLOT - 2.5], [ROAD_IN, PLOT - 5.6]], w: 2.1 },
  { pts: [[20.4, 10.5], [23.5, 10.8], [26, 11.4], [29, 11.2], [31.5, 10.4], [35, 10.8]].map(SP), w: 1.8 },
  { pts: [[-0.4, 13], [-3, 13.6], [-6.5, 12.6], [-10, 14], [-15, 13.4]].map(SP), w: 1.5 },
];
const BRIDGE = { x: S(25.95), y: S(11.35) };   // where the east road crosses the river

/** The foot of the cliff along the back, in tiles, by x. */
const cliffBase = (x) => -6.2 + Math.sin(x * 0.35) * 0.55 + Math.sin(x * 0.13 + 1) * 0.6;
const CLIFF_H = 52;   // world pixels: how tall the rock face stands

function smooth(points, steps = 6) {
  // Catmull-Rom through the points, so roads and rivers bend instead of kink.
  const out = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push([0, 1].map((k) => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

const RIVER_PTS = smooth(RIVER).map(px);
const ROAD_PTS = ROADS.map((r) => ({ pts: smooth(r.pts).map(px), w: r.w * TILE }));

function distToLine(x, y, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * k, y - ay - dy * k));
  }
  return best;
}

/** True where nothing should grow: the plot (and its raid band), roads, the river. */
function busy(x, y, margin = 0.6, plot = 3.6) {
  const tx = x / TILE;
  const ty = y / D;
  if (tx > -plot - margin && tx < PLOT + plot + margin && ty > -plot - margin && ty < PLOT + plot + margin) return true;
  if (distToLine(x, y, RIVER_PTS) < RIVER_W * TILE * 0.5 + 14) return true;
  for (const r of ROAD_PTS) if (distToLine(x, y, r.pts) < r.w * 0.5 + 10) return true;
  return false;
}

/** Off the plateau's edge (the cliff face and the strip just under it). */
function onCliff(x, y) {
  const base = cliffBase(x / TILE) * D;
  return y > base - CLIFF_H - 6 && y < base + 10;
}

/* --- trees, rocks, flowers: placed once, from a seed --- */

const TREES = [];
const ROCKS = [];
const FLOWERS = [];
const TUFTS = [];
(() => {
  const rnd = seeded(20261129);
  const W = WORLD_PX;
  // Forest clumps: centres, each a cluster of trees.
  const clumps = [
    [-10, 2, 5], [-9, 18, 6], [-7, 26, 4], [-11, -9, 4], [3, -10, 5], [14, -10, 5], [19, -9.5, 3],
    [31, -6, 3], [31, 4, 4], [31.5, 20, 4], [31, 28, 3], [1, 28, 4], [18, 28, 4], [22, 28, 2], [-3, 31, 3],
    // close round the keep, where a raid's drop band hides them
    [-2.6, 3, 2], [-2.6, 16, 2], [3, -2.4, 2], [16, -2.5, 2], [22.6, 3, 2], [22.4, 17, 2], [4, 22.6, 2], [16.5, 22.8, 2],
  ];
  for (const [cx0, cy0, n] of clumps) {
    const cx = S(cx0);
    const cy = S(cy0);
    for (let i = 0; i < n * 3; i += 1) {
      const x = (cx + (rnd() - 0.5) * n * 1.8) * TILE;
      const y = (cy + (rnd() - 0.5) * n * 1.4) * D;
      if (x < W.left || x > W.right || y < W.top || y > W.bottom) continue;
      if (busy(x, y, 0.4, 1.1) || onCliff(x, y)) continue;
      const high = y < cliffBase(x / TILE) * D - CLIFF_H;
      TREES.push({
        x, y,
        kind: rnd() < (high ? 0.55 : 0.3) ? 'pine' : rnd() < 0.12 ? 'autumn' : 'oak',
        size: 0.8 + rnd() * 0.55,
        phase: rnd() * TAU,
        variant: Math.floor(rnd() * 3),
      });
    }
  }
  // Single trees dotted about.
  for (let i = 0; i < 70; i += 1) {
    const x = W.left + rnd() * (W.right - W.left);
    const y = W.top + rnd() * (W.bottom - W.top);
    if (busy(x, y, 1.2) || onCliff(x, y)) continue;
    TREES.push({ x, y, kind: rnd() < 0.3 ? 'pine' : 'oak', size: 0.7 + rnd() * 0.4, phase: rnd() * TAU, variant: Math.floor(rnd() * 3) });
  }
  for (let i = 0; i < 90; i += 1) {
    const x = W.left + rnd() * (W.right - W.left);
    const y = W.top + rnd() * (W.bottom - W.top);
    if (busy(x, y, -2.8) && !(x > -3 * TILE && x < (PLOT + 3) * TILE && y > -3 * D && y < (PLOT + 3) * D && rnd() < 0.3)) continue;
    if (onCliff(x, y)) continue;
    if (x > -0.2 * TILE && x < (PLOT + 0.2) * TILE && y > -0.2 * D && y < (PLOT + 0.2) * D) continue;
    ROCKS.push({ x, y, r: 3 + rnd() * (rnd() < 0.15 ? 12 : 5), seed: Math.floor(rnd() * 1000) });
  }
  for (let i = 0; i < 60; i += 1) {
    const cx = W.left + rnd() * (W.right - W.left);
    const cy = W.top + rnd() * (W.bottom - W.top);
    if (onCliff(cx, cy)) continue;
    const near = distToLine(cx, cy, RIVER_PTS) < RIVER_W * TILE * 0.5 + 8;
    if (near) continue;
    const color = 1 + Math.floor(rnd() * 3);
    const n = 4 + Math.floor(rnd() * 8);
    for (let k = 0; k < n; k += 1) {
      FLOWERS.push({ x: cx + (rnd() - 0.5) * 40, y: cy + (rnd() - 0.5) * 24, color, r: 1.4 + rnd() * 1.1 });
    }
  }
  for (let i = 0; i < 420; i += 1) {
    const x = W.left + rnd() * (W.right - W.left);
    const y = W.top + rnd() * (W.bottom - W.top);
    if (onCliff(x, y)) continue;
    if (distToLine(x, y, RIVER_PTS) < RIVER_W * TILE * 0.5 + 4) continue;
    if (ROAD_PTS.some((r) => distToLine(x, y, r.pts) < r.w * 0.5)) continue;
    TUFTS.push({ x, y, s: 0.7 + rnd() * 0.8, tone: rnd() });
  }
  TREES.sort((a, b) => a.y - b.y);
})();

/**
 * The valley's layout, for the 3D keep (keep-world3d.js), so it stands where
 * this painted one does: polylines and scenery in world pixels (x, y on the
 * ground; a tile is TILE across and D deep), the cliff's foot in tiles.
 */
export function worldLayout() {
  return { TREES, ROCKS, FLOWERS, TUFTS, RIVER_PTS, RIVER_W, ROAD_PTS, BRIDGE, WORLD, cliffBase, CLIFF_H, D, PLOT };
}

/** Butterflies live near the flowers closest to the keep. */
const BUTTERFLY_HOMES = FLOWERS.filter((f, i) => i % 5 === 0)
  .sort((a, b) => Math.hypot(a.x - (PLOT * TILE) / 2, a.y - (PLOT * D) / 2) - Math.hypot(b.x - (PLOT * TILE) / 2, b.y - (PLOT * D) / 2))
  .slice(0, 9);

/* ============================================================== ground == */

const CHUNK = 256;

function chunkKey(cx, cy, P) { return `chunk:${P.id}:${cx}:${cy}`; }

/** Paints the ground of one chunk (world rect x0, y0, CHUNK square). */
function paintChunk(c, P, x0, y0) {
  const x1 = x0 + CHUNK;
  const y1 = y0 + CHUNK;
  c.save();
  c.beginPath(); c.rect(x0, y0, CHUNK, CHUNK); c.clip();

  // Grass, with big soft patches of light and shade.
  c.fillStyle = rgba(P.grass);
  c.fillRect(x0, y0, CHUNK, CHUNK);
  for (let gy = Math.floor(y0 / 64) - 1; gy <= Math.ceil(y1 / 64) + 1; gy += 1) {
    for (let gx = Math.floor(x0 / 64) - 1; gx <= Math.ceil(x1 / 64) + 1; gx += 1) {
      const h = hash2(gx, gy);
      const tone = h < 0.33 ? P.grassLight : h < 0.66 ? P.grassDark : P.meadow;
      blob(c, gx * 64 + hash2(gy, gx) * 64, gy * 64 + h * 64, 62, 46, tone, 0.5);
    }
  }

  // The plateau behind the cliff: higher ground, a little lighter.
  c.beginPath();
  c.moveTo(x0 - 20, y0 - 20);
  for (let x = x0 - 20; x <= x1 + 20; x += 8) c.lineTo(x, cliffBase(x / TILE) * D - CLIFF_H);
  c.lineTo(x1 + 20, y0 - 20);
  c.closePath();
  c.fillStyle = rgba(mix(P.grassLight, P.grass, 0.35));
  c.fill();

  // The plot: a mown meadow with soft edges.
  for (let k = 0; k < 5; k += 1) {
    const g = 10 - k * 2.4;
    rrect(c, -g, -g, PLOT * TILE + g * 2, PLOT * D + g * 2, 18);
    c.fillStyle = rgba(P.meadow, 0.14 + k * 0.05);
    c.fill();
  }
  c.save();
  rrect(c, 2, 2, PLOT * TILE - 4, PLOT * D - 4, 14);
  c.clip();
  // mowing stripes
  for (let i = 0; i < PLOT; i += 2) {
    c.fillStyle = rgba(P.white, 0.045);
    c.fillRect(i * TILE, 0, TILE, PLOT * D);
  }
  c.restore();

  // Grass texture over everything so far.
  c.beginPath(); c.rect(x0, y0, CHUNK, CHUNK);
  texture(c, 'grass', P, 1, 0.5);

  // The river bed and banks.
  strokeLine(c, RIVER_PTS, RIVER_W * TILE + 12, rgba(shade(P, P.dirt, 0.15)));
  strokeLine(c, RIVER_PTS, RIVER_W * TILE + 6, rgba(P.dirtLight));
  strokeLine(c, RIVER_PTS, RIVER_W * TILE, rgba(P.waterDeep));
  strokeLine(c, RIVER_PTS, RIVER_W * TILE * 0.72, rgba(P.water));
  strokeLine(c, RIVER_PTS, RIVER_W * TILE * 0.28, rgba(mix(P.water, P.waterLight, 0.5)));

  // Roads: a dark edge, packed dirt, a worn lighter middle and two ruts.
  for (const r of ROAD_PTS) {
    strokeLine(c, r.pts, r.w + 5, rgba(shade(P, P.grassDark, 0.12), 0.8));
    strokeLine(c, r.pts, r.w + 2, rgba(P.dirtDark));
    strokeLine(c, r.pts, r.w, rgba(P.dirt));
    strokeLine(c, r.pts, r.w * 0.55, rgba(P.dirtLight, 0.7));
    c.save();
    c.setLineDash([7, 9]);
    strokeLine(c, offsetLine(r.pts, r.w * 0.2), 1.6, rgba(P.dirtDark, 0.45));
    strokeLine(c, offsetLine(r.pts, -r.w * 0.2), 1.6, rgba(P.dirtDark, 0.45));
    c.restore();
    // pebbles along the verges
    for (let i = 0; i < r.pts.length - 1; i += 1) {
      const [ax, ay] = r.pts[i];
      if (ax < x0 - 40 || ax > x1 + 40 || ay < y0 - 40 || ay > y1 + 40) continue;
      const h = hash2(ax, ay);
      ellipse(c, ax + (h - 0.5) * r.w * 1.1, ay + (hash2(ay, ax) - 0.5) * 6, 1.6, 1.1, rgba(P.stone, 0.9));
    }
  }

  // Grass tufts and flowers.
  for (const t of TUFTS) {
    if (t.x < x0 - 10 || t.x > x1 + 10 || t.y < y0 - 10 || t.y > y1 + 10) continue;
    if (t.tone > 0.55) continue;
    const col = rgba(t.tone < 0.3 ? P.grassDark : P.grassDeep, 0.45);
    c.strokeStyle = col;
    c.lineWidth = 1.1;
    c.lineCap = 'round';
    c.beginPath();
    for (const dx of [-2.2, 0, 2.2]) {
      c.moveTo(t.x + dx * t.s, t.y);
      c.quadraticCurveTo(t.x + dx * t.s * 1.4, t.y - 3 * t.s, t.x + dx * t.s * 2, t.y - 5.5 * t.s);
    }
    c.stroke();
  }
  for (const f of FLOWERS) {
    if (f.x < x0 - 6 || f.x > x1 + 6 || f.y < y0 - 6 || f.y > y1 + 6) continue;
    line(c, f.x, f.y + 3, f.x, f.y, rgba(P.grassDeep), 0.9);
    circle(c, f.x, f.y, f.r + 0.6, rgba(P.outline, 0.55));
    circle(c, f.x, f.y, f.r, rgba(P[`flower${f.color}`]));
    circle(c, f.x - f.r * 0.3, f.y - f.r * 0.3, f.r * 0.35, rgba(P.white, 0.8));
  }

  // The cliff face along the back, drawn last so it overlaps what's below.
  paintCliff(c, P, x0, x1);

  // Rocks.
  for (const r of ROCKS) {
    if (r.x < x0 - 30 || r.x > x1 + 30 || r.y < y0 - 30 || r.y > y1 + 30) continue;
    rock(c, P, r.x, r.y, r.r, r.seed);
  }
  c.restore();
}

function line(c, x1, y1, x2, y2, color, width) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
}

function strokeLine(c, pts, width, color) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.stroke();
}

function offsetLine(pts, off) {
  return pts.map(([x, y], i) => {
    const [ax, ay] = pts[Math.max(0, i - 1)];
    const [bx, by] = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    return [x - ((by - ay) / len) * off, y + ((bx - ax) / len) * off];
  });
}

function paintCliff(c, P, x0, x1) {
  const top = (x) => cliffBase(x / TILE) * D - CLIFF_H;
  const bottom = (x) => cliffBase(x / TILE) * D;
  // shade cast on the ground at the cliff's foot
  c.beginPath();
  for (let x = x0 - 20; x <= x1 + 20; x += 8) c.lineTo(x, bottom(x) - 2);
  for (let x = x1 + 20; x >= x0 - 20; x -= 8) c.lineTo(x, bottom(x) + 16);
  c.closePath();
  const sg = c.createLinearGradient(0, bottom(x0), 0, bottom(x0) + 16);
  sg.addColorStop(0, rgba(P.outline, 0.32));
  sg.addColorStop(1, rgba(P.outline, 0));
  c.fillStyle = sg;
  c.fill();
  // the rock face
  c.beginPath();
  for (let x = x0 - 20; x <= x1 + 20; x += 8) c.lineTo(x, top(x));
  for (let x = x1 + 20; x >= x0 - 20; x -= 8) c.lineTo(x, bottom(x));
  c.closePath();
  const g = c.createLinearGradient(0, top(x0), 0, bottom(x0));
  g.addColorStop(0, rgba(P.cliffLight));
  g.addColorStop(0.4, rgba(P.cliff));
  g.addColorStop(1, rgba(P.cliffDark));
  paint(c, g, P, 1.6);
  // strata and cracks
  c.save();
  c.clip();
  for (let k = 1; k < 4; k += 1) {
    c.beginPath();
    for (let x = x0 - 20; x <= x1 + 20; x += 6) {
      const y = top(x) + (CLIFF_H * k) / 4 + Math.sin(x * 0.09 + k * 2) * 2.5;
      if (x === x0 - 20) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.strokeStyle = rgba(P.outline, 0.28);
    c.lineWidth = 1.1;
    c.stroke();
  }
  for (let x = Math.floor(x0 / 22) * 22; x < x1 + 22; x += 22) {
    const h = hash2(x, 3);
    line(c, x + h * 10, top(x) + 4, x + h * 10 + (h - 0.5) * 8, bottom(x) - 4, rgba(P.outline, 0.25), 1);
    line(c, x + h * 10 - 2, top(x) + 6, x + h * 10 - 1, top(x) + 16, rgba(P.white, 0.25), 1);
  }
  texture(c, 'stone', P, 1);
  c.restore();
  // a grassy lip along the top edge
  c.beginPath();
  for (let x = x0 - 20; x <= x1 + 20; x += 5) {
    c.lineTo(x, top(x) + 2 + Math.abs(Math.sin(x * 0.7)) * 3);
  }
  c.strokeStyle = rgba(P.grassLight);
  c.lineWidth = 4;
  c.stroke();
}

function rock(c, P, x, y, r, seed) {
  const rnd = seeded(seed + 1);
  blob(c, x + r * 0.5, y + r * 0.2, r * 1.3, r * 0.6, P.outline, 0.35);
  c.beginPath();
  const n = 7;
  for (let k = 0; k < n; k += 1) {
    const a = Math.PI + (k / (n - 1)) * Math.PI;
    const rr = r * (0.8 + rnd() * 0.3);
    const px2 = x + Math.cos(a) * rr * 1.2;
    const py = y + Math.sin(a) * rr * 0.95;
    if (k === 0) c.moveTo(px2, py); else c.lineTo(px2, py);
  }
  c.quadraticCurveTo(x + r * 1.2, y + r * 0.35, x, y + r * 0.35);
  c.quadraticCurveTo(x - r * 1.2, y + r * 0.35, x - r * 1.2, y);
  c.closePath();
  const g = c.createLinearGradient(x - r, y - r, x + r, y + r * 0.4);
  g.addColorStop(0, rgba(P.cliffLight));
  g.addColorStop(1, rgba(P.cliffDark));
  paint(c, g, P, 1.2);
  if (r > 6) {
    c.beginPath(); c.ellipse(x - r * 0.25, y - r * 0.7, r * 0.45, r * 0.18, -0.2, 0, TAU);
    c.fillStyle = rgba(P.leaf, 0.85); c.fill();
  }
}

/** Draws the ground under the view, from cached chunks. */
export function drawGround(c, P, view, bucket, { grid = false } = {}) {
  const cx0 = Math.floor(view.left / CHUNK);
  const cx1 = Math.floor(view.right / CHUNK);
  const cy0 = Math.floor(view.top / CHUNK);
  const cy1 = Math.floor(view.bottom / CHUNK);
  // Chunks cap lower than buildings: grass is soft enough to upscale a touch.
  const b = Math.min(2.5, bucket);
  for (let cy = cy0; cy <= cy1; cy += 1) {
    for (let cx = cx0; cx <= cx1; cx += 1) {
      const x0 = cx * CHUNK;
      const y0 = cy * CHUNK;
      const e = sprite(chunkKey(cx, cy, P), b, { x: 0, y: 0, w: CHUNK, h: CHUNK }, (g) => {
        g.translate(-x0, -y0);
        paintChunk(g, P, x0, y0);
      });
      // A hair of overlap hides the seam between neighbouring chunks. The
      // marker row under the picture stays off screen (keep-paint.js).
      if (e?.canvas?.width) c.drawImage(e.canvas, 0, 0, e.pw, e.ph, x0 - 0.25, y0 - 0.25, CHUNK + 0.5, CHUNK + 0.5);
      else drawSprite(c, e, x0, y0);   // no canvas could be had: painted straight on
    }
  }
  if (grid) {
    c.save();
    c.strokeStyle = rgba(P.white, 0.4);
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 0; i <= PLOT; i += 1) {
      c.moveTo(i * TILE, 0); c.lineTo(i * TILE, PLOT * D);
      c.moveTo(0, i * D); c.lineTo(PLOT * TILE, i * D);
    }
    c.stroke();
    c.restore();
  }
}

/* ========================================================= live: water == */

let riverPath = null;
function riverClip() {
  if (riverPath) return riverPath;
  const w = RIVER_W * TILE * 0.5;
  const left = offsetLine(RIVER_PTS, w);
  const right = offsetLine(RIVER_PTS, -w).reverse();
  riverPath = new Path2D();
  [...left, ...right].forEach(([x, y], i) => (i ? riverPath.lineTo(x, y) : riverPath.moveTo(x, y)));
  riverPath.closePath();
  return riverPath;
}

/** Light moving on the river, the waterfall, and the bridge. */
export function drawWater(c, P, view, t, bucket) {
  if (view.right < 22 * TILE) return;
  c.save();
  c.clip(riverClip());
  // ripples drifting downstream
  c.lineCap = 'round';
  for (let i = 0; i < RIVER_PTS.length - 1; i += 2) {
    const [ax, ay] = RIVER_PTS[i];
    if (ay < view.top - 60 || ay > view.bottom + 60) continue;
    const [bx, by] = RIVER_PTS[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    for (let k = 0; k < 3; k += 1) {
      const flow = ((t * 0.45 + k / 3 + hash2(i, k)) % 1);
      const x = ax + dx * flow * 2 + (hash2(k, i) - 0.5) * RIVER_W * TILE * 0.7;
      const y = ay + dy * flow * 2;
      const a = Math.sin(flow * Math.PI) * 0.55;
      c.strokeStyle = rgba(P.foam, a);
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(x - 6, y);
      c.quadraticCurveTo(x, y - 2, x + 6, y);
      c.stroke();
    }
  }
  c.restore();

  // The waterfall where the river comes over the cliff.
  const fx = 27 * TILE;
  const top = cliffBase(27) * D - CLIFF_H - 4;
  const bottom = cliffBase(27) * D + 4;
  const w = RIVER_W * TILE * 0.8;
  c.save();
  const g = c.createLinearGradient(0, top, 0, bottom);
  g.addColorStop(0, rgba(P.water));
  g.addColorStop(1, rgba(P.waterLight));
  c.fillStyle = g;
  rrect(c, fx - w / 2, top, w, bottom - top, 6);
  c.fill();
  c.lineWidth = 1.4;
  c.strokeStyle = rgba(P.outline, 0.7);
  c.stroke();
  c.clip();
  for (let k = 0; k < 9; k += 1) {
    const x = fx - w / 2 + (k + 0.5) * (w / 9);
    const off = ((t * 70 + k * 23) % 40);
    for (let y = top - 40 + off; y < bottom; y += 40) {
      line(c, x, y, x, y + 16, rgba(P.foam, 0.6), 1.6);
    }
  }
  c.restore();
  for (let k = 0; k < 7; k += 1) {
    const a = (t * 1.3 + k / 7) % 1;
    blob(c, fx - w / 2 + (k / 6) * w, bottom + 2 - a * 6, 7 + a * 6, 4 + a * 3, P.foam, 0.6 * (1 - a));
  }

  // The bridge over the east road's crossing.
  const bx = BRIDGE.x * TILE;
  const by = BRIDGE.y * D;
  const e = sprite(`bridge:${P.id}`, bucket, { x: -60, y: -40, w: 120, h: 72 }, (b) => paintBridge(b, P));
  drawSprite(c, e, bx, by);
}

function paintBridge(c, P) {
  const W = RIVER_W * TILE + 30;
  blob(c, 6, 14, W * 0.55, 10, P.outline, 0.35);
  // the deck: planks, arched a little
  c.beginPath();
  c.moveTo(-W / 2, -2);
  c.quadraticCurveTo(0, -16, W / 2, -2);
  c.lineTo(W / 2, 12);
  c.quadraticCurveTo(0, -2, -W / 2, 12);
  c.closePath();
  paint(c, rgba(P.wood), P, 1.6);
  c.save(); c.clip();
  for (let x = -W / 2; x < W / 2; x += 5) line(c, x, -20, x, 20, rgba(P.outline, 0.35), 0.8);
  c.restore();
  // rails
  for (const [y0, y1] of [[-8, -24], [6, -10]]) {
    c.beginPath();
    c.moveTo(-W / 2, y0 + 6);
    c.quadraticCurveTo(0, y1 + 6, W / 2, y0 + 6);
    c.lineWidth = 3.6; c.strokeStyle = rgba(P.outline); c.stroke();
    c.lineWidth = 2; c.strokeStyle = rgba(P.woodLight); c.stroke();
  }
  for (const x of [-W / 2 + 3, -W / 4, 0, W / 4, W / 2 - 3]) {
    const k = 1 - (2 * x / W) ** 2;
    line(c, x, 10 - k * 14, x, -2 - k * 14, rgba(P.outline), 3);
    line(c, x, 10 - k * 14, x, -2 - k * 14, rgba(P.woodDark), 1.8);
  }
}

/* ========================================================= live: trees == */

export function paintTree(c, P, kind, size, variant) {
  const s = size;
  blob(c, 8 * s, 2 * s, 20 * s, 8 * s, P.outline, 0.38);
  if (kind === 'cactus') {
    // a saguaro: a ribbed trunk and two arms
    const green = mix(P.leaf, P.pine, 0.4);
    const limb = (x, y, w, h) => {
      c.beginPath(); rrect(c, x - w / 2, y - h, w, h, w / 2);
      const g = c.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
      g.addColorStop(0, rgba(shade(P, green, -0.25))); g.addColorStop(1, rgba(shade(P, green, 0.25)));
      paint(c, g, P, 1.3);
      line(c, x, y - h + w * 0.4, x, y - 2, rgba(P.outline, 0.3), 0.9);
    };
    limb(-9 * s, -14 * s, 6 * s, 14 * s);
    c.beginPath(); rrect(c, -12 * s, -16 * s, 6 * s, 6 * s, 2 * s); paint(c, rgba(green), P, 1.2);
    limb(9 * s, -20 * s, 6 * s, 12 * s);
    limb(0, 0, 10 * s, 40 * s);
    circle(c, 1 * s, -39 * s, 2.2 * s, rgba(P.flower1));
    return;
  }
  if (kind === 'deadtree') {
    const bark = mix(P.woodDark, P.cliffDark, 0.4);
    c.beginPath(); c.moveTo(-3 * s, 0); c.lineTo(-2 * s, -26 * s); c.lineTo(2 * s, -26 * s); c.lineTo(3.5 * s, 0); c.closePath();
    paint(c, rgba(bark), P, 1.2);
    for (const [x1, y1, x2, y2] of [[0, -22, -14, -36], [0, -24, 12, -40], [-8, -30, -12, -44], [6, -33, 16, -38], [0, -26, 2, -46]]) {
      line(c, x1 * s, y1 * s, x2 * s, y2 * s, rgba(P.outline), 3.4 * s);
      line(c, x1 * s, y1 * s, x2 * s, y2 * s, rgba(bark), 2 * s);
    }
    return;
  }
  if (kind === 'willow') {
    // drooping fronds over a dark crown
    c.beginPath(); rrect(c, -2.5 * s, -18 * s, 5 * s, 18 * s, 2); paint(c, rgba(P.woodDark), P, 1.2);
    const leaf = mix(P.leaf, P.pineDark, 0.35);
    c.beginPath(); c.ellipse(0, -30 * s, 18 * s, 13 * s, 0, 0, TAU); paint(c, rgba(leaf), P, 1.3);
    for (let i = -3; i <= 3; i += 1) {
      c.beginPath(); c.moveTo(i * 5 * s, -26 * s); c.quadraticCurveTo(i * 6.5 * s, -16 * s, i * 6 * s, -6 * s);
      c.lineWidth = 3.4 * s; c.strokeStyle = rgba(P.outline, 0.8); c.stroke();
      c.lineWidth = 2.2 * s; c.strokeStyle = rgba(shade(P, leaf, -0.15)); c.stroke();
    }
    c.beginPath(); c.ellipse(-5 * s, -35 * s, 8 * s, 4 * s, -0.3, 0, TAU); c.fillStyle = rgba(P.white, 0.18); c.fill();
    return;
  }
  if (kind === 'pine' || kind === 'snowpine') {
    c.beginPath(); rrect(c, -2.5 * s, -10 * s, 5 * s, 12 * s, 2); paint(c, rgba(P.woodDark), P, 1.2);
    const tiers = 3;
    for (let k = 0; k < tiers; k += 1) {
      const y = -8 * s - k * 13 * s;
      const w = (17 - k * 4) * s;
      c.beginPath();
      c.moveTo(-w, y);
      c.quadraticCurveTo(-w * 0.3, y - 6 * s, 0, y - 22 * s);
      c.quadraticCurveTo(w * 0.3, y - 6 * s, w, y);
      c.quadraticCurveTo(0, y + 5 * s, -w, y);
      const g = c.createLinearGradient(-w, y - 20 * s, w, y);
      g.addColorStop(0, rgba(shade(P, P.pine, -0.25)));
      g.addColorStop(1, rgba(P.pineDark));
      paint(c, g, P, 1.3);
      if (kind === 'snowpine') {
        // snow on each tier's shoulders
        c.beginPath();
        c.moveTo(-w * 0.55, y - 5 * s);
        c.quadraticCurveTo(-w * 0.2, y - 12 * s, 0, y - 22 * s);
        c.quadraticCurveTo(w * 0.15, y - 12 * s, w * 0.4, y - 6 * s);
        c.quadraticCurveTo(0, y - 9 * s, -w * 0.55, y - 5 * s);
        c.fillStyle = rgba(P.white, 0.92); c.fill();
      }
    }
    return;
  }
  const leaf = kind === 'autumn' ? P.leafAutumn : [P.leaf, mix(P.leaf, P.leafDark, 0.35), mix(P.leaf, P.leafLight, 0.3)][variant];
  c.beginPath(); c.moveTo(-3 * s, 0); c.quadraticCurveTo(-1.5 * s, -10 * s, -2 * s, -16 * s); c.lineTo(2 * s, -16 * s); c.quadraticCurveTo(1.5 * s, -10 * s, 3.5 * s, 0); c.closePath();
  paint(c, rgba(P.woodDark), P, 1.2);
  // the crown: overlapping lumps, darker underneath, lit top-left
  const lumps = [[-9, -22, 11], [9, -22, 11], [0, -30, 13], [-5, -36, 9], [7, -35, 8]];
  for (const [x, y, r] of lumps) {
    c.beginPath(); c.arc(x * s, y * s, r * s, 0, TAU);
    paint(c, rgba(shade(P, leaf, 0.18)), P, 1.3);
  }
  for (const [x, y, r] of lumps) {
    const g = c.createRadialGradient((x - r * 0.4) * s, (y - r * 0.5) * s, 0, x * s, y * s, r * s);
    g.addColorStop(0, rgba(shade(P, leaf, -0.32)));
    g.addColorStop(0.7, rgba(leaf));
    g.addColorStop(1, rgba(shade(P, leaf, 0.12)));
    circle(c, x * s, y * s, r * s - 0.8, g);
  }
  // leaf marks
  const rnd = seeded(variant * 7 + (kind === 'autumn' ? 3 : 1));
  for (let i = 0; i < 9; i += 1) {
    const [x, y, r] = lumps[i % lumps.length];
    const a = rnd() * TAU;
    const rr = rnd() * r * 0.7;
    c.beginPath(); c.arc((x + Math.cos(a) * rr) * s, (y + Math.sin(a) * rr) * s, 2.4 * s, Math.PI * 0.1, Math.PI * 0.9);
    c.strokeStyle = rgba(shade(P, leaf, 0.3), 0.7); c.lineWidth = 0.9; c.stroke();
  }
  if (kind === 'oak' && variant === 2) {
    for (let i = 0; i < 4; i += 1) circle(c, (-8 + i * 5) * s, (-26 + (i % 2) * 6) * s, 1.8 * s, rgba(P.flower1));
  }
}

/** Trees to draw this frame, sorted into the depth order with the buildings. */
export function treesInView(view, attack) {
  const out = [];
  for (const tr of TREES) {
    if (tr.x < view.left - 40 || tr.x > view.right + 40 || tr.y < view.top - 10 || tr.y > view.bottom + 80) continue;
    if (attack) {
      const tx = tr.x / TILE;
      const ty = tr.y / D;
      if (tx > -3.8 && tx < PLOT + 3.8 && ty > -3.8 && ty < PLOT + 3.8) continue;
    }
    out.push(tr);
  }
  return out;
}

export function drawTree(c, P, tr, t, bucket, still, wind = 1) {
  // bucket null: a one-off painting (a world map section, a thumbnail) that
  // is drawn once and kept, so a sprite per tree would only be churn.
  if (bucket === null) {
    c.save();
    c.translate(tr.x, tr.y);
    paintTree(c, P, tr.kind, tr.size, tr.variant);
    c.restore();
    return;
  }
  const e = sprite(`tree:${P.id}:${tr.kind}:${tr.variant}:${tr.size.toFixed(2)}`, bucket, { x: -34 * tr.size, y: -62 * tr.size, w: 76 * tr.size, h: 76 * tr.size }, (g) => paintTree(g, P, tr.kind, tr.size, tr.variant));
  if (still) { drawSprite(c, e, tr.x, tr.y); return; }
  // Sway: lean the crown from the foot of the trunk.
  // a stronger wind (rain, snow) bends them further and quicker
  const sway = (Math.sin(t * 1.3 * Math.sqrt(wind) + tr.phase) * 0.035 + Math.sin(t * 2.9 * wind + tr.phase * 2) * 0.012) * wind;
  c.save();
  c.translate(tr.x, tr.y);
  c.transform(1, 0, sway, 1, 0, 0);
  drawSprite(c, e, 0, 0);
  c.restore();
}

/* =========================================================== obstacles == */

/*
 * What covers the land outside the open middle of the plot until it's
 * cleared: a 2 × 2 patch of bramble, an oak grove, pines, mossy rocks, a
 * great boulder, or an old stump with logs. Each kind has three variants,
 * picked by where it stands, and is painted once into the sprite cache; the
 * anchor is the patch's top-left tile corner.
 */
const OB = 2;   // tiles a side (BALANCE.land.obstacle)

function bush(c, P, x, y, r, tone, seed) {
  blob(c, x + r * 0.4, y + r * 0.15, r * 1.2, r * 0.45, P.outline, 0.32);
  c.beginPath();
  c.arc(x - r * 0.45, y - r * 0.35, r * 0.62, Math.PI * 0.85, Math.PI * 1.9);
  c.arc(x + r * 0.05, y - r * 0.75, r * 0.7, Math.PI * 1.05, Math.PI * 1.95);
  c.arc(x + r * 0.55, y - r * 0.3, r * 0.6, Math.PI * 1.2, Math.PI * 2.2);
  c.quadraticCurveTo(x + r * 0.8, y + r * 0.15, x, y + r * 0.12);
  c.quadraticCurveTo(x - r * 0.95, y + r * 0.15, x - r * 1.05, y - r * 0.3);
  c.closePath();
  const g = c.createLinearGradient(x - r, y - r * 1.4, x + r, y + r * 0.2);
  g.addColorStop(0, rgba(shade(P, tone, -0.22)));
  g.addColorStop(1, rgba(shade(P, tone, 0.2)));
  paint(c, g, P, 1.2);
  const rnd = seeded(seed);
  for (let k = 0; k < 4; k += 1) circle(c, x + (rnd() - 0.5) * r * 1.4, y - r * (0.2 + rnd() * 0.7), 1.3, rgba(k % 2 ? P.flower2 : P.btnRed, 0.9));
}

function stumpAndLog(c, P, x, y, v) {
  // a log lying on its side
  c.save();
  c.translate(x + 12, y + 6);
  c.rotate(v === 1 ? -0.25 : 0.18);
  blob(c, 2, 4, 20, 5, P.outline, 0.3);
  c.beginPath(); rrect(c, -18, -6, 34, 11, 5); paint(c, rgba(P.wood), P, 1.2);
  line(c, -12, -1, 10, -1, rgba(P.woodDark), 0.9);
  c.beginPath(); c.ellipse(16, -0.5, 3.6, 5.5, 0, 0, TAU); paint(c, rgba(P.woodLight), P, 1);
  circle(c, 16, -0.5, 1.6, rgba(P.wood));
  c.restore();
  // the stump
  blob(c, x - 6, y + 3, 14, 5, P.outline, 0.32);
  c.beginPath(); c.moveTo(x - 18, y); c.lineTo(x - 16, y - 13); c.lineTo(x - 2, y - 13); c.lineTo(x + 1, y); c.closePath();
  paint(c, rgba(P.woodDark), P, 1.2);
  c.beginPath(); c.ellipse(x - 9, y - 13, 7.5, 3, 0, 0, TAU); paint(c, rgba(P.woodLight), P, 1.1);
  c.beginPath(); c.ellipse(x - 9, y - 13, 4, 1.6, 0, 0, TAU); c.strokeStyle = rgba(P.wood); c.lineWidth = 0.9; c.stroke();
  // mushrooms
  for (const [mx, my] of [[x - 20, y + 2], [x - 23, y - 1]]) {
    line(c, mx, my, mx, my - 4, rgba(P.white), 1.6);
    c.beginPath(); c.ellipse(mx, my - 4.5, 3.2, 2.2, 0, Math.PI, TAU); paint(c, rgba(P.btnRed), P, 0.8);
  }
}

function paintObstacle(c, P, kind, variant) {
  const W = OB * TILE;
  const H = OB * D;
  const cx = W / 2;
  const foot = H - 6;
  // a patch of rough ground under it
  c.beginPath(); c.ellipse(cx, H * 0.55, W * 0.48, H * 0.42, 0, 0, TAU);
  c.fillStyle = rgba(mix(P.grassDark, P.dirt, kind === 'rocks' || kind === 'boulder' ? 0.35 : 0.12), 0.55);
  c.fill();
  const rnd = seeded(variant * 97 + kind.length * 13);
  if (kind === 'grove') {
    const spots = [[0.3, 0.45, 0.82], [0.72, 0.62, 0.95], [0.42, 0.92, 0.7]];
    for (const [fx, fy, sz] of spots.slice(0, variant === 2 ? 2 : 3)) {
      c.save(); c.translate(fx * W, fy * H); paintTree(c, P, rnd() < 0.2 ? 'autumn' : 'oak', sz + rnd() * 0.15, (variant + Math.round(fx * 3)) % 3); c.restore();
    }
  } else if (kind === 'pines') {
    for (const [fx, fy, sz] of [[0.28, 0.5, 0.95], [0.7, 0.42, 1.05], [0.55, 0.95, 0.8]]) {
      c.save(); c.translate(fx * W, fy * H); paintTree(c, P, 'pine', sz + rnd() * 0.12, variant); c.restore();
    }
  } else if (kind === 'bush') {
    for (const [fx, fy, r] of [[0.28, 0.55, 11], [0.7, 0.5, 12], [0.5, 0.9, 10], [0.86, 0.88, 8]]) bush(c, P, fx * W, fy * H, r + rnd() * 3, rnd() < 0.5 ? P.leaf : P.leafDark, variant * 10 + r);
  } else if (kind === 'rocks') {
    rock(c, P, W * 0.32, H * 0.62, 10 + rnd() * 3, variant * 7 + 1);
    rock(c, P, W * 0.7, H * 0.5, 8 + rnd() * 3, variant * 7 + 2);
    rock(c, P, W * 0.58, H * 0.92, 6 + rnd() * 2, variant * 7 + 3);
    bush(c, P, W * 0.15, H * 0.95, 6, P.leafLight, variant);
  } else if (kind === 'boulder') {
    rock(c, P, W * 0.5, H * 0.78, 21 + variant * 1.5, variant * 11 + 5);
    rock(c, P, W * 0.86, H * 0.95, 6, variant * 11 + 6);
  } else {
    stumpAndLog(c, P, W * 0.5, foot - 2, variant);
    bush(c, P, W * 0.85, H * 0.4, 7, P.leaf, variant + 3);
  }
}

/** One obstacle as a depth-sorted item ({ y, draw }), its foot at the bottom of its patch. */
export function obstacleItem(c, P, o, bucket) {
  const variant = (o.x * 7 + o.y * 13) % 3;
  const e = sprite(`obst:${P.id}:${o.kind}:${variant}`, bucket, { x: -14, y: -92, w: OB * TILE + 28, h: OB * D + 100 }, (g) => paintObstacle(g, P, o.kind, variant));
  drawSprite(c, e, o.x * TILE, o.y * D);
}

/**
 * The edge of the land that can be cleared now: a dashed line round it
 * while building (tiles: x0, y0 to x1, y1, exclusive).
 */
export function drawLandEdge(c, P, r, k) {
  c.save();
  c.setLineDash([10 * k, 7 * k]);
  c.lineWidth = 2.4 * k;
  c.strokeStyle = rgba(P.btnGold, 0.9);
  rrect(c, r.x0 * TILE, r.y0 * D, (r.x1 - r.x0) * TILE, (r.y1 - r.y0) * D, 8);
  c.stroke();
  c.restore();
}

/* ========================================================= live: life == */

/** Villagers walk the lane round the plot and the road up from the south. */
const LANE = (() => {
  const m = 0.75;
  return [[-m, -m], [PLOT + m, -m], [PLOT + m, PLOT + m], [S(10.8), PLOT + m], [S(10.6), PLOT + 3], [S(11.2), PLOT + 6], [S(10.2), PLOT + 3.2], [S(9.6), PLOT + m], [-m, PLOT + m]]
    .map(([x, y]) => [x * TILE, y * D]);
})();
const LANE_LEN = (() => {
  let n = 0;
  for (let i = 0; i < LANE.length; i += 1) {
    const [ax, ay] = LANE[i];
    const [bx, by] = LANE[(i + 1) % LANE.length];
    n += Math.hypot(bx - ax, by - ay);
  }
  return n;
})();

function onLane(dist) {
  let d = ((dist % LANE_LEN) + LANE_LEN) % LANE_LEN;
  for (let i = 0; i < LANE.length; i += 1) {
    const [ax, ay] = LANE[i];
    const [bx, by] = LANE[(i + 1) % LANE.length];
    const len = Math.hypot(bx - ax, by - ay);
    if (d <= len) return { x: ax + ((bx - ax) * d) / len, y: ay + ((by - ay) * d) / len, dx: bx - ax };
    d -= len;
  }
  return { x: LANE[0][0], y: LANE[0][1], dx: 1 };
}

const VILLAGERS = [
  { start: 0, speed: 16, variant: 0, dir: 1 },
  { start: 340, speed: 13, variant: 1, dir: 1 },
  { start: 900, speed: 18, variant: 2, dir: -1 },
  { start: 1500, speed: 12, variant: 3, dir: 1 },
  { start: 2100, speed: 15, variant: 1, dir: -1 },
];

/** Villagers as depth-sortable items: { y, draw(c) }. */
export function villagers(P, t, view) {
  const out = [];
  for (const [i, v] of VILLAGERS.entries()) {
    // Every 26 seconds a villager walks for 21 and stops for a breather.
    const clock = t + i * 7;
    const cycle = clock % 26;
    const resting = cycle > 21;
    const walkedTime = Math.floor(clock / 26) * 21 + Math.min(cycle, 21);
    const walked = v.start + v.dir * v.speed * walkedTime;
    const at = onLane(walked);
    if (at.x < view.left - 20 || at.x > view.right + 20 || at.y < view.top - 30 || at.y > view.bottom + 30) continue;
    const facing = (at.dx * v.dir) >= 0 ? 1 : -1;
    out.push({
      y: at.y,
      draw: (c) => drawCharacter(c, 'villager', at.x, at.y, 26, P, { t, anim: resting ? 'idle' : 'walk', seed: i * 1.7, facing, variant: 101 + i, dist: Math.abs(walked - v.start) }),
    });
  }
  return out;
}

/** Butterflies over the flowers, and birds crossing the sky now and then. */
export function drawCritters(c, P, t, view, night) {
  if (!night) {
    for (const [i, home] of BUTTERFLY_HOMES.entries()) {
      const x = home.x + Math.sin(t * 0.7 + i) * 22 + Math.sin(t * 1.9 + i * 2) * 6;
      const y = home.y + Math.cos(t * 0.5 + i * 3) * 12 - 10 - Math.abs(Math.sin(t * 3 + i)) * 4;
      if (x < view.left || x > view.right || y < view.top || y > view.bottom) continue;
      const flap = Math.abs(Math.sin(t * 18 + i));
      const col = P[`flower${1 + (i % 3)}`];
      ellipse(c, x, y + 10, 2.4, 0.9, rgba(P.outline, 0.15));
      for (const side of [-1, 1]) {
        c.beginPath();
        c.ellipse(x + side * 2.4 * flap, y - 1, 2.6 * flap + 0.4, 2.2, side * 0.5, 0, TAU);
        c.fillStyle = rgba(col);
        c.fill();
        c.lineWidth = 0.6; c.strokeStyle = rgba(P.outline, 0.8); c.stroke();
      }
      line(c, x, y - 2.5, x, y + 1.5, rgba(P.outline), 0.9);
    }
  }
  // A flock crossing every 16 seconds or so.
  const period = 16;
  const k = (t % period) / period;
  const flock = Math.floor(t / period);
  const span = view.right - view.left + 240;
  const baseX = view.left - 120 + span * k;
  const baseY = view.top + (view.bottom - view.top) * (0.18 + hash2(flock, 1) * 0.4) - k * 60;
  for (let i = 0; i < 5; i += 1) {
    const bx = baseX - (i % 2 ? i * 12 : i * 10);
    const by = baseY + (i % 2 ? -1 : 1) * i * 7;
    const flap = Math.sin(t * 11 + i * 1.3);
    // shadow far below on the ground
    ellipse(c, bx + 30, by + 120, 4, 1.4, rgba(P.outline, 0.12));
    c.strokeStyle = rgba(night ? P.stoneLight : P.outline, 0.85);
    c.lineWidth = 1.6;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(bx - 6, by - flap * 4);
    c.quadraticCurveTo(bx - 3, by - 2 - flap * 2, bx, by);
    c.quadraticCurveTo(bx + 3, by - 2 - flap * 2, bx + 6, by - flap * 4);
    c.stroke();
  }
}

/** Chimney smoke: puffs that rise, drift and fade. */
export function drawSmoke(c, P, points, t) {
  for (const [j, p] of points.entries()) {
    for (let i = 0; i < 6; i += 1) {
      const age = (t * 0.45 + i / 6 + j * 0.13) % 1;
      const x = p.x + age * 10 + Math.sin(t * 1.5 + i + j) * 2;
      const y = p.y - age * 34;
      const r = 3 + age * 9;
      blob(c, x, y, r, r, P.stoneLight, 0.55 * (1 - age) * Math.min(1, age * 5));
    }
  }
}

/** Fireflies at night, over the meadow edges. */
export function drawFireflies(c, P, t, view) {
  for (let i = 0; i < 26; i += 1) {
    const hx = (hash2(i, 9) * 26 - 3) * TILE;
    const hy = (hash2(9, i) * 26 - 3) * D;
    const x = hx + Math.sin(t * 0.6 + i) * 18;
    const y = hy + Math.cos(t * 0.45 + i * 2) * 10;
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) continue;
    const a = (Math.sin(t * 2.4 + i * 1.9) + 1) / 2;
    blob(c, x, y, 7, 7, P.glow, 0.6 * a);
    circle(c, x, y, 1.1, rgba(P.fireCore, a));
  }
}

/* ======================================================== fog and light == */

/** Fog where the world ends: thick at the edge, gone a few tiles in. */
export function drawFog(c, P, view, t) {
  const W = WORLD_PX;
  const depth = 5 * TILE;
  const edges = [
    [W.left, 0, W.left + depth, 0, view.left - 10, W.left + depth],
    [W.right, 0, W.right - depth, 0, W.right - depth, view.right + 10],
  ];
  for (const [x0, , x1, , a, b] of edges) {
    if (b < view.left || a > view.right) continue;
    const g = c.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, rgba(P.fog, 0.95));
    g.addColorStop(1, rgba(P.fog, 0));
    c.fillStyle = g;
    c.fillRect(Math.min(a, b), view.top - 10, Math.abs(b - a), view.bottom - view.top + 20);
  }
  for (const [y0, y1] of [[W.top, W.top + depth * 0.9], [W.bottom, W.bottom - depth * 0.9]]) {
    const g = c.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, rgba(P.fog, 0.95));
    g.addColorStop(1, rgba(P.fog, 0));
    c.fillStyle = g;
    c.fillRect(view.left - 10, Math.min(y0, y1) - (y0 < y1 ? 200 : 0), view.right - view.left + 20, Math.abs(y1 - y0) + 200);
  }
  // drifting banks of mist along the edges
  for (let i = 0; i < 14; i += 1) {
    const side = i % 4;
    const along = ((hash2(i, 4) + t * 0.006 * (1 + (i % 3))) % 1);
    const x = side === 0 ? W.left + 30 : side === 1 ? W.right - 30 : W.left + along * (W.right - W.left);
    const y = side >= 2 ? (side === 2 ? W.top + 26 : W.bottom - 26) : W.top + along * (W.bottom - W.top);
    if (x < view.left - 120 || x > view.right + 120 || y < view.top - 80 || y > view.bottom + 80) continue;
    blob(c, x, y, 120, 60, P.fog, 0.45);
  }
}

/**
 * The light now: a tint for the whole scene from the real time of day, and
 * how much the windows glow. `hour` may be forced (0–24) for previews.
 */
export function daylight(date = new Date(), hourOverride = null) {
  const h = hourOverride ?? date.getHours() + date.getMinutes() / 60;
  const ramp = (a, b) => Math.max(0, Math.min(1, (h - a) / (b - a)));
  // night 21–5, dawn 5–7, day 7–17, golden 17–19.5, dusk 19.5–21
  if (h >= 21 || h < 5) return { tint: 'night', amount: 1, lights: 1 };
  if (h < 7) return { tint: 'dawn', amount: 1 - ramp(5, 7), lights: 1 - ramp(5, 6.5), night: 1 - ramp(5, 6) };
  if (h < 17) return { tint: null, amount: 0, lights: 0 };
  if (h < 19.5) return { tint: 'dusk', amount: ramp(17, 18.5), lights: ramp(18.6, 19.5) };
  return { tint: 'dusk', amount: 1, lights: 1, night: ramp(19.5, 21) };
}

/** Lays the time of day over the scene (call in screen space). */
export function drawDaylight(c, P, w, h, light, dark) {
  if (!light.tint && !light.night) return;
  c.save();
  if (light.tint === 'dusk' || light.tint === 'dawn') {
    c.globalCompositeOperation = 'soft-light';
    c.globalAlpha = light.amount * (dark ? 0.35 : 0.55);
    c.fillStyle = rgba(light.tint === 'dusk' ? P.dusk : P.dawn);
    c.fillRect(0, 0, w, h);
  }
  const night = light.tint === 'night' ? 1 : light.night ?? 0;
  if (night > 0) {
    c.globalCompositeOperation = 'multiply';
    c.globalAlpha = night * (dark ? 0.4 : 0.62);
    c.fillStyle = rgba(mix(P.night, P.white, 0.25));
    c.fillRect(0, 0, w, h);
  }
  c.restore();
}

/** Warm light from windows and lanterns, drawn after the night tint. */
export function drawGlows(c, P, lights, amount, t) {
  if (amount <= 0.02) return;
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (const [i, l] of lights.entries()) {
    const flicker = 0.85 + Math.sin(t * 7 + i * 2.3) * 0.08 + Math.sin(t * 13 + i) * 0.05;
    blob(c, l.x, l.y, l.r * 2.6, l.r * 2.2, P.glow, 0.42 * amount * flicker);
    blob(c, l.x, l.y, l.r * 0.8, l.r * 0.9, P.fireCore, 0.7 * amount * flicker);
  }
  c.restore();
}

/** A haze at the top of the screen: distance, in screen space. */
export function drawHaze(c, P, w, h) {
  const g = c.createLinearGradient(0, 0, 0, h * 0.22);
  g.addColorStop(0, rgba(P.fog, 0.32));
  g.addColorStop(1, rgba(P.fog, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, w, h * 0.22);
}

/* ======================================================= the shield dome == */

/*
 * A shield over the plot: a glass dome in the same 3/4 view as the keep,
 * its rim lit, a highlight on the upper left, and a slow ripple of light
 * running round it. Drawn last, over the whole keep, in world pixels. The
 * gradients are made once per palette and context and reused every frame
 * (they live in world space, so the camera never invalidates them).
 */
const DOME = { cx: (PLOT * TILE) / 2, cy: (PLOT * D) / 2, rx: (430 * PLOT) / OLD, ry: (330 * PLOT) / OLD, h: (290 * PLOT) / OLD };
let domeCache = null;

function domePath(c) {
  const { cx, cy, rx, ry, h } = DOME;
  c.beginPath();
  c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI);          // the front rim, on the ground
  c.ellipse(cx, cy, rx, ry + h, 0, Math.PI, Math.PI * 2);   // up and over the back
  c.closePath();
}

export function drawShieldDome(c, P, t, { still = false, low = false } = {}) {
  const { cx, cy, rx, ry, h } = DOME;
  if (!domeCache || domeCache.c !== c || domeCache.id !== P.id) {
    const glass = c.createRadialGradient(cx - rx * 0.25, cy - h * 0.55, 20, cx, cy - h * 0.2, rx * 1.05);
    glass.addColorStop(0, rgba(P.shieldRim, 0.1));
    glass.addColorStop(0.55, rgba(P.shield, 0.15));
    glass.addColorStop(0.88, rgba(P.shield, 0.28));
    glass.addColorStop(1, rgba(P.shield, 0.42));
    domeCache = { c, id: P.id, glass };
  }
  const pulse = still ? 0.6 : 0.5 + 0.18 * Math.sin(t * 1.7);
  c.save();
  domePath(c);
  c.fillStyle = domeCache.glass;
  c.fill();
  // The ground ring and the silhouette, lit.
  c.lineJoin = 'round';
  c.strokeStyle = rgba(P.shieldRim, pulse);
  c.lineWidth = 5;
  c.stroke();
  c.beginPath();
  c.ellipse(cx, cy, rx, ry, 0, Math.PI, Math.PI * 2);
  c.strokeStyle = rgba(P.shield, 0.35);
  c.lineWidth = 3;
  c.stroke();
  // The highlight, upper left.
  c.beginPath();
  c.ellipse(cx, cy, rx * 0.86, (ry + h) * 0.86, 0, Math.PI * 1.12, Math.PI * 1.42);
  c.strokeStyle = rgba(P.shieldRim, 0.55);
  c.lineCap = 'round';
  c.lineWidth = 12;
  c.stroke();
  if (!still) {
    // A band of light running round the dome: one meridian, swept across.
    const k = Math.sin(t * 0.6);
    c.beginPath();
    c.ellipse(cx, cy, Math.abs(rx * k) + 1, ry + h, 0, Math.PI, Math.PI * 2);
    c.strokeStyle = rgba(P.shieldRim, 0.22 * (1 - Math.abs(k) * 0.5));
    c.lineWidth = 7;
    c.stroke();
    if (!low) {
      for (let i = 0; i < 8; i += 1) {
        const a = Math.PI + ((t * 0.25 + i / 8) % 1) * Math.PI;
        const x = cx + Math.cos(a) * rx * 0.98;
        const y = cy + Math.sin(a) * (ry + h) * 0.98;
        c.fillStyle = rgba(P.shieldRim, 0.5 + 0.4 * Math.sin(t * 3 + i));
        c.beginPath();
        c.arc(x, y, 3.2, 0, Math.PI * 2);
        c.fill();
      }
    }
  }
  c.restore();
}
