// The page a PDF is made from (Export as PDF; electron/pdf.cjs prints it). Never seen: it lives in a
// hidden window for the moment it takes to print.
//
// Two ways: the document as Writ lays it out (its own type on A4, as on the sheet in the window), or a
// Word file as Word lays it out (the "as Word" view, page by page in the file's own page size).
import './styles.css';
import './print.css';
import { renderWord } from './lib/wordview.js';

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
  await settled();
  return { pages: 0 };
};
