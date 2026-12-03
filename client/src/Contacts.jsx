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
      setMsg({ ok: true, text: `${r.created} naye, ${r.updated} update, ${r.skipped} skip (galat number).` });
      load();
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
  }

  async function open(c) {
    try { onOpenChat(await api(`/contacts/${c.id}/open`, { method: 'POST' })); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  async function del(c) {
    if (!window.confirm(`${c.name || c.wa_id} delete karoge? Iske chat bhi hat jayenge.`)) return;
    await api(`/contacts/${c.id}`, { method: 'DELETE' }); load();
  }

  return (
    <div className="page wide-page">
      <div className="row-between">
        <div>
          <h2>Contacts</h2>
          <p className="muted">{number ? <>Number: <strong>{number.label}</strong> ke contacts ({data.total}).</> : 'Pehle number chuno.'}</p>
        </div>
        <div className="row-gap">
          <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={importCsv} />
          <button className="btn" onClick={() => fileRef.current.click()} disabled={!numberId}><Icon name="upload" size={15} /> CSV import</button>
          <button className="btn primary" onClick={() => setEdit({ phone: '', name: '', email: '', notes: '', tags: [] })} disabled={!numberId}><Icon name="plus" size={15} /> Naya contact</button>
        </div>
      </div>
      <p className="muted small-note">CSV columns: <code>phone, name, email, tags</code> (tags ko ; se alag karo). 10 digit number par India (91) code khud lag jata hai.</p>
      {msg && <div className={msg.ok ? 'notice ok' : 'notice bad'}>{msg.text}</div>}

      <div className="toolbar">
        <div className="search grow"><Icon name="search" size={16} /><input placeholder="Naam, number ya email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag filter">
          <option value="">Sab tags</option>
          {tags.map((t) => <option key={t.id} value={t.name}>{t.name} ({t.count})</option>)}
        </select>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr><th>Naam</th><th>Phone</th><th>Tags</th><th>Broadcast</th><th /></tr></thead>
          <tbody>
            {data.rows.map((c) => (
              <tr key={c.id}>
                <td><div className="cell-name"><Avatar name={c.name || c.wa_id || '?'} size={30} /><span>{c.name || '—'}<small>{c.email}</small></span></div></td>
                <td>{c.wa_id ? `+${c.wa_id}` : <span className="muted">username only</span>}</td>
                <td>{c.tags.map((t) => <span className="tagchip" key={t}>{t}</span>)}</td>
                <td>{c.opted_out ? <span className="pill bad">Opted out</span> : <span className="pill ok">Ok</span>}</td>
                <td className="acts">
                  <button className="btn small" onClick={() => open(c)} disabled={!c.wa_id}>Message</button>
                  <button className="icon-btn" onClick={() => setEdit({ ...c, phone: c.wa_id || '' })} title="Edit"><Icon name="edit" size={16} /></button>
                  <button className="icon-btn" onClick={() => del(c)} title="Delete"><Icon name="trash" size={16} /></button>
                </td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan="5" className="empty">Koi contact nahi. CSV import karo ya naya banao.</td></tr>}
          </tbody>
        </table>
      </div>
      {data.pages > 1 && (
        <div className="pager">
          <button className="btn small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Pichla</button>
          <span>{page} / {data.pages}</span>
          <button className="btn small" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Agla</button>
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
        <h3>{isNew ? 'Naya contact' : 'Contact edit'}</h3>
        <label>Phone<input value={f.phone} onChange={set('phone')} disabled={!isNew} required placeholder="9876543210" /></label>
        <label>Naam<input value={f.name} onChange={set('name')} /></label>
        <label>Email<input value={f.email} onChange={set('email')} /></label>
        <label>Tags (comma se alag)<input value={f.tags} onChange={set('tags')} placeholder="vip, delhi" /></label>
        <label>Notes<textarea rows={3} value={f.notes} onChange={set('notes')} /></label>
        {!isNew && (
          <label className="check"><input type="checkbox" checked={f.opted_out} onChange={(e) => setF({ ...f, opted_out: e.target.checked })} /> Broadcast na bhejo (opted out)</label>
        )}
        {err && <div className="error">{err}</div>}
        <div className="row-end"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
      </form>
    </div>
  );
}
