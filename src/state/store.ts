import { create } from 'zustand';
import type { PhysiologyParams, PhysiologySummary, ScenarioKey } from '../sim/types';
import { HEALTHY_PARAMS } from '../sim/scenarios';
import type { CameraPresetKey, OpticalMode, PlacardData, QualityTier } from '../engine/manifest';

export interface EngineBridge {
  setParam: (key: keyof PhysiologyParams, value: number) => void;
  applyScenario: (key: ScenarioKey) => void;
  startFVC: () => void;
  toggleInhaleHold: () => void;
  toggleExhaleHold: () => void;
  togglePneumothorax: () => void;
  placeChestDrain: () => void;
  administerBronchodilator: () => void;
  togglePause: () => void;
  resetHealthy: () => void;
  setCameraPreset: (preset: CameraPresetKey) => void;
  setOpticalMode: (mode: OpticalMode) => void;
  setGhostRibs: (on: boolean) => void;
  setFlythroughProgress: (p: number) => void;
  setFlythroughSpeed: (s: number) => void;
  exitFlythrough: () => void;
  setMuted: (m: boolean) => void;
  clearPlacard: () => void;
  retryLoad: () => void;
}

interface AppState {
  ready: boolean;
  loadProgress: number;
  loadError: string | null;
  simSummary: PhysiologySummary | null;
  uiParams: PhysiologyParams;
  cameraPreset: CameraPresetKey;
  opticalMode: OpticalMode;
  ghostRibs: boolean;
  muted: boolean;
  quality: QualityTier;
  fps: number;
  frames: number;
  drawCalls: number;
  triangles: number;
  activeScenario: ScenarioKey | null;
  helpOpen: boolean;
  labCollapsed: boolean;
  mobileTab: 'ventilate' | 'condition' | 'views';
  mobileSheetOpen: boolean;
  placard: PlacardData | null;
  placardScreen: { x: number; y: number; visible: boolean };
  flythroughProgress: number;
  flythroughSpeed: number;
  audioStatus: 'locked' | 'running' | 'suspended';

  bridge: EngineBridge | null;
  setBridge: (b: EngineBridge | null) => void;
  setLoadState: (patch: Partial<Pick<AppState, 'ready' | 'loadProgress' | 'loadError'>>) => void;
  setSimSnapshot: (s: PhysiologySummary, p: PhysiologyParams) => void;
  setTelemetryMeta: (patch: Partial<Pick<AppState, 'quality' | 'fps' | 'frames' | 'drawCalls' | 'triangles' | 'audioStatus'>>) => void;
  setCameraPresetUI: (p: CameraPresetKey) => void;
  setOpticalModeUI: (m: OpticalMode) => void;
  setGhostRibsUI: (on: boolean) => void;
  setMutedUI: (m: boolean) => void;
  setFlythroughUI: (progress: number, speed?: number) => void;
  setActiveScenarioUI: (k: ScenarioKey | null) => void;
  setPlacard: (p: PlacardData | null) => void;
  setPlacardScreen: (x: number, y: number, visible: boolean) => void;
  toggleHelp: () => void;
  setHelpOpen: (open: boolean) => void;
  setLabCollapsed: (c: boolean) => void;
  setMobileTab: (t: AppState['mobileTab']) => void;
  closeMobileSheet: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  loadProgress: 0,
  loadError: null,
  simSummary: null,
  uiParams: { ...HEALTHY_PARAMS },
  cameraPreset: 'overview',
  opticalMode: 'theatre',
  ghostRibs: true,
  muted: false,
  quality: 'high',
  fps: 60,
  frames: 0,
  drawCalls: 0,
  triangles: 0,
  activeScenario: 'healthy',
  helpOpen: false,
  labCollapsed: false,
  mobileTab: 'ventilate',
  mobileSheetOpen: false,
  placard: null,
  placardScreen: { x: 0, y: 0, visible: false },
  flythroughProgress: 0,
  flythroughSpeed: 0.085,
  audioStatus: 'locked',
  bridge: null,

