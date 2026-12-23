const WX_CACHE = {}; // widgetId → {data, ts}

function renderWeatherWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card weather-widget';
  el.dataset.widgetId = w.id;
  el.draggable = true;
  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#E3B341"></span>
      <span class="column-title" style="cursor:default">Weather — ${escHtml(w.city || '—')}</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Change city" data-cfg-widget="${w.id}">⚙</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="weather-body" id="wx-${w.id}">
      <div class="wx-loading">Loading…</div>
    </div>
  `;
  return el;
}

async function loadWeather() {
  const wxWidgets = state.widgets.filter(w => w.type === 'weather');
  for (const w of wxWidgets) {
    const el = document.getElementById('wx-' + w.id);
    if (!el) continue;
    const cached = WX_CACHE[w.id];
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      el.innerHTML = renderWxHtml(cached.data, w);
      continue;
    }
    try {
      const rawCity = w.city || '';
      const cityName = rawCity.split(',')[0].trim();
      const parts = rawCity.split(',').map(s => s.trim());
      const stateHint = parts[1]?.toUpperCase() || '';
      const countryHint = parts[2]?.toUpperCase() || '';

      const geoResp = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityName)}&count=10&language=en&format=json`
      );
      const geo = await geoResp.json();
      if (!geo.results?.length) {
        el.innerHTML = `<div class="wx-error">City not found: "${escHtml(rawCity)}"<br><small>Try just the city name, e.g. "Athens"</small></div>`;
        continue;
      }

      const US_STATES = new Set(['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC']);
      let result = geo.results[0];
      if (stateHint && US_STATES.has(stateHint)) {
        const STATE_NAMES = {GA:'Georgia',TX:'Texas',FL:'Florida',NY:'New York',CA:'California',OH:'Ohio',PA:'Pennsylvania',IL:'Illinois',NC:'North Carolina',MI:'Michigan',VA:'Virginia',WA:'Washington',MA:'Massachusetts',TN:'Tennessee',IN:'Indiana',MO:'Missouri',MD:'Maryland',WI:'Wisconsin',CO:'Colorado',MN:'Minnesota',SC:'South Carolina',AL:'Alabama',LA:'Louisiana',KY:'Kentucky',OR:'Oregon',OK:'Oklahoma',CT:'Connecticut',IA:'Iowa',MS:'Mississippi',AR:'Arkansas',KS:'Kansas',UT:'Utah',NV:'Nevada',NM:'New Mexico',NE:'Nebraska',WV:'West Virginia',ID:'Idaho',HI:'Hawaii',NH:'New Hampshire',ME:'Maine',MT:'Montana',RI:'Rhode Island',DE:'Delaware',SD:'South Dakota',AK:'Alaska',ND:'North Dakota',VT:'Vermont',WY:'Wyoming',DC:'District of Columbia'};
        const stateName = STATE_NAMES[stateHint] || '';
        const usMatch = geo.results.find(r =>
          r.country_code === 'US' && (!stateName || (r.admin1 || '').startsWith(stateName))
        ) || geo.results.find(r => r.country_code === 'US');
        if (usMatch) result = usMatch;
      } else if (countryHint) {
        const ccMatch = geo.results.find(r => r.country_code === countryHint);
        if (ccMatch) result = ccMatch;
      }

      const { latitude: lat, longitude: lon, name, admin1, country_code } = result;
      const wxResp = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weathercode,windspeed_10m,relativehumidity_2m&daily=weathercode,temperature_2m_max,temperature_2m_min&wind_speed_unit=mph&timezone=auto&forecast_days=4`
      );
      const wx = await wxResp.json();
      const data = { name, admin1, country_code, lat, lon, current: wx.current, daily: wx.daily };
      WX_CACHE[w.id] = { data, ts: Date.now() };
      el.innerHTML = renderWxHtml(data, w);
      if (state.settings.weatherBg && !state.settings.bgValue && !state.settings.bgImage) applyWeatherBackground();
    } catch(err) {
      el.innerHTML = `<div class="wx-error">Could not load weather<br><small>${escHtml(String(err))}</small></div>`;
    }
  }
}

function wmoIcon(code) {
  if (code === 0) return '☀️';
  if (code <= 2) return '⛅';
  if (code <= 3) return '☁️';
  if (code <= 49) return '🌫️';
  if (code <= 59) return '🌦️';
  if (code <= 69) return '🌧️';
  if (code <= 79) return '🌨️';
  if (code <= 82) return '🌧️';
  if (code <= 84) return '🌨️';
  if (code <= 99) return '⛈️';
  return '🌡️';
}

function convertTemp(c, unit) {
  return unit === 'f' ? Math.round(c * 9/5 + 32) + '°F' : Math.round(c) + '°C';
}

// Reverse map: state name → 2-letter abbreviation, for US Wunderground URLs
const STATE_ABBR = {
  'Alabama':'al','Alaska':'ak','Arizona':'az','Arkansas':'ar','California':'ca',
  'Colorado':'co','Connecticut':'ct','Delaware':'de','Florida':'fl','Georgia':'ga',
  'Hawaii':'hi','Idaho':'id','Illinois':'il','Indiana':'in','Iowa':'ia','Kansas':'ks',
  'Kentucky':'ky','Louisiana':'la','Maine':'me','Maryland':'md','Massachusetts':'ma',
  'Michigan':'mi','Minnesota':'mn','Mississippi':'ms','Missouri':'mo','Montana':'mt',
  'Nebraska':'ne','Nevada':'nv','New Hampshire':'nh','New Jersey':'nj','New Mexico':'nm',
  'New York':'ny','North Carolina':'nc','North Dakota':'nd','Ohio':'oh','Oklahoma':'ok',
  'Oregon':'or','Pennsylvania':'pa','Rhode Island':'ri','South Carolina':'sc',
  'South Dakota':'sd','Tennessee':'tn','Texas':'tx','Utah':'ut','Vermont':'vt',
  'Virginia':'va','Washington':'wa','West Virginia':'wv','Wisconsin':'wi','Wyoming':'wy',
  'District of Columbia':'dc',
};

function buildWundergroundUrl(data) {
  // Wunderground URL format: /weather/<country_code_lower>/<state_abbr>/<city-hyphenated>
  // e.g. https://www.wunderground.com/weather/us/ga/athens
  const country = (data.country_code || 'us').toLowerCase();
  const city = (data.name || '').toLowerCase().replace(/\s+/g, '-');

  if (country === 'us' && data.admin1) {
    const stateAbbr = STATE_ABBR[data.admin1];
    if (stateAbbr) return `https://www.wunderground.com/weather/us/${stateAbbr}/${city}`;
  }
  // Non-US or unknown state: use country + city
  return `https://www.wunderground.com/weather/${country}/${city}`;
}

