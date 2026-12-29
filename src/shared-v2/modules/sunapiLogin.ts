// The first SUNAPI request to a device (attributes.cgi), and which client sends
// it -- SRS FR-4.13. For Connect (device.ts) and each tile of the multi-camera
// view (multiViewDialog.ts).

import { NativeSunapiClient, type NativeSunapiDevice } from '../../common/scripts/nativeSunapiClient';

declare var IS_EXTENSION: boolean;
declare var SunapiError: any;

/** Where the caller keeps the native client that it has to close. */
export interface NativeClientSlot {
  get(): NativeSunapiClient | null;
  set(client: NativeSunapiClient | null): void;
}

/** What NativeSunapiClient reports when it has no answer of the device: no
 *  host installed, an address the host refuses, or a device out of reach. */
const NO_ANSWER = -1;
/** For HTTP as long as the player's own client waits; the host would take 15 s
 *  to give up on a device that is switched off. */
const HTTP_TIMEOUT_MS = 5000;

/** In the extension the native host also logs in to HTTP devices: the browser
 *  answers a Digest challenge with its own login window and holds the request
 *  until the player gives up after 5 s. Without an answer through the host, HTTP
 *  goes on in the browser; a refused login does not, as devices lock the account.
 *  `viaHost`: only through the host (HTTPS with an untrusted certificate). */
export async function loginToDevice(
  manager: SunapiManager, device: NativeSunapiDevice, viaHost: boolean, slot: NativeClientSlot,
): Promise<any> {
  if (!viaHost && (!IS_EXTENSION || device.protocol === 'https')) return manager.init(device as any);
  const client = new NativeSunapiClient(device);
  slot.set(client);
  manager.attach(client as any);
  if (viaHost) return client.initDevice(device);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new SunapiError({ errorCode: 408, place: 'sunapiLogin.ts', message: 'Request Timeout' })), HTTP_TIMEOUT_MS);
  });
  try {
    return await Promise.race([client.initDevice(device), tooLate]);
  } catch (error) {
    const noAnswer = (error as { errorCode?: unknown } | null)?.errorCode === NO_ANSWER;
    // Another client in the slot: this connection was ended in the meantime.
    if (!noAnswer || slot.get() !== client) throw error;
    client.close();
    slot.set(null);
    return manager.init(device as any);
  } finally {
    clearTimeout(timer);
  }
}
