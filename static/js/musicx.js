function addToMusicXplorer(artist, song, album) {
  if (!state.musicXplorer) state.musicXplorer = [];
  const entry = { id: uid(), artist, song, album: album || '', videoId: null, addedAt: Date.now() };
  state.musicXplorer.unshift(entry);
  save();
  toast(`Added "${artist} — ${song}" to musicXplorer`);
  if (currentTab === 'music') renderMusicXplorerPage();
}

function removeMusicxEntry(id) {
  state.musicXplorer = (state.musicXplorer || []).filter(e => e.id !== id);
  if (MUSICX_SELECTED_ID === id) MUSICX_SELECTED_ID = null;
  save();
  renderMusicXplorerPage();
}

function getMusicxSelectedEntry() {
  const list = state.musicXplorer || [];
  return list.find(e => e.id === MUSICX_SELECTED_ID) || list[0] || null;
}

function selectMusicxEntry(id) {
  MUSICX_SELECTED_ID = id;
  MUSICX_VIEW = 'detail';
  MUSICX_EXPLORE_ARTIST = null; // selecting a different track resets any drill-down
  MUSICX_SEARCH_ARTIST = null;  // ...and any free-text artist search in progress
  renderMusicXplorerPage();
}

// Triggered by the "Find Similar Artists" search box — independent of any
// favorited track. Shows the same explorer panel (links + related artists)
// as drilling into a related artist, just anchored on the typed name instead
// of a favorited track's artist, and with no video section since there's no
// associated track.
function searchMusicxArtist(artist) {
  artist = artist.trim();
  if (!artist) return;
  MUSICX_SEARCH_ARTIST = artist;
  MUSICX_EXPLORE_ARTIST = null;
  renderMusicXplorerPage();
}

function clearMusicxArtistSearch() {
  MUSICX_SEARCH_ARTIST = null;
  MUSICX_EXPLORE_ARTIST = null;
  renderMusicXplorerPage();
}

// Accepts the usual YouTube link shapes (watch, youtu.be, shorts, embed,
// live, music.youtube.com) and returns the 11-char video id, or null.
function youtubeIdFromLink(text) {
  const m = (text || '').trim().match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/|music\.youtube\.com\/watch\?(?:.*&)?v=)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// YouTube titles are usually "Artist - Song", and auto-generated "Topic"
// channels put the artist in the channel name ("Artist - Topic") with a bare
// song title. Anything else falls back to the channel name as the artist.
function splitYoutubeTitle(title, uploader) {
  if (/ - Topic$/.test(uploader)) return { artist: uploader.replace(/ - Topic$/, ''), song: title };
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) return { artist: m[1], song: m[2] };
  return { artist: uploader || 'Unknown artist', song: title };
}

async function addMusicxFromYoutubeLink(link) {
  const videoId = youtubeIdFromLink(link);
  if (!videoId) { toast("That doesn't look like a YouTube video link"); return; }
  const existing = (state.musicXplorer || []).find(e => e.videoId === videoId);
  if (existing) { selectMusicxEntry(existing.id); toast('Already in favorites'); return; }

  const inputEl = document.getElementById('musicx-yt-input');
  const btnEl = document.getElementById('musicx-yt-add');
  inputEl.disabled = btnEl.disabled = true;
  try {
    const hasBackend = await checkLocalBackend();
    if (!hasBackend) throw new Error('Local backend not reachable');
    const resp = await fetch('/api/audio/info?id=' + encodeURIComponent(videoId), { signal: AbortSignal.timeout(30000) });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || ('HTTP ' + resp.status));
    const { artist, song } = splitYoutubeTitle(data.title, data.uploader || '');
    const entry = { id: uid(), artist, song, album: '', videoId, addedAt: Date.now() };
    state.musicXplorer = [entry, ...(state.musicXplorer || [])];
    save();
    inputEl.value = '';
    toast(`Added "${artist} — ${song}" to favorites`);
    selectMusicxEntry(entry.id);
  } catch (e) {
    toast(`Could not add that video: ${e.message}`);
  } finally {
    inputEl.disabled = btnEl.disabled = false;
  }
}

function musicxNorm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }

// Best status among the staged Soulseek downloads for this favorite, or null if
// it was never sent. Matched on artist + title, which "Send to Soulseek" records
// for both the track and album buttons.
const MUSICX_STATUS_RANK = { synced: 4, downloaded: 3, queued: 2, searching: 1, failed: 0 };

function musicxStatusFor(fav, entries) {
  const a = musicxNorm(fav.artist), t = musicxNorm(fav.song);
  let best = null;
  for (const e of entries || []) {
    if (!e.artist || !e.title) continue;
    if (musicxNorm(e.artist) !== a || musicxNorm(e.title) !== t) continue;
    if (!(e.status in MUSICX_STATUS_RANK)) continue;
    if (best === null || MUSICX_STATUS_RANK[e.status] > MUSICX_STATUS_RANK[best]) best = e.status;
  }
  return best;
}

