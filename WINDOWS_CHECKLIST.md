# Windows (shrike) checklist

What to do the next time you boot into Windows so Helm works there like it does
on hyperion. Do it in order; skip any step you've already done. Background and
reasoning live in `WSL2_VAULT_SETUP.md`.

What you get: Helm (on the VPS) finds shrike over Tailscale and uses it for
library search, Discover, the vault and the audio grabber. Playing music is up
to you: use WACUP/Winamp or anything else. MPD is not involved.

Not available on Windows: Soulseek, beets, and mail ingest. They stay on
hyperion.

## 0. Before you reboot (on hyperion)

Have these ready to copy over:

- [ ] `vault_token.txt` and `audio_token.txt` (in the Helm checkout on hyperion). The strings must match on every host.
- [ ] GPG secret key export. Delete the file after importing it.
  `gpg --export-secret-keys --armor <keyid> > ~/gpgkey.asc && chmod 600 ~/gpgkey.asc`
- [ ] Your pass-store Git remote URL, and an SSH key that can read it.

## 1. Windows side

- [ ] Tailscale is running and signed in on Windows. shrike should show up as `100.98.150.24`.
- [ ] WSL2 with Ubuntu: `wsl --install -d Ubuntu` in PowerShell (reboot if asked).
- [ ] Find the music folder's WSL path. It's the NTFS partition that is `/mnt/SharedStuff` on Linux. In Ubuntu: `ls /mnt/` and note the drive letter, so the folder is `/mnt/<letter>/Music`. If the drive isn't listed, check that it has a drive letter in Disk Management.
- [ ] Create `C:\Users\<you>\.wslconfig` with this content, then run `wsl --shutdown` once:

  ```
  [wsl2]
  networkingMode=mirrored
  ```

  This makes WSL2 listen on Tailscale directly, so you do **not** need the portproxy script or netsh rules.

- [ ] Allow the two ports through Windows Firewall (admin PowerShell):

  ```powershell
  New-NetFirewallRule -DisplayName "Helm vault 8090" -Direction Inbound -LocalPort 8090 -Protocol TCP -Action Allow
  New-NetFirewallRule -DisplayName "Helm audio 8091" -Direction Inbound -LocalPort 8091 -Protocol TCP -Action Allow
  ```

## 2. Inside Ubuntu (WSL2)

- [ ] Packages:

  ```bash
  sudo apt update && sudo apt install -y pass gopass gnupg python3 python3-pip python3-mutagen ffmpeg git
  pip install --user yt-dlp   # if pip refuses, add --break-system-packages
  ```

- [ ] Import the GPG key, then delete the file:

  ```bash
  gpg --import ~/gpgkey.asc && gpg --list-secret-keys && shred -u ~/gpgkey.asc
  echo 'export GPG_TTY=$(tty)' >> ~/.bashrc
  echo 'pinentry-program /usr/bin/pinentry' > ~/.gnupg/gpg-agent.conf
  gpg-connect-agent reloadagent /bye
  ```

- [ ] Clone the pass store:

  ```bash
  echo 'export PASSWORD_STORE_DIR=$HOME/.password-store' >> ~/.bashrc
  export PASSWORD_STORE_DIR=$HOME/.password-store
  gopass clone git@github.com:<owner>/<pass-repo>.git "$PASSWORD_STORE_DIR"
  gopass config core.autopush true
  gopass config core.autoimport true
  pass ls
  ```

- [ ] Clone Helm and add the tokens:

  ```bash
  git clone https://github.com/<owner>/Helm.git ~/helm
  printf '%s' 'PASTE_vault_token' > ~/helm/vault_token.txt
  printf '%s' 'PASTE_audio_token' > ~/helm/audio_token.txt
  ```

- [ ] Create `~/start-helm-backends.sh`, replacing `<letter>`, then `chmod +x` it:

  ```bash
  #!/bin/bash
  export PASSWORD_STORE_DIR=$HOME/.password-store
  export LIBRARY_DIR=/mnt/<letter>/Music
  gopass sync >/tmp/gopass-sync.log 2>&1 || true
  pkill -f 'vault_server.py 8090' 2>/dev/null
  pkill -f 'audio_grabber_server.py 8091' 2>/dev/null
  python3 "$HOME/helm/vault_server.py" 8090 >/tmp/vault.log 2>&1 &
  python3 "$HOME/helm/audio_grabber_server.py" 8091 >/tmp/audio.log 2>&1 &
  wait   # keeps wsl.exe (and so the WSL2 VM) alive while the backends run
  ```

- [ ] Build the library index once, to see how long it takes and that the file count looks right (~17.5k):

  ```bash
  LIBRARY_DIR=/mnt/<letter>/Music python3 ~/helm/scripts/library_index.py
  ```

  Expect "error=27 unreadable files" or similar. Those are corrupt mp3s and are normal.

- [ ] Start it and check locally:

  ```bash
  ~/start-helm-backends.sh &
  curl -s -H "X-Audio-Token: $(cat ~/helm/audio_token.txt)" localhost:8091/api/audio/jobs
  curl -s -H "X-Vault-Token: $(cat ~/helm/vault_token.txt)" localhost:8090/api/vault/status
  ```

## 3. Autostart at logon (Windows Task Scheduler)

- [ ] **Create Task** (not Basic Task). General: "Run whether user is logged on or not". Trigger: At log on. Action: program `C:\Windows\System32\wsl.exe`, arguments `-d Ubuntu -e /home/<user>/start-helm-backends.sh`.

## 4. Verify from outside

- [ ] From hyperion or the VPS, with shrike on:
  `curl -s -H "X-Audio-Token: <token>" http://100.98.150.24:8091/api/audio/jobs`
- [ ] In Helm: search your library, open Discover and click an artist. Both should work with hyperion off.

## If something fails

| Symptom | Check |
|---|---|
| Library search is empty | `LIBRARY_DIR` wrong or drive not under `/mnt/`; `tail /tmp/audio.log` |
| Everything is "Unknown artist" | `python3-mutagen` not installed in WSL2 |
| Can't reach shrike from Helm | `.wslconfig` mirrored mode applied (`wsl --shutdown`), firewall rules, Tailscale up on Windows |
| 401 from the backends | Token files differ between hosts (extra newline or space) |
| Vault won't decrypt | GPG passphrase not entered this boot; run `pass ls` once in WSL2 |
