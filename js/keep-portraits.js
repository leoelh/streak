/**
 * Kindlekeep's hero portraits in 3D: each hero's real model (HERO_LOOKS in
 * keep-actors.js), posed in its stance with its weapons, rendered once by a
 * small offscreen Three.js renderer and kept as a picture. characterCanvas
 * (keep-art.js) draws these wherever a hero is shown (the Heroes sheet, the
 * troop picker, raid cards, the chest screen, the merchant), and the painted
 * drawing stands in until one is ready, or for good where 3D can't run.
 *
 * Memory (iPhone): a portrait is one ImageBitmap of SIZE × SIZE pixels (24
 * heroes ≈ 1.2 MP in all), never a live canvas. The renderer is made when
 * there's something to render and given back (its GL context too) two
 * seconds after the queue empties. Pictures are also kept in IndexedDB
 * (streak-keep-portraits, by PORTRAIT_VERSION), so pages without 3D (the
 * Habits page's chest screen) show them too; toBlob writes them there, once
 * a version, the one exception to "no encoding canvases".
 *
 * Nothing here loads Three.js unless a page has called enablePortraits():
 * the keep page does; other pages only read what the keep saved.
 */

import { CHARACTERS } from './keep-data.js?v=110';

/** Who has a 3D portrait: every hero, and the keep's guards. */
const KEYS = new Set([...CHARACTERS.map((c) => c.key), 'spearman', 'archerguard', 'knightguard']);
export const hasPortrait = (key) => KEYS.has(key);

/** Bump when HERO_LOOKS or the framing changes: every portrait is made again. */
export const PORTRAIT_VERSION = 1;
const SIZE = 224;
const DB = 'streak-keep-portraits';

const pictures = new Map();     // key -> ImageBitmap
const waiting = new Map();      // key -> [callbacks]
const failed = new Set();       // keys with no picture to be had (this visit)
let render3d = null;            // set by enablePortraits: () => Promise<lib>
let queue = [];
let working = false;

/** The picture for a hero, if one's ready now (draw it with drawImage). */
export function cachedPortrait(key) {
  return pictures.get(key) ?? null;
}

/**
 * Calls back with the hero's picture once there is one: at once from memory,
 * soon from IndexedDB, or after rendering it (where enabled). Never calls
 * back if there's none to be had.
 */
export function whenPortrait(key, callback) {
  if (!KEYS.has(key)) return;
  const have = pictures.get(key);
  if (have) { callback(have); return; }
  if (failed.has(key)) return;
  if (!waiting.has(key)) {
    waiting.set(key, []);
    fromDb(key).then((bitmap) => {
      if (bitmap) settle(key, bitmap);
      else if (render3d) { queue.push(key); pump(); }
      else { waiting.delete(key); }
    });
  }
  waiting.get(key).push(callback);
}

/** Lets this page render portraits in 3D (the keep page, where Three.js is there anyway). */
export function enablePortraits(loadLib) {
  render3d = loadLib;
}

/** Renders any of these that have no picture yet, a few at a time in the background. */
export function warmPortraits(keys) {
  for (const k of keys) whenPortrait(k, () => {});
}

function settle(key, bitmap) {
  pictures.set(key, bitmap);
  const cbs = waiting.get(key) ?? [];
  waiting.delete(key);
  for (const cb of cbs) { try { cb(bitmap); } catch { /* a card that's gone */ } }
  dispatchEvent(new CustomEvent('kindlekeep:portrait', { detail: key }));
}

/* ------------------------------------------------------------ IndexedDB -- */

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore('p');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  return dbPromise;
}

async function fromDb(key) {
  try {
    const db = await openDb();
    if (!db) return null;
    const blob = await new Promise((resolve) => {
      const req = db.transaction('p').objectStore('p').get(`${PORTRAIT_VERSION}:${key}`);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
    return blob ? await createImageBitmap(blob) : null;
  } catch { return null; }
}

async function toDb(key, canvas) {
  try {
    const db = await openDb();
    if (!db) return;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    db.transaction('p', 'readwrite').objectStore('p').put(blob, `${PORTRAIT_VERSION}:${key}`);
  } catch { /* private mode: this visit only */ }
}

/* ------------------------------------------------------------- rendering -- */

let kit = null;          // { lib, renderer, scene, camera, cast, canvas, copy }
let idleTimer = 0;

async function pump() {
  if (working) return;
  working = true;
  clearTimeout(idleTimer);
  try {
    while (queue.length) {
      const key = queue.shift();
      if (pictures.has(key)) continue;
      try {
        const bitmap = await renderOne(key);
        if (bitmap) settle(key, bitmap);
        else { failed.add(key); waiting.delete(key); }
      } catch (error) {
        console.warn('Kindlekeep portrait failed', key, error);
        failed.add(key);
        waiting.delete(key);
      }
      // a breath between heroes, so the page stays smooth while they're made
      await new Promise((r) => setTimeout(r, 16));
    }
  } finally {
    working = false;
    idleTimer = setTimeout(dropKit, 2000);
  }
}

async function makeKit() {
  const lib = await render3d();
  const { THREE } = lib;
  const { loadCast, SIZES } = await import(`./keep-actors.js${new URL(import.meta.url).search}`);
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff6ea, 0x6a5a6e, 1.5));
  const key = new THREE.DirectionalLight(0xfff0dc, 2.4);
  key.position.set(2.5, 4, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xc8dcff, 1.2);
  rim.position.set(-4, 3, -3);
  scene.add(rim);
  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 50);
  const cast = await loadCast({ THREE, lib });
  // the copy: a plain 2D canvas the picture is taken from (and saved to IndexedDB)
  const copy = document.createElement('canvas');
  copy.width = SIZE;
  copy.height = SIZE;
  return { lib, THREE, renderer, scene, camera, cast, canvas, copy, SIZES };
}

