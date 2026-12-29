'use strict';

// Encrypts a device's user name and password for the extension (ROADMAP F11,
// docs/saved-accounts/). The browser keeps the encrypted text, this computer
// keeps the key in a file of its own: neither is of use alone. The key never
// leaves this process, and only the native messaging commands reach it, not the
// local WebSocket server or the MCP server.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Before the encrypted text, so that a later format can be told apart. */
const VERSION = 'v1.';

export type Account = { username: string; password: string };

/** In the user's own folder, not beside the program: an update replaces that. */
function keyFile(): string {
  const home = os.homedir();
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
      : process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(base, 'WisenetIPInstaller', 'account-key');
}

function readKey(file: string): Buffer | null {
  let key: Buffer;
  try {
    key = fs.readFileSync(file);
  } catch (error: any) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  // Not replaced by a new one: that would end every saved account for good.
  if (key.length !== KEY_BYTES) throw new Error(`${file} is not a valid key file`);
  return key;
}

function readOrCreateKey(file: string): Buffer {
  const existing = readKey(file);
  if (existing !== null) return existing;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Written completely under another name first, and linked only if no other
  // host process was faster: each window can have a process of its own.
  const draft = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(draft, crypto.randomBytes(KEY_BYTES), { mode: 0o600, flag: 'wx' });
  try {
    fs.linkSync(draft, file);
  } catch (error: any) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    fs.unlinkSync(draft);
  }
  return readKey(file)!;
}

/** The MAC address the account belongs to. It is authenticated with the text,
 *  so one device's account can't be passed off as another's. */
function deviceOf(mac: unknown): Buffer {
  const plain = String(mac ?? '').toUpperCase().replace(/[^0-9A-F]/g, '');
  if (plain.length !== 12 || /^0+$/.test(plain)) throw new Error('a MAC address is needed');
  return Buffer.from(plain);
}

function encryptAccount(mac: unknown, { username, password }: Account, file = keyFile()): string {
  if (typeof username !== 'string' || typeof password !== 'string') throw new Error('a user name and a password are needed');
  const device = deviceOf(mac);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', readOrCreateKey(file), iv).setAAD(device);
  const text = Buffer.concat([cipher.update(JSON.stringify({ username, password }), 'utf8'), cipher.final()]);
  return VERSION + Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64');
}

function decryptAccount(mac: unknown, data: unknown, file = keyFile()): Account {
  if (typeof data !== 'string' || !data.startsWith(VERSION)) throw new Error('unknown format');
  const device = deviceOf(mac);
  const key = readKey(file);
  if (key === null) throw new Error('the key file is missing');
  const bytes = Buffer.from(data.slice(VERSION.length), 'base64');
  if (bytes.length < IV_BYTES + TAG_BYTES) throw new Error('unknown format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES }).setAAD(device);
  decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  let text: string;
  try {
    text = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('encrypted with another key or for another device');
  }
  const { username, password } = JSON.parse(text);
  return { username, password };
}

module.exports = { encryptAccount, decryptAccount, keyFile };
