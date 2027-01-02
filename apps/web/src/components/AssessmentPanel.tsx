import React, { useEffect, useMemo, useState } from 'react';
import { midiToPitch, type EpartDocument } from '@epart/core';
import type { Judgement } from '../assessment/align';
import {
  countVerdicts,
  errorsIn,
  likelyEquipmentDelay,
  weakMeasures,
  type TakeReport,
} from '../assessment/report';
import { hasFullChords } from '../assessment/score-notes';
import type { TrainingStep } from '../assessment/training';
import type { Assessment, Sensitivity, Tolerance, TrainingStatus } from '../hooks/useAssessment';
import { useStored } from '../hooks/useStored';
import { noteName } from '../library';
import { useLiveValue } from '../live-value';
import { formatPrecision } from '../progress';
import { Icon } from './Icon';
import { NumberField } from './NumberField';
import { Popover } from './Popover';

export interface AssessmentPanelProps {
  document: EpartDocument;
  assessment: Assessment;
  /** Measures the take will go through, counted from zero. */
  range: { start: number; end: number };
  onGoToMeasure: (index: number) => void;
  onClose: () => void;
}

const TOLERANCES: Array<{ value: Tolerance; label: string }> = [
  { value: 'relaxed', label: 'Folgada (90 ms)' },
  { value: 'normal', label: 'Normal (60 ms)' },
  { value: 'strict', label: 'Rigorosa (35 ms)' },
];

const SENSITIVITIES: Array<{ value: Sensitivity; label: string }> = [
  { value: 'low', label: 'Baixa: ignora ruídos' },
  { value: 'medium', label: 'Média' },
  { value: 'high', label: 'Alta: ouve notas fracas' },
];

const STEP_MESSAGES: Record<TrainingStep, string> = {
  faster: 'Muito bem, um pouco mais rápido',
  again: 'Mais uma vez no mesmo andamento',
  slower: 'Vamos mais devagar',
  next: 'Trecho resolvido, agora o próximo',
  finished: 'Treino concluído',
};

/** Below this, in milliseconds, nobody hears a tendency. */
const ON_TIME_MS = 10;
const MAX_WEAK = 6;
const MAX_MISTAKES = 40;

const toMs = (seconds: number) => Math.round(seconds * 1000);
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const pitchName = (midi: number) => noteName(midiToPitch(midi));

function rangeLabel({ start, end }: { start: number; end: number }): string {
  return start === end ? `compasso ${start + 1}` : `compassos ${start + 1} a ${end + 1}`;
}

function tendency(bias: number): string {
  const ms = toMs(bias);
  if (Math.abs(ms) < ON_TIME_MS) return 'Bem no tempo';
  return ms < 0 ? `Tende a adiantar ${-ms} ms` : `Tende a atrasar ${ms} ms`;
}

/** Where a note is in the score, and what it is. */
function noteLabel({ note }: Judgement, doc: EpartDocument): string {
  const beat = note.beat / doc.time.beatUnitQuarter;
  const part = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[beat % 1] ?? '';
  const asked = note.midis.length === 0 ? 'nota morta' : note.midis.map(pitchName).join(' + ');
  return `Compasso ${note.measureIndex + 1}, tempo ${Math.floor(beat) + 1}${part}: ${asked}`;
}

function mistakeLabel(mistake: Judgement, doc: EpartDocument): string {
  const { note, heard, verdict, delay, missing = [] } = mistake;
  const midi = heard?.midi;
  const what = {
    right: 'certa',
    early: `adiantada ${-toMs(delay ?? 0)} ms`,
    late: `atrasada ${toMs(delay ?? 0)} ms`,
    missed: 'não foi ouvida',
    partial: `faltou uma nota (${missing.map(pitchName).join(' + ')})`,
    wrong:
      midi !== null && midi !== undefined && note.midis.some((m) => (m - midi) % 12 === 0)
        ? 'soou em outra oitava'
        : `soou ${midi === null || midi === undefined ? 'outra nota' : pitchName(midi)}`,
  }[verdict ?? 'missed'];
  return `${noteLabel(mistake, doc)}, ${what}`;
}

/** Loudness and pitch of what is coming in, on a clock of its own so the page is not redrawn. */
const InputMeter: React.FC<{ read: Assessment['readInput'] }> = ({ read }) => {
  const [{ level, pitch }, setHeard] = useState(read);
  useEffect(() => {
    const timer = window.setInterval(() => setHeard(read()), 100);
    return () => window.clearInterval(timer);
  }, [read]);
  const share = Math.max(0, Math.min(1, (level + 60) / 60));
  return (
    <span className="input-meter" title="Som que está chegando">
      <span className="input-meter-bar" aria-hidden="true">
        <span style={{ width: `${share * 100}%` }} />
      </span>
      <span className="input-meter-note">
        {pitch === null ? '—' : pitchName(Math.round(pitch))}
      </span>
    </span>
  );
};

