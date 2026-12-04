import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon, RingGauge } from './ui.jsx';

const ST = { running: ['ok', 'Running'], scheduled: ['warn', 'Scheduled'], paused: ['warn', 'Paused'], done: ['ok', 'Completed'], cancelled: ['bad', 'Cancelled'] };
const RST = { pending: 'warn', sent: 'ok', delivered: 'ok', read: 'ok', failed: 'bad' };
const fill = (body, labels) => String(body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, i) => labels[Number(i) - 1] || `{{${i}}}`);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

export default function Broadcasts({ numberId, number }) {
  const [list, setList] = useState([]);
  const [view, setView] = useState(null); // null | 'new' | id
  const load = useCallback(async () => { if (numberId) setList(await api(`/broadcasts?number_id=${numberId}`)); }, [numberId]);
  useEffect(() => { setView(null); }, [numberId]);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  if (view === 'new') return <NewBroadcast numberId={numberId} number={number} onBack={() => setView(null)} onCreated={(id) => { load(); setView(id); }} />;
  if (view) return <Detail id={view} onBack={() => { setView(null); load(); }} />;

  const totalSent = list.reduce((a, b) => a + Number(b.sent || 0), 0);
  const totalDelivered = list.reduce((a, b) => a + Number(b.delivered || 0), 0);
  const totalRead = list.reduce((a, b) => a + Number(b.read_count || 0), 0);
  const activeCount = list.filter((b) => b.status === 'running' || b.status === 'scheduled').length;
  const deliveryRate = pct(totalDelivered, totalSent);
  const readRate = pct(totalRead, totalDelivered || totalSent);

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>Broadcasts</h2>
          <p className="muted">{number ? <>Number: <strong>{number.label}</strong> · Send approved template campaigns to multiple contacts at once.</> : 'Select a WhatsApp number first.'}</p>
        </div>
        <button className="btn primary" onClick={() => setView('new')} disabled={!numberId}><Icon name="plus" size={15} /> New Broadcast</button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Delivery Rate</span>
            <strong className="kpi-val">{deliveryRate}%</strong>
            <small className="kpi-sub">{totalDelivered} of {totalSent} delivered</small>
          </div>
          <RingGauge percent={deliveryRate} />
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Read Rate</span>
            <strong className="kpi-val">{readRate}%</strong>
            <small className="kpi-sub ok-txt">{totalRead} messages read</small>
          </div>
          <RingGauge percent={readRate} />
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Total Campaigns</span>
            <strong className="kpi-val">{list.length}</strong>
            <small className="kpi-sub">{activeCount} running / scheduled</small>
          </div>
          <div className="kpi-bars" aria-hidden="true"><i style={{ height: '35%' }} /><i style={{ height: '60%' }} /><i style={{ height: '48%' }} /><i style={{ height: '84%' }} /><i style={{ height: '96%' }} /></div>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Messages Sent</span>
            <strong className="kpi-val">{totalSent}</strong>
            <small className="kpi-sub">~5 msg/sec auto-paced</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="broadcast" size={20} /></span>
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr><th>Campaign Name</th><th>Template</th><th>Status</th><th>Progress</th><th>Delivered</th><th>Read</th><th>Failed</th></tr></thead>
          <tbody>
            {list.map((b) => (
              <tr key={b.id} className="click" onClick={() => setView(b.id)}>
                <td><strong>{b.name}</strong><small className="block muted">{new Date(b.created_at).toLocaleString('en-IN')}</small></td>
                <td><span className="tagchip">{b.template_name}</span></td>
                <td><span className={`pill ${ST[b.status][0]}`}>{ST[b.status][1]}</span></td>
                <td><div className="bar"><i style={{ width: `${pct(b.sent + b.failed, b.total)}%` }} /></div><small className="muted">{b.sent}/{b.total} sent</small></td>
                <td><strong>{b.delivered}</strong></td><td><strong>{b.read_count}</strong></td><td>{b.failed ? <span className="bad-text">{b.failed}</span> : 0}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan="7" className="empty">No broadcast campaigns yet. Click "New Broadcast" to get started.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function NewBroadcast({ numberId, number, onBack, onCreated }) {
  const [tpls, setTpls] = useState([]);
  const [tags, setTags] = useState([]);
  const [name, setName] = useState('');
  const [tid, setTid] = useState('');
  const [vars, setVars] = useState([]);
  const [media, setMedia] = useState('');
  const [mode, setMode] = useState('all');
  const [pickTags, setPickTags] = useState([]);
  const [when, setWhen] = useState('');
  const [count, setCount] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api(`/templates?number_id=${numberId}`).then((r) => setTpls(r.filter((t) => t.status === 'APPROVED')));
    api('/contacts/tags').then(setTags);
  }, [numberId]);

  const t = tpls.find((x) => String(x.id) === String(tid));
  useEffect(() => { setVars(t ? Array.from({ length: t.var_count }, () => ({ type: 'field', field: 'name', value: '' })) : []); setMedia(''); }, [tid]); // eslint-disable-line
  const audience = { mode, tags: pickTags };

  useEffect(() => {
    const h = setTimeout(() => {
      api('/broadcasts/audience-count', { method: 'POST', body: { number_id: numberId, audience } }).then((r) => setCount(r.count)).catch(() => {});
    }, 250);
    return () => clearTimeout(h);
  }, [numberId, mode, pickTags.join('|')]); // eslint-disable-line

  const labels = vars.map((v) => (v.type === 'text' ? v.value || '…' : { name: '[Name]', phone: '[Phone]', email: '[Email]' }[v.field]));
  const setVar = (i, patch) => setVars(vars.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const needsMedia = t && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format);

  async function go(e) {
    e.preventDefault();
    if (!window.confirm(`Send "${t.name}" to ${count} contacts${when ? ' (scheduled)' : ' immediately'}?`)) return;
    setBusy(true); setErr('');
    try {
      const r = await api('/broadcasts', { method: 'POST', body: {
        number_id: numberId, name, template_id: t.id, audience, vars, header_media_url: media,
        scheduled_at: when ? new Date(when).toISOString() : null } });
      onCreated(r.id);
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  }

  return (
    <div className="page">
      <button className="btn small" onClick={onBack}><Icon name="back" size={14} /> Back</button>
      <h2 className="mt">New Broadcast</h2>
      <p className="muted">Number: <strong>{number?.label}</strong> · Only approved templates and active (non-opted-out) contacts are included.</p>
      <form className="panel" onSubmit={go}>
        <div className="form-grid">
          <label>Campaign Name (internal only)<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Festive Promo" required /></label>
          <label>Template
            <select value={tid} onChange={(e) => setTid(e.target.value)} required>
              <option value="">Select a template…</option>
              {tpls.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.language})</option>)}
            </select>
          </label>
        </div>
        {!tpls.length && <div className="notice bad mt">No approved templates found. Please sync templates from the Templates page first.</div>}

        {t && (
          <>
            <h4>Message Preview</h4>
            <div className="tpl-prev">{fill(t.body_text, labels)}</div>
            {needsMedia && <label className="mt">Public {t.header_format.toLowerCase()} URL (Header)<input value={media} onChange={(e) => setMedia(e.target.value)} placeholder="https://…" required /></label>}
            {vars.map((v, i) => (
              <div className="var-row" key={i}>
                <span>{'{{'}{i + 1}{'}}'}</span>
                <select value={v.type === 'text' ? 'text' : v.field} onChange={(e) => (e.target.value === 'text' ? setVar(i, { type: 'text' }) : setVar(i, { type: 'field', field: e.target.value }))}>
                  <option value="name">Contact Name</option><option value="phone">Phone Number</option><option value="email">Email Address</option><option value="text">Fixed Text</option>
                </select>
                {v.type === 'text' && <input placeholder="Text sent to all recipients" value={v.value} onChange={(e) => setVar(i, { value: e.target.value })} required />}
              </div>
            ))}
          </>
        )}

        <h4>Audience</h4>
        <div className="radio-row">
          <label className="check"><input type="radio" checked={mode === 'all'} onChange={() => setMode('all')} /> All Contacts</label>
          <label className="check"><input type="radio" checked={mode === 'tags'} onChange={() => setMode('tags')} /> Filter by Tags</label>
        </div>
        {mode === 'tags' && (
          <div className="tag-pick">
            {tags.map((tg) => (
              <button type="button" key={tg.id} className={pickTags.includes(tg.name) ? 'chip on' : 'chip'}
                onClick={() => setPickTags(pickTags.includes(tg.name) ? pickTags.filter((x) => x !== tg.name) : [...pickTags, tg.name])}>{tg.name} ({tg.count})</button>
            ))}
            {!tags.length && <span className="muted">No tags available yet. Add tags on the Contacts page.</span>}
          </div>
        )}
        <p className="count-line">{count === null ? '…' : <>Will send to <strong>{count}</strong> {count === 1 ? 'contact' : 'contacts'}</>}</p>

        <h4>Schedule</h4>
        <label>Schedule Time (leave empty to send immediately)<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>

        {err && <div className="error">{err}</div>}
        <div className="row-end"><button type="button" className="btn" onClick={onBack}>Cancel</button><button className="btn primary" disabled={busy || !t || !count}>{busy ? 'Creating…' : when ? 'Schedule Broadcast' : 'Send Now'}</button></div>
      </form>
    </div>
  );
}

