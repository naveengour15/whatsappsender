import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, getToken } from './api.js';
import { Icon } from './ui.jsx';
import TemplateSelect from './TemplateSelect.jsx';
import HeaderMediaInput from './HeaderMediaInput.jsx';

const fmtInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function normalizeSinglePhone(raw, countryCode) {
  const cc = String(countryCode || '91').replace(/\D+/g, '') || '91';
  let digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10 && cc) digits = `${cc}${digits}`;
  return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function renderPreviewBody(body, params) {
  if (!body) return '';
  return String(body).replace(/\{\{(\d+)\}\}/g, (_, n) => {
    const val = params[Number(n) - 1];
    return val && val.trim() ? val : `{{${n}}}`;
  });
}

export default function QuickSend({ numberId, number, tenant, onOpenChat, onOpenWallet, onBalanceChange }) {
  const [templates, setTemplates] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [countryCode, setCountryCode] = useState('91');
  const [contactName, setContactName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [params, setParams] = useState([]);
  const [headerMedia, setHeaderMedia] = useState('');
  const [mediaPreview, setMediaPreview] = useState(null);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const [history, setHistory] = useState([]);
  const [previewItem, setPreviewItem] = useState(null);

  const loadTemplates = useCallback(() => {
    if (!numberId) { setTemplates([]); return; }
    api(`/templates?number_id=${numberId}`)
      .then((rows) => {
        const approved = rows.filter((t) => t.status === 'APPROVED');
        setTemplates(approved);
        setTemplateId((cur) => (approved.some((t) => String(t.id) === String(cur)) ? cur : (approved[0]?.id ? String(approved[0].id) : '')));
      })
      .catch(() => {});
  }, [numberId]);

  useEffect(() => { loadTemplates(); }, [loadTemplates]);

  const tpl = useMemo(
    () => templates.find((t) => String(t.id) === String(templateId)) || null,
    [templates, templateId]
  );

  useEffect(() => {
    setParams(Array.from({ length: tpl?.var_count || 0 }, () => ''));
    setHeaderMedia('');
    setMediaPreview(null);
    setErr('');
  }, [tpl?.id, tpl?.var_count]);

  const cleanPhone = useMemo(
    () => normalizeSinglePhone(phoneInput, countryCode),
    [phoneInput, countryCode]
  );

  async function syncTemplates() {
    if (!numberId) return;
    setSyncing(true); setErr('');
    try {
      await api('/templates/sync', { method: 'POST', body: { number_id: numberId } });
      loadTemplates();
    } catch (e) { setErr(e.message); }
    setSyncing(false);
  }

  const fmt = tpl && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(tpl.header_format) ? tpl.header_format : null;
  const rawCat = String(tpl?.category || 'MARKETING').toUpperCase();
  const rateKey = rawCat === 'MARKETING'
    ? (fmt === 'IMAGE' ? 'MARKETING_IMAGE' : fmt === 'VIDEO' ? 'MARKETING_VIDEO' : fmt === 'DOCUMENT' ? 'MARKETING_DOCUMENT' : 'MARKETING_TEXT')
    : rawCat;
  const cat = {
    MARKETING_TEXT: 'Marketing (Only Text)',
    MARKETING_IMAGE: 'Marketing (With Image)',
    MARKETING_VIDEO: 'Marketing (With Video)',
    MARKETING_DOCUMENT: 'Marketing (With PDF / Doc)',
    UTILITY: 'Utility',
    AUTHENTICATION: 'Authentication',
    SERVICE: 'Service (24h)',
  }[rateKey] || rateKey;
  const unitRate = Number(tenant?.rates?.[rateKey] ?? tenant?.rates?.[rawCat] ?? 0);
  const walletBal = Number(tenant?.wallet_balance ?? 0);
  const lowWallet = unitRate > 0 && walletBal < unitRate;

  const missingVars = (tpl?.var_count || 0) > 0 && params.slice(0, tpl.var_count).some((v) => !String(v || '').trim());
  const missingMedia = !!fmt && !headerMedia;

  async function handleSend(e) {
    e.preventDefault();
    setErr('');
    if (!numberId) { setErr('Please select an active WhatsApp number from the sidebar.'); return; }
    if (!cleanPhone) { setErr('Please enter a valid 10-digit mobile number (or with country code).'); return; }
    if (!tpl) { setErr('Please select an approved template.'); return; }
    if (missingVars) { setErr(`Please fill all ${tpl.var_count} template variable(s).`); return; }
    if (missingMedia) { setErr(`Please upload or enter a ${fmt.toLowerCase()} for the template header.`); return; }

    // Snapshot sent content before clearing form
    const sentParams = params.slice(0, tpl.var_count);
    const sentBody = renderPreviewBody(tpl.body_text, sentParams);
    const sentMedia = fmt ? headerMedia : null;
    const sentFilename = mediaPreview?.filename || (sentMedia && sentMedia.startsWith('media:') ? sentMedia.split('|')[1] || '' : '');
    const sentContact = contactName.trim();

    setSending(true);
    try {
      const r = await api('/conversations/quick-send', {
        method: 'POST',
        body: {
          number_id: numberId,
          phones: [cleanPhone],
          country_code: countryCode,
          contact_name: sentContact || undefined,
          template_id: tpl.id,
          params: sentParams,
          header_media_url: sentMedia,
        },
      });
      const now = new Date();
      const newEntries = (r.results || []).map((item, idx) => ({
        uid: `${now.getTime()}-${idx}`,
        ...item,
        contact_name: sentContact,
        number_id: numberId,
        template_name: tpl.name,
        category_label: cat,
        header_format: fmt,
        header_media: sentMedia,
        header_filename: sentFilename,
        body: sentBody,
        footer: tpl.footer_text || '',
        wallet_after: r.wallet_balance,
        sent_at: now.toISOString(),
      }));
      setHistory((prev) => [...newEntries, ...prev].slice(0, 30));

      if (onBalanceChange && r.wallet_balance !== undefined) {
        onBalanceChange(r.wallet_balance);
      }
      if (r.sent > 0 && r.failed === 0 && r.skipped === 0) {
        // Clear all form fields after successful send
        setPhoneInput('');
        setContactName('');
        setParams(Array.from({ length: tpl?.var_count || 0 }, () => ''));
        setHeaderMedia('');
        setMediaPreview(null);
      }
    } catch (e2) {
      setErr(e2.message);
    }
    setSending(false);
  }

  if (!numberId) {
    return (
      <div className="page wide-page">
        <div className="empty panel">Please connect or select a WhatsApp number first to send messages.</div>
      </div>
    );
  }

  const previewText = tpl ? renderPreviewBody(tpl.body_text, params) : '';

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>Send Message</h2>
          <p className="muted">
            Send a single approved template directly to any WhatsApp number via <strong>{number?.label || 'WhatsApp'}</strong> · Saved automatically to Inbox.
          </p>
        </div>
        <button type="button" className="btn" onClick={syncTemplates} disabled={syncing}>
          <Icon name="refresh" size={15} /> {syncing ? 'Syncing…' : 'Sync Templates'}
        </button>
      </div>

      <div className="quicksend-grid">
        {/* Left: Compose Form */}
        <form className="panel" style={{ marginTop: 0 }} onSubmit={handleSend}>
          <h3>1. Recipient Details</h3>
          <p className="muted">Enter the customer&apos;s WhatsApp mobile number to send this message.</p>

          <div className="qs-phone-row mt">
            <label style={{ width: 88, flex: 'none' }}>
              Code
              <input
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value.replace(/\D+/g, '').slice(0, 4))}
                placeholder="91"
              />
            </label>
            <label style={{ flex: 1 }}>
              Mobile Number *
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="9876543210"
                required
              />
            </label>
            <label style={{ flex: 1 }}>
              Customer Name (optional)
              <input
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="e.g. Rahul Sharma"
              />
            </label>
          </div>

          {phoneInput.trim() && (
            <div style={{ marginTop: 8, fontSize: 12.5 }}>
              {cleanPhone
                ? <span className="ok-txt">Will send to: <strong>+{cleanPhone}</strong></span>
                : <span className="bad-text">Enter a valid 10-digit mobile number (or with country code).</span>}
            </div>
          )}

          <hr className="qs-sep" />

          <h3>2. Select Template &amp; Fill Variables</h3>
          {templates.length === 0 ? (
            <div className="notice bad mt">
              No approved templates found for this number. Click <strong>Sync Templates</strong> above or create one in Templates.
            </div>
          ) : (
            <>
              <label className="mt">
                Approved Template *
                <TemplateSelect templates={templates} value={templateId} onChange={setTemplateId} />
              </label>

              {fmt && (
                <div className="mt">
                  <HeaderMediaInput
                    numberId={numberId}
                    format={fmt}
                    value={headerMedia}
                    onChange={setHeaderMedia}
                    onPreview={setMediaPreview}
                  />
                </div>
              )}

              {tpl && tpl.var_count > 0 && (
                <div className="map-box mt">
                  <div className="map-head">
                    <span>Template Variable</span>
                    <span />
                    <span>Value *</span>
                  </div>
                  {Array.from({ length: tpl.var_count }).map((_, i) => (
                    <div className="map-row" key={i}>
                      <div className="map-left">
                        <span className="var-tag">{`{{${i + 1}}}`}</span>
                        <span className="map-desc">Template Variable {i + 1}</span>
                      </div>
                      <span className="map-eq">=</span>
                      <div className="map-right">
                        <input
                          style={{ flex: 1 }}
                          value={params[i] || ''}
                          onChange={(e) => {
                            const next = [...params];
                            next[i] = e.target.value;
                            setParams(next);
                          }}
                          placeholder={`Enter value for {{${i + 1}}}`}
                          required
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {tpl && (
                <div className={`gst-box mt ${lowWallet ? 'qs-cost-low' : ''}`}>
                  <div>
                    <span>Category &amp; Message Charge</span>
                    <strong>{cat} · {unitRate === 0 ? 'FREE' : fmtInr(unitRate)}</strong>
                  </div>
                  <div className="gst-total">
                    <span>Available Wallet Balance</span>
                    <strong className={lowWallet ? 'bad-text' : 'ok-txt'}>{fmtInr(walletBal)}</strong>
                  </div>
                  {lowWallet && (
                    <div className="row-between" style={{ paddingTop: 6 }}>
                      <small className="bad-text">Wallet balance is too low to send this message.</small>
                      {onOpenWallet && (
                        <button type="button" className="btn small primary" onClick={onOpenWallet}>
                          Recharge Wallet
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {err && <div className="error mt">{err}</div>}

          <div className="row-end">
            <button
              type="submit"
              className="btn primary"
              disabled={sending || !cleanPhone || !tpl || missingVars || missingMedia || lowWallet}
            >
              <Icon name="send" size={15} />
              {sending ? 'Sending Message…' : 'Send Message Now'}
            </button>
          </div>
        </form>

        {/* Right: Live WhatsApp Preview + Delivery Results */}
        <div className="qs-side">
          <div className="panel" style={{ marginTop: 0 }}>
            <div className="row-between">
              <h3 style={{ margin: 0 }}>Live Message Preview</h3>
              {tpl && <span className="pill ok">{tpl.category || 'MARKETING'} · {tpl.language}</span>}
            </div>
            <div className="wa-preview-box mt">
              {tpl ? (
                <div className="wa-bubble-preview">
                  {fmt === 'IMAGE' && (
                    mediaPreview?.previewUrl
                      ? <img src={mediaPreview.previewUrl} alt="Header" className="wa-prev-img" />
                      : <div className="wa-prev-media-ph">IMAGE HEADER {headerMedia ? '(Ready)' : '(Upload required)'}</div>
                  )}
                  {fmt === 'VIDEO' && (
                    <div className="wa-prev-media-ph">VIDEO HEADER {mediaPreview?.filename ? `· ${mediaPreview.filename}` : (headerMedia ? '(Ready)' : '(Upload required)')}</div>
                  )}
                  {fmt === 'DOCUMENT' && (
                    <div className="wa-prev-media-ph">DOCUMENT {mediaPreview?.filename ? `· ${mediaPreview.filename}` : (headerMedia ? '(Ready)' : '(Upload required)')}</div>
                  )}
                  <div className="wa-prev-body">{previewText}</div>
                  {tpl.footer_text && <div className="wa-prev-foot">{tpl.footer_text}</div>}
                  <div className="wa-prev-time">
                    {new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} ✓✓
                  </div>
                </div>
              ) : (
                <p className="muted" style={{ textAlign: 'center', margin: '24px 0' }}>Select a template to preview how your message will look on WhatsApp.</p>
              )}
            </div>
          </div>

          {history.length > 0 && (
            <div className="panel" style={{ marginTop: 0 }}>
              <div className="row-between">
                <h3 style={{ margin: 0 }}>Delivery Report ({history.length})</h3>
                <div className="row-gap">
                  <span className="pill ok">Sent: {history.filter((x) => x.status === 'sent').length}</span>
                  {history.some((x) => x.status === 'failed') && (
                    <span className="pill bad">Failed: {history.filter((x) => x.status === 'failed').length}</span>
                  )}
                  <button type="button" className="btn-link" onClick={() => setHistory([])}>Clear</button>
                </div>
              </div>
              <p className="muted small-note">
                Click <strong>Preview</strong> to view the exact sent image/video/PDF &amp; message.
              </p>
              <div className="qs-report-list">
                {history.map((r) => (
                  <div key={r.uid} className="qs-report-row">
                    <div style={{ minWidth: 0 }}>
                      <strong>+{r.phone}</strong>{r.contact_name ? <span className="muted"> · {r.contact_name}</span> : null}
                      <small className="muted block">
                        {r.template_name}{r.header_format ? ` (${r.header_format})` : ''} · {fmtInr(r.charged || 0)} · {new Date(r.sent_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                      </small>
                      {r.error && <small className="bad-text block">{r.error}{r.refunded ? ' (Refunded)' : ''}</small>}
                    </div>
                    <div className="row-gap" style={{ flex: 'none' }}>
                      <span className={`pill ${r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn'}`}>
                        {r.status}
                      </span>
                      <button type="button" className="btn small" onClick={() => setPreviewItem(r)}>
                        Preview
                      </button>
                      {r.conversation_id && onOpenChat && (
                        <button type="button" className="btn small" onClick={() => onOpenChat(r.conversation_id)}>
                          Inbox
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {previewItem && (
        <SentPreviewModal
          item={previewItem}
          onClose={() => setPreviewItem(null)}
          onOpenChat={onOpenChat}
        />
      )}
    </div>
  );
}

function SentPreviewModal({ item, onClose, onOpenChat }) {
  const [mediaBlobUrl, setMediaBlobUrl] = useState('');
  const [loadingMedia, setLoadingMedia] = useState(false);

  useEffect(() => {
    const raw = String(item.header_media || '');
    if (!raw || !item.header_format) { setMediaBlobUrl(''); return undefined; }

    if (!raw.startsWith('media:')) {
      setMediaBlobUrl(raw);
      return undefined;
    }

    const mediaId = raw.slice(6).split('|')[0];
    if (!mediaId || !item.number_id) return undefined;

    let active = true;
    let objUrl = '';
    setLoadingMedia(true);
    fetch(`/api/media/${item.number_id}/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        objUrl = URL.createObjectURL(blob);
        setMediaBlobUrl(objUrl);
      })
      .catch(() => {})
      .finally(() => { if (active) setLoadingMedia(false); });

    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [item]);

  return (
    <div className="modal-back" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="row-between">
          <div>
            <h3 style={{ margin: 0 }}>Sent Message Preview</h3>
            <small className="muted">
              To <strong>+{item.phone}</strong>{item.contact_name ? ` (${item.contact_name})` : ''} · {item.template_name} · {fmtInr(item.charged || 0)}
            </small>
          </div>
          <div className="row-gap">
            <span className={`pill ${item.status === 'sent' ? 'ok' : item.status === 'failed' ? 'bad' : 'warn'}`}>{item.status}</span>
            <button type="button" className="icon-btn" onClick={onClose}><Icon name="close" size={16} /></button>
          </div>
        </div>

        <div className="wa-preview-box mt">
          <div className="wa-bubble-preview" style={{ maxWidth: '100%' }}>
            {item.header_format === 'IMAGE' && (
              loadingMedia
                ? <div className="wa-prev-media-ph">Loading sent image…</div>
                : mediaBlobUrl
                  ? <a href={mediaBlobUrl} target="_blank" rel="noreferrer"><img src={mediaBlobUrl} alt="Sent header" className="wa-prev-img" style={{ maxHeight: 280 }} /></a>
                  : <div className="wa-prev-media-ph">IMAGE · {item.header_filename || 'Uploaded'}</div>
            )}

            {item.header_format === 'VIDEO' && (
              loadingMedia
                ? <div className="wa-prev-media-ph">Loading sent video…</div>
                : mediaBlobUrl
                  ? <video src={mediaBlobUrl} controls style={{ width: '100%', maxHeight: 260, borderRadius: 8, background: '#000' }} />
                  : <div className="wa-prev-media-ph">VIDEO · {item.header_filename || 'Uploaded'}</div>
            )}

            {item.header_format === 'DOCUMENT' && (
              loadingMedia
                ? <div className="wa-prev-media-ph">Loading sent document…</div>
                : mediaBlobUrl
                  ? (
                    <div className="wa-prev-media-ph" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div className="row-between" style={{ width: '100%' }}>
                        <span>PDF · {item.header_filename || 'Document.pdf'}</span>
                        <a href={mediaBlobUrl} target="_blank" rel="noreferrer" download={item.header_filename || 'document.pdf'} className="btn small">
                          Open / Download
                        </a>
                      </div>
                      <iframe src={mediaBlobUrl} title="Sent PDF" style={{ width: '100%', height: 220, border: 0, borderRadius: 6, background: '#fff' }} />
                    </div>
                  )
                  : <div className="wa-prev-media-ph">DOCUMENT · {item.header_filename || 'Uploaded'}</div>
            )}

            <div className="wa-prev-body">{item.body}</div>
            {item.footer && <div className="wa-prev-foot">{item.footer}</div>}
            <div className="wa-prev-time">
              {new Date(item.sent_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} ✓✓
            </div>
          </div>
        </div>

        {item.error && <div className="error mt">{item.error}{item.refunded ? ' (Auto-Refunded to Wallet)' : ''}</div>}

        <div className="row-end">
          {item.conversation_id && onOpenChat && (
            <button type="button" className="btn" onClick={() => { onClose(); onOpenChat(item.conversation_id); }}>
              Open in Inbox
            </button>
          )}
          <button type="button" className="btn primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
