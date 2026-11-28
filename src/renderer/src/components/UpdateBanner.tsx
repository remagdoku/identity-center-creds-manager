import { useState } from 'react';
import type { AvailableUpdate } from '../../../shared/types';
import { useNotifier } from '../notifications';

const DISMISSED_KEY = 'dismissed-update';

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function writeDismissed(version: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, version);
  } catch {
    // The banner coming back after a restart is fine.
  }
}

/** Says a newer version is on GitHub. Dismissing it hides that version only. */
export function UpdateBanner({ update }: { update: AvailableUpdate }) {
  const notifier = useNotifier();
  const [dismissed, setDismissed] = useState(readDismissed);

  if (dismissed === update.version) return null;

  return (
    <div className="update-banner" role="status">
      <span>
        Version <strong>{update.version}</strong> is available. Download the installer from GitHub
        and run it; your Identity Centers and profiles are kept.
      </span>
      <button
        className="button primary small"
        onClick={() => void notifier.run(window.api.openReleasePage())}
      >
        Download
      </button>
      <button
        className="icon-button"
        aria-label="Dismiss"
        title="Hide until the next version"
        onClick={() => {
          writeDismissed(update.version);
          setDismissed(update.version);
        }}
      >
        ×
      </button>
    </div>
  );
}
