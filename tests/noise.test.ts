import { describe, expect, it } from 'vitest';
import { NOISE_COLORS, seamless, synthesize } from '../src/features/noise';

function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('noise synthesis', () => {
  for (const color of NOISE_COLORS) {
    it(`${color} noise stays within a safe level and is not silent`, () => {
      const d = synthesize(color, 44100 * 2, 44100, seeded());
      let peak = 0;
      let energy = 0;
      for (const v of d) {
        peak = Math.max(peak, Math.abs(v));
        energy += v * v;
      }
      expect(peak).toBeLessThan(1);
      expect(Math.sqrt(energy / d.length)).toBeGreaterThan(0.01);
    });
  }

  it('brown noise is darker than white noise (smaller sample-to-sample steps)', () => {
    const step = (d: Float32Array) => {
      let s = 0;
      for (let i = 1; i < d.length; i++) s += Math.abs(d[i] - d[i - 1]);
      return s / d.length;
    };
    const brown = synthesize('brown', 44100, 44100, seeded(3));
    const white = synthesize('white', 44100, 44100, seeded(3));
    expect(step(brown)).toBeLessThan(step(white) / 4);
  });

  it('the loop point is seamless: the end of the loop flows into its start', () => {
    const fade = 4410;
    const raw = synthesize('brown', 44100 + fade, 44100, seeded(11));
    const loop = seamless(raw, fade);
    expect(loop.length).toBe(44100);
    // the first sample of the loop continues straight on from the sample that precedes the tail
    expect(Math.abs(loop[0] - raw[loop.length])).toBeLessThan(1e-6);
    expect(Math.abs(loop[loop.length - 1] - raw[loop.length - 1])).toBeLessThan(1e-6);
  });
});
