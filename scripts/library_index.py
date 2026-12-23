#!/usr/bin/env python3
"""Host-independent index of the music library.

Replaces MPD as the thing Helm asks "what do I own?". Walks the library
folder, reads tags with mutagen, and caches them in SQLite so only new or
changed files are re-read. Works the same on Linux and Windows/WSL2 -- only
LIBRARY_DIR differs. Needs `mutagen` (pacman python-mutagen, apt python3-mutagen).

Env: LIBRARY_DIR (default /mnt/SharedStuff/Music), LIBRARY_INDEX_DB
(default ~/.cache/helm/library_index.db), LIBRARY_RESCAN_SECS (default 600).
"""
import os
import sqlite3
import threading
import time

LIBRARY_DIR = os.environ.get("LIBRARY_DIR") or "/mnt/SharedStuff/Music"
DB_PATH = os.environ.get("LIBRARY_INDEX_DB") or os.path.expanduser("~/.cache/helm/library_index.db")
RESCAN_SECS = int(os.environ.get("LIBRARY_RESCAN_SECS", "600"))
EXTS = {".mp3", ".flac", ".m4a", ".mp4", ".aac", ".ogg", ".oga", ".opus", ".wma",
        ".ape", ".wv", ".mpc", ".wav", ".aif", ".aiff", ".dsf", ".dff"}
LIMIT = 200

_lock = threading.Lock()
_state = {"last": 0.0, "running": False, "error": ""}

_SCHEMA = """CREATE TABLE IF NOT EXISTS tracks(
  path TEXT PRIMARY KEY, mtime REAL, size INTEGER,
  title TEXT, artist TEXT, albumartist TEXT, album TEXT, date TEXT,
  track TEXT, mbid TEXT, duration REAL, bitrate INTEGER DEFAULT 0)"""
_BAD = "CREATE TABLE IF NOT EXISTS bad(path TEXT PRIMARY KEY, err TEXT)"


def _db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    c = sqlite3.connect(DB_PATH, timeout=30)
    c.execute(_SCHEMA)
    c.execute(_BAD)
    if "bitrate" not in [r[1] for r in c.execute("PRAGMA table_info(tracks)")]:
        c.execute("ALTER TABLE tracks ADD COLUMN bitrate INTEGER DEFAULT 0")
        c.execute("UPDATE tracks SET mtime=0")  # force one re-read to fill bitrate
        c.commit()
    return c


def _first(tags, key):
    v = tags.get(key)
    if not v:
        return ""
    return str(v[0] if isinstance(v, (list, tuple)) else v).strip()


def _read_tags(full):
    import mutagen
    f = mutagen.File(full, easy=True)
    if f is None:
        return None
    t = f.tags or {}
    mbid = _first(t, "musicbrainz_albumartistid") or _first(t, "musicbrainz_artistid")
    return {
        "title": _first(t, "title"), "artist": _first(t, "artist"),
        "albumartist": _first(t, "albumartist"), "album": _first(t, "album"),
        "date": _first(t, "date"), "track": _first(t, "tracknumber"),
        "mbid": mbid.split(";")[0].strip(),
        "duration": float(getattr(f.info, "length", 0) or 0),
        "bitrate": int(getattr(f.info, "bitrate", 0) or 0),
    }


def refresh():
    """Scan the library folder; re-read only new/changed files. -> (added, removed)."""
    with _lock:
        if _state["running"]:
            return (0, 0)
        _state["running"] = True
    try:
        c = _db()
        known = {p: (m, s) for p, m, s in c.execute("SELECT path, mtime, size FROM tracks")}
        import mutagen  # noqa: F401 -- fail loudly if missing, never cache blanks
        known_bad = {r[0] for r in c.execute("SELECT path FROM bad")}
        seen, added, batch, failed = set(), 0, 0, 0
        for root, _dirs, files in os.walk(LIBRARY_DIR):
            _dirs[:] = [d for d in _dirs if d != ".helm-trash"]  # duplicate-cleanup holding area
            for name in files:
                if os.path.splitext(name)[1].lower() not in EXTS:
                    continue
                full = os.path.join(root, name)
                rel = os.path.relpath(full, LIBRARY_DIR).replace(os.sep, "/")
                seen.add(rel)
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                if known.get(rel) == (st.st_mtime, st.st_size):
                    continue
                try:
                    tg = _read_tags(full)
                except Exception as ex:
                    failed += 1
                    c.execute("INSERT OR REPLACE INTO bad VALUES(?,?)", (rel, type(ex).__name__))
                    continue  # unreadable file: leave it out so a later scan retries
                if tg is None:
                    continue
                c.execute("DELETE FROM bad WHERE path=?", (rel,))
                c.execute("INSERT OR REPLACE INTO tracks VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                          (rel, st.st_mtime, st.st_size, tg["title"], tg["artist"],
                           tg["albumartist"], tg["album"], tg["date"], tg["track"],
                           tg["mbid"], tg["duration"], tg["bitrate"]))
                added += 1
                batch += 1
                if batch >= 500:
                    c.commit()
                    batch = 0
        gone = [p for p in known if p not in seen]
        # Only prune if the scan saw files; an unmounted drive must not wipe the cache.
        if seen:
            c.executemany("DELETE FROM tracks WHERE path=?", [(p,) for p in gone])
            c.executemany("DELETE FROM bad WHERE path=?", [(p,) for p in known_bad - seen])
        else:
            gone = []
        c.commit()
        c.close()
        _state["error"] = (f"no audio files under {LIBRARY_DIR}" if not seen
                            else (f"{failed} unreadable files" if failed else ""))
        return (added, len(gone))
    except Exception as e:  # keep serving the cached index
        _state["error"] = str(e)
        return (0, 0)
    finally:
        _state["last"] = time.time()
        _state["running"] = False


