/**
 * Kindlekeep's characters, on canvas, from tokens.
 *
 * Painterly cartoon figures: every part filled with a top-left-lit gradient
 * and outlined in --keep-outline. Most are built by one function, figure(),
 * from a spec (skin, clothes, hat, what each hand holds); the ones that
 * aren't people (the ram, the golems, the wolf, the hawk, the bat) are drawn whole.
 *
 * Every figure is alive: it breathes and blinks when idle, swings its legs
 * and bobs when walking, and winds up and strikes when attacking. The caller
 * says which (drawCharacter's `anim` and `phase`) and passes the clock.
 *
 * The heroes' cards, the chest screen, the raid battlefield, the campaign and
 * the villagers round the keep all draw through drawCharacter. Buildings are
 * in keep-art-buildings.js, the landscape in keep-world.js.
 */

import { characterInfo, RARITIES } from './keep-data.js?v=74';
import {
  TAU, rgba, mix, shade, rrect, circle, ellipse, paint, pathOf, line, blob, canvasScale, litGrad,
} from './keep-paint.js?v=74';
import { drawRig, villagerLook, HATS } from './keep-rig.js?v=74';

export { rgba, mix };
export const TILE = 32;      // world pixels per tile, across
export const TILT = 0.78;    // how much a tile is squashed going away from you

/* --------------------------------------------------------------- palette -- */

const GAME_TOKENS = [
  'game-sky-top', 'game-sky-bottom', 'game-sun', 'game-cloud', 'game-hill-near',
  'game-water-top', 'game-bubble', 'game-sand', 'game-sand-shade', 'game-kelp', 'game-kelp-dark',
  'game-rock', 'game-coral', 'game-fish-1', 'game-fish-2', 'game-fish-3', 'game-fish-4',
  'game-fish-5', 'game-gold', 'game-gold-deep', 'game-ink', 'game-white',
  'game-string', 'game-steel', 'game-lawn', 'game-lawn-alt', 'game-skin', 'game-ray',
  'accent', 'info', 'positive', 'negative', 'warning',
  'rarity-common', 'rarity-rare', 'rarity-epic', 'rarity-legendary', 'surface', 'text',
];

