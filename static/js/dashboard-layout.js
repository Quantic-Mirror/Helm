function renderBmCard(bm, context) {
  const tag = getTag(bm.tag);
  const fav = faviconUrl(bm.url);
  const fb = hostLabel(bm.url);
  const pinned = !!bm.pinned;
  const inRecents = context === 'recent';
  const bmId = escHtml(bm.id);
  const deleteBtn = inRecents
    ? `<button class="icon-btn" title="Remove from Recently Added (keeps the bookmark in its folder)" data-dismiss-recent-bm="${bmId}" onclick="event.stopPropagation()">⊘</button>`
    : `<button class="icon-btn danger" title="Delete" data-del-bm="${bmId}" onclick="event.stopPropagation()">✕</button>`;
  return `
    <div class="bookmark-card${pinned ? ' pinned' : ''}" data-bm-id="${bmId}" draggable="true" title="${escHtml(bm.url)}"
         onclick="openBm(event,'${jsStr(bm.id)}')">
      <img class="bm-favicon" src="${escHtml(fav)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" loading="lazy">
      <span class="bm-favicon-fallback" style="display:none">${fb}</span>
      <span class="bm-title">${highlight(bm.title || bm.url)}</span>
      <div class="bm-actions">
        <button class="icon-btn pin-btn${pinned ? ' active' : ''}" title="${pinned ? 'Unpin' : 'Pin to favorites'}" data-pin-bm="${bmId}" onclick="event.stopPropagation()">${pinned ? '★' : '☆'}</button>
        <button class="icon-btn" title="Edit" data-edit-bm="${bmId}" onclick="event.stopPropagation()">✎</button>
        ${deleteBtn}
      </div>
    </div>
  `;
}

