/**
 * Kindlekeep's buildings, painted.
 *
 * The view is 3/4 top-down: a building stands on its ground rect (TILE wide,
 * TILE×TILT deep per tile) and rises toward the top of the screen. Every box
 * shows a lit top face and a front face shaded left to right (the sun is
 * top-left), with brick, plank or tile texture, a dark outline, and a soft
 * shadow cast to the bottom-right.
 *
 * Each type is one object in ART with:
 *   height(level)            how tall it stands, for hit tests and labels
 *   draw(c, f, P, level, b)  the still parts, painted once into a sprite
 *   live(c, f, P, level, o)  the moving parts, every frame (flags, wheels…)
 *   lights(f, level)         window positions that glow at night
 *   smoke(f, level)          chimney tops
 * so a building is one function to change, and each level looks clearly
 * bigger and grander than the one before.
 */

import { TILE, TILT, drawCharacter, coin } from './keep-art.js?v=111';
import { paintTree } from './keep-world.js?v=111';
import {
  TAU, rgba, mix, shade, rrect, circle, ellipse, poly, pathOf, line, paint, litGrad, texture,
  blob, sprite, drawSprite, bucketFor, seeded, gameText, canvasScale,
} from './keep-paint.js?v=111';

const LW = 1.4;   // outline width in world pixels

/** Ground rect of a building in world pixels. */
export function footprint(b, def) {
  return { x: b.x * TILE, y: b.y * TILE * TILT, w: def.width * TILE, d: def.height * TILE * TILT };
}

/* ============================================================ primitives == */

/**
 * A box on the ground rect (x, y, w, d), h tall. face: 'brick' | 'plank' |
 * 'stone' | null for the front face's texture.
 */
function box(c, P, x, y, w, d, h, color, { top = null, face = null, r = 2.5, seed = 1, lw = LW } = {}) {
  // front face
  const fy = y + d - h;
  c.beginPath();
  c.moveTo(x, fy);
  c.lineTo(x + w, fy);
  c.lineTo(x + w, y + d - r);
  c.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  c.lineTo(x + r, y + d);
  c.quadraticCurveTo(x, y + d, x, y + d - r);
  c.closePath();
  const g = c.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0, rgba(shade(P, color, -0.08)));
  g.addColorStop(1, rgba(shade(P, color, 0.3)));
  c.fillStyle = g;
  c.fill();
  if (face) {
    c.save();
    c.clip();
    if (face === 'brick') bricks(c, P, x, fy, w, h, color, seed);
    else if (face === 'plank') planks(c, P, x, fy, w, h, color, seed);
    else if (face === 'stone') stones(c, P, x, fy, w, h, color, seed);
    c.restore();
  }
  // a band of shade where the face meets the ground
  c.save();
  c.beginPath(); c.rect(x, y + d - Math.min(5, h * 0.3), w, Math.min(5, h * 0.3));
  c.fillStyle = rgba(P.outline, 0.16);
  c.fill();
  c.restore();
  c.beginPath();
  c.moveTo(x, fy);
  c.lineTo(x + w, fy);
  c.lineTo(x + w, y + d - r);
  c.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  c.lineTo(x + r, y + d);
  c.quadraticCurveTo(x, y + d, x, y + d - r);
  c.closePath();
  c.lineWidth = lw; c.lineJoin = 'round'; c.strokeStyle = rgba(P.outline); c.stroke();
  // top face
  const topColor = top ?? shade(P, color, -0.2);
  rrect(c, x, y - h, w, d, r);
  paint(c, litGrad(c, x, y - h, w, d, topColor, P, { light: 0.18, dark: 0.08 }), P, lw);
}

function bricks(c, P, x, y, w, h, color, seed) {
  const rnd = seeded(seed * 31 + 7);
  const bh = 4.6;
  const bw = 9;
  c.fillStyle = rgba(shade(P, color, 0.38));
  c.fillRect(x, y, w, h);
  for (let row = 0; row * bh < h; row += 1) {
    const off = row % 2 ? bw / 2 : 0;
    for (let bx = x - off; bx < x + w; bx += bw) {
      const tone = (rnd() - 0.5) * 0.18;
      const lightness = -0.02 - (1 - (bx - x) / w) * 0.12 + tone;
      c.fillStyle = rgba(shade(P, color, lightness >= 0 ? lightness : lightness));
      rrect(c, bx + 0.6, y + row * bh + 0.6, bw - 1.2, bh - 1.2, 1);
      c.fill();
    }
  }
}

function stones(c, P, x, y, w, h, color, seed) {
  const rnd = seeded(seed * 17 + 3);
  c.fillStyle = rgba(shade(P, color, 0.35));
  c.fillRect(x, y, w, h);
  let row = 0;
  for (let sy = y; sy < y + h; sy += 6.5, row += 1) {
    let sx = x - (row % 2 ? 5 : 0);
    while (sx < x + w) {
      const sw = 8 + rnd() * 8;
      const tone = (rnd() - 0.5) * 0.2 - (1 - (sx - x) / w) * 0.1;
      c.fillStyle = rgba(shade(P, color, tone));
      rrect(c, sx + 0.7, sy + 0.7, sw - 1.4, 5.1, 2.2);
      c.fill();
      sx += sw;
    }
  }
}

function planks(c, P, x, y, w, h, color, seed) {
  const rnd = seeded(seed * 13 + 5);
  for (let px = x; px < x + w; px += 5.5) {
    const tone = (rnd() - 0.5) * 0.16 + ((px - x) / w) * 0.2 - 0.06;
    c.fillStyle = rgba(shade(P, color, tone));
    c.fillRect(px, y, 5.5, h);
    line(c, px, y, px, y + h, rgba(P.outline, 0.35), 0.7);
    if (rnd() < 0.3) circle(c, px + 2.7, y + rnd() * h, 0.7, rgba(P.outline, 0.4));
  }
}

/** An upright cylinder: ground centre (cx, gy), radii rx, ry, h tall. */
function cylinder(c, P, cx, gy, rx, ry, h, color, { face = null, top = null, seed = 1, lw = LW } = {}) {
  c.beginPath();
  c.moveTo(cx - rx, gy - h);
  c.lineTo(cx - rx, gy);
  c.ellipse(cx, gy, rx, ry, 0, Math.PI, 0, true);
  c.lineTo(cx + rx, gy - h);
  c.closePath();
  const g = c.createLinearGradient(cx - rx, 0, cx + rx, 0);
  g.addColorStop(0, rgba(shade(P, color, -0.05)));
  g.addColorStop(0.3, rgba(shade(P, color, -0.22)));
  g.addColorStop(1, rgba(shade(P, color, 0.36)));
  c.fillStyle = g;
  c.fill();
  if (face) {
    c.save();
    c.clip();
    if (face === 'brick') bricks(c, P, cx - rx, gy - h - ry, rx * 2, h + ry * 2, color, seed);
    else if (face === 'stone') stones(c, P, cx - rx, gy - h - ry, rx * 2, h + ry * 2, color, seed);
    else if (face === 'plank') planks(c, P, cx - rx, gy - h - ry, rx * 2, h + ry * 2, color, seed);
    // roundness: darken toward both edges over the texture
    const rg = c.createLinearGradient(cx - rx, 0, cx + rx, 0);
    rg.addColorStop(0, rgba(P.outline, 0.08));
    rg.addColorStop(0.3, rgba(P.white, 0.1));
    rg.addColorStop(0.75, rgba(P.outline, 0.08));
    rg.addColorStop(1, rgba(P.outline, 0.35));
    c.fillStyle = rg;
    c.fillRect(cx - rx, gy - h - ry, rx * 2, h + ry * 2);
    c.restore();
  }
  c.beginPath();
  c.moveTo(cx - rx, gy - h);
  c.lineTo(cx - rx, gy);
  c.ellipse(cx, gy, rx, ry, 0, Math.PI, 0, true);
  c.lineTo(cx + rx, gy - h);
  c.lineWidth = lw; c.strokeStyle = rgba(P.outline); c.stroke();
  c.beginPath();
  c.ellipse(cx, gy - h, rx, ry, 0, 0, TAU);
  paint(c, litGrad(c, cx - rx, gy - h - ry, rx * 2, ry * 2, top ?? shade(P, color, -0.2), P), P, lw);
}

/** A cone roof over (cx, by): a base ellipse rx × ry, rising h. */
function cone(c, P, cx, by, rx, ry, h, color, { trim = null, tiles = true } = {}) {
  c.beginPath();
  c.moveTo(cx - rx, by);
  c.lineTo(cx, by - h);
  c.lineTo(cx + rx, by);
  c.ellipse(cx, by, rx, ry, 0, 0, Math.PI, false);
  c.closePath();
  const g = c.createLinearGradient(cx - rx, 0, cx + rx, 0);
  g.addColorStop(0, rgba(shade(P, color, -0.2)));
  g.addColorStop(0.45, rgba(color));
  g.addColorStop(1, rgba(shade(P, color, 0.35)));
  c.fillStyle = g;
  c.fill();
  if (tiles) {
    c.save();
    c.clip();
    c.strokeStyle = rgba(P.outline, 0.3);
    c.lineWidth = 0.9;
    for (let k = 1; k <= 4; k += 1) {
      const t = k / 5;
      c.beginPath();
      c.ellipse(cx, by - h * t, rx * (1 - t), ry * (1 - t), 0, 0, Math.PI);
      c.stroke();
    }
    c.restore();
  }
  c.beginPath();
  c.moveTo(cx - rx, by);
  c.lineTo(cx, by - h);
  c.lineTo(cx + rx, by);
  c.ellipse(cx, by, rx, ry, 0, 0, Math.PI, false);
  c.closePath();
  c.lineWidth = LW; c.lineJoin = 'round'; c.strokeStyle = rgba(P.outline); c.stroke();
  line(c, cx - rx * 0.12, by - h * 0.86, cx - rx * 0.55, by - h * 0.12, rgba(P.white, 0.35), 1.4);
  if (trim) {
    c.strokeStyle = rgba(trim);
    c.lineWidth = 1.8;
    c.beginPath(); c.ellipse(cx, by, rx, ry, 0, 0, Math.PI); c.stroke();
    circle(c, cx, by - h, 2.6, rgba(trim));
  }
}

/**
 * A hipped roof over the box top at (x, top, w, d): eaves overhang `o`,
 * ridge `rh` above. Tile rows on the front slope; straw for thatch.
 */
function hipRoof(c, P, x, top, w, d, rh, color, { o = 4, straw = false, trim = null } = {}) {
  const eF = top + d + o * 0.7;
  const eB = top - o * 0.5;
  const rY = top + d * 0.42 - rh;
  const rL = x + Math.min(w * 0.3, d * 0.6);
  const rR = x + w - Math.min(w * 0.3, d * 0.6);
  const L = x - o;
  const R = x + w + o;
  // back slope (the part above the ridge)
  pathOf(c, [[L, eB], [R, eB], [rR, rY], [rL, rY]]);
  paint(c, rgba(shade(P, color, -0.22)), P, LW);
  // the two hip ends
  pathOf(c, [[L, eB], [rL, rY], [L, eF]]);
  paint(c, rgba(shade(P, color, -0.08)), P, LW);
  pathOf(c, [[R, eB], [rR, rY], [R, eF]]);
  paint(c, rgba(shade(P, color, 0.3)), P, LW);
  // front slope
  pathOf(c, [[L, eF], [R, eF], [rR, rY], [rL, rY]]);
  const g = c.createLinearGradient(0, rY, 0, eF);
  g.addColorStop(0, rgba(shade(P, color, -0.1)));
  g.addColorStop(1, rgba(shade(P, color, 0.18)));
  c.fillStyle = g;
  c.fill();
  c.save();
  c.clip();
  if (straw) {
    const rnd = seeded(Math.round(x * 7 + top));
    for (let i = 0; i < w * 1.4; i += 1) {
      const px = L + rnd() * (R - L);
      const py = rY + rnd() * (eF - rY);
      line(c, px, py, px + (rnd() - 0.5) * 2, py + 3 + rnd() * 3, rgba(rnd() < 0.5 ? P.white : P.outline, 0.18), 0.8);
    }
  } else {
    // scalloped tile rows
    const rows = Math.max(3, Math.round((eF - rY) / 5));
    for (let k = 1; k <= rows; k += 1) {
      const t = k / rows;
      const yy = rY + (eF - rY) * t;
      const xl = rL + (L - rL) * t;
      const xr = rR + (R - rR) * t;
      c.strokeStyle = rgba(P.outline, 0.32);
      c.lineWidth = 0.9;
      c.beginPath();
      for (let sx = xl; sx < xr - 1; sx += 5) {
        c.moveTo(sx, yy);
        c.quadraticCurveTo(sx + 2.5, yy + 2.2, sx + 5, yy);
      }
      c.stroke();
    }
  }
  c.restore();
  pathOf(c, [[L, eF], [R, eF], [rR, rY], [rL, rY]]);
  c.lineWidth = LW; c.strokeStyle = rgba(P.outline); c.stroke();
  line(c, rL, rY, rR, rY, rgba(P.white, 0.55), 1.6);
  if (trim) line(c, L, eF, R, eF, rgba(trim), 2);
  return { ridgeY: rY, ridgeL: rL, ridgeR: rR, eaveFront: eF };
}

/** Crenellations along the front edge of a box top at (x, top, w, d). */
function crenels(c, P, x, top, w, d, color, { size = 5, h = 5 } = {}) {
  const n = Math.max(2, Math.round(w / (size * 2)));
  const step = w / n;
  for (let i = 0; i < n; i += 1) {
    // back row first, then the front row over it
    box(c, P, x + i * step + step * 0.2, top - 1, step * 0.6, 3, h, color, { r: 1, lw: 1.1 });
  }
  for (let i = 0; i < n; i += 1) {
    box(c, P, x + i * step + step * 0.2, top + d - 3, step * 0.6, 3, h, color, { r: 1, lw: 1.1 });
  }
}

function archWindow(c, P, x, y, w, h, { frame = P.stoneLight } = {}) {
  c.beginPath();
  c.moveTo(x, y + h);
  c.lineTo(x, y + w / 2);
  c.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0);
  c.lineTo(x + w, y + h);
  c.closePath();
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, rgba(P.outline, 0.95));
  g.addColorStop(1, rgba(mix(P.outline, P.glow, 0.35)));
  paint(c, g, P, LW * 0.8);
  line(c, x + w / 2, y + 1, x + w / 2, y + h, rgba(frame, 0.8), 0.9);
  line(c, x, y + h * 0.58, x + w, y + h * 0.58, rgba(frame, 0.8), 0.9);
  c.fillStyle = rgba(frame);
  c.fillRect(x - 1, y + h - 0.5, w + 2, 1.6);
}