function paintMusicxBadges() {
  const favs = state.musicXplorer || [];
  const status = new Map(favs.map(f => [f.id, musicxStatusFor(f, MUSICX_STAGING)]));
  document.querySelectorAll('[data-musicx-badge]').forEach(el => {
    const st = status.get(el.dataset.musicxBadge);
    el.className = 'slskd-status musicx-badge' + (st ? ` slskd-status-${st}` : ' musicx-badge-none');
    el.textContent = st || '';
    el.title = st ? `Soulseek: ${st}` : '';
  });
  const vals = [...status.values()];
  const sent = document.getElementById('musicx-stat-sent');
  const synced = document.getElementById('musicx-stat-synced');
  if (sent) sent.textContent = MUSICX_STAGING === null ? '–' : vals.filter(Boolean).length;
  if (synced) synced.textContent = MUSICX_STAGING === null ? '–' : vals.filter(s => s === 'synced').length;
}

async function loadMusicxStatus() {
  if (Date.now() - MUSICX_STAGING_TS < 4000) { paintMusicxBadges(); return; }
  MUSICX_STAGING_TS = Date.now();
  try {
    const d = await slskdApi('/api/slskd/staging');
    MUSICX_STAGING = d.entries || [];
  } catch (e) { /* keep the last list; the next tick tries again */ }
  paintMusicxBadges();
}

function renderMusicxOverview(detailEl, favs) {
  const weekAgo = Date.now() - 7 * 86400000;
  const added = favs.filter(f => (f.addedAt || 0) >= weekAgo).length;
  const tile = (n, label) => `<div class="musicx-stat"><div class="n">${n}</div><div class="l">${label}</div></div>`;
  detailEl.innerHTML = `
    <div class="musicx-stats">
      ${tile(favs.length, 'Favorites')}
      ${tile(added, 'Added this week')}
      ${tile('<span id="musicx-stat-sent">–</span>', 'Sent to Soulseek')}
      ${tile('<span id="musicx-stat-synced">–</span>', 'Delivered to Inbox')}
    </div>
    <div class="musicx-toolbar">
      <button class="btn" id="musicx-fix-btn" title="Load each video in the background and replace any that can't be embedded"${MUSICX_CHECKING ? ' disabled' : ''}>🔧 Check videos</button>
      <span id="musicx-fix-status">${escHtml(MUSICX_CHECK_TEXT)}</span>
    </div>
    <div class="musicx-grid">${favs.map(f => `
      <div class="musicx-card" data-musicx-open="${escHtml(f.id)}" title="${escHtml(f.song)} — ${escHtml(f.artist)}">
        <div class="musicx-card-art">♪${f.videoId ? `<img loading="lazy" alt="" src="https://i.ytimg.com/vi/${encodeURIComponent(f.videoId)}/mqdefault.jpg" onerror="this.remove()">` : ''}
          <span class="slskd-status musicx-badge musicx-badge-none" data-musicx-badge="${escHtml(f.id)}"></span>
        </div>
        <div class="musicx-list-song">${escHtml(f.song)}</div>
        <div class="musicx-list-artist">${escHtml(f.artist)}</div>
      </div>`).join('')}
    </div>`;
  detailEl.querySelectorAll('[data-musicx-open]').forEach(c => { c.onclick = () => selectMusicxEntry(c.dataset.musicxOpen); });
  document.getElementById('musicx-fix-btn').onclick = musicxCheckAll;
  paintMusicxBadges();
}

// "Radio Edit", "(feat. X)", "[Remastered]" and the like never match LRCLib's titles.
function musicxCleanTitle(s) {
  return String(s || '')
    .replace(/\s*[\(\[][^)\]]*[\)\]]/g, '')
    .replace(/\s+-\s+(radio edit|single version|album version|remaster(ed)?.*|live.*|mono|stereo)$/i, '')
    .replace(/\s+/g, ' ').trim();
}

function parseLrc(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const txt = line.replace(/\[[^\]]*\]/g, '').trim();
    stamps.forEach(m => out.push({ t: Number(m[1]) * 60 + parseFloat(m[2]), text: txt }));
  }
  return out.sort((a, b) => a.t - b.t);
}

// Index of the line being sung at time t (last line whose time has passed), or -1.
function musicxLineIndex(times, t) {
  let idx = -1;
  for (let i = 0; i < times.length; i++) { if (times[i] <= t) idx = i; else break; }
  return idx;
}

