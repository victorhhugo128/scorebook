import React, { useEffect, useRef } from 'react';
import { EAR_SKILLS, EAR_STEPS, getEarItem, type EarSkill } from '@epart/core';
import type { EarRounds } from '../../ear/ear-data';
import { earLevelProgress, roundsOf } from '../../ear/ear-review';
import { EAR_ROUND_LENGTH, type EarSession, type EarSessionMode } from '../../ear/ear-session';
import { describeAnswer, EAR_SKILL_INFO, sessionTitle } from '../../ear/ear-text';
import { Icon } from '../Icon';

export interface EarSummaryProps {
  session: EarSession;
  rounds: EarRounds;
  onAgain: (mode: EarSessionMode) => void;
  onLeave: () => void;
}

/** Exercises that went up a level with this round. */
function levelUps(session: EarSession, rounds: EarRounds): Array<{ skill: EarSkill; level: number }> {
  const before = Object.fromEntries(
    Object.entries(rounds).filter(([id]) => !id.startsWith(session.id)),
  );
  return EAR_SKILLS.flatMap((skill) => {
    const { level } = earLevelProgress(skill, roundsOf(rounds, skill));
    return level > earLevelProgress(skill, roundsOf(before, skill)).level ? [{ skill, level }] : [];
  });
}

/** How the round went and what to do next. */
export const EarSummary: React.FC<EarSummaryProps> = ({ session, rounds, onAgain, onLeave }) => {
  const { log, mode } = session;
  const right = log.filter((q) => q.grade.right).length;
  const missed = log.filter((q) => !q.grade.right);
  const againRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => againRef.current?.focus(), []);

  return (
    <main className="workspace-main ear-main">
      <header className="page-header">
        <div className="page-header-text">
          <h1 className="page-title">
            {right} de {EAR_ROUND_LENGTH} certas
          </h1>
          <p className="page-summary">{sessionTitle(mode)}</p>
        </div>
      </header>

      {levelUps(session, rounds).map(({ skill, level }) => (
        <div key={skill} className="ear-level-up" role="status">
          <Icon name="starFilled" />
          <p>
            <strong>
              {EAR_SKILL_INFO[skill].title}: nível {level}
            </strong>{' '}
            Agora também: {EAR_STEPS[skill][level - 1].adds.map((id) => getEarItem(skill, id).name).join(', ')}.
          </p>
        </div>
      ))}

      <section className="panel-card" aria-label="O que rever">
        <div className="progress-card-body">
          {missed.length === 0 ? (
            <p>Nenhum erro nesta rodada.</p>
          ) : (
            <>
              <h2 className="ear-prompt">O que rever</h2>
              <ul className="ear-missed">
                {missed.map(({ question, given, skill }, i) => (
                  <li key={i}>
                    {mode === 'mixed' && <span className="badge">{EAR_SKILL_INFO[skill].title}</span>}
                    <span>Era {describeAnswer(question, question.answer)}</span>
                    <small>Você respondeu {describeAnswer(question, given)}</small>
                  </li>
                ))}
              </ul>
              <small>O que você errou volta a partir de amanhã, até ficar firme.</small>
            </>
          )}
        </div>
      </section>

      <div className="ear-actions">
        <button ref={againRef} type="button" className="btn btn-primary" onClick={() => onAgain(mode)}>
          Outra rodada
        </button>
        <button type="button" className="btn" onClick={onLeave}>
          Voltar aos exercícios
        </button>
      </div>
    </main>
  );
};
