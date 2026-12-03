import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth.jsx';
import { ErrorBox, Field, Brand } from '../../components.jsx';

/** Staff sign-in, rendered directly at /admin (and /admin/login) while no ADMIN is signed in. */
export default function AdminLogin() {
  const { login, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setError(null); setBusy(true);
    try {
      const user = await login(form.email, form.password);
      if (user.role !== 'ADMIN') { await logout(); throw new Error('This portal is for SecureLife staff only. Customers sign in at /login.'); }
      const target = loc.pathname.startsWith('/admin') && loc.pathname !== '/admin/login' ? loc.pathname : '/admin';
      nav(target, { replace: true });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className="admin-login">
      <div className="admin-login-wrap">
        <div className="auth-card card">
          <div className="admin-login-head">
            <Brand to={null} sub="Staff console" />
            <div>
              <h1>Staff sign in</h1>
              <p className="sub">Authorised SecureLife employees only. Activity in this console is audited.</p>
            </div>
          </div>
          <ErrorBox error={error} />
          <form className="form" onSubmit={submit}>
            <Field label="Work email"><input type="email" required autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Password"><input type="password" required autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
            <button className="btn btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in to console'}</button>
          </form>
          <p className="muted small" style={{ marginTop: '1rem' }}>Not staff? <Link to="/">Return to SecureLife</Link></p>
        </div>
        <p className="admin-login-foot">SecureLife Health Insurance · IRDAI Reg. No. 000 (demo)</p>
      </div>
    </div>
  );
}
