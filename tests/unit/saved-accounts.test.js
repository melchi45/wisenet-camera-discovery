'use strict';

// docs/saved-accounts/: the native host's encryption (accountVault.ts), its
// commands, and the page's rules (savedAccounts.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..', '..');
const HOST_DIR = path.join(ROOT, 'build', 'node', 'chrome-extension', 'native-host');
const { encryptAccount, decryptAccount } = require(path.join(HOST_DIR, 'accountVault.js'));

const MAC = '00:09:18:AA:BB:CC';
const ACCOUNT = { username: 'admin', password: 'pässwörd-1!' };

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-vault-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('vault: there and back, with a key file that only the user can read', (t) => {
  const file = path.join(folder(t), 'a', 'account-key');
  const data = encryptAccount(MAC, ACCOUNT, file);
  assert.doesNotMatch(data + Buffer.from(data.slice(3), 'base64').toString('latin1'), /admin|word-1/);
  assert.deepStrictEqual(decryptAccount('00-09-18-aa-bb-cc', data, file), ACCOUNT);
  assert.notStrictEqual(encryptAccount(MAC, ACCOUNT, file), data); // never the same text twice
  assert.strictEqual(fs.readFileSync(file).length, 32);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['account-key']);
  if (process.platform !== 'win32') {
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }
});

test('vault: another device, another key, changed text and other formats are refused', (t) => {
  const dir = folder(t);
  const file = path.join(dir, 'one');
  const data = encryptAccount(MAC, ACCOUNT, file);
  assert.throws(() => decryptAccount('00:09:18:AA:BB:CD', data, file), /another key or for another device/);
  encryptAccount(MAC, ACCOUNT, path.join(dir, 'two'));
  assert.throws(() => decryptAccount(MAC, data, path.join(dir, 'two')), /another key/);
  const bytes = Buffer.from(data.slice(3), 'base64');
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => decryptAccount(MAC, 'v1.' + bytes.toString('base64'), file), /another key/);
  for (const other of ['', 'v2.abcd', 'v1.', 'v1.AAAA', null]) assert.throws(() => decryptAccount(MAC, other, file), /unknown format/);
  for (const mac of ['', '00:00:00:00:00:00', '192.168.1.1', undefined]) assert.throws(() => encryptAccount(mac, ACCOUNT, file), /MAC/);
  assert.throws(() => decryptAccount(MAC, data, path.join(dir, 'none')), /key file is missing/);
  assert.ok(!fs.existsSync(path.join(dir, 'none'))); // reading makes no key
});

test('vault: a damaged key file is reported, not replaced', (t) => {
  const file = path.join(folder(t), 'account-key');
  fs.writeFileSync(file, 'short');
  assert.throws(() => encryptAccount(MAC, ACCOUNT, file), /not a valid key file/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'short');
});

function ask(env, messages) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(HOST_DIR, 'wisenet-udp-host.js')], { env: { ...process.env, ...env } });
    let output = Buffer.alloc(0);
    let errors = '';
    const answers = [];
    child.on('error', reject);
    child.stderr.on('data', (chunk) => { errors += chunk; });
    child.stdout.on('data', (chunk) => {
      output = Buffer.concat([output, chunk]);
      while (output.length >= 4 && output.length >= 4 + output.readUInt32LE(0)) {
        const end = 4 + output.readUInt32LE(0);
        answers.push(JSON.parse(output.subarray(4, end).toString('utf8')));
        output = output.subarray(end);
      }
      if (answers.length === messages.length) child.stdin.end();
    });
    child.on('exit', () => resolve({ answers, errors }));
    for (const message of messages) {
      const body = Buffer.from(JSON.stringify(message));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      child.stdin.write(Buffer.concat([header, body]));
    }
  });
}

