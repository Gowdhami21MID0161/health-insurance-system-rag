// Local answer substitute (no LLM): quotes the most relevant sentences from the numbered sources
// with [n] citations. Obeys the same grounding contract as GPT-4o. Dev / tests only.
import { FALLBACK_ANSWER } from '../../domain/constants.js';
import { terms } from './text.js';
import { isHeading } from '../../domain/textCleaner.js';

export const localAnswerer = {
  name: 'local-extractive',
  async generate(messages, { question, passages }) {
    const q = [...new Set(terms(question))];
    if (!q.length) return FALLBACK_ANSWER;
    const scored = [];
    passages.forEach((p, i) => {
      // Re-join lines wrapped by the PDF layout into paragraphs, breaking only at headings,
      // then split into sentences (so headings never merge into a sentence and sentences are never cut).
      const paragraphs = [];
      let current = [];
      for (const line of p.text.split('\n')) {
        if (isHeading(line)) { if (current.length) paragraphs.push(current.join(' ')); current = []; } else current.push(line.trim());
      }
      if (current.length) paragraphs.push(current.join(' '));
      const sentences = paragraphs
        .flatMap((para) => para.split(/(?<=[.!?])\s+(?=[A-Z0-9•-])/))
        .map((x) => x.replace(/^Q:.*?\?\s*(A:\s*)?/, '').replace(/^A:\s*/, '')) // FAQ: keep the answer, drop the question
        .map((x) => x.trim())
        // Chunk-edge fragments: must start like a sentence and end with terminal punctuation.
        .filter((x) => /^[A-Z0-9"(•-]/.test(x) && /[.!)]$/.test(x) && !x.endsWith('?'));
      for (const s of sentences) {
        const bag = new Set(terms(s));
        const hits = q.filter((t) => bag.has(t)).length;
        if (hits && s.length > 25) scored.push({ s: s.trim(), n: i + 1, score: hits / q.length + (passages.length - i) * 0.01 });
      }
    });
    const best = [];
    for (const x of scored.sort((a, b) => b.score - a.score)) {
      if (best.some((y) => y.s.includes(x.s) || x.s.includes(y.s))) continue; // skip duplicates / overlaps
      best.push(x);
      if (best.length === 4) break;
    }
    if (!best.length || best[0].score < 0.5) return FALLBACK_ANSWER;
    return ['Here is what the policy documents say:', ...best.map((b) => `- ${b.s} [${b.n}]`)].join('\n');
  },
};
