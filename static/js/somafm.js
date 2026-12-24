// Scrapes SomaFM's own songhistory.html rather than a station-side API —
// SomaFM doesn't publish one, and this page already contains everything
// needed (current track + recent history) in a small, stable table. Fetched
// through fetchViaProxy() (same helper News/Feeds/the article reader use)
// since somafm.com doesn't send CORS headers. Each track's grab button
// sends the track to Soulseek with sendMusicxToSoulseek(), the same path the
// favorites use, so there's one download code path to maintain.
// stream mount) to make it selectable from the widget. streamUrl is File1
// from https://somafm.com/<id>.pls (SomaFM publishes these precisely so
// third-party apps can play the live stream directly — no station-side API
// or auth needed); historyUrl is that same station's songhistory.html.
const SOMAFM_STATIONS = {
  indiepop: {
    name: 'Indie Pop Rocks',
    historyUrl: 'https://somafm.com/indiepop/songhistory.html',
    streamUrl: 'https://ice2.somafm.com/indiepop-128-mp3',
  },
  seventies: {
    name: 'Left Coast 70s',
    historyUrl: 'https://somafm.com/seventies/songhistory.html',
    streamUrl: 'https://ice2.somafm.com/seventies-128-mp3',
  },
};

const SOMAFM_DEFAULT_STATION = 'indiepop';

const SOMAFM_POLL_MS = 90 * 1000;

const SOMAFM_TIMERS = {};

let SOMAFM_AUDIO = null;              // shared <audio> element, created lazily on first play

let SOMAFM_PLAYING = false;           // whether the live stream is currently playing

let SOMAFM_PLAYING_STATION = null;    // which station id SOMAFM_AUDIO is tuned to

// Keyed by widget id, not station — two widgets on the same station still
// get independent "have I already notified for this track" tracking, same
// as SOMAFM_TIMERS. Deliberately NOT part of `state`/`w` — this is
// per-session bookkeeping to dedupe notifications across polls, not a
// setting worth syncing across devices. undefined for a given widgetId
// means "first render since the widget mounted" — used to suppress firing
// a notification for whatever was already playing when the page loaded.
const SOMAFM_LAST_NOTIFIED = {};

// Keyed by station id so multiple Now Playing widgets on different stations
// don't clobber each other's history. Still shared across widgets on the
// *same* station (including the Lyrics widget, which always uses the
// default station) so having several open at once doesn't double the scrape
// traffic to songhistory.html (fetchViaProxy()'s fallback path hits public,
// rate-limit-sensitive CORS proxies). Short freshness window, not "forever"
// — this genuinely changes as songs change, unlike the art/lyrics caches
// below which key on an (artist, song) pair that never changes once fetched.
const SOMAFM_TRACKS_FRESH_MS = 20 * 1000;

const SOMAFM_TRACKS_CACHE = {};         // station id → { tracks, ts }

const SOMAFM_TRACKS_FETCH_PROMISE = {}; // station id → in-flight promise, same de-dupe pattern as BACKEND_CHECK_PROMISE

async function fetchSomaFMTracks(station = SOMAFM_DEFAULT_STATION) {
  const cached = SOMAFM_TRACKS_CACHE[station];
  if (cached && Date.now() - cached.ts < SOMAFM_TRACKS_FRESH_MS) {
    return cached.tracks;
  }
  if (SOMAFM_TRACKS_FETCH_PROMISE[station]) return SOMAFM_TRACKS_FETCH_PROMISE[station];
  SOMAFM_TRACKS_FETCH_PROMISE[station] = (async () => {
    const html = await fetchViaProxy(SOMAFM_STATIONS[station].historyUrl);
    const tracks = parseSomaFMHistory(html);
    if (!tracks.length) throw new Error('No tracks found on the page');
    SOMAFM_TRACKS_CACHE[station] = { tracks, ts: Date.now() };
    return tracks;
  })();
  try { return await SOMAFM_TRACKS_FETCH_PROMISE[station]; }
  finally { delete SOMAFM_TRACKS_FETCH_PROMISE[station]; }
}

// Keyed by "artist::song" — an (artist, song) pair's art doesn't change,
// so no TTL, unlike SOMAFM_TRACKS_CACHE above which must expire.
const SOMAFM_ART_CACHE = {}; // "artist::song" (lowercased) → url string | null

