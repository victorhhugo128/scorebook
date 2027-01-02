import React, { useState } from 'react';
import {
  compLabel,
  formatKey,
  LEVEL_LABELS,
  measureCountLabel,
  styleLabel,
  studyTitle,
} from '../library';
import { progressSummary, type StudyProgress } from '../progress';
import { filePath, isSong } from '../repertoire';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { DeleteConfirm } from './DeleteConfirm';
import { FavoriteButton } from './FavoriteButton';
import { Icon, type IconName } from './Icon';
import { Popover } from './Popover';

export interface StudyHeaderProps {
  entry: StudyEntry;
  previous: StudyEntry | null;
  next: StudyEntry | null;
  /** Undefined when the study was never played. */
  progress?: StudyProgress;
  favorite: boolean;
  onToggleFavorite: () => void;
  /** Buttons that tell something about the study, before its actions. */
  details?: React.ReactNode;
  /** The menu of what is on screen. */
  view?: React.ReactNode;
  onOpenList: () => void;
  /** Undefined when there is no local server to talk to the AI. */
  onToggleChat?: () => void;
  chatOpen: boolean;
  /** Undefined when the notes cannot be edited one by one. */
  onToggleReview?: () => void;
  reviewOpen: boolean;
  /** Undefined when the app cannot listen to this kind of study. */
  onToggleAssessment?: () => void;
  assessmentOpen: boolean;
  /** Undefined when the study has errors and there is no score to export. */
  onExportPdf?: () => void;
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
  progress,
  favorite,
  onToggleFavorite,
  details,
  view,
  onOpenList,
  onToggleChat,
  chatOpen,
  onToggleReview,
  reviewOpen,
  onToggleAssessment,
  assessmentOpen,
  onExportPdf,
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
        // A song is played over its recording, or by itself
        ...(isSong(entry) && doc.backing.comp === 'none' ? [] : [styleLabel(doc), compLabel(doc)]),
        ...(doc.level ? [LEVEL_LABELS[doc.level]] : []),
      ].join(' · ')
    : filePath(entry.relativePath);
  const played = progress && progressSummary(progress, Date.now());
  const kind = isSong(entry) ? 'música' : 'estudo';

  return (
    <header className="page-header">
      <div className="page-header-nav">
        <StudyLink entry={previous} icon="previous" label={isSong(entry) ? 'Música anterior' : 'Estudo anterior'} />
        <StudyLink entry={next} icon="next" label={isSong(entry) ? 'Próxima música' : 'Próximo estudo'} />
      </div>

      <div className="page-header-text">
        <h1 className="page-title">
          <button
            type="button"
            className="title-button"
            onClick={onOpenList}
            aria-haspopup="dialog"
            title="Trocar de estudo ou música"
          >
            {studyTitle(entry)}
          </button>
        </h1>
        <p className="page-summary is-single-line" title={played && `${summary} · ${played}`}>
          {summary}
          {played && (
            <>
              {' · '}
              <span>{played}</span>
            </>
          )}
        </p>
      </div>

      <div className="page-header-actions">
        {details}
        <FavoriteButton
          title={studyTitle(entry)}
          favorite={favorite}
          onToggle={onToggleFavorite}
        />
        {onToggleAssessment && (
          <button
            type="button"
            className={`btn btn-accent${assessmentOpen ? ' is-open' : ''}`}
            aria-expanded={assessmentOpen}
            onClick={onToggleAssessment}
            title="O app ouve você tocar e diz o que acertou"
          >
            <Icon name="microphone" />
            Avaliar
          </button>
        )}
        {onToggleReview && (
          <button
            type="button"
            className={`btn${reviewOpen ? ' is-open' : ''}`}
            aria-expanded={reviewOpen}
            onClick={onToggleReview}
          >
            <Icon name="check" />
            Corrigir notas
          </button>
        )}
        {view}
        {(onExportPdf || onToggleChat || onDelete) && (
          <Popover
            label="Mais ações"
            title="Mais ações"
            buttonClassName="btn btn-quiet btn-icon"
            trigger={<Icon name="more" />}
          >
            {(close) => (
              <div className="menu-list">
                <span className="menu-path">{filePath(entry.relativePath)}</span>
                {onToggleChat && (
                  <button
                    type="button"
                    className={`menu-item${chatOpen ? ' active' : ''}`}
                    aria-pressed={chatOpen}
                    onClick={() => {
                      close();
                      onToggleChat();
                    }}
                  >
                    <Icon name="ai" />
                    Editar com IA
                  </button>
                )}
                {onExportPdf && (
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      close();
                      onExportPdf();
                    }}
                    title="Abre a impressão do navegador: escolha “Salvar como PDF”"
                  >
                    <Icon name="document" />
                    Exportar PDF
                  </button>
                )}
                {onDelete &&
                  (confirming ? (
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
                      Deletar {doc?.mode === 'backing' ? 'track' : kind}
                    </button>
                  ))}
              </div>
            )}
          </Popover>
        )}
      </div>
    </header>
  );
};
