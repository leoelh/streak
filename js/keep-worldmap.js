/**
 * The campaign's world map: 100 level nodes on a road that winds down
 * through the five worlds, each painted in its own landscape.
 *
 * Full screen over the keep. The map scrolls; each world is one painted
 * canvas, drawn only while it's on or near the screen and given back when
 * it scrolls away (a phone's canvas memory is small). The nodes are real
 * buttons over the painting: number, stars, the heroic and iron marks, a
 * lock, a skull on boss levels, and the next level to play pulses.
 * Tapping one opens its sheet: stars, what it pays, the hero, and Play,
 * Heroic and Iron.
 */

import { el, clear } from './ui.js?v=111';
import { BALANCE } from './keep-balance.js?v=111';
import { WORLDS, LEVELS_PER_WORLD, levelSpec, isBossLevel } from './keep-levels.js?v=111';
import { readKeepPalette, rgba } from './keep-art.js?v=111';
import { biome } from './keep-campaign-art.js?v=111';
import { drawTree } from './keep-world.js?v=111';
import { blob, texture, seeded, hash2, bucketFor, gameText, canvasScale, fitScale, releaseCanvases } from './keep-paint.js?v=111';
import { keepSound } from './keep-sound.js?v=111';

const C = BALANCE.campaign;
const R = C.rewards;
const STEP = 92;          // css pixels between nodes, down the map
const HEAD = 150;         // a world's title band
const TREES = { valley: ['oak', 'pine', 'autumn'], canyon: ['cactus', 'deadtree'], frost: ['snowpine', 'snowpine', 'deadtree'], swamp: ['willow', 'pine', 'deadtree'], volcano: ['deadtree', 'pine'] };

const sectionHeight = () => HEAD + LEVELS_PER_WORLD * STEP + 40;

/** Where a level's node sits in its world's section, for a section `w` wide. */
function nodeAt(level, w) {
  const i = level - 1;
  const x = w / 2 + Math.sin(i * 0.85) * Math.min(w * 0.3, 150);
  const y = HEAD + i * STEP + STEP / 2;
  return { x, y };
}

