import { useState } from 'react';
import { AWS_REGIONS, inferRegion } from '../format';
import { useNotifier } from '../notifications';
import { Dialog } from './Dialog';

interface AddIdentityCenterDialogProps {
  onClose(): void;
  onAdded(id: string): void;
}

export function AddIdentityCenterDialog({ onClose, onAdded }: AddIdentityCenterDialogProps) {
  const notifier = useNotifier();
  const [label, setLabel] = useState('');
  const [startUrl, setStartUrl] = useState('');
  const [region, setRegion] = useState('');
  const [regionTouched, setRegionTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const onStartUrlChange = (value: string): void => {
    setStartUrl(value);
    const inferred = inferRegion(value.trim());
    if (inferred && !regionTouched) setRegion(inferred);
  };

  const submit = async (): Promise<void> => {
    setSubmitting(true);
    const result = await notifier.run(window.api.addIdentityCenter({ label, startUrl, region }));
    setSubmitting(false);
    if (!result.ok) return;
    onAdded(result.value);
    void notifier.run(window.api.signIn(result.value));
  };

  return (
    <Dialog
      title="Add Identity Center"
      submitLabel="Add and sign in"
      submitting={submitting}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <label className="field">
        <span>Name</span>
        <input
          className="input"
          required
          maxLength={64}
          placeholder="Acme production"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
      </label>
      <label className="field">
        <span>AWS access portal URL</span>
        <input
          className="input"
          required
          type="url"
          placeholder="https://d-1234567890.awsapps.com/start"
          value={startUrl}
          onChange={(event) => onStartUrlChange(event.target.value)}
        />
      </label>
      <label className="field">
        <span>Identity Center region</span>
        <input
          className="input"
          required
          list="aws-regions"
          placeholder="eu-west-1"
          value={region}
          onChange={(event) => {
            setRegion(event.target.value);
            setRegionTouched(true);
          }}
        />
        <datalist id="aws-regions">
          {AWS_REGIONS.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
        <small className="muted">
          The region where IAM Identity Center is enabled, not where your workloads run.
        </small>
      </label>
    </Dialog>
  );
}
