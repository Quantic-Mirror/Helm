const MAIL_POLL_MS = 30 * 1000;

// Single owner of document.title. switchTab() sets the per-tab name; the mail
// indicator prefixes an unread count on top of it. Centralised here because
// two independent writers to document.title is how the prefix gets wiped on
// the next tab switch.
function setDocumentTitle(base) {
  if (base !== undefined) MAIL_TITLE_BASE = base || 'Helm';
  document.title = mailUnreadCount > 0
    ? `(${mailUnreadCount}) ${MAIL_TITLE_BASE}`
    : MAIL_TITLE_BASE;
}

// The favicon is inlined as a data URI in the <head>, so the "unread" variant
// is built here by string-substituting the accent colour rather than shipping a
// second image file. Keeps it to one request and one source of truth.
const HELM_FAVICON_BASE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%230D1117'/%3E%3Cpath d='M9 6h14a2 2 0 0 1 2 2v18l-9-5-9 5V8a2 2 0 0 1 2-2z' fill='%2358A6FF'/%3E%3C/svg%3E";

const HELM_FAVICON_MAIL = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%230D1117'/%3E%3Cpath d='M9 6h14a2 2 0 0 1 2 2v18l-9-5-9 5V8a2 2 0 0 1 2-2z' fill='%23ff3b30'/%3E%3Ccircle cx='24' cy='9' r='6' fill='%23ff3b30'/%3E%3C/svg%3E";

function setFavicon(href) {
  let link = document.querySelector("link[rel~='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    document.head.appendChild(link);
  }
  // Avoid a redundant write: assigning the same href re-triggers a repaint and
  // some browsers refetch the favicon on every set, which flickers the tab.
  if (link.href !== href) link.href = href;
}

function updateMailIndicator(count) {
  mailUnreadCount = count;
  const logo = document.getElementById('helm-logo');
  const badge = document.getElementById('mail-badge');

  if (logo) {
    logo.classList.toggle('has-unread-mail', count > 0);
    // The badge is the only clickable part of the logo; the wordmark still
    // navigates to the dashboard.
    logo.title = count > 0
      ? `${count} unread message${count === 1 ? '' : 's'} — click the badge to mark read`
      : 'Dashboard';
  }
  if (badge) {
    // Cap the displayed number: "99+" stays legible in the pill, and a
    // four-digit count would blow out the topbar layout.
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.title = count > 0 ? 'Mark all as read' : '';
  }
  setFavicon(count > 0 ? HELM_FAVICON_MAIL : HELM_FAVICON_BASE);

  // Re-apply the tab title with the new count. switchTab() owns document.title,
  // so store the count in a variable that setDocumentTitle() reads rather than
  // writing document.title directly here — otherwise the next tab switch wipes
  // the prefix.
  if (typeof setDocumentTitle === 'function') setDocumentTitle();
}

// Mark everything read, then refresh the indicator immediately rather than
// waiting up to 30s for the next poll — the click should feel instant.
async function clearMailIndicator() {
  if (mailUnreadCount === 0) return;
  const previous = mailUnreadCount;
  // Optimistic: drop the badge now, restore it if the request fails.
  updateMailIndicator(0);
  try {
    const resp = await fetch('/api/notifications', {
      method: 'DELETE',
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    await fetchMailCount();
  } catch (e) {
    updateMailIndicator(previous);
    toast('Could not mark mail read: ' + e.message);
  }
}

async function fetchMailCount() {
  try {
    const resp = await fetch('/api/notifications', { signal: AbortSignal.timeout(10000) });
    if (!resp.ok) return;
    const data = await resp.json();
    const items = Array.isArray(data.notifications) ? data.notifications : [];
    // "Unread" = anything not explicitly marked read. The backend currently
    // stores everything unread and nothing marks it read, so this counts all of
    // them — which is correct for a notification signal, since the real read
    // state lives in the mailbox on hyperion, not here.
    const unread = items.filter(n => !n.read).length;
    if (unread !== mailUnreadCount) updateMailIndicator(unread);
  } catch (e) {
    // Silent by design: the backend is local and a transient failure must not
    // clear an indicator that is still accurate. Leave the last known count.
  }
}

function startMailPolling() {
  fetchMailCount();
  if (!mailPollTimer) mailPollTimer = setInterval(fetchMailCount, MAIL_POLL_MS);
}

function stopMailPolling() {
  clearInterval(mailPollTimer);
  mailPollTimer = null;
}
