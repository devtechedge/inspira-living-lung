import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { PhysiologySummary } from '../sim/types';
import type { OpticalMode, QualityTier, SceneManifest } from './manifest';
import { createSharedUniforms, patchMaterial, type SharedUniforms } from './materials';

function assetUrl(rel: string): string {
  const base = import.meta.env.BASE_URL || './';
  const normalized = base.endsWith('/') ? base : base + '/';
  return normalized + rel;
}

export interface RigCallbacks {
  onProgress: (fraction: number) => void;
}

export class AnatomyRig {
  readonly root = new THREE.Group();
  readonly manifest: SceneManifest;
  readonly uniforms: SharedUniforms = createSharedUniforms();
  readonly pickables: THREE.Object3D[] = [];

  private lobeMeshes: Record<string, THREE.Mesh[]> = {};
  private diaphragmMeshes: THREE.Mesh[] = [];
  private heartMeshes: THREE.Mesh[] = [];
  private pivotL: THREE.Object3D | null = null;
  private pivotR: THREE.Object3D | null = null;
  private sternumNode: THREE.Object3D | null = null;
  private sternumBaseY = 0;
  private boneGroup: THREE.Object3D | null = null;
  private boneMaterials: THREE.MeshPhysicalMaterial[] = [];
  private pleuraMaterials: THREE.MeshPhysicalMaterial[] = [];
  private endoLumen: THREE.Object3D | null = null;
  private flyHiddenNodes: THREE.Object3D[] = [];
  private flyMode = false;
  private capillaryMaterials: THREE.MeshPhysicalMaterial[] = [];

  private sacMeshes: THREE.Mesh[] = [];
  readonly sacScaleFactors = new Float32Array(20).fill(1);
  private macrophageMeshes: THREE.Mesh[] = [];
  private macrophageBases: THREE.Vector3[] = [];

  private rbcGeometry: THREE.BufferGeometry | null = null;
  private ghostRibsState = true;
  private opticalModeState: OpticalMode = 'theatre';
  private curFluorescence = 0;
  private curTransillum = 0;
  private curTheatre = 1;

  constructor(manifest: SceneManifest) {
    this.manifest = manifest;
  }

  async load(loader: GLTFLoader, cb: RigCallbacks): Promise<void> {
    const names = ['thorax', 'airways', 'vasculature', 'acinus', 'props'];
    const loaded: Record<string, THREE.Group> = {};
    let done = 0;
    let bytesLoaded = 0;
    const expectedTotalBytes = 9.86 * 1048576;

    await Promise.all(
      names.map(async (key) => {
        const file = this.manifest.glbs[key] || `${key}.glb`;
        const gltf = await loader.loadAsync(assetUrl(`assets/${file}`), (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            // approximate aggregate progress across files
          }
        });
        loaded[key] = gltf.scene;
        done += 1;
        bytesLoaded += (this.manifest.optimizedGlbs?.[file]?.bytes ?? expectedTotalBytes / 5);
        cb.onProgress(Math.min(0.98, done / names.length * 0.95));
        void bytesLoaded;
      }),
    );

    // Verify manifest contract nodes exist (using forgiving lookup for multi-primitive splits)
    for (const lobeName of this.manifest.lobes.all) {
      const meshes = findMeshes(loaded.thorax, lobeName);
      if (!meshes.length) throw new Error(`Manifest contract violation: missing lobe mesh "${lobeName}" in thorax.glb`);
      this.lobeMeshes[lobeName] = meshes;
      meshes.forEach((m) => this.tagInspect(m, lobeName.startsWith('Lung_R') ? 'lung_right' : 'lung_left'));
    }

    this.diaphragmMeshes = findMeshes(loaded.thorax, this.manifest.diaphragm.name);
    if (!this.diaphragmMeshes.length) throw new Error('Missing diaphragm mesh');
    this.diaphragmMeshes.forEach((m) => this.tagInspect(m, 'diaphragm'));

