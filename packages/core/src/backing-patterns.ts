import { BACKING_STYLE_LIST } from './backing-styles.js';
import type {
  BackingStyle,
  BackingTrackEvents,
  ChordSegment,
  CompHitEvent,
  DrumHitEvent,
  DrumVoice,
  EpartDocument,
  RhythmTrainingMode,
  TimeSignature,
} from './types.js';

export { BACKING_STYLE_LIST, getBackingStyleInfo, type BackingStyleInfo } from './backing-styles.js';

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

export interface BackingGenerationOptions {
  rhythmMode?: RhythmTrainingMode;
  fills?: boolean;
}

const EPSILON = 1e-4;

function is34(time: TimeSignature): boolean {
  return time.numerator === 3 && time.denominator === 4;
}

function is68(time: TimeSignature): boolean {
  return time.numerator === 6 && time.denominator === 8;
}

function generateBackbeatMetronome(time: TimeSignature, measureIndex: number): DrumHitEvent[] {
  const hits: PatternHit[] = [];
  if (is34(time)) {
    hits.push({ beat: 1, voice: 'hihat_closed', velocity: 0.78 });
    hits.push({ beat: 2, voice: 'click', velocity: 0.62 });
  } else if (is68(time)) {
    // 6/8 has 2 compound beats (0 and 1.5 quarter beats); accent the second compound beat
    hits.push({ beat: 1.5, voice: 'hihat_closed', velocity: 0.85 });
  } else {
    // 4/4 classic jazz/groove metronome on beats 2 and 4
    if (time.quarterBeats >= 2) {
      hits.push({ beat: 1, voice: 'hihat_closed', velocity: 0.82 });
    }
    if (time.quarterBeats >= 4) {
      hits.push({ beat: 3, voice: 'hihat_closed', velocity: 0.88 });
    }
  }
  return hits
    .filter((h) => h.beat < time.quarterBeats - EPSILON)
    .map((h) => ({
      measureIndex,
      beat: Math.round(h.beat * 10000) / 10000,
      voice: h.voice,
      velocity: h.velocity,
    }));
}

function appendPhraseFill(
  rawHits: PatternHit[],
  style: BackingStyle,
  time: TimeSignature,
): void {
  if (style === 'metronome_only') return;
  const maxBeats = time.quarterBeats;

  if (is68(time)) {
    // Subtle compound fill on the last 3 eighth notes (1.5, 2.0, 2.5)
    rawHits.push({ beat: 2.0, voice: 'tom_high', velocity: 0.62 });
    rawHits.push({ beat: 2.5, voice: 'tom_low', velocity: 0.7 });
    return;
  }

  if (is34(time)) {
    rawHits.push({ beat: 2.0, voice: 'snare', velocity: 0.62 });
    rawHits.push({ beat: 2.5, voice: 'tom_low', velocity: 0.68 });
    return;
  }

  if (maxBeats < 3.5) return;

  if (style === 'bossa' || style === 'ballad') {
    rawHits.push({ beat: 3.5, voice: 'tom_high', velocity: 0.48 });
    rawHits.push({ beat: 3.75, voice: 'tom_low', velocity: 0.54 });
  } else if (style === 'jazz_swing' || style === 'blues_shuffle') {
    rawHits.push({ beat: 3 + 2 / 3, voice: 'snare', velocity: 0.72 });
    rawHits.push({ beat: 3.0, voice: 'tom_high', velocity: 0.62 });
  } else if (style === 'funk' || style === 'rock' || style === 'pop_rock' || style === 'soul_motown') {
    rawHits.push({ beat: 3.25, voice: 'snare', velocity: 0.68 });
    rawHits.push({ beat: 3.5, voice: 'tom_high', velocity: 0.74 });
    rawHits.push({ beat: 3.75, voice: 'tom_low', velocity: 0.78 });
  } else if (style === 'reggae') {
    rawHits.push({ beat: 3.25, voice: 'tom_high', velocity: 0.6 });
    rawHits.push({ beat: 3.5, voice: 'tom_low', velocity: 0.66 });
  } else if (style === 'samba') {
    rawHits.push({ beat: 3.25, voice: 'snare', velocity: 0.7 });
    rawHits.push({ beat: 3.5, voice: 'snare', velocity: 0.76 });
    rawHits.push({ beat: 3.75, voice: 'kick', velocity: 0.85 });
  }
}

