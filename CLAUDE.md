# Writ: working guide for Claude

Writ is Bjørnar's own writing app (named by him, 8 November 2026: a writ is a formal written
document, the kind you send to someone; Jot for notes, Writ for documents). Fuller than Jot, far
lighter than Word: basic formatting and moving around a document by its headings, saved as Word
files he can send to others. Part of the Kingfire Software Suite: `claude/FAMILY.md` and
`writ/HANDBOOK.md` in that Claude project hold the background and decisions; `writing/BRIEF.md` the
original idea and everything decided before it was built.

## His decisions (7–8 November 2026, and 20 December)
- **Normal mode works with .docx.** Documents must go to other people as .docx (and PDF, stage 3).
- **Markdown mode (0.2.0)** is a completely different editor, Jot's way: the text is the file, the
  marks (`#`, `**`) never shown in the default view, formatting added with the same buttons and keys,
  options Markdown can't hold greyed out, a plain-text view on request, and nothing rebuilt on save
  (untouched parts of a .md file stay exactly as they were). It switches on by itself for a .md file.
- **A sheet of paper** like The Scriptorium's: A4 width on a desk, warm dark paper at night.
- Features: outline from the headings (jump, drag a section, fold), word counts (document and
  section), find and replace, focus mode (stage 3), Markdown typing shortcuts in normal mode too,
  export to .docx and PDF from Markdown mode, a .docx switched to Markdown mode = "Save as .md" with a
  note on what won't come along, simple tables and pictures (stage 2/3).
- **The "as Word" view (20 December 2026, stage 3):** a Word file shown as Word lays it out (its own
  fonts, colours, spacing, pictures, headers and footers, page by page), read only. **His rule, the
  default:** a file with formatting of its own opens in it; a plain one, and anything Writ saved itself,
  opens on Writ's own page. Edit (Ctrl+E) switches to writing; saving over the original still asks.
