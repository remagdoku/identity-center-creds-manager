import { useState } from 'react';
import { AWS_REGIONS, isKnownRegion, regionFromPortalUrl } from '../../../shared/regions';
import type { IdentityCenterView } from '../../../shared/types';
import { useNotifier } from '../notifications';
import { Dialog } from './Dialog';

interface IdentityCenterDialogProps {
  /** The Identity Center to edit; omitted to add a new one. */
  ic?: IdentityCenterView;
  onClose(): void;
  onSaved(id: string): void;
}

/** Adds an Identity Center, or edits the name, URL and region of an existing one. */
export function IdentityCenterDialog({ ic, onClose, onSaved }: IdentityCenterDialogProps) {
  const notifier = useNotifier();
  const [label, setLabel] = useState(ic?.label ?? '');
  const [startUrl, setStartUrl] = useState(ic?.startUrl ?? '');
  const [region, setRegion] = useState(ic?.region ?? '');
  const [regionTouched, setRegionTouched] = useState(!!ic);
  const [submitting, setSubmitting] = useState(false);

  const trimmedUrl = startUrl.trim();
  const trimmedRegion = region.trim().toLowerCase();
  const urlRegion = regionFromPortalUrl(trimmedUrl);
  const regionMismatch = !!urlRegion && !!trimmedRegion && urlRegion !== trimmedRegion;
  const unknownRegion = !!trimmedRegion && !regionMismatch && !isKnownRegion(trimmedRegion);

  const connectionChanged =
    !ic || trimmedUrl !== ic.startUrl || trimmedRegion !== ic.region.toLowerCase();
  const activeProfiles = ic?.accounts.flatMap((a) => a.roles).filter((r) => r.enabled).length ?? 0;
  const signedIn = ic?.session.state === 'signed-in' || ic?.session.state === 'pending';

  const onStartUrlChange = (value: string): void => {
    setStartUrl(value);
    const inferred = regionFromPortalUrl(value.trim());
    if (inferred && !regionTouched) setRegion(inferred);
  };

  const submit = async (): Promise<void> => {
    const input = { label, startUrl, region };
    setSubmitting(true);
    const result = ic
      ? await notifier.run(window.api.updateIdentityCenter(ic.id, input))
      : await notifier.run(window.api.addIdentityCenter(input));
    setSubmitting(false);
    if (!result.ok) return;
    const id = ic?.id ?? (result.value as string);
    onSaved(id);
    if (connectionChanged) void notifier.run(window.api.signIn(id));
  };

  return (
    <Dialog
      title={ic ? 'Edit Identity Center' : 'Add Identity Center'}
      submitLabel={connectionChanged ? (ic ? 'Save and sign in' : 'Add and sign in') : 'Save'}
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
          aria-invalid={regionMismatch}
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
        {regionMismatch ? (
          <small className="field-error">
            This URL belongs to {urlRegion}.{' '}
            <button type="button" className="inline-link" onClick={() => setRegion(urlRegion)}>
              Use {urlRegion}
            </button>
          </small>
        ) : unknownRegion ? (
          <small className="field-warning">
            &quot;{trimmedRegion}&quot; is not a known AWS region. Check the spelling.
          </small>
        ) : (
          <small className="muted">
            The region where IAM Identity Center is enabled, not where your workloads run. You can
            see it in the IAM Identity Center console, under Settings.
          </small>
        )}
      </label>
      {ic && connectionChanged && (signedIn || activeProfiles > 0) && (
        <div className="alert warning small">
          Changing the URL or region signs you out of this Identity Center
          {activeProfiles > 0 &&
            ` and switches off its ${activeProfiles} profile${activeProfiles === 1 ? '' : 's'}`}
          .
        </div>
      )}
    </Dialog>
  );
}