// The painted world's own tokens. They read without their prefix (P.grass,
// P.stoneDark), and win over a --game-* token of the same name.
const KEEP_TOKENS = [
  'outline', 'grass-light', 'grass', 'grass-dark', 'grass-deep', 'meadow',
  'dirt-light', 'dirt', 'dirt-dark', 'cliff-light', 'cliff', 'cliff-dark',
  'water-light', 'water', 'water-deep', 'foam', 'roof', 'roof-dark', 'roof-alt', 'roof-alt-dark',
  'stone-light', 'stone', 'stone-dark', 'wood-light', 'wood', 'wood-dark',
  'leaf-light', 'leaf', 'leaf-dark', 'leaf-autumn', 'pine', 'pine-dark',
  'flower-1', 'flower-2', 'flower-3', 'fog', 'glow', 'night', 'dusk', 'dawn',
  'gloom', 'gloom-dark', 'mud', 'shell', 'eye', 'magic', 'fire', 'fire-core', 'gem',
  'btn-green', 'btn-gold', 'btn-red', 'btn-blue', 'hud', 'hud-text', 'shield', 'shield-rim',
  // the people (keep-rig.js): sun and shade, skin, hair, dyes, metal, leather
  'sun', 'shade', 'skin-1', 'skin-2', 'skin-3', 'skin-4', 'skin-5', 'skin-6',
  'hair-1', 'hair-2', 'hair-3', 'hair-4', 'hair-5', 'hair-6',
  'cloth-1', 'cloth-2', 'cloth-3', 'cloth-4', 'cloth-5', 'cloth-6', 'cloth-7', 'cloth-8', 'cloth-9', 'cloth-10',
  'steel-light', 'steel', 'steel-dark', 'leather', 'leather-dark', 'linen',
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

const camel = (s) => s.replace(/-(\w)/g, (_, ch) => ch.toUpperCase());

/** Every colour the drawings use, resolved for the current theme. */
export function readKeepPalette(root = document.documentElement) {
  const cs = getComputedStyle(root);
  const P = {};
  for (const token of GAME_TOKENS) P[camel(token.replace(/^game-/, ''))] = parseColor(cs.getPropertyValue(`--${token}`) || '#888888');
  for (const token of KEEP_TOKENS) P[camel(token)] = parseColor(cs.getPropertyValue(`--keep-${token}`) || '#888888');
  P.font = (cs.getPropertyValue('--font-display') || 'system-ui').trim();
  P.mono = (cs.getPropertyValue('--font-mono') || 'monospace').trim();
  P.game = (cs.getPropertyValue('--font-game') || 'system-ui').trim();
  // A key for caches: changes whenever the theme does.
  P.id = `${P.grass.join('.')}-${P.outline.join('.')}-${P.roof.join('.')}`;
  return P;
}

export function rarityColor(P, rarity) {
  return P[`rarity${rarity[0].toUpperCase()}${rarity.slice(1)}`] ?? P.rarityCommon;
}

export { RARITIES };

/* ============================================================== looks == */

/*
 * The people of Kindlekeep as jointed figures (keep-rig.js): each one's
 * build, clothes, armour, hair and what they carry, and how they fight.
 * Colours are palette names (tokens). hold is the resting pose: near arm
 * (nu, ne), far arm (fu, fe), what each hand holds (ia, fa).
 */
const plate = (color = 'steel') => ({ mat: 'plate', color });
const cloth = (color) => ({ mat: 'cloth', color });
const leather = (color = 'leather') => ({ mat: 'leather', color });
const chain = (color = 'steel') => ({ mat: 'chain', color });

const LOOKS = {
  knight: {
    skin: 'skin2', hair: { style: 'short', color: 'hair3' }, beard: { style: 'short', color: 'hair3' },
    headgear: HATS.helm, plume: 'cloth1',
    build: { w: 1.1, limbs: 1.08, chest: 1.08, shoulder: 1.1 },
    body: chain(), cuirass: 'steel', tabard: 'cloth1', device: 'flame', pauldron: 'steel',
    sleeve: chain(), cuff: chain(), glove: plate(), thigh: chain(), shin: plate(), boot: 'steelDark',
    skirt: { mat: 'chain', color: 'steel', len: 9 }, belt: 'leatherDark',
    cloak: { color: 'cloth1', len: 42 },
    main: { kind: 'sword' }, off: { kind: 'shield', color: 'cloth1', device: 'flame', rim: 'gold', front: true },
    hold: { nu: 0.12, ne: 0.95, ia: 2.55, fu: 0.85, fe: 0.4, fa: 0.05 },
    attack: 'slash', swing: 0.75, lockFar: true,
  },
  archer: {
    skin: 'skin3', hair: { style: 'short', color: 'hair2' }, headgear: HATS.hood, hoodColor: 'cloth6',
    build: { w: 0.9, limbs: 0.9, chest: 0.95, h: 1.02 },
    body: leather(), sleeve: cloth('cloth6'), cuff: leather('leatherDark'), thigh: cloth('cloth5'),
    shin: leather('leatherDark'), boot: 'leatherDark', bootTop: true, strap: 'leatherDark',
    skirt: { color: 'cloth6', len: 10 }, belt: 'leatherDark', pouch: true, back: 'quiver',
    off: { kind: 'bow' },
    hold: { nu: 0.15, ne: 0.35, fu: 0.55, fe: 0.3, fa: 0.6 },
    attack: 'bow', swing: 0.9,
  },
  rogue: {
    skin: 'skin2', hair: { style: 'short', color: 'hair1' }, headgear: HATS.hood, hoodColor: 'cloth9',
    build: { w: 0.9, limbs: 0.88, chest: 0.95 },
    body: leather('leatherDark'), sleeve: cloth('cloth9'), cuff: leather('leatherDark'), thigh: cloth('cloth9'),
    shin: leather('leatherDark'), boot: 'leatherDark', bootTop: true, strap: 'leather', belt: 'leather', pouch: true,
    skirt: { color: 'cloth9', len: 8 }, cloak: { color: 'cloth9', len: 34 },
    main: { kind: 'dagger' }, off: { kind: 'dagger' },
    hold: { nu: 0.55, ne: 0.9, ia: 1.5, fu: 0.7, fe: 0.7, fa: 1.3 },
    attack: 'slash', swing: 0.8,
  },
  bomber: {
    skin: 'skin4', hair: { style: 'crop', color: 'hair4' }, beard: { style: 'full', color: 'hair4' }, headgear: HATS.goggles,
    build: { w: 1.18, limbs: 1.05, chest: 1.12, h: 0.95 },
    body: cloth('cloth3'), sleeve: cloth('linen'), thigh: cloth('cloth5'), apron: leather(),
    shin: leather('leatherDark'), boot: 'leatherDark', belt: 'leatherDark', pouch: true, strap: 'leatherDark',
    skirt: { color: 'cloth3', len: 7 },
    main: { kind: 'bomb', r: 5 },
    hold: { nu: 0.55, ne: 1.1, ia: 0.4, fu: 0.1, fe: 0.4 },
    attack: 'throw',
  },
  healer: {
    skin: 'skin1', hair: { style: 'long', color: 'hair5' }, headgear: HATS.hood, hoodColor: 'cloth2',
    build: { w: 0.92, limbs: 0.9 },
    body: cloth('linen'), sleeve: cloth('linen'), robe: { color: 'linen', trim: 'cloth2' }, belt: 'cloth2',
    cloak: { color: 'cloth2', len: 50 },
    main: { kind: 'lantern' },
    hold: { nu: 0.95, ne: 0.35, ia: 0, fu: 0.25, fe: 0.5 },
    attack: 'heal', lockNear: true, swing: 0.6,
  },
  giant: {
    skin: 'skin4', hair: { style: 'bald', color: 'hair2' }, beard: { style: 'full', color: 'hair2' },
    build: { h: 1.2, w: 1.55, limbs: 1.6, chest: 1.25, arms: 1.12, shoulder: 1.4, heavy: 1, stance: 1.5, stride: 0.9 },
    body: leather(), sleeve: { mat: 'skin', color: 'skin4' }, cuff: leather('leatherDark'), thigh: cloth('cloth5'),
    shin: leather('leatherDark'), boot: 'leatherDark', belt: 'leatherDark', strap: 'leatherDark',
    skirt: { mat: 'fur', color: 'cloth10', len: 10 },
    main: { kind: 'maul', head: 'stone' },
    hold: { nu: 0.2, ne: 0.5, ia: 0.5, fu: 0.1, fe: 0.3 },
    attack: 'smash', swing: 0.6,
  },
  wizard: {
    skin: 'skin2', hair: { style: 'long', color: 'hair6' }, beard: { style: 'long', color: 'hair6' },
    headgear: HATS.wizard, hatColor: 'cloth9',
    build: { w: 0.92, limbs: 0.9, h: 1.04 },
    body: cloth('cloth9'), sleeve: cloth('cloth9'), robe: { color: 'cloth9', trim: 'gold' }, belt: 'gold',
    main: { kind: 'staff', top: 'gem' },
    hold: { nu: 0.25, ne: 0.3, ia: 3.0, fu: 0.2, fe: 0.4 },
    attack: 'cast', lockNear: true,
  },
  golem: {
    skin: 'cliff', headMat: 'stone', glow: 'eye',
    build: { h: 1.25, w: 1.7, limbs: 1.85, chest: 1.3, arms: 1.15, shoulder: 1.5, heavy: 1, stance: 1.6, stride: 0.85 },
    body: { mat: 'stone', color: 'cliff' }, sleeve: { mat: 'stone', color: 'cliff' }, cuff: { mat: 'stone', color: 'cliffDark' },
    thigh: { mat: 'stone', color: 'cliff' }, shin: { mat: 'stone', color: 'cliffDark' }, boot: 'cliffDark',
    cloak: { color: 'leaf', mat: 'fur', len: 22, fur: 'leafLight' },
    hold: { nu: 0.15, ne: 0.35, fu: 0.1, fe: 0.4 },
    attack: 'smash', swing: 0.5,
  },
  stonegolem: {
    skin: 'stoneDark', headMat: 'stone', glow: 'gem',
    build: { h: 1.25, w: 1.75, limbs: 1.9, chest: 1.32, arms: 1.15, shoulder: 1.5, heavy: 1, stance: 1.6, stride: 0.85 },
    body: { mat: 'stone', color: 'stone' }, sleeve: { mat: 'stone', color: 'stone' }, cuff: { mat: 'stone', color: 'stoneDark' },
    thigh: { mat: 'stone', color: 'stone' }, shin: { mat: 'stone', color: 'stoneDark' }, boot: 'stoneDark',
    hold: { nu: 0.15, ne: 0.35, fu: 0.1, fe: 0.4 },
    attack: 'smash', swing: 0.5,
  },
  wallbreaker: {
    skin: 'skin3', hair: { style: 'crop', color: 'hair2' }, beard: { style: 'stubble', color: 'hair2' }, headgear: HATS.cap,
    build: { h: 0.9, w: 1.0, limbs: 0.95 },
    body: cloth('cloth5'), sleeve: cloth('linen'), thigh: cloth('cloth7'), apron: leather(), belt: 'leatherDark',
    shin: leather('leatherDark'), boot: 'leatherDark', skirt: { color: 'cloth5', len: 7 },
    main: { kind: 'bomb', r: 8 },
    hold: { nu: 2.9, ne: 0.35, ia: 3.1, fu: 2.85, fe: 0.4 },
    attack: 'throw', lockNear: true, lockFar: true,
  },
  shieldmaiden: {
    skin: 'skin1', hair: { style: 'braid', color: 'hair5' }, headgear: HATS.horned,
    build: { w: 1.02, limbs: 1.0, chest: 1.02 },
    body: chain(), tabard: 'cloth2', device: 'tower', pauldron: 'steel', sleeve: chain(), cuff: leather(), glove: leather('leatherDark'),
    thigh: cloth('cloth2'), shin: leather('leatherDark'), boot: 'leatherDark', bootTop: true, belt: 'leatherDark',
    skirt: { mat: 'chain', color: 'steel', len: 10 }, cloak: { color: 'cloth2', len: 40, fur: 'cloth10' },
    main: { kind: 'sword', len: 26 }, off: { kind: 'round', color: 'cloth2', rim: 'gold', size: 1.45, front: true },
    hold: { nu: 0.2, ne: 0.9, ia: 2.4, fu: 1.05, fe: 0.3, fa: 0 },
    attack: 'slash', lockFar: true, swing: 0.7,
  },
  monk: {
    skin: 'skin4', hair: { style: 'bald', color: 'hair1' }, halo: true,
    build: { w: 0.98, limbs: 0.95 },
    body: cloth('cloth3'), sleeve: cloth('cloth3'), robe: { color: 'cloth3', trim: 'cloth1' }, belt: 'cloth1', strap: 'cloth1',
    main: { kind: 'staff', top: 'crook' },
    hold: { nu: 0.3, ne: 0.35, ia: 3.05, fu: 0.9, fe: 1.3 },
    attack: 'heal', lockNear: true, swing: 0.5,
  },
  firemage: {
    skin: 'skin2', hair: { style: 'long', color: 'hair4' }, headgear: HATS.hood, hoodColor: 'cloth1',
    build: { w: 0.92, limbs: 0.9 },
    body: cloth('cloth1'), sleeve: cloth('cloth1'), robe: { color: 'cloth1', trim: 'gold' }, belt: 'gold',
    main: { kind: 'flame' }, fireHand: true,
    hold: { nu: 1.1, ne: 1.2, fu: 0.25, fe: 0.4 },
    attack: 'cast', lockNear: true,
  },
  tamer: {
    skin: 'skin3', hair: { style: 'long', color: 'hair2' }, beard: { style: 'stubble', color: 'hair2' }, headgear: HATS.wolf,
    build: { w: 1.05, limbs: 1.04, chest: 1.05 },
    body: leather(), sleeve: { mat: 'fur', color: 'cloth10' }, cuff: leather('leatherDark'), thigh: cloth('cloth5'),
    shin: leather('leatherDark'), boot: 'leatherDark', bootTop: true, belt: 'leatherDark', pouch: true,
    skirt: { mat: 'fur', color: 'cloth10', len: 9 }, cloak: { color: 'cloth10', mat: 'fur', len: 38 },
    main: { kind: 'club' },
    hold: { nu: 0.2, ne: 0.6, ia: 2.2, fu: 0.1, fe: 0.4 },
    attack: 'chop',
  },
  frostwitch: {
    skin: 'skin1', hair: { style: 'long', color: 'hair6' }, headgear: HATS.circlet, circlet: 'steelLight', crown: 'gem',
    build: { w: 0.9, limbs: 0.88, h: 1.04 },
    body: cloth('cloth2'), sleeve: cloth('cloth2'), robe: { color: 'cloth2', trim: 'steelLight' }, belt: 'steelLight',
    cloak: { color: 'linen', len: 52, fur: 'linen' },
    main: { kind: 'staff', top: 'gem' },
    hold: { nu: 0.25, ne: 0.3, ia: 3.0, fu: 0.2, fe: 0.4 },
    attack: 'cast', lockNear: true,
  },

  /* --- the keep's guards, in its colours --- */
  spearman: {
    skin: 'skin3', hair: { style: 'short', color: 'hair2' }, beard: { style: 'stubble', color: 'hair2' }, headgear: HATS.helm,
    build: { w: 1.0, limbs: 1.0 },
    body: chain(), tabard: 'roofAlt', device: 'tower', sleeve: chain(), cuff: leather(), thigh: cloth('cloth5'),
    shin: leather('leatherDark'), boot: 'leatherDark', belt: 'leatherDark', skirt: { color: 'roofAlt', len: 9 },
    main: { kind: 'spear' }, off: { kind: 'round', color: 'roofAlt', rim: 'steel', front: true },
    hold: { nu: 0.05, ne: 1.4, ia: 3.0, fu: 0.8, fe: 0.5, fa: 0 },
    attack: 'thrust', lockFar: true, swing: 0.7,
  },
  archerguard: {
    skin: 'skin2', hair: { style: 'crop', color: 'hair3' }, headgear: HATS.helm,
    build: { w: 0.94, limbs: 0.92 },
    body: leather(), tabard: 'roofAlt', sleeve: cloth('roofAlt'), cuff: leather('leatherDark'), thigh: cloth('cloth7'),
    shin: leather('leatherDark'), boot: 'leatherDark', bootTop: true, belt: 'leatherDark', back: 'quiver',
    skirt: { color: 'roofAlt', len: 9 },
    off: { kind: 'bow' },
    hold: { nu: 0.15, ne: 0.35, fu: 0.55, fe: 0.3, fa: 0.6 },
    attack: 'bow',
  },
  knightguard: {
    skin: 'skin2', hair: { style: 'short', color: 'hair1' }, headgear: HATS.greathelm, plume: 'roofAlt',
    build: { w: 1.12, limbs: 1.1, chest: 1.1, shoulder: 1.12 },
    body: plate(), cuirass: 'steel', tabard: 'roofAlt', device: 'tower', pauldron: 'steel',
    sleeve: plate(), cuff: plate(), glove: plate(), thigh: plate(), shin: plate(), boot: 'steelDark',
    skirt: { mat: 'chain', color: 'steel', len: 10 }, belt: 'leatherDark', cloak: { color: 'roofAlt', len: 44 },
    main: { kind: 'longsword' }, off: { kind: 'shield', color: 'roofAlt', device: 'tower', rim: 'steelLight', front: true },
    hold: { nu: 0.12, ne: 0.95, ia: 2.55, fu: 0.85, fe: 0.4, fa: 0.05 },
    attack: 'slash', swing: 0.7, lockFar: true,
  },

  /* --- the campaign's soldiers, from the barracks --- */
  soldierKnight: {
    skin: 'skin3', hair: { style: 'short', color: 'hair2' }, headgear: HATS.helm, plume: 'roofAlt',
    build: { w: 1.08, limbs: 1.06, chest: 1.06 },
    body: chain(), cuirass: 'steel', tabard: 'roofAlt', pauldron: 'steel', sleeve: chain(), cuff: chain(), glove: plate(),
    thigh: chain(), shin: plate(), boot: 'steelDark', skirt: { mat: 'chain', color: 'steel', len: 9 }, belt: 'leatherDark',
    main: { kind: 'sword' }, off: { kind: 'shield', color: 'roofAlt', device: 'cross', rim: 'gold', front: true },
    hold: { nu: 0.12, ne: 0.95, ia: 2.55, fu: 0.85, fe: 0.4, fa: 0.05 },
    attack: 'slash', lockFar: true,
  },
  ranger: {
    skin: 'skin4', hair: { style: 'pony', color: 'hair1' }, headgear: HATS.hood, hoodColor: 'pineDark',
    build: { w: 0.9, limbs: 0.9 },
    body: leather(), sleeve: cloth('pine'), cuff: leather('leatherDark'), thigh: cloth('cloth5'),
    shin: leather('leatherDark'), boot: 'leatherDark', bootTop: true, back: 'quiver', belt: 'leatherDark',
    skirt: { color: 'pine', len: 10 }, cloak: { color: 'pineDark', len: 40 },
    off: { kind: 'bow' },
    hold: { nu: 0.15, ne: 0.35, fu: 0.55, fe: 0.3, fa: 0.6 },
    attack: 'bow',
  },
  militia: {
    skin: 'skin2', hair: { style: 'short', color: 'hair3' }, beard: { style: 'full', color: 'hair3' }, headgear: HATS.straw,
    build: { w: 1.05, limbs: 1.0 },
    body: cloth('cloth10'), sleeve: cloth('linen'), thigh: cloth('cloth5'), shin: leather('leatherDark'), boot: 'leatherDark',
    belt: 'leather', skirt: { color: 'cloth10', len: 9 },
    main: { kind: 'spear' },
    hold: { nu: 0.05, ne: 1.4, ia: 3.0, fu: 0.6, fe: 0.8 },
    attack: 'thrust',
  },

  /* --- the Gloom --- */
  gloomling: {
    skin: 'gloom', glow: 'eye', hair: { style: 'bald' },
    build: { h: 0.86, w: 0.88, limbs: 0.85, lean: 0.3, arms: 1.12 },
    body: { mat: 'skin', color: 'gloomDark' }, sleeve: { mat: 'skin', color: 'gloom' }, cuff: { mat: 'skin', color: 'gloom' },
    thigh: { mat: 'skin', color: 'gloomDark' }, shin: { mat: 'skin', color: 'gloomDark' }, boot: 'gloomDark',
    skirt: { color: 'gloomDark', len: 8, mat: 'fur' },
    main: { kind: 'claws', color: 'linen' },
    hold: { nu: 0.5, ne: 0.6, ia: 1.2, fu: 0.4, fe: 0.7 },
    attack: 'punch',
  },
  hexer: {
    skin: 'gloom', glow: 'eye', headgear: HATS.hood, hoodColor: 'gloomDark',
    build: { w: 0.92, limbs: 0.9, lean: 0.12 },
    body: cloth('gloomDark'), sleeve: cloth('gloomDark'), robe: { color: 'gloomDark', trim: 'magic' },
    main: { kind: 'staff', top: 'magic' },
    hold: { nu: 0.25, ne: 0.3, ia: 3.0, fu: 0.2, fe: 0.5 },
    attack: 'cast', lockNear: true,
  },
  warden: {
    skin: 'gloom', glow: 'eye', headgear: HATS.greathelm, helmColor: 'stoneDark',
    build: { w: 1.1, limbs: 1.08, chest: 1.08 },
    body: plate('stoneDark'), cuirass: 'stoneDark', pauldron: 'stoneDark', sleeve: chain('stoneDark'), cuff: plate('stoneDark'),
    thigh: chain('gloomDark'), shin: plate('stoneDark'), boot: 'gloomDark', skirt: { mat: 'chain', color: 'gloomDark', len: 9 },
    main: { kind: 'axe' }, off: { kind: 'tower', color: 'stoneDark', eye: 'eye', front: true },
    hold: { nu: 0.2, ne: 0.8, ia: 2.4, fu: 0.9, fe: 0.3, fa: 0 },
    attack: 'chop', lockFar: true,
  },
  mudbrute: {
    skin: 'mud', glow: 'eye', headgear: HATS.horns, hornColor: 'stoneLight',
    build: { h: 1.15, w: 1.6, limbs: 1.7, chest: 1.3, arms: 1.15, shoulder: 1.45, heavy: 1, lean: 0.12, stance: 1.5 },
    body: { mat: 'stone', color: 'mud' }, sleeve: { mat: 'stone', color: 'mud' }, cuff: { mat: 'stone', color: 'mud' },
    thigh: { mat: 'stone', color: 'mud' }, shin: { mat: 'stone', color: 'mud' }, boot: 'mud',
    main: { kind: 'club' },
    hold: { nu: 0.25, ne: 0.5, ia: 2.0, fu: 0.15, fe: 0.4 },
    attack: 'smash',
  },
  tyrant: {
    skin: 'gloom', glow: 'fire', headgear: HATS.circlet, circlet: 'gold', crown: 'fire',
    build: { h: 1.25, w: 1.5, limbs: 1.45, chest: 1.25, shoulder: 1.35, heavy: 0.6 },
    body: plate('stoneDark'), cuirass: 'stoneDark', pauldron: 'stoneDark', sleeve: chain('gloomDark'), cuff: plate('stoneDark'),
    thigh: chain('gloomDark'), shin: plate('stoneDark'), boot: 'outline', belt: 'gold', skirt: { color: 'roofDark', len: 12 },
    cloak: { color: 'roofDark', len: 52 },
    main: { kind: 'maul', head: 'stoneDark', mat: 'plate' },
    hold: { nu: 0.2, ne: 0.6, ia: 2.4, fu: 0.2, fe: 0.4 },
    attack: 'smash',
  },
  giantboss: {
    skin: 'gloom', glow: 'eye', headgear: HATS.horns, hornColor: 'stoneLight',
    build: { h: 1.3, w: 1.9, limbs: 2.0, chest: 1.4, arms: 1.2, shoulder: 1.6, heavy: 1, stance: 1.7, stride: 0.8 },
    body: { mat: 'stone', color: 'gloomDark' }, sleeve: { mat: 'stone', color: 'gloom' }, cuff: { mat: 'stone', color: 'gloom' },
    thigh: { mat: 'stone', color: 'gloomDark' }, shin: { mat: 'stone', color: 'gloomDark' }, boot: 'gloomDark',
    hold: { nu: 0.15, ne: 0.4, fu: 0.1, fe: 0.4 },
    attack: 'smash',
  },
};
for (const [key, o] of Object.entries(LOOKS)) o.id = key;
LOOKS.soldier = LOOKS.spearman;
const GLOOM = new Set(['gloomling', 'hexer', 'warden', 'mudbrute', 'tyrant', 'giantboss']);
const WORLD_LOOKS = new Map();

/** A figure's look: a hero's, or a villager's from its seed (or the look itself). */
function lookFor(key, variant, P) {
  if (key === 'villager') {
    if (variant && typeof variant === 'object') return variant;
    return villagerLook(Number(variant) || 0, 'villager');
  }
  const o = LOOKS[key];
  // the Gloom wears each world's colours: one atlas per world
  if (o && GLOOM.has(key) && P.skinId) {
    const id = `${key}:${P.skinId}`;
    let w = WORLD_LOOKS.get(id);
    if (!w) { w = { ...o, id, parts: null, partBy: null, ready: false }; WORLD_LOOKS.set(id, w); }
    return w;
  }
  return o;
}

/* ============================================================ animation == */

/**
 * The pose for this frame. seed staggers figures so a crowd doesn't move in
 * step. phase is how far through an attack (0 wind-up → 1 recovered).
 */
function pose(t, anim, phase, seed) {
  const walking = anim === 'walk';
  const attacking = anim === 'attack';
  const step = walking ? Math.sin(t * 10 + seed) : 0;
  let swing = Math.sin(t * 1.6 + seed) * 0.06;   // a weapon drifting while it waits
  let lunge = 0;
  if (attacking) {
    const p = Math.max(0, Math.min(1, phase));
    // An overhead chop: raise the weapon up and back, bring it down forward.
    if (p < 0.4) swing = -2.0 * (p / 0.4) ** 1.5;
    else if (p < 0.58) swing = -2.0 + 2.5 * ((p - 0.4) / 0.18);
    else swing = 0.5 * (1 - (p - 0.58) / 0.42) ** 2;
    lunge = p > 0.4 && p < 0.8 ? Math.sin(((p - 0.4) / 0.4) * Math.PI) * 4 : 0;
  }
  return {
    t,
    anim,
    phase,
    seed,
    breathe: Math.sin(t * 2.4 + seed) * (walking ? 0.4 : 1),
    blink: ((t + seed * 1.7) % 3.7) < 0.13,
    step,
    bob: walking ? Math.abs(Math.cos(t * 10 + seed)) * 3 : 0,
    swing,
    lunge,
  };
}

/* ============================================================== figures == */

const LW = 2.6; // outline, in hundredths of the figure's height

function face(c, u, P, A, hy, { look = 3, eyes = P.outline, r = 2.8, cheeks = true, mouth = true, glow = null } = {}) {
  const ex = [(look - 7) * u, (look + 7) * u];
  for (const x of ex) {
    if (glow) {
      ellipse(c, x, hy + 1 * u, r * 1.1 * u, r * 0.9 * u, rgba(glow));
    } else if (A.blink) {
      line(c, x - r * u, hy + 2 * u, x + r * u, hy + 2 * u, rgba(eyes), 1.4 * u);
    } else {
      ellipse(c, x, hy + 1.5 * u, r * 0.85 * u, r * 1.2 * u, rgba(eyes));
      circle(c, x + 0.9 * u, hy + 0.2 * u, 0.9 * u, rgba(P.white, 0.95));
    }
  }
  if (cheeks) {
    ellipse(c, (look - 12) * u, hy + 8 * u, 3.6 * u, 2.2 * u, rgba(P.flower1, 0.4));
    ellipse(c, (look + 12) * u, hy + 8 * u, 3.6 * u, 2.2 * u, rgba(P.flower1, 0.4));
  }
  if (mouth) {
    c.strokeStyle = rgba(P.outline, 0.85);
    c.lineWidth = 1.3 * u;
    c.beginPath();
    c.arc((look + 1) * u, hy + 7 * u, 2.4 * u, 0.2, Math.PI - 0.2);
    c.stroke();
  }
}

/** A rounded limb from (x1, y1) to (x2, y2): outlined capsule. */
function limb(c, u, P, x1, y1, x2, y2, w, color) {
  c.lineCap = 'round';
  c.strokeStyle = rgba(P.outline);
  c.lineWidth = w + LW * u * 1.6;
  c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
  c.strokeStyle = rgba(color);
  c.lineWidth = w;
  c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
}

function blobPart(c, u, P, x, y, rx, ry, color, { light = 0.3, rot = 0 } = {}) {
  const g = c.createRadialGradient(x - rx * 0.4, y - ry * 0.45, 0, x, y, Math.max(rx, ry) * 1.1);
  g.addColorStop(0, rgba(shade(P, color, -light)));
  g.addColorStop(0.6, rgba(color));
  g.addColorStop(1, rgba(shade(P, color, 0.2)));
  c.beginPath();
  c.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, TAU);
  paint(c, g, P, LW * u);
}

/**
 * A person. spec:
 *   skin, body, legs, boots, belt, trim     colours
 *   robe: true                               a robe to the ground instead of legs
 *   bulk: 1                                  wider and heavier
 *   headR: 20, look: 3
 *   back(c,u,P,A)                            drawn first (capes, quivers)
 *   hat(c,u,P,A,hy,hr)                       over the head
 *   hand(c,u,P,A) / offHand(c,u,P,A)         held items, drawn in the hand's frame
 *   armIdle / offIdle                        resting angles, radians from straight down
 *   eyes: colour, glow: colour               glowing eyes for the gloom
 */
