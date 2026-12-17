/**
 * Cinematic black-hole intro — real-time geodesic ray tracer (WebGL).
 *
 * Every pixel traces a light ray backwards through Schwarzschild spacetime:
 * rays bend around the hole, cross a thin Keplerian accretion disc (blackbody
 * colour, Doppler beaming, gravitational redshift) and finally sample a lensed
 * star field. The hidden far side of the disc appears above and below the
 * shadow purely as a consequence of the integration.
 *
 * Sequence: darkness -> stars -> disc ignites from the inside out while the
 * camera pushes in -> settles into a slow, continuous drift.
 * Adaptive render scale keeps it smooth; 2D canvas fallback if WebGL fails.
 */

const VERTEX_SHADER = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

varying vec2 v_uv;
uniform vec2 u_res;
uniform float u_time;
uniform float u_reveal;    // 0 -> 1 : darkness to full ignition
uniform float u_approach;  // 0 -> 1 : camera push-in
uniform float u_reduced;   // 1 if reduced motion
uniform float u_bg;        // 1 when used as the dim in-app backdrop
uniform vec2 u_bgOff;      // where the hole sits in backdrop mode (x in widths, y in heights from centre)
uniform float u_ring;      // 0 -> 1 : the photon ring draws itself (first act of the entrance)
uniform float u_sweep;     // 0 -> 1 : the disc ignites in a sweep around the hole
uniform float u_plunge;    // 0 -> 1 : on entering, the camera falls toward the hole

/*
 * Schwarzschild black hole, geometric units with Rs = 1.
 * Photon paths are integrated with the exact null-geodesic acceleration
 *   a = -1.5 * h^2 * x / |x|^5     (h = |x cross v|, conserved)
 * Photon sphere r = 1.5, ISCO r = 3. The thin accretion disc lies in y = 0.
 */

const float DISC_IN = 3.0;
const float DISC_OUT = 13.5;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = m * p * 2.02 + 7.3;
    a *= 0.5;
  }
  return v;
}

// Planckian locus approximation (Kelvin -> linear RGB)
vec3 blackbody(float K) {
  float t = clamp(K, 1000.0, 40000.0) / 100.0;
  vec3 c;
  c.r = t <= 66.0 ? 1.0 : clamp(1.292936 * pow(max(t - 60.0, 1e-3), -0.1332047), 0.0, 1.0);
  c.g = t <= 66.0 ? clamp(0.3900816 * log(t) - 0.6318414, 0.0, 1.0)
                  : clamp(1.1298909 * pow(max(t - 60.0, 1e-3), -0.0755148), 0.0, 1.0);
  c.b = t >= 66.0 ? 1.0 : (t <= 19.0 ? 0.0 : clamp(0.5432068 * log(max(t - 10.0, 1e-3)) - 1.1962541, 0.0, 1.0));
  return pow(c, vec3(2.2)); // to linear
}

