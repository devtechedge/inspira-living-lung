import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { PhysiologySim } from '../sim/PhysiologySim';
import type { PhysiologyParams, ScenarioKey } from '../sim/types';
import { useAppStore, actions } from '../state/store';
import type { CameraPresetKey, OpticalMode, PlacardData, QualityTier, SceneManifest } from './manifest';
import { AnatomyRig } from './AnatomyRig';
import { ParticleSystems } from './Particles';
import { CameraRig } from './CameraRig';
import { AudioEngine } from '../audio/AudioEngine';

declare global {
  interface Window {
    __SCENE_STATE__?: {
      frames: number;
      elapsedSeconds: number;
      fps: number;
      quality: QualityTier;
      simSummary: Record<string, unknown>;
      ready: boolean;
    };
    __INSPRIA__?: Record<string, unknown>;
  }
}

function assetUrl(rel: string): string {
  const base = import.meta.env.BASE_URL || './';
  const normalized = base.endsWith('/') ? base : base + '/';
  return normalized + rel;
}

interface PickInfo {
  id: string;
  anchor: THREE.Vector3;
}

export const runtimeRef: { stage: Stage | null } = { stage: null };

export class Stage {
  readonly canvas: HTMLCanvasElement;
  readonly sim = new PhysiologySim(true);
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private composer!: EffectComposer;
  private bloomPass!: UnrealBloomPass;
  private renderPass!: RenderPass;

  private rig: AnatomyRig | null = null;
  private particles: ParticleSystems | null = null;
  private cameras!: CameraRig;
  private audio = new AudioEngine();
  private manifest!: SceneManifest;

  private keyLight!: THREE.SpotLight;
  private rimLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private transLights: THREE.PointLight[] = [];
  private acinusSpot!: THREE.SpotLight;
  private headlamp!: THREE.PointLight;
  private backdropMesh!: THREE.Mesh;

  private quality: QualityTier = 'high';
  private qualityLocked = false;
  private ghostRibs = true;
  private opticalMode: OpticalMode = 'theatre';
  private muted = false;

  private rafId = 0;
  private disposed = false;
  private startPerf = performance.now();
  private lastFramePerf = performance.now();
  private firstFrameAt: number | null = null;
  private frameCount = 0;
  private maxGapMs = 0;

  private fpsWindow: number[] = [];
  private fpsSamples: number[] = [];
  private lowFpsSeconds = 0;
  private currentFps = 60;

  private lastUiPush = 0;
  private lastMetaPush = 0;

  private raycaster = new THREE.Raycaster();
  private pointerDown = { x: 0, y: 0, t: 0 };
  private activePlacard: PickInfo | null = null;
  private placardElement: HTMLElement | null = null;

  private keyLightBaseIntensity = 115;
  private contextLost = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // Determine initial quality tier from URL lock or viewport
    const params = new URLSearchParams(window.location.search);
    const q = params.get('quality');
    if (q === 'high' || q === 'medium' || q === 'low') {
      this.quality = q;
      this.qualityLocked = true;
    } else {
      this.quality = window.innerWidth < 768 ? 'medium' : 'high';
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.background = new THREE.Color('#0b0d10');
    this.scene.fog = new THREE.FogExp2('#0b0d10', 0.026);

    this.cameras = new CameraRig(canvas, {
      // placeholder minimal flythrough until manifest arrives
      airways: { flythrough_path: [[0, 4.96, 0.14], [0, 4.14, 0.02], [-0.4, 3.82, 0.01], [-0.72, 3.7, -0.15]] },
    } as unknown as SceneManifest);

    // Initial camera rig rebuilt with real manifest in load()

    this.setupLightsAndEnvironment();
    this.setupComposer();
    this.applyQuality(this.quality);
    this.bindEvents();
    this.exposeQaInterface();
  }

