import { useState } from 'react';
import { api, money, date, qs } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge, Pager, Field } from '../../components.jsx';
import { ClaimTimeline } from '../client/Claims.jsx';

function ClaimReview({ id, onClose, onChanged }) {
  const { data: c, error, loading, reload } = useApi(`/admin/claims/${id}`);
  const [amount, setAmount] = useState('');
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  const act = async (path, body) => {
    setErr(null);
    try { await api(`/admin/claims/${id}/${path}`, { method: 'POST', body }); setText(''); reload(); onChanged(); } catch (e) { setErr(e); }
  };
  if (loading) return null;
  return (
    <div className="modal" onClick={onClose}>
      <div className="card modal-body" onClick={(e) => e.stopPropagation()}>
        <ErrorBox error={error || err} />
        {c && (<>
          <div className="row-between"><h2 className="mono">{c.claimNumber}</h2><Badge value={c.status} /></div>
          <p><b>{c.policyName}</b> <span className="mono small">{c.policyNumber}</span> · {c.claimType} · incident {date(c.incidentDate)}</p>
          <p>Claimed <b>{money(c.amount)}</b>{c.approvedAmount && <> · approved <b>{money(c.approvedAmount)}</b></>}</p>
          <blockquote>{c.description}</blockquote>
          {c.documents.map((d) => <div key={d.url}><a href={d.url} target="_blank" rel="noopener noreferrer">📎 {d.name}</a></div>)}
          <h3>Timeline</h3>
          <ClaimTimeline claim={c} />
          {c.status === 'SUBMITTED' && (
            <div className="form">
              <Field label="Note (optional)"><input value={text} onChange={(e) => setText(e.target.value)} /></Field>
              <div className="row-between">
                <button className="btn btn-danger" disabled={text.length < 10} title="Enter a reason of 10+ characters" onClick={() => act('reject', { reason: text })}>Reject</button>
                <button className="btn" onClick={() => act('review', text ? { note: text } : {})}>Start review</button>
              </div>
            </div>
          )}
          {c.status === 'UNDER_REVIEW' && (
            <div className="form">
              <div className="row">
                <Field label="Approved amount"><input type="number" min={1} max={c.amount} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={c.amount} /></Field>
                <Field label="Note / rejection reason"><input value={text} onChange={(e) => setText(e.target.value)} /></Field>
              </div>
              <div className="row-between">
                <button className="btn btn-danger" disabled={text.length < 10} onClick={() => act('reject', { reason: text })}>Reject</button>
                <button className="btn btn-accent" disabled={!amount} onClick={() => act('approve', { approvedAmount: Number(amount), ...(text ? { note: text } : {}) })}>Approve {amount && money(Number(amount))}</button>
              </div>
            </div>
          )}
        </>)}
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

export default function AdminClaims() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('SUBMITTED');
  const [selected, setSelected] = useState(null);
  const { data, error, loading, reload } = useApi(`/admin/claims${qs({ page, status })}`);
  return (
    <>
      <div className="row-between">
        <h1>Claims</h1>
        <div className="chips">{['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', ''].map((s) => <button key={s} className={`chip ${status === s ? 'active' : ''}`} onClick={() => { setStatus(s); setPage(1); }}>{s ? s.replace('_', ' ') : 'All'}</button>)}</div>
      </div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <table className="table">
          <thead><tr><th>Claim #</th><th>Policy</th><th>Type</th><th>Amount</th><th>Filed</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.items.map((c) => (
            <tr key={c.id}><td className="mono">{c.claimNumber}</td><td>{c.policyName}</td><td>{c.claimType}</td><td>{money(c.amount)}</td><td>{date(c.createdAt)}</td><td><Badge value={c.status} /></td><td><button className="btn btn-sm" onClick={() => setSelected(c.id)}>Open</button></td></tr>
          ))}{data?.items.length === 0 && <tr><td colSpan={7} className="muted">No claims in this queue.</td></tr>}</tbody>
        </table>
      )}
      <Pager data={data} page={page} setPage={setPage} />
      {selected && <ClaimReview id={selected} onClose={() => setSelected(null)} onChanged={reload} />}
    </>
  );
}