function figure(c, u, P, A, spec) {
  const bulk = spec.bulk ?? 1;
  const bodyW = 34 * bulk;
  const bodyTop = -52 - A.breathe * 0.6;
  const hipY = -18;
  const headR = spec.headR ?? 20;
  const hy = bodyTop - headR + 6 - A.breathe * 0.3;
  const lw = LW * u;

  spec.back?.(c, u, P, A);

  // The far arm, behind the body.
  const offAngle = (spec.offIdle ?? 0.35) + (A.anim === 'walk' ? -A.step * 0.35 : 0) + (spec.offSwings ? A.swing * 0.5 : 0);
  const sx2 = -bodyW * 0.42 * u;
  const sy = (bodyTop + 9) * u;
  const armLen = 18 * (spec.armLen ?? 1) * u;
  const ox = sx2 - Math.sin(offAngle) * armLen;
  const oy = sy + Math.cos(offAngle) * armLen;   // same convention as the near arm
  limb(c, u, P, sx2, sy, ox, oy, 7.5 * bulk * u, shade(P, spec.sleeve ?? spec.body, 0.12));
  circle(c, ox, oy, 4.6 * u, rgba(P.outline));
  circle(c, ox, oy, 3.4 * u, rgba(spec.glove ?? spec.skin));
  if (spec.offHand) {
    c.save(); c.translate(ox, oy); c.rotate(-offAngle); spec.offHand(c, u, P, A); c.restore();
  }

  // Legs, or a robe.
  if (spec.robe) {
    const sway = A.anim === 'walk' ? A.step * 3 * u : 0;
    c.beginPath();
    c.moveTo(-bodyW * 0.42 * u, (bodyTop + 6) * u);
    c.lineTo(bodyW * 0.42 * u, (bodyTop + 6) * u);
    c.quadraticCurveTo((bodyW * 0.58) * u + sway, -12 * u, bodyW * 0.62 * u + sway, 0);
    c.quadraticCurveTo(0, 3 * u, -bodyW * 0.62 * u + sway, 0);
    c.quadraticCurveTo(-bodyW * 0.58 * u + sway, -12 * u, -bodyW * 0.42 * u, (bodyTop + 6) * u);
    const g = c.createLinearGradient(-bodyW * 0.6 * u, 0, bodyW * 0.6 * u, 0);
    g.addColorStop(0, rgba(shade(P, spec.body, -0.18)));
    g.addColorStop(0.6, rgba(spec.body));
    g.addColorStop(1, rgba(shade(P, spec.body, 0.25)));
    paint(c, g, P, lw);
    if (spec.trim) {
      c.strokeStyle = rgba(spec.trim);
      c.lineWidth = 2.4 * u;
      c.beginPath();
      c.moveTo(-bodyW * 0.6 * u + sway, -1.5 * u);
      c.quadraticCurveTo(0, 1.5 * u, bodyW * 0.6 * u + sway, -1.5 * u);
      c.stroke();
    }
  } else {
    const legs = spec.legs ?? shade(P, spec.body, 0.45);
    const boots = spec.boots ?? P.woodDark;
    for (const side of [-1, 1]) {
      const s = A.step * side;
      const lift = Math.max(0, s) * 4 * u;
      const x = side * 7 * bulk * u + s * 4.5 * u;
      limb(c, u, P, side * 6 * bulk * u, hipY * u, x, -5 * u - lift, 9 * bulk * u, legs);
      c.beginPath();
      c.ellipse(x + 2 * u, -3.5 * u - lift, 6.5 * bulk * u, 4.2 * u, 0, 0, TAU);
      paint(c, rgba(boots), P, lw);
    }
  }

  // The body.
  const top = bodyTop * u;
  const bw = bodyW * u;
  c.beginPath();
  c.moveTo(-bw * 0.42, top);
  c.quadraticCurveTo(-bw * 0.62, top + 4 * u, -bw * 0.56, (hipY + 2) * u);
  c.quadraticCurveTo(0, (hipY + 6) * u, bw * 0.56, (hipY + 2) * u);
  c.quadraticCurveTo(bw * 0.62, top + 4 * u, bw * 0.42, top);
  c.quadraticCurveTo(0, top - 5 * u, -bw * 0.42, top);
  const bg = c.createLinearGradient(-bw * 0.6, top, bw * 0.6, (hipY + 4) * u);
  bg.addColorStop(0, rgba(shade(P, spec.body, -0.28)));
  bg.addColorStop(0.5, rgba(spec.body));
  bg.addColorStop(1, rgba(shade(P, spec.body, 0.25)));
  paint(c, bg, P, lw);
  spec.chest?.(c, u, P, A, top, bw);
  if (spec.belt) {
    c.fillStyle = rgba(spec.belt);
    c.fillRect(-bw * 0.56, (hipY - 5) * u, bw * 1.12, 4.5 * u);
    circle(c, 3 * u, (hipY - 2.8) * u, 2.6 * u, rgba(P.gold));
  }

  // The head.
  c.save();
  c.translate(0, A.lunge * 0.2 * u);
  blobPart(c, u, P, 0, hy * u, headR * u, headR * 0.96 * u, spec.skin, { light: 0.18 });
  face(c, u, P, A, hy * u, { look: spec.look ?? 3, eyes: spec.eyes ?? P.outline, glow: spec.glow ?? null, cheeks: !spec.glow, mouth: spec.mouth !== false });
  spec.hat?.(c, u, P, A, hy * u, headR * u);
  c.restore();

  // The near arm, with the main hand's weapon swinging through an attack.
  // Angles are from straight down; negative swings it forward.
  const armAngle = (spec.armIdle ?? -0.25) + (A.anim === 'walk' ? A.step * 0.4 : 0) + (spec.swings === false ? 0 : A.swing);
  const sx = bodyW * 0.4 * u;
  const hX = sx - Math.sin(armAngle) * armLen;
  const hY = sy + Math.cos(armAngle) * armLen;
  limb(c, u, P, sx, sy, hX, hY, 7.5 * bulk * u, spec.sleeve ?? spec.body);
  if (spec.hand) {
    c.save(); c.translate(hX, hY); c.rotate(armAngle); spec.hand(c, u, P, A); c.restore();
  }
  circle(c, hX, hY, 4.8 * u, rgba(P.outline));
  circle(c, hX, hY, 3.6 * u, rgba(spec.glove ?? spec.skin));
}

/* --- held things, drawn pointing down the arm (+y) from the hand --- */

function sword(c, u, P, { blade = P.steel, length = 40, glow = null } = {}) {
  // Held blade-up from the hand, tipped a little forward.
  c.save();
  c.rotate(Math.PI + 0.25);
  if (glow) {
    c.fillStyle = rgba(glow, 0.45);
    rrect(c, -6 * u, 4 * u, 12 * u, (length + 6) * u, 6 * u); c.fill();
  }
  c.beginPath();
  c.moveTo(-3 * u, 6 * u);
  c.lineTo(-3 * u, (length - 2) * u);
  c.lineTo(0, (length + 5) * u);
  c.lineTo(3 * u, (length - 2) * u);
  c.lineTo(3 * u, 6 * u);
  c.closePath();
  paint(c, rgba(blade), P, LW * u * 0.8);
  line(c, -0.8 * u, 8 * u, -0.8 * u, (length - 2) * u, rgba(P.white, 0.75), 1.2 * u);
  c.beginPath(); rrect(c, -8 * u, 3 * u, 16 * u, 4 * u, 2 * u); paint(c, rgba(P.gold), P, LW * u * 0.7);
  c.beginPath(); rrect(c, -2 * u, -6 * u, 4 * u, 10 * u, 2 * u); paint(c, rgba(P.woodDark), P, LW * u * 0.7);
  c.restore();
}

function roundShield(c, u, P, face1, rim = P.gold, r = 14) {
  c.beginPath();
  c.ellipse(0, 0, r * 0.82 * u, r * u, 0, 0, TAU);
  const g = c.createRadialGradient(-4 * u, -5 * u, 0, 0, 0, r * u);
  g.addColorStop(0, rgba(shade(P, face1, -0.3)));
  g.addColorStop(1, rgba(shade(P, face1, 0.15)));
  paint(c, g, P, LW * u);
  c.strokeStyle = rgba(rim);
  c.lineWidth = 2.6 * u;
  c.beginPath(); c.ellipse(0, 0, (r - 2.5) * 0.82 * u, (r - 2.5) * u, 0, 0, TAU); c.stroke();
  c.beginPath(); c.arc(0, 0, 3.4 * u, 0, TAU); paint(c, rgba(rim), P, LW * u * 0.6);
}

/* ============================================================ the cast == */

