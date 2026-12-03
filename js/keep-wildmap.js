/**
 * Kindlekeep's Wild lands map: a 3D valley with the six villages along a
 * winding road, from the Bandit camp at the bottom to the Warlord's
 * stronghold at the top. Each village is a little cluster of the kit's
 * buildings in its tier's look (tents and palisades, broken towers, a red
 * fort, a pale keep, a dark castle, the Warlord's citadel) under its
 * banner, with a label over it: the name and rank, its power and how hard
 * it is, whether it's rebuilding.
 *
 * Tap a village (or its label) for its sheet: what it pays, how long a raid
 * lasts, Scout. The Rivals and Raids buttons open the board between the
 * profiles and the last raids (with their replays).
 *
 * Its own Three.js stage on its own canvas, made when the map opens and
 * given back whole (every geometry, material, texture and the GL context)
 * when it closes, so nothing stays behind for the raid or the keep.
 */

import { el, clear } from './ui.js?v=110';
import { loadThree, createStage, disposeTree } from './keep-3d.js?v=110';
import { loadKit, instanced } from './keep-world3d.js?v=110';
import { TILE, TILT } from './keep-art.js?v=110';
import { BALANCE, raidSeconds, clockText } from './keep-balance.js?v=110';
import { WILD_SLOTS, wildName, wildLayout, wildPayPreview, difficultyOf, tierOf, roman } from './keep-wild.js?v=110';
import { characterInfo } from './keep-data.js?v=110';
import { keepSound } from './keep-sound.js?v=110';

const MAP_W = 24;          // tiles across
const MAP_H = 48;          // tiles from the top (the Warlord) to the bottom (the road in)
const SITES = {            // where each village stands (tiles)
  bandit: [8, 41], skeleton: [16.5, 34], raider: [7, 27], bone: [16.5, 20], citadel: [8, 13], warlord: [14.5, 5.5],
};
const ROAD = [[12, 50], [9, 44], [8, 41], [12, 37.5], [16.5, 34], [12, 30.5], [7, 27], [11, 23], [16.5, 20], [12, 16.5], [8, 13], [11, 9], [14.5, 5.5]];
const LABEL_LIFT = 3.3;     // how high over a village its label floats (tiles)
const VIEW_W = 19;         // tiles across the screen

