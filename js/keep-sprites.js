/**
 * Kindlekeep's campaign characters as sprite sheets, made from the 3D
 * models: every hero, soldier, tower defender and enemy the campaign shows
 * is the same KayKit model as in the keep, raids and the Heroes screen
 * (HERO_LOOKS in keep-actors.js; the Gloom are the Skeletons pack, tinted
 * per world), rendered once from the campaign's angle into a sheet:
 *
 *   columns  idle 4, walk 6, attack 5, hit 3, die 5 frames (23)
 *   rows     three facings: front three-quarter, side, back three-quarter;
 *            the left-hand ones are the same, mirrored (six directions)
 *
 * The campaign stays painted 2D; only its figures come from here
 * (drawFigure, with the painted drawCharacter as the stand-in until a sheet
 * is ready, or for good where 3D can't run).
 *
 * Memory (iPhone): a sheet is one ImageBitmap, never a live canvas; frames
 * are sized for DPR 2 at the figure's drawn size, and all sheets together
 * stay under BUDGET pixels (later ones are made smaller to fit). The
 * renderer and its GL context exist only while sheets are being made.
 * Sheets are kept in IndexedDB (streak-keep-sprites, by SPRITE_VERSION) so
 * the next level starts at once; toBlob writes them there, once a version,
 * like the hero portraits. releaseSprites() closes every bitmap when the
 * campaign closes.
 */

import { CHARACTERS } from './keep-data.js?v=111';

/** Bump when a look, the framing or the frames change: every sheet is made again. */
export const SPRITE_VERSION = 1;
const DB = 'streak-keep-sprites';
const ANIMS = [['idle', 4], ['walk', 6], ['attack', 5], ['hit', 3], ['die', 5]];
const COLS = ANIMS.reduce((n, [, k]) => n + k, 0);
const START = {};                     // each animation's first column
{ let col = 0; for (const [name, k] of ANIMS) { START[name] = col; col += k; } }
const COUNT = Object.fromEntries(ANIMS);
const ROWS = 3;                       // front ¾, side, back ¾
const YAWS = [0.6, Math.PI / 2, Math.PI - 0.6];
const SPAN = 1.5;                     // a frame is this many figure-heights across and down
const FOOT = 0.85;                    // where the feet stand, down the frame
const ELEVATION = Math.PI / 6;        // the campaign's view: 30° down
const BUDGET = 10_000_000;            // device pixels for every sheet together

/** Each world's Gloom, tinted (multiplied over the Skeletons' texture). */
const WORLD_TINT = { 1: 0xffffff, 2: 0xf0d2a0, 3: 0xbcdcff, 4: 0xb4d49c, 5: 0xff9c84 };

/**
 * The campaign's own figures, as looks: the Gloom's kinds and bosses on the
 * Skeletons, the barracks' soldiers on the Adventurers. Heroes and guards
 * are HERO_LOOKS' own.
 */
