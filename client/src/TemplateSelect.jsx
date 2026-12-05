import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './ui.jsx';

export default function TemplateSelect({ templates, value, onChange, placeholder = 'Select a template…' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState(null);
  const wrapRef = useRef(null);
  const menuRef = useRef(null);
  const inputRef = useRef(null);

  const selected = templates.find((t) => String(t.id) === String(value)) || null;

  const updatePos = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom;
    const menuMaxH = 330;
    const flipUp = spaceBelow < 220 && r.top > spaceBelow;
    setPos({
      left: r.left,
      width: r.width,
      top: flipUp ? undefined : r.bottom + 6,
      bottom: flipUp ? window.innerHeight - r.top + 6 : undefined,
      maxHeight: Math.min(menuMaxH, flipUp ? r.top - 16 : spaceBelow - 16),
    });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    updatePos();
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onScrollOrResize = () => updatePos();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    const t = setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) setQ('');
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

      {open && pos && createPortal(
        <div
          ref={menuRef}
          className="tselect-menu portal"
          role="listbox"
          style={{
            position: 'fixed',
            left: `${pos.left}px`,
            width: `${pos.width}px`,
            top: pos.top !== undefined ? `${pos.top}px` : undefined,
            bottom: pos.bottom !== undefined ? `${pos.bottom}px` : undefined,
            zIndex: 9999,
          }}
        >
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

          <div className="tselect-list" style={{ maxHeight: `${Math.max(140, pos.maxHeight - 48)}px` }}>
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
        </div>,
        document.body
      )}
    </div>
  );
}
