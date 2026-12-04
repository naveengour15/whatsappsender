import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon, RingGauge } from './ui.jsx';

const STATUS = { APPROVED: 'ok', PENDING: 'warn', REJECTED: 'bad', PAUSED: 'warn', DISABLED: 'bad' };
const blank = { name: '', language: 'en', category: 'MARKETING', body: '', footer: '', examples: '' };

export default function Templates({ numberId, number, isAdmin }) {
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [form, setForm] = useState(blank);
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    if (!numberId) return;
    setList(await api(`/templates?number_id=${numberId}`));
  }, [numberId]);
  useEffect(() => { load(); }, [load]);

  async function sync() {
    setBusy(true); setMsg(null);
    try { const r = await api('/templates/sync', { method: 'POST', body: { number_id: numberId } }); setMsg({ ok: true, text: `Synced ${r.count} templates from Meta.` }); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }

  async function create(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const examples = form.examples.split('|').map((x) => x.trim()).filter(Boolean);
      const r = await api('/templates', { method: 'POST', body: { ...form, number_id: numberId, examples } });
      setMsg({ ok: true, text: `Submitted to Meta (status: ${r.status}). Approval usually takes a few minutes — click "Sync from Meta" to refresh.` });
      setForm(blank); setShowForm(false); await load();
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
    setBusy(false);
  }

  async function del(t) {
    if (!window.confirm(`Delete "${t.name}" from Meta as well (all languages)?`)) return;
    try { await api(`/templates/${t.id}`, { method: 'DELETE' }); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const approved = list.filter((t) => t.status === 'APPROVED').length;
  const pending = list.filter((t) => t.status === 'PENDING').length;
  const approvalPct = list.length ? Math.round((approved / list.length) * 100) : 0;

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>Templates</h2>
          <p className="muted">{number ? <>Number: <strong>{number.label}</strong> · Templates are managed at the WABA level and synced per number.</> : 'Select a WhatsApp number first.'}</p>
        </div>
        <div className="row-gap">
          <button className="btn" onClick={sync} disabled={busy || !numberId}><Icon name="refresh" size={15} /> Sync from Meta</button>
          {isAdmin && <button className="btn primary" onClick={() => setShowForm(!showForm)} disabled={!numberId}><Icon name="plus" size={15} /> New Template</button>}
        </div>
      </div>

      <div className="kpi-grid three">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Approval Rate</span>
            <strong className="kpi-val">{approvalPct}%</strong>
            <small className="kpi-sub">{approved} of {list.length} approved</small>
          </div>
          <RingGauge percent={approvalPct} />
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Ready for Broadcast</span>
            <strong className="kpi-val">{approved}</strong>
            <small className="kpi-sub ok-txt">Approved by Meta</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="template" size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Pending Review</span>
            <strong className="kpi-val">{pending}</strong>
            <small className="kpi-sub">{list.length - approved - pending} rejected / paused</small>
          </div>
          <span className="kpi-badge-ic warn"><Icon name="refresh" size={19} /></span>
        </div>
      </div>

      {msg && <div className={msg.ok ? 'notice ok' : 'notice bad'}>{msg.text}</div>}

      {showForm && (
        <form className="panel" onSubmit={create}>
          <h3>Create Template (Submit for Meta Approval)</h3>
          <div className="form-grid">
            <label>Template Name (lowercase & underscores)<input value={form.name} onChange={set('name')} placeholder="seasonal_offer" required /></label>
            <label>Language Code<input value={form.language} onChange={set('language')} placeholder="en, hi, en_US" required /></label>
            <label>Category
              <select value={form.category} onChange={set('category')}><option>MARKETING</option><option>UTILITY</option></select>
            </label>
            <label>Footer (optional)<input value={form.footer} onChange={set('footer')} maxLength={60} placeholder="Reply STOP to opt out" /></label>
            <label className="wide">Body Text (use {'{{1}}'}, {'{{2}}'} for variables)
              <textarea rows={4} value={form.body} onChange={set('body')} required />
            </label>
            <label className="wide">Variable Examples (separated by "|", e.g. Alex | 20% off)
              <input value={form.examples} onChange={set('examples')} />
            </label>
          </div>
          <div className="row-end"><button type="button" className="btn" onClick={() => setShowForm(false)}>Cancel</button><button className="btn primary" disabled={busy}>Submit to Meta</button></div>
        </form>
      )}

      <div className="tpl-grid">
        {list.map((t, idx) => (
          <div className="num-card" key={t.id} style={{ '--i': idx }}>
            <div className="num-top">
              <div><strong>{t.name}</strong><small>{t.language} · {t.category || '—'}</small></div>
              <span className={`pill ${STATUS[t.status] || 'warn'}`}>{t.status}</span>
            </div>
            {t.header_format && <div className="tpl-foot">Header: {t.header_format === 'TEXT' ? t.header_text : `${t.header_format.toLowerCase()} (requires public URL when sending)`}</div>}
            <div className="tpl-prev">{t.body_text}</div>
            {t.footer_text && <div className="tpl-foot">{t.footer_text}</div>}
            <div className="row-between">
              <small className="muted">{t.var_count ? `${t.var_count} ${t.var_count === 1 ? 'variable' : 'variables'}` : 'No variables'}</small>
              {isAdmin && <button className="btn small danger" onClick={() => del(t)}><Icon name="trash" size={14} /> Delete</button>}
            </div>
          </div>
        ))}
        {!list.length && numberId && <div className="empty panel">No templates found yet. Click "Sync from Meta" to fetch them.</div>}
      </div>
    </div>
  );
}