const LOOKS = {
  // the Gloom
  'e:grunt': { body: 'Skeleton_Minion', gear: [['Skeleton_Blade', 'r']], attack: 'Melee_1H_Attack_Chop' },
  'e:runner': { body: 'Skeleton_Rogue', hide: /Cape/, gear: [['dagger', 'r'], ['dagger', 'l']], attack: 'Melee_Dualwield_Attack_Slice' },
  'e:brute': { body: 'Skeleton_Warrior', gear: [['Skeleton_Axe', 'r']], attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking' },
  'e:armored': { body: 'Skeleton_Warrior', gear: [['Skeleton_Blade', 'r'], ['Skeleton_Shield_Large_A', 'l']], attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking', tint: 0xb8bccc },
  'e:flyer': { body: 'Skeleton_Mage', gear: [['Skeleton_Staff', 'r']], attack: 'Ranged_Magic_Spellcasting' },
  'e:healer': { body: 'Skeleton_Mage', gear: [['Skeleton_Staff', 'r'], ['spellbook_open', 'l']], attack: 'Ranged_Magic_Spellcasting', tint: 0xd8f0c8 },
  'e:shielded': { body: 'Skeleton_Warrior', gear: [['Skeleton_Blade', 'r'], ['Skeleton_Shield_Small_B', 'l']], attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking' },
  'e:splitter': { body: 'Skeleton_Minion', gear: [], attack: 'Melee_Unarmed_Attack_Punch_A', tint: 0xc8e0a8 },
  'e:splitling': { body: 'Skeleton_Minion', gear: [], attack: 'Melee_Unarmed_Attack_Punch_A', tint: 0xd8ecb8 },
  'e:burrower': { body: 'Skeleton_Rogue', gear: [['Skeleton_Axe', 'r']], attack: 'Melee_1H_Attack_Chop', tint: 0xd8c0a0 },
  // their bosses (by the boss's art)
  'b:tyrant': { body: 'Skeleton_Warrior', gear: [['Skeleton_Axe', 'r'], ['Skeleton_Shield_Large_A', 'l']], attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking', tint: 0xd0b8a0 },
  'b:wyrm': { body: 'Skeleton_Rogue', gear: [['Skeleton_Blade', 'r'], ['Skeleton_Blade', 'l']], attack: 'Melee_Dualwield_Attack_Slice', tint: 0xe8d090 },
  'b:giantboss': { body: 'Skeleton_Warrior', hide: /Cloak/, gear: [], attack: 'Melee_Unarmed_Attack_Punch_A', idle: 'Melee_Unarmed_Idle', tint: 0xc0c4d0 },
  'b:hexer': { body: 'Skeleton_Mage', gear: [['Skeleton_Staff', 'r'], ['spellbook_open', 'l']], attack: 'Ranged_Magic_Spellcasting', tint: 0xd0b8ff },
  'b:dragon': { body: 'Skeleton_Mage', gear: [['Skeleton_Staff', 'r']], attack: 'Ranged_Magic_Spellcasting', tint: 0xff9070 },
  // the barracks' soldiers
  's:soldier': { body: 'Knight', hide: /Cape|Visor/, gear: [['sword_1handed', 'r'], ['shield_round_color', 'l']], attack: 'Melee_1H_Attack_Chop' },
  's:soldierKnight': { body: 'Knight', gear: [['sword_1handed', 'r'], ['shield_square_color', 'l']], attack: 'Melee_1H_Attack_Chop', idle: 'Melee_Blocking', tint: 0xe8ecff },
  's:ranger': { body: 'Ranger', gear: [['bow_withString', 'l']], attack: 'Ranged_Bow_Release', idle: 'Ranged_Bow_Idle' },
};
const HEROES = new Set([...CHARACTERS.map((c) => c.key), 'archer', 'archerguard', 'spearman', 'knightguard']);

/** The sprite key for something the campaign draws (null if it has no 3D look). */
export function spriteKey(kind, what) {
  if (what === 'enemy') return LOOKS[`e:${kind}`] ? `e:${kind}` : null;
  if (what === 'boss') return LOOKS[`b:${kind}`] ? `b:${kind}` : null;
  if (what === 'soldier') return LOOKS[`s:${kind}`] ? `s:${kind}` : null;
  return HEROES.has(kind) ? kind : null;
}

const sheets = new Map();     // `${key}|${world}` -> { bitmap, fp }
let pixels = 0;
let render3d = null;          // () => Promise<lib>, set by enableSprites

/** Lets the page render sheets in 3D (the keep page, which has Three.js anyway). */
export function enableSprites(loadLib) { render3d = loadLib; }

/** How the Gloom of a world is tinted (the world's number, 1–5). */
const tintFor = (key, world) => (key.startsWith('e:') || key.startsWith('b:') ? WORLD_TINT[world] ?? 0xffffff : 0xffffff);

/* ------------------------------------------------------------ IndexedDB -- */

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore('s');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  return dbPromise;
}
const dbKey = (key, world, fp) => `${SPRITE_VERSION}:${key}:${world}:${fp}`;
async function fromDb(id) {
  try {
    const db = await openDb();
    if (!db) return null;
    const blob = await new Promise((resolve) => {
      const req = db.transaction('s').objectStore('s').get(id);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
    return blob ? await createImageBitmap(blob) : null;
  } catch { return null; }
}
async function toDb(id, canvas) {
  try {
    const db = await openDb();
    if (!db) return;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob) db.transaction('s', 'readwrite').objectStore('s').put(blob, id);
  } catch { /* private mode: this visit only */ }
}

/* ------------------------------------------------------------- rendering -- */

/**
 * Makes the sheets these figures need, if they aren't made already:
 * [{ key, size }] (size: the figure's drawn height in the campaign's
 * pixels), for the world `world` (1–5: the Gloom's tint). onProgress(0–1).
 * Resolves when done (or when there's nothing it can do: the painted
 * figures stand in).
 */
export async function prepareSprites(list, world, onProgress = () => {}) {
  const want = [];
  const seen = new Set();
  for (const { key, size } of list) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (!sheets.has(`${key}|${tintFor(key, world) === 0xffffff ? 0 : world}`)) want.push({ key, size });
  }
  if (!want.length) { onProgress(1); return; }
  let kit = null;
  let done = 0;
  try {
    for (const { key, size } of want) {
      const w = tintFor(key, world) === 0xffffff ? 0 : world;
      // frames for DPR 2 at the drawn size, smaller once the budget runs low
      let fp = Math.max(48, Math.min(176, Math.round((size * SPAN * 2) / 8) * 8));
      while (fp > 40 && pixels + COLS * ROWS * fp * fp > BUDGET) fp -= 16;
      if (pixels + COLS * ROWS * fp * fp > BUDGET) break;
      let bitmap = await fromDb(dbKey(key, w, fp));
      if (!bitmap && render3d) {
        if (!kit) kit = await makeKit();
        bitmap = await renderSheet(kit, key, tintFor(key, world), fp, dbKey(key, w, fp));
      }
      if (bitmap) { sheets.set(`${key}|${w}`, { bitmap, fp }); pixels += bitmap.width * bitmap.height; }
      done += 1;
      onProgress(done / want.length);
      // a breath between figures: the loading bar moves, the page stays alive
      await new Promise((r) => setTimeout(r, 0));
    }
  } catch (error) {
    console.warn('Kindlekeep sprites: the painted figures stand in', error);
  } finally {
    if (kit) dropKit(kit);
    onProgress(1);
  }
}

async function makeKit() {
  const lib = await render3d();
  const { THREE } = lib;
  const A = await import(`./keep-actors.js${new URL(import.meta.url).search}`);
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff6ea, 0x6a5a6e, 1.6));
  const sun = new THREE.DirectionalLight(0xfff0dc, 2.3);
  sun.position.set(-2.5, 5, 4);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xc8dcff, 1.0);
  rim.position.set(4, 3, -3);
  scene.add(rim);
  // orthographic, from the campaign's angle: one figure-height is 1 unit, framed SPAN across
  const h = SPAN / 2;
  const camera = new THREE.OrthographicCamera(-h, h, h, -h, 0.1, 40);
  const ty = ((FOOT - 0.5) * SPAN) / Math.cos(ELEVATION);
  camera.position.set(0, ty + Math.sin(ELEVATION) * 20, Math.cos(ELEVATION) * 20);
  camera.lookAt(0, ty, 0);
  camera.updateProjectionMatrix();
  const cast = await A.loadCast({ THREE, lib });
  const sheet = document.createElement('canvas');
  return { THREE, A, renderer, scene, camera, cast, canvas, sheet };
}

