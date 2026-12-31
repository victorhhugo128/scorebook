import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editStudy, sanitizeHistory } from '../ai/study-editor';
import { updateStudyFile } from '../server/study-files';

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

  it('takes measures indented as they are in the file', async () => {
    const second = '  - chord: G7\n    notes: "G1/2@E3 B1@A2"';
    const one = scripted(block(second));
    const edit = await editStudy(SOURCE, 'use a terça', { start: 1, end: 1 }, one.send);
    expect(one.sent).toHaveLength(1);
    expect(edit.yaml).toContain('G1/2@E3 B1@A2');

    const two = scripted(block(`\n  - chord: Am\n    notes: "A1/1@A0"\n${second}\n`));
    const both = await editStudy(SOURCE, 'mude os dois', { start: 0, end: 1 }, two.send);
    expect(two.sent).toHaveLength(1);
    expect(both.yaml).toContain('A1/1@A0');
    expect(both.yaml).toContain('G1/2@E3 B1@A2');
  });

  it('takes a block that was left open, instead of showing it in the chat', async () => {
    const { sent, send } = scripted('Troquei.\n```yaml\n- chord: G7\n  notes: "G1/2@E3 B1@A2"\n');
    const edit = await editStudy(SOURCE, 'use a terça', { start: 1, end: 1 }, send);
    expect(sent).toHaveLength(1);
    expect(edit.reply).toBe('Troquei.');
    expect(edit.yaml).toContain('G1/2@E3 B1@A2');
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
  const ORIGINAL = 'title: A\r\nkey: C\r\n';
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-'));
    fs.writeFileSync(path.join(dir, 'a.epart.yaml'), ORIGINAL);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const read = () => fs.readFileSync(path.join(dir, 'a.epart.yaml'), 'utf-8');

  it('rewrites the file keeping its line endings and comments', async () => {
    const yaml = '# Ré maior: é só um "teste"\ntitle: B # fica\nkey: D\n';
    expect((await updateStudyFile(dir, 'a', yaml, 'title: A\nkey: C\n')).ok).toBe(true);
    expect(read()).toBe(yaml.replace(/\n/g, '\r\n'));
    expect(fs.readdirSync(dir)).toEqual(['a.epart.yaml']);
  });

  it('refuses when the file changed meanwhile, does not exist or is outside data/studies/', async () => {
    expect(await updateStudyFile(dir, 'a', 'x', 'title: Z\n')).toMatchObject({ status: 409 });
    expect(await updateStudyFile(dir, 'b', 'x', '')).toMatchObject({ status: 404 });
    expect(await updateStudyFile(dir, '../a', 'x', '')).toMatchObject({ status: 400 });
    expect(read()).toBe(ORIGINAL);
  });

  /** Another program holds the file; `onTry` runs each time the save tries to replace it. */
  const holdFile = (onTry: (attempt: number) => void = () => {}) => {
    let attempt = 0;
    return vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      onTry(++attempt);
      throw Object.assign(new Error('held'), { code: 'EPERM' });
    });
  };

  it('never leaves half of a file when it is interrupted', async () => {
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      // Everything was written already, and the study is still the old one
      expect(read()).toBe(ORIGINAL);
      throw new Error('crash');
    });
    await expect(updateStudyFile(dir, 'a', 'title: B\n', ORIGINAL)).rejects.toThrow('crash');
    expect(read()).toBe(ORIGINAL);
    expect(fs.readdirSync(dir)).toEqual(['a.epart.yaml']);
  });

  it('waits for another program to let go of the file', async () => {
    const rename = holdFile((attempt) => {
      if (attempt === 2) rename.mockRestore();
    });
    expect((await updateStudyFile(dir, 'a', 'title: B\n', ORIGINAL)).ok).toBe(true);
    expect(read()).toBe('title: B\r\n');
    expect(fs.readdirSync(dir)).toEqual(['a.epart.yaml']);
  });

  it('gives up without touching the file when it stays held', async () => {
    holdFile();
    expect(await updateStudyFile(dir, 'a', 'title: B\n', ORIGINAL)).toMatchObject({ status: 423 });
    expect(read()).toBe(ORIGINAL);
    expect(fs.readdirSync(dir)).toEqual(['a.epart.yaml']);
  });

  it('keeps what the other program wrote while it held the file', async () => {
    const rename = holdFile(() => {
      rename.mockRestore();
      fs.writeFileSync(path.join(dir, 'a.epart.yaml'), 'title: Outro\n');
    });
    expect(await updateStudyFile(dir, 'a', 'title: B\n', ORIGINAL)).toMatchObject({ status: 409 });
    expect(read()).toBe('title: Outro\n');
  });
});
