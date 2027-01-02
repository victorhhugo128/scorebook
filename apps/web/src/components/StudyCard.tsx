import React, { useState } from 'react';
import { studyTitle } from '../library';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { DeleteConfirm } from './DeleteConfirm';
import { FavoriteButton } from './FavoriteButton';
import { Icon } from './Icon';

export interface StudyCardProps {
  entry: StudyEntry;
  /** Whether it is the one open in the practice page. */
  selected: boolean;
  favorite: boolean;
  onToggleFavorite: (studyId: string) => void;
  /** Undefined when there is no local server to delete files. */
  onDelete?: (entry: StudyEntry) => Promise<void>;
  deleting: boolean;
  /** What is told about it, under the title. */
  children: React.ReactNode;
}

/** A study or a song in the list of its page. */
export const StudyCard: React.FC<StudyCardProps> = ({
  entry,
  selected,
  favorite,
  onToggleFavorite,
  onDelete,
  deleting,
  children,
}) => {
  const [confirming, setConfirming] = useState(false);
  const title = studyTitle(entry);
  return (
    <article className={`study-card${selected ? ' is-selected' : ''}`}>
      <a className="study-card-link" href={routeHref({ page: 'practice', studyId: entry.id })}>
        <span className="study-card-title">{title}</span>
        {children}
      </a>

      <div className="study-card-actions">
        <FavoriteButton
          title={title}
          favorite={favorite}
          onToggle={() => onToggleFavorite(entry.id)}
        />
        {onDelete && !confirming && (
          <button
            type="button"
            className="btn btn-quiet btn-icon study-card-delete"
            aria-label={`Deletar ${title}`}
            title={`Deletar ${entry.filename}`}
            onClick={() => setConfirming(true)}
          >
            <Icon name="trash" />
          </button>
        )}
      </div>
      {onDelete && confirming && (
        <DeleteConfirm
          busy={deleting}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void onDelete(entry).finally(() => setConfirming(false))}
        />
      )}
    </article>
  );
};
