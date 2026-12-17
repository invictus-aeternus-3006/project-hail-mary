/**
 * Home backdrop: a deep, clearly visible starfield.
 *
 * - static layer (rendered once per resize): faint Milky-Way band with dust and nebula glow,
 *   a few thousand stars with realistic colours, bright stars with soft halos and spikes
 * - live layer: a couple of hundred twinkling stars, gentle pointer parallax, rare shooting stars
 * Capped at ~30 fps, pauses in hidden tabs, static under reduced motion.
 */

export interface StarfieldController {
  destroy: () => void;
}

interface Twinkler {
  x: number;
  y: number;
  r: number;
  a: number;
  speed: number;
  phase: number;
  color: string;
  depth: number;
}

interface Meteor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
}

// stellar colours, weighted toward white
const COLORS = ['#ffffff', '#fff7ec', '#f2f6ff', '#dfe9ff', '#cfdcff', '#ffeccf', '#ffd9a8', '#ffc58c'];
function starColor(): string {
  const r = Math.random();
  if (r < 0.42) return COLORS[0];
  if (r < 0.62) return COLORS[1];
  if (r < 0.74) return COLORS[2];
  if (r < 0.83) return COLORS[3];
  if (r < 0.88) return COLORS[4];
  if (r < 0.94) return COLORS[5];
  if (r < 0.98) return COLORS[6];
  return COLORS[7];
}