/** A look as an actor one unit tall: HERO_LOOKS' own, or the campaign's (LOOKS). */
function actorFor(kit, key, tint) {
  const { A, cast } = kit;
  const own = LOOKS[key];
  if (!own) {
    const actor = cast.hero(key, 1 / (A.heroLook(key).scale ?? 1));
    return { actor, look: A.heroLook(key) };
  }
  const t = new kit.THREE.Color(own.tint ?? 0xffffff).multiply(new kit.THREE.Color(tint));
  const actor = cast.person({ body: own.body, hide: own.hide ?? null, tint: t.getHex(), height: 1 });
  for (const [g, hand] of own.gear ?? []) actor.hold(cast.gear(g), hand);
  return { actor, look: own };
}

async function renderSheet(kit, key, tint, fp, id) {
  const { renderer, scene, camera, cast, canvas, sheet, A } = kit;
  const look = LOOKS[key] ?? A.heroLook(key);
  await cast.need([look.body]);
  if (!cast.has(look.body)) return null;
  const { actor } = actorFor(kit, key, tint);
  renderer.setSize(fp, fp, false);
  sheet.width = COLS * fp;
  sheet.height = ROWS * fp;
  const c = sheet.getContext('2d');
  c.clearRect(0, 0, sheet.width, sheet.height);
  scene.add(actor.object);
  const clips = {
    idle: look.idle ?? 'Idle_A',
    walk: 'Walking_A',
    attack: look.shot ?? look.attack ?? 'Melee_1H_Attack_Chop',
    hit: 'Hit_A',
    die: 'Death_A',
  };
  for (let row = 0; row < ROWS; row += 1) {
    actor.face(YAWS[row]);
    for (const [name, n] of ANIMS) {
      for (let i = 0; i < n; i += 1) {
        // a loop's frames spread round it; a one-shot's run to its end
        const k = name === 'idle' || name === 'walk' ? i / n : n === 1 ? 1 : i / (n - 1);
        if (!actor.pose(clips[name], k)) actor.pose('Idle_A', 0);
        actor.object.updateMatrixWorld(true);
        renderer.render(scene, camera);
        c.drawImage(canvas, (START[name] + i) * fp, row * fp);
      }
    }
  }
  scene.remove(actor.object);
  actor.dispose();
  const bitmap = await createImageBitmap(sheet);
  await toDb(id, sheet);
  return bitmap;
}