function Detail({ id, onBack }) {
  const [d, setD] = useState(null);
  const [st, setSt] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => { setD(await api(`/broadcasts/${id}${st ? `?status=${st}` : ''}`)); }, [id, st]);
  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  async function act(path, method = 'POST') {
    setErr('');
    try { await api(`/broadcasts/${id}${path}`, { method }); if (method === 'DELETE') onBack(); else load(); }
    catch (e) { setErr(e.message); }
  }

  if (!d) return <div className="page"><div className="empty">Loading campaign…</div></div>;
  const b = d.broadcast;
  const pending = b.total - b.sent - b.failed;

  return (
    <div className="page wide-page">
      <button className="btn small" onClick={onBack}><Icon name="back" size={14} /> Back</button>
      <div className="row-between mt">
        <div>
          <h2>{b.name} <span className={`pill ${ST[b.status][0]}`}>{ST[b.status][1]}</span></h2>
          <p className="muted">Template: <strong>{b.template_name}</strong> ({b.language}){b.scheduled_at && b.status === 'scheduled' ? ` · Scheduled for ${new Date(b.scheduled_at).toLocaleString('en-IN')}` : ''}</p>
        </div>
        <div className="row-gap">
          {b.status === 'running' && <button className="btn" onClick={() => act('/pause')}>Pause</button>}
          {b.status === 'paused' && <button className="btn primary" onClick={() => act('/resume')}>Resume</button>}
          {['running', 'paused', 'scheduled'].includes(b.status) && <button className="btn danger" onClick={() => window.confirm('Cancel this broadcast? Remaining messages will not be sent.') && act('/cancel')}>Cancel</button>}
          {b.failed > 0 && <button className="btn" onClick={() => act('/retry-failed')}>Retry Failed</button>}
          {b.status !== 'running' && <button className="btn danger" onClick={() => window.confirm('Delete this broadcast campaign?') && act('', 'DELETE')}><Icon name="trash" size={14} /></button>}
        </div>
      </div>
      {err && <div className="error">{err}</div>}
      {b.status === 'paused' && <div className="notice bad">Broadcast is paused. If your access token expired, update it under WhatsApp Numbers and click Resume.</div>}

      <div className="stats">
        {[['Total', b.total], ['Sent', b.sent], ['Delivered', b.delivered], ['Read', b.read_count], ['Failed', b.failed], ['Remaining', pending]].map(([k, v]) => (
          <div key={k} className="stat"><strong>{v}</strong><span>{k}</span></div>
        ))}
      </div>
      <div className="bar big"><i style={{ width: `${pct(b.sent + b.failed, b.total)}%` }} /></div>
      <div className="tpl-prev">{b.body_text}</div>

      <div className="toolbar">
        <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="Filter by status">
          <option value="">All Recipients</option><option value="pending">Pending</option><option value="sent">Sent</option>
          <option value="delivered">Delivered</option><option value="read">Read</option><option value="failed">Failed</option>
        </select>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Phone</th><th>Status</th><th>Details</th></tr></thead>
          <tbody>
            {d.recipients.map((r) => (
              <tr key={r.id}><td>{r.name || '—'}</td><td>+{r.phone}</td><td><span className={`pill ${RST[r.status]}`}>{r.status}</span></td><td className="bad-text">{r.error_text}</td></tr>
            ))}
            {!d.recipients.length && <tr><td colSpan="4" className="empty">No recipients match this filter.</td></tr>}
          </tbody>
        </table>
      </div>
      {d.recipients.length >= 300 && <p className="muted small-note">Showing first 300 recipients (use the status filter above to narrow down).</p>}
    </div>
  );
}
