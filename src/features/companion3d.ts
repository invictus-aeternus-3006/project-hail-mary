/**
 * ATLAS — original onboard companion unit, rendered in real-time 3D (Three.js).
 *
 * Design: a hovering column of four armoured, chamfered square modules joined by
 * exposed rotary couplings. The top module carries a wrap-around optical sensor
 * band; the second module carries two hinged side fins that deploy while briefing.
 * A ventral thruster ring keeps the unit aloft above a soft contact shadow.
 *
 * One WebGL renderer is shared and its canvas is re-parented between hosts
 * (dock, expanded bay, one-time introduction) so there is only ever one GPU context.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export type CompanionState = 'idle' | 'moving' | 'briefing' | 'speaking' | 'listening' | 'transform';
export type CompanionMode = 'dock' | 'bay' | 'intro';

export interface CompanionController {
  readonly supported: boolean;
  attach: (host: HTMLElement, mode: CompanionMode) => void;
  setState: (state: CompanionState, durationMs?: number) => void;
  getState: () => CompanionState;
  /** Push a short speech "syllable" pulse into the optical band. */
  pulse: (strength?: number) => void;
  poke: (moduleIndex: number) => void;
  onModuleClick: (cb: (moduleIndex: number) => void) => void;
  onStateChange: (cb: (state: CompanionState) => void) => void;
  destroy: () => void;
}

const MOD_W = 0.62;
const MOD_H = 0.4;
const GAP = 0.075;
const HOVER = 0.42;
const SENSOR = new THREE.Color('#9fe6ff');
const THRUST = new THREE.Color('#7cc4ff');

