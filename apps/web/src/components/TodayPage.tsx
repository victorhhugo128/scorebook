import React, { useEffect, useRef } from 'react';
import {
  PART_LABELS,
  PLAN_LENGTHS,
  PLAN_PARTS,
  skipStudy,
  togglePart,
  type PlanItem,
  type PlanPart,
} from '../day-plan';
import { useDayPlan, type TodayItem } from '../hooks/useDayPlan';
import { rangeLabel, type MeasureRange } from '../parts';
import type { StudyEntry } from '../types/studies';
import { Icon } from './Icon';

/** Why a part that is on has nothing to offer. */
const MISSING: Record<Exclude<PlanPart, 'ear'>, string> = {
  weak: 'aparece quando uma avaliação encontra compassos para melhorar.',
  song: 'nenhuma outra música em Aprendendo ou Relembrar no Repertório.',
  resume: 'nenhum outro estudo parado, favorito ou novo.',
};

const measuresOf = (range: MeasureRange) =>
  `${range.start === range.end ? 'Compasso' : 'Compassos'} ${rangeLabel(range)}`;

interface PlanCardProps {
  item: TodayItem;
  /** The one to practice now. */
  isNext: boolean;
  onOpen: () => void;
  onSwap: () => void;
}

const PlanCard: React.FC<PlanCardProps> = ({ item, isNext, onOpen, onSwap }) => {
  const { part, studyId, title, reason, range, minutes, progress } = item;
  const canSwap = item.canSwap && !progress.isDone;
  const again = part === 'ear' ? 'Fazer outra rodada' : 'Praticar mais';
  const action = progress.isDone ? again : progress.share > 0 ? 'Continuar' : 'Começar';
  /** What is left to review was counted yesterday: once answered, that says more. */
  const { answered = 0 } = progress;
  const why =
    answered > 0
      ? `${answered} ${answered === 1 ? 'pergunta respondida' : 'perguntas respondidas'}`
      : reason;
  const done = `${progress.minutes} de ${minutes} min`;

  const openRef = useRef<HTMLButtonElement | null>(null);
  const hasSwappedRef = useRef(false);
  // With nothing else to swap for, the button that had the focus is gone
  useEffect(() => {
    if (hasSwappedRef.current && !canSwap) openRef.current?.focus();
    hasSwappedRef.current = false;
    // Only when another study comes in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyId]);

  return (
    <li className={`plan-card${isNext ? ' is-next' : ''}${progress.isDone ? ' is-done' : ''}`}>
      <div className="plan-card-text">
        <span className="study-card-meta">{PART_LABELS[part]}</span>
        <h2 className="study-card-title">{title}</h2>
        <span className="study-card-meta">
          {range && `${measuresOf(range)} · `}
          {why}
        </span>
      </div>
      <div className="plan-card-progress">
        {progress.isDone ? (
          <span className="plan-done">
            <Icon name="check" />
            Concluído · {minutes} min
          </span>
        ) : (
          <span>{done}</span>
        )}
      </div>
      <div className="plan-card-actions">
        {canSwap && (
          <button
            type="button"
            className="btn btn-quiet"
            title="Trocar por outra sugestão, só por hoje"
            aria-label={`Trocar: ${title}`}
            onClick={() => {
              hasSwappedRef.current = true;
              onSwap();
            }}
          >
            <Icon name="swap" />
            Trocar
          </button>
        )}
        <button
          ref={openRef}
          type="button"
          className={`btn${isNext ? ' btn-primary' : progress.isDone ? ' btn-quiet' : ''}`}
          aria-label={`${action}: ${title}`}
          onClick={onOpen}
        >
          {!progress.isDone && <Icon name="play" />}
          {action}
        </button>
      </div>
    </li>
  );
};

export interface TodayPageProps {
  studies: StudyEntry[];
  onOpen: (item: PlanItem) => void;
}

/** Page "Hoje": what to practice today, for how long and why. */
export const TodayPage: React.FC<TodayPageProps> = ({ studies, onOpen }) => {
  const { items, missing, today, choices, changeChoices } = useDayPlan(studies);
  const doneCount = items.filter(({ progress }) => progress.isDone).length;
  const minutesDone = items.reduce((sum, { progress }) => sum + progress.minutes, 0);
  const next = items.find(({ progress }) => !progress.isDone);

  return (
    <main className="library-page today-page">
      <header className="page-header">
        <div className="page-header-text">
          <h1 className="page-title">Hoje</h1>
          <p className="page-summary" role="status">
            {items.length > 0 && !next
              ? 'Plano do dia concluído'
              : `${minutesDone} de ${choices.minutes} min · ${doneCount} de ${items.length} concluídos`}
          </p>
        </div>
      </header>

      {items.length > 0 && (
        <div className="plan-total" aria-hidden="true">
          {items.map(({ part, minutes, progress }) => (
            <div key={part} className="meter" style={{ flexGrow: minutes }}>
              <span style={{ width: `${progress.share * 100}%` }} />
            </div>
          ))}
        </div>
      )}

      {items.length === 0 ? (
        <p className="empty-note">
          Nada para praticar com estas partes. Ligue outra parte do plano ou abra um estudo na
          Biblioteca.
        </p>
      ) : (
        <ol className="plan-list">
          {items.map((item) => (
            <PlanCard
              key={item.part}
              item={item}
              isNext={item === next}
              onOpen={() => onOpen(item)}
              onSwap={() => {
                const { studyId } = item;
                if (studyId !== null) changeChoices((previous) => skipStudy(previous, studyId, today));
              }}
            />
          ))}
        </ol>
      )}

      {missing.length > 0 && (
        <ul className="plan-missing">
          {missing.map(
            (part) =>
              part !== 'ear' && (
                <li key={part}>
                  <strong>{PART_LABELS[part]}:</strong> {MISSING[part]}
                </li>
              ),
          )}
        </ul>
      )}

      <div className="library-filters">
        <div className="toggle-group" role="group" aria-label="Partes do plano">
          {PLAN_PARTS.map((part) => {
            const isOn = choices.parts.includes(part);
            const isLast = isOn && choices.parts.length === 1;
            return (
              <button
                key={part}
                type="button"
                className={`btn toggle-btn${isOn ? ' is-on' : ''}`}
                aria-pressed={isOn}
                disabled={isLast}
                title={isLast ? 'Pelo menos uma parte fica ligada' : undefined}
                onClick={() => changeChoices((previous) => togglePart(previous, part))}
              >
                <span className="toggle-mark">{isOn && <Icon name="check" size={12} />}</span>
                {PART_LABELS[part]}
              </button>
            );
          })}
        </div>
        <div className="segmented-control" role="group" aria-label="Duração">
          {PLAN_LENGTHS.map((minutes) => (
            <button
              key={minutes}
              type="button"
              className={`segmented-btn${choices.minutes === minutes ? ' active' : ''}`}
              aria-pressed={choices.minutes === minutes}
              onClick={() => changeChoices((previous) => ({ ...previous, minutes }))}
            >
              {minutes} min
            </button>
          ))}
        </div>
      </div>
    </main>
  );
};
