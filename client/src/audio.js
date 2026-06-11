// Synthesized Web Audio SFX — no asset files required
let ctx = null;
let masterGain = null;
let muted = false;

function getCtx() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : 0.5;
    masterGain.connect(ctx.destination);
  }
  return ctx;
}

function resume() {
  const c = getCtx();
  if (c.state === 'suspended') c.resume();
}

// Generic enveloped oscillator
function osc(freq, type, attackMs, decayMs, sustain, releaseMs, gainVal = 0.3) {
  resume();
  const c = getCtx();
  const o = c.createOscillator();
  const g = c.createGain();
  o.connect(g); g.connect(masterGain);
  o.type = type;
  o.frequency.setValueAtTime(freq, c.currentTime);
  const now = c.currentTime;
  g.gain.setValueAtTime(0, now);
  g.gain.linearRampToValueAtTime(gainVal, now + attackMs/1000);
  g.gain.linearRampToValueAtTime(sustain * gainVal, now + (attackMs+decayMs)/1000);
  g.gain.setValueAtTime(sustain * gainVal, now + (attackMs+decayMs)/1000);
  g.gain.linearRampToValueAtTime(0, now + (attackMs+decayMs+releaseMs)/1000);
  o.start(now);
  o.stop(now + (attackMs+decayMs+releaseMs)/1000 + 0.05);
}

function noise(durationMs, cutoff = 800, gainVal = 0.15) {
  resume();
  const c = getCtx();
  const bufSize = c.sampleRate * (durationMs / 1000);
  const buf = c.createBuffer(1, bufSize, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  const g = c.createGain();
  g.gain.setValueAtTime(gainVal, c.currentTime);
  g.gain.linearRampToValueAtTime(0, c.currentTime + durationMs/1000);
  src.connect(filter); filter.connect(g); g.connect(masterGain);
  src.start(); src.stop(c.currentTime + durationMs/1000);
}

export const SFX = {
  build() {
    // Low thunk
    osc(120, 'sine', 5, 80, 0.1, 200, 0.4);
    osc(240, 'square', 2, 40, 0, 80, 0.1);
  },

  claim() {
    osc(440, 'sine', 5, 60, 0.2, 300, 0.25);
    osc(660, 'sine', 20, 40, 0, 200, 0.15);
  },

  raidStart() {
    osc(200, 'sawtooth', 5, 50, 0.3, 400, 0.2);
    noise(300, 400, 0.2);
  },

  raidImpact() {
    noise(200, 600, 0.3);
    osc(80, 'sine', 5, 100, 0.1, 300, 0.4);
  },

  capture() {
    // Fanfare: three ascending notes
    resume();
    const c = getCtx();
    const notes = [440, 554, 659, 880];
    notes.forEach((f, i) => {
      setTimeout(() => osc(f, 'sine', 5, 60, 0.3, 300, 0.3), i * 100);
    });
  },

  marketFillFull() {
    osc(880, 'sine', 5, 40, 0.1, 200, 0.2);
    osc(1100, 'sine', 20, 30, 0, 180, 0.15);
  },

  marketFillPartial() {
    osc(660, 'sine', 5, 50, 0.1, 200, 0.15);
  },

  tick() {
    // Very soft ambient tick
    osc(440, 'sine', 2, 20, 0, 80, 0.04);
  },

  notify() {
    osc(523, 'sine', 5, 30, 0.2, 200, 0.2);
    osc(659, 'sine', 30, 30, 0, 150, 0.15);
  },

  hexLost() {
    osc(220, 'sawtooth', 5, 80, 0.3, 500, 0.25);
    osc(165, 'sine', 20, 100, 0, 400, 0.3);
  },
};

export function setMute(v) {
  muted = v;
  if (masterGain) masterGain.gain.value = v ? 0 : 0.5;
  try { localStorage.setItem('hexfall_muted', v ? '1' : '0'); } catch { }
}

export function isMuted() { return muted; }

export function initAudio() {
  const saved = localStorage.getItem('hexfall_muted');
  if (saved === '1') muted = true;
}

// Unlock audio on first interaction
export function unlockAudio() {
  if (ctx && ctx.state === 'running') return;
  const c = getCtx();
  if (c.state === 'suspended') c.resume();
}
