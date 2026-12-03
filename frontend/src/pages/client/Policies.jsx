import { useState } from 'react';
import { Link } from 'react-router-dom';
import { qs, money } from '../../api.js';
import { useApi, ErrorBox, Loading, Pager, KycCallout, useMe } from '../../components.jsx';
import { useAuth } from '../../auth.jsx';

const CATS = ['', 'INDIVIDUAL', 'FAMILY_FLOATER', 'SENIOR_CITIZEN', 'CRITICAL_ILLNESS', 'TOP_UP'];
export const PLAN_LABEL = { INDIVIDUAL: 'Individual', FAMILY_FLOATER: 'Family Floater', SENIOR_CITIZEN: 'Senior Citizen', CRITICAL_ILLNESS: 'Critical Illness', TOP_UP: 'Super Top-Up' };
/** Short monogram shown in the plan icon tile. */
export const ICON = { INDIVIDUAL: 'IN', FAMILY_FLOATER: 'FF', SENIOR_CITIZEN: 'SC', CRITICAL_ILLNESS: 'CI', TOP_UP: 'TU' };

/** Health plan catalogue — shown only to signed-in customers (at `/`). */
export default function Policies() {
  const { user } = useAuth();
  const me = useMe();
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, loading } = useApi(`/policies${qs({ category, search, page, limit: 12 })}`);
  return (
    <>
      <section className="hero">
        <span className="eyebrow">Health plans</span>
        <h1>Welcome{user?.name ? `, ${user.name.split(' ')[0]}` : ''}. Find the right cover.</h1>
        <p>Cashless treatment at 10,000+ hospitals. Compare plans, see your exact premium in seconds and buy online.</p>
      </section>
      {me.data && me.data.kycStatus !== 'VERIFIED' && <KycCallout me={me.data} />}
      <div className="toolbar">
        <div className="chips">
          {CATS.map((c) => (
            <button key={c} className={`chip ${category === c ? 'active' : ''}`} onClick={() => { setCategory(c); setPage(1); }}>
              {c ? PLAN_LABEL[c] : 'All plans'}
            </button>
          ))}
        </div>
        <input className="search" placeholder="Search health plans…" aria-label="Search health plans" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <div className="grid">
          {data?.items.map((p) => (
            <Link to={`/policies/${p.id}`} key={p.id} className="card policy-card">
              <div className="policy-icon" aria-hidden="true">{ICON[p.category] || 'SL'}</div>
              <span className="muted small">{PLAN_LABEL[p.category]}</span>
              <h3>{p.name}</h3>
              <p className="muted">{p.description}</p>
              <ul className="ticks">{p.features.slice(0, 3).map((f) => <li key={f}>{f}</li>)}</ul>
              <div className="policy-foot">
                <span className="muted">Cover {money(p.minSumInsured)} – {money(p.maxSumInsured)}</span>
                <span className="btn btn-sm">View & quote</span>
              </div>
            </Link>
          ))}
          {data?.items.length === 0 && <p className="muted">No policies match your filters.</p>}
        </div>
      )}
      <Pager data={data} page={page} setPage={setPage} />
    </>
  );
}