async function fetchSomaFMArtwork(artist, song) {
  const key = `${artist}::${song}`.toLowerCase().trim();
  if (key in SOMAFM_ART_CACHE) return SOMAFM_ART_CACHE[key];
  try {
    const resp = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(artist + ' ' + song)}&entity=song&limit=1`,
      { signal: AbortSignal.timeout(8000) }
    );
    const data = await resp.json();
    const raw = data.results && data.results[0] && data.results[0].artworkUrl100;
    const url = raw ? raw.replace('100x100bb', '300x300bb') : null; // upsize, standard iTunes convention
    SOMAFM_ART_CACHE[key] = url;
    return url;
  } catch (e) {
    SOMAFM_ART_CACHE[key] = null; // don't retry every poll for a track with no match
    return null;
  }
}

// Lyrics for a specific song don't change over time either, so (like
// SOMAFM_ART_CACHE) this has no TTL — but unlike art, a network/parse
// failure here is NOT cached, since that's transient and worth retrying,
// whereas a confirmed "no lyrics found" is a stable fact about the song.
const SOMAFM_LYRICS_CACHE = {}; // "artist::song" → { lyrics: string|null }

async function fetchSomaFMLyrics(artist, song) {
  const key = `${artist}::${song}`.toLowerCase().trim();
  if (key in SOMAFM_LYRICS_CACHE) return SOMAFM_LYRICS_CACHE[key];
  try {
    const resp = await fetch(
      `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(song)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    const data = await resp.json(); // 404 still returns a JSON body, e.g. {"error":"No lyrics found"}
    const result = { lyrics: data.lyrics || null };
    SOMAFM_LYRICS_CACHE[key] = result;
    return result;
  } catch (e) {
    return { lyrics: null };
  }
}

// Saved widgets from before station switching existed have no `station`
// field — fall back to the original hardcoded station rather than breaking.
function getSomaFMWidgetStation(w) {
  return (w.station && SOMAFM_STATIONS[w.station]) ? w.station : SOMAFM_DEFAULT_STATION;
}

function renderSomaFMWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card somafm-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;
  const station = getSomaFMWidgetStation(w);
  const stationOptions = Object.entries(SOMAFM_STATIONS).map(([id, s]) =>
    `<option value="${id}"${id === station ? ' selected' : ''}>SomaFM: ${escHtml(s.name)}</option>`
  ).join('');
  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#FFA657"></span>
      <select class="column-title" style="cursor:pointer" data-somafm-station="${w.id}" title="Switch station">${stationOptions}</select>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn${w.notify ? ' active' : ''}" title="${w.notify ? 'Desktop notifications on track change: on' : 'Desktop notifications on track change: off'}" data-somafm-notify="${w.id}">${w.notify ? '🔔' : '🔕'}</button>
        <button class="icon-btn" title="Refresh now" data-somafm-refresh="${w.id}">↻</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="somafm-body" id="somafm-${w.id}">
      <div class="somafm-loading">Loading…</div>
    </div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    el.querySelector('[data-somafm-notify]').onclick = (e) => {
      e.stopPropagation();
      toggleSomaFMNotify(w, e.currentTarget);
    };

    el.querySelector('[data-somafm-refresh]').onclick = (e) => {
      e.stopPropagation();
      loadSomaFMWidget(w.id);
      resetSomaFMPollTimer(w.id); // so the next auto-poll doesn't fire seconds later
    };

    el.querySelector('[data-somafm-station]').onclick = (e) => e.stopPropagation();
    el.querySelector('[data-somafm-station]').onchange = (e) => {
      w.station = e.target.value;
      save();
      loadSomaFMWidget(w.id);
      setSomaFMRadioStation(w.id, w.station);
      resetSomaFMPollTimer(w.id);
    };

    loadSomaFMWidget(w.id);
    resetSomaFMPollTimer(w.id);
  }, 0);

  return el;
}

function resetSomaFMPollTimer(widgetId) {
  clearInterval(SOMAFM_TIMERS[widgetId]);
  SOMAFM_TIMERS[widgetId] = setInterval(() => loadSomaFMWidget(widgetId), SOMAFM_POLL_MS);
}

