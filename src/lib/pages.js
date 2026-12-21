// Pages on the sheet (0.3.4, his decision: "the sheet is one long sheet; we do need page breaks").
//
// Writ's own page is A4 with 2.5 cm margins, the same as the PDF it exports. This works out where each
// page ends, the way the PDF breaks them, and the same code runs in both places:
//   - on the sheet (editor.js), where a gap between two sheets is drawn at each break, and
//   - on the page the PDF is printed from (print.js), where each break becomes a forced page break.
// So what's shown as page 3 on the sheet is page 3 in the PDF.
//
// The rules, as a word processor's:
//   - a paragraph may run on to the next page, but leaves at least two lines behind and takes at least
//     two with it (otherwise it moves to the next page whole);
//   - a heading is never left alone at the foot of a page: it goes over with what follows;
//   - a list item, a quote, a picture and a table row are never cut in two (a table that fits on one
//     page goes over whole; a longer one breaks between rows).
//
// Measured in the sheet's own pixels (96 to the inch, whatever the zoom), from the top of the writing.

export const A4H = 1122.52; // 297 mm
export const MARGIN = 94; // 2.5 cm (94.5 px), as on the sheet
export const BODY = A4H - 2 * MARGIN; // the writing's height on a page
export const GAP = 28; // the desk between two sheets on screen
export const PITCH = A4H + GAP; // from one page's top to the next's, on screen
export const pageTop = (k) => k * PITCH; // where page k's writing starts (page 0's at the top)

const ROW = 'row';
const LINES = 'lines';
const HEADING = 'heading';
const BLOCK = 'block';

// The pieces the writing is laid out in, in order, each with its place (top and bottom, without the
// margins) measured as it is now (with no breaks put in).
function pieces(root, z) {
  const top0 = root.getBoundingClientRect().top;
  const place = (el) => {
    const r = el.getBoundingClientRect();
    return { top: (r.top - top0) / z, bottom: (r.bottom - top0) / z };
  };
  const shown = (el) => el.getClientRects().length > 0; // (folded sections are left out)
  const out = [];
  for (const el of root.children) {
    if (el.classList.contains('page-turn') || !shown(el)) continue;
    const tag = el.tagName;
    if (tag === 'P') out.push({ el, kind: LINES, ...place(el) });
    else if (/^H[1-6]$/.test(tag)) out.push({ el, kind: HEADING, ...place(el) });
    else if (tag === 'UL' || tag === 'OL') {
      for (const li of el.children) if (li.tagName === 'LI' && shown(li)) out.push({ el: li, kind: BLOCK, ...place(li) });
    } else if (tag === 'TABLE' || el.querySelector?.(':scope > table')) {
      const p = place(el);
      if (p.bottom - p.top <= BODY) out.push({ el, kind: BLOCK, ...p });
      else for (const tr of el.querySelectorAll('tr')) out.push({ el: tr, kind: ROW, ...place(tr) });
    } else out.push({ el, kind: BLOCK, ...place(el) });
  }
  return { out, top0 };
}

// A paragraph's lines, from its line height (the same for every line of a paragraph here).
function linesOf(el, top0, z) {
  const cs = getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight);
  const r = el.getBoundingClientRect();
  const top = (r.top - top0) / z + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0);
  const height = (r.bottom - r.top) / z - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
  const n = lh > 0 ? Math.max(1, Math.round(height / lh)) : 1;
  return Array.from({ length: n }, (_, i) => ({ top: top + i * lh, bottom: top + (i + 1) * lh }));
}

// Where the page breaks go: a list of { el, kind: 'before' | 'line' | 'row', line (for 'line'), page,
// top (where the piece or line starts now, before any break is put in) }. `z`: the zoom.
export function paginate(root, z = 1) {
  const { out: list, top0 } = pieces(root, z);
  const breaks = [];
  let page = 0;
  let shift = 0; // how far everything from here on moves down because of the breaks above it
  let end = BODY; // the foot of the current page's writing
  let heads = []; // the headings just before this piece, on this page
  const fits = (b) => b + shift <= end + 0.5;
  const startPage = (top) => {
    page += 1;
    shift = pageTop(page) - top;
    end = pageTop(page) + BODY;
  };
  for (let i = 0; i < list.length; i++) {
    const u = list[i];
    const atTop = u.top + shift <= pageTop(page) + 0.5;
    if (fits(u.bottom) || (atTop && u.kind !== LINES)) {
      heads = u.kind === HEADING ? [...heads, u] : [];
      continue;
    }
    if (u.kind === LINES) {
      const lines = linesOf(u.el, top0, z);
      let from = 0; // the first line still to place
      let whole = false;
      for (;;) {
        let k = from;
        while (k < lines.length && fits(lines[k].bottom)) k++;
        if (k >= lines.length) break; // the rest fits
        const here = k - from; // lines that fit on this page
        const left = lines.length - k; // lines that don't
        let at;
        if (here >= 2 && left >= 2) at = k;
        else if (here >= 3 && left === 1) at = k - 1;
        else if (from === 0 && lines[0].top + shift > pageTop(page) + 0.5) {
          whole = true; // too few lines to leave behind: the paragraph goes over whole
          break;
        } else at = Math.max(k, from + 1); // (a paragraph taller than a page: as many as fit)
        breaks.push({ el: u.el, kind: 'line', line: at, page: page + 1, top: lines[at].top });
        startPage(lines[at].top);
        from = at;
      }
      if (!whole) {
        heads = [];
        continue;
      }
    }
    // the piece goes to the next page, and the headings just before it go with it
    let target = u;
    if (heads.length && heads[0].top + shift > pageTop(page) + 0.5) target = heads[0];
    breaks.push({ el: target.el, kind: target.kind === ROW ? 'row' : 'before', page: page + 1, top: target.top });
    startPage(target.top);
    if (target !== u) {
      heads = [];
      i = list.indexOf(target) - 1; // (the headings and the piece are placed again on the new page)
    } else {
      heads = [];
      i -= 1; // (placed again: a paragraph may still run on further)
    }
  }
  return { breaks, pages: page + 1 };
}

// Where a paragraph's line begins in its text: the text node and the offset of its first letter.
// `y`: a quarter of the way down the line (its first letters' middles are below it, the line above's
// well above), in the page's own (client) pixels.
export function lineStart(p, y) {
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  const r = document.createRange();
  const mid = (node, i) => {
    r.setStart(node, i);
    r.setEnd(node, i + 1);
    const b = r.getBoundingClientRect();
    return b.top + b.height / 2;
  };
  for (let t; (t = walker.nextNode()); ) {
    const n = t.length;
    if (!n || mid(t, n - 1) < y) continue;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (mid(t, m) >= y) hi = m;
      else lo = m + 1;
    }
    return { node: t, offset: lo };
  }
  return null;
}
