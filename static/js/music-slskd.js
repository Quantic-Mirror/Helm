// Soulseek search: POST to the queue endpoint, which triggers the drainer.
// Results arrive by mail ~5 minutes later. The UI just confirms the queue.
// Live Soulseek search. POST starts a search in the Helm server, which runs it
// on slskd and ranks the sources. The panel polls until it finishes, then shows
// one card per source with a Download button. Downloads queue in slskd on the
// VPS, and hyperion's Inbox sync copies them over once they finish.
let SLSKD_SEARCH_ID = null;

let SLSKD_POLL_TIMER = null;

let SLSKD_LAST = null;

function setSlskdStatus(text, cls) {
  const status = document.getElementById('slskd-search-status');
  status.style.display = 'block';
  status.textContent = text;
  status.className = cls;
}

async function slskdApi(path, opts = {}) {
  const token = localStorage.getItem('helm_token');
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// The same query also searches your own library (the library index), so you see
// what you already have above the Soulseek results.
let LIBRARY_REQ = 0;

async function searchLibrary(q) {
  const el = document.getElementById('slskd-library');
  const req = ++LIBRARY_REQ;
  el.innerHTML = '<div class="svc-loading">Searching your library…</div>';
  try {
    const data = await slskdApi('/api/search/library?q=' + encodeURIComponent(q));
    if (req !== LIBRARY_REQ) return;  // a newer search replaced this one
    const albums = data.albums || [];
    const body = data.error ? `<div class="svc-error">${escHtml(data.error)}</div>`
      : albums.length ? albums.map(r => {
          const head = `${r.artist} — ${r.album}${r.date ? ' (' + r.date + ')' : ''}`;
          return `<div class="bp-event-row" title="${escHtml(r.tracks.map(t => t.title).join('\n'))}">
            <span class="bp-event-name">${escHtml(head)}</span>
            <span class="bp-event-message">${r.tracks.length} track${r.tracks.length === 1 ? '' : 's'}</span></div>`;
        }).join('')
      : '<div class="svc-loading">Nothing in your library.</div>';
    el.innerHTML = `<div class="slskd-staged-head">In your library</div><div class="bp-events-list">${body}</div>`;
  } catch (e) {
    if (req === LIBRARY_REQ) el.innerHTML = `<div class="svc-error">Library search failed: ${escHtml(e.message)}</div>`;
  }
}

// Discover: click a library artist, see related artists.
let DISCOVER_ARTISTS = null, DISCOVER_SEL = '';

function renderDiscoverArtists() {
  const q = document.getElementById('discover-filter').value.trim().toLowerCase();
  const rows = (DISCOVER_ARTISTS || []).filter(a => !q || a.name.toLowerCase().includes(q));
  document.getElementById('discover-artists').innerHTML = rows.map(a => `
    <div class="bp-event-row discover-artist" data-name="${escHtml(a.name)}" style="cursor:pointer${a.name === DISCOVER_SEL ? ';font-weight:600' : ''}">
      <span class="bp-event-name">${escHtml(a.name)}</span></div>`).join('') || '<div class="svc-loading">No match.</div>';
}

async function loadDiscovery() {
  if (DISCOVER_ARTISTS) return;
  try {
    DISCOVER_ARTISTS = (await slskdApi('/api/audio/discovery')).artists;
    renderDiscoverArtists();
  } catch (e) {
    document.getElementById('discover-status').className = 'svc-error';
    document.getElementById('discover-status').textContent = 'Could not load library: ' + e.message;
  }
}

async function showRelated(name) {
  DISCOVER_SEL = name; renderDiscoverArtists();
  const st = document.getElementById('discover-status');
  const list = document.getElementById('discover-list');
  st.className = 'svc-loading'; st.textContent = `Looking up ${name}…`; list.innerHTML = '';
  try {
    const d = await slskdApi('/api/audio/discovery/related?artist=' + encodeURIComponent(name));
    if (DISCOVER_SEL !== name) return;
    st.textContent = d.related.length ? `Related to ${name}` : `No related artists found for ${name}.`;
    list.innerHTML = '<div class="bp-events-list">' + d.related.map(a => `
      <div class="bp-event-row">
        <span class="bp-event-name"><a href="https://musicbrainz.org/artist/${escHtml(a.mbid)}" target="_blank" rel="noopener">${escHtml(a.name)}</a></span>
        <span class="bp-event-message">${a.owned ? 'in your library' : ''}</span>
        <button class="btn discover-search" data-name="${escHtml(a.name)}">Soulseek</button>
      </div>`).join('') + '</div>';
  } catch (e) {
    if (DISCOVER_SEL !== name) return;
    st.className = 'svc-error'; st.textContent = 'Lookup failed: ' + e.message;
  }
}

// Discover: studio albums by this artist that aren't in the library.
async function showMissing(name) {
  const el = document.getElementById('discover-missing');
  el.innerHTML = '<div class="svc-loading">Checking for missing albums…</div>';
  try {
    const d = await slskdApi('/api/audio/discovery/missing?artist=' + encodeURIComponent(name));
    if (DISCOVER_SEL !== name) return;
    el.innerHTML = `<div class="slskd-staged-head">Missing from your collection (${d.missing.length})</div>`
      + (d.missing.length ? '<div class="bp-events-list">' + d.missing.map(a => `
      <div class="bp-event-row">
        <span class="bp-event-name"><a href="https://musicbrainz.org/release-group/${escHtml(a.mbid)}" target="_blank" rel="noopener">${escHtml(a.title)}</a></span>
        <span class="bp-event-message">${escHtml(a.year)}</span>
        <button class="btn discover-search" data-name="${escHtml(d.artist + ' ' + a.title)}">Soulseek</button>
      </div>`).join('') + '</div>'
        : `<div class="svc-loading">${d.mbid ? 'You have every studio album MusicBrainz lists.' : 'No MusicBrainz match for this artist.'}</div>`);
  } catch (e) {
    if (DISCOVER_SEL === name) el.innerHTML = `<div class="svc-error">Missing-album lookup failed: ${escHtml(e.message)}</div>`;
  }
}

// Soulseek query for an unreadable file, from its path: top folder as the artist
// (underscores -> spaces), filename minus extension and leading track number as the title.
function badQuery(file) {
  const parts = file.split('/');
  const title = parts[parts.length - 1].replace(/\.[^.]+$/, '').replace(/^\s*(\d+\s*[-._)]\s*)+/, '')
    .replace(/^.*-\d+-/, '');  // "Album-01-Title" naming
  const album = parts.length > 2 ? parts[parts.length - 2].replace(/^\[\d{4}\]\s*/, '') : '';
  return `${parts[0].replace(/_/g, ' ')} ${title || album}`.replace(/\s+/g, ' ').trim();
}

