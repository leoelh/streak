/**
 * Kindlekeep's drawings, on canvas, from tokens.
 *
 * Characters are little chibi figures built from a few shared parts; the
 * Collection, the chest screen and (in round 2) the battlefield all draw
 * them through drawCharacter(). Buildings are drawn in a gently tilted
 * top-down view: the ground is squashed by TILT and each building is a stack
 * of rounded boxes with a lit top face, a shaded front face and a soft
 * shadow. Everything reads its colours from the --game-* tokens, so a theme
 * switch only needs a fresh palette.
 *
 * Shared, so it imports only keep-data.js.
 */

import { characterInfo, RARITIES } from './keep-data.js?v=51';

export const TILE = 32;      // world pixels per tile, across
export const TILT = 0.78;    // how much a tile is squashed going away from you
const TAU = Math.PI * 2;

/* --------------------------------------------------------------- palette -- */

const TOKENS = [
  'game-sky-top', 'game-sky-bottom', 'game-sun', 'game-cloud', 'game-grass', 'game-hill-near',
  'game-water-top', 'game-bubble', 'game-sand', 'game-sand-shade', 'game-kelp', 'game-kelp-dark',
  'game-rock', 'game-coral', 'game-fish-1', 'game-fish-2', 'game-fish-3', 'game-fish-4',
  'game-fish-5', 'game-gold', 'game-gold-deep', 'game-puffer', 'game-ink', 'game-white',
  'game-wood', 'game-wood-dark', 'game-string', 'game-steel', 'game-lawn', 'game-lawn-alt',
  'game-stone', 'game-stone-dark', 'game-skin', 'game-ray',
  'accent', 'info', 'positive', 'negative', 'warning',
  'rarity-common', 'rarity-rare', 'rarity-epic', 'rarity-legendary', 'surface', 'text',
];

function parseColor(value) {
  const v = String(value).trim();
  if (v.startsWith('#')) {
    const hex = v.length === 4 ? v.slice(1).split('').map((ch) => ch + ch).join('') : v.slice(1, 7);
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  }
  const nums = v.match(/[\d.]+/g);
  return nums ? nums.slice(0, 3).map(Number) : [128, 128, 128];
}

/** Every colour the drawings use, resolved for the current theme. */
export function readKeepPalette(root = document.documentElement) {
  const cs = getComputedStyle(root);
  const P = {};
  for (const token of TOKENS) {
    const name = token.replace(/^game-/, '').replace(/-(\w)/g, (_, ch) => ch.toUpperCase());
    P[name] = parseColor(cs.getPropertyValue(`--${token}`) || '#888888');
  }
  P.font = (cs.getPropertyValue('--font-display') || 'system-ui').trim();
  P.mono = (cs.getPropertyValue('--font-mono') || 'monospace').trim();
  return P;
}

export const rgba = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
export const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
/** Darker toward ink (amount > 0) or lighter toward white (amount < 0). */
const shade = (P, c, amount) => (amount >= 0 ? mix(c, P.ink, amount) : mix(c, P.white, -amount));

export function rarityColor(P, rarity) {
  return P[`rarity${rarity[0].toUpperCase()}${rarity.slice(1)}`] ?? P.rarityCommon;
}

/* ------------------------------------------------------------- shapes -- */

function rrect(c, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rad, y);
  c.arcTo(x + w, y, x + w, y + h, rad);
  c.arcTo(x + w, y + h, x, y + h, rad);
  c.arcTo(x, y + h, x, y, rad);
  c.arcTo(x, y, x + w, y, rad);
  c.closePath();
}

function circle(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, Math.max(0.1, r), 0, TAU);
  c.fill();
}

function ellipse(c, x, y, rx, ry, color, rot = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, TAU);
  c.fill();
}

function poly(c, points, color) {
  c.fillStyle = color;
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fill();
}

function line(c, x1, y1, x2, y2, color, width, cap = 'round') {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = cap;
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
}

/* ========================================================== characters == */

/**
 * The shared body: feet, legs, torso, head with a face. Coordinates are in
 * "u", a hundredth of the figure's height, with the feet at the origin.
 */
function chibi(c, u, P, { body, legs = P.ink, belt = null, skin = P.skin, headY = -66, headR = 21, bodyW = 34, bodyTop = -50 }) {
  // legs
  c.fillStyle = rgba(legs);
  rrect(c, -13 * u, -18 * u, 10 * u, 18 * u, 4 * u); c.fill();
  rrect(c, 3 * u, -18 * u, 10 * u, 18 * u, 4 * u); c.fill();
  // torso
  c.fillStyle = rgba(body);
  rrect(c, (-bodyW / 2) * u, bodyTop * u, bodyW * u, (-14 - bodyTop) * u, 10 * u); c.fill();
  c.fillStyle = rgba(P.white, 0.16);
  rrect(c, (-bodyW / 2 + 4) * u, (bodyTop + 3) * u, (bodyW / 2 - 4) * u, 10 * u, 5 * u); c.fill();
  if (belt) {
    c.fillStyle = rgba(belt);
    c.fillRect((-bodyW / 2) * u, -24 * u, bodyW * u, 5 * u);
  }
  // head
  circle(c, 0, headY * u, headR * u, rgba(skin));
  return { headY: headY * u, headR: headR * u };
}

function face(c, u, P, headY, { look = 3, eyes = P.ink } = {}) {
  ellipse(c, (look - 7) * u, headY + 2 * u, 2.6 * u, 3.4 * u, rgba(eyes));
  ellipse(c, (look + 7) * u, headY + 2 * u, 2.6 * u, 3.4 * u, rgba(eyes));
  circle(c, (look - 6) * u, headY + 0.6 * u, 0.9 * u, rgba(P.white, 0.9));
  circle(c, (look + 8) * u, headY + 0.6 * u, 0.9 * u, rgba(P.white, 0.9));
  ellipse(c, (look - 12) * u, headY + 9 * u, 4 * u, 2.4 * u, rgba(P.fish3, 0.35));
  ellipse(c, (look + 12) * u, headY + 9 * u, 4 * u, 2.4 * u, rgba(P.fish3, 0.35));
}

