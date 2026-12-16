// FR-6.14 fisheye dewarp -- new page only (src/shared/ untouched). The mock SUNAPI
// server is a non-fisheye camera; these tests flip it into an XNF-A8014R by
// routing attributes.cgi (FisheyeLens), deviceinfo (Model) and
// image.cgi?msubmenu=fisheyelens. The dewarp layouts live in the player's own
// right-click menu ("Dewarp" group, @melchi45/rtsp-over-websocket); the page only
// hands the player its lens (`fisheye` property). There is no real RTSP stream in
// this suite, so a synthetic fisheye frame is drawn straight into the player's
// own (still 2D-capable) <canvas> video surface, which the dewarp view samples.
// See docs/window-ui/TC.md TC-66..TC-69.

import { test, expect, Page } from '@playwright/test';
import { NEW_URL, MOCK_SUNAPI_PORT } from '../../playwright.config';

const MODES = ['single', 'panorama', 'double-panorama', 'quad', 'rotate', 'hemisphere', '1o3r', '1o8r', '4r'] as const;

async function connect(browser: any, options: { fisheye: boolean; model?: string }): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 1400 } });
  const page = await context.newPage();
  await page.route('https://img.icons8.com/**', (route: any) => route.abort());
  if (options.fisheye) {
    await page.route('**/stw-cgi/attributes.cgi**', async (route: any) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, FisheyeLens: true } });
    });
    await page.route('**/stw-cgi/system.cgi?msubmenu=deviceinfo**', async (route: any) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, Model: options.model ?? 'XNF-A8014R' } });
    });
    await page.route('**/stw-cgi/image.cgi?msubmenu=fisheyelens**', (route: any) =>
      route.fulfill({ status: 200, contentType: 'text/plain', headers: { 'Access-Control-Allow-Origin': '*' }, body: 'Channel.0.LensModel=AL1\r\nChannel.0.CameraPosition=Ceiling\r\nChannel.0.RPLNumber=E5VVT\r\n' })
    );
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
  return page;
}

/** Draws a synthetic fisheye picture (square frame, circle of radius `radiusRatio` x half, centered,
 *  a colored quadrant per side plus rings/spokes) into the player's own <canvas> video surface. */
async function injectFisheyeSource(page: Page, radiusRatio = 1): Promise<void> {
  const ok = await page.evaluate((ratio) => {
    const player = document.querySelector('rtsp-over-websocket')!;
    const c = player.querySelector('canvas:not(.fisheye-dewarp-view)') as HTMLCanvasElement | null;
    const g = c?.getContext('2d');
    if (!c || !g) return false;
    const S = 512;
    c.width = c.height = S;
    g.fillStyle = '#000';
    g.fillRect(0, 0, S, S);
    g.save();
    g.beginPath();
    g.arc(S / 2, S / 2, (S / 2) * ratio, 0, Math.PI * 2);
    g.clip();
    const colors = ['#d04040', '#40d040', '#4040d0', '#d0d040'];
    for (let q = 0; q < 4; q++) {
      g.fillStyle = colors[q];
      g.beginPath();
      g.moveTo(S / 2, S / 2);
      g.arc(S / 2, S / 2, S, (q * Math.PI) / 2, ((q + 1) * Math.PI) / 2);
      g.fill();
    }
    g.strokeStyle = '#fff';
    g.lineWidth = 3;
    for (let k = 1; k < 8; k++) {
      g.beginPath();
      g.arc(S / 2, S / 2, (S / 16) * k * ratio, 0, Math.PI * 2);
      g.stroke();
    }
    for (let a = 0; a < 12; a++) {
      g.beginPath();
      g.moveTo(S / 2, S / 2);
      g.lineTo(S / 2 + S * Math.cos((a * Math.PI) / 6), S / 2 + S * Math.sin((a * Math.PI) / 6));
      g.stroke();
    }
    g.restore();
    return true;
  }, radiusRatio);
  expect(ok, 'player canvas accepts a 2D context (no stream has claimed it)').toBe(true);
}

async function openDewarpMenu(page: Page): Promise<void> {
  const player = page.locator('rtsp-over-websocket');
  const box = (await player.boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + 40, { button: 'right' });
  const group = page.locator('rtsp-over-websocket .dewarp-group');
  await expect(group).toBeVisible();
  if (!(await group.evaluate((el) => el.classList.contains('expanded')))) {
    await group.locator('.submenu-trigger-header').click();
  }
}

