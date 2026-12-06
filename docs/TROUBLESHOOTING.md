# Troubleshooting Guide

## Playback & Synchronization

### "Movie won't play or has no sound"
- **Cause**: The local file uses a codec the browser cannot decode (common in `.mkv` files with HEVC/H.265 video or AC3/DTS/TrueHD audio).
- **Fix**: Remux or convert to **MP4 (H.264 video + AAC audio)**, or use **Mode C (Screen Share)** from a desktop player window if audio/video captures cleanly.

### "Enable Playback" overlay appears
- **Cause**: Browser autoplay policy blocked starting playback with audio before user interaction.
- **Fix**: Click **Enable Playback** on the overlay (or anywhere on the page) to grant the browser playback gesture.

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
- **Cause**: CineTogether V1 stores active rooms in server memory with no database.
- **Fix**: Create a new room and share the fresh invitation link.
