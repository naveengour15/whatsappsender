import React, { useState } from 'react';
import { api, setToken } from './api.js';
import { Icon } from './ui.jsx';

export default function Login({ onDone, onBackHome }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await api('/auth/login', { method: 'POST', body: { email, password } });
      setToken(r.token);
      onDone(r.user);
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  }

  return (
    <div className="login-wrap">
      <div className="login-orb orb-1" aria-hidden="true" />
      <div className="login-orb orb-2" aria-hidden="true" />
      <div className="login-orb orb-3" aria-hidden="true" />
      <form className="login-card" onSubmit={submit}>
        <div className="login-top">
          <div className="login-brand">FSR</div>
          <span className="pill ok">Cloud API Studio</span>
        </div>
        <div>
          <h1>FSR WhatsApp Sender</h1>
          <p className="muted">Manage your multi-number WhatsApp inbox, contacts, and broadcasts.</p>
        </div>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@example.com" autoFocus required /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required /></label>
        {err && <div className="error">{err}</div>}
        <button className="btn primary login-submit" disabled={busy}>
          {busy ? 'Signing in…' : <>Sign In <Icon name="chevronRight" size={16} /></>}
        </button>
        {onBackHome && (
          <button type="button" className="btn-link" style={{ alignSelf: 'center', marginTop: 4 }} onClick={onBackHome}>
            ← Back to Home
          </button>
        )}
      </form>
    </div>
  );
}