// Opt-in per widget (persisted in w.notify, like w.station) rather than a
// global setting — someone running two SomaFM widgets might only care about
// one of them. Requesting permission has to happen from this click handler
// specifically; browsers reject Notification.requestPermission() calls that
// aren't triggered by a direct user gesture.
function toggleSomaFMNotify(w, btn) {
  if (typeof Notification === 'undefined') {
    toast('This browser does not support desktop notifications.');
    return;
  }
  if (w.notify) {
    w.notify = false;
    save();
    btn.classList.remove('active');
    btn.title = 'Desktop notifications on track change: off';
    btn.textContent = '🔕'; // the state cue that actually reads — most browsers render
                            // full-color emoji ignoring CSS `color`, so .active alone is invisible
    return;
  }
  if (Notification.permission === 'denied') {
    toast('Notifications are blocked for this site — check your browser\'s site permissions.');
    return;
  }
  const enable = () => {
    w.notify = true;
    save();
    btn.classList.add('active');
    btn.title = 'Desktop notifications on track change: on';
    btn.textContent = '🔔';
    // Suppress a notification for whatever's already showing as "Now
    // Playing" — only future track changes should fire one. Reads the same
    // cache renderSomaFMBody() does rather than scraping the rendered DOM.
    const station = getSomaFMWidgetStation(w);
    const cached = SOMAFM_TRACKS_CACHE[station];
    const now = cached && (cached.tracks.find(t => t.isNow) || cached.tracks[0]);
    if (now) SOMAFM_LAST_NOTIFIED[w.id] = somaFMTrackKey(now);
  };
  if (Notification.permission === 'granted') { enable(); return; }
  Notification.requestPermission().then(perm => { if (perm === 'granted') enable(); });
}

// Shared identity key for "is this the same track as last time" comparisons
// — used both when seeding SOMAFM_LAST_NOTIFIED (toggleSomaFMNotify) and
// when checking for a change (renderSomaFMBody), so the two never drift out
// of sync with each other.
function somaFMTrackKey(track) {
  return track.artist + ' — ' + track.song;
}

// Fires a desktop notification via the browser's native Notification API —
// on Linux this routes through whatever the OS notification daemon is (e.g.
// KDE Plasma's), with zero server-side involvement needed. That matters
// specifically here: helm_server.py runs on the VPS, not the user's desktop,
// so there is no way for the *server* to ever trigger a desktop popup —
// this only works because it's the browser tab (running locally) that does
// it, not helm_server.py.
function notifySomaFMTrackChange(track, stationName, widgetId) {
  try {
    new Notification(`${track.artist} — ${track.song}`, {
      body: `Now playing on SomaFM: ${stationName}`,
      tag: 'helm-somafm-' + widgetId, // replaces this widget's previous popup instead of stacking
    });
  } catch (e) {
    // Notification can throw in odd embedding contexts — a missed popup
    // isn't worth breaking widget rendering over.
  }
}

// Table layout (as of 2026): a header row (td.boldblue cells), separator
// rows (single <td colspan="5"> holding a spacer image), track rows
// (<td>time</td><td>artist link</td><td>song</td><td>album link</td><td></td>),
// and break rows (<td>time</td><td colspan="4">Break / Station ID</td>).
// The currently playing track is the first track row and has "(Now)"
// appended to its time cell.
function parseSomaFMHistory(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const rows = doc.querySelectorAll('#playinc table tr');
  const tracks = [];
  rows.forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length < 2) return;               // separator row
    if (tds[0].classList.contains('boldblue')) return; // header row
    if (tds[1].hasAttribute('colspan')) return; // "Break / Station ID" row

    const rawTime = tds[0].textContent.replace(/ /g, ' ').trim();
    const isNow = /\(now\)/i.test(rawTime);
    const time = rawTime.replace(/\(now\)/i, '').trim();
    const artist = tds[1].textContent.trim();
    const song = (tds[2] && tds[2].textContent.trim()) || '';
    const album = (tds[3] && tds[3].textContent.trim()) || '';
    if (!artist || !song) return;
    tracks.push({ time, artist, song, album, isNow });
  });
  return tracks;
}

async function loadSomaFMWidget(widgetId) {
  const body = document.getElementById('somafm-' + widgetId);
  if (!body) { clearInterval(SOMAFM_TIMERS[widgetId]); return; }
  const w = (state.widgets || []).find(x => x.id === widgetId);
  const station = w ? getSomaFMWidgetStation(w) : SOMAFM_DEFAULT_STATION;
  try {
    const tracks = await fetchSomaFMTracks(station);
    // If the currently-playing track is on this widget's skip list, jump
    // stations instead of rendering it — switchSomaFMAwayFromBlockedArtist()
    // already re-triggers loadSomaFMWidget() for the new station itself.
    if (w && switchSomaFMAwayFromBlockedArtist(w, tracks)) return;
    renderSomaFMBody(widgetId, tracks, station);
  } catch (e) {
    body.innerHTML = `<div class="somafm-error">Could not load song history.<br><small>${escHtml(e.message)}</small></div>`;
  }
}

