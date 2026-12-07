const pool = require('../db');
const { decrypt } = require('./crypto');

const base = () => `https://graph.facebook.com/${process.env.GRAPH_VERSION || 'v21.0'}`;

async function graph(token, path, { method = 'GET', body, form } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  let payload;
  if (form) payload = form;
  else if (body) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(`${base()}${path}`, { method, headers, body: payload, signal: AbortSignal.timeout(15000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data?.error?.error_user_msg || data?.error?.message || `Meta error ${r.status}`);
    e.status = r.status;
    e.meta = data?.error;
    throw e;
  }
  return data;
}

async function getNumber(id) {
  const [[n]] = await pool.query('SELECT * FROM wa_numbers WHERE id=?', [id]);
  if (!n) return null;
  return { ...n, token: decrypt(n.access_token_enc) };
}

const getNumberInfo = (token, pnid) =>
  graph(token, `/${pnid}?fields=display_phone_number,verified_name,quality_rating`);
const subscribeWaba = (token, wabaId) => graph(token, `/${wabaId}/subscribed_apps`, { method: 'POST' });
const registerNumber = (token, pnid, pin) =>
  graph(token, `/${pnid}/register`, { method: 'POST', body: { messaging_product: 'whatsapp', pin } });

const sendRaw = (token, pnid, to, extra) =>
  graph(token, `/${pnid}/messages`, {
    method: 'POST',
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...extra },
  });

const ctx = (replyTo) => (replyTo ? { context: { message_id: replyTo } } : {});

const sendText = (n, to, text, replyTo) =>
  sendRaw(n.token, n.phone_number_id, to, { type: 'text', text: { body: text, preview_url: true }, ...ctx(replyTo) });

async function uploadMedia(n, buffer, mime, filename) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mime);
  form.append('file', new Blob([buffer], { type: mime }), filename);
  const d = await graph(n.token, `/${n.phone_number_id}/media`, { method: 'POST', form });
  return d.id;
}

function mediaKind(mime) {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

function sendMedia(n, to, { mediaId, kind, caption, filename, replyTo }) {
  const obj = { id: mediaId };
  if (caption && kind !== 'audio') obj.caption = caption;
  if (kind === 'document' && filename) obj.filename = filename;
  return sendRaw(n.token, n.phone_number_id, to, { type: kind, [kind]: obj, ...ctx(replyTo) });
}

function sendTemplate(n, to, name, language, params = [], headerMediaUrl = null, headerFormat = null) {
  const template = { name, language: { code: language || 'en' } };
  const components = [];
  if (headerMediaUrl && headerFormat) {
    const k = headerFormat.toLowerCase(); // image | video | document
    if (String(headerMediaUrl).startsWith('media:')) {
      const rest = String(headerMediaUrl).slice(6);
      const sep = rest.indexOf('|');
      const id = sep >= 0 ? rest.slice(0, sep) : rest;
      const filename = sep >= 0 ? rest.slice(sep + 1) : '';
      const obj = { id };
      if (k === 'document' && filename) obj.filename = filename;
      components.push({ type: 'header', parameters: [{ type: k, [k]: obj }] });
    } else {
      components.push({ type: 'header', parameters: [{ type: k, [k]: { link: headerMediaUrl } }] });
    }
  }
  if (params.length) components.push({ type: 'body', parameters: params.map((text) => ({ type: 'text', text: String(text) })) });
  if (components.length) template.components = components;
  return sendRaw(n.token, n.phone_number_id, to, { type: 'template', template });
}

async function listTemplates(n) {
  const out = [];
  let after = '';
  for (let i = 0; i < 20; i++) {
    const d = await graph(n.token, `/${n.waba_id}/message_templates?limit=100&fields=id,name,language,status,category,components,rejected_reason${after}`);
    out.push(...(d.data || []));
    const next = d.paging?.cursors?.after;
    if (!d.paging?.next || !next) break;
    after = `&after=${encodeURIComponent(next)}`;
  }
  return out;
}

const appIdCache = new Map();
async function resolveMetaAppId(token) {
  if (process.env.META_APP_ID && String(process.env.META_APP_ID).trim()) {
    return String(process.env.META_APP_ID).trim();
  }
  const cacheKey = String(token || '').slice(0, 24);
  if (appIdCache.has(cacheKey)) return appIdCache.get(cacheKey);
  const info = await graph(token, '/app?fields=id');
  if (!info?.id) {
    throw new Error('Could not determine Meta App ID. Please set META_APP_ID in server/.env.');
  }
  appIdCache.set(cacheKey, String(info.id));
  return String(info.id);
}

// Meta Resumable Upload API: returns the `h:` handle required for IMAGE/VIDEO/DOCUMENT template headers
async function uploadTemplateSample(n, buffer, mime, filename) {
  const appId = await resolveMetaAppId(n.token);
  const safeName = String(filename || 'sample').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
  const qs = new URLSearchParams({
    file_name: safeName,
    file_length: String(buffer.length),
    file_type: mime,
  });
  const sess = await graph(n.token, `/${appId}/uploads?${qs}`, { method: 'POST' });
  if (!sess?.id) throw new Error('Meta did not return an upload session ID.');

  const r = await fetch(`${base()}/${sess.id}`, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${n.token}`,
      file_offset: '0',
      'Content-Type': 'application/octet-stream',
    },
    body: buffer,
    signal: AbortSignal.timeout(30000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.h) {
    throw new Error(data?.error?.error_user_msg || data?.error?.message || `Meta sample upload failed (${r.status})`);
  }
  return data.h;
}

const deleteTemplate = (n, name) =>
  graph(n.token, `/${n.waba_id}/message_templates?name=${encodeURIComponent(name)}`, { method: 'DELETE' });

const createTemplate = (n, payload) => graph(n.token, `/${n.waba_id}/message_templates`, { method: 'POST', body: payload });

async function fetchMedia(n, mediaId) {
  const meta = await graph(n.token, `/${mediaId}`);
  const r = await fetch(meta.url, { headers: { Authorization: `Bearer ${n.token}` } });
  if (!r.ok) throw new Error(`Media download failed (${r.status})`);
  return { response: r, mime: meta.mime_type };
}

module.exports = {
  getNumber, getNumberInfo, subscribeWaba, registerNumber,
  sendText, sendMedia, sendTemplate, listTemplates, createTemplate, deleteTemplate,
  uploadMedia, uploadTemplateSample, resolveMetaAppId, mediaKind, fetchMedia,
};
