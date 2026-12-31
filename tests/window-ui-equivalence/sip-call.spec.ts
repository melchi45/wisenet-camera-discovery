// FR-8.x SIP call support -- new page only (src/shared/ deliberately
// untouched, see CLAUDE.md's scope note). Exercises the full
// Call -> Ringing -> Refuse and Call -> Ringing -> (talk) -> Disconnect
// flows against tools/mock-sunapi-server's extended network.cgi/sipcall
// fixture. Call state shows Disconnect alone, no separate "Called" badge --
// corrected by the user live after seeing an earlier version rendered.

import { test, expect, Page } from '@playwright/test';
import { NEW_URL, MOCK_SUNAPI_PORT } from '../../playwright.config';

async function connectToSipDevice(
  browser: any,
  options: { sipSupport?: boolean; onRequest?: (url: string) => void } = {}
): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 2200 } });
  const page = await context.newPage();
  await page.route('https://img.icons8.com/**', (route: any) => route.abort());
  if (options.onRequest) {
    const onRequest = options.onRequest;
    page.on('request', (req: any) => onRequest(req.url()));
    page.on('websocket', (ws: any) => onRequest(ws.url()));
  }
  if (options.sipSupport === false) {
    // FR-8.15 / TC-62: a model whose attributes.cgi does NOT report
    // Network/Support/SIP -- same mock fixture, SIP flag flipped.
    await page.route('**/stw-cgi/attributes.cgi**', async (route: any) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, SIP: false } });
    });
  }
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
  // FR-4.12.3: the Audio controls (Talk, SIP Call) live on the Control
  // panel's Audio tab.
  await page.locator('#control_tab_audio_button').click();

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

  // FR-8.15 (SRS v2.78) / TC-62: SIP call state checking -- action=check
  // polling AND the WebSocket DataStream subscription -- only ever happens for
  // a model whose attributes.cgi reports Network/Support/SIP.
  test('non-SIP model: no sipcall action=check polling, no /ws/datastream, Talk icon kept', async ({ browser }) => {
    const urls: string[] = [];
    const page = await connectToSipDevice(browser, { sipSupport: false, onRequest: (u) => urls.push(u) });
    await expect.poll(() => urls.some((u) => u.includes('/stw-cgi/attributes.cgi')), { timeout: 15000 }).toBe(true);
    // Several 500ms poll periods after attributes.cgi resolved.
    await page.waitForTimeout(3000);
    expect(urls.filter((u) => /msubmenu=sipcall&action=check/.test(u))).toEqual([]);
    expect(urls.filter((u) => u.includes('/ws/datastream'))).toEqual([]);
    await expect(page.locator('#sip_call_field')).toBeHidden();
    await expect(page.locator('#talk_toggle')).toBeVisible();
  });

  // FR-8.15 / TC-63: on the nodejs page (IS_EXTENSION=false -- no native
  // host, so no Digest-capable WebSocket transport) a SIP-capable model keeps
  // FR-8.7's 0.5s action=check polling and never attempts /ws/datastream.
  test('SIP model without the native WebSocket transport (nodejs page): action=check polling continues, no /ws/datastream', async ({ browser }) => {
    const urls: string[] = [];
    const page = await connectToSipDevice(browser, { onRequest: (u) => urls.push(u) });
    await page.waitForSelector('#sip_call_field', { state: 'visible', timeout: 15000 });
    const before = urls.filter((u) => /msubmenu=sipcall&action=check/.test(u)).length;
    await page.waitForTimeout(2500);
    const after = urls.filter((u) => /msubmenu=sipcall&action=check/.test(u)).length;
    expect(after - before).toBeGreaterThanOrEqual(3);
    expect(urls.filter((u) => u.includes('/ws/datastream'))).toEqual([]);
  });

  // Issue #170: the device goes on reporting the result of its last test call.
  test('TC-137: an old test call result opens no popup; a new one does', async ({ browser }) => {
    const page = await connectToSipDevice(browser);
    let testCall = 'Failure';
    await page.route(/msubmenu=sipcall&action=check/, (route: any) => route.fulfill({ json: { CallState: 'Idle', TestCallState: testCall }, headers: { 'Access-Control-Allow-Origin': '*' } }));
    const polled = () => page.waitForResponse(/msubmenu=sipcall&action=check/);
    await page.waitForSelector('#sip_call_field', { state: 'visible', timeout: 15000 });
    for (let i = 0; i < 4; i++) await polled();
    await expect(page.locator('#myModal')).toBeHidden();
    testCall = 'Trying';
    await expect(page.locator('#sip_call_ringing')).toBeVisible();
    testCall = 'Failure';
    await expect(page.locator('#myModal')).toBeVisible();
    await expect(page.locator('#myModal')).toContainText('SIP test call failed');
  });
});
