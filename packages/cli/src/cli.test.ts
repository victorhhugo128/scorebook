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

const STUDY = `title: "II–V–I em Dó"
mode: study
instrument: bass_5_beadg
key: C
time: 4/4
measures:
  - chord: Dm7
    notes: "D2/4.@A5:1 A1/8@E5:1 D2/4@A5:1 F2/8@A8:4 A2@D7:3"
  - chord: G7
    notes: "G1/4.@B8:4 D2/8@A5:1 B1/8@E7:3 D2@A5:1 F2@A8:4 D2@A5:1"
  - chord: Cmaj7
    notes: "C2/4.@E8:4 G1/8@B8:4 C2/8@E8:4 E2@A7:3 G2@D5:1 B2@G4:1"
`;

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
  it('validates every study of a folder', () => {
    const tmp = makeTempDir();
    fs.mkdirSync(path.join(tmp, 'custom'));
    fs.writeFileSync(path.join(tmp, 'a.epart.yaml'), STUDY, 'utf8');
    fs.writeFileSync(path.join(tmp, 'custom', 'b.epart.yaml'), STUDY, 'utf8');
    const res = runValidateCommand(tmp);
    expect(res.exitCode).toBe(0);
    expect(res.reports).toHaveLength(2);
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
    const studyFile = path.join(makeTempDir(), 'study.epart.yaml');
    fs.writeFileSync(studyFile, STUDY, 'utf8');
    const res = runInfoCommand(studyFile, { json: true });
    expect(res.exitCode).toBe(0);
    expect(res.info?.measures).toBe(3);
    expect(res.info?.stringsUsed).toEqual(['B', 'E', 'A', 'D', 'G']);
    expect(res.info?.valid).toBe(true);
  });
});
