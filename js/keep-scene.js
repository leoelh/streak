/**
 * The base, on a canvas: camera, input and the render loop.
 *
 * Kept apart from the page (keep.js) so round 2's raid screen can mount the
 * same scene in an 'attack' mode and add a layer for troops and shots,
 * without touching the building screens.
 *
 * Gestures, all inside the canvas (touch-action: none):
 *   one finger: pan, with a little momentum when you let go
 *   two fingers: pinch to zoom around the middle of the pinch
 *   tap: select a building (or nothing)
 *   drag a selected building: it lifts off as a ghost and follows the finger,
 *   tile by tile, green where it fits and red where it doesn't, until the
 *   page confirms or cancels the move
 *   wheel / trackpad: zoom around the pointer; arrows pan, + and − zoom
 *
 * An "edit" is one or more ghosts on the plot: new buildings being placed
 * (one, or copies tapped down one after another, or a line of walls drawn
 * with a finger), or buildings being moved (one, or a whole selection, which
 * keeps its shape). Every ghost is checked against the buildings and the
 * other ghosts, and the page confirms only when all of them fit. Dragging a
 * ghost near the edge of the screen scrolls the map that way.
 *
 * Select mode (or a long press on empty ground) draws a box to select
 * buildings, and taps add or remove them.
 */

import { TILE, TILT, readKeepPalette } from './keep-art.js?v=110';
import {
  drawBuilding, drawBuildingOverlay, drawRubble, footprint, heightOf, lightsOf, smokeOf, FLAT,
} from './keep-art-buildings.js?v=110';
import {
  WORLD_PX, drawGround, drawWater, treesInView, drawTree, villagers, drawCritters, drawSmoke, drawFireflies,
  drawFog, daylight, drawDaylight, drawGlows, drawHaze, obstacleItem, drawLandEdge,
} from './keep-world.js?v=110';
import { beginFrame, bucketFor, clearSprites, canvasScale, fitScale, graphics, rgba, rrect } from './keep-paint.js?v=110';
import { villageClock } from './keep-life.js?v=110';
import { rangeOf, drawRange } from './keep-ranges.js?v=110';
import { BALANCE } from './keep-balance.js?v=110';
import {
  GRID, HIDDEN_FROM_SCOUTS, levelNow, isBuilding, buildProgress, secondsLeft, formatDuration, mineStock,
} from './keep-data.js?v=110';

const PLOT_W = GRID * TILE;
const PLOT_D = GRID * TILE * TILT;
const TAP_SLOP = 8;
const EDGE = 46;            // px from the screen's edge where a drag scrolls the map
const EDGE_SPEED = 520;     // px a second at the very edge
const LONG_PRESS = 480;     // ms

/**
 * The camera's defaults. keepCloser / raidCloser: how much closer than "the
 * village just fits" the keep and a raid open. keepMax / raidMax: the
 * closest a pinch may go (scene scale: CSS px per world px), close enough
 * for a person to fill about a third of a phone's screen. phoneTiles: on a
 * phone the keep never opens wider than this many tiles across.
 */
export const CAM = { keepCloser: 1.2, raidCloser: 1.3, keepMax: 9, raidMax: 7, phoneTiles: 11 };