function gauss(): number {
  return (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 2;
}

export function mountStarfield(canvas: HTMLCanvasElement, reducedMotion: boolean): StarfieldController {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { destroy: () => {} };

  const layer = document.createElement('canvas');
  const lctx = layer.getContext('2d');
  if (!lctx) return { destroy: () => {} };

  let w = 0;
  let h = 0;
  let dpr = 1;
  const PAD = 24; // parallax margin
  let twinklers: Twinkler[] = [];
  const meteors: Meteor[] = [];
  let nextMeteor = performance.now() + 6000 + Math.random() * 8000;
  let px = 0;
  let py = 0;
  let tx = 0;
  let ty = 0;

  function bandPoint(): [number, number] {
    // a diagonal band from lower-left to upper-right
    const t = Math.random();
    const along = -0.15 + t * 1.3;
    const off = gauss() * 0.16;
    const x = along * w + off * w * 0.35;
    const y = h * (0.92 - along * 0.78) + off * h * 0.55;
    return [x, y];
  }

  function paintStatic(): void {
    const W = layer.width;
    const H = layer.height;
    lctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    lctx!.translate(PAD, PAD);

    // deep space: near-black with a hint of blue, darker at the edges
    const bg = lctx!.createRadialGradient(w * 0.5, h * 0.45, 0, w * 0.5, h * 0.45, Math.max(w, h) * 0.85);
    bg.addColorStop(0, '#0b0e18');
    bg.addColorStop(0.6, '#06070d');
    bg.addColorStop(1, '#020205');
    lctx!.fillStyle = bg;
    lctx!.fillRect(-PAD, -PAD, W / dpr, H / dpr);

    // nebula glow along the band
    lctx!.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 26; i++) {
      const [x, y] = bandPoint();
      const r = (0.08 + Math.random() * 0.16) * Math.max(w, h);
      const g = lctx!.createRadialGradient(x, y, 0, x, y, r);
      const warm = Math.random() < 0.45;
      const c = warm ? '255,170,110' : Math.random() < 0.5 ? '120,150,255' : '190,140,255';
      g.addColorStop(0, `rgba(${c},${0.022 + Math.random() * 0.03})`);
      g.addColorStop(1, `rgba(${c},0)`);
      lctx!.fillStyle = g;
      lctx!.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // unresolved dust: thousands of tiny dim stars packed into the band
    const dust = Math.round((w * h) / 90);
    for (let i = 0; i < dust; i++) {
      const [x, y] = bandPoint();
      const a = 0.08 + Math.random() * 0.3;
      lctx!.fillStyle = `rgba(235,235,255,${a})`;
      lctx!.fillRect(x, y, 0.7, 0.7);
    }

    // field stars everywhere, power-law brightness
    const n = Math.round((w * h) / 520);
    for (let i = 0; i < n; i++) {
      const inBand = Math.random() < 0.35;
      const [x, y] = inBand ? bandPoint() : [Math.random() * w, Math.random() * h];
      const m = Math.pow(Math.random(), 3.2);
      const r = 0.45 + m * 1.25;
      lctx!.globalAlpha = 0.35 + m * 0.65;
      lctx!.fillStyle = starColor();
      lctx!.beginPath();
      lctx!.arc(x, y, r, 0, Math.PI * 2);
      lctx!.fill();
    }
    lctx!.globalAlpha = 1;

    // bright stars with halos and faint diffraction spikes
    const bright = Math.round(18 + (w * h) / 60000);
    for (let i = 0; i < bright; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const col = starColor();
      const R = 7 + Math.random() * 14;
      const g = lctx!.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.08, hexA(col, 0.55));
      g.addColorStop(0.35, hexA(col, 0.08));
      g.addColorStop(1, hexA(col, 0));
      lctx!.fillStyle = g;
      lctx!.fillRect(x - R, y - R, R * 2, R * 2);
      const L = R * (1.4 + Math.random());
      lctx!.strokeStyle = hexA(col, 0.22);
      lctx!.lineWidth = 0.6;
      lctx!.beginPath();
      lctx!.moveTo(x - L, y);
      lctx!.lineTo(x + L, y);
      lctx!.moveTo(x, y - L);
      lctx!.lineTo(x, y + L);
      lctx!.stroke();
    }
    lctx!.globalCompositeOperation = 'source-over';
    lctx!.setTransform(1, 0, 0, 1, 0, 0);
  }

  function hexA(hex: string, a: number): string {
    const v = parseInt(hex.slice(1), 16);
    return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
  }

  function resize(): void {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    layer.width = Math.round((w + PAD * 2) * dpr);
    layer.height = Math.round((h + PAD * 2) * dpr);
    paintStatic();
    const count = Math.round(140 + (w * h) / 9000);
    twinklers = Array.from({ length: count }, () => {
      const inBand = Math.random() < 0.3;
      const [x, y] = inBand ? bandPoint() : [Math.random() * w, Math.random() * h];
      return {
        x,
        y,
        r: 0.6 + Math.pow(Math.random(), 2) * 1.5,
        a: 0.45 + Math.random() * 0.55,
        speed: 0.6 + Math.random() * 2.2,
        phase: Math.random() * Math.PI * 2,
        color: starColor(),
        depth: 0.4 + Math.random() * 0.6,
      };
    });
    draw(performance.now());
  }

  function draw(now: number): void {
    const t = now / 1000;
    px += (tx - px) * 0.04;
    py += (ty - py) * 0.04;
    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    ctx!.drawImage(layer, Math.round((-PAD + px * 0.5) * dpr), Math.round((-PAD + py * 0.5) * dpr));
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.globalCompositeOperation = 'lighter';
    for (const s of twinklers) {
      const tw = reducedMotion ? 0.8 : 0.55 + 0.45 * Math.sin(t * s.speed + s.phase);
      ctx!.globalAlpha = s.a * tw;
      ctx!.fillStyle = s.color;
      const x = s.x + px * s.depth;
      const y = s.y + py * s.depth;
      ctx!.beginPath();
      ctx!.arc(x, y, s.r, 0, Math.PI * 2);
      ctx!.fill();
      if (s.r > 1.5) {
        ctx!.globalAlpha = s.a * tw * 0.18;
        ctx!.beginPath();
        ctx!.arc(x, y, s.r * 3.2, 0, Math.PI * 2);
        ctx!.fill();
      }
    }
    // shooting stars
    if (!reducedMotion && now > nextMeteor) {
      nextMeteor = now + 9000 + Math.random() * 16000;
      const ang = Math.PI * (0.12 + Math.random() * 0.16);
      const sp = 900 + Math.random() * 500;
      meteors.push({ x: Math.random() * w * 0.8, y: Math.random() * h * 0.35, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0, max: 0.7 });
    }
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.life += 1 / 30;
      const k = m.life / m.max;
      if (k >= 1) {
        meteors.splice(i, 1);
        continue;
      }
      const x = m.x + m.vx * m.life;
      const y = m.y + m.vy * m.life;
      const g = ctx!.createLinearGradient(x, y, x - m.vx * 0.12, y - m.vy * 0.12);
      g.addColorStop(0, `rgba(255,245,225,${0.9 * (1 - k)})`);
      g.addColorStop(1, 'rgba(255,245,225,0)');
      ctx!.globalAlpha = 1;
      ctx!.strokeStyle = g;
      ctx!.lineWidth = 1.4;
      ctx!.beginPath();
      ctx!.moveTo(x, y);
      ctx!.lineTo(x - m.vx * 0.12, y - m.vy * 0.12);
      ctx!.stroke();
    }
    ctx!.globalAlpha = 1;
    ctx!.globalCompositeOperation = 'source-over';
  }

  let raf = 0;
  let last = 0;
  function loop(now: number): void {
    raf = requestAnimationFrame(loop);
    if (now - last < 33) return;
    last = now;
    draw(now);
  }

  function onPointer(e: PointerEvent): void {
    tx = (e.clientX / Math.max(1, w) - 0.5) * -PAD;
    ty = (e.clientY / Math.max(1, h) - 0.5) * -PAD;
  }
  function onVis(): void {
    if (document.hidden) cancelAnimationFrame(raf);
    else if (!reducedMotion) raf = requestAnimationFrame(loop);
  }

  resize();
  window.addEventListener('resize', resize);
  if (!reducedMotion) {
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('visibilitychange', onVis);
    raf = requestAnimationFrame(loop);
  }

  return {
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', onVis);
    },
  };
}
