# Troubleshooting Guide

## Playback & Synchronization

### "Movie won't play, shows decode error, or has no sound"
- **Why this happens**: Media compatibility depends on the **video codec/profile/bit depth** and **audio codec** inside the file container — not the `.mkv` extension or filename tags alone.
  - Browsers decode **MP4 / WebM / H.264 / VP8 / VP9 / AAC / Opus** broadly.
  - Some `.mkv` files work natively if their internal video is **8-bit H.264/VP9** with **AAC/Opus/MP3** audio.
  - **10-bit HEVC (`Main 10`)**, **10-bit H.264 (`Hi10P`)**, or **Dolby/DTS audio (`AC-3`, `E-AC-3`, `TrueHD`, `DTS`)** often lack decoder support in standard Chrome on Windows.
- **How CineTogether handles this**:
  1. **Native probe first**: CineTogether inspects container/codec headers in bounded file slices (`mediaInspector.ts`) and tests real browser decoding without uploading the movie.
  2. **Audio vs Video separation**: If video decodes cleanly (`width > 0`) while audio is AC-3/DTS/TrueHD, CineTogether flags it as **Partially compatible (Audio unsupported)** rather than claiming `"No decodable video track found"`.
  3. **Local Movie Compatibility Assistant**: Automatically surfaces when an error or partial state occurs, with **Retry**, **Test Native Playback**, **View Media Information**, **Use Screen Sharing**, and **Copy Local Conversion Command** (runs locally with FFmpeg — never uploads to Render).

### Practical Local Conversion Workflow (FFmpeg on Windows)
Original movie files are never modified or uploaded. Install FFmpeg locally and pick the lightest tier:

1. **Inspect actual streams first**:
   ```powershell
   ffprobe -v error -show_format -show_streams -of json "movie.mkv"
   ```
2. **Tier 2 — Lossless remux** (if video is already 8-bit H.264 and audio is AAC/Opus/MP3):
   ```powershell
   ffmpeg -i "movie.mkv" -map 0:v:0 -map 0:a:0? -c copy -movflags +faststart "movie.cinetogether.mp4"
   ```
3. **Tier 3 — Audio-only conversion** (video plays silently due to AC-3/DTS/TrueHD; 0% video quality loss):
   ```powershell
   ffmpeg -i "movie.mkv" -map 0:v:0 -map 0:a:0? -c:v copy -c:a aac -ac 2 -b:a 256k -movflags +faststart "movie.cinetogether.mp4"
   ```
4. **Tier 4 — Full compatibility transcode** (only when video codec/profile/10-bit cannot be decoded):
   ```powershell
   ffmpeg -i "movie.mkv" -map 0:v:0 -map 0:a:0? -c:v libx264 -preset fast -crf 18 -pix_fmt yuv420p -c:a aac -ac 2 -b:a 256k -movflags +faststart "movie.cinetogether.mp4"
   ```
   *(For 10-bit HDR PQ/HLG sources, use the tone-mapped command generated in the **Local Movie Compatibility Assistant** so SDR colors do not appear washed out.)*

### Dual-Audio & Embedded Subtitle Limitations
- **Audio tracks**: Standard Chrome exposes only the primary audio track for local `<video>` playback unless experimental audio-track support is active. When CineTogether detects multiple audio tracks in an `.mp4`/`.mkv`, select the desired language track (`#1`, `#2`, ...) in the **Compatibility Assistant** so generated FFmpeg commands preserve the language you want (`-map 0:a:<index>`).
- **Subtitles**: Browsers natively expose external **WebVTT (`.vtt`)** and **SubRip (`.srt`)** files loaded via **CC** in the player. Embedded MKV **ASS/SSA** styling and **PGS/VobSub** image-based subtitles are not exposed automatically by standard HTML5 `<video>`; extract or load an external `.srt`/`.vtt` alongside the movie.

### "Enable Playback" overlay appears
- **Cause**: Browser autoplay policy blocked starting playback (or starting `captureStream()` in Mode B) before user interaction.
- **Fix**: Click **Enable Playback** / **Enable Movie Audio / Playback** on the overlay.