  setBridge: (b) => set({ bridge: b }),
  setLoadState: (patch) => set(patch),
  setSimSnapshot: (s, p) => set({ simSummary: s, uiParams: { ...p } }),
  setTelemetryMeta: (patch) => set(patch),
  setCameraPresetUI: (p) => set({ cameraPreset: p, placard: null }),
  setOpticalModeUI: (m) => set({ opticalMode: m }),
  setGhostRibsUI: (on) => set({ ghostRibs: on }),
  setMutedUI: (m) => set({ muted: m }),
  setFlythroughUI: (progress, speed) =>
    set((s) => ({ flythroughProgress: progress, flythroughSpeed: speed ?? s.flythroughSpeed })),
  setActiveScenarioUI: (k) => set({ activeScenario: k }),
  setPlacard: (p) => set({ placard: p }),
  setPlacardScreen: (x, y, visible) => set({ placardScreen: { x, y, visible } }),
  toggleHelp: () => set((s) => ({ helpOpen: !s.helpOpen })),
  setHelpOpen: (open) => set({ helpOpen: open }),
  setLabCollapsed: (c) => set({ labCollapsed: c }),
  setMobileTab: (t) =>
    set((s) => ({
      mobileTab: t,
      mobileSheetOpen: !(s.mobileTab === t && s.mobileSheetOpen),
    })),
  closeMobileSheet: () => set({ mobileSheetOpen: false }),
}));

/** Call helper actions through the bridge safely before stage is ready. */
export const actions = {
  setParam: (k: keyof PhysiologyParams, v: number) => useAppStore.getState().bridge?.setParam(k, v),
  applyScenario: (k: ScenarioKey) => {
    useAppStore.getState().setActiveScenarioUI(k);
    useAppStore.getState().bridge?.applyScenario(k);
  },
  startFVC: () => useAppStore.getState().bridge?.startFVC(),
  toggleInhaleHold: () => useAppStore.getState().bridge?.toggleInhaleHold(),
  toggleExhaleHold: () => useAppStore.getState().bridge?.toggleExhaleHold(),
  togglePneumothorax: () => useAppStore.getState().bridge?.togglePneumothorax(),
  placeChestDrain: () => useAppStore.getState().bridge?.placeChestDrain(),
  administerBronchodilator: () => useAppStore.getState().bridge?.administerBronchodilator(),
  togglePause: () => useAppStore.getState().bridge?.togglePause(),
  resetHealthy: () => {
    useAppStore.getState().setActiveScenarioUI('healthy');
    useAppStore.getState().bridge?.resetHealthy();
  },
  setCameraPreset: (p: CameraPresetKey) => {
    useAppStore.getState().setCameraPresetUI(p);
    useAppStore.getState().bridge?.setCameraPreset(p);
  },
  setOpticalMode: (m: OpticalMode) => {
    useAppStore.getState().setOpticalModeUI(m);
    useAppStore.getState().bridge?.setOpticalMode(m);
  },
  setGhostRibs: (on: boolean) => {
    useAppStore.getState().setGhostRibsUI(on);
    useAppStore.getState().bridge?.setGhostRibs(on);
  },
  setMuted: (m: boolean) => {
    useAppStore.getState().setMutedUI(m);
    useAppStore.getState().bridge?.setMuted(m);
  },
  exitFlythrough: () => {
    useAppStore.getState().setCameraPresetUI('macro');
    useAppStore.getState().bridge?.exitFlythrough();
  },
  setFlythroughProgress: (p: number) => {
    useAppStore.getState().setFlythroughUI(p);
    useAppStore.getState().bridge?.setFlythroughProgress(p);
  },
  setFlythroughSpeed: (s: number) => {
    useAppStore.getState().setFlythroughUI(useAppStore.getState().flythroughProgress, s);
    useAppStore.getState().bridge?.setFlythroughSpeed(s);
  },
  clearPlacard: () => {
    useAppStore.getState().setPlacard(null);
    useAppStore.getState().bridge?.clearPlacard();
  },
  retryLoad: () => {
    useAppStore.getState().setLoadState({ loadError: null, loadProgress: 0, ready: false });
    useAppStore.getState().bridge?.retryLoad();
  },
};
