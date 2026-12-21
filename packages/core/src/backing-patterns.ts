import type {
  BackingStyle,
  BackingTrackEvents,
  ChordSegment,
  CompHitEvent,
  DrumHitEvent,
  DrumVoice,
  EpartDocument,
  TimeSignature,
} from './types.js';

interface PatternHit {
  beat: number;
  voice: DrumVoice;
  velocity: number;
}

interface CompPatternHit {
  beat: number;
  duration: number;
  velocity: number;
}

const EPSILON = 1e-4;

function generateDrumHitsForMeasure(
  style: BackingStyle,
  time: TimeSignature,
  measureIndex: number,
): DrumHitEvent[] {
  const maxBeats = time.quarterBeats;
  const rawHits: PatternHit[] = [];

  if (style === 'metronome_only') {
    const step = time.beatUnitQuarter;
    for (let i = 0; i < time.numerator; i++) {
      rawHits.push({
        beat: i * step,
        voice: i === 0 ? 'click_accent' : 'click',
        velocity: i === 0 ? 0.95 : 0.65,
      });
    }
  } else if (style === 'pop_rock') {
    // 8th-note hi-hat grid
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      const isDownbeat = Math.abs(b - Math.round(b)) < EPSILON;
      rawHits.push({ beat: b, voice: 'hihat_closed', velocity: isDownbeat ? 0.7 : 0.45 });
    }
    if (time.numerator === 3 && time.denominator === 4) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.9 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.7 });
      rawHits.push({ beat: 2, voice: 'snare', velocity: 0.65 });
    } else if (time.numerator === 6 && time.denominator === 8) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.9 });
      rawHits.push({ beat: 1.5, voice: 'snare', velocity: 0.8 });
    } else {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.82 });
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.85 });
      if (measureIndex % 2 === 1) {
        rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.72 });
      }
      rawHits.push({ beat: 3, voice: 'snare', velocity: 0.84 });
    }
  } else if (style === 'bossa') {
    // Steady light 8th hi-hat
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      rawHits.push({ beat: b, voice: 'hihat_closed', velocity: Math.abs(b % 1) < EPSILON ? 0.5 : 0.35 });
    }
    // Characteristic surdo / kick pattern (1, & of 2, 3, & of 4)
    rawHits.push({ beat: 0, voice: 'kick', velocity: 0.85 });
    rawHits.push({ beat: 1.5, voice: 'kick', velocity: 0.65 });
    rawHits.push({ beat: 2, voice: 'kick', velocity: 0.82 });
    rawHits.push({ beat: 3.5, voice: 'kick', velocity: 0.65 });
    // 2-bar bossa rimshot clave
    if (measureIndex % 2 === 0) {
      rawHits.push({ beat: 0, voice: 'rimshot', velocity: 0.72 });
      rawHits.push({ beat: 1.5, voice: 'rimshot', velocity: 0.68 });
      rawHits.push({ beat: 3, voice: 'rimshot', velocity: 0.7 });
    } else {
      rawHits.push({ beat: 0.5, voice: 'rimshot', velocity: 0.68 });
      rawHits.push({ beat: 2, voice: 'rimshot', velocity: 0.72 });
      rawHits.push({ beat: 3.5, voice: 'rimshot', velocity: 0.65 });
    }
  } else if (style === 'funk') {
    // Crisp 16th-note hi-hats with accents
    for (let b = 0; b < maxBeats - EPSILON; b += 0.25) {
      const isQuarter = Math.abs(b % 1) < EPSILON;
      const isEighth = Math.abs(b % 0.5) < EPSILON;
      rawHits.push({
        beat: b,
        voice: 'hihat_closed',
        velocity: isQuarter ? 0.72 : isEighth ? 0.5 : 0.32,
      });
    }
    rawHits.push({ beat: 0, voice: 'kick', velocity: 0.95 });
    rawHits.push({ beat: 0.75, voice: 'kick', velocity: 0.78 });
    rawHits.push({ beat: 1, voice: 'snare', velocity: 0.9 });
    rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.85 });
    rawHits.push({ beat: 3, voice: 'snare', velocity: 0.9 });
    rawHits.push({ beat: 3.75, voice: 'snare', velocity: 0.42 });
  } else if (style === 'jazz_swing') {
    // Classic ride swing triplet feel (beat, beat + 2/3)
    const swingSkip = 2 / 3;
    for (let beat = 0; beat < Math.floor(maxBeats); beat++) {
      rawHits.push({ beat, voice: 'ride', velocity: beat % 2 === 0 ? 0.72 : 0.8 });
      if (beat % 2 === 1) {
        rawHits.push({ beat, voice: 'hihat_closed', velocity: 0.65 });
        if (beat + swingSkip < maxBeats - EPSILON) {
          rawHits.push({ beat: beat + swingSkip, voice: 'ride', velocity: 0.58 });
        }
      }
      // Subtle feathered kick on all quarters
      rawHits.push({ beat, voice: 'kick', velocity: 0.35 });
    }
  } else if (style === 'ballad') {
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      rawHits.push({ beat: b, voice: 'ride', velocity: Math.abs(b % 1) < EPSILON ? 0.48 : 0.32 });
    }
    rawHits.push({ beat: 0, voice: 'kick', velocity: 0.75 });
    rawHits.push({ beat: 1, voice: 'rimshot', velocity: 0.52 });
    rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.62 });
    rawHits.push({ beat: 3, voice: 'rimshot', velocity: 0.55 });
  }

  return rawHits
    .filter((h) => h.beat >= -EPSILON && h.beat < maxBeats - EPSILON)
    .sort((a, b) => a.beat - b.beat)
    .map((h) => ({
      measureIndex,
      beat: Math.round(h.beat * 10000) / 10000,
      voice: h.voice,
      velocity: h.velocity,
    }));
}