const DRAW = {
  knight(c, u, P, A) {
    figure(c, u, P, A, {
      skin: P.skin, body: P.accent, legs: P.steel, boots: P.stoneDark, belt: P.woodDark,
      chest(cx, uu, PP, AA, top, bw) {
        // a steel breastplate over the tunic
        cx.beginPath();
        cx.ellipse(0, top + 13 * uu, bw * 0.38, 12 * uu, 0, 0, TAU);
        paint(cx, rgba(shade(PP, PP.steel, -0.1)), PP, LW * uu * 0.8);
        line(cx, -bw * 0.15, top + 9 * uu, -bw * 0.05, top + 16 * uu, rgba(PP.white, 0.7), 2 * uu);
      },
      back(cx, uu, PP, AA) {
        // a cape that flutters
        const f = Math.sin(AA.t * 3 + AA.seed) * 3 * uu;
        cx.beginPath();
        cx.moveTo(-12 * uu, -52 * uu);
        cx.quadraticCurveTo(-26 * uu - f, -30 * uu, -22 * uu - f, -12 * uu);
        cx.lineTo(-6 * uu, -16 * uu);
        cx.closePath();
        paint(cx, rgba(shade(PP, PP.accent, 0.25)), PP, LW * uu);
      },
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath();
        cx.arc(0, hy, hr * 1.06, Math.PI * 1.02, Math.PI * 1.98);
        cx.lineTo(hr * 1.06, hy + 3 * uu);
        cx.lineTo(-hr * 1.06, hy + 3 * uu);
        cx.closePath();
        const g = cx.createLinearGradient(-hr, hy - hr, hr, hy);
        g.addColorStop(0, rgba(shade(PP, PP.steel, -0.35)));
        g.addColorStop(1, rgba(shade(PP, PP.steel, 0.2)));
        paint(cx, g, PP, LW * uu);
        line(cx, -hr * 0.55, hy - hr * 0.55, -hr * 0.2, hy - hr * 0.85, rgba(PP.white, 0.75), 2.2 * uu);
        // plume
        const wave = Math.sin(AA.t * 4 + AA.seed) * 2 * uu;
        cx.beginPath();
        cx.moveTo(0, hy - hr);
        cx.quadraticCurveTo(-10 * uu + wave, hy - hr - 16 * uu, -20 * uu + wave, hy - hr - 4 * uu);
        cx.quadraticCurveTo(-8 * uu, hy - hr - 4 * uu, 0, hy - hr);
        paint(cx, rgba(PP.fire), PP, LW * uu * 0.8);
      },
      offHand: (cx, uu, PP) => { cx.translate(-2 * uu, -6 * uu); roundShield(cx, uu, PP, PP.roofAlt); },
      hand: (cx, uu, PP, AA) => sword(cx, uu, PP, { glow: AA.anim === 'attack' && AA.phase > 0.35 && AA.phase < 0.65 ? PP.fire : null }),
      armIdle: -0.5,
    });
  },

  archer(c, u, P, A) {
    // The bow string pulls back through the wind-up and snaps on release.
    const pull = A.anim === 'attack' ? (A.phase < 0.5 ? A.phase / 0.5 : Math.max(0, 1 - (A.phase - 0.5) * 6)) : 0;
    figure(c, u, P, A, {
      skin: P.skin, body: P.leaf, legs: P.woodDark, boots: P.woodDark, belt: P.wood,
      back(cx, uu, PP) {
        cx.save();
        cx.translate(-10 * uu, -46 * uu);
        cx.rotate(-0.35);
        cx.beginPath(); rrect(cx, -5 * uu, -16 * uu, 10 * uu, 30 * uu, 3 * uu); paint(cx, rgba(PP.woodDark), PP, LW * uu);
        for (const dx of [-2.5, 0.5, 3]) {
          line(cx, dx * uu, -16 * uu, dx * uu, -24 * uu, rgba(PP.wood), 1.6 * uu);
          cx.beginPath();
          cx.moveTo(dx * uu, -27 * uu); cx.lineTo((dx - 2) * uu, -22 * uu); cx.lineTo((dx + 2) * uu, -22 * uu); cx.closePath();
          paint(cx, rgba(PP.accent), PP, 0.8 * uu);
        }
        cx.restore();
      },
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath();
        cx.arc(0, hy, hr * 1.08, Math.PI * 0.92, Math.PI * 2.08);
        cx.quadraticCurveTo(hr * 0.5, hy - hr * 1.9, -hr * 0.4, hy - hr * 1.3);
        cx.closePath();
        paint(cx, rgba(PP.leafDark), PP, LW * uu);
        // a feather
        cx.beginPath();
        cx.ellipse(hr * 0.75, hy - hr * 0.9, 3 * uu, 9 * uu, 0.6, 0, TAU);
        paint(cx, rgba(PP.flower1), PP, LW * uu * 0.7);
      },
      armIdle: -1.35 - pull * 0.1,
      offIdle: -1.2,
      swings: false,
      hand(cx, uu, PP) {
        // The bow, held out in front.
        cx.save();
        cx.rotate(1.35);
        cx.strokeStyle = rgba(PP.outline);
        cx.lineWidth = 6 * uu;
        cx.beginPath(); cx.arc(-10 * uu, 0, 22 * uu, -1.15, 1.15); cx.stroke();
        cx.strokeStyle = rgba(PP.wood);
        cx.lineWidth = 3.6 * uu;
        cx.beginPath(); cx.arc(-10 * uu, 0, 22 * uu, -1.15, 1.15); cx.stroke();
        const sx = -10 * uu + Math.cos(1.15) * 22 * uu;
        const sy = Math.sin(1.15) * 22 * uu;
        const back = -pull * 14 * uu;
        cx.strokeStyle = rgba(PP.string);
        cx.lineWidth = 1.1 * uu;
        cx.beginPath(); cx.moveTo(sx, -sy); cx.lineTo(sx + back, 0); cx.lineTo(sx, sy); cx.stroke();
        if (pull > 0.05) {
          line(cx, sx + back, 0, sx + 26 * uu, 0, rgba(PP.wood), 2 * uu);
          cx.beginPath();
          cx.moveTo(sx + 30 * uu, 0); cx.lineTo(sx + 24 * uu, -3 * uu); cx.lineTo(sx + 24 * uu, 3 * uu); cx.closePath();
          paint(cx, rgba(PP.steel), PP, 0.8 * uu);
        }
        cx.restore();
      },
    });
  },

  scout(c, u, P, A) {
    // Hangs from a paper kite, bobbing in the wind.
    const bob = Math.sin(A.t * 3 + A.seed) * 3 * u;
    c.save();
    c.translate(0, -22 * u + bob);
    const tilt = Math.sin(A.t * 1.7 + A.seed) * 0.08 + (A.anim === 'attack' ? A.swing * 0.15 : 0);
    c.save();
    c.translate(0, -70 * u);
    c.rotate(tilt);
    c.beginPath();
    c.moveTo(0, -34 * u); c.lineTo(44 * u, 0); c.lineTo(0, 12 * u); c.lineTo(-44 * u, 0); c.closePath();
    const g = c.createLinearGradient(-44 * u, -34 * u, 44 * u, 12 * u);
    g.addColorStop(0, rgba(shade(P, P.fish5, -0.35)));
    g.addColorStop(1, rgba(shade(P, P.fish5, 0.15)));
    paint(c, g, P, LW * u);
    c.beginPath(); c.moveTo(0, -34 * u); c.lineTo(44 * u, 0); c.lineTo(0, 0); c.closePath();
    c.fillStyle = rgba(P.flower2, 0.85); c.fill();
    line(c, 0, -34 * u, 0, 12 * u, rgba(P.outline, 0.7), 1.4 * u);
    line(c, -44 * u, 0, 44 * u, 0, rgba(P.outline, 0.7), 1.4 * u);
    // tail ribbons
    for (const k of [0, 1, 2]) {
      const w = Math.sin(A.t * 5 + k + A.seed) * 4 * u;
      c.beginPath(); c.ellipse(-6 * u + w, (20 + k * 9) * u, 4 * u, 2.6 * u, 0.4, 0, TAU);
      paint(c, rgba(k % 2 ? P.accent : P.flower1), P, 0.9 * u);
    }
    c.restore();
    line(c, -14 * u, -66 * u, -8 * u, -42 * u, rgba(P.string), 1.1 * u);
    line(c, 14 * u, -66 * u, 8 * u, -42 * u, rgba(P.string), 1.1 * u);
    c.scale(0.74, 0.74);
    figure(c, u, P, { ...A, anim: 'idle', step: 0 }, {
      skin: P.skin, body: P.fish4, legs: shade(P, P.fish4, 0.45), boots: P.woodDark,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy, hr * 1.05, Math.PI, 0); cx.closePath();
        paint(cx, rgba(PP.woodDark), PP, LW * uu);
        for (const gx of [-7, 9]) {
          cx.beginPath(); cx.arc(gx * uu, hy - 3 * uu, 6.5 * uu, 0, TAU);
          paint(cx, rgba(PP.waterLight, 0.95), PP, LW * uu * 0.8);
          circle(cx, (gx - 2) * uu, hy - 5 * uu, 1.8 * uu, rgba(PP.white, 0.9));
        }
        // scarf streaming behind
        const w = Math.sin(AA.t * 6 + AA.seed) * 3 * uu;
        cx.beginPath();
        cx.moveTo(-10 * uu, hy + hr * 0.9);
        cx.quadraticCurveTo(-30 * uu, hy + hr + w, -44 * uu, hy + hr * 0.6 + w);
        cx.lineTo(-40 * uu, hy + hr * 1.3 + w);
        cx.quadraticCurveTo(-26 * uu, hy + hr * 1.5, -8 * uu, hy + hr * 1.3);
        cx.closePath();
        paint(cx, rgba(PP.accent), PP, LW * uu * 0.8);
      },
      armIdle: -2.6, offIdle: -2.4,
    });
    c.restore();
  },

  rogue(c, u, P, A) {
    const dagger = (cx, uu, PP) => {
      cx.save(); cx.rotate(Math.PI + 0.5);
      cx.beginPath(); cx.moveTo(-2.4 * uu, 4 * uu); cx.lineTo(0, 24 * uu); cx.lineTo(2.4 * uu, 4 * uu); cx.closePath();
      paint(cx, rgba(PP.steel), PP, LW * uu * 0.7);
      cx.beginPath(); rrect(cx, -6 * uu, 2 * uu, 12 * uu, 3 * uu, 1.5 * uu); paint(cx, rgba(PP.fish2), PP, LW * uu * 0.6);
      cx.restore();
    };
    figure(c, u, P, A, {
      skin: P.skin, body: shade(P, P.outline, -0.35), legs: shade(P, P.outline, -0.2), boots: P.outline, belt: P.fish2,
      look: 4,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath();
        cx.arc(0, hy, hr * 1.1, Math.PI * 0.85, Math.PI * 2.15);
        cx.quadraticCurveTo(-hr * 0.2, hy - hr * 2, -hr * 0.9, hy - hr * 1.1);
        cx.closePath();
        paint(cx, rgba(shade(PP, PP.outline, -0.25)), PP, LW * uu);
        cx.beginPath(); rrect(cx, -hr * 0.95, hy + 5 * uu, hr * 1.9, 9 * uu, 4 * uu);
        paint(cx, rgba(shade(PP, PP.outline, -0.25)), PP, LW * uu * 0.7);
      },
      hand: dagger, offHand: dagger, offSwings: true, armIdle: -0.6, offIdle: 0.6,
    });
  },

  bomber(c, u, P, A) {
    figure(c, u, P, A, {
      skin: P.skin, body: P.fish1, legs: P.woodDark, boots: P.outline, belt: P.woodDark, bulk: 1.12,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy - 2 * uu, hr * 1.02, Math.PI * 1.05, Math.PI * 1.95); cx.closePath();
        paint(cx, rgba(PP.wood), PP, LW * uu);
        cx.fillStyle = rgba(PP.woodDark);
        cx.fillRect(-hr, hy - 10 * uu, hr * 2, 5 * uu);
        for (const gx of [-8, 8]) {
          cx.beginPath(); cx.arc(gx * uu, hy - 8 * uu, 6 * uu, 0, TAU);
          paint(cx, rgba(PP.steel), PP, LW * uu * 0.8);
          circle(cx, gx * uu, hy - 8 * uu, 3.6 * uu, rgba(PP.waterLight));
        }
      },
      armIdle: -0.9,
      hand(cx, uu, PP, AA) {
        // the bomb, fuse fizzing
        cx.translate(0, 10 * uu);
        cx.beginPath(); cx.arc(0, 0, 13 * uu, 0, TAU);
        const g = cx.createRadialGradient(-5 * uu, -5 * uu, 0, 0, 0, 13 * uu);
        g.addColorStop(0, rgba(shade(PP, PP.outline, -0.5)));
        g.addColorStop(1, rgba(PP.outline));
        paint(cx, g, PP, LW * uu);
        circle(cx, -4 * uu, -5 * uu, 3 * uu, rgba(PP.white, 0.5));
        line(cx, 6 * uu, -10 * uu, 10 * uu, -17 * uu, rgba(PP.woodDark), 2.6 * uu);
        const spark = 1 + Math.sin(AA.t * 22 + AA.seed) * 0.3;
        circle(cx, 11 * uu, -19 * uu, 5 * uu * spark, rgba(PP.fire, 0.8));
        circle(cx, 11 * uu, -19 * uu, 2.4 * uu * spark, rgba(PP.fireCore));
      },
    });
  },

  healer(c, u, P, A) {
    const glow = 0.5 + Math.sin(A.t * 3 + A.seed) * 0.15 + (A.anim === 'attack' ? Math.sin(A.phase * Math.PI) * 0.5 : 0);
    figure(c, u, P, A, {
      skin: P.skin, body: P.white, robe: true, trim: P.info, sleeve: shade(P, P.white, 0.06),
      chest(cx, uu, PP, AA, top, bw) {
        cx.fillStyle = rgba(PP.info);
        cx.fillRect(-2.5 * uu, top, 5 * uu, 40 * uu);
      },
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy - 2 * uu, hr * 1.06, Math.PI, 0);
        cx.quadraticCurveTo(hr * 1.2, hy + hr * 0.8, hr * 0.8, hy + hr * 1.2);
        cx.lineTo(hr * 0.6, hy);
        cx.lineTo(-hr * 0.6, hy);
        cx.lineTo(-hr * 0.8, hy + hr * 1.2);
        cx.quadraticCurveTo(-hr * 1.2, hy + hr * 0.8, -hr * 1.06, hy - 2 * uu);
        cx.closePath();
        paint(cx, rgba(PP.woodDark), PP, LW * uu);
      },
      armIdle: -2.2 + (A.anim === 'attack' ? -A.swing * 0.2 : 0),
      hand(cx, uu, PP) {
        cx.rotate(2.2);
        line(cx, 0, 0, 0, -10 * uu, rgba(PP.woodDark), 2 * uu);
        const r = 26 * uu * glow;
        const g = cx.createRadialGradient(0, -18 * uu, 0, 0, -18 * uu, r);
        g.addColorStop(0, rgba(PP.glow, 0.75));
        g.addColorStop(1, rgba(PP.glow, 0));
        cx.fillStyle = g;
        cx.fillRect(-r, -18 * uu - r, r * 2, r * 2);
        cx.beginPath(); rrect(cx, -7 * uu, -27 * uu, 14 * uu, 17 * uu, 4 * uu);
        paint(cx, rgba(PP.gold), PP, LW * uu);
        circle(cx, 0, -18.5 * uu, 4 * uu, rgba(PP.fireCore));
      },
    });
  },

  giant(c, u, P, A) {
    const stone = mix(P.cliff, P.stone, 0.4);
    figure(c, u, P, A, {
      skin: P.skin, body: stone, legs: shade(P, stone, 0.25), boots: shade(P, stone, 0.4), bulk: 1.55, headR: 15,
      belt: P.wood, armLen: 1.15, armIdle: -0.15, offIdle: 0.25, offSwings: true,
      chest(cx, uu, PP, AA, top, bw) {
        line(cx, -bw * 0.3, top + 8 * uu, bw * 0.1, top + 20 * uu, rgba(shade(PP, stone, 0.3)), 2 * uu);
        circle(cx, bw * 0.2, top + 10 * uu, 3 * uu, rgba(PP.leaf));
      },
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy - 3 * uu, hr * 1.02, Math.PI * 1.05, Math.PI * 1.95); cx.closePath();
        paint(cx, rgba(PP.woodDark), PP, LW * uu);
      },
      hand(cx, uu, PP) {
        cx.beginPath(); cx.arc(0, 4 * uu, 9 * uu, 0, TAU);
        paint(cx, rgba(shade(PP, stone, 0.1)), PP, LW * uu);
      },
      offHand(cx, uu, PP) {
        cx.beginPath(); cx.arc(0, 4 * uu, 9 * uu, 0, TAU);
        paint(cx, rgba(shade(PP, stone, 0.15)), PP, LW * uu);
      },
    });
  },

  wizard(c, u, P, A) {
    const flare = A.anim === 'attack' ? Math.sin(Math.min(1, A.phase * 1.6) * Math.PI) : 0;
    figure(c, u, P, A, {
      skin: P.skin, body: P.fish2, robe: true, trim: P.gold,
      chest(cx, uu, PP, AA, top) {
        for (const [x, y] of [[-8, 18], [6, 28], [-2, 38], [9, 12]]) circle(cx, x * uu, top + y * uu, 1.7 * uu, rgba(PP.gold));
      },
      hat(cx, uu, PP, AA, hy, hr) {
        // beard first, under the hat brim
        cx.beginPath();
        cx.moveTo(-hr * 0.7, hy + 4 * uu);
        cx.quadraticCurveTo(-hr * 0.5, hy + hr * 1.6, 2 * uu, hy + hr * 1.9);
        cx.quadraticCurveTo(hr * 0.6, hy + hr * 1.5, hr * 0.75, hy + 4 * uu);
        cx.closePath();
        paint(cx, rgba(PP.white), PP, LW * uu);
        const droop = Math.sin(AA.t * 2 + AA.seed) * 2 * uu;
        cx.beginPath();
        cx.moveTo(-hr * 1.5, hy - 5 * uu);
        cx.quadraticCurveTo(0, hy - 1 * uu, hr * 1.5, hy - 5 * uu);
        cx.lineTo(hr * 0.7, hy - 10 * uu);
        cx.quadraticCurveTo(hr * 0.5, hy - hr * 2.4, hr * 1.4 + droop, hy - hr * 2.9);
        cx.quadraticCurveTo(-hr * 0.2, hy - hr * 2.2, -hr * 0.7, hy - 10 * uu);
        cx.closePath();
        paint(cx, cx.createLinearGradient(-hr, hy - hr * 2, hr, hy), PP, LW * uu);
        cx.fillStyle = rgba(shade(PP, PP.fish2, 0.15)); cx.fill();
        cx.stroke();
        cx.fillStyle = rgba(PP.gold);
        cx.fillRect(-hr * 0.85, hy - 11 * uu, hr * 1.7, 3.2 * uu);
        // a star on the hat
        circle(cx, hr * 0.1, hy - hr * 1.4, 2.4 * uu, rgba(PP.gold));
      },
      armIdle: -0.15,
      hand(cx, uu, PP, AA) {
        cx.rotate(Math.PI);
        cx.beginPath(); rrect(cx, -2 * uu, -14 * uu, 4 * uu, 74 * uu, 2 * uu); paint(cx, rgba(PP.wood), PP, LW * uu * 0.8);
        const r = (12 + flare * 14) * uu * (1 + Math.sin(AA.t * 3 + AA.seed) * 0.08);
        const g = cx.createRadialGradient(0, 64 * uu, 0, 0, 64 * uu, r * 1.6);
        g.addColorStop(0, rgba(PP.white));
        g.addColorStop(0.35, rgba(PP.waterLight, 0.95));
        g.addColorStop(1, rgba(PP.magic, 0));
        cx.fillStyle = g;
        cx.fillRect(-r * 1.6, 64 * uu - r * 1.6, r * 3.2, r * 3.2);
      },
    });
  },

  ram(c, u, P, A) {
    const charge = A.anim === 'attack' ? A.lunge * 2 : 0;
    const roll = A.t * (A.anim === 'walk' ? 8 : 0);
    c.save();
    c.translate(charge * u, 0);
    // wheels
    for (const x of [-24, 22]) {
      c.beginPath(); c.arc(x * u, -11 * u, 12 * u, 0, TAU);
      paint(c, rgba(P.woodDark), P, LW * u);
      for (let k = 0; k < 4; k += 1) {
        const a = roll + (k * Math.PI) / 2;
        line(c, x * u, -11 * u, x * u + Math.cos(a) * 9 * u, -11 * u + Math.sin(a) * 9 * u, rgba(P.wood), 2 * u);
      }
      c.beginPath(); c.arc(x * u, -11 * u, 3.6 * u, 0, TAU); paint(c, rgba(P.steel), P, LW * u * 0.6);
    }
    // the log
    c.beginPath(); rrect(c, -42 * u, -44 * u, 74 * u, 28 * u, 13 * u);
    const g = c.createLinearGradient(0, -44 * u, 0, -16 * u);
    g.addColorStop(0, rgba(shade(P, P.wood, -0.25)));
    g.addColorStop(1, rgba(shade(P, P.wood, 0.25)));
    paint(c, g, P, LW * u);
    for (const x of [-28, 6]) {
      c.beginPath(); rrect(c, x * u, -46 * u, 7 * u, 32 * u, 2 * u); paint(c, rgba(P.steel), P, LW * u * 0.7);
    }
    line(c, -36 * u, -38 * u, 20 * u, -38 * u, rgba(P.white, 0.25), 2 * u);
    // the ram's head
    c.beginPath(); c.ellipse(36 * u, -30 * u, 16 * u, 14 * u, 0, 0, TAU);
    paint(c, rgba(shade(P, P.wood, 0.3)), P, LW * u);
    c.lineWidth = 7 * u;
    c.strokeStyle = rgba(P.outline);
    c.beginPath(); c.arc(32 * u, -42 * u, 10 * u, Math.PI * 0.9, Math.PI * 2.2); c.stroke();
    c.lineWidth = 4.6 * u;
    c.strokeStyle = rgba(P.goldDeep);
    c.beginPath(); c.arc(32 * u, -42 * u, 10 * u, Math.PI * 0.9, Math.PI * 2.2); c.stroke();
    if (A.blink) line(c, 41 * u, -32 * u, 46 * u, -32 * u, rgba(P.outline), 1.6 * u);
    else circle(c, 43 * u, -32 * u, 2.8 * u, rgba(P.outline));
    c.restore();
  },

  golem(c, u, P, A) {
    const rock = mix(P.cliff, P.leafDark, 0.25);
    const slam = A.anim === 'attack' ? A.swing : Math.sin(A.t * 1.2 + A.seed) * 0.05;
    const glow = 0.75 + Math.sin(A.t * 2 + A.seed) * 0.25;
    const stepL = Math.max(0, A.step) * 3 * u;
    const stepR = Math.max(0, -A.step) * 3 * u;
    c.beginPath(); rrect(c, -28 * u, -26 * u - stepL, 22 * u, 26 * u, 9 * u); paint(c, rgba(shade(P, rock, 0.25)), P, LW * u);
    c.beginPath(); rrect(c, 6 * u, -26 * u - stepR, 22 * u, 26 * u, 9 * u); paint(c, rgba(shade(P, rock, 0.25)), P, LW * u);
    // arms, back one first
    c.save(); c.translate(-38 * u, -66 * u); c.rotate(0.3 - slam * 0.6);
    c.beginPath(); c.ellipse(0, 18 * u, 12 * u, 20 * u, 0, 0, TAU); paint(c, rgba(shade(P, rock, 0.15)), P, LW * u);
    c.restore();
    blobPart(c, u, P, 0, -56 * u - A.breathe * 0.5 * u, 42 * u, 40 * u, rock);
    c.beginPath(); c.ellipse(-6 * u, -88 * u, 32 * u, 12 * u, -0.2, 0, TAU); paint(c, rgba(P.leaf), P, LW * u);
    c.beginPath(); c.ellipse(24 * u, -64 * u, 10 * u, 6 * u, 0.6, 0, TAU); paint(c, rgba(P.leafLight), P, LW * u * 0.7);
    for (const [x, y, k] of [[-20, -96, 1], [4, -99, 2], [18, -92, 3]]) circle(c, x * u, y * u, 3.2 * u, rgba(P[`flower${k}`]));
    ellipse(c, -12 * u, -60 * u, 6 * u, 4.5 * u, rgba(P.eye, glow));
    ellipse(c, 12 * u, -60 * u, 6 * u, 4.5 * u, rgba(P.eye, glow));
    c.save(); c.translate(38 * u, -66 * u); c.rotate(-0.3 + slam * 0.6);
    c.beginPath(); c.ellipse(0, 18 * u, 12 * u, 20 * u, 0, 0, TAU); paint(c, rgba(shade(P, rock, 0.05)), P, LW * u);
    c.restore();
  },

  /* --- round 6: the new heroes --- */

  wallbreaker(c, u, P, A) {
    // A small sapper with a huge bomb held over his head, fuse fizzing.
    const fizz = Math.sin(A.t * 20 + A.seed) * 0.5 + 0.5;
    figure(c, u, P, A, {
      skin: P.skin, body: P.leafAutumn, legs: P.woodDark, boots: P.woodDark, belt: P.wood, bulk: 0.85, headR: 18,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy - 2 * uu, hr * 1.05, Math.PI * 1.02, Math.PI * 1.98); cx.closePath();
        paint(cx, rgba(PP.steel), PP, LW * uu);
        cx.beginPath(); cx.ellipse(0, hy - 1 * uu, hr * 1.25, 3 * uu, 0, 0, TAU); paint(cx, rgba(shade(PP, PP.steel, 0.15)), PP, LW * uu * 0.7);
      },
      armIdle: -2.7, offIdle: -2.5, swings: false,
      hand(cx, uu, PP) {
        cx.save();
        cx.rotate(2.7);
        cx.translate(-10 * uu, -14 * uu);
        circle(cx, 0, 0, 15 * uu, rgba(PP.outline));
        const g = cx.createRadialGradient(-5 * uu, -5 * uu, 0, 0, 0, 14 * uu);
        g.addColorStop(0, rgba(mix(PP.outline, PP.white, 0.4)));
        g.addColorStop(1, rgba(PP.outline));
        circle(cx, 0, 0, 13.4 * uu, g);
        circle(cx, -5 * uu, -5 * uu, 3 * uu, rgba(PP.white, 0.35));
        line(cx, 4 * uu, -12 * uu, 8 * uu, -19 * uu, rgba(PP.woodLight), 1.8 * uu);
        circle(cx, 8 * uu, -20 * uu, (2 + fizz * 2) * uu, rgba(PP.fireCore ?? PP.gold, 0.9));
        cx.restore();
      },
    });
  },

  shieldmaiden(c, u, P, A) {
    figure(c, u, P, A, {
      skin: P.skin, body: P.info, legs: P.steel, boots: P.stoneDark, belt: P.woodDark, bulk: 1.12,
      chest(cx, uu, PP, AA, top, bw) {
        cx.beginPath(); cx.ellipse(0, top + 12 * uu, bw * 0.36, 11 * uu, 0, 0, TAU);
        paint(cx, rgba(shade(PP, PP.steel, -0.05)), PP, LW * uu * 0.8);
      },
      hat(cx, uu, PP, AA, hy, hr) {
        // braids, then a winged helm
        for (const s of [-1, 1]) {
          cx.beginPath(); cx.ellipse(s * hr * 0.95, hy + hr * 0.7, 4 * uu, 11 * uu, s * 0.15, 0, TAU);
          paint(cx, rgba(PP.gold), PP, LW * uu * 0.8);
        }
        cx.beginPath(); cx.arc(0, hy - 1 * uu, hr * 1.04, Math.PI * 1.02, Math.PI * 1.98); cx.closePath();
        paint(cx, rgba(PP.steel), PP, LW * uu);
        for (const s of [-1, 1]) {
          cx.beginPath();
          cx.moveTo(s * hr * 0.9, hy - hr * 0.4);
          cx.quadraticCurveTo(s * hr * 1.7, hy - hr * 1.2, s * hr * 1.3, hy - hr * 1.5);
          cx.quadraticCurveTo(s * hr * 1.2, hy - hr * 0.9, s * hr * 0.75, hy - hr * 0.75);
          cx.closePath();
          paint(cx, rgba(PP.white), PP, LW * uu * 0.7);
        }
      },
      // a big round shield held out in front
      offIdle: -0.9,
      offHand: (cx, uu, PP) => { cx.translate(6 * uu, -2 * uu); roundShield(cx, uu, PP, PP.info, PP.gold, 21); },
      hand: (cx, uu, PP) => sword(cx, uu, PP, { length: 30 }),
      armIdle: -0.45,
    });
  },

  monk(c, u, P, A) {
    const hum = 0.5 + Math.sin(A.t * 2.5 + A.seed) * 0.2 + (A.anim === 'attack' ? Math.sin(A.phase * Math.PI) * 0.4 : 0);
    figure(c, u, P, A, {
      skin: mix(P.skin, P.woodDark, 0.2), body: P.leafAutumn, robe: true, trim: P.gold, sleeve: shade(P, P.leafAutumn, 0.08),
      chest(cx, uu, PP, AA, top, bw) {
        // a sash, and prayer beads
        line(cx, -bw * 0.4, top + 2 * uu, bw * 0.3, top + 30 * uu, rgba(PP.flower3 ?? PP.gold), 4 * uu);
        for (let i = 0; i < 6; i += 1) circle(cx, (-7 + i * 2.8) * uu, top + (6 + Math.abs(i - 2.5) * 2) * uu, 1.5 * uu, rgba(PP.woodDark));
      },
      hat(cx, uu, PP, AA, hy, hr) {
        // shaved head with a soft halo behind it
        const g = cx.createRadialGradient(0, hy, hr * 0.8, 0, hy, hr * 1.8);
        g.addColorStop(0, rgba(PP.glow, 0.45 * hum));
        g.addColorStop(1, rgba(PP.glow, 0));
        cx.fillStyle = g;
        cx.fillRect(-hr * 2, hy - hr * 2, hr * 4, hr * 4);
      },
      armIdle: -1.1, offIdle: -1.0, swings: false,
      hand(cx, uu, PP) {
        // a walking staff with a little bell
        cx.rotate(Math.PI + 0.05);
        cx.beginPath(); rrect(cx, -1.8 * uu, -16 * uu, 3.6 * uu, 66 * uu, 1.8 * uu); paint(cx, rgba(PP.wood), PP, LW * uu * 0.7);
        circle(cx, 0, 52 * uu, 4 * uu, rgba(PP.gold));
      },
    });
  },

  firemage(c, u, P, A) {
    const flare = A.anim === 'attack' ? Math.sin(Math.min(1, A.phase * 1.6) * Math.PI) : 0;
    figure(c, u, P, A, {
      skin: P.skin, body: P.roof, robe: true, trim: P.gold,
      chest(cx, uu, PP, AA, top) {
        cx.beginPath(); cx.moveTo(-6 * uu, top + 4 * uu); cx.lineTo(0, top + 16 * uu); cx.lineTo(6 * uu, top + 4 * uu);
        cx.strokeStyle = rgba(PP.gold); cx.lineWidth = 2 * uu; cx.stroke();
      },
      hat(cx, uu, PP, AA, hy, hr) {
        // a hood that peaks, and red hair spilling out
        for (const s of [-1, 1]) {
          cx.beginPath(); cx.ellipse(s * hr * 0.85, hy + hr * 0.5, 5 * uu, 10 * uu, s * 0.3, 0, TAU);
          paint(cx, rgba(PP.fire), PP, LW * uu * 0.8);
        }
        cx.beginPath();
        cx.moveTo(-hr * 1.15, hy + hr * 0.3);
        cx.quadraticCurveTo(-hr * 1.2, hy - hr * 1.2, hr * 0.3, hy - hr * 1.9);
        cx.quadraticCurveTo(hr * 1.3, hy - hr * 0.9, hr * 1.15, hy + hr * 0.3);
        cx.quadraticCurveTo(hr * 0.7, hy - hr * 0.5, 0, hy - hr * 0.55);
        cx.quadraticCurveTo(-hr * 0.7, hy - hr * 0.5, -hr * 1.15, hy + hr * 0.3);
        paint(cx, rgba(shade(PP, PP.roof, 0.15)), PP, LW * uu);
      },
      armIdle: -2.0 - flare * 0.4, swings: false,
      hand(cx, uu, PP, AA) {
        // a fireball cupped in the hand
        cx.rotate(2.0);
        const r = (9 + flare * 8) * uu * (1 + Math.sin(AA.t * 6 + AA.seed) * 0.06);
        const g = cx.createRadialGradient(0, -12 * uu, 0, 0, -12 * uu, r * 1.8);
        g.addColorStop(0, rgba(PP.white));
        g.addColorStop(0.3, rgba(PP.fireCore ?? PP.gold, 0.95));
        g.addColorStop(0.7, rgba(PP.fire, 0.7));
        g.addColorStop(1, rgba(PP.fire, 0));
        cx.fillStyle = g;
        cx.fillRect(-r * 1.8, -12 * uu - r * 1.8, r * 3.6, r * 3.6);
      },
    });
  },

  tamer(c, u, P, A) {
    figure(c, u, P, A, {
      skin: mix(P.skin, P.woodDark, 0.15), body: P.leafDark, legs: P.woodDark, boots: P.woodDark, belt: P.woodLight,
      back(cx, uu, PP, AA) {
        // a fur cape
        const f = Math.sin(AA.t * 2.5 + AA.seed) * 2 * uu;
        cx.beginPath();
        cx.moveTo(-14 * uu, -54 * uu);
        cx.quadraticCurveTo(-30 * uu - f, -32 * uu, -24 * uu - f, -10 * uu);
        cx.lineTo(-4 * uu, -14 * uu);
        cx.closePath();
        paint(cx, rgba(mix(PP.stone, PP.woodLight, 0.4)), PP, LW * uu);
      },
      hat(cx, uu, PP, AA, hy, hr) {
        // a wolf-head hood: ears up
        cx.beginPath(); cx.arc(0, hy - 1 * uu, hr * 1.06, Math.PI * 1.0, Math.PI * 2.0); cx.closePath();
        paint(cx, rgba(mix(PP.stone, PP.woodLight, 0.4)), PP, LW * uu);
        for (const s of [-1, 1]) {
          pathOf(cx, [[s * hr * 0.35, hy - hr * 0.9], [s * hr * 0.75, hy - hr * 1.65], [s * hr * 0.95, hy - hr * 0.75]]);
          paint(cx, rgba(mix(PP.stone, PP.woodLight, 0.25)), PP, LW * uu * 0.8);
        }
      },
      hand(cx, uu, PP) {
        // a short club
        cx.rotate(Math.PI + 0.25);
        cx.beginPath(); rrect(cx, -2.4 * uu, -6 * uu, 4.8 * uu, 34 * uu, 2.4 * uu); paint(cx, rgba(PP.wood), PP, LW * uu * 0.8);
        cx.beginPath(); cx.ellipse(0, 26 * uu, 6 * uu, 8 * uu, 0, 0, TAU); paint(cx, rgba(PP.woodDark), PP, LW * uu * 0.8);
      },
      armIdle: -0.5,
    });
  },

  wolf(c, u, P, A) {
    const fur = mix(P.stone, P.woodLight, 0.25);
    const run = A.anim === 'walk' ? Math.sin(A.t * 14 + A.seed) : 0;
    const bite = A.anim === 'attack' ? A.lunge * 1.5 : 0;
    c.save();
    c.translate(bite * u, 0);
    // legs
    for (const [x, ph] of [[-20, 1], [-12, -1], [12, 1], [20, -1]]) {
      const sw = run * ph * 5 * u;
      limb(c, u, P, x * u, -18 * u, x * u + sw, -2 * u, 6 * u, shade(P, fur, x < 0 ? 0.15 : 0.05));
    }
    // tail
    const wag = Math.sin(A.t * 5 + A.seed) * 4 * u;
    c.beginPath(); c.moveTo(-26 * u, -26 * u); c.quadraticCurveTo(-40 * u, -34 * u + wag, -44 * u, -22 * u + wag);
    c.quadraticCurveTo(-36 * u, -24 * u, -24 * u, -20 * u); paint(c, rgba(fur), P, LW * u);
    // body and head
    blobPart(c, u, P, 0, -24 * u, 28 * u, 13 * u, fur);
    blobPart(c, u, P, 26 * u, -34 * u, 12 * u, 11 * u, fur);
    c.beginPath(); c.ellipse(36 * u, -30 * u, 8 * u, 5 * u, 0.15, 0, TAU); paint(c, rgba(shade(P, fur, -0.15)), P, LW * u);
    circle(c, 43 * u, -31 * u, 2.2 * u, rgba(P.outline));
    for (const x of [21, 29]) {
      pathOf(c, [[x * u, -42 * u], [(x + 2) * u, -52 * u], [(x + 6) * u, -42 * u]]);
      paint(c, rgba(shade(P, fur, 0.1)), P, LW * u * 0.8);
    }
    if (A.blink) line(c, 29 * u, -37 * u, 33 * u, -37 * u, rgba(P.outline), 1.4 * u);
    else circle(c, 31 * u, -37 * u, 2 * u, rgba(P.outline));
    c.restore();
  },

  skyrider(c, u, P, A) {
    // A rider on a great hawk; the wings beat.
    const beat = Math.sin(A.t * 7 + A.seed);
    const hawk = mix(P.woodLight, P.woodDark, 0.35);
    c.save();
    c.translate(0, -26 * u + beat * 2 * u);
    for (const s of [-1, 1]) {
      c.save();
      c.translate(s * 8 * u, -30 * u);
      c.rotate(s * (0.25 + beat * 0.45));
      c.beginPath();
      c.moveTo(0, 0);
      c.quadraticCurveTo(s * 34 * u, -18 * u, s * 52 * u, -6 * u);
      c.quadraticCurveTo(s * 34 * u, 4 * u, 0, 8 * u);
      paint(c, rgba(shade(P, hawk, s < 0 ? 0.15 : 0)), P, LW * u);
      for (const k of [0.5, 0.75]) line(c, s * 52 * k * u, -6 * k * u, s * 46 * k * u, 6 * u, rgba(P.outline, 0.35), 1.2 * u);
      c.restore();
    }
    blobPart(c, u, P, 0, -26 * u, 26 * u, 14 * u, hawk);
    // head, beak
    blobPart(c, u, P, 26 * u, -34 * u, 10 * u, 9 * u, P.white);
    pathOf(c, [[34 * u, -36 * u], [44 * u, -32 * u], [34 * u, -29 * u]]);
    paint(c, rgba(P.gold), P, LW * u * 0.8);
    circle(c, 29 * u, -37 * u, 1.8 * u, rgba(P.outline));
    // tail
    pathOf(c, [[-24 * u, -28 * u], [-40 * u, -34 * u], [-38 * u, -20 * u]]);
    paint(c, rgba(shade(P, hawk, 0.2)), P, LW * u);
    // the rider, sitting
    c.save();
    c.translate(-2 * u, -30 * u);
    c.scale(0.55, 0.55);
    figure(c, u, P, A, {
      skin: P.skin, body: P.info, legs: P.woodDark, boots: P.woodDark,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy - 1 * uu, hr * 1.05, Math.PI * 1.0, Math.PI * 2.0); cx.closePath();
        paint(cx, rgba(PP.woodDark), PP, LW * uu);
        cx.fillStyle = rgba(PP.waterLight, 0.85);
        cx.fillRect(-hr * 0.4, hy - hr * 0.55, hr * 1.1, 5 * uu);
      },
      hand: (cx, uu, PP) => sword(cx, uu, PP, { length: 30 }),
      armIdle: -0.6,
    });
    c.restore();
    c.restore();
  },

  frostwitch(c, u, P, A) {
    const flare = A.anim === 'attack' ? Math.sin(Math.min(1, A.phase * 1.6) * Math.PI) : 0;
    figure(c, u, P, A, {
      skin: mix(P.skin, P.white, 0.25), body: P.gem ?? P.waterLight, robe: true, trim: P.white,
      chest(cx, uu, PP, AA, top) {
        for (const [x, y] of [[-7, 14], [5, 24], [-2, 34]]) {
          pathOf(cx, [[x * uu, (top + y - 3 * uu)], [(x + 2) * uu, top + y * uu], [x * uu, top + (y + 3) * uu], [(x - 2) * uu, top + y * uu]]);
          paint(cx, rgba(PP.white), PP, 0.6 * uu);
        }
      },
      hat(cx, uu, PP, AA, hy, hr) {
        // white hair, an icy crown of spikes
        // a cap of hair over the top of the head, and a long lock either side
        cx.beginPath(); cx.arc(0, hy - 1 * uu, hr * 1.08, Math.PI * 1.02, Math.PI * 1.98); cx.closePath();
        paint(cx, rgba(PP.white), PP, LW * uu);
        for (const sd of [-1, 1]) {
          cx.beginPath(); cx.ellipse(sd * hr * 0.98, hy + hr * 0.55, 4.2 * uu, 12 * uu, sd * 0.12, 0, TAU);
          paint(cx, rgba(PP.white), PP, LW * uu * 0.8);
        }
        for (const [x, h] of [[-0.6, 0.9], [-0.25, 1.4], [0.15, 1.7], [0.55, 1.25]]) {
          pathOf(cx, [[(x - 0.12) * hr, hy - hr * 0.8], [x * hr, hy - hr * (0.8 + h * 0.7)], [(x + 0.12) * hr, hy - hr * 0.8]]);
          paint(cx, rgba(PP.waterLight), PP, LW * uu * 0.7);
        }
      },
      armIdle: -0.15,
      hand(cx, uu, PP, AA) {
        cx.rotate(Math.PI);
        cx.beginPath(); rrect(cx, -2 * uu, -14 * uu, 4 * uu, 70 * uu, 2 * uu); paint(cx, rgba(mix(PP.white, PP.waterLight, 0.5)), PP, LW * uu * 0.8);
        // the crystal at the top
        const r = (8 + flare * 8) * uu;
        const g = cx.createRadialGradient(0, 62 * uu, 0, 0, 62 * uu, r * 2);
        g.addColorStop(0, rgba(PP.white, 0.9));
        g.addColorStop(1, rgba(PP.waterLight, 0));
        cx.fillStyle = g;
        cx.fillRect(-r * 2, 62 * uu - r * 2, r * 4, r * 4);
        pathOf(cx, [[0, 52 * uu], [6 * uu, 62 * uu], [0, 74 * uu], [-6 * uu, 62 * uu]]);
        paint(cx, rgba(PP.waterLight), PP, LW * uu * 0.7);
      },
    });
  },

  stonegolem(c, u, P, A) {
    const rock = mix(P.stone, P.cliffDark, 0.35);
    const slam = A.anim === 'attack' ? A.swing : Math.sin(A.t * 1.1 + A.seed) * 0.05;
    const glow = 0.75 + Math.sin(A.t * 1.6 + A.seed) * 0.25;
    const stepL = Math.max(0, A.step) * 3 * u;
    const stepR = Math.max(0, -A.step) * 3 * u;
    c.beginPath(); rrect(c, -30 * u, -26 * u - stepL, 24 * u, 26 * u, 6 * u); paint(c, rgba(shade(P, rock, 0.25)), P, LW * u);
    c.beginPath(); rrect(c, 6 * u, -26 * u - stepR, 24 * u, 26 * u, 6 * u); paint(c, rgba(shade(P, rock, 0.25)), P, LW * u);
    c.save(); c.translate(-42 * u, -68 * u); c.rotate(0.3 - slam * 0.6);
    c.beginPath(); rrect(c, -12 * u, -4 * u, 24 * u, 44 * u, 8 * u); paint(c, rgba(shade(P, rock, 0.15)), P, LW * u);
    c.restore();
    // the body: blocky, with cracks and a crystal seam
    c.beginPath(); rrect(c, -40 * u, -100 * u - A.breathe * 0.5 * u, 80 * u, 78 * u, 16 * u);
    paint(c, litGrad(c, -40 * u, -100 * u, 80 * u, 78 * u, rock, P), P, LW * u);
    line(c, -20 * u, -92 * u, -8 * u, -70 * u, rgba(P.outline, 0.45), 1.6 * u);
    line(c, 18 * u, -60 * u, 28 * u, -40 * u, rgba(P.outline, 0.45), 1.6 * u);
    for (const [x, y] of [[-24, -40], [24, -84]]) {
      pathOf(c, [[x * u, (y - 7) * u], [(x + 4) * u, y * u], [x * u, (y + 7) * u], [(x - 4) * u, y * u]]);
      paint(c, rgba(P.gem ?? P.waterLight, glow), P, LW * u * 0.6);
    }
    ellipse(c, -13 * u, -72 * u, 6 * u, 4 * u, rgba(P.gem ?? P.eye, glow));
    ellipse(c, 13 * u, -72 * u, 6 * u, 4 * u, rgba(P.gem ?? P.eye, glow));
    c.save(); c.translate(42 * u, -68 * u); c.rotate(-0.3 + slam * 0.6);
    c.beginPath(); rrect(c, -12 * u, -4 * u, 24 * u, 44 * u, 8 * u); paint(c, rgba(shade(P, rock, 0.05)), P, LW * u);
    c.restore();
  },

  /* --- the keep's guards --- */

  spearman(c, u, P, A) {
    DRAW.soldier(c, u, P, A);
  },

  archerguard(c, u, P, A) {
    // An archer in the keep's red, with a steel cap over the hood.
    DRAW.archer(c, u, Object.assign(Object.create(P), { leaf: P.roofAlt, leafDark: P.steel }), A);
  },

  knightguard(c, u, P, A) {
    // A knight in full plate with the keep's colours on the shield.
    DRAW.knight(c, u, Object.assign(Object.create(P), { accent: mix(P.steel, P.outline, 0.25), roofAlt: P.roofAlt, fire: P.roofAlt }), A);
  },

  /* --- the campaign: the Gloom that marches on the keep --- */

  gloomling(c, u, P, A) {
    figure(c, u, P, A, {
      skin: P.gloom, body: P.gloomDark, legs: P.gloomDark, boots: P.outline, headR: 22, bulk: 0.85,
      eyes: P.eye, glow: P.eye, mouth: false, armIdle: -0.6,
      hat(cx, uu, PP, AA, hy, hr) {
        for (const side of [-1, 1]) {
          const flick = Math.sin(AA.t * 5 + AA.seed + side) * 0.1;
          cx.save(); cx.translate(side * hr * 0.8, hy - hr * 0.3); cx.rotate(side * (0.9 + flick));
          cx.beginPath(); cx.moveTo(-5 * uu, 0); cx.quadraticCurveTo(0, -24 * uu, 3 * uu, -26 * uu); cx.quadraticCurveTo(6 * uu, -8 * uu, 5 * uu, 2 * uu); cx.closePath();
          paint(cx, rgba(PP.gloom), PP, LW * uu);
          cx.restore();
        }
        // a toothy grin
        cx.fillStyle = rgba(PP.white);
        for (const tx of [-4, 1, 6]) { cx.beginPath(); cx.moveTo(tx * uu, hy + 8 * uu); cx.lineTo((tx + 2) * uu, hy + 12 * uu); cx.lineTo((tx + 4) * uu, hy + 8 * uu); cx.fill(); }
      },
      hand(cx, uu, PP) {
        cx.rotate(Math.PI + 0.3);
        cx.beginPath(); rrect(cx, -1.6 * uu, -8 * uu, 3.2 * uu, 40 * uu, 1.6 * uu); paint(cx, rgba(PP.woodDark), PP, LW * uu * 0.7);
        cx.beginPath(); cx.moveTo(-4 * uu, 30 * uu); cx.lineTo(0, 42 * uu); cx.lineTo(4 * uu, 30 * uu); cx.closePath(); paint(cx, rgba(PP.stoneDark), PP, LW * uu * 0.7);
      },
    });
  },

  mudbrute(c, u, P, A) {
    figure(c, u, P, A, {
      skin: P.mud, body: shade(P, P.mud, 0.15), legs: shade(P, P.mud, 0.3), boots: P.outline, bulk: 1.6, headR: 17,
      eyes: P.eye, glow: P.eye, mouth: false, armLen: 1.2, armIdle: -0.3, offIdle: 0.3,
      chest(cx, uu, PP, AA, top, bw) {
        for (const [x, y, r] of [[-0.2, 14, 4], [0.22, 26, 3], [-0.05, 32, 2.5]]) circle(cx, x * bw, top + y * uu, r * uu, rgba(shade(PP, PP.mud, -0.25)));
      },
      hat(cx, uu, PP, AA, hy, hr) {
        for (const side of [-1, 1]) {
          cx.beginPath(); cx.moveTo(side * hr * 0.5, hy - hr * 0.6); cx.quadraticCurveTo(side * hr * 1.4, hy - hr * 1.3, side * hr * 1.1, hy - hr * 1.9); cx.quadraticCurveTo(side * hr * 0.9, hy - hr * 1.0, side * hr * 0.2, hy - hr * 0.8); cx.closePath();
          paint(cx, rgba(PP.stoneLight), PP, LW * uu * 0.8);
        }
      },
      hand(cx, uu, PP) {
        cx.rotate(Math.PI + 0.2);
        cx.beginPath(); cx.moveTo(-3 * uu, -4 * uu); cx.lineTo(3 * uu, -4 * uu); cx.lineTo(8 * uu, 36 * uu); cx.quadraticCurveTo(0, 44 * uu, -8 * uu, 36 * uu); cx.closePath();
        paint(cx, rgba(PP.woodDark), PP, LW * uu);
      },
    });
  },

  shellback(c, u, P, A) {
    // A beetle under a heavy shell: arrows and cannonballs glance off it.
    const scuttle = A.anim === 'walk' ? Math.sin(A.t * 14 + A.seed) : 0;
    for (let i = 0; i < 3; i += 1) {
      for (const side of [-1, 1]) {
        const k = (i % 2 ? 1 : -1) * scuttle * side;
        line(c, (-14 + i * 14) * u, -12 * u, (-18 + i * 14 + k * 4) * u, -1 * u, rgba(P.outline), 4.4 * u);
      }
    }
    c.beginPath(); c.ellipse(30 * u, -22 * u, 12 * u, 11 * u, 0, 0, TAU); paint(c, rgba(P.gloomDark), P, LW * u);
    ellipse(c, 34 * u, -24 * u, 3 * u, 3 * u, rgba(P.eye));
    line(c, 38 * u, -30 * u, 48 * u, -40 * u, rgba(P.outline), 2 * u);
    c.beginPath();
    c.moveTo(-34 * u, -12 * u);
    c.quadraticCurveTo(-34 * u, -52 * u - A.breathe * u, 4 * u, -54 * u - A.breathe * u);
    c.quadraticCurveTo(34 * u, -50 * u, 32 * u, -12 * u);
    c.closePath();
    const g = c.createLinearGradient(-30 * u, -54 * u, 30 * u, -12 * u);
    g.addColorStop(0, rgba(shade(P, P.shell, -0.4)));
    g.addColorStop(0.5, rgba(P.shell));
    g.addColorStop(1, rgba(shade(P, P.shell, 0.35)));
    paint(c, g, P, LW * u);
    line(c, 0, -52 * u, -2 * u, -13 * u, rgba(P.outline, 0.8), 2 * u);
    for (const [x, y] of [[-18, -34], [16, -36], [-8, -22], [12, -20]]) {
      c.beginPath(); c.ellipse(x * u, y * u, 5 * u, 3.4 * u, 0, 0, TAU); paint(c, rgba(shade(P, P.shell, -0.2)), P, 1.2 * u);
    }
    ellipse(c, -14 * u, -44 * u, 8 * u, 3 * u, rgba(P.white, 0.5), -0.4);
  },

  duskbat(c, u, P, A) {
    const flap = Math.sin(A.t * 14 + A.seed);
    const hover = Math.sin(A.t * 3 + A.seed) * 4 * u;
    c.save();
    c.translate(0, -52 * u + hover);
    for (const side of [-1, 1]) {
      c.beginPath();
      c.moveTo(side * 8 * u, -4 * u);
      c.quadraticCurveTo(side * 30 * u, (-30 - flap * 14) * u, side * 50 * u, (-10 - flap * 20) * u);
      c.lineTo(side * 40 * u, (2 - flap * 10) * u);
      c.lineTo(side * 30 * u, (-2 - flap * 6) * u);
      c.lineTo(side * 20 * u, (6 - flap * 4) * u);
      c.quadraticCurveTo(side * 12 * u, 8 * u, side * 6 * u, 6 * u);
      c.closePath();
      paint(c, rgba(side < 0 ? shade(P, P.gloomDark, 0.2) : P.gloomDark), P, LW * u);
    }
    blobPart(c, u, P, 0, 0, 13 * u, 14 * u, P.gloom);
    for (const side of [-1, 1]) {
      c.beginPath(); c.moveTo(side * 4 * u, -10 * u); c.lineTo(side * 10 * u, -24 * u); c.lineTo(side * 11 * u, -8 * u); c.closePath();
      paint(c, rgba(P.gloom), P, LW * u * 0.8);
    }
    ellipse(c, -4.5 * u, -1 * u, 3 * u, 2.4 * u, rgba(P.eye));
    ellipse(c, 4.5 * u, -1 * u, 3 * u, 2.4 * u, rgba(P.eye));
    c.restore();
  },

  hexer(c, u, P, A) {
    const pulse = A.anim === 'attack' ? Math.sin(A.phase * Math.PI) : 0;
    figure(c, u, P, A, {
      skin: P.gloom, body: P.gloomDark, robe: true, trim: P.magic, eyes: P.eye, glow: P.eye, mouth: false,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath();
        cx.moveTo(-hr * 1.2, hy + hr * 0.7);
        cx.quadraticCurveTo(-hr * 1.3, hy - hr * 1.2, 0, hy - hr * 2.1);
        cx.quadraticCurveTo(hr * 1.3, hy - hr * 1.2, hr * 1.2, hy + hr * 0.7);
        cx.quadraticCurveTo(hr * 0.6, hy - hr * 0.2, 0, hy - hr * 0.3);
        cx.quadraticCurveTo(-hr * 0.6, hy - hr * 0.2, -hr * 1.2, hy + hr * 0.7);
        cx.closePath();
        paint(cx, rgba(shade(PP, PP.gloomDark, 0.15)), PP, LW * uu);
      },
      armIdle: -0.1,
      hand(cx, uu, PP, AA) {
        cx.rotate(Math.PI);
        cx.beginPath(); rrect(cx, -2 * uu, -10 * uu, 4 * uu, 66 * uu, 2 * uu); paint(cx, rgba(PP.woodDark), PP, LW * uu * 0.8);
        const r = (9 + pulse * 10) * uu;
        const g = cx.createRadialGradient(0, 60 * uu, 0, 0, 60 * uu, r * 1.8);
        g.addColorStop(0, rgba(PP.white));
        g.addColorStop(0.35, rgba(PP.magic, 0.9));
        g.addColorStop(1, rgba(PP.magic, 0));
        cx.fillStyle = g;
        cx.fillRect(-r * 2, 60 * uu - r * 2, r * 4, r * 4);
      },
    });
  },

  tyrant(c, u, P, A) {
    figure(c, u, P, A, {
      skin: shade(P, P.gloom, 0.2), body: P.outline, legs: shade(P, P.gloomDark, 0.2), boots: P.outline, bulk: 1.7, headR: 19,
      eyes: P.fire, glow: P.fire, mouth: false, armLen: 1.25, belt: P.gold,
      back(cx, uu, PP, AA) {
        const f = Math.sin(AA.t * 2 + AA.seed) * 4 * uu;
        cx.beginPath();
        cx.moveTo(-26 * uu, -56 * uu);
        cx.quadraticCurveTo(-42 * uu - f, -28 * uu, -36 * uu - f, 0);
        cx.lineTo(28 * uu, 0);
        cx.quadraticCurveTo(30 * uu, -30 * uu, 24 * uu, -56 * uu);
        cx.closePath();
        paint(cx, rgba(PP.roofDark), PP, LW * uu);
      },
      chest(cx, uu, PP, AA, top, bw) {
        for (const x of [-0.3, 0.3]) {
          cx.beginPath(); cx.ellipse(x * bw, top + 6 * uu, 10 * uu, 7 * uu, 0, 0, TAU);
          paint(cx, rgba(PP.stoneDark), PP, LW * uu * 0.8);
          cx.beginPath(); cx.moveTo(x * bw - 3 * uu, top); cx.lineTo(x * bw, top - 10 * uu); cx.lineTo(x * bw + 3 * uu, top); cx.closePath();
          paint(cx, rgba(PP.stoneLight), PP, LW * uu * 0.6);
        }
      },
      hat(cx, uu, PP, AA, hy, hr) {
        for (const side of [-1, 1]) {
          cx.beginPath();
          cx.moveTo(side * hr * 0.6, hy - hr * 0.5);
          cx.quadraticCurveTo(side * hr * 1.9, hy - hr * 0.9, side * hr * 1.7, hy - hr * 2.4);
          cx.quadraticCurveTo(side * hr * 1.3, hy - hr * 1.3, side * hr * 0.2, hy - hr * 0.9);
          cx.closePath();
          paint(cx, rgba(PP.stoneLight), PP, LW * uu);
        }
        cx.beginPath();
        for (let k = 0; k < 5; k += 1) {
          const x = (-hr * 0.8) + (k * hr * 0.4);
          cx.moveTo(x - 3 * uu, hy - hr * 0.75); cx.lineTo(x, hy - hr * 1.35); cx.lineTo(x + 3 * uu, hy - hr * 0.75);
        }
        cx.fillStyle = rgba(PP.gold); cx.fill(); cx.lineWidth = LW * uu * 0.6; cx.strokeStyle = rgba(PP.outline); cx.stroke();
      },
      hand(cx, uu, PP) {
        cx.rotate(Math.PI + 0.2);
        cx.beginPath(); rrect(cx, -2.4 * uu, -10 * uu, 4.8 * uu, 56 * uu, 2 * uu); paint(cx, rgba(PP.woodDark), PP, LW * uu * 0.8);
        cx.beginPath();
        cx.moveTo(0, 30 * uu); cx.quadraticCurveTo(22 * uu, 30 * uu, 24 * uu, 50 * uu); cx.quadraticCurveTo(10 * uu, 46 * uu, 0, 48 * uu);
        cx.quadraticCurveTo(-10 * uu, 46 * uu, -24 * uu, 50 * uu); cx.quadraticCurveTo(-22 * uu, 30 * uu, 0, 30 * uu);
        paint(cx, rgba(PP.steel), PP, LW * uu);
      },
    });
  },

  skitter(c, u, P, A) {
    // A quick four-legged imp, low to the ground, tail up.
    const run = A.anim === 'walk' ? Math.sin(A.t * 18 + A.seed) : 0;
    for (const [x, ph] of [[-16, 0], [-6, 1], [8, 0], [18, 1]]) {
      const k = ph ? run : -run;
      line(c, x * u, -14 * u, (x + k * 6) * u, -2 * u, rgba(P.outline), 5.4 * u);
      line(c, x * u, -14 * u, (x + k * 6) * u, -2 * u, rgba(P.gloomDark), 3.2 * u);
    }
    c.beginPath();
    c.moveTo(-26 * u, -24 * u); c.quadraticCurveTo(-40 * u, -44 * u - run * 3 * u, -30 * u, -52 * u);
    c.lineWidth = 6 * u; c.strokeStyle = rgba(P.outline); c.stroke();
    c.lineWidth = 3.6 * u; c.strokeStyle = rgba(P.gloomDark); c.stroke();
    blobPart(c, u, P, -2 * u, -22 * u - A.breathe * 0.4 * u, 26 * u, 13 * u, P.gloom);
    blobPart(c, u, P, 22 * u, -30 * u, 13 * u, 12 * u, P.gloom);
    for (const side of [-1, 1]) {
      c.beginPath(); c.moveTo((22 + side * 6) * u, -38 * u); c.lineTo((22 + side * 12) * u, -54 * u); c.lineTo((22 + side * 2) * u, -40 * u); c.closePath();
      paint(c, rgba(P.gloomDark), P, LW * u * 0.8);
    }
    ellipse(c, 26 * u, -31 * u, 3 * u, 2.6 * u, rgba(P.eye));
    ellipse(c, 18 * u, -31 * u, 2.6 * u, 2.3 * u, rgba(P.eye));
  },

  warden(c, u, P, A) {
    // A gloom soldier behind a great tower shield that soaks the first blows.
    figure(c, u, P, A, {
      skin: P.gloom, body: P.gloomDark, legs: P.gloomDark, boots: P.outline, eyes: P.eye, glow: P.eye, mouth: false, bulk: 1.1,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy - 2 * uu, hr * 1.06, Math.PI, 0); cx.lineTo(hr * 1.2, hy + 3 * uu); cx.lineTo(-hr * 1.2, hy + 3 * uu); cx.closePath();
        paint(cx, rgba(PP.stoneDark), PP, LW * uu);
        cx.beginPath(); cx.moveTo(0, hy - hr * 1.05); cx.lineTo(-4 * uu, hy - hr * 1.5); cx.lineTo(4 * uu, hy - hr * 1.5); cx.closePath();
        paint(cx, rgba(PP.eye), PP, LW * uu * 0.6);
      },
      armIdle: -0.6,
      hand(cx, uu, PP) {
        cx.rotate(0.6);
        cx.beginPath(); rrect(cx, -14 * uu, -26 * uu, 28 * uu, 46 * uu, 8 * uu);
        const g = cx.createLinearGradient(-14 * uu, 0, 14 * uu, 0);
        g.addColorStop(0, rgba(shade(PP, PP.stone, -0.2)));
        g.addColorStop(1, rgba(shade(PP, PP.stoneDark, 0.2)));
        paint(cx, g, PP, LW * uu);
        cx.beginPath(); cx.arc(0, -3 * uu, 6 * uu, 0, TAU); paint(cx, rgba(PP.eye), PP, LW * uu * 0.7);
        line(cx, -10 * uu, -20 * uu, 10 * uu, -20 * uu, rgba(PP.white, 0.5), 1.6 * uu);
      },
      swings: false,
    });
  },

  blob(c, u, P, A, variant = 0, scale = 1) {
    // A wobbling slime that bursts into smaller ones.
    const s = u * scale;
    const wob = Math.sin(A.t * 6 + A.seed) * 0.08;
    const hop = A.anim === 'walk' ? Math.abs(Math.sin(A.t * 7 + A.seed)) * 6 * s : 0;
    c.save();
    c.translate(0, -hop);
    c.beginPath();
    c.moveTo(-28 * s * (1 + wob), 0);
    c.quadraticCurveTo(-30 * s, -40 * s * (1 - wob), 0, -44 * s * (1 - wob));
    c.quadraticCurveTo(30 * s, -40 * s * (1 - wob), 28 * s * (1 + wob), 0);
    c.quadraticCurveTo(0, 6 * s, -28 * s * (1 + wob), 0);
    const g = c.createRadialGradient(-10 * s, -30 * s, 0, 0, -18 * s, 40 * s);
    g.addColorStop(0, rgba(shade(P, P.gloom, -0.45)));
    g.addColorStop(0.6, rgba(P.gloom));
    g.addColorStop(1, rgba(shade(P, P.gloom, 0.3)));
    paint(c, g, P, LW * s);
    ellipse(c, -11 * s, -30 * s, 6 * s, 3.4 * s, rgba(P.white, 0.55), -0.5);
    if (A.blink) { line(c, -10 * s, -18 * s, -4 * s, -18 * s, rgba(P.outline), 1.6 * s); line(c, 4 * s, -18 * s, 10 * s, -18 * s, rgba(P.outline), 1.6 * s); }
    else { circle(c, -7 * s, -18 * s, 3.4 * s, rgba(P.outline)); circle(c, 7 * s, -18 * s, 3.4 * s, rgba(P.outline)); circle(c, -6 * s, -19 * s, 1.2 * s, rgba(P.white)); circle(c, 8 * s, -19 * s, 1.2 * s, rgba(P.white)); }
    c.beginPath(); c.arc(0, -11 * s, 4 * s, 0.1, Math.PI - 0.1); c.lineWidth = 1.4 * s; c.strokeStyle = rgba(P.outline); c.stroke();
    c.restore();
  },

  blobling(c, u, P, A) {
    DRAW.blob(c, u, P, A, 0, 0.62);
  },

  delver(c, u, P, A) {
    // A burrowing beast with spade claws and a snout.
    const dig = A.anim === 'walk' ? Math.sin(A.t * 12 + A.seed) : 0;
    blobPart(c, u, P, 0, -24 * u - A.breathe * 0.4 * u, 26 * u, 22 * u, P.gloomDark);
    c.save(); c.beginPath(); c.ellipse(0, -24 * u, 26 * u, 22 * u, 0, 0, TAU); c.clip();
    for (let i = 0; i < 6; i += 1) line(c, (-20 + i * 8) * u, -46 * u, (-24 + i * 8) * u, -6 * u, rgba(P.white, 0.08), 2 * u);
    c.restore();
    for (const side of [-1, 1]) {
      c.save(); c.translate(side * 20 * u, -12 * u); c.rotate(side * (0.4 + dig * 0.3));
      c.beginPath(); c.moveTo(-6 * u, 0); c.lineTo(6 * u, 0); c.lineTo(8 * u, 10 * u); c.lineTo(0, 13 * u); c.lineTo(-8 * u, 10 * u); c.closePath();
      paint(c, rgba(P.stoneLight), P, LW * u * 0.8);
      c.restore();
    }
    blobPart(c, u, P, 20 * u, -28 * u, 12 * u, 10 * u, P.gloom);
    circle(c, 30 * u, -28 * u, 3.6 * u, rgba(P.flower1));
    ellipse(c, 17 * u, -33 * u, 2.4 * u, 1.8 * u, rgba(P.eye));
  },

  wyrm(c, u, P, A) {
    // A great serpent rearing out of the road: coils behind, head high.
    const sway = Math.sin(A.t * 2 + A.seed) * 4 * u;
    for (let i = 5; i >= 0; i -= 1) {
      const x = -34 * u + i * 12 * u + Math.sin(A.t * 3 + i) * 3 * u;
      const y = -12 * u - i * 9 * u;
      blobPart(c, u, P, x + sway * (i / 5), y, (18 - i) * u, (15 - i * 0.8) * u, i % 2 ? P.gloom : shade(P, P.gloom, 0.12));
    }
    // the head
    c.save(); c.translate(36 * u + sway, -66 * u);
    c.beginPath();
    c.moveTo(-14 * u, -12 * u); c.quadraticCurveTo(14 * u, -22 * u, 28 * u, -4 * u);
    c.quadraticCurveTo(26 * u, 10 * u, 6 * u, 12 * u); c.quadraticCurveTo(-14 * u, 12 * u, -16 * u, 0); c.closePath();
    paint(c, rgba(P.gloom), P, LW * u);
    const open = A.anim === 'attack' ? Math.sin(A.phase * Math.PI) * 8 * u : 2 * u;
    c.beginPath(); c.moveTo(6 * u, 4 * u); c.lineTo(28 * u, 0); c.lineTo(24 * u, 6 * u + open); c.closePath(); paint(c, rgba(P.roofDark), P, LW * u * 0.7);
    for (const s of [-1, 1]) { c.beginPath(); c.moveTo(-6 * u, -14 * u); c.quadraticCurveTo(-16 * u, -30 * u * (s > 0 ? 1 : 0.7), -24 * u, -26 * u); c.lineWidth = 4 * u; c.strokeStyle = rgba(P.outline); c.stroke(); c.lineWidth = 2.4 * u; c.strokeStyle = rgba(P.stoneLight); c.stroke(); }
    ellipse(c, 8 * u, -6 * u, 4 * u, 3 * u, rgba(P.eye));
    c.restore();
  },

  giantboss(c, u, P, A) {
    // A hulking giant of stone and ice (or magma): huge fists, small head.
    figure(c, u, P, A, {
      skin: shade(P, P.gloom, -0.1), body: P.gloomDark, legs: shade(P, P.gloomDark, 0.2), boots: P.outline, bulk: 1.9, headR: 15,
      eyes: P.eye, glow: P.eye, mouth: false, armLen: 1.3, armIdle: -0.2, offIdle: 0.25, offSwings: true,
      chest(cx, uu, PP, AA, top, bw) {
        for (const [x, y, r] of [[-0.25, 12, 6], [0.25, 18, 5], [0, 30, 4]]) {
          cx.beginPath(); cx.arc(x * bw, top + y * uu, r * uu, 0, TAU); paint(cx, rgba(PP.eye, 0.8), PP, uu);
        }
      },
      hat(cx, uu, PP, AA, hy, hr) {
        for (const side of [-1, 1]) {
          cx.beginPath(); cx.moveTo(side * hr * 0.4, hy - hr * 0.7); cx.lineTo(side * hr * 0.9, hy - hr * 1.7); cx.lineTo(side * hr * 1.1, hy - hr * 0.5); cx.closePath();
          paint(cx, rgba(PP.stoneLight), PP, LW * uu * 0.8);
        }
      },
      hand(cx, uu, PP) { cx.beginPath(); cx.arc(0, 6 * uu, 12 * uu, 0, TAU); paint(cx, rgba(shade(PP, PP.gloom, 0.1)), PP, LW * uu); },
      offHand(cx, uu, PP) { cx.beginPath(); cx.arc(0, 6 * uu, 12 * uu, 0, TAU); paint(cx, rgba(shade(PP, PP.gloom, 0.2)), PP, LW * uu); },
    });
  },

  dragon(c, u, P, A) {
    // A dragon on the wing.
    const flap = Math.sin(A.t * 6 + A.seed);
    c.save();
    c.translate(0, -56 * u + Math.sin(A.t * 2) * 4 * u);
    for (const side of [-1, 1]) {
      c.beginPath();
      c.moveTo(side * 10 * u, -6 * u);
      c.quadraticCurveTo(side * 40 * u, (-50 - flap * 20) * u, side * 70 * u, (-24 - flap * 26) * u);
      c.lineTo(side * 56 * u, (-6 - flap * 12) * u);
      c.lineTo(side * 44 * u, (-10 - flap * 8) * u);
      c.lineTo(side * 32 * u, (2 - flap * 4) * u);
      c.quadraticCurveTo(side * 18 * u, 8 * u, side * 8 * u, 6 * u);
      c.closePath();
      paint(c, rgba(side < 0 ? shade(P, P.gloomDark, 0.15) : P.gloomDark), P, LW * u);
    }
    c.beginPath(); c.moveTo(-14 * u, 6 * u); c.quadraticCurveTo(-40 * u, 14 * u, -50 * u, 4 * u); c.lineWidth = 8 * u; c.strokeStyle = rgba(P.outline); c.stroke(); c.lineWidth = 5 * u; c.strokeStyle = rgba(P.gloom); c.stroke();
    blobPart(c, u, P, 0, 0, 22 * u, 14 * u, P.gloom);
    blobPart(c, u, P, 26 * u, -10 * u, 14 * u, 10 * u, P.gloom);
    for (const s of [0, 1]) { c.beginPath(); c.moveTo((20 + s * 6) * u, -18 * u); c.lineTo((16 + s * 6) * u, -30 * u); c.lineTo((26 + s * 6) * u, -20 * u); c.closePath(); paint(c, rgba(P.stoneLight), P, LW * u * 0.6); }
    ellipse(c, 30 * u, -12 * u, 3.4 * u, 2.6 * u, rgba(P.eye));
    if (A.anim === 'attack') blob(c, 46 * u, -6 * u, 16 * u, 10 * u, P.fire, 0.8);
    c.restore();
  },

  soldierKnight(c, u, P, A) {
    figure(c, u, P, A, {
      skin: P.skin, body: P.steel, legs: P.steel, boots: P.stoneDark, belt: P.gold, bulk: 1.15,
      chest(cx, uu, PP, AA, top, bw) {
        cx.beginPath(); cx.ellipse(0, top + 14 * uu, bw * 0.4, 13 * uu, 0, 0, TAU);
        paint(cx, rgba(shade(PP, PP.steel, -0.2)), PP, LW * uu * 0.8);
        circle(cx, 0, top + 14 * uu, 3.2 * uu, rgba(PP.roofAlt));
      },
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy, hr * 1.1, Math.PI * 0.95, Math.PI * 2.05); cx.lineTo(hr * 1.1, hy + hr * 0.6); cx.lineTo(-hr * 1.1, hy + hr * 0.6); cx.closePath();
        paint(cx, rgba(PP.steel), PP, LW * uu);
        cx.fillStyle = rgba(PP.outline); cx.fillRect(-hr * 0.7, hy - 1 * uu, hr * 1.4, 3 * uu);
        cx.beginPath(); cx.ellipse(2 * uu, hy - hr * 1.2, 4 * uu, 9 * uu, 0.3, 0, TAU); paint(cx, rgba(PP.roofAlt), PP, LW * uu * 0.7);
      },
      offHand: (cx, uu, PP) => { cx.translate(-2 * uu, -4 * uu); roundShield(cx, uu, PP, PP.roofAlt, PP.gold, 14); },
      hand: (cx, uu, PP) => sword(cx, uu, PP, { length: 44 }),
      armIdle: -0.45,
    });
  },

  ranger(c, u, P, A) {
    DRAW.archer(c, u, Object.assign(Object.create(P), { leaf: P.pine, leafDark: P.pineDark }), A);
  },

  /* --- the keep's own people --- */

  soldier(c, u, P, A) {
    figure(c, u, P, A, {
      skin: P.skin, body: P.roofAlt, legs: P.steel, boots: P.stoneDark, belt: P.woodDark,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.arc(0, hy - 1 * uu, hr * 1.05, Math.PI * 1.02, Math.PI * 1.98);
        cx.lineTo(hr * 1.25, hy + 1 * uu); cx.lineTo(-hr * 1.25, hy + 1 * uu); cx.closePath();
        paint(cx, rgba(PP.steel), PP, LW * uu);
        line(cx, -hr * 0.5, hy - hr * 0.6, -hr * 0.2, hy - hr * 0.85, rgba(PP.white, 0.7), 2 * uu);
      },
      offHand: (cx, uu, PP) => { cx.translate(-2 * uu, -4 * uu); roundShield(cx, uu, PP, PP.roofAlt, PP.steel, 12); },
      hand(cx, uu, PP) {
        cx.rotate(Math.PI + 0.2);
        cx.beginPath(); rrect(cx, -1.6 * uu, -14 * uu, 3.2 * uu, 52 * uu, 1.6 * uu); paint(cx, rgba(PP.wood), PP, LW * uu * 0.7);
        cx.beginPath(); cx.moveTo(-4 * uu, 36 * uu); cx.lineTo(0, 48 * uu); cx.lineTo(4 * uu, 36 * uu); cx.closePath(); paint(cx, rgba(PP.steel), PP, LW * uu * 0.7);
      },
      armIdle: -0.4,
    });
  },

  militia(c, u, P, A) {
    figure(c, u, P, A, {
      skin: P.skin, body: P.leafAutumn, legs: P.woodDark, boots: P.woodDark, belt: P.wood,
      hat(cx, uu, PP, AA, hy, hr) {
        cx.beginPath(); cx.ellipse(0, hy - hr * 0.55, hr * 1.6, hr * 0.42, 0, 0, TAU); paint(cx, rgba(PP.flower2), PP, LW * uu);
        cx.beginPath(); cx.ellipse(0, hy - hr * 0.8, hr * 0.8, hr * 0.5, 0, Math.PI, 0); paint(cx, rgba(PP.flower2), PP, LW * uu);
      },
      hand(cx, uu, PP) {
        cx.rotate(Math.PI + 0.2);
        cx.beginPath(); rrect(cx, -1.6 * uu, -12 * uu, 3.2 * uu, 50 * uu, 1.6 * uu); paint(cx, rgba(PP.wood), PP, LW * uu * 0.7);
        for (const dx of [-5, 0, 5]) line(cx, dx * uu, 38 * uu, dx * uu, 48 * uu, rgba(PP.steel), 2 * uu);
        line(cx, -6 * uu, 38 * uu, 6 * uu, 38 * uu, rgba(PP.steel), 2.2 * uu);
      },
      armIdle: -0.35,
    });
  },

  villager(c, u, P, A, variant = 0) {
    const looks = [
      { body: P.flower3, hat: P.flower2, item: 'basket' },
      { body: P.roofAlt, hat: null, item: 'none' },
      { body: P.leafAutumn, hat: P.woodDark, item: 'sack' },
      { body: P.flower1, hat: P.white, item: 'broom' },
    ];
    const look = looks[variant % looks.length];
    figure(c, u, P, A, {
      skin: variant % 2 ? mix(P.skin, P.woodDark, 0.35) : P.skin, body: look.body, robe: variant === 3, trim: P.white,
      legs: P.woodDark, boots: P.woodDark,
      hat: look.hat ? (cx, uu, PP, AA, hy, hr) => {
        cx.beginPath(); cx.arc(0, hy - 2 * uu, hr * 1.02, Math.PI * 1.05, Math.PI * 1.95); cx.closePath();
        paint(cx, rgba(look.hat), PP, LW * uu);
      } : (cx, uu, PP, AA, hy, hr) => {
        cx.beginPath(); cx.arc(0, hy - 3 * uu, hr * 1.02, Math.PI * 0.95, Math.PI * 2.05); cx.closePath();
        paint(cx, rgba(PP.woodDark), PP, LW * uu);
      },
      hand: look.item === 'basket' ? (cx, uu, PP) => {
        cx.beginPath(); rrect(cx, -8 * uu, 2 * uu, 16 * uu, 11 * uu, 3 * uu); paint(cx, rgba(PP.woodLight), PP, LW * uu * 0.8);
        circle(cx, -3 * uu, 3 * uu, 3 * uu, rgba(PP.flower1)); circle(cx, 3 * uu, 2 * uu, 3 * uu, rgba(PP.leafLight));
      } : look.item === 'sack' ? (cx, uu, PP) => {
        cx.beginPath(); cx.ellipse(0, 10 * uu, 9 * uu, 10 * uu, 0, 0, TAU); paint(cx, rgba(PP.dirtLight), PP, LW * uu * 0.8);
      } : look.item === 'broom' ? (cx, uu, PP) => {
        cx.rotate(Math.PI + 0.3);
        line(cx, 0, -10 * uu, 0, 36 * uu, rgba(PP.wood), 3 * uu);
        cx.beginPath(); cx.moveTo(-6 * uu, 36 * uu); cx.lineTo(6 * uu, 36 * uu); cx.lineTo(8 * uu, 48 * uu); cx.lineTo(-8 * uu, 48 * uu); cx.closePath();
        paint(cx, rgba(PP.flower2), PP, LW * uu * 0.7);
      } : null,
      armIdle: look.item === 'none' ? -0.2 : -0.7,
    });
  },
};

