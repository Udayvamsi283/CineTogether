# CineTogether

**CineTogether** is a private, personal movie watch-party web application built for two friends watching movies together remotely with synchronized local playback and floating circular webcam bubbles.

---

## Viewing Modes

1. **Mode A — Synchronized Local Playback (Primary Mode)**
   - Both friends independently open the same movie file on their own computers.
   - Playback uses the native HTML5 `<video>` element directly via `URL.createObjectURL(File)`.
   - Movie bytes are **never** uploaded, streamed over WebRTC, transcoded, or downscaled — 1080p, 1440p, and 4K files play at full original quality.
   - Two-stage verification compares file size, duration, sampled start/middle/end SHA-256 fingerprints, and optional background full-file SHA-256 hashing in a Web Worker.

2. **Mode B — Local File Streaming**
   - One friend selects a local movie and streams its video and audio over an isolated WebRTC media peer connection (`HTMLMediaElement.captureStream()`).
   - Host audio monitoring uses a separate Web Audio gain path so muting locally does not mute the outgoing stream.
   - Quality targets (`Auto`, `720p`, `1080p`, `1440p`, `4K`) configure WebRTC sender budgets; actual achieved resolution, FPS, and bitrate are displayed separately.

3. **Mode C — Screen Sharing**
   - Share a browser tab, application window, or desktop via `getDisplayMedia()`, with tab/system audio where supported by the browser and OS.

---

## Prerequisites

- **Node.js**: v20.11+ (tested on Node v24.18.0)
- **npm**: v10+
- **Browser**: Desktop Google Chrome or Microsoft Edge (Windows recommended; best-effort support in other modern browsers)
- **Playwright Chromium** (only required for `npm run test:e2e`): `npx playwright install chromium`

---

## Quick Start (Local Development on Windows)

```powershell
# 1. Install all workspace dependencies
npm install

# 2. Copy environment template (optional for local dev; defaults work out-of-the-box)
copy .env.example .env

# 3. Start backend (port 3001) + Vite frontend dev server (port 5173)
npm run dev
```

Open `http://localhost:5173` in two browser windows or profiles:
1. Window 1: Enter your display name and click **Create Private Room**, then click **Copy Invite**.
2. Window 2 (e.g., an Incognito/second profile): Open the copied invitation URL, enter a display name, and click **Join Room**.
3. Both select the same local `.mp4` (H.264 + AAC recommended) or `.webm` movie file and click **Start Movie**.

---

## Workspace Scripts

```bash
npm install          # Install root, client, server, and shared workspace dependencies
npm run dev          # Run Express/Socket.IO server + Vite dev server concurrently
npm run build        # Build shared -> server -> client production bundles
npm start            # Run production server (serves client/dist + Socket.IO on one port)
npm run lint         # Run ESLint across all packages
npm run typecheck    # Run TypeScript strict typecheck across all workspaces
npm test             # Run Vitest unit + integration tests
npm run test:unit    # Run unit tests only
npm run test:integration # Run API + Socket.IO integration tests only
npm run test:e2e     # Run Playwright two-browser end-to-end tests
```

---

## Project Structure

```text
CineTogether/
├── apps/
│   ├── client/          # React 19 + TypeScript + Vite + Tailwind CSS v4 frontend
│   └── server/          # Express + Socket.IO + Zod authoritative signaling & room server
├── packages/
│   └── shared/          # Shared TypeScript interfaces, Zod schemas, constants, and events
├── tests/
│   ├── unit/            # Vitest unit tests (sync math, clock sync, room manager, bubbles)
│   ├── integration/     # Supertest + Socket.IO client integration tests
│   └── e2e/             # Playwright two-browser watch-party end-to-end suite
├── docs/                # Detailed architecture, WebRTC, sync, deployment & troubleshooting docs
├── docker/              # Optional Coturn TURN relay example configuration
├── Dockerfile           # Multi-stage production container build (non-root user)
├── docker-compose.yml   # App + optional Coturn profile
└── .env.example         # Documented environment variables
```

---

## Production & Docker Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for detailed instructions covering:
- Building and running with `npm run build && npm start`
- Docker & Docker Compose deployment
- HTTPS reverse proxy configuration (required for camera/mic/screen-share across the internet)
- STUN and self-hosted Coturn TURN configuration
- Testing across two different computers and internet networks

---

## Browser Compatibility & Media Format Support

- **Primary target**: Desktop Google Chrome and Microsoft Edge on Windows.
- **Tiered Media Compatibility (Modes A & B)**:
  - **Broadly supported natively**: MP4 (`8-bit H.264 + AAC`) and WebM (`VP8/VP9 + Opus`).
  - **MKV containers**: Inspected in bounded file slices (`mediaInspector.ts`) without uploading or buffering multi-GB files. MKVs containing browser-decodable video (e.g. `8-bit H.264` or `VP9`) and `AAC`/`Opus` audio play natively; MKVs with **10-bit HEVC**, **H.264 Hi10P**, or **Dolby/DTS audio (`AC-3`, `E-AC-3`, `TrueHD`, `DTS`)** show exact stream diagnostics and local FFmpeg conversion commands in the **Compatibility Assistant** (`Tier 2` lossless remux, `Tier 3` audio-only AAC conversion, `Tier 4` H.264+AAC transcode) or **Mode C Screen Sharing**.
  - **External subtitles**: Load local `.vtt` or `.srt` files directly via the player **CC** button. Embedded ASS/PGS subtitle tracks and multi-track `audioTracks` depend on browser decoder exposure.
- **No persistence across server restarts**: Rooms, chat history, and sessions live in server memory only.
- **Browser refresh**: A tab refresh automatically resumes the room session via `sessionStorage`, but browsers revoke `File` handles on reload, so you will be prompted to reselect your local movie file.

---

## Further Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Synchronization Algorithm](docs/SYNCHRONIZATION.md)
- [WebRTC Signaling & Media Lifecycle](docs/WEBRTC.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Troubleshooting Guide](docs/TROUBLESHOOTING.md)
