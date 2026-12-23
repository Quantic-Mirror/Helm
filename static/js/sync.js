// Resolves when the startup pull from the server has finished (success, failure or
// no backend). The extension's #bml save must wait for this: initSync() replaces
// `state` wholesale with the server copy, which would silently drop a bookmark
// saved into the pre-sync state on a cold page load.
let _syncReadyResolve;

const syncReady = new Promise(r => { _syncReadyResolve = r; });

async function initSync() {
  try { await _initSync(); } finally { _syncReadyResolve(); }
}

async function _initSync() {
  const indicator = document.getElementById('sync-indicator');
  const hasBackend = await checkLocalBackend();
  if (!hasBackend) {
    if (indicator) { indicator.textContent = '○ Local only'; indicator.className = 'offline'; }
    return;
  }
  if (indicator) { indicator.textContent = '↻ Syncing…'; indicator.className = 'syncing'; }
  try {
    const resp = await fetch('/api/state', { signal: AbortSignal.timeout(8000) });
    if (resp.status === 401) {
      if (indicator) { indicator.textContent = '🔒 Token required'; indicator.className = 'offline'; }
      try { toast('Backend needs an access token — set it via Data ▸ Access Token'); } catch (e) {}
      return;
    }
    const data = await resp.json();
    const serverVersion = data.version || 0;

    if (serverVersion > 0 && data.state) {
      // Server has data — always adopt it unconditionally on startup.
      // This is the key fix: we don't check versions or try to merge.
      // The server is the authority; whatever it has is what this device gets.
      SYNC_VERSION = serverVersion;
      state = data.state;
      if (!state.collapsedCols) state.collapsedCols = [];
      if (!state.settings) state.settings = {};
      if (!state.feeds) state.feeds = [];
      if (!state.newsSources) state.newsSources = [];
      if (!state.musicXplorer) state.musicXplorer = [];
      if (!state.logEntries) state.logEntries = [];
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      // Reset the last-pulled snapshot so mid-session merge logic has a
      // fresh baseline from this startup, not from a stale previous session.
      localStorage.setItem(LS_KEY + '_last_pulled', JSON.stringify(data.state));
      // `state` was just reassigned wholesale. afterStateSwap() re-hydrates the
      // active profile's live keys, re-applies tab visibility, and re-renders.
      // The render trio is mandatory here: if Dashboard is the landing tab,
      // switchTab('dashboard') already ran renderDashboard() synchronously at
      // boot against the pre-sync `state.widgets`, whose click handlers are now
      // orphaned — a widget mutation (e.g. picking a SomaFM station) would
      // write to the orphaned copy while save() reads the real one (df4b55d).
      afterStateSwap();
    } else {
      // Server is empty — push our local state to seed it
      await pushStateToBackend();
    }
  } catch(e) {
    console.log('[Helm] Initial sync failed:', e.message);
  }
  if (indicator) { indicator.textContent = '● Synced'; indicator.className = 'synced'; }
  syncPollTimer = setInterval(pollForRemoteChanges, 5000);
}

function scheduleSyncPush() {
  if (syncPushPending) return; // already scheduled; will push after debounce
  syncPushPending = true;
  clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(pushStateToBackend, 600);
}

