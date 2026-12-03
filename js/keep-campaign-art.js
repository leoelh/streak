/**
 * The campaign's drawings: the map's ground, build pads, the keep at the
 * end of the road, every projectile and every effect. One function per
 * object, all from tokens, in the same painted style as the keep.
 *
 * The battle's camera never moves, so the ground is painted once per screen
 * size (paintMapGround) and everything else is drawn over it each frame.
 */

import { TILE, TILT, coin } from './keep-art.js?v=109';
import {
  TAU, rgba, mix, shade, rrect, circle, ellipse, paint, texture, blob, seeded, hash2, gameText, line,
} from './keep-paint.js?v=109';
import { distToPolyline } from './keep-maps.js?v=109';

/* ============================================================== ground == */

// Each world's ground: grass and earth, sand and rock, snow, swamp, ash.
const BIOMES = {
  valley: (P) => ({ base: P.grass, light: P.grassLight, dark: P.grassDark, road: P.dirt, roadLight: P.dirtLight, roadDark: P.dirtDark, tex: 'grass', tufts: true, river: 'water' }),
  canyon: (P) => ({ base: mix(P.sand, P.dirt, 0.35), light: P.sand, dark: mix(P.dirt, P.fire, 0.12), road: mix(P.dirtLight, P.white, 0.2), roadLight: mix(P.sand, P.white, 0.4), roadDark: P.dirt, tex: 'speck', tufts: false, river: 'water' }),
  frost: (P) => ({ base: mix(P.white, P.waterLight, 0.18), light: P.white, dark: mix(P.stoneLight, P.waterLight, 0.4), road: mix(P.stone, P.dirt, 0.35), roadLight: mix(P.stoneLight, P.white, 0.4), roadDark: P.stoneDark, tex: 'speck', tufts: false, river: 'ice' }),
  swamp: (P) => ({ base: mix(P.grassDeep, P.mud, 0.35), light: mix(P.grassDark, P.leaf, 0.3), dark: mix(P.grassDeep, P.outline, 0.25), road: mix(P.mud, P.dirtDark, 0.3), roadLight: P.mud, roadDark: mix(P.outline, P.mud, 0.5), tex: 'grass', tufts: true, river: 'water' }),
  volcano: (P) => ({ base: mix(P.cliffDark, P.dirtDark, 0.45), light: mix(P.cliff, P.dirt, 0.35), dark: mix(P.cliffDark, P.outline, 0.3), road: mix(P.dirtDark, P.cliff, 0.3), roadLight: mix(P.dirt, P.cliffLight, 0.3), roadDark: mix(P.outline, P.dirtDark, 0.5), tex: 'speck', tufts: false, river: 'lava' }),
  meadow: (P) => ({ base: P.grass, light: P.grassLight, dark: P.grassDark, road: P.dirt, roadLight: P.dirtLight, roadDark: P.dirtDark, tex: 'grass' }),
  river: (P) => ({ base: mix(P.grass, P.meadow, 0.3), light: P.grassLight, dark: P.grassDark, road: P.dirt, roadLight: P.dirtLight, roadDark: P.dirtDark, tex: 'grass' }),
  hollows: (P) => ({ base: mix(P.grassDark, P.grass, 0.45), light: P.grass, dark: P.grassDeep, road: mix(P.dirt, P.dirtDark, 0.3), roadLight: P.dirt, roadDark: P.dirtDark, tex: 'grass' }),
  ember: (P) => ({ base: mix(P.cliffDark, P.dirtDark, 0.45), light: mix(P.cliff, P.dirt, 0.35), dark: mix(P.cliffDark, P.outline, 0.3), road: mix(P.dirtDark, P.cliff, 0.3), roadLight: mix(P.dirt, P.cliffLight, 0.3), roadDark: mix(P.outline, P.dirtDark, 0.5), tex: 'speck' }),
};

export function biome(P, key) {
  return (BIOMES[key] ?? BIOMES.valley)(P);
}

function strokePath(c, pts, width, color) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.stroke();
}

function offsetPath(pts, off) {
  return pts.map(([x, y], i) => {
    const [ax, ay] = pts[Math.max(0, i - 1)];
    const [bx, by] = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    return [x - ((by - ay) / len) * off, y + ((bx - ax) / len) * off];
  });
}

/**
 * Paints the still ground of a map in world pixels, over the rect `area`
 * ({ left, top, right, bottom }, which may reach past the 400 × 720 map).
 */
