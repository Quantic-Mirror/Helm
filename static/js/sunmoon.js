const SUNMOON_CACHE = {}; // widgetId -> { data, ts }

// Shared payload for the Services-tab Tailscale card. Only one Tailscale
// status exists per host, so a single cache is enough.
const TAILSCALE_CACHE = { data: null, ts: 0 };

const MOON_PHASES = [
  { name: 'New Moon',        icon: '🌑' },
  { name: 'Waxing Crescent', icon: '🌒' },
  { name: 'First Quarter',   icon: '🌓' },
  { name: 'Waxing Gibbous',  icon: '🌔' },
  { name: 'Full Moon',       icon: '🌕' },
  { name: 'Waning Gibbous',  icon: '🌖' },
  { name: 'Last Quarter',    icon: '🌗' },
  { name: 'Waning Crescent', icon: '🌘' },
];

function getMoonPhase(date) {
  // Reference: a known new moon (2000-01-06 18:14 UTC), synodic month ≈ 29.530588853 days
  const synodicMonth = 29.530588853;
  const referenceNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0);
  const daysSince = (date.getTime() - referenceNewMoon) / 86400000;
  const phaseFraction = ((daysSince % synodicMonth) + synodicMonth) % synodicMonth / synodicMonth;
  const index = Math.floor(phaseFraction * 8 + 0.5) % 8;
  return { ...MOON_PHASES[index], illumination: Math.round((1 - Math.cos(phaseFraction * 2 * Math.PI)) / 2 * 100) };
}

function renderSunMoonWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card sunmoon-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;

  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#F0C419"></span>
      <span class="column-title" style="cursor:default">Sun &amp; Moon</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Change city" data-cfg-widget="${w.id}">⚙</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="sunmoon-body" id="sunmoon-${w.id}">
      <div class="sunmoon-loading">Loading…</div>
    </div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    loadSunMoon(w);
  }, 0);

  return el;
}

async function loadSunMoon(w) {
  const body = document.getElementById('sunmoon-' + w.id);
  if (!body) return;

  const cached = SUNMOON_CACHE[w.id];
  if (cached && Date.now() - cached.ts < 60 * 60 * 1000) {
    renderSunMoonHtml(body, cached.data);
    return;
  }

  body.innerHTML = '<div class="sunmoon-loading">Loading…</div>';
  try {
    const rawCity = w.city || 'Athens, GA';
    const cityName = rawCity.split(',')[0].trim();
    const geoResp = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityName)}&count=1&language=en&format=json`
    );
    const geo = await geoResp.json();
    if (!geo.results?.length) {
      body.innerHTML = `<div class="sunmoon-error">City not found: "${escHtml(rawCity)}"</div>`;
      return;
    }
    const { latitude: lat, longitude: lon, name, timezone } = geo.results[0];
    const sunResp = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=sunrise,sunset&timezone=auto&forecast_days=1`
    );
    const sun = await sunResp.json();
    const data = {
      cityName: name,
      sunrise: sun.daily?.sunrise?.[0],
      sunset: sun.daily?.sunset?.[0],
      moon: getMoonPhase(new Date()),
    };
    SUNMOON_CACHE[w.id] = { data, ts: Date.now() };
    renderSunMoonHtml(body, data);
  } catch (e) {
    body.innerHTML = `<div class="sunmoon-error">Could not load data.<br><small>${escHtml(e.message)}</small></div>`;
  }
}

function renderSunMoonHtml(body, data) {
  const fmtTime = (iso) => iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—';
  body.innerHTML = `
    <div class="sunmoon-city">${escHtml(data.cityName || '')}</div>
    <div class="sunmoon-row">
      <span class="sunmoon-icon">🌅</span>
      <span class="sunmoon-label">Sunrise</span>
      <span class="sunmoon-value">${fmtTime(data.sunrise)}</span>
    </div>
    <div class="sunmoon-row">
      <span class="sunmoon-icon">🌇</span>
      <span class="sunmoon-label">Sunset</span>
      <span class="sunmoon-value">${fmtTime(data.sunset)}</span>
    </div>
    <div class="sunmoon-row">
      <span class="sunmoon-icon">${data.moon.icon}</span>
      <span class="sunmoon-label">${escHtml(data.moon.name)}</span>
      <span class="sunmoon-value">${data.moon.illumination}%</span>
    </div>
  `;
}
