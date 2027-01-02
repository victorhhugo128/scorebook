import React, { useEffect, useMemo, useState } from 'react';
import { earOverview } from '../../ear/ear-review';
import { useEarData, useEarRound, useEarSettings } from '../../hooks/useEar';
import { EarHome } from './EarHome';
import { EarQuestionView } from './EarQuestionView';
import { EarSummary } from './EarSummary';

/** The ear training: choose an exercise, play a round, see how it went. */
export const EarPage: React.FC = () => {
  const { rounds } = useEarData();
  const [settings, changeSettings] = useEarSettings();
  const controls = useEarRound(settings);
  const [finishedId, setFinishedId] = useState<string | null>(null);
  const { session, start, leave } = controls;
  const overview = useMemo(() => earOverview(rounds), [rounds]);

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
