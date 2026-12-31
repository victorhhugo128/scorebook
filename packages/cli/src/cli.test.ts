import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import midiPkg from '@tonejs/midi';
import type { Midi as MidiType } from '@tonejs/midi';
import { BACKING_STYLE_LIST } from '@epart/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

let runs = 0;
/** Runs the program with these arguments, as the terminal does. */
async function runCli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const { argv, exitCode } = process;
  const spies = [
    vi.spyOn(console, 'log').mockImplementation((text) => void out.push(`${text}\n`)),
    vi.spyOn(console, 'error').mockImplementation((text) => void err.push(`${text}\n`)),
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => out.push(String(text)) > 0),
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => err.push(String(text)) > 0),
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      process.exitCode = code ?? 0;
      throw new Error('exit');
    }),
  ];
  process.argv = ['node', 'epart', ...args];
  process.exitCode = undefined;
  try {
    // Another address each time, because the program runs when it is imported
    await import(/* @vite-ignore */ `./index.ts?run=${runs++}`).catch((error: Error) => {
      if (error.message !== 'exit') throw error;
    });
    return { exitCode: process.exitCode ?? 0, stdout: out.join(''), stderr: err.join('') };
  } finally {
    spies.forEach((spy) => spy.mockRestore());
    process.argv = argv;
    process.exitCode = exitCode;
  }
}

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

/** Writes a MIDI file with a whole note in the bass and returns its path. */
function makeMidi(dir: string): string {
  const midi = new MidiCtor();
  const bass = midi.addTrack();
  bass.name = 'Bass';
  bass.addNote({ midi: 28, ticks: 0, durationTicks: midi.header.ppq * 4, velocity: 0.9 });
  const file = path.join(dir, 'sample.mid');
  fs.writeFileSync(file, Buffer.from(midi.toArray()));
  return file;
}