function door(c, P, cx, by, w, h) {
  c.beginPath();
  c.moveTo(cx - w / 2, by);
  c.lineTo(cx - w / 2, by - h + w / 2);
  c.arc(cx, by - h + w / 2, w / 2, Math.PI, 0);
  c.lineTo(cx + w / 2, by);
  c.closePath();
  paint(c, rgba(P.woodDark), P, LW);
  c.save(); c.clip();
  for (let px = cx - w / 2; px < cx + w / 2; px += 3.2) line(c, px, by - h, px, by, rgba(P.outline, 0.4), 0.7);
  c.restore();
  line(c, cx - w / 2 + 1, by - h * 0.35, cx + w / 2 - 1, by - h * 0.35, rgba(P.steel), 1.2);
  circle(c, cx + w * 0.25, by - h * 0.5, 0.9, rgba(P.gold));
}

function banner(c, P, x, y, w, h, color, emblem = P.gold) {
  pathOf(c, [[x, y], [x + w, y], [x + w, y + h], [x + w / 2, y + h - w * 0.45], [x, y + h]]);
  paint(c, rgba(color), P, LW * 0.8);
  circle(c, x + w / 2, y + h * 0.42, w * 0.22, rgba(emblem));
  line(c, x - 1, y, x + w + 1, y, rgba(P.woodDark), 1.6);
}

/** A soft shadow cast to the bottom-right of a footprint. */
function castShadow(c, P, f, h, inset = 3) {
  const x = f.x + inset;
  const w = f.w - inset * 2;
  const reach = Math.min(18, 6 + h * 0.12);
  blob(c, x + w / 2 + reach * 0.6, f.y + f.d * 0.55 + reach * 0.35, w * 0.62 + reach * 0.4, f.d * 0.55 + reach * 0.2, P.outline, 0.42);
}

/** Trodden earth and pebbles round a building's feet, so it sits in the grass. */
function groundPatch(c, P, f, { tone = P.dirt, inset = 1, seed = 1 } = {}) {
  const rnd = seeded(seed);
  c.beginPath();
  c.ellipse(f.x + f.w / 2, f.y + f.d / 2 + 1, f.w / 2 - inset + 2, f.d / 2 - inset + 3, 0, 0, TAU);
  c.fillStyle = rgba(shade(P, tone, 0.05), 0.55);
  c.fill();
  for (let i = 0; i < 6; i += 1) {
    const a = rnd() * TAU;
    ellipse(c, f.x + f.w / 2 + Math.cos(a) * f.w * 0.46, f.y + f.d / 2 + Math.sin(a) * f.d * 0.5, 1.6, 1.1, rgba(P.stoneDark, 0.8));
  }
}

/* ========================================================== the stages == */

/*
 * Every building goes through three looks as it levels: rough wood, then
 * dressed stone, then a fine finish with banners and gold. The village's
 * cottages and the town hall draw their own; the defences, the mine and the
 * vault get theirs from this dressing round their foot, drawn into the same
 * sprite: wooden stakes and a crate at first, a paved stone apron and a
 * lantern next, gold-edged paving and two banners at the top.
 */
const DRESSED = new Set(['goldmine', 'vault', 'archer', 'cannon', 'magetower', 'crossbow', 'watchtower', 'guardpost']);
const MAX_LEVEL = { magetower: 3, crossbow: 3, watchtower: 3 };

/** 1 wood, 2 stone, 3 fine: by thirds of the type's levels. */
export function stageFor(type, level) {
  if ((MAX_LEVEL[type] ?? 5) <= 3) return Math.max(1, Math.min(3, level));
  return level >= 5 ? 3 : level >= 3 ? 2 : 1;
}

/** Under the building: what it stands on. */
function dressGround(c, P, f, stage) {
  if (stage === 1) return;
  const { x, y, w, d } = f;
  // a paved apron along the front
  c.beginPath(); rrect(c, x + 3, y + d - 9, w - 6, 8, 3);
  c.fillStyle = rgba(stage === 3 ? P.stoneLight : P.stone); c.fill();
  c.lineWidth = stage === 3 ? 1.6 : 1;
  c.strokeStyle = rgba(stage === 3 ? P.gold : P.outline, stage === 3 ? 0.95 : 0.5);
  c.stroke();
  for (let k = 1; k < 4; k += 1) line(c, x + 3 + k * ((w - 6) / 4), y + d - 9, x + 3 + k * ((w - 6) / 4), y + d - 1, rgba(P.outline, 0.3), 0.8);
}

/** In front of it: stakes and a crate, a lantern, or two banners. */
function dressFront(c, P, f, stage) {
  const { x, y, w, d } = f;
  if (stage === 1) {
    for (const sx of [x + 4, x + 8]) {
      line(c, sx, y + d - 2, sx + 0.6, y + d - 11, rgba(P.outline), 2.6);
      line(c, sx, y + d - 2, sx + 0.6, y + d - 11, rgba(P.wood), 1.4);
    }
    box(c, P, x + w - 12, y + d - 8, 7, 5, 6, P.woodLight, { face: 'plank', seed: 201, lw: 1 });
    return;
  }
  if (stage === 2) {
    const lx = x + w - 6;
    line(c, lx, y + d - 2, lx, y + d - 20, rgba(P.outline), 2.6);
    line(c, lx, y + d - 2, lx, y + d - 20, rgba(P.woodDark), 1.4);
    c.beginPath(); rrect(c, lx - 2.6, y + d - 26, 5.2, 6, 1.4); paint(c, rgba(P.fireCore), P, 0.9);
    return;
  }
  banner(c, P, x + 2, y + d - 26, 6, 15, P.roofAlt);
  banner(c, P, x + w - 8, y + d - 26, 6, 15, P.roofAlt);
}

/* ============================================================== the art == */

const ART = {};

/* --- town hall: a longhouse that grows into a castle --------------------- */

ART.townhall = {
  height: (level) => [66, 84, 98, 112, 150][level - 1] ?? 66,
  /** One place for the hall's measurements: drawing, flag, windows and smoke all read it. */
  geom(f, level) {
    const { x, y, w, d } = f;
    const base = y - 3;   // the plinth's top
    if (level === 1) {
      const hx = x + 22; const hw = w - 44; const hd = d - 42; const hy = base + 16; const H = 28;
      const roofTop = hy - H;
      return { hx, hw, hd, hy, H, roofX: hx, roofW: hw, roofTop, rh: 24, ridgeY: roofTop + hd * 0.42 - 24, chimney: { x: hx + hw - 18, y: hy - 22 } };
    }
    const hx = x + 24; const hw = w - 48;
    const hd = level >= 4 ? d - 50 : d - 44;
    const hy = base + (level >= 4 ? 22 : 18);
    const H = level === 2 ? 30 : level === 3 ? 34 : 40;
    const roofTop = hy - H - (level >= 4 ? 5 : 0);
    const rh = level >= 4 ? 26 : 22;
    return {
      hx, hw, hd, hy, H, roofX: hx + (level >= 4 ? 4 : 0), roofW: hw - (level >= 4 ? 8 : 0), roofTop, rh,
      ridgeY: roofTop + hd * 0.42 - rh, chimney: { x: hx + hw - 20, y: hy - H - 14 - (level >= 4 ? 4 : 0) },
    };
  },
  windows(g, level) {
    const front = g.hy + g.hd;
    if (level === 1) return [[g.hx + 8, front - 22, 8, 10], [g.hx + g.hw - 16, front - 22, 8, 10]];
    const xs = level >= 4 ? [g.hx + 7, g.hx + 20, g.hx + g.hw - 27, g.hx + g.hw - 14] : [g.hx + 8, g.hx + g.hw - 16];
    return xs.map((wx) => [wx, front - g.H + 8, 7, 11]);
  },
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, this.height(level));
    groundPatch(c, P, f, { seed: 11 });
    const stone = P.stone;
    box(c, P, x + 3, y + 4, w - 6, d - 7, 7, P.stoneDark, { face: 'stone', top: mix(P.dirtLight, P.stoneLight, 0.4), seed: 2 });
    const base = y - 3;
    const g = this.geom(f, level);
    const front = g.hy + g.hd;

    if (level === 1) {
      box(c, P, g.hx, g.hy, g.hw, g.hd, g.H, P.wood, { face: 'plank', seed: 3 });
      door(c, P, g.hx + g.hw / 2, front, 13, 18);
      for (const [wx, wy, ww, wh] of this.windows(g, level)) archWindow(c, P, wx, wy, ww, wh, { frame: P.woodLight });
      box(c, P, g.chimney.x, g.chimney.y, 9, 7, 16, P.stoneDark, { face: 'stone', seed: 4 });
      hipRoof(c, P, g.roofX, g.roofTop, g.roofW, g.hd, g.rh, P.dirtLight, { o: 6, straw: true });
      return;
    }

    // From level 4 a crenellated curtain wall runs along the back.
    if (level >= 4) {
      box(c, P, x + 8, base + 4, w - 16, 10, 16, stone, { face: 'brick', seed: 5 });
      crenels(c, P, x + 8, base + 4 - 16, w - 16, 10, stone);
    }
    const towers = level >= 3;
    const tower = ([tx, ty], k) => {
      const th = level >= 4 ? 40 : 30;
      cylinder(c, P, tx, ty, 10, 6.5, th, stone, { face: 'stone', seed: 6 + k });
      archWindow(c, P, tx - 2.5, ty - th * 0.62, 5, 7);
      cone(c, P, tx, ty - th, 13, 7.5, level >= 5 ? 30 : 24, level >= 4 ? P.roofAlt : P.roof, { trim: level >= 5 ? P.gold : null });
    };
    if (towers) [[x + 16, base + 12], [x + w - 16, base + 12]].forEach(tower);

    box(c, P, g.hx, g.hy, g.hw, g.hd, g.H, stone, { face: 'brick', seed: 7 });
    door(c, P, g.hx + g.hw / 2, front, level >= 3 ? 16 : 13, level >= 3 ? 22 : 18);
    for (const [wx, wy, ww, wh] of this.windows(g, level)) archWindow(c, P, wx, wy, ww, wh);
    if (level >= 3) {
      banner(c, P, g.hx + 3, front - g.H + 2, 7, 16, P.roof);
      banner(c, P, g.hx + g.hw - 10, front - g.H + 2, 7, 16, P.roof);
    }
    if (level >= 4) crenels(c, P, g.hx - 2, g.hy - g.H, g.hw + 4, g.hd, stone, { size: 4.5, h: 5 });
    box(c, P, g.chimney.x, g.chimney.y, 9, 7, 16, P.stoneDark, { face: 'stone', seed: 8 });
    hipRoof(c, P, g.roofX, g.roofTop, g.roofW, g.hd, g.rh, P.roof, { o: 5, trim: level >= 5 ? P.gold : null });

    // Level 5: a spire rising behind the ridge.
    if (level >= 5) {
      const sx = g.hx + g.hw / 2;
      cylinder(c, P, sx, g.ridgeY + 6, 9, 5.5, 36, P.stoneLight, { face: 'stone', seed: 9 });
      archWindow(c, P, sx - 2.5, g.ridgeY - 20, 5, 8);
      cone(c, P, sx, g.ridgeY - 30, 13, 7, 34, P.roofAlt, { trim: P.gold });
    }
    if (towers) [[x + 16, y + d - 14], [x + w - 16, y + d - 14]].forEach((p, k) => tower(p, k + 2));
    // the gate in front
    if (level >= 4) {
      box(c, P, x + w / 2 - 14, y + d - 14, 28, 9, 24, stone, { face: 'brick', seed: 10 });
      door(c, P, x + w / 2, y + d - 5, 13, 18);
      crenels(c, P, x + w / 2 - 14, y + d - 14 - 24, 28, 9, stone, { size: 3.5, h: 4 });
    }
  },
  flagAt(f, level) {
    const g = this.geom(f, level);
    const top = level >= 5 ? g.ridgeY - 64 : g.ridgeY;
    return { x: g.roofX + g.roofW / 2, y: top - 28 };
  },
  lights(f, level) {
    const g = this.geom(f, level);
    return this.windows(g, level).map(([wx, wy, ww, wh]) => ({ x: wx + ww / 2, y: wy + wh * 0.55, r: 7 }));
  },
  smoke(f, level) {
    const g = this.geom(f, level);
    return [{ x: g.chimney.x + 4.5, y: g.chimney.y - 16 + 2 }];
  },
  live(c, f, P, level, o) {
    const at = this.flagAt(f, level);
    flag(c, P, at.x, at.y, o.flag ?? rgba(P.accent), o.t, level >= 4 ? 1.25 : 1);
  },
};

/* --- gold mine: a rock with a tunnel, a winding wheel and a cart ---------- */

