// ── API access token ───────────────────────────────────────────────────────
// helm_server.py gates every /api/* route (except /api/health) on a shared
// bearer token when helm_token.txt is present on the server. Rather than
// touching all ~30 fetch('/api/…') call sites, wrap fetch once, here, before
// any of them can run, and attach the token to same-origin /api/ requests.
// The token is per-device (localStorage, never synced). It is entered once via
// Data ▸ Access Token, or bootstrapped from a one-time ?token=… URL param that
// this code strips from the address bar immediately.
let HELM_TOKEN = '';
try { HELM_TOKEN = localStorage.getItem('helm_token') || ''; } catch (e) {}
(function bootstrapHelmToken() {
  try {
    const u = new URL(location.href);
    const t = u.searchParams.get('token');
    if (t) {
      HELM_TOKEN = t.trim();
      try { localStorage.setItem('helm_token', HELM_TOKEN); } catch (e) {}
      u.searchParams.delete('token');
      history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
    }
  } catch (e) {}
})();
(function wrapFetchWithToken() {
  const rawFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      if (typeof input === 'string') {
        const p = input.startsWith(location.origin)
          ? input.slice(location.origin.length) : input;
        if (p.startsWith('/api/') && !p.startsWith('/api/health') && HELM_TOKEN) {
          init = init ? Object.assign({}, init) : {};
          const h = new Headers(init.headers || {});
          if (!h.has('Authorization')) h.set('Authorization', 'Bearer ' + HELM_TOKEN);
          init.headers = h;
        }
      }
    } catch (e) {}
    return rawFetch(input, init);
  };
})();

const TAGS = [
  { id: 'work',   label: 'Work',    bg: 'rgba(88,166,255,0.15)',  color: '#58A6FF' },
  { id: 'dev',    label: 'Dev',     bg: 'rgba(63,185,80,0.15)',   color: '#3FB950' },
  { id: 'read',   label: 'Reading', bg: 'rgba(227,179,65,0.15)',  color: '#E3B341' },
  { id: 'media',  label: 'Media',   bg: 'rgba(188,113,255,0.15)', color: '#BC71FF' },
  { id: 'tools',  label: 'Tools',   bg: 'rgba(255,123,114,0.15)', color: '#FF7B72' },
  { id: 'ref',    label: 'Ref',     bg: 'rgba(139,148,158,0.15)', color: '#8B949E' },
];

const COL_COLORS = ['#58A6FF','#3FB950','#E3B341','#BC71FF','#FF7B72','#39D353','#FFA657'];

let state = { columns: [], bookmarks: [], widgets: [], collapsedCols: [], settings: {} };
let editingBm = null;
let activeColId = null;
let dragBm = null;
let searchQ = '';
const expandedCols = new Set(); // columns showing all bookmarks
const PAGE_SIZE = 25;

const LS_KEY = 'marks_v1';
let SYNC_VERSION = 0;      // version number of the last state we know the server holds
let syncDebounceTimer = null;
let syncPollTimer = null;
let syncPushPending = false; // true while a push is queued or in flight
let LOCAL_BACKEND_AVAILABLE = null; // null = unchecked, true/false once confirmed
let BACKEND_CHECK_PROMISE = null; // in-flight de-dupe for concurrent checkLocalBackend() callers
let currentTab = 'dashboard';       // active tab — declared here to avoid TDZ errors

// ── TAB VISIBILITY ────────────────────────────────────────────────────────────
// Tabs can be switched off from the dashboard's "Tabs" menu, like widgets are
// added and removed. The hidden list is state.settings.hiddenTabs (synced
// across devices). Hiding only removes the button and makes the router treat the
// tab as unavailable; the tab's data stays in state, backups and sync.
// Declared up here, not next to the functions below, because load() (which calls
// applyTabVisibility()) and switchTab(initialTab) both run before file order
// would reach them.
const ALWAYS_VISIBLE_TABS = ['dashboard', 'services'];
// What a brand-new install starts without. Existing installs have no hiddenTabs
// key and keep every tab; this is applied only when seedDefaults() builds a fresh
// state.
const DEFAULT_HIDDEN_TABS = ['music', 'leafwiki', 'journal', 'reader', 'hister', 'logs'];
// Tabs that embed another app: tab id -> iframe id. The iframe is only given its
// src once its tab is visible, so a hidden tab costs nothing at page load.
const TAB_FRAMES = { leafwiki: 'leafwiki-frame', journal: 'dailytxt-frame', reader: 'freshrss-frame', hister: 'hister-frame' };
const TAB_FRAME_URLS = {};   // tab id -> src; filled in by initConfig()
let calPageView = 'month';
let calPageYear = new Date().getFullYear();
let calPageMonth = new Date().getMonth();
let newsViewMode = 'cards';
let servicesData = [];
let servicesPollTimer = null;
const SERVICES_POLL_MS = 2 * 60 * 1000;
let logsData = [];
let logsPollTimer = null;
const LOGS_POLL_MS = 15 * 1000;
let DHAMMA_DATA = null;        // loaded once from dhammapada.json by loadDhammaData()
let DHAMMA_LOAD_PROMISE = null;
let dhammaChapterFilter = '';  // '' = all chapters; else exact chapter string
let dhammaOverrideVerse = null; // set by Shuffle/Quote-of-Day buttons; null = derive from date

