import { execFileSync } from 'node:child_process';

// Reads a PDF with the pdftotext that poppler and Xpdf ship, the latter in Git for Windows, page by page.
export const kinds = ['pdf'];
export const extensions = ['.pdf'];
export const version = '1';

export async function extract(file) {
  const out = execFileSync('pdftotext', ['-enc', 'UTF-8', file, '-'], { encoding: 'utf8', maxBuffer: 256 << 20, windowsHide: true });
  // pdftotext ends each page with a form feed, so the piece after the last one is empty.
  const pages = out.split('\f');
  if (pages.length > 1 && !pages.at(-1).trim()) pages.pop();
  return { kind: 'pdf', parts: pages.map((text, i) => ({ page: i + 1, text: text.trimEnd() })) };
}