export function paintMapGround(c, P, map, area) {
  const B = biome(P, map.biome);
  c.fillStyle = rgba(B.base);
  c.fillRect(area.left, area.top, area.right - area.left, area.bottom - area.top);
  for (let gy = Math.floor(area.top / 56) - 1; gy <= Math.ceil(area.bottom / 56); gy += 1) {
    for (let gx = Math.floor(area.left / 56) - 1; gx <= Math.ceil(area.right / 56); gx += 1) {
      const h = hash2(gx + 31, gy + 17);
      blob(c, gx * 56 + hash2(gy, gx) * 56, gy * 56 + h * 56, 56, 42, h < 0.5 ? B.light : B.dark, 0.45);
    }
  }
  c.beginPath(); c.rect(area.left, area.top, area.right - area.left, area.bottom - area.top);
  texture(c, B.tex, P, 1, 0.5);

  // river and banks
  if (map.river) {
    const [deep, mid, light] = B.river === 'lava' ? [mix(P.roofDark, P.outline, 0.3), P.fire, P.fireCore]
      : B.river === 'ice' ? [mix(P.waterLight, P.roofAlt, 0.4), P.waterLight, P.white] : [P.waterDeep, P.water, mix(P.water, P.waterLight, 0.55)];
    strokePath(c, map.river, 74, rgba(shade(P, B.roadDark, 0.1)));
    strokePath(c, map.river, 66, rgba(B.river === 'water' ? P.dirtLight : B.roadDark));
    strokePath(c, map.river, 58, rgba(deep));
    strokePath(c, map.river, 42, rgba(mid));
    strokePath(c, map.river, 16, rgba(light, B.river === 'ice' ? 0.7 : 1));
    if (B.river === 'ice') {
      const rnd = seeded(31);
      for (let i = 0; i < map.river.length - 1; i += 1) {
        const [ax, ay] = map.river[i];
        line(c, ax - 10, ay - 8 + rnd() * 6, ax + 12, ay + 6 - rnd() * 6, rgba(P.white, 0.8), 1.2);
      }
    }
  }
  for (const p of map.pools ?? []) pool(c, P, p);
  for (const d of map.drifts ?? []) blob(c, d.x, d.y, d.r * 1.6, d.r * 0.8, P.white, 0.75);

  // roads
  for (const p of map.paths) {
    strokePath(c, p.pts, 56, rgba(shade(P, B.dark, 0.15), 0.7));
    strokePath(c, p.pts, 50, rgba(B.roadDark));
    strokePath(c, p.pts, 46, rgba(B.road));
    strokePath(c, p.pts, 24, rgba(B.roadLight, 0.6));
    c.save();
    c.setLineDash([8, 10]);
    strokePath(c, offsetPath(p.pts, 9), 2, rgba(B.roadDark, 0.4));
    strokePath(c, offsetPath(p.pts, -9), 2, rgba(B.roadDark, 0.4));
    c.restore();
    const rnd = seeded(p.pts.length * 13);
    for (let i = 0; i < p.pts.length; i += 2) {
      const [x, y] = p.pts[i];
      const side = rnd() < 0.5 ? -1 : 1;
      const [ox, oy] = offsetPath([p.pts[Math.max(0, i - 1)], p.pts[i], p.pts[Math.min(p.pts.length - 1, i + 1)]], side * (24 + rnd() * 3))[1];
      c.beginPath(); c.ellipse(ox, oy, 2.4, 1.7, 0, 0, TAU); paint(c, rgba(P.stone), P, 0.8);
      void x; void y;
    }
  }

  // volcanic: dark cracks in the ash (the glow is drawn live)
  for (const k of map.cracks) {
    const rnd = seeded(k.seed + 1);
    c.beginPath();
    let x = k.x; let y = k.y;
    c.moveTo(x, y);
    for (let i = 0; i < 4; i += 1) {
      x += Math.cos(k.a + (rnd() - 0.5)) * k.len / 4;
      y += Math.sin(k.a + (rnd() - 0.5)) * k.len / 4 * 0.8;
      c.lineTo(x, y);
    }
    c.strokeStyle = rgba(P.outline, 0.8); c.lineWidth = 4; c.lineCap = 'round'; c.stroke();
    c.strokeStyle = rgba(P.fire, 0.9); c.lineWidth = 1.6; c.stroke();
  }

  // grass tufts and flowers
  const rnd = seeded(map.key.length * 101);
  for (let i = 0; i < 260; i += 1) {
    const x = area.left + rnd() * (area.right - area.left);
    const y = area.top + rnd() * (area.bottom - area.top);
    if (!B.tufts) break;
    if (map.paths.some((p) => distToPolyline(x, y, p.pts) < 28)) continue;
    if (map.river && distToPolyline(x, y, map.river) < 36) continue;
    c.strokeStyle = rgba(B.dark, 0.5);
    c.lineWidth = 1.1;
    c.lineCap = 'round';
    c.beginPath();
    for (const dx of [-2, 0, 2]) { c.moveTo(x + dx, y); c.quadraticCurveTo(x + dx * 1.4, y - 3, x + dx * 2, y - 5); }
    c.stroke();
  }
  if (map.flowers.length) {
    for (const f of map.flowers) {
      circle(c, f.x, f.y, f.r + 0.6, rgba(P.outline, 0.5));
      circle(c, f.x, f.y, f.r, rgba(P[`flower${f.color}`]));
    }
  }
  for (const m of map.mesas ?? []) mesa(c, P, m);
  for (const r of map.rocks) rock(c, P, r.x, r.y, r.r, r.seed, map.biome === 'volcano');

  // build pads
  for (const s of map.spots) pad(c, P, s.x, s.y);
}

