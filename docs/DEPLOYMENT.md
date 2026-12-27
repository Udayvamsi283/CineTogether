# Deployment Guide

## 1. Local Development (Windows)

```powershell
npm install
copy .env.example .env
npm run dev
```
- Frontend dev server: `http://localhost:5173` (proxies `/api` and `/socket.io` to port `3001`).
- Backend server: `http://localhost:3001`.

### Testing with Two Browser Profiles
1. Open Chrome window 1 at `http://localhost:5173`, create a room, and click **Copy Invite**.
2. Open Chrome window 2 (Incognito or a second Chrome profile) and paste the invite URL.
3. Localhost (`http://localhost`) is treated as a secure context by Chrome/Edge, so camera, microphone, and screen sharing work without TLS during local testing.

---

## 2. Testing Across Two Different Computers

### Same LAN
- Run `npm run build && npm start` on the host PC, or configure HTTPS.
- Note: Browsers restrict `getUserMedia()` and `getDisplayMedia()` on non-HTTPS origins other than `localhost` / `127.0.0.1`. For another PC on LAN or over the internet, **use HTTPS**.

### Over the Internet (Production)
1. Set `APP_ORIGIN=https://your-domain.com` and `TRUST_PROXY=true` in `.env`.
2. Deploy behind a TLS reverse proxy (Caddy, Nginx, Cloudflare Tunnel, Railway, Fly.io, or Render) that supports **persistent WebSocket connections**.
3. Ensure invitation links use your public HTTPS origin (`https://your-domain.com/?invite=...`), never `localhost`.

---

## 3. Production Build (Node.js)

```bash
npm install
npm run build
NODE_ENV=production APP_ORIGIN=https://watch.example.com npm start
```

Express serves `apps/client/dist` alongside Socket.IO on a single HTTP port (`PORT`, default `3001`) and exposes `GET /api/health`.

---

## 4. Docker & Docker Compose

```bash
# Build and start CineTogether container
docker compose up -d --build
```

The `Dockerfile` uses a multi-stage Node 22 Alpine build and runs as a non-root `cinetogether` user with a built-in `/api/health` healthcheck.

### Optional Self-Hosted Coturn TURN Relay
Direct P2P works over STUN for many home networks, but symmetric NATs, CGNAT, or strict firewalls require a TURN relay.

1. Copy `docker/coturn.conf.example` and replace `static-auth-secret`, `realm`, and `external-ip`.
2. Open firewall ports: `3478/tcp+udp`, `5349/tcp`, and UDP relay range `49152-49352`.
3. Set in `.env`:
   ```env
   TURN_URLS=turn:turn.example.com:3478,turns:turn.example.com:5349
   TURN_SHARED_SECRET=<same-secret-as-coturn>
   ```
4. Launch with the `turn` profile:
   ```bash
   docker compose --profile turn up -d --build
   ```

> **Cost Note**: Running a cloud VM and relaying high-bitrate video (`local_stream` / `screen_share`) through TURN incurs bandwidth charges from your hosting provider. **Mode A (Synced Local Playback)** uses near-zero relay bandwidth because only webcam/mic and tiny sync packets cross the network.

---

## 5. Deploying on Render with Metered Open Relay (Cross-Network WebRTC)

STUN alone works for many same-network or friendly NAT pairs, but two participants on different home ISPs, mobile hotspots, campus networks, or symmetric NATs frequently require a **TURN relay** for webcam bubbles and screen sharing / movie streaming.

