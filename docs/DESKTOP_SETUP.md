# CineTogether Desktop Setup Guide (Windows 11 x64)

CineTogether Desktop (`@cinetogether/desktop`) wraps the shared CineTogether frontend inside a hardened Electron shell with bundled native **mpv** and **FFmpeg / FFprobe** binaries so multi-gigabyte MKV, 10-bit HEVC, AV1, Dolby/DTS audio, and ASS/PGS subtitle files play natively at original quality without uploading or pre-converting files for Mode A.

---

## 1. Development Setup

From the repository root:

```powershell
# 1. Install all npm workspaces
npm install

# 2. Fetch and SHA-256 verify pinned Windows x64 binaries (mpv + ffmpeg + ffprobe)
npm run desktop:fetch-binaries

# 3. Build shared, media-engine, server, client, desktop TypeScript, and sync renderer-dist
npm run desktop:build

# 4. Launch Electron desktop app against local or remote Render backend
npm run desktop:dev
```

### Pinned Native Binaries (`scripts/fetch-native-binaries.mjs`)
- **mpv**: `shinchiro/mpv-winbuild-cmake` release `20261210-git-afd386480c` (GPL-2.0-or-later)
  - SHA-256 (`mpv-x86_64-20261210-git-afd386480c.7z`): `f91b579ecbbf620c7dcd4de100e5a79589fb5ea224e9d2e95c78c792d5eea63a`
- **FFmpeg & FFprobe**: `GyanD/codexffmpeg` release `9.1` full static build (GPL-3.0-or-later)
  - SHA-256 (`ffmpeg-9.1-full_build.zip`): `f9a83be8f97b8989a223a15e4af234accd0842bacf7c126af5a3aae759785e48`

Binaries are placed in `apps/desktop/vendor/win32-x64/` (gitignored) along with `THIRD_PARTY_NOTICES.txt` and `FFMPEG_LICENSE.txt`.

### Custom Binary Overrides
In **Settings -> Server & Desktop Engine** (or via environment variables before launching), you can override executable paths:
- `CINETOGETHER_MPV_PATH`
- `CINETOGETHER_FFMPEG_PATH`
- `CINETOGETHER_FFPROBE_PATH`
- `CINETOGETHER_SERVER_URL` (default `http://localhost:3001`; set in UI to your Render URL such as `https://your-service.onrender.com`)

---

## 2. Building Windows Installers & GitHub Releases

```powershell
npm run desktop:package
```

`electron-builder` targets (`apps/desktop/electron-builder.yml`):
- **NSIS installer (`x64`)**: `CineTogether-2.0.0-win-x64-setup.exe` (labeled `CineTogether-2.0.0-win-x64-unsigned-setup.exe` when built without a code-signing certificate)
- **Portable executable (`x64`)**: `CineTogether-2.0.0-win-x64-portable.exe` (labeled `CineTogether-2.0.0-win-x64-unsigned-portable.exe` when unsigned)

Both include `apps/desktop/vendor/win32-x64/*` under `resources/bin/` alongside `SHA256SUMS.txt` and `THIRD_PARTY_NOTICES.txt`.

### GitHub Actions Release Workflow (`.github/workflows/desktop-release.yml`)
- Runs on `windows-latest` (`x64`), executes `desktop:fetch-binaries`, typecheck, lint, unit & desktop tests, builds the client/desktop, and packages both NSIS and portable installers cleanly outside local Smart App Control restrictions.
- **Unsigned vs Signed Artifacts**:
  - Without signing secrets, workflow artifacts are uploaded as `cinetogether-desktop-win-x64-unsigned` (`*-unsigned-setup.exe`, `*-unsigned-portable.exe`) and tag releases are marked `prerelease: true`.
  - When repository secrets `CSC_LINK` (base64 `.pfx`/PKCS#12 cert) and `CSC_KEY_PASSWORD` are configured in GitHub, `electron-builder` signs binaries and outputs `cinetogether-desktop-win-x64-signed`.

### Optional Download Banner Link on Web HomePage
The web HomePage displays a **CineTogether Desktop for Windows** card. Configure `VITE_DESKTOP_DOWNLOAD_URL` before building `apps/client` if hosting installers on GitHub Releases:

```env
VITE_DESKTOP_DOWNLOAD_URL=https://github.com/<owner>/<repo>/releases/latest
```

---

## 3. Windows Smart App Control & Code Signing Note

Unsigned Windows `.exe` builds (`electron.exe` and third-party `mpv.exe` builds without an Authenticode certificate) may be blocked on Windows 11 systems running **Smart App Control** in **Evaluation/On** mode (`"An Application Control policy has blocked this file"`).

- Do **not** disable Smart App Control as an application workaround.
- For public distribution to general Windows 11 users, sign the installer, Electron executable, and bundled `.exe` binaries with a valid **EV/OV Authenticode code-signing certificate**.
- CineTogether Desktop inspects exit/spawn failures during startup (`binaryResolver.ts`) and surfaces clear status diagnostics in **Diagnostics -> Desktop Native Runtime** if `mpv` or `ffmpeg` is blocked by Windows Application Control.

---

## 4. Security Model

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`
- Custom origin `app://cinetogether` validated on every IPC call (`ipcSecurity.ts`)
- Movies are referenced solely via opaque handle IDs (`nf-<hex>`) inside `FileHandleRegistry`; OS filesystem paths stay inside Electron's main process and are never sent to the renderer or Socket.IO server
- Controlled `mpv` subprocess uses `--no-config`, `--no-ytdl`, `--load-scripts=no`, `--osc=no`, and `--input-default-bindings=no`