/* ------------------------------------------------------------------ */
/* Procedural surface textures (panel seams, rivets, stencils, wear)   */
/* ------------------------------------------------------------------ */
function makeHullTextures(label: string, serial: string, seed: number) {
  const S = 512;
  const color = document.createElement('canvas');
  const rough = document.createElement('canvas');
  const bump = document.createElement('canvas');
  [color, rough, bump].forEach((c) => {
    c.width = S;
    c.height = S;
  });
  const cc = color.getContext('2d')!;
  const rc = rough.getContext('2d')!;
  const bc = bump.getContext('2d')!;

  let s = seed * 9301 + 49297;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };

  // Base: anodised graphite with fine horizontal brushing
  cc.fillStyle = '#5d6168';
  cc.fillRect(0, 0, S, S);
  rc.fillStyle = '#7a7a7a';
  rc.fillRect(0, 0, S, S);
  bc.fillStyle = '#808080';
  bc.fillRect(0, 0, S, S);

  for (let i = 0; i < 2600; i++) {
    const y = rnd() * S;
    const x = rnd() * S;
    const len = 20 + rnd() * 160;
    const a = 0.03 + rnd() * 0.05;
    const light = rnd() > 0.5;
    cc.strokeStyle = light ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
    cc.lineWidth = 0.6 + rnd() * 0.8;
    cc.beginPath();
    cc.moveTo(x, y);
    cc.lineTo(x + len, y + (rnd() - 0.5) * 1.2);
    cc.stroke();
    rc.strokeStyle = light ? `rgba(90,90,90,${a * 3})` : `rgba(160,160,160,${a * 3})`;
    rc.beginPath();
    rc.moveTo(x, y);
    rc.lineTo(x + len, y);
    rc.stroke();
  }

  // Large-scale wear / tonal variation
  for (let i = 0; i < 40; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 30 + rnd() * 120;
    const g = cc.createRadialGradient(x, y, 0, x, y, r);
    const tone = rnd() > 0.5 ? '255,245,230' : '0,0,0';
    g.addColorStop(0, `rgba(${tone},${0.05 + rnd() * 0.05})`);
    g.addColorStop(1, `rgba(${tone},0)`);
    cc.fillStyle = g;
    cc.fillRect(0, 0, S, S);
  }

  // Panel seams: one access hatch + horizontal service seam
  const seam = (x: number, y: number, w: number, h: number) => {
    cc.strokeStyle = 'rgba(8,9,11,0.85)';
    cc.lineWidth = 3;
    cc.strokeRect(x, y, w, h);
    cc.strokeStyle = 'rgba(255,255,255,0.10)';
    cc.lineWidth = 1;
    cc.strokeRect(x + 2, y + 2, w, h);
    bc.strokeStyle = '#303030';
    bc.lineWidth = 4;
    bc.strokeRect(x, y, w, h);
    rc.strokeStyle = '#d0d0d0';
    rc.lineWidth = 3;
    rc.strokeRect(x, y, w, h);
  };
  seam(36, 40, S - 72, S - 80);
  seam(70 + rnd() * 30, 110, 150, 120);
  cc.fillStyle = 'rgba(8,9,11,0.8)';
  cc.fillRect(36, S * 0.78, S - 72, 3);
  bc.fillStyle = '#383838';
  bc.fillRect(36, S * 0.78, S - 72, 4);

  // Rivets / fasteners
  const rivet = (x: number, y: number) => {
    const g = cc.createRadialGradient(x - 1, y - 1, 0, x, y, 5);
    g.addColorStop(0, 'rgba(230,232,236,0.9)');
    g.addColorStop(0.6, 'rgba(90,94,100,0.9)');
    g.addColorStop(1, 'rgba(10,10,12,0.9)');
    cc.fillStyle = g;
    cc.beginPath();
    cc.arc(x, y, 5, 0, Math.PI * 2);
    cc.fill();
    bc.fillStyle = '#c8c8c8';
    bc.beginPath();
    bc.arc(x, y, 5, 0, Math.PI * 2);
    bc.fill();
    rc.fillStyle = '#3a3a3a';
    rc.beginPath();
    rc.arc(x, y, 5, 0, Math.PI * 2);
    rc.fill();
  };
  for (let i = 0; i < 6; i++) {
    rivet(56 + i * ((S - 112) / 5), 58);
    rivet(56 + i * ((S - 112) / 5), S - 58);
  }

  // Stencil markings
  cc.font = '600 30px "Barlow Condensed", Arial Narrow, sans-serif';
  cc.fillStyle = 'rgba(226,222,210,0.78)';
  cc.fillText(label, 268, 160);
  cc.font = '500 18px "DM Mono", monospace';
  cc.fillStyle = 'rgba(226,222,210,0.55)';
  cc.fillText(serial, 268, 188);

  // Hazard chevrons on service seam
  cc.save();
  cc.beginPath();
  cc.rect(300, S * 0.78 + 14, 150, 22);
  cc.clip();
  for (let x = 280; x < 470; x += 22) {
    cc.fillStyle = 'rgba(214,150,60,0.75)';
    cc.beginPath();
    cc.moveTo(x, S * 0.78 + 36);
    cc.lineTo(x + 11, S * 0.78 + 14);
    cc.lineTo(x + 22, S * 0.78 + 14);
    cc.lineTo(x + 11, S * 0.78 + 36);
    cc.fill();
  }
  cc.restore();

  // Grime in the seams
  for (let i = 0; i < 900; i++) {
    cc.fillStyle = `rgba(20,16,12,${rnd() * 0.12})`;
    cc.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1 + rnd() * 2);
  }

  const mk = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { map: mk(color, true), roughnessMap: mk(rough, false), bumpMap: mk(bump, false) };
}

/* ------------------------------------------------------------------ */
/* Build the unit                                                      */
/* ------------------------------------------------------------------ */
interface ModuleRig {
  group: THREE.Group;
  shell: THREE.Mesh;
  mat: THREE.MeshPhysicalMaterial;
  baseY: number;
  cur: { y: number; rot: number; tx: number; tz: number };
  spin: number; // accumulated quarter-turn offset (square symmetry)
  pokeT: number;
}

