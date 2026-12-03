import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

const ST = { running: ['ok', 'Chal raha hai'], scheduled: ['warn', 'Scheduled'], paused: ['warn', 'Paused'], done: ['ok', 'Complete'], cancelled: ['bad', 'Cancelled'] };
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

  return (
    <div className="page wide-page">
      <div className="row-between">
        <div>
          <h2>Broadcasts</h2>
          <p className="muted">{number ? <>Number: <strong>{number.label}</strong>. Approved template bahut saare contacts ko ek saath bhejo.</> : 'Pehle number chuno.'}</p>
        </div>
        <button className="btn primary" onClick={() => setView('new')} disabled={!numberId}><Icon name="plus" size={15} /> Naya broadcast</button>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Naam</th><th>Template</th><th>Status</th><th>Progress</th><th>Delivered</th><th>Read</th><th>Failed</th></tr></thead>
          <tbody>
            {list.map((b) => (
              <tr key={b.id} className="click" onClick={() => setView(b.id)}>
                <td><strong>{b.name}</strong><small className="block muted">{new Date(b.created_at).toLocaleString('en-IN')}</small></td>
                <td>{b.template_name}</td>
                <td><span className={`pill ${ST[b.status][0]}`}>{ST[b.status][1]}</span></td>
                <td><div className="bar"><i style={{ width: `${pct(b.sent + b.failed, b.total)}%` }} /></div><small className="muted">{b.sent}/{b.total} bheje</small></td>
                <td>{b.delivered}</td><td>{b.read_count}</td><td>{b.failed ? <span className="bad-text">{b.failed}</span> : 0}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan="7" className="empty">Abhi koi broadcast nahi.</td></tr>}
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

  const labels = vars.map((v) => (v.type === 'text' ? v.value || '…' : { name: '[Naam]', phone: '[Phone]', email: '[Email]' }[v.field]));
  const setVar = (i, patch) => setVars(vars.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const needsMedia = t && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format);

  async function go(e) {
    e.preventDefault();
    if (!window.confirm(`${count} logon ko "${t.name}" template bheja jayega${when ? ' (schedule ke hisaab se)' : ' abhi'}. Pakka?`)) return;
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
      <button className="btn small" onClick={onBack}><Icon name="back" size={14} /> Wapas</button>
      <h2 className="mt">Naya broadcast</h2>
      <p className="muted">Number: <strong>{number?.label}</strong>. Sirf approved templates aur opted-out na hue contacts ko jayega.</p>
      <form className="panel" onSubmit={go}>
        <div className="form-grid">
          <label>Broadcast ka naam (sirf tumhare liye)<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <label>Template
            <select value={tid} onChange={(e) => setTid(e.target.value)} required>
              <option value="">Chuno…</option>
              {tpls.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.language})</option>)}
            </select>
          </label>
        </div>
        {!tpls.length && <div className="notice bad mt">Approved template nahi mila. Templates page pe sync karo.</div>}

        {t && (
          <>
            <h4>Message</h4>
            <div className="tpl-prev">{fill(t.body_text, labels)}</div>
            {needsMedia && <label className="mt">{t.header_format.toLowerCase()} ka public URL (header)<input value={media} onChange={(e) => setMedia(e.target.value)} placeholder="https://…" required /></label>}
            {vars.map((v, i) => (
              <div className="var-row" key={i}>
                <span>{'{{'}{i + 1}{'}}'}</span>
                <select value={v.type === 'text' ? 'text' : v.field} onChange={(e) => (e.target.value === 'text' ? setVar(i, { type: 'text' }) : setVar(i, { type: 'field', field: e.target.value }))}>
                  <option value="name">Contact ka naam</option><option value="phone">Phone number</option><option value="email">Email</option><option value="text">Fixed text</option>
                </select>
                {v.type === 'text' && <input placeholder="Sabko ye text jayega" value={v.value} onChange={(e) => setVar(i, { value: e.target.value })} required />}
              </div>
            ))}
          </>
        )}

        <h4>Kisko bhejna hai</h4>
        <div className="radio-row">
          <label className="check"><input type="radio" checked={mode === 'all'} onChange={() => setMode('all')} /> Sab contacts</label>
          <label className="check"><input type="radio" checked={mode === 'tags'} onChange={() => setMode('tags')} /> Tags se</label>
        </div>
        {mode === 'tags' && (
          <div className="tag-pick">
            {tags.map((tg) => (
              <button type="button" key={tg.id} className={pickTags.includes(tg.name) ? 'chip on' : 'chip'}
                onClick={() => setPickTags(pickTags.includes(tg.name) ? pickTags.filter((x) => x !== tg.name) : [...pickTags, tg.name])}>{tg.name} ({tg.count})</button>
            ))}
            {!tags.length && <span className="muted">Abhi koi tag nahi. Contacts me tag lagao.</span>}
          </div>
        )}
        <p className="count-line">{count === null ? '…' : <><strong>{count}</strong> contacts ko jayega</>}</p>

        <h4>Kab</h4>
        <label>Schedule (khali chhodo to abhi shuru)<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>

        {err && <div className="error">{err}</div>}
        <div className="row-end"><button type="button" className="btn" onClick={onBack}>Cancel</button><button className="btn primary" disabled={busy || !t || !count}>{busy ? 'Ban raha hai…' : when ? 'Schedule karo' : 'Abhi bhejo'}</button></div>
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

  if (!d) return <div className="page"><div className="empty">Load ho raha hai…</div></div>;
  const b = d.broadcast;
  const pending = b.total - b.sent - b.failed;

  return (
    <div className="page wide-page">
      <button className="btn small" onClick={onBack}><Icon name="back" size={14} /> Wapas</button>
      <div className="row-between mt">
        <div>
          <h2>{b.name} <span className={`pill ${ST[b.status][0]}`}>{ST[b.status][1]}</span></h2>
          <p className="muted">Template: <strong>{b.template_name}</strong> ({b.language}){b.scheduled_at && b.status === 'scheduled' ? ` · ${new Date(b.scheduled_at).toLocaleString('en-IN')} ko jayega` : ''}</p>
        </div>
        <div className="row-gap">
          {b.status === 'running' && <button className="btn" onClick={() => act('/pause')}>Pause</button>}
          {b.status === 'paused' && <button className="btn primary" onClick={() => act('/resume')}>Resume</button>}
          {['running', 'paused', 'scheduled'].includes(b.status) && <button className="btn danger" onClick={() => window.confirm('Broadcast cancel karoge? Bache hue msg nahi jayenge.') && act('/cancel')}>Cancel</button>}
          {b.failed > 0 && <button className="btn" onClick={() => act('/retry-failed')}>Failed dobara bhejo</button>}
          {b.status !== 'running' && <button className="btn danger" onClick={() => window.confirm('Ye broadcast delete karoge?') && act('', 'DELETE')}><Icon name="trash" size={14} /></button>}
        </div>
      </div>
      {err && <div className="error">{err}</div>}
      {b.status === 'paused' && <div className="notice bad">Broadcast paused hai. Agar token expire hua ho to Numbers page me naya token daalo, phir Resume karo.</div>}

      <div className="stats">
        {[['Total', b.total], ['Bheje', b.sent], ['Delivered', b.delivered], ['Read', b.read_count], ['Failed', b.failed], ['Baaki', pending]].map(([k, v]) => (
          <div key={k} className="stat"><strong>{v}</strong><span>{k}</span></div>
        ))}
      </div>
      <div className="bar big"><i style={{ width: `${pct(b.sent + b.failed, b.total)}%` }} /></div>
      <div className="tpl-prev">{b.body_text}</div>

      <div className="toolbar">
        <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="Status filter">
          <option value="">Sab recipients</option><option value="pending">Pending</option><option value="sent">Sent</option>
          <option value="delivered">Delivered</option><option value="read">Read</option><option value="failed">Failed</option>
        </select>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Naam</th><th>Phone</th><th>Status</th><th>Detail</th></tr></thead>
          <tbody>
            {d.recipients.map((r) => (
              <tr key={r.id}><td>{r.name || '—'}</td><td>+{r.phone}</td><td><span className={`pill ${RST[r.status]}`}>{r.status}</span></td><td className="bad-text">{r.error_text}</td></tr>
            ))}
            {!d.recipients.length && <tr><td colSpan="4" className="empty">Koi recipient nahi.</td></tr>}
          </tbody>
        </table>
      </div>
      {d.recipients.length >= 300 && <p className="muted small-note">Pehle 300 recipients dikh rahe hain (filter use karo).</p>}
    </div>
  );
}
