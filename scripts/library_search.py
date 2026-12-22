#!/usr/bin/env python3
"""Search the local music library through MPD, which indexes all of it.

Runs on hyperion (from audio_grabber_server.py). Talks the MPD text protocol
directly, so it needs no client library.
"""
import os
import socket

MPD_SOCKET = os.environ.get("MPD_SOCKET", f"/run/user/{os.getuid()}/mpd/socket")
LIMIT = 200


def _q(s):
    """Quote a value for the MPD protocol."""
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _command(sock_file, line):
    sock_file.write((line + "\n").encode())
    sock_file.flush()
    out = []
    while True:
        raw = sock_file.readline()
        if not raw:
            raise RuntimeError("MPD closed the connection")
        text = raw.decode("utf-8", "replace").rstrip("\n")
        if text == "OK":
            return out
        if text.startswith("ACK"):
            raise RuntimeError(text)
        out.append(text)


def search(q):
    """Songs whose any tag contains every word of q, grouped by album.
    -> [{"artist","album","date","tracks":[{"title","track","file"}]}]"""
    words = q.split()[:8]
    if not words:
        return []
    expr = "(" + " AND ".join(f"(any contains {_q(w)})" for w in words) + ")"
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(10)
        s.connect(MPD_SOCKET)
        f = s.makefile("rwb")
        f.readline()  # greeting
        lines = _command(f, f"search {_q(expr)} window 0:{LIMIT}")
    songs, cur = [], None
    for line in lines:
        key, _, val = line.partition(": ")
        if key == "file":
            cur = {"file": val}
            songs.append(cur)
        elif cur is not None:
            cur[key.lower()] = val
    albums = {}
    for sg in songs:
        artist = sg.get("albumartist") or sg.get("artist") or "Unknown artist"
        album = sg.get("album") or "(no album)"
        a = albums.setdefault((artist, album), {
            "artist": artist, "album": album, "date": sg.get("date", "")[:4], "tracks": []})
        a["tracks"].append({"title": sg.get("title") or os.path.basename(sg["file"]),
                            "track": sg.get("track", ""), "file": sg["file"]})
    out = sorted(albums.values(), key=lambda a: (a["artist"].lower(), a["album"].lower()))
    for a in out:
        a["tracks"].sort(key=lambda t: (int(t["track"].split("/")[0]) if t["track"].split("/")[0].isdigit() else 999, t["title"]))
    return out
