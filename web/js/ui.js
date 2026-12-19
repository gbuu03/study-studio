// Shared UI helpers: escaping, formatting, toasts, modals, heatmap, table rendering.
import { icon } from './icons.js';

export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtNum(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('vi-VN');
}

export function fmtBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} giây`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} phút`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h} giờ ${rm} phút` : `${h} giờ`;
}

export function fmtMinutes(seconds) {
  const m = Math.round((Number(seconds) || 0) / 60);
  if (m < 1) return '<1 phút';
  if (m < 60) return `${m} phút`;
  return `${Math.floor(m / 60)}g ${String(m % 60).padStart(2, '0')}p`;
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function todayKey(dt = new Date()) {
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

export function keyToDate(key) {
  const [y, m, d] = String(key || '').split('-').map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
}

export function addDaysKey(key, days) {
  const d = keyToDate(key);
  d.setDate(d.getDate() + Number(days || 0));
  return todayKey(d);
}

export function dateDiffKeys(a, b) {
  const da = keyToDate(a).getTime();
  const db = keyToDate(b).getTime();
  return Math.round((db - da) / 86400000);
}

export function fmtDateShort(key) {
  if (!key) return '';
  const d = keyToDate(key);
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

export function relTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const sec = Math.round((Date.now() - d.getTime()) / 1000);
  if (sec < 60) return 'Vừa xong';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} phút trước`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} giờ trước`;
  const days = Math.floor(hr / 24);
  if (days === 1) return 'Hôm qua';
  if (days < 7) return `${days} ngày trước`;
  return fmtDate(iso);
}

/** Convert a YYYY-MM-DD key to local ISO datetime string used by APIs. */
export function localNowIso(dt = new Date()) {
  return `${todayKey(dt)}T${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())}`;
}

export function debounce(fn, ms = 250) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, ms);
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return wrapped;
}

export function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}
function fallbackCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  } catch {}
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
export function toast(message, type = 'info', ms = 3800) {
  const host = document.getElementById('toasts');
  if (!host) return;
  while (host.children.length >= 4) host.firstElementChild && host.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const ic = type === 'success' ? 'checkCircle' : type === 'error' ? 'alert' : type === 'warn' ? 'alert' : 'info';
  el.innerHTML = `<span class="toast-ic">${icon(ic, 18)}</span><span class="toast-msg"></span><button class="toast-x" aria-label="Đóng">${icon('x', 14)}</button>`;
  el.querySelector('.toast-msg').textContent = String(message || '');
  const remove = () => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 220);
  };
  el.querySelector('.toast-x').addEventListener('click', remove);
  host.appendChild(el);
  const ttl = type === 'error' ? Math.max(ms, 5200) : ms;
  setTimeout(remove, ttl);
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------
const modalStack = [];

export function openModal({ title = '', html = '', body = null, footer = '', wide = false, closable = true, onClose = null, className = '' }) {
  const host = document.getElementById('modalRoot');
  const root = document.createElement('div');
  root.className = 'modal-backdrop';
  root.innerHTML = `<div class="modal ${wide ? 'modal-wide' : ''} ${className}" role="dialog" aria-modal="true">
    <div class="modal-head">
      <h3 class="modal-title">${esc(title)}</h3>
      ${closable ? `<button class="icon-btn modal-x" data-modal-close aria-label="Đóng">${icon('x', 18)}</button>` : ''}
    </div>
    <div class="modal-body"></div>
    ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
  </div>`;
  const box = root.querySelector('.modal');
  const bodyEl = root.querySelector('.modal-body');
  if (body instanceof Node) bodyEl.appendChild(body);
  else bodyEl.innerHTML = html;
  const footEl = root.querySelector('.modal-foot');
  const prevFocus = document.activeElement;
  let closed = false;
  const entry = { root, close };
  function close(result = null) {
    if (closed) return;
    closed = true;
    const i = modalStack.indexOf(entry);
    if (i >= 0) modalStack.splice(i, 1);
    root.classList.add('closing');
    document.removeEventListener('keydown', onKey, true);
    setTimeout(() => root.remove(), 160);
    if (!document.querySelector('.modal-backdrop:not(.closing)')) document.body.classList.remove('modal-open');
    try {
      prevFocus && prevFocus.focus && prevFocus.focus();
    } catch {}
    if (typeof onClose === 'function') {
      try {
        onClose(result);
      } catch {}
    }
  }
  function onKey(ev) {
    if (modalStack[modalStack.length - 1] !== entry) return;
    if (ev.key === 'Escape' && closable) {
      ev.preventDefault();
      ev.stopPropagation();
      close(null);
    } else if (ev.key === 'Tab') {
      const f = box.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  }
  root.addEventListener('mousedown', (ev) => {
    if (ev.target === root && closable) close(null);
  });
  root.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-modal-close]');
    if (btn) close(null);
  });
  document.addEventListener('keydown', onKey, true);
  host.appendChild(root);
  document.body.classList.add('modal-open');
  modalStack.push(entry);
  requestAnimationFrame(() => {
    const auto = bodyEl.querySelector('[autofocus]') || bodyEl.querySelector('input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled])') || box.querySelector('.modal-foot .btn-primary, .modal-foot .btn-danger, .modal-foot .btn');
    if (auto) {
      try {
        auto.focus({ preventScroll: false });
        if (auto.select && auto.tagName === 'INPUT' && auto.type !== 'checkbox' && auto.type !== 'radio' && auto.type !== 'file') {
          const v = auto.value;
          auto.value = '';
          auto.value = v;
        }
      } catch {}
    }
  });
  return { root, box, bodyEl, footEl, close };
}

export function confirmDialog({ title = 'Xác nhận', message = '', okLabel = 'Xác nhận', cancelLabel = 'Huỷ', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const m = openModal({
      title,
      html: `<div class="confirm-text">${message}</div>`,
      footer: `<button class="btn btn-ghost" data-act="cancel">${esc(cancelLabel)}</button>
               <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(okLabel)}</button>`,
      onClose: () => resolve(result),
    });
    m.footEl.querySelector('[data-act="cancel"]').addEventListener('click', () => m.close(false));
    m.footEl.querySelector('[data-act="ok"]').addEventListener('click', () => {
      result = true;
      m.close(true);
    });
  });
}

export function promptDialog({ title = 'Nhập thông tin', label = '', value = '', placeholder = '', hint = '', multiline = false, okLabel = 'Lưu', maxlength = 200 }) {
  return new Promise((resolve) => {
    let result = null;
    const field = multiline
      ? `<textarea class="input" id="promptInput" rows="4" maxlength="${maxlength}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      : `<input class="input" id="promptInput" type="text" maxlength="${maxlength}" value="${esc(value)}" placeholder="${esc(placeholder)}">`;
    const m = openModal({
      title,
      html: `<div class="field">${label ? `<label for="promptInput">${esc(label)}</label>` : ''}${field}${hint ? `<div class="hint">${hint}</div>` : ''}</div>`,
      footer: `<button class="btn btn-ghost" data-act="cancel">Huỷ</button><button class="btn btn-primary" data-act="ok">${esc(okLabel)}</button>`,
      onClose: () => resolve(result),
    });
    const input = m.bodyEl.querySelector('#promptInput');
    const ok = () => {
      const v = input.value.trim();
      if (!v) {
        input.classList.add('invalid');
        input.focus();
        return;
      }
      result = v;
      m.close(v);
    };
    m.footEl.querySelector('[data-act="cancel"]').addEventListener('click', () => m.close(null));
    m.footEl.querySelector('[data-act="ok"]').addEventListener('click', ok);
    if (!multiline) input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        ok();
      }
    });
  });
}