function generateDrumHitsForMeasure(
  style: BackingStyle,
  time: TimeSignature,
  measureIndex: number,
  totalMeasures: number,
  fillsEnabled: boolean,
  isSectionStart: boolean,
): DrumHitEvent[] {
  const maxBeats = time.quarterBeats;
  const rawHits: PatternHit[] = [];

  const isPhraseEnd =
    fillsEnabled &&
    totalMeasures >= 4 &&
    ((measureIndex + 1) % 4 === 0 || measureIndex === totalMeasures - 1);

  const shouldCrash =
    fillsEnabled &&
    style !== 'metronome_only' &&
    style !== 'bossa' &&
    style !== 'ballad' &&
    (measureIndex === 0 || isSectionStart || (totalMeasures >= 8 && measureIndex % 8 === 0));

  if (shouldCrash) {
    rawHits.push({
      beat: 0,
      voice: 'crash',
      velocity: style === 'rock' ? 0.78 : style === 'jazz_swing' ? 0.56 : 0.64,
    });
  }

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
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      const isDownbeat = Math.abs(b - Math.round(b)) < EPSILON;
      rawHits.push({
        beat: b,
        voice: b === maxBeats - 0.5 && measureIndex % 2 === 1 ? 'hihat_open' : 'hihat_closed',
        velocity: isDownbeat ? 0.72 : 0.46,
      });
    }
    if (is34(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.9 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.76 });
      rawHits.push({ beat: 2, voice: 'snare', velocity: 0.64 });
    } else if (is68(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1.0, voice: 'kick', velocity: 0.62 });
      rawHits.push({ beat: 1.5, voice: 'snare', velocity: 0.84 });
    } else {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.84 });
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.86 });
      if (measureIndex % 2 === 1) {
        rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.74 });
      }
      rawHits.push({ beat: 3, voice: 'snare', velocity: 0.86 });
    }
  } else if (style === 'rock') {
    // Driving rock groove with heavier kick doubles & crisp open hat lifts
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      const isDownbeat = Math.abs(b - Math.round(b)) < EPSILON;
      const isOpen = b === 3.5 && measureIndex % 2 === 1;
      rawHits.push({
        beat: b,
        voice: isOpen ? 'hihat_open' : 'hihat_closed',
        velocity: isDownbeat ? 0.82 : 0.58,
      });
    }
    if (is34(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.95 });
      rawHits.push({ beat: 0.5, voice: 'kick', velocity: 0.75 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.88 });
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.8 });
    } else if (is68(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.96 });
      rawHits.push({ beat: 1.0, voice: 'kick', velocity: 0.74 });
      rawHits.push({ beat: 1.5, voice: 'snare', velocity: 0.92 });
      rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.7 });
    } else {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.96 });
      rawHits.push({ beat: 0.5, voice: 'kick', velocity: 0.74 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.94 });
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.9 });
      rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.8 });
      rawHits.push({ beat: 3, voice: 'snare', velocity: 0.94 });
    }
  } else if (style === 'bossa') {
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      rawHits.push({
        beat: b,
        voice: 'hihat_closed',
        velocity: Math.abs(b % 1) < EPSILON ? 0.48 : 0.34,
      });
      rawHits.push({
        beat: b,
        voice: 'shaker',
        velocity: Math.abs(b % 1) < EPSILON ? 0.36 : 0.24,
      });
    }
    if (is34(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.82 });
      rawHits.push({ beat: 1.5, voice: 'kick', velocity: 0.64 });
      rawHits.push({ beat: 0, voice: 'rimshot', velocity: 0.7 });
      rawHits.push({ beat: 1.5, voice: 'rimshot', velocity: 0.66 });
      rawHits.push({ beat: 2.5, voice: 'rimshot', velocity: 0.62 });
    } else if (is68(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.82 });
      rawHits.push({ beat: 1.5, voice: 'kick', velocity: 0.72 });
      rawHits.push({ beat: 0.5, voice: 'rimshot', velocity: 0.68 });
      rawHits.push({ beat: 2.0, voice: 'rimshot', velocity: 0.68 });
    } else {
      // Surdo / kick pattern (1, & of 2, 3, & of 4)
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.84 });
      rawHits.push({ beat: 1.5, voice: 'kick', velocity: 0.64 });
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.82 });
      rawHits.push({ beat: 3.5, voice: 'kick', velocity: 0.64 });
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
    }
  } else if (style === 'samba') {
    // 16th shaker / ganzá pulse + surdo on beats 1 (muffled) & 2/4 (accented) + partido alto rimshot
    for (let b = 0; b < maxBeats - EPSILON; b += 0.25) {
      const isQuarter = Math.abs(b % 1) < EPSILON;
      const isOff16 = Math.abs((b * 4) % 2 - 1) < EPSILON;
      rawHits.push({
        beat: b,
        voice: 'shaker',
        velocity: isQuarter ? 0.52 : isOff16 ? 0.34 : 0.42,
      });
    }
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      rawHits.push({
        beat: b,
        voice: 'hihat_closed',
        velocity: Math.abs(b % 1) < EPSILON ? 0.52 : 0.38,
      });
    }
    // Surdo feel
    rawHits.push({ beat: 0, voice: 'kick', velocity: 0.72 });
    rawHits.push({ beat: 0.75, voice: 'kick', velocity: 0.58 });
    rawHits.push({ beat: 1.0, voice: 'kick', velocity: 0.92 });
    if (maxBeats >= 3) {
      rawHits.push({ beat: 2.0, voice: 'kick', velocity: 0.74 });
      rawHits.push({ beat: 2.75, voice: 'kick', velocity: 0.6 });
    }
    if (maxBeats >= 4) {
      rawHits.push({ beat: 3.0, voice: 'kick', velocity: 0.94 });
    }
    // Tamborim / rimshot syncopation
    const rimBeats = measureIndex % 2 === 0 ? [0, 0.75, 1.5, 2.25, 3.0] : [0.5, 1.25, 2.0, 2.75, 3.5];
    for (const rb of rimBeats) {
      if (rb < maxBeats - EPSILON) {
        rawHits.push({ beat: rb, voice: 'rimshot', velocity: 0.74 });
      }
    }
  } else if (style === 'funk') {
    for (let b = 0; b < maxBeats - EPSILON; b += 0.25) {
      const isQuarter = Math.abs(b % 1) < EPSILON;
      const isEighth = Math.abs(b % 0.5) < EPSILON;
      const isOpen = Math.abs(b - 3.5) < EPSILON && measureIndex % 2 === 1;
      rawHits.push({
        beat: b,
        voice: isOpen ? 'hihat_open' : 'hihat_closed',
        velocity: isQuarter ? 0.74 : isEighth ? 0.52 : 0.34,
      });
    }
    if (is34(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.94 });
      rawHits.push({ beat: 0.75, voice: 'kick', velocity: 0.72 });
      rawHits.push({ beat: 1.0, voice: 'snare', velocity: 0.88 });
      rawHits.push({ beat: 2.25, voice: 'kick', velocity: 0.8 });
    } else if (is68(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.94 });
      rawHits.push({ beat: 0.75, voice: 'kick', velocity: 0.74 });
      rawHits.push({ beat: 1.5, voice: 'snare', velocity: 0.9 });
      rawHits.push({ beat: 2.25, voice: 'kick', velocity: 0.76 });
    } else {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.95 });
      rawHits.push({ beat: 0.75, voice: 'kick', velocity: 0.78 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.92 });
      rawHits.push({ beat: 1.75, voice: 'snare', velocity: 0.4 });
      rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.86 });
      rawHits.push({ beat: 3, voice: 'snare', velocity: 0.92 });
      rawHits.push({ beat: 3.75, voice: 'snare', velocity: 0.44 });
    }
  } else if (style === 'soul_motown') {
    // Classic Motown 4-on-the-floor / backbeat snare + shaker/tambourine 8ths
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      const isDownbeat = Math.abs(b % 1) < EPSILON;
      rawHits.push({ beat: b, voice: 'hihat_closed', velocity: isDownbeat ? 0.66 : 0.44 });
      rawHits.push({ beat: b, voice: 'shaker', velocity: isDownbeat ? 0.52 : 0.34 });
    }
    if (is34(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.9 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.82 });
      rawHits.push({ beat: 2, voice: 'snare', velocity: 0.76 });
    } else if (is68(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1.5, voice: 'snare', velocity: 0.88 });
      rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.68 });
    } else {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.88 });
      rawHits.push({ beat: 1.5, voice: 'kick', velocity: 0.74 });
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.84 });
      rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.76 });
      rawHits.push({ beat: 3, voice: 'snare', velocity: 0.9 });
    }
  } else if (style === 'jazz_swing') {
    const swingSkip = 2 / 3;
    if (is34(time)) {
      // Jazz Waltz
      rawHits.push({ beat: 0, voice: 'ride', velocity: 0.76 });
      rawHits.push({ beat: 1, voice: 'ride', velocity: 0.72 });
      rawHits.push({ beat: 1, voice: 'hihat_closed', velocity: 0.68 });
      rawHits.push({ beat: 1 + swingSkip, voice: 'ride', velocity: 0.56 });
      rawHits.push({ beat: 2, voice: 'ride', velocity: 0.72 });
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.45 });
    } else if (is68(time)) {
      rawHits.push({ beat: 0, voice: 'ride', velocity: 0.74 });
      rawHits.push({ beat: 1.0, voice: 'ride', velocity: 0.58 });
      rawHits.push({ beat: 1.5, voice: 'ride', velocity: 0.78 });
      rawHits.push({ beat: 1.5, voice: 'hihat_closed', velocity: 0.66 });
      rawHits.push({ beat: 2.5, voice: 'ride', velocity: 0.58 });
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.48 });
    } else {
      for (let beat = 0; beat < Math.floor(maxBeats); beat++) {
        rawHits.push({ beat, voice: 'ride', velocity: beat % 2 === 0 ? 0.72 : 0.82 });
        if (beat % 2 === 1) {
          rawHits.push({ beat, voice: 'hihat_closed', velocity: 0.68 });
          if (beat + swingSkip < maxBeats - EPSILON) {
            rawHits.push({ beat: beat + swingSkip, voice: 'ride', velocity: 0.58 });
          }
        }
        rawHits.push({ beat, voice: 'kick', velocity: 0.36 });
      }
      // Subtle comping snare accents on odd bars
      if (measureIndex % 2 === 1) {
        rawHits.push({ beat: 2 + swingSkip, voice: 'rimshot', velocity: 0.44 });
      }
    }
  } else if (style === 'blues_shuffle') {
    // Classic Chicago / Texas shuffle triplet feel (beat + beat + 2/3)
    const swingSkip = 2 / 3;
    const wholeBeats = Math.floor(maxBeats);
    for (let beat = 0; beat < wholeBeats; beat++) {
      rawHits.push({ beat, voice: 'ride', velocity: beat % 2 === 0 ? 0.72 : 0.64 });
      rawHits.push({ beat, voice: 'hihat_closed', velocity: 0.54 });
      if (beat + swingSkip < maxBeats - EPSILON) {
        rawHits.push({ beat: beat + swingSkip, voice: 'ride', velocity: 0.56 });
        rawHits.push({ beat: beat + swingSkip, voice: 'hihat_closed', velocity: 0.42 });
      }
    }
    if (is68(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1.5, voice: 'snare', velocity: 0.86 });
      rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.72 });
    } else if (is34(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.9 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.84 });
      rawHits.push({ beat: 2 + swingSkip, voice: 'kick', velocity: 0.68 });
    } else {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.88 });
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.86 });
      if (measureIndex % 2 === 1) {
        rawHits.push({ beat: 2 + swingSkip, voice: 'kick', velocity: 0.72 });
      }
      rawHits.push({ beat: 3, voice: 'snare', velocity: 0.88 });
    }
  } else if (style === 'slow_blues_6_8') {
    // Deep slow blues feel (built naturally for 6/8, with graceful fallback to 12/8-triplet in 4/4)
    if (is68(time)) {
      for (let i = 0; i < 6; i++) {
        const beat = i * 0.5;
        rawHits.push({
          beat,
          voice: 'ride',
          velocity: i === 0 || i === 3 ? 0.72 : 0.46,
        });
      }
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1.0, voice: 'kick', velocity: 0.62 });
      rawHits.push({ beat: 1.5, voice: 'snare', velocity: 0.86 });
      if (measureIndex % 2 === 1) {
        rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.7 });
      }
    } else {
      // Triplet 12/8 slow blues inside 4/4 or 3/4
      const wholeBeats = Math.floor(maxBeats);
      for (let b = 0; b < wholeBeats; b++) {
        rawHits.push({ beat: b, voice: 'ride', velocity: 0.7 });
        rawHits.push({ beat: b + 1 / 3, voice: 'ride', velocity: 0.42 });
        rawHits.push({ beat: b + 2 / 3, voice: 'ride', velocity: 0.48 });
      }
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 1, voice: 'snare', velocity: 0.86 });
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.82 });
      rawHits.push({ beat: 2 + 2 / 3, voice: 'kick', velocity: 0.66 });
      if (maxBeats >= 4) {
        rawHits.push({ beat: 3, voice: 'snare', velocity: 0.86 });
      }
    }
  } else if (style === 'reggae') {
    // Classic One-Drop reggae: rimshot + kick on beat 3 (empty beat 1!), steady swung 8ths on hi-hat
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      const isOff = Math.abs(b % 1 - 0.5) < EPSILON;
      rawHits.push({
        beat: b,
        voice: isOff && b === 1.5 ? 'hihat_open' : 'hihat_closed',
        velocity: isOff ? 0.64 : 0.4,
      });
    }
    if (is34(time)) {
      rawHits.push({ beat: 1, voice: 'kick', velocity: 0.88 });
      rawHits.push({ beat: 1, voice: 'rimshot', velocity: 0.82 });
    } else if (is68(time)) {
      rawHits.push({ beat: 1.5, voice: 'kick', velocity: 0.9 });
      rawHits.push({ beat: 1.5, voice: 'rimshot', velocity: 0.84 });
    } else {
      rawHits.push({ beat: 2, voice: 'kick', velocity: 0.92 });
      rawHits.push({ beat: 2, voice: 'rimshot', velocity: 0.86 });
      rawHits.push({ beat: 3.5, voice: 'rimshot', velocity: 0.54 });
    }
  } else if (style === 'ballad') {
    for (let b = 0; b < maxBeats - EPSILON; b += 0.5) {
      rawHits.push({
        beat: b,
        voice: 'ride',
        velocity: Math.abs(b % 1) < EPSILON ? 0.48 : 0.32,
      });
    }
    if (is34(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.74 });
      rawHits.push({ beat: 1, voice: 'rimshot', velocity: 0.52 });
      rawHits.push({ beat: 2, voice: 'rimshot', velocity: 0.46 });
    } else if (is68(time)) {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.76 });
      rawHits.push({ beat: 1.5, voice: 'rimshot', velocity: 0.58 });
    } else {
      rawHits.push({ beat: 0, voice: 'kick', velocity: 0.76 });
      rawHits.push({ beat: 1, voice: 'rimshot', velocity: 0.54 });
      rawHits.push({ beat: 2.5, voice: 'kick', velocity: 0.64 });
      rawHits.push({ beat: 3, voice: 'rimshot', velocity: 0.56 });
    }
  }

  if (isPhraseEnd) {
    appendPhraseFill(rawHits, style, time);
  }

  // A fill may land on a beat the groove already plays: keep only the loudest hit
  const loudest = new Map<string, PatternHit>();
  for (const hit of rawHits) {
    const slot = `${hit.voice}@${hit.beat.toFixed(4)}`;
    const previous = loudest.get(slot);
    if (!previous || hit.velocity > previous.velocity) loudest.set(slot, hit);
  }

  return Array.from(loudest.values())
    .filter((h) => h.beat >= -EPSILON && h.beat < maxBeats - EPSILON)
    .sort((a, b) => a.beat - b.beat)
    .map((h) => ({
      measureIndex,
      beat: Math.round(h.beat * 10000) / 10000,
      voice: h.voice,
      velocity: h.velocity,
    }));
}

