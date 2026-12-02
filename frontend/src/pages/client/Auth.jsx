import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth.jsx';
import { ErrorBox, Field } from '../../components.jsx';

export function Login({ embedded = false }) {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const user = await login(form.email, form.password);
      nav(user.role === 'ADMIN' ? '/admin' : loc.state?.from || '/', { replace: true });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className={`auth-card card${embedded ? ' auth-card-embedded' : ''}`}>
      <h1>Welcome back</h1>
      <ErrorBox error={error} />
      <form onSubmit={submit} className="form">
        <Field label="Email"><input type="email" required autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Password"><input type="password" required autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
        <button className="btn btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Login'}</button>
      </form>
      {!embedded && <p className="muted">New here? <Link to="/register">Create an account</Link></p>}
    </div>
  );
}

export function Register({ embedded = false }) {
  const { register } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', phone: '', dateOfBirth: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await register(form); nav('/'); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className={`auth-card card${embedded ? ' auth-card-embedded' : ''}`}>
      <h1>Create your account</h1>
      <ErrorBox error={error} />
      <form onSubmit={submit} className="form">
        <Field label="Full name"><input required minLength={2} value={form.name} onChange={set('name')} /></Field>
        <Field label="Email"><input type="email" required value={form.email} onChange={set('email')} /></Field>
        <Field label="Mobile number"><input required pattern="\+?[0-9]{10,15}" value={form.phone} onChange={set('phone')} placeholder="9876543210" /></Field>
        <Field label="Date of birth"><input type="date" required value={form.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
        <Field label="Password" hint="8+ chars with upper-case, lower-case and a digit">
          <input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} />
        </Field>
        <button className="btn btn-block" disabled={busy}>{busy ? 'Creating…' : 'Register'}</button>
      </form>
      {!embedded && <p className="muted">Already registered? <Link to="/login">Login</Link></p>}
    </div>
  );
}