describe('the epart program', () => {
  it('refuses arguments it would ignore, as when npm in PowerShell takes the options', async () => {
    const lost = await runCli('from-chords', '| Dm7 |', 'bossa', '92');
    expect(lost).toMatchObject({ exitCode: 1, stdout: '' });
    expect(lost.stderr).toContain('too many arguments');
    for (const command of ['validate', 'info', 'midi-inspect']) {
      expect(await runCli(command, 'a.epart.yaml', 'b')).toMatchObject({ exitCode: 1, stdout: '' });
    }

    const kept = await runCli('from-chords', '| Dm7 |', '--style', 'bossa', '--tempo', '92');
    expect(kept.exitCode).toBe(0);
    expect(kept.stdout).toContain('style: bossa');
  });

  it('only writes over a file when told to', async () => {
    const tmp = makeTempDir();
    const out = path.join(tmp, 'novos', 'a.epart.yaml');
    for (const args of [
      ['from-chords', '| Dm7 |', '--out', out],
      ['midi-inspect', makeMidi(tmp), '--out', out],
    ]) {
      fs.rmSync(out, { force: true });
      expect((await runCli(...args)).exitCode).toBe(0);

      fs.writeFileSync(out, 'meu trabalho');
      const refused = await runCli(...args);
      expect(refused).toMatchObject({ exitCode: 1, stdout: '' });
      expect(refused.stderr).toContain('--force');
      expect(fs.readFileSync(out, 'utf8')).toBe('meu trabalho');

      expect((await runCli(...args, '--force')).exitCode).toBe(0);
      expect(fs.readFileSync(out, 'utf8')).not.toContain('meu trabalho');
    }
  });

  it('refuses numbers it cannot use', async () => {
    const midi = makeMidi(makeTempDir());
    for (const args of [
      ['midi-inspect', midi, '--track', 'abc'],
      ['midi-inspect', midi, '--track', '-1'],
      ['midi-inspect', midi, '--track', '0.5'],
      ['midi-inspect', midi, '--max-measures', 'abc'],
      ['midi-inspect', midi, '--max-measures', '-1'],
      ['midi-inspect', midi, '--max-measures', '0'],
      ['from-chords', '| Dm7 |', '--tempo', 'abc'],
      ['from-chords', '| Dm7 |', '--tempo', '90bpm'],
      ['from-chords', '| Dm7 |', '--tempo', '0'],
    ]) {
      const { exitCode, stdout, stderr } = await runCli(...args);
      expect([args, exitCode, stdout]).toEqual([args, 1, '']);
      expect(stderr).toContain(`option '${args[2]}`);
    }
    const exact = await runCli('from-chords', '| Dm7 |', '--tempo', '92.5');
    expect(exact.stdout).toContain('default: 92.5');
  });

  it('does not inspect another track when the one asked for does not exist', async () => {
    const midi = makeMidi(makeTempDir());
    const missing = await runCli('midi-inspect', midi, '--track', '99');
    expect(missing).toMatchObject({ exitCode: 1, stdout: '' });
    expect(missing.stderr).toContain('0 (Bass)');
    expect((await runCli('midi-inspect', midi, '--track', '0')).exitCode).toBe(0);
  });

  it('takes the time signature and tempo of the style, unless told others', async () => {
    const blues = ['from-chords', '| Dm7 |', '--style', 'slow_blues_6_8'];
    const own = await runCli(...blues);
    expect(own.stdout).toContain('time: 6/8');
    expect(own.stdout).toContain('default: 62,');
    const told = await runCli(...blues, '--time', '12/8', '--tempo', '70');
    expect(told.stdout).toContain('time: 12/8');
    expect(told.stdout).toContain('default: 70,');

    const help = await runCli('from-chords', '--help');
    for (const { id } of BACKING_STYLE_LIST) expect(help.stdout).toContain(id);
  });

  it('explains what went wrong, without the insides of Node', async () => {
    const tmp = makeTempDir();
    const notMidi = path.join(tmp, 'texto.mid');
    fs.writeFileSync(notMidi, 'isto não é MIDI');
    const missing = path.join(tmp, 'nada');
    for (const [args, reason] of [
      [['info', tmp], 'is a folder'],
      [['info', missing], 'not found'],
      [['midi-inspect', tmp], 'is a folder'],
      [['midi-inspect', notMidi], 'not a MIDI file'],
      [['validate', missing], 'not found'],
      [['from-chords', '| Dm7 |', '--out', tmp], 'is a folder'],
      [['from-chords', '| Dm7 |', '--out', tmp, '--force'], 'is a folder'],
      [['from-chords', '| Dm7 |', '--out', path.join(notMidi, 'a.yaml')], 'Error: '],
    ] as const) {
      const { exitCode, stdout, stderr } = await runCli(...args);
      expect([args, exitCode, stdout]).toEqual([args, 1, '']);
      expect(stderr).toMatch(/^Error: /);
      expect(stderr).toContain(reason);
      expect(stderr.trim().split('\n')).toHaveLength(1);
    }
  });

  it('answers in JSON on the standard output, also when something is wrong', async () => {
    const tmp = makeTempDir();
    const broken = path.join(tmp, 'broken.epart.yaml');
    fs.writeFileSync(broken, 'title: [\n');
    const wrong = path.join(tmp, 'wrong.epart.yaml');
    fs.writeFileSync(wrong, STUDY.replace('D2/4.@A5:1 ', ''));
    const missing = path.join(tmp, 'nada');
    for (const args of [
      ['info', broken],
      ['info', missing],
      ['info', tmp],
      ['midi-inspect', missing],
      ['midi-inspect', broken],
      ['midi-inspect', makeMidi(tmp), '--track', '9'],
      ['midi-inspect', makeMidi(tmp), '--out', broken],
      ['validate', missing],
      ['validate', broken],
    ]) {
      const { exitCode, stdout, stderr } = await runCli(...args, '--json');
      expect([args, exitCode, stderr]).toEqual([args, 1, '']);
      expect(JSON.parse(stdout)).toMatchObject({ valid: false });
    }
    const info = await runCli('info', wrong, '--json');
    expect(info).toMatchObject({ exitCode: 1, stderr: '' });
    expect(JSON.parse(info.stdout)).toMatchObject({ valid: false, measures: 3, errorCount: 1 });
  });

  it('has a file for npx to link that is there before the build', () => {
    const cli = fileURLToPath(new URL('..', import.meta.url));
    const { bin } = JSON.parse(fs.readFileSync(path.join(cli, 'package.json'), 'utf8'));
    expect(bin.epart).not.toContain('dist');
    expect(fs.existsSync(path.join(cli, bin.epart))).toBe(true);
  });
});