async function pushStateToBackend() {
  syncPushPending = false;
  const hasBackend = await checkLocalBackend();
  if (!hasBackend) return;
  try {
    // Always fetch the current server state before pushing.
    // If the server has advanced since our last pull (i.e. another device saved),
    // merge their changes into our state before we push — this prevents a stale
    // client from overwriting changes made on another device since the last poll.
    const checkResp = await fetch('/api/state', { signal: AbortSignal.timeout(5000) });
    const serverData = await checkResp.json();
    const serverVersion = serverData.version || 0;

    if (serverVersion > SYNC_VERSION && serverData.state) {
      // Server is ahead — merge their state with ours.
      // Strategy: server wins on any top-level key that our local state
      // hasn't changed since our last pull. We detect "local change" by
      // comparing the local value against the last-pulled server snapshot
      // stored in localStorage under a separate key.
      const serverState = serverData.state;
      const lastPulledRaw = localStorage.getItem(LS_KEY + '_last_pulled');
      const lastPulled = lastPulledRaw ? JSON.parse(lastPulledRaw) : null;

      // For each top-level key, if our local value is identical to what the
      // server sent us last time we pulled (i.e. we haven't touched it locally),
      // then take the server's newer version. Otherwise keep ours.
      if (lastPulled) {
        const merged = { ...state };
        const topLevelKeys = Object.keys(serverState);
        for (const key of topLevelKeys) {
          const localJson  = JSON.stringify(state[key]);
          const pulledJson = JSON.stringify(lastPulled[key]);
          if (localJson === pulledJson) {
            // We haven't changed this key since the last pull — take server's version
            merged[key] = serverState[key];
          }
          // else: we changed it locally — keep ours
        }
        state = merged;
        localStorage.setItem(LS_KEY, JSON.stringify(state));
        // The per-key merge may have pulled the *other* profile's data into the
        // live keys off the wire; afterStateSwap() → hydrateActiveProfile()
        // recomputes them from our correctly-merged profile sub-object. Also
        // covers the orphaned-widgets re-render (see initSync()).
        afterStateSwap();
      }
      SYNC_VERSION = serverVersion;
    }

    // Now push our (possibly merged) state
    const resp = await fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state }),
    });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    SYNC_VERSION = data.version;
    flashSyncIndicator();
  } catch(e) {
    console.log('[Helm] Sync push failed, retrying in 5s:', e.message);
    syncDebounceTimer = setTimeout(pushStateToBackend, 5000);
  }
}

function flashSyncIndicator() {
  const indicator = document.getElementById('sync-indicator');
  if (!indicator) return;
  indicator.textContent = '✓ Saved';
  indicator.className = 'synced';
  clearTimeout(indicator._flashTimer);
  indicator._flashTimer = setTimeout(() => {
    indicator.textContent = '● Synced';
    indicator.className = 'synced';
  }, 1500);
}

async function pollForRemoteChanges() {
  const hasBackend = await checkLocalBackend();
  if (!hasBackend) return;
  try {
    const resp = await fetch('/api/state', { signal: AbortSignal.timeout(5000) });
    const data = await resp.json();
    if ((data.version || 0) > SYNC_VERSION && data.state) {
      SYNC_VERSION = data.version;
      state = data.state;
      if (!state.collapsedCols) state.collapsedCols = [];
      if (!state.settings) state.settings = {};
      if (!state.feeds) state.feeds = [];
      if (!state.newsSources) state.newsSources = [];
      if (!state.musicXplorer) state.musicXplorer = [];
      if (!state.logEntries) state.logEntries = [];
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      localStorage.setItem(LS_KEY + '_last_pulled', JSON.stringify(data.state));
      afterStateSwap(); // silent — no toast, no dialog; re-hydrates active profile + re-renders
    }
  } catch(e) { /* polling is best-effort */ }
}

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) state = JSON.parse(raw);
  } catch(e) {}
  // Profiles: pick the per-device active profile, migrate a pre-profiles blob
  // (existing data → Personal, Work seeded empty), and copy the active
  // profile's bookmark/feed data into the live keys the rest of load() and
  // every render/edit site works with.
  ACTIVE_PROFILE = (localStorage.getItem('helm_active_profile') === 'work') ? 'work' : 'personal';
  applyProfileClass();
  ensureProfiles();
  hydrateActiveProfile();
  // seedDefaults() does a wholesale `state = {…}` that drops the profile keys,
  // so rebuild them from the fresh seed afterwards.
  if (!state.columns || state.columns.length === 0) { seedDefaults(); ensureProfiles(); hydrateActiveProfile(); }
  if (!state.collapsedCols) state.collapsedCols = [];
  if (!state.settings) state.settings = {};
  applyTabVisibility();
  if (!state.feeds) state.feeds = [];
  if (!state.newsSources) state.newsSources = [];
  if (!state.logEntries) state.logEntries = [];
  if (!state.calendarEvents) {
    // Initialise calendar events store; migrate any events from old calendar widgets
    state.calendarEvents = {};
    if (state.widgets) {
      state.widgets.forEach(w => {
        if (w.type === 'calendar' && w.events) {
          Object.entries(w.events).forEach(([date, evs]) => {
            if (!state.calendarEvents[date]) state.calendarEvents[date] = [];
            state.calendarEvents[date].push(...evs);
          });
          delete w.events;
        }
      });
    }
  }
  // Migrate old plain-string events to {text, reminderDays} objects
  if (state.calendarEvents) {
    Object.keys(state.calendarEvents).forEach(date => {
      state.calendarEvents[date] = state.calendarEvents[date].map(ev =>
        typeof ev === 'string' ? { text: ev, reminderDays: 7 } : ev
      );
    });
  }
  if (!state.musicXplorer) state.musicXplorer = [];
  if (!state.settings.reminderDays && state.settings.reminderDays !== 0) state.settings.reminderDays = 7;
  // Terminal widget was removed as a feature — drop any leftover instances
  if (state.widgets) state.widgets = state.widgets.filter(w => w.type !== 'terminal');
  // Tailscale moved from a dashboard widget to the Services tab — drop leftovers
  if (state.widgets) state.widgets = state.widgets.filter(w => w.type !== 'tailscale');
  if (!state.widgets || state.widgets.length === 0) {
    state.widgets = [
      { id: uid(), type: 'search', engine: 'searx' },
      { id: uid(), type: 'weather', city: 'Athens, GA', unit: 'f' }
    ];
    save();
  }
  // Flush any arrays the guards above just added on the live keys back into the
  // active profile's sub-object, then persist so a first-run profile migration
  // sticks even if the user makes no edit before the next reload. (No
  // scheduleSyncPush here — the migrated shape reaches the server via the first
  // real save() or initSync()'s seed/adopt path.)
  writeBackActiveProfile();
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch(e) {}
}

