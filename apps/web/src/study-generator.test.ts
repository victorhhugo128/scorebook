import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { INSTRUMENT_LIST, type InstrumentId } from '@epart/core';
import {
  buildSystemPrompt,
  extractYaml,
  generateStudy,
  MAX_ATTEMPTS,
  StudyGenerationError,
} from '../ai/study-generator';
import { loadGuides } from '../vite-plugin-ai';

const study = (notes: string, instrument = 'bass_4_eadg') => `\`\`\`yaml
title: "Teste"
mode: study
instrument: ${instrument}
key: G
time: 4/4
tempo: { default: 80, min: 50, max: 120 }
measures:
  - chord: G
    notes: "${notes}"
\`\`\``;

const VALID = study('G1/4@E3:1 D2@A5:3 G2@D5:4 D2@A5:3');
const STRETCHED = study('G1/8@E3:1 G2@E15:4 D2/4@A5:3 G2/2@D5:4');
const SHORT = study('G1/4@E3:1 D2@A5:3');

function scripted(...replies: string[]) {
  const sent: string[] = [];
  const send = async (text: string) => {
    sent.push(text);
    return replies[Math.min(sent.length, replies.length) - 1];
  };
  return { sent, send };
}

describe('study generator', () => {
  it('returns a valid study at the first attempt', async () => {
    const { sent, send } = scripted(VALID);
    const result = await generateStudy('groove em G', 'bass_4_eadg', send);
    expect(result).toMatchObject({ title: 'Teste', attempts: 1 });
    expect(sent[0]).toContain('groove em G');
    expect(sent[0]).toContain('bass_4_eadg');
  });

  it('feeds validator errors back until the study is valid', async () => {
    const { sent, send } = scripted(SHORT, VALID);
    const result = await generateStudy('groove', 'bass_4_eadg', send);
    expect(result.attempts).toBe(2);
    expect(sent[1]).toContain('compasso 1');
  });

  it('asks for a more comfortable version when there are ergonomic warnings', async () => {
    const { sent, send } = scripted(STRETCHED, VALID);
    const result = await generateStudy('groove', 'bass_4_eadg', send);
    expect(sent[1]).toContain('compasso 1');
    expect(result.attempts).toBe(2);
    expect(result.validation.warnings).toEqual([]);
  });

  it('keeps the valid study when a correction brings new errors or no improvement', async () => {
    for (const replies of [[STRETCHED, SHORT], [STRETCHED, STRETCHED]]) {
      const result = await generateStudy('groove', 'bass_4_eadg', scripted(...replies).send);
      expect(result.yaml).toContain('G2@E15');
    }
  });

  it('keeps the valid study when the service fails while improving it', async () => {
    const failAfter = (...replies: string[]) => {
      const { sent, send } = scripted(...replies);
      return (text: string) =>
        sent.length < replies.length ? send(text) : Promise.reject(new Error('429'));
    };
    const generate = (send: (text: string) => Promise<string>) =>
      generateStudy('groove', 'bass_4_eadg', send);
    expect((await generate(failAfter(STRETCHED))).yaml).toContain('G2@E15');
    expect((await generate(failAfter(STRETCHED, SHORT))).yaml).toContain('G2@E15');
    // With nothing to keep, the failure is what there is to tell
    await expect(generate(failAfter(SHORT))).rejects.toThrow('429');
  });

  it('rejects a study written for another instrument', async () => {
    const { sent, send } = scripted(study('G1/1@E3:1', 'bass_5_beadg'), VALID);
    expect((await generateStudy('groove', 'bass_4_eadg', send)).attempts).toBe(2);
    expect(sent[1]).toContain('bass_4_eadg');
  });

  it('gives up after the last attempt', async () => {
    const { sent, send } = scripted(SHORT);
    await expect(generateStudy('groove', 'bass_4_eadg', send)).rejects.toThrow(StudyGenerationError);
    expect(sent).toHaveLength(MAX_ATTEMPTS);
  });

  it('extracts YAML with or without a code fence', () => {
    expect(extractYaml('Aqui está:\n```yaml\ntitle: A\n```\nBom estudo!')).toBe('title: A\n');
    expect(extractYaml('title: A')).toBe('title: A\n');
    expect(extractYaml('Aqui está:\n```yaml\ntitle: A')).toBe('title: A\n');
  });

  it('teaches the DSL and only the chosen instrument', () => {
    const load = (id: InstrumentId) =>
      buildSystemPrompt(loadGuides(path.resolve(__dirname, '../../../knowledge'), id));
    for (const { id } of INSTRUMENT_LIST) {
      expect(load(id)).toContain('Especificação Compacta da DSL');
    }
    expect(load('piano_88')).toContain('Mão esquerda');
    expect(load('piano_88')).not.toContain('BEADG');
    expect(load('electric_guitar_6')).toContain('pestana');
  });
});
