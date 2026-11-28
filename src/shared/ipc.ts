/** IPC channel names. Kept in one place so main and preload cannot drift apart. */
export const IpcChannels = {
  getSnapshot: 'app:get-snapshot',
  snapshot: 'app:snapshot',
  addIdentityCenter: 'ic:add',
  updateIdentityCenter: 'ic:update',
  removeIdentityCenter: 'ic:remove',
  signIn: 'ic:sign-in',
  cancelSignIn: 'ic:cancel-sign-in',
  openVerificationPage: 'ic:open-verification',
  copyVerificationLink: 'ic:copy-verification',
  signOut: 'ic:sign-out',
  reloadAccounts: 'ic:reload-accounts',
  setProfileEnabled: 'profile:set-enabled',
  renameProfile: 'profile:rename',
  copyProfileName: 'profile:copy-name',
  disableAllProfiles: 'profile:disable-all',
  updateSettings: 'settings:update',
} as const;
