import { useEffect, useState } from 'react';
import { startOfDay } from '../progress';

const CHECK_MS = 60_000;

/** First moment of the day, also right in a page left open from one day to the next. */
export function useToday(): number {
  const [today, setToday] = useState(() => startOfDay(Date.now()));
  useEffect(() => {
    const check = () => setToday(startOfDay(Date.now()));
    const timer = window.setInterval(check, CHECK_MS);
    // The timers of a page out of sight run late
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return today;
}
