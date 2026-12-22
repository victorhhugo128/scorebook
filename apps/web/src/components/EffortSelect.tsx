import React from 'react';
import { AI_EFFORTS, isAiEffort, type AiEffort } from '../../ai/effort';

const EFFORT_LABELS: Record<AiEffort, string> = {
  none: 'Nenhum (mais rápido)',
  low: 'Baixo',
  high: 'Alto (mais lento)',
  max: 'Máximo (bem mais lento)',
};

export interface EffortSelectProps {
  /** null uses the server's setting. */
  value: AiEffort | null;
  disabled?: boolean;
  onChange: (effort: AiEffort | null) => void;
}

/** Chooses how long the AI thinks before answering. */
export const EffortSelect: React.FC<EffortSelectProps> = ({ value, disabled, onChange }) => (
  <label className="inline-control-label effort-select">
    Esforço da IA
    <select
      className="builder-select"
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(isAiEffort(e.target.value) ? e.target.value : null)}
    >
      <option value="">Padrão</option>
      {AI_EFFORTS.map((effort) => (
        <option key={effort} value={effort}>
          {EFFORT_LABELS[effort]}
        </option>
      ))}
    </select>
  </label>
);