// Hardcoded "never play this artist" list, checked on every poll
// (loadSomaFMWidget, every SOMAFM_POLL_MS) against whatever songhistory.html
// currently reports as playing. Both spellings of the band's name are listed
// since SomaFM's own history page isn't consistent about which one it uses.
const SOMAFM_BLOCKED_ARTISTS = ['The National', 'National, The', 'Matt Berninger'];

const SOMAFM_BLOCKED_FALLBACK_STATION = 'seventies';

// Returns true (and switches w.station) if the track songhistory.html just
// reported for this widget matches the blocked-artist list — false
// otherwise. Guards against switching to the fallback station and then
// bouncing straight back: once on the fallback, this is a no-op until the
// widget is pointed at the trigger station again.
function switchSomaFMAwayFromBlockedArtist(w, tracks) {
  const oldStation = getSomaFMWidgetStation(w);
  if (oldStation === SOMAFM_BLOCKED_FALLBACK_STATION) return false;
  const now = tracks.find(t => t.isNow) || tracks[0];
  if (!now) return false;
  const hit = SOMAFM_BLOCKED_ARTISTS.find(name => now.artist.toLowerCase().includes(name.toLowerCase()));
  if (!hit) return false;

  w.station = SOMAFM_BLOCKED_FALLBACK_STATION;
  save();
  const select = document.querySelector(`[data-somafm-station="${w.id}"]`);
  if (select) select.value = w.station;
  toast(`"${now.artist}" is on the skip list — switched to ${SOMAFM_STATIONS[w.station].name}`);

  loadSomaFMWidget(w.id);
  setSomaFMRadioStation(w.id, w.station); // best-effort: follows the host speaker too, same as a manual station change
  resetSomaFMPollTimer(w.id);

  // Follow the switch in the browser tab too, if this widget's old station
  // is literally what's playing there right now — otherwise the card would
  // show the fallback station while the hated band keeps playing in the tab.
  if (SOMAFM_PLAYING && SOMAFM_PLAYING_STATION === oldStation) {
    toggleSomaFMPlayback(w.station);
  }
  return true;
}

