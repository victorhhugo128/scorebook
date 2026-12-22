import type { DrumVoice } from '@epart/core';

const BUS_FADE_SEC = 0.012;

/**
 * Fades out a bus whose voices may be scheduled well into the future and returns an open
 * one in its place. The old bus is garbage collected once its last voice ends.
 */
export function replaceVoiceBus(
  ctx: AudioContext,
  previous: GainNode | null,
  destination: AudioNode,
): GainNode {
  if (previous) {
    previous.gain.setValueAtTime(1, ctx.currentTime);
    previous.gain.linearRampToValueAtTime(0, ctx.currentTime + BUS_FADE_SEC);
  }
  const bus = ctx.createGain();
  bus.connect(destination);
  return bus;
}

/**
 * Cohesive acoustic drum kit synthesizer built on Web Audio API.
 * All voices share a unified drum bus (subtle saturation + short procedural room ambience)
 * and calibrated gain staging so kick, snare, hats, cymbals, toms, rimshot, and shaker
 * sit naturally together without clashing with bass frequencies (B0–G2).
 */
export class DrumSynth {
  private ctx: AudioContext;
  private noiseBuffer: AudioBuffer;
  private drumBusInput: GainNode;
  private shaper: WaveShaperNode;
  private dryGain: GainNode;
  private roomGain: GainNode;
  private activeOpenHatGain: GainNode | null = null;
  private activeOpenHatEndTime = 0;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.noiseBuffer = this.createNoiseBuffer(ctx);

    // Unified Drum Bus: soft saturation + gentle studio room glue
    this.drumBusInput = ctx.createGain();
    this.drumBusInput.gain.value = 1.0;

    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = this.createSoftClipCurve();
    this.shaper.oversample = '2x';

    const busEqLowCut = ctx.createBiquadFilter();
    busEqLowCut.type = 'highpass';
    busEqLowCut.frequency.value = 34; // Keeps sub-rumble out of B0/E1 bass territory

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0.92;

    this.roomGain = ctx.createGain();
    this.roomGain.gain.value = 0.16;

    const convolver = ctx.createConvolver();
    convolver.buffer = this.createRoomImpulse(ctx, 0.28, 3.2);

    const roomFilter = ctx.createBiquadFilter();
    roomFilter.type = 'lowpass';
    roomFilter.frequency.value = 4200;

    this.drumBusInput.connect(this.shaper);
    this.shaper.connect(busEqLowCut);

    // Dry path
    busEqLowCut.connect(this.dryGain);
    this.dryGain.connect(destination);

