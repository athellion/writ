<script>
  // One document, in its own window: the bar at the top (its name, the outline and the menu), the
  // formatting toolbar, the outline beside the page, the sheet of paper the document is written on, and
  // a quiet status line with the word counts.
  //
  // A document is one of two kinds, each with its own editor behind the same controls: a Word document
  // (the document editor, lib/editor.js) or a Markdown document (Markdown mode, lib/mdeditor.js). The
  // page talks to either through the same handles (`doc.active()`, `doc.run('bold')`, `doc.outline()`…).
  import { onMount, tick } from 'svelte';
  import { createDocEditor, createEditor } from './lib/editor.js';
  import { createMdEditor, pictureUrl } from './lib/mdeditor.js';
  import { toMarkdown, fromMarkdown } from './lib/convert.js';
  import { isPicture, readPicture } from './lib/pictures.js';
  import { renderWord, wordHeadings } from './lib/wordview.js';
  import { A4H, GAP } from './lib/pages.js';
  import { createViewFinder } from './lib/viewfind.js';
  import Mark from './components/Mark.svelte';
  import Outline from './components/Outline.svelte';
  import FindBar from './components/FindBar.svelte';
  import Settings from './components/Settings.svelte';
  import Shortcuts from './components/Shortcuts.svelte';

  const writ = window.writ;
  let host = $state();
  let desk = $state();
  let doc = $state.raw(null); // the editor's handles
  let kind = $state('docx'); // 'docx' or 'md'

  let name = $state('Untitled');
  let path = $state(null);
  let saved = ''; // the document as last saved or opened (to tell whether anything has changed)
  let dirty = $state(false);
  let left = $state([]); // what the file had that Writ couldn't bring in
  let leftShown = $state(true);
  let form = $state({ encodingLabel: 'UTF-8', eolLabel: 'Windows (CRLF)' }); // a Markdown file's own form
  let base = null; // the document's folder as a file address (a Markdown document's pictures are found from there)
  // The "as Word" view (0.3.0): a Word file shown as Word lays it out, read only. A file with formatting
  // of its own opens in it (his rule); Edit (Ctrl+E) goes to Writ's own page.
  let view = $state(null); // null, or 'word'
  let viewHost = $state();
  let viewFind = $state.raw(null); // find, over the view's pages
  let viewPages = $state(0);
  let focusMode = $state(false); // focus mode: nothing but the writing, the window filling the screen
  let plain = $state(false); // Markdown mode: showing the plain text
  let settings = $state({ theme: 'system', outline: true, outlineWidth: 248, darkPages: true, dark: false });
  let version = $state('');
  let zoom = $state(100);
  let pages = $state(0); // how many pages the sheet holds (a Word document; Markdown mode has none)
  let menuOpen = $state(false);
  let tableMenu = $state(false);
  let showSettings = $state(false);
  let showShortcuts = $state(false);
  let finding = $state(null); // null, or { replace } while the find bar is open
  let asking = $state(false); // "Save changes?" when closing
  let overwrite = $state(null); // "Save over the original?" (it had things Writ couldn't bring in)
  let switching = $state(null); // "Switch to Markdown mode?" / "Save as a Word document?"
  let disk = $state(null); // the file changed on disk while there were unsaved changes
  let linking = $state(null); // the link box: { href }
  let toast = $state(null);
  let toastTimer;

  // what the toolbar shows as on, the outline and the counts: refreshed as the document changes
  let active = $state({});
  let heads = $state([]);
  let here = $state(null);
  let count = $state({ words: 0, section: null, chosen: 0 });

  // The page button in the title bar (his wish, 21 December 2026): Day page → Night page → Slate page
  // and round again. It sets the look outright; "Like Windows" stays in Settings.
  const pageNow = $derived(!settings.dark ? 'day' : settings.nightPage === 'slate' ? 'slate' : 'night');
  const PAGE_NAMES = { day: 'Day page', night: 'Night page', slate: 'Slate page' };
  async function nextPage() {
    const next = { day: { theme: 'dark', nightPage: 'paper' }, night: { theme: 'dark', nightPage: 'slate' }, slate: { theme: 'light' } }[pageNow];
    settings = await writ.setSettings(next);
  }

  function look(s) {
    document.documentElement.dataset.theme = s.dark ? 'dark' : 'light';
    document.documentElement.dataset.page = s.nightPage === 'slate' ? 'slate' : 'paper';
  }
  $effect(() => look(settings));

  function say(text, ms = 2200) {
    clearTimeout(toastTimer);
    toast = text;
    toastTimer = setTimeout(() => (toast = null), ms);
  }

  // ---------- following the document ----------
  function refresh() {
    if (!doc) return;
    tools();
    heads = doc.outline();
    track();
    count = doc.counts();
  }

  // Which section the outline lights (1.0, as The Scriptorium): the one the cursor is in while
  // typing or clicking, and the one in view while scrolling (and in the Word view, always the one in
  // view). Above the first heading, the one in view.
  let via = 'caret';
  let caretAt = 0;
  function onSelection() {
    via = 'caret';
    caretAt = Date.now();
    refresh();
  }
  function track() {
    const cur = view ? null : doc.currentHeading();
    here = via === 'caret' && cur != null ? cur : inView();
  }
  // the last heading above a line a little below the top of the desk (under the floating toolbar)
  function inView() {
    if (!desk || !heads.length) return null;
    const y = desk.getBoundingClientRect().top + 140;
    const els = view ? wordHeadings(viewHost, heads.map((h) => h.text)) : null;
    let at = null;
    heads.forEach((h, i) => {
      const top = view ? (els[i] ? els[i].getBoundingClientRect().top : null) : doc.topOf?.(h.pos);
      if (top != null && top <= y) at = h.pos;
    });
    return at;
  }
  let scrollFrame = 0;
  function deskScroll() {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      // (a scroll that follows the cursor while typing isn't him scrolling)
      if (Date.now() - caretAt > 250) via = 'scroll';
      track();
    });
  }
  // the toolbar follows every change at once
  function tools() {
    if (doc) active = doc.active();
  }
  let refreshTimer;
  function soon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 120);
  }
  let changeTimer;
  let settling = false; // the editor tidying a freshly loaded document: not a change he made
  function changed() {
    if (settling) return;
    soon();
    tools();
    // any change marks the document unsaved at once (so closing straight after typing still asks);
    // a moment later it's compared with the saved document, so undoing back to it clears the mark
    if (!dirty) {
      dirty = true;
      writ.changed(true);
    }
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      const was = dirty;
      dirty = doc.snapshot() !== saved;
      if (was !== dirty) writ.changed(dirty);
      if (!path) writ.touched();
    }, 150);
  }

  // The document as it is now becomes "as opened / as saved", once the editor has settled (see
  // settle() in lib/editor.js: the document editor's own tidying isn't a change he made).
  // (0.3.1: the tidying itself also marked the document unsaved for a moment, long enough for the
  // "as Word" view to stand aside when a document ended with a table)
  function baseline() {
    settling = true;
    try {
      doc.settle();
    } finally {
      settling = false;
    }
    saved = doc.snapshot();
    clearTimeout(changeTimer);
    if (dirty) {
      dirty = false;
      writ.changed(false);
    }
  }

  // Puts the right editor on the sheet for this kind of document (replacing the one there).
  function mount(k, content) {
    doc?.destroy();
    host.innerHTML = '';
    kind = k;
    plain = false;
    pages = 0;
    const hooks = { onChange: changed, onSelection, onTransaction: tools, onLinkKey: openLink, onFindKey: (r) => openFind(r), onOpenLink: (href) => writ.openLink(href), onDropFiles: dropOnMarkdown };
    doc = k === 'md' ? createMdEditor(host, { text: content, base, ...hooks }) : createDocEditor(host, { html: content, ...hooks, onPages: (n) => (pages = n) });
    window.__writ = { doc, kind: () => kind, view: () => view, html: () => doc.html?.(), json: () => doc.json?.(), text: () => doc.text?.() }; // (for the tests)
  }

  onMount(async () => {
    const d = await writ.init();
    name = d.name;
    path = d.path;
    left = d.left || [];
    form = d.form;
    base = d.base;
    settings = d.settings;
    version = d.version;
    look(settings);
    mount(d.kind, d.kind === 'md' ? d.text : d.html);
    doc.focus('start');
    baseline();
    doc.layoutPages?.(); // (the pages in place before the window shows)
    refresh();
    document.title = name;
    // a Word file with formatting of its own opens as Word lays it out (drawn before the window shows)
    if (d.kind === 'docx' && d.formatted && d.path) await showWord(true);
    // the document is in: the window can be shown. Said at once, not after an animation frame:
    // Electron holds frames back in a hidden window, so that signal came late or not at all (0.2.3).
    await tick();
    writ.ready();
  });

  writ.onSettings((s) => {
    settings = s;
  });
  writ.onAskClose(() => {
    menuOpen = false;
    asking = true;
  });
  writ.onDisk(({ html, text, left: l, replace }) => {
    const content = kind === 'md' ? text : html;
    if (replace) {
      doc.replace(content);
      baseline();
      dirty = false;
      left = l;
      refresh();
      if (view) showWord(true);
      say('Updated: the file was changed by another program');
    } else disk = { content, left: l };
  });
  writ.onFocusMode((on) => {
    focusMode = on;
  });

  // ---------- the "as Word" view ----------
  // Draws the Word file as it is on disk. Only while nothing is unsaved: the view shows the file, not
  // what's been written since.
  const canShowWord = () => kind === 'docx' && !!path && /\.docx$/i.test(path) && !dirty;
  async function showWord(quiet = false) {
    menuOpen = false;
    if (!canShowWord()) {
      if (!quiet) say(dirty ? 'Save first: the Word view shows the file as it is saved' : 'The Word view is for saved Word documents', 3200);
      return;
    }
    const bytes = await writ.original();
    if (!bytes) return;
    finding = null;
    view = 'word';
    await tick();
    try {
      const pages = await renderWord(bytes, viewHost);
      viewPages = pages.length;
      viewFind = createViewFinder(viewHost);
      via = 'scroll';
      track();
    } catch (e) {
      view = null;
      console.error(`Word view: ${e?.stack || e}`); // (into the diary)
      say(`It can’t be shown as Word lays it out: ${e.message}`, 4000);
    }
  }
  function editHere() {
    menuOpen = false;
    finding = null;
    view = null;
    viewFind = null;
    if (viewHost) viewHost.innerHTML = '';
    leftShown = true;
    doc.focus('start');
    tick().then(() => doc.layoutPages?.()); // (the sheet is shown again: its pages laid out)
    refresh();
  }
  const toggleView = () => (view ? editHere() : showWord());
  // the outline in the view: a heading takes you to it on the drawn pages
  function jumpInView(pos) {
    const i = heads.findIndex((h) => h.pos === pos);
    const el = wordHeadings(viewHost, heads.map((h) => h.text))[i];
    el?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  // A Markdown document's pictures, written relative to its folder, as addresses the page can show.
  function withPictures(html) {
    const dom = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    for (const img of dom.querySelectorAll('img')) {
      const url = pictureUrl(img.getAttribute('src'), base);
      if (url) img.setAttribute('src', url);
      else img.remove();
    }
    return dom.body.firstChild.innerHTML;
  }

  // ---------- Export as PDF ----------
  // The document on A4 as it is on the sheet (in the Word view: as Word laid it out). Pictures in a
  // Markdown document are found from its folder.
  async function exportPdf() {
    menuOpen = false;
    let html = '';
    if (!view) html = kind === 'md' ? withPictures(fromMarkdown(doc.text())) : doc.html();
    say('Making the PDF…', 8000);
    const r = await writ.exportPdf({ html, word: view === 'word', title: doc.title() || name.replace(/\.[^.]+$/, '') });
    if (r.ok) say(`Exported: ${r.name}${r.pages ? ` (${r.pages} ${r.pages === 1 ? 'page' : 'pages'})` : ''}`, 3000);
    else if (r.error) say(`No PDF: ${r.error}`, 5000);
    else toast = null;
  }

  // ---------- pictures ----------
  // the Picture button: one picture from a file, where the cursor is
  async function pickPicture() {
    const p = await writ.pickPicture();
    if (!p?.ok) {
      if (p?.error) say(`Not put in: ${p.error}`, 4000);
      doc.focus();
      return;
    }
    if (kind === 'md') doc.insertPicture({ src: p.address, alt: p.name });
    else {
      try {
        doc.insertPicture(await readPicture(new File([p.bytes], p.name, { type: p.mime })));
      } catch {
        say('That file isn’t a picture Writ can show', 3000);
      }
    }
    refresh();
  }
  // files dropped on a Markdown document: pictures go in as "![…](…)", anything else opens
  async function dropOnMarkdown(files) {
    const pics = files.filter(isPicture);
    if (pics.length) for (const p of await writ.pictureAddresses(pics)) doc.insertPicture({ src: p.address, alt: p.name });
    const rest = files.filter((f) => !isPicture(f));
    if (rest.length) writ.dropFiles(rest);
  }

  // ---------- focus mode ----------
  // Nothing but the writing: the window fills the screen, the bars and the outline step away. Esc (or
  // F11 again) brings everything back.
  async function toggleFocus() {
    menuOpen = false;
    focusMode = await writ.setFocusMode(!focusMode);
    if (focusMode) say('Focus mode: Esc to leave', 2400);
    doc?.focus();
  }

  // ---------- saving ----------
  async function save(as = false, force = false) {
    menuOpen = false;
    // the Word view shows the file as it is: there's nothing to save until it's edited
    if (view) {
      say('Nothing to save: this is the file as it is. Edit (Ctrl+E) to write in it.', 3200);
      return false;
    }
    // the original had things Writ couldn't bring in: saving over it would lose them, so ask first
    if (!as && !force && path && left.length) {
      overwrite = true;
      return false;
    }
    const snap = doc.snapshot();
    const r = await writ.save(kind === 'md' ? { kind, text: doc.text(), as, title: doc.title() } : { kind, json: doc.json(), as, title: doc.title() });
    if (!r.ok) {
      if (r.error) say(`Not saved: ${r.error}`, 5000);
      return false;
    }
    saved = snap;
    dirty = doc.snapshot() !== saved;
    writ.changed(dirty);
    name = r.name;
    path = r.path;
    if (r.form) form = r.form;
    if (r.base !== undefined && r.base !== base) {
      base = r.base;
      doc.setBase?.(base);
    }
    left = [];
    document.title = name;
    say(r.changed ? 'Saved — as UTF-8, since some characters need it' : 'Saved', r.changed ? 4000 : 1400);
    return true;
  }
  async function overwriteAnswer(how) {
    overwrite = null;
    if (how === 'copy') await save(true);
    else if (how === 'over') await save(false, true);
    doc.focus();
    if (asking && !dirty) writ.close();
  }
  async function closeAnswer(how) {
    if (how === 'cancel') {
      asking = false;
      writ.kept(); // (if Windows was shutting down, it isn't any more: nothing else is asked about)
      doc.focus();
      return;
    }
    if (how === 'save') {
      const ok = await save();
      if (!ok) return; // (cancelled, or waiting for "save over the original?")
    }
    writ.close();
  }
  function keepTheirs() {
    doc.replace(disk.content);
    left = disk.left;
    baseline();
    dirty = false;
    writ.changed(false);
    disk = null;
    refresh();
  }

  // ---------- the two kinds ----------
  // The document editor's JSON for some Markdown text (read by a hidden document editor).
  function jsonOf(text) {
    const el = document.createElement('div');
    const e = createEditor(el, { html: withPictures(fromMarkdown(text)) });
    const json = e.getJSON();
    e.destroy();
    return json;
  }
  // Markdown mode on or off (Ctrl+M). A new, unsaved document simply changes kind; a saved one is saved
  // as the other kind ("Save as .md" / "Save as .docx", his decision), after saying what won't come along.
  function toggleMode() {
    menuOpen = false;
    if (view) return say('Edit (Ctrl+E) first: the Word view shows the file as it is', 3200);
    const to = kind === 'md' ? 'docx' : 'md';
    const lost = to === 'md' ? toMarkdown(doc.json()).lost : [];
    const empty = !doc.title() && !path;
    if (empty) return switchNow(to);
    switching = { to, lost, saved: !!path, left: [...left] };
  }
  async function switchNow(to) {
    const was = switching;
    switching = null;
    // (a Markdown document's pictures, found from its folder, come along into the document editor)
    const content = to === 'md' ? toMarkdown(doc.json()).text : withPictures(fromMarkdown(doc.text()));
    const blank = !doc.title();
    if (path) {
      // saved as the other kind; the window then holds the new file
      const r = await writ.save(to === 'md' ? { kind: 'md', text: content, title: doc.title() } : { kind: 'docx', json: jsonOf(doc.text()), title: doc.title() });
      if (!r.ok) {
        if (r.error) say(`Not saved: ${r.error}`, 5000);
        return;
      }
      base = r.base ?? base;
      mount(to, content);
      baseline();
      dirty = false;
      writ.changed(false);
      name = r.name;
      path = r.path;
      if (r.form) form = r.form;
      left = [];
      document.title = name;
      say(to === 'md' ? 'Saved as Markdown: now in Markdown mode' : 'Saved as a Word document');
    } else {
      mount(to, content);
      writ.setKind(to);
      if (blank) baseline();
      else saved = '\u0000'; // (an untitled document that was written in stays unsaved)
      changed();
      say(to === 'md' ? 'Markdown mode' : 'Back to a Word document');
    }
    refresh();
    doc.focus();
    void was;
  }
  function togglePlain() {
    if (kind !== 'md') return;
    menuOpen = false;
    plain = !plain;
    doc.setPlain(plain);
    doc.focus();
  }
  async function exportDocx() {
    menuOpen = false;
    const r = await writ.exportDocx(jsonOf(doc.text()), doc.title());
    if (r.ok) say(`Exported: ${r.name}`, 2600);
    else if (r.error) say(`Not exported: ${r.error}`, 5000);
  }

  // ---------- formatting ----------
  const run = (cmd) => {
    doc.run(cmd);
    tools();
  };
  function setStyle(v) {
    doc.setStyle(v);
    tools();
  }
  // the link box: the address of the link at the cursor, or a new one for the chosen words
  async function openLink() {
    menuOpen = false;
    linking = { href: doc.linkHref() };
    await tick();
    document.querySelector('.linkbox input')?.select();
  }
  function applyLink(e) {
    e?.preventDefault();
    let href = linking.href.trim();
    linking = null;
    if (!href) return doc.removeLink();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) href = /@/.test(href) && !/\//.test(href) ? `mailto:${href}` : `https://${href}`;
    doc.setLink(href);
  }
  function removeLink() {
    linking = null;
    doc.removeLink();
  }
  // the table button: a new table, or (in a table) its rows and columns
  function tableButton() {
    if (active.table) tableMenu = !tableMenu;
    else if (!active.table) {
      doc.insertTable();
      refresh();
    }
  }
  function tableAction(cmd) {
    tableMenu = false;
    run(cmd);
    refresh();
  }

  // ---------- the outline ----------
  async function toggleOutline() {
    settings = await writ.setSettings({ outline: !settings.outline });
  }

  // ---------- find ----------
  function openFind(replace = false) {
    menuOpen = false;
    const seed = view ? String(getSelection() || '').slice(0, 80) : doc.selectedText().slice(0, 80);
    finding = { replace: replace && !view, seed, at: Date.now() };
  }

  // ---------- keys ----------
  function key(e) {
    const mod = e.ctrlKey || e.metaKey;
    if (asking || overwrite || switching) {
      if (e.key === 'Escape') overwrite ? overwriteAnswer('cancel') : switching ? (switching = null) : closeAnswer('cancel');
      return;
    }
    if (e.key === 'F11') {
      e.preventDefault();
      toggleFocus();
      return;
    }
    if (e.key === 'Escape' && (menuOpen || showSettings || showShortcuts || linking || finding || tableMenu)) {
      // one thing at a time: the topmost closes first
      if (menuOpen || showSettings || showShortcuts || linking || tableMenu) {
        menuOpen = showSettings = showShortcuts = tableMenu = false;
        linking = null;
      } else finding = null;
      doc?.focus();
      return;
    }
    if (e.key === 'Escape' && focusMode) {
      toggleFocus();
      return;
    }
    if (!mod || e.defaultPrevented) return; // (keys the editor has already handled)
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); save(e.shiftKey); }
    else if (k === 'n') { e.preventDefault(); writ.newDoc(); }
    else if (k === 'o') { e.preventDefault(); writ.open(); }
    else if (k === 'w') { e.preventDefault(); writ.requestClose(); }
    else if (k === '=' || k === '+') { e.preventDefault(); zoom = Math.min(200, zoom + 10); }
    else if (k === '-') { e.preventDefault(); zoom = Math.max(50, zoom - 10); }
    else if (k === '0' && !e.altKey) { e.preventDefault(); zoom = 100; }
    else if (k === '\\') { e.preventDefault(); toggleOutline(); }
    else if (k === '/') { e.preventDefault(); openShortcuts(); }
    else if (k === 'f') { e.preventDefault(); openFind(false); }
    else if (k === 'h') { e.preventDefault(); openFind(true); }
    else if (k === 'e' && e.shiftKey) { e.preventDefault(); exportPdf(); }
    else if (k === 'e') { e.preventDefault(); toggleView(); }
    else if (k === 'm' && e.shiftKey) { e.preventDefault(); togglePlain(); }
    else if (k === 'm') { e.preventDefault(); toggleMode(); }
  }
  function wheel(e) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoom = Math.max(50, Math.min(200, zoom + (e.deltaY < 0 ? 10 : -10)));
  }
  function drop(e) {
    if (!e.dataTransfer?.files?.length || e.defaultPrevented) return; // (the editor took it: a picture)
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    // a picture dropped beside the sheet goes in at the cursor; other files open as documents
    const pics = files.filter(isPicture);
    if (pics.length && !view) {
      if (kind === 'md') dropOnMarkdown(pics);
      else Promise.all(pics.map(readPicture)).then((ps) => ps.forEach((p) => doc.insertPicture(p))).catch(() => {});
    }
    const rest = files.filter((f) => !isPicture(f));
    if (rest.length) writ.dropFiles(rest);
  }
  // a click on the desk around the sheet puts the cursor in the document
  function deskClick(e) {
    if (view) return;
    if (e.target === desk || e.target.classList?.contains('sheet')) {
      e.preventDefault();
      const r = host.getBoundingClientRect();
      doc.focus(e.clientY > r.bottom ? 'end' : undefined);
    }
  }
  function menuItem(fn) {
    return () => {
      menuOpen = false;
      fn();
    };
  }
  function openShortcuts() {
    menuOpen = false;
    showSettings = false;
    showShortcuts = true;
  }
  function openSettings() {
    menuOpen = false;
    showShortcuts = false;
    showSettings = true;
  }
  const plural = (n, one, many) => `${n.toLocaleString('nb-NO')} ${n === 1 ? one : many}`;
  const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
  const NO_MD = 'Markdown has no underline';
