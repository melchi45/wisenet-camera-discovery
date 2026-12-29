// Saved device accounts -- docs/saved-accounts/ (ROADMAP F11). Extension only.
// chrome.storage.local has the encrypted text per device; the native host has
// the key and does the encryption. Nothing here logs an account.

import { NativeHttp } from './nativeHttp';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

export interface Account { username: string; password: string }
export interface AccountCipher {
  encryptAccount(mac: string, account: Account): Promise<string>;
  decryptAccount(mac: string, data: string): Promise<Account>;
}
interface Entry {
  data: string;
  /** The device refused it. Not used again: every attempt counts for a lock. */
  refused?: true;
}
type Entries = Record<string, Entry>;

const STORAGE_KEY = 'savedAccounts';

/** `AA:BB:CC:DD:EE:FF`, or '' when it can't tell a device from another one. */
export function accountKey(mac: unknown): string {
  const plain = String(mac ?? '').toUpperCase().replace(/[^0-9A-F]/g, '');
  return plain.length === 12 && !/^0+$/.test(plain) ? plain.match(/../g)!.join(':') : '';
}

export class SavedAccounts {
  private entries: Entries = {};
  /** Could not be decrypted in this session (another PC, lost key file). */
  private readonly unreadable = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  /** `area`: chrome.storage.local. */
  constructor(private readonly area: any, private readonly cipher: AccountCipher, private readonly onChange: () => void = () => {}) {}

  async load(): Promise<void> {
    this.accept((await this.area.get(STORAGE_KEY))[STORAGE_KEY]);
  }

  /** The stored entries changed, here or in another window. */
  accept(value: unknown): void {
    this.entries = value !== null && typeof value === 'object' ? { ...(value as Entries) } : {};
    this.onChange();
  }

  get count(): number {
    return Object.keys(this.entries).length;
  }

  /** Whether there is one to use for this device. */
  has(mac: unknown): boolean {
    const key = accountKey(mac);
    const entry = key === '' ? undefined : this.entries[key];
    return entry !== undefined && entry.refused !== true && !this.unreadable.has(key);
  }

  async get(mac: unknown): Promise<Account | null> {
    if (!this.has(mac)) return null;
    const key = accountKey(mac);
    try {
      return await this.cipher.decryptAccount(key, this.entries[key].data);
    } catch (error) {
      console.warn('saved account of', key, 'is not usable:', error instanceof Error ? error.message : '');
      this.unreadable.add(key);
      this.onChange();
      return null;
    }
  }

  /** False without a MAC address: an IP address can become another device's. */
  async save(mac: unknown, account: Account): Promise<boolean> {
    const key = accountKey(mac);
    if (key === '') return false;
    const data = await this.cipher.encryptAccount(key, account);
    await this.change((entries) => { entries[key] = { data }; });
    this.unreadable.delete(key);
    this.onChange();
    return true;
  }

  /** The device answered 401 or 490 to it. */
  refuse(mac: unknown): Promise<void> {
    const key = accountKey(mac);
    return this.change((entries) => { if (entries[key] !== undefined) entries[key].refused = true; });
  }

  /** `macs` null: all, also of devices that are not listed now. */
  forget(macs: unknown[] | null): Promise<void> {
    return this.change((entries) => {
      (macs === null ? Object.keys(entries) : macs.map(accountKey)).forEach((key) => { delete entries[key]; });
    });
  }

  /** One after another, on what is stored now: another window may have written. */
  private change(edit: (entries: Entries) => void): Promise<void> {
    const mine = this.queue.then(async () => {
      const stored = (await this.area.get(STORAGE_KEY))[STORAGE_KEY];
      const entries: Entries = JSON.parse(JSON.stringify(stored ?? {}));
      edit(entries);
      await this.area.set({ [STORAGE_KEY]: entries });
      this.accept(entries);
    });
    this.queue = mine.catch(() => {});
    return mine;
  }
}

/** One host process for several accounts, ended when it is not needed. */
class HostCipher implements AccountCipher {
  private http: NativeHttp | null = null;
  private waiting = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  encryptAccount(mac: string, account: Account): Promise<string> {
    return this.use((http) => http.encryptAccount(mac, account));
  }

  decryptAccount(mac: string, data: string): Promise<Account> {
    return this.use((http) => http.decryptAccount(mac, data));
  }

  private async use<T>(ask: (http: NativeHttp) => Promise<T>): Promise<T> {
    clearTimeout(this.timer);
    this.http ??= new NativeHttp();
    this.waiting += 1;
    try {
      return await ask(this.http);
    } finally {
      this.waiting -= 1;
      if (this.waiting === 0) {
        this.timer = setTimeout(() => {
          this.http?.close();
          this.http = null;
        }, 2000);
      }
    }
  }
}

const listeners: (() => void)[] = [];
const noStorage = { get: async () => ({}), set: async () => {} };

/** The page's own. On a web page it stays empty. */
export const savedAccounts = new SavedAccounts(
  typeof IS_EXTENSION !== 'undefined' && IS_EXTENSION && typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : noStorage,
  new HostCipher(),
  () => listeners.forEach((listener) => listener()),
);

const REMEMBER_KEY = 'wisenet-remember-account';
const rememberBoxes: HTMLInputElement[] = [];

/** FR-1: whether an account is saved after a login. Off until turned on. */
export function rememberAccount(): boolean {
  return localStorage.getItem(REMEMBER_KEY) === '1';
}

/** The same setting is in the connection card and the Check devices dialog. */
export function bindRememberCheckbox(box: HTMLInputElement): void {
  const show = (): void => rememberBoxes.forEach((one) => { one.checked = rememberAccount(); });
  if (rememberBoxes.length === 0) window.addEventListener('storage', show); // another window
  rememberBoxes.push(box);
  box.addEventListener('change', () => {
    localStorage.setItem(REMEMBER_KEY, box.checked ? '1' : '0');
    show();
  });
  show();
}

export function onSavedAccountsChanged(listener: () => void): void {
  listeners.push(listener);
}

export function setupSavedAccounts(): void {
  if (!IS_EXTENSION) return;
  savedAccounts.load().catch((error) => console.error('saved accounts:', error));
  chrome.storage.onChanged.addListener((changes: any, area: string) => {
    if (area === 'local' && STORAGE_KEY in changes) savedAccounts.accept(changes[STORAGE_KEY].newValue);
  });
}