// Wrong lyrics are worse than none, so a result must match the title AND the artist.
async function fetchMusicxLyrics(entry) {
  if (MUSICX_LYRICS[entry.id]) return MUSICX_LYRICS[entry.id];
  const title = musicxCleanTitle(entry.song) || entry.song;
  const t = musicxNorm(title), a = musicxNorm(entry.artist);
  const enc = encodeURIComponent;
  const queries = [`track_name=${enc(title)}&artist_name=${enc(entry.artist)}`, `q=${enc(entry.artist + ' ' + title)}`];
  let reached = false;
  for (const q of queries) {
    let list;
    try {
      const res = await fetch('https://lrclib.net/api/search?' + q, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) continue;
      list = await res.json();
      reached = true;
    } catch (e) { continue; }
    const ok = (list || []).filter(r => {
      if (r.instrumental) return false;
      const rt = musicxNorm(r.trackName), ra = musicxNorm(r.artistName);
      return (rt === t || (t.length > 3 && rt.includes(t))) && (ra.includes(a) || a.includes(ra));
    });
    const pick = ok.find(r => r.syncedLyrics) || ok.find(r => r.plainLyrics);
    if (pick) {
      return (MUSICX_LYRICS[entry.id] = {
        synced: pick.syncedLyrics ? parseLrc(pick.syncedLyrics) : [],
        plain: pick.plainLyrics || '', found: true });
    }
  }
  if (!reached) throw new Error('lyrics service unreachable');
  return (MUSICX_LYRICS[entry.id] = { synced: [], plain: '', found: false });
}

function renderMusicxLyrics(entry) {
  const box = document.getElementById('musicx-lyrics');
  if (!box) return;
  box.innerHTML = '<div class="svc-loading">Finding lyrics…</div>';
  const current = () => {
    const b = document.getElementById('musicx-lyrics');
    return b && b.dataset.entry === entry.id ? b : null;
  };
  fetchMusicxLyrics(entry).then(l => {
    const b = current();
    if (!b) return;
    if (l.synced.length) {
      b.innerHTML = `<div class="musicx-lyrics-head"><span>Lyrics · LRCLIB</span><span id="musicx-lyrics-sync">play the video to follow along</span></div>
        <div class="musicx-lyrics-lines">${l.synced.map(x => `<div class="musicx-lyric" data-t="${x.t}">${escHtml(x.text) || '♪'}</div>`).join('')}</div>`;
    } else if (l.plain) {
      b.innerHTML = `<div class="musicx-lyrics-head"><span>Lyrics · LRCLIB</span><span>not time-synced</span></div>
        <div class="musicx-lyrics-plain">${escHtml(l.plain)}</div>`;
    } else {
      b.innerHTML = '<div class="svc-loading">No lyrics found for this track.</div>';
    }
  }).catch(e => {
    const b = current();
    if (b) b.innerHTML = `<div class="svc-error">Could not load lyrics: ${escHtml(e.message)}</div>`;
  });
}

// Follow the video: the embed reports its playback time by postMessage once it has
// been told we are listening (enablejsapi=1 + a "listening" message, no script load).
function musicxEmbedParams() {
  return location.protocol.startsWith('http')
    ? `?enablejsapi=1&origin=${encodeURIComponent(location.origin)}` : '?enablejsapi=1';
}

function musicxListen(frame) {
  MUSICX_TIME_SEEN = false;
  let tries = 0;
  const iv = setInterval(() => {
    if (!frame.isConnected || MUSICX_TIME_SEEN || ++tries > 30) { clearInterval(iv); return; }
    try {
      frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'musicx', channel: 'widget' }), 'https://www.youtube.com');
    } catch (e) { /* frame not ready; try again */ }
  }, 1000);
}

function musicxFollow(seconds) {
  const box = document.getElementById('musicx-lyrics');
  const lines = box ? box.querySelectorAll('.musicx-lyric') : [];
  if (!lines.length) return;
  const idx = musicxLineIndex(Array.from(lines, el => Number(el.dataset.t)), seconds);
  lines.forEach((el, i) => el.classList.toggle('active', i === idx));
  const status = document.getElementById('musicx-lyrics-sync');
  if (status) status.textContent = 'following the video';
  if (idx >= 0) {
    const scroller = box.querySelector('.musicx-lyrics-lines'), el = lines[idx];
    scroller.scrollTop = el.offsetTop - scroller.clientHeight / 2 + el.clientHeight / 2;
  }
}

// The player reports error 150 (or 101) for those, and 100 for removed/private
// videos. Rather than leave "This video is unavailable", look for another upload of
// the song, load each candidate in a hidden player to prove it embeds, and switch.
const MUSICX_BLOCKED_CODES = [100, 101, 150];