const DRAW = {
  knight(c, u, P) {
    // shield behind, sword in front
    const { headY } = chibi(c, u, P, { body: P.accent, belt: P.woodDark });
    // helmet
    c.fillStyle = rgba(P.steel);
    c.beginPath();
    c.arc(0, headY, 22 * u, Math.PI, 0);
    c.lineTo(22 * u, headY + 4 * u);
    c.lineTo(-22 * u, headY + 4 * u);
    c.fill();
    c.fillStyle = rgba(shade(P, P.steel, 0.25));
    c.fillRect(-22 * u, headY - 1 * u, 44 * u, 4 * u);
    face(c, u, P, headY + 3 * u);
    // plume
    ellipse(c, 2 * u, headY - 24 * u, 6 * u, 11 * u, rgba(P.accent), 0.3);
    // shield
    ellipse(c, -21 * u, -34 * u, 13 * u, 16 * u, rgba(P.info));
    c.strokeStyle = rgba(P.gold);
    c.lineWidth = 3 * u;
    c.beginPath(); c.ellipse(-21 * u, -34 * u, 13 * u, 16 * u, 0, 0, TAU); c.stroke();
    circle(c, -21 * u, -34 * u, 3.5 * u, rgba(P.gold));
    // sword
    line(c, 20 * u, -30 * u, 34 * u, -74 * u, rgba(P.steel), 5 * u);
    line(c, 14 * u, -33 * u, 27 * u, -27 * u, rgba(P.woodDark), 4 * u);
    circle(c, 19 * u, -28 * u, 4 * u, rgba(P.skin));
  },

  archer(c, u, P) {
    // quiver
    c.fillStyle = rgba(P.woodDark);
    rrect(c, 8 * u, -62 * u, 10 * u, 30 * u, 3 * u); c.fill();
    line(c, 11 * u, -64 * u, 9 * u, -72 * u, rgba(P.accent), 2.5 * u);
    line(c, 15 * u, -64 * u, 17 * u, -72 * u, rgba(P.accent), 2.5 * u);
    const { headY } = chibi(c, u, P, { body: P.kelp, belt: P.woodDark });
    // hood
    c.fillStyle = rgba(P.kelpDark);
    c.beginPath();
    c.arc(0, headY, 23 * u, Math.PI * 0.95, Math.PI * 2.05);
    c.quadraticCurveTo(10 * u, headY - 34 * u, -2 * u, headY - 30 * u);
    c.fill();
    face(c, u, P, headY + 3 * u);
    // bow
    c.strokeStyle = rgba(P.wood);
    c.lineWidth = 4 * u;
    c.beginPath();
    c.arc(-14 * u, -36 * u, 22 * u, Math.PI * 0.6, Math.PI * 1.4);
    c.stroke();
    line(c, -20.8 * u, -15 * u, -20.8 * u, -57 * u, rgba(P.string), 1.2 * u);
    circle(c, -22 * u, -36 * u, 4 * u, rgba(P.skin));
  },

  scout(c, u, P, { t = 0 } = {}) {
    const bob = Math.sin(t * 3) * 3 * u;
    c.save();
    c.translate(0, -18 * u + bob);
    // kite above
    poly(c, [[0, -100 * u], [40 * u, -66 * u], [0, -54 * u], [-40 * u, -66 * u]], rgba(P.fish5));
    poly(c, [[0, -100 * u], [40 * u, -66 * u], [0, -66 * u]], rgba(shade(P, P.fish5, -0.25)));
    line(c, 0, -100 * u, 0, -54 * u, rgba(P.white, 0.8), 1.5 * u);
    line(c, -40 * u, -66 * u, 40 * u, -66 * u, rgba(P.white, 0.8), 1.5 * u);
    line(c, -14 * u, -58 * u, -8 * u, -40 * u, rgba(P.string), 1.2 * u);
    line(c, 14 * u, -58 * u, 8 * u, -40 * u, rgba(P.string), 1.2 * u);
    c.scale(0.72, 0.72);
    const { headY } = chibi(c, u, P, { body: P.fish4, legs: shade(P, P.fish4, 0.45), headY: -60 });
    // goggles
    c.fillStyle = rgba(P.woodDark);
    c.fillRect(-21 * u, headY - 4 * u, 42 * u, 5 * u);
    face(c, u, P, headY + 4 * u);
    circle(c, -7 * u, headY - 2 * u, 6 * u, rgba(P.waterTop, 0.9));
    circle(c, 9 * u, headY - 2 * u, 6 * u, rgba(P.waterTop, 0.9));
    // scarf trailing
    poly(c, [[-14 * u, -50 * u], [-40 * u, -44 * u + bob], [-36 * u, -38 * u + bob], [-12 * u, -44 * u]], rgba(P.accent));
    c.restore();
  },

  rogue(c, u, P) {
    const { headY } = chibi(c, u, P, { body: shade(P, P.ink, -0.25), belt: P.fish2 });
    // hood + mask
    c.fillStyle = rgba(shade(P, P.ink, -0.12));
    c.beginPath();
    c.arc(0, headY, 23 * u, Math.PI * 0.9, Math.PI * 2.1);
    c.quadraticCurveTo(0, headY - 38 * u, -4 * u, headY - 28 * u);
    c.fill();
    face(c, u, P, headY + 1 * u);
    c.fillStyle = rgba(shade(P, P.ink, -0.12));
    c.fillRect(-20 * u, headY + 7 * u, 40 * u, 10 * u);
    // daggers
    line(c, -22 * u, -32 * u, -36 * u, -56 * u, rgba(P.steel), 4 * u);
    line(c, 22 * u, -32 * u, 36 * u, -56 * u, rgba(P.steel), 4 * u);
    circle(c, -21 * u, -30 * u, 4 * u, rgba(P.skin));
    circle(c, 21 * u, -30 * u, 4 * u, rgba(P.skin));
  },

  bomber(c, u, P, { t = 0 } = {}) {
    const { headY } = chibi(c, u, P, { body: P.fish1, belt: P.woodDark, bodyW: 40 });
    // goggles on forehead
    c.fillStyle = rgba(P.woodDark);
    c.fillRect(-21 * u, headY - 10 * u, 42 * u, 5 * u);
    circle(c, -8 * u, headY - 8 * u, 6 * u, rgba(P.steel));
    circle(c, 8 * u, headY - 8 * u, 6 * u, rgba(P.steel));
    circle(c, -8 * u, headY - 8 * u, 4 * u, rgba(P.waterTop));
    circle(c, 8 * u, headY - 8 * u, 4 * u, rgba(P.waterTop));
    face(c, u, P, headY + 5 * u);
    // the bomb
    circle(c, 22 * u, -30 * u, 15 * u, rgba(P.ink));
    circle(c, 17 * u, -35 * u, 4 * u, rgba(P.white, 0.35));
    line(c, 30 * u, -42 * u, 36 * u, -52 * u, rgba(P.woodDark), 3 * u);
    const spark = 1 + Math.sin(t * 20) * 0.25;
    circle(c, 37 * u, -54 * u, 5 * u * spark, rgba(P.gold));
    circle(c, 37 * u, -54 * u, 2.5 * u * spark, rgba(P.white));
  },

  healer(c, u, P, { t = 0 } = {}) {
    // soft light
    const glow = c.createRadialGradient(22 * u, -60 * u, 2 * u, 22 * u, -60 * u, 38 * u);
    glow.addColorStop(0, rgba(P.gold, 0.55));
    glow.addColorStop(1, rgba(P.gold, 0));
    c.fillStyle = glow;
    c.fillRect(-16 * u, -98 * u, 76 * u, 76 * u);
    // robe (wider, to the ground)
    c.fillStyle = rgba(P.white);
    c.beginPath();
    c.moveTo(-16 * u, -50 * u);
    c.lineTo(16 * u, -50 * u);
    c.lineTo(24 * u, 0);
    c.lineTo(-24 * u, 0);
    c.closePath();
    c.fill();
    c.fillStyle = rgba(P.info);
    c.fillRect(-3 * u, -50 * u, 6 * u, 50 * u);
    const headY = -66 * u;
    circle(c, 0, headY, 21 * u, rgba(P.skin));
    // hair
    c.fillStyle = rgba(P.woodDark);
    c.beginPath();
    c.arc(0, headY - 2 * u, 22 * u, Math.PI, 0);
    c.fill();
    ellipse(c, -18 * u, headY + 8 * u, 6 * u, 12 * u, rgba(P.woodDark));
    face(c, u, P, headY + 4 * u);
    // lantern
    line(c, 14 * u, -36 * u, 22 * u, -50 * u, rgba(P.skin), 5 * u);
    line(c, 22 * u, -50 * u, 22 * u, -54 * u, rgba(P.woodDark), 2 * u);
    c.fillStyle = rgba(P.gold);
    rrect(c, 15 * u, -70 * u, 14 * u, 17 * u, 4 * u); c.fill();
    circle(c, 22 * u, -61 * u, 4 * u * (1 + Math.sin(t * 4) * 0.12), rgba(P.white));
  },

  giant(c, u, P) {
    const stone = mix(P.rock, P.stone, 0.4);
    // big legs
    c.fillStyle = rgba(shade(P, stone, 0.25));
    rrect(c, -22 * u, -22 * u, 18 * u, 22 * u, 6 * u); c.fill();
    rrect(c, 4 * u, -22 * u, 18 * u, 22 * u, 6 * u); c.fill();
    // torso
    c.fillStyle = rgba(stone);
    rrect(c, -32 * u, -70 * u, 64 * u, 52 * u, 18 * u); c.fill();
    c.fillStyle = rgba(P.white, 0.14);
    rrect(c, -26 * u, -66 * u, 26 * u, 14 * u, 7 * u); c.fill();
    line(c, -30 * u, -34 * u, 30 * u, -34 * u, rgba(P.wood), 5 * u);
    // fists
    circle(c, -36 * u, -34 * u, 12 * u, rgba(shade(P, stone, 0.12)));
    circle(c, 36 * u, -34 * u, 12 * u, rgba(shade(P, stone, 0.12)));
    // small head
    circle(c, 0, -78 * u, 15 * u, rgba(P.skin));
    c.fillStyle = rgba(P.woodDark);
    c.beginPath(); c.arc(0, -80 * u, 15 * u, Math.PI, 0); c.fill();
    face(c, u * 0.75, P, -78 * u, { look: 2 });
  },

  wizard(c, u, P, { t = 0 } = {}) {
    // staff
    line(c, 22 * u, 0, 24 * u, -78 * u, rgba(P.wood), 4 * u);
    const pulse = 1 + Math.sin(t * 3) * 0.12;
    const orb = c.createRadialGradient(24 * u, -84 * u, 1, 24 * u, -84 * u, 14 * u * pulse);
    orb.addColorStop(0, rgba(P.white));
    orb.addColorStop(0.4, rgba(P.info, 0.9));
    orb.addColorStop(1, rgba(P.info, 0));
    c.fillStyle = orb;
    c.fillRect(8 * u, -100 * u, 32 * u, 32 * u);
    // robe
    c.fillStyle = rgba(P.fish2);
    c.beginPath();
    c.moveTo(-15 * u, -50 * u); c.lineTo(15 * u, -50 * u); c.lineTo(22 * u, 0); c.lineTo(-22 * u, 0);
    c.closePath(); c.fill();
    for (const [x, y] of [[-10, -30], [8, -18], [-4, -10], [10, -40]]) circle(c, x * u, y * u, 1.8 * u, rgba(P.gold));
    const headY = -64 * u;
    circle(c, 0, headY, 20 * u, rgba(P.skin));
    // beard
    poly(c, [[-14 * u, headY + 6 * u], [14 * u, headY + 6 * u], [0, headY + 30 * u]], rgba(P.white));
    face(c, u, P, headY);
    // hat
    poly(c, [[-26 * u, headY - 8 * u], [26 * u, headY - 8 * u], [6 * u, headY - 56 * u]], rgba(shade(P, P.fish2, 0.2)));
    c.fillStyle = rgba(P.gold);
    c.fillRect(-22 * u, headY - 12 * u, 44 * u, 5 * u);
    circle(c, 22 * u, -50 * u, 4.5 * u, rgba(P.skin));
  },

  ram(c, u, P) {
    // wheels
    for (const x of [-22, 22]) {
      circle(c, x * u, -10 * u, 11 * u, rgba(P.ink));
      circle(c, x * u, -10 * u, 4 * u, rgba(P.steel));
    }
    // log body
    c.fillStyle = rgba(P.wood);
    rrect(c, -40 * u, -40 * u, 70 * u, 26 * u, 12 * u); c.fill();
    c.fillStyle = rgba(P.white, 0.15);
    rrect(c, -36 * u, -37 * u, 60 * u, 7 * u, 4 * u); c.fill();
    for (const x of [-26, 8]) {
      c.fillStyle = rgba(P.steel);
      c.fillRect(x * u, -42 * u, 6 * u, 30 * u);
    }
    // ram head
    circle(c, 36 * u, -30 * u, 15 * u, rgba(shade(P, P.wood, 0.25)));
    c.strokeStyle = rgba(P.goldDeep);
    c.lineWidth = 6 * u;
    c.beginPath();
    c.arc(34 * u, -42 * u, 10 * u, Math.PI * 0.9, Math.PI * 2.2);
    c.stroke();
    circle(c, 42 * u, -32 * u, 2.5 * u, rgba(P.ink));
  },

  golem(c, u, P, { t = 0 } = {}) {
    const rock = mix(P.rock, P.kelpDark, 0.25);
    c.fillStyle = rgba(shade(P, rock, 0.2));
    rrect(c, -26 * u, -24 * u, 20 * u, 24 * u, 8 * u); c.fill();
    rrect(c, 6 * u, -24 * u, 20 * u, 24 * u, 8 * u); c.fill();
    // the hill
    c.fillStyle = rgba(rock);
    c.beginPath();
    c.ellipse(0, -52 * u, 40 * u, 38 * u, 0, 0, TAU);
    c.fill();
    // moss
    c.fillStyle = rgba(P.kelp);
    c.beginPath();
    c.ellipse(-6 * u, -84 * u, 30 * u, 12 * u, -0.2, 0, TAU);
    c.fill();
    ellipse(c, 22 * u, -60 * u, 10 * u, 6 * u, rgba(P.kelp), 0.6);
    ellipse(c, -26 * u, -48 * u, 8 * u, 5 * u, rgba(P.kelpDark), -0.4);
    for (const [x, y] of [[-20, -92], [4, -95], [18, -88]]) circle(c, x * u, y * u, 3 * u, rgba(P.fish3));
    // glowing eyes
    const glow = 0.75 + Math.sin(t * 2) * 0.25;
    ellipse(c, -11 * u, -58 * u, 5 * u, 4 * u, rgba(P.gold, glow));
    ellipse(c, 11 * u, -58 * u, 5 * u, 4 * u, rgba(P.gold, glow));
    // arms
    ellipse(c, -42 * u, -40 * u, 11 * u, 16 * u, rgba(shade(P, rock, 0.1)), 0.3);
    ellipse(c, 42 * u, -40 * u, 11 * u, 16 * u, rgba(shade(P, rock, 0.1)), -0.3);
  },
};