/** A swamp pool: dark water with reeds and a lily pad. */
function pool(c, P, p) {
  c.beginPath(); c.ellipse(p.x, p.y, p.r * 1.5, p.r * 0.8, 0, 0, TAU);
  paint(c, rgba(mix(P.mud, P.outline, 0.2)), P, 1.4);
  c.beginPath(); c.ellipse(p.x, p.y + 1, p.r * 1.3, p.r * 0.66, 0, 0, TAU);
  const g = c.createLinearGradient(0, p.y - p.r, 0, p.y + p.r);
  g.addColorStop(0, rgba(mix(P.waterDeep, P.leafDark, 0.4)));
  g.addColorStop(1, rgba(mix(P.water, P.leaf, 0.3)));
  c.fillStyle = g; c.fill();
  ellipse(c, p.x - p.r * 0.4, p.y - p.r * 0.15, p.r * 0.35, p.r * 0.14, rgba(P.white, 0.35));
  c.beginPath(); c.ellipse(p.x + p.r * 0.5, p.y + p.r * 0.1, 5, 3, 0, 0.4, TAU); paint(c, rgba(P.leaf), P, 0.9);
  for (const dx of [-1.3, -1.1, 1.2]) {
    line(c, p.x + dx * p.r, p.y, p.x + dx * p.r + 2, p.y - 12, rgba(P.outline), 2.6);
    line(c, p.x + dx * p.r, p.y, p.x + dx * p.r + 2, p.y - 12, rgba(P.leafDark), 1.4);
  }
}

/** A canyon mesa: a flat-topped stack of striped rock. */
function mesa(c, P, m) {
  const w = m.r * 1.6;
  const h = m.r * 1.4;
  blob(c, m.x + w * 0.4, m.y + 4, w * 1.1, w * 0.4, P.outline, 0.3);
  c.beginPath();
  c.moveTo(m.x - w, m.y); c.lineTo(m.x - w * 0.8, m.y - h); c.lineTo(m.x + w * 0.85, m.y - h); c.lineTo(m.x + w, m.y);
  c.quadraticCurveTo(m.x, m.y + w * 0.25, m.x - w, m.y);
  const g = c.createLinearGradient(m.x - w, 0, m.x + w, 0);
  g.addColorStop(0, rgba(mix(P.dirtLight, P.fire, 0.15)));
  g.addColorStop(1, rgba(mix(P.dirtDark, P.fire, 0.15)));
  paint(c, g, P, 1.5);
  for (let k = 1; k < 4; k += 1) line(c, m.x - w * (0.8 + k * 0.05), m.y - h + (h * k) / 4, m.x + w * (0.85 + k * 0.04), m.y - h + (h * k) / 4, rgba(P.outline, 0.25), 1.2);
  c.beginPath(); c.ellipse(m.x + w * 0.02, m.y - h, w * 0.83, w * 0.22, 0, 0, TAU); paint(c, rgba(mix(P.sand, P.white, 0.2)), P, 1.3);
}

