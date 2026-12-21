import * as THREE from 'three';
import type { PhysiologySummary } from '../sim/types';
import type { QualityTier, SceneManifest } from './manifest';

/**
 * Instanced live particle systems:
 * 1. Biconcave RBCs travelling along exact capillary loop curves draped on alveolar sacs,
 *    colour-shifting from venous crimson to arterial scarlet by local oxygen uptake.
 * 2. O2 (gold) and CO2 (cyan) gas motes advected by alveolar duct flow Q(t), with O2
 *    crossing into capillaries at a rate coupled to PAO2 and diffusing capacity.
 * 3. Bronchodilator aerosol bolus descending from the trachea through main bronchi.
 */

interface PrecomputedLoop {
  pts: THREE.Vector3[];
  tangents: THREE.Vector3[];
  neck: THREE.Vector3;
  length: number;
  sacIndex: number;
}

export class ParticleSystems {
  readonly group = new THREE.Group();
  readonly rbcMesh: THREE.InstancedMesh;
  readonly o2Mesh: THREE.InstancedMesh;
  readonly co2Mesh: THREE.InstancedMesh;
  readonly aeroMesh: THREE.InstancedMesh;

  private loops: PrecomputedLoop[] = [];
  private rbcLoopIdx: Uint16Array;
  private rbcPhase: Float32Array;
  private rbcSpeedJitter: Float32Array;

  private o2Pos: Float32Array;
  private o2Seed: Float32Array;
  private o2Home: Float32Array;
  private o2Off: Float32Array;
  private co2Pos: Float32Array;
  private co2Seed: Float32Array;
  private co2Home: Float32Array;
  private co2Off: Float32Array;
  private aeroPos: Float32Array;
  private aeroAge: Float32Array;
  private aeroVel: Float32Array;

  private o2Max = 3200;
  private co2Max = 1800;
  private rbcMax = 1200;
  private aeroMax = 650;

  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private cVenous = new THREE.Color('#6E1D28');
  private cArterial = new THREE.Color('#D92E27');
  private cHypoxicArterial = new THREE.Color('#9E2530');
  private ductCurve: THREE.CatmullRomCurve3;
  private ductCenters: THREE.Vector3[] = [];
  private bronchInflow: THREE.Vector3[] = [];

  private rngState = 123456789;
  private colorTimer = 0;

