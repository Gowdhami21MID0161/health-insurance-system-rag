import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, date, getSession, setSession } from '../../api.js';
import { useApi, ErrorBox, Loading, Field, Badge } from '../../components.jsx';

const AREA_LABEL = { URBAN: 'Urban', SEMI_URBAN: 'Semi-urban', RURAL: 'Rural' };
const fmtAddress = (a) => (a ? [a.line1, a.city, a.state, a.postalCode].filter(Boolean).join(', ') : '');

function toForm(u) {
  return { name: u.name || '', phone: u.phone || '', line1: u.address?.line1 || '', city: u.address?.city || '', state: u.address?.state || '', postalCode: u.address?.postalCode || '' };
}

export default function Profile() {
  const { data: me, error, loading, reload } = useApi('/users/me');
  const [form, setForm] = useState(null);
  const [err, setErr] = useState(null);
  const [ok, setOk] = useState(null);
  const [busy, setBusy] = useState(false);

  if (loading && !me) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!me) return null;
  const editing = form !== null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault(); setErr(null); setOk(null); setBusy(true);
    const orig = toForm(me);
    const body = {};
    if (form.name.trim() !== orig.name) body.name = form.name.trim();
    if (form.phone.trim() !== orig.phone) body.phone = form.phone.trim();
    const addrKeys = ['line1', 'city', 'state', 'postalCode'];
    if (addrKeys.some((k) => form[k].trim() !== orig[k])) {
      body.address = Object.fromEntries(addrKeys.map((k) => [k, form[k].trim()]).filter(([, v]) => v !== ''));
    }
    if (Object.keys(body).length === 0) { setForm(null); setBusy(false); return; }
    try {
      const updated = await api('/users/me', { method: 'PATCH', body });
      const s = getSession();
      if (s?.user && updated?.name) setSession({ ...s, user: { ...s.user, name: updated.name, phone: updated.phone } });
      setForm(null); setOk('Profile updated.'); reload();
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };

  const kyc = me.kycStatus || 'NOT_STARTED';
  return (
    <div className="narrow">
      <div className="page-head">
        <div className="profile-head">
          <span className="avatar-lg" aria-hidden="true">{(me.name || '?').trim().charAt(0).toUpperCase()}</span>
          <div><h1>{me.name}</h1><p>Customer since {date(me.createdAt)}</p></div>
        </div>
        {!editing && <button className="btn btn-ghost" onClick={() => { setForm(toForm(me)); setOk(null); }}>Edit profile</button>}
      </div>
      {ok && <div className="alert alert-ok">{ok}</div>}

      <div className="two-col" style={{ marginBottom: '1rem' }}>
        <div className="card">
          <h3>KYC status</h3>
          <p><Badge value={kyc} /></p>
          <p className="muted small">{kyc === 'VERIFIED' ? 'Your identity and address are verified. You can file claims.' : 'KYC must be verified before you can file a claim.'}</p>
          <Link to="/kyc" className="btn btn-sm btn-ghost">{kyc === 'VERIFIED' ? 'View KYC' : 'Complete KYC'}</Link>
        </div>
        <div className="card">
          <h3>Area type</h3>
          <p>{me.areaType ? <Badge value={me.areaType} /> : <span className="muted">Not determined yet</span>}</p>
          <p className="muted small">{me.areaType ? `Classified as ${AREA_LABEL[me.areaType] || me.areaType} from your verified address.` : 'Determined from your address once KYC documents are verified.'}</p>
        </div>
      </div>

      {!editing ? (
        <div className="card">
          <h2>Personal details</h2>
          <table className="breakdown"><tbody>
            <tr><td>Full name</td><td>{me.name}</td></tr>
            <tr><td>Email</td><td>{me.email}</td></tr>
            <tr><td>Mobile</td><td>{me.phone || '—'}</td></tr>
            <tr><td>Date of birth</td><td>{date(me.dateOfBirth)}</td></tr>
            <tr><td>Address</td><td>{fmtAddress(me.address) || <span className="muted">Not added</span>}</td></tr>
          </tbody></table>
          <p className="muted small">Email and date of birth can't be changed online. Contact support if they are incorrect.</p>
        </div>
      ) : (
        <form className="card form" onSubmit={save}>
          <h2>Edit details</h2>
          <ErrorBox error={err} />
          <div className="row">
            <Field label="Full name"><input required minLength={2} maxLength={100} value={form.name} onChange={set('name')} /></Field>
            <Field label="Mobile number" hint="10–15 digits, optional leading +"><input required inputMode="tel" value={form.phone} onChange={set('phone')} /></Field>
          </div>
          <Field label="Address line"><input value={form.line1} onChange={set('line1')} placeholder="House / flat, street, locality" /></Field>
          <div className="row">
            <Field label="City"><input value={form.city} onChange={set('city')} /></Field>
            <Field label="State"><input value={form.state} onChange={set('state')} /></Field>
            <Field label="PIN code" hint="6 digits"><input inputMode="numeric" value={form.postalCode} onChange={set('postalCode')} /></Field>
          </div>
          <div className="row-between">
            <button type="button" className="btn btn-ghost" onClick={() => { setForm(null); setErr(null); }}>Cancel</button>
            <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form>
      )}
    </div>
  );
}
