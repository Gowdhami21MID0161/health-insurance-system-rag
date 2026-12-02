import { useState } from 'react';
import { money, dateTime, qs } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge, Pager } from '../../components.jsx';

export default function Payments() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const { data, error, loading } = useApi(`/admin/payments${qs({ page, status })}`);
  return (
    <>
      <div className="row-between">
        <h1>Payments</h1>
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option><option>SUCCESS</option><option>FAILED</option><option>INITIATED</option></select>
      </div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <table className="table">
          <thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Status</th><th>Gateway ref</th><th>Customer</th><th>Note</th></tr></thead>
          <tbody>{data?.items.map((p) => (
            <tr key={p.id}>
              <td>{dateTime(p.createdAt)}</td><td>{money(p.amount)}</td>
              <td>{p.method}{p.cardLast4 && ` · ${p.cardBrand} •••• ${p.cardLast4}`}{p.upiId && ` · ${p.upiId}`}{p.bankCode && ` · ${p.bankCode}`}</td>
              <td><Badge value={p.status} /></td><td className="mono small">{p.gatewayRef}</td><td className="mono small">{p.userId.slice(-6)}</td>
              <td className="small">{p.failureReason}{p.reconciliationRequired && <b className="text-danger"> needs reconciliation</b>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <Pager data={data} page={page} setPage={setPage} />
    </>
  );
}
