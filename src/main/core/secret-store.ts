import fs from 'node:fs';
import { writeFileAtomicSync } from './atomic-file';
import type { ClientRegistration, SsoToken } from './identity-center-client';

export interface StoredSession {
  registration?: ClientRegistration;
  token?: SsoToken;
}

export type SessionMap = Record<string, StoredSession>;

/** Minimal surface of Electron's `safeStorage`, injected so the store stays testable. */
export interface Encryptor {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
  /** Linux only: "basic_text" means no real keyring is available. */
  getSelectedStorageBackend?(): string;
}

const INSECURE_LINUX_BACKENDS = new Set(['basic_text', 'unknown']);

/**
 * Persists Identity Center sessions (OIDC client registration and tokens) encrypted with the OS
 * keychain (DPAPI on Windows, Keychain on macOS, libsecret/kwallet on Linux).
 *
 * If no real OS-backed encryption is available the store degrades to memory-only: the user simply
 * has to sign in again after restarting the app. Secrets are never written in plain text.
 *
 * Reads are served from memory; writes are encrypted and flushed in the background, serialized and
 * coalesced so the file always reflects the latest state.
 */
export class SecretStore {
  private sessions: SessionMap = {};
  private pendingWrite: Promise<void> = Promise.resolve();
  private dirty = false;

  private constructor(
    private readonly filePath: string,
    private readonly encryptor: Encryptor,
    readonly persistent: boolean,
  ) {}

  static async open(
    filePath: string,
    encryptor: Encryptor,
    platform: NodeJS.Platform = process.platform,
  ): Promise<SecretStore> {
    const backend = platform === 'linux' ? encryptor.getSelectedStorageBackend?.() : undefined;
    const secureBackend = !(backend && INSECURE_LINUX_BACKENDS.has(backend));
    const persistent = secureBackend && (await encryptor.isAsyncEncryptionAvailable());
    const store = new SecretStore(filePath, encryptor, persistent);
    await store.load();
    return store;
  }

  get(id: string): StoredSession {
    return this.sessions[id] ?? {};
  }

  set(id: string, session: StoredSession): void {
    this.sessions[id] = session;
    this.scheduleWrite();
  }

  delete(id: string): void {
    delete this.sessions[id];
    this.scheduleWrite();
  }

  /** Resolves once every scheduled write has reached the disk. */
  whenIdle(): Promise<void> {
    return this.pendingWrite;
  }

  private async load(): Promise<void> {
    if (!this.persistent) return;
    try {
      const encrypted = fs.readFileSync(this.filePath);
      const { result, shouldReEncrypt } = await this.encryptor.decryptStringAsync(encrypted);
      const parsed = JSON.parse(result) as unknown;
      if (typeof parsed === 'object' && parsed !== null) this.sessions = parsed as SessionMap;
      if (shouldReEncrypt) this.scheduleWrite();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('Discarding unreadable session store:', (error as Error).message);
      }
    }
  }

  private scheduleWrite(): void {
    if (!this.persistent) return;
    this.dirty = true;
    this.pendingWrite = this.pendingWrite
      .then(async () => {
        if (!this.dirty) return;
        this.dirty = false;
        const encrypted = await this.encryptor.encryptStringAsync(JSON.stringify(this.sessions));
        writeFileAtomicSync(this.filePath, encrypted);
      })
      .catch((error: unknown) => console.error('Could not save sessions:', error));
  }
}
