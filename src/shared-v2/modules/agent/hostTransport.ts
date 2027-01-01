// The way of the MCP client to nn_mcp: the native host starts the program and passes
// the lines on (native-host/agentProgram.ts). Extension only.

import type { McpListener, McpTransport } from './mcpClient';

declare var chrome: any;
declare var socket: { HOST_NAME: string };

/** The program is not on this PC. `folder`: where it belongs. */
export class MissingProgramError extends Error {
  constructor(readonly folder: string) { super(`not in ${folder}`); }
}
/** The native host is an older one, or is not there. */
export class NoHostError extends Error {}

/** With a host process of its own: a long answer holds up nothing else. */
export function openHostTransport(): Promise<McpTransport> {
  return new Promise((resolve, reject) => {
    let parts = '';
    let isStarted = false;
    let listener: McpListener | null = null;
    const port = chrome.runtime.connectNative(socket.HOST_NAME);
    const transport: McpTransport = {
      send: (line) => port.postMessage({ command: 'agentSend', data: line }),
      close: () => port.disconnect(),
      listen: (given) => { listener = given; },
    };
    const fail = (error: Error): void => {
      port.disconnect();
      reject(error);
    };
    port.onMessage.addListener((message: any) => {
      if (message?.type === 'agentStarted') {
        isStarted = true;
        resolve(transport);
      } else if (message?.type === 'agentError') fail(message.missing === true ? new MissingProgramError(String(message.folder)) : new Error(String(message.message)));
      else if (message?.type === 'error' && !isStarted) fail(new NoHostError(String(message.message)));
      else if (message?.type === 'agentMessage') {
        parts += String(message.data);
        if (message.more === true) return;
        const line = parts;
        parts = '';
        listener?.onLine(line);
      } else if (message?.type === 'agentEnded') {
        port.disconnect();
        listener?.onEnd(String(message.message));
      }
    });
    port.onDisconnect.addListener(() => {
      const reason = String(chrome.runtime.lastError?.message ?? 'native host disconnected');
      if (isStarted) listener?.onEnd(reason);
      else reject(new NoHostError(reason));
    });
    port.postMessage({ command: 'agentStart', requestId: 'agent' });
  });
}