// Artist and title of an unreadable file, from its path (same rules as badQuery).
function badParts(file) {
  const parts = file.split('/');
  const title = parts[parts.length - 1].replace(/\.[^.]+$/, '').replace(/^\s*(\d+\s*[-._)]\s*)+/, '').replace(/^.*-\d+-/, '');
  const album = parts.length > 2 ? parts[parts.length - 2].replace(/^\[\d{4}\]\s*/, '') : '';
  return { artist: parts[0].replace(/_/g, ' '), song: title, album };
}

// Album-tag fixes: preview per folder, editable name, nothing written until Apply.
async function loadAlbumFixes() {
  const box = document.getElementById('album-fix-body');
  box.innerHTML = '<div class="svc-loading">Working out album names…</div>';
  try {
    const { fixes } = await slskdApi('/api/audio/library/album-fixes');
    if (!fixes.length) { box.innerHTML = '<div class="svc-loading">Nothing to fix automatically.</div>'; return; }
    const n = fixes.reduce((a, f) => a + f.files.length, 0);
    box.innerHTML = `<div class="slskd-hint">${fixes.length} folders, ${n} files. Only an empty album tag is filled; existing tags are never changed. Names taken from sibling files are pre-checked; names guessed from the folder are not, so check them and edit the name if needed.</div>
      <div class="dup-bar"><button class="btn" id="album-fix-apply">Write checked</button>
      <button class="btn" id="album-fix-all">Check all</button></div>
      ${fixes.map(f => `<label class="dup-group dup-file" style="display:flex">
        <input type="checkbox" class="af-cb"${f.source === 'siblings' ? ' checked' : ''} data-folder="${escHtml(f.folder)}">
        <span>${f.files.length} file${f.files.length > 1 ? 's' : ''} · ${f.source === 'siblings' ? 'from sibling files' : 'from folder name'}</span>
        <input type="text" class="af-name" value="${escHtml(f.album)}" style="min-width:200px">
        <span class="dup-path" title="${escHtml(f.folder)}">${escHtml(f.folder)}</span></label>`).join('')}`;
  } catch (e) { box.innerHTML = `<div class="svc-error">${escHtml(e.message)}</div>`; }
}

