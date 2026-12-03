/**
 * Kindlekeep's 3D stage: one Three.js renderer, scene, camera and set of
 * lights, made to be reused by every 3D screen (the keep now; raids and the
 * campaign later). It knows nothing about buildings or villagers: those are
 * keep-world3d.js and keep-actors.js.
 *
 * Three.js (and its add-ons) come from jsDelivr's ESM builds of one pinned
 * version. Every add-on imports the core from the same URL, so there's one
 * copy of Three.js and no import map. It's only ever loaded by the game
 * pages (keep.html), and only when a 3D screen opens.
 *
 * The camera is orthographic and looks down at asin(TILT) ≈ 51°: exactly
 * the squash the painted 2D keep used (a tile TILE wide, TILE × TILT deep),
 * so the 2D scene's camera state (ox, oy, s) drives it 1:1, and every
 * gesture, tap and drag works out tiles the same way as before.
 *
 * World units: one unit is one tile. X runs east, Z runs south (down the
 * screen), Y is up. A point on the ground in 2D world pixels (x, y) is at
 * X = x / TILE, Z = y / (TILE × TILT).
 *
 * Memory (iPhone): pixel ratio at most 2 (Low: 1), the shadow map at most
 * 2048 (1024 on a phone, none on Low), and dispose() gives back every
 * geometry, material, texture and the GL context when the page goes.
 */

import { TILE, TILT } from './keep-art.js?v=110';
import { BALANCE } from './keep-balance.js?v=110';

