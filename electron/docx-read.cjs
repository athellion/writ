// Reading a Word file (.docx) into Writ.
//
// mammoth turns the Word document into plain web page markup (HTML) by meaning, not by looks: Word's
// Heading 1 becomes a heading, a bulleted list becomes a list, bold stays bold. The page then loads
// that into the editor. Fonts, sizes and colours are left behind on purpose: Writ draws every
// document in its own calm type. Pictures come along (0.3.0), at the size Word showed them.
//
// Word can hold much that Writ can't: comments, tracked changes, headers and footers… Those are looked
// for in the file itself, so Writ can say plainly what it couldn't bring in, and protect the original
// from being saved over without the person knowing.
//
// The same look inside decides how the file is first shown (his rule, 20 December 2026): a Word file
// with formatting of its own (pictures, colours, text boxes, headers and footers, its own fonts and
// sizes, centred lines…) opens in the read-only "as Word" view, laid out as Word would; a plain one,
// and anything Writ saved itself, opens straight on Writ's own page for writing.
const mammoth = require('mammoth');
const JSZip = require('jszip');
const { pictureInfo, fitted } = require('./images.cjs');

const STYLE_MAP = [
  'u => u',
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Heading 4'] => h3:fresh",
  "p[style-name='Heading 5'] => h3:fresh",
  "p[style-name='Heading 6'] => h3:fresh",
  "p[style-name='Quote'] => blockquote > p:fresh",
  "p[style-name='Intense Quote'] => blockquote > p:fresh",
];

// Checklist items are written as paragraphs starting with ☐ or ☒ (docx-write.cjs); a run of them
// becomes a checklist again. (Boxes typed in Word with ☑ count as done too.)
function checklists(html) {
  return html.replace(/(?:<p>[☐☒☑]\s?[\s\S]*?<\/p>)+/g, (run) => {
    const items = [...run.matchAll(/<p>([☐☒☑])\s?([\s\S]*?)<\/p>/g)].map(
      ([, box, body]) => `<li data-type="taskItem" data-checked="${box !== '☐'}"><p>${body}</p></li>`,
    );
    return `<ul data-type="taskList">${items.join('')}</ul>`;
  });
}

// The fonts Word itself starts every document with (and Writ's own): a document in one of these
// hasn't chosen a font of its own.
const PLAIN_FONTS = /^(Calibri|Calibri Light|Aptos|Aptos Display|Aptos Narrow|Cambria|Times New Roman|Arial|Georgia)$/i;