const MUSICX_BAD_WORDS = ['live', 'cover', 'remix', 'karaoke', 'instrumental', 'reaction', 'sped up', 'slowed',
  'nightcore', '8d', 'tutorial', 'lesson', 'full set', 'session', 'acoustic', 'tribute'];

// Search hits worth trying, best first. A hit must name both the song and the artist,
// is dropped if it is a live/cover/remix version the favorite is not, and when the
// blocked video's length is known it must be within 12% of it.
function musicxRankCandidates(fav, results, badIds) {
  const song = musicxNorm(musicxCleanTitle(fav.song) || fav.song), artist = musicxNorm(fav.artist);
  const favTitle = String(fav.song || '').toLowerCase();
  const hasWord = (text, w) => new RegExp('\\b' + w + '\\b').test(text);
  const ref = ((results || []).find(r => badIds.has(r.id)) || {}).duration || null;
  const scored = [];
  (results || []).forEach((r, i) => {
    if (!r || !r.id || badIds.has(r.id)) return;
    const title = String(r.title || '').toLowerCase(), up = String(r.uploader || '');
    if (!musicxNorm(r.title).includes(song)) return;
    if (!musicxNorm(r.title).includes(artist) && !musicxNorm(up).includes(artist)) return;
    if (MUSICX_BAD_WORDS.some(w => hasWord(title, w) && !hasWord(favTitle, w))) return;
    // Fan-filmed concerts are usually titled with a date or "@ venue" rather than "live".
    if ((/\d{1,2}\/\d{1,2}\/\d{2,4}/.test(title) || title.includes('@')) && !/\d\/|@/.test(favTitle)) return;
    let s = 0;
    if (ref && r.duration) {
      const d = Math.abs(r.duration - ref) / ref;
      if (d > 0.12) return;
      s += (0.12 - d) * 10;
    }
    if (/- topic$/i.test(up)) s += 3;
    if (musicxNorm(up) === artist) s += 1.5;
    if (title.includes('official')) s += 1;
    if (title.includes('lyric')) s -= 0.5;
    s -= i * 0.05;
    scored.push({ r, s });
  });
  return scored.sort((a, b) => b.s - a.s).map(x => x.r);
}

// 'ok' | 'blocked' | 'unknown'. Loads the video in an off-screen player and waits for
// it to either report an error or sit ready for a couple of seconds without one.
function musicxProbeEmbed(videoId, timeoutMs = 12000) {
  return new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;height:180px;border:0';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allow = 'autoplay; encrypted-media';
    let done = false, ready = false, tick = null, readyTimer = null, hard = null;
    const probe = { frame, onEvent: null };
    const finish = (result) => {
      if (done) return;
      done = true;
      clearInterval(tick); clearTimeout(readyTimer); clearTimeout(hard);
      MUSICX_PROBES.delete(probe);
      frame.remove();
      resolve(result);
    };
    probe.onEvent = (d) => {
      if (d.event === 'onError') finish(MUSICX_BLOCKED_CODES.includes(d.info) ? 'blocked' : 'unknown');
      else if (d.event === 'onReady' && !ready) { ready = true; readyTimer = setTimeout(() => finish('ok'), 2500); }
    };
    MUSICX_PROBES.add(probe);
    hard = setTimeout(() => finish('unknown'), timeoutMs);
    frame.addEventListener('load', () => {
      let n = 0;
      tick = setInterval(() => {
        if (done || ++n > 15) { clearInterval(tick); return; }
        try { frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'probe', channel: 'widget' }), 'https://www.youtube.com'); } catch (e) { /* not ready */ }
      }, 700);
    });
    frame.src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}${musicxEmbedParams()}`;
    document.body.appendChild(frame);
  });
}

// An embeddable alternative for a favorite, or null. Throws if the search service is down.
async function musicxFindEmbeddable(fav) {
  const clean = musicxCleanTitle(fav.song) || fav.song;
  let results = await searchMusicxVideo(`${fav.artist} ${clean}`);
  try { results = results.concat(await searchMusicxVideo(`${fav.artist} ${clean} Provided to YouTube by`)); } catch (e) { /* the first search is enough */ }
  const seen = new Set();
  results = results.filter(r => r && r.id && !seen.has(r.id) && seen.add(r.id));
  for (const r of musicxRankCandidates(fav, results, new Set([fav.videoId])).slice(0, 6)) {
    if (await musicxProbeEmbed(r.id) === 'ok') return r;
  }
  return null;
}

function musicxShowNote(entry) {
  const n = document.getElementById('musicx-video-note');
  if (!n || n.dataset.entry !== entry.id) return;
  const watch = (id) => `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer">Watch on YouTube</a>`;
  if (MUSICX_REPAIRING.has(entry.id)) n.textContent = 'Embedding is disabled for this video — looking for another upload…';
  else if (MUSICX_NOTES[entry.id]) n.innerHTML = MUSICX_NOTES[entry.id];
  else if (entry.replacedFrom) n.innerHTML = `Switched to another upload, because the original can't be embedded. ${watch(entry.replacedFrom).replace('Watch on YouTube', 'Original on YouTube')}`;
  else n.textContent = '';
}