export const THREE_VERSION = '0.170.0';
const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}`;
const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Where the packed models live (tools/pack-3d.mjs builds them). */
export const ASSETS = new URL('assets/3d/game/', document.baseURI).href;
// the page's version (bump-version.ps1 stamps it on this module's import): a new one fetches the models afresh
export const ASSET_VERSION = new URL(import.meta.url).searchParams.get('v') ?? '0';

let libPromise = null;
/** Three.js and the add-ons the game uses, loaded once. */
export function loadThree() {
  if (!libPromise) {
    libPromise = Promise.all([
      import(`${CDN}/+esm`),
      import(`${CDN}/examples/jsm/loaders/GLTFLoader.js/+esm`),
      import(`${CDN}/examples/jsm/utils/SkeletonUtils.js/+esm`),
      import(`${CDN}/examples/jsm/utils/BufferGeometryUtils.js/+esm`),
    ]).then(([THREE, G, SU, BGU]) => { threeLoaded = true; return { THREE, GLTFLoader: G.GLTFLoader, SkeletonUtils: SU, BufferGeometryUtils: BGU }; })
      .catch((error) => { libPromise = null; throw error; });
  }
  return libPromise;
}

/**
 * A glTF/GLB file from the game's assets, loaded once and shared. Its bytes
 * are fetched straight away, alongside Three.js (not after it), and parsed
 * once both are in.
 */
const gltfCache = new Map();
const progress = { done: 0, total: 0 };
export function loadModel(file) {
  if (!gltfCache.has(file)) {
    progress.total += 1;
    const bytes = fetch(`${ASSETS}${file}?v=${ASSET_VERSION}`).then((r) => {
      if (!r.ok) throw new Error(`${file}: ${r.status}`);
      return r.arrayBuffer();
    });
    gltfCache.set(file, Promise.all([loadThree(), bytes]).then(([{ GLTFLoader }, buffer]) => new Promise((resolve, reject) => {
      new GLTFLoader().parse(buffer, ASSETS, resolve, reject);
    })).then((gltf) => { progress.done += 1; return gltf; }).catch((error) => { gltfCache.delete(file); progress.total -= 1; throw error; }));
  }
  return gltfCache.get(file);
}

/** How much of the 3D keep has arrived: files done of files asked for (Three.js counts as one). */
export function loadProgress() {
  return { done: progress.done + (threeLoaded ? 1 : 0), total: progress.total + 1 };
}
let threeLoaded = false;

/** The files the 3D keep needs, asked for as early as possible (the page calls this before its data). */
export function prefetch3d() {
  loadThree().catch(() => {});
  for (const f of ['kit.glb', 'anims.glb', 'gear.glb', 'Knight.glb', 'Barbarian.glb', 'Mage.glb', 'Ranger.glb', 'Rogue.glb', 'Rogue_Hooded.glb']) loadModel(f).catch(() => {});
}

/** Ground (2D world pixels) to 3D units. */
export const toX = (px) => px / TILE;
export const toZ = (py) => py / (TILE * TILT);
export const ELEVATION = Math.asin(TILT);   // the camera's look down from the horizontal

/* ============================================================== colours == */

function lerpColor(THREE, out, a, b, t) { return out.copy(a).lerp(b, t); }

/**
 * The light by the hour (Morocco time, 0–24). The day keys give the sun's
 * colour and strength, the sky (hemisphere top), the ground's bounce, the
 * hemisphere's strength and the fog/background: warm orange and pink at
 * dawn and dusk. Night is blended over them by how far into the night the
 * hour is (`nightness`), and it's a bright moonlit night, never a dark one:
 * a cool blue sky light carries most of it, the moon is a soft key light
 * (so its shadows are light), and lamps, windows and torches glow warm.
 * How deep the night goes is one number, BALANCE.village.night.strength.
 */
const KEYS = [
  // hour, sun colour, sun strength, sky, ground bounce, sky strength, fog/background
  [4.5, 0xc0c8f0, 1.4, 0x9eb0e6, 0x58628a, 1.4, 0x6e7fb4],
  [5.6, 0xff9fb0, 1.5, 0xf2b4c8, 0x5f4a58, 1.35, 0xf0b9c8],    // dawn: pink
  [6.6, 0xffa765, 1.9, 0xf8c49a, 0x5e4a36, 1.25, 0xf2c3a2],    // sunrise: orange
  [8, 0xffe1b0, 2.5, 0xbfd8f2, 0x5a5136, 1.15, 0xcfe0ee],
  [12, 0xfff1d8, 2.8, 0xc6e0fb, 0x5f5a3c, 1.15, 0xd6e6f3],
  [17, 0xffdca8, 2.6, 0xc0d6ee, 0x5a5036, 1.15, 0xd2dfea],
  [18.6, 0xff9a52, 2.2, 0xf7b48a, 0x5c4630, 1.2, 0xf2b392],    // golden hour: orange
  [19.6, 0xff8a8a, 1.8, 0xeea2b8, 0x5c4656, 1.3, 0xe9a8bc],    // dusk: pink
  [20.6, 0xc6b0f0, 1.5, 0xa9a6e0, 0x56587e, 1.4, 0x8a8cc4],
  [21.5, 0xc0c8f0, 1.4, 0x9eb0e6, 0x58628a, 1.4, 0x6e7fb4],
];
// the moonlit night the day keys blend into
const NIGHT = { moon: 0xb4c6ff, sky: 0x9ab2ff, ground: 0x56659c, fog: 0x4f62a0 };
const DAY_SUN = 2.8;
const DAY_SKY = 1.15;

/** 0 by day, 1 deep in the night, easing in through dusk and out through dawn. */
function nightness(hour) {
  const ease = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
  if (hour >= 12) return ease((hour - 19.8) / 1.7);
  return 1 - ease((hour - 4.6) / 1.6);
}

/* =============================================================== stage == */

/**
 * The renderer, scene, camera and lights on a canvas.
 *   lib        loadThree()'s result
 *   quality    'high' | 'low'
 */
/**
 * elevation: how far the camera looks down (radians). The keep's is
 * ELEVATION (≈51°, the painted keep's squash); a raid looks lower (≈45°), so
 * people and walls show more of their sides. Whatever the angle, the ground
 * lands on exactly the same pixels (the view is stretched to match), so
 * everything the 2D overlay draws on the ground still lines up: only things
 * that stand up look taller (heightScale, for overlays drawn over heads).
 */
export function createStage(canvas, lib, { quality = 'high', elevation = ELEVATION } = {}) {
  const { THREE } = lib;
  const high = quality !== 'low';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: high, alpha: false, powerPreference: 'high-performance', stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, high ? 2 : 1));
  renderer.shadowMap.enabled = high;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xcfe0ee);
  scene.fog = new THREE.Fog(0xcfe0ee, 60, 140);

  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 1, 400);
  const DIST = 90;          // how far back the camera stands (orthographic: only depth and fog care)

  const hemi = new THREE.HemisphereLight(0xc6e0fb, 0x5f5a3c, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d8, 2.6);
  sun.castShadow = high;
  const map = PHONE ? 1024 : 2048;
  sun.shadow.mapSize.set(map, map);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  scene.add(sun);
  scene.add(sun.target);

  const target = new THREE.Vector3();
  const view = { w: 1, h: 1, x0: 0, x1: 0, z0: 0, z1: 0, cx: 0, cz: 0, s: 1 };
  const tmpA = new THREE.Color();
  const tmpB = new THREE.Color();
  const sunOff = new THREE.Vector3(-22, 34, -16);   // where the sun stands from the middle of the view
  let night = 0;

  /**
   * Follows the 2D scene's camera: cam.ox, cam.oy (CSS px where world 0,0
   * sits), cam.s (CSS px per world pixel), css.w × css.h the canvas.
   * shake: { x, y } in CSS px.
   */
  function sync(cam, css, shake = null) {
    if (canvas.width !== Math.round(css.w * renderer.getPixelRatio()) || canvas.height !== Math.round(css.h * renderer.getPixelRatio())) {
      renderer.setSize(css.w, css.h, false);
    }
    const unit = TILE * cam.s;                 // CSS px per tile, across
    const sx = shake ? shake.x : 0;
    const sy = shake ? shake.y : 0;
    const cx = (css.w / 2 - cam.ox - sx) / unit;
    const cz = (css.h / 2 - cam.oy - sy) / (unit * TILT);
    const hw = css.w / 2 / unit;
    // a lower camera sees the ground foreshortened less: stretch the view so it lands where it did
    const hh = ((css.h / 2) / unit) * (Math.sin(elevation) / TILT);
    camera.left = -hw; camera.right = hw; camera.top = hh; camera.bottom = -hh;
    camera.near = 1; camera.far = DIST * 2.5;
    target.set(cx, 0, cz);
    camera.position.set(cx, Math.sin(elevation) * DIST, cz + Math.cos(elevation) * DIST);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    Object.assign(view, {
      w: css.w, h: css.h, s: cam.s, cx, cz,
      x0: cx - hw, x1: cx + hw, z0: cz - css.h / 2 / unit / TILT, z1: cz + css.h / 2 / unit / TILT,
    });
    // the sun's shadow covers what's in view (and a little round it), no more
    const reach = Math.max(hw, css.h / 2 / unit / TILT) * 1.25 + 3;
    sun.target.position.set(cx, 0, cz);
    sun.position.set(cx + sunOff.x, sunOff.y, cz + sunOff.z);
    const sc = sun.shadow.camera;
    sc.left = -reach; sc.right = reach; sc.top = reach; sc.bottom = -reach;
    sc.near = 1; sc.far = 110;
    sc.updateProjectionMatrix();
    // fog: the far (top) side of the view fades a little toward the sky
    scene.fog.near = DIST - hh * 0.2;
    scene.fog.far = DIST + hh * 1.9 + 30;
  }

  /** The time of day (hour 0–24) and how overcast it is (0–1). */
  function setTime(hour, overcast = 0) {
    const h = ((hour % 24) + 24) % 24;
    // the day keys run 4.5–21.5; outside that it's their ends (night blends over them anyway)
    const kh = Math.min(KEYS[KEYS.length - 1][0], Math.max(KEYS[0][0], h));
    let i = 0;
    while (i < KEYS.length - 2 && kh >= KEYS[i + 1][0]) i += 1;
    const a = KEYS[i];
    const b = KEYS[i + 1];
    const t = Math.min(1, Math.max(0, (kh - a[0]) / (b[0] - a[0])));
    const n = nightness(h);
    const strength = Math.min(1, Math.max(0, BALANCE.village.night.strength ?? 0.3));
    // the night's light: the moon a soft key, the blue sky light carrying the rest
    const moonI = DAY_SUN * (1 - strength) * 0.45;
    const skyI = DAY_SKY * (1 + (1 - strength) * 0.55);
    lerpColor(THREE, sun.color, tmpA.set(a[1]), tmpB.set(b[1]), t).lerp(tmpA.set(NIGHT.moon), n);
    sun.intensity = ((a[2] + (b[2] - a[2]) * t) * (1 - n) + moonI * n) * (1 - overcast * 0.45);
    lerpColor(THREE, hemi.color, tmpA.set(a[3]), tmpB.set(b[3]), t).lerp(tmpA.set(NIGHT.sky), n);
    lerpColor(THREE, hemi.groundColor, tmpA.set(a[4]), tmpB.set(b[4]), t).lerp(tmpA.set(NIGHT.ground), n);
    hemi.intensity = ((a[5] + (b[5] - a[5]) * t) * (1 - n) + skyI * n) - overcast * 0.2;
    lerpColor(THREE, scene.background, tmpA.set(a[6]), tmpB.set(b[6]), t).lerp(tmpA.set(NIGHT.fog), n);
    if (overcast) scene.background.lerp(tmpA.set(0x8a929c), overcast * 0.5);
    scene.fog.color.copy(scene.background);
    // light shadows by moonlight: the moon is softer than the sun
    sun.shadow.intensity = 1 - n * 0.45;
    // the sun swings from east to west through the day; the moon stands higher, and still
    const day = h >= 5 && h <= 21;
    const k = day ? (h - 5) / 16 : 0.5;
    const az = -0.9 + k * 1.2;
    const sunPos = [-22 * Math.cos(az) - 6, 14 + Math.sin(k * Math.PI) * 26, -16 + 10 * Math.sin(az)];
    sunOff.set(sunPos[0] * (1 - n) + -14 * n, sunPos[1] * (1 - n) + 40 * n, sunPos[2] * (1 - n) + -20 * n);
    sun.position.set(view.cx + sunOff.x, sunOff.y, view.cz + sunOff.z);
    night = n;
  }

  /* --- weather: rain streaks or snowflakes round the view --- */

  let weather = null;
  function setWeather(kind) {
    if (weather?.kind === kind) return;
    if (weather) { scene.remove(weather.mesh); weather.mesh.geometry.dispose(); weather.mesh.material.dispose(); weather = null; }
    if (kind !== 'rain' && kind !== 'snow') return;
    const n = kind === 'rain' ? (high ? 700 : 220) : (high ? 600 : 200);
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(n * (kind === 'rain' ? 6 : 3));
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const seeds = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i += 1) seeds[i] = Math.random();
    let mesh;
    if (kind === 'rain') {
      mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xc9dcf0, transparent: true, opacity: 0.55, fog: false }));
    } else {
      mesh = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: high ? 3.2 : 2.6, sizeAttenuation: false, transparent: true, opacity: 0.9, fog: false }));
    }
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    scene.add(mesh);
    weather = { kind, mesh, n, seeds, pos };
  }

  function stepWeather(t) {
    if (!weather) return;
    const { kind, n, seeds, pos } = weather;
    const w = view.x1 - view.x0 + 4;
    const d = view.z1 - view.z0 + 8;
    const H = 14;
    for (let i = 0; i < n; i += 1) {
      const s = i * 4;
      const fall = kind === 'rain' ? 16 + seeds[s + 3] * 6 : 1.2 + seeds[s + 3] * 0.8;
      const y = H - (((t * fall) / H + seeds[s + 2]) % 1) * H;
      const drift = kind === 'snow' ? Math.sin(t * 0.8 + seeds[s] * 20) * 0.6 : (H - y) * 0.12;
      const x = view.x0 - 2 + seeds[s] * w + drift;
      const z = view.z0 - 4 + seeds[s + 1] * d;
      if (kind === 'rain') {
        const o = i * 6;
        pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
        pos[o + 3] = x + 0.08; pos[o + 4] = y + 0.7; pos[o + 5] = z;
      } else {
        const o = i * 3;
        pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
      }
    }
    weather.mesh.geometry.attributes.position.needsUpdate = true;
  }

  function render(t = 0) {
    stepWeather(t);
    renderer.render(scene, camera);
  }

  /** Numbers for the debug overlay. */
  function stats() {
    const i = renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0 };
  }

  /** Gives back everything: every geometry, material and texture in the scene, then the GL context. */
  function dispose() {
    setWeather(null);
    disposeTree(scene);
    renderer.dispose();
    renderer.forceContextLoss?.();
    canvas.width = 0;
    canvas.height = 0;
  }

  return {
    THREE, lib, renderer, scene, camera, sun, hemi, view, high,
    get night() { return night; },
    sync, setTime, setWeather, render, stats, dispose,
    /** How much taller standing things look than at the keep's angle (1 there; ≈1.25 at 45°). */
    heightScale: Math.tan(ELEVATION) / Math.tan(elevation),
  };
}

/** Disposes every geometry, material and texture under an object (shared ones once). */
export function disposeTree(root) {
  const seen = new Set();
  root.traverse((o) => {
    if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (seen.has(m)) continue;
      seen.add(m);
      for (const v of Object.values(m)) if (v && v.isTexture && !seen.has(v)) { seen.add(v); v.dispose(); }
      m.dispose();
    }
    if (o.isSkinnedMesh) o.skeleton?.dispose?.();
  });
}