</script>

<svelte:window onkeydown={key} onwheel={wheel} ondragover={(e) => e.preventDefault()} ondrop={drop} />

<div class="app" class:focus={focusMode}>
  <header class="top">
    <span class="mark"><Mark size={18} /></span>
    <span class="name" title={path || 'Not saved yet'}>{name}{#if dirty}<span class="dot" title="Not saved">•</span>{/if}</span>
    {#if view}
      <button class="kind on" title="Shown as Word lays it out: its own fonts, colours and pages. Read only. Click (or Ctrl+E) to write in it on Writ’s own page." onclick={editHere}>As Word</button>
    {/if}
    {#if kind === 'md'}
      <button class="kind" class:on={plain} title={plain ? 'Showing the plain text of the file. Click (or Ctrl+Shift+M) to show it formatted again.' : 'Markdown mode: the text is the file, drawn as it reads. Click (or Ctrl+Shift+M) to see the plain text.'} onclick={togglePlain}>{plain ? 'Plain text' : 'Markdown'}</button>
    {/if}
    <span class="gap"></span>
    <button class="btn icon page" title="{PAGE_NAMES[pageNow]}: click for the {PAGE_NAMES[{ day: 'night', night: 'slate', slate: 'day' }[pageNow]].toLowerCase()}" aria-label="The page: {PAGE_NAMES[pageNow]}" data-page={pageNow} onclick={nextPage}>
      {#if pageNow === 'day'}
        <!-- the sun: the vellum page -->
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
      {:else if pageNow === 'night'}
        <!-- the moon: warm dark paper -->
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 14.6A7.8 7.8 0 0 1 9.4 4.5a7.8 7.8 0 1 0 10.1 10.1z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /></svg>
      {:else}
        <!-- the moon on a slate: The Scriptorium's director sheet -->
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M16.4 13.6a4.8 4.8 0 0 1-6-6 4.8 4.8 0 1 0 6 6z" fill="currentColor" /></svg>
      {/if}
    </button>
    <button class="btn icon" class:on={settings.outline} title={settings.outline ? 'Hide the outline (Ctrl+\\)' : 'Show the outline (Ctrl+\\)'} aria-label="Outline" aria-pressed={settings.outline} onclick={toggleOutline}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M9 4.5v15" stroke="currentColor" stroke-width="1.7" /><path d="M5.6 8.5h1.6M5.6 11.5h1.6M5.6 14.5h1.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
    </button>
    <button class="btn icon" class:on={menuOpen} title="Menu" aria-label="Menu" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6" fill="currentColor" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><circle cx="18.5" cy="12" r="1.6" fill="currentColor" /></svg>
    </button>
  </header>

  {#if menuOpen}
    <button class="scrim" aria-label="Close the menu" onclick={() => (menuOpen = false)}></button>
    <div class="menu" role="menu">
      <button role="menuitem" onclick={menuItem(() => writ.newDoc())}>New document <kbd>Ctrl+N</kbd></button>
      <button role="menuitem" onclick={menuItem(() => writ.open())}>Open… <kbd>Ctrl+O</kbd></button>
      {#if !view}
        <button role="menuitem" onclick={() => save(false)}>Save <kbd>Ctrl+S</kbd></button>
        <button role="menuitem" onclick={() => save(true)}>Save as… <kbd>Ctrl+Shift+S</kbd></button>
      {/if}
      <button role="menuitem" onclick={exportPdf}>Export as PDF… <kbd>Ctrl+Shift+E</kbd></button>
      {#if kind === 'md'}<button role="menuitem" onclick={exportDocx}>Export as a Word document…</button>{/if}
      <hr />
      {#if view}
        <button role="menuitem" onclick={editHere}>Edit in Writ <kbd>Ctrl+E</kbd></button>
      {:else if kind === 'docx' && path}
        <button role="menuitem" disabled={dirty} title={dirty ? 'Save first: it shows the file as it is saved' : ''} onclick={() => showWord()}>Show as laid out in Word <kbd>Ctrl+E</kbd></button>
      {/if}
      <button role="menuitem" onclick={toggleMode}>Markdown mode <span class="tick">{kind === 'md' ? '✓' : ''}</span><kbd>Ctrl+M</kbd></button>
      {#if kind === 'md'}<button role="menuitem" onclick={togglePlain}>Show plain text <span class="tick">{plain ? '✓' : ''}</span><kbd>Ctrl+Shift+M</kbd></button>{/if}
      <button role="menuitem" onclick={menuItem(toggleOutline)}>Outline <span class="tick">{settings.outline ? '✓' : ''}</span><kbd>Ctrl+\</kbd></button>
      <button role="menuitem" onclick={toggleFocus}>Focus mode <span class="tick">{focusMode ? '✓' : ''}</span><kbd>F11</kbd></button>
      <hr />
      <button role="menuitem" onclick={() => openFind(false)}>Find <kbd>Ctrl+F</kbd></button>
      {#if !view}<button role="menuitem" onclick={() => openFind(true)}>Find and replace <kbd>Ctrl+H</kbd></button>{/if}
      {#if path}<button role="menuitem" onclick={menuItem(() => writ.showInFolder())}>Show in folder</button>{/if}
      <hr />
      <button role="menuitem" onclick={openShortcuts}>Keyboard shortcuts <kbd>Ctrl+/</kbd></button>
      <button role="menuitem" onclick={openSettings}>Settings</button>
    </div>
  {/if}

  {#if left.length && leftShown && !view}
    <div class="notice">
      <span>This document has {list(left)}, which Writ can’t show yet. The file itself is untouched; saving over it would leave them out, so Save as keeps the original safe.</span>
      <button class="btn small" onclick={() => save(true)}>Save as a copy…</button>
      <button class="btn small" onclick={() => (leftShown = false)}>OK</button>
    </div>
  {/if}
  {#if disk}
    <div class="notice">
      <span>Another program changed this file. Your unsaved changes are still here.</span>
      <button class="btn small" onclick={keepTheirs}>Load theirs</button>
      <button class="btn small" onclick={() => (disk = null)}>Keep mine</button>
    </div>
  {/if}

  <div class="body">
    {#if settings.outline}
      <Outline {heads} {here} readonly={!!view} width={settings.outlineWidth || 248} onresize={(w) => (settings = { ...settings, outlineWidth: w })} onresized={async (w) => { settings = await writ.setSettings({ outlineWidth: w }); }} onjump={(pos) => (view ? jumpInView(pos) : doc.goTo(pos))} onfold={(pos) => (doc.toggleFold(pos), refresh())} onmove={(from, to) => (doc.moveSection(from, to), refresh())} />
    {/if}
    <div class="desk" bind:this={desk} onmousedown={deskClick} onscroll={deskScroll} role="presentation">
      <!-- the toolbar: a card floating over the page, as wide as the sheet (The Scriptorium's, 1.0) -->
      {#if view}
        <div class="viewbar">
          <span>As laid out in Word{viewPages ? ` · ${viewPages} ${viewPages === 1 ? 'page' : 'pages'}` : ''} · read only</span>
          {#if settings.dark}
            <!-- at night: the pages dark too, or white as printed (remembered) -->
            <button class="btn small ghost" title={settings.darkPages ? 'Show the pages white, as printed' : 'Show the pages dark, like the rest of Writ'} onclick={async () => { settings = await writ.setSettings({ darkPages: !settings.darkPages }); }}>{settings.darkPages ? 'Pages: dark' : 'Pages: as printed'}</button>
          {/if}
          <button class="btn small primary" title="Write in it on Writ’s own page (Ctrl+E)" onclick={editHere}>Edit</button>
          <button class="tool" title="Focus mode: nothing but the pages (F11)" aria-label="Focus mode" onclick={toggleFocus}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 9V5.8c0-.7.6-1.3 1.3-1.3H9M15 4.5h3.2c.7 0 1.3.6 1.3 1.3V9M19.5 15v3.2c0 .7-.6 1.3-1.3 1.3H15M9 19.5H5.8c-.7 0-1.3-.6-1.3-1.3V15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        </div>
      {/if}
      <div class="tools" class:off={plain} role="toolbar" aria-label="Formatting" hidden={!!view} style:width="{Math.round((794 * zoom) / 100)}px">
        <select class="style" title="Paragraph style" aria-label="Paragraph style" value={active.style} disabled={plain || active.cell} onchange={(e) => setStyle(e.currentTarget.value)}>
          <option value="p">Text</option>
          <option value="h1">Heading 1</option>
          <option value="h2">Heading 2</option>
          <option value="h3">Heading 3</option>
        </select>
        <span class="sep"></span>
        <button class="tool" class:on={active.bold} disabled={plain} title="Bold (Ctrl+B)" aria-label="Bold" aria-pressed={active.bold} onclick={() => run('bold')}><b>B</b></button>
        <button class="tool" class:on={active.italic} disabled={plain} title="Italic (Ctrl+I)" aria-label="Italic" aria-pressed={active.italic} onclick={() => run('italic')}><i class="serif">I</i></button>
        <button class="tool" class:on={active.underline} disabled={plain || active.underline === null} title={active.underline === null ? NO_MD : 'Underline (Ctrl+U)'} aria-label="Underline" aria-pressed={!!active.underline} onclick={() => run('underline')}><u>U</u></button>
        <button class="tool" class:on={active.strike} disabled={plain} title="Strikethrough (Ctrl+Shift+X)" aria-label="Strikethrough" aria-pressed={active.strike} onclick={() => run('strike')}><s>S</s></button>
        <span class="sep"></span>
        <button class="tool" class:on={active.bullet} disabled={plain || active.cell} title="Bulleted list (Ctrl+Shift+8)" aria-label="Bulleted list" aria-pressed={active.bullet} onclick={() => run('bullet')}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="7" r="1.5" fill="currentColor" /><circle cx="5.5" cy="12" r="1.5" fill="currentColor" /><circle cx="5.5" cy="17" r="1.5" fill="currentColor" /><path d="M10 7h10M10 12h10M10 17h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
        </button>
        <button class="tool" class:on={active.ordered} disabled={plain || active.cell} title="Numbered list (Ctrl+Shift+7)" aria-label="Numbered list" aria-pressed={active.ordered} onclick={() => run('ordered')}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><text x="2.6" y="9.2" font-size="6.6" font-family="Inter Variable, sans-serif" font-weight="600" fill="currentColor">1</text><text x="2.6" y="14.7" font-size="6.6" font-family="Inter Variable, sans-serif" font-weight="600" fill="currentColor">2</text><text x="2.6" y="20.2" font-size="6.6" font-family="Inter Variable, sans-serif" font-weight="600" fill="currentColor">3</text><path d="M10 7h10M10 12.5h10M10 18h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
        </button>
        <button class="tool" class:on={active.task} disabled={plain || active.cell} title="Checklist (Ctrl+Shift+9)" aria-label="Checklist" aria-pressed={active.task} onclick={() => run('task')}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="6" height="6" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M4.9 7.6l1.3 1.3 2.2-2.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /><rect x="3.5" y="13.5" width="6" height="6" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M13 7.5h7.5M13 16.5h7.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
        </button>
        <button class="tool" class:on={active.quote} disabled={plain || active.cell} title="Quote (Ctrl+Shift+B)" aria-label="Quote" aria-pressed={active.quote} onclick={() => run('quote')}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5v14" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.7" /><path d="M10 8h10M10 12h10M10 16h7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
        </button>
        <span class="sep"></span>
        <button class="tool" class:on={active.link} disabled={plain || active.cell} title="Link (Ctrl+K)" aria-label="Link" aria-pressed={active.link} onclick={openLink}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.2 13.8a3.6 3.6 0 0 0 5.1 0l3.1-3.1a3.6 3.6 0 0 0-5.1-5.1l-1.1 1.1M13.8 10.2a3.6 3.6 0 0 0-5.1 0l-3.1 3.1a3.6 3.6 0 0 0 5.1 5.1l1.1-1.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
        </button>
        <button class="tool" class:on={active.table} disabled={plain} title={active.table ? 'Rows and columns' : 'Table'} aria-label="Table" aria-pressed={!!active.table} aria-expanded={tableMenu} onclick={tableButton}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.6" /><path d="M3.5 10h17M3.5 14.5h17M9.5 5v14M15 5v14" stroke="currentColor" stroke-width="1.4" /></svg>
        </button>
        <button class="tool" disabled={plain || active.cell} title={kind === 'md' ? 'Picture: written as ![name](where), shown as the picture' : 'Picture (or paste or drop one in)'} aria-label="Picture" onclick={pickPicture}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.6" /><circle cx="9" cy="10" r="1.7" fill="currentColor" /><path d="M4.5 17.5l4.8-4.6 3.2 3 3.1-2.9 3.9 3.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <span class="sep"></span>
        <button class="tool" disabled={!active.undo} title="Undo (Ctrl+Z)" aria-label="Undo" onclick={() => run('undo')}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5L4.5 11 9 15.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /><path d="M5 11h9a5 5 0 0 1 0 10h-3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
        </button>
        <button class="tool" disabled={!active.redo} title="Redo (Ctrl+Y)" aria-label="Redo" onclick={() => run('redo')}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6.5l4.5 4.5-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /><path d="M19 11h-9a5 5 0 0 0 0 10h3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
        </button>
        <span class="spring"></span>
        <button class="tool" title="Focus mode: nothing but the page (F11)" aria-label="Focus mode" onclick={toggleFocus}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 9V5.8c0-.7.6-1.3 1.3-1.3H9M15 4.5h3.2c.7 0 1.3.6 1.3 1.3V9M19.5 15v3.2c0 .7-.6 1.3-1.3 1.3H15M9 19.5H5.8c-.7 0-1.3-.6-1.3-1.3V15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>

        {#if linking}
          <form class="linkbox" onsubmit={applyLink}>
            <input placeholder="Link address, e.g. example.com" bind:value={linking.href} spellcheck="false" aria-label="Link address" />
            <button type="submit" class="btn small primary">{active.link ? 'Change' : 'Add link'}</button>
            {#if active.link}<button type="button" class="btn small" onclick={removeLink}>Remove</button>{/if}
          </form>
        {/if}
        {#if tableMenu}
          <button class="scrim" aria-label="Close the table menu" onclick={() => (tableMenu = false)}></button>
          <div class="menu tablemenu" role="menu">
            <button role="menuitem" onclick={() => tableAction('rowAbove')}>Add a row above</button>
            <button role="menuitem" onclick={() => tableAction('rowBelow')}>Add a row below</button>
            <button role="menuitem" onclick={() => tableAction('colLeft')}>Add a column to the left</button>
            <button role="menuitem" onclick={() => tableAction('colRight')}>Add a column to the right</button>
            <hr />
            <button role="menuitem" disabled={kind === 'md'} title={kind === 'md' ? 'A Markdown table always has its header row' : undefined} onclick={() => tableAction('headerRow')}>Header row</button>
            <hr />
            <button role="menuitem" onclick={() => tableAction('delRow')}>Delete the row</button>
            <button role="menuitem" onclick={() => tableAction('delCol')}>Delete the column</button>
            <button role="menuitem" onclick={() => tableAction('delTable')}>Delete the table</button>
          </div>
        {/if}
      </div>
      {#if finding}
        {#key finding.at}
          <FindBar doc={view ? viewFind : doc} replace={finding.replace} seed={finding.seed} onclose={() => ((finding = null), !view && doc.focus())} />
        {/key}
      {/if}
      <!-- (a Word document's pages are sheets of their own, lying on the desk under the writing; the
           writing is masked between them, so the desk itself shows in each gap, lamplight and all) -->
      <div class="paper" style:zoom={zoom / 100} hidden={!!view}>
        {#if kind === 'docx' && pages > 0}
          <div class="leaves" aria-hidden="true">
            {#each { length: pages } as _, i (i)}<div class="leaf"></div>{/each}
          </div>
        {/if}
        <div class="sheet" class:md={kind === 'md'} class:plain class:paged={kind === 'docx' && pages > 0} style:min-height={kind === 'docx' && pages > 0 ? `${pages * A4H + (pages - 1) * GAP}px` : null}>
          <div class="text" bind:this={host}></div>
        </div>
      </div>
      <!-- the "as Word" view: the file's own pages, drawn by docx-preview (lib/wordview.js) -->
      <div class="wordview" class:dark-pages={settings.dark && settings.darkPages} bind:this={viewHost} style:zoom={zoom / 100} hidden={!view}></div>
    </div>
  </div>

  <footer class="status">
    <span>{plural(count.words, 'word', 'words')}</span>
    {#if count.section != null && !view}<span class="sep">·</span><span title="Words in the section the cursor is in, from its heading to the next heading of the same or a higher level">{plural(count.section, 'word', 'words')} in this section</span>{/if}
    {#if count.chosen}<span class="sep">·</span><span>{plural(count.chosen, 'word', 'words')} chosen</span>{/if}
    <span class="gap"></span>
    {#if zoom !== 100}<button class="zoom" title="Back to 100 % (Ctrl+0)" onclick={() => (zoom = 100)}>{zoom} %</button><span class="sep">·</span>{/if}
    {#if view}
      <span title="A Word document, shown as Word lays it out">Word document</span><span class="sep">·</span><span>as laid out in Word, read only</span>
    {:else if kind === 'md'}
      <span title="A Markdown document: the text is the file">Markdown</span><span class="sep">·</span>
      <span title="How the file's letters are stored">{form.encodingLabel}</span><span class="sep">·</span>
      <span title="How lines end in the file">{form.eolLabel}</span>
    {:else}
      <span title="A Word document">Word document</span>
    {/if}
  </footer>

  {#if toast}<div class="toast" role="status">{toast}</div>{/if}

  {#if switching}
    <div class="veil">
      <div class="dialog" role="alertdialog" aria-label="Change the kind of document">
        {#if switching.to === 'md'}
          <h2>{switching.saved ? 'Save as a Markdown document?' : 'Switch to Markdown mode?'}</h2>
          <p>
            {switching.saved ? `Writ saves “${name}” as a Markdown file (.md) and opens that in Markdown mode. The Word document stays as it is.` : 'The document becomes Markdown text, edited in Markdown mode.'}
            {#if switching.lost.length}Markdown can’t hold {list(switching.lost)}, so it will be left out.{/if}
            {#if switching.left.length}The Word file’s {list(switching.left)} weren’t brought into Writ, so they won’t come along either.{/if}
          </p>
        {:else}
          <h2>{switching.saved ? 'Save as a Word document?' : 'Leave Markdown mode?'}</h2>
          <p>{switching.saved ? `Writ saves “${name}” as a Word document (.docx) and opens that instead. The Markdown file stays as it is.` : 'The document becomes a Word document, edited in the document editor.'}</p>
        {/if}
        <div class="row">
          <button class="btn" onclick={() => (switching = null)}>Cancel</button>
          <span class="gap"></span>
          <button class="btn primary" onclick={() => switchNow(switching.to)}>{switching.saved ? (switching.to === 'md' ? 'Save as .md…' : 'Save as .docx…') : 'Switch'}</button>
        </div>
      </div>
    </div>
  {/if}

  {#if overwrite}
    <div class="veil">
      <div class="dialog" role="alertdialog" aria-label="Save over the original">
        <h2>Save over “{name}”?</h2>
        <p>It has {list(left)}, which Writ couldn’t bring in. Saving over it leaves them out of the file for good. Saving a copy keeps the original as it is.</p>
        <div class="row">
          <button class="btn" onclick={() => overwriteAnswer('cancel')}>Cancel</button>
          <span class="gap"></span>
          <button class="btn" onclick={() => overwriteAnswer('over')}>Save over it</button>
          <button class="btn primary" onclick={() => overwriteAnswer('copy')}>Save a copy…</button>
        </div>
      </div>
    </div>
  {/if}

  {#if asking && !overwrite}
    <div class="veil">
      <div class="dialog" role="alertdialog" aria-label="Save changes">
        <h2>Save changes to “{name}”?</h2>
        <p>{path ? 'Your changes since it was last saved will be lost otherwise.' : 'This document hasn’t been saved anywhere yet.'}</p>
        <div class="row">
          <button class="btn" onclick={() => closeAnswer('cancel')}>Cancel</button>
          <span class="gap"></span>
          <button class="btn" onclick={() => closeAnswer('discard')}>Don’t save</button>
          <button class="btn primary" onclick={() => closeAnswer('save')}>Save</button>
        </div>
      </div>
    </div>
  {/if}

  {#if showShortcuts}<Shortcuts onclose={() => ((showShortcuts = false), doc.focus())} />{/if}
  {#if showSettings}<Settings bind:settings {version} onclose={() => ((showSettings = false), doc.focus())} />{/if}
</div>

<style>
  .app {
    height: 100vh;
    display: flex;
    flex-direction: column;
    position: relative;
  }
  .top {
    flex: none;
    box-sizing: border-box;
    height: var(--topbar);
    display: flex;
    align-items: center;
    gap: 6px;
    /* room on the right for Windows' own minimise / maximise / close */
    padding: 0 148px 0 14px;
    -webkit-app-region: drag;
    /* a fine line across the whole window: the title bar above, the outline and the desk below (his
       decision, 1.1.1: the pane had no top edge and looked unfinished) */
    border-bottom: 1px solid var(--line);
  }
  .top button {
    -webkit-app-region: no-drag;
  }
  .mark {
    display: grid;
    margin-right: 2px;
  }
  .name {
    font: 500 14px var(--font-title);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .dot {
    color: var(--accent);
    margin-left: 5px;
    font-size: 15px;
  }
  .gap {
    flex: 1;
  }
  .btn {
    height: 28px;
    padding: 0 10px;
    border-radius: 7px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
    font-weight: 500;
    white-space: nowrap;
  }
  .btn:hover,
  .btn.on {
    background: var(--surface-2);
    color: var(--ink);
  }
  .btn.icon {
    width: 32px;
    padding: 0;
    justify-content: center;
  }
  .btn.icon.on {
    color: var(--accent);
    background: none;
  }
  .btn.icon.on:hover {
    background: var(--surface-2);
  }
  .btn.small {
    height: 26px;
    font-size: 12px;
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--ink);
  }
  .btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
  }
  .btn.primary:hover {
    background: color-mix(in srgb, var(--accent) 88%, var(--ink));
    color: var(--accent-ink);
  }

  /* ---------- the toolbar ---------- */
  /* a card floating over the page (The Scriptorium's, 1.0): as wide as the sheet, centred on it, and
     still at the top of the desk while the pages scroll under it (flush with the top bar then, so the
     page never shows above it) */
  .tools,
  .viewbar {
    position: sticky;
    top: 0; /* (it keeps the desk's top padding as room to breathe under the title bar's line; the page
               slides up past it to the line) */
    z-index: 11;
    display: flex;
    align-items: center;
    gap: 2px;
    max-width: 100%;
    height: 44px;
    margin: 0 auto 18px;
    padding: 0 7px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 10px;
    box-shadow: 0 10px 24px -10px rgba(0, 0, 0, 0.6);
  }
  .tools[hidden],
  .viewbar[hidden] {
    display: none;
  }
  .spring {
    flex: 1;
  }
  .style {
    height: 30px;
    width: 116px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: 7px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-weight: 500;
  }
  .tools .sep {
    width: 1px;
    height: 18px;
    background: var(--line);
    margin: 0 7px;
  }
  .tool {
    width: 32px;
    height: 30px;
    border-radius: 7px;
    display: grid;
    place-items: center;
    color: var(--muted);
    font-size: 15px;
  }
  .tool b {
    font-weight: 700;
  }
  .tool .serif {
    font-family: var(--font-text);
    font-size: 16px;
  }
  .tool u,
  .tool s {
    font-weight: 500;
  }
  .tool:hover:not(:disabled) {
    background: var(--surface-2);
    color: var(--ink);
  }
  .tool.on,
  .tool.on:hover {
    color: var(--accent);
    background: var(--accent-soft);
  }
  .tool:disabled {
    opacity: 0.38;
  }
  .linkbox {
    position: absolute;
    top: 40px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 18;
    display: flex;
    gap: 6px;
    padding: 7px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 10px;
    box-shadow: var(--shadow);
  }
  .linkbox input {
    width: 300px;
    height: 26px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg);
    color: var(--ink);
    font: inherit;
  }

  .kind {
    -webkit-app-region: no-drag;
    font-size: 11px;
    color: var(--muted);
    border: 1px solid var(--line);
    border-radius: 999px;
    padding: 0 8px;
    line-height: 18px;
    margin-left: 4px;
  }
  .kind:hover,
  .kind.on {
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
  }
  .tablemenu {
    top: 38px;
    right: auto;
    left: 50%;
    transform: translateX(-50%);
    min-width: 220px;
    z-index: 21;
  }
  .tools .scrim {
    z-index: 20;
  }
  .tools.off .style {
    opacity: 0.45;
  }

  /* ---------- the "as Word" view ---------- */
  .viewbar {
    width: fit-content;
    gap: 12px;
    padding: 0 7px 0 16px;
    color: var(--muted);
    font-size: 12.5px;
  }
  .wordview {
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  /* docx-preview's own grey surround goes; its pages lie on Writ's desk like the sheet */
  .wordview :global(.docx-wrapper) {
    background: none;
    padding: 0;
    align-items: center;
  }
  .wordview :global(.docx-wrapper > section.docx) {
    box-shadow: var(--sheet-shadow);
    margin-bottom: 28px;
    border-radius: 2px;
  }
  /* at night, as printed: the file's own white, a little dimmed */
  :global([data-theme='dark']) .wordview :global(section.docx) {
    filter: brightness(0.88);
  }
  /* at night, dark pages (0.3.2, his wish): light and dark turned round, each colour keeping its hue
     (a dark blue heading becomes a light blue one), softened so the paper is a warm near-black and the
     text not glaring white. Pictures get the same turn in reverse, so they look as they are. */
  /* (the paper comes out about Writ's own dark sheet, #241e1d, a shade lighter than the desk; the shadow
     is drawn after the turn, so it stays a shadow) */
  :global([data-theme='dark']) .wordview.dark-pages :global(section.docx) {
    box-shadow: none;
    filter: invert(1) hue-rotate(180deg) contrast(0.72) sepia(0.1) drop-shadow(0 2px 10px rgba(0, 0, 0, 0.55));
  }
  .wordview.dark-pages :global(section.docx img),
  .wordview.dark-pages :global(section.docx svg image) {
    filter: contrast(1.389) hue-rotate(180deg) invert(1);
  }
  /* on the slate page: the same turn without the warmth, and the paper tinted the palest blue first,
     so it comes out The Scriptorium's slate (about #20242f) once turned; pictures turned back as before */
  :global([data-theme='dark'][data-page='slate']) .wordview.dark-pages :global(section.docx) {
    background-color: rgb(232, 238, 255) !important;
    filter: invert(1) hue-rotate(180deg) contrast(0.8) brightness(0.88) drop-shadow(0 2px 10px rgba(0, 0, 0, 0.55));
  }
  :global([data-page='slate']) .wordview.dark-pages :global(section.docx img),
  :global([data-page='slate']) .wordview.dark-pages :global(section.docx svg image) {
    filter: brightness(1.136) contrast(1.25) hue-rotate(180deg) invert(1);
  }

  /* ---------- focus mode: nothing but the writing ---------- */
  .app.focus .top,
  .app.focus .tools,
  .app.focus .viewbar,
  .app.focus .status,
  .app.focus .notice,
  .app.focus :global(.outline) {
    display: none;
  }
  .app.focus .desk {
    padding-top: 9vh;
  }
  .app.focus .leaf,
  .app.focus .sheet {
    box-shadow: none;
  }
  /* (a sheet of pages: as tall as its pages, the last one's foot margin as the others') */
  /* (a sheet of pages: the paper is the leaves under it; the writing shows only on the pages) */
  .sheet.paged {
    background: none;
    box-shadow: none;
    -webkit-mask-image: repeating-linear-gradient(to bottom, #000 0 1122.52px, transparent 1122.52px 1150.52px);
    mask-image: repeating-linear-gradient(to bottom, #000 0 1122.52px, transparent 1122.52px 1150.52px);
    padding-bottom: 94px;
  }

  /* ---------- the menu ---------- */
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 19;
    -webkit-app-region: no-drag;
  }
  .menu {
    position: absolute;
    top: calc(var(--topbar) - 2px);
    right: 148px;
    z-index: 20;
    min-width: 240px;
    padding: 5px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 10px;
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
  }
  .menu button {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 6px 10px;
    border-radius: 6px;
    text-align: left;
  }
  .menu button:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .menu button:disabled {
    opacity: 0.45;
  }
  .menu kbd,
  .menu .tick {
    margin-left: auto;
    font: inherit;
    font-size: 11.5px;
    color: var(--faint);
  }
  .menu .tick + kbd {
    margin-left: 8px;
  }
  .menu .tick {
    color: var(--accent);
  }
  .menu hr {
    border: 0;
    border-top: 1px solid var(--line);
    margin: 4px 6px;
  }

  .notice {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px;
    background: var(--accent-soft);
    color: var(--ink);
    font-size: 12.5px;
    border-bottom: 1px solid var(--line);
  }
  .notice span {
    flex: 1;
  }

  /* ---------- the outline, the desk and the sheet ---------- */
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .desk {
    flex: 1;
    min-width: 0;
    overflow: auto;
    position: relative;
    padding: 14px 28px 22vh;
    /* (a heading gone to lands just under the floating toolbar, not behind it) */
    scroll-padding-top: 70px;
    /* the lamplight on the night-studio desk (The Scriptorium's), still while the pages scroll */
    background: radial-gradient(ellipse 70% 55% at 50% 30%, var(--desk-glow) 0%, var(--bg) 70%);
  }
  /* A4 (210 mm wide at 96 dpi: 794 px), with 2.5 cm margins, as the document prints */
  .paper {
    position: relative;
    width: 794px;
    margin: 0 auto;
  }
  .leaves {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    pointer-events: none;
  }
  .leaf {
    height: 1122.52px; /* (A4, as pages.js) */
    margin-bottom: 28px; /* (the gap, as pages.js) */
    background: var(--paper);
    border-radius: 2px;
    box-shadow: var(--sheet-shadow);
  }
  /* (the lamp lights the top of the first page, as it lit the top of the one sheet before) */
  .leaf:first-child {
    background-image: var(--sheet-light);
  }
  .sheet {
    position: relative;
    width: 794px;
    min-height: 1123px;
    padding: 94px 94px 120px;
    background: var(--paper);
    background-image: var(--sheet-light);
    border-radius: 2px;
    box-shadow: var(--sheet-shadow);
    cursor: text;
  }
  .text {
    min-height: 900px;
  }
  .text :global(.ProseMirror) {
    min-height: 900px;
  }

  .status {
    flex: none;
    height: 28px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 0 16px;
    font-size: 11.5px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
    border-top: 1px solid var(--line);
  }
  .status .sep {
    opacity: 0.6;
  }
  .zoom {
    color: var(--accent);
  }

  .toast {
    position: absolute;
    left: 50%;
    bottom: 42px;
    transform: translateX(-50%);
    z-index: 40;
    background: var(--ink);
    color: var(--bg);
    padding: 7px 14px;
    border-radius: 8px;
    font-size: 12.5px;
    box-shadow: var(--shadow);
    animation: rise 0.18s ease-out;
    white-space: nowrap;
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translate(-50%, 6px);
    }
  }

  .veil {
    position: absolute;
    inset: 0;
    z-index: 30;
    background: color-mix(in srgb, var(--bg) 55%, transparent);
    backdrop-filter: blur(1.5px);
    display: grid;
    place-items: center;
  }
  .dialog {
    width: min(440px, calc(100% - 40px));
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 12px;
    box-shadow: var(--shadow);
    padding: 20px 20px 16px;
  }
  .dialog h2 {
    margin: 0 0 6px;
    font: 600 17px/1.3 var(--font-title);
    overflow-wrap: anywhere;
  }
  .dialog p {
    margin: 0 0 18px;
    color: var(--muted);
  }
  .row {
    display: flex;
    gap: 6px;
  }
  .dialog .btn {
    height: 32px;
    padding: 0 14px;
    border: 1px solid var(--line);
    color: var(--ink);
  }
  .dialog .btn.primary {
    border-color: var(--accent);
    color: var(--accent-ink);
  }
</style>
