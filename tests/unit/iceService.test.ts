import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../apps/server/src/config/env.js';
import { IceServerService, buildIceServers } from '../../apps/server/src/services/iceService.js';

describe('IceServerService & Metered Open Relay Integration', () => {
  it('fetches Metered Open Relay ICE credentials, caches responses, and coalesces concurrent calls', async () => {
    const cfg = loadConfig({
      NODE_ENV: 'test',
      TURN_PROVIDER: 'metered',
      METERED_APP_NAME: 'my-cinetogether-app',
      METERED_API_KEY: 'super-secret-metered-key',
      METERED_REGION: 'europe',
      METERED_CACHE_TTL_SECONDS: '300',
      STUN_URLS: 'stun:stun.l.google.com:19302',
    });

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          { urls: 'stun:stun.relay.metered.ca:80' },
          {
            urls: 'turn:global.relay.metered.ca:80',
            username: 'ephemeral-user-1',
            credential: 'ephemeral-pass-1',
          },
          {
            urls: 'turns:global.relay.metered.ca:443?transport=tcp',
            username: 'ephemeral-user-1',
            credential: 'ephemeral-pass-1',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const service = new IceServerService(cfg, fetchMock);

    // Concurrent calls should share one in-flight HTTP request
    const [resA, resB] = await Promise.all([
      service.getIceConfiguration('p-1'),
      service.getIceConfiguration('p-2'),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestedUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(requestedUrl).toContain(
      'https://my-cinetogether-app.metered.live/api/v1/turn/credentials',
    );
    expect(requestedUrl).toContain('apiKey=super-secret-metered-key');
    expect(requestedUrl).toContain('region=europe');

    expect(resA.turnConfigured).toBe(true);
    expect(resA.turnProvider).toBe('metered');
    expect(resA.iceWarning).toBeUndefined();
    expect(resA.iceServers.some((s) => String(s.urls).includes('turn:'))).toBe(true);
    expect(resA.iceServers.some((s) => String(s.urls).includes('stun.l.google.com'))).toBe(true);
    expect(resB.turnConfigured).toBe(true);

    // Subsequent call within TTL should hit cache without refetching
    const resC = await service.getIceConfiguration('p-3');
    expect(resC.turnConfigured).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to STUN-only with explicit warning when Metered API returns HTTP error or malformed data', async () => {
    const cfg = loadConfig({
      NODE_ENV: 'test',
      TURN_PROVIDER: 'metered',
      METERED_APP_NAME: 'my-cinetogether-app',
      METERED_API_KEY: 'secret-key-should-never-leak',
      STUN_URLS: 'stun:stun.l.google.com:19302',
    });

    const errorFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Unauthorized', { status: 401 }));
    const service = new IceServerService(cfg, errorFetch);

    const fallback = await service.getIceConfiguration('p-1');
    expect(fallback.turnConfigured).toBe(false);
    expect(fallback.turnProvider).toBe('metered');
    expect(fallback.iceServers).toEqual([{ urls: ['stun:stun.l.google.com:19302'] }]);
    expect(fallback.iceWarning).toBeTruthy();
    expect(fallback.iceWarning).not.toContain('secret-key-should-never-leak');
    expect(JSON.stringify(fallback)).not.toContain('secret-key-should-never-leak');
  });

  it('handles Metered fetch timeout / network failure gracefully with STUN-only fallback', async () => {
    const cfg = loadConfig({
      NODE_ENV: 'test',
      TURN_PROVIDER: 'auto',
      METERED_APP_NAME: 'my-cinetogether-app',
      METERED_API_KEY: 'secret-key-timeout',
      STUN_URLS: 'stun:stun.l.google.com:19302',
    });

    const rejectingFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error('network timeout contacting metered.live'));
    const service = new IceServerService(cfg, rejectingFetch);

    const result = await service.getIceConfiguration('p-1');
    expect(result.turnConfigured).toBe(false);
    expect(result.turnProvider).toBe('metered');
    expect(result.iceServers).toEqual([{ urls: ['stun:stun.l.google.com:19302'] }]);
    expect(result.iceWarning).toBeTruthy();
    expect(result.iceWarning).not.toContain('secret-key-timeout');
  });

  it('warns cleanly when TURN_PROVIDER=metered is set without Metered credentials', async () => {
    const cfg = loadConfig({
      NODE_ENV: 'test',
      TURN_PROVIDER: 'metered',
      METERED_APP_NAME: '',
      METERED_API_KEY: '',
      STUN_URLS: 'stun:stun.l.google.com:19302',
    });

    const service = new IceServerService(cfg);
    const result = await service.getIceConfiguration('p-1');
    expect(result.turnConfigured).toBe(false);
    expect(result.turnProvider).toBe('none');
    expect(result.iceWarning).toContain('METERED_APP_NAME');
  });

  it('preserves Coturn HMAC credentials and never uses METERED_API_KEY as Coturn secret', async () => {
    const cfg = loadConfig({
      NODE_ENV: 'test',
      TURN_PROVIDER: 'coturn',
      TURN_URLS: 'turn:turn.example.com:3478',
      TURN_SHARED_SECRET: 'coturn-hmac-secret',
      METERED_APP_NAME: 'ignored-when-coturn',
      METERED_API_KEY: 'metered-api-key',
      STUN_URLS: 'stun:stun.l.google.com:19302',
    });

    const fetchMock = vi.fn<typeof fetch>();
    const service = new IceServerService(cfg, fetchMock);
    const result = await service.getIceConfiguration('participant-42');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.turnProvider).toBe('coturn');
    expect(result.turnConfigured).toBe(true);

    const directCoturn = buildIceServers(cfg, 'participant-42');
    expect(directCoturn.some((s) => String(s.urls).includes('turn:turn.example.com:3478'))).toBe(
      true,
    );
    const turnEntry = result.iceServers.find((s) =>
      String(s.urls).includes('turn:turn.example.com:3478'),
    );
    expect(turnEntry?.username).toContain(':participant-42');
    expect(turnEntry?.credential).toBeTruthy();
  });
});
