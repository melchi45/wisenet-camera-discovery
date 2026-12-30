'use strict';

// Where the extension's local WebSocket discovery server is and which token it
// takes, in a file of the user, so that an MCP server on the same computer needs
// no token in its settings (docs/local-ws-discovery-server/, FR-6). The native
// host writes it while the server listens; mcpServer.ts reads it.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

export type LocalServer = { port: number; token: string };

/** In the user's own folder, not beside the program: an update replaces that. */
function dataFolder(): string {
  const home = os.homedir();
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
      : process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(base, 'WisenetIPInstaller');
}

function localServerFile(): string {
  return path.join(dataFolder(), 'local-server.json');
}

/** A file that only this user can read. Throws when it cannot be written. */
function writePrivate(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Renamed when complete: a reader never sees a part, and the mode is right
  // also when there was a file before.
  const draft = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(draft, text, { mode: 0o600, flag: 'wx' });
    fs.renameSync(draft, file);
  } catch (error) {
    fs.rmSync(draft, { force: true });
    throw error;
  }
}

/** Throws when it cannot be written. */
function writeLocalServer({ port, token }: LocalServer, file = localServerFile()): void {
  writePrivate(file, JSON.stringify({ port, token }));
}

/** null: there is none, or it cannot be used. */
function readLocalServer(file = localServerFile()): LocalServer | null {
  try {
    const { port, token } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Number.isInteger(port) && port > 0 && port < 65536 && typeof token === 'string' && token !== '' ? { port, token } : null;
  } catch {
    return null;
  }
}

/** Only the file of this server: another browser's host may have written its own since. */
function removeLocalServer({ port, token }: LocalServer, file = localServerFile()): void {
  const written = readLocalServer(file);
  if (written !== null && written.port === port && written.token === token) fs.rmSync(file, { force: true });
}

module.exports = { dataFolder, writePrivate, localServerFile, writeLocalServer, readLocalServer, removeLocalServer };
