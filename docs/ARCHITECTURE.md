# CineTogether Architecture (V2.0)

## Overview

CineTogether V2.0 extends the existing V1.x web monorepo (`packages/shared`, `apps/server`, `apps/client`) with a shared playback engine contract package (`packages/media-engine`) and a Windows 11 x64 Electron Desktop application (`apps/desktop`) while keeping one unified Express + Socket.IO signaling server on Render.

```text
+-----------------------------------+        Socket.IO (WSS/HTTPS)        +-------------------------+
| Host Client (Web OR Desktop App)  | <---------------------------------> |  Express + Socket.IO    |
| - Browser HTML5 <video> OR mpv    |                                     |  - RoomManager (memory) |
| - Transparent Overlay (Desktop)   | <==== Direct P2P / Tailscale ====>  |  - Auth & Zod schemas   |
| - WebRTC Comm PC + Media PC       |       or TURN (DTLS/SRTP)           |  - Authoritative Sync   |
+-----------------------------------+                                     +-------------------------+
         ^                                                                            ^
         |                         Socket.IO (WSS/HTTPS)                              |
         +----------------------------------------------------------------------------+
                                                      |
                                                      v
                                           +-----------------------------------+
                                           | Guest Client (Web OR Desktop App) |
                                           | - Browser HTML5 <video> OR mpv    |
                                           | - WebRTC Comm PC + Media PC       |
                                           +-----------------------------------+
```

## Workspace Separation of Concerns

1. **`packages/shared`**:
   - Authoritative TypeScript types (`PlaybackState`, `RoomSnapshot`, `LocalMediaMetadata`, `WebRtcDescriptionPayload`), Zod runtime validation schemas, sync constants, and Socket.IO event maps.
2. **`packages/media-engine`**:
   - `PlaybackEngineKind` (`browser` | `native_mpv`), `PlaybackEnginePreference`, `EngineCapabilities`, normalized audio/subtitle track types, and `selectPlaybackEngine` selection policy.
3. **`apps/server`**:
   - **`RoomManager`**: In-memory room lifecycle, cryptographically random invite/session tokens, scrypt password hashing, host/guest authorization, 2-stage file verification comparison, authoritative `PlaybackState` revisions, optional buffering coordination, and cleanup timers.
   - **`registerSocketHandlers`**: Zod validation, per-socket rate limiting, WebRTC signaling relay, and periodic canonical snapshots.
   - **`app.ts` / CORS**: Supports `APP_ORIGIN`, `PUBLIC_URL`, `RENDER_EXTERNAL_URL`, and `ALLOW_DESKTOP_ORIGIN=true` (`app://cinetogether`).
   - **`iceService`**: Builds STUN server lists and optional Metered Open Relay or HMAC-SHA1 Coturn TURN REST credentials without exposing secrets.
4. **`apps/client`**:
   - Shared React 19 + TypeScript + Vite + Tailwind CSS + Zustand UI reused by **both** the Web Edition and the Electron Desktop renderer (`apps/desktop/renderer-dist`).
   - **`RoomController`**: Orchestrates Socket.IO, `ClockSyncEngine`, `PeerConnectionManager` (independent `comm` and `media` connections), `LocalMediaService` (Push-to-Talk track enable/disable without renegotiation), file hashing, Mode B/C streaming, and `PlaybackEngine` lifecycle (`BrowserPlaybackEngine` vs `NativeMpvPlaybackEngine`).
   - **Stage & Overlay UI**: `MoviePlayer`, `WebcamBubbleLayer`, `WebcamBubble` (flexible resizing + `Ctrl+Scroll` + per-bubble mic controls + hidden `H` toggle), `FullscreenCommsToolbar`, `shortcutController`, and `NativeOverlayPage`.
5. **`apps/desktop`** (Windows 11 x64 Electron):
   - Loads local built frontend over custom `app://cinetogether` protocol (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).
   - **`binaryResolver.ts`**: Discovers `mpv.exe`, `ffmpeg.exe`, and `ffprobe.exe` across env overrides, packaged `resources/bin`, workspace `vendor/win32-x64`, and `PATH`, plus Smart App Control block detection.
   - **`fileHandleRegistry.ts` & `fileHasher.ts`**: Keeps real OS filesystem paths in the main process using opaque handle IDs (`nf-...`), computing Stage 1 quick hashes matching the web client and pausable 4 MiB streaming Stage 2 SHA-256 hashes.
   - **`nativeMpvEngine.ts` & `mpvIpcClient.ts`**: Manages `mpv` over unique Windows named pipes (`\\.\pipe\cinetogether-mpv-...`) with hardened flags (`--no-config`, `--no-ytdl`, `--load-scripts=no`, `--input-default-bindings=no`).
   - **`nativeOverlayWindow.ts`**: Transparent child overlay window tracking the desktop theatre / `mpv` window with click-through hit-testing (`setIgnoreMouseEvents(true, { forward: true })`) for floating webcam bubbles.
   - **`ffmpegService.ts`**: Runs local `ffprobe` stream inspection and cancellable FFmpeg Mode B compatibility conversions (`remux`, `audio_aac`, `transcode_sdr`, `transcode_hdr`).
