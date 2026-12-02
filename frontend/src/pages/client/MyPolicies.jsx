import { Link } from 'react-router-dom';
import { money, date } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge } from '../../components.jsx';

export default function MyPolicies() {
  const { data, error, loading } = useApi('/purchases');
  const payments = useApi('/payments');
  if (loading) return <Loading />;
  return (
    <>
      <h1>My health policies</h1>
      <ErrorBox error={error} />
      {data?.length === 0 && (
        <div className="card empty">
          <p>You don't have any policies yet. Policies will appear here after you choose a plan and complete your purchase.</p>
          <Link className="btn" to="/">Browse plans</Link>
        </div>
      )}
      <div className="grid">
        {data?.map((p) => (
          <div key={p.id} className="card">
            <div className="row-between"><span className="muted small">{p.category.replace(/_/g, ' ')}</span><Badge value={p.status} /></div>
            <h3>{p.policyName}</h3>
            {p.policyNumber && <p className="mono">{p.policyNumber}</p>}
            <table className="breakdown"><tbody>
              <tr><td>Sum insured</td><td>{money(p.sumInsured)}</td></tr>
              <tr><td>Premium paid</td><td>{money(p.totalPremium)}</td></tr>
              <tr><td>Coverage</td><td>{p.startDate ? `${date(p.startDate)} – ${date(p.endDate)}` : '—'}</td></tr>
            </tbody></table>
            {p.status === 'PENDING_PAYMENT' && <Link className="btn btn-block btn-accent" to={`/checkout/${p.id}`}>Complete payment</Link>}
            {p.status === 'ACTIVE' && <Link className="btn btn-block btn-ghost" to={`/claims/new?purchaseId=${p.id}`}>File a claim</Link>}
          </div>
        ))}
      </div>
      {payments.data?.length > 0 && (
        <>
          <h2>Payment history</h2>
          <table className="table">
            <thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Status</th><th>Reference</th></tr></thead>
            <tbody>{payments.data.map((x) => (
              <tr key={x.id}><td>{date(x.createdAt)}</td><td>{money(x.amount)}</td><td>{x.method}{x.cardLast4 && ` •••• ${x.cardLast4}`}</td><td><Badge value={x.status} /></td><td className="mono small">{x.gatewayRef}</td></tr>
            ))}</tbody>
          </table>
        </>
      )}
    </>
  );
}
