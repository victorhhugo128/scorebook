import fs from 'node:fs';
import path from 'node:path';
import {
  buildBackingYamlFromChords,
  eventTones,
  formatMidiInspectionSummary,
  inspectMidiBuffer,
  midiToPitch,
  validateEpartYaml,
  type BackingStyle,
  type CompInstrument,
  type InstrumentId,
  type ValidationIssue,
  type ValidationResult,
} from '@epart/core';

export interface FileValidationReport {
  file: string;
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface ValidateCommandResult {
  exitCode: number;
  reports: FileValidationReport[];
  output: string;
}

export function collectEpartFiles(targetPath: string): string[] {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Path not found: ${targetPath}`);
  }

  const stat = fs.statSync(resolved);
  if (stat.isFile()) {
    return [resolved];
  }

  const found: string[] = [];
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.isFile() &&
        (entry.name.endsWith('.epart.yaml') || entry.name.endsWith('.epart.yml'))
      ) {
        found.push(full);
      }
    }
  };
  walk(resolved);
  return found.sort();
}

/** What a command that could not do its work says; in JSON, for who asked for it. */
export function failure(
  message: string,
  json = false,
  details: object = {},
): { exitCode: number; output: string } {
  return {
    exitCode: 1,
    output: json
      ? JSON.stringify({ valid: false, error: message, ...details }, null, 2)
      : `Error: ${message}`,
  };
}

const isFolder = (file: string) => fs.statSync(file, { throwIfNoEntry: false })?.isDirectory();

/** Path of a file that must be there to be read. */
function existingFile(filePath: string, what: string): string {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) throw new Error(`${what} not found: ${filePath}`);
  if (isFolder(resolved)) throw new Error(`${filePath} is a folder, not a file.`);
  return resolved;
}

function formatIssueLine(issue: ValidationIssue): string {
  const locParts: string[] = [];
  if (issue.line !== undefined) locParts.push(`line ${issue.line}`);
  if (issue.measure !== undefined) locParts.push(`M${issue.measure}`);
  if (issue.token !== undefined) locParts.push(`"${issue.token}"`);
  const loc = locParts.length > 0 ? ` [${locParts.join(', ')}]` : '';
  const tag = issue.severity === 'error' ? 'ERROR' : 'WARN ';
  let line = `  ${tag} (${issue.code})${loc}: ${issue.message}`;
  if (issue.suggestion) {
    line += `\n        -> ${issue.suggestion}`;
  }
  return line;
}

export function runValidateCommand(
  targetPath: string,
  options: { json?: boolean; cwd?: string } = {},
): ValidateCommandResult {
  const files = collectEpartFiles(targetPath);
  const cwd = options.cwd ?? process.cwd();

  if (files.length === 0) {
    const msg = `No .epart.yaml files found in "${targetPath}".`;
    return {
      exitCode: 1,
      reports: [],
      output: options.json ? JSON.stringify({ valid: false, error: msg, files: [] }, null, 2) : msg,
    };
  }

  const reports: FileValidationReport[] = [];
  let totalErrors = 0;
  let totalWarnings = 0;

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const result: ValidationResult = validateEpartYaml(content);
    const rel = path.relative(cwd, file) || file;
    reports.push({
      file: rel,
      valid: result.valid,
      errors: result.errors,
      warnings: result.warnings,
    });
    totalErrors += result.errors.length;
    totalWarnings += result.warnings.length;
  }

  const allValid = totalErrors === 0;

  if (options.json) {
    return {
      exitCode: allValid ? 0 : 1,
      reports,
      output: JSON.stringify(
        {
          valid: allValid,
          summary: {
            files: reports.length,
            errors: totalErrors,
            warnings: totalWarnings,
          },
          files: reports,
        },
        null,
        2,
      ),
    };
  }

  const lines: string[] = [];
  for (const r of reports) {
    const status = r.valid ? 'OK  ' : 'FAIL';
    lines.push(
      `${status} ${r.file} (${r.errors.length} error(s), ${r.warnings.length} warning(s))`,
    );
    for (const err of r.errors) {
      lines.push(formatIssueLine(err));
    }
    for (const warn of r.warnings) {
      lines.push(formatIssueLine(warn));
    }
  }

  lines.push('');
  lines.push(
    `Checked ${reports.length} file(s): ${totalErrors} error(s), ${totalWarnings} warning(s).`,
  );

  return {
    exitCode: allValid ? 0 : 1,
    reports,
    output: lines.join('\n'),
  };
}

/** Saves a result and says so. A file that is already there is only replaced when told to. */
function saveOutput(
  out: string,
  content: string,
  what: string,
  { force, json }: { force?: boolean; json?: boolean },
): { exitCode: number; output: string } {
  const outPath = path.resolve(out);
  if (isFolder(outPath)) return failure(`${out} is a folder, not a file.`, json);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  try {
    fs.writeFileSync(outPath, content, { encoding: 'utf8', flag: force ? 'w' : 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return failure(`${out} already exists. Use --force to replace it.`, json);
  }
  return { exitCode: 0, output: `Wrote ${what} to ${out}` };
}

export interface FromChordsCliOptions {
  key?: string;
  instrument?: InstrumentId;
  style?: BackingStyle;
  comp?: CompInstrument;
  tempo?: number;
  time?: string;
  title?: string;
  out?: string;
  /** Replaces the file of `out` if there is one. */
  force?: boolean;
}

export function runFromChordsCommand(
  progression: string,
  options: FromChordsCliOptions = {},
): { exitCode: number; output: string; yaml: string } {
  const result = buildBackingYamlFromChords(progression, {
    key: options.key,
    instrument: options.instrument,
    style: options.style,
    comp: options.comp,
    tempo: options.tempo,
    time: options.time,
    title: options.title,
  });

  if (result.measures.length === 0) {
    return {
      exitCode: 1,
      yaml: '',
      output: 'Error: no chords could be parsed from the given progression.',
    };
  }

  if (result.invalidChords.length > 0) {
    return {
      exitCode: 1,
      yaml: result.yaml,
      output: `Error: unrecognized chord(s): ${result.invalidChords.join(', ')}`,
    };
  }

  const validation = validateEpartYaml(result.yaml);
  if (!validation.valid) {
    const errs = validation.errors.map(formatIssueLine).join('\n');
    return {
      exitCode: 1,
      yaml: result.yaml,
      output: `Generated YAML failed validation:\n${errs}`,
    };
  }

  if (options.out) {
    const what = `${result.measures.length}-measure backing file`;
    const { force } = options;
    return { ...saveOutput(options.out, result.yaml, what, { force }), yaml: result.yaml };
  }

  return {
    exitCode: 0,
    yaml: result.yaml,
    output: result.yaml,
  };
}

export interface MidiInspectCliOptions {
  track?: number;
  maxMeasures?: number;
  out?: string;
  /** Replaces the file of `out` if there is one. */
  force?: boolean;
  json?: boolean;
}

export function runMidiInspectCommand(
  midiFilePath: string,
  options: MidiInspectCliOptions = {},
): { exitCode: number; output: string } {
  const buffer = fs.readFileSync(existingFile(midiFilePath, 'MIDI file'));
  if (buffer.toString('latin1', 0, 4) !== 'MThd') {
    return failure(`${midiFilePath} is not a MIDI file.`, options.json);
  }
  const report = inspectMidiBuffer(buffer, {
    trackIndex: options.track,
    maxMeasures: options.maxMeasures,
  });

  if (options.track !== undefined && !report.tracks[options.track]) {
    const known = report.tracks.map(({ index, name }) => `${index} (${name})`).join(', ');
    return failure(
      `track ${options.track} not found. The file has: ${known || 'no tracks'}.`,
      options.json,
    );
  }

  const formatted = options.json
    ? JSON.stringify(report, null, 2)
    : formatMidiInspectionSummary(report);

  if (options.out) {
    return saveOutput(options.out, formatted, 'MIDI inspection report', options);
  }

  return {
    exitCode: 0,
    output: formatted,
  };
}

export interface StudyInfoSummary {
  file: string;
  title: string;
  mode: string;
  level?: string;
  instrument: string;
  key?: string;
  time: string;
  tempo: { default: number; min: number; max: number; ramp_bpm?: number };
  backing: { style: string; comp: string };
  measures: number;
  estimatedDurationSec: number;
  chords: string[];
  noteCount: number;
  pitchRange: { min: string; max: string } | null;
  fretRange: { min: number; max: number } | null;
  stringsUsed: string[];
  valid: boolean;
  errorCount: number;
  warningCount: number;
}

export function runInfoCommand(
  filePath: string,
  options: { json?: boolean } = {},
): { exitCode: number; output: string; info?: StudyInfoSummary } {
  const content = fs.readFileSync(existingFile(filePath, 'File'), 'utf8');
  const result = validateEpartYaml(content);

  if (!result.document) {
    if (options.json) {
      return failure(`Could not parse ${filePath}.`, true, { errors: result.errors });
    }
    const errLines = result.errors.map(formatIssueLine).join('\n');
    return {
      exitCode: 1,
      output: `Could not parse ${filePath}:\n${errLines}`,
    };
  }

  const doc = result.document;
  let noteCount = 0;
  let minMidi = Infinity;
  let maxMidi = -Infinity;
  let minFret = Infinity;
  let maxFret = -Infinity;
  const stringsUsedSet = new Set<string>();
  const chordSequence: string[] = [];

  for (const m of doc.measures) {
    if (m.chords.length > 0) {
      chordSequence.push(m.chords.map((c) => c.symbol).join(' '));
    }
    for (const ev of [...m.events, ...(m.leftEvents ?? [])].flatMap(eventTones)) {
      noteCount++;
      if (ev.midi !== undefined) {
        if (ev.midi < minMidi) minMidi = ev.midi;
        if (ev.midi > maxMidi) maxMidi = ev.midi;
      }
      if (ev.position) {
        stringsUsedSet.add(ev.position.string);
        if (ev.position.fret < minFret) minFret = ev.position.fret;
        if (ev.position.fret > maxFret) maxFret = ev.position.fret;
      }
    }
  }

  const totalQuarterBeats = doc.measures.length * doc.time.quarterBeats;
  const estimatedDurationSec = Math.round(((totalQuarterBeats * 60) / doc.tempo.default) * 10) / 10;

  // Order strings in instrument order
  const stringsUsed = doc.instrumentProfile.strings
    .map((s) => s.name)
    .filter((name) => stringsUsedSet.has(name));

  const info: StudyInfoSummary = {
    file: filePath,
    title: doc.title,
    mode: doc.mode,
    level: doc.level,
    instrument: `${doc.instrument} (${doc.instrumentProfile.name})`,
    key: doc.key,
    time: doc.time.raw,
    tempo: doc.tempo,
    backing: { style: doc.backing.style, comp: doc.backing.comp },
    measures: doc.measures.length,
    estimatedDurationSec,
    chords: chordSequence,
    noteCount,
    pitchRange:
      noteCount > 0 && Number.isFinite(minMidi)
        ? { min: midiToPitch(minMidi), max: midiToPitch(maxMidi) }
        : null,
    fretRange:
      Number.isFinite(minFret) && Number.isFinite(maxFret)
        ? { min: minFret, max: maxFret }
        : null,
    stringsUsed,
    valid: result.valid,
    errorCount: result.errors.length,
    warningCount: result.warnings.length,
  };

  if (options.json) {
    return {
      exitCode: result.valid ? 0 : 1,
      output: JSON.stringify(info, null, 2),
      info,
    };
  }

  const lines = [
    `Title:      ${info.title}`,
    `Mode:       ${info.mode}`,
    `Level:      ${info.level ?? '-'}`,
    `Instrument: ${info.instrument}`,
    `Key / Time: ${info.key ?? '-'} | ${info.time}`,
    `Tempo:      ${info.tempo.default} BPM (range ${info.tempo.min}-${info.tempo.max}${
      info.tempo.ramp_bpm ? `, ramp +${info.tempo.ramp_bpm} BPM` : ''
    })`,
    `Backing:    style=${info.backing.style}, comp=${info.backing.comp}`,
    `Measures:   ${info.measures} (~${info.estimatedDurationSec}s at ${info.tempo.default} BPM)`,
    `Chords:     ${info.chords.length > 0 ? info.chords.join(' | ') : '(none)'}`,
    `Notes:      ${info.noteCount}`,
    `Pitch Span: ${info.pitchRange ? `${info.pitchRange.min} – ${info.pitchRange.max}` : '(none)'}`,
    `Frets Used: ${info.fretRange ? `${info.fretRange.min} – ${info.fretRange.max}` : '(none)'}`,
    `Strings:    ${info.stringsUsed.length > 0 ? info.stringsUsed.join(', ') : '(none)'}`,
    `Validation: ${info.valid ? 'VALID' : 'INVALID'} (${info.errorCount} error(s), ${info.warningCount} warning(s))`,
  ];

  return {
    exitCode: result.valid ? 0 : 1,
    output: lines.join('\n'),
    info,
  };
}
