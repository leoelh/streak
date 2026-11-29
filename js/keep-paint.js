/**
 * Kindlekeep's paint box: the primitives every drawing is made of, and the
 * caches that keep a painted world at 60fps on a phone.
 *
 * The look is painterly cartoon: every shape is filled with a gradient lit
 * from the top-left, then outlined in --keep-outline (a warm aubergine, not
 * black). Textures (grass strokes, brick, planks) are drawn once into
 * sprites and reused, because drawing them every frame is what would cost.
 *
 * The sprite cache is zoom-aware. A sprite is rendered for a "bucket" of
 * device pixels per world pixel (half-octave steps), so it stays sharp at
 * the current zoom and devicePixelRatio. When the zoom crosses into a new
 * bucket, sprites re-render a few at a time (a per-frame time budget), and
 * until each is ready its nearest older version is drawn scaled. That keeps
 * a pinch smooth instead of stalling for one big re-render.
 *
 * Shared, imports nothing.
 */

export const TAU = Math.PI * 2;

/* ---------------------------------------------------------------- colour -- */

export const rgba = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
export const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
/** Darker toward the outline colour (amount > 0) or lighter toward white (< 0). */
export const shade = (P, c, amount) => (amount >= 0 ? mix(c, P.outline ?? P.ink, amount) : mix(c, P.white, -amount));

/* ---------------------------------------------------------------- random -- */

/** A small seeded generator: drawings that must look the same every frame. */
export function seeded(seed) {
  let s = (Math.floor(seed) % 2147483647) || 1;
  if (s < 0) s += 2147483646;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

/** A stable 0–1 value for a point, for scatter that never flickers. */
export function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/* ---------------------------------------------------------------- shapes -- */

export function rrect(c, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rad, y);
  c.arcTo(x + w, y, x + w, y + h, rad);
  c.arcTo(x + w, y + h, x, y + h, rad);
  c.arcTo(x, y + h, x, y, rad);
  c.arcTo(x, y, x + w, y, rad);
  c.closePath();
}

export function circle(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, Math.max(0.1, r), 0, TAU);
  c.fill();
}

export function ellipse(c, x, y, rx, ry, color, rot = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, TAU);
  c.fill();
}

export function poly(c, points, color) {
  c.fillStyle = color;
  pathOf(c, points);
  c.fill();
}

export function pathOf(c, points) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}

export function line(c, x1, y1, x2, y2, color, width, cap = 'round') {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = cap;
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
}

/** Fills the current path, then outlines it. The whole look rests on this. */
export function paint(c, fill, P, lw = 1.4, alpha = 1) {
  c.fillStyle = fill;
  c.fill();
  if (lw > 0) {
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.lineWidth = lw;
    c.strokeStyle = rgba(P.outline, alpha);
    c.stroke();
  }
}

/** A vertical gradient. */
export function vgrad(c, y0, y1, stops) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  return g;
}

/** A horizontal gradient: light on the left, where the sun is. */
export function hgrad(c, x0, x1, stops) {
  const g = c.createLinearGradient(x0, 0, x1, 0);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  return g;
}

/** Lit from the top-left: a diagonal gradient across a box. */
export function litGrad(c, x, y, w, h, base, P, { light = 0.28, dark = 0.22 } = {}) {
  const g = c.createLinearGradient(x, y, x + w * 0.7, y + h);
  g.addColorStop(0, rgba(shade(P, base, -light)));
  g.addColorStop(0.55, rgba(base));
  g.addColorStop(1, rgba(shade(P, base, dark)));
  return g;
}

/* -------------------------------------------------------------- textures -- */

const textureCache = new Map();

/**
 * A tile of brush strokes, light and dark, for overlaying on a fill: it is
 * what makes grass, stone and wood read as painted rather than flat.
 * kind: 'grass' | 'stone' | 'wood' | 'speck'
 */
