// Thin API client. Access token in memory + sessionStorage; refresh on 401 once.
// Production note (ADR-0004): move the refresh token to an httpOnly SameSite cookie.
const KEY = 'ims.session';
let session = JSON.parse(sessionStorage.getItem(KEY) || 'null');
const listeners = new Set();

export const getSession = () => session;
export function setSession(s) {
  session = s;
  if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY);
  listeners.forEach((fn) => fn(s));
}
export const onSessionChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
    this.correlationId = body?.error?.correlationId;
  }
}

async function refresh() {
  if (!session?.refreshToken) return false;
  const res = await fetch('/api/v1/auth/refresh', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  if (!res.ok) { setSession(null); return false; }
  const data = await res.json();
  setSession({ ...data });
  return true;
}

export async function api(path, { method = 'GET', body, headers = {}, retry = true } = {}) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData; // file uploads: browser sets the multipart boundary
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: {
      ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}),
      ...(session?.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  if (res.status === 401 && retry && session?.refreshToken && !path.startsWith('/auth/')) {
    if (await refresh()) return api(path, { method, body, headers, retry: false });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** Open an authenticated file (e.g. an uploaded claim document) in a new tab. */
export async function openFile(path) {
  const win = window.open('', '_blank'); // open synchronously so pop-up blockers allow it
  const res = await fetch(`/api/v1${path}`, { headers: session?.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {} });
  if (!res.ok) { win?.close(); throw new ApiError(res.status, await res.json().catch(() => null)); }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url; else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const qs = (o) => {
  const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const money = (n, cur = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n || 0);
export const date = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const dateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
