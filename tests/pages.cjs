// Writ end to end: pages on the sheet (0.3.4). A long document is shown as A4 pages with a gap between
// them, and Export as PDF breaks its pages in exactly the same places.
// Run: npx vite build && xvfb-run -a -s "-screen 0 1600x1000x24" node tests/pages.cjs
// Screenshots go to /tmp/writ-shots/pg-*.png; look at them. Needs pdfinfo and pdftotext (poppler-utils).
const { _electron } = require('playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

let fails = 0;
const check = (what, cond, got = '') => {
  console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond || got === '' ? '' : `  (got ${JSON.stringify(got)})`));
  if (!cond) fails++;
};
const shots = '/tmp/writ-shots';
fs.mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PITCH = 1122.52 + 28; // a page and the gap after it, on the sheet
const BODY = 1122.52 - 188; // the writing's height on a page

// A made-up report: headings, long paragraphs that run over pages, lists, and a table longer than a page.
const words = 'The board met on Tuesday and went through the budget line by line, with questions about the roof, the heating and the fund for the years ahead. ';
function report() {
  let h = '<h1>Annual report</h1>';
  for (let s = 1; s <= 9; s++) {
    h += `<h2>Part ${s}: the matters</h2>`;
    for (let p = 0; p < 3; p++) h += `<p>P${s}.${p} ${words.repeat(6 + ((s * p) % 5))}</p>`;
    if (s % 3 === 0) h += '<ul>' + [1, 2, 3, 4].map((i) => `<li><p>Item ${s}.${i}: ${words}</p></li>`).join('') + '</ul>';
    if (s === 5) h += '<table><tbody>' + Array.from({ length: 14 }, (_, i) => `<tr><td><p>Row ${i}</p></td><td><p>${words}</p></td></tr>`).join('') + '</tbody></table>';
    h += `<h3>Note ${s}</h3><p>Short note ${s}.</p>`;
  }
  return h;
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'writ-pages-'));
  const env = { ...process.env, WRIT_E2E: '1', WRIT_USER_DATA: path.join(root, 'data'), WRIT_SAVE_AS: root };
  const errs = [];
  const app = await _electron.launch({ args: [path.join(__dirname, '..'), '--no-sandbox'], env });
  const w = await app.firstWindow();
  w.on('pageerror', (e) => errs.push(String(e.stack || e)));
  w.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await w.setViewportSize({ width: 1300, height: 900 });
  await w.waitForSelector('.writ-doc');
  await wait(400);

  // ---- a short document: one page, no turns ----
  check('a new document is one page, with no gap drawn', (await w.locator('.writ-doc .page-turn').count()) === 0);

  // ---- a long one ----
  await w.evaluate((h) => window.__writ.doc.replace(h), report());
  await wait(600);
  const screen = await w.evaluate(() => {
    const r = document.querySelector('.writ-doc');
    const t0 = r.getBoundingClientRect().top;
    const z = document.querySelector('.sheet').getBoundingClientRect().width / 794;
    const turns = [...r.querySelectorAll('.page-turn, tr.page-top-row')];
    // where what follows each turn starts, and what it says
    const after = (t) => {
      if (t.tagName === 'TR') return { top: (t.firstElementChild.querySelector('p').getBoundingClientRect().top - t0) / z, text: t.innerText.trim().split(/\s+/).slice(0, 2).join(' ') };
      if (t.classList.contains('line')) {
        const g = document.createRange();
        g.setStartAfter(t);
        g.setEnd(t.parentNode, t.parentNode.childNodes.length);
        return { top: (t.getBoundingClientRect().bottom - t0) / z, text: g.toString().trim().split(/\s+/).slice(0, 5).join(' ') };
      }
      const n = t.nextElementSibling;
      return { top: (n.getBoundingClientRect().top - t0) / z, text: n.innerText.trim().split(/\s+/).slice(0, 5).join(' ') };
    };
    const heads = turns.filter((t) => t.classList.contains('block')).map((t) => t.previousElementSibling?.tagName);
    return {
      pages: Number(turns.at(-1)?.dataset.page || 0) + 1,
      after: turns.map(after),
      kinds: turns.map((t) => (t.tagName === 'TR' ? 'row' : t.classList.contains('line') ? 'line' : 'block')),
      lastBeforeTurn: heads,
      sheet: document.querySelector('.sheet').getBoundingClientRect().height / z,
      breaks: window.__writ.doc.editor.view.lastBreaks,
    };
  });
  check('a long document is shown as pages, with a gap between each', screen.pages >= 8 && screen.after.length === screen.pages - 1, screen.pages);
  check('…the sheet as tall as its pages', Math.abs(screen.sheet - (screen.pages * 1122.52 + (screen.pages - 1) * 28)) < 1, screen.sheet);
  const off = screen.after.map((a, i) => +(a.top - (i + 1) * PITCH).toFixed(1));
  check('…each page starting right at the top of its writing', off.every((d, i) => (screen.kinds[i] === 'row' ? d > 0 && d < 12 : Math.abs(d) < 0.6)), off);
  check('…paragraphs running on to the next page, and a table longer than a page breaking between rows', screen.kinds.includes('line') && screen.kinds.includes('row'), screen.kinds);
  check('…and a heading never left alone at the foot of a page', !screen.lastBeforeTurn.some((t) => /^H[1-6]$/.test(t || '')), screen.lastBeforeTurn);
  await w.evaluate(() => document.querySelector('.writ-doc .page-turn.line').scrollIntoView({ block: 'center' }));
  await wait(150);
  await w.screenshot({ path: `${shots}/pg-01-line.png` });
  await w.evaluate(() => document.querySelector('.writ-doc tr.page-top-row').scrollIntoView({ block: 'center' }));
  await wait(150);
  await w.screenshot({ path: `${shots}/pg-02-table.png` });

  // ---- the PDF breaks in the same places ----
  const html = await w.evaluate(() => window.__writ.html());
  const printed = await app.evaluate(async ({ BrowserWindow }, { html, page }) => {
    const win = new BrowserWindow({ show: false, width: 900, height: 1200 });
    await win.loadFile(page);
    const r = await win.webContents.executeJavaScript(`window.render(${JSON.stringify({ html })})`);
    win.destroy();
    return r;
  }, { html, page: path.join(__dirname, '..', 'dist', 'print.html') });
  check('the PDF\'s page reckons the same breaks as the sheet', JSON.stringify(printed.breaks) === JSON.stringify(screen.breaks), { screen: screen.breaks, printed: printed.breaks });
  await w.keyboard.press('Control+Shift+E');
  let pdf = null;
  for (let i = 0; i < 100 && !pdf; i++) {
    await wait(150);
    const f = fs.readdirSync(root).find((x) => x.endsWith('.pdf'));
    if (f) pdf = path.join(root, f);
  }
  await wait(500);
  const n = pdf ? +/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdf]).toString())[1] : 0;
  check('Export as PDF has as many pages as the sheet', n === screen.pages, { pdf: n, sheet: screen.pages });
  const firsts = [];
  for (let p = 2; p <= n; p++) firsts.push(execFileSync('pdftotext', ['-f', String(p), '-l', String(p), pdf, '-']).toString().trim().split(/\s+/).slice(0, 5).join(' '));
  const want = screen.after.map((a) => a.text.split(/\s+/).slice(0, a.text.startsWith('Row') ? 2 : 5).join(' '));
  check('…and each of its pages starts with the same words as on the sheet', firsts.every((f, i) => f.startsWith(want[i])), { pdf: firsts, sheet: want });

  // ---- writing moves the pages ----
  const before = screen.pages;
  await w.evaluate(() => window.__writ.doc.focus('end'));
  for (let i = 0; i < 6; i++) {
    await w.keyboard.press('Enter');
    await w.keyboard.type('A new paragraph at the end, long enough to wrap onto a second line of the page at least once.');
  }
  await wait(700);
  const grown = await w.evaluate(() => Number([...document.querySelectorAll('.writ-doc .page-turn, .writ-doc tr.page-top-row')].at(-1).dataset.page) + 1);
  check('writing more adds a page as it goes', grown === before + 1, { before, grown });
  const count = async () => (await w.evaluate(() => window.__writ.html())).split('A new paragraph').length - 1;
  const had = await count();
  await w.keyboard.press('Control+z');
  await wait(600);
  const now = await count();
  check('…and undo takes away the writing (the pages are never in the undo history)', now < had, { had, now });

  // ---- zoom: the same pages ----
  await w.keyboard.press('Control+=');
  await w.keyboard.press('Control+=');
  await wait(300);
  await w.evaluate(() => window.__writ.doc.layoutPages());
  const zoomed = await w.evaluate(() => window.__writ.doc.editor.view.lastBreaks);
  await w.keyboard.press('Control+0');
  await wait(200);
  await w.evaluate(() => window.__writ.doc.layoutPages());
  const plain = await w.evaluate(() => window.__writ.doc.editor.view.lastBreaks);
  // (the same breaks, each within a few pixels: table lines round differently when zoomed)
  const same = zoomed.length === plain.length && zoomed.every((z, i) => z.split(':')[0] === plain[i].split(':')[0] && Math.abs(+z.split(':')[1] - +plain[i].split(':')[1]) <= 4);
  check('at 120 % the pages break in the same places', same, { zoomed, plain });

  // ---- dark ----
  await w.evaluate(() => window.writ.setSettings({ theme: 'dark' }));
  await wait(300);
  await w.evaluate(() => document.querySelector('.writ-doc .page-turn.block').scrollIntoView({ block: 'center' }));
  await wait(150);
  await w.screenshot({ path: `${shots}/pg-03-dark.png` });
  await w.evaluate(() => window.writ.setSettings({ theme: 'light' }));

  check('no errors on the page', errs.length === 0, errs);
  await app.close();
  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
