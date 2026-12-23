// Recent indie-pop albums, fetched from /api/releases (MusicBrainz, cached
// server-side). One fetch per Music tab visit, cached in-page so re-switching
// sections doesn't re-request. Set to null to force a refetch.
let RELEASES_CACHE_DATA = null;

let RELEASES_LOADING = false;

// Stable key for a release across refreshes. artist_id + title is what
// identifies the release-group; the date is deliberately excluded because a
// release can have its date corrected after publication, which would otherwise
// resurrect a card the user already dismissed. artist_id is always present
// (the backend requires it to resolve links), so this is safe to key on.
function releaseKey(r) {
  return `${r.artist_id || ''}|${(r.title || '').toLowerCase()}`;
}

// Dismissed + saved releases live in synced state, not in RELEASES_CACHE_DATA.
// The cache is rebuilt from MusicBrainz every 6h and re-pulls cards the user has
// already dealt with, so "don't show me this again" cannot be stored there.
function dismissedReleaseKeys() {
  if (!Array.isArray(state.releasesDismissed)) state.releasesDismissed = [];
  return state.releasesDismissed;
}

function savedReleases() {
  if (!Array.isArray(state.releasesSaved)) state.releasesSaved = [];
  return state.releasesSaved;
}

function dismissRelease(key) {
  const list = dismissedReleaseKeys();
  if (list.includes(key)) return;
  list.push(key);
  save();
}

function undismissRelease(key) {
  state.releasesDismissed = dismissedReleaseKeys().filter(k => k !== key);
  save();
}

function isReleaseSaved(key) {
  return savedReleases().some(s => s && s.key === key);
}

// Saving also dismisses: a saved card has been dealt with, so leaving it in
// the feed just means dismissing it twice. Undo-capable via undoSaveRelease().
function saveRelease(r) {
  const key = releaseKey(r);
  if (isReleaseSaved(key)) return;
  savedReleases().unshift({
    key,
    // artist_id must be carried, not just folded into `key`: releaseCardHTML
    // renders a saved card, and re-deriving the key from the stored fields
    // would produce "|title" (no artist_id) and stop matching `key` -- which
    // silently breaks Undo, since it filters both lists by that key.
    artist_id: r.artist_id || '',
    title: r.title || '',
    artist: r.artist || '',
    date: r.date || '',
    type: r.type || '',
    tags: r.tags || [],
    cover: r.cover || null,
    youtube: r.youtube || null,
    bandcamp: r.bandcamp || null,
    homepage: r.homepage || null,
    soundcloud: r.soundcloud || null,
    discogs: r.discogs || null,
    savedAt: Date.now(),
  });
  if (!dismissedReleaseKeys().includes(key)) state.releasesDismissed.push(key);
  save();
}

function undoSaveRelease(key) {
  state.releasesSaved = savedReleases().filter(s => s && s.key !== key);
  undismissRelease(key);   // back into the feed where it came from
  save();
}

// Bandcamp is a listen link like YouTube; homepage is not. Both get shown, but
// with different affordance so "go hear something" is one click for either.
const RELEASE_LINK_ORDER = [
  ['youtube',      '▶ YouTube',    'Watch on YouTube'],
  ['bandcamp',     '🎧 Bandcamp',  'Listen on Bandcamp'],
  ['homepage',     '🌐 Site',      'Official site'],
  ['soundcloud',   '🔊 SoundCloud','Listen on SoundCloud'],
  ['discogs',      '💿 Discogs',   'Discogs entry'],
];

function releaseDateLabel(date) {
  // MusicBrainz dates are usually ISO (2026-09-04) but are sometimes just a
  // year (2026) or year-month (2026-09) -- those are less precise, so show them
  // as-is rather than inventing a day that isn't in the data.
  if (!date) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const d = new Date(date + 'T00:00:00');
    if (!isNaN(d)) return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  }
  if (/^\d{4}-\d{2}$/.test(date)) {
    const d = new Date(date + '-01T00:00:00');
    if (!isNaN(d)) return d.toLocaleDateString([], { year: 'numeric', month: 'long' }) + ' (month unknown)';
  }
  if (/^\d{4}$/.test(date)) return date + ' (year only)';
  return date;
}

function releaseLinksHTML(r) {
  return RELEASE_LINK_ORDER
    .filter(([key]) => r[key])
    .map(([key, label, title]) =>
      `<a class="release-link" href="${escHtml(r[key])}" target="_blank" rel="noopener noreferrer" title="${escHtml(title)}">${label}</a>`)
    .join('');
}

