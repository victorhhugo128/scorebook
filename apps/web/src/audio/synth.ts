/* What sounds in the place of the timbres, until they are loaded or without the internet. */

/** Notes that sound together, on the clock of the audio context. */
export interface Strike {
  midis: number[];
  time: number;
  durationSec: number;
  /** From 0 to 1. */
  velocity: number;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Enough noise for the short sounds made of it. */
export function createNoise(ctx: AudioContext): AudioBuffer {
  const length = ctx.sampleRate * 1.5;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

export function synthBassNote(
  ctx: AudioContext,
  output: AudioNode,
  midi: number,
  time: number,
  durationSec: number,
  velocity: number,
  slapped = false,
): void {
  const freq = midiToFreq(midi);

  const oscSub = ctx.createOscillator();
  oscSub.type = 'triangle';
  oscSub.frequency.setValueAtTime(freq, time);

  const oscBody = ctx.createOscillator();
  oscBody.type = 'sawtooth';
  oscBody.frequency.setValueAtTime(freq, time);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  // A slapped string hits the frets, and begins much brighter
  filter.frequency.setValueAtTime(slapped ? 5200 : Math.min(1800, freq * 7.5), time);
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(180, freq * (slapped ? 5 : 2.4)),
    time + (slapped ? 0.09 : 0.14),
  );
  filter.Q.value = slapped ? 2.4 : 1.4;

  const subGain = ctx.createGain();
  subGain.gain.value = 0.72;
  const bodyGain = ctx.createGain();
  bodyGain.gain.value = slapped ? 0.6 : 0.34;

  const amp = ctx.createGain();
  const peak = 0.65 * velocity;
  amp.gain.setValueAtTime(0.0001, time);
  amp.gain.linearRampToValueAtTime(peak, time + 0.008);
  amp.gain.exponentialRampToValueAtTime(peak * 0.68, time + Math.min(0.12, durationSec * 0.5));
  amp.gain.setValueAtTime(peak * 0.62, time + Math.max(0.02, durationSec - 0.03));
  amp.gain.exponentialRampToValueAtTime(0.0001, time + durationSec + 0.045);

  oscSub.connect(subGain);
  oscBody.connect(bodyGain);
  subGain.connect(filter);
  bodyGain.connect(filter);
  filter.connect(amp);
  amp.connect(output);

  oscSub.start(time);
  oscBody.start(time);
  oscSub.stop(time + durationSec + 0.06);
  oscBody.stop(time + durationSec + 0.06);
}

/** The string against the frets, at the instant of a slap. */
export function synthSlapClick(
  ctx: AudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  time: number,
  velocity: number,
): void {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(2200, time);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.16 * velocity, time);
  amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.02);
  src.connect(filter);
  filter.connect(amp);
  amp.connect(output);
  src.start(time);
  src.stop(time + 0.03);
}

/** A string that is muted by the hand: a short thud without pitch. */
export function synthGhostNote(
  ctx: AudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  time: number,
  velocity: number,
): void {
  const src = ctx.createBufferSource();
  src.buffer = noise;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(240, time);
  filter.Q.value = 2.2;

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, time);
  amp.gain.linearRampToValueAtTime(0.42 * velocity, time + 0.004);
  amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

  src.connect(filter);
  filter.connect(amp);
  amp.connect(output);

  src.start(time);
  src.stop(time + 0.07);
}

/** A chord of sustained tones, plucked one after another when it is of a guitar. */
export function synthChord(
  ctx: AudioContext,
  output: AudioNode,
  { midis, time, durationSec, velocity }: Strike,
  isGuitar: boolean,
): void {
  const perNoteGain = (0.32 / Math.sqrt(midis.length)) * velocity;

  midis.forEach((midi, idx) => {
    const noteTime = time + (isGuitar ? idx * 0.015 : idx * 0.004);
    const freq = midiToFreq(midi);

    const osc = ctx.createOscillator();
    osc.type = isGuitar ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, noteTime);

    const harmonic = ctx.createOscillator();
    harmonic.type = isGuitar ? 'sawtooth' : 'sine';
    harmonic.frequency.setValueAtTime(freq * (isGuitar ? 2 : 3), noteTime);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(isGuitar ? 0.25 : 0.16, noteTime);
    harmGain.gain.exponentialRampToValueAtTime(0.001, noteTime + (isGuitar ? 0.18 : 0.25));

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(isGuitar ? 2100 : 2600, noteTime);
    filter.frequency.exponentialRampToValueAtTime(isGuitar ? 700 : 1100, noteTime + durationSec);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, noteTime);
    amp.gain.linearRampToValueAtTime(perNoteGain, noteTime + 0.01);
    amp.gain.exponentialRampToValueAtTime(
      perNoteGain * 0.45,
      noteTime + Math.max(0.08, durationSec * 0.65),
    );
    amp.gain.exponentialRampToValueAtTime(0.0001, noteTime + durationSec + 0.08);

    osc.connect(filter);
    harmonic.connect(harmGain);
    harmGain.connect(filter);
    filter.connect(amp);
    amp.connect(output);

    osc.start(noteTime);
    harmonic.start(noteTime);
    osc.stop(noteTime + durationSec + 0.1);
    harmonic.stop(noteTime + durationSec + 0.1);
  });
}