function attachEvents() {
  document.querySelectorAll('.column-title').forEach(inp => {
    inp.onblur = () => {
      const col = state.columns.find(c => c.id === inp.dataset.colId);
      if (col && inp.value.trim()) { col.title = inp.value.trim(); save(); }
    };
    inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); };
  });

  document.querySelectorAll('[data-add-col]').forEach(btn => {
    btn.onclick = () => openModal(null, btn.dataset.addCol);
  });

  document.querySelectorAll('[data-del-col]').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.delCol;
      const col = state.columns.find(c => c.id === id);
      if (!col) return;
      const count = state.bookmarks.filter(b => b.colId === id).length;
      if (!confirm(`Delete "${col.title}"${count > 0 ? ` and its ${count} bookmark${count!==1?'s':''}` : ''}?`)) return;
      state.columns = state.columns.filter(c => c.id !== id);
      state.bookmarks = state.bookmarks.filter(b => b.colId !== id);
      save(); render();
      toast('Column deleted');
    };
  });

  document.querySelectorAll('[data-edit-bm]').forEach(btn => {
    btn.onclick = () => openModal(btn.dataset.editBm, null);
  });

  document.querySelectorAll('[data-del-bm]').forEach(btn => {
    btn.onclick = () => {
      state.bookmarks = state.bookmarks.filter(b => b.id !== btn.dataset.delBm);
      save(); render();
      toast('Bookmark removed');
    };
  });

  document.querySelectorAll('[data-dismiss-recent-bm]').forEach(btn => {
    btn.onclick = () => {
      const bm = state.bookmarks.find(b => b.id === btn.dataset.dismissRecentBm);
      if (!bm) return;
      // Clear addedAt so it ages out of "Recently Added" without touching
      // its home folder or deleting it. Sorts to the bottom of the recent
      // list naturally next render, then drops out entirely once newer
      // bookmarks push it past the slice(0, 10) cutoff.
      bm.addedAt = 0;
      save(); render();
      toast('Removed from Recently Added');
    };
  });

  document.querySelectorAll('[data-pin-bm]').forEach(btn => {
    btn.onclick = () => {
      const bm = state.bookmarks.find(b => b.id === btn.dataset.pinBm);
      if (!bm) return;
      bm.pinned = !bm.pinned;
      save(); render();
    };
  });

  document.querySelectorAll('[data-expand-col]').forEach(btn => {
    btn.onclick = () => { expandedCols.add(btn.dataset.expandCol); render(); };
  });

  document.querySelectorAll('[data-collapse-col]').forEach(btn => {
    btn.onclick = () => { expandedCols.delete(btn.dataset.collapseCol); render(); };
  });

  // Collapse toggle
  document.querySelectorAll('[data-toggle-col]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const id = btn.dataset.toggleCol;
      const idx = state.collapsedCols.indexOf(id);
      if (idx === -1) state.collapsedCols.push(id);
      else state.collapsedCols.splice(idx, 1);
      save(); render();
    };
  });

  // Clock tab switching (Clock / Timer)
  document.querySelectorAll('[data-clock-tab]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const w = state.widgets.find(x => x.id === btn.dataset.widgetId);
      if (!w) return;
      w.clockView = btn.dataset.clockTab;
      // Don't stop TIMER_STATE[w.id]'s interval here — it must keep counting
      // down while the Clock tab is showing (tickTimer/updateTimerDisplay
      // already no-op safely when the timer DOM isn't mounted), otherwise
      // the timer freezes at whatever it read when you switched away.
      save(); render(); renderDashboard();
    };
  });

  // Clock 12h/24h format toggle
  document.querySelectorAll('[data-toggle-clock-format]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const w = state.widgets.find(x => x.id === btn.dataset.toggleClockFormat);
      if (!w) return;
      w.format = w.format === '24h' ? '12h' : '24h';
      save();
      render();
      renderDashboard();
    };
  });

  // Calendar month-grid / agenda view toggle
  document.querySelectorAll('[data-toggle-cal-view]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const w = state.widgets.find(x => x.id === btn.dataset.toggleCalView);
      if (!w) return;
      w.calView = w.calView === 'month' ? 'agenda' : 'month';
      save(); render();
    };
  });

  // Search engine switcher
  document.querySelectorAll('[data-engine]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const wid = btn.dataset.widgetId;
      const w = state.widgets.find(x => x.id === wid);
      if (!w) return;
      w.engine = btn.dataset.engine;
      save();
      render();
      renderDashboard();
      setTimeout(() => { const inp = document.getElementById('sinput-' + wid); if (inp) inp.focus(); }, 20);
    };
  });

  // Search widget input: show/hide clear button, Escape to clear
  document.querySelectorAll('.search-input').forEach(inp => {
    const wid = inp.id.replace('sinput-', '');
    const clearBtn = document.getElementById('sinput-clear-' + wid);
    const updateClear = () => {
      if (clearBtn) clearBtn.classList.toggle('show', inp.value.length > 0);
    };
    inp.addEventListener('input', updateClear);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { inp.value = ''; updateClear(); inp.blur(); }
    });
    if (clearBtn) {
      clearBtn.onclick = (e) => { e.stopPropagation(); inp.value = ''; updateClear(); inp.focus(); };
    }
    updateClear(); // init state
  });

  // Widget config
  document.querySelectorAll('[data-cfg-widget]').forEach(btn => {
    btn.onclick = (e) => { e.stopPropagation(); openWidgetCfg(btn.dataset.cfgWidget); };
  });

  // Widget remove
  document.querySelectorAll('[data-del-widget]').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      state.widgets = state.widgets.filter(w => w.id !== btn.dataset.delWidget);
      save();
      render();
      renderDashboard(); // widgets live on the Dashboard page — keep it in sync too
      // Removing the widget removes its only playback control — stop the
      // stream rather than leaving it playing with nothing left to pause it.
      if (SOMAFM_AUDIO && !state.widgets.some(w => w.type === 'somafm')) {
        SOMAFM_AUDIO.pause();
      }
    };
  });

}

/* DRAG & DROP */
let dragCol = null; // colId being dragged

// Each .grid-col accepts drops anywhere (empty space OR over cards).
// We track the insertion point by finding which card the mouse is nearest to.
// These helpers are module-level (not nested in setupDrag) so both setupDrag()
// and wireGridColumns() can use them.
let dropIndicator = null;

function getDropIndicator() {
  if (!dropIndicator) {
    dropIndicator = document.createElement('div');
    dropIndicator.className = 'drop-indicator';
  }
  return dropIndicator;
}

function clearDropIndicator() {
  dropIndicator?.remove();
  document.querySelectorAll('.grid-col-over').forEach(el => el.classList.remove('grid-col-over'));
}

function cardKey(card) {
  if (!card) return null;
  return card.dataset.specialId ? 'special:' + card.dataset.specialId
       : card.dataset.colId    ? 'col:' + card.dataset.colId
       : card.dataset.widgetId ? 'widget:' + card.dataset.widgetId
       : null;
}

function getCardsInCol(col) {
  return [...col.querySelectorAll(':scope > .folder-card, :scope > .widget-card')];
}

