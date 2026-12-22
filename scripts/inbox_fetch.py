#!/usr/bin/env python3
"""Fetch a YouTube video's audio or an Internet Archive item into the music
Inbox, where the ingest job (slskd_ingest.py) picks it up like any download.

Files are fetched into a hidden `.partial-*` dir (the ingest skips dot dirs)
and renamed into place only when complete, so it never sees a half download.
Runs on hyperion, from audio_grabber_server.py.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import urllib.parse
import urllib.request

INBOX = os.environ.get("SLSKD_INBOX", "/mnt/SharedStuff/Music/Inbox")
AUDIO_EXTS = {".flac", ".mp3", ".ogg", ".opus", ".m4a", ".wav", ".aiff"}
ARCHIVE_FORMATS = {"Flac", "VBR MP3", "MP3", "128Kbps MP3", "64Kbps MP3", "Ogg Vorbis", "Opus",
                   "WAVE", "AIFF", "Apple Lossless Audio", "256Kbps MP3", "192Kbps MP3"}
MAX_BYTES = 2 * 1024**3
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
YT_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
UA = {"User-Agent": "Helm/1.0"}


def _finish(partial, name):
    """Move a finished download into the Inbox under a unique name."""
    dest, n = os.path.join(INBOX, name), 1
    while os.path.exists(dest):
        n += 1
        dest = os.path.join(INBOX, f"{name} ({n})")
    os.rename(partial, dest)
    return dest


def _partial():
    os.makedirs(INBOX, exist_ok=True)
    return tempfile.mkdtemp(prefix=".partial-", dir=INBOX)


def archive_plan(identifier):
    """Pick the files to fetch for an Archive item: original audio files only,
    skipping the derivative copies. -> (files, total_bytes). Raises ValueError."""
    if not ID_RE.match(identifier or ""):
        raise ValueError("Invalid Internet Archive identifier")
    url = "https://archive.org/metadata/" + urllib.parse.quote(identifier)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
        meta = json.load(r)
    files = [f for f in meta.get("files", [])
             if f.get("source") == "original" and f.get("format") in ARCHIVE_FORMATS
             and os.path.splitext(f.get("name", ""))[1].lower() in AUDIO_EXTS]
    if not files:
        raise ValueError("No audio files in that item")
    total = sum(int(f.get("size") or 0) for f in files)
    if total > MAX_BYTES:
        raise ValueError(f"Item is {total / 1024**3:.1f} GB, over the {MAX_BYTES // 1024**3} GB limit")
    return files, total


def fetch_archive(identifier, files):
    partial = _partial()
    try:
        for f in files:
            name = os.path.basename(f["name"])  # flatten; never trust paths from metadata
            url = f"https://archive.org/download/{urllib.parse.quote(identifier)}/{urllib.parse.quote(f['name'])}"
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r, \
                    open(os.path.join(partial, name), "wb") as out:
                shutil.copyfileobj(r, out)
        return _finish(partial, f"Archive - {identifier}")
    except BaseException:
        shutil.rmtree(partial, ignore_errors=True)
        raise


def fetch_youtube(video_id, ytdlp_cmd, env):
    """`ytdlp_cmd` is the grabber's [yt-dlp, *cookie/proxy args] prefix."""
    if not YT_RE.match(video_id or ""):
        raise ValueError("Invalid YouTube video id")
    partial = _partial()
    try:
        cmd = ytdlp_cmd + ["-x", "--embed-metadata", "--no-playlist", "--no-warnings",
                           "-o", os.path.join(partial, "%(title).150B.%(ext)s"),
                           "https://www.youtube.com/watch?v=" + video_id]
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=600, env=env)
        if r.returncode != 0 or not os.listdir(partial):
            tail = [l for l in (r.stderr or r.stdout).splitlines() if l.strip()]
            raise RuntimeError(" / ".join(tail[-2:]) or f"yt-dlp exited {r.returncode}")
        return _finish(partial, f"YouTube - {video_id}")
    except BaseException:
        shutil.rmtree(partial, ignore_errors=True)
        raise
