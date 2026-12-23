
// ── MULTI-DEVICE LIVE SYNC ───────────────────────────────────────────────────
//
// Architecture: the server is the single source of truth. Simple rules:
//
// On startup:  ALWAYS pull from server and replace local state entirely.
//              Server wins unconditionally on page load — no merging,
//              no version comparison, no "we might be newer" logic.
//              Exception: if server is empty (version 0), push local to seed it.
//
// On save:     Push local state to server (debounced 600ms).
//              Before pushing, re-fetch the server to check if another device
//              saved while we were editing. If so, take the server's version
//              of any key we haven't changed locally since our last pull,
//              and keep our version of keys we have changed.
//
// Polling:     Every 5s, if server version advanced, pull and replace silently.
//
// The _last_pulled snapshot (stored in localStorage) lets pushStateToBackend
// detect which top-level keys changed locally vs came from the server.
// It is always reset on every startup pull so stale cross-session snapshots
// never interfere.


// ── SEARCH WIDGET ────────────────────────────────────────────────────────────
// ── CLOCK WIDGET ──────────────────────────────────────────────────────────────
// ── Timer ──────────────────────────────────────────────────────────────────────

// ── SYSTEM STATS WIDGET ───────────────────────────────────────────────────────
// ── CALENDAR WIDGET ───────────────────────────────────────────────────────────
// Two views, switchable per-widget: a traditional month grid, and a compact
// agenda-style list of the next ~14 days. No event data — purely a date
// reference/navigator, since Helm doesn't pull from any calendar feed.

// ── CALENDAR PAGE ─────────────────────────────────────────────────────────────
// Events stored in state.calendarEvents: { "YYYY-MM-DD": ["event text", …] }
// This is a top-level state key so events sync across devices automatically.


// Shown on the bookmarks page. Each event is checked against its own
// reminderDays setting — an event with a 7-day reminder appears in the strip
// starting 7 days before its date, regardless of the global setting.

window.doWidgetSearch = function(e, wid) {
  e.preventDefault();
  const w = state.widgets.find(x => x.id === wid);
  if (!w) return;
  const eng = ENGINES[w.engine] || ENGINES.searx;
  const q = document.getElementById('sinput-' + wid).value.trim();
  if (q) window.open(eng.url + encodeURIComponent(q), '_blank', 'noopener');
};


// ── WEATHER WIDGET ────────────────────────────────────────────────────────────

// ── WIDGET CONFIG ─────────────────────────────────────────────────────────────
window.openWidgetCfg = function(wid) {
  const w = state.widgets.find(x => x.id === wid);
  if (!w) return;
  if (w.type === 'weather') {
    const city = prompt('Enter city name (e.g. "Athens, GA" or just "Athens"):', w.city || '');
    if (city === null) return;
    w.city = city.trim() || w.city;
    delete WX_CACHE[wid];
    save();
    render();
    renderDashboard();
  } else if (w.type === 'sunmoon') {
    const city = prompt('Enter city name (e.g. "Athens, GA" or just "Athens"):', w.city || '');
    if (city === null) return;
    w.city = city.trim() || w.city;
    delete SUNMOON_CACHE[wid];
    save();
    render();
    renderDashboard();
  }
};

window.openBm = function(e, id) {
  if (e.target.closest('.bm-actions')) return;
  const bm = state.bookmarks.find(b => b.id === id);
  if (bm) window.open(bm.url, '_blank', 'noopener');
};

// Save an arbitrary URL/title as a bookmark — used by the "save" button on
// YouTube video cards and news article cards. Switches to the Bookmarks tab
// and opens the add-bookmark modal pre-filled, same flow as the bookmarklet.


// ── Grid column drop zones — full column is a drop target ──────────────────
// ── Silent bookmark save (no modal) — used by the browser extension's
// direct-injection path, and by the #bml&... hash handler when a specific
// folder was pre-selected in the extension popup. Mirrors saveModal()'s own
// bookmark shape exactly, just without the UI. Returns false (rather than
// throwing) if the URL already exists in that folder, so callers can fall
// back to opening the modal for the user to review instead.
window.saveToFolder = function(url, title, colId) {
  if (!url || !colId) return false;
  const col = state.columns.find(c => c.id === colId);
  if (!col) return false;

  let fullUrl = url;
  if (!/^https?:\/\//i.test(fullUrl)) fullUrl = 'https://' + fullUrl;

  const normalize = u => u.split('#')[0].replace(/\/$/, '').toLowerCase();
  const norm = normalize(fullUrl);
  const existing = state.bookmarks.find(b => b.colId === colId && normalize(b.url) === norm);
  if (existing) return false;

  const colBms = colBooksmarks(colId);
  state.bookmarks.push({
    id: uid(), colId, url: fullUrl,
    title: (title || fullUrl.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]),
    tag: null, order: colBms.length, addedAt: Date.now(),
  });
  save(); render();
  return true;
}

// Used when the extension has no specific folder selected — defaults to
// the first folder rather than silently doing nothing.
window.saveAsBookmark = function(url, title) {
  const firstCol = state.columns[0];
  if (!firstCol) return false;
  return saveToFolder(url, title, firstCol.id);
}

/* EXPORT */
// ── ROLLING BACKUPS UI ────────────────────────────────────────────────────────
// ── ENCRYPTED CONFIG EXPORT/IMPORT ──────────────────────────────────────────
// Uses the browser's built-in Web Crypto API: PBKDF2 to derive a key from
// the password, AES-GCM for authenticated encryption. No external library.
// File format: [16-byte salt][12-byte IV][ciphertext+auth tag], base64-free —
// written as raw bytes in a .helm file.



// ── BACKGROUND ────────────────────────────────────────────────────────────────
// ── WEATHER-DRIVEN BACKGROUND ─────────────────────────────────────────────────
// When enabled (and no manual background color/image is set), the background
// gradient shifts based on current conditions from the first weather widget:
// warm tones for clear/sunny, cool desaturated tones for rain/snow, and a
// day/night tint based on local hour. Falls back to the default background
// if no weather widget exists yet or data hasn't loaded.

window.applyBgFromModal = function() {
  const custom = document.getElementById('bg-custom').value.trim();
  const img = document.getElementById('bg-img').value.trim();
  if (img) { state.settings.bgImage = img; state.settings.bgValue = ''; state.settings.weatherBg = false; }
  else if (custom) { state.settings.bgValue = custom; state.settings.bgImage = ''; state.settings.weatherBg = false; }
  save(); applyBackground();
  document.getElementById('bg-modal').style.display = 'none';
};

