/**
 * Kindlekeep's Wild lands: computer villages to raid, laid out from a seed.
 *
 * No DOM, nothing random but the seed: the same village (slot, power, seed)
 * is the same camp on every device and in the tests. The server never runs
 * this; it checks the camp a raid is fought on against the same rules
 * (game_wild_rules, BALANCE.wild): how many of each building for the
 * village's power, their level, their size, inside the plot, no overlaps.
 *
 * Six villages: a Bandit camp, a Skeleton outpost, a Raider fort, a Bone keep
 * and a Dark citadel, each beaten a rank at a time (II, III…), and a Warlord's
 * stronghold that changes every week. The higher the tier, the smarter the
 * camp: a scatter of tents behind broken palisades; a ring of walls with gaps;
 * a full ring with traps on the way in; a keep inside a keep; a citadel cut
 * into compartments with the gold outside as bait and traps everywhere.
 */

import { BALANCE } from './keep-balance.js?v=110';
import { mulberry32 } from './keep-sim.js?v=110';

/** Sizes and top levels (mirrors game_building_types; the server checks with its own). */
const SIZE = { townhall: [4, 4], wall: [1, 1], trap: [1, 1], bombtrap: [1, 1] };
const TOP = { watchtower: 3, crossbow: 3, magetower: 3, trap: 3, bombtrap: 3, tarpit: 3 };
export const sizeOf = (type) => SIZE[type] ?? [2, 2];
export const topLevel = (type) => TOP[type] ?? 5;

const DEFENCES = ['archer', 'cannon', 'watchtower', 'crossbow', 'magetower', 'guardpost', 'tarpit'];
const ECONOMY = ['goldmine', 'vault', 'house'];
const TRAPS = ['trap', 'bombtrap'];
const STYLES = ['camp', 'ring', 'fort', 'keep', 'citadel'];

/** The six villages, in order of difficulty. */
export const WILD_SLOTS = ['bandit', 'skeleton', 'raider', 'bone', 'citadel', 'warlord'];

/** A slot's tier (the warlord's own rules for 'warlord'). */
export function tierOf(slot, W = BALANCE.wild) {
  return slot === 'warlord' ? W.warlord : W.tiers.find((t) => t.key === slot) ?? null;
}

/** I, II, III … */
export function roman(n) {
  let v = Math.max(1, Math.floor(n));
  let out = '';
  for (const [k, s] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
    while (v >= k) { out += s; v -= k; }
  }
  return out;
}

/** The Warlord of the week starting `week` ('YYYY-MM-DD', a Monday): who holds the stronghold, and the boss kept home. */
export function warlordOf(week, W = BALANCE.wild) {
  const days = Math.round(Date.parse(`${week}T00:00:00Z`) / 86400000);
  const lords = W.warlord.lords;
  return lords[((Math.floor(days / 7) % lords.length) + lords.length) % lords.length];
}

/** "Bandit camp III", or the Warlord's stronghold. */
export function wildName(slot, rank = 1, week = null, W = BALANCE.wild) {
  if (slot === 'warlord') return week ? warlordOf(week, W).name : 'The Warlord';
  const t = tierOf(slot, W);
  return rank > 1 ? `${t.name} ${roman(rank)}` : t.name;
}

/** A village's power: the attacker's town hall and trophies, the tier, and how often it's been beaten. */
export function wildPower({ th = 1, trophies = 0, slot, rank = 1 }, W = BALANCE.wild) {
  const P = W.power;
  const t = tierOf(slot, W);
  return Math.max(P.min, P.perTownHall * th + Math.floor(trophies / P.trophiesPerPoint) + t.offset + P.perRank * (Math.max(1, rank) - 1));
}

/**
 * What a village of this power holds: the level of its buildings, how many
 * of each type (walls for a camp), guards a post and what kind, and a boss.
 * Exactly game__wild_spec on the server.
 */
