import { useEffect, useState, useCallback } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { api } from './api.js';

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

export const Badge = ({ value }) => <span className={`badge badge-${String(value).toLowerCase()}`}>{String(value).replace(/_/g, ' ')}</span>;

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
      <button className="btn btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Prev</button>
      <span>Page {page} of {pages}</span>
      <button className="btn btn-ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next ›</button>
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

export function ClientLayout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">🩺 SecureLife Health</Link>
        <nav>
          <NavLink to="/" end>Health Plans</NavLink>
          {user && <NavLink to="/my-policies">My Policies</NavLink>}
          {user && <NavLink to="/claims">Claims</NavLink>}
          {user && <NavLink to="/assistant">Ask Assistant</NavLink>}
          {user && <UnreadBell />}
        </nav>
        <div className="user">
          {user ? (<><span className="muted">Hi, {user.name.split(' ')[0]}</span><button className="btn btn-ghost" onClick={async () => { await logout(); nav('/'); }}>Logout</button></>)
            : (<><Link to="/login" className="btn btn-ghost">Login</Link><Link to="/register" className="btn">Register</Link></>)}
        </div>
      </header>
      <main className="container"><Outlet /></main>
      <footer className="footer muted">SecureLife Health Insurance · IRDAI Reg. No. 000 (demo)</footer>
    </div>
  );
}

export function AdminLayout() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  return (
    <div className="admin">
      <aside className="sidebar">
        <div className="brand">🩺 SecureLife Health <small>Admin</small></div>
        <NavLink to="/admin" end>Dashboard</NavLink>
        <NavLink to="/admin/policies">Health Plans</NavLink>
        <NavLink to="/admin/customers">Customers</NavLink>
        <NavLink to="/admin/payments">Payments</NavLink>
        <NavLink to="/admin/claims">Claims</NavLink>
        <NavLink to="/admin/notifications">Notifications</NavLink>
        <NavLink to="/admin/knowledge">Knowledge Base</NavLink>
        <div className="sidebar-foot">
          <div className="muted">{user?.email}</div>
          <button className="btn btn-ghost" onClick={async () => { await logout(); nav('/admin/login'); }}>Logout</button>
        </div>
      </aside>
      <main className="admin-main"><Outlet /></main>
    </div>
  );
}