window.resetBg = function() {
  state.settings.bgValue = '';
  state.settings.bgImage = '';
  state.settings.weatherBg = false;
  save(); applyBackground();
  document.getElementById('bg-modal').style.display = 'none';
};

// ── DENSITY TOGGLE ────────────────────────────────────────────────────────────
function toggleDensity() {
  state.settings.compact = !state.settings.compact;
  save(); render();
  toast(state.settings.compact ? 'Compact mode on' : 'Comfortable mode on');
}

// ── NOTES WIDGET ──────────────────────────────────────────────────────────────
// ── TODO WIDGET ───────────────────────────────────────────────────────────────
// Items stored as w.todos = [{id, text, done}, …] on the widget object,
// so they persist and sync alongside all other state automatically.

// ── VAULT WIDGET ─────────────────────────────────────────────────────────────
// Talks to /api/vault/* (proxied by helm_server.py to vault_server.py on
// hyperion, where `pass` and the GPG agent actually live). No secrets are
// ever stored in state.widgets or written to marks_state.json — search
// results, revealed entries, and the health scan all live in the
// module-level VAULT_STATE object below, which is intentionally NOT part
// of the persisted/synced app state.

// ── ON THIS DAY WIDGET ────────────────────────────────────────────────────────
// Fetches today's historical events from the Wikimedia REST API. Cached
// per-day (shared across all On This Day widgets) since the content is
// identical for everyone on a given date. "Another" reshuffles which event
// from the day's list is shown, without needing to refetch.

// ── RANDOM WIKIPEDIA ARTICLE WIDGET ───────────────────────────────────────────

// ── QUOTE OF THE DAY WIDGET ───────────────────────────────────────────────────
// Fetches via Helm's own /api/proxy so this works regardless of the quote
// provider's CORS policy (ZenQuotes' free tier does not send CORS headers
// for direct browser calls — proxying through the server sidesteps that,
// since CORS is a browser-only restriction and never applies to a server
// making its own outbound request). Cached for the day since /api/today
// returns the same quote for a given 24-hour period regardless of how many
// times it's fetched.

// ── SOMAFM NOW PLAYING WIDGET ────────────────────────────────────────────────
// ── SOMAFM LYRICS WIDGET ─────────────────────────────────────────────────────
// ── SUNRISE/SUNSET + MOON PHASE WIDGET ────────────────────────────────────────
// Sunrise/sunset comes from Open-Meteo (same provider as the Weather widget).
// Moon phase is a pure date calculation — no API needed — based on days
// elapsed since a known reference new moon, modulo the synodic month length.


// ── TAILSCALE SECTION (Services tab) ────────────────────────────────────────
// Reuses same Tailscale cache; fetched as part of fetchServices().

// ── SORT FOLDER ───────────────────────────────────────────────────────────────
// ── BOOKMARKLET ───────────────────────────────────────────────────────────────

/* INIT EVENTS */
// add-col-btn onclick set inline in render()
document.getElementById('btn-add-bm-top').onclick = () => {
  const firstCol = state.columns[0];
  openModal(null, firstCol ? firstCol.id : null);
};
document.getElementById('modal-close').onclick = closeModal;
document.getElementById('modal-cancel').onclick = closeModal;
document.getElementById('modal-save').onclick = saveModal;
document.getElementById('modal-overlay').onclick = (e) => { if (e.target === e.currentTarget) closeModal(); };
document.getElementById('btn-export').onclick = exportData;
document.getElementById('btn-save-config').onclick = saveConfig;
document.getElementById('btn-load-config').onclick = () => document.getElementById('config-input').click();
document.getElementById('config-input').onchange = (e) => { loadConfig(e.target.files[0]); e.target.value = ''; };
document.getElementById('btn-save-config-enc').onclick = saveConfigEncrypted;
document.getElementById('btn-backups').onclick = openBackupsModal;
document.getElementById('btn-backups-refresh').onclick = loadBackupsList;
document.getElementById('btn-access-token').onclick = () => {
  const cur = (() => { try { return localStorage.getItem('helm_token') || ''; } catch (e) { return ''; } })();
  const next = prompt(
    'Helm access token for THIS device.\n\n' +
    'Needed when the server has helm_token.txt configured. Stored locally only ' +
    '(never synced to other devices). Clear the field and press OK to remove it.',
    cur
  );
  if (next === null) return;
  const t = next.trim();
  try {
    if (t) localStorage.setItem('helm_token', t);
    else localStorage.removeItem('helm_token');
  } catch (e) {}
  HELM_TOKEN = t;
  location.reload();
};
document.getElementById('btn-load-config-enc').onclick = () => document.getElementById('config-enc-input').click();
document.getElementById('config-enc-input').onchange = (e) => { loadConfigEncrypted(e.target.files[0]); e.target.value = ''; };

