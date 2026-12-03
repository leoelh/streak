/**
 * Kindlekeep — the memory overlay (?debug=1 only; without it this module
 * does nothing at all).
 *
 * A small live panel for reading a phone's state right before iOS kills the
 * page: frame rate, canvases alive and the pixels they hold, the sprite
 * cache, canvases that came back blank, the battle's entities and particles,
 * and how many levels and page loads this session has seen (a load count
 * that jumps means iOS reloaded the page).
 *
 * Canvases are counted by watching document.createElement, through WeakRefs,
 * so counting them never keeps one alive.
 */

import { spriteStats } from './keep-paint.js?v=111';

const ON = typeof location !== 'undefined' && new URLSearchParams(location.search).get('debug') === '1';

const refs = [];
const seen = new WeakSet();
function track(canvas) {
  if (seen.has(canvas)) return;
  seen.add(canvas);
  refs.push(new WeakRef(canvas));
}

function bump(key) {
  try {
    const n = Number(sessionStorage.getItem(key) ?? 0) + 1;
    sessionStorage.setItem(key, String(n));
    return n;
  } catch {
    return 0;
  }
}
function read(key) {
  try { return Number(sessionStorage.getItem(key) ?? 0); } catch { return 0; }
}

/** What the page holds right now: the numbers the overlay shows (and tests read). */
export function memorySnapshot() {
  for (const c of document.querySelectorAll('canvas')) track(c);
  let alive = 0;
  let withPixels = 0;
  let pixels = 0;
  let biggest = 0;
  for (let i = refs.length - 1; i >= 0; i -= 1) {
    const c = refs[i].deref();
    if (!c) { refs.splice(i, 1); continue; }
    alive += 1;
    const px = c.width * c.height;
    if (px) withPixels += 1;
    pixels += px;
    biggest = Math.max(biggest, px);
  }
  const battle = window.__campDebug?.counts?.() ?? null;
  const paint = spriteStats();
  return {
    canvases: alive,
    canvasesWithPixels: withPixels,
    mp: +(pixels / 1e6).toFixed(2),
    biggestMp: +(biggest / 1e6).toFixed(2),
    sprites: paint.sprites,
    spriteMp: +(paint.spritePixels / 1e6).toFixed(2),
    canvasFailed: paint.failed,
    canvasLost: paint.lost,
    graphics: paint.graphics,
    entities: battle ? battle.enemies + battle.soldiers + battle.towers + battle.projectiles : 0,
    particles: battle ? battle.effects : 0,
    ground: battle?.ground ?? null,
    levels: read('streak.keep.debug.levels'),
    loads: read('streak.keep.debug.loads'),
    heapMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1e6).toFixed(1) : null,
    // the 3D keep (keep-3d.js), when it's up: draw calls, triangles, what the GPU holds, who's in it
    three: window.__three ? { ...window.__three.stage.stats(), ...(window.__three.keep.village?.counts ?? {}) } : null,
  };
}

/** Live canvases grouped by what they are and where they hang (for hunting leaks). */
export function canvasCensus() {
  const groups = {};
  for (const ref of refs) {
    const c = ref.deref();
    if (!c) continue;
    let top = c;
    while (top.parentElement) top = top.parentElement;
    const where = c.isConnected ? 'page' : `detached under ${top === c ? '(itself)' : `${top.tagName.toLowerCase()}.${String(top.className).split(' ')[0]}`}`;
    const key = `${c.className || '-'} css ${c.style.width || '-'} ${c.width ? 'pixels' : 'zero'} ${where}`;
    groups[key] = (groups[key] ?? 0) + 1;
  }
  return groups;
}

if (ON) {
  // Every canvas the page makes, from here on.
  const create = Document.prototype.createElement;
  Document.prototype.createElement = function createElement(tag, options) {
    const node = create.call(this, tag, options);
    if (typeof tag === 'string' && tag.toLowerCase() === 'canvas') track(node);
    return node;
  };
  bump('streak.keep.debug.loads');
  addEventListener('kindlekeep:level', () => bump('streak.keep.debug.levels'));

  let frames = 0;
  let fps = 0;
  let since = performance.now();
  const tick = (now) => {
    frames += 1;
    if (now - since >= 1000) { fps = Math.round((frames * 1000) / (now - since)); frames = 0; since = now; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  const panel = document.createElement('pre');
  panel.className = 'keep-debug';
  panel.setAttribute('aria-hidden', 'true');
  const show = () => {
    if (!panel.isConnected && document.body) document.body.append(panel);
    const m = memorySnapshot();
    panel.textContent = [
      `fps ${fps}  gfx ${m.graphics}`,
      `canvas ${m.canvasesWithPixels}/${m.canvases}  ${m.mp} MP (max ${m.biggestMp})`,
      `sprites ${m.sprites}  ${m.spriteMp} MP`,
      `blank: failed ${m.canvasFailed} lost ${m.canvasLost}${m.ground ? `  ground ${m.ground}` : ''}`,
      `entities ${m.entities}  particles ${m.particles}`,
      `levels ${m.levels}  loads ${m.loads}${m.heapMb !== null ? `  heap ${m.heapMb} MB` : ''}`,
      m.three ? `3d calls ${m.three.calls}  tris ${Math.round(m.three.triangles / 1000)}k  geo ${m.three.geometries}  tex ${m.three.textures}` : '',
      m.three ? `3d people ${m.three.people ?? 0}  animals ${m.three.animals ?? 0}` : '',
    ].filter(Boolean).join('\n');
  };
  setInterval(show, 500);
}
