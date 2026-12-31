import React from 'react';
import {
  EAR_SKILLS,
  INSTRUMENT_LIST,
  maxEarLevel,
  type EarChordStyle,
  type EarSkill,
  type InstrumentId,
} from '@epart/core';
import type { EarRounds } from '../../ear/ear-data';
import { earStreak, type EarOverview } from '../../ear/ear-review';
import { planEarSkill, type EarSessionMode, type EarSettings, type EarTimbre } from '../../ear/ear-session';
import { EAR_SKILL_INFO, EAR_TIMBRES, levelHint } from '../../ear/ear-text';
import { useToday } from '../../hooks/useToday';
import { Icon } from '../Icon';
import { Popover } from '../Popover';
import { EarProgress } from './EarProgress';

export interface EarHomeProps {
  rounds: EarRounds;
  overview: Readonly<Record<EarSkill, EarOverview>>;
  settings: EarSettings;
  onSettingsChange: (update: (previous: EarSettings) => EarSettings) => void;
  onStart: (mode: EarSessionMode) => void;
}

const toReview = (count: number) => (count === 1 ? '1 item para rever' : `${count} itens para rever`);

export const EarHome: React.FC<EarHomeProps> = ({
  rounds,
  overview,
  settings,
  onSettingsChange,
  onStart,
}) => {
  const patch = (next: Partial<EarSettings>) => onSettingsChange((prev) => ({ ...prev, ...next }));
  const setLevel = (skill: EarSkill, level: string) =>
    onSettingsChange((prev) => {
      const { [skill]: _, ...others } = prev.levels;
      return { ...prev, levels: level === '' ? others : { ...others, [skill]: Number(level) } };
    });
  const today = useToday();
  const plan = (skill: EarSkill) => planEarSkill(skill, settings, overview[skill], today);
  const totalDue = EAR_SKILLS.reduce((sum, skill) => sum + plan(skill).due, 0);
  const streak = earStreak(rounds, today);
  const hasTrained = EAR_SKILLS.some((skill) => overview[skill].rounds.length > 0);

  return (
    <main className="library-page">
      <header className="page-header">
        <div className="page-header-text">
          <h1 className="page-title">Treino de ouvido</h1>
          <p className="page-summary">
            Ouça, responda e compare. O que você erra volta mais vezes; o que já sabe, cada vez menos.
          </p>
        </div>
        <Popover
          label="Ajustes do treino"
          trigger={
            <>
              <Icon name="settings" />
              Ajustes
            </>
          }
        >
          <div className="settings-list">
            <label className="settings-stack">
              Instrumento para responder
              <select
                className="field"
                value={settings.instrument}
                onChange={(e) => patch({ instrument: e.target.value as InstrumentId })}
              >
                {INSTRUMENT_LIST.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="settings-stack">
              Timbre
              <select
                className="field"
                value={settings.timbre}
                onChange={(e) => patch({ timbre: e.target.value as EarTimbre })}
              >
                {Object.entries(EAR_TIMBRES).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="settings-stack">
              Notas dos acordes
              <select
                className="field"
                value={settings.chordStyle}
                onChange={(e) => patch({ chordStyle: e.target.value as EarChordStyle })}
              >
                <option value="block">Juntas</option>
                <option value="broken">Uma de cada vez</option>
                <option value="random">Sorteado a cada pergunta</option>
              </select>
            </label>
          </div>
        </Popover>
      </header>

      <section className="continue-card" aria-label="Rodada do dia">
        <div className="continue-card-text">
          <h2 className="study-card-title">Rodada do dia</h2>
          <span className="study-card-meta">
            {[
              'Dez perguntas, um pouco de cada exercício',
              ...(totalDue > 0 ? [toReview(totalDue)] : []),
              ...(streak > 0 ? [streak === 1 ? '1 dia seguido' : `${streak} dias seguidos`] : []),
            ].join(' · ')}
          </span>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => onStart('mixed')}>
          <Icon name="play" />
          Começar
        </button>
      </section>

      <ul className="library-grid ear-grid" aria-label="Exercícios">
        {EAR_SKILLS.map((skill) => {
          const { title, description } = EAR_SKILL_INFO[skill];
          const progress = overview[skill];
          const highest = maxEarLevel(skill);
          const { level, due } = plan(skill);
          return (
            <li key={skill} className="panel-card ear-card">
              <div>
                <h2 className="study-card-title">{title}</h2>
                <p className="study-card-meta">{description}</p>
              </div>
              <div className="ear-card-level">
                <div
                  className="meter"
                  role="img"
                  aria-label={`Nível ${progress.level} de ${highest}`}
                >
                  <span style={{ width: `${(progress.level / highest) * 100}%` }} />
                </div>
                <small>{levelHint(skill, progress)}</small>
              </div>
              {due > 0 && <span className="badge ear-due">{toReview(due)}</span>}
              <div className="ear-card-actions">
                <select
                  className="field"
                  aria-label={`Nível de ${title}`}
                  value={settings.levels[skill] ?? ''}
                  onChange={(e) => setLevel(skill, e.target.value)}
                >
                  <option value="">Automático: nível {progress.level}</option>
                  {Array.from({ length: highest }, (_, i) => (
                    <option key={i} value={i + 1}>
                      Nível {i + 1} de {highest}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn"
                  aria-label={`Treinar ${title}, nível ${level}`}
                  onClick={() => onStart(skill)}
                >
                  <Icon name="play" />
                  Treinar
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {hasTrained && <EarProgress overview={overview} />}
    </main>
  );
};