document.getElementById('reader-close').onclick = closeReader;
document.getElementById('reader-overlay').onclick = (e) => { if (e.target.id === 'reader-overlay') closeReader(); };
document.getElementById('reader-save-bm').onclick = () => {
  if (!currentReaderUrl) return;
  const title = document.getElementById('reader-title').textContent;
  saveAsBookmark(currentReaderUrl, title);
};
document.getElementById('btn-import').onclick = () => document.getElementById('import-input').click();
document.getElementById('btn-add-search').onclick = () => {
  state.widgets.push({ id: uid(), type: 'search', engine: 'searx' });
  save(); render();
};
document.getElementById('btn-sort').onclick = openSortModal;
document.getElementById('btn-bg').onclick = openBgModal;
document.getElementById('btn-density').onclick = toggleDensity;
document.getElementById('btn-extension').onclick = () => { document.getElementById('ext-modal').style.display = 'flex'; };
document.getElementById('btn-bookmarklet').onclick = openBookmarkletModal;
document.getElementById('btn-add-notes').onclick = () => {
  state.widgets.push({ id: uid(), type: 'notes', content: '' });
  save(); render();
};
document.getElementById('btn-add-weather').onclick = () => {
  const city = prompt('City name for weather:', 'Athens, GA');
  if (!city) return;
  state.widgets.push({ id: uid(), type: 'weather', city: city.trim(), unit: 'f' });
  save(); render();
};
document.getElementById('btn-add-clock').onclick = () => {
  state.widgets.push({ id: uid(), type: 'clock', format: '24h' });
  save(); render();
};
document.getElementById('btn-add-sysstats').onclick = () => {
  state.widgets.push({ id: uid(), type: 'sysstats' });
  save(); render();
};
document.getElementById('btn-add-todo').onclick = () => {
  state.widgets.push({ id: uid(), type: 'todo', todos: [], gridCol: 1 });
  save(); render(); renderDashboard();
};
document.getElementById('btn-add-onthisday').onclick = () => {
  // Defaults to the right column, per the user's request
  state.widgets.push({ id: uid(), type: 'onthisday', gridCol: 2 });
  save(); render(); renderDashboard();
};
document.getElementById('btn-add-randomwiki').onclick = () => {
  state.widgets.push({ id: uid(), type: 'randomwiki', gridCol: 2 });
  save(); render(); renderDashboard();
};
document.getElementById('btn-add-quoteoftheday').onclick = () => {
  state.widgets.push({ id: uid(), type: 'quoteoftheday', gridCol: 2 });
  save(); render(); renderDashboard();
};
document.getElementById('btn-add-sunmoon').onclick = () => {
  state.widgets.push({ id: uid(), type: 'sunmoon', city: 'Athens, GA', gridCol: 2 });
  save(); render(); renderDashboard();
};
document.getElementById('btn-add-comics').onclick = () => {
  state.widgets.push({ id: uid(), type: 'comics', comics: [{ type: 'xkcd', label: 'XKCD' }], comicIdx: 0, gridCol: 2 });
  save(); render(); renderDashboard();
};
document.getElementById('btn-add-vault').onclick = () => {
  state.widgets.push({ id: uid(), type: 'vault', gridCol: 0 });
  save(); render();
};
document.getElementById('btn-add-somafm').onclick = () => {
  state.widgets.push({ id: uid(), type: 'somafm', gridCol: 1 });
  save(); render(); renderDashboard();
};
document.getElementById('btn-add-lyrics').onclick = () => {
  state.widgets.push({ id: uid(), type: 'lyrics', gridCol: 1 });
  save(); render(); renderDashboard();
};
document.getElementById('import-input').onchange = (e) => importFile(e.target.files[0]);
document.getElementById('search').oninput = (e) => filterBookmarks(e.target.value);
document.getElementById('search').onkeydown = (e) => {
  if (e.key === 'Escape') {
    document.getElementById('search').value = '';
    filterBookmarks('');
  }
};
document.getElementById('search-clear').onclick = () => {
  document.getElementById('search').value = '';
  filterBookmarks('');
};

document.getElementById('searxng-input').onkeydown = (e) => {
  if (e.key === 'Enter') {
    const q = e.target.value.trim();
    if (q) window.open(SEARXNG_URL + '?q=' + encodeURIComponent(q), '_blank');
    closeSearxng();
  } else if (e.key === 'Escape') {
    closeSearxng();
  }
};
document.getElementById('searxng-overlay').onclick = (e) => {
  if (e.target.id === 'searxng-overlay') closeSearxng();
};

document.getElementById('hister-input').oninput = (e) => {
  clearTimeout(histerTimer);
  const q = e.target.value.trim();
  histerTimer = setTimeout(() => histerQuick(q), 200);
};
document.getElementById('hister-input').onkeydown = (e) => {
  if (e.key === 'Enter') {
    const q = e.target.value.trim();
    if (q) histerFullResults(q);
    closeHister();
  } else if (e.key === 'Escape') {
    closeHister();
  }
};
document.getElementById('hister-overlay').onclick = (e) => {
  if (e.target.id === 'hister-overlay') closeHister();
};

document.onkeydown = (e) => {
  if (e.key === 'Escape') { closeModal(); closeReader(); closeSearxng(); closeHister(); ['sort-modal','bml-modal'].forEach(id => document.getElementById(id).classList.remove('open')); ['bg-modal','ext-modal','backups-modal'].forEach(id => document.getElementById(id).style.display='none'); }
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault();
    document.getElementById('search').focus();
  }
  if (e.key === '/' && document.getElementById('searxng-overlay').style.display !== 'flex') {
    const tag = (e.target.tagName || '').toLowerCase();
    const editable = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;
    if (!editable) {
      e.preventDefault();
      openSearxng();
    }
  }
  if (e.key === '\\' && HISTER_BASE && document.getElementById('hister-overlay').style.display !== 'flex') {
    const tag = (e.target.tagName || '').toLowerCase();
    const editable = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;
    if (!editable) {
      e.preventDefault();
      openHister();
    }
  }
  if (e.key === 'Enter' && document.getElementById('modal-overlay').classList.contains('open')) {
    if (document.activeElement !== document.getElementById('modal-cancel')) saveModal();
  }
};

document.getElementById('bm-url-input').oninput = function() {
  const titleInput = document.getElementById('bm-title-input');
  if (!titleInput.value || titleInput.dataset.userEdited !== '1') {
    try {
      const host = new URL(this.value).hostname.replace('www.','');
      if (host && !titleInput.dataset.userEdited) titleInput.placeholder = host;
    } catch {}
  }
};
document.getElementById('bm-title-input').oninput = function() {
  this.dataset.userEdited = this.value ? '1' : '';
};


load();
applyTheme();
render();
updateInvidiousButton();

// Mail indicator polls for the whole session, independent of the open tab —
// the point of a title/favicon badge is that it catches you while you are
// looking at something else. Deferred to a timeout so the first paint is not
// competing with a /api/notifications round-trip on load.
setTimeout(startMailPolling, 1500);

switchTab(initialTab);
document.getElementById('helm-logo').onclick = () => switchTab('dashboard');

// The unread-mail badge lives inside #helm-logo, whose onclick navigates to
// the dashboard. Without stopPropagation a click meant to clear the badge
// would also navigate away, which is wrong when you are trying to dismiss a
// notification from another tab. Delegated rather than bound directly so it
// survives any re-render of the topbar.
document.getElementById('mail-badge').onclick = (e) => {
  e.stopPropagation();
  e.preventDefault();
  clearMailIndicator();
};

if (_profSel) {
  _profSel.value = ACTIVE_PROFILE;                 // reflect the per-device choice set in load()
  _profSel.onchange = (e) => switchProfile(e.target.value);
}
// ── Topbar dropdown menus (Data / Widgets / Tools) ──────────────────────────
document.querySelectorAll('.dropdown-trigger').forEach(trigger => {
  trigger.onclick = (e) => {
    e.stopPropagation();
    const dd = document.getElementById(trigger.dataset.dd);
    const menu = dd.querySelector('.dropdown-menu');
    const wasOpen = menu.classList.contains('open');
    // Close all other dropdowns first
    document.querySelectorAll('.dropdown-menu.open').forEach(m => m.classList.remove('open'));
    document.querySelectorAll('.dropdown-trigger.active').forEach(t => t.classList.remove('active'));
    if (!wasOpen) {
      // position:fixed menu needs explicit coordinates — the menu lives inside
      // an overflow-clipped scrolling container (#topbar-tools), so position:
      // absolute would get invisibly cut off. Compute screen position from
      // the trigger button's actual rect instead.
      const rect = trigger.getBoundingClientRect();
      menu.style.top = (rect.bottom + 6) + 'px';
      menu.style.left = rect.left + 'px';
      menu.classList.add('open');
      trigger.classList.add('active');

      // If the menu would overflow the right edge of the viewport, align its
      // right edge to the trigger's right edge instead (flip open-direction).
      requestAnimationFrame(() => {
        const menuRect = menu.getBoundingClientRect();
        if (menuRect.right > window.innerWidth - 8) {
          menu.style.left = (rect.right - menuRect.width) + 'px';
        }
      });
    }
  };
});

