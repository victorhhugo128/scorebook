import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import midiPkg from '@tonejs/midi';
import type { Midi as MidiType } from '@tonejs/midi';
import { afterEach, describe, expect, it } from 'vitest';
import {
  runFromChordsCommand,
  runInfoCommand,
  runMidiInspectCommand,
  runValidateCommand,
} from './commands.js';

const MidiCtor =
  (midiPkg as unknown as { Midi?: typeof MidiType }).Midi ??
  (midiPkg as unknown as typeof MidiType);

const REPO_ROOT = path.resolve(process.cwd());
const STUDIES_DIR = path.join(REPO_ROOT, 'studies');

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-cli-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('CLI commands', () => {
  it('validates all initial studies with 0 errors and 0 warnings', () => {
    const res = runValidateCommand(STUDIES_DIR, { cwd: REPO_ROOT });
    expect(res.exitCode).toBe(0);
    expect(res.reports.length).toBeGreaterThanOrEqual(4);
    for (const r of res.reports) {
      expect(r.valid).toBe(true);
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
    }
  });

  it('supports --json output and returns exitCode 1 for invalid files', () => {
    const tmp = makeTempDir();
    const badFile = path.join(tmp, 'broken.epart.yaml');
    fs.writeFileSync(
      badFile,
      `title: "Bad"\nmode: study\ninstrument: bass_4_eadg\ntime: 4/4\nmeasures:\n  - notes: "B0/4@B0"\n`,
      'utf8',
    );
    const res = runValidateCommand(badFile, { json: true });
    expect(res.exitCode).toBe(1);
    const parsed = JSON.parse(res.output);
    expect(parsed.valid).toBe(false);
    expect(parsed.summary.errors).toBeGreaterThan(0);
  });

  it('generates and writes valid backing file via from-chords', () => {
    const tmp = makeTempDir();
    const outPath = path.join(tmp, 'generated.epart.yaml');
    const res = runFromChordsCommand('| Am7 | D7 | Gmaj7 | Cmaj7 |', {
      key: 'G',
      instrument: 'bass_5_beadg',
      style: 'bossa',
      out: outPath,
    });
    expect(res.exitCode).toBe(0);
    expect(fs.existsSync(outPath)).toBe(true);

    const check = runValidateCommand(outPath);
    expect(check.exitCode).toBe(0);
  });

  it('inspects a MIDI file and writes summary via midi-inspect', () => {
    const tmp = makeTempDir();
    const midiPath = path.join(tmp, 'sample.mid');
    const outPath = path.join(tmp, 'summary.md');

    const midi = new MidiCtor();
    midi.name = 'CLI Sample';
    midi.header.setTempo(100);
    const bass = midi.addTrack();
    bass.name = 'Bass';
    bass.instrument.number = 33;
    bass.addNote({ midi: 28, ticks: 0, durationTicks: midi.header.ppq * 4, velocity: 0.9 });
    fs.writeFileSync(midiPath, Buffer.from(midi.toArray()));

    const res = runMidiInspectCommand(midiPath, { out: outPath });
    expect(res.exitCode).toBe(0);
    const md = fs.readFileSync(outPath, 'utf8');
    expect(md).toContain('CLI Sample');
    expect(md).toContain('E1/1');
  });

  it('prints study metadata and fret/pitch summary via info', () => {
    const studyFile = path.join(STUDIES_DIR, '02-ii-v-i-bossa-5cordas.epart.yaml');
    const res = runInfoCommand(studyFile, { json: true });
    expect(res.exitCode).toBe(0);
    expect(res.info?.measures).toBe(4);
    expect(res.info?.stringsUsed).toEqual(['B', 'E', 'A', 'D', 'G']);
    expect(res.info?.valid).toBe(true);
  });
});
