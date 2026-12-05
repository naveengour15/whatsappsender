import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import HeaderMediaInput from './HeaderMediaInput.jsx';
import TemplateSelect from './TemplateSelect.jsx';

const fill = (body, params) => String(body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, i) => params[Number(i) - 1] || `{{${i}}}`);

export default function TemplatePicker({ conv, number, onClose, onSent }) {
  const [list, setList] = useState(null);
  const [tid, setTid] = useState('');
  const [params, setParams] = useState([]);
  const [media, setMedia] = useState('');
  const [mediaPreview, setMediaPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api(`/templates?number_id=${conv.number_id}`).then((r) => setList(r.filter((t) => t.status === 'APPROVED'))).catch((e) => setErr(e.message));
  }, [conv.number_id]);

  const t = list?.find((x) => String(x.id) === String(tid));
  useEffect(() => { setParams(t ? Array(t.var_count).fill('') : []); setMedia(''); }, [tid]); // eslint-disable-line
  const needsMedia = t && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format);

  async function send(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      onSent(await api(`/conversations/${conv.id}/template`, { method: 'POST', body: { template_id: t.id, params, header_media_url: media } }));
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  }

  return (
    <div className="modal-back" onMouseDown={onClose}>
      <form className="modal wide" onMouseDown={(e) => e.stopPropagation()} onSubmit={send}>
        <h3>Send Template</h3>
        <p className="muted">Will be sent from <strong>{number?.label}</strong>.</p>
        {list === null && !err && <div className="empty">Loading templates…</div>}
        {list && list.length === 0 && <div className="notice bad">No approved templates found for this number. Sync templates from the Templates page first.</div>}
        {list && list.length > 0 && (
          <div className="field-block">
            <span className="field-label">Template</span>
            <TemplateSelect templates={list} value={tid} onChange={setTid} placeholder="Search & select a template…" />
          </div>
        )}
        {t && (
          <>
            {t.header_text && <div className="tpl-prev head">{t.header_text}</div>}
            <div className="tpl-prev">
              {needsMedia && t.header_format === 'IMAGE' && mediaPreview && (
                <img className="tpl-prev-img" src={mediaPreview} alt="Header preview" />
              )}
              {fill(t.body_text, params)}
            </div>
            {t.footer_text && <div className="tpl-foot">{t.footer_text}</div>}
            {params.map((p, i) => (
              <label key={i}>Variable {'{{'}{i + 1}{'}}'}
                <input value={p} onChange={(e) => setParams(params.map((x, j) => (j === i ? e.target.value : x)))} required />
              </label>
            ))}
            {needsMedia && (
              <HeaderMediaInput
                numberId={conv.number_id}
                format={t.header_format}
                value={media}
                onChange={setMedia}
                onPreview={setMediaPreview}
              />
            )}
          </>
        )}
        {err && <div className="error">{err}</div>}
        <div className="row-end"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!t || busy || (needsMedia && !media)}>{busy ? 'Sending…' : 'Send Template'}</button></div>
      </form>
    </div>
  );
}
