// BR-34 automatic long-term memory: facts the user tells the chatbot about themselves, learned from every message
// (not only "remember that ..."). Each fact has a topic; a newer fact on the same topic replaces the older one
// (e.g. "I am 45" then "I am 46"). Pure functions; the language-model extractor (chat/factLearner.js) adds more.
import { noteViolation } from './chatMemory.js';

const RELATIONS = 'father|mother|dad|mom|mum|wife|husband|spouse|son|daughter|brother|sister|grandfather|grandmother|parents|child|children|kids';
const LANGS = 'tamil|hindi|english|telugu|kannada|malayalam|marathi|bengali|gujarati|punjabi|odia|urdu';
const CONDITIONS = 'diabetes|hypertension|high blood pressure|bp|asthma|thyroid|heart disease|cholesterol|arthritis|kidney disease|cancer|migraine|epilepsy|copd|obesity';
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().replace(/[.,;:!?]+$/, '');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const RULES = [
  { topic: 'age', re: /\b(?:i am|i'm|im|my age is|age is)\s+(\d{2})\s*(?:years?|yrs?|yo)?(?:\s+old)?\b/i, fact: (m) => `Says they are ${m[1]} years old` },
  { topic: 'preferred_name', re: /\bcall me\s+([a-z][a-z .'-]{1,30})/i, fact: (m) => `Wants to be called ${cap(clean(m[1]))}` },
  { topic: 'language', re: new RegExp(`\\b(?:i (?:prefer|speak|understand|want answers in|like)|reply in|answer in|talk in|in)\\s+(${LANGS})\\b`, 'i'), fact: (m) => `Prefers ${cap(m[1].toLowerCase())}` },
  { topic: 'city', re: /\b(?:i live in|i am from|i'm from|im from|i stay in|i reside in|living in)\s+([a-z][a-z .-]{1,30}?)(?=[,.!?]|\s+(?:and|but|with|for|since|now)\b|$)/i, fact: (m) => `Lives in ${cap(clean(m[1]))}` },
  { topic: 'occupation', re: /\b(?:i work as|i am working as|i'm working as|my job is|i am an?|i'm an?)\s+((?:software |civil |school |government |bank |it |)(?:engineer|teacher|doctor|nurse|driver|farmer|student|developer|accountant|lawyer|manager|businessman|business owner|shopkeeper|homemaker|housewife|retired \w+|retiree|clerk|officer|consultant))\b/i, fact: (m) => `Works as ${clean(m[1]).toLowerCase()}` },
  { topic: 'health', re: new RegExp(`\\bi (?:have|has|am having|suffer from|was diagnosed with|got)\\s+(?:a |an )?(${CONDITIONS})\\b`, 'i'), fact: (m) => `Has ${m[1].toLowerCase()} (told the chatbot)` },
  { topic: 'smoker', re: /\bi (?:smoke|am a smoker|chew tobacco|use tobacco)\b|\bi(?:'m| am) not a smoker\b|\bi (?:don't|do not|never) smoke\b/i, fact: (m) => (/not|never|don't|do not/i.test(m[0]) ? 'Does not smoke or use tobacco' : 'Uses tobacco / smokes') },
  { topic: (m) => `plan_${m[1].toLowerCase().split(' ').pop()}`, re: /\bi (?:want|plan|am planning|would like|wish) to\s+(buy|renew|port|cancel|claim|file a claim|upgrade|add)\b([^.?!]{0,60})/i, fact: (m) => `Plans to ${clean(`${m[1]}${m[2]}`).toLowerCase().replace(/\bmy\b/g, 'their')}` },
  { topic: 'preference', re: /\bi (?:prefer|like|want)\s+((?:short|brief|detailed|simple|long)\s+(?:answers|replies|explanations)|(?:a )?call(?:s)?(?: after| before| in the)?[^.?!]{0,30}|(?:email|sms|whatsapp)[^.?!]{0,20})/i, fact: (m) => `Prefers ${clean(m[1]).toLowerCase()}` },
];

const FAMILY = new RegExp(`\\bmy (${RELATIONS})(?:'s)?\\b((?:(?![,;]\\s*(?:and\\s+)?i\\b|\\s+(?:and|but|so)\\s+i\\b)[^.?!])+)`, 'gi');

/** Facts in one user message: [{ topic, text }]. */
export function extractFacts(message) {
  const t = String(message || '');
  if (t.length < 4 || /\?\s*$/.test(t.trim()) && !/\b(i am|i'm|my )\b/i.test(t)) return [];
  const out = [];
  for (const r of RULES) {
    const m = t.match(r.re);
    if (m) out.push({ topic: typeof r.topic === 'function' ? r.topic(m) : r.topic, text: r.fact(m) });
  }
  for (const m of t.matchAll(FAMILY)) {
    const rest = clean(m[2]);
    if (/^(claim|policy|policies|kyc)\b/i.test(rest) && !/\b(is|was|has|had|age|years?|old)\b/i.test(rest)) continue;
    if (rest.split(' ').length < 2 || /\?$/.test(m[0])) continue;
    out.push({ topic: `family_${m[1].toLowerCase()}`, text: `Their ${m[1].toLowerCase()} ${rest.replace(/\bmy\b/g, 'their')}` });
  }
  return dedupe(out);
}

/** Keep one fact per topic (last wins), drop anything that looks like a secret, cap the length. */
export function dedupe(facts) {
  const byTopic = new Map();
  for (const f of facts) {
    const topic = String(f.topic || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    const text = clean(f.text).slice(0, 300);
    if (!topic || text.length < 4 || noteViolation(text)) continue;
    byTopic.set(topic, { topic, text });
  }
  return [...byTopic.values()];
}

/** Parses the language model's JSON reply ([{ "topic": "...", "fact": "..." }]); anything else gives []. */
export function parseModelFacts(reply) {
  const s = String(reply || '');
  const json = s.slice(s.indexOf('['), s.lastIndexOf(']') + 1);
  try {
    const list = JSON.parse(json);
    return Array.isArray(list) ? dedupe(list.filter((x) => x && typeof x === 'object').map((x) => ({ topic: x.topic, text: x.fact || x.text }))) : [];
  } catch { return []; }
}
