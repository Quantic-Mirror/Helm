async function fetchLogs() {
  const hasBackend = await checkLocalBackend();
  const body = document.getElementById('logs-body');
  if (!hasBackend) {
    if (body) body.innerHTML = '<div class="logs-error">Log viewing requires the local backend (helm_server.py). Not reachable.</div>';
    return;
  }
  const serviceSel = document.getElementById('logs-service-filter');
  const service = serviceSel ? serviceSel.value : 'all';
  try {
    const resp = await fetch(`/api/logs?service=${encodeURIComponent(service)}&lines=80`, { signal: AbortSignal.timeout(20000) });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    logsData = data.entries || [];
    renderLogs();
    const el = document.getElementById('logs-last-updated');
    if (el) el.textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch(e) {
    if (body) body.innerHTML = `<div class="logs-error">Could not fetch logs: ${escHtml(e.message)}</div>`;
  }
}

function renderLogs() {
  const body = document.getElementById('logs-body');
  if (!body) return;

  const searchInput = document.getElementById('logs-search');
  const query = (searchInput?.value || '').toLowerCase().trim();
  const showError   = document.getElementById('logs-level-error')?.checked   ?? true;
  const showWarning = document.getElementById('logs-level-warning')?.checked ?? true;
  const showInfo    = document.getElementById('logs-level-info')?.checked    ?? true;

  const levelAllowed = { error: showError, warning: showWarning, info: showInfo };

  const filtered = logsData.filter(entry => {
    if (!levelAllowed[entry.level]) return false;
    if (query && !entry.message.toLowerCase().includes(query)) return false;
    return true;
  });

  if (filtered.length === 0) {
    body.innerHTML = '<div class="logs-empty">No matching log entries.</div>';
    return;
  }

  body.innerHTML = filtered.map(entry => {
    const time = entry.timestamp
      ? new Date(entry.timestamp * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      : '—';
    return `
      <div class="log-line log-level-${entry.level}">
        <span class="log-time">${time}</span>
        <span class="log-service">${escHtml(entry.serviceLabel || entry.service || '')}</span>
        <span class="log-level-badge log-level-badge-${entry.level}">${entry.level}</span>
        <span class="log-message">${escHtml(entry.message)}</span>
      </div>
    `;
  }).join('');
}

function startLogsPolling() {
  if (!logsPollTimer) logsPollTimer = setInterval(fetchLogs, LOGS_POLL_MS);
}

function stopLogsPolling() {
  clearInterval(logsPollTimer);
  logsPollTimer = null;
}
