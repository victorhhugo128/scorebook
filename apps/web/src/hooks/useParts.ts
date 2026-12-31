import { useEffect, useMemo, useState } from 'react';
import { readParts, type EpartDocument, type Part } from '@epart/core';

/** The parts of the open study, and the ones the player singled out. */
export interface StudyParts {
  all: readonly Part[];
  /** The part the review stays in. */
  scope: Part | null;
  setScope: (part: Part | null) => void;
  /** The part ready to be pasted elsewhere. */
  copied: Part | null;
  copy: (part: Part | null) => void;
}

type PartKey = Pick<Part, 'name' | 'start'>;

export function useParts(
  doc: EpartDocument | null,
  studyId: string | null,
  /** Closing the review lets go of the part it was in. */
  reviewOpen: boolean,
): StudyParts {
  const all = useMemo(() => (doc ? readParts(doc) : []), [doc]);
  const [scopeKey, setScope] = useState<PartKey | null>(null);
  const [copiedKey, copy] = useState<PartKey | null>(null);

  useEffect(() => {
    setScope(null);
    copy(null);
  }, [studyId]);
  useEffect(() => {
    if (!reviewOpen) setScope(null);
  }, [reviewOpen]);

  /** A part is known by its name and place, so that what is used is always how it is now. */
  const find = (key: PartKey | null) =>
    (key && all.find(({ name, start }) => name === key.name && start === key.start)) || null;

  return { all, scope: reviewOpen ? find(scopeKey) : null, setScope, copied: find(copiedKey), copy };
}