document.getElementById('tab-menu').addEventListener('change', (e) => {
  const t = e.target.closest('[data-tab-toggle]');
  if (t) setTabHidden(t.dataset.tabToggle, !t.checked);
});
document.getElementById('tab-menu').addEventListener('click', (e) => {
  if (e.target.closest('#btn-tabs-all')) {
    if (!state.settings) state.settings = {};
    state.settings.hiddenTabs = [];
    save();
    applyTabVisibility();
  }
});

// Close any open dropdown when clicking elsewhere, or when any item inside is clicked
document.addEventListener('click', (e) => {
  if (e.target.closest('.dropdown-item')) {
    // Let the item's own handler run first, then close the menu
    setTimeout(() => {
      document.querySelectorAll('.dropdown-menu.open').forEach(m => m.classList.remove('open'));
      document.querySelectorAll('.dropdown-trigger.active').forEach(t => t.classList.remove('active'));
    }, 0);
    return;
  }
  if (!e.target.closest('.dropdown')) {
    document.querySelectorAll('.dropdown-menu.open').forEach(m => m.classList.remove('open'));
    document.querySelectorAll('.dropdown-trigger.active').forEach(t => t.classList.remove('active'));
  }
});

// ── Calendar page controls ────────────────────────────────────────────────────
document.getElementById('cal-prev').onclick = () => {
  calPageMonth--;
  if (calPageMonth < 0) { calPageMonth = 11; calPageYear--; }
  renderCalendarPage();
};
document.getElementById('cal-next').onclick = () => {
  calPageMonth++;
  if (calPageMonth > 11) { calPageMonth = 0; calPageYear++; }
  renderCalendarPage();
};
document.getElementById('cal-today-page').onclick = () => {
  const t = new Date();
  calPageYear = t.getFullYear();
  calPageMonth = t.getMonth();
  renderCalendarPage();
};
document.querySelectorAll('[data-calpage-view]').forEach(btn => {
  btn.onclick = () => { calPageView = btn.dataset.calpageView; renderCalendarPage(); };
});

// ── RUNTIME CONFIG ─────────────────────────────────────────────────────────────
// Pull /api/config to get runtime hostnames/URLs so nothing is hardcoded.
// Fallback to localhost defaults for local dev (python3 helm_server.py).
// The running build's version, from /api/config: logo tooltip and the link at the
// bottom of the Data menu (which points at the project on GitHub).
function showAppVersion(v) {
  if (!v || v === 'unknown') return;
  document.getElementById('helm-logo').title = `Dashboard · Helm v${v}`;
  const a = document.getElementById('helm-version-link');
  if (a) a.textContent = `Helm v${v}`;
}

async function initConfig() {
  try {
    const resp = await fetch('/api/config', { signal: AbortSignal.timeout(5000) });
    if (resp.ok) {
      const cfg = await resp.json();
      showAppVersion(cfg.app_version);
      if (cfg.searxng_url) ENGINES.searx.url = cfg.searxng_url + '/search?q=';
      if (cfg.leafwiki_url) TAB_FRAME_URLS.leafwiki = cfg.leafwiki_url;
      if (cfg.dailytxt_url) TAB_FRAME_URLS.journal = cfg.dailytxt_url;
      if (cfg.freshrss_url) TAB_FRAME_URLS.reader = cfg.freshrss_url;
      if (cfg.hister_url) { TAB_FRAME_URLS.hister = cfg.hister_url; HISTER_BASE = cfg.hister_url; }
      Object.keys(TAB_FRAMES).forEach(loadTabFrame);   // only visible tabs load
    }
  } catch (e) {
    // Config endpoint not available (e.g. running via python3 directly).
    // Fall back to localhost for SearxNG, LeafWiki, DailyTxT, and FreshRSS.
    ENGINES.searx.url = 'http://localhost:8080/search?q=';
    TAB_FRAME_URLS.leafwiki = 'https://localhost:9004';
    TAB_FRAME_URLS.journal = 'https://localhost:9005';
    TAB_FRAME_URLS.reader = 'https://localhost:9007/i/';
    Object.keys(TAB_FRAMES).forEach(loadTabFrame);
  }
}

// ── STARTUP ────────────────────────────────────────────────────────────────────
initConfig();
initSync();
renderUpcomingEvents();

// Register service worker for PWA installability and offline app-shell caching.
// Only works over http(s) — service workers are not available on file:// origins.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch((err) => {
    console.log('[Helm] Service worker registration failed:', err.message);
  });
}

// Handle bookmarklet: #bml&url=...&title=...&colId=...
// The optional colId param is added by the browser extension when the user
// has selected a specific folder — in that case we save silently without
// opening the modal (same as saveToFolder() called via executeScript).
// Runs at load AND on hashchange: when Helm is already open, the extension's
// content-script injection can't see page globals (Firefox Xray isolation), so its
// fallback just retargets this tab to #bml&... — a hash-only change that does not
// reload the page. Without the hashchange listener nothing was ever saved.
function handleBmlHash() {
  const hash = location.hash;
  if (!hash.startsWith('#bml')) return;
  const raw = hash.slice(1);
  const pairs = {};
  raw.split('&').forEach(part => {
    const eq = part.indexOf('=');
    if (eq > -1) pairs[part.slice(0, eq)] = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' '));
  });
  const url   = pairs.url   || '';
  const title = pairs.title || '';
  const colId = pairs.colId || '';
  if (!url) return;
  history.replaceState({}, '', location.pathname);

  Promise.race([syncReady, new Promise(r => setTimeout(r, 10000))]).then(() => setTimeout(() => {
    if (colId && typeof saveToFolder === 'function') {
      // Silent save directly to the chosen folder — no modal
      const saved = saveToFolder(url, title || url, colId);
      if (saved) toast('Saved to ' + (state.columns.find(c => c.id === colId)?.title || 'folder'));
      // If already exists in that folder, fall through to modal so user can see it
      else { openModal(null, colId, { url, title }); }
    } else {
      // No folder specified — open the modal pre-filled as before
      const firstCol = state.columns[0];
      openModal(null, firstCol ? firstCol.id : null, { url, title });
    }
  }, 50));
}
handleBmlHash();
window.addEventListener('hashchange', handleBmlHash);

