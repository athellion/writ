// The "as Word" view: a Word file drawn the way Word lays it out (its own fonts, sizes, colours,
// spacing, pictures, tables, headers and footers, page by page), by the docx-preview library. Read
// only: Writ's own page is where documents are written (his decision, 20 December 2026).
//
// Used by the window (App.svelte) and by Export as PDF from the view (print.js), so both show the same.
import { renderAsync } from 'docx-preview';
import JSZip from 'jszip';

// Page numbers: Word keeps a page number as a field ("PAGE", "NUMPAGES") with the number it last
// showed written beside it, and docx-preview shows that saved number on every page ("Side 1 av 2"
// throughout). So before drawing, each such field's number is swapped for a marker, and once the pages
// are drawn every marker gets its own page's number (or the number of pages).
const MARK = { PAGE: '\uE000P\uE001', NUMPAGES: '\uE000N\uE001', SECTIONPAGES: '\uE000N\uE001' };
const markRuns = (runs, mark) =>
  /<w:t[ >]/.test(runs)
    ? runs.replace(/(<w:t(?: [^>]*)?>)[^<]*(<\/w:t>)/, `$1${mark}$2`).replace(/(<w:t(?: [^>]*)?>)(?!\uE000)[^<]*(<\/w:t>)/g, '$1$2')
    : null;
function markFields(xml) {
  // fields written in full: begin, the instruction, separate, the saved number, end
  xml = xml.replace(
    /(<w:instrText[^>]*>\s*(PAGE|NUMPAGES|SECTIONPAGES)\b[^<]*<\/w:instrText>(?:(?!<w:fldChar)[\s\S])*?<w:fldChar w:fldCharType="separate"\/>)([\s\S]*?)(<w:fldChar w:fldCharType="end"\/>)/g,
    (all, head, kind, runs, end) => {
      const marked = markRuns(runs, MARK[kind]);
      // (no saved number: a run with the marker goes in after "separate")
      return head + (marked ?? runs.replace(/^<\/w:r>/, `</w:r><w:r><w:t>${MARK[kind]}</w:t></w:r>`)) + end;
    },
  );
  // short fields (<w:fldSimple w:instr="PAGE">): docx-preview leaves them out, so they become plain runs
  xml = xml.replace(/<w:fldSimple [^>]*w:instr="\s*(PAGE|NUMPAGES|SECTIONPAGES)\b[^"]*"[^>]*?(?:\/>|>([\s\S]*?)<\/w:fldSimple>)/g, (all, kind, runs = '') => markRuns(runs, MARK[kind]) ?? `<w:r><w:t>${MARK[kind]}</w:t></w:r>`);
  return xml;
}

// Empty pages: Word writes down where it last broke the pages (<w:lastRenderedPageBreak/>), and
// docx-preview breaks there. Where the page has already broken just before (a heading set to start on
// a new page, or a page break), it broke twice, and an empty page came first (his budget document,
// before every chapter). Such second breaks are left out. `newPageStyles`: the paragraph styles that
// start on a new page by themselves.
function dropDoubleBreaks(xml, newPageStyles) {
  let broken = false;
  return xml.replace(/<w:p[ >]|<w:pStyle w:val="([^"]+)"\/>|<w:pageBreakBefore(?: w:val="(\w+)")?\/>|<w:br [^>]*w:type="page"[^>]*\/>|<w:lastRenderedPageBreak\/>|<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:drawing>/g, (tok, style, on, text) => {
    if (style !== undefined) { if (newPageStyles.has(style)) broken = true; return tok; }
    if (tok.startsWith('<w:pageBreakBefore')) { if (!/^(0|false|off)$/.test(on || '')) broken = true; return tok; }
    if (tok.startsWith('<w:br')) { broken = true; return tok; }
    if (tok === '<w:lastRenderedPageBreak/>') {
      if (broken) return ''; // (the page has broken already)
      broken = true;
      return tok;
    }
    if (text !== undefined) { if (text.trim()) broken = false; return tok; }
    if (tok === '<w:tab/>' || tok === '<w:drawing>') { broken = false; return tok; }
    return tok; // (a new paragraph: a break just before still counts)
  });
}
function newPageStyles(stylesXml) {
  const out = new Set();
  for (const m of (stylesXml || '').matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    if (/<w:pageBreakBefore(?: w:val="(?:1|true|on)")?\/>/.test(m[2])) out.add(m[1]);
  }
  return out;
}

