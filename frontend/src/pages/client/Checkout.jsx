import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, money, date } from '../../api.js';
import { useApi, ErrorBox, Loading, Field, Badge } from '../../components.jsx';

// crypto.randomUUID needs a secure context; fall back to getRandomValues otherwise.
const newKey = () => (crypto.randomUUID ? crypto.randomUUID()
  : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));

export default function Checkout() {
  const { purchaseId } = useParams();
  const { data: purchase, error, loading, reload } = useApi(`/purchases/${purchaseId}`);
  const [method, setMethod] = useState('CARD');
  const [card, setCard] = useState({ number: '4111111111111111', expMonth: 12, expYear: new Date().getFullYear() + 2, cvv: '', holderName: '' });
  const [upiId, setUpiId] = useState('');
  const [bankCode, setBankCode] = useState('HDFC');
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  // One idempotency key per checkout attempt: double-clicks/retries can never double charge (BR-08).
  const [idemKey, setIdemKey] = useState(newKey);

  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;

  const pay = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const body = { purchaseId, method };
    if (method === 'CARD') body.card = { ...card, expMonth: Number(card.expMonth), expYear: Number(card.expYear), number: card.number.replace(/\s/g, '') };
    if (method === 'UPI') body.upiId = upiId;
    if (method === 'NETBANKING') body.bankCode = bankCode;
    try {
      const payment = await api('/payments', { method: 'POST', body, headers: { 'Idempotency-Key': idemKey } });
      setResult(payment);
      if (payment.status === 'FAILED') setIdemKey(newKey()); // a fresh attempt may be made
      reload();
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };

  if (purchase.status === 'ACTIVE') {
    return (
      <div className="card success-card">
        <div className="big text-ok" aria-hidden="true">✓</div>
        <h1>You're covered!</h1>
        <p>{purchase.policyName} is active.</p>
        <p>Policy number <b>{purchase.policyNumber}</b> · valid {date(purchase.startDate)} – {date(purchase.endDate)}</p>
        <Link className="btn" to="/my-policies">Go to My Policies</Link>
      </div>
    );
  }

  return (
    <div className="detail">
      <section className="card">
        <h1>Secure checkout</h1>
        {result?.status === 'FAILED' && <div className="alert alert-error">Payment failed: {result.failureReason}. Please try again.</div>}
        <ErrorBox error={err} />
        <div className="tabs">{['CARD', 'UPI', 'NETBANKING'].map((m) => <button key={m} className={`tab ${method === m ? 'active' : ''}`} onClick={() => { setMethod(m); setIdemKey(newKey()); }}>{m}</button>)}</div>
        <form onSubmit={pay} className="form">
          {method === 'CARD' && (<>
            <Field label="Card number" hint="Test: 4111 1111 1111 1111 succeeds · 4000 0000 0000 0002 is declined">
              <input required inputMode="numeric" autoComplete="cc-number" value={card.number} onChange={(e) => setCard({ ...card, number: e.target.value })} />
            </Field>
            <div className="row">
              <Field label="Exp. month"><input type="number" min={1} max={12} required value={card.expMonth} onChange={(e) => setCard({ ...card, expMonth: e.target.value })} /></Field>
              <Field label="Exp. year"><input type="number" min={2024} required value={card.expYear} onChange={(e) => setCard({ ...card, expYear: e.target.value })} /></Field>
              <Field label="CVV"><input type="password" required pattern="[0-9]{3,4}" autoComplete="cc-csc" value={card.cvv} onChange={(e) => setCard({ ...card, cvv: e.target.value })} /></Field>
            </div>
            <Field label="Name on card"><input required autoComplete="cc-name" value={card.holderName} onChange={(e) => setCard({ ...card, holderName: e.target.value })} /></Field>
          </>)}
          {method === 'UPI' && <Field label="UPI ID" hint="ids starting with 'fail' are declined in the sandbox"><input required placeholder="name@bank" value={upiId} onChange={(e) => setUpiId(e.target.value)} /></Field>}
          {method === 'NETBANKING' && <Field label="Bank"><select value={bankCode} onChange={(e) => setBankCode(e.target.value)}>{['HDFC', 'ICICI', 'SBI', 'AXIS', 'KOTAK'].map((b) => <option key={b}>{b}</option>)}</select></Field>}
          <button className="btn btn-block btn-accent" disabled={busy || purchase.status !== 'PENDING_PAYMENT'}>{busy ? 'Processing…' : `Pay ${money(purchase.totalPremium)}`}</button>
          <p className="muted small">Card details go straight to the payment gateway. We store only the brand and last 4 digits.</p>
        </form>
      </section>
      <aside className="card">
        <h2>Order summary</h2>
        <p><b>{purchase.policyName}</b> <Badge value={purchase.status} /></p>
        <table className="breakdown"><tbody>
          <tr><td>Sum insured</td><td>{money(purchase.sumInsured)}</td></tr>
          <tr><td>Term</td><td>{purchase.termYears} year(s)</td></tr>
          <tr><td>Nominee</td><td>{purchase.nominee?.name} ({purchase.nominee?.relationship})</td></tr>
          <tr className="total"><td>Total (incl. GST)</td><td>{money(purchase.totalPremium)}</td></tr>
        </tbody></table>
      </aside>
    </div>
  );
}
