/**
 * audio.js - all sound is synthesized with the Web Audio API, so the game ships no audio files.
 * Call initAudio() from a user gesture (the Join button) before anything can play.
 */
let ctx = null;
let noise = null;
const loops = {};

export function initAudio() {
  if (ctx) return void (ctx.state === 'suspended' && ctx.resume());
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

/** One enveloped oscillator note. `slide` glides the pitch, `delay` schedules it. */
function tone(freq, dur, type = 'sine', vol = 0.12, slide = 0, delay = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur);
}

export const sfx = {
  click: () => tone(520, 0.06, 'square', 0.05),
  snap: () => { tone(220, 0.09, 'triangle', 0.18, -80); tone(660, 0.05, 'square', 0.06, 0, 0.03); },
  fail: () => tone(150, 0.25, 'sawtooth', 0.1, -60),
  success: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 'triangle', 0.14, 0, i * 0.08)),
  boot: () => [262, 392, 523, 784].forEach((f, i) => tone(f, 0.35, 'sine', 0.15, 0, i * 0.12)),
  win: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.4, 'triangle', 0.15, 0, i * 0.1)),
};

/** Continuous tool noise: brush = scratchy, blower = airy, vacuum = low hum. Idempotent per name. */
export function loop(name, on) {
  if (!ctx) return;
  if (on && !loops[name]) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    const [type, freq, vol] = { brush: ['bandpass', 3200, 0.08], blower: ['lowpass', 1200, 0.18], vacuum: ['lowpass', 500, 0.22] }[name];
    f.type = type;
    f.frequency.value = freq;
    g.gain.value = vol;
    src.connect(f);
    f.connect(g);
    g.connect(ctx.destination);
    src.start();
    const nodes = [src];
    if (name === 'brush') { // 9 Hz amplitude wobble = scrubbing strokes
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 9;
      depth.gain.value = 0.07;
      lfo.connect(depth);
      depth.connect(g.gain);
      lfo.start();
      nodes.push(lfo);
    }
    loops[name] = nodes;
  } else if (!on && loops[name]) {
    loops[name].forEach((n) => n.stop());
    delete loops[name];
  }
}
