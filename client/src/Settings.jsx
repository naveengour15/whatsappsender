import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

export default function Settings({ me, isAdmin, onUsersChanged }) {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Settings</h2>
          <p className="muted">Manage quick replies, contact tags, and team access permissions.</p>
        </div>
      </div>
      <QuickReplies />
      <Tags />
      {isAdmin ? <Team me={me} onChanged={onUsersChanged} /> : <p className="muted mt">Only workspace admins can manage team members.</p>}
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
