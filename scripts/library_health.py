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


def _album_info(albums):
    """akey -> {complete, lossless, kbps}. complete = 3+ tracks with no numbering gap."""
    info = {}
    for key, tr in albums.items():
        nums = sorted({_num(t)[0] for _p, t, _d, _b in tr if _num(t)[0]})
        total = max((_num(t)[1] for _p, t, _d, _b in tr), default=0)
        expect = (total or nums[-1]) if nums else 0
        gap = bool(nums) and any(n not in nums for n in range(1, expect + 1))
        brs = [b // 1000 for _p, _t, _d, b in tr if b]
        info[key] = {"complete": len(tr) >= 3 and not gap,
                     "lossless": all(_ext(p) in LOSSLESS for p, _t, _d, _b in tr),
                     "kbps": round(sum(brs) / len(brs)) if brs else 0, "n": len(tr)}
    return info


def _rank(f, info):
    """(lossless, kbps). Whole-album figures when the file sits in a real album, so every
    track of one folder ranks the same and a duplicate album never splits across copies."""
    a = info.get(f["akey"])
    if a and a["n"] >= 3:
        return (int(a["lossless"]), a["kbps"])
    return (int(_ext(f["file"]) in LOSSLESS), f["br"] // 1000)


def _clusters(files):
    """Split a same-title group into runs whose lengths are within 3s of each other."""
    fs = sorted((f for f in files if f["dur"]), key=lambda f: f["dur"])
    out, cur = [], []
    for f in fs:
        if cur and f["dur"] - cur[-1]["dur"] > 3:
            out.append(cur)
            cur = []
        cur.append(f)
    if cur:
        out.append(cur)
    return out


def _duplicates(dup, albums):
    """Same recording on 2+ files in different places, each group with a recommended keeper.

    safe    the keeper is in a complete album (or is clearly the best of loose files) and no
            other copy is better quality or sits in a different complete album
    review  anything a person should decide: same song on two complete albums, a better
            copy outside the complete album, or titles that differ (live/remix tags)
    Same-folder variants (stereo/mono) and different tracks of one album are not duplicates.
    """
    info = _album_info(albums)
    out = []
    for (_a, _t), v in dup.items():
        if len(v) < 2 or not norm(_t):
            continue
        for grp in _clusters(v):
            if len(grp) < 2 or len({f["akey"][0] for f in grp}) < 2:
                continue  # one folder: variants, not duplicates
            by_album = defaultdict(set)
            for f in grp:
                by_album[(norm(f["artist"]), norm(f["album"]))].add(f["track"])
            if any(len(t) > 1 for t in by_album.values()):
                continue  # different tracks of one album sharing a title
            for f in grp:
                f["complete"] = bool(info.get(f["akey"], {}).get("complete"))
                f["rank"] = _rank(f, info)
            grp.sort(key=lambda f: (not f["complete"], -f["rank"][0], -f["rank"][1],
                                    bool(not f["date"]), len(f["akey"][0]), f["akey"][0], f["file"]))
            keep, rest = grp[0], grp[1:]
            same_title = len({norm(f["title"]) for f in grp}) == 1
            safe = same_title
            for f in rest:
                if f["complete"]:
                    same_album = (norm(f["album"]), norm(f["artist"])) == (norm(keep["album"]), norm(keep["artist"]))
                    safe = safe and same_album and keep["rank"] >= f["rank"]
                else:
                    safe = safe and (keep["rank"] >= f["rank"] if keep["complete"] else keep["rank"] > f["rank"])
            out.append({"artist": keep["artist"], "title": keep["title"],
                        "tier": "safe" if safe else "review",
                        "files": [{"file": f["file"], "kbps": f["br"] // 1000, "fmt": _ext(f["file"])[1:],
                                   "album": f["album"], "folder": f["akey"][0], "complete": f["complete"],
                                   "keep": f is keep} for f in grp]})
    out.sort(key=lambda d: (d["tier"] != "safe", d["artist"].lower(), d["title"].lower()))
    return out


def duplicate_groups():
    """Full (uncapped) duplicate list; the trash endpoint validates against this."""
    rows = [r for r in library_index.album_rows() if not is_blocked(r[3] or r[2] or "")]
    dup, albums = defaultdict(list), defaultdict(list)
    for path, title, artist, aa, album, date, track, _m, dur, br in rows:
        who = aa or artist
        albums[(_folder(path), who or "?", album or "?")].append((path, track, date, br))
        if who and title:
            dup[(norm(who), norm(re.sub(r"\(.*?\)|\[.*?\]", "", title)))].append(
                {"file": path, "br": br or 0, "dur": dur or 0, "title": title, "artist": who,
                 "album": album or "", "track": _num(track)[0], "date": date or "",
                 "akey": (_folder(path), who or "?", album or "?")})
    return _duplicates(dup, albums)


def trash(files=None, safe=False):
    """Move duplicate copies into <library>/.helm-trash/<date>/ (original layout kept).

    Only files that are currently part of a duplicate group, and never the last copy of one.
    -> {"moved": n, "trash": dir}. Raises ValueError on a refused request."""
    import datetime
    import shutil
    groups = duplicate_groups()
    if safe:
        want = {f["file"] for g in groups if g["tier"] == "safe" for f in g["files"] if not f["keep"]}
    else:
        want = set(files or [])
    if not want:
        raise ValueError("nothing to move")
    member = {f["file"]: g for g in groups for f in g["files"]}
    for p in want:
        if p not in member:
            raise ValueError("not a current duplicate: " + p)
    for g in {id(member[p]): member[p] for p in want}.values():
        if all(f["file"] in want for f in g["files"]):
            raise ValueError("would remove every copy of: " + g["title"])
    root = os.path.realpath(library_index.LIBRARY_DIR)
    dest_root = os.path.join(root, ".helm-trash", datetime.date.today().isoformat())
    moved = []
    for rel in sorted(want):
        src = os.path.realpath(os.path.join(root, rel))
        if not src.startswith(root + os.sep) or not os.path.isfile(src):
            continue
        dst = os.path.join(dest_root, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.exists(dst):
            base, ext = os.path.splitext(dst)
            dst = f"{base}.{int(os.path.getmtime(src))}{ext}"
        shutil.move(src, dst)
        moved.append(rel)
    library_index.forget(moved)
    return {"moved": len(moved), "trash": dest_root}


# ── album tag fixes ─────────────────────────────────────────────────────────
_DISC = re.compile(r"^(disc|cd|disk)\s*\d+$", re.I)


def _album_from_folder(folder, artist):
    """Album name guessed from a folder path, or "" when the folder is not an album."""
    parts = folder.split("/")
    if len(parts) < 2:
        return ""                                   # loose files in the library root
    leaf = parts[-1]
    if _DISC.match(leaf.strip()):
        if len(parts) < 3:
            return ""
        leaf = parts[-2]
    a = leaf.strip()
    a = re.sub(r"^[\[(]\d{4}[\])]\s*[-.]?\s*", "", a)           # "[1991] Name" / "(1986) Name"
    a = re.sub(r"^\d{4}\s*-\s+(?=\S)", "", a)                    # "1980 - Name"
    a = re.sub(r"\s*[\[(]?\d{4}[\])]?\s*$", "", a) if re.search(r"[A-Za-z]", re.sub(r"\d{4}", "", a)) else a
    a = re.sub(r"\s*-\s*$", "", a).replace("_", " ").strip()
    m = re.match(r"^(.+?)\s+-\s+(.+)$", a)
    if m and norm(m.group(1)) == norm(artist):
        a = m.group(2).strip()
    if not a:
        return ""
    return a


def album_fixes():
    """Folders whose files have artist and title but no album tag.

    -> [{"folder", "album", "source": "siblings"|"folder", "files": [...]}]; folders with no
    trustworthy album name are left out (they need a real tagger).
    """
    rows = [r for r in library_index.album_rows() if not is_blocked(r[3] or r[2] or "")]
    by = defaultdict(list)
    for r in rows:
        by[_folder(r[0])].append(r)
    out = []
    for folder, rs in by.items():
        todo = [r for r in rs if (r[3] or r[2]) and r[1] and not r[4]]
        if not todo:
            continue
        albums = {r[4] for r in rs if r[4]}
        artist = todo[0][3] or todo[0][2]
        if len(albums) == 1 and "/" in folder:   # not loose files in an artist's root folder
            album, source = next(iter(albums)), "siblings"
        else:
            album, source = _album_from_folder(folder, artist), "folder"
        if not album:
            continue
        out.append({"folder": folder, "album": album, "source": source, "artist": artist,
                    "files": sorted(r[0] for r in todo)})
    out.sort(key=lambda x: (x["source"] != "siblings", x["folder"].lower()))
    return out


def _apply_tag_fixes(field, proposals, items):
    """Write `field` ("album" or "date") to files that have none. items: [{"folder","value"}].

    Only files the proposals list, re-checked on disk, so an existing tag is never
    overwritten. Every change is logged for undo. -> {"written": n, "skipped": n}"""
    import json
    import time
    import mutagen
    todo = {x["folder"]: x for x in proposals}
    root = os.path.realpath(library_index.LIBRARY_DIR)
    log_path = os.path.expanduser("~/.cache/helm/tag_fixes.jsonl")
    os.makedirs(os.path.dirname(log_path), exist_ok=True)
    written = skipped = 0
    c = library_index._db()
    try:
        for it in items:
            fx = todo.get(it.get("folder"))
            value = (it.get("value") or it.get("album") or "").strip()
            if not fx or not value or len(value) > 200:
                skipped += 1
                continue
            for rel in fx["files"]:
                full = os.path.realpath(os.path.join(root, rel))
                if not full.startswith(root + os.sep) or not os.path.isfile(full):
                    skipped += 1
                    continue
                try:
                    f = mutagen.File(full, easy=True)
                    if f is None or f.tags is None:
                        raise ValueError("unsupported")
                    if f.tags.get(field):
                        skipped += 1
                        continue
                    f.tags[field] = [value]
                    f.save()
                except Exception:  # noqa: BLE001 - format without easy tags, or read-only
                    skipped += 1
                    continue
                st = os.stat(full)
                c.execute(f"UPDATE tracks SET {field}=?, mtime=?, size=? WHERE path=?",
                          (value, st.st_mtime, st.st_size, rel))
                with open(log_path, "a") as lg:
                    lg.write(json.dumps({"t": time.time(), "file": rel, "set_" + field: value}) + "\n")
                written += 1
        c.commit()
    finally:
        c.close()
    return {"written": written, "skipped": skipped}


def apply_album_fixes(items):
    return _apply_tag_fixes("album", album_fixes(), items)


_YEAR = re.compile(r"(?<!\d)((?:19|20)\d{2})(?!\d)")


def _year_from_folder(folder):
    """A four-digit year from an album folder name, or "" when absent or ambiguous."""
    parts = folder.split("/")
    if len(parts) < 2:
        return ""
    leaf = parts[-1]
    if _DISC.match(leaf.strip()) and len(parts) >= 3:
        leaf = parts[-2]
    years = set(_YEAR.findall(leaf))
    # "Rush [1974-2012]" style ranges and multi-year names are not one release year
    if len(years) != 1 or re.search(r"(?:19|20)\d{2}\s*[-–]\s*(?:19|20)?\d{2}", leaf):
        return ""
    y = next(iter(years))
    # a bare leading number like "1984 Alchemy" is more likely a title than a year; ask
    return y if re.search(r"[\[(]" + y + r"[\])]|^" + y + r"\s*-|\s" + y + r"\s*$|-\s*" + y, leaf) else ""


def date_fixes():
    """Folders where no file has a date tag but the folder name carries one year."""
    rows = [r for r in library_index.album_rows() if not is_blocked(r[3] or r[2] or "")]
    by = defaultdict(list)
    for r in rows:
        by[_folder(r[0])].append(r)
    out = []
    for folder, rs in by.items():
        if any(r[5] for r in rs) or not any(r[4] for r in rs):
            continue
        year = _year_from_folder(folder)
        if not year:
            continue
        out.append({"folder": folder, "album": next(r[4] for r in rs if r[4]), "value": year,
                    "artist": rs[0][3] or rs[0][2], "files": sorted(r[0] for r in rs)})
    out.sort(key=lambda x: x["folder"].lower())
    return out


def apply_date_fixes(items):
    return _apply_tag_fixes("date", date_fixes(), items)


def _write_atomic(path, text):
    with open(path + ".tmp", "w") as f:
        f.write(text)
    os.replace(path + ".tmp", path)


def export_nodate_folders():
    """Folders of albums with no date and no folder year, for Picard or beets."""
    root = library_index.LIBRARY_DIR
    by = defaultdict(list)
    for r in library_index.album_rows():
        if not is_blocked(r[3] or r[2] or ""):
            by[_folder(r[0])].append(r)
    have = {x["folder"] for x in date_fixes()}
    folders = sorted(os.path.join(root, f) for f, rs in by.items()
                     if f and f not in have and any(r[4] for r in rs) and not any(r[5] for r in rs))
    os.makedirs(EXPORT_DIR, exist_ok=True)
    txt = os.path.join(EXPORT_DIR, "no-date-folders.txt")
    _write_atomic(txt, "".join(p + "\n" for p in folders))
    return {"count": len(folders), "dir": EXPORT_DIR, "txt": txt}


EXPORT_DIR = os.path.expanduser(os.environ.get("TAGGING_EXPORT_DIR", "~/Music-tagging"))


def export_missing_tags():
    """Write every Missing-tags file (full paths) for Picard. -> {"count","dir","txt","m3u"}."""
    root = library_index.LIBRARY_DIR
    paths = sorted(os.path.join(root, r[0]) for r in library_index.album_rows()
                   if not is_blocked(r[3] or r[2] or "") and not ((r[3] or r[2]) and r[1] and r[4]))
    os.makedirs(EXPORT_DIR, exist_ok=True)
    txt, m3u = (os.path.join(EXPORT_DIR, "missing-tags." + e) for e in ("txt", "m3u"))
    _write_atomic(txt, "".join(p + "\n" for p in paths))
    _write_atomic(m3u, "#EXTM3U\n" + "".join(p + "\n" for p in paths))
    return {"count": len(paths), "dir": EXPORT_DIR, "txt": txt, "m3u": m3u}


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
            dup[(norm(who), norm(re.sub(r"\(.*?\)|\[.*?\]", "", title)))].append(
                {"file": path, "br": br or 0, "dur": dur or 0, "title": title, "artist": who,
                 "album": album or "", "track": _num(track)[0], "date": date or "",
                 "akey": (_folder(path), who or "?", album or "?")})
        albums[(_folder(path), who or "?", album or "?")].append((path, track, date, br))
        if who and norm(who) not in VA:
            a = artists.setdefault(who, {"mbid": "", "n": 0})
            a["mbid"] = a["mbid"] or mbid
            a["n"] += 1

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
    dups = _duplicates(dup, albums)
    low.sort(key=lambda a: a["kbps"])
    incomplete.sort(key=lambda a: (a["artist"].lower(), a["album"].lower()))

    import discovery
    mb_cache, mb_ov = discovery._load("mbids.json"), discovery._load("mbid_overrides.json")
    order = {"failed": 0, "unchecked": 1, "resolved": 2, "picked": 3}
    no_mbid = sorted(({"name": n, "songs": a["n"], "state": discovery.mbid_state(n, "", mb_cache, mb_ov)}
                      for n, a in artists.items() if not a["mbid"] and not is_blocked(n)),
                     key=lambda a: (order.get(a["state"], 9), -a["songs"]))
    bad = library_index.bad_files()

    def cut(x):
        return {"count": len(x), "items": x[:CAP]}
    return {"tracks": len(rows), "low_kbps": LOW_KBPS,
            "duplicates": {**cut(dups), "safe": sum(d["tier"] == "safe" for d in dups),
                           "review": sum(d["tier"] == "review" for d in dups)}, "low_quality": cut(low), "incomplete": cut(incomplete),
            "untagged": cut(untagged), "no_date": cut(nodate), "unreadable": cut([{"file": f} for f in bad]),
            "no_mbid": {**cut(no_mbid), "states": {k: sum(x["state"] == k for x in no_mbid) for k in order}}}


if __name__ == "__main__":
    r = report()
    for k, v in r.items():
        if isinstance(v, dict):
            print(f"{k:12} {v['count']}")
