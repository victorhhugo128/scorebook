export const INSTRUMENT_IDS = [
  'bass_5_beadg',
  'bass_4_eadg',
  'electric_guitar_6',
  'acoustic_guitar_6',
  'piano_88',
] as const;

export type InstrumentId = (typeof INSTRUMENT_IDS)[number];

export type InstrumentFamily = 'bass' | 'guitar' | 'piano';

/** Lowercase `e` is the high (1st) string of guitars. */
export type StringName = 'B' | 'E' | 'A' | 'D' | 'G' | 'e';

export interface StringSpec {
  readonly name: StringName;
  readonly openPitch: string;
  readonly openMidi: number;
}

export interface InstrumentProfile {
  readonly id: InstrumentId;
  readonly family: InstrumentFamily;
  readonly name: string;
  /** Short name for the UI, in Portuguese. */
  readonly label: string;
  /** Strings ordered from lowest to highest pitch (e.g. B, E, A, D, G); empty for keyboards. */
  readonly strings: readonly StringSpec[];
  readonly frets: number;
  /** Lowest and highest playable MIDI notes. */
  readonly range: { readonly low: number; readonly high: number };
  /** `grand` is the two-staff system of the piano: treble for `notes`, bass for `left`. */
  readonly clef: 'bass' | 'treble' | 'grand';
  /** Highest finger number: 4 on fretted instruments, 5 on keyboards. */
  readonly maxFinger: 4 | 5;
  /** Visual octave shift (+1 means written one octave higher, 8vb, as for bass and guitar). */
  readonly displayOctaveShift: number;
}

export interface FretPosition {
  string: StringName;
  fret: number;
  midi: number;
  pitch: string;
}

export type Technique = 'h' | 'p' | '/' | '\\' | 'S' | 'P' | '.';

export type DurationDenom = 1 | 2 | 4 | 8 | 16 | 32;

export interface DurationSpec {
  denom: DurationDenom;
  dotted: boolean;
  triplet: boolean;
  /** Duration in quarter-note beats (e.g. /4 = 1, /8 = 0.5, /16 = 0.25). */
  beats: number;
  raw: string;
}

export type Finger = 0 | 1 | 2 | 3 | 4 | 5;

/** One extra note of a chord token (`C3/4@A3+E3@D2`): everything but the first note. */
export interface RawChordNote {
  pitch?: string;
  position?: { string: StringName; fret: number };
  finger?: Finger;
}

export interface RawNoteToken {
  kind: 'note' | 'rest' | 'ghost';
  raw: string;
  index: number;
  pitch?: string;
  position?: { string: StringName; fret: number };
  positionFirst: boolean;
  chordNotes: RawChordNote[];
  duration: DurationSpec;
  durationInherited: boolean;
  finger?: Finger;
  techniques: Technique[];
  tie: boolean;
}

export interface TokenParseError {
  token: string;
  tokenIndex: number;
  message: string;
}

export interface TokenParseResult {
  tokens: RawNoteToken[];
  errors: TokenParseError[];
}

export type IntervalRole = 'root' | 'third' | 'fifth' | 'seventh' | 'scale' | 'outside';

export interface FretboardHighlight {
  string: StringName;
  fret: number;
  midi: number;
  pitch: string;
  pitchClass: string;
  degree: string;
  role: IntervalRole;
}

export interface VoicingNote {
  pitch: string;
  midi: number;
}

export type HarmonicFunctionCategory =
  | 'tonic'
  | 'subdominant'
  | 'dominant'
  | 'secondary_dominant'
  | 'modal_interchange'
  | 'tritone_sub'
  | 'blues'
  | 'chromatic';

export interface HarmonicFunctionInfo {
  /** Roman numeral relative to the key, e.g. "IIm7", "V7", "V7/ii", "subV7", "IV7". */
  roman: string;
  category: HarmonicFunctionCategory;
  /** Human-readable functional role in Portuguese (e.g. "Subdominante", "Dominante"). */
  label: string;
  /** Concise educational description explaining the chord's role in the progression. */
  description: string;
  /** Next chord symbol when this chord acts as a direct preparation/resolution target. */
  resolvesTo?: string;
}

export interface ChordSegment {
  symbol: string;
  scale?: string;
  /** Start offset inside measure, in quarter-note beats. */
  startBeat: number;
  /** Duration inside measure, in quarter-note beats. */
  durationBeats: number;
  root: string;
  chordNotes: string[];
  scaleNotes: string[];
  voicing: VoicingNote[];
  fretboardMap: FretboardHighlight[];
  harmonicFunction?: HarmonicFunctionInfo;
}

/** A sounding note with everything needed to draw and play it. */
export interface ResolvedTone {
  /** Concert pitch (e.g. D2). */
  pitch?: string;
  midi?: number;
  /** Notation pitch shifted by instrument displayOctaveShift (e.g. D3 for bass 8vb). */
  displayPitch?: string;
  position?: { string: StringName; fret: number };
  finger?: Finger;
  degree?: string;
  role?: IntervalRole;
}

/** A written event; its own tone is the first note, `chordNotes` holds the others. */
export interface ResolvedNoteEvent extends ResolvedTone {
  id: string;
  measureIndex: number;
  eventIndex: number;
  kind: 'note' | 'rest' | 'ghost';
  raw: string;
  /** Start offset inside measure, in quarter-note beats. */
  startBeat: number;
  /** Duration in quarter-note beats. */
  durationBeats: number;
  duration: DurationSpec;
  chordNotes?: ResolvedTone[];
  positionSuggested: boolean;
  techniques: Technique[];
  tie: boolean;
  chordSymbol?: string;
}

