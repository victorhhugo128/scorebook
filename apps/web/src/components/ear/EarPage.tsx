import React, { useEffect, useMemo, useState } from 'react';
import { earOverview } from '../../ear/ear-review';
import { DEFAULT_EAR_SETTINGS } from '../../ear/ear-session';
import { useEarData, useEarRound } from '../../hooks/useEar';
import { useStored } from '../../hooks/useStored';
import { useToday } from '../../hooks/useToday';
import { EarHome } from './EarHome';
import { EarQuestionView } from './EarQuestionView';
import { EarSummary } from './EarSummary';

/** The ear training: choose an exercise, play a round, see how it went. */
export const EarPage: React.FC = () => {
  const { rounds } = useEarData();
  const [stored, changeSettings] = useStored('epart-ear-settings-v1', DEFAULT_EAR_SETTINGS);
  // Settings saved by an earlier version may lack the newer ones
  const settings = useMemo(() => ({ ...DEFAULT_EAR_SETTINGS, ...stored }), [stored]);
  const controls = useEarRound(settings);
  const [finishedId, setFinishedId] = useState<string | null>(null);
  const { session, start, leave } = controls;
  const today = useToday();
  const overview = useMemo(() => earOverview(rounds, today), [rounds, today]);

  // Each step gives the focus to the button of the next one, and holding Enter would press them all
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && e.repeat) e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!session) {
    return (
      <EarHome
        rounds={rounds}
        overview={overview}
        settings={settings}
        onSettingsChange={changeSettings}
        onStart={start}
      />
    );
  }
  if (finishedId === session.id) {
    return <EarSummary session={session} rounds={rounds} onAgain={start} onLeave={leave} />;
  }
  return (
    <EarQuestionView
      key={`${session.id}-${session.log.length - (session.answered ? 1 : 0)}`}
      session={session}
      controls={controls}
      onFinish={() => setFinishedId(session.id)}
    />
  );
};
