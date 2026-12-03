// KYC: customer page plus pieces shared with the admin KYC review panel.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, date, dateTime, openFile } from '../../api.js';
import { useApi, ErrorBox, Loading, Field, Badge } from '../../components.jsx';
import { CheckList } from './ClaimAgent.jsx';

export const KYC_DOC_TYPES = {
  AADHAAR: { label: 'Aadhaar card', proves: 'Identity + address', hint: 'Front and back of your Aadhaar card or e-Aadhaar PDF. The number is masked automatically.' },
  PAN: { label: 'PAN card', proves: 'Identity', hint: 'Your Permanent Account Number card. Proves identity only.' },
  PASSPORT: { label: 'Passport', proves: 'Identity + address', hint: 'Photo page and the last page showing your address.' },
  VOTER_ID: { label: 'Voter ID (EPIC)', proves: 'Identity + address', hint: 'Election Commission photo identity card, both sides.' },
  DRIVING_LICENCE: { label: 'Driving licence', proves: 'Identity + address', hint: 'A valid driving licence showing your photo and address.' },
  ADDRESS_PROOF: { label: 'Other address proof', proves: 'Address', hint: 'Utility bill, bank statement or rent agreement issued in the last 3 months.' },
};
export const kycDocLabel = (t) => KYC_DOC_TYPES[t]?.label || String(t || '').replace(/_/g, ' ');

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png'];
const EXTRACTED_LABELS = { name: 'Name', dateOfBirth: 'Date of birth', address: 'Address', city: 'City', pincode: 'PIN code', issuer: 'Issuer', documentDate: 'Document date' };

export function kycTone(status) {
  if (status === 'VERIFIED') return 'ok';
  if (status === 'REJECTED') return 'bad';
  return 'warn';
}

const BANNER_TITLE = {
  VERIFIED: 'KYC verified and approved',
  PENDING: 'KYC in progress — action needed',
  MANUAL_REVIEW: 'KYC under manual review',
  AWAITING_APPROVAL: 'Documents verified — waiting for KYC team approval',
  REJECTED: 'KYC rejected — action needed',
  NOT_STARTED: 'KYC not started — action needed',
};

export function KycBanner({ kyc, admin = false }) {
  const status = kyc?.status || 'NOT_STARTED';
  return (
    <div className={`kyc-banner ${kycTone(status)}`} role="status">
      <div>
        <h2>{BANNER_TITLE[status] || status}</h2>
        <p>{kyc?.summary || (admin ? 'No KYC information yet.' : 'Upload an identity document and an address document to get verified.')}</p>
        {kyc?.verifiedAt && <p className="small">Verified on {dateTime(kyc.verifiedAt)}</p>}
        {kyc?.reviewNote && <p className="small"><b>Reviewer note:</b> {kyc.reviewNote}</p>}
      </div>
      <div className="row-between" style={{ gap: '.4rem' }}>
        <Badge value={status} />
        {kyc?.areaType && <Badge value={kyc.areaType} />}
      </div>
    </div>
  );
}

export function RequirementList({ requirements = [] }) {
  if (!requirements.length) return null;
  return (
    <ul className="req-list">
      {requirements.map((r) => (
        <li key={r.key} className={`check-row ${r.satisfied ? 'check-pass' : 'check-warn'}`}>
          <span className="check-icon" aria-label={r.satisfied ? 'Satisfied' : 'Missing'}>{r.satisfied ? '✓' : '!'}</span>
          <div><b>{r.label}</b><p className="muted small" style={{ margin: 0 }}>{r.satisfied ? `Satisfied by ${kycDocLabel(r.satisfiedBy) || 'an uploaded document'}` : 'Not yet provided'}</p></div>
        </li>
      ))}
    </ul>
  );
}