/** Paints one world's landscape and road onto a canvas `w` × `h` css pixels. */
function paintSection(canvas, world, w, P) {
  const h = sectionHeight();
  // A section is a tall pre-rendered layer: 1.5× at most, and under the
  // per-canvas cap. Only the sections near the screen hold pixels at all.
  const dpr = fitScale(w, h, canvasScale('layer'));
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const c = canvas.getContext('2d');
  if (!c) return;   // no canvas to be had: the nodes still show, over the page colour
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const info = WORLDS[world - 1];
  const B = biome(P, info.biome);
  c.fillStyle = rgba(B.base);
  c.fillRect(0, 0, w, h);
  for (let gy = -1; gy <= h / 60 + 1; gy += 1) {
    for (let gx = -1; gx <= w / 60 + 1; gx += 1) {
      const k = hash2(gx + world * 13, gy);
      blob(c, gx * 60 + hash2(gy, gx) * 60, gy * 60 + k * 60, 62, 46, k < 0.5 ? B.light : B.dark, 0.45);
    }
  }
  c.beginPath(); c.rect(0, 0, w, h);
  texture(c, B.tex, P, 1, 0.5);

  // the road between the nodes
  const pts = [];
  pts.push([w / 2, 0]);
  for (let l = 1; l <= LEVELS_PER_WORLD; l += 1) { const n = nodeAt(l, w); pts.push([n.x, n.y]); }
  pts.push([w / 2, h]);
  const stroke = (width, color) => {
    c.strokeStyle = color; c.lineWidth = width; c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath();
    pts.forEach(([x, y], i) => {
      if (!i) { c.moveTo(x, y); return; }
      const [px, py] = pts[i - 1];
      c.bezierCurveTo(px, py + (y - py) * 0.5, x, py + (y - py) * 0.5, x, y);
    });
    c.stroke();
  };
  stroke(30, rgba(B.roadDark, 0.8));
  stroke(24, rgba(B.road));
  stroke(10, rgba(B.roadLight, 0.6));
  c.setLineDash([3, 9]);
  stroke(3, rgba(P.white, 0.5));
  c.setLineDash([]);

  // scenery off the road
  const rnd = seeded(world * 977);
  const kinds = TREES[info.biome] ?? TREES.valley;
  const trees = [];
  for (let i = 0; i < 140; i += 1) {
    const x = rnd() * w;
    const y = 60 + rnd() * (h - 60);
    const near = pts.some(([px, py]) => Math.hypot(px - x, py - y) < 50);
    if (near) continue;
    trees.push({ x, y, kind: kinds[Math.floor(rnd() * kinds.length)], size: 0.8 + rnd() * 0.5, phase: 0, variant: Math.floor(rnd() * 3) });
  }
  trees.sort((a, b) => a.y - b.y);
  for (const tr of trees) drawTree(c, P, tr, 0, null, true);   // painted once: no sprites

  // the world's title band
  const g = c.createLinearGradient(0, 0, 0, HEAD);
  g.addColorStop(0, rgba(P.hud, 0.85));
  g.addColorStop(1, rgba(P.hud, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, w, HEAD);
  gameText(c, `World ${world}`, w / 2, 46, 18, rgba(P.btnGold), P);
  gameText(c, info.name, w / 2, 78, 30, rgba(P.white), P);
}

/**
 * Opens the map. opts:
 *   progress: Map('w-l' -> { stars, heroic, iron })   this tier's progress
 *   tier, heroPicker() -> Element, play(world, level, mode), onClose()
 */
export function openWorldMap(opts) {
  let P = readKeepPalette();
  const progress = opts.progress;
  const got = (w, l) => progress.get(`${w}-${l}`) ?? { stars: 0, heroic: false, iron: false };
  const unlocked = (w, l) => (w === 1 && l === 1) || got(l === 1 ? w - 1 : w, l === 1 ? 20 : l - 1).stars >= 1;
  const findNext = () => {
    for (let i = 0; i < 100; i += 1) {
      const w = Math.floor(i / 20) + 1;
      const l = (i % 20) + 1;
      if (got(w, l).stars < 1) return { w, l };
    }
    return null;
  };
  const countStars = () => [...progress.values()].reduce((n, p) => n + p.stars + (p.heroic ? 1 : 0) + (p.iron ? 1 : 0), 0);
  let next = findNext();
  const starsLine = el('span', { text: `${countStars()} of 500 stars` });

  const scroller = el('div', { class: 'wmap__scroll' });
  const sheet = el('section', { class: 'wmap__sheet', hidden: true, 'aria-labelledby': 'wmap-level' });
  const root = el('div', { class: 'wmap', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Campaign map' }, [
    el('header', { class: 'wmap__head' }, [
      el('button', { class: 'camp-btn camp-btn--round', type: 'button', 'aria-label': 'Back to the keep', text: '‹', onclick: () => close() }),
      el('div', { class: 'wmap__titles' }, [
        el('h2', { class: 'wmap__title', text: 'Campaign' }),
        el('p', { class: 'wmap__sub' }, [
          opts.tier ? el('span', { class: 'prestige-badge', text: `★ Tier ${opts.tier}` }) : null,
          starsLine,
        ]),
      ]),
    ]),
    scroller,
    sheet,
  ]);
  document.body.append(root);

  const sections = [];
  for (let w = 1; w <= WORLDS.length; w += 1) {
    const canvas = el('canvas', { class: 'wmap__art', 'aria-hidden': 'true' });
    const nodes = el('ol', { class: 'wmap__nodes', 'aria-label': `World ${w}: ${WORLDS[w - 1].name}` });
    const section = el('section', { class: 'wmap__world', style: `height: ${sectionHeight()}px`, 'data-world': String(w) }, [canvas, nodes]);
    scroller.append(section);
    sections.push({ w, section, canvas, nodes, painted: 0 });
  }

  function width() { return Math.min(scroller.clientWidth, 640); }

  function renderNodes() {
    const w = width();
    for (const s of sections) {
      clear(s.nodes);
      for (let l = 1; l <= LEVELS_PER_WORLD; l += 1) {
        const n = nodeAt(l, w);
        const p = got(s.w, l);
        const open = unlocked(s.w, l);
        const boss = isBossLevel(l);
        const isNext = next && next.w === s.w && next.l === l;
        const label = `Level ${s.w}-${l}${boss ? ', boss' : ''}${open ? `, ${p.stars} of 3 stars${p.heroic ? ', heroic won' : ''}${p.iron ? ', iron won' : ''}` : ', locked'}`;
        s.nodes.append(el('li', { class: 'wmap__node-wrap', style: `left: ${n.x}px; top: ${n.y}px` }, el('button', {
          class: `wmap__node${boss ? ' is-boss' : ''}${open ? '' : ' is-locked'}${isNext ? ' is-next' : ''}${p.stars ? ' is-done' : ''}`,
          type: 'button',
          'aria-label': label,
          onclick: () => { keepSound.wake(); keepSound.play('click'); openLevel(s.w, l); },
        }, [
          el('span', { class: 'wmap__num', text: open ? (boss ? '💀' : String(l)) : '🔒' }),
          el('span', { class: 'wmap__stars', 'aria-hidden': 'true' }, [1, 2, 3].map((k) => el('i', { class: k <= p.stars ? 'is-on' : '', text: '★' }))),
          p.heroic || p.iron ? el('span', { class: 'wmap__marks', 'aria-hidden': 'true' }, [p.heroic ? el('i', { class: 'is-heroic', text: '⚔' }) : null, p.iron ? el('i', { class: 'is-iron', text: '⛨' }) : null]) : null,
        ])));
      }
    }
  }

  // Paint the worlds near the screen; give back the ones far from it.
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const s = sections.find((x) => x.section === e.target);
      if (!s) continue;
      s.near = e.isIntersecting;
      if (e.isIntersecting) {
        if (!root.hidden && s.painted !== width()) { paintSection(s.canvas, s.w, width(), P); s.painted = width(); }
      } else if (s.painted) {
        s.canvas.width = 0; s.canvas.height = 0; s.painted = 0;
      }
    }
  }, { root: scroller, rootMargin: '600px 0px' });
  for (const s of sections) io.observe(s.section);

  const onResize = () => {
    renderNodes();
    if (root.hidden) return;
    for (const s of sections) if (s.painted) { paintSection(s.canvas, s.w, width(), P); s.painted = width(); }
  };
  const ro = new ResizeObserver(onResize);
  ro.observe(scroller);
  renderNodes();

  // Open on the next level to play.
  requestAnimationFrame(() => {
    const target = next ?? { w: 5, l: 20 };
    const s = sections[target.w - 1];
    const n = nodeAt(target.l, width());
    scroller.scrollTo({ top: Math.max(0, s.section.offsetTop + n.y - scroller.clientHeight * 0.55), behavior: 'auto' });
    scroller.querySelector('.wmap__node.is-next')?.focus({ preventScroll: true });
  });

  function openLevel(w, l) {
    const p = got(w, l);
    const open = unlocked(w, l);
    const spec = levelSpec(w, l, { tier: opts.tier });
    const info = WORLDS[w - 1];
    const mult = 1 + R.tier_bonus * opts.tier;
    const starGold = Math.round((R.star_gold_base + R.star_gold_per_world * w) * mult);
    const challengeGold = Math.round((R.challenge_gold_base + R.challenge_gold_per_world * w) * mult);
    const ironName = C.towers[spec.ironKind].plural;
    releaseCanvases(sheet);   // the hero picker's portraits
    clear(sheet);
    sheet.hidden = false;
    sheet.append(
      el('div', { class: 'keep-sheet__head' }, [
        el('span', { class: 'keep-sheet__grip', 'aria-hidden': 'true' }),
        el('div', { class: 'keep-sheet__titles' }, [
          el('h2', { class: 'keep-sheet__title', id: 'wmap-level', tabindex: '-1', text: `${w}-${l}${spec.boss ? ` · ${C.bosses[spec.boss].name}` : ''}` }),
          el('p', { class: 'keep-sheet__sub', text: `${info.name} · ${spec.waves.length} waves${opts.tier ? ` · tier ${opts.tier}` : ''}` }),
        ]),
        el('button', { class: 'btn btn--icon keep-sheet__close', type: 'button', 'aria-label': 'Close', text: '×', onclick: () => { sheet.hidden = true; } }),
      ]),
      el('div', { class: 'keep-sheet__body' }, [
        el('div', { class: 'wmap__level-stars', 'aria-label': `${p.stars} of 3 stars` }, [
          ...[1, 2, 3].map((k) => el('span', { class: `camp-star is-static${k <= p.stars ? ' is-on' : ''}`, text: '★', 'aria-hidden': 'true' })),
          el('span', { class: `wmap__badge${p.heroic ? ' is-on' : ''}`, title: 'Heroic', text: '⚔ Heroic' }),
          el('span', { class: `wmap__badge${p.iron ? ' is-on' : ''}`, title: 'Iron', text: '⛨ Iron' }),
        ]),
        spec.tip ? el('p', { class: 'keep-sheet__blurb', text: spec.tip }) : null,
        el('p', { class: 'faint keep-hint', text: p.stars >= 3
          ? `Every star won. A replay pays ${R.replay_gold} gold, ${R.replays_per_day} a day.`
          : `Each new star pays ${starGold} gold and a hero card. The heroic and iron stars pay ${challengeGold} each.` }),
        el('p', { class: 'faint keep-hint', text: `Heroic: tougher enemies, one life. Iron: ${ironName} only.` }),
        opts.heroPicker?.(),
        open ? el('div', { class: 'wmap__play' }, [
          el('button', { class: 'btn-game', type: 'button', text: p.stars ? 'Play again' : 'Play', onclick: () => go('normal') }),
          el('button', {
            class: 'btn-game btn-game--red btn-game--small', type: 'button', disabled: !p.stars,
            title: p.stars ? 'Tougher enemies and one life' : 'Win the level first',
            text: p.heroic ? 'Heroic ✓' : 'Heroic', onclick: () => go('heroic'),
          }),
          el('button', {
            class: 'btn-game btn-game--blue btn-game--small', type: 'button', disabled: !p.stars,
            title: p.stars ? `Only ${ironName}` : 'Win the level first',
            text: p.iron ? 'Iron ✓' : 'Iron', onclick: () => go('iron'),
          }),
        ]) : el('p', { class: 'keep-reason', text: 'Win the level before this one to unlock it.' }),
      ]),
    );
    requestAnimationFrame(() => sheet.querySelector('h2')?.focus({ preventScroll: true }));
    function go(mode) {
      keepSound.wake();
      opts.play(w, l, mode);
    }
  }

  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    if (!sheet.hidden) sheet.hidden = true; else close();
  };
  document.addEventListener('keydown', onKey);

  function repaintNear() {
    if (root.hidden) return;
    for (const s of sections) {
      if (s.near && s.painted !== width()) { paintSection(s.canvas, s.w, width(), P); s.painted = width(); }
    }
  }
  // High/Low graphics changed: repaint the sections on screen at the new size.
  const onGraphics = () => { for (const s of sections) s.painted = 0; repaintNear(); };
  addEventListener('kindlekeep:graphics', onGraphics);

  function close() {
    removeEventListener('kindlekeep:graphics', onGraphics);
    io.disconnect();
    ro.disconnect();
    document.removeEventListener('keydown', onKey);
    releaseCanvases(root);   // the sections and the level sheet's portraits
    root.remove();
    opts.onClose?.();
  }

  return {
    close,
    /** Hides the map while a battle is on top, and shows it again after. */
    hide(on) {
      root.hidden = on;
      if (on) {
        // A battle is on top: hold no pixels while it runs.
        sheet.hidden = true;
        releaseCanvases(sheet);
        clear(sheet);
        for (const s of sections) { s.canvas.width = 0; s.canvas.height = 0; s.painted = 0; }
      } else {
        repaintNear();
      }
    },
    /** New stars after a battle: redraws the nodes in place, no repaint, no network. */
    update(nextProgress) {
      for (const [k, v] of nextProgress) progress.set(k, v);
      next = findNext();
      starsLine.textContent = `${countStars()} of 500 stars`;
      renderNodes();
    },
    root,
    setPalette() { P = readKeepPalette(); for (const s of sections) s.painted = 0; repaintNear(); },
  };
}
