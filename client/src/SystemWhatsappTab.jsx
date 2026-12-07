import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';
import WebhookSetupCard from './WebhookSetupCard.jsx';

const VAR_CHOICES = [
  { value: 'name', label: 'Customer Full Name' },
  { value: 'business', label: 'Business Name' },
  { value: 'ref', label: 'Request Reference (#REQ-0001)' },
  { value: 'phone', label: 'Verified WhatsApp Number' },
  { value: 'email', label: 'Business Email' },
];

export default function SystemWhatsappTab({ onNotice }) {
  const [cfg, setCfg] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [loadingTpls, setLoadingTpls] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [msg, setMsg] = useState(null);

  // Main Credentials (Only Phone Number ID, WABA ID & Access Token needed)
  const [enabled, setEnabled] = useState(true);
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [showToken, setShowToken] = useState(false);

  // OTP Template (Backend automatically generates 6-digit OTP & matches {{1}} OTP + {{2}} Purpose)
  const [otpTemplate, setOtpTemplate] = useState('otp');
  const [otpLanguage, setOtpLanguage] = useState('en_US');
  const [otpPurpose, setOtpPurpose] = useState('Onboarding');

  // Optional Post-Onboarding WhatsApp Messages
  const [verifiedEnabled, setVerifiedEnabled] = useState(false);
  const [verifiedMode, setVerifiedMode] = useState('text');
  const [verifiedTemplate, setVerifiedTemplate] = useState('');
  const [verifiedLanguage, setVerifiedLanguage] = useState('en_US');
  const [verifiedVars, setVerifiedVars] = useState(['phone']);
  const [verifiedText, setVerifiedText] = useState('');

  const [successEnabled, setSuccessEnabled] = useState(true);
  const [successMode, setSuccessMode] = useState('text');
  const [successTemplate, setSuccessTemplate] = useState('');
  const [successLanguage, setSuccessLanguage] = useState('en_US');
  const [successVars, setSuccessVars] = useState(['name', 'business', 'ref']);
  const [successText, setSuccessText] = useState('');

  // On-Screen Welcome Banner
  const [screenTitle, setScreenTitle] = useState('');
  const [screenMsg, setScreenMsg] = useState('');

  // Test send bar
  const [testCc, setTestCc] = useState('91');
  const [testPhone, setTestPhone] = useState('');
  const [sendingTest, setSendingTest] = useState('');

  function applyConfig(d) {
    setCfg(d);
    setEnabled(d.toggle_on !== false);
    setPhoneNumberId(d.phone_number_id || '');
    setWabaId(d.waba_id || '');
    setOtpTemplate(d.otp_template || 'otp');
    setOtpLanguage(d.otp_language || 'en_US');
    setOtpPurpose(d.otp_purpose || 'Onboarding');
    setVerifiedEnabled(!!d.verified_send_enabled);
    setVerifiedMode(d.verified_mode || 'text');
    setVerifiedTemplate(d.verified_template || '');
    setVerifiedLanguage(d.verified_language || 'en_US');
    setVerifiedVars(Array.isArray(d.verified_vars) ? d.verified_vars : ['phone']);
    setVerifiedText(d.verified_text || '');
    setSuccessEnabled(d.success_send_enabled !== false);
    setSuccessMode(d.success_mode || 'text');
    setSuccessTemplate(d.success_template || '');
    setSuccessLanguage(d.success_language || 'en_US');
    setSuccessVars(Array.isArray(d.success_vars) ? d.success_vars : ['name', 'business', 'ref']);
    setSuccessText(d.success_text || '');
    setScreenTitle(d.screen_success_title || '');
    setScreenMsg(d.screen_success_msg || '');
  }

  useEffect(() => {
    api('/super/system-whatsapp')
      .then(applyConfig)
      .catch((e) => setMsg({ ok: false, text: e.message }))
      .finally(() => setLoading(false));
  }, []);

  async function saveAll(e) {
    if (e) e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const body = {
        enabled,
        phone_number_id: phoneNumberId.trim(),
        waba_id: wabaId.trim(),
        otp_template: otpTemplate.trim() || 'otp',
        otp_language: otpLanguage.trim() || 'en_US',
        otp_purpose: otpPurpose.trim() || 'Onboarding',
        verified_send_enabled: verifiedEnabled,
        verified_mode: verifiedMode,
        verified_template: verifiedTemplate.trim(),
        verified_language: verifiedLanguage.trim() || 'en_US',
        verified_vars: verifiedVars,
        verified_text: verifiedText,
        success_send_enabled: successEnabled,
        success_mode: successMode,
        success_template: successTemplate.trim(),
        success_language: successLanguage.trim() || 'en_US',
        success_vars: successVars,
        success_text: successText,
        screen_success_title: screenTitle.trim(),
        screen_success_msg: screenMsg.trim(),
      };
      if (accessToken.trim()) body.access_token = accessToken.trim();
      const updated = await api('/super/system-whatsapp', { method: 'PATCH', body });
      setAccessToken('');
      applyConfig(updated);
      const okText = 'System WhatsApp settings saved successfully!';
      setMsg({ ok: true, text: okText });
      if (onNotice) onNotice({ ok: true, text: okText });
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setSaving(false);
  }

  async function testConnection() {
    setTestingConn(true);
    setMsg(null);
    try {
      const r = await api('/super/system-whatsapp/test-connection', {
        method: 'POST',
        body: {
          phone_number_id: phoneNumberId.trim() || undefined,
          access_token: accessToken.trim() || undefined,
        },
      });
      setCfg((prev) => (prev ? { ...prev, display_phone: r.display_phone, verified_name: r.verified_name } : prev));
      setMsg({
        ok: true,
        text: `Connected to Meta Cloud API! Verified Name: ${r.verified_name || 'N/A'} · Number: ${r.display_phone || phoneNumberId}`,
      });
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setTestingConn(false);
  }

  async function loadApprovedTemplates() {
    setLoadingTpls(true);
    setMsg(null);
    try {
      const r = await api('/super/system-whatsapp/templates', {
        method: 'POST',
        body: {
          waba_id: wabaId.trim() || undefined,
          access_token: accessToken.trim() || undefined,
        },
      });
      setTemplates(r.templates || []);
      setMsg({ ok: true, text: `Loaded ${(r.templates || []).length} approved template(s) from your WABA.` });
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setLoadingTpls(false);
  }

  async function handleTestSend(kind) {
    if (!testPhone.trim()) {
      setMsg({ ok: false, text: 'Enter a recipient WhatsApp number in the Test Send box first.' });
      return;
    }
    setSendingTest(kind);
    setMsg(null);
    try {
      const r = await api('/super/system-whatsapp/test-send', {
        method: 'POST',
        body: { kind, country_code: testCc, phone: testPhone },
      });
      setMsg({ ok: true, text: r.message || 'Test message sent!' });
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setSendingTest('');
  }

  function pickTemplateFor(target, tplKey) {
    const found = templates.find((t) => `${t.name}::${t.language}` === tplKey);
    if (!found) return;
    if (target === 'verified') {
      setVerifiedTemplate(found.name);
      setVerifiedLanguage(found.language);
      setVerifiedVars(Array.from({ length: found.var_count || 0 }, (_, i) => verifiedVars[i] || 'phone'));
    } else if (target === 'success') {
      setSuccessTemplate(found.name);
      setSuccessLanguage(found.language);
      const defaults = ['name', 'business', 'ref', 'phone', 'email'];
      setSuccessVars(Array.from({ length: found.var_count || 0 }, (_, i) => successVars[i] || defaults[i] || 'name'));
    }
  }

  if (loading) return <div className="empty panel">Loading System WhatsApp configuration…</div>;

  const badgeClass = cfg?.enabled ? 'ok' : cfg?.configured ? 'warn' : 'bad';
  const badgeText = cfg?.enabled
    ? 'Live & Active'
    : cfg?.configured
      ? 'Configured (Paused)'
      : 'Not Configured';

  // Non-OTP templates for optional Verified/Success messages so OTP template isn't picked by mistake
  const nonOtpTemplates = templates.filter((t) => t.name !== otpTemplate);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
    <form onSubmit={saveAll} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="page-head">
        <div>
          <h2>Super Admin System WhatsApp</h2>
          <p className="muted">
            Just configure your Meta Phone Number ID, WABA ID &amp; Access Token here — dynamic 6-digit OTP generation, sending &amp; verification is handled automatically by the backend.
          </p>
        </div>
        <div className="row-gap">
          <a
            href="#/onboarding"
            target="_blank"
            rel="noreferrer"
            className="btn small"
            title="Preview public multi-step onboarding page"
          >
            <Icon name="external" size={14} /> Open Onboarding Page
          </a>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save Settings'}
          </button>
        </div>
      </div>

      {msg && (
        <div className={msg.ok ? 'notice ok' : 'notice bad'} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <span>{msg.text}</span>
          <button type="button" className="icon-btn" onClick={() => setMsg(null)}><Icon name="close" size={15} /></button>
        </div>
      )}

      {/* 1. Platform WhatsApp Credentials */}
      <div className="panel">
        <div className="row-between" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0 }}>1. Platform WhatsApp Credentials</h3>
            <small className="muted">
              {cfg?.display_phone
                ? `Connected: ${cfg.verified_name || 'Verified Business'} (${cfg.display_phone})`
                : 'Update Phone Number ID, WABA ID, and Permanent Access Token anytime here.'}
            </small>
          </div>
          <span className={`pill ${badgeClass}`}>{badgeText}</span>
        </div>

        <label className="check" style={{ marginBottom: 14 }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <strong>Enable WhatsApp OTP Verification &amp; Platform Messages</strong>
        </label>

        <div className="form-grid">
          <label>
            Phone Number ID *
            <input
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
              placeholder="e.g. 1046324525236350"
            />
          </label>
          <label>
            WhatsApp Business Account (WABA) ID *
            <input
              value={wabaId}
              onChange={(e) => setWabaId(e.target.value)}
              placeholder="e.g. 2614059236896950"
            />
          </label>
          <label className="wide">
            Permanent Access Token {cfg?.token_set ? `(Saved: ${cfg.token_masked})` : '*'}
            <div className="row-gap">
              <input
                style={{ flex: 1 }}
                type={showToken ? 'text' : 'password'}
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder={cfg?.token_set ? 'Leave blank to keep existing encrypted token' : 'Paste your Meta System User Permanent Token'}
              />
              <button type="button" className="btn small" onClick={() => setShowToken((s) => !s)}>
                {showToken ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>
        </div>

        <div className="row-gap mt" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn small" onClick={testConnection} disabled={testingConn}>
            <Icon name="check" size={14} /> {testingConn ? 'Testing…' : 'Test Meta Connection'}
          </button>
          <button type="button" className="btn small" onClick={loadApprovedTemplates} disabled={loadingTpls}>
            <Icon name="refresh" size={14} /> {loadingTpls ? 'Loading Templates…' : 'Load Approved Templates'}
          </button>
          {templates.length > 0 && (
            <span className="pill ok">{templates.length} Approved Templates Loaded</span>
          )}
        </div>
      </div>

      {/* 2. Automatic Dynamic OTP Engine */}
      <div className="panel">
        <div className="row-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0 }}>2. Dynamic WhatsApp OTP (Auto-Managed by Backend)</h3>
            <small className="muted">
              Backend automatically generates a fresh 6-digit OTP, detects your template parameters, and verifies it securely.
            </small>
          </div>
          <span className="pill ok">Auto: {otpTemplate} · {otpLanguage}</span>
        </div>

        <div className="form-grid">
          <label>
            OTP Template Name
            <input value={otpTemplate} onChange={(e) => setOtpTemplate(e.target.value)} placeholder="otp" />
          </label>
          <label>
            Language Code
            <input value={otpLanguage} onChange={(e) => setOtpLanguage(e.target.value)} placeholder="en_US" />
          </label>
          <label className="wide">
            OTP Purpose Text (Auto-fills <code>{`{{2}}`}</code> if your OTP template has 2 variables)
            <input value={otpPurpose} onChange={(e) => setOtpPurpose(e.target.value)} placeholder="Onboarding" />
          </label>
        </div>

        <div className="ob-hint mt">
          <Icon name="shield" size={15} />
          <span>
            Auto Preview: <em>&ldquo;OTP Code: <strong>482910</strong>. This is your OTP code for <strong>{otpPurpose || 'Onboarding'}</strong>. For your security, do not share this code.&rdquo;</em>
          </span>
        </div>
      </div>

      {/* 3. Live Test Send Box */}
      <div className="panel">
        <h3 style={{ margin: '0 0 4px' }}>3. Test Send Live WhatsApp OTP / Confirmation</h3>
        <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
          Save your settings first, then enter your WhatsApp number below to test live OTP delivery immediately.
        </p>
        <div className="row-gap" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ width: 80 }}>
            Code
            <input value={testCc} onChange={(e) => setTestCc(e.target.value.replace(/\D+/g, '').slice(0, 4))} />
          </label>
          <label style={{ flex: '1 1 200px' }}>
            Test Recipient WhatsApp Number
            <input
              type="tel"
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value.replace(/[^\d\s-]/g, ''))}
              placeholder="9876543210"
            />
          </label>
          <button type="button" className="btn small primary" disabled={!!sendingTest} onClick={() => handleTestSend('otp')}>
            <Icon name="send" size={13} /> {sendingTest === 'otp' ? 'Sending…' : 'Send Test OTP'}
          </button>
          <button type="button" className="btn small" disabled={!!sendingTest} onClick={() => handleTestSend('success')}>
            {sendingTest === 'success' ? 'Sending…' : 'Test Success Msg'}
          </button>
        </div>
      </div>

      {/* 4. Optional Onboarding Confirmation Messages */}
      <div className="panel">
        <h3 style={{ margin: '0 0 4px' }}>4. Onboarding Confirmation &amp; Welcome Messages (Optional)</h3>
        <p className="muted" style={{ marginTop: 0, marginBottom: 16 }}>
          Configure the WhatsApp confirmation sent after onboarding completes and the welcome banner shown inside the client&apos;s dashboard.
        </p>

        {/* 4a. After Onboarding Completed */}
        <div className="syswa-subbox">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <label className="check" style={{ margin: 0 }}>
              <input type="checkbox" checked={successEnabled} onChange={(e) => setSuccessEnabled(e.target.checked)} />
              <strong>Send WhatsApp Welcome / Success Message After Onboarding Completes</strong>
            </label>
            {successEnabled && (
              <div className="seg-toggle">
                <button type="button" className={successMode === 'template' ? 'on' : ''} onClick={() => setSuccessMode('template')}>Approved Template</button>
                <button type="button" className={successMode === 'text' ? 'on' : ''} onClick={() => setSuccessMode('text')}>Custom Text</button>
              </div>
            )}
          </div>

          {successEnabled && (
            <div className="mt">
              {successMode === 'template' ? (
                <div className="form-grid">
                  {nonOtpTemplates.length > 0 && (
                    <label className="wide">
                      Pick Approved Template (for Welcome / Success)
                      <select
                        value={nonOtpTemplates.some((t) => t.name === successTemplate && t.language === successLanguage) ? `${successTemplate}::${successLanguage}` : ''}
                        onChange={(e) => pickTemplateFor('success', e.target.value)}
                      >
                        <option value="">— Select template —</option>
                        {nonOtpTemplates.map((t) => (
                          <option key={`${t.name}::${t.language}`} value={`${t.name}::${t.language}`}>
                            {t.name} ({t.language}) · {t.var_count} var(s)
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Success Template Name
                    <input value={successTemplate} onChange={(e) => setSuccessTemplate(e.target.value)} placeholder="e.g. onboarding_welcome" />
                  </label>
                  <label>
                    Language Code
                    <input value={successLanguage} onChange={(e) => setSuccessLanguage(e.target.value)} placeholder="en_US" />
                  </label>
                  <div className="wide">
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <small className="muted">Body Variables Mapping ({successVars.length})</small>
                      <div className="row-gap">
                        <button type="button" className="btn small" onClick={() => setSuccessVars([...successVars, 'name'])}>+ Add Var</button>
                        {successVars.length > 0 && (
                          <button type="button" className="btn small" onClick={() => setSuccessVars(successVars.slice(0, -1))}>− Remove</button>
                        )}
                      </div>
                    </div>
                    <div className="form-grid">
                      {successVars.map((v, i) => (
                        <label key={i}>
                          Variable {`{{${i + 1}}}`}
                          <select value={v} onChange={(e) => setSuccessVars(successVars.map((x, idx) => (idx === i ? e.target.value : x)))}>
                            {VAR_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <label>
                  Success WhatsApp Message Text (supports <code>{`{{name}}`}</code>, <code>{`{{business}}`}</code>, <code>{`{{ref}}`}</code>, <code>{`{{phone}}`}</code>)
                  <textarea rows={2} value={successText} onChange={(e) => setSuccessText(e.target.value)} />
                </label>
              )}
            </div>
          )}
        </div>

        {/* 4b. Optional After OTP Verified */}
        <div className="syswa-subbox mt">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <label className="check" style={{ margin: 0 }}>
              <input type="checkbox" checked={verifiedEnabled} onChange={(e) => setVerifiedEnabled(e.target.checked)} />
              <strong>Send Extra WhatsApp Alert Right After OTP Verified (Optional)</strong>
            </label>
            {verifiedEnabled && (
              <div className="seg-toggle">
                <button type="button" className={verifiedMode === 'template' ? 'on' : ''} onClick={() => setVerifiedMode('template')}>Approved Template</button>
                <button type="button" className={verifiedMode === 'text' ? 'on' : ''} onClick={() => setVerifiedMode('text')}>Custom Text</button>
              </div>
            )}
          </div>

          {verifiedEnabled && (
            <div className="mt">
              {verifiedMode === 'template' ? (
                <div className="form-grid">
                  {nonOtpTemplates.length > 0 && (
                    <label className="wide">
                      Pick Approved Template (do NOT pick your OTP template here)
                      <select
                        value={nonOtpTemplates.some((t) => t.name === verifiedTemplate && t.language === verifiedLanguage) ? `${verifiedTemplate}::${verifiedLanguage}` : ''}
                        onChange={(e) => pickTemplateFor('verified', e.target.value)}
                      >
                        <option value="">— Select template —</option>
                        {nonOtpTemplates.map((t) => (
                          <option key={`${t.name}::${t.language}`} value={`${t.name}::${t.language}`}>
                            {t.name} ({t.language}) · {t.var_count} var(s)
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Template Name
                    <input value={verifiedTemplate} onChange={(e) => setVerifiedTemplate(e.target.value)} placeholder="e.g. number_verified" />
                  </label>
                  <label>
                    Language Code
                    <input value={verifiedLanguage} onChange={(e) => setVerifiedLanguage(e.target.value)} placeholder="en_US" />
                  </label>
                </div>
              ) : (
                <label>
                  Verified WhatsApp Message Text (supports <code>{`{{phone}}`}</code>)
                  <textarea rows={2} value={verifiedText} onChange={(e) => setVerifiedText(e.target.value)} />
                </label>
              )}
            </div>
          )}
        </div>

        {/* 4c. On-Screen Welcome Banner */}
        <div className="syswa-subbox mt">
          <strong className="block" style={{ marginBottom: 10 }}>Dashboard Welcome Banner (Shown Immediately After Auto-Login)</strong>
          <div className="form-grid">
            <label className="wide">
              Welcome Heading
              <input value={screenTitle} onChange={(e) => setScreenTitle(e.target.value)} placeholder="Welcome! Your Workspace is Ready" />
            </label>
            <label className="wide">
              Welcome Description
              <textarea rows={2} value={screenMsg} onChange={(e) => setScreenMsg(e.target.value)} />
            </label>
          </div>
        </div>
      </div>

      <div className="row-end">
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? 'Saving All Settings…' : 'Save All System WhatsApp Settings'}
        </button>
      </div>
    </form>

    <WebhookSetupCard
      endpoint="/super/webhook-config"
      title="5. Meta Webhook Setup (Platform Default)"
      subtitle="Edit the global Webhook Callback URL, Verify Token, and Meta App Secret (Signature Verification) used across the platform without editing server .env."
      onSaved={() => onNotice && onNotice({ ok: true, text: 'Platform Meta Webhook settings updated!' })}
    />
    </div>
  );
}