export type StudyMode = 'study' | 'backing';

/** How hard a study is, easiest first. */
export const STUDY_LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type StudyLevel = (typeof STUDY_LEVELS)[number];

/** How far along a song of the repertoire is. */
export const SONG_STATUSES = ['learning', 'ready', 'review'] as const;
export type SongStatus = (typeof SONG_STATUSES)[number];

/** A recording of the player, lined up with the measures. */
export interface RecordingInfo {
  /** Name of the audio file, kept next to the song. */
  file: string;
  /** Tempo it was played at. */
  bpm: number;
  /** Seconds from the start of the file to the first beat of the first measure. */
  offset: number;
  /** Measures of the recording, from 1, that were taken out of the tab. */
  skip?: number[];
}

export type BackingStyle =
  | 'metronome_only'
  | 'pop_rock'
  | 'rock'
  | 'bossa'
  | 'samba'
  | 'funk'
  | 'soul_motown'
  | 'jazz_swing'
  | 'blues_shuffle'
  | 'slow_blues_6_8'
  | 'reggae'
  | 'ballad';

export type RhythmTrainingMode = 'normal' | 'backbeat_2_4' | 'gap_click';

export type GuideBassMode = 'off' | 'roots' | 'root_fifth' | 'arpeggio' | 'walking';

export type TimeScaleMultiplier = 0.5 | 1 | 2;

export type CompInstrument = 'rhodes' | 'acoustic_guitar' | 'none';

/** The chord tone at the bottom: the root, the 3rd (1st inversion), the 5th or the 7th. */
export type ChordPosition = 'root' | 'first' | 'second' | 'third';

/** How the comping picks the position of each chord: near the one before, or always the same. */
export const COMP_VOICINGS = ['auto', 'root', 'first', 'second', 'third'] as const;
export type CompVoicing = (typeof COMP_VOICINGS)[number];

export interface TempoConfig {
  default: number;
  min: number;
  max: number;
  ramp_bpm?: number;
}

export interface MixConfig {
  bass: number;
  comp: number;
  drums: number;
}

export interface BackingConfig {
  style: BackingStyle;
  comp: CompInstrument;
  /** Without it, `auto`. */
  voicing?: CompVoicing;
  mix: MixConfig;
  count_in?: boolean;
  fills?: boolean;
}

export interface TimeSignature {
  numerator: number;
  denominator: number;
  raw: string;
  /** Measure duration in quarter-note beats (e.g. 4/4 => 4, 3/4 => 3, 6/8 => 3). */
  quarterBeats: number;
  /** Duration of one time-signature beat in quarter-note beats (4 / denominator). */
  beatUnitQuarter: number;
}

export interface ResolvedMeasure {
  index: number;
  /** 1-based measure number. */
  number: number;
  /** Name of the part that starts here (e.g. "A", "Refrão"); empty where one ends and no other starts. */
  section?: string;
  chordRaw?: string;
  scaleRaw?: string;
  tip?: string;
  /** Start of the notes still to be checked by ear, in quarter-note beats. */
  review?: number[];
  notesRaw?: string;
  chords: ChordSegment[];
  events: ResolvedNoteEvent[];
  /** Left hand, on keyboards only. */
  leftEvents?: ResolvedNoteEvent[];
  totalQuarterBeats: number;
  line?: number;
}

export interface EpartDocument {
  title: string;
  mode: StudyMode;
  level?: StudyLevel;
  artist?: string;
  status?: SongStatus;
  /** Day the song was learned, as YYYY-MM-DD. */
  learned?: string;
  recording?: RecordingInfo;
  instrument: InstrumentId;
  instrumentProfile: InstrumentProfile;
  key?: string;
  time: TimeSignature;
  tempo: TempoConfig;
  backing: BackingConfig;
  measures: ResolvedMeasure[];
  /** Only in memory: the same music with one chord changed, which the guide bass follows. */
  comparedTo?: EpartDocument;
}

export type DiagnosticSeverity = 'error' | 'warning';

export interface ValidationIssue {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  /** 1-based measure number, if applicable. */
  measure?: number;
  token?: string;
  tokenIndex?: number;
  /** 1-based line number in YAML source, if available. */
  line?: number;
  suggestion?: string;
}

export interface ValidationResult {
  valid: boolean;
  document?: EpartDocument;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export type DrumVoice =
  | 'kick'
  | 'snare'
  | 'hihat_closed'
  | 'hihat_open'
  | 'ride'
  | 'crash'
  | 'tom_high'
  | 'tom_low'
  | 'rimshot'
  | 'shaker'
  | 'click_accent'
  | 'click';

export interface DrumHitEvent {
  measureIndex: number;
  /** Offset from start of measure in quarter-note beats. */
  beat: number;
  voice: DrumVoice;
  velocity: number;
}

export interface CompHitEvent {
  measureIndex: number;
  /** Offset from start of measure in quarter-note beats. */
  beat: number;
  durationBeats: number;
  notes: VoicingNote[];
  velocity: number;
  chordSymbol: string;
}

export interface BackingTrackEvents {
  drums: DrumHitEvent[];
  comp: CompHitEvent[];
}
