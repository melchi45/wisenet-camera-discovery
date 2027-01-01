// A client of the Model Context Protocol (docs/ai-requests/ FR-2): JSON-RPC, one
// message a line, over any transport. DOM-free.

export interface McpTransport {
  send(line: string): void;
  close(): void;
  /** Called once, by the client. A method and no fields to assign: Rollup takes the calls of a field that starts as `() => {}` out. */
  listen(listener: McpListener): void;
}
export interface McpListener { onLine(line: string): void; onEnd(reason: string): void }

export interface McpTool { name: string; description?: string }

interface Waiting { resolve(result: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }

const PROTOCOL = '2025-06-18';
/** Of a connection; the server may answer with an older one that it knows. */
const KNOWN = [PROTOCOL, '2025-03-26', '2024-11-05'];
const START_MS = 30_000;
const CALL_MS = 120_000;

export class McpClient {
  /** What the server calls itself. */
  server = { name: '', version: '' };
  onEnd: (reason: string) => void = () => {};
  private waiting = new Map<number, Waiting>();
  private lastId = 0;
  private isOpen = true;

  constructor(private readonly transport: McpTransport) {
    transport.listen({ onLine: (line) => this.receive(line), onEnd: (reason) => this.end(reason) });
  }

  /** Returns the tools. */
  async connect(clientVersion: string): Promise<McpTool[]> {
    const { protocolVersion, serverInfo } = await this.request('initialize', {
      protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'wisenet-camera-discovery', version: clientVersion },
    }, START_MS);
    if (!KNOWN.includes(protocolVersion)) throw new Error(`MCP ${protocolVersion}`);
    this.server = { name: String(serverInfo?.name ?? ''), version: String(serverInfo?.version ?? '') };
    this.transport.send(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    const { tools } = await this.request('tools/list', {}, START_MS);
    return Array.isArray(tools) ? tools.filter((tool) => typeof tool?.name === 'string') : [];
  }

  /** The structured result of a tool. An error of the tool is an Error here. */
  async call(name: string, args: object): Promise<any> {
    const { content, structuredContent, isError } = await this.request('tools/call', { name, arguments: args }, CALL_MS);
    const text = (Array.isArray(content) ? content : []).filter((part) => part?.type === 'text').map((part) => String(part.text)).join('\n');
    if (isError === true) throw new Error(text);
    return structuredContent ?? { text };
  }

  close(): void {
    this.transport.close();
    this.end('closed');
  }

  private request(method: string, params: object, timeout: number): Promise<any> {
    if (!this.isOpen) return Promise.reject(new Error('closed'));
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`no answer to ${method}`));
      }, timeout);
      this.waiting.set(id, { resolve, reject, timer });
      this.transport.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  private receive(line: string): void {
    let message: any;
    try {
      message = JSON.parse(line);
    } catch {
      return; // not of the protocol
    }
    // This client offers nothing that a server could ask for, except an answer to a ping.
    if (typeof message?.method === 'string') {
      if (message.id !== undefined) this.transport.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...(message.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'not offered' } }) }));
      return;
    }
    const waiting = this.waiting.get(message?.id);
    if (waiting === undefined) return;
    this.waiting.delete(message.id);
    clearTimeout(waiting.timer);
    if (message.error !== undefined) waiting.reject(new Error(String(message.error?.message ?? 'error')));
    else waiting.resolve(message.result ?? {});
  }

  private end(reason: string): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    for (const { reject, timer } of this.waiting.values()) {
      clearTimeout(timer);
      reject(new Error(reason));
    }
    this.waiting.clear();
    this.onEnd(reason);
  }
}
