/**
 * ATLAS — original onboard companion unit, rendered in real-time 3D (Three.js).
 *
 * Design: a small hovering robot. White glazed-ceramic spherical body with a
 * graphite equator band and a soft cyan status belt; a hemispherical dome head
 * on a short neck; two huge glossy lens eyes with warm amber irises that track
 * the cursor, blink, squint and widen; a springy antenna with an amber bulb;
 * small graphite ear discs; a ventral thruster ring keeps it aloft.
 *
 * One WebGL renderer is shared and its canvas is re-parented between hosts
 * (dock, expanded bay, one-time introduction) so there is only ever one GPU context.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type CompanionState = 'idle' | 'moving' | 'briefing' | 'speaking' | 'listening' | 'transform';
export type CompanionMode = 'dock' | 'bay' | 'intro';

/** Clickable parts, passed to onModuleClick. */
export const PART = { BODY: 0, HEAD: 1, EYES: 2, ANTENNA: 3 } as const;

export interface CompanionController {
  readonly supported: boolean;
  attach: (host: HTMLElement, mode: CompanionMode) => void;
  setState: (state: CompanionState, durationMs?: number) => void;
  getState: () => CompanionState;
  /** Push a short speech "syllable" pulse (eyes + belt light react). */
  pulse: (strength?: number) => void;
  /** Happy reaction to a tap on a part. */
  poke: (part: number) => void;
  onModuleClick: (cb: (part: number) => void) => void;
  onStateChange: (cb: (state: CompanionState) => void) => void;
  destroy: () => void;
}

const BODY_R = 0.46;
const HEAD_R = 0.44;
const HOVER = 0.36;
const BODY_Y = HOVER + BODY_R;
const NECK_H = 0.07;
const HEAD_Y = BODY_Y + BODY_R + NECK_H - 0.02;
const EYE_R = 0.135;
const AMBER = new THREE.Color('#ffb347');
const CYAN = new THREE.Color('#8fe3ff');
const THRUST = new THREE.Color('#7cc4ff');

