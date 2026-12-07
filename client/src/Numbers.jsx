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
  const [fbBusy, setFbBusy] = useState(false);
  const [editNum, setEditNum] = useState(null);
  const [editForm, setEditForm] = useState({ label: '', phone_number_id: '', waba_id: '', access_token: '' });
  const [editBusy, setEditBusy] = useState(false);
  const [editErr, setEditErr] = useState('');

  async function launchEmbeddedSignup() {
    const cfg = info?.embedded_signup;
    if (!cfg?.enabled) return;
    setFbBusy(true); setMsg(null);
    let sessionData = null;

    const onMessage = (event) => {
      if (!String(event.origin || '').endsWith('facebook.com')) return;
      try {
        const d = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (d?.type === 'WA_EMBEDDED_SIGNUP' && d?.event === 'FINISH') {
          sessionData = d.data; // { phone_number_id, waba_id }
        }
      } catch { /* ignore */ }
    };
    window.addEventListener('message', onMessage);

    try {
      await new Promise((resolve, reject) => {
        if (window.FB) return resolve();
        window.fbAsyncInit = () => {
          window.FB.init({ appId: cfg.app_id, autoLogAppEvents: true, xfbml: false, version: cfg.graph_version || 'v21.0' });
          resolve();
        };
        const s = document.createElement('script');
        s.src = 'https://connect.facebook.net/en_US/sdk.js';
        s.async = true;
        s.onerror = () => reject(new Error('Could not load Meta Facebook SDK.'));
        document.body.appendChild(s);
      });

      const code = await new Promise((resolve, reject) => {
        window.FB.login(
          (resp) => {
            if (resp?.authResponse?.code) resolve(resp.authResponse.code);
            else reject(new Error('Embedded Signup was cancelled.'));
          },
          {
            config_id: cfg.config_id,
            response_type: 'code',
            override_response_type: true,
            extras: { setup: {}, featureType: '', sessionInfoVersion: '3' },
          }
        );
      });

      // Give postMessage a brief moment to settle
      await new Promise((r) => setTimeout(r, 400));
      if (!sessionData?.phone_number_id || !sessionData?.waba_id) {
        throw new Error('Meta did not return Phone Number ID / WABA ID. You can add the number manually below.');
      }
      const r = await api('/numbers/embedded-signup', {
        method: 'POST',
        body: { code, phone_number_id: sessionData.phone_number_id, waba_id: sessionData.waba_id },
      });
      setMsg({ ok: true, text: `Connected "${r.number.label}" via Meta Embedded Signup!`, warnings: r.warnings });
      await reload();
      onAdded(r.number.id);
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      window.removeEventListener('message', onMessage);
      setFbBusy(false);
    }
  }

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

  function openEdit(n) {
    setEditErr('');
    setEditNum(n);
    setEditForm({
      label: n.label || '',
      phone_number_id: n.phone_number_id || '',
      waba_id: n.waba_id || '',
      access_token: '',
    });
  }

  async function saveEdit(e) {
    e.preventDefault();
    if (!editNum) return;
    setEditBusy(true); setEditErr('');
    try {
      await api(`/numbers/${editNum.id}`, { method: 'PATCH', body: editForm });
      setEditNum(null);
      setMsg({ ok: true, text: `Updated "${editForm.label}" successfully.` });
      await reload();
    } catch (e2) {
      setEditErr(e2.message);
    }
    setEditBusy(false);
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
                <button type="button" className="btn small" onClick={() => openEdit(n)}><Icon name="edit" size={14} /> Edit</button>
                <button type="button" className="btn small" onClick={() => resub(n)}><Icon name="refresh" size={14} /> Subscribe Webhook</button>
                <button type="button" className="btn small" onClick={() => toggle(n)}>{n.is_active ? 'Pause' : 'Activate'}</button>
                <button type="button" className="btn small danger" onClick={() => del(n)}>Delete</button>
              </div>
            )}
          </div>
        ))}
        {!numbers.length && <div className="empty panel">No numbers connected yet. Add your first WhatsApp number below.</div>}
      </div>

      {isAdmin && (
        <>
          <div className="panel embedded-card">
            <div className="row-between">
              <div>
                <h3>1-Click WhatsApp Onboarding (Meta Embedded Signup)</h3>
                <p className="muted" style={{ margin: 0 }}>
                  {info?.embedded_signup?.enabled
                    ? 'Connect your WhatsApp Business Account directly via Facebook Login — no manual token copying required.'
                    : 'Set META_APP_ID, META_APP_SECRET, and META_CONFIG_ID in server .env to enable 1-click Facebook Embedded Signup for SaaS clients.'}
                </p>
              </div>
              {info?.embedded_signup?.enabled ? (
                <button type="button" className="btn primary" disabled={fbBusy} onClick={launchEmbeddedSignup}>
                  <Icon name="spark" size={15} /> {fbBusy ? 'Connecting to Meta…' : 'Connect with Facebook'}
                </button>
              ) : (
                <span className="pill warn">Tech Provider Optional</span>
              )}
            </div>
          </div>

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
      {editNum && (
        <div className="modal-back" onMouseDown={() => setEditNum(null)}>
          <form className="modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={saveEdit}>
            <div className="row-between">
              <h3 style={{ margin: 0 }}>Edit WhatsApp Number</h3>
              <button type="button" className="icon-btn" onClick={() => setEditNum(null)}><Icon name="close" size={16} /></button>
            </div>
            <p className="muted">Update display label, Phone Number ID, WABA ID, or replace the Permanent Access Token.</p>
            <div className="form-grid mt">
              <label className="wide">
                Display Label *
                <input value={editForm.label} onChange={(e) => setEditForm({ ...editForm, label: e.target.value })} required />
              </label>
              <label>
                Phone Number ID *
                <input value={editForm.phone_number_id} onChange={(e) => setEditForm({ ...editForm, phone_number_id: e.target.value })} required />
              </label>
              <label>
                WABA ID *
                <input value={editForm.waba_id} onChange={(e) => setEditForm({ ...editForm, waba_id: e.target.value })} required />
              </label>
              <label className="wide">
                New Permanent Access Token (leave blank to keep current)
                <textarea
                  rows={2}
                  value={editForm.access_token}
                  onChange={(e) => setEditForm({ ...editForm, access_token: e.target.value })}
                  placeholder="Paste new EAA... token only if you want to update it"
                />
              </label>
            </div>
            {editErr && <div className="error mt">{editErr}</div>}
            <div className="row-end">
              <button type="button" className="btn" onClick={() => setEditNum(null)}>Cancel</button>
              <button type="submit" className="btn primary" disabled={editBusy}>
                {editBusy ? 'Saving & Verifying…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function safeJson(s) { try { return JSON.parse(s); } catch { return s; } }
