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

### Screen Share has no audio
- **Cause**: Browser/OS restrictions. On Windows Chrome/Edge, sharing a **Browser Tab** with **"Share tab audio"** checked is the most reliable method; sharing an individual application window often omits audio.
- **Fix**: Switch source and choose **Entire Screen** (with Share system audio) or a **Browser Tab** (with Share tab audio).

---

## Rooms & Sessions

### Room disappeared after server restart
- **Cause**: CineTogether V1 stores active rooms in server memory with no database.
- **Fix**: Create a new room and share the fresh invitation link.
