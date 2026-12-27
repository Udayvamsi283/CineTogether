# Native Playback Architecture (`mpv` + Unified `PlaybackEngine`)

## 1. Unified `PlaybackEngine` Abstraction (`@cinetogether/media-engine`)

CineTogether decouples Socket.IO room synchronization, `ClockSyncEngine`, and `driftEngine` from HTML5 `<video>`:

- **`BrowserPlaybackEngine`**: Wraps `HTMLVideoElement` (`URL.createObjectURL(File)`) for Web Edition and compatible MP4/WebM files in Desktop.
- **`NativeMpvPlaybackEngine`**: Communicates through typed Electron IPC (`preload.cts` -> `main.ts`) with `NativeMpvEngine`, which drives an isolated `mpv` process over a unique Windows named pipe (`\\.\pipe\cinetogether-mpv-<pid>-<hex>`).
- **Engine Selection Policy (`selectPlaybackEngine`)**:
  - `auto` (default on Desktop): Selects `native_mpv` whenever `mpv.exe` is available, falling back cleanly to `browser` on web browsers or if native binaries are blocked/missing.
  - Explicit `native_mpv` or `browser` selectable in **Settings -> General -> Desktop Native Playback Preferences** (engine changes happen safely when loading/idle, never mid-playback).

---

## 2. Synchronized Local Playback (Mode A) in Desktop

1. User clicks **Select Local Movie** -> Electron native dialog picks a local file -> `FileHandleRegistry` creates an opaque handle `nf-...`.
2. **`ffprobe`** (`probeWithFfprobe`) inspects true container, video codec, profile, bit depth (8/10/12-bit), chroma subsampling, HDR transfer metadata, FPS, audio tracks, and embedded subtitles without guessing from filenames.
3. Stage 1 quick fingerprint (`computeNativeQuickFingerprint`) uses the exact same `8-byte IEEE-754 big-endian size + 3 x 1 MiB slice SHA-256` layout as browsers so **Desktop <-> Browser** mixed rooms match seamlessly when media codecs are mutually compatible.
4. Stage 2 full-file SHA-256 runs via bounded 4 MiB streaming reads (`NativeFullHashJob`) and automatically pauses during active movie playback to avoid disk contention.
5. **No movie bytes ever cross the internet or TURN during Mode A.**

---

## 3. Native Video Window & Transparent Floating Webcam Bubbles

When native `mpv` is playing a local movie on Windows:

- **`NativeOverlayManager`** launches a frameless transparent child `BrowserWindow` (`overlayPreload.cjs` -> `#/native-overlay`, `NativeOverlayPage.tsx`) aligned to the host theatre bounds and DPI.
- Click-through hit-testing (`setIgnoreMouseEvents(true, { forward: true })`) lets mouse clicks over empty movie areas pass through cleanly while activating pointer drag/resize/mic-mute interactions on hover over any floating webcam bubble (`setOverlayInteractive(true/false)`).
- **No duplicate WebRTC peer connections or camera captures**: webcam streams remain on the main window's single `PeerConnectionManager` communication channel; visual bubble state and mic controls stay synchronized via local IPC.

---

## 4. Controls, Shortcuts & Diagnostics (V2.0)

| Shortcut / Feature | Behavior |
|---|---|
| **Theatre / Fullscreen Floating Bar** | Shows camera, mic, Push-to-Talk badge, and Settings controls at the top edge in Fullscreen or Theatre mode; fades out after 3s of mouse inactivity and wakes immediately on pointer motion or focus. |
| **Individual Bubble Mic Pills** | Below your bubble: toggles outgoing mic (or shows `Hold S` / `Speaking` in Push-to-Talk mode). Below friend's bubble: mutes/unmutes **your local playback of their voice only**. |
| **Movie Mode Microphone (`Settings -> Audio`)** | Mutes microphone while idle during a movie. **Hold `S`** to unmute immediately and speak (using `MediaStreamTrack.enabled`, zero WebRTC renegotiation); **release `S`** to mute. Automatically releases on chat/input focus, IME composition, modifiers, Settings dialog, window blur, or tab minimize. |
| **Flexible Bubble Resizing** | Corner drag handles and **`Ctrl + Scroll`** while hovering any bubble scale continuously from `70px` up to the dynamic viewport limit (`Math.min(usableW, usableH)` — old `260px` cap removed). `Ctrl + Scroll` calls `preventDefault()` **only** over a bubble so normal page zoom still works elsewhere. |
| **Hidden Visual Bubbles (`H`)** | Press **`H`** to immediately hide/restore visual webcam bubbles (with subtle 2s toast). Cameras, microphones, friend voice audio, and saved bubble sizes/positions/individual hide states remain intact. Ignored inside text inputs, modifiers, or Settings modal. |

---

## 5. Audio, Hardware Decoding & Subtitle Features

- **Hardware Decoding (`hwdec`)**: Configurable `auto-safe` (default), `yes` (force DXVA2/D3D11), or `no` (software decode fallback).
- **HDR Output (`hdrMode`)**: `auto`, `passthrough` (`--target-colorspace-hint=yes`), or `tonemap` (`--tone-mapping=bt.2446a` SDR tone-mapping).
- **Track Selection & Delays**: Switch embedded audio/subtitle tracks live (`aid` / `sid`), load external `.srt`/`.vtt`/`.ass`/`.ssa` subtitles, toggle subtitle visibility, and adjust ± audio delay or ± subtitle timing delay locally via **Local Movie** track controls.