export function setBtnLoading(btn, loading, loadingHtml = 'Đang xử lý…') {
  if (!btn) return;
  if (loading) {
    if (!btn.dataset.origHtml) btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-loading');
    btn.innerHTML = `<span class="spinner spinner-sm"></span><span>${esc(loadingHtml)}</span>`;
  } else {
    btn.disabled = false;
    btn.classList.remove('is-loading');
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
  }
}

export function spinnerHtml(label = 'Đang tải…') {
  return `<div class="loading-block"><span class="spinner"></span><span>${esc(label)}</span></div>`;
}

export function loadingHtml(label = 'Đang tải…') {
  return `<div class="view-loading">
    <div class="skeleton sk-title"></div>
    <div class="skeleton sk-line" style="width:62%"></div>
    <div class="sk-grid"><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div><div class="skeleton sk-card"></div></div>
    <div class="skeleton sk-block"></div>
    <div class="loading-block"><span class="spinner"></span><span>${esc(label)}</span></div>
  </div>`;
}

export function emptyState({ iconName = 'info', title = '', text = '', actionHtml = '' }) {
  return `<div class="empty">
    <div class="empty-ic">${icon(iconName, 26)}</div>
    <div class="empty-title">${esc(title)}</div>
    ${text ? `<div class="empty-text">${text}</div>` : ''}
    ${actionHtml ? `<div class="empty-actions">${actionHtml}</div>` : ''}
  </div>`;
}

