import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, date, money, qs } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge, Pager, Field } from '../../components.jsx';
import { KycBanner, RequirementList, KycDocumentCard, KycGuidelines } from '../client/Kyc.jsx';

function KycReview({ customer, onChanged }) {
  const { data, error, loading } = useApi(`/admin/customers/${customer.id}/kyc`);
  const [kyc, setKyc] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const k = kyc || data;
  const review = async (decision) => {
    setErr(null);
    if (decision === 'REJECTED' && note.trim().length < 5) { setErr(new Error('Enter a rejection note of at least 5 characters.')); return; }
    setBusy(decision);
    try {
      const body = { decision, note: note.trim() };
      setKyc(await api(`/admin/customers/${customer.id}/kyc/review`, { method: 'POST', body }));
      setNote(''); onChanged();
    } catch (e) { setErr(e); } finally { setBusy(null); }
  };
  if (loading && !k) return <Loading />;
  return (
    <section>
      <h3>KYC review</h3>
      <ErrorBox error={error} />
      {k && (<>
        <KycBanner kyc={k} admin />
        {k.requirements?.length > 0 && <div className="mini-card" style={{ marginBottom: '.8rem' }}><h4>Requirements</h4><RequirementList requirements={k.requirements} /></div>}
        {k.city && <p className="small muted">Location: {k.city}{k.pincode ? ` · ${k.pincode}` : ''}{k.areaType ? ` · ${k.areaType.replace('_', '-').toLowerCase()}` : ''}</p>}
        {!k.documents?.length && <div className="empty">The customer has not uploaded any KYC documents.</div>}
        {k.documents?.map((d) => <KycDocumentCard key={d.id} doc={d} filePath={`/admin/customers/${customer.id}/kyc/documents/${d.id}`} />)}
        <KycGuidelines guidelines={k.guidelines} />
        <div className="form" style={{ marginTop: '1rem' }}>
          <ErrorBox error={err} />
          <Field label="Review note" hint="Required when rejecting (at least 5 characters). Visible to the customer."><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
          {k.status === 'VERIFIED' && (
            <div className="alert alert-ok" style={{ marginBottom: '.8rem' }}>
              <strong>KYC approved by the KYC team.</strong> The customer can file claims. Use Reject KYC only if something is wrong.
            </div>
          )}
          {k.status === 'AWAITING_APPROVAL' && (
            <div className="alert alert-info" style={{ marginBottom: '.8rem' }}>
              <strong>Waiting for your approval.</strong> The documents passed every automatic check (number format, issuer keywords, name and date of birth).
              Open the files above, confirm they are genuine, then click <b>Approve KYC</b>. The customer cannot file claims until you approve.
            </div>
          )}
          {k.status === 'REJECTED' && (
            <div className="alert alert-error" style={{ marginBottom: '.8rem' }}>
              <strong>KYC rejected.</strong> The customer has been asked to complete KYC again with new documents{k.reviewNote ? ` (reason: ${k.reviewNote})` : ''}. You can still approve if the rejection was a mistake.
            </div>
          )}
          {['MANUAL_REVIEW', 'PENDING'].includes(k.status) && k.documents?.length > 0 && (
            <p className="small muted">Some automatic checks did not pass. You can still approve after checking the original documents, or reject with a note.</p>
          )}
          {k.status !== 'VERIFIED' && !k.documents?.length && (
            <p className="small muted">Approve KYC becomes available once the customer uploads at least one document.</p>
          )}
          <div className="row-between">
            <button type="button" className="btn btn-danger" disabled={Boolean(busy)} onClick={() => review('REJECTED')}>{busy === 'REJECTED' ? 'Rejecting…' : 'Reject KYC'}</button>
            <button type="button" className="btn btn-accent" disabled={Boolean(busy) || k.status === 'VERIFIED' || !k.documents?.length} onClick={() => review('VERIFIED')}>
              {busy === 'VERIFIED' ? 'Approving…' : k.status === 'VERIFIED' ? '✓ KYC approved' : 'Approve KYC'}
            </button>
          </div>
        </div>
      </>)}
    </section>
  );
}

