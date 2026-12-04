import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, mediaUrl } from './api.js';
import { Avatar, Icon, Ticks, contactTitle, dayLabel, listTime, timeShort } from './ui.jsx';
import NumberSwitcher from './NumberSwitcher.jsx';
import TemplatePicker from './TemplatePicker.jsx';

const windowOpen = (c) => !!c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < 864e5;

export default function Inbox({ numbers, numberId, setNumberId, socket, goNumbers, users, jump, onJumpDone, onRead }) {
  const [convs, setConvs] = useState([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [sel, setSel] = useState(null);
  const [showNew, setShowNew] = useState(false);
  const selRef = useRef(null);
  selRef.current = sel;

  const load = useCallback(async () => {
    if (!numberId) { setConvs([]); return; }
    const p = new URLSearchParams({ number_id: numberId });
    if (q) p.set('q', q);
    if (filter === 'unread') p.set('unread', '1');
    if (filter === 'mine') p.set('mine', '1');
    try { setConvs(await api(`/conversations?${p}`)); } catch { /* ignore */ }
  }, [numberId, q, filter]);

  useEffect(() => { setSel(null); setQ(''); }, [numberId]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  useEffect(() => {
    if (jump && jump.number_id === numberId) {
      setConvs((l) => [jump, ...l.filter((x) => x.id !== jump.id)]);
      setSel(jump.id);
      onJumpDone();
    }
  }, [jump, numberId]); // eslint-disable-line

  useEffect(() => {
    if (!socket) return undefined;
    const onNew = ({ conversation: c }) => {
      if (c.number_id !== numberId) return;
      const open = c.id === selRef.current;
      setConvs((list) => [open ? { ...c, unread_count: 0 } : c, ...list.filter((x) => x.id !== c.id)]);
    };
    socket.on('message:new', onNew);
    return () => socket.off('message:new', onNew);
  }, [socket, numberId]);

  const patchConv = (id, patch) => setConvs((l) => l.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const current = convs.find((c) => c.id === sel) || null;
  const assignee = (c) => users.find((u) => u.id === c.assigned_to);

  return (
    <div className={`inbox ${sel ? 'has-chat' : ''}`}>
      <aside className="list-pane">
        <div className="list-head">
          <NumberSwitcher numbers={numbers} activeId={numberId} onChange={setNumberId} onManage={goNumbers} />
          <button className="icon-btn" title="New Chat" onClick={() => setShowNew(true)} disabled={!numberId}><Icon name="plus" /></button>
        </div>
        <div className="search">
          <Icon name="search" size={16} />
          <input placeholder="Search by name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="chips">
          {[['all', 'All'], ['unread', 'Unread'], ['mine', 'Mine']].map(([k, label]) => (
            <button key={k} className={filter === k ? 'chip on' : 'chip'} onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>
        <div className="conv-list">
          {!numberId && <div className="empty">Add a WhatsApp number first to start receiving messages.</div>}
          {numberId && convs.length === 0 && <div className="empty">No conversations on this number yet. Incoming messages will appear here, or click + to start a new chat.</div>}
          {convs.map((c) => (
            <button key={c.id} className={`conv ${c.id === sel ? 'on' : ''}`} onClick={() => setSel(c.id)}>
              <Avatar name={contactTitle(c)} />
              <span className="conv-body">
                <span className="conv-top"><strong>{contactTitle(c)}</strong><time>{listTime(c.last_message_at)}</time></span>
                <span className="conv-bot">
                  <span className="conv-prev">{c.last_message_text || 'New conversation'}</span>
                  {assignee(c) && <span className="assignee" title={`Assigned to: ${assignee(c).name}`}>{assignee(c).name.split(' ')[0]}</span>}
                  {c.unread_count > 0 && <span className="badge">{c.unread_count}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>
      </aside>

      <section className="thread-pane">
        {current
          ? <Thread key={current.id} conv={current} number={numbers.find((n) => n.id === numberId)} socket={socket} users={users}
              onBack={() => setSel(null)} patchConv={patchConv} onRead={onRead} />
          : <div className="thread-empty"><Icon name="chat" size={44} /><p>Select a conversation</p><small>Replies are sent from the currently selected WhatsApp number.</small></div>}
      </section>

      {showNew && <NewChat numberId={numberId} number={numbers.find((n) => n.id === numberId)} onClose={() => setShowNew(false)}
        onCreated={(c) => { setConvs((l) => [c, ...l.filter((x) => x.id !== c.id)]); setSel(c.id); setShowNew(false); }} />}
    </div>
  );
}

function NewChat({ number, numberId, onClose, onCreated }) {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  async function go(e) {
    e.preventDefault();
    try { onCreated(await api('/conversations', { method: 'POST', body: { number_id: numberId, phone, name } })); }
    catch (e2) { setErr(e2.message); }
  }
  return (
    <div className="modal-back" onMouseDown={onClose}>
      <form className="modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={go}>
        <h3>New Chat</h3>
        <p className="muted">Messages will be sent from <strong>{number?.label}</strong>.</p>
        <label>Phone Number<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543210 or 919876543210" autoFocus required /></label>
        <label>Name (optional)<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Contact name" /></label>
        {err && <div className="error">{err}</div>}
        <div className="row-end"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">Start Chat</button></div>
      </form>
    </div>
  );
}

function Thread({ conv, number, socket, users, onBack, patchConv, onRead }) {
  const [msgs, setMsgs] = useState([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [replyTo, setReplyTo] = useState(null);
  const boxRef = useRef(null);
  const scrollMode = useRef('bottom');

  const markRead = useCallback(() => {
    api(`/conversations/${conv.id}/read`, { method: 'POST' }).then(() => onRead && onRead()).catch(() => {});
    patchConv(conv.id, { unread_count: 0 });
  }, [conv.id]); // eslint-disable-line

  useEffect(() => {
    let on = true;
    api(`/conversations/${conv.id}/messages`).then((r) => {
      if (!on) return;
      setMsgs(r.messages); setMore(r.has_more); setLoading(false); markRead();
    });
    return () => { on = false; };
  }, [conv.id]); // eslint-disable-line

  useEffect(() => {
    if (!socket) return undefined;
    const onNew = ({ message }) => {
      if (message.conversation_id !== conv.id) return;
      scrollMode.current = 'bottom';
      setMsgs((l) => (l.some((m) => m.id === message.id) ? l.map((m) => (m.id === message.id ? { ...l.find((x) => x.id === m.id), ...message } : m)) : [...l, message]));
      if (message.direction === 'in') markRead();
    };
    const onStatus = (s) => {
      if (s.conversation_id !== conv.id) return;
      setMsgs((l) => l.map((m) => (m.id === s.id ? { ...m, status: s.status, error_text: s.error_text } : m)));
    };
    socket.on('message:new', onNew);
    socket.on('message:status', onStatus);
    return () => { socket.off('message:new', onNew); socket.off('message:status', onStatus); };
  }, [socket, conv.id, markRead]);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (el && scrollMode.current === 'bottom') el.scrollTop = el.scrollHeight;
  }, [msgs]);

  async function older() {
    const el = boxRef.current; const prevH = el.scrollHeight;
    const r = await api(`/conversations/${conv.id}/messages?before=${msgs[0].id}`);
    scrollMode.current = 'keep';
    setMsgs((l) => [...r.messages, ...l]); setMore(r.has_more);
    requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - prevH; });
  }

  function added(m) {
    scrollMode.current = 'bottom';
    setMsgs((l) => (l.some((x) => x.id === m.id) ? l.map((x) => (x.id === m.id ? { ...x, ...m } : x)) : [...l, m]));
  }

  async function assign(e) {
    const v = e.target.value ? Number(e.target.value) : null;
    patchConv(conv.id, { assigned_to: v });
    api(`/conversations/${conv.id}`, { method: 'PATCH', body: { assigned_to: v } }).catch(() => {});
  }

  let lastDay = '';
  const open = windowOpen(conv);

  return (
    <div className="thread">
      <header className="thread-head">
        <button className="icon-btn back" onClick={onBack} aria-label="Back"><Icon name="back" /></button>
        <Avatar name={contactTitle(conv)} size={38} />
        <div className="thread-title">
          <strong>{contactTitle(conv)}{conv.opted_out ? <span className="pill bad optout">Opted Out</span> : null}</strong>
          <small>{conv.wa_id ? `+${conv.wa_id}` : 'No phone number (username)'} · {number?.label}</small>
        </div>
        <select className="assign" value={conv.assigned_to || ''} onChange={assign} title="Assigned agent" aria-label="Assign conversation">
          <option value="">Unassigned</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <span className={`pill ${open ? 'ok' : 'warn'}`}>{open ? '24h Window Open' : 'Window Closed'}</span>
      </header>

      <div className="msgs" ref={boxRef}>
        {more && <button className="btn small center" onClick={older}>Load older messages</button>}
        {loading && <div className="empty">Loading messages…</div>}
        {msgs.map((m) => {
          const day = dayLabel(m.created_at);
          const head = day !== lastDay ? day : null;
          lastDay = day;
          return (
            <React.Fragment key={m.id}>
              {head && <div className="day"><span>{head}</span></div>}
              <Bubble m={m} canReply={open && !!m.wamid} onReply={() => setReplyTo(m)} />
            </React.Fragment>
          );
        })}
      </div>

      <Composer conv={conv} number={number} open={open} replyTo={replyTo} clearReply={() => setReplyTo(null)} onSent={added} />
    </div>
  );
}

const snippet = (m) => m.body || ({ image: 'Photo', video: 'Video', audio: 'Audio', document: 'Document', sticker: 'Sticker' }[m.type] || '');

function Bubble({ m, canReply, onReply }) {
  const out = m.direction === 'out';
  const src = m.media_id ? mediaUrl(m.number_id, m.media_id) : null;
  const quoted = m.reply_to_wamid && (m.reply_body || m.reply_type);
  return (
    <div className={`bubble ${out ? 'out' : 'in'} ${m.status === 'failed' ? 'failed' : ''}`}>
      {canReply && <button className="reply-btn" onClick={onReply} title="Reply to this message" aria-label="Reply"><Icon name="reply" size={15} /></button>}
      {quoted && <div className="quote">{snippet({ body: m.reply_body, type: m.reply_type })}</div>}
      {src && m.type === 'image' && <a href={src} target="_blank" rel="noreferrer"><img className="media" src={src} alt={m.filename || 'image'} loading="lazy" /></a>}
      {src && m.type === 'sticker' && <img className="media sticker" src={src} alt="sticker" loading="lazy" />}
      {src && m.type === 'video' && <video className="media" src={src} controls preload="metadata" />}
      {src && m.type === 'audio' && <audio src={src} controls preload="none" />}
      {src && m.type === 'document' && <a className="doc" href={src} target="_blank" rel="noreferrer"><Icon name="file" size={22} /><span>{m.filename || 'Document'}</span></a>}
      {m.body && <p>{m.body}</p>}
      <span className="meta">
        <time>{timeShort(m.created_at)}</time>
        {out && <Ticks status={m.status} />}
      </span>
      {m.status === 'failed' && m.error_text && <span className="err-text">{m.error_text}</span>}
    </div>
  );
}

function Composer({ conv, number, open, replyTo, clearReply, onSent }) {
  const [txt, setTxt] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [quick, setQuick] = useState([]);
  const [showTpl, setShowTpl] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => { api('/quick-replies').then(setQuick).catch(() => {}); }, []);

  const matches = txt.startsWith('/') && !txt.includes(' ')
    ? quick.filter((x) => x.shortcut.startsWith(txt.slice(1).toLowerCase())).slice(0, 6) : [];

  async function send() {
    if ((!txt.trim() && !file) || busy) return;
    setBusy(true); setErr('');
    const fd = new FormData();
    fd.append('text', txt.trim());
    if (file) fd.append('file', file);
    if (replyTo) fd.append('reply_to', replyTo.id);
    try {
      const m = await api(`/conversations/${conv.id}/messages`, { method: 'POST', body: fd });
      onSent(replyTo ? { ...m, reply_body: replyTo.body, reply_type: replyTo.type } : m);
      setTxt(''); setFile(null); clearReply();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }

  return (
    <div className="composer">
      {!open && (
        <div className="tpl-note">
          No customer reply in the last 24 hours. Only approved templates can be sent right now.
          <button className="btn small primary" onClick={() => setShowTpl(true)}>Choose Template</button>
        </div>
      )}
      {replyTo && <div className="attached reply"><span>↩ {snippet(replyTo) || 'Message'}</span><button className="icon-btn" onClick={clearReply} aria-label="Remove reply"><Icon name="close" size={16} /></button></div>}
      {file && <div className="attached"><Icon name="file" size={16} /><span>{file.name}</span><button className="icon-btn" onClick={() => setFile(null)} aria-label="Remove attachment"><Icon name="close" size={16} /></button></div>}
      {err && <div className="error">{err}</div>}
      {matches.length > 0 && (
        <div className="quick-pop">
          {matches.map((x) => <button key={x.id} onClick={() => setTxt(x.body)}><strong>/{x.shortcut}</strong><span>{x.body}</span></button>)}
        </div>
      )}
      <div className="compose-row">
        <input ref={fileRef} type="file" hidden onChange={(e) => { setFile(e.target.files[0] || null); e.target.value = ''; }} />
        <button className="icon-btn" title="Attach file" onClick={() => fileRef.current.click()} disabled={!open}><Icon name="clip" /></button>
        <button className="icon-btn" title="Send template" onClick={() => setShowTpl(true)}><Icon name="template" /></button>
        <textarea rows={1} value={txt} disabled={!open}
          placeholder={open ? `Reply as ${number?.label || 'business'} (type / for quick replies)` : '24h window closed — send an approved template'}
          onChange={(e) => setTxt(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button className="send-btn" onClick={send} disabled={busy || !open || (!txt.trim() && !file)} aria-label="Send message"><Icon name="send" /></button>
      </div>
      {showTpl && <TemplatePicker conv={conv} number={number} onClose={() => setShowTpl(false)} onSent={(m) => { onSent(m); setShowTpl(false); }} />}
    </div>
  );
}
