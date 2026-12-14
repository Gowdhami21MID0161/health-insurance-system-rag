import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, dateTime } from './api.js';
import { AnswerText } from './pages/client/Assistant.jsx';

// CL-16 / CL-17 / AD-15: the chatbot panel - ONE chat window. "Need help?" opens it on the right side of the page;
// it shows the whole conversation (every chat, with a divider where a new chat started) and, at the top, what the
// chatbot remembers long term. Memory lives on the server in PostgreSQL + pgvector, so a new chat keeps the context.

const SETUP = {
  customer: {
    title: 'SecureLife Help',
    hello: 'Hi! I can check your policies, claims and KYC and tell you how to fix any problem. How can I help?',
    suggestions: ['Do any of my claims need attention?', 'Why was my claim not eligible?', 'Which policies do I have?', 'Is my KYC verified?', 'Remember that I prefer short answers'],
    placeholder: 'Ask about your policy, claim or KYC…',
  },
  admin: {
    title: 'Staff Assistant',
    hello: 'Hi! Ask me about any customer, claim or policy, the claim queue or the policy rules - I will look it up and explain it.',
    suggestions: ['Which claims are waiting for review?', 'Explain the oldest claim in the queue', 'Find customer Ravi Kumar', 'Remember that I review cashless claims first'],
    placeholder: 'Ask about a customer, claim, policy or rule…',
  },
};
const SOURCE_ICON = { CLAIM: '📄', POLICY: '🛡️', ACCOUNT: '👤', CUSTOMER: '👤', QUEUE: '📋', DOCUMENT: '📘', MEMORY: '🧠' };

function Reply({ m }) {
  const blocked = String(m.engine || '').startsWith('guardrail');
  return (
    <div className={`bubble bubble-assistant ${blocked ? 'bubble-guardrail' : ''}`}>
      <AnswerText text={m.content} />
      {m.actions?.length > 0 && <div className="chat-actions">{m.actions.map((a) => <Link key={a.to} className="btn btn-sm" to={a.to}>{a.label} →</Link>)}</div>}
      {m.sources?.length > 0 && <div className="source-row">{m.sources.map((s) => <span key={`${s.kind}${s.ref}`} className="source-chip">{SOURCE_ICON[s.kind] || '•'} {s.label}</span>)}</div>}
    </div>
  );
}

function ChatMenu({ chats, current, memories, onOpen, onDelete, onForget }) {
  const facts = memories.filter((m) => m.kind !== 'CHAT_SUMMARY');
  return (
    <nav className="chat-menu" aria-label="Your chats">
      <div className="chat-menu-head">Your chats</div>
      {chats.length === 0 && <p className="muted small">No chats yet.</p>}
      <ul className="chat-menu-list">
        {chats.map((c) => (
          <li key={c.id} className={c.id === current ? 'active' : ''}>
            <button type="button" className="chat-menu-item" onClick={() => onOpen(c.id)}>
              <span className="chat-menu-title">{c.messageCount ? c.title : 'New chat'}</span>
              <span className="muted small">{dateTime(c.lastMessageAt || c.createdAt)}{c.messageCount ? ` · ${c.messageCount} messages` : ''}</span>
            </button>
            {c.messageCount > 0 && <button type="button" className="link-btn" onClick={() => onDelete(c.id)} aria-label={`Delete chat ${c.title}`} title="Delete this chat">✕</button>}
          </li>
        ))}
      </ul>
      {facts.length > 0 && (
        <>
          <div className="chat-menu-head">What I remember</div>
          <ul className="chat-menu-list">
            {facts.map((n) => (
              <li key={n.id}><span className="chat-menu-fact">{n.kind === 'NOTE' ? '📝' : '👤'} {n.text}</span><button type="button" className="link-btn" onClick={() => onForget(n.id)} aria-label="Forget this" title="Forget this">✕</button></li>
            ))}
          </ul>
        </>
      )}
    </nav>
  );
}

