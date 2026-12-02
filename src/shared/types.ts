/**
 * Types shared between the main process and the renderer.
 *
 * Security invariant: nothing in here ever carries a secret. Access tokens, refresh tokens and
 * role credentials stay inside the main process; the renderer only receives metadata.
 */

export interface Settings {
  /** Remove every managed profile from the credentials file when the app quits. */
  clearOnExit: boolean;
  /** Template for new profile names. Tokens: {account}, {accountId}, {role}, {ic}. */
  profileNameTemplate: string;
  /** Ask GitHub every few hours whether a newer release exists. Nothing is installed. */
  checkForUpdates: boolean;
}

/** A newer release published on GitHub. */
export interface AvailableUpdate {
  version: string;
  /** Release page on GitHub, built by the main process (never taken from the network). */
  url: string;
}

export type SessionStatus =
  | { state: 'signed-out' }
  | { state: 'expired' }
  | {
      state: 'pending';
      userCode: string;
      verificationUri: string;
      /** Epoch milliseconds. */
      expiresAt: number;
    }
  | {
      state: 'signed-in';
      /** Epoch milliseconds. */
      expiresAt: number;
      canRefresh: boolean;
    };

export type ProfileState = 'inactive' | 'activating' | 'active' | 'waiting-for-sign-in' | 'error';

export interface RoleView {
  roleName: string;
  profileName: string;
  /** True when the user has turned this profile on. */
  enabled: boolean;
  state: ProfileState;
  /** Epoch milliseconds of the credentials currently written to disk. */
  expiresAt?: number;
  error?: string;
}

export interface AccountView {
  accountId: string;
  accountName: string;
  emailAddress: string;
  roles: RoleView[];
  rolesError?: string;
}

export interface IdentityCenterView {
  id: string;
  label: string;
  startUrl: string;
  region: string;
  session: SessionStatus;
  /** Last sign-in / session error, shown until the next successful sign-in. */
  sessionError?: string;
  /** The session error is most likely caused by a wrong access portal URL or region. */
  sessionErrorInConfiguration?: boolean;
  /** AWS stopped accepting the sign-in (session ended or revoked): signing in again fixes it. */
  sessionExpired?: boolean;
  accountsState: 'idle' | 'loading' | 'loaded' | 'error';
  accountsError?: string;
  accounts: AccountView[];
}

export interface AppSnapshot {
  identityCenters: IdentityCenterView[];
  settings: Settings;
  credentialsFilePath: string;
  /** Whether sign-in sessions can be persisted with OS-level encryption. */
  secureStorageAvailable: boolean;
  activeProfileCount: number;
  appVersion: string;
  /** Set when update checks are on and GitHub has a newer release. */
  availableUpdate?: AvailableUpdate;
}

/** Connection settings of an Identity Center, used both to add and to edit one. */
export interface IdentityCenterInput {
  label: string;
  startUrl: string;
  region: string;
}

export interface ProfileRef {
  identityCenterId: string;
  accountId: string;
  roleName: string;
}

/** Result type for IPC calls, so errors reach the UI as data instead of rejected promises. */
export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string };

export interface RendererApi {
  getSnapshot(): Promise<AppSnapshot>;
  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void;

  addIdentityCenter(input: IdentityCenterInput): Promise<Result<string>>;
  /** Changing the URL or region signs out and switches off the Identity Center's profiles. */
  updateIdentityCenter(id: string, input: IdentityCenterInput): Promise<Result>;
  removeIdentityCenter(id: string): Promise<Result>;

  signIn(id: string): Promise<Result>;
  cancelSignIn(id: string): Promise<Result>;
  openVerificationPage(id: string): Promise<Result>;
  copyVerificationLink(id: string): Promise<Result>;
  signOut(id: string): Promise<Result>;
  reloadAccounts(id: string): Promise<Result>;

  setProfileEnabled(ref: ProfileRef, enabled: boolean): Promise<Result>;
  renameProfile(ref: ProfileRef, profileName: string): Promise<Result>;
  copyProfileName(ref: ProfileRef): Promise<Result<string>>;
  disableAllProfiles(): Promise<Result>;

  updateSettings(settings: Partial<Settings>): Promise<Result>;
  /** Opens the GitHub page of the available update in the default browser. */
  openReleasePage(): Promise<Result>;
}
