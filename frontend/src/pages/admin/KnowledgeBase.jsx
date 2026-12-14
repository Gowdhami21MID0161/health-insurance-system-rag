import { useEffect, useState } from 'react';
import { api, dateTime, qs } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge, Field } from '../../components.jsx';
import { PLAN_LABEL } from '../client/Policies.jsx';
import { AssistantChat } from '../client/Assistant.jsx';

const CATEGORIES = { PLAN_DOCUMENT: 'Plan document', CLAIMS_GUIDE: 'Claims guide', COVERAGE_RULES: 'Coverage rules', FAQ: 'FAQ', GENERAL: 'General' };
const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

/** Suggest category/plan from well-known file names (admin can change them). */
function guess(fileName) {
  const n = fileName.toLowerCase().replace(/[^a-z]/g, '');
  const plan = [['familyhealthfloater', 'FAMILY_FLOATER'], ['healthsecureindividual', 'INDIVIDUAL'], ['seniorcitizen', 'SENIOR_CITIZEN'], ['criticalillness', 'CRITICAL_ILLNESS'], ['topup', 'TOP_UP']].find(([k]) => n.includes(k));
  if (plan) return { category: 'PLAN_DOCUMENT', planType: plan[1] };
  if (n.includes('claim')) return { category: 'CLAIMS_GUIDE', planType: '' };
  if (n.includes('coverage') || n.includes('rules')) return { category: 'COVERAGE_RULES', planType: '' };
  if (n.includes('faq')) return { category: 'FAQ', planType: '' };
  return { category: 'GENERAL', planType: '' };
}

function StatusCard({ status }) {
  if (!status) return null;
  return (
    <div className={`card kb-status ${status.mode === 'azure' ? '' : 'kb-local'}`}>
      <div><span className="muted small">Mode</span><b>{status.mode === 'azure' ? 'Azure' : status.mode === 'openai' ? 'OpenAI API + local search' : 'Local (offline)'}</b></div>
      <div><span className="muted small">Indexed chunks</span><b>{status.index?.chunks ?? '—'}</b></div>
      <div><span className="muted small">Documents</span><b>{Object.values(status.documents || {}).reduce((a, b) => a + b, 0)}</b></div>
      <div><span className="muted small">Queue</span><b>{status.pendingJobs}</b></div>
      <div className="kb-providers muted small">
        Storage: {status.providers.storage} · Embeddings: {status.providers.embeddings} · Index: {status.providers.index} · Answers: {status.providers.answers}
        {status.mode !== 'azure' && status.missingAzureVariables?.length > 0 && <div>Set {status.missingAzureVariables.join(', ')} to use Azure.</div>}
      </div>
    </div>
  );
}

