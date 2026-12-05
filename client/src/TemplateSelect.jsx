import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './ui.jsx';

export default function TemplateSelect({ templates, value, onChange, placeholder = 'Select a template…' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  const selected = templates.find((t) => String(t.id) === String(value)) || null;

  useEffect(() => {
    const h = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 10);
    else setQ('');
  }, [open]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return templates;
    return templates.filter((t) =>
      String(t.name || '').toLowerCase().includes(term)
      || String(t.language || '').toLowerCase().includes(term)
      || String(t.category || '').toLowerCase().includes(term)
      || String(t.body_text || '').toLowerCase().includes(term)
    );
  }, [templates, q]);

  return (
    <div className="tselect-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`tselect-btn ${open ? 'open' : ''} ${!selected ? 'placeholder' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="tselect-val">
          {selected ? (
            <>
              <strong>{selected.name}</strong>
              <span className="tselect-meta">
                ({selected.language})
                {selected.header_format && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(selected.header_format) ? ` · ${selected.header_format}` : ''}
                {selected.var_count ? ` · ${selected.var_count} var` : ''}
              </span>
            </>
          ) : (
            placeholder
          )}
        </span>
        <span className={`tselect-chev ${open ? 'rot' : ''}`}><Icon name="down" size={16} /></span>
      </button>

      {open && (
        <div className="tselect-menu" role="listbox">
          <div className="tselect-search">
            <Icon name="search" size={15} />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search template by name, language, or text…"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setOpen(false);
                if (e.key === 'Enter' && filtered.length === 1) {
                  e.preventDefault();
                  onChange(String(filtered[0].id));
                  setOpen(false);
                }
              }}
            />
            {q && (
              <button type="button" className="tselect-clear" onClick={() => setQ('')} aria-label="Clear search">
                <Icon name="close" size={13} />
              </button>
            )}
          </div>

          <div className="tselect-list">
            {filtered.map((t) => {
              const active = String(t.id) === String(value);
              const hasMedia = t.header_format && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format);
              return (
                <button
                  type="button"
                  key={t.id}
                  role="option"
                  aria-selected={active}
                  className={`tselect-item ${active ? 'on' : ''}`}
                  onClick={() => { onChange(String(t.id)); setOpen(false); }}
                >
                  <div className="tselect-item-top">
                    <strong>{t.name}</strong>
                    <div className="tselect-badges">
                      <span className="tagchip">{t.language}</span>
                      {hasMedia && <span className="pill ok">{t.header_format}</span>}
                      {t.var_count > 0 && <span className="tagchip">{t.var_count} var</span>}
                    </div>
                  </div>
                  {t.body_text && <span className="tselect-snip">{t.body_text}</span>}
                </button>
              );
            })}
            {!filtered.length && (
              <div className="tselect-empty">No templates match "{q}"</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
