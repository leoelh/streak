/**
 * Real life pays into Kindlekeep.
 *
 * Habits, Tasks and the Planner call claimHabitReward / claimTaskReward right
 * after a tick or a completion has been saved. The claim is a Postgres
 * function (game_claim_habit / game_claim_task) that checks the tick is real
 * and today's, pays at most once through the game_rewards ledger, and returns
 * what it paid. The client never decides an amount; it only shows what came
 * back:
 *   gold    → a "+50 gold 🪙" pill, and coins that fly from what you ticked
 *             into the gold counter in the top bar, which counts up as they land
 *   chests  → the chest screen: it drops in, shakes, bursts open, and lays out
 *             the gold, gems and character cards inside
 *   shield  → every habit done today also shields the keep for a few hours
 *             (once a day): a pill says so
 *
 * Shared by three section pages, so it lives outside all of them.
 */

import { supabase, describeError } from './supabase.js?v=105';
import { el, toast, prefersReducedMotion, fireConfetti } from './ui.js?v=105';
import { announceWallet, goldTarget, COIN_SVG } from './gold.js?v=105';
import { characterInfo, RARITIES } from './keep-data.js?v=105';
import { characterCanvas, readKeepPalette } from './keep-art.js?v=105';

/* The game migration hasn't been run: there's nothing to pay out yet, and a
   toast on every tick would only nag. */
const NOT_SET_UP = new Set(['PGRST202', '42883', '42P01', 'PGRST205']);

const CHEST_CONFETTI = ['--game-gold', '--accent', '--game-fish-3', '--game-fish-4', '--info'];

export function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/* One reward on screen at a time: a fast double tick queues its coins
   behind the first instead of piling two chest screens on top of each other. */
let queue = Promise.resolve();
const enqueue = (job) => {
  queue = queue.then(job, job);
  return queue;
};

async function claim(fn, args, profile, fromEl, failure) {
  let result;
  try {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) {
      if (NOT_SET_UP.has(error.code)) return null;
      throw new Error(describeError(error, failure));
    }
    result = data;
  } catch (error) {
    toast(error.message || failure, { type: 'error' });
    return null;
  }
  await enqueue(() => presentRewards(profile, result, fromEl));
  return result;
}

/** After a habit is ticked for today and the tick is saved. */
export function claimHabitReward(profile, habitId, date, fromEl) {
  return claim('game_claim_habit', {
    p_profile: profile.id, p_habit: habitId, p_date: date, p_timezone: deviceTimezone(),
  }, profile, fromEl, 'Couldn’t pay out the reward for that tick. Untick and tick it again to retry.');
}

/** After a task is marked done and saved. */
export function claimTaskReward(profile, taskId, fromEl) {
  return claim('game_claim_task', {
    p_profile: profile.id, p_task: taskId, p_timezone: deviceTimezone(),
  }, profile, fromEl, 'Couldn’t pay out the reward for that task. Untick it and tick it again to retry.');
}

/** Shows whatever a claim paid: gold first, then each chest. */
export async function presentRewards(profile, result, fromEl) {
  const rewards = result?.rewards ?? [];
  const wallet = result?.wallet;
  if (!rewards.length) {
    if (wallet) announceWallet(profile.id, wallet, { animate: false });
    return;
  }
  const gold = rewards.filter((r) => r.kind === 'gold').reduce((sum, r) => sum + r.amount, 0);
  const chests = rewards.filter((r) => r.kind === 'chest');
  const chestGold = chests.reduce((sum, r) => sum + (r.gold ?? 0), 0);
  const shield = rewards.find((r) => r.kind === 'shield');

  if (gold) await goldBurst(profile, gold, fromEl, (wallet?.gold ?? 0) - chestGold);
  if (shield) {
    rewardPill(`Every habit done: your keep is shielded for ${shield.hours} more hours`, '🛡️');
    await new Promise((resolve) => { setTimeout(resolve, prefersReducedMotion() ? 600 : 1800); });
  }
  for (const chest of chests) {
    // eslint-disable-next-line no-await-in-loop
    await openChest(chest);
  }
  if (wallet) announceWallet(profile.id, wallet);
}

/* ------------------------------------------------------------ gold burst -- */

const ease = (name, fallback) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/* The coin is the same drawing as the counter's rather than the 🪙 emoji,
   which older systems draw as an empty box. Screen readers get the words. */
function rewardPill(text, emoji = null) {
  document.querySelector('.reward-toast')?.remove();
  const coinEl = el('span', { class: 'reward-toast__coin', 'aria-hidden': 'true' });
  if (emoji) coinEl.textContent = emoji;
  else coinEl.innerHTML = COIN_SVG;
  const pill = el('div', { class: 'reward-toast', role: 'status' }, [el('span', { text }), coinEl]);
  document.body.append(pill);
  const leave = () => {
    pill.dataset.leaving = 'true';
    setTimeout(() => pill.remove(), 400);
  };
  setTimeout(leave, 2200);
  return pill;
}

