import { Interval, Note } from 'tonal';
import { classifyNoteRole, resolveChord, resolveChordOverRoot } from './harmony.js';
import { midiToPitch, suggestPosition, toDisplayPitch } from './instruments.js';
import type {
  ChordSegment,
  DurationDenom,
  EpartDocument,
  GuideBassMode,
  ResolvedNoteEvent,
} from './types.js';

const EPSILON = 1e-4;

function pickBassMidiForPitchClass(
  pitchClass: string,
  minMidi: number,
  maxMidi: number,
  preferredMidi: number,
): number | null {
  const chroma = Note.chroma(pitchClass);
  if (chroma === undefined) return null;
  let best: number | null = null;
  let bestDist = Infinity;
  for (let m = minMidi; m <= maxMidi; m++) {
    if (m % 12 === chroma) {
      const dist = Math.abs(m - preferredMidi);
      if (dist < bestDist) {
        bestDist = dist;
        best = m;
      }
    }
  }
  return best;
}

function durationSpecFromBeats(beats: number): {
  denom: DurationDenom;
  dotted: boolean;
  triplet: boolean;
  beats: number;
  raw: string;
} {
  if (beats >= 3.5) return { denom: 1, dotted: false, triplet: false, beats, raw: '/1' };
  if (beats >= 2.75) return { denom: 2, dotted: true, triplet: false, beats, raw: '/2.' };
  if (beats >= 1.75) return { denom: 2, dotted: false, triplet: false, beats, raw: '/2' };
  if (beats >= 1.25) return { denom: 4, dotted: true, triplet: false, beats, raw: '/4.' };
  if (beats >= 0.75) return { denom: 4, dotted: false, triplet: false, beats, raw: '/4' };
  return { denom: 8, dotted: false, triplet: false, beats, raw: '/8' };
}

function findNextChordRoot(
  doc: EpartDocument,
  measureIndex: number,
  segIndex: number,
): string | undefined {
  const currentMeasure = doc.measures[measureIndex];
  if (currentMeasure && segIndex + 1 < currentMeasure.chords.length) {
    return currentMeasure.chords[segIndex + 1].root;
  }
  const total = doc.measures.length;
  for (let offset = 1; offset <= total; offset++) {
    const m = doc.measures[(measureIndex + offset) % total];
    if (m && m.chords.length > 0) {
      return m.chords[0].root;
    }
  }
  return undefined;
}

/**
 * Generates deterministic, ergonomic guide basslines for Backing Mode so bassists can hear
 * and visualize a reference groove (roots, root+5th, arpeggio, or walking bass) and mute it
 * in the mixer when ready to play solo.
 */