    if (this.manifest.heart) {
      this.heartMeshes = findMeshes(loaded.thorax, this.manifest.heart.name);
      this.heartMeshes.forEach((m) => this.tagInspect(m, 'heart'));
      const corNode = findNode(loaded.thorax, this.manifest.heart.coronary);
      if (corNode) corNode.traverse((o) => { if ((o as THREE.Mesh).isMesh) this.tagInspect(o, 'heart'); });
    }

    this.pivotL = findNode(loaded.thorax, this.manifest.costovertebralPivots.left);
    this.pivotR = findNode(loaded.thorax, this.manifest.costovertebralPivots.right);
    this.sternumNode = findNode(loaded.thorax, this.manifest.sternum);
    if (this.sternumNode) this.sternumBaseY = this.sternumNode.position.y;
    this.boneGroup = findNode(loaded.thorax, this.manifest.bonesRoot) ?? null;

    // Tag ribs/spine/clavicles for inspection and material tuning
    const tagBoneNode = (n: THREE.Object3D | null) => {
      if (!n) return;
      n.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          this.tagInspect(child, 'thorax_bone');
        }
      });
    };
    tagBoneNode(this.pivotL);
    tagBoneNode(this.pivotR);
    tagBoneNode(this.boneGroup);
    tagBoneNode(this.sternumNode);

    // Airway tags
    for (const n of [this.manifest.airways.proximal, this.manifest.airways.cRings, this.manifest.airways.distalLeft, this.manifest.airways.distalRight]) {
      const node = findNode(loaded.airways, n);
      if (!node) throw new Error(`Missing airway node ${n}`);
      node.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) this.tagInspect(c, c.name.includes('CRing') || n === this.manifest.airways.cRings ? 'cartilage' : 'airway');
      });
    }

    // Vessel tags
    for (const n of Object.values(this.manifest.vessels)) {
      const node = findNode(loaded.vasculature, n);
      if (node) {
        node.traverse((c) => {
          if ((c as THREE.Mesh).isMesh) this.tagInspect(c, n === this.manifest.vessels.aorticArch ? 'aorta' : 'vessel');
        });
      }
    }

    // Acinus tags & references
    for (const sacName of this.manifest.acinus.sac_names) {
      const ms = findMeshes(loaded.acinus, sacName);
      ms.forEach((m) => {
        this.sacMeshes.push(m);
        this.tagInspect(m, 'acinus');
      });
    }
    for (const n of ['Alveolar_Duct', 'Capillary_Network', 'Alveolar_Pores', 'TypeII_Pneumocytes']) {
      const node = findNode(loaded.acinus, n);
      if (node) node.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          this.tagInspect(c, n === 'Capillary_Network' ? 'vessel' : 'acinus');
        }
      });
    }
    for (let i = 0; i < 3; i++) {
      const node = findNode(loaded.acinus, `Macrophage_${i}`);
      const ms = node ? collectMeshes(node) : [];
      if (ms[0]) {
        this.macrophageMeshes.push(ms[0]);
        const base = this.manifest.acinus.macrophages[i];
        this.macrophageBases.push(new THREE.Vector3(base[0], base[1], base[2]));
        this.tagInspect(ms[0], 'macrophage');
      }
    }

    // RBC template geometry extraction & hiding
    const rbcNode = findNode(loaded.acinus, this.manifest.acinus.rbc_template);
    if (rbcNode) {
      const rbcMeshes = collectMeshes(rbcNode);
      if (rbcMeshes.length) this.rbcGeometry = rbcMeshes[0].geometry.clone();
      rbcNode.traverse((o) => { o.visible = false; });
      rbcNode.visible = false;
    }

    // Add all GLB scene graphs into rig root
    for (const key of names) {
      this.root.add(loaded[key]);
    }

    this.configureMaterials();
    this.tagInspect(findNode(loaded.props, this.manifest.props.collar), 'collar');
    cb.onProgress(1);
  }

  getRbcGeometry(): THREE.BufferGeometry | null {
    return this.rbcGeometry;
  }

  private tagInspect(obj: THREE.Object3D | null | undefined, id: string): void {
    if (!obj) return;
    obj.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.userData.inspectId = id;
        this.pickables.push(o);
      }
    });
  }

  private configureMaterials(): void {
    const seen = new Set<THREE.Material>();
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      // alias airwayData attribute from COLOR_0 for shaders
      if (mesh.geometry.attributes.color && !mesh.geometry.attributes.airwayData) {
        const src = mesh.geometry.attributes.color;
        const arr = new Float32Array(src.count * 3);
        for (let i = 0; i < src.count; i++) {
          arr[i * 3] = src.getX(i);
          arr[i * 3 + 1] = src.getY(i);
          arr[i * 3 + 2] = src.getZ(i);
        }
        mesh.geometry.setAttribute('airwayData', new THREE.BufferAttribute(arr, 3));
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (seen.has(mat)) continue;
        seen.add(mat);
        const m = mat as THREE.MeshPhysicalMaterial;
        if (!m.isMeshStandardMaterial) continue;

        if ('envMapIntensity' in m) m.envMapIntensity = 1.05;
        const name = m.name || '';

        if (name.includes('Pleura')) {
          m.transparent = true;
          m.opacity = 1.0;
          m.depthWrite = false;
          m.roughness = 0.42;
          m.metalness = 0;
          m.envMapIntensity = 0.55;
          if (m.normalScale) m.normalScale.setScalar(0.25);
          m.side = THREE.FrontSide;
          patchMaterial(m, 'pleura', this.uniforms);
          this.pleuraMaterials.push(m);
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          mesh.renderOrder = 8;
        } else if (name.includes('Lumen')) {
          m.roughness = 0.66;
          m.roughnessMap = null;
          m.metalness = 0;
          m.envMapIntensity = 0.10;
          if (m.normalScale) m.normalScale.setScalar(0.18);
          m.color.set('#f4d6ce');
          m.side = THREE.DoubleSide;
          patchMaterial(m, 'airway_inner', this.uniforms, true);
          mesh.castShadow = false;
          mesh.receiveShadow = true;
        } else if (name.includes('Mucosa')) {
          m.roughness = 0.38;
          m.metalness = 0;
          if (m.normalScale) m.normalScale.setScalar(0.45);
          m.envMapIntensity = 0.7;
          m.side = THREE.DoubleSide;
          patchMaterial(m, 'airway_outer', this.uniforms, true);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        } else if (name.includes('Cartilage')) {
          m.color.multiplyScalar(0.78);
          m.roughness = 0.34;
          m.envMapIntensity = 0.55;
          patchMaterial(m, 'cartilage', this.uniforms);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        } else if (name.includes('Diaphragm')) {
          m.roughness = 0.34;
          m.side = THREE.DoubleSide;
          patchMaterial(m, 'tissue', this.uniforms);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        } else if (name.includes('Bone')) {
          m.color.multiplyScalar(0.52);
          m.roughness = 0.58;
          m.envMapIntensity = 0.5;
          m.side = THREE.FrontSide;
          patchMaterial(m, 'bone', this.uniforms);
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          if (!this.boneMaterials.includes(m)) this.boneMaterials.push(m);
        } else if (name.includes('Artery') || name.includes('Aorta')) {
          m.roughness = 0.24;
          m.transparent = false;
          patchMaterial(m, 'vessel', this.uniforms);
          mesh.castShadow = false;
          mesh.receiveShadow = true;
        } else if (name.includes('Vein')) {
          m.roughness = 0.30;
          m.color.set('#3c6b96');
          m.envMapIntensity = 0.6;
          patchMaterial(m, 'vessel', this.uniforms);
          mesh.castShadow = false;
        } else if (name.includes('Titanium')) {
          m.metalness = 0.82;
          m.color.set('#626973');
          m.roughness = 0.42;
          m.envMapIntensity = 0.48;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        } else if (name.includes('Myocardium')) {
          m.roughness = 0.23;
          patchMaterial(m, 'tissue', this.uniforms);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        } else if (name.includes('Alveolus')) {
          m.roughness = 0.38;
          m.envMapIntensity = 0.55;
          m.metalness = 0;
          m.side = THREE.DoubleSide;
          patchMaterial(m, 'alveolus', this.uniforms);
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          mesh.renderOrder = 1;
        } else if (name.includes('Capillary')) {
          m.transparent = true;
          m.opacity = 0.42;
          m.depthWrite = false;
          m.roughness = 0.16;
          m.side = THREE.DoubleSide;
          patchMaterial(m, 'capillary', this.uniforms);
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          mesh.renderOrder = 5;
          this.capillaryMaterials.push(m);
        } else if (name.includes('Pneumocyte')) {
          m.roughness = 0.35;
          patchMaterial(m, 'tissue', this.uniforms);
        } else if (name.includes('Macrophage')) {
          m.roughness = 0.30;
          patchMaterial(m, 'tissue', this.uniforms);
        } else if (name.includes('RBC')) {
          m.roughness = 0.24;
        }
      }
    });

    // Endoscope-only continuous lumen (hidden in external views; replaces junction meshes inside bronchoscopy)
    this.root.traverse((o) => {
      if (o.name === (this.manifest.airways.endoscopeLumen || 'Endoscope_Lumen')) {
        this.endoLumen = o;
        o.visible = false;
      }
    });
    const flyHideExact = new Set([
      this.manifest.airways.proximal,
      this.manifest.airways.cRings,
      this.manifest.airways.distalLeft,
      this.manifest.airways.distalRight,
      'Pulmonary_Arteries',
      'Pulmonary_Veins',
      'Aortic_Arch',
    ]);
    this.root.traverse((o) => {
      const clean = o.name.replace(/_\d+$/, '');
      if (flyHideExact.has(o.name) || flyHideExact.has(clean)) {
        if (!this.flyHiddenNodes.includes(o)) this.flyHiddenNodes.push(o);
      }
    });

    // Bone meshes also include cartilage children on multi-slot mesh; ensure all rib materials ghosted cleanly
    this.setGhostRibs(this.ghostRibsState);
  }

  setFlythroughMode(on: boolean): void {
    if (this.flyMode === on) return;
    this.flyMode = on;
    if (this.endoLumen) this.endoLumen.visible = on;
    for (const n of this.flyHiddenNodes) n.visible = !on;
  }

  setGhostRibs(on: boolean): void {
    this.ghostRibsState = on;
    for (const m of this.boneMaterials) {
      m.transparent = on;
      m.opacity = on ? 0.13 : 1.0;
      m.depthWrite = !on;
      m.needsUpdate = true;
    }
    // Rib cartilage material (Mat_Cartilage on Rib_Cage meshes) also ghosted when ghostRibs on
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.name.startsWith('Rib_Cage')) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        const p = mat as THREE.MeshPhysicalMaterial;
        if (!p.name.includes('Cartilage')) continue;
        p.transparent = on;
        p.opacity = on ? 0.11 : 1.0;
        p.side = THREE.FrontSide;
        p.depthWrite = !on;
        p.needsUpdate = true;
      }
      mesh.castShadow = !on;
      mesh.renderOrder = on ? 6 : 0;
    });
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !(mesh.name.startsWith('Rib_Bones') || mesh.name.startsWith('Rib_Cart'))) return;
      mesh.renderOrder = on ? 6 : 0;
    });
    if (this.boneGroup) {
      this.boneGroup.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = !on;
          m.renderOrder = on ? 6 : 0;
        }
      });
    }
  }

  setOpticalMode(mode: OpticalMode): void {
    this.opticalModeState = mode;
  }

  update(summary: PhysiologySummary, elapsed: number, dt: number, quality: QualityTier): void {
    void quality;
    // Smooth optical uniform crossfade over ~0.5s
    const targetF = this.opticalModeState === 'fluorescence' ? 1 : 0;
    const targetT = this.opticalModeState === 'transillumination' ? 1 : 0;
    const targetTh = this.opticalModeState === 'theatre' ? 1 : 0;
    const k = 1 - Math.exp(-dt * 5.0);
    this.curFluorescence += (targetF - this.curFluorescence) * k;
    this.curTransillum += (targetT - this.curTransillum) * k;
    this.curTheatre += (targetTh - this.curTheatre) * k;

    this.uniforms.uFluorescence.value = this.curFluorescence;
    this.uniforms.uTransillum.value = this.curTransillum;
    this.uniforms.uTheatreMix.value = this.curTheatre;
    this.uniforms.uBronchotonus.value = summary.bronchotonus;
    this.uniforms.uPulse.value = summary.plethValue;
    this.uniforms.uTime.value = elapsed;
    this.uniforms.uPAO2Norm.value = Math.max(0.15, Math.min(1.0, (summary.pao2 - 28) / 85));

    // Pleura opacity adapts by optical mode
    const pleuraOpacity = 1.0;
    for (const pm of this.pleuraMaterials) pm.opacity = pleuraOpacity;

    // 1. Rib costovertebral pivots: bucket-handle lateral + pump-handle anterior motion driven by compartment volumes
    const lBreath = summary.leftVolumeNorm - 0.30;
    const rBreath = summary.rightVolumeNorm - 0.30;
    if (this.pivotL) {
      this.pivotL.rotation.set(-0.085 * lBreath, 0, 0.13 * lBreath);
      const sx = 1 + 0.055 * lBreath;
      this.pivotL.scale.set(sx, 1 + 0.02 * lBreath, 1 + 0.04 * lBreath);
    }
    if (this.pivotR) {
      this.pivotR.rotation.set(-0.085 * rBreath, 0, -0.13 * rBreath);
      const sx = 1 + 0.055 * rBreath;
      this.pivotR.scale.set(sx, 1 + 0.02 * rBreath, 1 + 0.04 * rBreath);
    }
    // Sternum pump-handle elevation
    if (this.sternumNode) {
      const avgB = 0.5 * (lBreath + rBreath);
      this.sternumNode.position.y = this.sternumBaseY + avgB * 0.045;
      this.sternumNode.rotation.x = -avgB * 0.05;
    }

    // 2. Diaphragm Inhale_Dome morph driven by simulated lung volume fraction
    const domeInf = Math.max(0, Math.min(1, (summary.lungVolumeFraction - 0.18) / 0.72));
    for (const m of this.diaphragmMeshes) {
      if (m.morphTargetDictionary && m.morphTargetInfluences) {
        const idx = m.morphTargetDictionary['Inhale_Dome'];
        if (idx !== undefined) m.morphTargetInfluences[idx] = domeInf;
      }
    }

    // 3. Lobe Inflate / Deflate morphs per lobe
    const setMorphs = (meshList: THREE.Mesh[], inflateW: number, deflateW: number) => {
      for (const m of meshList) {
        if (!m.morphTargetDictionary || !m.morphTargetInfluences) continue;
        const ii = m.morphTargetDictionary['Inflate'];
        const di = m.morphTargetDictionary['Deflate'];
        if (ii !== undefined) m.morphTargetInfluences[ii] = Math.max(0, Math.min(1.2, inflateW));
        if (di !== undefined) m.morphTargetInfluences[di] = Math.max(0, Math.min(1, deflateW));
      }
    };
    const lInf = Math.max(0, (summary.leftVolumeNorm - 0.28) * 1.25);
    const rInf = Math.max(0, (summary.rightVolumeNorm - 0.28) * 1.25);
    for (const name of this.manifest.lobes.right) setMorphs(this.lobeMeshes[name] || [], rInf, Math.min(1, summary.rightCollapse * 1.25));
    for (const name of this.manifest.lobes.left) setMorphs(this.lobeMeshes[name] || [], lInf, Math.min(1, summary.leftCollapse * 1.25));

    // 3b. Heart systole morph: ventricular contraction & apical twist during systolic phase of cardiac cycle
    const cp = summary.cardiacPhase;
    const systole = cp < 0.34 ? Math.sin((cp / 0.34) * Math.PI) : 0;
    for (const m of this.heartMeshes) {
      if (m.morphTargetDictionary && m.morphTargetInfluences) {
        const si = m.morphTargetDictionary['Systole'];
        if (si !== undefined) m.morphTargetInfluences[si] = Math.max(0, systole * 0.95);
      }
    }

    // 4. Alveolar sac dynamic scaling: transmural pressure + hysteresis + surfactant-dependent desynchronisation/atelectasis
    const flowNorm = Math.max(-1, Math.min(1, summary.airflowLs * 1.8));
    const baseFill = Math.max(0.55, Math.min(1.28, 0.80 + summary.lungVolumeFraction * 0.36));
    const surf = summary.surfactantValue;
    const atel = summary.atelectasisFraction;
    for (let i = 0; i < this.sacMeshes.length; i++) {
      const mesh = this.sacMeshes[i];
      // Per-sac deterministic phase offset (hash) creates realistic phase dispersion at low surfactant
      const phaseOffset = Math.sin(i * 12.9898) * 3.14159;
      const desync = (1 - surf) * 0.32 * Math.sin(elapsed * 2.4 + phaseOffset) + flowNorm * (0.03 + 0.08 * (1 - surf));
      // Sac-scale hysteresis lags behind pleural pressure
      const hystLag = (1 - surf) * 0.07 * Math.cos(elapsed * 1.9 + phaseOffset * 0.5);
      const isWeakSac = ((i * 37) % 20) / 20 < atel ? 1 : 0;
      // End-expiratory collapse when surfactant low: flowNorm negative -> alveolar pressure drops -> weak sacs collapse
      const endExpFactor = Math.max(0, -flowNorm) * (isWeakSac * atel * 2.8);
      const s = Math.max(0.38, baseFill * (1 + desync + hystLag) * (1 - 0.52 * Math.min(1, endExpFactor)));
      mesh.scale.setScalar(s);
      if (i < this.sacScaleFactors.length) this.sacScaleFactors[i] = s;
    }

    // 5. Macrophage slow patrol inside alveolar sacs
    for (let i = 0; i < this.macrophageMeshes.length; i++) {
      const m = this.macrophageMeshes[i];
      const base = this.macrophageBases[i];
      const t = elapsed * 0.45 + i * 2.1;
      m.position.set(
        base.x + Math.cos(t) * 0.018,
        base.y + Math.sin(t * 1.3) * 0.014,
        base.z + Math.sin(t * 0.8) * 0.016,
      );
      const ps = 1 + 0.10 * Math.sin(elapsed * 2.1 + i);
      m.scale.setScalar(ps);
    }

    // Capillary perfusion intensity tied to cardiac output
    const perfNorm = Math.max(0.4, Math.min(1.5, summary.cardiacOutputLMin / 5.2));
    for (const cm of this.capillaryMaterials) {
      cm.opacity = (this.opticalModeState === 'fluorescence' ? 0.32 : 0.42) * Math.min(1.3, 0.7 + 0.3 * perfNorm);
    }
  }
}

export function findNode(root: THREE.Object3D, name: string): THREE.Object3D | null {
  const exact = root.getObjectByName(name);
  if (exact) return exact;
  let found: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!found && o.name.startsWith(name)) found = o;
  });
  return found;
}

export function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

export function findMeshes(root: THREE.Object3D, name: string): THREE.Mesh[] {
  const node = findNode(root, name);
  return node ? collectMeshes(node) : [];
}
