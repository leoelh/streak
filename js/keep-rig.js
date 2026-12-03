/**
 * Kindlekeep's people, as jointed figures.
 *
 * A figure is a skeleton (pelvis, torso, neck, head; two arms of upper arm,
 * forearm and hand; two legs of thigh, shin and foot) posed fresh every
 * frame, and a set of painted PARTS hung on its bones. The parts are painted
 * once into one small atlas per character, lighting and all, and drawn from
 * it with drawImage: nothing but the robe's hem, the bowstring and the
 * glows is a path drawn per frame.
 *
 * Units: a figure stands 100 units tall (an adult; the head is about a
 * fifth of that), feet at y = 0, up is negative, facing +x. A bone's angle
 * is measured from straight down, positive swinging forward (+x).
 *
 * Light comes from the top-left of the screen, always: a figure facing
 * left is drawn mirrored, so its atlas is painted with the light on the
 * other side (`L`), and the mirror puts it back on the left.
 *
 * Motion:
 *   walk / run  feet planted on the ground while they carry the weight
 *               (pass `dist`, how far the figure has moved, and the cycle
 *               follows the ground: no sliding), the hips riding over them
 *               (two-bone IK), arms swinging against the legs
 *   idle        breathing, a slow shift of weight from foot to foot, the
 *               head turning to look about, a blink now and then
 *   attack      keyframed with a wind-up, the strike and a follow-through:
 *               slash, chop, thrust, smash, bow, cast, throw, heal, punch
 *   hit         a flinch; die: the knees go, the body falls and fades
 *
 * Colours come from the palette (P), tokens only. Memory: one atlas canvas
 * per character, look and light side, through the shared sprite budget
 * (keep-paint.js); figures drawn once (portraits) skip the cache.
 */

import { TAU, rgba, mix, sprite, bucketFor, blob, hash2, rrect } from './keep-paint.js?v=110';

/* ============================================================ skeleton == */

const ANKLE = 3;
const THIGH = 24;
const SHIN = 23;
const TORSO = 28;
const UPPER = 16;
const FORE = 14.5;
const LEGMAX = (THIGH + SHIN) * 0.994;   // a straight leg still keeps a hint of bend

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (x) => x * x * (3 - 2 * x);
const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) ** 2) / 2);

/* The pose, one object reused for every figure (drawing isn't re-entrant). */
const S = {
  px: 0, py: 0, lean: 0, head: 0, turn: 0,
  hipN: { x: 0, y: 0 }, hipF: { x: 0, y: 0 },
  legN: { thigh: 0, shin: 0, kx: 0, ky: 0, ax: 0, ay: 0, foot: 0 },
  legF: { thigh: 0, shin: 0, kx: 0, ky: 0, ax: 0, ay: 0, foot: 0 },
  neck: { x: 0, y: 0 }, shN: { x: 0, y: 0 }, shF: { x: 0, y: 0 },
  nu: 0, ne: 0, fu: 0, fe: 0, ia: 0, fa: 0,
  elN: { x: 0, y: 0 }, elF: { x: 0, y: 0 }, haN: { x: 0, y: 0 }, haF: { x: 0, y: 0 },
  bow: 0, nock: 0, glow: 0, thrown: 0, breathe: 0, blink: false,
  fall: 0, alpha: 1, sink: 0, cloak: 0, speed: 0,
};

function leg(hx, hy, ax, ay, out) {
  let dx = ax - hx;
  let dy = ay - hy;
  let d = Math.hypot(dx, dy);
  const max = THIGH + SHIN - 0.05;
  if (d > max) { const k = max / d; dx *= k; dy *= k; d = max; }
  d = Math.max(d, Math.abs(THIGH - SHIN) + 0.5);
  const base = Math.atan2(dx, dy);
  const a = Math.acos(clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1));
  out.thigh = base + a;                       // the knee bends forward
  out.kx = hx + Math.sin(out.thigh) * THIGH;
  out.ky = hy + Math.cos(out.thigh) * THIGH;
  out.ax = hx + dx;
  out.ay = hy + dy;
  out.shin = Math.atan2(out.ax - out.kx, out.ay - out.ky);
}

/** Where one foot is through a gait cycle `s` (0–1): planted, then swung. */
function footAt(s, R, duty, lift, out) {
  if (s < duty) {
    out.x = R * (1 - (2 * s) / duty);   // on the ground, going back as the body goes on
    out.y = 0;
    out.down = true;
    out.q = s / duty;
  } else {
    const q = (s - duty) / (1 - duty);
    out.x = -R + 2 * R * smooth(q);
    out.y = -lift * Math.sin(Math.PI * q);
    out.down = false;
    out.q = q;
  }
}
const FN = { x: 0, y: 0, down: true, q: 0 };
const FF = { x: 0, y: 0, down: true, q: 0 };

/* ------------------------------------------------------------ attacks -- */

// Keyframes: p (0–1 through the attack), then any of
//   nu, ne / fu, fe   near / far arm: upper arm angle, elbow bend
//   ia, fa            what each hand holds: its angle (absolute)
//   lean, lx, ly      the torso's lean, the hips forward, the hips down (a crouch)
//   bow, glow, thrown the bowstring drawn, a spell's glow, a throw let go
// 'H' means the figure's own resting hold. Between keys: eased.
const H = 'H';
const ATTACKS = {
  slash: [
    { p: 0, nu: H, ne: H, ia: H, lean: 0 },
    { p: 0.34, nu: 3.7, ne: 1.3, ia: 3.9, lean: -0.08, lx: -1 },
    { p: 0.5, nu: 1.25, ne: 0.15, ia: 1.5, lean: 0.16, lx: 3.5, ly: 2 },
    { p: 0.64, nu: 0.55, ne: 0.35, ia: 0.6, lean: 0.2, lx: 3, ly: 2.5 },
    { p: 1, nu: H, ne: H, ia: H, lean: 0 },
  ],
  chop: [
    { p: 0, nu: H, ne: H, ia: H },
    { p: 0.36, nu: 3.4, ne: 0.9, ia: 3.5, lean: -0.06 },
    { p: 0.52, nu: 0.9, ne: 0.2, ia: 1.2, lean: 0.22, ly: 3 },
    { p: 0.66, nu: 0.45, ne: 0.3, ia: 0.7, lean: 0.24, ly: 3 },
    { p: 1, nu: H, ne: H, ia: H },
  ],
  thrust: [
    { p: 0, nu: H, ne: H, ia: H, fu: H, fe: H },
    { p: 0.38, nu: -0.7, ne: 1.9, ia: 1.55, fu: 0.9, fe: 0.5, lean: -0.08, lx: -2 },
    { p: 0.52, nu: 1.3, ne: 0.05, ia: 1.5, fu: 1.3, fe: 0.1, lean: 0.18, lx: 5, ly: 2 },
    { p: 0.7, nu: 1.1, ne: 0.25, ia: 1.5, lean: 0.12, lx: 3 },
    { p: 1, nu: H, ne: H, ia: H, fu: H, fe: H },
  ],
  smash: [
    { p: 0, nu: H, ne: H, fu: H, fe: H, ia: H, fa: H },
    { p: 0.4, nu: 3.5, ne: 0.6, fu: 3.6, fe: 0.6, ia: 3.6, fa: 3.6, lean: -0.12, ly: -1 },
    { p: 0.55, nu: 1.0, ne: 0.25, fu: 1.05, fe: 0.25, ia: 1.3, fa: 1.3, lean: 0.3, ly: 5, lx: 2 },
    { p: 0.72, nu: 0.7, ne: 0.3, fu: 0.75, fe: 0.3, ia: 0.9, fa: 0.9, lean: 0.28, ly: 5 },
    { p: 1, nu: H, ne: H, fu: H, fe: H, ia: H, fa: H },
  ],
  punch: [
    { p: 0, nu: H, ne: H, fu: H, fe: H },
    { p: 0.36, nu: -0.6, ne: 2.0, lean: -0.1, lx: -1.5 },
    { p: 0.5, nu: 1.45, ne: 0.05, lean: 0.2, lx: 4, ly: 2 },
    { p: 0.68, nu: 1.1, ne: 0.4, lean: 0.12, lx: 2 },
    { p: 1, nu: H, ne: H, fu: H, fe: H },
  ],
  // The far arm holds the bow out; the near hand draws the string to the cheek and lets go.
  bow: [
    { p: 0, nu: H, ne: H, fu: H, fe: H, fa: H, bow: 0 },
    { p: 0.16, nu: 1.25, ne: 0.35, fu: 1.52, fe: 0.02, fa: 1.52, bow: 0.05 },
    { p: 0.5, nu: -1.45, ne: 2.95, fu: 1.55, fe: 0, fa: 1.55, bow: 1, lean: -0.05 },
    { p: 0.56, nu: -1.45, ne: 2.95, fu: 1.55, fe: 0, fa: 1.55, bow: 1, lean: -0.05 },
    { p: 0.58, nu: -1.75, ne: 2.5, fu: 1.6, fe: 0, fa: 1.6, bow: 0, lean: -0.08 },
    { p: 0.72, nu: -1.95, ne: 2.25, fu: 1.48, fe: 0.05, fa: 1.48, bow: 0 },
    { p: 1, nu: H, ne: H, fu: H, fe: H, fa: H, bow: 0 },
  ],
  cast: [
    { p: 0, nu: H, ne: H, fu: H, fe: H, ia: H, glow: 0 },
    { p: 0.4, nu: 2.5, ne: 0.25, fu: 2.2, fe: 0.5, ia: 3.0, glow: 1, lean: -0.1, ly: 1 },
    { p: 0.52, nu: 1.45, ne: 0.05, fu: 1.4, fe: 0.1, ia: 1.9, glow: 1.25, lean: 0.16, lx: 2.5 },
    { p: 0.68, nu: 1.2, ne: 0.2, fu: 1.1, fe: 0.3, ia: 2.2, glow: 0.2, lean: 0.1 },
    { p: 1, nu: H, ne: H, fu: H, fe: H, ia: H, glow: 0 },
  ],
  throw: [
    { p: 0, nu: H, ne: H, ia: H, thrown: 0 },
    { p: 0.38, nu: -2.4, ne: 1.4, ia: -2.4, lean: -0.15, lx: -2, thrown: 0 },
    { p: 0.52, nu: -4.6, ne: 0.1, ia: -4.6, lean: 0.2, lx: 3, thrown: 0 },
    { p: 0.53, nu: -4.6, ne: 0.1, ia: -4.6, lean: 0.2, lx: 3, thrown: 1 },
    { p: 0.8, nu: -5.5, ne: 0.3, ia: -5.5, lean: 0.1, thrown: 1 },
    { p: 0.95, nu: H, ne: H, ia: H, thrown: 0 },
    { p: 1, nu: H, ne: H, ia: H, thrown: 0 },
  ],
  heal: [
    { p: 0, nu: H, ne: H, fu: H, fe: H, ia: H, glow: 0 },
    { p: 0.45, nu: 2.7, ne: 0.1, ia: 3.1, fu: 1.6, fe: 0.4, glow: 1, lean: -0.08 },
    { p: 0.7, nu: 2.6, ne: 0.15, ia: 3.05, fu: 1.5, fe: 0.4, glow: 0.8 },
    { p: 1, nu: H, ne: H, fu: H, fe: H, ia: H, glow: 0 },
  ],
  // Village work. hammer: a short chop at the bench; sweep and hoe: low, both hands.
  hammer: [
    { p: 0, nu: 0.5, ne: 1.4, ia: 0.6 },
    { p: 0.45, nu: -0.6, ne: 2.4, ia: -1.4, lean: -0.04 },
    { p: 0.58, nu: 0.75, ne: 0.6, ia: 1.2, lean: 0.12, ly: 1 },
    { p: 1, nu: 0.5, ne: 1.4, ia: 0.6 },
  ],
  sweep: [
    { p: 0, nu: 0.6, ne: 0.5, fu: 0.9, fe: 0.4, ia: 0.6, lean: 0.12 },
    { p: 0.5, nu: -0.2, ne: 0.6, fu: 0.2, fe: 0.6, ia: -0.2, lean: 0.18 },
    { p: 1, nu: 0.6, ne: 0.5, fu: 0.9, fe: 0.4, ia: 0.6, lean: 0.12 },
  ],
  hoe: [
    { p: 0, nu: 0.9, ne: 0.3, fu: 0.6, fe: 0.6, ia: 0.9, lean: 0.12 },
    { p: 0.4, nu: 2.6, ne: 0.5, fu: 2.4, fe: 0.6, ia: 3.7, lean: -0.05 },
    { p: 0.55, nu: 1.1, ne: 0.2, fu: 0.8, fe: 0.4, ia: 1.2, lean: 0.24, ly: 2 },
    { p: 1, nu: 0.9, ne: 0.3, fu: 0.6, fe: 0.6, ia: 0.9, lean: 0.12 },
  ],
  lift: [
    { p: 0, nu: 0.2, ne: 2.6, fu: 0.2, fe: 2.6, ly: 2 },
    { p: 0.5, nu: 3.0, ne: 0.05, fu: 3.0, fe: 0.05, ly: 0 },
    { p: 1, nu: 0.2, ne: 2.6, fu: 0.2, fe: 2.6, ly: 2 },
  ],
  stretch: [
    { p: 0, nu: H, ne: H, fu: H, fe: H },
    { p: 0.4, nu: 2.9, ne: 0.2, fu: 2.9, fe: 0.2, lean: -0.12, head: -0.25 },
    { p: 0.7, nu: 2.8, ne: 0.3, fu: 2.8, fe: 0.3, lean: -0.1, head: -0.2 },
    { p: 1, nu: H, ne: H, fu: H, fe: H },
  ],
  salute: [
    { p: 0, nu: 2.3, ne: 2.4, ia: H },
    { p: 1, nu: 2.3, ne: 2.4, ia: H },
  ],
  write: [
    { p: 0, nu: 0.9, ne: 1.4, fu: 0.9, fe: 1.3, lean: 0.25, head: 0.25 },
    { p: 0.5, nu: 1.0, ne: 1.2, fu: 0.9, fe: 1.3, lean: 0.25, head: 0.28 },
    { p: 1, nu: 0.9, ne: 1.4, fu: 0.9, fe: 1.3, lean: 0.25, head: 0.25 },
  ],
  knead: [
    { p: 0, nu: 0.8, ne: 0.9, fu: 0.7, fe: 0.9, lean: 0.2 },
    { p: 0.5, nu: 1.1, ne: 0.6, fu: 1.0, fe: 0.6, lean: 0.26, ly: 1 },
    { p: 1, nu: 0.8, ne: 0.9, fu: 0.7, fe: 0.9, lean: 0.2 },
  ],
};
const FIELDS = ['nu', 'ne', 'fu', 'fe', 'ia', 'fa', 'lean', 'lx', 'ly', 'bow', 'glow', 'thrown', 'head'];
const ANGLES = new Set(['nu', 'fu', 'ia', 'fa']);
const KEYV = {};
// The resting angle, turned whole circles to sit nearest `to`: a swing that
// went over the top comes back the short way.
const near = (a, to) => a + Math.round((to - a) / TAU) * TAU;