function dropKit(kit) {
  try { kit.cast.dispose(); } catch { /* */ }
  kit.renderer.dispose();
  kit.renderer.forceContextLoss?.();
  kit.canvas.width = 0; kit.canvas.height = 0;
  kit.sheet.width = 0; kit.sheet.height = 0;
}

/* --------------------------------------------------------------- drawing -- */

/**
 * Draws a figure from its sheet, feet on (x, y), `size` pixels tall, as
 * drawCharacter would: opt { t, anim ('idle'|'walk'|'attack'|'hit'|'die'),
 * phase (0–1, for the one-shots), seed, facing (±1), heading: { x, y } the
 * way it's going on screen, if moving }. Returns false when there's no
 * sheet (the caller draws the painted figure).
 */
export function drawFigure(c, key, world, x, y, size, opt = {}) {
  if (!key) return false;
  const s = sheets.get(`${key}|${world}`) ?? sheets.get(`${key}|0`);
  if (!s) return false;
  const anim = COUNT[opt.anim] ? opt.anim : 'idle';
  const n = COUNT[anim];
  let i;
  if (anim === 'idle') i = Math.floor((opt.t ?? 0) * 3 + (opt.seed ?? 0)) % n;
  else if (anim === 'walk') i = Math.floor((opt.t ?? 0) * 9 + (opt.seed ?? 0)) % n;
  else i = Math.min(n - 1, Math.floor(Math.max(0, opt.phase ?? 0) * n));
  // facing: front ¾ while coming down the screen, back ¾ going up, the side across; left is mirrored
  const h = opt.heading;
  let row = 0;
  let flip = (opt.facing ?? 1) < 0;
  if (h && (h.x || h.y)) {
    flip = h.x < 0;
    row = h.y > Math.abs(h.x) * 0.45 ? 0 : -h.y > Math.abs(h.x) * 0.45 ? 2 : 1;
  }
  const fp = s.fp;
  const span = size * SPAN;
  c.save();
  c.translate(x, y);
  if (flip) c.scale(-1, 1);
  c.drawImage(s.bitmap, (START[anim] + Math.abs(i)) * fp, row * fp, fp, fp, -span / 2, -span * FOOT, span, span);
  c.restore();
  return true;
}

/** Closes every sheet (leaving the campaign): the bitmaps' memory goes back at once. */
export function releaseSprites() {
  for (const s of sheets.values()) s.bitmap.close?.();
  sheets.clear();
  pixels = 0;
}

/** For the debug overlay and tests. */
export function spriteStats() {
  return { sheets: sheets.size, mp: Math.round(pixels / 10000) / 100, keys: [...sheets.keys()] };
}