ART.goldmine = {
  height: (level) => 40 + level * 4,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, 30);
    groundPatch(c, P, f, { tone: P.dirtDark, seed: 21 });
    const rock = mix(P.cliff, P.dirt, 0.25);
    const mound = (mx, my, rx, ry, tone) => {
      c.beginPath();
      c.ellipse(mx, my, rx, ry, 0, Math.PI, 0);
      c.quadraticCurveTo(mx + rx, my + ry * 0.25, mx, my + ry * 0.25);
      c.quadraticCurveTo(mx - rx, my + ry * 0.25, mx - rx, my);
      paint(c, litGrad(c, mx - rx, my - ry, rx * 2, ry, tone, P, { light: 0.3, dark: 0.3 }), P, LW);
      c.save(); c.beginPath(); c.ellipse(mx, my, rx, ry, 0, Math.PI, 0); c.closePath(); texture(c, 'stone', P, 1); c.restore();
    };
    const big = 1 + (level - 1) * 0.08;
    mound(x + w * 0.42, y + d * 0.55, 27 * big, 30 * big, rock);
    if (level >= 3) mound(x + w * 0.8, y + d * 0.5, 13, 16, shade(P, rock, 0.1));
    // gold veins
    const rnd = seeded(level * 5 + 1);
    for (let i = 0; i < 2 + level * 2; i += 1) {
      const vx = x + w * 0.42 + (rnd() - 0.5) * 36 * big;
      const vy = y + d * 0.55 - 6 - rnd() * 22 * big;
      poly(c, [[vx, vy - 2.4], [vx + 2, vy], [vx, vy + 2.4], [vx - 2, vy]], rgba(P.gold));
      circle(c, vx - 0.6, vy - 0.8, 0.6, rgba(P.white));
    }
    // the tunnel mouth with its timber frame
    const tx = x + w * 0.38; const ty = y + d * 0.62;
    c.beginPath(); c.moveTo(tx - 9, ty); c.lineTo(tx - 9, ty - 10); c.arc(tx, ty - 10, 9, Math.PI, 0); c.lineTo(tx + 9, ty); c.closePath();
    paint(c, rgba(P.outline), P, LW);
    const beam = level >= 5 ? P.gold : P.wood;
    c.beginPath(); rrect(c, tx - 12, ty - 22, 4, 22, 1); paint(c, rgba(beam), P, LW);
    c.beginPath(); rrect(c, tx + 8, ty - 22, 4, 22, 1); paint(c, rgba(beam), P, LW);
    c.beginPath(); rrect(c, tx - 14, ty - 25, 28, 5, 1.5); paint(c, rgba(shade(P, beam, 0.15)), P, LW);
    // rails out of the tunnel
    line(c, tx - 4, ty, tx - 2, y + d + 2, rgba(P.steel), 1.2);
    line(c, tx + 4, ty, tx + 7, y + d + 2, rgba(P.steel), 1.2);
    for (let k = 0; k < 4; k += 1) line(c, tx - 5, ty + 3 + k * 4, tx + 7, ty + 3 + k * 4, rgba(P.woodDark), 1.4);
    // the headframe for the wheel
    const hx = x + w * 0.78; const hy = y + d * 0.62;
    line(c, hx - 8, hy, hx, hy - 30, rgba(P.outline), 3.4);
    line(c, hx + 8, hy, hx, hy - 30, rgba(P.outline), 3.4);
    line(c, hx - 8, hy, hx, hy - 30, rgba(beam), 2);
    line(c, hx + 8, hy, hx, hy - 30, rgba(beam), 2);
    if (level >= 3) {
      // a lantern on the frame
      line(c, tx + 12, ty - 22, tx + 15, ty - 18, rgba(P.outline), 1);
      c.beginPath(); rrect(c, tx + 13, ty - 18, 5, 6, 1.5); paint(c, rgba(P.glow), P, 1);
    }
  },
  wheelAt(f) { return { x: f.x + f.w * 0.78, y: f.y + f.d * 0.62 - 30 }; },
  lights(f, level) {
    return level >= 3 ? [{ x: f.x + f.w * 0.38 + 15.5, y: f.y + f.d * 0.62 - 15, r: 8 }] : [];
  },
  smoke: () => [],
  live(c, f, P, level, o) {
    // the winding wheel turns while the cart rolls in and out
    const at = this.wheelAt(f);
    const spin = o.t * 2.2;
    const r = 9 + level * 0.4;
    c.beginPath(); c.arc(at.x, at.y, r, 0, TAU); c.lineWidth = 3.2; c.strokeStyle = rgba(P.outline); c.stroke();
    c.lineWidth = 2; c.strokeStyle = rgba(level >= 5 ? P.gold : P.woodLight); c.stroke();
    for (let k = 0; k < 6; k += 1) {
      const a = spin + (k * TAU) / 6;
      line(c, at.x, at.y, at.x + Math.cos(a) * r, at.y + Math.sin(a) * r, rgba(level >= 5 ? P.goldDeep : P.wood), 1.2);
    }
    circle(c, at.x, at.y, 2.2, rgba(P.steel));
    line(c, at.x, at.y, f.x + f.w * 0.38 + 2, f.y + f.d * 0.62 - 6, rgba(P.outline, 0.6), 0.6);
    // the cart: rolls out of the tunnel, waits, rolls back
    const cycle = (o.t * 0.25 + f.x * 0.01) % 1;
    const k = cycle < 0.35 ? cycle / 0.35 : cycle < 0.6 ? 1 : cycle < 0.95 ? 1 - (cycle - 0.6) / 0.35 : 0;
    const e = k * k * (3 - 2 * k);
    const cx = f.x + f.w * 0.38 + 1.5 + e * 3;
    const cy = f.y + f.d * 0.62 + 2 + e * (f.d * 0.38 - 4);
    if (cy > f.y + f.d * 0.62 + 4 || e > 0.05) mineCart(c, P, cx, cy, level);
  },
};

function mineCart(c, P, x, y, level) {
  c.beginPath(); c.moveTo(x - 9, y - 9); c.lineTo(x + 9, y - 9); c.lineTo(x + 7, y); c.lineTo(x - 7, y); c.closePath();
  paint(c, rgba(level >= 4 ? P.goldDeep : P.steel), P, LW);
  circle(c, x - 4, y + 1, 2.4, rgba(P.outline));
  circle(c, x + 4, y + 1, 2.4, rgba(P.outline));
  // gold heaped in it
  c.beginPath(); c.ellipse(x, y - 9, 8, 4.5, 0, Math.PI, 0); paint(c, rgba(P.gold), P, 1);
  circle(c, x - 3, y - 11, 1, rgba(P.white, 0.9));
}

/* --- vault: a strongbox that becomes a domed treasury -------------------- */

ART.vault = {
  height: (level) => [30, 34, 38, 50, 58][level - 1] ?? 30,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, this.height(level));
    groundPatch(c, P, f, { tone: P.dirt, seed: 31 });
    const mat = level === 1 ? P.wood : P.stone;
    const H = level === 1 ? 22 : 26;
    box(c, P, x + 6, y + 8, w - 12, d - 14, H, mat, { face: level === 1 ? 'plank' : 'brick', seed: 32 });
    const front = y + 8 + d - 14;
    // iron bands
    const bands = level >= 3 ? 3 : level === 1 ? 2 : 0;
    for (let i = 0; i < bands; i += 1) {
      const bx = x + 9 + i * ((w - 22) / Math.max(1, bands - 1));
      c.beginPath(); rrect(c, bx, front - H, 3.2, H, 1); paint(c, rgba(level >= 5 ? P.gold : P.steel), P, 0.9);
      for (let r = 0; r < 3; r += 1) circle(c, bx + 1.6, front - H + 4 + r * 7, 0.8, rgba(P.white, 0.8));
    }
    // the door: round and armoured
    const dx = x + w / 2; const dy = front - H * 0.45;
    c.beginPath(); c.arc(dx, dy, 9, 0, TAU); paint(c, rgba(level >= 4 ? mix(P.steel, P.gold, 0.3) : P.steel), P, LW);
    c.beginPath(); c.arc(dx, dy, 6, 0, TAU); paint(c, rgba(shade(P, P.steel, 0.2)), P, 1);
    for (let k = 0; k < 4; k += 1) {
      const a = (k * TAU) / 4 + 0.4;
      line(c, dx, dy, dx + Math.cos(a) * 5, dy + Math.sin(a) * 5, rgba(P.gold), 1.4);
    }
    circle(c, dx, dy, 1.8, rgba(P.gold));
    if (level >= 4) {
      // a dome on the roof
      const cx = x + w / 2; const cy = y + 8 - H + (d - 14) / 2;
      const dome = level >= 5 ? P.gold : P.roofAlt;
      c.beginPath(); c.ellipse(cx, cy + 3, 17, 10, 0, Math.PI, 0); c.closePath();
      const g = c.createRadialGradient(cx - 6, cy - 6, 0, cx, cy, 20);
      g.addColorStop(0, rgba(shade(P, dome, -0.45)));
      g.addColorStop(1, rgba(shade(P, dome, 0.2)));
      paint(c, g, P, LW);
      line(c, cx - 10, cy - 1, cx - 4, cy - 6, rgba(P.white, 0.55), 1.4);
      if (level >= 5) {
        poly(c, [[cx, cy - 17], [cx + 4, cy - 11], [cx, cy - 5], [cx - 4, cy - 11]], rgba(P.gem));
        pathOf(c, [[cx, cy - 17], [cx + 4, cy - 11], [cx, cy - 5], [cx - 4, cy - 11]]);
        c.lineWidth = 1; c.strokeStyle = rgba(P.outline); c.stroke();
      }
    } else {
      // a steep little roof: wood, then slate, then slate with gold
      const roof = level === 1 ? P.woodDark : P.roofAlt;
      hipRoof(c, P, x + 6, y + 8 - H - (level >= 3 ? 4 : 0), w - 12, d - 14, 16 + level * 2, roof, { o: 3, trim: level >= 3 ? P.gold : null });
      coin(c, x + w / 2, y + 8 - H - (level >= 3 ? 4 : 0) + (d - 14) * 0.42 - 16 - level * 2 - 3, 3.6, P);
    }
  },
  lights: () => [],
  smoke: () => [],
};

/* --- archer tower --------------------------------------------------------- */

ART.archer = {
  height: (level) => [66, 74, 82, 90, 100][level - 1] ?? 66,
  geometry(f, level) {
    const body = 36 + level * 5;
    return { cx: f.x + f.w / 2, gy: f.y + f.d * 0.62, body, top: f.y + f.d * 0.62 - 6 - body };
  },
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, this.height(level));
    groundPatch(c, P, f, { seed: 41 });
    const g = this.geometry(f, level);
    box(c, P, x + 8, y + 9, w - 16, d - 14, 6, P.stoneDark, { face: 'stone', seed: 42 });
    // the shaft: logs, then stone below and wood above, then all stone
    const stoneLow = level >= 3;
    if (level <= 2) {
      for (const dx of [-12, 12]) line(c, g.cx + dx, g.gy - 2, g.cx + dx * 0.7, g.top + 4, rgba(P.outline), 5.4);
      for (const dx of [-12, 12]) line(c, g.cx + dx, g.gy - 2, g.cx + dx * 0.7, g.top + 4, rgba(P.wood), 3.4);
      line(c, g.cx - 11, g.gy - 10, g.cx + 9, g.top + 14, rgba(P.woodDark), 2.2);
      line(c, g.cx + 11, g.gy - 10, g.cx - 9, g.top + 14, rgba(P.woodDark), 2.2);
      box(c, P, g.cx - 10, g.gy - 26, 20, 8, g.body - 20, P.wood, { face: 'plank', seed: 43 });
    } else {
      cylinder(c, P, g.cx, g.gy - 4, 14, 8, g.body * (stoneLow && level < 4 ? 0.55 : 0.95), P.stone, { face: 'stone', seed: 44 });
      if (level === 3) cylinder(c, P, g.cx, g.gy - 4 - g.body * 0.55, 12, 7, g.body * 0.4, P.wood, { face: 'plank', seed: 45 });
      archWindow(c, P, g.cx - 3, g.gy - g.body * 0.5, 6, 9);
      if (level >= 4) banner(c, P, g.cx + 4, g.gy - g.body * 0.7, 7, 15, P.roof);
    }
    // the platform
    box(c, P, g.cx - 19, g.top - 2, 38, 18, 6, P.woodDark, { face: 'plank', seed: 46 });
  },
  front(c, f, P, level) {
    // the front rail and roof, drawn over the archer
    const g = this.geometry(f, level);
    const rail = level >= 4 ? P.stone : P.wood;
    box(c, P, g.cx - 20, g.top + 9, 40, 4, 7, rail, { face: level >= 4 ? 'brick' : 'plank', seed: 47 });
    if (level >= 2) {
      for (const dx of [-17, 17]) {
        line(c, g.cx + dx, g.top + 10, g.cx + dx, g.top - 26, rgba(P.outline), 3.2);
        line(c, g.cx + dx, g.top + 10, g.cx + dx, g.top - 26, rgba(P.woodDark), 1.8);
      }
      cone(c, P, g.cx, g.top - 24, 24, 11, 22 + level * 2, level >= 5 ? P.roofAlt : P.roof, { trim: level >= 5 ? P.gold : null });
    }
  },
  lights(f, level) {
    const g = this.geometry(f, level);
    return level >= 3 ? [{ x: g.cx, y: g.gy - g.body * 0.5 + 5, r: 6 }] : [];
  },
  smoke: () => [],
  live(c, f, P, level, o) {
    const g = this.geometry(f, level);
    (o.figure ?? drawCharacter)(c, 'archer', g.cx, g.top + 8, 30, P, { shadow: false, t: o.t, seed: f.x, facing: Math.sin(o.t * 0.3 + f.x) > 0 ? 1 : -1, anim: o.attack ? 'attack' : 'idle', phase: o.attack ?? 0 });
    // The rail and roof are part of the still sprite's "front" layer.
  },
};

/* --- cannon ---------------------------------------------------------------- */

ART.cannon = {
  height: (level) => 32 + level * 3,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, 22);
    groundPatch(c, P, f, { seed: 51 });
    const cx = x + w / 2; const gy = y + d * 0.62;
    cylinder(c, P, cx, gy, w / 2 - 5, d / 2 - 5, 9 + level, level >= 4 ? P.stoneDark : P.stone, { face: 'stone', seed: 52 });
    // crenels round the rim (the back half; the front half goes over the barrel)
    const top = gy - 9 - level;
    for (let k = 0; k < 6; k += 1) {
      const a = Math.PI + (k / 5) * Math.PI;
      box(c, P, cx + Math.cos(a) * (w / 2 - 9) - 3, top + Math.sin(a) * (d / 2 - 8) - 2, 6, 3, 4, P.stone, { r: 1, lw: 1 });
    }
    if (level >= 3) {
      for (const sx of [-1, 1]) {
        c.beginPath(); c.ellipse(cx + sx * 20, gy + 2, 7, 4.5, 0, 0, TAU); paint(c, rgba(P.dirtLight), P, LW);
      }
    }
  },
  front(c, f, P, level) {
    const { x, y, w, d } = f;
    const cx = x + w / 2; const gy = y + d * 0.62;
    const top = gy - 9 - level;
    for (let k = 0; k < 5; k += 1) {
      const a = (k / 4) * Math.PI;
      box(c, P, cx + Math.cos(a) * (w / 2 - 9) - 3, top + Math.sin(a) * (d / 2 - 8) - 2, 6, 3, 4, P.stone, { r: 1, lw: 1 });
    }
  },
  lights: () => [],
  smoke: () => [],
  live(c, f, P, level, o) {
    const cx = f.x + f.w / 2; const cy = f.y + f.d * 0.62 - 12 - level;
    const angle = o.aim ?? (-0.6 + Math.sin(o.t * 0.6 + f.x) * 0.8);
    const recoil = o.recoil ?? 0;
    // the carriage
    c.beginPath(); rrect(c, cx - 11, cy - 2, 22, 10, 3); paint(c, rgba(P.woodDark), P, LW);
    circle(c, cx - 9, cy + 7, 4.4, rgba(P.outline));
    circle(c, cx - 9, cy + 7, 3.2, rgba(P.wood));
    circle(c, cx + 9, cy + 7, 4.4, rgba(P.outline));
    circle(c, cx + 9, cy + 7, 3.2, rgba(P.wood));
    // the barrel, foreshortened as it turns toward or away from you
    c.save();
    c.translate(cx, cy - 2);
    c.rotate(angle);
    const len = 22 + level * 2.5 - recoil * 5;
    const metal = level >= 5 ? P.goldDeep : level >= 4 ? mix(P.outline, P.steel, 0.35) : mix(P.outline, P.steel, 0.2);
    c.beginPath(); rrect(c, -6, -6.5, len, 13, 6);
    const g = c.createLinearGradient(0, -6.5, 0, 6.5);
    g.addColorStop(0, rgba(shade(P, metal, -0.35)));
    g.addColorStop(1, rgba(shade(P, metal, 0.25)));
    paint(c, g, P, LW);
    c.beginPath(); c.ellipse(len - 4, 0, 3.5, 7.5, 0, 0, TAU); paint(c, rgba(shade(P, metal, -0.2)), P, LW);
    circle(c, len - 3, 0, 3, rgba(P.outline));
    if (level >= 2) line(c, 4, -6.5, 4, 6.5, rgba(level >= 5 ? P.gold : P.steel), 2);
    c.restore();
  },
};

/* --- mage tower ------------------------------------------------------------- */

