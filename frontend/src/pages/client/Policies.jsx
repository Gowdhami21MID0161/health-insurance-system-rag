import { useState } from 'react';
import { Link } from 'react-router-dom';
import { qs, money } from '../../api.js';
import { useApi, ErrorBox, Loading, Pager } from '../../components.jsx';
import { useAuth } from '../../auth.jsx';
import { Login, Register } from './Auth.jsx';
import AdminLogin from '../admin/AdminLogin.jsx';

const CATS = ['', 'INDIVIDUAL', 'FAMILY_FLOATER', 'SENIOR_CITIZEN', 'CRITICAL_ILLNESS', 'TOP_UP'];
export const PLAN_LABEL = { INDIVIDUAL: 'Individual', FAMILY_FLOATER: 'Family Floater', SENIOR_CITIZEN: 'Senior Citizen', CRITICAL_ILLNESS: 'Critical Illness', TOP_UP: 'Super Top-Up' };
export const ICON = { INDIVIDUAL: '🧑', FAMILY_FLOATER: '👨‍👩‍👧', SENIOR_CITIZEN: '👴', CRITICAL_ILLNESS: '❤️‍🩹', TOP_UP: '➕' };

function HomeAccess() {
  const [role, setRole] = useState('PATIENT');
  const [action, setAction] = useState('LOGIN');
  return (
    <div className="home-access">
      <div className="home-access-roles" role="group" aria-label="Choose account type">
        <button type="button" className={`chip ${role === 'PATIENT' ? 'active' : ''}`} aria-pressed={role === 'PATIENT'} onClick={() => setRole('PATIENT')}>Patient / Customer</button>
        <button type="button" className={`chip ${role === 'ADMIN' ? 'active' : ''}`} aria-pressed={role === 'ADMIN'} onClick={() => setRole('ADMIN')}>Admin</button>
      </div>
      {role === 'ADMIN' ? <AdminLogin embedded /> : (
        <>
          <div className="home-access-actions" role="group" aria-label="Patient account action">
            <button type="button" className={`chip ${action === 'LOGIN' ? 'active' : ''}`} aria-pressed={action === 'LOGIN'} onClick={() => setAction('LOGIN')}>Login</button>
            <button type="button" className={`chip ${action === 'REGISTER' ? 'active' : ''}`} aria-pressed={action === 'REGISTER'} onClick={() => setAction('REGISTER')}>Register</button>
          </div>
          {action === 'LOGIN' ? <Login embedded /> : <Register embedded />}
        </>
      )}
    </div>
  );
}

export default function Policies() {
  const { user } = useAuth();
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, loading } = useApi(`/policies${qs({ category, search, page, limit: 12 })}`);
  return (
    <>
      <section className={`home-intro${user ? ' home-intro-authenticated' : ''}`}>
        <div className="hero">
          <h1>Health insurance that's simple, fair and fast</h1>
          <p>Cashless treatment at 10,000+ hospitals. Compare health plans, see your exact premium in seconds, buy online and track every claim.</p>
        </div>
        {!user && <HomeAccess />}
      </section>
      <div className="toolbar">
        <div className="chips">
          {CATS.map((c) => (
            <button key={c} className={`chip ${category === c ? 'active' : ''}`} onClick={() => { setCategory(c); setPage(1); }}>
              {c ? `${ICON[c]} ${PLAN_LABEL[c]}` : 'All plans'}
            </button>
          ))}
        </div>
        <input className="search" placeholder="Search health plans…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <div className="grid">
          {data?.items.map((p) => (
            <Link to={`/policies/${p.id}`} key={p.id} className="card policy-card">
              <div className="policy-icon">{ICON[p.category]}</div>
              <span className="muted small">{PLAN_LABEL[p.category]}</span>
              <h3>{p.name}</h3>
              <p className="muted">{p.description}</p>
              <ul className="ticks">{p.features.slice(0, 3).map((f) => <li key={f}>{f}</li>)}</ul>
              <div className="policy-foot">
                <span>Cover {money(p.minSumInsured)} – {money(p.maxSumInsured)}</span>
                <span className="btn btn-sm">View & quote →</span>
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
