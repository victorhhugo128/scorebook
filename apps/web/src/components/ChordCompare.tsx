import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  capitalizeChords,
  chordChange,
  describeVoicing,
  isChordSymbol,
  suggestSubstitutes,
  voiceInPosition,
  type ChordPosition,
  type ChordSegment,
  type EpartDocument,
  type SubstituteGroup,
} from '@epart/core';
import type { LabComparison, LabSwap } from '../live-lab';
import { bassLabel, changeText, POSITION_LABELS, positionLabel, voicingNotes } from '../voicing-text';
import { Icon } from './Icon';

export interface ChordCompareProps {
  /** The progression as it is, and with the chord changed once one is picked. */
  original: EpartDocument;
  compared: EpartDocument | null;
  comparison: LabComparison;
  /** The guide bass can be heard. */
  bassPlays: boolean;
  onChange: (patch: Partial<Omit<LabComparison, 'place'>>) => void;
  /** Only the chord and its neighbours are repeated; undefined when there is nothing else. */
  onlyPassage: boolean | undefined;
  onOnlyPassageChange: (only: boolean) => void;
  onKeep: () => void;
  onClose: () => void;
}

/** What to compare with: another chord, by where it comes from, or the same one in another position. */
type CompareGroup = SubstituteGroup | 'position';

const GROUPS: ReadonlyArray<[CompareGroup, string]> = [
  ['diatonic', 'Do tom'],
  ['borrowed', 'Emprestados'],
  ['dominant', 'Dominantes'],
  ['color', 'Outra cor'],
  ['bass', 'Outro baixo'],
  ['position', 'Outra posição'],
];

const isSameSwap = (a: LabSwap | null, b: LabSwap) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The positions a chord has, but for the one it is already played in. */
function otherPositions(chord: ChordSegment): ChordPosition[] {
  const now = describeVoicing(chord.symbol, chord.voicing)?.position;
  return (Object.keys(POSITION_LABELS) as ChordPosition[]).filter(
    (position) =>
      position !== now &&
      describeVoicing(chord.symbol, voiceInPosition(chord.symbol, position))?.position === position,
  );
}

