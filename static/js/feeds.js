function ensureFeeds() {
  if (!state.feeds) state.feeds = [];
  if (!state.newsSources) state.newsSources = [];
}

async function resolveChannelId(input) {
  input = input.trim();
  // Already a bare channel ID
  if (/^UC[\w-]{22}$/.test(input)) return input;
  // Feed URL with channel_id param
  const fidMatch = input.match(/channel_id=(UC[\w-]{22})/);
  if (fidMatch) return fidMatch[1];
  // youtube.com/channel/UCxxxxx URL
  const chanMatch = input.match(/youtube\.com\/channel\/(UC[\w-]{22})/);
  if (chanMatch) return chanMatch[1];

  // @handle or youtube.com/@handle — use YouTube's oEmbed API.
  // oEmbed is CORS-enabled and returns video/channel metadata without a proxy.
  // We fetch a known video from the channel page to extract the channel ID.
  let handle = input.replace(/.*youtube\.com\//,'').replace(/^@/,'').split(/[/?]/)[0];
  if (handle) {
    try {
      // oEmbed on the channel URL returns JSON with author info but not channel ID.
      // Instead, fetch the channel's RSS feed via corsproxy.io (reliable for XML).
      // Try the /user/ legacy feed first, then @handle via proxy.
      const userFeed = `https://www.youtube.com/feeds/videos.xml?user=${handle}`;
      const xml = await fetchViaProxy(userFeed);
      const m = xml.match(/channel_id=(UC[\w-]{22})/)
             || xml.match(/<yt:channelId>(UC[\w-]{22})<\/yt:channelId>/)
             || xml.match(/\/(UC[\w-]{22})\//);
      if (m) return m[1];
    } catch {}
  }
  return null;
}

async function addChannel() {
  const input = prompt(
    'Paste a YouTube channel ID (most reliable):\n' +
    'Find it: channel page → About → Share → Copy channel ID\n\n' +
    'Or try a @handle or channel URL — may need a moment to resolve:\n\n' +
    'Examples:\n' +
    '  UCBcRF18a7Qf58cCRy5xuWwQ   ← channel ID (best)\n' +
    '  @mkbhd                      ← handle\n' +
    '  https://youtube.com/@mkbhd  ← URL'
  );
  if (!input) return;
  ensureFeeds();
  const status = document.getElementById('feeds-status');
  status.textContent = 'Resolving channel…';

  let channelId = await resolveChannelId(input);

  if (!channelId) {
    status.textContent = '';
    // Resolution failed — ask for the ID directly
    const fallback = prompt('Could not resolve that automatically.\n\nPlease paste the channel ID directly (starts with UC, ~24 chars).\nFind it: YouTube channel → About → Share → Copy channel ID.');
    if (!fallback) return;
    channelId = fallback.trim();
  }

  if (!/^UC[\w-]{20,}$/.test(channelId)) {
    alert(channelId + ' doesn\'t look like a valid channel ID. It should start with UC and be ~24 characters.');
    return;
  }

  if (state.feeds.find(f => f.id === channelId)) {
    toast('Channel already added'); status.textContent = ''; return;
  }

  state.feeds.push({ id: channelId, addedAt: Date.now() });
  save();
  status.textContent = '';
  renderFeeds();
}

function getSortedFeeds() {
  const mode = state.settings.feedsSortMode || 'manual';
  const feeds = [...state.feeds];
  if (mode === 'alpha') {
    feeds.sort((a, b) => {
      const nameA = FEEDS_CACHE[a.id]?.title || a.id;
      const nameB = FEEDS_CACHE[b.id]?.title || b.id;
      return nameA.localeCompare(nameB);
    });
  } else if (mode === 'recent') {
    feeds.sort((a, b) => {
      const latestA = FEEDS_CACHE[a.id]?.items?.[0]?.pubDate || '';
      const latestB = FEEDS_CACHE[b.id]?.items?.[0]?.pubDate || '';
      return new Date(latestB) - new Date(latestA);
    });
  }
  // manual = keep state.feeds array order as-is
  return feeds;
}

function renderFeeds() {
  ensureFeeds();
  const grid = document.getElementById('feeds-grid');
  grid.innerHTML = '';

  // Sync the sort dropdown to the saved preference
  const sortSel = document.getElementById('feeds-sort');
  if (sortSel) sortSel.value = state.settings.feedsSortMode || 'manual';

  if (state.feeds.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:60px 20px;color:var(--text-dim);font-size:13px">
      No channels yet.<br><br>Click <strong style="color:var(--text)">+ Add Channel</strong> and paste a YouTube channel URL or @handle.
    </div>`;
    return;
  }

  const sorted = getSortedFeeds();
  const manualMode = (state.settings.feedsSortMode || 'manual') === 'manual';

  sorted.forEach(ch => {
    const card = document.createElement('div');
    card.className = 'channel-card';
    card.dataset.channelId = ch.id;
    card.draggable = manualMode;
    card.innerHTML = buildChannelCardHTML(ch);
    grid.appendChild(card);
    loadChannelFeed(ch);
  });

  if (manualMode) setupChannelDrag();
}

function setupChannelDrag() {
  let dragChannelId = null;

  document.querySelectorAll('.channel-card').forEach(card => {
    card.ondragstart = (e) => {
      if (e.target.closest('a, button, input, textarea')) { e.preventDefault(); return; }
      dragChannelId = card.dataset.channelId;
      card.classList.add('channel-dragging');
      e.dataTransfer.effectAllowed = 'move';
    };
    card.ondragend = () => {
      card.classList.remove('channel-dragging');
      document.querySelectorAll('.channel-drag-over').forEach(el => el.classList.remove('channel-drag-over'));
      dragChannelId = null;
    };
    card.ondragover = (e) => {
      if (!dragChannelId || dragChannelId === card.dataset.channelId) return;
      e.preventDefault();
      card.classList.add('channel-drag-over');
    };
    card.ondragleave = () => card.classList.remove('channel-drag-over');
    card.ondrop = (e) => {
      e.preventDefault();
      card.classList.remove('channel-drag-over');
      if (!dragChannelId || dragChannelId === card.dataset.channelId) return;
      const fromIdx = state.feeds.findIndex(f => f.id === dragChannelId);
      const toIdx   = state.feeds.findIndex(f => f.id === card.dataset.channelId);
      if (fromIdx === -1 || toIdx === -1) return;
      const [moved] = state.feeds.splice(fromIdx, 1);
      state.feeds.splice(toIdx, 0, moved);
      save(); renderFeeds();
    };
  });
}

function buildChannelCardHTML(ch) {
  const cached = FEEDS_CACHE[ch.id];
  const name = cached?.title || ch.id;
  const avatar = cached?.avatar || '';
  return `
    <div class="channel-header">
      ${avatar
        ? `<img class="channel-avatar" src="${escHtml(avatar)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">`
        : ''}
      <div class="channel-avatar-fallback" style="${avatar ? 'display:none' : ''}">▶</div>
      <span class="channel-name">${escHtml(name)}</span>
      <div class="channel-actions">
        <a class="icon-btn" href="${escHtml(toInvidiousUrl(`https://youtube.com/channel/${ch.id}`))}" target="_blank" rel="noopener" title="Open channel">↗</a>
        <button class="icon-btn danger" title="Remove channel" onclick="removeChannel('${ch.id}')">✕</button>
      </div>
    </div>
    <div class="video-list" id="vlist-${ch.id}">
      <div class="channel-loading">Loading…</div>
    </div>
  `;
}

async function checkLocalBackend() {
  // Only memoize a SUCCESSFUL check permanently — once confirmed available,
  // it's very unlikely to become unavailable mid-session. A FAILED check
  // must NOT be cached the same way (see below for why).
  if (LOCAL_BACKEND_AVAILABLE === true) return true;
  if (!location.protocol.startsWith('http')) return false;

  // De-duplicate concurrent callers: at page load, many widgets call this
  // within the same instant, and each used to fire its own independent
  // /api/health request — needless redundant traffic competing for the
  // browser's limited per-origin connection slots at exactly the moment
  // things are already most contended. Now, if a check is already in
  // flight, every other caller just awaits that same one instead of
  // starting a new request of their own.
  if (BACKEND_CHECK_PROMISE) return BACKEND_CHECK_PROMISE;

  BACKEND_CHECK_PROMISE = (async () => {
    const attempt = async () => {
      const resp = await fetch('/api/health', { signal: AbortSignal.timeout(5000) });
      const data = await resp.json();
      return resp.ok && data.service === 'marks-local-server';
    };
    try {
      const ok = await attempt();
      if (ok) { LOCAL_BACKEND_AVAILABLE = true; console.log('[Helm] Local backend available: true'); return true; }
    } catch { /* fall through to retry below */ }

    // The first attempt failing is very often transient page-load
    // contention (a burst of many widgets all opening connections at
    // once), not a genuine outage — a widget that gave up permanently
    // on this first failure would keep showing an error long after the
    // backend was actually fine again. One short, delayed retry catches
    // that common case without meaningfully delaying the genuine-outage
    // case, which still resolves to false either way.
    await new Promise(r => setTimeout(r, 800));
    try {
      const ok = await attempt();
      if (ok) LOCAL_BACKEND_AVAILABLE = true;
      console.log('[Helm] Local backend available (after retry):', ok);
      return ok;
    } catch {
      console.log('[Helm] Local backend check failed on retry too (will try again on next call)');
      return false;
    } finally {
      BACKEND_CHECK_PROMISE = null; // allow a fresh check next time, once this one settles
    }
  })();

  return BACKEND_CHECK_PROMISE;
}

async function fetchViaProxy(targetUrl) {
  // Try the local backend first, if available
  const hasLocal = await checkLocalBackend();
  if (hasLocal) {
    try {
      const resp = await fetch(`/api/proxy?url=${encodeURIComponent(targetUrl)}`, { signal: AbortSignal.timeout(10000) });
      if (resp.ok) {
        const text = await resp.text();
        if (text.trimStart().length > 0) return text;
      }
      console.log('[Helm] Local backend returned non-OK, falling back to public proxies');
    } catch(e) {
      console.log('[Helm] Local backend request failed, falling back:', e.message);
    }
  }

  // Fall back to public CORS proxy chain
  let lastErr;
  for (const proxy of CORS_PROXIES) {
    const proxyUrl = proxy(targetUrl);
    console.log('[Helm] Trying proxy:', proxyUrl.slice(0, 80));
    try {
      const resp = await fetch(proxyUrl, { signal: AbortSignal.timeout(10000) });
      console.log('[Helm] Proxy response status:', resp.status, resp.type);
      if (!resp.ok) { lastErr = new Error(`HTTP ${resp.status} from proxy`); continue; }
      const text = await resp.text();
      console.log('[Helm] Proxy raw text (first 200):', text.slice(0, 200));
      const trimmed = text.trimStart();
      if (trimmed.startsWith('{')) {
        try {
          const j = JSON.parse(text);
          const contents = j.contents ?? j.data ?? j.body ?? null;
          if (contents) { console.log('[Helm] Unwrapped JSON, contents length:', contents.length); return contents; }
        } catch {}
      }
      if (trimmed.startsWith('<')) return text;
      lastErr = new Error('Proxy returned unexpected format: ' + text.slice(0, 80));
    } catch(e) {
      console.log('[Helm] Proxy error:', e.message);
      lastErr = e;
    }
  }
  throw lastErr || new Error('All proxies failed');
}

function parseYouTubeAtom(xml, channelId) {
  const clean = xml.replace(/^\uFEFF/, '').trim();
  const parser = new DOMParser();
  let doc = parser.parseFromString(clean, 'text/xml');
  if (doc.querySelector('parsererror')) {
    const decoded = clean
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    doc = parser.parseFromString(decoded, 'text/xml');
    if (doc.querySelector('parsererror')) throw new Error('XML parse failed');
  }
  const get  = (el, tag) => el.querySelector(tag)?.textContent?.trim() || '';
  const getA = (el, tag, attr) => el.querySelector(tag)?.getAttribute(attr) || '';
  const getNS = (el, local) =>
    el.getElementsByTagName(local)[0]?.textContent?.trim() ||
    el.getElementsByTagName('yt:' + local)[0]?.textContent?.trim() || '';
  const getMediaAttr = (el, local, attr) =>
    (el.getElementsByTagName(local)[0] || el.getElementsByTagName('media:' + local)[0])
      ?.getAttribute(attr) || '';

  const title   = get(doc, 'feed > title') || channelId;
  const entries = [...doc.getElementsByTagName('entry')];
  const items   = entries.map(e => {
    const videoId = getNS(e, 'videoId') || extractVideoId(getA(e, 'link', 'href'));
    const link    = getA(e, 'link', 'href') || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : '');
    const thumb   = getMediaAttr(e, 'thumbnail', 'url')
                 || (videoId ? `https://img.youtube.com/vi/${videoId}/mqdefault.jpg` : '');
    return { title: get(e, 'title') || '(no title)', link, pubDate: get(e, 'published') || get(e, 'updated'), thumb, videoId };
  }).filter(v => v.link);
  return { title, items };
}

async function loadChannelFeed(ch) {
  const listEl = document.getElementById('vlist-' + ch.id);
  if (!listEl) return;
  const cached = FEEDS_CACHE[ch.id];
  if (cached && Date.now() - cached.ts < 15 * 60 * 1000) { renderVideoList(ch, cached); return; }
  const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${ch.id}`;
  try {
    const raw = await fetchViaProxy(feedUrl);
    // Log what we got so we can diagnose proxy issues
    console.log('[Helm] Feed raw response (first 300):', typeof raw, raw?.slice?.(0,300));
    const xml = (typeof raw === 'string') ? raw : JSON.stringify(raw);
    const { title, items } = parseYouTubeAtom(xml, ch.id);
    if (items.length === 0) throw new Error('No videos found — check the channel ID');
    const cache = { title, avatar: '', link: `https://www.youtube.com/channel/${ch.id}`, items, ts: Date.now() };
    FEEDS_CACHE[ch.id] = cache;
    const card = document.querySelector(`[data-channel-id="${ch.id}"]`);
    if (card) {
      card.innerHTML = buildChannelCardHTML(ch);
      const newList = document.getElementById('vlist-' + ch.id);
      if (newList) renderVideoList(ch, cache);
    } else { renderVideoList(ch, cache); }
  } catch(err) {
    if (listEl) listEl.innerHTML = `<div class="channel-error">
      Could not load feed.<br>
      <small style="display:block;margin-top:4px">${escHtml(String(err))}</small>
      <small style="display:block;margin-top:6px;color:var(--text-dim)">
        Make sure the channel ID starts with <strong>UC</strong>.<br>
        Find it: YouTube channel → About → Share → Copy channel ID.
      </small>
    </div>`;
  }
}