- **Look (1.0, his redesign, 21 December 2026): The Scriptorium's.** Its studio around the page
  (lapis-dark desk `#171a22` with lamplight, panels `#1d212b`, chalk `#ddd5c4`, gilt `#c9a25a` for
  what's active, Jost for the interface) whatever the time of day; only the page changes: vellum
  (`#e8dfca`, ink `#2a251f`, rubric `#9b3a2c` for bullets, links and the cursor) by day, warm dark
  paper (`#2a221b`, ink `#e6dac2`, amber `#d4a35b`) at night ("Day page" / "Night page"). The
  **sealed writ** icon (a folded document closed with a glowing wax seal) on a **lapis night** tile
  (`#262c3c` → `#1a1e29` → `#0e1016`, his choice; it was oxblood, too close to Leaf's claret). The
  installer's accent: Scriptorium's lapis `#34508f` / `#a7b8de`.
- **The Scriptorium's details** (after 1.0, his decisions, 21 December 2026): the toolbar is a card
  floating over the page (sticky at the desk's top, as wide as the sheet at the zoom; no band of its
  own; a Focus mode button at its right end), and the Word view's bar the same; the outline a pane a
  step lighter than the desk (`--surface`) with its fine edge; the lit section in the outline follows
  the cursor while typing or clicking and the view while scrolling (`track()`/`inView()` in App,
  `topOf()` in both editors; in the Word view always the view), kept in sight in a long outline; fold
  arrows shown only on headings with subheadings (others on hover); a third night page, **Slate**
  (`nightPage: 'slate'`, `data-page="slate"`: The Scriptorium's director sheet `#20242f`, chalk ink,
  gilt), the Word view's dark pages turned slate too; a page button in the title bar goes Day → Night →
  Slate → Day (`nextPage()`, his wish; Like Windows stays in Settings). The editors keep the cursor clear of the
  floating toolbar (ProseMirror `scrollMargin`, CodeMirror `scrollMargins`, the desk's
  `scroll-padding-top`). The word count stays in the status line (his choice). A fine line runs under
  the title bar across the whole window (1.1.1, his decision), and the toolbar card floats 14 px below
  it, at first and while scrolling, the page sliding up past it to the line.
- **Georgia, one face throughout** (1.0, his wish): on the sheet, in Markdown mode, in the .docx and in
  Writ's PDFs. (The workspace stands Gelasio in for Georgia.)
- **Pages on the sheet** (1.0): a Word document's sheet is drawn as A4 pages with a strip of desk
  between them (`src/lib/pages.js`: `paginate()` decides the breaks; a paragraph keeps two lines on
  each side, a heading goes with what follows, list items, quotes and pictures move whole, a table
  that fits moves whole, else breaks between rows). Each page is a **leaf** of its own lying on the
  desk (`.leaves` in App.svelte, one per page, the lamplight on the first), and the writing over them
  is **masked** between pages (`mask-image`), so the gap is the desk itself (1.1.2, his report: a
  flat band over the lamplight showed its edges). editor.js draws the breaks as decorations
  (`layoutPages`): a turn widget before a block, an inline one at a line start, and for table rows a
  stylesheet of its own (`#writ-page-rows`: ProseMirror redraws a row whose inline style it didn't
  set). print.js runs the same `paginate()` and forces the same breaks, so the PDF breaks exactly where
  the screen does (`#page` is 606 px wide, as the sheet's writing; tables in a `flow-root` wrapper on
  both). Markdown mode has no pages.

## The shape
```
electron/main.cjs        windows (one per document, one Writ process), opening and saving, settings,
                         asking before closing unsaved work (and when Windows shuts down)
electron/docx-read.cjs   .docx → HTML with mammoth (by meaning: headings, lists, bold…); finds what
                         Writ can't show (tables, pictures, comments, tracked changes, headers…)
electron/docx-write.cjs  the editor's JSON → .docx with docx (Word's own Heading 1–3, Quote, lists,
                         hyperlinks; checklists as ☐/☒ paragraphs); A4, Georgia
electron/textfile.cjs    Markdown files read and written exactly as they were (Jot's: encoding, BOM,
                         line endings)
electron/images.cjs      a picture's kind and size from its bytes; data: addresses; fitted to the text
electron/pdf.cjs         Export as PDF: a hidden window prints dist/print.html (A4, the sheet's
                         margins, no page numbers added; or the Word view's pages in their own size)
electron/preload.cjs     window.writ
src/App.svelte           one document: top bar, toolbar, notices, outline, the sheet, status line,
                         the dialogs (Save changes?, Save over the original?)
src/lib/editor.js        the document editor: TipTap 3 (ProseMirror, tables from TableKit) and Writ's
                         helpers: folding, find and replace, the outline, word counts, moving a section;
                         createDocEditor() wraps it in the handles the page uses
src/lib/mdeditor.js      Markdown mode: CodeMirror 6 over the file's text; the marks hidden (atomic, the
                         cursor steps over them, never rests before a line's mark), bullets, boxes,
                         tables always drawn and written in cell by cell (0.3.2), folds, find;
                         the buttons write the marks; createMdEditor() gives the same handles
src/lib/convert.js       only when asked: editor JSON → Markdown (Save as .md; says what's lost) and
                         Markdown → HTML for the document editor (marked; Save as .docx, Export)
src/lib/words.js         the word count both editors use
src/lib/pages.js         where the sheet's A4 pages break (paginate, lineStart), shared with print.js
src/lib/pictures.js      a picture file → { src (data:), width, height }; WebP/SVG… redrawn as PNG
src/lib/wordview.js      the "as Word" view: docx-preview draws the file (renderWord); headings found by
                         their words (Word's style names differ by language)
src/lib/viewfind.js      find in the view, with the browser's own highlights (CSS.highlights)
src/print.js, print.css  the page PDFs are printed from (print.html, Vite's second entry)
src/components/          Outline, FindBar, Settings, Shortcuts (lists every key by hand), Mark
build/                   icon.svg (+ .png/.ico from scripts/icons.cjs), vestibulum.json,
                         installer.nsh ("Open with → Writ" for .docx, never the default), after-pack.cjs
```
- Settings in `%APPDATA%\Writ\settings.json` (look, outline shown, window, last folders); diary `writ.log`. Nothing else is
  kept: Writ opens blank and fresh, like Jot.
- **Protecting his files:** a .docx with things Writ can't show opens with a notice naming them; Save
  over it asks first (Save a copy… is the main choice). Writ never writes to a file except on Save.
- The document's own typeface in the .docx is Georgia (on every PC and Mac); Writ shows Georgia too (1.0).
- Strikethrough is Ctrl+Shift+X (TipTap's Ctrl+Shift+S is Save as here). No spell checking (as Jot).
- Ctrl+M: Markdown mode on or off (a new document just changes kind; a saved one is saved as the other
  kind, after a dialog saying what won't come along); Ctrl+Shift+M: Markdown mode's plain text. Both
  handled by the page (CodeMirror's own Ctrl+M is filtered out of its keymap).
- Markdown mode's drawn blocks (the table) take their space as padding, never margin: CodeMirror can't
  measure margins on block widgets, and clicks below would land on the wrong line.
- Tables: Word tables in and out (header row = Word's header row, `tableHeader` only when true);
  GFM tables in Markdown.
- **Markdown tables (0.3.2, his decision):** never shown as lines. Each cell of the drawn table is an
  editing box of its own (`contenteditable` inside CodeMirror's block widget, which CodeMirror leaves
  alone); a change is written straight into that cell's place in its line (`writeCell`: only the
  cell's words change, the line's spacing kept). Rows and columns from the Table button rewrite the
  table as `| a | b |` (`tableEdit`). Tab, Enter and the arrows move between cells and in and out;
  CodeMirror's arrows, Backspace and Delete next to a table go into it (it would step over it, or
  join a line onto its last row). Ctrl+A, Z, Y, B, I and Shift+X are handled in the cell. The
  widget keeps its boxes while the table's shape is the same (`updateDOM`), so the cursor stays put.
- **The outline's width** (0.3.2): its edge is dragged (180 px to 640 px, at most half the window),
  double-click puts it back to 248; kept in the settings (`outlineWidth`).
- **Dark pages in the Word view** (0.3.2): at night the pages are turned dark by a CSS filter
  (inverted, hue turned back, contrast 0.72), pictures turned back again so they look as they are;
  "Pages: dark / as printed" in the view's bar (`darkPages`, on by default).
- Any change marks the document unsaved at once; the exact comparison runs after typing stops. The
  "as opened" snapshot is taken only after the document editor has settled (`baseline()` →
  `settle()`): TipTap adds an empty paragraph after a last list, heading or table on its first
  transaction, which made such documents "unsaved" on opening (0.2.1). That tidying is kept out of
  `changed()` altogether (`settling`, 0.3.1): it marked the document unsaved for a moment, and the "as
  Word" view, which waits while anything is unsaved, stood aside (his budget document).
- **No white flash on opening** (0.2.2, as Focal): a window waits hidden until the page has put the
  document in (`writ.ready()`), is shown **cloaked** (DWM cloaking through koffi, `cloak()` in main),
  maximized then if it should be, and uncloaked once the page has drawn twice in the shown window
  (`reveal` → `doc:revealed`, after the page is the window's size and three frames with different
  timestamps), and never sooner than 150 ms after it was shown (`HOLD_MS`, 0.2.4: 0.2.3's answers came
  after 20 ms, before the picture could have reached the screen); safety nets 1 s, 1.5 s after
  loading, 4 s. Never `setOpacity`. `ready()` is sent at once after mounting, never from an animation
  frame (Electron holds those back in a hidden window: 0.2.2's often never came). Chromium's occlusion
  tracking is off (`disable-features=CalculateNativeWinOcclusion`, as Focal): a cloaked window can look
  covered, and then it isn't drawn (0.2.3). The diary notes "window shown (why)" and "window visible
  (how, ms, the frames' times, the page's size)".
- **The "as Word" view** (0.3.0): `lookInside()` in docx-read.cjs decides (`formatted`, with the reasons
  in the diary): what Writ can't show, pictures, direct fonts or sizes, shading, centred/right lines,
  borders, a Normal/default font that isn't Word's or Writ's own; never for a file whose "last saved by"
  is Writ. The page draws it before `ready()` (no flash of the editor), keeps the editor mounted
  underneath (counts, outline, title), and shows the view only while nothing is unsaved (it draws the
  file from disk, `doc:original`). In the view: outline jumps only (`readonly`), find without replace,
  no Save, Export as PDF prints the view; pages dimmed to 88 % at night.
- **The Word view drawn as Word lays it out** (0.3.3, from his budget document and Word's PDF of it):
  `renderWord()` changes a copy in memory before docx-preview draws it, and the drawing after:
  page-number fields (PAGE, NUMPAGES) marked and given each page's own number (docx-preview showed
  the number Word saved); Word's "a page started here" notes dropped where the page had broken already
  (a page break, or a heading set to start a new page: docx-preview broke twice, an empty page each
  time); lines spaced as Word spaces them (the document's own default size and face, Word's "multiple"
  spacing × 1.15, each paragraph the size of its first words, empty paragraphs one line of their own
  spacing, a cell's borders inside its margins); empty leftovers at the foot of a page removed; a page
  a few pixels long lets its last line into the foot margin (up to 12 px). The outline finds headings
  among the file's heading styles first (`data-headings`), since contents lists and table cells hold
  the same words; the headings are marked `role="heading"` with their levels for the PDF's bookmarks.
- **PDF bookmarks** (0.3.3, his wish): `generateTaggedPDF` + `generateDocumentOutline` in printToPDF,
  from the headings, nested by level, in both kinds of export.
- **Pictures** (0.3.0): TipTap's Image, block, `allowBase64`, resizable by its corners (aspect kept);
  kept in the document as data: addresses; read from Word at the size Word showed them (each drawing's
  `wp:extent`, in order); written as Word's own pictures (docx `ImageRun`), never wider than 605 px
  (16 cm). Picture button, paste and drop. Markdown: `![name](where)` drawn as the picture (atomic, like
  the marks), relative to the file (`base`), written with `%20` for spaces and a blank line before;
  saved as .docx, the files are read in (`baseDir`); a Word document's pictures can't go into a .md
  (said in the dialog).
- **Export as PDF** (Ctrl+Shift+E, 0.3.0): Writ's own layout (Georgia, as on the sheet) on A4,
  breaking where the sheet's pages do; **no page numbers added** (1.0, his decision: the PDF looks as
  the screen does); in the Word view, the file
  as Word laid it out (`@page` from its first page, `preferCSSPageSize`).
- **Focus mode** (F11, Esc leaves): the window full screen, bars, outline and status hidden; Windows'
  own buttons drawn in the page's colour meanwhile; leaving full screen any other way ends it.
- The window: its normal size and place and whether it's maximized are written to the settings as
  they change (and on closing); a new window opens maximized when the one in front is, or (the first)
  when the last one was (0.2.1).

## Build and test
```sh
npm install
npx vite build && xvfb-run -a -s "-screen 0 1600x1000x24" node tests/e2e.cjs        # the document editor
xvfb-run -a -s "-screen 0 1600x1000x24" node tests/markdown.cjs                      # Markdown mode, switching, tables
xvfb-run -a -s "-screen 0 1600x1000x24" node tests/stage3.cjs                        # the Word view, pictures, PDF, focus mode
xvfb-run -a -s "-screen 0 1600x1000x24" node tests/pages.cjs                         # pages on the sheet, the same breaks in the PDF
node tests/window.cjs        # opening as saved, the window remembered (runs openbox on its own screen)
CHROMIUM_PATH=/opt/pw-browsers/chromium-*/chrome-linux/chrome node scripts/icons.cjs   # icons
npm run dist:win     # electron-builder, then Vestibulum (../vestibulum cloned beside Writ)
node ../atelier/tools/card.cjs   # its card for Atelier's installers folder
```
The e2e test skips the Save/Open boxes (`WRIT_SAVE_AS`, `WRIT_OPEN`, and `WRIT_PICTURE` for the
picture) and uses `tests/fixtures/word-like.docx` (made with python-docx, which writes Word's own
template, plus a tracked change); stage3 uses `formatted.docx` (a board letter: its own font, a blue
centred title, red words, a picture, a shaded table, header and footer, a page break) and `plain.docx`.
The stage 3 test needs poppler's pdfinfo, pdftotext, pdfimages and pdftoppm, and Python's pypdf (the
bookmarks); `fields.docx` holds a contents list and a table cell with the headings' words, Word's page
fields, page breaks Word noted twice, 9 pt table words and a half-line spacer.
Screenshots in `/tmp/writ-shots/`; look at them.

## How Bjørnar works
Not a programmer by trade: plain language, plain comments. When he has decided, don't argue for the
alternative unless asked; answer the question and stop; no closing suggestions. He notices half-pixels.
