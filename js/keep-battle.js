/**
 * Kindlekeep's raid screen: the live battle, and the replay of a saved one.
 *
 * The battle itself is keep-sim.js, stepped at its fixed 20 ticks a second;
 * this file only draws it (at the screen's own rate, interpolating troops
 * between ticks) and turns fingers into card drops. It mounts the same base
 * scene as the keep page, in 'attack' mode, and paints troops, shots and
 * effects through the scene's afterDraw hook.
 *
 * Nothing here decides a result. A live raid ends by handing its record
 * (the drops, what fell, how long it lasted) to `finish`, which calls the
 * server; the results screen shows what the server answered.
 *
 * Randomness for looks only (sparks, shake) uses Math.random. The battle's
 * own randomness is the sim's seeded generator, so a replay is exact.
 */

import { el, clear, prefersReducedMotion, fireConfetti, countUp } from './ui.js?v=111';
import { COIN_SVG } from './gold.js?v=111';
import { keepSound, createRaidMusic } from './keep-sound.js?v=111';
import { holdTips } from './keep-kit.js?v=111';
import { BALANCE, DEFENSES, TRAPS, buildingAt, abilityCooldown } from './keep-balance.js?v=111';
import { createBattle, createReplay, roundPos } from './keep-sim.js?v=111';
import { releaseCanvases, blob, graphics } from './keep-paint.js?v=111';
import { createBaseScene } from './keep-scene.js?v=111';
import { TILE, TILT, drawCharacter, characterCanvas, rgba, mix, readKeepPalette } from './keep-art.js?v=111';
import { HEIGHTS } from './keep-art-buildings.js?v=111';
import { characterInfo, formatNumber, GUARDS } from './keep-data.js?v=111';
import { leagueOf, leagueBadge } from './keep-league.js?v=111';
import { createVillage } from './keep-life.js?v=111';
import { heroReach, drawRange as drawRangeRing } from './keep-ranges.js?v=111';

/** How tall each troop is drawn, in world pixels (a tile is 32 across). */
// How tall each piece stands on the field. People have adult proportions
// (keep-rig.js), so they stand a little taller than the old round figures;
// the big ones' looks are taller again (their build's h).
const SIZE = {
  knight: 54, archer: 52, scout: 44, rogue: 50, bomber: 50, healer: 52,
  giant: 56, wizard: 54, ram: 52, golem: 58, mossling: 30,
  shieldmaiden: 54, firemage: 52, wallbreaker: 46, monk: 52, tamer: 52, wolf: 34,
  skyrider: 58, frostwitch: 54, stonegolem: 62, stoneling: 28,
  spearman: 50, archerguard: 50, knightguard: 54,
};
const ART = { mossling: 'golem' };
const TAU = Math.PI * 2;

const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.85 6.05 6.6.78-4.88 4.53 1.3 6.53L12 17.24l-5.87 3.25 1.3-6.53L2.55 9.43l6.6-.78z"/></svg>';
const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';

/** "Boulder Giant" → "Giant": four cards have to fit across a phone (the two golems keep their kind). */
const SHORT = { golem: 'Moss golem', stonegolem: 'Stone golem' };
export const shortName = (key) => SHORT[key] ?? (characterInfo(key)?.name ?? key).split(' ').pop();

