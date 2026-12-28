#!/usr/bin/env node
// Turns the built native host into one executable with Node.js inside, so the
// PC it is installed on needs no Node.js (ROADMAP D1):
//   npm run build && npm run build:native-host-exe
//
// Writes wisenet-udp-host.exe (Windows) or wisenet-udp-host (Linux) next to
// wisenet-udp-host.js. The install scripts register it when it is there, and
// the .bat/.js otherwise. It holds the Node.js that runs this script, for this
// platform only: a Windows .exe has to be built on Windows. `npm run build`
// deletes it with the rest of dist/.
//
// Node.js "single executable applications":
// https://nodejs.org/docs/latest-v22.x/api/single-executable-applications.html

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const HOST_DIR = path.join(__dirname, '..', 'dist', 'chrome-extension', 'native-host');

/**
 * Removes the Authenticode signature of a Windows executable. node.exe is
 * signed, adding the host breaks that signature, and a broken signature looks
 * like tampering while none is just "unknown publisher".
 */
function withoutSignature(exe) {
  const optionalHeader = exe.readUInt32LE(0x3c) + 24;
  const directories = optionalHeader + (exe.readUInt16LE(optionalHeader) === 0x20b ? 112 : 96);
  const certificate = directories + 4 * 8; // IMAGE_DIRECTORY_ENTRY_SECURITY: file offset, size
  const start = exe.readUInt32LE(certificate);
  if (start === 0) return exe;
  if (start + exe.readUInt32LE(certificate + 4) !== exe.length) {
    throw new Error('the signature of node.exe is not at the end of the file');
  }
  exe.writeUInt32LE(0, certificate);
  exe.writeUInt32LE(0, certificate + 4);
  return exe.subarray(0, start);
}

async function main() {
  if (process.platform !== 'win32' && process.platform !== 'linux') {
    throw new Error(`not supported on ${process.platform}: use the Node.js launcher`);
  }
  const hostJs = path.join(HOST_DIR, 'wisenet-udp-host.js');
  if (!fs.existsSync(hostJs)) throw new Error(`${hostJs} not found: run \`npm run build\` first`);
  const outfile = path.join(HOST_DIR, process.platform === 'win32' ? 'wisenet-udp-host.exe' : 'wisenet-udp-host');

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-exe-'));
  try {
    const config = path.join(work, 'sea.json');
    const blob = path.join(work, 'host.blob');
    // The warning would go to stderr at every start of the host.
    fs.writeFileSync(config, JSON.stringify({ main: hostJs, output: blob, disableExperimentalSEAWarning: true }));
    execFileSync(process.execPath, ['--experimental-sea-config', config], { stdio: 'inherit' });

    const node = fs.readFileSync(process.execPath);
    fs.writeFileSync(outfile, process.platform === 'win32' ? withoutSignature(node) : node, { mode: 0o755 });
    await require('postject').inject(outfile, 'NODE_SEA_BLOB', fs.readFileSync(blob), { sentinelFuse: FUSE });
  } catch (error) {
    fs.rmSync(outfile, { force: true }); // a half-made one would be installed
    throw error;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }

  // Node.js' license has to go with its binary.
  const nodeDir = path.dirname(process.execPath);
  const license = [path.join(nodeDir, 'LICENSE'), path.join(nodeDir, '..', 'LICENSE')].find((file) => fs.existsSync(file));
  if (license) fs.copyFileSync(license, path.join(HOST_DIR, 'NODE-LICENSE.txt'));
  else console.warn("warning: Node.js' LICENSE file was not found; add it before you give the executable to others");

  console.log(`${outfile} (Node.js ${process.version}, ${Math.round(fs.statSync(outfile).size / 1e6)} MB)`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