ART.magetower = {
  height: (level) => [96, 110, 124][level - 1] ?? 96,
  geometry(f, level) {
    const body = 44 + level * 8;
    return { cx: f.x + f.w / 2, gy: f.y + f.d * 0.62, body };
  },
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, this.height(level));
    groundPatch(c, P, f, { tone: P.dirtDark, seed: 61 });
    const g = this.geometry(f, level);
    box(c, P, x + 12, y + 12, w - 24, d - 19, 5, P.stoneDark, { face: 'stone', top: P.stone, seed: 62 });
    const stone = mix(P.stone, P.magic, 0.18);
    cylinder(c, P, g.cx, g.gy - 3, 14, 8, g.body, stone, { face: 'stone', seed: 63 });
    // a band of runes glowing round the middle
    c.save();
    c.beginPath(); c.rect(g.cx - 14, g.gy - 3 - g.body * 0.55, 28, 5);
    c.fillStyle = rgba(P.magic, 0.55); c.fill();
    for (let k = 0; k < 5; k += 1) circle(c, g.cx - 10 + k * 5, g.gy - 0.5 - g.body * 0.55, 1, rgba(P.white, 0.9));
    c.restore();
    archWindow(c, P, g.cx - 3, g.gy - g.body * 0.85, 6, 10);
    door(c, P, g.cx, g.gy + 4, 9, 13);
    cone(c, P, g.cx, g.gy - 3 - g.body, 19, 9.5, 30 + level * 4, P.fish2, { trim: level >= 3 ? P.gold : null });
  },
  lights(f, level) {
    const g = this.geometry(f, level);
    return [{ x: g.cx, y: g.gy - g.body * 0.85 + 5, r: 7 }];
  },
  smoke: () => [],
  live(c, f, P, level, o) {
    const g = this.geometry(f, level);
    const top = g.gy - 3 - g.body - (30 + level * 4);
    const bob = Math.sin(o.t * 2.2 + f.x) * 3;
    const oy = top - 12 + bob;
    const r = 5 + level;
    blob(c, g.cx, oy, r * 3.2, r * 3.2, P.magic, 0.55);
    c.beginPath();
    c.moveTo(g.cx, oy - r * 1.4); c.lineTo(g.cx + r, oy); c.lineTo(g.cx, oy + r * 1.4); c.lineTo(g.cx - r, oy); c.closePath();
    const gr = c.createLinearGradient(g.cx - r, oy - r, g.cx + r, oy + r);
    gr.addColorStop(0, rgba(P.white));
    gr.addColorStop(0.5, rgba(P.waterLight));
    gr.addColorStop(1, rgba(P.magic));
    paint(c, gr, P, 1.1);
    // little crystals orbiting from level 2
    for (let k = 0; k < level - 1; k += 1) {
      const a = o.t * 1.6 + (k * TAU) / Math.max(1, level - 1);
      const ox = g.cx + Math.cos(a) * 15;
      const oy2 = oy + Math.sin(a) * 6;
      poly(c, [[ox, oy2 - 3.5], [ox + 2.4, oy2], [ox, oy2 + 3.5], [ox - 2.4, oy2]], rgba(P.magic));
    }
  },
};

/* --- walls: wood (1-2), stone (3-4), iron (5) ------------------------------- */

ART.wall = {
  height: (level) => 14 + level * 2,
  draw(c, f, P, level, b, joins = 0) {
    const { x, y, w, d } = f;
    const h = 11 + level * 2;
    const iron = mix(P.steel, P.outline, 0.35);
    const tone = level <= 2 ? P.wood : level === 3 ? P.stone : level === 4 ? mix(P.stone, P.cliffDark, 0.45) : iron;
    const face = level <= 2 ? 'plank' : level === 3 ? 'stone' : level === 4 ? 'brick' : null;
    blob(c, x + w / 2 + 5, y + d / 2 + 4, w * 0.6, d * 0.6, P.outline, 0.3);
    // joins to the right (1) and below (2), drawn before the post
    if (joins & 1) box(c, P, x + w / 2, y + 7, w, d - 13, h - 3, tone, { face, r: 1.5, seed: 71 });
    if (joins & 2) box(c, P, x + 8, y + d / 2, w - 16, d, h - 3, tone, { face, r: 1.5, seed: 72 });
    if (level <= 2) {
      // a palisade post: sharpened logs, banded with iron at level 2
      for (const dx of [5, 13, 21]) {
        const px = x + dx; const top = y + d - 7 - h - 5;
        c.beginPath(); c.moveTo(px, y + d - 5); c.lineTo(px, top + 5); c.lineTo(px + 3.5, top); c.lineTo(px + 7, top + 5); c.lineTo(px + 7, y + d - 5); c.closePath();
        paint(c, litGrad(c, px, top, 7, h, level === 2 ? shade(P, P.wood, 0.12) : P.wood, P), P, LW);
      }
      line(c, x + 4, y + d - 12, x + w - 4, y + d - 12, rgba(P.woodDark), 2);
      if (level === 2) {
        line(c, x + 4, y + d - 12 - h * 0.55, x + w - 4, y + d - 12 - h * 0.55, rgba(P.outline), 2.6);
        line(c, x + 4, y + d - 12 - h * 0.55, x + w - 4, y + d - 12 - h * 0.55, rgba(P.steel), 1.4);
      }
      return;
    }
    box(c, P, x + 4, y + 3, w - 8, d - 6, h, tone, { face, r: level === 5 ? 1.5 : 2, seed: 73 });
    if (level === 5) {
      // riveted iron plates, a bright edge on top
      for (const dx of [8, 16, 24]) line(c, x + dx, y + d - 4, x + dx, y + d - 3 - h, rgba(P.outline, 0.55), 1);
      for (const dx of [6, 12, 20, 26]) for (const k of [0.3, 0.75]) circle(c, x + dx, y + d - 3 - h * k, 0.9, rgba(P.white, 0.7));
      line(c, x + 5, y + 3 - h + 1, x + w - 5, y + 3 - h + 1, rgba(P.white, 0.5), 1.2);
      for (const dx of [9, 16, 23]) {
        pathOf(c, [[x + dx - 1.8, y + 6 - h - 3], [x + dx, y + 6 - h - 11], [x + dx + 1.8, y + 6 - h - 3]]);
        paint(c, rgba(P.steel), P, 0.9);
      }
      return;
    }
    // a capstone, a little wider than the wall
    box(c, P, x + 2.5, y + 1.5, w - 5, d - 3, 3.2, shade(P, tone, -0.12), { r: 1.6, top: shade(P, tone, -0.3), seed: 74 });
    if (level === 4) {
      for (const dx of [9, 16, 23]) {
        pathOf(c, [[x + dx - 1.8, y + 6 - h - 3], [x + dx, y + 6 - h - 10], [x + dx + 1.8, y + 6 - h - 3]]);
        paint(c, rgba(P.steel), P, 0.9);
      }
    }
  },
  lights: () => [],
  smoke: () => [],
};

/* --- spike trap and bomb trap (only their owner sees them) ---------------------- */

ART.trap = {
  height: () => 4,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    c.globalAlpha = 0.8;
    c.beginPath(); rrect(c, x + 5, y + 4, w - 10, d - 8, 3); paint(c, rgba(P.dirtDark), P, 1);
    for (let i = 0; i < 3 + level; i += 1) {
      const sx = x + 9 + (i % 3) * 7;
      const sy = y + 9 + Math.floor(i / 3) * 6;
      pathOf(c, [[sx - 2.4, sy + 2], [sx, sy - 5], [sx + 2.4, sy + 2]]);
      paint(c, rgba(P.steel), P, 0.8);
    }
    c.globalAlpha = 1;
  },
  lights: () => [],
  smoke: () => [],
};

ART.bombtrap = {
  height: () => 8,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    c.globalAlpha = 0.85;
    c.beginPath(); c.ellipse(x + w / 2, y + d / 2 + 2, w * 0.36, d * 0.36, 0, 0, TAU); paint(c, rgba(P.dirtDark), P, 1);
    // a half-buried keg with a fuse
    c.beginPath(); rrect(c, x + w / 2 - 7, y + d / 2 - 8, 14, 11, 4);
    paint(c, litGrad(c, x + w / 2 - 7, y + d / 2 - 8, 14, 11, P.woodDark, P), P, 1);
    for (const k of [0.3, 0.75]) line(c, x + w / 2 - 7, y + d / 2 - 8 + 11 * k, x + w / 2 + 7, y + d / 2 - 8 + 11 * k, rgba(level >= 3 ? P.gold : P.steel), 1.2);
    line(c, x + w / 2 + 2, y + d / 2 - 8, x + w / 2 + 6, y + d / 2 - 13, rgba(P.outline), 1.2);
    c.globalAlpha = 1;
  },
  live(c, f, P, level, o) {
    // the fuse glints now and then, so its owner can find it
    const k = (Math.sin(o.t * 3 + f.x) + 1) / 2;
    circle(c, f.x + f.w / 2 + 6, f.y + f.d / 2 - 13, 1 + k * 1.2, rgba(P.fireCore ?? P.gold, 0.4 + k * 0.5));
  },
  lights: () => [],
  smoke: () => [],
};

/* --- tar pit: flat, and nothing knocks it down --------------------------------- */

ART.tarpit = {
  height: () => 6,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    const tar = mix(P.outline, P.woodDark, 0.25);
    c.beginPath();
    c.ellipse(x + w / 2, y + d / 2 + 1, w * 0.46, d * 0.44, 0, 0, TAU);
    paint(c, rgba(P.dirtDark), P, LW);
    // the tar, a little smaller, with a glossy rim; bigger and stickier each level
    const r = 0.36 + level * 0.025;
    c.beginPath();
    c.ellipse(x + w / 2, y + d / 2 + 1, w * r, d * r, 0, 0, TAU);
    const g = c.createRadialGradient(x + w * 0.4, y + d * 0.35, 1, x + w / 2, y + d / 2, w * r);
    g.addColorStop(0, rgba(mix(tar, P.white, 0.18)));
    g.addColorStop(0.5, rgba(tar));
    g.addColorStop(1, rgba(shade(P, tar, 0.3)));
    paint(c, g, P, 1);
    // stones and planks round the edge
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * TAU + 0.4;
      c.beginPath(); c.ellipse(x + w / 2 + Math.cos(a) * w * 0.44, y + d / 2 + 1 + Math.sin(a) * d * 0.43, 3.4, 2.4, 0, 0, TAU);
      paint(c, rgba(i % 2 ? P.stone : P.stoneDark), P, 0.9);
    }
    line(c, x + 8, y + d - 7, x + 22, y + d - 4, rgba(P.wood), 2.4);
  },
  live(c, f, P, level, o) {
    // slow bubbles
    for (let i = 0; i < 3; i += 1) {
      const k = ((o.t * 0.35 + i / 3 + f.x * 0.01) % 1);
      const bx = f.x + f.w * (0.35 + 0.15 * i);
      const by = f.y + f.d * (0.45 + 0.1 * ((i * 7) % 3) / 2);
      circle(c, bx, by, 1 + k * 2.6, rgba(P.white, 0.25 * (1 - k)));
    }
  },
  lights: () => [],
  smoke: () => [],
};

/* --- guard post: a little barracks with a weapon rack -------------------------- */

ART.guardpost = {
  height: (level) => 44 + level * 6,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, this.height(level));
    groundPatch(c, P, f, { seed: 101 });
    const mat = level <= 2 ? P.wood : P.stone;
    const H = 20 + level * 3;
    box(c, P, x + 9, y + 9, w - 18, d - 16, H, mat, { face: level <= 2 ? 'plank' : 'brick', seed: 102 });
    const front = y + 9 + d - 16;
    door(c, P, x + w / 2 - 6, front, 11, 15);
    // a weapon rack beside the door: spears, and shields from level 3
    for (const k of [0, 1, 2]) {
      const sx = x + w / 2 + 6 + k * 4;
      line(c, sx, front + 1, sx + 1, front - 22, rgba(P.outline), 2.4);
      line(c, sx, front + 1, sx + 1, front - 22, rgba(P.wood), 1.2);
      pathOf(c, [[sx - 1.2, front - 21], [sx + 1, front - 27], [sx + 3, front - 21]]);
      paint(c, rgba(P.steel), P, 0.7);
    }
    if (level >= 3) {
      c.beginPath(); c.ellipse(x + 15, front - 12, 4.5, 5.5, 0, 0, TAU); paint(c, rgba(P.roofAlt), P, 1);
      circle(c, x + 15, front - 12, 1.4, rgba(P.gold));
    }
    hipRoof(c, P, x + 9, y + 9 - H, w - 18, d - 16, 12 + level * 2, level >= 4 ? P.roofAlt : P.roof, { o: 4, trim: level >= 5 ? P.gold : null });
  },
  lights(f, level) {
    return level >= 2 ? [{ x: f.x + f.w / 2 - 6, y: f.y + f.d - 16, r: 5 }] : [];
  },
  smoke: () => [],
  live(c, f, P, level, o) {
    flag(c, P, f.x + 11, f.y - 24 - level * 5, o.flag ?? rgba(P.roofAlt), o.t, 0.75);
  },
};

/* --- watchtower: tall and thin, a lookout under a peaked roof ------------------- */

ART.watchtower = {
  height: (level) => [96, 106, 118][level - 1] ?? 96,
  geometry(f, level) {
    const body = 58 + level * 8;
    return { cx: f.x + f.w / 2, gy: f.y + f.d * 0.62, body, top: f.y + f.d * 0.62 - 4 - body };
  },
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, this.height(level));
    groundPatch(c, P, f, { seed: 111 });
    const g = this.geometry(f, level);
    // four tall legs, braced
    for (const dx of [-11, 11]) {
      line(c, g.cx + dx, g.gy, g.cx + dx * 0.6, g.top + 6, rgba(P.outline), 5);
      line(c, g.cx + dx, g.gy, g.cx + dx * 0.6, g.top + 6, rgba(level >= 3 ? P.stone : P.wood), 3);
    }
    for (const k of [0.25, 0.55]) {
      const yy = g.gy - g.body * k;
      line(c, g.cx - 10, yy, g.cx + 9, yy - 12, rgba(P.woodDark), 2);
      line(c, g.cx + 10, yy, g.cx - 9, yy - 12, rgba(P.woodDark), 2);
    }
    box(c, P, g.cx - 13, g.gy - 8, 26, 8, 8, P.stoneDark, { face: 'stone', seed: 112 });
    // the lookout
    box(c, P, g.cx - 15, g.top - 2, 30, 14, 5, P.woodDark, { face: 'plank', seed: 113 });
  },
  front(c, f, P, level) {
    const g = this.geometry(f, level);
    box(c, P, g.cx - 16, g.top + 8, 32, 4, 7, P.wood, { face: 'plank', seed: 114 });
    for (const dx of [-14, 14]) {
      line(c, g.cx + dx, g.top + 8, g.cx + dx, g.top - 18, rgba(P.outline), 3);
      line(c, g.cx + dx, g.top + 8, g.cx + dx, g.top - 18, rgba(P.woodDark), 1.6);
    }
    cone(c, P, g.cx, g.top - 16, 21, 10, 24 + level * 3, level >= 3 ? P.roofAlt : P.leafDark ?? P.roof, { trim: level >= 2 ? P.gold : null });
  },
  lights(f, level) {
    const g = this.geometry(f, level);
    return [{ x: g.cx, y: g.top + 2, r: 6 }];
  },
  smoke: () => [],
  live(c, f, P, level, o) {
    const g = this.geometry(f, level);
    // a lookout with a spyglass, scanning the sky
    (o.figure ?? drawCharacter)(c, 'archerguard', g.cx, g.top + 8, 26, P, { shadow: false, t: o.t, seed: f.x + 3, facing: Math.sin(o.t * 0.4 + f.y) > 0 ? 1 : -1, anim: o.attack ? 'attack' : 'idle', phase: o.attack ?? 0 });
  },
};

