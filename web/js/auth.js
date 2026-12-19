// Login / invite registration / first-run admin setup screen.
import { api } from './api.js';
import { icon } from './icons.js';
import { esc } from './ui.js';

function applyLocalTheme(pref) {
  try {
    localStorage.setItem('study.theme', pref);
  } catch {}
  document.documentElement.dataset.theme = pref === 'dark' ? 'dark' : 'light';
}

function syncThemeBtn(root) {
  const btn = root.querySelector('#authTheme');
  if (!btn) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  btn.innerHTML = icon(dark ? 'sun' : 'moon', 18);
  btn.title = dark ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối';
}

const COPY = {
  setup: {
    eyebrow: 'Lần chạy đầu tiên',
    title: 'Thiết lập không gian học của bạn',
    sub: 'Tạo tài khoản quản trị viên đầu tiên. Tài khoản này có thể tạo mã mời cho người khác và quản lý hệ thống.',
    submit: 'Tạo tài khoản quản trị',
    icon: 'shield',
  },
  login: {
    eyebrow: 'Study Studio',
    title: 'Chào mừng trở lại',
    sub: 'Đăng nhập để tiếp tục hành trình học tập của bạn.',
    submit: 'Đăng nhập',
    icon: 'logout',
  },
  register: {
    eyebrow: 'Đăng ký bằng mã mời',
    title: 'Tạo tài khoản học tập',
    sub: 'Study Studio mở đăng ký theo mã mời. Nhập mã mời được quản trị viên cấp để bắt đầu.',
    submit: 'Tạo tài khoản',
    icon: 'user',
  },
};

function fieldHtml({ id, label, type = 'text', placeholder = '', autocomplete = 'off', hint = '', inputmode = '', extra = '' }) {
  return `<div class="field">
    <label for="${id}">${esc(label)}</label>
    <input class="input" id="${id}" name="${id}" type="${type}" placeholder="${esc(placeholder)}" autocomplete="${esc(autocomplete)}" spellcheck="false" ${inputmode ? `inputmode="${esc(inputmode)}"` : ''} ${extra}>
    ${hint ? `<div class="hint">${hint}</div>` : ''}
  </div>`;
}

function formFieldsHtml(mode) {
  if (mode === 'login') {
    return (
      fieldHtml({ id: 'authEmail', label: 'Email', type: 'email', placeholder: 'ban@example.com', autocomplete: 'username', inputmode: 'email' }) +
      `<div class="field">
        <div class="flex" style="justify-content:space-between;align-items:center;gap:8px">
          <label for="authPassword">Mật khẩu</label>
        </div>
        <div class="input-wrap">
          <input class="input auth-pw" id="authPassword" name="authPassword" type="password" placeholder="Nhập mật khẩu" autocomplete="current-password" style="padding-right:44px">
          <button type="button" class="icon-btn sm" id="authEye" title="Hiện mật khẩu" aria-label="Hiện hoặc ẩn mật khẩu">${icon('eye', 15)}</button>
        </div>
      </div>`
    );
  }
  const confirm =
    `<div class="field">
      <label for="authConfirm">Nhập lại mật khẩu</label>
      <input class="input auth-pw" id="authConfirm" name="authConfirm" type="password" placeholder="Nhập lại mật khẩu" autocomplete="new-password">
    </div>`;
  if (mode === 'setup') {
    return (
      fieldHtml({ id: 'authName', label: 'Tên hiển thị', placeholder: 'Ví dụ: Minh Anh', autocomplete: 'name' }) +
      fieldHtml({ id: 'authEmail', label: 'Email quản trị', type: 'email', placeholder: 'admin@example.com', autocomplete: 'username', inputmode: 'email' }) +
      `<div class="field">
        <label for="authPassword">Mật khẩu</label>
        <div class="input-wrap">
          <input class="input auth-pw" id="authPassword" name="authPassword" type="password" placeholder="Tối thiểu 8 ký tự" autocomplete="new-password" style="padding-right:44px">
          <button type="button" class="icon-btn sm" id="authEye" title="Hiện mật khẩu" aria-label="Hiện hoặc ẩn mật khẩu">${icon('eye', 15)}</button>
        </div>
        <div class="hint">Tối thiểu 8 ký tự. Không dùng lại mật khẩu của dịch vụ khác.</div>
      </div>` +
      confirm
    );
  }
  // register
  return (
    fieldHtml({ id: 'authName', label: 'Tên hiển thị', placeholder: 'Ví dụ: Minh Anh', autocomplete: 'name' }) +
    fieldHtml({ id: 'authEmail', label: 'Email', type: 'email', placeholder: 'ban@example.com', autocomplete: 'username', inputmode: 'email' }) +
    `<div class="field">
      <label for="authInvite">Mã mời</label>
      <div class="input-wrap">
        <input class="input" id="authInvite" name="authInvite" type="text" placeholder="XXXX-XXXX" autocomplete="off" spellcheck="false" style="text-transform:uppercase;letter-spacing:0.08em;font-family:var(--font-mono);padding-left:36px">
        <span style="position:absolute;left:11px;top:50%;transform:translateY(-50%);color:var(--muted);pointer-events:none">${icon('key', 15)}</span>
      </div>
      <div class="hint">Mã mời do quản trị viên tạo trong mục Quản trị.</div>
    </div>` +
    `<div class="field">
      <label for="authPassword">Mật khẩu</label>
      <div class="input-wrap">
        <input class="input auth-pw" id="authPassword" name="authPassword" type="password" placeholder="Tối thiểu 8 ký tự" autocomplete="new-password" style="padding-right:44px">
        <button type="button" class="icon-btn sm" id="authEye" title="Hiện mật khẩu" aria-label="Hiện hoặc ẩn mật khẩu">${icon('eye', 15)}</button>
      </div>
      <div class="hint">Tối thiểu 8 ký tự.</div>
    </div>` +
    confirm
  );
}

