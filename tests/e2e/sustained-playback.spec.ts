import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

let sustainedMoviePath = '';

async function createSustainedTestMovie(browser: Browser, outPath: string): Promise<void> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');

  const base64Webm = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const c = canvas.getContext('2d')!;

    const videoStream = canvas.captureStream(15);
    const audioCtx = new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0.04;
    osc.frequency.value = 330;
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

    const recorder = new MediaRecorder(combined, {
      mimeType,
      videoBitsPerSecond: 650_000,
    });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    let frame = 0;
    const drawInterval = window.setInterval(() => {
      c.fillStyle = '#0f172a';
      c.fillRect(0, 0, 640, 360);
      c.fillStyle = '#7c3aed';
      c.fillRect((frame * 12) % 580, 260, 60, 24);
      c.fillStyle = '#f8fafc';
      c.font = 'bold 30px sans-serif';
      c.fillText(`CineTogether Sustained Frame ${frame}`, 48, 170);
      frame += 1;
    }, 66);

    recorder.start(250);
    await new Promise((r) => window.setTimeout(r, 15_000));
    window.clearInterval(drawInterval);

    const blob: Blob = await new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      recorder.stop();
    });

    osc.stop();
    await audioCtx.close();

    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i += 1) {
      binary += String.fromCharCode(bytes[i]!);
    }
    return btoa(binary);
  });

  await ctx.close();
  fs.writeFileSync(outPath, Buffer.from(base64Webm, 'base64'));
}

async function readTelemetry(page: Page) {
  return page.evaluate(() => {
    const v = document.querySelector('video');
    if (!v) return null;
    const q =
      typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null;
    return {
      paused: v.paused,
      ended: v.ended,
      seeking: v.seeking,
      readyState: v.readyState,
      currentTime: v.currentTime,
      videoWidth: v.videoWidth,
      videoHeight: v.videoHeight,
      hasMediaStream: v.srcObject instanceof MediaStream,
      totalFrames: q?.totalVideoFrames ?? 0,
      droppedFrames: q?.droppedVideoFrames ?? 0,
    };
  });
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx]!;
}