function rock(c, P, x, y, r, seed, dark) {
  const rnd = seeded(seed + 1);
  blob(c, x + r * 0.5, y + r * 0.2, r * 1.3, r * 0.6, P.outline, 0.35);
  c.beginPath();
  for (let k = 0; k < 7; k += 1) {
    const a = Math.PI + (k / 6) * Math.PI;
    const rr = r * (0.8 + rnd() * 0.3);
    const px = x + Math.cos(a) * rr * 1.2;
    const py = y + Math.sin(a) * rr * 0.95;
    if (k === 0) c.moveTo(px, py); else c.lineTo(px, py);
  }
  c.quadraticCurveTo(x + r * 1.2, y + r * 0.35, x, y + r * 0.35);
  c.quadraticCurveTo(x - r * 1.2, y + r * 0.35, x - r * 1.2, y);
  c.closePath();
  const g = c.createLinearGradient(x - r, y - r, x + r, y + r * 0.4);
  g.addColorStop(0, rgba(dark ? P.cliff : P.cliffLight));
  g.addColorStop(1, rgba(dark ? P.outline : P.cliffDark));
  paint(c, g, P, 1.2);
}

/** An empty build spot: a ring of stones round trodden earth, and a stake. */
export function pad(c, P, x, y) {
  blob(c, x + 4, y + 4, 34, 20, P.outline, 0.35);
  c.beginPath(); c.ellipse(x, y, 27, 17, 0, 0, TAU);
  paint(c, rgba(shade(P, P.dirt, 0.05)), P, 1.4);
  c.beginPath(); c.ellipse(x, y + 1, 21, 12.5, 0, 0, TAU);
  c.fillStyle = rgba(P.dirtLight, 0.6);
  c.fill();
  for (let k = 0; k < 10; k += 1) {
    const a = (k / 10) * TAU;
    c.beginPath(); c.ellipse(x + Math.cos(a) * 25, y + Math.sin(a) * 15.5, 4.2, 3, 0, 0, TAU);
    paint(c, rgba(k % 3 ? P.stone : P.stoneDark), P, 0.9);
  }
  // a little stake with a pennant: build here
  line(c, x + 13, y - 2, x + 13, y - 22, rgba(P.outline), 2.6);
  line(c, x + 13, y - 2, x + 13, y - 22, rgba(P.woodLight), 1.4);
  c.beginPath(); c.moveTo(x + 14, y - 22); c.lineTo(x + 24, y - 19); c.lineTo(x + 14, y - 16); c.closePath();
  paint(c, rgba(P.btnGold ?? P.gold), P, 0.8);
}

/** The bridge where a road crosses the river. */
export function bridgeSpots(map) {
  if (!map.river) return [];
  const out = [];
  for (const p of map.paths) {
    const runs = [];
    let run = [];
    for (let i = 0; i < p.pts.length; i += 1) {
      const [x, y] = p.pts[i];
      if (distToPolyline(x, y, map.river) < 30) run.push(i);
      else if (run.length) { runs.push(run); run = []; }
    }
    if (run.length) runs.push(run);
    for (const r of runs) {
      const a = p.pts[r[0]];
      const b = p.pts[r[r.length - 1]];
      out.push({ x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) });
    }
  }
  return out;
}

export function drawBridge(c, P, b) {
  c.save();
  c.translate(b.x, b.y);
  c.rotate(b.angle);
  const L = 92;
  const W = 52;
  blob(c, 6, 10, L * 0.6, W * 0.5, P.outline, 0.35);
  c.beginPath(); rrect(c, -L / 2, -W / 2, L, W, 6);
  paint(c, rgba(P.wood), P, 1.6);
  c.save(); c.clip();
  for (let x = -L / 2; x < L / 2; x += 7) {
    line(c, x, -W / 2, x, W / 2, rgba(P.outline, 0.4), 1);
    line(c, x + 1.5, -W / 2, x + 1.5, W / 2, rgba(P.woodLight, 0.5), 0.8);
  }
  c.restore();
  for (const side of [-1, 1]) {
    c.beginPath(); rrect(c, -L / 2 - 2, side * W / 2 - 3, L + 4, 6, 3);
    paint(c, rgba(P.woodDark), P, 1.2);
    for (let x = -L / 2; x <= L / 2; x += L / 4) {
      c.beginPath(); c.arc(x, side * W / 2, 3.6, 0, TAU); paint(c, rgba(P.wood), P, 1);
    }
  }
  c.restore();
}

/* ============================================================ live bits == */

