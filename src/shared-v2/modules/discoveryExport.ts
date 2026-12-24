// CSV files: the discovery list (SRS FR-2.11) and the event history (FR-12.13).

/** `<prefix>-YYYYMMDD-HHmmss.csv`, in the PC's local time. */
export function csvFileName(prefix: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  return `${prefix}-${date}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.csv`;
}

/** Downloads `csv` with a UTF-8 BOM: without it Excel reads the file in the
 *  system code page and garbles non-ASCII device names. */
export function downloadCsv(fileName: string, csv: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