/**
 * How each world dresses the Gloom: the colours its enemies wear. Read from
 * the palette, so both themes work.
 */
export function worldSkin(P, biome) {
  switch (biome) {
    case 'canyon': return { skinId: 'canyon', gloom: mix(P.dirtLight, P.fire, 0.15), gloomDark: P.dirtDark, mud: P.dirt, shell: P.leafAutumn, eye: P.fireCore };
    case 'frost': return { skinId: 'frost', gloom: mix(P.waterLight, P.white, 0.35), gloomDark: P.roofAltDark, mud: mix(P.stoneLight, P.waterLight, 0.4), shell: P.waterLight, eye: P.gem };
    case 'swamp': return { skinId: 'swamp', gloom: P.leaf, gloomDark: P.pineDark, mud: mix(P.mud, P.leafDark, 0.4), shell: P.leafDark, eye: P.flower2 };
    case 'volcano': return { skinId: 'volcano', gloom: mix(P.fire, P.roofDark, 0.4), gloomDark: mix(P.outline, P.roofDark, 0.5), mud: mix(P.outline, P.cliffDark, 0.5), shell: P.roofDark, eye: P.fireCore };
    default: return null;
  }
}

/** What each campaign enemy kind is drawn as. Bosses name their own (BALANCE.campaign.bosses[].art). */
export const ENEMY_ART = {
  grunt: 'gloomling', runner: 'skitter', brute: 'mudbrute', armored: 'shellback', flyer: 'duskbat', healer: 'hexer',
  shielded: 'warden', splitter: 'blob', splitling: 'blobling', burrower: 'delver',
};

