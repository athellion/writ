// Writ end to end: the window remembers its size and whether it's maximized, and an untouched
// document opens as saved. Needs a window manager to maximize, so it runs openbox on its own screen:
//   sudo apt-get install -y openbox
//   npx vite build && node tests/window.cjs
const { _electron } = require('playwright-core');
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeDocx } = require('../electron/docx-write.cjs');

let fails = 0;
const check = (what, cond, got = '') => {
  console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond || got === '' ? '' : `  (got ${JSON.stringify(got)})`));
  if (!cond) fails++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const DISPLAY = ':95';
  const xvfb = spawn('Xvfb', [DISPLAY, '-screen', '0', '1600x1000x24'], { stdio: 'ignore' });
  await wait(800);
  const wm = spawn('openbox', [], { env: { ...process.env, DISPLAY }, stdio: 'ignore' });
  await wait(800);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'writ-win-'));
  const data = path.join(root, 'data');
  const env = { ...process.env, DISPLAY, WRIT_E2E: '1', WRIT_USER_DATA: data };
  const launch = (files = []) => _electron.launch({ args: [path.join(__dirname, '..'), '--no-sandbox', ...files], env });
  const settings = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'));
  const p = (s) => ({ type: 'paragraph', content: [{ type: 'text', text: s }] });
  // Word documents that end with a list, a heading or a table, as many real ones do
  const files = {};
  const docs = {
    'ends with a list': [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Minutes' }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [p('one')] }, { type: 'listItem', content: [p('two')] }] }],
    'ends with a heading': [p('Text'), { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Next' }] }],
    'ends with a table': [p('Text'), { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, rowspan: 1 }, content: [p('A')] }] }, { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [p('1')] }] }] }],
  };
  for (const [k, content] of Object.entries(docs)) {
    files[k] = path.join(root, `${k}.docx`);
    fs.writeFileSync(files[k], await writeDocx({ type: 'doc', content }));
  }

  // ---- an untouched document opens as saved, and closes without asking ----
  for (const [k, f] of Object.entries(files)) {
    const app = await launch([f]);
    const w = await app.firstWindow();
    await w.waitForSelector('.ProseMirror');
    await wait(700);
    const d = (await app.evaluate(() => globalThis.writ.docs()))[0];
    if (k === 'ends with a list') {
      // no white flash: shown only once the page had put the document in, and uncloaked once drawn
      check('the window is shown once the page has the document in (not by a safety net)', d.shown === 'drawn', d.shown);
      check('…and made visible once the page has drawn in the shown window', d.revealed === 'drawn', d.revealed);
      const f = d.seen?.frames || [];
      check('…after three real frames, each later than the one before', f.length === 3 && f[0] < f[1] && f[1] < f[2], f);
      check('…and never sooner than 150 ms after it was shown (Windows needs that moment)', d.visibleAfter >= 150, d.visibleAfter);
    }
    check(`a Word document that ${k} opens as saved`, !d.dirty && !(await w.locator('.top .dot').count()));
    const closed = app.waitForEvent('close').catch(() => {});
    await w.evaluate(() => window.writ.requestClose()).catch(() => {});
    await Promise.race([closed, wait(2500)]);
    const still = await app.evaluate(() => globalThis.writ.docs().length).catch(() => 0);
    check('…and closes without asking to save', still === 0);
    if (still) await app.close();
  }
  // …and after clicking about in it, still nothing to save
  {
    const app = await launch([files['ends with a list']]);
    const w = await app.firstWindow();
    await w.waitForSelector('.ProseMirror');
    await w.locator('.writ-doc li').last().click();
    await w.keyboard.press('End');
    await w.keyboard.press('ArrowDown');
    await w.keyboard.press('Control+End');
    await wait(500);
    check('clicking and moving the cursor about changes nothing', !(await app.evaluate(() => globalThis.writ.docs()))[0].dirty);
    await app.close();
  }

  // ---- the window: maximized is remembered ----
  let app = await launch([files['ends with a list']]);
  let w = await app.firstWindow();
  await w.waitForSelector('.ProseMirror');
  await wait(500);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
  await wait(1200);
  check('maximizing a window is noted in the settings', settings().maximized === true, settings());
  const second = await app.evaluate(async (_e, f) => await globalThis.writ.open(f), files['ends with a heading']);
  await wait(1500);
  check('a document opened next to a maximized one opens maximized', await app.evaluate(({ BrowserWindow }, id) => globalThis.writ.win(id).isMaximized(), second));
  await app.close();

  app = await launch([files['ends with a table']]);
  w = await app.firstWindow();
  await w.waitForSelector('.ProseMirror');
  await wait(1200);
  check('the next time Writ starts, its window opens maximized', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()));
  {
    const d = (await app.evaluate(() => globalThis.writ.docs()))[0];
    check('…shown by the page\'s own signal, and made visible once drawn at the maximized size', d.shown === 'drawn' && d.revealed === 'drawn', [d.shown, d.revealed]);
    check('Chromium keeps drawing a window it thinks is covered (as Focal)', await app.evaluate(({ app }) => app.commandLine.getSwitchValue('disable-features').includes('CalculateNativeWinOcclusion')));
  }
  await app.close();

  // a new empty window, and a file then opened into it with Open… (it takes the empty window's place)
  app = await _electron.launch({ args: [path.join(__dirname, '..'), '--no-sandbox'], env: { ...env, WRIT_OPEN: files['ends with a list'] } });
  w = await app.firstWindow();
  await w.waitForSelector('.ProseMirror');
  await wait(1200);
  check('an empty new window opens maximized too', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()));
  {
    const d = (await app.evaluate(() => globalThis.writ.docs()))[0];
    check('…and a new document is shown by the page\'s own signal too (0.2.2 waited for the safety net)', d.shown === 'drawn' && d.revealed === 'drawn', [d.shown, d.revealed]);
  }
  await w.evaluate(() => window.writ.open());
  await wait(2500);
  const opened = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed()).map((x) => ({ max: x.isMaximized(), title: x.getTitle() })));
  check('…and a file opened into it with Open… is maximized as well', opened.length === 1 && opened[0].max && /ends with a list/.test(opened[0].title), opened);
  await app.close();

  // ---- the window: its size and place when not maximized ----
  app = await launch([files['ends with a list']]);
  w = await app.firstWindow();
  await w.waitForSelector('.ProseMirror');
  await wait(800);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
  });
  await wait(800);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 120, y: 90, width: 1000, height: 700 }));
  await wait(1200);
  const s = settings();
  check('un-maximizing is noted too', s.maximized === false, s);
  check('…and the window\'s size and place are written down as it\'s moved', s.bounds && s.bounds.width === 1000 && s.bounds.height === 700, s.bounds);
  await app.close();
  app = await launch([files['ends with a heading']]);
  w = await app.firstWindow();
  await w.waitForSelector('.ProseMirror');
  await wait(1000);
  const b = await app.evaluate(({ BrowserWindow }) => ({ ...BrowserWindow.getAllWindows()[0].getBounds(), max: BrowserWindow.getAllWindows()[0].isMaximized() }));
  check('the next time, it opens that size, in that place, not maximized', !b.max && b.width === 1000 && b.height === 700 && Math.abs(b.x - 120) <= 2 && Math.abs(b.y - 90) <= 30, b);
  await app.close();

  wm.kill();
  xvfb.kill();
  try {
    execSync(`pkill -f "Xvfb ${DISPLAY}"`);
  } catch {}
  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
