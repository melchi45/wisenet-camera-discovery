'use strict';

// A camera of another vendor: ONVIF (SOAP) with UsernameToken, and RTSP with Digest and
// interleaved RTP. Written from the standards, for tests/unit/ and tests/extension/.

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const md5 = (text) => crypto.createHash('md5').update(text).digest('hex');
const element = (xml, name) => new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)<`).exec(xml)?.[1] ?? '';

/** The pictures of an IVF file: testsrc, 2 s, made by ffmpeg with `-c:v libvpx-vp9 -g 10 -deadline realtime -lag-in-frames 0 -error-resilient 1`. */
function pictures() {
  const file = fs.readFileSync(path.join(__dirname, 'fixtures', 'vp9', 'pictures.ivf'));
  const found = [];
  for (let at = 32; at < file.length; at += 12 + file.readUInt32LE(at)) found.push(file.subarray(at + 12, at + 12 + file.readUInt32LE(at)));
  return found;
}

class FakeOnvifCamera {
  /** `clock`: what it is ahead. `tells`: the host that its answers name. `media2`: also with the newer media service. */
  constructor({ ip = '127.0.0.1', username = 'operator', password = 'p<w>&1', clock = 0, tells = '10.99.99.99', media2 = false } = {}) {
    Object.assign(this, { ip, username, password, clock, tells, media2, asked: [], rtsp: [], logins: 0, sockets: new Set() });
  }

  async start() {
    this.http = http.createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => { body += chunk; });
      request.on('end', () => this.answer(request, body, response));
    });
    this.server = net.createServer((socket) => this.connection(socket));
    for (const server of [this.http, this.server]) await new Promise((resolve) => server.listen(0, this.ip, resolve));
    this.service = `http://${this.ip}:${this.http.address().port}/onvif/device_service`;
    return this;
  }

  stop() {
    this.http.close();
    this.http.closeAllConnections();
    this.server.close();
    this.sockets.forEach((socket) => socket.destroy());
  }

  isAllowed(xml) {
    this.logins++;
    const created = element(xml, 'Created');
    const isNow = Math.abs(Date.parse(created) - Date.now() - this.clock) < 5000;
    const digest = crypto.createHash('sha1').update(Buffer.concat([Buffer.from(element(xml, 'Nonce'), 'base64'), Buffer.from(created + this.password)])).digest('base64');
    return isNow && element(xml, 'Username') === this.username && element(xml, 'Password') === digest;
  }

  answer(request, xml, response) {
    const name = /<(?:\w+:)?Body[^>]*>\s*<(?:\w+:)?(\w+)/.exec(xml)?.[1];
    this.asked.push(`${request.url} ${name}`);
    const send = (status, body) => response.writeHead(status, { 'Content-Type': 'application/soap+xml' }).end(`<?xml version="1.0"?><env:Envelope xmlns:env="http://www.w3.org/2003/05/soap-envelope"><env:Body>${body}</env:Body></env:Envelope>`);
    if (name === 'GetSystemDateAndTime') {
      const time = new Date(Date.now() + this.clock);
      const tags = (values) => Object.entries(values).map(([tag, value]) => `<tt:${tag}>${value}</tt:${tag}>`).join('');
      return send(200, `<tds:GetSystemDateAndTimeResponse><tds:SystemDateAndTime><tt:UTCDateTime><tt:Time>${tags({ Hour: time.getUTCHours(), Minute: time.getUTCMinutes(), Second: time.getUTCSeconds() })}</tt:Time>`
        + `<tt:Date>${tags({ Year: time.getUTCFullYear(), Month: time.getUTCMonth() + 1, Day: time.getUTCDate() })}</tt:Date></tt:UTCDateTime></tds:SystemDateAndTime></tds:GetSystemDateAndTimeResponse>`);
    }
    if (!this.isAllowed(xml)) return send(400, '<env:Fault><env:Code><env:Value>env:Sender</env:Value><env:Subcode><env:Value>ter:NotAuthorized</env:Value></env:Subcode></env:Code></env:Fault>');
    const { port } = this.http.address();
    const service = (version, place) => `<tds:Service><tds:Namespace>http://www.onvif.org/${version}/media/wsdl</tds:Namespace><tds:XAddr>http://${this.tells}:${port}/onvif/${place}</tds:XAddr></tds:Service>`;
    if (name === 'GetServices') return send(200, `<tds:GetServicesResponse>${service('ver10', 'media')}${this.media2 ? service('ver20', 'media2') : ''}</tds:GetServicesResponse>`);
    const isNew = request.url.endsWith('media2');
    if (name === 'GetProfiles') {
      const profile = (token, title, encoding, width, height) => (isNew
        ? `<tr2:Profiles token="${token}" fixed="true"><tr2:Name>${title}</tr2:Name><tr2:Configurations><tr2:VideoEncoder token="e"><tt:Encoding>${encoding}</tt:Encoding><tt:Resolution><tt:Width>${width}</tt:Width><tt:Height>${height}</tt:Height></tt:Resolution><tt:RateControl><tt:FrameRateLimit>10</tt:FrameRateLimit></tt:RateControl></tr2:VideoEncoder></tr2:Configurations></tr2:Profiles>`
        : `<trt:Profiles fixed="true" token="${token}"><tt:Name>${title}</tt:Name><tt:VideoSourceConfiguration token="v"><tt:Name>src</tt:Name><tt:SourceToken>lens1</tt:SourceToken></tt:VideoSourceConfiguration><tt:VideoEncoderConfiguration token="e"><tt:Name>enc</tt:Name><tt:Encoding>${encoding}</tt:Encoding>`
          + `<tt:Resolution><tt:Width>${width}</tt:Width><tt:Height>${height}</tt:Height></tt:Resolution><tt:RateControl><tt:FrameRateLimit>10</tt:FrameRateLimit></tt:RateControl></tt:VideoEncoderConfiguration></trt:Profiles>`);
      return send(200, `<trt:GetProfilesResponse>${profile('a&amp;1', 'Main &lt;b&gt;', isNew ? 'H265' : 'VP9', 320, 180)}${profile('p2', 'Missing', 'H264', 640, 360)}<trt:Profiles token="sound"><tt:Name>Sound</tt:Name></trt:Profiles></trt:GetProfilesResponse>`);
    }
    if (name === 'GetStreamUri') {
      const live = element(xml, 'ProfileToken') === 'a&#38;1' ? 'live?channel=1&amp;subtype=0' : 'none';
      return send(200, `<trt:GetStreamUriResponse><trt:MediaUri><tt:Uri>rtsp://${this.tells}:${this.server.address().port}/${live}</tt:Uri></trt:MediaUri></trt:GetStreamUriResponse>`);
    }
    return send(400, '<env:Fault><env:Code><env:Value>env:Receiver</env:Value></env:Code></env:Fault>');
  }

  connection(socket) {
    this.sockets.add(socket);
    let received = '';
    let timer;
    const nonce = crypto.randomBytes(8).toString('hex');
    const end = () => { clearInterval(timer); this.sockets.delete(socket); };
    socket.on('close', end).on('error', end);
    socket.on('data', (data) => {
      received += data;
      for (let end = received.indexOf('\r\n\r\n'); end >= 0; end = received.indexOf('\r\n\r\n')) {
        const text = received.slice(0, end);
        received = received.slice(end + 4);
        const [method, uri] = text.split(' ');
        const header = (name) => new RegExp(`^${name}: *(.*)$`, 'im').exec(text)?.[1] ?? '';
        this.rtsp.push(`${method} ${uri}`);
        const send = (status, lines = [], body = '') => socket.write([`RTSP/1.0 ${status}`, `CSeq: ${header('CSeq')}`, ...lines, ...(body === '' ? [] : [`Content-length: ${body.length}`])].join('\r\n') + `\r\n\r\n${body}`);
        if (method === 'OPTIONS') { send('200 OK', ['Public: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN']); continue; }
        const given = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(header('Authorization'))?.[1];
        const wanted = md5(`${md5(`${this.username}:cam era:${this.password}`)}:${nonce}:${md5(`${method}:${uri}`)}`);
        if (given('response') !== wanted || given('uri') !== uri) {
          if (given('response') !== undefined) this.logins++;
          send('401 Unauthorized', ['WWW-Authenticate: Basic realm="cam era"', `WWW-Authenticate: Digest realm="cam era", nonce="${nonce}"`]);
          continue;
        }
        const base = `rtsp://${this.ip}:${this.server.address().port}/live?channel=1&subtype=0`;
        if (method === 'DESCRIBE') {
          if (!uri.startsWith(base)) { send('404 Not Found'); continue; }
          // Lower case names, a track of metadata first, and a static type without a=rtpmap.
          send('200 OK', ['content-type: application/sdp', `content-base: ${base}/`], ['v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=x', 't=0 0', 'a=control:*',
            'm=application 0 RTP/AVP 107', 'a=control:trackID=4', 'a=rtpmap:107 vnd.onvif.metadata/90000', 'm=video 0 RTP/AVP 98', 'a=rtpmap:98 vp9/90000', 'a=framerate:10', 'a=control:trackID=3', 'm=audio 0 RTP/AVP 0', 'a=control:trackID=7', ''].join('\r\n'));
        } else if (method === 'SETUP') send('200 OK', [`transport: ${header('Transport')};ssrc=1`, 'session: 77;timeout=60']);
        else if (method === 'PLAY') {
          send('200 OK', ['session: 77']);
          timer = setInterval(this.sender(socket), 100);
        } else {
          send('200 OK', ['session: 77']);
          if (method === 'TEARDOWN') clearInterval(timer);
        }
      }
    });
  }

  /** One picture of VP9 each time (RFC 9628). */
  sender(socket) {
    const all = pictures();
    let [count, sequence] = [0, 1];
    return () => {
      const picture = all[count % all.length];
      const isKey = (picture[0] & 0x04) === 0;
      for (let at = 0; at < picture.length; at += 1200) {
        const isLast = at + 1200 >= picture.length;
        const packet = Buffer.alloc(13);
        packet.writeUInt16BE(0x8000 | (isLast ? 0x80 : 0) | 98, 0);
        packet.writeUInt16BE(sequence++ & 0xffff, 2);
        packet.writeUInt32BE(123456789 + count * 9000, 4); // no camera begins at 0
        packet.writeUInt32BE(1, 8);
        packet[12] = (isKey ? 0 : 0x40) | (at === 0 ? 0x08 : 0) | (isLast ? 0x04 : 0);
        const data = Buffer.concat([packet, picture.subarray(at, at + 1200)]);
        const frame = Buffer.from([0x24, 0, data.length >> 8, data.length & 0xff]);
        if (!socket.destroyed) socket.write(Buffer.concat([frame, data]));
      }
      count++;
    };
  }
}

module.exports = { FakeOnvifCamera, md5 };
