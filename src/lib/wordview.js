// The "as Word" view: a Word file drawn the way Word lays it out (its own fonts, sizes, colours,
// spacing, pictures, tables, headers and footers, page by page), by the docx-preview library. Read
// only: Writ's own page is where documents are written (his decision, 20 December 2026).
//
// Used by the window (App.svelte) and by Export as PDF from the view (print.js), so both show the same.
import { renderAsync } from 'docx-preview';

export async function renderWord(bytes, into) {
  into.innerHTML = '';
  const styles = document.createElement('div');
  const body = document.createElement('div');
  into.append(styles, body);
  await renderAsync(new Blob([bytes]), body, styles, {
    className: 'docx',
    inWrapper: true,
    breakPages: true,
    // pages break where Word last broke them when it saved the file (Word writes that down)
    ignoreLastRenderedPageBreak: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    renderComments: false,
    renderChanges: false, // (tracked changes shown as if accepted, as on Writ's own page)
    experimental: true, // (tab stops laid out as Word does)
    useBase64URL: true, // (pictures as data: addresses, so a PDF of the view keeps them)
  });
  // wait for its pictures and fonts, so what's measured or printed is finished (a moment at most: a
  // window that isn't shown yet holds pictures back until it is, FAMILY.md section 7)
  const pictures = Promise.all([...body.querySelectorAll('img')].map((img) => (img.complete ? null : img.decode().catch(() => {}))));
  await Promise.race([Promise.all([pictures, document.fonts.ready]), new Promise((ok) => setTimeout(ok, 600))]);
  return [...body.querySelectorAll('section.docx')];
}

// Where each of the document's headings is in the view, in order, found by its words (the outline's
// headings come from the same file; Word's own style names differ from language to language, so the
// words are the surer guide). A heading not found gives null.
export function wordHeadings(into, texts) {
  const norm = (t) => t.replace(/\s+/g, ' ').trim();
  const paras = [...into.querySelectorAll('section.docx article p')];
  let i = 0;
  return texts.map((t) => {
    const want = norm(t);
    for (let j = i; j < paras.length; j++) {
      if (norm(paras[j].textContent) === want) {
        i = j + 1;
        return paras[j];
      }
    }
    return null;
  });
}