function getCompPatternForStyle(style: BackingStyle, measureQuarterBeats: number): CompPatternHit[] {
  switch (style) {
    case 'metronome_only':
      return [{ beat: 0, duration: measureQuarterBeats, velocity: 0.55 }];
    case 'pop_rock':
      return [
        { beat: 0, duration: 1.5, velocity: 0.78 },
        { beat: 1.5, duration: 1.0, velocity: 0.65 },
        { beat: 2.5, duration: 1.5, velocity: 0.72 },
      ];
    case 'bossa':
      return [
        { beat: 0, duration: 1.0, velocity: 0.74 },
        { beat: 1.5, duration: 1.0, velocity: 0.68 },
        { beat: 3.0, duration: 0.75, velocity: 0.66 },
      ];
    case 'funk':
      return [
        { beat: 0, duration: 0.35, velocity: 0.8 },
        { beat: 0.75, duration: 0.25, velocity: 0.65 },
        { beat: 1.5, duration: 0.35, velocity: 0.72 },
        { beat: 2.5, duration: 0.35, velocity: 0.74 },
        { beat: 3.5, duration: 0.35, velocity: 0.65 },
      ];
    case 'jazz_swing':
      return [
        { beat: 0, duration: 0.85, velocity: 0.7 },
        { beat: 1.6667, duration: 0.65, velocity: 0.64 },
        { beat: 3.0, duration: 0.75, velocity: 0.62 },
      ];
    case 'ballad':
      return [
        { beat: 0, duration: Math.min(2, measureQuarterBeats), velocity: 0.65 },
        { beat: 2, duration: Math.max(0.5, measureQuarterBeats - 2), velocity: 0.58 },
      ];
  }
}

function findChordAtBeat(chords: ChordSegment[], beat: number): ChordSegment | undefined {
  for (const seg of chords) {
    if (beat >= seg.startBeat - EPSILON && beat < seg.startBeat + seg.durationBeats - EPSILON) {
      return seg;
    }
  }
  return undefined;
}

/**
 * Deterministically generates drum/metronome and harmonic comping events synchronized
 * with the document's time signature, backing style, and chord changes.
 */
export function generateBackingEvents(doc: EpartDocument): BackingTrackEvents {
  const drums: DrumHitEvent[] = [];
  const comp: CompHitEvent[] = [];

  for (const measure of doc.measures) {
    const measureDrums = generateDrumHitsForMeasure(doc.backing.style, doc.time, measure.index);
    drums.push(...measureDrums);

    if (doc.backing.comp === 'none' || measure.chords.length === 0) {
      continue;
    }

    const basePattern = getCompPatternForStyle(doc.backing.style, doc.time.quarterBeats);

    // Ensure every chord change inside the measure is articulated on its downbeat
    const hitBeats = new Map<number, CompPatternHit>();
    for (const hit of basePattern) {
      if (hit.beat < doc.time.quarterBeats - EPSILON) {
        hitBeats.set(Math.round(hit.beat * 1000) / 1000, hit);
      }
    }
    for (const seg of measure.chords) {
      const roundedStart = Math.round(seg.startBeat * 1000) / 1000;
      if (!hitBeats.has(roundedStart)) {
        hitBeats.set(roundedStart, {
          beat: seg.startBeat,
          duration: Math.min(seg.durationBeats, 1.5),
          velocity: 0.72,
        });
      }
    }

    const sortedHits = Array.from(hitBeats.values()).sort((a, b) => a.beat - b.beat);
    for (const hit of sortedHits) {
      const seg = findChordAtBeat(measure.chords, hit.beat);
      if (!seg || seg.voicing.length === 0) continue;

      // Clamp duration so voicing does not bleed past the chord segment boundary
      const segEnd = seg.startBeat + seg.durationBeats;
      const clampedDuration = Math.max(0.15, Math.min(hit.duration, segEnd - hit.beat));

      comp.push({
        measureIndex: measure.index,
        beat: Math.round(hit.beat * 10000) / 10000,
        durationBeats: Math.round(clampedDuration * 10000) / 10000,
        notes: seg.voicing,
        velocity: hit.velocity,
        chordSymbol: seg.symbol,
      });
    }
  }

  return { drums, comp };
}
