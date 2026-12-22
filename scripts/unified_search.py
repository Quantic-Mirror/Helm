#!/usr/bin/env python3
"""Library half of Helm's Soulseek-tab search: albums you already own, found
through the audio backend on hyperion (which talks to MPD)."""
import json
import urllib.parse


def search_library(q, audio_get):
    """`audio_get(path_and_query)` returns (status, body_bytes, headers), as
    helm_server.proxy_to_audio does. -> list of albums."""
    status, body, _ = audio_get("/api/audio/library?q=" + urllib.parse.quote(q))
    data = json.loads(body or b"{}")
    if status != 200:
        raise RuntimeError(data.get("error") or f"HTTP {status}")
    return data.get("albums", [])
