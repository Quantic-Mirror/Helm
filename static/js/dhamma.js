function loadDhammaData() {
  if (DHAMMA_DATA) return Promise.resolve(DHAMMA_DATA);
  if (DHAMMA_LOAD_PROMISE) return DHAMMA_LOAD_PROMISE;
  DHAMMA_LOAD_PROMISE = fetch('dhammapada.json')
    .then(r => r.json())
    .then(data => { DHAMMA_DATA = data; return data; })
    .catch(err => {
      DHAMMA_LOAD_PROMISE = null;
      console.error('Failed to load dhammapada.json', err);
      throw err;
    });
  return DHAMMA_LOAD_PROMISE;
}

// Deterministic pick: same verse all day, every device, no server round-trip.
// Not cryptographic — just a stable hash of today's date string into the
// verse range, so "today" means the same thing regardless of timezone drift
// within a single calendar day on this machine.
function dhammaVerseOfTheDay() {
  const d = new Date();
  const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return (hash % 423) + 1;
}

function renderDhamma() {
  const quoteEl = document.getElementById('dhamma-quote-text');
  quoteEl.textContent = 'Loading…';
  loadDhammaData().then(data => {
    const select = document.getElementById('dhamma-chapter-select');
    if (select.options.length === 1) {
      data.chapters.forEach(ch => {
        const opt = document.createElement('option');
        opt.value = ch; opt.textContent = ch;
        select.appendChild(opt);
      });
    }
    select.value = dhammaChapterFilter;
    renderDhammaQuote();
    renderDhammaList();
  }).catch(() => {
    quoteEl.textContent = 'Could not load dhammapada.json.';
  });
}

function renderDhammaQuote() {
  if (!DHAMMA_DATA) return;
  const n = dhammaOverrideVerse || dhammaVerseOfTheDay();
  const verse = DHAMMA_DATA.verses.find(v => v.n === n) || DHAMMA_DATA.verses[0];
  document.getElementById('dhamma-quote-text').textContent = verse.text;
  document.getElementById('dhamma-quote-meta').innerHTML =
    `<a href="${escHtml(verse.url)}" target="_blank" rel="noopener">${escHtml(verse.citation)}</a>` +
    ` · ${escHtml(verse.chapter)} · ${escHtml(DHAMMA_DATA.translator)}, SuttaCentral (CC0)` +
    ` <button class="dhamma-wiki-btn" onclick="sendVerseToWiki(${verse.n})" title="Send to Wiki">📓 Send to Wiki</button>`;
}

function sendVerseToWiki(n) {
  if (!DHAMMA_DATA) return;
  const verse = DHAMMA_DATA.verses.find(v => v.n === n);
  if (!verse) return;
  fetch('/api/dhamma/send-to-wiki', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: verse.text,
      citation: verse.citation,
      chapter: verse.chapter,
      url: verse.url,
      translator: DHAMMA_DATA.translator,
    }),
  }).then(r => r.json().then(data => ({ ok: r.ok, data }))).then(({ ok, data }) => {
    if (!ok || !data.ok) throw new Error((data && data.message) || 'request failed');
    toast(`✓ ${verse.citation} sent to Favorite Verses in the wiki`);
  }).catch(err => {
    toast(`Could not send to wiki: ${err.message}`);
  });
}

function renderDhammaList() {
  if (!DHAMMA_DATA) return;
  const list = document.getElementById('dhamma-list');
  const verses = dhammaChapterFilter
    ? DHAMMA_DATA.verses.filter(v => v.chapter === dhammaChapterFilter)
    : DHAMMA_DATA.verses;
  let html = '';
  let lastChapter = null;
  verses.forEach(v => {
    if (v.chapter !== lastChapter) {
      html += `<div id="dhamma-chapter-heading">${escHtml(v.chapter)}</div>`;
      lastChapter = v.chapter;
    }
    html += `<div class="dhamma-verse">
      <div class="dhamma-verse-cite"><a href="${escHtml(v.url)}" target="_blank" rel="noopener">${escHtml(v.citation)}</a></div>
      <div class="dhamma-verse-text">${escHtml(v.text)}</div>
      <div class="dhamma-verse-actions"><button class="dhamma-wiki-btn" onclick="sendVerseToWiki(${v.n})" title="Send to Wiki">📓</button></div>
    </div>`;
  });
  list.innerHTML = html;
}
