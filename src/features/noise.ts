/**
 * Generated ambient sound for the record player: brown, pink and white noise, and rain.
 * Everything is synthesised on this device with Web Audio (nothing is downloaded), and each
 * sound is a long buffer whose end is cross-faded into its start, so it loops without a seam.
 */

export type NoiseColor = 'brown' | 'pink' | 'white' | 'rain';

export const NOISE_LABEL: Record<NoiseColor, string> = {
  brown: 'Brown noise',
  pink: 'Pink noise',
  white: 'White noise',
  rain: 'Rain',
};

export const NOISE_COLORS: NoiseColor[] = ['brown', 'pink', 'white', 'rain'];

const SECONDS = 14; // loop length
const FADE = 1.5; // cross-fade at the loop point, seconds

/** Fills one channel of noise of the given colour. Pure, so it can be tested. */
export function synthesize(color: NoiseColor, length: number, rate: number, rnd: () => number = Math.random): Float32Array {
  const out = new Float32Array(length);
  const white = () => rnd() * 2 - 1;
  if (color === 'white') {
    for (let i = 0; i < length; i++) out[i] = white() * 0.32;
  } else if (color === 'pink') {
    // Paul Kellet's refined pink filter
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const w = white();
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.09;
      b6 = w * 0.115926;
    }
  } else if (color === 'brown') {
    // leaky integration of white noise: a deep, soft rumble
    let last = 0;
    for (let i = 0; i < length; i++) {
      last = (last + 0.02 * white()) / 1.02;
      out[i] = last * 2.6;
    }
  } else {
    // rain: a bed of filtered noise, a low rumble, and thousands of tiny droplets
    let lp = 0;
    let brown = 0;
    for (let i = 0; i < length; i++) {
      const w = white();
      lp += (w - lp) * 0.35; // soft hiss
      brown = (brown + 0.02 * white()) / 1.02;
      out[i] = lp * 0.16 + brown * 1.1;
    }
    const drops = Math.floor((length / rate) * 90);
    for (let d = 0; d < drops; d++) {
      const at = Math.floor(rnd() * length);
      const amp = 0.04 + rnd() * rnd() * 0.22;
      const decay = rate * (0.004 + rnd() * 0.012);
      const tone = 0.25 + rnd() * 0.5; // how bright the droplet is
      let s = 0;
      for (let k = 0; k < decay * 5 && at + k < length; k++) {
        s += (white() - s) * tone;
        out[at + k] += s * amp * Math.exp(-k / decay);
      }
    }
  }
  return out;
}

/** Blends the last `fade` samples into the first ones so the loop has no click. */
export function seamless(data: Float32Array, fade: number): Float32Array {
  const n = data.length - fade;
  const out = new Float32Array(n);
  out.set(data.subarray(0, n));
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    // equal-power cross-fade between the tail and the head
    out[i] = data[n + i] * Math.cos((t * Math.PI) / 2) + data[i] * Math.sin((t * Math.PI) / 2);
  }
  return out;
}

export interface NoisePlayer {
  play: (color?: NoiseColor) => Promise<void>;
  stop: () => void;
  toggle: () => Promise<void>;
  setVolume: (v: number) => void;
  volume: () => number;
  color: () => NoiseColor;
  isPlaying: () => boolean;
  onChange: (cb: () => void) => void;
}

const LS_COLOR = 'noise-color';
const LS_VOL = 'noise-volume';

export function createNoisePlayer(): NoisePlayer {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let source: AudioBufferSourceNode | null = null;
  let sourceGain: GainNode | null = null;
  let playing = false;
  let color: NoiseColor = (localStorage.getItem(LS_COLOR) as NoiseColor) || 'brown';
  if (!NOISE_COLORS.includes(color)) color = 'brown';
  let vol = Number(localStorage.getItem(LS_VOL) ?? 0.6);
  if (!Number.isFinite(vol)) vol = 0.6;
  const buffers = new Map<NoiseColor, AudioBuffer>();
  const cbs: Array<() => void> = [];
  const changed = () => cbs.forEach((cb) => cb());

  function audio(): AudioContext {
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = vol;
      master.connect(ctx.destination);
    }
    return ctx;
  }

  function buffer(c: NoiseColor): AudioBuffer {
    const a = audio();
    let b = buffers.get(c);
    if (b) return b;
    const rate = a.sampleRate;
    const fade = Math.floor(FADE * rate);
    const len = Math.floor(SECONDS * rate) + fade;
    b = a.createBuffer(2, len - fade, rate);
    // slightly different noise in each ear gives it width
    for (let ch = 0; ch < 2; ch++) b.copyToChannel(seamless(synthesize(c, len, rate), fade) as Float32Array<ArrayBuffer>, ch);
    buffers.set(c, b);
    return b;
  }

  function fadeOut(node: AudioBufferSourceNode | null, gain: GainNode | null): void {
    if (!node || !gain || !ctx) return;
    const t = ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(gain.gain.value, t);
    gain.gain.linearRampToValueAtTime(0, t + 0.8);
    node.stop(t + 0.85);
  }

  return {
    async play(c = color) {
      const a = audio();
      if (a.state === 'suspended') await a.resume();
      if (playing && c === color) return;
      fadeOut(source, sourceGain);
      color = c;
      localStorage.setItem(LS_COLOR, c);
      const g = a.createGain();
      g.gain.value = 0;
      g.connect(master!);
      const s = a.createBufferSource();
      s.buffer = buffer(c);
      s.loop = true;
      s.connect(g);
      s.start();
      g.gain.linearRampToValueAtTime(1, a.currentTime + 1.2); // ease in
      source = s;
      sourceGain = g;
      playing = true;
      changed();
    },
    stop() {
      if (!playing) return;
      fadeOut(source, sourceGain);
      source = null;
      sourceGain = null;
      playing = false;
      changed();
    },
    async toggle() {
      if (playing) this.stop();
      else await this.play();
    },
    setVolume(v) {
      vol = Math.max(0, Math.min(1, v));
      localStorage.setItem(LS_VOL, String(vol));
      if (master && ctx) master.gain.setTargetAtTime(vol, ctx.currentTime, 0.05);
      changed();
    },
    volume: () => vol,
    color: () => color,
    isPlaying: () => playing,
    onChange(cb) {
      cbs.push(cb);
    },
  };
}
