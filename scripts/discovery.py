#!/usr/bin/env python3
"""Discovery: click an artist in your library, see related artists.

Runs on hyperion (MPD lives there). The browsable artists are every album
artist in MPD. An artist's MBID comes from MPD tags, else a MusicBrainz name
lookup; related artists come from ListenBrainz Labs. No accounts or API keys.
Lookups happen on first click and are cached in ~/.cache/helm/discovery/, so
each artist costs a network round-trip only once (similar lists: 30 days).
"""
import json
import os
import re
import socket
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

MPD_SOCKET = os.environ.get("MPD_SOCKET", f"/run/user/{os.getuid()}/mpd/socket")
CACHE_DIR = os.path.expanduser(os.environ.get("DISCOVERY_CACHE", "~/.cache/helm/discovery"))
UA = "Helm-Discovery/1.0 (personal self-hosted dashboard)"
VARIOUS = "89ad4ac3-39f7-470e-963a-56509c546377"
LB_ALGO = "session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30"
SIMILAR_TTL = 30 * 86400

# Hard filter: never recommend these, never use them as a seed, never show them
# as a "because". The National, Matt Berninger and their projects/members.
_BLOCKED_NAMES = [
    "The National", "Matt Berninger", "El Vy", "Big Red Machine", "LNZNDRF",
    "Aaron Dessner", "Bryce Dessner", "Scott Devendorf", "Bryan Devendorf",
    "Matt Berninger & Brent Knopf", "Brent Knopf", "Cleaners from Venus",
]



def norm(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"^the\s+", "", s)
    return re.sub(r"[^a-z0-9]+", "", s)


BLOCKED = {norm(n) for n in _BLOCKED_NAMES}


def is_blocked(name):
    return norm(name) in BLOCKED


def _q(s):
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _mpd(commands):
    """Send commands, return one list of lines per command."""
    results = []
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(30)
        s.connect(MPD_SOCKET)
        f = s.makefile("rwb")
        f.readline()
        for cmd in commands:
            f.write((cmd + "\n").encode())
            f.flush()
            lines = []
            while True:
                raw = f.readline().decode("utf-8", "replace").rstrip("\n")
                if raw == "OK":
                    break
                if raw.startswith("ACK"):
                    raise RuntimeError(raw)
                lines.append(raw)
            results.append(lines)
    return results


def library_artists():
    """-> {name: {"mbid": str|"", "songs": int}} for every album artist."""
    ids, counts = _mpd(["list albumartist group musicbrainz_albumartistid",
                        "count group albumartist"])
    artists, mbid = {}, ""
    for line in ids:
        key, _, val = line.partition(": ")
        if key == "MUSICBRAINZ_ALBUMARTISTID":
            mbid = val.split(";")[0].strip()
        elif key == "AlbumArtist" and val:
            a = artists.setdefault(val, {"mbid": "", "songs": 0})
            a["mbid"] = a["mbid"] or mbid
    cur = None
    for line in counts:
        key, _, val = line.partition(": ")
        if key == "AlbumArtist":
            cur = val
        elif key == "songs" and cur in artists:
            artists[cur]["songs"] = int(val)
    return {n: a for n, a in artists.items()
            if a["mbid"] != VARIOUS and norm(n) and not is_blocked(n)}


# ── caches ──────────────────────────────────────────────────────────────────

def _load(name):
    try:
        with open(os.path.join(CACHE_DIR, name)) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _save(name, data):
    os.makedirs(CACHE_DIR, mode=0o700, exist_ok=True)
    tmp = os.path.join(CACHE_DIR, name + ".tmp")
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.replace(tmp, os.path.join(CACHE_DIR, name))


def _get_json(url, tries=6):
    """GET JSON; on 503/429 (MusicBrainz's rate limit is global and often busy)
    wait out Retry-After with growing backoff, then give up."""
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=25) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 503) or attempt == tries - 1:
                raise
            time.sleep(max(float(e.headers.get("Retry-After") or 2), 2) * (attempt + 1))


def resolve_mbid(name):
    """MusicBrainz name -> MBID. Only an exact (normalised) name match with a
    high search score is accepted; anything else is a miss, never a guess."""
    url = "https://musicbrainz.org/ws/2/artist/?fmt=json&limit=5&query=" + \
        urllib.parse.quote(f'artist:"{name}"')
    for a in _get_json(url).get("artists", []):
        if a.get("score", 0) >= 95 and norm(a.get("name", "")) == norm(name):
            return a["id"]
    return ""


def similar(mbid):
    url = ("https://labs.api.listenbrainz.org/similar-artists/json?algorithm=" + LB_ALGO
           + "&artist_mbids=" + mbid)
    return [{"mbid": r["artist_mbid"], "name": r["name"], "score": r["score"]}
            for r in _get_json(url) if r.get("artist_mbid") and r.get("name")]


# ── public API ──────────────────────────────────────────────────────────────

def artists():
    """Library artists for the browser: [{"name","songs"}], A-Z."""
    lib = library_artists()
    return sorted(({"name": n, "songs": a["songs"]} for n, a in lib.items()),
                  key=lambda a: norm(a["name"]))


def related(name):
    """Related artists for one library artist, best first. Each entry says
    whether you already own it. -> {"artist", "mbid", "related": [...]}"""
    if is_blocked(name):
        return {"artist": name, "mbid": "", "related": []}
    lib = library_artists()
    if name not in lib:
        raise KeyError(name)
    mbid = lib[name]["mbid"]
    mb_cache = _load("mbids.json")
    if not mbid:
        key = norm(name)
        if key not in mb_cache:
            mb_cache[key] = resolve_mbid(name)
            _save("mbids.json", mb_cache)
        mbid = mb_cache[key]
    if not mbid:
        return {"artist": name, "mbid": "", "related": []}
    sim_cache = _load("similar.json")
    ent = sim_cache.get(mbid)
    if not ent or time.time() - ent["at"] > SIMILAR_TTL:
        ent = sim_cache[mbid] = {"at": time.time(), "artists": similar(mbid)}
        _save("similar.json", sim_cache)
    owned_mbids = {a["mbid"] for a in lib.values() if a["mbid"]} | \
        {m for m in mb_cache.values() if m}
    owned_names = {norm(n) for n in lib}
    out = []
    for s in ent["artists"]:
        if s["mbid"] == VARIOUS or is_blocked(s["name"]):
            continue
        out.append({"name": s["name"], "mbid": s["mbid"], "score": s["score"],
                    "owned": s["mbid"] in owned_mbids or norm(s["name"]) in owned_names})
    return {"artist": name, "mbid": mbid, "related": out}


if __name__ == "__main__":
    import sys
    r = related(sys.argv[1])
    for a in r["related"][:20]:
        print(f"{'own' if a['owned'] else '   '} {a['score']:6d} {a['name']}")