function keyed(keys, p, hold) {
  let i = 0;
  while (i < keys.length - 2 && p > keys[i + 1].p) i += 1;
  const a = keys[i];
  const b = keys[i + 1];
  const t = ease(clamp((p - a.p) / Math.max(1e-6, b.p - a.p), 0, 1));
  for (const f of FIELDS) {
    let va = a[f];
    let vb = b[f];
    // the first key's rest is as is (the author picks the way round); later ones come back the short way
    if (va === H) va = i > 0 && ANGLES.has(f) && typeof vb === 'number' ? near(hold[f] ?? 0, vb) : hold[f] ?? 0;
    if (vb === H) vb = ANGLES.has(f) && typeof va === 'number' ? near(hold[f] ?? 0, va) : hold[f] ?? 0;
    if (va === undefined && vb === undefined) { KEYV[f] = undefined; continue; }
    if (va === undefined) va = f in hold ? hold[f] : 0;
    if (vb === undefined) vb = f in hold ? hold[f] : 0;
    KEYV[f] = va + (vb - va) * t;
  }
  return KEYV;
}

/* --------------------------------------------------------- the solver -- */

/**
 * Poses the skeleton for this frame into S.
 *   anim   'idle' | 'walk' | 'run' | 'attack' | 'hit' | 'die'
 *   phase  0–1 through an attack, a flinch or a fall
 *   dist   units walked (for planted feet); without it the cycle runs on t
 */
function solve(kit, anim, phase, t, seed, dist, work) {
  const b = kit.build;
  const hold = kit.hold;
  const moving = anim === 'walk' || anim === 'run';
  const run = anim === 'run';
  const heavy = b.heavy ?? 0;
  S.breathe = Math.sin(t * 2.1 + seed);
  S.blink = ((t + seed * 1.37) % 4.1) < 0.12;
  S.alpha = 1;
  S.fall = 0;
  S.sink = 0;
  S.bow = 0; S.glow = 0; S.thrown = 0; S.nock = 0;
  S.speed = moving ? (run ? 1 : 0.55) : 0;

  // arms and what they hold, at rest
  S.nu = hold.nu; S.ne = hold.ne; S.fu = hold.fu; S.fe = hold.fe; S.ia = hold.ia ?? 0; S.fa = hold.fa ?? 0;
  let lean = (b.lean ?? 0) + S.breathe * 0.008;
  let lx = 0;
  let ly = 0;
  S.head = Math.sin(t * 0.37 + seed * 2.1) * 0.06 + Math.sin(t * 0.11 + seed) * 0.05;

  /* --- the legs --- */
  const width = 2.6 * (b.stance ?? 1);
  if (moving) {
    const step = (run ? 30 : 21) * (b.stride ?? 1);
    const duty = run ? 0.38 : 0.6;
    const cycle = step * 2;
    const w = dist !== null ? dist / cycle : t * (run ? 2.3 : 1.45) * (1 - heavy * 0.35);
    const sN = ((w % 1) + 1) % 1;
    const sF = (sN + 0.5) % 1;
    const R = step * duty * (run ? 1.25 : 1);
    footAt(sN, R, duty, run ? 11 : 6 + heavy * 3, FN);
    footAt(sF, R, duty, run ? 11 : 6 + heavy * 3, FF);
    lean += run ? 0.2 : 0.05 + heavy * 0.04;
    // hips ride over the planted feet; a run lifts off between steps
    const rise = run ? Math.max(0, Math.sin(w * TAU * 2 - 0.6)) * 3 : 0;
    let h = 99;
    for (const f of [FN, FF]) if (f.down) h = Math.min(h, Math.sqrt(Math.max(1, LEGMAX * LEGMAX - f.x * f.x)));
    if (h === 99) h = LEGMAX - 1;
    S.py = -ANKLE - h - rise + (run ? 2.5 : 0) + heavy * 1.5;
    S.px = 0;
    // arms swing against the legs
    const amp = (run ? 0.85 : 0.42) * (kit.swing ?? 1);
    const fwdN = FN.x / Math.max(1, R);
    const fwdF = FF.x / Math.max(1, R);
    S.nu += -fwdN * amp * (kit.lockNear ? 0.15 : 1);
    S.fu += -fwdF * amp * (kit.lockFar ? 0.15 : 1);
    if (run) { S.ne += 1.1 * (kit.lockNear ? 0 : 1); S.fe += 1.1 * (kit.lockFar ? 0 : 1); }
    else { S.ne += Math.max(0, -fwdN) * 0.35; S.fe += Math.max(0, -fwdF) * 0.35; }
    S.ia += -fwdN * amp * 0.6 * (kit.lockNear ? 0.15 : 1);
    S.fa += -fwdF * amp * 0.6 * (kit.lockFar ? 0.15 : 1);
    S.head = Math.sin(w * TAU * 2) * 0.03;
    S.legN.foot = FN.down ? 0 : 0.35 * Math.sin(Math.PI * FN.q);
    S.legF.foot = FF.down ? 0 : 0.35 * Math.sin(Math.PI * FF.q);
    S.cloak = run ? 0.55 : 0.25;
  } else {
    // weight from foot to foot, slowly
    const shift = Math.sin(t * 0.42 + seed * 1.9);
    FN.x = width + 0.5; FN.y = 0;
    FF.x = -width; FF.y = 0;
    S.px = shift * 1.1;
    const hN = Math.sqrt(LEGMAX * LEGMAX - (FN.x - S.px) ** 2);
    const hF = Math.sqrt(LEGMAX * LEGMAX - (FF.x - S.px) ** 2);
    S.py = -ANKLE - Math.min(hN, hF) + 0.15 + Math.abs(shift) * 0.25 + S.breathe * 0.12 + heavy * 1.2;
    S.legN.foot = 0; S.legF.foot = 0;
    S.cloak = 0;
    // arms drift a little with the breath
    S.nu += S.breathe * 0.02;
    S.fu -= S.breathe * 0.02;
  }

  /* --- attacks and work --- */
  if (anim === 'attack') {
    const keys = ATTACKS[work ?? kit.attack] ?? ATTACKS.slash;
    const k = keyed(keys, clamp(phase, 0, 1), hold);
    if (k.nu !== undefined) S.nu = k.nu;
    if (k.ne !== undefined) S.ne = k.ne;
    if (k.fu !== undefined) S.fu = k.fu;
    if (k.fe !== undefined) S.fe = k.fe;
    if (k.ia !== undefined) S.ia = k.ia;
    if (k.fa !== undefined) S.fa = k.fa;
    if (k.lean !== undefined) lean += k.lean;
    if (k.lx !== undefined) lx = k.lx;
    if (k.ly !== undefined) ly = k.ly;
    if (k.head !== undefined) S.head = k.head;
    S.bow = k.bow ?? 0;
    S.glow = k.glow ?? 0;
    S.thrown = k.thrown ?? 0;
    S.nock = (work ?? kit.attack) === 'bow' && phase > 0.12 && phase < 0.57 ? 1 : 0;
  } else if (anim === 'hit') {
    const k = Math.sin(clamp(phase, 0, 1) * Math.PI);
    lean -= 0.22 * k;
    lx -= 2.2 * k;
    S.head -= 0.35 * k;
    S.nu -= 0.5 * k; S.fu -= 0.6 * k;
    S.ne += 0.4 * k; S.fe += 0.4 * k;
  } else if (anim === 'die') {
    // knees give, the body tips back and lies down, then fades
    const p = clamp(phase, 0, 1);
    const knees = smooth(clamp(p / 0.35, 0, 1));
    const down = smooth(clamp((p - 0.25) / 0.45, 0, 1));
    ly = knees * 14 * (1 - down);   // the knees give, then the legs straighten as the body lands
    lean -= knees * 0.25;
    S.head -= knees * 0.3;
    S.nu = hold.nu * (1 - knees) - 0.6 * knees; S.ne = hold.ne * (1 - knees) + 0.3 * knees;
    S.fu = hold.fu * (1 - knees) - 0.8 * knees; S.fe = hold.fe * (1 - knees) + 0.2 * knees;
    S.fall = smooth(clamp((p - 0.25) / 0.45, 0, 1));
    S.alpha = p > 0.72 ? 1 - (p - 0.72) / 0.28 : 1;
    S.sink = S.fall * 6;
  }

  S.px += lx * (b.scale ?? 1);
  S.py += ly;
  S.lean = lean;

  /* --- joints --- */
  S.hipN.x = S.px + 1.3 * b.w; S.hipN.y = S.py;
  S.hipF.x = S.px - 1.6 * b.w; S.hipF.y = S.py - 0.4;
  if (anim === 'die' || anim === 'hit' || anim === 'attack') {
    // feet stay where they are while the body moves over them
    if (!moving) { FN.x = width + 0.5; FF.x = -width; FN.y = 0; FF.y = 0; }
  }
  leg(S.hipN.x, S.hipN.y, FN.x + 1.3, FN.y - ANKLE, S.legN);
  leg(S.hipF.x, S.hipF.y, FF.x - 1.6, FF.y - ANKLE, S.legF);

  const sl = Math.sin(lean);
  const cl = Math.cos(lean);
  const T = TORSO * (b.torso ?? 1);
  S.neck.x = S.px + sl * T;
  S.neck.y = S.py - cl * T;
  // shoulders: 3/4 view, the near one in front, the far one behind; breathing lifts them
  const lift = -S.breathe * 0.35;
  const sx = b.shoulder ?? 1;
  S.shN.x = S.neck.x + cl * 1.6 * sx + sl * 4; S.shN.y = S.neck.y + 4 + lift - sl * 1.6;
  S.shF.x = S.neck.x - cl * 2.8 * sx + sl * 4; S.shF.y = S.neck.y + 3.4 + lift + sl * 2.8;
  const U = UPPER * (b.arms ?? 1);
  const F = FORE * (b.arms ?? 1);
  const aN = S.nu + lean * 0.6;
  const aF = S.fu + lean * 0.6;
  S.elN.x = S.shN.x + Math.sin(aN) * U; S.elN.y = S.shN.y + Math.cos(aN) * U;
  S.elF.x = S.shF.x + Math.sin(aF) * U; S.elF.y = S.shF.y + Math.cos(aF) * U;
  S.haN.x = S.elN.x + Math.sin(aN + S.ne) * F; S.haN.y = S.elN.y + Math.cos(aN + S.ne) * F;
  S.haF.x = S.elF.x + Math.sin(aF + S.fe) * F; S.haF.y = S.elF.y + Math.cos(aF + S.fe) * F;
  S.nu = aN; S.fu = aF;
  return S;
}

/* ============================================================== shading == */

/** A colour toward the warm sun (k > 0) or into cool shade (k < 0). */
export function tone(P, c, k) {
  return k >= 0 ? mix(c, P.sun ?? P.white, k) : mix(c, P.shade ?? P.outline, -k);
}
const edgeOf = (P, c) => mix(c, P.outline, 0.58);

/**
 * A gradient lit from the top-left (in screen terms): L is -1 when the
 * part is drawn as is, +1 when it'll be mirrored.
 */
