// Sons do jogo, criados na hora pelo celular (sem arquivos de som).
let ctx = null;

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) ctx = new AC();
  }
  if (ctx && ctx.state === 'suspended') ctx.resume();
}

function tone({ type = 'sine', from, to = from, duration, volume = 0.25, delay = 0 }) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t0 + duration);
  gain.gain.setValueAtTime(volume, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

function noise({ duration, volume = 0.15, delay = 0, highpass = 1200 }) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const length = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = highpass;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(t0);
}

export const sounds = {
  shot() {
    tone({ type: 'sawtooth', from: 1600, to: 180, duration: 0.16, volume: 0.18 });
    tone({ type: 'square', from: 900, to: 120, duration: 0.12, volume: 0.08 });
    noise({ duration: 0.05, volume: 0.08 });
  },
  hit() {
    tone({ type: 'sine', from: 880, duration: 0.09, volume: 0.22, delay: 0.05 });
  },
  headshot() {
    tone({ type: 'triangle', from: 1320, duration: 0.1, volume: 0.25, delay: 0.05 });
    tone({ type: 'triangle', from: 1980, duration: 0.18, volume: 0.25, delay: 0.14 });
  },
  hurt() {
    tone({ type: 'sawtooth', from: 220, to: 60, duration: 0.3, volume: 0.25 });
    noise({ duration: 0.12, volume: 0.2, highpass: 400 });
  },
  empty() {
    noise({ duration: 0.03, volume: 0.2, highpass: 3000 });
  },
  reload() {
    noise({ duration: 0.04, volume: 0.18, highpass: 2500 });
    tone({ type: 'square', from: 300, to: 600, duration: 0.25, volume: 0.05, delay: 0.1 });
    noise({ duration: 0.05, volume: 0.2, highpass: 2000, delay: 0.5 });
  },
};
