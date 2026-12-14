import { useEffect, useState, useCallback } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { api } from './api.js';
import ChatWidget from './ChatWidget.jsx';

export function useApi(path, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const load = useCallback(() => {
    if (!path) return;
    setState((s) => ({ ...s, loading: true }));
    api(path).then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => setState({ data: null, error, loading: false }));
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: load };
}

export const Badge = ({ value, className = '' }) => (value === null || value === undefined || value === ''
  ? null
  : <span className={`badge badge-${String(value).toLowerCase()} ${className}`}>{String(value).replace(/_/g, ' ')}</span>);

export function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <div className="alert alert-error" role="alert">
      <strong>{error.message}</strong>
      {Array.isArray(error.details) && (
        <ul>{error.details.map((d, i) => <li key={i}>{typeof d === 'string' ? d : `${d.path} ${d.message}`}</li>)}</ul>
      )}
      {error.details?.rule && <div className="muted">Rule {error.details.rule}</div>}
    </div>
  );
}

export const Loading = () => <div className="loading">Loading…</div>;

export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

export function Pager({ data, page, setPage }) {
  if (!data || data.total <= data.limit) return null;
  const pages = Math.ceil(data.total / data.limit);
  return (
    <div className="pager">
      <button className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Prev</button>
      <span>Page {page} of {pages}</span>
      <button className="btn btn-ghost btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next ›</button>
    </div>
  );
}

/** SecureLife brand mark: a shield with a medical cross. */
export function BrandMark({ size = 32 }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sl-shield" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#14b8a6" />
          <stop offset="1" stopColor="#0f766e" />
        </linearGradient>
      </defs>
      <path d="M16 2.5 4.5 6.8v8.4c0 7.2 4.9 12.5 11.5 14.3 6.6-1.8 11.5-7.1 11.5-14.3V6.8L16 2.5Z" fill="url(#sl-shield)" />
      <path d="M16 2.5 4.5 6.8v8.4c0 7.2 4.9 12.5 11.5 14.3V2.5Z" fill="#000" opacity=".08" />
      <path d="M13.6 9.5h4.8v4.3h4.3v4.8h-4.3v4.3h-4.8v-4.3H9.3v-4.8h4.3V9.5Z" fill="#fff" />
    </svg>
  );
}

export function Brand({ to = '/', sub = 'Health Insurance', className = '' }) {
  const inner = (<><BrandMark /><span className="brand-text">SecureLife<small>{sub}</small></span></>);
  return to ? <Link to={to} className={`brand ${className}`} aria-label="SecureLife Health Insurance home">{inner}</Link> : <div className={`brand ${className}`}>{inner}</div>;
}

/** Current customer profile (GET /users/me) — used for KYC status gating. */
export function useMe() {
  return useApi('/users/me');
}

/** Shown on claim pages while KYC is not VERIFIED. */
export function KycCallout({ me }) {
  if (!me || me.kycStatus === 'VERIFIED') return null;
  const status = me.kycStatus || 'NOT_STARTED';
  return (
    <div className="alert alert-warn callout" role="status">
      <div>
        <b>{status === 'AWAITING_APPROVAL' ? 'Your KYC is waiting for approval.' : status === 'REJECTED' ? 'Your KYC was rejected. Please complete KYC again.' : 'Complete your KYC before filing a claim.'}</b>{' '}
        Your KYC status is <Badge value={status} />. {status === 'AWAITING_APPROVAL'
          ? 'Your documents passed the checks; the KYC team will approve them shortly. Claims open once KYC is approved.'
          : 'Claims can only be filed once your identity and address are verified and approved by the KYC team.'}
      </div>
      <Link className="btn btn-sm" to="/kyc">Go to KYC</Link>
    </div>
  );
}

function UnreadBell() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const tick = () => api('/notifications?unreadOnly=true&limit=1').then((d) => alive && setCount(d.unreadCount)).catch(() => {});
    tick();
    const t = setInterval(tick, 30000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return <NavLink to="/notifications">Notifications{count > 0 && <span className="pill">{count}</span>}</NavLink>;
}

const MenuIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
);

export function Footer() {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-grid">
          <div>
            <Brand />
            <p>Health insurance that is simple to buy, clear to understand and fair at claim time.</p>
          </div>
          <div>
            <h4>Company</h4>
            <ul><li><a href="#about">About us</a></li><li><a href="#careers">Careers</a></li><li><a href="#press">Newsroom</a></li><li><a href="#contact">Contact</a></li></ul>
          </div>
          <div>
            <h4>Products</h4>
            <ul><li><Link to="/register">Individual health</Link></li><li><Link to="/register">Family floater</Link></li><li><Link to="/register">Senior citizen</Link></li><li><Link to="/register">Critical illness</Link></li></ul>
          </div>
          <div>
            <h4>Support</h4>
            <ul><li><Link to="/claims">Claims</Link></li><li><Link to="/kyc">KYC</Link></li><li><Link to="/assistant">Policy assistant</Link></li><li><a href="tel:18000000000">1800-000-0000 (toll free)</a></li></ul>
          </div>
          <div>
            <h4>Legal</h4>
            <ul><li><a href="#privacy">Privacy policy</a></li><li><a href="#terms">Terms of use</a></li><li><a href="#grievance">Grievance redressal</a></li><li><a href="#disclosures">Public disclosures</a></li></ul>
          </div>
        </div>
        <div className="footer-legal">
          <span>© {new Date().getFullYear()} SecureLife Health Insurance Ltd.</span>
          <span>IRDAI Reg. No. 000 (demo) · Insurance is the subject matter of solicitation. This is a demonstration application.</span>
        </div>
      </div>
    </footer>
  );
}

