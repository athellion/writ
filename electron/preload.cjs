// The page's only way to the rest of Writ (window.writ).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (fn) => {
  const h = (_e, data) => fn(data);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.off(channel, h);
};

// Asked by Writ once the window is shown (still cloaked): answer once the page is the window's size
// (a maximized window may still be catching up) and has then drawn three real frames, told apart by
// their timestamps. (0.2.3 counted two callbacks, which can come in the same instant, before anything
// reached the screen: its answers came after 20 ms, less than two frames.) What it saw goes in the diary.
ipcRenderer.on('reveal', (_e, size) => {
  const started = performance.now();
  const sized = () => !size || (Math.abs(window.innerWidth - size.w) <= 1 && Math.abs(window.innerHeight - size.h) <= 1);
  const stamps = [];
  const frame = (t) => {
    if (!sized() && performance.now() - started < 400) return requestAnimationFrame(frame);
    if (!stamps.length || t > stamps[stamps.length - 1] + 1) stamps.push(t);
    if (stamps.length < 3) return requestAnimationFrame(frame);
    ipcRenderer.send('doc:revealed', { frames: stamps.map((x) => Math.round(x - started)), size: [window.innerWidth, window.innerHeight] });
  };
  requestAnimationFrame(frame);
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
  // pictures: one chosen from a file (its bytes, and how a Markdown document writes where it is), and
  // where dropped picture files are, written for a Markdown document
  pickPicture: () => ipcRenderer.invoke('pic:pick'),
  pictureAddresses: (files) => ipcRenderer.invoke('pic:where', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  // Export as PDF: the document as Writ lays it out on A4 (or, in the Word view, as Word laid it out)
  exportPdf: (opts) => ipcRenderer.invoke('doc:pdf', opts),
  // the Word file as it is on disk, for the "as Word" view
  original: () => ipcRenderer.invoke('doc:original'),
  // focus mode: the window fills the screen, with nothing but the writing
  setFocusMode: (on) => ipcRenderer.invoke('win:focus', on),
  onFocusMode: on('focus-mode'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  onAskClose: on('doc:ask-close'),
  onDisk: on('doc:disk'),
  onSettings: on('settings'),
});
