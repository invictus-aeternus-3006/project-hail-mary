/**
 * The companion: a head-and-shoulders figure made of ~26k star particles.
 *
 * - burst(): stars stream out of the black hole (a screen point) and assemble into him
 * - asleep by default: dim, slow breathing, head bowed, eyes shut, a few motes drifting off
 * - wakes when the pointer comes near (or when the app asks): brightens, eye-slits pop open,
 *   head follows the cursor, occasional blinks
 * - speaking: brightness pulses ripple through him
 * - click: he scatters into dust and re-forms
 *
 * Everything is procedural (no model files). One draw call, additive points, custom shader.
 */
import * as THREE from 'three';

export type FigureTopic = 'control' | 'calendar' | 'archive' | 'music' | 'log' | 'systems';
const TOPIC_MODE: Record<FigureTopic, number> = { control: 1, calendar: 2, archive: 3, music: 4, log: 5, systems: 6 };

export type FigureState = 'idle' | 'moving' | 'briefing' | 'speaking' | 'listening' | 'transform';

export interface FigureController {
  supported: boolean;
  burst: (delayMs?: number) => void;
  setState: (s: FigureState, ms?: number) => void;
  getState: () => FigureState;
  pulse: (strength: number) => void;
  /** Keep him awake while true (e.g. pointer over the command bar). */
  holdAwake: (on: boolean) => void;
  /** Play the animation that belongs to an app topic (null = none). */
  setTopic: (t: FigureTopic | null) => void;
  /** 0..1 completion, shown by the Progress animation. */
  setProgress: (p: number) => void;
  scatter: () => void;
  isAwake: () => boolean;
  onWakeChange: (cb: (awake: boolean) => void) => void;
  onClick: (cb: () => void) => void;
  onStateChange: (cb: (s: FigureState) => void) => void;
  destroy: () => void;
}

const COUNTS = { torso: 13500, neck: 1500, head: 9800, eye: 420 };

/* ------------------------------ shape sampling ------------------------------ */
// Units: figure spans y ≈ -0.95 (cut-off chest) to 1.55 (crown).
const HEAD_C = new THREE.Vector3(0, 1.06, 0);
const HEAD_R = new THREE.Vector3(0.37, 0.47, 0.41);
const EYE_Y = 1.03;
const EYE_X = 0.145;

function rand(): number {
  return Math.random();
}

/** Head: egg-shaped ellipsoid, a little narrower at the jaw, flatter at the back. */
function headPoint(out: THREE.Vector3): void {
  // uniform direction
  const u = rand() * 2 - 1;
  const th = rand() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  let x = s * Math.cos(th);
  const y = u;
  let z = s * Math.sin(th);
  const jaw = y < 0 ? 1 - 0.26 * Math.pow(-y, 1.4) : 1 + 0.03 * y;
  x *= jaw;
  z *= jaw * (z < 0 ? 0.94 : 1);
  out.set(HEAD_C.x + x * HEAD_R.x, HEAD_C.y + y * HEAD_R.y, HEAD_C.z + z * HEAD_R.z + 0.02);
}

function neckPoint(out: THREE.Vector3): void {
  const h = rand();
  const y = 0.42 + h * 0.34;
  const r = 0.15 + 0.05 * Math.pow(1 - h, 2.2);
  const a = rand() * Math.PI * 2;
  out.set(Math.cos(a) * r, y, Math.sin(a) * r * 0.92 - 0.02);
}

/** Half-width and depth of the torso cross-section at height y. */
function torsoProfile(y: number): [number, number] {
  // y from -0.95 (bottom) to 0.5 (base of the neck)
  const neckY = 0.5;
  const shoulderY = 0.1; // top of the shoulder cap
  if (y > shoulderY) {
    // trapezius: a concave slope from the neck out to the shoulder
    const k = (neckY - y) / (neckY - shoulderY); // 0 at neck → 1 at shoulder
    const w = 0.17 + 0.62 * Math.pow(k, 1.7);
    const d = 0.17 + 0.13 * k;
    return [w, d];
  }
  // deltoid rounds over (widest just below the cap), then the arms fall almost straight
  const k = (shoulderY - y) / (shoulderY + 0.95); // 0 at cap → 1 at bottom
  const cap = Math.sqrt(Math.max(0, 1 - Math.pow(1 - Math.min(1, k * 4.2), 2)));
  const w = 0.79 + 0.12 * cap - 0.04 * k;
  const d = 0.3 + 0.05 * cap;
  return [w, d];
}

