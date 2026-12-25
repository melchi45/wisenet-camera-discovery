// Downloaded files: the discovery list (SRS FR-2.11), the event history
// (FR-12.13), saved devices (FR-2.13) and playback bookmarks (FR-7.11).

/** `<prefix>-YYYYMMDD-HHmmss.<extension>`, in the PC's local time. */
export function fileName(prefix: string, extension: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  return `${prefix}-${date}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.${extension}`;
}

export function csvFileName(prefix: string, now: Date): string {
  return fileName(prefix, 'csv', now);
}

export function downloadText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads `csv` with a UTF-8 BOM: without it Excel reads the file in the
 *  system code page and garbles non-ASCII device names. */
export function downloadCsv(name: string, csv: string): void {
  downloadText(name, '\uFEFF' + csv, 'text/csv');
}
