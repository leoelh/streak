/**
 * The gold counter in the top bar, on every page.
 *
 * Reads the active profile's wallet once, then listens for the
 * 'kindlekeep:wallet' event that rewards.js and the Kindlekeep page send
 * whenever gold changes, and counts up (or down) to the new amount. Coins
 * from a reward fly to this chip, so it is also what they aim at.
 *
 * Imports no ui.js (ui.js builds the bar and imports this), like turns.js.
 */

import { supabase } from './supabase.js?v=103';

const MISSING = new Set(['42P01', 'PGRST205']);
const EVENT = 'kindlekeep:wallet';

const COIN_SVG = `<svg class="gold-chip__coin" viewBox="0 0 24 24" aria-hidden="true">
  <circle cx="12" cy="13" r="9" class="coin-rim"/><circle cx="12" cy="12" r="9" class="coin-face"/>
  <circle cx="12" cy="12" r="5.6" class="coin-ring"/><circle cx="9.2" cy="8.6" r="1.5" class="coin-shine"/>
</svg>`;

export { COIN_SVG };

let chip = null;
let valueNode = null;
let shown = null;
let profileId = null;

function reducedMotion() {
  return document.documentElement.dataset.motion === 'system'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function render(value, animate) {
  const target = Math.max(0, Math.round(value));
  const from = shown ?? target;
  shown = target;
  chip.hidden = false;
  chip.setAttribute('aria-label', `${target.toLocaleString()} gold. Open Kindlekeep`);
  chip.title = `${target.toLocaleString()} gold`;
  if (!animate || from === target || reducedMotion()) {
    valueNode.textContent = target.toLocaleString();
    return;
  }
  const start = performance.now();
  const duration = 700;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - t) ** 3;
    valueNode.textContent = Math.round(from + (target - from) * eased).toLocaleString();
    if (t < 1 && shown === target) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  chip.classList.remove('is-bumping');
  void chip.offsetWidth;
  chip.classList.add('is-bumping');
}

/** Builds the chip into `host` and fills it in. Hidden until there's a number. */
export function initGoldChip(host, profile, toastFn) {
  if (!host || !profile) return;
  profileId = profile.id;
  chip = document.createElement('a');
  chip.className = 'gold-chip';
  chip.href = 'keep.html';
  chip.hidden = true;
  chip.innerHTML = COIN_SVG;
  valueNode = document.createElement('span');
  valueNode.className = 'gold-chip__value num';
  chip.append(valueNode);
  host.append(chip);

  window.addEventListener(EVENT, (event) => {
    const { profileId: who, gold, animate = true } = event.detail ?? {};
    if (who === profileId && Number.isFinite(gold)) render(gold, animate);
  });

  supabase
    .from('game_profiles')
    .select('gold')
    .eq('profile_id', profile.id)
    .maybeSingle()
    .then(({ data, error }) => {
      // No game tables yet: the chip simply stays away.
      if (error) {
        if (!MISSING.has(error.code)) toastFn?.('Couldn’t load your gold. It will show up on the next page.', { type: 'error' });
        return;
      }
      if (shown === null) render(data?.gold ?? 0, false);
    }, () => toastFn?.('Couldn’t load your gold. It will show up on the next page.', { type: 'error' }));
}

/** Tells every gold display the new balance. */
export function announceWallet(id, wallet, { animate = true } = {}) {
  if (!wallet) return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { profileId: id, gold: wallet.gold, gems: wallet.gems, animate } }));
}

/** Where flying coins should land: the chip if it's on screen, else null. */
export function goldTarget() {
  if (!chip || chip.hidden) return null;
  const r = chip.getBoundingClientRect();
  if (!r.width || r.bottom < 0 || r.top > window.innerHeight) return null;
  const icon = chip.querySelector('.gold-chip__coin')?.getBoundingClientRect() ?? r;
  return { x: icon.left + icon.width / 2, y: icon.top + icon.height / 2, chip };
}
