// FR-8.x SIP call support -- new page only (src/shared/ deliberately
// untouched, see CLAUDE.md's scope note). Exercises the full
// Call -> Ringing -> Refuse and Call -> Ringing -> (talk) -> Disconnect
// flows against tools/mock-sunapi-server's extended network.cgi/sipcall
// fixture. Call state shows Disconnect alone, no separate "Called" badge --
// corrected by the user live after seeing an earlier version rendered.

import { test, expect, Page } from '@playwright/test';
import { NEW_URL, MOCK_SUNAPI_PORT } from '../../playwright.config';

async function connectToSipDevice(browser: any): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 2200 } });
  const page = await context.newPage();
  await page.route('https://img.icons8.com/**', (route: any) => route.abort());
  await page.goto(NEW_URL);
  await page.waitForTimeout(200);

  await page.locator('#init').click();
  await page.waitForSelector('#datatable tbody tr:nth-child(1)');
  await page.locator('#datatable tbody tr').first().click();
  await page.locator('#port').fill(String(MOCK_SUNAPI_PORT));
  await page.locator('#port').dispatchEvent('change');
  await page.locator('#username').fill('admin');
  await page.locator('#username').dispatchEvent('change');
  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  await page.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());

  // Stub talk() so this spec doesn't need a real RTSP/WebSocket connection --
  // same technique used earlier this session to verify #talk_toggle's own
  // wiring. Recorded on window for the assertions below.
  await page.evaluate(() => {
    (window as any).__talkCalls = [];
  });

  return page;
}

test.describe('SIP call support (new page only)', () => {
  test('Call -> Ringing -> Refuse hides the call UI back to Call', async ({ browser }) => {
    const page = await connectToSipDevice(browser);

    await page.waitForSelector('#sip_call_field', { state: 'visible', timeout: 15000 });
    await expect(page.locator('#talk_toggle')).toBeHidden();
    await expect(page.locator('#sip_call_start')).toBeVisible();

    await page.locator('#sip_call_start').click();
    await page.waitForSelector('#sip_call_ringing', { state: 'visible', timeout: 5000 });
    await expect(page.locator('#sip_call_refuse')).toBeVisible();
    await expect(page.locator('#sip_call_start')).toBeHidden();

    await page.locator('#sip_call_refuse').click();
    await page.waitForSelector('#sip_call_start', { state: 'visible', timeout: 5000 });
    await expect(page.locator('#sip_call_ringing')).toBeHidden();
    await expect(page.locator('#sip_call_refuse')).toBeHidden();
  });

  test('Call -> Ringing -> answer (talk) -> Call (Disconnect only) -> Disconnect reverts to Call', async ({ browser }) => {
    const page = await connectToSipDevice(browser);

    await page.waitForSelector('#sip_call_field', { state: 'visible', timeout: 15000 });

    await page.locator('#sip_call_start').click();
    await page.waitForSelector('#sip_call_ringing', { state: 'visible', timeout: 5000 });

    // Stub the selected player's talk() just before answering, so this
    // spec doesn't depend on a real RTSP/WebSocket session -- confirms
    // sipCall.ts's answerCall() actually calls it.
    await page.evaluate(() => {
      // state.getSelectedPlayer() isn't exposed on `window` -- it just
      // resolves document.getElementById(#player_list's current value), so
      // reproduce that lookup directly instead.
      const playerId = (document.getElementById('player_list') as HTMLSelectElement | null)?.value;
      const player = playerId ? (document.getElementById(playerId) as any) : null;
      if (player) {
        player.talk = (flag: boolean) => {
          (window as any).__talkCalls.push(flag);
        };
        Object.defineProperty(player, 'isplay', { value: true, configurable: true });
        // Real unmute()/the volume setter would throw (no actual streaming
        // session behind this stubbed element) -- stub them too so
        // maximizeAudioForCall() (sipCall.ts) can be observed instead of
        // just swallowed by its own try/catch.
        Object.defineProperty(player, 'ismute', { value: true, configurable: true });
        player.unmute = () => {
          (window as any).__unmuteCalled = true;
        };
        let volumeValue: number | undefined;
        Object.defineProperty(player, 'volume', {
          get: () => volumeValue,
          set: (v: number) => {
            volumeValue = v;
            (window as any).__volumeSet = v;
          },
          configurable: true
        });
      }
    });
    await page.locator('#sip_call_ringing').click();

    const talkCalls = await page.evaluate(() => (window as any).__talkCalls);
    expect(talkCalls).toEqual([true]);

    // mock-sunapi-server auto-advances CallState Ringing -> Call ~2s after
    // StartVMS. Call state shows Disconnect alone.
    await page.waitForSelector('#sip_call_disconnect', { state: 'visible', timeout: 5000 });
    await expect(page.locator('#sip_call_start')).toBeHidden();
    await expect(page.locator('#sip_call_ringing')).toBeHidden();
    await expect(page.locator('#sip_call_refuse')).toBeHidden();

    // Requested directly by the user: once CallState reaches 'Call', unmute
    // and raise Volume to max (5, RTSPOverWebSocket.ts's setAudioVolume()
    // upper bound).
    const audioState = await page.evaluate(() => ({
      unmuteCalled: (window as any).__unmuteCalled,
      volumeSet: (window as any).__volumeSet
    }));
    expect(audioState.unmuteCalled).toBe(true);
    expect(audioState.volumeSet).toBe(5);

    await page.locator('#sip_call_disconnect').click();
    await page.waitForSelector('#sip_call_start', { state: 'visible', timeout: 5000 });
    await expect(page.locator('#sip_call_disconnect')).toBeHidden();

    // Requested directly by the user: ending the call must also stop the
    // talk() RTSP session, not just the SIP signaling -- Disconnect's own
    // click handler calls talk(false) immediately (endCall() -> stopTalkIfActive()).
    const talkCallsAfterDisconnect = await page.evaluate(() => (window as any).__talkCalls);
    expect(talkCallsAfterDisconnect).toEqual([true, false]);
  });
});
