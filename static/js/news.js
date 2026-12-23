function ensureNewsSources() {
  if (!state.newsSources) state.newsSources = [];
}

let currentReaderUrl = null;

async function openReader(url, title) {
  currentReaderUrl = url;
  document.getElementById('reader-overlay').classList.add('open');
  document.getElementById('reader-original-link').href = url;
  document.getElementById('reader-loading').style.display = '';
  document.getElementById('reader-loading').textContent = 'Loading article…';
  document.getElementById('reader-content').style.display = 'none';

  try {
    const html = await fetchViaProxy(url);
    const article = extractReadableContent(html, url);

    document.getElementById('reader-title').textContent = article.title || title || '(untitled)';
    document.getElementById('reader-meta').textContent = article.byline
      ? `${article.byline} · ${new URL(url).hostname.replace('www.', '')}`
      : new URL(url).hostname.replace('www.', '');
    document.getElementById('reader-text').innerHTML = article.contentHtml || '<p>Could not extract article text. Try "Open original" above.</p>';

    document.getElementById('reader-loading').style.display = 'none';
    document.getElementById('reader-content').style.display = '';
  } catch(err) {
    document.getElementById('reader-loading').textContent =
      `Could not load this article (${err.message}). Try "Open original" above.`;
  }
}

function closeReader() {
  document.getElementById('reader-overlay').classList.remove('open');
  currentReaderUrl = null;
}

function extractReadableContent(html, baseUrl) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  // Title: prefer <h1>, fall back to <title>
  const title = doc.querySelector('h1')?.textContent?.trim()
             || doc.querySelector('title')?.textContent?.trim()
             || '';

  // Byline: common patterns across blog platforms
  const byline = doc.querySelector('[rel="author"], .author, .byline, [itemprop="author"]')
    ?.textContent?.trim()?.slice(0, 100) || '';

  // Strip elements that are never article content
  doc.querySelectorAll('script, style, nav, header, footer, aside, form, iframe, noscript, .ad, .ads, .advertisement, .social-share, .comments, .related-posts, .newsletter-signup').forEach(el => el.remove());

  // Score every block-level container by paragraph density + text length.
  // This is the core of basic readability heuristics: real article bodies
  // tend to have many <p> tags with substantial text and few links per
  // paragraph (nav/sidebar content is link-heavy, low on actual prose).
  const candidates = [...doc.querySelectorAll('article, main, div, section')];
  let best = null, bestScore = 0;

  for (const el of candidates) {
    const paragraphs = el.querySelectorAll('p');
    if (paragraphs.length < 2) continue;

    let textLen = 0, linkTextLen = 0;
    paragraphs.forEach(p => {
      const t = p.textContent || '';
      textLen += t.length;
      p.querySelectorAll('a').forEach(a => { linkTextLen += (a.textContent || '').length; });
    });
    if (textLen === 0) continue;

    const linkDensity = linkTextLen / textLen;
    if (linkDensity > 0.5) continue; // too link-heavy to be article body (nav/sidebar)

    const score = textLen * (1 - linkDensity) + paragraphs.length * 25;
    if (score > bestScore) { bestScore = score; best = el; }
  }

  if (!best) {
    // Fallback: just grab all <p> tags in document order
    const allParagraphs = [...doc.querySelectorAll('p')]
      .filter(p => (p.textContent || '').trim().length > 40);
    if (allParagraphs.length === 0) return { title, byline, contentHtml: '' };
    const wrapper = doc.createElement('div');
    allParagraphs.forEach(p => wrapper.appendChild(p.cloneNode(true)));
    best = wrapper;
  }

  // Clean up the chosen container: remove remaining nav-like noise,
  // resolve relative image/link URLs against the article's base URL,
  // strip inline styles/classes/ids that could leak the source site's CSS.
  const clone = best.cloneNode(true);
  clone.querySelectorAll('script, style, .ad, .ads, .social-share, .newsletter-signup, button').forEach(el => el.remove());
  clone.querySelectorAll('[class]').forEach(el => el.removeAttribute('class'));
  clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
  clone.querySelectorAll('[style]').forEach(el => el.removeAttribute('style'));

  clone.querySelectorAll('img[src]').forEach(img => {
    try { img.src = new URL(img.getAttribute('src'), baseUrl).href; } catch {}
    img.removeAttribute('srcset'); // avoid broken relative srcsets
    img.loading = 'lazy';
  });
  clone.querySelectorAll('a[href]').forEach(a => {
    try { a.href = new URL(a.getAttribute('href'), baseUrl).href; } catch {}
    a.target = '_blank';
    a.rel = 'noopener';
  });

  // Final gate before this HTML is assigned to innerHTML in openReader():
  // drop every element/attribute not on the allow-list (kills inline event
  // handlers, javascript: URLs, <script>/<svg>/<iframe> that slipped through).
  sanitizeFragment(clone);

  return { title, byline, contentHtml: clone.innerHTML };
}

