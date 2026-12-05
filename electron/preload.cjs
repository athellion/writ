// The page's only way to the rest of Writ (window.writ).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (fn) => {
  const h = (_e, data) => fn(data);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.off(channel, h);
};

// Asked by Writ once the window is shown (still cloaked): answer once the page is the window's size
// (a maximized window may still be catching up) and has then drawn two frames, so the window is made
// visible only with the document drawn at its full size (no white flash).
ipcRenderer.on('reveal', (_e, size) => {
  const started = performance.now();
  const sized = () => !size || (Math.abs(window.innerWidth - size.w) <= 1 && Math.abs(window.innerHeight - size.h) <= 1);
  const wait = () => {
    if (sized() || performance.now() - started > 400) {
      requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send('doc:revealed')));
    } else requestAnimationFrame(wait);
  };
  wait();
});

contextBridge.exposeInMainWorld('writ', {
  ready: () => ipcRenderer.send('doc:ready'),
  init: () => ipcRenderer.invoke('doc:init'),
  changed: (dirty) => ipcRenderer.send('doc:changed', dirty),
  touched: () => ipcRenderer.send('doc:touched'),
  save: (opts) => ipcRenderer.invoke('doc:save', opts),
  exportDocx: (json, title = '') => ipcRenderer.invoke('doc:export', { json, title }),
  setKind: (kind) => ipcRenderer.send('doc:kind', kind),
  close: () => ipcRenderer.send('doc:close'),
  kept: () => ipcRenderer.send('doc:kept'),
  requestClose: () => ipcRenderer.send('doc:request-close'),
  newDoc: () => ipcRenderer.send('doc:new'),
  open: () => ipcRenderer.invoke('doc:open'),
  showInFolder: () => ipcRenderer.invoke('doc:showInFolder'),
  openLink: (href) => ipcRenderer.invoke('link:open', href),
  dropFiles: (files) => ipcRenderer.send('doc:drop', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  onAskClose: on('doc:ask-close'),
  onDisk: on('doc:disk'),
  onSettings: on('settings'),
});
