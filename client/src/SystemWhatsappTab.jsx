import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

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

  // Editable form state
  const [enabled, setEnabled] = useState(false);
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [showToken, setShowToken] = useState(false);

  // OTP Template
  const [otpTemplate, setOtpTemplate] = useState('otp');
  const [otpLanguage, setOtpLanguage] = useState('en_US');
  const [otpHasButton, setOtpHasButton] = useState(true);

  // Verified Message
  const [verifiedEnabled, setVerifiedEnabled] = useState(false);
  const [verifiedMode, setVerifiedMode] = useState('text');
  const [verifiedTemplate, setVerifiedTemplate] = useState('');
  const [verifiedLanguage, setVerifiedLanguage] = useState('en_US');
  const [verifiedVars, setVerifiedVars] = useState(['phone']);
  const [verifiedText, setVerifiedText] = useState('');

  // Success Message
  const [successEnabled, setSuccessEnabled] = useState(true);
  const [successMode, setSuccessMode] = useState('text');
  const [successTemplate, setSuccessTemplate] = useState('');
  const [successLanguage, setSuccessLanguage] = useState('en_US');
  const [successVars, setSuccessVars] = useState(['name', 'business', 'ref']);
  const [successText, setSuccessText] = useState('');

  // On-Screen Step 4 text
  const [screenTitle, setScreenTitle] = useState('');
  const [screenMsg, setScreenMsg] = useState('');

  // Test send bar
  const [testCc, setTestCc] = useState('91');
  const [testPhone, setTestPhone] = useState('');
  const [sendingTest, setSendingTest] = useState('');

  function applyConfig(d) {
    setCfg(d);
    setEnabled(!!d.toggle_on);
    setPhoneNumberId(d.phone_number_id || '');
    setWabaId(d.waba_id || '');
    setOtpTemplate(d.otp_template || 'otp');
    setOtpLanguage(d.otp_language || 'en_US');
    setOtpHasButton(d.otp_has_button !== false);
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
        otp_has_button: otpHasButton,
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
    if (target === 'otp') {
      setOtpTemplate(found.name);
      setOtpLanguage(found.language);
      setOtpHasButton(!!found.has_otp_button);
    } else if (target === 'verified') {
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

  return (
    <form onSubmit={saveAll} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="page-head">
        <div>
          <h2>Super Admin System WhatsApp</h2>
          <p className="muted">
            Configure your platform&apos;s own Official WhatsApp Cloud API number used to send OTP verification codes, verified alerts, and onboarding confirmation messages.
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
            <h3 style={{ margin: 0 }}>1. Platform WhatsApp Number (Meta Cloud API)</h3>
            <small className="muted">
              {cfg?.display_phone
                ? `Connected: ${cfg.verified_name || 'Verified Business'} (${cfg.display_phone})`
                : 'All platform-level OTPs and onboarding messages will be sent from this number.'}
            </small>
          </div>
          <span className={`pill ${badgeClass}`}>{badgeText}</span>
        </div>

        <label className="check" style={{ marginBottom: 14 }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <strong>Enable WhatsApp OTP Verification &amp; Platform Messages on the Onboarding Page</strong>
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
            <Icon name="refresh" size={14} /> {loadingTpls ? 'Loading Templates…' : 'Load My Approved Templates'}
          </button>
          {templates.length > 0 && (
            <span className="pill ok">{templates.length} Approved Templates Loaded</span>
          )}
        </div>
      </div>

      {/* 2. Step 1 OTP Verification Template */}
      <div className="panel">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>2. OTP Verification Template (Step 1)</h3>
            <small className="muted">
              Used when a visitor enters their mobile number on the onboarding page to receive a 6-digit WhatsApp OTP.
            </small>
          </div>
          <span className="pill ok">Default: otp · en_US</span>
        </div>

        {templates.length > 0 && (
          <label style={{ marginBottom: 12 }}>
            Quick Pick from Approved Templates
            <select
              value={templates.some((t) => t.name === otpTemplate && t.language === otpLanguage) ? `${otpTemplate}::${otpLanguage}` : ''}
              onChange={(e) => pickTemplateFor('otp', e.target.value)}
            >
              <option value="">— Select an approved template —</option>
              {templates.map((t) => (
                <option key={`${t.name}::${t.language}`} value={`${t.name}::${t.language}`}>
                  {t.name} ({t.language}) · {t.category}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="form-grid">
          <label>
            OTP Template Name *
            <input value={otpTemplate} onChange={(e) => setOtpTemplate(e.target.value)} placeholder="otp" />
          </label>
          <label>
            Template Language Code *
            <input value={otpLanguage} onChange={(e) => setOtpLanguage(e.target.value)} placeholder="en_US" />
          </label>
        </div>

        <label className="check mt">
          <input type="checkbox" checked={otpHasButton} onChange={(e) => setOtpHasButton(e.target.checked)} />
          Template has Meta Authentication &ldquo;Copy Code&rdquo; button (auto-falls back if not present)
        </label>

        <div className="ob-hint mt">
          <Icon name="chat" size={15} />
          <span>
            Sample WhatsApp OTP: <em>&ldquo;OTP Code: <strong>123456</strong>. This is your OTP code for Login. For your security, do not share this code.&rdquo;</em>
          </span>
        </div>
      </div>

      {/* 3. Verified & Success WhatsApp Messages */}
      <div className="panel">
        <h3 style={{ margin: '0 0 4px' }}>3. Verified &amp; Onboarding Success Messages</h3>
        <p className="muted" style={{ marginTop: 0, marginBottom: 16 }}>
          Control the WhatsApp messages sent after OTP verification and after final form submission.{' '}
          <strong>Tip:</strong> For guaranteed delivery to brand-new numbers (outside 24h chat window), select an <strong>Approved Meta Template</strong>.
        </p>

        {/* 3a. After OTP Verified */}
        <div className="syswa-subbox">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <label className="check" style={{ margin: 0 }}>
              <input type="checkbox" checked={verifiedEnabled} onChange={(e) => setVerifiedEnabled(e.target.checked)} />
              <strong>Send WhatsApp Message Right After OTP Verified (Step 1 → 2)</strong>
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
                  {templates.length > 0 && (
                    <label className="wide">
                      Pick Approved Template
                      <select
                        value={templates.some((t) => t.name === verifiedTemplate && t.language === verifiedLanguage) ? `${verifiedTemplate}::${verifiedLanguage}` : ''}
                        onChange={(e) => pickTemplateFor('verified', e.target.value)}
                      >
                        <option value="">— Select template —</option>
                        {templates.map((t) => (
                          <option key={`${t.name}::${t.language}`} value={`${t.name}::${t.language}`}>
                            {t.name} ({t.language}) · {t.var_count} var(s)
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Template Name
                    <input value={verifiedTemplate} onChange={(e) => setVerifiedTemplate(e.target.value)} placeholder="e.g. onboarding_verified" />
                  </label>
                  <label>
                    Language Code
                    <input value={verifiedLanguage} onChange={(e) => setVerifiedLanguage(e.target.value)} placeholder="en_US" />
                  </label>
                  <div className="wide">
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <small className="muted">Body Variables Mapping ({verifiedVars.length})</small>
                      <div className="row-gap">
                        <button type="button" className="btn small" onClick={() => setVerifiedVars([...verifiedVars, 'phone'])}>+ Add Var</button>
                        {verifiedVars.length > 0 && (
                          <button type="button" className="btn small" onClick={() => setVerifiedVars(verifiedVars.slice(0, -1))}>− Remove</button>
                        )}
                      </div>
                    </div>
                    <div className="form-grid">
                      {verifiedVars.map((v, i) => (
                        <label key={i}>
                          Variable {`{{${i + 1}}}`}
                          <select value={v} onChange={(e) => setVerifiedVars(verifiedVars.map((x, idx) => (idx === i ? e.target.value : x)))}>
                            {VAR_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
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

        {/* 3b. After Full Onboarding Form Submitted */}
        <div className="syswa-subbox mt">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <label className="check" style={{ margin: 0 }}>
              <input type="checkbox" checked={successEnabled} onChange={(e) => setSuccessEnabled(e.target.checked)} />
              <strong>Send WhatsApp Confirmation Message After Onboarding Submit (Step 4)</strong>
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
                  {templates.length > 0 && (
                    <label className="wide">
                      Pick Approved Template
                      <select
                        value={templates.some((t) => t.name === successTemplate && t.language === successLanguage) ? `${successTemplate}::${successLanguage}` : ''}
                        onChange={(e) => pickTemplateFor('success', e.target.value)}
                      >
                        <option value="">— Select template —</option>
                        {templates.map((t) => (
                          <option key={`${t.name}::${t.language}`} value={`${t.name}::${t.language}`}>
                            {t.name} ({t.language}) · {t.var_count} var(s)
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Success Template Name
                    <input value={successTemplate} onChange={(e) => setSuccessTemplate(e.target.value)} placeholder="e.g. onboarding_success" />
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
                  <textarea rows={3} value={successText} onChange={(e) => setSuccessText(e.target.value)} />
                </label>
              )}
            </div>
          )}
        </div>

        {/* 3c. On-Screen Confirmation Text */}
        <div className="syswa-subbox mt">
          <strong className="block" style={{ marginBottom: 10 }}>Step 4 On-Screen Confirmation Message (Web Page)</strong>
          <div className="form-grid">
            <label className="wide">
              Confirmation Heading
              <input value={screenTitle} onChange={(e) => setScreenTitle(e.target.value)} placeholder="Onboarding Request Submitted!" />
            </label>
            <label className="wide">
              Confirmation Description
              <textarea rows={2} value={screenMsg} onChange={(e) => setScreenMsg(e.target.value)} />
            </label>
          </div>
        </div>
      </div>

      {/* 4. Live Test Send Box */}
      <div className="panel">
        <h3 style={{ margin: '0 0 4px' }}>4. Test Send Live WhatsApp Messages</h3>
        <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
          Save your settings first, then enter your own WhatsApp number below to test OTP, Verified, and Success messages live.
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
          <button type="button" className="btn small" disabled={!!sendingTest} onClick={() => handleTestSend('verified')}>
            {sendingTest === 'verified' ? 'Sending…' : 'Test Verified Msg'}
          </button>
          <button type="button" className="btn small" disabled={!!sendingTest} onClick={() => handleTestSend('success')}>
            {sendingTest === 'success' ? 'Sending…' : 'Test Success Msg'}
          </button>
        </div>
      </div>

      <div className="row-end">
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? 'Saving All Settings…' : 'Save All System WhatsApp Settings'}
        </button>
      </div>
    </form>
  );
}
