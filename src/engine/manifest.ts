export interface GlbOptimizationInfo {
  bytes: number;
  MiB: number;
  triangles: number;
  nodeCount: number;
  hasWebP: boolean;
  hasVertexColors: boolean;
  morphMeshCount: number;
}

export interface AcinusManifest {
  count: number;
  centre_three: number[];
  duct_path: number[][];
  bronchiole_inflow: number[][];
  sac_necks: number[][];
  sac_names: string[];
  macrophages: number[][];
  capillaries: Array<{ neck: number[]; sacIndex: number; loops: number[][][] }>;
  rbc_template: string;
  rbc_radius: number;
}

export interface SceneManifest {
  project: string;
  seed: number;
  lobes: {
    right: string[];
    left: string[];
    all: string[];
    shapeKeys: Record<string, string[]>;
  };
  diaphragm: { name: string; shapeKeys: string[] };
  costovertebralPivots: { left: string; right: string; leftMesh: string; rightMesh: string };
  bonesRoot: string;
  sternum: string;
  spine: string;
  clavicles: string;
  airways: {
    proximal: string;
    cRings: string;
  endoscopeLumen?: string;
    distalLeft: string;
    distalRight: string;
    generations: number;
    branch_segments: number;
    terminal_bronchioles: number;
    flythrough_path: number[][];
    flythrough_radii: number[];
    carina_three: number[];
  };
  vessels: { pulmonaryArteries: string; pulmonaryVeins: string; aorticArch: string };
  acinus: AcinusManifest;
  props: { collar: string };
  heart?: { name: string; coronary: string; shapeKeys: string[]; anchor: number[] };
  anchors: Record<string, number[]>;
  materials: Record<string, string>;
  glbs: Record<string, string>;
  optimizedGlbs?: Record<string, GlbOptimizationInfo>;
}

export type OpticalMode = 'theatre' | 'transillumination' | 'fluorescence';
export type QualityTier = 'high' | 'medium' | 'low';
export type CameraPresetKey = 'overview' | 'macro' | 'flythrough' | 'acinus' | 'subphrenic';

export interface PlacardMetric {
  label: string;
  value: string;
}

export interface PlacardData {
  structureId: string;
  title: string;
  subtitle: string;
  note: string;
  anchorWorld: [number, number, number];
}