function renderSomaFMBody(widgetId, tracks, station) {
  const body = document.getElementById('somafm-' + widgetId);
  if (!body) return;

  const now = tracks.find(t => t.isNow) || tracks[0];
  const history = tracks.filter(t => t !== now).slice(0, 6);

  // Desktop notification on track change, opt-in per widget (see
  // toggleSomaFMNotify). SOMAFM_LAST_NOTIFIED[widgetId] === undefined means
  // this is the first render since the widget mounted — seed it without
  // firing, so opening/reloading the dashboard never pops a notification
  // for whatever was already playing.
  const nowKey = somaFMTrackKey(now);
  if (nowKey !== SOMAFM_LAST_NOTIFIED[widgetId]) {
    const w = (state.widgets || []).find(x => x.id === widgetId);
    if (w && w.notify && SOMAFM_LAST_NOTIFIED[widgetId] !== undefined) {
      notifySomaFMTrackChange(now, SOMAFM_STATIONS[station].name, widgetId);
    }
    SOMAFM_LAST_NOTIFIED[widgetId] = nowKey;
  }

  const grabBtn = (t, cls) => `
    <button class="${cls}" data-somafm-grab title="Send &quot;${escHtml(t.artist)} — ${escHtml(t.song)}&quot; to Soulseek"
      data-artist="${escHtml(t.artist)}" data-song="${escHtml(t.song)}">⬇</button>`;

  // Only offered on the currently-playing track (not history rows) — see
  // addToMusicXplorer() in the MUSICXPLORER PAGE section.
  const musicxBtn = (t) => `
    <button class="btn somafm-musicx-btn" data-somafm-musicx title="Add &quot;${escHtml(t.artist)} — ${escHtml(t.song)}&quot; to musicXplorer"
      data-artist="${escHtml(t.artist)}" data-song="${escHtml(t.song)}" data-album="${escHtml(t.album || '')}">⭐</button>`;

  // SOMAFM_AUDIO is a single shared <audio> element (only one stream can
  // play in a browser tab at once), so "is playing" is only true for the
  // one widget/station SOMAFM_PLAYING_STATION currently points at — every
  // other station's card shows a plain play icon regardless of SOMAFM_PLAYING.
  const isThisPlaying = SOMAFM_PLAYING && SOMAFM_PLAYING_STATION === station;
  const playIcon = isThisPlaying ? '⏸' : '▶';
  // Clicking tunes into the live stream, not this specific track — there's
  // no way to "replay" a moment from a live radio feed, only listen to
  // whatever's airing right now (which, if this row still says the same
  // song, happens to be this one).
  const playTitle = isThisPlaying ? 'Pause live stream' : `Play live stream (${SOMAFM_STATIONS[station].name})`;

  body.innerHTML = `
    <div class="somafm-now-label">Now Playing</div>
    <div class="somafm-now-track">
      <img class="somafm-art somafm-art-empty" id="somafm-art-${widgetId}" alt="" />
      <div class="somafm-now-info" data-somafm-playtoggle="${station}" title="${escHtml(playTitle)}">
        <div class="somafm-now-song"><span class="somafm-play-icon">${playIcon}</span>${escHtml(now.song)}</div>
        <div class="somafm-now-artist">${escHtml(now.artist)}</div>
        ${now.album ? `<div class="somafm-now-album">${escHtml(now.album)}</div>` : ''}
      </div>
      ${grabBtn(now, 'btn somafm-grab-btn')}
      ${musicxBtn(now)}
    </div>
    ${history.length ? `
      <div class="somafm-history">
        ${history.map(t => `
          <div class="somafm-history-row">
            <span class="somafm-history-time">${escHtml(t.time)}</span>
            <span class="somafm-history-track">${escHtml(t.artist)} — ${escHtml(t.song)}</span>
            ${grabBtn(t, 'icon-btn')}
          </div>
        `).join('')}
      </div>
    ` : ''}
    <div class="somafm-radio-ctrl" id="somafm-radio-${widgetId}">
      <span class="somafm-radio-label">Checking speaker…</span>
    </div>
    <a class="somafm-link" href="${SOMAFM_STATIONS[station].historyUrl}" target="_blank" rel="noopener">Full song history ↗</a>
  `;

  body.querySelectorAll('[data-somafm-grab]').forEach(btn => {
    btn.onclick = () => sendMusicxToSoulseek({ artist: btn.dataset.artist, song: btn.dataset.song, album: '' }, 'track');
  });
  body.querySelectorAll('[data-somafm-musicx]').forEach(btn => {
    btn.onclick = () => addToMusicXplorer(btn.dataset.artist, btn.dataset.song, btn.dataset.album);
  });
  body.querySelector('[data-somafm-playtoggle]').onclick = (e) => toggleSomaFMPlayback(e.currentTarget.dataset.somafmPlaytoggle);
  loadSomaFMRadioStatus(widgetId);

  // Resolved asynchronously so artwork lookup latency never blocks showing
  // the track name itself.
  fetchSomaFMArtwork(now.artist, now.song).then(url => {
    const img = document.getElementById('somafm-art-' + widgetId);
    if (!img) return; // widget may have been removed/re-rendered by now
    if (url) { img.src = url; img.classList.remove('somafm-art-empty'); }
    else { img.classList.add('somafm-art-empty'); }
  });
}

