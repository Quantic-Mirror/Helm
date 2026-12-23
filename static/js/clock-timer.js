// The Searx engine URL is populated from /api/config at startup — see
// initConfig() below. If the config endpoint isn't available, falls back to
// a localhost URL (useful for local dev without docker-compose).
const ENGINES = {
  searx:     { label: 'Searx',     url: null, icon: '🔍' },  // set by initConfig()
  startpage: { label: 'Startpage', url: 'https://www.startpage.com/search?q=',                  icon: '🌐' },
  youtube:   { label: 'YouTube',   url: 'https://www.youtube.com/results?search_query=',         icon: '▶' },
};

const CLOCK_TIMERS = {};   // widgetId → clock interval id

const TIMER_STATE  = {};   // widgetId → { remaining, total, running, interval, done }

function renderClockWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card clock-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;
  const format = w.format || '24h';
  const clockView = w.clockView || 'clock'; // 'clock' or 'timer'

  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#BC71FF"></span>
      <div class="clock-tabs">
        <button class="clock-tab-btn${clockView === 'clock' ? ' active' : ''}" data-clock-tab="clock" data-widget-id="${w.id}">Clock</button>
        <button class="clock-tab-btn${clockView === 'timer' ? ' active' : ''}" data-clock-tab="timer" data-widget-id="${w.id}">Timer</button>
      </div>
      <div class="col-actions" style="opacity:1">
        ${clockView === 'clock' ? `<button class="icon-btn" title="Toggle 12h/24h" data-toggle-clock-format="${w.id}">${format === '24h' ? '24h' : '12h'}</button>` : ''}
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    ${clockView === 'clock' ? `
      <div class="clock-body">
        <div class="clock-time" id="clock-time-${w.id}">--:--</div>
        <div class="clock-date" id="clock-date-${w.id}">…</div>
      </div>
    ` : `
      <div class="timer-body" id="timer-body-${w.id}">
        <div class="timer-display" id="timer-display-${w.id}">0:00</div>
        <div class="timer-presets">
          <button class="timer-preset-btn" data-timer-preset="60"  data-widget-id="${w.id}">1m</button>
          <button class="timer-preset-btn" data-timer-preset="120" data-widget-id="${w.id}">2m</button>
          <button class="timer-preset-btn" data-timer-preset="180" data-widget-id="${w.id}">3m</button>
          <button class="timer-preset-btn" data-timer-preset="300" data-widget-id="${w.id}">5m</button>
          <button class="timer-preset-btn" data-timer-preset="600" data-widget-id="${w.id}">10m</button>
        </div>
        <div class="timer-custom-row">
          <input class="timer-custom-input" id="timer-custom-${w.id}" type="text"
            placeholder="mm:ss or minutes" draggable="false" autocomplete="off">
          <button class="timer-preset-btn" id="timer-custom-set-${w.id}" data-widget-id="${w.id}">Set</button>
        </div>
        <div class="timer-controls">
          <button class="timer-ctrl-btn" id="timer-start-${w.id}" data-widget-id="${w.id}">▶ Start</button>
          <button class="timer-ctrl-btn" id="timer-reset-${w.id}" data-widget-id="${w.id}">↺ Reset</button>
        </div>
      </div>
    `}
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = (e) => {
      if (e.target.closest('button, input')) return;
      el.draggable = true;
    };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    if (clockView === 'clock') {
      tickClock(w);
      clearInterval(CLOCK_TIMERS[w.id]);
      CLOCK_TIMERS[w.id] = setInterval(() => tickClock(w), 1000);
    } else {
      wireTimerWidget(w);
    }
  }, 0);

  return el;
}

function tickClock(w) {
  const timeEl = document.getElementById('clock-time-' + w.id);
  const dateEl = document.getElementById('clock-date-' + w.id);
  if (!timeEl || !dateEl) { clearInterval(CLOCK_TIMERS[w.id]); return; }
  const now = new Date();
  const format = w.format || '24h';
  const opts = format === '24h'
    ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }
    : { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true };
  timeEl.textContent = now.toLocaleTimeString([], opts);
  dateEl.textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}