/** Light moving on the river. */
export function drawRiverShimmer(c, P, river, t, kind = 'water') {
  if (!river || kind === 'ice') return;
  const glow = kind === 'lava';
  c.save();
  c.lineCap = 'round';
  for (let i = 0; i < river.length - 1; i += 1) {
    const [ax, ay] = river[i];
    const [bx, by] = river[i + 1];
    for (let k = 0; k < 2; k += 1) {
      const f = (t * 0.35 + k / 2 + hash2(i, k)) % 1;
      const x = ax + (bx - ax) * f;
      const y = ay + (by - ay) * f + (hash2(k, i) - 0.5) * 30;
      const a = Math.sin(f * Math.PI) * 0.6;
      c.strokeStyle = rgba(glow ? P.fireCore : P.foam, a);
      c.lineWidth = glow ? 2.6 : 1.8;
      c.beginPath(); c.moveTo(x - 7, y); c.quadraticCurveTo(x, y - 2.5, x + 7, y); c.stroke();
    }
  }
  c.restore();
}

export function drawCrackGlow(c, P, cracks, t) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (const [i, k] of cracks.entries()) {
    const a = 0.25 + 0.2 * Math.sin(t * 2 + i);
    blob(c, k.x + Math.cos(k.a) * k.len * 0.5, k.y + Math.sin(k.a) * k.len * 0.4, k.len * 0.9, k.len * 0.6, P.fire, a);
  }
  c.restore();
}

/** Mist and dark trees where the Gloom comes in, and arrows pointing the way when a wave is near. */
export function drawEntrance(c, P, map, t, area, warn) {
  const g = c.createLinearGradient(0, area.top, 0, 70);
  g.addColorStop(0, rgba(P.gloomDark, 0.85));
  g.addColorStop(1, rgba(P.gloomDark, 0));
  c.fillStyle = g;
  c.fillRect(area.left, area.top, area.right - area.left, 70 - area.top);
  if (!warn) return;
  for (const p of map.paths) {
    const [x0, y0] = p.pts.find(([, y]) => y > 18) ?? p.pts[0];
    for (let k = 0; k < 3; k += 1) {
      const phase = (t * 1.6 + k / 3) % 1;
      const y = y0 + 8 + phase * 30 + k * 0;
      const a = Math.sin(phase * Math.PI);
      c.save();
      c.globalAlpha = a;
      c.beginPath();
      c.moveTo(x0 - 11, y - 6); c.lineTo(x0, y + 4); c.lineTo(x0 + 11, y - 6);
      c.lineWidth = 6; c.strokeStyle = rgba(P.outline); c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke();
      c.lineWidth = 3.4; c.strokeStyle = rgba(P.btnRed ?? P.negative); c.stroke();
      c.restore();
    }
  }
}

/* ========================================================= projectiles == */