function getCompPatternForStyle(
  style: BackingStyle,
  time: TimeSignature,
): CompPatternHit[] {
  const maxBeats = time.quarterBeats;

  if (is68(time)) {
    if (style === 'slow_blues_6_8' || style === 'ballad') {
      return [
        { beat: 0, duration: 1.4, velocity: 0.72 },
        { beat: 1.5, duration: 1.4, velocity: 0.64 },
      ];
    }
    return [
      { beat: 0, duration: 1.0, velocity: 0.74 },
      { beat: 1.0, duration: 0.5, velocity: 0.56 },
      { beat: 1.5, duration: 1.4, velocity: 0.68 },
    ];
  }

  if (is34(time)) {
    return [
      { beat: 0, duration: 1.5, velocity: 0.74 },
      { beat: 1.5, duration: 1.4, velocity: 0.64 },
    ];
  }

  switch (style) {
    case 'metronome_only':
      return [{ beat: 0, duration: maxBeats, velocity: 0.55 }];
    case 'pop_rock':
      return [
        { beat: 0, duration: 1.5, velocity: 0.78 },
        { beat: 1.5, duration: 1.0, velocity: 0.65 },
        { beat: 2.5, duration: 1.5, velocity: 0.72 },
      ];
    case 'rock':
      return [
        { beat: 0, duration: 1.0, velocity: 0.82 },
        { beat: 1.0, duration: 1.0, velocity: 0.72 },
        { beat: 2.0, duration: 1.0, velocity: 0.8 },
        { beat: 3.0, duration: 1.0, velocity: 0.74 },
      ];
    case 'bossa':
      return [
        { beat: 0, duration: 1.0, velocity: 0.74 },
        { beat: 1.5, duration: 1.0, velocity: 0.68 },
        { beat: 3.0, duration: 0.75, velocity: 0.66 },
      ];
    case 'samba':
      return [
        { beat: 0, duration: 0.65, velocity: 0.76 },
        { beat: 0.75, duration: 0.6, velocity: 0.68 },
        { beat: 1.5, duration: 0.7, velocity: 0.72 },
        { beat: 2.5, duration: 0.55, velocity: 0.68 },
        { beat: 3.25, duration: 0.65, velocity: 0.7 },
      ];
    case 'funk':
      return [
        { beat: 0, duration: 0.35, velocity: 0.8 },
        { beat: 0.75, duration: 0.25, velocity: 0.65 },
        { beat: 1.5, duration: 0.35, velocity: 0.72 },
        { beat: 2.5, duration: 0.35, velocity: 0.74 },
        { beat: 3.5, duration: 0.35, velocity: 0.65 },
      ];
    case 'soul_motown':
      return [
        { beat: 0, duration: 0.9, velocity: 0.76 },
        { beat: 1.0, duration: 0.8, velocity: 0.68 },
        { beat: 2.0, duration: 0.9, velocity: 0.74 },
        { beat: 3.0, duration: 0.85, velocity: 0.7 },
      ];
    case 'jazz_swing':
      return [
        { beat: 0, duration: 0.85, velocity: 0.7 },
        { beat: 1.6667, duration: 0.65, velocity: 0.64 },
        { beat: 3.0, duration: 0.75, velocity: 0.62 },
      ];
    case 'blues_shuffle':
      return [
        { beat: 0, duration: 0.9, velocity: 0.78 },
        { beat: 1.6667, duration: 0.6, velocity: 0.68 },
        { beat: 2.6667, duration: 0.6, velocity: 0.66 },
      ];
    case 'slow_blues_6_8':
      return [
        { beat: 0, duration: 1.9, velocity: 0.72 },
        { beat: 2.0, duration: 1.9, velocity: 0.65 },
      ];
    case 'reggae':
      // Classic reggae skank on the "and" of 1, 2, 3, 4 (beats 0.5, 1.5, 2.5, 3.5)
      return [
        { beat: 0.5, duration: 0.28, velocity: 0.76 },
        { beat: 1.5, duration: 0.28, velocity: 0.78 },
        { beat: 2.5, duration: 0.28, velocity: 0.76 },
        { beat: 3.5, duration: 0.28, velocity: 0.78 },
      ];
    case 'ballad':
      return [
        { beat: 0, duration: Math.min(2, maxBeats), velocity: 0.65 },
        { beat: 2, duration: Math.max(0.5, maxBeats - 2), velocity: 0.58 },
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
 * with the document's time signature, backing style, rhythm training mode, and chord changes.
 */
export function generateBackingEvents(
  doc: EpartDocument,
  options: BackingGenerationOptions = {},
): BackingTrackEvents {
  const drums: DrumHitEvent[] = [];
  const comp: CompHitEvent[] = [];
  const rhythmMode: RhythmTrainingMode = options.rhythmMode ?? 'normal';
  const fillsEnabled = options.fills ?? doc.backing.fills ?? true;
  const totalMeasures = doc.measures.length;

  for (const measure of doc.measures) {
    // Gap-click silences the rhythm track on every 4th measure to train internal timekeeping
    const isGapMeasure = rhythmMode === 'gap_click' && measure.index % 4 === 3;

    if (!isGapMeasure) {
      const measureDrums =
        rhythmMode === 'backbeat_2_4'
          ? generateBackbeatMetronome(doc.time, measure.index)
          : generateDrumHitsForMeasure(
              doc.backing.style,
              doc.time,
              measure.index,
              totalMeasures,
              fillsEnabled,
              Boolean(measure.section),
            );
      drums.push(...measureDrums);
    }

    if (doc.backing.comp === 'none' || measure.chords.length === 0) {
      continue;
    }

    const basePattern = getCompPatternForStyle(doc.backing.style, doc.time);

    // Ensure every chord change inside the measure is articulated (except reggae skank unless beat > 0)
    const hitBeats = new Map<number, CompPatternHit>();
    for (const hit of basePattern) {
      if (hit.beat < doc.time.quarterBeats - EPSILON) {
        hitBeats.set(Math.round(hit.beat * 1000) / 1000, hit);
      }
    }
    for (const seg of measure.chords) {
      if (doc.backing.style === 'reggae' && seg.startBeat === 0) continue;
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

export const ALL_BACKING_STYLES = BACKING_STYLE_LIST;
