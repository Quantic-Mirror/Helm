function openSortModal() {
  const list = document.getElementById('sort-folder-list');
  list.innerHTML = state.columns.map(col => {
    const count = state.bookmarks.filter(b => b.colId === col.id).length;
    return `<div class="sort-folder-item" data-sort-col="${col.id}">
      <span style="width:8px;height:8px;border-radius:50%;background:${escHtml(col.color)};flex-shrink:0;display:inline-block"></span>
      <span style="flex:1">${escHtml(col.title)}</span>
      <span style="color:var(--text-dim);font-size:11px">${count}</span>
    </div>`;
  }).join('');
  list.querySelectorAll('[data-sort-col]').forEach(item => {
    item.onclick = () => {
      const colId = item.dataset.sortCol;
      const bms = state.bookmarks.filter(b => b.colId === colId);
      bms.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      bms.forEach((bm, i) => bm.order = i);
      save(); render();
      document.getElementById('sort-modal').classList.remove('open');
      toast('Folder sorted A→Z');
    };
  });
  document.getElementById('sort-modal').classList.add('open');
}

function openBookmarkletModal() {
  const marksUrl = location.href.split('?')[0].split('#')[0];
  const isFileUrl = marksUrl.startsWith('file://');

  const bml = `javascript:(function(){` +
    `var u=encodeURIComponent(location.href);` +
    `var t=encodeURIComponent(document.title);` +
    `location.href='${marksUrl}#bml&url='+u+'&title='+t;` +
  `})();`;

  document.getElementById('bml-link').href = bml;
  document.getElementById('bml-code').value = bml;

  // Warn clearly if running from file:// — browsers block JS navigation
  // from https/http pages TO file:// URLs as a security restriction.
  // No code fix is possible; Helm must be served over http:// for the
  // bookmarklet to work (e.g. `python3 -m http.server` in its folder).
  const warningEl = document.getElementById('bml-file-warning');
  if (warningEl) warningEl.style.display = isFileUrl ? 'block' : 'none';

  document.getElementById('bml-modal').classList.add('open');
}

const SEARXNG_URL = 'http://100.77.126.57:8081/';

function openSearxng() {
  const overlay = document.getElementById('searxng-overlay');
  const input = document.getElementById('searxng-input');
  input.value = '';
  overlay.style.display = 'flex';
  input.focus();
}

function closeSearxng() {
  document.getElementById('searxng-overlay').style.display = 'none';
}

let HISTER_BASE = '';   // set from /api/config in initConfig()

let histerTimer = null, histerSeq = 0;

function openHister() {
  const input = document.getElementById('hister-input');
  input.value = '';
  document.getElementById('hister-results').innerHTML = '';
  document.getElementById('hister-overlay').style.display = 'flex';
  input.focus();
}

function closeHister() {
  document.getElementById('hister-overlay').style.display = 'none';
}

function histerFullResults(q) {
  if (HISTER_BASE) window.open(HISTER_BASE.replace(/\/$/, '') + '/?q=' + encodeURIComponent(q), '_blank', 'noopener');
}

async function histerQuick(q) {
  const box = document.getElementById('hister-results');
  const seq = ++histerSeq;
  if (!q) { box.innerHTML = ''; return; }
  let d;
  try { d = await (await fetch('/api/hister/search?q=' + encodeURIComponent(q))).json(); }
  catch (e) { d = { available: false, error: String(e), results: [] }; }
  if (seq !== histerSeq) return;   // a newer keystroke superseded this
  const note = t => '<div style="padding:8px 4px;color:var(--text-muted)">' + escHtml(t) + '</div>';
  if (!d.available) { box.innerHTML = note('Hister unavailable: ' + (d.error || '')); return; }
  if (!d.results.length) { box.innerHTML = note('No matches. Enter opens full search.'); return; }
  box.innerHTML = d.results.map(r =>
    '<a href="' + escHtml(r.url) + '" target="_blank" rel="noopener" style="display:block;padding:8px 4px;text-decoration:none;color:var(--text);border-radius:6px">' +
    '<div style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escHtml(r.title) + '</div>' +
    '<div style="font-size:12px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escHtml(r.domain || r.url) + '</div></a>'
  ).join('') + (d.total > d.results.length ? note(d.total + ' matches total. Enter for all.') : '');
}

// If a new tab/window was opened via middle-click (or the page was just
// bookmarked/refreshed) with a specific tab's hash in the URL, honor it
// instead of always landing on Dashboard — but only if it's a real,
// known tab, so a stray or malformed hash doesn't switch to nothing.
function hiddenTabs() {
  const l = state.settings && state.settings.hiddenTabs;
  return Array.isArray(l) ? l : [];
}

function isTabVisible(tab) {
  return ALWAYS_VISIBLE_TABS.includes(tab) || !hiddenTabs().includes(tab);
}

function loadTabFrame(tab) {
  const id = TAB_FRAMES[tab], url = TAB_FRAME_URLS[tab];
  const f = id && document.getElementById(id);
  if (f && url && isTabVisible(tab) && !f.getAttribute('src')) f.src = url;
}

function applyTabVisibility() {
  document.querySelectorAll('#tab-nav .tab-btn[data-tab]').forEach(b => {
    const tab = b.dataset.tab;
    b.style.display = isTabVisible(tab) ? '' : 'none';
    loadTabFrame(tab);
  });
  // The tab you are on was just hidden (here, or from another device).
  if (!isTabVisible(currentTab)) switchTab('dashboard');
  renderTabMenu();
}

function setTabHidden(tab, hidden) {
  if (ALWAYS_VISIBLE_TABS.includes(tab)) return;
  if (!state.settings) state.settings = {};
  const set = new Set(hiddenTabs());
  if (hidden) set.add(tab); else set.delete(tab);
  state.settings.hiddenTabs = [...set];
  save();
  applyTabVisibility();
}

function renderTabMenu() {
  const menu = document.getElementById('tab-menu');
  if (!menu) return;
  const rows = Array.from(document.querySelectorAll('#tab-nav .tab-btn[data-tab]'))
    .filter(b => !ALWAYS_VISIBLE_TABS.includes(b.dataset.tab));
  // .tab-toggle-row (not .dropdown-item) so a click does not close the menu.
  menu.innerHTML = rows.map(b =>
    `<label class="tab-toggle-row"><input type="checkbox" data-tab-toggle="${escHtml(b.dataset.tab)}"` +
    `${isTabVisible(b.dataset.tab) ? ' checked' : ''}> <span>${escHtml(b.textContent.trim())}</span></label>`
  ).join('') +
    '<div class="dropdown-divider"></div>' +
    '<div class="tab-menu-hint">Hiding a tab keeps its data.</div>' +
    '<button class="dropdown-item" id="btn-tabs-all">Show all tabs</button>';
}

// The list is read from the nav, so a tab added there is routable with no second
// list to keep in step.
const VALID_TABS = ['dashboard', ...Array.from(document.querySelectorAll('#tab-nav .tab-btn[data-tab]'), b => b.dataset.tab)];

// Audio Grabber (#audio) and musicXplorer (#musicxplorer) merged into one
// Music tab — redirect anyone with an old bookmarked/shared hash instead of
// falling through to Dashboard.
const LEGACY_TAB_HASH = { audio: 'music', musicxplorer: 'music' };

const _hashTab = LEGACY_TAB_HASH[location.hash.slice(1)] || location.hash.slice(1);

const initialTab = (VALID_TABS.includes(_hashTab) && isTabVisible(_hashTab)) ? _hashTab : 'dashboard';

const _profSel = document.getElementById('profile-switcher');
