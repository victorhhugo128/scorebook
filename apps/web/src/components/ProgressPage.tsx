import React, { useMemo, useState } from 'react';
import { useEarData } from '../hooks/useEar';
import { useStored } from '../hooks/useStored';
import { studyTitle } from '../library';
import { discardTake, type PracticeData, type PracticeTake } from '../practice-data';
import { practiceStore } from '../practice-store';
import {
  formatLastPracticed,
  formatPracticeTime,
  formatPrecision,
  idleStudies,
  practicedDays,
  practiceStreak,
  practiceTimeline,
  precisionHistory,
  sortByRecent,
  takesPrecision,
  tempoHistory,
  timeAxisTicks,
  type PrecisionPoint,
  type ProgressLog,
  type TempoPoint,
  type TimelineSlot,
  type TimelineUnit,
} from '../progress';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { Icon } from './Icon';

export interface ProgressPageProps {
  studies: StudyEntry[];
  sessions: PracticeData['sessions'];
  takes: PracticeData['takes'];
  progress: ProgressLog;
}

/** How far back each view goes, and how many slots apart its dates are written. */
const TIMELINES: Record<TimelineUnit, { label: string; count: number; labelEvery: number }> = {
  day: { label: 'Últimos 30 dias', count: 30, labelEvery: 7 },
  week: { label: 'Últimas 12 semanas', count: 12, labelEvery: 3 },
};

const MAX_IDLE = 6;
const MAX_TAKES = 20;

const shortDate = (time: number) =>
  new Date(time).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

const fullDate = (time: number) => new Date(time).toLocaleDateString('pt-BR');

const timeOrNone = (seconds: number) => (seconds > 0 ? formatPracticeTime(seconds) : 'Sem prática');

function slotName(slot: TimelineSlot, unit: TimelineUnit): string {
  if (unit === 'week') return `Semana de ${shortDate(slot.start)}`;
  const weekday = new Date(slot.start).toLocaleDateString('pt-BR', { weekday: 'short' });
  return `${weekday} ${shortDate(slot.start)}`;
}

/** Left and right arrows, Home and End walk through the points of a chart. */
function stepOnKey(
  e: React.KeyboardEvent,
  count: number,
  current: number | null,
  select: (index: number) => void,
): void {
  const last = count - 1;
  const from = current ?? last;
  const target = {
    ArrowLeft: Math.max(0, from - 1),
    ArrowRight: Math.min(last, from + 1),
    Home: 0,
    End: last,
  }[e.key];
  if (target === undefined) return;
  e.preventDefault();
  select(target);
}

/** Sits over a point without ever leaving the chart, whichever side the point is on. */
const ChartTooltip: React.FC<{ percent: number; value: string; label: string }> = ({
  percent,
  value,
  label,
}) => (
  <div
    className="chart-tooltip"
    role="status"
    style={{ left: `${percent}%`, transform: `translateX(-${percent}%)` }}
  >
    <strong>{value}</strong> {label}
  </div>
);

const TimeChart: React.FC<{ slots: TimelineSlot[]; unit: TimelineUnit }> = ({ slots, unit }) => {
  const [active, setActive] = useState<number | null>(null);
  const ticks = timeAxisTicks(Math.max(...slots.map((s) => s.seconds)));
  const top = ticks[ticks.length - 1];
  const { label, labelEvery } = TIMELINES[unit];
  const activeSlot = active === null ? undefined : slots[active];

  return (
    <div className="time-chart">
      <div className="time-chart-axis" aria-hidden="true">
        {ticks.map((tick) => (
          <span key={tick} style={{ bottom: `${(tick / top) * 100}%` }}>
            {tick === 0 ? '0' : formatPracticeTime(tick)}
          </span>
        ))}
      </div>
      <div
        className="time-chart-plot"
        role="group"
        aria-label={`Tempo de prática, ${label.toLowerCase()}. Use as setas para ler cada valor.`}
        tabIndex={0}
        onFocus={() => setActive((i) => i ?? slots.length - 1)}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
        onKeyDown={(e) => stepOnKey(e, slots.length, active, setActive)}
      >
        {ticks.map((tick) => (
          <span
            key={tick}
            className="time-chart-grid"
            style={{ bottom: `${(tick / top) * 100}%` }}
          />
        ))}
        {slots.map((slot, i) => (
          <div
            key={slot.start}
            className={`time-chart-slot${i === active ? ' is-active' : ''}`}
            onPointerEnter={() => setActive(i)}
          >
            {slot.seconds > 0 && (
              <span className="time-chart-bar" style={{ height: `${(slot.seconds / top) * 100}%` }} />
            )}
            {(slots.length - 1 - i) % labelEvery === 0 && (
              <span className="time-chart-date" aria-hidden="true">
                {shortDate(slot.start)}
              </span>
            )}
          </div>
        ))}
        {active !== null && activeSlot && (
          <ChartTooltip
            percent={((active + 0.5) / slots.length) * 100}
            value={timeOrNone(activeSlot.seconds)}
            label={slotName(activeSlot, unit)}
          />
        )}
      </div>
    </div>
  );
};

