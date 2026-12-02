// BR-19: chunk cleaned page text into <= chunkSize characters with `overlap` characters of overlap,
// preferring sentence/line boundaries, and record page number + nearest preceding section heading. Pure.
import { isHeading } from './textCleaner.js';

/**
 * @param {string[]} pages cleaned text per page
 * @returns {{ index:number, text:string, pageNumber:number, section:string }[]}
 */
export function chunkPages(pages, { chunkSize = 1000, overlap = 200 } = {}) {
  if (overlap >= chunkSize) throw new Error('overlap must be smaller than chunkSize');
  // Concatenate pages, remembering where each page and heading starts.
  let full = '';
  const pageStarts = [];
  const headings = [];
  pages.forEach((text, i) => {
    if (!text) return;
    if (full) full += '\n\n';
    pageStarts.push({ offset: full.length, page: i + 1 });
    let offset = full.length;
    for (const line of text.split('\n')) {
      if (isHeading(line)) headings.push({ offset, title: line.trim() });
      offset += line.length + 1;
    }
    full += text;
  });
  if (!full.trim()) return [];

  const pageAt = (pos) => {
    let p = pageStarts[0]?.page ?? 1;
    for (const s of pageStarts) { if (s.offset <= pos) p = s.page; else break; }
    return p;
  };
  const sectionAt = (pos) => {
    let title = '';
    for (const h of headings) { if (h.offset <= pos) title = h.title; else break; }
    return title;
  };

  const chunks = [];
  let start = 0;
  while (start < full.length) {
    let end = Math.min(start + chunkSize, full.length);
    if (end < full.length) {
      // Prefer to break at a paragraph, line or sentence boundary in the last 25% of the window.
      const window = full.slice(start + Math.floor(chunkSize * 0.75), end);
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf('. '));
      if (cut > 0) end = start + Math.floor(chunkSize * 0.75) + cut + 1;
    }
    const raw = full.slice(start, end);
    const text = raw.trim();
    if (text.length >= 20) {
      const lead = raw.length - raw.trimStart().length;
      chunks.push({ index: chunks.length, text, pageNumber: pageAt(start + lead), section: sectionAt(start + lead) });
    }
    if (end >= full.length) break;
    // Overlap with the previous chunk, starting on a word boundary (never mid-word).
    let next = Math.max(end - overlap, start + 1);
    const boundary = full.slice(next, next + 40).search(/\s/);
    if (boundary > 0) next += boundary + 1;
    start = next;
  }
  return chunks;
}
