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
  // ---- each page a leaf of its own, the desk itself showing between them (1.1.2: the gap was a
  // flat band over the desk's lamplight, with visible edges) ----
  const leaves = await w.evaluate(() => {
    const ls = [...document.querySelectorAll('.leaves .leaf')];
    const s = document.querySelector('.sheet');
    const t0 = ls[0].getBoundingClientRect().top;
    return { n: ls.length, tops: ls.map((l) => Math.round(l.getBoundingClientRect().top - t0)), sheetTop: Math.round(s.getBoundingClientRect().top - t0), mask: getComputedStyle(s).maskImage || getComputedStyle(s).webkitMaskImage, bands: document.querySelectorAll('.page-gap').length };
  });
  check('each page is a leaf of its own on the desk, one per page, a gap apart', leaves.n === screen.pages && leaves.tops.every((t, i) => Math.abs(t - i * PITCH) <= 1) && leaves.sheetTop === 0, leaves);
  check('…and the writing is masked between them, so the gap is the desk itself, with no band drawn over it', /repeating-linear-gradient/.test(leaves.mask) && leaves.bands === 0, leaves);

  // ---- the slate page (1.0, his choice): The Scriptorium's director sheet ----
  await w.evaluate(() => window.writ.setSettings({ nightPage: 'slate' }));
  await wait(300);
  const slate = await w.evaluate(() => ({ paper: getComputedStyle(document.querySelector('.leaf')).backgroundColor, page: document.documentElement.dataset.page }));
  check('the slate page: a cool slate sheet at night (#20242f)', slate.paper === 'rgb(32, 36, 47)' && slate.page === 'slate', slate);
  await w.screenshot({ path: `${shots}/pg-04-slate.png` });
  await w.evaluate(() => window.writ.setSettings({ theme: 'light', nightPage: 'paper' }));
  await wait(200);
  check('…and by day the page is vellum whatever the night page is', await w.evaluate(() => getComputedStyle(document.querySelector('.leaf')).backgroundColor === 'rgb(232, 223, 202)'));

  // ---- The Scriptorium's details (1.0): the floating toolbar, the pane, the lit section ----
  const bar = await w.evaluate(() => {
    const t = document.querySelector('.tools');
    const s = document.querySelector('.sheet').getBoundingClientRect();
    const r = t.getBoundingClientRect();
    return { inDesk: !!t.closest('.desk'), sticky: getComputedStyle(t).position, width: r.width, sheet: s.width, left: r.left, sheetLeft: s.left, focus: !!t.querySelector('[aria-label="Focus mode"]') };
  });
  check('the toolbar floats over the page as a card, as wide as the sheet and centred on it, with a Focus mode button', bar.inDesk && bar.sticky === 'sticky' && Math.abs(bar.width - bar.sheet) < 1 && Math.abs(bar.left - bar.sheetLeft) < 1 && bar.focus, bar);
  await w.evaluate(() => (document.querySelector('.desk').scrollTop = 6000));
  await wait(300);
  const stuck = await w.evaluate(() => ({ tools: document.querySelector('.tools').getBoundingClientRect().top, desk: document.querySelector('.desk').getBoundingClientRect().top }));
  check('…still a little below the title bar\'s line while the pages scroll under it', Math.abs(stuck.tools - stuck.desk - 14) < 1, stuck);
  check('a fine line across the whole window under the title bar', await w.evaluate(() => { const t = document.querySelector('.top'); const c = getComputedStyle(t); return c.borderBottomWidth === '1px' && c.borderBottomStyle === 'solid' && Math.abs(t.getBoundingClientRect().width - innerWidth) < 1 && t.getBoundingClientRect().height === 40; }));
  const pane = await w.evaluate(() => ({ pane: getComputedStyle(document.querySelector('.outline')).backgroundColor, desk: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() }));
  check('the outline is a pane a step lighter than the desk', pane.pane === 'rgb(29, 33, 43)', pane);
  const lit = await w.evaluate(() => {
    const y = document.querySelector('.desk').getBoundingClientRect().top + 140;
    const above = [...document.querySelectorAll('.writ-doc h1, .writ-doc h2, .writ-doc h3')].filter((h) => h.getBoundingClientRect().top <= y);
    return { row: document.querySelector('.outline .row.on .tx')?.textContent, want: above.at(-1)?.textContent };
  });
  check('…lighting the section in view while scrolling', lit.row && lit.row === lit.want, lit);
  await w.locator('.writ-doc h2', { hasText: 'Part 2: the matters' }).click();
  await wait(300);
  check('…and the section the cursor is in once it is clicked', (await w.locator('.outline .row.on .tx').innerText()) === 'Part 2: the matters');
  await w.locator('.outline .tx', { hasText: 'Note 8' }).click();
  await wait(300);
  const jumped = await w.evaluate(() => ({ h: [...document.querySelectorAll('.writ-doc h3')].find((h) => h.textContent === 'Note 8').getBoundingClientRect().top, bar: document.querySelector('.tools').getBoundingClientRect().bottom }));
  check('…a heading gone to from the outline lands just under the toolbar, not behind it', jumped.h > jumped.bar && jumped.h < jumped.bar + 40, jumped);
  check('…lit in the outline', (await w.locator('.outline .row.on .tx').innerText()) === 'Note 8');
  await w.mouse.move(900, 500);
  await wait(150);
  const arrows = await w.evaluate(() => [...document.querySelectorAll('.outline .row')].map((r) => [r.querySelector('.tx').textContent, getComputedStyle(r.querySelector('.tw')).opacity]));
  check('fold arrows only where there are subheadings (a heading with only writing under it shows one on hover)', arrows.filter(([t]) => /^Note/.test(t)).every(([, o]) => o === '0') && arrows.filter(([t]) => !/^Note/.test(t)).every(([, o]) => o === '1'), arrows);
  await w.locator('.outline .row', { hasText: 'Note 3' }).hover();
  await wait(150);
  check('…and on hover', (await w.locator('.outline .row', { hasText: 'Note 3' }).locator('.tw').evaluate((e) => getComputedStyle(e).opacity)) === '1');
  await w.screenshot({ path: `${shots}/pg-05-scriptorium.png` });

  // ---- the page button in the title bar: Day → Night → Slate → Day (his wish) ----
  const paper = () => w.evaluate(() => getComputedStyle(document.querySelector('.leaf')).backgroundColor);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push([await w.locator('.top .page').getAttribute('data-page'), await paper()]);
    await w.locator('.top .page').click();
    await wait(250);
  }
  check('the page button in the title bar goes Day, Night, Slate and back to Day', JSON.stringify(seen) === JSON.stringify([['day', 'rgb(232, 223, 202)'], ['night', 'rgb(42, 34, 27)'], ['slate', 'rgb(32, 36, 47)'], ['day', 'rgb(232, 223, 202)']]), seen);
  await w.locator('.top .page').click(); // (night after the round: one more, slate)
  await wait(250);
  await w.screenshot({ path: `${shots}/pg-06-page-button.png`, clip: { x: 0, y: 0, width: 1300, height: 160 } });
  check('…and it is remembered in the settings', await w.evaluate(async () => { const s = await window.writ.setSettings({}); return s.theme === 'dark' && s.nightPage === 'slate'; }));
  await w.evaluate(() => window.writ.setSettings({ theme: 'light', nightPage: 'paper' }));

  check('no errors on the page', errs.length === 0, errs);
  await app.close();
  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
