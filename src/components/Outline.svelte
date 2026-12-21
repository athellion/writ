<script>
  // The outline: the document's headings, beside the page. Click one to go there; the small arrow folds
  // its section away on the page (the words stay, only out of sight); drag a heading to move it with its
  // whole section, subheadings and all.
  // `readonly` (the "as Word" view): the headings only take you there; nothing folds or moves
  let { heads = [], here = null, readonly = false, width = 248, onjump, onfold, onmove, onresize, onresized } = $props();

  // The outline's right edge can be dragged to make it wider or narrower (0.3.2, his wish: long
  // headings). The width follows the mouse while dragging and is kept when let go; a double-click on
  // the edge puts it back to its usual width.
  const MIN = 180;
  const max = () => Math.min(640, Math.round(window.innerWidth * 0.5));
  const fit = (w) => Math.round(Math.min(max(), Math.max(MIN, w)));
  let sizing = $state(false);
  function startDrag(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    const edge = e.currentTarget;
    edge.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = width;
    sizing = true;
    const move = (m) => onresize?.(fit(startW + m.clientX - startX));
    const up = (u) => {
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('pointerup', up);
      edge.removeEventListener('pointercancel', up);
      sizing = false;
      onresized?.(fit(startW + u.clientX - startX));
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('pointerup', up);
    edge.addEventListener('pointercancel', up);
  }

  let dragging = $state(null); // the position of the heading being dragged
  let dropAt = $state(undefined); // the position it would be dropped before (null: at the end)

  // a folded heading hides the rows of its subheadings too
  const visible = $derived.by(() => {
    const out = [];
    let hideBelow = null;
    for (const h of heads) {
      if (hideBelow != null && h.level > hideBelow) continue;
      hideBelow = h.folded ? h.level : null;
      out.push(h);
    }
    return out;
  });
  const top = $derived(heads.length ? Math.min(...heads.map((h) => h.level)) : 1);
  // headings with subheadings under them (1.0, as The Scriptorium): only these show their fold arrow
  // all the time; a heading with only writing under it shows it when the mouse is on the row
  const parents = $derived.by(() => {
    const out = new Set();
    heads.forEach((h, i) => heads[i + 1] && heads[i + 1].level > h.level && out.add(h.pos));
    return out;
  });

  // the lit row (the section the cursor or the view is in) is kept in sight in a long outline
  let list = $state();
  $effect(() => {
    if (here == null || !list) return;
    const row = list.querySelector('.row.on');
    if (!row) return;
    const r = row.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    if (r.top < box.top + 20 || r.bottom > box.bottom - 40) list.scrollTop += r.top - box.top - list.clientHeight / 3;
  });

  function start(e, h) {
    dragging = h.pos;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', h.text);
  }
  function over(e, pos) {
    if (dragging == null) return;
    e.preventDefault();
    dropAt = pos;
  }
  function drop(e) {
    e.preventDefault();
    if (dragging != null && dropAt !== undefined && dropAt !== dragging) onmove(dragging, dropAt);
    end();
  }
  function end() {
    dragging = null;
    dropAt = undefined;
  }
</script>

<nav class="outline" class:sizing aria-label="Outline" style:width="{width}px">
  <!-- the edge that's dragged to make the outline wider or narrower -->
  <div class="edge" role="separator" aria-orientation="vertical" aria-label="Outline width" title="Drag to make the outline wider or narrower (double-click: its usual width)" onpointerdown={startDrag} ondblclick={() => onresized?.(248)}></div>
  <header>
    <span class="h">Outline</span>
    {#if heads.length}<span class="n">{heads.length} {heads.length === 1 ? 'heading' : 'headings'}</span>{/if}
  </header>
  {#if !heads.length}
    <p class="empty">Headings you write appear here, to move around the document by.</p>
  {:else}
    <div class="list" role="list" bind:this={list} ondragleave={(e) => !e.currentTarget.contains(e.relatedTarget) && (dropAt = undefined)}>
      {#each visible as h (h.pos)}
        <div
          class="row lv{h.level}"
          class:on={h.pos === here}
          class:dragging={h.pos === dragging}
          class:drop-before={dropAt === h.pos && dragging !== h.pos}
          style:--d={h.level - top}
          role="listitem"
          draggable={readonly ? 'false' : 'true'}
          ondragstart={(e) => start(e, h)}
          ondragover={(e) => over(e, h.pos)}
          ondrop={drop}
          ondragend={end}
        >
          <button class="tw" class:folded={h.folded} class:quiet={!parents.has(h.pos) && !h.folded} class:none={!h.hasSection || readonly} disabled={readonly} tabindex={h.hasSection && !readonly ? 0 : -1} title={h.folded ? 'Show this section' : 'Fold this section away'} aria-label={h.folded ? 'Unfold' : 'Fold'} onclick={() => onfold(h.pos)}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
          <button class="tx" title={h.text} onclick={() => onjump(h.pos)}>{h.text || 'Untitled heading'}</button>
        </div>
      {/each}
      <div class="end" class:drop-before={dropAt === null} role="presentation" ondragover={(e) => over(e, null)} ondrop={drop}></div>
    </div>
  {/if}
</nav>

<style>
  .outline {
    flex: none;
    position: relative;
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--line);
    min-height: 0;
    /* a step lighter than the desk, so the pane and the page both stand out from it (1.0, his wish,
       The Scriptorium's shelf) */
    background: var(--surface);
  }
  /* a few pixels either side of the border take the drag; the border itself lights up in the accent */
  .edge {
    position: absolute;
    top: 0;
    bottom: 0;
    right: -4px;
    width: 8px;
    cursor: col-resize;
    z-index: 5;
  }
  .edge::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3px;
    width: 2px;
    background: var(--accent);
    opacity: 0;
    transition: opacity 0.12s;
  }
  .edge:hover::after,
  .sizing .edge::after {
    opacity: 0.55;
  }
  .sizing {
    user-select: none;
  }
  header {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 14px 16px 8px;
  }
  .h {
    font: 500 14px var(--font-title);
  }
  .n {
    font-size: 11.5px;
    color: var(--faint);
  }
  .empty {
    margin: 4px 16px;
    color: var(--faint);
    font-size: 12.5px;
    line-height: 1.5;
  }
  .list {
    flex: 1;
    overflow: auto;
    padding: 2px 8px 16px;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 2px;
    padding-left: calc(var(--d, 0) * 14px);
    border-radius: 6px;
    color: var(--muted);
  }
  .row:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
  .row.on {
    background: var(--accent-soft);
    color: var(--ink);
  }
  .row.on::before {
    content: '';
    position: absolute;
    left: 0;
    top: 6px;
    bottom: 6px;
    width: 2px;
    border-radius: 2px;
    background: var(--accent);
  }
  .row.dragging {
    opacity: 0.4;
  }
  .row.drop-before::after,
  .end.drop-before::after {
    content: '';
    position: absolute;
    left: 6px;
    right: 6px;
    top: -1px;
    height: 2px;
    border-radius: 2px;
    background: var(--accent);
  }
  .end {
    position: relative;
    height: 28px;
  }
  .tw {
    flex: none;
    width: 18px;
    height: 18px;
    margin-left: 3px;
    border-radius: 4px;
    display: grid;
    place-items: center;
    color: var(--faint);
  }
  .tw:hover {
    color: var(--ink);
    background: color-mix(in srgb, var(--ink) 8%, transparent);
  }
  .tw svg {
    transition: transform 0.12s;
  }
  .tw.folded svg {
    transform: rotate(-90deg);
  }
  .tw.quiet {
    opacity: 0;
  }
  .row:hover .tw.quiet,
  .tw.quiet:focus-visible {
    opacity: 1;
  }
  .tw.none {
    visibility: hidden;
  }
  .tx {
    flex: 1;
    min-width: 0;
    text-align: left;
    padding: 5px 8px 5px 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 12.5px;
  }
  .lv1 .tx {
    font: 500 13.5px/1.3 var(--font-text);
    color: var(--ink);
    padding-top: 6px;
    padding-bottom: 6px;
  }
  .lv2 .tx {
    color: var(--ink);
  }
</style>
