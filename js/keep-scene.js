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
 *   drag a selected building, or the one being placed: move it, tile by tile,
 *   with its footprint green where it fits and red where it doesn't
 *   wheel / trackpad: zoom around the pointer; arrows pan, + and − zoom
 */

import { TILE, TILT, readKeepPalette } from './keep-art.js?v=60';
import {
  drawBuilding, drawBuildingOverlay, drawRubble, footprint, heightOf, lightsOf, smokeOf,
} from './keep-art-buildings.js?v=60';
import {
  WORLD_PX, drawGround, drawWater, treesInView, drawTree, villagers, drawCritters, drawSmoke, drawFireflies,
  drawFog, daylight, drawDaylight, drawGlows, drawHaze,
} from './keep-world.js?v=60';
import { beginFrame, bucketFor, clearSprites, canvasScale, fitScale, graphics } from './keep-paint.js?v=60';
import { villageClock } from './keep-life.js?v=60';
import {
  GRID, HIDDEN_FROM_SCOUTS, levelNow, isBuilding, buildProgress, secondsLeft, formatDuration, mineStock,
} from './keep-data.js?v=60';

const PLOT_W = GRID * TILE;
const PLOT_D = GRID * TILE * TILT;
const TAP_SLOP = 8;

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
  };
  let selectedId = null;
  let ghost = null;          // { type, x, y, valid, id? } — a building being placed or moved
  const cam = { s: 1, ox: 0, oy: 0, min: 0.5, max: 3, fitted: false, vx: 0, vy: 0, glide: null };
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

  /** Same rule as the server's game__fits. */
  function fits(type, x, y, ignoreId = null) {
    const d = def(type);
    if (!d) return false;
    if (x < 0 || y < 0 || x + d.width > GRID || y + d.height > GRID) return false;
    return !data.buildings.some((b) => {
      if (b.id === ignoreId) return false;
      const o = def(b.type);
      return x < b.x + o.width && b.x < x + d.width && y < b.y + o.height && b.y < y + d.height;
    });
  }

  /**
   * The building under a world point. A building's own tiles win first —
   * the town hall stands tall enough to cover the tiles behind it, and a tap
   * on a mine's ground shouldn't select the hall in front. Only a tap on
   * nobody's tiles falls back to the drawn shapes (a roof, a tower top).
   */
  function hit(w) {
    const order = drawOrder().reverse().filter((b) => visible(b) && b.id !== ghost?.id);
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
    if (data.mode === 'attack') {
      // A raid needs the whole field in view: the plot and the drop band round it.
      const m = data.margin ?? 3;
      // On a phone the band's outer tiles sit just off screen (a pan away):
      // the plot and a tile either side fill the width, so troops read.
      const fw = Math.min(GRID + 2, GRID + 2 * m) * TILE;
      const fd = (GRID + 2 * m) * TILE * TILT;
      const s = Math.min(css.w / (fw + 8), (css.h - 10) / (fd + 70));
      cam.min = s * 0.9;
      cam.max = s * 3.5;
      cam.s = s;
      cam.ox = css.w / 2 - (PLOT_W / 2) * s;
      cam.oy = css.h / 2 - (PLOT_D / 2 - 26) * s;
      cam.fitted = true;
      return;
    }
    const whole = Math.min(css.w / (PLOT_W + 40), (css.h - 30) / (PLOT_D + 130));
    const phone = css.w < 600;
    const s = phone ? Math.min(whole * 1.8, css.w / (11 * TILE)) : whole;
    // The furthest out: the world still fills the screen.
    const W = WORLD_PX;
    cam.min = Math.max(whole * 0.7, css.w / (W.right - W.left), css.h / (W.bottom - W.top + 40));
    cam.max = Math.max(whole * 3.2, s * 1.8);
    cam.s = s;
    cam.ox = css.w / 2 - (PLOT_W / 2) * s;
    cam.oy = css.h / 2 - (PLOT_D / 2 - 18) * s;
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
    const idle = still() && now - lastInput > 2500 && !cam.vx && !cam.vy && !cam.glide && !hooks.busy?.();
    frameSkip = idle ? !frameSkip : false;
    if (frameSkip) return;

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
    draw(now / 1000);
  }

  function draw(t) {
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

    drawGround(c, P, v, bucket, { grid: Boolean(ghost) });
    drawWater(c, P, v, tt, bucket);
    life?.drawGround(c, P, tt, v);

    const walls = new Set(data.buildings
      .filter((b) => b.type === 'wall' && b.id !== ghost?.id && !(battle && battle.stateOf(b.id)?.destroyed))
      .map((b) => `${b.x},${b.y}`));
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
        t: tt + (life?.spin(b.id) ?? 0), level, building, stock, walls, flag: life?.flag() ?? data.flag,
        scale: cam.s, dpr: css.dpr, selected: b.id === selectedId,
      };
    };

    // Everything that stands up is drawn back to front: buildings, trees, villagers.
    const items = [];
    const glowPoints = [];
    const smokePoints = [];
    for (const b of data.buildings) {
      const d = def(b.type);
      if (!d || !visible(b) || b.id === ghost?.id) continue;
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
    for (const tr of treesInView(v, Boolean(battle))) items.push({ y: tr.y, draw: () => drawTree(c, P, tr, tt, bucket, calm) });
    if (life) life.collect(items, P, t, v, { calm, scale: cam.s, low: graphics() === 'low' });
    else if (!battle && !calm) items.push(...villagers(P, t, v));
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.draw(c);

    if (ghost) {
      const g = { ...data.buildings.find((b) => b.id === ghost.id), type: ghost.type, x: ghost.x, y: ghost.y };
      const o = ghost.id ? options(data.buildings.find((b) => b.id === ghost.id)) : { t: tt, level: 1, walls, scale: cam.s, dpr: css.dpr };
      drawBuilding(c, g, def(ghost.type), P, { ...o, selected: false, ghost: { valid: ghost.valid }, lift: 6 });
    }

    life?.drawAir(c, P, tt);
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
        if (!def(b.type) || !visible(b) || b.id === ghost?.id) continue;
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
    c.restore();
    hooks.afterDraw?.(c, { t, cam, view: v, P });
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
  const onHide = () => { stop(); canvas.width = 0; canvas.height = 0; };
  const onShow = (e) => {
    if (!e.persisted || suspended) return;
    canvas.width = Math.round(css.w * css.dpr);
    canvas.height = Math.round(css.h * css.dpr);
    start();
  };
  addEventListener('pagehide', onHide);
  addEventListener('pageshow', onShow);
  // High/Low graphics changed: a new canvas size (and sprite budget).
  const onGraphics = () => resize();
  addEventListener('kindlekeep:graphics', onGraphics);

  /* --- input --- */

  const pointers = new Map();
  let gesture = null;   // { kind: 'pan'|'move'|'ghost'|'pinch', ... }
  let history = [];

  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    const k = r.width / css.w || 1;
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  };

  function tileFor(w, grab) {
    return { x: Math.round(w.x / TILE - grab.x), y: Math.round(w.y / (TILE * TILT) - grab.y) };
  }

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    lastInput = performance.now();
    cam.vx = cam.vy = 0;
    cam.glide = null;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* released already */ }
    const p = { ...local(e), type: e.pointerType };
    pointers.set(e.pointerId, p);

    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      gesture = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: cam.s, world: toWorld(mid.x, mid.y), restore: gesture };
      return;
    }
    if (pointers.size > 2) return;

    const w = toWorld(p.x, p.y);
    const start = { ...p, time: performance.now() };
    history = [{ ...p, time: start.time }];

    if (ghost && !ghost.id) {
      const d = def(ghost.type);
      const inside = w.x >= ghost.x * TILE - 8 && w.x <= (ghost.x + d.width) * TILE + 8
        && w.y >= ghost.y * TILE * TILT - 40 && w.y <= (ghost.y + d.height) * TILE * TILT + 8;
      if (inside) {
        gesture = { kind: 'ghost', start, grab: { x: w.x / TILE - ghost.x, y: w.y / (TILE * TILT) - ghost.y }, moved: false };
        return;
      }
    }
    const target = hit(w);
    if (data.mode === 'own' && target && target.id === selectedId && !hooks.locked?.()) {
      gesture = {
        kind: 'pending-move', start, target,
        grab: { x: w.x / TILE - target.x, y: w.y / (TILE * TILT) - target.y }, moved: false,
      };
      return;
    }
    gesture = { kind: 'pan', start, ox: cam.ox, oy: cam.oy, moved: false };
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
    history.push({ ...p, time: performance.now() });
    if (history.length > 6) history.shift();

    if (gesture.kind === 'pan') {
      if (far) gesture.moved = true;
      if (gesture.moved) {
        cam.ox = gesture.ox + dx;
        cam.oy = gesture.oy + dy;
        clampCam();
      }
    } else if (gesture.kind === 'pending-move' && far) {
      const b = gesture.target;
      gesture = { ...gesture, kind: 'move', moved: true };
      ghost = { id: b.id, type: b.type, x: b.x, y: b.y, valid: true, from: { x: b.x, y: b.y } };
      hooks.onGhost?.(ghost);
    }
    if (gesture.kind === 'move' || gesture.kind === 'ghost') {
      if (far) gesture.moved = true;
      const t = tileFor(toWorld(p.x, p.y), gesture.grab);
      const d = def(ghost.type);
      t.x = Math.min(GRID - d.width, Math.max(0, t.x));
      t.y = Math.min(GRID - d.height, Math.max(0, t.y));
      if (t.x !== ghost.x || t.y !== ghost.y) {
        ghost.x = t.x;
        ghost.y = t.y;
        ghost.valid = fits(ghost.type, t.x, t.y, ghost.id ?? null);
        hooks.onGhost?.(ghost);
      }
    }
  });

  function release(e, cancelled = false) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    lastInput = performance.now();
    if (!gesture) return;

    if (gesture.kind === 'pinch') {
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
    if (cancelled) {
      if (g.kind === 'move') { ghost = null; hooks.onGhost?.(null); }
      return;
    }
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
    if (g.kind === 'move') {
      const b = data.buildings.find((x) => x.id === ghost.id);
      const moved = ghost.x !== ghost.from.x || ghost.y !== ghost.from.y;
      const result = { ...ghost };
      ghost = null;
      hooks.onGhost?.(null);
      if (b && moved) hooks.onMove?.(b, result.x, result.y, result.valid);
      return;
    }
    if (g.kind === 'ghost') {
      if (!g.moved) hooks.onGhostTap?.(ghost);
      return;
    }
    // A tap.
    if (!g.moved) {
      const w = toWorld(p.x, p.y);
      const mine = data.mode === 'own' ? bubbleAt(w) : null;
      if (mine) { hooks.onCollect?.(mine, { x: e.clientX, y: e.clientY }); return; }
      if (data.mode !== 'attack' && life?.tap(w.x, w.y)) return;
      const b = hit(w);
      hooks.onTap?.(b, { x: Math.floor(w.x / TILE), y: Math.floor(w.y / (TILE * TILT)) }, { x: w.x / TILE, y: w.y / (TILE * TILT) });
    }
  }
  canvas.addEventListener('pointerup', (e) => release(e));
  canvas.addEventListener('pointercancel', (e) => release(e, true));
  canvas.addEventListener('lostpointercapture', (e) => { if (pointers.has(e.pointerId)) release(e, true); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    lastInput = performance.now();
    const p = local(e);
    if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    else { cam.ox -= e.deltaX; clampCam(); }
  }, { passive: false });

  canvas.addEventListener('keydown', (e) => {
    lastInput = performance.now();
    const step = 40;
    const keys = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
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
    get ghost() { return ghost; },
    fits,

    /** Puts a new building on the plot at the first clear spot nearest the middle of the screen. */
    startPlacing(type) {
      const d = def(type);
      const centre = toWorld(css.w / 2, css.h / 2);
      const cx = Math.round(centre.x / TILE - d.width / 2);
      const cy = Math.round(centre.y / (TILE * TILT) - d.height / 2);
      let best = null;
      for (let r = 0; r < GRID * 2 && !best; r += 1) {
        for (let dy = -r; dy <= r && !best; dy += 1) {
          for (let dx = -r; dx <= r && !best; dx += 1) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const x = cx + dx;
            const y = cy + dy;
            if (fits(type, x, y)) best = { x, y };
          }
        }
      }
      const spot = best ?? { x: Math.max(0, Math.min(GRID - d.width, cx)), y: Math.max(0, Math.min(GRID - d.height, cy)) };
      ghost = { type, x: spot.x, y: spot.y, valid: Boolean(best) };
      selectedId = null;
      lastInput = performance.now();
      return ghost;
    },
    clearGhost() { ghost = null; },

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
        canvas.width = 0;
        canvas.height = 0;
        clearSprites();
      } else {
        resize();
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
