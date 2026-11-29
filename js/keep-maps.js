/**
 * The campaign's map geometry: where the roads run, what grows beside them,
 * and where towers can stand. Levels and their roads are keep-levels.js; the
 * numbers that make them hard are BALANCE.campaign.
 *
 * Every map is a 400 × 720 world, portrait like a phone: the Gloom comes in
 * at the top and marches to the keep at the bottom. Roads are a few points
 * each, smoothed into curves. Build spots aren't placed by hand: each map
 * picks the spots beside its road that cover the most of it, a fixed
 * distance off the road and never crowding each other, so a road can be
 * redrawn without re-placing anything.
 *
 * Pure data and geometry: no DOM, so the battle can be tested headless.
 */

export const MAP_W = 400;
export const MAP_H = 720;

// The levels themselves (roads, waves, biome) come from keep-levels.js;
// this file turns a level's roads into geometry the battle and the art use.

/* ============================================================ geometry == */

function smooth(points, steps = 8) {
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

/** A road as a polyline with distances along it, for "where is an enemy that has walked d pixels". */
function measured(points) {
  const pts = smooth(points);
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, length: cum[cum.length - 1] };
}

/** Where a path is after `d` pixels: position and the unit direction of travel. */
export function along(path, d) {
  const { pts, cum } = path;
  if (d <= 0) {
    const [ax, ay] = pts[0];
    const [bx, by] = pts[1];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    return { x: ax + ((bx - ax) / len) * d, y: ay + ((by - ay) / len) * d, dx: (bx - ax) / len, dy: (by - ay) / len };
  }
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid; else hi = mid;
  }
  const [ax, ay] = pts[lo];
  const [bx, by] = pts[hi];
  const seg = cum[hi] - cum[lo] || 1;
  const k = Math.min(1, (d - cum[lo]) / seg);
  return { x: ax + (bx - ax) * k, y: ay + (by - ay) * k, dx: (bx - ax) / seg, dy: (by - ay) / seg };
}

