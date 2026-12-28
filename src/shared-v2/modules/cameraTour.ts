// Camera tour -- SRS FR-2.17 (ROADMAP F29). DOM-free: when to go to which
// camera. cameraTourControl.ts has the buttons and connects the cameras.

export interface TourDriver<T> {
  /** Connects like the row's Connect button. */
  connect(device: T): void;
  /** The selected player shows video. */
  isPlaying(): boolean;
  /** Something changed that the page shows. */
  onChange(): void;
}

/** A camera that takes longer is passed over in this round. */
const CONNECT_TIMEOUT_MS = 20000;
/** How long a failure stays on screen; also keeps a list of cameras that are
 *  all off from being asked without a pause. */
const FAILURE_MS = 3000;

export class CameraTour<T> {
  private devices: T[] = [];
  private refused = new Set<T>();
  private index = -1;
  private stage: 'off' | 'connecting' | 'showing' | 'failed' = 'off';
  private since = 0;
  private intervalMs = 0;

  constructor(private readonly driver: TourDriver<T>, private readonly now: () => number = () => Date.now()) {}

  get running(): boolean { return this.stage !== 'off'; }
  /** From 1, among all cameras of the tour. */
  get position(): number { return this.index + 1; }
  get total(): number { return this.devices.length; }
  get current(): T | undefined { return this.devices[this.index]; }
  /** Cameras that refused the login. They are not asked again: every further
   *  attempt would bring the account closer to its lock. */
  get refusedCount(): number { return this.refused.size; }

  start(devices: T[], intervalMs: number): void {
    this.devices = devices.slice();
    this.refused.clear();
    this.index = -1;
    this.intervalMs = intervalMs;
    this.next();
  }

  setInterval(intervalMs: number): void {
    this.intervalMs = intervalMs;
  }

  stop(): void {
    if (!this.running) return;
    this.stage = 'off';
    this.driver.onChange();
  }

  /** Connecting failed; NaN when the user name or password is missing. */
  onFailure(errorCode: number): void {
    if (this.stage !== 'connecting' && this.stage !== 'showing') return;
    if (Number.isNaN(errorCode)) {
      this.stop(); // the same for every camera, and the connection card says so
      return;
    }
    if (errorCode === 401 || errorCode === 490) this.refused.add(this.devices[this.index]);
    this.enter('failed');
  }

  /** Called a few times per second. */
  tick(): void {
    const waited = this.now() - this.since;
    if (this.stage === 'connecting') {
      if (this.driver.isPlaying()) this.enter('showing');
      else if (waited >= CONNECT_TIMEOUT_MS) this.next();
    } else if (this.stage === 'failed') {
      if (waited >= FAILURE_MS) this.next();
    } else if (this.stage === 'showing' && waited >= this.intervalMs) {
      // The only camera left just stays on.
      if (this.driver.isPlaying() && this.following() === this.index) this.since = this.now();
      else this.next();
    }
  }

  private enter(stage: 'connecting' | 'showing' | 'failed'): void {
    this.stage = stage;
    this.since = this.now();
    this.driver.onChange();
  }

  /** The next camera that did not refuse the login; -1 when all did. */
  private following(): number {
    for (let step = 1; step <= this.devices.length; step++) {
      const index = (this.index + step) % this.devices.length;
      if (!this.refused.has(this.devices[index])) return index;
    }
    return -1;
  }

  private next(): void {
    const index = this.devices.length === 0 ? -1 : this.following();
    if (index === -1) {
      this.stop();
      return;
    }
    this.index = index;
    this.enter('connecting');
    this.driver.connect(this.devices[index]);
  }
}
