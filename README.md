# Helm

A self-hosted personal dashboard: bookmarks, feeds, calendar, widgets, music tools, and multi-device sync, served by a stdlib-only Python backend. Runs bare-metal or in a container (see [CONTAINER_SETUP.md](CONTAINER_SETUP.md)).

---

## Screenshots
![Main page](screenshots/helm_main.png)
![YouTube Feeds](screenshots/helm_youtube.png)

---

## Features

Tabs can be shown or hidden from the **Tabs ▾** menu. Music, Wiki, Journal, Reader, History and Logs start hidden on a fresh install.

### Tabs

- **Bookmarks** - Bookmark columns with drag-and-drop, tags, favorites, search, and folder sorting. Imports and exports Netscape HTML and JSON.
- **YouTube Feeds** - Follow channels by ID or handle and browse their latest videos in a carousel per channel. Videos can open on YouTube or an Invidious instance.
- **News** - RSS and Atom sources shown as per-source cards or one combined timeline. Headlines open in a built-in reader.
- **Calendar** - Events in month or agenda view, with configurable reminders and an upcoming-events strip on the dashboard.
- **Services** - Status of the monitored Docker containers, with start/stop/restart for the controllable ones. Also shows network addresses and Tailscale peers.
- **Music** - Manage and grow a music library, in five sections:
  - *Releases*: recent indie-pop and related albums from MusicBrainz, which you can save or dismiss.
  - *Discover*: pick an artist from your library to see similar artists and the studio albums you're missing.
  - *Soulseek*: search your library and Soulseek together, then download from a chosen source through slskd.
  - *Library health*: find low-quality, incomplete, duplicate, unreadable or poorly tagged files (see [LIBRARY-HEALTH-GUIDE.md](LIBRARY-HEALTH-GUIDE.md)).
  - *Favorites*: save tracks from YouTube links, watch them with synced lyrics, explore related artists, and send them to Soulseek.