function seedDefaults() {
  const cols = [
    { id: uid(), title: 'Quick Links', color: COL_COLORS[0] },
    { id: uid(), title: 'Dev Resources', color: COL_COLORS[1] },
    { id: uid(), title: 'Reading List', color: COL_COLORS[2] },
  ];
  const bms = [
    { id: uid(), colId: cols[0].id, url: 'https://claude.ai', title: 'Claude', tag: 'tools', order: 0 },
    { id: uid(), colId: cols[0].id, url: 'https://github.com', title: 'GitHub', tag: 'dev', order: 1 },
    { id: uid(), colId: cols[0].id, url: 'https://news.ycombinator.com', title: 'Hacker News', tag: 'read', order: 2 },
    { id: uid(), colId: cols[1].id, url: 'https://developer.mozilla.org', title: 'MDN Web Docs', tag: 'dev', order: 0 },
    { id: uid(), colId: cols[1].id, url: 'https://stackoverflow.com', title: 'Stack Overflow', tag: 'dev', order: 1 },
    { id: uid(), colId: cols[1].id, url: 'https://css-tricks.com', title: 'CSS-Tricks', tag: 'dev', order: 2 },
    { id: uid(), colId: cols[2].id, url: 'https://www.wikipedia.org', title: 'Wikipedia', tag: 'ref', order: 0 },
    { id: uid(), colId: cols[2].id, url: 'https://readwise.io', title: 'Readwise', tag: 'read', order: 1 },
  ];
  state = { columns: cols, bookmarks: bms, settings: { hiddenTabs: DEFAULT_HIDDEN_TABS.slice() }, widgets: [
    { id: uid(), type: 'search', engine: 'searx' },
    { id: uid(), type: 'weather', city: 'Athens, GA', unit: 'f' }
  ], collapsedCols: [] };
  save();
}

function getTag(id) { return TAGS.find(t => t.id === id) || null; }

