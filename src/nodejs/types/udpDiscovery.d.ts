// Hand-written public types of the package (ROADMAP D4). The sources are
// `module.exports` CommonJS, for which tsc emits no usable declarations.
// scripts/build.js copies this folder next to the compiled .js files; keep it
// in step with ../udpDiscovery.ts and ../../sunapi/response.ts's
// toLegacyDeviceObject(). Checked by tests/unit/nodejs-package-api.test.js.
/// <reference types="node" />
import { EventEmitter } from 'events';
import { RemoteInfo } from 'dgram';

export interface UDPDiscoveryOptions {
  /** Device port the request goes to. Default 7701. */
  sendPort?: number;
  /** Local port the answers come to. Default 7711. */
  receivePort?: number;
  /** Default 255.255.255.255. */
  broadcastAddr?: string;
  /** Milliseconds until the round stops by itself. Default 5000. */
  timeout?: number;
}

/** One discovered device. Optional fields are only in an extended scan reply. */
export interface WisenetDevice {
  nMode: number;
  chPacketId: string;
  chMac: string;
  chIP: string;
  chSubnetMask: string;
  chGateway: string;
  chPassword: string;
  isSupportSunapi: number;
  nPort: number;
  nStatus: number;
  chDeviceName: string;
  nHttpPort: number;
  nDevicePort: number;
  nTcpPort: number;
  nUdpPort: number;
  nUploadPort: number;
  nMulticastPort: number;
  nMaxChannel?: number;
  /** 0 static, 1 DHCP, 2 PPPoE. */
  nNetworkMode: number;
  DDNSURL: string;
  alias?: string;
  chDeviceNameNew?: string;
  /** Device type code, not the model name (that is the device name). */
  modelType?: number;
  /** Capability bit flags, not the firmware version. */
  version?: number;
  /** 0 HTTP, otherwise HTTPS. */
  httpType?: number;
  nHttpsPort?: number;
  /** Bit flags. */
  supportedProtocol?: number;
  /** 1 when no password has been set yet. */
  noPassword?: number;
  url: string;
  rtspUrl: string;
  _rinfo: RemoteInfo;
  /** Not in any of this PC's subnets, so probably not reachable. Undefined when it can't be told. */
  outsideSubnet?: boolean;
}

export interface UDPDiscoveryEvents {
  listening: [];
  sent: [];
  device: [device: WisenetDevice];
  /** The parsed UdpResponse of an extended scan reply. */
  scanExtConfirmed: [response: any];
  parseError: [error: Error, message: Buffer, rinfo: RemoteInfo];
  error: [error: NodeJS.ErrnoException];
  done: [];
}

export class UDPDiscovery extends EventEmitter {
  constructor(options?: UDPDiscoveryOptions);
  /** Starts one round; does nothing while one is running. */
  start(): void;
  /** Ends the round early and emits `done`. */
  stop(): void;
  on<E extends keyof UDPDiscoveryEvents>(event: E, listener: (...args: UDPDiscoveryEvents[E]) => void): this;
  once<E extends keyof UDPDiscoveryEvents>(event: E, listener: (...args: UDPDiscoveryEvents[E]) => void): this;
  off<E extends keyof UDPDiscoveryEvents>(event: E, listener: (...args: UDPDiscoveryEvents[E]) => void): this;
}

export const SEND_PORT: number;
export const RECEIVE_PORT: number;
export const BROADCAST_ADDR: string;
export const RESPONSE_MODE_SCAN_EXT: number;
/** Packet opcodes by name. */
export const NMODE: Readonly<Record<string, number>>;
export const NON_SCAN_RESPONSE_MODES: ReadonlySet<number>;