- **Wiki** - A Markdown wiki ([LeafWiki](https://github.com/perber/leafwiki)) embedded through a TLS proxy.
- **Journal** - An encrypted diary ([DailyTxT](https://github.com/PhiTux/DailyTxT)) embedded the same way.
- **Reader** - [FreshRSS](https://freshrss.org), embedded for full feed reading.
- **History** - Browser-history search with [Hister](https://github.com/asciimoo/hister). Press `\\` anywhere for a quick search.
- **Logs** - Live `docker logs` for the monitored services, filterable by service, level and text.

### Dashboard widgets

- **Search** - Search with SearXNG (runs alongside Helm), Startpage or YouTube.
- **Weather** and **Sun & Moon** - Local conditions, sunrise/sunset and moon phase.
- **Notes** and **To Do** - Quick notes and a checklist.
- **Clock** - Clock and timer.
- **Sys Stats** - CPU, memory and disk usage of the host.
- **SomaFM Now Playing** and **SomaFM Lyrics** - Current track on a SomaFM station, with lyrics. Can also control a background radio player on the audio host.
- **On This Day**, **Random Wikipedia Article**, **Quote of the Day** and **Comics** - Daily reading.
- **Password Vault** - Search and manage a `pass` password store running on a separate host.

### General

- **Profiles** - Personal and Work profiles, each with its own bookmarks and YouTube channels.
- **Multi-device sync** - The server holds the canonical state; changes sync silently across devices.
- **Backups and export** - Rolling server snapshots (10 most recent), plus plain or AES-256-GCM encrypted config export.
- **Themes** - Default and terminal themes, custom backgrounds and adjustable density.
- **Mail indicator** - Unread notification count on the logo and favicon.
- **Access token and HTTPS** - Optional bearer token for `/api/*` (`helm_token.txt`, set per device under Data ▾), and HTTPS when `cert.pem` / `key.pem` are present.
- **Bookmarklet and Firefox extension** - Save the current page to Helm.

---

## Requirements

- Python 3.8 or later (standard library only — no pip dependencies)
- A modern browser (tested only on Waterfox)

---

## File Structure

```
helm/
├── index.html              # Frontend markup
├── static/                 # Frontend scripts (js/) and styles (css/), no build step
├── scripts/                # Timer jobs, digests, Soulseek/library tooling, tests
├── helm_server.py          # Python backend: static files, feed proxy, state sync,
│                           #   service/log monitoring, vault + audio proxies
├── vault_server.py         # Standalone pass-backed password vault (runs on a separate host)
├── vault_api.py            #   its request logic
├── audio_grabber_server.py # Music library, discovery, yt-dlp info and radio control (runs on the audio host)
├── emit_event.py           # CLI used by external backup scripts to POST to /api/backup-events
├── helm_tls_proxy.py       # Generic TLS reverse proxy that fronts LeafWiki, DailyTxT and FreshRSS
│                           #   so they can be iframed cross-origin
├── manifest.json           # PWA manifest
├── sw.js                   # Service worker (offline app shell cache)
├── icon-192.png            # PWA icon
├── icon-512.png            # PWA icon
├── helm-extension/         # Firefox browser extension
│   └── manifest.json + background/ popup/ content/ icons/
├── Dockerfile.helm         # Container image (code baked in)
├── docker-compose.yml      # helm, leafwiki, dailytxt, freshrss (+ proxies), searxng, autoheal
├── CONTAINER_SETUP.md      # Container / VPS deployment guide
├── client-fixes/          # Scripts for the *browser* machine, not the server:
│   └── tailscale-windscribe-fix.{sh,service}  #   keeps Tailscale reachable under Windscribe
├── data/                   # State dir (not committed — created at runtime):
│   ├── marks_state.json    #   live state database
│   ├── helm-backups/       #   rolling snapshots
│   ├── backup_events.json  #   backup-pipeline event feed
│   ├── cert.pem / key.pem  #   TLS (generate locally; enables HTTPS)
│   └── *_token.txt         #   shared secrets: helm_token.txt (API auth), vault_token.txt,
│                           #   audio_token.txt, backup_token.txt
├── leafwiki-data/          # LeafWiki's own data dir (not committed — Wiki tab's pages)
├── dailytxt-data/          # DailyTxT's own data dir (not committed — Journal tab's entries)
└── searxng-settings/, searxng-data/  # SearXNG's own config/data dirs (not committed)
```

> The state dir is `data/` under the container bind-mount, or the directory
> containing `helm_server.py` when run bare-metal — set explicitly with
> `HELM_STATE_DIR`.

---

## Quick Start

### Bare-metal

```bash
git clone git@github.com:Quantic-Mirror/Helm.git
cd Helm
python3 helm_server.py 8080
```

Open `http://localhost:8080` in your browser. State is written next to
`helm_server.py` unless `HELM_STATE_DIR` is set.

### Container

```bash
git clone git@github.com:Quantic-Mirror/Helm.git
cd Helm
cp .env.example .env      # then edit — see CONTAINER_SETUP.md
docker compose up -d
```

The code is baked into the image; mutable state lives in `./data`. Full
walkthrough (Tailscale / public modes, the separate vault + audio hosts, the
backup token) in [CONTAINER_SETUP.md](CONTAINER_SETUP.md).

---

## HTTPS Setup (required for encrypted export and multi-device use)

Generate a local certificate authority and a server certificate signed by it:

```bash
# Create your local CA (do this once)
openssl genrsa -out helm-ca.key 2048
openssl req -x509 -new -nodes -key helm-ca.key -sha256 -days 3650 \
  -out helm-ca.crt -subj "/CN=Helm Local CA"

# Generate the server certificate (CN = the hostname or IP you'll reach Helm at)
openssl genrsa -out key.pem 2048
openssl req -new -key key.pem -out helm.csr -subj "/CN=your-server"

# Write the extension config (replace IP and hostname to match your server)
cat > /tmp/helm-ext.cnf << 'EOF'
subjectAltName=IP:IP_ADDRESS_OF_SERVER,DNS:HOSTNAME_OF_SERVER,DNS:localhost
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
EOF

# Sign with your CA
openssl x509 -req -in helm.csr \
  -CA helm-ca.crt -CAkey helm-ca.key -CAcreateserial \
  -out cert.pem -days 365 -sha256 -extfile /tmp/helm-ext.cnf
```

Place `cert.pem` and `key.pem` in the state dir (next to `helm_server.py` bare-metal, or `./data` for the container). The server detects them automatically and starts in HTTPS mode.

For a container on a VPS reached over Tailscale, a self-signed cert with `CN=<Tailscale-IP>` is enough — see [CONTAINER_SETUP.md](CONTAINER_SETUP.md).

Import `helm-ca.crt` into your browser on each device:
- **Firefox / Waterfox desktop**: Settings → Search "cert" → View Certificates → Authorities → Import → check "Trust this CA to identify websites"
- **Firefox / Waterfox Android**: Install `helm-ca.crt` into Android via Settings → Security → Install a certificate, then in Waterfox go to `about:config` and set `security.enterprise_roots.enabled` to `true`

---

## Running as a systemd User Service (Linux)

For a bare-metal install. The container path (`docker compose up -d`, with
`restart: unless-stopped`) is described in [CONTAINER_SETUP.md](CONTAINER_SETUP.md).

Create `~/.config/systemd/user/helm.service`:

```ini
[Unit]
Description=Helm dashboard server
After=network.target

[Service]
WorkingDirectory=/home/youruser/helm
ExecStart=/usr/bin/python3 helm_server.py 8080
Restart=on-failure
RestartSec=5
StartLimitIntervalSec=60
StartLimitBurst=5

[Install]
WantedBy=default.target
```

Enable and start it:

```bash
systemctl --user daemon-reload
systemctl --user enable --now helm.service
```

---

## Browser Extension

The `helm-extension/` folder contains a Firefox extension that adds a toolbar button to save the current page directly to Helm, with folder selection and a duplicate-detection indicator.

To install without the extension store, load it temporarily via `about:debugging` → This Firefox → Load Temporary Add-on → select `manifest.json`.

For a permanent install, submit the zip to [addons.mozilla.org](https://addons.mozilla.org) as a self-distributed (unlisted) add-on to get it signed without a public listing.

---

## API Endpoints

The backend exposes several endpoints alongside serving the static files:

| Endpoint | Method | Description |
|---|---|---|
| `/api/health` | GET | `{"status":"ok","service":"marks-local-server"}` — frontend backend-detection probe |
| `/api/state` | GET / PUT | Read or write the full dashboard state (last-write-wins) |
| `/api/config` | GET | Runtime hostnames/URLs (`SERVER_HOST`, `searxng_url`, …) so the frontend hardcodes nothing |
| `/api/proxy?url=` | GET | CORS proxy for RSS/Atom feed fetching (`http`/`https` only) |
| `/api/sysstats` | GET | Host CPU, memory, disk, and uptime for the Host Stats widget |
| `/api/network` | GET | Private/public IPv4 & IPv6 for the Services page network card |
| `/api/tailscale` | GET | Tailscale peer status |
| `/api/notifications` | GET / POST | Unread notifications for the mail indicator |
| `/api/backups` | GET | List of rolling state snapshots |
| `/api/backups/<file>` | GET | Download one snapshot (path-traversal guarded) |
| `/api/services` | GET | Status of the monitored Docker containers |
| `/api/services/<id>` | POST | `{"action":"start\|stop\|restart"}` for a controllable service |
| `/api/logs?service=` | GET | Merged `docker logs` for the monitored services, newest first |
| `/api/backup-events` | GET | Backup-pipeline event feed (`{events, updated_at}`) |
| `/api/backup-events` | POST | Ingest one event — requires `X-Backup-Token` (see `emit_event.py`) |
| `/api/vault/*` | GET / POST | Proxied to `vault_server.py` on the vault host (shared-token auth) |
| `/api/slskd/*` | GET / POST | Soulseek search, download and staging |
| `/api/search/library?q=` | GET | Search the music library index |
| `/api/releases` | GET | Recent releases from MusicBrainz (cached) |
| `/api/audio/*` | GET / POST | Proxied to `audio_grabber_server.py` on the audio host (shared-token auth) |
| `/api/musicxplorer/bandinfo?artist=` | GET | Official links (MusicBrainz + Wikidata) and related artists (ListenBrainz labs API) in one call — no API key needed |

All `/api/*` routes (except `GET /api/health` and `POST /api/backup-events`) require `Authorization: Bearer <token>` when `helm_token.txt` exists in the state dir; `GET /api/backups*` also accepts the backup pipeline's `X-Backup-Token`. With no `helm_token.txt`, auth is disabled.

---

## Multi-Device Sync

The server holds the canonical state in `marks_state.json` (in the state dir). Every device pulls the server state on page load and pushes any local changes within 600 ms of a save. The polling interval is 5 seconds. Sync is silent — no dialogs, no conflict prompts. Last write wins.

---

## License

AGPL-3.0