async function pickMode(page: Page, mode: string): Promise<void> {
  await openDewarpMenu(page);
  await page.locator(`rtsp-over-websocket [data-dewarp-mode="${mode}"]`).click();
  await expect.poll(() => page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fisheyeDewarpMode)).toBe(mode);
}

/** Pixel summary of the dewarp overlay: fraction of non-background pixels and a coarse signature. */
async function overlayStats(page: Page): Promise<{ filled: number; signature: string }> {
  await page.waitForTimeout(300); // a few rAF frames
  return page.evaluate(() => {
    const view = document.querySelector('rtsp-over-websocket .fisheye-dewarp-view') as HTMLCanvasElement;
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 48;
    const g = c.getContext('2d')!;
    g.drawImage(view, 0, 0, 64, 48);
    const d = g.getImageData(0, 0, 64, 48).data;
    let filled = 0;
    const cells: number[] = [];
    for (let i = 0; i < d.length; i += 4) {
      const bg = Math.abs(d[i] - 18) < 6 && Math.abs(d[i + 1] - 18) < 6 && Math.abs(d[i + 2] - 20) < 6;
      if (!bg) filled++;
      cells.push((d[i] >> 6) * 16 + (d[i + 1] >> 6) * 4 + (d[i + 2] >> 6));
    }
    return { filled: filled / (64 * 48), signature: cells.join(',') };
  });
}

