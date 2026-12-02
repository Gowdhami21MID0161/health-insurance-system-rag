import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, money, date, dateTime } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge, Field } from '../../components.jsx';

export function Claims() {
  const { data, error, loading } = useApi('/claims');
  if (loading) return <Loading />;
  return (
    <>
      <div className="row-between"><h1>My claims</h1><Link className="btn" to="/claims/new">+ New claim</Link></div>
      <ErrorBox error={error} />
      {data?.length === 0 && <div className="card empty">No claims yet.</div>}
      {data?.length > 0 && (
        <table className="table">
          <thead><tr><th>Claim #</th><th>Policy</th><th>Type</th><th>Amount</th><th>Filed</th><th>Status</th><th /></tr></thead>
          <tbody>{data.map((c) => (
            <tr key={c.id}><td className="mono">{c.claimNumber}</td><td>{c.policyName}</td><td>{c.claimType.replace(/_/g, ' ')}</td><td>{money(c.amount)}</td><td>{date(c.createdAt)}</td><td><Badge value={c.status} /></td><td><Link to={`/claims/${c.id}`}>Track →</Link></td></tr>
          ))}</tbody>
        </table>
      )}
    </>
  );
}

export function NewClaim() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const purchases = useApi('/purchases?status=ACTIVE');
  const [form, setForm] = useState({ purchaseId: params.get('purchaseId') || '', claimType: 'HOSPITALIZATION', incidentDate: '', amount: '', description: '', docName: '', docUrl: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const body = { purchaseId: form.purchaseId, claimType: form.claimType, incidentDate: form.incidentDate, amount: Number(form.amount), description: form.description };
      if (form.docUrl) body.documents = [{ name: form.docName || 'Supporting document', url: form.docUrl }];
      const claim = await api('/claims', { method: 'POST', body });
      nav(`/claims/${claim.id}`);
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  if (purchases.loading) return <Loading />;
  if (!purchases.data?.length) return <div className="card empty">You need an active policy to file a claim. <Link to="/">Browse plans →</Link></div>;
  return (
    <div className="card narrow">
      <h1>File a claim</h1>
      <ErrorBox error={err} />
      <form className="form" onSubmit={submit}>
        <Field label="Policy"><select required value={form.purchaseId} onChange={set('purchaseId')}>
          <option value="">Select policy…</option>
          {purchases.data.map((p) => <option key={p.id} value={p.id}>{p.policyName} · {p.policyNumber} (SI {money(p.sumInsured)})</option>)}
        </select></Field>
        <div className="row">
          <Field label="Claim type"><select value={form.claimType} onChange={set('claimType')}>{['HOSPITALIZATION', 'DAY_CARE', 'PRE_POST_HOSPITALIZATION', 'MATERNITY', 'CRITICAL_ILLNESS', 'OPD', 'AMBULANCE', 'OTHER'].map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}</select></Field>
          <Field label="Incident date"><input type="date" required max={new Date().toISOString().slice(0, 10)} value={form.incidentDate} onChange={set('incidentDate')} /></Field>
          <Field label="Claim amount (₹)"><input type="number" min={1} required value={form.amount} onChange={set('amount')} /></Field>
        </div>
        <Field label="Treatment details" hint="Hospital name, diagnosis, admission/discharge dates (at least 20 characters)"><textarea required minLength={20} rows={5} value={form.description} onChange={set('description')} /></Field>
        <div className="row">
          <Field label="Document name (optional)"><input value={form.docName} onChange={set('docName')} placeholder="Hospital bill / discharge summary" /></Field>
          <Field label="Document link (https)"><input type="url" pattern="https://.*" value={form.docUrl} onChange={set('docUrl')} placeholder="https://…" /></Field>
        </div>
        <button className="btn btn-block" disabled={busy}>{busy ? 'Submitting…' : 'Submit claim'}</button>
      </form>
    </div>
  );
}

export function ClaimTimeline({ claim }) {
  return (
    <ol className="timeline">
      {claim.timeline.map((t, i) => (
        <li key={i}><Badge value={t.status} /><div><b>{dateTime(t.at)}</b>{t.note && <p>{t.note}</p>}<span className="muted small">by {t.actorRole === 'ADMIN' ? 'Claims team' : 'You'}</span></div></li>
      ))}
    </ol>
  );
}

export function ClaimDetail() {
  const { id } = useParams();
  const { data: c, error, loading } = useApi(`/claims/${id}`);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const steps = ['SUBMITTED', 'UNDER_REVIEW', c.status === 'REJECTED' ? 'REJECTED' : 'APPROVED'];
  const idx = steps.indexOf(c.status);
  return (
    <div className="detail">
      <section className="card">
        <div className="row-between"><h1 className="mono">{c.claimNumber}</h1><Badge value={c.status} /></div>
        <div className="stepper">{steps.map((s, i) => <div key={s} className={`step ${i <= idx ? 'done' : ''} ${s === 'REJECTED' ? 'bad' : ''}`}>{s.replace('_', ' ')}</div>)}</div>
        {c.status === 'APPROVED' && <div className="alert alert-ok">Approved for {money(c.approvedAmount)}. Settlement within 7 working days.</div>}
        {c.status === 'REJECTED' && <div className="alert alert-error">Rejected: {c.rejectionReason}</div>}
        <h3>Timeline</h3>
        <ClaimTimeline claim={c} />
      </section>
      <aside className="card">
        <h2>Details</h2>
        <table className="breakdown"><tbody>
          <tr><td>Policy</td><td>{c.policyName}<br /><span className="mono small">{c.policyNumber}</span></td></tr>
          <tr><td>Type</td><td>{c.claimType}</td></tr>
          <tr><td>Incident</td><td>{date(c.incidentDate)}</td></tr>
          <tr><td>Claimed</td><td>{money(c.amount)}</td></tr>
        </tbody></table>
        <p>{c.description}</p>
        {c.documents?.map((d) => <a key={d.url} href={d.url} target="_blank" rel="noopener noreferrer">📎 {d.name}</a>)}
      </aside>
    </div>
  );
}
