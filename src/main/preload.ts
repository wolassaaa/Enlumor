import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge } from '../shared/model';
const bridge: Bridge = {
  getEditingCapabilities: () => ipcRenderer.invoke('editing:capabilities'),
  activateEditingDocument: (id) => ipcRenderer.invoke('editing:activate', id),
  getEditingView: (id) => ipcRenderer.invoke('editing:view', id),
  getEditingViewDelta: (v) => ipcRenderer.invoke('editing:view-delta', v),
  prepareEditingPage: (v) => ipcRenderer.invoke('editing:page', v),
  prepareEditingAnchor: (v) => ipcRenderer.invoke('editing:anchor', v),
  executeUserEdit: (v) => ipcRenderer.invoke('editing:execute', v),
  cancelUserEdit: (v) => ipcRenderer.invoke('editing:cancel', v),
  getUserEditReceipt: (v) => ipcRenderer.invoke('editing:receipt', v),
  reanchorLegacy: (v) => ipcRenderer.invoke('editing:legacy-reanchor', v),
  getSavedSurfingProgress: (context) => ipcRenderer.invoke('surfing:progress:get', context),
  saveSurfingProgress: (input) => ipcRenderer.invoke('surfing:progress:save', input),
  askSurfing: (input) => ipcRenderer.invoke('surfing:ask', input),
  prepareSurfing: (id) => ipcRenderer.invoke('surfing:prepare', id),
  generateSurfingRoute: (input) => ipcRenderer.invoke('surfing:route', input),
  explainSurfingStop: (input) => ipcRenderer.invoke('surfing:explain', input),
  cancelSurfing: (context) => ipcRenderer.invoke('surfing:cancel', context),
  deactivateSurfing: (context) => ipcRenderer.invoke('surfing:deactivate', context),
  assistSelection: (input) => ipcRenderer.invoke('selection:assist', input),
  cancelSelectionAssist: (id) => ipcRenderer.invoke('selection:cancel', id),
  getCitation: (id) => ipcRenderer.invoke('citation:get', id),
  saveCitation: (input) => ipcRenderer.invoke('citation:save', input),
  lookupCitation: (input) => ipcRenderer.invoke('citation:lookup', input),
  translatePage: (input) => ipcRenderer.invoke('page:translate', input),
  onSurfingText: (handler) => {
    const listener = (_event: unknown, event: import('./surfing-runtime').SurfingRuntimeEvent) => handler(event);
    ipcRenderer.on('surfing:text', listener);
    return () => ipcRenderer.removeListener('surfing:text', listener);
  },
  onAppBackground: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('app:background', listener);
    return () => ipcRenderer.removeListener('app:background', listener);
  },
  getRunLog: () => ipcRenderer.invoke('runlog:info'),
  openRunLogFolder: () => ipcRenderer.invoke('runlog:open'),
  clearRunLog: () => ipcRenderer.invoke('runlog:clear'),
  listAiProfiles: () => ipcRenderer.invoke('ai:profiles:list'),
  saveAiProfile: (input) => ipcRenderer.invoke('ai:profiles:save', input),
  deleteAiProfile: (id) => ipcRenderer.invoke('ai:profiles:delete', id),
  testAiProfile: (id) => ipcRenderer.invoke('ai:profiles:test', id),
  listAiModels: (id) => ipcRenderer.invoke('ai:profiles:models', id),
  discoverAiModels: (input) => ipcRenderer.invoke('ai:models:discover', input),
  getBenchmark: (id) => ipcRenderer.invoke('benchmark:get', id),
  getLayout: () => ipcRenderer.invoke('layout:get'),
  saveLayout: (layout) => ipcRenderer.invoke('layout:save', layout),
  getTabs: () => ipcRenderer.invoke('tabs:get'),
  saveTabs: (session) => ipcRenderer.invoke('tabs:save', session),
  openDocument: () => ipcRenderer.invoke('document:open'),
  restoreDocument: (id) => ipcRenderer.invoke('document:restore', id),
  rebindDocument: (id) => ipcRenderer.invoke('document:rebind', id),
  listDocuments: () => ipcRenderer.invoke('document:list'),
  getAnnotations: (id) => ipcRenderer.invoke('annotation:list', id),
  applyAnnotationChange: (change) => ipcRenderer.invoke('annotation:change', change),
  saveReadingState: (state) => ipcRenderer.invoke('reading:save', state),
  exportAnnotatedPdf: (id) => ipcRenderer.invoke('document:export', id),
  onFlush: (handler) => {
    const listener = async () => {
      try {
        await handler();
        ipcRenderer.send('reading:flushed', true);
      } catch {
        ipcRenderer.send('reading:flushed', false);
      }
    };
    ipcRenderer.on('reading:flush', listener);
    return () => ipcRenderer.removeListener('reading:flush', listener);
  },
};
contextBridge.exposeInMainWorld('enlumor', bridge);
