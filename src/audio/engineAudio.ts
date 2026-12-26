/**
 * Web Audio API procedural F1 Internal-Combustion Engine Synthesizer.
 * Features:
 * - Multi-oscillator combustion bank (Sawtooth + detuned Square + Sub-Sawtooth)
 * - Soft-clipping WaveShaperNode saturation + dual resonant Lowpass/Bandpass exhaust filters
 * - Bandpass-filtered White Noise high-pressure exhaust gas rush
 * - Independent 1-8 gear RPM calculation with 25-30% upshift frequency drops & 40ms ignition-cut dips
 * - Choppy low-frequency mechanical idle pulse ("突突突")
 * - Lift-off & downshift exhaust backfire crackle/pop bursts ("噼啪")
 */

const GEAR_SPEED_BOUNDS = [0, 82, 128, 170, 210, 248, 282, 312, 340];

export class F1EngineAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private shiftCutGain: GainNode | null = null;
  private preDriveGain: GainNode | null = null;

  private oscSaw: OscillatorNode | null = null;
  private oscSquare: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private idleLfo: OscillatorNode | null = null;
  private idleLfoDepth: GainNode | null = null;

  private engineLowpass: BiquadFilterNode | null = null;
  private engineBandpass: BiquadFilterNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;

  private isStarted = false;
  private isMuted = false;
  private lastGear = 0;
  private lastThrottle = 0;
  private lastBackfireTime = 0;
  private lastCollisionTime = 0;

  private init() {
    if (this.ctx) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master output & dedicated shift-cut envelope node (never overwritten by per-frame update)
    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.0001;

    const shiftCutGain = ctx.createGain();
    shiftCutGain.gain.value = 1.0;

    // Pre-saturation drive + idle modulation target
    const preDriveGain = ctx.createGain();
    preDriveGain.gain.value = 0.9;

    // Asymmetric soft-clipping WaveShaperNode for gritty internal-combustion rasp
    const shaper = ctx.createWaveShaper();
    const samples = 512;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      // Asymmetric tanh-like saturation adds both even & odd combustion harmonics
      const driven = x * 3.4 + 0.14 * x * x;
      curve[i] = Math.tanh(driven);
    }
    shaper.curve = curve;
    shaper.oversample = '2x';

    // Dual exhaust filter network: resonant Lowpass body + resonant Bandpass megaphone bark
    const engineLowpass = ctx.createBiquadFilter();
    engineLowpass.type = 'lowpass';
    engineLowpass.frequency.value = 650;
    engineLowpass.Q.value = 2.6;

    const engineBandpass = ctx.createBiquadFilter();
    engineBandpass.type = 'bandpass';
    engineBandpass.frequency.value = 720;
    engineBandpass.Q.value = 1.7;

    const lpMix = ctx.createGain();
    lpMix.gain.value = 0.72;
    const bpMix = ctx.createGain();
    bpMix.gain.value = 0.42;

    // 1. Primary combustion sawtooth
    const oscSaw = ctx.createOscillator();
    oscSaw.type = 'sawtooth';
    oscSaw.frequency.value = 72;
    const sawGain = ctx.createGain();
    sawGain.gain.value = 0.42;

    // 2. Gritty detuned square overtone (mechanical valvetrain / exhaust bite)
    const oscSquare = ctx.createOscillator();
    oscSquare.type = 'square';
    oscSquare.frequency.value = 108;
    const sqGain = ctx.createGain();
    sqGain.gain.value = 0.22;

    // 3. Sub-harmonic sawtooth for deep chesty low-end growl & idle thump
    const oscSub = ctx.createOscillator();
    oscSub.type = 'sawtooth';
    oscSub.frequency.value = 36;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.34;

    // 4. Choppy idle cam/misfire pulse LFO ("突突突" at stationary idle)
    const idleLfo = ctx.createOscillator();
    idleLfo.type = 'triangle';
    idleLfo.frequency.value = 17.5;
    const idleLfoDepth = ctx.createGain();
    idleLfoDepth.gain.value = 0.28;
    idleLfo.connect(idleLfoDepth).connect(preDriveGain.gain);

    // 5. Bandpass-filtered White Noise for high-pressure exhaust gas rush
    const bufferSize = Math.floor(ctx.sampleRate * 2.0);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 950;
    noiseFilter.Q.value = 1.05;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.02;

    // Wire oscillator bank -> preDrive -> soft-clip shaper -> dual filters -> shiftCut -> master
    oscSaw.connect(sawGain).connect(preDriveGain);
    oscSquare.connect(sqGain).connect(preDriveGain);
    oscSub.connect(subGain).connect(preDriveGain);

    preDriveGain.connect(shaper);
    shaper.connect(engineLowpass).connect(lpMix).connect(shiftCutGain);
    shaper.connect(engineBandpass).connect(bpMix).connect(shiftCutGain);

    // Wire exhaust airflow noise -> shiftCut -> master
    noiseSrc.connect(noiseFilter).connect(noiseGain).connect(shiftCutGain);

    shiftCutGain.connect(masterGain).connect(ctx.destination);

    oscSaw.start();
    oscSquare.start();
    oscSub.start();
    idleLfo.start();
    noiseSrc.start();

    this.masterGain = masterGain;
    this.shiftCutGain = shiftCutGain;
    this.preDriveGain = preDriveGain;
    this.oscSaw = oscSaw;
    this.oscSquare = oscSquare;
    this.oscSub = oscSub;
    this.idleLfo = idleLfo;
    this.idleLfoDepth = idleLfoDepth;
    this.engineLowpass = engineLowpass;
    this.engineBandpass = engineBandpass;
    this.noiseBuffer = noiseBuffer;
    this.noiseFilter = noiseFilter;
    this.noiseGain = noiseGain;
    this.isStarted = true;
  }

  public unlock() {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (this.masterGain && this.ctx && muted) {
      this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
    }
  }

  /**
   * Compute a distinct per-gear RPM curve so every upshift (1 -> 8) drops frequency
   * cleanly by ~25-30% before climbing back to redline.
   */
  private computeAudioRpm(
    telemetryRpm: number,
    speed: number,
    gear: number,
    throttle: number
  ): number {
    if (gear === -1) {
      // Reverse gear: 4,600 -> 10,600 RPM across 0..100 km/h
      const revRatio = Math.min(1, Math.max(0, speed / 100));
      return 4600 + revRatio * 6000;
    }
    if (gear <= 0 || (speed < 1.5 && throttle < 0.08)) {
      // Stationary idle or staging rev
      return Math.max(3800, Math.min(13500, telemetryRpm));
    }
    const g = Math.min(8, Math.max(1, gear));
    const lowSpeed = GEAR_SPEED_BOUNDS[g - 1];
    const highSpeed = GEAR_SPEED_BOUNDS[g];
    const ratio = Math.min(
      1,
      Math.max(0, (speed - lowSpeed) / Math.max(1, highSpeed - lowSpeed))
    );
    // Gear 1 climbs from 5,400 -> 14,900; Gears 2..8 drop ~27-30% to ~10,400 -> 15,000
    const shiftDropBase = g === 1 ? 5400 : 10100 + (g - 2) * 140;
    const redline = 14950;
    return shiftDropBase + ratio * (redline - shiftDropBase);
  }

  /**
   * Update combustion sound parameters every animation frame from telemetry.
   */
  public update(rpm: number, speed: number, throttle: number, gear: number) {
    if (!this.isStarted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    if (this.isMuted) {
      this.masterGain.gain.setTargetAtTime(0.0001, now, 0.05);
      return;
    }

    const audioRpm = this.computeAudioRpm(rpm, speed, gear, throttle);
    const rpmNorm = Math.min(1, Math.max(0, (audioRpm - 3800) / 11200));
    const speedNorm = Math.min(1, speed / 336);
    const isIdling = speed < 2.5 && throttle < 0.08;

    // Detect upshift / downshift for crisp pitch snap & 40ms ignition cut
    const isUpshift = gear > this.lastGear && gear > 1 && this.lastGear >= 1;
    const isDownshift = gear < this.lastGear && gear >= 1 && this.lastGear > 1;
    const isLiftOff =
      this.lastThrottle > 0.42 && throttle < 0.14 && speed > 75 && gear >= 1;

    // Combustion firing fundamental: deep 56 Hz idle -> roaring 365 Hz redline (no EV whine)
    const baseFreq = 54 + Math.pow(rpmNorm, 1.08) * 315;

    if (isUpshift) {
      // Instant crisp frequency drop on upshift so the 25-30% RPM step is unmistakable
      this.oscSaw?.frequency.setValueAtTime(baseFreq, now);
      this.oscSquare?.frequency.setValueAtTime(baseFreq * 1.503, now);
      this.oscSub?.frequency.setValueAtTime(baseFreq * 0.502, now);
      this.triggerUpshiftCut();
    } else {
      const freqTau = isDownshift ? 0.014 : 0.024;
      this.oscSaw?.frequency.setTargetAtTime(baseFreq, now, freqTau);
      this.oscSquare?.frequency.setTargetAtTime(baseFreq * 1.503, now, freqTau);
      this.oscSub?.frequency.setTargetAtTime(baseFreq * 0.502, now, freqTau);
    }

    // Choppy idle pulse ("突突突") fades out smoothly as RPM climbs off idle
    const idleFactor = isIdling ? 1.0 : Math.max(0, 1 - rpmNorm * 3.8);
    this.idleLfo?.frequency.setTargetAtTime(16.5 + rpmNorm * 14, now, 0.05);
    this.idleLfoDepth?.gain.setTargetAtTime(idleFactor * 0.42, now, 0.05);

    // Pre-drive saturation increases under throttle for aggressive combustion bite
    const drive = 0.72 + throttle * 0.65 + rpmNorm * 0.35;
    this.preDriveGain?.gain.setTargetAtTime(drive, now, 0.03);

    // Open resonant exhaust filters dynamically with RPM & throttle
    const lpCutoff = isIdling
      ? 310
      : 360 + rpmNorm * 1950 + throttle * 950;
    const bpCenter = isIdling
      ? 240
      : 420 + rpmNorm * 1350 + throttle * 320;
    this.engineLowpass?.frequency.setTargetAtTime(lpCutoff, now, 0.028);
    this.engineBandpass?.frequency.setTargetAtTime(bpCenter, now, 0.028);

    // High-pressure exhaust white-noise rush opens with throttle & RPM
    const noiseCutoff = 520 + rpmNorm * 1800 + throttle * 1100;
    const noiseVol = isIdling
      ? 0.014
      : 0.022 + throttle * 0.095 + rpmNorm * 0.055 + speedNorm * 0.045;
    this.noiseFilter?.frequency.setTargetAtTime(noiseCutoff, now, 0.04);
    this.noiseGain?.gain.setTargetAtTime(noiseVol, now, 0.04);

    // Master volume: quiet mechanical idle, roaring full-throttle acceleration
    const targetVol = isIdling
      ? 0.052
      : 0.085 + throttle * 0.145 + rpmNorm * 0.055;
    this.masterGain.gain.setTargetAtTime(targetVol, now, 0.04);

    // Exhaust backfire crackle bursts on high-speed lift-off or downshifts
    if ((isDownshift && speed > 45) || isLiftOff) {
      if (now - this.lastBackfireTime > 0.12) {
        this.lastBackfireTime = now;
        this.triggerBackfireCrackle(isLiftOff ? 3 : 2);
      }
    }

    this.lastGear = gear;
    this.lastThrottle = throttle;
  }

  /**
   * 40ms seamless-shift ignition-cut dip + subtle exhaust bark pop on upshifts.
   */
  private triggerUpshiftCut() {
    if (!this.ctx || !this.shiftCutGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const g = this.shiftCutGain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(1.0, now);
    g.linearRampToValueAtTime(0.14, now + 0.008);
    g.setValueAtTime(0.14, now + 0.036);
    g.linearRampToValueAtTime(1.0, now + 0.048);

    // Brief mechanical shift thump
    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'sawtooth';
    thump.frequency.setValueAtTime(125, now + 0.015);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.065);
    thumpGain.gain.setValueAtTime(0.09, now + 0.015);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    thump.connect(thumpGain).connect(this.ctx.destination);
    thump.start(now + 0.015);
    thump.stop(now + 0.075);
  }

  /**
   * Short low-mid noise bursts simulating F1 overrun exhaust backfire crackles ("噼啪").
   */
  private triggerBackfireCrackle(burstCount: number) {
    if (!this.ctx || !this.noiseBuffer || this.isMuted) return;
    const baseTime = this.ctx.currentTime;

    for (let i = 0; i < burstCount; i++) {
      const start = baseTime + i * (0.045 + Math.random() * 0.038);
      const dur = 0.032 + Math.random() * 0.025;

      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(220 + Math.random() * 480, start);
      bp.Q.value = 1.6;

      const env = this.ctx.createGain();
      const peak = (0.14 + Math.random() * 0.08) * (1 - i * 0.18);
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(peak, start + 0.004);
      env.gain.exponentialRampToValueAtTime(0.001, start + dur);

      src.connect(bp).connect(env).connect(this.ctx.destination);
      src.start(start, Math.random() * 1.2, dur + 0.01);
      src.stop(start + dur + 0.015);
    }
  }

  /**
   * Short, deep muffled carbon-bodywork/tire contact thud (~80ms) on car-to-car touch.
   */
  public playCollisionThud(intensity = 0.6) {
    if (this.isMuted) return;
    this.unlock();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCollisionTime < 0.095) return;
    this.lastCollisionTime = now;

    const clamped = Math.max(0.25, Math.min(1.0, intensity));

    // 1. Low-end muffled sub thud (112 Hz -> 36 Hz over 80ms)
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(112 + clamped * 24, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.082);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(260, now);
    lp.Q.value = 1.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18 * clamped, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.088);

    osc.connect(lp).connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);

    // 2. Brief lowpass-filtered carbon/rubber knock transient (50ms)
    if (this.noiseBuffer) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const nLp = this.ctx.createBiquadFilter();
      nLp.type = 'lowpass';
      nLp.frequency.setValueAtTime(320 + clamped * 140, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.12 * clamped, now + 0.003);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
      nSrc.connect(nLp).connect(nGain).connect(this.ctx.destination);
      nSrc.start(now, Math.random() * 1.0, 0.06);
      nSrc.stop(now + 0.065);
    }
  }

  /**
   * Crisp FIA F1 starting gantry electronic beep (5 red lights + Lights Out chime).
   */
  public playStartLightBeep(isLightsOut = false) {
    if (this.isMuted) return;
    this.unlock();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isLightsOut ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isLightsOut ? 880 : 495, now);
    const dur = isLightsOut ? 0.22 : 0.12;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isLightsOut ? 0.16 : 0.11, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public dispose() {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.isStarted = false;
    }
  }
}
