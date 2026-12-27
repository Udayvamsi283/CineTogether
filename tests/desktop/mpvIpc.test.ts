import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileHandleRegistry } from '../../apps/desktop/src/main/fileHandleRegistry.js';
import {
  computeNativeQuickFingerprint,
  NativeFullHashJob,
} from '../../apps/desktop/src/main/fileHasher.js';
import {
  assertFiniteNonNegative,
  assertFiniteRange,
  assertOpaqueHandleId,
  isTrustedIpcOrigin,
} from '../../apps/desktop/src/main/ipcSecurity.js';
import { MpvIpcClient } from '../../apps/desktop/src/main/mpvIpcClient.js';
import { buildMpvLaunchArgs, buildMpvPipePath } from '../../apps/desktop/src/main/nativeMpvEngine.js';
import {
  DesktopSettingsStore,
  sanitizeServerUrl,
} from '../../apps/desktop/src/main/settingsStore.js';

function createTempPipeName(): string {
  const suffix = crypto.randomBytes(6).toString('hex');
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\cinetogether-test-${process.pid}-${suffix}`
    : path.join(os.tmpdir(), `cinetogether-test-${process.pid}-${suffix}.sock`);
}

describe('Desktop MpvIpcClient over real OS named pipe / socket', () => {
  const activeServers: net.Server[] = [];
  const activeClients: MpvIpcClient[] = [];

  afterEach(async () => {
    for (const c of activeClients) c.destroy();
    activeClients.length = 0;
    await Promise.all(
      activeServers.map(
        (s) =>
          new Promise<void>((resolve) => {
            s.close(() => resolve());
          }),
      ),
    );
    activeServers.length = 0;
  });

  it('handles chunked JSON framing, interleaved request IDs, events, and errors', async () => {
    const pipePath = createTempPipeName();
    let serverSocket: net.Socket | null = null;

    const server = net.createServer((sock) => {
      serverSocket = sock;
      let buf = '';
      sock.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        while (true) {
          const idx = buf.indexOf('\n');
          if (idx === -1) break;
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          const req = JSON.parse(line) as { command: unknown[]; request_id: number };
          const cmd = req.command[0];
          if (cmd === 'get_property' && req.command[1] === 'time-pos') {
            const full = JSON.stringify({ request_id: req.request_id, error: 'success', data: 42.5 }) + '\n';
            sock.write(full.slice(0, 12));
            setTimeout(() => sock.write(full.slice(12)), 10);
          } else if (cmd === 'get_property' && req.command[1] === 'broken') {
            // Delay slightly so request_id:1 completes its split frame before request_id:2 writes its line
            setTimeout(() => {
              sock.write(
                JSON.stringify({ request_id: req.request_id, error: 'property unavailable' }) + '\n',
              );
            }, 30);
          } else {
            sock.write(JSON.stringify({ request_id: req.request_id, error: 'success', data: null }) + '\n');
          }
        }
      });
    });
    activeServers.push(server);

    const client = new MpvIpcClient();
    activeClients.push(client);

    // Start listening slightly after connect() starts to test startup retry logic
    setTimeout(() => {
      server.listen(pipePath);
    }, 80);

    await client.connect(pipePath, { startupTimeoutMs: 3000, retryDelayMs: 30 });
    expect(client.isConnected()).toBe(true);

    const receivedEvents: string[] = [];
    client.onEvent((ev) => receivedEvents.push(ev.event));

    const [timeVal, errRes] = await Promise.allSettled([
      client.getProperty('time-pos'),
      client.getProperty('broken'),
    ]);

    expect(timeVal.status).toBe('fulfilled');
    if (timeVal.status === 'fulfilled') expect(timeVal.value).toBe(42.5);
    expect(errRes.status).toBe('rejected');

    // Push an async mpv event
    serverSocket!.write(JSON.stringify({ event: 'property-change', name: 'pause', data: false }) + '\n');
    await new Promise((r) => setTimeout(r, 30));
    expect(receivedEvents).toContain('property-change');
  });

  it('rejects in-flight commands when the pipe disconnects unexpectedly', async () => {
    const pipePath = createTempPipeName();
    const server = net.createServer((sock) => {
      sock.once('data', () => {
        sock.destroy();
      });
    });
    activeServers.push(server);
    await new Promise<void>((r) => server.listen(pipePath, r));

    const client = new MpvIpcClient();
    activeClients.push(client);
    await client.connect(pipePath);

    await expect(client.getProperty('duration')).rejects.toThrow(/closed/i);
  });
});

describe('Desktop security guards, launch arguments, settings, and file handles', () => {
  it('hardens mpv launch flags against user scripts, default bindings, and network lookups', () => {
    const pipePath = buildMpvPipePath('unit');
    const args = buildMpvLaunchArgs({
      pipePath,
      hwdec: 'auto-safe',
      hdrMode: 'tonemap',
    });

    expect(args).toContain('--no-config');
    expect(args).toContain('--no-ytdl');
    expect(args).toContain('--load-scripts=no');
    expect(args).toContain('--input-default-bindings=no');
    expect(args).toContain('--input-builtin-bindings=no');
    expect(args).toContain(`--input-ipc-server=${pipePath}`);
    expect(args).toContain('--tone-mapping=bt.2446a');
  });

  it('validates Electron IPC sender origins and payload bounds', () => {
    expect(isTrustedIpcOrigin('app://cinetogether/index.html', false)).toBe(true);
    expect(isTrustedIpcOrigin('http://localhost:5173/room/abc', true)).toBe(true);
    expect(isTrustedIpcOrigin('http://localhost:5173/room/abc', false)).toBe(false);
    expect(isTrustedIpcOrigin('https://evil.example.com/', true)).toBe(false);
    expect(isTrustedIpcOrigin('file:///C:/secret.html', true)).toBe(false);

    expect(assertOpaqueHandleId('nf-0123456789abcdef')).toBe('nf-0123456789abcdef');
    expect(() => assertOpaqueHandleId('../secret.mkv')).toThrow();
    expect(assertFiniteNonNegative(12.5, 'seek')).toBe(12.5);
    expect(() => assertFiniteNonNegative(-1, 'seek')).toThrow();
    expect(assertFiniteRange(1.03, 0.25, 4, 'rate')).toBe(1.03);
    expect(() => assertFiniteRange(99, 0.25, 4, 'rate')).toThrow();
  });

  it('registers files via opaque handle IDs and blocks disallowed extensions', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-handles-'));
    const mkvPath = path.join(tmpDir, 'sample.mkv');
    const exePath = path.join(tmpDir, 'malware.exe');
    const srtPath = path.join(tmpDir, 'english.srt');
    fs.writeFileSync(mkvPath, 'dummy');
    fs.writeFileSync(exePath, 'dummy');
    fs.writeFileSync(srtPath, '1\n00:00:00,000 --> 00:00:01,000\nHi\n');

    const registry = new FileHandleRegistry();
    const movie = registry.register(mkvPath, 'movie');
    expect(movie.handleId).toMatch(/^nf-[0-9a-f]{20}$/);
    expect(movie.fileName).toBe('sample.mkv');
    expect(registry.get(movie.handleId)?.filePath).toBe(path.resolve(mkvPath));

    const sub = registry.register(srtPath, 'subtitle');
    expect(sub.kind).toBe('subtitle');

    expect(() => registry.register(exePath, 'movie')).toThrow(/Unsupported media file extension/);
    expect(() => registry.register(tmpDir, 'movie')).toThrow(/not a regular file/);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('sanitizes and persists desktop settings JSON safely', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-settings-'));
    const settingsFile = path.join(tmpDir, 'settings.json');
    const store = new DesktopSettingsStore(settingsFile);

    const updated = store.updateSettings({
      serverUrl: 'https://cinetogether.onrender.com///',
      playbackEnginePreference: 'native_mpv',
      hwdec: 'yes',
      hdrMode: 'passthrough',
    });
    expect(updated.serverUrl).toBe('https://cinetogether.onrender.com');
    expect(updated.playbackEnginePreference).toBe('native_mpv');

    const reloaded = new DesktopSettingsStore(settingsFile);
    expect(reloaded.getSettings().serverUrl).toBe('https://cinetogether.onrender.com');
    expect(() => sanitizeServerUrl('javascript:alert(1)')).toThrow();

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('computes deterministic Stage 1 quick fingerprint matching browser IEEE-754 header + Stage 2 streaming hash with pause/resume', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-hash-'));
    const testFile = path.join(tmpDir, 'movie.bin');
    const payload = Buffer.from('CineTogether-Deterministic-Test-Payload-1234567890');
    fs.writeFileSync(testFile, payload);

    const quick = await computeNativeQuickFingerprint(testFile, 1024 * 1024);
    const header = Buffer.alloc(8);
    header.writeDoubleBE(payload.length, 0);
    const expectedQuick = crypto
      .createHash('sha256')
      .update(header)
      .update(payload)
      .digest('hex');
    expect(quick).toBe(expectedQuick);

    const fullHash = await new Promise<string>((resolve, reject) => {
      const job = new NativeFullHashJob(testFile, payload.length, {
        onProgress: () => undefined,
        onComplete: resolve,
        onCancelled: () => reject(new Error('unexpected cancel')),
        onError: (msg) => reject(new Error(msg)),
      });
      job.start();
    });
    const expectedFull = crypto.createHash('sha256').update(payload).digest('hex');
    expect(fullHash).toBe(expectedFull);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
