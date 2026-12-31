import React, { useEffect, useRef, useState } from 'react';
import {
  earNoteNames,
  earResolution,
  EAR_MODE_LABELS,
  getEarItem,
  getInstrument,
  type EarQuestion,
  type PlacedNote,
} from '@epart/core';
import { answerMarks } from '../../ear/ear-marks';
import { EAR_ROUND_LENGTH, isLastEarQuestion, type EarSession } from '../../ear/ear-session';
import {
  describeAnswer,
  EAR_SKILL_INFO,
  focusLabel,
  OPTION_KEYS,
  questionPrompt,
  sessionTitle,
} from '../../ear/ear-text';
import type { EarHearing, EarRoundControls } from '../../hooks/useEar';
import { Icon } from '../Icon';
import { AnswerInstrument, type InstrumentMark } from './AnswerInstrument';
import { RhythmFigure } from './RhythmFigure';

const HEARING_LABELS: Record<Exclude<EarHearing, null>, string> = {
  loading: 'Carregando o som…',
  question: 'Tocando a pergunta',
  given: 'Tocando a sua resposta',
  right: 'Tocando a certa',
  option: 'Tocando',
};

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);

/** Works with the keys already bound to a focused button or link. */
const isPressable = (target: EventTarget | null) =>
  target instanceof HTMLElement && ['BUTTON', 'A', 'SUMMARY'].includes(target.tagName);