function wireTimerWidget(w) {
  if (!TIMER_STATE[w.id]) {
    TIMER_STATE[w.id] = { remaining: 0, total: 0, running: false, interval: null, done: false };
  }
  const ts = TIMER_STATE[w.id];

  updateTimerDisplay(w.id);

  // Presets
  document.querySelectorAll(`[data-timer-preset][data-widget-id="${w.id}"]`).forEach(btn => {
    if (btn.id === 'timer-custom-set-' + w.id) return; // skip the Set button
    btn.onclick = () => {
      setTimer(w.id, parseInt(btn.dataset.timerPreset));
    };
  });

  // Custom set
  const customInput = document.getElementById('timer-custom-' + w.id);
  const customSetBtn = document.getElementById('timer-custom-set-' + w.id);
  if (customSetBtn && customInput) {
    customSetBtn.onclick = () => parseAndSetTimer(w.id, customInput.value);
    customInput.onkeydown = (e) => { if (e.key === 'Enter') parseAndSetTimer(w.id, customInput.value); };
  }

  // Start/pause
  const startBtn = document.getElementById('timer-start-' + w.id);
  if (startBtn) {
    startBtn.onclick = () => toggleTimer(w.id);
  }

  // Reset
  const resetBtn = document.getElementById('timer-reset-' + w.id);
  if (resetBtn) {
    resetBtn.onclick = () => resetTimer(w.id);
  }

  // Resume display if timer was running before a re-render
  if (ts.running) updateTimerStartBtn(w.id);
}

function parseAndSetTimer(wid, val) {
  val = val.trim();
  let seconds = 0;
  if (val.includes(':')) {
    const parts = val.split(':');
    seconds = parseInt(parts[0] || 0) * 60 + parseInt(parts[1] || 0);
  } else {
    seconds = Math.round(parseFloat(val) * 60);
  }
  if (!isNaN(seconds) && seconds > 0) {
    setTimer(wid, seconds);
    const input = document.getElementById('timer-custom-' + wid);
    if (input) input.value = '';
  }
}

function setTimer(wid, seconds) {
  const ts = TIMER_STATE[wid] || (TIMER_STATE[wid] = {});
  clearInterval(ts.interval);
  ts.remaining = seconds;
  ts.total = seconds;
  ts.running = false;
  ts.done = false;
  updateTimerDisplay(wid);
  updateTimerStartBtn(wid);
  const body = document.getElementById('timer-body-' + wid);
  if (body) body.classList.remove('timer-done');
}

function toggleTimer(wid) {
  const ts = TIMER_STATE[wid];
  if (!ts || ts.remaining <= 0) return;
  if (ts.running) {
    // Pause
    clearInterval(ts.interval);
    ts.running = false;
  } else {
    // Start / resume
    ts.done = false;
    ts.running = true;
    ts.interval = setInterval(() => tickTimer(wid), 1000);
  }
  updateTimerStartBtn(wid);
}

function tickTimer(wid) {
  const ts = TIMER_STATE[wid];
  if (!ts) return;
  ts.remaining = Math.max(0, ts.remaining - 1);
  updateTimerDisplay(wid);
  if (ts.remaining === 0) {
    clearInterval(ts.interval);
    ts.running = false;
    ts.done = true;
    // Flash the display and play a beep
    const body = document.getElementById('timer-body-' + wid);
    if (body) body.classList.add('timer-done');
    updateTimerStartBtn(wid);
    playTimerBeep();
  }
}

function resetTimer(wid) {
  const ts = TIMER_STATE[wid];
  if (!ts) return;
  clearInterval(ts.interval);
  ts.remaining = ts.total || 0;
  ts.running = false;
  ts.done = false;
  const body = document.getElementById('timer-body-' + wid);
  if (body) body.classList.remove('timer-done');
  updateTimerDisplay(wid);
  updateTimerStartBtn(wid);
}

function updateTimerDisplay(wid) {
  const el = document.getElementById('timer-display-' + wid);
  if (!el) return;
  const ts = TIMER_STATE[wid];
  const secs = ts ? ts.remaining : 0;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  el.textContent = m + ':' + String(s).padStart(2, '0');
}

function updateTimerStartBtn(wid) {
  const btn = document.getElementById('timer-start-' + wid);
  if (!btn) return;
  const ts = TIMER_STATE[wid];
  if (!ts || ts.remaining <= 0) { btn.textContent = '▶ Start'; btn.disabled = true; return; }
  btn.disabled = false;
  btn.textContent = ts.running ? '⏸ Pause' : (ts.done ? '▶ Restart' : '▶ Start');
}

function playTimerBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    // Three short ascending beeps
    [0, 0.25, 0.5].forEach((delay, i) => {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 440 + i * 220; // 440Hz, 660Hz, 880Hz
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.4, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 0.2);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + 0.25);
    });
  } catch(e) { /* audio not available in this context */ }
}
