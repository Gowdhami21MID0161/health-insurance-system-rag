import { Link } from 'react-router-dom';
import { money } from '../../api.js';
import { useApi, ErrorBox, Loading } from '../../components.jsx';

const Kpi = ({ label, value, sub }) => <div className="card kpi"><span className="muted small">{label}</span><b>{value}</b>{sub && <span className="muted small">{sub}</span>}</div>;

function Bars({ rows, valueKey, labelKey, format = (v) => v }) {
  const max = Math.max(1, ...rows.map((r) => r[valueKey]));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div key={r[labelKey]} className="bar-row">
          <span className="bar-label">{r[labelKey]}</span>
          <div className="bar-track"><div className="bar-fill" style={{ width: `${(r[valueKey] / max) * 100}%` }} /></div>
          <span className="bar-value">{format(r[valueKey])}</span>
        </div>
      ))}
      {rows.length === 0 && <p className="muted">No data yet.</p>}
    </div>
  );
}

export default function Dashboard() {
  const customers = useApi('/admin/reports/customers');
  const policies = useApi('/admin/reports/policies');
  const payments = useApi('/admin/reports/payments');
  const claims = useApi('/admin/reports/claims');
  const all = [customers, policies, payments, claims];
  if (all.some((x) => x.loading)) return <Loading />;
  const c = customers.data; const p = policies.data; const pay = payments.data; const cl = claims.data;
  return (
    <>
      <div className="page-head"><div><h1>Dashboard</h1><p>Business overview across customers, policies, payments and claims.</p></div></div>
      {all.map((x, i) => <ErrorBox key={i} error={x.error} />)}
      <div className="card insight-link">
        <div><h3>Approval Insights</h3><p>Approval patterns by area, amount tier, claim type and history, plus the advisory approval model.</p></div>
        <Link className="btn btn-sm" to="/admin/insights">Open Approval Insights</Link>
      </div>
      {c && pay && cl && p && (<>
        <div className="kpis">
          <Kpi label="Customers" value={c.total} sub={`${c.newLast30Days} new in 30 days · ${c.blocked} blocked`} />
          <Kpi label="Active policies" value={p.purchasesByStatus.ACTIVE || 0} sub={`${p.purchasesByStatus.PENDING_PAYMENT || 0} awaiting payment`} />
          <Kpi label="Revenue collected" value={money(pay.totalRevenue)} sub={`${pay.successRatePct}% payment success`} />
          <Kpi label="Claims pending" value={cl.pendingCount} sub={`${cl.approvalRatePct}% approval rate`} />
          <Kpi label="Claims paid out" value={money(cl.totalApprovedAmount)} sub={cl.avgDecisionHours != null ? `avg decision ${cl.avgDecisionHours} h` : 'no decisions yet'} />
        </div>
        {pay.reconciliationRequired > 0 && <div className="alert alert-error">{pay.reconciliationRequired} payment(s) need reconciliation (captured but not activated).</div>}
        <div className="two-col">
          <div className="card"><h3>Premium written by plan type</h3><Bars rows={p.salesByCategory} labelKey="category" valueKey="premiumWritten" format={money} /></div>
          <div className="card"><h3>Monthly revenue</h3><Bars rows={pay.monthlyRevenue} labelKey="month" valueKey="revenue" format={money} /></div>
          <div className="card"><h3>Top selling health plans</h3><Bars rows={p.topPolicies} labelKey="name" valueKey="sold" /></div>
          <div className="card"><h3>Claims by status</h3><Bars rows={Object.entries(cl.byStatus).map(([status, count]) => ({ status, count }))} labelKey="status" valueKey="count" /></div>
        </div>
      </>)}
    </>
  );
}
