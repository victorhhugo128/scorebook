import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPresetProgression, PROGRESSION_PRESETS, validateEpartYaml } from '@epart/core';
import { findNextPlayableNoteEvent } from './audio/playback-snapshot';
import {
  advanceOnLoop,
  buildComparison,
  buildLabDocument,
  cancelQueued,
  changeComparison,
  changeLabKey,
  changeLabSound,
  closeComparison,
  createInitialLiveLabState,
  enterProgression,
  keepSwap,
  openComparison,
  passageAround,
  rollProgression,
  presetProgression,
  submitProgression,
  transposeProgression,
  uniqueTitle,
  updateLabSettings,
  writtenProgression,
  type LiveLabState,
} from './live-lab';
import {
  getHarmonicFunctionColor,
  getIntervalColor,
  LIGHT_PAPER_THEME,
  THEME_LIST,
  THEMES,
  VAPORWAVE_DARK_THEME,
} from './theme/index';
import {
  deleteStudyFile,
  resolveStudyFilePath,
  restoreStudyFile,
  sanitizeStudyFilename,
  uniqueStudyFilename,
} from '../server/study-files';
import { studiesPlugin } from '../vite-plugin-studies';
import type { StudiesPayload } from './types/studies';

describe('@epart/web theme architecture', () => {
  it('defines vaporwave-dark using the SPEC palette and light-paper alternative', () => {
    const serialized = JSON.stringify(VAPORWAVE_DARK_THEME).toUpperCase();
    expect(serialized).toContain('#F2B3EE');
    expect(serialized).toContain('#EE05F2');
    expect(serialized).toContain('#6805F2');
    expect(serialized).toContain('#A3CFD9');
    expect(serialized).toContain('#05F2DB');

    expect(VAPORWAVE_DARK_THEME.mode).toBe('dark');
    expect(LIGHT_PAPER_THEME.mode).toBe('light');
    expect(THEME_LIST.length).toBe(Object.keys(THEMES).length);
    expect(THEME_LIST.length).toBeGreaterThanOrEqual(8);
    expect(THEME_LIST.some((t) => t.mode === 'dark')).toBe(true);
    expect(THEME_LIST.some((t) => t.mode === 'light')).toBe(true);
    for (const theme of THEME_LIST) {
      expect(THEMES[theme.id]).toBe(theme);
    }
  });

  it('maps every harmonic interval role to a theme token color', () => {
    const roles = ['root', 'third', 'fifth', 'seventh', 'scale', 'outside'] as const;
    for (const theme of THEME_LIST) {
      for (const role of roles) {
        const color = getIntervalColor(theme, role);
        expect(color).toBeTruthy();
        expect(color).toBe(theme.intervals[role]);
      }
    }
  });

  it('keeps the names of the harmonic functions readable on every theme', () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((at) => {
        const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
      return (light + 0.05) / (dark + 0.05);
    };
    for (const theme of THEME_LIST) {
      for (const [name, color] of Object.entries(theme.functions)) {
        for (const background of [theme.ui.surface, ...(theme.sheet ? [] : [theme.score.bg])]) {
          expect(contrast(color, background), `${theme.id}, ${name}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('maps every harmonic function category to a theme token color', () => {
    const categories = [
      'tonic',
      'subdominant',
      'dominant',
      'secondary_dominant',
      'modal_interchange',
      'tritone_sub',
      'blues',
      'chromatic',
    ] as const;
    for (const theme of THEME_LIST) {
      for (const cat of categories) {
        const color = getHarmonicFunctionColor(theme, cat);
        expect(color).toBeTruthy();
      }
    }
  });
});

describe('vite-plugin-studies', () => {
  it('serves every study of the folder, with its problems, via the virtual module', () => {
    const studiesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-studies-load-'));
    try {
      const load = () => {
        const plugin = studiesPlugin({ studiesDir });
        const id = (plugin.resolveId as (id: string) => string | undefined)('virtual:epart-studies');
        expect(id).toBe('\0virtual:epart-studies');
        const code = (plugin.load as (id: string) => string | undefined)(id!)!;
        const json = code.replace(/^export const initialStudiesPayload = /, '').replace(/;\s*$/, '');
        return (JSON.parse(json) as StudiesPayload).studies.map((s) => [s.id, s.validation.valid]);
      };
      expect(load()).toEqual([]);

      const yaml = 'title: A\nmode: backing\nmeasures:\n  - chord: Dm7\n';
      fs.mkdirSync(path.join(studiesDir, 'custom'));
      fs.writeFileSync(path.join(studiesDir, '10-b.epart.yaml'), yaml, 'utf-8');
      fs.writeFileSync(path.join(studiesDir, '2-a.epart.yaml'), 'measures: [', 'utf-8');
      fs.writeFileSync(path.join(studiesDir, 'custom', 'c.epart.yaml'), yaml, 'utf-8');
      expect(load()).toEqual([
        ['2-a', false],
        ['10-b', true],
        ['custom/c', true],
      ]);
    } finally {
      fs.rmSync(studiesDir, { recursive: true, force: true });
    }
  });

  it('sanitizes study filenames safely and strips traversal characters', () => {
    expect(sanitizeStudyFilename('Campo Harmônico em D# Maior')).toBe(
      'campo-harmonico-em-d-maior.epart.yaml',
    );
    expect(sanitizeStudyFilename('../../evil/path.epart.yaml')).toBe('evil-path.epart.yaml');
    expect(sanitizeStudyFilename('ii-v-i-bossa.epart.yaml')).toBe('ii-v-i-bossa.epart.yaml');
  });

  it('resolves and deletes study files safely while blocking path traversal', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-studies-delete-'));
    try {
      const rootFile = path.join(tmpDir, 'track-a.epart.yaml');
      const nestedDir = path.join(tmpDir, 'custom');
      const nestedFile = path.join(nestedDir, 'track-b.epart.yaml');
      const nonStudyFile = path.join(tmpDir, 'notes.txt');

      fs.mkdirSync(nestedDir, { recursive: true });
      fs.writeFileSync(rootFile, 'title: Track A\n', 'utf-8');
      fs.writeFileSync(nestedFile, 'title: Track B\n', 'utf-8');
      fs.writeFileSync(nonStudyFile, 'do not delete\n', 'utf-8');

      // Blocks traversal, empty input, and absolute paths
      expect(resolveStudyFilePath(tmpDir, '')).toBeNull();
      expect(resolveStudyFilePath(tmpDir, '../package.json')).toBeNull();
      expect(resolveStudyFilePath(tmpDir, '../../etc/passwd')).toBeNull();
      expect(resolveStudyFilePath(tmpDir, 'C:/windows/system32/foo')).toBeNull();

      const badTraversal = deleteStudyFile(tmpDir, '../notes.txt');
      expect(badTraversal.ok).toBe(false);
      if (!badTraversal.ok) expect(badTraversal.status).toBe(400);

      // Non-study extension gets .epart.yaml appended and thus cannot hit notes.txt
      const nonStudyAttempt = deleteStudyFile(tmpDir, 'notes.txt');
      expect(nonStudyAttempt.ok).toBe(false);
      if (!nonStudyAttempt.ok) expect(nonStudyAttempt.status).toBe(404);
      expect(fs.existsSync(nonStudyFile)).toBe(true);

      // Deletes root study by id
      const deletedRoot = deleteStudyFile(tmpDir, 'track-a');
      expect(deletedRoot.ok).toBe(true);
      if (deletedRoot.ok) {
        expect(deletedRoot.id).toBe('track-a');
        expect(deletedRoot.filename).toBe('track-a.epart.yaml');
        expect(deletedRoot.relativePath).toBe('track-a.epart.yaml');
      }
      expect(fs.existsSync(rootFile)).toBe(false);

      // Deleting again returns 404
      const missing = deleteStudyFile(tmpDir, 'track-a');
      expect(missing.ok).toBe(false);
      if (!missing.ok) expect(missing.status).toBe(404);

      // Deletes nested study by relativePath
      const deletedNested = deleteStudyFile(tmpDir, 'custom/track-b.epart.yaml');
      expect(deletedNested.ok).toBe(true);
      if (deletedNested.ok) {
        expect(deletedNested.id).toBe('custom/track-b');
        expect(deletedNested.relativePath).toBe('custom/track-b.epart.yaml');
      }
      expect(fs.existsSync(nestedFile)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('undoing a deletion', () => {
  it('restores the exact file, even in a folder that is gone, and never overwrites', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-studies-restore-'));
    try {
      const folder = path.join(tmpDir, 'custom');
      const file = path.join(folder, 'Meu Estudo.epart.yaml');
      const yaml = 'title: Ré\r\n# com erro\r\nmeasures: [';
      fs.mkdirSync(folder);
      fs.writeFileSync(file, yaml, 'utf-8');

      const deleted = deleteStudyFile(tmpDir, 'custom/Meu Estudo.epart.yaml');
      if (!deleted.ok) throw new Error(deleted.error);
      fs.rmdirSync(folder);

      expect(restoreStudyFile(tmpDir, deleted.relativePath, deleted.yaml).ok).toBe(true);
      expect(fs.readFileSync(file, 'utf-8')).toBe(yaml);
      expect(restoreStudyFile(tmpDir, deleted.relativePath, 'outro')).toMatchObject({ status: 409 });
      expect(fs.readFileSync(file, 'utf-8')).toBe(yaml);
      expect(restoreStudyFile(tmpDir, '../fora', yaml)).toMatchObject({ status: 400 });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Toque Livre (live lab)', () => {
  it('starts with a playable in-memory progression and rolls a different one', () => {
    const lab = createInitialLiveLabState();
    const built = buildLabDocument(lab.current, lab.sound);
    expect(built.invalidChords).toEqual([]);
    expect(built.validation.valid).toBe(true);
    expect(built.validation.document?.measures.length).toBe(8);
    expect(rollProgression(lab, lab.current.text).text).not.toBe(lab.current.text);
  });

  it('enters immediately when stopped and waits for the loop to close while playing', () => {
    const lab = createInitialLiveLabState();
    const next = rollProgression(lab, lab.current.text);

    const stopped = submitProgression(lab, next, false);
    expect(stopped.current).toEqual(next);
    expect(stopped.history).toEqual([lab.current]);

    const playing = submitProgression(lab, next, true);
    expect(playing.current).toBe(lab.current);
    const wrapped = advanceOnLoop(playing);
    expect(wrapped.current).toEqual(next);
    expect(wrapped.queued).toBeNull();
  });

  it('evolves automatically only after the configured number of passes', () => {
    let lab = updateLabSettings(createInitialLiveLabState(), { evolution: 'fourths', every: 2 });
    const first = lab.current;
    expect(lab.queued).toMatchObject({ auto: true, progression: { key: 'F' } });
    lab = advanceOnLoop(lab);
    expect(lab.current).toBe(first);
    lab = advanceOnLoop(lab);
    expect(lab.current.key).toBe('F');
    expect(lab.queued?.progression.key).toBe('Bb');
  });

  it('applies the sound of a preset once, without changing tempo while playing', () => {
    const lab = createInitialLiveLabState();
    const slow = PROGRESSION_PRESETS.find((p) => p.id === 'slow_blues_6_8')!;

    const stopped = submitProgression(lab, presetProgression(slow, 'A', true), false);
    expect(stopped.sound).toMatchObject({ time: '6/8', tempo: slow.defaultTempo });
    expect(stopped.current.sound).toBeUndefined();

    const queued = submitProgression(lab, presetProgression(slow, 'A', false), true);
    expect(queued.sound).toBe(lab.sound);
    expect(advanceOnLoop(queued).sound).toMatchObject({ time: '6/8', tempo: lab.sound.tempo });
  });

  it('exports what is playing as valid YAML at any tempo the transport allows', () => {
    const lab = createInitialLiveLabState();
    for (const tempo of [20, 137, 300]) {
      const { yaml, validation } = buildLabDocument(
        lab.current,
        { ...lab.sound, tempo, voicing: 'first' },
        { countIn: false, fills: false },
      );
      expect(validation.errors).toEqual([]);
      expect(validateEpartYaml(yaml).document).toMatchObject({
        tempo: { default: tempo },
        backing: { count_in: false, fills: false, voicing: 'first' },
      });
    }
  });

  it('never reuses the title or file of an existing study when saving', () => {
    expect(uniqueTitle('Blues', [])).toBe('Blues');
    expect(uniqueTitle('Blues', ['Blues', 'Blues 2'])).toBe('Blues 3');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-unique-'));
    try {
      expect(uniqueStudyFilename(dir, 'blues.epart.yaml')).toBe('blues.epart.yaml');
      fs.writeFileSync(path.join(dir, 'blues.epart.yaml'), 'x');
      expect(uniqueStudyFilename(dir, 'blues.epart.yaml')).toBe('blues-2.epart.yaml');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes chords in the mode of what is playing, until the player picks another harmony', () => {
    const start = createInitialLiveLabState();
    const preset = presetProgression(
      PROGRESSION_PRESETS.find((p) => p.id === 'minor_natural')!,
      'C',
      true,
    );
    const text = '| Cm7 | Fm7 |';
    expect(writtenProgression(start, text)).toMatchObject({ key: 'C', isMinor: false });

    // A minor preset, also while it waits for the loop to close, and after another key
    for (const isPlaying of [false, true]) {
      let lab = submitProgression(start, preset, isPlaying);
      expect(writtenProgression(lab, text)).toEqual({
        text,
        title: 'Cifra livre em Cm',
        key: 'C',
        isMinor: true,
      });
      lab = changeLabKey(lab, 'D', isPlaying);
      expect(writtenProgression(lab, text).title).toBe('Cifra livre em Dm');
    }

    // Played again from the history
    const major = submitProgression(submitProgression(start, preset, false), start.current, false);
    expect(writtenProgression(major, text).isMinor).toBe(false);
    const minor = submitProgression(major, major.history[0], false);
    expect(writtenProgression(minor, text).isMinor).toBe(true);

    // The harmony picked afterwards decides, also in another key and after the loop closes
    let lab = updateLabSettings(minor, { mode: 'major', evolution: 'semitone', every: 1 });
    expect(writtenProgression(lab, text).title).toBe('Cifra livre em C');
    lab = changeLabKey(lab, 'G', false);
    expect(writtenProgression(lab, text).title).toBe('Cifra livre em G');
    expect(writtenProgression(advanceOnLoop(lab), text).title).toBe('Cifra livre em Ab');
    lab = submitProgression(lab, preset, false);
    expect(writtenProgression(lab, text).title).toBe('Cifra livre em Cm');
  });

  it('understands chords written without capitals', () => {
    const lab = createInitialLiveLabState();
    const written = enterProgression(lab, writtenProgression(lab, '| am7/g | c/e |'));
    expect(written.current.text).toBe('| Am7/G | C/E |');
    expect(changeLabKey(written, 'D', false).current.text).toBe('| Bm7/A | D/F# |');
  });

  describe('comparing chords', () => {
    const withText = (text: string) => {
      const lab = createInitialLiveLabState();
      return enterProgression(lab, { ...lab.current, text });
    };
    const place = { measure: 2, chord: 0 };
    const comparing = () =>
      changeComparison(openComparison(withText('| F | G | C | F |'), place), {
        swap: { type: 'chord', symbol: 'Am' },
      });
    const heard = (lab: LiveLabState) => lab.comparison?.heard;

    it('goes from one version to the other as the loop closes, unless one was picked', () => {
      const opened = openComparison(withText('| F | G | C | F |'), place);
      // With nothing to compare with yet, there is a single version
      expect(advanceOnLoop(opened)).toBe(opened);

      let lab = comparing();
      expect(heard(lab)).toBe('a');
      expect(heard((lab = advanceOnLoop(lab)))).toBe('b');
      expect(heard((lab = advanceOnLoop(lab)))).toBe('a');
      lab = changeComparison(lab, { heard: 'b', alternates: false });
      expect(heard(advanceOnLoop(advanceOnLoop(lab)))).toBe('b');
      expect(heard(advanceOnLoop(changeComparison(lab, { alternates: true })))).toBe('a');
    });

    it('holds the evolution, and any other progression ends it', () => {
      const lab = updateLabSettings(comparing(), { evolution: 'semitone', every: 1 });
      const later = advanceOnLoop(advanceOnLoop(lab));
      expect(later.current).toBe(lab.current);
      expect(later.queued).toEqual(lab.queued);
      // From where it was
      const closed = closeComparison(later);
      expect(closed.comparison).toBeNull();
      expect(advanceOnLoop(closed).key).toBe('Db');

      expect(submitProgression(lab, rollProgression(lab), true).comparison).toBeNull();
      expect(changeLabKey(lab, 'G', false).comparison).toBeNull();
      // One already on its way would come in the middle of the comparison
      const waiting = submitProgression(closed, rollProgression(lab), true);
      expect(openComparison(waiting, place).comparison).toBeNull();
    });

    it('builds the other version, and keeps it when asked', () => {
      const lab = comparing();
      const original = buildLabDocument(lab.current, lab.sound).validation.document!;
      const symbols = (doc: typeof original | null) =>
        doc?.measures.map(({ chords }) => chords[0].symbol);
      expect(symbols(buildComparison(lab, original))).toEqual(['F', 'G', 'Am', 'F']);

      const position = changeComparison(lab, { swap: { type: 'position', position: 'first' } });
      const inverted = buildComparison(position, original)!;
      expect(symbols(inverted)).toEqual(['F', 'G', 'C', 'F']);
      expect(inverted.measures[2].chords[0].voicing.map((n) => n.pitch[0]).join('')).toBe('EGC');
      expect(keepSwap(position)).toBe(position);

      const kept = keepSwap(lab);
      expect(kept.comparison).toBeNull();
      expect(kept.current.text).toBe('| F | G | Am | F |');
      expect(kept.history[0].text).toBe('| F | G | C | F |');
    });

    it('asks for the position again when the sound leaves nothing to compare', () => {
      const lab = changeComparison(comparing(), {
        swap: { type: 'position', position: 'first' },
        heard: 'b',
      });
      const swapAfter = (from: LiveLabState, patch: Partial<LiveLabState['sound']>) =>
        changeLabSound(from, patch).comparison?.swap;
      expect(changeLabSound(lab, { voicing: 'first' }).comparison).toMatchObject({
        swap: null,
        heard: 'a',
      });
      expect(swapAfter(lab, { comp: 'none' })).toBeNull();
      expect(swapAfter(lab, { time: '3/4' })).toBe(lab.comparison!.swap);
      // Another chord is still another one
      expect(swapAfter(comparing(), { voicing: 'first' })).toMatchObject({ symbol: 'Am' });
    });

    it('repeats the chord with its neighbours', () => {
      expect(passageAround(2, 8)).toEqual({ start: 1, end: 3 });
      expect(passageAround(0, 8)).toEqual({ start: 0, end: 1 });
      expect(passageAround(7, 8)).toEqual({ start: 6, end: 7 });
      expect(passageAround(0, 1)).toEqual({ start: 0, end: 0 });
    });
  });

  it('transposes chords and title, and cancelling restores the current key', () => {
    const lab = createInitialLiveLabState();
    const base = {
      text: '[A] | Dm7 | G7 | Cmaj7 |',
      title: 'Progressão Maior em C (4c)',
      key: 'C' as const,
      isMinor: false,
    };
    const moved = transposeProgression(base, 'Eb');
    expect(moved.text).toBe('[A] | Fm7 | Bb7 | Ebmaj7 |');
    expect(moved.title).toBe('Progressão Maior em Eb (4c)');

    // Minor keys have the accidentals of their relative major
    const minor = presetProgression(
      PROGRESSION_PRESETS.find((p) => p.id === 'minor_natural')!,
      'A',
      false,
    );
    for (const key of ['C', 'D', 'G', 'F', 'E', 'B', 'F#', 'Bb', 'Eb'] as const) {
      const transposed = transposeProgression(minor, key);
      expect(transposed.text, `${key}m`).toBe(buildPresetProgression('minor_natural', key));
      expect(transposed.title).toBe(`${minor.title.replace('Am', `${key}m`)}`);
    }
    expect(transposeProgression(minor, 'D').text).toContain('Bbmaj7');

    const queued = submitProgression({ ...lab, current: base }, moved, true);
    expect(queued.key).toBe('Eb');
    expect(cancelQueued(queued)).toMatchObject({ key: 'C', queued: null });
  });
});

describe('findNextPlayableNoteEvent (next-note fretboard anticipation)', () => {
  const sampleStudyYaml = `
title: "Teste Próxima Nota"
mode: study
instrument: bass_5_beadg
key: C
time: 4/4
tempo: { default: 80, min: 50, max: 120 }
backing:
  style: pop_rock
  comp: rhodes
  mix: { bass: 0.85, comp: 0.7, drums: 0.65 }
measures:
  - chord: Cmaj7
    notes: "C2/4@E8:4 r/4 x/4 E2/4@A7:3_"
  - chord: Dm7
    notes: "E2/4@A7:3 G2/4@D5:1 B2/2@G4:1"
`;

  it('finds the first note before playback starts, skips rests/ghosts/ties, and respects loop bounds', () => {
    const validated = validateEpartYaml(sampleStudyYaml);
    expect(validated.valid).toBe(true);
    const doc = validated.document!;
    const getEvts = (idx: number) => doc.measures[idx]?.events ?? [];

    const m0 = doc.measures[0].events;
    const m1 = doc.measures[1].events;
    const c2 = m0[0];
    const e2Tied = m0[3];
    const g2 = m1[1];
    const b2 = m1[2];

    // Before measure starts (stopped / count-in): points to first note C2
    const first = findNextPlayableNoteEvent(
      doc,
      getEvts,
      0,
      0,
      null,
      { enabled: true, startMeasure: 0, endMeasure: 1 },
      { isBeforeMeasureStart: true },
    );
    expect(first?.id).toBe(c2.id);

    // While playing C2: skips rest (r/4) and ghost (x/4), points directly to E2
    const afterC2 = findNextPlayableNoteEvent(doc, getEvts, 0, 0.2, c2, {
      enabled: true,
      startMeasure: 0,
      endMeasure: 1,
    });
    expect(afterC2?.id).toBe(e2Tied.id);

    // While playing tied E2 at end of M1: skips tied continuation E2 at beat 1 of M2, points to G2
    const afterTiedE2 = findNextPlayableNoteEvent(doc, getEvts, 0, 3.2, e2Tied, {
      enabled: true,
      startMeasure: 0,
      endMeasure: 1,
    });
    expect(afterTiedE2?.id).toBe(g2.id);

    // While playing last note B2 with loop enabled: wraps back to C2 at start of loop
    const wrapped = findNextPlayableNoteEvent(doc, getEvts, 1, 2.5, b2, {
      enabled: true,
      startMeasure: 0,
      endMeasure: 1,
    });
    expect(wrapped?.id).toBe(c2.id);

    // While playing last note B2 with loop disabled: returns null
    const ended = findNextPlayableNoteEvent(doc, getEvts, 1, 2.5, b2, {
      enabled: false,
      startMeasure: 0,
      endMeasure: 1,
    });
    expect(ended).toBeNull();
  });
});