export function brushTile(kind, P) {
  const key = `${kind}:${P.outline.join(',')}`;
  if (textureCache.has(key)) return textureCache.get(key);
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size * 2;
  canvas.height = size * 2;
  const c = canvas.getContext('2d');
  c.scale(2, 2);
  const rnd = seeded(kind.length * 977 + 13);
  c.lineCap = 'round';
  if (kind === 'grass') {
    for (let i = 0; i < 150; i += 1) {
      const x = rnd() * size;
      const y = rnd() * size;
      const len = 2 + rnd() * 4;
      const lean = (rnd() - 0.5) * 2;
      const lightStroke = rnd() < 0.5;
      c.strokeStyle = lightStroke ? `rgba(255,255,255,${0.08 + rnd() * 0.1})` : `rgba(0,0,0,${0.05 + rnd() * 0.07})`;
      c.lineWidth = 0.8 + rnd() * 0.9;
      // Draw at every wrap so the tile repeats without a seam.
      for (const ox of [0, -size, size]) {
        for (const oy of [0, -size, size]) {
          c.beginPath();
          c.moveTo(x + ox, y + oy);
          c.lineTo(x + ox + lean, y + oy - len);
          c.stroke();
        }
      }
    }
  } else if (kind === 'stone' || kind === 'speck') {
    for (let i = 0; i < (kind === 'stone' ? 90 : 60); i += 1) {
      const x = rnd() * size;
      const y = rnd() * size;
      const r = 0.6 + rnd() * (kind === 'stone' ? 1.8 : 1);
      c.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${0.07 + rnd() * 0.1})` : `rgba(0,0,0,${0.06 + rnd() * 0.08})`;
      for (const ox of [0, -size, size]) {
        for (const oy of [0, -size, size]) {
          c.beginPath();
          c.ellipse(x + ox, y + oy, r * 1.4, r, rnd() * 3, 0, TAU);
          c.fill();
        }
      }
    }
  } else if (kind === 'wood') {
    for (let i = 0; i < 40; i += 1) {
      const y = rnd() * size;
      const x = rnd() * size;
      c.strokeStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.1)';
      c.lineWidth = 0.6 + rnd() * 0.6;
      for (const ox of [0, -size, size]) {
        for (const oy of [0, -size, size]) {
          c.beginPath();
          c.moveTo(x + ox, y + oy);
          c.quadraticCurveTo(x + ox + 6, y + oy + (rnd() - 0.5) * 2, x + ox + 12 + rnd() * 10, y + oy);
          c.stroke();
        }
      }
    }
  }
  textureCache.set(key, canvas);
  return canvas;
}

/** Overlays a brush texture on the current path (clipped to it). */
// One pattern per texture and scale, made once: WebKit gives every
// CanvasPattern its own native copy of the tile, which its garbage collector
// can't see, so a pattern per fill piled up memory on iPhones.
const patternCache = new Map();
function patternFor(c, kind, P, scale) {
  const key = `${kind}:${P.outline.join(',')}:${scale}`;
  let pattern = patternCache.get(key);
  if (!pattern) {
    pattern = c.createPattern(brushTile(kind, P), 'repeat');
    if (!pattern) return null;
    if (pattern.setTransform && typeof DOMMatrix !== 'undefined') pattern.setTransform(new DOMMatrix([scale, 0, 0, scale, 0, 0]));
    patternCache.set(key, pattern);
  }
  return pattern;
}

export function texture(c, kind, P, alpha = 1, scale = 0.5) {
  const pattern = patternFor(c, kind, P, scale);
  if (!pattern) return;
  c.save();
  c.clip();
  c.globalAlpha *= alpha;
  c.fillStyle = pattern;
  c.fillRect(-4000, -4000, 8000, 8000);
  c.restore();
}

/* --------------------------------------------------------- soft sprites -- */

const softCache = new Map();

/**
 * A blurred blob, made once per colour: shadows, glows, smoke and fog all use
 * it. Never key it by transparency: smoke fades every frame, and a canvas per
 * alpha value is a leak that crashes a phone within a minute.
 */
export function softBlob(color) {
  const key = color.join(',');
  if (softCache.has(key)) return softCache.get(key);
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const c = canvas.getContext('2d');
  const g = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, rgba(color, 1));
  g.addColorStop(0.45, rgba(color, 0.55));
  g.addColorStop(1, rgba(color, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  softCache.set(key, canvas);
  return canvas;
}

/** Draws a soft blob centred on (x, y), rx by ry. */
export function blob(c, x, y, rx, ry, color, alpha = 1) {
  if (alpha <= 0.004 || rx <= 0 || ry <= 0) return;
  const before = c.globalAlpha;
  c.globalAlpha = before * Math.min(1, alpha);
  c.drawImage(softBlob(color), x - rx, y - ry, rx * 2, ry * 2);
  c.globalAlpha = before;
}

/* --------------------------------------------------------- sprite cache -- */

// iPhone Safari caps the memory a page may use; past it, canvases draw
// black and WebKit kills the page ("A problem repeatedly occurred"). Every
// canvas in Kindlekeep is sized through the budget below. The rules:
//   - a game canvas is at most 2 device pixels per CSS pixel (canvasScale)
//   - a big pre-rendered layer (a map's ground, the world map) at most 1.5
//   - no canvas over MAX_CANVAS_PIXELS (fitScale), all of them well under 50M
//   - a canvas that's done with is zeroed before it's dropped (releaseCanvases):
//     WebKit keeps a dropped canvas's memory until its GC runs
const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
export const MAX_CANVAS_PIXELS = 4e6;
const maxBucket = () => (graphics() === 'low' ? 1.5 : PHONE ? 2.5 : 4);
// device pixels held by every sprite together
const maxPixels = () => (graphics() === 'low' ? (PHONE ? 2.5e6 : 8e6) : (PHONE ? 6e6 : 20e6));

/* ------------------------------------------------------------- graphics -- */

// High or Low, a device preference like the sound (not data, so not Supabase).
const GFX_KEY = 'streak.keep.graphics';
let gfxChoice = (() => {
  try { return localStorage.getItem(GFX_KEY) === 'low' ? 'low' : 'high'; } catch { return 'high'; }
})();
let gfxLoweredNow = false;   // dropped to Low for this visit because frames were slow

/** 'high' or 'low': what's in effect right now. */
export function graphics() { return gfxLoweredNow ? 'low' : gfxChoice; }
/** What the player picked (the automatic drop doesn't change it). */
export function graphicsChoice() { return gfxChoice; }

function graphicsChanged() {
  if (totalPixels > maxPixels()) evict();
  if (typeof dispatchEvent === 'function') dispatchEvent(new CustomEvent('kindlekeep:graphics', { detail: graphics() }));
}

export function setGraphics(choice) {
  gfxChoice = choice === 'low' ? 'low' : 'high';
  gfxLoweredNow = false;
  try { localStorage.setItem(GFX_KEY, gfxChoice); } catch { /* private mode: this visit only */ }
  graphicsChanged();
}

/** Slow frames: Low until the page is left. Returns false if it already was. */
export function lowerGraphicsForNow() {
  if (graphics() === 'low') return false;
  gfxLoweredNow = true;
  graphicsChanged();
  return true;
}

/** Device pixels per CSS pixel: 'screen' for a game canvas, 'layer' for a big pre-rendered one. */
export function canvasScale(kind = 'screen') {
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const low = graphics() === 'low';
  return kind === 'layer' ? Math.min(dpr, low ? 1 : 1.5) : Math.min(dpr, low ? 1.25 : 2);
}

/** `scale`, lowered if needed so a w × h CSS-pixel canvas stays under `max` device pixels. */
export function fitScale(w, h, scale, max = MAX_CANVAS_PIXELS) {
  const px = w * h * scale * scale;
  return px > max ? scale * Math.sqrt(max / px) : scale;
}

/*
 * A pool of spare canvases, all zeroed (no pixels). Sprites and layers come
 * from it and go back to it, so a level, or a trip to the world map, reuses
 * canvases instead of leaving hundreds behind for the garbage collector:
 * WebKit frees a canvas element and its context only when that runs, and it
 * doesn't feel their weight.
 */
const canvasPool = [];
const POOL_MAX = 200;

/** A canvas of w × h device pixels, from the pool if one is spare. */
export function takeCanvas(w, h) {
  const canvas = canvasPool.pop() ?? document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

/** Zeroes a canvas and keeps it for the next takeCanvas. Never use it after. */
export function giveBack(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
  if (canvasPool.length < POOL_MAX && !canvas.isConnected) canvasPool.push(canvas);
}

/** Gives back the memory of every canvas inside `root` (or `root` itself). Call before dropping them. */
export function releaseCanvases(root) {
  if (!root) return;
  const list = root.tagName === 'CANVAS' ? [root] : root.querySelectorAll?.('canvas') ?? [];
  for (const c of list) { c.width = 0; c.height = 0; }
}

const sprites = new Map(); // key -> Map(bucket -> entry)
let totalPixels = 0;
let budgetEnd = 0;
let frameNo = 0;

/** The device-pixels-per-world-pixel step a scale falls into. */
export function bucketFor(scale) {
  const s = Math.max(0.35, scale);
  // Quarter-octave steps: never much sharper than the screen needs.
  return Math.min(maxBucket(), 2 ** (Math.ceil(Math.log2(s) * 4 - 0.15) / 4));
}

/** Call once a frame: how long sprites may spend re-rendering this frame. */
export function beginFrame(ms = 6) {
  frameNo += 1;
  budgetEnd = performance.now() + ms;
  if (frameNo % CHECK_EVERY === 0) checkOneSprite();
}

/* ------------------------------------------------- canvases that go blank --
 * iOS can hand back a canvas that holds nothing: when the page is near its
 * memory limit, a new canvas gets no pixels (and draws nothing, silently),
 * and an offscreen canvas's pixels can be purged while it sits in a cache.
 * Both looked like "the map vanished": the road, the castle, the towers and
 * the trees are cached; heroes and soldiers are drawn fresh and stayed.
 *
 * So every cached canvas carries a MARKER: one extra row at the bottom, never
 * drawn on screen, with an opaque pixel in it. A canvas whose marker reads
 * back empty has lost its pixels:
 *   - checked once when it's made: a canvas that couldn't be made is drawn
 *     directly every frame instead (slower, never blank);
 *   - re-checked on a sprite in use every CHECK_EVERY frames: a purge drops
 *     the whole cache (it all repaints from the drawings) and tells the
 *     layers ('kindlekeep:canvas-lost') to repaint theirs.
 */
const CHECK_EVERY = 20;
const health = { made: 0, failed: 0, lost: 0 };

/** Paints the marker into the extra row under a cached canvas's picture. */
export function stampMarker(canvas) {
  const c = canvas.getContext('2d');
  if (!c) return;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  // Plain source-over: the row starts empty. Never 'copy': in WebKit it is
  // unbounded and wipes the whole canvas outside the rectangle.
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = 'rgba(0,0,0,1)';   // never on screen: the row is cut off when drawn
  c.fillRect(0, canvas.height - 1, 1, 1);
  c.restore();
}

/** True if a cached canvas still holds its pixels (its marker reads back opaque). */
export function canvasAlive(canvas) {
  if (!canvas || !canvas.width || !canvas.height) return false;
  try {
    const c = canvas.getContext('2d');
    return Boolean(c) && c.getImageData(0, canvas.height - 1, 1, 1).data[3] === 255;
  } catch {
    return false;
  }
}

let checkQueue = [];
function checkOneSprite() {
  if (!checkQueue.length) {
    // Recently drawn ones only: what's on screen is what must not be blank.
    for (const byBucket of sprites.values()) for (const e of byBucket.values()) if (e.canvas && e.used >= frameNo - 2) checkQueue.push(e);
    if (!checkQueue.length) return;
  }
  const e = checkQueue.pop();
  if (!e.canvas || !e.canvas.width) return;   // released meanwhile
  if (!canvasAlive(e.canvas)) canvasesLost();
}

/** The pixels behind the caches were purged: drop them all, so they repaint. */
export function canvasesLost() {
  health.lost += 1;
  checkQueue = [];
  clearSprites();
  if (typeof dispatchEvent === 'function') dispatchEvent(new CustomEvent('kindlekeep:canvas-lost'));
}

/**
 * A cached drawing. bounds = { x, y, w, h } in world pixels around the
 * anchor (0, 0); draw(c) paints it in world pixels. Returns an entry for
 * drawSprite, or null if nothing at all could be made yet.
 */
export function sprite(key, bucket, bounds, draw) {
  let byBucket = sprites.get(key);
  if (!byBucket) {
    byBucket = new Map();
    sprites.set(key, byBucket);
  }
  let entry = byBucket.get(bucket);
  if (entry && !entry.canvas && performance.now() >= entry.retryAt) {
    // It couldn't be made before: forget it and try again now.
    byBucket.delete(bucket);
    entry = null;
  } else if (entry && entry.canvas && !entry.canvas.width) {
    // Released somewhere while still listed: never hand back a blank one.
    byBucket.delete(bucket);
    entry = null;
  }
  if (!entry) {
    if (byBucket.size && performance.now() > budgetEnd) {
      // Out of time this frame: the closest version already made will do.
      let best = null;
      for (const [b, e] of byBucket) {
        if (!best || Math.abs(Math.log(b / bucket)) < Math.abs(Math.log(best.bucket / bucket))) best = e;
      }
      best.used = frameNo;
      return best;
    }
    entry = render(bounds, bucket, draw);
    entry.bucket = bucket;
    byBucket.set(bucket, entry);
    if (entry.canvas) totalPixels += entry.canvas.width * entry.canvas.height;
    if (totalPixels > maxPixels()) evict();
  }
  entry.used = frameNo;
  if (!entry.canvas) entry.direct = draw;   // this frame's drawing, never an old frame's
  return entry;
}

function render(bounds, bucket, draw) {
  const pw = Math.max(1, Math.ceil(bounds.w * bucket));
  const ph = Math.max(1, Math.ceil(bounds.h * bucket));
  const canvas = takeCanvas(pw, ph + 1);   // + the marker row
  const c = canvas.getContext('2d');
  health.made += 1;
  if (c) {
    c.scale(bucket, bucket);
    c.translate(-bounds.x, -bounds.y);
    draw(c);
    stampMarker(canvas);
  }
  if (!c || !canvasAlive(canvas)) {
    // No pixels to be had right now: draw it directly instead, and try a
    // canvas again in a little while (FAILED_RETRY_MS: time, not frames, so a
    // slow phone, slower still while drawing directly, doesn't wait longer).
    health.failed += 1;
    giveBack(canvas);
    return { canvas: null, direct: draw, x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h, used: frameNo, retryAt: performance.now() + FAILED_RETRY_MS };
  }
  return { canvas, pw, ph, x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h, used: frameNo };
}
const FAILED_RETRY_MS = 1500;

function evict(all_ = false) {
  const all = [];
  for (const [key, byBucket] of sprites) for (const [b, e] of byBucket) all.push({ key, b, e });
  all.sort((p, q) => p.e.used - q.e.used);
  for (const { key, b, e } of all) {
    if (totalPixels < maxPixels() * 0.7) break;
    if (!all_ && e.used >= frameNo - 1) continue;   // on screen right now
    sprites.get(key).delete(b);
    if (!e.canvas) continue;
    totalPixels -= e.canvas.width * e.canvas.height;
    giveBack(e.canvas);
    e.canvas = null;
  }
}

export function drawSprite(c, entry, x, y) {
  if (!entry) return;
  if (entry.canvas && entry.canvas.width) {
    // The picture only: the marker row under it stays off screen.
    c.drawImage(entry.canvas, 0, 0, entry.pw, entry.ph, x + entry.x, y + entry.y, entry.w, entry.h);
  } else if (entry.direct) {
    // No canvas could be had: draw it straight on (slower, never blank).
    c.save();
    c.translate(x, y);
    entry.direct(c);
    c.restore();
    entry.direct = null;
  }
}

// Leaving the page (or parking it in the back-forward cache) gives the
// memory back, so the next page doesn't start short.
if (typeof addEventListener === 'function') {
  addEventListener('pagehide', () => {
    clearSprites();
    for (const t of textureCache.values()) { t.width = 0; t.height = 0; }
    textureCache.clear();
    patternCache.clear();
    canvasPool.length = 0;
    softCache.clear();
  });
}

/** What the caches hold right now (for memory tests). */
export function spriteStats() {
  let count = 0;
  for (const byBucket of sprites.values()) count += byBucket.size;
  let texturePixels = 0;
  for (const t of textureCache.values()) texturePixels += t.width * t.height;
  return { graphics: graphics(), pooled: canvasPool.length, made: health.made, failed: health.failed, lost: health.lost, sprites: count, spritePixels: totalPixels, textures: textureCache.size, texturePixels, softBlobs: softCache.size };
}

/** Forgets every sprite whose key starts with `prefix` (all of them by default). */
export function clearSprites(prefix = '') {
  for (const [key, byBucket] of sprites) {
    if (!key.startsWith(prefix)) continue;
    for (const e of byBucket.values()) {
      if (!e.canvas) continue;
      totalPixels -= e.canvas.width * e.canvas.height;
      giveBack(e.canvas);
      e.canvas = null;
    }
    sprites.delete(key);
  }
}

/* ------------------------------------------------------------------ text -- */

/** Game text: Lilita One with a dark outline, the way game numbers look. */
export function gameText(c, text, x, y, size, fill, P, { align = 'center', baseline = 'middle', stroke = 0.22 } = {}) {
  c.font = `${size}px ${P.game}`;
  c.textAlign = align;
  c.textBaseline = baseline;
  c.lineJoin = 'round';
  c.lineWidth = size * stroke;
  c.strokeStyle = rgba(P.outline, 0.9);
  c.strokeText(text, x, y);
  c.fillStyle = fill;
  c.fillText(text, x, y);
}
