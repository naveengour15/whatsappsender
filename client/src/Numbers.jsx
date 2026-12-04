import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon, RingGauge } from './ui.jsx';

const empty = { label: '', phone_number_id: '', waba_id: '', access_token: '', pin: '' };

export default function Numbers({ numbers, isAdmin, reload, onAdded }) {
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [info, setInfo] = useState(null);
  const [logs, setLogs] = useState([]);
  const [openLog, setOpenLog] = useState(null);
  const [copied, setCopied] = useState(false);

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
      setMsg({ ok: true, text: 'WhatsApp number added successfully.', warnings: r.warnings });
      await reload();
      onAdded(r.number.id);
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
    setBusy(false);
  }

  async function resub(n) {
    try { await api(`/numbers/${n.id}/resubscribe`, { method: 'POST' }); setMsg({ ok: true, text: `${n.label}: Webhook subscribed successfully.` }); }
    catch (e) { setMsg({ ok: false, text: `${n.label}: ${e.message}` }); }
    reload();
  }
  async function toggle(n) { await api(`/numbers/${n.id}`, { method: 'PATCH', body: { is_active: !n.is_active } }); reload(); }
  async function newToken(n) {
    const t = window.prompt(`Enter new permanent access token for ${n.label}:`);
    if (!t) return;
    try { await api(`/numbers/${n.id}`, { method: 'PATCH', body: { access_token: t } }); setMsg({ ok: true, text: 'Access token updated.' }); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }
  async function del(n) {
    if (!window.confirm(`Delete "${n.label}"? All chats and messages for this number will also be permanently deleted.`)) return;
    await api(`/numbers/${n.id}`, { method: 'DELETE' }); reload();
  }

  const callback = `${location.origin}/webhook`;
  const activeCount = numbers.filter((n) => n.is_active).length;
  const subCount = numbers.filter((n) => n.subscribed).length;
  const totalUnread = numbers.reduce((a, n) => a + n.unread, 0);
  const healthPct = numbers.length ? Math.round((subCount / numbers.length) * 100) : 0;

  function copyWebhook() {
    navigator.clipboard?.writeText(callback);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>WhatsApp Numbers</h2>
          <p className="muted">Each number stores its own Access Token, Phone Number ID, and WABA ID. Switch active numbers anytime from the sidebar.</p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Webhook Health</span>
            <strong className="kpi-val">{healthPct}%</strong>
            <small className="kpi-sub">{subCount} of {numbers.length} subscribed</small>
          </div>
          <RingGauge percent={healthPct} />
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Active Numbers</span>
            <strong className="kpi-val">{activeCount}</strong>
            <small className="kpi-sub ok-txt">{numbers.length} total connected</small>
          </div>
          <div className="kpi-bars" aria-hidden="true"><i style={{ height: '42%' }} /><i style={{ height: '65%' }} /><i style={{ height: '55%' }} /><i style={{ height: '82%' }} /><i style={{ height: '100%' }} /></div>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Unread Messages</span>
            <strong className="kpi-val">{totalUnread}</strong>
            <small className="kpi-sub">Across all numbers</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="chat" size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Recent Events</span>
            <strong className="kpi-val">{logs.length}</strong>
            <small className="kpi-sub">{info?.signature_check ? 'Signature verify ON' : 'Webhook ready'}</small>
          </div>
          <RingGauge percent={logs.length ? Math.round((logs.filter((l) => l.ok).length / logs.length) * 100) : 100} label={`${logs.filter((l) => l.ok).length}/${logs.length}`} />
        </div>
      </div>

      {isAdmin && (
        <div className="spotlight-bar">
          <div className="spotlight-left">
            <span className="spotlight-orb"><Icon name="spark" size={16} /></span>
            <div>
              <div className="spotlight-eyebrow">META CLOUD WEBHOOK · LIVE ENDPOINT</div>
              <div className="spotlight-text">{callback} · Verify token: <strong>{info?.verify_token || '—'}</strong></div>
            </div>
          </div>
          <button type="button" className="spotlight-cta" onClick={copyWebhook}>
            {copied ? 'Copied!' : 'Copy Webhook URL'} <Icon name={copied ? 'check' : 'chevronRight'} size={14} />
          </button>
        </div>
      )}

      {msg && (
        <div className={msg.ok ? 'notice ok' : 'notice bad'}>
          {msg.text}
          {msg.warnings?.map((w, i) => <div key={i}>⚠ {w}</div>)}
        </div>
      )}

      <div className="num-grid">
        {numbers.map((n, idx) => (
          <div className="num-card" key={n.id} style={{ '--i': idx }}>
            <div className="num-top">
              <div><strong>{n.label}</strong><small>{n.display_phone || '—'}{n.verified_name ? ` · ${n.verified_name}` : ''}</small></div>
              <div className="num-pills">
                <span className={`pill ${n.is_active ? 'ok' : 'warn'}`}>{n.is_active ? 'Active' : 'Paused'}</span>
                <span className={`pill ${n.subscribed ? 'ok' : 'bad'}`}>{n.subscribed ? 'Webhook On' : 'Webhook Off'}</span>
              </div>
            </div>
            <dl>
              <dt>Phone Number ID</dt><dd>{n.phone_number_id}</dd>
              <dt>WABA ID</dt><dd>{n.waba_id}</dd>
            </dl>
            {isAdmin && (
              <div className="num-actions">
                <button className="btn small" onClick={() => resub(n)}><Icon name="refresh" size={14} /> Subscribe Webhook</button>
                <button className="btn small" onClick={() => newToken(n)}>Update Token</button>
                <button className="btn small" onClick={() => toggle(n)}>{n.is_active ? 'Pause' : 'Activate'}</button>
                <button className="btn small danger" onClick={() => del(n)}>Delete</button>
              </div>
            )}
          </div>
        ))}
        {!numbers.length && <div className="empty panel">No numbers connected yet. Add your first WhatsApp number below.</div>}
      </div>

      {isAdmin && (
        <>
          <form className="panel" onSubmit={add}>
            <h3>Add New Number</h3>
            <div className="form-grid">
              <label>Label (e.g. Sales, Support)<input value={form.label} onChange={set('label')} placeholder="Sales" required /></label>
              <label>Phone Number ID<input value={form.phone_number_id} onChange={set('phone_number_id')} required /></label>
              <label>WABA ID<input value={form.waba_id} onChange={set('waba_id')} required /></label>
              <label>Two-Step PIN (optional)<input value={form.pin} onChange={set('pin')} placeholder="6-digit PIN (registration only)" /></label>
              <label className="wide">Access Token (System User, permanent)<input type="password" value={form.access_token} onChange={set('access_token')} required autoComplete="off" /></label>
            </div>
            <div className="row-end"><button className="btn primary" disabled={busy}>{busy ? 'Verifying with Meta…' : 'Verify & Add Number'}</button></div>
          </form>

          <div className="panel">
            <h3>Meta Webhook Setup</h3>
            <p className="muted">Configure these values under Meta App → WhatsApp → Configuration and subscribe to the <strong>messages</strong> field. One webhook works for all connected numbers.</p>
            <dl className="kv">
              <dt>Callback URL</dt><dd>{callback}</dd>
              <dt>Verify Token</dt><dd>{info?.verify_token || '—'}</dd>
              <dt>Signature Verification</dt><dd>{info?.signature_check ? 'Enabled (META_APP_SECRET is set)' : 'Disabled (META_APP_SECRET not set)'}</dd>
            </dl>
          </div>

          <div className="panel">
            <div className="row-between"><h3>Webhook Logs</h3><button className="btn small" onClick={loadLogs}><Icon name="refresh" size={14} /> Refresh</button></div>
            <p className="muted">If incoming messages are not showing up, check here to confirm whether Meta is delivering webhook events.</p>
            {logs.length === 0 && <div className="empty">No webhook events received from Meta yet.</div>}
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
