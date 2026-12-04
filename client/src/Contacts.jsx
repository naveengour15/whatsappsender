import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon } from './ui.jsx';

export default function Contacts({ numberId, number, onOpenChat }) {
  const [data, setData] = useState({ rows: [], total: 0, page: 1, pages: 1 });
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [tags, setTags] = useState([]);
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState(null);
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    if (!numberId) return;
    const p = new URLSearchParams({ number_id: numberId, page });
    if (q) p.set('q', q);
    if (tag) p.set('tag', tag);
    setData(await api(`/contacts?${p}`));
    setTags(await api('/contacts/tags'));
  }, [numberId, q, tag, page]);

  useEffect(() => { setPage(1); }, [numberId, q, tag]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  async function importCsv(e) {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const fd = new FormData(); fd.append('file', f); fd.append('number_id', numberId);
    try {
      const r = await api('/contacts/import', { method: 'POST', body: fd });
      setMsg({ ok: true, text: `${r.created} created, ${r.updated} updated, ${r.skipped} skipped (invalid phone).` });
      load();
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
  }

  async function open(c) {
    try { onOpenChat(await api(`/contacts/${c.id}/open`, { method: 'POST' })); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  async function del(c) {
    if (!window.confirm(`Delete "${c.name || c.wa_id}"? All associated conversations will also be removed.`)) return;
    await api(`/contacts/${c.id}`, { method: 'DELETE' }); load();
  }

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>Contacts</h2>
          <p className="muted">{number ? <>Number: <strong>{number.label}</strong> · {data.total} contacts · {tags.length} tags</> : 'Select a WhatsApp number first.'}</p>
        </div>
        <div className="row-gap">
          <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={importCsv} />
          <button className="btn" onClick={() => fileRef.current.click()} disabled={!numberId}><Icon name="upload" size={15} /> Import CSV</button>
          <button className="btn primary" onClick={() => setEdit({ phone: '', name: '', email: '', notes: '', tags: [] })} disabled={!numberId}><Icon name="plus" size={15} /> New Contact</button>
        </div>
      </div>

      <p className="muted small-note">CSV columns: <code>phone, name, email, tags</code> (separate multiple tags with <code>;</code>). 10-digit numbers automatically get the default country code (91).</p>
      {msg && <div className={msg.ok ? 'notice ok' : 'notice bad'}>{msg.text}</div>}

      <div className="toolbar">
        <div className="search grow"><Icon name="search" size={16} /><input placeholder="Search by name, phone, or email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Filter by tag">
          <option value="">All Tags ({tags.length})</option>
          {tags.map((t) => <option key={t.id} value={t.name}>{t.name} ({t.count})</option>)}
        </select>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Phone</th><th>Tags</th><th>Broadcast Status</th><th className="acts">Actions</th></tr></thead>
          <tbody>
            {data.rows.map((c) => (
              <tr key={c.id}>
                <td><div className="cell-name"><Avatar name={c.name || c.wa_id || '?'} size={34} /><span><strong>{c.name || '—'}</strong><small>{c.email}</small></span></div></td>
                <td>{c.wa_id ? `+${c.wa_id}` : <span className="muted">Username only</span>}</td>
                <td>{c.tags.map((t) => <span className="tagchip" key={t}>{t}</span>)}</td>
                <td>{c.opted_out ? <span className="pill bad">Opted Out</span> : <span className="pill ok">Subscribed</span>}</td>
                <td className="acts">
                  <div className="acts-group">
                    <button className="act-msg" onClick={() => open(c)} disabled={!c.wa_id}><Icon name="chat" size={14} /> Message</button>
                    <button className="act-btn edit" onClick={() => setEdit({ ...c, phone: c.wa_id || '' })} title="Edit contact" aria-label="Edit contact"><Icon name="edit" size={15} /></button>
                    <button className="act-btn del" onClick={() => del(c)} title="Delete contact" aria-label="Delete contact"><Icon name="trash" size={15} /></button>
                  </div>
                </td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan="5" className="empty">No contacts found. Import a CSV or create a new contact.</td></tr>}
          </tbody>
        </table>
      </div>
      {data.pages > 1 && (
        <div className="pager">
          <button className="btn small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {data.pages}</span>
          <button className="btn small" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}

      {edit && <ContactForm numberId={numberId} c={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}

function ContactForm({ numberId, c, onClose, onSaved }) {
  const isNew = !c.id;
  const [f, setF] = useState({ phone: c.phone, name: c.name || '', email: c.email || '', notes: c.notes || '', tags: (c.tags || []).join(', '), opted_out: !!c.opted_out });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    const tags = f.tags.split(',').map((x) => x.trim()).filter(Boolean);
    try {
      if (isNew) await api('/contacts', { method: 'POST', body: { number_id: numberId, phone: f.phone, name: f.name, email: f.email, notes: f.notes, tags } });
      else await api(`/contacts/${c.id}`, { method: 'PATCH', body: { name: f.name, email: f.email, notes: f.notes, tags, opted_out: f.opted_out } });
      onSaved();
    } catch (e2) { setErr(e2.message); }
  }

  return (
    <div className="modal-back" onMouseDown={onClose}>
      <form className="modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={save}>
        <h3>{isNew ? 'New Contact' : 'Edit Contact'}</h3>
        <label>Phone Number<input value={f.phone} onChange={set('phone')} disabled={!isNew} required placeholder="9876543210" /></label>
        <label>Full Name<input value={f.name} onChange={set('name')} placeholder="John Doe" /></label>
        <label>Email Address<input value={f.email} onChange={set('email')} placeholder="john@example.com" /></label>
        <label>Tags (comma separated)<input value={f.tags} onChange={set('tags')} placeholder="vip, delhi" /></label>
        <label>Notes<textarea rows={3} value={f.notes} onChange={set('notes')} placeholder="Add internal notes…" /></label>
        {!isNew && (
          <label className="check"><input type="checkbox" checked={f.opted_out} onChange={(e) => setF({ ...f, opted_out: e.target.checked })} /> Exclude from broadcasts (Opted Out)</label>
        )}
        {err && <div className="error">{err}</div>}
        <div className="row-end"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">Save Contact</button></div>
      </form>
    </div>
  );
}
