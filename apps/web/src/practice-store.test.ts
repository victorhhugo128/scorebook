import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeSettings,
  clearChoices,
  EMPTY_PRACTICE,
  favoriteIds,
  mergePractice,
  parsePractice,
  practiceNews,
  recordPractice,
  toggleFavorite,
  type PracticeData,
} from './practice-data';
import { createPracticeStore, type PracticeRemote } from './practice-store';
import { progressByStudy } from './progress';
import { readPracticeFile, savePractice } from '../vite-plugin-practice';

const NOW = new Date(2026, 4, 10, 12).getTime();

/** A browser with nothing but the given keys. */
function openBrowser(stored: Record<string, unknown> = {}): Map<string, string> {
  const data = new Map(Object.entries(stored).map(([k, v]) => [k, JSON.stringify(v)]));
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    },
  });
  return data;
}

let dir: string;
let file: string;
const warn = vi.fn();
const remote: PracticeRemote = {
  pull: async () => readPracticeFile(file, warn),
  push: async (news) => savePractice(file, news, warn),
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-practice-'));
  file = path.join(dir, 'data', 'progress.json');
  warn.mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('merging practice data', () => {
  const base = recordPractice(EMPTY_PRACTICE, 'a', { seconds: 10 }, NOW);
  const longer = recordPractice(base, 'a', { seconds: 10, bpm: 90 }, NOW + 10_000);
  const other = toggleFavorite(recordPractice(base, 'b', { seconds: 7 }, NOW), 'b', NOW);

  it('gives the same result in any order and does not count twice', () => {
    const merged = mergePractice(longer, other);
    expect(mergePractice(other, longer)).toEqual(merged);
    expect(mergePractice(merged, longer)).toBe(merged);
    expect(practiceNews(merged, other)).toBeNull();
    expect(progressByStudy(merged.sessions)).toMatchObject({
      a: { seconds: 20, maxBpm: 90 },
      b: { seconds: 7 },
    });
  });

  it('keeps the latest choice', () => {
    const on = toggleFavorite(EMPTY_PRACTICE, 'a', NOW);
    // Same instant: still newer than the previous one
    const off = toggleFavorite(on, 'a', NOW);
    expect(favoriteIds(mergePractice(off, on))).toEqual([]);
    expect(favoriteIds(mergePractice(on, off))).toEqual([]);
    const slow = changeSettings(on, 'a', { bpm: 60 }, NOW);
    const fast = changeSettings(slow, 'a', { bpm: 90 }, NOW + 1);
    expect(mergePractice(fast, slow).settings.a.value).toEqual({ bpm: 90 });
    expect(changeSettings(fast, 'a', { bpm: 90 }, NOW + 2)).toBe(fast);
  });

  it('skips broken entries and refuses anything else', () => {
    const [id] = Object.keys(base.sessions);
    const broken = { ...base, sessions: { ...base.sessions, x: { seconds: 'muito' } }, favorites: 3 };
    expect(parsePractice(broken)).toEqual(base);
    expect(Object.keys(parsePractice(broken)!.sessions)).toEqual([id]);
    expect(parsePractice([])).toBeNull();
    expect(parsePractice({ version: 2 })).toBeNull();
  });
});

describe('practice store', () => {
  const legacy = {
    'epart-progress-v1': { a: { seconds: 70, lastAt: NOW, maxBpm: 90 }, bad: null },
    'epart-favorites-v1': ['a', 'b'],
    'epart-study-settings-v1': { a: { bpm: 95 } },
  };

  it('brings what earlier versions saved, once, and leaves it where it was', async () => {
    const browser = openBrowser(legacy);
    const store = createPracticeStore(remote);
    await store.sync();
    await store.sync();
    // Opened again before anything was changed: imports the same thing
    await createPracticeStore(remote).sync();
    const saved = readPracticeFile(file, warn);
    expect(progressByStudy(saved.sessions)).toEqual({ a: { seconds: 70, lastAt: NOW, maxBpm: 90 } });
    expect(favoriteIds(saved)).toEqual(['a', 'b']);
    expect(saved.settings.a.value).toEqual({ bpm: 95 });
    expect(browser.get('epart-favorites-v1')).toBe('["a","b"]');
  });

  it('shares the file between browsers', async () => {
    openBrowser(legacy);
    const first = createPracticeStore(remote);
    await first.sync();
    openBrowser();
    const second = createPracticeStore(remote);
    await second.sync();
    second.change((data) => toggleFavorite(data, 'a', NOW));
    second.change((data) => recordPractice(data, 'a', { seconds: 30 }, NOW + 1000));
    await vi.advanceTimersByTimeAsync(1000);
    const notified = vi.fn();
    first.subscribe(notified);
    await first.sync();
    expect(notified).toHaveBeenCalledTimes(1);
    expect(favoriteIds(first.get())).toEqual(['b']);
    expect(progressByStudy(first.get().sessions).a.seconds).toBe(100);
  });

  it('starts a new study without the choices of the one that had its name', async () => {
    openBrowser();
    const store = createPracticeStore(remote);
    await store.sync();
    store.change((data) => toggleFavorite(data, 'a', NOW));
    store.change((data) => changeSettings(data, 'a', { bpm: 150 }, NOW));
    store.change((data) => recordPractice(data, 'a', { seconds: 30, bpm: 150 }, NOW));
    await vi.advanceTimersByTimeAsync(1000);
    const old = readPracticeFile(file, warn);
    expect(old.settings.a.value).toEqual({ bpm: 150 });

    // Even if the clock went back
    store.change((data) => clearChoices(data, 'a', NOW - 1000));
    await vi.advanceTimersByTimeAsync(1000);
    for (const data of [store.get(), readPracticeFile(file, warn), mergePractice(old, store.get())]) {
      expect(favoriteIds(data)).toEqual([]);
      expect(data.settings.a.value).toEqual({});
      // What was practiced is still the player's
      expect(progressByStudy(data.sessions).a).toMatchObject({ seconds: 30, maxBpm: 150 });
    }
    // A browser that still has the old copy gets the news
    openBrowser({ 'epart-practice-v1': old });
    const other = createPracticeStore(remote);
    await other.sync();
    expect(other.get().settings.a.value).toEqual({});
    expect(favoriteIds(readPracticeFile(file, warn))).toEqual([]);
    expect(clearChoices(store.get(), 'a', NOW)).toBe(store.get());
    expect(clearChoices(EMPTY_PRACTICE, 'a', NOW)).toBe(EMPTY_PRACTICE);
  });

  it('keeps working with the server off and catches up when it is back', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    openBrowser();
    let online = false;
    const store = createPracticeStore({
      pull: async () => (online ? remote.pull() : Promise.reject(new Error('off'))),
      push: async (news) => (online ? remote.push(news) : Promise.reject(new Error('off'))),
    });
    await store.sync();
    store.change((data) => recordPractice(data, 'a', { seconds: 30 }, NOW));
    await vi.advanceTimersByTimeAsync(1000);
    expect(fs.existsSync(file)).toBe(false);
    // Closed and opened again
    online = true;
    await createPracticeStore(remote).sync();
    expect(progressByStudy(readPracticeFile(file, warn).sessions).a.seconds).toBe(30);
  });

  it('works without a storage or a server', () => {
    vi.stubGlobal('window', {});
    const store = createPracticeStore(null);
    store.change((data) => toggleFavorite(data, 'a', NOW));
    expect(favoriteIds(store.get())).toEqual(['a']);
  });
});

describe('practice file', () => {
  const news: PracticeData = toggleFavorite(EMPTY_PRACTICE, 'a', NOW);

  it('sets a broken file aside instead of overwriting it', () => {
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, '{ "version": 1, "sess', 'utf-8');
    savePractice(file, news, warn);
    expect(readPracticeFile(file, warn)).toEqual(news);
    const aside = fs.readdirSync(path.dirname(file)).filter((name) => name.includes('invalid'));
    expect(aside).toHaveLength(1);
    expect(fs.readFileSync(path.join(path.dirname(file), aside[0]), 'utf-8')).toContain('"sess');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('never replaces a file it could not read', () => {
    fs.mkdirSync(file, { recursive: true });
    expect(() => savePractice(file, news, warn)).toThrow();
    expect(fs.statSync(file).isDirectory()).toBe(true);
  });
});