async function musicxVideoBlocked(frame) {
  const wrap = frame.closest('.musicx-video-wrap');
  const entry = wrap && (state.musicXplorer || []).find(e => 'musicx-video-' + e.id === wrap.id);
  if (!entry || MUSICX_REPAIRING.has(entry.id)) return;
  const key = entry.id + ':' + entry.videoId;
  const watch = `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(entry.videoId)}" target="_blank" rel="noopener noreferrer">Watch on YouTube</a>`;
  const giveUp = `This video can't be embedded and no embeddable alternative was found. ${watch}, or use "Pick a different video".`;
  if (MUSICX_REPAIR_FAILED.has(key)) { MUSICX_NOTES[entry.id] = giveUp; musicxShowNote(entry); return; }
  MUSICX_REPAIRING.add(entry.id);
  delete MUSICX_NOTES[entry.id];
  musicxShowNote(entry);
  const oldId = entry.videoId;
  try {
    const pick = await musicxFindEmbeddable(entry);
    if (pick) {
      entry.replacedFrom = oldId;
      entry.videoId = pick.id;
      save();
    } else {
      MUSICX_REPAIR_FAILED.add(key);
      MUSICX_NOTES[entry.id] = giveUp;
    }
  } catch (e) {
    MUSICX_NOTES[entry.id] = `Could not look for another video: ${escHtml(e.message)}. ${watch}`;
  } finally {
    MUSICX_REPAIRING.delete(entry.id);
  }
  if (getMusicxSelectedEntry()?.id === entry.id && MUSICX_VIEW === 'detail' && !MUSICX_SEARCH_ARTIST) {
    if (entry.videoId !== oldId) renderMusicxVideo(entry);
    musicxShowNote(entry);
  }
}

// Overview "Check videos": probe every favorite's video and replace the blocked ones.
async function musicxCheckAll() {
  if (MUSICX_CHECKING) return;
  MUSICX_CHECKING = true;
  const say = (t) => { MUSICX_CHECK_TEXT = t; const s = document.getElementById('musicx-fix-status'); if (s) s.textContent = t; };
  const btn = document.getElementById('musicx-fix-btn');
  if (btn) btn.disabled = true;
  const favs = (state.musicXplorer || []).filter(f => f.videoId);
  let blocked = 0, fixed = 0, stuck = 0, unknown = 0;
  try {
    for (let i = 0; i < favs.length; i++) {
      const f = favs[i];
      say(`Checking ${i + 1} of ${favs.length}: ${f.song}…`);
      const res = await musicxProbeEmbed(f.videoId);
      if (res === 'unknown') { unknown++; continue; }
      if (res === 'ok') continue;
      blocked++;
      say(`Looking for another upload of ${f.song}…`);
      try {
        const pick = await musicxFindEmbeddable(f);
        if (pick) { f.replacedFrom = f.videoId; f.videoId = pick.id; save(); fixed++; } else stuck++;
      } catch (e) { stuck++; }
    }
    say(`Checked ${favs.length}: ${blocked} blocked, ${fixed} replaced, ${stuck} still blocked` + (unknown ? `, ${unknown} could not be checked` : '') + '.');
  } finally {
    MUSICX_CHECKING = false;
    if (currentTab === 'music') renderMusicXplorerPage();
  }
}

