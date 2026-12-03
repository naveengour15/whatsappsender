import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

const empty = { label: '', phone_number_id: '', waba_id: '', access_token: '', pin: '' };

export default function Numbers({ numbers, isAdmin, reload, onAdded }) {
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [info, setInfo] = useState(null);
  const [logs, setLogs] = useState([]);
  const [openLog, setOpenLog] = useState(null);

  async function loadLogs() { try { setLogs(await api('/numbers/webhook-logs')); } catch { /* ignore */ } }
  useEffect(() => {
    if (!isAdmin) return;
    api('/numbers/webhook-info').then(setInfo).catch(() => {});
    loadLogs();
  }, [isAdmin]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function add(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api('/numbers', { method: 'POST', body: form });
      setForm(empty);
      setMsg({ ok: true, text: 'Number add ho gaya.', warnings: r.warnings });
      await reload();
      onAdded(r.number.id);
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
    setBusy(false);
  }

  async function resub(n) {
    try { await api(`/numbers/${n.id}/resubscribe`, { method: 'POST' }); setMsg({ ok: true, text: `${n.label}: webhook subscribe ho gaya.` }); }
    catch (e) { setMsg({ ok: false, text: `${n.label}: ${e.message}` }); }
    reload();
  }
  async function toggle(n) { await api(`/numbers/${n.id}`, { method: 'PATCH', body: { is_active: !n.is_active } }); reload(); }
  async function newToken(n) {
    const t = window.prompt(`${n.label} ka naya access token:`);
    if (!t) return;
    try { await api(`/numbers/${n.id}`, { method: 'PATCH', body: { access_token: t } }); setMsg({ ok: true, text: 'Token update ho gaya.' }); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }
  async function del(n) {
    if (!window.confirm(`"${n.label}" delete karoge? Iske saare chats aur msg bhi hat jayenge.`)) return;
    await api(`/numbers/${n.id}`, { method: 'DELETE' }); reload();
  }

  const callback = `${location.origin}/webhook`;

  return (
    <div className="page">
      <h2>WhatsApp Numbers</h2>
      <p className="muted">Har number ka token, Phone Number ID aur WABA ID alag save hota hai. Upar switcher se number badlo to inbox bhi badal jayega.</p>
      {msg && (
        <div className={msg.ok ? 'notice ok' : 'notice bad'}>
          {msg.text}
          {msg.warnings?.map((w, i) => <div key={i}>⚠ {w}</div>)}
        </div>
      )}

      <div className="num-grid">
        {numbers.map((n) => (
          <div className="num-card" key={n.id}>
            <div className="num-top">
              <div><strong>{n.label}</strong><small>{n.display_phone || '—'}{n.verified_name ? ` · ${n.verified_name}` : ''}</small></div>
              <div className="num-pills">
                <span className={`pill ${n.is_active ? 'ok' : 'warn'}`}>{n.is_active ? 'Active' : 'Band'}</span>
                <span className={`pill ${n.subscribed ? 'ok' : 'bad'}`}>{n.subscribed ? 'Webhook on' : 'Webhook off'}</span>
              </div>
            </div>
            <dl>
              <dt>Phone Number ID</dt><dd>{n.phone_number_id}</dd>
              <dt>WABA ID</dt><dd>{n.waba_id}</dd>
            </dl>
            {isAdmin && (
              <div className="num-actions">
                <button className="btn small" onClick={() => resub(n)}><Icon name="refresh" size={14} /> Webhook subscribe</button>
                <button className="btn small" onClick={() => newToken(n)}>Token badlo</button>
                <button className="btn small" onClick={() => toggle(n)}>{n.is_active ? 'Band karo' : 'Chalu karo'}</button>
                <button className="btn small danger" onClick={() => del(n)}>Delete</button>
              </div>
            )}
          </div>
        ))}
        {!numbers.length && <div className="empty">Abhi koi number nahi. Neeche se add karo.</div>}
      </div>

      {isAdmin && (
        <>
          <form className="panel" onSubmit={add}>
            <h3>Naya number add karo</h3>
            <div className="form-grid">
              <label>Naam (jaise Sales, Support)<input value={form.label} onChange={set('label')} required /></label>
              <label>Phone Number ID<input value={form.phone_number_id} onChange={set('phone_number_id')} required /></label>
              <label>WABA ID<input value={form.waba_id} onChange={set('waba_id')} required /></label>
              <label>Two-step PIN (optional)<input value={form.pin} onChange={set('pin')} placeholder="6 digit, sirf register ke liye" /></label>
              <label className="wide">Access Token (System User, permanent)<input type="password" value={form.access_token} onChange={set('access_token')} required autoComplete="off" /></label>
            </div>
            <div className="row-end"><button className="btn primary" disabled={busy}>{busy ? 'Meta se check ho raha hai…' : 'Verify karke add karo'}</button></div>
          </form>

          <div className="panel">
            <h3>Meta webhook setup</h3>
            <p className="muted">Meta App → WhatsApp → Configuration me ye daalo aur <strong>messages</strong> field subscribe karo. Teeno numbers ke liye yahi ek webhook chalega.</p>
            <dl className="kv">
              <dt>Callback URL</dt><dd>{callback}</dd>
              <dt>Verify token</dt><dd>{info?.verify_token || '—'}</dd>
              <dt>Signature check</dt><dd>{info?.signature_check ? 'On (META_APP_SECRET set hai)' : 'Off (META_APP_SECRET set nahi)'}</dd>
            </dl>
          </div>

          <div className="panel">
            <div className="row-between"><h3>Webhook logs</h3><button className="btn small" onClick={loadLogs}><Icon name="refresh" size={14} /> Refresh</button></div>
            <p className="muted">Reply nahi aa raha to yahan dekho Meta se kuch aaya ya nahi. Kuch nahi aaya to webhook Meta me sahi set nahi hai.</p>
            {logs.length === 0 && <div className="empty">Abhi tak Meta se koi event nahi aaya.</div>}
            {logs.map((l) => (
              <div key={l.id} className="log">
                <button onClick={() => setOpenLog(openLog === l.id ? null : l.id)}>
                  <span className={`dot ${l.ok ? 'ok' : 'bad'}`} />
                  <span className="log-time">{new Date(l.created_at).toLocaleString('en-IN')}</span>
                  <span className="log-note">{l.note}</span>
                </button>
                {openLog === l.id && <pre>{l.payload ? JSON.stringify(safeJson(l.payload), null, 2) : '—'}</pre>}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function safeJson(s) { try { return JSON.parse(s); } catch { return s; } }
