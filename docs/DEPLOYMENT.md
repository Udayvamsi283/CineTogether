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

## 5. Cloudflare Quick Tunnel vs. WebRTC TURN

When testing via **Cloudflare Quick Tunnel** (`cloudflared tunnel --url http://localhost:3001`):
- Cloudflare Tunnel provides HTTPS and WebSocket (`wss://`) transport for the web UI and Socket.IO signaling.
- Cloudflare Quick Tunnel does **not** act as a WebRTC TURN relay for UDP/media streams.
- **Mode A (Synced Local Playback)** works cleanly even if direct peer-to-peer media is blocked, because synchronization uses Socket.IO over HTTPS/WSS.
- For webcam/microphone and **Modes B/C** across strict symmetric NATs or cellular networks, configure a TURN relay (`TURN_URLS` and `TURN_SHARED_SECRET`) on the server.

## 6. Verifying Direct vs Relayed WebRTC

1. Open the **Diagnostics** panel (`Activity` icon in top bar).
2. Inspect **Webcam & Voice (WebRTC) -> Path** and **Movie / Screen Stream -> Path**:
   - `Direct (host / srflx / prflx)` indicates peer-to-peer connectivity.
   - `TURN Relayed` indicates traffic is flowing through your TURN server.
