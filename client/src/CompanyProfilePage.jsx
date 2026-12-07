import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon } from './ui.jsx';
import Templates from './Templates.jsx';
import WebhookSetupCard from './WebhookSetupCard.jsx';

const fmtInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const toDateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const isPdf = (u) => /\.pdf(\?|$)/i.test(String(u || ''));

const RATE_ROWS = [
  { key: 'MARKETING_TEXT', label: 'Marketing — Only Text', tenantCol: 'rate_marketing', effCol: 'eff_rate_marketing' },
  { key: 'MARKETING_IMAGE', label: 'Marketing — With Image', tenantCol: 'rate_marketing_image', effCol: 'eff_rate_marketing_image' },
  { key: 'MARKETING_VIDEO', label: 'Marketing — With Video', tenantCol: 'rate_marketing_video', effCol: 'eff_rate_marketing_video' },
  { key: 'MARKETING_DOCUMENT', label: 'Marketing — With PDF / Doc', tenantCol: 'rate_marketing_document', effCol: 'eff_rate_marketing_document' },
  { key: 'UTILITY', label: 'Utility Templates', tenantCol: 'rate_utility', effCol: 'eff_rate_utility' },
  { key: 'AUTHENTICATION', label: 'Authentication (OTP)', tenantCol: 'rate_authentication', effCol: 'eff_rate_authentication' },
  { key: 'SERVICE', label: 'Service (24h Window)', tenantCol: 'rate_service', effCol: 'eff_rate_service' },
];

const SUB_NAV = [
  ['profile', 'Company Profile', 'file'],
  ['numbers', 'WhatsApp Numbers', 'numbers'],
  ['templates', 'Templates', 'template'],
  ['rates', 'Message Pricing', 'spark'],
  ['wallet', 'Wallet & Recharges', 'wallet'],
  ['campaigns', 'Campaigns & History', 'broadcast'],
  ['security', 'Account & Password', 'key'],
];