  private setupLightsAndEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = envRT.texture;
    this.scene.environmentIntensity = 0.55;
    roomEnv.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
      }
    });
    pmrem.dispose();

    // Dark studio backdrop sphere with soft radial studio gradient (pure shader, no textures)
    const bgGeo = new THREE.SphereGeometry(60, 48, 32);
    const bgMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color('#14171d') },
        uBottom: { value: new THREE.Color('#07080a') },
        uGlow: { value: new THREE.Color('#2a1719') },
        uFluor: { value: 0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 uTop;
        uniform vec3 uBottom;
        uniform vec3 uGlow;
        uniform float uFluor;
        void main() {
          float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
          vec3 col = mix(uBottom, uTop, smoothstep(0.1, 0.85, h));
          float spot = exp(-pow((vDir.y - 0.06) * 3.2, 2.0)) * exp(-pow(vDir.x * 2.4, 2.0)) * exp(-max(0.0, vDir.z + 0.2) * 0.3);
          col += uGlow * spot * 0.55;
          vec3 fluorBg = mix(vec3(0.006, 0.012, 0.028), vec3(0.018, 0.038, 0.07), h);
          col = mix(col, fluorBg, uFluor);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.backdropMesh = new THREE.Mesh(bgGeo, bgMat);
    this.backdropMesh.renderOrder = -10;
    this.scene.add(this.backdropMesh);

    // Key surgical spotlight (shadow-casting)
    this.keyLight = new THREE.SpotLight(0xffd4b4, this.keyLightBaseIntensity, 32, 0.52, 0.65, 1.55);
    this.keyLight.position.set(-3.6, 7.8, 6.8);
    this.keyLight.target.position.set(0, 2.6, 0.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.bias = -0.0003;
    this.keyLight.shadow.normalBias = 0.015;
    this.keyLight.shadow.camera.near = 1.0;
    this.keyLight.shadow.camera.far = 26;
    this.scene.add(this.keyLight, this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0x93c5ff, 2.1);
    this.rimLight.position.set(4.6, 6.0, -4.8);
    this.scene.add(this.rimLight);

    this.fillLight = new THREE.DirectionalLight(0xffc6b5, 0.75);
    this.fillLight.position.set(3.6, 2.8, 5.5);
    this.scene.add(this.fillLight);

    this.hemiLight = new THREE.HemisphereLight(0x6e7d95, 0x2b1518, 0.52);
    this.scene.add(this.hemiLight);

    // Inter-lobar backlights for Transillumination mode (behind lungs pushing warm light through pleura)
    for (const x of [-0.75, 0.75]) {
      const pl = new THREE.PointLight(0xff5e3e, 0, 9, 1.5);
      pl.position.set(x, 2.95, -2.3);
      this.scene.add(pl);
      this.transLights.push(pl);
    }

    // Accent light illuminating the foreground acinus micro-stage
    this.acinusSpot = new THREE.SpotLight(0xffe8d2, 26, 11, 0.58, 0.75, 1.5);
    this.acinusSpot.position.set(0.5, 3.4, 5.4);
    this.acinusSpot.target.position.set(0, 1.2, 2.75);
    this.scene.add(this.acinusSpot, this.acinusSpot.target);

    // Flythrough bronchoscope headlamp (attached to camera)
    this.headlamp = new THREE.PointLight(0xffd2b8, 0.002, 3.2, 1.6);
    this.headlamp.position.set(0, 0, 0);
    this.cameras.camera.add(this.headlamp);
    this.scene.add(this.cameras.camera);

    // Soft ground shadow catcher below machined collar platter
    const groundGeo = new THREE.CircleGeometry(16, 64);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.ShadowMaterial({ opacity: 0.32, color: '#000000' });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.y = 0.285;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  private setupComposer(): void {
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.cameras.camera);
    this.composer.addPass(this.renderPass);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.28,
      0.55,
      1.0,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.resize();
  }

  async load(): Promise<void> {
    const store = useAppStore.getState();
    store.setLoadState({ loadError: null, loadProgress: 0.05 });
    try {
      const manifestRes = await fetch(assetUrl('assets/manifest.json'), { cache: 'force-cache' });
      if (!manifestRes.ok) throw new Error(`Unable to load asset manifest (HTTP ${manifestRes.status})`);
      this.manifest = (await manifestRes.json()) as SceneManifest;

      // Rebuild CameraRig with real flythrough curve
      this.scene.remove(this.cameras.camera);
      this.cameras.controls.dispose();
      this.cameras = new CameraRig(this.canvas, this.manifest);
      this.headlamp.position.set(0, 0, 0);
      this.cameras.camera.add(this.headlamp);
      this.scene.add(this.cameras.camera);
      this.renderPass.camera = this.cameras.camera;

      this.cameras.onFlyProgress = (p) => {
        useAppStore.getState().setFlythroughUI(p);
      };
      this.cameras.onPresetSettled = (p) => {
        useAppStore.getState().setCameraPresetUI(p);
      };

      const loader = new GLTFLoader();
      const rig = new AnatomyRig(this.manifest);
      await rig.load(loader, {
        onProgress: (f) => useAppStore.getState().setLoadState({ loadProgress: f }),
      });
      this.rig = rig;
      this.scene.add(rig.root);

      if (!rig.getRbcGeometry()) throw new Error('RBC template geometry not found in acinus asset');
      this.particles = new ParticleSystems(this.manifest, rig.getRbcGeometry()!);
      this.scene.add(this.particles.group);

      this.registerBridge();
      this.applyQuality(this.quality);
      rig.setOpticalMode(this.opticalMode);
      rig.setGhostRibs(this.ghostRibs);

      // Warm up shader compilation before revealing to guarantee fast first paint
      await this.renderer.compileAsync(this.scene, this.cameras.camera);

      // Start main animation loop
      this.lastFramePerf = performance.now();
      this.startPerf = this.lastFramePerf;
      this.rafId = requestAnimationFrame(this.tick);
      useAppStore.getState().setLoadState({ ready: true, loadProgress: 1 });

      // Default overview camera reset cleanly
      this.cameras.setPreset('overview');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Stage] Load failed:', err);
      useAppStore.getState().setLoadState({ loadError: msg, ready: false });
    }
  }

  retryLoad(): void {
    // Full reload of runtime data without page reload is complex with WebGL contexts; reload page cleanly
    window.location.reload();
  }

  private registerBridge(): void {
    const bridge = {
      setParam: (key: keyof PhysiologyParams, value: number) => {
        this.sim.setParam(key, value);
        useAppStore.getState().setActiveScenarioUI(null);
        this.pushSimSnapshot();
      },
      applyScenario: (key: ScenarioKey) => {
        this.sim.applyScenario(key);
        this.pushSimSnapshot();
      },
      startFVC: () => this.sim.startFVCManeuver(),
      toggleInhaleHold: () => this.sim.toggleInhaleHold(),
      toggleExhaleHold: () => this.sim.toggleExhaleHold(),
      togglePneumothorax: () => this.sim.togglePneumothorax(),
      placeChestDrain: () => this.sim.placeChestDrain(),
      administerBronchodilator: () => this.sim.administerBronchodilator(),
      togglePause: () => this.sim.togglePause(),
      resetHealthy: () => {
        this.sim.resetHealthy();
        this.pushSimSnapshot();
      },
      setCameraPreset: (preset: CameraPresetKey) => this.cameras.setPreset(preset),
      setOpticalMode: (mode: OpticalMode) => {
        this.opticalMode = mode;
        this.rig?.setOpticalMode(mode);
      },
      setGhostRibs: (on: boolean) => {
        this.ghostRibs = on;
        this.rig?.setGhostRibs(on);
      },
      setFlythroughProgress: (p: number) => this.cameras.setFlyProgress(p),
      setFlythroughSpeed: (s: number) => this.cameras.setFlySpeed(s),
      exitFlythrough: () => {
        this.cameras.exitFlythrough();
        useAppStore.getState().setCameraPresetUI('macro');
      },
      setMuted: (m: boolean) => {
        this.muted = m;
        this.audio.setMuted(m);
      },
      clearPlacard: () => {
        this.activePlacard = null;
        useAppStore.getState().setPlacard(null);
      },
      retryLoad: () => this.retryLoad(),
    };
    useAppStore.getState().setBridge(bridge);
  }

  setPlacardElement(el: HTMLElement | null): void {
    this.placardElement = el;
  }

  getTraces() {
    const fv = this.sim.fvcPhase === 'forced_exhale' || this.sim.fvcPhase === 'done' || this.sim.lastRatio !== null
      ? this.sim.getSummary().fvcFlowVolume
      : [];
    return {
      pleth: this.sim.plethHistory,
      capno: this.sim.capnoHistory,
      pv: this.sim.pvLoop,
      fvLive: this.sim.liveFlowVolume,
      fvForced: fv,
    };
  }

  private pushSimSnapshot(): void {
    useAppStore.getState().setSimSnapshot(this.sim.getSummary(), this.sim.params);
  }

  private applyQuality(tier: QualityTier): void {
    this.quality = tier;
    const prCap = tier === 'high' ? 1.75 : tier === 'medium' ? 1.25 : 1.0;
    const pr = Math.min(window.devicePixelRatio || 1, prCap);
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.bloomPass.enabled = tier !== 'low';

    const shadowSize = tier === 'high' ? 2048 : tier === 'medium' ? 1024 : 512;
    if (this.keyLight && this.keyLight.shadow.mapSize.x !== shadowSize) {
      this.keyLight.shadow.mapSize.set(shadowSize, shadowSize);
      if (this.keyLight.shadow.map) {
        this.keyLight.shadow.map.dispose();
        this.keyLight.shadow.map = null;
      }
    }
    this.resize();
    useAppStore.getState().setTelemetryMeta({ quality: tier });
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    this.canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
  }

  private onResize = (): void => {
    this.resize();
  };

  private resize(): void {
    if (this.disposed) return;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    if (this.cameras) {
      this.cameras.camera.aspect = w / Math.max(1, h);
      this.cameras.camera.updateProjectionMatrix();
    }
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    console.warn('[Stage] WebGL context lost; awaiting restoration.');
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
    console.info('[Stage] WebGL context restored.');
    this.applyQuality(this.quality);
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.pointerDown = { x: e.clientX, y: e.clientY, t: performance.now() };
  };

  private onPointerUp = (e: PointerEvent): void => {
    const dx = e.clientX - this.pointerDown.x;
    const dy = e.clientY - this.pointerDown.y;
    const dt = performance.now() - this.pointerDown.t;
    if (Math.hypot(dx, dy) < 5 && dt < 500 && this.rig) {
      this.handlePick(e.clientX, e.clientY);
    }
  };

  private handlePick(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.cameras.camera);
    const hits = this.raycaster.intersectObjects(this.rig!.pickables, false);
    if (!hits.length) {
      return;
    }
    // Prefer opaque anatomical structures over ghosted rib overlays and outer pleura shell over deep hits
    let chosen = hits[0];
    if (this.ghostRibs) {
      const nonRib = hits.find((h) => (h.object.userData.inspectId as string) !== 'thorax_bone');
      if (nonRib && (chosen.object.userData.inspectId as string) === 'thorax_bone') {
        const firstNonRibIdx = hits.indexOf(nonRib);
        chosen = hits[Math.min(firstNonRibIdx, 1)];
        if (hits[0].object.userData.inspectId === 'thorax_bone' && hits[0].distance < nonRib.distance - 0.08) {
          chosen = nonRib;
        }
      }
    }
    const id = (chosen.object.userData.inspectId as string) || 'pleura';
    this.activePlacard = { id, anchor: chosen.point.clone() };
    useAppStore.getState().setPlacard(this.buildPlacardData(this.activePlacard));
  }

  private buildPlacardData(p: PickInfo): PlacardData {
    const s = this.sim.getSummary();
    const f = (n: number, d = 1) => n.toFixed(d);
    switch (p.id) {
      case 'airway':
      case 'cartilage':
        return {
          structureId: p.id,
          title: p.id === 'cartilage' ? 'Tracheal Cartilage C-Ring' : 'Tracheobronchial Tree',
          subtitle: p.id === 'cartilage' ? 'Hyaline cartilage · C-shaped ring' : 'Conducting airways · generations 1–12',
          note:
            p.id === 'cartilage'
              ? 'C-shaped hyaline cartilage rings hold the tracheal lumen open, leaving the posterior membrane free to narrow during cough.'
              : 'Poiseuille resistance scales with 1/r⁴, so smooth-muscle contraction in small cartilage-free bronchioles sharply reduces airflow.',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
      case 'lung_right':
        return {
          structureId: p.id,
          title: 'Right Lung',
          subtitle: 'Three lobes · oblique & horizontal fissures',
          note: 'Three lobes supplied by a wider, more vertical right main bronchus. During pneumothorax, pleural air removes transpulmonary pressure and elastic recoil collapses the lobe tissue medially.',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
      case 'lung_left':
        return {
          structureId: p.id,
          title: 'Left Lung',
          subtitle: 'Two lobes · lingula & cardiac notch',
          note: 'The anterior cardiac notch accommodates the heart and apex; a lingula projects below it homologous to the right middle lobe.',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
      case 'diaphragm':
        return {
          structureId: p.id,
          title: 'Diaphragm',
          subtitle: 'Primary muscle of inspiration',
          note: 'Contraction flattens the dome and expands the lower thoracic cage, lowering pleural pressure so air enters the alveoli.',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
      case 'thorax_bone':
        return {
          structureId: p.id,
          title: 'Bony Thorax',
          subtitle: 'Ribs · costal cartilage · sternum',
          note: 'Lower ribs swing outward on costovertebral pivots (bucket-handle motion) while upper ribs and sternum elevate (pump-handle motion).',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
      case 'heart':
        return {
          structureId: p.id,
          title: 'Heart (Myocardium)',
          subtitle: 'Cardiac cycle coupled to blood gases',
          note: 'Ventricular contraction and apical twist follow the simulated cardiac cycle; hypoxaemia and hypercapnia accelerate sinus rate.',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
      case 'vessel':
      case 'aorta':
        return {
          structureId: p.id,
          title: p.id === 'aorta' ? 'Aortic Arch' : 'Pulmonary Vasculature',
          subtitle: p.id === 'aorta' ? 'Systemic arterial outflow' : 'Arteries (coral) & veins (burgundy)',
          note: 'Pulmonary arteries deliver deoxygenated blood from the right ventricle to capillary beds surrounding alveolar septa, where O₂ and CO₂ exchange across the blood–gas barrier.',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
      case 'acinus':
      case 'macrophage':
        return {
          structureId: p.id,
          title: p.id === 'macrophage' ? 'Alveolar Macrophage' : 'Alveolar Acinus',
          subtitle: p.id === 'macrophage' ? 'Resident phagocyte of alveolar surfaces' : 'Respiratory bronchiole · alveolar duct · 20 sacs',
          note:
            p.id === 'macrophage'
              ? 'Alveolar macrophages patrol epithelial surfaces and phagocytose inhaled particles and debris without triggering inflammatory oedema.'
              : 'Gas diffuses across septal capillaries along partial-pressure gradients (rate ∝ PAO₂ − PcO₂ · D_L). Surfactant lowers surface tension to prevent end-expiratory collapse.',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
      default:
        return {
          structureId: 'collar',
          title: 'Plethysmograph Stage',
          subtitle: 'Machined titanium cradle',
          note: 'The suspended cardiorespiratory specimen rests above a reference plethysmograph ring. Every motion is computed by the live 120 Hz physiological model.',
          anchorWorld: [p.anchor.x, p.anchor.y, p.anchor.z],
        };
    }
  }

  private liveMetricsFor(p: PickInfo) {
    const s = this.sim.getSummary();
    switch (p.id) {
      case 'airway':
      case 'cartilage':
        return [
          { label: 'Airflow', value: `${s.airflowLs >= 0 ? '+' : ''}${s.airflowLs.toFixed(2)} L/s` },
          { label: 'Resistance', value: `${(s.airwayResistanceRatio * 2).toFixed(2)} cmH₂O·s/L` },
          { label: 'Muscle tone', value: `${Math.round(s.bronchotonus * 100)}%` },
        ];
      case 'lung_right':
        return [
          { label: 'Right volume', value: `${s.volumeRightLiters.toFixed(2)} L` },
          { label: 'Region SpO₂', value: `${this.sim.regionalSpO2('rightLung').toFixed(1)}%` },
          { label: 'Pleural leak', value: `${Math.round(s.pleuralLeak * 100)}%` },
        ];
      case 'lung_left':
        return [
          { label: 'Left volume', value: `${s.volumeLeftLiters.toFixed(2)} L` },
          { label: 'Region SpO₂', value: `${this.sim.regionalSpO2('leftLung').toFixed(1)}%` },
          { label: 'Tidal vol', value: `${Math.round(s.tidalVolumeMl)} mL` },
        ];
      case 'diaphragm':
        return [
          { label: 'Muscle P', value: `${s.musclePressureCmH2O.toFixed(1)} cmH₂O` },
          { label: 'Pleural P', value: `${s.pleuralPressureCmH2O.toFixed(1)} cmH₂O` },
          { label: 'RR', value: `${s.respiratoryRate.toFixed(1)} /min` },
        ];
      case 'heart':
        return [
          { label: 'Heart rate', value: `${Math.round(s.heartRate)} bpm` },
          { label: 'Cardiac output', value: `${s.cardiacOutputLMin.toFixed(2)} L/min` },
          { label: 'Art. O₂ sat', value: `${s.sao2.toFixed(1)}%` },
        ];
      case 'vessel':
      case 'aorta':
        return [
          { label: 'Perfusion flow', value: `${s.cardiacOutputLMin.toFixed(2)} L/min` },
          { label: 'Arterial SpO₂', value: `${s.spo2.toFixed(1)}%` },
          { label: 'PaO₂', value: `${Math.round(s.pao2)} mmHg` },
        ];
      case 'acinus':
      case 'macrophage':
        return [
          { label: 'Alveolar PO₂', value: `${Math.round(s.pao2Ideal)} mmHg` },
          { label: 'Art. SpO₂', value: `${s.spo2.toFixed(1)}%` },
          { label: 'V/Q ratio', value: this.sim.ventilationPerfusionRatio('acinus').toFixed(2) },
          { label: 'Surfactant', value: `${Math.round(s.surfactantValue * 100)}%` },
        ];
      default:
        return [
          { label: 'FEV₁/FVC', value: s.lastRatio !== null ? s.lastRatio.toFixed(2) : 'Run FVC' },
          { label: 'TLC vol', value: `${s.volumeLiters.toFixed(2)} L` },
          { label: 'Minute vent.', value: `${s.minuteVentilationLMin.toFixed(1)} L/min` },
        ];
    }
  }

  private updateLighting(dt: number): void {
    const k = 1 - Math.exp(-dt * 4.5);
    const fluorT = this.opticalMode === 'fluorescence' ? 1 : 0;
    const transT = this.opticalMode === 'transillumination' ? 1 : 0;
    const curFluor = this.rig ? this.rig.uniforms.uFluorescence.value : 0;
    void fluorT;

    // Theatre (warm surgical) vs Transillumination (dramatic rim/backlit) vs Fluorescence (UV-style darkfield)
    const targetKey = 86 * (1 - 0.72 * curFluor) + 85 * transT * 0.2;
    this.keyLight.intensity += (targetKey - this.keyLight.intensity) * k;
    this.rimLight.intensity += ((2.1 + 1.4 * transT) * (1 - 0.78 * curFluor) - this.rimLight.intensity) * k;
    this.fillLight.intensity += ((0.75 * (1 - 0.8 * curFluor)) + 0.25 * transT - this.fillLight.intensity) * k;
    this.hemiLight.intensity += ((0.52 * (1 - 0.8 * curFluor) + 0.16 * transT) - this.hemiLight.intensity) * k;
    this.scene.environmentIntensity = 0.55 * (1 - 0.75 * curFluor) + 0.12 * transT;

    const tTrans = transT * 24;
    for (const tl of this.transLights) tl.intensity += (tTrans - tl.intensity) * k;

    this.acinusSpot.intensity += ((13 * (1 - 0.6 * curFluor)) + 5 * transT - this.acinusSpot.intensity) * k;

    const headTarget = this.cameras.isInFlythrough ? 0.075 : 0.0015;
    const focusTarget = this.cameras.activePreset === 'macro' ? 1 : 0;
    if (this.rig) this.rig.uniforms.uAirwayFocus.value += (focusTarget - this.rig.uniforms.uAirwayFocus.value) * k;
    this.headlamp.intensity += (headTarget - this.headlamp.intensity) * k;

    // Backdrop uniforms
    if (this.backdropMesh) {
      const u = (this.backdropMesh.material as THREE.ShaderMaterial).uniforms;
      u.uFluor.value += (curFluor - u.uFluor.value) * k;
    }
    this.bloomPass.strength = 0.19 + 0.20 * curFluor + 0.04 * transT;
  }

  private tick = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.tick);
    if (this.contextLost) return;

    const rawDtMs = now - this.lastFramePerf;
    const dt = Math.min(0.1, Math.max(0.0005, rawDtMs / 1000));
    this.lastFramePerf = now;

    // FPS tracking (2 s rolling window)
    this.fpsWindow.push(rawDtMs);
    let sum = 0;
    for (const v of this.fpsWindow) sum += v;
    while (sum > 2000 && this.fpsWindow.length > 2) {
      sum -= this.fpsWindow.shift()!;
    }
    const avgMs = sum / Math.max(1, this.fpsWindow.length);
    const instFps = 1000 / Math.max(1, avgMs);
    this.currentFps = this.currentFps * 0.85 + instFps * 0.15;

    // Quality governor: median-like check over 2s bins
    if (!this.qualityLocked && this.frameCount > 60) {
      this.fpsSamples.push(instFps);
      if (this.fpsSamples.length >= 90) {
        const sorted = [...this.fpsSamples].sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length / 2)];
        if (med < 40) {
          this.lowFpsSeconds += this.fpsSamples.reduce((a, b) => a + 1000 / b, 0) / 1000;
          if (this.lowFpsSeconds >= 3.0 && this.quality !== 'low') {
            const next: QualityTier = this.quality === 'high' ? 'medium' : 'low';
            console.info(`[Stage] FPS governor lowering quality: ${this.quality} -> ${next}`);
            this.applyQuality(next);
            this.lowFpsSeconds = 0;
          }
        } else {
          this.lowFpsSeconds = Math.max(0, this.lowFpsSeconds - 1.0);
        }
        this.fpsSamples = [];
      }
    }

    this.sim.advance(dt);
    const s = this.sim.getSummary();
    const elapsed = (now - this.startPerf) / 1000;

    this.rig?.setFlythroughMode(this.cameras.isInFlythrough);
    this.rig?.update(s, elapsed, dt, this.quality);
    if (this.particles && this.rig) {
      this.particles.update(s, elapsed, dt, this.quality, this.rig.sacScaleFactors);
    }
    this.cameras.update(dt);
    this.updateLighting(dt);
    this.audio.update(s);

    this.composer.render();
    this.frameCount += 1;
    if (this.firstFrameAt === null) {
      this.firstFrameAt = performance.now();
    }
    this.maxGapMs = Math.max(this.maxGapMs, rawDtMs);

    // Update placard anchor screen position at 60 fps without React re-render
    if (this.activePlacard && this.placardElement) {
      const p = this.activePlacard.anchor.clone().project(this.cameras.camera);
      const w = this.canvas.clientWidth || window.innerWidth;
      const h = this.canvas.clientHeight || window.innerHeight;
      const rawX = (p.x * 0.5 + 0.5) * w;
      const rawY = (-p.y * 0.5 + 0.5) * h;
      const visible = p.z < 1 && p.z > -1 && rawX > 0 && rawX < w && rawY > 0 && rawY < h;
      // Clamp pin so the card (286px wide, ~250px above pin) stays clear of quickbar, dock, and telemetry
      const flipLeft = rawX < w * 0.52;
      this.placardElement.classList.toggle('flip-left', flipLeft);
      const x = w >= 900
        ? (flipLeft ? Math.max(335, Math.min(w - 700, rawX)) : Math.max(170, Math.min(w - 655, rawX)))
        : Math.max(12, Math.min(w - 286, rawX));
      const y = w >= 900 ? Math.max(385, Math.min(h - 195, rawY)) : Math.max(315, Math.min(h - 235, rawY));
      this.placardElement.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      this.placardElement.style.opacity = visible ? '1' : '0';
    }

    // Global scene state for QA gates (updated every frame)
    window.__SCENE_STATE__ = {
      frames: this.frameCount,
      elapsedSeconds: elapsed,
      fps: this.currentFps,
      quality: this.quality,
      simSummary: s as unknown as Record<string, unknown>,
      ready: true,
    };

    // Throttled React state updates (15 Hz summary/params, 2 Hz perf metadata)
    if (now - this.lastUiPush >= 66) {
      this.lastUiPush = now;
      useAppStore.getState().setSimSnapshot(s, this.sim.params);
      if (this.activePlacard) {
        // Refresh placard content object identity at 15 Hz only if summary fields changed
        const cur = useAppStore.getState().placard;
        if (!cur) {
          useAppStore.getState().setPlacard(this.buildPlacardData(this.activePlacard));
        }
      }
    }
    if (now - this.lastMetaPush >= 500) {
      this.lastMetaPush = now;
      const info = this.renderer.info.render;
      useAppStore.getState().setTelemetryMeta({
        fps: Math.round(this.currentFps),
        frames: this.frameCount,
        drawCalls: info.calls,
        triangles: info.triangles,
        audioStatus: this.audio.status === 'locked' ? 'locked' : this.audio.status,
      });
    }
  }

  private exposeQaInterface(): void {
    const self = this;
    window.__INSPRIA__ = {
      getState: () => ({
        ready: useAppStore.getState().ready,
        summary: self.sim.getSummary(),
        params: { ...self.sim.params },
        cameraPreset: self.cameras.activePreset,
        opticalMode: self.opticalMode,
        ghostRibs: self.ghostRibs,
        quality: self.quality,
        fps: self.currentFps,
        frames: self.frameCount,
        audioStatus: self.audio.status,
        contextLost: self.contextLost,
        drawCalls: self.renderer.info.render.calls,
        triangles: self.renderer.info.render.triangles,
      }),
      getRendererInfo: () => {
        const gl = self.renderer.getContext();
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const rendererStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
        return {
          renderer: rendererStr,
          vendor: dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR)),
          version: String(gl.getParameter(gl.VERSION)),
          firstFrameMs: self.firstFrameAt !== null ? self.firstFrameAt - self.startPerf : null,
        };
      },
      setParam: (k: keyof PhysiologyParams, v: number) => bridgeSetParamSafe(k, v),
      applyScenario: (k: ScenarioKey) => actions.applyScenario(k),
      startFVC: () => self.sim.startFVCManeuver(),
      togglePneumothorax: (on?: boolean) => actions.togglePneumothorax(),
      placeChestDrain: () => self.sim.placeChestDrain(),
      administerBronchodilator: () => self.sim.administerBronchodilator(),
      toggleInhaleHold: () => self.sim.toggleInhaleHold(),
      toggleExhaleHold: () => self.sim.toggleExhaleHold(),
      togglePause: () => actions.togglePause(),
      resetHealthy: () => actions.resetHealthy(),
      setCamera: (p: CameraPresetKey) => actions.setCameraPreset(p),
      setOpticalMode: (m: OpticalMode) => actions.setOpticalMode(m),
      setGhostRibs: (b: boolean) => actions.setGhostRibs(b),
      setFlyProgress: (p: number) => self.cameras.setFlyProgress(p),
      advanceSimSeconds: (sec: number) => {
        self.sim.advanceSimulated(Math.max(0, Math.min(180, sec)));
        self.pushSimSnapshot();
      },
      runInstantFVC: () => {
        // Runs a synchronous physiological FVC maneuver on the live simulation state so QA can read real outputs fast
        self.sim.startFVCManeuver();
        let guard = 0;
        while (self.sim.fvcPhase !== 'done' && guard < 120 * 25) {
          self.sim.stepFixed(1 / 120);
          guard++;
        }
        self.pushSimSnapshot();
        return self.sim.getSummary();
      },
      openInspectionPlacard: (id = 'acinus') => {
        if (!self.rig) return;
        const anchorName = id === 'acinus' ? 'Anchor_Acinus' : id === 'airway' ? 'Anchor_Trachea' : id === 'diaphragm' ? 'Anchor_Diaphragm' : id === 'lung_right' ? 'Anchor_Lung_R_Upper' : id === 'heart' ? 'Anchor_Aorta' : 'Anchor_Lung_L_Upper';
        const a = self.manifest.anchors[anchorName] || [0, 2, 0];
        const anchor = new THREE.Vector3(a[0], a[1], a[2]);
        self.activePlacard = { id, anchor };
        const d = self.buildPlacardData(self.activePlacard);
        useAppStore.getState().setPlacard(d);
        return d.title;
      },
      debugRaycast: (ndcX = 0, ndcY = 0) => {
        self.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), self.cameras.camera);
        const hits = self.raycaster.intersectObjects(self.scene.children, true);
        return {
          camPos: self.cameras.camera.position.toArray().map((v) => Number(v.toFixed(3))),
          camDir: self.cameras.camera.getWorldDirection(new THREE.Vector3()).toArray().map((v) => Number(v.toFixed(3))),
          hits: hits.slice(0, 10).map((h) => ({
            obj: h.object.name,
            mat: (() => {
              const mm = (h.object as THREE.Mesh).material as unknown as THREE.Material | THREE.Material[];
              return Array.isArray(mm) ? mm.map((x) => x.name).join('|') : mm?.name;
            })(),
            dist: Number(h.distance.toFixed(4)),
            pt: h.point.toArray().map((v) => Number(v.toFixed(3))),
          })),
        };
      },
      getLiveMetrics: () => {
        if (!self.activePlacard) return [];
        return self.liveMetricsFor(self.activePlacard);
      },
    };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.cameras?.controls.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}

// Local helper to avoid circular action lookup complexity inside QA bridge
export function bridgeSetParamSafe(k: keyof PhysiologyParams, v: number): void {
  useAppStore.getState().bridge?.setParam(k, v);
}
