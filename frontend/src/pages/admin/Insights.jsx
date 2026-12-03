import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money, dateTime } from '../../api.js';
import { useApi, ErrorBox, Loading, Badge } from '../../components.jsx';

const pct = (v, digits = 1) => (v === null || v === undefined ? '—' : `${(Number(v) * 100).toFixed(digits)}%`);

function ModelCard({ model, onTrain, training, trainErr, justTrained }) {
  return (
    <div className="card">
      <div className="row-between">
        <div style={{ display: 'block' }}>
          <h2 style={{ margin: 0 }}>Approval model</h2>
          <span className="muted small">Logistic model trained on historical claim decisions{model?.version ? ` · ${model.version}` : ''}</span>
        </div>
        <button className="btn" disabled={training} onClick={onTrain}>{training ? 'Training on historical data…' : 'Retrain model on historical data'}</button>
      </div>
      <ErrorBox error={trainErr} />
      {justTrained && <div className="alert alert-ok" style={{ marginTop: '.8rem' }}>Model retrained: accuracy {pct(model?.accuracy)}, AUC {model?.auc != null ? Number(model.auc).toFixed(3) : '—'} on {model?.samples ?? '—'} samples.</div>}
      {model ? (
        <div className="kpis" style={{ marginTop: '1rem', marginBottom: 0 }}>
          <div className="mini-card kpi"><span className="muted">Accuracy</span><b>{pct(model.accuracy)}</b></div>
          <div className="mini-card kpi"><span className="muted">AUC</span><b>{model.auc != null ? Number(model.auc).toFixed(3) : '—'}</b></div>
          <div className="mini-card kpi"><span className="muted">Training samples</span><b>{model.samples ?? '—'}</b></div>
          <div className="mini-card kpi"><span className="muted">Trained</span><b style={{ fontSize: '1rem' }}>{dateTime(model.trainedAt)}</b></div>
        </div>
      ) : <p className="muted">No model trained yet. Train it on historical decisions to see approval likelihoods.</p>}
    </div>
  );
}

function FeatureWeights({ features = [] }) {
  const rows = [...features].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  const max = Math.max(0.0001, ...rows.map((f) => Math.abs(f.weight)));
  return (
    <div className="card">
      <h3>Feature weights</h3>
      <p className="muted small">Positive weights (teal) raise the approval likelihood; negative weights (red) lower it.</p>
      <div className="bars">
        {rows.map((f) => {
          const w = Number(f.weight) || 0;
          const width = `${(Math.abs(w) / max) * 50}%`;
          return (
            <div key={f.name} className="wbar-row">
              <span className="bar-label" title={f.name}>{f.label || f.name}</span>
              <div className="wbar-track"><div className={`wbar-fill ${w >= 0 ? 'pos' : 'neg'}`} style={{ width }} /></div>
              <span className={`wbar-val ${w >= 0 ? 'factor-pos' : 'factor-neg'}`}>{w >= 0 ? '+' : ''}{w.toFixed(2)}</span>
            </div>
          );
        })}
        {rows.length === 0 && <p className="muted">No features yet.</p>}
      </div>
    </div>
  );
}

