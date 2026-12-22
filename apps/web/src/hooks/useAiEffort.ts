import { useCallback, useState } from 'react';
import { isAiEffort, type AiEffort } from '../../ai/effort';

const STORAGE_KEY = 'epart-ai-effort-v1';

function loadEffort(): AiEffort | null {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isAiEffort(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** The effort asked of the AI, remembered between visits; null leaves it to the server's `.env`. */
export function useAiEffort() {
  const [effort, setEffort] = useState<AiEffort | null>(loadEffort);

  const changeEffort = useCallback((next: AiEffort | null) => {
    setEffort(next);
    try {
      if (next) window.localStorage.setItem(STORAGE_KEY, next);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  return [effort, changeEffort] as const;
}