export function errorState(message, retryLabel = 'Thử lại') {
  return `<div class="empty empty-error">
    <div class="empty-ic">${icon('alert', 26)}</div>
    <div class="empty-title">Có lỗi xảy ra</div>
    <div class="empty-text">${esc(message || 'Không tải được dữ liệu.')}</div>
    <div class="empty-actions"><button class="btn btn-outline" data-act="retry">${icon('refresh', 16)} ${esc(retryLabel)}</button></div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Snippets, tables, heatmap
// ---------------------------------------------------------------------------
export function highlightSnippet(s) {
  return esc(s || '')
    .replace(/⟦/g, '<mark>')
    .replace(/⟧/g, '</mark>');
}

export function stripMarks(s) {
  return String(s || '').replace(/[⟦⟧]/g, '');
}

/** Render a TSV block (rows separated by \n, cells by \t) to a scrollable table. */
export function tableHtml(tsv) {
  const rows = String(tsv || '')
    .split('\n')
    .map((r) => r.split('\t'))
    .filter((r) => r.some((c) => c && c.trim()));
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r) => {
    const out = r.slice();
    while (out.length < width) out.push('');
    return out;
  };
  const head = rows.length > 1 ? pad(rows[0]) : null;
  const body = head ? rows.slice(1) : rows;
  return `<div class="md-table-wrap"><table class="md-table">${
    head ? `<thead><tr>${head.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>` : ''
  }<tbody>${body.map((r) => `<tr>${pad(r).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export const HL_COLORS = [
  { id: 'yellow', label: 'Vàng' },
  { id: 'green', label: 'Xanh lá' },
  { id: 'blue', label: 'Xanh dương' },
  { id: 'pink', label: 'Hồng' },
  { id: 'purple', label: 'Tím' },
  { id: 'orange', label: 'Cam' },
];

export function normalizeColor(c) {
  return HL_COLORS.some((x) => x.id === c) ? c : 'yellow';
}

export function heatLevel(d) {
  if (!d || !d.active) return 0;
  const score =
    (Number(d.seconds) || 0) / 90 +
    (Number(d.reviews) || 0) * 1.2 +
    (Number(d.cardsNew) || 0) * 1.0 +
    (Number(d.quizTotal) || 0) * 0.8 +
    (Number(d.pagesRead) || 0) * 2.2;
  if (score <= 1.2) return 1;
  if (score <= 3.5) return 2;
  if (score <= 7) return 3;
  return 4;
}

export function heatmapHtml(days = []) {
  if (!Array.isArray(days) || !days.length) return '<div class="hint">Chưa có dữ liệu hoạt động.</div>';
  const first = keyToDate(days[0].day);
  const offset = (first.getDay() + 6) % 7; // Monday-first rows
  let cells = '';
  for (let i = 0; i < offset; i++) cells += '<i class="hm-cell hm-blank"></i>';
  let active = 0;
  for (const d of days) {
    const lv = heatLevel(d);
    if (d.active) active++;
    const tip = `${fmtDateShort(d.day)} · ${fmtDuration(d.seconds)} học · ${d.pagesRead || 0} trang · ${d.reviews || 0} lượt ôn · ${d.cardsNew || 0} thẻ mới · ${d.quizTotal || 0} câu quiz`;
    cells += `<i class="hm-cell lv-${lv}" title="${esc(tip)}" aria-label="${esc(tip)}"></i>`;
  }
  return `<div class="heatmap-wrap">
    <div class="heatmap-scroll">
      <div class="heatmap-grid" role="img" aria-label="Bản đồ nhiệt hoạt động học tập">${cells}</div>
    </div>
    <div class="heatmap-legend">
      <span>${fmtDateShort(days[0].day)} – ${fmtDateShort(days[days.length - 1].day)}</span>
      <span class="hm-legend-scale"><em>Ít</em><i class="hm-cell lv-0"></i><i class="hm-cell lv-1"></i><i class="hm-cell lv-2"></i><i class="hm-cell lv-3"></i><i class="hm-cell lv-4"></i><em>Nhiều</em></span>
      <span>${active} ngày hoạt động</span>
    </div>
  </div>`;
}

export function maturityLabel(m) {
  return { new: 'Mới', learning: 'Đang học', young: 'Trẻ', mature: 'Thành thạo' }[m] || 'Mới';
}

export function statusInfo(status) {
  const map = {
    ready: { label: 'Sẵn sàng', cls: 'badge-success' },
    pending: { label: 'Đang chờ', cls: 'badge-muted' },
    extracting: { label: 'Đang trích xuất / OCR', cls: 'badge-info' },
    building: { label: 'Đang dựng mục lục', cls: 'badge-info' },
    error: { label: 'Lỗi xử lý', cls: 'badge-danger' },
  };
  return map[status] || { label: status || 'Không rõ', cls: 'badge-muted' };
}

export function kindLabel(kind) {
  const k = String(kind || '').toLowerCase();
  return { pdf: 'PDF', docx: 'DOCX', epub: 'EPUB', txt: 'TXT', md: 'Markdown' }[k] || k.toUpperCase() || 'TÀI LIỆU';
}

export function greeting() {
  const h = new Date().getHours();
  if (h < 11) return 'Chào buổi sáng';
  if (h < 14) return 'Chào buổi trưa';
  if (h < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

export function longDate(dt = new Date()) {
  try {
    const s = dt.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  } catch {
    return todayKey(dt);
  }
}