/**
 * Draws a character standing on (cx, cy), `size` pixels tall.
 * silhouette: one flat shape (for characters still to find).
 */
export function drawCharacter(c, key, cx, cy, size, P, { t = 0, silhouette = false, shadow = true } = {}) {
  const fn = DRAW[key];
  if (!fn) return;
  const u = size / 100;
  c.save();
  c.translate(cx, cy);
  if (shadow) ellipse(c, 0, 0, 26 * u, 6 * u, rgba(P.ink, 0.22));
  fn(c, u, P, { t });
  c.restore();
  if (silhouette) {
    c.save();
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = rgba(P.ink, 0.88);
    c.fillRect(cx - size, cy - size * 1.2, size * 2, size * 1.4);
    c.restore();
  }
}

/**
 * A sharp <canvas> holding one character portrait, for the card screens.
 * The backing store follows devicePixelRatio, the CSS size stays `px`.
 */
export function characterCanvas(key, px, P, { silhouette = false, className = '' } = {}) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(px * dpr);
  canvas.height = Math.round(px * dpr);
  canvas.style.width = `${px}px`;
  canvas.style.height = `${px}px`;
  if (className) canvas.className = className;
  canvas.setAttribute('aria-hidden', 'true');
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  const info = characterInfo(key);
  const tall = key === 'giant' || key === 'golem' ? 0.7 : 0.74;
  drawCharacter(c, key, px / 2, px * 0.9, px * tall, P, { silhouette, t: 0.6 });
  if (info && silhouette) canvas.dataset.rarity = info.rarity;
  return canvas;
}

