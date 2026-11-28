import type { IdentityCenterView, SessionStatus } from '../../../shared/types';
import { formatRemaining } from '../format';
import { useNow } from '../hooks';
import { useNotifier } from '../notifications';

interface SignInCardProps {
  ic: IdentityCenterView;
  session: Extract<SessionStatus, { state: 'pending' }>;
}

/**
 * Shown while the device authorization is pending. The link can be copied so that the user can
 * approve it in whichever browser (or browser profile) holds the right Identity Center session.
 */
export function SignInCard({ ic, session }: SignInCardProps) {
  const notifier = useNotifier();
  const now = useNow(5_000);

  return (
    <div className="signin-card">
      <div>
        <div className="signin-title">Approve the sign-in in your browser</div>
        <p className="muted">
          A browser tab was opened. Check that it shows this code, then allow access. Using another
          browser or profile? Copy the link and paste it there.
        </p>
        <div className="user-code" aria-label="Verification code">
          {session.userCode}
        </div>
        <div className="muted small">Code {formatRemaining(session.expiresAt, now)}</div>
      </div>
      <div className="signin-actions">
        <button
          className="button primary"
          onClick={() => void notifier.run(window.api.openVerificationPage(ic.id))}
        >
          Open default browser
        </button>
        <button
          className="button ghost"
          onClick={() => void notifier.run(window.api.copyVerificationLink(ic.id))}
        >
          Copy link
        </button>
        <button
          className="button ghost"
          onClick={() => void notifier.run(window.api.cancelSignIn(ic.id))}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
