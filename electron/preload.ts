import { contextBridge, ipcRenderer } from 'electron';

const names = ['list', 'write', 'read', 'remove', 'showPdf', 'setCurrent', 'installClaudeExtension', 'saveKey', 'copyText', 'readText'] as const;

contextBridge.exposeInMainWorld('marginaliaDesktop', {
  kind: 'desktop',
  folderName: 'Documents, in a folder named Marginalia',
  ...Object.fromEntries(names.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)])),
});