const clock2 = (seconds) => {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Your vault on the results: a chest the loot flies into (the lid's its own path, so it can jump). */
const VAULT_SVG = '<svg viewBox="0 0 48 40"><path class="raid-vault__lid" d="M6 16v-4a10 10 0 0 1 10-10h16a10 10 0 0 1 10 10v4Z"/><path class="raid-vault__box" d="M4 16h40v20a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3Z"/><path class="raid-vault__band" d="M4 16h40v5H4ZM21 18h6v10h-6Z"/></svg>';

/** The attacker's tools, drawn small: each fills with currentColor (its colour comes from the CSS). */
const TOOL_SVG = {
  fireball: '<svg viewBox="0 0 24 24"><path d="M13 2c1 3-1 4-1 6 0 1.3 1 2 2 2 1.6 0 2.3-1.6 2-3 2.3 1.8 4 4.4 4 7.5A8 8 0 1 1 6.3 9c.4 1.6 1.4 2.6 2.7 2.6C11 11.6 10 8 13 2Z"/></svg>',
  lightning: '<svg viewBox="0 0 24 24"><path d="M14 1 4 14h6l-2 9 11-14h-6.5L14 1Z"/></svg>',
  heal: '<svg viewBox="0 0 24 24"><path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7V2Z"/></svg>',
  freeze: '<svg viewBox="0 0 24 24"><path d="M11 1h2v4.6l3-3 1.4 1.4L13 8.4V11h2.6L20 6.6 21.4 8l-3 3H23v2h-4.6l3 3-1.4 1.4-4.4-4.4H13v2.6l4.4 4.4-1.4 1.4-3-3V23h-2v-4.6l-3 3-1.4-1.4 4.4-4.4V13H8.4L4 17.4 2.6 16l3-3H1v-2h4.6l-3-3L4 6.6 8.4 11H11V8.4L6.6 4 8 2.6l3 3V1Z"/></svg>',
  rage: '<svg viewBox="0 0 24 24"><path d="M12 1 15 8l7 1-5 5 1.5 8L12 18l-6.5 4L7 14 2 9l7-1 3-7Z"/></svg>',
  batteringram: '<svg viewBox="0 0 24 24"><path d="M3 10 12 3l9 7v2H3v-2Zm1 3h16v4H4v-4Zm-1 5h4a2 2 0 1 1-4 0Zm14 0h4a2 2 0 1 1-4 0ZM1 14h3v2H1v-2Z"/></svg>',
  catapult: '<svg viewBox="0 0 24 24"><path d="M19 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM16.5 7.5l1.4 1.4L9 17.8 7.6 16.4l8.9-8.9ZM2 17h20v3H2v-3Zm2 4h4v2H4v-2Zm12 0h4v2h-4v-2Z"/></svg>',
  charge: '<svg viewBox="0 0 24 24"><path d="M3 3h3l9 9-9 9H3l9-9-9-9Zm8 0h3l9 9-9 9h-3l9-9-9-9Z"/></svg>',
};

function svg(markup, className) {
  const span = el('span', { class: className, 'aria-hidden': 'true' });
  span.innerHTML = markup;
  return span;
}

/**
 * Opens the raid layer over the page.
 *
 * opts:
 *   mode         'live' | 'replay'
 *   attack       the game_attacks row (layout, deck, seed; deploys and ticks for a replay)
 *   title, subtitle
 *   defs, levels, flag   for drawing the defender's buildings
 *   finish({ deploys, destroyed, ticks, fallen }) -> { attack, wallet } | { abandoned: true }   (live)
 *   rivals       { attacker: { trophies }, defender: { trophies } }: the league badges
 *                on the HUD and the trophies on the results (optional)
 *   onClose()    when the layer closes for good
 *   inert        the page element to make inert while the raid is up
 */
/** The action camera's fight zoom (scene scale): a soldier about 40px tall on a phone at the raid's angle. */
const FIGHT_ZOOM = 1.35;
/** A raid's camera looks down at 45° (the keep's is ≈51°). */
const RAID_ELEVATION = Math.PI / 4;
const FOLLOW_KEY = 'streak.keep.follow';

export function openRaid(opts) {
  const live = opts.mode === 'live';
  const attack = opts.attack;
  const reduced = prefersReducedMotion();
  const defenders = attack.defenders ?? [];
  // tools: the attacker's town hall when the raid started (the server's snapshot): its spells and siege
  const tools = attack.tools ?? null;
  const battle = live
    ? createBattle({ layout: attack.layout, seed: attack.seed, deck: attack.deck, defenders, tools })
    : createReplay({ layout: attack.layout, seed: attack.seed, deck: attack.deck, defenders, deploys: attack.deploys ?? [], tools });
  const R = battle.rules;
  const M = battle.margin;
  const F = battle.field;
  const PLOT = R.plot;
  const tps = R.ticks_per_second;
  const S = battle.state;
  const byId = new Map(battle.buildings.map((b) => [b.id, b]));

  // A replay stops where the raid stopped: a retreat leaves only its length.
  const stopAt = live ? null : attack.ticks > 0 ? attack.ticks : (attack.deploys?.length ? null : 0);

  const flash = new Map();       // building id -> 0..1
  const unitFlash = new Map();   // unit id -> 0..1
  const born = new Map();        // unit id -> clock when it landed
  // How each piece is shown (never part of the battle, which stays exact):
  // where it's drawn (eased after the battle's position, so corners turn into
  // curves and nothing jumps), a nudge away from its neighbours, the way it
  // faces (turning, not flipping), how far its feet have walked, its last hit.
  const pieces = new Map();       // unit id -> { x, y, ox, oy, face, dist, speed, hitAt }
  const fallen = [];             // { key, x, y, face, size, at }: the dead, falling and fading
  let shownClock = 0;
  const fx = [];
  let clock = 0;
  let last = 0;
  let acc = 0;
  let alpha = 0;
  let speed = 1;
  let slowUntil = 0;
  let paused = false;
  let playing = true;            // replay only
  let phase = 'battle';          // 'battle' | 'ending' | 'results'
  let selected = null;
  let drag = null;
  let aim = null;
  let keyAim = { x: 1.5, y: F / 2 };
  let keyAiming = false;
  let range = null;              // { id, until }
  let hold = null;               // a card pressed and held: { key, at } — its hero's reach, shown before it's dropped
  let holdTimer = 0;
  let shown = { tick: -1, pct: -1, stars: 0, energy: -1, next: undefined };
  let closed = false;
  const opener = document.activeElement;

  /* ============================================================ the DOM == */

  const timerEl = el('b', { class: 'raid-timer num', text: clock2(R.battle_seconds) });
  const starEls = [0, 1, 2].map(() => svg(STAR_SVG, 'raid-star'));
  const pctEl = el('b', { class: 'raid-score__pct num', text: '0%' });
  const scoreEl = el('div', { class: 'raid-score', role: 'status', 'aria-label': 'No stars yet, 0% destroyed' }, [
    el('span', { class: 'raid-score__stars' }, starEls), pctEl,
  ]);
  // Gold taken so far: a preview from the loot rule (the server decides the real amount at the end)
  const lootNum = el('b', { class: 'raid-loot__num num', text: '0' });
  const lootEl = el('div', { class: 'raid-loot', 'aria-label': 'About 0 gold taken so far' }, [svg(COIN_SVG, 'raid-loot__coin'), lootNum]);
  const leaveBtn = el('button', {
    class: 'btn btn--sm btn--secondary raid-leave',
    type: 'button',
    text: live ? 'Retreat' : 'Close',
    onclick: () => (live ? askRetreat() : close()),
  });
  const hud = el('header', { class: 'raid-hud' }, [
    leaveBtn,
    el('div', { class: 'raid-hud__who' }, [
      el('b', { class: 'raid-hud__title' }, [
        opts.rivals?.defender ? leagueBadge(leagueOf(opts.rivals.defender.trophies).key, 22, 'raid-hud__league') : null,
        opts.title,
      ]),
      opts.subtitle ? el('span', { class: 'raid-hud__sub', text: opts.subtitle }) : null,
    ]),
    el('div', { class: 'raid-hud__clock' }, [el('span', { class: 'raid-hud__label', text: 'Time' }), timerEl]),
  ]);

  const canvas = el('canvas', {
    class: 'raid-canvas',
    tabindex: '0',
    role: 'img',
    'aria-label': live
      ? 'The battlefield. Pick a card, then drop it on the grass around the keep. With a card picked, arrow keys aim and Enter drops it.'
      : 'The replay of a raid.',
  });
  const hint = el('p', {
    class: 'raid-hint',
    text: live ? 'Drag a card onto the grass, outside the red area' : '',
  });
  const callout = el('p', { class: 'raid-callout', 'aria-hidden': 'true' });
  // The big shouts: "Wall breach!", "Tower down!", "Castle falls!", a combo.
  const shoutEl = el('p', { class: 'raid-shout', 'aria-hidden': 'true' });
  const soundBtn = el('button', { class: 'raid-sound', type: 'button' });
  const syncSoundBtn = () => {
    soundBtn.textContent = keepSound.on ? '🔊' : '🔇';
    soundBtn.setAttribute('aria-label', keepSound.on ? 'Sound on. Turn it off' : 'Sound off. Turn it on');
    soundBtn.setAttribute('aria-pressed', String(keepSound.on));
  };
  syncSoundBtn();
  soundBtn.addEventListener('click', () => {
    keepSound.set(!keepSound.on);
    syncSoundBtn();
    if (!keepSound.on) music.stop();
  });
  const music = createRaidMusic();
  let hornDone = false;
  // The action camera: it follows the fight once troops are down (and a replay always);
  // any pan or pinch takes over, Follow brings it back. Off for good is a device choice.
  let following = true;
  try { following = localStorage.getItem(FOLLOW_KEY) !== 'off'; } catch { /* a convenience only */ }
  let heightK = 1;               // how much taller standing things look at the raid's angle (stage.heightScale)
  const followBtn = el('button', { class: 'raid-follow', type: 'button' });
  const syncFollow = () => {
    followBtn.classList.toggle('is-on', following);
    followBtn.setAttribute('aria-pressed', String(following));
    followBtn.setAttribute('aria-label', following ? 'Action camera on: it follows the fight. Turn it off' : 'Follow the fight with the action camera');
    followBtn.textContent = following ? '🎥 Following' : '🎥 Follow';
  };
  syncFollow();
  followBtn.addEventListener('click', () => {
    following = !following;
    try { localStorage.setItem(FOLLOW_KEY, following ? 'on' : 'off'); } catch { /* a convenience only */ }
    syncFollow();
  });
  const stage = el('div', { class: 'raid-stage' }, [canvas, scoreEl, lootEl, hint, callout, shoutEl, soundBtn, followBtn]);
  if (!live) {
    hint.hidden = attack.sim_version === undefined || attack.sim_version === BALANCE.version;
    hint.textContent = 'Recorded under older rules, so this replay may not match the raid.';
  }

  const announcer = el('p', { class: 'sr-only', 'aria-live': 'polite' });
  const say = (text) => { announcer.textContent = text; };

  /* --- the hand (live) --- */
  const slots = Array.from({ length: R.hand_size }, (_, i) => battle.hand()[i] ?? null);
  const cardEls = [];
  const cost = (key) => R.energy[key] ?? 0;
  const nextEl = el('div', { class: 'raid-next', 'aria-hidden': 'true' }, [el('span', { text: 'Next' })]);
  const energyFill = el('span', { class: 'raid-energy__fill' });
  const energyNum = el('b', { class: 'raid-energy__num num', text: String(Math.floor(S.energy / 1000)) });
  const energyEl = el('div', {
    class: 'raid-energy',
    role: 'meter',
    'aria-label': 'Energy',
    'aria-valuemin': '0',
    'aria-valuemax': String(R.energy_max / 1000),
    'aria-valuenow': String(Math.floor(S.energy / 1000)),
  }, [energyNum, el('span', { class: 'raid-energy__bar' }, [energyFill, el('i', { class: 'raid-energy__ticks' })])]);

  /* --- the kit (live): one column at the map's left edge, two kinds of button --- */
  // LIMITED (spells and siege): a few uses a raid, pips for what's left, grey and "Used" when
  // they're gone; they never come back in that raid. RECHARGE (Charge! and each hero's ability):
  // a sweep that empties as it recharges, the seconds left in the middle, a glow when ready.
  const toolInfo = (key) => {
    const [kind, k] = key.split(':');
    return kind === 'spell' ? { kind, k, ...BALANCE.spells[k] } : { kind, k, ...BALANCE.siege[k] };
  };
  const toolEls = new Map();     // 'spell:fireball' -> { btn, pips, total, shown }
  const specialEls = new Map();  // hero key -> { btn, secs, shown }
  let chargeRef = null;          // { btn, secs, shown }
  const KIT_KEY = 'streak.keep.kit';
  let kitOpen = true;
  try { kitOpen = localStorage.getItem(KIT_KEY) !== 'closed'; } catch { /* a convenience only */ }
  const kitScroll = el('div', { class: 'raid-kit__scroll' });
  const kitToggle = el('button', { class: 'raid-kit__toggle', type: 'button', 'aria-expanded': String(kitOpen), 'aria-label': kitOpen ? 'Hide spells and abilities' : 'Show spells and abilities' });
  const kit = el('aside', { class: 'raid-kit', 'data-open': String(kitOpen), 'aria-label': 'Spells, siege and abilities' }, [kitToggle, kitScroll]);
  kitToggle.addEventListener('click', () => {
    kitOpen = !kitOpen;
    kit.dataset.open = String(kitOpen);
    kitToggle.setAttribute('aria-expanded', String(kitOpen));
    kitToggle.setAttribute('aria-label', kitOpen ? 'Hide spells and abilities' : 'Show spells and abilities');
    try { localStorage.setItem(KIT_KEY, kitOpen ? 'open' : 'closed'); } catch { /* */ }
    hideTip();
  });

  /** A kit button: its icon, its name under it, and for limited ones the pips; for recharging ones the sweep. */
  function kitButton({ kind, face, name, cls = '', cost = null }) {
    const btn = el('button', { class: `kit-btn kit-btn--${kind} ${cls}`, type: 'button', 'aria-pressed': 'false' }, [
      el('span', { class: 'kit-btn__face' }, [face,
        kind === 'recharge' ? el('span', { class: 'kit-btn__sweep', 'aria-hidden': 'true' }) : null,
        kind === 'recharge' ? el('b', { class: 'kit-btn__secs num', 'aria-hidden': 'true' }) : null,
        cost !== null ? el('span', { class: 'kit-btn__cost num', 'aria-hidden': 'true', text: String(cost) }) : null,
      ]),
      el('span', { class: 'kit-btn__name', text: name }),
      kind === 'limited' ? el('span', { class: 'kit-btn__pips', 'aria-hidden': 'true' }) : null,
    ]);
    return btn;
  }

  /** What a kit button does, for its tooltip (press and hold, or keyboard focus). */
  function tipLines(key) {
    const th = battle.tools().th;
    if (key === 'charge') {
      const C = BALANCE.charge;
      return [C.name, C.blurb, `Recharges every ${C.cooldown}s. Troops must be on the field.`];
    }
    if (key.includes(':')) {
      const info = toolInfo(key);
      const total = toolEls.get(key)?.total ?? 0;
      const facts = [];
      if (info.radius) facts.push(`${info.radius}-tile radius`);
      if (info.seconds) facts.push(`lasts ${info.seconds}s`);
      if (info.kind === 'siege') facts.push(`${info.energy} energy`);
      return [info.name, info.blurb, facts.join(' · '), `${total} use${total === 1 ? '' : 's'} this raid (town hall ${th}). Doesn't come back until your next raid.`].filter(Boolean);
    }
    const A = BALANCE.abilities[key];
    return [A.name, A.blurb, `Ready ${A.charge}s after ${characterInfo(key)?.name ?? 'the hero'} lands, then recharges every ${abilityCooldown(key)}s.`];
  }
  // press and hold (or keyboard focus): what it does (keep-kit.js); placed on the stage once it exists
  let tips = null;
  const hideTip = () => tips?.hide();
  const armTip = (btn, key) => tips.arm(btn, () => tipLines(key));

  if (live) {
    tips = holdTips(stage);
    const T = battle.tools();
    const group = (label, kind) => el('section', { class: `raid-kit__group raid-kit__group--${kind}` }, [el('h3', { class: 'raid-kit__label', text: label })]);
    const spells = group('Spells', 'limited');
    const siege = group('Siege', 'limited');
    const abilities = group('Abilities', 'recharge');
    for (const k of Object.keys(BALANCE.spells)) {
      if (!(T.spells[k] > 0)) continue;
      const key = `spell:${k}`;
      const info = toolInfo(key);
      const btn = kitButton({ kind: 'limited', face: svg(TOOL_SVG[k], 'kit-btn__icon'), name: info.name, cls: `raid-tool--${k}` });
      armTool(btn, key);
      armTip(btn, key);
      toolEls.set(key, { btn, total: T.spells[k], shown: '' });
      spells.append(btn);
    }
    for (const k of Object.keys(BALANCE.siege)) {
      if (!(T.siege[k] > 0)) continue;
      const key = `siege:${k}`;
      const info = toolInfo(key);
      const btn = kitButton({ kind: 'limited', face: svg(TOOL_SVG[k], 'kit-btn__icon'), name: info.name.replace('Battering ram', 'Ram'), cls: `raid-tool--${k}`, cost: info.energy });
      armTool(btn, key);
      armTip(btn, key);
      toolEls.set(key, { btn, total: T.siege[k], shown: '' });
      siege.append(btn);
    }
    // Charge! and each hero's ability: they recharge
    {
      const btn = kitButton({ kind: 'recharge', face: svg(TOOL_SVG.charge, 'kit-btn__icon'), name: BALANCE.charge.name, cls: 'raid-tool--charge' });
      btn.addEventListener('click', () => { if (!btn.dataset.held) doCharge(); });
      armTip(btn, 'charge');
      chargeRef = { btn, secs: btn.querySelector('.kit-btn__secs'), shown: '' };
      abilities.append(btn);
    }
    for (const { key } of attack.deck) {
      const A = BALANCE.abilities[key];
      if (!A) continue;
      const btn = kitButton({ kind: 'recharge', face: characterCanvas(key, 40, opts.P ?? readKeepPalette()), name: A.name, cls: 'kit-btn--hero' });
      btn.hidden = true;
      btn.addEventListener('click', () => { if (!btn.dataset.held) useSpecial(key); });
      armTip(btn, key);
      specialEls.set(key, { btn, secs: btn.querySelector('.kit-btn__secs'), shown: '' });
      abilities.append(btn);
    }
    // abilities first: they're what you reach for in a hurry; then what's limited
    kitScroll.append(abilities);
    if (spells.children.length > 1) kitScroll.append(spells);
    if (siege.children.length > 1) kitScroll.append(siege);
    stage.append(kit);
  }

  let dock = null;
  let playBtn = null;
  let speedBtn = null;
  let trackFill = null;
  if (live) {
    for (let i = 0; i < slots.length; i += 1) cardEls.push(cardButton(i));
    dock = el('div', { class: 'raid-dock' }, [
      el('div', { class: 'raid-hand' }, [nextEl, ...cardEls]),
      energyEl,
    ]);
  } else {
    playBtn = el('button', { class: 'btn btn--icon raid-play', type: 'button', 'aria-label': 'Pause', onclick: () => setPlaying(!playing) });
    playBtn.innerHTML = PAUSE_SVG;
    speedBtn = el('button', {
      class: 'btn btn--sm btn--secondary raid-speed num',
      type: 'button',
      text: '1×',
      'aria-label': 'Playback speed 1×',
      onclick: () => {
        speed = speed === 1 ? 2 : 1;
        speedBtn.textContent = `${speed}×`;
        speedBtn.setAttribute('aria-label', `Playback speed ${speed}×`);
      },
    });
    trackFill = el('span', { class: 'raid-track__fill' });
    const end = stopAt ?? battle.maxTicks;
    const marks = (attack.deploys ?? []).map((d) => el('i', {
      class: 'raid-track__mark',
      style: `left: ${Math.min(100, (100 * d.tick) / Math.max(1, end)).toFixed(2)}%`,
    }));
    dock = el('div', { class: 'raid-dock raid-dock--replay' }, [
      playBtn,
      el('div', { class: 'raid-track', 'aria-hidden': 'true' }, [trackFill, ...marks]),
      speedBtn,
    ]);
  }

  const ghost = el('div', { class: 'raid-ghost', 'aria-hidden': 'true', hidden: true });
  const panel = el('div', { class: 'raid-panel', hidden: true, role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'raid-panel-title' });
  const results = el('div', { class: 'raid-results', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'raid-results-title' });

  const root = el('div', {
    class: `raid raid--${opts.mode}`,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': opts.title,
  }, [hud, stage, dock, ghost, panel, results, announcer]);
  document.body.append(root);
  if (opts.inert) opts.inert.inert = true;

  /* =========================================================== the scene == */

  // The defender's villagers: the bell rings, flags go red, and everyone
  // runs into the town hall while guards take torches to the walls.
  // (a Wild lands camp has no villagers: only its skeleton garrison, which the battle draws)
  const village = createVillage({ mode: 'raid', wild: Boolean(opts.wild) });
  village.setLayout(attack.layout.map((b) => ({ id: b.id, type: b.type, x: b.x, y: b.y, w: b.w, h: b.h, level: b.level, building: false })));

  // In 3D (as the keep is), the troops, shots and the drop zone are drawn in
  // the same stage as the defender's keep (keep-raid3d.js); the 2D overlay
  // keeps what reads as UI: health bars, numbers, the aim, effects.
  let raid3d = null;
  let world3d = null;
  const scene = createBaseScene(canvas, {
    beforeDraw: frame,
    busy: () => true,
    afterDraw: draw,
    onTap: tap,
    locked: () => true,
    life: village,
    three: new URLSearchParams(window.location.search).get('2d') !== '1',
    // a raid looks lower than the keep (≈45°), so the fighters show their sides
    elevation: RAID_ELEVATION,
    insets: () => ({ top: 96, bottom: live ? 190 : 110 }),
    onUserCamera: () => { if (following) { following = false; syncFollow(); } },
    canDoubleTap: () => !selected && !drag,
    onZoomed: (ratio) => opts.onZoomed?.(ratio),
    loadingText: live ? 'Marching to their keep…' : 'Setting up the replay…',
    async onThree(three) {
      const { createRaid3d } = await import('./keep-raid3d.js?v=111');
      const layer = await createRaid3d(three.stage, { margin: M, P: palette(), field: F, rects: dropRects, noDrop: NO_DROP, keys: [...attack.deck.map((d) => d.key), ...defenders.map((d) => d.hero ?? d.kind)].filter(Boolean), wild: Boolean(opts.wild) });
      if (closed) { layer.dispose(); return; }
      raid3d = layer;
      world3d = three.keep;
      heightK = three.stage.heightScale ?? 1;
      if (new URLSearchParams(window.location.search).get('debug') === '1') window.__raid3d = layer;
    },
    offThree() {
      raid3d?.dispose();
      raid3d = null;
      world3d = null;
      if (window.__raid3d) delete window.__raid3d;
    },
    before3d(three, f) {
      if (!raid3d) return;
      raid3d.zone(live && phase === 'battle', live && phase === 'battle' && dropping());
      raid3d.update({ S, alpha, t: clock, view: f.view, buildings: battle.buildings, heightOf: world3d?.heightOf, low: graphics() === 'low' });
    },
  });
  const view = {};
  scene.setData({
    buildings: attack.layout,
    defs: opts.defs,
    levels: opts.levels,
    mode: 'attack',
    margin: M,
    // the camera fits what's built and the drop band round it, not the whole plot
    focus: (() => {
      const pad = (R.no_drop ?? 2) + 2;
      const xs = attack.layout.length ? attack.layout : [{ x: PLOT / 2 - 2, y: PLOT / 2 - 2, w: 4, h: 4 }];
      return {
        x0: Math.max(-M, Math.min(...xs.map((b) => b.x)) - pad),
        y0: Math.max(-M, Math.min(...xs.map((b) => b.y)) - pad),
        x1: Math.min(PLOT + M, Math.max(...xs.map((b) => b.x + b.w)) + pad),
        y1: Math.min(PLOT + M, Math.max(...xs.map((b) => b.y + b.h)) + pad),
      };
    })(),
    flag: opts.flag,
    battle: {
      // The 3D keep says when a castle tower drops or the castle starts to come down.
      fell(x, z, size, kind) {
        if (kind === 'tower') { raid3d?.dust(x, z, 1.4); shake(5); }
        if (kind === 'castle') raid3d?.dust(x, z, 3.4);
      },
      // Called for every building every frame: one object, reused.
      stateOf(id) {
        const b = byId.get(id);
        if (!b) return null;
        view.destroyed = b.destroyed;
        view.revealed = b.revealed;
        view.hp = b.maxHp ? b.hp / b.maxHp : 1;
        view.flash = flash.get(id) ?? 0;
        return view;
      },
    },
  });
  scene.fit();
  // the zoom this player last left a raid at (a share of the fitted one), if any
  if (opts.zoomRatio) scene.setZoomRatio(opts.zoomRatio);
  // ?debug=1 only, for tests: the battle's state and where a field tile is on screen.
  if (new URLSearchParams(location.search).get('debug') === '1') {
    window.__raid = {
      get S() { return S; },
      get battle() { return battle; },
      get scene() { return scene; },
      layout: attack.layout,
      margin: M,
      canDrop: (x, y) => battle.canDrop(x, y),
      drop: (key, x, y) => live && tryDeploy(key, x, y),
      screenOf(tx, ty) {
        const cam = scene.camera;
        const r = canvas.getBoundingClientRect();
        return { x: r.left + cam.ox + wx(tx) * cam.s, y: r.top + cam.oy + wy(ty) * cam.s, s: cam.s };
      },
    };
  }

  /* ============================================================ the loop == */

  function frame(now) {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    clock += dt;
    const running = phase === 'battle' && !paused && (live || playing);
    if (running) {
      // the castle falling: everything slows down for a moment
      acc += dt * speed * (clock < slowUntil ? 0.28 : 1);
      let n = 0;
      while (acc >= battle.dt && !S.over && n < 12) {
        if (stopAt !== null && S.tick >= stopAt) { battle.retreat(); break; }
        stepOnce();
        acc -= battle.dt;
        n += 1;
      }
      if (S.over) { acc = 0; ended(); }
    }
    alpha = S.over || !running ? (S.over ? 1 : alpha) : Math.min(1, acc / battle.dt);
    if (phase !== 'results') cinematic(dt);
    for (const map of [flash, unitFlash]) {
      for (const [id, v] of map) {
        const next = v - dt * 5;
        if (next <= 0) map.delete(id); else map.set(id, next);
      }
    }
    syncHud();
  }

  /**
   * A replay's camera: it follows the attack, closer in while there's
   * fighting, and holds on a big building as it falls (the castle longest).
   * Eased every frame, never a jump.
   */
  let focusAt = null;
  /**
   * The action camera (live raids with Follow on, and every replay): it
   * eases after the main fight (the middle of the biggest group of troops),
   * close enough to read the fighters (FIGHT_ZOOM: a soldier about 40px tall
   * on a phone), and in closer on a big moment (a breach, a tower, the
   * castle) before easing back out. Live, it waits for the first drop and
   * holds still while a card is being placed.
   */
  function cinematic(dt) {
    if (dt <= 0) return;
    if (live && (!following || !S.deploys.length || drag || selected || phase !== 'battle')) return;
    // the biggest group: the troop with the most others within 4 tiles, and the middle of those
    let best = null; let most = 0;
    for (const a of S.units) {
      if (!a.alive || a.team !== 'atk') continue;
      let n = 0;
      for (const b of S.units) if (b.alive && b.team === 'atk' && (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < 16) n += 1;
      if (n > most) { most = n; best = a; }
    }
    const fitS = scene.camera.fitS || scene.camera.s;
    const fight = Math.max(1.45, FIGHT_ZOOM / fitS);
    let tx = 0; let ty = 0; let zoom = fight;
    if (focusAt && clock < focusAt.until) { tx = focusAt.x; ty = focusAt.y; zoom = fight * (focusAt.zoom ?? 1.3); }
    else if (best) {
      focusAt = null;
      let n = 0;
      for (const b of S.units) if (b.alive && b.team === 'atk' && (best.x - b.x) ** 2 + (best.y - b.y) ** 2 < 16) { tx += b.x; ty += b.y; n += 1; }
      tx /= n; ty /= n;
    } else { focusAt = null; return; }
    scene.ease(tx - M, ty - M, zoom, 1 - Math.exp(-dt * (zoom > fight * 1.05 ? 2.2 : 1.2)));
  }

  function stepOnce() {
    for (const p of S.projectiles) { p.ox = p.x; p.oy = p.y; }
    const events = battle.step();
    for (const e of events) onEvent(e);
  }

  function sounds(e) {
    if (!keepSound.on) return;
    switch (e.type) {
      case 'shot': if (SHOT_SOUND[e.kind]) keepSound.play(SHOT_SOUND[e.kind], { gap: 0.09, volume: e.team === 'def' ? 0.8 : 0.5 }); break;
      case 'hitBuilding': keepSound.play('hit', { gap: 0.08, volume: 0.6 }); break;
      case 'hitUnit': if (e.amount >= 120) keepSound.play('clash', { gap: 0.12, volume: 0.6 }); break;
      case 'destroyed': keepSound.play(e.kind === 'wall' ? 'hit' : 'crumble', { gap: 0.1 }); if (e.big) keepSound.play('boom', { gap: 0.2 }); break;
      case 'died': keepSound.play('death', { gap: 0.12, volume: 0.6 }); break;
      case 'spell': keepSound.play({ fireball: 'boom', lightning: 'zap', heal: 'heal', freeze: 'zap', rage: 'ability' }[e.key] ?? 'ability', { gap: 0 }); break;
      case 'ability': keepSound.play('ability', { gap: 0.1 }); break;
      case 'explode': case 'blast': case 'trap': keepSound.play('boom', { gap: 0.15, volume: 0.8 }); break;
      case 'heal': keepSound.play('heal', { gap: 0.6, volume: 0.4 }); break;
      default:
    }
  }

  /** "Wall breach!", "Tower down!", "Castle falls!", and a combo when several fall at once. */
  function shouts(e) {
    if (e.kind === 'townhall') { shout('Castle falls!', 'gold', true); return; }
    if (e.kind === 'wall') {
      if (clock - breachAt > 5) { breachAt = clock; shout('Wall breach!', 'red'); if (!focusAt) focusAt = { x: e.x, y: e.y, until: clock + 1.1, zoom: 1.2 }; }
      return;
    }
    if (DEFENSES.has(e.kind) && (!focusAt || clock >= focusAt.until)) focusAt = { x: e.x, y: e.y, until: clock + 1.3, zoom: 1.25 };
    combo.n = clock - combo.at < 2.5 ? combo.n + 1 : 1;
    combo.at = clock;
    if (combo.n >= 3) shout(`Rampage ×${combo.n}!`, 'gold', true);
    else if (combo.n === 2) shout('Double!', 'gold');
    else if (DEFENSES.has(e.kind) && clock - towerAt > 1.5) { towerAt = clock; shout('Tower down!', 'blue'); }
  }

  let shoutTimer = 0;
  function shout(text, tone = 'gold', big = false) {
    shoutEl.textContent = text;
    shoutEl.dataset.tone = tone;
    shoutEl.classList.toggle('is-big', big);
    shoutEl.classList.remove('is-on');
    void shoutEl.offsetWidth;
    shoutEl.classList.add('is-on');
    clearTimeout(shoutTimer);
    shoutTimer = setTimeout(() => shoutEl.classList.remove('is-on'), big ? 1700 : 1200);
  }

  /* --- loot: an estimate that grows as the keep falls, and coins that fly to it --- */

  const GOLD_KEEPERS = new Set(['goldmine', 'vault', 'townhall']);
  const coinAt = new Map();   // building id -> clock of its last burst
  const L = BALANCE.loot;
  const vaultMax = Math.max(0, Math.min(Math.floor(((attack.defender_gold ?? 0) * L.vaultPercent) / 100), (attack.defender_gold ?? 0) - L.defenderFloor));
  let lootShown = 0;
  function lootNow() {
    // a Wild lands camp pays by how much fell, up to what's left of the day's cap (opts.wild.goldAt)
    if (opts.wild) return opts.wild.goldAt(S.destruction);
    let mines = 0;
    for (const b of battle.buildings) if (b.destroyed && b.type === 'goldmine') mines += Math.floor(((b.stock ?? 0) * L.minePercent) / 100);
    return Math.floor((vaultMax * S.destruction) / 100) + mines;
  }
  const coinPool = [];
  let coinsFlying = 0;
  function coinsFrom(fx, fy, n) {
    if (phase !== 'battle' || reduced || !lootEl.isConnected) return;
    const cam = scene.camera;
    const r = canvas.getBoundingClientRect();
    const sx = r.left + cam.ox + wx(fx) * cam.s;
    const sy = r.top + cam.oy + (wy(fy) - 20) * cam.s;
    const to = lootEl.querySelector('.raid-loot__coin').getBoundingClientRect();
    for (let i = 0; i < n && coinsFlying < 24; i += 1) {
      const coin = coinPool.pop() ?? svg(COIN_SVG, 'raid-flycoin');
      root.append(coin);
      coinsFlying += 1;
      const ox = (Math.random() - 0.5) * 60;
      const up = 30 + Math.random() * 40;
      const dx = to.left + to.width / 2 - sx;
      const dy = to.top + to.height / 2 - sy;
      const a = coin.animate([
        { transform: `translate(${sx}px, ${sy}px) scale(0.6)`, opacity: 1 },
        { transform: `translate(${sx + ox}px, ${sy - up}px) scale(1.1)`, opacity: 1, offset: 0.3 },
        { transform: `translate(${sx + dx}px, ${sy + dy}px) scale(0.7)`, opacity: 0.9 },
      ], { duration: 650 + i * 70 + Math.random() * 120, easing: 'cubic-bezier(0.5, 0, 0.75, 0.4)', delay: i * 40 });
      a.onfinish = () => {
        coin.remove();
        coinsFlying -= 1;
        if (coinPool.length < 24) coinPool.push(coin);
        lootEl.classList.remove('is-bump');
        void lootEl.offsetWidth;
        lootEl.classList.add('is-bump');
      };
    }
  }

  /* --- effects from the battle's events --- */

  const wx = (x) => (x - M) * TILE;
  const wy = (y) => (y - M) * TILE * TILT;
  const addFx = (o) => {
    if (fx.length > 280) fx.shift();
    fx.push({ born: clock, ...o });
  };
  const shake = (n) => { if (!reduced) scene.shake(n); };

  function debris(x, y, count, colors, power = 1) {
    if (reduced) return;
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * TAU;
      const v = (40 + Math.random() * 70) * power;
      addFx({
        type: 'bit', x, y, life: 0.6 + Math.random() * 0.4,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v * TILT, z: 6, vz: (90 + Math.random() * 110) * power,
        size: 1.6 + Math.random() * 2.4 * power, color: colors[i % colors.length],
      });
    }
  }

  function smoke(x, y, r, n, P) {
    for (let i = 0; i < n; i += 1) {
      addFx({
        type: 'puff', x: x + (Math.random() - 0.5) * r, y: y + (Math.random() - 0.5) * r * 0.6,
        r: r * (0.35 + Math.random() * 0.3), life: 0.7 + Math.random() * 0.5, rise: 14 + Math.random() * 14,
        color: P ? P.ink : null,
      });
    }
  }

  function number(x, y, amount, kind) {
    addFx({ type: 'text', x: x + (Math.random() - 0.5) * 10, y, text: String(amount), kind, life: 0.8 });
  }

  // combos: buildings (not walls) that fall close together
  const combo = { n: 0, at: -9 };
  let breachAt = -9;
  let towerAt = -9;
  const SHOT_SOUND = { arrow: 'arrow', bolt: 'arrow', ball: 'cannon', bomb: 'cannon', boulder: 'cannon', orb: 'magic', spark: 'magic', frost: 'magic', fireball: 'magic' };

  function onEvent(e) {
    const P = palette();
    sounds(e);
    if (e.type === 'destroyed' && e.kind !== 'trap') shouts(e);
    if (raid3d) {
      raid3d.event(e);
      // a defence that shot: its defender (or the cannon) turns and looses it; the shot itself is the battle's
      if (e.type === 'shot' && e.team === 'def' && e.id && world3d) {
        const p = S.projectiles.findLast((q) => q.from && q.sx === e.x && q.sy === e.y);
        if (p) world3d.defend.fire(e.id, p.tx - M, p.ty - M, true);
      }
    }
    switch (e.type) {
      case 'hitBuilding': {
        flash.set(e.id, 1);
        const b = byId.get(e.id);
        if (e.amount >= 100) number(wx(e.x), wy(e.y) - (HEIGHTS[b?.type] ?? 30) * 0.7, e.amount, 'building');
        if (e.amount >= 220) shake(2.5);
        // gold bursts out of what keeps it, and flies to the loot counter
        if (b && GOLD_KEEPERS.has(b.type) && clock - (coinAt.get(e.id) ?? -9) > 0.35) { coinAt.set(e.id, clock); coinsFrom(e.x, e.y, 2); }
        if (!reduced && Math.random() < 0.5) debris(wx(e.x), wy(e.y) - 10, 2, [P.stone, P.gold], 0.5);
        break;
      }
      case 'destroyed': {
        const x = wx(e.x);
        const y = wy(e.y);
        if (e.kind === 'wall') {
          debris(x, y, 5, [P.stoneDark, P.stone], 0.7);
          smoke(x, y, 16, 2, P);
          break;
        }
        const big = e.big;
        addFx({ type: 'ring', x, y, r: (big ? 2.2 : 1.4) * TILE, color: P.gold, width: 5, life: 0.45 });
        addFx({ type: 'flash', x, y: y - 14, r: (big ? 2 : 1.3) * TILE, life: 0.22 });
        debris(x, y - 8, big ? 16 : 9, [P.stoneDark, P.woodDark, P.stone, P.gold], big ? 1.3 : 1);
        smoke(x, y, big ? 46 : 30, big ? 6 : 4, P);
        if (e.kind === 'townhall') {
          shake(18);
          if (!reduced) slowUntil = clock + 1.4;
          say('The town hall is down: a star.');
          focusAt = { x: e.x, y: e.y, until: clock + 2.2, zoom: 1.4 };
        } else shake(big ? 6 : 3.5);
        if (GOLD_KEEPERS.has(e.kind)) coinsFrom(e.x, e.y, e.kind === 'goldmine' ? 8 : 6);
        if (e.big && !focusAt) focusAt = { x: e.x, y: e.y, until: clock + 1.2 };
        break;
      }
      case 'hitUnit':
        unitFlash.set(e.id, 1);
        if (pieces.has(e.id)) pieces.get(e.id).hitAt = clock;
        number(wx(e.x), wy(e.y) - 34, e.amount, e.team === 'def' ? 'building' : 'unit');
        if (e.amount >= 200) shake(2);
        break;
      case 'died': {
        // the body falls where it stood, then fades (drawn by drawFallen)
        const v = pieces.get(e.id);
        if (fallen.length > 30) fallen.shift();
        fallen.push({ key: ART[e.key] ?? e.key, x: v ? v.x + v.ox : wx(e.x), y: v ? v.y + v.oy : wy(e.y), face: v ? Math.sign(v.face) || 1 : 1, size: SIZE[e.key] ?? 38, at: clock, id: e.id });
        pieces.delete(e.id);
        smoke(wx(e.x), wy(e.y) - 10, 18, 3, P);
        addFx({ type: 'ring', x: wx(e.x), y: wy(e.y), r: 18, color: P.white, width: 2, life: 0.3 });
        if (e.team === 'def' && GUARDS[e.key]) say(`A ${GUARDS[e.key].name.toLowerCase()} fell.`);
        break;
      }
      case 'shot':
        if (e.team === 'def' && e.kind === 'ball') {
          addFx({ type: 'puff', x: wx(e.x), y: wy(e.y) - 18, r: 7, life: 0.4, rise: 10, color: P.white });
        }
        break;
      case 'blast':
        addFx({
          type: 'ring', x: wx(e.x), y: wy(e.y), r: e.r * TILE,
          color: e.team === 'def' ? P.rarityEpic : P.gold, width: 4, life: 0.4, fill: true,
        });
        if (e.team === 'atk') shake(1.5);
        break;
      case 'trap':
        if (e.kind === 'bombtrap') {
          addFx({ type: 'flash', x: wx(e.x), y: wy(e.y) - 8, r: e.r * TILE, life: 0.25 });
          addFx({ type: 'ring', x: wx(e.x), y: wy(e.y), r: e.r * TILE, color: P.fire, width: 6, life: 0.55, fill: true });
          debris(wx(e.x), wy(e.y), 14, [P.woodDark, P.stoneDark, P.fire], 1.4);
          smoke(wx(e.x), wy(e.y), 40, 5, P);
          shake(9);
          show('A bomb trap!', 'bad');
          break;
        }
        addFx({ type: 'ring', x: wx(e.x), y: wy(e.y), r: e.r * TILE, color: P.negative, width: 5, life: 0.5, fill: true });
        addFx({ type: 'spikes', x: wx(e.x), y: wy(e.y), life: 0.6 });
        debris(wx(e.x), wy(e.y), 8, [P.steel, P.stoneDark], 1.1);
        shake(6);
        show('A trap!', 'bad');
        break;
      case 'explode':
        addFx({ type: 'flash', x: wx(e.x), y: wy(e.y) - 10, r: e.r * TILE, life: 0.22 });
        addFx({ type: 'ring', x: wx(e.x), y: wy(e.y), r: e.r * TILE, color: P.fire, width: 5, life: 0.45, fill: true });
        debris(wx(e.x), wy(e.y) - 6, 10, [P.stoneDark, P.woodDark, P.fire], 1.2);
        smoke(wx(e.x), wy(e.y), 30, 4, P);
        shake(5);
        break;
      case 'freeze':
        addFx({ type: 'ring', x: wx(e.x), y: wy(e.y), r: 1.2 * TILE, color: P.waterLight, width: 4, life: 0.5, fill: true });
        break;
      case 'block':
        addFx({ type: 'ring', x: wx(e.x), y: wy(e.y) - 24, r: 12, color: P.gold, width: 2.5, life: 0.25 });
        break;
      case 'spell': {
        const col = P[SPELL_COLOUR[e.key]] ?? P.gold;
        const X = wx(e.x);
        const Y = wy(e.y);
        addFx({ type: 'ring', x: X, y: Y, r: e.r * TILE, color: col, width: 6, life: 0.6, fill: true });
        addFx({ type: 'flash', x: X, y: Y - 10, r: e.r * TILE, life: 0.25 });
        if (e.key === 'lightning') {
          const pts = [];
          for (let i = 0; i <= 6; i += 1) pts.push({ x: X + (i % 2 ? 1 : -1) * (i < 6 ? 10 + Math.random() * 12 : 0), y: Y - 320 + (320 * i) / 6 });
          addFx({ type: 'bolt', points: pts, life: 0.5 });
          shake(7);
        }
        if (e.key === 'fireball') { debris(X, Y - 8, 12, [P.fire, P.gold, P.stoneDark], 1.2); smoke(X, Y, e.r * TILE, 5, P); shake(6); }
        addFx({ type: 'label', x: X, y: Y - 60, text: `${BALANCE.spells[e.key]?.name ?? 'Spell'}!`, life: 1.2 });
        if (e.key === 'fireball' || e.key === 'lightning') raid3d?.dust(e.x - M, e.y - M, e.r * 1.2);
        break;
      }
      case 'chain':
        addFx({ type: 'bolt', points: e.points.map((q) => ({ x: wx(q.x), y: wy(q.y) - 20 })), life: 0.45 });
        break;
      case 'burn':
        smoke(wx(e.x), wy(e.y), e.r * TILE, 2, P);
        break;
      case 'ability': {
        const A = BALANCE.abilities[e.key];
        addFx({ type: 'ring', x: wx(e.x), y: wy(e.y), r: Math.max(1.2, e.r) * TILE, color: P.gold, width: 5, life: 0.6, fill: true });
        addFx({ type: 'flash', x: wx(e.x), y: wy(e.y) - 12, r: Math.max(1, e.r) * TILE * 0.8, life: 0.2 });
        addFx({ type: 'label', x: wx(e.x), y: wy(e.y) - 64, text: `${A?.name ?? 'Special'}!`, life: 1.4 });
        if (!reduced && (A?.damage || A?.wallDamage)) { debris(wx(e.x), wy(e.y) - 8, 10, [P.gold, P.stoneDark, P.fire], 1.1); shake(5); }
        break;
      }
      case 'usedAbility':
        if (!e.error) say(`${BALANCE.abilities[e.card]?.name ?? 'A special'}.`);
        break;
      case 'heal':
        addFx({ type: 'ring', x: wx(e.x), y: wy(e.y), r: e.r * TILE, color: P.positive, width: 3, life: 0.6, fill: true });
        break;
      case 'deployed':
        if (!e.error) {
          addFx({ type: 'ring', x: wx(e.x), y: wy(e.y), r: 0.9 * TILE, color: P.white, width: 3, life: 0.4 });
          addFx({ type: 'label', x: wx(e.x), y: wy(e.y) - 52, text: shortName(e.card), life: 1.3 });
        }
        break;
      default:
    }
  }

  /* ============================================================= drawing == */

  let lastP = opts.P ?? readKeepPalette();
  const palette = () => lastP;

  function draw(c, { t, cam, P }) {
    lastP = P;
    const k0 = 1 / cam.s;   // world pixels per screen pixel
    // bars, numbers and labels: a screen size, a little bigger close in and smaller far out,
    // so they stay readable without hiding the fight
    const k = k0 * Math.min(1.45, Math.max(0.8, Math.sqrt(cam.s / 1.2)));
    const strong = live && phase === 'battle' && dropping();
    if (!raid3d) drawZone(c, P, strong, k);
    drawZones(c, P);

    if (range && range.until > clock) drawRange(c, P, k);
    else range = null;
    drawFrozen(c, P);

    // Troops (and the fallen), back to front.
    for (const u of S.units) if (!born.has(u.id)) born.set(u.id, clock);
    const units = S.units.map((u) => ({ u, x: u.px + (u.x - u.px) * alpha, y: u.py + (u.y - u.py) * alpha }));
    settle(units);
    if (!raid3d) {
      const items = units.map((it) => ({ it, y: pieces.get(it.u.id).y + pieces.get(it.u.id).oy }));
      for (const f of fallen) items.push({ f, y: f.y - 2 });
      items.sort((a, b) => a.y - b.y);
      for (const e of items) {
        if (e.f) drawFallen(c, e.f, P, t);
        else drawUnit(c, e.it, P, t);
      }
      for (const p of S.projectiles) drawProjectile(c, p, P);
    }
    for (let i = fallen.length - 1; i >= 0; i -= 1) if (clock - fallen[i].at > FALL_SECONDS) fallen.splice(i, 1);

    // Health bars over everything solid.
    for (const b of battle.buildings) {
      if (b.destroyed || b.hp >= b.maxHp || b.type === 'trap') continue;
      const def = opts.defs.get(b.type);
      const x = wx(b.x) + (def.width * TILE) / 2;
      const y = wy(b.y) - (HEIGHTS[b.type] ?? 30) * heightK + 4;
      bar(c, x, y, Math.min(46, Math.max(22, def.width * TILE * cam.s * 0.7)) * k, 5 * k, b.hp / b.maxHp, P.negative, P);
    }
    for (const { u, x, y } of units) {
      if (u.hp >= u.maxHp) continue;
      const size = (SIZE[u.key] ?? 38) * (raid3d ? heightK : 1);
      bar(c, wx(x), wy(y) - size - lift(u, t) - 4, (size > 46 ? 30 : 22) * k, 4 * k, u.hp / u.maxHp, u.team === 'def' ? P.info : P.positive, P);
    }

    drawFx(c, P, k);
    if (live && phase === 'battle') drawAim(c, P, t, k);
  }

  const SPELL_COLOUR = { fireball: 'fire', lightning: 'waterLight', heal: 'positive', freeze: 'waterLight', rage: 'magic' };

  /** Where a spell would land: its ring on the ground, pulsing, in its colour. */
  function drawSpellAim(c, P, t, k, spell, at) {
    const sp = BALANCE.spells[spell];
    const X = wx(at.x);
    const Y = wy(at.y);
    const r = sp.radius * TILE;
    const col = P[SPELL_COLOUR[spell]] ?? P.gold;
    const pulse = reduced ? 1 : 1 + Math.sin(t * 6) * 0.03;
    c.save();
    c.beginPath();
    c.ellipse(X, Y, r * pulse, r * TILT * pulse, 0, 0, TAU);
    c.fillStyle = rgba(col, 0.22);
    c.fill();
    c.setLineDash([10 * k, 6 * k]);
    c.lineDashOffset = -(t * 40) % (16 * k);
    c.lineWidth = 3 * k;
    c.strokeStyle = rgba(col, 0.95);
    c.stroke();
    c.setLineDash([]);
    c.beginPath();
    c.ellipse(X, Y, 4 * k, 4 * k * TILT, 0, 0, TAU);
    c.fillStyle = rgba(P.white);
    c.fill();
    const size = 12 * k;
    c.font = `800 ${size}px ${P.mono}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 3 * k;
    c.strokeStyle = rgba(P.ink, 0.8);
    c.strokeText(sp.name, X, Y - r * TILT - 12 * k);
    c.fillStyle = rgba(P.white);
    c.fillText(sp.name, X, Y - r * TILT - 12 * k);
    c.restore();
  }

  /** Where a machine would land: green where it may, red where it can't, and what it costs. */
  function drawSiegeAim(c, P, k, machine, at) {
    const ok = battle.canDrop(roundPos(at.x), roundPos(at.y));
    const need = battle.tools().siegeCost[machine];
    const X = wx(at.x);
    const Y = wy(at.y);
    c.save();
    c.beginPath();
    c.ellipse(X, Y, 0.9 * TILE, 0.9 * TILE * TILT, 0, 0, TAU);
    c.fillStyle = rgba(ok ? P.positive : P.negative, 0.28);
    c.fill();
    c.lineWidth = 2.5 * k;
    c.strokeStyle = rgba(ok ? P.positive : P.negative, 0.95);
    c.stroke();
    if (machine === 'catapult') drawRangeRing(c, P, X, Y, { r: BALANCE.troops.catapult.range, colour: 'btnGold' }, { k, alpha: 0.7 });
    if (S.energy < need) {
      const size = 11 * k;
      c.font = `800 ${size}px ${P.mono}`;
      c.textAlign = 'center';
      c.lineWidth = 3 * k;
      c.strokeStyle = rgba(P.ink, 0.8);
      c.strokeText(`needs ${need / 1000}`, X, Y - 30 * k);
      c.fillStyle = rgba(P.white);
      c.fillText(`needs ${need / 1000}`, X, Y - 30 * k);
    }
    c.restore();
  }

  /** Something that has to land outside the red is picked (a spell lands anywhere). */
  function dropping() {
    const key = drag?.moved ? drag.key : selected;
    return Boolean(key) && !key.startsWith('spell:');
  }

  function bar(c, cx, y, w, h, frac, color, P) {
    c.fillStyle = rgba(P.ink, 0.6);
    roundRect(c, cx - w / 2 - 1, y - 1, w + 2, h + 2, (h + 2) / 2);
    c.fill();
    c.fillStyle = rgba(color);
    roundRect(c, cx - w / 2, y, Math.max(h, w * frac), h, h / 2);
    c.fill();
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  /**
   * Where troops may land: all the grass, less a red area round every
   * building (BALANCE.battle.noDrop tiles; hidden traps don't show). Brighter
   * while a card is picked. The red is one path, so overlaps don't darken.
   */
  const NO_DROP = R.no_drop ?? 0;
  const dropRects = attack.layout.filter((b) => !TRAPS.has(b.type));
  function noDropPath(c) {
    const T = TILE;
    const D = TILE * TILT;
    c.beginPath();
    for (const b of dropRects) {
      const x = (b.x - NO_DROP) * T;
      const y = (b.y - NO_DROP) * D;
      const w = (b.w + 2 * NO_DROP) * T;
      const h = (b.h + 2 * NO_DROP) * D;
      const r = Math.min(NO_DROP * T, w / 2, h / 2);
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    }
  }
  function drawZone(c, P, strong, k) {
    if (!live || phase !== 'battle') return;
    const T = TILE;
    const D = TILE * TILT;
    c.save();
    c.fillStyle = rgba(strong ? P.accent : P.white, strong ? 0.16 : 0.07);
    c.fillRect(-M * T, -M * D, F * T, F * D);
    noDropPath(c);
    c.fillStyle = rgba(P.negative, strong ? 0.3 : 0.14);
    c.fill('nonzero');
    if (strong) {
      c.setLineDash([8 * k, 6 * k]);
      c.lineDashOffset = -(clock * 30) % (14 * k);
      c.lineWidth = 2 * k;
      c.strokeStyle = rgba(P.accent, 0.9);
      c.strokeRect(-M * T, -M * D, F * T, F * D);
    }
    c.restore();
  }

  /** Burning ground: a flickering fire patch for each zone. */
  function drawZones(c, P) {
    for (const z of S.zones) {
      const x = wx(z.x);
      const y = wy(z.y);
      const r = z.r * TILE;
      const fire = z.kind === 'fire';
      const flick = reduced ? 0.8 : fire ? 0.7 + Math.sin(clock * 18 + z.x) * 0.15 : 0.75 + Math.sin(clock * 4 + z.x) * 0.1;
      const inner = fire ? (P.fireCore ?? P.gold) : z.kind === 'heal' ? P.white : P.magic;
      const outer = fire ? P.fire : z.kind === 'heal' ? P.positive : P.magic;
      c.save();
      c.globalAlpha = Math.min(1, z.left / 10) * flick;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(inner, fire ? 0.7 : 0.35));
      g.addColorStop(0.6, rgba(outer, fire ? 0.45 : 0.3));
      g.addColorStop(1, rgba(outer, 0));
      c.fillStyle = g;
      c.beginPath();
      c.ellipse(x, y, r, r * TILT, 0, 0, TAU);
      c.fill();
      c.restore();
    }
  }

  /** A frosty glaze over every defence that's frozen. */
  function drawFrozen(c, P) {
    for (const b of battle.buildings) {
      if (!b.frozen || b.destroyed) continue;
      const x = wx(b.cx);
      const y = wy(b.cy);
      c.save();
      c.globalAlpha = Math.min(1, b.frozen / 10) * 0.75;
      c.fillStyle = rgba(P.waterLight, 0.4);
      c.beginPath();
      c.ellipse(x, y - 18, b.w * TILE * 0.55, (HEIGHTS[b.type] ?? 40) * 0.5, 0, 0, TAU);
      c.fill();
      c.strokeStyle = rgba(P.white, 0.9);
      c.lineWidth = 1.5;
      for (let i = 0; i < 3; i += 1) {
        const ox = (i - 1) * 9;
        c.beginPath();
        c.moveTo(x + ox, y - 30); c.lineTo(x + ox, y - 18);
        c.moveTo(x + ox - 5, y - 24); c.lineTo(x + ox + 5, y - 24);
        c.stroke();
      }
      c.restore();
    }
  }

  function drawRange(c, P, k) {
    const b = byId.get(range.id);
    if (!b || b.destroyed) { range = null; return; }
    const reach = buildingAt(b.type, b.level).range + Math.max(b.w, b.h) / 2;
    const fade = Math.min(1, (range.until - clock) / 0.3);
    c.save();
    c.globalAlpha = fade;
    c.beginPath();
    c.ellipse(wx(b.cx), wy(b.cy), reach * TILE, reach * TILE * TILT, 0, 0, TAU);
    c.fillStyle = rgba(P.white, 0.14);
    c.fill();
    c.setLineDash([7 * k, 5 * k]);
    c.lineWidth = 2 * k;
    c.strokeStyle = rgba(P.white, 0.9);
    c.stroke();
    c.restore();
  }

  function lift(u, t) {
    if (u.flying) return 22 + Math.sin(t * 3 + u.id) * 2;
    if (u.floats) return 8 + Math.sin(t * 2.5 + u.id) * 1.5;
    return 0;
  }

  /**
   * Eases every piece's drawn position after the battle's (a time constant
   * of EASE seconds: a corner on its path becomes a curve, a jump becomes a
   * glide), keeps pieces of a side from standing in each other, turns them
   * gradually and counts how far their feet have walked.
   */
  const EASE = 0.09;
  const FALL_SECONDS = 1.5;
  function settle(units) {
    const dt = Math.min(0.1, Math.max(0, clock - shownClock));
    shownClock = clock;
    const k = 1 - Math.exp(-dt / EASE);
    const turn = 1 - Math.exp(-dt * 9);
    for (const it of units) {
      const X = wx(it.x);
      const Y = wy(it.y);
      let v = pieces.get(it.u.id);
      if (!v) { v = { x: X, y: Y, ox: 0, oy: 0, face: it.u.facing || 1, dist: 0, speed: 0, hitAt: -9, px: 0, py: 0 }; pieces.set(it.u.id, v); }
      const nx = v.x + (X - v.x) * k;
      const ny = v.y + (Y - v.y) * k;
      const step = Math.hypot(nx - v.x, (ny - v.y) / TILT);
      v.dist += step;
      v.speed += ((dt > 0 ? step / dt : 0) - v.speed) * Math.min(1, dt * 6);
      v.x = nx; v.y = ny;
      v.face += ((it.u.facing || 1) - v.face) * turn;
      v.px = 0; v.py = 0;
    }
    // a gentle push apart between pieces of the same side that stand too close
    const R = TILE * 0.62;
    for (let i = 0; i < units.length; i += 1) {
      const a = pieces.get(units[i].u.id);
      for (let j = i + 1; j < units.length; j += 1) {
        if (units[i].u.team !== units[j].u.team) continue;
        const b = pieces.get(units[j].u.id);
        let dx = (a.x + a.ox) - (b.x + b.ox);
        let dy = ((a.y + a.oy) - (b.y + b.oy)) / TILT;
        let d = Math.hypot(dx, dy);
        if (d >= R) continue;
        if (d < 0.01) { dx = units[i].u.id < units[j].u.id ? 1 : -1; dy = 0; d = 1; }
        const push = (R - d) / R;
        a.px += (dx / d) * push; a.py += (dy / d) * push;
        b.px -= (dx / d) * push; b.py -= (dy / d) * push;
      }
    }
    const kk = 1 - Math.exp(-dt * 5);
    for (const it of units) {
      const v = pieces.get(it.u.id);
      v.ox += (v.px * TILE * 0.35 - v.ox) * kk;
      v.oy += (v.py * TILE * 0.35 * TILT - v.oy) * kk;
    }
    if (pieces.size > units.length + 40) for (const id of pieces.keys()) if (!units.some((it) => it.u.id === id)) pieces.delete(id);
  }

  /** The dead: they fall where they stood and fade (the figure's own 'die'). */
  function drawFallen(c, f, P, t) {
    const p = (clock - f.at) / FALL_SECONDS;
    if (p >= 1) return;
    c.save();
    if (p > 0.7) c.globalAlpha = Math.max(0, 1 - (p - 0.7) / 0.3);
    drawCharacter(c, f.key, f.x, f.y, f.size, P, { t, anim: 'die', phase: Math.min(1, p * 1.15), seed: f.id, facing: f.face, shadow: false });
    c.restore();
  }

  function drawUnit(c, { u }, P, t) {
    const v = pieces.get(u.id);
    const X = v.x + v.ox;
    const Y = v.y + v.oy;
    const size = SIZE[u.key] ?? 38;
    const up = lift(u, t);
    const landed = (clock - (born.get(u.id) ?? clock)) / 0.22;
    const drop = reduced ? 0 : Math.max(0, 1 - landed) ** 2 * 30;
    // a soft shadow cast down and to the right (the light is top-left)
    blob(c, X + size * 0.08, Y + 1, size * (up ? 0.18 : 0.24), size * 0.075, P.shade ?? P.ink, up ? 0.25 : 0.4);

    const key = ART[u.key] ?? u.key;
    // the way it faces turns through the side, never flips: a third of the way it's side-on
    const face = Math.abs(v.face) < 0.3 ? 0.3 * (Math.sign(v.face) || 1) : v.face;
    const hit = clock - v.hitAt;
    // striking, flinching from a blow, running, walking or waiting
    const anim = u.attacking ? 'attack' : hit < 0.3 ? 'hit' : v.speed > TILE * 1.7 ? 'run' : v.speed > 3 ? 'walk' : 'idle';
    const phase = u.attacking && u.hitTicks ? 1 - Math.max(0, u.cooldown) / u.hitTicks : anim === 'hit' ? hit / 0.3 : 0;
    const paint = () => {
      c.save();
      c.translate(X, Y - up - drop);
      drawCharacter(c, key, 0, 0, size, P, { t: t + u.id * 0.37, shadow: false, anim, phase, seed: u.id, facing: face, dist: v.dist });
      c.restore();
    };
    paint();
    const f = unitFlash.get(u.id);
    if (f > 0.05) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = f * 0.55;
      paint();
      c.restore();
    }
  }

  function drawProjectile(c, p, P) {
    const ox = p.ox ?? p.x;
    const oy = p.oy ?? p.y;
    const x = wx(ox + (p.x - ox) * alpha);
    const y = wy(oy + (p.y - oy) * alpha) - 8;
    const dx = p.tx - p.x;
    const dy = (p.ty - p.y) * TILT;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    if (p.kind === 'arrow') {
      const ux = dx / d;
      const uy = dy / d;
      c.strokeStyle = rgba(P.woodDark);
      c.lineWidth = 2;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(x - ux * 10, y - uy * 10);
      c.lineTo(x, y);
      c.stroke();
      c.fillStyle = rgba(P.steel);
      c.beginPath();
      c.arc(x, y, 1.8, 0, TAU);
      c.fill();
    } else if (p.kind === 'ball') {
      c.fillStyle = rgba(P.ink, 0.25);
      c.beginPath(); c.ellipse(x, y + 10, 4, 1.6, 0, 0, TAU); c.fill();
      c.fillStyle = rgba(P.ink);
      c.beginPath(); c.arc(x, y, 4.2, 0, TAU); c.fill();
      c.fillStyle = rgba(P.white, 0.35);
      c.beginPath(); c.arc(x - 1.3, y - 1.4, 1.4, 0, TAU); c.fill();
    } else if (p.kind === 'bomb') {
      c.fillStyle = rgba(P.ink);
      c.beginPath(); c.arc(x, y, 4.6, 0, TAU); c.fill();
      c.fillStyle = rgba(P.gold);
      c.beginPath(); c.arc(x + 3, y - 4, 1.8 + Math.random(), 0, TAU); c.fill();
    } else if (p.kind === 'bolt') {
      const ux = dx / d;
      const uy = dy / d;
      c.strokeStyle = rgba(P.outline);
      c.lineWidth = 3.2;
      c.lineCap = 'round';
      c.beginPath(); c.moveTo(x - ux * 13, y - uy * 13); c.lineTo(x, y); c.stroke();
      c.strokeStyle = rgba(P.steel);
      c.lineWidth = 1.8;
      c.beginPath(); c.moveTo(x - ux * 13, y - uy * 13); c.lineTo(x, y); c.stroke();
    } else if (p.kind === 'fireball') {
      c.fillStyle = rgba(P.fire, 0.35);
      c.beginPath(); c.arc(x, y, 10, 0, TAU); c.fill();
      c.fillStyle = rgba(P.fireCore ?? P.gold);
      c.beginPath(); c.arc(x, y, 5, 0, TAU); c.fill();
    } else {
      // orb (mage tower), spark (wizard) and frost (the witch): a glowing ball.
      const color = p.kind === 'orb' ? P.rarityEpic : p.kind === 'frost' ? P.waterLight : P.info;
      c.fillStyle = rgba(color, 0.3);
      c.beginPath(); c.arc(x, y, 8, 0, TAU); c.fill();
      c.fillStyle = rgba(mix(color, P.white, 0.4));
      c.beginPath(); c.arc(x, y, 4, 0, TAU); c.fill();
    }
  }

  function drawFx(c, P, k) {
    for (let i = fx.length - 1; i >= 0; i -= 1) {
      if (clock - fx[i].born > fx[i].life) fx.splice(i, 1);
    }
    for (const f of fx) {
      const age = clock - f.born;
      const q = Math.min(1, age / f.life);
      const out = 1 - (1 - q) ** 3;   // ease out
      switch (f.type) {
        case 'ring': {
          const r = f.r * (0.35 + 0.65 * out);
          c.save();
          c.globalAlpha = 1 - q;
          c.beginPath();
          c.ellipse(f.x, f.y, r, r * TILT, 0, 0, TAU);
          if (f.fill) { c.fillStyle = rgba(f.color, 0.22); c.fill(); }
          c.lineWidth = f.width * (1 - q * 0.5);
          c.strokeStyle = rgba(f.color);
          c.stroke();
          c.restore();
          break;
        }
        case 'flash': {
          c.save();
          c.globalAlpha = (1 - q) * 0.9;
          const g = c.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
          g.addColorStop(0, rgba(P.white));
          g.addColorStop(0.4, rgba(P.gold, 0.85));
          g.addColorStop(1, rgba(P.gold, 0));
          c.fillStyle = g;
          c.beginPath(); c.arc(f.x, f.y, f.r, 0, TAU); c.fill();
          c.restore();
          break;
        }
        case 'bit': {
          const tt = age;
          const z = Math.max(0, f.z + f.vz * tt - 260 * tt * tt);
          c.fillStyle = rgba(f.color, 1 - q * q);
          c.fillRect(f.x + f.vx * tt - f.size / 2, f.y + f.vy * tt - z - f.size / 2, f.size, f.size);
          break;
        }
        case 'puff': {
          c.fillStyle = rgba(f.color ? mix(f.color, P.white, 0.55) : P.white, (1 - q) * 0.45);
          c.beginPath();
          c.arc(f.x, f.y - f.rise * out, f.r * (0.6 + out * 0.8), 0, TAU);
          c.fill();
          break;
        }
        case 'spikes': {
          c.save();
          c.globalAlpha = 1 - q;
          c.fillStyle = rgba(P.steel);
          const up = Math.sin(Math.min(1, q * 3) * Math.PI / 2) * 14;
          for (let i = -2; i <= 2; i += 1) {
            c.beginPath();
            c.moveTo(f.x + i * 7 - 3, f.y + Math.abs(i) * 2);
            c.lineTo(f.x + i * 7, f.y + Math.abs(i) * 2 - up);
            c.lineTo(f.x + i * 7 + 3, f.y + Math.abs(i) * 2);
            c.fill();
          }
          c.restore();
          break;
        }
        case 'bolt': {
          c.save();
          c.globalAlpha = 1 - q;
          c.strokeStyle = rgba(P.waterLight);
          c.lineWidth = 3;
          c.lineJoin = 'round';
          c.beginPath();
          f.points.forEach((pt, i) => (i ? c.lineTo(pt.x, pt.y) : c.moveTo(pt.x, pt.y)));
          c.stroke();
          c.strokeStyle = rgba(P.white);
          c.lineWidth = 1.2;
          c.stroke();
          c.restore();
          break;
        }
        case 'text': {
          // damage: big and outlined, so it reads over grass, stone and smoke
          const size = 16 * k * (q < 0.15 ? 1 + (0.15 - q) * 3 : 1);
          c.font = `900 ${size}px ${P.mono}`;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.globalAlpha = q < 0.7 ? 1 : 1 - (q - 0.7) / 0.3;
          const y = f.y - out * 24 * k;
          c.lineJoin = 'round';
          c.lineWidth = 4.5 * k;
          c.strokeStyle = rgba(P.ink, 0.9);
          c.strokeText(f.text, f.x, y);
          c.fillStyle = rgba(f.kind === 'unit' ? mix(P.negative, P.white, 0.25) : P.white);
          c.fillText(f.text, f.x, y);
          c.globalAlpha = 1;
          break;
        }
        case 'label': {
          const size = 11 * k;
          c.font = `700 ${size}px ${P.font}`;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          const w = c.measureText(f.text).width + size * 1.4;
          const y = f.y - out * 10 * k;
          c.globalAlpha = q < 0.75 ? 1 : 1 - (q - 0.75) / 0.25;
          c.fillStyle = rgba(P.ink, 0.72);
          roundRect(c, f.x - w / 2, y - size * 0.85, w, size * 1.7, size * 0.85);
          c.fill();
          c.fillStyle = rgba(P.white);
          c.fillText(f.text, f.x, y + 0.5 * k);
          c.globalAlpha = 1;
          break;
        }
        default:
      }
    }
  }

  /** Where a dragged or picked card would land: green in the band, red anywhere else. */
  function drawAim(c, P, t, k) {
    if (hold && !drag?.moved) {
      // pressed and held: the hero's reach in the middle of the map, before anything is dropped
      const X = wx(hold.at.x);
      const Y = wy(hold.at.y);
      const reach = heroReach(BALANCE.troops[hold.key]);
      drawRangeRing(c, P, X, Y, { r: Math.max(0.6, reach.r), colour: 'btnGold' }, { strong: true, t, k });
      c.save();
      c.globalAlpha = 0.7;
      drawCharacter(c, ART[hold.key] ?? hold.key, X, Y, SIZE[hold.key] ?? 38, P, { t, shadow: false });
      c.restore();
      const size = 11 * k;
      c.font = `800 ${size}px ${P.mono}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 3 * k;
      c.strokeStyle = rgba(P.ink, 0.8);
      const label = `${reach.kind} · ${reach.r} tiles · ${reach.short}`;
      c.strokeText(label, X, Y + 14 * k);
      c.fillStyle = rgba(P.white);
      c.fillText(label, X, Y + 14 * k);
    }
    const at = drag?.moved ? aim : (selected && keyAiming ? keyAim : null);
    const key = drag?.moved ? drag.key : selected;
    if (!at || !key) return;
    if (key.startsWith('spell:')) { drawSpellAim(c, P, t, k, key.slice(6), at); return; }
    if (key.startsWith('siege:')) { drawSiegeAim(c, P, k, key.slice(6), at); return; }
    // the hero's reach round where it would land
    const reach = heroReach(BALANCE.troops[key]);
    if (reach) drawRangeRing(c, P, wx(at.x), wy(at.y), { r: Math.max(0.6, reach.r), colour: 'btnGold' }, { t, k, alpha: 0.85 });
    const ok = battle.canDrop(roundPos(at.x), roundPos(at.y));
    const rich = S.energy >= cost(key);
    const X = wx(at.x);
    const Y = wy(at.y);
    c.save();
    c.beginPath();
    c.ellipse(X, Y, 0.7 * TILE, 0.7 * TILE * TILT, 0, 0, TAU);
    c.fillStyle = rgba(ok ? P.positive : P.negative, 0.28);
    c.fill();
    c.lineWidth = 2.5 * k;
    c.strokeStyle = rgba(ok ? P.positive : P.negative, 0.95);
    c.stroke();
    c.globalAlpha = 0.65;
    drawCharacter(c, ART[key] ?? key, X, Y, SIZE[key] ?? 38, P, { t, shadow: false });
    c.restore();
    if (!rich) {
      const size = 11 * k;
      c.font = `800 ${size}px ${P.mono}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 3 * k;
      c.strokeStyle = rgba(P.ink, 0.8);
      const text = `needs ${cost(key) / 1000}`;
      c.strokeText(text, X, Y - (SIZE[key] ?? 38) - 8 * k);
      c.fillStyle = rgba(P.white);
      c.fillText(text, X, Y - (SIZE[key] ?? 38) - 8 * k);
    }
  }

  /* =============================================================== input == */

  function tap(b, _tile, exact) {
    if (!exact) return;
    const x = exact.x + M;
    const y = exact.y + M;
    if (live && phase === 'battle' && !paused && selected) {
      tryDeploy(selected, x, y);
      return;
    }
    if (b && DEFENSES.has(b.type) && !byId.get(b.id)?.destroyed) {
      range = { id: b.id, until: clock + 2.6 };
      return;
    }
    if (live && phase === 'battle' && battle.canDrop(x, y)) show('Pick a card first');
  }

  function tryDeploy(key, x, y) {
    if (key.includes(':')) return tryTool(key, x, y);
    const error = battle.deploy(key, x, y);
    if (error) {
      show(error, 'bad');
      return false;
    }
    const P = palette();
    if (P) {
      addFx({ type: 'ring', x: wx(x), y: wy(y), r: 0.9 * TILE, color: P.white, width: 3, life: 0.4 });
      smoke(wx(x), wy(y), 18, 3, P);
    }
    navigator.vibrate?.(8);
    keepSound.play('cry', { gap: 0.7, volume: 0.9 });
    selected = null;
    keyAiming = false;
    hint.dataset.gone = 'true';
    const slot = slots.indexOf(key);
    syncSlots();
    renderCards(slot);
    say(`${characterInfo(key)?.name ?? key} deployed.`);
    return true;
  }

  /** A spell cast or a siege machine landed: the battle decides, the screen follows. */
  function tryTool(key, x, y) {
    const info = toolInfo(key);
    keepSound.wake();
    const error = info.kind === 'spell' ? battle.castSpell(info.k, x, y) : battle.deploySiege(info.k, x, y);
    if (error) { show(error, 'bad'); return false; }
    navigator.vibrate?.(info.kind === 'spell' ? 15 : 8);
    selected = null;
    keyAiming = false;
    hint.dataset.gone = 'true';
    if (info.kind === 'siege') {
      const P = palette();
      if (P) { addFx({ type: 'ring', x: wx(x), y: wy(y), r: 1.1 * TILE, color: P.white, width: 3, life: 0.4 }); smoke(wx(x), wy(y), 22, 4, P); }
    }
    renderCards();
    syncTools(true);
    say(`${info.name}${info.kind === 'spell' ? ' cast' : ' deployed'}.`);
    return true;
  }

  function doCharge() {
    if (phase !== 'battle' || paused) return;
    const error = battle.charge();
    if (error) { show(error, 'bad'); return; }
    navigator.vibrate?.([10, 40, 10]);
    shout(BALANCE.charge.name, 'gold');
    keepSound.play('cry', { gap: 0 });
    keepSound.play('horn', { gap: 0, volume: 0.6 });
    shake(4);
    say('Charge! Every troop pushes forward.');
    syncTools(true);
  }

  /** A tool's button: drag it onto the map, or tap it, then tap the map. */
  function armTool(btn, key) {
    btn.addEventListener('pointerdown', (e) => {
      if (phase !== 'battle' || paused || e.button > 0 || btn.disabled) return;
      e.preventDefault();
      drag = { key, id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false };
      try { btn.setPointerCapture(e.pointerId); } catch { /* already released */ }
    });
    btn.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 8) {
        drag.moved = true;
        selected = key;
        keyAiming = false;
        hideTip();
        renderCards();
        clear(ghost).append(svg(TOOL_SVG[toolInfo(key).k], `raid-ghost__tool raid-tool--${toolInfo(key).k}`));
        show('Let go on the map to use it · drag back to the column to cancel');
      }
      if (drag.moved) follow(e.clientX, e.clientY);
    });
    btn.addEventListener('pointerup', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const d = drag;
      drag = null;
      ghost.hidden = true;
      aim = null;
      if (btn.dataset.held) { renderCards(); return; }   // a hold was only a look
      if (d.moved) {
        const tile = scene.toTile(e.clientX, e.clientY);
        const overKit = kit.contains(document.elementFromPoint(e.clientX, e.clientY));
        if (tile && !overKit) tryTool(key, tile.x + M, tile.y + M);
        else { selected = null; show(`${toolInfo(key).name} put back`); }
      } else {
        selected = selected === key ? null : key;
        keyAiming = false;
        const info = toolInfo(key);
        if (selected) show(info.kind === 'spell' ? `Tap where to cast ${info.name.toLowerCase()}` : `Tap the grass to land the ${info.name.toLowerCase()}`);
      }
      renderCards();
    });
    btn.addEventListener('pointercancel', () => { drag = null; ghost.hidden = true; aim = null; renderCards(); });
    btn.addEventListener('click', (e) => {
      if (e.detail !== 0 || phase !== 'battle' || btn.disabled) return;
      selected = key;
      keyAiming = true;
      renderCards();
      canvas.focus({ preventScroll: true });
      say(`${toolInfo(key).name} picked. Arrow keys aim, Enter casts it, Escape puts it back.`);
    });
  }

  /** Limited: pips of what's left, "Used" when gone, siege short of energy. Recharge: the sweep, the seconds, the glow. */
  function syncTools(force = false) {
    if (!live) return;
    const T = battle.tools();
    for (const [key, ref] of toolEls) {
      const info = toolInfo(key);
      const left = info.kind === 'spell' ? T.spells[info.k] ?? 0 : T.siege[info.k] ?? 0;
      const need = info.kind === 'siege' ? T.siegeCost[info.k] : 0;
      const afford = need ? Math.min(1, S.energy / need) : 1;
      const state = `${left}:${afford >= 1 ? 1 : 0}:${selected === key}:${phase}`;
      ref.btn.style.setProperty('--charge', afford.toFixed(3));
      if (!force && ref.shown === state) continue;
      ref.shown = state;
      const pips = ref.btn.querySelector('.kit-btn__pips');
      clear(pips);
      for (let i = 0; i < ref.total; i += 1) pips.append(el('i', { class: i < left ? 'is-left' : '' }));
      const used = left <= 0;
      ref.btn.dataset.state = used ? 'used' : afford < 1 ? 'short' : 'ready';
      ref.btn.querySelector('.kit-btn__name').textContent = used ? 'Used' : info.kind === 'siege' ? info.name.replace('Battering ram', 'Ram') : info.name;
      ref.btn.disabled = used || phase !== 'battle';
      ref.btn.classList.toggle('is-picked', selected === key);
      ref.btn.setAttribute('aria-pressed', String(selected === key));
      ref.btn.setAttribute('aria-label', `${info.name}: ${used ? 'used up this raid' : `${left} of ${ref.total} left this raid`}${afford < 1 ? `, needs ${need / 1000} energy` : ''}`);
    }
    if (chargeRef) {
      const army = S.units.some((u) => u.alive && u.team === 'atk' && u.targets !== 'allies');
      const secs = T.charge >= 1 ? 0 : Math.ceil(((1 - T.charge) * (R.charge_cooldown ?? BALANCE.charge.cooldown * tps)) / tps);
      paintRecharge(chargeRef, T.charge, secs, army && T.charge >= 1 && phase === 'battle', !army ? 'Drop troops first' : null, BALANCE.charge.name);
    }
    for (const [key, ref] of specialEls) {
      const st = battle.abilityState(key);
      ref.btn.hidden = !st.played;
      if (!st.played) continue;
      const secs = st.ready ? 0 : Math.ceil(st.left / tps);
      paintRecharge(ref, st.alive ? st.charge : 0, secs, st.ready && phase === 'battle', st.alive ? null : 'Gone', BALANCE.abilities[key].name);
    }
  }

  /** A recharging button: how much of the sweep is left, the seconds in the middle, a pulse the moment it's ready. */
  function paintRecharge(ref, charge, secs, ready, why, name) {
    ref.btn.style.setProperty('--sweep', (1 - Math.min(1, charge)).toFixed(3));
    const text = ready ? '' : why ? '' : String(secs);
    if (ref.secs.textContent !== text) ref.secs.textContent = text;
    const state = ready ? 'ready' : why ? 'off' : 'charging';
    if (ref.shown === state) return;
    const was = ref.shown;
    ref.shown = state;
    ref.btn.dataset.state = state;
    ref.btn.disabled = !ready;
    ref.btn.setAttribute('aria-label', `${name}: ${ready ? 'ready' : why ?? `recharging, ${secs} seconds`}`);
    if (state === 'ready' && was && !reduced) {
      ref.btn.classList.remove('is-fresh');
      void ref.btn.offsetWidth;
      ref.btn.classList.add('is-fresh');
    }
  }
  const syncSpecials = () => syncTools();

  function useSpecial(key) {
    if (phase !== 'battle' || paused) return;
    const error = battle.useAbility(key);
    if (error) { show(error, 'bad'); return; }
    navigator.vibrate?.(12);
    say(`${BALANCE.abilities[key].name}!`);
    syncTools();
  }

  function syncSlots() {
    const hand = battle.hand();
    for (let i = 0; i < slots.length; i += 1) if (!hand.includes(slots[i])) slots[i] = null;
    for (const key of hand) {
      if (slots.includes(key)) continue;
      const j = slots.indexOf(null);
      if (j >= 0) slots[j] = key;
    }
  }

  function cardButton(i) {
    const btn = el('button', { class: 'raid-card', type: 'button', 'aria-pressed': 'false' });
    btn.addEventListener('pointerdown', (e) => {
      if (phase !== 'battle' || paused || e.button > 0 || !slots[i]) return;
      e.preventDefault();
      keepSound.wake();
      drag = { key: slots[i], id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false };
      try { btn.setPointerCapture(e.pointerId); } catch { /* already released */ }
      // Held still for a moment: preview the hero's reach in the middle of the map.
      clearTimeout(holdTimer);
      const key = slots[i];
      holdTimer = setTimeout(() => {
        if (!drag || drag.key !== key || drag.moved) return;
        const r = canvas.getBoundingClientRect();
        const tile = scene.toTile(r.left + r.width / 2, r.top + r.height * 0.42);
        if (tile) hold = { key, at: { x: tile.x + M, y: tile.y + M } };
      }, 320);
    });
    btn.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 8) {
        drag.moved = true;
        clearTimeout(holdTimer);
        hold = null;
        selected = drag.key;
        keyAiming = false;
        renderCards();
        clear(ghost).append(characterCanvas(drag.key, 64, palette()));
      }
      if (drag.moved) follow(e.clientX, e.clientY);
    });
    btn.addEventListener('pointerup', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const d = drag;
      drag = null;
      clearTimeout(holdTimer);
      const held = Boolean(hold);
      hold = null;
      ghost.hidden = true;
      aim = null;
      if (held && !d.moved) { renderCards(); return; }   // a hold was only a look
      if (d.moved) {
        const tile = scene.toTile(e.clientX, e.clientY);
        // Let go back over the cards: keep it picked, ready for a tap on the map.
        if (tile) tryDeploy(d.key, tile.x + M, tile.y + M);
      } else {
        selected = selected === d.key ? null : d.key;
        keyAiming = false;
        if (selected) show(`Tap the grass to drop the ${shortName(selected).toLowerCase()}`);
      }
      renderCards();
    });
    btn.addEventListener('pointercancel', () => {
      drag = null;
      clearTimeout(holdTimer);
      hold = null;
      ghost.hidden = true;
      aim = null;
      renderCards();
    });
    // Keyboard: Enter or Space picks the card; arrows then aim, Enter drops.
    btn.addEventListener('click', (e) => {
      if (e.detail !== 0 || phase !== 'battle' || !slots[i]) return;
      pick(i);
    });
    return btn;
  }

  function pick(i) {
    if (!slots[i]) return;
    selected = slots[i];
    keyAiming = true;
    renderCards();
    canvas.focus({ preventScroll: true });
    say(`${characterInfo(selected)?.name ?? selected} picked. Arrow keys aim, Enter drops it, Escape puts it back.`);
  }

  function follow(x, y) {
    const tile = scene.toTile(x, y);
    if (tile) {
      aim = { x: tile.x + M, y: tile.y + M };
      ghost.hidden = true;
    } else {
      aim = null;
      ghost.hidden = false;
      ghost.style.transform = `translate(${x - 32}px, ${y - 78}px)`;
    }
  }

  function renderCards(dealt = -1) {
    if (!live) return;
    cardEls.forEach((btn, i) => {
      const key = slots[i];
      if (btn.dataset.key !== (key ?? '')) {
        btn.dataset.key = key ?? '';
        clear(btn);
        if (key) {
          const info = characterInfo(key);
          const level = attack.deck.find((d) => d.key === key)?.level ?? 1;
          btn.append(
            el('span', { class: 'raid-card__cost num', 'aria-hidden': 'true', text: String(cost(key) / 1000) }),
            el('span', { class: 'raid-card__art' }, [
              characterCanvas(key, 54, palette()),
              // short of energy: what it needs and how long until it's there, over a dimmed portrait
              el('span', { class: 'raid-card__need', 'aria-hidden': 'true' }, [
                el('b', { class: 'num', text: `needs ${cost(key) / 1000}` }),
                el('i', { class: 'raid-card__wait num' }),
              ]),
            ]),
            el('span', { class: 'raid-card__name', text: shortName(key) }),
            el('span', { class: 'raid-card__level num', 'aria-hidden': 'true', text: `Lv ${level}` }),
            el('span', { class: 'raid-card__fill', 'aria-hidden': 'true' }, el('span')),
          );
          btn.setAttribute('aria-label', `${info?.name ?? key}, ${cost(key) / 1000} energy, card ${i + 1}`);
          btn.disabled = false;
          if (i === dealt && !reduced) {
            btn.classList.remove('is-dealt');
            void btn.offsetWidth;
            btn.classList.add('is-dealt');
          }
        } else {
          btn.setAttribute('aria-label', 'Empty');
          btn.disabled = true;
        }
      }
      btn.setAttribute('aria-pressed', String(Boolean(key) && key === selected));
    });
    const next = battle.next();
    if (shown.next !== next) {
      shown.next = next;
      clear(nextEl).append(el('span', { text: 'Next' }));
      if (next) nextEl.append(characterCanvas(next, 30, palette()));
    }
  }

  function onKey(e) {
    if (closed || !root.contains(document.activeElement) && document.activeElement !== document.body) return;
    if (phase === 'results') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!live) { close(); return; }
      if (!panel.hidden) { resume(); return; }
      if (selected) { selected = null; keyAiming = false; renderCards(); return; }
      askRetreat();
      return;
    }
    if (!live || phase !== 'battle' || paused) {
      if (!live && e.key === ' ' && document.activeElement === canvas) { e.preventDefault(); setPlaying(!playing); }
      return;
    }
    if (/^[1-4]$/.test(e.key)) {
      e.preventDefault();
      pick(Number(e.key) - 1);
      return;
    }
    if (!selected || !keyAiming || document.activeElement !== canvas) return;
    const moves = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, -0.5], ArrowDown: [0, 0.5] };
    if (moves[e.key]) {
      e.preventDefault();
      e.stopPropagation();
      keyAim = {
        x: Math.min(F - 0.2, Math.max(0.2, keyAim.x + moves[e.key][0])),
        y: Math.min(F - 0.2, Math.max(0.2, keyAim.y + moves[e.key][1])),
      };
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      tryDeploy(selected, keyAim.x, keyAim.y);
    }
  }
  // Capture, so a picked card's arrows aim instead of panning the camera.
  document.addEventListener('keydown', onKey, true);

  function onVisibility() {
    if (document.visibilityState !== 'hidden') return;
    if (live) pause('background');
    else setPlaying(false);
  }
  document.addEventListener('visibilitychange', onVisibility);

  /* ================================================================ HUD == */

  let calloutTimer = 0;
  function show(text, tone = '') {
    callout.textContent = text;
    callout.dataset.tone = tone;
    callout.classList.remove('is-on');
    void callout.offsetWidth;
    callout.classList.add('is-on');
    clearTimeout(calloutTimer);
    calloutTimer = setTimeout(() => callout.classList.remove('is-on'), 1800);
  }

  function syncHud() {
    if (S.tick !== shown.tick) {
      shown.tick = S.tick;
      const end = stopAt ?? battle.maxTicks;
      timerEl.textContent = clock2((battle.maxTicks - S.tick) / tps);
      // the last 30 seconds: the clock turns red and pulses
      timerEl.classList.toggle('is-low', battle.maxTicks - S.tick <= 30 * tps && !S.over);
      if (trackFill) trackFill.style.transform = `scaleX(${Math.min(1, S.tick / Math.max(1, end)).toFixed(4)})`;
    }
    if (S.destruction !== shown.pct || S.stars !== shown.stars) {
      pctEl.textContent = `${S.destruction}%`;
      if (S.destruction !== shown.pct && shown.pct >= 0) { scoreEl.classList.remove('is-bump'); void scoreEl.offsetWidth; scoreEl.classList.add('is-bump'); }
      starEls.forEach((s, i) => s.classList.toggle('is-on', i < S.stars));
      scoreEl.setAttribute('aria-label', `${S.stars ? `${S.stars} star${S.stars > 1 ? 's' : ''}` : 'No stars yet'}, ${S.destruction}% destroyed`);
      if (S.stars > shown.stars) {
        if (S.destruction >= 50 && shown.pct < 50) show('Half the keep is down ★', 'good');
        if (S.destruction === 100) show('The whole keep is down ★', 'good');
        say(`${S.stars} star${S.stars > 1 ? 's' : ''}.`);
      }
      shown.pct = S.destruction;
      shown.stars = S.stars;
    }
    // the music: on while the battle runs and the sound is on, faster in the last 30 seconds
    const left = (battle.maxTicks - S.tick) / tps;
    if (left <= 30 && !hornDone && phase === 'battle' && !S.over && (live || playing)) { hornDone = true; keepSound.play('horn', { gap: 0 }); shout('Last 30 seconds!', 'red'); }
    if (keepSound.on && phase === 'battle' && !paused && (live || playing)) {
      if (!music.playing) music.start();
      music.intense(left <= 30);
    } else if (music.playing) music.stop();
    const loot = lootNow();
    if (loot !== lootShown) {
      lootShown += Math.max(1, Math.ceil((loot - lootShown) * 0.2)) * Math.sign(loot - lootShown);
      if (Math.abs(loot - lootShown) < 1) lootShown = loot;
      lootNum.textContent = formatNumber(lootShown);
      lootEl.setAttribute('aria-label', `About ${formatNumber(loot)} gold taken so far`);
    }
    if (!live) return;
    syncTools();
    const regen = S.over || paused ? 0 : R.energy_regen_per_tick * alpha;
    const energy = Math.min(R.energy_max, S.energy + regen);
    if (Math.abs(energy - shown.energy) > 4) {
      shown.energy = energy;
      energyFill.style.transform = `scaleX(${(energy / R.energy_max).toFixed(4)})`;
      const whole = Math.floor(S.energy / 1000);
      if (energyNum.textContent !== String(whole)) {
        energyNum.textContent = String(whole);
        energyEl.setAttribute('aria-valuenow', String(whole));
      }
      // energy a second now (faster in the last minute), for "ready in 2s"
      const perSecond = (S.tick >= (R.energy_boost_from ?? Infinity) ? R.energy_boost_regen_per_tick : R.energy_regen_per_tick) * tps;
      cardEls.forEach((btn, i) => {
        const key = slots[i];
        if (!key) return;
        const need = cost(key);
        const short = S.energy < need;
        btn.classList.toggle('is-short', short);
        btn.style.setProperty('--charge', Math.min(1, energy / need).toFixed(3));
        const wait = btn.querySelector('.raid-card__wait');
        if (wait) {
          const secs = short ? Math.max(1, Math.ceil((need - energy) / perSecond)) : 0;
          const text = short ? `in ${secs}s` : '';
          if (wait.textContent !== text) wait.textContent = text;
        }
        const label = `${characterInfo(key)?.name ?? key}, ${need / 1000} energy${short ? `, not enough yet` : ''}, card ${i + 1}`;
        if (btn.getAttribute('aria-label') !== label) btn.setAttribute('aria-label', label);
      });
    }
  }

  /* ========================================================= pause/leave == */

  function openPanel(title, body, actions) {
    clear(panel).append(el('div', { class: 'raid-panel__card' }, [
      el('h2', { class: 'raid-panel__title', id: 'raid-panel-title', text: title }),
      el('p', { class: 'raid-panel__body', text: body }),
      el('div', { class: 'raid-panel__actions' }, actions),
    ]));
    panel.hidden = false;
    requestAnimationFrame(() => panel.querySelector('.btn--primary')?.focus());
  }

  function pause(reason) {
    if (phase !== 'battle' || (paused && reason === 'background')) return;
    paused = true;
    drag = null;
    ghost.hidden = true;
    const minutes = BALANCE.loot.attackMinutes;
    if (reason === 'retreat') {
      openPanel(
        S.deploys.length ? 'Retreat now?' : 'Leave this raid?',
        S.deploys.length
          ? 'You keep whatever you’ve destroyed so far, and the gold that comes with it.'
          : 'No troops are down yet. Leaving still uses the raid ticket.',
        [
          el('button', { class: 'btn btn--secondary', type: 'button', text: 'Keep raiding', onclick: resume }),
          el('button', { class: 'btn btn--danger', type: 'button', text: 'Retreat', onclick: () => { panel.hidden = true; paused = false; battle.retreat(); ended(); } }),
        ],
      );
    } else {
      openPanel('Paused', `The raid waits while you’re away. Finish within ${minutes} minutes of starting or it won’t count.`, [
        el('button', { class: 'btn btn--secondary', type: 'button', text: 'Retreat', onclick: () => pause('retreat') }),
        el('button', { class: 'btn btn--primary', type: 'button', text: 'Resume', onclick: resume }),
      ]);
    }
  }

  function askRetreat() {
    if (phase !== 'battle') return;
    paused = false;
    pause('retreat');
  }

  function resume() {
    paused = false;
    panel.hidden = true;
    last = 0;
    canvas.focus({ preventScroll: true });
  }

  function setPlaying(on) {
    if (live || !playBtn) return;
    playing = on;
    playBtn.innerHTML = on ? PAUSE_SVG : PLAY_SVG;
    playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
    last = 0;
  }

  /* ============================================================= the end == */

  function ended() {
    if (phase !== 'battle') return;
    phase = 'ending';
    music.stop();
    selected = null;
    drag = null;
    aim = null;
    ghost.hidden = true;
    renderCards();
    root.dataset.over = 'true';
    const local = battle.result();
    const words = { time: 'Time’s up', destroyed: 'The keep is flattened', retreat: live ? 'Retreated' : 'The raid ended here' };
    show(words[local.reason] ?? 'Raid over', local.reason === 'destroyed' ? 'good' : '');
    const wait = reduced ? 300 : 1200;
    if (live) setTimeout(() => send(local), wait);
    else setTimeout(() => replayOver(local), wait);
  }

  async function send(local) {
    renderResults({ pending: true, local });
    try {
      const out = await opts.finish({ deploys: S.deploys, destroyed: local.destroyed, ticks: local.ticks, fallen: local.fallen });
      if (out?.abandoned) renderResults({ abandoned: true, local });
      else renderResults({ ...out, attack: out.attack, local });
    } catch (error) {
      renderResults({ error: error.message, local });
    }
  }

  function troopsUsed(deploys) {
    const counts = new Map();
    const tools = new Map();
    for (const d of deploys) {
      if (d.ability) continue;
      const map = d.card.includes(':') || d.card === 'charge' ? tools : counts;
      map.set(d.card, (map.get(d.card) ?? 0) + 1);
    }
    if (!counts.size && !tools.size) return el('p', { class: 'raid-results__none', text: 'No troops were sent in.' });
    const toolName = (card) => (card === 'charge' ? BALANCE.charge.name : toolInfo(card).name);
    const toolKey = (card) => (card === 'charge' ? 'charge' : card.split(':')[1]);
    return el('ul', { class: 'raid-troops', 'aria-label': 'Troops and tools used' }, [
      ...[...counts].map(([key, n]) => el('li', { class: 'raid-troop' }, [
        characterCanvas(key, 40, palette()),
        el('span', { class: 'raid-troop__name', text: shortName(key) }),
        el('b', { class: 'num', text: `×${n}` }),
      ])),
      ...[...tools].map(([card, n]) => el('li', { class: `raid-troop raid-troop--tool raid-tool--${toolKey(card)}` }, [
        svg(TOOL_SVG[toolKey(card)], 'raid-troop__tool'),
        el('span', { class: 'raid-troop__name', text: toolName(card) }),
        el('b', { class: 'num', text: `×${n}` }),
      ])),
    ]);
  }

  /** The loot flies from the stars into your vault, which jumps as each coin lands. */
  function lootIntoVault(card, vault, amount) {
    if (reduced || amount <= 0) return;
    const from = card.querySelector('.raid-results__stars')?.getBoundingClientRect();
    if (!from) return;
    const n = Math.min(14, 4 + Math.round(amount / 60));
    for (let i = 0; i < n; i += 1) {
      const coin = svg(COIN_SVG, 'raid-flycoin');
      root.append(coin);
      const to = vault.getBoundingClientRect();
      const sx = from.left + from.width * (0.2 + Math.random() * 0.6);
      const sy = from.top + from.height * 0.5;
      const ex = to.left + to.width / 2;
      const ey = to.top + to.height * 0.35;
      const a = coin.animate([
        { transform: `translate(${sx}px, ${sy}px) scale(0.5)`, opacity: 0 },
        { transform: `translate(${sx + (Math.random() - 0.5) * 80}px, ${sy - 50 - Math.random() * 40}px) scale(1.2)`, opacity: 1, offset: 0.35 },
        { transform: `translate(${ex}px, ${ey}px) scale(0.6)`, opacity: 1 },
      ], { duration: 700, delay: 200 + i * 70, easing: 'cubic-bezier(0.45, 0, 0.7, 0.35)', fill: 'backwards' });
      a.onfinish = () => {
        coin.remove();
        vault.classList.remove('is-bump');
        void vault.offsetWidth;
        vault.classList.add('is-bump');
        keepSound.play('coin', { gap: 0.05, volume: 0.5 });
      };
    }
  }

  function fallenLine(fallen) {
    const total = defenders.filter((d) => !d.hero).length;
    if (!total) return null;
    const n = fallen?.length ?? 0;
    return el('p', { class: 'raid-results__guards' }, [
      el('span', { 'aria-hidden': 'true', text: '⚔️ ' }),
      n ? `${n} of ${total} guard${total === 1 ? '' : 's'} defeated` : `None of the ${total} guard${total === 1 ? '' : 's'} fell`,
    ]);
  }

  function starRow(stars, animate) {
    return el('div', { class: 'raid-results__stars', 'aria-label': `${stars} of 3 stars` }, [0, 1, 2].map((i) => {
      const s = svg(STAR_SVG, `raid-bigstar${i < stars ? ' is-on' : ''}${animate ? ' is-new' : ''}`);
      s.style.setProperty('--i', String(i));
      return s;
    }));
  }

  function coinBurst(host) {
    if (reduced) return;
    for (let i = 0; i < 10; i += 1) {
      const c = el('span', { class: 'raid-coin', 'aria-hidden': 'true' });
      c.innerHTML = COIN_SVG;
      c.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 160)}px`);
      c.style.setProperty('--dy', `${Math.round(-40 - Math.random() * 80)}px`);
      c.style.setProperty('--d', `${(i * 45).toFixed(0)}ms`);
      host.append(c);
      setTimeout(() => c.remove(), 1600);
    }
  }

  /**
   * The trophies a raid moved, with the league badge they leave you in
   * (`before` is the attacker's count going in; null in a replay, which only
   * says how many moved). A new league says so.
   */
  function trophyRow(delta, before) {
    const after = before === null || before === undefined ? null : Math.max(0, before + delta);
    const was = after === null ? null : leagueOf(before);
    const now = after === null ? null : leagueOf(after);
    const up = now && was && now.min > was.min;
    const down = now && was && now.min < was.min;
    return el('div', { class: `raid-results__trophies${delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : ''}` }, [
      now ? leagueBadge(now.key, 34) : el('span', { class: 'raid-results__trophy-icon', 'aria-hidden': 'true', text: '🏆' }),
      el('span', { class: 'raid-results__trophy-text' }, [
        el('b', { class: 'num', text: `${delta > 0 ? '+' : delta < 0 ? '−' : '±'}${Math.abs(delta)}` }),
        ` troph${Math.abs(delta) === 1 ? 'y' : 'ies'}`,
        after !== null ? el('small', { text: up ? ` · up to ${now.name} league!` : down ? ` · down to ${now.name} league` : ` · ${after} in ${now.name}` }) : null,
      ]),
    ]);
  }

  function renderResults(r) {
    phase = 'results';
    clear(results);
    results.hidden = false;
    const card = el('div', { class: 'raid-results__card' });
    results.append(card);

    if (r.pending) {
      card.append(
        el('h2', { class: 'raid-results__title', id: 'raid-results-title', text: 'Counting the loot…' }),
        el('p', { class: 'raid-results__sub', text: 'Checking the raid with the keep’s records.' }),
        el('div', { class: 'raid-results__spinner', 'aria-hidden': 'true' }),
      );
      return;
    }
    if (r.error || r.abandoned) {
      card.append(
        el('h2', { class: 'raid-results__title', id: 'raid-results-title', text: r.abandoned ? 'This raid ran out of time' : 'Couldn’t save the raid' }),
        el('p', { class: 'raid-results__sub', text: r.abandoned
          ? `A raid has to finish within ${BALANCE.loot.attackMinutes} minutes of starting, so this one didn’t count and no gold moved. It still used one of today’s raids.`
          : `${r.error} Your raid is still here: try again to save it and collect the gold.` }),
        el('div', { class: 'raid-results__actions' }, r.abandoned
          ? [el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: 'Back to my keep', onclick: () => close() })]
          : [
              el('button', { class: 'btn btn--secondary btn--lg', type: 'button', text: 'Leave without saving', onclick: () => close() }),
              el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: 'Try again', onclick: () => send(r.local) }),
            ]),
      );
      requestAnimationFrame(() => card.querySelector('.btn--primary')?.focus());
      return;
    }

    const a = r.attack;
    if (opts.wild) { renderWildResults(a, r, card); return; }
    const won = a.stars > 0;
    const revenge = Boolean(a.revenge_of);
    const trophies = trophyRow(a.trophies_delta ?? 0, opts.rivals?.attacker?.trophies);
    const gold = el('b', { class: 'raid-results__gold num', text: '0' });
    const vault = svg(VAULT_SVG, 'raid-vault');
    const goldBox = el('div', { class: 'raid-results__stat raid-results__stat--gold' }, [
      el('span', { class: 'raid-results__label', text: 'Gold stolen' }),
      el('span', { class: 'raid-results__value' }, [vault, gold]),
    ]);
    card.classList.add(won ? 'is-win' : 'is-loss');
    card.append(
      el('p', { class: 'raid-results__ribbon', 'aria-hidden': 'true', text: revenge ? (won ? 'Revenge!' : 'Defeat') : won ? 'Victory!' : 'Defeat' }),
      el('h2', { class: 'raid-results__title', id: 'raid-results-title', text: revenge ? (won ? 'Revenge taken' : 'Revenge failed') : won ? 'Raid won' : 'The keep held' }),
      el('p', { class: 'raid-results__sub', text: revenge && a.stars >= BALANCE.rivalry.revenge.min_stars
        ? `You took back what they stole, plus ${BALANCE.rivalry.revenge.bonus_percent}%.`
        : opts.subtitle ?? '' }),
      starRow(a.stars, true),
      el('div', { class: 'raid-results__stats' }, [
        el('div', { class: 'raid-results__stat' }, [
          el('span', { class: 'raid-results__label', text: 'Destroyed' }),
          el('b', { class: 'raid-results__value num', text: `${a.destruction}%` }),
        ]),
        goldBox,
        el('div', { class: 'raid-results__stat' }, [
          el('span', { class: 'raid-results__label', text: 'Time' }),
          el('b', { class: 'raid-results__value num', text: clock2((a.ticks ?? r.local.ticks) / tps) }),
        ]),
      ]),
      trophies,
      fallenLine(a.fallen ?? r.local.fallen),
      el('h3', { class: 'raid-results__h', text: 'Troops used' }),
      troopsUsed(a.deploys ?? S.deploys),
      el('div', { class: 'raid-results__actions' }, [
        el('button', { class: 'btn btn--secondary btn--lg', type: 'button', text: 'Watch replay', onclick: () => watch({ ...attack, ...a }) }),
        el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: 'Back to my keep', onclick: () => close() }),
      ]),
    );
    say(`${won ? 'Raid won' : 'The keep held'}: ${a.stars} stars, ${a.destruction}% destroyed, ${a.gold_stolen} gold stolen, ${a.trophies_delta >= 0 ? 'plus' : 'minus'} ${Math.abs(a.trophies_delta ?? 0)} trophies.`);
    const delay = reduced ? 0 : 520;
    setTimeout(() => {
      if (closed) return;
      countUp(gold, a.gold_stolen, { duration: 900 + Math.min(14, 4 + Math.round(a.gold_stolen / 60)) * 70, format: (v) => formatNumber(v) });
      if (a.gold_stolen > 0) { if (reduced) coinBurst(goldBox); else lootIntoVault(card, vault, a.gold_stolen); }
      if (won) fireConfetti({ host: root, count: 30 + a.stars * 15 });
      keepSound.play(won ? 'fanfare' : 'lose', { gap: 0 });
    }, delay);
    requestAnimationFrame(() => card.querySelector('.btn--primary')?.focus());
  }

  /**
   * A Wild lands raid's results: no trophies; the gold (up to the day's
   * cap, which it shows), XP for every hero that came, the cards, the gems
   * for beating the village. opts.wild.describe(a) gives the words for what
   * it paid, from the server's row.
   */
  function renderWildResults(a, r, card) {
    const won = a.stars > 0;
    const gold = el('b', { class: 'raid-results__gold num', text: '0' });
    const vault = svg(VAULT_SVG, 'raid-vault');
    const goldBox = el('div', { class: 'raid-results__stat raid-results__stat--gold' }, [
      el('span', { class: 'raid-results__label', text: 'Gold' }),
      el('span', { class: 'raid-results__value' }, [vault, gold]),
    ]);
    const W = opts.wild;
    card.classList.add(won ? 'is-win' : 'is-loss');
    const fought = r.fought !== false;
    card.append(
      el('p', { class: 'raid-results__ribbon', 'aria-hidden': 'true', text: won ? 'Victory!' : 'Defeat' }),
      el('h2', { class: 'raid-results__title', id: 'raid-results-title', text: a.beaten ? `${W.name} beaten` : won ? 'Raid won' : 'The camp held' }),
      el('p', { class: 'raid-results__sub', text: a.beaten ? W.beatenLine(a) : opts.subtitle ?? '' }),
      starRow(a.stars, true),
      el('div', { class: 'raid-results__stats' }, [
        el('div', { class: 'raid-results__stat' }, [
          el('span', { class: 'raid-results__label', text: 'Destroyed' }),
          el('b', { class: 'raid-results__value num', text: `${a.destruction}%` }),
        ]),
        goldBox,
        el('div', { class: 'raid-results__stat' }, [
          el('span', { class: 'raid-results__label', text: 'Time' }),
          el('b', { class: 'raid-results__value num', text: clock2((a.ticks ?? r.local.ticks) / tps) }),
        ]),
      ]),
      fought ? W.rewards(a, r) : el('p', { class: 'raid-results__note', text: 'That raid ended too soon to count, so it paid nothing.' }),
      el('h3', { class: 'raid-results__h', text: 'Troops used' }),
      troopsUsed(a.deploys ?? S.deploys),
      el('div', { class: 'raid-results__actions' }, [
        el('button', { class: 'btn btn--secondary btn--lg', type: 'button', text: 'Watch replay', onclick: () => watch({ ...attack, ...a, gold_stolen: a.gold }) }),
        el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: W.back ?? 'Back to the Wild lands', onclick: () => close() }),
      ]),
    );
    say(`${won ? 'Raid won' : 'The camp held'}: ${a.stars} stars, ${a.destruction}% destroyed, ${a.gold} gold.`);
    setTimeout(() => {
      if (closed) return;
      countUp(gold, a.gold, { duration: 900 + Math.min(14, 4 + Math.round(a.gold / 60)) * 70, format: (v) => formatNumber(v) });
      if (a.gold > 0) { if (reduced) coinBurst(goldBox); else lootIntoVault(card, vault, a.gold); }
      if (won) fireConfetti({ host: root, count: 30 + a.stars * 15 });
      keepSound.play(won ? 'fanfare' : 'lose', { gap: 0 });
    }, reduced ? 0 : 520);
    requestAnimationFrame(() => card.querySelector('.btn--primary')?.focus());
  }

  function replayOver(local) {
    phase = 'results';
    clear(results);
    results.hidden = false;
    const differs = attack.destruction !== undefined && attack.destruction !== local.destruction;
    results.append(el('div', { class: 'raid-results__card' }, [
      el('h2', { class: 'raid-results__title', id: 'raid-results-title', text: 'Replay over' }),
      el('p', { class: 'raid-results__sub', text: opts.subtitle ?? '' }),
      starRow(attack.stars ?? local.stars, false),
      el('div', { class: 'raid-results__stats' }, [
        el('div', { class: 'raid-results__stat' }, [el('span', { class: 'raid-results__label', text: 'Destroyed' }), el('b', { class: 'raid-results__value num', text: `${attack.destruction ?? local.destruction}%` })]),
        el('div', { class: 'raid-results__stat raid-results__stat--gold' }, [
          el('span', { class: 'raid-results__label', text: 'Gold stolen' }),
          el('span', { class: 'raid-results__value' }, [svg(COIN_SVG, 'raid-results__coin'), el('b', { class: 'num', text: formatNumber(attack.gold_stolen ?? 0) })]),
        ]),
      ]),
      attack.trophies_delta ? trophyRow(attack.trophies_delta, null) : null,
      differs ? el('p', { class: 'raid-results__note', text: 'This replay played out differently from the raid: it was recorded under other rules.' }) : null,
      el('h3', { class: 'raid-results__h', text: 'Troops used' }),
      troopsUsed(attack.deploys ?? []),
      el('div', { class: 'raid-results__actions' }, [
        el('button', { class: 'btn btn--secondary btn--lg', type: 'button', text: 'Watch again', onclick: () => watch(attack) }),
        el('button', { class: 'btn btn--primary btn--lg', type: 'button', text: 'Close', onclick: () => close() }),
      ]),
    ]));
    requestAnimationFrame(() => results.querySelector('.btn--primary')?.focus());
  }

  function watch(row) {
    close({ quiet: true });
    const title = live ? `Replay · ${opts.title}` : opts.title;
    const subtitle = live
      ? `${row.stars} star${row.stars === 1 ? '' : 's'}, ${row.destruction}%, ${formatNumber(row.gold_stolen)} gold`
      : opts.subtitle;
    openRaid({ ...opts, mode: 'replay', attack: row, title, subtitle });
  }

  function close({ quiet = false } = {}) {
    if (closed) return;
    closed = true;
    clearTimeout(calloutTimer);
    clearTimeout(shoutTimer);
    music.stop();
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onVisibility);
    scene.destroy();
    if (window.__raid) delete window.__raid;
    // Card portraits, the next card, the specials, the results' troops: zeroed before they go.
    releaseCanvases(root);
    root.remove();
    if (quiet) return;
    if (opts.inert) opts.inert.inert = false;
    opts.onClose?.();
    if (opener && document.contains(opener)) opener.focus?.({ preventScroll: true });
  }

  renderCards();
  requestAnimationFrame(() => (live ? cardEls[0] : playBtn)?.focus({ preventScroll: true }));

  return { close, get state() { return S; }, get phase() { return phase; }, battle, scene };
}