export { RARITIES };

/* =========================================================== buildings == */

const shadowCache = new Map();

/** A soft shadow, blurred once and reused: drawImage is cheap, shadowBlur isn't. */
function shadowSprite(w, d, P) {
  const key = `${Math.round(w)}x${Math.round(d)}:${P.ink.join(',')}`;
  if (shadowCache.has(key)) return shadowCache.get(key);
  const pad = 18;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((w + pad * 2) * scale);
  canvas.height = Math.ceil((d + pad * 2) * scale);
  const c = canvas.getContext('2d');
  c.scale(scale, scale);
  c.shadowColor = rgba(P.ink, 0.38);
  c.shadowBlur = 9 * scale;
  c.shadowOffsetX = 10000;
  c.fillStyle = '#000';
  rrect(c, pad - 10000, pad, w, d, 8);
  c.fill();
  const sprite = { canvas, pad, scale };
  shadowCache.set(key, sprite);
  return sprite;
}

function softShadow(c, x, y, w, d, P, lift = 0) {
  const s = shadowSprite(w, d, P);
  c.drawImage(s.canvas, x - s.pad + 5 + lift, y - s.pad + 7 + lift, s.canvas.width / s.scale, s.canvas.height / s.scale);
}

/**
 * A rounded box standing on the ground rect (x, y, w, d), `h` tall: the
 * front face in the shade colour, the top face lit, and a faint highlight
 * along the top's front edge where the light catches it.
 */
function box(c, x, y, w, d, h, top, side, r = 5) {
  c.fillStyle = side;
  rrect(c, x, y - h + d * 0.5, w, h + d * 0.5, r);
  c.fill();
  c.fillStyle = top;
  rrect(c, x, y - h, w, d, r);
  c.fill();
}

/** Ground rect of a building in world pixels. */
export function footprint(b, def) {
  return { x: b.x * TILE, y: b.y * TILE * TILT, w: def.width * TILE, d: def.height * TILE * TILT };
}

/** How tall each building stands, for hit testing and labels. */
export const HEIGHTS = {
  townhall: 92, goldmine: 26, vault: 30, archer: 74, cannon: 30, magetower: 92, wall: 16, trap: 2, site: 18,
};

