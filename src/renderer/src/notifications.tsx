import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Result } from '../../shared/types';

interface Toast {
  id: number;
  message: string;
}

interface Notifier {
  /** Runs an API call and shows its error, if any. Resolves to whether it succeeded. */
  run<T>(call: Promise<Result<T>>): Promise<Result<T>>;
  error(message: string): void;
}

const NotifierContext = createContext<Notifier | undefined>(undefined);
let nextId = 0;

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback(
    (id: number) => setToasts((all) => all.filter((t) => t.id !== id)),
    [],
  );

  const error = useCallback(
    (message: string) => {
      const id = ++nextId;
      setToasts((all) => [...all.slice(-3), { id, message }]);
      setTimeout(() => dismiss(id), 8000);
    },
    [dismiss],
  );

  const notifier = useMemo<Notifier>(
    () => ({
      error,
      run: async (call) => {
        const result = await call;
        if (!result.ok) error(result.error);
        return result;
      },
    }),
    [error],
  );

  return (
    <NotifierContext.Provider value={notifier}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className="toast">
            <span>{toast.message}</span>
            <button className="icon-button" aria-label="Dismiss" onClick={() => dismiss(toast.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </NotifierContext.Provider>
  );
}

export function useNotifier(): Notifier {
  const notifier = useContext(NotifierContext);
  if (!notifier) throw new Error('useNotifier must be used inside NotificationProvider');
  return notifier;
}