// Unread-mail indicator state. Declared HERE, with the other early globals,
// because switchTab() calls setDocumentTitle() and switchTab(initialTab) runs
// at line ~8992 — long before the mail-indicator block further down this file.
// Leaving these `let`s down there put setDocumentTitle() into the temporal dead
// zone at startup: the ReferenceError thrown from switchTab aborted the rest of
// the script and every tab rendered blank. Same hazard as renderMusicXplorerPage
// above, which is hoisted here for the same reason.
//
// setDocumentTitle() itself is a hoisted function declaration, so it is safe to
// call early; only these bindings had to move.
let mailPollTimer = null;
let mailUnreadCount = 0;
let MAIL_TITLE_BASE = 'Helm';
// Declared here (not near renderMusicXplorerPage() itself, further down the
// file) for the same TDZ reason as currentTab/calPageView/newsViewMode above —
// switchTab() can run renderMusicXplorerPage() early via the startup hash
// check (e.g. a bookmarked #musicxplorer URL).
let MUSICX_VIEW = 'overview';     // 'overview' (stats + thumbnail wall) or 'detail' (one favorite)
let MUSICX_STAGING = null;        // last /api/slskd/staging entries, for the status badges
let MUSICX_STAGING_TS = 0;
let MUSICX_TIME_SEEN = false;     // true once the YouTube embed has reported a playback time
const MUSICX_LYRICS = {};         // favorite id -> { synced: [{t,text}], plain, found }
const MUSICX_PROBES = new Set();  // hidden embed-check iframes waiting on a player message
const MUSICX_REPAIRING = new Set();     // favorite ids being re-sourced right now
const MUSICX_REPAIR_FAILED = new Set(); // "id:videoId" that no alternative was found for (this session)
const MUSICX_NOTES = {};          // favorite id -> note shown under the video (failures)
let MUSICX_CHECKING = false;      // "Check videos" is running
let MUSICX_CHECK_TEXT = '';
let MUSICX_SELECTED_ID = null;    // id of the favorited track shown in the detail pane; null = newest
let MUSICX_EXPLORE_ARTIST = null; // non-null while drilled into a related artist's own explorer panel
let MUSICX_SEARCH_ARTIST = null;  // non-null while showing the free-text artist search's explorer instead of a favorited track
const MUSICX_BAND_INFO_CACHE = {};  // artist name → {homepage, youtube, wiki, similar}, from the backend
let MUSICX_EXPLORE_REQ = 0;         // bumped on every explorer render; guards a slow band-info/similar
                                     // fetch from overwriting a newer selection/drill's DOM
// Music page's sidebar tabs (Download / Downloads / Files / Favorites) —
// same TDZ reason as the MUSICX_* state above.
let MUSIC_ACTIVE_TAB = 'favorites'; // which page-level tab is currently shown
// Maps each page-level tab's key to the id of the div its content lives in.
// favorites points at the wrapping
// #music-favorites-panel (the list+detail split), not at #musicx-list
// directly — that wrapper is never itself overwritten by innerHTML (only
// its #musicx-list/#musicx-detail-panel children are, by
// renderMusicXplorerPage()), so toggling visibility on it is equally safe.
// Moved up from next to updateMusicSectionChrome() further down the file
// (TDZ — switchTab() can run renderMusicXplorerPage() → this early via the
// startup hash check when #music is the current URL, and referencing a
// later const there threw "Cannot access before initialization", which
// aborted the rest of this top-level script — silently breaking every
// .onclick wiring after that point, page-wide, not just on the Music tab).
const MUSIC_SECTION_BODY_IDS = { releases: 'music-releases-body', discover: 'music-discover-body', soulseek: 'music-soulseek-body', health: 'music-health-body', favorites: 'music-favorites-panel' };
// Moved up from later in the file — applyTheme() now runs immediately after
// load() at startup, and if the saved theme is already 'terminal' from a
// previous session, it synchronously reaches loadTerminalBanner(), which
// references this before any await. Same TDZ trap as FEEDS_CACHE earlier.
const TERMINAL_MOTD_LINES = [
  "Remember: there is no place like 127.0.0.1",
  "A watched pot never boils, but a watched log always scrolls.",
  "Uptime is a virtue. So is a good backup.",
  "May your builds be green and your disks never full.",
  "The best time to check for updates was yesterday. The second best time is now.",
  "Home is where you self-host it.",
];

// Moved up from later in the file — switchTab() can now run this early
// (via the startup hash check, for a tab opened via middle-click) and
// calls renderFeeds()/renderNews(), which touch all five of these. They
// used to be safe declared later, back when Feeds/News were only ever
// rendered in response to a later user click, by which point the whole
// script had already finished its first pass.
const FEEDS_CACHE = {};     // channelId → { items, title, avatar, ts }
const VIDEO_CAROUSEL_IDX = {};
const CORS_PROXIES = [
  url => `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
  url => `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`,
  url => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
  url => `https://thingproxy.freeboard.io/fetch/${url}`,
];
const NEWS_CACHE = {};      // sourceId → { items, title, link, ts }
const NEWS_EXPANDED = {};   // sourceId → bool
const NEWS_PAGE_SIZE = 3;