function getNearestCard(col, clientY) {
  const cards = getCardsInCol(col).filter(c => cardKey(c) !== dragCol);
  let nearest = null, nearestDist = Infinity, insertAfter = false;
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    const mid  = rect.top + rect.height / 2;
    const dist = Math.abs(clientY - mid);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest     = card;
      insertAfter = clientY > mid;
    }
  }
  return { nearest, insertAfter };
}

function setupDrag() {
  // ── Bookmark drag ──────────────────────────────────────────────
  document.querySelectorAll('.bookmark-card').forEach(card => {
    card.ondragstart = (e) => {
      if (dragCol) return; // ignore if a folder drag is in progress
      dragBm = card.dataset.bmId;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.stopPropagation(); // don't bubble up to folder-card
    };
    card.ondragend = () => {
      card.classList.remove('dragging');
      dragBm = null;
      document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
    };
  });

  document.querySelectorAll('.bookmarks-list').forEach(list => {
    list.ondragover = (e) => {
      if (dragCol) return; // folder drag in progress — ignore
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      list.classList.add('drag-over');
    };
    list.ondragleave = (e) => {
      if (!list.contains(e.relatedTarget)) list.classList.remove('drag-over');
    };
    list.ondrop = (e) => {
      if (dragCol) return;
      e.preventDefault();
      list.classList.remove('drag-over');
      if (!dragBm) return;
      const targetColId = list.dataset.bmList;
      const bm = state.bookmarks.find(b => b.id === dragBm);
      if (!bm) return;
      bm.colId = targetColId;
      const colBms = colBooksmarks(targetColId).filter(b => b.id !== dragBm);
      bm.order = colBms.length;
      colBms.forEach((b, i) => b.order = i);
      save(); render();
    };
  });

  // ── Folder card drag ───────────────────────────────────────────
  document.querySelectorAll('.folder-card').forEach(card => {
    card.ondragstart = (e) => {
      if (dragBm) return; // bookmark drag in progress
      if (e.target.closest('textarea, input, select, [contenteditable]')) { e.preventDefault(); return; }
      if (card.dataset.specialId) {
        dragCol = 'special:' + card.dataset.specialId;
      } else {
        dragCol = 'col:' + card.dataset.colId;
      }
      card.classList.add('col-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragCol);
    };

    card.ondragend = () => {
      card.classList.remove('col-dragging');
      dragCol = null;
      document.querySelectorAll('.col-drag-over').forEach(el => el.classList.remove('col-drag-over'));
    };

    // dragover/drop handled by parent .grid-col
  });

  // ── Widget card drag (search, weather) ────────────────────────────────────
  // All draggable items in grid participate in a shared ordering:
  // state.widgets come first, then state.columns; drag swaps items across both.
  // For simplicity: widgets can be dragged onto other widgets or folder-cards,
  // and folder-cards can be dragged onto widget-cards too.
  document.querySelectorAll('.widget-card').forEach(card => {
    const wid = card.dataset.widgetId;

    card.ondragstart = (e) => {
      if (dragBm) return;
      // Don't start a card drag if the user is interacting with an editable
      // element inside the card (textarea, input, search box, etc).
      if (e.target.closest('textarea, input, select, [contenteditable]')) { e.preventDefault(); return; }
      dragCol = 'widget:' + wid;
      card.classList.add('col-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragCol);
    };

    card.ondragend = () => {
      card.classList.remove('col-dragging');
      dragCol = null;
      document.querySelectorAll('.col-drag-over').forEach(el => el.classList.remove('col-drag-over'));
    };

    // dragover/drop handled by parent .grid-col
  });

  // cross-type drag handled by .grid-col ondrop

  // Grid-col drop zones must be scoped per container. #grid (bookmarks) and
  // #dashboard-grid (widgets) both exist in the DOM at the same time (just
  // hidden via display:none when inactive), so a single global
  // querySelectorAll('.grid-col') would combine both sets of 3 columns into
  // one flat list of 6, corrupting the 0/1/2 visualColIdx each page relies on.
  wireGridColumns('#grid');
  wireGridColumns('#dashboard-grid');
}

function wireGridColumns(containerSelector) {
  document.querySelectorAll(containerSelector + ' > .grid-col').forEach((col, visualColIdx) => {
    col.ondragover = (e) => {
      if (!dragCol) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      col.classList.add('grid-col-over');

      const { nearest, insertAfter } = getNearestCard(col, e.clientY);
      const ind = getDropIndicator();
      if (!nearest) {
        col.appendChild(ind);
      } else if (insertAfter) {
        nearest.after(ind);
      } else {
        nearest.before(ind);
      }
    };

    col.ondragleave = (e) => {
      if (!col.contains(e.relatedTarget)) {
        col.classList.remove('grid-col-over');
      }
    };

    col.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearDropIndicator();
      if (!dragCol) return;

      const { nearest, insertAfter } = getNearestCard(col, e.clientY);
      const toKey = nearest ? cardKey(nearest) : null;

      moveItemToVisualColumn(dragCol, visualColIdx, toKey, insertAfter);
    };
  });
}

// Move a grid item (folder or widget) into a specific visual column (0/1/2),
// positioned relative to an anchor card (toKey) — inserted before/after it,
// or appended to the end of that column if no anchor (empty column / past last card).
// This performs a true insert (array splice), never a swap.
function moveItemToVisualColumn(fromKey, visualColIdx, toKey, insertAfter) {
  // Special cards (Favorites, Recently Added) — just persist their column
  if (fromKey.startsWith('special:')) {
    const specialId = fromKey.split(':')[1];
    if (specialId === 'favorites') state.settings.favoritesCol = visualColIdx;
    if (specialId === 'recent')    state.settings.recentCol    = visualColIdx;
    save(); render();
    return;
  }

  const isWidget = fromKey.startsWith('widget:');
  const fromId = fromKey.split(':')[1];

  if (isWidget) {
    const widget = state.widgets.find(w => w.id === fromId);
    if (!widget) return;

    widget.gridCol = visualColIdx;

    // Remove from its current array position
    const fromArrIdx = state.widgets.indexOf(widget);
    state.widgets.splice(fromArrIdx, 1);

    if (toKey && toKey.startsWith('widget:')) {
      const targetId = toKey.split(':')[1];
      const targetIdx = state.widgets.findIndex(w => w.id === targetId);
      if (targetIdx === -1) {
        state.widgets.push(widget);
      } else {
        state.widgets.splice(insertAfter ? targetIdx + 1 : targetIdx, 0, widget);
      }
    } else {
      // No anchor — dropped on empty column or past the last widget.
      // Insert after the last widget currently assigned to this visual column.
      let lastIdxInCol = -1;
      state.widgets.forEach((w, i) => { if (w.gridCol === visualColIdx) lastIdxInCol = i; });
      if (lastIdxInCol === -1) {
        state.widgets.push(widget);
      } else {
        state.widgets.splice(lastIdxInCol + 1, 0, widget);
      }
    }

    save();
    renderDashboard();
    return;
  }

  // Folder card: update its gridCol, then reposition within state.columns
  // so its array order matches its position among folders in that same column.
  const folder = state.columns.find(c => c.id === fromId);
  if (!folder) return;

  folder.gridCol = visualColIdx;

  // Remove it from its current array position
  const fromArrIdx = state.columns.indexOf(folder);
  state.columns.splice(fromArrIdx, 1);

  if (toKey && toKey.startsWith('col:')) {
    const targetId = toKey.split(':')[1];
    const targetIdx = state.columns.findIndex(c => c.id === targetId);
    if (targetIdx === -1) {
      state.columns.push(folder);
    } else {
      state.columns.splice(insertAfter ? targetIdx + 1 : targetIdx, 0, folder);
    }
  } else {
    // No anchor — dropped on empty column or past the last card.
    // Insert after the last folder currently assigned to this visual column,
    // so it lands at the bottom of that column instead of the absolute end.
    let lastIdxInCol = -1;
    state.columns.forEach((c, i) => { if (c.gridCol === visualColIdx) lastIdxInCol = i; });
    if (lastIdxInCol === -1) {
      state.columns.push(folder);
    } else {
      state.columns.splice(lastIdxInCol + 1, 0, folder);
    }
  }

  save(); render();
}

// Unified reorder helpers. Keys: 'widget:<id>' or 'col:<id>'
function allGridItems() {
  return [
    ...state.widgets.map(w => ({ key: 'widget:' + w.id, kind: 'widget', obj: w })),
    ...state.columns.map(c => ({ key: 'col:'    + c.id, kind: 'col',    obj: c })),
  ];
}

function applyGridOrder(items) {
  state.widgets = items.filter(x => x.kind === 'widget').map(x => x.obj);
  state.columns = items.filter(x => x.kind === 'col').map(x => x.obj);
  save(); render();
}

// Swap fromKey to sit at toKey's position
function reorderGrid(fromKey, toKey) {
  const items = allGridItems();
  const fromIdx = items.findIndex(x => x.key === fromKey);
  const toIdx   = items.findIndex(x => x.key === toKey);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
  const [moved] = items.splice(fromIdx, 1);
  items.splice(toIdx, 0, moved);
  applyGridOrder(items);
}

// Move fromKey to just before toKey
function reorderGridBefore(fromKey, toKey) {
  const items = allGridItems();
  const fromIdx = items.findIndex(x => x.key === fromKey);
  const toIdx   = items.findIndex(x => x.key === toKey);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
  const [moved] = items.splice(fromIdx, 1);
  const newTo = items.findIndex(x => x.key === toKey); // recalculate after splice
  items.splice(newTo, 0, moved);
  applyGridOrder(items);
}

// Move fromKey to absolute end
function reorderGridToEnd(fromKey) {
  const items = allGridItems();
  const fromIdx = items.findIndex(x => x.key === fromKey);
  if (fromIdx === -1) return;
  const [moved] = items.splice(fromIdx, 1);
  items.push(moved);
  applyGridOrder(items);
}

/* MODAL */
function openModal(bmId, colId, prefill) {
  editingBm = bmId || null;
  activeColId = colId || null;

  const bm = editingBm ? state.bookmarks.find(b => b.id === editingBm) : null;
  document.getElementById('modal-title').textContent = bm ? 'Edit bookmark' : 'Add bookmark';
  document.getElementById('bm-url-input').value = bm ? bm.url : (prefill?.url || '');
  document.getElementById('bm-title-input').value = bm ? bm.title : (prefill?.title || '');

  const sel = document.getElementById('bm-col-select');
  sel.innerHTML = state.columns.map(c =>
    `<option value="${c.id}"${(bm ? bm.colId : colId) === c.id ? ' selected' : ''}>${escHtml(c.title)}</option>`
  ).join('');

  const pal = document.getElementById('tag-palette');
  const curTag = bm ? bm.tag : null;
  pal.innerHTML = TAGS.map(t =>
    `<span class="tag-chip ${curTag === t.id ? 'selected' : ''}"
      style="background:${t.bg};color:${t.color}"
      data-tag="${t.id}">${t.label}</span>`
  ).join('');

  pal.querySelectorAll('.tag-chip').forEach(chip => {
    chip.onclick = () => {
      pal.querySelectorAll('.tag-chip').forEach(c => c.classList.remove('selected'));
      chip.classList.add('selected');
    };
  });

  document.getElementById('modal-overlay').classList.add('open');
  setTimeout(() => document.getElementById('bm-url-input').focus(), 50);
}

function closeModal() {
  document.getElementById('modal-overlay').classList.remove('open');
  editingBm = null; activeColId = null;
}

function saveModal() {
  const url = document.getElementById('bm-url-input').value.trim();
  if (!url) { document.getElementById('bm-url-input').focus(); return; }
  let fullUrl = url;
  if (!/^https?:\/\//i.test(fullUrl)) fullUrl = 'https://' + fullUrl;

  const title = document.getElementById('bm-title-input').value.trim()
    || fullUrl.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
  const colId = document.getElementById('bm-col-select').value;
  const tagChip = document.querySelector('#tag-palette .tag-chip.selected');
  const tag = tagChip ? tagChip.dataset.tag : null;

  if (editingBm) {
    const bm = state.bookmarks.find(b => b.id === editingBm);
    if (bm) { bm.url = fullUrl; bm.title = title; bm.colId = colId; bm.tag = tag; }
    toast('Bookmark updated');
  } else {
    const colBms = colBooksmarks(colId);
    state.bookmarks.push({ id: uid(), colId, url: fullUrl, title, tag, order: colBms.length, addedAt: Date.now() });
    toast('Bookmark added');
  }
  save(); closeModal(); render();
}

/* ADD COLUMN */
function addColumn() {
  const color = COL_COLORS[state.columns.length % COL_COLORS.length];
  const col = { id: uid(), title: 'New Folder', color };
  state.columns.push(col);
  save(); render();
  setTimeout(() => {
    const inp = document.querySelector(`[data-col-id="${col.id}"]`);
    if (inp) { inp.select(); inp.focus(); }
  }, 50);
}

/* SEARCH */
function filterBookmarks(q) {
  searchQ = q.trim().toLowerCase();
  document.getElementById('search-clear').classList.toggle('show', !!q);
  render();
}