function parseGenericFeed(xml, fallbackTitle) {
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

  const isAtom = doc.querySelector('feed') !== null;

  if (isAtom) {
    const title = get(doc, 'feed > title') || fallbackTitle;
    const link  = getA(doc, 'feed > link[rel="alternate"]', 'href')
               || getA(doc, 'feed > link', 'href') || '';
    const entries = [...doc.getElementsByTagName('entry')];
    const items = entries.map(e => {
      const itemLink = getA(e, 'link[rel="alternate"]', 'href') || getA(e, 'link', 'href');
      const desc = get(e, 'summary') || get(e, 'content') || '';
      return {
        title:   get(e, 'title') || '(no title)',
        link:    itemLink,
        pubDate: get(e, 'published') || get(e, 'updated'),
        desc:    desc.replace(/<[^>]+>/g, '').slice(0, 200),
      };
    }).filter(v => v.link);
    return { title, link, items };
  } else {
    // RSS 2.0
    const channelTitle = get(doc, 'channel > title') || fallbackTitle;
    const channelLink  = get(doc, 'channel > link') || '';
    const items = [...doc.getElementsByTagName('item')].map(it => {
      const desc = get(it, 'description') || '';
      return {
        title:   get(it, 'title') || '(no title)',
        link:    get(it, 'link') || getA(it, 'guid', 'isPermaLink') ? get(it, 'guid') : get(it, 'link'),
        pubDate: get(it, 'pubDate') || get(it, 'dc\\:date') || '',
        desc:    desc.replace(/<[^>]+>/g, '').slice(0, 200),
      };
    }).filter(v => v.link);
    return { title: channelTitle, link: channelLink, items };
  }
}

