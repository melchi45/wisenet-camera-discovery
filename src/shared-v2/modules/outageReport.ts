// The outage report as one HTML file -- SRS FR-2.31 (ROADMAP F48). DOM-free.

import { escapeHtml, REPORT_STYLE } from './installationReport';

/** Translated texts: the file has no script to do it later. */
export interface OutageReport {
  lang: string;
  title: string;
  lines: string[];
  hint: string;
  summaryHead: string[];
  summary: string[][];
  listTitle: string;
  listHead: string[];
  list: string[][];
}

const row = (tag: 'th' | 'td', cells: readonly string[]): string => `<tr>${cells.map((text) => `<${tag}>${escapeHtml(text)}</${tag}>`).join('')}</tr>`;
const table = (head: readonly string[], rows: readonly string[][]): string => `<table>\n<thead>${row('th', head)}</thead>\n<tbody>\n${rows.map((cells) => row('td', cells)).join('\n')}\n</tbody>\n</table>`;

export function buildOutageReport({ lang, title, lines, hint, summaryHead, summary, listTitle, listHead, list }: OutageReport): string {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${REPORT_STYLE}</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n')}
${table(summaryHead, summary)}
${list.length === 0 ? '' : `<h2>${escapeHtml(listTitle)}</h2>\n${table(listHead, list)}`}
<p class="hint">${escapeHtml(hint)}</p>
</body>
</html>
`;
}
