// Writ end to end, stage 3: the "as Word" view, pictures, Export as PDF and focus mode.
// Run: npx vite build && xvfb-run -a -s "-screen 0 1600x1000x24" node tests/stage3.cjs
// Screenshots go to /tmp/writ-shots/s3-*.png; look at them. Needs pdfinfo, pdftotext and pdfimages
// (poppler-utils) to look inside the PDFs.
const { _electron } = require('playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { readDocx } = require('../electron/docx-read.cjs');

let fails = 0;
const check = (what, cond, got = '') => {
  console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond || got === '' ? '' : `  (got ${JSON.stringify(got)})`));
  if (!cond) fails++;
};
const shots = '/tmp/writ-shots';
fs.mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const pdfInfo = (f) => execFileSync('pdfinfo', [f]).toString();
const pdfText = (f, page) => execFileSync('pdftotext', ['-layout', ...(page ? ['-f', String(page), '-l', String(page)] : []), f, '-']).toString();
// a PDF's bookmarks, as "level title" lines (read with Python's pypdf)
const pdfBookmarks = (f) =>
  execFileSync('python3', ['-c', 'import sys,pypdf\nr=pypdf.PdfReader(sys.argv[1])\ndef w(o,d):\n  for x in o:\n    if isinstance(x,list): w(x,d+1)\n    else: print(d, x.title)\nw(r.outline,1)', f]).toString().trim().split('\n').filter(Boolean);
