import net from 'node:net';

export interface MpvIpcResponse {
  request_id?: number;
  error?: string;
  data?: unknown;
}

export interface MpvIpcEventMessage {
  event: string;
  id?: number;
  name?: string;
  data?: unknown;
  reason?: string;
  file_error?: string;
}

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type MpvEventListener = (msg: MpvIpcEventMessage) => void;
export type MpvCloseListener = (hadError: boolean) => void;

/**
 * Framing-safe JSON IPC client for mpv's `--input-ipc-server` named pipe (Windows)
 * or Unix socket. Handles partial/split chunks, unique request IDs, and command timeouts.
 */
export class MpvIpcClient {
  private socket: net.Socket | null = null;
  private buffer = '';
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly eventListeners = new Set<MpvEventListener>();
  private readonly closeListeners = new Set<MpvCloseListener>();
  private disposed = false;

  async connect(
    pipePath: string,
    options?: { startupTimeoutMs?: number; retryDelayMs?: number },
  ): Promise<void> {
    const startupTimeoutMs = options?.startupTimeoutMs ?? 8000;
    const retryDelayMs = options?.retryDelayMs ?? 120;
    const deadline = Date.now() + startupTimeoutMs;

    while (!this.disposed) {
      try {
        await this.trySingleConnect(pipePath);
        return;
      } catch (err) {
        if (this.disposed || Date.now() >= deadline) {
          throw new Error(
            `Timed out connecting to mpv IPC pipe (${pipePath}): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
        await new Promise((r) => setTimeout(r, retryDelayMs));
      }
    }
  }

  private trySingleConnect(pipePath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(pipePath);
      let connected = false;

      const onError = (err: Error) => {
        if (!connected) {
          sock.destroy();
          reject(err);
        } else {
          this.handleDisconnect(true);
        }
      };

      const onConnect = () => {
        connected = true;
        this.socket = sock;
        sock.on('data', (chunk) => this.handleData(chunk));
        sock.on('close', (hadError) => this.handleDisconnect(hadError));
        resolve();
      };

      sock.once('error', onError);
      sock.once('connect', onConnect);
    });
  }

  private handleData(chunk: Buffer | string): void {
    this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');

    while (true) {
      const nlIndex = this.buffer.indexOf('\n');
      if (nlIndex === -1) break;
      const line = this.buffer.slice(0, nlIndex).trim();
      this.buffer = this.buffer.slice(nlIndex + 1);
      if (!line) continue;

      let parsed: MpvIpcResponse & Partial<MpvIpcEventMessage>;
      try {
        parsed = JSON.parse(line) as MpvIpcResponse & Partial<MpvIpcEventMessage>;
      } catch {
        continue;
      }

      if (typeof parsed.request_id === 'number') {
        const entry = this.pending.get(parsed.request_id);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(parsed.request_id);
          if (parsed.error && parsed.error !== 'success') {
            entry.reject(new Error(`mpv command failed: ${parsed.error}`));
          } else {
            entry.resolve(parsed.data);
          }
        }
      } else if (typeof parsed.event === 'string') {
        const ev = parsed as MpvIpcEventMessage;
        for (const cb of this.eventListeners) cb(ev);
      }
    }
  }

  private handleDisconnect(hadError: boolean): void {
    this.socket = null;
    for (const [id, pending] of this.pending.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('mpv IPC connection closed.'));
      this.pending.delete(id);
    }
    if (!this.disposed) {
      for (const cb of this.closeListeners) cb(hadError);
    }
  }

  isConnected(): boolean {
    return this.socket !== null && !this.socket.destroyed;
  }

  async command(args: Array<string | number | boolean>, timeoutMs = 5000): Promise<unknown> {
    if (!this.socket || this.socket.destroyed) {
      throw new Error('mpv IPC socket is not connected.');
    }

    const requestId = this.nextRequestId++;
    const payload = JSON.stringify({
      command: args,
      request_id: requestId,
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`mpv IPC command timed out (${args[0]}).`));
      }, timeoutMs);

      this.pending.set(requestId, { resolve, reject, timer });

      try {
        this.socket!.write(`${payload}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async observeProperty(observeId: number, name: string): Promise<void> {
    await this.command(['observe_property', observeId, name]);
  }

  async setProperty(name: string, value: string | number | boolean): Promise<void> {
    await this.command(['set_property', name, value]);
  }

  async getProperty(name: string): Promise<unknown> {
    return this.command(['get_property', name]);
  }

  onEvent(cb: MpvEventListener): () => void {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  onClose(cb: MpvCloseListener): () => void {
    this.closeListeners.add(cb);
    return () => this.closeListeners.delete(cb);
  }

  destroy(): void {
    this.disposed = true;
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error('mpv IPC client destroyed.'));
    }
    this.pending.clear();
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.eventListeners.clear();
    this.closeListeners.clear();
  }
}
