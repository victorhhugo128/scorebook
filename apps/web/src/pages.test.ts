import { describe, expect, it } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import {
  availableFilters,
  filterOptions,
  filterStudies,
  formatKey,
  NO_FILTERS,
  studySummary,
} from './library';
import { parseRoute, routeHref, type Route } from './routes';
import type { StudyEntry } from './types/studies';

describe('routes', () => {
  it('survives a round trip through the address bar', () => {
    const routes: Route[] = [
      { page: 'today' },
      { page: 'library' },
      { page: 'live-lab' },
      { page: 'repertoire' },
      { page: 'ear' },
      { page: 'progress' },
      { page: 'practice', studyId: null },
      { page: 'practice', studyId: '01-campo-harmonico' },
      { page: 'practice', studyId: 'pasta/estudo em ré #1' },
      { page: 'practice', studyId: 'repertorio/fica' },
    ];
    for (const route of routes) expect(parseRoute(routeHref(route))).toEqual(route);
  });

  it('opens the practice page for empty, unknown or malformed addresses', () => {
    for (const hash of ['', '#', '#/', '#/nada', '#/praticar/', '#/praticar/%E0%A4%A']) {
      expect(parseRoute(hash)).toEqual({ page: 'practice', studyId: null });
    }
  });
});

function entry(
  id: string,
  title: string,
  mode: string,
  instrument: string,
  key: string,
  level?: string,
): StudyEntry {
  const rawYaml = [
    `title: ${title}`,
    `mode: ${mode}`,
    ...(level ? [`level: ${level}`] : []),
    `instrument: ${instrument}`,
    `key: ${key}`,
    'time: 4/4',
    'tempo: { default: 80 }',
    'measures:',
    '  - chords: "Dm7"',
  ].join('\n');
  const filename = `${id}.epart.yaml`;
  return {
    id,
    filename,
    relativePath: filename,
    mtimeMs: 0,
    rawYaml,
    validation: validateEpartYaml(rawYaml),
  };
}

describe('library', () => {
  const studies = [
    entry('a', 'Bossa em Dó', 'backing', 'bass_5_beadg', 'C'),
    entry('b', 'Dedilhado', 'backing', 'acoustic_guitar_6', 'Am'),
    { ...entry('quebrado', 'x', 'backing', 'bass_5_beadg', 'C'), validation: validateEpartYaml('x') },
  ];
  const ids = (filters: Partial<typeof NO_FILTERS>) =>
    filterStudies(studies, { ...NO_FILTERS, ...filters }).map((s) => s.id);

  it('filters by level and by favorites', () => {
    const graded = [
      entry('x', 'X', 'backing', 'bass_5_beadg', 'C', 'advanced'),
      entry('y', 'Y', 'backing', 'bass_5_beadg', 'C', 'beginner'),
      ...studies,
    ];
    const find = (filters: Partial<typeof NO_FILTERS>, favorites?: string[]) =>
      filterStudies(graded, { ...NO_FILTERS, ...filters }, favorites).map((s) => s.id);
    expect(find({ level: 'beginner' })).toEqual(['y']);
    expect(find({ query: 'avancado' })).toEqual(['x']);
    expect(find({ favoritesOnly: true }, ['a', 'x'])).toEqual(['x', 'a']);
    expect(find({ favoritesOnly: true })).toEqual([]);
    expect(filterOptions(graded).levels).toEqual(['beginner', 'advanced']);
    expect(entry('z', 'Z', 'backing', 'bass_5_beadg', 'C', 'expert').validation.valid).toBe(false);
  });

  it('drops a filter whose value no study has anymore', () => {
    const { label } = studies[1].validation.document!.instrumentProfile;
    const chosen = { ...NO_FILTERS, query: 'a', instrument: label, key: 'Am' };
    expect(availableFilters(chosen, filterOptions(studies))).toEqual(chosen);
    const others = studies.filter(({ id }) => id !== 'b');
    expect(availableFilters({ ...chosen, level: 'advanced' }, filterOptions(others))).toEqual({
      ...NO_FILTERS,
      query: 'a',
    });
  });

  it('writes keys in Portuguese and leaves anything else alone', () => {
    expect(formatKey('C')).toBe('Dó maior');
    expect(formatKey('F#m')).toBe('Fá♯ menor');
    expect(formatKey('Bb major')).toBe('Si♭ maior');
    expect(formatKey('D dorian')).toBe('D dorian');
  });

  it('searches without caring about accents, case or word order', () => {
    expect(ids({ query: 'do bossa' })).toEqual(['a']);
    expect(ids({ query: 'LA MENOR' })).toEqual(['b']);
    expect(ids({ query: 'quebrado' })).toEqual(['quebrado']);
    expect(ids({ query: 'inexistente' })).toEqual([]);
  });

  it('finds the key however it is written', () => {
    const inKeys = [
      entry('fa', 'X', 'backing', 'bass_5_beadg', 'F#m'),
      entry('si', 'Y', 'backing', 'bass_5_beadg', 'Bb'),
      entry('do', 'Z', 'backing', 'bass_5_beadg', 'C'),
    ];
    const find = (query: string) =>
      filterStudies(inKeys, { ...NO_FILTERS, query }).map((s) => s.id);
    for (const query of ['fá#', 'fá♯', 'Fá# menor', 'fa sustenido menor', 'F#m', 'f♯m']) {
      expect([query, find(query)]).toEqual([query, ['fa']]);
    }
    for (const query of ['sib', 'Si♭', 'sib maior', 'si bemol', 'Bb']) {
      expect([query, find(query)]).toEqual([query, ['si']]);
    }
  });

  it('combines filters and keeps broken files out of the specific ones', () => {
    expect(ids({})).toEqual(['a', 'b', 'quebrado']);
    expect(ids({ mode: 'backing' })).toEqual(['a', 'b']);
    expect(ids({ mode: 'study' })).toEqual([]);
    const label = studies[1].validation.document!.instrumentProfile.label;
    expect(ids({ instrument: label, key: 'Am' })).toEqual(['b']);
    expect(ids({ instrument: label, key: 'C' })).toEqual([]);
    expect(filterOptions(studies).keys).toEqual(['Am', 'C']);
    expect(studySummary(studies[1].validation.document!)).toBe(`${label} · 80 BPM · Lá menor`);
  });
});
