// AI claim agent UI pieces shared by the customer claim pages and the admin review (CL-13, AD-12).
import { useState } from 'react';
import { api, money, date, openFile } from '../../api.js';
import { ErrorBox, Badge } from '../../components.jsx';

const DOC_LABELS = {
  ID_PROOF: 'Photo ID proof', DISCHARGE_SUMMARY: 'Discharge summary', HOSPITAL_BILL: 'Final hospital bill', PAYMENT_RECEIPT: 'Payment receipts',
  PRESCRIPTION: 'Doctor prescription', DIAGNOSTIC_REPORT: 'Diagnosis / investigation reports', PHARMACY_BILL: 'Pharmacy bills',
  DOCTOR_CERTIFICATE: "Specialist doctor's certificate", AMBULANCE_BILL: 'Ambulance bill', FIR_MLC: 'FIR / medico-legal certificate',
  CANCELLED_CHEQUE: 'Cancelled cheque', OTHER: 'Other document',
};
export const docLabel = (t) => DOC_LABELS[t] || t;

const FIELD_LABELS = {
  patientName: 'Patient', dateOfBirth: 'Date of birth', hospitalName: 'Hospital', doctorName: 'Doctor', admissionDate: 'Admitted',
  dischargeDate: 'Discharged', documentDate: 'Document date', diagnosisDate: 'Diagnosed on', diagnosis: 'Diagnosis', procedures: 'Procedure / treatment',
  billTotal: 'Bill total', idNumber: 'ID number', policyNumber: 'Policy number', accident: 'Accident',
};
const fmtField = (k, v) => (k === 'billTotal' ? money(v) : k === 'accident' ? (v ? 'Yes' : 'No') : /Date$|dateOfBirth/.test(k) ? date(v) : v);

const STATUS_ICON = { PASS: '✓', WARN: '!', FAIL: '✕', INFO: 'i' };
export function CheckList({ checks = [] }) {
  return (
    <ul className="check-list">
      {checks.map((c) => (
        <li key={c.id} className={`check-row check-${c.status.toLowerCase()}`}>
          <span className="check-icon" aria-label={c.status}>{STATUS_ICON[c.status]}</span>
          <div><b>{c.label}</b><p>{c.detail}</p></div>
        </li>
      ))}
    </ul>
  );
}

const DECISION = {
  ELIGIBLE: { cls: 'decision-ok', title: 'Looks eligible' },
  NOT_ELIGIBLE: { cls: 'decision-bad', title: 'Does not appear payable' },
  NEEDS_MORE_INFO: { cls: 'decision-warn', title: 'More information needed' },
};

/** Amount tier (1 standard · 2 senior · 3 medical board). */
export function TierBadge({ tier }) {
  if (!tier) return null;
  return <span className={`badge badge-tier-${tier.level}`} title={tier.reviewLevel}>Tier {tier.level} · {tier.label}</span>;
}

function ClaimHistory({ history }) {
  if (!history) return null;
  const prev = history.previousClaims || [];
  return (
    <div className="mini-card" style={{ marginTop: '.8rem' }}>
      <h4>Claim history</h4>
      <p className="small" style={{ marginTop: 0 }}>
        {prev.length === 0 ? 'No previous claims on record.' : `${prev.length} previous claim${prev.length > 1 ? 's' : ''}`}
        {history.monthsSinceLast !== null && history.monthsSinceLast !== undefined && prev.length > 0 && <> · last claim {history.monthsSinceLast} month{history.monthsSinceLast === 1 ? '' : 's'} ago</>}
      </p>
      {prev.length > 0 && (
        <div className="table-scroll"><table className="breakdown"><tbody>
          {prev.map((c) => (
            <tr key={c.claimNumber}><td><span className="mono small">{c.claimNumber}</span> <span className="muted small">{date(c.incidentDate)}</span></td><td>{money(c.amount)} <Badge value={c.status} /></td></tr>
          ))}
        </tbody></table></div>
      )}
      {history.rule && <p className="muted small">{history.rule}</p>}
    </div>
  );
}

const AREA_LABEL = { URBAN: 'Urban', SEMI_URBAN: 'Semi-urban', RURAL: 'Rural', UNKNOWN: 'Unknown' };