### Files flagged as "File Mismatch Detected"
- **Cause**: File size, duration (>1.5s difference), or sampled SHA-256 fingerprint differs between you and your friend (e.g., different rip, director's cut, or trimmed intro).
- **Fix**: If you know the cut is compatible, the host can click **Confirm & Proceed Anyway**. Otherwise select matching files.

### Playback drifted after putting laptop to sleep or backgrounding tab
- **Cause**: Browsers throttle timers and pause/stutter hidden tabs.
- **Fix**: Returning to the tab triggers an automatic clock resync + drift check. You can also click the **Sync Status** pill in the player bar (or **Resync Clock** in Settings) to force an immediate recalibration.

---

## Webcam, Microphone & WebRTC

### Camera or Microphone permission blocked on a remote URL
- **Cause**: Browsers require **HTTPS** (`window.isSecureContext === true`) for `getUserMedia()` and `getDisplayMedia()` on any origin other than `localhost`.
- **Fix**: Serve CineTogether over HTTPS using Caddy, Nginx, or a TLS-terminating host.

### Webcam works on LAN/same network, but fails with a friend on another internet network
- **Cause**: One or both routers use symmetric NAT or strict UDP firewalls, preventing direct STUN hole-punching.
- **Fix**: Configure a TURN server (`TURN_URLS` and `TURN_SHARED_SECRET` in `.env`) and verify `Path: TURN Relayed` in Diagnostics.

### Echo when watching without headphones
- **Cause**: Your microphone picks up movie or voice audio from your speakers.
- **Fix**: Use headphones for best quality, and keep **Audio Ducking** off if speakers are used.

### Screen Share has no audio or VLC is missing from the window list
- **Cause**: Browser/OS restrictions on Windows Chromium `DesktopCapturer`. Chromium hides minimized windows, exclusive fullscreen windows, elevated-privilege windows, or hardware-overlay surfaces (common with VLC's default Direct3D/OpenGL output). Window-level audio capture is also often unsupported on Windows.
- **Fix**:
  1. Keep VLC open and **unminimized**, and exit VLC **fullscreen** before clicking Share Screen.
  2. Switch to the **Window** category in Chrome's sharing chooser.
  3. If VLC still does not appear, try **Microsoft Edge** or share **Entire Screen**.
  4. For both video and audio, opening a browser-compatible movie (MP4 H.264+AAC) in a **Chrome/Edge tab** and sharing that tab with **"Share tab audio"** checked is the most reliable option.

### Diagnosing playback freezes with Native Playback Test & Export Diagnostics
- Open **Diagnostics** (`Activity` icon) -> toggle **Native Playback Test** on to verify raw browser decoding without sync corrections, then click **Export JSON** to capture the bounded playback event timeline and WebRTC stats.

### Local File Streaming shows connected, but receiver sees no video
- Open **Diagnostics** -> **Movie / Screen Stream**:
  - Check **Tracks (Local / Remote)**: `live / live` confirms capture and reception.
  - Check **Enc / Sent Frames** on sender and **Recv / Decoded Frames** on receiver.
  - If **ICE / Signaling** is `failed` or `disconnected` over Cloudflare Tunnel or different internet networks, configure `TURN_URLS` + `TURN_SHARED_SECRET` on the backend.

---

## Rooms & Sessions

### Room disappeared after server restart
- **Cause**: CineTogether V1/V2 stores active rooms in server memory with no database.
- **Fix**: Create a new room and share the fresh invitation link.

---

## Desktop App, Native `mpv` & Controls (V2.0)

### Windows Smart App Control blocks `electron.exe`, `mpv.exe`, or installer `.exe`
- **Symptom**: Windows error `"An Application Control policy has blocked this file"`.
- **Cause**: Windows 11 **Smart App Control** in strict evaluation/on mode blocks unsigned `.exe` binaries without a trusted Authenticode signature.
- **Resolution**: Check **Diagnostics -> Desktop Native Runtime** (`mpv` / `ffmpeg` / `ffprobe` status and `blockedReason`). Obtain signed binaries / sign the packaged Windows installer with an Authenticode code-signing certificate, or configure custom verified paths under **Settings -> Server & Desktop Engine**. Do **not** weaken Windows OS security protections as an application hack.

### Desktop app connects to localhost instead of Render
- Open **Settings -> Server & Desktop Engine** and update **Backend Server URL** to `https://<your-render-service>.onrender.com`, then reconnect/create a room. Ensure `ALLOW_DESKTOP_ORIGIN=true` is enabled on the server.

### Push-to-Talk (`S`) or Hide Bubbles (`H`) didn't trigger
- Keyboard shortcuts intentionally pause while typing inside Chat, inputs, textareas, IME composition, Ctrl/Alt/Meta combos, or when Settings is open.
- Click the movie theatre stage outside inputs. Ensure **Movie Mode Microphone (Push-to-Talk)** is enabled under **Settings -> Audio & Communication** for `S`.

### Two-Computer Windows 11 Manual Acceptance Checklist (With Unsigned/External Sign-off Note)
1. Deploy latest server to Render (`ALLOW_DESKTOP_ORIGIN=true`), verify `GET /api/health` returns `"status": "ok"`.
2. Launch CineTogether Desktop on Host & Guest PCs (over Tailscale or TURN), confirm both point to Render URL.
3. Host creates room, copies invite link, Guest joins (`2/2`), webcam bubbles appear cleanly.
4. Select a 2+ GB 10-bit HEVC MKV with AC-3/E-AC-3 & ASS subtitles on both Desktop instances -> verify `ffprobe` reports true codec/bit depth, `native_mpv` initializes smoothly, Stage 1 matches without hanging, Stage 2 pauses during playback, and movie sync stays tight with transparent webcam overlays visible in fullscreen.
5. Test Fullscreen comms auto-hide toolbar, per-bubble mic mutes, `Settings -> Audio` Push-to-Talk hold/release (`S`), `Ctrl + Scroll` resize past `260px`, and `H` bubble visibility hide/restore.