// The file's heading styles (by Word's outline levels, or named "heading 1"… and "Title" in styles.xml,
// whatever Word's language calls them), as docx-preview names them on the page, with their levels:
// "docx_<style id>:<level>".
function headingClasses(stylesXml) {
  const out = [];
  for (const m of (stylesXml || '').matchAll(/<w:style\b[^>]*w:type="paragraph"[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const name = m[2].match(/<w:name w:val="([^"]+)"/)?.[1] || '';
    // (its level, 1 for Heading 1; the title 0)
    const outline = m[2].match(/<w:outlineLvl w:val="([0-8])"/)?.[1];
    const named = name.match(/^heading ([1-9])$/i)?.[1];
    const level = outline != null ? Number(outline) + 1 : named ? Number(named) : /^title$/i.test(name) ? 0 : null;
    if (level !== null) out.push(`docx_${m[1].replace(/[ .]+/g, '-').replace(/[&]+/g, 'and').toLowerCase()}:${level}`);
  }
  return out;
}

export async function renderWord(bytes, into) {
  into.innerHTML = '';
  // the page numbers marked, and the heading styles noted (the file on disk is never touched: this is
  // a copy in memory)
  let file = new Blob([bytes]);
  let baseSize = '10pt';
  let baseFont = '';
  let levels = new Map();
  try {
    const zip = await JSZip.loadAsync(bytes);
    const stylesXml = await zip.file('word/styles.xml')?.async('string');
    const docXml = await zip.file('word/document.xml')?.async('string');
    if (docXml) zip.file('word/document.xml', dropDoubleBreaks(docXml, newPageStyles(stylesXml)));
    for (const name of Object.keys(zip.files).filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n))) {
      const xml = await zip.file(name).async('string');
      const marked = markFields(xml);
      if (marked !== xml) zip.file(name, marked);
    }
    const heads = headingClasses(stylesXml);
    into.dataset.headings = heads.map((h) => h.split(':')[0]).join(' ');
    levels = new Map(heads.map((h) => [h.split(':')[0], Number(h.split(':')[1])]));
    // the document's own default size (Word's is 10 pt when the file doesn't say)
    const defaults = stylesXml?.match(/<w:rPrDefault>([\s\S]*?)<\/w:rPrDefault>/)?.[1] || '';
    baseSize = `${(Number(defaults.match(/<w:sz w:val="(\d+)"/)?.[1]) || 20) / 2}pt`;
    baseFont = defaults.match(/<w:rFonts [^>]*w:ascii="([^"]+)"/)?.[1] || '';
    file = await zip.generateAsync({ type: 'blob' });
  } catch {} // (anything odd: drawn as it is)
  const styles = document.createElement('div');
  const body = document.createElement('div');
  into.append(styles, body);
  await renderAsync(file, body, styles, {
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
  // Line spacing as Word spaces it. The pages otherwise took Writ's own spacing and size (13 px, lines
  // of 19 px) wherever the file says nothing, which made a table's rows half as tall again as in Word
  // and pushed text past the foot of the page (his budget document). And Word's "multiple" spacing
  // (1.1 lines) counts in the font's own lines, about 1.15 times its size for Arial, Times and the
  // like, where docx-preview counted in the bare size.
  const look = document.createElement('style');
  // (the space under a page's last paragraph is dropped, as Word drops it at the foot of a page;
  // an empty paragraph is one line of its own spacing, as in Word, not docx-preview's 1 em at least:
  // the file's half-line spacers between a table and the next heading came out twice as tall)
  look.textContent = `.docx-wrapper > section.docx { line-height: 1.15; font-size: ${baseSize};${baseFont ? ` font-family: '${baseFont.replace(/'/g, '')}', sans-serif;` : ''} }