function renderMusicXplorerPage() {
  const listEl = document.getElementById('musicx-list');
  const detailEl = document.getElementById('musicx-detail-panel');
  if (!listEl || !detailEl) return;
  const tracks = state.musicXplorer || [];
  const overview = !MUSICX_SEARCH_ARTIST && MUSICX_VIEW === 'overview' && tracks.length > 0;
  const selected = (MUSICX_SEARCH_ARTIST || overview) ? null : getMusicxSelectedEntry();

  const searchInput = document.getElementById('musicx-artist-search');
  if (searchInput && document.activeElement !== searchInput) searchInput.value = MUSICX_SEARCH_ARTIST || '';

  listEl.innerHTML = tracks.length ? tracks.map(t => `
    <div class="musicx-list-row${selected && t.id === selected.id ? ' active' : ''}" data-musicx-select="${t.id}">
      <div class="musicx-list-row-info">
        <div class="musicx-list-song">${escHtml(t.song)}</div>
        <div class="musicx-list-artist">${escHtml(t.artist)}</div>
      </div>
      <span class="slskd-status musicx-badge musicx-badge-none" data-musicx-badge="${escHtml(t.id)}"></span>
      <button class="icon-btn danger" data-musicx-remove="${t.id}" title="Remove">✕</button>
    </div>
  `).join('') : '<div class="svc-loading">No favorited tracks yet — use the ⭐ button on the SomaFM widget\'s now-playing track.</div>';

  listEl.querySelectorAll('[data-musicx-select]').forEach(row => {
    row.onclick = (e) => {
      if (e.target.closest('[data-musicx-remove]')) return;
      selectMusicxEntry(row.dataset.musicxSelect);
    };
  });
  listEl.querySelectorAll('[data-musicx-remove]').forEach(btn => {
    btn.onclick = (e) => { e.stopPropagation(); removeMusicxEntry(btn.dataset.musicxRemove); };
  });

  updateMusicSectionChrome();
  const ovBtn = document.getElementById('musicx-overview-btn');
  if (ovBtn) ovBtn.classList.toggle('on', overview);
  loadMusicxStatus();

  if (MUSICX_SEARCH_ARTIST) {
    detailEl.innerHTML = '<div id="musicx-explorer-wrap"></div>';
    renderMusicxExplorer(MUSICX_SEARCH_ARTIST);
    return;
  }

  if (overview) { renderMusicxOverview(detailEl, tracks); return; }

  if (!selected) {
    detailEl.innerHTML = '<div class="svc-loading">Select a favorited track, or search an artist above, to explore it.</div>';
    return;
  }

  detailEl.innerHTML = `
    <div class="musicx-detail-header">
      <div class="musicx-detail-song">${escHtml(selected.song)}</div>
      <div class="musicx-detail-artist">${escHtml(selected.artist)}</div>
      <div class="musicx-soulseek-actions">
        <button class="btn" id="musicx-sls-track" title="Queue the matching track from the best Soulseek source">⬇ Track on Soulseek</button>
        <button class="btn" id="musicx-sls-album" title="Queue the whole album from the best Soulseek source${selected.album ? '' : ' (no album saved for this favorite, so the album is guessed from the search)'}">⬇ Whole album</button>
      </div>
    </div>
    <div class="musicx-video-row">
      <div class="musicx-video-col">
        <div class="musicx-video-wrap" id="musicx-video-${selected.id}"></div>
        <div class="musicx-video-actions">
          <button class="btn" id="musicx-repick-btn">🔍 Pick a different video</button>
        </div>
        <div class="musicx-video-note" id="musicx-video-note" data-entry="${escHtml(selected.id)}"></div>
        <div id="musicx-video-picker"></div>
        <div class="musicx-lyrics" id="musicx-lyrics" data-entry="${escHtml(selected.id)}"></div>
      </div>
      <div id="musicx-explorer-wrap"></div>
    </div>
  `;
  document.getElementById('musicx-repick-btn').onclick = () => openMusicxVideoPicker(selected);
  document.getElementById('musicx-sls-track').onclick = () => sendMusicxToSoulseek(selected, 'track');
  document.getElementById('musicx-sls-album').onclick = () => sendMusicxToSoulseek(selected, 'album');

  renderMusicxVideo(selected);
  musicxShowNote(selected);
  renderMusicxLyrics(selected);
  renderMusicxExplorer(selected.artist);
}