// ── YOUTUBE FEEDS PAGE ────────────────────────────────────────────────────────
// YouTube exposes public Atom feeds per channel, no API key needed:
// https://www.youtube.com/feeds/videos.xml?channel_id=CHANNEL_ID
// We fetch via a CORS proxy (rss2json.com, free for public feeds).
// Users can add channels by URL, handle (@name), or channel ID.

// FEEDS_CACHE declared earlier now (see top-of-file early declarations)

// ── State: channels stored in state.feeds ────────────────────────────────────
// ── Tab switching ─────────────────────────────────────────────────────────────

function switchTab(tab) {
  if (!isTabVisible(tab)) tab = 'dashboard';   // hidden tabs are not routable
  currentTab = tab;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  const logo = document.getElementById('helm-logo');
  if (logo) logo.classList.toggle('logo-active', tab === 'dashboard');

  // Keep the address bar's hash in sync so the current tab survives a
  // refresh and middle-clicking a different tab from here opens the right
  // place. replaceState (not pushState) avoids piling up a back/forward
  // history entry per tab switch, matching how a tab UI should behave.
  //
  // Exception: never touch the hash while a #bml&... bookmark-save payload
  // (from the browser extension / bookmarklet) is still sitting in it and
  // hasn't been processed yet — overwriting it here would destroy the
  // pending save before its own handler further down the script ever gets
  // a chance to read it. This was a real, self-inflicted bug: the
  // extension's fallback save path always appeared to "work" (the tab
  // navigation itself succeeded) while silently never actually saving
  // anything, because this exact line was clobbering the hash first.
  if (!location.hash.startsWith('#bml')) {
    const newHash = '#' + tab;
    if (location.hash !== newHash) {
      history.replaceState(null, '', newHash);
    }
  }

  const show = (id, condition) => {
    const el = document.getElementById(id);
    if (el) el.style.display = condition ? '' : 'none';
  };

  show('dashboard-page', tab === 'dashboard');
  show('main',           tab === 'bookmarks');
  show('feeds-page',     tab === 'feeds');
  show('news-page',      tab === 'news');
  show('calendar-page',  tab === 'calendar');
  show('dhamma-page',    tab === 'dhamma');
  show('services-page',  tab === 'services');
  show('music-page',     tab === 'music');
  show('leafwiki-page',  tab === 'leafwiki');
  show('dailytxt-page',  tab === 'journal');
  show('freshrss-page',  tab === 'reader');
  show('hister-page',    tab === 'hister');
  show('logs-page',      tab === 'logs');
  show('search-wrap',    tab === 'bookmarks');
  show('topbar-actions', tab === 'dashboard' || tab === 'bookmarks');
  show('topbar-tools', tab === 'dashboard');
  show('btn-add-bm-top', tab === 'bookmarks');

  const titles = { dashboard: 'Helm', bookmarks: 'Helm — Bookmarks', feeds: 'Helm — YouTube Feeds', news: 'Helm — News', calendar: 'Helm — Calendar', dhamma: 'Helm — Teachings', services: 'Helm — Services', backups: 'Helm — Backup Pipeline', music: 'Helm — Music', logs: 'Helm — Logs', leafwiki: 'Helm — Wiki', journal: 'Helm — Journal', reader: 'Helm — Reader', hister: 'Helm — History' };
  setDocumentTitle(titles[tab] || 'Helm');

  if (tab === 'feeds')     renderFeeds();
  if (tab === 'news')      renderNews();
  if (tab === 'calendar')  renderCalendarPage();
  if (tab === 'dhamma')    renderDhamma();
  if (tab === 'dashboard') renderDashboard();
  if (tab === 'services')  { renderServicesPage(); startServicesPolling(); }
  else stopServicesPolling();
  if (tab === 'music')     { renderMusicXplorerPage(); }
  if (tab === 'logs')      {
    fetchLogs(); startLogsPolling();
    // Populate the service filter from /api/services if we haven't already
    // (e.g. Logs opened without visiting Services first).
    if (!servicesData.length) fetchServices(); else populateLogsServiceFilter();
  }
  else stopLogsPolling();
}

document.querySelectorAll('.tab-btn[data-tab]').forEach(btn => {
  // [data-tab] excludes any plain external link styled as a .tab-btn (none
  // currently, but if one's ever added it won't have data-tab) -- those
  // aren't SPA tabs, so the browser should just handle the click natively
  // rather than this reaching switchTab(undefined).
  btn.addEventListener('click', (e) => {
    // Let the browser handle middle-click, ctrl/cmd+click, and shift+click
    // natively — those are how a real link opens in a new tab or window,
    // and now that these are real <a href="#..."> links, that just works.
    // Only a plain left click gets intercepted for the normal in-place,
    // no-reload tab switch.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    switchTab(btn.dataset.tab);
  });
});

// ── Add channel ───────────────────────────────────────────────────────────────
document.getElementById('btn-add-channel').onclick = addChannel;
document.getElementById('btn-refresh-feeds').onclick = () => {
  Object.keys(FEEDS_CACHE).forEach(k => delete FEEDS_CACHE[k]);
  renderFeeds();
};
document.getElementById('feeds-sort').onchange = (e) => {
  state.settings.feedsSortMode = e.target.value;
  save(); renderFeeds();
};

document.getElementById('btn-invidious-toggle').onclick = toggleInvidious;
document.getElementById('btn-invidious-toggle').oncontextmenu = (e) => { e.preventDefault(); changeInvidiousInstance(); };
document.getElementById('btn-invidious-config').onclick = changeInvidiousInstance;
document.getElementById('btn-add-news-source').onclick = addNewsSource;
document.getElementById('btn-refresh-services').onclick = fetchServices;
document.getElementById('btn-refresh-logs').onclick = fetchLogs;
document.getElementById('musicx-yt-form').onsubmit = (e) => {
  e.preventDefault();
  addMusicxFromYoutubeLink(document.getElementById('musicx-yt-input').value);
};
document.getElementById('musicx-artist-search-form').onsubmit = (e) => {
  e.preventDefault();
  searchMusicxArtist(document.getElementById('musicx-artist-search').value);
};
document.getElementById('musicx-artist-search-clear').onclick = clearMusicxArtistSearch;
document.querySelectorAll('.music-tab-btn').forEach(btn => {
  btn.onclick = () => {
    MUSIC_ACTIVE_TAB = btn.dataset.musicSection;
    updateMusicSectionChrome();
    // Releases data is only pulled when the section is actually opened -- it's
    // the one Music section with nothing to do otherwise, and a cold
    // /api/releases can take ~80s the very first time (see helm_server.py).
    if (MUSIC_ACTIVE_TAB === 'releases') fetchReleases();
    if (MUSIC_ACTIVE_TAB === 'discover') loadDiscovery();
    if (MUSIC_ACTIVE_TAB === 'health') loadHealth();
  };
});

