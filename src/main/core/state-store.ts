import { readTextFileSync, writeFileAtomicSync } from './atomic-file';
import { isValidProfileName } from './credentials-file';
import type { Settings } from '../../shared/types';

/** Non-secret configuration persisted as JSON in the app's user-data directory. */
export interface IdentityCenterConfig {
  id: string;
  label: string;
  startUrl: string;
  region: string;
}

/** A role the user has interacted with: a chosen profile name and whether it is switched on. */
export interface ProfileBinding {
  identityCenterId: string;
  accountId: string;
  roleName: string;
  profileName: string;
  enabled: boolean;
}

export interface PersistedState {
  version: 1;
  identityCenters: IdentityCenterConfig[];
  bindings: ProfileBinding[];
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  clearOnExit: true,
  profileNameTemplate: '{account}-{role}',
  checkForUpdates: true,
};

export function emptyState(): PersistedState {
  return { version: 1, identityCenters: [], bindings: [], settings: { ...DEFAULT_SETTINGS } };
}

const isString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function isIdentityCenter(value: unknown): value is IdentityCenterConfig {
  const v = value as Partial<IdentityCenterConfig> | null;
  return !!v && isString(v.id) && isString(v.label) && isString(v.startUrl) && isString(v.region);
}

function isBinding(value: unknown): value is ProfileBinding {
  const v = value as Partial<ProfileBinding> | null;
  return (
    !!v &&
    isString(v.identityCenterId) &&
    isString(v.accountId) &&
    isString(v.roleName) &&
    isString(v.profileName) &&
    isValidProfileName(v.profileName) &&
    typeof v.enabled === 'boolean'
  );
}

/** Parses persisted state defensively: unknown or malformed entries are dropped, never trusted. */
export function parseState(text: string): PersistedState {
  if (!text.trim()) return emptyState();
  const raw = JSON.parse(text) as Partial<PersistedState>;
  const state = emptyState();
  if (Array.isArray(raw.identityCenters))
    state.identityCenters = raw.identityCenters.filter(isIdentityCenter);
  const knownIds = new Set(state.identityCenters.map((ic) => ic.id));
  if (Array.isArray(raw.bindings)) {
    state.bindings = raw.bindings.filter(isBinding).filter((b) => knownIds.has(b.identityCenterId));
  }
  const settings = raw.settings as Partial<Settings> | undefined;
  if (typeof settings?.clearOnExit === 'boolean') state.settings.clearOnExit = settings.clearOnExit;
  if (typeof settings?.checkForUpdates === 'boolean') {
    state.settings.checkForUpdates = settings.checkForUpdates;
  }
  if (isString(settings?.profileNameTemplate)) {
    state.settings.profileNameTemplate = settings.profileNameTemplate;
  }
  return state;
}

export class StateStore {
  constructor(private readonly filePath: string) {}

  load(): PersistedState {
    try {
      return parseState(readTextFileSync(this.filePath));
    } catch (error) {
      console.error('Could not read saved state, starting fresh:', error);
      return emptyState();
    }
  }

  save(state: PersistedState): void {
    writeFileAtomicSync(this.filePath, JSON.stringify(state, null, 2) + '\n');
  }
}
