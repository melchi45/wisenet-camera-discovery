// The analysis program of NN_Analysis (ROADMAP F65), an MCP server over stdin and
// stdout. This is only the pipe: the MCP client is the extension page
// (src/shared-v2/modules/agent/mcpClient.ts). The program stands at one fixed
// place, so that no message can name another one to start.

import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';

const { dataFolder } = require('../../nodejs/localServerFile');

/** A message to the browser has a limit of 1 MB. */
const PART_CHARS = 700 * 1024;
const MAX_LINE_CHARS = 64 * 1024 * 1024;
const MAX_LOG_CHARS = 2000;

export const agentFolder = (): string => path.join(dataFolder(), 'nn-analysis');
const programFile = (): string => path.join(agentFolder(), process.platform === 'win32' ? 'nn_mcp.exe' : 'nn_mcp');
export const isAgentInstalled = (): boolean => fs.existsSync(programFile());

/** The detector of the extension itself, when the folder has none. */
const OWN_DETECTOR = ['../analysis/yolox_nano.onnx', '../../analysis/yolox_nano.onnx'];

function programArguments(): string[] {
  const folder = agentFolder();
  const names = fs.readdirSync(folder);
  const model = names.includes('requests.ckpt') ? path.join(folder, 'requests.ckpt') : '';
  const chat = names.includes('tools.ckpt') ? path.join(folder, 'tools.ckpt') : ''; // for its tool `ask`; an older program ignores it
  const own = names.filter((name) => name.endsWith('.onnx')).sort()[0];
  const detector = own !== undefined ? path.join(folder, own) : OWN_DETECTOR.map((file) => path.join(__dirname, file)).find((file) => fs.existsSync(file)) ?? '';
  return [...(model === '' ? [] : ['--model', model]), ...(chat === '' ? [] : ['--chat', chat]), ...(detector === '' ? [] : ['--detector', detector])];
}

let program: ChildProcess | null = null;

interface Listener {
  /** A line of the program, in parts when it is long. */
  onPart(data: string, isLast: boolean): void;
  onEnd(reason: string): void;
}

/** Throws an error with the code ENOENT when it is not installed. */
export function startAgent({ onPart, onEnd }: Listener): void {
  stopAgent();
  const file = programFile();
  fs.accessSync(file);
  const started = program = spawn(file, programArguments(), { cwd: agentFolder(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let rest = '';
  let log = '';
  const end = (reason: string): void => {
    if (program !== started) return;
    program = null;
    onEnd([reason, log.trim()].filter((part) => part !== '').join(': '));
  };
  started.stdout!.setEncoding('utf8').on('data', (text: string) => {
    if (program !== started) return;
    const lines = (rest + text).split('\n');
    rest = lines.pop()!;
    if (rest.length > MAX_LINE_CHARS) {
      started.kill();
      end('too long an answer');
      return;
    }
    for (const line of lines) {
      for (let i = 0; i < line.length; i += PART_CHARS) onPart(line.slice(i, i + PART_CHARS), i + PART_CHARS >= line.length);
    }
  });
  started.stderr!.setEncoding('utf8').on('data', (text: string) => { log = (log + text).slice(-MAX_LOG_CHARS); });
  started.stdin!.on('error', () => { /* it ended: 'close' tells */ });
  started.on('error', (error) => end(error.message));
  started.on('close', (code, signal) => end(`ended (${code ?? signal})`));
}

export function sendToAgent(line: unknown): void {
  if (program === null) throw new Error('not running');
  if (typeof line !== 'string' || line.includes('\n')) throw new Error('not one line');
  program.stdin!.write(`${line}\n`);
}

export function stopAgent(): void {
  const stopped = program;
  program = null;
  stopped?.kill();
}