function CopyRow({ label, value, isLink = false }) {
  const [copied, setCopied] = useState(false);
  function doCopy() {
    if (!value) return;
    navigator.clipboard?.writeText(String(value)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }).catch(() => {});
  }
  return (
    <div className="profile-kv">
      <div className="profile-kv-label">{label}</div>
      <div className="profile-kv-val">
        {value ? (
          isLink ? (
            <a href={/^https?:\/\//i.test(value) ? value : `https://${value}`} target="_blank" rel="noreferrer">
              {value}
            </a>
          ) : (
            <span>{value}</span>
          )
        ) : (
          <span className="muted">Not provided</span>
        )}
        {value && (
          <button type="button" className="icon-btn" onClick={doCopy} title={`Copy ${label}`}>
            <Icon name={copied ? 'check' : 'copy'} size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

function AdminDocCard({ title, subtitle, url, accept, busy, onUpload, onRemove }) {
  const ref = useRef(null);
  return (
    <div className="kyc-doc-card">
      <div className="kyc-doc-head">
        <div>
          <strong>{title}</strong>
          <small className="muted block">{subtitle}</small>
        </div>
        <span className={`pill ${url ? 'ok' : 'warn'}`}>{url ? 'Uploaded' : 'Missing'}</span>
      </div>

      <div className="kyc-doc-preview">
        {url ? (
          isPdf(url) ? (
            <a href={url} target="_blank" rel="noreferrer" className="kyc-pdf-link">
              <Icon name="file" size={28} />
              <span>Open PDF Document</span>
            </a>
          ) : (
            <a href={url} target="_blank" rel="noreferrer" className="kyc-img-link" title="Click to open full size">
              <img src={url} alt={title} />
            </a>
          )
        ) : (
          <div className="kyc-empty-ph">
            <Icon name="file" size={22} />
            <span>Not uploaded yet</span>
          </div>
        )}
      </div>

      <div className="row-gap" style={{ marginTop: 'auto' }}>
        <input ref={ref} type="file" accept={accept} hidden onChange={onUpload} />
        {url && (
          <>
            <a href={url} target="_blank" rel="noreferrer" className="btn small">
              <Icon name="external" size={13} /> View
            </a>
            <a href={url} download className="btn small">Download</a>
          </>
        )}
        <button type="button" className="btn small" disabled={busy} onClick={() => ref.current?.click()}>
          <Icon name="upload" size={13} /> {url ? 'Replace' : 'Upload'}
        </button>
        {url && (
          <button type="button" className="btn small danger" disabled={busy} onClick={onRemove}>Remove</button>
        )}
      </div>
    </div>
  );
}

export default function CompanyProfilePage({
  tenantId,
  tenant,
  sysSettings,
  initialSection = 'profile',
  onSectionChange,
  onBack,
  onImpersonate,
  onToggleSuspend,
  onDeleteTenant,
  onUpdated,
}) {
  const [section, setSection] = useState(initialSection);
  useEffect(() => { setSection(initialSection); }, [initialSection]);
  const [profile, setProfile] = useState(null);
  const [numbersData, setNumbersData] = useState({ numbers: [], verify_token: '' });
  const [walletData, setWalletData] = useState(null);
  const [txFilter, setTxFilter] = useState('');
  const [campData, setCampData] = useState({ broadcasts: [], messages: [] });
  const [clientUsers, setClientUsers] = useState([]);
  const [msg, setMsg] = useState(null);

  const loadProfile = useCallback(() => {
    api(`/super/tenants/${tenantId}/profile`).then(setProfile).catch((e) => setMsg({ ok: false, text: e.message }));
  }, [tenantId]);
  const loadNumbers = useCallback(() => {
    api(`/super/tenants/${tenantId}/numbers`).then(setNumbersData).catch(() => {});
  }, [tenantId]);
  const loadWallet = useCallback(() => {
    const q = txFilter ? `?type=${txFilter}` : '';
    api(`/super/tenants/${tenantId}/wallet-summary${q}`).then(setWalletData).catch(() => {});
  }, [tenantId, txFilter]);
  const loadCampaigns = useCallback(() => {
    api(`/super/tenants/${tenantId}/campaigns`).then(setCampData).catch(() => {});
  }, [tenantId]);
  const loadUsers = useCallback(() => {
    api(`/super/tenants/${tenantId}/users`).then(setClientUsers).catch(() => {});
  }, [tenantId]);

  useEffect(() => {
    loadProfile();
    loadNumbers();
    loadUsers();
  }, [loadProfile, loadNumbers, loadUsers]);

  useEffect(() => {
    if (section === 'wallet') loadWallet();
    if (section === 'campaigns') loadCampaigns();
    if (section === 'numbers') loadNumbers();
    if (section === 'security') loadUsers();
  }, [section, loadWallet, loadCampaigns, loadNumbers, loadUsers]);

  if (!profile) {
    return (
      <>
        <div className="page-head">
          <button type="button" className="btn" onClick={onBack}><Icon name="back" size={15} /> Back to Clients</button>
        </div>
        <div className="empty panel">Loading client workspace…</div>
      </>
    );
  }

  const liveBalance = walletData?.wallet_balance ?? profile.wallet_balance ?? tenant?.wallet_balance ?? 0;
  const kycReady = !!(profile.contact_full_name && profile.contact_mobile && profile.business_name && (profile.gst_doc_url || profile.pan_doc_url));

  return (
    <>
      {/* Top Client Header Bar */}
      <div className="page-head">
        <div className="row-gap">
          <button type="button" className="btn" onClick={onBack}>
            <Icon name="back" size={15} /> Back
          </button>
          <div className="profile-logo-sm">
            {profile.logo_url
              ? <img src={profile.logo_url} alt={profile.workspace_name} />
              : <Avatar name={profile.workspace_name} size={40} />}
          </div>
          <div>
            <h2 style={{ margin: 0 }}>{profile.workspace_name}</h2>
            <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
              {profile.business_name || 'No business name yet'} · {profile.owner_email || '—'} · Wallet:{' '}
              <strong className={liveBalance < 100 ? 'bad-text' : 'ok-txt'}>{fmtInr(liveBalance)}</strong>
            </p>
          </div>
        </div>

        <div className="row-gap">
          <span className={`pill ${profile.status === 'active' ? 'ok' : profile.status === 'trial' ? 'warn' : 'bad'}`}>
            {profile.status}
          </span>
          <span className={`pill ${kycReady ? 'ok' : 'warn'}`}>{kycReady ? 'KYC Ready' : 'KYC Pending'}</span>
          {onImpersonate && (
            <button type="button" className="btn small primary" onClick={onImpersonate}>
              <Icon name="external" size={14} /> Open Panel
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className={msg.ok ? 'notice ok' : 'notice bad'} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <span>{msg.text}</span>
          <button type="button" className="icon-btn" onClick={() => setMsg(null)}><Icon name="close" size={14} /></button>
        </div>
      )}

      {/* 2-Column Client Management Hub: Left Menu + Right Details/Edit */}
      <div className="client-hub">
        <nav className="client-hub-nav" aria-label="Client sections">
          {SUB_NAV.map(([key, label, icon]) => (
            <button
              key={key}
              type="button"
              className={`client-hub-tab ${section === key ? 'on' : ''}`}
              onClick={() => {
                setSection(key);
                setMsg(null);
                if (onSectionChange) onSectionChange(key);
              }}
            >
              <Icon name={icon} size={16} />
              <span>{label}</span>
              {key === 'numbers' && <em className="hub-count">{numbersData.numbers.length}</em>}
              {key === 'wallet' && <em className="hub-count">₹{Math.floor(liveBalance).toLocaleString('en-IN')}</em>}
            </button>
          ))}
        </nav>

        <div className="client-hub-body">
          {section === 'profile' && (
            <ProfileSection
              tenantId={tenantId}
              profile={profile}
              onChange={(next, text) => {
                setProfile(next);
                if (text) setMsg({ ok: true, text });
                if (onUpdated) onUpdated();
              }}
              onError={(text) => setMsg({ ok: false, text })}
            />
          )}

          {section === 'numbers' && (
            <NumbersSection
              tenantId={tenantId}
              numbers={numbersData.numbers}
              verifyToken={numbersData.verify_token}
              onReload={() => { loadNumbers(); if (onUpdated) onUpdated(); }}
              onNotice={(ok, text) => setMsg({ ok, text })}
            />
          )}

          {section === 'templates' && (
            <SuperTemplatesSection tenantId={tenantId} numbers={numbersData.numbers} />
          )}

          {section === 'rates' && (
            <PricingSection
              tenantId={tenantId}
              tenant={tenant}
              globalRates={sysSettings?.rates}
              metaRates={sysSettings?.meta_rates}
              onSaved={(text) => { setMsg({ ok: true, text }); if (onUpdated) onUpdated(); }}
              onError={(text) => setMsg({ ok: false, text })}
            />
          )}

          {section === 'wallet' && (
            <WalletSection
              tenantId={tenantId}
              tenantName={profile.workspace_name}
              gstPercent={sysSettings?.gst_percent ?? 18}
              walletData={walletData}
              txFilter={txFilter}
              setTxFilter={setTxFilter}
              onReload={() => { loadWallet(); loadProfile(); if (onUpdated) onUpdated(); }}
              onNotice={(ok, text) => setMsg({ ok, text })}
            />
          )}

          {section === 'campaigns' && (
            <CampaignsSection campData={campData} onRefresh={loadCampaigns} />
          )}

          {section === 'security' && (
            <AccountSecuritySection
              tenantId={tenantId}
              tenant={tenant}
              profile={profile}
              users={clientUsers}
              onSaved={(text) => { setMsg({ ok: true, text }); loadProfile(); loadUsers(); if (onUpdated) onUpdated(); }}
              onError={(text) => setMsg({ ok: false, text })}
              onToggleSuspend={onToggleSuspend}
              onDeleteTenant={onDeleteTenant}
            />
          )}
        </div>
      </div>
    </>
  );
}

/* ==================== 1. COMPANY PROFILE & KYC ==================== */
function ProfileSection({ tenantId, profile, onChange, onError }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [docBusy, setDocBusy] = useState('');
  const [f, setF] = useState({
    contact_full_name: profile.contact_full_name || '',
    contact_mobile: profile.contact_mobile || '',
    contact_email: profile.contact_email || '',
    business_name: profile.business_name || '',
    gstin: profile.gstin || '',
    pan_number: profile.pan_number || '',
    business_address: profile.business_address || '',
    website: profile.website || '',
  });

  useEffect(() => {
    setF({
      contact_full_name: profile.contact_full_name || '',
      contact_mobile: profile.contact_mobile || '',
      contact_email: profile.contact_email || '',
      business_name: profile.business_name || '',
      gstin: profile.gstin || '',
      pan_number: profile.pan_number || '',
      business_address: profile.business_address || '',
      website: profile.website || '',
    });
  }, [profile]);

  const set = (k) => (e) => setF((cur) => ({ ...cur, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api(`/super/tenants/${tenantId}/profile`, { method: 'PATCH', body: f });
      setEditing(false);
      onChange(r.profile, 'Company profile updated successfully.');
    } catch (e2) { onError(e2.message); }
    setBusy(false);
  }

  async function uploadDoc(kind, e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDocBusy(kind);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api(`/super/tenants/${tenantId}/profile/doc/${kind}`, { method: 'POST', body: fd });
      onChange(r.profile, `${kind === 'logo' ? 'Company Logo' : kind === 'gst' ? 'GST Certificate' : 'PAN Card'} uploaded.`);
    } catch (e2) { onError(e2.message); }
    setDocBusy('');
  }

  async function removeDoc(kind) {
    setDocBusy(kind);
    try {
      const r = await api(`/super/tenants/${tenantId}/profile/doc/${kind}`, { method: 'DELETE' });
      onChange(r.profile, 'Document removed.');
    } catch (e2) { onError(e2.message); }
    setDocBusy('');
  }

  return (
    <>
      <div className="panel" style={{ marginTop: 0 }}>
        <div className="row-between">
          <div>
            <h3 style={{ margin: 0 }}>Company &amp; KYC Details</h3>
            <p className="muted" style={{ margin: '3px 0 0' }}>Use 1-click Copy for Meta Business API onboarding, or click Edit to update details.</p>
          </div>
          <button type="button" className={`btn small ${editing ? '' : 'primary'}`} onClick={() => setEditing((v) => !v)}>
            <Icon name={editing ? 'close' : 'edit'} size={14} /> {editing ? 'Cancel' : 'Edit Details'}
          </button>
        </div>

        {editing ? (
          <form onSubmit={save} className="mt">
            <div className="form-grid">
              <label>Full Name<input value={f.contact_full_name} onChange={set('contact_full_name')} placeholder="Rahul Sharma" /></label>
              <label>Mobile<input value={f.contact_mobile} onChange={set('contact_mobile')} placeholder="+91 9876543210" /></label>
              <label>Email<input type="email" value={f.contact_email} onChange={set('contact_email')} placeholder="owner@company.com" /></label>
              <label>Business Name<input value={f.business_name} onChange={set('business_name')} placeholder="Acme Retail Pvt Ltd" /></label>
              <label>GST Number<input value={f.gstin} onChange={(e) => setF((cur) => ({ ...cur, gstin: e.target.value.toUpperCase() }))} placeholder="22AAAAA0000A1Z5" /></label>
              <label>PAN Number<input value={f.pan_number} onChange={(e) => setF((cur) => ({ ...cur, pan_number: e.target.value.toUpperCase() }))} placeholder="ABCDE1234F" /></label>
              <label className="wide">Address<textarea rows={2} value={f.business_address} onChange={set('business_address')} placeholder="Full business address" /></label>
              <label className="wide">Website (optional)<input value={f.website} onChange={set('website')} placeholder="https://yourcompany.com" /></label>
            </div>
            <div className="row-end">
              <button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button>
              <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save Profile'}</button>
            </div>
          </form>
        ) : (
          <div className="profile-info-grid mt">
            <CopyRow label="Full Name" value={profile.contact_full_name} />
            <CopyRow label="Mobile" value={profile.contact_mobile} />
            <CopyRow label="Email" value={profile.contact_email} />
            <CopyRow label="Business Name" value={profile.business_name} />
            <CopyRow label="GST Number" value={profile.gstin} />
            <CopyRow label="PAN Number" value={profile.pan_number} />
            <CopyRow label="Website" value={profile.website} isLink />
            <CopyRow label="Workspace Login" value={profile.owner_email} />
            <div className="wide">
              <CopyRow label="Business Address" value={profile.business_address} />
            </div>
          </div>
        )}
      </div>

      <div className="panel">
        <h3>Uploaded KYC Documents &amp; Logo</h3>
        <div className="kyc-docs-grid mt">
          <AdminDocCard
            title="GST Certificate"
            subtitle={profile.gstin ? `GSTIN: ${profile.gstin}` : 'GST Number not set'}
            url={profile.gst_doc_url}
            accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
            busy={docBusy === 'gst'}
            onUpload={(e) => uploadDoc('gst', e)}
            onRemove={() => removeDoc('gst')}
          />
          <AdminDocCard
            title="PAN Card"
            subtitle={profile.pan_number ? `PAN: ${profile.pan_number}` : 'PAN Number not set'}
            url={profile.pan_doc_url}
            accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
            busy={docBusy === 'pan'}
            onUpload={(e) => uploadDoc('pan', e)}
            onRemove={() => removeDoc('pan')}
          />
          <AdminDocCard
            title="Company Logo"
            subtitle="Shown on client sidebar"
            url={profile.logo_url}
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            busy={docBusy === 'logo'}
            onUpload={(e) => uploadDoc('logo', e)}
            onRemove={() => removeDoc('logo')}
          />
        </div>
      </div>
    </>
  );
}

/* ==================== 2. MULTIPLE WHATSAPP NUMBERS (SUPER ADMIN) ==================== */
function NumbersSection({ tenantId, numbers, verifyToken, onReload, onNotice }) {
  const [showAdd, setShowAdd] = useState(false);
  const [editId, setEditId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ label: '', phone_number_id: '', waba_id: '', access_token: '', pin: '' });
  const [ef, setEf] = useState({ label: '', phone_number_id: '', waba_id: '', access_token: '' });

  const webhookUrl = `${window.location.origin}/webhook`;
  const copyTxt = (t) => navigator.clipboard?.writeText(t).then(() => onNotice(true, 'Copied to clipboard!')).catch(() => {});

  async function addNumber(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api(`/super/tenants/${tenantId}/numbers`, { method: 'POST', body: f });
      setF({ label: '', phone_number_id: '', waba_id: '', access_token: '', pin: '' });
      setShowAdd(false);
      onReload();
      onNotice(true, r.warnings?.length ? `Number connected with warning: ${r.warnings.join(' | ')}` : 'WhatsApp number verified & connected!');
    } catch (e2) { onNotice(false, e2.message); }
    setBusy(false);
  }

  function startEdit(n) {
    setEditId(n.id);
    setEf({ label: n.label || '', phone_number_id: n.phone_number_id || '', waba_id: n.waba_id || '', access_token: '' });
  }

  async function saveEdit(e, numId) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/super/tenants/${tenantId}/numbers/${numId}`, { method: 'PATCH', body: ef });
      setEditId(null);
      onReload();
      onNotice(true, 'WhatsApp number updated successfully.');
    } catch (e2) { onNotice(false, e2.message); }
    setBusy(false);
  }

  async function toggleActive(n) {
    try {
      await api(`/super/tenants/${tenantId}/numbers/${n.id}`, { method: 'PATCH', body: { is_active: !n.is_active } });
      onReload();
    } catch (e2) { onNotice(false, e2.message); }
  }

  async function resubscribe(n) {
    try {
      await api(`/super/tenants/${tenantId}/numbers/${n.id}/resubscribe`, { method: 'POST' });
      onReload();
      onNotice(true, `Webhook subscribed for "${n.label}".`);
    } catch (e2) { onNotice(false, e2.message); }
  }

  async function delNumber(n) {
    if (!window.confirm(`Delete WhatsApp number "${n.label}" (${n.display_phone || n.phone_number_id})?`)) return;
    try {
      await api(`/super/tenants/${tenantId}/numbers/${n.id}`, { method: 'DELETE' });
      onReload();
      onNotice(true, `Removed "${n.label}".`);
    } catch (e2) { onNotice(false, e2.message); }
  }

  return (
    <>
      <div className="panel" style={{ marginTop: 0 }}>
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0 }}>Client WhatsApp Numbers ({numbers.length})</h3>
            <p className="muted" style={{ margin: '3px 0 0' }}>Add multiple Meta Cloud API numbers, update permanent access tokens, or subscribe webhooks directly for this client.</p>
          </div>
          <button type="button" className="btn primary small" onClick={() => setShowAdd((v) => !v)}>
            <Icon name={showAdd ? 'close' : 'plus'} size={14} /> {showAdd ? 'Close Form' : 'Add WhatsApp Number'}
          </button>
        </div>

        <div className="mt">
          <WebhookSetupCard
            endpoint={`/super/tenants/${tenantId}/webhook-config`}
            title="Client Meta Webhook Setup"
            subtitle="Configure Callback URL, Verify Token, and Meta App Secret (Signature Verification) for this client workspace."
            onSaved={() => { onReload(); onNotice(true, 'Client Meta Webhook settings updated!'); }}
          />
        </div>

        {showAdd && (
          <form onSubmit={addNumber} className="panel mt" style={{ background: '#faf9fe' }}>
            <h4 style={{ margin: '0 0 10px' }}>Connect New Meta Cloud API Number</h4>
            <div className="form-grid">
              <label>Display Label *<input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Sales Desk / Support" required /></label>
              <label>Phone Number ID *<input value={f.phone_number_id} onChange={(e) => setF({ ...f, phone_number_id: e.target.value })} placeholder="123456789012345" required /></label>
              <label>WABA ID *<input value={f.waba_id} onChange={(e) => setF({ ...f, waba_id: e.target.value })} placeholder="987654321098765" required /></label>
              <label>2FA Registration PIN (optional)<input value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} placeholder="6-digit PIN if registering" /></label>
              <label className="wide">Permanent Access Token *
                <textarea rows={2} value={f.access_token} onChange={(e) => setF({ ...f, access_token: e.target.value })} placeholder="EAAxxxxxxxx..." required />
              </label>
            </div>
            <div className="row-end">
              <button type="button" className="btn" onClick={() => setShowAdd(false)}>Cancel</button>
              <button className="btn primary" disabled={busy}>{busy ? 'Verifying with Meta…' : 'Verify & Connect Number'}</button>
            </div>
          </form>
        )}
      </div>

      <div className="num-grid">
        {numbers.map((n) => (
          <div className="num-card" key={n.id}>
            <div className="num-top">
              <div>
                <strong>{n.label}</strong>
                <small>{n.display_phone || n.phone_number_id} {n.verified_name ? `· ${n.verified_name}` : ''}</small>
              </div>
              <div className="row-gap">
                <span className={`pill ${n.subscribed ? 'ok' : 'warn'}`}>{n.subscribed ? 'Webhook Live' : 'Not Subscribed'}</span>
                <span className={`pill ${n.is_active ? 'ok' : 'bad'}`}>{n.is_active ? 'Active' : 'Paused'}</span>
              </div>
            </div>

            {editId === n.id ? (
              <form onSubmit={(e) => saveEdit(e, n.id)} className="mt" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label>Label<input value={ef.label} onChange={(e) => setEf({ ...ef, label: e.target.value })} required /></label>
                <div className="form-grid">
                  <label>Phone Number ID<input value={ef.phone_number_id} onChange={(e) => setEf({ ...ef, phone_number_id: e.target.value })} required /></label>
                  <label>WABA ID<input value={ef.waba_id} onChange={(e) => setEf({ ...ef, waba_id: e.target.value })} required /></label>
                </div>
                <label>New Permanent Access Token (leave blank to keep current)
                  <textarea rows={2} value={ef.access_token} onChange={(e) => setEf({ ...ef, access_token: e.target.value })} placeholder="Paste new EAA... token to replace" />
                </label>
                <div className="row-end" style={{ marginTop: 4 }}>
                  <button type="button" className="btn small" onClick={() => setEditId(null)}>Cancel</button>
                  <button className="btn small primary" disabled={busy}>{busy ? 'Saving…' : 'Save Token & Details'}</button>
                </div>
              </form>
            ) : (
              <>
                <dl>
                  <dt>Phone ID</dt><dd><code>{n.phone_number_id}</code></dd>
                  <dt>WABA ID</dt><dd><code>{n.waba_id}</code></dd>
                  <dt>Templates / Contacts</dt><dd>{n.approved_templates} approved · {n.contacts_count} contacts</dd>
                </dl>
                <div className="num-actions">
                  <button type="button" className="btn small" onClick={() => startEdit(n)}><Icon name="edit" size={13} /> Edit / Token</button>
                  <button type="button" className="btn small" onClick={() => resubscribe(n)}><Icon name="refresh" size={13} /> Resubscribe</button>
                  <button type="button" className="btn small" onClick={() => toggleActive(n)}>{n.is_active ? 'Pause' : 'Activate'}</button>
                  <button type="button" className="btn small danger" onClick={() => delNumber(n)}><Icon name="trash" size={13} /></button>
                </div>
              </>
            )}
          </div>
        ))}
        {!numbers.length && (
          <div className="empty panel" style={{ gridColumn: '1 / -1' }}>
            No WhatsApp numbers connected for this client yet. Click <strong>Add WhatsApp Number</strong> above to connect their first number.
          </div>
        )}
      </div>
    </>
  );
}

/* ==================== 2b. SUPER ADMIN CLIENT TEMPLATES ==================== */
function SuperTemplatesSection({ tenantId, numbers }) {
  const [selectedNumId, setSelectedNumId] = useState(numbers[0]?.id || null);

  useEffect(() => {
    if (numbers.length && !numbers.some((n) => n.id === selectedNumId)) {
      setSelectedNumId(numbers[0].id);
    }
  }, [numbers, selectedNumId]);

  if (!numbers.length) {
    return (
      <div className="empty panel" style={{ marginTop: 0 }}>
        Connect a WhatsApp number in the <strong>WhatsApp Numbers</strong> tab first to create or sync templates for this client.
      </div>
    );
  }

  const activeNum = numbers.find((n) => n.id === selectedNumId) || numbers[0];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {numbers.length > 1 && (
        <div className="panel" style={{ marginTop: 0, padding: '12px 16px' }}>
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <strong>Select WhatsApp Number</strong>
            <div className="row-gap">
              {numbers.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className={`chip ${n.id === activeNum?.id ? 'on' : ''}`}
                  onClick={() => setSelectedNumId(n.id)}
                >
                  {n.label} ({n.display_phone || n.phone_number_id})
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <Templates
        apiPrefix={`/super/tenants/${tenantId}/templates`}
        numberId={activeNum?.id}
        number={activeNum}
        isAdmin={true}
        embedded={true}
      />
    </div>
  );
}

/* ==================== 3. PER-CLIENT MESSAGE PRICING ==================== */
function PricingSection({ tenantId, tenant, globalRates, metaRates, onSaved, onError }) {
  const g = globalRates || {};
  const m = metaRates || {};
  const [f, setF] = useState({
    rate_marketing: tenant?.rate_marketing ?? '',
    rate_marketing_image: tenant?.rate_marketing_image ?? '',
    rate_marketing_video: tenant?.rate_marketing_video ?? '',
    rate_marketing_document: tenant?.rate_marketing_document ?? '',
    rate_utility: tenant?.rate_utility ?? '',
    rate_authentication: tenant?.rate_authentication ?? '',
    rate_service: tenant?.rate_service ?? '',
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!tenant) return;
    setF({
      rate_marketing: tenant.rate_marketing ?? '',
      rate_marketing_image: tenant.rate_marketing_image ?? '',
      rate_marketing_video: tenant.rate_marketing_video ?? '',
      rate_marketing_document: tenant.rate_marketing_document ?? '',
      rate_utility: tenant.rate_utility ?? '',
      rate_authentication: tenant.rate_authentication ?? '',
      rate_service: tenant.rate_service ?? '',
    });
  }, [tenant]);

  const set = (k) => (e) => setF((cur) => ({ ...cur, [k]: e.target.value }));

  function resetAll() {
    setF({
      rate_marketing: '', rate_marketing_image: '', rate_marketing_video: '', rate_marketing_document: '',
      rate_utility: '', rate_authentication: '', rate_service: '',
    });
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/super/tenants/${tenantId}`, { method: 'PATCH', body: f });
      onSaved('Client message rates saved successfully!');
    } catch (e2) { onError(e2.message); }
    setBusy(false);
  }

  return (
    <form className="panel" style={{ marginTop: 0 }} onSubmit={save}>
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>Client Message Pricing (Custom Overrides)</h3>
          <p className="muted" style={{ margin: '3px 0 0' }}>
            Set custom per-message rates for this client, or leave blank to automatically apply your Global Default rates.
          </p>
        </div>
        <button type="button" className="btn-link" onClick={resetAll}>Reset all to Global Defaults</button>
      </div>

      <div className="table-wrap mt">
        <table className="rate-edit-table">
          <thead>
            <tr>
              <th>Message Type</th>
              <th>WhatsApp Cost</th>
              <th>Global Default</th>
              <th>Client Rate (₹)</th>
              <th>Profit / Msg</th>
            </tr>
          </thead>
          <tbody>
            {RATE_ROWS.map((row) => {
              const metaVal = Number(m[row.key] ?? 0);
              const defVal = Number(g[row.key] ?? tenant?.[row.effCol] ?? 0);
              const customStr = f[row.tenantCol];
              const effectiveClient = customStr !== '' && customStr !== null && customStr !== undefined ? Number(customStr) : defVal;
              const margin = Number((effectiveClient - metaVal).toFixed(2));
              return (
                <tr key={row.key}>
                  <td><strong>{row.label}</strong></td>
                  <td className="muted">{fmtInr(metaVal)}</td>
                  <td className="muted">{fmtInr(defVal)}</td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={customStr}
                      onChange={set(row.tenantCol)}
                      placeholder={`Default (${defVal.toFixed(2)})`}
                      style={{ width: 136, padding: '7px 10px' }}
                    />
                  </td>
                  <td>
                    <span className={`pill ${margin > 0 ? 'ok' : margin < 0 ? 'bad' : 'warn'}`}>
                      {margin >= 0 ? '+' : ''}{fmtInr(margin)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="row-end">
        <button className="btn primary" disabled={busy}>{busy ? 'Saving Rates…' : 'Save Client Message Rates'}</button>
      </div>
    </form>
  );
}

/* ==================== 4. WALLET, RECHARGE & PASSBOOK HISTORY ==================== */
function WalletSection({ tenantId, tenantName, gstPercent, walletData, txFilter, setTxFilter, onReload, onNotice }) {
  const [mode, setMode] = useState('recharge');
  const [amount, setAmount] = useState(1000);
  const [applyGst, setApplyGst] = useState(true);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const baseAmt = Math.max(0, Number(amount) || 0);
  const gstAmt = mode === 'recharge' && applyGst ? Number(((baseAmt * Number(gstPercent || 0)) / 100).toFixed(2)) : 0;
  const totalCollect = Number((baseAmt + gstAmt).toFixed(2));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api(`/super/tenants/${tenantId}/wallet`, {
        method: 'POST',
        body: { mode, amount: baseAmt, apply_gst: applyGst, notes },
      });
      setNotes('');
      onReload();
      onNotice(
        true,
        mode === 'recharge'
          ? `Credited ${fmtInr(r.base_amount)} to "${tenantName}" (Collected incl. GST: ${fmtInr(r.total_amount)}).`
          : `Wallet updated. New balance: ${fmtInr(r.wallet_balance)}.`
      );
    } catch (e2) { onNotice(false, e2.message); }
    setBusy(false);
  }

  return (
    <>
      {walletData && (
        <div className="kpi-grid three" style={{ marginBottom: 16 }}>
          <div className="kpi-card">
            <div>
              <span className="kpi-label">Available Balance</span>
              <strong className="kpi-val ok-txt">{fmtInr(walletData.wallet_balance)}</strong>
            </div>
            <span className="kpi-badge-ic"><Icon name="wallet" size={19} /></span>
          </div>
          <div className="kpi-card">
            <div>
              <span className="kpi-label">Net Spend (Month)</span>
              <strong className="kpi-val">{fmtInr(walletData.month_stats.spent)}</strong>
              <small className="kpi-sub">Refunded: {fmtInr(walletData.month_stats.refunded)}</small>
            </div>
            <span className="kpi-badge-ic"><Icon name="broadcast" size={19} /></span>
          </div>
          <div className="kpi-card">
            <div>
              <span className="kpi-label">Recharged (Month)</span>
              <strong className="kpi-val">{fmtInr(walletData.month_stats.recharged)}</strong>
              <small className="kpi-sub">{walletData.invoices.length} total invoices</small>
            </div>
            <span className="kpi-badge-ic"><Icon name="spark" size={19} /></span>
          </div>
        </div>
      )}

      <form className="panel" style={{ marginTop: 0 }} onSubmit={submit}>
        <h3>Manual Recharge / Wallet Adjustment</h3>
        <div className="seg-toggle mt">
          <button type="button" className={mode === 'recharge' ? 'on' : ''} onClick={() => setMode('recharge')}>Recharge (+ GST Invoice)</button>
          <button type="button" className={mode === 'adjust_add' ? 'on' : ''} onClick={() => setMode('adjust_add')}>Bonus / Credit</button>
          <button type="button" className={mode === 'adjust_deduct' ? 'on' : ''} onClick={() => setMode('adjust_deduct')}>Deduct</button>
        </div>

        <div className="form-grid mt">
          <label>{mode === 'recharge' ? 'Wallet Credit Amount (₹)' : 'Amount (₹)'} *
            <input type="number" step="0.01" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </label>
          <label>Payment Ref / Note
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="UPI UTR / Bank Ref / Reason" />
          </label>
        </div>

        {mode === 'recharge' && (
          <>
            <label className="check mt">
              <input type="checkbox" checked={applyGst} onChange={(e) => setApplyGst(e.target.checked)} />
              Apply {gstPercent}% GST on invoice (Collect {fmtInr(totalCollect)} → Credit {fmtInr(baseAmt)})
            </label>
            <div className="gst-box mt">
              <div><span>Wallet Credit</span><strong>{fmtInr(baseAmt)}</strong></div>
              <div><span>GST ({applyGst ? gstPercent : 0}%)</span><strong>{fmtInr(gstAmt)}</strong></div>
              <div className="gst-total"><span>Total Collected from Client</span><strong>{fmtInr(totalCollect)}</strong></div>
            </div>
          </>
        )}

        <div className="row-end">
          <button className="btn primary" disabled={busy}>
            {busy ? 'Processing…' : mode === 'recharge' ? `Add ${fmtInr(baseAmt)} to Wallet` : mode === 'adjust_add' ? `Credit ${fmtInr(baseAmt)}` : `Deduct ${fmtInr(baseAmt)}`}
          </button>
        </div>
      </form>

      <div className="table-wrap mt">
        <div className="card-head">
          <div>
            <h3>Wallet Recharge History (GST Invoices)</h3>
            <small className="muted">All confirmed Razorpay &amp; manual UPI/Bank recharges</small>
          </div>
        </div>
        <table>
          <thead><tr><th>Invoice</th><th>Method</th><th>Wallet Credit</th><th>GST</th><th>Total Paid</th><th>Date / Ref</th></tr></thead>
          <tbody>
            {(walletData?.invoices || []).map((inv) => {
              const isOb = inv.purpose === 'onboarding';
              const setupAmt = isOb ? Math.max(0, Number(inv.total_amount || 0) - Number(inv.base_amount || 0)) : 0;
              return (
              <tr key={inv.id}>
                <td>
                  <strong>#INV-{String(inv.id).padStart(4, '0')}</strong>
                  {isOb && <small className="muted block">Onboarding Recharge</small>}
                </td>
                <td><span className={`pill ${inv.method === 'razorpay' ? 'ok' : 'warn'}`}>{inv.method === 'razorpay' ? 'Razorpay' : 'Manual'}</span></td>
                <td>
                  <strong className="ok-txt">{fmtInr(inv.base_amount)}</strong>
                  {isOb && <small className="muted block">Added to wallet</small>}
                </td>
                <td className="muted">
                  {isOb ? `Setup: ${fmtInr(setupAmt)}` : `${fmtInr(inv.gst_amount)} (${inv.gst_percent}%)`}
                </td>
                <td><strong>{fmtInr(inv.total_amount)}</strong></td>
                <td className="muted">{fmtDate(inv.paid_at || inv.created_at)}<small className="block">{inv.razorpay_payment_id || inv.notes || ''}</small></td>
              </tr>
              );
            })}
            {!(walletData?.invoices?.length) && <tr><td colSpan="6" className="empty">No wallet recharges yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="table-wrap mt">
        <div className="card-head">
          <div>
            <h3>Wallet Passbook (Credits, Debits &amp; Auto-Refunds)</h3>
          </div>
          <select value={txFilter} onChange={(e) => setTxFilter(e.target.value)} aria-label="Filter transactions">
            <option value="">All Entries</option>
            <option value="credit">Recharges</option>
            <option value="debit">Message Debits</option>
            <option value="refund">Auto-Refunds</option>
            <option value="adjust">Adjustments</option>
          </select>
        </div>
        <table>
          <thead><tr><th>Type</th><th>Category</th><th>Details</th><th>Amount</th><th>Balance</th><th>Time</th></tr></thead>
          <tbody>
            {(walletData?.transactions || []).map((tx) => {
              const plus = tx.type !== 'debit';
              return (
                <tr key={tx.id}>
                  <td><span className={`pill ${tx.type === 'refund' ? 'ok' : plus ? 'ok' : 'warn'}`}>{tx.type}</span></td>
                  <td><span className="tagchip">{tx.category || '—'}</span></td>
                  <td className="muted">{tx.note || '—'}</td>
                  <td><strong className={plus ? 'ok-txt' : 'bad-text'}>{plus ? '+' : '-'}{fmtInr(tx.amount)}</strong></td>
                  <td>{fmtInr(tx.balance_after)}</td>
                  <td className="muted">{fmtDate(tx.created_at)}</td>
                </tr>
              );
            })}
            {!(walletData?.transactions?.length) && <tr><td colSpan="6" className="empty">No passbook entries yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ==================== 5. CAMPAIGNS & SEND HISTORY ==================== */
function CampaignsSection({ campData, onRefresh }) {
  const [view, setView] = useState('broadcasts');
  const { broadcasts = [], messages = [] } = campData || {};

  return (
    <div className="table-wrap" style={{ marginTop: 0 }}>
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3>Campaigns &amp; Send History</h3>
          <small className="muted">Track client broadcast campaigns and recent outbound message billing &amp; profit</small>
        </div>
        <div className="row-gap">
          <div className="seg-toggle">
            <button type="button" className={view === 'broadcasts' ? 'on' : ''} onClick={() => setView('broadcasts')}>
              Broadcasts ({broadcasts.length})
            </button>
            <button type="button" className={view === 'messages' ? 'on' : ''} onClick={() => setView('messages')}>
              Sent Messages ({messages.length})
            </button>
          </div>
          <button type="button" className="btn small" onClick={onRefresh}><Icon name="refresh" size={14} /></button>
        </div>
      </div>

      {view === 'broadcasts' ? (
        <table>
          <thead>
            <tr><th>Campaign</th><th>Template &amp; Number</th><th>Rate</th><th>Delivered / Read</th><th>Failed</th><th>Status</th><th>Created</th></tr>
          </thead>
          <tbody>
            {broadcasts.map((b) => (
              <tr key={b.id}>
                <td><strong>{b.name}</strong><small className="muted block">{b.total} recipients</small></td>
                <td><strong>{b.template_name}</strong><small className="muted block">{b.number_label || '—'} · {b.category || 'MARKETING'}</small></td>
                <td><strong>{fmtInr(b.unit_cost)}</strong><small className="muted block">Meta: {fmtInr(b.unit_meta_cost)}</small></td>
                <td><strong className="ok-txt">{b.delivered}</strong> / {b.read_count} read<small className="muted block">{b.sent} sent</small></td>
                <td><span className={b.failed > 0 ? 'bad-text' : 'muted'}>{b.failed}</span></td>
                <td><span className={`pill ${b.status === 'done' ? 'ok' : b.status === 'running' ? 'warn' : 'bad'}`}>{b.status}</span></td>
                <td className="muted">{fmtDate(b.created_at)}</td>
              </tr>
            ))}
            {!broadcasts.length && <tr><td colSpan="7" className="empty">No broadcast campaigns sent by this client yet.</td></tr>}
          </tbody>
        </table>
      ) : (
        <table>
          <thead>
            <tr><th>Recipient</th><th>Message &amp; Type</th><th>Client Charge</th><th>Meta Cost</th><th>Profit</th><th>Status</th><th>Time</th></tr>
          </thead>
          <tbody>
            {messages.map((m) => (
              <tr key={m.id}>
                <td><strong>+{m.phone}</strong><small className="muted block">{m.contact_name || m.number_label || ''}</small></td>
                <td style={{ maxWidth: 260 }}>
                  <span className="tagchip">{m.category || 'SERVICE'}</span>
                  <small className="muted block" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {m.body || `[${m.type}]`}
                  </small>
                </td>
                <td><strong>{fmtInr(m.cost_charged)}</strong>{m.cost_refunded ? <small className="ok-txt block">Refunded</small> : null}</td>
                <td className="muted">{fmtInr(m.meta_cost)}</td>
                <td><strong className={m.profit > 0 ? 'ok-txt' : 'muted'}>{fmtInr(m.profit)}</strong></td>
                <td>
                  <span className={`pill ${m.status === 'failed' ? 'bad' : m.status === 'read' || m.status === 'delivered' ? 'ok' : 'warn'}`}>
                    {m.status}
                  </span>
                </td>
                <td className="muted">{fmtDate(m.created_at)}</td>
              </tr>
            ))}
            {!messages.length && <tr><td colSpan="7" className="empty">No outbound messages sent yet.</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ==================== 6. ACCOUNT SETTINGS & PASSWORD RESET ==================== */
function AccountSecuritySection({ tenantId, tenant, profile, users, onSaved, onError, onToggleSuspend, onDeleteTenant }) {
  const [f, setF] = useState({
    name: tenant?.name || profile?.workspace_name || '',
    status: tenant?.status || profile?.status || 'active',
    expires_at: toDateInput(tenant?.expires_at),
    max_numbers: tenant?.max_numbers ?? '',
    max_agents: tenant?.max_agents ?? '',
    max_contacts: tenant?.max_contacts ?? '',
    notes: tenant?.notes || '',
  });
  const [busy, setBusy] = useState(false);

  const [selectedUserId, setSelectedUserId] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  useEffect(() => {
    if (users.length && !selectedUserId) setSelectedUserId(String(users[0].id));
  }, [users, selectedUserId]);

  const set = (k) => (e) => setF((cur) => ({ ...cur, [k]: e.target.value }));

  async function saveAccount(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/super/tenants/${tenantId}`, { method: 'PATCH', body: f });
      onSaved('Workspace account settings updated.');
    } catch (e2) { onError(e2.message); }
    setBusy(false);
  }

  async function resetPassword(e) {
    e.preventDefault();
    setPwBusy(true);
    try {
      const r = await api(`/super/tenants/${tenantId}/reset-password`, {
        method: 'POST',
        body: { user_id: selectedUserId ? Number(selectedUserId) : undefined, password: newPassword },
      });
      setNewPassword('');
      onSaved(`Password reset successfully for ${r.email}!`);
    } catch (e2) { onError(e2.message); }
    setPwBusy(false);
  }

  return (
    <>
      <form className="panel" style={{ marginTop: 0 }} onSubmit={saveAccount}>
        <h3>Workspace Settings &amp; Limits</h3>
        <div className="form-grid mt">
          <label>Workspace Name *<input value={f.name} onChange={set('name')} required /></label>
          <label>Workspace Status
            <select value={f.status} onChange={set('status')}>
              <option value="active">Active</option>
              <option value="inactive">Inactive (Unpaid)</option>
              <option value="trial">Trial</option>
              <option value="suspended">Suspended</option>
            </select>
          </label>
          <label>Access Expiry Date (optional)<input type="date" value={f.expires_at} onChange={set('expires_at')} /></label>
          <label>Max WhatsApp Numbers<input type="number" min={1} value={f.max_numbers} onChange={set('max_numbers')} placeholder="Default (5)" /></label>
          <label>Max Team Agents<input type="number" min={1} value={f.max_agents} onChange={set('max_agents')} placeholder="Default (10)" /></label>
          <label>Max Contacts<input type="number" min={100} value={f.max_contacts} onChange={set('max_contacts')} placeholder="Default (50000)" /></label>
          <label className="wide">Internal Admin Notes<input value={f.notes} onChange={set('notes')} placeholder="Internal billing/support notes" /></label>
        </div>
        <div className="row-end">
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save Workspace Settings'}</button>
        </div>
      </form>

      <form className="panel" onSubmit={resetPassword}>
        <h3>Reset Client Password</h3>
        <p className="muted">Instantly set a new login password for the client&apos;s primary admin or any team member.</p>
        <div className="form-grid mt">
          <label>Select User Account
            <select value={selectedUserId} onChange={(e) => setSelectedUserId(e.target.value)}>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.email}) — {u.role}</option>
              ))}
              {!users.length && <option value="">Primary Admin</option>}
            </select>
          </label>
          <label>New Password (6+ chars) *
            <input type="text" minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Enter new password" required />
          </label>
        </div>
        <div className="row-end">
          <button className="btn primary" disabled={pwBusy || newPassword.length < 6}>
            <Icon name="key" size={14} /> {pwBusy ? 'Updating…' : 'Reset Password'}
          </button>
        </div>
      </form>

      <div className="panel">
        <h3>Workspace Actions</h3>
        <p className="muted">Suspend locks out all users and pauses running broadcasts immediately.</p>
        <div className="row-gap mt">
          {onToggleSuspend && (
            <button type="button" className="btn" onClick={onToggleSuspend}>
              {profile.status === 'suspended' ? 'Activate Workspace' : 'Suspend Workspace'}
            </button>
          )}
          {tenantId !== 1 && onDeleteTenant && (
            <button type="button" className="btn danger" onClick={onDeleteTenant}>
              <Icon name="trash" size={14} /> Delete Workspace Permanently
            </button>
          )}
        </div>
      </div>
    </>
  );
}