function lit(c, k, base, x0, y0, x1, y1, amt = 0.32) {
  const g = c.createLinearGradient(k.L < 0 ? x0 : x1, y0, k.L < 0 ? x1 : x0, y1);
  g.addColorStop(0, rgba(tone(k.P, base, amt)));
  g.addColorStop(0.42, rgba(base));
  g.addColorStop(1, rgba(tone(k.P, base, -amt * 1.35)));
  return g;
}
function fillEdge(c, k, fill, base, lw = 0.9) {
  c.fillStyle = fill;
  c.fill();
  c.lineJoin = 'round';
  c.lineWidth = lw;
  c.strokeStyle = rgba(edgeOf(k.P, base));
  c.stroke();
}
const ln = (c, x1, y1, x2, y2, color, w) => {
  c.strokeStyle = color; c.lineWidth = w; c.lineCap = 'round';
  c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
};
const dot = (c, x, y, r, color) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
const oval = (c, x, y, rx, ry, color, rot = 0) => { c.fillStyle = color; c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, TAU); c.fill(); };

/** A tapered limb down the +y axis: w0 wide at the joint, w1 at the far end, round at both. */
function taper(c, len, w0, w1) {
  c.beginPath();
  c.moveTo(-w0 / 2, 0);
  c.quadraticCurveTo(-(w0 + w1) / 4 - 0.6, len / 2, -w1 / 2, len);
  c.arc(0, len, w1 / 2, Math.PI, 0, true);
  c.quadraticCurveTo((w0 + w1) / 4 + 0.6, len / 2, w0 / 2, 0);
  c.arc(0, 0, w0 / 2, 0, Math.PI, true);
  c.closePath();
}

/* ============================================================ materials == */

// A part's surface: cloth (folds), plate (a hard specular streak), chain
// (rows of rings), leather (stitching), skin, fur, stone, bark.
function surface(c, k, mat, color, x0, y0, x1, y1, len) {
  const P = k.P;
  switch (mat) {
    case 'plate': {
      const g = c.createLinearGradient(k.L < 0 ? x0 : x1, y0, k.L < 0 ? x1 : x0, y1);
      g.addColorStop(0, rgba(tone(P, color, 0.55)));
      g.addColorStop(0.3, rgba(tone(P, color, 0.12)));
      g.addColorStop(0.55, rgba(tone(P, color, -0.15)));
      g.addColorStop(0.75, rgba(tone(P, color, -0.45)));
      g.addColorStop(1, rgba(tone(P, color, 0.05)));   // the bounce light off the ground
      fillEdge(c, k, g, color, 0.8);
      c.save(); c.clip();
      const hx = k.L < 0 ? x0 + (x1 - x0) * 0.28 : x1 - (x1 - x0) * 0.28;
      ln(c, hx, y0 + 1, hx + (k.L < 0 ? 0.8 : -0.8), y0 + (y1 - y0) * 0.8, rgba(P.white, 0.55), 1.1);
      c.restore();
      return;
    }
    case 'chain': {
      fillEdge(c, k, lit(c, k, color, x0, y0, x1, y1, 0.3), color, 0.8);
      c.save(); c.clip();
      c.strokeStyle = rgba(tone(P, color, -0.5), 0.55);
      c.lineWidth = 0.45;
      for (let y = y0 + 1; y < y1; y += 1.6) {
        const off = (Math.round((y - y0) / 1.6) % 2) * 0.9;
        c.beginPath();
        for (let x = x0 + off; x < x1; x += 1.8) { c.moveTo(x + 0.7, y); c.arc(x, y, 0.7, 0, Math.PI); }
        c.stroke();
      }
      c.restore();
      return;
    }
    case 'leather': {
      fillEdge(c, k, lit(c, k, color, x0, y0, x1, y1, 0.28), color, 0.8);
      c.save(); c.clip();
      c.setLineDash([0.9, 0.9]);
      const sx = (x0 + x1) / 2 + (k.L < 0 ? -1 : 1) * (x1 - x0) * 0.3;
      ln(c, sx, y0 + 1, sx, y1 - 1, rgba(tone(P, color, 0.35), 0.8), 0.35);
      c.setLineDash([]);
      c.restore();
      return;
    }
    case 'fur': {
      fillEdge(c, k, lit(c, k, color, x0, y0, x1, y1, 0.3), color, 0.7);
      c.save(); c.clip();
      for (let i = 0; i < 14; i += 1) {
        const x = x0 + hash2(i, 3) * (x1 - x0);
        const y = y0 + hash2(i, 5) * (y1 - y0);
        ln(c, x, y, x + 0.4, y + 2.2, rgba(tone(P, color, hash2(i, 7) > 0.5 ? 0.35 : -0.4), 0.7), 0.5);
      }
      c.restore();
      return;
    }
    case 'stone': {
      fillEdge(c, k, lit(c, k, color, x0, y0, x1, y1, 0.36), color, 1);
      c.save(); c.clip();
      for (let i = 0; i < 5; i += 1) {
        const x = x0 + hash2(i, 11) * (x1 - x0);
        const y = y0 + hash2(i, 13) * (y1 - y0);
        ln(c, x, y, x + 2.5 - hash2(i, 2) * 5, y + 2 + hash2(i, 4) * 3, rgba(tone(P, color, -0.5), 0.7), 0.5);
      }
      c.restore();
      return;
    }
    case 'skin':
      fillEdge(c, k, lit(c, k, color, x0, y0, x1, y1, 0.22), color, 0.7);
      return;
    default: {
      // cloth: a soft gradient and a couple of folds
      fillEdge(c, k, lit(c, k, color, x0, y0, x1, y1, 0.3), color, 0.8);
      if (len > 8) {
        c.save(); c.clip();
        const fx = (x0 + x1) / 2;
        ln(c, fx + 0.6, y0 + len * 0.35, fx - 0.4, y0 + len * 0.7, rgba(tone(P, color, -0.45), 0.45), 0.6);
        c.restore();
      }
    }
  }
}

/* =============================================================== parts == */

// Each part is painted in its own frame: the joint it hangs from at (0, 0),
// the bone running down +y. `b` is its box (x, y, w, h) in units.

function upperArm(c, k, o) {
  const w = 6.2 * o.build.limbs;
  taper(c, UPPER * o.build.arms, w, w * 0.82);
  surface(c, k, o.sleeve.mat, k.col(o.sleeve.color), -w / 2, -w / 2, w / 2, UPPER, UPPER);
  if (o.pauldron) {
    c.beginPath();
    c.ellipse(0, 1.2, w * 0.78, 4.6, 0, Math.PI * 0.98, Math.PI * 2.02);
    c.quadraticCurveTo(0, 6.4, -w * 0.78, 1.4);
    surface(c, k, 'plate', k.col(o.pauldron), -w, -3, w, 6, 6);
    ln(c, -w * 0.7, 3.4, w * 0.7, 3.4, rgba(tone(k.P, k.col(o.pauldron), -0.5), 0.8), 0.5);
  }
}
upperArm.box = (o) => { const w = 6.2 * o.build.limbs; return { x: -w - 1.5, y: -w / 2 - 4, w: w * 2 + 3, h: UPPER * o.build.arms + w + 6 }; };

function foreArm(c, k, o) {
  const w = 5.4 * o.build.limbs;
  const L = FORE * o.build.arms;
  taper(c, L - 1.5, w, w * 0.78);
  const glove = o.glove;
  surface(c, k, o.cuff.mat, k.col(o.cuff.color), -w / 2, -w / 2, w / 2, L, L);
  if (glove) {
    // a gauntlet or bracer over the wrist
    c.beginPath(); c.moveTo(-w * 0.55, L * 0.45); c.lineTo(w * 0.55, L * 0.45); c.lineTo(w * 0.5, L - 1); c.lineTo(-w * 0.5, L - 1); c.closePath();
    surface(c, k, glove.mat, k.col(glove.color), -w / 2, L * 0.45, w / 2, L, L * 0.5);
  }
  // the hand, a loose fist
  const hc = glove && glove.mat === 'plate' ? k.col(glove.color) : k.col(o.skin);
  c.beginPath(); c.ellipse(0.3, L + 0.6, w * 0.47, w * 0.52, 0, 0, TAU);
  surface(c, k, glove && glove.mat === 'plate' ? 'plate' : 'skin', hc, -w / 2, L - 2, w / 2, L + 3, 3);
  ln(c, -w * 0.25, L + 0.2, w * 0.3, L + 1.2, rgba(tone(k.P, hc, -0.4), 0.7), 0.45);
}
foreArm.box = (o) => { const w = 5.4 * o.build.limbs; return { x: -w - 1, y: -w / 2 - 1, w: w * 2 + 2, h: FORE * o.build.arms + w + 4 }; };

function thigh(c, k, o) {
  const w = 8.6 * o.build.limbs * (o.build.hips ?? 1);
  taper(c, THIGH, w, w * 0.72);
  surface(c, k, o.thigh.mat, k.col(o.thigh.color), -w / 2, -w / 2, w / 2, THIGH, THIGH);
  if (o.thigh.mat === 'plate') {
    c.beginPath(); c.ellipse(0, THIGH, w * 0.42, 3.2, 0, 0, TAU);
    surface(c, k, 'plate', k.col(o.thigh.color), -w / 2, THIGH - 3, w / 2, THIGH + 3, 4);   // the knee cop
  }
}
thigh.box = (o) => { const w = 8.6 * o.build.limbs * (o.build.hips ?? 1); return { x: -w / 2 - 2, y: -w / 2 - 2, w: w + 4, h: THIGH + w / 2 + 6 }; };

function shin(c, k, o) {
  const w = 6.4 * o.build.limbs;
  taper(c, SHIN, w, w * 0.7);
  surface(c, k, o.shin.mat, k.col(o.shin.color), -w / 2, -w / 2, w / 2, SHIN, SHIN);
  if (o.boot && o.bootTop) {
    // the boot's turned-down top
    c.beginPath(); c.moveTo(-w * 0.62, SHIN * 0.42); c.lineTo(w * 0.62, SHIN * 0.42); c.lineTo(w * 0.55, SHIN * 0.42 + 3); c.lineTo(-w * 0.55, SHIN * 0.42 + 3); c.closePath();
    surface(c, k, 'leather', tone(k.P, k.col(o.boot), 0.12), -w / 2, SHIN * 0.42, w / 2, SHIN * 0.42 + 3, 3);
  }
}
shin.box = (o) => { const w = 6.4 * o.build.limbs; return { x: -w / 2 - 2, y: -w / 2 - 2, w: w + 4, h: SHIN + w / 2 + 4 }; };

function foot(c, k, o) {
  const s = o.build.limbs;
  c.beginPath();
  c.moveTo(-2.4 * s, -1.5);
  c.quadraticCurveTo(-3.2 * s, 2.6, -1.6 * s, ANKLE);
  c.lineTo(6.6 * s, ANKLE);
  c.quadraticCurveTo(8.4 * s, ANKLE - 0.2, 7.6 * s, 0.6);
  c.quadraticCurveTo(5.4 * s, -0.8, 2 * s, -2.4);
  c.closePath();
  const col = k.col(o.boot ?? o.shin.color);
  surface(c, k, o.shin.mat === 'plate' ? 'plate' : 'leather', col, -3 * s, -2.5, 8 * s, ANKLE, 4);
  ln(c, -1.6 * s, ANKLE - 0.3, 6.8 * s, ANKLE - 0.3, rgba(tone(k.P, col, -0.6), 0.9), 0.7);   // the sole
}
foot.box = (o) => ({ x: -4 * o.build.limbs, y: -4, w: 13 * o.build.limbs, h: ANKLE + 6 });

/* --- the torso: pelvis at (0, 0), neck at (0, -T) --- */

function torsoPath(c, o, T, grow = 0) {
  const w = o.build.w;
  const ch = o.build.chest ?? 1;
  c.beginPath();
  c.moveTo(-6.2 * w - grow, 1);
  c.bezierCurveTo(-7.4 * w - grow, -T * 0.4, -9.6 * w * ch - grow, -T * 0.72, -7.6 * w - grow, -T + 1.5);
  c.quadraticCurveTo(-4.5 * w, -T - 1 - grow, -1.5, -T - 0.6 - grow);
  c.lineTo(2.4, -T - 0.6 - grow);
  c.quadraticCurveTo(7 * w * ch, -T - grow, 9 * w * ch + grow, -T + 3);
  c.bezierCurveTo(10.4 * w * ch + grow, -T * 0.66, 8.4 * w + grow, -T * 0.34, 7 * w + grow, -T * 0.16);
  c.quadraticCurveTo(7.2 * w + grow, -T * 0.05, 6.8 * w + grow, 1);
  c.quadraticCurveTo(0, 2.6 + grow, -6.2 * w - grow, 1);
  c.closePath();
}

