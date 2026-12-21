import type { PhysiologySummary } from '../sim/types';

/**
 * Physiological soundscape synthesized entirely with Web Audio API (zero audio files).
 * Strictly silent until the viewer's first pointer or keyboard gesture:
 * AudioContext is never constructed before a gesture and master gain is zero when muted.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private breathFilter: BiquadFilterNode | null = null;
  private breathGain: GainNode | null = null;
  private wheezeFilter: BiquadFilterNode | null = null;
  private wheezeGain: GainNode | null = null;
  private wheezeOsc: OscillatorNode | null = null;
  private wheezeOscGain: GainNode | null = null;
  private heartBus: GainNode | null = null;

  private muted = false;
  private nextBeatTime = 0;
  private lastSummary: PhysiologySummary | null = null;
  private visibilityHandler: () => void;

  constructor() {
    const unlock = () => {
      this.ensureContext();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });

    this.visibilityHandler = () => {
      if (!this.ctx) return;
      if (document.hidden) {
        void this.ctx.suspend();
      } else if (!this.muted) {
        void this.ctx.resume();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private ensureContext(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.muted && !document.hidden) {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.55;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Generate 4-second seamless pink noise buffer (Paul Kellet filter)
    const length = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.035;
      b6 = white * 0.115926;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    // Airway turbulent breath bandpass path
    const bf = ctx.createBiquadFilter();
    bf.type = 'bandpass';
    bf.frequency.value = 420;
    bf.Q.value = 1.1;
    const bg = ctx.createGain();
    bg.gain.value = 0.0;
    noise.connect(bf);
    bf.connect(bg);
    bg.connect(master);
    this.breathFilter = bf;
    this.breathGain = bg;

    // Wheeze resonant bandpass noise path
    const wf = ctx.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.value = 560;
    wf.Q.value = 14;
    const wg = ctx.createGain();
    wg.gain.value = 0.0;
    noise.connect(wf);
    wf.connect(wg);
    wg.connect(master);
    this.wheezeFilter = wf;
    this.wheezeGain = wg;
    noise.start();

    // Soft musical wheeze harmonic oscillator (kept very low level)
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 540;
    const og = ctx.createGain();
    og.gain.value = 0.0;
    osc.connect(og);
    og.connect(master);
    osc.start();
    this.wheezeOsc = osc;
    this.wheezeOscGain = og;

    // Low-pass heartbeat bus
    const hb = ctx.createGain();
    hb.gain.value = 0.5;
    const hlp = ctx.createBiquadFilter();
    hlp.type = 'lowpass';
    hlp.frequency.value = 130;
    hb.connect(hlp);
    hlp.connect(master);
    this.heartBus = hb;

    this.nextBeatTime = ctx.currentTime + 0.15;
    void ctx.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.55, now, 0.05);
    if (!muted && this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
  }

  get status(): 'locked' | 'running' | 'suspended' {
    if (!this.ctx) return 'locked';
    return this.ctx.state === 'running' ? 'running' : 'suspended';
  }

  update(summary: PhysiologySummary): void {
    this.lastSummary = summary;
    if (!this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const flowAbs = Math.min(2.5, Math.abs(summary.airflowLs));
    const obstruction = Math.max(0, summary.bronchotonus - 0.15) / 0.85;
    const inExpiration = summary.airflowLs < -0.03 || (summary.fvcPhase === 'forced_exhale');

    // Breath sound level tracks flow magnitude; pauses mute breath flow except holds
    const targetBreathGain = summary.paused ? 0.0 : Math.min(0.55, flowAbs * 0.30) * (0.65 + 0.5 * obstruction);
    const targetFreq = 300 + Math.min(500, flowAbs * 160);
    this.breathGain?.gain.setTargetAtTime(targetBreathGain, now, 0.06);
    this.breathFilter?.frequency.setTargetAtTime(targetFreq, now, 0.08);

    // Wheeze tracks expiratory obstruction (450-750 Hz whistle resonance)
    const wheezeActivity = summary.paused ? 0 : inExpiration ? obstruction * Math.min(1, flowAbs * 0.9) : obstruction * 0.12;
    const wheezeFreq = 460 + obstruction * 270;
    this.wheezeFilter?.frequency.setTargetAtTime(wheezeFreq, now, 0.08);
    this.wheezeGain?.gain.setTargetAtTime(wheezeActivity * 0.55, now, 0.07);
    this.wheezeOsc?.frequency.setTargetAtTime(wheezeFreq * 1.003, now, 0.08);
    this.wheezeOscGain?.gain.setTargetAtTime(wheezeActivity * 0.035, now, 0.07);

    // Heartbeat scheduling ahead of currentTime (two-component lub-dub)
    const hr = Math.max(40, summary.heartRate);
    const period = 60 / hr;
    if (this.nextBeatTime < now - 0.5) this.nextBeatTime = now + 0.05;
    while (this.nextBeatTime < now + 0.2) {
      this.scheduleHeartbeat(this.nextBeatTime, period);
      this.nextBeatTime += period;
    }
  }

  private scheduleHeartbeat(t: number, period: number): void {
    const ctx = this.ctx;
    const bus = this.heartBus;
    if (!ctx || !bus) return;

    const makeThump = (start: number, f0: number, f1: number, peak: number, dur: number) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0, start);
      osc.frequency.exponentialRampToValueAtTime(f1, start + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(peak, start + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(g);
      g.connect(bus);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };
    makeThump(t, 72, 44, 0.32, 0.12);
    makeThump(t + period * 0.27, 62, 38, 0.22, 0.10);
  }
}
