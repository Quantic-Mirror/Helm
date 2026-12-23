#!/usr/bin/env python3
"""Library health report, built from the tag index (library_index.py).

duplicates   same artist+title on more than one file (different folders/formats)
low_quality  lossy files under LOW_KBPS (albums listed, worst first)
incomplete   albums whose track numbers have gaps, or fewer files than the tag's total
untagged     files missing artist/title/album, or albums with no date
unreadable   files mutagen could not parse (corrupt headers)
no_mbid      artists with no MusicBrainz ID (weakens Discover and missing-albums)

Runs wherever the audio backend runs; no network.
"""
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import library_index
from discovery import norm, is_blocked, VARIOUS

LOW_KBPS = int(os.environ.get("LOW_KBPS", "160"))
LOSSLESS = {".flac", ".wav", ".ape", ".wv", ".aif", ".aiff", ".dsf", ".dff", ".alac"}
CAP = 200  # per section; the UI shows counts plus the first CAP
VA = {"variousartists", "va", "unknown"}


def _ext(path):
    return os.path.splitext(path)[1].lower()


def _folder(path):
    return path.rsplit("/", 1)[0] if "/" in path else ""


def _num(track):
    m = re.match(r"\s*(\d+)(?:\s*/\s*(\d+))?", track or "")
    return (int(m.group(1)), int(m.group(2) or 0)) if m else (0, 0)


def report():
    rows = [r for r in library_index.album_rows()
            if not is_blocked(r[3] or r[2] or "")]
    dup, albums, untagged = defaultdict(list), defaultdict(list), []
    artists = {}
    for path, title, artist, aa, album, date, track, mbid, dur, br in rows:
        who = aa or artist
        if not (who and title and album):
            untagged.append({"file": path, "missing": [k for k, v in
                             (("artist", who), ("title", title), ("album", album)) if not v]})
        if who and title:
            dup[(norm(who), norm(re.sub(r"\(.*?\)|\[.*?\]", "", title)))].append((path, br, dur))
        albums[(_folder(path), who or "?", album or "?")].append((path, track, date, br))
        if who and norm(who) not in VA:
            a = artists.setdefault(who, {"mbid": "", "n": 0})
            a["mbid"] = a["mbid"] or mbid
            a["n"] += 1

    dups = []
    for (_a, _t), v in dup.items():
        if len(v) > 1 and norm(_t):
            # same recording on different files; a live/remix variant carries its own
            # parenthesised tag stripped above, so require similar length (+-3s)
            durs = [d for _, _, d in v if d]
            if durs and max(durs) - min(durs) > 3:
                continue
            dups.append({"title": os.path.basename(v[0][0]).rsplit(".", 1)[0],
                         "files": [{"file": p, "kbps": b // 1000, "fmt": _ext(p)[1:]} for p, b, _ in v]})
    dups.sort(key=lambda d: d["files"][0]["file"].lower())

    low, incomplete, nodate = [], [], []
    for (folder, who, album), tr in albums.items():
        lossy = [b // 1000 for p, _t, _d, b in tr if _ext(p) not in LOSSLESS and b]
        if lossy and sum(lossy) / len(lossy) < LOW_KBPS:
            low.append({"artist": who, "album": album, "folder": folder,
                        "kbps": round(sum(lossy) / len(lossy)), "tracks": len(tr)})
        nums = sorted({_num(t)[0] for _p, t, _d, _b in tr if _num(t)[0]})
        total = max((_num(t)[1] for _p, t, _d, _b in tr), default=0)
        if nums and len(tr) >= 2:
            expect = total or nums[-1]
            missing = [n for n in range(1, expect + 1) if n not in nums]
            # a sparse folder (loose singles) is not an album: only flag if most tracks are present
            if missing and len(nums) >= expect / 2 and len(missing) <= 6:
                incomplete.append({"artist": who, "album": album, "folder": folder,
                                   "have": len(nums), "of": expect, "missing": missing})
        if album != "?" and not any(d for _p, _t, d, _b in tr):
            nodate.append({"artist": who, "album": album, "folder": folder})
    low.sort(key=lambda a: a["kbps"])
    incomplete.sort(key=lambda a: (a["artist"].lower(), a["album"].lower()))

    no_mbid = sorted(({"name": n, "songs": a["n"]} for n, a in artists.items()
                      if not a["mbid"] and not is_blocked(n)), key=lambda a: -a["songs"])
    bad = library_index.bad_files()

    def cut(x):
        return {"count": len(x), "items": x[:CAP]}
    return {"tracks": len(rows), "low_kbps": LOW_KBPS,
            "duplicates": cut(dups), "low_quality": cut(low), "incomplete": cut(incomplete),
            "untagged": cut(untagged), "no_date": cut(nodate), "unreadable": cut([{"file": f} for f in bad]),
            "no_mbid": cut(no_mbid)}


if __name__ == "__main__":
    r = report()
    for k, v in r.items():
        if isinstance(v, dict):
            print(f"{k:12} {v['count']}")
