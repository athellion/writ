// The page a PDF is made from (Export as PDF; electron/pdf.cjs prints it). Never seen: it lives in a
// hidden window for the moment it takes to print.
//
// Two ways: the document as Writ lays it out (its own type on A4, as on the sheet in the window), or a
// Word file as Word lays it out (the "as Word" view, page by page in the file's own page size).
import './styles.css';
import './print.css';
import { renderWord } from './lib/wordview.js';
import { paginate, lineStart } from './lib/pages.js';

const page = document.getElementById('page');
const settled = async () => {
  await Promise.all([...page.querySelectorAll('img')].map((img) => (img.complete ? null : img.decode().catch(() => {}))));
  await document.fonts.ready;
};

window.render = async ({ html, word, title }) => {
  if (title) document.title = title;
  if (word) {
    document.body.classList.add('word');
    const bytes = Uint8Array.from(atob(word), (c) => c.charCodeAt(0));
    const pages = await renderWord(bytes, page);
    // the PDF's pages are the document's own size (from its first page; Word's sections can differ)
    const first = pages[0];
    if (first) {
      const css = document.createElement('style');
      css.textContent = `@page { size: ${first.style.width} ${first.style.minHeight}; margin: 0; }`;
      document.head.appendChild(css);
    }
    await settled();
    return { pages: pages.length };
  }
  page.innerHTML = `<div class="writ-doc">${html || ''}</div>`;
  // (checklist boxes printed as they are)
  for (const li of page.querySelectorAll('li[data-checked="true"] input[type="checkbox"]')) li.checked = true;
  // (each table in the wrapper the sheet draws it in, which keeps the table's own spacing: without it
  // a table came out 19.5 px shorter here than on the sheet, and the pages after it broke differently)
  for (const t of page.querySelectorAll('.writ-doc > table')) {
    const wrap = document.createElement('div');
    wrap.className = 'tableWrapper';
    t.before(wrap);
    wrap.append(t);
  }
  await settled();
  // The pages break where the sheet shows them (0.3.4): the same reckoning (pages.js) on the same
  // layout, each break made a forced one. First where every split paragraph's line starts, then the
  // breaks put in, from the last up (splitting a paragraph moves what's below it).
  const root = page.querySelector('.writ-doc');
  const top0 = root.getBoundingClientRect().top;
  const { breaks, pages } = paginate(root, 1);
  for (const b of breaks) {
    if (b.kind !== 'line') continue;
    const lh = parseFloat(getComputedStyle(b.el).lineHeight) || 24;
    b.at = lineStart(b.el, top0 + b.top + lh / 4);
  }
  for (const b of [...breaks].reverse()) {
    if (b.kind === 'line') {
      if (!b.at) continue;
      const r = document.createRange();
      r.setStart(b.at.node, b.at.offset);
      r.setEnd(b.el, b.el.childNodes.length);
      const rest = b.el.cloneNode(false);
      rest.append(r.extractContents());
      rest.style.breakBefore = 'page';
      rest.style.marginTop = '0';
      b.el.style.marginBottom = '0';
      b.el.after(rest);
    } else {
      b.el.style.breakBefore = 'page';
      b.el.style.marginTop = '0';
    }
  }
  return { pages, breaks: breaks.map((b) => `${b.kind}@${b.page}:${Math.round(b.top)}`) };
};