function CustomerPanel({ customer, onClose, onChanged }) {
  const purchases = useApi(`/admin/purchases?userId=${customer.id}`);
  const [err, setErr] = useState(null);
  const toggle = async () => {
    const next = customer.status === 'ACTIVE' ? 'BLOCKED' : 'ACTIVE';
    const reason = next === 'BLOCKED' ? window.prompt('Reason for blocking this customer?') : 'Re-activated by admin';
    if (next === 'BLOCKED' && !reason) return;
    try { await api(`/admin/customers/${customer.id}`, { method: 'PATCH', body: { status: next, reason } }); onChanged(true); } catch (e) { setErr(e); }
  };
  return (
    <div className="modal" onClick={onClose}>
      <div className="card modal-body" onClick={(e) => e.stopPropagation()}>
        <div className="row-between"><h2 style={{ margin: 0 }}>{customer.name}</h2><div><Badge value={customer.kycStatus || 'NOT_STARTED'} /><Badge value={customer.status} /></div></div>
        <ErrorBox error={err} />
        <p className="muted">{customer.email} · {customer.phone} · DOB {date(customer.dateOfBirth)} · joined {date(customer.createdAt)}{customer.areaType ? ` · ${customer.areaType.replace('_', '-')}` : ''}</p>
        <KycReview customer={customer} onChanged={() => onChanged(false)} />
        <h3>Policies</h3>
        {purchases.loading ? <Loading /> : (
          <div className="table-scroll"><table className="table"><tbody>{purchases.data?.items.map((p) => (
            <tr key={p.id}><td>{p.policyName}</td><td className="mono small">{p.policyNumber || '—'}</td><td>{money(p.totalPremium)}</td><td><Badge value={p.status} /></td></tr>
          ))}{purchases.data?.items.length === 0 && <tr><td className="muted">No policies</td></tr>}</tbody></table></div>
        )}
        <div className="row-between" style={{ marginTop: '1rem' }}>
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
          <button className={`btn ${customer.status === 'ACTIVE' ? 'btn-danger' : ''}`} onClick={toggle}>{customer.status === 'ACTIVE' ? 'Block customer' : 'Re-activate customer'}</button>
        </div>
      </div>
    </div>
  );
}

export default function Customers() {
  const [page, setPage] = useState(1);
  const [params] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') || ''); // AD-15: chatbot links
  useEffect(() => { if (params.get('search')) setSearch(params.get('search')); }, [params]);
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState(null);
  const { data, error, loading, reload } = useApi(`/admin/customers${qs({ page, search, status })}`);
  return (
    <>
      <div className="page-head">
        <div><h1>Customers</h1><p>Search customers, review KYC documents and manage account status.</p></div>
        <div className="row-between">
          <input className="search" placeholder="Search name, email, phone" aria-label="Search customers" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          <select value={status} aria-label="Filter by status" onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option><option>ACTIVE</option><option>BLOCKED</option></select>
        </div>
      </div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <div className="table-scroll"><table className="table">
          <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Joined</th><th>KYC</th><th>Area</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.items.map((c) => (
            <tr key={c.id} className="clickable" onClick={() => setSelected(c)}>
              <td><b>{c.name}</b></td><td>{c.email}</td><td>{c.phone}</td><td className="nowrap">{date(c.createdAt)}</td>
              <td><Badge value={c.kycStatus || 'NOT_STARTED'} /></td>
              <td>{c.areaType ? <Badge value={c.areaType} /> : <span className="muted small">—</span>}</td>
              <td><Badge value={c.status} /></td>
              <td><button className="btn btn-sm btn-ghost" onClick={(e) => { e.stopPropagation(); setSelected(c); }}>Review</button></td>
            </tr>
          ))}{data?.items.length === 0 && <tr><td colSpan={8} className="muted">No customers found.</td></tr>}</tbody>
        </table></div>
      )}
      <Pager data={data} page={page} setPage={setPage} />
      {selected && <CustomerPanel customer={selected} onClose={() => setSelected(null)} onChanged={(close) => { if (close) setSelected(null); reload(); }} />}
    </>
  );
}