// Export the Missing-tags files for MusicBrainz Picard, with how-to.
async function exportForPicard() {
  const box = document.getElementById('picard-help');
  box.innerHTML = '<div class="svc-loading">Writing list…</div>';
  try {
    const r = await slskdApi('/api/audio/library/export-missing-tags', { method: 'POST', body: '{}' });
    const cmd = `xargs -d '\\n' picard < ${r.txt}`;
    box.innerHTML = `<div class="dup-group"><strong>${r.count} files written</strong> to <code>${escHtml(r.dir)}</code>
      (<code>missing-tags.txt</code>, <code>missing-tags.m3u</code>). This is a snapshot: export again after tagging to see what is left.
      <ol style="margin:8px 0 0 18px">
        <li>Install Picard once on hyperion: <code>sudo pacman -S picard</code></li>
        <li>Open the files in Picard: <code>${escHtml(cmd)}</code></li>
        <li>Named tracks (<code>Hey Rosetta</code>, <code>James Taylor</code>…): select them in the left pane, click <b>Cluster</b>, then <b>Lookup</b>. Check the match on the right.</li>
        <li>Files with no useful name (<code>CD track 01.wav</code>): select them and click <b>Scan</b> (AcoustID fingerprint).</li>
        <li>Review the matches. Green means a match, yellow means a partial one. Click <b>Save</b> to write the tags into the files.</li>
        <li>Back here, click <b>Refresh</b>. The library re-reads changed files within about 10 minutes.</li>
      </ol>
      <div class="slskd-hint">In Picard's Options → File naming, leave "Rename files" and "Move files" unticked so it only edits tags, not your folders.</div></div>`;
  } catch (e) { box.innerHTML = `<div class="svc-error">${escHtml(e.message)}</div>`; }
}

// Dates: a year in the folder name, previewed per folder before anything is written.
async function loadDateFixes() {
  const box = document.getElementById('date-fix-body');
  box.innerHTML = '<div class="svc-loading">Looking for years in folder names…</div>';
  try {
    const { fixes } = await slskdApi('/api/audio/library/date-fixes');
    if (!fixes.length) { box.innerHTML = '<div class="svc-loading">No folder names with a usable year.</div>'; return; }
    box.innerHTML = `<div class="slskd-hint">${fixes.length} folders. Only albums where no file has a date are listed, and only an empty date tag is written. Check the year; edit it if the folder name is misleading.</div>
      <div class="dup-bar"><button class="btn" id="date-fix-apply">Write checked</button> <button class="btn" id="date-fix-all">Check all</button></div>
      ${fixes.map(f => `<label class="dup-group dup-file" style="display:flex">
        <input type="checkbox" class="df-cb" checked data-folder="${escHtml(f.folder)}">
        <span>${f.files.length} file${f.files.length > 1 ? 's' : ''}</span>
        <input type="text" class="df-val" value="${escHtml(f.value)}" size="5">
        <span>${escHtml(f.artist)} — ${escHtml(f.album)}</span>
        <span class="dup-path" title="${escHtml(f.folder)}">${escHtml(f.folder)}</span></label>`).join('')}`;
  } catch (e) { box.innerHTML = `<div class="svc-error">${escHtml(e.message)}</div>`; }
}

