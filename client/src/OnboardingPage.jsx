import React, { useEffect, useState } from 'react';
import { setToken } from './api.js';
import { Icon } from './ui.jsx';

const fmtInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

function validateMobile(digits, cc) {
  const cleanCc = String(cc || '91').replace(/\D+/g, '');
  if (!digits || digits.length < 10 || digits.length > 15) {
    return 'Please enter a valid WhatsApp mobile number (10–15 digits).';
  }
  if (cleanCc === '91' && !/^91[6-9]\d{9}$/.test(digits)) {
    return 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.';
  }
  return null;
}

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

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

export default function OnboardingPage({ onBackHome, onGoLogin, onDone }) {
  const [cfg, setCfg] = useState({
    company_name: 'FSR WhatsApp Sender',
    whatsapp_otp_enabled: false,
    system_wa_configured: false,
    display_phone: '',
    screen_success_title: 'Onboarding Complete!',
    screen_success_msg: 'Your WhatsApp Business workspace is active and ready to use.',
    onboarding: { enabled: true, total_amount: 12000, setup_fee: 3500, wallet_credit: 8500, razorpay_enabled: false },
  });
  const [loadingCfg, setLoadingCfg] = useState(true);

  const [step, setStep] = useState(1);

  // Step 1: Mobile & Strict OTP Verification
  const [countryCode, setCountryCode] = useState('91');
  const [mobile, setMobile] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpPhone, setOtpPhone] = useState('');
  const [otpLeadId, setOtpLeadId] = useState(null);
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

  // Step 4: Registered Inactive + Razorpay Payment
  const [regInfo, setRegInfo] = useState(null); // { pay_token, ref, tenant_id, onboarding }
  const [payLaterChosen, setPayLaterChosen] = useState(false);
  const [payBusy, setPayBusy] = useState(false);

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

  const payEnabled = !!(cfg.onboarding?.enabled && Number(cfg.onboarding?.total_amount) > 0);
  const stepLabels = payEnabled
    ? [
        { num: 1, title: 'Verify WhatsApp', sub: '6-digit OTP' },
        { num: 2, title: 'Business Details', sub: 'Company & KYC' },
        { num: 3, title: 'Account Setup', sub: 'Login details' },
        { num: 4, title: 'Pay & Activate', sub: 'Instant wallet' },
      ]
    : [
        { num: 1, title: 'Verify WhatsApp', sub: '6-digit OTP' },
        { num: 2, title: 'Business Details', sub: 'Company & KYC' },
        { num: 3, title: 'Account & Login', sub: 'Create & enter' },
      ];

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
    const phoneErr = validateMobile(digits, countryCode);
    if (phoneErr) {
      setErr(phoneErr);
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
      if (d.lead_id) setOtpLeadId(d.lead_id);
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
        body: JSON.stringify({ phone: otpPhone || cleanLocalDigits(), code: cleanCode, lead_id: otpLeadId || undefined }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'OTP verification failed.');
      setVerifyToken(d.verify_token || '');
      if (d.lead_id) setOtpLeadId(d.lead_id);
      setVerifiedPhone(d.phone || otpPhone);
      setVerifiedNoticeSent(!!d.verified_msg_sent);
      setStep(2);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  async function handleNextBusiness(e) {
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
    const cleanGst = gstin.trim().toUpperCase();
    if (!cleanGst || !GSTIN_RE.test(cleanGst)) {
      setErr('Please enter a valid 15-character GST Number (e.g. 27ABCDE1234F1Z5).');
      return;
    }
    const cleanPan = panNumber.trim().toUpperCase();
    if (cleanPan && !PAN_RE.test(cleanPan)) {
      setErr('Invalid PAN Number format (expected 10 characters, e.g. ABCDE1234F).');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/public/onboarding/save-business', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          verify_token: verifyToken,
          business_name: businessName.trim(),
          industry,
          gstin: cleanGst,
          pan_number: cleanPan,
          business_address: businessAddress.trim(),
          website: website.trim(),
          monthly_volume: monthlyVolume,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save business details.');
      setStep(3);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  function enterDashboard(authPayload, extraMsg) {
    try {
      sessionStorage.setItem(
        'fsr_welcome_banner',
        JSON.stringify({
          title: authPayload.screen_success_title || cfg.screen_success_title || 'Welcome to Your Workspace!',
          msg: extraMsg || authPayload.screen_success_msg || cfg.screen_success_msg || '',
          ref: authPayload.ref || '',
          whatsapp_sent: !!authPayload.whatsapp_sent,
          phone: formattedPhone,
        })
      );
    } catch { /* ignore */ }
    setToken(authPayload.token);
    if (onDone) onDone(authPayload.user);
  }

  async function handleCompleteOnboarding(e) {
    e.preventDefault();
    setErr('');
    if (!verifyToken) {
      setStep(1);
      setErr('Please verify your WhatsApp mobile number with OTP first.');
      return;
    }
    if (!fullName.trim()) {
      setErr('Please enter your Full Name.');
      return;
    }
    if (!EMAIL_RE.test(email.trim().toLowerCase())) {
      setErr('Please enter a valid Business Email address (e.g. rahul@company.com).');
      return;
    }
    if (!GSTIN_RE.test(gstin.trim().toUpperCase())) {
      setStep(2);
      setErr('Please enter a valid 15-character GST Number (e.g. 27ABCDE1234F1Z5).');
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
      if (!r.ok) throw new Error(d.error || 'Could not complete registration.');

      if (d.payment_required) {
        // Account is registered as INACTIVE; move to Step 4 Razorpay Activation Payment!
        setRegInfo(d);
        setPayLaterChosen(false);
        setStep(4);
      } else {
        // Free onboarding mode -> already active, auto-login immediately!
        enterDashboard(d);
      }
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  async function handleRazorpayPay() {
    if (!regInfo?.pay_token) return;
    setPayBusy(true);
    setErr('');
    try {
      const ok = await loadRazorpayScript();
      if (!ok) throw new Error('Could not load Razorpay Checkout script. Please check your internet connection.');

      const ordRes = await fetch('/api/public/onboarding/payment/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pay_token: regInfo.pay_token }),
      });
      const order = await ordRes.json().catch(() => ({}));
      if (!ordRes.ok) throw new Error(order.error || 'Could not create payment order.');

      const rzp = new window.Razorpay({
        key: order.key_id,
        amount: order.amount,
        currency: order.currency,
        name: order.company_name || cfg.company_name,
        description: `Onboarding (${fmtInr(order.setup_fee)} Setup + ${fmtInr(order.wallet_credit)} Wallet Credit)`,
        order_id: order.order_id,
        prefill: order.prefill || {},
        theme: { color: '#6246e5' },
        handler: async (response) => {
          setPayBusy(true);
          try {
            const verRes = await fetch('/api/public/onboarding/payment/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                pay_token: regInfo.pay_token,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            const ver = await verRes.json().catch(() => ({}));
            if (!verRes.ok) throw new Error(ver.error || 'Payment verification failed.');

            const creditLine = `Payment of ${fmtInr(ver.total_amount)} received! Account activated & ${fmtInr(ver.wallet_credit)} credited to your wallet balance.`;
            enterDashboard(ver, creditLine);
          } catch (e3) {
            setErr(e3.message);
            setPayBusy(false);
          }
        },
        modal: {
          ondismiss: () => {
            setPayBusy(false);
            setErr('Payment was cancelled. Your account remains registered in Inactive status until payment is completed.');
          },
        },
      });

      rzp.on('payment.failed', (resp) => {
        setErr(resp?.error?.description || 'Payment failed. Your account remains Inactive until payment succeeds.');
        setPayBusy(false);
      });
      rzp.open();
    } catch (e2) {
      setErr(e2.message);
      setPayBusy(false);
    }
  }

  const formattedPhone = verifiedPhone ? `+${verifiedPhone}` : (otpPhone ? `+${otpPhone}` : '');
  const activeOb = regInfo?.onboarding || cfg.onboarding || { total_amount: 12000, setup_fee: 3500, wallet_credit: 8500 };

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
              Verify your WhatsApp number via OTP, share your business &amp; account details, and activate your workspace instantly.
            </p>
          </div>

          {/* Visual Stepper */}
          <div className={`ob-stepper ${payEnabled ? '' : 'three'}`} role="list" aria-label="Onboarding steps">
            {stepLabels.map((s) => {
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
                          onChange={(e) => {
                            const nextCc = e.target.value.replace(/\D+/g, '').slice(0, 4);
                            setCountryCode(nextCc);
                            if (nextCc === '91') setMobile((m) => m.replace(/\D+/g, '').slice(0, 10));
                          }}
                          placeholder="91"
                          required
                        />
                      </label>
                      <label className="ob-phone-input">
                        WhatsApp Mobile Number *
                        <input
                          type="tel"
                          inputMode="numeric"
                          maxLength={countryCode === '91' ? 10 : 13}
                          value={mobile}
                          onChange={(e) => {
                            const maxLen = countryCode === '91' ? 10 : 13;
                            setMobile(e.target.value.replace(/\D+/g, '').slice(0, maxLen));
                          }}
                          placeholder="9876543210"
                          autoFocus
                          required
                        />
                        {mobile.trim() && (
                          <small className={validateMobile(cleanLocalDigits(), countryCode) ? 'bad-text' : 'ok-txt'}>
                            {validateMobile(cleanLocalDigits(), countryCode) || 'Valid WhatsApp number ✓'}
                          </small>
                        )}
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
                    GST Number *
                    <input
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15))}
                      placeholder="27ABCDE1234F1Z5"
                      maxLength={15}
                      required
                    />
                    <small className={gstin ? (GSTIN_RE.test(gstin) ? 'ok-txt' : 'bad-text') : 'muted'}>
                      {gstin ? (GSTIN_RE.test(gstin) ? 'Valid 15-char GSTIN ✓' : 'Must be valid 15-char GSTIN (e.g. 27ABCDE1234F1Z5)') : 'Required · 15-char Indian GSTIN'}
                    </small>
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
                  <button type="submit" className="btn primary" disabled={busy}>
                    {busy ? 'Saving Business Details…' : 'Next: Personal & Login Details →'}
                  </button>
                </div>
              </form>
            ) : step === 3 ? (
              <form onSubmit={handleCompleteOnboarding} className="ob-form">
                <div className="ob-card-head">
                  <h2>Step 3: Personal Details &amp; Account Login</h2>
                  <p className="muted">
                    {payEnabled
                      ? 'Set your admin login credentials — next you will complete activation payment to unlock your workspace.'
                      : 'Set your admin login credentials — you will be signed in immediately after submitting.'}
                  </p>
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
                    {email.trim() && (
                      <small className={EMAIL_RE.test(email.trim().toLowerCase()) ? 'ok-txt' : 'bad-text'}>
                        {EMAIL_RE.test(email.trim().toLowerCase()) ? 'Valid email ✓' : 'Enter a valid email (e.g. rahul@company.com)'}
                      </small>
                    )}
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
                    {busy
                      ? 'Registering Workspace…'
                      : payEnabled
                        ? 'Register & Proceed to Payment →'
                        : 'Complete Onboarding & Login →'}
                  </button>
                </div>
              </form>
            ) : (
              /* Step 4: Razorpay Onboarding Activation Payment (or Inactive Registered state) */
              <div className="ob-form">
                <div className="ob-verified-bar" style={{ background: '#fffbeb', borderColor: 'rgba(184, 115, 12, 0.28)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: '#92400e' }}>
                    <Icon name="shield" size={14} /> Account Registered ({regInfo?.ref}) · Status: Inactive (Payment Pending)
                  </span>
                  <span className="pill warn">Inactive</span>
                </div>

                {payLaterChosen ? (
                  <div className="ob-done">
                    <div className="lp-success-ic" style={{ background: '#fef3c7', color: '#b45309' }}>
                      <Icon name="shield" size={28} />
                    </div>
                    <h2>Account Registered (Inactive)</h2>
                    <p className="ob-done-msg">
                      Your workspace <strong>{businessName}</strong> ({email}) has been registered in <strong>Inactive</strong> status.
                      Complete the onboarding payment of <strong>{fmtInr(activeOb.total_amount)}</strong> to immediately activate your panel and receive <strong>{fmtInr(activeOb.wallet_credit)}</strong> in your messaging wallet.
                    </p>
                    <div className="ob-ref-box">
                      <span>Registration Ref</span>
                      <strong>{regInfo?.ref}</strong>
                    </div>
                    <div className="row-gap" style={{ justifyContent: 'center', marginTop: 18, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={payBusy || !activeOb.razorpay_enabled}
                        onClick={() => { setPayLaterChosen(false); handleRazorpayPay(); }}
                      >
                        <Icon name="wallet" size={16} /> Pay {fmtInr(activeOb.total_amount)} &amp; Activate Now
                      </button>
                      <button type="button" className="btn" onClick={onBackHome}>
                        Back to Home
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="ob-card-head">
                      <h2>Step 4: Complete Activation Payment</h2>
                      <p className="muted">
                        Pay once via Razorpay to activate <strong>{businessName}</strong> instantly — your wallet balance is credited hand-to-hand!
                      </p>
                    </div>

                    <div className="gst-box">
                      <div>
                        <span>WhatsApp Business Setup &amp; Onboarding Charges</span>
                        <strong>{fmtInr(activeOb.setup_fee)}</strong>
                      </div>
                      <div>
                        <span>Instant Messaging Wallet Balance Credit</span>
                        <strong className="ok-txt">+{fmtInr(activeOb.wallet_credit)}</strong>
                      </div>
                      <div className="gst-total">
                        <span>Total Payable Now</span>
                        <strong>{fmtInr(activeOb.total_amount)}</strong>
                      </div>
                    </div>

                    <div className="ob-hint">
                      <Icon name="spark" size={15} />
                      <span>
                        As soon as payment completes, your workspace turns <strong>Active</strong>,{' '}
                        <strong>{fmtInr(activeOb.wallet_credit)}</strong> is added to your wallet immediately, and you are signed straight into your dashboard!
                      </span>
                    </div>

                    {!activeOb.razorpay_enabled && (
                      <div className="error">
                        Online Razorpay checkout is not configured yet in Super Admin → Payment, Rates &amp; GST. Your account is saved as Inactive — contact support to activate.
                      </div>
                    )}

                    {err && <div className="error">{err}</div>}

                    <button
                      type="button"
                      className="btn primary ob-primary-btn"
                      disabled={payBusy || !activeOb.razorpay_enabled}
                      onClick={handleRazorpayPay}
                    >
                      <Icon name="wallet" size={16} />
                      {payBusy
                        ? 'Opening Razorpay Checkout…'
                        : `Pay ${fmtInr(activeOb.total_amount)} & Activate Account Now`}
                    </button>

                    <div style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className="btn-link"
                        disabled={payBusy}
                        onClick={() => setPayLaterChosen(true)}
                      >
                        Skip payment for now (keep account registered as Inactive)
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
