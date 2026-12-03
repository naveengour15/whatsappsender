import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';

export default function NumberSwitcher({ numbers, activeId, onChange, onManage }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const active = numbers.find((n) => n.id === activeId);

  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  if (!numbers.length) {
    return <button className="switcher empty" onClick={onManage}>Pehla number add karo</button>;
  }

  return (
    <div className="switcher-wrap" ref={ref}>
      <button className="switcher" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="switcher-text">
          <strong>{active?.label || 'Number chuno'}</strong>
          <small>{active?.display_phone || active?.phone_number_id}</small>
        </span>
        <Icon name="down" size={18} />
      </button>
      {open && (
        <div className="switcher-menu" role="listbox">
          {numbers.map((n) => (
            <button key={n.id} role="option" aria-selected={n.id === activeId}
              className={`switcher-item ${n.id === activeId ? 'on' : ''}`}
              onClick={() => { onChange(n.id); setOpen(false); }}>
              <span className="switcher-text">
                <strong>{n.label}</strong>
                <small>{n.display_phone || n.phone_number_id}{!n.is_active ? ' · band' : ''}</small>
              </span>
              {n.unread > 0 && <span className="badge">{n.unread}</span>}
            </button>
          ))}
          <button className="switcher-item manage" onClick={() => { setOpen(false); onManage(); }}>
            <Icon name="numbers" size={16} /> Numbers manage karo
          </button>
        </div>
      )}
    </div>
  );
}