export function distToPolyline(x, y, pts) {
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

function seeded(seed) {
  let s = seed % 2147483647 || 1;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

// The last few maps worked out, newest last. Bounded: one per level played
// (and one per thumbnail) was a cache that only ever grew.
const prepared = new Map();
const PREPARED_MAX = 4;

// What grows in each biome, and how thickly.
const FLORA = {
  valley: { trees: [['oak', 0.6], ['pine', 0.28], ['autumn', 0.12]], density: 52, flowers: true },
  canyon: { trees: [['cactus', 0.6], ['deadtree', 0.4]], density: 26, flowers: false, mesas: 5 },
  frost: { trees: [['snowpine', 0.85], ['deadtree', 0.15]], density: 56, flowers: false, drifts: 14 },
  swamp: { trees: [['willow', 0.6], ['deadtree', 0.2], ['pine', 0.2]], density: 60, flowers: true, pools: 7 },
  volcano: { trees: [['deadtree', 0.7], ['pine', 0.3]], density: 30, flowers: false, cracks: 14 },
};

function chooseTree(rnd, table) {
  let r = rnd();
  for (const [kind, w] of table) { r -= w; if (r <= 0) return kind; }
  return table[0][0];
}

/**
 * Everything a level's map needs at run time, worked out once: measured
 * paths, build spots, the hero's starting point, the gate, and the scenery.
 * spec: from keep-levels.js (roads, river, biome, spots, mapKey).
 */
export function prepareLevelMap(spec) {
  const cacheKey = `${spec.mapKey}:${spec.spots}`;
  if (prepared.has(cacheKey)) {
    const hit = prepared.get(cacheKey);
    prepared.delete(cacheKey);   // move to the newest end
    prepared.set(cacheKey, hit);
    return hit;
  }
  const paths = spec.roads.map(measured);
  const river = spec.river ? smooth(spec.river) : null;
  const samples = [];
  for (const p of paths) for (let d = 0; d < p.length; d += 8) samples.push(along(p, d));
  const distRoad = (x, y) => Math.min(...paths.map((p) => distToPolyline(x, y, p.pts)));

  // Build spots: beside the road, covering as much of it as possible.
  const candidates = [];
  for (let y = 70; y <= 640; y += 8) {
    for (let x = 34; x <= MAP_W - 34; x += 8) {
      const d = distRoad(x, y);
      if (d < 50 || d > 72) continue;
      if (river && distToPolyline(x, y, river) < 42) continue;
      if (y > 600 && Math.abs(x - 200) < 70) continue;   // the keep's doorstep
      let score = 0;
      for (const s of samples) {
        const dd = Math.hypot(s.x - x, (s.y - y) / 0.8);
        if (dd < 125) score += 1 - dd / 160;
      }
      candidates.push({ x, y, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);
  const spots = [];
  for (const c of candidates) {
    if (spots.length >= spec.spots) break;
    if (spots.some((s) => Math.hypot(s.x - c.x, s.y - c.y) < 74)) continue;
    spots.push({ x: c.x, y: c.y });
  }
  spots.sort((a, b) => a.y - b.y || a.x - b.x);

  // The hero waits a little way up the road from the keep.
  const main = paths[0];
  const stand = along(main, main.length * 0.62);
  const heroStart = { x: stand.x - stand.dy * 30, y: stand.y + stand.dx * 30 };

  // Scenery, from the map's own seed, kept off the road, the spots and the river.
  const flora = FLORA[spec.biome] ?? FLORA.valley;
  const rnd = seeded(spec.mapKey.split('').reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 2147483647, 7));
  const clear = (x, y, road = 40, spot = 38) => distRoad(x, y) > road
    && spots.every((s) => Math.hypot(s.x - x, s.y - y) > spot)
    && (!river || distToPolyline(x, y, river) > 34)
    && !(y > 620 && Math.abs(x - 200) < 90);
  const trees = [];
  for (let i = 0; i < flora.density * 3 && trees.length < flora.density; i += 1) {
    const x = -120 + rnd() * (MAP_W + 240);
    const y = -40 + rnd() * (MAP_H + 60);
    if (!clear(x, y, 44, 40)) continue;
    const edge = Math.min(x, MAP_W - x);
    if (edge > 40 && rnd() < 0.55) continue;
    trees.push({ x, y, kind: chooseTree(rnd, flora.trees), size: 0.7 + rnd() * 0.45, phase: rnd() * 6.28, variant: Math.floor(rnd() * 3) });
  }
  // Wide screens see past the map's sides: thinner forest out there.
  for (let i = 0; i < 160; i += 1) {
    const side = rnd() < 0.5 ? -1 : 1;
    const x = side < 0 ? -140 - rnd() * 520 : MAP_W + 140 + rnd() * 520;
    const y = -40 + rnd() * (MAP_H + 80);
    if (river && distToPolyline(x, y, river) < 40) continue;
    if (rnd() < 0.45 + (flora.density < 40 ? 0.3 : 0)) continue;
    trees.push({ x, y, kind: chooseTree(rnd, flora.trees), size: 0.7 + rnd() * 0.5, phase: rnd() * 6.28, variant: Math.floor(rnd() * 3) });
  }
  trees.sort((a, b) => a.y - b.y);
  const rocks = [];
  for (let i = 0; i < 60 && rocks.length < 22; i += 1) {
    const x = -60 + rnd() * (MAP_W + 120);
    const y = rnd() * MAP_H;
    if (!clear(x, y, 30, 32)) continue;
    rocks.push({ x, y, r: 3 + rnd() * (rnd() < 0.2 ? 10 : 5), seed: Math.floor(rnd() * 999) });
  }
  const flowers = [];
  if (flora.flowers) {
    for (let i = 0; i < 26; i += 1) {
      const cx = rnd() * MAP_W;
      const cy = rnd() * MAP_H;
      if (!clear(cx, cy, 30, 30)) continue;
      const color = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < 6; k += 1) flowers.push({ x: cx + (rnd() - 0.5) * 34, y: cy + (rnd() - 0.5) * 20, color, r: 1.3 + rnd() });
    }
  }
  const patches = (n, kind, size) => {
    const out = [];
    for (let i = 0; i < n * 6 && out.length < n; i += 1) {
      const x = -40 + rnd() * (MAP_W + 80);
      const y = rnd() * MAP_H;
      if (!clear(x, y, 34 + size, 34 + size * 0.6)) continue;
      out.push({ x, y, kind, r: size * (0.6 + rnd() * 0.6), a: rnd() * Math.PI, len: 14 + rnd() * 22, seed: Math.floor(rnd() * 999) });
    }
    return out;
  };
  const cracks = flora.cracks ? patches(flora.cracks, 'crack', 6) : [];
  const pools = flora.pools ? patches(flora.pools, 'pool', 26) : [];
  const mesas = flora.mesas ? patches(flora.mesas, 'mesa', 22) : [];
  const drifts = flora.drifts ? patches(flora.drifts, 'drift', 20) : [];

  const out = {
    key: spec.mapKey, biome: spec.biome, paths, river, spots, heroStart, trees, rocks, flowers, cracks, pools, mesas, drifts,
    gate: { x: 200, y: 706 },
    // Where enemies count as through the gate.
    exitAt: paths.map((p) => p.length - 96),
  };
  prepared.set(cacheKey, out);
  while (prepared.size > PREPARED_MAX) prepared.delete(prepared.keys().next().value);
  return out;
}