let SLSKD_PENDING_UPGRADE = 0;
document.getElementById('btn-slskd-search').onclick = async () => {
  SLSKD_UPGRADE_KBPS = SLSKD_PENDING_UPGRADE; SLSKD_PENDING_UPGRADE = 0;
  const q = document.getElementById('slskd-search-input').value.trim();
  if (!q) { toast('Enter a search query'); return; }
  clearTimeout(SLSKD_POLL_TIMER);
  const resultsEl = document.getElementById('slskd-results');
  resultsEl.style.display = 'none';
  resultsEl.innerHTML = '';
  delete resultsEl.dataset.searchId;
  setSlskdStatus('Searching Soulseek… this usually takes 30–90 seconds.', 'svc-loading');
  searchLibrary(q);
  try {
    const data = await slskdApi('/api/slskd/search', { method: 'POST', body: JSON.stringify({ query: q }) });
    SLSKD_SEARCH_ID = data.searchId;
    pollSlskdSearch();
  } catch (e) {
    setSlskdStatus(`Search failed: ${e.message}`, 'svc-error');
  }
};


document.getElementById('health-body').addEventListener('click', async e => {
  if (e.target.id === 'album-fix-open') return loadAlbumFixes();
  if (e.target.id === 'picard-export') return exportForPicard();
  if (e.target.id === 'mbid-resolve-all') return mbidResolveAll();
  if (e.target.classList.contains('mbid-pick')) return mbidShowCandidates(e.target);
  if (e.target.classList.contains('mbid-use')) {
    try {
      await slskdApi('/api/audio/mbid/set', { method: 'POST', body: JSON.stringify({ artist: e.target.dataset.name, mbid: e.target.dataset.mbid }) });
      loadHealth(true);
    } catch (err) { alert('Could not save: ' + err.message); }
    return;
  }
  if (e.target.id === 'date-fix-open') return loadDateFixes();
  if (e.target.id === 'nodate-export') return exportNoDate();
  if (e.target.id === 'date-fix-all') return document.querySelectorAll('.df-cb').forEach(c => c.checked = true);
  if (e.target.id === 'date-fix-apply') {
    const items = [...document.querySelectorAll('.df-cb:checked')].map(c => ({
      folder: c.dataset.folder, value: c.closest('label').querySelector('.df-val').value.trim() }))
      .filter(i => /^(19|20)\d{2}$/.test(i.value));
    if (!items.length) return alert('Nothing checked, or a year is not four digits.');
    if (!confirm(`Write the date to files in ${items.length} folder(s)? Only files with an empty date tag change.`)) return;
    try {
      const r = await slskdApi('/api/audio/library/date-fixes', { method: 'POST', body: JSON.stringify({ items }) });
      alert(`Dated ${r.written} file(s); skipped ${r.skipped}.`);
      loadHealth(true);
    } catch (err) { alert('Could not write dates: ' + err.message); }
    return;
  }
  if (e.target.id === 'album-fix-all') return document.querySelectorAll('.af-cb').forEach(c => c.checked = true);
  if (e.target.id === 'album-fix-apply') {
    const items = [...document.querySelectorAll('.af-cb:checked')].map(c => ({
      folder: c.dataset.folder, album: c.closest('label').querySelector('.af-name').value.trim() })).filter(i => i.album);
    if (!items.length) return alert('Nothing checked.');
    if (!confirm(`Write the album tag to files in ${items.length} folder(s)? Only files with an empty album tag change.`)) return;
    try {
      const r = await slskdApi('/api/audio/library/album-fixes', { method: 'POST', body: JSON.stringify({ items }) });
      alert(`Tagged ${r.written} file(s); skipped ${r.skipped}.`);
      loadHealth(true);
    } catch (err) { alert('Could not write tags: ' + err.message); }
    return;
  }
  const rd = e.target.closest('.bad-redownload');
  if (rd) {
    rd.disabled = true; rd.textContent = 'Sending…';
    try {
      await slskdApi('/api/slskd/send', { method: 'POST', body: JSON.stringify({ ...badParts(rd.dataset.file), kind: 'track' }) });
      rd.textContent = 'Queued';
    } catch (err) { rd.disabled = false; rd.textContent = 'Re-download'; alert('Could not queue: ' + err.message); }
    return;
  }
  if (e.target.id === 'dup-apply-checked') {
    const files = [...document.querySelectorAll('.dup-cb:checked')].map(c => c.value);
    if (!files.length) return alert('Nothing checked.');
    return dupTrash({ files }, `Move ${files.length} file(s) to the library trash?`);
  }
  if (e.target.id === 'dup-apply-safe')
    return dupTrash({ safe: true }, 'Move every copy marked "safe to remove" to the library trash? Kept copies are untouched.');
  const b = e.target.closest('.discover-search');
  if (!b) return;
  SLSKD_PENDING_UPGRADE = Number(b.dataset.kbps) || 0;
  MUSIC_ACTIVE_TAB = 'soulseek';
  updateMusicSectionChrome();
  document.getElementById('slskd-search-input').value = b.dataset.name;
  document.getElementById('btn-slskd-search').click();
});
document.getElementById('health-status').addEventListener('click', e => {
  if (e.target.id === 'health-refresh') loadHealth(true);
});
document.getElementById('discover-filter').addEventListener('input', renderDiscoverArtists);
document.getElementById('discover-artists').addEventListener('click', e => {
  const r = e.target.closest('.discover-artist');
  if (r) { showRelated(r.dataset.name); showMissing(r.dataset.name); }
});
document.getElementById('discover-missing').addEventListener('click', e => {
  const b = e.target.closest('.discover-search');
  if (!b) return;
  MUSIC_ACTIVE_TAB = 'soulseek';
  updateMusicSectionChrome();
  document.getElementById('slskd-search-input').value = b.dataset.name;
  document.getElementById('btn-slskd-search').click();
});
document.getElementById('discover-list').addEventListener('click', e => {
  const b = e.target.closest('.discover-search');
  if (!b) return;
  MUSIC_ACTIVE_TAB = 'soulseek';
  updateMusicSectionChrome();
  document.getElementById('slskd-search-input').value = b.dataset.name;
  document.getElementById('btn-slskd-search').click();
});

document.getElementById('slskd-search-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('btn-slskd-search').onclick();
});

