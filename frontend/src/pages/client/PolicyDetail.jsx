import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, money, dateTime } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { useApi, ErrorBox, Loading, Field } from '../../components.jsx';
import { PLAN_LABEL } from './Policies.jsx';

export default function PolicyDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const { data: p, error, loading } = useApi(`/policies/${id}`);
  const [input, setInput] = useState(null);
  const [quote, setQuote] = useState(null);
  const [nominee, setNominee] = useState({ name: '', relationship: 'SPOUSE' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const isFloater = p.category === 'FAMILY_FLOATER';
  const form = input || { age: Math.max(30, p.minAge), members: isFloater ? 2 : 1, sumInsured: p.minSumInsured, termYears: p.termOptions[0], smoker: false, preExistingConditions: false, addOns: [] };
  const set = (k, v) => { setInput({ ...form, [k]: v }); setQuote(null); };

  const calculate = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { setQuote(await api('/premiums/quote', { method: 'POST', body: { policyId: id, ...form, age: Number(form.age), members: Number(form.members), sumInsured: Number(form.sumInsured), termYears: Number(form.termYears) } })); }
    catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  const buy = async () => {
    if (!user) return nav('/login', { state: { from: `/policies/${id}` } });
    setBusy(true); setErr(null);
    try {
      const purchase = await api('/purchases', { method: 'POST', body: { quoteId: quote.id, nominee } });
      nav(`/checkout/${purchase.id}`);
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  const b = quote?.breakdown;

  return (
    <div className="detail">
      <section className="card">
        <span className="muted small">{PLAN_LABEL[p.category]} health plan · {p.code}</span>
        <h1>{p.name}</h1>
        <p>{p.description}</p>
        <div className="two-col">
          <div><h3>What's covered</h3><ul className="ticks">{p.features.map((f) => <li key={f}>{f}</li>)}</ul></div>
          <div><h3>Not covered</h3><ul className="crosses">{p.exclusions.map((f) => <li key={f}>{f}</li>)}</ul></div>
        </div>
        <h3>Eligibility</h3>
        <p className="muted">Age {p.minAge}–{p.maxAge} · Sum insured {money(p.minSumInsured)} – {money(p.maxSumInsured)} · Term {p.termOptions.join(' / ')} year(s)</p>
        {p.addOns.length > 0 && (<><h3>Optional add-ons</h3><ul>{p.addOns.map((a) => <li key={a.code}><b>{a.name}</b>: {a.description} <span className="muted">(+{a.loadingPct}% of base)</span></li>)}</ul></>)}
      </section>

      <aside className="card sticky">
        <h2>Calculate premium</h2>
        <ErrorBox error={err} />
        <form onSubmit={calculate} className="form">
          <Field label={isFloater ? 'Age of eldest member' : 'Age of insured'}><input type="number" min={p.minAge} max={p.maxAge} required value={form.age} onChange={(e) => set('age', e.target.value)} /></Field>
          <Field label={`Sum insured (${money(form.sumInsured)})`}>
            <input type="range" min={p.minSumInsured} max={p.maxSumInsured} step={Math.max(1000, Math.round((p.maxSumInsured - p.minSumInsured) / 100 / 1000) * 1000)} value={form.sumInsured} onChange={(e) => set('sumInsured', e.target.value)} />
          </Field>
          <Field label="Policy term"><select value={form.termYears} onChange={(e) => set('termYears', e.target.value)}>{p.termOptions.map((t) => <option key={t} value={t}>{t} year{t > 1 ? 's' : ''}</option>)}</select></Field>
          {isFloater && (
            <Field label="Members to cover" hint="You, spouse, children, parents (max 6)">
              <select value={form.members} onChange={(e) => set('members', e.target.value)}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} member{n > 1 ? 's' : ''}</option>)}</select>
            </Field>
          )}
          <label className="check"><input type="checkbox" checked={form.smoker} onChange={(e) => set('smoker', e.target.checked)} /> Smoker / tobacco user</label>
          <label className="check"><input type="checkbox" checked={form.preExistingConditions} onChange={(e) => set('preExistingConditions', e.target.checked)} /> Pre-existing illness (diabetes, BP, thyroid…)</label>
          {p.addOns.map((a) => (
            <label className="check" key={a.code}>
              <input type="checkbox" checked={form.addOns.includes(a.code)} onChange={(e) => set('addOns', e.target.checked ? [...form.addOns, a.code] : form.addOns.filter((c) => c !== a.code))} /> {a.name}
            </label>
          ))}
          <button className="btn btn-block" disabled={busy}>{busy && !quote ? 'Calculating…' : 'Get my premium'}</button>
        </form>

        {quote && (
          <div className="quote">
            <table className="breakdown"><tbody>
              <tr><td>Base premium</td><td>{money(b.basePremium)}</td></tr>
              <tr><td>Age factor</td><td>× {b.ageFactor}</td></tr>
              {b.riskLoadings.map((r) => <tr key={r.label}><td>{r.label}</td><td>+ {money(r.amount)}</td></tr>)}
              {b.addOns.map((a) => <tr key={a.code}><td>{a.label}</td><td>+ {money(a.amount)}</td></tr>)}
              <tr><td>Annual premium</td><td>{money(b.annualPremium)}</td></tr>
              {b.termDiscountPct > 0 && <tr><td>{b.termYears}-year discount</td><td>− {b.termDiscountPct}%</td></tr>}
              <tr><td>Net premium ({b.termYears} yr)</td><td>{money(b.netPremium)}</td></tr>
              <tr><td>GST {b.taxRatePct}%</td><td>+ {money(b.tax)}</td></tr>
              <tr className="total"><td>Total payable</td><td>{money(b.totalPremium)}</td></tr>
            </tbody></table>
            <p className="muted small">Quote valid until {dateTime(quote.expiresAt)}</p>
            {user && (
              <div className="form">
                <Field label="Nominee name"><input required value={nominee.name} onChange={(e) => setNominee({ ...nominee, name: e.target.value })} /></Field>
                <Field label="Relationship"><select value={nominee.relationship} onChange={(e) => setNominee({ ...nominee, relationship: e.target.value })}>{['SPOUSE', 'CHILD', 'PARENT', 'SIBLING', 'OTHER'].map((r) => <option key={r}>{r}</option>)}</select></Field>
              </div>
            )}
            <button className="btn btn-block btn-accent" disabled={busy || (user && nominee.name.length < 2)} onClick={buy}>
              {user ? 'Buy this policy' : 'Login to buy'}
            </button>
            {!user && <p className="muted small">After logging in, recalculate so the quote is linked to your account.</p>}
          </div>
        )}
      </aside>
    </div>
  );
}