    // Short room ambience path
    busEqLowCut.connect(convolver);
    convolver.connect(roomFilter);
    roomFilter.connect(this.roomGain);
    this.roomGain.connect(destination);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 2.0);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createRoomImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    return impulse;
  }

  private createSoftClipCurve(): Float32Array<ArrayBuffer> {
    const samples = 256;
    const buffer = new ArrayBuffer(samples * 4);
    const curve = new Float32Array(buffer);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * 1.35) / Math.tanh(1.35);
    }
    return curve;
  }

  /** Silences every hit already scheduled; later triggers go through a fresh bus. */
  public silence(): void {
    this.drumBusInput = replaceVoiceBus(this.ctx, this.drumBusInput, this.shaper);
    this.activeOpenHatGain = null;
    this.activeOpenHatEndTime = 0;
  }

  /**
   * Triggers a calibrated drum or metronome voice.
   * Pass `directDestination` for count-in clicks so they bypass the drum bus/mixer mute.
   */
  public trigger(
    voice: DrumVoice,
    time: number,
    velocity: number,
    directDestination?: AudioNode,
  ): void {
    const target = directDestination ?? this.drumBusInput;
    const vel = Math.max(0.05, Math.min(1.0, velocity));

    switch (voice) {
      case 'click_accent':
      case 'click':
        this.playWoodblockClick(time, vel, voice === 'click_accent', target);
        break;
      case 'kick':
        this.playKick(time, vel, target);
        break;
      case 'snare':
        this.playSnare(time, vel, target);
        break;
      case 'rimshot':
        this.playRimshot(time, vel, target);
        break;
      case 'hihat_closed':
        this.playHiHat(time, vel, false, target);
        break;
      case 'hihat_open':
        this.playHiHat(time, vel, true, target);
        break;
      case 'ride':
        this.playRide(time, vel, target);
        break;
      case 'crash':
        this.playCrash(time, vel, target);
        break;
      case 'tom_high':
        this.playTom(time, vel, 212, 122, target);
        break;
      case 'tom_low':
        this.playTom(time, vel, 138, 76, target);
        break;
      case 'shaker':
        this.playShaker(time, vel, target);
        break;
    }
  }

  private playWoodblockClick(
    time: number,
    vel: number,
    accent: boolean,
    dest: AudioNode,
  ): void {
    const ctx = this.ctx;
    const baseFreq = accent ? 1320 : 910;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq * 1.12, time);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, time + 0.014);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(baseFreq, time);
    bp.Q.value = 3.2;

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime((accent ? 0.56 : 0.4) * vel, time + 0.002);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.048);

    osc.connect(bp);
    bp.connect(amp);
    amp.connect(dest);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  private playKick(time: number, vel: number, dest: AudioNode): void {
    const ctx = this.ctx;

    // 1. Sub body with 2-stage punch envelope
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(152, time);
    body.frequency.exponentialRampToValueAtTime(62, time + 0.036);
    body.frequency.exponentialRampToValueAtTime(44, time + 0.14);

    const bodyAmp = ctx.createGain();
    bodyAmp.gain.setValueAtTime(0.0001, time);
    bodyAmp.gain.linearRampToValueAtTime(0.82 * vel, time + 0.003);
    bodyAmp.gain.exponentialRampToValueAtTime(0.32 * vel, time + 0.065);
    bodyAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.21);

    body.connect(bodyAmp);
    bodyAmp.connect(dest);
    body.start(time);
    body.stop(time + 0.23);

    // 2. Acoustic beater transient click for articulation on small speakers
    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = this.noiseBuffer;

    const clickFilter = ctx.createBiquadFilter();
    clickFilter.type = 'bandpass';
    clickFilter.frequency.setValueAtTime(1750, time);
    clickFilter.Q.value = 1.4;

    const clickAmp = ctx.createGain();
    clickAmp.gain.setValueAtTime(0.0001, time);
    clickAmp.gain.linearRampToValueAtTime(0.24 * vel, time + 0.0015);
    clickAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.022);

    clickSrc.connect(clickFilter);
    clickFilter.connect(clickAmp);
    clickAmp.connect(dest);
    clickSrc.start(time);
    clickSrc.stop(time + 0.03);
  }

  private playSnare(time: number, vel: number, dest: AudioNode): void {
    const ctx = this.ctx;

    // 1. Dual-mode shell body (fundamental + upper shell overtone)
    const shell1 = ctx.createOscillator();
    shell1.type = 'triangle';
    shell1.frequency.setValueAtTime(204, time);
    shell1.frequency.exponentialRampToValueAtTime(138, time + 0.055);

    const shell2 = ctx.createOscillator();
    shell2.type = 'sine';
    shell2.frequency.setValueAtTime(342, time);
    shell2.frequency.exponentialRampToValueAtTime(248, time + 0.04);

    const shellAmp = ctx.createGain();
    shellAmp.gain.setValueAtTime(0.0001, time);
    shellAmp.gain.linearRampToValueAtTime(0.34 * vel, time + 0.002);
    shellAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.11);

    const shell2Gain = ctx.createGain();
    shell2Gain.gain.value = 0.45;

    shell1.connect(shellAmp);
    shell2.connect(shell2Gain);
    shell2Gain.connect(shellAmp);
    shellAmp.connect(dest);

    shell1.start(time);
    shell2.start(time);
    shell1.stop(time + 0.125);
    shell2.stop(time + 0.125);

    // 2. Crisp snare wires (mid crack + high air)
    const wireSrc = ctx.createBufferSource();
    wireSrc.buffer = this.noiseBuffer;

    const wireBp = ctx.createBiquadFilter();
    wireBp.type = 'bandpass';
    wireBp.frequency.setValueAtTime(1850, time);
    wireBp.Q.value = 0.85;

    const wireHp = ctx.createBiquadFilter();
    wireHp.type = 'highpass';
    wireHp.frequency.setValueAtTime(1100, time);

    const wireAmp = ctx.createGain();
    wireAmp.gain.setValueAtTime(0.0001, time);
    wireAmp.gain.linearRampToValueAtTime(0.48 * vel, time + 0.0025);
    wireAmp.gain.exponentialRampToValueAtTime(0.09 * vel, time + 0.075);
    wireAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.185);

    wireSrc.connect(wireBp);
    wireBp.connect(wireHp);
    wireHp.connect(wireAmp);
    wireAmp.connect(dest);
    wireSrc.start(time);
    wireSrc.stop(time + 0.21);
  }

  private playRimshot(time: number, vel: number, dest: AudioNode): void {
    const ctx = this.ctx;

    // Woody cross-stick resonance
    const wood = ctx.createOscillator();
    wood.type = 'triangle';
    wood.frequency.setValueAtTime(760, time);
    wood.frequency.exponentialRampToValueAtTime(420, time + 0.02);

    const woodBp = ctx.createBiquadFilter();
    woodBp.type = 'bandpass';
    woodBp.frequency.setValueAtTime(1150, time);
    woodBp.Q.value = 2.4;

    const woodAmp = ctx.createGain();
    woodAmp.gain.setValueAtTime(0.0001, time);
    woodAmp.gain.linearRampToValueAtTime(0.44 * vel, time + 0.0015);
    woodAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

    wood.connect(woodBp);
    woodBp.connect(woodAmp);
    woodAmp.connect(dest);
    wood.start(time);
    wood.stop(time + 0.055);

    // Crisp stick transient
    const snap = ctx.createBufferSource();
    snap.buffer = this.noiseBuffer;
    const snapBp = ctx.createBiquadFilter();
    snapBp.type = 'bandpass';
    snapBp.frequency.setValueAtTime(2400, time);
    snapBp.Q.value = 1.8;

    const snapAmp = ctx.createGain();
    snapAmp.gain.setValueAtTime(0.0001, time);
    snapAmp.gain.linearRampToValueAtTime(0.28 * vel, time + 0.001);
    snapAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.024);

    snap.connect(snapBp);
    snapBp.connect(snapAmp);
    snapAmp.connect(dest);
    snap.start(time);
    snap.stop(time + 0.035);
  }

  private playHiHat(time: number, vel: number, open: boolean, dest: AudioNode): void {
    const ctx = this.ctx;

    // Real choke group: a closed hi-hat cuts any ringing open hi-hat cleanly
    if (!open && this.activeOpenHatGain && time < this.activeOpenHatEndTime) {
      try {
        this.activeOpenHatGain.gain.cancelScheduledValues(time);
        this.activeOpenHatGain.gain.setTargetAtTime(0.0001, time, 0.008);
      } catch {
        // ignore if already stopped
      }
      this.activeOpenHatGain = null;
    }

    const decay = open ? 0.34 : 0.052;
    const hatOut = ctx.createGain();
    hatOut.gain.setValueAtTime(0.0001, time);
    hatOut.gain.linearRampToValueAtTime((open ? 0.26 : 0.24) * vel, time + 0.002);
    hatOut.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    if (open) {
      this.activeOpenHatGain = hatOut;
      this.activeOpenHatEndTime = time + decay;
    }

    // Metallic inharmonic partial cluster (authentic bronze cymbal timbre)
    const ratios = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0];
    const metalMix = ctx.createGain();
    metalMix.gain.value = 0.22;

    const metalBp = ctx.createBiquadFilter();
    metalBp.type = 'bandpass';
    metalBp.frequency.setValueAtTime(open ? 8200 : 9400, time);
    metalBp.Q.value = 0.7;

    const metalHp = ctx.createBiquadFilter();
    metalHp.type = 'highpass';
    metalHp.frequency.setValueAtTime(6400, time);

    for (const freq of ratios) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, time);
      osc.connect(metalMix);
      osc.start(time);
      osc.stop(time + decay + 0.03);
    }

    metalMix.connect(metalBp);
    metalBp.connect(metalHp);
    metalHp.connect(hatOut);

    // Filtered noise sizzle layer
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const noiseHp = ctx.createBiquadFilter();
    noiseHp.type = 'highpass';
    noiseHp.frequency.setValueAtTime(open ? 5800 : 7200, time);

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.75;

    noise.connect(noiseHp);
    noiseHp.connect(noiseGain);
    noiseGain.connect(hatOut);
    noise.start(time);
    noise.stop(time + decay + 0.03);

    hatOut.connect(dest);
  }

  private playRide(time: number, vel: number, dest: AudioNode): void {
    const ctx = this.ctx;
    const decay = 0.42;

    // Crystalline stick ping
    const pingFreqs = [615, 922, 1680];
    const pingOut = ctx.createGain();
    pingOut.gain.setValueAtTime(0.0001, time);
    pingOut.gain.linearRampToValueAtTime(0.11 * vel, time + 0.002);
    pingOut.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);

    for (const f of pingFreqs) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, time);
      osc.connect(pingOut);
      osc.start(time);
      osc.stop(time + 0.25);
    }
    pingOut.connect(dest);

    // Silky bronze shimmer wash
    const wash = ctx.createBufferSource();
    wash.buffer = this.noiseBuffer;

    const washBp = ctx.createBiquadFilter();
    washBp.type = 'bandpass';
    washBp.frequency.setValueAtTime(5800, time);
    washBp.Q.value = 0.9;

    const washAmp = ctx.createGain();
    washAmp.gain.setValueAtTime(0.0001, time);
    washAmp.gain.linearRampToValueAtTime(0.19 * vel, time + 0.004);
    washAmp.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    wash.connect(washBp);
    washBp.connect(washAmp);
    washAmp.connect(dest);
    wash.start(time);
    wash.stop(time + decay + 0.04);
  }

  private playCrash(time: number, vel: number, dest: AudioNode): void {
    const ctx = this.ctx;
    const decay = 1.05;

    const crashOut = ctx.createGain();
    crashOut.gain.setValueAtTime(0.0001, time);
    crashOut.gain.linearRampToValueAtTime(0.28 * vel, time + 0.012);
    crashOut.gain.exponentialRampToValueAtTime(0.08 * vel, time + 0.35);
    crashOut.gain.exponentialRampToValueAtTime(0.0001, time + decay);

    const metalFreqs = [312, 448, 623, 819, 1085];
    const metalGain = ctx.createGain();
    metalGain.gain.value = 0.16;

    const metalHp = ctx.createBiquadFilter();
    metalHp.type = 'highpass';
    metalHp.frequency.setValueAtTime(3600, time);

    for (const f of metalFreqs) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, time);
      osc.connect(metalGain);
      osc.start(time);
      osc.stop(time + decay + 0.05);
    }
    metalGain.connect(metalHp);
    metalHp.connect(crashOut);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(4600, time);
    bp.Q.value = 0.55;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.85;

    noise.connect(bp);
    bp.connect(noiseGain);
    noiseGain.connect(crashOut);
    noise.start(time);
    noise.stop(time + decay + 0.05);

    crashOut.connect(dest);
  }

  private playTom(
    time: number,
    vel: number,
    startFreq: number,
    endFreq: number,
    dest: AudioNode,
  ): void {
    const ctx = this.ctx;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.14);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime(0.56 * vel, time + 0.003);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.24);

    osc.connect(amp);
    amp.connect(dest);
    osc.start(time);
    osc.stop(time + 0.26);

    // Subtle stick impact
    const stick = ctx.createBufferSource();
    stick.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, time);
    bp.Q.value = 1.6;
    const sAmp = ctx.createGain();
    sAmp.gain.setValueAtTime(0.0001, time);
    sAmp.gain.linearRampToValueAtTime(0.18 * vel, time + 0.0015);
    sAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.024);

    stick.connect(bp);
    bp.connect(sAmp);
    sAmp.connect(dest);
    stick.start(time);
    stick.stop(time + 0.032);
  }

  private playShaker(time: number, vel: number, dest: AudioNode): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(5800, time);
    bp.Q.value = 1.9;

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime(0.16 * vel, time + 0.009);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

    src.connect(bp);
    bp.connect(amp);
    amp.connect(dest);
    src.start(time);
    src.stop(time + 0.07);
  }
}