['slskd-hide-busy', 'slskd-hide-locked'].forEach(id => {
  document.getElementById(id).addEventListener('change', () => {
    if (SLSKD_LAST) renderSlskdSearch(SLSKD_LAST);
  });
});

document.getElementById('slskd-results').addEventListener('click', async (e) => {
  const btn = e.target.closest('.slskd-download-btn');
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.dataset.pending = '1';
  btn.textContent = 'Starting…';
  try {
    await slskdApi('/api/slskd/download', {
      method: 'POST',
      body: JSON.stringify({ searchId: SLSKD_SEARCH_ID, index: parseInt(btn.dataset.index, 10) })
    });
    clearTimeout(SLSKD_POLL_TIMER);
    pollSlskdSearch();
  } catch (err) {
    delete btn.dataset.pending;
    btn.disabled = false;
    btn.textContent = 'Download this source';
    setSlskdStatus(`Download failed: ${err.message}`, 'svc-error');
  }
});
document.getElementById('slskd-staged').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-staged-remove]');
  if (!btn) return;
  try {
    await slskdApi('/api/slskd/staging/remove', { method: 'POST', body: JSON.stringify({ id: btn.dataset.stagedRemove }) });
    refreshSlskdStaged();
  } catch (err) {
    toast(`Could not clear: ${err.message}`);
  }
});

// Only poll while the Soulseek section is on screen.
setInterval(() => {
  const body = document.getElementById('music-soulseek-body');
  if (body && body.classList.contains('active')) refreshSlskdStaged();
}, 10000);

document.getElementById('logs-service-filter').onchange = fetchLogs;
document.getElementById('logs-search').oninput = renderLogs;
document.getElementById('logs-search-clear').onclick = () => {
  document.getElementById('logs-search').value = '';
  renderLogs();
};
['logs-level-error', 'logs-level-warning', 'logs-level-info'].forEach(id => {
  document.getElementById(id).onchange = renderLogs;
});
document.getElementById('btn-refresh-news').onclick = () => {
  Object.keys(NEWS_CACHE).forEach(k => delete NEWS_CACHE[k]);
  renderNews();
};
document.getElementById('news-sort').onchange = (e) => {
  state.settings.newsSortMode = e.target.value;
  save(); renderNews();
};

document.getElementById('btn-dhamma-shuffle').onclick = () => {
  if (!DHAMMA_DATA) return;
  const pool = dhammaChapterFilter
    ? DHAMMA_DATA.verses.filter(v => v.chapter === dhammaChapterFilter)
    : DHAMMA_DATA.verses;
  dhammaOverrideVerse = pool[Math.floor(Math.random() * pool.length)].n;
  renderDhammaQuote();
};
document.getElementById('btn-dhamma-today').onclick = () => {
  dhammaOverrideVerse = null;
  renderDhammaQuote();
};
document.getElementById('dhamma-chapter-select').onchange = (e) => {
  dhammaChapterFilter = e.target.value;
  renderDhammaList();
};

document.getElementById('btn-refresh-all').onclick = async () => {
  const btn = document.getElementById('btn-refresh-all');
  btn.disabled = true;
  btn.textContent = '↺ Refreshing…';

  Object.keys(FEEDS_CACHE).forEach(k => delete FEEDS_CACHE[k]);
  Object.keys(NEWS_CACHE).forEach(k => delete NEWS_CACHE[k]);

  // Re-render whichever tab is currently visible so the user sees it update right away
  if (currentTab === 'feeds') renderFeeds();
  else if (currentTab === 'news') renderNews();
  else render(); // bookmarks tab — favicons re-fetch naturally via <img> tags

  // Pre-warm the other two tabs' data in the background so switching to them is instant
  const warmups = [];
  if (currentTab !== 'feeds' && state.feeds?.length) {
    warmups.push(...state.feeds.map(ch => loadChannelFeed(ch)));
  }
  if (currentTab !== 'news' && state.newsSources?.length) {
    warmups.push(...state.newsSources.map(src => loadNewsSource(src)));
  }
  await Promise.allSettled(warmups);

  btn.disabled = false;
  btn.textContent = '↺ Refresh All';
  toast('Refreshed everything');
};
document.querySelectorAll('.news-view-btn').forEach(btn => {
  btn.onclick = () => { newsViewMode = btn.dataset.view; renderNews(); };
});

// ── Render feeds page ─────────────────────────────────────────────────────────
// ── Drag-to-reorder channels (manual mode only) ────────────────────────────────
window.removeChannel = function(id) {
  state.feeds = state.feeds.filter(f => f.id !== id);
  save(); renderFeeds();
};

// ── Load a channel's feed ─────────────────────────────────────────────────────
// CORS proxies tried in order — corsproxy.io is most reliable for XML feeds
// Local backend (marks_server.py) — checked once per session. When running,
// it's strongly preferred over public CORS proxies: faster, no rate limits,
// doesn't depend on a third party staying online. Falls back automatically
// if the local server isn't running (e.g. opened as file:// or server not started).

// CORS_PROXIES declared earlier now (see top-of-file early declarations)

// ── INVIDIOUS SUPPORT ─────────────────────────────────────────────────────────
// VIDEO_CAROUSEL_IDX declared earlier now (see top-of-file early declarations)

window.vcNav = function(channelId, dir) {
  const cache = FEEDS_CACHE[channelId];
  if (!cache) return;
  const max = Math.min(cache.items.length, 5) - 1;
  VIDEO_CAROUSEL_IDX[channelId] = Math.max(0, Math.min(max, (VIDEO_CAROUSEL_IDX[channelId] || 0) + dir));
  renderVideoList({ id: channelId }, cache);
};

window.expandChannel  = id => { const c = FEEDS_CACHE[id]; if (c) renderVideoList({id}, c); };
window.collapseChannel = id => { const c = FEEDS_CACHE[id]; if (c) renderVideoList({id}, c); };

// ════════════════════════════════════════════════════════════════════════════
// ── NEWS FEEDS PAGE ──────────────────────────────────────────────────────────
// Generic RSS 2.0 / Atom parser, source auto-detection, per-source cards,
// and a combined chronological timeline view.
// ════════════════════════════════════════════════════════════════════════════

// NEWS_CACHE, NEWS_EXPANDED, NEWS_PAGE_SIZE declared earlier now (see top-of-file early declarations)

// ── Generic feed parser — handles both RSS 2.0 and Atom ────────────────────────
// ── IN-APP ARTICLE READER ────────────────────────────────────────────────────
// Fetches an article's HTML (via the local backend proxy, since this needs
// CORS bypass the same as feeds) and extracts readable content using a
// basic heuristic readability algorithm: scores candidate containers by
// paragraph density and text length, picks the best one, strips scripts/
// nav/ads/etc. Not as sophisticated as Mozilla's Readability.js, but
// dependency-free and good enough for most blog/news article layouts.

