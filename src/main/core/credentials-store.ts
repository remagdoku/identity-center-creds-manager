import os from 'node:os';
import path from 'node:path';
import { readTextFileSync, writeFileAtomicSync } from './atomic-file';
import {
  listManagedProfileNames,
  listSections,
  removeAllManagedProfiles,
  removeManagedWhere,
  upsertManagedProfile,
  type ManagedProfile,
  type SectionInfo,
} from './credentials-file';

/** Same resolution rules as the AWS CLI and SDKs. */
export function resolveCredentialsFilePath(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const override = env['AWS_SHARED_CREDENTIALS_FILE']?.trim();
  if (override) {
    const expanded = override.startsWith('~') ? path.join(homeDir, override.slice(1)) : override;
    return path.resolve(expanded);
  }
  return path.join(homeDir, '.aws', 'credentials');
}

/**
 * Reads and writes the shared credentials file. Every mutation re-reads the file from disk so
 * that edits made by hand in the meantime are preserved, and writes it back atomically.
 */
export class CredentialsStore {
  constructor(readonly filePath: string) {}

  listSections(): SectionInfo[] {
    return listSections(readTextFileSync(this.filePath));
  }

  listManagedProfileNames(): string[] {
    return listManagedProfileNames(readTextFileSync(this.filePath));
  }

  /** @throws ProfileConflictError when an unmanaged profile with that name exists. */
  writeProfile(profile: ManagedProfile): void {
    this.mutate((text) => upsertManagedProfile(text, profile));
  }

  removeProfiles(profileNames: Iterable<string>): string[] {
    const names = new Set(profileNames);
    let removed: string[] = [];
    this.mutate((text) => {
      const result = removeManagedWhere(text, (name) => names.has(name));
      removed = result.removed;
      return result.text;
    });
    return removed;
  }

  removeAllManaged(): string[] {
    let removed: string[] = [];
    this.mutate((text) => {
      const result = removeAllManagedProfiles(text);
      removed = result.removed;
      return result.text;
    });
    return removed;
  }

  private mutate(change: (text: string) => string): void {
    const current = readTextFileSync(this.filePath);
    const next = change(current);
    if (next !== current) writeFileAtomicSync(this.filePath, next);
  }
}
