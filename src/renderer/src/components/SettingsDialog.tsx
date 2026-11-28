import { useState } from 'react';
import type { Settings } from '../../../shared/types';
import { useNotifier } from '../notifications';
import { Dialog } from './Dialog';

interface SettingsDialogProps {
  settings: Settings;
  credentialsFilePath: string;
  onClose(): void;
}

function previewName(template: string): string {
  return template
    .replaceAll('{account}', 'Acme-Prod')
    .replaceAll('{accountId}', '123456789012')
    .replaceAll('{role}', 'ReadOnlyAccess')
    .replaceAll('{ic}', 'Corp');
}

export function SettingsDialog({ settings, credentialsFilePath, onClose }: SettingsDialogProps) {
  const notifier = useNotifier();
  const [clearOnExit, setClearOnExit] = useState(settings.clearOnExit);
  const [template, setTemplate] = useState(settings.profileNameTemplate);

  const save = async (): Promise<void> => {
    const result = await notifier.run(
      window.api.updateSettings({ clearOnExit, profileNameTemplate: template }),
    );
    if (result.ok) onClose();
  };

  return (
    <Dialog title="Settings" submitLabel="Save" onSubmit={() => void save()} onClose={onClose}>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={clearOnExit}
          onChange={(event) => setClearOnExit(event.target.checked)}
        />
        Switch off all profiles when the app quits
      </label>
      <small className="muted">
        Recommended. When disabled, switched-on profiles stay in the credentials file after quitting
        (until they expire) and are renewed the next time the app starts.
      </small>

      <label className="field">
        <span>Profile name template</span>
        <input
          className="input"
          required
          value={template}
          onChange={(event) => setTemplate(event.target.value)}
        />
        <small className="muted">
          Tokens: <code>{'{account}'}</code> <code>{'{accountId}'}</code> <code>{'{role}'}</code>{' '}
          <code>{'{ic}'}</code>. Example: <code>[{previewName(template)}]</code>. Applies to
          profiles you have not used yet.
        </small>
      </label>

      <div className="field">
        <span>Credentials file</span>
        <code className="path">{credentialsFilePath}</code>
        <small className="muted">
          Set the AWS_SHARED_CREDENTIALS_FILE environment variable to use another file.
        </small>
      </div>
    </Dialog>
  );
}