/* --- crossbow tower: a squat stone drum with a big turning crossbow ------------- */

ART.crossbow = {
  height: (level) => 50 + level * 5,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, this.height(level));
    groundPatch(c, P, f, { tone: P.dirtDark, seed: 121 });
    const cx = x + w / 2; const gy = y + d * 0.62;
    cylinder(c, P, cx, gy, w / 2 - 6, d / 2 - 5, 22 + level * 3, level >= 3 ? mix(P.stone, P.cliffDark, 0.35) : P.stone, { face: 'stone', seed: 122 });
    archWindow(c, P, cx - 3, gy - 16, 6, 9);
    if (level >= 2) banner(c, P, cx + 7, gy - 22 - level * 2, 6, 12, P.roofAlt);
  },
  lights(f) {
    return [{ x: f.x + f.w / 2, y: f.y + f.d * 0.62 - 12, r: 5 }];
  },
  smoke: () => [],
  live(c, f, P, level, o) {
    const cx = f.x + f.w / 2;
    const cy = f.y + f.d * 0.62 - 24 - level * 3;
    const angle = o.aim ?? Math.sin(o.t * 0.5 + f.x) * 0.9;
    const recoil = o.recoil ?? 0;
    c.save();
    c.translate(cx, cy);
    c.rotate(angle * 0.5);
    // stock
    c.beginPath(); rrect(c, -4, -14 + recoil * 2, 8, 24, 3); paint(c, rgba(P.woodDark), P, LW);
    // the bow
    c.strokeStyle = rgba(P.outline); c.lineWidth = 5;
    c.beginPath(); c.arc(0, -4, 15, Math.PI * 1.15, Math.PI * 1.85); c.stroke();
    c.strokeStyle = rgba(level >= 3 ? P.goldDeep : P.steel); c.lineWidth = 3;
    c.beginPath(); c.arc(0, -4, 15, Math.PI * 1.15, Math.PI * 1.85); c.stroke();
    c.strokeStyle = rgba(P.string ?? P.white); c.lineWidth = 0.9;
    const ex = Math.cos(Math.PI * 1.15) * 15; const ey = -4 + Math.sin(Math.PI * 1.15) * 15;
    c.beginPath(); c.moveTo(ex, ey); c.lineTo(0, -2 + recoil * 3); c.lineTo(-ex, ey); c.stroke();
    // a bolt, loaded
    line(c, 0, -2 + recoil * 3, 0, -22, rgba(P.wood), 1.8);
    pathOf(c, [[-2, -21], [0, -26], [2, -21]]); paint(c, rgba(P.steel), P, 0.7);
    c.restore();
  },
};

/* --- barracks (the campaign's soldier tower) ----------------------------------- */

ART.barracks = {
  height: (level) => 50 + level * 6,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, this.height(level));
    groundPatch(c, P, f, { seed: 81 });
    const mat = level === 1 ? P.wood : P.stone;
    const H = 22 + level * 3;
    box(c, P, x + 8, y + 10, w - 16, d - 16, H, mat, { face: level === 1 ? 'plank' : 'brick', seed: 82 });
    const front = y + 10 + d - 16;
    door(c, P, x + w / 2, front, 12, 16);
    // crossed spears over the door
    line(c, x + w / 2 - 10, front - 26, x + w / 2 + 10, front - 12, rgba(P.woodDark), 1.8);
    line(c, x + w / 2 + 10, front - 26, x + w / 2 - 10, front - 12, rgba(P.woodDark), 1.8);
    c.beginPath(); c.arc(x + w / 2, front - 19, 4.5, 0, TAU); paint(c, rgba(P.roofAlt), P, 1);
    hipRoof(c, P, x + 8, y + 10 - H, w - 16, d - 16, 14 + level * 2, level >= 3 ? P.roofAlt : P.roof, { o: 4, trim: level >= 3 ? P.gold : null });
  },
  lights: () => [],
  smoke: () => [],
  live(c, f, P, level, o) {
    flag(c, P, f.x + f.w - 12, f.y - 18 - level * 5, rgba(P.roofAlt), o.t, 0.8);
  },
};

/* --- the campaign's keep at the end of the road --------------------------- */

ART.gate = {
  height: () => 80,
  draw(c, f, P) {
    ART.townhall.draw(c, f, P, 4);
  },
  lights: (f) => ART.townhall.lights(f, 4),
  smoke: (f) => ART.townhall.smoke(f, 4),
  live(c, f, P, level, o) { ART.townhall.live(c, f, P, 4, o); },
};

/* ================================================================ flags == */

export function flag(c, P, x, y, color, t, size = 1) {
  const s = size;
  line(c, x, y + 30 * s, x, y, rgba(P.outline), 2.8 * s);
  line(c, x, y + 30 * s, x, y, rgba(P.woodDark), 1.6 * s);
  circle(c, x, y - 1, 1.8 * s, rgba(P.gold));
  c.beginPath();
  c.moveTo(x + 1, y + 1);
  for (let k = 0; k <= 6; k += 1) {
    const px = x + 1 + k * 3.6 * s;
    const py = y + 1 + Math.sin(t * 5 - k * 0.9) * 1.6 * s * (k / 6);
    c.lineTo(px, py);
  }
  for (let k = 6; k >= 0; k -= 1) {
    const px = x + 1 + k * 3.6 * s;
    const py = y + 12 * s + Math.sin(t * 5 - k * 0.9) * 1.6 * s * (k / 6) - (k / 6) * 2 * s;
    c.lineTo(px, py);
  }
  c.closePath();
  paint(c, color, P, 1.1);
}

/* ======================================================= village houses == */

/*
 * The village's own buildings share one body, a cottage, that grows in three
 * stages as it levels: wood and straw (levels 1–2), stone and tile (3–4),
 * and at the top stone with a slate roof, a banner and gold trim. Each adds
 * its own details on top. `cottageGeom` is the one place their measurements
 * live, so windows, chimneys and smoke line up with the drawing.
 */
const stageOf = (level) => (level >= 5 ? 3 : level >= 3 ? 2 : 1);

function cottageGeom(f, level, { inset = 8, tall = 22 } = {}) {
  const st = stageOf(level);
  const hx = f.x + inset;
  const hw = f.w - inset * 2;
  const hd = f.d - inset * 2 + 2;
  const hy = f.y + inset;
  const H = tall + (st - 1) * 5;
  return { st, hx, hw, hd, hy, H, front: hy + hd, roofTop: hy - H, rh: 14 + st * 3 };
}

function cottage(c, P, f, level, g, { roof = null, door: doorAt = 0.5, chimney = true } = {}) {
  const st = g.st;
  castShadow(c, P, f, g.H + g.rh);
  groundPatch(c, P, f, { seed: 7 + level });
  if (st === 1) box(c, P, g.hx, g.hy, g.hw, g.hd, g.H, P.woodLight, { face: 'plank', seed: 11 + level });
  else box(c, P, g.hx, g.hy, g.hw, g.hd, g.H, st === 3 ? P.stoneLight : P.stone, { face: 'brick', seed: 12 + level });
  if (chimney) box(c, P, g.hx + g.hw - 13, g.roofTop - 8, 7, 6, 12, P.stoneDark, { face: 'stone', seed: 13 });
  door(c, P, g.hx + g.hw * doorAt, g.front, 10, 14);
  const roofColour = roof ?? (st === 1 ? P.dirtLight : st === 2 ? P.roof : P.roofAlt);
  hipRoof(c, P, g.hx, g.roofTop, g.hw, g.hd, g.rh, roofColour, { o: 4, straw: st === 1, trim: st === 3 ? P.gold : null });
  if (st === 3) banner(c, P, g.hx + 3, g.front - g.H + 2, 6, 12, P.roofAlt);
}

function windowsOf(g) {
  return [[g.hx + 5, g.front - g.H + 6, 7, 8], [g.hx + g.hw - 12, g.front - g.H + 6, 7, 8]];
}

/* --- house: where villagers live; more of them as it grows ---------------- */

ART.house = {
  height: (level) => 40 + stageOf(level) * 9,
  geom: (f, level) => cottageGeom(f, level, { inset: 7, tall: 20 }),
  draw(c, f, P, level) {
    const g = this.geom(f, level);
    cottage(c, P, f, level, g, { door: 0.35 });
    for (const [wx, wy, ww, wh] of windowsOf(g)) archWindow(c, P, wx, wy, ww, wh, { frame: g.st === 1 ? P.woodLight : P.stoneLight });
    // window boxes with flowers, and a second floor of dormers from stage 2
    for (const [wx, wy, ww] of windowsOf(g)) {
      c.beginPath(); rrect(c, wx - 1, wy + 8, ww + 2, 3, 1); paint(c, rgba(P.wood), P, 0.8);
      for (let k = 0; k < 3; k += 1) circle(c, wx + 1 + k * 2.6, wy + 7.6, 1.3, rgba(k % 2 ? P.flower1 : P.flower2));
    }
    if (g.st >= 2) archWindow(c, P, g.hx + g.hw / 2 - 3, g.roofTop + g.hd * 0.42 - g.rh * 0.55, 6, 6);
  },
  lights(f, level) {
    const g = this.geom(f, level);
    return windowsOf(g).map(([x, y, w, h]) => ({ x: x + w / 2, y: y + h / 2, r: 4 }));
  },
  smoke(f, level) {
    const g = this.geom(f, level);
    return [{ x: g.hx + g.hw - 9.5, y: g.roofTop - 10 }];
  },
};

/* --- bakery: a bread oven round the side, a pretzel sign ------------------- */

ART.bakery = {
  height: (level) => 46 + stageOf(level) * 8,
  geom: (f, level) => cottageGeom(f, level, { inset: 9, tall: 22 }),
  draw(c, f, P, level) {
    const g = this.geom(f, level);
    // the oven: a domed clay hump at the front right
    const ox = f.x + f.w - 13;
    const oy = g.front + 3;
    cottage(c, P, f, level, g, { door: 0.38 });
    c.beginPath(); c.ellipse(ox, oy - 4, 11, 9, 0, Math.PI, 0); c.closePath();
    const og = c.createLinearGradient(ox - 10, oy - 14, ox + 10, oy);
    og.addColorStop(0, rgba(shade(P, P.dirtLight, -0.1))); og.addColorStop(1, rgba(P.dirtDark));
    paint(c, og, P, LW);
    c.beginPath(); c.ellipse(ox, oy - 4, 4.5, 4, 0, Math.PI, 0); c.closePath(); paint(c, rgba(P.outline), P, 0.8);
    archWindow(c, P, g.hx + 4, g.front - g.H + 6, 7, 8, { frame: P.woodLight });
    // the sign: a pretzel on a bracket
    line(c, g.hx + g.hw * 0.62, g.front - g.H + 3, g.hx + g.hw * 0.62 + 9, g.front - g.H + 3, rgba(P.woodDark), 1.6);
    c.beginPath(); c.arc(g.hx + g.hw * 0.62 + 9, g.front - g.H + 9, 4, 0, TAU); c.lineWidth = 2.4; c.strokeStyle = rgba(P.dirtLight); c.stroke();
    c.lineWidth = 0.8; c.strokeStyle = rgba(P.outline); c.stroke();
    // loaves on the sill at the top stage
    if (g.st >= 2) for (let k = 0; k < 3; k += 1) { c.beginPath(); c.ellipse(g.hx + 6 + k * 5, g.front - 1, 2.6, 1.6, 0, 0, TAU); paint(c, rgba(P.dirtLight), P, 0.7); }
  },
  live(c, f, P, level, o) {
    // the oven's mouth glows
    const ox = f.x + f.w - 13;
    const oy = f.y + f.d - 9 + 3 + 3;
    blob(c, ox, oy - 6, 6 + Math.sin(o.t * 5) * 0.8, 4, P.fire, 0.75);
  },
  lights(f, level) {
    const g = this.geom(f, level);
    return [{ x: g.hx + 7.5, y: g.front - g.H + 10, r: 4 }, { x: f.x + f.w - 13, y: g.front - 4, r: 5 }];
  },
  smoke(f, level) {
    const g = this.geom(f, level);
    return [{ x: g.hx + g.hw - 9.5, y: g.roofTop - 10 }, { x: g.hx + g.hw - 9.5, y: g.roofTop - 13 }];
  },
};

/* --- blacksmith: an open forge under a lean-to, an anvil, a glow ----------- */

ART.blacksmith = {
  height: (level) => 44 + stageOf(level) * 8,
  geom: (f, level) => cottageGeom(f, level, { inset: 9, tall: 20 }),
  draw(c, f, P, level) {
    const g = this.geom(f, level);
    cottage(c, P, f, level, g, { door: 0.7 });
    // the lean-to on posts, over the forge
    const lx = g.hx - 3;
    const ly = g.front - 2;
    for (const px of [lx + 2, lx + 18]) { line(c, px, ly + 4, px, ly - 15, rgba(P.outline), 3); line(c, px, ly + 4, px, ly - 15, rgba(P.woodDark), 1.8); }
    c.beginPath(); c.moveTo(lx - 2, ly - 14); c.lineTo(lx + 22, ly - 18); c.lineTo(lx + 22, ly - 13); c.lineTo(lx - 2, ly - 9); c.closePath();
    paint(c, rgba(g.st === 1 ? P.woodDark : P.roofAlt), P, 1.2);
    // the forge, a stone hearth
    c.beginPath(); rrect(c, lx + 3, ly - 7, 13, 8, 2); paint(c, rgba(P.stoneDark), P, 1.1);
    // the anvil in front
    const ax = g.hx + g.hw * 0.5;
    const ay = g.front + 5;
    c.beginPath(); rrect(c, ax - 2, ay - 4, 4, 4, 0.8); paint(c, rgba(P.stoneDark), P, 0.8);
    c.beginPath(); c.moveTo(ax - 6, ay - 7); c.lineTo(ax + 7, ay - 7); c.lineTo(ax + 4, ay - 4); c.lineTo(ax - 4, ay - 4); c.closePath();
    paint(c, rgba(P.steel ?? P.stone), P, 1);
    archWindow(c, P, g.hx + g.hw - 12, g.front - g.H + 6, 7, 8);
    if (g.st >= 2) { // a rack of tools on the wall
      for (let k = 0; k < 3; k += 1) line(c, g.hx + 20 + k * 4, g.front - g.H + 4, g.hx + 20 + k * 4, g.front - g.H + 13, rgba(P.steel ?? P.stone), 1.4);
    }
  },
  live(c, f, P, level, o) {
    const g = this.geom(f, level);
    const lx = g.hx - 3;
    const ly = g.front - 2;
    const heat = 0.7 + Math.sin(o.t * 6) * 0.15 + Math.sin(o.t * 13) * 0.08;
    c.beginPath(); rrect(c, lx + 5, ly - 6, 9, 3.2, 1.4); c.fillStyle = rgba(mix(P.fire, P.fireCore, heat * 0.6)); c.fill();
    blob(c, lx + 9.5, ly - 6, 10, 6, P.fire, 0.35 * heat);
    // a spark now and then off the anvil
    const k = (o.t * 1.7) % 1;
    if (k < 0.3) {
      const ax = g.hx + g.hw * 0.5;
      for (let i = 0; i < 3; i += 1) line(c, ax + (i - 1) * 3 * k * 10, g.front - 2 - k * 14, ax + (i - 1) * 3 * k * 10 + 1, g.front - 3 - k * 14, rgba(P.fireCore, 1 - k * 3), 1.2);
    }
  },
  lights(f, level) {
    const g = this.geom(f, level);
    return [{ x: g.hx + 6.5, y: g.front - 8, r: 7 }, { x: g.hx + g.hw - 8.5, y: g.front - g.H + 10, r: 4 }];
  },
  smoke(f, level) {
    const g = this.geom(f, level);
    return [{ x: g.hx + g.hw - 9.5, y: g.roofTop - 10 }];
  },
};