export function createBaseScene(canvas, hooks = {}) {
  const ctx = canvas.getContext('2d');
  let P = readKeepPalette();
  // The living village (keep-life.js): villagers, props, weather. Optional.
  const life = hooks.life ?? null;
  let hourAt = -1e9;
  let hourNow = 12;

  const data = {
    buildings: [],
    defs: new Map(),
    levels: new Map(),
    mode: 'own',          // 'own' | 'scout' | 'attack'
    flag: null,
    battle: null,         // attack mode: { stateOf(id) -> { destroyed, flash, revealed } }
    obstacles: [],        // what still covers the land: [{ id, kind, x, y, ring }], 2 × 2 tiles each
    landEdge: null,       // while building: the edge of the land that can be cleared now (tiles)
    focus: null,          // attack mode: the tiles the camera fits (the buildings and a margin)
  };
  const OB = 2;
  // A cleared obstacle's dust cloud: a few at most, drawn on this canvas.
  const puffs = [];
  let selectedId = null;
  // { kind: 'place' | 'move', type, multi, paint, items: [{ id, type, x, y, valid, fromX, fromY }] }
  let edit = null;
  let selection = new Set();
  let selectMode = false;
  let moveMode = false;      // the build bar's Move: a tap or a drag on any building lifts it
  let rangesAll = false;
  let box = null;            // a selection box being drawn, in screen pixels
  const cam = { s: 1, ox: 0, oy: 0, min: 0.5, max: 3, fitted: false, vx: 0, vy: 0, glide: null, fly: null, fitS: 1 };
  let lastTap = { t: 0, x: 0, y: 0 };
  let zoomedTimer = 0;
  // The player moved the camera (a pan, a pinch, the wheel, a double tap): flights stop, the page hears of it
  function userCamera() { cam.fly = null; closer = null; hooks.onUserCamera?.(); }
  // ...and once the zoom has settled, its zoom as a share of the fitted one (to remember it)
  function zoomSettled() { clearTimeout(zoomedTimer); zoomedTimer = setTimeout(() => hooks.onZoomed?.(cam.s / (cam.fitS || cam.s)), 700); }
  /** In close on something (a tapped cat) for a few seconds, then back; any touch stays where the player puts it. */
  let closer = null;
  function lookCloser(f) {
    const back = closer?.back ?? { c: toWorld(css.w / 2, css.h / 2), s: cam.s };
    const s = Math.min(cam.max, Math.max(cam.s * 1.8, (cam.fitS || cam.s) * 3.2));
    const mine = { back };
    closer = mine;
    flyTo(f.x, f.y, s, 700, () => {
      // hold on it (following it if it walks), then home again unless the player moved the camera
      const until = performance.now() + 2600;
      const hold = () => {
        if (closer !== mine) return;
        if (performance.now() < until) {
          const p = f.follow?.();
          if (p) { cam.ox += (css.w / 2 - p.x * cam.s - cam.ox) * 0.08; cam.oy += (css.h / 2 - p.y * cam.s - cam.oy) * 0.08; }
          requestAnimationFrame(hold);
          return;
        }
        closer = null;
        flyTo(back.c.x, back.c.y, back.s, 800);
      };
      requestAnimationFrame(hold);
    });
  }
  /** Centre and zoom move together to (x, y) world px at zoom s, eased over ms. */
  function flyTo(x, y, s, ms = 650, then = null) {
    const c = toWorld(css.w / 2, css.h / 2);
    const s1 = Math.min(cam.max, Math.max(cam.min, s));
    if (still()) { cam.s = s1; cam.ox = css.w / 2 - x * s1; cam.oy = css.h / 2 - y * s1; clampCam(); then?.(); return; }
    cam.glide = null; cam.vx = cam.vy = 0;
    cam.fly = { x0: c.x, y0: c.y, s0: cam.s, x1: x, y1: y, s1, start: performance.now(), duration: ms, then };
    lastInput = performance.now();
  }
  let css = { w: 1, h: 1, dpr: 1 };
  let raf = 0;
  let shake = 0;
  let running = false;
  let lastInput = 0;
  let lastFrame = 0;
  let frameSkip = false;
  // ?hour=21 previews the keep at that time of day.
  const params = new URLSearchParams(window.location.search);
  const hourOverride = params.has('hour') && Number.isFinite(Number(params.get('hour'))) ? Number(params.get('hour')) : null;
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  // In 3D (hooks.three: the keep page), a WebGL canvas under this one draws
  // the world (keep-3d.js, keep-world3d.js); this canvas stays on top for
  // what reads as UI: timers, coin bubbles, speech bubbles, the selection
  // box. Until Three.js and the models have loaded (or if they can't), the
  // painted 2D keep is drawn as before.
  // A stage that's been disposed has lost its GL context for good, so each
  // new stage gets a canvas of its own.
  const newGlCanvas = () => {
    const g = document.createElement('canvas');
    g.className = 'keep-canvas keep-gl';
    g.setAttribute('aria-hidden', 'true');
    canvas.parentNode.insertBefore(g, canvas);
    return g;
  };
  let glCanvas = hooks.three ? newGlCanvas() : null;
  let three = null;          // { stage, keep } once loaded
  let threeLoading = null;
  // While the 3D keep loads, a loading screen, not the painted keep (which
  // would show for a moment then switch). The painted keep is drawn only if
  // 3D fails, or takes longer than WAIT_3D.
  const WAIT_3D = 25000;
  let waiting3d = Boolean(glCanvas);
  const loader = glCanvas ? (() => {
    const box = document.createElement('div');
    box.className = 'keep-loading';
    box.setAttribute('role', 'status');
    box.innerHTML = `<p class="keep-loading__text">${hooks.loadingText ?? 'Building your keep…'}</p><div class="keep-loading__bar"><span></span></div>`;
    canvas.parentNode.append(box);
    return box;
  })() : null;
  let loaderTimer = 0;
  function stopWaiting() {
    waiting3d = false;
    clearInterval(loaderTimer);
    loader?.classList.add('is-done');
    setTimeout(() => loader?.remove(), 400);
  }
  if (loader) {
    const started = performance.now();
    loaderTimer = setInterval(async () => {
      if (three || !waiting3d) { stopWaiting(); return; }
      if (performance.now() - started > WAIT_3D) { stopWaiting(); return; }
      try {
        const { loadProgress } = await import('./keep-3d.js?v=110');
        const p = loadProgress();
        loader.querySelector('span').style.width = `${Math.round(10 + 90 * (p.done / Math.max(1, p.total)))}%`;
      } catch { /* not there yet */ }
    }, 200);
  }
  const scratch = [];        // the village's draw list, unused in 3D (it still steps the village)
  const still = () => document.documentElement.dataset.motion === 'system' && motionQuery.matches;

  /* --- geometry --- */

  const def = (type) => data.defs.get(type);
  const toWorld = (sx, sy) => ({ x: (sx - cam.ox) / cam.s, y: (sy - cam.oy) / cam.s });
  const view = () => ({
    left: -cam.ox / cam.s, top: -cam.oy / cam.s,
    right: (css.w - cam.ox) / cam.s, bottom: (css.h - cam.oy) / cam.s,
  });

  function visible(b) {
    if (data.mode === 'attack') return !HIDDEN_FROM_SCOUTS.has(b.type) || Boolean(data.battle?.stateOf(b.id)?.revealed);
    return !(data.mode !== 'own' && HIDDEN_FROM_SCOUTS.has(b.type));
  }

  /**
   * Same rule as the server's game__fits: inside the plot, on land that's
   * open (hooks.landOk), clear of every building but the ones in `ignore`
   * (a Set of ids, or one id), and clear of the other ghosts in `others`.
   */
  function fits(type, x, y, ignore = null, others = null, self = null) {
    const d = def(type);
    if (!d) return false;
    if (x < 0 || y < 0 || x + d.width > GRID || y + d.height > GRID) return false;
    if (hooks.landOk && !hooks.landOk(x, y, d.width, d.height)) return false;
    const skip = ignore instanceof Set ? ignore : null;
    const clash = (o, ox, oy) => x < ox + o.width && ox < x + d.width && y < oy + o.height && oy < y + d.height;
    for (const b of data.buildings) {
      if (skip ? skip.has(b.id) : b.id === ignore) continue;
      const o = def(b.type);
      if (o && clash(o, b.x, b.y)) return false;
    }
    for (const o of data.obstacles) {
      if (x < o.x + OB && o.x < x + d.width && y < o.y + OB && o.y < y + d.height) return false;
    }
    if (others) {
      for (const it of others) {
        if (it === self) continue;
        const o = def(it.type);
        if (o && clash(o, it.x, it.y)) return false;
      }
    }
    return true;
  }

  /** Every ghost checked against the buildings and the other ghosts. */
  function validate() {
    if (!edit) return;
    const moving = new Set();
    for (const it of edit.items) if (it.id) moving.add(it.id);
    for (const it of edit.items) it.valid = fits(it.type, it.x, it.y, moving, edit.items, it);
  }

  /** The ghost under a world point (a little slop round its footprint, and up its height). */
  function itemAt(w) {
    if (!edit) return null;
    for (let i = edit.items.length - 1; i >= 0; i -= 1) {
      const it = edit.items[i];
      const d = def(it.type);
      const f = footprint(it, d);
      const tall = Math.min(60, heightOf(it.type, 1));
      if (w.x >= f.x - 6 && w.x <= f.x + f.w + 6 && w.y >= f.y - tall && w.y <= f.y + f.d + 6) return it;
    }
    return null;
  }

  const moved = (id) => Boolean(edit && edit.kind === 'move' && edit.items.some((it) => it.id === id));

  /**
   * The building under a world point. A building's own tiles win first —
   * the town hall stands tall enough to cover the tiles behind it, and a tap
   * on a mine's ground shouldn't select the hall in front. Only a tap on
   * nobody's tiles falls back to the drawn shapes (a roof, a tower top).
   */
  function hit(w) {
    const order = drawOrder().reverse().filter((b) => visible(b) && !moved(b.id));
    for (const b of order) {
      const f = footprint(b, def(b.type));
      if (w.x >= f.x && w.x <= f.x + f.w && w.y >= f.y && w.y <= f.y + f.d) return b;
    }
    for (const b of order) {
      const f = footprint(b, def(b.type));
      const tall = heightOf(b.type, data.mode === 'attack' ? b.level : levelNow(b));
      if (w.x >= f.x - 2 && w.x <= f.x + f.w + 2 && w.y >= f.y - tall && w.y <= f.y + f.d + 2) return b;
    }
    return null;
  }

  /** The obstacle under a world point (its patch, or what stands on it). */
  function obstacleAt(w) {
    if (data.mode === 'attack') return null;
    // its own patch of ground first, then what stands up off it (the front one wins)
    for (const slop of [0, 30]) {
      let best = null;
      for (const o of data.obstacles) {
        const x0 = o.x * TILE;
        const y0 = o.y * TILE * TILT;
        if (w.x >= x0 && w.x <= x0 + OB * TILE && w.y >= y0 - slop && w.y <= y0 + OB * TILE * TILT && (!best || o.y > best.y)) best = o;
      }
      if (best) return best;
    }
    return null;
  }

  /** A gold mine whose coin bubble is under this world point (same place drawBuildingOverlay draws it). */
  function bubbleAt(w) {
    const now = Date.now();
    const k = 1 / Math.max(0.6, cam.s);
    for (const b of data.buildings) {
      if (b.type !== 'goldmine' || levelNow(b, now) < 1 || isBuilding(b, now)) continue;
      const level = levelNow(b, now);
      if (mineStock(b, data.levels.get(`goldmine:${level}`), now) < 1) continue;
      const f = footprint(b, def(b.type));
      const r = 11 * Math.min(1.5, k);
      const x = f.x + f.w / 2;
      const y = f.y - (heightOf(b.type, level) + 10) - r;
      if (Math.hypot(w.x - x, w.y - y) < r + 9) return b;
    }
    return null;
  }

  function drawOrder() {
    return data.buildings
      .filter((b) => def(b.type))
      .sort((a, b) => (a.y + def(a.type).height) - (b.y + def(b.type).height) || a.x - b.x);
  }

  /* --- camera --- */

  /**
   * The opening view. On a wide screen the whole plot fits. On a phone the
   * whole plot is only ~18px a tile, too small to read or touch, so it opens
   * zoomed in on the middle of the keep (about 11 tiles across) — pinch out
   * to see all of it.
   */
  function fit() {
    // Room the HUD and the bars take, top and bottom: the village is framed in what's left.
    const top = hooks.insets?.().top ?? 70;
    const bottom = hooks.insets?.().bottom ?? 120;
    const roomH = Math.max(120, css.h - top - bottom);
    if (data.mode === 'attack') {
      // A raid frames what's built (data.focus: the buildings and a few tiles
      // round them), sized to the screen: a small keep fills it, a big one is
      // framed with a margin. It opens a little closer than that (CAM.raidCloser);
      // the action camera and a pinch do the rest.
      const m = data.margin ?? 3;
      const f = data.focus ?? { x0: -m, y0: -m, x1: GRID + m, y1: GRID + m };
      const fw = (f.x1 - f.x0) * TILE;
      const fd = (f.y1 - f.y0) * TILE * TILT;
      const s = Math.min(css.w / (fw + 8), roomH / (fd + 40));
      cam.min = Math.min(s * 0.9, css.w / ((GRID + 2 * m) * TILE));
      cam.max = Math.max(s * 4, CAM.raidMax);
      cam.fitS = s;
      cam.s = Math.min(cam.max, s * CAM.raidCloser);
      const cy = top + roomH / 2;
      cam.ox = css.w / 2 - ((f.x0 + f.x1) / 2) * TILE * cam.s;
      cam.oy = cy - (((f.y0 + f.y1) / 2) * TILE * TILT - 20) * cam.s;
      cam.fitted = true;
      clampCam();
      return;
    }
    // The keep: framed on what's built (hooks.bounds: its buildings' tiles), sized to
    // the screen. A small village fills it; a big one gets a margin; and it opens a
    // little closer than that (CAM.keepCloser) so the villagers and the cats show.
    const open = BALANCE.land.open;
    const whole = Math.min(css.w / (open * TILE + 40), roomH / (open * TILE * TILT + 60));
    const b = hooks.bounds?.() ?? null;
    const bw = b ? Math.max(8, b.x1 - b.x0) : open;
    const bd = b ? Math.max(8, b.y1 - b.y0) : open;
    const framed = Math.min(css.w / ((bw + 3) * TILE), roomH / ((bd + 3) * TILE * TILT + 40));
    // ...but on a phone never so far out that people are specks: at most CAM.phoneTiles across
    const phoneMin = css.w < 600 ? css.w / (CAM.phoneTiles * TILE) : 0;
    const s = Math.max(whole * 0.9, framed * CAM.keepCloser, phoneMin);
    // The furthest out: the world still fills the screen.
    const W = WORLD_PX;
    cam.min = Math.max(whole * 0.7, css.w / (W.right - W.left), css.h / (W.bottom - W.top + 40));
    cam.max = Math.max(whole * 3.2, s * 4, CAM.keepMax);
    cam.s = Math.min(cam.max, s);
    cam.fitS = cam.s;
    // centred on what's built (or the keep's heart: the town hall, or the middle of the plot)
    const at = b ? { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 } : hooks.centre?.() ?? { x: GRID / 2, y: GRID / 2 };
    const cy = top + roomH / 2;
    cam.ox = css.w / 2 - at.x * TILE * cam.s;
    cam.oy = cy - (at.y * TILE * TILT - 18) * cam.s;
    cam.fitted = true;
    clampCam();
  }

  function clampCam() {
    cam.s = Math.min(cam.max, Math.max(cam.min, cam.s));
    if (data.mode === 'attack') {
      const m = (data.margin ?? 3) * TILE;
      cam.ox = Math.min(css.w * 0.6 + m * cam.s, Math.max(css.w * 0.4 - (PLOT_W + m) * cam.s, cam.ox));
      cam.oy = Math.min(css.h * 0.65 + m * cam.s, Math.max(css.h * 0.35 - (PLOT_D + m) * cam.s, cam.oy));
      return;
    }
    // Roam the painted world, never past its edge; if the view is wider than
    // the world, keep it centred.
    const W = WORLD_PX;
    const fitAxis = (o, size, lo, hi) => {
      const span = (hi - lo) * cam.s;
      if (span <= size) return size / 2 - ((lo + hi) / 2) * cam.s;
      return Math.min(-lo * cam.s, Math.max(size - hi * cam.s, o));
    };
    cam.ox = fitAxis(cam.ox, css.w, W.left, W.right);
    cam.oy = fitAxis(cam.oy, css.h, W.top - 40, W.bottom);
  }

  function zoomAt(sx, sy, factor) {
    const w = toWorld(sx, sy);
    cam.s = Math.min(cam.max, Math.max(cam.min, cam.s * factor));
    cam.ox = sx - w.x * cam.s;
    cam.oy = sy - w.y * cam.s;
    clampCam();
  }

  function resize() {
    // Layout size, not getBoundingClientRect: the page may be mid-transform.
    // Suspended under a battle or the map: hold no pixels; resume sizes it again.
    if (suspended) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = fitScale(w, h, canvasScale('screen'));
    const wasFitted = cam.fitted;
    const cx = css.w / 2;
    const cy = css.h / 2;
    const centre = wasFitted ? toWorld(cx, cy) : null;
    css = { w, h, dpr };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    if (!wasFitted) fit();
    else {
      const keep = cam.s;
      fit();
      cam.s = keep;
      cam.ox = w / 2 - centre.x * cam.s;
      cam.oy = h / 2 - centre.y * cam.s;
      clampCam();
    }
  }

  /* --- render --- */

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - (lastFrame || now)) / 1000);
    lastFrame = now;
    hooks.beforeDraw?.(now);
    // With reduced motion the world holds still, so an idle frame can be skipped.
    const idle = still() && now - lastInput > 2500 && !cam.vx && !cam.vy && !cam.glide && !gesture && !hooks.busy?.();
    frameSkip = idle ? !frameSkip : false;
    if (frameSkip) return;

    if (cam.fly) {
      // A flight: the centre and the zoom together, eased in and out (flyTo).
      const g = cam.fly;
      const k = Math.min(1, (now - g.start) / g.duration);
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      cam.s = g.s0 + (g.s1 - g.s0) * e;
      const x = g.x0 + (g.x1 - g.x0) * e;
      const y = g.y0 + (g.y1 - g.y0) * e;
      cam.ox = css.w / 2 - x * cam.s;
      cam.oy = css.h / 2 - y * cam.s;
      clampCam();
      if (k >= 1) { cam.fly = null; g.then?.(); }
    }
    if (cam.glide) {
      // Movement across the screen: ease in and out, so it neither jolts
      // off nor stops dead.
      const g = cam.glide;
      const k = Math.min(1, (now - g.start) / g.duration);
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      cam.ox = g.from.x + (g.to.x - g.from.x) * e;
      cam.oy = g.from.y + (g.to.y - g.from.y) * e;
      if (k >= 1) cam.glide = null;
    }
    if (cam.vx || cam.vy) {
      cam.ox += cam.vx * dt * 1000;
      cam.oy += cam.vy * dt * 1000;
      const decay = 0.9 ** (dt * 60);
      cam.vx *= decay;
      cam.vy *= decay;
      if (Math.hypot(cam.vx, cam.vy) < 0.02) cam.vx = cam.vy = 0;
      clampCam();
    }
    edgeScroll(dt);
    draw(now / 1000);
  }

  function draw(t) {
    if (three) { draw3d(t); return; }
    if (waiting3d) {
      // the loading screen is up: draw nothing yet
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const c = ctx;
    beginFrame(6);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    const k = css.dpr * cam.s;
    let sx = 0;
    let sy = 0;
    if (shake > 0.05) {
      sx = (Math.random() - 0.5) * shake;
      sy = (Math.random() - 0.5) * shake;
      shake *= 0.86;
    } else shake = 0;
    c.setTransform(k, 0, 0, k, css.dpr * (cam.ox + sx), css.dpr * (cam.oy + sy));
    const v = view();
    const now = Date.now();
    const battle = data.mode === 'attack' ? data.battle : null;
    const calm = still();
    const tt = calm ? 0.6 : t;          // the clock the scenery moves by
    const bucket = bucketFor(k);
    if (now - hourAt > 30000) { hourAt = now; hourNow = villageClock().hour; }
    const light = battle ? { tint: null, lights: 0 } : daylight(new Date(), hourOverride ?? hourNow);
    const dark = P.grass[1] < 150;

    const building = Boolean(edit) || selectMode || moveMode || Boolean(hooks.showLandEdge?.());
    drawGround(c, P, v, bucket, { grid: building && !battle });
    drawWater(c, P, v, tt, bucket);
    life?.drawGround(c, P, tt, v);
    hooks.groundDraw?.(c, { t, cam, view: v, P });
    if (!battle && data.landEdge && building) drawLandEdge(c, P, data.landEdge, 1 / cam.s);

    const walls = new Set();
    const paths = new Set();
    for (const b of data.buildings) {
      if (moved(b.id)) continue;
      if (b.type === 'wall' && !(battle && battle.stateOf(b.id)?.destroyed)) walls.add(`${b.x},${b.y}`);
      else if (b.type === 'path') paths.add(`${b.x},${b.y}`);
    }
    if (edit) {
      for (const it of edit.items) {
        if (it.type === 'wall') walls.add(`${it.x},${it.y}`);
        else if (it.type === 'path') paths.add(`${it.x},${it.y}`);
      }
    }
    const options = (b) => {
      const level = levelNow(b, now);
      let building = null;
      if (isBuilding(b, now)) {
        const total = data.levels.get(`${b.type}:${b.upgrading_to}`)?.build_seconds ?? 0;
        building = { progress: buildProgress(b, total, now) ?? 0, label: formatDuration(secondsLeft(b, now)) };
      }
      let stock = null;
      if (b.type === 'goldmine' && data.mode === 'own' && level >= 1) {
        const row = data.levels.get(`goldmine:${level}`);
        const amount = mineStock(b, row, now);
        stock = { amount, full: row && amount >= row.capacity };
      }
      return {
        // a tapped mine's wheel runs ahead for a moment (life.spin); flags go red in an alarm
        t: tt + (life?.spin(b.id) ?? 0), level, building, stock, walls, paths, flag: life?.flag() ?? data.flag,
        // a farm's crops grow a stage a day, from the day it was sown
        growth: b.type === 'farm' && b.created_at ? (now - Date.parse(b.created_at)) / 86400000 : 0,
        // the mosque glows at the prayer times (the village's clock)
        prayer: b.type === 'mosque' ? (life?.prayer?.() ?? 0) : 0,
        scale: cam.s, dpr: css.dpr, selected: b.id === selectedId,
      };
    };

    // Paths lie flat on the ground, under the ranges and everything that stands.
    if (!battle) {
      for (const b of data.buildings) {
        if (!FLAT.has(b.type) || moved(b.id)) continue;
        const d = def(b.type);
        if (!d) continue;
        const f = footprint(b, d);
        if (f.x > v.right + 4 || f.x + f.w < v.left - 4 || f.y > v.bottom + 4 || f.y + f.d < v.top - 4) continue;
        drawBuilding(c, b, d, P, options(b));
      }
      drawMarks(c, v, t);
    }

    // Everything that stands up is drawn back to front: buildings, trees, villagers.
    const items = [];
    const glowPoints = [];
    const smokePoints = [];
    for (const b of data.buildings) {
      const d = def(b.type);
      if (!d || !visible(b) || moved(b.id) || FLAT.has(b.type)) continue;
      const f = footprint(b, d);
      if (f.x > v.right + 40 || f.x + f.w < v.left - 40 || f.y - 170 > v.bottom || f.y + f.d < v.top - 20) continue;
      if (battle) {
        const st = battle.stateOf(b.id) ?? {};
        if (st.destroyed) { drawRubble(c, b, d, P); continue; }
        const o = { t: tt, level: b.level, walls, flag: life?.flag() ?? data.flag, scale: cam.s, dpr: css.dpr, aim: st.aim, attack: st.attack };
        items.push({
          y: f.y + f.d,
          draw: () => {
            drawBuilding(c, b, d, P, o);
            if (st.flash > 0.02) {
              c.save();
              c.globalCompositeOperation = 'lighter';
              c.globalAlpha = Math.min(0.6, st.flash * 0.6);
              drawBuilding(c, b, d, P, o);
              c.restore();
            }
          },
        });
        continue;
      }
      const o = options(b);
      const sq = life?.squash(b.id);
      if (o.building && !calm) {
        // dust drifting up from a building site, in front of it
        items.push({ y: f.y + f.d + 0.5, draw: () => siteDust(c, f, tt, b.x * 7 + b.y) });
      }
      items.push({
        y: f.y + f.d,
        draw: sq
          ? () => {
              // a tapped building bounces on its foot
              const fx = f.x + f.w / 2;
              const fy = f.y + f.d;
              c.save(); c.translate(fx, fy); c.scale(sq.sx, sq.sy); c.translate(-fx, -fy);
              drawBuilding(c, b, d, P, o);
              c.restore();
            }
          : () => drawBuilding(c, b, d, P, o),
      });
      if (light.lights > 0) glowPoints.push(...lightsOf(b, d, o.level));
      if (!calm) smokePoints.push(...smokeOf(b, d, o.level));
    }
    const wind = battle ? 1 : (life?.wind?.() ?? 1);
    for (const tr of treesInView(v, Boolean(battle))) items.push({ y: tr.y, draw: () => drawTree(c, P, tr, tt, bucket, calm, wind) });
    if (!battle) {
      for (const o of data.obstacles) {
        const x0 = o.x * TILE;
        const y0 = o.y * TILE * TILT;
        if (x0 > v.right + 20 || x0 + OB * TILE < v.left - 20 || y0 - 100 > v.bottom || y0 + OB * TILE * TILT < v.top - 10) continue;
        items.push({ y: y0 + OB * TILE * TILT - 2, draw: () => obstacleItem(c, P, o, bucket) });
      }
    }
    if (life) life.collect(items, P, t, v, { calm, scale: cam.s, low: graphics() === 'low' });
    else if (!battle && !calm) items.push(...villagers(P, t, v));
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.draw(c);

    if (edit) {
      // ghosts, back to front, lifted a little off the ground
      const list = edit.items.slice().sort((a, b) => (a.y + def(a.type).height) - (b.y + def(b.type).height) || a.x - b.x);
      for (const it of list) {
        const real = it.id ? data.buildings.find((b) => b.id === it.id) : null;
        const g = { ...(real ?? {}), type: it.type, x: it.x, y: it.y };
        const o = real ? options(real) : { t: tt, level: 1, walls, scale: cam.s, dpr: css.dpr };
        drawBuilding(c, g, def(it.type), P, { ...o, walls, paths, selected: false, ghost: { valid: it.valid }, lift: FLAT.has(it.type) ? 0 : 6 });
      }
    }

    life?.drawAir(c, P, tt);
    drawPuffs(c, t);
    if (!battle) {
      if (!calm) life?.smoke(smokePoints);
      drawSmoke(c, P, smokePoints, t);
      if (!calm) drawCritters(c, P, t, v, light.tint === 'night');
    }
    drawFog(c, P, v, tt);

    // The time of day, over the whole scene, then the lights that shine through it.
    if (!battle && (light.tint || light.night)) {
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      drawDaylight(c, P, canvas.width, canvas.height, light, dark);
      c.restore();
      if (light.lights > 0) life?.lights(glowPoints);
      drawGlows(c, P, glowPoints, light.lights, t);
      if (light.tint === 'night' && !calm) drawFireflies(c, P, t, v);
    }

    if (!battle) {
      for (const b of data.buildings) {
        if (!def(b.type) || !visible(b) || moved(b.id)) continue;
        drawBuildingOverlay(c, b, def(b.type), P, options(b));
      }
    }
    if (life) {
      // weather over the whole screen, then speech bubbles over the weather
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      life.drawSky(c, P, t, canvas.width, canvas.height, css.dpr, light);
      c.restore();
      life.drawLabels(c, P);
    }
    c.save();
    c.setTransform(css.dpr, 0, 0, css.dpr, 0, 0);
    drawHaze(c, P, css.w, css.h);
    if (box) drawBox(c, P);
    c.restore();
    hooks.afterDraw?.(c, { t, cam, view: v, P });
  }

  /* --- 3D --- */

  function startThree() {
    if (!glCanvas || three || threeLoading || suspended) return;
    // a rebuild (back from a raid, High/Low): a blank moment, never the painted keep
    waiting3d = true;
    threeLoading = (async () => {
      const { loadThree, createStage } = await import('./keep-3d.js?v=110');
      const { createKeep3d } = await import('./keep-world3d.js?v=110');
      const lib = await loadThree();
      if (suspended || destroyed) return;
      const stage = createStage(glCanvas, lib, { quality: graphics(), ...(hooks.elevation ? { elevation: hooks.elevation } : {}) });
      try {
        const keep = await createKeep3d(stage, P, { life });
        if (suspended || destroyed) { keep.dispose(); stage.dispose(); return; }
        three = { stage, keep };
        stopWaiting();
        // a screen that draws more in 3D (a raid's troops and shots) builds its layer now
        try { await hooks.onThree?.(three); } catch (error) { console.warn('Kindlekeep 3D: a layer failed', error); }
        // the painted keep's sprites aren't drawn any more: give their memory back
        clearSprites();
        if (new URLSearchParams(window.location.search).get('debug') === '1') window.__three = three;
        lastInput = performance.now();
      } catch (error) {
        stage.dispose();
        throw error;
      }
    })().catch((error) => {
      // no 3D on this device (or the models didn't load): the painted keep carries on
      console.warn('Kindlekeep 3D unavailable', error);
      stopWaiting();
    }).finally(() => { threeLoading = null; });
  }

  function stopThree() {
    if (!three) return;
    hooks.offThree?.(three);
    three.keep.dispose();
    three.stage.dispose();
    three = null;
    glCanvas.remove();
    glCanvas = newGlCanvas();
    if (window.__three) delete window.__three;
  }

  function draw3d(t) {
    const { stage, keep } = three;
    const calm = still();
    const tt = calm ? 0.6 : t;
    const now = Date.now();
    if (now - hourAt > 30000) { hourAt = now; hourNow = villageClock().hour; }
    let sx = 0;
    let sy = 0;
    if (shake > 0.05) {
      sx = (Math.random() - 0.5) * shake * cam.s;
      sy = (Math.random() - 0.5) * shake * cam.s;
      shake *= 0.86;
    } else shake = 0;
    const weather = life?.weatherKind?.() ?? 'clear';
    stage.sync(cam, css, { x: sx, y: sy });
    stage.setTime(hourOverride ?? hourNow, weather === 'clear' ? 0 : 0.7);
    stage.setWeather(calm ? null : weather);
    // the village still runs (its routine, its taps), though its people are drawn in 3D
    const v = view();
    scratch.length = 0;
    if (life) life.collect(scratch, P, t, v, { calm, scale: cam.s, low: graphics() === 'low' });
    scratch.length = 0;
    const frame3d = {
      t: tt, now, data, selectedId, selection, edit, rangesAll, moved,
      building: Boolean(edit) || selectMode || moveMode || Boolean(hooks.showLandEdge?.()),
      visible, life, view: stage.view, night: stage.night, shield: Boolean(hooks.shielded?.()),
    };
    keep.update(frame3d);
    // a raid draws its troops, shots and effects into the same stage
    hooks.before3d?.(three, frame3d, t);
    stage.render(tt);

    // the overlay: what reads as UI, over the 3D world
    const c = ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    const k = css.dpr * cam.s;
    c.setTransform(k, 0, 0, k, css.dpr * (cam.ox + sx), css.dpr * (cam.oy + sy));
    if (life) life.drawAir(c, P, tt);
    drawPuffs(c, t);
    if (data.mode !== 'attack') {
      for (const b of data.buildings) {
        if (!def(b.type) || !visible(b) || moved(b.id)) continue;
        drawBuildingOverlay(c, b, def(b.type), P, overlayOptions(b, now, tt));
      }
    }
    if (life) life.drawLabels(c, P);
    c.save();
    c.setTransform(css.dpr, 0, 0, css.dpr, 0, 0);
    if (box) drawBox(c, P);
    c.restore();
    hooks.afterDraw?.(c, { t, cam, view: v, P, three: true });
  }

  /** What a building's overlay (timer, coin bubble) needs. */
  function overlayOptions(b, now, tt) {
    const level = levelNow(b, now);
    let building = null;
    if (isBuilding(b, now)) {
      const total = data.levels.get(`${b.type}:${b.upgrading_to}`)?.build_seconds ?? 0;
      building = { progress: buildProgress(b, total, now) ?? 0, label: formatDuration(secondsLeft(b, now)) };
    }
    let stock = null;
    if (b.type === 'goldmine' && data.mode === 'own' && level >= 1) {
      const row = data.levels.get(`goldmine:${level}`);
      const amount = mineStock(b, row, now);
      stock = { amount, full: row && amount >= row.capacity };
    }
    return { t: tt, level, building, stock, scale: cam.s, dpr: css.dpr, selected: b.id === selectedId, three: true };
  }

  /**
   * On the ground, under everything that stands: every range (Show all
   * ranges) or the selected building's, the ranges of defences being placed
   * or moved (they follow the finger), and a glowing ring round each
   * selected building.
   */
  function drawMarks(c, v, t) {
    const k = 1 / cam.s;
    const now = Date.now();
    const seen = (b, f, r) => f.x + f.w / 2 + r > v.left && f.x + f.w / 2 - r < v.right && f.y + f.d / 2 + r * TILT > v.top && f.y + f.d / 2 - r * TILT < v.bottom;
    for (const b of data.buildings) {
      const d = def(b.type);
      if (!d || !visible(b) || moved(b.id)) continue;
      const strong = b.id === selectedId || selection.has(b.id);
      if (!rangesAll && !strong) continue;
      if (selection.size > 1 && !rangesAll) continue;   // a whole selection: rings only, not a pile of ranges
      const spec = rangeOf(b.type, data.mode === 'attack' ? b.level : levelNow(b, now), Math.max(d.width, d.height) / 2);
      if (!spec) continue;
      const f = footprint(b, d);
      const reach = (spec.outer || spec.r) * TILE;
      if (!seen(b, f, reach)) continue;
      drawRange(c, P, f.x + f.w / 2, f.y + f.d / 2, spec, { strong, t, k });
    }
    if (edit) {
      for (const it of edit.items) {
        const real = it.id ? data.buildings.find((b) => b.id === it.id) : null;
        const d = def(it.type);
        const spec = rangeOf(it.type, real ? levelNow(real, now) : 1, Math.max(d.width, d.height) / 2);
        if (!spec || (edit.items.length > 6 && !rangesAll)) continue;
        const f = footprint(it, d);
        drawRange(c, P, f.x + f.w / 2, f.y + f.d / 2, spec, { strong: true, t, k, alpha: it.valid ? 1 : 0.55 });
      }
    }
    if (selection.size) {
      const pulse = 0.75 + Math.sin(t * 4) * 0.25;
      for (const b of data.buildings) {
        if (!selection.has(b.id) || moved(b.id)) continue;
        const f = footprint(b, def(b.type));
        c.beginPath();
        rrect(c, f.x - 3, f.y - 3, f.w + 6, f.d + 6, 7);
        c.fillStyle = rgba(P.btnGold, 0.22 * pulse);
        c.fill();
        c.lineWidth = 5 * k;
        c.strokeStyle = rgba(P.btnGold, 0.35 * pulse);
        c.stroke();
        c.lineWidth = 2.2 * k;
        c.strokeStyle = rgba(P.btnGold, 0.95);
        c.stroke();
      }
    }
  }

  /** Soft dust rising round a building site's foot: three puffs on a loop, nothing kept between frames. */
  function siteDust(c, f, t, seed) {
    for (let k = 0; k < 3; k += 1) {
      const a = (t * 0.45 + k / 3 + (seed % 7) * 0.13) % 1;
      const x = f.x + f.w * (0.2 + ((k * 0.37 + seed * 0.11) % 0.6));
      const y = f.y + f.d - 4 - a * 26;
      c.beginPath(); c.ellipse(x + Math.sin(a * 6 + k) * 4, y, 6 + a * 9, 4 + a * 6, 0, 0, Math.PI * 2);
      c.fillStyle = rgba(P.dirtLight, 0.42 * (1 - a));
      c.fill();
    }
  }

  /** A finished build: dust at its foot, sparkles, confetti, and "Level N!" rising over it. */
  function drawParty(c, p, k) {
    const fade = 1 - k;
    if (k < 0.45) {
      for (let j = 0; j < 8; j += 1) {
        const a = (j / 8) * Math.PI * 2;
        c.beginPath(); c.ellipse(p.x + Math.cos(a) * (12 + k * 60), p.foot + Math.sin(a) * (4 + k * 18), 8 + k * 14, 5 + k * 8, 0, 0, Math.PI * 2);
        c.fillStyle = rgba(P.dirtLight, 0.5 * (1 - k / 0.45)); c.fill();
      }
    }
    const colours = [P.btnGold, P.btnRed, P.btnBlue, P.leafLight, P.flower2, P.magic];
    for (let j = 0; j < 18; j += 1) {
      const a = (j / 18) * Math.PI * 2 + p.seed;
      const sp = 40 + (j % 5) * 12;
      const x = p.x + Math.cos(a) * sp * k;
      const y = p.top + Math.sin(a) * sp * k * 0.6 + k * k * 90 - Math.sin(k * Math.PI) * 30;
      c.save(); c.translate(x, y); c.rotate(k * 12 + j);
      c.fillStyle = rgba(colours[j % colours.length], fade);
      c.fillRect(-2.6, -1.4, 5.2, 2.8);
      c.restore();
    }
    for (let j = 0; j < 5; j += 1) {
      const a = p.seed * 3 + j * 1.3;
      const r = 3 + Math.sin(k * 12 + j) * 1.5;
      const x = p.x + Math.cos(a) * 26;
      const y = p.top + 10 + Math.sin(a) * 18;
      c.beginPath();
      c.moveTo(x, y - r * 2); c.lineTo(x + r * 0.5, y - r * 0.5); c.lineTo(x + r * 2, y); c.lineTo(x + r * 0.5, y + r * 0.5);
      c.lineTo(x, y + r * 2); c.lineTo(x - r * 0.5, y + r * 0.5); c.lineTo(x - r * 2, y); c.lineTo(x - r * 0.5, y - r * 0.5); c.closePath();
      c.fillStyle = rgba(P.white, fade * 0.9); c.fill();
    }
    const size = 19 / Math.max(0.7, cam.s);
    const ty = p.top - 8 - k * 30;
    c.font = `${size}px ${P.game}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = size * 0.28;
    c.strokeStyle = rgba(P.outline, fade);
    c.strokeText(p.label, p.x, ty);
    c.fillStyle = rgba(P.btnGold, fade);
    c.fillText(p.label, p.x, ty);
  }

  /** Dust, leaves and a glint where an obstacle was cleared; a party where a build finished. */
  function drawPuffs(c) {
    const now = performance.now();
    for (let i = puffs.length - 1; i >= 0; i -= 1) {
      const p = puffs[i];
      if (p.party) {
        const kk = (now - p.t0) / 1800;
        if (kk >= 1) { puffs.splice(i, 1); continue; }
        drawParty(c, p, kk);
        continue;
      }
      const k = (now - p.t0) / 900;
      if (k >= 1) { puffs.splice(i, 1); continue; }
      const fade = 1 - k;
      for (let j = 0; j < 7; j += 1) {
        const a = (j / 7) * Math.PI * 2 + p.seed;
        const r = 10 + k * 34;
        const x = p.x + Math.cos(a) * r;
        const y = p.y + Math.sin(a) * r * 0.5 - k * 10;
        c.beginPath(); c.ellipse(x, y, 9 + k * 10, 6 + k * 6, 0, 0, Math.PI * 2);
        c.fillStyle = rgba(P.dirtLight, 0.45 * fade); c.fill();
      }
      for (let j = 0; j < 6; j += 1) {
        const a = (j / 6) * Math.PI * 2 + p.seed * 2;
        const x = p.x + Math.cos(a) * (8 + k * 46);
        const y = p.y - 20 + Math.sin(a) * 14 - Math.sin(k * Math.PI) * 26 + k * 30;
        c.save(); c.translate(x, y); c.rotate(k * 9 + j);
        c.fillStyle = rgba(j % 2 ? P.leaf : p.rock ? P.stone : P.leafLight, fade);
        c.fillRect(-2.5, -1.4, 5, 2.8);
        c.restore();
      }
      if (k < 0.5) {
        c.beginPath(); c.arc(p.x, p.y - 12, 4 + k * 30, 0, Math.PI * 2);
        c.strokeStyle = rgba(P.btnGold, 0.8 * (1 - k * 2)); c.lineWidth = 2; c.stroke();
      }
    }
  }

  /** The selection box, in screen pixels (dpr transform). */
  function drawBox(c, P) {
    const x = Math.min(box.x0, box.x1);
    const y = Math.min(box.y0, box.y1);
    const w = Math.abs(box.x1 - box.x0);
    const h = Math.abs(box.y1 - box.y0);
    c.fillStyle = rgba(P.btnGold, 0.16);
    c.fillRect(x, y, w, h);
    c.setLineDash([7, 5]);
    c.lineWidth = 2;
    c.strokeStyle = rgba(P.btnGold, 0.95);
    c.strokeRect(x + 0.5, y + 0.5, w, h);
    c.setLineDash([]);
  }

  function start() {
    if (running) return;
    running = true;
    lastFrame = 0;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }
  // Suspended: another scene (a raid) is on top, so this one draws nothing.
  let suspended = false;
  const onVisibility = () => (document.visibilityState === 'visible' && !suspended ? start() : stop());
  document.addEventListener('visibilitychange', onVisibility);
  // Leaving the page: give the canvas's memory back (Safari may keep the page
  // in its back-forward cache), and take it again if the page comes back.
  const onHide = () => { stop(); stopThree(); canvas.width = 0; canvas.height = 0; };
  const onShow = (e) => {
    if (!e.persisted || suspended) return;
    canvas.width = Math.round(css.w * css.dpr);
    canvas.height = Math.round(css.h * css.dpr);
    startThree();
    start();
  };
  let destroyed = false;
  addEventListener('pagehide', onHide);
  addEventListener('pageshow', onShow);
  // High/Low graphics changed: a new canvas size (and sprite budget).
  const onGraphics = () => {
    resize();
    // High/Low changes the 3D renderer itself (shadows, resolution): build it again
    if (three) { stopThree(); startThree(); }
  };
  addEventListener('kindlekeep:graphics', onGraphics);

  /* --- input --- */

  const pointers = new Map();
  // { kind: 'pan' | 'pinch' | 'items' | 'paint' | 'box' | 'pending-move' | 'pending-group' | 'toggle' | 'external', ... }
  let gesture = null;
  let history = [];
  let pressTimer = 0;

  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    const k = r.width / css.w || 1;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  };
  const fromClient = (clientX, clientY) => local({ clientX, clientY });
  const tileAt = (w) => ({ x: Math.floor(w.x / TILE), y: Math.floor(w.y / (TILE * TILT)) });
  const changed = () => hooks.onEdit?.(edit);
  const own = () => data.mode === 'own' && !hooks.locked?.();

  /** A new ghost of `type` whose footprint is centred on tile (tx, ty). */
  function newItem(type, tx, ty) {
    const d = def(type);
    const x = Math.max(0, Math.min(GRID - d.width, Math.round(tx - (d.width - 1) / 2)));
    const y = Math.max(0, Math.min(GRID - d.height, Math.round(ty - (d.height - 1) / 2)));
    return { id: null, type, x, y, valid: false, fromX: x, fromY: y };
  }

  /** Starts dragging some ghosts: each keeps its offset from the finger. */
  function grabItems(list, p, kind = 'items', lift = null) {
    const w = toWorld(p.x, p.y);
    const anchor = list[0];
    const d = def(anchor.type);
    const grab = lift
      ? { x: d.width / 2, y: d.height / 2 + lift }
      : { x: w.x / TILE - anchor.x, y: w.y / (TILE * TILT) - anchor.y };
    return { kind, items: list, anchor, grab, start: { ...p, time: performance.now() }, last: p, moved: false };
  }

  /** Moves the dragged ghosts so the anchor sits under the finger, all inside the plot. */
  function dragItems(g, p) {
    const w = toWorld(p.x, p.y);
    let dx = Math.round(w.x / TILE - g.grab.x) - g.anchor.x;
    let dy = Math.round(w.y / (TILE * TILT) - g.grab.y) - g.anchor.y;
    for (const it of g.items) {
      const d = def(it.type);
      dx = Math.max(dx, -it.x);
      dy = Math.max(dy, -it.y);
      dx = Math.min(dx, GRID - d.width - it.x);
      dy = Math.min(dy, GRID - d.height - it.y);
    }
    if (!dx && !dy) return;
    for (const it of g.items) { it.x += dx; it.y += dy; }
    validate();
    changed();
  }

  /** A line of walls drawn with a finger: every tile it passes gets one. */
  function paintTo(g, p) {
    const t = tileAt(toWorld(p.x, p.y));
    const max = hooks.maxItems?.(edit.type) ?? Infinity;
    let { x, y } = g.tile;
    let added = false;
    while ((x !== t.x || y !== t.y) && edit.items.length < max) {
      // one step at a time along the longer way, so the line never skips a tile
      if (Math.abs(t.x - x) >= Math.abs(t.y - y)) x += Math.sign(t.x - x); else y += Math.sign(t.y - y);
      if (x < 0 || y < 0 || x >= GRID || y >= GRID) break;
      if (edit.items.some((it) => it.x === x && it.y === y)) continue;
      const it = { id: null, type: edit.type, x, y, valid: false, fromX: x, fromY: y };
      if (!fits(edit.type, x, y, null, edit.items, it)) continue;   // round what's already there
      edit.items.push(it);
      added = true;
    }
    g.tile = t;
    if (added) { validate(); changed(); }
  }

  function boxIds() {
    const x0 = Math.min(box.x0, box.x1); const x1 = Math.max(box.x0, box.x1);
    const y0 = Math.min(box.y0, box.y1); const y1 = Math.max(box.y0, box.y1);
    const ids = [];
    for (const b of data.buildings) {
      const d = def(b.type);
      if (!d || !visible(b)) continue;
      const f = footprint(b, d);
      const sx = cam.ox + (f.x + f.w / 2) * cam.s;
      const sy = cam.oy + (f.y + f.d / 2) * cam.s;
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) ids.push(b.id);
    }
    return ids;
  }

  /** A drag that moves things, applied at a screen point (also after the map scrolled under it). */
  function applyDrag(g, p) {
    g.last = p;
    if (g.kind === 'items' || g.kind === 'external') dragItems(g, p);
    else if (g.kind === 'paint') paintTo(g, p);
    else if (g.kind === 'box') { box.x1 = p.x; box.y1 = p.y; }
  }

  /**
   * Near the screen's edge, a drag scrolls the map that way, faster the
   * closer it gets, and whatever is being dragged stays under the finger.
   */
  function edgeScroll(dt) {
    const g = gesture;
    if (!g || !g.last || !['items', 'paint', 'box', 'external'].includes(g.kind)) return;
    const p = g.last;
    const bottom = css.h - (hooks.editInset?.() ?? 0);
    const push = (d) => (d < EDGE ? (1 - Math.max(0, d) / EDGE) : 0);
    const vx = push(p.x) - push(css.w - p.x);
    const vy = push(p.y - (hooks.topInset?.() ?? 0)) - push(bottom - p.y);
    if (!vx && !vy) return;
    const ox = cam.ox;
    const oy = cam.oy;
    cam.ox += vx * EDGE_SPEED * dt;
    cam.oy += vy * EDGE_SPEED * dt;
    clampCam();
    if (cam.ox === ox && cam.oy === oy) return;
    if (g.kind === 'box') { box.x0 += cam.ox - ox; box.y0 += cam.oy - oy; }
    lastInput = performance.now();
    applyDrag(g, p);
  }

  function cancelPress() { clearTimeout(pressTimer); pressTimer = 0; }

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    lastInput = performance.now();
    cam.vx = cam.vy = 0;
    cam.glide = null;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* released already */ }
    const p = { ...local(e), type: e.pointerType };
    pointers.set(e.pointerId, p);

    // Two fingers: always the map, never the building under them.
    if (pointers.size === 2) {
      cancelPress();
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (gesture?.kind === 'box') box = null;
      gesture = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: cam.s, world: toWorld(mid.x, mid.y), mid0: mid, ox: cam.ox, oy: cam.oy };
      userCamera();
      return;
    }
    if (pointers.size > 2) return;

    const w = toWorld(p.x, p.y);
    const start = { ...p, time: performance.now() };
    history = [{ ...p, time: start.time }];

    if (edit) {
      const it = itemAt(w);
      if (it) {
        // From a wall that stands clear, a drag draws a line; one on a taken spot is dragged clear first.
        if (edit.paint && it.valid) { gesture = { kind: 'paint', tile: { x: it.x, y: it.y }, start, last: p, moved: false, on: it }; return; }
        const list = edit.kind === 'move' ? edit.items : [it];
        gesture = { ...grabItems([it, ...list.filter((x) => x !== it)], p), start, on: it };
        return;
      }
      gesture = { kind: 'pan', start, ox: cam.ox, oy: cam.oy, moved: false };
      return;
    }

    const target = data.mode === 'attack' ? null : hit(w);
    if (selectMode && own()) {
      if (target && selection.has(target.id)) gesture = { kind: 'pending-group', start, target, moved: false };
      else if (target) gesture = { kind: 'toggle', start, target, ox: cam.ox, oy: cam.oy, moved: false };
      else { box = { x0: p.x, y0: p.y, x1: p.x, y1: p.y }; gesture = { kind: 'box', start, last: p, moved: false }; }
      return;
    }
    if (own() && target && (target.id === selectedId || moveMode)) {
      gesture = { kind: 'pending-move', start, target, moved: false };
      return;
    }
    gesture = { kind: 'pan', start, ox: cam.ox, oy: cam.oy, moved: false };
    // A long press: select mode, starting with what's under the finger.
    if (own() && hooks.canSelect?.()) {
      const g = gesture;
      cancelPress();
      pressTimer = setTimeout(() => {
        pressTimer = 0;
        if (gesture !== g || g.moved || pointers.size !== 1) return;
        hooks.onLongPress?.(target);
        if (!selectMode) return;
        if (target) gesture = { kind: 'pending-group', start, target, moved: false, fromPress: true };
        else { box = { x0: start.x, y0: start.y, x1: start.x, y1: start.y }; gesture = { kind: 'box', start, last: start, moved: false }; }
      }, LONG_PRESS);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    // Only the kind of pointer that started this gesture may move it: a stray
    // mouse event sharing the id must not yank a building across the plot.
    if (!pointers.has(e.pointerId) || pointers.get(e.pointerId).type !== e.pointerType) return;
    lastInput = performance.now();
    const p = { ...local(e), type: e.pointerType };
    pointers.set(e.pointerId, p);
    if (!gesture) return;

    if (gesture.kind === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      cam.s = Math.min(cam.max, Math.max(cam.min, gesture.s0 * (Math.hypot(a.x - b.x, a.y - b.y) / gesture.d0)));
      cam.ox = mid.x - gesture.world.x * cam.s;
      cam.oy = mid.y - gesture.world.y * cam.s;
      clampCam();
      return;
    }

    const dx = p.x - gesture.start.x;
    const dy = p.y - gesture.start.y;
    const far = Math.hypot(dx, dy) > TAP_SLOP;
    if (far) cancelPress();
    history.push({ ...p, time: performance.now() });
    if (history.length > 6) history.shift();

    if (gesture.kind === 'toggle' && far) gesture = { kind: 'pan', start: gesture.start, ox: gesture.ox, oy: gesture.oy, moved: true };
    if (gesture.kind === 'pan') {
      if (far && !gesture.moved) userCamera();
      if (far) gesture.moved = true;
      if (gesture.moved) {
        cam.ox = gesture.ox + dx;
        cam.oy = gesture.oy + dy;
        clampCam();
      }
      return;
    }
    if ((gesture.kind === 'pending-move' || gesture.kind === 'pending-group') && far) {
      // The building lifts off as a ghost (a whole selection, if it's part of one).
      const ids = gesture.kind === 'pending-group' ? [...selection] : [gesture.target.id];
      const first = gesture.target.id;
      beginMove([first, ...ids.filter((id) => id !== first)]);
      gesture = { ...grabItems(edit.items, gesture.start), moved: true };
    }
    if (far) gesture.moved = true;
    if (gesture.moved) applyDrag(gesture, p);
  });

  function release(e, cancelled = false) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    lastInput = performance.now();
    cancelPress();
    if (!gesture) return;

    if (gesture.kind === 'pinch') {
      zoomSettled();
      // One finger left: carry on panning from where it is, without a jump.
      if (pointers.size === 1) {
        const p = [...pointers.values()][0];
        gesture = { kind: 'pan', start: { ...p, time: performance.now() }, ox: cam.ox, oy: cam.oy, moved: true };
      } else gesture = null;
      return;
    }
    if (pointers.size) return;

    const g = gesture;
    gesture = null;
    if (g.kind === 'box') {
      const ids = cancelled || !g.moved ? [] : boxIds();
      box = null;
      if (ids.length) hooks.onBox?.(ids);
      return;
    }
    if (cancelled) return;
    const p = local(e);

    if (g.kind === 'pan' && g.moved) {
      // Momentum: carry the finger's last speed into a short glide.
      const first = history[0];
      const last = history[history.length - 1];
      const span = Math.max(16, last.time - first.time);
      if (performance.now() - last.time < 80) {
        cam.vx = (last.x - first.x) / span;
        cam.vy = (last.y - first.y) / span;
      }
      return;
    }
    if (g.moved) return;   // a drag of ghosts or a line of walls: the page confirms
    const w = toWorld(p.x, p.y);

    // Taps.
    if (edit) {
      if (g.on) {
        // a tap on a copy takes it away again
        if (edit.multi && edit.items.length > 1) { edit.items.splice(edit.items.indexOf(g.on), 1); validate(); changed(); }
        return;
      }
      if (edit.kind !== 'place') return;
      const t = tileAt(w);
      if (t.x < 0 || t.y < 0 || t.x >= GRID || t.y >= GRID) return;
      if (edit.multi) {
        if (edit.items.length >= (hooks.maxItems?.(edit.type) ?? Infinity)) { hooks.onEditFull?.(); return; }
        const it = newItem(edit.type, t.x, t.y);
        if (!fits(it.type, it.x, it.y, null, edit.items, it)) { hooks.onEditBlocked?.(); return; }
        edit.items.push(it);
      } else {
        const it = newItem(edit.type, t.x, t.y);
        edit.items[0].x = it.x;
        edit.items[0].y = it.y;
      }
      validate();
      changed();
      return;
    }
    if (g.kind === 'toggle' || (g.kind === 'pending-group' && !g.fromPress)) { hooks.onSelectToggle?.(g.target); return; }
    if (g.kind === 'pending-group') return;
    if (selectMode) return;
    // Move mode: a tap lifts the building, ready to drag.
    if (moveMode && g.kind === 'pending-move') { beginMove([g.target.id]); return; }
    const mine = data.mode === 'own' ? bubbleAt(w) : null;
    if (mine) { hooks.onCollect?.(mine, { x: e.clientX, y: e.clientY }); return; }
    const tapNow = performance.now();
    const second = tapNow - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 34;
    lastTap = second ? { t: 0, x: 0, y: 0 } : { t: tapNow, x: p.x, y: p.y };
    if (second && !hit(w) && hooks.canDoubleTap?.() !== false) {
      // a double tap on open ground: in close there; another: back out to the fitted view
      userCamera();
      const fitted = cam.fitS || cam.s;
      if (cam.s < fitted * 1.7) flyTo(w.x, w.y, Math.max(cam.s * 2.2, fitted * 2), 420, zoomSettled);
      else flyTo(w.x, w.y, fitted, 420, zoomSettled);
      return;
    }
    if (data.mode !== 'attack' && life?.tap(w.x, w.y)) {
      // a tapped cat: the camera flies in on it for a moment, then back to where it was
      const f = life.tapFocus?.();
      if (f) lookCloser(f);
      return;
    }
    const b = hit(w);
    if (!b && data.mode !== 'attack') {
      const o = obstacleAt(w);
      if (o) { hooks.onObstacle?.(o, { x: e.clientX, y: e.clientY }); return; }
    }
    hooks.onTap?.(b, { x: Math.floor(w.x / TILE), y: Math.floor(w.y / (TILE * TILT)) }, { x: w.x / TILE, y: w.y / (TILE * TILT) });
  }
  canvas.addEventListener('pointerup', (e) => release(e));
  canvas.addEventListener('pointercancel', (e) => release(e, true));
  canvas.addEventListener('lostpointercapture', (e) => { if (pointers.has(e.pointerId)) release(e, true); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  /** Ghosts for the buildings with these ids, where they stand now. */
  function beginMove(ids) {
    const items = [];
    for (const id of ids) {
      const b = data.buildings.find((x) => x.id === id);
      if (b && def(b.type)) items.push({ id: b.id, type: b.type, x: b.x, y: b.y, valid: true, fromX: b.x, fromY: b.y });
    }
    if (!items.length) return null;
    edit = { kind: 'move', type: null, multi: items.length > 1, paint: false, items };
    selectedId = null;
    validate();
    changed();
    return edit;
  }

  /** The first clear spot for a building, spiralling out from a tile. */
  function clearSpotNear(type, cx, cy, others = null) {
    const d = def(type);
    for (let r = 0; r < GRID * 2; r += 1) {
      for (let dy = -r; dy <= r; dy += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (fits(type, cx + dx, cy + dy, null, others)) return { x: cx + dx, y: cy + dy };
        }
      }
    }
    return { x: Math.max(0, Math.min(GRID - d.width, cx)), y: Math.max(0, Math.min(GRID - d.height, cy)) };
  }

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    lastInput = performance.now();
    const p = local(e);
    userCamera();
    if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) { zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); zoomSettled(); }
    else { cam.ox -= e.deltaX; clampCam(); }
  }, { passive: false });

  canvas.addEventListener('keydown', (e) => {
    lastInput = performance.now();
    const step = 40;
    const keys = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (keys[e.key] || ['+', '=', '-', '_'].includes(e.key)) userCamera();
    if (['+', '=', '-', '_'].includes(e.key)) zoomSettled();
    if (keys[e.key]) {
      cam.ox += keys[e.key][0];
      cam.oy += keys[e.key][1];
      clampCam();
      e.preventDefault();
    } else if (e.key === '+' || e.key === '=') { zoomAt(css.w / 2, css.h / 2, 1.2); e.preventDefault(); }
    else if (e.key === '-' || e.key === '_') { zoomAt(css.w / 2, css.h / 2, 1 / 1.2); e.preventDefault(); }
  });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  start();
  startThree();

  /* --- API --- */

  return {
    setData(next) {
      Object.assign(data, next);
      if (selectedId && !data.buildings.some((b) => b.id === selectedId)) selectedId = null;
    },
    get data() { return data; },
    setPalette(next) { P = next ?? readKeepPalette(); clearSprites(); },
    select(id) { selectedId = id; lastInput = performance.now(); },
    get selectedId() { return selectedId; },
    get edit() { return edit; },
    fits,

    /**
     * New ghosts of a type. multi: tap to add copies until confirmed;
     * paint: drag from a wall to draw a line of them. The first one goes on
     * the clear spot nearest the middle of the screen, or under a finger
     * that dragged a card in from the build bar (`at`, client pixels).
     */
    beginPlace(type, { multi = false, paint = false, at = null } = {}) {
      const d = def(type);
      if (!d) return null;
      cancelPress();
      box = null;
      selectedId = null;
      const p = at ? fromClient(at.x, at.y) : { x: css.w / 2, y: css.h / 2 };
      const w = toWorld(p.x, p.y);
      const tx = Math.round(w.x / TILE - d.width / 2);
      const ty = Math.round(w.y / (TILE * TILT) - d.height / 2 - (at ? 1.2 : 0));
      const spot = at ? { x: Math.max(0, Math.min(GRID - d.width, tx)), y: Math.max(0, Math.min(GRID - d.height, ty)) } : clearSpotNear(type, tx, ty);
      edit = { kind: 'place', type, multi, paint, items: [{ id: null, type, x: spot.x, y: spot.y, valid: false, fromX: spot.x, fromY: spot.y }] };
      validate();
      if (at) {
        // the card's finger keeps dragging it, a little below the building so it stays in sight
        gesture = { ...grabItems(edit.items, p, 'external', 1.2), moved: true };
      }
      lastInput = performance.now();
      changed();
      return edit;
    },
    /** A card being dragged in from the build bar (client pixels), then let go. */
    dragTo(clientX, clientY) {
      if (gesture?.kind !== 'external') return;
      lastInput = performance.now();
      applyDrag(gesture, fromClient(clientX, clientY));
    },
    dragEnd() { if (gesture?.kind === 'external') gesture = null; },
    /** Ghosts for these buildings, to be moved together. */
    beginMove(ids) { return beginMove(ids); },
    endEdit() {
      edit = null;
      if (gesture && ['items', 'paint', 'external'].includes(gesture.kind)) gesture = null;
      lastInput = performance.now();
    },
    /** Selected buildings (a Set of ids): a glowing ring round each. */
    setSelection(ids) { selection = new Set(ids); lastInput = performance.now(); },
    get selection() { return selection; },
    /** Select mode: a drag draws a box, a tap adds or removes. */
    setSelectMode(on) { selectMode = Boolean(on); if (!on) box = null; lastInput = performance.now(); },
    /** Move mode: any building lifts off with a tap or a drag. */
    setMoveMode(on) { moveMode = Boolean(on); lastInput = performance.now(); },
    /** Every defence's range at once. */
    setRanges(on) { rangesAll = Boolean(on); lastInput = performance.now(); },

    /**
     * Glides the camera only if a building would otherwise be hidden: off
     * screen, or under the bottom sheet. A building already in view stays
     * exactly under the finger that just tapped it, ready to be dragged.
     */
    reveal(id) {
      const b = data.buildings.find((x) => x.id === id);
      if (!b) return;
      const f = footprint(b, def(b.type));
      const sx = cam.ox + (f.x + f.w / 2) * cam.s;
      const sy = cam.oy + (f.y + f.d / 2) * cam.s;
      const covered = css.h - (hooks.bottomInset?.() ?? 0);
      const from = { x: cam.ox, y: cam.oy };
      if (sx < 24 || sx > css.w - 24) cam.ox += css.w / 2 - sx;
      if (sy < 24 || sy > covered - 12) cam.oy += covered / 2 - sy;
      clampCam();
      const to = { x: cam.ox, y: cam.oy };
      if (to.x === from.x && to.y === from.y) return;
      cam.ox = from.x;
      cam.oy = from.y;
      cam.glide = { from, to, start: performance.now(), duration: 320 };
      lastInput = performance.now();
    },
    fit() { fit(); },
    /** A cleared obstacle's dust cloud. */
    puff(o) {
      if (puffs.length > 6) puffs.shift();
      puffs.push({ x: (o.x + OB / 2) * TILE, y: (o.y + OB * 0.7) * TILE * TILT, t0: performance.now(), seed: (o.x * 7 + o.y) % 6, rock: /rock|boulder/.test(o.kind) });
      lastInput = performance.now();
    },
    /** A build that just finished: dust, confetti, sparkles and "Level N!" over it. */
    celebrate(b, level) {
      const d = def(b.type);
      if (!d) return;
      const f = footprint(b, d);
      if (puffs.length > 6) puffs.shift();
      puffs.push({
        party: true, t0: performance.now(), seed: (b.x * 7 + b.y) % 6, label: level > 1 ? `Level ${level}!` : 'Built!',
        x: f.x + f.w / 2, foot: f.y + f.d - 2, top: f.y - heightOf(b.type, level) + 8,
      });
      lastInput = performance.now();
    },
    /**
     * Eases the camera toward a tile (fractional) and a zoom, a share k of
     * the way: a replay's cinematic camera calls it every frame. zoom is a
     * multiple of the raid's fitted zoom.
     */
    ease(tx, ty, zoom, k) {
      cam.glide = null;
      cam.fly = null;
      cam.vx = cam.vy = 0;
      const want = Math.min(cam.max, Math.max(cam.min, (cam.fitS ?? cam.s) * zoom));
      cam.s += (want - cam.s) * k;
      cam.ox += (css.w / 2 - tx * TILE * cam.s - cam.ox) * k;
      cam.oy += (css.h / 2 - ty * TILE * TILT * cam.s - cam.oy) * k;
      clampCam();
    },
    /** Flies the camera to a tile (fractional) at zoom s (the scene's scale), eased; then() when it's there. */
    flyTo(tx, ty, s, ms = 650, then = null) { flyTo(tx * TILE, ty * TILE * TILT, s ?? cam.s, ms, then); },
    get flying() { return Boolean(cam.fly); },
    /** The zoom as a share of the fitted one, and setting it (a remembered zoom, kept centred). */
    get zoomRatio() { return cam.s / (cam.fitS || cam.s); },
    setZoomRatio(r) {
      if (!Number.isFinite(r) || r <= 0) return;
      const c = toWorld(css.w / 2, css.h / 2);
      cam.s = Math.min(cam.max, Math.max(cam.min, (cam.fitS || cam.s) * r));
      cam.ox = css.w / 2 - c.x * cam.s;
      cam.oy = css.h / 2 - c.y * cam.s;
      clampCam();
    },
    /** For tests (?debug=1): a zoom past the usual limit, for close-ups. */
    zoomTo(s) { cam.max = Math.max(cam.max, s); cam.s = s; clampCam(); },
    /** Centres the camera on a tile (fractional), at the zoom it has now. */
    lookAt(tx, ty) {
      cam.glide = null;
      cam.fly = null;
      cam.vx = cam.vy = 0;
      cam.ox = css.w / 2 - tx * TILE * cam.s;
      cam.oy = css.h / 2 - ty * TILE * TILT * cam.s;
      clampCam();
      lastInput = performance.now();
    },
    /**
     * Something full screen is on top (a battle, the world map, a raid):
     * stop, and give the canvas and the sprites back, since on a phone the
     * page can't hold both. Resuming repaints lazily.
     */
    suspend(on) {
      if (on === suspended) return;
      suspended = on;
      if (on) {
        stop();
        stopThree();
        canvas.width = 0;
        canvas.height = 0;
        clearSprites();
      } else {
        resize();
        startThree();
        start();
      }
    },
    /** A shake of the camera, in world pixels; it settles by itself. */
    shake(amount) { shake = Math.max(shake, amount); },
    /** Plot tiles (fractional) under a point on screen, or null off the canvas. */
    toTile(clientX, clientY) {
      const r = canvas.getBoundingClientRect();
      if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null;
      const k = r.width / css.w || 1;
      const w = toWorld((clientX - r.left) / k, (clientY - r.top) / k);
      return { x: w.x / TILE, y: w.y / (TILE * TILT) };
    },
    get camera() { return { ...cam, w: css.w, h: css.h }; },
    resize,
    destroy() {
      stop();
      destroyed = true;
      stopThree();
      glCanvas?.remove();
      clearInterval(loaderTimer);
      loader?.remove();
      removeEventListener('kindlekeep:graphics', onGraphics);
      canvas.width = 0;
      canvas.height = 0;
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      removeEventListener('pagehide', onHide);
      removeEventListener('pageshow', onShow);
    },
  };
}