function torso(c, k, o) {
  const P = k.P;
  const T = TORSO * (o.build.torso ?? 1);
  const w = o.build.w;
  const box = [-10 * w, -T - 2, 10.5 * w, 2];
  // a tunic's skirt, or a tabard's, falling over the thighs
  if (o.skirt) {
    const len = o.skirt.len ?? 10;
    c.beginPath();
    c.moveTo(-6.6 * w, -3); c.lineTo(7.2 * w, -3);
    c.quadraticCurveTo(8.4 * w, len * 0.5, 8.2 * w, len);
    c.quadraticCurveTo(0.6, len + 1.6, -7.4 * w, len - 0.6);
    c.quadraticCurveTo(-7.6 * w, len * 0.5, -6.6 * w, -3);
    c.closePath();
    surface(c, k, o.skirt.mat ?? 'cloth', k.col(o.skirt.color), -8 * w, -3, 8.5 * w, len, len);
    c.save(); c.clip();
    for (const fx of [-2.6, 1.4, 4.8]) ln(c, fx * w, 0, fx * w + 0.6, len, rgba(tone(P, k.col(o.skirt.color), -0.5), 0.45), 0.6);
    c.restore();
  }
  torsoPath(c, o, T);
  surface(c, k, o.body.mat, k.col(o.body.color), ...box, T);
  if (o.cuirass) {
    // a breastplate over the chest, with a ridge down the middle
    c.save();
    torsoPath(c, o, T); c.clip();
    c.beginPath();
    c.moveTo(-4 * w, -T + 2.4);
    c.quadraticCurveTo(4 * w, -T + 0.6, 9.6 * w, -T + 4);
    c.bezierCurveTo(10.8 * w, -T * 0.62, 9 * w, -T * 0.3, 7 * w, -T * 0.08);
    c.quadraticCurveTo(0, -T * 0.02, -5.5 * w, -T * 0.12);
    c.quadraticCurveTo(-6.2 * w, -T * 0.6, -4 * w, -T + 2.4);
    c.closePath();
    surface(c, k, 'plate', k.col(o.cuirass), -6 * w, -T, 10 * w, -T * 0.08, T);
    const rx = 3.6 * w;
    ln(c, rx, -T + 2, rx + 0.8, -T * 0.12, rgba(tone(P, k.col(o.cuirass), 0.5), 0.8), 0.6);
    c.restore();
  }
  if (o.tabard) {
    // a surcoat in a colour, with a device on the chest
    c.save();
    torsoPath(c, o, T); c.clip();
    c.beginPath(); c.moveTo(-0.6 * w, -T + 3); c.lineTo(8.6 * w, -T + 4); c.lineTo(8 * w, 2); c.lineTo(-1.2 * w, 2); c.closePath();
    surface(c, k, 'cloth', k.col(o.tabard), -1 * w, -T + 3, 8.6 * w, 2, T);
    c.restore();
    if (o.device) device(c, k, o.device, 4.2 * w, -T * 0.6, 2.8);
  }
  if (o.strap) ln(c, -6 * w, -T + 3, 7 * w, -T * 0.2, rgba(k.col(o.strap)), 1.6);
  if (o.collar) {
    c.beginPath(); c.ellipse(0.8, -T + 0.6, 5.4 * w, 2.4, 0, 0, TAU);
    surface(c, k, o.collar.mat ?? 'cloth', k.col(o.collar.color), -5 * w, -T - 2, 6 * w, -T + 3, 3);
  }
  if (o.apron) {
    c.beginPath(); c.moveTo(0.2 * w, -T * 0.55); c.lineTo(7.8 * w, -T * 0.55); c.lineTo(8.6 * w, 8); c.quadraticCurveTo(4 * w, 9.4, -0.6 * w, 8); c.closePath();
    surface(c, k, o.apron.mat ?? 'cloth', k.col(o.apron.color), 0, -T * 0.55, 8.6 * w, 8, T * 0.55 + 8);
  }
  if (o.belt) {
    c.beginPath(); c.moveTo(-6.6 * w, -4); c.lineTo(7.1 * w, -4.4); c.lineTo(7.1 * w, -1.6); c.lineTo(-6.6 * w, -1.2); c.closePath();
    surface(c, k, 'leather', k.col(o.belt), -6.6 * w, -4.4, 7.1 * w, -1.2, 3);
    c.beginPath(); c.rect(4.2 * w, -4.6, 2.2, 3.4);
    c.strokeStyle = rgba(P.gold ?? P.btnGold); c.lineWidth = 0.6; c.stroke();
    if (o.pouch) {
      c.beginPath(); c.moveTo(-5.4 * w, -2.6); c.lineTo(-2.2 * w, -2.6); c.lineTo(-2.4 * w, 2.8); c.quadraticCurveTo(-3.8 * w, 3.8, -5.2 * w, 2.8); c.closePath();
      surface(c, k, 'leather', tone(P, k.col(o.belt), 0.15), -5.4 * w, -2.6, -2.2 * w, 3.6, 6);
    }
  }
}
torso.box = (o) => {
  const T = TORSO * (o.build.torso ?? 1);
  const w = o.build.w;
  return { x: -11 * w * (o.build.chest ?? 1) - 2, y: -T - 5, w: 23 * w * (o.build.chest ?? 1) + 4, h: T + 7 + (o.skirt?.len ?? 4) + (o.apron ? 8 : 0) };
};

function device(c, k, kind, x, y, r) {
  const P = k.P;
  const gold = P.gold ?? P.btnGold;
  switch (kind) {
    case 'sun': for (let i = 0; i < 8; i += 1) { const a = (i / 8) * TAU; ln(c, x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, x + Math.cos(a) * r, y + Math.sin(a) * r, rgba(gold), 0.6); } dot(c, x, y, r * 0.45, rgba(gold)); break;
    case 'cross': ln(c, x, y - r, x, y + r, rgba(gold), 1); ln(c, x - r * 0.7, y - r * 0.2, x + r * 0.7, y - r * 0.2, rgba(gold), 1); break;
    case 'tower': c.fillStyle = rgba(gold); c.fillRect(x - r * 0.5, y - r * 0.5, r, r * 1.4); c.fillRect(x - r * 0.7, y - r * 0.9, r * 0.35, r * 0.5); c.fillRect(x + r * 0.35, y - r * 0.9, r * 0.35, r * 0.5); break;
    case 'flame': c.beginPath(); c.moveTo(x, y - r); c.quadraticCurveTo(x + r, y, x, y + r); c.quadraticCurveTo(x - r, y, x, y - r); c.fillStyle = rgba(gold); c.fill(); break;
    case 'leaf': oval(c, x, y, r * 0.5, r, rgba(gold), 0.5); break;
    default: dot(c, x, y, r * 0.6, rgba(gold));
  }
}

/* --- the head: the neck's base at (0, 0), facing +x in three-quarter view --- */

function headShape(c) {
  c.beginPath();
  c.moveTo(-5.8, -6.8);
  c.bezierCurveTo(-7.4, -10.5, -6.6, -18.4, 0.4, -19.2);
  c.bezierCurveTo(5.6, -19.6, 7.6, -16.2, 7.5, -12.8);
  c.quadraticCurveTo(7.6, -11.4, 8.7, -9.4);       // the brow down to the nose
  c.quadraticCurveTo(8.9, -8.4, 7.8, -8.1);
  c.quadraticCurveTo(8.1, -6.6, 7.4, -6.0);        // the lips
  c.quadraticCurveTo(7.7, -4.4, 6.2, -3.6);        // the chin
  c.quadraticCurveTo(3.4, -2.6, 1.2, -4.0);        // the jaw
  c.quadraticCurveTo(-2.2, -4.4, -5.8, -6.8);
  c.closePath();
}

function hairBack(c, k, o) {
  const h = o.hair;
  if (!h || h.style === 'bald') return;
  const col = k.col(h.color);
  c.beginPath();
  if (h.style === 'long' || h.style === 'braid') {
    c.moveTo(-6.4, -15);
    c.quadraticCurveTo(-9.2, -6, -6.4, 3.6);
    c.lineTo(-1.2, 2);
    c.quadraticCurveTo(-2.8, -6, 0, -12);
    c.closePath();
  } else if (h.style === 'bun') {
    c.ellipse(-6.2, -15.6, 3.2, 3, 0, 0, TAU);
  } else if (h.style === 'pony') {
    c.moveTo(-6, -14); c.quadraticCurveTo(-10.6, -12, -9.4, -3.6); c.quadraticCurveTo(-7.4, -8, -4.8, -11.6); c.closePath();
  } else {
    return;
  }
  surface(c, k, 'cloth', col, -10, -17, 0, 4, 14);
}

function hairFront(c, k, o) {
  const h = o.hair;
  if (!h || h.style === 'bald') return;
  const col = k.col(h.color);
  c.beginPath();
  if (h.style === 'crop') {
    c.moveTo(-6.4, -9.5);
    c.bezierCurveTo(-7.6, -16, -3.6, -20.2, 1.6, -19.6);
    c.bezierCurveTo(5.6, -19.2, 7.6, -17, 7.4, -14.4);
    c.quadraticCurveTo(3.4, -16.6, -0.4, -15.4);
    c.quadraticCurveTo(-3, -12.6, -3.4, -8.6);
    c.closePath();
  } else {
    c.moveTo(-6.6, -8);
    c.bezierCurveTo(-8.4, -16, -4.2, -20.8, 1.8, -20.2);
    c.bezierCurveTo(6.4, -19.8, 8.4, -16.6, 7.8, -13.6);
    c.quadraticCurveTo(5.6, -15.8, 2.8, -15.2);
    c.quadraticCurveTo(0.8, -14.4, -0.6, -15);
    c.quadraticCurveTo(-2.6, -12, -2.6, -7.6);
    c.quadraticCurveTo(-4.6, -9.4, -6.6, -8);
    c.closePath();
  }
  surface(c, k, 'cloth', col, -8, -20.5, 8, -7, 14);
  c.save(); c.clip();
  for (let i = 0; i < 5; i += 1) ln(c, -5 + i * 2.4, -19.5, -6 + i * 2.2, -12, rgba(tone(k.P, col, i % 2 ? 0.3 : -0.4), 0.55), 0.45);
  c.restore();
}

function beard(c, k, o) {
  const b = o.beard;
  if (!b) return;
  const col = k.col(b.color ?? o.hair?.color ?? 'hair2');
  c.beginPath();
  if (b.style === 'stubble') {
    c.moveTo(0.6, -7.4); c.quadraticCurveTo(3.8, -5.4, 7.1, -6.6); c.quadraticCurveTo(7.4, -4.2, 6.1, -3.7);
    c.quadraticCurveTo(3.2, -2.8, 0.8, -4.2); c.closePath();
    c.fillStyle = rgba(col, 0.38); c.fill();
    return;
  }
  const long = b.style === 'long' ? 9 : b.style === 'full' ? 4.2 : 2;
  c.moveTo(-0.6, -8.6);
  c.quadraticCurveTo(1.2, -6.4, 4.4, -6.7);       // under the moustache
  c.quadraticCurveTo(6.4, -7.6, 8.1, -6.4);
  c.quadraticCurveTo(8.4, -3.4 + long * 0.3, 5.6, -2.2 + long);
  c.quadraticCurveTo(2.4, -1.6 + long, 0.6, -3.6);
  c.quadraticCurveTo(-0.6, -5.6, -0.6, -8.6);
  c.closePath();
  surface(c, k, 'cloth', col, -1, -9, 8.4, -1.6 + long, 8);
  ln(c, 4.6, -7.3, 8.2, -7.1, rgba(tone(k.P, col, -0.25)), 1.1);   // the moustache
}

function face(c, k, o) {
  const P = k.P;
  const skin = k.col(o.skin);
  const eyeC = k.col(o.eyes ?? 'hair1');
  const brow = k.col(o.hair?.color ?? o.beard?.color ?? 'hair2');
  if (o.glow) {
    // glowing eyes (the Gloom, golems)
    oval(c, 4, -11.6, 1.6, 0.9, rgba(k.col(o.glow)));
    oval(c, 7.2, -11.7, 1.1, 0.8, rgba(k.col(o.glow)));
    return;
  }
  // the ear, at the side of the head
  c.beginPath(); c.ellipse(-0.8, -10.4, 1.5, 2.3, 0.15, 0, TAU);
  surface(c, k, 'skin', tone(P, skin, -0.06), -2.4, -12.8, 0.8, -8, 4);
  ln(c, -0.5, -11.4, -0.9, -9.6, rgba(tone(P, skin, -0.4), 0.7), 0.4);
  // the eye sockets' shade, the eyes, lids and brows
  oval(c, 4.6, -11.5, 3.6, 1.6, rgba(tone(P, skin, -0.25), 0.4));
  c.beginPath(); c.ellipse(3.7, -11.5, 1.45, 0.82, -0.05, 0, TAU); c.fillStyle = rgba(mix(P.white, skin, 0.2)); c.fill();
  dot(c, 4.15, -11.45, 0.66, rgba(eyeC));
  dot(c, 4.35, -11.7, 0.2, rgba(P.white, 0.8));
  c.beginPath(); c.ellipse(7.15, -11.6, 0.8, 0.72, 0, 0, TAU); c.fillStyle = rgba(mix(P.white, skin, 0.25)); c.fill();
  dot(c, 7.35, -11.55, 0.5, rgba(eyeC));
  ln(c, 2.2, -12.2, 5.2, -12.35, rgba(tone(P, skin, -0.62)), 0.5);   // the upper lid
  ln(c, 6.4, -12.3, 7.9, -12.2, rgba(tone(P, skin, -0.62)), 0.45);
  ln(c, 1.8, -13.7, 5.4, -14.2, rgba(brow), 0.85);
  ln(c, 6.3, -14.1, 8.0, -13.6, rgba(brow), 0.75);
  // the nose: a shadow under it and down its side, a light on its ridge
  ln(c, 6.6, -10.9, 7.4, -8.9, rgba(tone(P, skin, -0.35), 0.7), 0.6);
  ln(c, 7.9, -11.6, 8.5, -9.6, rgba(tone(P, skin, 0.4), 0.7), 0.45);
  ln(c, 6.9, -8.2, 8.2, -8.3, rgba(tone(P, skin, -0.4), 0.6), 0.45);
  // the mouth, a cheek
  ln(c, 5.4, -6.4, 7.4, -6.6, rgba(mix(tone(P, skin, -0.5), P.flower1 ?? P.roof, 0.2)), 0.6);
  oval(c, 4.4, -8.4, 1.9, 1.2, rgba(mix(skin, P.flower1 ?? P.roof, 0.35), 0.25));
}

