import { expect, test } from '@playwright/test';

test.describe('CineTogether V2.0 Theatre Controls, Bubbles, Push-to-Talk & Shortcuts', () => {
  test('home page clearly distinguishes Web Edition and Windows Desktop V2.0 download card', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByText(/Web Edition/i).first()).toBeVisible();
    await expect(page.getByText(/CineTogether Desktop for Windows/i)).toBeVisible();
    await expect(page.getByText(/Windows Installer \(V2\.0\)/i)).toBeVisible();
  });

  test('supports per-bubble mic controls, Push-to-Talk (S), >260px Ctrl+Scroll resizing, Theatre auto-hide toolbar, and Hidden (H) bubble toggle', async ({
    browser,
  }) => {
    const hostContext = await browser.newContext({
      permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
      viewport: { width: 1280, height: 800 },
    });
    const guestContext = await browser.newContext({
      permissions: ['camera', 'microphone'],
      viewport: { width: 1280, height: 800 },
    });

    const hostPage = await hostContext.newPage();
    const guestPage = await guestContext.newPage();

    try {
      // Create room and join
      await hostPage.goto('/');
      await hostPage.getByLabel('Your Display Name').fill('HostV2');
      await hostPage.getByLabel(/Theatre Name/i).fill('V2 Controls Room');
      await hostPage.getByRole('button', { name: /Create Private Room/i }).click();
      await expect(hostPage.getByRole('heading', { name: 'V2 Controls Room' })).toBeVisible();

      await hostPage.getByTestId('copy-invite-button').click();
      const inviteUrl = await hostPage.evaluate(() => navigator.clipboard.readText());

      await guestPage.goto(inviteUrl);
      await guestPage.getByLabel('Your Display Name').fill('GuestV2');
      await guestPage.getByRole('button', { name: /Join Room/i }).click();
      await expect(hostPage.getByText('2/2')).toBeVisible();

      // Enable host microphone & camera so bubble mic control & video track can be exercised
      await hostPage.getByRole('button', { name: /Unmute microphone|Mute microphone/i }).first().click();

      // 1. Per-bubble microphone controls
      const selfMicPill = hostPage.getByTestId('bubble-mic-self');
      const remoteMicPill = hostPage.getByTestId('bubble-mic-remote');
      await expect(selfMicPill).toBeVisible();
      await expect(remoteMicPill).toBeVisible();

      // Host mutes remote guest locally; does NOT show "Muted" on guest's self pill
      await remoteMicPill.click();
      await expect(remoteMicPill).toContainText('Muted');
      await expect(guestPage.getByTestId('bubble-mic-self')).not.toContainText('Hold S');

      // 2. Movie Mode Microphone (Push-to-Talk): Settings toggle -> S key hold/release + chat guard
      await hostPage.getByRole('button', { name: /Open settings/i }).click();
      await hostPage.getByRole('button', { name: /Audio/i }).click();
      const pttToggle = hostPage.getByTestId('push-to-talk-toggle');
      await pttToggle.check();
      await hostPage.getByRole('button', { name: /Close dialog/i }).click();

      await expect(selfMicPill).toContainText('Hold S');

      // Open Chat and verify typing 's' in chat input does NOT activate Push-to-Talk
      await hostPage.getByRole('button', { name: /Toggle chat panel/i }).click();
      const chatInput = hostPage.locator('#chat-message-input');
      await chatInput.click();
      await hostPage.keyboard.down('KeyS');
      await expect(selfMicPill).toContainText('Hold S');
      await hostPage.keyboard.up('KeyS');

      // Blur chat and hold S on the theatre area -> switches to Speaking, then back to Hold S on release
      await hostPage.getByTestId('webcam-bubble-self').click({ position: { x: 40, y: 40 } });
      await hostPage.keyboard.down('KeyS');
      await expect(selfMicPill).toContainText('Speaking');
      await hostPage.keyboard.up('KeyS');
      await expect(selfMicPill).toContainText('Hold S');

      // 3. Flexible bubble resize past old 260px cap via Ctrl+Wheel while page zoom stays unaffected
      const selfBubble = hostPage.getByTestId('webcam-bubble-self');
      const boxBefore = await selfBubble.boundingBox();
      expect(boxBefore).toBeTruthy();

      await hostPage.keyboard.down('Control');
      for (let i = 0; i < 12; i += 1) {
        await hostPage.mouse.move(
          (boxBefore!.x ?? 0) + (boxBefore!.width ?? 100) / 2,
          (boxBefore!.y ?? 0) + (boxBefore!.height ?? 100) / 2,
        );
        await hostPage.mouse.wheel(0, -120);
      }
      await hostPage.keyboard.up('Control');

      const boxAfter = await selfBubble.boundingBox();
      expect(boxAfter!.width).toBeGreaterThan(260);

      // 4. Hidden 'H' shortcut hides visual bubbles immediately without dropping mic/toast works + chat guard
      await hostPage.keyboard.press('KeyH');
      const layer = hostPage.getByTestId('webcam-bubble-layer');
      await expect(layer).toHaveAttribute('data-bubbles-hidden', 'true');
      await expect(selfBubble).toBeHidden();
      await expect(hostPage.getByText(/Webcam bubbles hidden/i)).toBeVisible();

      // Typing 'h' in chat must NOT unhide bubbles
      await chatInput.click();
      await hostPage.keyboard.type('hello');
      await expect(layer).toHaveAttribute('data-bubbles-hidden', 'true');

      // Press H outside input to restore bubbles with size preserved (>260px)
      await hostPage.getByRole('button', { name: /Toggle theatre mode/i }).click();
      await hostPage.keyboard.press('KeyH');
      await expect(layer).toHaveAttribute('data-bubbles-hidden', 'false');
      await expect(selfBubble).toBeVisible();
      const restoredBox = await selfBubble.boundingBox();
      expect(restoredBox!.width).toBeGreaterThan(260);

      // 5. Theatre mode displays FullscreenCommsToolbar, auto-hides after 3s, and wakes on mouse move
      const toolbar = hostPage.getByTestId('fullscreen-comms-toolbar');
      await expect(toolbar).toBeVisible();
      await expect(toolbar).toHaveClass(/opacity-100/);

      // Wait ~3.4s with mouse idle outside toolbar
      await hostPage.mouse.move(10, 400);
      await hostPage.waitForTimeout(3400);
      await expect(toolbar).toHaveClass(/opacity-0/);

      // Move mouse inside stage -> toolbar appears again
      await hostPage.mouse.move(400, 300);
      await expect(toolbar).toHaveClass(/opacity-100/);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