function toggleSomaFMPlayback(station) {
  const stationName = SOMAFM_STATIONS[station].name;

  // Switching to a different station than whatever's currently loaded: tear
  // down the old <audio> element and start fresh rather than repointing
  // .src on a live/buffering stream.
  if (SOMAFM_AUDIO && SOMAFM_PLAYING_STATION !== station) {
    SOMAFM_AUDIO.pause();
    SOMAFM_AUDIO = null;
  }

  if (!SOMAFM_AUDIO) {
    SOMAFM_PLAYING_STATION = station;
    SOMAFM_AUDIO = new Audio(SOMAFM_STATIONS[station].streamUrl);
    SOMAFM_AUDIO.preload = 'none';
    SOMAFM_AUDIO.addEventListener('playing', () => { SOMAFM_PLAYING = true; updateSomaFMPlayIcons(); });
    SOMAFM_AUDIO.addEventListener('pause', () => { SOMAFM_PLAYING = false; updateSomaFMPlayIcons(); });
    SOMAFM_AUDIO.addEventListener('error', () => {
      SOMAFM_PLAYING = false;
      updateSomaFMPlayIcons();
      toast(`Could not play the ${stationName} stream`);
    });
  }

  if (SOMAFM_AUDIO.paused) {
    updateSomaFMPlayIcons('…', station); // immediate feedback while the stream buffers
    SOMAFM_AUDIO.play().catch(() => {
      SOMAFM_PLAYING = false;
      updateSomaFMPlayIcons();
      toast(`Could not play the ${stationName} stream`);
    });
  } else {
    SOMAFM_AUDIO.pause();
    // This is a live stream, not an on-demand file: pausing leaves whatever
    // was already buffered sitting in the element, so a later play() would
    // resume that stale buffered audio instead of rejoining live — which is
    // exactly what makes the track title (driven by polling songhistory.html)
    // drift out of sync with what's actually playing. Tear the element down
    // so the next play click (see `if (!SOMAFM_AUDIO)` above) builds a fresh
    // one and reconnects at the live edge.
    SOMAFM_AUDIO = null;
  }
}

// Each [data-somafm-playtoggle] card carries its own station id, so this
// recomputes every card's icon/title independently against the single
// shared SOMAFM_PLAYING_STATION rather than assuming one global state.
// forceIcon/forceStation give the clicked card immediate "buffering"
// feedback without flipping icons on other stations' cards.
function updateSomaFMPlayIcons(forceIcon, forceStation) {
  document.querySelectorAll('[data-somafm-playtoggle]').forEach(el => {
    const station = el.dataset.somafmPlaytoggle;
    const isThisPlaying = SOMAFM_PLAYING && station === SOMAFM_PLAYING_STATION;
    const icon = (forceIcon && station === forceStation) ? forceIcon : (isThisPlaying ? '⏸' : '▶');
    const iconEl = el.querySelector('.somafm-play-icon');
    if (iconEl) iconEl.textContent = icon;
    el.title = isThisPlaying ? 'Pause live stream' : `Play live stream (${SOMAFM_STATIONS[station].name})`;
  });
}

// Controls the always-on background player on the audio host (soma-radio.service,
// mpv) via audio_grabber_server.py's new radio/status + radio/control
// routes, proxied through the same /api/audio/* tunnel the radio uses.
// Deliberately a separate control from toggleSomaFMPlayback()
// above -- that one plays through *this browser tab*; this one plays
// through the host's own speakers regardless of whether any browser is open.
let AUDIO_HOST_LABEL = 'audio host';

