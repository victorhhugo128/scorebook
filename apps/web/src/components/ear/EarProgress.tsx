import React, { useState } from 'react';
import { EAR_SKILLS, earItemsAt, getEarItem, maxEarLevel, type EarSkill } from '@epart/core';
import { topMixups, type EarItemState, type EarOverview } from '../../ear/ear-review';
import { EAR_SKILL_INFO, percent } from '../../ear/ear-text';
import { formatPracticeTime } from '../../progress';

export interface EarProgressProps {
  overview: Readonly<Record<EarSkill, EarOverview>>;
}

const MAX_MIXUPS = 5;

function reviewDate({ due }: EarItemState, now: number): string {
  const days = Math.ceil((due - now) / 86_400_000);
  if (due <= now) return 'hoje';
  return days <= 1 ? 'amanhã' : `em ${days} dias`;
}

/** How well each item is heard, and what is taken for what. */
export const EarProgress: React.FC<EarProgressProps> = ({ overview }) => {
  const trained = EAR_SKILLS.filter((skill) => overview[skill].rounds.length > 0);
  const [chosen, setChosen] = useState<EarSkill>(trained[0]);
  const skill = trained.includes(chosen) ? chosen : trained[0];
  const { rounds, states } = overview[skill];
  const now = Date.now();

  // The items of the exercise in the order they come in
  const items = earItemsAt(skill, maxEarLevel(skill)).filter((id) => states[id]);
  const mixups = topMixups(rounds, MAX_MIXUPS);
  const questions = rounds.reduce((sum, r) => sum + r.questions, 0);
  const right = rounds.reduce((sum, r) => sum + r.right, 0);
  const seconds = rounds.reduce((sum, r) => sum + r.seconds, 0);

  return (
    <section className="progress-section" aria-labelledby="ear-progress-title">
      <div className="ear-progress-header">
        <h2 id="ear-progress-title" className="study-card-title">
          Evolução
        </h2>
        <div className="segmented-control" role="group" aria-label="Exercício">
          {trained.map((id) => (
            <button
              key={id}
              type="button"
              className={`segmented-btn${id === skill ? ' active' : ''}`}
              aria-pressed={id === skill}
              onClick={() => setChosen(id)}
            >
              {EAR_SKILL_INFO[id].title}
            </button>
          ))}
        </div>
      </div>
      <p className="study-card-meta">
        {questions} {questions === 1 ? 'pergunta' : 'perguntas'} · {percent(right, questions)} certas ·{' '}
        {formatPracticeTime(seconds)}
      </p>

      <div className="ear-progress-grid">
        <div className="panel-card progress-card-body">
          <table className="ear-table">
            <caption>Acerto em cada item</caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Acerto</th>
                <th scope="col">Certas</th>
                <th scope="col">Volta</th>
              </tr>
            </thead>
            <tbody>
              {items.map((id) => {
                const state = states[id];
                return (
                  <tr key={id}>
                    <th scope="row">{getEarItem(skill, id).name}</th>
                    <td>
                      <span className="ear-accuracy">
                        <span className="meter" aria-hidden="true">
                          <span style={{ width: `${(state.right / state.asked) * 100}%` }} />
                        </span>
                        {percent(state.right, state.asked)}
                      </span>
                    </td>
                    <td>
                      {state.right} de {state.asked}
                    </td>
                    <td>{reviewDate(state, now)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="panel-card progress-card-body">
          <h3 className="ear-table-title">O que você mais confunde</h3>
          {mixups.length === 0 ? (
            <p className="empty-note">Nenhuma troca nas últimas rodadas.</p>
          ) : (
            <ul className="ear-missed">
              {mixups.map(({ item, chosen: other, times }) => (
                <li key={`${item}>${other}`}>
                  <span>
                    {getEarItem(skill, item).name} com {getEarItem(skill, other).name}
                  </span>
                  <small>{times === 1 ? '1 vez' : `${times} vezes`}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
};