/** ADMIN ONLY: logistic approval model output. */
export function ApprovalModel({ model: m }) {
  if (!m) return null;
  const factors = [...(m.factors || [])].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, 6);
  return (
    <div className="model-card">
      <div className="row-between">
        <div className="model-head">
          <span className="muted small">Approval likelihood</span>
          <span className="model-prob">{Math.round((m.probability || 0) * 100)}%</span>
          <Badge value={m.band} />
        </div>
        <div className="row-between" style={{ gap: '.4rem' }}>
          <span className="muted small">Area</span><Badge value={m.areaType} />
        </div>
      </div>
      {factors.length > 0 && (
        <ul className="factor-list">
          {factors.map((f) => (
            <li key={f.feature}>
              <span>{f.label || f.feature}</span>
              <span className={f.effect >= 0 ? 'factor-pos' : 'factor-neg'}>{f.effect >= 0 ? '↑' : '↓'} {f.effect >= 0 ? '+' : ''}{Number(f.effect).toFixed(2)}</span>
            </li>
          ))}
        </ul>
      )}
      {m.note && <p className="small">{m.note}</p>}
      <p className="muted small" style={{ marginBottom: 0 }}>Advisory only — the decision comes from policy rules and the claims team.{m.modelVersion ? ` Model ${m.modelVersion}.` : ''}{m.areaType ? ` Area: ${AREA_LABEL[m.areaType] || m.areaType}.` : ''}</p>
    </div>
  );
}

/** The AI assessment: decision, explanation, estimated amount, every check, adjustments, (admin) concerns and policy wording. */
export function AssessmentPanel({ assessment: a, admin = false }) {
  if (!a) return null;
  const d = DECISION[a.decision] || DECISION.NEEDS_MORE_INFO;
  const checks = a.checks || [];
  return (
    <section className={`assessment ${d.cls}`}>
      <div className="row-between">
        <h3>AI assessment: {d.title}</h3>
        {a.decision === 'ELIGIBLE' && <div className="estimate"><span className="muted small">Estimated payable</span><b>{money(a.recommendedAmount)}</b></div>}
      </div>
      {a.tier && (
        <div className="assessment-meta"><TierBadge tier={a.tier} />{a.tier.reviewLevel && <span className="small muted">{a.tier.reviewLevel}</span>}</div>
      )}
      <p className="assessment-summary">{a.summary}</p>
      {a.adjustments?.length > 0 && <ul className="small">{a.adjustments.map((x) => <li key={x}>{x}</li>)}</ul>}
      {admin && a.concerns?.length > 0 && (
        <div className="alert alert-warn"><b>Points for the claims team</b><ul>{a.concerns.map((x) => <li key={x}>{x}</li>)}</ul></div>
      )}
      {admin && <ApprovalModel model={a.approvalModel} />}
      <ClaimHistory history={a.claimHistory} />
      <details open={admin || a.decision !== 'ELIGIBLE'}>
        <summary>Checks performed ({checks.length})</summary>
        <CheckList checks={checks} />
      </details>
      {a.policyEvidence?.length > 0 && (
        <details>
          <summary>Policy wording used ({a.policyEvidence.length})</summary>
          <div className="citations">{a.policyEvidence.map((p) => (
            <div key={p.n} className="citation" title={p.snippet}><span className="cite-chip">{p.n}</span><span><b>{p.fileName}</b> · page {p.pageNumber}{p.section ? ` · ${p.section}` : ''}<br /><span className="muted small">{String(p.snippet || '').slice(0, 220)}…</span></span></div>
          ))}</div>
        </details>
      )}
      <p className="muted small">Assessed {new Date(a.assessedAt).toLocaleString('en-IN')} by {a.engine}. The final decision is always made by the SecureLife claims team.</p>
    </section>
  );
}

