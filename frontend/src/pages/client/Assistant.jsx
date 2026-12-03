import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { ErrorBox } from '../../components.jsx';

const GUARDRAIL_LABEL = { PROMPT_INJECTION: 'Prompt injection', RECORD_ACCESS: 'Record access', PII: 'Personal data', OFF_TOPIC: 'Off topic', INVALID: 'Invalid question' };

const FALLBACK = 'I could not find this information in the available policy documents.';

/** Renders answer text, turning [1] / [1, 2] markers into citation chips. */
function AnswerText({ text }) {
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
export function AssistantChat({ suggestions, placeholder = 'Ask about your cover, waiting periods, claims…' }) {
  const [messages, setMessages] = useState([]);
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
            <p className="muted">Answers come only from the insurer's policy documents and always show their sources.</p>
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
    </div>
  );
}

export default function Assistant() {
  const [ctx, setCtx] = useState(null);
  useEffect(() => { api('/assistant/context').then(setCtx).catch(() => setCtx(null)); }, []);
  const active = ctx?.policies?.filter((p) => p.status === 'ACTIVE') || [];
  return (
    <div className="narrow">
      <div className="page-head"><div><h1>Insurance Assistant</h1><p>Answers come from SecureLife policy documents, with sources.</p></div></div>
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