def ensure_fresh():
    """Kick off a background rescan if the index is stale. Never blocks a request."""
    if _state["running"] or time.time() - _state["last"] < RESCAN_SECS:
        return
    threading.Thread(target=refresh, daemon=True).start()


def _rows(sql, args=()):
    ensure_fresh()
    c = _db()
    try:
        return c.execute(sql, args).fetchall()
    finally:
        c.close()


def search(q):
    """Songs whose title/artist/album/path contain every word of q, grouped by album.
    -> [{"artist","album","date","tracks":[{"title","track","file"}]}]"""
    words = q.split()[:8]
    if not words:
        return []
    hay = "(path || ' ' || title || ' ' || artist || ' ' || albumartist || ' ' || album)"
    where = " AND ".join(f"{hay} LIKE ? ESCAPE '\\'" for _ in words)
    likes = ["%" + w.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%" for w in words]
    rows = _rows(f"SELECT path,title,artist,albumartist,album,date,track FROM tracks "
                 f"WHERE {where} LIMIT {LIMIT}", likes)
    albums = {}
    for path, title, artist, aa, album, date, track in rows:
        key_artist = aa or artist or "Unknown artist"
        key_album = album or "(no album)"
        a = albums.setdefault((key_artist, key_album), {
            "artist": key_artist, "album": key_album, "date": (date or "")[:4], "tracks": []})
        a["tracks"].append({"title": title or os.path.basename(path),
                            "track": track or "", "file": path})
    out = sorted(albums.values(), key=lambda a: (a["artist"].lower(), a["album"].lower()))
    for a in out:
        a["tracks"].sort(key=lambda t: (int(t["track"].split("/")[0]) if t["track"].split("/")[0].isdigit() else 999,
                                        t["title"]))
    return out


def artists():
    """-> {name: {"mbid": str, "songs": int}} for every album artist (artist if untagged)."""
    out = {}
    for name, mbid, n in _rows(
            "SELECT COALESCE(NULLIF(albumartist,''), artist) AS a, "
            "MAX(mbid), COUNT(*) FROM tracks GROUP BY a"):
        if name:
            out[name] = {"mbid": mbid or "", "songs": n}
    return out


def all_tracks():
    """MPD-style dicts (file, Title, Artist, Album, Time) for every track."""
    return [{"file": p, "Title": t, "Artist": a, "Album": al, "Time": str(d or 0)}
            for p, t, a, al, d in _rows("SELECT path,title,artist,album,duration FROM tracks")]


def album_rows():
    """Every track with the fields the health report needs."""
    return _rows("SELECT path,title,artist,albumartist,album,date,track,mbid,duration,bitrate FROM tracks")


def bad_files():
    return [r[0] for r in _rows("SELECT path FROM bad ORDER BY path")]


def forget(paths):
    """Drop moved/deleted files from the index right away (the next scan would too)."""
    c = _db()
    try:
        c.executemany("DELETE FROM tracks WHERE path=?", [(p,) for p in paths])
        c.commit()
    finally:
        c.close()


def count():
    return _rows("SELECT COUNT(*) FROM tracks")[0][0]


if __name__ == "__main__":
    t0 = time.time()
    add, rem = refresh()
    print(f"added/updated {add}, removed {rem}, total {count()}, {time.time() - t0:.0f}s, "
          f"error={_state['error'] or 'none'}")
