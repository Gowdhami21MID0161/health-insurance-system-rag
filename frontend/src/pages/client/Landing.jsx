import { Link } from 'react-router-dom';

const Icon = ({ d }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

const BENEFITS = [
  { t: 'Cashless at 10,000+ hospitals', p: 'Get treated at network hospitals without paying upfront. We settle directly with the hospital.', d: 'M3 21h18M5 21V7l7-4 7 4v14M10 9h4M12 7v4M9 21v-5h6v5' },
  { t: 'Transparent pricing', p: 'See exactly how your premium is calculated: base rate, age, add-ons and taxes. No surprises.', d: 'M4 4h16v16H4zM8 9h8M8 13h8M8 17h5' },
  { t: 'Claims that move fast', p: 'File online, upload documents from your phone and track every step until settlement.', d: 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z' },
  { t: 'Online KYC', p: 'Verify identity and address in minutes. Documents are checked instantly and ID numbers are masked.', d: 'M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3ZM9 12l2 2 4-4' },
  { t: 'Plain-language answers', p: 'Ask our assistant about waiting periods, exclusions or claims. Every answer cites the policy wording.', d: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM8 11h8M8 14h5' },
  { t: 'Cover for the whole family', p: 'Individual, family floater, senior citizen, critical illness and super top-up plans.', d: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M17 11a2.5 2.5 0 1 0 0-5M18 14c1.8.6 3 2.4 3 4.5' },
];

const STEPS = [
  { t: 'Complete KYC', p: 'Upload an identity and an address document once. Verified KYC is required before filing a claim.' },
  { t: 'File your claim', p: 'Pick the policy, the claim type and tell us what happened. We check eligibility straight away.' },
  { t: 'Upload documents', p: 'Discharge summary, bills and reports. Each document is read as you upload it.' },
  { t: 'AI-assisted review', p: 'Your claim is checked against your policy wording, waiting periods and limits, with every check shown.' },
  { t: 'Claims team decision', p: 'A SecureLife claims specialist makes the final decision. Approved amounts settle within 7 working days.' },
];

const FAQ = [
  { q: 'Can I see the plans before I sign up?', a: 'Plans and personalised premiums are available once you create a free account. It takes under a minute, and there is no obligation to buy.' },
  { q: 'Why do I need to complete KYC?', a: 'Regulations require us to verify your identity and address before paying a claim. Completing KYC early means no delay when you need to claim.' },
  { q: 'Does an AI decide my claim?', a: 'No. The AI-assisted review checks documents and policy rules and explains what it found. The final decision is always made by our claims team.' },
  { q: 'How long does a claim take?', a: 'Most claims with complete documents are decided within a few working days. You can track the status and timeline online at any time.' },
];

export default function Landing() {
  return (
    <div className="landing">
      <section className="lp-hero">
        <div className="landing-inner">
          <div>
            <span className="eyebrow">Health insurance, made clear</span>
            <h1>Protect your family's health with cover you can understand.</h1>
            <p className="lead">Cashless treatment at 10,000+ network hospitals, transparent premiums and claims you can track from start to finish.</p>
            <div className="lp-cta">
              <Link to="/register" className="btn btn-light btn-lg">Get started</Link>
              <Link to="/login" className="btn btn-outline-light btn-lg">Sign in</Link>
            </div>
            <div className="lp-hero-points"><span>No paperwork to sign up</span><span>Tax benefits under Sec. 80D</span><span>24x7 support</span></div>
          </div>
          <div className="lp-hero-card" aria-label="Claim journey summary">
            <h3>Your claim, step by step</h3>
            <ol>
              {STEPS.slice(0, 4).map((s, i) => (
                <li key={s.t}><span className="lp-dot">{i + 1}</span><div><b>{s.t}</b>{s.p.split('.')[0]}.</div></li>
              ))}
              <li><span className="lp-dot">5</span><div><b>Claims team decision</b>A specialist always makes the final call.</div></li>
            </ol>
          </div>
        </div>
      </section>

      <section className="lp-stats" aria-label="SecureLife in numbers">
        <div className="landing-inner">
          <div className="lp-stat"><b>10,000+</b><span>Network hospitals</span></div>
          <div className="lp-stat"><b>98.2%</b><span>Claims settlement ratio*</span></div>
          <div className="lp-stat"><b>2.5M+</b><span>Lives covered*</span></div>
          <div className="lp-stat"><b>24x7</b><span>Claims assistance</span></div>
        </div>
      </section>

      <section className="landing-section" id="benefits">
        <div className="landing-inner">
          <div className="section-head">
            <span className="eyebrow">Why SecureLife</span>
            <h2>Everything you need from a health insurer</h2>
            <p>Straightforward plans, honest pricing and a claims process designed around you.</p>
          </div>
          <div className="feature-grid">
            {BENEFITS.map((b) => (
              <div key={b.t} className="card feature">
                <span className="feature-icon"><Icon d={b.d} /></span>
                <h3>{b.t}</h3>
                <p>{b.p}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="landing-section lp-alt" id="claims-process">
        <div className="landing-inner">
          <div className="section-head">
            <span className="eyebrow">How claims work</span>
            <h2>From hospital to settlement in five clear steps</h2>
            <p>Every step is visible online, and you are told exactly what is needed and why.</p>
          </div>
          <ol className="steps-flow">
            {STEPS.map((s) => <li key={s.t}><b>{s.t}</b><p>{s.p}</p></li>)}
          </ol>
        </div>
      </section>

      <section className="landing-section" id="faq">
        <div className="landing-inner">
          <div className="section-head">
            <span className="eyebrow">FAQ</span>
            <h2>Common questions</h2>
          </div>
          <div className="faq">
            {FAQ.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
          </div>
        </div>
      </section>

      <section className="landing-section" style={{ paddingTop: 0 }}>
        <div className="landing-inner">
          <div className="cta-band">
            <div>
              <h2>Ready to find the right plan?</h2>
              <p>Create your free account to compare plans and get a personalised premium.</p>
            </div>
            <div className="lp-cta" style={{ marginTop: 0 }}>
              <Link to="/register" className="btn btn-light btn-lg">Get started</Link>
              <Link to="/login" className="btn btn-outline-light btn-lg">Sign in</Link>
            </div>
          </div>
          <p className="muted small" style={{ marginTop: '1rem' }}>*Illustrative figures for this demonstration application.</p>
        </div>
      </section>
    </div>
  );
}
