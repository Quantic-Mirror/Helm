function applyTheme() {
  if (!state.settings) state.settings = {};
  const theme = state.settings.theme || 'default';
  const color = state.settings.terminalColor || 'green';

  document.body.classList.toggle('theme-terminal', theme === 'terminal');
  document.body.classList.remove('theme-color-green', 'theme-color-amber', 'theme-color-white');
  if (theme === 'terminal') {
    document.body.classList.add('theme-color-' + color);
  }

  updateTerminalBannerVisibility();
}

function setTheme(theme) {
  if (!state.settings) state.settings = {};
  state.settings.theme = theme;
  save();
  applyTheme();
}

function setTerminalColor(color) {
  if (!state.settings) state.settings = {};
  state.settings.terminalColor = color;
  save();
  applyTheme();
}

function updateTerminalBannerVisibility() {
  const banner = document.getElementById('terminal-login-banner');
  if (!banner) return;
  const theme = (state.settings && state.settings.theme) || 'default';
  const dismissed = sessionStorage.getItem('helm_terminal_banner_dismissed') === '1';
  if (theme === 'terminal' && !dismissed) {
    banner.classList.add('visible');
    loadTerminalBanner();
  } else {
    banner.classList.remove('visible');
  }
}

async function loadTerminalBanner() {
  const content = document.getElementById('terminal-banner-content');
  if (!content) return;
  const motd = TERMINAL_MOTD_LINES[Math.floor(Math.random() * TERMINAL_MOTD_LINES.length)];
  let uptimeStr = '—';
  let loadStr = '—';
  try {
    const hasBackend = await checkLocalBackend();
    if (hasBackend) {
      const resp = await fetch('/api/sysstats', { signal: AbortSignal.timeout(5000) });
      const s = await resp.json();
      uptimeStr = formatUptime(s.uptimeSeconds);
      if (s.loadAvg && s.loadAvg.length === 3) {
        loadStr = s.loadAvg.map(n => n.toFixed(2)).join(', ');
      }
    }
  } catch (e) { /* banner still shows with placeholders if this fails */ }

  content.textContent =
`HELM TERMINAL — welcome back
Uptime: ${uptimeStr}    Load average: ${loadStr}

${motd}`;
}

function dismissTerminalBanner() {
  sessionStorage.setItem('helm_terminal_banner_dismissed', '1');
  updateTerminalBannerVisibility();
}