/** One uploaded document with what the agent extracted from it. */
export function DocumentCard({ doc, filePath, onRemove }) {
  const [err, setErr] = useState(null);
  const a = doc.analysis || {};
  const fields = Object.entries(a.fields || {}).filter(([k, v]) => v !== null && v !== '' && !(k === 'accident' && !v));
  return (
    <div className={`doc-card ${a.typeMatches === false || a.coverageIssue ? 'doc-mismatch' : ''}`}>
      <div className="row-between">
        <div><b>{docLabel(doc.documentType)}</b> <span className="muted small">{doc.fileName} · {Math.ceil(doc.sizeBytes / 1024)} KB{doc.pageCount ? ` · ${doc.pageCount} page${doc.pageCount > 1 ? 's' : ''}` : ''}</span></div>
        <div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => openFile(filePath).catch(setErr)}>View</button>
          {onRemove && <button type="button" className="btn btn-ghost btn-sm" onClick={onRemove}>Remove</button>}
        </div>
      </div>
      <ErrorBox error={err} />
      {a.coverageIssue && <div className="alert alert-error" role="alert"><b>Not within your covered period.</b> {a.coverageIssue}{onRemove ? ' Remove it and upload the right document.' : ''}</div>}
      {a.status === 'NEEDS_MANUAL_REVIEW' && <p className="text-warn small">{a.summary}</p>}
      {a.typeMatches === false && <p className="text-warn small">This looks like a <b>{docLabel(a.detectedType)}</b>, not a {docLabel(doc.documentType).toLowerCase()}.</p>}
      {a.summary && a.status !== 'NEEDS_MANUAL_REVIEW' && <p className="small">{a.summary}</p>}
      {fields.length > 0 && (
        <dl className="fields-grid">{fields.map(([k, v]) => <div key={k}><dt>{FIELD_LABELS[k] || k}</dt><dd>{fmtField(k, v)}</dd></div>)}</dl>
      )}
      {a.redFlags?.filter((r) => r !== a.coverageIssue).length > 0 && <p className="text-danger small">Red flags: {a.redFlags.filter((r) => r !== a.coverageIssue).join(' · ')}</p>}
      <p className="muted small">Read by {a.analyzer}{a.confidence ? ` · confidence ${Math.round(a.confidence * 100)}%` : ''}</p>
    </div>
  );
}

/** Customer: the agent asks for each document; upload, see the extracted data, then run the assessment. */
export function DocumentCollector({ claim, onChange }) {
  const [busyType, setBusyType] = useState(null);
  const [err, setErr] = useState(null);
  const [assessing, setAssessing] = useState(false);
  const [extraType, setExtraType] = useState('OTHER');
  const upload = async (documentType, file) => {
    if (!file) return;
    setErr(null); setBusyType(documentType);
    try {
      const fd = new FormData();
      fd.append('documentType', documentType);
      fd.append('file', file);
      onChange(await api(`/claims/${claim.id}/documents`, { method: 'POST', body: fd }));
    } catch (e) { setErr(e); } finally { setBusyType(null); }
  };
  const remove = async (docId) => {
    setErr(null);
    try { onChange(await api(`/claims/${claim.id}/documents/${docId}`, { method: 'DELETE' })); } catch (e) { setErr(e); }
  };
  const assess = async () => {
    setErr(null); setAssessing(true);
    try { onChange(await api(`/claims/${claim.id}/assess`, { method: 'POST' })); } catch (e) { setErr(e); } finally { setAssessing(false); }
  };
  const missing = claim.requiredDocuments.filter((d) => d.required && !d.uploaded);
  const outOfPeriod = (claim.supportingDocuments || []).filter((d) => d.analysis?.coverageIssue); // BR-10
  const docsOf = (t) => claim.supportingDocuments.filter((d) => d.documentType === t);
  const listed = new Set(claim.requiredDocuments.map((d) => d.type));
  const others = claim.supportingDocuments.filter((d) => !listed.has(d.documentType));
  const Picker = ({ type, label }) => (
    <label className={`btn btn-sm ${busyType ? 'btn-ghost' : ''}`} aria-disabled={Boolean(busyType)}>
      {busyType === type ? 'Reading document…' : label}
      <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" hidden disabled={Boolean(busyType)}
        onChange={(e) => { upload(type, e.target.files[0]); e.target.value = ''; }} />
    </label>
  );
  return (
    <section className="agent">
      <div className="agent-bubble">
        <span className="agent-avatar" aria-hidden="true">AI</span>
        <div>
          <b>Claim agent</b>
          <p>{missing.length
            ? `Please upload your ${missing.map((d) => d.label.toLowerCase()).join(', ')}. I read each document as soon as you upload it and show you what I found.`
            : 'I have every required document. Add any recommended documents you have, check what I extracted below, then submit the claim for assessment.'}</p>
          <p className="muted small">PDF, JPG or PNG, up to 10 MB each. ID numbers are masked automatically.</p>
        </div>
      </div>
      <ErrorBox error={err} />
      <ol className="doc-checklist">
        {claim.requiredDocuments.map((d) => (
          <li key={d.type} className={d.uploaded ? 'done' : d.required ? 'todo' : 'optional'}>
            <div className="row-between">
              <div><span className="doc-state">{d.uploaded ? '✓' : d.required ? '•' : '○'}</span><b>{d.label}</b> {d.required ? <span className="badge badge-submitted">Required</span> : <span className="badge">Recommended</span>}</div>
              <Picker type={d.type} label={d.uploaded ? 'Add another' : 'Upload'} />
            </div>
            <p className="muted small">{d.hint}</p>
            {docsOf(d.type).map((doc) => <DocumentCard key={doc.id} doc={doc} filePath={`/claims/${claim.id}/documents/${doc.id}`} onRemove={() => remove(doc.id)} />)}
          </li>
        ))}
        <li className="optional">
          <div className="row-between">
            <div><b>Anything else?</b></div>
            <div className="row"><select value={extraType} onChange={(e) => setExtraType(e.target.value)}>{Object.keys(DOC_LABELS).map((t) => <option key={t} value={t}>{docLabel(t)}</option>)}</select><Picker type={extraType} label="Upload" /></div>
          </div>
          {others.map((doc) => <DocumentCard key={doc.id} doc={doc} filePath={`/claims/${claim.id}/documents/${doc.id}`} onRemove={() => remove(doc.id)} />)}
        </li>
      </ol>
      <button type="button" className="btn btn-accent btn-block" disabled={missing.length > 0 || outOfPeriod.length > 0 || assessing || Boolean(busyType)} onClick={assess}>
        {assessing ? 'Assessing your claim against the policy…' : outOfPeriod.length ? `Replace ${outOfPeriod.length} document${outOfPeriod.length > 1 ? 's' : ''} dated outside your covered period to continue` : missing.length ? `Upload ${missing.length} more required document${missing.length > 1 ? 's' : ''} to continue` : 'Submit for AI assessment'}
      </button>
    </section>
  );
}