/* --- builder's hut: a workshop with timber stacked by it and a ladder ------ */

ART.builderhut = {
  height: (level) => 40 + stageOf(level) * 8,
  geom: (f, level) => cottageGeom(f, level, { inset: 10, tall: 18 }),
  draw(c, f, P, level) {
    const g = this.geom(f, level);
    cottage(c, P, f, level, g, { door: 0.5, chimney: false, roof: g.st === 1 ? P.woodDark : null });
    // timber stacked at the side
    for (let k = 0; k < 3; k += 1) { c.beginPath(); rrect(c, f.x + 4, g.front - 2 - k * 3.4, 14, 3, 1.4); paint(c, rgba(k % 2 ? P.woodLight : P.wood), P, 0.9); }
    // a ladder against the wall
    const lx = g.hx + g.hw - 6;
    line(c, lx, g.front + 1, lx + 4, g.front - g.H - 6, rgba(P.woodDark), 1.6);
    line(c, lx + 5, g.front + 1, lx + 9, g.front - g.H - 6, rgba(P.woodDark), 1.6);
    for (let k = 1; k < 5; k += 1) { const y = g.front + 1 - k * ((g.H + 7) / 5); line(c, lx + k * 0.8, y, lx + 5 + k * 0.8, y, rgba(P.wood), 1.2); }
    // a hammer over the door
    const hx = g.hx + g.hw / 2;
    const hy = g.front - g.H + 4;
    line(c, hx - 3, hy + 3, hx + 3, hy - 3, rgba(P.woodDark), 1.6);
    c.beginPath(); rrect(c, hx + 1, hy - 6, 5, 3, 0.8); paint(c, rgba(P.steel ?? P.stone), P, 0.8);
  },
  lights(f, level) {
    const g = this.geom(f, level);
    return [{ x: g.hx + g.hw / 2, y: g.front - 7, r: 4 }];
  },
  smoke: () => [],
};

/* --- farm field: rows of crops that grow over the days -------------------- */

ART.farm = {
  height: () => 18,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    groundPatch(c, P, f, { tone: P.dirtDark, seed: 41 });
    c.beginPath(); rrect(c, x + 3, y + 3, w - 6, d - 6, 6);
    paint(c, rgba(mix(P.dirt, P.dirtDark, 0.35)), P, 1.2);
    for (let r = 0; r < 4; r += 1) line(c, x + 8, y + 9 + r * ((d - 16) / 3), x + w - 8, y + 9 + r * ((d - 16) / 3), rgba(P.dirtDark), 1.6);
    // a fence round it from level 2, a scarecrow at the top level
    if (level >= 2) {
      for (let k = 0; k <= 5; k += 1) {
        const px = x + 3 + k * ((w - 6) / 5);
        line(c, px, y + d - 2, px, y + d - 9, rgba(P.outline), 2.6);
        line(c, px, y + d - 2, px, y + d - 9, rgba(P.wood), 1.4);
      }
      line(c, x + 3, y + d - 6, x + w - 3, y + d - 6, rgba(P.woodLight), 1.4);
    }
    if (level >= 3) {
      const sx = x + w - 10;
      const sy = y + 12;
      line(c, sx, sy + 8, sx, sy - 14, rgba(P.woodDark), 1.8);
      line(c, sx - 8, sy - 6, sx + 8, sy - 6, rgba(P.woodDark), 1.6);
      c.beginPath(); c.arc(sx, sy - 16, 4, 0, TAU); paint(c, rgba(P.dirtLight), P, 1);
      c.beginPath(); c.moveTo(sx - 6, sy - 18); c.lineTo(sx + 6, sy - 18); c.lineTo(sx, sy - 24); c.closePath(); paint(c, rgba(P.wood), P, 0.9);
    }
  },
  /** o.growth: 0 just sown … 3 ready (a day each, round and round). */
  live(c, f, P, level, o) {
    const { x, y, w, d } = f;
    const g = o.growth ?? 2;
    const stage = Math.floor(g) % 4;
    for (let r = 0; r < 4; r += 1) {
      const ry = y + 9 + r * ((d - 16) / 3);
      for (let i = 0; i < 5; i += 1) {
        const px = x + 10 + i * ((w - 20) / 4);
        const sway = Math.sin(o.t * 1.5 + r + i) * 0.7;
        if (stage === 0) { circle(c, px, ry - 1, 1.2, rgba(P.leafLight)); continue; }
        const hgt = stage === 1 ? 4 : 7;
        c.beginPath(); c.ellipse(px + sway, ry - hgt * 0.5, 2.2, hgt * 0.55, sway * 0.15, 0, TAU);
        c.fillStyle = rgba(stage === 3 ? mix(P.leaf, P.btnGold, 0.55) : P.leaf); c.fill();
        if (stage === 3) circle(c, px + sway, ry - hgt, 1.7, rgba(P.btnGold));
      }
    }
  },
  lights: () => [],
  smoke: () => [],
};

/* --- market: stalls under striped awnings, crates of produce --------------- */

function stall(c, P, x, y, w, stripe, goods) {
  // the counter
  box(c, P, x, y, w, 8, 9, P.wood, { face: 'plank', seed: 51 });
  // goods on top
  for (let k = 0; k < goods.length; k += 1) circle(c, x + 4 + k * ((w - 8) / Math.max(1, goods.length - 1)), y - 9.5, 2.4, rgba(goods[k]));
  // posts and a striped awning
  for (const px of [x + 1.5, x + w - 1.5]) line(c, px, y + 8, px, y - 22, rgba(P.woodDark), 1.6);
  const top = y - 26;
  for (let k = 0; k < 4; k += 1) {
    c.beginPath();
    c.moveTo(x - 2 + k * ((w + 4) / 4), top); c.lineTo(x - 2 + (k + 1) * ((w + 4) / 4), top);
    c.lineTo(x - 2 + (k + 1) * ((w + 4) / 4), top + 7); c.quadraticCurveTo(x - 2 + (k + 0.5) * ((w + 4) / 4), top + 10, x - 2 + k * ((w + 4) / 4), top + 7);
    c.closePath();
    paint(c, rgba(k % 2 ? P.white : stripe), P, 0.9);
  }
}

ART.market = {
  height: (level) => 34 + level * 4,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, 30);
    groundPatch(c, P, f, { tone: mix(P.dirtLight, P.stoneLight, 0.3), seed: 52 });
    c.beginPath(); rrect(c, x + 3, y + 4, w - 6, d - 7, 6); c.fillStyle = rgba(mix(P.stoneLight, P.dirtLight, 0.5)); c.fill();
    stall(c, P, x + 6, y + d * 0.42, w * 0.4, P.btnRed, [P.btnRed, P.btnGold, P.leaf]);
    stall(c, P, x + w * 0.52, y + d * 0.62, w * 0.4, level >= 2 ? P.btnBlue : P.roof, [P.flower2, P.leafLight, P.dirtLight]);
    // crates and a sack
    for (let k = 0; k < (level >= 2 ? 3 : 2); k += 1) box(c, P, x + 8 + k * 8, y + d - 10, 7, 5, 6, P.woodLight, { face: 'plank', seed: 53 + k });
    c.beginPath(); c.ellipse(x + w - 9, y + d * 0.42 + 6, 5, 6, 0, 0, TAU); paint(c, rgba(P.dirtLight), P, 1);
    if (level >= 3) banner(c, P, x + w - 8, y + 4, 6, 14, P.roofAlt);
  },
  lights: (f) => [{ x: f.x + f.w * 0.3, y: f.y + f.d * 0.42 - 14, r: 4 }],
  smoke: () => [],
};

/* --- tavern: a long low house with a mug sign and barrels ------------------ */

ART.tavern = {
  height: (level) => 48 + stageOf(level * 2) * 8,
  geom: (f, level) => cottageGeom(f, level * 2 - 1, { inset: 6, tall: 22 }),
  draw(c, f, P, level) {
    const g = this.geom(f, level);
    cottage(c, P, f, level * 2 - 1, g, { door: 0.5 });
    for (const [wx, wy, ww, wh] of windowsOf(g)) archWindow(c, P, wx, wy, ww, wh, { frame: P.woodLight });
    // barrels at the side
    for (const [bx, by] of [[f.x + 6, g.front + 3], [f.x + 13, g.front + 5]]) {
      cylinder(c, P, bx, by, 4.2, 2.6, 9, P.wood, { face: 'plank', seed: 61 });
      line(c, bx - 4, by - 3, bx + 4, by - 3, rgba(P.steel ?? P.stone), 1);
    }
    // the sign: a foaming mug on a bracket
    const sx = g.hx + g.hw * 0.72;
    const sy = g.front - g.H + 2;
    line(c, sx, sy, sx + 10, sy, rgba(P.woodDark), 1.6);
    c.beginPath(); rrect(c, sx + 5, sy + 2, 9, 10, 2); paint(c, rgba(P.woodLight), P, 0.9);
    c.beginPath(); rrect(c, sx + 7, sy + 5, 5, 5, 1); paint(c, rgba(P.btnGold), P, 0.7);
    circle(c, sx + 9.5, sy + 4.6, 2, rgba(P.white));
  },
  lights(f, level) {
    const g = this.geom(f, level);
    return windowsOf(g).map(([x, y, w, h]) => ({ x: x + w / 2, y: y + h / 2, r: 5 }));
  },
  smoke(f, level) {
    const g = this.geom(f, level);
    return [{ x: g.hx + g.hw - 9.5, y: g.roofTop - 10 }];
  },
};

/* --- hero hall: columns, a gilded shield, banners; heroes wait outside ---- */

ART.herohall = {
  height: (level) => 70 + level * 12,
  draw(c, f, P, level) {
    const { x, y, w, d } = f;
    const H = 30 + level * 6;
    castShadow(c, P, f, H + 26);
    groundPatch(c, P, f, { tone: P.stoneLight, seed: 71 });
    // steps up to it
    box(c, P, x + 4, y + 6, w - 8, d - 10, 6, P.stone, { face: 'stone', top: P.stoneLight, seed: 72 });
    const hx = x + 12;
    const hw = w - 24;
    const hy = y + 8;
    const hd = d - 22;
    box(c, P, hx, hy, hw, hd, H, level >= 3 ? P.stoneLight : P.stone, { face: 'brick', seed: 73 });
    const front = hy + hd;
    // columns along the front
    const n = level >= 2 ? 4 : 3;
    for (let k = 0; k < n; k += 1) {
      const cx = hx + 5 + k * ((hw - 10) / (n - 1));
      c.beginPath(); rrect(c, cx - 2.6, front - H + 4, 5.2, H - 4, 1.5);
      const g = c.createLinearGradient(cx - 3, 0, cx + 3, 0);
      g.addColorStop(0, rgba(P.white)); g.addColorStop(1, rgba(P.stoneLight));
      paint(c, g, P, 1);
    }
    door(c, P, hx + hw / 2, front, 14, Math.min(22, H - 6));
    // a gable roof with a gilded shield
    hipRoof(c, P, hx - 3, hy - H, hw + 6, hd, 22 + level * 2, level >= 3 ? P.roofAlt : P.roof, { o: 5, trim: level >= 2 ? P.gold : null });
    const sx = hx + hw / 2;
    const sy = hy - H + hd * 0.42 - 12 - level;
    c.beginPath(); c.moveTo(sx - 7, sy - 7); c.lineTo(sx + 7, sy - 7); c.lineTo(sx + 7, sy + 1); c.quadraticCurveTo(sx, sy + 9, sx - 7, sy + 1); c.closePath();
    paint(c, rgba(P.gold), P, 1.2);
    line(c, sx, sy - 5, sx, sy + 4, rgba(P.btnRed), 2);
    if (level >= 2) { banner(c, P, hx - 2, front - H + 2, 7, 16, P.roofAlt); banner(c, P, hx + hw - 5, front - H + 2, 7, 16, P.roofAlt); }
  },
  lights(f, level) {
    const H = 30 + level * 6;
    const front = f.y + 8 + f.d - 22;
    return [{ x: f.x + f.w / 2, y: front - Math.min(22, H - 6) / 2, r: 7 }];
  },
  smoke: () => [],
};

/* ========================================================== decorations == */

/* Little things that make a village a home: they raise its happiness. */

ART.flowerbed = {
  height: () => 8,
  draw(c, f, P) {
    const { x, y, w, d } = f;
    c.beginPath(); rrect(c, x + 3, y + 3, w - 6, d - 6, 4); paint(c, rgba(P.dirtDark), P, 1);
    const cols = [P.flower1, P.flower2, P.flower3, P.btnGold];
    for (let k = 0; k < 7; k += 1) {
      const fx = x + 7 + (k % 4) * ((w - 14) / 3);
      const fy = y + 7 + Math.floor(k / 4) * ((d - 12) / 1.5);
      line(c, fx, fy + 3, fx, fy, rgba(P.leaf), 1.2);
      circle(c, fx, fy - 1, 2.4, rgba(cols[k % cols.length]));
      circle(c, fx, fy - 1, 0.9, rgba(P.btnGold));
    }
  },
  lights: () => [],
  smoke: () => [],
};

