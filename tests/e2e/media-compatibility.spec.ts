import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Browser } from '@playwright/test';

let tmpDir = '';
let validWebmNoExtPath = '';
let corruptMkvPath = '';

async function createPlayableWebm(browser: Browser, outPath: string): Promise<void> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');

  const base64Webm = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 270;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#0f172a';
    c.fillRect(0, 0, 480, 270);
    const videoStream = canvas.captureStream(15);

    const audioCtx = new AudioContext();
    await audioCtx.resume().catch(() => undefined);
    const osc = audioCtx.createOscillator();
    osc.frequency.value = 440;
    const gain = audioCtx.createGain();
    gain.gain.value = 0.04;
    const dest = audioCtx.createMediaStreamDestination();
    osc.connect(gain);
    gain.connect(dest);
    osc.start();

    const combined = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...dest.stream.getAudioTracks(),
    ]);

    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
      ? 'video/webm;codecs=vp8,opus'
      : 'video/webm';
    const recorder = new MediaRecorder(combined, { mimeType });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    let frame = 0;
    const draw = () => {
      c.fillStyle = '#0f172a';
      c.fillRect(0, 0, 480, 270);
      c.fillStyle = '#8b5cf6';
      c.fillRect((frame * 15) % 420, 120, 50, 30);
      frame += 1;
    };
    draw();
    const timer = window.setInterval(draw, 66);

    recorder.start(100);
    await new Promise((r) => window.setTimeout(r, 3500));
    window.clearInterval(timer);

    const blob: Blob = await new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      recorder.stop();
    });

    osc.stop();
    await audioCtx.close();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i += 1) {
      binary += String.fromCharCode(bytes[i]!);
    }
    return btoa(binary);
  });

  await ctx.close();
  fs.writeFileSync(outPath, Buffer.from(base64Webm, 'base64'));
}

function buildUnsupportedHevcMkv(): Buffer {
  const enc = new TextEncoder();
  const vint = (len: number) => Buffer.from([0x80 | len]);
  const el = (id: number[], payload: Buffer) => Buffer.concat([Buffer.from(id), vint(payload.length), payload]);

  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], Buffer.from(enc.encode('matroska'))));
  const hvcC = Buffer.alloc(20);
  hvcC[1] = 2; // Main 10
  hvcC[12] = 120;
  hvcC[16] = 1;
  hvcC[17] = 2; // 10-bit

  const track = el(
    [0xae],
    Buffer.concat([
      el([0x83], Buffer.from([1])),
      el([0x86], Buffer.from(enc.encode('V_MPEGH/ISO/HEVC'))),
      el([0x63, 0xa2], hvcC),
      el([0xe0], Buffer.concat([el([0xb0], Buffer.from([0x07, 0x80])), el([0xba], Buffer.from([0x04, 0x38]))])),
    ]),
  );
  const seg = el([0x18, 0x53, 0x80, 0x67], el([0x16, 0x54, 0xae, 0x6b], track));
  return Buffer.concat([ebml, seg, Buffer.from('corrupt-payload-bytes')]);
}

test.describe('CineTogether V1.4 Media Compatibility & Assistant Regression', () => {
  test.beforeAll(async ({ browser }) => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetogether-v14-'));
    // Renamed .mkv containing playable VP8+Opus WebM (tests header-over-extension handling)
    validWebmNoExtPath = path.join(tmpDir, 'valid-renamed-as.mkv');
    corruptMkvPath = path.join(tmpDir, 'unsupported-hevc-10bit.mkv');
    await createPlayableWebm(browser, validWebmNoExtPath);
    fs.writeFileSync(corruptMkvPath, buildUnsupportedHevcMkv());
  });

  test.afterAll(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('unsupported MKV displays consistent non-contradictory diagnostics, Retry, Native Test access, and clean Screen Share switch', async ({
    browser,
  }) => {
    const hostContext = await browser.newContext({
      permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
    });
    const hostPage = await hostContext.newPage();

    try {
      await hostPage.goto('/');
      await hostPage.getByLabel('Your Display Name').fill('MediaHost');
      await hostPage.getByRole('button', { name: /Create Private Room/i }).click();

      // Enable webcam first to confirm mode switching preserves it
      await hostPage.getByRole('button', { name: /Turn camera on/i }).click();
      await expect(hostPage.getByRole('button', { name: /Turn camera off/i })).toBeVisible();

      // Select unsupported HEVC 10-bit MKV
      await hostPage.getByTestId('local-movie-file-input').setInputFiles(corruptMkvPath);

      // Must NOT stay indefinitely in "Probing..." or display "Decodable locally"
      await expect(hostPage.getByTestId('compatibility-assistant')).toBeVisible({
        timeout: 15_000,
      });
      await expect(hostPage.getByText(/Playback Error/i)).toBeVisible();
      await expect(hostPage.getByText(/Unsupported by browser/i)).toBeVisible();
      await expect(hostPage.getByText(/Probing\.\.\./i)).toHaveCount(0);
      await expect(hostPage.getByText(/Decodable locally/i)).toHaveCount(0);
      await expect(hostPage.getByTestId('start-movie-button')).toBeDisabled();

      // Open Media Info and verify detected HEVC 10-bit details
      await hostPage.getByTestId('view-media-info-button').click();
      await expect(hostPage.getByTestId('compatibility-assistant')).toContainText('HEVC (H.265)');
      await expect(hostPage.getByTestId('compatibility-assistant')).toContainText('10-bit');

      // Retry probe executes cleanly
      await hostPage.getByTestId('retry-probe-button').click();
      await expect(hostPage.getByTestId('compatibility-assistant')).toBeVisible({
        timeout: 15_000,
      });

      // Native Playback Test remains accessible even when probing failed
      await hostPage.getByTestId('test-native-playback-button').click();
      await expect(hostPage.getByText(/Native Test \(Sync Off\)/i)).toBeVisible();
      await hostPage.getByRole('button', { name: /Exit Test/i }).click();

      // Replace with genuinely playable renamed .mkv (VP8+Opus WebM inside)
      await hostPage.getByTestId('local-movie-file-input').setInputFiles(validWebmNoExtPath);
      await expect(hostPage.getByText(/480×270/).first()).toBeVisible({ timeout: 15_000 });
      await expect(hostPage.getByText(/Decodable locally/i)).toBeVisible();
      await expect(hostPage.getByTestId('compatibility-assistant')).toHaveCount(0);

      // Switching from Mode A to Screen Sharing preserves active camera
      await hostPage.getByLabel('Viewing mode').selectOption('screen_share');
      await expect(hostPage.getByRole('heading', { name: /Screen & Tab Sharing/i })).toBeVisible();
      await expect(hostPage.getByRole('button', { name: /Turn camera off/i })).toBeVisible();
    } finally {
      await hostContext.close();
    }
  });
});