/** Pre-check card shown before filing: the agent's review of the customer and the policy. */
export function PrecheckCard({ data }) {
  if (!data) return null;
  const { customer: c, policy: p } = data;
  return (
    <section className="agent">
      <div className="agent-bubble"><span className="agent-avatar" aria-hidden="true">AI</span><div><b>Claim agent</b><p>{data.agentMessage}</p></div></div>
      <div className="two-col">
        <div className="mini-card">
          <h4>Your details</h4>
          <table className="breakdown"><tbody>
            <tr><td>Name</td><td>{c.name}</td></tr>
            <tr><td>Date of birth</td><td>{c.dateOfBirth ? `${date(c.dateOfBirth)} (age ${c.age})` : '—'}</td></tr>
            <tr><td>Phone</td><td>{c.phone || '—'}</td></tr>
            <tr><td>Email</td><td>{c.email || '—'}</td></tr>
          </tbody></table>
        </div>
        <div className="mini-card">
          <h4>Policy</h4>
          <table className="breakdown"><tbody>
            <tr><td>Plan</td><td>{p.policyName} <Badge value={p.status} /></td></tr>
            <tr><td>Policy no.</td><td className="mono small">{p.policyNumber || '—'}</td></tr>
            <tr><td>Cover</td><td>{date(p.startDate)} – {date(p.endDate)}</td></tr>
            <tr><td>Remaining sum insured</td><td>{money(p.remainingSumInsured)} of {money(p.sumInsured)}</td></tr>
            {p.addOns?.length > 0 && <tr><td>Add-ons</td><td>{p.addOns.join(', ')}</td></tr>}
          </tbody></table>
        </div>
      </div>
      <CheckList checks={data.checks} />
      {data.requiredDocuments?.length > 0 && (
        <div className="mini-card">
          <h4>Documents I will ask for</h4>
          <ul className="ticks">{data.requiredDocuments.filter((d) => d.required).map((d) => <li key={d.type}><b>{d.label}</b> <span className="muted small">— {d.hint}</span></li>)}</ul>
          {data.requiredDocuments.some((d) => !d.required) && <p className="muted small">Also helpful: {data.requiredDocuments.filter((d) => !d.required).map((d) => d.label.toLowerCase()).join(', ')}.</p>}
        </div>
      )}
    </section>
  );
}
