import React, { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getToken, setToken } from './api.js';
import { Icon } from './ui.jsx';
import Login from './Login.jsx';
import Inbox from './Inbox.jsx';
import Numbers from './Numbers.jsx';
import Contacts from './Contacts.jsx';
import Templates from './Templates.jsx';
import Broadcasts from './Broadcasts.jsx';
import Settings from './Settings.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!getToken());

  useEffect(() => {
    if (!getToken()) return;
    api('/auth/me').then(setUser).catch(() => setToken('')).finally(() => setReady(true));
  }, []);

  if (!ready) return <div className="boot">Load ho raha hai…</div>;
  if (!user) return <Login onDone={setUser} />;
  return <Shell user={user} onLogout={() => { setToken(''); setUser(null); }} />;
}

const NAV = [
  ['inbox', 'Inbox', 'chat'],
  ['contacts', 'Contacts', 'contacts'],
  ['templates', 'Templates', 'template'],
  ['broadcasts', 'Broadcasts', 'broadcast'],
  ['numbers', 'Numbers', 'numbers'],
  ['settings', 'Settings', 'settings'],
];

function Shell({ user, onLogout }) {
  const [page, setPage] = useState('inbox');
  const [numbers, setNumbers] = useState([]);
  const [users, setUsers] = useState([]);
  const [jump, setJump] = useState(null);
  const [numberId, setNumberIdState] = useState(() => Number(localStorage.getItem('fsr_number')) || null);
  const [socket, setSocket] = useState(null);

  const refreshNumbers = useCallback(() => api('/numbers').then(setNumbers).catch(() => {}), []);
  const reload = useCallback(async () => {
    const list = await api('/numbers');
    setNumbers(list);
    setNumberIdState((cur) => (list.some((n) => n.id === cur) ? cur : list[0]?.id || null));
  }, []);
  const loadUsers = useCallback(() => api('/users').then(setUsers).catch(() => {}), []);

  const setNumberId = (id) => { localStorage.setItem('fsr_number', id); setNumberIdState(id); };

  useEffect(() => { reload(); loadUsers(); }, [reload, loadUsers]);

  useEffect(() => {
    const s = io({ auth: { token: getToken() } });
    setSocket(s);
    return () => s.disconnect();
  }, []);

  // Doosre numbers ke unread badge live update
  useEffect(() => {
    if (!socket) return undefined;
    const onNew = ({ message }) => {
      if (message.direction !== 'in') return;
      setNumbers((l) => l.map((n) => (n.id === message.number_id ? { ...n, unread: n.unread + 1 } : n)));
    };
    socket.on('message:new', onNew);
    return () => socket.off('message:new', onNew);
  }, [socket]);

  useEffect(() => {
    const t = setInterval(refreshNumbers, 30000);
    return () => clearInterval(t);
  }, [refreshNumbers]);

  const number = numbers.find((n) => n.id === numberId);
  const totalUnread = numbers.reduce((a, n) => a + n.unread, 0);
  const isAdmin = user.role === 'admin';

  function openChat(conv) {
    if (conv.number_id !== numberId) setNumberId(conv.number_id);
    setJump(conv);
    setPage('inbox');
  }

  return (
    <div className="shell">
      <nav className="rail">
        <div className="rail-logo" title="FSR WhatsApp Sender">FSR</div>
        {NAV.map(([key, label, icon]) => (
          <button key={key} className={page === key ? 'rail-btn on' : 'rail-btn'} onClick={() => setPage(key)} title={label} aria-label={label}>
            <Icon name={icon} size={22} />
            {key === 'inbox' && totalUnread > 0 && <span className="rail-dot" />}
          </button>
        ))}
        <div className="rail-space" />
        <button className="rail-btn" onClick={onLogout} title={`${user.name} - logout`} aria-label="Logout"><Icon name="out" size={22} /></button>
      </nav>
      <main className="main">
        {page !== 'inbox' && page !== 'numbers' && page !== 'settings' && numbers.length > 1 && (
          <div className="page-switch">
            {numbers.map((n) => (
              <button key={n.id} className={n.id === numberId ? 'chip on' : 'chip'} onClick={() => setNumberId(n.id)}>{n.label}</button>
            ))}
          </div>
        )}
        {page === 'inbox' && <Inbox numbers={numbers} numberId={numberId} setNumberId={setNumberId} socket={socket} users={users}
          goNumbers={() => setPage('numbers')} jump={jump} onJumpDone={() => setJump(null)} onRead={refreshNumbers} />}
        {page === 'contacts' && <Contacts numberId={numberId} number={number} onOpenChat={openChat} />}
        {page === 'templates' && <Templates numberId={numberId} number={number} isAdmin={isAdmin} />}
        {page === 'broadcasts' && <Broadcasts numberId={numberId} number={number} />}
        {page === 'numbers' && <Numbers numbers={numbers} isAdmin={isAdmin} reload={reload} onAdded={(id) => setNumberId(id)} />}
        {page === 'settings' && <Settings me={user} isAdmin={isAdmin} onUsersChanged={loadUsers} />}
      </main>
    </div>
  );
}
