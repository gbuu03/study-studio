// Study Studio SPA entry: auth gate, app shell, navigation, hash router.
import { api, setCsrfToken } from './api.js';
import { icon } from './icons.js';
import { esc, errorState } from './ui.js';
import {
  state,
  on,
  parseHash,
  navigate,
  applyBootstrap,
  updateNavBadges,
  loadPrefs,
  savePref,
  toggleTheme,
  emit,
} from './store.js';
import { renderAuth } from './auth.js';

import * as dashboard from './dashboard.js';
import * as library from './library.js';
import * as reader from './reader.js';
import * as cards from './cards.js';
import * as review from './review.js';
import * as quiz from './quiz.js';
import * as tutor from './tutor.js';
import * as plan from './plan.js';
import * as notes from './notes.js';
import * as stats from './stats.js';
import * as search from './search.js';
import * as settings from './settings.js';
import * as admin from './admin.js';

const NAV = [
  {
    title: 'Học tập',
    items: [
      { key: 'home', label: 'Tổng quan', href: '#/', icon: 'home' },
      { key: 'library', label: 'Thư viện', href: '#/library', icon: 'bookOpen', badge: 'library' },
      { key: 'review', label: 'Ôn tập thẻ', href: '#/review', icon: 'review', badge: 'review', amber: true },
      { key: 'cards', label: 'Thẻ ghi nhớ', href: '#/cards', icon: 'cards', badge: 'cards' },
      { key: 'quiz', label: 'Kiểm tra (Quiz)', href: '#/quiz', icon: 'quiz' },
      { key: 'tutor', label: 'Gia sư AI', href: '#/tutor', icon: 'tutor' },
    ],
  },
  {
    title: 'Theo dõi',
    items: [
      { key: 'plan', label: 'Kế hoạch học', href: '#/plan', icon: 'plan' },
      { key: 'notes', label: 'Ghi chú & đánh dấu', href: '#/notes', icon: 'notes' },
      { key: 'stats', label: 'Thống kê', href: '#/stats', icon: 'stats' },
      { key: 'search', label: 'Tìm kiếm', href: '#/search', icon: 'search' },
    ],
  },
  {
    title: 'Hệ thống',
    items: [{ key: 'settings', label: 'Cài đặt', href: '#/settings', icon: 'settings' }],
  },
];

const ROUTES = {
  '': { mod: dashboard, nav: 'home', title: 'Tổng quan' },
  library: { mod: library, nav: 'library', title: 'Thư viện' },
  read: { mod: reader, nav: 'library', title: 'Đọc tài liệu', reader: true },
  cards: { mod: cards, nav: 'cards', title: 'Thẻ ghi nhớ' },
  review: { mod: review, nav: 'review', title: 'Ôn tập thẻ' },
  quiz: { mod: quiz, nav: 'quiz', title: 'Kiểm tra (Quiz)' },
  tutor: { mod: tutor, nav: 'tutor', title: 'Gia sư AI' },
  plan: { mod: plan, nav: 'plan', title: 'Kế hoạch học' },
  notes: { mod: notes, nav: 'notes', title: 'Ghi chú & đánh dấu' },
  stats: { mod: stats, nav: 'stats', title: 'Thống kê' },
  search: { mod: search, nav: 'search', title: 'Tìm kiếm' },
  settings: { mod: settings, nav: 'settings', title: 'Cài đặt' },
  admin: { mod: admin, nav: 'admin', title: 'Quản trị' },
};

let cleanup = null;
let routeSeq = 0;
let appStarted = false;
let globalBound = false;

function navForUser() {
  const groups = NAV.map((g) => ({ ...g, items: [...g.items] }));
  if (state.user && state.user.role === 'admin') {
    const sys = groups[groups.length - 1];
    const idx = sys.items.findIndex((it) => it.key === 'settings');
    sys.items.splice(idx < 0 ? sys.items.length : idx, 0, { key: 'admin', label: 'Quản trị', href: '#/admin', icon: 'shield' });
  }
  return groups;
}