function head(c, k, o) {
  const skin = k.col(o.skin);
  // the neck
  c.beginPath(); c.moveTo(-2.4, 1); c.lineTo(-2.6, -5.5); c.lineTo(2.8, -5.5); c.lineTo(2.6, 1); c.closePath();
  surface(c, k, 'skin', tone(k.P, skin, -0.18), -2.6, -5.5, 2.8, 1, 6);
  if (o.headgear?.under) o.headgear.under(c, k, o);
  hairBack(c, k, o);
  headShape(c);
  surface(c, k, o.headMat ?? 'skin', skin, -7, -19.5, 8.8, -3, 16);
  face(c, k, o);
  beard(c, k, o);
  if (!o.headgear?.hides) hairFront(c, k, o);
  o.headgear?.draw(c, k, o);
}
head.box = (o) => ({ x: -14, y: -(o.headgear?.top ?? 26), w: 28, h: (o.headgear?.top ?? 26) + 4 + (o.beard?.style === 'long' ? 8 : 0) });

/* --- the cloak: hangs from the shoulders behind, at (0, 0) --- */

function cloak(c, k, o) {
  const L = o.cloak.len ?? 46;
  const col = k.col(o.cloak.color);
  c.beginPath();
  c.moveTo(-3, -1);
  c.quadraticCurveTo(-9, L * 0.3, -11.5, L);
  c.quadraticCurveTo(-4, L + 2.4, 3, L - 1);
  c.quadraticCurveTo(1.6, L * 0.4, 4, -1);
  c.closePath();
  surface(c, k, o.cloak.mat ?? 'cloth', col, -12, -1, 4, L, L);
  c.save(); c.clip();
  for (const fx of [-6, -2.5]) ln(c, fx * 0.4, 4, fx, L, rgba(tone(k.P, col, -0.5), 0.5), 0.8);
  ln(c, 2.2, 3, 1.2, L * 0.8, rgba(tone(k.P, col, 0.35), 0.5), 0.7);
  c.restore();
  if (o.cloak.fur) {
    c.beginPath(); c.ellipse(0, 1, 6.4, 3.2, 0, 0, TAU);
    surface(c, k, 'fur', k.col(o.cloak.fur), -6, -2, 6, 4, 6);
  }
}
cloak.box = (o) => ({ x: -14, y: -5, w: 21, h: (o.cloak.len ?? 46) + 9 });

/* --- what's carried on the back: at the torso's upper back --- */

function backItem(c, k, o) {
  const P = k.P;
  if (o.back === 'quiver') {
    c.save(); c.rotate(0.35);
    c.beginPath(); c.moveTo(-2.4, -6); c.lineTo(2.4, -6); c.lineTo(2, 14); c.lineTo(-2, 14); c.closePath();
    surface(c, k, 'leather', k.col('leather'), -2.4, -6, 2.4, 14, 20);
    for (const dx of [-1.4, 0, 1.4]) {
      ln(c, dx, -6, dx + 0.4, -12, rgba(k.col('wood')), 0.6);
      c.beginPath(); c.moveTo(dx + 0.4, -12); c.lineTo(dx - 0.6, -15); c.lineTo(dx + 1.4, -15); c.closePath(); c.fillStyle = rgba(P.white, 0.85); c.fill();
    }
    c.restore();
  } else if (o.back === 'pack') {
    c.beginPath(); rrect(c, -5, -4, 7, 12, 2);
    surface(c, k, 'cloth', k.col('cloth5'), -5, -4, 2, 8, 12);
  } else if (o.back === 'fur') {
    c.beginPath(); c.ellipse(-2, 4, 6, 10, 0.2, 0, TAU);
    surface(c, k, 'fur', k.col('cloth10'), -8, -6, 4, 14, 20);
  }
}
backItem.box = () => ({ x: -12, y: -18, w: 20, h: 36 });

/* ================================================================ items == */

// Held things, in the hand's frame: the grip at (0, 0), +y the way the item
// points. A figure's pose gives each its angle (absolute, like a bone's).
const ITEMS = {
  sword: {
    box: { x: -4, y: -6, w: 8, h: 44 },
    draw(c, k, it) {
      const L = it.len ?? 34;
      const steel = k.col('steel');
      c.beginPath(); c.moveTo(-1.5, 4.2); c.lineTo(-1.2, L); c.lineTo(0, L + 3.2); c.lineTo(1.2, L); c.lineTo(1.5, 4.2); c.closePath();
      surface(c, k, 'plate', steel, -1.5, 4, 1.5, L + 3, L);
      ln(c, 0, 5, 0, L - 1, rgba(tone(k.P, steel, -0.35), 0.6), 0.35);   // the fuller
      c.beginPath(); c.rect(-3.6, 2.4, 7.2, 1.8); surface(c, k, 'plate', k.col(it.hilt ?? 'gold'), -3.6, 2.4, 3.6, 4.2, 2);
      c.beginPath(); c.rect(-0.9, -3.6, 1.8, 6); surface(c, k, 'leather', k.col('leather'), -0.9, -3.6, 0.9, 2.4, 6);
      dot(c, 0, -4.3, 1.2, rgba(k.col(it.hilt ?? 'gold')));
    },
  },
  longsword: { box: { x: -5, y: -10, w: 10, h: 56 }, draw: (c, k, it) => ITEMS.sword.draw(c, k, { ...it, len: 44 }) },
  dagger: {
    box: { x: -3, y: -4, w: 6, h: 18 },
    draw(c, k) {
      const steel = k.col('steel');
      c.beginPath(); c.moveTo(-1.1, 2.6); c.lineTo(0, 13); c.lineTo(1.1, 2.6); c.closePath();
      surface(c, k, 'plate', steel, -1.1, 2.6, 1.1, 13, 10);
      c.beginPath(); c.rect(-2.4, 1.6, 4.8, 1.2); c.fillStyle = rgba(k.col('steelDark')); c.fill();
      c.beginPath(); c.rect(-0.7, -2.6, 1.4, 4.4); c.fillStyle = rgba(k.col('leatherDark')); c.fill();
    },
  },
  spear: {
    box: { x: -4, y: -28, w: 8, h: 80 },
    draw(c, k) {
      c.beginPath(); c.rect(-0.8, -26, 1.6, 66); surface(c, k, 'cloth', k.col('wood'), -0.8, -26, 0.8, 40, 66);
      const steel = k.col('steel');
      c.beginPath(); c.moveTo(-1.8, 40); c.quadraticCurveTo(-2.2, 45, 0, 51); c.quadraticCurveTo(2.2, 45, 1.8, 40); c.closePath();
      surface(c, k, 'plate', steel, -2.2, 40, 2.2, 51, 11);
    },
  },
  axe: {
    box: { x: -10, y: -6, w: 20, h: 40 },
    draw(c, k) {
      c.beginPath(); c.rect(-0.9, -4, 1.8, 36); surface(c, k, 'cloth', k.col('wood'), -0.9, -4, 0.9, 32, 36);
      const steel = k.col('steel');
      c.beginPath(); c.moveTo(0.8, 24); c.quadraticCurveTo(8.4, 22, 9.2, 26.5); c.quadraticCurveTo(9.4, 31, 8.6, 35); c.quadraticCurveTo(6, 31, 0.8, 31.5); c.closePath();
      surface(c, k, 'plate', steel, 0.8, 22, 9.4, 35, 13);
    },
  },
  hammer: {
    box: { x: -6, y: -4, w: 12, h: 22 },
    draw(c, k) {
      c.beginPath(); c.rect(-0.8, -3, 1.6, 18); surface(c, k, 'cloth', k.col('wood'), -0.8, -3, 0.8, 15, 18);
      c.beginPath(); c.rect(-4.4, 13.4, 8.8, 3.6); surface(c, k, 'plate', k.col('steelDark'), -4.4, 13.4, 4.4, 17, 4);
    },
  },
  maul: {
    box: { x: -9, y: -8, w: 18, h: 50 },
    draw(c, k, it) {
      c.beginPath(); c.rect(-1.3, -6, 2.6, 40); surface(c, k, 'cloth', k.col('wood'), -1.3, -6, 1.3, 34, 40);
      c.beginPath(); rrect(c, -7.6, 31, 15.2, 10, 2);
      surface(c, k, it.mat ?? 'stone', k.col(it.head ?? 'stone'), -7.6, 31, 7.6, 41, 10);
    },
  },
  club: {
    box: { x: -6, y: -4, w: 12, h: 34 },
    draw(c, k) {
      c.beginPath(); c.moveTo(-1.1, -3); c.lineTo(1.1, -3); c.quadraticCurveTo(4.6, 18, 3.8, 29); c.quadraticCurveTo(0, 31.6, -3.8, 29); c.quadraticCurveTo(-4.6, 18, -1.1, -3); c.closePath();
      surface(c, k, 'leather', k.col('wood'), -4.6, -3, 4.6, 31, 32);
    },
  },
  staff: {
    box: { x: -8, y: -24, w: 16, h: 84 },
    draw(c, k, it) {
      c.beginPath(); c.moveTo(-1, -22); c.lineTo(1, -22); c.lineTo(1.2, 46); c.quadraticCurveTo(0, 48, -1.2, 46); c.closePath();
      surface(c, k, 'leather', k.col('wood'), -1.2, -22, 1.2, 48, 70);
      if (it.top === 'crook') {
        c.strokeStyle = rgba(k.col('woodDark')); c.lineWidth = 2;
        c.beginPath(); c.arc(-3, 46, 3.6, 0, Math.PI); c.stroke();
      } else if (it.top) {
        // a setting and a stone at the head
        c.beginPath(); c.moveTo(-3, 45); c.quadraticCurveTo(-4, 51, 0, 55); c.quadraticCurveTo(4, 51, 3, 45); c.closePath();
        surface(c, k, 'plate', k.col('gold'), -4, 45, 4, 55, 10);
        c.beginPath(); c.ellipse(0, 51.5, 2.4, 3, 0, 0, TAU);
        c.fillStyle = rgba(k.col(it.top)); c.fill();
        dot(c, -0.8, 50.4, 0.8, rgba(k.P.white, 0.85));
      }
    },
    tip: 52,
  },
  bow: {
    // the stave lies across the arm (along x), its belly toward the archer;
    // the string is drawn live, from the tips to the drawing hand
    box: { x: -27, y: -6, w: 54, h: 12 },
    draw(c, k) {
      const wood = k.col('wood');
      c.lineCap = 'round';
      c.strokeStyle = rgba(edgeOf(k.P, wood)); c.lineWidth = 2.6;
      c.beginPath(); c.moveTo(-24, -2.6); c.quadraticCurveTo(-13, 3.2, 0, 2.2); c.quadraticCurveTo(13, 3.2, 24, -2.6); c.stroke();
      c.strokeStyle = rgba(wood); c.lineWidth = 1.7; c.stroke();
      c.strokeStyle = rgba(tone(k.P, wood, k.L < 0 ? 0.45 : -0.3)); c.lineWidth = 0.5;
      c.beginPath(); c.moveTo(-22, -1.4); c.quadraticCurveTo(-12, 3, -2, 2.4); c.stroke();
      c.beginPath(); c.rect(-2.4, 0.4, 4.8, 3.4); c.fillStyle = rgba(k.col('leatherDark')); c.fill();
    },
    tips: [[-24, -2.6], [24, -2.6]],
  },
  shield: {
    box: { x: -2, y: -14, w: 10, h: 28 },
    // held on the forearm, its face to the viewer: a heater shield
    draw(c, k, it) {
      const face1 = k.col(it.color ?? 'cloth1');
      const s = it.size ?? 1;
      c.save(); c.scale(s, s);
      c.beginPath();
      c.moveTo(-1, -11); c.lineTo(7.4, -11.6); c.quadraticCurveTo(8.2, 2, 3.2, 12.6); c.quadraticCurveTo(-1.6, 4, -1, -11); c.closePath();
      surface(c, k, 'cloth', face1, -1.6, -11.6, 8.2, 12.6, 24);
      c.lineWidth = 1.1; c.strokeStyle = rgba(k.col(it.rim ?? 'steel')); c.stroke();
      if (it.device) device(c, k, it.device, 3.4, -2.6, 3);
      ln(c, 0.2, -10, 1.6, 6, rgba(k.P.white, 0.25), 0.7);
      c.restore();
    },
  },
  round: {
    box: { x: -14, y: -14, w: 28, h: 28 },
    draw(c, k, it) {
      const face1 = k.col(it.color ?? 'cloth2');
      const r = 10 * (it.size ?? 1);
      c.beginPath(); c.ellipse(2, 0, r * 0.7, r, 0, 0, TAU);
      surface(c, k, 'leather', face1, 2 - r * 0.7, -r, 2 + r * 0.7, r, r * 2);
      c.save(); c.clip();
      for (let i = -3; i <= 3; i += 1) ln(c, 2 + i * r * 0.2, -r, 2 + i * r * 0.2, r, rgba(tone(k.P, face1, -0.35), 0.5), 0.4);
      c.restore();
      c.lineWidth = 1.3; c.strokeStyle = rgba(k.col(it.rim ?? 'steel')); c.beginPath(); c.ellipse(2, 0, r * 0.7, r, 0, 0, TAU); c.stroke();
      c.beginPath(); c.ellipse(2.4, 0, r * 0.2, r * 0.26, 0, 0, TAU); surface(c, k, 'plate', k.col('steel'), 1, -3, 4, 3, 5);
    },
  },
  bomb: {
    box: { x: -8, y: -6, w: 16, h: 20 },
    draw(c, k, it) {
      const r = it.r ?? 5;
      c.beginPath(); c.arc(0, r + 1, r, 0, TAU);
      surface(c, k, 'plate', k.col('steelDark'), -r, 1, r, r * 2 + 1, r * 2);
      ln(c, r * 0.5, 1.2, r * 0.9, -2.4, rgba(k.col('linen')), 0.8);
    },
    fuse: [5 * 0.9, -2.4],
  },
  lantern: {
    box: { x: -5, y: -2, w: 10, h: 16 },
    draw(c, k) {
      ln(c, 0, 0, 0, 3, rgba(k.col('steelDark')), 0.6);
      c.beginPath(); c.rect(-3, 3, 6, 8); surface(c, k, 'plate', k.col('gold'), -3, 3, 3, 11, 8);
      c.beginPath(); c.rect(-2, 4.4, 4, 5.2); c.fillStyle = rgba(k.P.fireCore ?? k.P.glow); c.fill();
    },
    tip: 7,
  },
  torch: {
    box: { x: -3, y: -3, w: 6, h: 16 },
    draw(c, k) {
      c.beginPath(); c.rect(-0.9, -2, 1.8, 13); surface(c, k, 'leather', k.col('woodDark'), -0.9, -2, 0.9, 11, 13);
      c.beginPath(); c.ellipse(0, 11.6, 1.6, 1.4, 0, 0, TAU); c.fillStyle = rgba(k.col('leatherDark')); c.fill();
    },
    tip: 13,
  },
  hoe: {
    box: { x: -6, y: -14, w: 12, h: 46 },
    draw(c, k) {
      c.beginPath(); c.rect(-0.7, -12, 1.4, 40); surface(c, k, 'cloth', k.col('wood'), -0.7, -12, 0.7, 28, 40);
      c.beginPath(); c.moveTo(0, 27); c.lineTo(5.2, 27.4); c.lineTo(5, 30.6); c.lineTo(0, 29); c.closePath();
      surface(c, k, 'plate', k.col('steelDark'), 0, 27, 5.2, 30.6, 3);
    },
  },
  broom: {
    box: { x: -6, y: -14, w: 12, h: 46 },
    draw(c, k) {
      c.beginPath(); c.rect(-0.7, -12, 1.4, 36); surface(c, k, 'cloth', k.col('wood'), -0.7, -12, 0.7, 24, 36);
      c.beginPath(); c.moveTo(-1.6, 23); c.lineTo(1.6, 23); c.lineTo(4, 31); c.lineTo(-4, 31); c.closePath();
      surface(c, k, 'cloth', k.col('cloth3'), -4, 23, 4, 31, 8);
    },
  },
  book: {
    box: { x: -6, y: -2, w: 12, h: 10 },
    draw(c, k) {
      c.beginPath(); c.rect(-4.4, 0, 8.8, 6); surface(c, k, 'leather', k.col('cloth1'), -4.4, 0, 4.4, 6, 6);
      c.beginPath(); c.rect(-3.8, 0.6, 7.6, 1.2); c.fillStyle = rgba(k.col('linen')); c.fill();
    },
  },
  loaf: {
    box: { x: -6, y: -3, w: 12, h: 8 },
    draw(c, k) {
      c.beginPath(); c.ellipse(0, 1.6, 4.6, 2.4, 0, 0, TAU); surface(c, k, 'leather', k.col('cloth3'), -4.6, -1, 4.6, 4, 5);
      for (const x of [-2, 0, 2]) ln(c, x, 0.4, x + 0.8, 2.6, rgba(tone(k.P, k.col('cloth3'), -0.4)), 0.4);
    },
  },
  weights: {
    box: { x: -12, y: -4, w: 24, h: 8 },
    draw(c, k) {
      ln(c, -9, 0, 9, 0, rgba(k.col('steelDark')), 1);
      for (const x of [-9, 9]) { c.beginPath(); c.ellipse(x, 0, 1.4, 3.2, 0, 0, TAU); surface(c, k, 'plate', k.col('steelDark'), x - 1.4, -3.2, x + 1.4, 3.2, 6); }
    },
  },
  pick: {
    box: { x: -8, y: -4, w: 16, h: 34 },
    draw(c, k) {
      c.beginPath(); c.rect(-0.8, -2, 1.6, 28); surface(c, k, 'cloth', k.col('wood'), -0.8, -2, 0.8, 26, 28);
      c.beginPath(); c.moveTo(-7, 24.4); c.quadraticCurveTo(0, 22, 7, 24.4); c.quadraticCurveTo(0, 25.6, -7, 24.4); c.closePath();
      surface(c, k, 'plate', k.col('steelDark'), -7, 22, 7, 26, 4);
    },
  },
  flame: { box: { x: -1, y: -1, w: 2, h: 2 }, draw() {}, tip: 4 },   // an empty hand that holds a live flame
  tower: {
    // a great tower shield, face to the viewer
    box: { x: -4, y: -24, w: 18, h: 44 },
    draw(c, k, it) {
      const col = k.col(it.color ?? 'stoneDark');
      c.beginPath(); rrect(c, -2, -22, 14, 40, 3);
      surface(c, k, 'plate', col, -2, -22, 12, 18, 40);
      c.lineWidth = 1; c.strokeStyle = rgba(k.col(it.rim ?? 'steelDark'));
      c.beginPath(); rrect(c, -0.6, -20.6, 11.2, 37.2, 2.4); c.stroke();
      if (it.eye) { c.beginPath(); c.ellipse(5, -3, 2.6, 1.8, 0, 0, TAU); c.fillStyle = rgba(k.col(it.eye)); c.fill(); }
    },
  },
  claws: {
    box: { x: -5, y: -2, w: 10, h: 10 },
    draw(c, k, it) {
      const col = k.col(it.color ?? 'linen');
      for (const x of [-2.4, 0, 2.4]) { c.beginPath(); c.moveTo(x - 0.8, 1); c.quadraticCurveTo(x + 0.4, 5, x + 1.6, 7); c.quadraticCurveTo(x + 0.4, 3.6, x + 0.8, 1); c.closePath(); c.fillStyle = rgba(col); c.fill(); }
    },
  },
};

