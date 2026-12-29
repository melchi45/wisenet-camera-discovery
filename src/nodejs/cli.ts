#!/usr/bin/env node
'use strict';

import type { WisenetDevice } from './types/udpDiscovery';
import type { DeviceSummary as Summary } from './deviceSummary';

type OptionValues = Partial<Record<'timeout' | 'send-port' | 'receive-port', string>>;

// `wisenet-discover` -- the package's command-line tool (package.json "bin",
// ROADMAP F34). One discovery round; results go to stdout, everything else to
// stderr, so stdout can be piped as it is.

const { parseArgs } = require('util');
const { UDPDiscovery } = require('./udpDiscovery');
const { toCsv } = require('./csv');
const { summarize } = require('./deviceSummary');
const { runMcpServer } = require('./mcpServer');

const USAGE = `Usage: wisenet-discover [--json | --csv | --mcp] [options]

Finds Wisenet/Hanwha cameras and NVRs on the local network.

  --json                 print a JSON array
  --csv                  print CSV with a header row
  --mcp                  run as an MCP server on stdin/stdout, for AI apps
  --timeout <ms>         how long to wait for answers (default 5000)
  --broadcast <address>  where to send the request (default 255.255.255.255)
  --send-port <port>     device port the request goes to (default 7701)
  --receive-port <port>  local port the answers come to (default 7711)
  -h, --help             show this help
  -v, --version          show the version

Without --json or --csv it prints a table. Exit code: 0 when the round
finished (even if nothing was found), 1 on a network error, 2 on a wrong
option.`;

const COLUMNS = [
  'name', 'ip', 'mac', 'subnetMask', 'gateway', 'protocol', 'httpPort', 'httpsPort', 'url', 'rtspUrl',
];
const TABLE_COLUMNS = ['name', 'ip', 'mac', 'url'];

/** Device text in a terminal: control characters (escape sequences) out. */
function printable(value: unknown) {
  // eslint-disable-next-line no-control-regex -- control characters are what it removes
  return String(value === undefined || value === null ? '' : value).replace(/[\x00-\x1f\x7f-\x9f]/g, '?');
}

function toTable(devices: Summary[]) {
  const rows = [
    TABLE_COLUMNS.map((column) => column.toUpperCase()),
    ...devices.map((device) => TABLE_COLUMNS.map((column) => printable(device[column]))),
  ];
  const widths = TABLE_COLUMNS.map((_, i) => Math.max(...rows.map((row) => row[i].length)));
  return rows.map((row) => row.map((cell: string, i: number) => cell.padEnd(widths[i])).join('  ').trimEnd() + '\n').join('');
}

function integerOption(values: OptionValues, name: keyof OptionValues, min: number, max: number) {
  if (values[name] === undefined) return undefined;
  const number = Number(values[name]);
  if (!/^\d+$/.test(values[name]) || number < min || number > max) {
    throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
  }
  return number;
}

function parseOptions(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      json: { type: 'boolean' },
      csv: { type: 'boolean' },
      mcp: { type: 'boolean' },
      timeout: { type: 'string' },
      broadcast: { type: 'string' },
      'send-port': { type: 'string' },
      'receive-port': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if ([values.json, values.csv, values.mcp].filter(Boolean).length > 1) throw new Error('--json, --csv and --mcp cannot be used together');
  if (values.broadcast !== undefined && !require('net').isIPv4(values.broadcast)) {
    throw new Error('--broadcast must be an IPv4 address');
  }
  return {
    help: values.help,
    version: values.version,
    format: values.json ? 'json' : values.csv ? 'csv' : values.mcp ? 'mcp' : 'table',
    discovery: {
      timeout: integerOption(values, 'timeout', 1, 3600000),
      broadcastAddr: values.broadcast,
      sendPort: integerOption(values, 'send-port', 1, 65535),
      receivePort: integerOption(values, 'receive-port', 1, 65535),
    },
  };
}

function main(argv: string[]) {
  let options;
  try {
    options = parseOptions(argv);
  } catch (error: any) {
    console.error(`wisenet-discover: ${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  if (options.version) {
    console.log(require('./package.json').version);
    return;
  }

  if (options.format === 'mcp') {
    // Without the ones not given, which would replace the defaults.
    const discovery = Object.fromEntries(Object.entries(options.discovery).filter(([, value]) => value !== undefined));
    runMcpServer(require('./package.json').version, { discovery, roundMs: options.discovery.timeout });
    return;
  }

  const devices: Summary[] = [];
  let failed = false;
  const discovery = new UDPDiscovery(options.discovery);
  discovery.on('device', (device: WisenetDevice) => devices.push(summarize(device)));
  discovery.on('error', (error: NodeJS.ErrnoException) => {
    if (failed) return;
    failed = true;
    process.exitCode = 1;
    const hint = error.code === 'EADDRINUSE'
      ? ' (another program, such as the extension\'s native host, is using the port)'
      : '';
    console.error(`wisenet-discover: ${error.message}${hint}`);
    discovery.stop();
  });
  discovery.on('done', () => {
    if (failed) return;
    if (options.format === 'json') {
      process.stdout.write(JSON.stringify(devices, null, 2) + '\n');
    } else if (options.format === 'csv') {
      process.stdout.write(toCsv(COLUMNS, devices.map((device) => COLUMNS.map((column) => device[column]))));
    } else if (devices.length > 0) {
      process.stdout.write(toTable(devices));
    }
    console.error(`${devices.length} device(s) found`);
  });
  discovery.start();
}

main(process.argv.slice(2));
