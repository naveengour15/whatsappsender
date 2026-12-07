import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, getToken } from './api.js';
import { Icon, RingGauge } from './ui.jsx';
import HeaderMediaInput from './HeaderMediaInput.jsx';
import TemplateSelect from './TemplateSelect.jsx';

const ST = {
  running: ['ok', 'Running'],
  scheduled: ['warn', 'Scheduled'],
  paused: ['warn', 'Paused'],
  done: ['ok', 'Completed'],
  cancelled: ['bad', 'Cancelled'],
};
const RST = { pending: 'warn', sent: 'ok', delivered: 'ok', read: 'ok', failed: 'bad' };
const fill = (body, labels) => String(body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, i) => labels[Number(i) - 1] || `{{${i}}}`);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function cooldownLeft(nextAt) {
  if (!nextAt) return 0;
  return Math.max(0, Math.ceil((new Date(nextAt).getTime() - Date.now()) / 1000));
}

export default function Broadcasts({ numberId, number, socket, tenant, onOpenWallet }) {
  const [list, setList] = useState([]);
  const [view, setView] = useState(null); // null | 'new' | id
  const [copyFrom, setCopyFrom] = useState(null);

  const load = useCallback(async () => {
    if (!numberId) { setList([]); return; }
    try { setList(await api(`/broadcasts?number_id=${numberId}`)); } catch { /* ignore */ }
  }, [numberId]);

  useEffect(() => { setView(null); setCopyFrom(null); }, [numberId]);
  useEffect(() => {
    load();
    const t = setInterval(load, 15000); // Light fallback; live updates arrive via Socket.io
    return () => clearInterval(t);
  }, [load]);

  // Live update campaign list on Socket.io broadcast:progress
  useEffect(() => {
    if (!socket) return undefined;
    const onProg = (p) => {
      if (p.number_id !== numberId) return;
      setList((prev) => {
        const exists = prev.some((x) => x.id === p.id);
        if (!exists) { load(); return prev; }
        return prev.map((x) => (x.id === p.id ? { ...x, ...p } : x));
      });
    };
    socket.on('broadcast:progress', onProg);
    return () => socket.off('broadcast:progress', onProg);
  }, [socket, numberId, load]);

  function startCopy(campaign) {
    setCopyFrom(campaign);
    setView('new');
  }

  if (view === 'new') {
    return (
      <NewBroadcast
        numberId={numberId}
        number={number}
        tenant={tenant}
        onOpenWallet={onOpenWallet}
        campaigns={list}
        copyFrom={copyFrom}
        onBack={() => { setView(null); setCopyFrom(null); }}
        onCreated={(id) => { setCopyFrom(null); load(); setView(id); }}
      />
    );
  }
  if (view) {
    return <Detail id={view} socket={socket} onBack={() => { setView(null); load(); }} onCopy={startCopy} />;
  }

  const totalSent = list.reduce((a, b) => a + Number(b.sent || 0), 0);
  const totalDelivered = list.reduce((a, b) => a + Number(b.delivered || 0), 0);
  const totalRead = list.reduce((a, b) => a + Number(b.read_count || 0), 0);
  const activeCount = list.filter((b) => b.status === 'running' || b.status === 'scheduled').length;
  const deliveryRate = pct(totalDelivered, totalSent);
  const readRate = pct(totalRead, totalDelivered || totalSent);

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>Broadcasts & Campaign History</h2>
          <p className="muted">
            {number
              ? <>Number: <strong>{number.label}</strong> · Upload Excel/CSV, map variables, send in safe batches, and track live delivery.</>
              : 'Select a WhatsApp number first.'}
          </p>
        </div>
        <button className="btn primary" onClick={() => { setCopyFrom(null); setView('new'); }} disabled={!numberId}>
          <Icon name="plus" size={15} /> New Broadcast
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Delivery Rate</span>
            <strong className="kpi-val">{deliveryRate}%</strong>
            <small className="kpi-sub">{totalDelivered} of {totalSent} delivered</small>
          </div>
          <RingGauge percent={deliveryRate} />
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Read Rate</span>
            <strong className="kpi-val">{readRate}%</strong>
            <small className="kpi-sub ok-txt">{totalRead} messages read</small>
          </div>
          <RingGauge percent={readRate} />
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Total Campaigns</span>
            <strong className="kpi-val">{list.length}</strong>
            <small className="kpi-sub">{activeCount} running / scheduled</small>
          </div>
          <div className="kpi-bars" aria-hidden="true">
            <i style={{ height: '35%' }} /><i style={{ height: '60%' }} /><i style={{ height: '48%' }} /><i style={{ height: '84%' }} /><i style={{ height: '96%' }} />
          </div>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Messages Sent</span>
            <strong className="kpi-val">{totalSent}</strong>
            <small className="kpi-sub">Batch-throttled & server-safe</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="broadcast" size={20} /></span>
        </div>
      </div>

      <div className="table-wrap">
        <div className="card-head">
          <div>
            <h3>Campaign History</h3>
            <small className="muted">Click any campaign to view live batch status, recipient report, and export CSV</small>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Template</th>
              <th>Status</th>
              <th>Batches & Progress</th>
              <th>Sent</th>
              <th>Delivered</th>
              <th>Pending</th>
              <th>Failed</th>
              <th className="acts">Action</th>
            </tr>
          </thead>
          <tbody>
            {list.map((b) => {
              const cooling = b.status === 'running' && cooldownLeft(b.next_batch_at) > 0;
              return (
                <tr key={b.id} className="click" onClick={() => setView(b.id)}>
                  <td>
                    <strong>{b.name}</strong>
                    <small className="block muted">
                      {new Date(b.created_at).toLocaleString('en-IN')}
                      {b.source_filename ? ` · ${b.source_filename}` : ''}
                    </small>
                  </td>
                  <td><span className="tagchip">{b.template_name}</span></td>
                  <td>
                    <span className={`pill ${cooling ? 'warn' : ST[b.status][0]}`}>
                      {cooling ? 'Cooldown' : ST[b.status][1]}
                    </span>
                  </td>
                  <td>
                    <div className="bar"><i style={{ width: `${pct(b.sent + b.failed, b.total)}%` }} /></div>
                    <small className="muted">
                      Batch {b.batches_completed}/{b.total_batches} · {b.batch_size}/batch ({b.batch_delay_sec}s delay)
                    </small>
                  </td>
                  <td><strong>{b.sent}</strong><small>of {b.total}</small></td>
                  <td><strong>{b.delivered}</strong><small>{b.read_count} read</small></td>
                  <td><strong>{b.pending}</strong></td>
                  <td>{b.failed ? <span className="bad-text">{b.failed}</span> : 0}</td>
                  <td className="acts" onClick={(e) => e.stopPropagation()}>
                    <button className="act-msg" onClick={() => startCopy(b)} title="Reuse these recipients in a new campaign">
                      <Icon name="copy" size={13} /> Copy as New
                    </button>
                  </td>
                </tr>
              );
            })}
            {!list.length && (
              <tr><td colSpan="9" className="empty">No broadcast campaigns yet. Click "New Broadcast" to launch your first campaign.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function NewBroadcast({ numberId, number, tenant, onOpenWallet, campaigns = [], copyFrom = null, onBack, onCreated }) {
  const [tpls, setTpls] = useState([]);
  const [tags, setTags] = useState([]);
  const [name, setName] = useState(() => (copyFrom ? `${copyFrom.name} (Copy)` : ''));
  const [tid, setTid] = useState('');
  const [media, setMedia] = useState('');
  const [mediaPreview, setMediaPreview] = useState(null);

  // Audience source: 'excel' | 'contacts' | 'campaign'
  const [sourceType, setSourceType] = useState(() => (copyFrom ? 'campaign' : 'excel'));
  const [fileInfo, setFileInfo] = useState(null); // { upload_id, filename, columns, total_rows, preview }
  const [uploading, setUploading] = useState(false);
  const [phoneCol, setPhoneCol] = useState('');
  const [nameCol, setNameCol] = useState('');
  const [excelStats, setExcelStats] = useState(null); // { valid, invalid, duplicates, opted_out, sample_row }
  const fileRef = useRef(null);

  // Saved contacts mode
  const [contactMode, setContactMode] = useState('all');
  const [pickTags, setPickTags] = useState([]);
  const [contactCount, setContactCount] = useState(null);

  // Old Campaign reuse mode
  const [sourceCampaignId, setSourceCampaignId] = useState(() => (copyFrom ? String(copyFrom.id) : ''));
  const [campaignFilter, setCampaignFilter] = useState('all');
  const [campaignStats, setCampaignStats] = useState(null); // { source_name, valid, opted_out, sample }

  // Template variable mapping
  const [vars, setVars] = useState([]);

  // Batch & Delay settings (server-safe defaults)
  const [batchSize, setBatchSize] = useState(() => copyFrom?.batch_size || 50);
  const [batchDelaySec, setBatchDelaySec] = useState(() => copyFrom?.batch_delay_sec ?? 15);
  const [msgDelayMs, setMsgDelayMs] = useState(() => copyFrom?.msg_delay_ms || 300);
  const [when, setWhen] = useState('');

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api(`/templates?number_id=${numberId}`).then((r) => {
      const approved = r.filter((t) => t.status === 'APPROVED');
      setTpls(approved);
      if (copyFrom) {
        const match = approved.find((x) => x.name === copyFrom.template_name && x.language === copyFrom.language)
          || approved.find((x) => x.name === copyFrom.template_name);
        if (match) setTid(String(match.id));
      }
    }).catch(() => {});
    api('/contacts/tags').then(setTags).catch(() => {});
  }, [numberId]); // eslint-disable-line

  const t = tpls.find((x) => String(x.id) === String(tid));
  const detectedVars = t ? [...String(t.body_text || '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])) : [];
  const varCount = t ? Math.max(Number(t.var_count || 0), detectedVars.length ? Math.max(...detectedVars) : 0) : 0;
  const needsMedia = t && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format);

  // Initialize variable mappings whenever template or source changes
  useEffect(() => {
    if (!t) { setVars([]); setMedia(''); return; }
    setMedia('');
    if (sourceType === 'excel') {
      const cols = fileInfo?.columns || [];
      setVars(Array.from({ length: varCount }, (_, idx) => (
        cols.length
          ? { type: 'column', column: cols[idx] || cols[0], value: '' }
          : { type: 'text', column: '', value: '' }
      )));
    } else {
      setVars(Array.from({ length: varCount }, () => ({ type: 'field', field: 'name', value: '' })));
    }
  }, [tid, varCount, sourceType, fileInfo?.upload_id]); // eslint-disable-line

  // Validate Excel recipients whenever upload/columns change
  useEffect(() => {
    if (sourceType !== 'excel' || !fileInfo?.upload_id || !phoneCol) { setExcelStats(null); return; }
    let on = true;
    api('/broadcasts/preview-excel', {
      method: 'POST',
      body: { number_id: numberId, upload_id: fileInfo.upload_id, phone_col: phoneCol, name_col: nameCol },
    }).then((r) => { if (on) setExcelStats(r); }).catch((e) => { if (on) setErr(e.message); });
    return () => { on = false; };
  }, [sourceType, numberId, fileInfo?.upload_id, phoneCol, nameCol]);

  // Saved contacts count
  useEffect(() => {
    if (sourceType !== 'contacts') return;
    const h = setTimeout(() => {
      api('/broadcasts/audience-count', {
        method: 'POST',
        body: { number_id: numberId, audience: { mode: contactMode, tags: pickTags } },
      }).then((r) => setContactCount(r.count)).catch(() => {});
    }, 250);
    return () => clearTimeout(h);
  }, [sourceType, numberId, contactMode, pickTags.join('|')]); // eslint-disable-line

  // Old campaign audience preview
  useEffect(() => {
    if (sourceType !== 'campaign' || !sourceCampaignId) { setCampaignStats(null); return; }
    let on = true;
    api('/broadcasts/preview-campaign', {
      method: 'POST',
      body: { number_id: numberId, source_campaign_id: sourceCampaignId, filter: campaignFilter },
    }).then((r) => { if (on) setCampaignStats(r); }).catch((e) => { if (on) setErr(e.message); });
    return () => { on = false; };
  }, [sourceType, numberId, sourceCampaignId, campaignFilter]);

  async function handleFileUpload(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setUploading(true); setErr('');
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api('/broadcasts/parse-file', { method: 'POST', body: fd });
      setFileInfo(r);
      setPhoneCol(r.detected_phone_col || r.columns[0] || '');
      setNameCol(r.detected_name_col || '');
    } catch (e2) {
      setErr(e2.message);
    }
    setUploading(false);
  }

  const setVar = (i, patch) => setVars(vars.map((v, j) => (j === i ? { ...v, ...patch } : v)));

  const sampleRow = excelStats?.sample_row || fileInfo?.preview?.[0] || null;
  const sampleCampaign = campaignStats?.sample || null;
  const previewLabels = vars.map((v, i) => {
    if (v.type === 'text') return v.value || `[Custom {{${i + 1}}}]`;
    if (sourceType === 'excel') {
      if (v.column && sampleRow && sampleRow[v.column]) return sampleRow[v.column];
      return v.column ? `[${v.column}]` : `{{${i + 1}}}`;
    }
    if (sourceType === 'campaign' && sampleCampaign) {
      if (v.field === 'phone') return sampleCampaign.phone || '[Phone]';
      if (v.field === 'email') return sampleCampaign.email || '[Email]';
      return sampleCampaign.name || sampleCampaign.phone || '[Name]';
    }
    return { name: '[Contact Name]', phone: '[Phone]', email: '[Email]' }[v.field] || `{{${i + 1}}}`;
  });

  const recipientCount = sourceType === 'excel'
    ? (excelStats?.valid ?? 0)
    : sourceType === 'campaign'
      ? (campaignStats?.valid ?? 0)
      : (contactCount ?? 0);
  const safeBatchSize = Math.max(1, Math.min(500, Number(batchSize) || 50));
  const safeDelaySec = Math.max(0, Math.min(3600, Number(batchDelaySec) || 0));
  const safeMsgMs = Math.max(150, Math.min(5000, Number(msgDelayMs) || 300));
  const totalBatches = recipientCount ? Math.ceil(recipientCount / safeBatchSize) : 0;
  const estSeconds = recipientCount
    ? Math.round((recipientCount * (safeMsgMs + 250)) / 1000 + Math.max(0, totalBatches - 1) * safeDelaySec)
    : 0;
  const estLabel = estSeconds >= 60 ? `~${Math.ceil(estSeconds / 60)} min` : `~${estSeconds}s`;

  const fmt = needsMedia ? String(t.header_format).toUpperCase() : null;
  const rawTplCat = String(t?.category || 'MARKETING').toUpperCase();
  const rateKey = rawTplCat === 'MARKETING'
    ? (fmt === 'IMAGE' ? 'MARKETING_IMAGE' : fmt === 'VIDEO' ? 'MARKETING_VIDEO' : fmt === 'DOCUMENT' ? 'MARKETING_DOCUMENT' : 'MARKETING_TEXT')
    : rawTplCat;
  const tplCat = {
    MARKETING_TEXT: 'Marketing (Text)',
    MARKETING_IMAGE: 'Marketing (Image)',
    MARKETING_VIDEO: 'Marketing (Video)',
    MARKETING_DOCUMENT: 'Marketing (PDF)',
    UTILITY: 'Utility',
    AUTHENTICATION: 'Authentication',
    SERVICE: 'Service (24h)',
  }[rateKey] || rateKey;
  const unitRate = Number(tenant?.rates?.[rateKey] ?? tenant?.rates?.[rawTplCat] ?? (rawTplCat === 'UTILITY' || rawTplCat === 'AUTHENTICATION' ? 0.2 : 0.95));
  const estCost = Number((recipientCount * unitRate).toFixed(2));
  const walletBal = Number(tenant?.wallet_balance ?? 0);
  const lowWallet = unitRate > 0 && walletBal < estCost;
  const zeroWallet = unitRate > 0 && walletBal < unitRate;

  async function go(e) {
    e.preventDefault();
    if (!t || !recipientCount) return;
    if (!window.confirm(`Send "${t.name}" to ${recipientCount} recipients in ${totalBatches} batch(es) of ${safeBatchSize} (${safeDelaySec}s delay between batches)?`)) return;
    setBusy(true); setErr('');
    try {
      const r = await api('/broadcasts', {
        method: 'POST',
        body: {
          number_id: numberId,
          name,
          template_id: t.id,
          source_type: sourceType,
          upload_id: sourceType === 'excel' ? fileInfo?.upload_id : null,
          phone_col: sourceType === 'excel' ? phoneCol : null,
          name_col: sourceType === 'excel' ? nameCol : null,
          source_campaign_id: sourceType === 'campaign' ? Number(sourceCampaignId) : null,
          campaign_filter: sourceType === 'campaign' ? campaignFilter : null,
          audience: sourceType === 'contacts' ? { mode: contactMode, tags: pickTags } : null,
          vars,
          header_media_url: media,
          batch_size: safeBatchSize,
          batch_delay_sec: safeDelaySec,
          msg_delay_ms: safeMsgMs,
          scheduled_at: when ? new Date(when).toISOString() : null,
        },
      });
      onCreated(r.id);
    } catch (e2) {
      setErr(e2.message);
    }
    setBusy(false);
  }

  return (
    <div className="page wide-page">
      <button className="btn small" onClick={onBack}><Icon name="back" size={14} /> Back to Campaigns</button>
      <div className="page-head mt">
        <div>
          <h2>Create Broadcast Campaign</h2>
          <p className="muted">Number: <strong>{number?.label}</strong> · Select template, upload Excel/CSV, map variables, and configure safe batching.</p>
        </div>
      </div>

      <form className="bc-wizard" onSubmit={go}>
        {/* STEP 1: Select Approved Template */}
        <div className="panel step-card">
          <div className="step-head">
            <span className="step-num">1</span>
            <div>
              <h3>Select Approved Template</h3>
              <small className="muted">Choose your Meta-approved template and give this campaign a name</small>
            </div>
          </div>

          <div className="form-grid mt">
            <label>Campaign Name
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. December Offer Campaign" required />
            </label>
            <div className="field-block">
              <span className="field-label">Approved Template</span>
              <TemplateSelect templates={tpls} value={tid} onChange={setTid} placeholder="Search & select a template…" />
            </div>
          </div>

          {!tpls.length && <div className="notice bad mt">No approved templates found. Go to the Templates page and click "Sync from Meta".</div>}

          {t && (
            <div className="mt">
              <div className="row-between">
                <span className="muted small-label">Live Message Preview {sampleRow ? '(using Row 1 from Excel)' : ''}</span>
                <span className="pill ok">{t.var_count} {t.var_count === 1 ? 'Variable' : 'Variables'}</span>
              </div>
              {t.header_text && <div className="tpl-prev head mt">{t.header_text}</div>}
              <div className="tpl-prev mt">
                {needsMedia && t.header_format === 'IMAGE' && mediaPreview && (
                  <img className="tpl-prev-img" src={mediaPreview} alt="Header preview" />
                )}
                {fill(t.body_text, previewLabels)}
              </div>
              {t.footer_text && <div className="tpl-foot mt">{t.footer_text}</div>}
              {needsMedia && (
                <HeaderMediaInput
                  numberId={numberId}
                  format={t.header_format}
                  value={media}
                  onChange={setMedia}
                  onPreview={setMediaPreview}
                />
              )}
            </div>
          )}
        </div>

        {/* STEP 2: Upload Excel / CSV & Match Template Variables */}
        <div className="panel step-card">
          <div className="step-head">
            <span className="step-num">2</span>
            <div style={{ flex: 1 }}>
              <h3>Select Audience & Map Template Variables</h3>
              <small className="muted">Upload Excel/CSV, pick Saved Contacts, or reuse recipients from an Old Campaign</small>
            </div>
            <div className="seg-toggle">
              <button type="button" className={sourceType === 'excel' ? 'on' : ''} onClick={() => setSourceType('excel')}>Excel / CSV</button>
              <button type="button" className={sourceType === 'contacts' ? 'on' : ''} onClick={() => setSourceType('contacts')}>Saved Contacts</button>
              <button type="button" className={sourceType === 'campaign' ? 'on' : ''} onClick={() => setSourceType('campaign')}>Old Campaign</button>
            </div>
          </div>

          {sourceType === 'excel' ? (
            <div className="mt">
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={handleFileUpload} />
              <div className="upload-zone" onClick={() => fileRef.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && fileRef.current?.click()}>
                <span className="upload-ic"><Icon name="upload" size={22} /></span>
                <div>
                  <strong>{uploading ? 'Reading spreadsheet…' : fileInfo ? fileInfo.filename : 'Click to upload Excel (.xlsx, .xls) or CSV file'}</strong>
                  <small className="muted block">
                    {fileInfo
                      ? `${fileInfo.total_rows} rows · ${fileInfo.columns.length} columns detected · Click to replace file`
                      : 'Supports up to 15,000 rows · 10-digit numbers automatically get country code (91)'}
                  </small>
                </div>
              </div>

              {fileInfo && (
                <>
                  {excelStats && (
                    <div className="excel-summary mt">
                      <span className="pill ok">{excelStats.valid} Valid Recipients</span>
                      {excelStats.duplicates > 0 && <span className="pill warn">{excelStats.duplicates} Duplicates Skipped</span>}
                      {excelStats.invalid > 0 && <span className="pill bad">{excelStats.invalid} Invalid Phones Skipped</span>}
                      {excelStats.opted_out > 0 && <span className="pill bad">{excelStats.opted_out} Opted-Out Skipped</span>}
                    </div>
                  )}

                  {/* Side-by-side Mapping: Template Variable == Excel Column / Custom */}
                  <div className="map-box mt">
                    <div className="map-head">
                      <span>Template Variable</span>
                      <span />
                      <span>Excel Column / Custom Value</span>
                    </div>

                    {/* Phone Number Mapping Row */}
                    <div className="map-row">
                      <div className="map-left">
                        <span className="var-tag phone">Phone *</span>
                        <span className="map-desc">WhatsApp Number</span>
                      </div>
                      <span className="map-eq">=</span>
                      <div className="map-right">
                        <select value={phoneCol} onChange={(e) => setPhoneCol(e.target.value)} required>
                          <option value="">Select Excel Phone Column…</option>
                          {fileInfo.columns.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </div>
                    </div>

                    {/* Template Variables {{1}}, {{2}}... Mapping Rows */}
                    {!t && (
                      <div className="map-hint">Select a template in Step 1 above to map <code>{'{{1}}'}</code>, <code>{'{{2}}'}</code> variables here.</div>
                    )}
                    {t && varCount === 0 && (
                      <div className="map-hint">This template has no variables — only the Phone column above is required.</div>
                    )}
                    {t && vars.map((v, i) => (
                      <div className="map-row" key={i}>
                        <div className="map-left">
                          <span className="var-tag">{'{{'}{i + 1}{'}}'}</span>
                          <span className="map-desc">Template Variable {i + 1}</span>
                        </div>
                        <span className="map-eq">=</span>
                        <div className="map-right">
                          <select
                            value={v.type === 'text' ? '__CUSTOM__' : (v.column || '')}
                            onChange={(e) => {
                              if (e.target.value === '__CUSTOM__') setVar(i, { type: 'text', column: '' });
                              else setVar(i, { type: 'column', column: e.target.value, value: '' });
                            }}
                            required
                          >
                            <option value="">Select Excel Column or Custom…</option>
                            {fileInfo.columns.map((col) => (
                              <option key={col} value={col}>{col}</option>
                            ))}
                            <option value="__CUSTOM__">Custom (Type fixed value)</option>
                          </select>
                          {v.type === 'text' && (
                            <input
                              className="map-custom-input"
                              placeholder={`Type custom value for {{${i + 1}}} (sent to all)`}
                              value={v.value}
                              onChange={(e) => setVar(i, { value: e.target.value })}
                              required
                            />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {fileInfo.preview?.length > 0 && (
                    <div className="preview-table-wrap mt">
                      <table>
                        <thead>
                          <tr>{fileInfo.columns.map((c) => <th key={c}>{c}</th>)}</tr>
                        </thead>
                        <tbody>
                          {fileInfo.preview.slice(0, 3).map((row, idx) => (
                            <tr key={idx}>{fileInfo.columns.map((c) => <td key={c}>{row[c] || '—'}</td>)}</tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : sourceType === 'campaign' ? (
            <div className="mt">
              <div className="form-grid">
                <label>Previous Campaign *
                  <select value={sourceCampaignId} onChange={(e) => setSourceCampaignId(e.target.value)} required>
                    <option value="">Select an old campaign…</option>
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.total} users · {new Date(c.created_at).toLocaleDateString('en-IN')})
                      </option>
                    ))}
                  </select>
                </label>
                <label>Which Recipients to Include
                  <select value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)}>
                    <option value="all">All Recipients</option>
                    <option value="sent">Sent / Delivered</option>
                    <option value="delivered">Delivered Only</option>
                    <option value="read">Read Only</option>
                    <option value="unread_delivered">Delivered (Not Read)</option>
                    <option value="failed">Failed Only</option>
                    <option value="pending">Pending Only</option>
                  </select>
                </label>
              </div>

              {!campaigns.length && (
                <div className="notice bad mt">No previous campaigns found for this number yet.</div>
              )}

              {campaignStats && (
                <div className="excel-summary mt">
                  <span className="pill ok">{campaignStats.valid} Eligible Recipients</span>
                  {campaignStats.opted_out > 0 && <span className="pill bad">{campaignStats.opted_out} Opted-Out Skipped</span>}
                </div>
              )}

              {t && varCount > 0 && (
                <div className="map-box mt">
                  <div className="map-head">
                    <span>Template Variable</span>
                    <span />
                    <span>Recipient Field / Custom Value</span>
                  </div>
                  {vars.map((v, i) => (
                    <div className="map-row" key={i}>
                      <div className="map-left">
                        <span className="var-tag">{'{{'}{i + 1}{'}}'}</span>
                        <span className="map-desc">Template Variable {i + 1}</span>
                      </div>
                      <span className="map-eq">=</span>
                      <div className="map-right">
                        <select
                          value={v.type === 'text' ? '__CUSTOM__' : (v.field || 'name')}
                          onChange={(e) => {
                            if (e.target.value === '__CUSTOM__') setVar(i, { type: 'text' });
                            else setVar(i, { type: 'field', field: e.target.value, value: '' });
                          }}
                        >
                          <option value="name">Recipient Name</option>
                          <option value="phone">Phone Number</option>
                          <option value="email">Email Address</option>
                          <option value="__CUSTOM__">Custom (Type fixed value)</option>
                        </select>
                        {v.type === 'text' && (
                          <input
                            className="map-custom-input"
                            placeholder={`Type custom value for {{${i + 1}}} (sent to all)`}
                            value={v.value}
                            onChange={(e) => setVar(i, { value: e.target.value })}
                            required
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mt">
              <div className="radio-row">
                <label className="check"><input type="radio" checked={contactMode === 'all'} onChange={() => setContactMode('all')} /> All Saved Contacts</label>
                <label className="check"><input type="radio" checked={contactMode === 'tags'} onChange={() => setContactMode('tags')} /> Filter by Tags</label>
              </div>
              {contactMode === 'tags' && (
                <div className="tag-pick">
                  {tags.map((tg) => (
                    <button type="button" key={tg.id} className={pickTags.includes(tg.name) ? 'chip on' : 'chip'}
                      onClick={() => setPickTags(pickTags.includes(tg.name) ? pickTags.filter((x) => x !== tg.name) : [...pickTags, tg.name])}>
                      {tg.name} ({tg.count})
                    </button>
                  ))}
                  {!tags.length && <span className="muted">No tags available yet.</span>}
                </div>
              )}
              <p className="count-line">{contactCount === null ? 'Calculating…' : <><strong>{contactCount}</strong> eligible contacts</>}</p>

              {t && varCount > 0 && (
                <div className="map-box mt">
                  <div className="map-head">
                    <span>Template Variable</span>
                    <span />
                    <span>Contact Field / Custom Value</span>
                  </div>
                  {vars.map((v, i) => (
                    <div className="map-row" key={i}>
                      <div className="map-left">
                        <span className="var-tag">{'{{'}{i + 1}{'}}'}</span>
                        <span className="map-desc">Template Variable {i + 1}</span>
                      </div>
                      <span className="map-eq">=</span>
                      <div className="map-right">
                        <select
                          value={v.type === 'text' ? '__CUSTOM__' : (v.field || 'name')}
                          onChange={(e) => {
                            if (e.target.value === '__CUSTOM__') setVar(i, { type: 'text' });
                            else setVar(i, { type: 'field', field: e.target.value, value: '' });
                          }}
                        >
                          <option value="name">Contact Name</option>
                          <option value="phone">Phone Number</option>
                          <option value="email">Email Address</option>
                          <option value="__CUSTOM__">Custom (Type fixed value)</option>
                        </select>
                        {v.type === 'text' && (
                          <input
                            className="map-custom-input"
                            placeholder={`Type custom value for {{${i + 1}}} (sent to all)`}
                            value={v.value}
                            onChange={(e) => setVar(i, { value: e.target.value })}
                            required
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* STEP 3: Batching, Delay & Launch (Anti-Overload) */}
        <div className="panel step-card">
          <div className="step-head">
            <span className="step-num">3</span>
            <div>
              <h3>Batching, Delay & Schedule (Server-Safe Mode)</h3>
              <small className="muted">Control how many users receive messages per batch and the cooldown pause between batches so your server never overloads</small>
            </div>
          </div>

          <div className="batch-grid mt">
            <label>Users per Batch
              <input type="number" min={1} max={500} value={batchSize} onChange={(e) => setBatchSize(e.target.value)} required />
              <small className="muted">Recommended: 30–50 users</small>
            </label>
            <label>Delay Between Batches (seconds)
              <input type="number" min={0} max={3600} value={batchDelaySec} onChange={(e) => setBatchDelaySec(e.target.value)} required />
              <small className="muted">Cooldown pause after each batch</small>
            </label>
            <label>Delay Between Messages (ms)
              <input type="number" min={150} max={5000} step={50} value={msgDelayMs} onChange={(e) => setMsgDelayMs(e.target.value)} required />
              <small className="muted">Recommended: 300ms (low CPU)</small>
            </label>
            <label>Schedule Time (optional)
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
              <small className="muted">Leave empty to start right away</small>
            </label>
          </div>

          {recipientCount > 0 && (
            <div className="spotlight-bar mt" style={{ marginBottom: 0 }}>
              <div className="spotlight-left">
                <span className="spotlight-orb"><Icon name="broadcast" size={16} /></span>
                <div>
                  <div className="spotlight-eyebrow">BATCH PLAN & ESTIMATED WALLET COST ({tplCat} · ₹{unitRate.toFixed(2)}/msg)</div>
                  <div className="spotlight-text">
                    <strong>{recipientCount}</strong> recipients → <strong>{totalBatches} {totalBatches === 1 ? 'batch' : 'batches'}</strong> of {safeBatchSize} ({safeDelaySec}s delay · {estLabel}) · Est. Cost: <strong>₹{estCost.toFixed(2)}</strong> · Wallet: <strong>₹{walletBal.toFixed(2)}</strong>
                  </div>
                </div>
              </div>
              {lowWallet && onOpenWallet && (
                <button type="button" className="spotlight-cta" onClick={onOpenWallet}>
                  Recharge Wallet <Icon name="chevronRight" size={14} />
                </button>
              )}
            </div>
          )}
          {recipientCount > 0 && lowWallet && (
            <div className="notice bad mt" style={{ marginBottom: 0 }}>
              {zeroWallet
                ? `Insufficient wallet balance (₹${walletBal.toFixed(2)}). Recharge at least ₹${unitRate.toFixed(2)} to start sending.`
                : `Wallet balance (₹${walletBal.toFixed(2)}) is lower than estimated campaign cost (₹${estCost.toFixed(2)}). Campaign will auto-pause when balance runs out.`}
            </div>
          )}

          {err && <div className="error mt">{err}</div>}
          <div className="row-end">
            <button type="button" className="btn" onClick={onBack}>Cancel</button>
            <button className="btn primary" disabled={busy || !t || !recipientCount || (needsMedia && !media) || zeroWallet}>
              {busy ? 'Creating Campaign…' : when ? 'Schedule Campaign' : 'Launch Broadcast'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function Detail({ id, socket, onBack, onCopy }) {
  const [d, setD] = useState(null);
  const [st, setSt] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ page });
    if (st) p.set('status', st);
    if (batchFilter) p.set('batch', batchFilter);
    if (q) p.set('q', q);
    try { setD(await api(`/broadcasts/${id}?${p}`)); } catch { /* ignore */ }
  }, [id, st, batchFilter, q, page]);

  useEffect(() => { setPage(1); }, [st, batchFilter, q]);
  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  // Light fallback poll (8s) + instant live Socket.io updates
  useEffect(() => {
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    const onProg = (p) => {
      if (p.id !== id) return;
      setD((cur) => (cur ? { ...cur, broadcast: { ...cur.broadcast, ...p } } : cur));
      if (p.phase === 'done' || p.phase === 'cooldown') load();
    };
    socket.on('broadcast:progress', onProg);
    return () => socket.off('broadcast:progress', onProg);
  }, [socket, id, load]);

  // 1-second local countdown timer while cooling down between batches
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  async function act(path, method = 'POST') {
    setErr('');
    try {
      await api(`/broadcasts/${id}${path}`, { method });
      if (method === 'DELETE') onBack();
      else load();
    } catch (e) { setErr(e.message); }
  }

  async function downloadCsv() {
    const r = await fetch(`/api/broadcasts/${id}/export`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!r.ok) return;
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(d?.broadcast?.name || 'broadcast').replace(/[^a-z0-9_-]+/gi, '_')}_report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!d) return <div className="page wide-page"><div className="empty panel">Loading campaign report…</div></div>;
  const b = d.broadcast;
  const progressPct = pct(b.sent + b.failed, b.total);
  const cool = b.status === 'running' ? cooldownLeft(b.next_batch_at) : 0;
  void tick;

  return (
    <div className="page wide-page">
      <button className="btn small" onClick={onBack}><Icon name="back" size={14} /> Back to Campaign History</button>

      <div className="page-head mt">
        <div>
          <h2>
            {b.name} <span className={`pill ${cool > 0 ? 'warn' : ST[b.status][0]}`}>{cool > 0 ? 'Cooling Down' : ST[b.status][1]}</span>
          </h2>
          <p className="muted">
            Template: <strong>{b.template_name}</strong> ({b.language})
            {b.source_filename ? ` · File: ${b.source_filename}` : ''}
            {b.scheduled_at && b.status === 'scheduled' ? ` · Scheduled for ${new Date(b.scheduled_at).toLocaleString('en-IN')}` : ''}
          </p>
        </div>
        <div className="row-gap">
          <button className="btn small primary" onClick={() => onCopy && onCopy(b)}><Icon name="copy" size={14} /> Copy as New Campaign</button>
          <button className="btn small" onClick={downloadCsv}><Icon name="file" size={14} /> Export CSV Report</button>
          {b.status === 'running' && <button className="btn small" onClick={() => act('/pause')}>Pause</button>}
          {b.status === 'paused' && <button className="btn small primary" onClick={() => act('/resume')}>Resume</button>}
          {['running', 'paused', 'scheduled'].includes(b.status) && (
            <button className="btn small danger" onClick={() => window.confirm('Cancel this broadcast? Remaining messages will not be sent.') && act('/cancel')}>Cancel</button>
          )}
          {b.failed > 0 && <button className="btn small" onClick={() => act('/retry-failed')}>Retry Failed ({b.failed})</button>}
          {b.status !== 'running' && (
            <button className="act-btn del" title="Delete campaign" onClick={() => window.confirm('Delete this campaign permanently?') && act('', 'DELETE')}>
              <Icon name="trash" size={15} />
            </button>
          )}
        </div>
      </div>

      {err && <div className="error">{err}</div>}
      {b.status === 'paused' && (
        <div className="notice bad">Campaign is paused. Click Resume to continue sending remaining batches.</div>
      )}

      {/* Live Batch Progress Spotlight Banner */}
      <div className="spotlight-bar">
        <div className="spotlight-left">
          <span className="spotlight-orb"><Icon name="broadcast" size={16} /></span>
          <div>
            <div className="spotlight-eyebrow">
              {b.status === 'done'
                ? 'CAMPAIGN COMPLETED'
                : cool > 0
                  ? `BATCH COOLDOWN · NEXT BATCH IN ${cool}s`
                  : b.status === 'running'
                    ? `LIVE SENDING · BATCH ${Math.min(b.batches_completed + 1, b.total_batches)} OF ${b.total_batches}`
                    : `STATUS · ${ST[b.status][1].toUpperCase()}`}
            </div>
            <div className="spotlight-text">
              <strong>{b.batches_completed} / {b.total_batches}</strong> batches completed · <strong>{b.sent}</strong> sent · <strong>{b.pending}</strong> pending · Batch config: {b.batch_size} users / {b.batch_delay_sec}s delay ({b.msg_delay_ms}ms pacing)
            </div>
          </div>
        </div>
        <span className="spotlight-cta" style={{ cursor: 'default' }}>{progressPct}% Done</span>
      </div>

      {/* 6 Stat Cards */}
      <div className="stats">
        {[
          ['Total', b.total],
          ['Batches Done', `${b.batches_completed}/${b.total_batches}`],
          ['Sent', b.sent],
          ['Delivered', b.delivered],
          ['Read', b.read_count],
          ['Pending', b.pending],
          ['Failed', b.failed],
        ].map(([k, v]) => (
          <div key={k} className="stat"><strong>{v}</strong><span>{k}</span></div>
        ))}
      </div>

      <div className="bar big"><i style={{ width: `${progressPct}%` }} /></div>
      <div className="tpl-prev">{b.body_text}</div>

      {/* Recipient Filter Bar */}
      <div className="toolbar">
        <div className="search grow">
          <Icon name="search" size={16} />
          <input placeholder="Search recipient by phone or name" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="Filter by status">
          <option value="">All Statuses ({b.total})</option>
          <option value="pending">Pending ({b.pending})</option>
          <option value="sent">Sent</option>
          <option value="delivered">Delivered ({b.delivered})</option>
          <option value="read">Read ({b.read_count})</option>
          <option value="failed">Failed ({b.failed})</option>
        </select>
        {b.total_batches > 1 && (
          <select value={batchFilter} onChange={(e) => setBatchFilter(e.target.value)} aria-label="Filter by batch">
            <option value="">All Batches ({b.total_batches})</option>
            {Array.from({ length: b.total_batches }, (_, i) => (
              <option key={i + 1} value={i + 1}>Batch #{i + 1}</option>
            ))}
          </select>
        )}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Batch</th>
              <th>Name</th>
              <th>Phone</th>
              <th>Status</th>
              <th>Sent At</th>
              <th>Error / Details</th>
            </tr>
          </thead>
          <tbody>
            {d.recipients.map((r) => (
              <tr key={r.id}>
                <td><span className="tagchip">Batch #{r.batch_no || 1}</span></td>
                <td><strong>{r.name || '—'}</strong></td>
                <td>+{r.phone}</td>
                <td><span className={`pill ${RST[r.status]}`}>{r.status}</span></td>
                <td className="muted">{r.sent_at ? new Date(r.sent_at).toLocaleString('en-IN') : '—'}</td>
                <td className="bad-text">{r.error_text || '—'}</td>
              </tr>
            ))}
            {!d.recipients.length && <tr><td colSpan="6" className="empty">No recipients match this filter.</td></tr>}
          </tbody>
        </table>
      </div>

      {d.pages > 1 && (
        <div className="pager">
          <button className="btn small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {d.pages} ({d.filtered_total} recipients)</span>
          <button className="btn small" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