/* ------------------------------------------------------------------ */
/* Procedural glazed-ceramic shell texture (seams, fasteners, decals)  */
/* ------------------------------------------------------------------ */
function makeCeramicTextures(kind: 'body' | 'head') {
  const W = 1024;
  const H = 512;
  const color = document.createElement('canvas');
  const rough = document.createElement('canvas');
  const bump = document.createElement('canvas');
  [color, rough, bump].forEach((c) => {
    c.width = W;
    c.height = H;
  });
  const cc = color.getContext('2d')!;
  const rc = rough.getContext('2d')!;
  const bc = bump.getContext('2d')!;
  let seed = kind === 'body' ? 11 : 29;
  const rnd = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };

  cc.fillStyle = '#f1efe9';
  cc.fillRect(0, 0, W, H);
  rc.fillStyle = '#4a4a4a';
  rc.fillRect(0, 0, W, H);
  bc.fillStyle = '#808080';
  bc.fillRect(0, 0, W, H);

  // Subtle tonal variation + micro speckle (real ceramic is never flat white)
  for (let i = 0; i < 60; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = 40 + rnd() * 160;
    const g = cc.createRadialGradient(x, y, 0, x, y, r);
    const warm = rnd() > 0.5;
    g.addColorStop(0, warm ? 'rgba(236,226,208,0.35)' : 'rgba(255,255,255,0.4)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    cc.fillStyle = g;
    cc.fillRect(0, 0, W, H);
  }
  for (let i = 0; i < 2500; i++) {
    cc.fillStyle = `rgba(120,115,105,${rnd() * 0.08})`;
    cc.fillRect(rnd() * W, rnd() * H, 1, 1);
    rc.fillStyle = `rgba(${rnd() > 0.5 ? 90 : 50},${rnd() > 0.5 ? 90 : 50},${rnd() > 0.5 ? 90 : 50},0.35)`;
    rc.fillRect(rnd() * W, rnd() * H, 2, 2);
  }

  const seamH = (y: number) => {
    cc.fillStyle = 'rgba(70,68,64,0.55)';
    cc.fillRect(0, y, W, 2);
    cc.fillStyle = 'rgba(255,255,255,0.7)';
    cc.fillRect(0, y + 2, W, 1);
    bc.fillStyle = '#2a2a2a';
    bc.fillRect(0, y - 1, W, 4);
    rc.fillStyle = '#9a9a9a';
    rc.fillRect(0, y, W, 3);
  };
  const seamV = (x: number, y0: number, y1: number) => {
    cc.fillStyle = 'rgba(70,68,64,0.5)';
    cc.fillRect(x, y0, 2, y1 - y0);
    cc.fillStyle = 'rgba(255,255,255,0.7)';
    cc.fillRect(x + 2, y0, 1, y1 - y0);
    bc.fillStyle = '#2a2a2a';
    bc.fillRect(x - 1, y0, 4, y1 - y0);
  };
  const screw = (x: number, y: number) => {
    const g = cc.createRadialGradient(x - 1, y - 1, 0, x, y, 5);
    g.addColorStop(0, '#d9d6cf');
    g.addColorStop(0.7, '#8a8780');
    g.addColorStop(1, '#55524c');
    cc.fillStyle = g;
    cc.beginPath();
    cc.arc(x, y, 4.5, 0, Math.PI * 2);
    cc.fill();
    cc.strokeStyle = 'rgba(40,38,35,0.7)';
    cc.lineWidth = 1;
    cc.beginPath();
    cc.moveTo(x - 3, y);
    cc.lineTo(x + 3, y);
    cc.stroke();
    bc.fillStyle = '#b0b0b0';
    bc.beginPath();
    bc.arc(x, y, 4.5, 0, Math.PI * 2);
    bc.fill();
  };

  if (kind === 'body') {
    // Panel seams: two latitude seams + four gore seams
    seamH(H * 0.3);
    seamH(H * 0.7);
    for (let k = 0; k < 4; k++) seamV((k / 4) * W + W / 8, H * 0.3, H * 0.7);
    for (let k = 0; k < 8; k++) {
      screw((k / 8) * W + 24, H * 0.3 + 12);
      screw((k / 8) * W + 24, H * 0.7 - 12);
    }
    // Stencils
    cc.font = '600 34px "Barlow Condensed", Arial Narrow, sans-serif';
    cc.fillStyle = 'rgba(40,42,46,0.8)';
    cc.fillText('ATLAS', W * 0.47, H * 0.42);
    cc.font = '500 16px "DM Mono", monospace';
    cc.fillStyle = 'rgba(40,42,46,0.6)';
    cc.fillText('UNIT 04 · HM-26', W * 0.47, H * 0.42 + 22);
    // Small amber caution tab
    cc.fillStyle = 'rgba(224,150,60,0.85)';
    cc.fillRect(W * 0.72, H * 0.36, 46, 10);
    // Lower hatch outline
    cc.strokeStyle = 'rgba(70,68,64,0.5)';
    cc.lineWidth = 2;
    cc.strokeRect(W * 0.2, H * 0.74, 120, 54);
    bc.strokeStyle = '#2a2a2a';
    bc.lineWidth = 3;
    bc.strokeRect(W * 0.2, H * 0.74, 120, 54);
  } else {
    // Head: one brow seam and a crown seam
    seamH(H * 0.18);
    seamH(H * 0.42);
    for (let k = 0; k < 6; k++) screw((k / 6) * W + 40, H * 0.42 + 12);
    cc.font = '500 14px "DM Mono", monospace';
    cc.fillStyle = 'rgba(40,42,46,0.55)';
    cc.fillText('OPTICS // DO NOT TOUCH (TOUCH OK)', W * 0.55, H * 0.36);
  }

  const mk = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    t.wrapS = THREE.RepeatWrapping;
    return t;
  };
  return { map: mk(color, true), roughnessMap: mk(rough, false), bumpMap: mk(bump, false) };
}

/* ------------------------------------------------------------------ */
/* Build the robot                                                     */
/* ------------------------------------------------------------------ */
interface EyeRig {
  group: THREE.Group; // oriented on the dome, +Z outward
  lid: THREE.Group; // squashes vertically to blink / squint
  iris: THREE.Group; // moves to look around
  irisMat: THREE.MeshStandardMaterial;
  side: number;
}