function ScoreBar({ score }) {
  if (score === null || score === undefined) return null;
  const s = Math.max(0, Math.min(100, Number(score)));
  return (
    <div className="score" title={`Verification score ${s}/100`}>
      <span className="muted">Score</span>
      <div className="score-track"><div className={`score-fill ${s >= 75 ? '' : s >= 50 ? 'mid' : 'low'}`} style={{ width: `${s}%` }} /></div>
      <b>{s}</b>
    </div>
  );
}

export function KycDocumentCard({ doc, filePath, onRemove, removing }) {
  const [err, setErr] = useState(null);
  const fields = Object.entries(doc.extracted || {}).filter(([, v]) => v !== null && v !== undefined && v !== '');
  return (
    <div className="kyc-doc">
      <div className="row-between">
        <div style={{ display: 'block' }}>
          <h4>{kycDocLabel(doc.documentType)}</h4>
          <span className="muted small">{doc.fileName}{doc.sizeBytes ? ` · ${Math.ceil(doc.sizeBytes / 1024)} KB` : ''}{doc.uploadedAt ? ` · uploaded ${date(doc.uploadedAt)}` : ''}</span>
        </div>
        <Badge value={doc.status} />
      </div>
      <div className="row" style={{ marginTop: '.6rem', alignItems: 'center' }}>
        <ScoreBar score={doc.score} />
        {doc.maskedNumber && <span className="small">Number <b className="mono">{doc.maskedNumber}</b></span>}
      </div>
      {fields.length > 0 && (<>
        <div className="section-label">Extracted details</div>
        <dl className="fields-grid">{fields.map(([k, v]) => <div key={k}><dt>{EXTRACTED_LABELS[k] || k}</dt><dd>{/date/i.test(k) ? date(v) : String(v)}</dd></div>)}</dl>
      </>)}
      {doc.checks?.length > 0 && (<>
        <div className="section-label">Pattern & keyword verification</div>
        <CheckList checks={doc.checks} />
      </>)}
      <ErrorBox error={err} />
      <div className="row-between" style={{ marginTop: '.4rem', justifyContent: 'flex-start' }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => openFile(filePath).catch(setErr)}>View original file</button>
        {onRemove && <button type="button" className="btn btn-ghost btn-sm" disabled={removing} onClick={onRemove}>{removing ? 'Removing…' : 'Remove'}</button>}
      </div>
    </div>
  );
}

export function KycGuidelines({ guidelines = [] }) {
  if (!guidelines.length) return null;
  return (
    <details className="card collapsible guidelines" style={{ marginTop: '1rem' }}>
      <summary>KYC guidelines (from policy documents) · {guidelines.length}</summary>
      <div style={{ marginTop: '.6rem' }}>
        {guidelines.map((g) => (
          <div key={`${g.n}-${g.fileName}-${g.pageNumber}`} className="guideline">
            <span className="cite-chip">{g.n}</span> <b>{g.fileName}</b>{g.pageNumber ? <span className="muted"> · page {g.pageNumber}</span> : null}
            <p>{g.snippet}</p>
          </div>
        ))}
      </div>
    </details>
  );
}

function UploadForm({ onUploaded }) {
  const [documentType, setDocumentType] = useState('AADHAAR');
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setErr(null);
    if (!file) return;
    if (file.size > MAX_BYTES) { setErr(new Error('File is larger than 10 MB.')); return; }
    if (file.type && !ALLOWED.includes(file.type)) { setErr(new Error('Only PDF, JPG or PNG files are accepted.')); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('documentType', documentType);
      fd.append('file', file);
      onUploaded(await api('/kyc/documents', { method: 'POST', body: fd }));
      setFile(null); setFileKey((k) => k + 1);
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <form className="card form" onSubmit={submit}>
      <h2>Upload a document</h2>
      <ErrorBox error={err} />
      <div className="row">
        <Field label="Document type">
          <select value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
            {Object.entries(KYC_DOC_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label} — {v.proves}</option>)}
          </select>
        </Field>
        <Field label="File" hint="PDF, JPG or PNG · up to 10 MB">
          <input key={fileKey} type="file" required accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files[0] || null)} />
        </Field>
      </div>
      <p className="small muted" style={{ margin: 0 }}>{KYC_DOC_TYPES[documentType].hint}</p>
      <button className="btn" disabled={busy || !file}>{busy ? 'Uploading and verifying…' : 'Upload and verify'}</button>
      <details className="collapsible">
        <summary className="small">Which documents can I use?</summary>
        <ul className="doc-types">
          {Object.entries(KYC_DOC_TYPES).map(([k, v]) => (
            <li key={k} className={k === documentType ? 'sel' : ''}><b>{v.label}</b> <span className="badge">{v.proves}</span><div className="muted">{v.hint}</div></li>
          ))}
        </ul>
      </details>
    </form>
  );
}