function initialsOf(name, email) {
  const src = String(name || email || '?').trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function shellHtml() {
  const nav = navForUser()
    .map(
      (g) => `<div class="side-sec">${esc(g.title)}</div>
      ${g.items
        .map(
          (it) => `<a class="nav-item" href="${it.href}" data-nav="${it.key}">
            ${icon(it.icon, 19)}<span class="nav-label">${esc(it.label)}</span>
            ${it.badge ? `<span class="nav-badge ${it.amber ? '' : 'accent'}" data-nav-badge="${it.badge}" style="display:none"></span>` : ''}
          </a>`
        )
        .join('')}`
    )
    .join('');
  const u = state.user || {};
  const displayName = u.name || (u.email ? String(u.email).split('@')[0] : 'Người dùng');
  return `
    <div class="app-shell">
      <aside class="sidebar" id="sidebar" aria-label="Điều hướng chính">
        <a class="side-brand" href="#/">
          <span class="brand-mark">${icon('bookOpen', 21)}</span>
          <span class="brand-text"><span class="brand-name">Study Studio</span><span class="brand-sub">Học sâu, nhớ lâu</span></span>
        </a>
        <nav class="side-nav">${nav}</nav>
        <div class="side-foot">
          <div class="side-account" title="${esc(u.email || '')}">
            <span class="side-avatar" aria-hidden="true">${esc(initialsOf(u.name, u.email))}</span>
            <span class="side-account-main"><b>${esc(displayName)}</b><span>${esc(u.email || '')}</span></span>
            <button type="button" class="icon-btn sm side-logout" id="logoutBtn" title="Đăng xuất" aria-label="Đăng xuất">${icon('logout', 17)}</button>
          </div>
          <div class="side-foot-line" data-side-status><span class="dot"></span><span>Đã kết nối · Sẵn sàng</span></div>
        </div>
      </aside>
      <div class="side-scrim" id="sideScrim"></div>
      <div class="main">
        <header class="topbar">
          <button class="icon-btn topbar-menu" id="menuBtn" aria-label="Mở menu">${icon('menu', 20)}</button>
          <form class="topbar-search" id="topSearchForm" role="search">
            ${icon('search', 17)}
            <input id="topSearchInput" type="search" placeholder="Tìm kiếm toàn văn trong tài liệu…" autocomplete="off" spellcheck="false" aria-label="Tìm kiếm toàn văn">
            <kbd>Ctrl K</kbd>
          </form>
          <div class="topbar-spacer"></div>
          <div class="topbar-actions">
            <button class="btn btn-primary btn-sm hide-sm" id="topUploadBtn" type="button">${icon('upload', 15)} Tải tài liệu</button>
            <button class="icon-btn bordered" id="themeBtn" type="button" title="Chuyển nền sáng / tối" aria-label="Chuyển nền sáng / tối"></button>
          </div>
        </header>
        <main class="view" id="view" tabindex="-1"></main>
      </div>
    </div>`;
}

function syncThemeBtn() {
  const btn = document.getElementById('themeBtn');
  if (!btn) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  btn.innerHTML = icon(dark ? 'sun' : 'moon', 18);
  btn.title = dark ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối';
}

function closeMobileSidebar() {
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('sideScrim')?.classList.remove('show');
}

function openMobileSidebar() {
  document.getElementById('sidebar')?.classList.add('open');
  document.getElementById('sideScrim')?.classList.add('show');
}

function setActiveNav(navKey) {
  for (const a of document.querySelectorAll('.nav-item')) {
    a.classList.toggle('active', a.dataset.nav === navKey);
  }
}

function cleanupRoute() {
  if (typeof cleanup === 'function') {
    try {
      const r = cleanup();
      if (r && typeof r.then === 'function') r.catch(() => {});
    } catch (e) {
      console.error('[cleanup]', e);
    }
  }
  cleanup = null;
}

async function handleRoute(info = parseHash()) {
  if (!appStarted) return;
  const seq = ++routeSeq;
  cleanupRoute();
  closeMobileSidebar();

  const root = info.parts[0] || '';
  const ctx = {
    parts: info.parts.slice(1),
    query: info.query,
    root: root || 'home',
  };
  const def = ROUTES[root];
  const viewEl = document.getElementById('view');
  if (!viewEl) return;

  if (!def) {
    setActiveNav('');
    document.title = 'Không tìm thấy trang — Study Studio';
    viewEl.className = 'view';
    viewEl.innerHTML = `<div class="card" style="max-width:560px;margin:40px auto">
      ${errorState('Đường dẫn không tồn tại trong Study Studio.')}
      <div style="text-align:center;padding-bottom:10px"><a class="btn btn-primary" href="#/">${icon('home', 16)} Về Tổng quan</a></div>
    </div>`;
    viewEl.querySelector('[data-act="retry"]')?.addEventListener('click', () => navigate('/'));
    return;
  }

  if (root === 'admin' && (!state.user || state.user.role !== 'admin')) {
    setActiveNav('');
    document.title = 'Không có quyền — Study Studio';
    viewEl.className = 'view';
    viewEl.innerHTML = `<div class="card" style="max-width:560px;margin:40px auto">
      ${errorState('Bạn không có quyền truy cập trang quản trị.')}
      <div style="text-align:center;padding-bottom:10px"><a class="btn btn-primary" href="#/">${icon('home', 16)} Về Tổng quan</a></div>
    </div>`;
    return;
  }

  setActiveNav(def.nav);
  document.title = `${def.title} — Study Studio`;
  viewEl.className = 'view' + (def.reader ? ' view-reader' : '');
  viewEl.innerHTML = `<div class="loading-block"><span class="spinner"></span><span>Đang tải…</span></div>`;
  if (!def.reader) window.scrollTo(0, 0);
  try {
    const res = await def.mod.mount(viewEl, ctx);
    if (seq !== routeSeq) {
      if (typeof res === 'function') {
        try {
          const r = res();
          if (r && r.then) r.catch(() => {});
        } catch {}
      }
      return;
    }
    cleanup = typeof res === 'function' ? res : null;
  } catch (e) {
    if (seq !== routeSeq) return;
    if (!document.getElementById('view') || document.getElementById('view') !== viewEl) return;
    console.error('[route]', root, e);
    viewEl.innerHTML = `<div style="max-width:640px;margin:30px auto">${errorState(e && e.message ? e.message : 'Không tải được trang.')}</div>`;
    viewEl.querySelector('[data-act="retry"]')?.addEventListener('click', () => handleRoute(info));
  }
}

function showBootError(message, offline = false) {
  const appEl = document.getElementById('app');
  if (!appEl) return;
  appEl.innerHTML = `<div class="boot-splash">
    <div class="boot-logo">${icon('bookOpen', 42)}</div>
    <div class="boot-title">Study Studio</div>
    <div class="boot-sub">${offline ? 'Không kết nối được máy chủ' : 'Không tải được ứng dụng'}</div>
    <div class="boot-error">${esc(message)}<br><br>${offline ? 'Hãy kiểm tra kết nối mạng rồi tải lại trang.' : 'Hãy chắc chắn máy chủ Study Studio đang chạy, rồi tải lại trang.'}</div>
    <div style="margin-top:14px"><button class="btn btn-primary" onclick="location.reload()">${icon('refresh', 16)} Thử lại</button></div>
  </div>`;
}

async function showAuthScreen(mode = 'login') {
  cleanupRoute();
  routeSeq++;
  appStarted = false;
  setCsrfToken('');
  state.user = null;
  state.docs = [];
  state.plan = null;
  const appEl = document.getElementById('app');
  if (!appEl) return;
  document.title = mode === 'setup' ? 'Thiết lập — Study Studio' : 'Đăng nhập — Study Studio';
  renderAuth(appEl, {
    mode,
    features: state.features,
    onSwitch: (m) => showAuthScreen(m),
    onDone: async (res) => {
      if (res && res.csrfToken) setCsrfToken(res.csrfToken);
      if (res && res.user) state.user = res.user;
      if (res && res.features) state.features = { ...state.features, ...res.features };
      await startApp();
    },
  });
}

async function doLogout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {}
  try {
    history.replaceState(null, '', location.pathname + location.search + '#/');
  } catch {}
  await showAuthScreen('login');
}