function townhall(c, f, P, level, o) {
  const { x, y, w, d } = f;
  const stone = P.stone;
  box(c, x + 4, y + 4, w - 8, d - 8, 8, rgba(stone), rgba(shade(P, stone, 0.28)), 9);

  // Corner turrets from level 2: the back two behind the hall, the front two in front.
  const turrets = level >= 2 ? [[x + 6, y + 2], [x + w - 28, y + 2], [x + 6, y + d - 24], [x + w - 28, y + d - 24]] : [];
  const turret = ([tx, ty]) => {
    box(c, tx, ty - 6, 22, 18, 30, rgba(shade(P, stone, -0.12)), rgba(shade(P, stone, 0.22)), 6);
    poly(c, [[tx - 2, ty - 27], [tx + 24, ty - 27], [tx + 11, ty - 60]], rgba(level >= 4 ? P.info : P.accent));
  };
  turrets.slice(0, 2).forEach(turret);

  // The hall: cream walls; the front face carries the door, windows and banners.
  const hx = x + 22;
  const hw = w - 44;
  const hd = d - 40;
  const hy = y + 18;
  const H = 34;
  const wall = mix(P.sand, P.white, 0.6);
  box(c, hx, hy, hw, hd, H, rgba(wall), rgba(shade(P, wall, 0.14)), 5);
  const frontTop = hy - H + hd;
  const frontBottom = hy + hd;
  const midX = hx + hw / 2;
  c.fillStyle = rgba(P.woodDark);
  c.beginPath();
  c.moveTo(midX - 8, frontBottom);
  c.lineTo(midX - 8, frontBottom - 14);
  c.arc(midX, frontBottom - 14, 8, Math.PI, 0);
  c.lineTo(midX + 8, frontBottom);
  c.closePath();
  c.fill();
  for (const wx of [hx + 10, hx + hw - 20]) {
    c.fillStyle = rgba(P.waterTop, 0.85);
    rrect(c, wx, frontTop + 9, 10, 11, 3); c.fill();
    c.fillStyle = rgba(P.white, 0.6);
    c.fillRect(wx + 2, frontTop + 11, 3, 3);
  }
  for (let i = 0; i < level; i += 1) {
    const bx = hx + 4 + i * ((hw - 14) / Math.max(1, level - 1 || 1));
    const col = rgba(i % 2 ? P.info : P.accent);
    c.fillStyle = col;
    c.fillRect(bx, frontTop + 1, 6, 8);
    poly(c, [[bx, frontTop + 9], [bx + 6, frontTop + 9], [bx + 3, frontTop + 12]], col);
  }

  // A hipped roof: the back slope catches the light, the front slope is in shade,
  // the ends are darker still. Tile lines run along the front slope.
  const roof = level >= 5 ? P.gold : P.accent;
  const top = hy - H;
  const over = 5;
  const eaveFront = top + hd + 3;
  const eaveBack = top - 2;
  const ridgeY = top + hd * 0.42 - 18;
  const ridgeL = hx + hw * 0.28;
  const ridgeR = hx + hw * 0.72;
  poly(c, [[hx - over, eaveBack], [hx + hw + over, eaveBack], [ridgeR, ridgeY], [ridgeL, ridgeY]], rgba(shade(P, roof, -0.16)));
  poly(c, [[hx - over, eaveFront], [hx + hw + over, eaveFront], [ridgeR, ridgeY], [ridgeL, ridgeY]], rgba(roof));
  poly(c, [[hx - over, eaveBack], [ridgeL, ridgeY], [hx - over, eaveFront]], rgba(shade(P, roof, 0.1)));
  poly(c, [[hx + hw + over, eaveBack], [ridgeR, ridgeY], [hx + hw + over, eaveFront]], rgba(shade(P, roof, 0.22)));
  for (let i = 1; i <= 3; i += 1) {
    const t = i / 4;
    const ly = eaveFront + (ridgeY - eaveFront) * t;
    const lx1 = hx - over + (ridgeL - (hx - over)) * t;
    const lx2 = hx + hw + over + (ridgeR - (hx + hw + over)) * t;
    line(c, lx1, ly, lx2, ly, rgba(shade(P, roof, 0.22)), 1.2, 'butt');
  }
  line(c, ridgeL, ridgeY, ridgeR, ridgeY, rgba(P.white, 0.55), 2);
  if (level >= 4) line(c, hx - over, eaveFront, hx + hw + over, eaveFront, rgba(P.gold), 2.5);

  turrets.slice(2).forEach(turret);

  // The flag, in the owner's colour, from the middle of the ridge.
  line(c, midX, ridgeY, midX, ridgeY - 30, rgba(P.woodDark), 2.5);
  const wave = Math.sin(o.t * 4) * 3;
  c.fillStyle = o.flag ?? rgba(P.accent);
  c.beginPath();
  c.moveTo(midX + 1, ridgeY - 30);
  c.quadraticCurveTo(midX + 12, ridgeY - 32 + wave, midX + 22, ridgeY - 26 + wave * 0.6);
  c.quadraticCurveTo(midX + 12, ridgeY - 20 + wave, midX + 1, ridgeY - 18);
  c.closePath();
  c.fill();
}

function goldmine(c, f, P, level, o) {
  const { x, y, w, d } = f;
  box(c, x + 3, y + 3, w - 6, d - 6, 10, rgba(P.sand), rgba(P.sandShade), 10);
  // the shaft
  ellipse(c, x + w * 0.38, y - 10 + d * 0.5, 13, 9, rgba(P.ink, 0.85));
  line(c, x + w * 0.38 - 13, y - 10 + d * 0.5 + 6, x + w * 0.38 - 13, y - 30, rgba(P.wood), 4);
  line(c, x + w * 0.38 + 13, y - 10 + d * 0.5 + 6, x + w * 0.38 + 13, y - 30, rgba(P.wood), 4);
  line(c, x + w * 0.38 - 17, y - 30, x + w * 0.38 + 17, y - 30, rgba(P.woodDark), 5);
  // nuggets, more with the level
  for (let i = 0; i < 2 + level; i += 1) {
    circle(c, x + w * 0.72 + ((i % 3) - 1) * 6, y - 8 + d * 0.5 - Math.floor(i / 3) * 5, 4, rgba(i % 2 ? P.gold : P.goldDeep));
  }
  // cart
  c.fillStyle = rgba(P.steel);
  rrect(c, x + w * 0.6, y + d * 0.55, 16, 9, 2); c.fill();
  circle(c, x + w * 0.6 + 4, y + d * 0.55 + 10, 2.5, rgba(P.ink));
  circle(c, x + w * 0.6 + 12, y + d * 0.55 + 10, 2.5, rgba(P.ink));
  circle(c, x + w * 0.6 + 8, y + d * 0.55 - 1, 4, rgba(P.gold));
}

