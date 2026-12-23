async function fetchTailscaleSection() {
  const el = document.getElementById('tailscale-section');
  if (!el) return;

  try {
    const resp = await fetch('/api/tailscale');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    TAILSCALE_CACHE.data = data;
    TAILSCALE_CACHE.ts = Date.now();
    renderTailscaleSectionHtml(el, data);
  } catch (e) {
    el.innerHTML = '<div class="net-card"><div class="net-header"><span class="net-title">Tailscale</span></div><div class="net-body" style="padding:12px 16px"><div class="tailscale-error">Could not load status.<br><small>' + escHtml(e.message) + '</small></div></div></div>';
    console.log('[Helm] Tailscale error:', e);
  }
}

function renderTailscaleSectionHtml(el, data) {
  if (!data.available) {
    el.innerHTML = '<div class="net-card"><div class="net-header"><span class="net-title">Tailscale</span></div><div class="net-body" style="padding:12px 16px"><div class="tailscale-error">Tailscale unavailable<br><small>' + escHtml(data.error || '') + '</small></div></div></div>';
    return;
  }

  const peers = (data.peers || []).filter(p => !p.is_self);
  const self = data.self || {};
  const selfIp = (self.ips || []).find(ip => ip && ip.indexOf(':') === -1) || '';
  const onlineCount = peers.filter(p => p.online).length;

  const peerRows = peers.length
    ? peers.map(p => {
        const ip = (p.ips || []).find(x => x && x.indexOf(':') === -1) || '';
        return '<div class="tailscale-peer' + (p.online ? '' : ' tailscale-offline') + '"><span class="tailscale-dot' + (p.online ? ' online' : '') + '"></span><span class="tailscale-name">' + escHtml(p.hostname || p.dns_name || p.id) + (p.exit_node ? ' ↗' : '') + '</span><span class="tailscale-ip">' + escHtml(ip) + '</span></div>';
      }).join('')
    : '<div class="tailscale-loading" style="padding:4px 0">No other peers on this tailnet</div>';

  el.innerHTML = '<div class="net-card"><div class="net-header"><span class="net-title">Tailscale</span></div><div class="tailscale-body"><div class="tailscale-self">This node: ' + escHtml(self.hostname || 'unknown') + (selfIp ? ' (' + escHtml(selfIp) + ')' : '') + ' · ' + onlineCount + '/' + peers.length + ' peers online' + (data.backend_state ? ' · ' + escHtml(data.backend_state) : '') + '</div>' + peerRows + '</div></div>';
}

function renderNotesWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card notes-widget';
  el.dataset.widgetId = w.id;
  // Not draggable by default — only the header grants drag, set dynamically below.
  // This keeps the textarea outside any natively-draggable ancestor during normal use,
  // since draggable="true" ancestors can interfere with text selection/cursor placement
  // in the browser's native handling, independent of any JS dragstart guard.
  el.draggable = false;
  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:var(--green)"></span>
      <span class="column-title" style="cursor:default">Notes</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn danger" title="Remove notes" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="notes-body">
      <textarea class="notes-textarea" id="notes-${w.id}" placeholder="Type a note…" spellcheck="true" draggable="false" style="${w.notesHeight ? `height:${w.notesHeight}px` : ''}">${escHtml(w.content || '')}</textarea>
    </div>
    <div class="notes-footer" id="notes-footer-${w.id}"></div>
  `;
  // Header grants drag only while the mouse is pressed on it
  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) {
      header.onmousedown = () => { el.draggable = true; };
    }
    el.addEventListener('dragend', () => { el.draggable = false; });
    // Also reset on a plain mouseup anywhere (covers click-without-drag)
    document.addEventListener('mouseup', () => { el.draggable = false; });
  }, 0);
  // Wire up autosave after insertion (deferred so DOM is ready)
  setTimeout(() => {
    const ta = document.getElementById('notes-' + w.id);
    const footer = document.getElementById('notes-footer-' + w.id);
    if (!ta) return;
    const widgetId = w.id; // capture the id only — never the object itself.
    // A sync poll can replace the whole state.widgets array with fresh
    // objects at any time (last-write-wins architecture). If we held onto
    // the original `w` reference, mutations after a poll would silently
    // land on an orphaned copy that's no longer part of the live array,
    // and would never be persisted. Looking the widget up by id at the
    // moment of each save guarantees we always mutate the current object.
    let saveTimer;
    ta.oninput = () => {
      if (footer) footer.textContent = 'Unsaved…';
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        const liveWidget = state.widgets.find(x => x.id === widgetId);
        if (!liveWidget) return; // widget was removed since typing started
        liveWidget.content = ta.value;
        save();
        if (footer) footer.textContent = 'Saved ' + new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
      }, 800);
    };
    if (footer && w.content) footer.textContent = '';

    // Persist the textarea's height whenever it's manually resized (the
    // native resize: vertical drag handle), so it survives a page reload.
    let resizeSaveTimer;
    const resizeObserver = new ResizeObserver(() => {
      clearTimeout(resizeSaveTimer);
      resizeSaveTimer = setTimeout(() => {
        const liveWidget = state.widgets.find(x => x.id === widgetId);
        if (!liveWidget) return;
        const newHeight = Math.round(ta.getBoundingClientRect().height);
        if (newHeight && newHeight !== liveWidget.notesHeight) {
          liveWidget.notesHeight = newHeight;
          save();
        }
      }, 400);
    });
    resizeObserver.observe(ta);
  }, 0);
  return el;
}

async function fetchServices() {
  const hasBackend = await checkLocalBackend();
  if (!hasBackend) {
    document.getElementById('services-grid').innerHTML =
      '<div class="svc-error">Services monitoring requires the local backend (helm_server.py). Not reachable.</div>';
    return;
  }
  // Fetch all in parallel
  const [,] = await Promise.all([fetchNetworkInfo(), fetchTailscaleSection(), fetchServiceStatus()]);
  const el = document.getElementById('services-last-updated');
  if (el) el.textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

async function fetchNetworkInfo() {
  try {
    const resp = await fetch('/api/network', { signal: AbortSignal.timeout(15000) });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    renderNetworkInfo(data);
  } catch(e) {
    const el = document.getElementById('network-info-section');
    if (el) el.innerHTML = `<div class="svc-error">Could not fetch network info: ${escHtml(e.message)}</div>`;
    console.log('[Helm] Network info error:', e);
  }
}

function renderNetworkInfo(data) {
  const el = document.getElementById('network-info-section');
  if (!el) return;

  const row = (label, values) => {
    if (!values || (Array.isArray(values) && values.length === 0) || values === null) {
      return `<div class="net-row"><span class="net-label">${label}</span><span class="net-value net-none">—</span></div>`;
    }
    const vals = Array.isArray(values) ? values : [values];
    return vals.map(v => `
      <div class="net-row">
        <span class="net-label">${label}</span>
        <span class="net-value">${escHtml(v)}</span>
      </div>`).join('');
  };

  el.innerHTML = `
    <div class="net-card">
      <div class="net-header">
        <span class="net-title">🌐 Network</span>
      </div>
      <div class="net-body">
        <div class="net-group">
          <div class="net-group-label">Private</div>
          ${row('IPv4', data.private_ipv4)}
          ${row('IPv6', data.private_ipv6)}
        </div>
        <div class="net-group">
          <div class="net-group-label">Public</div>
          ${row('IPv4', data.public_ipv4)}
          ${row('IPv6', data.public_ipv6)}
        </div>
      </div>
    </div>
  `;
}

async function fetchServiceStatus() {
  try {
    const resp = await fetch('/api/services', { signal: AbortSignal.timeout(30000) });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    servicesData = data.services || [];
    renderServicesPage();
    populateLogsServiceFilter();
  } catch(e) {
    document.getElementById('services-grid').innerHTML =
      `<div class="svc-error">Could not fetch service status: ${escHtml(e.message)}</div>`;
  }
}

// Keep the Logs tab's service filter in sync with MONITORED_SERVICES instead
// of hand-maintaining <option>s. Called after every /api/services fetch.
function populateLogsServiceFilter() {
  const sel = document.getElementById('logs-service-filter');
  if (!sel || !servicesData.length) return;
  const cur = sel.value;
  sel.innerHTML = '<option value="all">All services</option>' +
    servicesData.map(s => `<option value="${escHtml(s.id)}">${escHtml(s.label)}</option>`).join('');
  if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
}

function renderServicesPage() {
  const grid = document.getElementById('services-grid');
  if (!grid) return;
  if (!servicesData.length) {
    grid.innerHTML = '<div class="svc-loading">Loading services…</div>';
    fetchServices();
    return;
  }
  grid.innerHTML = servicesData.map(svc => buildServiceCardHTML(svc)).join('');
  wireServiceCards();
}

function buildServiceCardHTML(svc) {
  const isRunning = svc.running;
  const dot = `<span class="svc-dot ${isRunning ? 'svc-dot-ok' : 'svc-dot-err'}"></span>`;
  const statusText = isRunning
    ? (svc.uptime ? `Running — up ${svc.uptime}` : 'Running')
    : (svc.status || 'Stopped');

  // Timer-specific info
  let extraInfo = '';
  if (svc.type === 'systemd-timer') {
    if (svc.last_run) extraInfo += `<div class="svc-meta">Last run: ${escHtml(svc.last_run)}</div>`;
    if (svc.next_run) extraInfo += `<div class="svc-meta">Next run: ${escHtml(svc.next_run)}</div>`;
  }

  // Memory + restart count (docker only — the systemd/timer branches of
  // _get_docker_status's siblings don't report either). memory_mb excludes
  // the container's reclaimable cache, so it reflects what actually competes
  // for RAM. A non-zero restart count is the signal for "this is up but has
  // been crash-looping", which a green dot hides.
  if (svc.type === 'docker') {
    if (svc.memory_mb !== null && svc.memory_mb !== undefined) {
      const hot = svc.memory_mb >= 400;
      extraInfo += `<div class="svc-meta">Memory: <span class="${hot ? 'svc-mem-hot' : ''}">${escHtml(svc.memory_mb)} MB</span></div>`;
    }
    if (svc.restarts > 0) {
      extraInfo += `<div class="svc-meta svc-restarts">Restarted ${escHtml(svc.restarts)}×</div>`;
    }
  }

  // Tailscale IP:port (published bindings from Docker). Empty = no published
  // port, i.e. only reachable via a sibling proxy container.
  if (svc.type === 'docker') {
    extraInfo += (svc.ports && svc.ports.length)
      ? `<div class="svc-meta svc-addr">Address: ${svc.ports.map(p => `<code>${escHtml(p)}</code>`).join(' ')}</div>`
      : `<div class="svc-meta svc-addr">Address: <span style="opacity:.6">internal only (no published port)</span></div>`;
  }

  // Control buttons
  let controls = '';
  if (svc.controllable) {
    controls = `
      <div class="svc-controls">
        <button class="svc-btn svc-btn-start"  data-svc-id="${svc.id}" data-svc-action="start"   ${isRunning  ? 'disabled' : ''}>▶ Start</button>
        <button class="svc-btn svc-btn-stop"   data-svc-id="${svc.id}" data-svc-action="stop"    ${!isRunning ? 'disabled' : ''}>■ Stop</button>
        <button class="svc-btn svc-btn-restart" data-svc-id="${svc.id}" data-svc-action="restart" ${!isRunning ? 'disabled' : ''}>↺ Restart</button>
      </div>`;
  }

  // Logs
  const logs = svc.logs
    ? `<pre class="svc-logs" id="svc-logs-${svc.id}">${escHtml(svc.logs)}</pre>`
    : `<div class="svc-no-logs">No logs available</div>`;

  const logsSection = `
    <div class="svc-logs-section">
      <button class="svc-logs-toggle" data-svc-logs="${svc.id}">▸ Logs</button>
      <div class="svc-logs-body" id="svc-logs-body-${svc.id}" style="display:none">${logs}</div>
    </div>`;

  return `
    <div class="svc-card ${isRunning ? 'svc-card-ok' : 'svc-card-err'}">
      <div class="svc-header">
        ${dot}
        <span class="svc-name">${escHtml(svc.label)}</span>
        <span class="svc-type-badge">${escHtml(svc.type)}</span>
      </div>
      <div class="svc-status">${escHtml(statusText)}</div>
      ${extraInfo}
      ${controls}
      ${logsSection}
    </div>`;
}

function wireServiceCards() {
  // Control buttons
  document.querySelectorAll('[data-svc-action]').forEach(btn => {
    btn.onclick = async () => {
      const id     = btn.dataset.svcId;
      const action = btn.dataset.svcAction;
      btn.disabled = true;
      btn.textContent = action === 'start' ? '▶ Starting…' : action === 'stop' ? '■ Stopping…' : '↺ Restarting…';
      try {
        const resp = await fetch(`/api/services/${encodeURIComponent(id)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
          signal: AbortSignal.timeout(25000),
        });
        const result = await resp.json();
        toast(result.ok ? `${action} — ${result.message}` : `Failed: ${result.message}`);
      } catch(e) {
        toast('Control request failed: ' + e.message);
      }
      // Re-fetch after a short delay to let the service settle
      setTimeout(fetchServices, 1500);
    };
  });

  // Log toggles
  document.querySelectorAll('[data-svc-logs]').forEach(btn => {
    btn.onclick = () => {
      const body = document.getElementById('svc-logs-body-' + btn.dataset.svcLogs);
      if (!body) return;
      const open = body.style.display !== 'none';
      body.style.display = open ? 'none' : '';
      btn.textContent = open ? '▸ Logs' : '▾ Logs';
      if (!open) {
        // Scroll logs to bottom so most recent lines are visible
        const pre = body.querySelector('pre');
        if (pre) pre.scrollTop = pre.scrollHeight;
      }
    };
  });
}

function startServicesPolling() {
  if (!servicesPollTimer) {
    servicesPollTimer = setInterval(fetchServices, SERVICES_POLL_MS);
  }
}

function stopServicesPolling() {
  clearInterval(servicesPollTimer);
  servicesPollTimer = null;
}