// ── PROFILES (Personal / Work) ──────────────────────────────────────────────
// Declared up here, not next to switchProfile() further down, so load() (which
// calls ensureProfiles()/hydrateActiveProfile() before file-order execution
// reaches switchProfile) can see them. Per-profile data (the bookmark board +
// YouTube feed list) lives in state.profilePersonal / state.profileWork as
// independently-merged top-level keys; state.columns/bookmarks/collapsedCols/
// feeds stay the live working copy every render/edit site touches, swapped in
// and out by hydrate/write-back on profile switch and after every sync swap.
// The two profiles differ *only* in that per-profile data — every tab and all
// other content stays identical between them.
// The *selected* profile is per-device (localStorage 'helm_active_profile'),
// never synced — a laptop can be on Work while a phone stays on Personal.
let   ACTIVE_PROFILE      = 'personal';                 // per-device; real value set in load()
const PROFILE_STATE_KEYS  = { personal: 'profilePersonal', work: 'profileWork' };
const PROFILE_LIVE_KEYS   = ['columns', 'bookmarks', 'collapsedCols', 'feeds'];

// ── PROFILE HELPERS ─────────────────────────────────────────────────────────

// Idempotent. Creates/normalises the two profile sub-objects. The first call
// on a pre-profiles install is the migration: whatever's in the live keys
// today becomes Personal; Work starts with one empty "Work" column (non-empty
// on purpose so load()'s "no columns → seedDefaults()" path can never fire
// against a freshly-switched empty Work profile and clobber state).
function ensureProfiles() {
  if (!state.profilePersonal) {
    state.profilePersonal = {};
    PROFILE_LIVE_KEYS.forEach(k => { state.profilePersonal[k] = state[k] || []; });
  }
  if (!state.profileWork) {
    state.profileWork = {
      columns: [{ id: uid(), title: 'Work', color: COL_COLORS[0] }],
      bookmarks: [], collapsedCols: [], feeds: [],
    };
  }
  [state.profilePersonal, state.profileWork].forEach(p => {
    PROFILE_LIVE_KEYS.forEach(k => { if (!p[k]) p[k] = []; });
  });
}

// Copy the active profile's sub-object into the live keys (deep clone — edit
// sites reassign these arrays, so a shared reference would be severed anyway).
function hydrateActiveProfile() {
  const pk = PROFILE_STATE_KEYS[ACTIVE_PROFILE] || 'profilePersonal';
  if (!state[pk]) ensureProfiles();
  PROFILE_LIVE_KEYS.forEach(k => {
    state[k] = JSON.parse(JSON.stringify(state[pk][k] || []));
  });
}

// Flush the live keys back into the active profile's sub-object.
function writeBackActiveProfile() {
  const pk = PROFILE_STATE_KEYS[ACTIVE_PROFILE] || 'profilePersonal';
  if (!state[pk]) state[pk] = {};
  PROFILE_LIVE_KEYS.forEach(k => { state[pk][k] = state[k] || []; });
}

// Shared routine for every site that reassigns `state` wholesale from the wire
// or a file: re-establish the profile → live-keys link, then re-render (see
// df4b55d for why the render trio is mandatory after a state swap).
function afterStateSwap() {
  ensureProfiles();
  applyTabVisibility();
  hydrateActiveProfile();
  render();
  renderDashboard();
  renderUpcomingEvents();
  if (currentTab === 'feeds') renderFeeds();
  // Keep the on-disk copy in step with the profile keys ensureProfiles() may
  // have just added in memory (the caller persisted the raw server blob, which
  // predates them). Purely local — no sync push.
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch(e) {}
}

// Warm-tint the topbar under the Work profile (CSS: body.profile-work #topbar).
// The active profile is per-device and only changes via switchProfile(), so
// this only needs calling there and once at startup — not after a state swap.
function applyProfileClass() {
  document.body.classList.toggle('profile-work', ACTIVE_PROFILE === 'work');
}

// User-facing profile switch (from the topbar <select>). No page reload.
function switchProfile(name) {
  if (name !== 'personal' && name !== 'work') return;
  if (name === ACTIVE_PROFILE) return;
  writeBackActiveProfile();                 // flush the profile we're leaving
  ACTIVE_PROFILE = name;
  applyProfileClass();
  try { localStorage.setItem('helm_active_profile', name); } catch(e) {}
  ensureProfiles();
  hydrateActiveProfile();
  save();                                   // persist (write-back inside is a no-op now) + sync push
  render();
  renderDashboard();
  renderUpcomingEvents();
  if (currentTab === 'feeds') renderFeeds();
  const sel = document.getElementById('profile-switcher');
  if (sel) sel.value = name;
  toast('Switched to ' + (name === 'work' ? 'Work' : 'Personal') + ' profile');
}

function save() {
  writeBackActiveProfile();
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch(e) {}
  scheduleSyncPush();
}