function vault(c, f, P, level) {
  const { x, y, w, d } = f;
  const steel = level >= 4 ? mix(P.steel, P.gold, 0.25) : P.steel;
  box(c, x + 5, y + 5, w - 10, d - 10, 26, rgba(steel), rgba(shade(P, steel, 0.3)), 8);
  const top = y + 5 - 26;
  for (let i = 0; i < Math.min(level, 3); i += 1) {
    c.fillStyle = rgba(P.gold);
    c.fillRect(x + 5, top + (d - 10) + 6 + i * 6, w - 10, 2.5);
  }
  circle(c, x + w / 2, top + (d - 10) / 2, 11, rgba(shade(P, steel, 0.35)));
  circle(c, x + w / 2, top + (d - 10) / 2, 7, rgba(P.gold));
  line(c, x + w / 2, top + (d - 10) / 2, x + w / 2 + 5, top + (d - 10) / 2 - 4, rgba(P.goldDeep), 2);
  for (const rx of [x + 10, x + w - 12]) circle(c, rx, top + (d - 10) + 4, 1.6, rgba(P.white, 0.6));
}

function archer(c, f, P, level, o) {
  const { x, y, w, d } = f;
  box(c, x + 4, y + 4, w - 8, d - 8, 8, rgba(P.stone), rgba(shade(P, P.stone, 0.28)), 8);
  const wood = level >= 3 ? mix(P.wood, P.stone, 0.45) : P.wood;
  box(c, x + 14, y + 10, w - 28, d - 20, 54, rgba(shade(P, wood, -0.1)), rgba(shade(P, wood, 0.22)), 4);
  // platform with crenellations
  const py = y + 6 - 58;
  box(c, x + 9, y + 6 - 54, w - 18, d - 12, 6, rgba(P.woodDark), rgba(shade(P, P.woodDark, 0.25)), 3);
  for (let i = 0; i < 4; i += 1) {
    c.fillStyle = rgba(shade(P, P.woodDark, 0.1));
    c.fillRect(x + 10 + i * ((w - 26) / 3), py - 5, 6, 6);
  }
  drawCharacter(c, 'archer', x + w / 2, py + (d - 12) * 0.55, 26, P, { shadow: false });
  if (level >= 4) {
    c.fillStyle = rgba(P.accent);
    c.fillRect(x + w / 2 - 1, py - 26, 2, 12);
    poly(c, [[x + w / 2 + 1, py - 26], [x + w / 2 + 11, py - 22], [x + w / 2 + 1, py - 18]], rgba(P.accent));
  }
}

function cannon(c, f, P, level, o) {
  const { x, y, w, d } = f;
  const cx = x + w / 2;
  const cy = y + d / 2;
  // round stone base
  ellipse(c, cx, cy + 4, w / 2 - 4, d / 2 - 2, rgba(shade(P, P.stone, 0.28)));
  ellipse(c, cx, cy - 4, w / 2 - 4, d / 2 - 2, rgba(P.stone));
  ellipse(c, cx, cy - 6, w / 2 - 12, d / 2 - 8, rgba(shade(P, P.stone, 0.12)));
  // carriage and barrel, sweeping slowly while it waits
  const angle = (o.aim ?? -0.6) + Math.sin(o.t * 0.6 + x) * 0.7;
  c.save();
  c.translate(cx, cy - 12);
  c.fillStyle = rgba(P.woodDark);
  rrect(c, -10, -4, 20, 12, 3); c.fill();
  c.rotate(angle);
  const barrel = level >= 4 ? mix(P.ink, P.gold, 0.25) : P.ink;
  c.fillStyle = rgba(barrel);
  rrect(c, -6, -6, 28, 12, 5); c.fill();
  circle(c, 22, 0, 6.5, rgba(shade(P, barrel, -0.25)));
  circle(c, 22, 0, 3.5, rgba(P.ink));
  c.restore();
  circle(c, cx - 9, cy - 8, 4, rgba(P.wood));
  circle(c, cx + 9, cy - 8, 4, rgba(P.wood));
}

function magetower(c, f, P, level, o) {
  const { x, y, w, d } = f;
  box(c, x + 4, y + 4, w - 8, d - 8, 8, rgba(P.stone), rgba(shade(P, P.stone, 0.28)), 8);
  const body = mix(P.stone, P.fish2, 0.35);
  box(c, x + 14, y + 10, w - 28, d - 20, 48, rgba(shade(P, body, -0.1)), rgba(shade(P, body, 0.2)), 8);
  const top = y + 10 - 48;
  poly(c, [[x + 10, top + (d - 20) * 0.6], [x + w - 10, top + (d - 20) * 0.6], [x + w / 2, top - 30]], rgba(shade(P, P.fish2, 0.15)));
  line(c, x + w / 2, top - 30, x + w / 2 + 2, top - 18, rgba(P.white, 0.4), 1.5);
  const bob = Math.sin(o.t * 2.2 + x) * 3;
  const r = 7 + level;
  const glow = c.createRadialGradient(x + w / 2, top - 42 + bob, 1, x + w / 2, top - 42 + bob, r * 2.2);
  glow.addColorStop(0, rgba(P.white));
  glow.addColorStop(0.35, rgba(P.info, 0.95));
  glow.addColorStop(1, rgba(P.info, 0));
  c.fillStyle = glow;
  c.fillRect(x + w / 2 - r * 2.2, top - 42 + bob - r * 2.2, r * 4.4, r * 4.4);
}

function wall(c, f, P, level, o, b) {
  const { x, y, w, d } = f;
  const tone = level <= 1 ? P.wood : level >= 4 ? mix(P.stone, P.ink, 0.25) : P.stone;
  const top = rgba(shade(P, tone, -0.06));
  const side = rgba(shade(P, tone, 0.28));
  const h = 14 + Math.min(level, 4);
  const join = o.walls;
  // connectors to the neighbours on the right and below, drawn before the block
  if (join?.has(`${b.x + 1},${b.y}`)) box(c, x + w / 2, y + 7, w, d - 12, h - 3, top, side, 3);
  if (join?.has(`${b.x},${b.y + 1}`)) box(c, x + 8, y + d / 2, w - 16, d, h - 3, top, side, 3);
  box(c, x + 4, y + 3, w - 8, d - 6, h, top, side, 4);
  if (level >= 5) line(c, x + 6, y + 3 - h + 2, x + w - 6, y + 3 - h + 2, rgba(P.gold), 2);
}