/**
 * The pill, then 4–10 coins that burst out of the thing you ticked and arc
 * into the gold counter. The counter counts up as the first coin lands.
 * Resolves when the last coin has landed, so a chest can follow.
 */
function goldBurst(profile, amount, fromEl, balance) {
  rewardPill(`+${amount} gold`);
  const target = goldTarget();
  if (prefersReducedMotion() || !target) {
    announceWallet(profile.id, { gold: balance });
    return new Promise((resolve) => setTimeout(resolve, 300));
  }

  const r = fromEl?.isConnected ? fromEl.getBoundingClientRect() : null;
  const fx = r && r.width ? r.left + r.width / 2 : window.innerWidth / 2;
  const fy = r && r.width ? r.top + r.height / 2 : window.innerHeight * 0.6;
  const layer = el('div', { class: 'coin-layer', 'aria-hidden': 'true' });
  document.body.append(layer);

  const count = Math.min(10, 4 + Math.round(amount / 12));
  const flight = 760;
  const stagger = 45;
  const inOut = ease('--ease-in-out', 'cubic-bezier(0.65, 0, 0.35, 1)');
  const out = ease('--ease-out', 'cubic-bezier(0.2, 0.8, 0.2, 1)');
  let landed = false;

  for (let i = 0; i < count; i += 1) {
    const coinEl = el('span', { class: 'flying-coin' });
    coinEl.innerHTML = COIN_SVG;
    coinEl.style.left = `${fx}px`;
    coinEl.style.top = `${fy}px`;
    layer.append(coinEl);
    const bx = (Math.random() - 0.5) * 90;
    const by = -24 - Math.random() * 46;
    const dx = target.x - fx;
    const dy = target.y - fy;
    const anim = coinEl.animate([
      { transform: 'translate(0, 0) scale(0.35)', opacity: 0, easing: out },
      { transform: `translate(${bx}px, ${by}px) scale(1)`, opacity: 1, offset: 0.26, easing: inOut },
      { transform: `translate(${dx}px, ${dy}px) scale(0.6)`, opacity: 1, offset: 0.94 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.35)`, opacity: 0 },
    ], { duration: flight, delay: i * stagger, fill: 'both' });
    anim.onfinish = () => {
      coinEl.remove();
      if (!landed) {
        landed = true;
        announceWallet(profile.id, { gold: balance });
      }
    };
  }
  return new Promise((resolve) => {
    setTimeout(() => {
      layer.remove();
      if (!landed) announceWallet(profile.id, { gold: balance });
      resolve();
    }, flight + count * stagger + 120);
  });
}

/* ----------------------------------------------------------------- chest -- */

const CHEST_SVG = `
<svg class="chest__art" viewBox="0 0 200 176" aria-hidden="true">
  <ellipse cx="100" cy="162" rx="78" ry="10" style="fill:var(--game-ink)" opacity=".22"/>
  <g class="chest__base">
    <rect x="22" y="78" width="156" height="80" rx="10" style="fill:var(--chest-body)"/>
    <rect x="22" y="78" width="156" height="14" rx="6" style="fill:var(--chest-dark)"/>
    <rect x="22" y="120" width="156" height="9" style="fill:var(--chest-trim)"/>
    <rect x="22" y="78" width="14" height="80" rx="6" style="fill:var(--chest-trim)"/>
    <rect x="164" y="78" width="14" height="80" rx="6" style="fill:var(--chest-trim)"/>
    <rect x="84" y="96" width="32" height="38" rx="7" style="fill:var(--chest-trim)"/>
    <circle cx="100" cy="110" r="5" style="fill:var(--game-ink)"/>
    <rect x="98" y="110" width="4" height="12" rx="2" style="fill:var(--game-ink)"/>
    <rect x="30" y="134" width="62" height="6" rx="3" style="fill:var(--game-white)" opacity=".14"/>
  </g>
  <g class="chest__lid">
    <path d="M22 80 V62 C22 34 50 20 100 20 C150 20 178 34 178 62 V80 Z" style="fill:var(--chest-body)"/>
    <path d="M22 80 V62 C22 34 50 20 100 20 C150 20 178 34 178 62 V80 Z" style="fill:none;stroke:var(--chest-dark);stroke-width:4"/>
    <rect x="22" y="70" width="156" height="12" rx="4" style="fill:var(--chest-trim)"/>
    <path d="M36 74 V58 C36 40 44 30 52 26" style="fill:none;stroke:var(--chest-trim);stroke-width:12"/>
    <path d="M164 74 V58 C164 40 156 30 148 26" style="fill:none;stroke:var(--chest-trim);stroke-width:12"/>
    <rect x="86" y="62" width="28" height="22" rx="6" style="fill:var(--chest-trim)"/>
    <path d="M52 40 C70 30 92 28 110 28" style="fill:none;stroke:var(--game-white);stroke-width:5;stroke-linecap:round" opacity=".25"/>
  </g>
</svg>`;

function lootItem(children, extra = '') {
  return el('div', { class: `loot ${extra}`.trim() }, children);
}

function cardLoot(card, P) {
  const info = characterInfo(card.character);
  const rarity = RARITIES[info?.rarity ?? 'common'];
  const portrait = characterCanvas(card.character, 88, P);
  return lootItem([
    el('div', { class: 'loot-card', style: `--rarity: var(${rarity.token})` }, [
      card.new ? el('span', { class: 'loot-card__new', text: 'New!' }) : null,
      portrait,
      el('span', { class: 'loot-card__name', text: info?.name ?? card.character }),
      el('span', { class: 'loot-card__rarity', text: rarity.label }),
    ]),
    el('span', {
      class: 'loot__label',
      text: card.new
        ? card.count > 1 ? `Unlocked, +${card.count - 1} cards` : 'Unlocked'
        : `+${card.count} card${card.count === 1 ? '' : 's'}`,
    }),
  ], 'loot--card');
}

/**
 * The chest screen. Resolves when it has been collected and closed.
 * chest: { chest: 'daily'|'streak'|'season'|'achievement', milestone, gold, gems,
 *          cards: [{character, count, new}], kicker?, title? }
 * kicker and title override the words (Kindlekeep's season and achievement
 * chests bring their own); anything but a daily chest gets the grand look.
 */
export function openChest(chest) {
  return new Promise((resolve) => {
    const streak = chest.chest !== undefined && chest.chest !== 'daily';
    const kicker = chest.kicker ?? (chest.chest === 'streak' ? `🔥 ${chest.milestone}-day streak` : 'Daily chest');
    const title = chest.title ?? (chest.chest === 'streak' ? `${chest.milestone} days in a row` : 'Every habit done today');
    const reduced = prefersReducedMotion();
    const P = readKeepPalette();
    const returnFocus = document.activeElement;

    const chestButton = el('button', {
      class: `chest${streak ? ' chest--streak' : ''}`,
      type: 'button',
      'aria-label': 'Open the chest',
    });
    chestButton.innerHTML = CHEST_SVG;
    const rays = el('div', { class: 'chest-screen__rays', 'aria-hidden': 'true' });
    const hint = el('p', { class: 'chest-screen__hint', text: 'Tap the chest to open it' });
    const loot = el('div', { class: 'chest-loot', hidden: true, 'aria-live': 'polite' });
    const done = el('button', { class: 'btn btn--primary btn--lg chest-screen__done', type: 'button', text: 'Collect', hidden: true });

    const screen = el('div', {
      class: `chest-screen${streak ? ' chest-screen--streak' : ''}`,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': `${kicker}: ${title}`,
    }, [
      el('div', { class: 'chest-screen__head' }, [
        el('p', { class: 'chest-screen__kicker', text: kicker }),
        el('h2', { class: 'chest-screen__title', text: title }),
      ]),
      el('div', { class: 'chest-screen__stage' }, [rays, chestButton]),
      hint,
      loot,
      done,
    ]);

    const inerted = [];
    for (const child of document.body.children) {
      if (child.classList.contains('toast-region') || child.inert) continue;
      child.inert = true;
      inerted.push(child);
    }
    document.body.append(screen);
    document.documentElement.classList.add('is-playing');

    const inOut = ease('--ease-in-out', 'cubic-bezier(0.65, 0, 0.35, 1)');
    const out = ease('--ease-out', 'cubic-bezier(0.2, 0.8, 0.2, 1)');
    if (!reduced) {
      // Rare and celebratory: it drops in, squashes on landing and settles.
      chestButton.animate([
        { transform: 'translateY(-70vh) scale(0.94)', offset: 0 },
        { transform: 'translateY(0) scale(1.06, 0.92)', offset: 0.62 },
        { transform: 'translateY(-14px) scale(0.98, 1.03)', offset: 0.8 },
        { transform: 'translateY(0) scale(1)', offset: 1 },
      ], { duration: 680, easing: inOut });
    }
    requestAnimationFrame(() => chestButton.focus({ preventScroll: true }));

    let opened = false;
    async function open() {
      if (opened) return;
      opened = true;
      chestButton.classList.add('is-opening');
      hint.hidden = true;

      if (!reduced) {
        await chestButton.animate([
          { transform: 'rotate(0) scale(1)' },
          { transform: 'rotate(-7deg) scale(1.02)' },
          { transform: 'rotate(7deg) scale(1.03)' },
          { transform: 'rotate(-9deg) scale(1.05)' },
          { transform: 'rotate(9deg) scale(1.06)' },
          { transform: 'rotate(-11deg) scale(1.08)' },
          { transform: 'rotate(0) scale(1.1, 0.9)' },
        ], { duration: 640, easing: inOut }).finished.catch(() => {});
        chestButton.animate([
          { transform: 'scale(1.1, 0.9)' }, { transform: 'scale(0.96, 1.06)', offset: 0.4 }, { transform: 'scale(1)' },
        ], { duration: 420, easing: out });
        burst(screen, chestButton);
      }
      chestButton.classList.add('is-open');
      rays.classList.add('is-on');
      if (chest.cards?.some((c) => c.new) || streak) {
        fireConfetti({ host: screen, colours: CHEST_CONFETTI, count: 50 });
      }

      const items = [];
      if (chest.gold) {
        const coinEl = el('span', { class: 'loot__coin' });
        coinEl.innerHTML = COIN_SVG;
        items.push(lootItem([coinEl, el('b', { class: 'loot__amount num', text: `+${chest.gold}` }), el('span', { class: 'loot__label', text: 'gold' })], 'loot--gold'));
      }
      if (chest.gems) {
        items.push(lootItem([el('span', { class: 'loot__gem', text: '💎', 'aria-hidden': 'true' }), el('b', { class: 'loot__amount num', text: `+${chest.gems}` }), el('span', { class: 'loot__label', text: chest.gems === 1 ? 'gem' : 'gems' })], 'loot--gems'));
      }
      for (const card of chest.cards ?? []) items.push(cardLoot(card, P));

      loot.hidden = false;
      for (const [i, item] of items.entries()) {
        loot.append(item);
        if (!reduced) {
          const isCard = item.classList.contains('loot--card');
          item.animate(isCard
            ? [
                { transform: 'translateY(30px) rotateY(90deg) scale(0.7)', opacity: 0 },
                { transform: 'translateY(-6px) rotateY(-8deg) scale(1.06)', opacity: 1, offset: 0.7 },
                { transform: 'translateY(0) rotateY(0) scale(1)', opacity: 1 },
              ]
            : [
                { transform: 'translateY(24px) scale(0.6)', opacity: 0 },
                { transform: 'translateY(-4px) scale(1.08)', opacity: 1, offset: 0.7 },
                { transform: 'translateY(0) scale(1)', opacity: 1 },
              ], { duration: isCard ? 560 : 420, delay: 140 + i * 260, easing: out, fill: 'backwards' });
        }
      }
      setTimeout(() => {
        done.hidden = false;
        done.focus({ preventScroll: true });
      }, reduced ? 0 : 260 + items.length * 260);
    }

    function close() {
      screen.dataset.leaving = 'true';
      const finish = () => {
        screen.remove();
        for (const node of inerted) node.inert = false;
        if (!document.querySelector('.game-stage, .chest-screen:not([data-leaving])')) {
          document.documentElement.classList.remove('is-playing');
        }
        returnFocus?.focus?.({ preventScroll: true });
        resolve();
      };
      if (reduced) finish();
      else setTimeout(finish, 240);
    }

    chestButton.addEventListener('click', open);
    done.addEventListener('click', close);
    screen.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!opened) open();
        else if (!done.hidden) close();
      }
    });
  });
}

/** A ring of sparks out of the chest as the lid goes. */
function burst(host, from) {
  const r = from.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height * 0.42;
  const layer = el('div', { class: 'spark-layer', 'aria-hidden': 'true' });
  host.append(layer);
  const colours = ['--game-gold', '--game-white', '--accent', '--game-gold'];
  for (let i = 0; i < 22; i += 1) {
    const a = (i / 22) * Math.PI * 2 + Math.random() * 0.3;
    const d = 90 + Math.random() * 110;
    const s = el('span', { class: 'spark' });
    s.style.left = `${cx}px`;
    s.style.top = `${cy}px`;
    s.style.background = `var(${colours[i % colours.length]})`;
    layer.append(s);
    s.animate([
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d - 30}px) scale(0.2)`, opacity: 0 },
    ], { duration: 700 + Math.random() * 300, easing: ease('--ease-out', 'cubic-bezier(0.2, 0.8, 0.2, 1)'), fill: 'forwards' });
  }
  setTimeout(() => layer.remove(), 1100);
}