function renderMusicxVideo(entry) {
  const wrap = document.getElementById('musicx-video-' + entry.id);
  if (!wrap) return;
  if (entry.videoId) {
    // referrerpolicy is required, not cosmetic: YouTube's embedded player
    // validates the embedding page's identity via the HTTP Referer header
    // (see https://developers.google.com/youtube/iframe_api_reference) and
    // fails with "error 153 / embedder.identity.missing.referrer" without
    // it. Firefox/Gecko's cross-site referrer-trimming strips the referrer
    // to nothing on a third-party iframe that doesn't explicitly opt in via
    // this attribute — Chrome's laxer defaults mask the same gap, which is
    // why this only shows up on stricter/privacy-hardened browsers.
    wrap.innerHTML = `<iframe src="https://www.youtube.com/embed/${encodeURIComponent(entry.videoId)}${musicxEmbedParams()}" title="${escHtml(entry.song)}" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
    const frame = wrap.querySelector('iframe');
    if (frame) frame.addEventListener('load', () => musicxListen(frame));
    return;
  }
  wrap.innerHTML = '<div class="svc-loading">Finding a video…</div>';
  searchMusicxVideo(`${entry.artist} ${entry.song}`).then(results => {
    if (!document.getElementById('musicx-video-' + entry.id)) return; // re-rendered/removed since
    const top = results[0];
    if (!top) { wrap.innerHTML = '<div class="svc-error">No video found — try picking one manually.</div>'; return; }
    entry.videoId = top.id;
    save();
    renderMusicxVideo(entry);
  }).catch(e => {
    wrap.innerHTML = `<div class="svc-error">Could not search for a video: ${escHtml(e.message)}</div>`;
  });
}

// Shared by the video embed search, the "pick a different video" flow, and
// "add a track by this artist" in the explorer — all three just need a
// yt-dlp search result list.
async function searchMusicxVideo(query) {
  const hasBackend = await checkLocalBackend();
  if (!hasBackend) throw new Error('Local backend not reachable');
  const resp = await fetch('/api/audio/search?q=' + encodeURIComponent(query), { signal: AbortSignal.timeout(30000) });
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.error || ('HTTP ' + resp.status));
  return data.results || [];
}

function openMusicxVideoPicker(entry) {
  const el = document.getElementById('musicx-video-picker');
  if (!el) return;
  el.innerHTML = '<div class="svc-loading">Searching…</div>';
  searchMusicxVideo(`${entry.artist} ${entry.song}`).then(results => {
    if (!document.getElementById('musicx-video-picker')) return;
    el.innerHTML = results.length
      ? `<div class="bp-events-list">${results.map(r => `
          <div class="bp-event-row">
            <span class="bp-event-name" title="${escHtml(r.title)}">${escHtml(r.title)}</span>
            <span class="bp-event-message">${escHtml(r.uploader || '')}${r.duration ? ' · ' + escHtml(formatAudioDuration(r.duration)) : ''}</span>
            <button class="btn" data-musicx-pick="${escHtml(r.id)}">Use this</button>
          </div>`).join('')}</div>`
      : '<div class="svc-loading">No results.</div>';
    el.querySelectorAll('[data-musicx-pick]').forEach(btn => {
      btn.onclick = () => {
        entry.videoId = btn.dataset.musicxPick;
        delete entry.replacedFrom; delete MUSICX_NOTES[entry.id]; MUSICX_REPAIR_FAILED.delete(entry.id + ':' + entry.videoId);
        save();
        el.innerHTML = '';
        if (getMusicxSelectedEntry()?.id === entry.id) renderMusicxVideo(entry);
      };
    });
  }).catch(e => { el.innerHTML = `<div class="svc-error">Search failed: ${escHtml(e.message)}</div>`; });
}

function renderMusicxExplorer(favoriteArtist) {
  const wrap = document.getElementById('musicx-explorer-wrap');
  if (!wrap) return;
  const artist = MUSICX_EXPLORE_ARTIST || favoriteArtist;
  const reqId = ++MUSICX_EXPLORE_REQ;
  const drilledIn = !!MUSICX_EXPLORE_ARTIST;

  wrap.innerHTML = `
    <div class="musicx-explorer">
      ${drilledIn ? `<a href="#" id="musicx-explore-back" class="musicx-explore-back">← Back to ${escHtml(favoriteArtist)}</a>` : ''}
      <div class="musicx-explorer-artist">${escHtml(artist)}</div>
      <div class="musicx-links-row" id="musicx-links">
        <span class="svc-loading">Looking up official links…</span>
      </div>
      ${drilledIn ? `
        <div style="margin-top:12px">
          <button class="btn" id="musicx-add-explored">+ Add a track by ${escHtml(artist)}</button>
          <div id="musicx-explore-add-picker"></div>
        </div>
      ` : ''}
      <div class="musicx-panel-title" style="margin-top:16px">Related Artists</div>
      <div class="musicx-similar-list" id="musicx-similar">
        <span class="svc-loading">Loading…</span>
      </div>
    </div>
  `;

  if (drilledIn) {
    document.getElementById('musicx-explore-back').onclick = (e) => {
      e.preventDefault();
      MUSICX_EXPLORE_ARTIST = null;
      renderMusicxExplorer(favoriteArtist);
    };
    document.getElementById('musicx-add-explored').onclick = () => openMusicxAddByArtist(artist);
  }

  fetchMusicxBandInfo(artist).then(info => {
    if (reqId !== MUSICX_EXPLORE_REQ) return; // a newer selection/drill superseded this
    const linksEl = document.getElementById('musicx-links');
    const simEl = document.getElementById('musicx-similar');
    if (info.error) {
      // Not cached (see fetchMusicxBandInfo), so re-selecting this track/artist
      // later tries again instead of being stuck on this forever.
      if (linksEl) linksEl.innerHTML = `<span class="svc-error">Could not look up links right now (${escHtml(info.errorMessage || 'unknown error')}) — select this track again in a moment to retry.</span>`;
      if (simEl) simEl.innerHTML = `<span class="svc-error">${escHtml(info.errorMessage || 'unknown error')}</span>`;
      return;
    }
    if (linksEl) {
      const links = [];
      if (info.homepage) links.push(`<a class="btn" href="${escHtml(info.homepage)}" target="_blank" rel="noopener">🌐 Official site</a>`);
      if (info.youtube) links.push(`<a class="btn" href="${escHtml(info.youtube)}" target="_blank" rel="noopener">▶ YouTube channel</a>`);
      if (info.wiki) links.push(`<a class="btn" href="${escHtml(info.wiki)}" target="_blank" rel="noopener">📖 Wikipedia</a>`);
      linksEl.innerHTML = links.length ? links.join('') : '<span class="svc-loading">No official links found.</span>';
    }
    if (simEl) {
      const list = info.similar || [];
      simEl.innerHTML = list.length
        ? list.map(a => `<span class="musicx-similar-chip" data-musicx-drill="${escHtml(a.name)}">${escHtml(a.name)}</span>`).join('')
        : '<span class="svc-loading">No related artists found.</span>';
      simEl.querySelectorAll('[data-musicx-drill]').forEach(chip => {
        chip.onclick = () => { MUSICX_EXPLORE_ARTIST = chip.dataset.musicxDrill; renderMusicxExplorer(favoriteArtist); };
      });
    }
  });
}

function openMusicxAddByArtist(artist) {
  const el = document.getElementById('musicx-explore-add-picker');
  if (!el) return;
  el.innerHTML = '<div class="svc-loading">Searching…</div>';
  searchMusicxVideo(artist).then(results => {
    if (!document.getElementById('musicx-explore-add-picker')) return;
    el.innerHTML = results.length
      ? `<div class="bp-events-list">${results.map(r => `
          <div class="bp-event-row">
            <span class="bp-event-name" title="${escHtml(r.title)}">${escHtml(r.title)}</span>
            <span class="bp-event-message">${escHtml(r.uploader || '')}${r.duration ? ' · ' + escHtml(formatAudioDuration(r.duration)) : ''}</span>
            <a class="btn" href="https://www.youtube.com/watch?v=${encodeURIComponent(r.id)}" target="_blank" rel="noopener" title="Open on YouTube to preview before adding">▶ Preview</a>
            <button class="btn" data-musicx-add-pick="${escHtml(r.id)}" data-title="${escHtml(r.title)}">Add</button>
          </div>`).join('')}</div>`
      : '<div class="svc-loading">No results.</div>';
    el.querySelectorAll('[data-musicx-add-pick]').forEach(btn => {
      btn.onclick = () => {
        state.musicXplorer.unshift({
          id: uid(), artist, song: btn.dataset.title, album: '',
          videoId: btn.dataset.musicxAddPick, addedAt: Date.now(),
        });
        save();
        toast(`Added "${artist} — ${btn.dataset.title}" to musicXplorer`);
        el.innerHTML = '';
        renderMusicXplorerPage(); // refresh the favorites list in the left panel
      };
    });
  }).catch(e => { el.innerHTML = `<div class="svc-error">${escHtml(e.message)}</div>`; });
}

// MusicBrainz + ListenBrainz lookups now happen server-side (helm_server.py
// GET /api/musicxplorer/bandinfo) — MusicBrainz blocks browser-origin
// requests that can't set a descriptive User-Agent (a header the browser
// itself owns), and ListenBrainz's labs API sends no CORS headers anyway.
// The backend does its own MusicBrainz rate-limit pacing, so this call
// just needs the usual local-backend availability check.
async function fetchMusicxBandInfo(artist) {
  if (artist in MUSICX_BAND_INFO_CACHE) return MUSICX_BAND_INFO_CACHE[artist];
  try {
    const hasBackend = await checkLocalBackend();
    if (!hasBackend) throw new Error('Local backend not reachable');
    const resp = await fetch('/api/musicxplorer/bandinfo?artist=' + encodeURIComponent(artist), { signal: AbortSignal.timeout(20000) });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || ('HTTP ' + resp.status));
    const info = { homepage: data.homepage || null, youtube: data.youtube || null, wiki: data.wiki || null, similar: data.similar || [] };
    // Only cache a lookup that actually completed (found links, or
    // genuinely has none) -- NOT a network/HTTP failure. Caching a
    // throttled/failed lookup as "no links" would strand that artist on a
    // false negative for the rest of the page session — the only way out
    // used to be a full reload, which re-selects track[0] and re-triggers
    // the same problem for every other track.
    MUSICX_BAND_INFO_CACHE[artist] = info;
    return info;
  } catch (e) {
    // Surfaced in the UI (see renderMusicxExplorer) rather than swallowed,
    // so a real failure reason (HTTP status, network block, timeout) is
    // visible without needing devtools open.
    console.error('musicXplorer band-info lookup failed for', artist, e);
    return { homepage: null, youtube: null, wiki: null, similar: [], error: true, errorMessage: e.message };
  }
}