function extractVideoId(url) {
  if (!url) return '';
  const m = url.match(/(?:v=|youtu\.be\/|\/v\/)([\w-]{11})/);
  return m ? m[1] : '';
}

function relativeTime(dateStr) {
  if (!dateStr) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1)  return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 365 ? 'numeric' : undefined });
}

const VIDEO_CAROUSEL_MAX = 5; // videos shown per channel card

// Invidious is a privacy-respecting alternative front-end for YouTube.
// When enabled, video and channel links open on the configured Invidious
// instance instead of youtube.com. Falls back to YouTube if no instance is set.
const DEFAULT_INVIDIOUS_INSTANCE = 'yewtu.be';

function invidiousEnabled() {
  return !!state.settings.invidiousEnabled;
}

function toggleInvidious() {
  if (!state.settings.invidiousEnabled) {
    // Turning on — ask for instance if none set yet
    if (!state.settings.invidiousInstance) {
      const instance = promptInvidiousInstance();
      if (!instance) return; // cancelled, don't enable
      state.settings.invidiousInstance = instance;
    }
    state.settings.invidiousEnabled = true;
  } else {
    state.settings.invidiousEnabled = false;
  }
  save();
  updateInvidiousButton();
  if (currentTab === 'feeds') renderFeeds();
}