// Shared card markup for both the feed and the saved list. `actions` differs:
// the feed offers Save + Dismiss, the saved list offers Undo. Built as a
// function (not two template literals) so a saved card can never drift out of
// sync with the live one it was made from.
function releaseCardHTML(r, actions) {
  const links = releaseLinksHTML(r);
  // Trust a stored key over re-deriving one. A saved entry already carries the
  // exact key it was filed under; recomputing it from possibly-reduced fields
  // is how Undo stops matching its own row.
  const key = r.key || releaseKey(r);
  const cover = r.cover
    ? `<img class="release-cover" src="${escHtml(r.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : '<div class="release-cover release-cover-none">♪</div>';
  const tags = (r.tags || []).map(t => `<span class="release-tag">${escHtml(t)}</span>`).join('');
  return `<div class="release-card" data-release-key="${escHtml(key)}">
    ${cover}
    <div class="release-info">
      <div class="release-artist">${escHtml(r.artist)}</div>
      <div class="release-title">${escHtml(r.title)}</div>
      <div class="release-sub">${escHtml(releaseDateLabel(r.date))}${r.type ? ' · ' + escHtml(r.type) : ''}</div>
      ${tags ? `<div class="release-tags">${tags}</div>` : ''}
      <div class="release-links">${links || '<span class="release-nolink">no public link</span>'}</div>
      ${actions || ''}
    </div>
  </div>`;
}

// Bind the per-card buttons. Delegated from #releases-list rather than bound
// per card, so re-rendering never leaves handlers pointing at detached nodes.
function bindReleaseActions(listEl) {
  listEl.querySelectorAll('[data-release-save]').forEach(btn => {
    btn.onclick = () => {
      const card = btn.closest('.release-card');
      const r = (RELEASES_CACHE_DATA.releases || []).find(x => releaseKey(x) === card.dataset.releaseKey);
      if (!r) return;
      saveRelease(r);
      renderReleases();
      toast(`Saved "${r.artist} — ${r.title}"`);
    };
  });
  listEl.querySelectorAll('[data-release-dismiss]').forEach(btn => {
    btn.onclick = () => {
      const card = btn.closest('.release-card');
      const r = (RELEASES_CACHE_DATA.releases || []).find(x => releaseKey(x) === card.dataset.releaseKey);
      dismissRelease(card.dataset.releaseKey);
      renderReleases();
      if (r) toast(`Dismissed "${r.artist} — ${r.title}"`);
    };
  });
  listEl.querySelectorAll('[data-release-soulseek]').forEach(btn => {
    btn.onclick = async () => {
      const key = btn.dataset.releaseSoulseek;
      const pool = [...((RELEASES_CACHE_DATA && RELEASES_CACHE_DATA.releases) || []), ...savedReleases()];
      const r = pool.find(x => (x.key || releaseKey(x)) === key);
      if (!r) return;
      btn.disabled = true;
      try {
        await slskdApi('/api/slskd/send', {
          method: 'POST',
          body: JSON.stringify({ artist: r.artist, song: r.title, album: r.title, kind: 'album' })
        });
        toast(`Sent "${r.artist} — ${r.title}" to Soulseek. See Downloads in the Soulseek tab.`);
      } catch (e) {
        toast(`Soulseek: ${e.message}`);
      }
      btn.disabled = false;
    };
  });
  listEl.querySelectorAll('[data-release-undo]').forEach(btn => {
    btn.onclick = () => {
      const key = btn.closest('.release-card').dataset.releaseKey;
      undoSaveRelease(key);
      renderReleases();
      toast('Moved back to releases');
    };
  });
}

function renderReleases() {
  const listEl = document.getElementById('releases-list');
  const statusEl = document.getElementById('releases-status');
  if (!listEl || !statusEl) return;

  const data = RELEASES_CACHE_DATA;
  if (!data) {
    statusEl.textContent = 'Loading recent releases…';
    statusEl.className = 'svc-loading';
    listEl.innerHTML = '';
    return;
  }

  // Saved items live in synced state, so render them even when the fetch
  // failed -- a card you deliberately saved shouldn't vanish because
  // MusicBrainz is briefly unreachable (or this browser has no token).
  const saved = savedReleases();
  const savedHtml = () => saved.length
    ? '<div class="release-group">Saved</div>' + saved.map(s =>
        releaseCardHTML(s, `<div class="release-actions">
          <button class="release-act" data-release-undo="${escHtml(s.key)}" title="Remove from saved and put back in the releases list">↩ Undo</button>
          <button class="release-act" data-release-soulseek="${escHtml(s.key)}" title="Queue this album from the best Soulseek source">⬇ Soulseek</button>
        </div>`)).join('')
    : '';

  // An error is NOT an empty list. Rendering "no releases found" for a 401 or
  // a failed fetch reads as "indie pop is dead" and hides the real fault —
  // the usual cause is this browser having no Helm access token set.
  if (data.error) {
    statusEl.className = 'svc-error';
    statusEl.innerHTML = `Could not load releases: ${escHtml(data.error)}`
      + (String(data.status) === '401'
          ? ' — this browser may need the Helm access token (Profile menu → Access token).'
          : '');
    listEl.innerHTML = savedHtml();
    bindReleaseActions(listEl);
    return;
  }

  const allRels = data.releases || [];
  if (!allRels.length) {
    statusEl.textContent = 'No releases found in the last 120 days. MusicBrainz only lists what has been tagged, so quiet months are normal.';
    statusEl.className = 'svc-loading';
    listEl.innerHTML = '';
    return;
  }

  // Dismissed cards are filtered out of the FEED but kept in state, so the
  // 6-hourly cache rebuild can't resurrect them.
  const dismissed = dismissedReleaseKeys();
  const rels = allRels.filter(r => !dismissed.includes(releaseKey(r)));
  const withLinks = rels.filter(r => RELEASE_LINK_ORDER.some(([k]) => r[k])).length;

  // 'stale' means the server served cached data and is refreshing behind it --
  // say so rather than implying the data is freshly fetched.
  statusEl.className = 'releases-meta';
  const hidden = dismissed.length;
  statusEl.innerHTML = `${rels.length} shown of ${allRels.length} in the last 120 days &middot; ` +
    `${withLinks} with a listen link &middot; ` +
    (hidden ? `${hidden} dismissed &middot; ` : '') +
    `${saved.length} saved &middot; updated ${escHtml(data.updated || '?')}` +
    (data.stale ? ' <span class="releases-stale">(refreshing…)</span>' : '') +
    ` &middot; via <a href="https://musicbrainz.org/" target="_blank" rel="noopener">MusicBrainz</a>`;

  const feedActions = key => `
    <div class="release-actions">
      <button class="release-act" data-release-save="${escHtml(key)}" title="Save to your saved releases and remove from this list">★ Save</button>
      <button class="release-act" data-release-soulseek="${escHtml(key)}" title="Queue this album from the best Soulseek source">⬇ Soulseek</button>
      <button class="release-act release-act-dismiss" data-release-dismiss="${escHtml(key)}" title="Remove; won't come back">✕ Dismiss</button>
    </div>`;

  let html = '';
  if (saved.length) html += savedHtml();
  if (rels.length) {
    html += '<div class="release-group">Recent</div>';
    html += rels.map(r => releaseCardHTML(r, feedActions(releaseKey(r)))).join('');
  }
  if (!rels.length && !saved.length) {
    html = '<div class="release-exhausted">That\'s everything from the last 120 days — you\'ve cleared the list. '
         + 'New releases appear here as they get tagged on MusicBrainz, typically one or two a week.</div>';
  }
  listEl.innerHTML = html;
  bindReleaseActions(listEl);
}

async function fetchReleases(force) {
  if (force) RELEASES_CACHE_DATA = null;
  if (RELEASES_CACHE_DATA || RELEASES_LOADING) { renderReleases(); return; }
  RELEASES_LOADING = true;
  try {
    const resp = await fetch('/api/releases', { signal: AbortSignal.timeout(20000) });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw Object.assign(new Error(body.error || ('HTTP ' + resp.status)), { status: resp.status });
    RELEASES_CACHE_DATA = body;
  } catch (e) {
    // Keep the status so renderReleases() can distinguish 401 (no token in this
    // browser) from a genuine upstream failure.
    RELEASES_CACHE_DATA = { releases: [], error: e.message, status: e.status };
  } finally {
    RELEASES_LOADING = false;
    renderReleases();
  }
}

function updateMusicSectionChrome() {
  const counts = { favorites: (state.musicXplorer || []).length };
  Object.keys(MUSIC_SECTION_BODY_IDS).forEach(key => {
    const active = key === MUSIC_ACTIVE_TAB;
    const btn = document.querySelector(`.music-tab-btn[data-music-section="${key}"]`);
    if (btn) {
      btn.classList.toggle('active', active);
      const countEl = btn.querySelector('.music-tab-count');
      if (countEl) countEl.textContent = (key in counts && counts[key]) ? ` (${counts[key]})` : '';
    }
    const body = document.getElementById(MUSIC_SECTION_BODY_IDS[key]);
    if (body) body.classList.toggle('active', active);
  });
}

function formatAudioDuration(secs) {
  if (secs === null || secs === undefined) return '';
  secs = Math.round(secs);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
