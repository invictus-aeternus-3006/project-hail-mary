/**
 * Shared Endurance Spacecraft Deep-Space Background
 *
 * Persistent across all 6 main mission-control screens:
 *   - Mission Control
 *   - Calendar
 *   - Mission Archive
 *   - Mission Log
 *   - Music
 *   - Systems & Sync
 *
 * Restrained, high-contrast Interstellar palette: deep black, graphite,
 * sparse distant stars with slow orbital drift, and subtle warm-amber
 * atmospheric horizon light. Respects prefers-reduced-motion.
 */

interface Star {
  x: number;
  y: number;
  r: number;
  alpha: number;
  twinkleSpeed: number;
  phase: number;
  warm: boolean;
}

export interface SpacecraftBgController {
  destroy: () => void;
}

export function mountSpacecraftBg(
  canvas: HTMLCanvasElement,
  reducedMotion: boolean
): SpacecraftBgController {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { destroy: () => {} };

  let rafId = 0;
  let destroyed = false;
  let width = 0;
  let height = 0;
  const stars: Star[] = [];

  const initStars = () => {
    stars.length = 0;
    const count = Math.min(140, Math.max(55, Math.floor((width * height) / 16000)));
    for (let i = 0; i < count; i++) {
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: Math.random() < 0.85 ? 0.85 : 1.35,
        alpha: 0.18 + Math.random() * 0.55,
        twinkleSpeed: 0.3 + Math.random() * 0.8,
        phase: Math.random() * Math.PI * 2,
        warm: Math.random() < 0.28,
      });
    }
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    initStars();
  };

  resize();
  window.addEventListener('resize', resize);

  const start = performance.now();

  const render = (now: number) => {
    if (destroyed) return;
    const t = (now - start) / 1000;

    // Deep obsidian-graphite spacecraft void
    const bgGrad = ctx.createRadialGradient(
      width * 0.78,
      height * 0.12,
      0,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.95
    );
    bgGrad.addColorStop(0, '#12100d');
    bgGrad.addColorStop(0.45, '#090a0d');
    bgGrad.addColorStop(1, '#050608');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle distant amber accretion-light scatter in upper-right viewport
    const glow = ctx.createRadialGradient(
      width * 0.85,
      height * 0.08,
      10,
      width * 0.85,
      height * 0.08,
      Math.max(width, height) * 0.55
    );
    glow.addColorStop(0, 'rgba(218, 134, 48, 0.075)');
    glow.addColorStop(0.45, 'rgba(165, 88, 28, 0.025)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // Sparse, crisp distant stars with ultra-slow orbital drift
    const driftX = reducedMotion ? 0 : t * 1.4;
    const driftY = reducedMotion ? 0 : t * 0.45;

    for (const s of stars) {
      const sx = ((s.x - driftX) % width + width) % width;
      const sy = ((s.y + driftY) % height + height) % height;
      const twinkle = reducedMotion
        ? 1
        : 0.72 + 0.28 * Math.sin(t * s.twinkleSpeed + s.phase);
      const a = s.alpha * twinkle;

      ctx.fillStyle = s.warm
        ? `rgba(255, 224, 178, ${a.toFixed(3)})`
        : `rgba(228, 232, 238, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!reducedMotion) {
      rafId = requestAnimationFrame(render);
    }
  };

  rafId = requestAnimationFrame(render);

  return {
    destroy: () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    },
  };
}
