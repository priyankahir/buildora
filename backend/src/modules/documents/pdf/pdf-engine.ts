import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pdfmake from 'pdfmake';
import type { TDocumentDefinitions } from 'pdfmake/interfaces.js';

/**
 * The one PDF engine (pdfmake) behind receipts, demand letters, allotment letters and
 * booking forms. Documents are built from data in memory and are regenerable at any time.
 *
 * Hardening: the fonts are loaded once from `backend/assets/fonts` as Buffers, so the
 * engine needs NO file or network access — both access policies deny everything. A document
 * can therefore never pull in a remote image or a local file, whatever text it contains.
 * Images (the organization logo) are passed as data URLs read by the server itself.
 */

const FONT_DIR = new URL('../../../../assets/fonts/', import.meta.url);

let configured = false;

function configure(): void {
  if (configured) return;
  const font = (name: string) => readFileSync(fileURLToPath(new URL(name, FONT_DIR)));
  const regular = font('NotoSans-Regular.ttf');
  const bold = font('NotoSans-Bold.ttf');
  // Noto Sans has the rupee sign; there is no italic face, so italics use the upright one.
  pdfmake.setFonts({ NotoSans: { normal: regular, bold, italics: regular, bolditalics: bold } });
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy(() => false);
  configured = true;
}

/** Renders a document definition to PDF bytes. */
export async function renderPdf(definition: TDocumentDefinitions): Promise<Buffer> {
  configure();
  const doc = pdfmake.createPdf({
    pageSize: 'A4',
    pageMargins: [48, 48, 48, 56],
    ...definition,
    defaultStyle: { font: 'NotoSans', fontSize: 9.5, lineHeight: 1.25, ...definition.defaultStyle },
  });
  return doc.getBuffer();
}

/** True when the bytes start with the PDF signature (tests and sanity checks). */
export const isPdf = (bytes: Buffer) => bytes.subarray(0, 5).toString('latin1') === '%PDF-';