/* ================================================================ looks == */

// Colour names a look may use: palette keys (any P key) or these, which
// read the character tokens.
const NAMED = {
  steel: 'steel', steelLight: 'steelLight', steelDark: 'steelDark',
  leather: 'leather', leatherDark: 'leatherDark', linen: 'linen',
  wood: 'wood', woodDark: 'woodDark', woodLight: 'woodLight', gold: 'gold', stone: 'stone',
};

/** Completes a look with its defaults, once. */
function prepare(o) {
  if (o.ready) return o;
  o.build = { w: 1, limbs: 1, arms: 1, torso: 1, chest: 1, ...o.build };
  o.sleeve = o.sleeve ?? { mat: 'cloth', color: o.body.color };
  o.cuff = o.cuff ?? o.sleeve;
  o.thigh = o.thigh ?? { mat: 'cloth', color: 'cloth5' };
  o.shin = o.shin ?? { mat: 'leather', color: o.boot ?? 'leatherDark' };
  o.ready = true;
  return o;
}

/* ============================================================ the atlas == */

// The parts a look is made of, in atlas order. Far limbs are their own
// entries, painted a little into the shade.
const LIMBS = [
  ['upperArm', upperArm], ['foreArm', foreArm], ['thigh', thigh], ['shin', shin], ['foot', foot],
];

function partsOf(o) {
  if (o.parts) return o.parts;
  const list = [];
  for (const far of [true, false]) for (const [name, fn] of LIMBS) list.push({ name: name + (far ? 'F' : 'N'), fn, far, box: fn.box(o) });
  list.push({ name: 'torso', fn: torso, far: false, box: torso.box(o) });
  list.push({ name: 'head', fn: head, far: false, box: head.box(o) });
  if (o.cloak) list.push({ name: 'cloak', fn: cloak, far: false, box: cloak.box(o) });
  if (o.back) list.push({ name: 'back', fn: backItem, far: false, box: backItem.box(o) });
  for (const [slot, it] of [['main', o.main], ['off', o.off]]) {
    if (!it) continue;
    const item = ITEMS[it.kind];
    if (!item) continue;
    list.push({ name: slot, fn: (c, k) => item.draw(c, k, it), far: slot === 'off' && !it.front, box: item.box, item });
  }
  // lay them out in a row, a little apart
  let x = 0;
  let h = 0;
  for (const p of list) { p.ax = x; x += p.box.w + 2; h = Math.max(h, p.box.h); }
  o.parts = list;
  o.partBy = Object.fromEntries(list.map((p) => [p.name, p]));
  o.atlasW = x;
  o.atlasH = h;
  return list;
}

/** The painting context for one look, light side and shade. */
function ctxFor(P, L, far) {
  return {
    P, L, far,
    col(name) {
      let c = P[NAMED[name] ?? name];
      if (!c) c = P.stone;
      return far ? tone(P, c, -0.22) : c;
    },
  };
}

function paintAtlas(c, P, o, L) {
  for (const p of o.parts) {
    c.save();
    c.translate(p.ax - p.box.x, -p.box.y);
    p.fn(c, ctxFor(P, L, p.far), o);
    c.restore();
  }
}

/* ============================================================= drawing == */

let current = null;   // the atlas for the figure being drawn
let directK = null;
const M = { a: 1, b: 0 };

function part(c, name, x, y, angle, sx = 1) {
  const p = current.o.partBy[name];
  if (!p) return;
  c.save();
  c.translate(x, y);
  if (angle) c.rotate(-angle);
  if (sx !== 1) c.scale(sx, 1);
  const e = current.entry;
  if (e && e.canvas && e.canvas.width) {
    const b = e.bucket;
    c.drawImage(e.canvas, p.ax * b, 0, p.box.w * b, p.box.h * b, p.box.x, p.box.y, p.box.w, p.box.h);
  } else {
    // no atlas to be had (a portrait, or a phone out of memory): paint it straight on
    p.fn(c, directK.far !== p.far ? (directK = ctxFor(current.P, current.L, p.far)) : directK, current.o);
  }
  c.restore();
}

/** Where a point in a hand's item frame ends up, for strings and glows. */
function itemPoint(hx, hy, angle, px, py, out) {
  const s = Math.sin(-angle);
  const co = Math.cos(-angle);
  out.x = hx + px * co - py * s;
  out.y = hy + px * s + py * co;
  return out;
}
const TIP = { x: 0, y: 0 };
const TIP2 = { x: 0, y: 0 };

/**
 * Draws a jointed figure standing on (0, 0) of the current transform, one
 * unit to the pixel (the caller scales). Returns nothing; S holds the pose.
 */
