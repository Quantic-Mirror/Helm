#!/usr/bin/env python3
"""One playlist per newly imported album, written to <library>/Playlists/.

slskd_ingest calls new_album_ids() before the beets import and write_playlists() after:
every album beets added in between (read from beets' own database) gets an .m3u8 listing
its tracks in disc/track order, with paths relative to the Playlists folder so the file
works wherever the library is mounted. An existing playlist is never overwritten.
"""
import os
import re
import sqlite3


def max_album_id(db):
    try:
        c = sqlite3.connect(db, timeout=30)
        try:
            return c.execute("SELECT COALESCE(MAX(id), 0) FROM albums").fetchone()[0]
        finally:
            c.close()
    except sqlite3.Error:
        return 0


def _safe(name):
    return re.sub(r"\s+", " ", re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", name)).strip(" .") or "Unknown"


def write_playlists(db, library, after_id, log=print):
    """Playlist for every beets album with id > after_id. -> [playlist file names written]."""
    out_dir = os.path.join(library, "Playlists")
    written = []
    try:
        c = sqlite3.connect(db, timeout=30)
    except sqlite3.Error:
        return written
    try:
        albums = c.execute("SELECT id, albumartist, album, year FROM albums WHERE id > ? ORDER BY id",
                           (after_id,)).fetchall()
        for aid, artist, album, year in albums:
            rows = c.execute("SELECT CAST(path AS TEXT), disc, track FROM items WHERE album_id=? "
                             "ORDER BY disc, track, path", (aid,)).fetchall()
            files = [os.path.join(library, p) for p, _d, _t in rows
                     if os.path.isfile(os.path.join(library, p))]
            if not files:
                continue
            name = _safe(f"{artist} - {album}" + (f" ({year})" if year else "")) + ".m3u8"
            dest = os.path.join(out_dir, name)
            if os.path.exists(dest):
                continue
            os.makedirs(out_dir, exist_ok=True)
            with open(dest + ".tmp", "w", encoding="utf-8") as f:
                f.write("#EXTM3U\n#PLAYLIST:" + f"{artist} - {album}\n")
                f.writelines(os.path.relpath(p, out_dir) + "\n" for p in files)
            os.replace(dest + ".tmp", dest)
            written.append(name)
            log(f"playlist: {name} ({len(files)} tracks)")
    finally:
        c.close()
    return written
