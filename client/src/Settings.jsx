import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

const fmtInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isPdf = (u) => /\.pdf(\?|$)/i.test(String(u || ''));

export default function Settings({ me, isAdmin, onUsersChanged, onTenantUpdated, onOpenWallet }) {
  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>Settings &amp; Company Profile</h2>
          <p className="muted">Manage your company profile &amp; KYC documents, theme color, quick replies, contact tags, and team permissions.</p>
        </div>
      </div>
      <CompanyProfilePanel me={me} isAdmin={isAdmin} onTenantUpdated={onTenantUpdated} onOpenWallet={onOpenWallet} />
      {isAdmin && <ThemeAccentPanel tenant={me.tenant} onTenantUpdated={onTenantUpdated} />}
      <QuickReplies />
      <Tags />
      {isAdmin ? <Team me={me} onChanged={onUsersChanged} /> : <p className="muted mt">Only workspace admins can manage team members.</p>}
    </div>
  );
}

function DocUploadBox({ title, subtitle, url, accept, busy, disabled, onUpload, onRemove }) {
  const ref = useRef(null);
  return (
    <div className="kyc-doc-card">
      <div className="kyc-doc-head">
        <div>
          <strong>{title}</strong>
          <small className="muted block">{subtitle}</small>
        </div>
        <span className={`pill ${url ? 'ok' : 'warn'}`}>{url ? 'Uploaded' : 'Pending'}</span>
      </div>

      <div className="kyc-doc-preview">
        {url ? (
          isPdf(url) ? (
            <a href={url} target="_blank" rel="noreferrer" className="kyc-pdf-link">
              <Icon name="file" size={26} />
              <span>View Uploaded PDF</span>
            </a>
          ) : (
            <a href={url} target="_blank" rel="noreferrer" className="kyc-img-link" title="Click to view full size">
              <img src={url} alt={title} />
            </a>
          )
        ) : (
          <div className="kyc-empty-ph">
            <Icon name="upload" size={22} />
            <span>No file uploaded</span>
          </div>
        )}
      </div>

      {!disabled && (
        <div className="row-gap" style={{ marginTop: 'auto' }}>
          <input ref={ref} type="file" accept={accept} hidden onChange={onUpload} />
          <button type="button" className="btn small" disabled={busy} onClick={() => ref.current?.click()}>
            <Icon name="upload" size={13} /> {url ? 'Replace' : 'Upload File'}
          </button>
          {url && (
            <>
              <a href={url} target="_blank" rel="noreferrer" className="btn small">View</a>
              <button type="button" className="btn small danger" disabled={busy} onClick={onRemove}>Remove</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function CompanyProfilePanel({ me, isAdmin, onTenantUpdated, onOpenWallet }) {
  const [usageData, setUsageData] = useState(null);
  const [f, setF] = useState({
    contact_full_name: '',
    contact_mobile: '',
    contact_email: '',
    business_name: '',
    gstin: '',
    pan_number: '',
    business_address: '',
    website: '',
    gst_doc_url: '',
    pan_doc_url: '',
    logo_url: '',
  });
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [docBusy, setDocBusy] = useState('');
  const [msg, setMsg] = useState(null);

  const load = useCallback(() => {
    api('/auth/usage').then(setUsageData).catch(() => {});
    api('/billing/profile').then((p) => {
      setF({
        contact_full_name: p.contact_full_name || '',
        contact_mobile: p.contact_mobile || '',
        contact_email: p.contact_email || '',
        business_name: p.business_name || '',
        gstin: p.gstin || '',
        pan_number: p.pan_number || '',
        business_address: p.business_address || '',
        website: p.website || '',
        gst_doc_url: p.gst_doc_url || '',
        pan_doc_url: p.pan_doc_url || '',
        logo_url: p.logo_url || '',
      });
      setLoaded(true);
    }).catch(() => setLoaded(true));
  }, []);

  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setF((cur) => ({ ...cur, [k]: e.target.value }));

  async function saveProfile(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api('/billing/profile', {
        method: 'PATCH',
        body: {
          contact_full_name: f.contact_full_name,
          contact_mobile: f.contact_mobile,
          contact_email: f.contact_email,
          business_name: f.business_name,
          gstin: f.gstin,
          pan_number: f.pan_number,
          business_address: f.business_address,
          website: f.website,
        },
      });
      if (r.tenant && onTenantUpdated && me.tenant) {
        onTenantUpdated({ ...me.tenant, ...r.tenant, rates: me.tenant.rates });
      }
      setMsg({ ok: true, text: 'Company profile saved successfully!' });
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setBusy(false);
  }

  async function uploadDoc(kind, e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDocBusy(kind); setMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api(`/billing/profile/doc/${kind}`, { method: 'POST', body: fd });
      setF((cur) => ({
        ...cur,
        gst_doc_url: r.profile?.gst_doc_url || '',
        pan_doc_url: r.profile?.pan_doc_url || '',
        logo_url: r.profile?.logo_url || '',
      }));
      if (r.tenant && onTenantUpdated && me.tenant) {
        onTenantUpdated({ ...me.tenant, ...r.tenant, rates: me.tenant.rates });
      }
      setMsg({ ok: true, text: `${kind === 'logo' ? 'Company Logo' : kind === 'gst' ? 'GST Certificate' : 'PAN Card'} uploaded successfully!` });
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setDocBusy('');
  }

  async function removeDoc(kind) {
    setDocBusy(kind); setMsg(null);
    try {
      const r = await api(`/billing/profile/doc/${kind}`, { method: 'DELETE' });
      setF((cur) => ({
        ...cur,
        gst_doc_url: r.profile?.gst_doc_url || '',
        pan_doc_url: r.profile?.pan_doc_url || '',
        logo_url: r.profile?.logo_url || '',
      }));
      if (r.tenant && onTenantUpdated && me.tenant) {
        onTenantUpdated({ ...me.tenant, ...r.tenant, rates: me.tenant.rates });
      }
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setDocBusy('');
  }

  const tenant = usageData?.tenant || me.tenant;
  const usage = usageData?.usage;
  if (!tenant) return null;
  const lim = tenant.limits || {};
  const bal = Number(me.tenant?.wallet_balance ?? tenant.wallet_balance ?? 0);
  const kycReady = !!(f.contact_full_name && f.contact_mobile && f.business_name && (f.gst_doc_url || f.pan_doc_url));
  const rows = usage ? [
    ['WhatsApp Numbers', usage.numbers, lim.max_numbers],
    ['Team Members', usage.agents, lim.max_agents],
    ['Contacts', usage.contacts, lim.max_contacts],
  ] : [];

  return (
    <div className="panel">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3>Company Profile &amp; KYC Documents</h3>
          <p className="muted" style={{ margin: 0 }}>
            Workspace: <strong>{tenant.name}</strong> · Prepaid Wallet: <strong className={bal < 100 ? 'bad-text' : 'ok-txt'}>{fmtInr(bal)}</strong>
          </p>
        </div>
        <div className="row-gap">
          <span className={`pill ${kycReady ? 'ok' : 'warn'}`}>{kycReady ? 'Profile Complete' : 'KYC Pending'}</span>
          {onOpenWallet && (
            <button type="button" className="btn small primary" onClick={onOpenWallet}>
              <Icon name="wallet" size={14} /> Recharge Wallet
            </button>
          )}
        </div>
      </div>

      {msg && <div className={msg.ok ? 'notice ok mt' : 'notice bad mt'}>{msg.text}</div>}

      {loaded && (
        <form onSubmit={saveProfile} className="mt">
          <div className="form-grid">
            <label>
              Full Name *
              <input value={f.contact_full_name} onChange={set('contact_full_name')} placeholder="Rahul Sharma" disabled={!isAdmin} />
            </label>
            <label>
              Mobile Number *
              <input type="tel" value={f.contact_mobile} onChange={set('contact_mobile')} placeholder="+91 9876543210" disabled={!isAdmin} />
            </label>
            <label>
              Email Address *
              <input type="email" value={f.contact_email} onChange={set('contact_email')} placeholder="owner@company.com" disabled={!isAdmin} />
            </label>
            <label>
              Business Name *
              <input value={f.business_name} onChange={set('business_name')} placeholder="Acme Retail Pvt Ltd" disabled={!isAdmin} />
            </label>
            <label>
              GST Number
              <input
                value={f.gstin}
                onChange={(e) => setF((cur) => ({ ...cur, gstin: e.target.value.toUpperCase() }))}
                placeholder="22AAAAA0000A1Z5"
                maxLength={30}
                disabled={!isAdmin}
              />
            </label>
            <label>
              PAN Number
              <input
                value={f.pan_number}
                onChange={(e) => setF((cur) => ({ ...cur, pan_number: e.target.value.toUpperCase() }))}
                placeholder="ABCDE1234F"
                maxLength={20}
                disabled={!isAdmin}
              />
            </label>
            <label className="wide">
              Business Address
              <textarea
                rows={2}
                value={f.business_address}
                onChange={set('business_address')}
                placeholder="Shop / Office No, Street, City, State, PIN Code"
                disabled={!isAdmin}
              />
            </label>
            <label className="wide">
              Website (optional)
              <input
                type="url"
                value={f.website}
                onChange={set('website')}
                placeholder="https://yourcompany.com"
                disabled={!isAdmin}
              />
            </label>
          </div>

          {isAdmin && (
            <div className="row-end">
              <button className="btn primary" disabled={busy}>{busy ? 'Saving Profile…' : 'Save Company Profile'}</button>
            </div>
          )}

          <div className="kyc-docs-grid mt">
            <DocUploadBox
              title="GST Certificate Photo / PDF"
              subtitle="JPG, PNG, WEBP, or PDF (max 5 MB)"
              url={f.gst_doc_url}
              accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
              busy={docBusy === 'gst'}
              disabled={!isAdmin}
              onUpload={(e) => uploadDoc('gst', e)}
              onRemove={() => removeDoc('gst')}
            />
            <DocUploadBox
              title="PAN Card Photo / PDF"
              subtitle="JPG, PNG, WEBP, or PDF (max 5 MB)"
              url={f.pan_doc_url}
              accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
              busy={docBusy === 'pan'}
              disabled={!isAdmin}
              onUpload={(e) => uploadDoc('pan', e)}
              onRemove={() => removeDoc('pan')}
            />
            <DocUploadBox
              title="Company Logo"
              subtitle="PNG, JPG, WEBP, or SVG (max 2 MB)"
              url={f.logo_url}
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              busy={docBusy === 'logo'}
              disabled={!isAdmin}
              onUpload={(e) => uploadDoc('logo', e)}
              onRemove={() => removeDoc('logo')}
            />
          </div>
        </form>
      )}

      {rows.length > 0 && (
        <div className="usage-grid mt">
          {rows.map(([label, used, max]) => {
            const p = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
            return (
              <div className="usage-item" key={label}>
                <div className="row-between">
                  <span>{label}</span>
                  <strong>{Number(used).toLocaleString('en-IN')} / {Number(max).toLocaleString('en-IN')}</strong>
                </div>
                <div className="bar"><i style={{ width: `${p}%` }} /></div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const SWATCHES = ['#6246e5', '#2563eb', '#0f9d6e', '#db2777', '#ea580c', '#0891b2'];

function ThemeAccentPanel({ tenant, onTenantUpdated }) {
  const b = tenant?.branding || {};
  const [brandColor, setBrandColor] = useState(b.brand_color || '#6246e5');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api('/billing/branding', { method: 'PATCH', body: { brand_color: brandColor } });
      if (r.tenant && onTenantUpdated) onTenantUpdated({ ...tenant, ...r.tenant, rates: tenant?.rates });
      setMsg({ ok: true, text: 'Accent color updated!' });
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
    setBusy(false);
  }

  return (
    <form className="panel" onSubmit={save}>
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3>Theme Accent Color</h3>
          <p className="muted" style={{ margin: 0 }}>Customize button &amp; highlight color across your workspace.</p>
        </div>
        <div className="row-gap">
          <input type="color" value={brandColor} onChange={(e) => setBrandColor(e.target.value)} style={{ width: 42, height: 36, padding: 3 }} />
          {SWATCHES.map((c) => (
            <button key={c} type="button" className={`swatch ${brandColor === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setBrandColor(c)} aria-label={c} />
          ))}
          <button className="btn primary small" disabled={busy}>{busy ? 'Saving…' : 'Save Color'}</button>
        </div>
      </div>
      {msg && <div className={msg.ok ? 'notice ok mt' : 'notice bad mt'}>{msg.text}</div>}
    </form>
  );
}

function QuickReplies() {
  const [list, setList] = useState([]);
  const [f, setF] = useState({ shortcut: '', body: '' });
  const [err, setErr] = useState('');
  const load = () => api('/quick-replies').then(setList);
  useEffect(() => { load(); }, []);

  async function add(e) {
    e.preventDefault(); setErr('');
    try { await api('/quick-replies', { method: 'POST', body: f }); setF({ shortcut: '', body: '' }); load(); }
    catch (e2) { setErr(e2.message); }
  }

  return (
    <div className="panel">
      <h3>Quick Replies</h3>
      <p className="muted">Type <code>/</code> followed by a shortcut inside any chat to insert the full message instantly.</p>
      <form className="qr-form" onSubmit={add}>
        <input placeholder="Shortcut (e.g. hello)" value={f.shortcut} onChange={(e) => setF({ ...f, shortcut: e.target.value })} required />
        <input placeholder="Full reply message" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required />
        <button className="btn primary">Add</button>
      </form>
      {err && <div className="error">{err}</div>}
      {list.map((x) => (
        <div className="list-row" key={x.id}>
          <strong>/{x.shortcut}</strong><span>{x.body}</span>
          <button className="act-btn del" onClick={() => api(`/quick-replies/${x.id}`, { method: 'DELETE' }).then(load)} title="Delete quick reply" aria-label="Delete quick reply"><Icon name="trash" size={15} /></button>
        </div>
      ))}
      {!list.length && <div className="empty">No quick replies added yet.</div>}
    </div>
  );
}

function Tags() {
  const [tags, setTags] = useState([]);
  const load = () => api('/contacts/tags').then(setTags);
  useEffect(() => { load(); }, []);
  return (
    <div className="panel">
      <h3>Tags</h3>
      <p className="muted">Tags are created when editing contacts or importing CSVs. Removing a tag will not delete any contacts.</p>
      <div className="tag-pick">
        {tags.map((t) => (
          <span className="tagchip big" key={t.id}>{t.name} ({t.count})
            <button onClick={() => window.confirm(`Remove tag "${t.name}"?`) && api(`/contacts/tags/${t.id}`, { method: 'DELETE' }).then(load)} aria-label="Remove tag"><Icon name="close" size={13} /></button>
          </span>
        ))}
        {!tags.length && <span className="muted">No tags created yet.</span>}
      </div>
    </div>
  );
}

function Team({ me, onChanged }) {
  const [users, setUsers] = useState([]);
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'agent' });
  const [err, setErr] = useState('');
  const load = () => api('/users').then((u) => { setUsers(u); onChanged(); });
  useEffect(() => { load(); }, []); // eslint-disable-line

  async function add(e) {
    e.preventDefault(); setErr('');
    try { await api('/users', { method: 'POST', body: f }); setF({ name: '', email: '', password: '', role: 'agent' }); load(); }
    catch (e2) { setErr(e2.message); }
  }
  async function pw(u) {
    const p = window.prompt(`Enter new password for ${u.name} (6+ characters):`);
    if (!p) return;
    try { await api(`/users/${u.id}`, { method: 'PATCH', body: { password: p } }); window.alert('Password updated successfully.'); } catch (e) { window.alert(e.message); }
  }
  async function role(u) {
    try { await api(`/users/${u.id}`, { method: 'PATCH', body: { role: u.role === 'admin' ? 'agent' : 'admin' } }); load(); } catch (e) { window.alert(e.message); }
  }
  async function del(u) {
    if (!window.confirm(`Remove "${u.name}" from the team?`)) return;
    try { await api(`/users/${u.id}`, { method: 'DELETE' }); load(); } catch (e) { window.alert(e.message); }
  }

  return (
    <div className="panel">
      <h3>Team Members</h3>
      <p className="muted">Admins can manage WhatsApp numbers, templates, and team access. Agents can manage inbox, contacts, and broadcasts.</p>
      <form className="form-grid" onSubmit={add}>
        <label>Full Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Jane Smith" required /></label>
        <label>Email Address<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="jane@company.com" required /></label>
        <label>Password<input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={6} autoComplete="new-password" /></label>
        <label>Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="agent">Agent</option><option value="admin">Admin</option></select></label>
        <div className="wide row-end"><button className="btn primary">Add Member</button></div>
      </form>
      {err && <div className="error">{err}</div>}
      {users.map((u) => (
        <div className="list-row" key={u.id}>
          <strong>{u.name}{u.id === me.id ? ' (You)' : ''}</strong><span>{u.email}</span>
          <span className={`pill ${u.role === 'admin' ? 'ok' : 'warn'}`}>{u.role === 'admin' ? 'Admin' : 'Agent'}</span>
          <div className="row-gap">
            <button className="btn small" onClick={() => pw(u)}>Change Password</button>
            {u.id !== me.id && <button className="btn small" onClick={() => role(u)}>{u.role === 'admin' ? 'Make Agent' : 'Make Admin'}</button>}
            {u.id !== me.id && <button className="act-btn del" onClick={() => del(u)} title="Remove member" aria-label="Remove member"><Icon name="trash" size={15} /></button>}
          </div>
        </div>
      ))}
    </div>
  );
}
