import React, { useEffect, useState } from 'react';
import { setToken } from './api.js';
import { Icon } from './ui.jsx';

const INDUSTRIES = [
  'E-Commerce & D2C Brands',
  'Education & Coaching Institutes',
  'Real Estate & Property Advisors',
  'Healthcare & Clinics',
  'Travel & Hospitality',
  'Finance, CA & Agencies',
  'Retail & Local Showrooms',
  'Logistics & Service Centers',
  'IT & Software Services',
  'Manufacturing & Wholesale',
  'Other',
];

const VOLUMES = [
  'Under 10,000 / month',
  '10,000 – 50,000 / month',
  '50,000 – 2,00,000 / month',
  '2,00,000+ / month',
];

const STEP_LABELS = [
  { num: 1, title: 'Verify WhatsApp', sub: '6-digit OTP' },
  { num: 2, title: 'Business Details', sub: 'Company & KYC' },
  { num: 3, title: 'Account & Login', sub: 'Create & enter' },
];

export default function OnboardingPage({ onBackHome, onGoLogin, onDone }) {
  const [cfg, setCfg] = useState({
    company_name: 'FSR WhatsApp Cloud',
    whatsapp_otp_enabled: false,
    system_wa_configured: false,
    display_phone: '',
    screen_success_title: 'Onboarding Complete!',
    screen_success_msg: 'Your WhatsApp Business workspace is active and ready to use.',
  });
  const [loadingCfg, setLoadingCfg] = useState(true);

  const [step, setStep] = useState(1);

  // Step 1: Mobile & Strict OTP Verification
  const [countryCode, setCountryCode] = useState('91');
  const [mobile, setMobile] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpPhone, setOtpPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [verifyToken, setVerifyToken] = useState('');
  const [verifiedPhone, setVerifiedPhone] = useState('');
  const [verifiedNoticeSent, setVerifiedNoticeSent] = useState(false);

  // Step 2: Business Details
  const [businessName, setBusinessName] = useState('');
  const [industry, setIndustry] = useState('');
  const [gstin, setGstin] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [businessAddress, setBusinessAddress] = useState('');
  const [website, setWebsite] = useState('');
  const [monthlyVolume, setMonthlyVolume] = useState('');

  // Step 3: Personal Details & Account Password
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [notes, setNotes] = useState('');

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    fetch('/api/public/onboarding-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setCfg((prev) => ({ ...prev, ...d })); })
      .catch(() => {})
      .finally(() => setLoadingCfg(false));
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => (c > 1 ? c - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  function cleanLocalDigits() {
    const cc = String(countryCode || '').replace(/\D+/g, '');
    const digits = String(mobile || '').replace(/\D+/g, '');
    if (!digits) return '';
    if (digits.length === 10 && cc) return `${cc}${digits}`;
    if (cc && !digits.startsWith(cc) && digits.length <= 10) return `${cc}${digits}`;
    return digits;
  }

  async function handleSendOtp(e) {
    if (e) e.preventDefault();
    setErr('');
    setInfo('');
    const digits = cleanLocalDigits();
    if (digits.length < 10 || digits.length > 15) {
      setErr('Please enter a valid WhatsApp mobile number (10–15 digits).');
      return;
    }

    setBusy(true);
    try {
      const r = await fetch('/api/public/onboarding/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ country_code: countryCode, mobile }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (d.cooldown) setCooldown(Number(d.cooldown));
        throw new Error(d.error || 'Could not send OTP on WhatsApp.');
      }
      setOtpPhone(d.phone || digits);
      setOtpSent(true);
      setOtpCode('');
      setCooldown(Number(d.cooldown || 30));
      setInfo(`6-digit OTP has been sent to +${d.phone || digits} on WhatsApp.`);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    setErr('');
    setInfo('');
    const cleanCode = otpCode.replace(/\D+/g, '');
    if (cleanCode.length !== 6) {
      setErr('Please enter the complete 6-digit OTP received on WhatsApp.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/public/onboarding/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: otpPhone || cleanLocalDigits(), code: cleanCode }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'OTP verification failed.');
      setVerifyToken(d.verify_token || '');
      setVerifiedPhone(d.phone || otpPhone);
      setVerifiedNoticeSent(!!d.verified_msg_sent);
      setStep(2);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  function handleNextBusiness(e) {
    e.preventDefault();
    setErr('');
    if (!verifyToken) {
      setStep(1);
      setErr('Please verify your WhatsApp mobile number with OTP first.');
      return;
    }
    if (!businessName.trim()) {
      setErr('Please enter your Company / Business Name.');
      return;
    }
    setStep(3);
  }

  async function handleCompleteOnboarding(e) {
    e.preventDefault();
    setErr('');
    if (!verifyToken) {
      setStep(1);
      setErr('Please verify your WhatsApp mobile number with OTP first.');
      return;
    }
    if (!fullName.trim() || !email.trim().includes('@')) {
      setErr('Please enter your Full Name and a valid Business Email.');
      return;
    }
    if (password.length < 6) {
      setErr('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setErr('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const r = await fetch('/api/public/onboarding/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          country_code: countryCode,
          mobile: verifiedPhone || mobile,
          verify_token: verifyToken,
          business_name: businessName.trim(),
          industry,
          gstin: gstin.trim().toUpperCase(),
          pan_number: panNumber.trim().toUpperCase(),
          business_address: businessAddress.trim(),
          website: website.trim(),
          monthly_volume: monthlyVolume,
          full_name: fullName.trim(),
          email: email.trim().toLowerCase(),
          password,
          message: notes.trim(),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not complete onboarding.');

      // Persist welcome confirmation banner for the newly logged-in dashboard
      try {
        sessionStorage.setItem(
          'fsr_welcome_banner',
          JSON.stringify({
            title: d.screen_success_title || cfg.screen_success_title || 'Welcome to Your Workspace!',
            msg: d.screen_success_msg || cfg.screen_success_msg || '',
            ref: d.ref || '',
            whatsapp_sent: !!d.whatsapp_sent,
            phone: formattedPhone,
          })
        );
      } catch { /* ignore */ }

      // Instant auto-login straight into the client's brand-new Dashboard!
      setToken(d.token);
      if (onDone) onDone(d.user);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  const formattedPhone = verifiedPhone ? `+${verifiedPhone}` : (otpPhone ? `+${otpPhone}` : '');

  return (
    <div className="ob-wrap">
      {/* Top Navbar */}
      <header className="lp-nav">
        <div className="lp-container lp-nav-inner">
          <button type="button" className="lp-brand ob-brand-btn" onClick={onBackHome}>
            <span className="lp-brand-orb">{cfg.company_name.slice(0, 2).toUpperCase()}</span>
            <span>
              <strong>{cfg.company_name}</strong>
              <small>Instant Client Onboarding</small>
            </span>
          </button>

          <div className="lp-nav-actions">
            <button type="button" className="btn small" onClick={onBackHome}>
              ← Back to Home
            </button>
            <button type="button" className="btn small primary" onClick={onGoLogin}>
              Client Login
            </button>
          </div>
        </div>
      </header>

      <main className="ob-main">
        <div className="ob-shell">
          <div className="ob-head">
            <span className="lp-eyebrow">
              <Icon name="spark" size={14} /> OFFICIAL WHATSAPP API ONBOARDING
            </span>
            <h1>Create Your Dedicated Business Panel</h1>
            <p>
              Verify your WhatsApp number via OTP, enter your business &amp; account details, and get instant access to your workspace.
            </p>
          </div>

          {/* 3-Step Visual Stepper */}
          <div className="ob-stepper three" role="list" aria-label="Onboarding steps">
            {STEP_LABELS.map((s) => {
              const done = step > s.num;
              const active = step === s.num;
              return (
                <div
                  key={s.num}
                  role="listitem"
                  className={`ob-step ${done ? 'done' : ''} ${active ? 'active' : ''}`}
                >
                  <span className="ob-step-dot">
                    {done ? <Icon name="check" size={14} /> : s.num}
                  </span>
                  <div className="ob-step-meta">
                    <strong>{s.title}</strong>
                    <small>{s.sub}</small>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Main Wizard Card */}
          <div className="ob-card">
            {loadingCfg ? (
              <div className="muted" style={{ textAlign: 'center', padding: '36px 0' }}>
                Preparing onboarding wizard…
              </div>
            ) : step === 1 ? (
              <div>
                <div className="ob-card-head">
                  <h2>Step 1: Verify Your WhatsApp Mobile Number</h2>
                  <p className="muted">
                    Enter your active WhatsApp number. We will send a 6-digit verification OTP directly on WhatsApp.
                  </p>
                </div>

                {!cfg.whatsapp_otp_enabled && (
                  <div className="error" style={{ marginBottom: 14 }}>
                    {cfg.system_wa_configured
                      ? 'WhatsApp OTP verification is currently paused by the administrator. Please enable it in Super Admin -> System WhatsApp.'
                      : 'System WhatsApp is not configured yet. Please set Phone Number ID & Access Token in Super Admin -> System WhatsApp to enable OTP verification.'}
                  </div>
                )}

                {!otpSent ? (
                  <form onSubmit={handleSendOtp} className="ob-form">
                    <div className="ob-phone-row">
                      <label className="ob-cc">
                        Code
                        <input
                          value={countryCode}
                          onChange={(e) => setCountryCode(e.target.value.replace(/\D+/g, '').slice(0, 4))}
                          placeholder="91"
                          required
                        />
                      </label>
                      <label className="ob-phone-input">
                        WhatsApp Mobile Number *
                        <input
                          type="tel"
                          value={mobile}
                          onChange={(e) => setMobile(e.target.value.replace(/[^\d\s-]/g, '').slice(0, 16))}
                          placeholder="9876543210"
                          autoFocus
                          required
                        />
                      </label>
                    </div>

                    <div className="ob-hint">
                      <Icon name="shield" size={15} />
                      <span>
                        You&apos;ll receive an official 6-digit OTP on WhatsApp from <strong>{cfg.company_name}</strong>
                        {cfg.display_phone ? ` (${cfg.display_phone})` : ''}.
                      </span>
                    </div>

                    {err && <div className="error">{err}</div>}

                    <button
                      type="submit"
                      className="btn primary ob-primary-btn"
                      disabled={busy || !cfg.whatsapp_otp_enabled}
                    >
                      <Icon name="send" size={16} />
                      {busy ? 'Sending OTP on WhatsApp…' : 'Send OTP on WhatsApp'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="ob-form">
                    <div className="ob-sent-banner">
                      <div>
                        <strong>OTP Sent to +{otpPhone}</strong>
                        <small className="block muted">Check your WhatsApp messages and enter the 6-digit code below.</small>
                      </div>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => { setOtpSent(false); setOtpCode(''); setErr(''); setInfo(''); }}
                      >
                        Change Number
                      </button>
                    </div>

                    <label>
                      Enter 6-Digit WhatsApp OTP *
                      <input
                        className="ob-otp-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                        placeholder="• • • • • •"
                        autoFocus
                        required
                      />
                    </label>

                    {info && <div className="success">{info}</div>}
                    {err && <div className="error">{err}</div>}

                    <button type="submit" className="btn primary ob-primary-btn" disabled={busy || otpCode.length !== 6}>
                      <Icon name="check" size={16} />
                      {busy ? 'Verifying OTP…' : 'Verify OTP & Continue →'}
                    </button>

                    <div className="ob-resend-row">
                      <span className="muted">Didn&apos;t receive the code?</span>
                      <button
                        type="button"
                        className="btn-link"
                        disabled={busy || cooldown > 0}
                        onClick={() => handleSendOtp()}
                      >
                        {cooldown > 0 ? `Resend OTP in ${cooldown}s` : 'Resend OTP'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : step === 2 ? (
              <form onSubmit={handleNextBusiness} className="ob-form">
                <div className="ob-verified-bar">
                  <span className="ob-verified-pill">
                    <Icon name="check" size={14} /> WhatsApp Verified: {formattedPhone}
                  </span>
                  {verifiedNoticeSent && <small className="muted">Verified alert sent on WhatsApp</small>}
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => { setStep(1); setOtpSent(false); setVerifyToken(''); setErr(''); }}
                  >
                    Change
                  </button>
                </div>

                <div className="ob-card-head">
                  <h2>Step 2: Business Details</h2>
                  <p className="muted">Tell us about your company — this will automatically set up your workspace &amp; Company Profile.</p>
                </div>

                <div className="form-grid">
                  <label className="wide">
                    Company / Business Legal Name *
                    <input
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="e.g. Acme Retail Pvt Ltd"
                      autoFocus
                      required
                    />
                  </label>
                  <label>
                    Industry / Category
                    <select value={industry} onChange={(e) => setIndustry(e.target.value)}>
                      <option value="">Select industry…</option>
                      {INDUSTRIES.map((ind) => <option key={ind} value={ind}>{ind}</option>)}
                    </select>
                  </label>
                  <label>
                    Est. Monthly Messaging Volume
                    <select value={monthlyVolume} onChange={(e) => setMonthlyVolume(e.target.value)}>
                      <option value="">Select volume…</option>
                      {VOLUMES.map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </label>
                  <label>
                    GST Number (optional)
                    <input
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15))}
                      placeholder="27ABCDE1234F1Z5"
                    />
                  </label>
                  <label>
                    PAN Number (optional)
                    <input
                      value={panNumber}
                      onChange={(e) => setPanNumber(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))}
                      placeholder="ABCDE1234F"
                    />
                  </label>
                  <label className="wide">
                    Business Website (optional)
                    <input
                      value={website}
                      onChange={(e) => setWebsite(e.target.value)}
                      placeholder="https://yourcompany.com"
                    />
                  </label>
                  <label className="wide">
                    Business Address (optional)
                    <textarea
                      rows={2}
                      value={businessAddress}
                      onChange={(e) => setBusinessAddress(e.target.value)}
                      placeholder="Street address, City, State, Pincode"
                    />
                  </label>
                </div>

                {err && <div className="error">{err}</div>}

                <div className="ob-actions">
                  <button type="button" className="btn" onClick={() => { setStep(1); setErr(''); }}>
                    ← Back
                  </button>
                  <button type="submit" className="btn primary">
                    Next: Personal &amp; Login Details →
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleCompleteOnboarding} className="ob-form">
                <div className="ob-card-head">
                  <h2>Step 3: Personal Details &amp; Account Login</h2>
                  <p className="muted">Set your admin login credentials — you will be signed in to your workspace immediately after submitting.</p>
                </div>

                <div className="form-grid">
                  <label>
                    Full Name *
                    <input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Rahul Sharma"
                      autoFocus
                      required
                    />
                  </label>
                  <label>
                    Business Email (Login ID) *
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="rahul@company.com"
                      required
                    />
                  </label>
                  <label>
                    Create Password (6+ chars) *
                    <div className="row-gap">
                      <input
                        style={{ flex: 1 }}
                        type={showPass ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Minimum 6 characters"
                        minLength={6}
                        required
                      />
                      <button type="button" className="btn small" onClick={() => setShowPass((s) => !s)}>
                        {showPass ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </label>
                  <label>
                    Confirm Password *
                    <input
                      type={showPass ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      minLength={6}
                      required
                    />
                  </label>
                  <label className="wide">
                    Verified WhatsApp Number
                    <div className="ob-locked-phone">
                      <span>{formattedPhone}</span>
                      <span className="pill ok">Verified ✓</span>
                    </div>
                  </label>
                  <label className="wide">
                    Additional Notes (optional)
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Need bulk promotional campaigns, OTP alerts, and team agents…"
                    />
                  </label>
                </div>

                {/* Quick Review Summary */}
                <div className="ob-summary">
                  <strong>Workspace Summary</strong>
                  <div className="ob-summary-grid">
                    <span><small>Workspace:</small> {businessName}</span>
                    {industry && <span><small>Industry:</small> {industry}</span>}
                    {gstin && <span><small>GSTIN:</small> {gstin}</span>}
                    {panNumber && <span><small>PAN:</small> {panNumber}</span>}
                  </div>
                </div>

                {err && <div className="error">{err}</div>}

                <div className="ob-actions">
                  <button type="button" className="btn" onClick={() => { setStep(2); setErr(''); }}>
                    ← Back
                  </button>
                  <button type="submit" className="btn primary" disabled={busy}>
                    <Icon name="check" size={16} />
                    {busy ? 'Creating Workspace & Signing In…' : 'Complete Onboarding & Login →'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
