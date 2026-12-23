const ONTHISDAY_CACHE = { dateKey: null, events: null, ts: 0 };

function renderOnThisDayWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card onthisday-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;

  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#DB61A2"></span>
      <span class="column-title" style="cursor:default">On This Day</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Show another event" data-otd-shuffle="${w.id}">🔀</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="onthisday-body" id="otd-${w.id}">
      <div class="otd-loading">Loading…</div>
    </div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    const shuffleBtn = el.querySelector('[data-otd-shuffle]');
    if (shuffleBtn) shuffleBtn.onclick = (e) => { e.stopPropagation(); loadOnThisDay(w.id, true); };

    loadOnThisDay(w.id, false);
  }, 0);

  return el;
}

async function loadOnThisDay(widgetId, forceReshuffle) {
  const body = document.getElementById('otd-' + widgetId);
  if (!body) return;

  const today = new Date();
  const dateKey = (today.getMonth() + 1) + '-' + today.getDate();
  const cacheStale = ONTHISDAY_CACHE.dateKey !== dateKey || (Date.now() - ONTHISDAY_CACHE.ts > 6 * 60 * 60 * 1000);

  if (cacheStale) {
    body.innerHTML = '<div class="otd-loading">Loading…</div>';
    try {
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const dd = String(today.getDate()).padStart(2, '0');
      const resp = await fetch(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/${mm}/${dd}`, {
        headers: { 'Api-User-Agent': 'Helm-Dashboard/1.0' },
      });
      const data = await resp.json();
      ONTHISDAY_CACHE.dateKey = dateKey;
      ONTHISDAY_CACHE.events = data.events || [];
      ONTHISDAY_CACHE.ts = Date.now();
    } catch (e) {
      body.innerHTML = '<div class="otd-error">Could not load history for today.</div>';
      return;
    }
  }

  const events = ONTHISDAY_CACHE.events || [];
  if (events.length === 0) {
    body.innerHTML = '<div class="otd-error">No events found for today.</div>';
    return;
  }

  const idx = Math.floor(Math.random() * events.length);
  const ev = events[idx];
  const page = ev.pages && ev.pages[0];
  const thumb = page && page.thumbnail && page.thumbnail.source;
  const link = page && page.content_urls && page.content_urls.desktop && page.content_urls.desktop.page;
  const title = page ? page.title.replace(/_/g, ' ') : '';

  body.innerHTML = `
    <div class="otd-year">${ev.year}</div>
    <div class="otd-text">${escHtml(ev.text)}</div>
    ${thumb ? `<img class="otd-thumb" src="${escHtml(thumb)}" alt="" loading="lazy">` : ''}
    ${link ? `<a class="otd-link" href="${escHtml(link)}" target="_blank" rel="noopener">${escHtml(title)} →</a>` : ''}
  `;
}

function renderRandomWikiWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card randomwiki-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;

  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#58A6FF"></span>
      <span class="column-title" style="cursor:default">Random Article</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Get another article" data-wiki-shuffle="${w.id}">↻</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="randomwiki-body" id="rwiki-${w.id}">
      <div class="rwiki-loading">Loading…</div>
    </div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    const shuffleBtn = el.querySelector('[data-wiki-shuffle]');
    if (shuffleBtn) shuffleBtn.onclick = (e) => { e.stopPropagation(); loadRandomWiki(w.id); };

    loadRandomWiki(w.id);
  }, 0);

  return el;
}

async function loadRandomWiki(widgetId) {
  const body = document.getElementById('rwiki-' + widgetId);
  if (!body) return;
  body.innerHTML = '<div class="rwiki-loading">Loading…</div>';
  try {
    const resp = await fetch('https://en.wikipedia.org/api/rest_v1/page/random/summary', {
      headers: { 'Api-User-Agent': 'Helm-Dashboard/1.0' },
    });
    const data = await resp.json();
    const thumb = data.thumbnail && data.thumbnail.source;
    const link = data.content_urls && data.content_urls.desktop && data.content_urls.desktop.page;
    body.innerHTML = `
      ${thumb ? `<img class="rwiki-thumb" src="${escHtml(thumb)}" alt="" loading="lazy">` : ''}
      <div class="rwiki-title">${escHtml(data.title || '')}</div>
      <div class="rwiki-extract">${escHtml(data.extract || '')}</div>
      ${link ? `<a class="rwiki-link" href="${escHtml(link)}" target="_blank" rel="noopener">Read more →</a>` : ''}
    `;
  } catch (e) {
    body.innerHTML = '<div class="rwiki-error">Could not load an article. Try refreshing.</div>';
  }
}

const QUOTE_CACHE = { dateKey: null, quote: null };

function renderComicsWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card comics-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;

  if (!w.comics || w.comics.length === 0) {
    w.comics = [{ type: 'xkcd', label: 'XKCD' }];
  }
  if (typeof w.comicIdx !== 'number') w.comicIdx = 0;

  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#A371F7"></span>
      <span class="column-title" style="cursor:default">Comics</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Manage comics" data-comics-manage="${w.id}">⚙</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="comics-nav">
      <button class="icon-btn" title="Previous comic" data-comics-prev="${w.id}">‹</button>
      <span class="comics-current-label" id="comics-label-${w.id}"></span>
      <button class="icon-btn" title="Next comic" data-comics-next="${w.id}">›</button>
    </div>
    <div class="comics-body" id="comics-${w.id}">
      <div class="comics-loading">Loading…</div>
    </div>
    <div class="comics-manage" id="comics-manage-${w.id}" style="display:none"></div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    el.querySelector('[data-comics-prev]').onclick = () => navigateComics(w.id, -1);
    el.querySelector('[data-comics-next]').onclick = () => navigateComics(w.id, 1);
    el.querySelector('[data-comics-manage]').onclick = () => toggleComicsManage(w.id);

    loadComicsWidget(w.id);
  }, 0);

  return el;
}

function findWidget(widgetId) {
  return state.widgets.find(x => x.id === widgetId);
}

function navigateComics(widgetId, dir) {
  const w = findWidget(widgetId);
  if (!w || !w.comics || w.comics.length === 0) return;
  w.comicIdx = (w.comicIdx + dir + w.comics.length) % w.comics.length;
  save();
  loadComicsWidget(widgetId);
}

async function loadComicsWidget(widgetId) {
  const w = findWidget(widgetId);
  const body = document.getElementById('comics-' + widgetId);
  const label = document.getElementById('comics-label-' + widgetId);
  if (!w || !body) return;
  if (!w.comics || w.comics.length === 0) {
    body.innerHTML = '<div class="comics-empty">No comics configured — click ⚙ to add one.</div>';
    if (label) label.textContent = '';
    return;
  }

  const current = w.comics[w.comicIdx || 0];
  if (label) label.textContent = `${(w.comicIdx || 0) + 1}/${w.comics.length} · ${current.label || current.type}`;
  body.innerHTML = '<div class="comics-loading">Loading…</div>';

  try {
    const hasBackend = await checkLocalBackend();
    if (!hasBackend) {
      body.innerHTML = '<div class="comics-error">Requires the local backend.</div>';
      return;
    }
    const comic = current.type === 'xkcd'
      ? await fetchXkcdComic()
      : await fetchRssComicImage(current.url);
    body.innerHTML = `
      <a href="${escHtml(comic.link || '#')}" target="_blank" rel="noopener">
        <img class="comics-image" src="${escHtml(comic.img)}" alt="${escHtml(comic.alt || comic.title || '')}" title="${escHtml(comic.alt || '')}" loading="lazy">
      </a>
      <div class="comics-title">${escHtml(comic.title || '')}</div>
    `;
  } catch (e) {
    body.innerHTML = `<div class="comics-error">Could not load comic: ${escHtml(e.message)}</div>`;
  }
}

async function fetchXkcdComic() {
  const resp = await fetch('/api/proxy?url=' + encodeURIComponent('https://xkcd.com/info.0.json'), { signal: AbortSignal.timeout(10000) });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const data = await resp.json();
  return { title: data.title, img: data.img, alt: data.alt, link: `https://xkcd.com/${data.num}/` };
}

async function fetchRssComicImage(feedUrl) {
  const resp = await fetch('/api/proxy?url=' + encodeURIComponent(feedUrl), { signal: AbortSignal.timeout(10000) });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const xml = await resp.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'text/xml');
  if (doc.querySelector('parsererror')) throw new Error('Could not parse feed');

  // Deliberately do NOT use parseGenericFeed here — it strips HTML tags from
  // descriptions for News's plain-text rendering, which would destroy the
  // embedded <img> tag comics actually need. Pull the raw content directly.
  const isAtom = doc.querySelector('feed') !== null;
  const latestEntry = isAtom
    ? doc.querySelector('entry')
    : doc.querySelector('item');
  if (!latestEntry) throw new Error('Feed has no entries');

  const title = latestEntry.querySelector('title')?.textContent?.trim() || '';
  const link = isAtom
    ? (latestEntry.querySelector('link[rel="alternate"]')?.getAttribute('href') || latestEntry.querySelector('link')?.getAttribute('href') || '')
    : (latestEntry.querySelector('link')?.textContent?.trim() || '');

  // Try the common places a webcomic's image shows up: content:encoded,
  // description/summary, or an explicit <enclosure>.
  const rawContent =
    latestEntry.getElementsByTagName('content:encoded')[0]?.textContent ||
    latestEntry.querySelector('description')?.textContent ||
    latestEntry.querySelector('summary')?.textContent ||
    latestEntry.querySelector('content')?.textContent || '';

  const imgMatch = rawContent.match(/<img[^>]+src=["']([^"']+)["']/i);
  let img = imgMatch ? imgMatch[1] : '';
  if (!img) {
    const enclosure = latestEntry.querySelector('enclosure[type^="image"]');
    if (enclosure) img = enclosure.getAttribute('url') || '';
  }
  if (!img) throw new Error('No image found in latest entry');

  return { title, img, link };
}

function toggleComicsManage(widgetId) {
  const panel = document.getElementById('comics-manage-' + widgetId);
  if (!panel) return;
  const isOpen = panel.style.display !== 'none';
  if (isOpen) {
    panel.style.display = 'none';
  } else {
    renderComicsManage(widgetId);
    panel.style.display = '';
  }
}

function renderComicsManage(widgetId) {
  const w = findWidget(widgetId);
  const panel = document.getElementById('comics-manage-' + widgetId);
  if (!w || !panel) return;
  const comics = w.comics || [];
  panel.innerHTML = `
    <div class="comics-manage-list">
      ${comics.map((c, i) => `
        <div class="comics-manage-row">
          <span class="comics-manage-label">${escHtml(c.label || c.type)}</span>
          <button class="comics-manage-delete" data-comics-delete="${i}" title="Remove">✕</button>
        </div>
      `).join('') || '<div class="comics-empty">No comics yet</div>'}
    </div>
    <div class="comics-manage-actions">
      <button class="btn" data-comics-add-xkcd="1">+ XKCD</button>
      <button class="btn" data-comics-add-rss="1">+ RSS feed…</button>
    </div>
  `;

  panel.querySelectorAll('[data-comics-delete]').forEach(btn => {
    btn.onclick = () => {
      const idx = parseInt(btn.dataset.comicsDelete);
      w.comics.splice(idx, 1);
      if (w.comicIdx >= w.comics.length) w.comicIdx = Math.max(0, w.comics.length - 1);
      save();
      renderComicsManage(widgetId);
      loadComicsWidget(widgetId);
    };
  });
  panel.querySelector('[data-comics-add-xkcd]').onclick = () => {
    w.comics.push({ type: 'xkcd', label: 'XKCD' });
    save();
    renderComicsManage(widgetId);
    loadComicsWidget(widgetId);
  };
  panel.querySelector('[data-comics-add-rss]').onclick = () => {
    const url = prompt('RSS/Atom feed URL for the comic:');
    if (!url || !url.trim()) return;
    const label = prompt('Label for this comic:', 'Comic') || 'Comic';
    w.comics.push({ type: 'rss', url: url.trim(), label: label.trim() });
    save();
    renderComicsManage(widgetId);
    loadComicsWidget(widgetId);
  };
}
