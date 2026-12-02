import { useState } from 'react';
import { api, date, money, qs } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge, Pager } from '../../components.jsx';

function CustomerPanel({ customer, onClose, onChanged }) {
  const purchases = useApi(`/admin/purchases?userId=${customer.id}`);
  const [err, setErr] = useState(null);
  const toggle = async () => {
    const next = customer.status === 'ACTIVE' ? 'BLOCKED' : 'ACTIVE';
    const reason = next === 'BLOCKED' ? window.prompt('Reason for blocking this customer?') : 'Re-activated by admin';
    if (next === 'BLOCKED' && !reason) return;
    try { await api(`/admin/customers/${customer.id}`, { method: 'PATCH', body: { status: next, reason } }); onChanged(); } catch (e) { setErr(e); }
  };
  return (
    <div className="modal" onClick={onClose}>
      <div className="card modal-body" onClick={(e) => e.stopPropagation()}>
        <div className="row-between"><h2>{customer.name}</h2><Badge value={customer.status} /></div>
        <ErrorBox error={err} />
        <p>{customer.email} · {customer.phone} · DOB {date(customer.dateOfBirth)} · joined {date(customer.createdAt)}</p>
        <h3>Policies</h3>
        {purchases.loading ? <Loading /> : (
          <table className="table"><tbody>{purchases.data?.items.map((p) => (
            <tr key={p.id}><td>{p.policyName}</td><td className="mono small">{p.policyNumber || '—'}</td><td>{money(p.totalPremium)}</td><td><Badge value={p.status} /></td></tr>
          ))}{purchases.data?.items.length === 0 && <tr><td className="muted">No policies</td></tr>}</tbody></table>
        )}
        <div className="row-between">
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
          <button className={`btn ${customer.status === 'ACTIVE' ? 'btn-danger' : ''}`} onClick={toggle}>{customer.status === 'ACTIVE' ? 'Block customer' : 'Re-activate customer'}</button>
        </div>
      </div>
    </div>
  );
}

export default function Customers() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState(null);
  const { data, error, loading, reload } = useApi(`/admin/customers${qs({ page, search, status })}`);
  return (
    <>
      <div className="row-between">
        <h1>Customers</h1>
        <div>
          <input className="search" placeholder="Search name, email, phone" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option><option>ACTIVE</option><option>BLOCKED</option></select>
        </div>
      </div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <table className="table">
          <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Joined</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.items.map((c) => (
            <tr key={c.id}><td>{c.name}</td><td>{c.email}</td><td>{c.phone}</td><td>{date(c.createdAt)}</td><td><Badge value={c.status} /></td><td><button className="btn btn-sm btn-ghost" onClick={() => setSelected(c)}>Manage</button></td></tr>
          ))}</tbody>
        </table>
      )}
      <Pager data={data} page={page} setPage={setPage} />
      {selected && <CustomerPanel customer={selected} onClose={() => setSelected(null)} onChanged={() => { setSelected(null); reload(); }} />}
    </>
  );
}
