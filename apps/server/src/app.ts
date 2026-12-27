import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { Server as SocketIOServer } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@cinetogether/shared';
import type { ServerConfig } from './config/env.js';
import { IceServerService } from './services/iceService.js';
import { registerSocketHandlers } from './sockets/registerSocketHandlers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseAllowedOrigins(config: ServerConfig): string[] {
  const candidates = [config.APP_ORIGIN, config.PUBLIC_URL, config.RENDER_EXTERNAL_URL]
    .filter(Boolean)
    .flatMap((raw) => raw.split(','))
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (config.ALLOW_DESKTOP_ORIGIN) {
    candidates.push('app://cinetogether');
  }
  return Array.from(new Set(candidates));
}

export function createAppServer(config: ServerConfig, clientDistDir?: string) {
  const app = express();
  const allowedOrigins = parseAllowedOrigins(config);
  const iceService = new IceServerService(config);

  if (config.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          connectSrc: ["'self'", 'ws:', 'wss:', ...allowedOrigins],
          workerSrc: ["'self'", 'blob:'],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        const normalized = origin.replace(/\/+$/, '');
        if (allowedOrigins.includes('*') || allowedOrigins.includes(normalized)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '64kb' }));

  const httpServer = http.createServer(app);

  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    maxHttpBufferSize: 512 * 1024, // 512 KB signaling limit
    pingTimeout: 20_000,
    pingInterval: 10_000,
    cors: {
      origin: allowedOrigins.includes('*') ? true : allowedOrigins,
      credentials: true,
    },
  });

  const { roomManager, stopSyncBroadcast } = registerSocketHandlers(io, config, iceService);

  app.get('/api/health', (_req, res) => {
    const provider = iceService.getProvider();
    res.json({
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      activeRooms: roomManager.getRoomCount(),
      turnConfigured: provider !== 'none',
      turnProvider: provider,
      stunServerCount: iceService.getStunServerCount(),
      timestamp: Date.now(),
    });
  });

  app.get('/api/capabilities', (_req, res) => {
    const provider = iceService.getProvider();
    res.json({
      maxRoomCapacity: config.DEFAULT_ROOM_CAPACITY,
      turnConfigured: provider !== 'none',
      turnProvider: provider,
      stunServerCount: iceService.getStunServerCount(),
      publicUrl: config.PUBLIC_URL || config.RENDER_EXTERNAL_URL || null,
      roomIdleTimeoutMs: config.ROOM_IDLE_TIMEOUT_MS,
      reconnectGracePeriodMs: config.RECONNECT_GRACE_PERIOD_MS,
    });
  });

  const resolvedDistDir =
    clientDistDir ?? path.resolve(__dirname, '../../client/dist');

  if (fs.existsSync(resolvedDistDir)) {
    app.use(express.static(resolvedDistDir, { index: 'index.html' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
        next();
        return;
      }
      res.sendFile(path.join(resolvedDistDir, 'index.html'));
    });
  }

  const close = async (): Promise<void> => {
    stopSyncBroadcast();
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    if (httpServer.listening) {
      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  };

  return { app, httpServer, io, roomManager, iceService, close };
}
