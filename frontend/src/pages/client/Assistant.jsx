import { useEffect, useRef, useState } from 'react';
import { api, getSession, onSessionChange } from '../../api.js';
import { ErrorBox } from '../../components.jsx';

// The conversation is kept in sessionStorage per signed-in user, so it survives moving to other pages
// (and a page refresh) but is gone when the tab closes or the user signs out.
const CHAT_PREFIX = 'ims.chat.';
const MAX_KEPT = 100;
const chatKey = (scope) => {
  const id = getSession()?.user?.id;
  return id ? `${CHAT_PREFIX}${scope}.${id}` : null;
};
function loadChat(scope) {
  try { const k = chatKey(scope); return k ? JSON.parse(sessionStorage.getItem(k) || '[]') : []; } catch { return []; }
}
function saveChat(scope, messages) {
  try {
    const k = chatKey(scope);
    if (!k) return;
    if (messages.length) sessionStorage.setItem(k, JSON.stringify(messages.slice(-MAX_KEPT)));
    else sessionStorage.removeItem(k);
  } catch { /* storage full or blocked: the chat still works for this visit */ }
}
// Signing out removes every saved conversation.
onSessionChange((s) => {
  if (s) return;
  try { Object.keys(sessionStorage).filter((k) => k.startsWith(CHAT_PREFIX)).forEach((k) => sessionStorage.removeItem(k)); } catch { /* ignore */ }
});

const GUARDRAIL_LABEL = { PROMPT_INJECTION: 'Prompt injection', RECORD_ACCESS: 'Record access', PII: 'Personal data', OFF_TOPIC: 'Off topic', INVALID: 'Invalid question' };

const FALLBACK = 'I could not find this information in the available policy documents.';

/** Renders answer text, turning [1] / [1, 2] markers into citation chips. */
export function AnswerText({ text }) {
  const parts = String(text).split(/(\[\d+(?:,\s*\d+)*\])/g);
  return (
    <div className="answer-text">
      {parts.map((p, i) => (/^\[\d/.test(p)
        ? p.slice(1, -1).split(',').map((n) => <sup key={`${i}-${n}`} className="cite-chip">{n.trim()}</sup>)
        : <span key={i}>{p}</span>))}
    </div>
  );
}

function Citations({ citations }) {
  if (!citations?.length) return null;
  return (
    <div className="citations">
      <span className="muted small">Sources</span>
      {citations.map((c) => (
        <div key={c.n} className="citation" title={c.snippet}>
          <span className="cite-chip">{c.n}</span>
          <span><b>{c.fileName}</b>{c.pageNumber ? ` · page ${c.pageNumber}` : ''}{c.section ? <span className="muted"> · {c.section}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

/** Shared chat used by the client Assistant page and the admin Knowledge Base "Ask" tab. */
export function AssistantChat({ suggestions, placeholder = 'Ask about your cover, waiting periods, claims…', storageScope = 'assistant' }) {
  const [messages, setMessages] = useState(() => loadChat(storageScope));
  useEffect(() => { saveChat(storageScope, messages); }, [messages, storageScope]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); }, [messages, busy]);

  const ask = async (q) => {
    const text = (q ?? question).trim();
    if (text.length < 3 || busy) return;
    setQuestion(''); setError(null); setBusy(true);
    setMessages((m) => [...m, { role: 'user', text }]);
    try {
      const r = await api('/assistant/ask', { method: 'POST', body: { question: text } });
      setMessages((m) => [...m, { role: 'assistant', text: r.answer, citations: r.citations, grounded: r.grounded, mode: r.mode, guardrail: r.guardrail, validation: r.validation }]);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <div className="chat">
      <div className="chat-log">
        {messages.length === 0 && (
          <div className="chat-empty">
            <div className="chips">{suggestions.map((s) => <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>)}</div>
          </div>
        )}
        {messages.map((m, i) => (m.role === 'assistant' && m.guardrail?.blocked ? (
          <div key={i} className="bubble bubble-guardrail" role="note">
            <div className="guardrail-head">Guardrail{m.guardrail.category && <span className="badge badge-warn">{GUARDRAIL_LABEL[m.guardrail.category] || m.guardrail.category.replace(/_/g, ' ')}</span>}</div>
            <div className="answer-text">{m.guardrail.message || m.text}</div>
          </div>
        ) : (
          <div key={i} className={`bubble bubble-${m.role} ${m.role === 'assistant' && !m.grounded ? 'bubble-notfound' : ''}`}>
            {m.role === 'user' ? m.text : (
              <>
                <AnswerText text={m.text} />
                {m.validation && (m.validation.passed || m.validation.removedSentences > 0) && (
                  <div className="verify-tags">
                    {m.validation.passed && <span className="tag tag-ok">✓ Verified against policy documents</span>}
                    {m.validation.removedSentences > 0 && <span className="tag tag-warn">{m.validation.removedSentences} unsupported statement{m.validation.removedSentences > 1 ? 's' : ''} removed</span>}
                  </div>
                )}
                {m.text === FALLBACK && <p className="muted small">Try rephrasing, or contact support for questions outside the policy documents.</p>}
                <Citations citations={m.citations} />
                {m.mode === 'local' && <p className="muted small">Offline demo mode: answers are quoted directly from documents. Set OPENAI_API_KEY or configure Azure for generated answers.</p>}
              </>
            )}
          </div>
        )))}
        {busy && <div className="bubble bubble-assistant typing">Searching policy documents…</div>}
        <div ref={endRef} />
      </div>
      <ErrorBox error={error} />
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <textarea rows={2} maxLength={1000} value={question} placeholder={placeholder}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} />
        <button className="btn" disabled={busy || question.trim().length < 3}>Ask</button>
      </form>
      {messages.length > 0 && (
        <div className="row-between" style={{ marginTop: 8 }}>
          <span className="muted small">Your conversation is kept while you move around the site and cleared when you sign out.</span>
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => { setMessages([]); setError(null); }}>Clear chat</button>
        </div>
      )}
    </div>
  );
}

export default function Assistant() {
  const [ctx, setCtx] = useState(null);
  useEffect(() => { api('/assistant/context').then(setCtx).catch(() => setCtx(null)); }, []);
  const active = ctx?.policies?.filter((p) => p.status === 'ACTIVE') || [];
  return (
    <div className="narrow">
      <div className="page-head"><div><h1>Insurance Assistant</h1></div></div>
      {ctx && (
        <div className="context-banner">
          {active.length
            ? <>Answers prioritise your policies: {active.map((p) => <b key={p.policyNumber || p.policy}>{p.policy}</b>).reduce((a, b) => [a, ', ', b])}</>
            : 'You have no active policy yet: answers cover all SecureLife health plans.'}
        </div>
      )}
      <AssistantChat suggestions={[
        active[0] ? `What is covered under ${active[0].policy}?` : 'Which plan is best for my family?',
        'When are pre-existing diseases covered?',
        'How do I make a cashless claim?',
        'What documents do I need for a reimbursement claim?',
      ]} />
    </div>
  );
}
