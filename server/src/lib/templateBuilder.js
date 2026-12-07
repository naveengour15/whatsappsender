const pool = require('../db');
const wa = require('./whatsapp');

function toRow(tenantId, numberId, t) {
  const comps = t.components || [];
  const body = comps.find((c) => c.type === 'BODY');
  const header = comps.find((c) => c.type === 'HEADER');
  const footer = comps.find((c) => c.type === 'FOOTER');
  const buttons = comps.find((c) => c.type === 'BUTTONS');
  const idx = [...String(body?.text || '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  const isAuth = String(t.category || '').toUpperCase() === 'AUTHENTICATION';
  const varCount = idx.length ? Math.max(...idx) : (isAuth ? 1 : 0);
  const bodyText = body?.text || (isAuth ? '{{1}} is your verification code.' : '');
  const reason = t.rejected_reason && t.rejected_reason !== 'NONE' ? String(t.rejected_reason).slice(0, 480) : null;
  return [
    tenantId,
    numberId,
    t.id || null,
    t.name,
    t.language,
    t.category || null,
    t.status || null,
    bodyText,
    varCount,
    header?.format || null,
    header?.text || null,
    footer?.text || null,
    buttons ? JSON.stringify(buttons.buttons || []) : null,
    reason,
  ];
}

const UPSERT = `INSERT INTO templates (tenant_id, number_id, meta_id, name, language, category, status, body_text, var_count, header_format, header_text, footer_text, buttons_json, rejected_reason)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON DUPLICATE KEY UPDATE meta_id=VALUES(meta_id), category=VALUES(category), status=VALUES(status), body_text=VALUES(body_text),
    var_count=VALUES(var_count), header_format=VALUES(header_format), header_text=VALUES(header_text), footer_text=VALUES(footer_text),
    buttons_json=VALUES(buttons_json), rejected_reason=VALUES(rejected_reason), synced_at=CURRENT_TIMESTAMP`;

async function syncNumberTemplates(tenantId, numberId) {
  const n = await wa.getNumber(numberId);
  if (!n || Number(n.tenant_id) !== Number(tenantId)) {
    const err = new Error('WhatsApp number not found.');
    err.status = 404;
    throw err;
  }
  const list = await wa.listTemplates(n);
  const keep = [];
  for (const t of list) {
    await pool.query(UPSERT, toRow(tenantId, n.id, t));
    keep.push(`${t.name}|${t.language}`);
  }
  const [all] = await pool.query('SELECT id, name, language FROM templates WHERE tenant_id=? AND number_id=?', [tenantId, n.id]);
  const stale = all.filter((r) => !keep.includes(`${r.name}|${r.language}`)).map((r) => r.id);
  if (stale.length) {
    await pool.query(`DELETE FROM templates WHERE tenant_id=? AND id IN (${stale.map(() => '?').join(',')})`, [tenantId, ...stale]);
  }
  return { count: list.length };
}

function validateSampleFile(format, file) {
  if (!file) {
    const err = new Error('Please choose a sample file to upload.');
    err.status = 400;
    throw err;
  }
  const fmt = String(format || '').toUpperCase();
  const mime = file.mimetype || 'application/octet-stream';
  if (fmt === 'IMAGE') {
    if (!/^image\/(jpeg|png)$/i.test(mime)) {
      const err = new Error('Header sample image must be JPG or PNG.');
      err.status = 400; throw err;
    }
    if (file.size > 5 * 1024 * 1024) {
      const err = new Error('Sample image must be smaller than 5 MB.');
      err.status = 400; throw err;
    }
  } else if (fmt === 'VIDEO') {
    if (!/^video\/mp4$/i.test(mime)) {
      const err = new Error('Header sample video must be MP4.');
      err.status = 400; throw err;
    }
    if (file.size > 16 * 1024 * 1024) {
      const err = new Error('Sample video must be smaller than 16 MB.');
      err.status = 400; throw err;
    }
  } else if (fmt === 'DOCUMENT') {
    if (!/^application\/pdf$/i.test(mime)) {
      const err = new Error('Header sample document must be PDF.');
      err.status = 400; throw err;
    }
    if (file.size > 16 * 1024 * 1024) {
      const err = new Error('Sample PDF must be smaller than 16 MB.');
      err.status = 400; throw err;
    }
  } else {
    const err = new Error('Header format must be IMAGE, VIDEO, or DOCUMENT.');
    err.status = 400; throw err;
  }
  return { fmt, mime };
}

async function uploadSampleForNumber(tenantId, numberId, format, file) {
  const n = await wa.getNumber(numberId);
  if (!n || Number(n.tenant_id) !== Number(tenantId)) {
    const err = new Error('WhatsApp number not found.');
    err.status = 404;
    throw err;
  }
  const { fmt, mime } = validateSampleFile(format, file);
  const filename = Buffer.from(file.originalname || `sample.${fmt.toLowerCase()}`, 'latin1').toString('utf8');
  const handle = await wa.uploadTemplateSample(n, file.buffer, mime, filename);
  return { handle, format: fmt, filename };
}

function buildComponents(input = {}) {
  const cat = String(input.category || 'MARKETING').toUpperCase();
  if (!['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(cat)) {
    const err = new Error('Category must be MARKETING, UTILITY, or AUTHENTICATION.');
    err.status = 400; throw err;
  }

  // AUTHENTICATION (OTP) standard Meta schema
  if (cat === 'AUTHENTICATION') {
    const components = [
      { type: 'BODY', add_security_recommendation: input.auth_add_security !== false },
    ];
    const expMins = Number(input.auth_expiry_minutes || 0);
    if (expMins >= 1 && expMins <= 90) {
      components.push({ type: 'FOOTER', code_expiration_minutes: Math.round(expMins) });
    }
    const copyText = String(input.auth_button_text || 'Copy Code').trim().slice(0, 25) || 'Copy Code';
    components.push({
      type: 'BUTTONS',
      buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: copyText }],
    });
    return { cat, components };
  }

  // MARKETING & UTILITY templates
  const components = [];
  const hdrFmt = String(input.header_format || 'NONE').toUpperCase();
  if (hdrFmt === 'TEXT') {
    const hText = String(input.header_text || '').trim();
    if (!hText) { const e = new Error('Header text is required when Text header is selected.'); e.status = 400; throw e; }
    if (hText.length > 60) { const e = new Error('Header text cannot exceed 60 characters.'); e.status = 400; throw e; }
    const hComp = { type: 'HEADER', format: 'TEXT', text: hText };
    if (/\{\{\s*1\s*\}\}/.test(hText)) {
      const hEx = String(input.header_example || '').trim();
      if (!hEx) { const e = new Error('Provide an example value for header variable {{1}}.'); e.status = 400; throw e; }
      hComp.example = { header_text: [hEx] };
    }
    components.push(hComp);
  } else if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(hdrFmt)) {
    const handle = String(input.header_handle || '').trim();
    if (!handle) {
      const e = new Error(`Please upload a sample ${hdrFmt.toLowerCase()} file for Meta template review.`);
      e.status = 400; throw e;
    }
    components.push({
      type: 'HEADER',
      format: hdrFmt,
      example: { header_handle: [handle] },
    });
  }

  const body = String(input.body || '').trim();
  if (!body) { const e = new Error('Template body text is required.'); e.status = 400; throw e; }
  if (body.length > 1024) { const e = new Error('Body text cannot exceed 1024 characters.'); e.status = 400; throw e; }

  const idx = [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  const vars = idx.length ? Math.max(...idx) : 0;
  const ex = Array.isArray(input.examples) ? input.examples.map((x) => String(x || '').trim()) : [];
  if (vars > 0 && ex.slice(0, vars).some((x) => !x)) {
    const e = new Error(`Meta requires a sample example value for each variable ({{1}}..{{${vars}}}).`);
    e.status = 400; throw e;
  }
  const bodyComp = { type: 'BODY', text: body };
  if (vars > 0) bodyComp.example = { body_text: [ex.slice(0, vars)] };
  components.push(bodyComp);

  const footer = String(input.footer || '').trim();
  if (footer) {
    if (footer.length > 60) { const e = new Error('Footer cannot exceed 60 characters.'); e.status = 400; throw e; }
    components.push({ type: 'FOOTER', text: footer });
  }

  // Optional Interactive Buttons (Quick Reply / Website URL / Phone Call / Copy Code)
  const rawBtns = Array.isArray(input.buttons) ? input.buttons : [];
  if (rawBtns.length > 0) {
    if (rawBtns.length > 10) { const e = new Error('Maximum 10 buttons allowed per template.'); e.status = 400; throw e; }
    const builtBtns = [];
    for (const b of rawBtns) {
      const bType = String(b.type || '').toUpperCase();
      if (bType === 'QUICK_REPLY') {
        const text = String(b.text || '').trim().slice(0, 25);
        if (!text) { const e = new Error('Quick Reply button text is required.'); e.status = 400; throw e; }
        builtBtns.push({ type: 'QUICK_REPLY', text });
      } else if (bType === 'URL') {
        const text = String(b.text || '').trim().slice(0, 25);
        const url = String(b.url || '').trim();
        if (!text || !/^https?:\/\//i.test(url)) {
          const e = new Error('Website URL button requires button label and a valid https:// URL.');
          e.status = 400; throw e;
        }
        const btn = { type: 'URL', text, url };
        if (/\{\{\s*1\s*\}\}/.test(url) && b.example) btn.example = [String(b.example).trim()];
        builtBtns.push(btn);
      } else if (bType === 'PHONE_NUMBER') {
        const text = String(b.text || '').trim().slice(0, 25);
        const phone = String(b.phone_number || '').trim();
        if (!text || phone.replace(/\D+/g, '').length < 8) {
          const e = new Error('Call Phone button requires button label and valid phone number with country code (e.g. +919876543210).');
          e.status = 400; throw e;
        }
        builtBtns.push({ type: 'PHONE_NUMBER', text, phone_number: phone.startsWith('+') ? phone : `+${phone.replace(/\D+/g, '')}` });
      } else if (bType === 'COPY_CODE') {
        const example = String(b.example || 'SAVE20').trim().slice(0, 15);
        builtBtns.push({ type: 'COPY_CODE', example });
      }
    }
    if (builtBtns.length) components.push({ type: 'BUTTONS', buttons: builtBtns });
  }

  return { cat, components };
}

async function createNumberTemplate(tenantId, numberId, input = {}) {
  const n = await wa.getNumber(numberId);
  if (!n || Number(n.tenant_id) !== Number(tenantId)) {
    const err = new Error('WhatsApp number not found.');
    err.status = 404;
    throw err;
  }

  const name = String(input.name || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) {
    const err = new Error('Template name must use only lowercase letters, numbers, and underscores (e.g. diwali_offer_2026).');
    err.status = 400; throw err;
  }
  const language = String(input.language || 'en').trim() || 'en';
  const { cat, components } = buildComponents(input);

  const payload = { name, language, category: cat, components };
  const r = await wa.createTemplate(n, payload);

  await pool.query(UPSERT, toRow(tenantId, n.id, {
    id: r.id,
    name,
    language,
    category: r.category || cat,
    status: r.status || 'PENDING',
    components,
    rejected_reason: null,
  }));

  return { ok: true, id: r.id, status: r.status || 'PENDING', category: r.category || cat };
}

async function deleteNumberTemplate(tenantId, templateId) {
  const [[t]] = await pool.query('SELECT * FROM templates WHERE id=? AND tenant_id=?', [templateId, tenantId]);
  if (!t) {
    const err = new Error('Template not found.');
    err.status = 404; throw err;
  }
  const n = await wa.getNumber(t.number_id);
  if (n) await wa.deleteTemplate(n, t.name);
  await pool.query('DELETE FROM templates WHERE name=? AND number_id=? AND tenant_id=?', [t.name, t.number_id, tenantId]);
  return { ok: true };
}

module.exports = {
  toRow,
  UPSERT,
  syncNumberTemplates,
  uploadSampleForNumber,
  createNumberTemplate,
  deleteNumberTemplate,
};
