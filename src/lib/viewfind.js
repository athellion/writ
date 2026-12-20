// Find in the "as Word" view: the same handles as the editors' find (setFind, findStep…), over the drawn
// pages. Matches are marked with the browser's own highlights (nothing in the page is changed), the one
// being looked at more strongly; it can't replace, as the view can't be changed.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createViewFinder(root) {
  let matches = [];
  let current = -1;
  const paint = () => {
    if (!globalThis.CSS?.highlights) return;
    CSS.highlights.set('writ-match', new Highlight(...matches.filter((_, i) => i !== current)));
    CSS.highlights.set('writ-match-current', new Highlight(...(matches[current] ? [matches[current]] : [])));
  };
  const reveal = () => {
    const r = matches[current];
    if (!r) return;
    const el = r.startContainer.parentElement;
    el?.scrollIntoView({ block: 'center', behavior: 'instant' });
  };
  return {
    readOnly: true,
    setFind(query, { caseSensitive = false, wholeWords = false } = {}) {
      matches = [];
      current = -1;
      if (query) {
        const re = new RegExp(wholeWords ? `(?<![\\p{L}\\p{N}_])${escapeRe(query)}(?![\\p{L}\\p{N}_])` : escapeRe(query), `gu${caseSensitive ? '' : 'i'}`);
        // paragraph by paragraph (and table cell by cell), so a match can run across Word's pieces of text
        for (const block of root.querySelectorAll('section.docx p')) {
          const nodes = [];
          const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
          let text = '';
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            nodes.push({ n, at: text.length });
            text += n.data;
          }
          const where = (i) => {
            let k = nodes.length - 1;
            while (k > 0 && nodes[k].at > i) k--;
            return [nodes[k].n, i - nodes[k].at];
          };
          for (const m of text.matchAll(re)) {
            if (!m[0].length) continue;
            const r = new Range();
            r.setStart(...where(m.index));
            const [en, eo] = where(m.index + m[0].length - 1);
            r.setEnd(en, eo + 1);
            matches.push(r);
          }
        }
        current = matches.length ? 0 : -1;
      }
      paint();
      reveal();
    },
    clearFind() {
      matches = [];
      current = -1;
      paint();
    },
    findState: () => ({ count: matches.length, current }),
    findStep(dir) {
      if (!matches.length) return;
      current = (current + dir + matches.length) % matches.length;
      paint();
      reveal();
    },
    replaceCurrent() {},
    replaceAll: () => 0,
  };
}