function Documents({ onChanged }) {
  const { data, error, loading, reload } = useApi('/admin/documents?limit=100');
  const [form, setForm] = useState({ file: null, category: 'GENERAL', planType: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [fileKey, setFileKey] = useState(0);
  const working = data?.items.some((d) => ['UPLOADED', 'PROCESSING'].includes(d.status));

  useEffect(() => { // live status while ingestion runs
    if (!working) return undefined;
    const t = setInterval(() => { reload(); onChanged(); }, 2500);
    return () => clearInterval(t);
  }, [working]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const body = new FormData();
      body.append('file', form.file);
      body.append('category', form.category);
      if (form.planType) body.append('planType', form.planType);
      await api('/admin/documents', { method: 'POST', body });
      setForm({ file: null, category: 'GENERAL', planType: '' }); setFileKey((k) => k + 1);
      reload(); onChanged();
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  const act = async (doc, action) => {
    if (action === 'delete' && !window.confirm(`Delete "${doc.fileName}"? This removes the file, its search vectors and its metadata.`)) return;
    setErr(null);
    try {
      if (action === 'delete') await api(`/admin/documents/${doc.documentId}`, { method: 'DELETE' });
      else await api(`/admin/documents/${doc.documentId}/reindex`, { method: 'POST' });
      reload(); onChanged();
    } catch (e2) { setErr(e2); }
  };

  return (
    <>
      <form className="card form kb-upload" onSubmit={upload}>
        <h3>Upload PDF</h3>
        <ErrorBox error={err} />
        <div className="row">
          <Field label="PDF file (max 20 MB)">
            <input key={fileKey} type="file" accept="application/pdf,.pdf" required
              onChange={(e) => { const f = e.target.files[0]; setForm({ file: f, ...(f ? guess(f.name) : {}) }); }} />
          </Field>
          <Field label="Category"><select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Health plan" hint={form.category === 'PLAN_DOCUMENT' ? 'Required for plan documents' : 'Optional'}>
            <select value={form.planType} required={form.category === 'PLAN_DOCUMENT'} onChange={(e) => setForm({ ...form, planType: e.target.value })}>
              <option value="">— none —</option>{Object.entries(PLAN_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
        </div>
        <button className="btn" disabled={busy || !form.file}>{busy ? 'Uploading…' : 'Upload & index'}</button>
      </form>
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : (
        <div className="table-scroll"><table className="table kb-table">
          <thead><tr><th>Document</th><th>Status</th><th>Pages / chunks</th><th>Size</th><th>Uploaded</th><th /></tr></thead>
          <tbody>
            {data?.items.map((d) => (
              <tr key={d.documentId}>
                <td>
                  <div className="nowrap"><b>{d.fileName}</b></div>
                  <div className="muted small">{CATEGORIES[d.category]}{d.planType ? ` · ${PLAN_LABEL[d.planType]}` : ''}</div>
                  {d.error && <div className="small text-danger">{d.error}</div>}
                </td>
                <td><Badge value={d.status} /></td>
                <td>{d.pageCount ?? '—'} / {d.chunkCount ?? '—'}</td>
                <td className="nowrap">{kb(d.sizeBytes)}</td><td className="small">{dateTime(d.uploadDate)}</td>
                <td className="actions">
                  <button className="btn btn-sm btn-ghost" disabled={d.status === 'PROCESSING'} onClick={() => act(d, 'reindex')}>Re-index</button>
                  <button className="btn btn-sm btn-danger" disabled={d.status === 'PROCESSING'} onClick={() => act(d, 'delete')}>Delete</button>
                </td>
              </tr>
            ))}
            {data?.items.length === 0 && <tr><td colSpan={6} className="muted">No documents yet. Upload the policy PDFs (or run <code>npm run knowledge:load</code>).</td></tr>}
          </tbody>
        </table></div>
      )}
    </>
  );
}

function Search() {
  const [f, setF] = useState({ query: '', category: '', planType: '' });
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (e) => {
    e?.preventDefault(); setErr(null); setBusy(true);
    try {
      const body = { query: f.query, top: 10 };
      if (f.category) body.category = f.category;
      if (f.planType) body.planType = f.planType;
      setRes(await api('/admin/knowledge/search', { method: 'POST', body }));
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <>
      <form className="card form" onSubmit={run}>
        <div className="row">
          <Field label="Search all documents"><input required minLength={2} value={f.query} placeholder="e.g. cancer treatment, maternity waiting period" onChange={(e) => setF({ ...f, query: e.target.value })} /></Field>
          <Field label="Category"><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">All</option>{Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Plan"><select value={f.planType} onChange={(e) => setF({ ...f, planType: e.target.value })}><option value="">All</option>{Object.entries(PLAN_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        </div>
        <button className="btn" disabled={busy}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      <ErrorBox error={err} />
      {res && (
        <div className="list">
          {res.results.length === 0 && <div className="card empty">No matching passages.</div>}
          {res.results.map((r, i) => (
            <div key={r.chunkId} className="card passage">
              <div className="row-between">
                <b>#{i + 1} · {r.fileName}{r.pageNumber ? ` · page ${r.pageNumber}` : ''}</b>
                <span className="muted small">{CATEGORIES[r.category]}{r.planType ? ` · ${PLAN_LABEL[r.planType]}` : ''} · score {r.score}</span>
              </div>
              {r.section && <div className="muted small">{r.section}</div>}
              <p className="passage-text">{r.text}</p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export default function KnowledgeBase() {
  const [tab, setTab] = useState('documents');
  const [status, setStatus] = useState(null);
  const loadStatus = () => api('/admin/knowledge/status').then(setStatus).catch(() => {});
  useEffect(() => { loadStatus(); }, []);
  return (
    <>
      <h1>Knowledge Base</h1>
      <StatusCard status={status} />
      <div className="tabs">
        {[['documents', 'Documents'], ['search', 'Search'], ['ask', 'Ask assistant']].map(([k, l]) => <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'documents' && <Documents onChanged={loadStatus} />}
      {tab === 'search' && <Search />}
      {tab === 'ask' && <AssistantChat storageScope="admin" placeholder="Ask across all policy documents…" suggestions={['Show plans covering cancer treatment', 'Which policies cover maternity?', 'Which plans have no waiting period?', 'Which plan has a co-payment?']} />}
    </>
  );
}
