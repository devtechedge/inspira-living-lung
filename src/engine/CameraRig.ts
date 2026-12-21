import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraPresetKey } from './manifest';
import type { SceneManifest } from './manifest';

interface PresetConfig {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
  minDistance: number;
  maxDistance: number;
}

const PRESETS: Record<Exclude<CameraPresetKey, 'flythrough'>, PresetConfig> = {
  overview: { pos: [0.45, 3.65, 12.0], target: [0.0, 2.38, 0.95], fov: 39, minDistance: 2.2, maxDistance: 24 },
  macro: { pos: [1.45, 3.95, 6.9], target: [0.0, 3.12, 0.05], fov: 40, minDistance: 0.7, maxDistance: 14 },
  acinus: { pos: [0.48, 1.82, 6.35], target: [0.0, 1.22, 3.85], fov: 38, minDistance: 0.45, maxDistance: 9 },
  subphrenic: { pos: [1.45, 1.08, 2.85], target: [0.0, 1.92, -0.05], fov: 44, minDistance: 0.5, maxDistance: 14 },
};

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly flyCurve: THREE.CatmullRomCurve3;
  readonly flyLength: number;

  activePreset: CameraPresetKey = 'overview';
  flyProgress = 0.04;
  flySpeed = 0.055; // fraction of curve per second
  private flyDir = 1;
  private flyTransitioning = false;
  private transition = {
    active: false,
    elapsed: 0,
    duration: 1.4,
    fromPos: new THREE.Vector3(),
    fromTarget: new THREE.Vector3(),
    toPos: new THREE.Vector3(),
    toTarget: new THREE.Vector3(),
    fromFov: 40,
    toFov: 40,
    toPreset: 'overview' as CameraPresetKey,
  };

  private smoothLook = new THREE.Vector3();
  private upVectors: THREE.Vector3[] = [];
  private tmpUp = new THREE.Vector3();
  onPresetSettled?: (preset: CameraPresetKey) => void;
  onFlyProgress?: (progress: number) => void;
  private progressReportTimer = 0;
  private reducedMotion = false;

  constructor(domElement: HTMLElement, manifest: SceneManifest) {
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.006, 140);
    this.camera.position.set(...PRESETS.overview.pos);
    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.target.set(...PRESETS.overview.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = PRESETS.overview.minDistance;
    this.controls.maxDistance = PRESETS.overview.maxDistance;
    this.controls.maxPolarAngle = Math.PI * 0.94;
    this.controls.update();

    const pts = manifest.airways.flythrough_path.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    this.flyCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    this.flyCurve.updateArcLengths();
    this.flyLength = this.flyCurve.getLength();

    // Precompute rotation-minimizing up vectors along flythrough spline
    const N = 256;
    const tangents: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) tangents.push(this.flyCurve.getTangentAt(i / N).normalize());
    let up = new THREE.Vector3(0, 0, 1);
    if (Math.abs(up.dot(tangents[0])) > 0.9) up = new THREE.Vector3(0, 1, 0);
    up.sub(tangents[0].clone().multiplyScalar(up.dot(tangents[0]))).normalize();
    for (let i = 0; i <= N; i++) {
      if (i > 0) {
        const axis = tangents[i - 1].clone().cross(tangents[i]);
        if (axis.length() > 1e-6) {
          axis.normalize();
          const angle = tangents[i - 1].angleTo(tangents[i]);
          up.applyAxisAngle(axis, angle);
        }
        up.normalize();
      }
      this.upVectors.push(up.clone());
    }

    // Cancel preset transition if user manually grabs scene
    this.controls.addEventListener('start', () => {
      if (this.transition.active && !this.flyTransitioning) {
        this.transition.active = false;
      }
    });

    this.smoothLook.copy(this.camera.position).add(this.flyCurve.getTangentAt(this.flyProgress).multiplyScalar(0.3));
  }

  setPreset(preset: CameraPresetKey): void {
    this.activePreset = preset;
    this.transition.active = false;
    this.flyTransitioning = false;

    if (preset === 'flythrough') {
      this.controls.enabled = false;
      // Smooth entry from current camera position onto spline at progress 0.02
      this.flyProgress = Math.max(0.01, Math.min(0.25, this.flyProgress < 0.35 ? this.flyProgress : 0.02));
      this.flyDir = 1;
      this.flyTransitioning = true;
      this.flyEntryElapsed = 0;
      this.flyEntryFromPos.copy(this.camera.position);
      this.flyEntryFromTarget.copy(this.controls.target);
      return;
    }

    const cfg = PRESETS[preset];
    this.controls.enabled = true;
    this.controls.minDistance = cfg.minDistance;
    this.controls.maxDistance = cfg.maxDistance;

    if (this.reducedMotion) {
      this.camera.position.set(...cfg.pos);
      this.controls.target.set(...cfg.target);
      this.camera.fov = cfg.fov;
      this.camera.updateProjectionMatrix();
      this.controls.update();
      this.onPresetSettled?.(preset);
      return;
    }

    this.transition.active = true;
    this.transition.elapsed = 0;
    this.transition.duration = 1.4;
    this.transition.fromPos.copy(this.camera.position);
    this.transition.fromTarget.copy(this.controls.target);
    this.transition.toPos.set(...cfg.pos);
    this.transition.toTarget.set(...cfg.target);
    this.transition.fromFov = this.camera.fov;
    this.transition.toFov = cfg.fov;
    this.transition.toPreset = preset;
  }

  private flyEntryElapsed = 0;
  private flyEntryFromPos = new THREE.Vector3();
  private flyEntryFromTarget = new THREE.Vector3();

  setFlyProgress(p: number): void {
    this.flyProgress = Math.max(0.005, Math.min(0.995, p));
  }

  setFlySpeed(s: number): void {
    this.flySpeed = Math.max(0, Math.min(0.4, s));
  }

  exitFlythrough(): void {
    this.setPreset('macro');
  }

  get isInFlythrough(): boolean {
    return this.activePreset === 'flythrough';
  }

  update(dt: number): void {
    const safeDt = Math.min(0.05, dt);

    if (this.activePreset === 'flythrough') {
      const targetFov = 58;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-safeDt * 5));
        this.camera.updateProjectionMatrix();
      }

      // Advance along curve smoothly (ping-pong at endpoints so exploration never teleports)
      if (!this.flyTransitioning) {
        this.flyProgress += this.flySpeed * this.flyDir * safeDt;
        if (this.flyProgress > 0.97) {
          this.flyProgress = 0.97;
          this.flyDir = -1;
        } else if (this.flyProgress < 0.02) {
          this.flyProgress = 0.02;
          this.flyDir = 1;
        }
      }

      const targetPos = this.flyCurve.getPointAt(Math.max(0, Math.min(1, this.flyProgress)));
      const tangent = this.flyCurve.getTangentAt(Math.max(0, Math.min(1, this.flyProgress))).multiplyScalar(this.flyDir);
      const desiredLook = targetPos.clone().add(tangent.multiplyScalar(0.32));

      if (this.flyTransitioning) {
        this.flyEntryElapsed += safeDt;
        const dur = this.reducedMotion ? 0.05 : 1.6;
        const u = Math.min(1, this.flyEntryElapsed / dur);
        const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        this.camera.position.lerpVectors(this.flyEntryFromPos, targetPos, ease);
        const lookLerp = this.flyEntryFromTarget.clone().lerp(desiredLook, ease);
        this.smoothLook.copy(lookLerp);
        this.camera.lookAt(lookLerp);
        if (u >= 1) {
          this.flyTransitioning = false;
          this.onPresetSettled?.('flythrough');
        }
      } else {
        const kPos = 1 - Math.exp(-safeDt * 22);
        const kLook = 1 - Math.exp(-safeDt * 10);
        this.camera.position.lerp(targetPos, kPos);
        this.smoothLook.lerp(desiredLook, kLook);
        // Interpolate rotation-minimizing up vector
        const N = this.upVectors.length - 1;
        const uf = this.flyProgress * N;
        const ui = Math.min(N - 1, Math.floor(uf));
        this.tmpUp.lerpVectors(this.upVectors[ui], this.upVectors[ui + 1], uf - ui).normalize();
        this.camera.up.copy(this.tmpUp);
        this.camera.lookAt(this.smoothLook);
      }

      this.progressReportTimer += safeDt;
      if (this.progressReportTimer >= 0.1) {
        this.progressReportTimer = 0;
        this.onFlyProgress?.(this.flyProgress);
      }
      return;
    }

    // Standard preset interpolation
    if (this.transition.active) {
      this.transition.elapsed += safeDt;
      const u = Math.min(1, this.transition.elapsed / this.transition.duration);
      const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      this.camera.position.lerpVectors(this.transition.fromPos, this.transition.toPos, ease);
      this.controls.target.lerpVectors(this.transition.fromTarget, this.transition.toTarget, ease);
      this.camera.fov = this.transition.fromFov + (this.transition.toFov - this.transition.fromFov) * ease;
      this.camera.updateProjectionMatrix();
      this.camera.up.lerp(new THREE.Vector3(0, 1, 0), ease).normalize();
      this.controls.update();
      if (u >= 1) {
        this.transition.active = false;
        this.onPresetSettled?.(this.transition.toPreset);
      }
    } else {
      this.controls.update();
    }
  }
}