function bindGlobalOnce() {
  if (globalBound) return;
  globalBound = true;
  window.addEventListener('hashchange', () => {
    if (appStarted) handleRoute(parseHash());
  });
  on('route', (info) => {
    if (appStarted) handleRoute(info);
  });
  on('route', (info) => {
    const ti = document.getElementById('topSearchInput');
    if (ti && (info.parts[0] || '') === 'search') ti.value = info.query.get('q') || '';
  });
  on('shell', () => updateNavBadges());
  on('theme', syncThemeBtn);
  window.addEventListener('study:unauthorized', () => {
    if (appStarted || state.user) showAuthScreen('login');
  });
  document.addEventListener('keydown', (e) => {
    const topInput = document.getElementById('topSearchInput');
    if (!topInput || !document.getElementById('view')) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      topInput.focus();
      topInput.select();
    } else if (e.key === '/' && !typing && !document.querySelector('.modal-backdrop, .image-zoom')) {
      const route = parseHash().parts[0] || '';
      if (route !== 'read') {
        e.preventDefault();
        topInput.focus();
        topInput.select();
      }
    } else if (e.key === 'Escape') {
      closeMobileSidebar();
    }
  });
  window.addEventListener('resize', () => {
    const ti = document.getElementById('topSearchInput');
    if (ti) ti.placeholder = window.innerWidth <= 520 ? 'Tìm kiếm…' : 'Tìm kiếm toàn văn trong tài liệu…';
  });
}

