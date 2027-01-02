// Live video of a camera of any vendor (ROADMAP F52, docs/onvif-live/): a plain RTSP
// connection for the player, which speaks RTSP over the WebSocket of a Wisenet camera.
// The relay signs in and gives the player answers in the form that it knows: one video
// and one audio track at most, with the names that it expects.

import net from 'net';

export interface RtspTarget { url: string; username: string; password: string }

export interface RelayTools {
  authorize(method: string, uri: string, username: string, password: string, challenge: Record<string, string>, count: number): string;
  parseChallenge(header: string): Record<string, string>;
}

/** 'refused': the account is wrong; it was tried once. 'basic': the camera wants the password unprotected. */
export type RelayProblem = 'refused' | 'basic' | 'noAnswer' | 'notFound' | 'noVideo' | 'failed';

export interface RelayEvents {
  onOpen(): void;
  /** Whole RTSP answers and whole RTP packets in interleaved frames. */
  onData(data: Buffer): void;
  /** Once. `problem`: null when it was closed in order. */
  onEnd(problem: RelayProblem | null, detail: string): void;
}

interface Answer { status: number; headers: [string, string][]; body: string }
interface Asked { method: string; uri: string; lines: string[]; isRetry: boolean; done(answer: Answer): void }

const CONNECT_MS = 10_000;
const ANSWER_MS = 10_000;
const MAX_TEXT = 256 * 1024;
const DOLLAR = 0x24;

/** RTP payload types that need no `a=rtpmap` (RFC 3551). */
const STATIC_TYPES: Record<string, string> = { 0: 'PCMU/8000', 8: 'PCMA/8000', 26: 'JPEG/90000' };
/** As the player spells them. */
const CODECS: Record<string, string[]> = {
  video: ['H264', 'H265', 'JPEG', 'VP8', 'VP9', 'AV1'],
  audio: ['PCMU', 'PCMA', 'G726-16', 'G726-24', 'G726-32', 'G726-40', 'mpeg4-generic', 'opus'],
};

const headerOf = ({ headers }: Answer, name: string): string => headers.find(([key]) => key.toLowerCase() === name)?.[1] ?? '';