export function generateGuideBassEvents(
  doc: EpartDocument,
  mode: GuideBassMode,
): Map<number, ResolvedNoteEvent[]> {
  const result = new Map<number, ResolvedNoteEvent[]>();
  if (mode === 'off') return result;

  const profile = doc.instrumentProfile;
  // Guitars and keyboards read the same line one octave above the bass
  const shift = profile.family === 'bass' ? 0 : 12;
  const lowestOpen = Math.max(profile.range.low, 23 + shift); // B0 (23) for 5-str, E1 (28) for 4-str
  const minBassMidi = Math.max(lowestOpen, 26 + shift); // Stay punchy above D1/E1 (still uses B-string frets 3-8 nicely)
  const maxRootMidi = (profile.family === 'guitar' ? 51 : 44 + shift); // Always an octave of roots
  const maxBassMidi = 50 + shift + (profile.family === 'guitar' ? 5 : 0); // D3
  const preferFlatsKey = Boolean(doc.key && doc.key.includes('b')) || doc.key === 'F';

  let anchorFret = 5;
  let lastMidi = 36 + shift; // C2 comfortable bass anchor

  const buildNote = (
    measureIndex: number,
    eventIndex: number,
    seg: ChordSegment,
    midi: number,
    startBeat: number,
    durationBeats: number,
  ): ResolvedNoteEvent => {
    const preferFlats = preferFlatsKey || seg.root.includes('b');
    const pitch = midiToPitch(midi, preferFlats);
    const pos = suggestPosition(profile, midi, anchorFret);
    if (pos && pos.fret > 0) {
      anchorFret = pos.fret;
    }
    lastMidi = midi;

    const chordInfo = resolveChord(seg.symbol);
    const classified = classifyNoteRole(
      pitch,
      seg.root,
      seg.chordNotes,
      chordInfo.intervals,
      seg.scaleNotes,
    );

    return {
      id: `guide-m${measureIndex + 1}-e${eventIndex}`,
      measureIndex,
      eventIndex,
      kind: 'note',
      raw: pitch,
      startBeat: Math.round(startBeat * 10000) / 10000,
      durationBeats: Math.round(durationBeats * 10000) / 10000,
      duration: durationSpecFromBeats(durationBeats),
      pitch,
      midi,
      displayPitch: toDisplayPitch(profile, pitch),
      position: pos ? { string: pos.string, fret: pos.fret } : undefined,
      positionSuggested: true,
      techniques: [],
      tie: false,
      chordSymbol: seg.symbol,
      degree: classified.degree,
      role: classified.role,
    };
  };

  for (const measure of doc.measures) {
    const events: ResolvedNoteEvent[] = [];
    let eventIdx = 0;

    for (let sIdx = 0; sIdx < measure.chords.length; sIdx++) {
      const seg = measure.chords[sIdx];
      const rootMidi =
        pickBassMidiForPitchClass(
          seg.root,
          minBassMidi,
          maxRootMidi,
          Math.min(41 + shift, lastMidi),
        ) ?? 36 + shift;

      // Degrees are found by their interval, because the notes may begin with a written bass
      const chord = resolveChordOverRoot(seg.symbol);
      const toneMidi = (degree: RegExp) => {
        const interval = chord.intervals.find((name) => degree.test(name));
        if (!interval) return undefined;
        const midi = rootMidi + (Interval.semitones(interval) % 12);
        return midi > maxBassMidi ? midi - 12 : midi;
      };
      const octaveMidi = rootMidi + 12 > maxBassMidi ? undefined : rootMidi + 12;
      const fifthMidi = toneMidi(/^5/) ?? octaveMidi ?? rootMidi;
      // A suspended chord has a 4th or a 2nd in the place of the 3rd
      const thirdMidi = toneMidi(/^3/) ?? toneMidi(/^(2|4|11)/) ?? fifthMidi;
      const seventhMidi = toneMidi(/^[67]/) ?? octaveMidi ?? thirdMidi;

      const dur = seg.durationBeats;
      const start = seg.startBeat;

      if (mode === 'roots') {
        if (doc.backing.style === 'bossa' && dur >= 3.5) {
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start, 1.5));
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start + 1.5, 0.5));
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start + 2.0, 1.5));
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start + 3.5, 0.5));
        } else if (dur >= 2.5) {
          const half = dur / 2;
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start, half));
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start + half, dur - half));
        } else {
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start, dur));
        }
      } else if (mode === 'root_fifth') {
        // Choose 5th either above or below (within comfortable range)
        const below = fifthMidi > rootMidi ? fifthMidi - 12 : fifthMidi;
        const lowFifth = below >= lowestOpen + 1 ? below : fifthMidi;
        const chosenFifth = rootMidi >= 40 + shift ? lowFifth : fifthMidi;
        if (dur >= 3.5) {
          if (doc.backing.style === 'bossa' || doc.backing.style === 'samba') {
            events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start, 1.5));
            events.push(buildNote(measure.index, eventIdx++, seg, chosenFifth, start + 1.5, 0.5));
            events.push(buildNote(measure.index, eventIdx++, seg, chosenFifth, start + 2.0, 1.5));
            events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start + 3.5, 0.5));
          } else {
            events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start, 2.0));
            events.push(buildNote(measure.index, eventIdx++, seg, chosenFifth, start + 2.0, dur - 2.0));
          }
        } else if (dur >= 1.5) {
          const half = dur / 2;
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start, half));
          events.push(buildNote(measure.index, eventIdx++, seg, chosenFifth, start + half, dur - half));
        } else {
          events.push(buildNote(measure.index, eventIdx++, seg, rootMidi, start, dur));
        }
      } else if (mode === 'arpeggio') {
        const arpNotes = [rootMidi, thirdMidi, fifthMidi, seventhMidi];
        const step = dur >= 3.5 ? 1.0 : dur >= 1.5 ? 0.5 : dur;
        const count = Math.max(1, Math.floor(dur / step + EPSILON));
        for (let i = 0; i < count; i++) {
          const noteMidi = arpNotes[i % arpNotes.length];
          const noteStart = start + i * step;
          const noteDur = Math.min(step, start + dur - noteStart);
          if (noteDur > EPSILON) {
            events.push(buildNote(measure.index, eventIdx++, seg, noteMidi, noteStart, noteDur));
          }
        }
      } else if (mode === 'walking') {
        // Walking bass: quarter-note steps with chromatic/diatonic approach into next chord's root
        const nextRoot = findNextChordRoot(doc, measure.index, sIdx);
        const nextRootMidi = nextRoot
          ? pickBassMidiForPitchClass(nextRoot, minBassMidi, maxRootMidi, rootMidi) ?? rootMidi
          : rootMidi;

        const step = doc.time.denominator === 8 && doc.time.numerator === 6 ? 0.5 : 1.0;
        const count = Math.max(1, Math.round(dur / step));

        for (let i = 0; i < count; i++) {
          let chosenMidi: number;
          if (i === 0) {
            chosenMidi = rootMidi;
          } else if (i === count - 1 && count >= 2) {
            // Approach note: 1 semitone below or above the upcoming chord root
            const approachBelow = nextRootMidi - 1;
            const approachAbove = nextRootMidi + 1;
            if (nextRootMidi === rootMidi) {
              chosenMidi = fifthMidi;
            } else if (Math.abs(approachBelow - lastMidi) <= Math.abs(approachAbove - lastMidi) && approachBelow >= lowestOpen) {
              chosenMidi = approachBelow;
            } else {
              chosenMidi = approachAbove;
            }
          } else if (i === 1) {
            chosenMidi = thirdMidi;
          } else if (i === 2) {
            chosenMidi = fifthMidi;
          } else {
            chosenMidi = seventhMidi;
          }

          const noteStart = start + i * step;
          const noteDur = Math.min(step, start + dur - noteStart);
          if (noteDur > EPSILON) {
            events.push(buildNote(measure.index, eventIdx++, seg, chosenMidi, noteStart, noteDur));
          }
        }
      }
    }

    result.set(measure.index, events);
  }

  return result;
}
