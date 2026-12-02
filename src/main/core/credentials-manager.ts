import { randomUUID } from 'node:crypto';
import type {
  AccountView,
  AppSnapshot,
  AvailableUpdate,
  IdentityCenterInput,
  IdentityCenterView,
  ProfileRef,
  ProfileState,
  SessionStatus,
  Settings,
} from '../../shared/types';
import { ProfileConflictError } from './credentials-file';
import type { CredentialsStore } from './credentials-store';
import {
  LoginCancelledError,
  type AccountInfo,
  type ClientRegistration,
  type DeviceAuthorization,
  type IdentityCenterClient,
  type SsoToken,
} from './identity-center-client';
import type { SecretStore, StoredSession } from './secret-store';
import { describeAwsError, isRejectedToken } from './aws-errors';
import { describeSignInError } from './sign-in-errors';
import { RELEASES_PAGE_URL, UpdateChecker } from './update-check';
import type {
  IdentityCenterConfig,
  PersistedState,
  ProfileBinding,
  StateStore,
} from './state-store';
import { renderProfileName, slugify } from './validation';

/** Refresh role credentials when they have less than this left. */
const CREDENTIALS_REFRESH_MARGIN_MS = 10 * 60_000;
/** Refresh the SSO access token when it has less than this left. */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
/** Re-register the OIDC client when its secret expires within this window. */
const REGISTRATION_MARGIN_MS = 24 * 60 * 60_000;
const RETRY_FAILED_PROFILE_AFTER_MS = 60_000;
const ROLE_LOADING_CONCURRENCY = 5;

/** Subset of {@link IdentityCenterClient} used here; lets tests provide a fake. */
export type IdentityCenterApi = Pick<
  IdentityCenterClient,
  | 'registerClient'
  | 'startDeviceAuthorization'
  | 'waitForDeviceToken'
  | 'refreshToken'
  | 'listAccounts'
  | 'listAccountRoles'
  | 'getRoleCredentials'
  | 'logout'
>;

export interface ManagerDependencies {
  credentials: CredentialsStore;
  secrets: SecretStore;
  state: StateStore;
  createClient(region: string): IdentityCenterApi;
  openExternal(url: string): Promise<void>;
  copyToClipboard(text: string): void;
  notify(title: string, body: string): void;
  appVersion: string;
  /** Asks GitHub for the latest release. Without it, update checks are skipped. */
  fetchLatestRelease?: () => Promise<AvailableUpdate | undefined>;
  now?: () => number;
}

class NotSignedInError extends Error {
  constructor(label: string) {
    super(`Not signed in to "${label}". Sign in to continue.`);
    this.name = 'NotSignedInError';
  }
}

interface PendingSignIn {
  authorization: DeviceAuthorization;
  abort: AbortController;
}

interface LoadedAccount extends AccountInfo {
  roles: string[];
  rolesError?: string;
}

interface IdentityCenterRuntime {
  pending?: PendingSignIn;
  sessionError?: string;
  /** The session error points at a wrong URL or region. */
  sessionErrorInConfiguration?: boolean;
  /** The session error means AWS stopped accepting the sign-in, so signing in again fixes it. */
  sessionExpired?: boolean;
  accountsState: IdentityCenterView['accountsState'];
  accountsError?: string;
  accounts: LoadedAccount[];
  /** Incremented on every reload so that stale responses are discarded. */
  accountsGeneration: number;
}

interface ProfileRuntime {
  state: ProfileState;
  expiresAt?: number;
  error?: string;
  lastAttemptAt?: number;
}

const SESSION_ERRORS = new Set([
  'UnauthorizedException',
  'InvalidGrantException',
  'ExpiredTokenException',
  'InvalidClientException',
  'UnauthorizedClientException',
]);

function errorMessage(error: unknown): string {
  return describeAwsError(error);
}

function isSessionError(error: unknown): boolean {
  return (
    error instanceof NotSignedInError ||
    (error instanceof Error && SESSION_ERRORS.has(error.name)) ||
    isRejectedToken(error)
  );
}

const bindingKey = (ref: ProfileRef): string =>
  `${ref.identityCenterId}|${ref.accountId}|${ref.roleName}`;

async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++] as T;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Application core: owns the Identity Center sessions and keeps the credentials file in sync
 * with the profiles the user switched on. Lives in the main process only.
 */
