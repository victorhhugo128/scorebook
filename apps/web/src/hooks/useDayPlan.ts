import { useMemo } from 'react';
import {
  buildDayPlan,
  DEFAULT_PLAN_CHOICES,
  itemProgress,
  skippedOn,
  validChoices,
  type ItemProgress,
  type PlanChoices,
  type PlanItem,
  type PlanPart,
} from '../day-plan';
import type { StudyEntry } from '../types/studies';
import { useEarData, useEarSettings } from './useEar';
import { usePractice } from './usePractice';
import { useStored } from './useStored';
import { useToday } from './useToday';

export interface TodayItem extends PlanItem {
  progress: ItemProgress;
}

export interface UseDayPlanReturn {
  items: TodayItem[];
  missing: PlanPart[];
  today: number;
  choices: PlanChoices;
  changeChoices: (update: (previous: PlanChoices) => PlanChoices) => void;
}

/** The plan of today and how far it went. Follows what is saved while the music plays. */
export function useDayPlan(studies: readonly StudyEntry[]): UseDayPlanReturn {
  const practice = usePractice();
  const { rounds } = useEarData();
  const [earSettings] = useEarSettings();
  const today = useToday();
  const [stored, change] = useStored('epart-day-plan-v1', DEFAULT_PLAN_CHOICES);
  const choices = useMemo(() => validChoices(stored), [stored]);

  const plan = useMemo(
    () =>
      buildDayPlan({
        studies,
        practice,
        earRounds: rounds,
        earSettings,
        today,
        minutes: choices.minutes,
        parts: choices.parts,
        skipped: skippedOn(choices, today),
      }),
    [studies, practice, rounds, earSettings, today, choices],
  );
  const items = plan.items.map((item) => ({
    ...item,
    progress: itemProgress(item, practice.sessions, rounds, today),
  }));
  return {
    items,
    missing: plan.missing,
    today,
    choices,
    changeChoices: (update) => change((previous) => update(validChoices(previous))),
  };
}
