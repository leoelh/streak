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
  // a raid (keep-battle.js)
  cry: (v) => {
    // a battle cry: a few rough voices rising together, and the stamp of feet
    for (const [f, d] of [[170, 0], [205, 0.02], [240, 0.035]]) tone({ type: 'sawtooth', from: f, to: f * 1.35, dur: 0.38, gain: 0.035, delay: d, volume: v });
    noise({ dur: 0.4, gain: 0.07, filter: 'bandpass', from: 700, to: 1100, q: 1.4, volume: v });
  },
  crumble: (v) => {
    noise({ dur: 0.9, gain: 0.22, filter: 'lowpass', from: 900, to: 120, volume: v });
    noise({ dur: 0.5, gain: 0.08, filter: 'bandpass', from: 2400, to: 700, q: 2, delay: 0.08, volume: v });
  },
  horn: (v) => {
    // a war horn: the last 30 seconds
    for (const [f, g] of [[147, 0.09], [220, 0.05], [294, 0.03]]) tone({ type: 'sawtooth', from: f * 0.94, to: f, dur: 1.1, gain: g, volume: v });
  },
  fanfare: (v) => [392, 523, 659, 784, 1047].forEach((f, i) => { tone({ type: 'triangle', from: f, dur: i === 4 ? 0.7 : 0.18, gain: 0.13, delay: i * 0.12, volume: v }); tone({ type: 'square', from: f / 2, dur: 0.16, gain: 0.03, delay: i * 0.12, volume: v }); }),
  // a small cat's meow: a rising then falling triangle, a breath of noise
  meow: (v) => {
    tone({ type: 'triangle', from: 620, to: 980, dur: 0.16, gain: 0.09, volume: v });
    tone({ type: 'triangle', from: 980, to: 520, dur: 0.28, gain: 0.08, delay: 0.15, volume: v });
    noise({ dur: 0.3, gain: 0.02, filter: 'bandpass', from: 1800, q: 4, volume: v });
  },
};

/**
 * A raid's music: drums and a bass line in D minor, synthesised and
 * scheduled a little ahead (nothing to download, no timers per note). It
 * plays only while the sound is on and the context is awake; intense() goes
 * from 96 to 132 beats a minute and adds the hi-hat and a higher line: the
 * last 30 seconds. stop() lets the last notes ring out.
 */
export function createRaidMusic() {
  let timer = 0;
  let nextAt = 0;
  let beat = 0;
  let hot = false;
  const BASS = [73.4, 73.4, 87.3, 73.4, 65.4, 65.4, 82.4, 98];   // D2 D2 F2 D2 C2 C2 E2 G2
  const LEAD = [293.7, 349.2, 440, 392, 349.2, 329.6, 293.7, 261.6];
  function kick(t) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.32, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(out(1));
    o.start(t); o.stop(t + 0.26);
  }
  function at(t, fn) { const d = Math.max(0, t - ctx.currentTime); fn(d); }
  function schedule() {
    if (!on || !ctx || ctx.state !== 'running') return;
    const spb = 60 / (hot ? 132 : 96) / 2;   // eighth notes
    while (nextAt < ctx.currentTime + 0.25) {
      const t = nextAt;
      const i = beat % 16;
      if (i % 4 === 0 || (hot && i % 8 === 6)) kick(t);
      if (i % 8 === 4) at(t, (d) => noise({ dur: 0.14, gain: 0.1, filter: 'bandpass', from: 1800, q: 0.8, delay: d }));
      if (hot && i % 2 === 1) at(t, (d) => noise({ dur: 0.04, gain: 0.04, filter: 'highpass', from: 7000, delay: d }));
      if (i % 2 === 0) at(t, (d) => tone({ type: 'triangle', from: BASS[(i / 2) % 8], dur: spb * 1.8, gain: 0.07, delay: d }));
      if (hot && i % 4 === 2) at(t, (d) => tone({ type: 'square', from: LEAD[(beat / 4) % 8 | 0], dur: spb * 1.5, gain: 0.025, delay: d }));
      nextAt += spb;
      beat += 1;
    }
  }
  return {
    start() {
      if (timer || !on || !ctx) return;
      nextAt = ctx.currentTime + 0.1;
      timer = setInterval(schedule, 90);
    },
    intense(value = true) { hot = value; },
    stop() { clearInterval(timer); timer = 0; },
    get playing() { return Boolean(timer); },
  };
}
