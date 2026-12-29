import type { DeviceSummary } from './deviceSummary';

/** The address a Wisenet device falls back to when no DHCP server answers.
 *  Also for the web page's "Default IP" badge (window-ui SRS FR-2.12). */
export const DEFAULT_IP = '192.168.1.100';

export const PROBLEM_TYPES = ['ipConflict', 'otherSubnet', 'defaultIp', 'noPassword'] as const;

export type ListProblem = { type: typeof PROBLEM_TYPES[number]; devices: Pick<DeviceSummary, 'name' | 'ip' | 'mac'>[] };

/** What the discovery list of the web page marks with badges, for the MCP
 *  server (docs/mcp-server.md MCP-4). `devices`: the answers to one broadcast,
 *  one per MAC address, with `outsideSubnet` where that is known; from a longer time, two devices that had the same
 *  address one after the other would count as a conflict. */
export function listProblems(devices: DeviceSummary[]): ListProblem[] {
  const byIp = new Map<unknown, DeviceSummary[]>();
  for (const device of devices) byIp.set(device.ip, [...(byIp.get(device.ip) ?? []), device]);

  const short = ({ name, ip, mac }: DeviceSummary) => ({ name, ip, mac });
  const single = (type: ListProblem['type'], applies: (device: DeviceSummary) => boolean): ListProblem[] =>
    devices.filter(applies).map((device) => ({ type, devices: [short(device)] }));
  return [
    ...[...byIp.values()].filter((same) => same.length > 1).map((same) => ({ type: 'ipConflict' as const, devices: same.map(short) })),
    ...single('otherSubnet', (device) => device.outsideSubnet === true),
    ...single('defaultIp', (device) => device.ip === DEFAULT_IP),
    ...single('noPassword', (device) => device.passwordSet === false),
  ];
}
