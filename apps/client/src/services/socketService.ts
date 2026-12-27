import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@cinetogether/shared';

export type TypedClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socketInstance: TypedClientSocket | null = null;
let configuredServerUrl: string | null = null;

export function configureSocketServerUrl(serverUrl: string | null): void {
  const normalized = serverUrl?.trim().replace(/\/+$/, '') || null;
  if (normalized === configuredServerUrl) return;
  configuredServerUrl = normalized;
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}

export function getConfiguredServerUrl(): string | null {
  return configuredServerUrl;
}

export function getApiBaseUrl(): string {
  return configuredServerUrl ?? '';
}

export function getSocket(): TypedClientSocket {
  if (!socketInstance) {
    socketInstance = configuredServerUrl
      ? io(configuredServerUrl, {
          autoConnect: false,
          transports: ['websocket', 'polling'],
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 800,
          reconnectionDelayMax: 6000,
        })
      : io({
          autoConnect: false,
          transports: ['websocket', 'polling'],
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 800,
          reconnectionDelayMax: 6000,
        });
  }
  return socketInstance;
}

export function ensureSocketConnected(): Promise<TypedClientSocket> {
  const socket = getSocket();
  if (socket.connected) {
    return Promise.resolve(socket);
  }
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Connection to CineTogether server timed out.'));
    }, 8000);

    const onConnect = () => {
      cleanup();
      resolve(socket);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const cleanup = () => {
      window.clearTimeout(timeout);
      socket.off('connect', onConnect);
      socket.off('connect_error', onError);
    };

    socket.on('connect', onConnect);
    socket.on('connect_error', onError);
    socket.connect();
  });
}

export function disconnectSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
  }
}