function colBooksmarks(colId) {
  return state.bookmarks
    .filter(b => b.colId === colId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function matchSearch(bm) {
  if (!searchQ) return true;
  const q = searchQ.toLowerCase();
  return (bm.title || '').toLowerCase().includes(q)
      || (bm.url || '').toLowerCase().includes(q)
      || (getTag(bm.tag)?.label || '').toLowerCase().includes(q);
}

function highlight(text) {
  if (!searchQ) return escHtml(text);
  const q = searchQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escHtml(text).replace(new RegExp(`(${q})`, 'gi'), '<mark>$1</mark>');
}

/* RENDER */
function renderDashboard() {
  const grid = document.getElementById('dashboard-grid');
  if (!grid) return;
  grid.innerHTML = '';

  const WIDGET_RENDERERS = {
    search: renderSearchWidget,
    notes: renderNotesWidget,
    weather: renderWeatherWidget,
    clock: renderClockWidget,
    sysstats: renderSysStatsWidget,
    todo: renderTodoWidget,
    onthisday: renderOnThisDayWidget,
    randomwiki: renderRandomWikiWidget,
    quoteoftheday: renderQuoteWidget,
    sunmoon: renderSunMoonWidget,
    comics: renderComicsWidget,
    somafm: renderSomaFMWidget,
    lyrics: renderLyricsWidget,
  };

  // Give each widget a persistent gridCol (0/1/2), defaulting new widgets to
  // the center column (1) so the dashboard doesn't start left-heavy.
  state.widgets.forEach(w => {
    if (w.gridCol === undefined) w.gridCol = 1;
  });

  const cols3 = [document.createElement('div'), document.createElement('div'), document.createElement('div')];
  cols3.forEach(c => { c.className = 'grid-col'; });

  state.widgets.forEach(w => {
    const renderer = WIDGET_RENDERERS[w.type];
    if (!renderer) return;
    const gc = Math.min(Math.max(w.gridCol || 0, 0), 2);
    cols3[gc].appendChild(renderer(w));
  });

  cols3.forEach(c => grid.appendChild(c));

  attachEvents();
  setupDrag();
  loadWeather();
}

function render() {
  // Apply background setting
  applyBackground();
  // Apply density
  document.body.classList.toggle('compact', !!state.settings.compact);

  const grid = document.getElementById('grid');
  grid.innerHTML = '';

  // Build 3 explicit flex columns (no widgets — they live on the Dashboard page)
  const cols3 = [document.createElement('div'), document.createElement('div'), document.createElement('div')];
  cols3.forEach(c => { c.className = 'grid-col'; });

  // Favorites card — moveable, defaults to right column (col 2)
  if (!searchQ) {
    const pinned = state.bookmarks.filter(b => b.pinned);
    if (pinned.length) {
      if (state.settings.favoritesCol === undefined) state.settings.favoritesCol = 2;
      const fc = document.createElement('div');
      fc.className = 'folder-card favorites-card';
      fc.draggable = true;
      fc.dataset.specialId = 'favorites';
      fc.innerHTML = `
        <div class="folder-header">
          <span class="col-dot drag-handle" style="background:#F0C419" title="Drag to move"></span>
          <span class="column-title" style="cursor:default">★ Favorites</span>
          <span class="col-count">${pinned.length}</span>
        </div>
        <div class="bookmarks-list">
          ${pinned.map(bm => renderBmCard(bm)).join('')}
        </div>
      `;
      const gc = Math.min(Math.max(state.settings.favoritesCol, 0), 2);
      cols3[gc].appendChild(fc);
    }
  }

  // Recently Added card — moveable, defaults to right column (col 2)
  if (!searchQ && state.bookmarks.length > 0) {
    const recent = [...state.bookmarks]
      .filter(b => b.addedAt) // dismissed items have addedAt cleared to 0/falsy — exclude them
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
      .slice(0, 10);
    if (recent.length) {
      if (state.settings.recentCol === undefined) state.settings.recentCol = 2;
      const rc = document.createElement('div');
      rc.className = 'folder-card recent-card';
      rc.draggable = true;
      rc.dataset.specialId = 'recent';
      rc.innerHTML = `
        <div class="folder-header">
          <span class="col-dot drag-handle" style="background:var(--amber)" title="Drag to move"></span>
          <span class="column-title" style="cursor:default">Recently Added</span>
          <span class="col-count">${recent.length}</span>
        </div>
        <div class="bookmarks-list">
          ${recent.map(bm => renderBmCard(bm, 'recent')).join('')}
        </div>
      `;
      const gc = Math.min(Math.max(state.settings.recentCol, 0), 2);
      cols3[gc].appendChild(rc);
    }
  }

  // Vault widget — deliberately lives on the Bookmarks page rather than the
  // Dashboard page (unlike every other widget type). Uses the same gridCol
  // convention as the rest of state.widgets.
  if (!searchQ) {
    state.widgets.filter(w => w.type === 'vault').forEach(w => {
      if (w.gridCol === undefined) w.gridCol = 0;
      const gc = Math.min(Math.max(w.gridCol, 0), 2);
      cols3[gc].appendChild(renderVaultWidget(w));
    });
  }

  // Folder cards: each column object carries a persistent gridCol (0/1/2)
  // saying which visual column it lives in, plus its order is implicit from
  // state.columns array order. Migrate any column missing gridCol by
  // round-robin assignment based on its position in state.columns.
  state.columns.forEach((col, i) => {
    if (col.gridCol === undefined) col.gridCol = i % 3;
  });

  const folderCardsByCol = [[], [], []];
  state.columns.forEach((col) => {
    const bms = colBooksmarks(col.id).filter(matchSearch);
    if (searchQ && bms.length === 0) return;

    const collapsed = !searchQ && state.collapsedCols.includes(col.id);
    const isExpanded = expandedCols.has(col.id) || !!searchQ;
    const visibleBms = isExpanded ? bms : bms.slice(0, PAGE_SIZE);
    const hiddenCount = bms.length - visibleBms.length;

    const card = document.createElement('div');
    card.className = 'folder-card' + (collapsed ? ' collapsed' : '');
    card.dataset.colId = col.id;
    card.draggable = true;

    card.innerHTML = `
      <div class="folder-header">
        <span class="col-dot drag-handle" style="background:${escHtml(col.color)}" title="Drag to reorder"></span>
        <input class="column-title" value="${escHtml(col.title)}" data-col-id="${col.id}" aria-label="Column title" spellcheck="false" draggable="false">
        <span class="col-count">${bms.length}</span>
        <div class="col-actions">
          <button class="icon-btn collapse-toggle" title="${collapsed ? 'Expand' : 'Collapse'}" data-toggle-col="${col.id}">${collapsed ? '▸' : '▾'}</button>
          <button class="icon-btn" title="Add bookmark" data-add-col="${col.id}">+</button>
          <button class="icon-btn danger" title="Delete folder" data-del-col="${col.id}">✕</button>
        </div>
      </div>
      ${collapsed ? '' : `
      <div class="bookmarks-list" data-bm-list="${col.id}">
        ${bms.length === 0 && !searchQ ? '<div class="empty-state">Drop bookmarks here</div>' : ''}
        ${visibleBms.map(bm => renderBmCard(bm)).join('')}
      </div>
      ${hiddenCount > 0 ? `<button class="expand-btn" data-expand-col="${col.id}">Show ${hiddenCount} more ▾</button>` : ''}
      ${isExpanded && bms.length > PAGE_SIZE ? `<button class="expand-btn collapse" data-collapse-col="${col.id}">Show less ▴</button>` : ''}
      <button class="add-bm-btn" data-add-col="${col.id}">+ Add bookmark</button>
      `}
    `;

    const gc = Math.min(Math.max(col.gridCol || 0, 0), 2);
    folderCardsByCol[gc].push(card);
  });

  // Append each visual column's folders in state.columns order (already filtered above)
  folderCardsByCol.forEach((cards, idx) => {
    cards.forEach(card => cols3[idx].appendChild(card));
  });

  // Add-folder button goes into col 0
  const addBtn = document.createElement('button');
  addBtn.id = 'add-col-btn';
  addBtn.innerHTML = '+ Add folder';
  addBtn.onclick = addColumn;
  cols3[0].appendChild(addBtn);

  cols3.forEach(c => grid.appendChild(c));

  attachEvents();
  setupDrag();
}
