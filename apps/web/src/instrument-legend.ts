import type { ChordSegment, EpartDocument, IntervalRole } from '@epart/core';

export const ROLE_LABELS = {
  root: 'Tônica',
  third: '3ª',
  fifth: '5ª',
  seventh: '7ª',
  scale: 'Escala',
} satisfies Partial<Record<IntervalRole, string>>;

export type NamedRole = keyof typeof ROLE_LABELS;

/**
 * The roles that some chord of the piece puts on the instrument. It looks at the whole piece, and
 * not only at the current chord, for the legend to stay still while the music plays.
 */
export function rolesInPiece(
  { measures }: Pick<EpartDocument, 'measures'>,
  rolesOf: (chord: ChordSegment) => readonly IntervalRole[],
): NamedRole[] {
  const found = new Set(measures.flatMap(({ chords }) => chords).flatMap(rolesOf));
  return (Object.keys(ROLE_LABELS) as NamedRole[]).filter((role) => found.has(role));
}