// Deep-sky background seen along an (already lensed) escape direction
vec3 sky(vec3 d) {
  vec3 col = vec3(0.0);
  // Star layers
  for (int L = 0; L < 3; L++) {
    float s = L == 0 ? 90.0 : (L == 1 ? 190.0 : 380.0);
    vec3 q = d * s;
    vec3 cell = floor(q);
    float h = hash13(cell);
    float thresh = L == 0 ? 0.985 : (L == 1 ? 0.975 : 0.965);
    if (h > thresh) {
      vec3 jitter = hash33(cell) * 0.6 + 0.2;
      float dist = length(fract(q) - jitter);
      float mag = pow((h - thresh) / (1.0 - thresh), 2.2);
      float core = exp(-dist * dist * (L == 0 ? 55.0 : 90.0));
      float temp = mix(3200.0, 11000.0, hash13(cell + 17.0));
      col += blackbody(temp) * core * mag * (L == 0 ? 6.0 : (L == 1 ? 2.6 : 1.2));
    }
  }
  // Faint galactic band with dust lanes (tilted plane)
  vec3 gN = normalize(vec3(0.42, 0.86, -0.28));
  float b = dot(d, gN);
  vec2 gp = vec2(atan(d.z, d.x) * 2.2, b * 9.0);
  float band = exp(-b * b * 14.0);
  float clouds = fbm(gp * 1.6);
  float dust = smoothstep(0.45, 0.75, fbm(gp * 3.1 + 4.0));
  vec3 milky = mix(vec3(0.55, 0.50, 0.46), vec3(0.75, 0.62, 0.48), clouds);
  col += milky * band * clouds * (1.0 - 0.75 * dust) * 0.055;
  // Ultra-faint unresolved background
  col += vec3(0.004, 0.005, 0.007);
  return col;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  // Backdrop mode: move the hole to the requested spot on screen
  uv -= u_bg * vec2(u_bgOff.x * u_res.x / u_res.y, u_bgOff.y);
  float motion = 1.0 - u_reduced;
  float t = u_time;

  // ---------------- Camera ----------------
  float dist = mix(mix(52.0, 23.0, u_approach), 72.0, u_bg);
  dist = mix(dist, 9.0, u_plunge * u_plunge);
  float elev = mix(0.32, 0.115, u_approach) + sin(t * 0.07) * 0.006 * motion;
  float azim = -0.55 - 0.65 * (1.0 - u_approach) + t * 0.006 * motion;
  vec3 ro = dist * vec3(cos(elev) * sin(azim), sin(elev), cos(elev) * cos(azim));
  vec3 target = vec3(0.0, 0.9, 0.0);
  vec3 fw = normalize(target - ro);
  vec3 rt = normalize(cross(fw, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(rt, fw);
  // subtle roll
  float roll = -0.045;
  vec3 rt2 = rt * cos(roll) + up * sin(roll);
  vec3 up2 = up * cos(roll) - rt * sin(roll);
  float focal = 1.55;
  vec3 rd = normalize(fw * focal + rt2 * uv.x + up2 * uv.y);

  // ---------------- Geodesic integration ----------------
  vec3 p = ro;
  vec3 v = rd;
  vec3 hv = cross(p, v);
  float h2 = dot(hv, hv);

  vec3 col = vec3(0.0);
  float trans = 1.0;
  bool captured = false;

  float minR = 1e5;
  float ignite = smoothstep(0.18, 1.0, u_reveal);
  float igniteR = mix(DISC_IN - 1.0, DISC_OUT + 2.0, ignite);
  vec3 discCol = vec3(0.0);

  for (int i = 0; i < 260; i++) {
    float r = length(p);
    minR = min(minR, r);
    float dt = clamp(0.085 * (r - 0.9), 0.025, 2.5);
    vec3 a = -1.5 * h2 * p / pow(r, 5.0);
    vec3 pn = p + v * dt + 0.5 * a * dt * dt;
    v += a * dt;

    // Volumetric haze hugging the disc plane (soft glow without a bloom pass)
    float rxz = length(pn.xz);
    float haze = exp(-abs(pn.y) * 3.0) * smoothstep(DISC_OUT + 4.0, DISC_IN, rxz) * smoothstep(1.2, DISC_IN, rxz);
    col += trans * vec3(1.0, 0.55, 0.22) * haze * dt * 0.0042 * ignite;

    // Disc crossing
    if (p.y * pn.y < 0.0) {
      float f = p.y / (p.y - pn.y);
      vec3 c = mix(p, pn, f);
      float rc = length(c.xz);
      if (rc > DISC_IN && rc < DISC_OUT) {
        // Keplerian rotation for texture (inner rings faster)
        float omega = 0.9 / pow(rc, 1.5);
        float ang = -t * omega * (0.15 + 0.85 * motion);
        mat2 R = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
        vec2 q = R * c.xz;
        float phi = atan(q.y, q.x);

        // Novikov–Thorne-like temperature profile, peak near r ~ 4
        float prof = pow(rc / DISC_IN, -0.75) * pow(max(1.0 - sqrt(DISC_IN / rc), 0.0), 0.25);
        prof /= 0.488;

        // Turbulent structure: spiral streaks + fine rings
        float streak = fbm(vec2(log(rc) * 9.0, phi * 3.0 + log(rc) * 2.5));
        float clump = fbm(q * 0.9 + 3.1);
        float rings = 0.86 + 0.14 * sin(rc * 4.5 + streak * 7.0);
        float dens = (0.2 + 1.05 * smoothstep(0.22, 0.78, streak)) * (0.6 + 0.55 * clump) * rings;
        dens *= smoothstep(DISC_IN, DISC_IN + 0.3, rc) * (1.0 - smoothstep(DISC_OUT - 7.0, DISC_OUT, rc));

        // Relativistic Doppler + gravitational redshift
        vec3 vel = normalize(vec3(-c.z, 0.0, c.x));
        float beta = clamp(sqrt(0.5 / (rc - 1.0)), 0.0, 0.7);
        float gamma = inversesqrt(1.0 - beta * beta);
        float delta = 1.0 / (gamma * (1.0 - beta * dot(vel, -normalize(v))));
        float g = delta * sqrt(1.0 - 1.0 / rc);

        float T = 4300.0 * pow(prof, 0.35) * g;
        float I = prof * pow(g, 3.0) * dens;

        float gate = 1.0 - smoothstep(igniteR - 2.5, igniteR, rc);
        // the fire races round the hole: ignition sweeps through angle, inner rings first
        float around = fract((atan(c.z, c.x) + 3.14159265) / 6.2831853 + 0.25);
        float sweepAt = u_sweep * 1.35 - (rc - DISC_IN) / (DISC_OUT - DISC_IN) * 0.35;
        gate *= smoothstep(around - 0.06, around + 0.02, sweepAt);
        float alpha = clamp(dens * prof * 0.75, 0.0, 0.9) * gate;
        vec3 e = blackbody(T) * I * 2.4 * gate;
        col += trans * e * alpha;
        trans *= 1.0 - alpha;
      }
    }

    p = pn;
    float rn = length(p);
    if (rn < 1.0) { captured = true; break; }
    if (rn > 70.0 && dot(p, v) > 0.0) break;
    if (trans < 0.01) break;
  }

  if (!captured) {
    float starsIn = smoothstep(0.0, 0.35, u_reveal);
    col += trans * sky(normalize(v)) * starsIn;
  }
  // The photon ring: light that skimmed the photon sphere, a hairline of pale gold.
  // It draws itself first, sweeping round, before the disc catches fire.
  {
    float ringAngle = fract((atan(uv.y, uv.x) + 3.14159265) / 6.2831853 + 0.75);
    float drawn = smoothstep(ringAngle - 0.16, ringAngle + 0.02, u_ring * 1.18);
    float thin = exp(-pow((minR - 1.52) * 9.0, 2.0)) + 0.35 * exp(-pow((minR - 1.6) * 3.2, 2.0));
    if (!captured) col += vec3(1.0, 0.82, 0.55) * thin * drawn * 0.9 * (1.0 - 0.55 * ignite);
  }

  // ---------------- Film response ----------------
  col *= 0.82;
  // ACES (Narkowicz)
  col = clamp((col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14), 0.0, 1.0);
  col = pow(col, vec3(1.0 / 2.2));
  // Lens vignette + darkness-to-reveal fade
  float vig = smoothstep(1.15, 0.25, length(uv * vec2(0.85, 1.0)));
  col *= mix(0.22, 1.0, vig);
  // deeper blacks: a gentle toe
  col = max(col - 0.012, 0.0) * 1.012;
  col *= smoothstep(0.0, 0.12, max(u_reveal, u_ring));
  col *= 1.0 - smoothstep(0.55, 1.0, u_plunge);
  // Backdrop: dimmer and cooler so UI text always wins
  col = mix(col, col * vec3(0.5, 0.48, 0.5), u_bg);
  // Dither / grain
  col += (hash12(gl_FragCoord.xy + fract(t) * 91.0) - 0.5) * 0.012;

  gl_FragColor = vec4(col, 1.0);
}
`;

export interface GargantuaController {
  destroy: () => void;
  setSettled: () => void;
  /** On entering: the camera falls toward the hole and the view sinks to black (~0.9 s). */
  plunge?: () => void;
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('Black-hole shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function mountGargantuaIntro(
  canvas: HTMLCanvasElement,
  reducedMotion: boolean,
  onSequenceSettled: () => void,
  options: { background?: boolean; offset?: [number, number] } = {}
): GargantuaController {
  const background = options.background === true;
  let rafId = 0;
  let destroyed = false;
  let settledNotified = false;
  const startTime = performance.now();

  // Timeline (in seconds):
  // 0.0 -> 0.5s: deep darkness
  // 0.5 -> 3.8s: accretion disc & lensed arcs emerge
  // 0.8 -> 5.2s: camera approaches Gargantua
  // 5.0s: sequence settles, UI branding & launch controls fade in
  const SETTLE_TIME_SEC = reducedMotion ? 0.1 : 5.2;

  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: true,
    powerPreference: 'high-performance',
  });

  if (!gl) {
    return mountCanvas2DFallback(canvas, reducedMotion, onSequenceSettled);
  }

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  if (!vs || !fs) {
    return mountCanvas2DFallback(canvas, reducedMotion, onSequenceSettled);
  }

  const program = gl.createProgram();
  if (!program) {
    return mountCanvas2DFallback(canvas, reducedMotion, onSequenceSettled);
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    return mountCanvas2DFallback(canvas, reducedMotion, onSequenceSettled);
  }

  gl.useProgram(program);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(program, 'u_res');
  const uTime = gl.getUniformLocation(program, 'u_time');
  const uReveal = gl.getUniformLocation(program, 'u_reveal');
  const uApproach = gl.getUniformLocation(program, 'u_approach');
  const uReduced = gl.getUniformLocation(program, 'u_reduced');
  const uBg = gl.getUniformLocation(program, 'u_bg');
  const uBgOff = gl.getUniformLocation(program, 'u_bgOff');
  const bgOff = options.offset ?? [0.42, 0.2];
  const uRing = gl.getUniformLocation(program, 'u_ring');
  const uSweep = gl.getUniformLocation(program, 'u_sweep');
  const uPlunge = gl.getUniformLocation(program, 'u_plunge');
  let plungeStart = 0;

  // Ray tracing is per-pixel expensive: render below native resolution and let
  // CSS upscale (the image is soft by nature). Scale adapts to frame time.
  let renderScale = background ? 0.8 : Math.min(window.devicePixelRatio || 1, 1.5) * 0.72;
  const maxScale = background ? 1.0 : 1.1;
  // never so low that the disc turns to steps; below this the frame rate gives instead
  const minScale = background ? 0.35 : 0.55;
  let lastDraw = 0;
  let slowFrames = 0;
  let fastFrames = 0;
  let lastFrame = 0;
  const resize = () => {
    const w = Math.max(1, Math.floor(window.innerWidth * renderScale));
    const h = Math.max(1, Math.floor(window.innerHeight * renderScale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  };

  resize();
  window.addEventListener('resize', resize);

  const renderFrame = (now: number) => {
    if (destroyed) return;
    const elapsed = (now - startTime) / 1000;
    if (background) {
      // Backdrop: ~30 fps and paused while hidden; UI stays responsive
      if (document.hidden || now - lastDraw < 33) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }
      lastDraw = now;
    }
    if (lastFrame > 0) {
      const ft = now - lastFrame;
      if (ft > 26) slowFrames++;
      else if (ft < 15) fastFrames++;
      if (slowFrames > 20 && renderScale > minScale) {
        renderScale = Math.max(minScale, renderScale * 0.85);
        slowFrames = 0;
        fastFrames = 0;
        resize();
      } else if (fastFrames > 120 && renderScale < maxScale) {
        renderScale *= 1.1;
        slowFrames = 0;
        fastFrames = 0;
        resize();
      }
    }
    lastFrame = now;

    let reveal = 1.0;
    let approach = 1.0;
    let ring = 1.0;
    let sweep = 1.0;
    const ease = (x: number) => {
      const c = Math.min(1, Math.max(0, x));
      return c * c * (3 - 2 * c);
    };

    if (!reducedMotion && !background) {
      // The entrance, in three acts:
      // 0.4-2.0s  stars, then a hairline ring of light draws itself round the dark
      // 1.6-4.6s  the disc catches fire, sweeping round the hole, inner rings first
      // 0.3-6.8s  the camera glides down and round, closing in
      ring = ease((elapsed - 0.6) / 1.6);
      reveal = ease((elapsed - 1.5) / 3.4);
      sweep = ease((elapsed - 1.6) / 3.0);
      const aT = Math.min(1, Math.max(0, (elapsed - 0.3) / 6.5));
      approach = 1 - Math.pow(1 - aT, 3);
    }
    const plunge = plungeStart ? Math.min(1, (now - plungeStart) / 900) : 0;

    if (!background && !settledNotified && elapsed >= SETTLE_TIME_SEC) {
      settledNotified = true;
      onSequenceSettled();
    }

    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, elapsed);
    gl.uniform1f(uReveal, reveal);
    gl.uniform1f(uApproach, approach);
    gl.uniform1f(uReduced, reducedMotion ? 1.0 : 0.0);
    gl.uniform1f(uBg, background ? 1.0 : 0.0);
    gl.uniform2f(uBgOff, bgOff[0], bgOff[1]);
    gl.uniform1f(uRing, ring);
    gl.uniform1f(uSweep, sweep);
    gl.uniform1f(uPlunge, plunge * plunge * (3 - 2 * plunge));

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (!reducedMotion || plungeStart) {
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  rafId = requestAnimationFrame(renderFrame);

  return {
    plunge: () => {
      if (plungeStart || reducedMotion) return;
      plungeStart = performance.now();
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(renderFrame);
    },
    setSettled: () => {
      if (!settledNotified) {
        settledNotified = true;
        onSequenceSettled();
      }
    },
    destroy: () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      gl.deleteBuffer(buf);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    },
  };
}

function mountCanvas2DFallback(
  canvas: HTMLCanvasElement,
  reducedMotion: boolean,
  onSequenceSettled: () => void
): GargantuaController {
  const ctx = canvas.getContext('2d');
  let rafId = 0;
  let destroyed = false;
  let settledNotified = false;
  const start = performance.now();

  const resize = () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener('resize', resize);

  const draw = (now: number) => {
    if (destroyed || !ctx) return;
    const t = (now - start) / 1000;
    const reveal = reducedMotion ? 1 : Math.min(1, Math.max(0, (t - 0.2) / 3.2));
    if (!settledNotified && (reducedMotion || t >= 4.2)) {
      settledNotified = true;
      onSequenceSettled();
    }

    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(w, h) * 0.18 * (0.85 + 0.15 * reveal);

    ctx.fillStyle = '#020203';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalAlpha = reveal;

    // Outer lensed glow
    const glow = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 2.5);
    glow.addColorStop(0, 'rgba(255, 224, 158, 0.9)');
    glow.addColorStop(0.25, 'rgba(232, 132, 36, 0.45)');
    glow.addColorStop(0.6, 'rgba(130, 52, 12, 0.12)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 2.5, 0, Math.PI * 2);
    ctx.fill();

    // Equatorial accretion disc
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.05);
    const discGrad = ctx.createLinearGradient(-r * 3.2, 0, r * 3.2, 0);
    discGrad.addColorStop(0, 'rgba(140, 50, 10, 0)');
    discGrad.addColorStop(0.22, 'rgba(235, 130, 35, 0.85)');
    discGrad.addColorStop(0.5, 'rgba(255, 238, 196, 0.95)');
    discGrad.addColorStop(0.78, 'rgba(220, 110, 25, 0.75)');
    discGrad.addColorStop(1, 'rgba(140, 50, 10, 0)');
    ctx.fillStyle = discGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 3.2, r * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Event horizon
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.96, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    if (!reducedMotion) {
      rafId = requestAnimationFrame(draw);
    }
  };

  rafId = requestAnimationFrame(draw);
  return {
    setSettled: () => {
      if (!settledNotified) {
        settledNotified = true;
        onSequenceSettled();
      }
    },
    destroy: () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    },
  };
}