const pdfPictures = (f) => execFileSync('pdfimages', ['-list', f]).toString().trim().split('\n').length - 2;
const fixture = (n) => path.join(__dirname, 'fixtures', n);

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'writ-s3-'));
  const docs = path.join(root, 'Documents');
  fs.mkdirSync(docs);
  const data = path.join(root, 'data');
  for (const f of ['formatted.docx', 'plain.docx', 'sun.png', 'ends-with-table.docx', 'fields.docx']) fs.copyFileSync(fixture(f), path.join(docs, f));
  const env = { ...process.env, WRIT_E2E: '1', WRIT_USER_DATA: data, WRIT_SAVE_AS: docs, WRIT_PICTURE: path.join(docs, 'sun.png') };
  const errs = [];
  const watch = (p) => {
    p.on('pageerror', (e) => errs.push(String(e.stack || e)));
    p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    p.on('requestfailed', (r) => errs.push(`could not load ${r.url().slice(0, 120)}`));
  };
  const app = await _electron.launch({ args: [path.join(__dirname, '..'), '--no-sandbox', path.join(docs, 'formatted.docx')], env });
  const all = () => app.evaluate(() => globalThis.writ.docs());
  const newWindow = async (before) => {
    for (let i = 0; i < 40; i++) {
      const w = (await app.windows()).find((x) => !before.includes(x) && !x.isClosed());
      if (w) return w;
      await wait(100);
    }
    return null;
  };

  // ---------------- the "as Word" view ----------------
  const w = await app.firstWindow();
  watch(w);
  await w.setViewportSize({ width: 1280, height: 860 });
  await w.waitForSelector('section.docx');
  await wait(400);
  const formattedHash = sha(path.join(docs, 'formatted.docx'));
  check('a Word file with formatting of its own opens as Word lays it out (his rule)', (await w.evaluate(() => window.__writ.view())) === 'word');
  check('…its pages drawn on the desk (two: Word\'s page break is kept)', (await w.locator('section.docx').count()) === 2);
  check('…its own colours and fonts: the title in its blue, the word "Viktig" in red', await w.evaluate(() => {
    const spans = [...document.querySelectorAll('section.docx span')];
    const title = spans.find((s) => s.textContent.includes('Varsel om'));
    const red = spans.find((s) => s.textContent.includes('Viktig'));
    return getComputedStyle(title).color === 'rgb(31, 78, 121)' && getComputedStyle(red).color === 'rgb(192, 0, 0)';
  }));
  check('…its header and its picture', /Skårerløkka 1 Sameie/.test(await w.locator('section.docx header').first().innerText()) && (await w.locator('section.docx img').count()) === 1);
  check('…the toolbar gives way to "As laid out in Word · 2 pages · read only" and Edit', /As laid out in Word · 2 pages · read only/.test(await w.locator('.viewbar').innerText()) && (await w.locator('.tools').isHidden()));
  check('…an "As Word" pill by the name, and the status line says so', (await w.locator('.top .kind').innerText()) === 'As Word' && /as laid out in Word, read only/.test(await w.locator('.status').innerText()));
  check('…the notice about what Writ can\'t show waits for Edit (the view shows it all)', (await w.locator('.notice').count()) === 0);
  const diary = fs.readFileSync(path.join(data, 'writ.log'), 'utf8');
  check('…drawn before the window was shown (no flash of the editor first)', /window shown \(drawn\)/.test(diary) && /"as Word":\[/.test(diary));
  await w.screenshot({ path: `${shots}/s3-01-word-view.png` });

  // the outline jumps to a heading on the drawn pages; nothing folds or moves
  check('the outline lists its headings, without folding in the view', (await w.locator('.outline .tx').count()) === 3 && (await w.locator('.outline .tw:not(.none)').count()) === 0);
  await w.locator('.outline .tx', { hasText: 'Spørsmål' }).click();
  await wait(200);
  check('…and a heading takes you to it on the pages', await w.evaluate(() => {
    const p = [...document.querySelectorAll('section.docx p')].find((x) => x.textContent.trim() === 'Spørsmål');
    const r = p.getBoundingClientRect();
    return r.top >= 80 && r.top < 200;
  }));

  // find in the view
  await w.keyboard.press('Control+f');
  await w.keyboard.type('styret');
  await wait(200);
  check('Find works in the view (the header, the text and the last page: 4)', (await w.locator('.find .count').innerText()) === '1 of 4');
  check('…marked with the browser\'s own highlights, nothing in the page changed', await w.evaluate(() => CSS.highlights.get('writ-match')?.size === 3 && CSS.highlights.get('writ-match-current')?.size === 1));
  check('…with no replacing (the view can\'t be changed)', (await w.locator('.find [aria-label="Show replace"]').count()) === 0);
  check('…and the pages don\'t move aside for the find card', await w.evaluate(() => document.querySelector('.desk').scrollLeft === 0));
  await w.screenshot({ path: `${shots}/s3-02-find-in-view.png` });
  await w.keyboard.press('Enter');
  check('…Enter goes to the next', (await w.locator('.find .count').innerText()) === '2 of 4');
  await w.keyboard.press('Escape');
  await wait(100);
  check('…Esc closes it and clears the marks', (await w.locator('.find').count()) === 0 && (await w.evaluate(() => CSS.highlights.get('writ-match')?.size || 0)) === 0);

  // nothing can be saved over it from the view
  await w.keyboard.press('Control+s');
  await wait(300);
  check('Ctrl+S in the view saves nothing (the file is as it is)', sha(path.join(docs, 'formatted.docx')) === formattedHash && /Nothing to save/.test(await w.locator('.toast').innerText()));

  // Export as PDF from the view: the file as Word laid it out
  await w.keyboard.press('Control+Shift+E');
  for (let i = 0; i < 60 && !fs.existsSync(path.join(docs, 'formatted.pdf')); i++) await wait(100);
  await wait(400);
  const viewPdf = path.join(docs, 'formatted.pdf');
  check('Export as PDF in the view makes a PDF beside the file', fs.existsSync(viewPdf));
  const vinfo = pdfInfo(viewPdf);
  check('…with Word\'s pages: two, A4', /Pages:\s+2/.test(vinfo) && /\(A4\)/.test(vinfo), vinfo);
  check('…header, words and the second page as Word laid them out', /Skårerløkka 1 Sameie/.test(pdfText(viewPdf, 1)) && /Varsel om økte felleskostnader/.test(pdfText(viewPdf, 1)) && /Spørsmål/.test(pdfText(viewPdf, 2)) && !/Spørsmål/.test(pdfText(viewPdf, 1)));
  check('…and its picture', pdfPictures(viewPdf) >= 1);
  execFileSync('pdftoppm', ['-r', '45', '-png', viewPdf, `${shots}/s3-03-view-pdf`]);

  // Edit: Writ's own page
  await w.keyboard.press('Control+e');
  await wait(300);
  check('Ctrl+E (Edit) goes to Writ\'s own page, with the toolbar', (await w.evaluate(() => window.__writ.view())) === null && (await w.locator('.tools').isVisible()) && (await w.locator('.sheet').isVisible()));
  check('…the notice says what Writ can\'t show', /headers and footers/.test(await w.locator('.notice').innerText()));
  check('…and the picture came along, at the size Word showed it', await w.evaluate(() => {
    const img = document.querySelector('.writ-doc img');
    return img && Math.abs(img.getBoundingClientRect().width - 302) <= 2;
  }));
  await w.screenshot({ path: `${shots}/s3-04-edit.png` });
  await w.keyboard.press('Control+e');
  await wait(500);
  check('Ctrl+E again, untouched: back to the view', (await w.evaluate(() => window.__writ.view())) === 'word');
  await w.keyboard.press('Control+e');
  await wait(200);
  await w.locator('.writ-doc h1').first().click();
  await w.keyboard.press('End');
  await w.keyboard.type(' (utkast)');
  await wait(300);
  await w.keyboard.press('Control+e');
  await wait(300);
  check('…but once written in, the view waits for a save (it shows the file, not the changes)', (await w.evaluate(() => window.__writ.view())) === null && /Save first/.test(await w.locator('.toast').innerText()));

  // the dark look: dark pages (0.3.2, his wish), or white as printed, chosen in the view's bar
  await w.keyboard.press('Control+z');
  await wait(400);
  await w.evaluate(() => window.writ.setSettings({ theme: 'dark' }));
  await wait(300);
  await w.keyboard.press('Control+e');
  await wait(600);
  const pageFilter = () => w.evaluate(() => getComputedStyle(document.querySelector('section.docx')).filter);
  check('at night the view\'s pages are dark too: light and dark turned round, each colour keeping its hue', /^invert\(1\) hue-rotate\(180deg\)/.test(await pageFilter()), await pageFilter());
  check('…its pictures turned back, so they look as they are', /invert\(1\)$/.test(await w.evaluate(() => getComputedStyle(document.querySelector('section.docx img')).filter)));
  check('…the paper a shade lighter than the desk, no light edge round it', await w.evaluate(() => getComputedStyle(document.querySelector('section.docx')).boxShadow === 'none'));
  await w.screenshot({ path: `${shots}/s3-05-view-dark.png` });
  await w.locator('.viewbar .btn', { hasText: 'Pages: dark' }).click();
  await wait(300);
  check('"Pages: dark" switches to white pages as printed (a little dimmed), and says so', (await pageFilter()) === 'brightness(0.88)' && (await w.locator('.viewbar .btn', { hasText: 'Pages: as printed' }).count()) === 1, [await pageFilter(), await w.locator('.viewbar').innerText()]);
  check('…and it\'s remembered', JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).darkPages === false);
  await w.screenshot({ path: `${shots}/s3-05b-view-dark-printed.png` });
  await w.locator('.viewbar .btn', { hasText: 'Pages: as printed' }).click();
  await wait(200);
  await w.evaluate(() => window.writ.setSettings({ theme: 'light' }));
  await wait(300);
  check('…and in the light look there\'s no such button (the pages are white anyway)', (await w.locator('.viewbar .btn', { hasText: 'Pages' }).count()) === 0);

  // the outline's edge, dragged wider (0.3.2, his wish: long headings)
  const edge = await w.locator('.outline .edge').boundingBox();
  await w.mouse.move(edge.x + 4, edge.y + 300);
  await w.mouse.down();
  await w.mouse.move(edge.x + 50, edge.y + 301, { steps: 5 });
  await w.mouse.move(edge.x + 104, edge.y + 302, { steps: 5 });
  await w.mouse.up();
  await wait(400);
  check('the outline\'s edge can be dragged: 100 px wider', Math.round((await w.locator('.outline').boundingBox()).width) === 348, (await w.locator('.outline').boundingBox()).width);
  check('…and the width is remembered for next time', JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).outlineWidth === 348);
  await w.mouse.move(edge.x + 104, edge.y + 300);
  await w.mouse.down();
  await w.mouse.move(edge.x + 1200, edge.y + 300, { steps: 6 });
  await w.mouse.up();
  await wait(300);
  check('…never wider than half the window', Math.round((await w.locator('.outline').boundingBox()).width) === 640);
  await w.locator('.outline .edge').dblclick();
  await wait(300);
  check('…and a double-click on the edge puts it back to its usual width', Math.round((await w.locator('.outline').boundingBox()).width) === 248);

  // ---------------- a formatted file that ends with a table (0.3.1) ----------------
  // The editor tidies such a document as it opens (an empty line after the last table); that tidying
  // once counted as a change for a moment, and the view stood aside (his budget document).
  let before = await app.windows();
  await app.evaluate((_e, f) => globalThis.writ.open(f), path.join(docs, 'ends-with-table.docx'));
  const t = await newWindow(before);
  watch(t);
  await t.waitForSelector('section.docx', { timeout: 8000 }).catch(() => {});
  await wait(300);
  check('a formatted file that ends with a table opens as Word lays it out too (0.3.1)', (await t.evaluate(() => window.__writ.view())) === 'word');
  check('…and isn\'t marked unsaved by the editor\'s own tidying', (await t.locator('.top .dot').count()) === 0 && !(await all()).find((x) => x.path?.endsWith('ends-with-table.docx')).dirty);
  await t.evaluate(() => window.writ.close()).catch(() => {});
  await wait(300);

  // ---------------- headings whose words come earlier too, page numbers, no empty pages (0.3.3) ----------------
  // A board report: a contents list and a table cell with the headings' own words before the headings
  // themselves (his budget document), and "Page X of Y" in the footer as Word's fields.
  before = await app.windows();
  await app.evaluate((_e, f) => globalThis.writ.open(f), path.join(docs, 'fields.docx'));
  const fd = await newWindow(before);
  watch(fd);
  await fd.setViewportSize({ width: 1280, height: 860 });
  await fd.waitForSelector('section.docx', { timeout: 8000 }).catch(() => {});
  await wait(400);
  check('a report with a contents list opens as Word lays it out', (await fd.evaluate(() => window.__writ.view())) === 'word');
  const feet = await fd.evaluate(() => [...document.querySelectorAll('section.docx footer')].map((x) => x.innerText.trim()));
  const empty = await fd.evaluate(() => [...document.querySelectorAll('section.docx article')].filter((a) => !a.innerText.trim()).length);
  check('no empty pages where Word noted a page starting right after a break (0.3.3)', empty === 0, empty);
  check('each page shows its own number and the number of pages (Word\'s fields, not the saved "1 of 1")', feet.length === 3 && feet.join('|') === 'Page 1 of 3|Page 2 of 3|Page 3 of 3', feet);
  const landed = async (name) => {
    await fd.locator('.outline .row .tx', { hasText: name }).first().click();
    await wait(200);
    return fd.evaluate(() => {
      const top = document.querySelector('.desk').getBoundingClientRect().top;
      const p = [...document.querySelectorAll('section.docx article p')].find((x) => x.getBoundingClientRect().top >= top - 2);
      const pages = [...document.querySelectorAll('section.docx')];
      return { page: pages.indexOf(p.closest('section.docx')) + 1, text: p.innerText.trim(), heading: /docx_heading/.test(p.className) };
    });
  };
  let l = await landed('1 Background');
  check('the outline goes to the heading itself, not the same words in the contents list', l.page === 2 && l.text === '1 Background' && l.heading, l);
  l = await landed('2 The figures');
  check('…nor the same words in a table\'s cell', l.page === 3 && l.text === '2 The figures' && l.heading, l);
  // line spacing as Word's (0.3.3): 9 pt words in a table cell on lines of 9 × 1.15 pt, a half-line
  // spacer as tall as half a line of 10 pt, and no page ending in an empty paragraph
  const ls = await fd.evaluate(() => {
    const cell = [...document.querySelectorAll('section.docx td p')].find((p) => /small print/.test(p.textContent));
    const spacer = [...document.querySelectorAll('section.docx p')].find((p) => p.dataset && p.style.lineHeight && !p.textContent.replace(/\u200B/g, '').trim());
    const z = parseFloat(getComputedStyle(document.querySelector('.wordview')).zoom) || 1;
    const endsEmpty = [...document.querySelectorAll('section.docx > article')].filter((a) => a.lastElementChild?.tagName === 'P' && !a.lastElementChild.textContent.replace(/\u200B/g, '').trim()).length;
    return { cellLine: cell ? cell.getBoundingClientRect().height / z : 0, spacer: spacer ? spacer.getBoundingClientRect().height / z : -1, endsEmpty };
  });
  check('a table\'s 9 pt words sit on lines of 9 pt × 1.15, as in Word (not Writ\'s own 19 px)', Math.abs(ls.cellLine - 9 * 1.15 * (4 / 3)) < 1.2, ls);
  check('…a half-line spacer is half a line tall (not docx-preview\'s full line)', Math.abs(ls.spacer - 0.5 * 1.15 * 10 * (4 / 3)) < 1.2, ls);
  check('…and no page ends with an empty leftover paragraph', ls.endsEmpty === 0, ls);
  await fd.screenshot({ path: `${shots}/s3-fields.png` });
  await fd.evaluate(() => window.writ.close()).catch(() => {});
  await wait(300);
  const fpdf = path.join(docs, 'fields.pdf');
  // (the PDF from the view numbers its pages the same way)
  before = await app.windows();
  await app.evaluate((_e, f) => globalThis.writ.open(f), path.join(docs, 'fields.docx'));
  const fd2 = await newWindow(before);
  watch(fd2);
  await fd2.waitForSelector('section.docx', { timeout: 8000 }).catch(() => {});
  await wait(400);
  await fd2.keyboard.press('Control+Shift+e');
  for (let i = 0; i < 50 && !fs.existsSync(fpdf); i++) await wait(100);
  await wait(400);
  const ftext = fs.existsSync(fpdf) ? require('child_process').execFileSync('pdftotext', ['-layout', fpdf, '-']).toString() : '';
  check('…and Export as PDF from the view prints them too', /Page 1 of 3/.test(ftext) && /Page 3 of 3/.test(ftext), ftext.slice(0, 300));
  const fmarks = fs.existsSync(fpdf) ? pdfBookmarks(fpdf) : [];
  check('…with the headings as the PDF\'s bookmarks, nested by level (his wish, 0.3.3)', fmarks.join('|') === '1 1 Background|1 2 The figures|2 Notes', fmarks);
  await fd2.evaluate(() => window.writ.close()).catch(() => {});
  await wait(300);

  // ---------------- a plain Word file opens on Writ's page ----------------
  before = await app.windows();
  await app.evaluate((_e, f) => globalThis.writ.open(f), path.join(docs, 'plain.docx'));
  const p = await newWindow(before);
  watch(p);
  await p.waitForSelector('.ProseMirror');
  await p.setViewportSize({ width: 1280, height: 860 });
  await wait(400);
  check('a plain Word file opens straight on Writ\'s own page', (await p.evaluate(() => window.__writ.view())) === null && (await p.locator('.sheet').isVisible()));

  // ---------------- pictures in a Word document ----------------
  await p.locator('.writ-doc p').last().click();
  await p.keyboard.press('End');
  await p.locator('.tool[aria-label="Picture"]').click();
  await wait(700);
  let ph = await p.evaluate(() => window.__writ.html());
  check('the Picture button puts a picture in, kept inside the document', /<img[^>]*src="data:image\/png;base64,/.test(ph));
  check('…no wider than the writing (800 px across becomes 605)', /width="605"/.test(ph) && /height="303"/.test(ph), ph.replace(/base64,[^"]+/g, '…'));
  await p.locator('.writ-doc img').hover();
  await wait(200);
  check('…its corners show when the mouse is on it', (await p.evaluate(() => getComputedStyle(document.querySelector('[data-resize-handle="bottom-right"]')).opacity)) === '1');
  await p.screenshot({ path: `${shots}/s3-06-picture.png` });
  // made smaller by dragging a corner
  const handle = await p.locator('[data-resize-handle="bottom-right"]').boundingBox();
  await p.mouse.move(handle.x + 5, handle.y + 5);
  await p.mouse.down();
  await p.mouse.move(handle.x - 100, handle.y - 30, { steps: 6 });
  await p.mouse.move(handle.x - 200, handle.y - 60, { steps: 6 });
  await p.mouse.up();
  await wait(300);
  const smaller = await p.evaluate(() => window.__writ.json().content.find((n) => n.type === 'image').attrs);
  check('…a corner makes it smaller (dragged 205 px in: 400 across), keeping its shape', Math.abs(smaller.width - 400) <= 4 && Math.abs(smaller.width / smaller.height - 2) < 0.03, { width: smaller.width, height: smaller.height });
  // pasted and dropped pictures
  const png = fs.readFileSync(path.join(docs, 'sun.png')).toString('base64');
  await p.locator('.writ-doc h2').click();
  await p.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
    document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png);
  await wait(500);
  check('a picture pasted in goes in too', (await p.locator('.writ-doc img').count()) === 2);
  await p.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
    const t = document.querySelector('.writ-doc p');
    const r = t.getBoundingClientRect();
    t.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: r.left + 4, clientY: r.top + 4, bubbles: true, cancelable: true }));
  }, png);
  await wait(500);
  check('…and one dropped on the page (no new window opens for it)', (await p.locator('.writ-doc img').count()) === 3 && (await all()).length === 2);
  // saved, and read back as Word would
  await p.keyboard.press('Control+s');
  await wait(700);
  const back = await readDocx(fs.readFileSync(path.join(docs, 'plain.docx')));
  const imgs = back.html.match(/<img[^>]*>/g) || [];
  check('saved: the pictures are Word\'s own pictures in the .docx, at their sizes', imgs.length === 3 && imgs.some((t) => /width="400"/.test(t)) && imgs.some((t) => /width="605"/.test(t)), imgs.map((t) => t.replace(/base64,[^"]+/g, '…')));
  check('…and a file Writ saved itself still opens on Writ\'s page next time', back.formatted === false);

  // Export as PDF, Writ's own layout: a long document, with no page numbers of Writ's own (his decision, 0.3.4)
  await p.evaluate(() => {
    const para = '<p>' + 'Lorem ipsum dolor sit amet, styret og sameiet. '.repeat(9) + '</p>';
    window.__writ.doc.replace('<h1>Lang rapport</h1>' + para.repeat(40) + window.__writ.html());
  });
  await wait(300);
  await p.keyboard.press('Control+Shift+E');
  const longPdf = path.join(docs, 'plain.pdf');
  for (let i = 0; i < 80 && !fs.existsSync(longPdf); i++) await wait(100);
  await wait(500);
  const linfo = pdfInfo(longPdf);
  const pages = +/Pages:\s+(\d+)/.exec(linfo)[1];
  check('Export as PDF: Writ\'s own layout on A4, named after the document', pages >= 3 && /\(A4\)/.test(linfo) && /Title:\s+Lang rapport/.test(linfo), linfo);
  const foot = pdfText(longPdf, 2).trim().split('\n').pop().trim();
  check('…and no page numbers added: the PDF looks as the document does on screen (0.3.4)', !/^\d+$/.test(foot) && foot.length > 5, foot);
  check('…its pictures in it', pdfPictures(longPdf) >= 3);
  const lmarks = pdfBookmarks(longPdf);
  check('…and its headings as the PDF\'s bookmarks', lmarks[0] === '1 Lang rapport' && lmarks.length >= 2, lmarks);
  check('…and the toast says how many pages', new RegExp(`Exported: plain\\.pdf \\(${pages} pages\\)`).test(await p.locator('.toast').innerText()));
  execFileSync('pdftoppm', ['-r', '45', '-png', '-f', '1', '-l', '2', longPdf, `${shots}/s3-07-writ-pdf`]);

  // ---------------- pictures in Markdown ----------------
  fs.writeFileSync(path.join(docs, 'notat.md'), '# Notat\n\nEt bilde:\n\n![Sol](sun.png)\n\nSlutt.\n');
  before = await app.windows();
  await app.evaluate((_e, f) => globalThis.writ.open(f), path.join(docs, 'notat.md'));
  const m = await newWindow(before);
  watch(m);
  await m.waitForSelector('.cm-content');
  await m.setViewportSize({ width: 1280, height: 860 });
  await wait(500);
  check('Markdown: "![Sol](sun.png)" is drawn as the picture, found beside the file', (await m.evaluate(() => document.querySelector('.md-picture')?.naturalWidth)) === 800);
  check('…its marks hidden', !(await m.locator('.cm-content').innerText()).includes('!['));
  await m.screenshot({ path: `${shots}/s3-08-md-picture.png` });
  await m.locator('.cm-line', { hasText: 'Slutt.' }).click();
  await m.keyboard.press('End');
  await m.locator('.tool[aria-label="Picture"]').click();
  await wait(400);
  const mt = await m.evaluate(() => window.__writ.text());
  check('…the Picture button writes "![name](where)", relative to the file, on a line of its own', mt === '# Notat\n\nEt bilde:\n\n![Sol](sun.png)\n\nSlutt.\n\n![sun](sun.png)\n', mt);
  await m.keyboard.press('Control+Shift+E');
  const mdPdf = path.join(docs, 'notat.pdf');
  for (let i = 0; i < 80 && !fs.existsSync(mdPdf); i++) await wait(100);
  await wait(400);
  check('…and Export as PDF takes its pictures along', fs.existsSync(mdPdf) && pdfPictures(mdPdf) === 2 && /Notat/.test(pdfText(mdPdf)));
  // saved as a Word document: the pictures go inside it
  await m.keyboard.press('Control+s');
  await wait(400);
  await m.keyboard.press('Control+m');
  await wait(300);
  await m.locator('.dialog .btn.primary').click();
  await wait(900);
  const asDocx = await readDocx(fs.readFileSync(path.join(docs, 'notat.docx')));
  check('…saved as a Word document, its pictures go inside the .docx', (asDocx.html.match(/<img[^>]*src="data:image\/png/g) || []).length === 2);

  // ---------------- focus mode ----------------
  await p.bringToFront();
  await p.keyboard.press('F11');
  await wait(700);
  const isFull = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.isFullScreen() ?? BrowserWindow.getAllWindows().some((x) => x.isFullScreen()));
  check('F11: focus mode, the window filling the screen', await isFull());
  check('…nothing but the writing: no bars, no outline, no status line', (await p.locator('.top').isHidden()) && (await p.locator('.tools').isHidden()) && (await p.locator('.outline').isHidden()) && (await p.locator('.status').isHidden()) && (await p.locator('.sheet').isVisible()));
  check('…and it says how to leave', /Esc to leave/.test(await p.locator('.toast').innerText()));
  await p.screenshot({ path: `${shots}/s3-09-focus.png` });
  await p.keyboard.press('Escape');
  await wait(700);
  check('Esc leaves focus mode, and everything comes back', !(await isFull()) && (await p.locator('.top').isVisible()) && (await p.locator('.status').isVisible()));
  await p.keyboard.press('F11');
  await wait(600);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((x) => x.isFullScreen() && x.setFullScreen(false)));
  await wait(600);
  check('…leaving full screen any other way ends focus mode too', (await p.locator('.app.focus').count()) === 0);

  // the keyboard shortcuts list the new keys
  await p.keyboard.press('Control+Slash');
  const keys = await p.locator('[aria-label="Keyboard shortcuts"]').innerText();
  check('the keyboard shortcuts list Ctrl+E, Ctrl+Shift+E and F11', /As laid out in Word|as laid out in Word/i.test(keys) && /Export as PDF/.test(keys) && /Focus mode/.test(keys));
  await p.keyboard.press('Escape');

  check('no errors on any page', errs.length === 0, errs);
  await app.close().catch(() => {});
  console.log(fails ? `\n${fails} failed` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