// Reconfigure the instance regardless of current on/off state.
// Triggered by right-click or the dedicated gear button.
function changeInvidiousInstance() {
  const instance = promptInvidiousInstance(state.settings.invidiousInstance);
  if (!instance) return;
  state.settings.invidiousInstance = instance;
  // If it was already on, keep it on with the new instance; if off, leave off but save the new default
  save();
  updateInvidiousButton();
  if (currentTab === 'feeds') renderFeeds();
  toast(`Invidious instance set to ${instance}`);
}

function promptInvidiousInstance(current) {
  const instance = prompt(
    'Invidious instance domain (no https://, no trailing slash):\n\n' +
    'Examples: yewtu.be, invidious.fdn.fr, inv.nadeko.net\n\n' +
    'If videos fail to load, the instance may be down — try another.\n' +
    'Full list: https://docs.invidious.io/instances/',
    current || DEFAULT_INVIDIOUS_INSTANCE
  );
  if (!instance || !instance.trim()) return null;
  return instance.trim().replace(/^https:\/\//, '').replace(/\/$/, ''); // keeps http:// if given (e.g. http://100.77.126.57:3001)
}

function updateInvidiousButton() {
  const btn = document.getElementById('btn-invidious-toggle');
  if (!btn) return;
  const on = invidiousEnabled();
  btn.textContent = on ? `Invidious: ${state.settings.invidiousInstance || DEFAULT_INVIDIOUS_INSTANCE}` : 'Invidious: Off';
  btn.title = 'Click to toggle on/off. Right-click (or use the gear) to change instance.';
  btn.classList.toggle('active', on);
}

// Convert a youtube.com video/channel URL to its Invidious equivalent
function toInvidiousUrl(youtubeUrl) {
  if (!invidiousEnabled()) return youtubeUrl;
  const instance = state.settings.invidiousInstance || DEFAULT_INVIDIOUS_INSTANCE;
  try {
    const u = new URL(youtubeUrl);
    if (u.hostname.includes('youtube.com') || u.hostname === 'youtu.be') {
      const m = instance.match(/^(https?):\/\/(.+)$/);
      u.protocol = (m ? m[1] : (/^[\d.]+(:\d+)?$|:\d+$/.test(instance) ? 'http' : 'https')) + ':'; // bare IP / host:port -> http
      u.host = m ? m[2] : instance; // host may include a port
      return u.href;
    }
  } catch {}
  return youtubeUrl;
}

function renderVideoList(ch, cache) {
  const listEl = document.getElementById('vlist-' + ch.id);
  if (!listEl) return;
  const items = cache.items.slice(0, 5); // max 5 videos
  if (items.length === 0) { listEl.innerHTML = '<div class="channel-empty">No videos found.</div>'; return; }

  const idx = Math.min(VIDEO_CAROUSEL_IDX[ch.id] || 0, items.length - 1);
  VIDEO_CAROUSEL_IDX[ch.id] = idx;
  const v = items[idx];

  const ytUrl = v.link; // original YouTube watch URL
  const ivUrl = toInvidiousUrl(v.link);
  const useInvidious = invidiousEnabled() && ivUrl !== ytUrl;
  listEl.innerHTML = `
    <div class="vc-wrap">
      <a class="vc-thumb-link" href="${escHtml(ivUrl)}" target="_blank" rel="noopener">
        <img class="vc-thumb" src="${escHtml(v.thumb)}" alt="${escHtml(v.title)}" loading="lazy">
        <div class="vc-play">▶</div>
      </a>
      <div class="vc-meta">
        <a class="vc-title" href="${escHtml(ivUrl)}" target="_blank" rel="noopener">${escHtml(v.title)}</a>
        <span class="vc-age">${relativeTime(v.pubDate)}</span>
      </div>
      <div class="vc-controls">
        <button class="vc-btn" ${idx === 0 ? 'disabled' : ''} onclick="vcNav('${ch.id}',-1)">‹ Prev</button>
        <span class="vc-counter">${idx + 1} / ${items.length}</span>
        <button class="vc-btn" ${idx === items.length - 1 ? 'disabled' : ''} onclick="vcNav('${ch.id}',1)">Next ›</button>
        <button class="save-bm-btn vc-save" title="Save as bookmark" onclick="saveAsBookmark('${jsStr(v.link)}','${jsStr(v.title)}')">🔖</button>
        ${useInvidious ? `<a class="vc-btn vc-yt-fallback" href="${escHtml(ytUrl)}" target="_blank" rel="noopener" title="Open on YouTube (fallback)">▶ YT</a>` : ''}
      </div>
    </div>
  `;
}