async function exportNoDate() {
  const box = document.getElementById('date-fix-body');
  box.innerHTML = '<div class="svc-loading">Writing list…</div>';
  try {
    const r = await slskdApi('/api/audio/library/export-nodate', { method: 'POST', body: '{}' });
    const nl = '\\n';
    const beet = `xargs -d '${nl}' -a ${r.txt} -n1 beet -c ~/repos/Helm/scripts/beets-retag.yaml -l ~/.cache/helm/beets-retag.db -d /mnt/SharedStuff/Music import`;
    const pic = `xargs -d '${nl}' -a ${r.txt} picard`;
    box.innerHTML = `<div class="dup-group"><strong>${r.count} album folders</strong> written to <code>${escHtml(r.txt)}</code>
      (albums with no date and no year in the folder name). A snapshot: export again to see what is left.
      <div style="margin-top:8px"><b>Option 1: beets (bulk, hands-off).</b> Retags in place, never moves or renames, and only accepts a very close MusicBrainz match; everything else is skipped untouched:</div>
      <pre style="white-space:pre-wrap">${escHtml(beet)}</pre>
      <div>Run it once, then export again here: the albums beets matched drop off the list. What it skipped is in <code>~/.cache/helm/beets-retag.log</code>.</div>
      <div style="margin-top:8px"><b>Option 2: Picard (manual, for what beets skipped).</b></div>
      <pre style="white-space:pre-wrap">${escHtml(pic)}</pre>
      <div>Select an album, <b>Cluster</b>, <b>Lookup</b>, check the match, <b>Save</b>. In Options → File naming leave rename/move unticked.</div></div>`;
  } catch (e) { box.innerHTML = `<div class="svc-error">${escHtml(e.message)}</div>`; }
}

// Artists without a MusicBrainz ID: look them all up, then pick by hand where the name did not match.
function mbidSection(x) {
  const st = x.states || {};
  const label = { failed: 'no match', unchecked: 'not looked up', resolved: 'found by name', picked: 'picked by you' };
  const row = a => `<div class="bp-event-row"><span class="bp-event-name">${escHtml(a.name)}</span>
    <span class="bp-event-message">${a.songs} songs · ${label[a.state] || a.state}</span>
    ${a.state === 'failed' || a.state === 'picked' ? `<button class="btn mbid-pick" data-name="${escHtml(a.name)}">Pick…</button>` : ''}
    <div class="mbid-cands" style="width:100%"></div></div>`;
  return `<details style="margin:8px 0"${st.failed && st.failed < 25 ? ' open' : ''}>
    <summary><strong>Artists without a MusicBrainz ID</strong> (${x.count})
      <span class="slskd-hint">Discover looks these up by name. ${st.failed || 0} found no match, ${st.unchecked || 0} not looked up yet.</span></summary>
    <div class="dup-bar">
      <button class="btn" id="mbid-resolve-all"${st.unchecked ? '' : ' disabled'}>Look up all ${st.unchecked || 0} remaining</button>
      <span id="mbid-progress" class="slskd-hint"></span></div>
    <div class="bp-events-list">${x.items.map(row).join('') || '<div class="svc-loading">None.</div>'}
      ${x.count > x.items.length ? `<div class="svc-loading">…and ${x.count - x.items.length} more</div>` : ''}</div></details>`;
}

async function mbidResolveAll() {
  const prog = document.getElementById('mbid-progress'), btn = document.getElementById('mbid-resolve-all');
  btn.disabled = true;
  try { await slskdApi('/api/audio/mbid/resolve-all', { method: 'POST', body: '{}' }); } catch (e) { prog.textContent = e.message; return; }
  const tick = async () => {
    try {
      const s = await slskdApi('/api/audio/mbid/status');
      if (s.running) {
        prog.textContent = `Looking up… ${s.done}/${s.total}`;
        setTimeout(tick, 3000);
      } else {
        prog.textContent = s.error ? `Stopped: ${s.error}` : 'Done.';
        loadHealth(true);
      }
    } catch (e) { prog.textContent = e.message; }
  };
  tick();
}

