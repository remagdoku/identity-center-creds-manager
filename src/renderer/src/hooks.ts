import { useCallback, useEffect, useState } from 'react';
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

interface CollapseState {
  /** Whether accounts start collapsed ("Collapse all" / "Expand all"). */
  collapsedByDefault: boolean;
  /** Accounts toggled individually against the default. */
  exceptions: string[];
}

export interface CollapsedAccounts {
  isCollapsed(accountId: string): boolean;
  toggle(accountId: string): void;
  setAll(collapsed: boolean): void;
}

const EXPANDED: CollapseState = { collapsedByDefault: false, exceptions: [] };

function readCollapseState(key: string): CollapseState {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<CollapseState> | null;
    if (!raw || typeof raw.collapsedByDefault !== 'boolean' || !Array.isArray(raw.exceptions)) {
      return EXPANDED;
    }
    return {
      collapsedByDefault: raw.collapsedByDefault,
      exceptions: raw.exceptions.filter((id): id is string => typeof id === 'string'),
    };
  } catch {
    return EXPANDED;
  }
}

/**
 * Which accounts of an Identity Center are collapsed, remembered across restarts. It is a view
 * preference only, so it lives in the renderer's local storage rather than in the app state.
 */
export function useCollapsedAccounts(identityCenterId: string): CollapsedAccounts {
  const key = `collapsed-accounts:${identityCenterId}`;
  const [state, setState] = useState(() => readCollapseState(key));

  const update = useCallback(
    (next: CollapseState) => {
      setState(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Not remembering the layout is fine.
      }
    },
    [key],
  );

  return {
    isCollapsed: (accountId) => state.collapsedByDefault !== state.exceptions.includes(accountId),
    toggle: (accountId) =>
      update({
        ...state,
        exceptions: state.exceptions.includes(accountId)
          ? state.exceptions.filter((id) => id !== accountId)
          : [...state.exceptions, accountId],
      }),
    setAll: (collapsed) => update({ collapsedByDefault: collapsed, exceptions: [] }),
  };
}
