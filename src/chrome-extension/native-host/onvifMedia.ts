// The streams of an ONVIF camera (ROADMAP F52, docs/onvif-live/): signs in, and reads its
// profiles and their RTSP addresses. Nothing is changed on the camera. An address inside
// an answer gives the port and the path only: everything goes to the camera that answered
// the discovery.

import crypto from 'crypto';

export interface SoapAnswer { status?: number; headers: Record<string, any>; body: string }

export interface OnvifTools {
  post(url: string, headers: Record<string, string>, body: string): Promise<SoapAnswer>;
  authorize(method: string, uri: string, username: string, password: string, challenge: Record<string, string>, count: number): string;
  parseChallenge(header: string): Record<string, string>;
}

/** 0 or '' for what the camera doesn't tell. `source`: the lens or input. */
export interface OnvifProfile { name: string; encoding: string; width: number; height: number; fps: number; source: string; url: string }

export type OnvifProblem = 'refused' | 'noAnswer' | 'unsupported';
export class OnvifError extends Error {
  constructor(readonly problem: OnvifProblem, detail: string) { super(detail); }
}

const MEDIA = 'http://www.onvif.org/ver10/media/wsdl';
/** Needed for H.265. */
const MEDIA2 = 'http://www.onvif.org/ver20/media/wsdl';
const DEVICE = 'http://www.onvif.org/ver10/device/wsdl';
const MAX_PROFILES = 32;
const WSS = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (text: string): string => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, decimal, hex, name) => {
  if (name !== undefined) return ENTITIES[name] ?? all;
  const code = decimal === undefined ? parseInt(hex, 16) : Number(decimal);
  return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
}).replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim();
const escaped = (text: string): string => text.replace(/[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`);

/** The elements with this name, whatever their prefix, each with its attributes. */
function elements(xml: string, name: string): { attributes: string; inner: string }[] {
  return [...xml.matchAll(new RegExp(`<((?:[\\w.-]+:)?${name})(\\s[^<>]*?)?>([\\s\\S]*?)</\\1\\s*>`, 'g'))].map(([, , attributes = '', inner]) => ({ attributes, inner }));
}
const textOf = (xml: string, name: string): string => plain(/^[^<]*/.exec(elements(xml, name)[0]?.inner ?? '')![0]);

/** On the camera that is asked, whatever host the answer names. */
function onCamera(address: string, camera: URL, scheme: RegExp): URL | null {
  try {
    const told = new URL(address);
    if (!scheme.test(told.protocol)) return null;
    told.username = told.password = '';
    told.hostname = camera.hostname;
    return told;
  } catch {
    return null;
  }
}

export async function readProfiles(address: string, username: string, password: string, tools: OnvifTools): Promise<OnvifProfile[]> {
  const device = new URL(address);
  /** What the camera's clock is ahead: a login with another time is refused. */
  let ahead = 0;
  let challenge: Record<string, string> | null = null;
  let count = 0;

  const token = (): string => {
    const nonce = crypto.randomBytes(16);
    const created = new Date(Date.now() + ahead).toISOString();
    const digest = crypto.createHash('sha1').update(Buffer.concat([nonce, Buffer.from(created + password, 'utf8')])).digest('base64');
    return `<s:Header><w:Security s:mustUnderstand="1" xmlns:w="${WSS}-wssecurity-secext-1.0.xsd" xmlns:u="${WSS}-wssecurity-utility-1.0.xsd"><w:UsernameToken>`
      + `<w:Username>${escaped(username)}</w:Username><w:Password Type="${WSS}-username-token-profile-1.0#PasswordDigest">${digest}</w:Password>`
      + `<w:Nonce EncodingType="${WSS}-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</w:Nonce><u:Created>${created}</u:Created></w:UsernameToken></w:Security></s:Header>`;
  };
  const post = (url: URL, body: string, withToken: boolean): Promise<SoapAnswer> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/soap+xml; charset=utf-8' };
    if (challenge !== null) headers.Authorization = tools.authorize('POST', url.pathname + url.search, username, password, challenge, ++count);
    const text = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">${withToken ? token() : ''}<s:Body>${body}</s:Body></s:Envelope>`;
    return tools.post(url.href, { ...headers, 'Content-Length': String(Buffer.byteLength(text)) }, text).catch((error) => {
      throw new OnvifError('noAnswer', String(error?.message ?? error));
    });
  };
  /** The body of the answer; null when the camera doesn't know the request. A wrong account is tried once in each of the two ways, and never again. */
  const ask = async (url: URL, body: string): Promise<string | null> => {
    let answer = await post(url, body, username !== '' && challenge === null);
    const offer = String(answer.headers['www-authenticate'] ?? '');
    if (answer.status === 401 && /^digest/i.test(offer) && username !== '') {
      const isFirst = challenge === null;
      challenge = tools.parseChallenge(offer);
      count = 0;
      if (isFirst || /^true$/i.test(challenge.stale ?? '')) answer = await post(url, body, false);
    }
    const fault = elements(answer.body, 'Fault')[0]?.inner ?? '';
    if (answer.status === 401 || answer.status === 403 || /NotAuthorized|FailedAuthentication|InvalidSecurity/i.test(fault)) throw new OnvifError('refused', `HTTP ${answer.status}`);
    return fault !== '' || answer.status !== 200 ? null : answer.body;
  };

  const clock = await post(device, `<GetSystemDateAndTime xmlns="${DEVICE}"/>`, false);
  const utc = elements(clock.body, 'UTCDateTime')[0]?.inner ?? '';
  const [year, month, day, hour, minute, second] = ['Year', 'Month', 'Day', 'Hour', 'Minute', 'Second'].map((name) => Number(textOf(utc, name) || NaN));
  const time = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isNaN(time)) ahead = time - Date.now();

  const services = new Map<string, URL>();
  for (const { inner } of elements(await ask(device, `<GetServices xmlns="${DEVICE}"><IncludeCapability>false</IncludeCapability></GetServices>`) ?? '', 'Service')) {
    const url = onCamera(textOf(inner, 'XAddr'), device, /^https?:$/);
    if (url !== null) services.set(textOf(inner, 'Namespace'), url);
  }
  if (!services.has(MEDIA) && !services.has(MEDIA2)) {
    const capabilities = await ask(device, `<GetCapabilities xmlns="${DEVICE}"><Category>Media</Category></GetCapabilities>`) ?? '';
    services.set(MEDIA, onCamera(textOf(elements(capabilities, 'Media')[0]?.inner ?? '', 'XAddr'), device, /^https?:$/) ?? device);
  }

  for (const [space, body, uriOf] of [
    [MEDIA2, `<GetProfiles xmlns="${MEDIA2}"><Type>VideoSource</Type><Type>VideoEncoder</Type></GetProfiles>`,
      (profile: string) => `<GetStreamUri xmlns="${MEDIA2}"><Protocol>RTSP</Protocol><ProfileToken>${profile}</ProfileToken></GetStreamUri>`],
    [MEDIA, `<GetProfiles xmlns="${MEDIA}"/>`,
      (profile: string) => `<GetStreamUri xmlns="${MEDIA}"><StreamSetup><Stream xmlns="http://www.onvif.org/ver10/schema">RTP-Unicast</Stream>`
        + `<Transport xmlns="http://www.onvif.org/ver10/schema"><Protocol>RTSP</Protocol></Transport></StreamSetup><ProfileToken>${profile}</ProfileToken></GetStreamUri>`],
  ] as const) {
    const service = services.get(space);
    if (service === undefined) continue;
    const found: OnvifProfile[] = [];
    for (const { attributes, inner } of elements(await ask(service, body) ?? '', 'Profiles').slice(0, MAX_PROFILES)) {
      const id = /\btoken\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attributes);
      const encoder = elements(inner, 'VideoEncoder(?:Configuration)?')[0]?.inner ?? '';
      if (id === null || encoder === '') continue; // sound or metadata only
      const answer = await ask(service, uriOf(escaped(plain(id[1] ?? id[2])))) ?? '';
      const url = onCamera(textOf(answer, 'Uri'), device, /^rtsp:$/);
      if (url === null) continue;
      const [width, height, fps] = ['Width', 'Height', 'FrameRateLimit'].map((name) => Math.round(Number(textOf(encoder, name))) || 0);
      found.push({
        name: textOf(inner, 'Name').slice(0, 100) || plain(id[1] ?? id[2]).slice(0, 100), encoding: textOf(encoder, 'Encoding').slice(0, 20), width, height, fps,
        source: textOf(elements(inner, 'VideoSource(?:Configuration)?')[0]?.inner ?? '', 'SourceToken').slice(0, 100), url: url.href,
      });
    }
    if (found.length > 0) return found;
  }
  throw new OnvifError('unsupported', 'no profile with an RTSP address');
}