export default function Kyc() {
  const { data, error, loading } = useApi('/kyc');
  const [kyc, setKyc] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [err, setErr] = useState(null);
  const k = kyc || data;

  const remove = async (docId) => {
    if (!window.confirm('Remove this document from your KYC?')) return;
    setErr(null); setRemoving(docId);
    try { setKyc(await api(`/kyc/documents/${docId}`, { method: 'DELETE' })); } catch (e) { setErr(e); } finally { setRemoving(null); }
  };

  if (loading && !k) return <Loading />;
  const verified = k?.status === 'VERIFIED';
  return (
    <div className="narrow">
      <div className="page-head">
        <div><h1>KYC verification</h1><p>Verify your identity and address once. Documents are checked automatically and then approved by the KYC team. KYC must be <b>VERIFIED</b> before you can file a claim.</p></div>
      </div>
      <ErrorBox error={error} />
      <KycBanner kyc={k} />
      {verified && <div className="alert alert-ok">You're all set. <Link to="/claims/new">File a claim</Link> whenever you need to.</div>}
      {k?.status === 'REJECTED' && (
        <div className="alert alert-error" role="alert">
          <b>Your KYC was not approved. Please complete KYC again.</b>
          <ul>
            {k.reviewNote && <li>Reason from the KYC team: {k.reviewNote}</li>}
            <li>Remove the rejected documents below.</li>
            <li>Upload a new, clear photo ID and address proof. They will be checked again and sent to the KYC team for approval.</li>
          </ul>
        </div>
      )}
      {k?.status === 'AWAITING_APPROVAL' && <div className="alert alert-info">Your documents passed all automatic checks and are waiting for approval by the KYC team. You can file claims once KYC is approved.</div>}

      <div className="stack">
        <div className="card">
          <h2>What we need</h2>
          {k?.requirements?.length ? <RequirementList requirements={k.requirements} /> : (
            <ul className="ticks"><li>One proof of identity (Aadhaar, PAN, passport, voter ID or driving licence)</li><li>One proof of address (Aadhaar, passport, voter ID, driving licence or another address proof)</li></ul>
          )}
          {k?.city && <p className="small muted">Detected location: {k.city}{k.pincode ? ` · ${k.pincode}` : ''}</p>}
        </div>

        {!verified && <UploadForm onUploaded={setKyc} />}

        <div>
          <h2>Your documents</h2>
          <ErrorBox error={err} />
          {!k?.documents?.length && <div className="card empty">No documents uploaded yet.</div>}
          {k?.documents?.map((d) => (
            <KycDocumentCard key={d.id} doc={d} filePath={`/kyc/documents/${d.id}`} onRemove={verified ? undefined : () => remove(d.id)} removing={removing === d.id} />
          ))}
        </div>
      </div>

      <KycGuidelines guidelines={k?.guidelines} />
      <p className="muted small" style={{ marginTop: '1rem' }}>Documents are checked automatically using pattern and keyword verification, then approved by the KYC team. ID numbers are masked and the original files are only visible to you and the SecureLife KYC team.</p>
    </div>
  );
}
