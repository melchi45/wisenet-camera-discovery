// Bandwidth per stream -- SRS FR-2.22 (ROADMAP F25). DOM-free. The player tells
// once a second what its connection received (its REQ-PLY-156): video, sound,
// metadata and RTSP, so more than the bitrate of the video profile.

/** A key frame makes one second far larger than the others. */
const SECONDS = 10;

export class StreamRate {
  private seconds: number[] = [];

  /** The detail of the player's `statistics` event. False when it is another kind. */
  add(statistics: any): boolean {
    if (statistics?.type !== 'recv' || !Number.isFinite(statistics.bits)) return false;
    this.seconds.push(statistics.bits);
    if (this.seconds.length > SECONDS) this.seconds.shift();
    return true;
  }

  reset(): void {
    this.seconds = [];
  }

  /** Bits per second, the mean of the last seconds; null before the first one. */
  get value(): number | null {
    return this.seconds.length === 0 ? null : this.seconds.reduce((sum, bits) => sum + bits, 0) / this.seconds.length;
  }
}

/** As network devices count: 1 Mbps is 1,000,000 bits. '' for null. */
export function rateText(bits: number | null): string {
  if (bits === null) return '';
  return bits < 999500 ? `${Math.round(bits / 1000)} kbps` : `${(bits / 1e6).toFixed(1)} Mbps`;
}
