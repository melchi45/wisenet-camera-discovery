// When cameras stopped and began to answer the discovery (docs/window-ui/SRS.md FR-2.31, ROADMAP F48).
// The extension's native host feeds it with each search and keeps it in a file; the page reads that and makes
// the report. Node-free: it is compiled to CommonJS here and bundled by Vite there, as csv.ts.
//
// Times are in ms. What is not known stays unknown: only the time in which somebody watched counts, and an
// outage that reaches the edge of it says so.

/** A device that answered one search. */
export interface Answering { key: string; name: string; ip: string }
/** `isOpenStart`, `isOpenEnd`: it was longer, but nobody watched then. `to` null: it goes on. */
export interface Outage { from: number; to: number | null; isOpenStart?: true; isOpenEnd?: true }
export interface AddressChange { at: number; from: string; to: string }
/** `network`: devices that were seen together have the same number. A PC that is carried from site to site has several. */
export interface LoggedDevice { name: string; ip: string; network: number; firstSeen: number; lastSeen: number; outages: Outage[]; addresses: AddressChange[] }
/** From, to, and the network that was watched. */
export type Period = [number, number, number];
/** `periods`: oldest first. */
export interface Log { version: 1; periods: Period[]; devices: Record<string, LoggedDevice> }

/** An answer is one UDP packet and can get lost. */
const MISSED_ROUNDS = 3;
const MIN_OUTAGE_MS = 2 * 60_000;
/** Searches come once a minute. After a longer pause (PC asleep, browser closed) a new period begins. */
const MAX_PAUSE_MS = 4 * 60_000;
const DAY = 24 * 3600_000;
const KEEP_MS = 400 * DAY;
/** A device that was away for so long is not missed any more. */
const FORGET_MS = 30 * DAY;
const MAX_DEVICES = 1000;
const MAX_OUTAGES = 200;
const MAX_ADDRESSES = 50;
const MAX_PERIODS = 2000;

export const emptyLog = (): Log => ({ version: 1, periods: [], devices: {} });

/** An empty one when it is damaged. */
export function readLog(text: string | null): Log {
  try {
    const raw = JSON.parse(text ?? 'null');
    if (raw?.version !== 1 || !Array.isArray(raw.periods)) return emptyLog();
    const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
    const log = emptyLog();
    log.periods = raw.periods.filter((one: unknown) => Array.isArray(one) && one.length === 3 && one.every(isTime) && one[1] >= one[0]);
    for (const [key, one] of Object.entries<any>(raw.devices ?? {})) {
      if (!isTime(one?.firstSeen) || !isTime(one.network) || !isTime(one.lastSeen) || !Array.isArray(one.outages) || !Array.isArray(one.addresses)) continue;
      log.devices[key] = {
        name: String(one.name), ip: String(one.ip), network: one.network, firstSeen: one.firstSeen, lastSeen: one.lastSeen,
        outages: one.outages.filter((outage: any) => isTime(outage?.from) && (outage.to === null || isTime(outage.to))),
        addresses: one.addresses.filter((change: any) => isTime(change?.at)).map((change: any) => ({ at: change.at, from: String(change.from), to: String(change.to) })),
      };
    }
    return log;
  } catch {
    return emptyLog();
  }
}

export class OutageLog {
  /** In this period: when a device answered last, and how many searches ago. */
  private present = new Map<string, { at: number; missed: number }>();
  private rounds = 0;
  /** A device from before answered, so this is the same network. */
  private isKnownNetwork = false;

  constructor(readonly log: Log = emptyLog()) {
    // The last run may have ended in the middle of an outage.
    const end = log.periods.at(-1)?.[1];
    if (end !== undefined) this.cut(end);
  }

  private get period(): Period | undefined {
    return this.rounds === 0 ? undefined : this.log.periods.at(-1);
  }

  /** Every outage that goes on ends, for the log, with the time in which somebody watched. */
  private cut(end: number): void {
    for (const { outages } of Object.values(this.log.devices)) {
      const last = outages.at(-1);
      if (last?.to === null) Object.assign(last, { to: Math.max(last.from, end), isOpenEnd: true });
    }
  }

  private begin(now: number): void {
    const end = this.period?.[1];
    if (end !== undefined) this.cut(end);
    this.present.clear();
    this.rounds = 0;
    this.isKnownNetwork = false;
    // A network of its own, until a device from before answers.
    this.log.periods.push([now, now, Math.max(0, ...this.log.periods.map((one) => one[2]), ...Object.values(this.log.devices).map(({ network }) => network)) + 1]);
  }

