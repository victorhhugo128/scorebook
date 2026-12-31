import {
  type CompInstrument,
  type EpartDocument,
  type InstrumentId,
  type InstrumentProfile,
  type ResolvedNoteEvent,
} from '@epart/core';
import { replaceVoiceBus } from './DrumSynth';
import type { PlaybackSnapshot } from './playback-snapshot';
import {
  createNoise,
  synthBassNote,
  synthChord,
  synthGhostNote,
  synthSlapClick,
  type Strike,
} from './synth';
import { TimbreSet, type TimbreSpec } from './timbres';

/** Sound of the player's own instrument. */
const LEAD_SOUNDS: Record<InstrumentId, TimbreSpec> = {
  bass_5_beadg: { name: 'electric_bass_finger', volume: 115 },
  bass_4_eadg: { name: 'electric_bass_finger', volume: 115 },
  electric_guitar_6: { name: 'electric_guitar_clean', volume: 100 },
  acoustic_guitar_6: { name: 'acoustic_guitar_nylon', volume: 105 },
  piano_88: { name: 'acoustic_grand_piano', volume: 105 },
};

/** Bass struck with the thumb or pulled with a finger. Only songs that use it load it. */
const SLAP_SOUND: TimbreSpec = { name: 'slap_bass_1', volume: 115 };

const COMP_SOUNDS: Record<Exclude<CompInstrument, 'none'>, TimbreSpec> = {
  rhodes: { name: 'electric_piano_1', volume: 95 },
  acoustic_guitar: { name: 'acoustic_guitar_nylon', volume: 98 },
};

/** Time between the strings of a chord, in seconds: the lead's guitar, and the accompaniment. */
const LEAD_STRUM_SEC = 0.012;
const COMP_STRUM_SEC = { rhodes: 0.004, acoustic_guitar: 0.014 };

export const isSlapped = ({ techniques }: ResolvedNoteEvent) =>
  techniques.includes('S') || techniques.includes('P');

/** The sounds a study needs for its own instrument. */
function leadSoundsOf(doc: EpartDocument): TimbreSpec[] {
  const slaps =
    doc.instrumentProfile.family === 'bass' && doc.measures.some((m) => m.events.some(isSlapped));
  return [LEAD_SOUNDS[doc.instrument], ...(slaps ? [SLAP_SOUND] : [])];
}

/**
 * The instruments of a study: the player's own and the one of the accompaniment. Each plays with
 * its timbre once that is loaded, and with a synthesizer until then or without the internet.
 */
export class StudyInstruments {
  private readonly leadTimbres: TimbreSet;
  private readonly compTimbres: TimbreSet;
  // What is synthesized goes through these buses, replaced to cut what is scheduled
  private leadVoices: GainNode;
  private compVoices: GainNode;
  private readonly noise: AudioBuffer;
  private soundfontStatus: PlaybackSnapshot['soundfontStatus'] = 'idle';

  constructor(
    private readonly ctx: AudioContext,
    private readonly leadOutput: GainNode,
    private readonly compOutput: GainNode,
  ) {
    this.leadTimbres = new TimbreSet(ctx, leadOutput);
    this.compTimbres = new TimbreSet(ctx, compOutput);
    this.leadVoices = replaceVoiceBus(ctx, null, leadOutput);
    this.compVoices = replaceVoiceBus(ctx, null, compOutput);
    this.noise = createNoise(ctx);
  }

  /** Whether the timbres are here. */
  get status(): PlaybackSnapshot['soundfontStatus'] {
    return this.soundfontStatus;
  }

  /**
   * Loads what is missing of the timbres of the accompaniment and of the study that is open, if any.
   * To be called whenever they are about to be needed, as it is also what tries again the ones that
   * failed.
   */
  async load(doc: EpartDocument | null): Promise<void> {
    const timbres = [
      ...Object.values(COMP_SOUNDS).map((sound) => this.compTimbres.load(sound)),
      ...(doc ? leadSoundsOf(doc) : []).map((sound) => this.leadTimbres.load(sound)),
    ];
    if (this.soundfontStatus === 'ready' || !timbres.some((timbre) => timbre.isLoading)) return;
    this.soundfontStatus = 'loading';
    const loads = await Promise.allSettled(timbres.map(({ loaded }) => loaded));
    // Another study may have loaded its own meanwhile
    if (loads.some(({ status }) => status === 'fulfilled')) this.soundfontStatus = 'ready';
    else if (this.soundfontStatus === 'loading') this.soundfontStatus = 'fallback';
  }

  /** Plays a note or chord on the study's own instrument. */
  playLead(
    { id, family }: InstrumentProfile,
    { midis, time, durationSec, velocity }: Strike,
    slapped = false,
  ): void {
    // Chords share the headroom of a single note
    const noteVelocity = velocity / Math.pow(midis.length, 0.25);
    const strumSec = family === 'guitar' ? LEAD_STRUM_SEC : 0;

    const isSlap = slapped && family === 'bass';
    const { name } = isSlap ? SLAP_SOUND : LEAD_SOUNDS[id];
    const notes = midis.map((note, idx) => ({
      note,
      time: time + idx * strumSec,
      duration: durationSec,
      velocity: Math.round(noteVelocity * 120),
    }));
    if (this.leadTimbres.get(name)?.play(notes)) return;

    const { ctx, leadVoices } = this;
    if (family === 'bass') {
      midis.forEach((midi) =>
        synthBassNote(ctx, leadVoices, midi, time, durationSec, noteVelocity, isSlap),
      );
      if (isSlap) synthSlapClick(ctx, leadVoices, this.noise, time, noteVelocity);
    } else {
      const strike = { midis, time, durationSec, velocity: velocity * 1.6 };
      synthChord(ctx, leadVoices, strike, family === 'guitar');
    }
  }

  /** A muted string of the study's own instrument, which no timbre has. */
  playGhostNote(time: number, velocity: number): void {
    synthGhostNote(this.ctx, this.leadVoices, this.noise, time, velocity);
  }

  /** Plays a chord of the accompaniment. */
  playComp(instrument: Exclude<CompInstrument, 'none'>, strike: Strike): void {
    const { midis, time, durationSec, velocity } = strike;
    if (midis.length === 0) return;
    const notes = midis.map((note, idx) => ({
      note,
      time: time + idx * COMP_STRUM_SEC[instrument],
      duration: durationSec,
      velocity: Math.round(velocity * 88),
    }));
    if (this.compTimbres.get(COMP_SOUNDS[instrument].name)?.play(notes)) return;
    synthChord(this.ctx, this.compVoices, strike, instrument === 'acoustic_guitar');
  }

  /** Silences everything, also what was scheduled. */
  cut(): void {
    this.leadVoices = replaceVoiceBus(this.ctx, this.leadVoices, this.leadOutput);
    this.compVoices = replaceVoiceBus(this.ctx, this.compVoices, this.compOutput);
    this.leadTimbres.stop();
    this.compTimbres.stop();
  }
}
