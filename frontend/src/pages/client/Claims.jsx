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

/** BR-10: the dates a claim may use: from the policy start to today (or the policy end, if earlier). */
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-12-05' -> '05 Dec 2026' (spelled-out month, so day and month are never confused). */
const dmy = (s) => { if (!s) return '—'; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${d} ${MONTHS[Number(m) - 1]} ${y}`; };
const addDays = (s, n) => ymd(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 86_400_000));
export function coverageRange(purchase) {
  const today = ymd(new Date());
  if (!purchase?.startDate) return { min: undefined, max: today };
  const end = ymd(purchase.endDate);
  return { min: ymd(purchase.startDate), max: end < today ? end : today };
}
export function coverageError(value, purchase) {
  if (!value) return null;
  const { min, max } = coverageRange(purchase);
  if (value > ymd(new Date())) return 'The incident date cannot be in the future.';
  if (min && value < min) return `${dmy(value)} is before your cover started on ${dmy(min)}. Your cover: ${dmy(min)} to ${dmy(ymd(purchase.endDate))}. Treatment before the policy started is not covered.`;
  if (min && value > max) return `${dmy(value)} is after your cover ended on ${dmy(ymd(purchase.endDate))}.`;
  return null;
}
function DateError({ message }) {
  return message ? <div className="alert alert-error" role="alert" style={{ marginTop: '.25rem' }}>{message}</div> : null;
}

/**
 * Display only - the AI assessment (domain/assessment.js PLAN_RULES) stays the authority.
 * From which date this kind of claim is paid on this policy.
 */
function waitingRule(claim, purchase) {
  const start = ymd(purchase.startDate);
  if (purchase.category === 'CRITICAL_ILLNESS') return { from: addDays(start, 90), label: 'Critical illness: diagnosis on or after', note: 'and it is paid once 30 days have passed since the diagnosis (survival period).' };
  if (claim.claimType === 'MATERNITY') return { from: addDays(start, 270), label: 'Maternity: delivery on or after', note: 'with the Maternity add-on on Family Health Floater.' };
  return { from: addDays(start, 30), label: 'Illness: treatment on or after', note: `Accidents are covered from day 1 (${dmy(start)}).`, accidentFrom: start };
}

const DOC_DATE_FIELDS = [['admissionDate', 'Admitted', true], ['diagnosisDate', 'Diagnosed', true], ['dischargeDate', 'Discharged', false], ['documentDate', 'Document date', false]];

/** BR-10: every date that matters for this claim, side by side, each marked covered or not. */
function DatesPanel({ claim, purchase, onChange, onEdit }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  if (!purchase) return null;
  const today = ymd(new Date());
  const start = ymd(purchase.startDate);
  const end = ymd(purchase.endDate);
  const wait = waitingRule(claim, purchase);
  const accident = (claim.supportingDocuments || []).some((d) => d.analysis?.fields?.accident) || /accident|injur|fractur|fell|fall/i.test(claim.description || '');
  const status = (v, treatment) => {
    if (v > today) return ['bad', 'in the future'];
    if (v < start) return ['bad', `before your cover started (${dmy(start)})`];
    if (v > end) return ['bad', `after your cover ended (${dmy(end)})`];
    if (treatment && v < wait.from && !(accident && wait.accidentFrom)) return ['warn', `covered period, but before ${dmy(wait.from)} (waiting period)`];
    return ['ok', 'covered'];
  };
  const rows = [];
  (claim.supportingDocuments || []).forEach((d) => {
    const f = d.analysis?.fields || {};
    DOC_DATE_FIELDS.forEach(([k, label, treatment]) => { if (f[k]) rows.push({ doc: d, label, value: ymd(f[k]), treatment }); });
  });
  const treatmentDates = [...new Set(rows.filter((r) => r.treatment).map((r) => r.value))];
  const incident = ymd(claim.incidentDate);
  const docDate = treatmentDates[0];
  const canUseDocDate = claim.status === 'DOCUMENTS_PENDING' && docDate && docDate !== incident && status(docDate, false)[0] !== 'bad';
  const useDocDate = async () => {
    setBusy(true); setErr(null);
    try { onChange(await api(`/claims/${claim.id}`, { method: 'PATCH', body: { incidentDate: docDate } })); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const Mark = ({ s }) => <span className={s[0] === 'ok' ? 'text-ok' : s[0] === 'warn' ? 'text-warn' : 'text-danger'}><b>{s[0] === 'ok' ? '✓' : s[0] === 'warn' ? '⚠' : '✗'}</b> {s[1]}</span>;
  const incidentStatus = status(incident, true);
  const anyBad = rows.some((r) => r.treatment && status(r.value, true)[0] === 'bad') || incidentStatus[0] === 'bad';
  const waitingBlocks = wait.from > today && !(accident && wait.accidentFrom);
  return (
    <div className="card" style={{ margin: '1rem 0' }}>
      <h3 style={{ marginTop: 0 }}>Dates check</h3>
      <table className="breakdown"><tbody>
        <tr><td><b>Your cover</b></td><td>{dmy(start)} to {dmy(end)}</td></tr>
        <tr><td><b>{wait.label}</b></td><td>{dmy(wait.from)} <span className="muted small">{wait.note}</span></td></tr>
        <tr><td><b>Claim incident date</b></td><td>{dmy(incident)} <Mark s={incidentStatus} />
          {claim.status === 'DOCUMENTS_PENDING' && onEdit && <> <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit}>Change</button></>}
          {canUseDocDate && <> <button type="button" className="btn btn-sm" disabled={busy} onClick={useDocDate}>Use {dmy(docDate)} from my documents</button></>}
        </td></tr>
        {rows.map((r, i) => (
          <tr key={i}><td>{r.label} <span className="muted small">({r.doc.fileName})</span></td><td>{dmy(r.value)} {r.treatment ? <Mark s={status(r.value, true)} /> : <span className="muted small">for information</span>}</td></tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={2} className="muted">No dates read from your documents yet. Upload them below.</td></tr>}
      </tbody></table>
      <ErrorBox error={err} />
      {treatmentDates.length > 0 && !treatmentDates.includes(incident) && <div className="alert alert-warn">Your claim says {dmy(incident)} but your documents say {treatmentDates.map(dmy).join(' / ')}. The AI uses the dates on the documents, so make them match.</div>}
      {anyBad && <div className="alert alert-error"><b>Fix before submitting:</b> a date marked ✗ is outside your cover. Changing the claim date cannot change what the hospital documents say - remove those documents and upload ones for treatment between {dmy(start)} and {dmy(today < end ? today : end)}.</div>}
      {!anyBad && waitingBlocks && <div className="alert alert-warn"><b>Heads up:</b> on this policy, {claim.claimType === 'CRITICAL_ILLNESS' || purchase.category === 'CRITICAL_ILLNESS' ? 'critical illness' : claim.claimType === 'MATERNITY' ? 'maternity' : 'illness'} claims are paid for {claim.claimType === 'CRITICAL_ILLNESS' || purchase.category === 'CRITICAL_ILLNESS' ? 'diagnoses' : 'treatment'} from {dmy(wait.from)}. Before that date the AI will find it not payable{wait.accidentFrom ? ', unless it was an accident' : ''}. You can still submit and edit it again later.</div>}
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
    e.preventDefault();
    const bad = coverageError(form.incidentDate, purchases.data?.find((p) => p.id === form.purchaseId));
    if (bad) { setErr(new Error(bad)); return; }
    setBusy(true); setErr(null);
    try {
      const claim = await api('/claims', { method: 'POST', body: { purchaseId: form.purchaseId, claimType: form.claimType, incidentDate: form.incidentDate, amount: Number(form.amount), description: form.description } });
      nav(`/claims/${claim.id}`);
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  if (purchases.loading) return <Loading />;
  if (!purchases.data?.length) return <div className="card empty">You need an active policy to file a claim. <Link to="/">Browse plans →</Link></div>;
  const canFile = pre.data?.eligibleToFile;
  const purchase = purchases.data.find((p) => p.id === form.purchaseId);
  const range = coverageRange(purchase);
  const dateErr = coverageError(form.incidentDate, purchase);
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
            <Field label="Incident / admission date" hint={range.min ? `Your cover: ${dmy(range.min)} to ${dmy(ymd(purchase.endDate))}. Use the admission or diagnosis date printed on your hospital documents.` : undefined}><input type="date" required min={range.min} max={range.max} value={form.incidentDate} onChange={set('incidentDate')} /><DateError message={dateErr} /></Field>
            <Field label="Claim amount (₹)"><input type="number" min={1} required value={form.amount} onChange={set('amount')} /></Field>
          </div>
          <Field label="What happened?" hint="Hospital, diagnosis or injury, how it happened, admission and discharge dates (at least 20 characters)"><textarea required minLength={20} rows={5} value={form.description} onChange={set('description')} /></Field>
          <button className="btn btn-block" disabled={busy || Boolean(dateErr)}>{busy ? 'Opening claim…' : 'Continue to documents →'}</button>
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

const MAX_REOPENS = 3; // BR-32

/**
 * BR-32: reopen a claim to edit it - after a rejection ("Fix and resubmit"), or before the claims team starts
 * reviewing a submitted claim ("Go back and edit"). At most 3 times per claim.
 */
function ReopenPanel({ claim, onChange }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const left = MAX_REOPENS - (claim.reopenCount || 0);
  const rejected = claim.status === 'REJECTED';
  const notPayable = claim.aiAssessment?.decision === 'NOT_ELIGIBLE';
  const reopen = async () => {
    setBusy(true); setErr(null);
    try { onChange(await api(`/claims/${claim.id}/reopen`, { method: 'POST' })); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className={`alert ${rejected ? 'alert-error' : notPayable ? 'alert-warn' : 'alert-info'}`}>
      {rejected ? <><b>Rejected by the claims team:</b> {claim.rejectionReason}</>
        : <><b>Waiting for the claims team.</b> {notPayable ? 'The AI found this claim not payable. ' : ''}Until they start reviewing it you can take it back to change the details or documents.</>}
      {left > 0 ? (
        <>
          <p style={{ margin: '.5rem 0' }}>The claim goes back to Documents, you edit it, then run the AI assessment again to resubmit. {left === 1 ? 'This is your last reopen.' : `You can do this ${left} more times.`}</p>
          <ErrorBox error={err} />
          <button className={`btn ${rejected || notPayable ? '' : 'btn-ghost btn-sm'}`} disabled={busy} onClick={reopen}>{busy ? 'Opening…' : rejected ? 'Fix and resubmit' : 'Go back and edit'}</button>
        </>
      ) : <p style={{ margin: '.5rem 0 0' }}>This claim was already reopened {MAX_REOPENS} times. Please file a new claim or contact support.</p>}
    </div>
  );
}

/** BR-32: edit the claim details while the claim is DOCUMENTS_PENDING. */
function EditClaimDetails({ claim, onChange, onDone, inline = false }) {
  const [form, setForm] = useState({
    claimType: claim.claimType, incidentDate: String(claim.incidentDate).slice(0, 10), amount: String(claim.amount), description: claim.description,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [saved, setSaved] = useState(false);
  const set = (k) => (e) => { setSaved(false); setForm({ ...form, [k]: e.target.value }); };
  const docDate = documentTreatmentDate(claim);
  const billTotal = docBillTotal(claim);
  const purchases = useApi('/purchases?status=ACTIVE');
  const purchase = purchases.data?.find((p) => p.id === claim.purchaseId);
  const range = coverageRange(purchase);
  const dateErr = coverageError(form.incidentDate, purchase);
  const docDateErr = docDate && coverageError(ymd(docDate), purchase) ? `Your documents show treatment on ${dmy(ymd(docDate))}, which is outside your cover (${purchase ? `${dmy(ymd(purchase.startDate))} to ${dmy(ymd(purchase.endDate))}` : ''}). Changing this date will not help: remove those documents and upload documents for treatment within your cover.` : null;
  const save = async (e) => {
    e.preventDefault();
    if (dateErr) { setErr(new Error(dateErr)); return; }
    setBusy(true); setErr(null); setSaved(false);
    try {
      onChange(await api(`/claims/${claim.id}`, { method: 'PATCH', body: { claimType: form.claimType, incidentDate: form.incidentDate, amount: Number(form.amount), description: form.description.trim() } }));
      setSaved(true);
      if (!inline) onDone();
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <form className="form" onSubmit={save}>
      <ErrorBox error={err} />
      <Field label="Claim type"><select value={form.claimType} onChange={set('claimType')}>{CLAIM_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}</select></Field>
      <Field label="Incident / admission date" hint={`${purchase ? `Your cover: ${dmy(range.min)} to ${dmy(ymd(purchase.endDate))}. ` : ''}${docDate ? `Your documents show treatment on ${dmy(ymd(docDate))}; this date must match them.` : ''}` || undefined}><input type="date" required min={range.min} max={range.max} value={form.incidentDate} onChange={set('incidentDate')} /><DateError message={dateErr || docDateErr} /></Field>
      <Field label="Claim amount (₹)" hint={billTotal ? `Your hospital bill total is ${money(billTotal)}.` : undefined}><input type="number" min={1} required value={form.amount} onChange={set('amount')} /></Field>
      <Field label="What happened?"><textarea rows={4} minLength={20} maxLength={5000} required value={form.description} onChange={set('description')} /></Field>
      {saved && <div className="alert alert-ok">Saved. Now check your documents below, then press <b>Run AI assessment</b> to resubmit.</div>}
      <div className="row-between">
        {inline ? <span /> : <button type="button" className="btn btn-ghost" onClick={onDone} disabled={busy}>Cancel</button>}
        <button className="btn" disabled={busy || Boolean(dateErr)}>{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  );
}

const fieldsOf = (claim) => (claim.supportingDocuments || []).map((d) => d.analysis?.fields || {});
function documentTreatmentDate(claim) {
  const f = fieldsOf(claim).find((x) => x.admissionDate || x.diagnosisDate || x.documentDate);
  return f ? (f.admissionDate || f.diagnosisDate || f.documentDate) : null;
}
const docBillTotal = (claim) => fieldsOf(claim).map((x) => x.billTotal).find((v) => v > 0) || null;

// Where each AI check is fixed (BR-32): 'details' = claim form, 'documents' = re-upload, 'none' = editing cannot change it.
const FIX_WHERE = {
  BILL_AMOUNT: 'details', SUM_INSURED: 'details', AMOUNT_TIER: 'details', DEDUCTIBLE: 'details', PLAN_COVER: 'details', PROFILE: 'details',
  REQUIRED_DOCUMENTS: 'documents', DOCUMENT_TYPES: 'documents', READABILITY: 'documents', IDENTITY: 'documents', IDENTITY_CONSISTENCY: 'documents',
  DATE_OF_BIRTH: 'documents', DATES: 'documents', COVERAGE_PERIOD: 'documents', SUBMISSION_WINDOW: 'documents',
  WAITING_PERIOD: 'none', CI_WAITING: 'none', MATERNITY_WAITING: 'none', SURVIVAL_PERIOD: 'none', SPECIFIC_ILLNESS: 'none',
  EXCLUSIONS: 'none', CLAIM_HISTORY: 'none', POLICY_STATUS: 'none', KYC: 'none', ACCOUNT: 'none',
};
const FIX_LABEL = { details: 'Fix in: claim details', documents: 'Fix in: documents', none: 'Cannot be fixed by editing' };
const FIX_HELP = {
  details: 'Change it in the form below and save.',
  documents: 'Remove the wrong document below and upload the correct one. Dates, names and bill totals are read from your documents, not from the form.',
  none: 'This depends on your policy (for example how long you have had it), so editing the claim cannot change it. Only if this was really an accident, say so in the description and make sure the discharge summary shows it.',
};

/** BR-32: the fix screen shown after a rejected claim is reopened. */
function FixPanel({ claim, onChange }) {
  useEffect(() => { document.getElementById('fix-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, []);
  const issues = claim.previousIssues || [];
  const blocking = issues.filter((i) => i.status === 'FAIL');
  const unfixable = blocking.length > 0 && blocking.every((i) => FIX_WHERE[i.id] === 'none' || i.id === 'COVERAGE_PERIOD');
  return (
    <div id="fix-panel" className="card" style={{ margin: '1rem 0', borderColor: 'var(--warn)' }}>
      <h2 style={{ marginTop: 0 }}>Fix and resubmit this claim</h2>
      {claim.rejectionReason ? <p><b>Claims team's reason:</b> {claim.rejectionReason}</p> : <p>You took this claim back to edit it before the claims team review.</p>}
      <h3>1. What needs fixing</h3>
      {issues.length === 0 && <p className="muted">No saved check results for this claim. Fix what the claims team asked for, then run the AI assessment to see the result.</p>}
      {issues.map((i) => {
        const where = FIX_WHERE[i.id] || 'documents';
        return (
          <div key={i.id} className={`alert ${where === 'none' ? 'alert-error' : 'alert-warn'}`} style={{ marginBottom: '.5rem' }}>
            <b>{i.label}:</b> {i.detail}
            <div className="small" style={{ marginTop: '.25rem' }}><b>{FIX_LABEL[where]}.</b> {FIX_HELP[where]}</div>
          </div>
        );
      })}
      {unfixable && (
        <div className="alert alert-error">
          <b>Resubmitting will most likely give the same result.</b> These problems come from the policy dates and waiting periods, not from the claim form. Treatment before the policy started, or an illness inside the waiting period, cannot be covered on this policy. You can still resubmit if you want the claims team to look again.
        </div>
      )}
      <h3>2. Correct the claim details</h3>
      <EditClaimDetails claim={claim} onChange={onChange} onDone={() => {}} inline />
      <h3>3. Check your documents, then run the AI assessment</h3>
      <p className="muted">In the documents section below, remove a wrong file and upload the right one, then press <b>Run AI assessment</b>. That sends the claim back to the claims team.</p>
    </div>
  );
}

export function ClaimDetail() {
  const { id } = useParams();
  const [editing, setEditing] = useState(false);
  const { data, error, loading } = useApi(`/claims/${id}`);
  const [claim, setClaim] = useState(null);
  const purchases = useApi('/purchases');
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
        {(c.status === 'REJECTED' || c.status === 'SUBMITTED') && <ReopenPanel claim={c} onChange={(x) => { setClaim(x); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />}
        {c.status === 'DOCUMENTS_PENDING' && c.reopenCount > 0 && <FixPanel claim={c} onChange={setClaim} />}
        <DatesPanel claim={c} purchase={purchases.data?.find((p) => p.id === c.purchaseId)} onChange={setClaim} onEdit={c.reopenCount ? () => document.getElementById('fix-panel')?.scrollIntoView({ behavior: 'smooth' }) : () => setEditing(true)} />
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
        <div className="row-between">
          <h2>Details</h2>
          {c.status === 'DOCUMENTS_PENDING' && !c.reopenCount && !editing && <button className="btn btn-sm btn-ghost" onClick={() => setEditing(true)}>Edit details</button>}
        </div>
        {editing && c.status === 'DOCUMENTS_PENDING' ? <EditClaimDetails claim={c} onChange={setClaim} onDone={() => setEditing(false)} /> : (<>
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
        </>)}
      </aside>
    </div>
  );
}
