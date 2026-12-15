/** Server-side PDF text extraction with positions (unpdf's serverless pdf.js build: works in Node and route handlers). */
import { getDocumentProxy } from 'unpdf';

export interface PdfTextItem {
  /** 1-based page number. */
  page: number;
  x: number;
  y: number;
  width: number;
  str: string;
}

/** Text items of every page, in the content-stream (reading) order pdf.js reports them. */
export async function extractTextItems(bytes: Uint8Array): Promise<PdfTextItem[]> {
  // pdf.js takes ownership of the buffer it is given, so hand it a copy.
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const out: PdfTextItem[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    for (const it of content.items) {
      if (!('str' in it)) continue;
      out.push({ page: p, x: it.transform[4], y: it.transform[5], width: it.width, str: it.str });
    }
  }
  return out;
}