test.describe('Fisheye dewarp (new page only)', () => {
  test('TC-66 non-fisheye camera: no lens info, no Dewarp group in the player menu', async ({ browser }) => {
    const page = await connect(browser, { fisheye: false });
    await page.waitForFunction(() => (document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement).checked);
    await page.waitForTimeout(2500);
    await expect(page.locator('#fisheye_control')).toBeHidden();
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fisheye)).toBeNull();
    const box = (await page.locator('rtsp-over-websocket').boundingBox())!;
    await page.mouse.click(box.x + 40, box.y + 40, { button: 'right' });
    await expect(page.locator('rtsp-over-websocket #contextmenu')).toBeVisible();
    await expect(page.locator('rtsp-over-websocket .dewarp-group')).toBeHidden();
  });

  test('TC-67 fisheye camera: the verified XNF-A8014R lens and mount go to the player', async ({ browser }) => {
    const page = await connect(browser, { fisheye: true });
    await expect(page.locator('#fisheye_control')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#fisheye_lens_info')).toHaveText('XNF-A8014R · 185° stereographic · ceiling (LensModel AL1)', { timeout: 15000 });
    await expect(page.locator('#fisheye_status')).toHaveText('Right-click the video → Dewarp');
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fisheye)).toEqual({
      fov: 185,
      projection: 'stereographic',
      mount: 'ceiling',
      circle: { cx: 0.5, cy: 0.5, r: 1 },
    });

    // unknown fisheye model -> default lens, flagged unverified
    const other = await connect(browser, { fisheye: true, model: 'XNF-0000' });
    await expect(other.locator('#fisheye_lens_info')).toHaveText(/XNF-0000 · unverified lens, using default 170° equidistant · ceiling/, { timeout: 15000 });
    await expect.poll(() => other.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fisheye?.fov)).toBe(170);
  });

  test('TC-68 every Dewarp layout from the context menu draws over the player; Original and SUNAPI Off remove it', async ({ browser }, testInfo) => {
    const page = await connect(browser, { fisheye: true });
    await expect(page.locator('#fisheye_lens_info')).toHaveText(/185° stereographic/, { timeout: 15000 });
    await injectFisheyeSource(page);

    const signatures = new Map<string, string>();
    for (const mode of MODES) {
      await pickMode(page, mode);
      const view = page.locator('rtsp-over-websocket .fisheye-dewarp-view');
      await expect(view).toHaveCount(1);
      const vb = (await view.boundingBox())!;
      const pb = (await page.locator('rtsp-over-websocket').boundingBox())!;
      expect(Math.abs(vb.width - pb.width)).toBeLessThan(2);
      expect(Math.abs(vb.height - pb.height)).toBeLessThan(2);
      await expect(page.locator(`rtsp-over-websocket [data-dewarp-mode="${mode}"]`)).toHaveClass(/active/);
      const stats = await overlayStats(page);
      expect(stats.filled, `${mode} draws the picture`).toBeGreaterThan(0.2);
      signatures.set(mode, stats.signature);
      await view.screenshot({ path: testInfo.outputPath(`dewarp-${mode}.png`) });
    }
    expect(new Set(signatures.values()).size, 'each layout looks different').toBe(MODES.length);

    // Interaction: dragging a Quad view turns it; double-click resets the layout.
    await pickMode(page, 'quad');
    const view = page.locator('rtsp-over-websocket .fisheye-dewarp-view');
    const vb = (await view.boundingBox())!;
    const before = await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fisheyeDewarpView.getState());
    // Bottom-left view (index 2): the player's statistics panel (z-index 1000, above the dewarp view on
    // purpose) covers the right half of this small test player.
    const [px, py] = [vb.x + vb.width * 0.2, vb.y + vb.height * 0.75];
    expect(await page.evaluate(([x, y]) => (document.elementFromPoint(x, y) as HTMLElement).className, [px, py])).toBe('fisheye-dewarp-view');
    await page.mouse.move(px, py);
    await page.mouse.down();
    await page.mouse.move(px + 120, py + 30, { steps: 6 });
    await page.mouse.up();
    const after = await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fisheyeDewarpView.getState());
    expect(after.selected).toBe(2);
    expect(after.views[2].pan).not.toBeCloseTo(before.views[2].pan, 1);
    expect(after.views[2].tilt).not.toBeCloseTo(before.views[2].tilt, 1);
    expect(after.views[0]).toEqual(before.views[0]);
    await view.dblclick({ position: { x: vb.width * 0.25, y: vb.height * 0.25 } });
    const reset = await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fisheyeDewarpView.getState());
    expect(reset.views).toEqual(before.views);

    await pickMode(page, 'off');
    await expect(view).toHaveCount(0);

    await pickMode(page, 'panorama');
    await expect(view).toHaveCount(1);
    // FR-4.12.3: the SUNAPI switch lives on the Control panel's Advanced tab.
    await page.locator('#control_tab_advanced_button').click();
    await page.locator('#sunapi_toggle').getByText('Off', { exact: true }).click();
    await expect(view).toHaveCount(0);
    await expect(page.locator('#fisheye_control')).toBeHidden();
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fisheye)).toBeNull();
  });

  test('TC-70 a WebGL renderer canvas without preserveDrawingBuffer is read on its frame signal, never blank', async ({ browser }) => {
    const page = await connect(browser, { fisheye: true });
    await expect(page.locator('#fisheye_lens_info')).toHaveText(/185° stereographic/, { timeout: 15000 });
    // Stand-in for the player's YUVWebGLCanvas: a WebGL context with the default preserveDrawingBuffer:false,
    // redrawn at ~30fps outside requestAnimationFrame, signalling each frame like CanvasRenderer does.
    const ok = await page.evaluate(() => {
      const c = document.querySelector('rtsp-over-websocket canvas:not(.fisheye-dewarp-view)') as HTMLCanvasElement | null;
      const gl = c?.getContext('webgl', { preserveDrawingBuffer: false });
      if (!c || !gl) return false;
      c.width = c.height = 256;
      (window as any).__fakeRenderer = setInterval(() => {
        gl.clearColor(0.9, 0.5, 0.1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        c.dispatchEvent(new Event('rtspframedrawn'));
      }, 33);
      return true;
    });
    expect(ok).toBe(true);
    await pickMode(page, 'single');
    await page.waitForTimeout(300);
    const samples = await page.evaluate(async () => {
      const view = document.querySelector('rtsp-over-websocket .fisheye-dewarp-view') as HTMLCanvasElement;
      const probe = document.createElement('canvas');
      probe.width = probe.height = 1;
      const g = probe.getContext('2d', { willReadFrequently: true })!;
      const out: number[][] = [];
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        g.drawImage(view, view.width / 2, view.height / 2, 1, 1, 0, 0, 1, 1);
        out.push(Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3)));
      }
      return out;
    });
    const blank = samples.filter(([r, gg, b]) => !(r > 200 && gg > 100 && gg < 160 && b < 50));
    expect(blank, 'every sampled frame shows the source colour').toEqual([]);
  });

  test('TC-69 image circle check warns when the picture does not fill the frame', async ({ browser }) => {
    const page = await connect(browser, { fisheye: true });
    await expect(page.locator('#fisheye_lens_info')).toHaveText(/185° stereographic/, { timeout: 15000 });
    await injectFisheyeSource(page, 0.7);
    await pickMode(page, 'single');
    await expect(page.locator('#fisheye_status')).toHaveText(/Image circle check: .*radius is 70% of half the frame/, { timeout: 10000 });
  });
});