function buildRobot() {
  const root = new THREE.Group();
  const bot = new THREE.Group(); // hover + lean
  root.add(bot);

  const bodyTex = makeCeramicTextures('body');
  const headTex = makeCeramicTextures('head');
  const ceramic = (tex: ReturnType<typeof makeCeramicTextures>) =>
    new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: tex.map,
      roughnessMap: tex.roughnessMap,
      bumpMap: tex.bumpMap,
      bumpScale: 1.2,
      roughness: 0.42,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      sheen: 0.25,
      sheenColor: new THREE.Color('#fff6ea'),
      emissive: CYAN.clone(),
      emissiveIntensity: 0,
    });
  const graphite = new THREE.MeshPhysicalMaterial({ color: '#25282d', metalness: 0.75, roughness: 0.35, clearcoat: 0.6 });
  const darkGloss = new THREE.MeshPhysicalMaterial({ color: '#07090c', metalness: 0.2, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02 });

  /* ---- Body ---- */
  const bodySpin = new THREE.Group(); // rotates around Y for the "spin" reaction
  bodySpin.position.y = BODY_Y;
  bot.add(bodySpin);
  const bodyMat = ceramic(bodyTex);
  const body = new THREE.Mesh(new THREE.SphereGeometry(BODY_R, 96, 64), bodyMat);
  body.castShadow = true;
  body.receiveShadow = true;
  body.userData.part = PART.BODY;
  bodySpin.add(body);

  // Graphite equator band with a soft cyan status belt
  const band = new THREE.Mesh(new THREE.CylinderGeometry(BODY_R * 1.006, BODY_R * 1.006, 0.085, 96, 1, true), graphite);
  bodySpin.add(band);
  const beltMat = new THREE.MeshStandardMaterial({ color: '#031018', emissive: CYAN.clone(), emissiveIntensity: 1.4 });
  const belt = new THREE.Mesh(new THREE.TorusGeometry(BODY_R * 1.012, 0.008, 8, 128), beltMat);
  belt.rotation.x = Math.PI / 2;
  bodySpin.add(belt);
  // Vent slots on the band
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.014, 0.012), darkGloss);
    slot.position.set(Math.sin(a) * BODY_R * 1.01, 0.026, Math.cos(a) * BODY_R * 1.01);
    slot.rotation.y = a;
    bodySpin.add(slot);
  }

  // Ventral thruster ring + glow
  const thrusterMat = new THREE.MeshStandardMaterial({ color: '#000', emissive: THRUST.clone(), emissiveIntensity: 2 });
  const thruster = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.014, 12, 48), thrusterMat);
  thruster.rotation.x = Math.PI / 2;
  thruster.position.y = BODY_Y - BODY_R + 0.012;
  bot.add(thruster);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.03, 32), graphite);
  nozzle.position.y = BODY_Y - BODY_R + 0.02;
  bot.add(nozzle);
  const thrustLight = new THREE.PointLight(THRUST, 1, 1.4, 2);
  thrustLight.position.y = BODY_Y - BODY_R - 0.1;
  bot.add(thrustLight);

  const plumeCanvas = document.createElement('canvas');
  plumeCanvas.width = plumeCanvas.height = 128;
  const pc = plumeCanvas.getContext('2d')!;
  const pg = pc.createRadialGradient(64, 64, 0, 64, 64, 64);
  pg.addColorStop(0, 'rgba(200,235,255,0.9)');
  pg.addColorStop(0.35, 'rgba(110,180,255,0.35)');
  pg.addColorStop(1, 'rgba(60,120,255,0)');
  pc.fillStyle = pg;
  pc.fillRect(0, 0, 128, 128);
  const glowTex = new THREE.CanvasTexture(plumeCanvas);
  const plume = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
  );
  plume.scale.set(0.38, 0.26, 1);
  plume.position.y = BODY_Y - BODY_R - 0.08;
  bot.add(plume);

  /* ---- Neck ---- */
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, NECK_H + 0.04, 40), graphite);
  neck.position.y = BODY_Y + BODY_R + NECK_H / 2 - 0.02;
  bot.add(neck);
  const neckRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.135, 0.01, 10, 48),
    new THREE.MeshPhysicalMaterial({ color: '#9a7a48', metalness: 1, roughness: 0.3 })
  );
  neckRing.rotation.x = Math.PI / 2;
  neckRing.position.y = neck.position.y;
  bot.add(neckRing);

  /* ---- Head ---- */
  const head = new THREE.Group();
  head.position.y = HEAD_Y;
  bot.add(head);
  const headMat = ceramic(headTex);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(HEAD_R, 96, 48, 0, Math.PI * 2, 0, Math.PI / 2), headMat);
  dome.castShadow = true;
  dome.receiveShadow = true;
  dome.userData.part = PART.HEAD;
  head.add(dome);
  // Graphite under-plate with a lip
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(HEAD_R, HEAD_R * 0.86, 0.06, 96), graphite);
  plate.position.y = -0.03;
  plate.castShadow = true;
  plate.userData.part = PART.HEAD;
  head.add(plate);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(HEAD_R, 0.012, 10, 96), graphite);
  lip.rotation.x = Math.PI / 2;
  head.add(lip);

  // Ear discs
  for (const side of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(side * HEAD_R * 0.97, 0.12, 0);
    ear.rotation.z = side * -0.25;
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.04, 40), graphite);
    disc.rotation.z = Math.PI / 2;
    ear.add(disc);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 0.012, 32),
      new THREE.MeshStandardMaterial({ color: '#000', emissive: CYAN.clone(), emissiveIntensity: 0.9 })
    );
    cap.rotation.z = Math.PI / 2;
    cap.position.x = side * 0.024;
    ear.add(cap);
    head.add(ear);
  }

  // Antenna (springy)
  const antenna = new THREE.Group();
  antenna.position.set(0.12, HEAD_R * 0.93, -0.12);
  head.add(antenna);
  const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.24, 12), graphite);
  stalk.position.y = 0.12;
  antenna.add(stalk);
  const bulbMat = new THREE.MeshStandardMaterial({ color: '#2a1600', emissive: AMBER.clone(), emissiveIntensity: 2.2, roughness: 0.3 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.03, 24, 16), bulbMat);
  bulb.position.y = 0.255;
  bulb.userData.part = PART.ANTENNA;
  antenna.add(bulb);
  const antennaBase = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.02, 20), graphite);
  antenna.add(antennaBase);

  /* ---- Eyes: huge glossy lenses ---- */
  const eyes: EyeRig[] = [];
  const eyeEl = 0.24; // elevation on dome (rad)
  const eyeAz = 0.36; // azimuth either side (rad)
  for (const side of [-1, 1]) {
    const g = new THREE.Group();
    const az = side * eyeAz;
    const n = new THREE.Vector3(Math.sin(az) * Math.cos(eyeEl), Math.sin(eyeEl), Math.cos(az) * Math.cos(eyeEl));
    // Sit just proud of the dome so the shell never covers the lens
    g.position.copy(n.clone().multiplyScalar(HEAD_R + 0.014));
    g.lookAt(n.clone().multiplyScalar(5));
    head.add(g);

    // Graphite socket bezel
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(EYE_R + 0.008, 0.018, 16, 64), graphite);
    g.add(bezel);
    const socket = new THREE.Mesh(new THREE.CylinderGeometry(EYE_R + 0.012, EYE_R + 0.004, 0.06, 64), graphite);
    socket.rotation.x = Math.PI / 2;
    socket.position.z = -0.031;
    g.add(socket);

    // Lid group squashes everything visible inside the bezel
    const lid = new THREE.Group();
    g.add(lid);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(EYE_R, 64), darkGloss);
    lens.position.z = 0.004;
    lens.userData.part = PART.EYES;
    lid.add(lens);

    const iris = new THREE.Group();
    iris.position.z = 0.008;
    lid.add(iris);
    const irisMat = new THREE.MeshStandardMaterial({ color: '#1a0c00', emissive: AMBER.clone(), emissiveIntensity: 1.8 });
    const irisRing = new THREE.Mesh(new THREE.RingGeometry(EYE_R * 0.36, EYE_R * 0.62, 64), irisMat);
    iris.add(irisRing);
    // Fine iris striations
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const st = new THREE.Mesh(
        new THREE.PlaneGeometry(0.003, EYE_R * 0.22),
        new THREE.MeshBasicMaterial({ color: '#ffd9a0', transparent: true, opacity: 0.35 })
      );
      st.position.set(Math.cos(a) * EYE_R * 0.49, Math.sin(a) * EYE_R * 0.49, 0.001);
      st.rotation.z = a - Math.PI / 2;
      iris.add(st);
    }
    const pupil = new THREE.Mesh(new THREE.CircleGeometry(EYE_R * 0.34, 48), new THREE.MeshBasicMaterial({ color: '#010203' }));
    pupil.position.z = 0.002;
    iris.add(pupil);
    // Catchlights (fixed relative to the eye, the classic "cute" read)
    const glint = (x: number, y: number, r: number, o: number) => {
      const m = new THREE.Mesh(
        new THREE.CircleGeometry(r, 24),
        new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: o })
      );
      m.position.set(x, y, 0.014);
      lid.add(m);
    };
    glint(-EYE_R * 0.32, EYE_R * 0.36, EYE_R * 0.2, 0.95);
    glint(EYE_R * 0.3, -EYE_R * 0.3, EYE_R * 0.09, 0.7);

    // Glass dome over the eye for real reflections
    const glass = new THREE.Mesh(
      new THREE.SphereGeometry(EYE_R * 1.02, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.32),
      new THREE.MeshPhysicalMaterial({
        color: '#ffffff',
        metalness: 0,
        roughness: 0.02,
        transparent: true,
        opacity: 0.12,
        clearcoat: 1,
        envMapIntensity: 2.2,
        depthWrite: false,
      })
    );
    glass.rotation.x = Math.PI / 2;
    glass.position.z = -EYE_R * 0.86;
    glass.userData.part = PART.EYES;
    g.add(glass);

    eyes.push({ group: g, lid, iris, irisMat, side });
  }

  // Contact shadow + faint ground glow
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1.6, 48), new THREE.ShadowMaterial({ opacity: 0.42 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  root.add(ground);
  const glowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.5, 48),
    new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  glowDisc.rotation.x = -Math.PI / 2;
  glowDisc.position.y = 0.002;
  root.add(glowDisc);

  const pickables = [body, dome, plate, bulb, ...eyes.map((e) => e.lid.children[0] as THREE.Mesh)];

  return {
    root,
    bot,
    bodySpin,
    bodyMat,
    headMat,
    head,
    antenna,
    bulbMat,
    eyes,
    beltMat,
    thrusterMat,
    thrustLight,
    plume,
    glowDisc,
    pickables,
  };
}