function torsoPoint(out: THREE.Vector3): void {
  // weight heights by perimeter so density is even
  for (;;) {
    const y = -0.95 + rand() * (0.5 + 0.95);
    const [w, d] = torsoProfile(y);
    if (rand() * 2.4 > w + d) continue;
    const a = rand() * Math.PI * 2;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    // superellipse cross-section (boxy shoulders, round chest)
    const e = 2 / 2.6;
    const x = Math.sign(c) * Math.pow(Math.abs(c), e) * w;
    const z = Math.sign(sn) * Math.pow(Math.abs(sn), e) * d;
    out.set(x, y, z - 0.04);
    return;
  }
}

/** Eye slit point in local face coordinates (before head rotation). */
function eyePoint(out: THREE.Vector3, side: number): void {
  // thin almond: wide, slightly drooping at the outer corner
  const t = rand() * 2 - 1;
  const half = 0.085;
  const x = t * half;
  const thick = 0.022 * Math.sqrt(Math.max(0, 1 - t * t));
  const y = (rand() * 2 - 1) * thick - 0.012 * t * t - 0.006 * side * t;
  const ex = EYE_X * side + x;
  const ey = EYE_Y + y;
  // sit on the face surface
  const nx = (ex - HEAD_C.x) / HEAD_R.x;
  const ny = (ey - HEAD_C.y) / HEAD_R.y;
  const nz = Math.sqrt(Math.max(0.02, 1 - nx * nx - ny * ny));
  out.set(ex, ey, HEAD_C.z + nz * HEAD_R.z + 0.035);
}

