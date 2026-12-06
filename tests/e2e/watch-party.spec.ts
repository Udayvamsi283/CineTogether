import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

let testMoviePath = '';

async function createPlayableTestMovie(browser: Browser, outPath: string): Promise<void> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');

  const base64Webm = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const c = canvas.getContext('2d')!;

    const videoStream = canvas.captureStream(15);
    const audioCtx = new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0.05;
    osc.frequency.value = 440;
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
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    let frame = 0;
    const drawInterval = window.setInterval(() => {
      c.fillStyle = frame % 2 === 0 ? '#1e1b4b' : '#312e81';
      c.fillRect(0, 0, 320, 180);
      c.fillStyle = '#e4e4e7';
      c.font = 'bold 24px sans-serif';
      c.fillText(`CineTogether Frame ${frame}`, 28, 96);
      frame += 1;
    }, 66);

    recorder.start(100);
    await new Promise((r) => window.setTimeout(r, 4200));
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

async function getVideoState(page: Page) {
  return page.evaluate(() => {
    const v = document.querySelector('video');
    if (!v) return null;
    return {
      paused: v.paused,
      currentTime: v.currentTime,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      volume: v.volume,
      videoWidth: v.videoWidth,
      videoHeight: v.videoHeight,
    };
  });
}

test.describe('CineTogether End-to-End Watch Party', () => {
  test.beforeAll(async ({ browser }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetogether-e2e-'));
    testMoviePath = path.join(tmpDir, 'test-movie.webm');
    await createPlayableTestMovie(browser, testMoviePath);
  });

  test.afterAll(() => {
    if (testMoviePath && fs.existsSync(testMoviePath)) {
      fs.rmSync(path.dirname(testMoviePath), { recursive: true, force: true });
    }
  });

  test('full two-user watch-party workflow: room, sync playback, bubbles, fullscreen, chat, reconnect, mode switch, leave', async ({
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
      // 1. Host creates a private room
      await hostPage.goto('/');
      await hostPage.getByLabel('Your Display Name').fill('HostAlex');
      await hostPage.getByLabel(/Theatre Name/i).fill('E2E Cinema');
      await hostPage.getByRole('button', { name: /Create Private Room/i }).click();

      await expect(hostPage.getByRole('heading', { name: 'E2E Cinema' })).toBeVisible();
      await hostPage.getByTestId('copy-invite-button').click();
      const inviteUrl = await hostPage.evaluate(() => navigator.clipboard.readText());
      expect(inviteUrl).toContain('?invite=');

      // 2. Guest joins via invitation URL
      await guestPage.goto(inviteUrl);
      await guestPage.getByLabel('Your Display Name').fill('GuestSam');
      await guestPage.getByRole('button', { name: /Join Room/i }).click();

      await expect(guestPage.getByRole('heading', { name: 'E2E Cinema' })).toBeVisible();
      await expect(hostPage.getByText('2/2')).toBeVisible();

      // 3. Both select the same local movie file
      await hostPage.getByTestId('local-movie-file-input').setInputFiles(testMoviePath);
      await guestPage.getByTestId('local-movie-file-input').setInputFiles(testMoviePath);

      // 4. Verify verification & readiness complete
      await expect(hostPage.getByText(/Quick Match|Fully Verified/i)).toBeVisible({
        timeout: 15000,
      });
      await expect(hostPage.getByTestId('start-movie-button')).toBeEnabled({ timeout: 15000 });

      // 5. Host starts the movie
      await hostPage.getByTestId('start-movie-button').click();

      await expect
        .poll(async () => {
          const h = await getVideoState(hostPage);
          const g = await getVideoState(guestPage);
          return Boolean(h && g && !h.paused && !g.paused && h.currentTime > 0.3 && g.currentTime > 0.3);
        }, { timeout: 10000 })
        .toBe(true);

      // Measure synchronization drift between host and guest
      const hPlay = await getVideoState(hostPage);
      const gPlay = await getVideoState(guestPage);
      expect(Math.abs((hPlay?.currentTime ?? 0) - (gPlay?.currentTime ?? 0))).toBeLessThan(0.6);

      // 6. Host pauses the movie -> both pause
      await hostPage.getByRole('button', { name: /Pause movie/i }).click();
      await expect
        .poll(async () => {
          const h = await getVideoState(hostPage);
          const g = await getVideoState(guestPage);
          return Boolean(h?.paused && g?.paused);
        })
        .toBe(true);

      // 7. Host seeks -> both seek to target position
      const hostSlider = hostPage.getByLabel('Seek movie position');
      const sliderBox = await hostSlider.boundingBox();
      expect(sliderBox).not.toBeNull();
      if (sliderBox) {
        // Click near the start (5% of slider) to seek backward toward ~0.05s
        await hostPage.mouse.click(
          sliderBox.x + sliderBox.width * 0.05,
          sliderBox.y + sliderBox.height / 2,
        );
      }
      await expect
        .poll(async () => {
          const h = await getVideoState(hostPage);
          const g = await getVideoState(guestPage);
          return Boolean(h && g && h.currentTime < 0.35 && g.currentTime < 0.35);
        }, { timeout: 8000 })
        .toBe(true);

      // 8. Guest adjusts personal volume -> host volume remains unaffected
      const hostVolBefore = (await getVideoState(hostPage))?.volume;
      const guestVolSlider = guestPage.getByRole('slider', {
        name: 'Personal movie volume',
        exact: true,
      });
      const volBox = await guestVolSlider.boundingBox();
      expect(volBox).not.toBeNull();
      if (volBox) {
        await guestPage.mouse.click(
          volBox.x + volBox.width * 0.3,
          volBox.y + volBox.height / 2,
        );
      }
      await expect
        .poll(async () => (await getVideoState(guestPage))?.volume ?? 1)
        .toBeLessThan(0.5);
      const hostVolAfter = (await getVideoState(hostPage))?.volume;
      expect(hostVolAfter).toBe(hostVolBefore);

      // 9. Webcam & microphone controls + draggable/resizable circular bubble + fullscreen
      await hostPage.getByRole('button', { name: /Turn camera on/i }).click();
      await hostPage.getByRole('button', { name: /Unmute microphone/i }).click();
      await guestPage.getByRole('button', { name: /Turn camera on/i }).click();

      const selfBubble = hostPage.getByTestId('webcam-bubble-self');
      await expect(selfBubble).toBeVisible();
      const beforeBox = await selfBubble.boundingBox();
      expect(beforeBox).not.toBeNull();

      // Drag bubble
      if (beforeBox) {
        await hostPage.mouse.move(
          beforeBox.x + beforeBox.width / 2,
          beforeBox.y + beforeBox.height / 2,
        );
        await hostPage.mouse.down();
        await hostPage.mouse.move(beforeBox.x - 100, beforeBox.y - 80, { steps: 6 });
        await hostPage.mouse.up();
        const afterBox = await selfBubble.boundingBox();
        expect(afterBox?.x).not.toBe(beforeBox.x);
      }

      // Enter fullscreen on theatre wrapper and ensure bubbles remain inside fullscreen DOM
      await hostPage.getByRole('button', { name: /Fullscreen theatre/i }).click();
      await expect(selfBubble).toBeVisible();
      await hostPage.keyboard.press('f');

      // 10. Chat message delivery
      await hostPage.getByRole('button', { name: /Toggle chat panel/i }).click();
      await hostPage.getByLabel('Chat message').fill('Looks super crisp in 4K!');
      await hostPage.getByRole('button', { name: /Send message/i }).click();

      await guestPage.getByRole('button', { name: /Toggle chat panel/i }).click();
      await expect(guestPage.getByText('Looks super crisp in 4K!')).toBeVisible();

      // 11. Guest refreshes browser -> session resumes automatically
      await guestPage.reload();
      await expect(guestPage.getByRole('heading', { name: 'E2E Cinema' })).toBeVisible({
        timeout: 10000,
      });

      // 12. Host switches viewing mode to Local File Stream without dropping webcam
      await hostPage.getByLabel('Viewing mode').selectOption('local_stream');
      await expect(
        hostPage.getByRole('heading', { name: /Local File Streaming/i }),
      ).toBeVisible();
      await expect(hostPage.getByRole('button', { name: /Turn camera off/i })).toBeVisible();

      // Host streams local file over WebRTC -> Guest receives live stream
      await hostPage.locator('input[type="file"]').first().setInputFiles(testMoviePath);
      await expect
        .poll(
          async () =>
            guestPage.evaluate(() => {
              const v = document.querySelector('video');
              return Boolean(v && v.srcObject instanceof MediaStream && v.videoWidth > 0);
            }),
          { timeout: 15000 },
        )
        .toBe(true);

      // 13. Host & Guest leave room cleanly
      await guestPage.getByRole('button', { name: /Leave room/i }).click();
      await expect(guestPage.getByRole('tab', { name: /Create Private Room/i })).toBeVisible();
      await hostPage.getByRole('button', { name: /Leave room/i }).click();
      await expect(hostPage.getByRole('tab', { name: /Create Private Room/i })).toBeVisible();
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