export function drawRig(c, o, P, {
  anim = 'idle', phase = 0, t = 0, seed = 0, dist = null, facing = 1, scale = 1, direct = false, work = null, show = null,
} = {}) {
  prepare(o);
  partsOf(o);
  const L = facing < 0 ? 1 : -1;
  // the size of a unit on the device decides the atlas's resolution
  const m = c.getTransform();
  const px = Math.hypot(m.a, m.b) * scale;
  let entry = null;
  if (!direct) {
    const bucket = bucketFor(px);
    entry = sprite(`rig:${P.id}:${o.id}:${L}`, bucket, { x: 0, y: 0, w: o.atlasW, h: o.atlasH }, (cc) => paintAtlas(cc, P, o, L));
  }
  current = { o, P, L, entry };
  directK = ctxFor(P, L, false);

  const s = solve(o, anim, phase, t, seed, dist, work);
  const h = o.build.h ?? 1;
  c.save();
  if (s.alpha < 1) c.globalAlpha *= s.alpha;
  c.scale(facing * h, h);
  if (s.fall) {
    // the fall: back, round the heels, onto the ground
    c.translate(-4 * s.fall, s.sink);
    c.rotate(-s.fall * 1.45);
  }

  // cloak and pack, behind everything
  if (o.cloak) part(c, 'cloak', s.neck.x - 1.5, s.neck.y + 2, -(s.lean * 0.6) - s.cloak * 0.55 - Math.sin(t * 2.6 + seed) * 0.03 * (1 + s.cloak * 3));
  if (o.back) part(c, 'back', s.neck.x - 4, s.neck.y + 8, s.lean);

  // the far arm, and what it holds when that's behind the body
  const offBehind = o.off && !o.off.front;
  if (offBehind && o.off.kind !== 'bow') part(c, 'off', s.haF.x, s.haF.y, s.fa);
  part(c, 'upperArmF', s.shF.x, s.shF.y, s.fu);
  part(c, 'foreArmF', s.elF.x, s.elF.y, s.fu + s.fe);
  if (offBehind && o.off.kind === 'bow') bow(c, o, P, s);

  // the legs: far, then near
  part(c, 'thighF', s.hipF.x, s.hipF.y, s.legF.thigh);
  part(c, 'shinF', s.legF.kx, s.legF.ky, s.legF.shin);
  part(c, 'footF', s.legF.ax, s.legF.ay, -s.legF.foot);
  part(c, 'thighN', s.hipN.x, s.hipN.y, s.legN.thigh);
  part(c, 'shinN', s.legN.kx, s.legN.ky, s.legN.shin);
  part(c, 'footN', s.legN.ax, s.legN.ay, -s.legN.foot);

  if (o.robe) robe(c, o, P, s, L);
  // torso and head point up: their angle turns the other way round
  part(c, 'torso', s.px, s.py, -s.lean);
  part(c, 'head', s.neck.x, s.neck.y, -(s.lean * 0.5 + s.head));
  if (s.blink && px > 1.1 && !o.glow && !o.headgear?.hides) blink(c, o, P, s);

  // a shield held in front of the body
  if (o.off && o.off.front) part(c, 'off', s.haF.x, s.haF.y, s.fa);

  // the near arm, with what it holds under the fist
  if (o.main && !(o.main.kind === 'bomb' && s.thrown)) part(c, 'main', s.haN.x, s.haN.y, s.ia);
  part(c, 'upperArmN', s.shN.x, s.shN.y, s.nu);
  part(c, 'foreArmN', s.elN.x, s.elN.y, s.nu + s.ne);
  if (s.nock && o.off?.kind === 'bow') arrow(c, P, s, o);

  // what glows
  glows(c, o, P, s, t, seed);
  c.restore();
}

function blink(c, o, P, s) {
  c.save();
  c.translate(s.neck.x, s.neck.y);
  c.rotate(s.lean * 0.5 + s.head);
  const skin = P[o.skin] ?? P.stone;
  ln(c, 2.4, -11.5, 5.1, -11.5, rgba(tone(P, skin, -0.1)), 1.5);
  ln(c, 6.5, -11.6, 7.9, -11.6, rgba(tone(P, skin, -0.1)), 1.3);
  c.restore();
}

/** A robe to the ankles, its hem following the feet. Drawn live (its shape moves with the stride). */
function robe(c, o, P, s, L) {
  const col = P[o.robe.color] ?? P.stone;
  const w = o.build.w;
  const top = s.py - 6;
  const front = Math.max(s.legN.ax, s.legF.ax) + 5.6;
  const back = Math.min(s.legN.ax, s.legF.ax) - 5;
  const hem = -1.2;
  c.beginPath();
  c.moveTo(s.px - 6.4 * w, top);
  c.lineTo(s.px + 7 * w, top);
  c.quadraticCurveTo(front + 1, (top + hem) * 0.5, front, hem);
  c.quadraticCurveTo((front + back) / 2, hem + 2.2, back, hem + 0.4);
  c.quadraticCurveTo(back - 1.4, (top + hem) * 0.5, s.px - 6.4 * w, top);
  c.closePath();
  const g = c.createLinearGradient(L < 0 ? back : front, top, L < 0 ? front : back, hem);
  g.addColorStop(0, rgba(tone(P, col, 0.3)));
  g.addColorStop(0.45, rgba(col));
  g.addColorStop(1, rgba(tone(P, col, -0.45)));
  c.fillStyle = g;
  c.fill();
  c.lineWidth = 0.9; c.lineJoin = 'round';
  c.strokeStyle = rgba(edgeOf(P, col));
  c.stroke();
  // folds from the waist to the hem
  c.save(); c.clip();
  for (const f of [0.25, 0.55, 0.8]) {
    const x = back + (front - back) * f;
    ln(c, s.px + (f - 0.4) * 8, top + 3, x, hem, rgba(tone(P, col, -0.5), 0.45), 0.7);
  }
  if (o.robe.trim) ln(c, back, hem - 0.6, front, hem - 0.6, rgba(P[o.robe.trim] ?? P.gold), 1.4);
  c.restore();
}

/** The bow in the far hand, and its string to the near hand while it's drawn. */
function bow(c, o, P, s) {
  part(c, 'off', s.haF.x, s.haF.y, s.fa);
  const tips = ITEMS.bow.tips;
  const a = itemPoint(s.haF.x, s.haF.y, s.fa, tips[0][0], tips[0][1], TIP);
  const b = itemPoint(s.haF.x, s.haF.y, s.fa, tips[1][0], tips[1][1], TIP2);
  c.strokeStyle = rgba(P.linen ?? P.white, 0.9);
  c.lineWidth = 0.45;
  c.beginPath();
  c.moveTo(a.x, a.y);
  if (s.bow > 0.02 || s.nock) {
    // drawn back to the hand (or resting on the nock)
    const k = Math.max(s.bow, 0.08);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    c.lineTo(mx + (s.haN.x - mx) * k, my + (s.haN.y - my) * k);
  }
  c.lineTo(b.x, b.y);
  c.stroke();
}

function arrow(c, P, s, o) {
  const mx = s.haF.x;
  const my = s.haF.y;
  const k = Math.max(s.bow, 0.08);
  const ex = mx + (s.haN.x - mx) * k;
  const ey = my + (s.haN.y - my) * k;
  const dx = mx - ex;
  const dy = my - ey;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const len = 26;
  ln(c, ex, ey, ex + ux * len, ey + uy * len, rgba(P.wood), 0.8);
  c.fillStyle = rgba(P.steel);
  c.beginPath();
  c.moveTo(ex + ux * (len + 3), ey + uy * (len + 3));
  c.lineTo(ex + ux * len - uy * 1.2, ey + uy * len + ux * 1.2);
  c.lineTo(ex + ux * len + uy * 1.2, ey + uy * len - ux * 1.2);
  c.closePath(); c.fill();
  ln(c, ex - uy * 1, ey + ux * 1, ex + ux * 3 - uy * 1, ey + uy * 3 + ux * 1, rgba(P.linen ?? P.white, 0.9), 0.6);
}

function glows(c, o, P, s, t, seed) {
  const it = o.main;
  const flicker = 1 + Math.sin(t * 13 + seed) * 0.08;
  if (it?.kind === 'staff' && it.top && it.top !== 'crook') {
    const p = itemPoint(s.haN.x, s.haN.y, s.ia, 0, 51.5, TIP);
    const r = (5 + s.glow * 10) * flicker;
    blob(c, p.x, p.y, r, r, P[it.top] ?? P.magic, 0.45 + s.glow * 0.4);
    if (s.glow > 0.3) blob(c, p.x, p.y, r * 0.45, r * 0.45, P.white, 0.6 * s.glow);
  }
  if (it?.kind === 'flame' || o.fireHand) {
    const p = s.haN;
    const r = (4 + s.glow * 7) * flicker;
    blob(c, p.x + 1, p.y - 3, r * 1.4, r * 1.6, P.fire, 0.75);
    blob(c, p.x + 1, p.y - 3, r * 0.6, r * 0.7, P.fireCore, 0.95);
  }
  if (it?.kind === 'lantern' || o.off?.kind === 'lantern') {
    const hand = it?.kind === 'lantern' ? s.haN : s.haF;
    blob(c, hand.x, hand.y + 7, 7 * flicker + s.glow * 6, 7 * flicker + s.glow * 6, P.glow, 0.45 + s.glow * 0.3);
  }
  if (it?.kind === 'torch') {
    const p = itemPoint(s.haN.x, s.haN.y, s.ia, 0, 14, TIP);
    blob(c, p.x, p.y, 6 * flicker, 7.5 * flicker, P.fire, 0.8);
    blob(c, p.x, p.y + 0.5, 3 * flicker, 3.6 * flicker, P.fireCore, 0.95);
  }
  if (it?.kind === 'bomb' && !s.thrown) {
    const p = itemPoint(s.haN.x, s.haN.y, s.ia, 2.4, -2.6, TIP);
    blob(c, p.x, p.y, 2.2 * flicker * 1.4, 2.2 * flicker * 1.4, P.fireCore, 0.9);
  }
  if (o.halo) {
    const n = s.neck;
    blob(c, n.x + 1, n.y - 12, 13 + s.glow * 5, 13 + s.glow * 5, P.glow, 0.25 + s.glow * 0.35);
  }
  if (s.glow > 0.05 && o.attack === 'heal') {
    blob(c, s.haN.x, s.haN.y - 4, 8 * s.glow, 8 * s.glow, P.glow, 0.6);
  }
}

/* ================================================================ looks == */

/**
 * Villagers: each one different, picked from a curated wardrobe by a seed
 * (the villager's own), and dressed for the job. Same seed, same person.
 */
const SKINS = ['skin1', 'skin2', 'skin3', 'skin4', 'skin5', 'skin6'];
const HAIRS = ['hair1', 'hair2', 'hair3', 'hair4', 'hair5', 'hair6'];
const CLOTHS = ['cloth1', 'cloth2', 'cloth3', 'cloth4', 'cloth5', 'cloth6', 'cloth7', 'cloth8', 'cloth9', 'cloth10'];
const STYLES = ['short', 'crop', 'long', 'bun', 'pony', 'braid', 'bald', 'short'];
const looks = new Map();

export function villagerLook(seed, role = 'villager', held = null) {
  const key = `${seed}:${role}:${held}`;
  let o = looks.get(key);
  if (o) return o;
  const r = (k) => hash2(seed * 7.13 + k, k * 3.1 + seed * 0.37);
  const pick = (list, k) => list[Math.floor(r(k) * list.length) % list.length];
  const kid = role === 'kid';
  const skin = pick(SKINS, 1);
  const hair = r(2) > 0.85 && !kid ? 'hair6' : pick(HAIRS.slice(0, 5), 3);
  const style = kid ? pick(['short', 'crop', 'pony', 'braid'], 4) : pick(STYLES, 4);
  const body = pick(CLOTHS, 5);
  let legs = pick(['cloth5', 'cloth7', 'cloth9', 'cloth10', 'cloth4'], 6);
  if (legs === body) legs = 'cloth5';
  const stout = r(7);
  o = {
    id: `v${Math.floor(seed * 100000)}-${role}-${held}`,
    skin, eyes: r(8) > 0.7 ? 'hair3' : 'hair1',
    hair: { style, color: hair },
    beard: !kid && style !== 'long' && style !== 'bun' && style !== 'braid' && r(9) > 0.55 ? { style: pick(['stubble', 'short', 'full'], 10), color: hair } : null,
    build: {
      h: kid ? 0.84 : 0.92 + r(11) * 0.14,
      w: kid ? 0.82 : 0.88 + stout * 0.28,
      limbs: kid ? 0.82 : 0.9 + stout * 0.18,
      chest: 1 + stout * 0.08,
    },
    body: { mat: 'cloth', color: body },
    sleeve: { mat: 'cloth', color: r(12) > 0.5 ? body : 'linen' },
    thigh: { mat: 'cloth', color: legs },
    shin: { mat: 'leather', color: 'leatherDark' },
    boot: r(13) > 0.4 ? 'leatherDark' : 'leather',
    skirt: { color: body, len: 8 + r(14) * 6 },
    belt: r(15) > 0.3 ? 'leather' : null,
    pouch: r(16) > 0.6,
    hold: { nu: 0.08, ne: 0.25, fu: -0.05, fe: 0.3, ia: 0.3, fa: 0 },
    attack: 'hammer',
    swing: 1,
  };
  // long dresses for some, by the seed
  if (!kid && r(17) > 0.62) { o.robe = { color: body }; o.skirt = null; }
  // hats and headwear
  const hat = r(18);
  if (role === 'farmer' || (role === 'villager' && hat > 0.86)) o.headgear = HATS.straw;
  else if (role === 'miner') o.headgear = HATS.cap;
  else if (role === 'baker') { o.headgear = HATS.coif; o.apron = { color: 'linen' }; }
  else if (role === 'smith') { o.apron = { mat: 'leather', color: 'leather' }; o.sleeve = { mat: 'skin', color: skin }; o.cuff = o.sleeve; }
  else if (role === 'builder') { o.headgear = r(19) > 0.5 ? HATS.cap : null; o.strap = 'leather'; }
  else if (role === 'merchant') { o.headgear = HATS.hat; o.cloak = { color: pick(['cloth1', 'cloth8', 'cloth2'], 20), len: 40 }; }
  else if (hat > 0.72) o.headgear = HATS.coif;
  // what it carries, and how: tools at the side or on the shoulder, a torch held up, a book or a loaf in front
  if (held) {
    o.main = { kind: held };
    if (held === 'torch') o.hold = { ...o.hold, nu: 0.55, ne: 1.75, ia: 3.0 };
    else if (held === 'hoe' || held === 'broom') o.hold = { ...o.hold, nu: 0.35, ne: 1.55, ia: 3.7 };
    else if (held === 'book' || held === 'loaf') o.hold = { ...o.hold, nu: 0.7, ne: 1.4, ia: 0.2, fu: 0.6, fe: 1.4 };
    else if (held === 'weights') o.hold = { ...o.hold, nu: 0.2, ne: 0.3, ia: 0 };
    else o.hold = { ...o.hold, nu: 0.12, ne: 0.35, ia: 0.4 };
  }
  looks.set(key, o);
  return o;
}