function trap(c, f, P, level) {
  const { x, y, w, d } = f;
  c.globalAlpha = 0.85;
  c.fillStyle = rgba(shade(P, P.rock, 0.1));
  rrect(c, x + 5, y + 4, w - 10, d - 8, 4); c.fill();
  for (let i = 0; i < 3 + level; i += 1) {
    const sx = x + 9 + (i % 3) * 7;
    const sy = y + 8 + Math.floor(i / 3) * 6;
    poly(c, [[sx - 2.5, sy + 3], [sx + 2.5, sy + 3], [sx, sy - 4]], rgba(P.steel));
  }
  c.globalAlpha = 1;
}

/** What a building leaves when a raid knocks it down: scorched ground and stones. */
export function drawRubble(c, b, def, P) {
  const f = footprint(b, def);
  const { x, y, w, d } = f;
  if (b.type === 'trap') {
    ellipse(c, x + w / 2, y + d / 2, w * 0.4, d * 0.4, rgba(P.ink, 0.35));
    return;
  }
  ellipse(c, x + w / 2, y + d / 2, w * 0.48, d * 0.46, rgba(P.ink, 0.28));
  const stones = b.type === 'wall' ? 3 : 4 + def.width * 2;
  for (let i = 0; i < stones; i += 1) {
    // Fixed scatter from the position, so rubble doesn't flicker frame to frame.
    const a = ((i * 2.399) % 6.283);
    const r = ((i * 0.37) % 1) * 0.36 + 0.06;
    const sx = x + w / 2 + Math.cos(a) * w * r;
    const sy = y + d / 2 + Math.sin(a) * d * r;
    const size = 2 + ((i * 7) % 5);
    ellipse(c, sx, sy, size, size * 0.7, rgba(i % 3 ? P.stoneDark : P.rock));
    ellipse(c, sx - 0.6, sy - 0.8, size * 0.45, size * 0.3, rgba(P.white, 0.18));
  }
  if (b.type !== 'wall') {
    line(c, x + w * 0.3, y + d * 0.35, x + w * 0.55, y + d * 0.55, rgba(P.woodDark), 2.5);
    line(c, x + w * 0.62, y + d * 0.3, x + w * 0.45, y + d * 0.62, rgba(P.woodDark), 2);
  }
}

/** A building still on its first build: planks and scaffolding. */
function site(c, f, P) {
  const { x, y, w, d } = f;
  box(c, x + 4, y + 4, w - 8, d - 8, 6, rgba(P.sand), rgba(P.sandShade), 6);
  for (let i = 0; i < 3; i += 1) {
    c.fillStyle = rgba(i % 2 ? P.wood : shade(P, P.wood, 0.15));
    rrect(c, x + 8, y + 6 + i * 6 - 6, w - 16, 4, 2); c.fill();
  }
  scaffold(c, f, P, 22);
}

function scaffold(c, f, P, h) {
  const { x, y, w, d } = f;
  const col = rgba(P.woodDark, 0.85);
  for (const px of [x + 6, x + w - 6]) {
    line(c, px, y + d - 6, px, y + d - 6 - h - d * 0.4, col, 2);
  }
  line(c, x + 6, y + d - 10 - h * 0.6, x + w - 6, y + d - 10 - h * 0.6, col, 2);
  line(c, x + 6, y + d - 6, x + w - 6, y + d - 10 - h * 0.6, col, 1.5);
}

const BUILDERS_DRAW = { townhall, goldmine, vault, archer, cannon, magetower, wall, trap };

/**
 * Draws one building.
 * o: { t, level, building: {progress, label}|null, selected, lift, ghost: {valid}|null,
 *      walls: Set('x,y'), stock: {amount, full}|null, flag, scale }
 */
export function drawBuilding(c, b, def, P, o) {
  const f = footprint(b, def);
  const level = o.level ?? b.level;
  const lift = o.lift ?? 0;

  if (o.ghost) {
    c.fillStyle = rgba(o.ghost.valid ? P.positive : P.negative, 0.28);
    rrect(c, f.x + 1, f.y + 1, f.w - 2, f.d - 2, 6);
    c.fill();
    c.strokeStyle = rgba(o.ghost.valid ? P.positive : P.negative, 0.9);
    c.lineWidth = 2;
    c.stroke();
  } else if (o.selected) {
    c.fillStyle = rgba(P.white, 0.22);
    rrect(c, f.x - 3, f.y - 2, f.w + 6, f.d + 4, 10);
    c.fill();
    c.strokeStyle = rgba(P.white, 0.95);
    c.lineWidth = 2.5;
    c.setLineDash([6, 5]);
    c.lineDashOffset = -(o.t * 18) % 11;
    c.stroke();
    c.setLineDash([]);
  }

  if (b.type !== 'trap' && b.type !== 'wall') softShadow(c, f.x + 4, f.y + 4, f.w - 8, f.d - 8, P, lift);
  else if (b.type === 'wall') softShadow(c, f.x + 3, f.y + 3, f.w - 6, f.d - 6, P, lift * 0.5);

  c.save();
  if (o.ghost) c.globalAlpha = 0.85;
  c.translate(0, -lift);
  if (level === 0) site(c, f, P);
  else BUILDERS_DRAW[b.type]?.(c, f, P, level, o, b);
  if (o.building && level > 0 && b.type !== 'wall') scaffold(c, f, P, HEIGHTS[b.type] * 0.6);
  c.restore();
}

/** Labels that float over a building: a build timer, or gold waiting in a mine. */
export function drawBuildingOverlay(c, b, def, P, o) {
  const f = footprint(b, def);
  const h = (o.level === 0 ? HEIGHTS.site : HEIGHTS[b.type] ?? 30) + 14;
  const cx = f.x + f.w / 2;
  const top = f.y - h;
  const k = 1 / Math.max(0.6, o.scale ?? 1);   // keep labels a readable size at any zoom

  if (o.building) {
    const bw = Math.max(44, Math.min(f.w, 72)) * Math.min(1.4, k);
    const bh = 7 * Math.min(1.4, k);
    c.fillStyle = rgba(P.ink, 0.55);
    rrect(c, cx - bw / 2, top - bh, bw, bh, bh / 2); c.fill();
    c.fillStyle = rgba(P.gold);
    rrect(c, cx - bw / 2 + 1.5, top - bh + 1.5, Math.max(bh - 3, (bw - 3) * o.building.progress), bh - 3, (bh - 3) / 2); c.fill();
    pill(c, cx, top - bh - 12 * Math.min(1.4, k), o.building.label, P, k);
  } else if (o.stock && o.stock.amount > 0) {
    const bob = Math.sin(o.t * 3 + f.x) * 2;
    const r = 11 * Math.min(1.5, k);
    const y = top - r + bob;
    circle(c, cx, y, r + 2, rgba(o.stock.full ? P.accent : P.white));
    coin(c, cx, y, r * 0.72, P);
    if (o.stock.amount >= 1) {
      c.font = `700 ${9.5 * Math.min(1.5, k)}px ${P.mono}`;
      c.textAlign = 'center';
      c.textBaseline = 'top';
      c.fillStyle = rgba(P.ink, 0.6);
      c.fillText(String(o.stock.amount), cx + 0.5, y + r + 4.5);
      c.fillStyle = rgba(P.white);
      c.fillText(String(o.stock.amount), cx, y + r + 4);
    }
  }
}

