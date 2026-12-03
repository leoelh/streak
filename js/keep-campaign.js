/**
 * The campaign screen: a battle on one map, full screen over the keep.
 *
 * The battle itself is keep-td.js (pure logic); the drawings are
 * keep-campaign-art.js, keep-art.js (figures) and keep-art-buildings.js
 * (towers and the keep). This file is the screen: the canvas and its loop,
 * the HUD, build spots as real buttons, the build and tower menus, the hero
 * and spell buttons, the effects and sounds the battle's events turn into,
 * and the results. What a win pays is asked of the server by the page
 * (keep.js) through `finish`; nothing here decides gold.
 */

import { el, clear, prefersReducedMotion, fireConfetti, toast } from './ui.js?v=111';
import { holdTips } from './keep-kit.js?v=111';
import { COIN_SVG } from './gold.js?v=111';
import { BALANCE } from './keep-balance.js?v=111';
import { createBattle, towerStats, heroStats, heroLevelFor, enemyDef } from './keep-td.js?v=111';
import { prepareLevelMap, MAP_W, MAP_H } from './keep-maps.js?v=111';
import { drawCharacter, characterCanvas, readKeepPalette, rgba, worldSkin, ENEMY_ART } from './keep-art.js?v=111';
import { drawFigure, spriteKey, releaseSprites } from './keep-sprites.js?v=111';
import { biome } from './keep-campaign-art.js?v=111';
import { drawTowerArt } from './keep-art-buildings.js?v=111';
import { drawTree } from './keep-world.js?v=111';
import {
  beginFrame, bucketFor, clearSprites, blob, gameText,
  canvasScale, fitScale, releaseCanvases, graphics, setGraphics, lowerGraphicsForNow,
  stampMarker, canvasAlive, takeCanvas, giveBack,
} from './keep-paint.js?v=111';
import {
  paintMapGround, drawRiverShimmer, drawCrackGlow, drawEntrance, bridgeSpots, drawBridge,
  drawProjectile, drawEffect, drawRange, drawHealth, drawStatus,
} from './keep-campaign-art.js?v=111';
import { keepSound } from './keep-sound.js?v=111';
import { characterInfo } from './keep-data.js?v=111';

const C = BALANCE.campaign;
const TOWER_ART = { archer: ['archer', [1, 3, 5]], cannon: ['cannon', [1, 3, 5]], mage: ['magetower', [1, 2, 3]], barracks: ['barracks', [1, 2, 3]] };
const TOWER_ICON = { archer: '🏹', cannon: '💣', mage: '🔮', barracks: '🛡️' };
const ABILITY_ICON = {
  knight: '🔥', archer: '🏹', scout: '🪁', rogue: '🗡️', bomber: '💥', healer: '🏮', giant: '🪨', wizard: '⚡', ram: '🐏', golem: '🌿',
  shieldmaiden: '🛡️', firemage: '☄️', wallbreaker: '🧨', monk: '🙏', tamer: '🐺', skyrider: '🦅', frostwitch: '❄️', stonegolem: '🪨',
};
const SPELL_ICON = { meteor: '☄️', reinforce: '⚔️' };
/** How long a result may take to save before the panel offers "Try again". */
const SAVE_TIMEOUT_MS = 15000;
const HERO_SIZE = { giant: 36, golem: 36, stonegolem: 36, ram: 40, scout: 40 };
// Each special flies its own pennant colour over the tower.
const SPECIAL_COLOUR = { longbow: 'leaf', volley: 'roof', mortar: 'stoneDark', firebrand: 'fire', arcane: 'magic', frost: 'waterLight', knights: 'roofAlt', rangers: 'pine' };
const SPECIAL_ICON = { longbow: '🎯', volley: '🏹', mortar: '💥', firebrand: '🔥', arcane: '✨', frost: '❄️', knights: '🛡️', rangers: '🌲' };

/* ============================================================ thumbnail == */

/** A painted picture of a level's ground, for the campaign screens. */
export function mapThumbnail(spec, w, h, P) {
  const map = prepareLevelMap(spec);
  const dpr = canvasScale('layer');
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvas.setAttribute('aria-hidden', 'true');
  const c = canvas.getContext('2d');
  if (!c) return canvas;   // no canvas to be had: an empty thumbnail, not an error
  // Show the map's middle, cropped to the card's shape.
  const s = Math.max(w / MAP_W, h / (MAP_H * 0.55));
  const oy = (h - MAP_H * s) / 2;
  c.setTransform(s * dpr, 0, 0, s * dpr, ((w - MAP_W * s) / 2) * dpr, oy * dpr);
  const area = { left: -40, top: -oy / s, right: MAP_W + 40, bottom: (h - oy) / s };
  paintMapGround(c, P, map, area);
  for (const b of bridgeSpots(map)) drawBridge(c, P, b);
  for (const tr of map.trees) drawTree(c, P, tr, 0.4, null, true);   // painted once: no sprites
  return canvas;
}

/* =============================================================== screen == */

/**
 * Opens a battle. opts:
 *   spec                                a level or mode, from keep-levels.js
 *   heroKey (or null), heroLevel, heroXp, flag (the owner's colour)
 *   finish(result) -> Promise<result>   asks the server what the battle paid
 *                                       (result: stars, score, waves or damage)
 *   onClose(result|null, { replay })    back to the keep (or straight into a replay)
 */
/**
 * The figures a level shows, for keep-sprites.js to make before it starts
 * (only those): [{ key, size }]. The hero, the barracks' three kinds of
 * soldier, the towers' defenders, and every kind of the Gloom its waves
 * bring (all of them for Endless, whose waves are made as it goes), their
 * bosses, what bosses call up and what splitters split into.
 */
export function spritesFor(spec, heroKey) {
  const C = BALANCE.campaign;
  const out = [
    { key: spriteKey(heroKey, 'hero'), size: HERO_SIZE[heroKey] ?? 42 },
    { key: spriteKey('soldier', 'soldier'), size: 30 }, { key: spriteKey('soldierKnight', 'soldier'), size: 30 }, { key: spriteKey('ranger', 'soldier'), size: 30 },
    { key: spriteKey('archer', 'hero'), size: 30 }, { key: spriteKey('archerguard', 'hero'), size: 26 },
  ];
  const kinds = new Set();
  const bosses = new Set();
  const waves = Array.isArray(spec.waves) ? spec.waves : [];
  if (!waves.length || spec.kind === 'endless') for (const k of Object.keys(C.enemies)) kinds.add(k);
  for (const wave of waves) {
    for (const g of wave ?? []) {
      const kind = String(g[0]);
      if (kind.startsWith('boss:')) bosses.add(kind.slice(5)); else kinds.add(kind);
    }
  }
  if (spec.kind === 'weekly' && C.modes?.weekly?.boss) bosses.add(C.modes.weekly.boss);
  for (const b of bosses) {
    const d = C.bosses[b];
    if (!d) continue;
    out.push({ key: spriteKey(d.art, 'boss'), size: d.size });
    if (d.summon?.kind) kinds.add(d.summon.kind);
    if (d.split?.into) kinds.add(d.split.into);
  }
  for (const k of [...kinds]) if (C.enemies[k]?.split?.into) kinds.add(C.enemies[k].split.into);
  for (const k of kinds) if (C.enemies[k]) out.push({ key: spriteKey(k, 'enemy'), size: C.enemies[k].size });
  return out.filter((x) => x.key);
}

