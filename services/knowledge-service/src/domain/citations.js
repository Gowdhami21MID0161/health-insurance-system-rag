// Citation service (BR-17) + grounding guard (BR-16). Pure.
import { FALLBACK_ANSWER } from './constants.js';

const MARKER = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
const snippetOf = (text, max = 220) => (text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text);

/** Map [n] markers in the answer to passages; drop markers that point nowhere. */
export function extractCitations(answer, passages) {
  const order = [];
  for (const m of String(answer).matchAll(MARKER)) {
    for (const n of m[1].split(',').map((x) => Number(x.trim()))) {
      if (n >= 1 && n <= passages.length && !order.includes(n)) order.push(n);
    }
  }
  return order.map((n) => {
    const p = passages[n - 1];
    return { n, documentId: p.documentId, fileName: p.fileName, pageNumber: p.pageNumber || undefined, section: p.section || undefined, snippet: snippetOf(p.text) };
  });
}

/** Remove citation markers whose numbers don't exist so the user never sees dangling references. */
export function stripInvalidMarkers(answer, passages) {
  return String(answer).replace(MARKER, (whole, nums) => {
    const valid = nums.split(',').map((x) => Number(x.trim())).filter((n) => n >= 1 && n <= passages.length);
    return valid.length ? `[${valid.join(', ')}]` : '';
  }).replace(/ +([.,;:])/g, '$1').trim();
}

export const fallback = () => ({ answer: FALLBACK_ANSWER, grounded: false, citations: [] });

/**
 * Final guard: an answer is accepted only if it is not the fallback and cites at least one real passage.
 * Anything else (uncited, hallucinated references, empty) becomes the fallback answer.
 */
export function groundAnswer(rawAnswer, passages) {
  const text = String(rawAnswer || '').trim();
  if (!text || !passages.length || text.includes(FALLBACK_ANSWER)) return fallback();
  const answer = stripInvalidMarkers(text, passages);
  const citations = extractCitations(answer, passages);
  if (!citations.length) return fallback();
  return { answer, grounded: true, citations };
}
