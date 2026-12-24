// CSV formatting shared by the command-line tool (cli.ts, ROADMAP F34) and
// the page's discovery list export (src/shared-v2/modules/discoveryExport.ts,
// ROADMAP F2), so both quote and neutralize cells the same way. DOM-free and
// Node-free on purpose: it is compiled to CommonJS here and bundled by Vite
// there.

/** One CSV cell (RFC 4180 quoting). Device names come from whatever answers
 *  the broadcast, so a value a spreadsheet would run as a formula (leading
 *  = + - @, tab or CR) gets a leading apostrophe. */
export function csvCell(value: unknown): string {
  let text = value === undefined || value === null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/** Header plus rows, CRLF line ends, with a final line end. */
export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',') + '\r\n').join('');
}