/** Keys the raid uses for pieces that aren't heroes. */
const ALIASES = { mossling: 'golem', stoneling: 'stonegolem' };

/**
 * Draws a character standing on (cx, cy), `size` pixels tall.
 *   t          the clock, in seconds
 *   anim       'idle' | 'walk' | 'attack'
 *   phase      0–1 through an attack
 *   seed       staggers figures so a crowd doesn't breathe in step
 *   facing     1 right, -1 left
 *   silhouette one flat shape (for characters still to find)
 *   variant    villagers' looks
 */
export function drawCharacter(c, key, cx, cy, size, P, {
  t = 0, anim = 'idle', phase = 0, seed = 0, facing = 1, silhouette = false, shadow = true, variant = 0, skin = null,
  dist = null, work = null, direct = false,
} = {}) {
  // A world's colours for the Gloom, layered over the palette (no copying).
  if (skin) P = Object.assign(Object.create(P), skin);
  const k = ALIASES[key] ?? key;
  const look = lookFor(k, variant, P);
  if (look) {
    const u = size / 100;
    c.save();
    c.translate(cx, cy);
    if (shadow && anim !== 'die') {
      // a soft shadow, cast down and to the right (the light is top-left)
      const w = 20 * (look.build?.w ?? 1) * (look.build?.h ?? 1);
      blob(c, 4 * u, 1 * u, w * u, 5.5 * u, P.shade ?? P.outline, 0.42);
    }
    c.scale(u, u);
    drawRig(c, look, P, { anim, phase, t, seed, dist: dist === null ? null : dist / u, facing, scale: u, direct, work });
    c.restore();
    if (silhouette) {
      c.save();
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = rgba(P.outline, 0.9);
      c.fillRect(cx - size, cy - size * 1.4, size * 2, size * 1.6);
      c.restore();
    }
    return;
  }
  const fn = DRAW[k];
  if (!fn) return;
  const u = size / 100;
  const A = pose(t, anim, phase, seed);
  c.save();
  c.translate(cx, cy - A.bob * u);
  if (shadow) {
    c.fillStyle = rgba(P.outline, 0.25);
    c.beginPath();
    c.ellipse(0, A.bob * u, 26 * u, 7 * u, 0, 0, TAU);
    c.fill();
  }
  if (facing < 0) c.scale(-1, 1);
  if (A.lunge) c.translate(A.lunge * u, 0);
  fn(c, u, P, A, variant);
  c.restore();
  if (silhouette) {
    c.save();
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = rgba(P.outline, 0.9);
    c.fillRect(cx - size, cy - size * 1.3, size * 2, size * 1.5);
    c.restore();
  }
}