function renderWxHtml(data, w) {
  const cur = data.current;
  const d = data.daily;
  const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const forecasts = [0,1,2,3].map(i => {
    const date = new Date(d.time[i] + 'T12:00:00');
    return `<div class="wx-day">
      <div class="wx-day-name">${i === 0 ? 'Today' : days[date.getDay()]}</div>
      <div class="wx-day-icon">${wmoIcon(d.weathercode[i])}</div>
      <div class="wx-day-temps"><span class="wx-hi">${convertTemp(d.temperature_2m_max[i], w.unit)}</span> <span class="wx-lo">${convertTemp(d.temperature_2m_min[i], w.unit)}</span></div>
    </div>`;
  }).join('');
  const forecastUrl = buildWundergroundUrl(data);
  return `
    <a class="wx-current" href="${escHtml(forecastUrl)}" target="_blank" rel="noopener" title="Open full forecast">
      <div class="wx-main-icon">${wmoIcon(cur.weathercode)}</div>
      <div class="wx-main-temp">${convertTemp(cur.temperature_2m, w.unit)}</div>
      <div class="wx-meta">${escHtml(data.name)}${data.admin1 ? ", " + escHtml(data.admin1) : ""}<br>${cur.relativehumidity_2m}% humidity</div>
    </a>
    <div class="wx-forecast">${forecasts}</div>
  `;
}

const BG_PRESETS = [
  { label: 'Default',  value: '' },
  { label: 'Midnight', value: 'linear-gradient(135deg,#0d1117,#161b22)' },
  { label: 'Deep Blue', value: 'linear-gradient(135deg,#0a1128,#132043,#0d1b3e)' },
  { label: 'Ocean',    value: 'linear-gradient(135deg,#0f2027,#203a43,#2c5364)' },
  { label: 'Forest',   value: 'linear-gradient(135deg,#0f3443,#34e89e 120%)' },
  { label: 'Dusk',     value: 'linear-gradient(135deg,#2d1b69,#11998e)' },
  { label: 'Ember',    value: 'linear-gradient(135deg,#1a1a2e,#e94560)' },
  { label: 'Nightlight', value: 'linear-gradient(135deg,#181310,#2f1a15,#3d2a1a)' },
  { label: 'Slate',    value: '#1e2028' },
  { label: 'Charcoal', value: '#1c1c1e' },
];