function pill(c, cx, cy, text, P, k) {
  const size = 10.5 * Math.min(1.5, k);
  c.font = `700 ${size}px ${P.mono}`;
  const w = c.measureText(text).width + size * 1.2;
  c.fillStyle = rgba(P.ink, 0.72);
  rrect(c, cx - w / 2, cy - size * 0.8, w, size * 1.6, size * 0.8); c.fill();
  c.fillStyle = rgba(P.white);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, cx, cy + 0.5);
}

/** A gold coin. Used on canvas wherever gold is shown. */
export function coin(c, x, y, r, P) {
  circle(c, x, y + r * 0.12, r, rgba(P.goldDeep));
  circle(c, x, y, r, rgba(P.gold));
  c.strokeStyle = rgba(P.goldDeep);
  c.lineWidth = Math.max(1, r * 0.16);
  c.beginPath(); c.arc(x, y, r * 0.62, 0, TAU); c.stroke();
  circle(c, x - r * 0.3, y - r * 0.35, r * 0.18, rgba(P.white, 0.7));
}

/** A small icon of a building type, for the Build list. */
export function buildingIcon(type, def, px, P) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(px * dpr);
  canvas.height = Math.round(px * dpr);
  canvas.style.width = `${px}px`;
  canvas.style.height = `${px}px`;
  canvas.setAttribute('aria-hidden', 'true');
  const c = canvas.getContext('2d');
  const size = Math.max(def.width, 2) * TILE;
  const tall = (HEIGHTS[type] ?? 30) + 6;
  const k = px / Math.max(size + 8, size * TILT + tall + 8);
  c.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
  const b = { type, x: 0, y: 0 };
  const shift = ((size - def.width * TILE) / 2);
  c.translate(4 + shift, tall + 2 + (size - def.height * TILE) * TILT / 2);
  drawBuilding(c, b, def, P, { t: 0.5, level: 1, walls: new Set() });
  return canvas;
}

/* ---------------------------------------------------------------- ground -- */

/** Trees and rocks around the plot, fixed so the keep always looks the same. */
const SCENERY = (() => {
  const out = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 46; i += 1) {
    const side = i % 4;
    const along = rnd() * 22 - 1;
    const away = 1.2 + rnd() * 3.5;
    const [tx, ty] = side === 0 ? [along, -away] : side === 1 ? [20 + away - 1, along] : side === 2 ? [along, 20 + away - 1] : [-away, along];
    out.push({ x: tx * TILE, y: ty * TILE * TILT, r: 9 + rnd() * 9, kind: rnd() < 0.8 ? 'tree' : 'rock', tone: rnd() });
  }
  return out.sort((a, b) => a.y - b.y);
})();

export function drawGround(c, P, view, { grid = false } = {}) {
  const W = 20 * TILE;
  const D = 20 * TILE * TILT;
  // the field around
  c.fillStyle = rgba(P.hillNear);
  c.fillRect(view.left - 4, view.top - 4, view.right - view.left + 8, view.bottom - view.top + 8);
  // the plot: a raised slab
  softShadow(c, -6, -4, W + 12, D + 12, P, 4);
  c.fillStyle = rgba(P.sandShade);
  rrect(c, -8, -6 + 12, W + 16, D + 12, 16); c.fill();
  c.fillStyle = rgba(mix(P.sand, P.lawn, 0.35));
  rrect(c, -8, -6, W + 16, D + 12, 16); c.fill();
  c.fillStyle = rgba(P.lawn);
  rrect(c, 0, 0, W, D, 10); c.fill();
  c.fillStyle = rgba(P.lawnAlt);
  for (let ty = 0; ty < 20; ty += 1) {
    for (let tx = (ty % 2); tx < 20; tx += 2) {
      c.fillRect(tx * TILE, ty * TILE * TILT, TILE, TILE * TILT);
    }
  }
  if (grid) {
    c.strokeStyle = rgba(P.white, 0.35);
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 1; i < 20; i += 1) {
      c.moveTo(i * TILE, 0); c.lineTo(i * TILE, D);
      c.moveTo(0, i * TILE * TILT); c.lineTo(W, i * TILE * TILT);
    }
    c.stroke();
  }
}

/** clear: tiles round the plot to leave open (a raid's drop band). */
export function drawScenery(c, P, behind, clear = 0) {
  for (const s of SCENERY) {
    if ((s.y < 0) !== behind) continue;
    if (clear) {
      const tx = s.x / TILE;
      const ty = s.y / (TILE * TILT);
      if (tx > -clear - 0.6 && tx < 20 + clear + 0.6 && ty > -clear - 0.6 && ty < 20 + clear + 0.6) continue;
    }
    if (s.kind === 'tree') {
      ellipse(c, s.x + 3, s.y + 4, s.r * 0.9, s.r * 0.45, rgba(P.ink, 0.18));
      line(c, s.x, s.y, s.x, s.y - s.r * 0.8, rgba(P.woodDark), 3);
      const leaf = mix(P.kelp, P.kelpDark, s.tone * 0.7);
      circle(c, s.x, s.y - s.r * 1.1, s.r, rgba(leaf));
      circle(c, s.x - s.r * 0.3, s.y - s.r * 1.35, s.r * 0.45, rgba(P.white, 0.12));
    } else {
      ellipse(c, s.x, s.y, s.r * 0.8, s.r * 0.5, rgba(P.rock));
      ellipse(c, s.x - s.r * 0.2, s.y - s.r * 0.18, s.r * 0.3, s.r * 0.15, rgba(P.white, 0.18));
    }
  }
}