async function mbidShowCandidates(btn) {
  const box = btn.parentElement.querySelector('.mbid-cands');
  box.innerHTML = '<div class="svc-loading">Searching MusicBrainz…</div>';
  try {
    const { candidates } = await slskdApi('/api/audio/mbid/candidates?artist=' + encodeURIComponent(btn.dataset.name));
    box.innerHTML = (candidates.length ? candidates.map(c => `<div class="dup-file">
        <button class="btn mbid-use" data-name="${escHtml(btn.dataset.name)}" data-mbid="${c.mbid}">Use</button>
        <span><strong>${escHtml(c.name)}</strong> <span class="slskd-hint">${escHtml(c.note)} · score ${c.score}</span></span>
        <a href="https://musicbrainz.org/artist/${c.mbid}" target="_blank" rel="noopener">view</a></div>`).join('')
      : '<div class="svc-loading">No candidates.</div>')
      + `<div class="dup-file"><button class="btn mbid-use" data-name="${escHtml(btn.dataset.name)}" data-mbid="">Clear my pick</button></div>`;
  } catch (e) { box.innerHTML = `<div class="svc-error">${escHtml(e.message)}</div>`; }
}

// Duplicates: one card per recording, every copy listed, recommended keeper marked.
function dupSection(x) {
  const card = g => `<div class="dup-group" data-tier="${g.tier}">
    <div><strong>${escHtml(g.artist)} — ${escHtml(g.title)}</strong>
      <span class="slskd-quality">${g.tier === 'safe' ? 'safe to remove' : 'review'}</span></div>
    ${g.files.map(f => `<label class="dup-file${f.keep ? ' dup-keep' : ''}">
      <input type="checkbox" class="dup-cb" value="${escHtml(f.file)}"${!f.keep && g.tier === 'safe' ? ' checked' : ''}${f.keep ? ' disabled' : ''}>
      <span>${f.keep ? 'KEEP' : 'remove?'}</span> <span>${escHtml(f.fmt)} ${f.kbps}k</span>
      <span>${f.complete ? 'complete album' : 'stray / incomplete'}</span>
      <span class="dup-path" title="${escHtml(f.file)}">${escHtml(f.folder)}</span></label>`).join('')}</div>`;
  const note = x.count > x.items.length ? `<div class="svc-loading">…and ${x.count - x.items.length} more (safe ones are listed first)</div>` : '';
  return `<details style="margin:8px 0"><summary><strong>Duplicates</strong> (${x.count})
      <span class="slskd-hint">${x.safe} safe, ${x.review} to review. Files go to .helm-trash in the library, not deleted.</span></summary>
    <div class="dup-bar"><button class="btn" id="dup-apply-checked">Move checked to trash</button>
      <button class="btn" id="dup-apply-safe">Move all ${x.safe} safe ones to trash</button></div>
    ${x.items.map(card).join('') || '<div class="svc-loading">None.</div>'}${note}</details>`;
}

async function dupTrash(payload, label) {
  if (!confirm(label)) return;
  try {
    const r = await slskdApi('/api/audio/library/trash', { method: 'POST', body: JSON.stringify(payload) });
    alert(`Moved ${r.moved} file(s) to ${r.trash}`);
    loadHealth(true);
  } catch (e) { alert('Could not move: ' + e.message); }
}