function PatternTable({ title, rows = [] }) {
  return (
    <div className="card">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="muted">No data yet.</p> : (
        <div className="table-scroll"><table className="table" style={{ boxShadow: 'none' }}>
          <thead><tr><th>Segment</th><th className="num">Claims</th><th>Approval rate</th><th className="num">Avg amount</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.key}>
              <td>{r.label || r.key}</td>
              <td className="num">{r.claims}</td>
              <td>
                <div className="score"><div className="score-track"><div className={`score-fill ${r.approvalRatePct >= 70 ? '' : r.approvalRatePct >= 40 ? 'mid' : 'low'}`} style={{ width: `${Math.max(0, Math.min(100, r.approvalRatePct || 0))}%` }} /></div><b>{r.approvalRatePct != null ? `${Number(r.approvalRatePct).toFixed(0)}%` : '—'}</b></div>
              </td>
              <td className="num">{money(r.avgAmount)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

export default function Insights() {
  const { data, error, loading, reload } = useApi('/admin/claims/insights');
  const [model, setModel] = useState(null);
  const [training, setTraining] = useState(false);
  const [trainErr, setTrainErr] = useState(null);
  const [justTrained, setJustTrained] = useState(false);
  useEffect(() => { if (data?.model) setModel(data.model); }, [data]);

  const train = async () => {
    setTrainErr(null); setTraining(true); setJustTrained(false);
    try {
      const m = await api('/admin/claims/model/train', { method: 'POST' });
      setModel(m); setJustTrained(true); reload();
    } catch (e) { setTrainErr(e); } finally { setTraining(false); }
  };

  if (loading && !data) return <Loading />;
  const p = data?.patterns || {};
  const list = [...(data?.approvalList || [])].sort((a, b) => (b.probability ?? -1) - (a.probability ?? -1));
  return (
    <>
      <div className="page-head">
        <div><h1>Approval Insights</h1><p>How claim characteristics relate to approvals, and the advisory model's view of open claims.</p></div>
      </div>
      <ErrorBox error={error} />
      <div className="alert alert-info">Advisory only — the decision comes from policy rules and the claims team. The model never approves or rejects a claim.</div>
      <div className="stack">
        <ModelCard model={model} onTrain={train} training={training} trainErr={trainErr} justTrained={justTrained} />
        <div className="two-col">
          <FeatureWeights features={model?.features} />
          <div className="card">
            <h3>Business rules</h3>
            {data?.rules?.length ? <ol className="small" style={{ paddingLeft: '1.2rem', margin: 0, display: 'flex', flexDirection: 'column', gap: '.4rem' }}>{data.rules.map((r) => <li key={r}>{r}</li>)}</ol> : <p className="muted">No rules returned.</p>}
          </div>
        </div>
        <div className="two-col">
          <PatternTable title="By area (urban vs semi-urban vs rural)" rows={p.byArea} />
          <PatternTable title="By amount tier" rows={p.byTier} />
          <PatternTable title="By claim type" rows={p.byType} />
          <PatternTable title="By claim history" rows={p.byHistory} />
        </div>
        <div className="card">
          <div className="row-between"><h3 style={{ margin: 0 }}>Approval list</h3><span className="muted small">Sorted by approval likelihood · open claims in the <Link to="/admin/claims">Claims</Link> queue</span></div>
          {list.length === 0 ? <p className="muted">No claims to score yet.</p> : (
            <div className="table-scroll" style={{ marginTop: '.8rem' }}><table className="table" style={{ boxShadow: 'none' }}>
              <thead><tr><th>Claim #</th><th>Policy</th><th>Type</th><th className="num">Amount</th><th>Area</th><th>Tier</th><th>AI check</th><th>Status</th><th className="num">Likelihood</th><th>Band</th><th /></tr></thead>
              <tbody>{list.map((c) => (
                <tr key={c.claimId}>
                  <td className="mono small">{c.claimNumber}</td>
                  <td>{c.policyName}</td>
                  <td className="small">{String(c.claimType || '').replace(/_/g, ' ')}</td>
                  <td className="num">{money(c.amount)}</td>
                  <td><Badge value={c.areaType} /></td>
                  <td>{(() => { const t = typeof c.tier === 'object' ? c.tier?.level : c.tier; return t ? <span className={`badge badge-tier-${t}`}>Tier {t}</span> : '—'; })()}</td>
                  <td>{c.aiDecision ? <Badge value={c.aiDecision} /> : '—'}</td>
                  <td><Badge value={c.status} /></td>
                  <td className="num"><b>{c.probability != null ? `${Math.round(c.probability * 100)}%` : '—'}</b></td>
                  <td><Badge value={c.band} /></td>
                  <td><Link to="/admin/claims" className="btn btn-sm btn-ghost">Open claims</Link></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      </div>
    </>
  );
}
