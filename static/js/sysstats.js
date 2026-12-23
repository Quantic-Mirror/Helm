// Shows CPU/memory/disk/uptime for the HOST machine running marks_server.py —
// not the device currently viewing the page. Only works when the local
// backend is reachable; shows a clear note otherwise.
const SYSSTATS_TIMERS = {};

function renderSysStatsWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card sysstats-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;
  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#3FB950"></span>
      <span class="column-title" style="cursor:default">Host Stats</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="sysstats-body" id="sysstats-${w.id}">
      <div class="sysstats-loading">Loading…</div>
    </div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    loadSysStats(w);
    clearInterval(SYSSTATS_TIMERS[w.id]);
    SYSSTATS_TIMERS[w.id] = setInterval(() => loadSysStats(w), 5000);
  }, 0);

  return el;
}

function formatBytes(bytes) {
  if (bytes == null) return '—';
  const gb = bytes / (1024 ** 3);
  if (gb >= 1) return gb.toFixed(1) + ' GB';
  return (bytes / (1024 ** 2)).toFixed(0) + ' MB';
}

function formatUptime(seconds) {
  if (seconds == null) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

async function loadSysStats(w) {
  const el = document.getElementById('sysstats-' + w.id);
  if (!el) { clearInterval(SYSSTATS_TIMERS[w.id]); return; }

  const hasBackend = await checkLocalBackend();
  if (!hasBackend) {
    el.innerHTML = `<div class="sysstats-error">Host stats require the local backend (helm_server.py).<br>Not reachable right now.</div>`;
    return;
  }

  try {
    const resp = await fetch('/api/sysstats', { signal: AbortSignal.timeout(5000) });
    const s = await resp.json();

    const cpuPct = s.cpuPercent != null ? s.cpuPercent : null;
    const memPct = (s.memUsedBytes != null && s.memTotalBytes) ? (s.memUsedBytes / s.memTotalBytes * 100) : null;
    const diskPct = (s.diskUsedBytes != null && s.diskTotalBytes) ? (s.diskUsedBytes / s.diskTotalBytes * 100) : null;

    el.innerHTML = `
      <div class="sysstats-host">${escHtml(s.hostname || 'host')} <span class="sysstats-platform">${escHtml(s.platform || '')}</span></div>
      ${renderStatBar('CPU', cpuPct, cpuPct != null ? cpuPct.toFixed(0) + '%' : '—')}
      ${renderStatBar('Memory', memPct, formatBytes(s.memUsedBytes) + ' / ' + formatBytes(s.memTotalBytes))}
      ${renderStatBar('Disk', diskPct, formatBytes(s.diskUsedBytes) + ' / ' + formatBytes(s.diskTotalBytes))}
      <div class="sysstats-uptime">Uptime: ${formatUptime(s.uptimeSeconds)}</div>
    `;
  } catch(err) {
    el.innerHTML = `<div class="sysstats-error">Could not load host stats.<br><small>${escHtml(err.message)}</small></div>`;
  }
}

function renderStatBar(label, pct, valueText) {
  const safePct = pct == null ? 0 : Math.min(100, Math.max(0, pct));
  const barColor = safePct > 85 ? 'var(--red)' : safePct > 65 ? 'var(--amber)' : 'var(--green)';
  const isTerminal = document.body.classList.contains('theme-terminal');
  const barHtml = isTerminal
    ? `<div class="sysstats-ascii-bar" style="color:${barColor}">${asciiBar(safePct, 20)}</div>`
    : `<div class="sysstats-bar-track">
        <div class="sysstats-bar-fill" style="width:${safePct}%;background:${barColor}"></div>
      </div>`;
  return `
    <div class="sysstats-row">
      <div class="sysstats-row-label">
        <span>${label}</span>
        <span class="sysstats-row-value">${valueText}</span>
      </div>
      ${barHtml}
    </div>
  `;
}

function asciiBar(pct, width) {
  const filled = Math.round((pct / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}