CineTogether supports **Metered Open Relay** (<https://www.metered.ca/tools/openrelay/>) server-side without exposing your API key to browsers.

### Step 1: Metered Account & Credential Details Needed
1. Create a free Metered account at <https://www.metered.ca/tools/openrelay/> (or log into the Metered dashboard -> **TURN Server**).
2. Copy these two values from your Metered TURN app dashboard:
   - **App Name** (`<your-app-name>` from `<your-app-name>.metered.live`) -> `METERED_APP_NAME`
   - **Secret / API Key** -> `METERED_API_KEY`
3. Do **not** copy `METERED_API_KEY` into `TURN_SHARED_SECRET` or any `VITE_*` variable. CineTogether fetches short-lived ICE credentials exclusively on the Node.js backend via `https://<METERED_APP_NAME>.metered.live/api/v1/turn/credentials`.

### Step 2: Render Environment Variables
In your Render Web Service (**Environment -> Environment Variables**), configure:

```env
NODE_ENV=production
TRUST_PROXY=true
APP_ORIGIN=https://<your-render-service>.onrender.com
PUBLIC_URL=https://<your-render-service>.onrender.com

# Enable Managed TURN (Metered Open Relay)
TURN_PROVIDER=metered
METERED_APP_NAME=<your-metered-app-name>
METERED_API_KEY=<your-metered-api-key>

# Keep STUN configured alongside TURN
STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
```

Notes:
- Render automatically sets `RENDER_EXTERNAL_URL`, and CineTogether also trusts `APP_ORIGIN` and `PUBLIC_URL`. Setting both `APP_ORIGIN` and `PUBLIC_URL` to your `https://<your-render-service>.onrender.com` URL ensures CORS, CSP, and copied invite links match cleanly.
- Ensure `TURN_SHARED_SECRET`, `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL` remain blank when using `TURN_PROVIDER=metered` (do **not** paste your Metered API key into `TURN_SHARED_SECRET`).
- After saving variables on Render, trigger a manual deploy or let Render restart the service, then verify `GET /api/health` reports `"turnProvider": "metered"` and `"turnConfigured": true`.

### Step 3: Verify Relay-Only Connectivity (`Force TURN Relay`)
1. Open the room in two separate browser sessions (ideally across two real networks, or two browser contexts on a TURN-enabled deployment).
2. Open the **Diagnostics** drawer (`Activity` icon in top bar) or **Settings -> Connection**.
3. Enable **Force TURN Relay (Developer Test)** (`iceTransportPolicy: "relay"`).
4. Click **Reconnect WebRTC Media** if needed, then verify in **Diagnostics**:
   - **Communication / Media ICE State** becomes `connected` or `completed`
   - **Relay / Candidate** displays `TURN (relay→...)`
   - Both webcam bubbles render live video frames and screen sharing/streaming frames increment under **Recv / Decoded Frames**.

### Step 4: Switch Back to Automatic Direct-or-Relayed Connectivity
1. Uncheck **Force TURN Relay (Developer Test)** in the **Diagnostics** drawer or **Settings -> Connection**.
2. CineTogether restores `iceTransportPolicy: "all"` and restarts ICE so peers connect **Direct P2P** whenever NAT allows it and fall back to **TURN Relay** only when required (conserving TURN bandwidth quota).

### Step 5: Monitor Your Free TURN Bandwidth Quota
- Log into the **Metered Dashboard -> TURN Server -> Usage / Analytics** to track monthly relayed data usage against your free plan allowance.
- **Mode A (Synchronized Local Playback)** sends movie bytes directly from each local disk (0 TURN movie bandwidth) and only relays webcam/mic media when direct P2P fails.
- **Modes B & C (Local File Streaming / Screen Sharing)** relay full video bitrates whenever peers are forced onto TURN; lower the streaming quality target (`720p`) if you want to stretch monthly free TURN bandwidth.

---

## 6. Cloudflare Quick Tunnel vs. WebRTC TURN

When testing via **Cloudflare Quick Tunnel** (`cloudflared tunnel --url http://localhost:3001`):
- Cloudflare Tunnel provides HTTPS and WebSocket (`wss://`) transport for the web UI and Socket.IO signaling.
- Cloudflare Quick Tunnel does **not** act as a WebRTC TURN relay for UDP/media streams.
- **Mode A (Synced Local Playback)** works cleanly even if direct peer-to-peer media is blocked, because synchronization uses Socket.IO over HTTPS/WSS.
- For webcam/microphone and **Modes B/C** across strict symmetric NATs or cellular networks, configure a TURN relay (Metered Open Relay or Coturn) on the server.

## 7. Verifying Direct vs Relayed WebRTC

1. Open the **Diagnostics** panel (`Activity` icon in top bar).
2. Inspect **Webcam & Voice (WebRTC)** and **Movie / Screen Stream**:
   - `Direct (...)` indicates peer-to-peer connectivity (`host`, `srflx`, or `prflx`).
   - `TURN (relay→...)` indicates traffic is flowing through your configured TURN server.
   - If `turnConfigured` is false or TURN credential retrieval fails, CineTogether falls back to STUN-only ICE and surfaces an explicit warning in Settings and Diagnostics.

---

## 8. Connecting CineTogether Desktop V2.0 to Render & Tailscale

### Render Build Command, Start Command & Environment Variables
CineTogether's web build compiles only `@cinetogether/shared`, `@cinetogether/media-engine`, `@cinetogether/server`, and `@cinetogether/client` — Render **never** needs Electron, `mpv`, or `FFmpeg` binaries.

- **Build Command**: `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install && npm run build`
  *(Or set `ELECTRON_SKIP_BINARY_DOWNLOAD=1` in Render Environment Variables with the standard `npm install && npm run build` command.)*
- **Start Command**: `npm start` *(runs `node apps/server/dist/index.js`)*

### Backend Render CORS Configuration
Keep your existing Render service. Ensure `ALLOW_DESKTOP_ORIGIN=true` (enabled by default in `.env.example`) so Express + Socket.IO trusts requests from the packaged Electron origin (`app://cinetogether`) without opening wildcard CORS:

```env
NODE_ENV=production
TRUST_PROXY=true
ALLOW_DESKTOP_ORIGIN=true
ELECTRON_SKIP_BINARY_DOWNLOAD=1
APP_ORIGIN=https://<your-render-service>.onrender.com
PUBLIC_URL=https://<your-render-service>.onrender.com
```

### Desktop Connection Setup
1. Install or run **CineTogether Desktop** (`apps/desktop`).
2. Open **Settings -> Server & Desktop Engine** and set **Backend Server URL** to `https://<your-render-service>.onrender.com`.
3. If both friends use **Tailscale**, WebRTC (`comm` and `media` peer connections) automatically uses direct Tailscale host/subnet candidates whenever Tailscale is up, keeping Render solely for room coordination, invite links, and Socket.IO sync.

### Distributing via GitHub Releases
1. Package on a clean Windows build machine (ideally with an OV/EV Authenticode code-signing certificate for Windows 11 Smart App Control):
   ```powershell
   npm run desktop:fetch-binaries
   npm run desktop:package
   ```
2. Upload the generated NSIS installer and portable `.exe` from `apps/desktop/release/` to a GitHub Release.
3. Optionally set `VITE_DESKTOP_DOWNLOAD_URL=https://github.com/<owner>/<repo>/releases/latest` when building the Render web client so the web HomePage banner links directly to the download.