function buildUnit() {
  const root = new THREE.Group();
  const unit = new THREE.Group();
  root.add(unit);

  const modules: ModuleRig[] = [];
  const labels = [
    ['ATLAS', 'PROPULSION  M-01'],
    ['ATLAS', 'ARM BAY  M-02'],
    ['ATLAS', 'CORE  M-03'],
    ['ATLAS', 'OPTICS  M-04'],
  ];
  const shellGeo = new RoundedBoxGeometry(MOD_W, MOD_H, MOD_W, 4, 0.035);

  for (let i = 0; i < 4; i++) {
    const g = new THREE.Group();
    const tex = makeHullTextures(labels[i][0], labels[i][1], i + 3);
    const mat = new THREE.MeshPhysicalMaterial({
      color: i % 2 === 0 ? new THREE.Color('#c9ccd2') : new THREE.Color('#b3b6bc'),
      map: tex.map,
      roughnessMap: tex.roughnessMap,
      bumpMap: tex.bumpMap,
      bumpScale: 1.6,
      metalness: 0.88,
      roughness: 0.5,
      clearcoat: 0.25,
      clearcoatRoughness: 0.45,
      envMapIntensity: 1.1,
      emissive: SENSOR.clone(),
      emissiveIntensity: 0,
    });
    const shell = new THREE.Mesh(shellGeo, mat);
    shell.castShadow = true;
    shell.receiveShadow = true;
    shell.userData.moduleIndex = i;
    g.add(shell);

    // Recessed dark grille on the back face
    const grille = new THREE.Mesh(
      new THREE.BoxGeometry(MOD_W * 0.5, MOD_H * 0.38, 0.01),
      new THREE.MeshStandardMaterial({ color: '#0c0d10', metalness: 0.6, roughness: 0.7 })
    );
    grille.position.set(0, -0.02, -MOD_W / 2 - 0.002);
    g.add(grille);
    for (let k = 0; k < 6; k++) {
      const slat = new THREE.Mesh(
        new THREE.BoxGeometry(MOD_W * 0.48, 0.008, 0.012),
        new THREE.MeshStandardMaterial({ color: '#4a4e56', metalness: 0.9, roughness: 0.4 })
      );
      slat.position.set(0, -0.085 + k * 0.03, -MOD_W / 2 - 0.006);
      g.add(slat);
    }

    const baseY = HOVER + MOD_H / 2 + i * (MOD_H + GAP);
    g.position.y = baseY;
    unit.add(g);
    modules.push({ group: g, shell, mat, baseY, cur: { y: 0, rot: 0, tx: 0, tz: 0 }, spin: 0, pokeT: -1 });
  }

  // Rotary couplings between modules (exposed machinery)
  const couplingMat = new THREE.MeshPhysicalMaterial({ color: '#1b1d22', metalness: 0.95, roughness: 0.32 });
  const brassMat = new THREE.MeshPhysicalMaterial({ color: '#8a6b3c', metalness: 1, roughness: 0.38 });
  const couplings: THREE.Group[] = [];
  for (let i = 0; i < 3; i++) {
    const c = new THREE.Group();
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, GAP + 0.05, 32), couplingMat);
    core.castShadow = true;
    c.add(core);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.012, 10, 48), brassMat);
    ring.rotation.x = Math.PI / 2;
    c.add(ring);
    for (let k = 0; k < 8; k++) {
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, GAP * 0.7, 8), brassMat);
      const a = (k / 8) * Math.PI * 2;
      bolt.position.set(Math.cos(a) * 0.205, 0, Math.sin(a) * 0.205);
      c.add(bolt);
    }
    unit.add(c);
    couplings.push(c);
  }

  // Optical sensor band (top module), wraps all four faces
  const bandMat = new THREE.MeshStandardMaterial({
    color: '#0a1a20',
    emissive: SENSOR.clone(),
    emissiveIntensity: 2.2,
    metalness: 0.2,
    roughness: 0.2,
  });
  const bandHousing = new THREE.MeshPhysicalMaterial({ color: '#090a0c', metalness: 0.7, roughness: 0.25, clearcoat: 1 });
  const top = modules[3].group;
  for (let f = 0; f < 4; f++) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(MOD_W * 0.84, 0.07, 0.014), bandHousing);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(MOD_W * 0.8, 0.026, 0.016), bandMat);
    const a = (f * Math.PI) / 2;
    const off = MOD_W / 2 + 0.004;
    housing.position.set(Math.sin(a) * off, 0.07, Math.cos(a) * off);
    strip.position.set(Math.sin(a) * (off + 0.002), 0.07, Math.cos(a) * (off + 0.002));
    housing.rotation.y = a;
    strip.rotation.y = a;
    top.add(housing, strip);
  }
  const sensorLight = new THREE.PointLight(SENSOR, 0.6, 1.4, 2);
  sensorLight.position.set(0, 0.07, MOD_W / 2 + 0.12);
  top.add(sensorLight);

  // Hinged side fins on module 2 (deploy while briefing)
  const finMat = new THREE.MeshPhysicalMaterial({ color: '#9fa3aa', metalness: 0.9, roughness: 0.38, clearcoat: 0.3 });
  const fins: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const hinge = new THREE.Group();
    hinge.position.set(side * (MOD_W / 2 + 0.006), 0, -MOD_W / 2 + 0.03);
    const fin = new THREE.Mesh(new RoundedBoxGeometry(0.018, MOD_H * 0.82, MOD_W * 0.86, 2, 0.006), finMat);
    fin.position.set(side * 0.012, 0, MOD_W * 0.43);
    fin.castShadow = true;
    hinge.add(fin);
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.006, 0.012, MOD_W * 0.6),
      new THREE.MeshStandardMaterial({ color: '#000', emissive: new THREE.Color('#ffb25c'), emissiveIntensity: 1.6 })
    );
    lamp.position.set(side * 0.024, MOD_H * 0.3, MOD_W * 0.43);
    hinge.add(lamp);
    modules[1].group.add(hinge);
    hinge.userData.side = side;
    fins.push(hinge);
  }

  // Ventral thruster ring
  const thrusterMat = new THREE.MeshStandardMaterial({
    color: '#000',
    emissive: THRUST.clone(),
    emissiveIntensity: 2.4,
  });
  const thruster = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.018, 12, 48), thrusterMat);
  thruster.rotation.x = Math.PI / 2;
  thruster.position.y = -MOD_H / 2 - 0.006;
  modules[0].group.add(thruster);
  const nozzle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.13, 0.16, 0.03, 32),
    new THREE.MeshPhysicalMaterial({ color: '#15161a', metalness: 0.9, roughness: 0.4 })
  );
  nozzle.position.y = -MOD_H / 2 - 0.012;
  modules[0].group.add(nozzle);
  const thrustLight = new THREE.PointLight(THRUST, 1.2, 1.6, 2);
  thrustLight.position.y = -MOD_H / 2 - 0.12;
  modules[0].group.add(thrustLight);

  // Additive glow plume (sprite)
  const plumeCanvas = document.createElement('canvas');
  plumeCanvas.width = plumeCanvas.height = 128;
  const pc = plumeCanvas.getContext('2d')!;
  const pg = pc.createRadialGradient(64, 64, 0, 64, 64, 64);
  pg.addColorStop(0, 'rgba(190,230,255,0.9)');
  pg.addColorStop(0.35, 'rgba(110,180,255,0.35)');
  pg.addColorStop(1, 'rgba(60,120,255,0)');
  pc.fillStyle = pg;
  pc.fillRect(0, 0, 128, 128);
  const plume = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(plumeCanvas),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    })
  );
  plume.scale.set(0.5, 0.32, 1);
  plume.position.y = -MOD_H / 2 - 0.1;
  modules[0].group.add(plume);

  // Contact shadow + faint ground glow
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1.6, 48), new THREE.ShadowMaterial({ opacity: 0.45 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  root.add(ground);
  const glowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.6, 48),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(plumeCanvas),
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  glowDisc.rotation.x = -Math.PI / 2;
  glowDisc.position.y = 0.002;
  root.add(glowDisc);

  return {
    root,
    unit,
    modules,
    couplings,
    fins,
    bandMat,
    sensorLight,
    thrusterMat,
    thrustLight,
    plume,
    glowDisc,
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
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.className = 'atlas-canvas';

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  // Cinematic three-point lighting: warm key (accretion light), cool rim, low fill
  const key = new THREE.DirectionalLight('#ffd3a1', 2.6);
  key.position.set(-2.2, 3.4, 2.6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 10;
  key.shadow.camera.left = -1.5;
  key.shadow.camera.right = 1.5;
  key.shadow.camera.top = 3;
  key.shadow.camera.bottom = -0.5;
  key.shadow.bias = -0.0008;
  key.shadow.radius = 6;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#8cb8ff', 2.2);
  rim.position.set(2.6, 2.2, -2.8);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight('#2a3240', '#0a0806', 0.6));

  const rig = buildUnit();
  scene.add(rig.root);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const target = new THREE.Vector3(0, 1.32, 0);
  camera.position.set(0.9, 1.75, 5.4);
  camera.lookAt(target);

  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = false;
  controls.minDistance = 3.4;
  controls.maxDistance = 9;
  controls.minPolarAngle = Math.PI * 0.18;
  controls.maxPolarAngle = Math.PI * 0.56;
  controls.rotateSpeed = 0.7;
  controls.enabled = false;
  controls.update();

  // State machine
  let state: CompanionState = 'idle';
  let stateUntil = 0;
  let mode: CompanionMode = 'dock';
  let host: HTMLElement | null = null;
  let destroyed = false;
  let rafId = 0;
  let transformStart = -1;
  let speechLevel = 0;
  const moduleClickCbs: Array<(i: number) => void> = [];
  const stateCbs: Array<(s: CompanionState) => void> = [];

  const pointer = new THREE.Vector2(0, 0);
  let pointerInside = false;
  const raycaster = new THREE.Raycaster();
  let hovered = -1;

  const setState = (s: CompanionState, durationMs = 0) => {
    if (s === 'transform') transformStart = performance.now();
    if (s !== state) {
      state = s;
      stateCbs.forEach((cb) => cb(s));
    }
    stateUntil = durationMs > 0 ? performance.now() + durationMs : 0;
  };

  // Resize handling
  const resize = () => {
    if (!host) return;
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Keep the full unit in frame in narrow/tall hosts
    camera.fov = camera.aspect < 0.75 ? 34 : 30;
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
    // Per-mode framing. In the bay the unit sits in the upper part of the
    // stage so the subtitle caption never covers it.
    if (newMode === 'bay') {
      controls.target.set(0, 0.9, 0);
      camera.position.set(1.5, 1.85, 6.4);
    } else if (newMode === 'dock') {
      controls.target.set(0, 1.3, 0);
      camera.position.set(0.6, 1.75, 5.5);
    } else {
      controls.target.set(0, 1.3, 0);
      camera.position.set(1.0, 1.7, 4.9);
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
    const hits = raycaster.intersectObjects(rig.modules.map((m) => m.shell), false);
    return hits.length ? (hits[0].object.userData.moduleIndex as number) : -1;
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
    if (moved > 6 || performance.now() - downAt.t > 450) return; // was a drag/orbit
    toNdc(e);
    const idx = pick();
    if (idx >= 0) {
      poke(idx);
      moduleClickCbs.forEach((cb) => cb(idx));
    }
  };
  const onDbl = () => {
    if (mode === 'bay') setState('transform', 1700);
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('dblclick', onDbl);
  // Global pointer: unit turns toward the cursor even outside its canvas
  const onWindowMove = (e: PointerEvent) => {
    if (pointerInside) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    pointer.x = THREE.MathUtils.clamp(((e.clientX - r.left) / r.width) * 2 - 1, -2.5, 2.5);
    pointer.y = THREE.MathUtils.clamp(-((e.clientY - r.top) / r.height) * 2 + 1, -2.5, 2.5);
  };
  window.addEventListener('pointermove', onWindowMove, { passive: true });

  const poke = (i: number) => {
    const m = rig.modules[i];
    if (m) m.pokeT = performance.now();
  };

  // Animation loop
  const clock = new THREE.Clock();
  const damp = (cur: number, tgt: number, k: number, dt: number) => cur + (tgt - cur) * (1 - Math.exp(-k * dt));
  const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  let finAngle = 0;
  let bandLevel = 1;
  let hover = 0;
  let unitYaw = 0;
  let unitPitch = 0;
  let headYaw = 0;
  let thrustLevel = 1;

  const loop = () => {
    if (destroyed) return;
    rafId = requestAnimationFrame(loop);
    if (!host || !host.isConnected || host.clientWidth === 0) return; // hidden: skip work
    if (document.hidden) return;

    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const now = performance.now();
    const motion = reducedMotion ? 0.15 : 1;

    if (stateUntil > 0 && now > stateUntil) {
      stateUntil = 0;
      setState('idle');
    }
    speechLevel = damp(speechLevel, 0, 6, dt);

    // Targets per state
    const lookYaw = THREE.MathUtils.clamp(pointer.x * 0.55, -0.7, 0.7);
    const lookPitch = mode === 'bay' ? 0 : THREE.MathUtils.clamp(-pointer.y * 0.06, -0.08, 0.08);
    let tFin = 0;
    let tBand = 1.6 + Math.sin(t * 1.6) * 0.25;
    let tHover = Math.sin(t * 1.25) * 0.035 * motion;
    let tPitch = lookPitch;
    let tThrust = 1;
    let gapSpread = 0;
    let tUnitYaw = mode === 'bay' ? lookYaw * 0.35 : lookYaw * 0.5;
    let tHeadYaw = lookYaw * 0.6;

    switch (state) {
      case 'listening':
        tPitch = -0.07;
        tBand = 1.2 + 1.2 * (0.5 + 0.5 * Math.sin(t * 3.2));
        tHeadYaw = lookYaw;
        break;
      case 'speaking':
        tBand = 1.8 + speechLevel * 4.5;
        tPitch = -0.03;
        break;
      case 'briefing':
        tFin = 1;
        tBand = 3.0;
        gapSpread = 0.025;
        tUnitYaw = 0;
        tHeadYaw = 0;
        break;
      case 'moving':
        tPitch = 0.12;
        tThrust = 2.4;
        tHover = 0.06 + Math.sin(t * 2.4) * 0.02 * motion;
        break;
      case 'transform':
        tBand = 3.4;
        tThrust = 1.8;
        break;
      default:
        break;
    }

    finAngle = damp(finAngle, tFin, 5, dt);
    bandLevel = damp(bandLevel, tBand, 10, dt);
    hover = damp(hover, tHover, 4, dt);
    unitPitch = damp(unitPitch, tPitch, 4, dt);
    unitYaw = damp(unitYaw, tUnitYaw, 3, dt);
    headYaw = damp(headYaw, tHeadYaw, 4, dt);
    thrustLevel = damp(thrustLevel, tThrust, 4, dt);

    rig.unit.position.y = hover;
    rig.unit.rotation.x = unitPitch;
    rig.unit.rotation.y = unitYaw + (mode === 'intro' ? Math.sin(t * 0.35) * 0.25 * motion : 0);

    // Transform cascade progress
    let tp = -1;
    if (state === 'transform' && transformStart > 0) {
      tp = Math.min(1, (now - transformStart) / 1500);
    }

    rig.modules.forEach((m, i) => {
      let ty = gapSpread * i;
      let rot = 0;
      let tx = 0;
      let tz = 0;

      // Idle: slow independent stabiliser trim
      rot += Math.sin(t * 0.45 + i * 1.3) * 0.035 * motion;
      if (state === 'speaking') {
        ty += Math.sin(t * 9 - i * 0.9) * 0.006 * (0.4 + speechLevel) * motion;
      }
      if (state === 'moving') {
        // Gyroscopic counter-rotation cascade while travelling
        rot += Math.sin(t * 3.4 - i * 0.85) * 0.28 * motion;
        tz = Math.sin(t * 3.4 - i * 0.85) * 0.025 * motion;
      }
      if (i === 3) rot += headYaw;
      if (tp >= 0) {
        const lp = THREE.MathUtils.clamp((tp - i * 0.11) / 0.6, 0, 1);
        const e = ease(lp);
        ty += Math.sin(Math.PI * lp) * (0.09 + i * 0.035);
        rot += e * (Math.PI / 2) * (i % 2 === 0 ? 1 : -1);
        if (tp >= 1 && m.spin === 0) {
          // settle into the new orientation (square symmetry makes it seamless)
        }
      }
      // Poke reaction: a quick 360° spin with overshoot
      if (m.pokeT > 0) {
        const pp = (now - m.pokeT) / 900;
        if (pp >= 1) {
          m.pokeT = -1;
        } else {
          rot += ease(pp) * Math.PI * 2;
          ty += Math.sin(Math.PI * pp) * 0.05;
        }
      }

      m.cur.y = damp(m.cur.y, ty, 9, dt);
      m.cur.rot = tp >= 0 || m.pokeT > 0 ? rot : damp(m.cur.rot, rot, 8, dt);
      m.cur.tx = damp(m.cur.tx, tx, 6, dt);
      m.cur.tz = damp(m.cur.tz, tz, 6, dt);
      m.group.position.y = m.baseY + m.cur.y;
      m.group.rotation.y = m.cur.rot;
      m.group.rotation.z = m.cur.tz;

      const hl = mode === 'bay' && hovered === i ? 0.06 : 0;
      m.mat.emissiveIntensity = damp(m.mat.emissiveIntensity, hl, 10, dt);
    });

    // Couplings follow the midpoint between neighbouring modules and spin slowly
    rig.couplings.forEach((c, i) => {
      const a = rig.modules[i].group;
      const b = rig.modules[i + 1].group;
      c.position.y = (a.position.y + MOD_H / 2 + (b.position.y - MOD_H / 2)) / 2;
      c.rotation.y = (a.rotation.y + b.rotation.y) / 2 + t * 0.2 * motion;
      c.scale.y = Math.max(0.6, (b.position.y - a.position.y - MOD_H) / GAP);
    });

    rig.fins.forEach((h) => {
      h.rotation.y = -(h.userData.side as number) * finAngle * 1.15;
    });

    rig.bandMat.emissiveIntensity = bandLevel;
    rig.sensorLight.intensity = 0.25 + bandLevel * 0.25;
    const flicker = 1 + Math.sin(t * 37) * 0.04 + Math.sin(t * 23) * 0.03;
    rig.thrusterMat.emissiveIntensity = 1.6 * thrustLevel * flicker;
    rig.thrustLight.intensity = 0.8 * thrustLevel * flicker;
    rig.plume.scale.set(0.42 + thrustLevel * 0.08, 0.26 + thrustLevel * 0.1, 1);
    (rig.glowDisc.material as THREE.MeshBasicMaterial).opacity = 0.18 + thrustLevel * 0.08 - hover * 1.5;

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
