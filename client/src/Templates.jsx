import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { Icon, RingGauge } from './ui.jsx';

const STATUS = { APPROVED: 'ok', PENDING: 'warn', REJECTED: 'bad', PAUSED: 'warn', DISABLED: 'bad' };

const LANGS = [
  ['en', 'English (en)'],
  ['en_US', 'English US (en_US)'],
  ['hi', 'Hindi (hi)'],
  ['mr', 'Marathi (mr)'],
  ['gu', 'Gujarati (gu)'],
  ['ta', 'Tamil (ta)'],
  ['te', 'Telugu (te)'],
  ['kn', 'Kannada (kn)'],
  ['bn', 'Bengali (bn)'],
];

const SAMPLE_ACCEPT = {
  IMAGE: 'image/jpeg,image/png,.jpg,.jpeg,.png',
  VIDEO: 'video/mp4,.mp4',
  DOCUMENT: 'application/pdf,.pdf',
};

const BLANK_FORM = {
  name: '',
  language: 'en',
  category: 'MARKETING',
  header_format: 'NONE',
  header_text: '',
  header_example: '',
  header_handle: '',
  header_filename: '',
  header_preview_url: '',
  body: '',
  examples: [],
  footer: '',
  buttons: [],
  auth_add_security: true,
  auth_expiry_minutes: 10,
  auth_button_text: 'Copy Code',
};

function sanitizeTplName(v) {
  return String(v || '')
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 120);
}

