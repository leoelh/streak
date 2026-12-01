/**
 * Kindlekeep's sound effects, synthesised with Web Audio: nothing to
 * download. Off by default; the choice is the Games page's own
 * (localStorage 'streak.games.sound'), so one switch covers every game.
 * The audio context is created and woken inside a tap, as iPhone Safari
 * requires. A sound that fails never costs an error.
 */

const KEY = 'streak.games.sound';
let on = false;
let ctx = null;
let noiseBuf = null;
const last = new Map();   // name -> time, so a volley of arrows isn't a wall of noise

try { on = localStorage.getItem(KEY) === 'on'; } catch { on = false; }

export const keepSound = {
  get on() { return on; },
  set(value) {
    on = value;
    try { localStorage.setItem(KEY, value ? 'on' : 'off'); } catch { /* private mode: this visit only */ }
    if (value) this.wake();
  },
  /** Call from a tap: creates or resumes the audio context. */
  wake() {
    if (!on) return null;
    try {
      if (!ctx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        ctx = new Ctx();
      }
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
    } catch { return null; }
    return ctx;
  },
  play(name, { gap = 0.05, volume = 1 } = {}) {
    if (!on || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (now - (last.get(name) ?? -1) < gap) return;
    last.set(name, now);
    try { SFX[name]?.(volume); } catch { /* never worth an error */ }
  },
};

function out(volume) {
  const g = ctx.createGain();
  g.gain.value = volume;
  g.connect(ctx.destination);
  return g;
}

function tone({ type = 'sine', from, to = from, dur = 0.15, gain = 0.2, delay = 0, volume = 1 }) {
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t0 + dur);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(out(volume));
  osc.start(t0);
  osc.stop(t0 + dur + 0.03);
}

function noise({ dur = 0.2, gain = 0.2, filter = 'bandpass', from = 1200, to = from, q = 1, delay = 0, volume = 1 }) {
  if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i += 1) d[i] = Math.random() * 2 - 1;
  }
  const t0 = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.Q.value = q;
  f.frequency.setValueAtTime(from, t0);
  f.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t0 + dur);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.006);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(amp).connect(out(volume));
  src.start(t0, Math.random() * 0.5);
  src.stop(t0 + dur + 0.03);
}

