import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth.jsx';
import { ErrorBox, Field } from '../../components.jsx';

function AuthAside({ title, children }) {
  return (
    <div className="auth-aside">
      <span className="eyebrow">SecureLife Health Insurance</span>
      <h2>{title}</h2>
      {children}
      <ul className="ticks">
        <li>Compare plans and see your exact premium in seconds</li>
        <li>Complete KYC online with instant document checks</li>
        <li>File claims and upload documents from your phone</li>
        <li>Track every claim decision with a full timeline</li>
      </ul>
    </div>
  );
}

export function Login({ embedded = false }) {
  const { user, login, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const u = await login(form.email, form.password);
      if (u.role === 'ADMIN') { await logout(); throw new Error('Staff accounts sign in at /admin'); }
      nav(loc.state?.from || '/', { replace: true });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  if (user?.role === 'CUSTOMER' && !busy) return <Navigate to="/" replace />;
  const card = (
    <div className={`auth-card card${embedded ? ' auth-card-embedded' : ''}`}>
      <h1>Sign in</h1>
      <p className="sub">Welcome back. Sign in to view plans, policies and claims.</p>
      <ErrorBox error={error} />
      <form onSubmit={submit} className="form">
        <Field label="Email"><input type="email" required autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Password"><input type="password" required autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
        <button className="btn btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      {!embedded && <p className="muted small" style={{ marginTop: '1rem' }}>New to SecureLife? <Link to="/register">Create an account</Link></p>}
    </div>
  );
  if (embedded) return card;
  return (
    <div className="auth-shell">
      <AuthAside title="Your health cover, in one place"><p>Manage your policies, KYC and claims securely online.</p></AuthAside>
      {card}
    </div>
  );
}

export function Register({ embedded = false }) {
  const { user, register } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', phone: '', dateOfBirth: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await register(form); nav('/'); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  if (user?.role === 'CUSTOMER' && !busy) return <Navigate to="/" replace />;
  const card = (
    <div className={`auth-card card${embedded ? ' auth-card-embedded' : ''}`}>
      <h1>Create your account</h1>
      <p className="sub">It takes under a minute. You'll see our health plans right after.</p>
      <ErrorBox error={error} />
      <form onSubmit={submit} className="form">
        <Field label="Full name"><input required minLength={2} autoComplete="name" value={form.name} onChange={set('name')} /></Field>
        <Field label="Email"><input type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></Field>
        <div className="row">
          <Field label="Mobile number"><input required pattern="\+?[0-9]{10,15}" autoComplete="tel" inputMode="tel" value={form.phone} onChange={set('phone')} placeholder="9876543210" /></Field>
          <Field label="Date of birth"><input type="date" required value={form.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
        </div>
        <Field label="Password" hint="8+ characters with an upper-case letter, a lower-case letter and a digit">
          <input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} />
        </Field>
        <button className="btn btn-block" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
      </form>
      {!embedded && <p className="muted small" style={{ marginTop: '1rem' }}>Already have an account? <Link to="/login">Sign in</Link></p>}
    </div>
  );
  if (embedded) return card;
  return (
    <div className="auth-shell">
      <AuthAside title="Join SecureLife in minutes"><p>Create an account to explore plans tailored to you and your family.</p></AuthAside>
      {card}
    </div>
  );
}