export function drawProjectile(c, P, p) {
  const dx = p.x - (p.px ?? p.x);
  const dy = p.y - (p.py ?? p.y);
  const angle = Math.atan2(dy || 0.0001, dx || 0.0001);
  const k = Math.min(1, p.t / p.dur);
  // a shadow on the ground below arcing shots
  if (p.arc) {
    const gx = p.sx + (p.tx - p.sx) * k;
    const gy = p.sy + (p.ty - p.sy) * k + 20;
    ellipse(c, gx, gy, 4, 1.8, rgba(P.outline, 0.25));
  }
  switch (p.kind) {
    case 'arrow':
    case 'rain':
    case 'dart': {
      // a streak behind, then the arrow
      c.save();
      c.translate(p.x, p.y);
      c.rotate(angle);
      const grad = c.createLinearGradient(-26, 0, 0, 0);
      grad.addColorStop(0, rgba(P.white, 0));
      grad.addColorStop(1, rgba(P.white, 0.7));
      c.strokeStyle = grad;
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(-26, 0); c.lineTo(-6, 0); c.stroke();
      line(c, -9, 0, 6, 0, rgba(P.outline), 2.8);
      line(c, -9, 0, 6, 0, rgba(P.woodLight), 1.4);
      c.beginPath(); c.moveTo(9, 0); c.lineTo(4, -2.6); c.lineTo(4, 2.6); c.closePath();
      paint(c, rgba(P.steel), P, 0.8);
      c.beginPath(); c.moveTo(-9, 0); c.lineTo(-12, -3); c.lineTo(-6, 0); c.lineTo(-12, 3); c.closePath();
      paint(c, rgba(p.kind === 'dart' ? P.fish5 : P.flower1), P, 0.6);
      c.restore();
      break;
    }
    case 'beam': {
      // the Arcane Spire: a bright lance from the tower to the target
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.lineCap = 'round';
      c.strokeStyle = rgba(P.magic, 0.55); c.lineWidth = 9;
      c.beginPath(); c.moveTo(p.sx, p.sy); c.lineTo(p.x, p.y); c.stroke();
      c.strokeStyle = rgba(P.white, 0.95); c.lineWidth = 3;
      c.beginPath(); c.moveTo(p.sx, p.sy); c.lineTo(p.x, p.y); c.stroke();
      blob(c, p.x, p.y, 16, 16, P.magic, 0.8);
      c.restore();
      break;
    }
    case 'frostbolt': {
      c.save();
      c.globalCompositeOperation = 'lighter';
      blob(c, p.x, p.y, 15, 15, P.waterLight, 0.75);
      for (let i = 1; i <= 4; i += 1) blob(c, p.x - dx * i, p.y - dy * i, 8 - i, 8 - i, P.white, 0.35 - i * 0.06);
      c.restore();
      c.save(); c.translate(p.x, p.y); c.rotate(p.t * 8);
      c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 0); c.lineTo(0, 6); c.lineTo(-4, 0); c.closePath();
      paint(c, rgba(P.white), P, 0.8);
      c.restore();
      break;
    }
    case 'shell': {
      circle(c, p.x, p.y, 8, rgba(P.outline));
      const g2 = c.createRadialGradient(p.x - 2.4, p.y - 2.6, 0, p.x, p.y, 7.4);
      g2.addColorStop(0, rgba(shade(P, P.steel, 0.15)));
      g2.addColorStop(1, rgba(P.outline));
      circle(c, p.x, p.y, 6.8, g2);
      if (p.burn) blob(c, p.x - dx * 2, p.y - dy * 2, 10, 10, P.fire, 0.7);
      else blob(c, p.x - dx * 2, p.y - dy * 2, 8, 8, P.stoneLight, 0.5);
      break;
    }
    case 'ball': {
      circle(c, p.x, p.y, 5.6, rgba(P.outline));
      const g = c.createRadialGradient(p.x - 1.6, p.y - 1.8, 0, p.x, p.y, 5);
      g.addColorStop(0, rgba(shade(P, P.steel, 0.2)));
      g.addColorStop(1, rgba(P.outline));
      circle(c, p.x, p.y, 4.6, g);
      circle(c, p.x - 1.6, p.y - 1.8, 1.2, rgba(P.white, 0.7));
      break;
    }
    case 'orb':
    case 'spark':
    case 'light': {
      const col = p.kind === 'light' ? P.glow : p.kind === 'spark' ? P.waterLight : P.magic;
      c.save();
      c.globalCompositeOperation = 'lighter';
      blob(c, p.x, p.y, 16, 16, col, 0.7);
      // trail
      for (let i = 1; i <= 4; i += 1) blob(c, p.x - dx * i * 0.9, p.y - dy * i * 0.9, 9 - i, 9 - i, col, 0.35 - i * 0.06);
      c.restore();
      circle(c, p.x, p.y, 4, rgba(P.white));
      break;
    }
    case 'bomb':
    case 'bigbomb': {
      const r = p.kind === 'bigbomb' ? 10 : 5.5;
      c.save(); c.translate(p.x, p.y); c.rotate(p.t * 10);
      c.beginPath(); c.arc(0, 0, r, 0, TAU); paint(c, rgba(P.outline), P, 1);
      circle(c, -r * 0.35, -r * 0.35, r * 0.3, rgba(P.white, 0.4));
      line(c, r * 0.6, -r * 0.6, r * 1.1, -r * 1.2, rgba(P.woodDark), 1.6);
      c.restore();
      blob(c, p.x + r, p.y - r * 1.3, 6, 6, P.fire, 0.9);
      break;
    }
    case 'boulder': {
      c.save(); c.translate(p.x, p.y); c.rotate(p.t * 6);
      c.beginPath(); c.ellipse(0, 0, 11, 9, 0.4, 0, TAU);
      paint(c, rgba(P.cliff), P, 1.4);
      circle(c, -3, -3, 2.4, rgba(P.cliffLight));
      c.restore();
      break;
    }
    case 'meteor': {
      // a fireball with a long burning trail from the sky
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 9; i += 1) {
        const f = i / 9;
        blob(c, p.x - dx * i * 2.2, p.y - dy * i * 2.2, 22 - i * 1.8, 22 - i * 1.8, i < 3 ? P.fireCore : P.fire, 0.6 - f * 0.5);
      }
      c.restore();
      c.beginPath(); c.arc(p.x, p.y, 9, 0, TAU); paint(c, rgba(P.fire), P, 1.4);
      circle(c, p.x - 2, p.y - 2, 4.5, rgba(P.fireCore));
      break;
    }
    default:
      circle(c, p.x, p.y, 3, rgba(P.white));
  }
}