const SFX = {
  arrow: (v) => noise({ dur: 0.12, gain: 0.12, from: 3200, to: 900, q: 2, volume: v }),
  cannon: (v) => {
    tone({ type: 'sine', from: 140, to: 40, dur: 0.35, gain: 0.5, volume: v });
    noise({ dur: 0.25, gain: 0.3, filter: 'lowpass', from: 900, to: 120, volume: v });
  },
  magic: (v) => {
    tone({ type: 'triangle', from: 660, to: 1320, dur: 0.18, gain: 0.12, volume: v });
    tone({ type: 'sine', from: 990, to: 1980, dur: 0.14, gain: 0.08, delay: 0.03, volume: v });
  },
  boom: (v) => {
    tone({ type: 'sine', from: 110, to: 30, dur: 0.6, gain: 0.6, volume: v });
    noise({ dur: 0.55, gain: 0.45, filter: 'lowpass', from: 1600, to: 90, volume: v });
  },
  hit: (v) => noise({ dur: 0.06, gain: 0.12, from: 1800, to: 600, q: 3, volume: v }),
  clash: (v) => {
    tone({ type: 'square', from: 1400, to: 900, dur: 0.06, gain: 0.05, volume: v });
    noise({ dur: 0.08, gain: 0.1, filter: 'highpass', from: 3000, volume: v });
  },
  coin: (v) => {
    tone({ type: 'square', from: 1320, dur: 0.06, gain: 0.06, volume: v });
    tone({ type: 'square', from: 1760, dur: 0.12, gain: 0.06, delay: 0.06, volume: v });
  },
  death: (v) => tone({ type: 'sawtooth', from: 420, to: 90, dur: 0.22, gain: 0.08, volume: v }),
  wave: (v) => {
    // a horn: two notes, a fifth apart
    for (const [f, d] of [[220, 0], [330, 0.28]]) {
      tone({ type: 'sawtooth', from: f, dur: 0.5, gain: 0.12, delay: d, volume: v });
      tone({ type: 'square', from: f * 2, dur: 0.5, gain: 0.04, delay: d, volume: v });
    }
  },
  build: (v) => {
    noise({ dur: 0.08, gain: 0.25, filter: 'lowpass', from: 600, volume: v });
    tone({ type: 'triangle', from: 520, to: 780, dur: 0.16, gain: 0.12, delay: 0.06, volume: v });
  },
  upgrade: (v) => [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.16, gain: 0.12, delay: i * 0.07, volume: v })),
  sell: (v) => [784, 523].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.12, gain: 0.1, delay: i * 0.07, volume: v })),
  leak: (v) => tone({ type: 'square', from: 300, to: 150, dur: 0.3, gain: 0.12, volume: v }),
  ability: (v) => {
    tone({ type: 'sawtooth', from: 200, to: 800, dur: 0.3, gain: 0.12, volume: v });
    noise({ dur: 0.3, gain: 0.2, from: 600, to: 3000, volume: v });
  },
  heal: (v) => [660, 880, 1100].forEach((f, i) => tone({ type: 'sine', from: f, dur: 0.25, gain: 0.08, delay: i * 0.06, volume: v })),
  zap: (v) => noise({ dur: 0.25, gain: 0.22, filter: 'highpass', from: 5000, to: 1500, volume: v }),
  meteor: (v) => noise({ dur: 0.7, gain: 0.14, from: 300, to: 1600, q: 0.8, volume: v }),
  win: (v) => [523, 659, 784, 1047, 1319].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.3, gain: 0.14, delay: i * 0.11, volume: v })),
  lose: (v) => [392, 330, 262].forEach((f, i) => tone({ type: 'sawtooth', from: f, to: f * 0.97, dur: 0.4, gain: 0.08, delay: i * 0.22, volume: v })),
  levelup: (v) => [523, 784, 1047, 1568].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.22, gain: 0.13, delay: i * 0.09, volume: v })),
  click: (v) => tone({ type: 'triangle', from: 900, to: 700, dur: 0.05, gain: 0.06, volume: v }),
  // the village (keep-life.js)
  bell: (v) => {
    // a church-ish bell: a strike and its ringing overtones
    for (const [f, g] of [[660, 0.12], [1320, 0.05], [1980, 0.03]]) tone({ type: 'sine', from: f, to: f * 0.995, dur: 1.2, gain: g, volume: v });
    noise({ dur: 0.04, gain: 0.08, filter: 'highpass', from: 4000, volume: v });
  },
  hammer: (v) => {
    noise({ dur: 0.05, gain: 0.18, filter: 'bandpass', from: 2400, q: 6, volume: v });
    tone({ type: 'square', from: 1900, to: 1700, dur: 0.05, gain: 0.03, volume: v });
  },
  cheer: (v) => {
    noise({ dur: 1.1, gain: 0.12, filter: 'bandpass', from: 900, to: 1500, q: 0.7, volume: v });
    [523, 659, 784].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.25, gain: 0.07, delay: 0.15 + i * 0.12, volume: v }));
  },
  chirp: (v) => {
    for (let i = 0; i < 3; i += 1) tone({ type: 'sine', from: 2600 + i * 180, to: 3600, dur: 0.07, gain: 0.04, delay: i * 0.11, volume: v });
  },
  wind: (v) => noise({ dur: 2.2, gain: 0.05, filter: 'lowpass', from: 300, to: 700, volume: v }),
  // a small cat's meow: a rising then falling triangle, a breath of noise
  meow: (v) => {
    tone({ type: 'triangle', from: 620, to: 980, dur: 0.16, gain: 0.09, volume: v });
    tone({ type: 'triangle', from: 980, to: 520, dur: 0.28, gain: 0.08, delay: 0.15, volume: v });
    noise({ dur: 0.3, gain: 0.02, filter: 'bandpass', from: 1800, q: 4, volume: v });
  },
};