const Settings: React.FC<{ assessment: Assessment }> = ({ assessment }) => {
  const { settings, changeSettings, devices, isBusy, phase, delay } = assessment;
  const off = isBusy || phase === 'off' || phase === 'opening';
  return (
    <div className="settings-list">
      <label className="settings-stack">
        Entrada de áudio
        <select
          className="field"
          value={settings.deviceId ?? ''}
          disabled={off}
          onChange={(e) => assessment.open(e.target.value)}
        >
          {devices.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-row">
        <span>
          Atraso do som
          <small>{assessment.isCalibrated ? 'Medido com a saída de som atual' : 'Estimado, calibre para medir'}</small>
        </span>
        <span>
          <NumberField
            min={-100}
            max={450}
            whole
            value={toMs(delay)}
            disabled={off}
            onChange={(ms) => assessment.setDelay(ms / 1000)}
            aria-label="Atraso do som em milissegundos"
          />{' '}
          ms
        </span>
      </label>
      <button type="button" className="btn" disabled={off} onClick={assessment.calibrate}>
        <Icon name="metronome" />
        Calibrar o atraso
      </button>
      <label className="settings-stack">
        Tolerância de tempo
        <select
          className="field"
          value={settings.tolerance}
          disabled={isBusy}
          onChange={(e) => changeSettings({ tolerance: e.target.value as Tolerance })}
        >
          {TOLERANCES.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-stack">
        Sensibilidade
        <select
          className="field"
          value={settings.sensitivity}
          disabled={isBusy}
          onChange={(e) => changeSettings({ sensitivity: e.target.value as Sensitivity })}
        >
          {SENSITIVITIES.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-row">
        <span>
          Ouvir o baixo do app
          <small>Só com fones: pelo alto-falante, o app ouviria a si mesmo</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={settings.hearLead}
          disabled={isBusy}
          onChange={(e) => changeSettings({ hearLead: e.target.checked })}
        />
      </label>
    </div>
  );
};

/** How many notes of each kind, with the same colors and signs of the score. */
const Counts: React.FC<{ counts: TakeReport['counts']; extras: number }> = ({ counts, extras }) => (
  <ul className="verdict-counts">
    {(
      [
        ['right', counts.right, 'certa', 'certas'],
        ['early', counts.early, 'adiantada', 'adiantadas'],
        ['late', counts.late, 'atrasada', 'atrasadas'],
        ['wrong', counts.wrong, 'errada', 'erradas'],
        ['partial', counts.partial, 'incompleta', 'incompletas'],
        ['missed', counts.missed, 'faltando', 'faltando'],
        ['extra', extras, 'a mais', 'a mais'],
      ] as const
    )
      .filter(([kind, count]) => kind === 'right' || count > 0)
      .map(([kind, count, one, many]) => (
        <li key={kind} data-verdict={kind}>
          {plural(count, one, many)}
        </li>
      ))}
  </ul>
);

/** The same for the take under way, drawn apart from the rest because it is judged all the time. */
const LiveCounts: React.FC<{ live: Assessment['live'] }> = ({ live }) => {
  const alignment = useLiveValue(live);
  if (!alignment) return null;
  return <Counts counts={countVerdicts(alignment.judgements)} extras={alignment.extras.length} />;
};

const Report: React.FC<{
  document: EpartDocument;
  report: TakeReport;
  assessment: Assessment;
  onGoToMeasure: (index: number) => void;
}> = ({ document: doc, report, assessment, onGoToMeasure }) => {
  const weak = weakMeasures(report);
  const equipment = likelyEquipmentDelay(report);
  const { mistakes, struck, bias } = report;
  const { isDiscarded, toggleDiscarded } = assessment;
  return (
    <>
      <div className="review-row">
        <p className="review-title">
          <strong
            className="assessment-score is-counted"
            style={{ '--counted': parseInt(formatPrecision(report.precision), 10) } as React.CSSProperties}
          >
            {formatPrecision(report.precision)}
          </strong>
          <span>
            {report.counts.right} de {plural(report.notes, 'nota certa', 'notas certas')}
            {bias !== null && ` · ${tendency(bias)}`}
          </span>
        </p>
        <Counts counts={report.counts} extras={report.extras} />
        <button
          type="button"
          className="btn btn-quiet"
          onClick={toggleDiscarded}
          title={
            isDiscarded
              ? 'Voltar a contar este resultado na página Progresso'
              : 'Tirar este resultado da página Progresso'
          }
        >
          {isDiscarded ? 'Fora do progresso · Desfazer' : 'Descartar'}
        </button>
      </div>
      {equipment !== null && (
        <div className="review-row assessment-hint">
          <p>
            Quase todas as notas saíram {Math.abs(toMs(equipment))} ms{' '}
            {equipment > 0 ? 'depois' : 'antes'} do tempo, sempre igual. Isso costuma ser atraso do
            aparelho, não seu.
          </p>
          <button type="button" className="btn" onClick={assessment.discountBias}>
            Descontar e corrigir a nota
          </button>
        </div>
      )}
      {weak.length > 0 && (
        <div className="review-row">
          <span>Mais fracos:</span>
          {weak.slice(0, MAX_WEAK).map((measure) => (
            <button
              key={measure.measureIndex}
              type="button"
              className="btn"
              onClick={() => onGoToMeasure(measure.measureIndex)}
            >
              Compasso {measure.measureIndex + 1}
              <span className="btn-summary">{plural(errorsIn(measure), 'erro', 'erros')}</span>
            </button>
          ))}
        </div>
      )}
      {mistakes.length > 0 && (
        <details className="chart-table">
          <summary>Ver nota por nota</summary>
          <ul className="mistake-list">
            {mistakes.slice(0, MAX_MISTAKES).map((mistake) => (
              <li key={mistake.note.index}>{mistakeLabel(mistake, doc)}</li>
            ))}
            {mistakes.length > MAX_MISTAKES && <li>E mais {mistakes.length - MAX_MISTAKES}.</li>}
          </ul>
        </details>
      )}
      {struck.length > 0 && (
        <details className="chart-table">
          <summary>
            {plural(struck.length, 'nota tocada', 'notas tocadas')} em vez de{' '}
            {struck.length === 1 ? 'ligada' : 'ligadas'} (não muda a precisão)
          </summary>
          <ul className="mistake-list">
            {struck.slice(0, MAX_MISTAKES).map((judgement) => (
              <li key={judgement.note.index}>{noteLabel(judgement, doc)}</li>
            ))}
            {struck.length > MAX_MISTAKES && <li>E mais {struck.length - MAX_MISTAKES}.</li>}
          </ul>
        </details>
      )}
    </>
  );
};

const TrainingProgress: React.FC<{ training: TrainingStatus; isWaiting: boolean }> = ({
  training,
  isWaiting,
}) => {
  const { segments, current, bpm, targetBpm, last, finished, paused } = training;
  const segment = segments[Math.min(current, segments.length - 1)];
  const outcome = last && `${formatPrecision(last.precision)} · ${STEP_MESSAGES[last.step]}`;
  return (
    <p className="review-title" aria-live="polite">
      <strong>
        {finished
          ? 'Treino concluído'
          : `Treino ${current + 1} de ${segments.length}: ${rangeLabel(segment)} a ${bpm} BPM`}
      </strong>
      <small>
        {finished
          ? 'Avalie de novo para ver a diferença na música inteira.'
          : paused
            ? 'Treino parado no meio do trecho'
            : isWaiting && outcome
              ? outcome
              : `Alvo: ${targetBpm} BPM${outcome ? ` · Última volta: ${outcome}` : ''}`}
      </small>
    </p>
  );
};

/** Listens to the player, tells what went right and helps with what did not. */
export const AssessmentPanel: React.FC<AssessmentPanelProps> = ({
  document: doc,
  assessment,
  range,
  onGoToMeasure,
  onClose,
}) => {
  const { phase, error, report, training, calibration, isBusy } = assessment;
  const { isCalibrated, outputChanged } = assessment;
  const asksToCalibrate =
    phase === 'ready' &&
    !isCalibrated &&
    !training &&
    calibration === undefined &&
    (outputChanged || !report);
  const isOpen = phase !== 'off' && phase !== 'opening';
  const isTaking = phase === 'playing' || phase === 'judging';
  const hasUnchecked = useMemo(() => hasFullChords(doc), [doc]);

  // The tips are on their own until the first take, and then wait for the "?"
  const [hasTaken, changeHasTaken] = useStored('epart-assessment-tips-v1', false);
  useEffect(() => {
    if (isTaking && !hasTaken) changeHasTaken(() => true);
  }, [isTaking, hasTaken, changeHasTaken]);
  const [tipsOpen, setTipsOpen] = useState<boolean | null>(null);
  const isBefore = phase === 'ready' && !report && !training;
  const showsTips = isBefore && (tipsOpen ?? !hasTaken);

  const title = {
    off: 'Entrada de áudio desligada',
    opening: 'Abrindo a entrada de áudio…',
    ready: report ? 'Resultado' : 'Pronto para ouvir você',
    calibrating: 'Toque uma nota junto com cada clique',
    playing: `Ouvindo: ${rangeLabel(range)}`,
    judging: 'Conferindo as últimas notas…',
  }[phase];
  const hint = {
    off: 'Ligue o baixo na interface de áudio, ou use um microfone perto do amplificador.',
    opening: 'Se o navegador perguntar, permita o uso do microfone.',
    ready: report
      ? null
      : rangeLabel(range),
    calibrating: 'Os quatro primeiros cliques só dão o andamento. Se usar microfone, também serve encostá-lo no fone.',
    playing: 'Toque com o clique. Pausar encerra a avaliação.',
    judging: null,
  }[phase];

  return (
    <section className="panel-card review-panel" aria-label="Avaliação">
      <div className="review-row">
        {training ? (
          <TrainingProgress training={training} isWaiting={!isTaking} />
        ) : (
          <p className="review-title">
            <strong>{title}</strong>
            {hint && <small>{hint}</small>}
          </p>
        )}
        {isOpen && <InputMeter read={assessment.readInput} />}

        {!isOpen && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={phase === 'opening'}
            onClick={() => assessment.open()}
          >
            <Icon name="microphone" />
            Ligar entrada
          </button>
        )}
        {isOpen && !isBusy && (!training || training.finished) && (
          <button type="button" className="btn btn-primary" onClick={assessment.start}>
            <Icon name="microphone" />
            {report || training ? 'Avaliar de novo' : 'Começar avaliação'}
          </button>
        )}
        {report && !isBusy && weakMeasures(report).length > 0 && (
          <button type="button" className="btn" onClick={assessment.startTraining}>
            <Icon name="loop" />
            Treinar o que errei
          </button>
        )}
        {training?.paused && phase === 'ready' && (
          <button type="button" className="btn btn-primary" onClick={assessment.resumeTraining}>
            <Icon name="play" />
            Continuar treino
          </button>
        )}
        {training ? (
          <button type="button" className="btn" onClick={assessment.endTraining}>
            {training.finished ? 'Fechar treino' : 'Encerrar treino'}
          </button>
        ) : (
          (phase === 'playing' || phase === 'calibrating') && (
            <button type="button" className="btn" onClick={assessment.stop}>
              <Icon name="stop" />
              Parar
            </button>
          )
        )}
        {isBefore && (
          <button
            type="button"
            className={`btn btn-icon${showsTips ? ' is-open' : ''}`}
            title="Dicas para avaliar"
            aria-expanded={showsTips}
            onClick={() => setTipsOpen(!showsTips)}
          >
            <Icon name="help" />
          </button>
        )}
        <Popover
          label="Ajustes da avaliação"
          title="Entrada, atraso e tolerância"
          buttonClassName="btn btn-icon"
          trigger={<Icon name="settings" />}
        >
          <Settings assessment={assessment} />
        </Popover>
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          title="Fechar avaliação"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>

      {isTaking && <LiveCounts live={assessment.live} />}

      {showsTips && (
        <ul className="assessment-hint assessment-tips">
          <li>
            A música toca uma vez, com contagem. Selecione compassos na partitura para avaliar só um
            trecho.
          </li>
          <li>
            O app não devolve o som do seu baixo: ouça pelo monitor direto da interface ou pelo
            amplificador. Use fones, para o microfone não captar o clique e a bateria.
          </li>
          {hasUnchecked && (
            <li>Nos acordes de três notas ou mais, só a nota mais grave é conferida.</li>
          )}
        </ul>
      )}
      {asksToCalibrate && (
        <div className="review-row assessment-hint">
          <p>
            {outputChanged
              ? 'A saída de som mudou, e o atraso muda com ela. Calibre de novo antes de avaliar.'
              : 'O atraso do som ainda é uma estimativa. Calibre uma vez para o app não confundir a demora do aparelho com a sua.'}
          </p>
          <button type="button" className="btn" onClick={assessment.calibrate}>
            <Icon name="metronome" />
            Calibrar
          </button>
        </div>
      )}
      {calibration && (
        <p className="assessment-hint" role="status">
          Atraso medido: {toMs(calibration.delay)} ms. Já vale para as próximas avaliações.
        </p>
      )}
      {calibration === null && (
        <div className="inline-error" role="alert">
          Não deu para medir: as notas não acompanharam os cliques. Confira se o som está chegando e
          tente de novo.
        </div>
      )}
      {report && !isBusy && (
        <Report
          document={doc}
          report={report}
          assessment={assessment}
          onGoToMeasure={onGoToMeasure}
        />
      )}
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
};