interface TrendPoint {
  /** Midnight of the day. */
  day: number;
  value: number;
}

interface TrendProps {
  points: TrendPoint[];
  title: string;
  /** What the value is, as in "BPM por dia". */
  measure: string;
  format: (value: number) => string;
}

/** One study's values over the days; it only makes sense from the second day on. */
const TrendChart: React.FC<TrendProps> = ({ points, title, measure, format }) => {
  const [active, setActive] = useState<number | null>(null);
  const first = points[0];
  const last = points[points.length - 1];
  const values = points.map((p) => p.value);
  const low = Math.min(...values);
  const range = Math.max(...values) - low;
  const spots = points.map((p) => ({
    x: ((p.day - first.day) / (last.day - first.day)) * 100,
    // A value that never changed runs through the middle
    y: range === 0 ? 50 : (1 - (p.value - low) / range) * 100,
  }));
  const shown = active ?? points.length - 1;

  const selectNearest = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * 100;
    const distances = spots.map((spot) => Math.abs(spot.x - x));
    setActive(distances.indexOf(Math.min(...distances)));
  };

  return (
    <div
      className="tempo-chart"
      role="group"
      aria-label={`${measure} por dia em ${title}. Use as setas para ler cada valor.`}
      tabIndex={0}
      onFocus={() => setActive((i) => i ?? points.length - 1)}
      onBlur={() => setActive(null)}
      onPointerMove={selectNearest}
      onPointerLeave={() => setActive(null)}
      onKeyDown={(e) => stepOnKey(e, points.length, active, setActive)}
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polyline points={spots.map(({ x, y }) => `${x},${y}`).join(' ')} />
      </svg>
      {active !== null && (
        <span className="tempo-chart-crosshair" style={{ left: `${spots[shown].x}%` }} />
      )}
      <span
        className="tempo-chart-dot"
        style={{ left: `${spots[shown].x}%`, top: `${spots[shown].y}%` }}
      />
      {active !== null && (
        <ChartTooltip
          percent={spots[shown].x}
          value={format(points[shown].value)}
          label={fullDate(points[shown].day)}
        />
      )}
    </div>
  );
};

const DataTable: React.FC<{ columns: [string, string]; rows: Array<[string, string]> }> = ({
  columns,
  rows,
}) => (
  <details className="chart-table">
    <summary>Ver em tabela</summary>
    <table>
      <thead>
        <tr>
          {columns.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, value]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </details>
);

/** The chart and its table, or why there is none yet. */
const Trend: React.FC<TrendProps> = (props) =>
  props.points.length > 1 ? (
    <>
      <TrendChart {...props} />
      <DataTable
        columns={['Dia', props.measure]}
        rows={props.points.map((p) => [fullDate(p.day), props.format(p.value)])}
      />
    </>
  ) : (
    <small>O gráfico aparece quando houver outro dia para comparar.</small>
  );

type TakeEntry = [id: string, take: PracticeTake];