.docx-wrapper > section.docx p { min-height: 0; }
.docx-wrapper > section.docx > article > :last-child { margin-bottom: 0; }
.docx-wrapper > section.docx p:empty::before { content: '\\200B'; }`;
  styles.append(look);
  // A line is as tall as the largest words on it, and a paragraph's own size counts as well (Word: the
  // paragraph mark's). docx-preview puts the size on the words only, so a table of 9 pt words had lines
  // as tall as 10 pt ones: each paragraph takes the size and face of its first words.
  for (const p of body.querySelectorAll('section.docx p')) {
    if (p.style.fontSize) continue;
    const first = [...p.querySelectorAll('span')].find((s) => s.style.fontSize && s.textContent.trim());
    if (!first) continue;
    p.style.fontSize = first.style.fontSize;
    if (first.style.fontFamily) p.style.fontFamily = first.style.fontFamily;
  }
  for (const el of body.querySelectorAll('[style*="line-height"]')) {
    const v = el.style.lineHeight;
    if (/^\d+(\.\d+)?$/.test(v)) el.style.lineHeight = (Number(v) * 1.15).toFixed(3);
  }
  // A cell's lines drawn inside its margins, as Word draws them, rather than added to the row's height
  // (half a point a row, which over a page of tables came to a few lines too many)
  for (const td of body.querySelectorAll('section.docx td')) {
    const cs = getComputedStyle(td);
    for (const side of ['Top', 'Bottom']) {
      const line = parseFloat(cs[`border${side}Width`]) || 0;
      const pad = parseFloat(cs[`padding${side}`]) || 0;
      if (line && pad) td.style[`padding${side}`] = `${Math.max(0, pad - line)}px`;
    }
  }
  // Where a page broke inside a paragraph, docx-preview leaves its empty first half at the foot of the
  // page before: with its spacing it ran past the page's foot, and a list item's left a lone bullet
  // there. Empty paragraphs at the very end of a page are taken away.
  for (const article of body.querySelectorAll('section.docx > article')) {
    for (let last = article.lastElementChild; last?.tagName === 'P' && !last.textContent.replace(/\u200B/g, '').trim() && !last.querySelector('img, svg, canvas'); last = article.lastElementChild) last.remove();
  }
  // The headings marked as headings (they're drawn as plain paragraphs), with their levels: a PDF of
  // the view takes its bookmarks from them. (A document's title, which Word keeps out of its own
  // navigation, isn't one.)
  for (const [cls, level] of levels) {
    if (!level) continue;
    for (const p of body.querySelectorAll(`section.docx article p.${CSS.escape(cls)}`)) {
      if (!p.textContent.replace(/\u200B/g, '').trim()) continue;
      p.setAttribute('role', 'heading');
      p.setAttribute('aria-level', String(Math.min(level, 6)));
    }
  }
  const pages = [...body.querySelectorAll('section.docx')];
  // A page whose writing comes out a hair longer than Word's (a few pixels: the letters' own measures
  // differ a little) lets its last line reach into the foot margin, as Word's last line can, rather
  // than spilling a sliver onto a page of its own in a PDF. Only a little: more than that stays as it
  // is, so nothing is ever hidden.
  for (const page of pages) {
    const tall = parseFloat(page.style.minHeight) * (4 / 3); // (pt to px)
    const article = page.querySelector(':scope > article');
    const over = page.scrollHeight - tall;
    if (article && tall && over > 0.5 && over <= 12) article.style.marginBottom = `${-over}px`;
  }
  pages.forEach((page, i) => {
    const walk = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    for (let t; (t = walk.nextNode()); ) {
      if (t.nodeValue.includes('\uE000')) t.nodeValue = t.nodeValue.replaceAll(MARK.PAGE, String(i + 1)).replaceAll(MARK.NUMPAGES, String(pages.length));
    }
  });
  return pages;
}

// Where each of the document's headings is in the view, in order, found by its words among the
// paragraphs in the file's heading styles (the outline's headings come from the same file). The same
// words often come earlier too, in a list of contents or a table's cell, so those are passed over; a
// heading that isn't in a heading style is looked for among all the paragraphs after the one before.
// A heading not found gives null.
export function wordHeadings(into, texts) {
  const norm = (t) => t.replace(/\s+/g, ' ').trim();
  const paras = [...into.querySelectorAll('section.docx article p')];
  const styled = new Set((into.dataset.headings || '').split(' ').filter(Boolean));
  const isHeading = (p) => [...p.classList].some((c) => styled.has(c));
  let i = 0;
  return texts.map((t) => {
    const want = norm(t);
    const at = (pick) => {
      for (let j = i; j < paras.length; j++) if (pick(paras[j]) && norm(paras[j].textContent) === want) return j;
      return -1;
    };
    let j = at(isHeading);
    if (j < 0) j = at(() => true);
    if (j < 0) return null;
    i = j + 1;
    return paras[j];
  });
}