/** RFC 2326 C.1.1, as cameras do it: `base` can have a query, and the track comes behind it. */
function resolve(base: string, control: string): string {
  if (/^rtsps?:\/\//i.test(control)) return control;
  if (control === '' || control === '*') return base;
  return base.endsWith('/') || control.startsWith('/') ? base.replace(/\/$/, '') + '/' + control.replace(/^\//, '') : `${base}/${control}`;
}

/** What the player can show of a description, and where the camera has it. Null without video. */
export function readDescription(sdp: string, base: string): { sdp: string; tracks: string[]; session: string } | null {
  const [head, ...sections] = sdp.split(/\r?\n(?=m=)/);
  const attribute = (text: string, name: string): string => new RegExp(`^a=${name}:\\s*(.*?)\\s*$`, 'm').exec(text)?.[1] ?? '';
  const session = resolve(base, attribute(head, 'control'));
  const lines = ['v=0', 'o=- 0 0 IN IP4 0.0.0.0', 's=Live', 'c=IN IP4 0.0.0.0', 't=0 0', 'a=control:*'];
  const tracks: string[] = [];
  for (const kind of ['video', 'audio']) {
    for (const section of sections) {
      const types = new RegExp(`^m=${kind} \\d+\\S* RTP/S?AVPF? (.+?)\\s*$`, 'm').exec(section)?.[1].split(/\s+/) ?? [];
      if (/^a=sendonly\s*$/m.test(section)) continue; // for speaking to the camera
      const found = types.map((type) => ({ type, map: new RegExp(`^a=rtpmap:${type}\\s+(\\S+)`, 'm').exec(section)?.[1] ?? STATIC_TYPES[type] ?? '' }))
        .map(({ type, map }) => ({ type, rest: map.replace(/^[^/]*/, ''), codec: CODECS[kind].find((name) => name.toLowerCase() === map.split('/')[0].toLowerCase()) }))
        .find(({ codec }) => codec !== undefined);
      if (found === undefined) continue;
      lines.push(`m=${kind} 0 RTP/AVP ${found.type}`, `a=rtpmap:${found.type} ${found.codec}${found.rest}`);
      const format = new RegExp(`^a=fmtp:(${found.type} .*?)\\s*$`, 'm').exec(section)?.[1] ?? '';
      if (format !== '') lines.push(`a=fmtp:${format.replace(/;\s*/g, '; ')}`); // the player reads a value up to the space
      const rate = attribute(section, 'framerate');
      if (rate !== '') lines.push(`a=framerate:${rate}`);
      lines.push(`a=control:trackID=${tracks.length}`);
      tracks.push(resolve(base, attribute(section, 'control')));
      break;
    }
    if (kind === 'video' && tracks.length === 0) return null;
  }
  return { sdp: `${lines.join('\r\n')}\r\n`, tracks, session };
}

export class RtspRelay {
  private readonly socket: net.Socket;
  private received: Buffer = Buffer.alloc(0);
  private timer: NodeJS.Timeout | undefined;
  private readonly waiting: Asked[] = [];
  private asked: Asked | null = null;
  private sequence = 0;
  private session = '';
  private challenge: Record<string, string> | null = null;
  private count = 0;
  private tracks: string[] = [];
  /** Of the whole stream: for PLAY and what follows. */
  private whole: string;
  private canGetParameter = true;
  private isOver = false;

  constructor(private readonly target: RtspTarget, private readonly tools: RelayTools, private readonly events: RelayEvents) {
    this.whole = target.url;
    const { hostname, port } = new URL(target.url);
    this.socket = net.connect({ host: hostname.replace(/^\[|\]$/g, ''), port: Number(port) || 554 });
    this.socket.setNoDelay(true);
    this.wait(CONNECT_MS);
    this.socket.on('connect', () => {
      clearTimeout(this.timer);
      events.onOpen();
    });
    this.socket.on('data', (data: Buffer) => this.take(data));
    this.socket.on('error', (error) => this.end('noAnswer', error.message));
    this.socket.on('close', () => this.end(this.session === '' && this.asked === null ? null : 'failed', 'the camera closed the connection'));
  }

  /** One request of the player. */
  send(data: Buffer): void {
    if (this.isOver || data[0] === DOLLAR) return; // no speaking to the camera
    const [first, ...lines] = data.toString('utf8').split('\r\n');
    const [method, uri = ''] = first.split(' ');
    const value = (name: string): string => lines.find((line) => line.toLowerCase().startsWith(`${name}:`))?.slice(name.length + 1).trim() ?? '';
    const sequence = value('cseq');
    const reply = (answer: Answer, body = answer.body): void => this.reply(answer, sequence, body);
    switch (method) {
      case 'OPTIONS':
        this.ask(method, this.target.url, [], (answer) => {
          const methods = headerOf(answer, 'public');
          this.canGetParameter = methods === '' || /GET_PARAMETER/i.test(methods);
          reply(answer);
        });
        break;
      case 'DESCRIBE':
        this.ask(method, this.target.url, ['Accept: application/sdp'], (answer) => {
          if (answer.status !== 200) {
            this.end(answer.status === 404 ? 'notFound' : 'failed', `DESCRIBE: ${answer.status}`);
            return;
          }
          const described = readDescription(answer.body, headerOf(answer, 'content-base').trim() || headerOf(answer, 'content-location').trim() || this.target.url);
          if (described === null) {
            this.end('noVideo', answer.body.split(/\r?\n/).filter((line) => /^(m=|a=rtpmap)/.test(line)).join(', ').slice(0, 300));
            return;
          }
          this.tracks = described.tracks;
          this.whole = described.session;
          this.reply({ ...answer, headers: [['Content-Type', 'application/sdp'], ['Content-Base', `${uri.replace(/\/$/, '')}/`]] }, sequence, described.sdp);
        });
        break;
      case 'SETUP': {
        const track = this.tracks[Number(/trackID=(\d+)$/.exec(uri)?.[1] ?? NaN)];
        if (track !== undefined) this.ask(method, track, [`Transport: ${value('transport')}`], reply);
        break;
      }
      case 'PLAY':
        this.ask(method, this.whole, ['Range: npt=0.000-'], reply);
        break;
      case 'GET_PARAMETER':
      case 'SET_PARAMETERS': // the player's way to keep the session
        this.ask(this.canGetParameter ? 'GET_PARAMETER' : 'OPTIONS', this.whole, [], (answer) => reply({ ...answer, status: answer.status === 401 ? 401 : 200 }, ''));
        break;
      case 'TEARDOWN':
      case 'PAUSE':
        this.ask(method, this.whole, [], (answer) => {
          if (method === 'TEARDOWN') this.session = '';
          reply(answer);
        });
        break;
      default:
    }
  }

  close(): void {
    if (this.isOver) return;
    // Without it some cameras keep the session, and have only a few.
    if (this.session !== '' && this.asked === null) this.write('TEARDOWN', this.whole, []);
    this.end(null, '');
  }

  private end(problem: RelayProblem | null, detail: string): void {
    if (this.isOver) return;
    this.isOver = true;
    clearTimeout(this.timer);
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 500).unref();
    this.events.onEnd(problem, detail);
  }

  private wait(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.end('noAnswer', `no answer within ${ms / 1000} s`), ms);
  }

  private ask(method: string, uri: string, lines: string[], done: (answer: Answer) => void): void {
    this.waiting.push({ method, uri, lines, isRetry: false, done });
    this.next();
  }

  private next(): void {
    if (this.asked !== null || this.isOver) return;
    this.asked = this.waiting.shift() ?? null;
    if (this.asked === null) return;
    this.write(this.asked.method, this.asked.uri, this.asked.lines);
    this.wait(ANSWER_MS);
  }

  private write(method: string, uri: string, more: string[]): void {
    const { username, password } = this.target;
    const lines = [`${method} ${uri} RTSP/1.0`, `CSeq: ${++this.sequence}`, 'User-Agent: Wisenet IP Installer', ...more];
    if (this.session !== '') lines.push(`Session: ${this.session}`);
    if (this.challenge !== null) lines.push(`Authorization: ${this.tools.authorize(method, uri, username, password, this.challenge, ++this.count)}`);
    this.socket.write(`${lines.join('\r\n')}\r\n\r\n`);
  }

  private take(data: Buffer): void {
    if (this.isOver) return;
    this.received = this.received.length === 0 ? data : Buffer.concat([this.received, data]);
    let at = 0;
    let packets = 0;
    const flush = (): void => {
      if (at > packets) this.events.onData(this.received.subarray(packets, at));
      packets = at;
    };
    while (at < this.received.length && !this.isOver) {
      if (this.received[at] === DOLLAR) {
        if (this.received.length < at + 4) break;
        const length = 4 + this.received.readUInt16BE(at + 2);
        if (this.received.length < at + length) break;
        at += length;
        continue;
      }
      flush();
      if (this.received[at] === 0x0d || this.received[at] === 0x0a) { // some put an empty line in between
        packets = ++at;
        continue;
      }
      const end = this.received.indexOf('\r\n\r\n', at);
      if (end < 0) {
        if (this.received.length - at > MAX_TEXT) this.end('failed', 'no RTSP answer');
        break;
      }
      const [first, ...lines] = this.received.toString('utf8', at, end).split('\r\n');
      const headers = lines.map((line): [string, string] => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
      });
      const length = Number(headers.find(([name]) => name.toLowerCase() === 'content-length')?.[1]) || 0;
      if (length > MAX_TEXT) {
        this.end('failed', 'an answer that is too large');
        break;
      }
      if (this.received.length < end + 4 + length) break;
      const body = this.received.toString('utf8', end + 4, end + 4 + length);
      packets = at = end + 4 + length;
      const status = Number(/^RTSP\/\d\.\d (\d{3})/.exec(first)?.[1]);
      if (status > 0) this.answered({ status, headers, body }); // else a request of the camera
    }
    if (this.isOver) return;
    flush();
    this.received = this.received.subarray(at);
  }

  private answered(answer: Answer): void {
    const { asked } = this;
    if (asked === null) return;
    clearTimeout(this.timer);
    if (answer.status === 401) {
      const offers = answer.headers.filter(([name]) => name.toLowerCase() === 'www-authenticate').map(([, value]) => value);
      const challenges = offers.filter((value) => /^digest/i.test(value)).map((value) => this.tools.parseChallenge(value));
      const challenge = challenges.find(({ algorithm }) => algorithm === undefined || /^(md5|sha-256)$/i.test(algorithm));
      const isStale = /^true$/i.test(challenge?.stale ?? '');
      // Once with the account. Again only when the camera says that just the time is over.
      if (asked.isRetry && !isStale) {
        this.end('refused', `${asked.method}: 401`);
        return;
      }
      if (challenge === undefined) {
        this.end(offers.some((value) => /^basic/i.test(value)) ? 'basic' : 'failed', `401: ${offers.join(', ').slice(0, 200)}`);
        return;
      }
      if (this.target.username === '') {
        this.end('refused', 'no account');
        return;
      }
      if (asked.isRetry && this.count > 50) return this.end('failed', 'the camera always wants another login');
      this.challenge = challenge;
      this.count = asked.isRetry ? this.count : 0;
      asked.isRetry = true;
      this.write(asked.method, asked.uri, asked.lines);
      this.wait(ANSWER_MS);
      return;
    }
    const session = headerOf(answer, 'session');
    if (session !== '') this.session = session.split(';')[0].trim();
    this.asked = null;
    asked.done(answer);
    this.next();
  }

  /** With the names of the headers as the player compares them. */
  private reply({ status, headers }: Answer, sequence: string, body: string): void {
    const known = ['Public', 'Session', 'Transport', 'RTP-Info', 'Content-Type', 'Content-Base'];
    const lines = [`RTSP/1.0 ${status} ${status === 200 ? 'OK' : 'Error'}`, `CSeq: ${sequence}`];
    for (const name of known) {
      const value = headers.find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
      if (value !== undefined) lines.push(`${name}: ${value}`);
    }
    if (body !== '') lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
    this.events.onData(Buffer.from(`${lines.join('\r\n')}\r\n\r\n${body}`));
  }
}
