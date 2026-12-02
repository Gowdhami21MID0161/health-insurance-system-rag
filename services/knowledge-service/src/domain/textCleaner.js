// Text cleaning applied to extracted PDF pages before chunking (pure).

const PAGE_LABEL = /^\s*(page\s+\d+(\s+of\s+\d+)?|\d+\s*\/\s*\d+|-\s*\d+\s*-)\s*$/i;

/**
 * @param {string[]} pages raw text per page (index 0 = page 1)
 * @returns {string[]} cleaned text per page
 */
export function cleanPages(pages) {
  const lineSets = pages.map((p) => normalize(p).split('\n').map((l) => l.trim()).filter(Boolean));
  // Lines repeated on more than half of the pages are running headers/footers. Digits are masked so
  // "… Page 1 of 3" and "… Page 2 of 3" count as the same line.
  // Only short lines can be headers/footers; body paragraphs are never removed.
  const shape = (l) => (l.length <= 120 ? l.replace(/\d+/g, '#') : null);
  const freq = new Map();
  for (const lines of lineSets) for (const l of new Set(lines.map(shape).filter(Boolean))) freq.set(l, (freq.get(l) || 0) + 1);
  const repeated = new Set(pages.length >= 2 ? [...freq].filter(([, n]) => n >= 2 && n > pages.length / 2).map(([l]) => l) : []);
  return lineSets.map((lines) => lines.filter((l) => !(shape(l) && repeated.has(shape(l))) && !PAGE_LABEL.test(l)).join('\n').trim());
}

export function normalize(text = '') {
  return String(text)
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[­​﻿]/g, '') // soft hyphen, zero-width chars, BOM
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
    .replace(/(\w)-\n(\w)/g, '$1$2') // re-join words hyphenated across lines
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** Heuristic section heading detection: short line, no terminal period, title/upper case or numbered. */
export function isHeading(line) {
  const l = line.trim();
  if (l.length < 3 || l.length > 80 || /[.,;:]$/.test(l)) return false;
  if (/^(\d+(\.\d+)*[.)]?|[A-Z][.)])\s+[A-Z]/.test(l)) return true;
  if (l === l.toUpperCase() && /[A-Z]{3}/.test(l)) return true;
  const words = l.split(/\s+/);
  return words.length <= 9 && words.filter((w) => /^[A-Z0-9(&]/.test(w)).length / words.length >= 0.75;
}
