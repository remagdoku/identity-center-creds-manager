import { ipcMain } from 'electron';
import { IpcChannels } from '../shared/ipc';
import type { Result } from '../shared/types';
import type { CredentialsManager } from './core/credentials-manager';
import {
  validateBoolean,
  validateId,
  validateIdentityCenterInput,
  validateProfileName,
  validateProfileRef,
  validateSettingsPatch,
} from './core/validation';
import { isTrustedSender } from './security';

type Handler = (...args: unknown[]) => unknown;

/**
 * Registers an IPC handler that only answers the app's own page and turns exceptions into
 * `{ ok: false, error }` so the renderer can display them.
 */
function handle(channel: string, handler: Handler): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<Result<unknown>> => {
    if (!isTrustedSender(event.senderFrame)) return { ok: false, error: 'Untrusted sender.' };
    try {
      return { ok: true, value: await handler(...args) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

export function registerIpcHandlers(manager: CredentialsManager): void {
  ipcMain.handle(IpcChannels.getSnapshot, (event) => {
    if (!isTrustedSender(event.senderFrame)) throw new Error('Untrusted sender.');
    return manager.snapshot();
  });

  handle(IpcChannels.addIdentityCenter, (input) =>
    manager.addIdentityCenter(validateIdentityCenterInput(input)),
  );
  handle(IpcChannels.updateIdentityCenter, (id, input) =>
    manager.updateIdentityCenter(validateId(id), validateIdentityCenterInput(input)),
  );
  handle(IpcChannels.removeIdentityCenter, (id) => manager.removeIdentityCenter(validateId(id)));

  handle(IpcChannels.signIn, (id) => manager.signIn(validateId(id)));
  handle(IpcChannels.cancelSignIn, (id) => manager.cancelSignIn(validateId(id)));
  handle(IpcChannels.openVerificationPage, (id) => manager.openVerificationPage(validateId(id)));
  handle(IpcChannels.copyVerificationLink, (id) => manager.copyVerificationLink(validateId(id)));
  handle(IpcChannels.signOut, (id) => manager.signOut(validateId(id)));
  handle(IpcChannels.reloadAccounts, (id) => manager.loadAccounts(validateId(id)));

  handle(IpcChannels.setProfileEnabled, (ref, enabled) =>
    manager.setProfileEnabled(validateProfileRef(ref), validateBoolean(enabled, 'enabled')),
  );
  handle(IpcChannels.renameProfile, (ref, name) =>
    manager.renameProfile(validateProfileRef(ref), validateProfileName(name)),
  );
  handle(IpcChannels.copyProfileName, (ref) => manager.copyProfileName(validateProfileRef(ref)));
  handle(IpcChannels.disableAllProfiles, () => manager.disableAllProfiles());
  handle(IpcChannels.updateSettings, (patch) =>
    manager.updateSettings(validateSettingsPatch(patch)),
  );
  handle(IpcChannels.openReleasePage, () => manager.openReleasePage());
}