test('host: the commands, one key for processes that start together, and nothing in the log', async (t) => {
  const dir = folder(t);
  const env = { XDG_DATA_HOME: dir, LOCALAPPDATA: dir, HOME: dir, USERPROFILE: dir };
  const encrypt = { command: 'accountEncrypt', requestId: 'e', mac: MAC, ...ACCOUNT };
  const all = await Promise.all(Array.from({ length: 4 }, () => ask(env, [encrypt])));
  const texts = all.map(({ answers }) => answers[0].data);
  const { answers, errors } = await ask(env, [
    ...texts.map((data, i) => ({ command: 'accountDecrypt', requestId: `d${i}`, mac: MAC, data })),
    { command: 'accountDecrypt', requestId: 'x', mac: '00:09:18:AA:BB:CD', data: texts[0] },
  ]);
  for (let i = 0; i < 4; i++) assert.deepStrictEqual(answers[i], { type: 'accountDecrypted', requestId: `d${i}`, ...ACCOUNT });
  assert.strictEqual(answers[4].type, 'accountError');
  assert.doesNotMatch(errors + all.map((one) => one.errors).join(), /word-1/);
});

// The page's rules, with the real vault's part played by a simple stand-in.
const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src', 'shared-v2', 'modules', 'savedAccounts.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020', platform: 'neutral',
});
const mod = { exports: {} };
new Function('module', 'exports', 'IS_EXTENSION', outputFiles[0].text)(mod, mod.exports, false);
const { SavedAccounts, accountKey, savedAccounts } = mod.exports;

function setup() {
  const stored = {};
  const asked = [];
  const area = { get: async (key) => ({ [key]: stored[key] }), set: async (items) => { Object.assign(stored, JSON.parse(JSON.stringify(items))); } };
  const cipher = {
    encryptAccount: async (mac, account) => `${mac}|${JSON.stringify(account)}`,
    decryptAccount: async (mac, data) => {
      asked.push(mac);
      if (!data.startsWith(mac)) throw new Error('another device');
      return JSON.parse(data.slice(mac.length + 1));
    },
  };
  return { stored, asked, area, accounts: new SavedAccounts(area, cipher) };
}

test('page: saved by MAC address, and not without one', async () => {
  const { accounts, stored } = setup();
  assert.strictEqual(await accounts.save('00-09-18-aa-bb-cc', ACCOUNT), true);
  assert.deepStrictEqual(Object.keys(stored.savedAccounts), [MAC]);
  assert.deepStrictEqual(await accounts.get(MAC), ACCOUNT);
  for (const mac of ['', '00:00:00:00:00:00', undefined, 'x']) {
    assert.strictEqual(accountKey(mac), '');
    assert.strictEqual(await accounts.save(mac, ACCOUNT), false);
    assert.strictEqual(await accounts.get(mac), null);
  }
  assert.strictEqual(accounts.count, 1);
});

test('page: a refused account is not read again until a new one is saved', async () => {
  const { accounts, asked } = setup();
  await accounts.save(MAC, ACCOUNT);
  await accounts.refuse(MAC);
  assert.strictEqual(accounts.has(MAC), false);
  assert.strictEqual(await accounts.get(MAC), null);
  assert.deepStrictEqual(asked, []);
  assert.strictEqual(accounts.count, 1);
  await accounts.save(MAC, { ...ACCOUNT, password: 'new' });
  assert.strictEqual((await accounts.get(MAC)).password, 'new');
  await accounts.refuse('00:09:18:00:00:01'); // none saved: nothing to mark
  assert.strictEqual(accounts.count, 1);
});

test('page: one that can not be decrypted counts as none, once', async () => {
  const { accounts, asked } = setup();
  accounts.accept({ [MAC]: { data: 'from another computer' } });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.strictEqual(await accounts.get(MAC), null);
    assert.strictEqual(await accounts.get(MAC), null);
  } finally { console.warn = warn; }
  assert.strictEqual(asked.length, 1);
});

test('page: forgetting some or all, and two windows writing at once', async () => {
  const { accounts, area, stored } = setup();
  const other = new SavedAccounts(area, { encryptAccount: async () => 'x', decryptAccount: async () => ACCOUNT });
  await Promise.all([1, 2, 3].map((n) => accounts.save(`00:09:18:00:00:0${n}`, ACCOUNT)));
  await other.save('00:09:18:00:00:09', ACCOUNT); // this one has not loaded the others
  assert.strictEqual(Object.keys(stored.savedAccounts).length, 4);
  await accounts.forget(['00:09:18:00:00:01', '']);
  assert.strictEqual(accounts.count, 3);
  await accounts.forget(null);
  assert.deepStrictEqual(stored.savedAccounts, {});
});

test('page: a web page has none', async () => {
  assert.strictEqual(savedAccounts.count, 0);
  assert.strictEqual(await savedAccounts.get(MAC), null);
});