/** Each assessment of a study, so one that went wrong can be left out. */
const TakeList: React.FC<{ takes: TakeEntry[] }> = ({ takes }) => (
  <details className="chart-table">
    <summary>Ver avaliações</summary>
    <ul className="take-list">
      {takes.slice(0, MAX_TAKES).map(([id, take]) => (
        <li key={id}>
          <span className={take.discarded ? 'is-discarded' : undefined}>
            {new Date(take.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
            {' · '}
            {take.from === take.to
              ? `compasso ${take.from + 1}`
              : `compassos ${take.from + 1} a ${take.to + 1}`}
            {' · '}
            {formatPrecision(take.notes > 0 ? take.right / take.notes : 0)}
          </span>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => practiceStore().change((data) => discardTake(data, id, !take.discarded))}
          >
            {take.discarded ? 'Voltar a contar' : 'Descartar'}
          </button>
        </li>
      ))}
    </ul>
  </details>
);

const PrecisionCard: React.FC<{
  entry: StudyEntry;
  points: PrecisionPoint[];
  takes: TakeEntry[];
}> = ({ entry, points, takes }) => {
  const last = points.at(-1);
  return (
    <article className="panel-card tempo-card">
      <a className="study-card-title" href={routeHref({ page: 'practice', studyId: entry.id })}>
        {studyTitle(entry)}
      </a>
      {last ? (
        <>
          <p>
            <strong className="tempo-card-best">{formatPrecision(last.precision)}</strong>{' '}
            <small>
              em {fullDate(last.day)}
              {points.length > 1 && `, ${formatPrecision(points[0].precision)} no começo`}
            </small>
          </p>
          <Trend
            points={points.map(({ day, precision }) => ({ day, value: precision }))}
            title={studyTitle(entry)}
            measure="Notas certas"
            format={formatPrecision}
          />
        </>
      ) : (
        <small>Todas as avaliações deste estudo foram descartadas.</small>
      )}
      <TakeList takes={takes} />
    </article>
  );
};

const TempoCard: React.FC<{ entry: StudyEntry; points: TempoPoint[] }> = ({ entry, points }) => {
  const title = studyTitle(entry);
  const best = Math.max(...points.map((p) => p.bpm));
  const [first] = points;
  return (
    <article className="panel-card tempo-card">
      <a className="study-card-title" href={routeHref({ page: 'practice', studyId: entry.id })}>
        {title}
      </a>
      <p>
        <strong className="tempo-card-best">{best} BPM</strong>{' '}
        <small>
          {best > first.bpm && `+${best - first.bpm} `}
          {points.length > 1 ? 'desde' : 'em'} {fullDate(first.day)}
        </small>
      </p>
      <Trend
        points={points.map(({ day, bpm }) => ({ day, value: bpm }))}
        title={title}
        measure="Maior BPM"
        format={(bpm) => `${bpm} BPM`}
      />
    </article>
  );
};

const Stat: React.FC<{ label: string; value: string; note: string }> = ({ label, value, note }) => (
  <div className="panel-card stat-tile">
    <span className="study-card-meta">{label}</span>
    <strong className="stat-tile-value">{value}</strong>
    <small>{note}</small>
  </div>
);

export const ProgressPage: React.FC<ProgressPageProps> = ({
  studies,
  sessions,
  takes,
  progress,
}) => {
  const [unit, changeUnit] = useStored<TimelineUnit>('epart-progress-unit-v1', 'day');
  const { rounds } = useEarData();
  const now = Date.now();

  const history = useMemo(() => tempoHistory(sessions), [sessions]);
  const withTempo = useMemo(
    () => sortByRecent(studies, progress).filter((entry) => history[entry.id]),
    [studies, progress, history],
  );
  const precisions = useMemo(() => precisionHistory(takes), [takes]);
  const takesOf = useMemo(() => {
    const byStudy: Record<string, TakeEntry[]> = {};
    for (const entry of Object.entries(takes).sort(([, a], [, b]) => b.at - a.at)) {
      (byStudy[entry[1].studyId] ??= []).push(entry);
    }
    return byStudy;
  }, [takes]);
  const assessed = sortByRecent(studies, progress).filter((entry) => takesOf[entry.id]);
  const all = Object.values(sessions);

  if (all.length === 0 && Object.keys(rounds).length === 0) {
    return (
      <main className="library-page">
        <h1 className="page-title">Progresso</h1>
        <p className="empty-note">
          Nada por aqui ainda. O tempo e o BPM são registrados sozinhos enquanto um estudo toca.
        </p>
        <a className="btn btn-primary progress-start" href={routeHref({ page: 'library' })}>
          Escolher um estudo
        </a>
      </main>
    );
  }

  const [lastWeek, thisWeek] = practiceTimeline(sessions, 'week', 2, now);
  const practiced = practicedDays(sessions, rounds, now);
  const streak = practiceStreak(practiced);
  const total = all.reduce((sum, s) => sum + s.seconds, 0);
  const practicedCount = new Set(all.map((s) => s.studyId)).size;
  const precisionIn = ({ start, end }: TimelineSlot) =>
    takesPrecision(Object.values(takes).filter(({ at }) => at >= start && at < end));
  const [lastPrecision, thisPrecision] = [precisionIn(lastWeek), precisionIn(thisWeek)];
  const slots = practiceTimeline(sessions, unit, TIMELINES[unit].count, now);
  const idle = idleStudies(studies, progress, now).slice(0, MAX_IDLE);

  return (
    <main className="library-page">
      <h1 className="page-title">Progresso</h1>

      <div className="stat-grid">
        <Stat
          label="No instrumento esta semana"
          value={timeOrNone(thisWeek.seconds)}
          note={`Semana passada: ${timeOrNone(lastWeek.seconds).toLowerCase()}`}
        />
        <Stat
          label="Dias seguidos"
          value={String(streak)}
          note={
            practiced.has(0)
              ? 'Hoje já conta'
              : streak > 0
                ? 'Pratique hoje para manter'
                : 'Pratique hoje para começar'
          }
        />
        <Stat
          label="Tempo total no instrumento"
          value={timeOrNone(total)}
          note={`Em ${practicedCount} ${practicedCount === 1 ? 'estudo' : 'estudos'}`}
        />
        <Stat
          label="Notas certas na semana"
          value={thisPrecision === null ? 'Sem avaliação' : formatPrecision(thisPrecision)}
          note={
            lastPrecision === null
              ? 'Use Avaliar em um estudo de baixo'
              : `Semana passada: ${formatPrecision(lastPrecision)}`
          }
        />
      </div>

      <section className="panel-card" aria-labelledby="progress-time">
        <div className="panel-card-header">
          <h2 id="progress-time" className="side-panel-title">
            Tempo de prática
          </h2>
          <div className="segmented-control" role="group" aria-label="Período">
            {(Object.keys(TIMELINES) as TimelineUnit[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={unit === key}
                className={`segmented-btn${unit === key ? ' active' : ''}`}
                onClick={() => changeUnit(() => key)}
              >
                {TIMELINES[key].label}
              </button>
            ))}
          </div>
        </div>
        <div className="progress-card-body">
          <TimeChart key={unit} slots={slots} unit={unit} />
          {all.some((s) => s.imported) && (
            <small>
              O tempo de antes do registro por sessão entra só no total, porque não tem data.
            </small>
          )}
          <DataTable
            columns={[unit === 'day' ? 'Dia' : 'Semana', 'Tempo']}
            rows={[...slots].reverse().map((s) => [slotName(s, unit), timeOrNone(s.seconds)])}
          />
        </div>
      </section>

      {idle.length > 0 && (
        <section className="progress-section" aria-labelledby="progress-idle">
          <h2 id="progress-idle" className="side-panel-title">
            Parados há mais tempo
          </h2>
          <ul className="panel-card idle-list">
            {idle.map((entry) => (
              <li key={entry.id}>
                <span className="continue-card-text">
                  <span className="study-card-title">{studyTitle(entry)}</span>
                  <span className="study-card-meta">
                    Praticado {formatLastPracticed(progress[entry.id].lastAt, now)}
                  </span>
                </span>
                <a
                  className="btn"
                  href={routeHref({ page: 'practice', studyId: entry.id })}
                  aria-label={`Retomar ${studyTitle(entry)}`}
                >
                  <Icon name="play" />
                  Retomar
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {assessed.length > 0 && (
        <section className="progress-section" aria-labelledby="progress-precision">
          <div>
            <h2 id="progress-precision" className="side-panel-title">
              Precisão por estudo
            </h2>
            <small>Quantas notas saíram certas, na altura e no tempo, nas avaliações de cada dia.</small>
          </div>
          <div className="library-grid">
            {assessed.map((entry) => (
              <PrecisionCard
                key={entry.id}
                entry={entry}
                points={precisions[entry.id] ?? []}
                takes={takesOf[entry.id]}
              />
            ))}
          </div>
        </section>
      )}

      {withTempo.length > 0 && (
        <section className="progress-section" aria-labelledby="progress-tempo">
          <div>
            <h2 id="progress-tempo" className="side-panel-title">
              BPM por estudo
            </h2>
            <small>O maior BPM que você manteve por 4 compassos seguidos em cada dia.</small>
          </div>
          <div className="library-grid">
            {withTempo.map((entry) => (
              <TempoCard key={entry.id} entry={entry} points={history[entry.id]} />
            ))}
          </div>
        </section>
      )}
    </main>
  );
};