export function wildSpec(slot, power, W = BALANCE.wild, week = null) {
  const t = tierOf(slot, W);
  const level = Math.max(1, Math.min(5, Math.floor(power / W.levelEvery) + t.levelBonus));
  const n = ([base, per, most]) => Math.min(most, base + Math.floor((per * power) / 10));
  const counts = {};
  for (const [type, c] of Object.entries(t.counts)) { const k = n(c); if (k > 0) counts[type] = k; }
  return {
    level,
    levelOf: (type) => Math.min(level, topLevel(type)),
    counts,
    walls: t.style === 'camp' ? n(t.walls) : null,
    guardsPerPost: n(t.guardsPerPost),
    guards: t.guards,
    hero: slot === 'warlord' && week ? { hero: warlordOf(week, W).boss, level: W.warlord.bossLevel } : null,
  };
}

/* ------------------------------------------------------------- layout -- */

// Sixteen directions round the compass (no trigonometry: the same camp on every engine).
const DIRS = [[1, 0], [0.92, 0.38], [0.71, 0.71], [0.38, 0.92], [0, 1], [-0.38, 0.92], [-0.71, 0.71], [-0.92, 0.38],
  [-1, 0], [-0.92, -0.38], [-0.71, -0.71], [-0.38, -0.92], [0, -1], [0.38, -0.92], [0.71, -0.71], [0.92, -0.38]];
// Offsets out from a point, nearest first: the search for a free spot.
const SPIRAL = (() => {
  const out = [];
  for (let dx = -31; dx <= 31; dx += 1) for (let dy = -31; dy <= 31; dy += 1) out.push([dx, dy]);
  return out.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]) || a[0] - b[0] || a[1] - b[1]);
})();

/**
 * The camp: { layout, defenders } as a raid's snapshot has them. layout:
 * [{ id, type, level, x, y, w, h, stock }] in plot tiles (ids like
 * 'archer:2'); defenders: guards [{ id, kind, post }] and, at the Warlord's,
 * its boss [{ id: 'hero', hero, level }].
 *
 * village: { slot, power, seed, week }.
 */