// Library health: report from the tag index.
let HEALTH_LOADED = false;
async function loadHealth(force) {
  if (HEALTH_LOADED && !force) return;
  const st = document.getElementById('health-status'), body = document.getElementById('health-body');
  st.className = 'svc-loading'; st.textContent = 'Analysing library…';
  try {
    const d = await slskdApi('/api/audio/library/health');
    HEALTH_LOADED = true;
    st.innerHTML = `${d.tracks.toLocaleString()} tracks <button class="btn" id="health-refresh" style="margin-left:8px">Refresh</button>`;
    const sec = (title, x, row, hint) => `<details style="margin:8px 0"${x.count && x.count < 25 ? ' open' : ''}>
      <summary><strong>${title}</strong> (${x.count})${hint ? ` <span class="slskd-hint">${hint}</span>` : ''}</summary>
      <div class="bp-events-list">${x.items.map(row).join('') || '<div class="svc-loading">None.</div>'}
      ${x.count > x.items.length ? `<div class="svc-loading">…and ${x.count - x.items.length} more</div>` : ''}</div></details>`;
    const r = (a, b, search, kbps) => `<div class="bp-event-row"><span class="bp-event-name">${escHtml(a)}</span>
      <span class="bp-event-message">${escHtml(b || '')}</span>${search ? `<button class="btn discover-search" data-name="${escHtml(search)}"${kbps ? ` data-kbps="${kbps}"` : ''}>Soulseek</button>` : ''}</div>`;
    body.innerHTML =
      sec('Low quality', d.low_quality, a => r(`${a.artist} — ${a.album}`, `${a.kbps} kbps, ${a.tracks} tr`, `${a.artist} ${a.album}`, a.kbps), `lossy albums under ${d.low_kbps} kbps`)
      + sec('Incomplete albums', d.incomplete, a => r(`${a.artist} — ${a.album}`, `${a.have}/${a.of}, missing ${a.missing.join(', ')}`, `${a.artist} ${a.album}`))
      + dupSection(d.duplicates)
      + sec('Unreadable files', d.unreadable, x => r(x.file, '', badQuery(x.file)).replace('</div>',
        `<button class="btn bad-redownload" data-file="${escHtml(x.file)}">Re-download</button></div>`), 'corrupt headers. Re-download fetches that one track and swaps it in; Soulseek lets you search by hand')
      + sec('Missing tags', d.untagged, x => r(x.file, 'no ' + x.missing.join(', ')), 'missing artist, title or album. Album-only gaps can be previewed below; fully untagged files need a tagger') .replace('</details>', '<div class="dup-bar"><button class="btn" id="album-fix-open">Preview album-tag fixes…</button> <button class="btn" id="picard-export">Export list for Picard</button></div><div id="picard-help"></div><div id="album-fix-body"></div></details>')
      + sec('Albums with no date', d.no_date, x => r(`${x.artist} — ${x.album}`, ''), 'compilations count once per artist, so this is higher than the folder count')
        .replace('</details>', `<div class="dup-bar"><button class="btn" id="date-fix-open">Preview dates from folder names…</button> <button class="btn" id="nodate-export">Export the rest for Picard / beets</button></div><div id="date-fix-body"></div></details>`)
      + mbidSection(d.no_mbid);
  } catch (e) {
    st.className = 'svc-error'; st.textContent = 'Could not load health report: ' + e.message;
  }
}

async function pollSlskdSearch() {
  const sid = SLSKD_SEARCH_ID;
  if (!sid) return;
  const resultsEl = document.getElementById('slskd-results');
  try {
    const data = await slskdApi(`/api/slskd/search/${encodeURIComponent(sid)}`);
    if (sid !== SLSKD_SEARCH_ID) return; // a newer search has replaced this one
    if (data.status === 'searching') {
      SLSKD_POLL_TIMER = setTimeout(pollSlskdSearch, 3000);
      return;
    }
    if (data.status === 'error') {
      setSlskdStatus(`Search failed: ${data.error}`, 'svc-error');
      return;
    }
    SLSKD_LAST = data;
    if (resultsEl.dataset.searchId !== sid) renderSlskdSearch(data);
    applySlskdPicks(data.picks);
    if (resultsEl.querySelector('.slskd-download-btn[data-pending]')) {
      SLSKD_POLL_TIMER = setTimeout(pollSlskdSearch, 2000);
    }
  } catch (e) {
    setSlskdStatus(`Error loading results: ${e.message}`, 'svc-error');
  }
}

// The filters hide results on the client only, so changing them never searches
// again. A hidden source keeps its real index, so its Download button still
// refers to the right source on the server.
function slskdPassesFilters(o) {
  if (document.getElementById('slskd-hide-busy').checked && !o.hasFreeSlot) return false;
  if (document.getElementById('slskd-hide-locked').checked && o.locked > 0) return false;
  return true;
}