async function startApp() {
  const appEl = document.getElementById('app');
  if (!appEl) return;
  let b;
  try {
    b = await api('/bootstrap');
  } catch (e) {
    if (e && e.status === 401) {
      await showAuthScreen('login');
      return;
    }
    showBootError(e && e.message ? e.message : 'Lỗi không xác định', e && e.status === 0);
    return;
  }
  applyBootstrap(b);
  appStarted = true;
  appEl.innerHTML = shellHtml();
  syncThemeBtn();
  if (state.settings.readerFont) {
    document.documentElement.style.setProperty('--reader-font', Number(state.settings.readerFont) + 'px');
  }
  updateNavBadges();

  // shell events (bound to freshly rendered elements)
  document.getElementById('menuBtn')?.addEventListener('click', openMobileSidebar);
  document.getElementById('sideScrim')?.addEventListener('click', closeMobileSidebar);
  document.getElementById('sidebar')?.addEventListener('click', (e) => {
    if (e.target.closest('.nav-item')) closeMobileSidebar();
  });
  document.getElementById('themeBtn')?.addEventListener('click', () => {
    toggleTheme().then(syncThemeBtn).catch(() => syncThemeBtn());
  });
  document.getElementById('logoutBtn')?.addEventListener('click', doLogout);
  document.getElementById('topUploadBtn')?.addEventListener('click', () => {
    library.openUploadModal({ onDone: () => emit('docs-changed') });
  });

  const topForm = document.getElementById('topSearchForm');
  const topInput = document.getElementById('topSearchInput');
  const syncTopSearchPlaceholder = () => {
    if (topInput) topInput.placeholder = window.innerWidth <= 520 ? 'Tìm kiếm…' : 'Tìm kiếm toàn văn trong tài liệu…';
  };
  syncTopSearchPlaceholder();
  topForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = topInput.value.trim();
    if (!q) {
      topInput.focus();
      return;
    }
    navigate('/search', { q });
    topInput.blur();
  });

  bindGlobalOnce();
  await handleRoute(parseHash());
  if ((parseHash().parts[0] || '') === 'search') topInput.value = parseHash().query.get('q') || '';
}

async function boot() {
  let st;
  try {
    st = await api('/auth/state');
  } catch (e) {
    showBootError(e && e.message ? e.message : 'Lỗi không xác định', e && e.status === 0);
    return;
  }
  if (st && st.version) state.version = st.version;
  if (st && st.features) state.features = { ...state.features, ...st.features };
  if (st && st.needsSetup) {
    await showAuthScreen('setup');
    return;
  }
  if (!st || !st.user) {
    await showAuthScreen('login');
    return;
  }
  setCsrfToken(st.csrfToken || '');
  state.user = st.user;
  await startApp();
}

// Expose small helpers for inline module callbacks
export { navigate, emit, loadPrefs, savePref };

boot();