/* ------------------------------------------------------------------ */
/* Controller                                                          */
/* ------------------------------------------------------------------ */
export function createCompanion(reducedMotion: boolean): CompanionController {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return {
      supported: false,
      attach: (host) => {
        host.innerHTML = '<div class="atlas-fallback">3D UNIT OFFLINE — WEBGL UNAVAILABLE</div>';
      },
      setState: () => {},
      getState: () => 'idle',
      pulse: () => {},
      poke: () => {},
      onModuleClick: () => {},
      onStateChange: () => {},
      destroy: () => {},
    };
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.className = 'atlas-canvas';

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.5;

  // Warm key (disc light), cool rim, low fill — reads well on white ceramic
  const key = new THREE.DirectionalLight('#ffe2c2', 2.0);
  key.position.set(-2.2, 3.4, 2.8);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 10;
  key.shadow.camera.left = -1.5;
  key.shadow.camera.right = 1.5;
  key.shadow.camera.top = 3;
  key.shadow.camera.bottom = -0.5;
  key.shadow.bias = -0.0006;
  key.shadow.radius = 6;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#9cc4ff', 1.8);
  rim.position.set(2.6, 2.4, -2.8);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight('#3a4250', '#120e0a', 0.7));

  const rig = buildRobot();
  scene.add(rig.root);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = false;
  controls.minDistance = 2.6;
  controls.maxDistance = 8;
  controls.minPolarAngle = Math.PI * 0.18;
  controls.maxPolarAngle = Math.PI * 0.58;
  controls.rotateSpeed = 0.7;
  controls.enabled = false;

  // State
  let state: CompanionState = 'idle';
  let stateUntil = 0;
  let mode: CompanionMode = 'dock';
  let host: HTMLElement | null = null;
  let destroyed = false;
  let rafId = 0;
  let spinStart = -1;
  let happyUntil = 0;
  let speechLevel = 0;
  const moduleClickCbs: Array<(i: number) => void> = [];
  const stateCbs: Array<(s: CompanionState) => void> = [];

  const pointer = new THREE.Vector2(0, 0);
  let pointerInside = false;
  const raycaster = new THREE.Raycaster();
  let hovered = -1;

  const setState = (s: CompanionState, durationMs = 0) => {
    if (s === 'transform') spinStart = performance.now();
    if (s !== state) {
      state = s;
      stateCbs.forEach((cb) => cb(s));
    }
    stateUntil = durationMs > 0 ? performance.now() + durationMs : 0;
  };

  const resize = () => {
    if (!host) return;
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 0.75 ? 32 : 28;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);

  const attach = (newHost: HTMLElement, newMode: CompanionMode) => {
    if (host) ro.unobserve(host);
    host = newHost;
    mode = newMode;
    newHost.appendChild(canvas);
    ro.observe(newHost);
    controls.enabled = newMode === 'bay';
    if (newMode === 'bay') {
      controls.target.set(0, 0.84, 0);
      camera.position.set(0.9, 1.22, 5.3);
    } else if (newMode === 'dock') {
      controls.target.set(0, 1.1, 0);
      camera.position.set(0.45, 1.3, 4.9);
    } else {
      controls.target.set(0, 1.1, 0);
      camera.position.set(0.7, 1.28, 4.5);
    }
    camera.lookAt(controls.target);
    controls.update();
    resize();
  };

  // Pointer interaction
  const toNdc = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
  };
  const pick = (): number => {
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(rig.pickables, false);
    return hits.length ? (hits[0].object.userData.part as number) : -1;
  };
  let downAt = { x: 0, y: 0, t: 0 };
  const onMove = (e: PointerEvent) => {
    toNdc(e);
    pointerInside = true;
    if (mode === 'bay') {
      hovered = pick();
      canvas.style.cursor = hovered >= 0 ? 'pointer' : 'grab';
    }
  };
  const onLeave = () => {
    pointerInside = false;
    hovered = -1;
  };
  const onDown = (e: PointerEvent) => {
    downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
  };
  const onUp = (e: PointerEvent) => {
    if (mode !== 'bay') return;
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    if (moved > 6 || performance.now() - downAt.t > 450) return; // a drag/orbit
    toNdc(e);
    const part = pick();
    if (part >= 0) {
      poke(part);
      moduleClickCbs.forEach((cb) => cb(part));
    }
  };
  const onDbl = () => {
    if (mode === 'bay') setState('transform', 1500);
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('dblclick', onDbl);
  // Eyes follow the cursor anywhere on the page
  const onWindowMove = (e: PointerEvent) => {
    if (pointerInside) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    pointer.x = THREE.MathUtils.clamp(((e.clientX - r.left) / r.width) * 2 - 1, -3, 3);
    pointer.y = THREE.MathUtils.clamp(-((e.clientY - r.top) / r.height) * 2 + 1, -3, 3);
  };
  window.addEventListener('pointermove', onWindowMove, { passive: true });

  let antennaKick = 0;
  const poke = (_part: number) => {
    happyUntil = performance.now() + 1100;
    antennaKick = 1;
  };

  // Animation
  const clock = new THREE.Clock();
  const damp = (cur: number, tgt: number, k: number, dt: number) => cur + (tgt - cur) * (1 - Math.exp(-k * dt));
  const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  let nextBlink = 1.5;
  let blinkT = -1;
  let open = 1;
  let squint = 0;
  let eyeScale = 1;
  let eyeTilt = 0;
  let lookX = 0;
  let lookY = 0;
  let headYaw = 0;
  let headPitch = 0;
  let headRoll = 0;
  let hover = 0;
  let lean = 0;
  let thrustLevel = 1;
  let beltLevel = 1;
  // antenna spring
  let antAngle = 0;
  let antVel = 0;
  let prevHeadYaw = 0;

  const loop = () => {
    if (destroyed) return;
    rafId = requestAnimationFrame(loop);
    if (!host || !host.isConnected || host.clientWidth === 0 || document.hidden) return;

    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const now = performance.now();
    const motion = reducedMotion ? 0.15 : 1;

    if (stateUntil > 0 && now > stateUntil) {
      stateUntil = 0;
      setState('idle');
    }
    speechLevel = damp(speechLevel, 0, 7, dt);
    const happy = now < happyUntil;

    // Base look target from pointer
    const px = THREE.MathUtils.clamp(pointer.x, -1.6, 1.6);
    const py = THREE.MathUtils.clamp(pointer.y, -1.6, 1.6);
    let tLookX = px * 0.6;
    let tLookY = py * 0.45;
    let tHeadYaw = px * 0.38;
    let tHeadPitch = -py * 0.1;
    let tHeadRoll = 0;
    let tOpen = 1;
    let tSquint = 0;
    let tScale = 1;
    let tTilt = 0;
    let tHover = Math.sin(t * 1.3) * 0.03 * motion;
    let tLean = 0;
    let tThrust = 1;
    let tBelt = 1 + Math.sin(t * 1.4) * 0.2;

    switch (state) {
      case 'listening':
        tScale = 1.12;
        tHeadRoll = 0.16;
        tBelt = 1.6 + Math.sin(t * 4) * 0.5;
        break;
      case 'speaking':
        tOpen = 0.94 + speechLevel * 0.06;
        tBelt = 1.2 + speechLevel * 2.4;
        tHeadPitch += -Math.min(speechLevel, 1) * 0.06;
        break;
      case 'briefing':
        tOpen = 0.78;
        tTilt = 0.16; // determined brow
        tHeadYaw = 0;
        tLookX = 0;
        tLookY = 0;
        tBelt = 2.2;
        break;
      case 'moving':
        tLean = 0.16;
        tThrust = 2.4;
        tLookX = 0.85;
        tHeadYaw = 0.35;
        tHover = 0.06 + Math.sin(t * 2.6) * 0.02 * motion;
        break;
      case 'transform':
        tSquint = 1;
        tThrust = 1.8;
        tBelt = 2.6;
        break;
      default:
        break;
    }
    if (happy) {
      tSquint = 1;
      tHover += Math.abs(Math.sin(((happyUntil - now) / 1100) * Math.PI * 2)) * 0.06 * motion;
      tHeadRoll = Math.sin(t * 9) * 0.08 * motion;
    }

    // Blinking (suppressed while squinting)
    if (blinkT < 0 && t > nextBlink && tSquint < 0.5) {
      blinkT = 0;
      nextBlink = t + 2 + Math.random() * 3.5;
      if (Math.random() < 0.2) nextBlink = t + 0.35; // occasional double blink
    }
    let blink = 1;
    if (blinkT >= 0) {
      blinkT += dt;
      const b = blinkT / 0.16;
      blink = b < 1 ? 1 - Math.sin(b * Math.PI) * 0.95 : 1;
      if (b >= 1) blinkT = -1;
    }

    open = damp(open, tOpen, 10, dt);
    squint = damp(squint, tSquint, 9, dt);
    eyeScale = damp(eyeScale, tScale, 8, dt);
    eyeTilt = damp(eyeTilt, tTilt, 8, dt);
    lookX = damp(lookX, tLookX, 10, dt);
    lookY = damp(lookY, tLookY, 10, dt);
    headYaw = damp(headYaw, tHeadYaw, 5, dt);
    headPitch = damp(headPitch, tHeadPitch, 5, dt);
    headRoll = damp(headRoll, tHeadRoll, 6, dt);
    hover = damp(hover, tHover, 5, dt);
    lean = damp(lean, tLean, 4, dt);
    thrustLevel = damp(thrustLevel, tThrust, 4, dt);
    beltLevel = damp(beltLevel, tBelt, 8, dt);

    rig.bot.position.y = hover;
    rig.bot.rotation.x = lean;
    rig.bot.rotation.y = mode === 'intro' ? Math.sin(t * 0.4) * 0.2 * motion : 0;

    // Spin reaction: body turns a full revolution, head follows with lag
    let spinBody = 0;
    let spinHead = 0;
    if (spinStart > 0) {
      const sp = (now - spinStart) / 1300;
      if (sp >= 1.25) spinStart = -1;
      else {
        spinBody = ease(THREE.MathUtils.clamp(sp, 0, 1)) * Math.PI * 2;
        spinHead = ease(THREE.MathUtils.clamp(sp - 0.18, 0, 1)) * Math.PI * 2;
      }
    }
    rig.bodySpin.rotation.y = spinBody + Math.sin(t * 0.3) * 0.08 * motion;
    rig.head.rotation.set(headPitch, headYaw + spinHead, headRoll);

    // Eyes
    rig.eyes.forEach((e) => {
      const openY = Math.max(0.05, open * blink * (1 - squint * 0.62));
      e.lid.scale.set(eyeScale, openY * eyeScale, 1);
      // squint lifts the eye shape upward into a happy arc
      e.lid.position.y = squint * EYE_R * 0.32;
      e.lid.rotation.z = -e.side * eyeTilt;
      e.iris.position.x = THREE.MathUtils.clamp(lookX, -1, 1) * EYE_R * 0.32;
      e.iris.position.y = THREE.MathUtils.clamp(lookY, -1, 1) * EYE_R * 0.3;
      const irisScale = state === 'listening' ? 1.12 : 1 + speechLevel * 0.06;
      e.iris.scale.setScalar(irisScale);
      e.irisMat.emissiveIntensity = 1.5 + speechLevel * 1.6 + (state === 'briefing' ? 0.5 : 0);
    });

    // Antenna spring: driven by head yaw velocity, bounces and pokes
    const yawVel = (rig.head.rotation.y - prevHeadYaw) / Math.max(dt, 1e-3);
    prevHeadYaw = rig.head.rotation.y;
    const force = -antAngle * 60 - antVel * 6 - yawVel * 0.6 + antennaKick * 18;
    antennaKick = 0;
    antVel += force * dt;
    antAngle += antVel * dt;
    rig.antenna.rotation.z = antAngle * 0.35 + Math.sin(t * 2.1) * 0.03 * motion;
    rig.antenna.rotation.x = Math.sin(t * 1.7) * 0.03 * motion;
    rig.bulbMat.emissiveIntensity = 1.6 + 0.8 * (0.5 + 0.5 * Math.sin(t * 3)) + speechLevel * 1.5;

    // Hover highlight
    const hl = mode === 'bay' && hovered >= 0 ? 0.04 : 0;
    rig.bodyMat.emissiveIntensity = damp(rig.bodyMat.emissiveIntensity, hovered === PART.BODY ? hl : 0, 10, dt);
    rig.headMat.emissiveIntensity = damp(rig.headMat.emissiveIntensity, hovered === PART.HEAD ? hl : 0, 10, dt);

    rig.beltMat.emissiveIntensity = beltLevel;
    const flicker = 1 + Math.sin(t * 37) * 0.04 + Math.sin(t * 23) * 0.03;
    rig.thrusterMat.emissiveIntensity = 1.6 * thrustLevel * flicker;
    rig.thrustLight.intensity = 0.7 * thrustLevel * flicker;
    rig.plume.scale.set(0.34 + thrustLevel * 0.06, 0.22 + thrustLevel * 0.08, 1);
    (rig.glowDisc.material as THREE.MeshBasicMaterial).opacity = 0.16 + thrustLevel * 0.07 - hover * 1.5;

    if (controls.enabled) controls.update();
    renderer.render(scene, camera);
  };
  rafId = requestAnimationFrame(loop);

  return {
    supported: true,
    attach,
    setState,
    getState: () => state,
    pulse: (strength = 1) => {
      speechLevel = Math.min(1.4, speechLevel + 0.55 * strength);
    },
    poke,
    onModuleClick: (cb) => moduleClickCbs.push(cb),
    onStateChange: (cb) => stateCbs.push(cb),
    destroy: () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('pointermove', onWindowMove);
      controls.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