/** Which questions were right so far, and how many are left. */
const RoundTrack: React.FC<{ session: EarSession }> = ({ session: { log, answered } }) => {
  const number = log.length + (answered ? 0 : 1);
  return (
    <div className="ear-track">
      <span>
        Pergunta {number} de {EAR_ROUND_LENGTH}
      </span>
      <ol aria-label="Perguntas da rodada">
        {Array.from({ length: EAR_ROUND_LENGTH }, (_, i) => {
          const done = log[i];
          const state = done ? (done.grade.right ? 'right' : 'wrong') : i === number - 1 ? 'now' : 'left';
          const label = { right: 'certa', wrong: 'errada', now: 'atual', left: 'por vir' }[state];
          return (
            <li key={i} className={`is-${state}`}>
              <span className="visually-hidden">{`${i + 1}: ${label}`}</span>
              {done && <Icon name={done.grade.right ? 'check' : 'close'} size={11} />}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

interface AnswerAreaProps {
  question: EarQuestion;
  /** What was answered, once it was. */
  given: readonly string[] | null;
  onAnswer: (given: readonly string[]) => void;
  onHear: (answer: readonly string[]) => void;
}

/** One button for each answer. Afterwards, they play what each one would sound like. */
const SingleChoice: React.FC<AnswerAreaProps> = ({ question, given, onAnswer, onHear }) => (
  <div className="ear-options">
    {question.options.map((id, i) => {
      const isRight = given !== null && id === question.answer[0];
      const isWrong = given !== null && !isRight && id === given[0];
      return (
        <button
          key={id}
          type="button"
          className={`btn ear-option${isRight ? ' is-right' : ''}${isWrong ? ' is-wrong' : ''}`}
          title={given ? 'Ouvir como soaria' : undefined}
          onClick={(e) => {
            if (!given) onAnswer([id]);
            // The second click of a double one was not meant to interrupt the comparison
            else if (e.detail < 2) onHear([id]);
          }}
        >
          <kbd aria-hidden="true">{OPTION_KEYS[i]}</kbd>
          <span>{getEarItem(question.skill, id).label}</span>
          {isRight && <Icon name="check" />}
          {isWrong && <Icon name="close" />}
          {isRight && <span className="visually-hidden">(certa)</span>}
          {isWrong && <span className="visually-hidden">(sua resposta)</span>}
        </button>
      );
    })}
  </div>
);

export interface EarQuestionViewProps {
  session: EarSession;
  controls: EarRoundControls;
  onFinish: () => void;
}

/** One question: listen, answer, compare. Mounted again for each one. */
export const EarQuestionView: React.FC<EarQuestionViewProps> = ({ session, controls, onFinish }) => {
  const { question, skill } = session.current;
  const { answered } = session;
  const { hearing, replay, answer, compare, hearAnswer, hearNote, resolve, next, leave } = controls;
  const instrument = getInstrument(session.settings.instrument);
  const isLast = isLastEarQuestion(session);
  const isPhrase = skill === 'phrases';
  const isRhythm = skill === 'rhythm';
  /** Answered in parts, each one chosen among the same options. */
  const isSequence = skill === 'progressions' || isRhythm;
  const length = question.answer.length;

  /** Chords of a progression or beats of a measure, some maybe still empty. */
  const [slots, setSlots] = useState<Array<string | null>>(() => Array(length).fill(null));
  const [slot, setSlot] = useState(0);
  /** Slots with an answer, from the first to the last one chosen. */
  const [filled, setFilled] = useState<number[]>([]);
  /** Notes played for a phrase. */
  const [played, setPlayed] = useState<PlacedNote[]>([]);
  const promptRef = useRef<HTMLHeadingElement | null>(null);
  const nextRef = useRef<HTMLButtonElement | null>(null);
  const isAnswered = answered !== null;

  // The button that led here is gone. Once answered, Enter goes on, whatever was used to answer
  useEffect(() => {
    (isAnswered ? nextRef : promptRef).current?.focus();
  }, [isAnswered]);

  const choose = (id: string) => {
    if (!isSequence) return answered ? hearAnswer([id]) : answer([id]);
    if (answered) return;
    const chosen = slots.map((old, i) => (i === slot ? id : old));
    setSlots(chosen);
    setFilled([...filled.filter((i) => i !== slot), slot]);
    // On to the next empty one, from here to the end and then from the start
    const order = chosen.map((_, i) => (slot + 1 + i) % length);
    setSlot(order.find((i) => chosen[i] === null) ?? slot);
  };

  const addNote = (note: PlacedNote) => {
    if (answered || played.length >= length) return;
    setPlayed([...played, note]);
    hearNote(note.midi);
  };

  const undo = () => {
    if (answered) return;
    if (isPhrase) setPlayed(played.slice(0, -1));
    if (!isSequence) return;
    // The current one or, if it is empty, the last one chosen
    const at = slots[slot] !== null ? slot : filled.at(-1);
    if (at === undefined) return;
    setFilled(filled.filter((i) => i !== at));
    setSlots(slots.map((id, i) => (i === at ? null : id)));
    setSlot(at);
  };

  const draft = isPhrase ? played.map((n) => String(n.midi)) : slots;
  const isComplete = draft.length === length && draft.every((id) => id !== null);
  const confirm = () => {
    if (!answered && isComplete) answer(draft as string[]);
  };
  const goOn = () => (isLast ? onFinish() : next());
  const focus = focusLabel(question);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTyping(e.target)) return;
      if ((e.key === 'Enter' || e.key === ' ') && isPressable(e.target)) return;
      const key = e.key.toLowerCase();
      const option = question.options[OPTION_KEYS.indexOf(e.key)];
      if (option !== undefined) choose(option);
      else if (key === 'r' || key === ' ') replay('normal');
      else if (key === 'd') replay('slow');
      else if (key === 'f' && focus) replay('focus');
      else if (key === 'backspace') undo();
      else if (key === 'enter') {
        if (answered) goOn();
        else confirm();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const phraseMarks = (): InstrumentMark[] => {
    const names = earNoteNames(question, played.map((n) => String(n.midi)));
    return [
      { ...answerMarks(question, question.answer, instrument.id)[0], tone: 'given' },
      ...played.map((note, i): InstrumentMark => ({ ...note, label: names[i + 1], tone: 'picked' })),
    ];
  };
  const marks = answered
    ? answerMarks(question, answered.given, instrument.id, playedWithFirst(question, played, instrument.id))
    : isPhrase
      ? phraseMarks()
      : [];

  return (
    <main className="workspace-main ear-main">
      <header className="page-header">
        <div className="page-header-text">
          <h1 className="page-title">{sessionTitle(session.mode)}</h1>
          <p className="page-summary">
            {session.mode === 'mixed' && `${EAR_SKILL_INFO[skill].title} · `}
            Nível {session.plan[skill].level}
          </p>
        </div>
        <RoundTrack session={session} />
        <button type="button" className="btn btn-quiet" onClick={leave}>
          <Icon name="close" />
          Sair da rodada
        </button>
      </header>

      <section className="panel-card ear-question" aria-label="Pergunta">
        <h2 ref={promptRef} className="ear-prompt" tabIndex={-1}>
          {questionPrompt(question)}
        </h2>
        <div className="ear-listen">
          <button type="button" className="btn btn-primary" onClick={() => replay('normal')}>
            <Icon name="play" />
            Ouvir de novo <kbd aria-hidden="true">R</kbd>
          </button>
          <button type="button" className="btn" onClick={() => replay('slow')}>
            Devagar <kbd aria-hidden="true">D</kbd>
          </button>
          {focus && (
            <button type="button" className="btn" onClick={() => replay('focus')}>
              {focus} <kbd aria-hidden="true">F</kbd>
            </button>
          )}
          <span className="ear-hearing" role="status">
            {hearing && HEARING_LABELS[hearing]}
          </span>
        </div>

        {isSequence && (
          <>
            <ol
              className={`ear-slots${isRhythm ? ' is-rhythm' : ''}`}
              aria-label={
                question.skill === 'progressions'
                  ? `Sua resposta, em ${EAR_MODE_LABELS[question.mode]}`
                  : 'Sua resposta'
              }
            >
              {slots.map((id, i) => {
                const mark = answered && (answered.grade.marks[i] ? 'right' : 'wrong');
                return (
                  <li key={i}>
                    <button
                      type="button"
                      className={`ear-slot${!answered && i === slot ? ' is-current' : ''}${mark ? ` is-${mark}` : ''}`}
                      aria-current={!answered && i === slot ? 'step' : undefined}
                      disabled={answered !== null}
                      onClick={() => setSlot(i)}
                    >
                      <span className="visually-hidden">
                        {isRhythm ? 'Tempo' : 'Acorde'} {i + 1}:{' '}
                      </span>
                      {id && isRhythm && <RhythmFigure id={id} />}
                      <span className={id && isRhythm ? 'visually-hidden' : undefined}>
                        {id ? getEarItem(skill, id).label : '?'}
                      </span>
                      {mark && <Icon name={mark === 'right' ? 'check' : 'close'} size={14} />}
                    </button>
                    {mark === 'wrong' && (
                      <small>
                        era {isRhythm && <RhythmFigure id={question.answer[i]} />}
                        <span className={isRhythm ? 'visually-hidden' : undefined}>
                          {getEarItem(skill, question.answer[i]).label}
                        </span>
                      </small>
                    )}
                  </li>
                );
              })}
            </ol>
            {!answered && (
              <div className={`ear-options${isRhythm ? ' is-rhythm' : ''}`}>
                {question.options.map((id, i) => (
                  <button key={id} type="button" className="btn ear-option" onClick={() => choose(id)}>
                    <kbd aria-hidden="true">{OPTION_KEYS[i]}</kbd>
                    {isRhythm && <RhythmFigure id={id} />}
                    <span>{getEarItem(skill, id).label}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {!isSequence && !isPhrase && (
          <SingleChoice
            question={question}
            given={answered?.given ?? null}
            onAnswer={answer}
            onHear={hearAnswer}
          />
        )}

        {marks.length > 0 && (
          <AnswerInstrument
            instrument={instrument}
            marks={marks}
            onPick={isPhrase && !answered ? addNote : undefined}
          />
        )}

        {(isSequence || isPhrase) && !answered && (
          <div className="ear-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!isComplete}
              onClick={confirm}
            >
              Responder
            </button>
            <button
              type="button"
              className="btn"
              disabled={draft.every((id) => id === null)}
              onClick={undo}
            >
              <Icon name="undo" />
              Desfazer
            </button>
            {isPhrase && played.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => hearAnswer(played.map((n) => String(n.midi)))}
              >
                Ouvir o que toquei
              </button>
            )}
            {isRhythm && isComplete && (
              <button type="button" className="btn" onClick={() => hearAnswer(draft as string[])}>
                Ouvir o que montei
              </button>
            )}
            {isPhrase && (
              <small>
                {played.length} de {length} {length === 1 ? 'nota' : 'notas'}
              </small>
            )}
          </div>
        )}

        {answered && (
          <div
            className={`ear-feedback ${answered.grade.right ? 'is-right' : 'is-wrong'}`}
            role="status"
          >
            <p>
              <strong>
                <Icon name={answered.grade.right ? 'check' : 'close'} />
                {answered.grade.right ? 'Certo' : 'Não foi desta vez'}
              </strong>
              <span>
                {answered.grade.right ? '' : 'Era '}
                {describeAnswer(question, question.answer)}
              </span>
              {!answered.grade.right && (
                <span className="ear-feedback-given">
                  Você respondeu {describeAnswer(question, answered.given)}
                </span>
              )}
            </p>
            <div className="ear-actions">
              <button ref={nextRef} type="button" className="btn btn-primary" onClick={goOn}>
                {isLast ? 'Ver resultado' : 'Próxima'}
                <Icon name="next" />
              </button>
              {!answered.grade.right && (
                <button type="button" className="btn" onClick={compare}>
                  Comparar de novo
                </button>
              )}
              {earResolution(question) && (
                <button type="button" className="btn" onClick={resolve}>
                  Ouvir voltar à tônica
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </main>
  );
};

/** The notes of a phrase as they were played, with the one that was given. */
function playedWithFirst(
  question: EarQuestion,
  played: readonly PlacedNote[],
  instrument: Parameters<typeof answerMarks>[2],
): PlacedNote[] {
  if (question.skill !== 'phrases') return [];
  const [first] = answerMarks(question, question.answer, instrument);
  return [first, ...played];
}
