import { useState } from 'react';
import { api, dateTime, qs } from '../../api.js';
import { useApi, ErrorBox, Field, Badge, Pager } from '../../components.jsx';

export default function SendNotifications() {
  const [page, setPage] = useState(1);
  const history = useApi(`/admin/notifications${qs({ page })}`);
  const [form, setForm] = useState({ audience: 'ALL_CUSTOMERS', userEmail: '', title: '', message: '', channels: ['IN_APP'] });
  const [err, setErr] = useState(null);
  const [ok, setOk] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const send = async (e) => {
    e.preventDefault(); setErr(null); setOk(null);
    try {
      const body = { audience: form.audience, title: form.title, message: form.message, channels: form.channels };
      if (form.audience === 'USER') {
        const found = await api(`/admin/customers${qs({ search: form.userEmail, limit: 2 })}`);
        if (found.items.length !== 1) throw new Error('Enter an email/phone that matches exactly one customer');
        body.userId = found.items[0].id;
      }
      await api('/admin/notifications', { method: 'POST', body });
      setOk('Notification sent.'); setForm({ ...form, title: '', message: '' }); history.reload();
    } catch (e2) { setErr(e2); }
  };
  const toggleChannel = (c) => setForm({ ...form, channels: form.channels.includes(c) ? form.channels.filter((x) => x !== c) : [...form.channels, c] });
  return (
    <div className="two-col">
      <form className="card form" onSubmit={send}>
        <h1>Send notification</h1>
        <ErrorBox error={err} />
        {ok && <div className="alert alert-ok">{ok}</div>}
        <Field label="Audience"><select value={form.audience} onChange={set('audience')}><option value="ALL_CUSTOMERS">All customers (in-app broadcast)</option><option value="USER">A single customer</option></select></Field>
        {form.audience === 'USER' && (<>
          <Field label="Customer email or phone"><input required value={form.userEmail} onChange={set('userEmail')} /></Field>
          <div className="row">{['IN_APP', 'EMAIL', 'SMS'].map((c) => <label key={c} className="check"><input type="checkbox" checked={form.channels.includes(c)} onChange={() => toggleChannel(c)} /> {c}</label>)}</div>
        </>)}
        <Field label="Title"><input required minLength={3} maxLength={150} value={form.title} onChange={set('title')} /></Field>
        <Field label="Message"><textarea required minLength={3} maxLength={2000} rows={5} value={form.message} onChange={set('message')} /></Field>
        <button className="btn btn-block">Send</button>
      </form>
      <div className="card">
        <h2>Sent history</h2>
        <ErrorBox error={history.error} />
        <div className="list">{history.data?.items.map((n) => (
          <div key={n.id} className="notif">
            <div className="row-between"><b>{n.title}</b><Badge value={n.audience} /></div>
            <p className="small">{n.message}</p>
            <span className="muted small">{dateTime(n.createdAt)} · {n.deliveries?.map((d) => `${d.channel}:${d.status}`).join(' · ')}</span>
          </div>
        ))}</div>
        <Pager data={history.data} page={page} setPage={setPage} />
      </div>
    </div>
  );
}