async function renderOne(key) {
  if (!render3d) return null;
  if (!kit) kit = await makeKit();
  const { THREE, renderer, scene, camera, cast, copy } = kit;
  const { heroLook, bodiesFor } = await import(`./keep-actors.js${new URL(import.meta.url).search}`);
  await cast.need(bodiesFor([key]));
  const look = heroLook(key);
  // every hero the same height in its portrait: a golem's size is for the battlefield
  const actor = cast.hero(key, 1 / (look.scale ?? 1));
  actor.face(0.42);
  actor.play(look.idle ?? 'Idle_A', 0);
  actor.update(0.45, 0, null);
  scene.add(actor.object);
  actor.object.updateMatrixWorld(true);
  // frame the figure: everything it holds included
  const box = new THREE.Box3().setFromObject(actor.object);
  const h = box.max.y - box.min.y;
  const w = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  const cy = box.min.y + h * 0.52;
  const span = Math.max(h * 1.08, w * 1.15);
  const dist = span / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  camera.position.set(0, cy + span * 0.12, dist);
  camera.lookAt(0, cy, 0);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  const c = copy.getContext('2d');
  c.clearRect(0, 0, SIZE, SIZE);
  c.drawImage(kit.canvas, 0, 0);
  scene.remove(actor.object);
  actor.dispose();
  const bitmap = await createImageBitmap(copy);
  toDb(key, copy);
  return bitmap;
}

/** Gives back the renderer and its GL context; the next portrait makes them again. */
function dropKit() {
  if (!kit || working) return;
  const { renderer, cast, canvas, copy } = kit;
  try { cast.dispose(); } catch { /* */ }
  renderer.dispose();
  renderer.forceContextLoss?.();
  canvas.width = 0; canvas.height = 0;
  copy.width = 0; copy.height = 0;
  kit = null;
}

/** For the debug overlay and tests. */
export function portraitStats() {
  return { pictures: pictures.size, queued: queue.length, rendering: Boolean(kit), failed: failed.size };
}

/* ----------------------------------------------------------- the viewer -- */

/**
 * A hero turning slowly in 3D on `canvas` (the hero window): its idle, then
 * its attack now and then, and a drag spins it. One at a time; its own
 * renderer, given back by dispose() (the window calls it on close).
 * Returns null where portraits can't render in 3D (this page, or no WebGL):
 * the window keeps the still picture.
 */
export async function heroViewer(canvas, key, { reduced = false } = {}) {
  if (!render3d || !KEYS.has(key)) return null;
  const lib = await render3d();
  const { THREE } = lib;
  const A = await import(`./keep-actors.js${new URL(import.meta.url).search}`);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 168;
  const h = canvas.clientHeight || 168;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: false });
  } catch { return null; }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff6ea, 0x6a5a6e, 1.5));
  const sun = new THREE.DirectionalLight(0xfff0dc, 2.4);
  sun.position.set(2.5, 4, 5);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xc8dcff, 1.2);
  rim.position.set(-4, 3, -3);
  scene.add(rim);
  const cast = await A.loadCast({ THREE, lib });
  await cast.need(A.bodiesFor([key]));
  const look = A.heroLook(key);
  const actor = cast.hero(key, 1 / (look.scale ?? 1));
  scene.add(actor.object);
  actor.play(look.idle ?? 'Idle_A', 0);
  actor.update(0.3, 0, null);
  actor.object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(actor.object);
  const bh = box.max.y - box.min.y;
  const cy = box.min.y + bh * 0.52;
  const camera = new THREE.PerspectiveCamera(26, w / h, 0.05, 50);
  const span = bh * 1.2;
  camera.position.set(0, cy + span * 0.1, span / (2 * Math.tan(THREE.MathUtils.degToRad(13))));
  camera.lookAt(0, cy, 0);

  let yaw = 0.42;
  let spin = reduced ? 0 : 0.55;   // radians a second
  let drag = null;
  let last = performance.now();
  let clock = 0;
  let nextAttack = 2.5;
  let frame = 0;
  let alive = true;
  const onDown = (e) => { drag = { x: e.clientX, yaw }; canvas.setPointerCapture?.(e.pointerId); };
  const onMove = (e) => { if (drag) yaw = drag.yaw + (e.clientX - drag.x) * 0.02; };
  const onUp = () => { drag = null; };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.style.touchAction = 'none';

  const loop = (now) => {
    if (!alive) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clock += dt;
    if (!drag) yaw += spin * dt;
    // its attack every few seconds, then back to standing
    if (!reduced && clock >= nextAttack) {
      actor.play(look.shot ?? look.attack ?? 'Melee_1H_Attack_Chop', 0.15);
      nextAttack = clock + 4.5;
    } else if (!reduced && clock > nextAttack - 3.2 && actor.clip !== (look.idle ?? 'Idle_A')) {
      actor.play(look.idle ?? 'Idle_A', 0.3);
    }
    actor.face(yaw);
    actor.update(reduced ? 0 : dt, 0, null);
    renderer.render(scene, camera);
    frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);

  return {
    dispose() {
      alive = false;
      cancelAnimationFrame(frame);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      scene.remove(actor.object);
      actor.dispose();
      cast.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
    },
  };
}