export function wildLayout(village, W = BALANCE.wild) {
  const { slot, power, seed } = village;
  const tier = tierOf(slot, W);
  const spec = wildSpec(slot, power, W, village.week ?? null);
  const style = STYLES.indexOf(tier.style);
  const rnd = mulberry32((seed >>> 0) || 1);
  const pick = (list) => list[Math.floor(rnd() * list.length) % list.length];
  const N = BALANCE.land.grid;
  const C = N / 2;
  // 0 free; 1 a building; 2 a wall; 3 a trap; 4 next to a building (kept clear, so troops can walk between)
  const occ = new Uint8Array(N * N);
  const at = (x, y) => occ[y * N + x];
  const layout = [];
  const counter = {};

  function add(type, x, y) {
    const [w, h] = sizeOf(type);
    counter[type] = (counter[type] ?? -1) + 1;
    layout.push({ id: `${type}:${counter[type]}`, type, level: spec.levelOf(type), x, y, w, h, stock: 0 });
    const v = type === 'wall' ? 2 : TRAPS.includes(type) ? 3 : 1;
    for (let i = x; i < x + w; i += 1) for (let j = y; j < y + h; j += 1) occ[j * N + i] = v;
    if (v === 1) {
      for (let i = x - 1; i <= x + w; i += 1) {
        for (let j = y - 1; j <= y + h; j += 1) {
          if (i >= 0 && j >= 0 && i < N && j < N && occ[j * N + i] === 0) occ[j * N + i] = 4;
        }
      }
    }
  }
  function fits(type, x, y) {
    const [w, h] = sizeOf(type);
    if (x < 1 || y < 1 || x + w > N - 1 || y + h > N - 1) return false;
    for (let i = x; i < x + w; i += 1) {
      for (let j = y; j < y + h; j += 1) {
        const o = at(i, j);
        // a building needs clear ground round it; a wall or a trap may stand next to one
        if (type === 'wall' || TRAPS.includes(type) ? o !== 0 && o !== 4 : o !== 0) return false;
      }
    }
    return true;
  }
  /** Puts it on the free spot nearest (tx, ty) (its middle there); false if there's no room at all. */
  function near(type, tx, ty) {
    const [w, h] = sizeOf(type);
    const x0 = Math.round(tx - w / 2);
    const y0 = Math.round(ty - h / 2);
    for (const [dx, dy] of SPIRAL) {
      if (fits(type, x0 + dx, y0 + dy)) { add(type, x0 + dx, y0 + dy); return true; }
    }
    return false;
  }
  const wall = (x, y) => { if (x >= 1 && y >= 1 && x < N - 1 && y < N - 1 && fits('wall', x, y)) add('wall', x, y); };
  const ring = (x0, y0, x1, y1, gaps = 0) => {
    const tiles = [];
    for (let x = x0; x <= x1; x += 1) tiles.push([x, y0], [x, y1]);
    for (let y = y0 + 1; y < y1; y += 1) tiles.push([x0, y], [x1, y]);
    const skip = new Set();
    for (let g = 0; g < gaps; g += 1) {
      // a breach: two tiles side by side, somewhere along the ring
      const k = Math.floor(rnd() * tiles.length);
      skip.add(k); skip.add((k + 2) % tiles.length);
    }
    tiles.forEach(([x, y], k) => { if (!skip.has(k)) wall(x, y); });
  };

  // the town hall in the middle
  add('townhall', C - 2, C - 2);
  // a keep inside the keep: walls right round the town hall
  if (style >= 3) ring(C - 3, C - 3, C + 2, C + 2);

  // the defences round it, one type after another so they cover each other
  const defs = [];
  const lists = DEFENCES.map((type) => Array.from({ length: spec.counts[type] ?? 0 }, () => type));
  while (lists.some((l) => l.length)) for (const l of lists) if (l.length) defs.push(l.pop());
  const rot = Math.floor(rnd() * 16);
  const R0 = style === 0 ? 4.5 : style >= 3 ? 6 : 4.8;
  defs.forEach((type, i) => {
    const ringNo = Math.floor(i / 8);
    const d = DIRS[(rot + Math.floor((i % 8) * 2 + ringNo)) % 16];
    const r = R0 + ringNo * 2.6 + (style === 0 ? rnd() * 3.5 : rnd() * 0.8);
    near(type, C + d[0] * r, C + d[1] * r);
  });

  // the ring of walls round the core (all but a camp)
  let box = null;
  if (style >= 1) {
    box = { x0: N, y0: N, x1: 0, y1: 0 };
    for (const b of layout) {
      if (b.type === 'wall') continue;
      box.x0 = Math.min(box.x0, b.x); box.y0 = Math.min(box.y0, b.y);
      box.x1 = Math.max(box.x1, b.x + b.w - 1); box.y1 = Math.max(box.y1, b.y + b.h - 1);
    }
    box = { x0: Math.max(1, box.x0 - 2), y0: Math.max(1, box.y0 - 2), x1: Math.min(N - 2, box.x1 + 2), y1: Math.min(N - 2, box.y1 + 2) };
    // the outpost's walls have breaches; the rest are whole
    ring(box.x0, box.y0, box.x1, box.y1, style === 1 ? 2 : 0);
    // the citadel: walls from the inner keep out to the ring, four compartments
    if (style >= 4) {
      for (let y = box.y0 + 1; y < C - 3; y += 1) wall(C - 1, y);
      for (let y = C + 3; y < box.y1; y += 1) wall(C, y);
      for (let x = box.x0 + 1; x < C - 3; x += 1) wall(x, C);
      for (let x = C + 3; x < box.x1; x += 1) wall(x, C - 1);
    }
  }

  // the gold and the huts: outside the walls (bait), or scattered round a camp
  const eco = [];
  for (const type of ECONOMY) for (let k = 0; k < (spec.counts[type] ?? 0); k += 1) eco.push(type);
  const outR = box ? Math.max(box.x1 - box.x0, box.y1 - box.y0) / 2 + 2.6 : 8.5;
  eco.forEach((type, i) => {
    const d = DIRS[(rot + 8 + i * 3) % 16];
    const r = outR + (style === 0 ? rnd() * 3 : rnd() * 1.2);
    near(type, C + d[0] * r, C + d[1] * r);
  });

  // a camp's walls: short broken palisades round it
  if (style === 0) {
    let left = spec.walls ?? 0;
    for (let tries = 0; left > 0 && tries < 400; tries += 1) {
      const d = pick(DIRS);
      const r = 6 + rnd() * 3;
      const x = Math.round(C + d[0] * r);
      const y = Math.round(C + d[1] * r);
      const along = Math.abs(d[0]) > Math.abs(d[1]) ? [0, 1] : [1, 0];
      const len = Math.min(left, 3 + Math.floor(rnd() * 3));
      for (let k = 0; k < len && left > 0; k += 1) {
        const wx = x + along[0] * (k - 1); const wy = y + along[1] * (k - 1);
        if (wx >= 1 && wy >= 1 && wx < N - 1 && wy < N - 1 && fits('wall', wx, wy)) { add('wall', wx, wy); left -= 1; }
      }
    }
    for (let tries = 0; left > 0 && tries < SPIRAL.length; tries += 1) {
      const [dx, dy] = SPIRAL[tries];
      if (Math.abs(dx) + Math.abs(dy) < 6) continue;
      if (fits('wall', C + dx, C + dy)) { add('wall', C + dx, C + dy); left -= 1; }
    }
  }

  // traps on the ways in: just outside the walls, and between them and the core
  for (const type of TRAPS) {
    for (let k = 0; k < (spec.counts[type] ?? 0); k += 1) {
      let done = false;
      for (let tries = 0; tries < 60 && !done; tries += 1) {
        const d = pick(DIRS);
        const half = box ? Math.max(box.x1 - box.x0, box.y1 - box.y0) / 2 : 6;
        const r = rnd() < 0.5 ? half + 1.5 + rnd() : half - 1.5 - rnd() * 1.5;
        const x = Math.round(C + d[0] * r); const y = Math.round(C + d[1] * r);
        if (fits(type, x, y)) { add(type, x, y); done = true; }
      }
      if (!done) near(type, C + 9, C + 9);
    }
  }

  // the guards: each post holds its share, of the tier's kinds
  const kinds = Object.entries(spec.guards).flatMap(([k, n]) => Array.from({ length: n }, () => k));
  const defenders = [];
  let g = 0;
  for (const post of layout.filter((b) => b.type === 'guardpost')) {
    for (let k = 0; k < spec.guardsPerPost; k += 1) defenders.push({ id: `guard:${(g += 1)}`, kind: pick(kinds), post: post.id });
  }
  if (spec.hero) defenders.push({ id: 'hero', hero: spec.hero.hero, level: spec.hero.level });
  return { layout, defenders, spec };
}

/** The difficulty badge's words for a slot ("Easy" … "Brutal"). */
export function difficultyOf(slot, W = BALANCE.wild) {
  return tierOf(slot, W)?.difficulty ?? '';
}

/**
 * What a raid on this village pays at most (the server decides): gold at
 * 100% (before the day's cap), gems for beating it, XP for each hero by
 * stars, and the cards. For the village sheet.
 */
export function wildPayPreview(slot, power, W = BALANCE.wild) {
  const p = tierOf(slot, W).pay;
  return { gold: p.gold[0] + p.gold[1] * power, gems: p.gems, xp: [0, 1, 2, 3].map((s) => p.xp[0] + p.xp[1] * s), cards: p.cards };
}