  /** After each search that could be sent. False when it did not count. */
  round(answers: readonly Answering[], now: number): boolean {
    const { devices } = this.log;
    const keys = new Set(answers.map(({ key }) => key));
    const before = [...this.present].filter(([, { missed }]) => missed === 0);
    // All of them at once: the network of this PC, or another network. That is no outage of each camera.
    const period = this.period;
    const isOver = period === undefined || now - period[1] > MAX_PAUSE_MS || now < period[1];
    if (!isOver && before.length > 1 && before.every(([key]) => !keys.has(key))) return false;
    if (isOver) {
      if (answers.length === 0) return false; // nothing says which network this is
      this.begin(now);
    }
    const current = this.log.periods.at(-1)!;
    current[1] = now;
    this.rounds++;

    for (const { key, name, ip } of answers) {
      const known = devices[key];
      if (known === undefined) devices[key] = { name, ip, network: current[2], firstSeen: now, lastSeen: now, outages: [], addresses: [] };
      else {
        if (known.firstSeen < current[0] && known.network !== current[2]) this.join(known, current);
        const last = known.outages.at(-1);
        if (last?.to === null) last.to = now;
        if (known.ip !== ip) known.addresses = [...known.addresses, { at: now, from: known.ip, to: ip }].slice(-MAX_ADDRESSES);
        // A short answer can come without the name.
        Object.assign(known, { name: name || known.name, ip, lastSeen: now });
      }
      this.present.set(key, { at: now, missed: 0 });
    }

    for (const [key, device] of Object.entries(devices)) {
      if (keys.has(key) || device.outages.at(-1)?.to === null) continue;
      const seen = this.present.get(key);
      if (seen !== undefined) seen.missed++;
      // Not since this period began: then only on the network where it was, and not for ever.
      else if (device.network !== current[2] || now - device.lastSeen > FORGET_MS) continue;
      const from = seen?.at ?? current[0];
      if ((seen?.missed ?? this.rounds) < MISSED_ROUNDS || now - from < MIN_OUTAGE_MS) continue;
      device.outages = [...device.outages, { from, to: null, ...(seen === undefined ? { isOpenStart: true as const } : {}) }].slice(-MAX_OUTAGES);
    }
    this.clean(now);
    return true;
  }

  private join(known: LoggedDevice, current: Period): void {
    if (this.isKnownNetwork) known.network = current[2]; // it was moved to another site
    else {
      for (const device of Object.values(this.log.devices)) if (device.network === current[2]) device.network = known.network;
      current[2] = known.network;
      this.isKnownNetwork = true;
    }
  }

  private clean(now: number): void {
    const { log } = this;
    log.periods = log.periods.filter(([, to]) => now - to <= KEEP_MS).slice(-MAX_PERIODS);
    for (const [key, device] of Object.entries(log.devices)) {
      if (now - device.lastSeen > KEEP_MS) delete log.devices[key];
      else device.outages = device.outages.filter(({ to }) => to === null || now - to <= KEEP_MS);
    }
    const keys = Object.keys(log.devices);
    if (keys.length > MAX_DEVICES) keys.sort((a, b) => log.devices[a].lastSeen - log.devices[b].lastSeen).slice(0, keys.length - MAX_DEVICES).forEach((key) => { delete log.devices[key]; });
  }
}

export interface Summary {
  key: string; name: string; ip: string;
  /** ms in which the device was known and somebody watched. */
  watched: number;
  down: number;
  /** 0 to 1; null when nobody watched. */
  availability: number | null;
  isDown: boolean;
  outages: Outage[];
  longest: number;
  addresses: AddressChange[];
}

const overlap = (from: number, to: number, start: number, end: number): number => Math.max(0, Math.min(to, end) - Math.max(from, start));

/** Of the time from `start` to `end`, the worst first. Outages are cut to it. */
export function summarize(log: Log, start: number, end: number): { watched: number; devices: Summary[] } {
  const lastRound = log.periods.at(-1)?.[1] ?? 0;
  const watchedIn = (from: number, to: number, only?: number): number => log.periods.reduce((sum, [a, b, network]) => sum + (only === undefined || only === network ? overlap(a, b, from, to) : 0), 0);
  const devices = Object.entries(log.devices).filter(([, { firstSeen }]) => firstSeen < end).map(([key, device]): Summary => {
    const outages = device.outages.filter(({ from, to }) => from < end && (to ?? lastRound) > start).map((outage): Outage => ({
      ...outage,
      from: Math.max(outage.from, start), ...(outage.from < start ? { isOpenStart: true as const } : {}),
      to: outage.to === null ? null : Math.min(outage.to, end), ...(outage.to !== null && outage.to > end ? { isOpenEnd: true as const } : {}),
    }));
    const lengths = outages.map(({ from, to }) => Math.max(0, Math.min(to ?? lastRound, end) - from));
    const watched = watchedIn(Math.max(start, device.firstSeen), end, device.network);
    const down = Math.min(watched, lengths.reduce((sum, one) => sum + one, 0));
    return {
      key, name: device.name, ip: device.ip, watched, down, availability: watched > 0 ? 1 - down / watched : null,
      isDown: device.outages.at(-1)?.to === null, outages, longest: Math.max(0, ...lengths),
      addresses: device.addresses.filter(({ at }) => at >= start && at < end),
    };
  }).filter(({ watched, outages }) => watched > 0 || outages.length > 0);
  devices.sort((a, b) => (a.availability ?? 1) - (b.availability ?? 1) || b.outages.length - a.outages.length || a.name.localeCompare(b.name));
  return { watched: watchedIn(start, end), devices };
}
