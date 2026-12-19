// Shared client state, hash helpers, theme control.
import { api } from './api.js';

export const state = {
  version: '',
  user: null,
  features: { localPaths: false, inviteOnly: true },
  usage: null,
  settings: {
    ai: { baseUrl: '', apiKey: '', model: '', temperature: 0.2 },
    newPerDay: 20,
    theme: 'light',
    readerMode: 'split',
    readerFont: 18,
    quizCount: 10,
    studentName: '',
  },
  docs: [],
  counts: { due: 0, newInQueue: 0, totalQueue: 0, newAvailable: 0, newPerDay: 20, newDoneToday: 0, newRemaining: 0, learning: 0 },
  plan: null,
  route: '',
};

const listeners = new Map();
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event)?.delete(fn);
}
export function emit(event, detail) {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(detail);
    } catch (e) {
      console.error(e);
    }
  }
}

// ---------------------------------------------------------------------------
// Hash routing helpers
// ---------------------------------------------------------------------------
export function parseHash(hash = location.hash) {
  let h = String(hash || '').replace(/^#/, '');
  if (!h) h = '/';
  const qi = h.indexOf('?');
  const qs = qi >= 0 ? h.slice(qi + 1) : '';
  const p = (qi >= 0 ? h.slice(0, qi) : h).replace(/^\/+/, '');
  const parts = p.split('/').filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  return { path: '/' + parts.join('/'), parts, query: new URLSearchParams(qs) };
}

export function buildHash(path, query) {
  let h = '#' + (path.startsWith('/') ? path : '/' + path);
  if (query) {
    const qs = query instanceof URLSearchParams ? query.toString() : new URLSearchParams(query).toString();
    if (qs) h += '?' + qs;
  }
  return h;
}

export function navigate(path, query, { replace = false } = {}) {
  const h = path.startsWith('#') ? path : buildHash(path, query);
  if (replace) {
    history.replaceState(null, '', h);
    emit('route', parseHash(h));
  } else if (location.hash === h) {
    emit('route', parseHash(h));
  } else {
    location.hash = h;
  }
}

// ---------------------------------------------------------------------------
// Server state
// ---------------------------------------------------------------------------
export function applyBootstrap(b) {
  state.version = b.version || '';
  state.user = b.user || state.user;
  state.features = { ...state.features, ...(b.features || {}) };
  state.usage = b.usage || state.usage;
  state.settings = normalizeSettings(b.settings);
  state.docs = b.docs || [];
  state.counts = { ...state.counts, ...(b.counts || {}) };
  state.plan = b.plan || null;
  applyTheme(state.settings.theme);
}

export function normalizeSettings(s) {
  const base = {
    ai: { baseUrl: '', apiKey: '', model: '', temperature: 0.2 },
    newPerDay: 20,
    theme: 'light',
    readerMode: 'split',
    readerFont: 18,
    quizCount: 10,
    studentName: '',
  };
  if (!s || typeof s !== 'object') return base;
  return {
    ...base,
    ...s,
    ai: { ...base.ai, ...(s.ai && typeof s.ai === 'object' ? s.ai : {}) },
  };
}

export async function refreshShell() {
  const b = await api('/bootstrap');
  applyBootstrap(b);
  emit('shell', b);
  updateNavBadges();
  return b;
}

/**
 * Sync lightweight shell state (docs & counts) after mutations.
 * Debounced so bursts of events only trigger one request.
 */
let syncTimer = null;
let syncPromise = null;
export function syncShell(delay = 120) {
  if (syncTimer) clearTimeout(syncTimer);
  if (syncPromise) return syncPromise;
  syncPromise = new Promise((resolve) => {
    syncTimer = setTimeout(async () => {
      syncTimer = null;
      try {
        const b = await api('/bootstrap');
        state.version = b.version || state.version;
        state.user = b.user || state.user;
        state.features = { ...state.features, ...(b.features || {}) };
        state.usage = b.usage || state.usage;
        state.settings = normalizeSettings(b.settings);
        state.docs = b.docs || [];
        state.counts = { ...state.counts, ...(b.counts || {}) };
        state.plan = b.plan || null;
        emit('shell', b);
        updateNavBadges();
        resolve(b);
      } catch (e) {
        resolve(null);
      } finally {
        syncPromise = null;
      }
    }, delay);
  });
  return syncPromise;
}

export function updateNavBadges() {
  const count = state.counts || {};
  const reviewBadge = document.querySelector('[data-nav-badge="review"]');
  if (reviewBadge) {
    const n = Number(count.totalQueue) || 0;
    reviewBadge.textContent = n > 0 ? String(n) : '';
    reviewBadge.style.display = n > 0 ? '' : 'none';
  }
  const cardsBadge = document.querySelector('[data-nav-badge="cards"]');
  if (cardsBadge) {
    const total = (state.docs || []).reduce((a, d) => a + (Number(d.cards_total) || 0), 0);
    cardsBadge.textContent = total > 0 ? String(total) : '';
    cardsBadge.style.display = total > 0 ? '' : 'none';
  }
  const libBadge = document.querySelector('[data-nav-badge="library"]');
  if (libBadge) {
    const n = (state.docs || []).length;
    libBadge.textContent = n > 0 ? String(n) : '';
    libBadge.style.display = n > 0 ? '' : 'none';
  }
  const docs = state.docs || [];
  const processing = docs.filter((d) => ['pending', 'extracting', 'building'].includes(d.status)).length;
  const dot = document.querySelector('[data-side-status]');
  if (dot) {
    dot.innerHTML = processing
      ? `<span class="dot" style="background:var(--amber);box-shadow:0 0 0 3px var(--amber-soft)"></span><span>Đang xử lý ${processing} tài liệu…</span>`
      : `<span class="dot"></span><span>Đã kết nối · Sẵn sàng</span>`;
  }
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
let media = null;
let mediaBound = false;
function resolveTheme(pref) {
  if (pref === 'auto') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return pref === 'dark' ? 'dark' : 'light';
}

export function applyTheme(pref = 'light') {
  const resolved = resolveTheme(pref);
  document.documentElement.dataset.theme = resolved;
  state.settings.theme = pref;
  try {
    localStorage.setItem('study.theme', pref);
  } catch {}
  if (!media && window.matchMedia) media = window.matchMedia('(prefers-color-scheme: dark)');
  if (media && !mediaBound && media.addEventListener) {
    mediaBound = true;
    media.addEventListener('change', () => {
      if (state.settings.theme === 'auto') {
        document.documentElement.dataset.theme = resolveTheme('auto');
        emit('theme', resolveTheme('auto'));
      }
    });
  }
  emit('theme', resolved);
  return resolved;
}

export async function setTheme(pref, { persist = true } = {}) {
  applyTheme(pref);
  if (persist) {
    try {
      const r = await api('/settings', { method: 'PUT', body: { theme: pref } });
      state.settings = normalizeSettings(r.settings);
    } catch (e) {
      // keep local theme even if saving fails
    }
  }
}

export function toggleTheme() {
  const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  return setTheme(cur === 'dark' ? 'light' : 'dark');
}

// ---------------------------------------------------------------------------
// Small client prefs
// ---------------------------------------------------------------------------
const PREF_KEY = 'study.prefs';
export function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
export function savePref(key, value) {
  try {
    const p = loadPrefs();
    p[key] = value;
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {}
}