/* ============================================================= effects == */

/**
 * One particle or overlay effect: { kind, x, y, vx, vy, z, vz, life, max, size, color, text }.
 * Updated by the battle screen; drawn here.
 */
export function drawEffect(c, P, e) {
  const k = 1 - e.life / e.max;      // 0 → 1 over its life
  switch (e.kind) {
    case 'smoke':
      blob(c, e.x, e.y, e.size * (0.6 + k), e.size * (0.6 + k) * 0.85, e.color ?? P.stoneLight, 0.55 * (1 - k));
      break;
    case 'fire':
      c.save(); c.globalCompositeOperation = 'lighter';
      blob(c, e.x, e.y, e.size * (1 - k * 0.5), e.size * (1 - k * 0.5), k < 0.3 ? P.fireCore : P.fire, 0.8 * (1 - k));
      c.restore();
      break;
    case 'flash':
      c.save(); c.globalCompositeOperation = 'lighter';
      blob(c, e.x, e.y, e.size * (0.5 + k), e.size * (0.5 + k) * 0.8, e.color ?? P.fireCore, 0.95 * (1 - k) ** 2);
      c.restore();
      break;
    case 'ring': {
      const r = e.size * (0.2 + k * 0.9);
      c.save();
      c.globalAlpha = (1 - k) * 0.9;
      c.beginPath(); c.ellipse(e.x, e.y, r, r * 0.8, 0, 0, TAU);
      c.lineWidth = 5 * (1 - k) + 1; c.strokeStyle = rgba(e.color ?? P.white); c.stroke();
      c.restore();
      break;
    }
    case 'debris': {
      const y = e.y - (e.z ?? 0);
      ellipse(c, e.x, e.y, e.size * 0.8, e.size * 0.3, rgba(P.outline, 0.2 * (1 - k)));
      c.save(); c.translate(e.x, y); c.rotate((e.spin ?? 0) * e.max * k * 8);
      c.globalAlpha = Math.min(1, (1 - k) * 3);
      c.beginPath(); c.moveTo(-e.size, -e.size * 0.4); c.lineTo(e.size * 0.6, -e.size); c.lineTo(e.size, e.size * 0.5); c.lineTo(-e.size * 0.3, e.size * 0.8); c.closePath();
      paint(c, rgba(e.color ?? P.stone), P, 0.9);
      c.restore();
      break;
    }
    case 'spark': {
      c.save(); c.globalCompositeOperation = 'lighter';
      line(c, e.x, e.y, e.x - e.vx * 0.03, e.y - e.vy * 0.03, rgba(e.color ?? P.fireCore, 1 - k), 1.8);
      c.restore();
      break;
    }
    case 'text': {
      const rise = k * 26;
      const scale = k < 0.15 ? 0.6 + (k / 0.15) * 0.6 : 1.2 - Math.min(0.2, (k - 0.15));
      c.save();
      c.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      gameText(c, e.text, e.x, e.y - rise, e.size * scale, rgba(e.color ?? P.white), P);
      c.restore();
      break;
    }
    case 'coin': {
      const y = e.y - (e.z ?? 0);
      ellipse(c, e.x, e.y, 3.5, 1.4, rgba(P.outline, 0.25));
      c.save(); c.translate(e.x, y); c.scale(Math.abs(Math.cos(e.max * k * 9)) * 0.8 + 0.2, 1);
      coin(c, 0, 0, 5, P);
      c.restore();
      break;
    }
    case 'bolt': {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = 1 - k;
      for (const s of e.chain) {
        c.beginPath();
        c.moveTo(s.x1, s.y1);
        const n = 6;
        for (let i = 1; i < n; i += 1) {
          const f = i / n;
          c.lineTo(s.x1 + (s.x2 - s.x1) * f + (Math.random() - 0.5) * 12, s.y1 + (s.y2 - s.y1) * f + (Math.random() - 0.5) * 12);
        }
        c.lineTo(s.x2, s.y2);
        c.lineWidth = 5; c.strokeStyle = rgba(P.waterLight, 0.6); c.stroke();
        c.lineWidth = 2; c.strokeStyle = rgba(P.white); c.stroke();
        blob(c, s.x2, s.y2, 14, 14, P.waterLight, 0.6);
      }
      c.restore();
      break;
    }
    case 'heal': {
      c.save(); c.globalCompositeOperation = 'lighter';
      blob(c, e.x, e.y - k * 20, 6, 6, P.leafLight, 0.8 * (1 - k));
      c.restore();
      gameText(c, '+', e.x, e.y - k * 24, 12, rgba(P.leafLight, 1 - k), P);
      break;
    }
    case 'marker': {
      // where the hero was sent, or a rally point
      const r = 12 + Math.sin(k * Math.PI) * 4;
      c.save();
      c.globalAlpha = 1 - k;
      c.beginPath(); c.ellipse(e.x, e.y, r, r * 0.6, 0, 0, TAU);
      c.lineWidth = 2.5; c.strokeStyle = rgba(e.color ?? P.btnGold); c.stroke();
      c.restore();
      break;
    }
    case 'charge': {
      c.save();
      c.globalAlpha = 1 - k;
      line(c, e.x, e.y, e.x2, e.y2, rgba(P.dirtLight, 0.7), 22);
      c.restore();
      break;
    }
    default: break;
  }
}