export default function ChatWidget({ mode = 'customer' }) {
  const setup = SETUP[mode];
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]); // every chat, oldest first, each with chatId
  const [chats, setChats] = useState([]);
  const [current, setCurrent] = useState(null); // id of the chat new messages go to
  const [memories, setMemories] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [menu, setMenu] = useState(false); // ☰ list of chats
  const endRef = useRef(null);
  const inputRef = useRef(null);

  const load = useCallback(async () => {
    const h = await api('/assistant/history');
    setMessages(h.messages); setChats(h.chats); setMemories(h.memories); setCurrent((c) => c || h.currentChatId);
  }, []);
  const loadMemories = useCallback(() => api('/assistant/memories').then(setMemories).catch(() => {}), []);

  useEffect(() => { if (open && !loaded) { setLoaded(true); load().catch(setError); } }, [open, loaded, load]);
  useEffect(() => { if (open) { endRef.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' }); inputRef.current?.focus(); } }, [open, messages.length, busy, current]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // "+ New chat": a fresh, empty chat opens (old ones are in the ☰ list). The server carries the context over (focus, recent messages, notes and earlier-chat summaries - BR-34).
  const newChat = async () => {
    if (busy) return;
    setError(null);
    try {
      const c = await api('/assistant/chats', { method: 'POST', body: {} });
      setChats((l) => [c, ...l.filter((x) => x.id !== c.id)]);
      setCurrent(c.id);
      setMenu(false);
      setText('');
    } catch (e) { setError(e); }
  };

  const send = async (q) => {
    const message = (q ?? text).trim();
    if (!message || busy) return;
    setText(''); setError(null); setBusy(true);
    try {
      let chatId = current;
      if (!chatId) { const c = await api('/assistant/chats', { method: 'POST', body: {} }); chatId = c.id; setChats((l) => [c, ...l]); setCurrent(c.id); }
      setMessages((m) => [...m, { role: 'user', content: message, chatId, at: new Date().toISOString(), pending: true }]);
      const r = await api(`/assistant/chats/${chatId}/messages`, { method: 'POST', body: { message } });
      setMessages((m) => [...m.map((x) => (x.pending ? { ...x, pending: false } : x)), { ...r.reply, chatId }]);
      setChats((l) => l.map((c) => (c.id === chatId ? { ...c, ...r.chat } : c)));
      if (r.memorySaved || r.learned || r.chat.messageCount >= 4) loadMemories();
      if (!r.learned && !r.memorySaved) setTimeout(loadMemories, 15000); // the local model may learn more in the background
    } catch (e) {
      setError(e); setText(message);
      setMessages((m) => m.filter((x) => !x.pending));
    } finally { setBusy(false); }
  };

  const openChat = async (id) => {
    setMenu(false); setCurrent(id); setError(null);
    if (messages.some((m) => m.chatId === id)) return;
    try {
      const c = await api(`/assistant/chats/${id}`);
      setMessages((m) => [...m.filter((x) => x.chatId !== id), ...c.messages.map((x) => ({ ...x, chatId: id }))]);
    } catch (e) { setError(e); }
  };

  const removeChat = async (id) => {
    if (!window.confirm('Delete this chat? I will forget everything from it - its messages and what I learned in it.')) return;
    try {
      await api(`/assistant/chats/${id}`, { method: 'DELETE' });
      setMessages((m) => m.filter((x) => x.chatId !== id));
      setChats((l) => l.filter((c) => c.id !== id));
      if (current === id) setCurrent(null);
      loadMemories();
    } catch (e) { setError(e); }
  };
  const forget = async (id) => { try { await api(`/assistant/memories/${id}`, { method: 'DELETE' }); await loadMemories(); } catch (e) { setError(e); } };

  const currentMsgs = messages.filter((m) => m.chatId === current);
  const earlier = chats.some((c) => c.id !== current && c.messageCount > 0);
  const listed = chats.filter((c) => c.messageCount > 0 || c.id === current);
  const focus = chats.find((c) => c.id === current)?.focus || {};
  const offline = messages.some((m) => String(m.engine || '').startsWith('rules'));
  const carried = [focus.customerName, focus.policyNumber, focus.claimNumber].filter(Boolean);

  return (
    <>
      {!open && <button type="button" className="chat-fab" onClick={() => setOpen(true)} aria-label="Open the help chat">💬 Need help?</button>}
      {open && (
        <aside className="chat-drawer" role="dialog" aria-label={setup.title}>
          <header className="chat-drawer-head">
            <button type="button" className={`chat-menu-btn${menu ? ' on' : ''}`} title="Your chats" aria-label="Show your chats" aria-expanded={menu} onClick={() => setMenu(!menu)}>☰</button>
            <div className="chat-drawer-titles">
              <div className="chat-drawer-title">{setup.title}</div>
              <div className="chat-drawer-sub">Remembers your earlier chats</div>
            </div>
            <div className="chat-drawer-tools">
              <button type="button" className="chat-new-btn" title="Start a new chat - I keep the context" aria-label="New chat" onClick={newChat} disabled={busy}>＋ New chat</button>
              <button type="button" title="Close" aria-label="Close the chat" onClick={() => setOpen(false)}>✕</button>
            </div>
          </header>

          {menu && <ChatMenu chats={listed} current={current} memories={memories} onOpen={openChat} onDelete={removeChat} onForget={forget} />}
          {(focus.customerName || focus.policyNumber || focus.claimNumber) && (
            <div className="chat-focus">
              <span className="muted small">Talking about</span>
              {focus.customerName && <span className="focus-chip">{focus.customerName}</span>}
              {focus.policyNumber && <span className="focus-chip">{focus.policyNumber}</span>}
              {focus.claimNumber && <span className="focus-chip">{focus.claimNumber}</span>}
            </div>
          )}

          <div className="chat-drawer-body">
            <div className="chat-log">
              {!currentMsgs.length && (
                <>
                  <div className="bubble bubble-assistant">
                    {earlier
                      ? <>New chat started. I still remember our earlier chats{carried.length ? <> - we were talking about <b>{carried.join(', ')}</b></> : ''}. Ask me anything, or continue where we left off. Your old chats are in ☰.</>
                      : setup.hello}
                  </div>
                  <div className="chips">{setup.suggestions.map((q) => <button key={q} type="button" className="chip" onClick={() => send(q)} disabled={busy}>{q}</button>)}</div>
                </>
              )}
              {currentMsgs.map((m, i) => (m.role === 'user' ? <div key={m.id || i} className="bubble bubble-user">{m.content}</div> : <Reply key={m.id || i} m={m} />))}
              {busy && <div className="bubble bubble-assistant typing">Typing…</div>}
            </div>
            <div ref={endRef} />
          </div>

          {error && <div className="chat-error" role="alert">{error.message || 'Something went wrong. Please try again.'}</div>}
          <form className="chat-drawer-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <textarea ref={inputRef} rows={1} maxLength={2000} value={text} placeholder={setup.placeholder}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
            <button className="btn" disabled={busy || !text.trim()} aria-label="Send">➤</button>
          </form>
          <div className="chat-drawer-foot">
            Never share passwords, OTPs, card, Aadhaar or PAN numbers.{offline ? ' AI model offline - answers are built from your records by rules.' : ''}
          </div>
        </aside>
      )}
    </>
  );
}
