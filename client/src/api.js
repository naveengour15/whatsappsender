export const getToken = () => localStorage.getItem('fsr_token') || '';
export const setToken = (t) => (t ? localStorage.setItem('fsr_token', t) : localStorage.removeItem('fsr_token'));

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${getToken()}` };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(`/api${path}`, { method, headers, body: payload });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/auth/login') { setToken(''); location.reload(); }
  if (!r.ok) { const e = new Error(data.error || `Error ${r.status}`); e.code = data.code; throw e; }
  return data;
}

export const mediaUrl = (numberId, mediaId) => `/api/media/${numberId}/${mediaId}?t=${getToken()}`;