async function loadSomaFMRadioStatus(widgetId) {
  const el = document.getElementById('somafm-radio-' + widgetId);
  if (!el) return;

  // Populate AUDIO_HOST_LABEL from /api/config if available
  try {
    const cfgResp = await fetch('/api/config', { signal: AbortSignal.timeout(2000) });
    if (cfgResp.ok) {
      const cfg = await cfgResp.json();
      if (cfg.audio_url) {
        const u = new URL(cfg.audio_url);
        AUDIO_HOST_LABEL = u.hostname;
      }
    }
  } catch (e) { /* use default */ }

  try {
    const resp = await fetch('/api/audio/radio/status', { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    renderSomaFMRadioCtrl(widgetId, data.running, data.station);
  } catch (e) {
    el.innerHTML = `<span class="somafm-radio-label">Speaker status unavailable</span>`;
  }
}

// Pushes the widget's selected station to the always-on host speaker so it
// follows the same dropdown (see SOMA_STATIONS in audio_grabber_server.py,
// a necessary duplicate of SOMAFM_STATIONS since frontend/backend share no
// runtime). Best-effort: most setups don't have the audio host speaker
// wired up at all, so a failure here shouldn't interrupt the browser-side
// station switch, which already happened by the time this is called.
async function setSomaFMRadioStation(widgetId, station) {
  try {
    const resp = await fetch('/api/audio/radio/station', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ station }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await resp.json();
    if (!data.ok) toast('Could not switch the speaker: ' + (data.message || 'unknown error'));
  } catch (e) { /* speaker likely not configured on this deployment */ }
  loadSomaFMRadioStatus(widgetId);
}

function renderSomaFMRadioCtrl(widgetId, running, station) {
  const el = document.getElementById('somafm-radio-' + widgetId);
  if (!el) return;
  const stationName = station && SOMAFM_STATIONS[station] ? SOMAFM_STATIONS[station].name : null;
  el.innerHTML = `
    <span class="somafm-radio-dot${running ? ' somafm-radio-dot-on' : ''}"></span>
    <span class="somafm-radio-label">Speaker (${AUDIO_HOST_LABEL})${stationName ? ' — ' + escHtml(stationName) : ''}: ${running ? 'On' : 'Off'}</span>
    <button class="btn somafm-radio-btn" data-somafm-radio-action="${running ? 'stop' : 'start'}">${running ? 'Turn off' : 'Turn on'}</button>
  `;
  el.querySelector('[data-somafm-radio-action]').onclick = async (e) => {
    const btn = e.currentTarget;
    const action = btn.dataset.somafmRadioAction;
    btn.disabled = true;
    btn.textContent = action === 'start' ? 'Turning on…' : 'Turning off…';
    try {
      const resp = await fetch('/api/audio/radio/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await resp.json();
      toast(data.ok ? `Speaker ${action === 'start' ? 'on' : 'off'}` : `Failed: ${data.message}`);
    } catch (err) {
      toast('Speaker control failed: ' + err.message);
    }
    setTimeout(() => loadSomaFMRadioStatus(widgetId), 1500);
  };
}

// Separate widget from the Now Playing one above, sharing only
// fetchSomaFMTracks() (see the de-dupe comment near SOMAFM_TRACKS_CACHE) so
// having both on the dashboard at once doesn't double-scrape songhistory.html.
// Lyrics come from api.lyrics.ovh, confirmed CORS-open and free/keyless —
// coverage is inconsistent for lesser-known indie tracks (this is an indie
// station), hence the "not found" fallback with a manual search link below.
const LYRICS_TIMERS = {};

const LYRICS_LAST_TRACK = {}; // widgetId -> "artist::song" currently rendered, so a poll that finds the same song still playing skips re-rendering (avoids resetting scroll position on long lyrics)

function renderLyricsWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card lyrics-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;
  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#39C5CB"></span>
      <span class="column-title" style="cursor:default">SomaFM Lyrics</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Refresh now" data-lyrics-refresh="${w.id}">↻</button>
        <button class="icon-btn" title="Pop out into its own window" data-lyrics-popout="${w.id}">⧉</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="lyrics-body" id="lyrics-${w.id}"><div class="lyrics-loading">Loading…</div></div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    el.querySelector('[data-lyrics-refresh]').onclick = (e) => {
      e.stopPropagation();
      loadLyricsWidget(w.id, true); // force: bypass the same-song skip below, since the user explicitly asked to refresh
      clearInterval(LYRICS_TIMERS[w.id]);
      LYRICS_TIMERS[w.id] = setInterval(() => loadLyricsWidget(w.id), SOMAFM_POLL_MS);
    };

    // window.open() must fire synchronously inside the click handler (not
    // after an await) or popup blockers will silently swallow it.
    el.querySelector('[data-lyrics-popout]').onclick = (e) => {
      e.stopPropagation();
      window.open('lyrics-popout.html', 'helm-lyrics-popout', 'width=420,height=560,resizable=yes');
    };

    loadLyricsWidget(w.id);
    clearInterval(LYRICS_TIMERS[w.id]);
    LYRICS_TIMERS[w.id] = setInterval(() => loadLyricsWidget(w.id), SOMAFM_POLL_MS);
  }, 0);

  return el;
}

async function loadLyricsWidget(widgetId, force) {
  const body = document.getElementById('lyrics-' + widgetId);
  if (!body) { clearInterval(LYRICS_TIMERS[widgetId]); return; }
  try {
    const tracks = await fetchSomaFMTracks();
    const now = tracks.find(t => t.isNow) || tracks[0];
    const trackKey = `${now.artist}::${now.song}`.toLowerCase();
    if (!force && trackKey === LYRICS_LAST_TRACK[widgetId]) return; // same song still playing -- don't touch the DOM/scroll position
    LYRICS_LAST_TRACK[widgetId] = trackKey;
    const { lyrics } = await fetchSomaFMLyrics(now.artist, now.song);
    renderLyricsBody(widgetId, now, lyrics);
  } catch (e) {
    body.innerHTML = `<div class="lyrics-error">Could not load current track.<br><small>${escHtml(e.message)}</small></div>`;
  }
}