const fmt = (n) => Number(n ?? 0).toLocaleString('en-US');
const stars = (n) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 3 - n));
const left = (iso) => {
  const s = Math.max(0, (new Date(iso).getTime() - Date.now()) / 1000);
  if (s < 60) return 'under a minute';
  const m = Math.ceil(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

/** A tier's banner as a small SVG: its colour, a trim, an emblem. */
export function wildBanner(slot, size = 28) {
  const EMBLEM = {
    bandit: '<path d="M9 9l10 10M19 9L9 19" stroke="var(--wild-trim)" stroke-width="2.4" stroke-linecap="round"/>',
    skeleton: '<circle cx="14" cy="12" r="5" fill="var(--wild-trim)"/><rect x="11" y="15" width="6" height="4" rx="1" fill="var(--wild-trim)"/>',
    raider: '<path d="M14 6l3 7h-6zM10 16h8v3h-8z" fill="var(--wild-trim)"/>',
    bone: '<path d="M8 10a2 2 0 1 1 3 0l6 6a2 2 0 1 1 0 3l-6-6a2 2 0 1 1-3-3z" fill="var(--wild-trim)"/>',
    citadel: '<path d="M8 19v-8l2 2 2-4 2 4 2-4 2 4 2-2v8z" fill="var(--wild-trim)"/>',
    warlord: '<path d="M7 18l2-9 5 5 5-5 2 9z" fill="var(--wild-trim)"/><circle cx="14" cy="8" r="1.6" fill="var(--wild-trim)"/>',
  };
  const span = el('span', { class: 'wild-banner', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 28 34" width="${size}" height="${Math.round(size * 1.2)}"><path d="M3 2h22v26l-11 5-11-5z" fill="var(--wild-${slot})" stroke="var(--wild-trim)" stroke-width="1.6"/>${EMBLEM[slot] ?? ''}</svg>`;
  return span;
}

/** The difficulty badge: "Easy" … "Brutal" in the tier's colour. */
export function wildBadge(slot) {
  return el('span', { class: `wild-badge wild-badge--${slot}`, text: difficultyOf(slot) });
}

/** A village's name as the profile sees it ("Raider fort III", or this week's Warlord's stronghold). */
export function villageName(v) {
  return wildName(v.slot, v.rank, v.week);
}

/**
 * Opens the map over `host`. data: game_wild_open's answer. names: profile
 * id → name. Returns { close, update(data) }.
 *   onScout(village)   Scout pressed on a village's sheet
 *   onReplay(raidId)   Watch replay on a recent raid
 *   onClose()          the map is gone (after Back)
 */
export function openWildMap({ host, data, names, me, quality = 'high', coin = () => '', onScout, onReplay, onClose }) {
  let state = data;
  let closed = false;
  let raf = 0;
  let stage = null;
  let lib = null;
  const parts = { root: null, kit: null, banners: [], sites: new Map(), tint: [] };

  /* --- the DOM --- */
  const canvas = el('canvas', { class: 'wild-map__canvas', 'aria-hidden': 'true' });
  const labels = el('div', { class: 'wild-map__labels' });
  const goldChip = el('span', { class: 'wild-map__gold' });
  const sheet = el('section', { class: 'wild-sheet', hidden: true, 'aria-live': 'polite' });
  const loading = el('p', { class: 'wild-map__loading', text: 'Riding out to the Wild lands…' });
  const root = el('div', { class: 'wild-map', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Wild lands' }, [
    canvas,
    labels,
    loading,
    el('header', { class: 'wild-map__head' }, [
      el('button', { class: 'btn-game wild-map__back', type: 'button', 'aria-label': 'Back to Attack', text: '‹', onclick: () => close() }),
      el('div', { class: 'wild-map__title' }, [el('b', { text: 'Wild lands' }), goldChip]),
    ]),
    el('nav', { class: 'wild-map__foot' }, [
      el('button', { class: 'btn-game btn-game--blue', type: 'button', text: 'Rivals', onclick: () => showBoard() }),
      el('button', { class: 'btn-game btn-game--blue', type: 'button', text: 'Raids', onclick: () => showRecent() }),
    ]),
    sheet,
  ]);
  host.append(root);

  function paintGold() {
    const t = state.today;
    clear(goldChip).append('Wild lands gold today: ', el('b', { class: 'num', text: `${fmt(t.gold)} / ${fmt(t.cap)}` }));
    goldChip.classList.toggle('is-full', t.gold >= t.cap);
  }

  /* --- the labels over the villages --- */
  const labelEls = new Map();
  function paintLabels() {
    clear(labels);
    labelEls.clear();
    for (const v of state.villages) {
      const busy = v.rebuild_until ? `Rebuilding · ${left(v.rebuild_until)}` : v.defeated ? 'Beaten this week' : v.best_stars ? `Best ${stars(v.best_stars)}` : 'Not raided yet';
      const b = el('button', {
        class: `wild-site wild-site--${v.slot}${v.rebuild_until || v.defeated ? ' is-down' : ''}`,
        type: 'button',
        'aria-label': `${villageName(v)}, power ${v.power}, ${difficultyOf(v.slot)}. ${busy}.`,
        onclick: () => showVillage(v.slot),
      }, [
        wildBanner(v.slot, 22),
        el('span', { class: 'wild-site__text' }, [
          el('b', { class: 'wild-site__name', text: villageName(v) }),
          el('span', { class: 'wild-site__meta' }, [wildBadge(v.slot), el('span', { class: 'num', text: ` ⚔ ${v.power}` })]),
          el('span', { class: 'wild-site__state', text: busy }),
        ]),
      ]);
      labels.append(b);
      labelEls.set(v.slot, b);
    }
  }

  /* --- the camera: the map fits the width; drag (or scroll) up and down --- */
  const cam = { ox: 0, oy: 0, s: 1 };
  const css = { w: 1, h: 1 };
  let scrollZ = null;           // the tile row in the middle of the screen (first: the Bandit camp low on it, the easy end)
  function layout() {
    const r = root.getBoundingClientRect();
    css.w = Math.max(1, r.width); css.h = Math.max(1, r.height);
    cam.s = Math.min(css.w / (VIEW_W * TILE), 1.6);
    const unitZ = TILE * TILT * cam.s;
    const half = css.h / 2 / unitZ;
    if (scrollZ === null) scrollZ = SITES.bandit[1] - (css.h * 0.18) / unitZ;
    scrollZ = Math.max(half - 3, Math.min(MAP_H - half, scrollZ));
    cam.ox = css.w / 2 - (MAP_W / 2) * TILE * cam.s;
    cam.oy = css.h / 2 - scrollZ * TILE * TILT * cam.s;
  }
  const screenOf = (x, y, z) => ({
    x: cam.ox + x * TILE * cam.s,
    y: cam.oy + z * TILE * TILT * cam.s - y * TILE * Math.sqrt(1 - TILT * TILT) * cam.s,
  });
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (e.target !== canvas) return;
    drag = { id: e.pointerId, y: e.clientY, z: scrollZ, moved: false, x: e.clientX };
    canvas.setPointerCapture?.(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dz = (e.clientY - drag.y) / (TILE * TILT * cam.s);
    if (Math.abs(e.clientY - drag.y) > 6) drag.moved = true;
    scrollZ = drag.z - dz;
    layout();
  });
  root.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const tap = !drag.moved;
    drag = null;
    if (tap) {
      // the village nearest the tap, if it's near one
      let best = null; let bd = 70;
      for (const slot of WILD_SLOTS) { const [x, z] = SITES[slot]; const p = screenOf(x, 0.8, z); const d = Math.hypot(p.x - e.clientX, p.y - e.clientY); if (d < bd) { bd = d; best = slot; } }
      if (best) showVillage(best);
    }
  });
  root.addEventListener('wheel', (e) => { e.preventDefault(); scrollZ += e.deltaY / (TILE * TILT * cam.s); layout(); }, { passive: false });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); if (!sheet.hidden) hideSheet(); else close(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { scrollZ += e.key === 'ArrowUp' ? -2 : 2; layout(); }
  });

  /* --- the 3D valley --- */
  const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
  async function build() {
    lib = await loadThree();
    if (closed) return;
    const { THREE } = lib;
    stage = createStage(canvas, lib, { quality });
    stage.setTime(14);
    const kit = await loadKit(THREE);
    if (closed) return;
    parts.kit = kit;
    const G = new THREE.Group();
    parts.root = G;
    stage.scene.add(G);
    const col = (name) => new THREE.Color(cssColor(name));
    // the ground: grass with a little variation, flat-shaded
    const W2 = MAP_W + 90; const H2 = MAP_H + 90;
    const ground = new THREE.PlaneGeometry(W2, H2, 48, 88).rotateX(-Math.PI / 2).translate(MAP_W / 2, 0, MAP_H / 2);
    const grass = col('--wild-map-ground');
    const cols = new Float32Array(ground.attributes.position.count * 3);
    const p = ground.attributes.position;
    for (let i = 0; i < p.count; i += 1) {
      const x = p.getX(i); const z = p.getZ(i);
      const n = Math.sin(x * 0.7 + z * 0.3) * 0.5 + Math.sin(x * 0.23 - z * 0.61) * 0.5;
      const k = 0.9 + n * 0.08;
      cols[i * 3] = grass.r * k; cols[i * 3 + 1] = grass.g * k; cols[i * 3 + 2] = grass.b * k;
      // the far edges rise into hills
      const edge = Math.max(0, Math.abs(x - MAP_W / 2) - MAP_W / 2 - 1);
      p.setY(i, Math.min(3, edge * 0.35) + n * 0.05);
    }
    ground.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    ground.computeVertexNormals();
    const groundMesh = new THREE.Mesh(ground, new THREE.MeshLambertMaterial({ vertexColors: true }));
    groundMesh.receiveShadow = true;
    G.add(groundMesh);
    // the road: a ribbon through every village
    const roadGeo = new THREE.BufferGeometry();
    const pos = [];
    const pts = [];
    for (let i = 0; i < ROAD.length - 1; i += 1) {
      const [ax, az] = ROAD[i]; const [bx, bz] = ROAD[i + 1];
      for (let k = 0; k < 8; k += 1) { const t = k / 8; pts.push([ax + (bx - ax) * t, az + (bz - az) * t]); }
    }
    pts.push(ROAD[ROAD.length - 1]);
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [ax, az] = pts[i]; const [bx, bz] = pts[i + 1];
      const dx = bx - ax; const dz = bz - az; const L = Math.hypot(dx, dz) || 1;
      const nx = (-dz / L) * 0.7; const nz = (dx / L) * 0.7;
      pos.push(ax + nx, 0.03, az + nz, ax - nx, 0.03, az - nz, bx + nx, 0.03, bz + nz, bx + nx, 0.03, bz + nz, ax - nx, 0.03, az - nz, bx - nx, 0.03, bz - nz);
    }
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    roadGeo.computeVertexNormals();
    const road = new THREE.Mesh(roadGeo, new THREE.MeshLambertMaterial({ color: col('--wild-map-road'), side: THREE.DoubleSide }));
    road.receiveShadow = true;
    G.add(road);
    // trees and rocks, clear of the road and the villages (seeded: the same valley every visit)
    let s = 12345;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const nearRoad = (x, z) => pts.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < 4);
    const nearSite = (x, z) => Object.values(SITES).some(([sx, sz]) => (sx - x) ** 2 + (sz - z) ** 2 < 20);
    const spots = [];
    for (let i = 0; i < 900 && spots.length < (quality === 'low' ? 90 : 170); i += 1) {
      const x = -6 + rnd() * (MAP_W + 12); const z = -4 + rnd() * (MAP_H + 8);
      if (!nearRoad(x, z) && !nearSite(x, z)) spots.push([x, z, rnd()]);
    }
    const kinds = ['tree_single_A', 'tree_single_B', 'trees_A_medium', 'rock_single_A', 'rock_single_C'];
    for (const [k, key] of kinds.entries()) {
      const mine = spots.filter((sp, i) => i % kinds.length === k);
      if (!mine.length || !kit.has(key)) continue;
      const set = instanced(THREE, kit, key, mine.length);
      mine.forEach(([x, z, r], i) => set.place(i, x, 0, z, r * 6.28, key.startsWith('rock') ? 0.9 + r * 0.5 : 1.3 + r * 0.6));
      set.count = mine.length;
      set.done();
      G.add(set.group);
    }
    // mountains along both sides and at the top
    for (let z = -2; z < MAP_H + 4; z += 7) {
      for (const x of [-5, MAP_W + 5]) {
        const m = kit.clone(z % 14 === 5 ? 'mountain_B_grass_trees' : 'mountain_A_grass_trees');
        m.scale.setScalar(3.2);
        m.position.set(x, 0, z);
        G.add(m);
      }
    }
    // the villages
    for (const slot of WILD_SLOTS) G.add(site(THREE, kit, slot));
    loading.hidden = true;
  }

  /** A kit model scaled so its widest side is `size` tiles. */
  function fit(THREE, kit, key, size) {
    const m = kit.clone(key);
    const b = kit.box(key);
    const w = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) || 1;
    m.scale.setScalar(size / w);
    return m;
  }
  /** A tier's own tint over the kit's one material (a copy, given back on close). */
  function tinted(THREE, kit, obj, color) {
    if (!color) return obj;
    const m = kit.material.clone();
    m.color.set(color);
    parts.tint.push(m);
    obj.traverse((o) => { if (o.isMesh) o.material = m; });
    return obj;
  }
  function banner(THREE, x, z, h, slot) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, h, 6).translate(0, h / 2, 0), new THREE.MeshStandardMaterial({ color: 0x5a3a22 }));
    pole.castShadow = true;
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.6).translate(0.45, 0, 0), new THREE.MeshStandardMaterial({ color: cssColor(`--wild-${slot}`), side: THREE.DoubleSide }));
    cloth.position.y = h - 0.35;
    g.add(pole, cloth);
    g.position.set(x, 0, z);
    parts.banners.push(cloth);
    return g;
  }
  function site(THREE, kit, slot) {
    const [cx, cz] = SITES[slot];
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.7, 0.08, 24), new THREE.MeshLambertMaterial({ color: cssColor('--wild-map-road') }));
    pad.position.y = 0.02;
    pad.receiveShadow = true;
    g.add(pad);
    const add = (key, x, z, size, rot = 0, tint = null) => {
      if (!kit.has(key)) return;
      const m = tinted(THREE, kit, fit(THREE, kit, key, size), tint);
      m.position.set(x, 0, z);
      m.rotation.y = rot;
      g.add(m);
    };
    const wallRing = (r, n, tint, gaps = 0) => {
      for (let i = 0; i < n; i += 1) {
        if (gaps && i % Math.max(2, Math.floor(n / gaps)) === 1) continue;
        const a = (i / n) * Math.PI * 2;
        add('wall_straight', Math.cos(a) * r, Math.sin(a) * r, 1.4, -a + Math.PI / 2, tint);
      }
    };
    const T = {
      bandit: null, skeleton: cssColor('--wild-skeleton'), raider: null, bone: '#d8d2c4', citadel: cssColor('--wild-citadel'), warlord: '#5a4a5a',
    };
    switch (slot) {
      case 'bandit':
        add('building_home_A_yellow', -1, 0.3, 1.6, 0.4);
        add('building_lumbermill', 1.2, -0.6, 1.8, -0.3);
        add('crate_open', 0.6, 1.2, 0.5);
        add('resource_lumber', -1.8, -1.2, 0.8);
        wallRing(2.9, 12, null, 4);
        break;
      case 'skeleton':
        add('building_tower_base', -0.9, 0, 1.4, 0, T.skeleton);
        add('building_tower_A', 1, -0.3, 1.3, 0, T.skeleton);
        add('building_destroyed', 0.3, 1.3, 1.4, 0.7);
        wallRing(2.9, 14, T.skeleton, 3);
        break;
      case 'raider':
        add('building_barracks_red', 0, -0.2, 2.1);
        add('building_tower_B_red', -1.6, 1, 1.1);
        add('building_tower_B_red', 1.6, 1, 1.1);
        wallRing(3, 16, null);
        break;
      case 'bone':
        add('building_tower_A', 0, 0, 1.8, 0, T.bone);
        add('building_tower_B', -1.5, -0.9, 1.1, 0, T.bone);
        add('building_tower_B', 1.5, -0.9, 1.1, 0, T.bone);
        wallRing(1.9, 10, T.bone);
        wallRing(3.1, 18, T.bone);
        break;
      case 'citadel':
        add('building_castle', 0, -0.1, 2.6, 0, T.citadel);
        add('building_tower_B', -2, 1.2, 1.1, 0, T.citadel);
        add('building_tower_B', 2, 1.2, 1.1, 0, T.citadel);
        wallRing(3.2, 20, T.citadel);
        break;
      default:
        add('building_castle', 0, -0.2, 3.1, 0, T.warlord);
        add('building_tower_B_red', -2.2, 0.9, 1.3);
        add('building_tower_B_red', 2.2, 0.9, 1.3);
        add('building_tower_B_red', 0, 2.1, 1.1);
        wallRing(3.3, 22, T.warlord);
    }
    g.add(banner(THREE, 1.9, -1.6, slot === 'warlord' ? 3.4 : 2.6, slot));
    if (slot !== 'warlord') g.add(banner(THREE, -2.2, 1.4, 1.9, slot));
    // rebuilding: scaffolding; the Warlord beaten: rubble
    const v = state.villages.find((x) => x.slot === slot);
    const extra = new THREE.Group();
    g.add(extra);
    parts.sites.set(slot, { group: g, extra, shown: '' });
    syncSite(THREE, kit, slot, v);
    return g;
  }
  function syncSite(THREE, kit, slot, v) {
    const e = parts.sites.get(slot);
    if (!e || !v) return;
    const want = v.rebuild_until ? 'scaffold' : v.defeated ? 'rubble' : '';
    if (e.shown === want) return;
    e.shown = want;
    for (const c of [...e.extra.children]) e.extra.remove(c);
    if (want === 'scaffold' && kit.has('building_scaffolding')) { const m = fit(THREE, kit, 'building_scaffolding', 1.6); m.position.set(-0.4, 0, 1.6); e.extra.add(m); }
    if (want === 'rubble' && kit.has('building_destroyed')) { const m = fit(THREE, kit, 'building_destroyed', 1.8); m.position.set(0, 0, 2.2); e.extra.add(m); }
  }

  /* --- the loop: banners wave, labels follow; nothing runs while hidden --- */
  let last = 0;
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    // a calm map: 30 frames a second is plenty
    if (t - last < 32) return;
    last = t;
    layout();
    for (const [i, c] of parts.banners.entries()) c.rotation.y = Math.sin(t / 600 + i) * 0.35;
    for (const slot of WILD_SLOTS) {
      const b = labelEls.get(slot);
      if (!b) continue;
      const [x, z] = SITES[slot];
      const p = screenOf(x, LABEL_LIFT + (slot === 'warlord' ? 0.8 : 0), z);
      b.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -100%)`;
      b.hidden = p.y < -40 || p.y > css.h + 120;
    }
    if (stage) { stage.sync(cam, css); stage.render(); }
  }

  /* --- the sheet: a village, the rivals, the raids --- */
  function hideSheet() { sheet.hidden = true; clear(sheet); }
  function sheetHead(title, sub) {
    return el('header', { class: 'wild-sheet__head' }, [
      el('div', {}, [el('h2', { class: 'wild-sheet__title', text: title }), sub ? el('p', { class: 'wild-sheet__sub', text: sub }) : null]),
      el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'aria-label': 'Close', text: '✕', onclick: hideSheet }),
    ]);
  }
  function showVillage(slot) {
    keepSound.wake?.();
    const v = state.villages.find((x) => x.slot === slot);
    if (!v) return;
    clear(sheet);
    sheet.hidden = false;
    const camp = wildLayout({ slot, power: v.power, seed: v.seed, week: v.week });
    const pay = wildPayPreview(slot, v.power);
    const room = Math.max(0, state.today.cap - state.today.gold);
    const lord = slot === 'warlord' && v.lord ? characterInfo(v.lord.boss)?.name ?? v.lord.boss : null;
    const can = !v.rebuild_until && !v.defeated;
    const why = v.rebuild_until ? `Rebuilding: back in ${left(v.rebuild_until)}, a rank stronger.`
      : v.defeated ? 'You beat this week’s Warlord. A new one rises on Monday.' : '';
    sheet.append(...[
      sheetHead(villageName(v), slot === 'warlord' ? `The Warlord of the week${lord ? ` · ${lord} guards it (level ${BALANCE.wild.warlord.bossLevel})` : ''}` : `Rank ${roman(v.rank)} · beaten ${v.beaten} time${v.beaten === 1 ? '' : 's'}`),
      el('div', { class: 'wild-sheet__row' }, [
        wildBanner(slot, 34),
        el('div', { class: 'wild-sheet__facts' }, [
          el('p', {}, [wildBadge(slot), el('span', { class: 'num', text: `  Power ${v.power}` }), el('span', { class: 'faint', text: ` · buildings level ${camp.spec.level}` })]),
          el('p', { class: 'raid-time-chip' }, [el('span', { 'aria-hidden': 'true', text: '⏱ ' }), 'Raid time: ', el('b', { class: 'num', text: clockText(raidSeconds(camp.layout)) })]),
        ]),
      ]),
      el('ul', { class: 'wild-sheet__pay' }, [
        el('li', {}, [coin(), ' Up to ', el('b', { class: 'num', text: fmt(pay.gold) }), ' gold at 100%', room < pay.gold ? el('span', { class: 'faint', text: ` (${fmt(room)} left of today’s ${fmt(state.today.cap)})` }) : null]),
        el('li', {}, ['⭐ ', el('b', { class: 'num', text: `+${pay.xp[0]}–${pay.xp[3]}` }), ' XP for every hero you bring']),
        el('li', {}, ['🃏 ', el('b', { class: 'num', text: `${pay.cards[0]}–${pay.cards[3]}` }), ' hero cards, every raid']),
        pay.gems ? el('li', {}, ['💎 ', el('b', { class: 'num', text: `${pay.gems}` }), slot === 'warlord' ? ' gems for beating the Warlord' : ` gem${pay.gems === 1 ? '' : 's'} for beating it`]) : null,
        el('li', { class: 'faint', text: 'No raid ticket, no trophies, no shields. Raid as often as you like.' }),
      ]),
      why ? el('p', { class: 'wild-sheet__why', text: why }) : null,
      el('div', { class: 'wild-sheet__actions' }, [
        el('button', { class: 'btn btn--primary btn--lg btn--block', type: 'button', disabled: !can, text: can ? `Scout ${villageName(v)}` : v.defeated ? 'Beaten this week' : 'Rebuilding', onclick: () => { if (can) onScout(v); } }),
      ]),
    ].filter(Boolean));
    requestAnimationFrame(() => sheet.querySelector('.btn--primary:not([disabled])')?.focus({ preventScroll: true }));
  }
  function bestText(b) {
    if (!b.best_slot) return 'Nothing beaten yet';
    return `${tierOf(b.best_slot).name}${b.best_rank > 1 ? ` ${roman(b.best_rank)}` : ''}`;
  }
  function showBoard() {
    clear(sheet);
    sheet.hidden = false;
    const rows = state.board.map((b) => el('li', { class: `wild-board__row${b.profile_id === me ? ' is-me' : ''}` }, [
      el('b', { class: 'wild-board__name', text: names.get(b.profile_id) ?? 'Someone' }),
      el('span', { class: 'wild-board__best', text: b.best_slot ? `beat the ${bestText(b)}` : bestText(b) }),
      el('span', { class: 'wild-board__nums num', text: `${b.warlords} Warlord${b.warlords === 1 ? '' : 's'} · ${b.wins} won of ${b.raids}` }),
    ]));
    sheet.append(sheetHead('Rivals in the Wild', 'The hardest village each of you has beaten, Warlords defeated and raids won.'),
      rows.length ? el('ol', { class: 'wild-board' }, rows) : el('p', { class: 'faint', text: 'Nobody has raided the Wild lands yet. Be the first.' }));
  }
  function showRecent() {
    clear(sheet);
    sheet.hidden = false;
    const list = state.recent.map((r) => el('li', { class: 'wild-recent__row' }, [
      wildBanner(r.slot, 18),
      el('span', { class: 'wild-recent__text' }, [
        el('b', { text: wildName(r.slot, r.rank, r.week) }),
        el('span', { class: 'faint num', text: ` ${stars(r.stars)} ${r.destruction}% · ${fmt(r.gold)} gold · +${r.xp} XP${r.cards ? ` · ${r.cards.count} cards` : ''}${r.beaten ? ' · beaten' : ''}` }),
      ]),
      r.replay ? el('button', { class: 'btn btn--sm btn--secondary', type: 'button', text: 'Replay', onclick: () => onReplay(r.id) }) : null,
    ]));
    sheet.append(sheetHead('Your Wild lands raids', 'The last few raids keep a replay.'),
      list.length ? el('ul', { class: 'wild-recent' }, list) : el('p', { class: 'faint', text: 'No raids yet. Pick a village on the map to start.' }));
  }

  function update(next) {
    state = next;
    paintGold();
    paintLabels();
    if (lib && parts.kit) for (const v of state.villages) syncSite(lib.THREE, parts.kit, v.slot, v);
  }

  function close({ quiet = false } = {}) {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    if (parts.root) { disposeTree(parts.root); parts.root = null; }
    for (const m of parts.tint) m.dispose();
    parts.tint.length = 0;
    parts.banners.length = 0;
    stage?.dispose();
    stage = null;
    canvas.width = 0; canvas.height = 0;
    root.remove();
    if (!quiet) onClose?.();
  }

  paintGold();
  paintLabels();
  layout();
  raf = requestAnimationFrame(frame);
  build().catch((error) => {
    loading.textContent = 'The map couldn’t be drawn here. Pick a village below.';
    console.warn('Wild lands map:', error);
  });
  requestAnimationFrame(() => root.querySelector('.wild-map__back')?.focus({ preventScroll: true }));
  return { close, update, showVillage, get el() { return root; } };
}

