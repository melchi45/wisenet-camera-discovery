// Starts Chromium with the built extension and everything around it that is
// normally a device or an installer: the native host registered by its own
// install script, and a fake camera answering discovery on this PC.

import { BrowserContext, Page, Worker, chromium } from '@playwright/test';
import { execFileSync } from 'child_process';
import dgram from 'dgram';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.join(__dirname, '..', '..');
export const EXTENSION_DIR = path.join(ROOT, 'dist', 'chrome-extension');
const HOST_NAME = 'com.wisenet.ipinstaller';

/** Fixed by manifest.json's `key`; the web demo has the same id built in. */
export const EXTENSION_ID = 'ihcdpceodailngfjicepeliafblopphg';

const { UdpRequest } = require(path.join(ROOT, 'dist', 'nodejs', 'sunapi', 'request.js'));
const { UdpResponse } = require(path.join(ROOT, 'dist', 'nodejs', 'sunapi', 'response.js'));

/** A camera on this PC. It answers the host's broadcast to port 7701, as a
 *  real one does; a second address can be announced later. */
export class FakeCamera {
  private socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  requests = 0;
  ip = '192.168.77.10';
  /** Instead of the one made from the address. */
  mac = '';
  /** Set for a device that uses HTTPS. */
  httpsPort = 0;
  httpPort = 80;

  async start(): Promise<void> {
    this.socket.on('message', () => {
      this.requests++;
      this.announce();
    });
    await new Promise<void>((resolve) => this.socket.bind(7701, () => resolve()));
  }

  announce(): void {
    const packet = new UdpRequest({
      nMode: UdpResponse.NMODE.DEF_RES_SCAN_EXT,
      chIP: this.ip,
      chMAC: this.mac || '00:09:18:AA:BB:' + this.ip.split('.')[3].padStart(2, '0'),
      chDeviceName: 'XNV-TEST',
      nHttpMode: this.httpsPort ? 1 : 0,
      nHttpPort: this.httpPort,
      nHttpsPort: this.httpsPort,
    }).toBuffer();
    this.socket.send(packet, 7711, '127.0.0.1');
  }

  stop(): void {
    this.socket.close();
  }
}

/** A browser profile that lives for one test file. */
export class ExtensionBrowser {
  private home = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-ext-'));
  private profile = path.join(this.home, 'profile');
  context!: BrowserContext;
  worker!: Worker;

  /** install-host.sh writes under $HOME; with its own --user-data-dir
   *  Chromium looks in the profile instead, so the manifest is copied there. */
  installHost(): void {
    execFileSync('sh', [path.join(EXTENSION_DIR, 'native-host', 'install-host.sh'), EXTENSION_ID], {
      env: { ...process.env, HOME: this.home },
      stdio: 'pipe',
    });
    const target = path.join(this.profile, 'NativeMessagingHosts');
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(
      path.join(this.home, '.config', 'google-chrome', 'NativeMessagingHosts', `${HOST_NAME}.json`),
      path.join(target, `${HOST_NAME}.json`),
    );
  }

  async launch(): Promise<void> {
    this.context = await chromium.launchPersistentContext(this.profile, {
      // The full Chromium in its new headless mode: the default headless
      // shell has no extensions, and Chrome/Edge ignore --load-extension.
      channel: process.env.WISENET_TEST_CHANNEL || 'chromium',
      headless: true,
      locale: 'en-US',
      // The native host inherits it: its key file must not land in the real home.
      env: { ...process.env, XDG_DATA_HOME: this.dataHome } as Record<string, string>,
      args: [
        `--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`,
        '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', // WebGPU without a graphics card (TC-EXT-22)
      ],
    });
    this.worker = this.context.serviceWorkers()[0] ?? (await this.context.waitForEvent('serviceworker'));
  }

  async openWindow(): Promise<Page> {
    const page = await this.context.newPage();
    await page.goto(`chrome-extension://${EXTENSION_ID}/window.html`);
    return page;
  }

  get dataHome(): string {
    return path.join(this.home, 'data');
  }

  /** The native host's key for saved accounts (docs/saved-accounts/). */
  get accountKeyFile(): string {
    return path.join(this.dataHome, 'WisenetIPInstaller', 'account-key');
  }

  async close(): Promise<void> {
    await this.context?.close();
  }

  remove(): void {
    fs.rmSync(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
