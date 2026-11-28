import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IpcChannels } from '../shared/ipc';
import type { AppSnapshot, RendererApi } from '../shared/types';

/**
 * The only bridge between the UI and the main process: a fixed set of functions. The renderer
 * gets no access to `ipcRenderer`, Node.js or Electron APIs.
 */
const api: RendererApi = {
  getSnapshot: () => ipcRenderer.invoke(IpcChannels.getSnapshot),
  onSnapshot: (listener) => {
    const handler = (_event: IpcRendererEvent, snapshot: AppSnapshot): void => listener(snapshot);
    ipcRenderer.on(IpcChannels.snapshot, handler);
    return () => ipcRenderer.removeListener(IpcChannels.snapshot, handler);
  },

  addIdentityCenter: (input) => ipcRenderer.invoke(IpcChannels.addIdentityCenter, input),
  updateIdentityCenter: (id, input) =>
    ipcRenderer.invoke(IpcChannels.updateIdentityCenter, id, input),
  removeIdentityCenter: (id) => ipcRenderer.invoke(IpcChannels.removeIdentityCenter, id),

  signIn: (id) => ipcRenderer.invoke(IpcChannels.signIn, id),
  cancelSignIn: (id) => ipcRenderer.invoke(IpcChannels.cancelSignIn, id),
  openVerificationPage: (id) => ipcRenderer.invoke(IpcChannels.openVerificationPage, id),
  copyVerificationLink: (id) => ipcRenderer.invoke(IpcChannels.copyVerificationLink, id),
  signOut: (id) => ipcRenderer.invoke(IpcChannels.signOut, id),
  reloadAccounts: (id) => ipcRenderer.invoke(IpcChannels.reloadAccounts, id),

  setProfileEnabled: (ref, enabled) =>
    ipcRenderer.invoke(IpcChannels.setProfileEnabled, ref, enabled),
  renameProfile: (ref, name) => ipcRenderer.invoke(IpcChannels.renameProfile, ref, name),
  copyProfileName: (ref) => ipcRenderer.invoke(IpcChannels.copyProfileName, ref),
  disableAllProfiles: () => ipcRenderer.invoke(IpcChannels.disableAllProfiles),

  updateSettings: (patch) => ipcRenderer.invoke(IpcChannels.updateSettings, patch),
  openReleasePage: () => ipcRenderer.invoke(IpcChannels.openReleasePage),
};

contextBridge.exposeInMainWorld('api', api);
