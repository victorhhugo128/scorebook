import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editStudy, sanitizeHistory } from '../ai/study-editor';
import { updateStudyFile } from '../vite-plugin-studies';

const SOURCE = `title: "Teste"
mode: study
instrument: bass_4_eadg
measures:
  - chord: C
    notes: "C2/1@A3" # fica
  - chord: G
    notes: "G1/1@E3"
`;

const block = (yaml: string) => `Troquei a nota.\n\`\`\`yaml\n${yaml}\n\`\`\``;

function scripted(...replies: string[]) {
  const sent: string[] = [];
  return {
    sent,
    send: async (text: string) => {
      sent.push(text);
      return replies[Math.min(sent.length, replies.length) - 1];
    },
  };
}

describe('study editor', () => {
  it('changes only the selected measure and explains it', async () => {
    const { sent, send } = scripted(block('- chord: G7\n  notes: "G1/2@E3 B1@A2"'));
    const edit = await editStudy(SOURCE, 'use a terça', { start: 1, end: 1 }, send);
    expect(edit.reply).toBe('Troquei a nota.');
    expect(edit.yaml).toContain('notes: "C2/1@A3" # fica');
    expect(edit.yaml).toContain('G1/2@E3 B1@A2');
    expect(sent[0]).toContain('somente o compasso 2');
  });

  it('answers a question without touching the study', async () => {
    const { send } = scripted('Porque a terça define o acorde.');
    expect(await editStudy(SOURCE, 'por quê?', undefined, send)).toEqual({
      reply: 'Porque a terça define o acorde.',
    });
  });

  it('sends problems back and keeps the first explanation', async () => {
    const { sent, send } = scripted(
      block('- chord: G\n  notes: "G1/2@E3"'),
      'Vou corrigir.',
      'Corrigi o ritmo.\n```yaml\n- chord: G\n  notes: "G1/2@E3 D2@A5"\n```',
    );
    const edit = await editStudy(SOURCE, 'varie', { start: 1, end: 1 }, send);
    expect(sent[1]).toContain('compasso 2');
    expect(edit.reply).toBe('Troquei a nota.');
    expect(edit.yaml).toContain('D2@A5');
  });

  it('accepts only a well-formed history', () => {
    const turns = [
      { role: 'user', text: 'oi' },
      { role: 'assistant', text: 'olá' },
    ];
    expect(sanitizeHistory(turns)).toEqual(turns);
    expect(sanitizeHistory(turns.slice(1))).toEqual([]);
    expect(sanitizeHistory('x')).toEqual([]);
    expect(sanitizeHistory(Array(20).fill(turns).flat())).toHaveLength(12);
  });
});

describe('updateStudyFile', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-'));
    fs.writeFileSync(path.join(dir, 'a.epart.yaml'), 'title: A\r\nkey: C\r\n');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const read = () => fs.readFileSync(path.join(dir, 'a.epart.yaml'), 'utf-8');

  it('rewrites the file keeping its line endings', () => {
    expect(updateStudyFile(dir, 'a', 'title: B\nkey: C\n', 'title: A\nkey: C\n').ok).toBe(true);
    expect(read()).toBe('title: B\r\nkey: C\r\n');
  });

  it('refuses when the file changed meanwhile, does not exist or is outside data/studies/', () => {
    expect(updateStudyFile(dir, 'a', 'x', 'title: Z\n')).toMatchObject({ status: 409 });
    expect(updateStudyFile(dir, 'b', 'x', '')).toMatchObject({ status: 404 });
    expect(updateStudyFile(dir, '../a', 'x', '')).toMatchObject({ status: 400 });
    expect(read()).toBe('title: A\r\nkey: C\r\n');
  });
});
