// Installation report -- SRS FR-2.14 (ROADMAP F15). DOM-free: builds one
// self-contained HTML document; discovery.ts collects the rows and saves it.

export interface DeviceDetails {
  model: string;
  firmware: string;
  serial: string;
  /** JPEG as data URL, only after "Check devices" with Snapshot (FR-2.15). */
  snapshot?: string;
}

export interface ReportRow {
  name: string;
  ip: string;
  mac: string;
  port: string;
  protocol: string;
  site: string;
  note: string;
  /** The problems found (SRS FR-2.14); empty when none was. */
  issues: string[];
  /** FR-2.33, only when somebody used it for the device. */
  checklist?: { lines: string[]; state: 'done' | 'problem' | 'open' };
  details?: DeviceDetails;
}

/** Already translated texts: the file has no script to do it later. */
export interface ReportTexts {
  lang: string;
  title: string;
  created: string;
  count: string;
  attention: string;
  /** How many checklists are complete. */
  checklists?: string;
  checksHint: string;
  detailsHint: string;
  headers: {
    name: string; ip: string; mac: string; port: string; model: string;
    firmware: string; serial: string; site: string; checks: string; note: string; snapshot: string; checklist?: string;
  };
}

/** Model, firmware and serial number are only known once a device was
 *  connected, so they are kept while the page is open. */
const known: { ip: string; mac: string; details: DeviceDetails }[] = [];

function mac(text: unknown): string {
  return String(text ?? '').trim().toUpperCase().replace(/-/g, ':');
}

export function rememberDeviceDetails(ip: string, macAddress: unknown, details: DeviceDetails): void {
  if (ip === '' || details.model === '') return;
  const entry = { ip, mac: mac(macAddress), details };
  const index = known.findIndex((other) => (entry.mac !== '' && other.mac !== '' ? other.mac === entry.mac : other.ip === ip));
  if (index === -1) {
    known.push(entry);
    return;
  }
  // Connecting tells no picture. The serial number, because without a MAC
  // the address may belong to another device by now.
  const { snapshot, serial } = known[index].details;
  if (details.snapshot === undefined && snapshot !== undefined && serial === details.serial) entry.details = { ...details, snapshot };
  known[index] = entry;
}

/** By MAC. By IP only when the connected device told no MAC: the address may
 *  belong to another device by now. */
export function findDeviceDetails(ip: string, macAddress: unknown): DeviceDetails | undefined {
  const wanted = mac(macAddress);
  return known.find((entry) => (entry.mac !== '' && wanted !== '' ? entry.mac === wanted : entry.ip === ip))?.details;
}

/** `3.09.99_20260828` part by part, as numbers. */
function compareFirmware(a: string, b: string): number {
  const parts = (version: string): number[] => (version.match(/\d+/g) ?? []).map(Number);
  const [left, right] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** For each device the newest firmware another device of its model runs, if
 *  that is newer. The page has no list of released versions to compare with. */
export function findNewerFirmware(devices: (DeviceDetails | undefined)[]): (string | undefined)[] {
  const newest = new Map<string, string>();
  devices.forEach((device) => {
    if (device === undefined || !/\d/.test(device.firmware)) return;
    const known = newest.get(device.model);
    if (known === undefined || compareFirmware(device.firmware, known) > 0) newest.set(device.model, device.firmware);
  });
  return devices.map((device) => {
    if (device === undefined || !/\d/.test(device.firmware)) return undefined;
    const best = newest.get(device.model)!;
    return compareFirmware(device.firmware, best) < 0 ? best : undefined;
  });
}

/** Device names come from the network, notes and sites from imported files. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export const REPORT_STYLE = `
@page { size: A4 landscape; margin: 12mm; }
body { font: 13px/1.45 system-ui, "Malgun Gothic", sans-serif; color: #1a1a1a; background: #fff; margin: 24px; }
h1 { font-size: 22px; margin: 0 0 4px; }
p { margin: 2px 0; }
.attention { color: #a32100; font-weight: 600; }
table { border-collapse: collapse; width: 100%; margin: 16px 0 8px; }
th, td { border: 1px solid #b5b5b5; padding: 5px 7px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: #eee; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
td.issue { color: #a32100; }
td img { display: block; width: 180px; }
.nowrap { white-space: nowrap; }
.hint { color: #555; font-size: 12px; }
@media print { body { margin: 0; font-size: 11px; } th { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }
`;

export function buildReportHtml(rows: ReportRow[], texts: ReportTexts): string {
  const { headers } = texts;
  const cell = (text: string, className = '') => `<td${className === '' ? '' : ` class="${className}"`}>${escapeHtml(text)}</td>`;
  const withSnapshots = rows.some((row) => row.details?.snapshot !== undefined);
  const withChecklists = rows.some((row) => row.checklist !== undefined);
  const checklist = ({ checklist }: ReportRow) => `<td class="nowrap${checklist?.state === 'problem' ? ' issue' : ''}">${(checklist?.lines ?? []).map(escapeHtml).join('<br>')}</td>`;
  const picture = (row: ReportRow) => (row.details?.snapshot === undefined ? '<td></td>'
    : `<td><img src="${escapeHtml(row.details.snapshot)}" alt="${escapeHtml(row.name)}"></td>`);
  const body = rows.map((row, index) => '<tr>' + [
    cell(String(index + 1)),
    cell(row.name),
    cell(row.ip, 'nowrap'),
    cell(row.mac, 'nowrap'),
    cell([row.protocol, row.port].filter((part) => part !== '').join(' '), 'nowrap'),
    cell(row.details?.model ?? ''),
    cell(row.details?.firmware ?? ''),
    cell(row.details?.serial ?? ''),
    cell(row.site),
    cell(row.issues.join(', '), row.issues.length > 0 ? 'issue' : ''),
    withChecklists ? checklist(row) : '',
    cell(row.note),
    withSnapshots ? picture(row) : '',
  ].join('') + '</tr>').join('\n');
  const head = ['#', headers.name, headers.ip, headers.mac, headers.port, headers.model, headers.firmware,
    headers.serial, headers.site, headers.checks, ...(withChecklists ? [headers.checklist ?? ''] : []), headers.note, ...(withSnapshots ? [headers.snapshot] : [])];
  const needsAttention = rows.some((row) => row.issues.length > 0);
  return `<!DOCTYPE html>
<html lang="${escapeHtml(texts.lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(texts.title)}</title>
<style>${REPORT_STYLE}</style>
</head>
<body>
<h1>${escapeHtml(texts.title)}</h1>
<p>${escapeHtml(texts.created)}</p>
<p>${escapeHtml(texts.count)}</p>
${needsAttention ? `<p class="attention">${escapeHtml(texts.attention)}</p>` : ''}
${withChecklists ? `<p>${escapeHtml(texts.checklists ?? '')}</p>` : ''}
<table>
<thead><tr>${head.map((text) => `<th>${escapeHtml(text)}</th>`).join('')}</tr></thead>
<tbody>
${body}
</tbody>
</table>
<p class="hint">${escapeHtml(texts.checksHint)}</p>
<p class="hint">${escapeHtml(texts.detailsHint)}</p>
</body>
</html>
`;
}
