import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon, RingGauge, contactTitle, listTime } from './ui.jsx';

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const windowOpen = (c) => !!c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < 864e5;

export default function Dashboard({
  numberId,
  number,
  socket,
  soundOn,
  notifPerm,
  onToggleSound,
  onTestSound,
  onEnableNotif,
  onOpenChat,
  onNavigate,
  onSelectNumber,
}) {
  const [scope, setScope] = useState('all'); // 'all' | 'active'
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const q = scope === 'active' && numberId ? `?number_id=${numberId}` : '';
      setData(await api(`/dashboard${q}`));
    } catch { /* ignore */ }
    setLoading(false);
  }, [scope, numberId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    let timer = null;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(load, 2500);
    };
    socket.on('message:new', refresh);
    socket.on('message:status', refresh);
    socket.on('broadcast:progress', refresh);
    return () => {
      clearTimeout(timer);
      socket.off('message:new', refresh);
      socket.off('message:status', refresh);
      socket.off('broadcast:progress', refresh);
    };
  }, [socket, load]);

  if (loading && !data) {
    return (
      <div className="page wide-page">
        <div className="empty panel">Loading dashboard overview…</div>
      </div>
    );
  }

  const k = data?.kpis || {};
  const trend = data?.trend || [];
  const nums = data?.numbers || [];
  const recent = data?.recent || [];

  const deliveryRate = pct(k.broadcast_delivered, k.broadcast_sent);
  const activeNums = nums.filter((n) => n.is_active).length;
  const subNums = nums.filter((n) => n.subscribed).length;
  const healthPct = pct(subNums, nums.length);
  const totalMsgs = k.messages_total || 0;
  const inboundShare = pct(k.inbound_total, totalMsgs);
  const maxNumConvs = Math.max(1, ...nums.map((n) => n.conversations));

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>Dashboard</h2>
          <p className="muted">
            {nums.length} {nums.length === 1 ? 'number' : 'numbers'} · {k.contacts_total || 0} contacts · {k.conversations_total || 0} conversations · Real-time overview
          </p>
        </div>
        <div className="row-gap">
          {nums.length > 1 && number && (
            <div className="seg-toggle">
              <button className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>All Numbers</button>
              <button className={scope === 'active' ? 'on' : ''} onClick={() => setScope('active')}>{number.label}</button>
            </div>
          )}
          <button className="btn small" onClick={onTestSound} title="Play test chime">
            <Icon name={soundOn ? 'volume' : 'volumeOff'} size={15} /> Test Sound
          </button>
          <button className={`btn small ${soundOn ? '' : 'danger'}`} onClick={onToggleSound}>
            Sound: {soundOn ? 'ON' : 'OFF'}
          </button>
          {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
            <button className="btn small primary" onClick={onEnableNotif}>
              <Icon name="bell" size={14} /> Enable Desktop Alerts
            </button>
          )}
        </div>
      </div>

      {/* Top 4 KPI Cards (Atrium Style) */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Messages Today</span>
            <strong className="kpi-val">{k.messages_today || 0}</strong>
            <small className="kpi-sub">{k.inbound_today || 0} in · {k.outbound_today || 0} out</small>
          </div>
          <RingGauge percent={pct(k.outbound_today, k.messages_today)} label={`${k.inbound_today || 0}↓`} />
        </div>

        <div className="kpi-card">
          <div>
            <span className="kpi-label">Unread Messages</span>
            <strong className="kpi-val">{k.unread_total || 0}</strong>
            <small className="kpi-sub ok-txt">{k.open_windows || 0} open 24h windows</small>
          </div>
          <div className="kpi-bars" aria-hidden="true">
            {trend.slice(-5).map((d, i) => {
              const maxT = Math.max(1, ...trend.map((x) => x.total));
              const h = Math.max(20, Math.round((d.total / maxT) * 100));
              return <i key={i} style={{ height: `${h}%` }} />;
            })}
          </div>
        </div>

        <div className="kpi-card">
          <div>
            <span className="kpi-label">Total Contacts</span>
            <strong className="kpi-val">{k.contacts_total || 0}</strong>
            <small className="kpi-sub">{k.opted_out || 0} opted out · {k.templates_approved || 0} approved templates</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="contacts" size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <span className="kpi-label">Broadcast Delivery</span>
            <strong className="kpi-val">{deliveryRate}%</strong>
            <small className="kpi-sub">{k.broadcast_delivered || 0} of {k.broadcast_sent || 0} delivered</small>
          </div>
          <RingGauge percent={deliveryRate} />
        </div>
      </div>

      {/* Atrium Spotlight Bar */}
      {k.unread_total > 0 ? (
        <div className="spotlight-bar">
          <div className="spotlight-left">
            <span className="spotlight-orb"><Icon name="spark" size={16} /></span>
            <div>
              <div className="spotlight-eyebrow">LIVE INBOX MONITOR · ACTION NEEDED</div>
              <div className="spotlight-text">
                You have <strong>{k.unread_total} unread {k.unread_total === 1 ? 'message' : 'messages'}</strong> and <strong>{k.open_windows} active 24h reply {k.open_windows === 1 ? 'window' : 'windows'}</strong> ready for free replies.
              </div>
            </div>
          </div>
          <button type="button" className="spotlight-cta" onClick={() => onNavigate('inbox')}>
            Open Inbox <Icon name="chevronRight" size={14} />
          </button>
        </div>
      ) : notifPerm !== 'granted' && notifPerm !== 'unsupported' ? (
        <div className="spotlight-bar">
          <div className="spotlight-left">
            <span className="spotlight-orb"><Icon name="bell" size={16} /></span>
            <div>
              <div className="spotlight-eyebrow">BACKGROUND ALERTS · SOUND & DESKTOP POPUPS</div>
              <div className="spotlight-text">
                Enable desktop notifications so you hear a chime and see popups even when the browser is minimized.
              </div>
            </div>
          </div>
          <button type="button" className="spotlight-cta" onClick={onEnableNotif}>
            Enable Alerts <Icon name="chevronRight" size={14} />
          </button>
        </div>
      ) : (
        <div className="spotlight-bar">
          <div className="spotlight-left">
            <span className="spotlight-orb"><Icon name="spark" size={16} /></span>
            <div>
              <div className="spotlight-eyebrow">WORKSPACE HEALTH · {healthPct}% WEBHOOK CONNECTED</div>
              <div className="spotlight-text">
                {activeNums} of {nums.length} WhatsApp numbers active · Sound alerts {soundOn ? 'ON' : 'OFF'} · Ready for live messages & campaigns.
              </div>
            </div>
          </div>
          <button type="button" className="spotlight-cta" onClick={() => onNavigate('broadcasts')}>
            New Broadcast <Icon name="chevronRight" size={14} />
          </button>
        </div>
      )}

      {/* Atrium 2-Column Main Grid */}
      <div className="dash-grid">
        <div className="dash-left">
          {/* Recent Conversations Table */}
          <div className="table-wrap">
            <div className="card-head">
              <div>
                <h3>Recent Conversations</h3>
                <small className="muted">Latest customer chats across your workspace</small>
              </div>
              <button className="btn small" onClick={() => onNavigate('inbox')}>View All <Icon name="chevronRight" size={14} /></button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Contact</th>
                  <th>Last Message</th>
                  <th>Window</th>
                  <th>Time</th>
                  <th className="acts">Action</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((c) => {
                  const open = windowOpen(c);
                  return (
                    <tr key={c.id} className="click" onClick={() => onOpenChat(c)}>
                      <td>
                        <div className="cell-name">
                          <Avatar name={contactTitle(c)} size={32} />
                          <span>
                            <strong>{contactTitle(c)}</strong>
                            <small>{c.number_label}{c.wa_id ? ` · +${c.wa_id}` : ''}</small>
                          </span>
                        </div>
                      </td>
                      <td className="msg-cell">
                        <span className="msg-trunc">{c.last_message_text || 'New conversation'}</span>
                        {c.unread_count > 0 && <span className="badge">{c.unread_count}</span>}
                      </td>
                      <td>
                        <span className={`pill ${open ? 'ok' : 'warn'}`}>{open ? '24h Open' : 'Closed'}</span>
                      </td>
                      <td className="muted">{listTime(c.last_message_at)}</td>
                      <td className="acts" onClick={(e) => e.stopPropagation()}>
                        <button className="act-msg" onClick={() => onOpenChat(c)}><Icon name="chat" size={13} /> Reply</button>
                      </td>
                    </tr>
                  );
                })}
                {!recent.length && <tr><td colSpan="5" className="empty">No conversations yet. Incoming WhatsApp messages will appear here live.</td></tr>}
              </tbody>
            </table>
          </div>

          {/* Connected Numbers Breakdown Table */}
          <div className="table-wrap mt">
            <div className="card-head">
              <div>
                <h3>WhatsApp Numbers Overview</h3>
                <small className="muted">Live traffic and webhook status per connected number</small>
              </div>
              <button className="btn small" onClick={() => onNavigate('numbers')}>Manage <Icon name="chevronRight" size={14} /></button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Contacts</th>
                  <th>Activity Share</th>
                  <th>Today</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {nums.map((n) => {
                  const share = Math.round((n.conversations / maxNumConvs) * 100);
                  return (
                    <tr key={n.id} className="click" onClick={() => { onSelectNumber(n.id); onNavigate('inbox'); }}>
                      <td>
                        <strong>{n.label}</strong>
                        <small>{n.display_phone || '—'}</small>
                      </td>
                      <td><strong>{n.contacts}</strong><small>{n.conversations} chats</small></td>
                      <td>
                        <div className="bar"><i style={{ width: `${Math.max(share, n.conversations ? 12 : 0)}%` }} /></div>
                        <small className="muted">{n.unread > 0 ? `${n.unread} unread` : 'All read'}</small>
                      </td>
                      <td><strong>{n.today_msgs}</strong><small>msgs</small></td>
                      <td>
                        <span className={`pill ${n.subscribed && n.is_active ? 'ok' : 'warn'}`}>
                          {n.subscribed && n.is_active ? 'Live' : n.is_active ? 'Webhook Off' : 'Paused'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {!nums.length && <tr><td colSpan="5" className="empty">No WhatsApp numbers added yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Charts Column */}
        <div className="dash-right">
          {/* 7-Day Message Activity Area Chart */}
          <div className="panel chart-card">
            <div className="row-between">
              <div>
                <h3>Message Activity</h3>
                <div className="chart-big">
                  <strong>{trend.reduce((a, d) => a + d.total, 0)}</strong>
                  <span className="ok-txt">Last 7 days</span>
                </div>
              </div>
              <span className="muted small-label">7 days</span>
            </div>
            <AreaTrendChart trend={trend} />
          </div>

          {/* Message Mix Donut Chart */}
          <div className="panel chart-card">
            <div className="row-between">
              <h3>Message Breakdown</h3>
              <span className="muted small-label">{totalMsgs} total</span>
            </div>
            <DonutChart
              inbound={k.inbound_total || 0}
              outbound={k.outbound_total || 0}
              broadcasts={k.broadcast_sent || 0}
              inboundShare={inboundShare}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function AreaTrendChart({ trend }) {
  const W = 320;
  const H = 135;
  const padX = 14;
  const padTop = 18;
  const padBot = 24;
  const maxVal = Math.max(1, ...trend.map((d) => d.total));
  const step = trend.length > 1 ? (W - padX * 2) / (trend.length - 1) : 0;

  const pts = trend.map((d, i) => ({
    x: padX + i * step,
    y: padTop + (H - padTop - padBot) * (1 - d.total / maxVal),
    ...d,
  }));

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = pts.length
    ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(H - padBot).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(H - padBot).toFixed(1)} Z`
    : '';

  const peak = pts.reduce((best, p) => (p.total > best.total ? p : best), pts[0] || { x: 0, y: 0, total: 0, label: '' });

  return (
    <div className="trend-wrap">
      {peak && peak.total > 0 && (
        <div className="peak-pill">{peak.label} · {peak.total} msgs · peak</div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} className="trend-svg" role="img" aria-label="7-day message trend">
        <defs>
          <linearGradient id="trendArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7c5dfa" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#7c5dfa" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <line x1={padX} y1={H - padBot} x2={W - padX} y2={H - padBot} stroke="rgba(102,82,214,0.12)" />
        <line x1={padX} y1={padTop + (H - padTop - padBot) / 2} x2={W - padX} y2={padTop + (H - padTop - padBot) / 2} stroke="rgba(102,82,214,0.08)" strokeDasharray="3 4" />
        {areaPath && <path d={areaPath} fill="url(#trendArea)" />}
        {linePath && <path d={linePath} fill="none" stroke="#6246e5" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />}
        {pts.map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r={p === peak && p.total > 0 ? 4.5 : 3} fill="#fff" stroke="#6246e5" strokeWidth="2.2">
              <title>{`${p.label}: ${p.total} (${p.inbound} in, ${p.outbound} out)`}</title>
            </circle>
            <text x={p.x} y={H - 6} textAnchor="middle" fontSize="10" fill="#7c769c" fontWeight="600">{p.label}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function DonutChart({ inbound, outbound, broadcasts, inboundShare }) {
  const total = Math.max(1, inbound + outbound);
  const r = 52;
  const c = 2 * Math.PI * r;
  const inLen = (inbound / total) * c;
  const outLen = (outbound / total) * c;

  return (
    <div className="donut-wrap">
      <div className="donut-box">
        <svg viewBox="0 0 140 140" width="152" height="152">
          <circle cx="70" cy="70" r={r} fill="none" stroke="#ede9fe" strokeWidth="14" />
          {inbound + outbound > 0 && (
            <>
              <circle
                cx="70" cy="70" r={r} fill="none"
                stroke="#6246e5" strokeWidth="14" strokeLinecap="round"
                strokeDasharray={`${inLen} ${c}`}
                transform="rotate(-90 70 70)"
              />
              <circle
                cx="70" cy="70" r={r} fill="none"
                stroke="#a78bfa" strokeWidth="14"
                strokeDasharray={`${outLen} ${c}`}
                strokeDashoffset={-inLen}
                transform="rotate(-90 70 70)"
              />
            </>
          )}
        </svg>
        <div className="donut-center">
          <strong>{inboundShare}%</strong>
          <span>inbound</span>
        </div>
      </div>

      <div className="donut-legend">
        <div><span className="leg-dot a" /><span>Inbound Messages</span><strong>{inbound}</strong></div>
        <div><span className="leg-dot b" /><span>Outbound Replies</span><strong>{outbound}</strong></div>
        <div><span className="leg-dot c" /><span>Broadcasts Sent</span><strong>{broadcasts}</strong></div>
      </div>
    </div>
  );
}
