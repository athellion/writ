// Export as PDF (0.3.0). A hidden window draws the document on Writ's print page (dist/print.html) and
// Electron prints it to a PDF: the same type and layout as on the sheet in the window, on A4 with
// 2.5 cm margins, with page numbers when it runs to more than one page. In the "as Word" view, the PDF
// is the Word file as Word laid it out instead, page by page in its own page size.
const { BrowserWindow } = require('electron');
const path = require('path');

// The document's headings as the PDF's bookmarks (his wish, 20 December 2026): Chromium builds them
// from the page's headings, nested by level, so a PDF reader's bookmark panel moves around the PDF as
// the outline moves around the document. (It needs the PDF's structure, hence the tagged PDF.)
const OUTLINE = { generateTaggedPDF: true, generateDocumentOutline: true };

// 2.5 cm, in inches (what Electron's printing takes)
const MARGIN = 2.5 / 2.54;

// How many pages a PDF has (each page is an object of "/Type /Page").
const pageCount = (bytes) => (Buffer.from(bytes).toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;

// Page numbers at the foot of each page, small and quiet (drawn in the bottom margin).
const FOOTER = `<div style="width:100%;text-align:center;font:8.5px 'Segoe UI',Arial,sans-serif;color:#8a7f79;"><span class="pageNumber"></span></div>`;

async function pdfOf({ html, word, title }) {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  try {
    await win.loadFile(path.join(__dirname, '..', 'dist', 'print.html'));
    const payload = word ? { word: Buffer.from(word).toString('base64'), title } : { html, title };
    await win.webContents.executeJavaScript(`window.render(${JSON.stringify(payload)})`, true);
    if (word) {
      const bytes = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 }, ...OUTLINE });
      return { bytes, pages: pageCount(bytes) };
    }
    const base = { pageSize: 'A4', printBackground: true, margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN }, ...OUTLINE };
    let bytes = await win.webContents.printToPDF(base);
    const pages = pageCount(bytes);
    // more than one page: printed again, with the page numbers
    if (pages > 1) bytes = await win.webContents.printToPDF({ ...base, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: FOOTER });
    return { bytes, pages };
  } finally {
    win.destroy();
  }
}

module.exports = { pdfOf, pageCount };
