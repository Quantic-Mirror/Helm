#!/usr/bin/env python3
"""Replace unreadable library files with a freshly downloaded copy.

The Library Health "Re-download" button queues one track on Soulseek. It arrives in
the Inbox as a folder holding a single audio file. Before beets sees it, slskd_ingest
calls repair_singles(): if that file is a readable copy of exactly one entry in the
library index's unreadable list, it is moved into the broken file's folder under the
broken file's name, and the broken file goes to <library>/.helm-trash/<date>/.

Conservative on purpose. A folder is only touched when it holds one audio file, the new
file opens cleanly, and exactly one unreadable file matches its artist and title.
Anything else is left for beets, as before.
"""
import datetime
import os
import re
import shutil
import unicodedata

import library_index

AUDIO = {".flac", ".mp3", ".m4a", ".ogg", ".opus", ".wav", ".aac", ".wma", ".alac", ".ape"}


def norm(s):
    s = unicodedata.normalize("NFKD", s or "").lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def title_of(filename):
    """Title part of a file name: no extension, no track number or "Album-01-" prefix."""
    t = re.sub(r"\.[^.]+$", "", os.path.basename(filename))
    t = re.sub(r"^\s*(\d+\s*[-._)]\s*)+", "", t)
    return re.sub(r"^.*-\d+-", "", t)


def _audio(folder):
    return [os.path.join(d, f) for d, _s, fs in os.walk(folder) for f in fs
            if os.path.splitext(f)[1].lower() in AUDIO]


def _identity(path):
    """(artist, title, readable) for a downloaded file, from tags then file name."""
    artist = title = ""
    try:
        import mutagen
        f = mutagen.File(path, easy=True)
        if f is None or not getattr(f, "info", None) or not (f.info.length or 0) > 5:
            return "", "", False
        t = f.tags or {}
        artist = (t.get("artist") or t.get("albumartist") or [""])[0]
        title = (t.get("title") or [""])[0]
    except Exception:  # noqa: BLE001 - unreadable download: not a repair
        return "", "", False
    return artist, title or title_of(path), True


def _matches(bad_rel, artist, title, inbox_rel):
    """Does this unreadable library file look like the downloaded one?"""
    ta, tb = norm(title), norm(title_of(bad_rel))
    if len(ta) < 3 or not (ta == tb or tb.endswith(" " + ta)):
        return False
    who = norm(bad_rel.split("/")[0])
    hay = norm(artist) + " | " + norm(inbox_rel)
    return bool(who) and (who in hay or (norm(artist) and norm(artist) in who))


def repair_singles(inbox, library, dry_run=False, log=print):
    """-> list of (broken library path, new file name). Removes repaired Inbox folders."""
    c = library_index._db()
    try:
        bad = [r[0] for r in c.execute("SELECT path FROM bad")]
    finally:
        c.close()
    done = []
    if not bad or not os.path.isdir(inbox):
        return done
    taken = set()
    for name in sorted(os.listdir(inbox)):
        folder = os.path.join(inbox, name)
        if name.startswith(".") or not os.path.isdir(folder):
            continue
        files = _audio(folder)
        if len(files) != 1:
            continue
        new = files[0]
        artist, title, ok = _identity(new)
        if not ok:
            continue
        rel = os.path.relpath(new, inbox)
        hits = [b for b in bad if b not in taken and _matches(b, artist, title, rel)]
        if len(hits) != 1:
            if len(hits) > 1:
                log(f"repair: {name}: {len(hits)} unreadable files match, leaving it for beets")
            continue
        old = hits[0]
        old_full = os.path.join(library, old)
        dest = os.path.join(library, os.path.dirname(old),
                            os.path.splitext(os.path.basename(old))[0] + os.path.splitext(new)[1].lower())
        if not os.path.isfile(old_full):
            continue
        if os.path.exists(dest) and os.path.realpath(dest) != os.path.realpath(old_full):
            continue  # a different file already has that name
        taken.add(old)
        done.append((old, os.path.relpath(dest, library)))
        if dry_run:
            continue
        trash = os.path.join(library, ".helm-trash", datetime.date.today().isoformat(), old)
        os.makedirs(os.path.dirname(trash), exist_ok=True)
        if os.path.exists(trash):
            trash += ".dup"
        shutil.move(old_full, trash)
        shutil.move(new, dest)
        shutil.rmtree(folder, ignore_errors=True)
        c = library_index._db()
        try:
            c.execute("DELETE FROM bad WHERE path=?", (old,))
            c.commit()
        finally:
            c.close()
        log(f"repair: replaced {old} -> {os.path.relpath(dest, library)}")
    return done
