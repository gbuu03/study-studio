// Tiny fetch wrapper + streaming helpers. No dependencies.

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

let csrfToken = '';
export function setCsrfToken(t) {
  csrfToken = t || '';
}
export function getCsrfToken() {
  return csrfToken;
}
function notifyUnauthorized(path) {
  if (String(path || '').startsWith('/auth/')) return;
  try {
    window.dispatchEvent(new CustomEvent('study:unauthorized'));
  } catch {}
}

async function parseBody(res) {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) return res.json().catch(() => null);
  const txt = await res.text().catch(() => '');
  return txt;
}

/**
 * Call the local Study Studio API.
 * opts: { method, body (object|string|FormData), headers, signal, keepalive }
 */
export async function api(path, opts = {}) {
  const { method = 'GET', body, headers = {}, signal, keepalive } = opts;
  const init = { method, headers: { Accept: 'application/json', ...headers }, signal };
  if (csrfToken && !['GET', 'HEAD'].includes(String(method).toUpperCase())) {
    init.headers['X-CSRF-Token'] = csrfToken;
  }
  if (keepalive) init.keepalive = true;
  if (body !== undefined && body !== null) {
    if (typeof body === 'string' || body instanceof Blob || body instanceof FormData) {
      init.body = body;
    } else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  let res;
  try {
    res = await fetch('/api' + path, init);
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError('Không kết nối được máy chủ Study Studio. Hãy kiểm tra cửa sổ chạy máy chủ.', 0, null);
  }
  const data = await parseBody(res).catch(() => null);
  if (!res.ok) {
    if (res.status === 401) notifyUnauthorized(path);
    const msg =
      (data && typeof data === 'object' && data.error) ||
      (typeof data === 'string' && data.trim() && data.trim().slice(0, 300)) ||
      `Yêu cầu thất bại (HTTP ${res.status}).`;
    throw new ApiError(msg, res.status, data);
  }
  return data;
}

/**
 * Upload a file by streaming the raw bytes to /api/docs/import.
 * Returns a Promise; promise.xhr exposes the underlying XMLHttpRequest for abort.
 */
export function uploadDoc(file, meta = {}, onProgress) {
  const xhr = new XMLHttpRequest();
  const qs = new URLSearchParams();
  qs.set('filename', file.name);
  if (meta.title) qs.set('title', meta.title);
  if (meta.id) qs.set('id', meta.id);
  const p = new Promise((resolve, reject) => {
    xhr.open('POST', `/api/docs/import?${qs.toString()}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && typeof onProgress === 'function') {
        onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)), ev.loaded, ev.total);
      }
    };
    xhr.onload = () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        if (xhr.status === 401) notifyUnauthorized('/docs/import');
        reject(new ApiError((data && data.error) || `Tải file thất bại (HTTP ${xhr.status}).`, xhr.status, data));
      }
    };
    xhr.onerror = () => reject(new ApiError('Lỗi mạng khi tải file lên máy chủ.', 0, null));
    xhr.onabort = () => reject(new ApiError('Đã huỷ tải file.', 0, null));
    xhr.onloadend = () => {
      if (typeof onProgress === 'function') onProgress(100, file.size, file.size);
    };
    xhr.send(file);
  });
  p.xhr = xhr;
  return p;
}

/**
 * Stream a chat completion via SSE from POST /api/ai/chat.
 * onEvent receives each parsed event object: {type:'chat'|'sources'|'delta'|'done'|'error', ...}.
 */
export async function streamChat(body, { onEvent, signal } = {}) {
  let res;
  const chatHeaders = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
  if (csrfToken) chatHeaders['X-CSRF-Token'] = csrfToken;
  try {
    res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: chatHeaders,
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError('Không kết nối được máy chủ Study Studio.', 0, null);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok || !ct.includes('text/event-stream')) {
    if (res.status === 401) notifyUnauthorized('/ai/chat');
    const data = await parseBody(res).catch(() => null);
    const msg = (data && typeof data === 'object' && data.error) || `Không gọi được AI (HTTP ${res.status}).`;
    throw new ApiError(msg, res.status, data);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of block.split('\n')) {
          const s = line.trim();
          if (!s.startsWith('data:')) continue;
          const payload = s.slice(5).trim();
          if (!payload) continue;
          let obj;
          try {
            obj = JSON.parse(payload);
          } catch {
            continue;
          }
          if (typeof onEvent === 'function') {
            try {
              onEvent(obj);
            } catch (err) {
              console.error('onEvent error', err);
            }
          }
        }
      }
    }
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError('Kết nối với máy chủ bị gián đoạn khi đang nhận phản hồi.', 0, null);
  }
}

export async function downloadBackupFile() {
  let res;
  try {
    res = await fetch('/api/export');
  } catch {
    throw new ApiError('Không kết nối được máy chủ Study Studio.', 0, null);
  }
  if (!res.ok) {
    if (res.status === 401) notifyUnauthorized('/export');
    let data = null;
    try {
      data = await res.json();
    } catch {}
    throw new ApiError((data && data.error) || 'Không tạo được bản sao lưu.', res.status, data);
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename="?([^";]+)"?/i.exec(cd);
  const name = m ? m[1] : 'study-studio-backup.json';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return name;
}
