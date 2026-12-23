async function openBackupsModal() {
  document.getElementById('backups-modal').style.display = 'flex';
  await loadBackupsList();
}

async function loadBackupsList() {
  const listEl = document.getElementById('backups-list');
  listEl.innerHTML = '<div style="color:var(--text-dim);font-size:12px;text-align:center;padding:20px">Loading…</div>';

  const hasBackend = await checkLocalBackend();
  if (!hasBackend) {
    listEl.innerHTML = '<div style="color:var(--text-dim);font-size:12px;text-align:center;padding:20px">Backups require the local backend (marks_server.py).<br>Not reachable right now.</div>';
    return;
  }

  try {
    const resp = await fetch('/api/backups');
    const data = await resp.json();
    const backups = data.backups || [];

    if (backups.length === 0) {
      listEl.innerHTML = '<div style="color:var(--text-dim);font-size:12px;text-align:center;padding:20px">No backups yet.<br>One is written automatically after your first save.</div>';
      return;
    }

    listEl.innerHTML = backups.map(b => {
      const date = new Date(b.createdAt * 1000);
      const label = date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const kb = (b.size / 1024).toFixed(1) + ' KB';
      return `
        <div class="backup-row">
          <div class="backup-info">
            <span class="backup-label">${escHtml(label)}</span>
            <span class="backup-size">${escHtml(kb)}</span>
          </div>
          <div class="backup-actions">
            <button class="btn backup-dl-btn" data-filename="${escHtml(b.filename)}" title="Download this snapshot">↓</button>
            <button class="btn backup-restore-btn" data-filename="${escHtml(b.filename)}" title="Restore this snapshot">Restore</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.backup-restore-btn').forEach(btn => {
      btn.onclick = () => restoreBackup(btn.dataset.filename);
    });
    listEl.querySelectorAll('.backup-dl-btn').forEach(btn => {
      btn.onclick = () => downloadBackupFile(btn.dataset.filename);
    });
  } catch(err) {
    listEl.innerHTML = `<div style="color:var(--red);font-size:12px;text-align:center;padding:20px">Could not load backups:<br>${escHtml(err.message)}</div>`;
  }
}

async function downloadBackupFile(filename) {
  // A bare <a href="/api/backups/…" download>
  // link can't carry the Authorization header wrapFetchWithToken() attaches
  // to fetch() calls, so it 401s once helm_token.txt is configured. Fetch
  // through the authenticated fetch() and hand the browser a blob: URL.
  try {
    const resp = await fetch('/api/backups/' + encodeURIComponent(filename));
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const blob = await resp.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch(e) {
    toast('Could not download: ' + e.message);
  }
}

async function restoreBackup(filename) {
  const date = filename.replace('helm-backup-', '').replace('.json', '');
  if (!confirm(`Restore the snapshot from ${date}?\n\nThis will REPLACE your current bookmarks, folders, feeds, and settings with the saved version. This cannot be undone (though your current state is itself a backup candidate if saved recently).`)) return;

  try {
    const resp = await fetch('/api/backups/' + encodeURIComponent(filename));
    if (!resp.ok) throw new Error(`Server returned ${resp.status}`);
    const envelope = await resp.json();

    // The backup file is a full state envelope {state, version, updatedAt}
    // We want just the state, then push it as a new version to the server.
    const restoredState = envelope.state;
    if (!restoredState || !restoredState.columns) throw new Error('Backup file format not recognised');

    // Load locally
    state = restoredState;
    if (!state.collapsedCols) state.collapsedCols = [];
    if (!state.settings) state.settings = {};
    if (!state.feeds) state.feeds = [];
    if (!state.newsSources) state.newsSources = [];
    if (!state.logEntries) state.logEntries = [];
    // A pre-profiles snapshot has no profile keys — rebuild them before the
    // push so the restored blob carries them: restored data → Personal, Work
    // seeded empty.
    ensureProfiles();
    hydrateActiveProfile();
    localStorage.setItem('marks_v1', JSON.stringify(state));

    // Push to backend as a new save (resets version conflict risk)
    SYNC_VERSION = envelope.version; // align version so the push lands correctly
    await pushStateToBackend();

    afterStateSwap();
    document.getElementById('backups-modal').style.display = 'none';
    toast(`Restored from ${date}`);
  } catch(err) {
    alert('Restore failed: ' + err.message);
  }
}

function saveConfig() {
  writeBackActiveProfile(); // ensure profilePersonal/profileWork in the blob are current
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `helm-config-${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  toast('Config saved — transfer this file to your other device and use Load Config.');
}

const PBKDF2_ITERATIONS = 250000; // deliberately slow to resist brute-forcing a weak password

async function deriveKey(password, salt) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function saveConfigEncrypted() {
  const password = prompt(
    'Set a password to encrypt this backup.\n\n' +
    'Anyone with the file AND this password can read your bookmarks.\n' +
    'Without the password, the file is unreadable — including by you, ' +
    'so don\'t lose it.'
  );
  if (!password) return;
  const confirm1 = prompt('Confirm the password:');
  if (confirm1 !== password) { alert('Passwords did not match. Try again.'); return; }

  writeBackActiveProfile(); // ensure profilePersonal/profileWork in the blob are current
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv   = crypto.getRandomValues(new Uint8Array(12));
    const key  = await deriveKey(password, salt);

    const plaintext = new TextEncoder().encode(JSON.stringify(state));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

    // File layout: salt (16) + iv (12) + ciphertext+tag
    const combined = new Uint8Array(salt.length + iv.length + ciphertext.byteLength);
    combined.set(salt, 0);
    combined.set(iv, salt.length);
    combined.set(new Uint8Array(ciphertext), salt.length + iv.length);

    const blob = new Blob([combined], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `helm-backup-${new Date().toISOString().slice(0,10)}.helm`;
    a.click();
    toast('Encrypted backup saved. Remember your password — it cannot be recovered.');
  } catch(err) {
    alert('Encryption failed: ' + err.message);
  }
}

async function loadConfigEncrypted(file) {
  if (!file) return;
  const password = prompt('Enter the password for this encrypted backup:');
  if (!password) return;

  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf.length < 28) throw new Error('File too small to be a valid encrypted backup');

    const salt = buf.slice(0, 16);
    const iv   = buf.slice(16, 28);
    const ciphertext = buf.slice(28);

    const key = await deriveKey(password, salt);
    let plaintext;
    try {
      plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    } catch {
      throw new Error('Wrong password, or the file is corrupted/not a Helm encrypted backup.');
    }

    const data = JSON.parse(new TextDecoder().decode(plaintext));
    if (!data.columns || !data.bookmarks) {
      alert('Decrypted successfully, but this doesn\'t look like a Helm config.');
      return;
    }

    const summary = [
      `${data.bookmarks.length} bookmarks`,
      `${data.columns.length} folders`,
      data.widgets?.length ? `${data.widgets.length} widgets` : null,
      data.feeds?.length   ? `${data.feeds.length} YouTube channels` : null,
      data.newsSources?.length ? `${data.newsSources.length} news sources` : null,
    ].filter(Boolean).join(', ');
    if (!confirm(`Decrypted: ${summary}.\n\nLoad this and REPLACE everything currently in Helm?`)) return;

    state = {
      columns:       data.columns       || [],
      bookmarks:     data.bookmarks     || [],
      widgets:       data.widgets       || [],
      feeds:         data.feeds         || [],
      newsSources:   data.newsSources   || [],
      collapsedCols: data.collapsedCols || [],
      settings:      data.settings      || {},
      profilePersonal: data.profilePersonal,
      profileWork:     data.profileWork,
    };
    ensureProfiles();        // legacy file with no profile keys → build from live keys
    hydrateActiveProfile();
    save();
    afterStateSwap();
    toast(`Encrypted config loaded: ${summary}`);
  } catch(err) {
    alert('Could not load encrypted backup: ' + err.message);
  }
}

function loadConfig(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target.result);
      // Validate it looks like a Helm config
      if (!data.columns || !data.bookmarks) {
        alert('This doesn\'t look like a Helm config file.\nMake sure you\'re using a file saved with "Save Config".');
        return;
      }
      const summary = [
        `${data.bookmarks.length} bookmarks`,
        `${data.columns.length} folders`,
        data.widgets?.length ? `${data.widgets.length} widgets` : null,
        data.feeds?.length   ? `${data.feeds.length} YouTube channels` : null,
        data.settings && Object.keys(data.settings).length ? 'settings' : null,
      ].filter(Boolean).join(', ');
      if (!confirm(`Load config with ${summary}?\n\nThis will REPLACE everything currently in Helm.`)) return;
      state = {
        columns:       data.columns       || [],
        bookmarks:     data.bookmarks     || [],
        widgets:       data.widgets       || [],
        feeds:         data.feeds         || [],
        newsSources:   data.newsSources   || [],
        logEntries:    data.logEntries    || [],
        collapsedCols: data.collapsedCols || [],
        settings:      data.settings      || {},
        profilePersonal: data.profilePersonal,
        profileWork:     data.profileWork,
      };
      ensureProfiles();        // legacy file with no profile keys → build from live keys
      hydrateActiveProfile();
      save();
      afterStateSwap();
      toast(`Config loaded: ${summary}`);
    } catch(err) {
      alert('Could not read config file: ' + err.message);
    }
  };
  reader.onerror = () => alert('Could not read the file.');
  reader.readAsText(file);
}