/* ------------------------------ shaders ------------------------------ */
const VERT = /* glsl */ `
uniform float uTime;
uniform float uBurst;
uniform vec3  uOrigin;
uniform vec2  uHead;      // yaw, pitch
uniform float uWake;      // 0 asleep .. 1 awake
uniform float uEyes;      // 0 shut .. 1 open
uniform float uScatter;
uniform float uSpeak;
uniform float uMode;      // 0 none, 1 today, 2 plan, 3 files, 4 music, 5 progress, 6 systems
uniform float uModeAmt;   // 0..1 blend into the topic animation
uniform float uProgress;  // 0..1 completion
uniform float uSize;
uniform float uPR;

attribute vec4 aRand;
attribute float aPart;    // 0 torso, 1 neck, 2 head, 3 eye

varying float vAlpha;
varying float vHeat;

mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }

vec3 hash3(vec4 r){ return normalize(vec3(r.x-0.5, r.y-0.5, r.z-0.5) + 1e-4); }

void main(){
  vec3 p = position;
  float isEye = step(2.5, aPart);

  // eyes open/close: squash vertically around the eye line
  if (isEye > 0.5) {
    p.y = ${EYE_Y.toFixed(3)} + (p.y - ${EYE_Y.toFixed(3)}) * max(0.06, uEyes);
  }

  // head (and part of the neck) turns around a pivot at the base of the skull
  float hw = aPart > 1.5 ? 1.0 : (aPart > 0.5 ? clamp((p.y - 0.42) / 0.34, 0.0, 1.0) * 0.6 : 0.0);
  vec3 pivot = vec3(0.0, 0.66, 0.0);
  p = pivot + rotY(uHead.x * hw) * rotX(uHead.y * hw) * (p - pivot);

  // breathing (slower and deeper when asleep)
  float breath = sin(uTime * mix(0.9, 1.4, uWake));
  float body = 1.0 - step(1.5, aPart);
  p.y += breath * 0.012 * (1.0 + (1.0 - uWake)) * (0.4 + 0.6 * body);
  p.x *= 1.0 + breath * 0.006 * body;

  // living shimmer
  vec3 jit = vec3(sin(uTime*1.7 + aRand.x*40.0), sin(uTime*1.3 + aRand.y*40.0), sin(uTime*1.9 + aRand.z*40.0));
  p += jit * (0.0045 + 0.004 * uSpeak) * (1.0 - isEye);

  // speaking: a soft ripple travels up through him
  float wave = sin(p.y * 9.0 - uTime * 7.0);
  p.xz *= 1.0 + uSpeak * 0.012 * wave * (1.0 - isEye);

  // motes that drift off and fade (more visible while asleep)
  float drifter = step(aRand.w, 0.03) * (1.0 - isEye);
  float cyc = fract(uTime * 0.06 + aRand.x * 7.0);
  p += drifter * vec3((aRand.y - 0.5) * 0.7 * cyc, cyc * 1.1, (aRand.z - 0.5) * 0.4 * cyc);

  // ---------------- topic animations ----------------
  float glow = 0.0;
  float amt = uModeAmt;
  // ~30% of the body's stars leave to perform; head and eyes stay so he stays readable
  float recruit = step(0.7, aRand.w) * (1.0 - step(1.5, aPart));
  if (amt > 0.001) {
    if (uMode < 1.5) {
      // TODAY: a clock face of 60 ticks behind his head, a hand of light sweeping round
      float idx = floor(aRand.y * 60.0);
      float major = 1.0 - step(0.5, mod(idx, 5.0));
      float a = idx / 60.0 * 6.2832;
      float r = 0.84 + aRand.z * mix(0.05, 0.16, major);
      vec3 q = vec3(sin(a) * r, 1.06 + cos(a) * r, -0.5);
      p = mix(p, q, recruit * amt);
      float sweep = fract(uTime / 12.0) * 6.2832;
      float d = mod(sweep - a + 6.2832, 6.2832);
      glow += recruit * amt * (exp(-d * 2.2) * 1.8 + major * 0.3 - 0.25);
    } else if (uMode < 2.5) {
      // PLAN: fourteen day-clumps orbit him on a tilted ring; today's clump burns brightest
      float idx = floor(aRand.y * 14.0);
      float a = idx / 14.0 * 6.2832 + uTime * 0.22;
      vec3 local = (vec3(aRand.z, aRand.x, fract(aRand.y * 14.0)) - 0.5) * 0.12;
      vec3 q = vec3(cos(a) * 1.45, 0.0, sin(a) * 1.45) + local;
      q = rotX(0.3) * q;
      q.y += 0.8;
      p = mix(p, q, recruit * amt);
      glow += recruit * amt * (idx < 0.5 ? 1.6 : 0.15);
    } else if (uMode < 3.5) {
      // FILES: pages drift past him, turning, with lines of text on them
      float k = floor(aRand.y * 6.0);
      float ph = fract(uTime * 0.12 + k / 6.0);
      float u = aRand.z - 0.5;
      float v = aRand.x - 0.5;
      float line = (floor(v * 9.0) + 0.5) / 9.0;
      v = mix(v, line, step(0.3, fract(aRand.y * 6.0)));
      vec3 pg = rotY(ph * 3.7 + k) * vec3(u * 0.36, v * 0.48, 0.0);
      vec3 c = vec3(mix(-2.4, 2.4, ph), 0.78 + sin(ph * 3.1416 + k) * 0.3 + (k - 2.5) * 0.07, 0.6 + 0.25 * sin(k * 1.7));
      p = mix(p, c + pg, recruit * amt);
      glow += recruit * amt * (sin(ph * 3.1416) * 1.3 - 0.75);
    } else if (uMode < 4.5) {
      // MUSIC: he pulses on the beat; rings of light ripple out from his chest
      float beat = pow(max(0.0, sin(uTime * 3.1416 * 1.6)), 10.0);
      p.xz *= 1.0 + beat * 0.04 * amt * (1.0 - isEye);
      float k = floor(aRand.y * 3.0);
      float ph = fract(uTime * 0.4 + k / 3.0);
      float a = aRand.z * 6.2832;
      float R = 0.75 + ph * 1.9 + (aRand.x - 0.5) * 0.04;
      // sound waves: circles facing you, radiating out from behind his chest
      vec3 q = vec3(cos(a) * R, 0.45 + sin(a) * R, -0.6);
      p = mix(p, q, recruit * amt);
      glow += amt * (beat * 0.6 * (1.0 - recruit) + recruit * (0.7 - ph * 1.4));
    } else if (uMode < 5.5) {
      // PROGRESS: light fills him from the ground up to your completion level
      float level = mix(-0.95, 1.55, uProgress);
      float filled = 1.0 - step(level, position.y);
      float edge = exp(-abs(position.y - level) * 16.0);
      glow += amt * (filled * 0.6 - (1.0 - filled) * 0.45 + edge * (1.3 + 0.5 * sin(uTime * 6.0 + aRand.x * 20.0)));
      float spark = recruit * step(0.9, aRand.w);
      float cy = fract(uTime * 0.35 + aRand.y);
      p = mix(p, vec3(p.x * 0.85, level + cy * 0.75, p.z * 0.6), spark * amt);
      glow += spark * amt * (1.2 - cy);
    } else {
      // SYSTEMS: a scan line sweeps him; whatever it touches snaps to a grid
      float scanY = mix(-0.95, 1.7, fract(uTime * 0.32));
      float near = exp(-abs(p.y - scanY) * 12.0);
      vec3 g = floor(p / 0.065 + 0.5) * 0.065;
      p = mix(p, g, near * amt * (1.0 - isEye));
      glow += amt * near * 1.5;
    }
  }

  // click: scatter to dust, then re-form
  vec3 dir = hash3(aRand);
  p += dir * uScatter * (0.9 + aRand.w * 2.4) + vec3(0.0, uScatter * 0.25, 0.0);

  // burst: from the black hole, out in a swirl, then home
  float delay = aRand.x * 0.42 + (aPart > 1.5 ? 0.08 : 0.0);
  float t = clamp((uBurst - delay) / 0.58, 0.0, 1.0);
  float e = t * t * (3.0 - 2.0 * t);
  vec3 swirl = vec3(cos(aRand.y * 6.283), sin(aRand.y * 6.283) * 0.6, sin(aRand.z * 6.283)) * (1.4 + aRand.z * 2.2);
  vec3 p1 = uOrigin + swirl;
  vec3 p2 = p + dir * (0.5 + aRand.w);
  float it = 1.0 - e;
  vec3 burstPos = it*it*it*uOrigin + 3.0*it*it*e*p1 + 3.0*it*e*e*p2 + e*e*e*p;
  p = mix(burstPos, p, step(0.999, uBurst));

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;

  float sz = uSize * (0.55 + aRand.y * 1.05);
  if (isEye > 0.5) sz *= 1.8;
  float inFlight = (1.0 - e) * step(0.001, t);
  sz *= 1.0 + inFlight * 0.8;
  gl_PointSize = sz * uPR * (10.0 / -mv.z);

  // fade the chest out into darkness, like a bust in a spotlight
  float chestFade = mix(smoothstep(-0.95, -0.25, position.y), 1.0, recruit * amt * step(0.5, uMode) * (1.0 - step(4.5, uMode)));
  float bright = mix(0.55, 1.0, uWake) + uSpeak * 0.35;
  float a = (aPart > 2.5) ? uEyes * (0.6 + 0.4 * uWake) : bright * chestFade;
  a *= (1.0 - drifter * cyc);
  a *= mix(1.0, 0.55, uScatter);
  a *= step(0.0001, t);                        // not yet launched → invisible
  a *= 1.0 + inFlight * 1.6;                   // streaking stars burn brighter
  if (aPart < 2.5) a *= max(0.0, 1.0 + glow);
  vAlpha = a;
  vHeat = isEye > 0.5 ? 1.0 : aRand.z * 0.6 + inFlight * 0.6 + clamp(glow * 0.35, 0.0, 0.5);
}
`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying float vHeat;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.0, d);
  a = a * a;
  vec3 warm = vec3(1.0, 0.76, 0.46);
  vec3 hot  = vec3(1.0, 0.95, 0.86);
  vec3 col = mix(warm, hot, vHeat);
  gl_FragColor = vec4(col * a * vAlpha, a * vAlpha);
}
`;

/* ------------------------------ controller ------------------------------ */
export function createStarFigure(
  host: HTMLElement,
  opts: { reducedMotion: boolean; origin: [number, number] }
): FigureController {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return {
      supported: false,
      burst: () => {},
      setState: () => {},
      getState: () => 'idle',
      pulse: () => {},
      holdAwake: () => {},
      setTopic: () => {},
      setProgress: () => {},
      scatter: () => {},
      isAwake: () => false,
      onWakeChange: () => {},
      onClick: () => {},
      onStateChange: () => {},
      destroy: () => {},
    };
  }
  const reduced = opts.reducedMotion;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  host.appendChild(renderer.domElement);
  renderer.domElement.className = 'figure-canvas';

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

  // ---- geometry ----
  const total = COUNTS.torso + COUNTS.neck + COUNTS.head + COUNTS.eye;
  const pos = new Float32Array(total * 3);
  const rnd = new Float32Array(total * 4);
  const part = new Float32Array(total);
  const v = new THREE.Vector3();
  let i = 0;
  const push = (k: number) => {
    pos[i * 3] = v.x;
    pos[i * 3 + 1] = v.y;
    pos[i * 3 + 2] = v.z;
    rnd[i * 4] = rand();
    rnd[i * 4 + 1] = rand();
    rnd[i * 4 + 2] = rand();
    rnd[i * 4 + 3] = rand();
    part[i] = k;
    i++;
  };
  for (let n = 0; n < COUNTS.torso; n++) {
    torsoPoint(v);
    push(0);
  }
  for (let n = 0; n < COUNTS.neck; n++) {
    neckPoint(v);
    push(1);
  }
  for (let n = 0; n < COUNTS.head; n++) {
    headPoint(v);
    push(2);
  }
  for (let n = 0; n < COUNTS.eye; n++) {
    eyePoint(v, n % 2 ? 1 : -1);
    push(3);
  }
  // eyes never drift
  for (let n = total - COUNTS.eye; n < total; n++) rnd[n * 4 + 3] = 0.5 + rand() * 0.5;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
  geo.setAttribute('aPart', new THREE.BufferAttribute(part, 1));

  const uniforms = {
    uTime: { value: 0 },
    uBurst: { value: reduced ? 1 : 0 },
    uOrigin: { value: new THREE.Vector3(0, 3, -8) },
    uHead: { value: new THREE.Vector2(0, 0.14) },
    uWake: { value: 0 },
    uEyes: { value: 0 },
    uScatter: { value: 0 },
    uSpeak: { value: 0 },
    uMode: { value: 0 },
    uModeAmt: { value: 0 },
    uProgress: { value: 0 },
    uSize: { value: 2.7 },
    uPR: { value: renderer.getPixelRatio() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);

  // ---- layout ----
  const LOOK_Y = 0.36;
  let figScreen = { x: 0, y: 0, r: 200 };
  function resize(): void {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // keep ~2.5 units of height and ~2.6 units of width in view
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distH = 2.5 / (2 * tanH * 0.54); // figure ≈ 54% of the height
    const distW = 2.7 / (2 * tanH * camera.aspect * 0.92);
    const dist = Math.max(distH, distW);
    camera.position.set(0, LOOK_Y + 0.1, dist);
    camera.lookAt(0, LOOK_Y, 0);
    camera.updateProjectionMatrix();
    uniforms.uPR.value = renderer.getPixelRatio() * (h / 820);

    // where the burst starts: the black hole's screen point, pushed far back
    const ndc = new THREE.Vector3(opts.origin[0], opts.origin[1], 0.5).unproject(camera);
    const dir = ndc.sub(camera.position).normalize();
    const t = (-9 - camera.position.z) / dir.z;
    uniforms.uOrigin.value.copy(camera.position).addScaledVector(dir, t);

    // screen-space centre/size of the head+shoulders for the wake zone
    const rect = host.getBoundingClientRect();
    const c = new THREE.Vector3(0, 0.55, 0).project(camera);
    const top = new THREE.Vector3(0, 1.55, 0).project(camera);
    figScreen = {
      x: rect.left + (c.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-c.y * 0.5 + 0.5) * rect.height,
      r: Math.abs(top.y - c.y) * 0.5 * rect.height * 1.35,
    };
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  // ---- interaction state ----
  let state: FigureState = 'idle';
  let stateTimer = 0;
  const stateCbs: Array<(s: FigureState) => void> = [];
  const wakeCbs: Array<(a: boolean) => void> = [];
  const clickCbs: Array<() => void> = [];
  let pointer = { x: -1e4, y: -1e4, seen: false };
  let near = false;
  let held = false;
  let awake = false;
  let lastNear = 0;
  let eyeVel = 0;
  let speak = 0;
  let scatterT = -1;
  let burstStart = reduced ? -1 : Number.POSITIVE_INFINITY;
  let blinkUntil = 0;
  let wantMode = 0;
  let curMode = 0;
  let nextBlink = 0;
  const head = { x: 0, y: 0.14 };

  function onPointer(e: PointerEvent): void {
    pointer = { x: e.clientX, y: e.clientY, seen: true };
    const dx = e.clientX - figScreen.x;
    const dy = (e.clientY - figScreen.y) * 0.8;
    near = Math.hypot(dx, dy) < figScreen.r;
    if (near) lastNear = performance.now();
  }
  function onLeave(): void {
    near = false;
  }
  window.addEventListener('pointermove', onPointer, { passive: true });
  document.addEventListener('pointerleave', onLeave);

  function onClickCanvas(e: MouseEvent): void {
    const dx = e.clientX - figScreen.x;
    const dy = (e.clientY - figScreen.y) * 0.8;
    if (Math.hypot(dx, dy) < figScreen.r * 0.9) {
      scatter();
      clickCbs.forEach((cb) => cb());
    }
  }
  host.addEventListener('click', onClickCanvas);

  function scatter(): void {
    if (reduced) return;
    scatterT = 0;
  }

  function setAwake(a: boolean): void {
    if (a === awake) return;
    awake = a;
    if (a) {
      eyeVel = 0.12; // pop
      nextBlink = performance.now() + 2500 + Math.random() * 3000;
    }
    wakeCbs.forEach((cb) => cb(a));
  }

  // ---- loop ----
  let raf = 0;
  let last = performance.now();
  const clock0 = last;
  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    uniforms.uTime.value = reduced ? 0 : (now - clock0) / 1000;

    // burst progress
    if (Number.isFinite(burstStart)) {
      const b = burstStart < 0 ? 1 : Math.min(1, (now - burstStart) / 3400);
      uniforms.uBurst.value = b;
    }
    const formed = uniforms.uBurst.value >= 1;

    // state timers
    if (stateTimer && now > stateTimer) {
      stateTimer = 0;
      setStateInternal('idle');
    }

    // wake logic: near the figure, held by the UI, or doing something
    const busy = state !== 'idle' || wantMode !== 0;
    const want = formed && (near || held || busy || now - lastNear < 1400);
    setAwake(want);

    const wakeTarget = awake ? 1 : 0;
    uniforms.uWake.value += (wakeTarget - uniforms.uWake.value) * Math.min(1, dt * (awake ? 5 : 1.6));

    // eyes: spring toward open/shut, with blinks
    let eyeTarget = awake ? 1 : 0;
    if (awake && !reduced) {
      if (now > nextBlink) {
        blinkUntil = now + 130;
        nextBlink = now + 2600 + Math.random() * 4200;
      }
      if (now < blinkUntil) eyeTarget = 0;
      if (state === 'listening') eyeTarget = 1.25;
    }
    const k = 140;
    const damp = 14;
    eyeVel += ((eyeTarget - uniforms.uEyes.value) * k - eyeVel * damp) * dt;
    uniforms.uEyes.value = Math.max(0, Math.min(1.35, uniforms.uEyes.value + eyeVel * dt));

    // head: follow pointer when awake, bow when asleep
    let tx = 0;
    let ty = 0.16;
    if (awake && pointer.seen) {
      tx = THREE.MathUtils.clamp((pointer.x - figScreen.x) / (window.innerWidth * 0.5), -1, 1) * 0.5;
      ty = THREE.MathUtils.clamp((pointer.y - (figScreen.y - figScreen.r * 0.45)) / (window.innerHeight * 0.5), -1, 1) * 0.26;
      if (state === 'listening') ty -= 0.08;
    }
    if (reduced) {
      head.x = tx;
      head.y = ty;
    } else {
      head.x += (tx - head.x) * Math.min(1, dt * (awake ? 4 : 1.2));
      head.y += (ty - head.y) * Math.min(1, dt * (awake ? 4 : 1.2));
    }
    uniforms.uHead.value.set(head.x, head.y);

    // topic animation: fade out the old one, switch, fade in the new one
    const modeTarget = wantMode !== 0 && wantMode === curMode ? 1 : 0;
    const amtNow = uniforms.uModeAmt.value;
    uniforms.uModeAmt.value = reduced ? modeTarget : amtNow + (modeTarget - amtNow) * Math.min(1, dt * (modeTarget ? 1.8 : 3.2));
    if (wantMode !== curMode && uniforms.uModeAmt.value < 0.02) {
      curMode = wantMode;
      uniforms.uMode.value = curMode;
    }

    // speaking pulses decay
    speak *= Math.exp(-dt * 6);
    uniforms.uSpeak.value = speak;

    // scatter envelope
    if (scatterT >= 0) {
      scatterT += dt;
      const T = 1.5;
      const x = scatterT / T;
      uniforms.uScatter.value = x < 0.3 ? Math.sin((x / 0.3) * Math.PI * 0.5) : Math.max(0, 1 - Math.pow((x - 0.3) / 0.7, 0.7));
      if (x >= 1) {
        scatterT = -1;
        uniforms.uScatter.value = 0;
      }
    }

    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  function onVis(): void {
    if (document.hidden) cancelAnimationFrame(raf);
    else {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }
  document.addEventListener('visibilitychange', onVis);

  function setStateInternal(s: FigureState): void {
    if (s === state) return;
    state = s;
    if (s === 'transform' || s === 'moving') scatter();
    stateCbs.forEach((cb) => cb(s));
  }

  return {
    supported: true,
    burst(delayMs = 0) {
      if (reduced) {
        uniforms.uBurst.value = 1;
        burstStart = -1;
        return;
      }
      uniforms.uBurst.value = 0;
      burstStart = performance.now() + delayMs;
    },
    setState(s, ms) {
      // 'moving' is just a page change: a light shimmer, not a full scatter
      if (s === 'moving') {
        speak = Math.max(speak, 0.6);
        return;
      }
      setStateInternal(s);
      stateTimer = ms ? performance.now() + ms : 0;
    },
    getState: () => state,
    pulse(strength) {
      speak = Math.min(1.2, Math.max(speak, strength));
    },
    setTopic(t) {
      wantMode = t ? TOPIC_MODE[t] : 0;
    },
    setProgress(p) {
      uniforms.uProgress.value = Math.max(0, Math.min(1, p));
    },
    holdAwake(on) {
      held = on;
      if (on) lastNear = performance.now();
    },
    scatter,
    isAwake: () => awake,
    onWakeChange: (cb) => wakeCbs.push(cb),
    onClick: (cb) => clickCbs.push(cb),
    onStateChange: (cb) => stateCbs.push(cb),
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVis);
      host.removeEventListener('click', onClickCanvas);
      geo.dispose();
      mat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