ART.lantern = {
  height: () => 34,
  draw(c, f, P) {
    const cx = f.x + f.w / 2;
    const by = f.y + f.d - 6;
    ellipse(c, cx + 2, by + 1, 6, 2, rgba(P.outline, 0.25));
    line(c, cx, by, cx, by - 26, rgba(P.outline), 3);
    line(c, cx, by, cx, by - 26, rgba(P.woodDark), 1.6);
    line(c, cx, by - 26, cx + 6, by - 26, rgba(P.woodDark), 1.6);
    c.beginPath(); rrect(c, cx + 3, by - 25, 6, 8, 1.6); paint(c, rgba(P.fireCore), P, 1);
  },
  lights: (f) => [{ x: f.x + f.w / 2 + 6, y: f.y + f.d - 27, r: 7 }],
  smoke: () => [],
};

ART.bench = {
  height: () => 12,
  draw(c, f, P) {
    const { x, y, w, d } = f;
    const by = y + d - 7;
    ellipse(c, x + w / 2 + 2, by + 2, w * 0.4, 2.4, rgba(P.outline, 0.22));
    for (const lx of [x + 6, x + w - 6]) line(c, lx, by + 1, lx, by - 5, rgba(P.woodDark), 2);
    c.beginPath(); rrect(c, x + 3, by - 7, w - 6, 3.4, 1.2); paint(c, rgba(P.wood), P, 1);
    c.beginPath(); rrect(c, x + 3, by - 13, w - 6, 3, 1.2); paint(c, rgba(P.woodLight), P, 1);
  },
  lights: () => [],
  smoke: () => [],
};

ART.tree = {
  height: () => 50,
  draw(c, f, P) {
    c.save();
    c.translate(f.x + f.w / 2, f.y + f.d - 4);
    paintTree(c, P, (f.x + f.y) % 3 ? 'oak' : 'autumn', 0.72, Math.round(f.x) % 3);
    c.restore();
  },
  lights: () => [],
  smoke: () => [],
};

ART.banner = {
  height: () => 44,
  draw(c, f, P) {
    const cx = f.x + f.w / 2;
    const by = f.y + f.d - 6;
    ellipse(c, cx + 2, by + 1, 6, 2, rgba(P.outline, 0.25));
    c.beginPath(); rrect(c, cx - 4, by - 4, 8, 5, 1.4); paint(c, rgba(P.stone), P, 1);
    line(c, cx, by - 2, cx, by - 38, rgba(P.outline), 3);
    line(c, cx, by - 2, cx, by - 38, rgba(P.woodDark), 1.6);
    circle(c, cx, by - 39, 1.8, rgba(P.gold));
  },
  /** The cloth, in the owner's colour, moving in the wind. */
  live(c, f, P, level, o) {
    flag(c, P, f.x + f.w / 2, f.y + f.d - 36, o.flag ?? rgba(P.roofAlt), o.t, 0.9);
  },
  lights: () => [],
  smoke: () => [],
};

ART.fountain = {
  height: () => 30,
  draw(c, f, P) {
    const cx = f.x + f.w / 2;
    const cy = f.y + f.d * 0.6;
    ellipse(c, cx + 3, cy + 8, 26, 8, rgba(P.outline, 0.22));
    cylinder(c, P, cx, cy + 6, 24, 11, 7, P.stoneLight, { face: 'stone', seed: 301 });
    c.beginPath(); c.ellipse(cx, cy - 1, 20, 8, 0, 0, TAU); c.fillStyle = rgba(P.water); c.fill();
    cylinder(c, P, cx, cy - 1, 4, 2, 16, P.stone, { seed: 302 });
    c.beginPath(); c.ellipse(cx, cy - 17, 9, 3.6, 0, 0, TAU); paint(c, rgba(P.stoneLight), P, 1);
  },
  live(c, f, P, level, o) {
    const cx = f.x + f.w / 2;
    const cy = f.y + f.d * 0.6;
    // water arcing out of the top bowl, and rings on the pool
    for (let k = 0; k < 4; k += 1) {
      const a = (k / 4) * TAU + 0.4;
      c.beginPath();
      c.moveTo(cx, cy - 19);
      c.quadraticCurveTo(cx + Math.cos(a) * 10, cy - 26, cx + Math.cos(a) * 15, cy - 1 + Math.sin(a) * 5);
      c.strokeStyle = rgba(P.waterLight, 0.85); c.lineWidth = 1.4; c.stroke();
    }
    const r = (o.t * 0.8) % 1;
    c.beginPath(); c.ellipse(cx, cy - 1, 6 + r * 13, (6 + r * 13) * 0.4, 0, 0, TAU);
    c.strokeStyle = rgba(P.foam ?? P.white, 0.6 * (1 - r)); c.lineWidth = 1; c.stroke();
  },
  lights: () => [],
  smoke: () => [],
};

/* ===================================================== habit buildings == */

/* --- library: stone, tall windows full of books, a book on the sign ------- */

ART.library = {
  height: () => 66,
  draw(c, f, P) {
    const { x, y, w, d } = f;
    castShadow(c, P, f, 60);
    groundPatch(c, P, f, { tone: P.stoneLight, seed: 401 });
    const hx = x + 7; const hw = w - 14; const hy = y + 7; const hd = d - 14; const H = 32;
    box(c, P, hx, hy, hw, hd, H, P.stoneLight, { face: 'brick', seed: 402 });
    const front = hy + hd;
    // two tall windows: shelves of coloured spines behind them
    for (const wx of [hx + 5, hx + hw - 16]) {
      c.beginPath(); rrect(c, wx, front - H + 5, 11, 18, 4); paint(c, rgba(P.woodDark), P, 1.1);
      const cols = [P.btnRed, P.btnBlue, P.leaf, P.btnGold, P.magic];
      for (let r = 0; r < 3; r += 1) for (let k = 0; k < 4; k += 1) {
        c.fillStyle = rgba(cols[(r + k) % cols.length]);
        c.fillRect(wx + 1.6 + k * 2, front - H + 7 + r * 5.4, 1.6, 4.2);
      }
    }
    door(c, P, hx + hw / 2, front, 10, 15);
    hipRoof(c, P, hx - 2, hy - H, hw + 4, hd, 20, P.roofAlt, { o: 4, trim: P.gold });
    // an open book over the door
    const bx = hx + hw / 2; const by = front - H - 1;
    c.beginPath(); c.moveTo(bx, by + 4); c.quadraticCurveTo(bx - 4, by, bx - 8, by + 1); c.lineTo(bx - 8, by + 6); c.quadraticCurveTo(bx - 4, by + 5, bx, by + 8); c.closePath(); paint(c, rgba(P.white), P, 0.9);
    c.beginPath(); c.moveTo(bx, by + 4); c.quadraticCurveTo(bx + 4, by, bx + 8, by + 1); c.lineTo(bx + 8, by + 6); c.quadraticCurveTo(bx + 4, by + 5, bx, by + 8); c.closePath(); paint(c, rgba(P.white), P, 0.9);
  },
  lights: (f) => [{ x: f.x + 12.5, y: f.y + f.d - 7 - 32 + 14, r: 6 }, { x: f.x + f.w - 15.5, y: f.y + f.d - 7 - 32 + 14, r: 6 }],
  smoke: () => [],
};

/* --- training ground: a sand yard, a fence, a dummy and a weights rack ----- */

ART.training = {
  height: () => 28,
  draw(c, f, P) {
    const { x, y, w, d } = f;
    c.beginPath(); rrect(c, x + 2, y + 2, w - 4, d - 4, 6); paint(c, rgba(P.dirtLight), P, 1.1);
    for (let k = 0; k <= 6; k += 1) {
      const px = x + 3 + k * ((w - 6) / 6);
      for (const py of [y + 4, y + d - 3]) { line(c, px, py, px, py - 7, rgba(P.outline), 2.4); line(c, px, py, px, py - 7, rgba(P.wood), 1.3); }
    }
    line(c, x + 3, y + d - 7, x + w - 3, y + d - 7, rgba(P.woodLight), 1.3);
    // a straw dummy on a post
    const dx = x + w * 0.72; const dy = y + d * 0.55;
    line(c, dx, dy + 4, dx, dy - 16, rgba(P.woodDark), 1.8);
    line(c, dx - 7, dy - 10, dx + 7, dy - 10, rgba(P.woodDark), 1.6);
    c.beginPath(); c.ellipse(dx, dy - 9, 4.5, 6, 0, 0, TAU); paint(c, rgba(P.dirtLight), P, 1);
    c.beginPath(); c.arc(dx, dy - 18, 3.2, 0, TAU); paint(c, rgba(P.dirtLight), P, 1);
    // a rack of weights
    const rx = x + 10; const ry = y + d * 0.45;
    line(c, rx - 4, ry, rx - 4, ry - 10, rgba(P.woodDark), 1.6); line(c, rx + 6, ry, rx + 6, ry - 10, rgba(P.woodDark), 1.6);
    line(c, rx - 7, ry - 8, rx + 9, ry - 8, rgba(P.steel ?? P.stone), 1.6);
    for (const wx of [rx - 6, rx + 8]) { c.beginPath(); c.ellipse(wx, ry - 8, 1.8, 3.6, 0, 0, TAU); paint(c, rgba(P.outline), P, 0.6); }
  },
  lights: () => [],
  smoke: () => [],
};

/* --- mosque: white walls, a green-tiled dome, a square minaret ------------ */

ART.mosque = {
  height: () => 84,
  geom(f) {
    return { hx: f.x + 6, hw: f.w - 24, hy: f.y + 9, hd: f.d - 14, H: 24, mx: f.x + f.w - 14 };
  },
  draw(c, f, P) {
    const g = this.geom(f);
    const white = mix(P.white, P.stoneLight, 0.25);
    const green = mix(P.leaf, P.water, 0.35);
    castShadow(c, P, f, 70);
    groundPatch(c, P, f, { tone: P.stoneLight, seed: 411 });
    box(c, P, g.hx, g.hy, g.hw, g.hd, g.H, white, { seed: 412 });
    const front = g.hy + g.hd;
    // a horseshoe arch door and two small arched windows
    c.beginPath(); c.moveTo(g.hx + g.hw / 2 - 5, front); c.lineTo(g.hx + g.hw / 2 - 5, front - 9);
    c.arc(g.hx + g.hw / 2, front - 10, 5.2, Math.PI * 0.85, Math.PI * 2.15); c.lineTo(g.hx + g.hw / 2 + 5, front); c.closePath();
    paint(c, rgba(green), P, 1.1);
    for (const wx of [g.hx + 5, g.hx + g.hw - 10]) archWindow(c, P, wx, front - g.H + 7, 5, 8, { frame: green });
    // the dome
    const dcx = g.hx + g.hw / 2; const dcy = g.hy - g.H + g.hd * 0.45;
    c.beginPath(); c.ellipse(dcx, dcy, 12, 12, 0, Math.PI, 0); c.closePath();
    const dg = c.createRadialGradient(dcx - 4, dcy - 8, 1, dcx, dcy - 4, 14);
    dg.addColorStop(0, rgba(shade(P, green, -0.35))); dg.addColorStop(1, rgba(green));
    paint(c, dg, P, LW);
    line(c, dcx, dcy - 12, dcx, dcy - 16, rgba(P.gold), 1.4);
    circle(c, dcx, dcy - 17, 1.4, rgba(P.gold));
    // the minaret: a square tower, a green band, a lantern at the top
    box(c, P, g.mx - 6, f.y + f.d - 18, 12, 10, 52, white, { seed: 413 });
    const top = f.y + f.d - 18 - 52;
    c.fillStyle = rgba(green); c.fillRect(g.mx - 6, top + 6, 12, 3);
    box(c, P, g.mx - 4, top + 1, 8, 6, 8, white, { seed: 414 });
    // the crescent on its spire
    line(c, g.mx, top - 7, g.mx, top - 13, rgba(P.gold), 1.2);
    c.beginPath(); c.arc(g.mx, top - 16, 3.2, Math.PI * 0.3, Math.PI * 1.7, false);
    c.arc(g.mx + 1.5, top - 16, 2.5, Math.PI * 1.62, Math.PI * 0.38, true); c.closePath();
    c.fillStyle = rgba(P.gold); c.fill();
  },
  /** At a prayer time (o.prayer 0..1) the windows and the minaret glow. */
  live(c, f, P, level, o) {
    const k = o.prayer ?? 0;
    if (k <= 0) return;
    const g = this.geom(f);
    const front = g.hy + g.hd;
    const top = f.y + f.d - 18 - 52;
    const pulse = 0.8 + Math.sin(o.t * 2) * 0.2;
    blob(c, g.mx, top + 4, 16, 16, P.glow, 0.7 * k * pulse);
    for (const wx of [g.hx + 7.5, g.hx + g.hw - 7.5]) blob(c, wx, front - g.H + 11, 8, 8, P.glow, 0.6 * k);
    blob(c, g.hx + g.hw / 2, front - 6, 10, 9, P.glow, 0.5 * k);
  },
  lights(f) {
    const g = this.geom(f);
    return [{ x: g.mx, y: f.y + f.d - 18 - 52 + 4, r: 6 }];
  },
  smoke: () => [],
};

/* --- scribe's desk: a writing desk under a little awning, scroll and quill */

ART.scribe = {
  height: () => 30,
  draw(c, f, P) {
    const { x, y, w, d } = f;
    const cx = x + w / 2; const by = y + d - 5;
    ellipse(c, cx + 2, by + 1, 13, 3, rgba(P.outline, 0.22));
    for (const lx of [cx - 9, cx + 9]) line(c, lx, by, lx, by - 24, rgba(P.woodDark), 1.6);
    c.beginPath(); c.moveTo(cx - 12, by - 22); c.lineTo(cx + 12, by - 25); c.lineTo(cx + 12, by - 20); c.lineTo(cx - 12, by - 17); c.closePath();
    paint(c, rgba(P.roofAlt), P, 1);
    c.beginPath(); rrect(c, cx - 8, by - 9, 16, 4, 1.2); paint(c, rgba(P.wood), P, 1);
    line(c, cx - 6, by - 5, cx - 6, by, rgba(P.woodDark), 1.4); line(c, cx + 6, by - 5, cx + 6, by, rgba(P.woodDark), 1.4);
    // a scroll and an ink pot with a quill
    c.beginPath(); rrect(c, cx - 6, by - 11.5, 8, 2.6, 1.2); paint(c, rgba(P.white), P, 0.7);
    circle(c, cx + 4, by - 10.5, 1.6, rgba(P.outline));
    line(c, cx + 4, by - 11, cx + 7, by - 17, rgba(P.white), 1.1);
  },
  lights: (f) => [{ x: f.x + f.w / 2, y: f.y + f.d - 14, r: 4 }],
  smoke: () => [],
};

/* --- a stone path: flat flagstones that run on into the next tile ------- */

