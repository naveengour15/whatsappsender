import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

export default function Settings({ me, isAdmin, onUsersChanged }) {
  return (
    <div className="page">
      <h2>Settings</h2>
      <QuickReplies />
      <Tags />
      {isAdmin ? <Team me={me} onChanged={onUsersChanged} /> : <p className="muted mt">Team members sirf admin manage kar sakta hai.</p>}
    </div>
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
      <h3>Quick replies</h3>
      <p className="muted">Chat me <code>/</code> likhke shortcut dabao, poora msg aa jayega.</p>
      <form className="qr-form" onSubmit={add}>
        <input placeholder="shortcut (jaise hello)" value={f.shortcut} onChange={(e) => setF({ ...f, shortcut: e.target.value })} required />
        <input placeholder="Pura message" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required />
        <button className="btn primary">Add</button>
      </form>
      {err && <div className="error">{err}</div>}
      {list.map((x) => (
        <div className="list-row" key={x.id}>
          <strong>/{x.shortcut}</strong><span>{x.body}</span>
          <button className="icon-btn" onClick={() => api(`/quick-replies/${x.id}`, { method: 'DELETE' }).then(load)} title="Delete"><Icon name="trash" size={16} /></button>
        </div>
      ))}
      {!list.length && <div className="empty">Abhi koi quick reply nahi.</div>}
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
      <p className="muted">Tags contact edit ya CSV import se bante hain. Yahan se hata sakte ho (contacts delete nahi honge).</p>
      <div className="tag-pick">
        {tags.map((t) => (
          <span className="tagchip big" key={t.id}>{t.name} ({t.count})
            <button onClick={() => window.confirm(`"${t.name}" tag hata dein?`) && api(`/contacts/tags/${t.id}`, { method: 'DELETE' }).then(load)} aria-label="Tag hatao"><Icon name="close" size={13} /></button>
          </span>
        ))}
        {!tags.length && <span className="muted">Abhi koi tag nahi.</span>}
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
    const p = window.prompt(`${u.name} ka naya password (6+ character):`);
    if (!p) return;
    try { await api(`/users/${u.id}`, { method: 'PATCH', body: { password: p } }); window.alert('Password badal gaya.'); } catch (e) { window.alert(e.message); }
  }
  async function role(u) {
    try { await api(`/users/${u.id}`, { method: 'PATCH', body: { role: u.role === 'admin' ? 'agent' : 'admin' } }); load(); } catch (e) { window.alert(e.message); }
  }
  async function del(u) {
    if (!window.confirm(`${u.name} ko hata dein?`)) return;
    try { await api(`/users/${u.id}`, { method: 'DELETE' }); load(); } catch (e) { window.alert(e.message); }
  }

  return (
    <div className="panel">
      <h3>Team</h3>
      <p className="muted">Admin numbers aur templates manage kar sakta hai. Agent sirf inbox, contacts aur broadcast use karta hai.</p>
      <form className="form-grid" onSubmit={add}>
        <label>Naam<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        <label>Email<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
        <label>Password<input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={6} autoComplete="new-password" /></label>
        <label>Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="agent">Agent</option><option value="admin">Admin</option></select></label>
        <div className="wide row-end"><button className="btn primary">Member add karo</button></div>
      </form>
      {err && <div className="error">{err}</div>}
      {users.map((u) => (
        <div className="list-row" key={u.id}>
          <strong>{u.name}{u.id === me.id ? ' (tum)' : ''}</strong><span>{u.email}</span>
          <span className={`pill ${u.role === 'admin' ? 'ok' : 'warn'}`}>{u.role}</span>
          <div className="row-gap">
            <button className="btn small" onClick={() => pw(u)}>Password</button>
            {u.id !== me.id && <button className="btn small" onClick={() => role(u)}>{u.role === 'admin' ? 'Agent banao' : 'Admin banao'}</button>}
            {u.id !== me.id && <button className="icon-btn" onClick={() => del(u)} title="Hatao"><Icon name="trash" size={16} /></button>}
          </div>
        </div>
      ))}
    </div>
  );
}