/** Hears a chord of the progression against another, or against itself in another position. */
export const ChordCompare: React.FC<ChordCompareProps> = ({
  original,
  compared,
  comparison,
  bassPlays,
  onChange,
  onlyPassage,
  onOnlyPassageChange,
  onKeep,
  onClose,
}) => {
  const { place, swap, heard, alternates } = comparison;
  const [chosenGroup, setGroup] = useState<CompareGroup>('diatonic');
  const [written, setWritten] = useState('');
  const [isWrong, setWrong] = useState(false);
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  const chordIn = (doc: EpartDocument | null) => doc?.measures[place.measure]?.chords[place.chord];
  const chord = chordIn(original);
  const other = chordIn(compared);
  const hasComping = original.backing.comp !== 'none';
  const suggestions = useMemo(
    () => (chord ? suggestSubstitutes(chord.symbol, original.key) : []),
    [chord, original.key],
  );
  if (!chord) return null;

  const choose = (next: LabSwap) =>
    onChange({ swap: next, ...(swap ? {} : { heard: 'a' as const }) });

  const chip = (next: LabSwap, name: string, detail?: string) => (
    <button
      key={name}
      type="button"
      className={`compare-chip${isSameSwap(swap, next) ? ' active' : ''}`}
      aria-pressed={isSameSwap(swap, next)}
      onClick={() => choose(next)}
    >
      {name}
      {detail && <small>{detail}</small>}
    </button>
  );

  const groups = GROUPS.filter(([group]) =>
    group === 'position' ? hasComping : suggestions.some((s) => s.group === group),
  );
  // The comping may be turned off while its positions are on screen
  const [openGroup, openLabel] = groups.find(([group]) => group === chosenGroup) ?? groups[0] ?? [];

  const version = (name: 'a' | 'b', { symbol, harmonicFunction, voicing }: ChordSegment) => (
    <button
      type="button"
      className={`compare-version${heard === name ? ' active' : ''}`}
      aria-pressed={heard === name}
      title="Ouvir só esta versão"
      onClick={() => onChange({ heard: name, alternates: false })}
    >
      <span className="compare-letter">{name.toUpperCase()}</span>
      <strong>{symbol}</strong>
      {harmonicFunction && <span>{harmonicFunction.roman}</span>}
      {hasComping && (
        <small>
          {positionLabel({ symbol, voicing })} · {voicingNotes({ voicing })}
        </small>
      )}
    </button>
  );

  return (
    <section ref={ref} className="panel-card compare-panel" aria-label="Comparar acordes">
      <header className="compare-header">
        <h2>
          Comparar {chord.symbol}, compasso {place.measure + 1}
        </h2>
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          title="Fechar a comparação e voltar à versão A"
          aria-label="Fechar a comparação"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>

      {other && swap && (
        <>
          <div className="compare-versions" role="group" aria-label="Versão que toca">
            {version('a', chord)}
            {version('b', other)}
          </div>
          <p className="compare-change">{changeText(chordChange(chord, other), hasComping)}</p>
          <div className="compare-controls">
            <label className="settings-inline">
              <input
                type="checkbox"
                role="switch"
                checked={alternates}
                onChange={(e) => onChange({ alternates: e.target.checked })}
              />
              Alternar a cada volta
            </label>
            {onlyPassage !== undefined && (
              <label className="settings-inline">
                <input
                  type="checkbox"
                  role="switch"
                  checked={onlyPassage}
                  onChange={(e) => onOnlyPassageChange(e.target.checked)}
                />
                Só a passagem
              </label>
            )}
            {swap.type === 'chord' && (
              <button
                type="button"
                className="btn"
                title="Trocar o acorde na progressão"
                onClick={onKeep}
              >
                Ficar com {other.symbol}
              </button>
            )}
          </div>
          {swap.type === 'position' && bassPlays && (
            <p className="settings-note">
              Com o baixo-guia tocando, o conjunto soa na posição da nota do baixo. Silencie-o com M
              para ouvir a inversão.
            </p>
          )}
        </>
      )}

      <div className="compare-groups">
        <div className="segmented-control" role="group" aria-label="Comparar com">
          {groups.map(([group, label]) => (
            <button
              key={group}
              type="button"
              aria-pressed={group === openGroup}
              className={`segmented-btn${group === openGroup ? ' active' : ''}`}
              onClick={() => setGroup(group)}
            >
              {label}
            </button>
          ))}
        </div>
        {openGroup && (
          <div className="compare-group" role="group" aria-label={openLabel}>
            {openGroup === 'position'
              ? otherPositions(chord).map((position) =>
                  chip({ type: 'position', position }, POSITION_LABELS[position]),
                )
              : suggestions
                  .filter((s) => s.group === openGroup)
                  .map(({ symbol, roman, bass }) =>
                    chip({ type: 'chord', symbol }, symbol, bass ? bassLabel(bass) : roman),
                  )}
          </div>
        )}
        <form
          className="compare-group"
          onSubmit={(e) => {
            e.preventDefault();
            const symbol = capitalizeChords(written.trim());
            setWrong(!isChordSymbol(symbol));
            if (isChordSymbol(symbol)) choose({ type: 'chord', symbol });
          }}
        >
          <label className="builder-label" htmlFor="compare-chord">
            Outra cifra
          </label>
          <input
            id="compare-chord"
            className="field"
            value={written}
            placeholder="Am7"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setWritten(e.target.value);
              setWrong(false);
            }}
          />
          <button type="submit" className="btn" disabled={!written.trim()}>
            Comparar
          </button>
        </form>
      </div>
      {isWrong && (
        <div className="inline-error" role="alert">
          Cifra não reconhecida: {written.trim()}
        </div>
      )}
    </section>
  );
};