export const CHARACTER_KEYS = Object.keys(DRAW);

/**
 * A sharp <canvas> holding one character portrait, for the card screens.
 * The backing store follows the graphics budget (at most 2× the CSS size),
 * the CSS size stays `px`. Zero it (releaseCanvases) before dropping it.
 */
export function characterCanvas(key, px, P, { silhouette = false, className = '', t = 0.6, height = px } = {}) {
  const dpr = canvasScale('screen');
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(px * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${px}px`;
  canvas.style.height = `${height}px`;
  if (className) canvas.className = className;
  canvas.setAttribute('aria-hidden', 'true');
  const c = canvas.getContext('2d');
  if (!c) return canvas;   // no canvas to be had (a phone out of memory): an empty frame, not an error
  c.scale(dpr, dpr);
  paintPortrait(c, key, px, height, P, { silhouette, t });
  const info = characterInfo(key);
  if (info && silhouette) canvas.dataset.rarity = info.rarity;
  return canvas;
}

/** Repaints a portrait canvas made by characterCanvas (for idle animation on cards). */
export function paintPortrait(c, key, px, height, P, { silhouette = false, t = 0.6, anim = 'idle', phase = 0 } = {}) {
  c.clearRect(0, 0, px, height);
  const look = lookFor(ALIASES[key] ?? key, 0, P);
  if (look) {
    // a portrait from the shins up: the figure, hat and all, fills the frame
    const top = (look.headgear?.top ?? 22) + 80;
    const size = Math.min((100 * height * 1.02) / (top * (look.build?.h ?? 1)), px * 1.25 / (look.build?.w ?? 1));
    drawCharacter(c, key, px / 2 - size * 0.04, height * 1.06, size, P, { silhouette, t, anim, phase, seed: key.length, direct: true, shadow: false });
    return;
  }
  const tall = { giant: 0.66, golem: 0.62, scout: 0.6, ram: 0.62, tyrant: 0.62, mudbrute: 0.66, stonegolem: 0.6, skyrider: 0.56, wolf: 0.6, shieldmaiden: 0.68 }[key] ?? 0.72;
  const size = Math.min(px, height) * tall;
  drawCharacter(c, key, px / 2, height * 0.92, size, P, { silhouette, t, anim, phase, seed: key.length, direct: true });
}

/* ================================================================ coins == */

/** A gold coin, used on canvas wherever gold is shown. */
export function coin(c, x, y, r, P) {
  circle(c, x, y + r * 0.16, r * 1.08, rgba(P.outline, 0.9));
  circle(c, x, y + r * 0.12, r, rgba(P.goldDeep));
  const g = c.createRadialGradient(x - r * 0.35, y - r * 0.4, 0, x, y, r);
  g.addColorStop(0, rgba(P.fireCore));
  g.addColorStop(0.5, rgba(P.gold));
  g.addColorStop(1, rgba(P.goldDeep));
  circle(c, x, y, r * 0.92, g);
  c.strokeStyle = rgba(P.goldDeep);
  c.lineWidth = Math.max(0.8, r * 0.14);
  c.beginPath(); c.arc(x, y, r * 0.58, 0, TAU); c.stroke();
  circle(c, x - r * 0.32, y - r * 0.36, r * 0.18, rgba(P.white, 0.85));
}

export { pathOf };
