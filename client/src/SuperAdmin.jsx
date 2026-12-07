import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon, RingGauge } from './ui.jsx';
import CompanyProfilePage from './CompanyProfilePage.jsx';
import SystemWhatsappTab from './SystemWhatsappTab.jsx';
import SetupChargesTab from './SetupChargesTab.jsx';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No Expiry');
const toDateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const addDaysIso = (days) => {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  return dt.toISOString().slice(0, 10);
};
const fmtInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);

const RATE_ROWS = [
  { key: 'MARKETING_TEXT', label: 'Marketing — Only Text', sub: 'Text-only promotional template', clientKey: 'default_rate_marketing', metaKey: 'meta_rate_marketing', tenantCol: 'rate_marketing', effCol: 'eff_rate_marketing' },
  { key: 'MARKETING_IMAGE', label: 'Marketing — With Image', sub: 'Promotional template with image header', clientKey: 'default_rate_marketing_image', metaKey: 'meta_rate_marketing_image', tenantCol: 'rate_marketing_image', effCol: 'eff_rate_marketing_image' },
  { key: 'MARKETING_VIDEO', label: 'Marketing — With Video', sub: 'Promotional template with video header', clientKey: 'default_rate_marketing_video', metaKey: 'meta_rate_marketing_video', tenantCol: 'rate_marketing_video', effCol: 'eff_rate_marketing_video' },
  { key: 'MARKETING_DOCUMENT', label: 'Marketing — With PDF / Doc', sub: 'Promotional template with PDF/document', clientKey: 'default_rate_marketing_document', metaKey: 'meta_rate_marketing_document', tenantCol: 'rate_marketing_document', effCol: 'eff_rate_marketing_document' },
  { key: 'UTILITY', label: 'Utility Templates', sub: 'Order updates, alerts, reminders', clientKey: 'default_rate_utility', metaKey: 'meta_rate_utility', tenantCol: 'rate_utility', effCol: 'eff_rate_utility' },
  { key: 'AUTHENTICATION', label: 'Authentication (OTP)', sub: 'One-time verification codes', clientKey: 'default_rate_authentication', metaKey: 'meta_rate_authentication', tenantCol: 'rate_authentication', effCol: 'eff_rate_authentication' },
  { key: 'SERVICE', label: 'Service (24h Window)', sub: 'Free-form replies inside 24h window', clientKey: 'default_rate_service', metaKey: 'meta_rate_service', tenantCol: 'rate_service', effCol: 'eff_rate_service' },
];

const NAV = [
  ['overview', 'Platform Overview', 'dashboard'],
  ['clients', 'Clients & Wallets', 'contacts'],
  ['leads', 'Onboarding Requests', 'bell'],
  ['syswa', 'System WhatsApp', 'chat'],
  ['setup-charges', 'Setup Charges', 'layers'],
  ['billing', 'Billing & GST Ledger', 'wallet'],
  ['settings', 'Payment, Rates & GST', 'settings'],
];

const SUPER_TABS = new Set(['overview', 'clients', 'leads', 'syswa', 'setup-charges', 'billing', 'settings']);
const HUB_SECTIONS = new Set(['profile', 'numbers', 'templates', 'rates', 'wallet', 'campaigns', 'security']);

function readSuperRouteFromHash() {
  const parts = String(window.location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'super') {
    if (parts[1] === 'clients' && Number(parts[2]) > 0) {
      const sec = HUB_SECTIONS.has(parts[3]) ? parts[3] : 'profile';
      return { tab: 'profile', tenantId: Number(parts[2]), section: sec };
    }
    if (SUPER_TABS.has(parts[1])) {
      return { tab: parts[1], tenantId: null, section: 'profile' };
    }
  }
  return { tab: 'overview', tenantId: null, section: 'profile' };
}