// Low-quality "Soulseek" button: SLSKD_UPGRADE_KBPS is the bitrate you already
// have. Offers are tiered from their quality label (FLAC 16/44.1, MP3 ~320 kbps):
// lossless first, then lossy at 256+ kbps that beats the current one.
let SLSKD_UPGRADE_KBPS = 0;

function slskdOfferTier(o) {
  let best = 0;
  (o.albums || []).forEach(a => {
    const q = (a.quality || '').toUpperCase();
    let t = 0;
    if (/^(FLAC|ALAC|WAV|APE|WV|AIFF?)\b/.test(q)) t = 3;
    else {
      const m = q.match(/~(\d+)\s*KBPS/);
      const k = m ? Number(m[1]) : 0;
      if (k >= 256 && k > SLSKD_UPGRADE_KBPS + 32) t = 2;
    }
    best = Math.max(best, t);
  });
  return best;
}

function renderSlskdSearch(data) {
  SLSKD_LAST = data;
  const resultsEl = document.getElementById('slskd-results');
  const shown = data.offers.filter(slskdPassesFilters);
  if (SLSKD_UPGRADE_KBPS) shown.sort((a, b) => slskdOfferTier(b) - slskdOfferTier(a));  // stable: keeps score order within a tier
  resultsEl.innerHTML = '';
  resultsEl.dataset.searchId = data.searchId;
  if (!shown.length) {
    resultsEl.style.display = 'none';
    setSlskdStatus(data.offers.length
      ? `All ${data.offers.length} source(s) are hidden by the filters above.`
      : `No sources found for “${data.query}”.`, 'svc-warning');
    return;
  }
  const frag = document.createDocumentFragment();
  shown.forEach(o => {
    const card = document.createElement('div');
    card.className = 'slskd-offer-card';
    const tier = SLSKD_UPGRADE_KBPS ? slskdOfferTier(o) : 0;
    if (SLSKD_UPGRADE_KBPS && !tier) card.style.opacity = '0.55';
    const albumsHtml = o.albums.map(a =>
      `<div class="slskd-album">💿 ${escHtml(a.name)} — ${a.tracks} tracks, ${a.size_mb} MB${a.quality ? ` · <span class="slskd-quality">${escHtml(a.quality)}</span>` : ''}</div>`
    ).join('');
    const details = [
      o.score !== undefined && o.score !== null ? `score ${Math.round(o.score)}` : '',
      o.hasFreeSlot ? 'free slot' : 'no free slot',
      o.queueLength != null ? `queue ${o.queueLength}` : '',
      o.locked > 0 ? `${o.locked} locked` : '',
    ].filter(Boolean).join(' · ');
    card.innerHTML = `
      <div class="slskd-offer-header">
        <strong>Source [${o.index}]</strong> ${escHtml(o.username)}${tier ? ` <span class="slskd-quality">${tier === 3 ? 'lossless upgrade' : 'better bitrate'}</span>` : ''}
        <span class="slskd-score">${escHtml(details)}</span>
      </div>
      <div class="slskd-offer-albums">${albumsHtml}</div>
      <button class="btn slskd-download-btn" data-index="${o.index}">Download this source</button>
    `;
    frag.appendChild(card);
  });
  resultsEl.appendChild(frag);
  applySlskdPicks(data.picks);
  resultsEl.style.display = 'block';
  const ups = SLSKD_UPGRADE_KBPS ? shown.filter(o => slskdOfferTier(o)).length : 0;
  const upNote = SLSKD_UPGRADE_KBPS ? ` ${ups} beat your ${SLSKD_UPGRADE_KBPS} kbps copy (FLAC first, then 256+ kbps); the rest are dimmed.` : '';
  setSlskdStatus(`${shown.length} of ${data.offers.length} source(s) for “${data.query}”.${upNote} Downloads go to the Inbox when they finish.`, ups || !SLSKD_UPGRADE_KBPS ? 'svc-ok' : 'svc-warning');
}