function exportData() {
  writeBackActiveProfile(); // ensure profilePersonal/profileWork in the blob are current
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `helm-backup-${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  toast('Exported!');
}

/* IMPORT */
function importFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const text = e.target.result;
    if (file.name.endsWith('.json')) {
      importJSON(text);
    } else if (file.name.endsWith('.html') || file.name.endsWith('.htm')) {
      importNetscapeHTML(text);
    } else {
      // Sniff content
      const trimmed = text.trimStart();
      if (trimmed.startsWith('{')) importJSON(text);
      else if (/<a\s/i.test(trimmed)) importNetscapeHTML(text);
      else alert('Unrecognised file. Export a bookmarks HTML from your browser, or use a Helm JSON backup.');
    }
  };
  reader.onerror = () => alert('Could not read the file.');
  reader.readAsText(file);
}

function importJSON(text) {
  try {
    const data = JSON.parse(text);
    if (data.columns && data.bookmarks) {
      if (!confirm(`Import ${data.bookmarks.length} bookmarks across ${data.columns.length} columns? This will replace your current data.`)) return;
      state = data;
      ensureProfiles();        // legacy file with no profile keys → build from live keys
      hydrateActiveProfile();
      save();
      afterStateSwap();
      toast(`Imported ${data.bookmarks.length} bookmarks`);
    } else {
      alert('Invalid JSON backup — missing columns or bookmarks keys.');
    }
  } catch (err) {
    alert('Could not parse JSON: ' + err.message);
  }
}

function importNetscapeHTML(text) {
  // The Netscape bookmark format uses unclosed tags (<DT>, <p>) that browsers
  // re-parse inconsistently. We scan the raw text directly instead of using
  // DOMParser, mirroring how a streaming HTML parser would handle it.

  const newCols  = [];
  const newBms   = [];
  const folderMap  = {};
  const orderCount = {};
  const stack = [];        // folder-name stack
  let pendingFolder = null; // H3 text seen, waiting for its DL open

  function getOrCreateCol(name) {
    if (folderMap[name] !== undefined) return folderMap[name];
    const id = uid();
    const color = COL_COLORS[(newCols.length + state.columns.length) % COL_COLORS.length];
    newCols.push({ id, title: name, color });
    folderMap[name] = id;
    return id;
  }

  // Tokenise: pull out tags and text nodes in document order
  const tokenRe = /<(\/?)([A-Za-z0-9]+)([^>]*)>|([^<]+)/gi;
  let m;
  let inH3 = false, inA = false;
  let h3Buf = '', aBuf = '', aHref = '';

  while ((m = tokenRe.exec(text)) !== null) {
    const [, slash, tagName, attrs, textNode] = m;

    if (textNode !== undefined) {
      if (inH3) h3Buf += textNode;
      if (inA)  aBuf  += textNode;
      continue;
    }

    const tag = tagName.toUpperCase();
    const isClose = slash === '/';

    if (!isClose) {
      // Opening tag
      if (tag === 'DL') {
        if (pendingFolder !== null) {
          stack.push(pendingFolder);
          pendingFolder = null;
        }
      } else if (tag === 'H3') {
        inH3 = true; h3Buf = '';
      } else if (tag === 'A') {
        // Extract HREF attribute (case-insensitive, handles both quote styles)
        const hrefM = /\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i.exec(attrs);
        aHref = hrefM ? (hrefM[1] ?? hrefM[2] ?? hrefM[3]) : '';
        inA = true; aBuf = '';
      }
    } else {
      // Closing tag
      if (tag === 'DL') {
        if (stack.length) stack.pop();
      } else if (tag === 'H3') {
        inH3 = false;
        pendingFolder = h3Buf.trim() || 'Folder';
      } else if (tag === 'A') {
        inA = false;
        const url = aHref;
        if (url && !url.startsWith('javascript:') && !url.startsWith('place:')) {
          const title   = aBuf.trim() || url;
          const colName = stack.length ? stack[stack.length - 1] : 'Imported';
          const colId   = getOrCreateCol(colName);
          orderCount[colId] = (orderCount[colId] || 0);
          newBms.push({ id: uid(), colId, url, title, tag: null, order: orderCount[colId]++ });
        }
      }
    }
  }

  if (newBms.length === 0) {
    alert("No bookmarks found. Make sure it's a browser bookmark export.");
    return;
  }


  const doReplace = confirm(
    `Found ${newBms.length} bookmarks in ${newCols.length} folder${newCols.length !== 1 ? 's' : ''}.\n\n` +
    `OK = Replace all existing bookmarks\n` +
    `Cancel = Add alongside existing bookmarks`
  );
  const doAppend = !doReplace && confirm(`Add ${newBms.length} bookmarks alongside your existing ones?`);
  if (!doReplace && !doAppend) return;

  if (doReplace) {
    state.columns   = newCols;
    state.bookmarks = newBms;
  } else {
    state.columns.push(...newCols);
    state.bookmarks.push(...newBms);
  }
  save(); render();
  toast(`Imported ${newBms.length} bookmarks across ${newCols.length} folder${newCols.length !== 1 ? 's' : ''}`);
}
