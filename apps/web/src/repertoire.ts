import {
  getInstrument,
  SONG_STATUSES,
  type EpartDocument,
  type InstrumentId,
  type SongStatus,
} from '@epart/core';
import type { StudyEntry } from './types/studies';

/** What the ids and paths of the songs start with; the files are in data/repertoire/. */
export const REPERTOIRE_PREFIX = 'repertorio/';

export const isSong = ({ id }: Pick<StudyEntry, 'id'>) => id.startsWith(REPERTOIRE_PREFIX);

/** Path of the file as the player finds it in the project. */
export function filePath(relativePath: string): string {
  return relativePath.startsWith(REPERTOIRE_PREFIX)
    ? `data/repertoire/${relativePath.slice(REPERTOIRE_PREFIX.length)}`
    : `data/studies/${relativePath}`;
}

export const STATUS_LABELS: Record<SongStatus, string> = {
  learning: 'Aprendendo',
  ready: 'Pronta',
  review: 'Relembrar',
};

export const songStatus = (doc?: EpartDocument): SongStatus => doc?.status ?? 'learning';

/** How many songs there are in each status. */
export function countByStatus(songs: readonly StudyEntry[]): Record<SongStatus, number> {
  const counts = Object.fromEntries(SONG_STATUSES.map((s) => [s, 0])) as Record<SongStatus, number>;
  for (const { validation } of songs) counts[songStatus(validation.document)] += 1;
  return counts;
}

export interface Transcription {
  title: string;
  instrument: InstrumentId;
  /** Notes that were heard, but that the instrument does not have. */
  tooLow: number;
  tooHigh: number;
}

/** What to tell the player about the notes that are not in the song; null when all of them are. */
export function leftOutNotice({ title, instrument, tooLow, tooHigh }: Transcription): string | null {
  const count = tooLow + tooHigh;
  if (count === 0) return null;
  const isOne = count === 1;
  const heard = isOne ? '1 nota ficou de fora' : `${count} notas ficaram de fora`;
  const [low, high] = isOne ? ['grave', 'aguda'] : ['graves', 'agudas'];
  const why = [...(tooLow > 0 ? [low] : []), ...(tooHigh > 0 ? [high] : [])].join(' ou ');
  const hint =
    tooLow > 0 && instrument === 'bass_4_eadg'
      ? ' Se você tocou com 5 cordas, transcreva de novo e escolha esse baixo.'
      : '';
  return `“${title}”: ${heard}, ${why} demais para ${getInstrument(instrument).label}.${hint}`;
}

/** "2026-12-22" → "22/12/2026" */
export function formatDay(day: string): string {
  return day.split('-').reverse().join('/');
}

/** Today in the player's own time zone, as YYYY-MM-DD. */
export function today(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
