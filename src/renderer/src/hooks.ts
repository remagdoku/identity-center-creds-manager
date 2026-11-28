import { useEffect, useState } from 'react';
import type { AppSnapshot } from '../../shared/types';

/** Subscribes to state snapshots pushed by the main process. */
export function useSnapshot(): AppSnapshot | undefined {
  const [snapshot, setSnapshot] = useState<AppSnapshot>();
  useEffect(() => {
    const unsubscribe = window.api.onSnapshot(setSnapshot);
    void window.api.getSnapshot().then(setSnapshot);
    return unsubscribe;
  }, []);
  return snapshot;
}

/** Current time, updated periodically so countdowns stay fresh. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