function renderLyricsBody(widgetId, now, lyrics) {
  const body = document.getElementById('lyrics-' + widgetId);
  if (!body) return;
  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(now.artist + ' ' + now.song + ' lyrics')}`;
  body.innerHTML = `
    <div class="lyrics-track-label">${escHtml(now.song)} — ${escHtml(now.artist)}</div>
    ${lyrics
      ? `<pre class="lyrics-text">${escHtml(lyrics)}</pre>`
      : `<div class="lyrics-notfound">No lyrics found for this track.<br><a href="${searchUrl}" target="_blank" rel="noopener">Search for lyrics ↗</a></div>`}
  `;
}

function renderQuoteWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card quote-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;

  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#3FB950"></span>
      <span class="column-title" style="cursor:default">Quote of the Day</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Send to Wiki" data-send-quote-wiki="${w.id}">📓</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="quote-body" id="quote-${w.id}">
      <div class="quote-loading">Loading…</div>
    </div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    // Add click handler for the Send to Wiki button
    const sendWikiBtn = el.querySelector(`[data-send-quote-wiki="${w.id}"]`);
    if (sendWikiBtn) {
      sendWikiBtn.onclick = (e) => { 
        e.stopPropagation(); 
        sendQuoteToWiki(w.id); 
      };
    }

    loadQuoteOfTheDay(w.id);
  }, 0);

  return el;
}

async function loadQuoteOfTheDay(widgetId) {
  const body = document.getElementById('quote-' + widgetId);
  if (!body) return;

  const today = new Date();
  const dateKey = today.getFullYear() + '-' + (today.getMonth() + 1) + '-' + today.getDate();

  if (QUOTE_CACHE.dateKey === dateKey && QUOTE_CACHE.quote) {
    renderQuoteHtml(body, QUOTE_CACHE.quote);
    return;
  }

  body.innerHTML = '<div class="quote-loading">Loading…</div>';
  try {
    const hasBackend = await checkLocalBackend();
    if (!hasBackend) {
      body.innerHTML = '<div class="quote-error">Requires the local backend to fetch (avoids CORS restrictions on the free quote API).</div>';
      return;
    }
    const proxyUrl = '/api/proxy?url=' + encodeURIComponent('https://zenquotes.io/api/today');
    const resp = await fetch(proxyUrl, { signal: AbortSignal.timeout(10000) });
    const data = await resp.json();
    const entry = Array.isArray(data) ? data[0] : data;
    if (!entry || !entry.q) throw new Error('Unexpected response format');

    const quote = { text: entry.q, author: entry.a || 'Unknown' };
    QUOTE_CACHE.dateKey = dateKey;
    QUOTE_CACHE.quote = quote;
    renderQuoteHtml(body, quote);
  } catch (e) {
    body.innerHTML = `<div class="quote-error">Could not load today's quote.<br><small>${escHtml(e.message)}</small></div>`;
  }
}

function renderQuoteHtml(body, quote) {
  body.innerHTML = `
    <div class="quote-text">“${escHtml(quote.text)}”</div>
    <div class="quote-author">— ${escHtml(quote.author)}</div>
    <a class="quote-attribution" href="https://zenquotes.io/" target="_blank" rel="noopener">Quotes provided by ZenQuotes.io</a>
  `;
}

function sendQuoteToWiki(widgetId) {
  const quoteEl = document.getElementById('quote-' + widgetId);
  if (!quoteEl) return;
  
  // Extract the quote text and author from the current display
  const quoteText = quoteEl.querySelector('.quote-text');
  const quoteAuthor = quoteEl.querySelector('.quote-author');
  
  if (!quoteText || !quoteAuthor) {
    toast('Could not extract quote data.');
    return;
  }
  
  // Extract text and author from the displayed elements
  const text = quoteText.textContent.replace(/^“|”$/g, '').trim();
  const author = quoteAuthor.textContent.replace(/^— /, '').trim();
  
  // Send to LeafWiki
  fetch('/api/quote/send-to-wiki', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: text,
      author: author,
    }),
  }).then(r => r.json().then(data => ({ ok: r.ok, data }))).then(({ ok, data }) => {
    if (!ok || !data.ok) throw new Error((data && data.message) || 'request failed');
    toast('✓ Quote sent to Favorite Quotes in the wiki');
  }).catch(err => {
    toast(`Could not send to wiki: ${err.message}`);
  });
}
