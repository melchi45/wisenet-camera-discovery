// Requests to one camera with its saved account, for what goes on with the window closed
// (eventWatch.ts, timeLapse.ts). The account comes encrypted and is decrypted here only.
//
// A wrong account must never be tried again: the device counts attempts and locks. So
// after 'refused' and 'locked' the caller has to end.

export interface Answer { status?: number; headers: Record<string, any>; body: string }
export interface Account { username: string; password: string }
export type NoSession = 'unsupported' | 'refused' | 'locked' | 'unreadable';

export interface SessionTools {
  get(url: string, headers: Record<string, string>): Promise<Answer>;
  /** `account`: the encrypted text of accountVault.ts. */
  decrypt(mac: string, account: string): Account;
  /** The Authorization header; `count` is how often this challenge was used. */
  authorize(uri: string, account: Account, challenge: Record<string, string>, count: number): string;
  parseChallenge(header: string): Record<string, string>;
}

export class CameraSession {
  /** Nothing is sent any more. */
  isStopped = false;
  private challenge: Record<string, string> | null = null;
  private count = 0;

  constructor(private readonly camera: { mac: string; url: string; account: string }, private readonly tools: SessionTools) {}

  /** Any answer but 401 and 490. Rejects without one. */
  async get(uri: string): Promise<Answer | NoSession> {
    let account: Account;
    try {
      account = this.tools.decrypt(this.camera.mac, this.camera.account);
    } catch {
      return 'unreadable';
    }
    let answer = await this.ask(uri, account);
    if (answer.status === 401) {
      // No challenge yet, or its time is over: once with a new one.
      const header = String(answer.headers['www-authenticate'] ?? '');
      this.challenge = null;
      if (!/^digest/i.test(header)) return 'unsupported'; // never the password itself, as Basic would send it
      if (this.isStopped) throw new Error('stopped');
      this.challenge = this.tools.parseChallenge(header);
      this.count = 0;
      answer = await this.ask(uri, account);
      if (answer.status === 401) return 'refused';
    }
    return answer.status === 490 ? 'locked' : answer;
  }

  private ask(uri: string, account: Account): Promise<Answer> {
    const headers: Record<string, string> = {};
    if (this.challenge !== null) headers.Authorization = this.tools.authorize(uri, account, this.challenge, ++this.count);
    return this.tools.get(this.camera.url + uri, headers);
  }
}
