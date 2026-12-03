/**
 * The tooltip that kit buttons share (a raid's spells, siege and abilities;
 * the campaign's ability and spells): press and hold, or focus with the
 * keyboard, shows what it does. A hold never uses the button: the button
 * carries data-held through the click that follows the release.
 */
import { el, clear } from './ui.js?v=111';

/**
 * holdTips(host): a tooltip living in `host` (positioned). arm(btn, lines)
 * wires a button; lines() returns [title, ...sentences], the last one in gold.
 */
export function holdTips(host, { side = 'right' } = {}) {
  const tip = el('div', { class: 'raid-tip', role: 'tooltip', id: `kit-tip-${Math.random().toString(36).slice(2, 8)}`, hidden: true });
  host.append(tip);
  let tipFor = null;
  let hideTimer = 0;
  function show(btn, lines) {
    clearTimeout(hideTimer);
    const all = lines();
    clear(tip).append(el('b', { text: all[0] }), ...all.slice(1).map((t) => el('span', { text: t })));
    tip.hidden = false;
    tipFor = btn;
    const r = btn.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    if (side === 'above') {
      tip.style.left = `${Math.round(Math.min(h.width - 250, Math.max(8, r.left - h.left - 60)))}px`;
      tip.style.top = '';
      tip.style.bottom = `${Math.round(h.bottom - r.top + 8)}px`;
    } else {
      tip.style.left = `${Math.round(r.right - h.left + 8)}px`;
      tip.style.top = `${Math.round(Math.max(8, r.top - h.top - 6))}px`;
      tip.style.bottom = '';
    }
  }
  function hide() { tip.hidden = true; tipFor = null; }
  function arm(btn, lines) {
    let timer = 0;
    btn.setAttribute('aria-describedby', tip.id);
    btn.addEventListener('pointerdown', (e) => {
      clearTimeout(timer);
      const sx = e.clientX; const sy = e.clientY;
      timer = setTimeout(() => { btn.dataset.held = '1'; show(btn, lines); }, 450);
      const move = (m) => { if (Math.hypot(m.clientX - sx, m.clientY - sy) > 8) { clearTimeout(timer); btn.removeEventListener('pointermove', move); } };
      btn.addEventListener('pointermove', move);
    });
    // the flag outlives the click that follows the release, so a hold never uses it
    const end = () => {
      clearTimeout(timer);
      if (btn.dataset.held) { setTimeout(() => { delete btn.dataset.held; }, 0); hideTimer = setTimeout(hide, 1600); }
    };
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
    btn.addEventListener('focus', () => { if (btn.matches(':focus-visible')) show(btn, lines); });
    btn.addEventListener('blur', () => { if (tipFor === btn) hide(); });
  }
  return { arm, hide, el: tip };
}