  constructor(manifest: SceneManifest, rbcGeometry: THREE.BufferGeometry) {
    this.rngState = manifest.seed || 42017;

    // Precompute capillary loop polylines & tangents for fast per-frame interpolation
    for (const cap of manifest.acinus.capillaries) {
      const neck = new THREE.Vector3(cap.neck[0], cap.neck[1], cap.neck[2]);
      for (const loop of cap.loops) {
        const rawPts = loop.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
        const curve = new THREE.CatmullRomCurve3(rawPts, true, 'centripetal');
        const N = 48;
        const pts: THREE.Vector3[] = [];
        const tangents: THREE.Vector3[] = [];
        for (let k = 0; k < N; k++) {
          const u = k / N;
          pts.push(curve.getPointAt(u));
          tangents.push(curve.getTangentAt(u).normalize());
        }
        this.loops.push({ pts, tangents, neck, length: curve.getLength(), sacIndex: cap.sacIndex });
      }
    }
    if (this.loops.length === 0) {
      // fallback loop so scene never fails
      this.loops.push({ pts: [new THREE.Vector3(0, 1.2, 2.75)], tangents: [new THREE.Vector3(0, 1, 0)], neck: new THREE.Vector3(0, 1.2, 2.75), length: 1, sacIndex: 0 });
    }

    // Alveolar duct curve for advection field
    const ductPts = manifest.acinus.duct_path.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    this.ductCurve = new THREE.CatmullRomCurve3(ductPts, false, 'centripetal');
    for (let i = 0; i < 16; i++) this.ductCenters.push(this.ductCurve.getPointAt(i / 15));
    this.bronchInflow = manifest.acinus.bronchiole_inflow.map((p) => new THREE.Vector3(p[0], p[1], p[2]));

    const rbcGeo = rbcGeometry.clone();
    // Ensure normal orientation and scale fit capillary lumen (radius ~0.0076 inner, RBC radius ~0.0115 too wide? scale slightly)
    rbcGeo.scale(0.74, 0.74, 0.74);

    const rbcMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.02,
      emissive: new THREE.Color('#32060a'),
      emissiveIntensity: 0.45,
    });
    this.rbcMesh = new THREE.InstancedMesh(rbcGeo, rbcMat, this.rbcMax);
    this.rbcMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rbcMesh.frustumCulled = false;
    this.rbcMesh.renderOrder = 2;

    this.rbcLoopIdx = new Uint16Array(this.rbcMax);
    this.rbcPhase = new Float32Array(this.rbcMax);
    this.rbcSpeedJitter = new Float32Array(this.rbcMax);
    for (let i = 0; i < this.rbcMax; i++) {
      this.rbcLoopIdx[i] = i % this.loops.length;
      this.rbcPhase[i] = (i / this.rbcMax + this.rand() * 0.08) % 1;
      this.rbcSpeedJitter[i] = 0.85 + this.rand() * 0.3;
      this.rbcMesh.setColorAt(i, this.cVenous);
    }

    // O2 & CO2 mote geometry (low-poly icosahedra glow with additive blending)
    const o2Geo = new THREE.IcosahedronGeometry(0.0043, 0);
    const o2Mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#FFB833').multiplyScalar(1.05),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.o2Mesh = new THREE.InstancedMesh(o2Geo, o2Mat, this.o2Max);
    this.o2Mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.o2Mesh.frustumCulled = false;
    this.o2Mesh.renderOrder = 7;

    const co2Geo = new THREE.IcosahedronGeometry(0.0040, 0);
    const co2Mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38C8EC').multiplyScalar(1.0),
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.co2Mesh = new THREE.InstancedMesh(co2Geo, co2Mat, this.co2Max);
    this.co2Mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.co2Mesh.frustumCulled = false;
    this.co2Mesh.renderOrder = 7;

    this.o2Pos = new Float32Array(this.o2Max * 3);
    this.o2Seed = new Float32Array(this.o2Max);
    this.o2Home = new Float32Array(this.o2Max * 3);
    this.o2Off = new Float32Array(this.o2Max * 3);
    for (let i = 0; i < this.o2Max; i++) {
      this.spawnO2(i, true);
      this.o2Seed[i] = this.rand() * 100;
    }

    this.co2Pos = new Float32Array(this.co2Max * 3);
    this.co2Seed = new Float32Array(this.co2Max);
    this.co2Home = new Float32Array(this.co2Max * 3);
    this.co2Off = new Float32Array(this.co2Max * 3);
    for (let i = 0; i < this.co2Max; i++) {
      this.spawnCO2(i, true);
      this.co2Seed[i] = this.rand() * 100;
    }

    // Bronchodilator aerosol particles (soft milky-gold instanced spheres)
    const aeroGeo = new THREE.IcosahedronGeometry(0.009, 0);
    const aeroMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#FFE9B8').multiplyScalar(1.3),
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.aeroMesh = new THREE.InstancedMesh(aeroGeo, aeroMat, this.aeroMax);
    this.aeroMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.aeroMesh.frustumCulled = false;
    this.aeroMesh.renderOrder = 8;
    this.aeroMesh.visible = false;

    this.aeroPos = new Float32Array(this.aeroMax * 3);
    this.aeroAge = new Float32Array(this.aeroMax);
    this.aeroVel = new Float32Array(this.aeroMax * 3);
    for (let i = 0; i < this.aeroMax; i++) {
      this.aeroAge[i] = 99; // inactive
    }


    this.group.add(this.rbcMesh, this.o2Mesh, this.co2Mesh, this.aeroMesh);
  }

  private rand(): number {
    // Deterministic Mulberry32 PRNG
    this.rngState |= 0;
    this.rngState = (this.rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(this.rngState ^ (this.rngState >>> 15), 1 | this.rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private spawnO2(i: number, initial = false): void {
    // Home point inside alveolar sac gas lumen (pulled inward from capillary wall toward sac core/duct axis)
    let hx: number, hy: number, hz: number;
    const loop = this.loops[Math.floor(this.rand() * this.loops.length)];
    if (this.rand() < 0.35 || !this.ductCurve) {
      const p = this.ductCurve ? this.ductCurve.getPointAt(this.rand()) : loop.neck;
      hx = p.x; hy = p.y; hz = p.z;
    } else {
      const pt = loop.pts[Math.floor(this.rand() * loop.pts.length)];
      // Sac center lies inward from outer capillary (capillaries wrap around sac outer wall); pull toward loop average inward
      const sacCore = loop.neck.clone().lerp(pt, 0.62);
      hx = sacCore.x + (this.rand() - 0.5) * 0.05;
      hy = sacCore.y + (this.rand() - 0.5) * 0.05;
      hz = sacCore.z + (this.rand() - 0.5) * 0.05;
    }
    const ix = i * 3;
    this.o2Home[ix] = hx; this.o2Home[ix + 1] = hy; this.o2Home[ix + 2] = hz;
    this.o2Off[ix] = (this.rand() - 0.5) * 0.02;
    this.o2Off[ix + 1] = (this.rand() - 0.5) * 0.02;
    this.o2Off[ix + 2] = (this.rand() - 0.5) * 0.02;
    this.o2Pos[ix] = hx + this.o2Off[ix];
    this.o2Pos[ix + 1] = hy + this.o2Off[ix + 1];
    this.o2Pos[ix + 2] = hz + this.o2Off[ix + 2];
    void initial;
  }

  private spawnCO2(i: number, initial = false): void {
    const loop = this.loops[Math.floor(this.rand() * this.loops.length)];
    const pt = loop.pts[Math.floor(this.rand() * loop.pts.length)];
    const ix = i * 3;
    this.co2Home[ix] = pt.x * 0.45 + loop.neck.x * 0.55;
    this.co2Home[ix + 1] = pt.y * 0.45 + loop.neck.y * 0.55;
    this.co2Home[ix + 2] = pt.z * 0.45 + loop.neck.z * 0.55;
    this.co2Off[ix] = 0; this.co2Off[ix + 1] = 0; this.co2Off[ix + 2] = 0;
    this.co2Pos[ix] = this.co2Home[ix];
    this.co2Pos[ix + 1] = this.co2Home[ix + 1];
    this.co2Pos[ix + 2] = this.co2Home[ix + 2];
    void initial;
  }

  private triggerAerosolBurst(): void {
    // Spawn bolus in trachea above carina (Three.js coords: trachea runs from (0, 4.96, 0.14) to carina (0, 4.14, 0.02))
    for (let i = 0; i < this.aeroMax; i++) {
      const r = Math.sqrt(this.rand()) * 0.07;
      const a = this.rand() * Math.PI * 2;
      this.aeroPos[i * 3] = Math.cos(a) * r;
      this.aeroPos[i * 3 + 1] = 4.45 + this.rand() * 0.55;
      this.aeroPos[i * 3 + 2] = 0.06 + Math.sin(a) * r;
      this.aeroAge[i] = this.rand() * 0.6; // staggered release
      this.aeroVel[i * 3] = (this.rand() - 0.5) * 0.06;
      this.aeroVel[i * 3 + 1] = -0.65 - this.rand() * 0.4;
      this.aeroVel[i * 3 + 2] = (this.rand() - 0.5) * 0.06 - 0.02;
    }
    this.aeroMesh.visible = true;
  }

  private lastDoseCount = 0;

  update(summary: PhysiologySummary, elapsed: number, dt: number, quality: QualityTier, sacScales?: Float32Array): void {
    // Quality-dependent active instance counts (single draw call per species regardless)
    const rbcActive = quality === 'high' ? 1200 : quality === 'medium' ? 600 : 300;
    const o2Active = quality === 'high' ? 3200 : quality === 'medium' ? 1900 : 1000;
    const co2Active = quality === 'high' ? 1800 : quality === 'medium' ? 1100 : 600;
    this.rbcMesh.count = rbcActive;
    this.o2Mesh.count = o2Active;
    this.co2Mesh.count = co2Active;

    // ---- 1. RBC transport along capillary curves with oxygenation colour gradient ----
    const perfusionFactor = Math.max(0.25, (summary.cardiacOutputLMin / 5.2) * (summary.heartRate / 68) * 0.5);
    const oxyCapacity = Math.max(0.2, Math.min(1.0, (summary.pao2 - 22) / 70));
    const arrivalOxy = Math.max(0.12, Math.min(1, oxyCapacity * (0.65 + 0.35 * (summary.sao2 / 98))));

    for (let i = 0; i < rbcActive; i++) {
      const loopIdx = this.rbcLoopIdx[i];
      const loop = this.loops[loopIdx];
      const speed = (0.32 / Math.max(0.5, loop.length)) * perfusionFactor * this.rbcSpeedJitter[i];
      this.rbcPhase[i] = (this.rbcPhase[i] + speed * dt) % 1;
      const u = this.rbcPhase[i];
      const N = loop.pts.length;
      const f = u * N;
      const k0 = Math.floor(f) % N;
      const k1 = (k0 + 1) % N;
      const fr = f - Math.floor(f);
      const p0 = loop.pts[k0];
      const p1 = loop.pts[k1];

      // Scale position around neck by current sac scale approximation so RBCs stay in capillaries on inflation
      // Sac scale factor approximated from right/left volumeNorm average at acinus
      const si = loop.sacIndex % (sacScales ? sacScales.length : 20);
      const sacScale = sacScales ? sacScales[si] : (0.80 + summary.lungVolumeFraction * 0.36);
      const nx = loop.neck.x + (p0.x * (1 - fr) + p1.x * fr - loop.neck.x) * sacScale;
      const ny = loop.neck.y + (p0.y * (1 - fr) + p1.y * fr - loop.neck.y) * sacScale;
      const nz = loop.neck.z + (p0.z * (1 - fr) + p1.z * fr - loop.neck.z) * sacScale;

      this.dummy.position.set(nx, ny, nz);
      const tg = loop.tangents[k0];
      this.dummy.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, tg);
      this.dummy.rotateY(u * 25.0 + i);
      this.dummy.updateMatrix();
      this.rbcMesh.setMatrixAt(i, this.dummy.matrix);

      // Periodic colour update (every ~6 frames for CPU economy)
      if ((i + Math.floor(elapsed * 20)) % 6 === 0) {
        // Oxygen saturation rises along capillary transit from u=0.05 to u=0.85
        const uptake = smoothstep(0.05, 0.85, u);
        const localOxy = arrivalOxy * (0.45 + 0.55 * uptake);
        const targetArterial = this.cHypoxicArterial.clone().lerp(this.cArterial, arrivalOxy);
        this.tmpColor.copy(this.cVenous).lerp(targetArterial, Math.min(1, localOxy * 1.05));
        this.rbcMesh.setColorAt(i, this.tmpColor);
      }
    }
    this.rbcMesh.instanceMatrix.needsUpdate = true;
    if (this.rbcMesh.instanceColor) this.rbcMesh.instanceColor.needsUpdate = true;

    // ---- 2. O2 and CO2 advection & gas exchange in acinus ----
    // Alveolar duct airflow direction follows instantaneous Q(t): positive Q pushes O2 into sacs (from bronchiole inflow to duct tip)
    const qFlow = Math.max(-2.2, Math.min(2.2, summary.airflowLs * 2.4));
    // Duct vector from start (bronchiole inflow) to end
    const ductStart = this.ductCenters[0];
    const ductEnd = this.ductCenters[this.ductCenters.length - 1];
    const dux = ductEnd.x - ductStart.x;
    const duy = ductEnd.y - ductStart.y;
    const duz = ductEnd.z - ductStart.z;
    const duLen = Math.hypot(dux, duy, duz) || 1;

    // O2 crossing probability proportional to (PAO2 - PcO2)*D_L diffusing capacity proxy
    const diffusionEff = Math.max(0.2, Math.min(1.2, (this.lastTranspulmonaryFactor(summary))));
    const gradFactor = Math.max(0.04, (summary.pao2 - 32) / 68);
    const crossRate = 0.22 * gradFactor * diffusionEff;

    for (let i = 0; i < o2Active; i++) {
      const ix = i * 3;
      const seed = this.o2Seed[i];
      // Spring-damped advection offset around intraluminal home (bounded excursion ~0.022 units)
      const fx = (dux / duLen) * qFlow * 0.055;
      const fy = (duy / duLen) * qFlow * 0.055;
      const fz = (duz / duLen) * qFlow * 0.055;
      this.o2Off[ix] += (fx - this.o2Off[ix] * 2.4) * dt;
      this.o2Off[ix + 1] += (fy - this.o2Off[ix + 1] * 2.4) * dt;
      this.o2Off[ix + 2] += (fz - this.o2Off[ix + 2] * 2.4) * dt;
      if (this.rand() < crossRate * dt * 2.0) this.spawnO2(i);

      const jx = Math.sin(elapsed * 3.1 + seed) * 0.0045;
      const jy = Math.cos(elapsed * 2.7 + seed * 1.3) * 0.0045;
      const jz = Math.sin(elapsed * 3.7 + seed * 0.7) * 0.0045;
      this.o2Pos[ix] = this.o2Home[ix] + this.o2Off[ix] + jx;
      this.o2Pos[ix + 1] = this.o2Home[ix + 1] + this.o2Off[ix + 1] + jy;
      this.o2Pos[ix + 2] = this.o2Home[ix + 2] + this.o2Off[ix + 2] + jz;

      this.dummy.position.set(this.o2Pos[ix], this.o2Pos[ix + 1], this.o2Pos[ix + 2]);
      this.dummy.scale.setScalar(0.85 + 0.30 * Math.sin(elapsed * 5 + seed));
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.o2Mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.o2Mesh.instanceMatrix.needsUpdate = true;

    // CO2 motes oscillate around intraluminal home and drift toward duct on exhalation (bounded)
    for (let i = 0; i < co2Active; i++) {
      const ix = i * 3;
      const seed = this.co2Seed[i];
      const wash = -qFlow * 0.045;
      this.co2Off[ix] += (-(dux / duLen) * wash - this.co2Off[ix] * 2.2) * dt;
      this.co2Off[ix + 1] += (-(duy / duLen) * wash - this.co2Off[ix + 1] * 2.2) * dt;
      this.co2Off[ix + 2] += (-(duz / duLen) * wash - this.co2Off[ix + 2] * 2.2) * dt;

      this.co2Pos[ix] = this.co2Home[ix] + this.co2Off[ix] + Math.sin(elapsed * 2.9 + seed) * 0.004;
      this.co2Pos[ix + 1] = this.co2Home[ix + 1] + this.co2Off[ix + 1] + Math.cos(elapsed * 3.3 + seed) * 0.004;
      this.co2Pos[ix + 2] = this.co2Home[ix + 2] + this.co2Off[ix + 2] + Math.sin(elapsed * 2.3 + seed * 1.7) * 0.004;

      this.dummy.position.set(this.co2Pos[ix], this.co2Pos[ix + 1], this.co2Pos[ix + 2]);
      this.dummy.scale.setScalar(0.85 + 0.25 * Math.cos(elapsed * 4 + seed));
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.co2Mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.co2Mesh.instanceMatrix.needsUpdate = true;    // ---- 3. Bronchodilator aerosol bolus in trachea & main bronchi ----
    if (summary.bronchodilatorDosesGiven !== this.lastDoseCount || summary.bronchodilatorBurstActive > 0.05) {
      if (summary.bronchodilatorDosesGiven !== this.lastDoseCount) {
        this.lastDoseCount = summary.bronchodilatorDosesGiven;
        this.triggerAerosolBurst();
      }
    }
    if (this.aeroMesh.visible) {
      let anyAlive = false;
      for (let i = 0; i < this.aeroMax; i++) {
        this.aeroAge[i] += dt;
        const age = this.aeroAge[i];
        const ix = i * 3;
        if (age < 4.0) {
          anyAlive = true;
          // Advect down trachea then diverge into left/right main bronchi past carina (y ~ 4.14)
          let vx = this.aeroVel[ix];
          let vy = this.aeroVel[ix + 1];
          let vz = this.aeroVel[ix + 2];
          if (this.aeroPos[ix + 1] < 4.16) {
            // follow main bronchi outward along +/-X with downward taper
            const side = this.aeroPos[ix] >= 0 ? 1 : -1;
            vx += (side * 0.55 - vx) * dt * 4.0;
            vy *= 0.96;
          }
          this.aeroPos[ix] += vx * dt;
          this.aeroPos[ix + 1] += vy * dt;
          this.aeroPos[ix + 2] += vz * dt;
          this.aeroVel[ix] = vx; this.aeroVel[ix + 1] = vy; this.aeroVel[ix + 2] = vz;

          this.dummy.position.set(this.aeroPos[ix], this.aeroPos[ix + 1], this.aeroPos[ix + 2]);
          const fade = age < 0.4 ? age / 0.4 : Math.max(0, 1 - (age - 0.4) / 3.6);
          this.dummy.scale.setScalar(Math.max(0.001, fade * 1.35));
          this.dummy.updateMatrix();
          this.aeroMesh.setMatrixAt(i, this.dummy.matrix);
        } else {
          this.dummy.position.set(0, -100, 0);
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.aeroMesh.setMatrixAt(i, this.dummy.matrix);
        }
      }
      this.aeroMesh.instanceMatrix.needsUpdate = true;
      if (!anyAlive) this.aeroMesh.visible = false;
    }
  }

  private lastTranspulmonaryFactor(s: PhysiologySummary): number {
    // Approximate DLCO factor from transpulmonary compliance surrogate
    return Math.max(0.25, Math.min(1.3, (1 / Math.max(0.02, 0.05 + s.transpulmonaryPressureCmH2O * 0.01)) * 0.06 + 0.45 * s.surfactantValue + 0.25));
  }
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