test.describe('CineTogether V1.1 Sustained Playback & Streaming Regression', () => {
  test.setTimeout(90_000);

  test.beforeAll(async ({ browser }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetogether-sustained-'));
    sustainedMoviePath = path.join(tmpDir, 'sustained-test.webm');
    await createSustainedTestMovie(browser, sustainedMoviePath);
  });

  test.afterAll(() => {
    if (sustainedMoviePath && fs.existsSync(sustainedMoviePath)) {
      fs.rmSync(path.dirname(sustainedMoviePath), { recursive: true, force: true });
    }
  });

  test('sustained synchronized local playback runs uninterrupted with zero loops and exports diagnostics', async ({
    browser,
  }) => {
    const hostContext = await browser.newContext({
      permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
    });
    const guestContext = await browser.newContext({
      permissions: ['camera', 'microphone'],
    });

    const hostPage = await hostContext.newPage();
    const guestPage = await guestContext.newPage();

    try {
      await hostPage.goto('/');
      await hostPage.getByLabel('Your Display Name').fill('SustainedHost');
      await hostPage.getByRole('button', { name: /Create Private Room/i }).click();
      await hostPage.getByTestId('copy-invite-button').click();
      const inviteUrl = await hostPage.evaluate(() => navigator.clipboard.readText());

      await guestPage.goto(inviteUrl);
      await guestPage.getByLabel('Your Display Name').fill('SustainedGuest');
      await guestPage.getByRole('button', { name: /Join Room/i }).click();

      await hostPage.getByTestId('local-movie-file-input').setInputFiles(sustainedMoviePath);
      await guestPage.getByTestId('local-movie-file-input').setInputFiles(sustainedMoviePath);

      await expect(hostPage.getByTestId('start-movie-button')).toBeEnabled({ timeout: 15_000 });
      await hostPage.getByTestId('start-movie-button').click();

      await expect
        .poll(async () => {
          const h = await readTelemetry(hostPage);
          const g = await readTelemetry(guestPage);
          return Boolean(h && g && !h.paused && !g.paused && h.currentTime > 0.4 && g.currentTime > 0.4);
        })
        .toBe(true);

      // Measure uninterrupted steady playback over 10 seconds (20 samples @ 500ms)
      const startWall = performance.now();
      const startH = (await readTelemetry(hostPage))!.currentTime;
      const startG = (await readTelemetry(guestPage))!.currentTime;

      const driftSamplesMs: number[] = [];
      let unexpectedPauses = 0;

      for (let i = 0; i < 20; i += 1) {
        await hostPage.waitForTimeout(500);
        const [h, g] = await Promise.all([
          readTelemetry(hostPage),
          readTelemetry(guestPage),
        ]);
        if (!h || !g) continue;
        if (h.paused || g.paused) unexpectedPauses += 1;
        driftSamplesMs.push(Math.abs(h.currentTime - g.currentTime) * 1000);
      }

      const endWall = performance.now();
      const endH = (await readTelemetry(hostPage))!;
      const endG = (await readTelemetry(guestPage))!;
      const wallElapsedSec = (endWall - startWall) / 1000;
      const hostMediaAdvanceSec = endH.currentTime - startH;
      const guestMediaAdvanceSec = endG.currentTime - startG;

      const sortedDrifts = [...driftSamplesMs].sort((a, b) => a - b);
      const medianDriftMs = percentile(sortedDrifts, 0.5);
      const p95DriftMs = percentile(sortedDrifts, 0.95);

      // Verify genuine steady playback progression (not stalled/paused together)
      expect(unexpectedPauses).toBe(0);
      expect(hostMediaAdvanceSec).toBeGreaterThan(wallElapsedSec * 0.85);
      expect(guestMediaAdvanceSec).toBeGreaterThan(wallElapsedSec * 0.85);
      expect(medianDriftMs).toBeLessThan(350);
      expect(p95DriftMs).toBeLessThan(500);

      // Open Diagnostics Drawer on Guest & Export JSON report to inspect timeline event counts
      await guestPage.getByRole('button', { name: /Toggle connection diagnostics/i }).click();
      const downloadPromise = guestPage.waitForEvent('download');
      await guestPage.getByTestId('export-diagnostics-button').click();
      const download = await downloadPromise;
      const reportPath = await download.path();
      expect(reportPath).toBeTruthy();

      const report = JSON.parse(fs.readFileSync(reportPath!, 'utf8')) as {
        eventCounts: Record<string, number>;
        roomSummary: { pauseTogetherOnBuffering: boolean };
      };
      console.log('Sustained Playback Measurement:', {
        wallElapsedSec: Number(wallElapsedSec.toFixed(2)),
        hostMediaAdvanceSec: Number(hostMediaAdvanceSec.toFixed(2)),
        guestMediaAdvanceSec: Number(guestMediaAdvanceSec.toFixed(2)),
        medianDriftMs: Math.round(medianDriftMs),
        p95DriftMs: Math.round(p95DriftMs),
        hostDroppedFrames: endH.droppedFrames,
        guestDroppedFrames: endG.droppedFrames,
        guestEventCounts: report.eventCounts,
      });

      expect(report.roomSummary.pauseTogetherOnBuffering).toBe(false);
      expect(report.eventCounts.hard_seek ?? 0).toBe(0);
      expect(report.eventCounts.buffering_report ?? 0).toBe(0);
      expect(report.eventCounts.waiting ?? 0).toBeLessThanOrEqual(1);
      expect(report.eventCounts.source_change ?? 0).toBeLessThanOrEqual(1);

      // Verify Native Playback Test toggle
      await guestPage.getByLabel(/Native Playback Test/i).check();
      await expect(guestPage.getByText(/Native Test \(Sync Off\)/i)).toBeVisible();
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });

  test('Mode B local file streaming delivers continuously decoded remote video frames and preserves webcam', async ({
    browser,
  }) => {
    const hostContext = await browser.newContext({
      permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
    });
    const guestContext = await browser.newContext({
      permissions: ['camera', 'microphone'],
    });

    const hostPage = await hostContext.newPage();
    const guestPage = await guestContext.newPage();

    try {
      await hostPage.goto('/');
      await hostPage.getByLabel('Your Display Name').fill('StreamHost');
      await hostPage.getByRole('button', { name: /Create Private Room/i }).click();
      await hostPage.getByTestId('copy-invite-button').click();
      const inviteUrl = await hostPage.evaluate(() => navigator.clipboard.readText());

      await guestPage.goto(inviteUrl);
      await guestPage.getByLabel('Your Display Name').fill('StreamGuest');
      await guestPage.getByRole('button', { name: /Join Room/i }).click();

      // Enable webcam before mode switch to verify preservation
      await hostPage.getByRole('button', { name: /Turn camera on/i }).click();
      await expect(hostPage.getByRole('button', { name: /Turn camera off/i })).toBeVisible();

      await hostPage.getByLabel('Viewing mode').selectOption('local_stream');
      await expect(
        hostPage.getByRole('heading', { name: /Local File Streaming/i }),
      ).toBeVisible();

      await hostPage.locator('input[type="file"]').first().setInputFiles(sustainedMoviePath);

      // Wait for guest to receive live MediaStream with positive dimensions
      await expect
        .poll(
          async () => {
            const g = await readTelemetry(guestPage);
            return Boolean(g && g.hasMediaStream && g.videoWidth > 0 && g.videoHeight > 0);
          },
          { timeout: 15_000 },
        )
        .toBe(true);

      const t0 = (await readTelemetry(guestPage))!;
      await guestPage.waitForTimeout(2500);
      const t1 = (await readTelemetry(guestPage))!;

      console.log('Mode B Stream Reception Measurement:', {
        width: t1.videoWidth,
        height: t1.videoHeight,
        framesAtStart: t0.totalFrames,
        framesAfter2500ms: t1.totalFrames,
        frameDelta: t1.totalFrames - t0.totalFrames,
      });

      // Assert actual video frame progression (not static/frozen MediaStream)
      expect(t1.totalFrames).toBeGreaterThan(t0.totalFrames + 10);

      // Switch back to synchronized_local -> camera stays on
      await hostPage.getByLabel('Viewing mode').selectOption('synchronized_local');
      await expect(hostPage.getByRole('button', { name: /Turn camera off/i })).toBeVisible();
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