function applyBackground() {
  const s = state.settings;
  if (s.bgImage) {
    document.body.style.background = `url(${s.bgImage}) center/cover fixed`;
  } else if (s.bgValue) {
    document.body.style.background = s.bgValue;
  } else if (s.weatherBg) {
    applyWeatherBackground();
  } else {
    document.body.style.background = '';
  }
}

function weatherToGradient(weathercode, hour, tempC) {
  // Map WMO code + time of day + temperature to a CSS gradient.
  // hour: 0-23 local time
  // tempC: current temperature in Celsius (null if unavailable)

  // ── Time-of-day sky tones ─────────────────────────────────────────────────
  // Rather than binary day/night, we use five phases:
  //   night (21-4), dawn (5-7), morning (8-11), afternoon (12-17), dusk (18-20)
  let phase;
  if      (hour >= 5  && hour <= 7)  phase = 'dawn';
  else if (hour >= 8  && hour <= 11) phase = 'morning';
  else if (hour >= 12 && hour <= 17) phase = 'afternoon';
  else if (hour >= 18 && hour <= 20) phase = 'dusk';
  else                               phase = 'night';

  // ── Temperature tint (Celsius) ────────────────────────────────────────────
  // Warm (>22°C) shifts clear-sky gradients toward more saturated orange-blue.
  // Cold (<4°C) shifts them toward icy blue-white.
  const warm = tempC !== null && tempC > 22;
  const cold = tempC !== null && tempC < 4;

  // ── Clear sky ─────────────────────────────────────────────────────────────
  if (weathercode === 0) {
    if (phase === 'night')     return 'linear-gradient(180deg,#060b18,#0d1f3c)';
    if (phase === 'dawn')      return 'linear-gradient(170deg,#1a1035,#c2623f,#e8923a)';
    if (phase === 'dusk')      return 'linear-gradient(170deg,#e8923a,#c2623f,#1a1035)';
    if (phase === 'morning')   return warm ? 'linear-gradient(170deg,#2563a8,#5fa0d8,#fde68a)'
                                           : cold ? 'linear-gradient(170deg,#2a4a7f,#7ab0d4,#e0eef7)'
                                           : 'linear-gradient(170deg,#1e4d8c,#4a90d4,#fdf6c8)';
    // afternoon
    return warm ? 'linear-gradient(170deg,#1a5fb4,#4a9ede,#f97316)'
                : cold ? 'linear-gradient(170deg,#1e3a6e,#4a7fba,#c8dff0)'
                : 'linear-gradient(170deg,#1b4f8a,#3b82c4,#fbbf24)';
  }

  // ── Partly cloudy (codes 1-2) ─────────────────────────────────────────────
  if (weathercode <= 2) {
    if (phase === 'night')   return 'linear-gradient(160deg,#0d1225,#1e2a42)';
    if (phase === 'dawn')    return 'linear-gradient(160deg,#221535,#7a4030,#c08050)';
    if (phase === 'dusk')    return 'linear-gradient(160deg,#c08050,#7a4030,#221535)';
    if (phase === 'morning') return 'linear-gradient(160deg,#2a4a7a,#6a92b8,#dde8f0)';
    return 'linear-gradient(160deg,#2a4f84,#5a8ab8,#c8d8e8)';
  }

  // ── Overcast (code 3) ─────────────────────────────────────────────────────
  if (weathercode <= 3) {
    if (phase === 'night') return 'linear-gradient(180deg,#141620,#252836)';
    if (phase === 'dawn' || phase === 'dusk') return 'linear-gradient(180deg,#2a2535,#504858)';
    return 'linear-gradient(180deg,#3a3f4c,#5a6070,#767c88)';
  }

  // ── Fog / rime / depositing rime (45-49) ──────────────────────────────────
  if (weathercode <= 49) {
    if (phase === 'night') return 'linear-gradient(180deg,#1a1d24,#2a2e38)';
    return 'linear-gradient(180deg,#4a4e58,#787e8a,#a8aeb6)';
  }

  // ── Drizzle light (51-53) ─────────────────────────────────────────────────
  if (weathercode <= 53) {
    if (phase === 'night') return 'linear-gradient(160deg,#131824,#1e2a38)';
    return 'linear-gradient(160deg,#2a3444,#445566,#6a7888)';
  }

  // ── Drizzle moderate/heavy + freezing (55-67) ────────────────────────────
  if (weathercode <= 67) {
    if (phase === 'night') return 'linear-gradient(155deg,#0f1520,#1a2535)';
    return 'linear-gradient(155deg,#1e2d40,#364a5e,#506070)';
  }

  // ── Rain light (80-81) ────────────────────────────────────────────────────
  if (weathercode === 80 || weathercode === 81) {
    if (phase === 'night') return 'linear-gradient(150deg,#111922,#1c2b3a)';
    return 'linear-gradient(150deg,#1c2c3e,#2e4458,#4a6070)';
  }

  // ── Rain showers heavy / violent (82) ────────────────────────────────────
  if (weathercode === 82) {
    return 'linear-gradient(145deg,#0d1520,#162030,#1e2e40)';
  }

  // ── Steady rain moderate/heavy (68-69) ───────────────────────────────────
  if (weathercode <= 69) {
    if (phase === 'night') return 'linear-gradient(150deg,#0e1620,#162232)';
    return 'linear-gradient(150deg,#1a2a3c,#2c3e50,#3a5060)';
  }

  // ── Snow (70-79) ─────────────────────────────────────────────────────────
  if (weathercode <= 79) {
    if (phase === 'night') return 'linear-gradient(170deg,#181e2c,#2a3248,#3c4460)';
    if (phase === 'dawn' || phase === 'dusk') return 'linear-gradient(170deg,#2a2840,#7a7898,#c0bcd8)';
    return 'linear-gradient(170deg,#3a4258,#7880a0,#c8ccd8)';
  }

  // ── Snow showers (85-86) ─────────────────────────────────────────────────
  if (weathercode <= 86) {
    if (phase === 'night') return 'linear-gradient(170deg,#141828,#262e44)';
    return 'linear-gradient(170deg,#303858,#6068888,#b0b4c8)';
  }

  // ── Thunderstorm (95-99) ─────────────────────────────────────────────────
  if (weathercode >= 95) {
    if (phase === 'night') return 'linear-gradient(140deg,#080c14,#14161e,#1e1430)';
    return 'linear-gradient(140deg,#0f1420,#1c1e2c,#2e2040)';
  }

  // ── Fallback ──────────────────────────────────────────────────────────────
  return '';
}

