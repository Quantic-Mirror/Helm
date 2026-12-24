# Library Health guide

Music → **Library Health** reads the library index (tags of every file under `/mnt/SharedStuff/Music`) and lists problems in sections. The index rescans about every 10 minutes; **Refresh** reloads the report. After you change files outside Helm, wait for a rescan before expecting the lists to update.

Sections are in the order below. Most are read-only lists; the ones with buttons can change files, and say so.

## Safety rules (all sections)

- **Nothing is deleted.** Duplicate and repaired files move to `<library>/.helm-trash/<date>/` with their folder layout kept. Undo = move them back.
- **Tag writers only fill empty tags** (album, date). Existing tags are never overwritten.
- Tag writes are logged to `~/.cache/helm/tag_fixes.jsonl`.
- Back up the folders you are about to bulk-edit. `beets` and Picard write tags in place.
- Browser shows stale JS after a deploy? Hard-reload (Ctrl+Shift+R).

## Low quality

Lossy albums under 160 kbps, worst first.

- **Soulseek** button: searches "Artist Album" and ranks results as an upgrade: FLAC first (badge *lossless upgrade*), then lossy at 256+ kbps that beats your current bitrate (*better bitrate*). Others are dimmed but still selectable.
- Kbps on results is estimated from size and length; fake transcodes can't be detected. Check a spectrogram before keeping.
- Downloads land in the Inbox and are imported by the ingest timer (every ~10 min).

## Incomplete albums

Albums whose track numbers have gaps or fewer files than the tag's total.

- **Check the tags before trusting it.** The report reads *tag* track numbers, not filenames. A reissue with fewer tracks than the original pressing (e.g. 10,000 Maniacs *In My Tribe*) is flagged although you have every track. Fix by renumbering the tags, not by downloading.
- **Soulseek** button searches for the album when it really is incomplete.

## Duplicates

Same recording on files in different folders. Each group lists artist, title, and every copy with format, kbps, folder, and "complete album" or "stray / incomplete". The recommended keeper is bold (KEEP).

Keeper choice: in a complete album first, then lossless, then higher kbps, then better tags.

Tiers:
- **safe to remove**: keeper is clearly best; copies to remove are pre-checked.
- **review**: same song on two complete albums, or the best-quality copy isn't in the complete album. Nothing is pre-checked; you decide.
- Same-folder variants (stereo/mono) and different tracks sharing a title are not listed.

Buttons: **Move checked to trash**, **Move all N safe ones to trash**. Both confirm. The server refuses to remove every copy of a song. Skim the first few safe groups before using the bulk button (a case where neither copy is in a complete album is decided on quality alone).

## Unreadable files

Files with corrupt headers.

- **Re-download**: searches Soulseek for that one track and queues the first source with a matching filename. On the next ingest run, a single-file Inbox folder that opens cleanly and matches exactly one unreadable file replaces it (same folder, same name); the corrupt file goes to `.helm-trash`. You get a mail line. Anything ambiguous goes to beets as usual.
- **Soulseek**: opens the search tab so you can choose a source by hand.
- Limits: first-match source can be the wrong version (live/remix); entry stays until a replacement lands.

## Missing tags

Files missing artist, title or album.

1. **Preview album-tag fixes…** — folders where artist and title exist but album is empty. Names come from sibling files (pre-checked) or the folder name (not pre-checked, review them; the name box is editable). **Write checked** fills only empty album tags.
2. **Export list for Picard** — writes `~/Music-tagging/missing-tags.txt` and `.m3u` (full paths). Then:
   - `sudo pacman -S picard` (once)
   - `xargs -d '\n' picard < ~/Music-tagging/missing-tags.txt`
   - Named files: select → **Cluster** → **Lookup**. Nameless files (`CD track 01.wav`): **Scan** (needs the AcoustID plugin and key).
   - Check matches (green = match, yellow = partial) → **Save**.
   - In Picard Options → File naming, leave *Rename files* and *Move files* **unticked**.
   - Export again afterwards; it is a snapshot.
- `.wma` and `.aif` can't be written by the album fixer; use Picard. YouTube rips are usually better replaced via Soulseek.

## Albums with no date

The count is per artist, so compilations inflate it; the real number is folders.

1. **Preview dates from folder names…** — folders with one unambiguous year in the name (`Wye Oak/Tween (2016)`). Edit the year if wrong; **Write checked** fills only empty date tags.
2. **Export the rest for Picard / beets** — writes `~/Music-tagging/no-date-folders.txt` and shows both commands.
   - **beets (bulk):** retags in place, never moves or renames, accepts only very close matches, skips the rest:
     `xargs -d '\n' -a ~/Music-tagging/no-date-folders.txt -n1 beet -c ~/repos/Helm/scripts/beets-retag.yaml -l ~/.cache/helm/beets-retag.db -d /mnt/SharedStuff/Music import`
     Skipped albums are in `~/.cache/helm/beets-retag.log`. Beets also rewrites other tags to MusicBrainz's spelling (e.g. curly apostrophes).
   - **Picard (manual):** for what beets skipped and for compilations: Cluster → Lookup → check → Save.
- Suggested order: preview dates → beets → export again → Picard for the rest.

## Artists without a MusicBrainz ID

Discover needs an artist ID for related artists and missing albums. With no ID in the tags it searches MusicBrainz by name (exact match, score ≥ 95) and caches the answer.

- Badges: *no match*, *not looked up*, *found by name*, *picked by you*.
- **Look up all N remaining**: background lookup at ~1 per second with a progress line; progress is saved as it goes.
- **Pick…** (on no-match artists): shows closest MusicBrainz candidates with notes and a link; **Use** pins one (stored in `~/.cache/helm/discovery/mbid_overrides.json`, no file changes). **Clear my pick** undoes it.
- A pin makes Discover work but doesn't remove the artist from the list; only tagging the files with the ID (Picard or beets) does.
- Skip artists you never browse in Discover; the missing ID costs nothing.

## Suggested routine

1. Duplicates: skim safe tier → move; resolve reviews.
2. Unreadable: Re-download; let ingest run.
3. Missing tags: album-tag preview → Picard for the rest.
4. No date: folder-year preview → beets → Picard.
5. MusicBrainz IDs: Look up all → Pick the failures.
6. Low quality / Incomplete: Soulseek upgrades as you like.
7. Click **Refresh**.

## Where things live

| Thing | Location |
|---|---|
| Report code | `scripts/library_health.py` |
| Tag index | `~/.cache/helm/library_index.db` |
| Trash | `<library>/.helm-trash/<date>/` |
| Tag-write log | `~/.cache/helm/tag_fixes.jsonl` |
| Export lists | `~/Music-tagging/` |
| beets in-place config | `scripts/beets-retag.yaml` |
| MBID cache and pins | `~/.cache/helm/discovery/` |
| Backend | `audio_grabber_server.py` on hyperion (`audio-grabber.service`) |
