# Windows (shrike): library index setup

Assumes the WSL2 backends (vault + audio) are already set up per `WSL2_VAULT_SETUP.md`.
Run these in Ubuntu (WSL2), with your Helm checkout at `~/helm`.

1. Install mutagen:

   ```bash
   SUDO_ASKPASS="$__hermes_sudo_dir/a" sudo "${__hermes_sudo_o[@]}" apt install -y python3-mutagen
   ```

2. Find the music folder under `/mnt/` (the drive that is `/mnt/SharedStuff` on Linux):

   ```bash
   ls /mnt/            # note the drive letter, e.g. d
   ls /mnt/<letter>/Music | head
   ```

   Then set `LIBRARY_DIR` in `~/start-helm-backends.sh` (add near the top):

   ```bash
   export LIBRARY_DIR=/mnt/<letter>/Music
   ```

3. Build the index once (expect ~17.5k tracks; a few unreadable files is normal):

   ```bash
   LIBRARY_DIR=/mnt/<letter>/Music python3 ~/helm/scripts/library_index.py
   ```

4. Restart the backends so they pick up `LIBRARY_DIR`:

   ```bash
   ~/start-helm-backends.sh
   ```

Check: Helm's library search and Discover work with hyperion off.
