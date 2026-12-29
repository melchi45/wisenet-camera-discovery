'use strict';

const TIMEOUT_MS = 10000;
const RETRY_DELAYS_MS = [1000, 5000, 30000];
/** While the receiver is down; the oldest are dropped. */
const MAX_WAITING = 1000;

export type WebhookOptions = { retryDelaysMs?: number[]; timeoutMs?: number; log?: (message: string) => void };

/** Sends JSON messages to one address, in order, one at a time (ROADMAP F33). */
class Webhook {
  /** For logs. The path and query often hold the receiver's secret token. */
  readonly origin: string;
  private readonly waiting: object[] = [];
  private sending = false;

  /** Throws when `url` is not a usable http(s) address. */
  constructor(private readonly url: string, private readonly options: WebhookOptions = {}) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('not a valid address');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('only http:// and https:// are possible');
    if (parsed.username !== '' || parsed.password !== '') throw new Error('a user name or password in the address is not possible');
    this.origin = parsed.origin;
  }

  send(message: object): void {
    this.waiting.push(message);
    if (this.waiting.length > MAX_WAITING) {
      this.waiting.shift();
      this.log('too many messages are waiting, dropped the oldest');
    }
    void this.run();
  }

  private log(message: string): void {
    (this.options.log ?? console.error)(`webhook ${this.origin}: ${message}`);
  }

  private async run(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    while (this.waiting.length > 0) await this.deliver(this.waiting.shift()!);
    this.sending = false;
  }

  private async deliver(message: object): Promise<void> {
    const delays = this.options.retryDelaysMs ?? RETRY_DELAYS_MS;
    for (let attempt = 0; ; attempt++) {
      const { problem, again } = await this.post(message);
      if (problem === '') return;
      if (!again || attempt >= delays.length) {
        this.log(`message not delivered: ${problem}`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }

  private async post(message: object): Promise<{ problem: string; again: boolean }> {
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message),
        redirect: 'manual', // the messages go to the configured address only
        signal: AbortSignal.timeout(this.options.timeoutMs ?? TIMEOUT_MS),
      });
      await response.body?.cancel();
      if (response.ok) return { problem: '', again: false };
      return { problem: `the receiver answered ${response.status}`, again: response.status >= 500 || response.status === 429 };
    } catch (error: any) {
      return { problem: error.cause?.code ?? error.name, again: true };
    }
  }
}

module.exports = { Webhook };