/** An ellipse showing how far a tower or spell reaches. */
export function drawRange(c, P, x, y, r, depth, color) {
  c.save();
  c.beginPath(); c.ellipse(x, y, r, r * depth, 0, 0, TAU);
  c.fillStyle = rgba(color ?? P.white, 0.14);
  c.fill();
  c.setLineDash([7, 6]);
  c.lineWidth = 2; c.strokeStyle = rgba(color ?? P.white, 0.85); c.stroke();
  c.restore();
}

/** A health bar over something's head. */
export function drawHealth(c, P, x, y, hp, max, w = 22, color = null) {
  if (hp >= max) return;
  const k = Math.max(0, hp / max);
  rrect(c, x - w / 2 - 1, y - 1, w + 2, 5, 2.5);
  c.fillStyle = rgba(P.outline, 0.85); c.fill();
  rrect(c, x - w / 2, y, w * k, 3, 1.5);
  c.fillStyle = rgba(color ?? (k > 0.5 ? P.positive : k > 0.25 ? P.btnGold ?? P.warning : P.negative));
  c.fill();
}

/** Things stuck on an enemy: stunned stars, roots, the blue of a slow, a shield, burning. */
export function drawStatus(c, P, e, x, y, t, size) {
  if (e.shield > 0 && e.shieldMax > 0) {
    // a shimmering bubble that thins as it's broken
    const k = Math.max(0.25, e.shield / e.shieldMax);
    c.save();
    c.beginPath(); c.ellipse(x, y - size * 0.5, size * 0.62, size * 0.7, 0, 0, TAU);
    c.fillStyle = rgba(P.gem, 0.16 * k); c.fill();
    c.lineWidth = 1.6 + k; c.strokeStyle = rgba(P.gem, 0.45 + 0.4 * k); c.stroke();
    c.beginPath(); c.ellipse(x - size * 0.2, y - size * 0.85, size * 0.18, size * 0.08, -0.5, 0, TAU);
    c.fillStyle = rgba(P.white, 0.6 * k); c.fill();
    c.restore();
  }
  if (e.slow > 0) blob(c, x, y - size * 0.3, size * 0.5, size * 0.35, P.waterLight, 0.35);
  if (e.stun > 0) {
    for (let i = 0; i < 3; i += 1) {
      const a = t * 5 + (i * TAU) / 3;
      gameText(c, '★', x + Math.cos(a) * size * 0.35, y - size * 1.05 + Math.sin(a) * 3, 8, rgba(P.btnGold ?? P.gold), P, { stroke: 0.3 });
    }
  }
  if (e.root > 0) {
    for (const dx of [-8, 0, 8]) {
      c.beginPath();
      c.moveTo(x + dx, y + 2);
      c.quadraticCurveTo(x + dx - 4, y - 8, x + dx + 2, y - 14);
      c.lineWidth = 3.4; c.strokeStyle = rgba(P.outline); c.stroke();
      c.lineWidth = 2; c.strokeStyle = rgba(P.leaf); c.stroke();
    }
  }
  if (e.burn > 0) blob(c, x, y - size * 0.4, size * 0.4, size * 0.5, P.fire, 0.35);
}

export { TILE, TILT };
