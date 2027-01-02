import React from 'react';
import { nextUnfinished, PART_LABELS, type PlanItem } from '../day-plan';
import { useDayPlan } from '../hooks/useDayPlan';
import type { StudyEntry } from '../types/studies';
import { Icon } from './Icon';

export interface PlanStripProps {
  studies: StudyEntry[];
  /** The open study, which came from the plan. */
  studyId: string;
  onOpen: (item: PlanItem) => void;
  onClose: () => void;
}

/**
 * How much is left of the item of the plan being practiced, and the way to the next one. It follows
 * the practice by itself, which is saved every few seconds, and not the music.
 */
export const PlanStrip: React.FC<PlanStripProps> = ({ studies, studyId, onOpen, onClose }) => {
  const { items } = useDayPlan(studies);
  const item = items.find((i) => i.studyId === studyId);
  // The day may have turned, or the part may have been turned off in another tab
  if (!item) return null;
  const { part, minutes, progress } = item;
  const next = nextUnfinished(items, item);

  return (
    <section className="plan-strip" aria-label="Plano do dia">
      <p>
        <strong>Plano do dia</strong> · {PART_LABELS[part]}
        {!progress.isDone && ` · ${progress.minutes} de ${minutes} min`}
        {/* Only this is read aloud, and not every minute that goes by */}
        <span role="status" className={progress.isDone ? 'plan-done' : undefined}>
          {progress.isDone && (
            <>
              <Icon name="check" />
              {next ? `${minutes} min concluídos` : 'Tudo concluído por hoje'}
            </>
          )}
        </span>
      </p>
      <div className="plan-strip-actions">
        {next && (
          <button
            type="button"
            className={`btn${progress.isDone ? ' btn-primary' : ''}`}
            title={`${PART_LABELS[next.part]}: ${next.title}`}
            onClick={() => onOpen(next)}
          >
            Próximo
            <Icon name="next" />
          </button>
        )}
        <button
          type="button"
          className="btn btn-quiet"
          title="Tirar esta faixa; o tempo continua contando"
          onClick={onClose}
        >
          Fechar
        </button>
      </div>
    </section>
  );
};
