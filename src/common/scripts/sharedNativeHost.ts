// One native host process for everybody on this page who needs the same kind of
// work, instead of one process per camera (ROADMAP M9): one for the SUNAPI
// requests of every NativeSunapiClient, one for the streams of
// nativeWebSocketTransport.ts. The host tells its requests and connections
// apart by id, so only the page's side is shared here.
// See docs/native-https-proxy/DESIGN.md "Shared host processes".
//
// Two and not one: a host process that ends takes all its work with it, and a
// SUNAPI answer must not be able to end the video.
//
// Not for discovery (socket.hostPort, held by background.ts) and not for
// NativeHttp, whose close() has to end the requests in progress.

/** Gets the host's messages with one id. */
export interface HostListener {
  onMessage(message: any): void;
  /** The process ended. The listener is no longer registered then. */
  onDisconnect(reason: string): void;
}

/** The process stays this long after its last use: the next camera or page of
 *  cameras often follows at once. */
const IDLE_CLOSE_MS = 2000;

export class SharedNativeHost {
  private port: chrome.runtime.Port | null = null;
  private readonly users = new Set<object>();
  private readonly listeners = new Map<string, HostListener>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  /** `idField`: the field of the host's messages that says whose they are. */
  constructor(private readonly idField: 'requestId' | 'connectionId') {}

  /** Keeps the process for `user` between its requests, until release(). An open
   *  id keeps it too. The process starts with open(). */
  hold(user: object): void {
    this.users.add(user);
  }

  release(user: object): void {
    this.users.delete(user);
    this.closeWhenIdle();
  }

  /** Sends the first message of an id, and starts the process when there is
   *  none. Throws when the browser refuses; nothing is registered then. */
  open(id: string, message: object, listener: HostListener): void {
    const port = this.connect();
    this.listeners.set(id, listener);
    try {
      port.postMessage(message);
    } catch (error) {
      this.listeners.delete(id);
      throw error;
    }
  }

  /** A further message of an id. Never starts a process: a new one would not
   *  know the id. */
  post(message: object): void {
    try {
      this.port?.postMessage(message);
    } catch {
      // The process just ended; onDisconnect tells the listeners.
    }
  }

  /** Later messages with this id are dropped. */
  forget(id: string): void {
    this.listeners.delete(id);
    this.closeWhenIdle();
  }

  private closeWhenIdle(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.port === null || this.users.size > 0 || this.listeners.size > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.users.size > 0 || this.listeners.size > 0) return;
      const port = this.port;
      this.port = null;
      port?.disconnect(); // does not call our own onDisconnect
    }, IDLE_CLOSE_MS);
  }

  private connect(): chrome.runtime.Port {
    if (this.port !== null) return this.port;
    console.debug('[sharedNativeHost] connecting native host', socket.HOST_NAME, this.idField);
    const port = chrome.runtime.connectNative(socket.HOST_NAME);
    port.onMessage.addListener((message: any) => {
      this.listeners.get(message?.[this.idField])?.onMessage(message);
    });
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message || 'native host disconnected';
      if (this.port !== port) return;
      console.debug('[sharedNativeHost] native host ended', this.idField, reason);
      // First, so that a listener that tries again gets a new process.
      this.port = null;
      const all = [...this.listeners.values()];
      this.listeners.clear();
      all.forEach((listener) => {
        try {
          listener.onDisconnect(reason);
        } catch (error) { // the other cameras still have to know
          console.error('[sharedNativeHost]', error);
        }
      });
    });
    this.port = port;
    return port;
  }
}

export const sunapiHost = new SharedNativeHost('requestId');
export const streamHost = new SharedNativeHost('connectionId');
