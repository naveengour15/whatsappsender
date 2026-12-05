import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

const ACCEPT = {
  IMAGE: 'image/jpeg,image/png,.jpg,.jpeg,.png',
  VIDEO: 'video/mp4,.mp4',
  DOCUMENT: '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt',
};

const HINT = {
  IMAGE: 'JPG or PNG image (max 5 MB) — uploaded directly to Meta',
  VIDEO: 'MP4 video (max 16 MB) — uploaded directly to Meta',
  DOCUMENT: 'PDF or document (max 16 MB) — uploaded directly to Meta',
};

export default function HeaderMediaInput({ numberId, format, value, onChange, onPreview }) {
  const [mode, setMode] = useState('upload'); // 'upload' | 'url'
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [meta, setMeta] = useState(null); // { filename, size, previewUrl }
  const inputRef = useRef(null);

  useEffect(() => {
    // Reset local preview when template/format changes and value is cleared
    if (!value) {
      if (meta?.previewUrl) URL.revokeObjectURL(meta.previewUrl);
      setMeta(null);
      setErr('');
      if (onPreview) onPreview(null);
    }
  }, [value]); // eslint-disable-line

  useEffect(() => () => { if (meta?.previewUrl) URL.revokeObjectURL(meta.previewUrl); }, [meta?.previewUrl]);

  async function handleFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true); setErr('');
    try {
      const fd = new FormData();
      fd.append('file', f);
      fd.append('number_id', numberId);
      fd.append('header_format', format);
      const r = await api('/broadcasts/upload-header-media', { method: 'POST', body: fd });
      const previewUrl = format === 'IMAGE' ? URL.createObjectURL(f) : null;
      if (meta?.previewUrl) URL.revokeObjectURL(meta.previewUrl);
      setMeta({ filename: r.filename, size: r.size, previewUrl });
      onChange(r.media_ref);
      if (onPreview) onPreview(previewUrl);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  function clearMedia() {
    if (meta?.previewUrl) URL.revokeObjectURL(meta.previewUrl);
    setMeta(null);
    setErr('');
    onChange('');
    if (onPreview) onPreview(null);
  }

  function switchMode(next) {
    setMode(next);
    clearMedia();
  }

  const label = format === 'IMAGE' ? 'Image' : format === 'VIDEO' ? 'Video' : 'Document';

  return (
    <div className="hmedia-box mt">
      <div className="row-between">
        <span className="hmedia-title">Header {label} *</span>
        <div className="seg-toggle">
          <button type="button" className={mode === 'upload' ? 'on' : ''} onClick={() => switchMode('upload')}>Upload from PC</button>
          <button type="button" className={mode === 'url' ? 'on' : ''} onClick={() => switchMode('url')}>Public URL</button>
        </div>
      </div>

      {mode === 'upload' ? (
        <div className="mt">
          <input ref={inputRef} type="file" accept={ACCEPT[format] || '*/*'} hidden onChange={handleFile} />
          {!value ? (
            <div className="upload-zone compact" onClick={() => !busy && inputRef.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && !busy && inputRef.current?.click()}>
              <span className="upload-ic"><Icon name="upload" size={20} /></span>
              <div>
                <strong>{busy ? `Uploading ${label.toLowerCase()} to Meta…` : `Click to upload ${label} from your computer`}</strong>
                <small className="muted block">{HINT[format] || 'Uploaded directly to Meta WhatsApp API'}</small>
              </div>
            </div>
          ) : (
            <div className="hmedia-uploaded">
              {meta?.previewUrl ? (
                <img className="hmedia-thumb" src={meta.previewUrl} alt={meta.filename} />
              ) : (
                <span className="upload-ic"><Icon name="file" size={20} /></span>
              )}
              <div className="hmedia-info">
                <strong>{meta?.filename || `${label} uploaded`}</strong>
                <div className="row-gap" style={{ marginTop: 4 }}>
                  <span className="pill ok">Uploaded to Meta</span>
                  {meta?.size ? <small className="muted">{(meta.size / 1024).toFixed(0)} KB</small> : null}
                </div>
              </div>
              <div className="row-gap">
                <button type="button" className="btn small" onClick={() => inputRef.current?.click()} disabled={busy}>Replace</button>
                <button type="button" className="act-btn del" onClick={clearMedia} title="Remove"><Icon name="trash" size={14} /></button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="mt">
          <input
            value={value}
            onChange={(e) => { onChange(e.target.value); if (onPreview) onPreview(format === 'IMAGE' ? e.target.value : null); }}
            placeholder={`https://example.com/${format === 'IMAGE' ? 'banner.jpg' : format === 'VIDEO' ? 'promo.mp4' : 'brochure.pdf'}`}
            required
          />
        </div>
      )}

      {err && <div className="error mt">{err}</div>}
    </div>
  );
}
