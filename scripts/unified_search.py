#!/usr/bin/env python3
"""The non-Soulseek sources for Helm's unified music search.

Your own library is searched too, so you see what you already have first.
The Soulseek tab already runs a live slskd search. This adds Internet Archive
(no key needed) and YouTube (through the audio backend's yt-dlp search) so one
query shows every place the music could come from. Each source fails on its
own: one being down never hides the others.
"""
import json
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ARCHIVE_URL = "https://archive.org/advancedsearch.php"
LIMIT = 8
TIMEOUT = 15


def _lucene(q):
    """Quote a user query as one Lucene phrase so operators in it stay literal."""
    return '"' + q.replace("\\", " ").replace('"', " ").strip() + '"'


def search_archive(q):
    """Internet Archive audio items matching title or artist, most downloaded first."""
    phrase = _lucene(q)
    params = [("q", f"(title:{phrase} OR creator:{phrase}) AND mediatype:audio"),
              ("fl[]", "identifier"), ("fl[]", "title"), ("fl[]", "creator"),
              ("fl[]", "year"), ("sort[]", "downloads desc"),
              ("rows", str(LIMIT)), ("output", "json")]
    url = ARCHIVE_URL + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "Helm/1.0"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        docs = json.load(r)["response"]["docs"]
    out = []
    for d in docs:
        creator = d.get("creator")
        if isinstance(creator, list):
            creator = ", ".join(creator)
        out.append({"id": d["identifier"], "title": d.get("title") or d["identifier"],
                    "creator": creator or "", "year": d.get("year"),
                    "url": "https://archive.org/details/" + d["identifier"]})
    return out


def search_youtube(q, audio_get):
    """YouTube hits via the audio backend. `audio_get(path_and_query)` returns
    (status, body_bytes, headers), as helm_server.proxy_to_audio does."""
    status, body, _ = audio_get("/api/audio/search?q=" + urllib.parse.quote(q))
    data = json.loads(body or b"{}")
    if status != 200:
        raise RuntimeError(data.get("error") or f"HTTP {status}")
    return [{"id": r["id"], "title": r["title"], "creator": r.get("uploader") or "",
             "duration": r.get("duration"),
             "url": "https://www.youtube.com/watch?v=" + r["id"]}
            for r in data.get("results", [])[:LIMIT] if r.get("id")]


def search_library(q, audio_get):
    """Albums already in the library (MPD on hyperion, via the audio backend)."""
    status, body, _ = audio_get("/api/audio/library?q=" + urllib.parse.quote(q))
    data = json.loads(body or b"{}")
    if status != 200:
        raise RuntimeError(data.get("error") or f"HTTP {status}")
    return data.get("albums", [])


def search_others(q, audio_get):
    """Run every non-Soulseek source in parallel. -> {"results": {...}, "errors": {...}}"""
    sources = {"library": lambda: search_library(q, audio_get),
               "archive": lambda: search_archive(q),
               "youtube": lambda: search_youtube(q, audio_get)}
    results, errors = {}, {}
    with ThreadPoolExecutor(len(sources)) as ex:
        futs = {name: ex.submit(fn) for name, fn in sources.items()}
        for name, fut in futs.items():
            try:
                results[name] = fut.result()
            except Exception as e:  # noqa: BLE001 - one source must not sink the rest
                results[name], errors[name] = [], str(e)[:200]
    return {"results": results, "errors": errors}