export function ClientLayout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  const customer = user?.role === 'CUSTOMER';
  return (
    <div className="app">
      <header className={`topbar ${open ? 'open' : ''}`}>
        <div className="topbar-inner">
          <Brand />
          <button type="button" className="nav-toggle" aria-label="Toggle navigation" aria-expanded={open} onClick={() => setOpen(!open)}><MenuIcon /></button>
          <nav aria-label="Main">
            {customer && (<>
              <NavLink to="/" end>Health Plans</NavLink>
              <NavLink to="/my-policies">My Policies</NavLink>
              <NavLink to="/claims">Claims</NavLink>
              <NavLink to="/kyc">KYC</NavLink>
              <NavLink to="/assistant">Ask Assistant</NavLink>
              <UnreadBell />
              <NavLink to="/profile">Profile</NavLink>
            </>)}
            {!user && (<>
              <a href="/#benefits">Why SecureLife</a>
              <a href="/#claims-process">How claims work</a>
              <a href="/#faq">FAQ</a>
            </>)}
          </nav>
          <div className="user">
            {user ? (<>
              <span className="user-chip"><span className="avatar">{(user.name || '?').trim().charAt(0).toUpperCase()}</span>{user.name?.split(' ')[0]}</span>
              <button className="btn btn-ghost btn-sm" onClick={async () => { await logout(); nav('/'); }}>Sign out</button>
            </>) : (<>
              <Link to="/login" className="btn btn-ghost btn-sm">Sign in</Link>
              <Link to="/register" className="btn btn-sm">Get started</Link>
            </>)}
          </div>
        </div>
      </header>
      <main className={loc.pathname === '/' && !user ? 'container container-wide' : 'container'}><Outlet /></main>
      {customer && <ChatWidget key={user.id} mode="customer" />}
      <Footer />
    </div>
  );
}

const ICONS = {
  dashboard: 'M3 3h6v8H3zM11 3h6v5h-6zM11 10h6v7h-6zM3 13h6v4H3z',
  plans: 'M10 2 3 5v5c0 4 3 7 7 8 4-1 7-4 7-8V5l-7-3Z',
  customers: 'M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 8c0-3 2-5 5-5s5 2 5 5M14 9a2.5 2.5 0 1 0 0-5M14.5 12c2 .3 3.5 2 3.5 5',
  payments: 'M2 5h16v10H2zM2 8h16M5 12h3',
  claims: 'M5 2h7l4 4v12H5zM12 2v4h4M8 10h5M8 13h5',
  insights: 'M3 17V9M8 17V4M13 17v-6M18 17V7',
  notifications: 'M10 3a5 5 0 0 0-5 5v3l-2 3h14l-2-3V8a5 5 0 0 0-5-5ZM8 17a2 2 0 0 0 4 0',
  knowledge: 'M3 4h5a2 2 0 0 1 2 2v11a2 2 0 0 0-2-2H3zM17 4h-5a2 2 0 0 0-2 2v11a2 2 0 0 1 2-2h5z',
};
const NavIcon = ({ name }) => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
);

export function AdminLayout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const item = (to, label, icon, end) => <NavLink to={to} end={end}><NavIcon name={icon} />{label}</NavLink>;
  return (
    <div className="admin">
      <aside className="sidebar">
        <Brand to="/admin" sub="Staff console" />
        <div className="sidebar-links">
          <div className="sidebar-label">Overview</div>
          {item('/admin', 'Dashboard', 'dashboard', true)}
          {item('/admin/insights', 'Approval Insights', 'insights')}
          <div className="sidebar-label">Operations</div>
          {item('/admin/claims', 'Claims', 'claims')}
          {item('/admin/customers', 'Customers', 'customers')}
          {item('/admin/payments', 'Payments', 'payments')}
          <div className="sidebar-label">Catalogue & content</div>
          {item('/admin/policies', 'Health Plans', 'plans')}
          {item('/admin/notifications', 'Notifications', 'notifications')}
          {item('/admin/knowledge', 'Knowledge Base', 'knowledge')}
        </div>
        <div className="sidebar-foot">
          <div className="muted">{user?.email}</div>
          <button className="btn btn-ghost btn-sm" onClick={async () => { await logout(); nav('/admin'); }}>Sign out</button>
        </div>
      </aside>
      <main className="admin-main"><Outlet /></main>
      <ChatWidget key={user?.id} mode="admin" />
    </div>
  );
}
