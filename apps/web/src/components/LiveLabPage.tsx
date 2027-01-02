import React, { useEffect, useMemo } from 'react';
import type { Display } from '../hooks/useDisplay';
import type { UseLiveLabReturn } from '../hooks/useLiveLab';
import type { UsePlaybackReturn } from '../hooks/usePlayback';
import { usePlayerShortcuts } from '../hooks/usePlayerShortcuts';
import { useScoreMenu } from '../hooks/useScoreMenu';
import {
  buildLabDocument,
  changeComparison,
  closeComparison,
  isAboutToChange,
  keepSwap,
  openComparison,
  passageAround,
} from '../live-lab';
import { measureActions } from '../measure-actions';
import type { StudyResult } from '../studies-api';
import { ChordCompare } from './ChordCompare';
import { DisplayMenu } from './DisplayMenu';
import { LiveLab } from './LiveLab';
import { ScoreMenu } from './ScoreMenu';
import { StudyViews } from './StudyViews';

export interface LiveLabPageProps {
  lab: UseLiveLabReturn;
  playback: UsePlaybackReturn;
  display: Display;
  /**
   * Saves a study under a name, which may have to change if it is taken: the text is written for
   * the final one. Undefined when there is no local server to write files.
   */
  onSave?: (name: string, write: (title: string) => string) => Promise<StudyResult>;
}

/** Page of the Toque Livre: the controls of the progression around the instrument and the score. */
export const LiveLabPage: React.FC<LiveLabPageProps> = ({ lab, playback, display, onSave }) => {
  const { state, document, original, compared, leave, change } = lab;
  useEffect(() => leave, [leave]);
  const { current, sound, comparison } = state;
  const { bpm, countIn, fillsEnabled } = playback;
  const measures = measureActions(document, playback, false);
  const menu = useScoreMenu(document, null, 'live-lab');

  const last = document ? document.measures.length - 1 : 0;
  const passage = comparison && passageAround(comparison.place.measure, last + 1);
  const { repeated } = measures;

  // How it is when they run, not when the page was drawn
  const isPlayingNow = () => playback.store.get().status === 'playing';
  const generate = () => lab.generate(isPlayingNow());
  usePlayerShortcuts({ playback, generate });

  // What is playing right now, including the live tempo, ready to be saved
  const write = (title: string) =>
    buildLabDocument(
      { ...current, title },
      { ...sound, tempo: bpm },
      { countIn, fills: fillsEnabled },
    ).yaml;
  const yaml = useMemo(
    () => write(current.title),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current, sound, bpm, countIn, fillsEnabled],
  );

  return (
    <>
      <LiveLab
        state={state}
        onChange={lab.change}
        isPlaying={playback.status === 'playing'}
        onGenerate={generate}
        onEnterNow={() => lab.enterQueued(isPlayingNow())}
        onTempoChange={playback.setBpm}
        guideBassMode={playback.guideBassMode}
        onGuideBassChange={playback.setGuideBassMode}
        fillsEnabled={fillsEnabled}
        onFillsChange={playback.setFillsEnabled}
        yaml={yaml}
        view={document && <DisplayMenu document={document} display={display} />}
        onSave={onSave && ((name) => onSave(name, write))}
      >
        {document && (
          <StudyViews
            document={document}
            playback={playback}
            measures={measures}
            display={display}
            onMenu={menu.open}
            showPositions={document.backing.comp !== 'none'}
            chartHint="Botão direito em um compasso para comparar um acorde"
          >
            {comparison && passage && original && (
              <ChordCompare
                key={`${comparison.place.measure},${comparison.place.chord}`}
                original={original}
                compared={compared}
                comparison={comparison}
                bassPlays={playback.guideBassMode !== 'off' && !playback.mixer.muteBass}
                onChange={(patch) => change(changeComparison(state, patch))}
                onlyPassage={
                  passage.start === 0 && passage.end === last
                    ? undefined
                    : repeated?.start === passage.start && repeated.end === passage.end
                }
                onOnlyPassageChange={(only) =>
                  only ? measures.repeat(passage) : measures.repeatAll()
                }
                onKeep={() => change(keepSwap(state))}
                onClose={() => change(closeComparison(state))}
              />
            )}
          </StudyViews>
        )}
      </LiveLab>
      {document && menu.place && (
        <ScoreMenu
          key={`${menu.place.x},${menu.place.y}`}
          document={document}
          place={menu.place}
          loop={measures.repeated}
          locked={false}
          compare={{
            chords: (original?.measures[menu.place.measure]?.chords ?? []).map((c) => c.symbol),
            problem: isAboutToChange(state)
              ? 'Espere a próxima progressão entrar, ou cancele-a'
              : null,
            onSelect: (chord) =>
              change(openComparison(state, { measure: menu.place!.measure, chord })),
          }}
          onPlayFrom={measures.playFrom}
          onToggleLoop={(index) => measures.toggleRepeat({ start: index, end: index })}
          onClose={menu.close}
        />
      )}
    </>
  );
};
