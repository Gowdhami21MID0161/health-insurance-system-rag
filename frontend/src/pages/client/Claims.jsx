import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, money, date, dateTime } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge, Field, KycCallout, useMe } from '../../components.jsx';
import { PrecheckCard, DocumentCollector, AssessmentPanel, DocumentCard, TierBadge } from './ClaimAgent.jsx';

export function TierInfo() {
  return (
    <div className="alert alert-info">
      <b>Amount tiers decide the level of review and the documents we ask for</b>
      <div className="tier-info">
        <div><b>Up to ₹1,00,000</b>Standard review</div>
        <div><b>₹1,00,001 – ₹5,00,000</b>Senior review + investigation reports</div>
        <div><b>Above ₹5,00,000</b>Medical-board review + investigation reports, specialist certificate and cancelled cheque</div>
      </div>
    </div>
  );
}

const CLAIM_TYPES = ['HOSPITALIZATION', 'DAY_CARE', 'PRE_POST_HOSPITALIZATION', 'MATERNITY', 'CRITICAL_ILLNESS', 'OPD', 'AMBULANCE', 'OTHER'];

export function Claims() {
  const { data, error, loading } = useApi('/claims');
  const me = useMe();
  if (loading) return <Loading />;
  return (
    <>
      <div className="page-head"><div><h1>My claims</h1><p>Track the status of every claim you have filed.</p></div><Link className="btn" to="/claims/new">+ New claim</Link></div>
      <KycCallout me={me.data} />
      <ErrorBox error={error} />
      {data?.length === 0 && <div className="card empty">No claims yet.</div>}
      {data?.length > 0 && (
        <div className="table-scroll"><table className="table">
          <thead><tr><th>Claim #</th><th>Policy</th><th>Type</th><th>Amount</th><th>Filed</th><th>Status</th><th>AI check</th><th /></tr></thead>
          <tbody>{data.map((c) => (
            <tr key={c.id}>
              <td className="mono">{c.claimNumber}</td><td>{c.policyName}</td><td>{c.claimType.replace(/_/g, ' ')}</td><td>{money(c.amount)}</td><td>{date(c.createdAt)}</td>
              <td><Badge value={c.status} /></td><td>{c.aiAssessment ? <Badge value={c.aiAssessment.decision} /> : <span className="muted small">—</span>}</td>
              <td><Link to={`/claims/${c.id}`}>{c.status === 'DOCUMENTS_PENDING' ? 'Add documents →' : 'Track →'}</Link></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  );
}

/** Step 1: pick a policy, the claim agent reviews you and the policy. Step 2: claim details. Then the claim page collects documents. */
export function NewClaim() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const purchases = useApi('/purchases?status=ACTIVE');
  const me = useMe();
  const [form, setForm] = useState({ purchaseId: params.get('purchaseId') || '', claimType: 'HOSPITALIZATION', incidentDate: '', amount: '', description: '' });
  const [pre, setPre] = useState({ data: null, error: null, loading: false });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    if (!form.purchaseId) { setPre({ data: null, error: null, loading: false }); return; }
    setPre((p) => ({ ...p, loading: true }));
    api(`/claims/precheck?purchaseId=${form.purchaseId}&claimType=${form.claimType}`)
      .then((data) => setPre({ data, error: null, loading: false }))
      .catch((error) => setPre({ data: null, error, loading: false }));
  }, [form.purchaseId, form.claimType]);

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const claim = await api('/claims', { method: 'POST', body: { purchaseId: form.purchaseId, claimType: form.claimType, incidentDate: form.incidentDate, amount: Number(form.amount), description: form.description } });
      nav(`/claims/${claim.id}`);
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  if (purchases.loading) return <Loading />;
  if (!purchases.data?.length) return <div className="card empty">You need an active policy to file a claim. <Link to="/">Browse plans →</Link></div>;
  const canFile = pre.data?.eligibleToFile;
  return (
    <div className="narrow">
      <h1>File a claim</h1>
      <KycCallout me={me.data} />
      <TierInfo />
      <div className="stepper"><div className="step done">1. Policy check</div><div className={`step ${form.purchaseId ? 'done' : ''}`}>2. Claim details</div><div className="step">3. Documents</div><div className="step">4. AI assessment</div></div>
      <div className="card form" style={{ marginTop: '1rem' }}>
        <Field label="Which policy is this claim for?"><select required value={form.purchaseId} onChange={set('purchaseId')}>
          <option value="">Select policy…</option>
          {purchases.data.map((p) => <option key={p.id} value={p.id}>{p.policyName} · {p.policyNumber} (SI {money(p.sumInsured)})</option>)}
        </select></Field>
        <Field label="Claim type"><select value={form.claimType} onChange={set('claimType')}>{CLAIM_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}</select></Field>
        {pre.loading && <p className="muted">The claim agent is checking your details and policy…</p>}
        <ErrorBox error={pre.error} />
        <PrecheckCard data={pre.data} />
      </div>
      {canFile && (
        <form className="card form" onSubmit={submit} style={{ marginTop: '1rem' }}>
          <h2>Claim details</h2>
          <ErrorBox error={err} />
          <div className="row">
            <Field label="Incident / admission date"><input type="date" required max={new Date().toISOString().slice(0, 10)} value={form.incidentDate} onChange={set('incidentDate')} /></Field>
            <Field label="Claim amount (₹)"><input type="number" min={1} required value={form.amount} onChange={set('amount')} /></Field>
          </div>
          <Field label="What happened?" hint="Hospital, diagnosis or injury, how it happened, admission and discharge dates (at least 20 characters)"><textarea required minLength={20} rows={5} value={form.description} onChange={set('description')} /></Field>
          <button className="btn btn-block" disabled={busy}>{busy ? 'Opening claim…' : 'Continue to documents →'}</button>
        </form>
      )}
    </div>
  );
}

export function ClaimTimeline({ claim }) {
  const who = (r) => (r === 'ADMIN' ? 'Claims team' : r === 'AI_AGENT' ? 'Claim agent (AI)' : 'You');
  return (
    <ol className="timeline">
      {claim.timeline.map((t, i) => (
        <li key={i}><Badge value={t.status} /><div><b>{dateTime(t.at)}</b>{t.note && <p>{t.note}</p>}<span className="muted small">by {who(t.actorRole)}</span></div></li>
      ))}
    </ol>
  );
}

export function ClaimDetail() {
  const { id } = useParams();
  const { data, error, loading } = useApi(`/claims/${id}`);
  const [claim, setClaim] = useState(null);
  useEffect(() => { if (data) setClaim(data); }, [data]);
  if (loading && !claim) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!claim) return null;
  const c = claim;
  const steps = ['DOCUMENTS_PENDING', 'SUBMITTED', 'UNDER_REVIEW', c.status === 'REJECTED' ? 'REJECTED' : 'APPROVED'];
  const idx = steps.indexOf(c.status);
  return (
    <div className="detail">
      <section className="card">
        <div className="row-between"><h1 className="mono">{c.claimNumber}</h1><div><TierBadge tier={c.aiAssessment?.tier} /><Badge value={c.status} /></div></div>
        <div className="stepper">{steps.map((s, i) => <div key={s} className={`step ${i <= idx ? 'done' : ''} ${s === 'REJECTED' ? 'bad' : ''}`}>{s === 'DOCUMENTS_PENDING' ? 'DOCUMENTS' : s.replace('_', ' ')}</div>)}</div>
        {c.status === 'APPROVED' && <div className="alert alert-ok">Approved for {money(c.approvedAmount)}. Settlement within 7 working days.</div>}
        {c.status === 'REJECTED' && <div className="alert alert-error">Rejected: {c.rejectionReason}</div>}
        <AssessmentPanel assessment={c.aiAssessment} />
        {c.status === 'DOCUMENTS_PENDING' && <DocumentCollector claim={c} onChange={setClaim} />}
        {c.status !== 'DOCUMENTS_PENDING' && c.supportingDocuments?.length > 0 && (
          <>
            <h3>Your documents</h3>
            {c.supportingDocuments.map((d) => <DocumentCard key={d.id} doc={d} filePath={`/claims/${c.id}/documents/${d.id}`} />)}
          </>
        )}
        <h3>Timeline</h3>
        <ClaimTimeline claim={c} />
      </section>
      <aside className="card sticky">
        <h2>Details</h2>
        <table className="breakdown"><tbody>
          <tr><td>Policy</td><td>{c.policyName}<br /><span className="mono small">{c.policyNumber}</span></td></tr>
          <tr><td>Type</td><td>{c.claimType.replace(/_/g, ' ')}</td></tr>
          <tr><td>Incident</td><td>{date(c.incidentDate)}</td></tr>
          <tr><td>Claimed</td><td>{money(c.amount)}</td></tr>
          {c.aiAssessment?.decision === 'ELIGIBLE' && <tr><td>AI estimate</td><td>{money(c.aiAssessment.recommendedAmount)}</td></tr>}
          {c.approvedAmount && <tr><td>Approved</td><td>{money(c.approvedAmount)}</td></tr>}
        </tbody></table>
        <p>{c.description}</p>
        {c.documents?.map((d) => <div key={d.url}><a href={d.url} target="_blank" rel="noopener noreferrer">{d.name}</a></div>)}
      </aside>
    </div>
  );
}
