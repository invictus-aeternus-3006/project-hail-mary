/**
 * The companion: a head-and-shoulders bust made of ~46k star particles, sampled on one
 * sculpted surface and rim-lit (bright along his outline, dark inside).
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
  /** Turn his head toward an element (a bar button) with a given strength; null releases. */
  attend: (el: HTMLElement | null, strength?: number) => void;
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

const COUNTS = { surface: 54000, eye: 900 };

/* ------------------------------ the sculpture ------------------------------ */
// One smooth signed-distance surface: head (cranium + tapered jaw, brow, eye sockets, nose, chin),
// a long slender neck, and sloping shoulders blending into the chest. Stars are sampled evenly on
// the surface, each with its normal, so the shader can light the outline and leave the inside dark.
// Units: crown ≈ 1.52, chin ≈ 0.62, shoulders ≈ 0.34, the chest runs off the bottom of the frame.
const EYE_Y = 1.065;
const EYE_X = 0.145;

function rand(): number {
  return Math.random();
}

function sdEllipsoid(px: number, py: number, pz: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): number {
  const x = px - cx;
  const y = py - cy;
  const z = pz - cz;
  const k0 = Math.hypot(x / rx, y / ry, z / rz);
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 > 1e-6 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
}
function sdCapsule(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): number {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}
function sdRoundBox(px: number, py: number, pz: number, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, r: number): number {
  const qx = Math.abs(px - cx) - hx;
  const qy = Math.abs(py - cy) - hy;
  const qz = Math.abs(pz - cz) - hz;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

/** detail = false gives the smooth form used for lighting, so the face only shows in silhouette. */
function figureSdf(x: number, y: number, z: number, detail = true): number {
  // head: a tall egg, wide at the temples, tapering into the jaw and chin
  let head = smin(
    sdEllipsoid(x, y, z, 0, 1.1, -0.01, 0.355, 0.42, 0.4),
    sdEllipsoid(x, y, z, 0, 0.86, 0.05, 0.23, 0.245, 0.27),
    0.14
  );
  head = smin(head, sdEllipsoid(x, y, z, 0, 0.695, 0.215, 0.08, 0.06, 0.06), 0.05); // chin
  if (detail) {
    head = smin(head, sdEllipsoid(x, y, z, 0, 0.935, 0.375, 0.043, 0.095, 0.058), 0.035); // nose
    // shallow eye sockets
    head = smax(head, -sdEllipsoid(x, y, z, EYE_X, EYE_Y, 0.415, 0.078, 0.034, 0.045), 0.05);
    head = smax(head, -sdEllipsoid(x, y, z, -EYE_X, EYE_Y, 0.415, 0.078, 0.034, 0.045), 0.05);
  }

  const neck = sdCapsule(x, y, z, 0, 0.3, -0.035, 0, 0.84, -0.02, 0.132);
  const shoulders = sdCapsule(x, y, z, -0.7, 0.11, -0.03, 0.7, 0.11, -0.03, 0.25);
  // torso as wide as the shoulders, so the sides drop straight down (no inward taper)
  const chest = sdRoundBox(x, y, z, 0, -0.66, -0.02, 0.62, 0.72, 0.19, 0.2);
  // upper arms hang from the shoulders and splay outward as they go down
  const armR = sdCapsule(x, y, z, 0.78, 0.02, -0.04, 1.02, -1.4, -0.04, 0.2);
  const armL = sdCapsule(x, y, z, -0.78, 0.02, -0.04, -1.02, -1.4, -0.04, 0.2);
  const pecs = sdEllipsoid(x, y, z, 0, -0.08, 0.06, 0.62, 0.34, 0.25);
  const body = smin(smin(smin(shoulders, chest, 0.1), pecs, 0.2), Math.min(armR, armL), 0.12);
  return smin(smin(head, neck, 0.09), body, 0.3);
}

function sdfNormal(x: number, y: number, z: number, out: THREE.Vector3, detail = true): THREE.Vector3 {
  const e = 0.0015;
  return out
    .set(
      figureSdf(x + e, y, z, detail) - figureSdf(x - e, y, z, detail),
      figureSdf(x, y + e, z, detail) - figureSdf(x, y - e, z, detail),
      figureSdf(x, y, z + e, detail) - figureSdf(x, y, z - e, detail)
    )
    .normalize();
}

/** Pull a point onto the surface (a few Newton steps along the gradient). */
function project(p: THREE.Vector3, n: THREE.Vector3): void {
  for (let k = 0; k < 6; k++) {
    const d = figureSdf(p.x, p.y, p.z);
    sdfNormal(p.x, p.y, p.z, n);
    p.addScaledVector(n, -d);
    if (Math.abs(d) < 1e-4) break;
  }
}

/** Even surface sampling: uniform points in a thin shell around the surface, then snapped onto it. */
function surfacePoint(p: THREE.Vector3, n: THREE.Vector3): void {
  const shell = 0.03;
  for (;;) {
    p.set(-1.3 + rand() * 2.6, -1.1 + rand() * 2.67, -0.46 + rand() * 0.98);
    if (Math.abs(figureSdf(p.x, p.y, p.z)) > shell) continue;
    project(p, n);
    sdfNormal(p.x, p.y, p.z, n, false); // light by the smooth form
    return;
  }
}

/** Eye slit points, sitting just in front of the sockets. */
function eyePoint(p: THREE.Vector3, side: number): void {
  const t = rand() * 2 - 1;
  // a filled almond; the shader bends it into each expression
  const half = 0.066;
  const thick = 0.024 * Math.pow(Math.max(0, 1 - t * t), 0.7);
  const x = EYE_X * side + t * half;
  const y = EYE_Y + (rand() * 2 - 1) * thick + 0.004 * (1 - t * t);
  // march in from the front until we touch the face
  let z = 0.6;
  for (let k = 0; k < 60 && figureSdf(x, y, z) > 0.002; k++) z -= Math.max(0.002, figureSdf(x, y, z));
  p.set(x, y, z + 0.018);
}

/* ------------------------------ shaders ------------------------------ */
const VERT = /* glsl */ `
uniform float uTime;
uniform float uBurst;
uniform vec3  uOrigin;
uniform vec2  uHead;      // yaw, pitch
uniform float uWake;      // 0 asleep .. 1 awake
uniform float uEyes;      // 0 shut .. 1 open
uniform float uSmile;     // 0 .. 1: lower lids rise into a smiling crescent
uniform float uTilt;      // -1 soft/drooping .. 1 keen (outer corners up)
uniform vec2  uGaze;      // where the glowing iris sits inside each eye
uniform float uPupil;     // iris size
uniform float uScatter;
uniform float uGather;
uniform float uCamY;      // camera height and distance, to project a point onto his silhouette
uniform float uCamZ;    // 0..1: he pulls together into one bright star (before re-forming)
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

// 1 inside his outline (head, neck, shoulders, arms), as seen from the camera, softly edged
float silhouette(vec2 q){
  float head = 1.0 - smoothstep(0.9, 1.05, length(vec2(q.x / 0.37, (q.y - 1.1) / 0.45)));
  float jaw = 1.0 - smoothstep(0.9, 1.05, length(vec2(q.x / 0.25, (q.y - 0.86) / 0.27)));
  float neck = (1.0 - smoothstep(0.13, 0.17, abs(q.x))) * step(0.25, q.y) * (1.0 - step(0.95, q.y));
  float ax = abs(q.x);
  float sx = max(0.0, ax - 0.7);
  float top = 0.11 + sqrt(max(0.0, 0.0625 - sx * sx)) - step(0.95, ax) * 1.0;
  float half_w = 0.95 + max(0.0, 0.11 - q.y) * 0.17;
  float body = (1.0 - smoothstep(top - 0.03, top + 0.02, q.y)) * (1.0 - smoothstep(half_w - 0.03, half_w + 0.02, ax));
  return clamp(max(max(head, jaw), max(neck, body)), 0.0, 1.0);
}

vec3 hash3(vec4 r){ return normalize(vec3(r.x-0.5, r.y-0.5, r.z-0.5) + 1e-4); }

void main(){
  vec3 p = position;
  float isEye = step(2.5, aPart);

  // eyes open/close: squash vertically around the eye line
  if (isEye > 0.5) {
    float side = sign(position.x);
    vec2 ec = vec2(side * ${EYE_X.toFixed(3)}, ${EYE_Y.toFixed(3)});
    vec2 l = position.xy - ec;
    float u = clamp(l.x / 0.066, -1.0, 1.0);
    float ly = l.y * max(0.05, uEyes) * (1.0 - 0.6 * uSmile);
    ly += uSmile * 0.013 * (1.0 - u * u) * min(1.0, uEyes * 2.0);   // happy crescent
    ly += uTilt * side * u * 0.009 * min(1.0, uEyes * 2.0);         // corners up or down
    p.xy = ec + vec2(l.x, ly);
  }

  // head (and the top of the neck) turns around a pivot at the base of the skull
  float hw = smoothstep(0.46, 0.8, position.y) * (1.0 - step(0.5, abs(position.x)));
  vec3 pivot = vec3(0.0, 0.66, 0.0);
  mat3 headRot = rotY(uHead.x * hw) * rotX(uHead.y * hw);
  p = pivot + headRot * (p - pivot);
  vec3 nrm = headRot * normal;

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
      float level = mix(-0.3, 1.55, uProgress);
      float filled = 1.0 - step(level, position.y);
      float edge = exp(-abs(position.y - level) * 16.0);
      glow += amt * (filled * 0.6 - (1.0 - filled) * 0.45 + edge * (1.3 + 0.5 * sin(uTime * 6.0 + aRand.x * 20.0)));
      float spark = recruit * step(0.9, aRand.w);
      float cy = fract(uTime * 0.35 + aRand.y);
      p = mix(p, vec3(p.x * 0.85, level + cy * 0.75, p.z * 0.6), spark * amt);
      glow += spark * amt * (1.2 - cy);
    } else {
      // SYSTEMS: a scan line sweeps him; whatever it touches snaps to a grid
      float scanY = mix(-0.3, 1.7, fract(uTime * 0.32));
      float near = exp(-abs(p.y - scanY) * 12.0);
      vec3 g = floor(p / 0.065 + 0.5) * 0.065;
      p = mix(p, g, near * amt * (1.0 - isEye));
      glow += amt * near * 1.5;
    }
  }

  // click: scatter to dust, then re-form
  vec3 dir = hash3(aRand);
  p += dir * uScatter * (0.9 + aRand.w * 2.4) + vec3(0.0, uScatter * 0.25, 0.0);

  // entrance: one bright star splits into gold dust that flies out past the edges of the
  // screen, then the dust sweeps back in and settles into him
  float delay = aRand.x * 0.12;
  float t = clamp((uBurst - delay) / 0.88, 0.0, 1.0);
  // outward across the screen and slightly away from you, so the dust stays fine
  // (direction is independent of launch delay, so the star bursts evenly all round)
  float ang = fract(aRand.y * 7.31 + aRand.z * 3.17) * 6.2832;
  vec3 fly = normalize(vec3(cos(ang), sin(ang) * 0.8, -0.25 * aRand.z));
  vec3 far = uOrigin + fly * (4.2 + aRand.w * 3.0);           // well beyond the frame
  float o = clamp(t / 0.32, 0.0, 1.0);
  o = 1.0 - (1.0 - o) * (1.0 - o) * (1.0 - o);                 // shoot out fast, slow at the edge
  float bk = clamp((t - 0.33 - aRand.y * 0.1) / 0.57, 0.0, 1.0);
  float e = bk * bk * (3.0 - 2.0 * bk);                         // ease back home
  vec3 curl = vec3(-fly.y, fly.x, 0.0) * sin(e * 3.1416) * (0.5 + aRand.z * 0.6);
  vec3 burstPos = (bk <= 0.0) ? mix(uOrigin, far, o) : mix(far, p, e) + curl;
  p = mix(burstPos, p, step(0.999, uBurst));
  float gth = uGather * uGather * (3.0 - 2.0 * uGather);
  p = mix(p, uOrigin, gth);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;

  float sz = uSize * (0.6 + aRand.y * 0.8);
  if (isEye > 0.5) sz *= 1.45;
  float inFlight = (1.0 - e) * step(0.001, t);
  sz *= 1.0 + inFlight * 0.15;
  gl_PointSize = sz * uPR * (10.0 / -mv.z);

  // the chest runs off into darkness below the frame
  float chestFade = mix(smoothstep(-0.95, -0.3, position.y), 1.0, recruit * amt * step(0.5, uMode) * (1.0 - step(4.5, uMode)));
  // rim light: stars on the outline (surface edge-on to you) burn; the ones facing you barely show
  vec3 nV = normalize(normalMatrix * nrm);
  float rim = 1.0 - abs(nV.z);
  float shell = mix(0.2, 1.15, pow(rim, 1.8));
  shell = mix(shell, 1.0, clamp(max(inFlight, recruit * amt * step(0.5, uMode)), 0.0, 1.0));
  // the eyes' light spills onto the brow and cheeks
  vec2 eL = position.xy - vec2(-${EYE_X.toFixed(3)}, ${EYE_Y.toFixed(3)});
  vec2 eR = position.xy - vec2(${EYE_X.toFixed(3)}, ${EYE_Y.toFixed(3)});
  float spill = (exp(-dot(eL, eL * vec2(1.0, 2.2)) / 0.006) + exp(-dot(eR, eR * vec2(1.0, 2.2)) / 0.006)) * step(0.2, position.z) * uEyes;
  float bright = mix(0.55, 1.0, uWake) + uSpeak * 0.35;
  // a soft glowing iris that looks where he is looking
  vec2 ic = vec2(sign(position.x) * ${EYE_X.toFixed(3)}, ${EYE_Y.toFixed(3)}) + uGaze;
  vec2 id = (position.xy - ic) * vec2(1.0, 1.5);
  float iris = exp(-dot(id, id) / (0.00032 * uPupil * uPupil));
  float eyeA = min(1.0, uEyes) * ((0.26 + 0.2 * uWake) + iris * (0.3 + 0.6 * uWake));
  float a = (aPart > 2.5) ? eyeA : bright * chestFade * shell + spill * 0.45;
  // performing stars that swing behind him are blocked by his body
  float occ = 0.0;
  if (p.z < -0.03) {
    float sc = uCamZ / (uCamZ - p.z);
    occ = silhouette(vec2(p.x * sc, uCamY + (p.y - uCamY) * sc));
  }
  a *= 1.0 - occ * clamp(recruit * amt * 1.5, 0.0, 1.0);
  a *= (1.0 - drifter * cyc);
  a *= mix(1.0, 0.55, uScatter);
  a *= step(0.0001, t);                        // not yet launched → invisible
  a *= 1.0 - smoothstep(0.8, 1.0, uGather);    // the star takes over as he condenses
  a *= 1.0 + inFlight * 0.5;                   // travelling dust glows a little
  if (aPart < 2.5) a *= max(0.0, 1.0 + glow);
  vAlpha = a;
  vHeat = isEye > 0.5 ? 0.35 + iris * 0.65 : aRand.z * 0.35 + rim * 0.45 + spill * 0.8 + inFlight * 0.1 + clamp(glow * 0.35, 0.0, 0.5);
}
`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying float vHeat;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.18, d);
  vec3 warm = vec3(1.0, 0.78, 0.5);
  vec3 hot  = vec3(1.0, 0.96, 0.9);
  vec3 col = mix(warm, hot, vHeat);
  gl_FragColor = vec4(col * a * vAlpha, a * vAlpha);
}
`;

/* ------------------------------ controller ------------------------------ */
export function createStarFigure(
  host: HTMLElement,
  opts: {
    reducedMotion: boolean;
    origin: [number, number];
    /** The part of the screen that is his; the pointer is only followed inside it. */
    area?: () => { left: number; right: number; top: number; bottom: number };
  }
): FigureController {
  const areaOf = () => opts.area?.() ?? { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return {
      supported: false,
      burst: () => {},
      setState: () => {},
      getState: () => 'idle',
      attend: () => {},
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
  const total = COUNTS.surface + COUNTS.eye;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const rnd = new Float32Array(total * 4);
  const part = new Float32Array(total);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  let i = 0;
  const push = (k: number) => {
    pos.set([v.x, v.y, v.z], i * 3);
    nor.set([n.x, n.y, n.z], i * 3);
    rnd.set([rand(), rand(), rand(), rand()], i * 4);
    part[i] = k;
    i++;
  };
  for (let c = 0; c < COUNTS.surface; c++) {
    surfacePoint(v, n);
    // 0 torso, 1 neck, 2 head (head stars arrive a touch later in the burst)
    push(v.y > 0.66 && Math.abs(v.x) < 0.45 ? 2 : v.y > 0.4 && Math.abs(v.x) < 0.3 ? 1 : 0);
  }
  for (let c = 0; c < COUNTS.eye; c++) {
    eyePoint(v, c % 2 ? 1 : -1);
    n.set(0, 0, 1);
    push(3);
  }
  // eyes never drift
  for (let c = total - COUNTS.eye; c < total; c++) rnd[c * 4 + 3] = 0.5 + rand() * 0.5;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
  geo.setAttribute('aPart', new THREE.BufferAttribute(part, 1));

  const uniforms = {
    uTime: { value: 0 },
    uBurst: { value: reduced ? 1 : 0 },
    uOrigin: { value: new THREE.Vector3(0, 3, -8) },
    uHead: { value: new THREE.Vector2(0, 0.14) },
    uWake: { value: 0 },
    uEyes: { value: 0 },
    uSmile: { value: 0 },
    uTilt: { value: 0 },
    uGaze: { value: new THREE.Vector2(0, 0) },
    uPupil: { value: 1 },
    uScatter: { value: 0 },
    uGather: { value: 0 },
    uCamY: { value: 0.9 },
    uCamZ: { value: 4 },
    uSpeak: { value: 0 },
    uMode: { value: 0 },
    uModeAmt: { value: 0 },
    uProgress: { value: 0 },
    uSize: { value: 1.15 },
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
  const LOOK_Y = 0.86;
  let figScreen = { x: 0, y: 0, r: 200 };
  function resize(): void {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // crown near the top, cropped at the chest (y ≈ -0.3 at the bottom edge), shoulders in view
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distH = 2.5 / (2 * tanH); // headroom above him for what he says
    const distW = 2.55 / (2 * tanH * camera.aspect);
    const dist = Math.max(distH, distW);
    camera.position.set(0, LOOK_Y + 0.04, dist);
    camera.lookAt(0, LOOK_Y, 0);
    camera.updateProjectionMatrix();
    uniforms.uPR.value = renderer.getPixelRatio() * (h / 820);

    // where the entrance starts: one bright star at that screen point, just in front of him
    const ndc = new THREE.Vector3(opts.origin[0], opts.origin[1], 0.5).unproject(camera);
    const dir = ndc.sub(camera.position).normalize();
    const t = (0.2 - camera.position.z) / dir.z;
    uniforms.uOrigin.value.copy(camera.position).addScaledVector(dir, t);
    uniforms.uCamY.value = camera.position.y;
    uniforms.uCamZ.value = camera.position.z;

    measure();
  }
  // screen-space centre/size of the head+shoulders; re-measured each frame because the stage
  // is moved and scaled by CSS when a screen opens beside him
  function measure(): void {
    const rect = host.getBoundingClientRect();
    const c = new THREE.Vector3(0, 0.8, 0).project(camera);
    const top = new THREE.Vector3(0, 1.52, 0).project(camera);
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
  let attendEl: HTMLElement | null = null;
  let attendGain = 1;
  let attendUntil = 0;
  const ATTEND_MS = 2600;
  // how he reacts to the topic animation he is performing (computed each frame)
  const react = { active: false, tx: 0, ty: 0.1, gx: 0, gy: 0, open: 0.85, smile: 0, tilt: 0, pupil: 1 };
  function topicReaction(mode: number, t: number): void {
    react.active = mode !== 0;
    react.tx = 0;
    react.ty = 0.04;
    react.gx = 0;
    react.gy = 0;
    react.open = 0.9;
    react.smile = 0;
    react.tilt = 0;
    react.pupil = 1;
    if (mode === 1) {
      // TODAY: eyes roll up and follow the clock hand sweeping round behind his head
      const a = ((t / 12) % 1) * Math.PI * 2;
      react.ty = -0.08;
      react.gx = Math.sin(a) * 0.026;
      react.gy = 0.008 + Math.cos(a) * 0.007;
      react.open = 1.0;
      react.tilt = 0.2;
      react.pupil = 1.15;
    } else if (mode === 2) {
      // PLAN: head and eyes follow today's clump round the orbit (eyes alone while it is behind)
      const a = t * 0.22;
      const front = Math.max(0, Math.sin(a));
      react.tx = Math.cos(a) * 0.38 * front;
      react.gx = Math.cos(a) * 0.028;
      react.gy = -0.004;
      react.open = 1.0;
      react.smile = 0.15;
      react.pupil = 1.2;
    } else if (mode === 3) {
      // FILES: tracks the pages drifting past, curious
      const ph = (t * 0.12) % 1;
      const x = -2.4 + ph * 4.8;
      react.tx = THREE.MathUtils.clamp(x / 2.4, -1, 1) * 0.42;
      react.gx = THREE.MathUtils.clamp(x / 2.4, -1, 1) * 0.026;
      react.open = 0.95;
      react.tilt = 0.25;
      react.pupil = 1.12;
    } else if (mode === 4) {
      // MUSIC: eyes ease shut into a content smile, head sways with the beat
      const beat = Math.pow(Math.max(0, Math.sin(t * Math.PI * 1.6)), 10);
      react.tx = Math.sin(t * Math.PI * 0.8) * 0.09;
      react.ty = 0.05 + beat * 0.05;
      react.open = 0.42;
      react.smile = 0.75;
      react.tilt = -0.1;
    } else if (mode === 5) {
      // PROGRESS: watches the light rise through him, prouder the fuller it is
      const level = -0.3 + 1.85 * uniforms.uProgress.value;
      react.ty = 0.16;
      react.gy = THREE.MathUtils.clamp((level - 1.06) * 0.012, -0.012, 0.006);
      react.open = 0.9;
      react.smile = 0.2 + 0.5 * uniforms.uProgress.value;
    } else if (mode === 6) {
      // SYSTEMS: narrowed, focused eyes track the scan line up his body
      const scanY = -0.3 + 2.0 * ((t * 0.32) % 1);
      react.gy = THREE.MathUtils.clamp((scanY - 1.06) * 0.012, -0.012, 0.008);
      react.open = 0.62;
      react.tilt = 0.4;
      react.pupil = 0.8;
    }
  }
  const inArea = (x: number, y: number) => {
    const a = areaOf();
    return x >= a.left && x <= a.right && y >= a.top && y <= a.bottom;
  };
  let near = false;
  let held = false;
  let awake = false;
  let lastNear = 0;
  let eyeVel = 0;
  let speak = 0;
  let scatterT = -1;
  let gatherStart = -1;
  const GATHER_MS = 650;
  const REBIRTH_MS = 860; // matches the entrance: the star splits here
  let burstStart = reduced ? -1 : Number.POSITIVE_INFINITY;
  let blinkUntil = 0;
  let wantMode = 0;
  let curMode = 0;
  let nextBlink = 0;
  let nextSaccade = 0;
  const saccade = new THREE.Vector2();
  const head = { x: 0, y: 0.14 };

  function onPointer(e: PointerEvent): void {
    pointer = { x: e.clientX, y: e.clientY, seen: true };
    const dx = e.clientX - figScreen.x;
    const dy = (e.clientY - figScreen.y) * 0.8;
    near = inArea(e.clientX, e.clientY) && Math.hypot(dx, dy) < figScreen.r;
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
      if (reduced) {
        scatter();
      } else {
        if (gatherStart >= 0 || uniforms.uBurst.value < 1) return; // already re-forming
        gatherStart = performance.now(); // condense, then the entrance plays again
      }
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
      eyeVel = 0; // open slowly, no pop
      nextBlink = performance.now() + 4000 + Math.random() * 4000;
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
      const b = burstStart < 0 ? 1 : Math.min(1, (now - burstStart) / 4200);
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
    topicReaction(uniforms.uModeAmt.value > 0.3 ? curMode : 0, uniforms.uTime.value);
    // expression: how open, smiling, tilted, and how big the iris is, by what he is doing
    let eyeTarget = awake ? 0.82 : 0;
    let smileT = 0;
    let tiltT = 0;
    let pupilT = 1;
    if (state === 'speaking' || state === 'briefing') {
      eyeTarget = awake ? 0.78 : 0;
      smileT = 0.55;
      tiltT = 0.1;
    } else if (state === 'listening') {
      eyeTarget = 1.0;
      tiltT = 0.35;
      pupilT = 1.3;
    } else if (state === 'moving' || state === 'transform') {
      eyeTarget = awake ? 0.9 : 0;
      smileT = 0.2;
      pupilT = 1.1;
    } else if (attendEl && now >= attendUntil && react.active) {
      eyeTarget = react.open; // reacting to the animation
      smileT = react.smile;
      tiltT = react.tilt;
      pupilT = react.pupil;
    } else if (attendEl) {
      eyeTarget = 0.95; // curious about the button
      tiltT = 0.2;
      pupilT = 1.18;
    } else if (awake && now - lastNear > 9000) {
      eyeTarget = 0.6; // drowsy while nothing happens
      tiltT = -0.35;
      pupilT = 0.9;
    }
    if (awake && !reduced) {
      if (now > nextBlink) {
        blinkUntil = now + 230;
        // now and then a double blink
        nextBlink = Math.random() < 0.2 ? now + 420 : now + 3800 + Math.random() * 5200;
      }
      if (now < blinkUntil) eyeTarget = 0;
    }
    const ek = Math.min(1, dt * 4);
    uniforms.uSmile.value += (smileT - uniforms.uSmile.value) * ek;
    uniforms.uTilt.value += (tiltT - uniforms.uTilt.value) * ek;
    uniforms.uPupil.value += (pupilT - uniforms.uPupil.value) * ek;
    const k = 38;
    const damp = 12.4; // critically damped: eases open and shut, no bounce
    eyeVel += ((eyeTarget - uniforms.uEyes.value) * k - eyeVel * damp) * dt;
    uniforms.uEyes.value = Math.max(0, Math.min(1.35, uniforms.uEyes.value + eyeVel * dt));

    // head: follow pointer when awake, bow when asleep
    let tx = 0;
    let ty = 0.16;
    measure();
    const area = areaOf();
    const halfW = Math.max(120, (area.right - area.left) * 0.5);
    const halfH = Math.max(120, (area.bottom - area.top) * 0.5);
    const eyeLine = figScreen.y - figScreen.r * 0.45;
    const watching = !!attendEl && now >= attendUntil && react.active;
    if (awake && watching) {
      // the button's animation has started: he watches it
      tx = react.tx;
      ty = react.ty;
    } else if (awake && attendEl && attendEl.isConnected && now < attendUntil) {
      // a hovered button: he looks at the cursor on it for a few seconds
      const b = attendEl.getBoundingClientRect();
      const bx = pointer.seen ? pointer.x : b.left + b.width / 2;
      const by = pointer.seen ? pointer.y : b.top + b.height / 2;
      tx = THREE.MathUtils.clamp(((bx - figScreen.x) / halfW) * attendGain, -1, 1) * 0.55;
      ty = THREE.MathUtils.clamp((by - eyeLine) / halfH, -1, 1) * 0.3;
    } else if (awake && pointer.seen) {
      // each side of him maps to his full turn: on the home screen that is half the screen each
      // way; with a screen open beside him, he follows the cursor right across it
      const dxp = pointer.x - figScreen.x;
      const span = Math.max(120, dxp >= 0 ? window.innerWidth - figScreen.x : figScreen.x);
      tx = THREE.MathUtils.clamp(dxp / span, -1, 1) * 0.5;
      ty = THREE.MathUtils.clamp((pointer.y - eyeLine) / Math.max(halfH, window.innerHeight * 0.5), -1, 1) * 0.26;
    }
    if (awake && state === 'listening') ty -= 0.08;
    if (reduced) {
      head.x = tx;
      head.y = ty;
    } else {
      head.x += (tx - head.x) * Math.min(1, dt * (awake ? 4 : 1.2));
      head.y += (ty - head.y) * Math.min(1, dt * (awake ? 4 : 1.2));
    }
    uniforms.uHead.value.set(head.x, head.y);
    if (now > nextSaccade) {
      saccade.set((Math.random() - 0.5) * 0.012, (Math.random() - 0.5) * 0.006);
      nextSaccade = now + 1400 + Math.random() * 2600;
    }
    const w = watching ? 1 : 0;
    const gx = (1 - w) * (THREE.MathUtils.clamp((tx - head.x) * 0.12 + tx * 0.035, -0.03, 0.03) + saccade.x) + w * react.gx;
    const gy = (1 - w) * (THREE.MathUtils.clamp(-(ty - 0.05) * 0.05, -0.012, 0.012) + saccade.y) + w * react.gy;
    const gk = Math.min(1, dt * 12);
    uniforms.uGaze.value.x += (gx - uniforms.uGaze.value.x) * gk;
    uniforms.uGaze.value.y += (gy - uniforms.uGaze.value.y) * gk;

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
    if (gatherStart >= 0) {
      const g = (now - gatherStart) / GATHER_MS;
      uniforms.uGather.value = Math.min(1, g);
      if (now - gatherStart >= REBIRTH_MS) {
        gatherStart = -1;
        uniforms.uGather.value = 0;
        uniforms.uBurst.value = 0;
        burstStart = now;
      }
    }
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
    attend(el, strength = 1) {
      if (el !== attendEl) attendUntil = performance.now() + ATTEND_MS;
      attendEl = el;
      attendGain = strength;
      if (el) lastNear = performance.now();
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
