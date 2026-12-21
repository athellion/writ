// Export as PDF (0.3.0). A hidden window draws the document on Writ's print page (dist/print.html) and
// Electron prints it to a PDF: the same type and layout as on the sheet in the window, on A4 with
// 2.5 cm margins, and nothing on it that isn't on the sheet (no page numbers of Writ's own: his decision,
// 21 December 2026, so the PDF looks as the document does on screen). In the "as Word" view, the PDF
// is the Word file as Word laid it out instead, page by page in its own page size, with the page
// numbers the file itself has.
const { BrowserWindow } = require('electron');
const path = require('path');

// The document's headings as the PDF's bookmarks (his wish, 20 December 2026): Chromium builds them
// from the page's headings, nested by level, so a PDF reader's bookmark panel moves around the PDF as
// the outline moves around the document. (It needs the PDF's structure, hence the tagged PDF.)
const OUTLINE = { generateTaggedPDF: true, generateDocumentOutline: true };

// The margins, in inches (what Electron's printing takes): 94 px at the top and foot, as on the sheet,
// and at the sides whatever leaves the writing exactly the sheet's 606 px wide, so every line breaks
// where it does on the screen, and the pages where the sheet shows them (0.3.4).
const TOP = 94 / 96;
const SIDE = (210 / 25.4 - 606 / 96) / 2;

// How many pages a PDF has (each page is an object of "/Type /Page").
const pageCount = (bytes) => (Buffer.from(bytes).toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;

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
    const base = { pageSize: 'A4', printBackground: true, margins: { top: TOP, bottom: TOP, left: SIDE, right: SIDE }, ...OUTLINE };
    const bytes = await win.webContents.printToPDF(base);
    return { bytes, pages: pageCount(bytes) };
  } finally {
    win.destroy();
  }
}

module.exports = { pdfOf, pageCount };
