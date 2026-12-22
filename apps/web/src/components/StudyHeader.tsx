import React, { useState } from 'react';
import { compLabel, formatKey, measureCountLabel, styleLabel, studyTitle } from '../library';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { DeleteConfirm } from './DeleteConfirm';
import { Icon, type IconName } from './Icon';
import { Popover } from './Popover';

export interface StudyHeaderProps {
  entry: StudyEntry;
  previous: StudyEntry | null;
  next: StudyEntry | null;
  onOpenList: () => void;
  /** Undefined when there is no local server to talk to the AI. */
  onToggleChat?: () => void;
  chatOpen: boolean;
  /** Undefined when there is no local server to delete files. */
  onDelete?: () => Promise<void>;
  deleting: boolean;
}

const StudyLink: React.FC<{ entry: StudyEntry | null; icon: IconName; label: string }> = ({
  entry,
  icon,
  label,
}) =>
  entry ? (
    <a
      className="btn btn-quiet btn-icon"
      href={routeHref({ page: 'practice', studyId: entry.id })}
      title={`${label}: ${studyTitle(entry)}`}
    >
      <Icon name={icon} />
    </a>
  ) : (
    <button type="button" className="btn btn-quiet btn-icon" disabled title={label}>
      <Icon name={icon} />
    </button>
  );

export const StudyHeader: React.FC<StudyHeaderProps> = ({
  entry,
  previous,
  next,
  onOpenList,
  onToggleChat,
  chatOpen,
  onDelete,
  deleting,
}) => {
  const [confirming, setConfirming] = useState(false);
  const doc = entry.validation.document;

  const summary = doc
    ? [
        doc.instrumentProfile.label,
        ...(doc.key ? [formatKey(doc.key)] : []),
        doc.time.raw,
        measureCountLabel(doc),
        styleLabel(doc),
        compLabel(doc),
      ].join(' · ')
    : entry.relativePath;

  return (
    <header className="page-header">
      <div className="page-header-nav">
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          onClick={onOpenList}
          title="Trocar de estudo"
        >
          <Icon name="menu" />
        </button>
        <StudyLink entry={previous} icon="previous" label="Estudo anterior" />
        <StudyLink entry={next} icon="next" label="Próximo estudo" />
      </div>

      <div className="page-header-text">
        <h1 className="page-title">{studyTitle(entry)}</h1>
        <p className="page-summary">{summary}</p>
      </div>

      <div className="page-header-actions">
        {onToggleChat && (
          <button
            type="button"
            className={`btn${chatOpen ? ' is-open' : ''}`}
            aria-expanded={chatOpen}
            onClick={onToggleChat}
          >
            <Icon name="ai" />
            Editar com IA
          </button>
        )}
        {onDelete && (
          <Popover
            label="Mais ações"
            title="Mais ações"
            buttonClassName="btn btn-quiet btn-icon"
            trigger={<Icon name="more" />}
          >
            <div className="menu-list">
              <span className="menu-path">studies/{entry.relativePath}</span>
              {confirming ? (
                <DeleteConfirm
                  busy={deleting}
                  onCancel={() => setConfirming(false)}
                  onConfirm={() => void onDelete().finally(() => setConfirming(false))}
                />
              ) : (
                <button
                  type="button"
                  className="menu-item is-danger"
                  onClick={() => setConfirming(true)}
                >
                  <Icon name="trash" />
                  Deletar {doc?.mode === 'backing' ? 'track' : 'estudo'}
                </button>
              )}
            </div>
          </Popover>
        )}
      </div>
    </header>
  );
};