async function resolveNewsFeedUrl(input) {
  input = input.trim();
  // Already looks like a feed URL
  if (/\.(xml|rss|atom)(\?|$)/i.test(input) || /\/(feed|rss|atom)\/?(\?|$)/i.test(input)) {
    return input;
  }
  // Try fetching the page and look for a <link rel="alternate" type="application/rss+xml">
  try {
    const html = await fetchViaProxy(input);
    const m = html.match(/<link[^>]+type=["']application\/(rss|atom)\+xml["'][^>]+href=["']([^"']+)["']/i)
           || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+type=["']application\/(rss|atom)\+xml["']/i);
    if (m) {
      const href = m[2] && m[2].startsWith('http') ? m[2] : (m[1] && m[1].startsWith('http') ? m[1] : null);
      const found = href || m[2] || m[1];
      if (found) {
        // Resolve relative URLs against the original input
        try { return new URL(found, input).href; } catch { return found; }
      }
    }
  } catch {}
  // Common fallback paths
  const base = input.replace(/\/$/, '');
  const guesses = ['/feed', '/rss', '/rss.xml', '/feed.xml', '/atom.xml', '/index.xml'];
  for (const g of guesses) {
    try {
      const candidate = base + g;
      const xml = await fetchViaProxy(candidate);
      if (xml && (xml.includes('<rss') || xml.includes('<feed'))) return candidate;
    } catch {}
  }
  return null;
}

async function addNewsSource() {
  const input = prompt(
    'Paste an RSS/Atom feed URL, or a site URL to auto-detect its feed:\n\n' +
    'Examples:\n' +
    '  https://example.com/feed/        ← direct feed URL\n' +
    '  https://example.com               ← site URL, will auto-detect'
  );
  if (!input || !input.trim()) return;
  ensureNewsSources();
  const status = document.getElementById('news-status');
  status.textContent = 'Resolving feed…';

  let feedUrl = input.trim();
  if (!/\.(xml|rss|atom)(\?|$)/i.test(feedUrl) && !/\/(feed|rss|atom)\/?(\?|$)/i.test(feedUrl)) {
    const resolved = await resolveNewsFeedUrl(feedUrl);
    if (resolved) feedUrl = resolved;
    else {
      status.textContent = '';
      const fallback = prompt('Could not auto-detect a feed on that page.\n\nPlease paste the direct RSS/Atom feed URL instead:');
      if (!fallback || !fallback.trim()) return;
      feedUrl = fallback.trim();
    }
  }

  if (state.newsSources.find(s => s.url === feedUrl)) {
    toast('Source already added'); status.textContent = ''; return;
  }

  const id = uid();
  state.newsSources.push({ id, url: feedUrl, addedAt: Date.now() });
  save();
  status.textContent = '';
  renderNews();
}

function getSortedNewsSources() {
  const mode = state.settings.newsSortMode || 'manual';
  const sources = [...state.newsSources];
  if (mode === 'alpha') {
    sources.sort((a, b) => {
      const nameA = NEWS_CACHE[a.id]?.title || a.url;
      const nameB = NEWS_CACHE[b.id]?.title || b.url;
      return nameA.localeCompare(nameB);
    });
  } else if (mode === 'recent') {
    sources.sort((a, b) => {
      const latestA = NEWS_CACHE[a.id]?.items?.[0]?.pubDate || '';
      const latestB = NEWS_CACHE[b.id]?.items?.[0]?.pubDate || '';
      return new Date(latestB) - new Date(latestA);
    });
  }
  return sources;
}

function renderNews() {
  ensureNewsSources();

  const sortSel = document.getElementById('news-sort');
  if (sortSel) sortSel.value = state.settings.newsSortMode || 'manual';

  document.querySelectorAll('.news-view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === newsViewMode));
  document.getElementById('news-grid').style.display     = newsViewMode === 'cards'    ? '' : 'none';
  document.getElementById('news-timeline').style.display = newsViewMode === 'timeline' ? '' : 'none';

  if (state.newsSources.length === 0) {
    const empty = `<div style="grid-column:1/-1;text-align:center;padding:60px 20px;color:var(--text-dim);font-size:13px">
      No news sources yet.<br><br>Click <strong style="color:var(--text)">+ Add Source</strong> and paste an RSS feed URL or a site URL.
    </div>`;
    document.getElementById('news-grid').innerHTML = empty;
    document.getElementById('news-timeline').innerHTML = empty;
    return;
  }

  if (newsViewMode === 'cards') {
    renderNewsCards();
  } else {
    renderNewsTimeline();
  }
}

function renderNewsCards() {
  const grid = document.getElementById('news-grid');
  grid.innerHTML = '';
  const sorted = getSortedNewsSources();
  const manualMode = (state.settings.newsSortMode || 'manual') === 'manual';

  sorted.forEach(src => {
    const card = document.createElement('div');
    card.className = 'channel-card news-source-card';
    card.dataset.sourceId = src.id;
    card.draggable = manualMode;
    card.innerHTML = buildNewsCardHTML(src);
    grid.appendChild(card);
    loadNewsSource(src);
  });

  if (manualMode) setupNewsDrag();
}

function buildNewsCardHTML(src) {
  const cached = NEWS_CACHE[src.id];
  const name = cached?.title || new URL(src.url, location.href).hostname.replace('www.', '');
  return `
    <div class="channel-header">
      <div class="channel-avatar-fallback" style="background:var(--accent);border-radius:6px">📰</div>
      <span class="channel-name">${escHtml(name)}</span>
      <div class="channel-actions">
        <a class="icon-btn" href="${escHtml(cached?.link || src.url)}" target="_blank" rel="noopener" title="Open site">↗</a>
        <button class="icon-btn danger" title="Remove source" onclick="removeNewsSource('${src.id}')">✕</button>
      </div>
    </div>
    <div class="video-list" id="nlist-${src.id}">
      <div class="channel-loading">Loading…</div>
    </div>
  `;
}

async function loadNewsSource(src) {
  const listEl = document.getElementById('nlist-' + src.id);
  if (!listEl) return;
  const cached = NEWS_CACHE[src.id];
  if (cached && Date.now() - cached.ts < 15 * 60 * 1000) {
    renderNewsItemList(src, cached);
    return;
  }
  try {
    const raw = await fetchViaProxy(src.url);
    const xml = (typeof raw === 'string') ? raw : JSON.stringify(raw);
    const fallbackName = (() => { try { return new URL(src.url).hostname; } catch { return src.url; } })();
    const { title, link, items } = parseGenericFeed(xml, fallbackName);
    if (items.length === 0) throw new Error('No articles found in this feed');
    const cache = { title, link, items, ts: Date.now() };
    NEWS_CACHE[src.id] = cache;
    const card = document.querySelector(`[data-source-id="${src.id}"]`);
    if (card) {
      card.innerHTML = buildNewsCardHTML(src);
      const newList = document.getElementById('nlist-' + src.id);
      if (newList) renderNewsItemList(src, cache);
    } else {
      renderNewsItemList(src, cache);
    }
  } catch(err) {
    if (listEl) listEl.innerHTML = `<div class="channel-error">
      Could not load feed.<br>
      <small style="display:block;margin-top:4px">${escHtml(String(err))}</small>
    </div>`;
  }
}

function renderNewsItemList(src, cache) {
  const listEl = document.getElementById('nlist-' + src.id);
  if (!listEl) return;
  const expanded = NEWS_EXPANDED[src.id];
  const items = expanded ? cache.items : cache.items.slice(0, NEWS_PAGE_SIZE);
  const hiddenCount = cache.items.length - items.length;

  listEl.innerHTML = items.map(a => `
    <div class="video-item-wrap">
      <a class="video-item news-item" href="${escHtml(a.link)}" onclick="event.preventDefault();openReader('${jsStr(a.link)}','${jsStr(a.title)}')">
        <div class="video-info">
          <div class="video-title">${escHtml(a.title)}</div>
          <div class="video-age">${relativeTime(a.pubDate)}</div>
        </div>
      </a>
      <button class="save-bm-btn" title="Save as bookmark" onclick="event.stopPropagation();event.preventDefault();saveAsBookmark('${jsStr(a.link)}','${jsStr(a.title)}')">🔖</button>
    </div>
  `).join('') + (hiddenCount > 0
    ? `<button class="channel-show-more" onclick="expandNewsSource('${src.id}')">Show ${hiddenCount} more ▾</button>`
    : (expanded && cache.items.length > NEWS_PAGE_SIZE
        ? `<button class="channel-show-more" onclick="collapseNewsSource('${src.id}')">Show less ▴</button>`
        : ''));
}

function renderNewsTimeline() {
  const el = document.getElementById('news-timeline');

  // Make sure all sources are loaded into cache first
  const unloaded = state.newsSources.filter(s => !NEWS_CACHE[s.id]);
  if (unloaded.length > 0) {
    el.innerHTML = `<div class="channel-loading" style="padding:40px 20px;text-align:center">Loading sources for timeline…</div>`;
    Promise.all(unloaded.map(s => loadNewsSource(s))).then(() => {
      if (newsViewMode === 'timeline') renderNewsTimeline();
    });
    return;
  }

  // Merge all items with their source info, sort by date desc
  const allItems = [];
  state.newsSources.forEach(src => {
    const cache = NEWS_CACHE[src.id];
    if (!cache) return;
    cache.items.forEach(item => {
      allItems.push({ ...item, sourceTitle: cache.title, sourceId: src.id });
    });
  });
  allItems.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));

  if (allItems.length === 0) {
    el.innerHTML = `<div style="text-align:center;padding:60px 20px;color:var(--text-dim);font-size:13px">No articles found across your sources yet.</div>`;
    return;
  }

  el.innerHTML = `<div class="timeline-list">` + allItems.slice(0, 100).map(item => `
    <div class="timeline-item-wrap">
      <a class="timeline-item" href="${escHtml(item.link)}" onclick="event.preventDefault();openReader('${jsStr(item.link)}','${jsStr(item.title)}')">
        <div class="timeline-source">${escHtml(item.sourceTitle)}</div>
        <div class="timeline-title">${escHtml(item.title)}</div>
        <div class="timeline-age">${relativeTime(item.pubDate)}</div>
      </a>
      <button class="save-bm-btn timeline-save-btn" title="Save as bookmark" onclick="event.stopPropagation();event.preventDefault();saveAsBookmark('${jsStr(item.link)}','${jsStr(item.title)}')">🔖</button>
    </div>
  `).join('') + `</div>`;
}

function setupNewsDrag() {
  let dragSourceId = null;

  document.querySelectorAll('.news-source-card').forEach(card => {
    card.ondragstart = (e) => {
      if (e.target.closest('a, button, input, textarea')) { e.preventDefault(); return; }
      dragSourceId = card.dataset.sourceId;
      card.classList.add('channel-dragging');
      e.dataTransfer.effectAllowed = 'move';
    };
    card.ondragend = () => {
      card.classList.remove('channel-dragging');
      document.querySelectorAll('.channel-drag-over').forEach(el => el.classList.remove('channel-drag-over'));
      dragSourceId = null;
    };
    card.ondragover = (e) => {
      if (!dragSourceId || dragSourceId === card.dataset.sourceId) return;
      e.preventDefault();
      card.classList.add('channel-drag-over');
    };
    card.ondragleave = () => card.classList.remove('channel-drag-over');
    card.ondrop = (e) => {
      e.preventDefault();
      card.classList.remove('channel-drag-over');
      if (!dragSourceId || dragSourceId === card.dataset.sourceId) return;
      const fromIdx = state.newsSources.findIndex(s => s.id === dragSourceId);
      const toIdx   = state.newsSources.findIndex(s => s.id === card.dataset.sourceId);
      if (fromIdx === -1 || toIdx === -1) return;
      const [moved] = state.newsSources.splice(fromIdx, 1);
      state.newsSources.splice(toIdx, 0, moved);
      save(); renderNews();
    };
  });
}