// Show each pick's outcome on its button. A button stays marked pending until
// the server has a result for it, and pollSlskdSearch keeps polling while any
// button is pending.
function applySlskdPicks(picks) {
  document.querySelectorAll('#slskd-results .slskd-download-btn').forEach(btn => {
    const p = picks[btn.dataset.index];
    if (p && p.state === 'starting') {
      btn.disabled = true;
      btn.dataset.pending = '1';
      btn.textContent = 'Starting…';
      return;
    }
    if (!p) return;
    delete btn.dataset.pending;
    if (p.state === 'queued') {
      btn.disabled = true;
      btn.className = 'btn slskd-download-btn done';
      btn.textContent = `Queued from ${p.username} (${p.files} files)`;
    } else {
      btn.disabled = false;
      btn.textContent = 'Download this source';
      setSlskdStatus(`Download failed: ${(p.notes || []).join('; ') || 'no source could be queued'}`, 'svc-error');
    }
  });
}

// The staging list: every download started from the panel or from a favorite,
// with its status. Clearing an entry only removes it from this list; the
// download itself carries on.
function renderSlskdStaged(entries) {
  const el = document.getElementById('slskd-staged');
  if (!el) return;
  if (!entries.length) {
    el.innerHTML = '<div class="svc-loading">Nothing staged yet.</div>';
    return;
  }
  el.innerHTML = entries.map(e => {
    const what = e.kind === 'track'
      ? `${e.artist || ''} — ${e.title || ''}`
      : (e.album || e.query || '');
    const detail = e.kind === 'track'
      ? 'track'
      : `album · ${(e.files || []).length} files`;
    const counts = e.fileCounts
      ? Object.entries(e.fileCounts).map(([k, v]) => `${v} ${k}`).join(', ') : '';
    const err = e.error ? `<div class="slskd-album">${escHtml(e.error)}</div>` : '';
    return `
      <div class="slskd-staged-row">
        <span class="slskd-status slskd-status-${escHtml(e.status)}">${escHtml(e.status)}</span>
        <div class="slskd-staged-info">
          <strong>${escHtml(what)}</strong>
          <span class="slskd-score">from ${escHtml(e.username || '—')} · ${escHtml(detail)}${counts ? ' · ' + escHtml(counts) : ''}</span>
          ${err}
        </div>
        <button class="icon-btn danger" data-staged-remove="${escHtml(e.id)}" title="Clear from list">✕</button>
      </div>`;
  }).join('');
}

async function refreshSlskdStaged() {
  try {
    const data = await slskdApi('/api/slskd/staging');
    // Auto-clear sources from search results when downloads finish (synced)
    const resultsEl = document.getElementById('slskd-results');
    if (resultsEl && SLSKD_LAST) {
      const syncedIndices = new Set();
      for (const e of data.entries) {
        if (e.status === 'synced' && e.searchIndex && e.searchId === SLSKD_SEARCH_ID) {
          syncedIndices.add(e.searchIndex);
        }
      }
      if (syncedIndices.size > 0) {
        // Remove the source cards for synced downloads
        resultsEl.querySelectorAll('.slskd-offer-card').forEach(card => {
          const btn = card.querySelector('.slskd-download-btn');
          if (btn && syncedIndices.has(parseInt(btn.dataset.index, 10))) {
            card.remove();
          }
        });
        // If all sources are gone, hide the results container
        if (!resultsEl.querySelector('.slskd-offer-card')) {
          resultsEl.style.display = 'none';
        }
      }
    }
    renderSlskdStaged(data.entries);
  } catch (e) {
    // Leave the last list up; the next tick tries again.
  }
}

// Send a favorited track or its album to the Soulseek queue.
async function sendMusicxToSoulseek(entry, kind) {
  try {
    await slskdApi('/api/slskd/send', {
      method: 'POST',
      body: JSON.stringify({ artist: entry.artist, song: entry.song, album: entry.album || '', kind })
    });
    toast(`Sent to Soulseek: ${kind === 'album' ? (entry.album || entry.song) : entry.song}. See Downloads in the Soulseek tab.`);
    refreshSlskdStaged();
  } catch (err) {
    toast(`Soulseek: ${err.message}`);
  }
}
