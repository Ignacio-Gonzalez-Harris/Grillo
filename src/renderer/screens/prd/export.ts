/**
 * The two export formats of a PRD version (PRD section 4.7 item 4): the Markdown file exactly as the store keeps it
 * (`.grillo/prd/v<n>.md`, docs/store-layout.md), and one self-contained HTML file whose only style is the liquid
 * glass tokens and the document stylesheet, inlined, so it opens anywhere with nothing to fetch. Either is saved
 * straight into the Downloads folder by the main process (src/shared/export.ts).
 */
import type { PrdVersion } from '../../../main/store/types';
import { formatPrdVersion } from '../../../main/store/github/repo/records';
import type { SavedExport } from '../../../shared/export';
import type { GrilloApi } from '../../../shared/ipc';
import tokensCss from '../../theme/tokens.css?raw';
import documentCss from './prd-doc.css?raw';
import { escapeHtml, renderPrdVersion } from './render';

/** A file the member saves. */
export interface ExportFile {
  name: string;
  type: string;
  content: string;
}

export type ExportFormat = 'markdown' | 'html';

type ExportedVersion = Pick<PrdVersion, 'number' | 'date' | 'body' | 'appendix' | 'why'>;

/** The day of an ISO moment, as the screen and the files show it (`2026-10-22`). */
export function dayOf(moment: string): string {
  return /^\d{4}-\d{2}-\d{2}/.exec(moment)?.[0] ?? moment;
}

/** `PRD · version 2`, the heading of a version on the screen and the title of its HTML file. */
export function versionTitle(number: number): string {
  return `PRD · version ${number}`;
}

/** `<repo>-prd-v<n>.<ext>`: which project and which version, in a name every system accepts. */
function fileName(project: string, number: number, extension: string): string {
  const repository = project.split('/').pop() ?? project;
  const safe = repository.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'project';
  return `${safe}-prd-v${number}.${extension}`;
}

/**
 * The stored file, byte for byte as the store writes it: header lines, the two lines saying why it was written and
 * who asked (when the version has them), body, the appendix marker, the appendix.
 */
export function markdownExport(project: string, version: ExportedVersion): ExportFile {
  return { name: fileName(project, version.number, 'md'), type: 'text/markdown', content: formatPrdVersion(version) };
}

/** One HTML file holding everything it shows: no script, no stylesheet link, no image or font to load. */
export function htmlExport(project: string, version: ExportedVersion): ExportFile {
  const title = escapeHtml(versionTitle(version.number));
  const content = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    `<style>\n${tokensCss}\n${documentCss}\n</style>`,
    '</head>',
    '<body class="prd-export">',
    '<article class="prd-doc">',
    `<p class="prd-doc-meta">${escapeHtml(project)} · ${title} · ${escapeHtml(dayOf(version.date))}</p>`,
    renderPrdVersion(version),
    '</article>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
  return { name: fileName(project, version.number, 'html'), type: 'text/html', content };
}

export function exportFile(format: ExportFormat, project: string, version: ExportedVersion): ExportFile {
  return format === 'markdown' ? markdownExport(project, version) : htmlExport(project, version);
}

/** Saves an exported file to the Downloads folder, and shows it there. */
export interface Exporter {
  save(file: ExportFile): Promise<SavedExport>;
  show(path: string): Promise<void>;
}

/** Saves the file straight into the Downloads folder through the main process, and shows it there on request. */
export function downloadsExporter(grillo: GrilloApi): Exporter {
  return {
    save: ({ name, content }) => grillo.invoke('export:save', { name, content }),
    show: (path) => grillo.invoke('export:show', { path }),
  };
}
