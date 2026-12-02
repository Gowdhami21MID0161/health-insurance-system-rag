// Text extraction: one string per PDF page (page numbers are kept for citations).
import { extractText, getDocumentProxy } from 'unpdf';

export async function extractPdfPages(buffer) {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  try {
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    return { pageCount: totalPages, pages: Array.isArray(text) ? text : [text] };
  } finally {
    await pdf.destroy?.();
  }
}
