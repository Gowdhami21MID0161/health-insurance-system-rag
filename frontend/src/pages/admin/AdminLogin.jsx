import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth.jsx';
import { ErrorBox, Field } from '../../components.jsx';

export default function AdminLogin({ embedded = false }) {
  const { login, logout } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setError(null); setBusy(true);
    try {
      const user = await login(form.email, form.password);
      if (user.role !== 'ADMIN') { await logout(); throw new Error('This portal is for insurer staff only.'); }
      nav('/admin', { replace: true });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className={`admin-login${embedded ? ' admin-login-embedded' : ''}`}>
      <div className="auth-card card">
        <h2>{embedded ? 'Admin sign in' : '🩺 SecureLife Health · Staff'}</h2>
        <ErrorBox error={error} />
        <form className="form" onSubmit={submit}>
          <Field label="Email"><input type="email" required autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Password"><input type="password" required autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
          <button className="btn btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Admin login'}</button>
        </form>
      </div>
    </div>
  );
}
