// Writ: Bjørnar's own writing app. The main process: one window per document, reading and writing
// Word files (electron/docx-read.cjs, electron/docx-write.cjs) and Markdown files (exactly as they
// were: electron/textfile.cjs, as in Jot), and asking before a document with unsaved changes is closed.
// Each window is one of two kinds: a Word document ("docx", the document editor) or a Markdown
// document ("md", Markdown mode).
//
// Writ runs as one program however many documents are open: double-clicking another .docx (with
// "Open with → Writ") while Writ is running opens it in a new window of the same Writ. When the last
// window closes, Writ ends. Like Jot, it keeps nothing between runs: it opens blank and fresh.
const { app, BrowserWindow, ipcMain, dialog, nativeTheme, shell, Menu, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { readDocx } = require('./docx-read.cjs');
const { writeDocx } = require('./docx-write.cjs');
const { pdfOf } = require('./pdf.cjs');
const T = require('./textfile.cjs');

const E2E = !!process.env.WRIT_E2E;
process.on('uncaughtException', (e) => log('error:', e.stack || e.message));
process.on('unhandledRejection', (e) => log('error:', (e && e.stack) || String(e)));
if (process.env.WRIT_USER_DATA) app.setPath('userData', process.env.WRIT_USER_DATA);
const isWin = process.platform === 'win32';
// The pure white flash Electron's windows can show when minimised and restored on Windows: drawing
// through Direct3D 9 stops it (found for Focal, FAMILY.md section 7).
if (isWin) app.commandLine.appendSwitch('use-angle', 'd3d9');
// Chromium stops drawing a window it thinks is covered, and a cloaked window (see cloak() below) can
// look covered to it: then the page never draws, the safety net uncloaks a blank window, and it flashes
// white. Turned off, as in Focal (0.9.3). (Any other feature to turn off goes in this same line.)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// ---------- a small diary (%APPDATA%\Writ\writ.log), for finding out what happened ----------
function log(...parts) {
  try {
    const line = `${new Date().toISOString()}  ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
    const f = path.join(app.getPath('userData'), 'writ.log');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (fs.existsSync(f) && fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + '.old');
    fs.appendFileSync(f, line);
  } catch {}
}

// ---------- settings (%APPDATA%\Writ\settings.json) ----------
const DEFAULTS = {
  theme: 'system', // system | light | dark
  outline: true, // the outline beside the page
  outlineWidth: 248, // its width, dragged by its edge (0.3.2)
  darkPages: true, // in the dark look, the Word view's pages dark too (0.3.2, his wish)
  nightPage: 'paper', // the night page: warm dark paper, or The Scriptorium's slate ('slate', his choice)
  bounds: null, // where the last window was (its size and place when not maximized), for the next new one
  maximized: false, // whether it was maximized: the next window opens maximized too
  lastFolder: null,
  pictureFolder: null, // where the last picture was chosen from
};
let settings = { ...DEFAULTS };
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try {
    settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch {
    settings = { ...DEFAULTS };
  }
  nativeTheme.themeSource = settings.theme;
}
// (moving, resizing and maximizing write the settings a moment after it settles, not on every step)
let saveTimer;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSettings, 600);
}
function saveSettings() {
  clearTimeout(saveTimer);
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile() + '.tmp', JSON.stringify(settings, null, 2));
    fs.renameSync(settingsFile() + '.tmp', settingsFile());
  } catch (e) {
    log('settings not saved:', e.message);
  }
}
const OUTLINE_MIN = 180;
const OUTLINE_MAX = 640;
const outlineWidth = () => Math.round(Math.min(OUTLINE_MAX, Math.max(OUTLINE_MIN, Number(settings.outlineWidth) || 248)));
const publicSettings = () => ({ theme: settings.theme, outline: settings.outline, outlineWidth: outlineWidth(), darkPages: settings.darkPages !== false, nightPage: settings.nightPage === 'slate' ? 'slate' : 'paper', dark: nativeTheme.shouldUseDarkColors });

// ---------- the documents, one window each ----------
// id → { win, id, path, dirty, initial, savedHash, left, closing, watcher }
const docs = new Map();
const newId = () => crypto.randomBytes(6).toString('hex');
const nameOf = (d) => (d.path ? path.basename(d.path) : 'Untitled');
const hash = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
const isDocx = (f) => /\.docx$/i.test(f || '');
const isMd = (f) => /\.(md|markdown|mdown|mkd)$/i.test(f || '');
const describeForm = (form) => ({ ...form, encodingLabel: T.encodingLabel(form), eolLabel: T.EOL_NAMES[form.eol] });

// the window's own colour before the page draws, and the colour of Windows' buttons in the title bar:
// the night-studio desk and its chalk, by day and by night alike (1.0, The Scriptorium's look)
function colours() {
  return { bg: '#171a22', symbol: '#ddd5c4' };
}
const titleOf = (d) => `${d.dirty ? '• ' : ''}${nameOf(d)} — Writ`;

// Cloaking: Windows' own way of keeping a window on screen and drawn while nobody can see it (DWM
// cloaking, through koffi), used to hide Windows' blank first frame (Focal 0.9.4). Never setOpacity:
// Electron makes a see-through window "layered" for good, and layered windows flash when minimized.
let dwmSet = null;
if (isWin) {
  try {
    const koffi = require('koffi');
    dwmSet = koffi.load('dwmapi.dll').func('long __stdcall DwmSetWindowAttribute(intptr_t hwnd, uint32_t attr, _In_ int *value, uint32_t size)');
  } catch (e) {
    log('cloaking unavailable: ' + e.message);
  }
}
const DWMWA_CLOAK = 13;
function cloak(w, on) {
  if (!dwmSet || w.isDestroyed()) return false;
  try {
    const h = w.getNativeWindowHandle();
    const hwnd = h.length >= 8 ? h.readBigInt64LE(0) : BigInt(h.readInt32LE(0));
    const r = dwmSet(hwnd, DWMWA_CLOAK, [on ? 1 : 0], 4);
    if (r !== 0) log(`cloak ${on ? 'on' : 'off'} refused (${r})`);
    return r === 0;
  } catch (e) {
    log('cloak failed: ' + e.message);
    return false;
  }
}
// The page has drawn the document in the shown window (or the safety net ran out): uncloaked.
// The window stays cloaked at least this long after being shown, whatever the page says: Windows needs a
// moment to get the first picture of a newly shown (and newly maximized) window onto the screen (0.2.4).
const HOLD_MS = 150;
function revealed(d, how, seen) {
  if (!d.win || d.win.isDestroyed() || !d.revealTimer) return;
  const wait = HOLD_MS - (Date.now() - d.revealAt);
  if (how === 'drawn' && wait > 0) {
    clearTimeout(d.revealHold);
    d.revealHold = setTimeout(() => revealed(d, how, seen), wait);
    return;
  }
  clearTimeout(d.revealTimer);
  d.revealTimer = null;
  if (d.win.cloaked) d.win.cloaked = !cloak(d.win, false);
  d.revealedHow = how;
  d.revealedMs = Date.now() - d.revealAt;
  d.revealedSeen = seen || null;
  log('window visible', `(${how}, ${Date.now() - d.revealAt} ms)`, seen ? `frames at ${seen.frames.join('/')} ms, page ${seen.size.join('×')}` : '');
}

// The window in front (the one a new window takes after), if any.
const frontWindow = () => BrowserWindow.getFocusedWindow() || [...docs.values()].map((d) => d.win).filter((w) => w && !w.isDestroyed()).pop();

// Where a new window goes: a little below and to the right of the window in front, kept on screen.
// (Its size and place when not maximized; whether it opens maximized is decided in openDoc.)
function nextBounds() {
  const W = 1180, H = 860;
  const front = frontWindow();
  let b = front ? front.getNormalBounds() : settings.bounds || null;
  if (front) b = { ...b, x: b.x + 28, y: b.y + 28 };
  const area = screen.getDisplayMatching(b || { x: 0, y: 0, width: W, height: H }).workArea;
  if (!b) b = { width: Math.min(W, area.width), height: Math.min(H, area.height), x: 0, y: 0 };
  if (!front && !settings.bounds) {
    b.x = Math.round(area.x + (area.width - b.width) / 2);
    b.y = Math.round(area.y + (area.height - b.height) / 2);
  }
  b.width = Math.min(b.width, area.width);
  b.height = Math.min(b.height, area.height);
  if (b.x + b.width > area.x + area.width || b.y + b.height > area.y + area.height || b.x < area.x || b.y < area.y) {
    b.x = area.x + 40;
    b.y = area.y + 40;
  }
  return b;
}

async function readFile(file) {
  const buf = fs.readFileSync(file);
  if (isMd(file)) {
    const got = T.decode(buf);
    return { kind: 'md', text: got.text, form: { encoding: got.encoding, bom: got.bom, eol: got.eol }, left: [], hash: hash(buf) };
  }
  const got = await readDocx(buf);
  return { kind: 'docx', ...got, hash: hash(buf) };
}

// A document's folder as a file address (a Markdown document's pictures are found from there).
const baseOf = (d) => (d.path ? pathToFileURL(path.dirname(d.path) + path.sep).href : null);
// How a Markdown document writes where a picture is: relative to the document's own folder when it's
// saved and the picture is on the same drive (as other Markdown programs do), else the whole path.
function pictureAddress(d, file) {
  if (d.path) {
    const rel = path.relative(path.dirname(d.path), file);
    if (rel && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  }
  return file;
}

// Opens a window for a document: { file } to open a .docx, or nothing for a new, empty one.
async function openDoc({ file = null } = {}) {
  if (file) {
    const open = [...docs.values()].find((d) => d.path && path.resolve(d.path).toLowerCase() === path.resolve(file).toLowerCase());
    if (open) {
      if (open.win.isMinimized()) open.win.restore();
      open.win.show();
      open.win.focus();
      return open;
    }
  }
  const d = { id: newId(), path: file || null, dirty: false, kind: 'docx', initial: { html: '' }, form: { ...T.NEW_FORM }, left: [] };
  if (file) {
    if (!isDocx(file) && !isMd(file)) {
      dialog.showMessageBox({ type: 'info', message: `Writ opens Word documents (.docx) and Markdown documents (.md).`, detail: `${path.basename(file)} isn't one.`, buttons: ['OK'] });
      return null;
    }
    try {
      const got = await readFile(file);
      d.kind = got.kind;
      d.initial = got.kind === 'md' ? { text: got.text } : { html: got.html };
      if (got.form) d.form = got.form;
      d.left = got.left;
      d.savedHash = got.hash;
      // his rule: a Word file with formatting of its own opens as Word lays it out (read-only)
      d.formatted = !!got.formatted;
      d.why = got.why || [];
    } catch (e) {
      log('could not open', file, e.message);
      dialog.showMessageBox({ type: 'warning', message: `${path.basename(file)} couldn't be opened.`, detail: e.message, buttons: ['OK'] });
      return null;
    }
  }
  const b = nextBounds();
  // maximized like the window in front, or (the first window) like the last window was
  const front = frontWindow();
  d.maximize = front ? front.isMaximized() : !!settings.maximized;
  const c = colours();
  d.win = new BrowserWindow({
    ...b,
    minWidth: 640,
    minHeight: 420,
    show: false,
    title: titleOf(d),
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: c.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: c.symbol, height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  d.win.docId = d.id;
  docs.set(d.id, d);
  // No white flash (as Focal, FAMILY.md section 7): the window waits out of sight until the page has
  // put the document in (writ.ready). Then it's shown cloaked, maximized if it should be, and
  // uncloaked only once the page has drawn twice in the shown window (reveal → revealed), so Windows'
  // blank first frame never shows. Safety nets: shown anyway 1.5 s after the page has loaded, or after
  // 4 s, so a window never stays hidden (Jot 0.9.1).
  d.show = (why) => {
    if (d.win.isDestroyed() || d.shown) return;
    d.shown = why;
    d.win.cloaked = cloak(d.win, true);
    if (d.maximize) d.win.maximize(); // (which also shows it)
    d.win.show();
    log('window shown', `(${why})`);
    clearTimeout(d.revealTimer);
    d.revealAt = Date.now();
    d.revealTimer = setTimeout(() => revealed(d, 'timer'), 1000);
    // the page answers once it has drawn at this size (the window's inside, maximized or not)
    const [w, h] = d.win.getContentSize();
    d.win.webContents.send('reveal', { w, h });
  };
  d.win.webContents.once('did-finish-load', () => setTimeout(() => d.show('loaded'), 1500));
  setTimeout(() => d.show('waited'), 4000);
  d.win.webContents.on('render-process-gone', (_e, x) => log('page stopped', x.reason, x.exitCode));
  d.win.webContents.on('preload-error', (_e, p, err) => log('preload error', err.message));
  d.win.webContents.on('console-message', (_e, level, message) => level >= 2 && log('page says:', message));
  d.win.on('page-title-updated', (e) => e.preventDefault());
  d.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  d.win.webContents.on('will-navigate', (e) => e.preventDefault());
  d.win.webContents.on('context-menu', (_e, p) => contextMenu(d, p));
  d.win.on('close', (e) => {
    if (quitting || d.closing) return;
    if (d.dirty) {
      e.preventDefault();
      d.win.webContents.send('doc:ask-close');
    }
  });
  d.win.on('closed', () => {
    saveSettings();
    unwatch(d);
    docs.delete(d.id);
  });
  // Remembered for the next window, and the next time Writ starts: the window's size and place (as it
  // is when not maximized), and whether it's maximized.
  for (const ev of ['move', 'resize']) {
    d.win.on(ev, () => {
      if (d.win.isMinimized() || d.win.isMaximized() || d.win.isFullScreen()) return;
      settings.bounds = d.win.getNormalBounds();
      saveSoon();
    });
  }
  d.win.on('leave-full-screen', () => {
    if (!d.focusMode) return;
    d.focusMode = false;
    if (isWin) d.win.setTitleBarOverlay({ color: '#00000000', symbolColor: colours().symbol, height: 40 });
    d.win.webContents.send('focus-mode', false);
  });
  d.win.on('maximize', () => {
    settings.maximized = true;
    saveSoon();
  });
  d.win.on('unmaximize', () => {
    settings.maximized = false;
    settings.bounds = d.win.getNormalBounds();
    saveSoon();
  });
  if (process.env.WRIT_DEV_URL) d.win.loadURL(process.env.WRIT_DEV_URL);
  else d.win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  watch(d);
  log('opened', d.path || '(new document)', d.left.length ? { left: d.left } : '', d.formatted ? { 'as Word': d.why } : '');
  return d;
}

function docOf(e) {
  const w = BrowserWindow.fromWebContents(e.sender);
  return w ? docs.get(w.docId) : null;
}
function refreshTitle(d) {
  if (d.win && !d.win.isDestroyed()) d.win.setTitle(titleOf(d));
}

// ---------- the file changing on disk while it's open ----------
function watch(d) {
  unwatch(d);
  if (!d.path) return;
  try {
    d.watcher = fs.watch(d.path, () => {
      clearTimeout(d.watchTimer);
      d.watchTimer = setTimeout(() => changedOnDisk(d), 400);
    });
    d.watcher.on('error', () => {});
  } catch {}
}
function unwatch(d) {
  try {
    d.watcher?.close();
  } catch {}
  d.watcher = null;
}
async function changedOnDisk(d) {
  if (!d.path || !d.win || d.win.isDestroyed()) return;
  let got;
  try {
    const buf = fs.readFileSync(d.path);
    if (hash(buf) === d.savedHash) return; // our own save
    got = await readFile(d.path);
    if (got.kind !== d.kind) return;
  } catch {
    return; // (gone, or being written; a later change will tell)
  }
  d.savedHash = got.hash;
  d.left = got.left;
  if (got.form && !d.dirty) d.form = got.form;
  d.formatted = !!got.formatted;
  d.win.webContents.send('doc:disk', { html: got.html, text: got.text, left: got.left, formatted: d.formatted, replace: !d.dirty });
}

// ---------- talking to the page ----------
ipcMain.on('doc:ready', (e) => {
  const d = docOf(e);
  if (d) d.show('drawn');
});
ipcMain.on('doc:revealed', (e, seen) => {
  const d = docOf(e);
  if (d) revealed(d, 'drawn', seen);
});
ipcMain.handle('doc:init', (e) => {
  const d = docOf(e);
  if (!d) return null;
  return { id: d.id, path: d.path, name: nameOf(d), kind: d.kind, html: d.initial.html, text: d.initial.text, form: describeForm(d.form), left: d.left, formatted: !!d.formatted, base: baseOf(d), settings: publicSettings(), version: app.getVersion() };
});

ipcMain.on('doc:changed', (e, dirty) => {
  const d = docOf(e);
  if (!d || d.dirty === dirty) return;
  d.dirty = dirty;
  refreshTitle(d);
});

function suggestName(title) {
  return String(title || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').slice(0, 60).trim() || 'Untitled';
}

// Saves the document. `kind` is what it's saved as: "docx" (from the editor's JSON) or "md" (the
// Markdown text, in the file's own encoding and line endings). "as" (Save as…, a document without a
// file yet, or a document changing kind) asks where. `title`: its first heading or line, for the
// suggested file name.
const KINDS = {
  docx: { ext: 'docx', filter: { name: 'Word document', extensions: ['docx'] } },
  md: { ext: 'md', filter: { name: 'Markdown document', extensions: ['md'] } },
  pdf: { ext: 'pdf', filter: { name: 'PDF', extensions: ['pdf'] } },
};
async function askWhere(d, kind, title, copy) {
  const k = KINDS[kind];
  const base = d.path ? path.basename(d.path, path.extname(d.path)) + (copy ? ' (copy)' : '') : suggestName(title);
  const dir = d.path ? path.dirname(d.path) : settings.lastFolder || app.getPath('documents');
  const r = E2E && process.env.WRIT_SAVE_AS
    ? { canceled: false, filePath: path.join(process.env.WRIT_SAVE_AS, `${base}.${k.ext}`) }
    : await dialog.showSaveDialog(d.win, { title: copy ? 'Save as' : 'Save', defaultPath: path.join(dir, `${base}.${k.ext}`), filters: [k.filter] });
  if (r.canceled || !r.filePath) return null;
  const ok = kind === 'md' ? isMd(r.filePath) : kind === 'pdf' ? /\.pdf$/i.test(r.filePath) : isDocx(r.filePath);
  return ok ? r.filePath : `${r.filePath}.${k.ext}`;
}
ipcMain.handle('doc:save', async (e, { kind = 'docx', json, text, as, title }) => {
  const d = docOf(e);
  if (!d) return { ok: false };
  const switching = kind !== d.kind;
  let file = d.path;
  if (!file || as || switching) {
    file = await askWhere(d, kind, title, as && !switching && !!d.path);
    if (!file) return { ok: false, canceled: true };
  }
  try {
    let bytes, changed = null;
    if (kind === 'md') {
      const out = T.encode(text, switching ? T.NEW_FORM : d.form);
      bytes = out.bytes;
      d.form = out.form;
      changed = out.changed;
    } else bytes = await writeDocx(json, { title, baseDir: d.path ? path.dirname(d.path) : undefined });
    writeSafely(file, bytes);
    d.path = file;
    d.kind = kind;
    d.savedHash = hash(bytes);
    d.dirty = false;
    // what couldn't be brought in belongs to the original file; a file written by Writ has everything
    d.left = [];
    settings.lastFolder = path.dirname(file);
    saveSettings();
    refreshTitle(d);
    watch(d);
    log('saved', file, kind, switching ? '(changed kind)' : '');
    return { ok: true, path: file, name: nameOf(d), kind, form: describeForm(d.form), changed, base: baseOf(d) };
  } catch (err) {
    log('save failed', file, err.message);
    const busy = err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES';
    return { ok: false, error: busy ? 'the file is open in another program (Word?), or Writ isn’t allowed to write there.' : err.message };
  }
});

// Export as a Word document (from Markdown mode): a .docx copy is written; the document itself, and the
// window, stay as they were.
ipcMain.handle('doc:export', async (e, { json, title }) => {
  const d = docOf(e);
  if (!d) return { ok: false };
  const file = await askWhere({ ...d, path: d.path }, 'docx', title, false);
  if (!file) return { ok: false, canceled: true };
  try {
    writeSafely(file, await writeDocx(json, { title, baseDir: d.path ? path.dirname(d.path) : undefined }));
    log('exported', file);
    return { ok: true, path: file, name: path.basename(file) };
  } catch (err) {
    log('export failed', file, err.message);
    return { ok: false, error: err.message };
  }
});

// Written whole to a temporary file beside it and then put in place, so a failed save never leaves a
// half-written document. (Where that isn't allowed, it's written directly.)
function writeSafely(file, bytes) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.writ-${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
    if (e.code === 'ENOENT') throw e;
    fs.writeFileSync(file, bytes);
  }
}

// Export as PDF: a PDF copy beside the document (pdf.cjs lays it out); the document itself is untouched.
ipcMain.handle('doc:pdf', async (e, opts) => {
  const d = docOf(e);
  if (!d) return { ok: false };
  const file = await askWhere(d, 'pdf', opts.title, false);
  if (!file) return { ok: false, canceled: true };
  try {
    const word = opts.word && d.path && isDocx(d.path) ? fs.readFileSync(d.path) : null;
    const { bytes, pages } = await pdfOf({ html: opts.html, word, title: opts.title || nameOf(d), dark: false });
    writeSafely(file, bytes);
    log('exported as PDF', file, `${pages} pages`, word ? '(as Word laid it out)' : '');
    return { ok: true, path: file, name: path.basename(file), pages };
  } catch (err) {
    log('PDF export failed', file, err.stack || err.message);
    const busy = err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES';
    return { ok: false, error: busy ? 'the PDF is open in another program, or Writ isn’t allowed to write there.' : err.message };
  }
});

// The Word file as it is on disk, for the "as Word" view.
ipcMain.handle('doc:original', (e) => {
  const d = docOf(e);
  if (!d?.path || !isDocx(d.path)) return null;
  try {
    return fs.readFileSync(d.path);
  } catch (err) {
    log('could not read for the Word view', d.path, err.message);
    return null;
  }
});

// Pictures: one chosen from a file. The page gets its bytes (a Word document keeps the picture inside
// itself) and, for a Markdown document, how to write where it is.
const PICTURES = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'avif'];
const MIMES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' };
ipcMain.handle('pic:pick', async (e) => {
  const d = docOf(e);
  if (!d) return { ok: false };
  const r = E2E && process.env.WRIT_PICTURE
    ? { canceled: false, filePaths: [process.env.WRIT_PICTURE] }
    : await dialog.showOpenDialog(d.win, {
        title: 'Put in a picture',
        defaultPath: settings.pictureFolder || app.getPath('pictures'),
        properties: ['openFile'],
        filters: [{ name: 'Pictures', extensions: PICTURES }],
      });
  if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
  const file = r.filePaths[0];
  try {
    const ext = path.extname(file).slice(1).toLowerCase();
    settings.pictureFolder = path.dirname(file);
    saveSoon();
    return { ok: true, name: path.basename(file, path.extname(file)), mime: MIMES[ext] || 'image/png', bytes: fs.readFileSync(file), address: pictureAddress(d, file) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
// Picture files dropped on a Markdown document: how it writes where each one is.
ipcMain.handle('pic:where', (e, files) => {
  const d = docOf(e);
  if (!d) return [];
  return files.filter((f) => PICTURES.includes(path.extname(f).slice(1).toLowerCase())).map((f) => ({ name: path.basename(f, path.extname(f)), address: pictureAddress(d, f) }));
});

// Focus mode: the window fills the screen. Windows' own buttons can't be taken away, so they're drawn
// in the page's own colour, out of sight, until focus mode ends.
ipcMain.handle('win:focus', (e, on) => {
  const d = docOf(e);
  if (!d) return false;
  d.focusMode = !!on;
  d.win.setFullScreen(!!on);
  if (isWin) d.win.setTitleBarOverlay({ color: '#00000000', symbolColor: on ? colours().bg : colours().symbol, height: 40 });
  return d.focusMode;
});

ipcMain.on('doc:close', (e) => {
  const d = docOf(e);
  if (!d) return;
  d.closing = true;
  d.win.close();
  if (shuttingDown) askNextUnsaved();
});
// "Cancel" when asked about unsaved changes: the person kept the document, so a shutdown that was
// waiting for it was called off (Windows shows its own "cancel" for that), and nothing more is asked.
ipcMain.on('doc:kept', () => (shuttingDown = false));
ipcMain.on('doc:request-close', (e) => docOf(e)?.win.close());
ipcMain.on('doc:new', () => openDoc());

ipcMain.handle('doc:open', async (e) => {
  const d = docOf(e);
  const r = E2E && process.env.WRIT_OPEN
    ? { canceled: false, filePaths: process.env.WRIT_OPEN.split('|') }
    : await dialog.showOpenDialog(d?.win, {
        title: 'Open',
        defaultPath: d?.path ? path.dirname(d.path) : settings.lastFolder || app.getPath('documents'),
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'Documents', extensions: ['docx', 'md', 'markdown'] },
          { name: 'Word documents', extensions: ['docx'] },
          { name: 'Markdown documents', extensions: ['md', 'markdown'] },
        ],
      });
  if (r.canceled) return false;
  await openFiles(r.filePaths, d);
  return true;
});
ipcMain.on('doc:drop', (e, files) => openFiles(files, docOf(e)));

// Opens files; the first goes into this window if it's an empty, untouched new document.
async function openFiles(files, here) {
  for (const f of files) {
    if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) continue;
    const blank = here && !here.path && !here.dirty && !here.touched;
    if (blank) {
      const old = here;
      here = null;
      const d = await openDoc({ file: f });
      if (d && d !== old && !old.win.isDestroyed()) {
        // it takes the empty window's place: the same size and place, maximized if that was
        d.win.setBounds(old.win.getNormalBounds());
        d.maximize = old.win.isMaximized();
        old.closing = true;
        d.win.once('show', () => !old.win.isDestroyed() && old.win.close());
      }
    } else await openDoc({ file: f });
  }
}
// an untitled document switched between the two kinds (nothing is written until it's saved)
ipcMain.on('doc:kind', (e, kind) => {
  const d = docOf(e);
  if (d && !d.path && KINDS[kind]) d.kind = kind;
});
// the page says when an untitled document has been typed in (so dropping a file opens a new window)
ipcMain.on('doc:touched', (e) => {
  const d = docOf(e);
  if (d) d.touched = true;
});

ipcMain.handle('doc:showInFolder', (e) => {
  const d = docOf(e);
  if (d?.path) shell.showItemInFolder(d.path);
});

// links open in the browser (only web and mail links)
ipcMain.handle('link:open', (_e, href) => {
  if (/^(https?:|mailto:)/i.test(String(href))) shell.openExternal(href);
});

ipcMain.handle('settings:set', (_e, patch) => {
  for (const k of ['theme', 'outline', 'outlineWidth', 'darkPages', 'nightPage']) if (k in patch) settings[k] = patch[k];
  settings.outlineWidth = outlineWidth();
  nativeTheme.themeSource = settings.theme;
  saveSettings();
  for (const d of docs.values()) if (d.win && !d.win.isDestroyed()) d.win.webContents.send('settings', publicSettings());
  return publicSettings();
});

nativeTheme.on('updated', () => {
  const c = colours();
  for (const d of docs.values()) {
    if (!d.win || d.win.isDestroyed()) continue;
    if (isWin) d.win.setTitleBarOverlay({ color: '#00000000', symbolColor: c.symbol, height: 40 });
    d.win.setBackgroundColor(c.bg);
    d.win.webContents.send('settings', publicSettings());
  }
});

// ---------- the right-click menu: the usual ----------
function contextMenu(d, p) {
  const f = p.editFlags;
  Menu.buildFromTemplate([
    { label: 'Cut', role: 'cut', enabled: f.canCut },
    { label: 'Copy', role: 'copy', enabled: f.canCopy },
    { label: 'Paste', role: 'paste', enabled: f.canPaste },
    { label: 'Paste as plain text', role: 'pasteAndMatchStyle', enabled: f.canPaste },
    { type: 'separator' },
    { label: 'Select all', role: 'selectAll' },
  ]).popup({ window: d.win });
}

// ---------- starting, and being started again ----------
function filesIn(argv) {
  return argv.slice(1).filter((a) => !a.startsWith('-') && a !== '.' && fs.existsSync(a) && fs.statSync(a).isFile() && path.resolve(a) !== path.resolve(__dirname, '..') && !/\.(exe|asar)$/i.test(a));
}

let quitting = false;
let shuttingDown = false;
app.on('before-quit', () => (quitting = true));
// Windows signing out or shutting down while a document is unsaved: Writ holds the shutdown (Windows
// shows "Writ is preventing shutdown") and asks about each unsaved document in turn.
function askNextUnsaved() {
  const d = [...docs.values()].find((x) => x.dirty && !x.closing && x.win && !x.win.isDestroyed());
  if (!d) return;
  if (d.win.isMinimized()) d.win.restore();
  d.win.show();
  d.win.focus();
  d.win.webContents.send('doc:ask-close');
}
app.on('query-session-end', (e) => {
  if (![...docs.values()].some((d) => d.dirty)) return;
  e.preventDefault();
  shuttingDown = true;
  log('Windows is ending; asking about unsaved documents first');
  askNextUnsaved();
});
app.on('window-all-closed', () => app.quit());

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const files = filesIn(argv);
    log('opened again with', files.length ? files : '(nothing)');
    if (files.length) openFiles(files, null);
    else openDoc();
  });
  app.setAppUserModelId('no.bjornar.writ');
  Menu.setApplicationMenu(null);
  app.whenReady().then(async () => {
    loadSettings();
    log('starting', app.getVersion(), process.argv.slice(1));
    const files = filesIn(process.argv);
    for (const f of files) await openDoc({ file: f });
    if (!docs.size) await openDoc();
    if (E2E) {
      globalThis.writ = {
        docs: () => [...docs.values()].map((d) => ({ id: d.id, path: d.path, kind: d.kind, dirty: d.dirty, title: d.win?.getTitle(), left: d.left, form: d.form, shown: d.shown || null, revealed: d.revealedHow || null, visibleAfter: d.revealedMs ?? null, seen: d.revealedSeen || null })),
        open: async (f) => (await openDoc({ file: f }))?.id,
        newDoc: async () => (await openDoc()).id,
        win: (id) => docs.get(id)?.win,
        settings: () => settings,
        shutdown: () => {
          const ev = { prevented: false, preventDefault() { this.prevented = true; } };
          app.emit('query-session-end', ev);
          return ev.prevented;
        },
      };
    }
  });
}
