export interface ParticleSequenceOptions {
  canvas: HTMLCanvasElement;
  particleCount?: number;
  durationMs?: number;
  onConvergeStart?: () => void;
  onComplete: () => void;
}

const PALETTE = [
  'rgba(255, 255, 255, 0.92)',
  'rgba(244, 229, 200, 0.88)',
  'rgba(115, 186, 255, 0.88)',
  'rgba(244, 182, 95, 0.85)',
  'rgba(255, 185, 197, 0.78)',
  'rgba(98, 227, 192, 0.78)',
];

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Runs a 1,450-particle burst, swirl, orbit, and convergence sequence on a 2D canvas.
 * Falls back immediately to onComplete() if Canvas 2D is unavailable or reduced motion is enabled.
 */
export function runParticleBurstSequence(options: ParticleSequenceOptions): () => void {
  const {
    canvas,
    particleCount = 1450,
    durationMs = 3400,
    onConvergeStart,
    onComplete,
  } = options;

  if (prefersReducedMotion()) {
    onConvergeStart?.();
    onComplete();
    return () => {};
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    onConvergeStart?.();
    onComplete();
    return () => {};
  }

  let cancelled = false;
  let rafId = 0;
  let convergeSignaled = false;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cx = width * 0.5;
  const cy = height * 0.5;
  const maxRadius = Math.hypot(width, height) * 0.46;

  // Target rectangle approximating the central liquid-glass identification card
  const cardW = Math.min(760, width * 0.88);
  const cardH = Math.min(340, height * 0.52);

  // Pre-allocated typed arrays for 60fps performance with zero GC churn
  const px = new Float32Array(particleCount);
  const py = new Float32Array(particleCount);
  const angle = new Float32Array(particleCount);
  const orbitR = new Float32Array(particleCount);
  const angularVel = new Float32Array(particleCount);
  const size = new Float32Array(particleCount);
  const targetX = new Float32Array(particleCount);
  const targetY = new Float32Array(particleCount);
  const colorIdx = new Uint8Array(particleCount);

  for (let i = 0; i < particleCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const rFactor = Math.pow(Math.random(), 0.65);
    px[i] = cx;
    py[i] = cy;
    angle[i] = a;
    orbitR[i] = 28 + rFactor * maxRadius;
    angularVel[i] = (0.9 + Math.random() * 2.1) * (Math.random() < 0.85 ? 1 : -0.6);
    size[i] = 0.8 + Math.random() * 1.9;
    colorIdx[i] = i % PALETTE.length;

    // Distribute convergence targets around the identification card perimeter and interior
    const edgeMix = Math.random();
    if (edgeMix < 0.65) {
      const side = i % 4;
      if (side === 0) {
        targetX[i] = cx + (Math.random() - 0.5) * cardW;
        targetY[i] = cy - cardH * 0.5 + (Math.random() - 0.5) * 24;
      } else if (side === 1) {
        targetX[i] = cx + (Math.random() - 0.5) * cardW;
        targetY[i] = cy + cardH * 0.5 + (Math.random() - 0.5) * 24;
      } else if (side === 2) {
        targetX[i] = cx - cardW * 0.5 + (Math.random() - 0.5) * 24;
        targetY[i] = cy + (Math.random() - 0.5) * cardH;
      } else {
        targetX[i] = cx + cardW * 0.5 + (Math.random() - 0.5) * 24;
        targetY[i] = cy + (Math.random() - 0.5) * cardH;
      }
    } else {
      targetX[i] = cx + (Math.random() - 0.5) * cardW * 0.85;
      targetY[i] = cy + (Math.random() - 0.5) * cardH * 0.85;
    }
  }

  canvas.style.opacity = '1';
  canvas.style.display = 'block';

  const startTime = performance.now();
  let lastTime = startTime;

  const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);
  const easeInOutCubic = (x: number) =>
    x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

  const frame = (now: number) => {
    if (cancelled) return;
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    const elapsed = now - startTime;
    const t = Math.min(1, elapsed / durationMs);

    // Trail fade for smooth cosmic motion
    ctx.fillStyle = t > 0.8 ? 'rgba(2, 3, 7, 0.34)' : 'rgba(2, 3, 7, 0.24)';
    ctx.fillRect(0, 0, width, height);

    if (t >= 0.7 && !convergeSignaled) {
      convergeSignaled = true;
      onConvergeStart?.();
    }

    const burstProgress = easeOutCubic(Math.min(1, t / 0.32));
    const convergeProgress = t > 0.62 ? easeInOutCubic((t - 0.62) / 0.38) : 0;
    const globalAlpha = t > 0.86 ? Math.max(0, 1 - (t - 0.86) / 0.14) : 1;

    // Group draws by palette color to minimize fillStyle state changes
    for (let c = 0; c < PALETTE.length; c++) {
      ctx.fillStyle = PALETTE[c];
      ctx.globalAlpha = globalAlpha;
      ctx.beginPath();

      for (let i = c; i < particleCount; i += PALETTE.length) {
        angle[i] += angularVel[i] * dt * (1.2 - convergeProgress * 0.55);
        const r = orbitR[i] * burstProgress;
        const ox = cx + Math.cos(angle[i]) * r;
        const oy = cy + Math.sin(angle[i]) * r * 0.72;

        const x = ox + (targetX[i] - ox) * convergeProgress;
        const y = oy + (targetY[i] - oy) * convergeProgress;
        px[i] = x;
        py[i] = y;

        const s = size[i] * (1 - convergeProgress * 0.3);
        ctx.moveTo(x + s, y);
        ctx.arc(x, y, s, 0, Math.PI * 2);
      }

      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (t < 1) {
      rafId = requestAnimationFrame(frame);
    } else {
      ctx.clearRect(0, 0, width, height);
      canvas.style.display = 'none';
      onComplete();
    }
  };

  rafId = requestAnimationFrame(frame);

  return () => {
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
    canvas.style.display = 'none';
  };
}
