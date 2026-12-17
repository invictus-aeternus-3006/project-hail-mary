/**
 * Gargantua Cinematic Intro — WebGL2/WebGL1 Ray-Bent Accretion Disc & Event Horizon
 *
 * Implements Option C:
 *   1. Opens into deep darkness
 *   2. Accretion disc & lensed upper/lower arcs emerge around the event horizon
 *   3. Camera approaches Gargantua smoothly
 *   4. Settles into a continuously animated Gargantua background
 *   5. Reveals PROJECT HAIL MARY branding and integrated launch control
 *
 * Includes a 2D Canvas fallback if WebGL is unavailable, and respects prefers-reduced-motion.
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
uniform float u_reveal;    // 0.0 -> 1.0 (darkness to full reveal)
uniform float u_approach;  // 0.0 -> 1.0 (camera push-in)
uniform float u_reduced;   // 1.0 if reduced motion

// Hash & 2D value noise for volumetric plasma & subtle cosmic dust
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

// Compute swirling accretion plasma brightness & temperature at polar/radial coords
vec3 accretionColor(float r, float angle, float t, float doppler) {
  // Innermost stable circular orbit (ISCO) around 1.05, outer edge ~3.4
  float inner = smoothstep(0.96, 1.18, r);
  float outer = 1.0 - smoothstep(1.9, 3.6, r);
  float radial = inner * outer;

  // Keplerian differential rotation: inner orbits faster
  float speed = 0.42 / pow(max(r, 0.7), 1.35);
  float swirlAngle = angle + t * speed * (1.0 - 0.65 * u_reduced);

  // Concentric plasma rings + turbulent filaments
  float rings = 0.55 + 0.45 * sin(r * 18.0 - t * 0.6 + fbm(vec2(r * 3.5, swirlAngle * 2.0)) * 4.5);
  float filaments = fbm(vec2(r * 5.0 - t * 0.15, swirlAngle * 4.0 + r * 2.2));
  float fine = fbm(vec2(r * 11.0, swirlAngle * 8.0 - t * 0.3));

  float density = radial * (0.45 + 0.55 * rings) * (0.5 + 0.85 * filaments) * (0.7 + 0.4 * fine);

  // Hot white-gold near photon sphere, burnt orange/amber further out
  float heat = clamp((2.2 - r) * 0.75 + filaments * 0.35 + doppler * 0.25, 0.0, 1.0);
  vec3 coolAmber = vec3(0.55, 0.18, 0.03);
  vec3 warmOrange = vec3(0.95, 0.48, 0.10);
  vec3 brightGold = vec3(1.00, 0.82, 0.48);
  vec3 whiteHot = vec3(1.00, 0.96, 0.88);

  vec3 col = mix(coolAmber, warmOrange, smoothstep(0.0, 0.45, heat));
  col = mix(col, brightGold, smoothstep(0.4, 0.78, heat));
  col = mix(col, whiteHot, smoothstep(0.75, 1.0, heat));

  // Relativistic Doppler beaming (approaching side brighter)
  float beam = mix(0.72, 1.38, doppler);
  return col * density * beam;
}

void main() {
  // Normalized aspect-corrected coordinates centered on Gargantua
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);

  // Subtle camera approach & gentle settled drift
  float zoom = mix(1.48, 0.94, u_approach);
  vec2 drift = vec2(
    sin(u_time * 0.08) * 0.015,
    cos(u_time * 0.06) * 0.010
  ) * (1.0 - u_reduced);
  vec2 p = uv * zoom + drift;

  // Slight tilt of the equatorial disc for cinematic Interstellar framing
  float tilt = 0.055;
  mat2 tiltMat = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt));
  p = tiltMat * p;

  float r = length(p);
  float angle = atan(p.y, p.x);

  // Event horizon shadow radius (with gravitational lensing apparent expansion)
  float shadowR = 0.38;

  // Gravitational deflection: rays passing near shadowR bend around the black hole
  // creating the iconic upper and lower lensed Einstein-ring arcs of the back of the disc
  vec3 color = vec3(0.0);

  // 1. Deep-space background stars (subtle, sparse, bent near the shadow)
  float starMask = smoothstep(shadowR * 1.02, shadowR * 1.45, r);
  vec2 lensedUv = p * (1.0 + 0.14 / max(r * r, 0.08));
  float starCell = hash(floor(lensedUv * 180.0));
  float starBright = smoothstep(0.9965, 1.0, starCell) * starMask * 0.65;
  color += vec3(0.95, 0.92, 0.86) * starBright * u_reveal;

  // 2. Relativistic Doppler factor (left side approaching, right side receding)
  float doppler = clamp(0.5 - p.x * 0.55, 0.0, 1.0);

  // 3. Gravitationally lensed upper & lower arcs (light from behind the black hole bent over & under)
  // Upper arc is brighter & slightly thicker; lower arc is narrower (matching Interstellar's inclined view)
  float arcDist = abs(r - shadowR * 1.06);
  float upperBias = smoothstep(-0.08, 0.25, p.y);
  float lowerBias = smoothstep(0.08, -0.30, p.y);

  float upperArcWidth = mix(0.022, 0.11, upperBias);
  float lowerArcWidth = mix(0.016, 0.065, lowerBias);

  float upperArc = exp(-pow(max(r - shadowR * 1.04, 0.0) / upperArcWidth, 1.65)) * upperBias * step(shadowR * 0.985, r);
  float lowerArc = exp(-pow(max(r - shadowR * 1.03, 0.0) / lowerArcWidth, 1.75)) * lowerBias * step(shadowR * 0.985, r);

  float arcNoise = fbm(vec2(r * 14.0, angle * 3.0 - u_time * 0.35 * (1.0 - u_reduced)));
  vec3 lensedGlow = accretionColor(1.12 + (r - shadowR) * 2.8, angle + 1.57, u_time, doppler);
  color += lensedGlow * (upperArc * 1.35 + lowerArc * 0.85) * (0.65 + 0.55 * arcNoise);

  // 4. Crisp Photon Ring around the event horizon
  float photonRing = exp(-abs(r - shadowR * 1.005) * 68.0) * step(shadowR * 0.98, r);
  color += vec3(1.0, 0.90, 0.72) * photonRing * (0.85 + 0.35 * doppler) * 1.25;

  // 5. Equatorial Accretion Disc (foreground horizontal plane crossing in front of the shadow)
  // Compressed vertically due to inclination (~8 degrees)
  float discY = p.y * 7.8;
  float discR = length(vec2(p.x, discY)) / 0.42;
  float discPlane = exp(-abs(p.y) * mix(13.0, 22.0, smoothstep(0.3, 1.4, abs(p.x))));

  // Foreground occlusion: front half of disc passes IN FRONT of the black hole shadow;
  // back half is hidden behind the shadow (and instead appears as the lensed arcs above!)
  float inFrontOfShadow = smoothstep(0.04, -0.04, p.y) * smoothstep(0.0, 0.16, abs(p.y) + 0.08);
  float outsideShadow = smoothstep(shadowR * 0.98, shadowR * 1.05, r);
  float discMask = max(outsideShadow, inFrontOfShadow);

  float discAngle = atan(discY, p.x);
  vec3 eqDisc = accretionColor(discR, discAngle, u_time, doppler);
  color += eqDisc * discPlane * discMask * 1.55;

  // 6. Volumetric atmospheric bloom & soft golden halo around Gargantua
  float halo = exp(-max(r - shadowR, 0.0) * 3.2) * step(shadowR * 0.96, r);
  color += vec3(0.95, 0.52, 0.14) * halo * 0.14;

  // 7. Enforce pitch-black Event Horizon interior (except where foreground disc crosses in front)
  float horizonMask = smoothstep(shadowR * 0.97, shadowR * 1.005, r);
  float frontDiscAlpha = clamp(dot(eqDisc * discPlane * inFrontOfShadow * 1.55, vec3(0.33)), 0.0, 1.0);
  color = mix(color * frontDiscAlpha, color, horizonMask);

  // 8. Subtle cosmic dust motes drifting in deep space
  vec2 dustUv = uv * 6.0 + vec2(u_time * 0.012, -u_time * 0.008) * (1.0 - u_reduced);
  float dust = smoothstep(0.992, 1.0, hash(floor(dustUv * 24.0))) * 0.25;
  color += vec3(1.0, 0.78, 0.45) * dust * (1.0 - smoothstep(0.0, 0.8, r));

  // 9. Reveal progression (starts from darkness, builds horizon & disc smoothly)
  float revealCurve = smoothstep(0.0, 1.0, u_reveal);
  color *= revealCurve;

  // Subtle filmic tone-mapping & vignette
  color = color / (color + vec3(0.85));
  color = pow(max(color, 0.0), vec3(0.92));

  float vig = 1.0 - smoothstep(0.55, 1.35, length(uv));
  color *= mix(0.65, 1.0, vig);

  gl_FragColor = vec4(color, 1.0);
}
`;

export interface GargantuaController {
  destroy: () => void;
  setSettled: () => void;
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('Gargantua shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function mountGargantuaIntro(
  canvas: HTMLCanvasElement,
  reducedMotion: boolean,
  onSequenceSettled: () => void
): GargantuaController {
  let rafId = 0;
  let destroyed = false;
  let settledNotified = false;
  const startTime = performance.now();

  // Timeline (in seconds):
  // 0.0 -> 0.5s: deep darkness
  // 0.5 -> 3.8s: accretion disc & lensed arcs emerge
  // 0.8 -> 5.2s: camera approaches Gargantua
  // 5.0s: sequence settles, UI branding & launch controls fade in
  const SETTLE_TIME_SEC = reducedMotion ? 0.1 : 4.8;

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

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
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

    let reveal = 1.0;
    let approach = 1.0;

    if (!reducedMotion) {
      // Smooth ease-out reveal from 0.25s to 3.8s
      const rT = Math.min(1, Math.max(0, (elapsed - 0.25) / 3.55));
      reveal = rT * rT * (3 - 2 * rT);

      // Smooth camera approach from 0.6s to 5.0s
      const aT = Math.min(1, Math.max(0, (elapsed - 0.6) / 4.4));
      approach = 1 - Math.pow(1 - aT, 3);
    }

    if (!settledNotified && elapsed >= SETTLE_TIME_SEC) {
      settledNotified = true;
      onSequenceSettled();
    }

    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, elapsed);
    gl.uniform1f(uReveal, reveal);
    gl.uniform1f(uApproach, approach);
    gl.uniform1f(uReduced, reducedMotion ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (!reducedMotion) {
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  rafId = requestAnimationFrame(renderFrame);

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
