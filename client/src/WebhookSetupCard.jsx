import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

function randomToken() {
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  return 'wh_' + Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export default function WebhookSetupCard({
  endpoint,
  title = 'Meta Webhook Setup',
  subtitle = 'Configure these values under Meta App → WhatsApp → Configuration and subscribe to the messages field. One webhook works for all connected numbers.',
  initialData = null,
  onSaved,
}) {
  const [data, setData] = useState(initialData);
  const [editing, setEditing] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [statusMsg, setStatusMsg] = useState(null);

  useEffect(() => {
    if (initialData) {
      setData(initialData);
    } else if (endpoint) {
      api(endpoint).then(setData).catch(() => {});
    }
  }, [endpoint, initialData]);

  const effectiveCallback = data?.callback_url || `${window.location.origin}/webhook`;

  function openEdit() {
    setCallbackUrl(data?.callback_url || '');
    setVerifyToken(data?.verify_token || '');
    setAppSecret('');
    setClearSecret(false);
    setStatusMsg(null);
    setEditing(true);
  }

  function copyVal(key, val) {
    if (!val) return;
    navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1500);
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const body = {
        callback_url: callbackUrl.trim(),
        verify_token: verifyToken.trim(),
      };
      if (clearSecret) {
        body.clear_app_secret = true;
      } else if (appSecret.trim()) {
        body.app_secret = appSecret.trim();
      }
      const next = await api(endpoint, { method: 'PATCH', body });
      setData(next);
      setAppSecret('');
      setClearSecret(false);
      setEditing(false);
      setStatusMsg({ ok: true, text: 'Meta Webhook settings updated live (no restart needed)!' });
      if (onSaved) onSaved(next);
    } catch (e2) {
      setStatusMsg({ ok: false, text: e2.message });
    }
    setBusy(false);
  }

  return (
    <div className="panel">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>{title}</h3>
          <p className="muted" style={{ margin: '4px 0 0' }}>{subtitle}</p>
        </div>
        <button
          type="button"
          className={`btn small ${editing ? '' : 'primary'}`}
          onClick={() => (editing ? setEditing(false) : openEdit())}
        >
          <Icon name={editing ? 'close' : 'edit'} size={14} /> {editing ? 'Cancel' : 'Edit Setup'}
        </button>
      </div>

      {statusMsg && (
        <div className={statusMsg.ok ? 'notice ok mt' : 'notice bad mt'}>
          {statusMsg.text}
        </div>
      )}

      {editing ? (
        <form onSubmit={save} className="mt">
          <div className="form-grid">
            <label className="wide">
              Callback URL (optional — leave blank to use default <code>{window.location.origin}/webhook</code>)
              <input
                value={callbackUrl}
                onChange={(e) => setCallbackUrl(e.target.value)}
                placeholder={`${window.location.origin}/webhook`}
              />
            </label>
            <label className="wide">
              Verify Token
              <div className="row-gap">
                <input
                  style={{ flex: 1 }}
                  value={verifyToken}
                  onChange={(e) => setVerifyToken(e.target.value)}
                  placeholder="fsr-verify-token"
                  required
                />
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setVerifyToken(randomToken())}
                  title="Generate secure random Verify Token"
                >
                  Generate
                </button>
              </div>
            </label>
            <label className="wide">
              Meta App Secret {data?.app_secret_set ? `(Currently set: ${data.app_secret_masked})` : '(Optional — enables X-Hub-Signature-256 verification)'}
              <div className="row-gap">
                <input
                  style={{ flex: 1 }}
                  type={showSecret ? 'text' : 'password'}
                  value={appSecret}
                  disabled={clearSecret}
                  onChange={(e) => setAppSecret(e.target.value)}
                  placeholder={data?.app_secret_set ? 'Leave blank to keep existing secret, or paste new secret (comma-separated for multiple apps)' : 'Paste Meta App Secret from Meta App → Settings → Basic'}
                />
                <button type="button" className="btn small" onClick={() => setShowSecret((s) => !s)}>
                  {showSecret ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>
          </div>

          {data?.app_secret_set && (
            <label className="check mt">
              <input
                type="checkbox"
                checked={clearSecret}
                onChange={(e) => setClearSecret(e.target.checked)}
              />
              Disable Signature Verification (clear saved Meta App Secret)
            </label>
          )}

          <div className="row-end mt">
            <button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save Webhook Settings'}
            </button>
          </div>
        </form>
      ) : (
        <dl className="kv mt">
          <dt>Callback URL</dt>
          <dd className="row-gap" style={{ gap: 8 }}>
            <span>{effectiveCallback}</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => copyVal('cb', effectiveCallback)}
              title="Copy Callback URL"
            >
              <Icon name={copiedKey === 'cb' ? 'check' : 'copy'} size={14} />
            </button>
          </dd>

          <dt>Verify Token</dt>
          <dd className="row-gap" style={{ gap: 8 }}>
            <span>{data?.verify_token || '—'}</span>
            {data?.verify_token && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => copyVal('vt', data.verify_token)}
                title="Copy Verify Token"
              >
                <Icon name={copiedKey === 'vt' ? 'check' : 'copy'} size={14} />
              </button>
            )}
          </dd>

          <dt>Signature Verification</dt>
          <dd>
            {data?.signature_check ? (
              <span className="pill ok">Enabled (Meta App Secret is set · {data.app_secret_masked})</span>
            ) : (
              <span>Disabled (Meta App Secret not set)</span>
            )}
          </dd>
        </dl>
      )}
    </div>
  );
}