ART.path = {
  flat: true,
  height: () => 2,
  lights: () => [],
  smoke: () => [],
  /** joins: 1 right, 2 down, 4 left, 8 up: a neighbour that's a path too. */
  draw(c, f, P, level, b, joins = 0) {
    const { w, d } = f;
    const x0 = joins & 4 ? -1 : 3;
    const x1 = joins & 1 ? w + 1 : w - 3;
    const y0 = joins & 8 ? -1 : 2.5;
    const y1 = joins & 2 ? d + 1 : d - 2.5;
    // a bed of packed earth and grit
    c.beginPath(); rrect(c, x0, y0, x1 - x0, y1 - y0, joins ? 3 : 7);
    c.fillStyle = rgba(mix(P.dirtLight, P.stoneLight, 0.3));
    c.fill();
    // four flagstones, a little uneven, lit from the top-left
    const rnd = seeded(joins * 31 + 7);
    const cells = [[0, 0], [1, 0], [0, 1], [1, 1]];
    for (const [i, j] of cells) {
      const sw = w / 2 - 3 - rnd() * 2;
      const sd = d / 2 - 3 - rnd() * 1.5;
      const sx = 2 + i * (w / 2) + rnd() * 1.5;
      const sy = 1.5 + j * (d / 2) + rnd() * 1.2;
      c.beginPath(); rrect(c, sx, sy, sw, sd, 3.2);
      const g = c.createLinearGradient(sx, sy, sx + sw, sy + sd);
      g.addColorStop(0, rgba(shade(P, P.stoneLight, -0.12)));
      g.addColorStop(1, rgba(P.stone));
      c.fillStyle = g;
      c.fill();
      c.lineWidth = 1;
      c.strokeStyle = rgba(P.outline, 0.45);
      c.stroke();
      if (rnd() < 0.4) { c.beginPath(); c.ellipse(sx + sw * 0.7, sy + sd * 0.7, 2.4, 1.1, 0, 0, TAU); c.fillStyle = rgba(P.leaf, 0.7); c.fill(); }
    }
  },
};

/** Types drawn flat on the ground, under everything that stands. */
export const FLAT = new Set(Object.keys(ART).filter((k) => ART[k].flat));

/* ============================================================ composite == */

/** How tall each building stands at its top level, for labels on raids. */
export const HEIGHTS = {
  townhall: 120, goldmine: 50, vault: 46, archer: 84, cannon: 42, magetower: 110, wall: 22, trap: 4, site: 26, barracks: 64,
  guardpost: 74, watchtower: 118, crossbow: 65, bombtrap: 8, tarpit: 6, path: 2,
  house: 67, bakery: 70, blacksmith: 68, builderhut: 64, farm: 18, market: 46, tavern: 72, herohall: 106,
  flowerbed: 8, lantern: 34, bench: 12, tree: 50, banner: 44, fountain: 30,
  library: 66, training: 28, mosque: 84, scribe: 30,
};

export function heightOf(type, level) {
  if (level === 0) return HEIGHTS.site;
  return ART[type]?.height(Math.max(1, level)) ?? HEIGHTS[type] ?? 30;
}

/** Where a building's windows glow at night, and chimney tops. */
export function lightsOf(b, def, level) {
  if (level === 0) return [];
  const f = footprint(b, def);
  const own = ART[b.type]?.lights(f, level) ?? [];
  if (DRESSED.has(b.type) && stageFor(b.type, level) === 2) return [...own, { x: f.x + f.w - 6, y: f.y + f.d - 23, r: 5 }];
  return own;
}
export function smokeOf(b, def, level) {
  if (level === 0) return [];
  return ART[b.type]?.smoke(footprint(b, def), level) ?? [];
}

/** A building still on its first build: earth, planks, posts and a crane. */
function site(c, f, P) {
  const { x, y, w, d } = f;
  groundPatch(c, P, f, { tone: P.dirtDark, seed: 91 });
  c.beginPath(); rrect(c, x + 4, y + 4, w - 8, d - 8, 6);
  paint(c, rgba(P.dirt), P, LW);
  for (let i = 0; i < 3; i += 1) {
    c.beginPath(); rrect(c, x + 8, y + d - 14 - i * 4, w * 0.4, 3.4, 1.4);
    paint(c, rgba(i % 2 ? P.woodLight : P.wood), P, 1);
  }
  // a little pile of stones
  for (let i = 0; i < 5; i += 1) {
    c.beginPath(); c.ellipse(x + w - 16 + (i % 3) * 5, y + d - 10 - Math.floor(i / 3) * 4, 3, 2.2, 0, 0, TAU);
    paint(c, rgba(P.stone), P, 0.9);
  }
}

function scaffold(c, f, P, h) {
  const { x, y, w, d } = f;
  const col = rgba(P.woodDark);
  for (const px of [x + 7, x + w - 7]) {
    line(c, px, y + d - 4, px, y + d - 6 - h, rgba(P.outline), 3);
    line(c, px, y + d - 4, px, y + d - 6 - h, col, 1.8);
  }
  for (const k of [0.35, 0.75]) {
    line(c, x + 5, y + d - 6 - h * k, x + w - 5, y + d - 6 - h * k, rgba(P.outline), 3);
    line(c, x + 5, y + d - 6 - h * k, x + w - 5, y + d - 6 - h * k, rgba(P.woodLight), 1.8);
  }
  line(c, x + 7, y + d - 4, x + w - 7, y + d - 6 - h * 0.75, col, 1.2);
}

const PAD = 16;

function boundsFor(type, def, level) {
  const w = def.width * TILE;
  const d = def.height * TILE * TILT;
  const top = (level === 0 ? HEIGHTS.site : heightOf(type, level)) + 34;
  return { x: -PAD, y: -top, w: w + PAD * 2 + 8, h: top + d + PAD + 6 };
}

/** The still parts of a building, as a sprite anchored at its footprint's corner. */
function buildingSprite(b, def, P, level, bucket, joins, layer = 'body') {
  const key = `bld:${P.id}:${b.type}:${level}:${joins}:${layer}`;
  const art = ART[b.type];
  return sprite(key, bucket, boundsFor(b.type, def, level), (c) => {
    const f = { x: 0, y: 0, w: def.width * TILE, d: def.height * TILE * TILT };
    if (layer === 'front') { art?.front?.(c, f, P, level); return; }
    if (level === 0) { site(c, f, P); return; }
    const stage = DRESSED.has(b.type) ? stageFor(b.type, level) : 0;
    if (stage) dressGround(c, P, f, stage);
    art?.draw(c, f, P, level, b, joins);
    if (stage) dressFront(c, P, f, stage);
  });
}

/**
 * Draws one building.
 * o: { t, level, building: {progress, label}|null, selected, lift, ghost: {valid}|null,
 *      walls: Set('x,y'), stock, flag, scale (device px per world px), aim, attack }
 */
export function drawBuilding(c, b, def, P, o) {
  const f = footprint(b, def);
  const level = o.level ?? b.level;
  const lift = o.lift ?? 0;
  const bucket = bucketFor((o.scale ?? 1) * (o.dpr ?? 1));

  if (o.ghost) {
    c.fillStyle = rgba(o.ghost.valid ? P.positive : P.negative, 0.3);
    rrect(c, f.x + 1, f.y + 1, f.w - 2, f.d - 2, 6);
    c.fill();
    c.strokeStyle = rgba(o.ghost.valid ? P.positive : P.negative, 0.95);
    c.lineWidth = 2;
    c.stroke();
  } else if (o.selected) {
    c.save();
    c.fillStyle = rgba(P.white, 0.2);
    c.beginPath();
    c.ellipse(f.x + f.w / 2, f.y + f.d / 2, f.w * 0.62, f.d * 0.66, 0, 0, TAU);
    c.fill();
    c.strokeStyle = rgba(P.white, 0.95);
    c.lineWidth = 2.5;
    c.setLineDash([6, 5]);
    c.lineDashOffset = -(o.t * 18) % 11;
    c.stroke();
    c.setLineDash([]);
    c.restore();
  }

  let joins = 0;
  if (b.type === 'wall' && o.walls) {
    if (o.walls.has(`${b.x + 1},${b.y}`)) joins |= 1;
    if (o.walls.has(`${b.x},${b.y + 1}`)) joins |= 2;
  }
  if (b.type === 'path' && o.paths) {
    if (o.paths.has(`${b.x + 1},${b.y}`)) joins |= 1;
    if (o.paths.has(`${b.x},${b.y + 1}`)) joins |= 2;
    if (o.paths.has(`${b.x - 1},${b.y}`)) joins |= 4;
    if (o.paths.has(`${b.x},${b.y - 1}`)) joins |= 8;
  }

  c.save();
  if (o.ghost) c.globalAlpha = 0.85;
  c.translate(f.x, f.y - lift);
  const local = { ...f, x: 0, y: 0 };
  drawSprite(c, buildingSprite(b, def, P, level, bucket, joins), 0, 0);
  const art = ART[b.type];
  if (level > 0 && art?.live) art.live(c, local, P, level, o);
  if (level > 0 && art?.front) drawSprite(c, buildingSprite(b, def, P, level, bucket, joins, 'front'), 0, 0);
  if (o.building && level > 0 && b.type !== 'wall' && !art?.flat) scaffold(c, local, P, heightOf(b.type, level) * 0.55);
  if (o.building && level === 0) scaffold(c, local, P, 24);
  c.restore();
}

/** Labels that float over a building: a build timer, or gold waiting in a mine. */
export function drawBuildingOverlay(c, b, def, P, o) {
  const f = footprint(b, def);
  const h = heightOf(b.type, o.level) + 10;
  const cx = f.x + f.w / 2;
  const top = f.y - h;
  const k = 1 / Math.max(0.6, o.scale ?? 1);   // keep labels a readable size at any zoom

  if (o.building) {
    const bw = Math.max(46, Math.min(f.w, 72)) * Math.min(1.4, k);
    const bh = 8 * Math.min(1.4, k);
    c.fillStyle = rgba(P.outline, 0.85);
    rrect(c, cx - bw / 2 - 1.5, top - bh - 1.5, bw + 3, bh + 3, (bh + 3) / 2); c.fill();
    c.fillStyle = rgba(P.outline, 0.5);
    rrect(c, cx - bw / 2, top - bh, bw, bh, bh / 2); c.fill();
    c.fillStyle = rgba(P.gold);
    rrect(c, cx - bw / 2 + 1, top - bh + 1, Math.max(bh - 2, (bw - 2) * o.building.progress), bh - 2, (bh - 2) / 2); c.fill();
    c.fillStyle = rgba(P.white, 0.45);
    rrect(c, cx - bw / 2 + 2, top - bh + 1.5, Math.max(0, (bw - 4) * o.building.progress), (bh - 2) * 0.35, 2); c.fill();
    gameText(c, o.building.label, cx, top - bh - 9 * Math.min(1.4, k), 11.5 * Math.min(1.4, k), rgba(P.white), P);
  } else if (o.stock && o.stock.amount > 0) {
    const bob = Math.sin(o.t * 3 + f.x) * 2;
    const r = 11 * Math.min(1.5, k);
    const y = top - r + bob;
    c.beginPath(); c.arc(cx, y, r + 3, 0, TAU);
    c.fillStyle = rgba(o.stock.full ? P.btnRed ?? P.accent : P.white);
    c.fill();
    c.lineWidth = 1.6; c.strokeStyle = rgba(P.outline); c.stroke();
    poly(c, [[cx - 4, y + r + 1], [cx + 4, y + r + 1], [cx, y + r + 7]], rgba(o.stock.full ? P.btnRed ?? P.accent : P.white));
    coin(c, cx, y, r * 0.72, P);
    if (o.stock.amount >= 1) gameText(c, String(o.stock.amount), cx, y + r + 13, 11 * Math.min(1.5, k), rgba(P.white), P);
  }
}

/** What a building leaves when a raid knocks it down: scorched ground and stones. */
export function drawRubble(c, b, def, P) {
  const f = footprint(b, def);
  const { x, y, w, d } = f;
  if (b.type === 'trap' || b.type === 'bombtrap') {
    ellipse(c, x + w / 2, y + d / 2, w * (b.type === 'bombtrap' ? 0.5 : 0.4), d * 0.4, rgba(P.outline, 0.35));
    return;
  }
  ellipse(c, x + w / 2, y + d / 2, w * 0.5, d * 0.48, rgba(P.outline, 0.3));
  const stones = b.type === 'wall' ? 3 : 5 + def.width * 2;
  for (let i = 0; i < stones; i += 1) {
    const a = ((i * 2.399) % 6.283);
    const r = ((i * 0.37) % 1) * 0.36 + 0.06;
    const sx = x + w / 2 + Math.cos(a) * w * r;
    const sy = y + d / 2 + Math.sin(a) * d * r;
    const size = 2 + ((i * 7) % 5);
    c.beginPath(); c.ellipse(sx, sy, size, size * 0.72, 0, 0, TAU);
    paint(c, rgba(i % 3 ? P.stoneDark : P.stone), P, 0.9);
  }
  if (b.type !== 'wall') {
    line(c, x + w * 0.3, y + d * 0.35, x + w * 0.55, y + d * 0.55, rgba(P.outline), 3.4);
    line(c, x + w * 0.3, y + d * 0.35, x + w * 0.55, y + d * 0.55, rgba(P.woodDark), 2.2);
    line(c, x + w * 0.62, y + d * 0.3, x + w * 0.45, y + d * 0.62, rgba(P.outline), 3);
    line(c, x + w * 0.62, y + d * 0.3, x + w * 0.45, y + d * 0.62, rgba(P.wood), 1.8);
  }
}

/** A small picture of a building type, for the Build list. */
export function buildingIcon(type, def, px, P, level = 1) {
  const dpr = canvasScale('screen');
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(px * dpr);
  canvas.height = Math.round(px * dpr);
  canvas.style.width = `${px}px`;
  canvas.style.height = `${px}px`;
  canvas.setAttribute('aria-hidden', 'true');
  const c = canvas.getContext('2d');
  if (!c) return canvas;   // no canvas to be had: an empty icon, not an error
  const w = def.width * TILE;
  const d = def.height * TILE * TILT;
  const tall = heightOf(type, level) + 8;
  const k = px / Math.max(w + 18, d + tall + 12);
  c.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
  c.translate((px / k - w) / 2, tall + 4 + ((px / k) - (d + tall + 8)) / 2);
  drawBuilding(c, { type, x: 0, y: 0 }, def, P, { t: 0.5, level, walls: new Set(), scale: k, dpr });
  return canvas;
}

/** The still art of a type at a level, drawn straight onto a context (the campaign's towers). */
export function drawTowerArt(c, type, f, P, level, o) {
  const art = ART[type];
  if (!art) return;
  const def = { width: Math.round(f.w / TILE), height: Math.round(f.d / (TILE * TILT)) };
  const bucket = bucketFor((o.scale ?? 1) * (o.dpr ?? 1));
  c.save();
  c.translate(f.x, f.y);
  drawSprite(c, buildingSprite({ type }, def, P, level, bucket, 0), 0, 0);
  const local = { ...f, x: 0, y: 0 };
  art.live?.(c, local, P, level, o);
  if (art.front) drawSprite(c, buildingSprite({ type }, def, P, level, bucket, 0, 'front'), 0, 0);
  c.restore();
}

export { ART as BUILDING_ART };