/* --- hats and helmets: drawn over the head (`draw`), some under it --- */

export const HATS = {
  straw: {
    top: 26,
    draw(c, k) {
      const col = k.col('cloth3');
      c.beginPath(); c.ellipse(1, -15.4, 12.4, 3, -0.05, 0, TAU);
      surface(c, k, 'cloth', tone(k.P, col, 0.15), -11.4, -18.4, 13.4, -12.4, 6);
      c.beginPath(); c.moveTo(-5.4, -16); c.quadraticCurveTo(-5, -22.4, 1.2, -22.6); c.quadraticCurveTo(7, -22.4, 7.2, -16); c.closePath();
      surface(c, k, 'cloth', col, -5.4, -22.6, 7.2, -16, 7);
      ln(c, -5.2, -17, 7.1, -17, rgba(k.col('cloth1')), 1);
    },
  },
  cap: {
    top: 24,
    draw(c, k) {
      const col = k.col('cloth7');
      c.beginPath(); c.moveTo(-6.8, -12.4); c.bezierCurveTo(-7.6, -19.4, -2, -22, 2.4, -21.2); c.bezierCurveTo(6.6, -20.4, 8.4, -17.4, 8, -14); c.quadraticCurveTo(0.6, -15.6, -6.8, -12.4); c.closePath();
      surface(c, k, 'cloth', col, -7.6, -22, 8.4, -12.4, 10);
    },
  },
  coif: {
    top: 24,
    hides: true,
    draw(c, k) {
      const col = k.col('linen');
      c.beginPath(); c.moveTo(-6.6, -5.6); c.bezierCurveTo(-8.6, -14, -5, -21, 1.4, -20.8); c.bezierCurveTo(6.4, -20.6, 8.2, -17.4, 7.8, -14.2);
      c.quadraticCurveTo(4.8, -16.6, 1.4, -15.6); c.quadraticCurveTo(-1.4, -12.4, -1.8, -6.2); c.closePath();
      surface(c, k, 'cloth', col, -8.6, -21, 8.2, -5.6, 15);
    },
  },
  hat: {
    top: 27,
    draw(c, k) {
      const col = k.col('cloth9');
      c.beginPath(); c.ellipse(1, -16.2, 10.4, 2.4, -0.06, 0, TAU);
      surface(c, k, 'cloth', col, -9.4, -18.6, 11.4, -13.8, 5);
      c.beginPath(); c.moveTo(-5, -16.6); c.lineTo(-4.4, -23.4); c.quadraticCurveTo(1.4, -25, 6.6, -23); c.lineTo(6.8, -16.6); c.closePath();
      surface(c, k, 'cloth', col, -5, -25, 6.8, -16.6, 8);
      ln(c, -4.8, -18.2, 6.8, -18.2, rgba(k.col('cloth1')), 1.2);
    },
  },
  hood: {
    top: 26,
    hides: true,
    under(c, k, o) {
      // the hood's back falls behind the neck
      const col = k.col(o.hoodColor ?? 'cloth6');
      c.beginPath(); c.moveTo(-8, -14); c.quadraticCurveTo(-10.6, -2, -5, 4); c.lineTo(3, 3); c.lineTo(0, -10); c.closePath();
      surface(c, k, 'cloth', tone(k.P, col, -0.15), -10.6, -14, 3, 4, 18);
    },
    draw(c, k, o) {
      const col = k.col(o.hoodColor ?? 'cloth6');
      c.beginPath();
      c.moveTo(-7.2, -4.2);
      c.bezierCurveTo(-10.4, -14, -6, -23.6, 1.4, -23.4);
      c.bezierCurveTo(6.2, -23, 9.6, -19, 9.4, -13.8);
      c.quadraticCurveTo(6.6, -16.6, 2.8, -16.2);
      c.quadraticCurveTo(-1, -14.4, -1.4, -8.4);
      c.quadraticCurveTo(-1.6, -5.2, 0.4, -2.6);
      c.closePath();
      surface(c, k, 'cloth', col, -10.4, -23.6, 9.6, -2.6, 21);
      ln(c, 2.8, -16.2, 9.2, -13.8, rgba(tone(k.P, col, -0.5)), 0.8);
    },
  },
  helm: {
    // a kettle helm with a nasal bar
    top: 25,
    hides: true,
    draw(c, k, o) {
      const steel = k.col(o.helmColor ?? 'steel');
      c.beginPath(); c.moveTo(-7, -9.6); c.bezierCurveTo(-8.4, -17.6, -4, -22.2, 1.4, -22); c.bezierCurveTo(6.6, -21.8, 9.2, -18, 8.6, -12.8); c.quadraticCurveTo(1, -14.6, -7, -9.6); c.closePath();
      surface(c, k, 'plate', steel, -8.4, -22.2, 9.2, -9.6, 12);
      c.beginPath(); c.ellipse(1, -12.8, 9.8, 1.6, -0.12, 0, TAU);
      surface(c, k, 'plate', tone(k.P, steel, -0.1), -8.8, -14.4, 10.8, -11.2, 3);
      c.beginPath(); c.rect(6.8, -13.4, 1.6, 5.2); surface(c, k, 'plate', steel, 6.8, -13.4, 8.4, -8.2, 5);
      if (o.plume) {
        const pc = k.col(o.plume);
        c.beginPath(); c.moveTo(0, -21.6); c.quadraticCurveTo(-6, -28, -12.4, -22.4); c.quadraticCurveTo(-6, -24, -1.6, -20.6); c.closePath();
        surface(c, k, 'cloth', pc, -12.4, -28, 0, -20.6, 7);
      }
    },
  },
  greathelm: {
    // a closed helm with a visor slit: no face shows
    top: 27,
    hides: true,
    draw(c, k, o) {
      const steel = k.col(o.helmColor ?? 'steel');
      c.beginPath(); c.moveTo(-6.8, -4.6); c.bezierCurveTo(-8.6, -15, -5.4, -22.4, 1.6, -22.4);
      c.bezierCurveTo(7.4, -22.4, 9.6, -17.4, 9.4, -12.2); c.lineTo(9.6, -5.2); c.quadraticCurveTo(2, -2.4, -6.8, -4.6); c.closePath();
      surface(c, k, 'plate', steel, -8.6, -22.4, 9.6, -2.4, 20);
      c.fillStyle = rgba(k.col('shade')); c.fillRect(2.6, -12.6, 7, 1.2);
      for (const y of [-9.4, -7.8]) for (const x of [6.2, 7.6, 9]) dot(c, x, y, 0.3, rgba(k.col('shade')));
      ln(c, 3.2, -21.6, 3.6, -4, rgba(tone(k.P, steel, 0.5), 0.8), 0.6);
      if (o.plume) {
        const pc = k.col(o.plume);
        c.beginPath(); c.moveTo(1, -22); c.bezierCurveTo(-2, -30, -10, -30, -14, -22); c.quadraticCurveTo(-7, -25, -1, -20.6); c.closePath();
        surface(c, k, 'cloth', pc, -14, -30, 1, -20.6, 9);
      }
    },
  },
  horned: {
    top: 28,
    hides: false,
    draw(c, k, o) {
      HATS.helm.draw(c, k, o);
      for (const s of [-1, 1]) {
        const bx = s < 0 ? -5.6 : 6.4;
        c.beginPath(); c.moveTo(bx, -17); c.quadraticCurveTo(bx + s * 6, -18, bx + s * 6.6, -26); c.quadraticCurveTo(bx + s * 3, -21, bx - s * 0.4, -19.6); c.closePath();
        surface(c, k, 'cloth', k.col('linen'), bx - 2, -26, bx + 7, -17, 9);
      }
    },
  },
  wizard: {
    top: 40,
    hides: false,
    draw(c, k, o) {
      const col = k.col(o.hatColor ?? 'cloth9');
      c.beginPath(); c.ellipse(1, -15.4, 12.6, 2.8, -0.08, 0, TAU);
      surface(c, k, 'cloth', col, -11.6, -18.2, 13.6, -12.6, 6);
      c.beginPath(); c.moveTo(-6, -16.2); c.quadraticCurveTo(-1, -26, -4, -38); c.quadraticCurveTo(4, -30, 7.6, -16.2); c.closePath();
      surface(c, k, 'cloth', col, -6, -38, 7.6, -16.2, 22);
      ln(c, -5.6, -17.6, 7.4, -17.6, rgba(k.col(o.hatBand ?? 'gold')), 1.1);
    },
  },
  circlet: {
    top: 26,
    hides: false,
    draw(c, k, o) {
      const col = k.col(o.circlet ?? 'gold');
      ln(c, -6.2, -14.4, 7.6, -15.4, rgba(col), 1.1);
      if (o.crown) for (const x of [-2, 1.6, 5.2]) { c.beginPath(); c.moveTo(x - 1.4, -15); c.lineTo(x, -21 - (x === 1.6 ? 2 : 0)); c.lineTo(x + 1.4, -15); c.closePath(); c.fillStyle = rgba(k.col(o.crown)); c.fill(); }
    },
  },
  horns: {
    top: 28,
    hides: false,
    draw(c, k, o) {
      const col = k.col(o.hornColor ?? 'linen');
      for (const sd of [-1, 1]) {
        const bx = sd < 0 ? -4.6 : 5.4;
        c.beginPath(); c.moveTo(bx - 1.6, -16.6); c.quadraticCurveTo(bx + sd * 4.4, -20, bx + sd * 3, -27); c.quadraticCurveTo(bx + sd * 1.2, -21.4, bx + 1.6, -17.4); c.closePath();
        surface(c, k, 'cloth', col, bx - 3, -27, bx + 5, -16.6, 10);
      }
    },
  },
  goggles: {
    top: 24,
    hides: false,
    draw(c, k, o) {
      HATS.cap.draw(c, k, { ...o });
      ln(c, -6.6, -13.6, 8.2, -14.4, rgba(k.col('leatherDark')), 1.2);
      for (const [x, r] of [[3.9, 1.9], [7.3, 1.2]]) {
        c.beginPath(); c.ellipse(x, -14.2, r, r * 1.05, 0, 0, TAU);
        c.fillStyle = rgba(k.col('steelDark')); c.fill();
        c.beginPath(); c.ellipse(x, -14.2, r * 0.7, r * 0.72, 0, 0, TAU);
        c.fillStyle = rgba(mix(k.col('gem'), k.P.white, 0.3), 0.9); c.fill();
      }
    },
  },
  wolf: {
    top: 28,
    hides: true,
    under: (c, k, o) => HATS.hood.under(c, k, { ...o, hoodColor: 'cloth10' }),
    draw(c, k) {
      const fur = k.col('cloth10');
      c.beginPath(); c.moveTo(-7.4, -6); c.bezierCurveTo(-10, -16, -5.6, -23, 1.6, -22.8); c.bezierCurveTo(7, -22.6, 10.8, -19.6, 12, -15.4);
      c.quadraticCurveTo(7, -16.8, 3, -15.8); c.quadraticCurveTo(-1, -13, -1.4, -6.4); c.closePath();
      surface(c, k, 'fur', fur, -10, -23, 12, -6, 17);
      for (const x of [-3, 2.6]) { c.beginPath(); c.moveTo(x - 1.8, -21.4); c.lineTo(x, -26.6); c.lineTo(x + 2, -21.2); c.closePath(); surface(c, k, 'fur', tone(k.P, fur, -0.1), x - 2, -26.6, x + 2, -21, 5); }
      dot(c, 9.6, -16.6, 0.5, rgba(k.col('shade')));
    },
  },
};
