# CineTogether Media Compatibility Matrix

Compatibility depends on the **actual encoded streams** inside the file container (inspected via `ffprobe` on Desktop or bounded binary slice parsers + browser decode probing on Web), **not** the filename extension alone.

---

## Comparison: Desktop Edition (V2.0) vs Web Edition

| Format / Feature | Desktop Edition (`native_mpv`) | Web Edition (Chrome/Edge Browser) | Mixed Desktop + Web Room |
|---|---|---|---|
| **MP4 (`H.264 8-bit + AAC`)** | ✅ Native (`mpv` or `browser`) | ✅ Native | ✅ Full Compatibility |
| **WebM (`VP8/VP9 + Opus`)** | ✅ Native (`mpv`) | ✅ Native | ✅ Full Compatibility |
| **MKV (`H.264 8-bit + AAC`)** | ✅ Native (`mpv`) | ⚠️ Browser-dependent (often works in Chrome/Edge) | ⚠️ Only if Browser friend decodes cleanly or Mode B streams |
| **MKV (`HEVC Main 10 / 10-bit`)** | ✅ Native (`mpv`) | ❌ Usually unsupported on standard Windows Chrome | Use **Mode B (with local FFmpeg conversion on Desktop host)** or **Both use Desktop App** |
| **AV1 / H.264 Hi10P** | ✅ Native (`mpv`) | ⚠️ Device/GPU-dependent (AV1) / ❌ Hi10P unsupported | Use Desktop App for both peers, or convert for Web friend |
| **Dolby Audio (`AC-3`, `E-AC-3`, `TrueHD`, `DTS`)** | ✅ Native (`mpv` decodes multi-channel & downmixes locally) | ❌ Usually silent / unsupported in browser `<video>` | Desktop peer can run fast **Audio-Only AAC conversion** (`0%` video loss) for Mode B web viewer |
| **Multiple Audio Tracks** | ✅ Switch live via `mpv` `aid` | ⚠️ Chrome single default track unless experimental flags | Select desired language track before FFmpeg Mode B conversion |
| **Embedded `ASS/SSA` & `PGS` Subtitles** | ✅ Native `mpv` libass/PGS rendering + external `.srt/.vtt/.ass` | ❌ External `.srt`/`.vtt` only via player **CC** menu | Load external `.srt`/`.vtt` on Web |
| **HDR10 (PQ) / HLG** | ✅ `auto` / `passthrough` / `bt.2446a` SDR tone-map | ⚠️ Limited OS/browser support | Tone-map option available for SDR conversion |

---

## Mode B Streaming & Local FFmpeg Compatibility Tiers

Unlike Mode A (where the Desktop app decodes virtually anything directly with `mpv` at original quality without converting), **Mode B (`Local File Stream`)** transmits WebRTC video/audio decoded inside Chromium's `<video>.captureStream()` pipeline. If a Desktop host selects a 10-bit HEVC or Dolby MKV for a Browser-only guest in Mode B, CineTogether's **Local Compatibility Assistant** offers automatic local FFmpeg conversion into a cached `.cinetogether.mp4` using the lightest tier:

1. **Tier 1 — Native Browser Playback**: No conversion needed (H.264 8-bit + AAC MP4/WebM/MKV already decodable by Chromium).
2. **Tier 2 — Lossless Remux (`-c:v copy -c:a copy`)**: Rewraps H.264 + AAC inside `.mkv`/`.mov` into fast-start `.mp4` in seconds with **zero quality loss**.
3. **Tier 3 — Audio-Only Transcode (`-c:v copy -c:a aac -ac 2 -b:a 256k`)**: Preserves original video bitstream untouched while transcoding AC-3 / E-AC-3 / TrueHD / DTS audio to stereo AAC.
4. **Tier 4 — Full Video + Audio Transcode (`libx264 -crf 18 -pix_fmt yuv420p`)**: Converts 10-bit HEVC / Hi10P / incompatible codecs to 8-bit H.264 + AAC (with `zscale` + `hable` tone-mapping if HDR10/HLG is detected).

> Original movie files are never modified, overwritten, or uploaded to Render. Converted temporary outputs live cleanly in the desktop cache (`temp/cinetogether-conversions`), support cancel + resume/deduplication by file size/mtime/strategy, and clean `.part` files on cancellation.