function applyWeatherBackground() {
  const wxWidget = state.widgets.find(w => w.type === 'weather');
  if (!wxWidget) { document.body.style.background = ''; return; }
  const cached = WX_CACHE[wxWidget.id];
  if (!cached) { document.body.style.background = ''; return; }

  const hour  = new Date().getHours();
  const code  = cached.data.current.weathercode;

  // Convert temperature to Celsius regardless of the widget's display unit
  const rawTemp = cached.data.current?.temperature_2m ?? null;
  const unit    = wxWidget.unit || 'f';
  const tempC   = rawTemp === null ? null : unit === 'f' ? (rawTemp - 32) * 5 / 9 : rawTemp;

  const gradient = weatherToGradient(code, hour, tempC);
  document.body.style.background = gradient ? gradient + ' fixed' : '';
}

function openBgModal() {
  const presets = document.getElementById('bg-presets');
  const cur = state.settings.bgValue || '';
  presets.innerHTML = BG_PRESETS.map((p, i) => {
    const active = cur === p.value;
    return `<button class="bg-preset-btn" data-idx="${i}"
      style="padding:6px 10px;border-radius:6px;border:2px solid ${active?'var(--accent)':'var(--border)'};
             background:${p.value||'var(--surface-2)'};color:var(--text);cursor:pointer;font-size:11px;
             font-family:var(--font-body);transition:border-color 0.12s;min-width:60px">
      ${p.label}
    </button>`;
  }).join('');
  // Delegated click — no inline onclick, no quoting issues
  presets.onclick = (e) => {
    const btn = e.target.closest('.bg-preset-btn');
    if (!btn) return;
    const p = BG_PRESETS[+btn.dataset.idx];
    state.settings.bgValue = p.value;
    state.settings.bgImage = '';
    state.settings.weatherBg = false;
    save(); applyBackground(); openBgModal();
  };
  document.getElementById('bg-custom').value = state.settings.bgValue || '';
  document.getElementById('bg-img').value = state.settings.bgImage || '';

  const wxToggle = document.getElementById('bg-weather-toggle');
  wxToggle.checked = !!state.settings.weatherBg;
  wxToggle.onchange = () => {
    state.settings.weatherBg = wxToggle.checked;
    save();
    applyBackground();
  };

  document.getElementById('bg-modal').style.display = 'flex';
}
