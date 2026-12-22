#!/usr/bin/env python3
"""Discovery lists: artists you don't own, ranked by how many of the artists in
your WHOLE library point at them.

Runs on hyperion (MPD lives there). Seeds = every album artist in MPD, weighted
by log(track count). Artist MBIDs come from MPD tags, else a cached MusicBrainz
name lookup. "Similar artists" come from ListenBrainz Labs. No accounts or API
keys. Everything is cached in ~/.cache/helm/discovery/ so a refresh only pays
for artists it hasn't seen.
"""
import json
import math
import os
import re
import socket
import threading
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
TOP_N = 150
# MusicBrainz name lookups are slow (global rate limit), so each rebuild only
# resolves the biggest artists by track count; the rest fill in on later rebuilds.
LOOKUPS_PER_RUN = 300

# Hard filter: never recommend these, never use them as a seed, never show them
# as a "because". The National, Matt Berninger and their projects/members.
_BLOCKED_NAMES = [
    "The National", "Matt Berninger", "El Vy", "Big Red Machine", "LNZNDRF",
    "Aaron Dessner", "Bryce Dessner", "Scott Devendorf", "Bryan Devendorf",
    "Matt Berninger & Brent Knopf", "Brent Knopf", "Cleaners from Venus",
]

_lock = threading.Lock()
STATUS = {"running": False, "stage": "", "done": 0, "total": 0, "error": None}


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


# ── build ───────────────────────────────────────────────────────────────────

def refresh():
    """Rebuild the discovery list. Safe to call from a thread; one at a time."""
    if not _lock.acquire(blocking=False):
        return False
    STATUS.update(running=True, stage="reading library", done=0, total=0, error=None)
    try:
        artists = library_artists()
        mb_cache = _load("mbids.json")
        sim_cache = _load("similar.json")

        # 1. MBIDs for artists MPD has no tag for (MusicBrainz: 1 request/second).
        by_size = sorted(artists, key=lambda n: artists[n]["songs"], reverse=True)[:LOOKUPS_PER_RUN]
        todo = [n for n in by_size if not artists[n]["mbid"] and norm(n) not in mb_cache]
        STATUS.update(stage="matching artists to MusicBrainz", total=len(todo))
        for i, name in enumerate(todo):
            try:
                mb_cache[norm(name)] = resolve_mbid(name)
            except Exception:  # noqa: BLE001 - leave uncached, retry next refresh
                pass
            STATUS["done"] = i + 1
            if i % 20 == 19:
                _save("mbids.json", mb_cache)
            time.sleep(1.1)
        _save("mbids.json", mb_cache)
        for n, a in artists.items():
            a["mbid"] = a["mbid"] or mb_cache.get(norm(n), "")

        seeds = {a["mbid"]: (n, math.log1p(a["songs"])) for n, a in artists.items() if a["mbid"]}
        # 2. Similar artists per seed, cached for 30 days.
        now = time.time()
        stale = [m for m in seeds if now - sim_cache.get(m, {}).get("at", 0) > SIMILAR_TTL]
        STATUS.update(stage="finding similar artists", done=0, total=len(stale))
        for i, m in enumerate(stale):
            try:
                sim_cache[m] = {"at": now, "artists": similar(m)}
            except Exception:  # noqa: BLE001
                pass
            STATUS["done"] = i + 1
            if i % 25 == 24:
                _save("similar.json", sim_cache)
            time.sleep(0.3)
        _save("similar.json", sim_cache)

        # 3. Score candidates you don't already own.
        STATUS.update(stage="ranking")
        owned_mbids = set(seeds)
        owned_names = {norm(n) for n in artists}
        cands = {}
        for m, (seed_name, weight) in seeds.items():
            sims = sim_cache.get(m, {}).get("artists", [])
            top = max((s["score"] for s in sims), default=0)
            if not top:
                continue
            for s in sims:
                if (s["mbid"] in owned_mbids or norm(s["name"]) in owned_names
                        or s["mbid"] == VARIOUS or is_blocked(s["name"])):
                    continue
                c = cands.setdefault(s["mbid"], {"name": s["name"], "mbid": s["mbid"],
                                                 "score": 0.0, "from": []})
                part = weight * s["score"] / top
                c["score"] += part
                c["from"].append((part, seed_name))
        ranked = sorted(cands.values(), key=lambda c: c["score"], reverse=True)[:TOP_N]
        for c in ranked:
            c["because"] = [n for _, n in sorted(c.pop("from"), reverse=True)[:3]]
            c["score"] = round(c["score"], 2)
        _save("result.json", {"built": int(time.time()), "seeds": len(seeds),
                              "library_artists": len(artists), "artists": ranked})
        STATUS.update(stage="done")
        return True
    except Exception as e:  # noqa: BLE001
        STATUS["error"] = str(e)[:200]
        return False
    finally:
        STATUS["running"] = False
        _lock.release()


def start_refresh():
    if STATUS["running"]:
        return False
    threading.Thread(target=refresh, daemon=True).start()
    return True


def get():
    res = _load("result.json")
    if res:  # also scrub results built before the blocklist changed
        res["artists"] = [a for a in res["artists"] if not is_blocked(a["name"])]
        for a in res["artists"]:
            a["because"] = [b for b in a["because"] if not is_blocked(b)]
    return {"status": dict(STATUS), "result": res or None}


if __name__ == "__main__":
    import sys
    refresh()
    out = _load("result.json")
    print(STATUS)
    for c in out.get("artists", [])[:int(sys.argv[1]) if len(sys.argv) > 1 else 25]:
        print(f"{c['score']:6.2f}  {c['name']:32s} <- {', '.join(c['because'])}")