export function openCampaign(opts) {
  dispatchEvent(new CustomEvent('kindlekeep:level'));   // counted by the ?debug=1 overlay
  const P0 = readKeepPalette();
  let P = P0;
  const spec = opts.spec;
  const map = prepareLevelMap(spec);
  const info = { name: spec.name };
  const battle = createBattle({ spec, heroKey: opts.heroKey, heroLevel: opts.heroLevel, heroXp: opts.heroXp ?? 0 });
  const S = battle.state;
  const B = biome(P, spec.biome);
  let skin = worldSkin(P, spec.biome);
  // The fallen: enemies that died fall where they stood and fade (a few at a
  // time; the oldest goes first). Cleared with the level.
  const fallen = [];
  const FALL = 1.3;
  let drawClock = 0;
  const endless = spec.kind === 'endless';
  const weekly = spec.kind === 'weekly';
  const reduced = prefersReducedMotion();
  const bridges = bridgeSpots(map);

  /* --- DOM --- */
  const canvas = el('canvas', { class: 'camp__canvas', 'aria-hidden': 'true' });
  const spotsLayer = el('div', { class: 'camp__spots' });
  const menu = el('div', { class: 'camp-menu', hidden: true });
  const livesEl = el('b', { class: 'num' });
  const goldEl = el('b', { class: 'num' });
  const waveEl = el('b', { class: 'num' });
  const goldPill = el('span', { class: 'camp-pill camp-pill--gold', 'aria-label': 'Battle gold' });
  const coinSpan = el('span', { class: 'camp-pill__coin', 'aria-hidden': 'true' });
  coinSpan.innerHTML = COIN_SVG;
  goldPill.append(coinSpan, goldEl);
  const speedBtn = el('button', { class: 'camp-btn camp-btn--round', type: 'button', 'aria-label': 'Speed: normal. Play faster', text: '1×' });
  const soundBtn = el('button', { class: 'camp-btn camp-btn--round', type: 'button' });
  const pauseBtn = el('button', { class: 'camp-btn camp-btn--round', type: 'button', 'aria-label': 'Pause', text: 'II' });
  const waveBtn = el('button', { class: 'camp-wave', type: 'button' });
  const banner = el('div', { class: 'camp-banner', 'aria-live': 'polite' });
  const hint = el('div', { class: 'camp-hint', role: 'status' });
  const bar = el('div', { class: 'camp-bar' });
  const panel = el('div', { class: 'camp-panel', hidden: true });
  const bossName = el('span', { class: 'camp-boss__name' });
  const bossFill = el('span', { class: 'camp-boss__fill' });
  const bossShield = el('span', { class: 'camp-boss__shield' });
  const bossBar = el('div', { class: 'camp-boss', hidden: true, 'aria-live': 'polite' }, [bossName, el('span', { class: 'camp-boss__track' }, [bossFill, bossShield])]);
  const scoreEl = el('b', { class: 'num' });

  const hud = el('header', { class: 'camp-hud' }, [
    pauseBtn,
    el('span', { class: 'camp-pill camp-pill--lives', 'aria-label': 'Lives' }, [el('span', { class: 'camp-pill__icon', 'aria-hidden': 'true', text: '❤️' }), livesEl]),
    goldPill,
    el('span', { class: 'camp-pill', 'aria-label': 'Wave' }, [el('span', { class: 'camp-pill__icon', 'aria-hidden': 'true', text: '💀' }), waveEl]),
    weekly ? el('span', { class: 'camp-pill camp-pill--score', 'aria-label': 'Damage dealt' }, [el('span', { class: 'camp-pill__icon', 'aria-hidden': 'true', text: '⚔️' }), scoreEl]) : null,
    el('span', { class: 'camp-hud__gap' }),
    speedBtn,
    soundBtn,
  ]);

  // The hero's button, its ability, and the two spells.
  let heroBtn = null;
  let heroBar = null;
  let abilityBtn = null;
  if (S.hero) {
    const hinfo = characterInfo(S.hero.key);
    heroBar = el('span', { class: 'camp-hero__hp' }, el('span'));
    heroBtn = el('button', {
      class: 'camp-hero', type: 'button', 'aria-label': `Select ${hinfo.name}, then tap where to send them`,
    }, [characterCanvas(S.hero.key, 52, P), heroBar, el('span', { class: 'camp-hero__lv num', title: 'Campaign level', text: `${heroLevelFor(opts.heroXp ?? 0)}` })]);
    const ab = S.hero.stats.ability;
    abilityBtn = el('button', {
      class: 'camp-skill', type: 'button', 'aria-label': `${ab.name}: ${ab.blurb}`, title: `${ab.name}: ${ab.blurb}`,
    }, [el('span', { class: 'camp-skill__icon', 'aria-hidden': 'true', text: ABILITY_ICON[S.hero.key] ?? '✨' }), el('span', { class: 'camp-skill__label', text: ab.name })]);
  }
  const spellBtns = {};
  for (const key of ['meteor', 'reinforce']) {
    const sp = C.spells[key];
    spellBtns[key] = el('button', {
      class: 'camp-skill camp-skill--spell', type: 'button', 'aria-pressed': 'false', 'aria-label': `${sp.name}: pick it, then tap where`,
    }, [el('span', { class: 'camp-skill__icon', 'aria-hidden': 'true', text: SPELL_ICON[key] }), el('span', { class: 'camp-skill__label', text: sp.name })]);
  }
  // the ability and the two spells all recharge: one labelled group, like the raid's Abilities
  const skills = el('div', { class: 'camp-skills', role: 'group', 'aria-label': 'Abilities and spells: they recharge' }, [
    el('span', { class: 'camp-skills__label', 'aria-hidden': 'true', text: 'Recharge' }),
    ...[abilityBtn, spellBtns.meteor, spellBtns.reinforce].filter(Boolean),
  ]);
  bar.append(...[heroBtn].filter(Boolean), el('span', { class: 'camp-bar__gap' }), skills);

  const root = el('div', { class: 'camp', role: 'dialog', 'aria-modal': 'true', 'aria-label': `${info.name}: campaign battle` }, [
    el('div', { class: 'camp__stage' }, [canvas, spotsLayer, menu]),
    hud, bossBar, waveBtn, banner, hint, bar, panel,
  ]);
  document.body.append(root);
  if (weekly) root.classList.add('is-weekly');
  // press and hold a skill: what it does and that it recharges (keep-kit.js, as in a raid)
  const campTips = holdTips(root, { side: 'above' });
  const SPELL_WORDS = { meteor: 'Meteors rain down in a circle where you tap.', reinforce: 'Two soldiers join the fight where you tap.' };
  if (abilityBtn) {
    const ab = S.hero.stats.ability;
    campTips.arm(abilityBtn, () => [ab.name, ab.blurb, `Recharges every ${ab.cooldown}s.`]);
  }
  for (const key of Object.keys(spellBtns)) campTips.arm(spellBtns[key], () => [C.spells[key].name, SPELL_WORDS[key], `Recharges every ${C.spells[key].cooldown}s.`]);
  const ctx = canvas.getContext('2d');

  // A phone can deliver the tap that opened the battle a second time, onto
  // whatever is under the finger now. Nothing here answers for a moment.
  const openedAt = performance.now();
  root.addEventListener('click', (e) => {
    if (performance.now() - openedAt < 450) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  /* --- layout: the 400 × 720 world fitted between the HUD and the bar --- */
  const view = { s: 1, ox: 0, oy: 0, w: 1, h: 1, dpr: 1 };
  let ground = null;
  function layout() {
    if (released) return;
    const w = root.clientWidth;
    const h = root.clientHeight;
    if (!w || !h) return;
    const dpr = fitScale(w, h, canvasScale('screen'));
    const top = hud.offsetHeight;
    const bottom = bar.offsetHeight + 6;
    const s = Math.min(w / MAP_W, (h - top - bottom) / MAP_H);
    // the whole map fits (adaptive framing: it's sized to this screen); a pinch zooms in from there
    Object.assign(view, { base: s, w, h, dpr, top, room: h - top - bottom });
    applyZoom();
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    paintGround();
    placeSpots();
    if (menuSpot !== null) openMenu(menuSpot);
    // Resizing a canvas empties it: draw again now, so no frame shows it blank.
    if (!released) draw(clock);
  }
  /**
   * Pinch zoom: view.s is the fitted scale × zoom (1 to ZOOM_MAX), centred
   * on (zx, zy) in map pixels, never past the map's edges. While a pinch is
   * under way the ground layer is stretched; when it settles it's painted
   * again, sharp, for the new view.
   */
  const ZOOM_MAX = 2.6;
  let zoom = 1;
  let zx = MAP_W / 2;
  let zy = MAP_H / 2;
  let groundView = null;        // the view the ground layer was painted for
  let repaintTimer = 0;
  function applyZoom() {
    zoom = Math.max(1, Math.min(ZOOM_MAX, zoom));
    const s = view.base * zoom;
    const halfW = view.w / 2 / s;
    const halfH = view.room / 2 / s;
    zx = zoom === 1 ? MAP_W / 2 : Math.max(halfW, Math.min(MAP_W - halfW, zx));
    zy = zoom === 1 ? MAP_H / 2 : Math.max(Math.min(halfH, MAP_H / 2), Math.min(Math.max(MAP_H - halfH, MAP_H / 2), zy));
    view.s = s;
    view.ox = view.w / 2 - zx * s;
    view.oy = view.top + view.room / 2 - zy * s;
  }
  function zoomed() {
    applyZoom();
    placeSpots();
    if (menuSpot !== null) openMenu(menuSpot);
    clearTimeout(repaintTimer);
    repaintTimer = setTimeout(() => { if (!released) { paintGround(); draw(clock); } }, 220);
  }
  const area = () => ({ left: -view.ox / view.s - 4, top: -view.oy / view.s - 4, right: (view.w - view.ox) / view.s + 4, bottom: (view.h - view.oy) / view.s + 4 });
  /**
   * The ground never moves, so it's a layer: painted once per level (never
   * shared with another level), at most 1.5 device pixels per CSS pixel,
   * and stretched onto the screen canvas. It carries a marker row
   * (keep-paint.js): if iOS gives it no pixels, or takes them back later,
   * the ground is painted straight onto the screen until a layer can be
   * made again. The road never silently goes blank.
   */
  let groundDirect = false;    // no layer right now: paint the ground every frame
  let groundRetryAt = 0;       // battle clock time to try a layer again
  function paintGround() {
    if (released) return;
    // Give the old one's memory back at once; a phone has little to spare.
    if (ground) { giveBack(ground); ground = null; }
    const gk = fitScale(view.w, view.h, canvasScale('layer'));
    const layer = takeCanvas(Math.round(view.w * gk), Math.round(view.h * gk) + 1);   // + the marker row
    const g = layer.getContext('2d');
    if (g) {
      g.setTransform(view.s * gk, 0, 0, view.s * gk, view.ox * gk, view.oy * gk);
      paintMapGround(g, P, map, area());
      stampMarker(layer);
    }
    if (g && canvasAlive(layer)) {
      ground = layer;
      groundView = { s: view.s, ox: view.ox, oy: view.oy };
      groundDirect = false;
    } else {
      giveBack(layer);
      groundDirect = true;
      groundRetryAt = clock + 2;
      groundFailures += 1;
    }
  }
  let groundFailures = 0;
  // Every half second or so, make sure the layer still holds its pixels.
  let groundCheck = 0;
  function keepGroundAlive() {
    groundCheck += 1;
    if (groundDirect) {
      if (clock >= groundRetryAt) paintGround();
      return;
    }
    if (groundCheck % 30 === 0 && ground && !canvasAlive(ground)) { groundFailures += 1; paintGround(); }
  }
  const onCanvasLost = () => paintGround();
  addEventListener('kindlekeep:canvas-lost', onCanvasLost);
  const toScreen = (x, y) => ({ x: view.ox + x * view.s, y: view.oy + y * view.s });
  const toWorld = (x, y) => ({ x: (x - view.ox) / view.s, y: (y - view.oy) / view.s });

  /* --- build spots: real buttons over the pads --- */
  const spotBtns = map.spots.map((s, i) => {
    const b = el('button', { class: 'camp-spot', type: 'button', onclick: (e) => { e.stopPropagation(); openMenu(i); } });
    spotsLayer.append(b);
    return b;
  });
  function placeSpots() {
    map.spots.forEach((s, i) => {
      const p = toScreen(s.x, s.y - 14);
      const b = spotBtns[i];
      b.style.left = `${p.x}px`;
      b.style.top = `${p.y}px`;
      b.style.width = `${64 * view.s}px`;
      b.style.height = `${64 * view.s}px`;
    });
    labelSpots();
  }
  function labelSpots() {
    map.spots.forEach((s, i) => {
      const t = S.towers.get(i);
      spotBtns[i].setAttribute('aria-label', t ? `${towerStats(t.kind, t.level).name}, level ${t.level}. Open its menu` : `Empty build spot ${i + 1}. Build a tower`);
      spotBtns[i].classList.toggle('is-built', Boolean(t));
    });
  }

  /* --- the build / tower menu --- */
  let menuSpot = null;
  let rallyFor = null;
  // The reach of the option under the finger (or focused) in the build menu: what a new tower, or the next level, would cover.
  let menuPreview = null;
  function openMenu(i) {
    cancelTargeting();
    deselectHero();
    menuSpot = i;
    clear(menu);
    const tower = S.towers.get(i);
    menuPreview = tower ? null : { range: towerStats('archer', 1).range };
    // `price` is what it costs (null for free); affordability is checked live.
    const opt = (pos, icon, label, cost, action, { disabled = false, reason = '', tone = '', price = null, preview = null } = {}) => {
      const b = el('button', {
        class: `camp-menu__opt camp-menu__opt--${pos}${tone ? ` is-${tone}` : ''}`,
        type: 'button',
        'aria-label': `${label}${cost !== null ? `, ${cost} gold` : ''}`,
        'aria-disabled': disabled || (price !== null && S.gold < price) ? 'true' : 'false',
        title: disabled && reason ? reason : label,
        onclick: (e) => {
          e.stopPropagation();
          keepSound.wake();
          if (disabled) { say(reason); keepSound.play('click'); return; }
          if (price !== null && S.gold < price) { say(`You need ${price - S.gold} more gold.`); keepSound.play('click'); return; }
          action();
        },
      }, [el('span', { class: 'camp-menu__icon', 'aria-hidden': 'true', text: icon }),
        cost !== null ? el('span', { class: 'camp-menu__cost num', text: String(cost) }) : el('span', { class: 'camp-menu__cost', text: label })]);
      if (price !== null) b.dataset.price = String(price);
      if (preview) {
        const show = () => { menuPreview = preview; };
        b.addEventListener('pointerenter', show);
        b.addEventListener('pointerdown', show);
        b.addEventListener('focus', show);
      }
      menu.append(b);
      return b;
    };
    if (!tower) {
      const kinds = ['archer', 'barracks', 'mage', 'cannon'];
      const where = ['top', 'left', 'right', 'bottom'];
      kinds.forEach((kind, k) => {
        const st = towerStats(kind, 1);
        const allowed = battle.canBuild(kind);
        const preview = { range: kind === 'barracks' ? C.towers.barracks.range : st.range };
        opt(where[k], TOWER_ICON[kind], st.name, st.cost, () => act(battle.build(i, kind)), allowed
          ? { price: st.cost, preview }
          : { disabled: true, reason: `Iron challenge: ${C.towers[spec.iron].plural} only.`, preview });
      });
      menu.dataset.title = spec.iron ? `Build · ${C.towers[spec.iron].plural} only` : 'Build';
    } else {
      const st = towerStats(tower.kind, tower.level, tower.special);
      if (st.nextCost) {
        const up = towerStats(tower.kind, tower.level + 1);
        opt('top', '⬆️', `Upgrade to level ${tower.level + 1}`, st.nextCost, () => act(battle.upgrade(i)), { price: st.nextCost, tone: 'up', preview: tower.kind === 'barracks' ? null : { range: up.range } });
      } else if (st.specials.length) {
        // Level 3: the choice of two specials.
        st.specials.forEach((sp, k) => {
          opt(k ? 'right' : 'left', SPECIAL_ICON[sp.key] ?? '⭐', `${sp.name}: ${sp.blurb}`, sp.cost, () => act(battle.upgrade(i, sp.key)), { price: sp.cost, tone: 'special', preview: sp.range ? { range: sp.range } : null });
        });
      } else {
        opt('top', SPECIAL_ICON[tower.special] ?? '⭐', `${st.name}: at its best`, null, () => {}, { disabled: true, reason: 'Already at its best.' });
      }
      opt('bottom', '💰', `Sell for ${Math.round(tower.spent * C.sellBack)} gold`, Math.round(tower.spent * C.sellBack), () => act(battle.sell(i)), { tone: 'sell' });
      if (tower.kind === 'barracks') {
        opt('rally', '🚩', 'Move the rally point', null, () => { rallyFor = i; closeMenu(); say('Tap the road where the soldiers should stand.'); });
      }
      menu.dataset.title = tower.special ? st.name : st.specials.length ? `${st.name} · pick a special` : `${st.name} · level ${tower.level}`;
    }
    const at = toScreen(map.spots[i].x, map.spots[i].y - 18);
    menu.style.left = `${at.x}px`;
    menu.style.top = `${at.y}px`;
    menu.hidden = false;
    menu.querySelector('.camp-menu__opt')?.focus({ preventScroll: true });
    keepSound.play('click');
  }
  function closeMenu() {
    menuSpot = null;
    menuPreview = null;
    menu.hidden = true;
  }
  function act(result) {
    if (!result.ok) { if (result.reason) say(result.reason); return; }
    closeMenu();
    labelSpots();
  }

  /* --- hero and spells --- */
  let heroSelected = false;
  let targeting = null;   // 'meteor' | 'reinforce'
  function selectHero() {
    if (!S.hero || S.hero.dead > 0) { if (S.hero) say(`Back in ${Math.ceil(S.hero.dead)}s.`); return; }
    cancelTargeting();
    closeMenu();
    heroSelected = !heroSelected;
    heroBtn.setAttribute('aria-pressed', String(heroSelected));
    if (heroSelected) say('Tap where to send your hero.');
  }
  function deselectHero() {
    heroSelected = false;
    heroBtn?.setAttribute('aria-pressed', 'false');
  }
  function startTargeting(key) {
    closeMenu();
    deselectHero();
    if (targeting === key) { cancelTargeting(); return; }
    const sp = S.spells[key];
    if (sp.ready > 0) { say(`${C.spells[key].name} is ready in ${Math.ceil(sp.ready)}s.`); return; }
    targeting = key;
    for (const [k, b] of Object.entries(spellBtns)) b.setAttribute('aria-pressed', String(k === key));
    say(key === 'meteor' ? 'Tap where the meteors should fall.' : 'Tap the road where help should land.');
  }
  function cancelTargeting() {
    targeting = null;
    rallyFor = null;
    for (const b of Object.values(spellBtns)) b.setAttribute('aria-pressed', 'false');
  }
  heroBtn?.addEventListener('click', () => { keepSound.wake(); selectHero(); });
  abilityBtn?.addEventListener('click', () => {
    if (abilityBtn.dataset.held) return;   // a hold only showed what it does
    keepSound.wake();
    const r = battle.useAbility();
    if (!r.ok && r.reason) say(r.reason);
  });
  for (const key of Object.keys(spellBtns)) spellBtns[key].addEventListener('click', () => { if (spellBtns[key].dataset.held) return; keepSound.wake(); startTargeting(key); });

  let hintTimer = 0;
  function say(text) {
    hint.textContent = text;
    hint.classList.add('is-on');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => hint.classList.remove('is-on'), 2400);
  }

  /* --- taps on the map --- */
  let down = null;
  const pointersDown = new Set();
  const touches = new Map();   // pointer id -> { x, y }
  let pinch = null;           // { d0, z0, wx, wy }
  let pan = null;             // { x, y, zx, zy }
  let lastTap = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (performance.now() - openedAt < 450 || stopped) return;
    pointersDown.add(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* */ }
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      const r = canvas.getBoundingClientRect();
      const w = toWorld((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: zoom, wx: w.x, wy: w.y };
      down = null; pan = null;
      return;
    }
    down = { x: e.clientX, y: e.clientY };
    pan = zoom > 1 ? { x: e.clientX, y: e.clientY, zx, zy } : null;
    keepSound.wake();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      const r = canvas.getBoundingClientRect();
      zoom = pinch.z0 * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0);
      // keep the map point under the fingers' middle where it is
      const mx = (a.x + b.x) / 2 - r.left; const my = (a.y + b.y) / 2 - r.top;
      const s = view.base * Math.max(1, Math.min(ZOOM_MAX, zoom));
      zx = pinch.wx - (mx - view.w / 2) / s;
      zy = pinch.wy - (my - view.top - view.room / 2) / s;
      zoomed();
      return;
    }
    if (pan && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) {
      zx = pan.zx - (e.clientX - pan.x) / view.s;
      zy = pan.zy - (e.clientY - pan.y) / view.s;
      zoomed();
    }
  });
  canvas.addEventListener('pointercancel', (e) => { pointersDown.delete(e.pointerId); touches.delete(e.pointerId); down = null; pinch = null; pan = null; });
  canvas.addEventListener('pointerup', (e) => {
    pointersDown.delete(e.pointerId);
    touches.delete(e.pointerId);
    if (pinch) { if (touches.size < 2) pinch = null; down = null; return; }
    pan = null;
    if (stopped || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) { down = null; return; }
    down = null;
    const r = canvas.getBoundingClientRect();
    const w = toWorld(e.clientX - r.left, e.clientY - r.top);
    // a double tap on the map (not mid-spell): in close there, or back out to the whole map
    const now = performance.now();
    if (now - lastTap < 300 && !targeting) {
      lastTap = 0;
      if (zoom > 1.2) zoom = 1; else { zoom = 2; zx = w.x; zy = w.y; }
      zoomed();
      return;
    }
    lastTap = now;
    tapAt(w);
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const w = toWorld(e.clientX - r.left, e.clientY - r.top);
    zoom *= Math.exp(-e.deltaY * 0.0015);
    const s = view.base * Math.max(1, Math.min(ZOOM_MAX, zoom));
    zx = w.x - (e.clientX - r.left - view.w / 2) / s;
    zy = w.y - (e.clientY - r.top - view.top - view.room / 2) / s;
    zoomed();
  }, { passive: false });
  function tapAt(w) {
    if (S.over) return;
    if (targeting) {
      const r = battle.castSpell(targeting, w.x, w.y);
      if (r.ok) cancelTargeting(); else if (r.reason) say(r.reason);
      return;
    }
    if (rallyFor !== null) {
      const r = battle.setRally(rallyFor, w.x, w.y);
      if (r.ok) { fx({ kind: 'marker', x: w.x, y: w.y, life: 0.8, max: 0.8, color: P.roofAlt }); rallyFor = null; }
      else say(r.reason ?? 'Pick a spot nearer the barracks.');
      return;
    }
    if (heroSelected) {
      battle.moveHero(w.x, w.y);
      deselectHero();
      return;
    }
    if (S.hero && S.hero.dead <= 0 && Math.hypot(w.x - S.hero.x, w.y - S.hero.y + 14) < 26) { selectHero(); return; }
    closeMenu();
  }

  /* --- the HUD --- */
  waveBtn.addEventListener('click', () => {
    keepSound.wake();
    const r = battle.callWave();
    if (!r.ok && r.reason) say(r.reason);
  });
  let speed = 1;
  speedBtn.addEventListener('click', () => {
    speed = speed === 1 ? 2 : 1;
    speedBtn.textContent = `${speed}×`;
    speedBtn.setAttribute('aria-label', speed === 1 ? 'Speed: normal. Play faster' : 'Speed: double. Play at normal speed');
    speedBtn.classList.toggle('is-on', speed === 2);
  });
  const renderSound = () => {
    soundBtn.textContent = keepSound.on ? '🔊' : '🔇';
    soundBtn.setAttribute('aria-label', keepSound.on ? 'Sound on. Turn it off' : 'Sound off. Turn it on');
    soundBtn.setAttribute('aria-pressed', String(keepSound.on));
  };
  soundBtn.addEventListener('click', () => { keepSound.set(!keepSound.on); renderSound(); });
  renderSound();
  pauseBtn.addEventListener('click', () => (paused ? resume() : pause()));

  // ?debug=1 only: end the battle at once, or break its loop, to test what
  // happens after it.
  let debugBreak = false;
  let debugSlow = false;
  let lowNow = graphics() === 'low';
  if (new URLSearchParams(location.search).get('debug') === '1') {
    for (const [result, text] of [['won', 'Win'], ['lost', 'Lose'], ['break', 'Break'], ['slow', 'Slow']]) {
      hud.append(el('button', {
        class: 'camp-btn camp-debug', type: 'button', 'data-debug': result, text,
        onclick: () => {
          if (result === 'break') debugBreak = true;
          else if (result === 'slow') debugSlow = !debugSlow;
          else battle.debugEnd(result);
        },
      }));
    }
    // For memory tests: what this battle holds right now. Removed on close.
    window.__campDebug = {
      battle,
      state: S,
      layers: () => ({ ground, canvas }),
      counts: () => ({ enemies: S.enemies.length, projectiles: S.projectiles.length, soldiers: S.soldiers.length, towers: S.towers.size, effects: effects.length, ground: groundDirect ? 'direct' : ground ? 'layer' : 'none', groundFailures }),
    };
  }

  let shown = { lives: null, gold: null, wave: null, waveBtn: '' };
  let goldShown = S.gold;
  function renderHud(dt) {
    // Gold counts toward the real number rather than jumping.
    if (goldShown !== S.gold) {
      const diff = S.gold - goldShown;
      goldShown = Math.abs(diff) < 1 ? S.gold : goldShown + diff * Math.min(1, dt * 10);
    }
    const g = Math.round(goldShown);
    if (shown.gold !== g) { goldEl.textContent = String(g); shown.gold = g; }
    if (!menu.hidden) {
      for (const b of menu.querySelectorAll('[data-price]')) {
        const poor = S.gold < Number(b.dataset.price);
        if ((b.getAttribute('aria-disabled') === 'true') !== poor) b.setAttribute('aria-disabled', String(poor));
      }
    }
    if (shown.lives !== S.lives) {
      if (shown.lives !== null && S.lives < shown.lives) { livesEl.parentElement.classList.remove('is-hurt'); void livesEl.offsetWidth; livesEl.parentElement.classList.add('is-hurt'); }
      livesEl.textContent = String(S.lives); shown.lives = S.lives;
    }
    const w = endless ? `${Math.max(1, S.wave)}` : `${Math.max(1, S.wave)}/${S.waves}`;
    if (shown.wave !== w) { waveEl.textContent = w; shown.wave = w; }
    if (weekly) {
      const dmg = Math.round(S.stats.bossDamage);
      if (shown.score !== dmg) { scoreEl.textContent = dmg.toLocaleString(); shown.score = dmg; }
    }
    const boss = S.enemies.find((e) => e.def.boss && e.hp > 0);
    if (boss) {
      bossBar.hidden = false;
      if (bossName.textContent !== boss.def.name) bossName.textContent = boss.def.name;
      bossFill.style.transform = `scaleX(${Math.max(0, boss.hp / boss.max).toFixed(3)})`;
      bossShield.style.transform = `scaleX(${boss.shieldMax ? Math.max(0, boss.shield / boss.shieldMax).toFixed(3) : 0})`;
      bossBar.classList.toggle('is-under', Boolean(boss.under));
      bossBar.classList.toggle('is-enraged', Boolean(boss.enraged));
    } else if (!bossBar.hidden) bossBar.hidden = true;

    // The wave button: start, then a countdown with the early bonus.
    let label = '';
    let state = 'hidden';
    if (!S.over && S.wave === 0) { label = 'Start the battle'; state = 'start'; waveBtn.removeAttribute('aria-label'); }
    else if (!S.over && !S.queue.length && S.wave < S.waves && battle.nextWaveIn() !== null) {
      const secs = Math.ceil(battle.nextWaveIn());
      label = `${secs}s · +${battle.earlyBonus()}`;
      waveBtn.setAttribute('aria-label', `Call the next wave now for ${battle.earlyBonus()} bonus gold. It comes by itself in ${secs} seconds`);
      state = 'next';
    }
    if (shown.waveBtn !== `${state}:${label}`) {
      shown.waveBtn = `${state}:${label}`;
      waveBtn.hidden = state === 'hidden';
      waveBtn.dataset.state = state;
      clear(waveBtn).append(
        el('span', { class: 'camp-wave__icon', 'aria-hidden': 'true', text: state === 'start' ? '⚔️' : '💀' }),
        el('span', { text: label }),
      );
    }

    // cooldowns
    const cd = (btn, left, total) => {
      const k = total ? Math.max(0, Math.min(1, left / total)) : 0;
      btn.style.setProperty('--cd', k.toFixed(3));
      btn.classList.toggle('is-ready', k === 0);
      btn.dataset.secs = k > 0 ? String(Math.ceil(left)) : '';
    };
    if (S.hero) {
      cd(abilityBtn, S.hero.dead > 0 ? S.hero.ability ?? 0 : S.hero.ability ?? 0, S.hero.abilityTotal);
      heroBar.firstChild.style.transform = `scaleX(${Math.max(0, S.hero.hp / S.hero.max).toFixed(3)})`;
      heroBtn.classList.toggle('is-down', S.hero.dead > 0);
      heroBtn.dataset.secs = S.hero.dead > 0 ? String(Math.ceil(S.hero.dead)) : '';
    }
    for (const key of Object.keys(spellBtns)) cd(spellBtns[key], S.spells[key].ready, S.spells[key].total);
  }

  /* --- effects --- */
  const effects = [];
  // Caps, so a big fight can't grow without end: past them the oldest goes
  // first. Low graphics halves them and skips the purely decorative kinds.
  const FX_CAP = { high: 300, low: 120 };
  const KIND_CAP = { text: 40, coin: 40, debris: 80, smoke: 60, spark: 80, fire: 60, heal: 30 };
  const LOW_SKIP = new Set(['smoke', 'debris']);
  function fx(...list) {
    if (released) return;
    const low = lowNow;
    const cap = low ? FX_CAP.low : FX_CAP.high;
    for (const e of list) {
      if (low && LOW_SKIP.has(e.kind)) continue;
      const kindCap = KIND_CAP[e.kind];
      if (kindCap !== undefined) {
        let n = 0;
        let first = -1;
        for (let i = 0; i < effects.length; i += 1) {
          if (effects[i].kind !== e.kind) continue;
          if (first < 0) first = i;
          n += 1;
        }
        if (n >= (low ? kindCap >> 1 : kindCap)) effects.splice(first, 1);
      }
      if (effects.length >= cap) effects.shift();
      effects.push(e);
    }
  }
  let shake = 0;
  let slowmo = 0;
  const goldTarget = () => {
    const r = coinSpan.getBoundingClientRect();
    const rr = root.getBoundingClientRect();
    return toWorld(r.left + r.width / 2 - rr.left, r.top + r.height / 2 - rr.top);
  };
  function puff(x, y, n, size, color, spread = 14) {
    for (let i = 0; i < n; i += 1) {
      fx({ kind: 'smoke', x: x + (Math.random() - 0.5) * spread, y: y + (Math.random() - 0.5) * spread * 0.6, vx: (Math.random() - 0.5) * 20, vy: -10 - Math.random() * 20, life: 0.8 + Math.random() * 0.6, max: 1.4, size, color });
    }
  }
  function explosion(x, y, r, big) {
    fx({ kind: 'flash', x, y: y - 6, life: 0.35, max: 0.35, size: r * 1.3 });
    fx({ kind: 'ring', x, y, life: 0.45, max: 0.45, size: r * 1.4, color: P.fireCore });
    for (let i = 0; i < (big ? 10 : 5); i += 1) {
      fx({ kind: 'fire', x: x + (Math.random() - 0.5) * r * 0.8, y: y - Math.random() * 10, vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 30, life: 0.4 + Math.random() * 0.3, max: 0.7, size: 8 + Math.random() * (big ? 12 : 6) });
    }
    if (!reduced) {
      for (let i = 0; i < (big ? 12 : 6); i += 1) {
        const a = Math.random() * Math.PI * 2;
        const v = 60 + Math.random() * 120;
        fx({ kind: 'debris', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6, z: 4, vz: 80 + Math.random() * 140, life: 0.9, max: 0.9, size: 1.6 + Math.random() * 2.4, spin: Math.random() - 0.5, color: Math.random() < 0.5 ? P.stoneDark : P.dirtDark });
      }
      for (let i = 0; i < (big ? 14 : 6); i += 1) {
        const a = Math.random() * Math.PI * 2;
        const v = 80 + Math.random() * 160;
        fx({ kind: 'spark', x, y: y - 8, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, life: 0.35, max: 0.35 });
      }
    }
    puff(x, y - 6, big ? 8 : 4, big ? 20 : 12, P.stoneDark, r);
    shake = Math.max(shake, big ? 7 : 3);
  }
  function number(x, y, amount, type, armored) {
    const color = type === 'magic' ? P.flower3 : armored ? P.stone : P.white;
    fx({ kind: 'text', x: x + (Math.random() - 0.5) * 10, y, life: 0.9, max: 0.9, text: String(amount), size: Math.min(20, 10 + amount / 10), color });
  }
  function coins(x, y, gold) {
    const n = Math.min(6, 1 + Math.round(gold / 6));
    for (let i = 0; i < n; i += 1) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
      const v = 40 + Math.random() * 50;
      fx({ kind: 'coin', x, y, vx: Math.cos(a) * v, vy: 0, z: 6, vz: 120 + Math.random() * 80, life: 1.1 + i * 0.05, max: 1.1 + i * 0.05, fly: null });
    }
  }

  function react(ev) {
    switch (ev.type) {
      case 'shot':
        keepSound.play(ev.kind === 'ball' ? 'cannon' : ev.kind === 'orb' || ev.kind === 'spark' || ev.kind === 'light' ? 'magic' : 'arrow', { gap: 0.06, volume: 0.6 });
        if (ev.kind === 'ball') { puff(ev.x, ev.y, 3, 9, P.stoneLight, 6); shake = Math.max(shake, 1.2); }
        if (ev.kind === 'orb') fx({ kind: 'flash', x: ev.x, y: ev.y, life: 0.2, max: 0.2, size: 14, color: P.magic });
        break;
      case 'hit':
        number(ev.x, ev.y, ev.amount, ev.type, ev.armored);
        break;
      case 'impact':
        if (ev.kind === 'orb' || ev.kind === 'spark' || ev.kind === 'light') {
          fx({ kind: 'flash', x: ev.x, y: ev.y, life: 0.25, max: 0.25, size: 18, color: ev.kind === 'light' ? P.glow : P.magic });
          fx({ kind: 'ring', x: ev.x, y: ev.y + 10, life: 0.3, max: 0.3, size: 20, color: P.magic });
        } else {
          for (let i = 0; i < 3; i += 1) fx({ kind: 'spark', x: ev.x, y: ev.y, vx: (Math.random() - 0.5) * 120, vy: -Math.random() * 90, life: 0.22, max: 0.22, color: P.white });
        }
        keepSound.play('hit', { gap: 0.05, volume: 0.5 });
        break;
      case 'explode':
        explosion(ev.x, ev.y, ev.r, ev.big);
        keepSound.play(ev.big ? 'boom' : 'cannon', { gap: 0.08 });
        if (ev.big) shake = Math.max(shake, 9);
        break;
      case 'death': {
        if (!ev.flying) {
          const def = enemyDef(ev.kind);
          if (fallen.length >= (lowNow ? 8 : 20)) fallen.shift();
          fallen.push({ art: def.boss ? def.art : ENEMY_ART[ev.kind] ?? ev.kind, sk: def.boss ? spriteKey(def.art, 'boss') : spriteKey(ev.kind, 'enemy'), x: ev.x, y: ev.y, size: def.size, facing: ev.facing || 1, at: drawClock, seed: fallen.length });
        }
        coins(ev.x, ev.y - 10, ev.gold);
        puff(ev.x, ev.y - 8, ev.boss ? 14 : 5, ev.boss ? 26 : 11, P.gloomDark, ev.boss ? 40 : 12);
        fx({ kind: 'text', x: ev.x, y: ev.y - 30, life: 1, max: 1, text: `+${ev.gold}`, size: 13, color: P.gold });
        keepSound.play('death', { gap: 0.05, volume: 0.6 });
        if (ev.boss) { explosion(ev.x, ev.y, 70, true); shake = 14; }
        break;
      }
      case 'leak':
        keepSound.play('leak');
        shake = Math.max(shake, 4);
        fx({ kind: 'text', x: ev.x, y: ev.y - 26, life: 1.2, max: 1.2, text: `−${ev.lives} ❤`, size: 16, color: P.btnRed });
        break;
      case 'wave':
        showBanner(ev.boss ? 'The Bog Tyrant comes!' : `Wave ${ev.n}`, ev.boss ? 'boss' : '');
        keepSound.play('wave');
        break;
      case 'early':
        fx({ kind: 'text', x: MAP_W / 2, y: 90, life: 1.3, max: 1.3, text: `+${ev.gold} gold`, size: 18, color: P.gold });
        keepSound.play('coin');
        break;
      case 'build':
      case 'upgrade':
        puff(ev.x, ev.y, 8, 16, P.dirtLight, 40);
        fx({ kind: 'ring', x: ev.x, y: ev.y, life: 0.5, max: 0.5, size: 44, color: P.btnGold });
        keepSound.play(ev.type);
        break;
      case 'sell':
        puff(ev.x, ev.y, 8, 16, P.dirtLight, 40);
        coins(ev.x, ev.y - 20, ev.gold / 4);
        keepSound.play('sell');
        break;
      case 'ability':
        if (ev.r) {
          fx({ kind: 'ring', x: ev.x, y: ev.y, life: 0.6, max: 0.6, size: ev.r * 1.25, color: ev.key === 'healer' ? P.leafLight : ev.key === 'golem' ? P.leaf : P.fire });
          if (ev.key === 'knight') explosion(ev.x, ev.y, ev.r, true);
          if (ev.key === 'golem') puff(ev.x, ev.y, 10, 16, P.leafDark, ev.r);
        }
        if (ev.key === 'scout' || ev.key === 'rogue') fx({ kind: 'charge', x: ev.from.x, y: ev.from.y, x2: ev.x, y2: ev.y, life: 0.3, max: 0.3 });
        keepSound.play('ability');
        shake = Math.max(shake, 4);
        break;
      case 'lightning':
        fx({ kind: 'bolt', chain: ev.chain, life: 0.35, max: 0.35 });
        keepSound.play('zap');
        break;
      case 'charge':
        fx({ kind: 'charge', x: ev.x1, y: ev.y1, x2: ev.x2, y2: ev.y2, life: 0.4, max: 0.4 });
        puff(ev.x2, ev.y2, 6, 14, P.dirtLight, 30);
        break;
      case 'throw':
        keepSound.play('arrow');
        break;
      case 'spell':
        keepSound.play(ev.key === 'meteor' ? 'meteor' : 'build');
        if (ev.key === 'reinforce') fx({ kind: 'ring', x: ev.x, y: ev.y, life: 0.6, max: 0.6, size: 40, color: P.roofAlt });
        break;
      case 'heal':
        for (let i = 0; i < 8; i += 1) fx({ kind: 'heal', x: ev.x + (Math.random() - 0.5) * 60, y: ev.y - Math.random() * 20, life: 0.9, max: 0.9 });
        keepSound.play('heal');
        break;
      case 'hex':
        fx({ kind: 'ring', x: ev.x, y: ev.y, life: 0.5, max: 0.5, size: ev.r, color: P.magic });
        break;
      case 'clash':
        for (let i = 0; i < 2; i += 1) fx({ kind: 'spark', x: ev.x, y: ev.y, vx: (Math.random() - 0.5) * 140, vy: -Math.random() * 100, life: 0.2, max: 0.2, color: P.white });
        keepSound.play('clash', { gap: 0.08, volume: 0.5 });
        if (ev.heavy) shake = Math.max(shake, 2);
        break;
      case 'heroDown':
        puff(ev.x, ev.y, 6, 14, P.stoneLight);
        say('Your hero is down. Back soon.');
        break;
      case 'heroBack':
        fx({ kind: 'ring', x: ev.x, y: ev.y, life: 0.6, max: 0.6, size: 36, color: P.btnGold });
        break;
      case 'heroMove':
        fx({ kind: 'marker', x: ev.x, y: ev.y, life: 0.8, max: 0.8 });
        break;
      case 'poof':
        puff(ev.x, ev.y, 4, 10, P.stoneLight);
        break;
      case 'lastKill':
        if (!reduced) slowmo = C.slowMo.seconds;
        break;
      case 'boss':
        showBanner(`${ev.name} approaches!`, 'boss');
        shake = Math.max(shake, 8);
        keepSound.play('wave');
        break;
      case 'mutation':
        showBanner(`Mutation: ${ev.mutation.name}`, 'boss');
        say(ev.mutation.blurb);
        keepSound.play('ability');
        break;
      case 'shieldBreak':
        fx({ kind: 'ring', x: ev.x, y: ev.y, life: 0.4, max: 0.4, size: 30, color: P.gem });
        for (let i = 0; i < 6; i += 1) fx({ kind: 'spark', x: ev.x, y: ev.y, vx: (Math.random() - 0.5) * 160, vy: -Math.random() * 120, life: 0.35, max: 0.35, color: P.gem });
        keepSound.play('zap', { volume: 0.6 });
        break;
      case 'shieldUp':
        fx({ kind: 'ring', x: ev.x, y: ev.y - 20, life: 0.6, max: 0.6, size: 60, color: P.gem });
        say('Its shield is back up. Magic breaks shields twice as fast.');
        break;
      case 'split':
        puff(ev.x, ev.y - 6, 5, 12, skin?.gloom ?? P.gloom, 16);
        break;
      case 'burrow':
      case 'surface':
        puff(ev.x, ev.y, 6, 12, B.roadDark, 18);
        for (let i = 0; i < 5; i += 1) fx({ kind: 'debris', x: ev.x, y: ev.y, vx: (Math.random() - 0.5) * 120, vy: (Math.random() - 0.5) * 60, z: 2, vz: 60 + Math.random() * 80, life: 0.7, max: 0.7, size: 1.6 + Math.random() * 1.6, spin: Math.random() - 0.5, color: B.roadDark });
        break;
      case 'summon':
        fx({ kind: 'ring', x: ev.x, y: ev.y, life: 0.6, max: 0.6, size: ev.r * 1.5, color: P.magic });
        break;
      case 'enrage':
        showBanner(`${ev.name} is enraged!`, 'boss');
        fx({ kind: 'flash', x: ev.x, y: ev.y - 30, life: 0.5, max: 0.5, size: 60, color: P.fire });
        shake = Math.max(shake, 6);
        break;
      case 'freeze':
        fx({ kind: 'bolt', chain: [{ x1: ev.from.x, y1: ev.from.y - 50, x2: ev.x, y2: ev.y - 30 }], life: 0.4, max: 0.4 });
        fx({ kind: 'ring', x: ev.x, y: ev.y, life: 0.6, max: 0.6, size: 40, color: P.waterLight });
        say('A tower is frozen for a moment.');
        keepSound.play('zap');
        break;
      case 'won':
        endIn = 1.6;
        showBanner(weekly ? 'The boss has gone' : 'Victory!', 'win');
        keepSound.play('win');
        break;
      case 'lost':
        endIn = 1.2;
        showBanner(endless ? `Survived ${battle.score()} waves` : 'The keep has fallen', 'lose');
        keepSound.play('lose');
        break;
      default: break;
    }
  }

  let bannerTimer = 0;
  function showBanner(text, tone) {
    banner.textContent = text;
    banner.dataset.tone = tone;
    banner.classList.remove('is-on');
    void banner.offsetWidth;
    banner.classList.add('is-on');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => banner.classList.remove('is-on'), 2200);
  }

  function stepEffects(dt) {
    const target = goldTarget();
    for (const e of effects) {
      e.life -= dt;
      if (e.kind === 'coin') {
        if (e.fly) {
          e.fly.t = Math.min(1, e.fly.t + dt * 2.2);
          const k = e.fly.t * e.fly.t;
          e.x = e.fly.x + (target.x - e.fly.x) * k;
          e.y = e.fly.y + (target.y - e.fly.y) * k - Math.sin(e.fly.t * Math.PI) * 40;
          e.z = 0;
          if (e.fly.t >= 1) {
            e.life = 0;
            goldPill.classList.remove('is-bump'); void goldPill.offsetWidth; goldPill.classList.add('is-bump');
            keepSound.play('coin', { gap: 0.07, volume: 0.5 });
          }
          continue;
        }
        e.x += e.vx * dt;
        e.vx *= 0.96;
        e.z += e.vz * dt;
        e.vz -= 520 * dt;
        if (e.z < 0) { e.z = 0; e.vz = -e.vz * 0.4; }
        if (e.life < e.max - 0.55) { e.fly = { x: e.x, y: e.y - e.z, t: 0 }; e.life = 1; }
        continue;
      }
      if (e.vx !== undefined) { e.x += e.vx * dt; e.y += (e.vy ?? 0) * dt; }
      if (e.kind === 'debris') {
        e.z += e.vz * dt;
        e.vz -= 600 * dt;
        if (e.z < 0) { e.z = 0; e.vz = -e.vz * 0.35; e.vx *= 0.6; e.vy *= 0.6; }
      }
      if (e.kind === 'spark') e.vy += 400 * dt;
    }
    // Drop the spent ones in place: no new array every frame.
    let keep = 0;
    for (let i = 0; i < effects.length; i += 1) if (effects[i].life > 0) effects[keep++] = effects[i];
    effects.length = keep;
  }

  /* --- drawing --- */
  const pool = [];      // draw-list entries, reused every frame
  const queued = [];    // this frame's entries, in drawing order
  const byFoot = (a, b) => a.y - b.y;
  function queue(y, kind, ref) {
    let it = pool[queued.length];
    if (!it) { it = { y: 0, kind: '', ref: null }; pool.push(it); }
    it.y = y; it.kind = kind; it.ref = ref;
    queued.push(it);
  }

  function draw(t) {
    if (released) return;
    const c = ctx;
    lowNow = graphics() === 'low';
    beginFrame(4);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    let sx = 0;
    let sy = 0;
    if (shake > 0.1 && !reduced) {
      sx = (Math.random() - 0.5) * shake;
      sy = (Math.random() - 0.5) * shake;
    }
    keepGroundAlive();
    if (ground?.width && groundView && (groundView.s !== view.s || groundView.ox !== view.ox || groundView.oy !== view.oy)) {
      // mid-pinch: the layer painted for another view, stretched onto this one until it's painted again
      const g = groundView;
      const r = view.s / g.s;
      const gk = (ground.height - 1) / view.h;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.fillStyle = rgba(B.grass ?? P.grass);
      c.fillRect(0, 0, canvas.width, canvas.height);
      c.drawImage(ground, 0, 0, ground.width, ground.height - 1,
        (view.ox - g.ox * r + sx) * view.dpr, (view.oy - g.oy * r + sy) * view.dpr, (ground.width / gk) * r * view.dpr, (view.h) * r * view.dpr);
    } else if (ground?.width) {
      // The layer, without its marker row.
      c.drawImage(ground, 0, 0, ground.width, ground.height - 1, sx * view.dpr, sy * view.dpr, canvas.width, canvas.height);
    } else {
      // No layer to be had: paint the ground straight on, every frame.
      c.setTransform(view.s * view.dpr, 0, 0, view.s * view.dpr, (view.ox + sx) * view.dpr, (view.oy + sy) * view.dpr);
      paintMapGround(c, P, map, area());
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    const k = view.s * view.dpr;
    c.setTransform(k, 0, 0, k, (view.ox + sx) * view.dpr, (view.oy + sy) * view.dpr);
    const bucket = bucketFor(k);

    drawRiverShimmer(c, P, map.river, t, B.river);
    for (const b of bridges) drawBridge(c, P, b);
    if (map.cracks.length) drawCrackGlow(c, P, map.cracks, t);

    // ranges under everything that stands up
    if (menuSpot !== null) {
      const tw = S.towers.get(menuSpot);
      const s = map.spots[menuSpot];
      if (tw) {
        const st = towerStats(tw.kind, tw.level, tw.special);
        drawRange(c, P, s.x, s.y, tw.kind === 'barracks' ? C.towers.barracks.range : st.range, C.depth, P.white);
        if (tw.rally) drawRange(c, P, tw.rally.x, tw.rally.y, 14, C.depth, P.roofAlt);
        if (menuPreview?.range && menuPreview.range !== st.range) drawRange(c, P, s.x, s.y, menuPreview.range, C.depth, P.btnGold);
      } else if (menuPreview?.range) {
        // a tower not built yet: the reach of the one under the finger
        drawRange(c, P, s.x, s.y, menuPreview.range, C.depth, P.btnGold);
      }
    }
    if (rallyFor !== null) {
      const s = map.spots[rallyFor];
      drawRange(c, P, s.x, s.y, C.towers.barracks.range, C.depth, P.roofAlt);
    }
    if (heroSelected && S.hero) drawRange(c, P, S.hero.x, S.hero.y, 16, C.depth, P.btnGold);

    // Everything that stands up, sorted by its foot. The entries are pooled
    // and reused, so a frame allocates nothing here.
    queued.length = 0;
    const A = area();
    for (const tr of map.trees) {
      if (tr.x < A.left - 40 || tr.x > A.right + 40 || tr.y < A.top - 10 || tr.y > A.bottom + 70) continue;
      queue(tr.y, 'tree', tr);
    }
    queue(map.gate.y + 30, 'gate', null);
    for (const tw of S.towers.values()) queue(tw.y + 18, 'tower', tw);
    for (const e of S.enemies) queue(e.y + (e.def.flying ? 30 : 0), 'enemy', e);
    drawClock = t;
    for (let i = fallen.length - 1; i >= 0; i -= 1) if (t - fallen[i].at > FALL) fallen.splice(i, 1);
    for (const f of fallen) queue(f.y - 1, 'fallen', f);
    for (const s of S.soldiers) if (!s.dead) queue(s.y, 'soldier', s);
    if (S.hero) queue(S.hero.y, 'hero', S.hero);
    queued.sort(byFoot);
    for (const it of queued) {
      switch (it.kind) {
        case 'tree': drawTree(c, P, it.ref, t, bucket, reduced); break;
        case 'gate': drawGate(c, t, k); break;
        case 'tower': drawTower(c, it.ref, t, k); break;
        case 'enemy': drawEnemy(c, it.ref, t); break;
        case 'fallen': drawFallen(c, it.ref, t); break;
        case 'soldier': drawSoldier(c, it.ref, t); break;
        case 'hero': drawHero(c, it.ref, t); break;
        default: break;
      }
      it.ref = null;   // hold nothing from frame to frame
    }

    for (const p of S.projectiles) drawProjectile(c, P, p);
    for (const e of effects) drawEffect(c, P, e);
    drawEntrance(c, P, map, t, area(), S.wave === 0 || (battle.nextWaveIn() !== null && battle.nextWaveIn() < 8));

    if (slowmo > 0 && !reduced) {
      // a soft vignette while time slows
      c.setTransform(1, 0, 0, 1, 0, 0);
      const g = c.createRadialGradient(canvas.width / 2, canvas.height / 2, canvas.width * 0.3, canvas.width / 2, canvas.height / 2, canvas.width * 0.9);
      g.addColorStop(0, rgba(P.outline, 0));
      g.addColorStop(1, rgba(P.outline, 0.35 * Math.min(1, slowmo * 2)));
      c.fillStyle = g;
      c.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  function drawGate(c, t, k) {
    c.save();
    c.translate(map.gate.x, map.gate.y);
    c.scale(0.62, 0.62);
    drawTowerArt(c, 'townhall', { x: -64, y: -50, w: 128, d: 99.84 }, P, 4, { t, flag: opts.flag ?? rgba(P.accent), scale: k * 0.62 / view.dpr, dpr: view.dpr });
    c.restore();
  }

  function drawTower(c, tw, t, k) {
    const [type, levels] = TOWER_ART[tw.kind];
    const level = levels[Math.min(3, tw.level) - 1];
    c.save();
    c.translate(tw.x, tw.y);
    c.scale(0.72, 0.72);
    const attack = tw.attackT > 0 ? 1 - tw.attackT / 0.5 : null;
    drawTowerArt(c, type, { x: -32, y: -30, w: 64, d: 49.92 }, P, level, {
      t, scale: k * 0.72 / view.dpr, dpr: view.dpr, aim: tw.aim, recoil: tw.recoil, attack,
      // the archer up top: the same 3D figure as everywhere else
      figure: (cc, key, x, y, size, PP, opt) => figure(cc, key, spriteKey(key, 'hero'), x, y, size, opt),
    });
    c.restore();
    if (tw.special) {
      // a special's pennant, high over the tower
      const col = P[SPECIAL_COLOUR[tw.special]] ?? P.gold;
      const top = tw.y - 92;
      c.save();
      c.strokeStyle = rgba(P.outline); c.lineWidth = 2.4;
      c.beginPath(); c.moveTo(tw.x + 14, top + 26); c.lineTo(tw.x + 14, top); c.stroke();
      const wave = Math.sin(t * 5 + tw.x) * 1.6;
      c.beginPath(); c.moveTo(tw.x + 15, top); c.lineTo(tw.x + 30, top + 4 + wave); c.lineTo(tw.x + 15, top + 10); c.closePath();
      c.fillStyle = rgba(col); c.fill(); c.lineWidth = 1.2; c.stroke();
      c.restore();
      if (!lowNow) blob(c, tw.x, tw.y - 40, 30, 30, col, 0.12 + Math.sin(t * 2 + tw.x) * 0.04);
    }
    if (tw.frozen > 0) {
      c.save();
      c.globalAlpha = Math.min(1, tw.frozen) * 0.75;
      if (!lowNow) blob(c, tw.x, tw.y - 30, 34, 46, P.waterLight, 0.6);
      for (let i = 0; i < 5; i += 1) {
        const x = tw.x - 18 + i * 9;
        c.beginPath(); c.moveTo(x, tw.y - 4); c.lineTo(x + 3, tw.y - 22 - (i % 2) * 10); c.lineTo(x + 6, tw.y - 4); c.closePath();
        c.fillStyle = rgba(P.white, 0.85); c.fill(); c.lineWidth = 1; c.strokeStyle = rgba(P.waterLight); c.stroke();
      }
      c.restore();
    }
  }

  function drawEnemy(c, e, t) {
    const def = e.def;
    const size = def.size;
    if (e.under) {
      // underground: a mound of earth moving along the road
      const wob = Math.sin(t * 14 + e.seed) * 1.5;
      if (!lowNow) blob(c, e.x, e.y, size * 0.55, size * 0.22, P.outline, 0.3);
      c.beginPath(); c.ellipse(e.x, e.y - 3, size * 0.45 + wob, size * 0.2, 0, Math.PI, 0); c.closePath();
      c.fillStyle = rgba(B.roadDark); c.fill(); c.lineWidth = 1.2; c.strokeStyle = rgba(P.outline); c.stroke();
      return;
    }
    const art = def.boss ? def.art : ENEMY_ART[e.kind] ?? e.kind;
    const held = e.blocker && e.attackT > 0;
    // a big blow staggers it for a moment (bosses don't flinch)
    const anim = e.stun > 0 || e.root > 0 ? 'idle' : held || e.attackT > 0 ? 'attack' : e.flash > 0.7 && !def.boss ? 'hit' : 'walk';
    const phase = e.attackT > 0 ? 1 - e.attackT / 0.4 : anim === 'hit' ? (1 - e.flash) / 0.3 : 0;
    const y = e.y - e.z;
    if (e.z > 0 && !lowNow) blob(c, e.x, e.y, size * 0.4, size * 0.14, P.outline, 0.3);
    const sk = def.boss ? spriteKey(def.art, 'boss') : spriteKey(e.kind, 'enemy');
    const opt = { t, anim, phase, seed: e.seed, facing: faceOf(e), shadow: e.z <= 0, skin, heading: headingOf(e) };
    if (def.boss && e.enraged && !lowNow) blob(c, e.x, y - size * 0.5, size * 0.8, size * 0.8, P.fire, 0.35 + Math.sin(t * 8) * 0.1);
    if (sk && !lowNow) blob(c, e.x, e.y, size * 0.36, size * 0.13, P.outline, 0.28);   // a sprite's own shadow on the road
    figure(c, art, sk, e.x, y, size, opt);
    if (e.flash > 0.05) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = e.flash * 0.65;
      figure(c, art, sk, e.x, y, size, { ...opt, shadow: false });
      c.restore();
    }
    drawStatus(c, P, e, e.x, y, t, size);
    const barY = y - size * (def.flying ? 1.55 : 1.12);
    if (!def.boss) drawHealth(c, P, e.x, barY, e.hp, e.max, 22);
  }

  // The world's number for the Gloom's tint in the sprite sheets (keep-sprites.js)
  const WORLD = spec.world ?? 1;
  /**
   * A figure from its 3D sprite sheet (keep-sprites.js), or the painted one
   * until there is one: the same signature as drawCharacter, plus the
   * sprite key and, for something on the move, the way it's heading.
   */
  function figure(c, art, sk, x, y, size, opt) {
    if (sk && drawFigure(c, sk, WORLD, x, y, size, opt)) return;
    drawCharacter(c, art, x, y, size, P, opt);
  }
  /** Where something is heading on screen (eased, kept on it, for drawing only). */
  function headingOf(o) {
    const dx = o.x - (o.hx ?? o.x);
    const dy = o.y - (o.hy ?? o.y);
    o.hx = o.x; o.hy = o.y;
    o.vx = (o.vx ?? 0) * 0.82 + dx * 0.18;
    o.vy = (o.vy ?? 0) * 0.82 + dy * 0.18;
    return Math.abs(o.vx) + Math.abs(o.vy) > 0.02 ? { x: o.vx, y: o.vy } : null;
  }
  /** The way a figure faces, turned gradually (kept on it, for drawing only): never a flip. */
  function faceOf(o) {
    const f = (o.shownFace ?? o.facing ?? 1) + ((o.facing || 1) - (o.shownFace ?? o.facing ?? 1)) * 0.22;
    o.shownFace = f;
    return Math.abs(f) < 0.3 ? 0.3 * (Math.sign(o.facing) || 1) : f;
  }

  /** An enemy that died: the figure's own fall, then a fade. */
  function drawFallen(c, f, t) {
    const p = (t - f.at) / FALL;
    if (p < 0 || p >= 1) return;
    c.save();
    if (p > 0.7) c.globalAlpha = 1 - (p - 0.7) / 0.3;
    figure(c, f.art, f.sk, f.x, f.y, f.size, { t, anim: 'die', phase: Math.min(1, p * 1.15), seed: f.seed, facing: f.facing, shadow: false, skin });
    c.restore();
  }

  function drawSoldier(c, s, t) {
    const drop = s.drop > 0 ? s.drop * 90 : 0;
    const anim = s.attackT > 0 ? 'attack' : s.flash > 0.35 ? 'hit' : s.moving ? 'walk' : 'idle';
    const phase = s.attackT > 0 ? 1 - s.attackT / 0.45 : anim === 'hit' ? 1 - s.flash : 0;
    const face = faceOf(s);
    const sk = spriteKey(s.kind, 'soldier');
    const heading = s.moving ? headingOf(s) : null;
    if (sk && !lowNow) blob(c, s.x, s.y, 11, 4, P.outline, 0.28);
    figure(c, s.kind, sk, s.x, s.y - drop, 30, { t, anim, phase, seed: s.id, facing: face, heading });
    if (s.flash > 0.05) {
      c.save(); c.globalCompositeOperation = 'lighter'; c.globalAlpha = s.flash * 0.5;
      figure(c, s.kind, sk, s.x, s.y - drop, 30, { t, anim, phase, seed: s.id, facing: face, shadow: false, heading });
      c.restore();
    }
    drawHealth(c, P, s.x, s.y - 30, s.hp, s.max, 18, P.positive);
  }

  function drawHero(c, h, t) {
    const size = HERO_SIZE[h.key] ?? 42;
    if (h.dead > 0) {
      // a little grave marker with the time until it's back
      c.beginPath(); c.moveTo(h.x - 7, h.y); c.lineTo(h.x - 7, h.y - 14); c.arc(h.x, h.y - 14, 7, Math.PI, 0); c.lineTo(h.x + 7, h.y); c.closePath();
      c.fillStyle = rgba(P.stone); c.fill(); c.lineWidth = 1.4; c.strokeStyle = rgba(P.outline); c.stroke();
      gameText(c, String(Math.ceil(h.dead)), h.x, h.y - 26, 12, rgba(P.white), P);
      return;
    }
    // a gold ring marks the hero
    c.save();
    c.beginPath(); c.ellipse(h.x, h.y, 17, 8, 0, 0, Math.PI * 2);
    c.lineWidth = heroSelected ? 3 : 2;
    c.strokeStyle = rgba(P.btnGold, heroSelected ? 0.95 : 0.6);
    c.stroke();
    c.restore();
    const anim = h.attackT > 0 ? 'attack' : h.flash > 0.35 ? 'hit' : h.moving ? 'walk' : 'idle';
    const phase = h.attackT > 0 ? 1 - h.attackT / 0.5 : anim === 'hit' ? 1 - h.flash : 0;
    const face = faceOf(h);
    const sk = spriteKey(h.key, 'hero');
    const heading = h.moving ? headingOf(h) : null;
    figure(c, h.key, sk, h.x, h.y, size, { t, anim, phase, seed: 3, facing: face, heading });
    if (h.flash > 0.05) {
      c.save(); c.globalCompositeOperation = 'lighter'; c.globalAlpha = h.flash * 0.5;
      figure(c, h.key, sk, h.x, h.y, size, { t, anim, phase, seed: 3, facing: face, shadow: false, heading });
      c.restore();
    }
    drawHealth(c, P, h.x, h.y - size * 1.12, h.hp, h.max, 28, P.positive);
  }

  /* --- the loop --- */
  let paused = false;
  let endIn = null;
  let ended = false;
  let raf = 0;
  let last = 0;
  let clock = 0;
  let stopped = false;
  let crashed = false;
  // Frame-rate watch: below SLOW_FPS for SLOW_SECONDS in a row (after a
  // settling-in moment), graphics drop to Low for the rest of the visit.
  const SLOW_FPS = 40;
  const SLOW_SECONDS = 3;
  const fpsWatch = { time: 0, frames: 0, slow: 0, warm: 0, lower: false };
  // ?debug=1&fps=off: keep the graphics as they are (for measuring High).
  const watchOff = new URLSearchParams(location.search).get('debug') === '1' && new URLSearchParams(location.search).get('fps') === 'off';
  function watchFrameRate(raw) {
    if (watchOff || paused || ended || lowNow || document.visibilityState !== 'visible' || raw > 0.5) return;
    fpsWatch.warm += raw;
    fpsWatch.time += raw;
    fpsWatch.frames += 1;
    if (fpsWatch.time < 1) return;
    const fps = fpsWatch.frames / fpsWatch.time;
    fpsWatch.time = 0;
    fpsWatch.frames = 0;
    if (fpsWatch.warm < 2) return;
    fpsWatch.slow = fps < SLOW_FPS ? fpsWatch.slow + 1 : 0;
    if (fpsWatch.slow >= SLOW_SECONDS) { fpsWatch.slow = 0; fpsWatch.lower = true; }
  }
  function frame(now) {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    // An error in a frame must never leave a dead screen on top of the app:
    // stop the level and offer the way out.
    try {
      if (debugBreak) throw new Error('Debug: broke the loop on purpose.');
      if (debugSlow) { const until = performance.now() + 30; while (performance.now() < until) { /* a slow phone */ } }
      const raw = (now - (last || now)) / 1000;
      const dt = Math.min(0.05, raw);
      last = now;
      watchFrameRate(raw);
      if (!paused) {
        const slow = slowmo > 0 ? C.slowMo.scale : 1;
        const scale = speed * slow;
        battle.step(dt * scale);
        slowmo = Math.max(0, slowmo - dt);
        for (const ev of battle.drain()) react(ev);
        stepEffects(dt * scale);
        clock += dt * scale;
        shake *= 0.86 ** (dt * 60);
        if (endIn !== null) {
          endIn -= dt;
          if (endIn <= 0 && !ended) { ended = true; finishBattle(); }
        }
      }
      if (stopped) return;   // the battle ended this frame and was torn down
      renderHud(dt);
      draw(clock);
      if (fpsWatch.lower) {
        // After the frame, never inside it: the change resizes the canvases.
        fpsWatch.lower = false;
        // Once a level at most: after this the watch is off (Low is on).
        if (lowerGraphicsForNow()) toast('Graphics lowered to keep it smooth. Switch them back in the pause menu.', { type: 'info', duration: 3500 });
      }
    } catch (error) {
      crash(error);
    }
  }

  /**
   * Stops the level completely: the animation frame, every timer, every
   * listener outside this screen, any captured pointer. Safe to call more
   * than once. The results panel stays usable (its buttons live on `root`).
   * Called when a battle ends, is left, breaks, or the page goes away.
   */
  function stopLevel() {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(hintTimer);
    clearTimeout(bannerTimer);
    document.removeEventListener('visibilitychange', onHide);
    document.removeEventListener('keydown', onKey);
    for (const id of pointersDown) {
      try { if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id); } catch { /* already gone */ }
    }
    pointersDown.clear();
    down = null;
  }

  function crash(error) {
    if (crashed) return;
    crashed = true;
    ended = true;
    releaseLevel();
    console.error('Kindlekeep campaign stopped:', error);
    try {
      clear(panel);
      panel.hidden = false;
      panel.dataset.kind = 'crash';
      const back = el('button', { class: 'btn-game btn-game--gold', type: 'button', text: 'Back to the map', onclick: () => close(null) });
      panel.append(el('div', { class: 'camp-panel__card camp-panel__card--lose' }, [
        el('h2', { class: 'camp-panel__title', text: 'Something broke' }),
        el('p', { class: 'camp-panel__sub', text: 'This battle stopped. Tap to return to the map; nothing you already won is lost.' }),
        el('div', { class: 'camp-panel__actions' }, [back]),
      ]));
      // Anywhere on the panel takes you back, not only the button.
      panel.addEventListener('click', () => close(null), { once: true });
      back.focus();
    } catch {
      close(null);
    }
  }

  /* --- pause --- */
  function pause() {
    if (paused || ended) return;
    paused = true;
    pauseBtn.setAttribute('aria-label', 'Resume');
    showPanel('pause');
  }
  function resume() {
    paused = false;
    pauseBtn.setAttribute('aria-label', 'Pause');
    panel.hidden = true;
    last = 0;
  }
  const onHide = () => { if (document.visibilityState !== 'visible') pause(); };
  document.addEventListener('visibilitychange', onHide);
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (menuSpot !== null) { closeMenu(); spotBtns[menuSpot ?? 0]?.focus(); return; }
    if (targeting || rallyFor !== null || heroSelected) { cancelTargeting(); deselectHero(); return; }
    if (ended) return;
    if (paused) resume(); else pause();
  };
  document.addEventListener('keydown', onKey);
  // Leaving the page (or Safari putting it in its back-forward cache) ends
  // the battle outright; coming back finds the map, not a frozen battle.
  const onPageHide = () => close(null);
  addEventListener('pagehide', onPageHide);

  /* --- panels: pause and results --- */
  function graphicsButton() {
    const label = () => (graphics() === 'low' ? 'Graphics: Low' : 'Graphics: High');
    const aria = () => `${label()}. Switch to ${graphics() === 'low' ? 'High' : 'Low'}`;
    const b = el('button', {
      class: 'btn-game btn-game--blue btn-game--small', type: 'button', text: label(), 'aria-label': aria(),
      onclick: () => {
        setGraphics(graphics() === 'low' ? 'high' : 'low');
        b.textContent = label();
        b.setAttribute('aria-label', aria());
      },
    });
    return b;
  }

  function showPanel(kind, result = null) {
    clear(panel);
    panel.hidden = false;
    panel.dataset.kind = kind;
    if (kind === 'pause') {
      panel.append(el('div', { class: 'camp-panel__card' }, [
        el('h2', { class: 'camp-panel__title', text: 'Paused' }),
        el('p', { class: 'camp-panel__sub', text: endless ? `${info.name} · wave ${Math.max(1, S.wave)}` : `${info.name} · wave ${Math.max(1, S.wave)} of ${S.waves}` }),
        el('div', { class: 'camp-panel__actions' }, [
          el('button', { class: 'btn-game', type: 'button', text: 'Keep playing', onclick: resume }),
          graphicsButton(),
          el('button', {
            class: 'btn-game btn-game--red', type: 'button', text: endless || weekly ? 'End here and keep my score' : 'Leave the battle',
            onclick: () => {
              // Leaving a level counts as a loss and pays nothing; leaving
              // Endless or the Weekly boss keeps what was scored so far.
              ended = true;
              if (endless || weekly || spec.kind === 'daily') { paused = false; panel.hidden = true; finishBattle(true); return; }
              releaseLevel();
              opts.finish(0).catch(() => null);
              close(null);
            },
          }),
        ]),
      ]));
      panel.querySelector('button')?.focus();
      return;
    }
    // results
    const scored = endless || weekly || spec.kind === 'daily';
    const won = S.over === 'won' && !endless;
    const { stars, score } = takeOutcome();
    const starRow = scored
      ? el('div', { class: 'camp-score' }, [
          el('b', { class: 'num', text: score.toLocaleString() }),
          el('span', { text: endless ? (score === 1 ? 'wave survived' : 'waves survived') : weekly ? 'damage dealt' : 'points' }),
        ])
      : el('div', { class: 'camp-stars', 'aria-label': `${stars} of 3 stars` },
        [1, 2, 3].map((n) => el('span', { class: `camp-star${n <= stars ? ' is-on' : ''}`, style: `--i: ${n}`, text: '★', 'aria-hidden': 'true' })));
    const loot = el('div', { class: 'camp-loot', 'aria-live': 'polite' });
    const title = endless ? 'The keep held for' : weekly ? 'The boss has gone' : spec.kind === 'daily' ? (won ? 'Daily map won!' : 'Daily map lost') : won ? (spec.mode === 'heroic' ? 'Heroic victory!' : spec.mode === 'iron' ? 'Iron victory!' : 'Victory!') : 'Defeat';
    const sub = endless ? `${S.stats.kills} of the Gloom beaten. Your best this week is what counts.`
      : weekly ? 'Damage from every attempt this week adds up. Most damage by Sunday wins a chest.'
        : spec.kind === 'daily' ? 'One try a day. The best score today wins bonus gold.'
          : won ? `${S.lives} of ${S.maxLives} lives kept · ${S.stats.kills} of the Gloom beaten`
            : `Reached wave ${S.wave} of ${S.waves}. More towers near the bends help.`;
    const replayable = spec.kind === 'level' || endless;
    // The next level opens only once the server has counted this win. While
    // it saves, the button waits; if the win didn't count (too quick, or not
    // saved), there's no next level to offer.
    const saving = result === 'saving';
    const counted = result && typeof result === 'object' && !result.error && !result.reason && !result.already;
    const nextBtn = won && spec.kind === 'level' && opts.next && (saving || counted)
      ? el('button', {
        class: 'btn-game btn-game--gold', type: 'button', text: 'Next level', disabled: saving,
        title: saving ? 'Saving the result…' : null, onclick: () => close(result, { next: true }),
      })
      : null;
    const card = el('div', { class: `camp-panel__card camp-panel__card--${won || scored ? 'win' : 'lose'}` }, [
      el('h2', { class: 'camp-panel__title', text: title }),
      starRow,
      el('p', { class: 'camp-panel__sub', text: sub }),
      loot,
      el('div', { class: 'camp-panel__actions' }, [
        replayable ? el('button', { class: 'btn-game btn-game--blue', type: 'button', text: won || endless ? 'Play again' : 'Try again', onclick: () => close(result, { replay: true }) }) : null,
        nextBtn,
        el('button', { class: 'btn-game', type: 'button', text: 'Back to the map', onclick: () => close(result) }),
      ]),
    ]);
    panel.append(card);
    fillLoot(loot, result);
    if (won && result && result !== 'saving' && !result.error) fireConfetti({ host: root, colours: ['--game-gold', '--keep-btn-green', '--keep-flower-1', '--keep-gem', '--accent'], count: 30 + stars * 15 });
    panel.querySelector('.btn-game:last-child')?.focus();
  }

  // The results are plain HTML: a hero is its ability's mark, not a portrait canvas.
  const heroBadge = (key) => el('span', { class: 'camp-loot__hero', 'aria-hidden': 'true', text: ABILITY_ICON[key] ?? '⭐' });

  function fillLoot(loot, result) {
    clear(loot);
    if (result === 'saving') { loot.append(el('p', { class: 'camp-loot__note', text: 'Counting the loot…' })); return; }
    if (result?.error) {
      loot.append(el('p', { class: 'camp-loot__note is-bad', text: result.error }),
        el('button', { class: 'btn-game btn-game--gold btn-game--small', type: 'button', text: 'Try again', onclick: () => finishBattle() }));
      return;
    }
    if (result?.already) {
      loot.append(el('p', { class: 'camp-loot__note', text: 'Already saved. Whatever it paid is in your keep.' }));
      return;
    }
    const rewards = result?.rewards ?? [];
    if (!rewards.length) {
      const why = result?.reason === 'too_quick' ? 'That battle was too quick to count.'
        : S.over === 'won' ? 'No gold this time: today’s paid replays are used up. New stars still pay.' : 'Nothing won this time.';
      loot.append(el('p', { class: 'camp-loot__note', text: why }));
      return;
    }
    for (const r of rewards) {
      if (r.kind === 'gold') {
        const coinEl = el('span', { class: 'camp-loot__coin', 'aria-hidden': 'true' });
        coinEl.innerHTML = COIN_SVG;
        loot.append(el('div', { class: 'camp-loot__item' }, [coinEl, el('b', { class: 'num', text: `+${r.amount}` }), el('span', { text: 'gold' })]));
      } else if (r.kind === 'xp') {
        loot.append(el('div', { class: 'camp-loot__item' }, [
          heroBadge(r.character),
          el('b', { class: 'num', text: `+${r.amount} XP` }),
          el('span', { text: `${characterInfo(r.character)?.name ?? r.character} · campaign level ${heroLevelFor(r.total)}` }),
        ]));
      } else if (r.kind === 'cards') {
        loot.append(el('div', { class: 'camp-loot__item' }, [
          heroBadge(r.character),
          el('b', { class: 'num', text: `×${r.count}` }),
          el('span', { text: `${characterInfo(r.character)?.name ?? r.character} cards` }),
        ]));
      }
    }
  }

  // The results panel shows at once and every button on it works while the
  // result saves; the save never holds the screen. A save that hangs gives up
  // after SAVE_TIMEOUT_MS with a "Try again".
  /**
   * Frees the level before anything else is shown: the canvases, the
   * sprites, every effect and entity. The results that follow are plain
   * HTML over a plain background, and nothing of the battle stays in memory
   * while they're up. Safe to call more than once.
   */
  let released = false;
  function releaseLevel() {
    stopLevel();
    if (released) return;
    released = true;
    closeMenu();
    root.classList.add('is-released');
    releaseCanvases(canvas);
    // the figures' sprite sheets: their bitmaps closed (the next level reads them back from IndexedDB)
    releaseSprites();
    if (ground) { giveBack(ground); ground = null; }
    effects.length = 0;
    queued.length = 0;
    pool.length = 0;
    S.enemies.length = 0;
    S.projectiles.length = 0;
    S.soldiers.length = 0;
    S.zones.length = 0;
    S.queue.length = 0;
    fallen.length = 0;
    S.towers.clear();
    clear(spotsLayer);
    clearSprites();
  }

  // What the battle came to, taken before the teardown (score() reads the
  // enemies, which are gone after it) and shown and saved from here on.
  let outcome = null;
  function takeOutcome() {
    if (outcome) return outcome;
    const scored = endless || weekly || spec.kind === 'daily';
    const score = battle.score();
    const stars = S.over === 'won' && !scored ? battle.stars() : 0;
    outcome = { score, stars, sent: scored ? score : stars };
    return outcome;
  }

  let finalResult = null;
  let saveTry = 0;
  async function finishBattle(early = false) {
    if (early && !S.over) S.over = 'ended';
    const { sent } = takeOutcome();
    releaseLevel();
    const mine = ++saveTry;
    showPanel('results', 'saving');
    let timer = 0;
    try {
      const saved = await Promise.race([
        opts.finish(sent),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Saving is taking too long. Check the connection and try again.')), SAVE_TIMEOUT_MS); }),
      ]);
      if (closed || mine !== saveTry) return;
      finalResult = saved;
      showPanel('results', finalResult);
    } catch (error) {
      if (closed || mine !== saveTry) return;
      // A retry after a timed-out save that did get through: the server
      // already closed this battle and paid it.
      if (saveTry > 1 && /already over/i.test(error.message ?? '')) {
        finalResult = { rewards: [], already: true };
        showPanel('results', finalResult);
        return;
      }
      const message = error.message || 'Couldn’t save the result. Check the connection and try again.';
      toast(message, { type: 'error' });
      showPanel('results', { error: message });
    } finally {
      clearTimeout(timer);
    }
  }

  let closed = false;
  function close(result, { replay = false, next = false } = {}) {
    if (closed) return;
    closed = true;
    releaseLevel();
    removeEventListener('pagehide', onPageHide);
    removeEventListener('kindlekeep:graphics', onGraphics);
    removeEventListener('kindlekeep:canvas-lost', onCanvasLost);
    observer.disconnect();
    themeObserver.disconnect();
    releaseCanvases(root);   // the hero's portrait in the bar, and anything else
    root.remove();
    if (window.__campDebug?.state === S) delete window.__campDebug;
    opts.onClose?.(result ?? finalResult, { replay, next });
  }

  const observer = new ResizeObserver(layout);
  observer.observe(root);
  const onGraphics = () => { lowNow = graphics() === 'low'; layout(); };
  addEventListener('kindlekeep:graphics', onGraphics);
  const themeObserver = new MutationObserver(() => { if (released) return; P = readKeepPalette(); skin = worldSkin(P, spec.biome); clearSprites(); paintGround(); });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  layout();
  showBanner(info.name, 'title');
  if (spec.tip) { say(spec.tip); clearTimeout(hintTimer); hintTimer = setTimeout(() => hint.classList.remove('is-on'), 7000); }
  else if (spec.iron) say(`Iron challenge: ${C.towers[spec.iron].plural} only.`);
  else if (spec.mode === 'heroic') say('Heroic: tougher enemies, and one life.');
  else say(S.hero ? 'Tap a build spot for towers. Tap your hero, then a spot, to move them.' : 'Tap a build spot to build a tower.');
  raf = requestAnimationFrame(frame);
  waveBtn.focus({ preventScroll: true });

  return { close: () => close(null), state: S, battle };
}

export { heroStats };
