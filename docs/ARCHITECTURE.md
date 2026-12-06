# CineTogether Architecture

## Overview

CineTogether is structured as an npm workspace monorepo (`packages/shared`, `apps/server`, `apps/client`) with one unified production HTTP server serving both the static React bundle and Socket.IO signaling.

```text
+-------------------+        Socket.IO (WSS/HTTPS)        +-------------------------+
|   Client (Host)   | <---------------------------------> |  Express + Socket.IO    |
|  - Local <video>  |                                     |  - RoomManager (memory) |
|  - WebRTC Comm PC | <==== Direct P2P or TURN ====>      |  - Auth & Zod schemas   |
|  - WebRTC MediaPC |       (Encrypted DTLS/SRTP)         |  - Authoritative Sync   |
+-------------------+                                     +-------------------------+
         ^                                                             ^
         |                    Socket.IO (WSS/HTTPS)                    |
         +-------------------------------------------------------------+
                                       |
                                       v
                            +-------------------+
                            |  Client (Guest)   |
                            |  - Local <video>  |
                            |  - WebRTC Comm PC |
                            |  - WebRTC MediaPC |
                            +-------------------+
```

## Separation of Concerns

1. **`packages/shared`**: Single source of truth for TypeScript contracts (`PlaybackState`, `RoomSnapshot`, `WebRtcDescriptionPayload`), Zod runtime validation schemas, sync constants, and streaming quality budgets.
2. **`apps/server`**:
   - **`RoomManager`**: In-memory room lifecycle, cryptographically random invite/session tokens, scrypt password hashing, host/guest authorization, 2-stage file verification comparison, authoritative `PlaybackState` state machine, buffering coordination, and idle/lifetime cleanup.
   - **`registerSocketHandlers`**: Zod payload validation, per-socket token-bucket rate limiting, server-stamped WebRTC signaling relay, and periodic canonical state snapshots.
   - **`iceService`**: Builds STUN server lists and short-lived HMAC-SHA1 TURN REST credentials without exposing `TURN_SHARED_SECRET`.
3. **`apps/client`**:
   - **`RoomController`**: Singleton orchestration of Socket.IO events, `ClockSyncEngine`, `PeerConnectionManager`, `LocalMediaService`, file verification Web Worker, and stream audio isolation.
   - **Zustand stores**: Cleanly separated state slices (`useRoomStore`, `usePlaybackStore`, `useMediaStore`, `useUiStore`, `useChatStore`, `useDiagnosticsStore`) keeping imperative objects (`RTCPeerConnection`, `MediaStream`, `Worker`) outside React state.
   - **UI Components**: Theatre-centric layout where fullscreen wraps the entire theatre stage (`MoviePlayer` + `WebcamBubbleLayer`) so floating circular bubbles remain visible in fullscreen.
