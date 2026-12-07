import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getToken, setToken } from './api.js';
import { Avatar, Icon, contactTitle } from './ui.jsx';
import {
  getNotifPermission,
  initAudioUnlock,
  isSoundEnabled,
  notifyIncoming,
  playChime,
  requestNotifPermission,
  setSoundEnabled,
} from './notify.js';
import Landing from './Landing.jsx';
import OnboardingPage from './OnboardingPage.jsx';
import Login from './Login.jsx';
import SuperAdmin from './SuperAdmin.jsx';
import Dashboard from './Dashboard.jsx';
import QuickSend from './QuickSend.jsx';
import Inbox from './Inbox.jsx';
import Numbers from './Numbers.jsx';
import Contacts from './Contacts.jsx';
import Templates from './Templates.jsx';
import Broadcasts from './Broadcasts.jsx';
import Wallet from './Wallet.jsx';
import Settings from './Settings.jsx';

function readPublicViewFromHash() {
  const h = String(window.location.hash || '');
  if (h.startsWith('#/login')) return 'login';
  if (h.startsWith('#/onboarding')) return 'onboarding';
  return 'landing';
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!getToken());
  const [publicView, setPublicView] = useState(readPublicViewFromHash);

  useEffect(() => {
    const onHash = () => setPublicView(readPublicViewFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const loadMe = useCallback(() => {
    if (!getToken()) { setUser(null); setReady(true); return; }
    setReady(false);
    api('/auth/me').then(setUser).catch(() => { setToken(''); setUser(null); }).finally(() => setReady(true));
  }, []);

  useEffect(() => {
    initAudioUnlock();
    if (!getToken()) return;
    loadMe();
  }, [loadMe]);

  function handleLogout() {
    sessionStorage.removeItem('fsr_super_token');
    setToken('');
    setUser(null);
    window.location.hash = '#/';
    setPublicView('landing');
  }

  function handleImpersonate(clientToken) {
    sessionStorage.setItem('fsr_super_token', getToken());
    localStorage.removeItem('fsr_number');
    window.location.hash = '#/dashboard';
    setToken(clientToken);
    loadMe();
  }

  function handleExitImpersonate() {
    const superTok = sessionStorage.getItem('fsr_super_token');
    sessionStorage.removeItem('fsr_super_token');
    window.location.hash = '#/super/clients';
    if (superTok) {
      setToken(superTok);
      loadMe();
    } else {
      handleLogout();
    }
  }

  if (!ready) {
    return (
      <div className="boot">
        <div className="boot-orb" />
        <span>Loading workspace…</span>
      </div>
    );
  }
  if (!user) {
    if (publicView === 'login') {
      return (
        <Login
          onDone={(u) => {
            window.location.hash = u.role === 'super_admin' ? '#/super/overview' : '#/dashboard';
            setUser(u);
          }}
          onBackHome={() => { window.location.hash = '#/'; setPublicView('landing'); }}
        />
      );
    }
    if (publicView === 'onboarding') {
      return (
        <OnboardingPage
          onBackHome={() => { window.location.hash = '#/'; setPublicView('landing'); }}
          onGoLogin={() => { window.location.hash = '#/login'; setPublicView('login'); }}
          onDone={(u) => {
            window.location.hash = '#/dashboard';
            setUser(u);
          }}
        />
      );
    }
    return (
      <Landing
        onGoLogin={() => { window.location.hash = '#/login'; setPublicView('login'); }}
        onGoOnboarding={() => { window.location.hash = '#/onboarding'; setPublicView('onboarding'); }}
      />
    );
  }
  if (user.role === 'super_admin' && !user.impersonated_by) {
    return <SuperAdmin user={user} onLogout={handleLogout} onImpersonate={handleImpersonate} />;
  }
  return (
    <Shell
      user={user}
      onLogout={handleLogout}
      onExitImpersonate={user.impersonated_by ? handleExitImpersonate : null}
      onTenantUpdated={(nextTenant) => setUser((u) => (u ? { ...u, tenant: nextTenant } : u))}
    />
  );
}

const WORKSPACE_NAV = [
  ['dashboard', 'Dashboard', 'dashboard'],
  ['send', 'Send Message', 'send'],
  ['inbox', 'Inbox', 'chat'],
  ['contacts', 'Contacts', 'contacts'],
  ['templates', 'Templates', 'template'],
  ['broadcasts', 'Broadcasts', 'broadcast'],
];

const CONFIG_NAV = [
  ['numbers', 'WhatsApp Numbers', 'numbers'],
  ['wallet', 'Wallet & Billing', 'wallet'],
  ['settings', 'Settings', 'settings'],
];

const CLIENT_PAGES = new Set([
  ...WORKSPACE_NAV.map(([k]) => k),
  ...CONFIG_NAV.map(([k]) => k),
]);

function readClientPageFromHash() {
  const seg = String(window.location.hash || '').replace(/^#\/?/, '').split(/[/?#]/)[0];
  return CLIENT_PAGES.has(seg) ? seg : 'dashboard';
}

function Shell({ user, onLogout, onExitImpersonate, onTenantUpdated }) {
  const [page, setPage] = useState(readClientPageFromHash);
  const [numbers, setNumbers] = useState([]);
  const [users, setUsers] = useState([]);
  const [jump, setJump] = useState(null);
  const [numberId, setNumberIdState] = useState(() => Number(localStorage.getItem('fsr_number')) || null);
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const brandRef = useRef(null);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());
  const [notifPerm, setNotifPerm] = useState(() => getNotifPermission());
  const [toast, setToast] = useState(null);
  const [welcomeBanner, setWelcomeBanner] = useState(() => {
    try {
      const raw = sessionStorage.getItem('fsr_welcome_banner');
      if (raw) {
        sessionStorage.removeItem('fsr_welcome_banner');
        return JSON.parse(raw);
      }
    } catch { /* ignore */ }
    return null;
  });

  const pageRef = useRef(page);
  const numberIdRef = useRef(numberId);
  const toastTimer = useRef(null);
  pageRef.current = page;
  numberIdRef.current = numberId;

  const refreshNumbers = useCallback(() => api('/numbers').then(setNumbers).catch(() => {}), []);
  const reload = useCallback(async () => {
    const list = await api('/numbers');
    setNumbers(list);
    setNumberIdState((cur) => (list.some((n) => n.id === cur) ? cur : list[0]?.id || null));
  }, []);
  const loadUsers = useCallback(() => api('/users').then(setUsers).catch(() => {}), []);

  const setNumberId = (id) => { localStorage.setItem('fsr_number', id); setNumberIdState(id); };

  const openChat = useCallback((conv) => {
    if (conv && typeof conv === 'object') {
      if (conv.number_id && conv.number_id !== numberIdRef.current) setNumberId(conv.number_id);
      setJump(conv);
    } else if (conv) {
      setJump({ id: Number(conv), number_id: numberIdRef.current });
    }
    setPage('inbox');
    if (window.location.hash !== '#/inbox') window.location.hash = '#/inbox';
    setMenuOpen(false);
    setToast(null);
  }, []);

  useEffect(() => {
    const cur = readClientPageFromHash();
    if (!window.location.hash || !window.location.hash.startsWith(`#/${cur}`)) {
      window.location.hash = `#/${cur}`;
    }
    const onHash = () => setPage(readClientPageFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => { reload(); loadUsers(); }, [reload, loadUsers]);

  useEffect(() => {
    const s = io({ auth: { token: getToken() } });
    setSocket(s);
    s.on('connect', () => setConnected(true));
    s.on('disconnect', () => setConnected(false));
    return () => s.disconnect();
  }, []);

  // Live incoming message handler: unread count + sound chime + minimized desktop notification + toast
  useEffect(() => {
    if (!socket) return undefined;
    const onNew = ({ message, conversation }) => {
      if (message.direction !== 'in') return;
      setNumbers((l) => l.map((n) => (n.id === message.number_id ? { ...n, unread: n.unread + 1 } : n)));

      const sender = conversation ? contactTitle(conversation) : 'New Message';
      const body = message.body || ({ image: 'Sent a photo', video: 'Sent a video', audio: 'Sent an audio', document: 'Sent a document', sticker: 'Sent a sticker' }[message.type] || 'New WhatsApp message');

      notifyIncoming({
        title: sender,
        body,
        onClick: () => conversation && openChat(conversation),
      });

      if (pageRef.current !== 'inbox' || message.number_id !== numberIdRef.current) {
        setToast({ sender, body, conversation });
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(null), 5500);
      }
    };
    socket.on('message:new', onNew);
    const onWallet = ({ wallet_balance }) => {
      if (onTenantUpdated && user.tenant) {
        onTenantUpdated({ ...user.tenant, wallet_balance: Number(wallet_balance || 0) });
      }
    };
    socket.on('wallet:update', onWallet);
    return () => {
      socket.off('message:new', onNew);
      socket.off('wallet:update', onWallet);
      clearTimeout(toastTimer.current);
    };
  }, [socket, openChat, onTenantUpdated, user.tenant]);

  useEffect(() => {
    const h = (e) => { if (brandRef.current && !brandRef.current.contains(e.target)) setBrandOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  useEffect(() => {
    const t = setInterval(refreshNumbers, 30000);
    return () => clearInterval(t);
  }, [refreshNumbers]);

  const number = numbers.find((n) => n.id === numberId);
  const totalUnread = numbers.reduce((a, n) => a + n.unread, 0);
  const activeNums = numbers.filter((n) => n.is_active).length;
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const tenant = user.tenant;
  const branding = tenant?.branding || {};
  const brandTitle = tenant?.name || 'FSR WhatsApp Sender';
  const daysLeft = tenant?.expires_at ? Math.ceil((new Date(tenant.expires_at).getTime() - Date.now()) / 86400000) : null;

  // Apply dynamic white-label brand accent color when configured
  useEffect(() => {
    const root = document.documentElement;
    if (branding.brand_color) {
      root.style.setProperty('--accent', branding.brand_color);
      root.style.setProperty('--accent-hover', branding.brand_color);
    } else {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-hover');
    }
    return () => {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-hover');
    };
  }, [branding.brand_color]);

  // Show unread badge in browser tab title (visible even when minimized on taskbar)
  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) ${brandTitle}` : brandTitle;
  }, [totalUnread, brandTitle]);

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
    if (next) playChime();
  }

  async function enableNotif() {
    const p = await requestNotifPermission();
    setNotifPerm(p);
    if (soundOn) playChime();
  }

  function go(p) {
    setPage(p);
    if (window.location.hash !== `#/${p}`) window.location.hash = `#/${p}`;
    setMenuOpen(false);
  }

  return (
    <div className="shell">
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}

      <aside className={`sidebar ${menuOpen ? 'open' : ''}`} aria-label="Primary navigation">
        <div className="sidebar-brand-wrap" ref={brandRef}>
          <button
            type="button"
            className={`sidebar-brand ${brandOpen ? 'open' : ''}`}
            onClick={() => setBrandOpen((o) => !o)}
            aria-expanded={brandOpen}
            title="Switch WhatsApp number"
          >
            <div className="brand-orb">
              {branding.logo_url
                ? <img src={branding.logo_url} alt={brandTitle} className="brand-logo-img" />
                : <span>{brandTitle.slice(0, 3).toUpperCase()}</span>}
            </div>
            <div className="brand-meta">
              <strong>{brandTitle}</strong>
              <small>{number ? number.label : 'Select Number'}</small>
            </div>
            <span className={`brand-chev ${brandOpen ? 'rot' : ''}`}><Icon name="down" size={16} /></span>
            <span
              className="sidebar-close"
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); setMenuOpen(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setMenuOpen(false); } }}
              aria-label="Close menu"
            >
              <Icon name="close" size={18} />
            </span>
          </button>

          {brandOpen && (
            <div className="brand-menu" role="listbox" aria-label="WhatsApp Numbers">
              <div className="brand-menu-head">Switch WhatsApp Number</div>
              {numbers.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  role="option"
                  aria-selected={n.id === numberId}
                  className={`brand-menu-item ${n.id === numberId ? 'on' : ''}`}
                  onClick={() => { setNumberId(n.id); setBrandOpen(false); setMenuOpen(false); }}
                >
                  <span className={`pinned-dot ${n.is_active ? 'ok' : 'off'}`} />
                  <span className="brand-menu-text">
                    <strong>{n.label}</strong>
                    <small>{n.display_phone || n.phone_number_id}{!n.is_active ? ' · Paused' : ''}</small>
                  </span>
                  {n.unread > 0
                    ? <span className="nav-pill hot">{n.unread}</span>
                    : n.id === numberId && <span className="brand-check"><Icon name="check" size={14} /></span>}
                </button>
              ))}
              {!numbers.length && <div className="brand-menu-empty">No numbers added yet</div>}
              <button
                type="button"
                className="brand-menu-manage"
                onClick={() => { setBrandOpen(false); go('numbers'); }}
              >
                <Icon name="numbers" size={15} /> Manage WhatsApp Numbers
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`sidebar-wallet ${Number(tenant?.wallet_balance || 0) < 100 ? 'low' : ''} ${page === 'wallet' ? 'on' : ''}`}
          onClick={() => go('wallet')}
          title="Open Message Wallet & Recharge"
        >
          <span className="sw-ic"><Icon name="wallet" size={16} /></span>
          <span className="sw-meta">
            <small>Wallet Balance</small>
            <strong>₹{Number(tenant?.wallet_balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
          </span>
          <span className="sw-cta">+ Add</span>
        </button>

        <div className="sidebar-scroll">
          <div className="nav-section">
            <div className="nav-label">Workspace</div>
            {WORKSPACE_NAV.map(([key, label, icon]) => (
              <button key={key} className={`nav-item ${page === key ? 'on' : ''}`} onClick={() => go(key)}>
                <span className="nav-ic"><Icon name={icon} size={18} /></span>
                <span className="nav-txt">{label}</span>
                {key === 'inbox' && totalUnread > 0 && <span className="nav-pill hot">{totalUnread}</span>}
              </button>
            ))}
          </div>

          <div className="nav-section">
            <div className="nav-label">Configure</div>
            {CONFIG_NAV.map(([key, label, icon]) => (
              <button key={key} className={`nav-item ${page === key ? 'on' : ''}`} onClick={() => go(key)}>
                <span className="nav-ic"><Icon name={icon} size={18} /></span>
                <span className="nav-txt">{label}</span>
                {key === 'numbers' && numbers.length > 0 && <span className="nav-pill soft">{numbers.length}</span>}
                {key === 'wallet' && (
                  <span className={`nav-pill ${Number(tenant?.wallet_balance || 0) < 100 ? 'hot' : 'soft'}`}>
                    ₹{Math.floor(Number(tenant?.wallet_balance || 0)).toLocaleString('en-IN')}
                  </span>
                )}
              </button>
            ))}
          </div>

          {numbers.length > 0 && (
            <div className="nav-section">
              <div className="nav-label">Pinned Numbers</div>
              <div className="pinned-list">
                {numbers.map((n) => (
                  <button
                    key={n.id}
                    className={`pinned-item ${n.id === numberId ? 'on' : ''}`}
                    onClick={() => { setNumberId(n.id); setMenuOpen(false); }}
                    title={n.display_phone || n.phone_number_id}
                  >
                    <span className={`pinned-dot ${n.is_active ? 'ok' : 'off'}`} />
                    <span className="pinned-name">{n.label}</span>
                    <span className="pinned-count">{n.unread > 0 ? n.unread : (n.subscribed ? 'Live' : 'Off')}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="sidebar-foot">
          <div className="status-card">
            <div className="status-top">
              <div className="status-orbs">
                <span className="mini-orb a" />
                <span className="mini-orb b" />
                <span className="mini-orb c" />
              </div>
              <strong style={{ flex: 1 }}>{activeNums} {activeNums === 1 ? 'number' : 'numbers'} active</strong>
              <button
                type="button"
                className={`sound-mini ${soundOn ? 'on' : ''}`}
                onClick={toggleSound}
                title={soundOn ? 'Notification sound ON (click to mute)' : 'Notification sound OFF (click to enable)'}
                aria-label="Toggle notification sound"
              >
                <Icon name={soundOn ? 'volume' : 'volumeOff'} size={14} />
              </button>
              {notifPerm !== 'unsupported' && (
                <button
                  type="button"
                  className={`sound-mini ${notifPerm === 'granted' ? 'on' : ''}`}
                  onClick={enableNotif}
                  title={notifPerm === 'granted' ? 'Desktop alerts enabled' : 'Click to enable desktop alerts when minimized'}
                  aria-label="Desktop alerts"
                >
                  <Icon name="bell" size={14} />
                </button>
              )}
            </div>
            <div className="status-sub">
              <span className={`live-dot ${connected ? 'ok' : 'off'}`} />
              <span>{connected ? 'Live synced with Meta API' : 'Reconnecting…'}</span>
            </div>
          </div>

          <div className="user-card">
            <Avatar name={user.name} size={34} />
            <div className="user-meta">
              <strong>{user.name}</strong>
              <small>{user.role === 'admin' ? 'Workspace Admin' : 'Team Agent'}</small>
            </div>
            <button className="logout-btn" onClick={onLogout} title="Sign out" aria-label="Sign out">
              <Icon name="out" size={17} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main">
        {onExitImpersonate && (
          <div className="impersonate-bar">
            <span><Icon name="shield" size={14} /> Support Mode · Viewing <strong>{tenant?.name || 'Client Workspace'}</strong></span>
            <button type="button" className="impersonate-exit" onClick={onExitImpersonate}>Return to Super Admin</button>
          </div>
        )}
        {!onExitImpersonate && daysLeft !== null && daysLeft <= 7 && (
          <div className="expiry-bar">
            <span>Subscription {daysLeft <= 0 ? 'has expired' : `expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`}. Contact your provider to renew ({tenant?.plan_name}).</span>
          </div>
        )}
        {welcomeBanner && (
          <div className="notice ok" style={{ margin: '12px 18px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <strong>{welcomeBanner.title}</strong>
              {welcomeBanner.ref ? ` (${welcomeBanner.ref})` : ''}
              {welcomeBanner.msg && <div style={{ fontSize: 13, marginTop: 2 }}>{welcomeBanner.msg}</div>}
              {welcomeBanner.whatsapp_sent && (
                <div style={{ fontSize: 12.5, marginTop: 3, fontWeight: 600 }}>
                  Confirmation message sent on WhatsApp ({welcomeBanner.phone}) ✓
                </div>
              )}
            </div>
            <button type="button" className="icon-btn" onClick={() => setWelcomeBanner(null)} aria-label="Dismiss">
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        <div className="mobile-bar">
          <button className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Icon name="menu" size={20} /></button>
          <strong className="mobile-title">{[...WORKSPACE_NAV, ...CONFIG_NAV].find(([k]) => k === page)?.[1] || 'FSR WhatsApp Sender'}</strong>
          {number && <span className="pill ok">{number.label}</span>}
        </div>

        {page !== 'dashboard' && page !== 'inbox' && page !== 'numbers' && page !== 'wallet' && page !== 'settings' && numbers.length > 1 && (
          <div className="page-switch">
            <span className="switch-caption">Active Number:</span>
            {numbers.map((n) => (
              <button key={n.id} className={n.id === numberId ? 'chip on' : 'chip'} onClick={() => setNumberId(n.id)}>
                <span className={`chip-dot ${n.is_active ? 'ok' : 'off'}`} />
                {n.label}
                {n.unread > 0 && <span className="chip-badge">{n.unread}</span>}
              </button>
            ))}
          </div>
        )}

        <div key={page} className={`page-stage ${page === 'inbox' ? 'is-inbox' : ''}`}>
          {page === 'dashboard' && (
            <Dashboard
              numberId={numberId}
              number={number}
              socket={socket}
              soundOn={soundOn}
              notifPerm={notifPerm}
              onToggleSound={toggleSound}
              onTestSound={() => playChime()}
              onEnableNotif={enableNotif}
              onOpenChat={openChat}
              onNavigate={go}
              onSelectNumber={setNumberId}
            />
          )}
          {page === 'send' && (
            <QuickSend
              numberId={numberId}
              number={number}
              tenant={tenant}
              onOpenChat={openChat}
              onOpenWallet={() => go('wallet')}
              onBalanceChange={(bal) => onTenantUpdated && user.tenant && onTenantUpdated({ ...user.tenant, wallet_balance: bal })}
            />
          )}
          {page === 'inbox' && <Inbox numbers={numbers} numberId={numberId} setNumberId={setNumberId} socket={socket} users={users}
            goNumbers={() => go('numbers')} jump={jump} onJumpDone={() => setJump(null)} onRead={refreshNumbers} />}
          {page === 'contacts' && <Contacts numberId={numberId} number={number} onOpenChat={openChat} />}
          {page === 'templates' && <Templates numberId={numberId} number={number} isAdmin={isAdmin} socket={socket} />}
          {page === 'broadcasts' && <Broadcasts numberId={numberId} number={number} socket={socket} tenant={tenant} onOpenWallet={() => go('wallet')} />}
          {page === 'numbers' && <Numbers numbers={numbers} isAdmin={isAdmin} reload={reload} onAdded={(id) => setNumberId(id)} />}
          {page === 'wallet' && (
            <Wallet
              me={user}
              isAdmin={isAdmin}
              socket={socket}
              onOpenSettings={() => go('settings')}
              onBalanceChange={(bal, rates) => onTenantUpdated && user.tenant && onTenantUpdated({ ...user.tenant, wallet_balance: bal, rates: rates || user.tenant.rates })}
            />
          )}
          {page === 'settings' && <Settings me={user} isAdmin={isAdmin} onUsersChanged={loadUsers} onTenantUpdated={onTenantUpdated} onOpenWallet={() => go('wallet')} />}
        </div>

        {toast && (
          <div className="msg-toast" role="status" onClick={() => toast.conversation && openChat(toast.conversation)}>
            <Avatar name={toast.sender} size={36} />
            <div className="msg-toast-body">
              <strong>{toast.sender}</strong>
              <span>{toast.body}</span>
            </div>
            <button type="button" className="msg-toast-close" onClick={(e) => { e.stopPropagation(); setToast(null); }} aria-label="Dismiss">
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
