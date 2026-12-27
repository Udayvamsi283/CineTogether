# CineTogether V2.0

**CineTogether** is a private, two-person movie watch-party application available both as a **Web Edition** (Chrome/Edge + Render) and a **Windows Desktop Edition** (Electron + bundled native **mpv** & **FFmpeg/FFprobe**) so even multi-gigabyte 10-bit HEVC `.mkv`, AV1, Dolby/DTS, and ASS/PGS subtitle files play natively at original quality without converting or uploading.

---

## Editions & Viewing Modes

- **Desktop Edition (`apps/desktop` — Recommended on Windows 11)**: Uses a unified `PlaybackEngine` (`@cinetogether/media-engine`) backed by native **`mpv`** over a hardened named pipe plus **`ffprobe` / `ffmpeg`** for true container/codec inspection and Mode B conversion assistance, with a transparent always-on-top floating webcam overlay.
- **Web Edition (`apps/client` + `apps/server`)**: Runs in any modern desktop browser (`Chrome`/`Edge`), sharing the exact same Render signaling backend, Tailscale/TURN WebRTC media pipeline, webcam bubbles, chat, and mixed-room support.

### Three Viewing Modes

1. **Mode A — Synchronized Local Playback (Primary Mode)**
   - Both friends independently open the same movie file on their own computers (Desktop or Web).
   - Movie bytes **never** leave your disk, upload to Render, or consume TURN bandwidth.
   - Desktop uses native `mpv` hardware decoding; Web uses native HTML5 `<video>`.
   - Two-stage verification compares file size, duration, deterministic sampled SHA-256 fingerprints (`8-byte IEEE-754 size + 3 x 1 MiB`), and pausable 4 MiB streaming full SHA-256 hashing.

2. **Mode B — Local File Streaming**
   - Host plays a local movie and streams video/audio over an isolated WebRTC media peer connection (`captureStream()`), with an automatic Desktop local FFmpeg compatibility assistant (lossless remux, audio-only AAC, or HDR/SDR transcode) when a Web guest cannot decode the host's container/codec.

3. **Mode C — Screen Sharing**
   - Share a screen, window, or browser tab (`getDisplayMedia()`), with explicit source selection (`DesktopCaptureModal`) and Windows loopback echo warnings in Desktop mode.

---

## V2.0 Controls & Shortcuts

- **Fullscreen / Theatre Floating Comms Toolbar**: Auto-hides after 3s of mouse inactivity in Fullscreen/Theatre mode and wakes immediately on pointer motion or focus.
- **Individual Bubble Mic Pills**: Mute/unmute your own mic directly under your bubble, or locally mute your friend's voice under their bubble without altering their mic state.
- **Movie Mode Microphone (Push-to-Talk)**: Enable in **Settings → Audio & Communication** to keep your mic muted during movies; **Hold `S`** to speak and **Release `S`** to mute instantly (`MediaStreamTrack.enabled`, zero WebRTC track recreation).
- **Flexible Bubble Resizing**: Drag corners or use **`Ctrl + Scroll`** over any hovered bubble to resize smoothly past the old `260px` limit up to the viewport bounds without triggering browser page zoom.
- **Hidden Bubble Layer (`H`)**: Press **`H`** to immediately hide or restore visual webcam bubbles while keeping camera, microphone, remote audio, and saved bubble sizes/positions active.

---

## Prerequisites & Quick Start

- **Node.js**: v20.11+ (tested on v24.x) & **npm** v10+

```powershell
# 1. Install all monorepo workspaces
npm install

# 2. (For Windows Desktop development) Download & verify pinned mpv + FFmpeg binaries
npm run desktop:fetch-binaries

# 3. Web development (Express/Socket.IO on :3001 + Vite on :5173)
npm run dev

# 4. Desktop development (launches Electron app)
npm run desktop:build
npm run desktop:dev
```

---

## Workspace Scripts

```bash
npm run build            # Build shared -> media-engine -> server -> client
npm run desktop:build    # Build web bundles + desktop main/preload + sync renderer-dist
npm run desktop:package  # Package Windows x64 NSIS & portable executables
npm run typecheck        # Strict TypeScript check across all 5 workspaces
npm run lint             # ESLint across repository
npm test                 # Vitest unit + integration + desktop suites
npm run test:e2e         # Playwright two-browser end-to-end tests
```

---

## Project Structure

```text
CineTogether/
├── apps/
│   ├── client/          # Shared React 19 + TypeScript + Vite + Tailwind CSS v4 frontend
│   ├── desktop/         # Windows 11 Electron shell, named-pipe mpv engine, FFmpeg/FFprobe, transparent overlay
│   └── server/          # Express + Socket.IO + Zod authoritative signaling & room server
├── packages/
│   ├── media-engine/    # Shared PlaybackEngine contracts, capabilities & selection policy
│   └── shared/          # Shared TypeScript interfaces, Zod schemas, constants & events
├── tests/
│   ├── unit/            # Vitest unit tests (sync, clock, shortcuts, bubbles, iceService, rooms)
│   ├── desktop/         # Native named-pipe IPC, security guards, FFprobe/FFmpeg fixture tests
│   ├── integration/     # Supertest + Socket.IO + CORS integration tests
│   └── e2e/             # Playwright two-browser end-to-end suites
└── docs/                # ARCHITECTURE, DESKTOP_SETUP, NATIVE_PLAYBACK, MEDIA_COMPATIBILITY, DEPLOYMENT, WEBRTC, SYNCHRONIZATION, TROUBLESHOOTING
```

---

## Documentation Index

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Windows Desktop Setup & Packaging](docs/DESKTOP_SETUP.md)
- [Native Playback & V2.0 Controls](docs/NATIVE_PLAYBACK.md)
- [Media Compatibility Matrix](docs/MEDIA_COMPATIBILITY.md)
- [Synchronization Engine](docs/SYNCHRONIZATION.md)
- [WebRTC & NAT Traversal](docs/WEBRTC.md)
- [Deployment (Render, Docker, Tailscale & TURN)](docs/DEPLOYMENT.md)
- [Troubleshooting & Two-PC Checklist](docs/TROUBLESHOOTING.md)