// ── Resolve a site URL to its feed URL ──────────────────────────────────────────
// ── Add a news source ─────────────────────────────────────────────────────────
window.removeNewsSource = function(id) {
  state.newsSources = state.newsSources.filter(s => s.id !== id);
  delete NEWS_CACHE[id];
  save(); renderNews();
};

// ── Sorting ───────────────────────────────────────────────────────────────────

// ════════════════════════════════════════════════════════════════════════════
// ── TERMINAL THEME ───────────────────────────────────────────────────════════
// Applies body.theme-terminal + a color variant class based on
// state.settings, and manages the dismissible login banner (uptime/load
// average/MOTD), shown once per browser session — sessionStorage, not
// localStorage, since it should reappear on the next fresh session rather
// than staying dismissed forever.
// ════════════════════════════════════════════════════════════════════════════

// TERMINAL_MOTD_LINES declared earlier now (see top-of-file early declarations)

document.getElementById('btn-theme-default').onclick = () => setTheme('default');
document.getElementById('btn-theme-terminal').onclick = () => setTheme('terminal');
document.getElementById('btn-theme-color-green').onclick = () => setTerminalColor('green');
document.getElementById('btn-theme-color-amber').onclick = () => setTerminalColor('amber');
document.getElementById('btn-theme-color-white').onclick = () => setTerminalColor('white');
document.getElementById('terminal-banner-dismiss').onclick = dismissTerminalBanner;

// ════════════════════════════════════════════════════════════════════════════
// ── LOGS PAGE ─────────────────────────────────────════════════════════════════
// Combined, leveled, filterable view across all monitored services' logs.
// Polls every 15 seconds while the tab is active. Client-side text filter and
// level checkboxes narrow an already-fetched batch without re-fetching.
// ════════════════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════════════════
// ── SERVICES MONITORING PAGE ─────────────────────────────────────════════════
// Polls /api/services every 2 minutes while the tab is active.
// Shows status, uptime/next-run, controls (start/stop/restart), and logs.
// ════════════════════════════════════════════════════════════════════════════



// ── UNREAD MAIL INDICATOR ────────────────────────────────────────────────────
// Mail is delivered by postfix on hyperion and read there in mutt; this only
// signals that something arrived. Three surfaces, all driven from one count:
//   1. #helm-logo turns red and grows a count pill
//   2. document.title gets a (N) prefix, so it shows in the tab strip
//   3. the favicon is swapped for a red variant, so it shows on the pinned tab
//
// Polls on the same 30s cadence as the backups tab, and runs regardless of
// which tab is open — that is the entire point, since the indicator is only
// useful when you are somewhere else.

// mailPollTimer / mailUnreadCount / MAIL_TITLE_BASE are declared up in the
// early-globals block near the other poll state — switchTab(initialTab) runs
// before this point and reaches setDocumentTitle(). See the comment there.

// ── RELEASES (Music tab) ───────────────────────────────────────────────────
// MUSIC_SECTION_BODY_IDS moved up to the early declarations block (TDZ —
// switchTab() can reach updateMusicSectionChrome() this early via the
// startup hash check when #music is the current URL, same as the MUSICX_*
// state above).

// ── MUSICXPLORER PAGE ────────────────────────────────────────────────────────
// A browser for tracks favorited off the SomaFM widget's now-playing card
// (state.musicXplorer, shared across profiles like News/widgets —
// see the CLAUDE.md profiles section). Selecting one embeds a YouTube video
// (found via the same yt-dlp-backed /api/audio/search the Audio Grabber's own
// search-to-pick flow uses — no separate video API needed) and shows an
// "explorer" panel for that track's artist: official site / YouTube channel /
// Wikipedia page (from MusicBrainz + Wikidata) and related artists (from
// ListenBrainz's free similar-artists API) — all proxied through
// helm_server.py (GET /api/musicxplorer/bandinfo) in one request. This used
// to be two direct-from-browser calls (MusicBrainz/Wikidata straight from
// the page, Last.fm proxied for its API key), but MusicBrainz now blocks
// browser-origin requests that can't set a descriptive User-Agent (a header
// the browser itself owns), and Last.fm deprecated free access to
// artist.getsimilar (returns a Pro-required error now). Routing everything
// through the backend fixes both: helm_server.py sends a proper UA to
// MusicBrainz, and ListenBrainz's labs API is free/keyless and reuses the
// MBID the links lookup already resolved. Clicking a related artist drills
// the explorer into that artist's own links/related-artists without
// disturbing the favorited track's own video — MUSICX_EXPLORE_ARTIST tracks
// that drill state.

// ── Favorites: Soulseek status, overview, lyrics ─────────────────────────────

window.addEventListener('message', (e) => {
  if (e.origin !== 'https://www.youtube.com') return;
  let d = e.data;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (err) { return; } }
  if (!d) return;
  for (const p of MUSICX_PROBES) { if (p.frame.contentWindow === e.source) { p.onEvent(d); return; } }
  if (d.event === 'onError' && MUSICX_BLOCKED_CODES.includes(d.info)) {
    const vis = document.querySelector('.musicx-video-wrap iframe');
    if (vis && vis.contentWindow === e.source) musicxVideoBlocked(vis);
    return;
  }
  const t = d.info && d.info.currentTime;
  if (typeof t !== 'number') return;
  MUSICX_TIME_SEEN = true;
  musicxFollow(t);
});

// ── Videos the owner has blocked from embedding ──────────────────────────────
document.getElementById('musicx-overview-btn').onclick = () => {
  MUSICX_VIEW = 'overview';
  MUSICX_SEARCH_ARTIST = null;
  MUSICX_EXPLORE_ARTIST = null;
  renderMusicXplorerPage();
};

// Keep the badges current while the Favorites section is on screen.
setInterval(() => {
  if (currentTab === 'music' && MUSIC_ACTIVE_TAB === 'favorites') loadMusicxStatus();
}, 15000);

// ── Render ────────────────────────────────────────────────────────────────────
window.expandNewsSource   = id => { NEWS_EXPANDED[id] = true;  const c = NEWS_CACHE[id]; if (c) renderNewsItemList({id}, c); };
window.collapseNewsSource = id => { NEWS_EXPANDED[id] = false; const c = NEWS_CACHE[id]; if (c) renderNewsItemList({id}, c); };

// ── Combined timeline view ───────────────────────────────────────────────────
// ── Drag-to-reorder news sources (manual mode only) ──────────────────────────