export default function SuperAdmin({ user, onLogout, onImpersonate }) {
  const initRoute = readSuperRouteFromHash();
  const [tab, setTab] = useState(initRoute.tab);
  const [menuOpen, setMenuOpen] = useState(false);
  const [overview, setOverview] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [billing, setBilling] = useState(null);
  const [leadsData, setLeadsData] = useState({ counts: { total: 0, new: 0, contacted: 0, onboarded: 0, in_progress: 0, otp_sent: 0, otp_verified: 0, business_filled: 0, payment_pending: 0, completed: 0 }, leads: [] });
  const [leadFilter, setLeadFilter] = useState('');
  const [leadStepFilter, setLeadStepFilter] = useState('');
  const [sysSettings, setSysSettings] = useState(null);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [notice, setNotice] = useState(null);
  const [showOnboard, setShowOnboard] = useState(false);
  const [onboardPreset, setOnboardPreset] = useState(null);
  const [walletTenant, setWalletTenant] = useState(null);
  const [editTenant, setEditTenant] = useState(null);
  const [profileTenantId, setProfileTenantId] = useState(initRoute.tenantId);
  const [profileSection, setProfileSection] = useState(initRoute.section);

  useEffect(() => {
    const onHash = () => {
      const r = readSuperRouteFromHash();
      setTab(r.tab);
      setProfileTenantId(r.tenantId);
      setProfileSection(r.section);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const loadOverview = useCallback(() => api('/super/overview').then(setOverview).catch(() => {}), []);
  const loadBilling = useCallback(() => api('/super/payments').then(setBilling).catch(() => {}), []);
  const loadSettings = useCallback(() => api('/super/settings').then(setSysSettings).catch(() => {}), []);
  const loadLeads = useCallback(() => {
    const p = new URLSearchParams();
    if (leadFilter) p.set('status', leadFilter);
    if (leadStepFilter) p.set('step', leadStepFilter);
    const qs = p.toString() ? `?${p.toString()}` : '';
    return api(`/super/leads${qs}`).then(setLeadsData).catch(() => {});
  }, [leadFilter, leadStepFilter]);
  const loadTenants = useCallback(() => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (statusFilter) p.set('status', statusFilter);
    return api(`/super/tenants?${p}`).then(setTenants).catch(() => {});
  }, [q, statusFilter]);

  const reloadAll = useCallback(() => {
    loadOverview();
    loadTenants();
    loadBilling();
    loadSettings();
    loadLeads();
  }, [loadOverview, loadTenants, loadBilling, loadSettings, loadLeads]);

  useEffect(() => { loadOverview(); loadBilling(); loadSettings(); }, [loadOverview, loadBilling, loadSettings]);
  useEffect(() => { loadLeads(); }, [loadLeads]);
  useEffect(() => { const t = setTimeout(loadTenants, 180); return () => clearTimeout(t); }, [loadTenants]);

  async function impersonate(t) {
    try {
      const r = await api(`/super/tenants/${t.id}/impersonate`, { method: 'POST' });
      onImpersonate(r.token, r.tenant_name);
    } catch (e) { setNotice({ ok: false, text: e.message }); }
  }

  async function toggleSuspend(t) {
    const next = t.status === 'suspended' ? 'active' : 'suspended';
    if (next === 'suspended' && !window.confirm(`Suspend "${t.name}"? Their users will be locked out and running broadcasts paused.`)) return;
    try {
      await api(`/super/tenants/${t.id}`, { method: 'PATCH', body: { status: next } });
      setNotice({ ok: true, text: `${t.name} is now ${next}.` });
      reloadAll();
    } catch (e) { setNotice({ ok: false, text: e.message }); }
  }

  async function resetPw(t) {
    const p = window.prompt(`Enter new admin password for "${t.name}" (6+ characters):`);
    if (!p) return;
    try {
      const r = await api(`/super/tenants/${t.id}/reset-password`, { method: 'POST', body: { password: p } });
      setNotice({ ok: true, text: `Password updated for ${r.email}.` });
    } catch (e) { setNotice({ ok: false, text: e.message }); }
  }

  async function deleteTenant(t) {
    if (!window.confirm(`PERMANENTLY delete "${t.name}" and ALL their numbers, contacts, chats, and broadcasts?`)) return;
    try {
      await api(`/super/tenants/${t.id}`, { method: 'DELETE' });
      setNotice({ ok: true, text: `Workspace "${t.name}" deleted.` });
      reloadAll();
    } catch (e) { setNotice({ ok: false, text: e.message }); }
  }

  const go = (k) => {
    setTab(k);
    setProfileTenantId(null);
    setMenuOpen(false);
    const nextHash = `#/super/${k}`;
    if (window.location.hash !== nextHash) window.location.hash = nextHash;
  };

  const openClientHub = (id, sec = 'profile') => {
    setProfileTenantId(id);
    setProfileSection(sec);
    setTab('profile');
    setMenuOpen(false);
    const nextHash = `#/super/clients/${id}/${sec}`;
    if (window.location.hash !== nextHash) window.location.hash = nextHash;
  };

  return (
    <div className="shell">
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}

      <aside className={`sidebar ${menuOpen ? 'open' : ''}`} aria-label="Super Admin navigation">
        <div className="sidebar-brand-wrap">
          <div className="sidebar-brand" style={{ cursor: 'default' }}>
            <div className="brand-orb"><span>FS</span></div>
            <div className="brand-meta">
              <strong>{sysSettings?.company_name || 'FSR WhatsApp Sender'}</strong>
              <small>Super Admin Console</small>
            </div>
            <span className="sidebar-close" role="button" tabIndex={0} onClick={() => setMenuOpen(false)} aria-label="Close menu">
              <Icon name="close" size={18} />
            </span>
          </div>
        </div>

        <div className="sidebar-scroll">
          <div className="nav-section">
            <div className="nav-label">Platform</div>
            {NAV.map(([key, label, icon]) => (
              <button key={key} className={`nav-item ${tab === key ? 'on' : ''}`} onClick={() => go(key)}>
                <span className="nav-ic"><Icon name={icon} size={18} /></span>
                <span className="nav-txt">{label}</span>
                {key === 'clients' && overview && <span className="nav-pill soft">{overview.tenants.total}</span>}
                {key === 'leads' && leadsData.counts.new > 0 && <span className="nav-pill hot">{leadsData.counts.new}</span>}
              </button>
            ))}
          </div>
        </div>

        <div className="sidebar-foot">
          <div className="status-card">
            <div className="status-top">
              <div className="status-orbs">
                <span className="mini-orb a" />
                <span className="mini-orb b" />
                <span className="mini-orb c" />
              </div>
              <strong>{overview?.tenants?.active ?? 0} active clients</strong>
            </div>
            <div className="status-sub">
              <span className="live-dot ok" />
              <span>Multi-tenant SaaS active</span>
            </div>
          </div>

          <div className="user-card">
            <Avatar name={user.name} size={34} />
            <div className="user-meta">
              <strong>{user.name}</strong>
              <small>Super Admin</small>
            </div>
            <button className="logout-btn" onClick={onLogout} title="Sign out" aria-label="Sign out">
              <Icon name="out" size={17} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="mobile-bar">
          <button className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Icon name="menu" size={20} /></button>
          <strong className="mobile-title">Super Admin · {NAV.find(([k]) => k === tab)?.[1]}</strong>
        </div>

        <div key={tab} className="page-stage">
          <div className="page wide-page">
            {notice && (
              <div className={notice.ok ? 'notice ok' : 'notice bad'} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <span style={{ whiteSpace: 'pre-wrap' }}>{notice.text}</span>
                <button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss"><Icon name="close" size={15} /></button>
              </div>
            )}

            {tab === 'overview' && (
              <OverviewTab
                overview={overview}
                onOnboard={() => { setTab('clients'); setShowOnboard(true); }}
                onGoClients={() => setTab('clients')}
                onImpersonate={(id) => {
                  const found = tenants.find((x) => x.id === id);
                  if (found) impersonate(found);
                  else api(`/super/tenants/${id}/impersonate`, { method: 'POST' }).then((r) => onImpersonate(r.token, r.tenant_name));
                }}
              />
            )}

            {tab === 'clients' && (
              <>
                <div className="page-head">
                  <div>
                    <h2>Client Workspaces</h2>
                    <p className="muted">Onboard new clients, manage wallet balances &amp; per-message rates, or open any client workspace for instant support.</p>
                  </div>
                  <button className="btn primary" onClick={() => setShowOnboard(true)}>
                    <Icon name="plus" size={15} /> Onboard New Client
                  </button>
                </div>

                {overview && (
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <div>
                        <span className="kpi-label">Active Clients</span>
                        <strong className="kpi-val">{overview.tenants.active}</strong>
                        <small className="kpi-sub ok-txt">{overview.tenants.trial} on trial</small>
                      </div>
                      <RingGauge percent={pct(overview.tenants.active, overview.tenants.total)} />
                    </div>
                    <div className="kpi-card">
                      <div>
                        <span className="kpi-label">Expiring in 7 Days</span>
                        <strong className="kpi-val">{overview.tenants.expiring_soon}</strong>
                        <small className="kpi-sub">{overview.tenants.expired} already expired</small>
                      </div>
                      <span className="kpi-badge-ic warn"><Icon name="bell" size={19} /></span>
                    </div>
                    <div className="kpi-card">
                      <div>
                        <span className="kpi-label">Suspended</span>
                        <strong className="kpi-val">{overview.tenants.suspended}</strong>
                        <small className="kpi-sub">Blocked from login & sends</small>
                      </div>
                      <span className="kpi-badge-ic"><Icon name="shield" size={19} /></span>
                    </div>
                    <div className="kpi-card">
                      <div>
                        <span className="kpi-label">Total Wallet Held</span>
                        <strong className="kpi-val">{fmtInr(overview.wallet_held)}</strong>
                        <small className="kpi-sub">Recharged (mo): {fmtInr(overview.month_recharges)}</small>
                      </div>
                      <span className="kpi-badge-ic"><Icon name="wallet" size={19} /></span>
                    </div>
                  </div>
                )}

                <div className="toolbar">
                  <div className="search grow">
                    <Icon name="search" size={16} />
                    <input placeholder="Search company name, slug, or owner email…" value={q} onChange={(e) => setQ(e.target.value)} />
                  </div>
                  <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
                    <option value="">All Statuses</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive (Unpaid)</option>
                    <option value="trial">Trial</option>
                    <option value="expired">Expired</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Client Workspace</th>
                        <th>Wallet Balance</th>
                        <th>Rates (M / U / A)</th>
                        <th>Status & Expiry</th>
                        <th>Resources</th>
                        <th className="acts">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tenants.map((t) => {
                        const stBadge = t.status === 'suspended'
                          ? ['bad', 'Suspended']
                          : t.status === 'inactive'
                            ? ['warn', 'Inactive (Unpaid)']
                            : t.is_expired
                              ? ['bad', 'Expired']
                              : t.status === 'trial'
                                ? ['warn', 'Trial']
                                : ['ok', 'Active'];
                        return (
                          <tr key={t.id}>
                            <td>
                              <div
                                className="cell-name"
                                style={{ cursor: 'pointer' }}
                                onClick={() => openClientHub(t.id)}
                                title="Open Client Management Hub"
                              >
                                <Avatar name={t.name} size={34} />
                                <span>
                                  <strong>{t.name}</strong>
                                  <small>{t.owner_email || 'No owner'}</small>
                                </span>
                              </div>
                            </td>
                            <td>
                              <strong className={t.wallet_balance < 100 ? 'bad-text' : 'ok-txt'}>{fmtInr(t.wallet_balance)}</strong>
                              <small>{t.messages_month.toLocaleString('en-IN')} msgs/mo</small>
                            </td>
                            <td>
                              <div className="row-gap" style={{ gap: 5 }}>
                                <span className="tagchip">Txt ₹{t.eff_rate_marketing.toFixed(2)}</span>
                                <span className="tagchip">Img ₹{t.eff_rate_marketing_image.toFixed(2)}</span>
                              </div>
                              <small>
                                Vid ₹{t.eff_rate_marketing_video.toFixed(2)} · PDF ₹{t.eff_rate_marketing_document.toFixed(2)} · U ₹{t.eff_rate_utility.toFixed(2)}
                                {' · '}<strong>{t.has_custom_rates ? 'Custom' : 'Default'}</strong>
                              </small>
                            </td>
                            <td>
                              <span className={`pill ${stBadge[0]}`}>{stBadge[1]}</span>
                              <small>{fmtDate(t.expires_at)}</small>
                            </td>
                            <td>
                              <small>{t.numbers_used}/{t.eff_max_numbers} nums · {t.agents_used}/{t.eff_max_agents} team</small>
                              <small>{t.contacts_used.toLocaleString('en-IN')} contacts</small>
                            </td>
                            <td className="acts">
                              <div className="acts-group">
                                <button
                                  className="btn small primary"
                                  onClick={() => openClientHub(t.id)}
                                  title="Manage Profile, Numbers, Rates, Wallet, Campaigns & Password"
                                >
                                  <Icon name="settings" size={13} /> Manage Client
                                </button>
                                <button className="btn small" onClick={() => impersonate(t)} title="Open this client's workspace">
                                  <Icon name="external" size={13} /> Panel
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {!tenants.length && <tr><td colSpan="6" className="empty">No client workspaces match your filter.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {tab === 'profile' && profileTenantId && (
              <CompanyProfilePage
                tenantId={profileTenantId}
                tenant={tenants.find((x) => x.id === profileTenantId) || null}
                sysSettings={sysSettings}
                initialSection={profileSection}
                onSectionChange={(sec) => {
                  setProfileSection(sec);
                  const nextHash = `#/super/clients/${profileTenantId}/${sec}`;
                  if (window.location.hash !== nextHash) window.location.hash = nextHash;
                }}
                onBack={() => go('clients')}
                onImpersonate={() => {
                  const found = tenants.find((x) => x.id === profileTenantId);
                  if (found) impersonate(found);
                }}
                onToggleSuspend={() => {
                  const found = tenants.find((x) => x.id === profileTenantId);
                  if (found) toggleSuspend(found);
                }}
                onDeleteTenant={async () => {
                  const found = tenants.find((x) => x.id === profileTenantId);
                  if (!found) return;
                  await deleteTenant(found);
                  go('clients');
                }}
                onUpdated={reloadAll}
              />
            )}

            {tab === 'leads' && (
              <LeadsTab
                leadsData={leadsData}
                leadFilter={leadFilter}
                setLeadFilter={setLeadFilter}
                leadStepFilter={leadStepFilter}
                setLeadStepFilter={setLeadStepFilter}
                onRefresh={loadLeads}
                onOpenClient={(tid) => openClientHub(tid, 'profile')}
                onUpdateStatus={async (id, status) => {
                  try {
                    await api(`/super/leads/${id}`, { method: 'PATCH', body: { status } });
                    loadLeads();
                  } catch (e) { setNotice({ ok: false, text: e.message }); }
                }}
                onDelete={async (lead) => {
                  if (!window.confirm(`Delete onboarding record "${lead.business_name || lead.mobile}"?`)) return;
                  try {
                    await api(`/super/leads/${lead.id}`, { method: 'DELETE' });
                    loadLeads();
                  } catch (e) { setNotice({ ok: false, text: e.message }); }
                }}
                onOnboardLead={(lead) => {
                  setOnboardPreset({
                    lead_id: lead.id,
                    company_name: lead.business_name || '',
                    owner_name: lead.full_name || '',
                    owner_email: lead.email || '',
                    notes: `Mobile: ${lead.mobile}${lead.mobile_verified ? ' (Verified)' : ''}${lead.gstin ? ` · GST: ${lead.gstin}` : ''}${lead.pan_number ? ` · PAN: ${lead.pan_number}` : ''}${lead.industry ? ` · ${lead.industry}` : ''}${lead.monthly_volume ? ` · ${lead.monthly_volume}` : ''}`,
                  });
                  setShowOnboard(true);
                }}
              />
            )}

            {tab === 'syswa' && <SystemWhatsappTab onNotice={setNotice} />}

            {tab === 'setup-charges' && (
              <SetupChargesTab
                onOpenClient={(tid) => openClientHub(tid, 'wallet')}
                onGoSettings={() => go('settings')}
              />
            )}

            {tab === 'billing' && (
              <>
                <div className="page-head">
                  <div>
                    <h2>Billing & GST Ledger</h2>
                    <p className="muted">Track all Razorpay and manual UPI/Bank wallet recharges with GST tax breakdown.</p>
                  </div>
                  <div className="row-gap">
                    <button className="btn" onClick={() => setTab('settings')}>
                      <Icon name="settings" size={15} /> Razorpay &amp; GST Settings
                    </button>
                    <button className="btn primary" onClick={() => setTab('clients')}>
                      <Icon name="wallet" size={15} /> Manage Client Wallets
                    </button>
                  </div>
                </div>

                {billing && (
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <div>
                        <span className="kpi-label">Gross Collected (Incl. GST)</span>
                        <strong className="kpi-val">{fmtInr(billing.totals.total_revenue)}</strong>
                        <small className="kpi-sub ok-txt">{billing.totals.count} paid invoices</small>
                      </div>
                      <span className="kpi-badge-ic"><Icon name="layers" size={20} /></span>
                    </div>
                    <div className="kpi-card">
                      <div>
                        <span className="kpi-label">Total GST Collected</span>
                        <strong className="kpi-val">{fmtInr(billing.totals.total_gst)}</strong>
                        <small className="kpi-sub">Base: {fmtInr(billing.totals.total_base)}</small>
                      </div>
                      <span className="kpi-badge-ic"><Icon name="file" size={20} /></span>
                    </div>
                    <div className="kpi-card">
                      <div>
                        <span className="kpi-label">Client Wallets Held</span>
                        <strong className="kpi-val">{fmtInr(billing.totals.wallet_held)}</strong>
                        <small className="kpi-sub">Combined unused balances</small>
                      </div>
                      <span className="kpi-badge-ic"><Icon name="wallet" size={20} /></span>
                    </div>
                    <div className="kpi-card">
                      <div>
                        <span className="kpi-label">Net Profit (This Month)</span>
                        <strong className="kpi-val ok-txt">{fmtInr(billing.totals.month_profit)}</strong>
                        <small className="kpi-sub">Billed {fmtInr(billing.totals.month_billed)} − Meta {fmtInr(billing.totals.month_meta_cost)}</small>
                      </div>
                      <span className="kpi-badge-ic"><Icon name="spark" size={20} /></span>
                    </div>
                  </div>
                )}

                {billing && (
                  <div className="spotlight-bar" style={{ marginBottom: 18 }}>
                    <div className="spotlight-left">
                      <span className="spotlight-orb"><Icon name="spark" size={16} /></span>
                      <div>
                        <div className="spotlight-eyebrow">ALL-TIME MESSAGE MARGIN SUMMARY (FAILED MSGS EXCLUDED)</div>
                        <div className="spotlight-text">
                          Client Billed: <strong>{fmtInr(billing.totals.total_billed)}</strong> · WhatsApp / Meta Cost: <strong>{fmtInr(billing.totals.total_meta_cost)}</strong> · Net Profit: <strong>{fmtInr(billing.totals.total_profit)}</strong>
                        </div>
                      </div>
                    </div>
                    <button type="button" className="spotlight-cta" onClick={() => setTab('settings')}>
                      Edit Rates <Icon name="chevronRight" size={14} />
                    </button>
                  </div>
                )}

                <div className="table-wrap">
                  <div className="card-head">
                    <div>
                      <h3>GST Payment & Recharge Ledger</h3>
                      <small className="muted">All confirmed wallet recharges and plan payments</small>
                    </div>
                  </div>
                  <table>
                    <thead>
                      <tr><th>Invoice</th><th>Client</th><th>Type</th><th>Method</th><th>Base Credit</th><th>GST</th><th>Total Paid</th><th>Ref / Date</th></tr>
                    </thead>
                    <tbody>
                      {(billing?.payments || []).map((p) => (
                        <tr key={p.id}>
                          <td><strong>#INV-{String(p.id).padStart(4, '0')}</strong></td>
                          <td><strong>{p.tenant_name || `Workspace #${p.tenant_id}`}</strong></td>
                          <td><span className="tagchip">{p.purpose === 'wallet' ? 'Wallet Recharge' : (p.plan_name || 'Plan')}</span></td>
                          <td><span className={`pill ${p.method === 'razorpay' ? 'ok' : 'warn'}`}>{p.method === 'razorpay' ? 'Razorpay' : 'Manual'}</span></td>
                          <td><strong>{fmtInr(p.base_amount)}</strong></td>
                          <td className="muted">{fmtInr(p.gst_amount)} ({p.gst_percent}%)</td>
                          <td><strong>{fmtInr(p.total_amount)}</strong></td>
                          <td className="muted">{fmtDate(p.paid_at || p.created_at)}<small>{p.razorpay_payment_id || p.notes || ''}</small></td>
                        </tr>
                      ))}
                      {!(billing?.payments?.length) && <tr><td colSpan="8" className="empty">No payments recorded yet.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {tab === 'settings' && (
              <>
                <div className="page-head">
                  <div>
                    <h2>Payment Gateway (Razorpay) & GST Settings</h2>
                    <p className="muted">Configure your Razorpay API keys for instant client wallet recharges, GST tax rate, company GSTIN, and default message charges.</p>
                  </div>
                </div>

                {sysSettings ? (
                  <>
                    <RazorpayGatewaySettings
                      settings={sysSettings}
                      onSaved={(next) => {
                        setSysSettings(next);
                        setNotice({ ok: true, text: 'Razorpay payment gateway settings saved and active immediately.' });
                        reloadAll();
                      }}
                    />
                    <OnboardingChargeSettings
                      settings={sysSettings}
                      onSaved={(next) => {
                        setSysSettings(next);
                        setNotice({ ok: true, text: 'Onboarding charge & wallet credit split updated!' });
                        reloadAll();
                      }}
                    />
                    <RechargePacksSettings
                      settings={sysSettings}
                      onSaved={(next) => {
                        setSysSettings(next);
                        setNotice({ ok: true, text: 'Allowed wallet recharge packs updated for all clients.' });
                        reloadAll();
                      }}
                    />
                    <PlatformGstSettings
                      settings={sysSettings}
                      onSaved={(next) => {
                        setSysSettings(next);
                        setNotice({ ok: true, text: 'GST & default rate card settings saved.' });
                        reloadAll();
                      }}
                    />
                  </>
                ) : (
                  <div className="empty panel">Loading payment & GST settings…</div>
                )}
              </>
            )}
          </div>
        </div>
      </main>

      {showOnboard && (
        <OnboardModal
          preset={onboardPreset}
          onClose={() => { setShowOnboard(false); setOnboardPreset(null); }}
          onCreated={async (info) => {
            if (onboardPreset?.lead_id) {
              await api(`/super/leads/${onboardPreset.lead_id}`, { method: 'PATCH', body: { status: 'onboarded' } }).catch(() => {});
            }
            setShowOnboard(false);
            setOnboardPreset(null);
            setNotice({
              ok: true,
              text: `Client "${info.company_name}" onboarded! Login URL: ${location.origin}/#/login · Email: ${info.owner_email} · Password: ${info.owner_password}`,
            });
            reloadAll();
          }}
        />
      )}

      {walletTenant && (
        <TenantWalletModal
          tenant={walletTenant}
          gstPercent={sysSettings?.gst_percent ?? 18}
          onClose={() => setWalletTenant(null)}
          onUpdated={(msg) => { setNotice({ ok: true, text: msg }); reloadAll(); }}
        />
      )}

      {editTenant && (
        <EditTenantModal
          tenant={editTenant}
          globalRates={sysSettings?.rates}
          metaRates={sysSettings?.meta_rates}
          onClose={() => setEditTenant(null)}
          onSaved={() => {
            setEditTenant(null);
            setNotice({ ok: true, text: 'Workspace updated successfully.' });
            reloadAll();
          }}
        />
      )}
    </div>
  );
}

function OverviewTab({ overview, onOnboard, onGoClients, onImpersonate }) {
  if (!overview) return <div className="empty panel">Loading platform metrics…</div>;
  const { tenants, wallet_held, month_recharges, profit, infra, messages, trend, top_tenants } = overview;

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Platform Overview</h2>
          <p className="muted">{tenants.total} client workspaces · {infra.numbers} WhatsApp numbers · {infra.contacts.toLocaleString('en-IN')} total contacts</p>
        </div>
        <button className="btn primary" onClick={onOnboard}><Icon name="plus" size={15} /> Onboard New Client</button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Active Clients</span>
            <strong className="kpi-val">{tenants.active}</strong>
            <small className="kpi-sub ok-txt">{tenants.trial} trial · {tenants.suspended} suspended</small>
          </div>
          <RingGauge percent={pct(tenants.active, tenants.total)} />
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Net Profit (This Month)</span>
            <strong className="kpi-val ok-txt">{fmtInr(profit?.month_profit)}</strong>
            <small className="kpi-sub">Billed {fmtInr(profit?.month_billed)} − Meta {fmtInr(profit?.month_meta_cost)}</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="spark" size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Client Wallets Held</span>
            <strong className="kpi-val">{fmtInr(wallet_held)}</strong>
            <small className="kpi-sub">Recharged (mo): {fmtInr(month_recharges)}</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="wallet" size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Messages This Month</span>
            <strong className="kpi-val">{messages.month.toLocaleString('en-IN')}</strong>
            <small className="kpi-sub">{messages.today} today · {infra.numbers} WA nums</small>
          </div>
          <div className="kpi-bars" aria-hidden="true">
            {trend.slice(-5).map((d, i) => {
              const maxT = Math.max(1, ...trend.map((x) => x.total));
              return <i key={i} style={{ height: `${Math.max(20, Math.round((d.total / maxT) * 100))}%` }} />;
            })}
          </div>
        </div>
      </div>

      <div className="spotlight-bar">
        <div className="spotlight-left">
          <span className="spotlight-orb"><Icon name="shield" size={16} /></span>
          <div>
            <div className="spotlight-eyebrow">PREPAID WALLET SAAS ENGINE · ACTIVE</div>
            <div className="spotlight-text">
              All client wallets, category rates, failed-delivery auto-refunds, and broadcast queues are strictly isolated per workspace.
            </div>
          </div>
        </div>
        <button type="button" className="spotlight-cta" onClick={onGoClients}>
          Manage Clients <Icon name="chevronRight" size={14} />
        </button>
      </div>

      <div className="table-wrap">
        <div className="card-head">
          <div>
            <h3>Top Active Workspaces (This Month)</h3>
            <small className="muted">Highest messaging volume across your SaaS platform</small>
          </div>
          <button className="btn small" onClick={onGoClients}>All Clients <Icon name="chevronRight" size={14} /></button>
        </div>
        <table>
          <thead>
            <tr><th>Workspace</th><th>Wallet Balance</th><th>Status</th><th>Numbers</th><th>Msgs (Month)</th><th className="acts">Action</th></tr>
          </thead>
          <tbody>
            {top_tenants.map((t) => (
              <tr key={t.id}>
                <td><div className="cell-name"><Avatar name={t.name} size={32} /><strong>{t.name}</strong></div></td>
                <td><strong className={t.wallet_balance < 100 ? 'bad-text' : 'ok-txt'}>{fmtInr(t.wallet_balance)}</strong></td>
                <td><span className={`pill ${t.status === 'active' ? 'ok' : t.status === 'trial' ? 'warn' : 'bad'}`}>{t.status}</span></td>
                <td>{t.numbers}</td>
                <td><strong>{t.month_msgs.toLocaleString('en-IN')}</strong></td>
                <td className="acts">
                  <button className="act-msg" onClick={() => onImpersonate(t.id)}><Icon name="external" size={13} /> Open Panel</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function OnboardModal({ preset, onClose, onCreated }) {
  const [f, setF] = useState({
    company_name: preset?.company_name || '',
    owner_name: preset?.owner_name || '',
    owner_email: preset?.owner_email || '',
    owner_password: '',
    status: 'active',
    expires_at: '',
    max_numbers: 2,
    max_agents: 5,
    notes: preset?.notes || '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await api('/super/tenants', { method: 'POST', body: f });
      onCreated(f);
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  }

  return (
    <div className="modal-back" onMouseDown={onClose}>
      <form className="modal wide" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>Onboard New Client Workspace</h3>
        <p className="muted">Creates an isolated prepaid-wallet workspace using your Global Message Rates (custom rates can be set anytime in Edit).</p>
        <div className="form-grid">
          <label>Company / Workspace Name *<input value={f.company_name} onChange={set('company_name')} placeholder="Acme Retail Pvt Ltd" autoFocus required /></label>
          <label>Status
            <select value={f.status} onChange={set('status')}>
              <option value="active">Active</option>
              <option value="trial">Trial</option>
            </select>
          </label>
          <label>Owner Full Name *<input value={f.owner_name} onChange={set('owner_name')} placeholder="Rahul Sharma" required /></label>
          <label>Owner Login Email *<input type="email" value={f.owner_email} onChange={set('owner_email')} placeholder="rahul@acme.com" required /></label>
          <label>Initial Password (6+ chars) *<input type="text" value={f.owner_password} onChange={set('owner_password')} placeholder="Welcome@123" minLength={6} required /></label>
          <label>Max WhatsApp Numbers<input type="number" min={1} value={f.max_numbers} onChange={set('max_numbers')} /></label>
          <label className="wide">Access Validity Date (optional — leave empty for lifetime pay-as-you-go)
            <input type="date" value={f.expires_at} onChange={set('expires_at')} />
            <div className="row-gap" style={{ marginTop: 4 }}>
              <button type="button" className="btn small" onClick={() => setF({ ...f, expires_at: '' })}>No Expiry (Pay-as-you-go)</button>
              <button type="button" className="btn small" onClick={() => setF({ ...f, status: 'active', expires_at: addDaysIso(365) })}>+1 Year</button>
            </div>
          </label>
          <label className="wide">Internal Notes (optional)<input value={f.notes} onChange={set('notes')} placeholder="Billing contact, business category, etc." /></label>
        </div>
        {err && <div className="error">{err}</div>}
        <div className="row-end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create Client Workspace'}</button>
        </div>
      </form>
    </div>
  );
}

function EditTenantModal({ tenant, globalRates, metaRates, onClose, onSaved }) {
  const g = globalRates || {};
  const m = metaRates || {};
  const [f, setF] = useState({
    name: tenant.name || '',
    status: tenant.status || 'active',
    expires_at: toDateInput(tenant.expires_at),
    gstin: tenant.gstin || '',
    max_numbers: tenant.max_numbers ?? '',
    max_agents: tenant.max_agents ?? '',
    max_contacts: tenant.max_contacts ?? '',
    rate_marketing: tenant.rate_marketing ?? '',
    rate_marketing_image: tenant.rate_marketing_image ?? '',
    rate_marketing_video: tenant.rate_marketing_video ?? '',
    rate_marketing_document: tenant.rate_marketing_document ?? '',
    rate_utility: tenant.rate_utility ?? '',
    rate_authentication: tenant.rate_authentication ?? '',
    rate_service: tenant.rate_service ?? '',
    notes: tenant.notes || '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  function resetRatesToDefault() {
    setF((cur) => ({
      ...cur,
      rate_marketing: '',
      rate_marketing_image: '',
      rate_marketing_video: '',
      rate_marketing_document: '',
      rate_utility: '',
      rate_authentication: '',
      rate_service: '',
    }));
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await api(`/super/tenants/${tenant.id}`, { method: 'PATCH', body: f });
      onSaved();
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  }

  return (
    <div className="modal-back" onMouseDown={onClose}>
      <form className="modal wide" style={{ maxWidth: 740 }} onMouseDown={(e) => e.stopPropagation()} onSubmit={save}>
        <h3>Edit Workspace &amp; Custom Rates: {tenant.name}</h3>
        <div className="form-grid">
          <label>Workspace Name<input value={f.name} onChange={set('name')} required /></label>
          <label>Status
            <select value={f.status} onChange={set('status')}>
              <option value="active">Active</option>
              <option value="trial">Trial</option>
              <option value="suspended">Suspended</option>
            </select>
          </label>
          <label>Access Expiry (optional)
            <input type="date" value={f.expires_at} onChange={set('expires_at')} />
          </label>
          <label>Client GSTIN<input value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} placeholder="22AAAAA0000A1Z5" /></label>
          <label>Max WhatsApp Numbers<input type="number" min={1} value={f.max_numbers} onChange={set('max_numbers')} placeholder="Default (5)" /></label>
          <label>Max Team Agents<input type="number" min={1} value={f.max_agents} onChange={set('max_agents')} placeholder="Default (10)" /></label>
          <label className="wide">Notes<input value={f.notes} onChange={set('notes')} /></label>
        </div>

        <div className="row-between mt">
          <div>
            <strong>Per-Client Custom Message Rates</strong>
            <small className="muted block">Leave any field blank to automatically use Global Default rate.</small>
          </div>
          <button type="button" className="btn-link" onClick={resetRatesToDefault}>Reset all to Global Default</button>
        </div>

        <div className="table-wrap" style={{ marginTop: 6 }}>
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
                const defVal = Number(g[row.key] ?? tenant[row.effCol] ?? 0);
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
                        style={{ width: 132, padding: '6px 9px' }}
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

        {err && <div className="error">{err}</div>}
        <div className="row-end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save Changes'}</button>
        </div>
      </form>
    </div>
  );
}

const STEP_META = {
  otp_sent: { num: 1, pill: 'warn', label: 'Step 1 · OTP Sent', sub: 'Waiting for OTP verify' },
  otp_verified: { num: 2, pill: 'warn', label: 'Step 2 · Business Pending', sub: 'OTP verified · filling company' },
  business_filled: { num: 3, pill: 'warn', label: 'Step 3 · Account Pending', sub: 'Business saved · creating login' },
  payment_pending: { num: 4, pill: 'bad', label: 'Step 4 · Payment Pending', sub: 'Registered Inactive · unpaid' },
  completed: { num: 5, pill: 'ok', label: 'Completed & Active ✓', sub: 'Onboarding finished' },
};

function fmtTimeAgo(d) {
  if (!d) return '—';
  const sec = Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 1000));
  if (sec < 60) return 'Just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return fmtDate(d);
}

function LeadsTab({
  leadsData, leadFilter, setLeadFilter, leadStepFilter, setLeadStepFilter,
  onRefresh, onOpenClient, onUpdateStatus, onDelete, onOnboardLead,
}) {
  const { counts = {}, leads = [] } = leadsData || {};
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Onboarding Progress &amp; Requests</h2>
          <p className="muted">Track every user live across all 4 onboarding steps — see who is in-process, where they stopped, and who completed activation.</p>
        </div>
        <button type="button" className="btn" onClick={onRefresh}><Icon name="refresh" size={15} /> Refresh</button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">In Process / Pending</span>
            <strong className="kpi-val">{counts.in_progress || 0}</strong>
            <small className="kpi-sub">
              {(counts.otp_sent || 0) + (counts.otp_verified || 0)} OTP/Biz · {counts.business_filled || 0} Acct · {counts.payment_pending || 0} Pay
            </small>
          </div>
          <span className="kpi-badge-ic warn"><Icon name="bell" size={19} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Payment Pending (Step 4)</span>
            <strong className="kpi-val bad-text">{counts.payment_pending || 0}</strong>
            <small className="kpi-sub">Registered Inactive · hot follow-up</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="wallet" size={19} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Completed &amp; Active</span>
            <strong className="kpi-val ok-txt">{counts.completed || 0}</strong>
            <small className="kpi-sub ok-txt">Fully onboarded clients</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="check" size={19} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Total Started</span>
            <strong className="kpi-val">{counts.total || 0}</strong>
            <small className="kpi-sub">All onboarding attempts</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="contacts" size={19} /></span>
        </div>
      </div>

      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          {[
            ['', `All Steps (${counts.total || 0})`],
            ['in_progress', `In Process / Pending (${counts.in_progress || 0})`],
            ['otp_sent', `Step 1: OTP Sent (${counts.otp_sent || 0})`],
            ['otp_verified', `Step 2: Business Pending (${counts.otp_verified || 0})`],
            ['business_filled', `Step 3: Account Pending (${counts.business_filled || 0})`],
            ['payment_pending', `Step 4: Payment Pending (${counts.payment_pending || 0})`],
            ['completed', `Completed ✓ (${counts.completed || 0})`],
          ].map(([val, lbl]) => (
            <button
              key={val || 'all-steps'}
              type="button"
              className={`chip ${leadStepFilter === val ? 'on' : ''}`}
              onClick={() => setLeadStepFilter(val)}
            >
              {lbl}
            </button>
          ))}
        </div>
        <select
          value={leadFilter}
          onChange={(e) => setLeadFilter(e.target.value)}
          aria-label="Filter by CRM status"
          style={{ marginLeft: 'auto' }}
        >
          <option value="">All CRM Statuses</option>
          <option value="new">New</option>
          <option value="contacted">Contacted</option>
          <option value="onboarded">Onboarded</option>
          <option value="closed">Closed</option>
        </select>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Ref / Last Active</th>
              <th>Current Step / Progress</th>
              <th>Business &amp; Contact</th>
              <th>Phone &amp; Email</th>
              <th>Industry &amp; Notes</th>
              <th>CRM Status</th>
              <th className="acts">Actions</th>
            </tr>
          </thead>
          <tbody>
            {leads.map((l) => {
              const stepKey = l.current_step || (l.status === 'onboarded' ? 'completed' : 'otp_sent');
              const meta = STEP_META[stepKey] || STEP_META.otp_sent;
              const digits = String(l.mobile || '').replace(/\D+/g, '');
              return (
              <tr key={l.id}>
                <td>
                  <strong>#REQ-{String(l.id).padStart(4, '0')}</strong>
                  <small className="muted block">{fmtTimeAgo(l.updated_at || l.created_at)}</small>
                  <small className="muted block">{fmtDate(l.created_at)}</small>
                </td>
                <td style={{ minWidth: 190 }}>
                  <span className={`pill ${meta.pill}`}>{meta.label}</span>
                  <div className="row-gap" style={{ gap: 5, marginTop: 6 }} title={meta.sub}>
                    {[1, 2, 3, 4].map((dot) => {
                      const filled = meta.num > dot || meta.num === 5;
                      const current = meta.num === dot;
                      return (
                        <span
                          key={dot}
                          style={{
                            width: 24,
                            height: 5,
                            borderRadius: 99,
                            background: filled ? 'var(--ok)' : current ? 'var(--accent)' : '#e5e2f5',
                            display: 'inline-block',
                          }}
                        />
                      );
                    })}
                  </div>
                  <small className="muted block" style={{ marginTop: 3 }}>{meta.sub}</small>
                </td>
                <td>
                  <strong>{l.business_name || <span className="muted">Not entered yet</span>}</strong>
                  {l.full_name && <small className="muted block">{l.full_name}{l.website ? ` · ${l.website}` : ''}</small>}
                  {(l.gstin || l.pan_number) && (
                    <small className="muted block">
                      {l.gstin ? `GST: ${l.gstin}` : ''}{l.gstin && l.pan_number ? ' · ' : ''}{l.pan_number ? `PAN: ${l.pan_number}` : ''}
                    </small>
                  )}
                  {l.business_address && <small className="muted block">{l.business_address}</small>}
                </td>
                <td>
                  <div className="row-gap" style={{ gap: 6 }}>
                    <strong>{l.mobile}</strong>
                    {!!l.mobile_verified && <span className="pill ok" style={{ fontSize: 10.5, padding: '2px 7px' }}>Verified ✓</span>}
                  </div>
                  <small className="muted block">{l.email || 'Email not entered yet'}</small>
                </td>
                <td style={{ maxWidth: 200 }}>
                  <span>{l.industry || '—'}</span>
                  {l.monthly_volume && <small className="muted block">{l.monthly_volume}</small>}
                  {l.message && <small className="muted block">{l.message}</small>}
                </td>
                <td>
                  <select
                    value={l.status}
                    onChange={(e) => onUpdateStatus(l.id, e.target.value)}
                    style={{ padding: '5px 8px', fontSize: 12.5 }}
                  >
                    <option value="new">New</option>
                    <option value="contacted">Contacted</option>
                    <option value="onboarded">Onboarded</option>
                    <option value="closed">Closed</option>
                  </select>
                </td>
                <td className="acts">
                  <div className="acts-group">
                    {digits.length >= 10 && (
                      <a
                        href={`https://wa.me/${digits}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn small"
                        title="Follow up on WhatsApp"
                      >
                        <Icon name="chat" size={13} /> WA
                      </a>
                    )}
                    {l.tenant_id ? (
                      <button type="button" className="btn small primary" onClick={() => onOpenClient && onOpenClient(l.tenant_id)}>
                        <Icon name="external" size={13} /> Client
                      </button>
                    ) : (
                      <button type="button" className="btn small primary" onClick={() => onOnboardLead(l)}>
                        <Icon name="plus" size={13} /> Onboard
                      </button>
                    )}
                    <button type="button" className="act-btn del" onClick={() => onDelete(l)} title="Delete record">
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </td>
              </tr>
              );
            })}
            {!leads.length && <tr><td colSpan="7" className="empty">No onboarding records match this filter.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function RazorpayGatewaySettings({ settings, onSaved }) {
  const rzp = settings.razorpay || {};
  const [enabled, setEnabled] = useState(rzp.toggle_on ?? true);
  const [keyId, setKeyId] = useState(rzp.key_id || '');
  const [keySecret, setKeySecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [copiedWh, setCopiedWh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);
  const webhookUrl = `${window.location.origin}/webhook/razorpay`;

  useEffect(() => {
    const r = settings.razorpay || {};
    setEnabled(r.toggle_on ?? true);
    setKeyId(r.key_id || '');
  }, [settings]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const body = {
        razorpay_enabled: enabled,
        razorpay_key_id: keyId.trim(),
      };
      if (keySecret.trim()) body.razorpay_key_secret = keySecret.trim();
      if (webhookSecret.trim()) body.razorpay_webhook_secret = webhookSecret.trim();
      const next = await api('/super/settings', { method: 'PATCH', body });
      setKeySecret('');
      setWebhookSecret('');
      onSaved(next);
      setStatusMsg({ ok: true, text: 'Razorpay settings saved! Clients can now recharge wallets online via Razorpay.' });
    } catch (err) {
      setStatusMsg({ ok: false, text: err.message });
    }
    setBusy(false);
  }

  async function testConnection() {
    setTesting(true);
    setStatusMsg(null);
    try {
      const r = await api('/super/settings/test-razorpay', {
        method: 'POST',
        body: {
          razorpay_key_id: keyId.trim() || undefined,
          razorpay_key_secret: keySecret.trim() || undefined,
        },
      });
      setStatusMsg({ ok: true, text: r.message });
    } catch (err) {
      setStatusMsg({ ok: false, text: err.message });
    }
    setTesting(false);
  }

  const modePill = !rzp.configured
    ? { cls: 'bad', label: 'Not Configured' }
    : !rzp.enabled
      ? { cls: 'warn', label: 'Disabled' }
      : rzp.mode === 'live'
        ? { cls: 'ok', label: 'LIVE Mode Active' }
        : { cls: 'warn', label: 'TEST Mode Active' };

  return (
    <form className="panel" style={{ marginBottom: 18 }} onSubmit={save}>
      <div className="row-between" style={{ alignItems: 'flex-start', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0 }}>Razorpay Payment Gateway</h3>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Clients pay <strong>Wallet Credit + GST</strong> directly to your Razorpay account; wallet balance credits automatically after signature verification.
          </p>
        </div>
        <span className={`pill ${modePill.cls}`}>{modePill.label}</span>
      </div>

      <label className="check mt">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Enable online Razorpay Checkout on all client Wallet &amp; Billing pages
      </label>

      <div className="form-grid mt">
        <label>
          Razorpay Key ID *
          <input
            value={keyId}
            onChange={(e) => setKeyId(e.target.value)}
            placeholder="rzp_live_xxxxxxxxxxxx or rzp_test_xxxxxxxxxxxx"
            autoComplete="off"
          />
          <small className="muted">Starts with <code>rzp_test_</code> for testing or <code>rzp_live_</code> for real payments.</small>
        </label>

        <label>
          Razorpay Key Secret {rzp.secret_set ? '(Saved)' : '*'}
          <div className="row-gap">
            <input
              type={showSecret ? 'text' : 'password'}
              value={keySecret}
              onChange={(e) => setKeySecret(e.target.value)}
              placeholder={rzp.secret_set ? `Saved: ${rzp.secret_masked} — leave blank to keep` : 'Enter Razorpay Key Secret'}
              autoComplete="new-password"
              style={{ flex: 1 }}
            />
            <button type="button" className="btn small" onClick={() => setShowSecret((v) => !v)}>
              {showSecret ? 'Hide' : 'Show'}
            </button>
          </div>
          <small className="muted">Stored securely on server; never exposed to client browsers.</small>
        </label>

        <label className="wide">
          Razorpay Background Webhook Secret {rzp.webhook_secret_set ? '(Saved · Active)' : '(Recommended — Auto-credits even if browser drops)'}
          <div className="row-gap">
            <input
              type={showSecret ? 'text' : 'password'}
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
              placeholder={rzp.webhook_secret_set ? `Saved: ${rzp.webhook_secret_masked} — leave blank to keep` : 'Paste Webhook Secret from Razorpay Dashboard → Webhooks'}
              autoComplete="new-password"
              style={{ flex: 1 }}
            />
          </div>
          <div className="row-between" style={{ marginTop: 6, flexWrap: 'wrap', gap: 8 }}>
            <small className="muted">
              Webhook URL: <code>{webhookUrl}</code> · Enable events: <strong>payment.captured</strong>, <strong>order.paid</strong>, <strong>payment.failed</strong>
            </small>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                navigator.clipboard?.writeText(webhookUrl);
                setCopiedWh(true);
                setTimeout(() => setCopiedWh(false), 1500);
              }}
            >
              <Icon name={copiedWh ? 'check' : 'copy'} size={13} /> {copiedWh ? 'Copied!' : 'Copy Webhook URL'}
            </button>
          </div>
        </label>
      </div>

      {statusMsg && <div className={statusMsg.ok ? 'notice ok mt' : 'notice bad mt'}>{statusMsg.text}</div>}

      <div className="row-between mt" style={{ flexWrap: 'wrap', gap: 10 }}>
        <small className="muted">
          Get keys from <strong>Razorpay Dashboard → Account &amp; Settings → API Keys</strong>. Changes apply immediately without server restart.
        </small>
        <div className="row-gap">
          <button type="button" className="btn" onClick={testConnection} disabled={testing || (!keyId.trim() && !rzp.configured)}>
            {testing ? 'Testing…' : 'Test Connection'}
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save Razorpay Settings'}
          </button>
        </div>
      </div>
    </form>
  );
}

function OnboardingChargeSettings({ settings, onSaved }) {
  const ob = settings.onboarding || { toggle_on: true, total_amount: 12000, setup_fee: 3500, wallet_credit: 8500 };
  const [enabled, setEnabled] = useState(ob.toggle_on ?? true);
  const [totalAmount, setTotalAmount] = useState(String(ob.total_amount ?? 12000));
  const [setupFee, setSetupFee] = useState(String(ob.setup_fee ?? 3500));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const cur = settings.onboarding || {};
    setEnabled(cur.toggle_on ?? true);
    setTotalAmount(String(cur.total_amount ?? 12000));
    setSetupFee(String(cur.setup_fee ?? 3500));
  }, [settings]);

  const numTotal = Math.max(0, Number(totalAmount) || 0);
  const numSetup = Math.max(0, Number(setupFee) || 0);
  const walletCredit = Math.max(0, numTotal - numSetup);
  const invalidSplit = numSetup > numTotal;

  async function save(e) {
    e.preventDefault();
    if (invalidSplit) {
      setErr('WhatsApp Setup Charge cannot exceed Total Onboarding Amount.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const next = await api('/super/settings', {
        method: 'PATCH',
        body: {
          onboarding_fee_enabled: enabled,
          onboarding_total_amount: numTotal,
          onboarding_setup_fee: numSetup,
        },
      });
      onSaved(next);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  return (
    <form className="panel" onSubmit={save}>
      <div className="row-between" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>Onboarding Payment &amp; Instant Wallet Split</h3>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Clients pay Total Onboarding Amount via Razorpay during self-onboarding. WhatsApp Setup Charges are retained and the remaining balance is credited hand-to-hand into their wallet upon activation.
          </p>
        </div>
        <span className={`pill ${enabled && numTotal > 0 ? 'ok' : 'warn'}`}>
          {enabled && numTotal > 0 ? `Active · ${fmtInr(numTotal)}` : 'Disabled (Free Activation)'}
        </span>
      </div>

      <label className="check" style={{ marginBottom: 14 }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <strong>Require Razorpay onboarding payment to activate new accounts (unpaid registrations stay Inactive)</strong>
      </label>

      <div className="form-grid">
        <label>
          Total Onboarding Amount (₹ via Razorpay) *
          <input
            type="number"
            min={0}
            step="0.01"
            value={totalAmount}
            onChange={(e) => setTotalAmount(e.target.value)}
            required
          />
        </label>
        <label>
          WhatsApp Setup / Platform Charges (₹) *
          <input
            type="number"
            min={0}
            step="0.01"
            value={setupFee}
            onChange={(e) => setSetupFee(e.target.value)}
            required
          />
        </label>
      </div>

      <div className="gst-box mt">
        <div><span>Total Charged on Razorpay</span><strong>{fmtInr(numTotal)}</strong></div>
        <div><span>WhatsApp Setup / Onboarding Charges</span><strong>{fmtInr(numSetup)}</strong></div>
        <div className="gst-total">
          <span>Auto-Credited to Client Wallet Balance</span>
          <strong className={invalidSplit ? 'bad-text' : 'ok-txt'}>{fmtInr(walletCredit)}</strong>
        </div>
      </div>

      {err && <div className="error mt">{err}</div>}
      <div className="row-end mt">
        <button className="btn primary" disabled={busy || invalidSplit}>
          {busy ? 'Saving…' : 'Save Onboarding Charges'}
        </button>
      </div>
    </form>
  );
}

function RechargePacksSettings({ settings, onSaved }) {
  const [packs, setPacks] = useState(settings.recharge_amounts || [500, 1000, 2500, 5000, 10000]);
  const [newAmt, setNewAmt] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const gstPct = Number(settings.gst_percent ?? 18);

  useEffect(() => {
    if (Array.isArray(settings.recharge_amounts) && settings.recharge_amounts.length) {
      setPacks(settings.recharge_amounts);
    }
  }, [settings]);

  function addPack(e) {
    e.preventDefault();
    setErr('');
    const n = Math.round(Number(newAmt));
    if (!Number.isFinite(n) || n < 10 || n > 500000) {
      setErr('Enter a valid amount between ₹10 and ₹5,00,000.');
      return;
    }
    if (packs.includes(n)) {
      setErr(`₹${n.toLocaleString('en-IN')} is already in the list.`);
      return;
    }
    setPacks([...packs, n].sort((a, b) => a - b));
    setNewAmt('');
  }

  function removePack(val) {
    if (packs.length <= 1) {
      setErr('Keep at least one recharge pack enabled.');
      return;
    }
    setErr('');
    setPacks(packs.filter((x) => x !== val));
  }

  async function savePacks() {
    setBusy(true);
    setErr('');
    try {
      const next = await api('/super/settings', { method: 'PATCH', body: { recharge_amounts: packs } });
      onSaved(next);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  return (
    <div className="panel" style={{ marginBottom: 18 }}>
      <div className="row-between" style={{ alignItems: 'flex-start', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0 }}>Allowed Wallet Recharge Packs</h3>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Clients can <strong>only</strong> recharge with the exact packs configured here — custom smaller or larger amounts are strictly blocked.
          </p>
        </div>
        <span className="pill ok">{packs.length} Active {packs.length === 1 ? 'Pack' : 'Packs'}</span>
      </div>

      <div className="quick-amts mt">
        {packs.map((amt) => {
          const total = Number((amt + (amt * gstPct) / 100).toFixed(2));
          return (
            <span key={amt} className="pack-chip-admin">
              <strong>₹{amt.toLocaleString('en-IN')}</strong>
              <small>Pay {fmtInr(total)}</small>
              <button type="button" onClick={() => removePack(amt)} title="Remove pack" aria-label={`Remove ₹${amt}`}>×</button>
            </span>
          );
        })}
      </div>

      <form className="row-gap mt" onSubmit={addPack} style={{ flexWrap: 'wrap' }}>
        <input
          type="number"
          min={10}
          max={500000}
          step={1}
          value={newAmt}
          onChange={(e) => setNewAmt(e.target.value)}
          placeholder="Add amount in ₹ (e.g. 2000)"
          style={{ maxWidth: 240 }}
        />
        <button type="submit" className="btn">+ Add Pack</button>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn primary" disabled={busy} onClick={savePacks}>
          {busy ? 'Saving…' : 'Save Recharge Packs'}
        </button>
      </form>
      {err && <div className="error mt">{err}</div>}
    </div>
  );
}

function PlatformGstSettings({ settings, onSaved }) {
  const [f, setF] = useState(() => ({
    company_name: settings.company_name || '',
    company_gstin: settings.company_gstin || '',
    gst_percent: settings.gst_percent ?? 18,
    default_rate_marketing: settings.rates?.MARKETING_TEXT ?? settings.rates?.MARKETING ?? 0.95,
    default_rate_marketing_image: settings.rates?.MARKETING_IMAGE ?? 1.05,
    default_rate_marketing_video: settings.rates?.MARKETING_VIDEO ?? 1.15,
    default_rate_marketing_document: settings.rates?.MARKETING_DOCUMENT ?? 1.10,
    default_rate_utility: settings.rates?.UTILITY ?? 0.20,
    default_rate_authentication: settings.rates?.AUTHENTICATION ?? 0.20,
    default_rate_service: settings.rates?.SERVICE ?? 0.00,
    meta_rate_marketing: settings.meta_rates?.MARKETING_TEXT ?? 0.78,
    meta_rate_marketing_image: settings.meta_rates?.MARKETING_IMAGE ?? 0.78,
    meta_rate_marketing_video: settings.meta_rates?.MARKETING_VIDEO ?? 0.78,
    meta_rate_marketing_document: settings.meta_rates?.MARKETING_DOCUMENT ?? 0.78,
    meta_rate_utility: settings.meta_rates?.UTILITY ?? 0.12,
    meta_rate_authentication: settings.meta_rates?.AUTHENTICATION ?? 0.12,
    meta_rate_service: settings.meta_rates?.SERVICE ?? 0.00,
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const sampleGst = Number(((1000 * Math.max(0, Number(f.gst_percent) || 0)) / 100).toFixed(2));
  const sampleTotal = Number((1000 + sampleGst).toFixed(2));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try { onSaved(await api('/super/settings', { method: 'PATCH', body: f })); }
    catch (e2) { setErr(e2.message); }
    setBusy(false);
  }

  return (
    <form className="panel" style={{ marginBottom: 18 }} onSubmit={save}>
      <h3>Global Message Pricing (WhatsApp Cost vs Client Charge) &amp; GST</h3>
      <p className="muted">
        Set your actual <strong>WhatsApp / Meta Charge</strong> and the <strong>Default Client Charge</strong> for every message type (including Marketing Text, Image, Video, and PDF). Profit is calculated automatically. Individual clients can also have custom rates in <strong>Clients &amp; Wallets → Edit</strong>.
      </p>

      <div className="form-grid mt" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <label>Your Company Name<input value={f.company_name} onChange={set('company_name')} required /></label>
        <label>Your Company GSTIN<input value={f.company_gstin} onChange={(e) => setF({ ...f, company_gstin: e.target.value.toUpperCase() })} placeholder="22AAAAA0000A1Z5" /></label>
        <label>GST Percentage (%)<input type="number" step="0.5" min={0} max={50} value={f.gst_percent} onChange={set('gst_percent')} required /></label>
      </div>

      <div className="table-wrap mt">
        <table className="rate-edit-table">
          <thead>
            <tr>
              <th>Message Type</th>
              <th>WhatsApp / Meta Charge (₹)</th>
              <th>Default Client Charge (₹)</th>
              <th>Profit / Msg</th>
            </tr>
          </thead>
          <tbody>
            {RATE_ROWS.map((row) => {
              const metaVal = Number(f[row.metaKey] || 0);
              const clientVal = Number(f[row.clientKey] || 0);
              const profit = Number((clientVal - metaVal).toFixed(2));
              return (
                <tr key={row.key}>
                  <td>
                    <strong>{row.label}</strong>
                    <small className="muted block">{row.sub}</small>
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={f[row.metaKey]}
                      onChange={set(row.metaKey)}
                      style={{ width: 130, padding: '7px 10px' }}
                      required
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={f[row.clientKey]}
                      onChange={set(row.clientKey)}
                      style={{ width: 130, padding: '7px 10px' }}
                      required
                    />
                  </td>
                  <td>
                    <span className={`pill ${profit > 0 ? 'ok' : profit < 0 ? 'bad' : 'warn'}`}>
                      {profit >= 0 ? '+' : ''}{fmtInr(profit)} / msg
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="gst-box mt">
        <div><span>Live Example: Client enters Wallet Recharge</span><strong>₹1,000.00</strong></div>
        <div><span>GST ({Number(f.gst_percent) || 0}%)</span><strong>{fmtInr(sampleGst)}</strong></div>
        <div className="gst-total"><span>Total Charged via Razorpay → Wallet Credited ₹1,000.00</span><strong>{fmtInr(sampleTotal)}</strong></div>
      </div>

      {err && <div className="error mt">{err}</div>}
      <div className="row-end">
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save Dual Rates & GST'}</button>
      </div>
    </form>
  );
}

function TenantWalletModal({ tenant, gstPercent, onClose, onUpdated }) {
  const [mode, setMode] = useState('recharge'); // recharge | adjust_add | adjust_deduct
  const [amount, setAmount] = useState(1000);
  const [applyGst, setApplyGst] = useState(true);
  const [notes, setNotes] = useState('');
  const [txs, setTxs] = useState([]);
  const [bal, setBal] = useState(Number(tenant.wallet_balance || 0));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const loadTxs = useCallback(() => {
    api(`/super/tenants/${tenant.id}/wallet-transactions`).then(setTxs).catch(() => {});
  }, [tenant.id]);
  useEffect(() => { loadTxs(); }, [loadTxs]);

  const baseAmt = Math.max(0, Number(amount) || 0);
  const gstAmt = mode === 'recharge' && applyGst ? Number(((baseAmt * Number(gstPercent || 0)) / 100).toFixed(2)) : 0;
  const totalCollect = Number((baseAmt + gstAmt).toFixed(2));

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await api(`/super/tenants/${tenant.id}/wallet`, {
        method: 'POST',
        body: { mode, amount: baseAmt, apply_gst: applyGst, notes },
      });
      setBal(r.wallet_balance);
      setNotes('');
      loadTxs();
      onUpdated(
        mode === 'recharge'
          ? `Credited ${fmtInr(r.base_amount)} to "${tenant.name}" (Total collected incl. GST: ${fmtInr(r.total_amount)}).`
          : `Wallet adjusted for "${tenant.name}". New balance: ${fmtInr(r.wallet_balance)}.`
      );
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  }

  return (
    <div className="modal-back" onMouseDown={onClose}>
      <div className="modal wide" onMouseDown={(e) => e.stopPropagation()}>
        <div className="row-between">
          <div>
            <h3>Wallet: {tenant.name}</h3>
            <p className="muted" style={{ margin: 0 }}>Current Balance: <strong className="ok-txt">{fmtInr(bal)}</strong></p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
        </div>

        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="seg-toggle">
            <button type="button" className={mode === 'recharge' ? 'on' : ''} onClick={() => setMode('recharge')}>Recharge (+ GST Invoice)</button>
            <button type="button" className={mode === 'adjust_add' ? 'on' : ''} onClick={() => setMode('adjust_add')}>Bonus / Credit</button>
            <button type="button" className={mode === 'adjust_deduct' ? 'on' : ''} onClick={() => setMode('adjust_deduct')}>Deduct</button>
          </div>

          <div className="form-grid">
            <label>{mode === 'recharge' ? 'Wallet Credit Amount (₹)' : 'Amount (₹)'} *
              <input type="number" step="0.01" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </label>
            <label>Reference / Note
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="UPI UTR / Bank Ref / Reason" />
            </label>
          </div>

          {mode === 'recharge' && (
            <>
              <label className="check">
                <input type="checkbox" checked={applyGst} onChange={(e) => setApplyGst(e.target.checked)} />
                Apply {gstPercent}% GST on invoice (Collect {fmtInr(totalCollect)} → Add {fmtInr(baseAmt)} to wallet)
              </label>
              <div className="gst-box">
                <div><span>Wallet Credit</span><strong>{fmtInr(baseAmt)}</strong></div>
                <div><span>GST ({applyGst ? gstPercent : 0}%)</span><strong>{fmtInr(gstAmt)}</strong></div>
                <div className="gst-total"><span>Total Collected from Client</span><strong>{fmtInr(totalCollect)}</strong></div>
              </div>
            </>
          )}

          {err && <div className="error">{err}</div>}
          <div className="row-end" style={{ marginTop: 4 }}>
            <button className="btn primary" disabled={busy}>
              {busy ? 'Processing…' : mode === 'recharge' ? `Add ${fmtInr(baseAmt)} to Wallet` : mode === 'adjust_add' ? `Credit ${fmtInr(baseAmt)}` : `Deduct ${fmtInr(baseAmt)}`}
            </button>
          </div>
        </form>

        <h4 style={{ margin: '10px 0 4px' }}>Recent Passbook Entries</h4>
        <div className="preview-table-wrap" style={{ maxHeight: 210 }}>
          <table>
            <thead><tr><th>Type</th><th>Cat</th><th>Note</th><th>Amt</th><th>Bal</th></tr></thead>
            <tbody>
              {txs.slice(0, 20).map((tx) => {
                const plus = tx.type !== 'debit';
                return (
                  <tr key={tx.id}>
                    <td><span className={`pill ${plus ? 'ok' : 'warn'}`}>{tx.type}</span></td>
                    <td>{tx.category || '—'}</td>
                    <td>{tx.note || '—'}</td>
                    <td><strong className={plus ? 'ok-txt' : 'bad-text'}>{plus ? '+' : '-'}{fmtInr(tx.amount)}</strong></td>
                    <td>{fmtInr(tx.balance_after)}</td>
                  </tr>
                );
              })}
              {!txs.length && <tr><td colSpan="5" className="empty">No transactions yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