export class CredentialsManager {
  private readonly state: PersistedState;
  private readonly clients = new Map<string, IdentityCenterApi>();
  private readonly runtimes = new Map<string, IdentityCenterRuntime>();
  private readonly profiles = new Map<string, ProfileRuntime>();
  private readonly tokenRefreshes = new Map<string, Promise<SsoToken>>();
  private readonly listeners = new Set<(snapshot: AppSnapshot) => void>();
  private readonly now: () => number;
  private readonly updates?: UpdateChecker;
  /** The first check happens while the window is open; later ones may find the app in the tray. */
  private updateCheckedOnce = false;
  private notifiedUpdate?: string;
  private ticking = false;

  constructor(private readonly deps: ManagerDependencies) {
    this.now = deps.now ?? Date.now;
    this.state = deps.state.load();
    if (deps.fetchLatestRelease) {
      this.updates = new UpdateChecker(deps.appVersion, deps.fetchLatestRelease, this.now);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Lifecycle

  /** Brings the credentials file in line with the saved state after the app starts. */
  async start(): Promise<void> {
    const enabledNames = new Set(
      this.state.bindings.filter((b) => b.enabled).map((b) => b.profileName),
    );
    // Leftovers from a crash or from profiles switched off while the app was not running.
    this.deps.credentials.removeProfiles(
      this.deps.credentials.listManagedProfileNames().filter((name) => !enabledNames.has(name)),
    );

    for (const binding of this.state.bindings.filter((b) => b.enabled)) {
      this.profiles.set(bindingKey(binding), { state: 'activating' });
    }
    this.emit();
    void this.checkForUpdates();

    await Promise.all(
      this.state.identityCenters.map(async (ic) => {
        if (this.sessionStatus(ic).state === 'signed-in') void this.loadAccounts(ic.id);
        await this.activateEnabledProfiles(ic.id);
      }),
    );
  }

  /** Called when the app quits. Synchronous so it also works during OS shutdown. */
  shutdown(): void {
    for (const runtime of this.runtimes.values()) runtime.pending?.abort.abort();
    if (this.state.settings.clearOnExit) {
      this.deps.credentials.removeAllManaged();
      for (const binding of this.state.bindings) binding.enabled = false;
      this.persist();
    }
  }

  onChange(listener: (snapshot: AppSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Periodic maintenance: refreshes tokens and credentials before they expire and notices
   * profiles that were removed from the credentials file by hand.
   */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      void this.checkForUpdates();
      this.reconcileWithFile();
      const now = this.now();
      const due = this.state.bindings.filter((binding) => {
        if (!binding.enabled) return false;
        const runtime = this.profiles.get(bindingKey(binding));
        if (!runtime) return true;
        if (runtime.state === 'active') {
          return (runtime.expiresAt ?? 0) - now < CREDENTIALS_REFRESH_MARGIN_MS;
        }
        if (runtime.state === 'error') {
          return now - (runtime.lastAttemptAt ?? 0) > RETRY_FAILED_PROFILE_AFTER_MS;
        }
        return false;
      });
      await Promise.all(due.map((binding) => this.activate(binding)));
      this.expireStaleCredentials();
    } finally {
      this.ticking = false;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Snapshot for the renderer

  snapshot(): AppSnapshot {
    const update = this.availableUpdate();
    return {
      identityCenters: this.state.identityCenters.map((ic) => this.identityCenterView(ic)),
      settings: { ...this.state.settings },
      credentialsFilePath: this.deps.credentials.filePath,
      secureStorageAvailable: this.deps.secrets.persistent,
      activeProfileCount: [...this.profiles.values()].filter((p) => p.state === 'active').length,
      appVersion: this.deps.appVersion,
      ...(update && { availableUpdate: { ...update } }),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Update notice

  /** Asks GitHub for a newer release when checks are on and the interval has passed. */
  async checkForUpdates(force = false): Promise<void> {
    if (!this.updates || !this.state.settings.checkForUpdates) return;
    const changed = await this.updates.check(force);
    const firstCheck = !this.updateCheckedOnce;
    this.updateCheckedOnce = true;
    if (!changed) return;
    const update = this.availableUpdate();
    if (update && !firstCheck && update.version !== this.notifiedUpdate) {
      this.notifiedUpdate = update.version;
      this.deps.notify(
        'Update available',
        `Version ${update.version} is available. Open the app to download it.`,
      );
    }
    this.emit();
  }

  /** Opens the GitHub page of the available update (or the releases list) in the browser. */
  async openReleasePage(): Promise<void> {
    await this.deps.openExternal(this.availableUpdate()?.url ?? RELEASES_PAGE_URL);
  }

  private availableUpdate(): AvailableUpdate | undefined {
    return this.state.settings.checkForUpdates ? this.updates?.availableUpdate : undefined;
  }

  // ---------------------------------------------------------------------------------------------
  // Identity Centers

  addIdentityCenter(input: IdentityCenterInput): string {
    this.assertUniqueStartUrl(input.startUrl);
    const id = randomUUID();
    this.state.identityCenters.push({ id, ...input });
    this.persist();
    this.emit();
    return id;
  }

  /**
   * Updates name, URL and region. A different URL or region is a different Identity Center as
   * far as AWS is concerned: the session and client registration of the old one are dropped and
   * its profiles are switched off. Profile names are kept.
   */
  async updateIdentityCenter(id: string, input: IdentityCenterInput): Promise<void> {
    const ic = this.identityCenter(id);
    this.assertUniqueStartUrl(input.startUrl, id);
    if (ic.startUrl !== input.startUrl || ic.region !== input.region) {
      await this.signOut(id);
      this.deps.secrets.delete(id);
      const runtime = this.runtime(id);
      runtime.accountsGeneration++;
      delete runtime.sessionError;
      delete runtime.sessionErrorInConfiguration;
      delete runtime.sessionExpired;
    }
    Object.assign(ic, input);
    this.persist();
    this.emit();
  }

  async removeIdentityCenter(id: string): Promise<void> {
    await this.signOut(id);
    this.deps.secrets.delete(id);
    this.state.identityCenters = this.state.identityCenters.filter((ic) => ic.id !== id);
    this.state.bindings = this.state.bindings.filter((b) => b.identityCenterId !== id);
    this.runtimes.delete(id);
    this.persist();
    this.emit();
  }

  // ---------------------------------------------------------------------------------------------
  // Sign-in (OAuth 2.0 device authorization grant)

  async signIn(id: string): Promise<void> {
    const ic = this.identityCenter(id);
    const runtime = this.runtime(id);
    if (runtime.pending) return;

    const client = this.client(ic.region);
    let registration: ClientRegistration;
    let authorization: DeviceAuthorization;
    try {
      ({ registration, authorization } = await this.startDeviceAuthorization(ic, client));
    } catch (error) {
      // Kept on the panel (not just a toast) so the user can read it and fix the configuration.
      const described = describeSignInError(error, ic);
      runtime.sessionError = described.message;
      runtime.sessionErrorInConfiguration = described.configuration;
      delete runtime.sessionExpired;
      this.emit();
      return;
    }
    const pending: PendingSignIn = { authorization, abort: new AbortController() };
    runtime.pending = pending;
    delete runtime.sessionError;
    delete runtime.sessionErrorInConfiguration;
    delete runtime.sessionExpired;
    this.emit();

    await this.deps.openExternal(authorization.verificationUriComplete).catch(() => undefined);
    void this.completeSignIn(ic, client, registration, pending);
  }

  cancelSignIn(id: string): void {
    this.runtime(id).pending?.abort.abort();
  }

  async openVerificationPage(id: string): Promise<void> {
    await this.deps.openExternal(this.pendingSignIn(id).authorization.verificationUriComplete);
  }

  copyVerificationLink(id: string): void {
    this.deps.copyToClipboard(this.pendingSignIn(id).authorization.verificationUriComplete);
  }

  /** Signs out: switches off this Identity Center's profiles and revokes the session. */
  async signOut(id: string): Promise<void> {
    const ic = this.identityCenter(id);
    this.cancelSignIn(id);
    this.disableProfiles((b) => b.identityCenterId === id);

    const session = this.deps.secrets.get(id);
    if (session.token) {
      await this.client(ic.region)
        .logout(session.token.accessToken)
        .catch((error: unknown) => console.warn('Logout call failed:', errorMessage(error)));
    }
    this.deps.secrets.set(id, {
      ...(session.registration && { registration: session.registration }),
    });
    const runtime = this.runtime(id);
    runtime.accounts = [];
    runtime.accountsState = 'idle';
    delete runtime.accountsError;
    this.emit();
  }

  // ---------------------------------------------------------------------------------------------
  // Accounts and roles

  async loadAccounts(id: string): Promise<void> {
    const ic = this.identityCenter(id);
    const runtime = this.runtime(id);
    const generation = ++runtime.accountsGeneration;
    runtime.accountsState = 'loading';
    delete runtime.accountsError;
    this.emit();

    try {
      const client = this.client(ic.region);
      const accessToken = await this.accessToken(ic);
      const accounts: LoadedAccount[] = (await client.listAccounts(accessToken))
        .map((account) => ({ ...account, roles: [] as string[] }))
        .sort((a, b) => a.accountName.localeCompare(b.accountName));

      await mapWithConcurrency(accounts, ROLE_LOADING_CONCURRENCY, async (account) => {
        try {
          account.roles = (await client.listAccountRoles(accessToken, account.accountId)).sort();
        } catch (error) {
          account.rolesError = errorMessage(error);
        }
      });
      if (generation !== runtime.accountsGeneration) return;
      runtime.accounts = accounts;
      runtime.accountsState = 'loaded';
    } catch (error) {
      if (generation !== runtime.accountsGeneration) return;
      this.handleSessionError(ic, error);
      if (isSessionError(error)) {
        // The panel already explains the expired session and offers to sign in again.
        runtime.accountsState = runtime.accounts.length > 0 ? 'loaded' : 'idle';
      } else {
        runtime.accountsState = 'error';
        runtime.accountsError = errorMessage(error);
      }
    }
    this.emit();
  }

  // ---------------------------------------------------------------------------------------------
  // Profiles

  async setProfileEnabled(ref: ProfileRef, enabled: boolean): Promise<void> {
    this.identityCenter(ref.identityCenterId);
    if (!enabled) {
      this.disableProfiles((b) => bindingKey(b) === bindingKey(ref));
      return;
    }
    const binding = this.bindingFor(ref);
    const duplicate = this.state.bindings.find(
      (b) => b !== binding && b.profileName === binding.profileName,
    );
    if (duplicate) {
      throw new Error(
        `Profile name "${binding.profileName}" is already used by another role. Rename one of them.`,
      );
    }
    binding.enabled = true;
    this.persist();
    await this.activate(binding);
  }

  renameProfile(ref: ProfileRef, profileName: string): void {
    const binding = this.bindingFor(ref);
    if (binding.profileName === profileName) return;
    if (binding.enabled) throw new Error('Switch the profile off before renaming it.');
    if (this.state.bindings.some((b) => b !== binding && b.profileName === profileName)) {
      throw new Error(`Profile name "${profileName}" is already in use.`);
    }
    binding.profileName = profileName;
    this.persist();
    this.emit();
  }

  disableAllProfiles(): void {
    this.disableProfiles(() => true);
    // Also catches anything managed that the state does not know about.
    this.deps.credentials.removeAllManaged();
  }

  updateSettings(patch: Partial<Settings>): void {
    const wasChecking = this.state.settings.checkForUpdates;
    Object.assign(this.state.settings, patch);
    this.persist();
    if (wasChecking && !this.state.settings.checkForUpdates) this.updates?.reset();
    this.emit();
    if (!wasChecking && this.state.settings.checkForUpdates) void this.checkForUpdates(true);
  }

  /** Copies the profile name of a role, so it can be pasted into tool configurations. */
  copyProfileName(ref: ProfileRef): string {
    this.identityCenter(ref.identityCenterId);
    const binding = this.state.bindings.find((b) => bindingKey(b) === bindingKey(ref));
    const profileName = binding?.profileName ?? this.generatedProfileName(ref);
    this.deps.copyToClipboard(profileName);
    return profileName;
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: sessions

  private async startDeviceAuthorization(
    ic: IdentityCenterConfig,
    client: IdentityCenterApi,
  ): Promise<{ registration: ClientRegistration; authorization: DeviceAuthorization }> {
    let registration = await this.ensureRegistration(ic, client);
    try {
      return {
        registration,
        authorization: await client.startDeviceAuthorization(registration, ic.startUrl),
      };
    } catch (error) {
      if (!(error instanceof Error && error.name === 'InvalidClientException')) throw error;
      // The stored client registration was revoked or expired early: register a new one.
      registration = await this.ensureRegistration(ic, client, true);
      return {
        registration,
        authorization: await client.startDeviceAuthorization(registration, ic.startUrl),
      };
    }
  }

  private assertUniqueStartUrl(startUrl: string, exceptId?: string): void {
    if (this.state.identityCenters.some((ic) => ic.id !== exceptId && ic.startUrl === startUrl)) {
      throw new Error('This Identity Center is already configured.');
    }
  }

  private async ensureRegistration(
    ic: IdentityCenterConfig,
    client: IdentityCenterApi,
    forceNew = false,
  ): Promise<ClientRegistration> {
    const session = this.deps.secrets.get(ic.id);
    const reusable =
      !forceNew &&
      session.registration &&
      session.registration.expiresAt - this.now() > REGISTRATION_MARGIN_MS;
    if (reusable && session.registration) {
      return session.registration;
    }
    const registration = await client.registerClient();
    this.deps.secrets.set(ic.id, { ...session, registration });
    return registration;
  }

  private async completeSignIn(
    ic: IdentityCenterConfig,
    client: IdentityCenterApi,
    registration: ClientRegistration,
    pending: PendingSignIn,
  ): Promise<void> {
    const runtime = this.runtime(ic.id);
    try {
      const token = await client.waitForDeviceToken(
        registration,
        pending.authorization,
        pending.abort.signal,
      );
      this.deps.secrets.set(ic.id, { registration, token });
      delete runtime.sessionError;
      delete runtime.sessionExpired;
    } catch (error) {
      if (!(error instanceof LoginCancelledError)) {
        runtime.sessionError = errorMessage(error);
        delete runtime.sessionExpired;
      }
      return;
    } finally {
      if (runtime.pending === pending) delete runtime.pending;
      this.emit();
    }
    await Promise.all([this.loadAccounts(ic.id), this.activateEnabledProfiles(ic.id)]);
  }

  /** Returns a valid access token, refreshing it when it is about to expire. */
  private async accessToken(ic: IdentityCenterConfig): Promise<string> {
    const session = this.deps.secrets.get(ic.id);
    const token = session.token;
    if (!token) throw new NotSignedInError(ic.label);
    if (token.expiresAt - this.now() > TOKEN_REFRESH_MARGIN_MS) return token.accessToken;

    if (
      !token.refreshToken ||
      !session.registration ||
      session.registration.expiresAt <= this.now()
    ) {
      if (token.expiresAt > this.now()) return token.accessToken;
      throw new NotSignedInError(ic.label);
    }

    let refresh = this.tokenRefreshes.get(ic.id);
    if (!refresh) {
      const { registration } = session;
      refresh = this.client(ic.region)
        .refreshToken(registration, token.refreshToken)
        .then((fresh) => {
          this.deps.secrets.set(ic.id, { registration, token: fresh });
          return fresh;
        })
        .finally(() => this.tokenRefreshes.delete(ic.id));
      this.tokenRefreshes.set(ic.id, refresh);
    }
    try {
      return (await refresh).accessToken;
    } catch (error) {
      // A refresh failure is only fatal once the current token is actually unusable.
      if (token.expiresAt > this.now() && !isSessionError(error)) return token.accessToken;
      throw error;
    }
  }

  /** Drops the stored token when AWS reports that the session is no longer valid. */
  private handleSessionError(ic: IdentityCenterConfig, error: unknown): void {
    if (!isSessionError(error) || error instanceof NotSignedInError) return;
    const session = this.deps.secrets.get(ic.id);
    if (!session.token) return;
    this.deps.secrets.set(ic.id, {
      ...(session.registration && { registration: session.registration }),
    });
    const runtime = this.runtime(ic.id);
    runtime.sessionError = `AWS no longer accepts this sign-in (${describeAwsError(error)}). This usually means the session duration configured in IAM Identity Center ran out, or the session was ended from the access portal. Profiles that are switched on keep their current credentials until they expire.`;
    runtime.sessionExpired = true;
    delete runtime.sessionErrorInConfiguration;
    this.deps.notify(
      ic.label,
      'Your Identity Center session expired. Sign in again to keep profiles active.',
    );
  }

  private sessionStatus(ic: IdentityCenterConfig): SessionStatus {
    const pending = this.runtimes.get(ic.id)?.pending;
    if (pending) {
      return {
        state: 'pending',
        userCode: pending.authorization.userCode,
        verificationUri: pending.authorization.verificationUri,
        expiresAt: pending.authorization.expiresAt,
      };
    }
    const session: StoredSession = this.deps.secrets.get(ic.id);
    if (!session.token) return { state: 'signed-out' };
    const canRefresh =
      !!session.token.refreshToken &&
      !!session.registration &&
      session.registration.expiresAt > this.now();
    if (session.token.expiresAt <= this.now() && !canRefresh) return { state: 'expired' };
    return { state: 'signed-in', expiresAt: session.token.expiresAt, canRefresh };
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: profiles

  private async activateEnabledProfiles(id: string): Promise<void> {
    const bindings = this.state.bindings.filter((b) => b.identityCenterId === id && b.enabled);
    await Promise.all(bindings.map((binding) => this.activate(binding)));
  }

  /** Fetches fresh role credentials for an enabled binding and writes them to the file. */
  private async activate(binding: ProfileBinding): Promise<void> {
    const key = bindingKey(binding);
    const previous = this.profiles.get(key);
    const ic = this.identityCenter(binding.identityCenterId);
    if (previous?.state !== 'active') this.profiles.set(key, { state: 'activating' });
    this.emit();

    try {
      const accessToken = await this.accessToken(ic);
      const credentials = await this.client(ic.region).getRoleCredentials(
        accessToken,
        binding.accountId,
        binding.roleName,
      );
      // The user may have switched the profile off while the request was in flight.
      if (!binding.enabled || !this.state.bindings.includes(binding)) return;
      this.deps.credentials.writeProfile({ ...binding, ...credentials });
      this.profiles.set(key, { state: 'active', expiresAt: credentials.expiration.getTime() });
    } catch (error) {
      if (!binding.enabled) return;
      this.handleSessionError(ic, error);
      const stillValid = previous?.state === 'active' && (previous.expiresAt ?? 0) > this.now();
      // Only credentials known to be valid may stay on disk (e.g. leftovers from a previous run).
      if (!stillValid) this.deps.credentials.removeProfiles([binding.profileName]);
      if (isSessionError(error)) {
        this.profiles.set(key, {
          state: stillValid ? 'active' : 'waiting-for-sign-in',
          ...(stillValid && { expiresAt: previous.expiresAt }),
          error: 'Sign in to refresh these credentials.',
        });
      } else {
        const message =
          error instanceof ProfileConflictError
            ? error.message
            : `Could not get credentials: ${errorMessage(error)}`;
        this.profiles.set(key, {
          state: stillValid ? 'active' : 'error',
          ...(stillValid && { expiresAt: previous.expiresAt }),
          error: message,
          lastAttemptAt: this.now(),
        });
      }
    } finally {
      this.emit();
    }
  }

  private disableProfiles(predicate: (binding: ProfileBinding) => boolean): void {
    const targets = this.state.bindings.filter(predicate);
    for (const binding of targets) {
      binding.enabled = false;
      this.profiles.delete(bindingKey(binding));
    }
    this.deps.credentials.removeProfiles(targets.map((b) => b.profileName));
    this.persist();
    this.emit();
  }

  /** A profile removed from the file by hand is treated as switched off. */
  private reconcileWithFile(): void {
    const onDisk = new Set(this.deps.credentials.listManagedProfileNames());
    const removedByHand = this.state.bindings.filter(
      (b) =>
        b.enabled &&
        this.profiles.get(bindingKey(b))?.state === 'active' &&
        !onDisk.has(b.profileName),
    );
    if (removedByHand.length > 0) this.disableProfiles((b) => removedByHand.includes(b));
  }

  /** Removes credentials that expired without a successful refresh: they are useless anyway. */
  private expireStaleCredentials(): void {
    const expired = this.state.bindings.filter((b) => {
      const runtime = this.profiles.get(bindingKey(b));
      return b.enabled && runtime?.state === 'active' && (runtime.expiresAt ?? 0) <= this.now();
    });
    if (expired.length === 0) return;
    this.deps.credentials.removeProfiles(expired.map((b) => b.profileName));
    for (const binding of expired) {
      this.profiles.set(bindingKey(binding), {
        state: 'waiting-for-sign-in',
        error: 'Credentials expired. Sign in again to renew them.',
      });
    }
    this.emit();
  }

  /** Existing binding for a role, or a new (disabled) one using the generated profile name. */
  private bindingFor(ref: ProfileRef): ProfileBinding {
    const existing = this.state.bindings.find((b) => bindingKey(b) === bindingKey(ref));
    if (existing) return existing;
    const binding: ProfileBinding = {
      ...ref,
      profileName: this.generatedProfileName(ref),
      enabled: false,
    };
    this.state.bindings.push(binding);
    return binding;
  }

  private generatedProfileName(ref: ProfileRef): string {
    const ic = this.identityCenter(ref.identityCenterId);
    const account = this.runtime(ic.id).accounts.find((a) => a.accountId === ref.accountId);
    const taken = new Set(this.state.bindings.map((b) => b.profileName));
    const base =
      renderProfileName(this.state.settings.profileNameTemplate, {
        account: account?.accountName ?? ref.accountId,
        accountId: ref.accountId,
        role: ref.roleName,
        ic: slugify(ic.label),
      }) || `${ref.accountId}-${ref.roleName}`;
    if (!taken.has(base)) return base;
    const withId = `${base}-${ref.accountId}`.slice(0, 128);
    if (!taken.has(withId)) return withId;
    for (let i = 2; ; i++) {
      const candidate = `${base}-${i}`.slice(0, 128);
      if (!taken.has(candidate)) return candidate;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Internals: views and helpers

  private identityCenterView(ic: IdentityCenterConfig): IdentityCenterView {
    const runtime = this.runtime(ic.id);
    const accounts: AccountView[] = runtime.accounts.map((account) => ({
      accountId: account.accountId,
      accountName: account.accountName,
      emailAddress: account.emailAddress,
      ...(account.rolesError && { rolesError: account.rolesError }),
      roles: account.roles.map((roleName) => {
        const ref = { identityCenterId: ic.id, accountId: account.accountId, roleName };
        const binding = this.state.bindings.find((b) => bindingKey(b) === bindingKey(ref));
        const profile = this.profiles.get(bindingKey(ref));
        return {
          roleName,
          profileName: binding?.profileName ?? this.generatedProfileName(ref),
          enabled: binding?.enabled ?? false,
          state: binding?.enabled ? (profile?.state ?? 'activating') : 'inactive',
          ...(profile?.expiresAt && { expiresAt: profile.expiresAt }),
          ...(profile?.error && { error: profile.error }),
        };
      }),
    }));

    // Enabled profiles must stay visible (and switchable off) even before accounts are loaded.
    for (const binding of this.state.bindings.filter(
      (b) => b.identityCenterId === ic.id && b.enabled,
    )) {
      if (
        accounts.some(
          (a) =>
            a.accountId === binding.accountId &&
            a.roles.some((r) => r.roleName === binding.roleName),
        )
      ) {
        continue;
      }
      let account = accounts.find((a) => a.accountId === binding.accountId);
      if (!account) {
        account = {
          accountId: binding.accountId,
          accountName: binding.accountId,
          emailAddress: '',
          roles: [],
        };
        accounts.push(account);
      }
      const profile = this.profiles.get(bindingKey(binding));
      account.roles.push({
        roleName: binding.roleName,
        profileName: binding.profileName,
        enabled: true,
        state: profile?.state ?? 'activating',
        ...(profile?.expiresAt && { expiresAt: profile.expiresAt }),
        ...(profile?.error && { error: profile.error }),
      });
    }

    return {
      id: ic.id,
      label: ic.label,
      startUrl: ic.startUrl,
      region: ic.region,
      session: this.sessionStatus(ic),
      ...(runtime.sessionError && { sessionError: runtime.sessionError }),
      ...(runtime.sessionErrorInConfiguration && { sessionErrorInConfiguration: true }),
      ...(runtime.sessionExpired && { sessionExpired: true }),
      accountsState: runtime.accountsState,
      ...(runtime.accountsError && { accountsError: runtime.accountsError }),
      accounts,
    };
  }

  private identityCenter(id: string): IdentityCenterConfig {
    const ic = this.state.identityCenters.find((candidate) => candidate.id === id);
    if (!ic) throw new Error('Unknown Identity Center.');
    return ic;
  }

  private runtime(id: string): IdentityCenterRuntime {
    let runtime = this.runtimes.get(id);
    if (!runtime) {
      runtime = { accountsState: 'idle', accounts: [], accountsGeneration: 0 };
      this.runtimes.set(id, runtime);
    }
    return runtime;
  }

  private pendingSignIn(id: string): PendingSignIn {
    const pending = this.runtime(id).pending;
    if (!pending) throw new Error('There is no sign-in in progress.');
    return pending;
  }

  private client(region: string): IdentityCenterApi {
    let client = this.clients.get(region);
    if (!client) {
      client = this.deps.createClient(region);
      this.clients.set(region, client);
    }
    return client;
  }

  private persist(): void {
    this.deps.state.save(this.state);
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}
