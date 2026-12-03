import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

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
    try { const r = await api('/templates/sync', { method: 'POST', body: { number_id: numberId } }); setMsg({ ok: true, text: `${r.count} template sync hue.` }); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }

  async function create(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const examples = form.examples.split('|').map((x) => x.trim()).filter(Boolean);
      const r = await api('/templates', { method: 'POST', body: { ...form, number_id: numberId, examples } });
      setMsg({ ok: true, text: `Meta ko bhej diya (status: ${r.status}). Approval me kuch minute se kuch ghante lagte hain, phir "Meta se sync karo" dabao.` });
      setForm(blank); setShowForm(false); await load();
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
    setBusy(false);
  }

  async function del(t) {
    if (!window.confirm(`"${t.name}" Meta se bhi delete ho jayega (saari languages). Pakka?`)) return;
    try { await api(`/templates/${t.id}`, { method: 'DELETE' }); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="page">
      <div className="row-between">
        <div>
          <h2>Templates</h2>
          <p className="muted">{number ? <>Number: <strong>{number.label}</strong>. Template WABA level pe hote hain, har number ke liye alag sync hota hai.</> : 'Pehle number chuno.'}</p>
        </div>
        <div className="row-gap">
          <button className="btn" onClick={sync} disabled={busy || !numberId}><Icon name="refresh" size={15} /> Meta se sync karo</button>
          {isAdmin && <button className="btn primary" onClick={() => setShowForm(!showForm)} disabled={!numberId}><Icon name="plus" size={15} /> Naya template</button>}
        </div>
      </div>
      {msg && <div className={msg.ok ? 'notice ok' : 'notice bad'}>{msg.text}</div>}

      {showForm && (
        <form className="panel" onSubmit={create}>
          <h3>Naya template (Meta approval ke liye)</h3>
          <div className="form-grid">
            <label>Naam (chhote letters aur _)<input value={form.name} onChange={set('name')} placeholder="diwali_offer" required /></label>
            <label>Language code<input value={form.language} onChange={set('language')} placeholder="en, hi, en_US" required /></label>
            <label>Category
              <select value={form.category} onChange={set('category')}><option>MARKETING</option><option>UTILITY</option></select>
            </label>
            <label>Footer (optional)<input value={form.footer} onChange={set('footer')} maxLength={60} /></label>
            <label className="wide">Body (variable ke liye {'{{1}}'}, {'{{2}}'} likho)
              <textarea rows={4} value={form.body} onChange={set('body')} required />
            </label>
            <label className="wide">Variables ke examples, "|" se alag (jaise: Rahul | 20% off)
              <input value={form.examples} onChange={set('examples')} />
            </label>
          </div>
          <div className="row-end"><button type="button" className="btn" onClick={() => setShowForm(false)}>Cancel</button><button className="btn primary" disabled={busy}>Meta ko bhejo</button></div>
        </form>
      )}

      <div className="tpl-grid">
        {list.map((t) => (
          <div className="num-card" key={t.id}>
            <div className="num-top">
              <div><strong>{t.name}</strong><small>{t.language} · {t.category || '—'}</small></div>
              <span className={`pill ${STATUS[t.status] || 'warn'}`}>{t.status}</span>
            </div>
            {t.header_format && <div className="tpl-foot">Header: {t.header_format === 'TEXT' ? t.header_text : `${t.header_format.toLowerCase()} (bhejte waqt URL dena hoga)`}</div>}
            <div className="tpl-prev">{t.body_text}</div>
            {t.footer_text && <div className="tpl-foot">{t.footer_text}</div>}
            <div className="row-between">
              <small className="muted">{t.var_count ? `${t.var_count} variable` : 'Variable nahi'}</small>
              {isAdmin && <button className="btn small danger" onClick={() => del(t)}><Icon name="trash" size={14} /> Delete</button>}
            </div>
          </div>
        ))}
        {!list.length && numberId && <div className="empty">Abhi koi template nahi. "Meta se sync karo" dabao.</div>}
      </div>
    </div>
  );
}