// Looks inside the file: what Writ can't show (`left`, each a short phrase for the notice), and
// whether the file has formatting of its own (`formatted`, with the reasons, for the diary).
async function lookInside(buffer) {
  const left = [];
  const why = [];
  try {
    const zip = await JSZip.loadAsync(buffer);
    const read = async (name) => (zip.file(name) ? zip.file(name).async('string') : '');
    const body = await read('word/document.xml');
    const has = (re) => re.test(body);
    // (tables come in as tables since 0.2.0; a table inside a table is flattened into its cell)
    if (/<w:tbl[\s>][\s\S]*?<w:tc[\s>][\s\S]*?<w:tbl[\s>]/.test(body.replace(/<\/w:tbl>[\s\S]*?(?=<w:tbl[\s>])/g, ''))) left.push('tables inside tables');
    if (has(/<w:ins[\s>]|<w:del[\s>]|<w:moveFrom[\s>]|<w:moveTo[\s>]/)) left.push('tracked changes (shown as if accepted)');
    if (/<w:comment[\s>]/.test(await read('word/comments.xml'))) left.push('comments');
    // a real footnote (Word keeps two invisible separators in every file)
    const notes = (await read('word/footnotes.xml')).match(/<w:footnote\b(?![^>]*w:type=)/g) || [];
    const ends = (await read('word/endnotes.xml')).match(/<w:endnote\b(?![^>]*w:type=)/g) || [];
    if (notes.length || ends.length) left.push('footnotes');
    const headerFooter = Object.keys(zip.files).filter((f) => /^word\/(header|footer)\d*\.xml$/.test(f));
    for (const f of headerFooter) {
      if (/<w:t[\s>][^<]*\S/.test(await read(f))) {
        left.push('headers and footers');
        break;
      }
    }
    if (has(/<w:txbxContent[\s>]/)) left.push('text boxes');
    if (has(/<m:oMath[\s>]/)) left.push('equations');
    if (has(/<w:highlight\b|<w:color w:val="(?!auto|000000)[0-9A-Fa-f]{6}"/)) left.push('text colours and highlighting');
    if (has(/<w:cols\b[^>]*w:num="[2-9]"/)) left.push('columns');

    // ---- formatting of its own: the reasons to open it as Word lays it out ----
    // A file Writ saved itself is plain by definition (Word changes "last saved by" when it saves).
    const core = await read('docProps/core.xml');
    const byWrit = /<cp:lastModifiedBy>Writ<\/cp:lastModifiedBy>/.test(core);
    if (!byWrit) {
      why.push(...left);
      if (has(/<w:drawing[\s>]|<w:pict[\s>]/)) why.push('pictures');
      if (has(/<w:rFonts\b[^>]*w:(ascii|hAnsi)="/)) why.push('fonts of its own');
      if (has(/<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<w:sz w:val=/)) why.push('sizes of its own');
      if (has(/<w:shd\b[^>]*w:fill="(?!auto|FFFFFF|ffffff)[0-9A-Fa-f]{6}"/)) why.push('shading');
      if (has(/<w:jc w:val="(center|right|end|distribute)"/)) why.push('centred or right-aligned lines');
      if (has(/<w:pgBorders[\s>]|<w:pBdr[\s>]/)) why.push('borders');
      // the document's own font, set for the whole document (its "Normal" style or its defaults)
      const styles = await read('word/styles.xml');
      const fonts = [...styles.matchAll(/<w:(?:docDefaults|style\b[^>]*w:styleId="Normal")[\s\S]*?<\/w:(?:docDefaults|style)>/g)].flatMap((m) => [...m[0].matchAll(/<w:rFonts\b[^>]*w:ascii="([^"]+)"/g)].map((f) => f[1]));
      if (fonts.some((f) => !PLAIN_FONTS.test(f))) why.push('a font of its own');
    }
  } catch {
    // (not a zip we can look into; mammoth will say if it can't read it at all)
  }
  return { left, formatted: why.length > 0, why: [...new Set(why)] };
}

// The size Word shows each picture at, in the order the pictures come in the document (from each
// drawing's "extent", in Word's own unit: 9525 to a screen pixel).
async function pictureSizes(buffer) {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const body = (await zip.file('word/document.xml')?.async('string')) || '';
    return [...body.matchAll(/<w:drawing[\s>][\s\S]*?<\/w:drawing>/g)].map((m) => {
      const e = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(m[0]);
      return e ? { width: Number(e[1]) / 9525, height: Number(e[2]) / 9525 } : null;
    });
  } catch {
    return [];
  }
}

async function readDocx(buffer) {
  const { left, formatted, why } = await lookInside(buffer);
  const sizes = await pictureSizes(buffer);
  let n = 0;
  const result = await mammoth.convertToHtml(
    { buffer },
    {
      styleMap: STYLE_MAP,
      includeDefaultStyleMap: true,
      ignoreEmptyParagraphs: false, // blank lines are part of how a document is laid out
      // pictures come in as part of the document (data: addresses), at the size Word showed them
      convertImage: mammoth.images.imgElement(async (image) => {
        const b64 = await image.read('base64');
        const info = pictureInfo(Buffer.from(b64, 'base64'));
        const size = fitted(info, sizes[n]?.width, sizes[n]?.height);
        n++;
        if (!info) return { src: '' }; // (a kind of picture Writ can't keep: EMF, TIFF…)
        return { src: `data:${image.contentType};base64,${b64}`, ...(size ? { width: String(size.width), height: String(size.height) } : {}) };
      }),
    },
  );
  let html = checklists(result.value);
  // a picture alone in its paragraph (as Word keeps them) is a picture of its own on Writ's page
  html = html.replace(/<p>\s*(<img [^>]*\/?>)\s*<\/p>/g, '$1');
  // pictures that couldn't be kept (an empty address) are dropped, and named in the notice
  const dropped = (html.match(/<img src=""[^>]*>/g) || []).length;
  html = html.replace(/<img src=""[^>]*>/g, '');
  if (dropped) left.push('pictures of a kind Writ can’t show');
  return { html, left, formatted, why };
}

module.exports = { readDocx, lookInside };
