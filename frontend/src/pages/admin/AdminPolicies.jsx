import { useState } from 'react';
import { api, money, qs } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge, Field, Pager } from '../../components.jsx';
import { PLAN_LABEL } from '../client/Policies.jsx';

const EMPTY = { code: '', name: '', category: 'INDIVIDUAL', description: '', features: '', exclusions: '', ratePerThousand: 10, minSumInsured: 100000, maxSumInsured: 1000000, termOptions: '1', minAge: 18, maxAge: 65, addOns: '[]', status: 'ACTIVE' };

function toForm(p) {
  return { ...p, features: p.features.join('\n'), exclusions: p.exclusions.join('\n'), termOptions: p.termOptions.join(','), addOns: JSON.stringify(p.addOns, null, 2) };
}
function toBody(f) {
  const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
  return {
    code: f.code, name: f.name, category: f.category, description: f.description, status: f.status === 'RETIRED' ? undefined : f.status,
    features: lines(f.features), exclusions: lines(f.exclusions),
    ratePerThousand: Number(f.ratePerThousand), minSumInsured: Number(f.minSumInsured), maxSumInsured: Number(f.maxSumInsured),
    termOptions: f.termOptions.split(',').map((x) => Number(x.trim())).filter(Boolean),
    minAge: Number(f.minAge), maxAge: Number(f.maxAge), addOns: JSON.parse(f.addOns || '[]'),
  };
}

export default function AdminPolicies() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useApi(`/admin/policies${qs({ page, status })}`);
  const [editing, setEditing] = useState(null); // { id?, form }
  const [err, setErr] = useState(null);

  const save = async (e) => {
    e.preventDefault(); setErr(null);
    try {
      const body = toBody(editing.form);
      if (editing.id) await api(`/admin/policies/${editing.id}`, { method: 'PUT', body });
      else await api('/admin/policies', { method: 'POST', body });
      setEditing(null); reload();
    } catch (e2) { setErr(e2 instanceof SyntaxError ? new Error('Add-ons must be valid JSON') : e2); }
  };
  const retire = async (p) => {
    if (!window.confirm(`Retire "${p.name}"? Customers will no longer see it. Existing policies stay valid.`)) return;
    await api(`/admin/policies/${p.id}`, { method: 'DELETE' }); reload();
  };
  const set = (k) => (e) => setEditing({ ...editing, form: { ...editing.form, [k]: e.target.value } });

  return (
    <>
      <div className="row-between">
        <h1>Health plans</h1>
        <div>
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option><option>ACTIVE</option><option>INACTIVE</option><option>RETIRED</option></select>
          <button className="btn" onClick={() => setEditing({ form: EMPTY })}>+ New health plan</button>
        </div>
      </div>
      <ErrorBox error={error} />
      {editing && (
        <div className="modal" onClick={() => setEditing(null)}>
          <form className="card modal-body form" onClick={(e) => e.stopPropagation()} onSubmit={save}>
            <h2>{editing.id ? 'Edit policy' : 'New policy'}</h2>
            <ErrorBox error={err} />
            <div className="row">
              <Field label="Code"><input required pattern="[A-Z0-9\-]{3,20}" value={editing.form.code} onChange={set('code')} /></Field>
              <Field label="Name"><input required value={editing.form.name} onChange={set('name')} /></Field>
              <Field label="Plan type"><select value={editing.form.category} onChange={set('category')}>{Object.entries(PLAN_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field label="Status"><select value={editing.form.status} onChange={set('status')}><option>ACTIVE</option><option>INACTIVE</option></select></Field>
            </div>
            <Field label="Description"><textarea required minLength={10} rows={2} value={editing.form.description} onChange={set('description')} /></Field>
            <div className="row">
              <Field label="Features (one per line)"><textarea rows={4} value={editing.form.features} onChange={set('features')} /></Field>
              <Field label="Exclusions (one per line)"><textarea rows={4} value={editing.form.exclusions} onChange={set('exclusions')} /></Field>
            </div>
            <div className="row">
              <Field label="Rate / ₹1000 SI"><input type="number" step="0.01" required value={editing.form.ratePerThousand} onChange={set('ratePerThousand')} /></Field>
              <Field label="Min SI"><input type="number" required value={editing.form.minSumInsured} onChange={set('minSumInsured')} /></Field>
              <Field label="Max SI"><input type="number" required value={editing.form.maxSumInsured} onChange={set('maxSumInsured')} /></Field>
            </div>
            <div className="row">
              <Field label="Terms (years, comma sep.)"><input required value={editing.form.termOptions} onChange={set('termOptions')} /></Field>
              <Field label="Min age"><input type="number" required value={editing.form.minAge} onChange={set('minAge')} /></Field>
              <Field label="Max age"><input type="number" required value={editing.form.maxAge} onChange={set('maxAge')} /></Field>
            </div>
            <Field label="Add-ons (JSON)" hint='[{"code":"OPD","name":"OPD cover","description":"…","loadingPct":10}]'><textarea rows={4} className="mono" value={editing.form.addOns} onChange={set('addOns')} /></Field>
            <div className="row-between"><button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button><button className="btn">Save</button></div>
          </form>
        </div>
      )}
      {loading ? <Loading /> : (
        <table className="table">
          <thead><tr><th>Code</th><th>Name</th><th>Plan type</th><th>Rate/1000</th><th>Sum insured</th><th>Ages</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.items.map((p) => (
            <tr key={p.id}>
              <td className="mono">{p.code}</td><td>{p.name}</td><td>{PLAN_LABEL[p.category] || p.category}</td><td>{p.ratePerThousand}</td>
              <td>{money(p.minSumInsured)} – {money(p.maxSumInsured)}</td><td>{p.minAge}–{p.maxAge}</td><td><Badge value={p.status} /></td>
              <td className="actions">{p.status !== 'RETIRED' && (<><button className="btn btn-sm btn-ghost" onClick={() => setEditing({ id: p.id, form: toForm(p) })}>Edit</button><button className="btn btn-sm btn-danger" onClick={() => retire(p)}>Retire</button></>)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <Pager data={data} page={page} setPage={setPage} />
    </>
  );
}