export function renderAuth(appEl, { mode = 'login', features = {}, onDone = null, onSwitch = null } = {}) {
  const c = COPY[mode] || COPY.login;
  const isSetup = mode === 'setup';
  const isRegister = mode === 'register';
  const switchHtml = isSetup
    ? ''
    : isRegister
      ? `<div class="auth-switch">Đã có tài khoản? <button type="button" class="auth-link" data-auth-switch="login">Đăng nhập</button></div>`
      : `<div class="auth-switch">Chưa có tài khoản? <button type="button" class="auth-link" data-auth-switch="register">${icon('key', 13)} Đăng ký bằng mã mời</button></div>`;

  appEl.innerHTML = `<div class="auth-screen">
    <section class="auth-brand-panel" aria-label="Giới thiệu Study Studio">
      <div class="auth-brand">
        <span class="brand-mark">${icon('bookOpen', 22)}</span>
        <span class="brand-text"><span class="brand-name">Study Studio</span><span class="brand-sub">Học sâu, nhớ lâu</span></span>
      </div>
      <div class="auth-pitch">
        <div class="auth-kicker">${icon('bookOpen', 14)} Không gian học tập riêng tư</div>
        <h1>Đọc sâu.<br>Nhớ lâu.<br>Tiến bộ mỗi ngày.</h1>
        <p>Tải tài liệu của riêng bạn lên, đánh dấu &amp; ghi chú khi đọc, ôn thẻ theo SM-2, làm quiz và theo dõi tiến độ — tất cả trong một workspace riêng tư.</p>
        <ul class="auth-points">
          <li>${icon('bookOpen', 17)}<span><b>Tài liệu riêng tư</b> PDF, DOCX, EPUB, TXT, Markdown — tự động OCR trang scan.</span></li>
          <li>${icon('cards', 17)}<span><b>Ghi nhớ chủ động</b> Flashcard lặp lại ngắt quãng, quiz trắc nghiệm, ghi chú gắn trang.</span></li>
          <li>${icon('target', 17)}<span><b>Kế hoạch &amp; thống kê</b> Lộ trình đọc theo ngày và bức tranh tiến độ rõ ràng.</span></li>
        </ul>
      </div>
      <div class="auth-brand-foot">${icon('shield', 13)} Dữ liệu học của mỗi tài khoản được tách riêng và lưu trên máy chủ.</div>
    </section>
    <section class="auth-form-panel">
      <button type="button" class="icon-btn bordered auth-theme" id="authTheme" title="Chuyển nền sáng / tối" aria-label="Chuyển nền sáng / tối"></button>
      <div class="auth-card">
        <div class="auth-card-head">
          <div class="auth-card-ic">${icon(c.icon, 20)}</div>
          <div>
            <div class="auth-eyebrow">${esc(c.eyebrow)}</div>
            <h2>${esc(c.title)}</h2>
          </div>
        </div>
        <p class="auth-sub">${esc(c.sub)}</p>
        <form id="authForm" novalidate autocomplete="on">
          ${formFieldsHtml(mode)}
          <div class="auth-error" id="authErr" role="alert" style="display:none"></div>
          <button type="submit" class="btn btn-primary btn-lg btn-block auth-submit" id="authSubmit">${icon('logout', 17)} ${esc(c.submit)}</button>
        </form>
        ${switchHtml}
        <div class="auth-note">${icon('info', 13)} ${features && features.inviteOnly === false ? 'Đăng ký đang mở cho mọi người.' : isSetup ? 'Tài khoản đầu tiên có quyền quản trị viên.' : 'Mỗi tài khoản có thư viện và dữ liệu học riêng.'}</div>
      </div>
      <div class="auth-foot">Study Studio · Phiên bản ${esc(appEl.dataset.version || '1.0')}</div>
    </section>
  </div>`;

  const root = appEl;
  const form = root.querySelector('#authForm');
  const errEl = root.querySelector('#authErr');
  const submitBtn = root.querySelector('#authSubmit');
  const setError = (msg) => {
    if (!msg) {
      errEl.style.display = 'none';
      errEl.textContent = '';
      return;
    }
    errEl.innerHTML = `${icon('alert', 15)} <span>${esc(msg)}</span>`;
    errEl.style.display = '';
  };
  const setBusy = (b) => {
    submitBtn.disabled = b;
    submitBtn.classList.toggle('is-loading', b);
    submitBtn.innerHTML = b ? `<span class="spinner spinner-sm"></span> Đang xử lý…` : `${icon('logout', 17)} ${esc(c.submit)}`;
  };

  syncThemeBtn(root);
  root.querySelector('#authTheme')?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyLocalTheme(next);
    syncThemeBtn(root);
  });

  root.querySelector('#authEye')?.addEventListener('click', (ev) => {
    const btn = ev.currentTarget;
    const pws = [...root.querySelectorAll('.auth-pw')];
    const show = pws.some((p) => p.type === 'password');
    pws.forEach((p) => (p.type = show ? 'text' : 'password'));
    btn.innerHTML = icon(show ? 'eyeOff' : 'eye', 15);
    btn.title = show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu';
  });

  root.querySelectorAll('[data-auth-switch]').forEach((b) =>
    b.addEventListener('click', () => {
      const next = b.dataset.authSwitch;
      if (typeof onSwitch === 'function') onSwitch(next);
    })
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submitBtn.disabled) return;
    setError('');
    const get = (id) => root.querySelector('#' + id)?.value ?? '';
    const email = String(get('authEmail')).trim();
    const password = String(get('authPassword'));
    const confirm = String(get('authConfirm'));
    const name = String(get('authName')).trim();
    const inviteCode = String(get('authInvite')).trim().toUpperCase();
    if (!email) return setError('Vui lòng nhập email.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError('Email không hợp lệ.');
    if (isRegister && !inviteCode) return setError('Vui lòng nhập mã mời.');
    if (!password) return setError('Vui lòng nhập mật khẩu.');
    if ((isRegister || isSetup) && password.length < 8) return setError('Mật khẩu phải có ít nhất 8 ký tự.');
    if ((isRegister || isSetup) && password !== confirm) return setError('Mật khẩu nhập lại không khớp.');
    setBusy(true);
    try {
      let res;
      if (mode === 'setup') res = await api('/auth/setup', { method: 'POST', body: { name, email, password } });
      else if (mode === 'register') res = await api('/auth/register', { method: 'POST', body: { name, email, password, inviteCode } });
      else res = await api('/auth/login', { method: 'POST', body: { email, password } });
      if (typeof onDone === 'function') await onDone(res);
    } catch (err) {
      setBusy(false);
      setError((err && err.message) || 'Không thể xác thực. Vui lòng thử lại.');
      const pw = root.querySelector('#authPassword');
      if (pw && mode === 'login') pw.select();
    }
  });

  // Focus first relevant empty input
  requestAnimationFrame(() => {
    const first = root.querySelector('#authName') || root.querySelector('#authEmail');
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch {}
    }
  });
}