function extractVarCount(text) {
  const idx = [...String(text || '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return idx.length ? Math.max(...idx) : 0;
}

function renderSampleBody(body, examples) {
  return String(body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => {
    const val = examples[Number(n) - 1];
    return val && val.trim() ? val : `{{${n}}}`;
  });
}

function parseButtonsJson(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

export default function Templates({ numberId, number, isAdmin, socket, apiPrefix = '/templates', embedded = false }) {
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState(false);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [form, setForm] = useState(BLANK_FORM);
  const [showForm, setShowForm] = useState(false);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [headerFilter, setHeaderFilter] = useState('');
  const [langFilter, setLangFilter] = useState('');
  const [sortBy, setSortBy] = useState('newest');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [previewTpl, setPreviewTpl] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const bodyRef = useRef(null);
  const fileRef = useRef(null);
  const listTopRef = useRef(null);

  const load = useCallback(async () => {
    if (!numberId) { setList([]); return; }
    try {
      setList(await api(`${apiPrefix}?number_id=${numberId}`));
    } catch { /* ignore */ }
  }, [numberId, apiPrefix]);

  useEffect(() => { load(); }, [load]);

  // Live auto-refresh when Meta webhook updates template status (PENDING -> APPROVED/REJECTED)
  useEffect(() => {
    if (!socket) return undefined;
    const onUpdate = (ev) => {
      if (!numberId || Number(ev.number_id) === Number(numberId)) load();
    };
    socket.on('template:update', onUpdate);
    return () => socket.off('template:update', onUpdate);
  }, [socket, numberId, load]);

  const varCount = useMemo(() => extractVarCount(form.body), [form.body]);
  const headerHasVar = form.header_format === 'TEXT' && /\{\{\s*1\s*\}\}/.test(form.header_text || '');

  useEffect(() => {
    setForm((cur) => {
      if (cur.examples.length === varCount) return cur;
      const next = Array.from({ length: varCount }, (_, i) => cur.examples[i] || '');
      return { ...cur, examples: next };
    });
  }, [varCount]);

  async function sync() {
    if (!numberId) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api(`${apiPrefix}/sync`, { method: 'POST', body: { number_id: numberId } });
      setMsg({ ok: true, text: `Synced ${r.count} template(s) from Meta.` });
      await load();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false);
  }

  async function uploadSampleFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !numberId) return;
    setSampleBusy(true); setMsg(null);
    try {
      const fd = new FormData();
      fd.append('number_id', String(numberId));
      fd.append('header_format', form.header_format);
      fd.append('file', file);
      const r = await api(`${apiPrefix}/upload-sample`, { method: 'POST', body: fd });
      if (form.header_preview_url) URL.revokeObjectURL(form.header_preview_url);
      const previewUrl = form.header_format === 'IMAGE' ? URL.createObjectURL(file) : '';
      setForm((cur) => ({
        ...cur,
        header_handle: r.handle,
        header_filename: r.filename || file.name,
        header_preview_url: previewUrl,
      }));
      setMsg({ ok: true, text: `Sample ${form.header_format.toLowerCase()} uploaded to Meta (${r.filename || file.name}). Ready to submit!` });
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setSampleBusy(false);
  }

  function insertBodyToken(before, after = '') {
    const el = bodyRef.current;
    if (!el) {
      setForm((cur) => ({ ...cur, body: `${cur.body}${before}${after}` }));
      return;
    }
    const start = el.selectionStart ?? form.body.length;
    const end = el.selectionEnd ?? form.body.length;
    const sel = form.body.slice(start, end);
    const nextBody = form.body.slice(0, start) + before + sel + after + form.body.slice(end);
    setForm((cur) => ({ ...cur, body: nextBody }));
    setTimeout(() => {
      el.focus();
      const pos = start + before.length + sel.length + after.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  }

  function addVariable() {
    const nextNum = varCount + 1;
    insertBodyToken(`{{${nextNum}}}`);
  }

  function addButton(type) {
    if (form.buttons.length >= 6) return;
    const blankBtn = type === 'QUICK_REPLY'
      ? { type: 'QUICK_REPLY', text: '' }
      : type === 'URL'
        ? { type: 'URL', text: 'Visit Website', url: 'https://' }
        : type === 'PHONE_NUMBER'
          ? { type: 'PHONE_NUMBER', text: 'Call Us', phone_number: '+91' }
          : { type: 'COPY_CODE', example: 'SAVE20' };
    setForm((cur) => ({ ...cur, buttons: [...cur.buttons, blankBtn] }));
  }

  function updateButton(idx, patch) {
    setForm((cur) => ({
      ...cur,
      buttons: cur.buttons.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    }));
  }

  function removeButton(idx) {
    setForm((cur) => ({ ...cur, buttons: cur.buttons.filter((_, i) => i !== idx) }));
  }

  async function submitTemplate(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const payload = {
        number_id: numberId,
        name: sanitizeTplName(form.name),
        language: form.language,
        category: form.category,
        header_format: form.header_format,
        header_text: form.header_text,
        header_example: form.header_example,
        header_handle: form.header_handle,
        body: form.body,
        examples: form.examples,
        footer: form.footer,
        buttons: form.buttons,
        auth_add_security: form.auth_add_security,
        auth_expiry_minutes: form.auth_expiry_minutes,
        auth_button_text: form.auth_button_text,
      };
      const r = await api(apiPrefix, { method: 'POST', body: payload });
      setMsg({
        ok: true,
        text: `Template "${payload.name}" submitted to Meta (Status: ${r.status}). Meta reviews within 1–5 minutes and status syncs automatically!`,
      });
      if (form.header_preview_url) URL.revokeObjectURL(form.header_preview_url);
      setForm(BLANK_FORM);
      setShowForm(false);
      await load();
    } catch (e2) { setMsg({ ok: false, text: e2.message }); }
    setBusy(false);
  }

  async function del(t) {
    if (!window.confirm(`Delete "${t.name}" from Meta as well (all languages)?`)) return;
    try {
      await api(`${apiPrefix}/${t.id}`, { method: 'DELETE' });
      setMsg({ ok: true, text: `Template "${t.name}" deleted.` });
      await load();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  const languages = useMemo(
    () => [...new Set(list.map((t) => t.language).filter(Boolean))].sort(),
    [list]
  );

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    const out = list.filter((t) => {
      if (statusFilter && String(t.status || '').toUpperCase() !== statusFilter) return false;
      if (catFilter && String(t.category || '').toUpperCase() !== catFilter) return false;
      if (langFilter && t.language !== langFilter) return false;
      if (headerFilter) {
        const hf = String(t.header_format || '').toUpperCase();
        if (headerFilter === 'NONE' && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(hf)) return false;
        if (headerFilter !== 'NONE' && hf !== headerFilter) return false;
      }
      if (!term) return true;
      return String(t.name || '').toLowerCase().includes(term)
        || String(t.body_text || '').toLowerCase().includes(term)
        || String(t.header_text || '').toLowerCase().includes(term)
        || String(t.footer_text || '').toLowerCase().includes(term)
        || String(t.category || '').toLowerCase().includes(term)
        || String(t.language || '').toLowerCase().includes(term);
    });
    if (sortBy === 'name_asc') out.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    else if (sortBy === 'name_desc') out.sort((a, b) => String(b.name || '').localeCompare(String(a.name || '')));
    else if (sortBy === 'approved_first') {
      const rank = { APPROVED: 0, PENDING: 1, PAUSED: 2, REJECTED: 3, DISABLED: 4 };
      out.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || b.id - a.id);
    }
    return out;
  }, [list, q, statusFilter, catFilter, headerFilter, langFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  useEffect(() => { setPage(1); }, [q, statusFilter, catFilter, headerFilter, langFilter, sortBy, pageSize, numberId]);

  const hasActiveFilters = !!(q || statusFilter || catFilter || headerFilter || langFilter);
  function resetFilters() {
    setQ('');
    setStatusFilter('');
    setCatFilter('');
    setHeaderFilter('');
    setLangFilter('');
    setSortBy('newest');
    setPage(1);
  }

  function goPage(nextPage) {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    setPage(clamped);
    listTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function duplicateTemplate(t) {
    const btns = parseButtonsJson(t.buttons_json).filter((b) => ['QUICK_REPLY', 'URL', 'PHONE_NUMBER', 'COPY_CODE'].includes(String(b.type || '').toUpperCase()));
    setForm({
      ...BLANK_FORM,
      name: sanitizeTplName(`${t.name}_copy`),
      language: t.language || 'en',
      category: ['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(String(t.category || '').toUpperCase()) ? String(t.category).toUpperCase() : 'MARKETING',
      header_format: ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT'].includes(String(t.header_format || '').toUpperCase()) ? String(t.header_format).toUpperCase() : 'NONE',
      header_text: t.header_text || '',
      body: t.body_text || '',
      footer: t.footer_text || '',
      buttons: btns,
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function copyName(t) {
    navigator.clipboard?.writeText(t.name).then(() => {
      setCopiedId(t.id);
      setTimeout(() => setCopiedId(null), 1300);
    }).catch(() => {});
  }

  const approved = list.filter((t) => t.status === 'APPROVED').length;
  const pending = list.filter((t) => t.status === 'PENDING').length;
  const rejected = list.filter((t) => t.status === 'REJECTED' || t.status === 'DISABLED' || t.status === 'PAUSED').length;
  const approvalPct = list.length ? Math.round((approved / list.length) * 100) : 0;

  const pageNumbers = useMemo(() => {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const pages = new Set([1, totalPages, safePage - 1, safePage, safePage + 1].filter((p) => p >= 1 && p <= totalPages));
    const sorted = [...pages].sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push('…');
      out.push(sorted[i]);
    }
    return out;
  }, [totalPages, safePage]);

  const isAuth = form.category === 'AUTHENTICATION';
  const isMediaHeader = !isAuth && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(form.header_format);
  const previewBody = isAuth
    ? `123456 is your verification code.${form.auth_add_security ? '\n\nFor your security, do not share this code.' : ''}`
    : renderSampleBody(form.body || 'Your WhatsApp message body will preview here…', form.examples);
  const previewFooter = isAuth
    ? (Number(form.auth_expiry_minutes) > 0 ? `This code expires in ${form.auth_expiry_minutes} minutes.` : '')
    : form.footer;
  const previewButtons = isAuth
    ? [{ type: 'COPY_CODE', text: form.auth_button_text || 'Copy Code' }]
    : form.buttons;

  const content = (
    <>
      <div className="page-head">
        <div>
          <h2>{embedded ? 'Client Templates' : 'Templates'}</h2>
          <p className="muted">
            {number
              ? <>Number: <strong>{number.label}</strong> · Create Text, Image, Video, PDF, Button &amp; OTP templates and submit directly to Meta for approval.</>
              : 'Select a WhatsApp number first.'}
          </p>
        </div>
        <div className="row-gap">
          <button type="button" className="btn" onClick={sync} disabled={busy || !numberId}>
            <Icon name="refresh" size={15} /> {busy ? 'Syncing…' : 'Sync from Meta'}
          </button>
          {isAdmin && (
            <button type="button" className="btn primary" onClick={() => setShowForm((v) => !v)} disabled={!numberId}>
              <Icon name={showForm ? 'close' : 'plus'} size={15} /> {showForm ? 'Close Builder' : 'New Template'}
            </button>
          )}
        </div>
      </div>

      <div className="kpi-grid three">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Approval Rate</span>
            <strong className="kpi-val">{approvalPct}%</strong>
            <small className="kpi-sub">{approved} of {list.length} approved</small>
          </div>
          <RingGauge percent={approvalPct} />
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Ready to Send</span>
            <strong className="kpi-val ok-txt">{approved}</strong>
            <small className="kpi-sub ok-txt">Approved by Meta</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="template" size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Pending Review</span>
            <strong className="kpi-val">{pending}</strong>
            <small className="kpi-sub">{list.length - approved - pending} rejected / paused</small>
          </div>
          <span className="kpi-badge-ic warn"><Icon name="refresh" size={19} /></span>
        </div>
      </div>

      {msg && <div className={msg.ok ? 'notice ok' : 'notice bad'}>{msg.text}</div>}

      {/* 2-Column Visual Template Builder */}
      {showForm && (
        <form className="tpl-builder-grid" onSubmit={submitTemplate}>
          <div className="panel" style={{ marginTop: 0 }}>
            <h3>Create Template for Meta Approval</h3>
            <p className="muted">Fill template details below — preview updates live on the right.</p>

            {/* Step 1: Name, Category, Language */}
            <div className="form-grid mt">
              <label>
                Template Name *
                <input
                  value={form.name}
                  onChange={(e) => setForm((c) => ({ ...c, name: sanitizeTplName(e.target.value) }))}
                  placeholder="diwali_offer_2026"
                  required
                />
                <small className="muted">Lowercase letters, numbers &amp; underscores only.</small>
              </label>

              <label>
                Language *
                <select value={form.language} onChange={(e) => setForm((c) => ({ ...c, language: e.target.value }))}>
                  {LANGS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              </label>

              <div className="wide">
                <label style={{ marginBottom: 6 }}>Category *</label>
                <div className="seg-toggle">
                  {[['MARKETING', 'Marketing'], ['UTILITY', 'Utility'], ['AUTHENTICATION', 'Authentication (OTP)']].map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      className={form.category === val ? 'on' : ''}
                      onClick={() => setForm((c) => ({ ...c, category: val }))}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {isAuth ? (
              /* AUTHENTICATION (OTP) TEMPLATE OPTIONS */
              <div className="mt" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="notice ok" style={{ margin: 0 }}>
                  Meta uses a fixed high-deliverability OTP body (<code>{'{{1}}'} is your verification code.</code>) with a one-tap Copy Code button.
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={form.auth_add_security}
                    onChange={(e) => setForm((c) => ({ ...c, auth_add_security: e.target.checked }))}
                  />
                  Add security warning (&ldquo;For your security, do not share this code.&rdquo;)
                </label>
                <div className="form-grid">
                  <label>
                    Code Expiry (Minutes, optional)
                    <input
                      type="number"
                      min={0}
                      max={90}
                      value={form.auth_expiry_minutes}
                      onChange={(e) => setForm((c) => ({ ...c, auth_expiry_minutes: e.target.value }))}
                    />
                  </label>
                  <label>
                    Button Label
                    <input
                      value={form.auth_button_text}
                      maxLength={25}
                      onChange={(e) => setForm((c) => ({ ...c, auth_button_text: e.target.value }))}
                      placeholder="Copy Code"
                    />
                  </label>
                </div>
              </div>
            ) : (
              /* MARKETING & UTILITY TEMPLATE OPTIONS */
              <>
                {/* Header Format Selector */}
                <div className="mt">
                  <label style={{ marginBottom: 6 }}>Header (Optional)</label>
                  <div className="seg-toggle" style={{ flexWrap: 'wrap' }}>
                    {[
                      ['NONE', 'None'],
                      ['TEXT', 'Text'],
                      ['IMAGE', 'Image'],
                      ['VIDEO', 'Video'],
                      ['DOCUMENT', 'PDF / Doc'],
                    ].map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        className={form.header_format === val ? 'on' : ''}
                        onClick={() => setForm((c) => ({
                          ...c,
                          header_format: val,
                          header_handle: '',
                          header_filename: '',
                          header_preview_url: '',
                        }))}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {form.header_format === 'TEXT' && (
                  <div className="form-grid mt">
                    <label className="wide">
                      Header Text (max 60 chars, supports optional {'{{1}}'})
                      <input
                        maxLength={60}
                        value={form.header_text}
                        onChange={(e) => setForm((c) => ({ ...c, header_text: e.target.value }))}
                        placeholder="Exclusive Diwali Sale!"
                        required
                      />
                    </label>
                    {headerHasVar && (
                      <label className="wide">
                        Header Variable {'{{1}}'} Sample Value *
                        <input
                          value={form.header_example}
                          onChange={(e) => setForm((c) => ({ ...c, header_example: e.target.value }))}
                          placeholder="e.g. Summer"
                          required
                        />
                      </label>
                    )}
                  </div>
                )}

                {isMediaHeader && (
                  <div className="panel mt" style={{ background: '#faf9fe', padding: 14 }}>
                    <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <strong>Upload Sample {form.header_format} for Meta Review *</strong>
                        <small className="muted block">
                          Meta requires 1 sample file while approving the template (you can send any different file later during broadcasts).
                        </small>
                      </div>
                      <input
                        ref={fileRef}
                        type="file"
                        accept={SAMPLE_ACCEPT[form.header_format]}
                        hidden
                        onChange={uploadSampleFile}
                      />
                      <button
                        type="button"
                        className="btn small primary"
                        disabled={sampleBusy}
                        onClick={() => fileRef.current?.click()}
                      >
                        <Icon name="upload" size={14} /> {sampleBusy ? 'Uploading to Meta…' : form.header_handle ? 'Replace Sample' : `Upload ${form.header_format}`}
                      </button>
                    </div>
                    {form.header_handle && (
                      <div className="row-between mt" style={{ fontSize: 12.5 }}>
                        <span className="ok-txt"><strong>Uploaded to Meta ✓</strong> ({form.header_filename})</span>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => setForm((c) => ({ ...c, header_handle: '', header_filename: '', header_preview_url: '' }))}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Body Text + Formatting Toolbar */}
                <div className="mt">
                  <div className="row-between" style={{ marginBottom: 6 }}>
                    <label style={{ margin: 0 }}>Body Text * ({form.body.length}/1024)</label>
                    <div className="tpl-toolbar">
                      <button type="button" className="btn small" onClick={addVariable}>+ Variable {`{{${varCount + 1}}}`}</button>
                      <button type="button" className="btn small" onClick={() => insertBodyToken('*', '*')} title="Bold"><strong>B</strong></button>
                      <button type="button" className="btn small" onClick={() => insertBodyToken('_', '_')} title="Italic"><em>I</em></button>
                    </div>
                  </div>
                  <textarea
                    ref={bodyRef}
                    rows={5}
                    maxLength={1024}
                    value={form.body}
                    onChange={(e) => setForm((c) => ({ ...c, body: e.target.value }))}
                    placeholder="Hello {{1}}, thank you for choosing us! Use code {{2}} to get 20% off today."
                    required
                  />
                </div>

                {/* Auto-Detected Sample Values Table */}
                {varCount > 0 && (
                  <div className="map-box mt">
                    <div className="map-head">
                      <span>Template Variable</span>
                      <span />
                      <span>Sample Value for Meta Review *</span>
                    </div>
                    {Array.from({ length: varCount }).map((_, i) => (
                      <div className="map-row" key={i}>
                        <div className="map-left">
                          <span className="var-tag">{`{{${i + 1}}}`}</span>
                          <span className="map-desc">Example {i + 1}</span>
                        </div>
                        <span className="map-eq">=</span>
                        <div className="map-right">
                          <input
                            style={{ flex: 1 }}
                            value={form.examples[i] || ''}
                            onChange={(e) => {
                              const next = [...form.examples];
                              next[i] = e.target.value;
                              setForm((c) => ({ ...c, examples: next }));
                            }}
                            placeholder={`e.g. ${i === 0 ? 'Rahul' : i === 1 ? 'SAVE20' : 'Sample text'}`}
                            required
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Footer */}
                <label className="mt">
                  Footer Text (optional, max 60 chars)
                  <input
                    maxLength={60}
                    value={form.footer}
                    onChange={(e) => setForm((c) => ({ ...c, footer: e.target.value }))}
                    placeholder="Reply STOP to opt out"
                  />
                </label>

                {/* Interactive Buttons Builder */}
                <div className="mt">
                  <div className="row-between" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                    <label style={{ margin: 0 }}>Buttons (Optional · {form.buttons.length}/6)</label>
                    <div className="row-gap">
                      <button type="button" className="btn small" onClick={() => addButton('QUICK_REPLY')} disabled={form.buttons.length >= 6}>+ Quick Reply</button>
                      <button type="button" className="btn small" onClick={() => addButton('URL')} disabled={form.buttons.length >= 6}>+ Website URL</button>
                      <button type="button" className="btn small" onClick={() => addButton('PHONE_NUMBER')} disabled={form.buttons.length >= 6}>+ Call Phone</button>
                      <button type="button" className="btn small" onClick={() => addButton('COPY_CODE')} disabled={form.buttons.length >= 6}>+ Copy Code</button>
                    </div>
                  </div>

                  {form.buttons.map((b, idx) => (
                    <div key={idx} className="tpl-btn-editor">
                      <span className="tagchip">{b.type.replace('_', ' ')}</span>
                      {b.type === 'QUICK_REPLY' && (
                        <input
                          style={{ flex: 1 }}
                          maxLength={25}
                          value={b.text}
                          onChange={(e) => updateButton(idx, { text: e.target.value })}
                          placeholder="Button label (e.g. Yes, Interested)"
                          required
                        />
                      )}
                      {b.type === 'URL' && (
                        <>
                          <input
                            style={{ width: 150 }}
                            maxLength={25}
                            value={b.text}
                            onChange={(e) => updateButton(idx, { text: e.target.value })}
                            placeholder="Visit Website"
                            required
                          />
                          <input
                            style={{ flex: 1 }}
                            value={b.url}
                            onChange={(e) => updateButton(idx, { url: e.target.value })}
                            placeholder="https://yourwebsite.com/offer"
                            required
                          />
                        </>
                      )}
                      {b.type === 'PHONE_NUMBER' && (
                        <>
                          <input
                            style={{ width: 140 }}
                            maxLength={25}
                            value={b.text}
                            onChange={(e) => updateButton(idx, { text: e.target.value })}
                            placeholder="Call Support"
                            required
                          />
                          <input
                            style={{ flex: 1 }}
                            value={b.phone_number}
                            onChange={(e) => updateButton(idx, { phone_number: e.target.value })}
                            placeholder="+919876543210"
                            required
                          />
                        </>
                      )}
                      {b.type === 'COPY_CODE' && (
                        <input
                          style={{ flex: 1 }}
                          maxLength={15}
                          value={b.example}
                          onChange={(e) => updateButton(idx, { example: e.target.value.toUpperCase() })}
                          placeholder="Sample coupon code (e.g. SAVE20)"
                          required
                        />
                      )}
                      <button type="button" className="icon-btn" onClick={() => removeButton(idx)} title="Remove button">
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}

            <div className="row-end">
              <button type="button" className="btn" onClick={() => setShowForm(false)}>Cancel</button>
              <button type="submit" className="btn primary" disabled={busy || sampleBusy || (isMediaHeader && !form.header_handle)}>
                <Icon name="send" size={14} /> {busy ? 'Submitting to Meta…' : 'Submit for Meta Approval'}
              </button>
            </div>
          </div>

          {/* Right Column: Live WhatsApp Preview */}
          <div className="panel" style={{ marginTop: 0, position: 'sticky', top: 14 }}>
            <div className="row-between">
              <h3 style={{ margin: 0 }}>WhatsApp Preview</h3>
              <span className="pill ok">{form.category} · {form.language}</span>
            </div>
            <div className="wa-preview-box mt">
              <div className="wa-bubble-preview">
                {!isAuth && form.header_format === 'TEXT' && form.header_text && (
                  <strong style={{ fontSize: 14, color: '#111b21' }}>
                    {form.header_text.replace(/\{\{\s*1\s*\}\}/g, form.header_example || '{{1}}')}
                  </strong>
                )}
                {!isAuth && form.header_format === 'IMAGE' && (
                  form.header_preview_url
                    ? <img src={form.header_preview_url} alt="Sample" className="wa-prev-img" />
                    : <div className="wa-prev-media-ph">IMAGE HEADER {form.header_handle ? `· ${form.header_filename}` : '(Upload sample)'}</div>
                )}
                {!isAuth && form.header_format === 'VIDEO' && (
                  <div className="wa-prev-media-ph">VIDEO HEADER {form.header_handle ? `· ${form.header_filename}` : '(Upload sample MP4)'}</div>
                )}
                {!isAuth && form.header_format === 'DOCUMENT' && (
                  <div className="wa-prev-media-ph">PDF DOCUMENT {form.header_handle ? `· ${form.header_filename}` : '(Upload sample PDF)'}</div>
                )}
                <div className="wa-prev-body">{previewBody}</div>
                {previewFooter && <div className="wa-prev-foot">{previewFooter}</div>}
                <div className="wa-prev-time">12:00 PM ✓✓</div>

                {previewButtons.length > 0 && (
                  <div className="wa-btn-list">
                    {previewButtons.map((b, i) => (
                      <div key={i} className="wa-btn-item">
                        <Icon name={b.type === 'URL' ? 'external' : b.type === 'PHONE_NUMBER' ? 'numbers' : b.type === 'COPY_CODE' ? 'copy' : 'reply'} size={13} />
                        <span>{b.type === 'COPY_CODE' ? (b.text || `Copy ${b.example || 'Code'}`) : (b.text || 'Button')}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <p className="muted mt" style={{ fontSize: 12, marginBottom: 0 }}>
              Meta usually approves templates within <strong>1–5 minutes</strong>. Once approved, status updates automatically here via webhook.
            </p>
          </div>
        </form>
      )}

      {/* Search, Quick Chips & Multi-Filter Toolbar */}
      <div ref={listTopRef} className="tpl-filter-bar">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="row-gap" style={{ flexWrap: 'wrap' }}>
            <button type="button" className={`chip ${statusFilter === '' ? 'on' : ''}`} onClick={() => setStatusFilter('')}>
              All ({list.length})
            </button>
            <button type="button" className={`chip ${statusFilter === 'APPROVED' ? 'on' : ''}`} onClick={() => setStatusFilter('APPROVED')}>
              Approved ({approved})
            </button>
            <button type="button" className={`chip ${statusFilter === 'PENDING' ? 'on' : ''}`} onClick={() => setStatusFilter('PENDING')}>
              Pending ({pending})
            </button>
            {rejected > 0 && (
              <button type="button" className={`chip ${statusFilter === 'REJECTED' ? 'on' : ''}`} onClick={() => setStatusFilter('REJECTED')}>
                Rejected ({list.filter((t) => t.status === 'REJECTED').length})
              </button>
            )}
          </div>
          <div className="row-gap">
            <small className="muted">
              Showing <strong>{filtered.length ? `${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filtered.length)}` : 0}</strong> of <strong>{filtered.length}</strong>
            </small>
            {hasActiveFilters && (
              <button type="button" className="btn-link" onClick={resetFilters}>Reset Filters</button>
            )}
          </div>
        </div>

        <div className="toolbar" style={{ margin: '10px 0 0' }}>
          <div className="search grow">
            <Icon name="search" size={16} />
            <input
              placeholder="Search by template name, body text, header, footer…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q && (
              <button type="button" className="tselect-clear" onClick={() => setQ('')} title="Clear search">
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Filter category">
            <option value="">All Categories</option>
            <option value="MARKETING">Marketing</option>
            <option value="UTILITY">Utility</option>
            <option value="AUTHENTICATION">Authentication</option>
          </select>
          <select value={headerFilter} onChange={(e) => setHeaderFilter(e.target.value)} aria-label="Filter header">
            <option value="">All Media Types</option>
            <option value="NONE">Text Only (No Media)</option>
            <option value="TEXT">Text Header</option>
            <option value="IMAGE">Image Header</option>
            <option value="VIDEO">Video Header</option>
            <option value="DOCUMENT">PDF / Document</option>
          </select>
          {languages.length > 1 && (
            <select value={langFilter} onChange={(e) => setLangFilter(e.target.value)} aria-label="Filter language">
              <option value="">All Languages</option>
              {languages.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          )}
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort templates">
            <option value="newest">Newest First</option>
            <option value="approved_first">Approved First</option>
            <option value="name_asc">Name (A → Z)</option>
            <option value="name_desc">Name (Z → A)</option>
          </select>
        </div>
      </div>

      {/* Templates Grid (Paginated) */}
      <div className="tpl-grid">
        {pageItems.map((t, idx) => {
          const btns = parseButtonsJson(t.buttons_json);
          return (
            <div className="num-card tpl-card" key={t.id} style={{ '--i': idx }}>
              <div className="num-top">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row-gap" style={{ gap: 5, flexWrap: 'nowrap' }}>
                    <strong className="tpl-name-trunc" title={t.name}>{t.name}</strong>
                    <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => copyName(t)} title="Copy template name">
                      <Icon name={copiedId === t.id ? 'check' : 'copy'} size={13} />
                    </button>
                  </div>
                  <small>{t.language} · {t.category || '—'}{t.header_format ? ` · ${t.header_format}` : ''}</small>
                </div>
                <span className={`pill ${STATUS[t.status] || 'warn'}`}>{t.status}</span>
              </div>

              {t.header_format && (
                <div className="tpl-foot">
                  Header: <strong>{t.header_format === 'TEXT' ? t.header_text : t.header_format}</strong>
                </div>
              )}

              <div className="tpl-prev tpl-prev-clamp">{t.body_text}</div>

              {t.footer_text && <div className="tpl-foot">{t.footer_text}</div>}

              {btns.length > 0 && (
                <div className="row-gap" style={{ marginTop: 4 }}>
                  {btns.map((b, bi) => (
                    <span key={bi} className="tagchip">{b.text || b.otp_type || b.type}</span>
                  ))}
                </div>
              )}

              {t.rejected_reason && (
                <div className="error" style={{ marginTop: 6, fontSize: 12 }}>
                  Rejected: {t.rejected_reason}
                </div>
              )}

              <div className="row-between tpl-card-foot">
                <small className="muted">{t.var_count ? `${t.var_count} ${t.var_count === 1 ? 'var' : 'vars'}` : 'No vars'}</small>
                <div className="row-gap" style={{ gap: 6 }}>
                  <button type="button" className="btn small" onClick={() => setPreviewTpl(t)}>Preview</button>
                  {isAdmin && (
                    <button type="button" className="btn small" onClick={() => duplicateTemplate(t)} title="Clone into builder">
                      <Icon name="copy" size={13} />
                    </button>
                  )}
                  {isAdmin && (
                    <button type="button" className="btn small danger" onClick={() => del(t)} title="Delete from Meta">
                      <Icon name="trash" size={13} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {!filtered.length && numberId && (
          <div className="empty panel" style={{ gridColumn: '1 / -1' }}>
            {list.length ? (
              <>
                No templates match your current search/filters.{' '}
                <button type="button" className="btn-link" onClick={resetFilters}>Reset filters</button>
              </>
            ) : 'No templates found yet. Click "New Template" or "Sync from Meta".'}
          </div>
        )}
      </div>

      {/* Pagination Bar */}
      {filtered.length > 0 && (
        <div className="pager-bar">
          <div className="row-gap">
            <small className="muted">Per page:</small>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              style={{ padding: '5px 8px', fontSize: 12.5 }}
              aria-label="Templates per page"
            >
              {[9, 12, 24, 48].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <small className="muted">
              Page <strong>{safePage}</strong> of <strong>{totalPages}</strong> ({filtered.length} total)
            </small>
          </div>

          {totalPages > 1 && (
            <div className="pager-btns">
              <button type="button" className="btn small" disabled={safePage <= 1} onClick={() => goPage(safePage - 1)}>
                ← Prev
              </button>
              {pageNumbers.map((p, idx) => (
                p === '…'
                  ? <span key={`dot-${idx}`} className="pager-dots">…</span>
                  : (
                    <button
                      key={p}
                      type="button"
                      className={`btn small ${p === safePage ? 'primary' : ''}`}
                      onClick={() => goPage(p)}
                    >
                      {p}
                    </button>
                  )
              ))}
              <button type="button" className="btn small" disabled={safePage >= totalPages} onClick={() => goPage(safePage + 1)}>
                Next →
              </button>
            </div>
          )}
        </div>
      )}

      {/* Full Template WhatsApp Preview Modal */}
      {previewTpl && (
        <div className="modal-back" onMouseDown={() => setPreviewTpl(null)}>
          <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="row-between">
              <div>
                <h3 style={{ margin: 0 }}>{previewTpl.name}</h3>
                <small className="muted">
                  {previewTpl.language} · {previewTpl.category || '—'}{previewTpl.header_format ? ` · ${previewTpl.header_format} Header` : ''}
                </small>
              </div>
              <div className="row-gap">
                <span className={`pill ${STATUS[previewTpl.status] || 'warn'}`}>{previewTpl.status}</span>
                <button type="button" className="icon-btn" onClick={() => setPreviewTpl(null)}><Icon name="close" size={16} /></button>
              </div>
            </div>

            <div className="wa-preview-box mt">
              <div className="wa-bubble-preview">
                {previewTpl.header_format === 'TEXT' && previewTpl.header_text && (
                  <strong style={{ fontSize: 14, color: '#111b21' }}>{previewTpl.header_text}</strong>
                )}
                {['IMAGE', 'VIDEO', 'DOCUMENT'].includes(previewTpl.header_format) && (
                  <div className="wa-prev-media-ph">{previewTpl.header_format} HEADER</div>
                )}
                <div className="wa-prev-body">{previewTpl.body_text}</div>
                {previewTpl.footer_text && <div className="wa-prev-foot">{previewTpl.footer_text}</div>}
                <div className="wa-prev-time">12:00 PM ✓✓</div>
                {parseButtonsJson(previewTpl.buttons_json).length > 0 && (
                  <div className="wa-btn-list">
                    {parseButtonsJson(previewTpl.buttons_json).map((b, i) => (
                      <div key={i} className="wa-btn-item">
                        <Icon name={b.type === 'URL' ? 'external' : b.type === 'PHONE_NUMBER' ? 'numbers' : b.type === 'COPY_CODE' || b.type === 'OTP' ? 'copy' : 'reply'} size={13} />
                        <span>{b.text || b.otp_type || b.type}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {previewTpl.rejected_reason && (
              <div className="error mt">Rejection Reason: {previewTpl.rejected_reason}</div>
            )}

            <div className="row-end">
              {isAdmin && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => { const t = previewTpl; setPreviewTpl(null); duplicateTemplate(t); }}
                >
                  <Icon name="copy" size={14} /> Duplicate Template
                </button>
              )}
              <button type="button" className="btn primary" onClick={() => setPreviewTpl(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  return embedded ? content : <div className="page wide-page">{content}</div>;
}
