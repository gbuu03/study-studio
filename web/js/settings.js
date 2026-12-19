// Settings (#/settings): AI tutor config, study prefs, appearance, backup/restore.
import { api, downloadBackupFile } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  toast,
  confirmDialog,
  setBtnLoading,
  errorState,
  spinnerHtml,
} from './ui.js';
import { state, normalizeSettings, refreshShell, setTheme, on } from './store.js';

const URL_PRESETS = [
  ['OpenAI', 'https://api.openai.com/v1'],
  ['Ollama (máy nhà)', 'http://localhost:11434/v1'],
  ['OpenRouter', 'https://openrouter.ai/api/v1'],
  ['Groq', 'https://api.groq.com/openai/v1'],
];
const MODEL_SUGGESTIONS = ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4.1', 'o4-mini', 'llama3.2', 'qwen2.5:7b'];

const READER_MODES = [
  ['split', 'Chia đôi', 'columns', 'Ảnh trang + văn bản cạnh nhau'],
  ['text', 'Chỉ chữ', 'text', 'Chỉ văn bản đã trích xuất, dễ đọc và tra cứu'],
  ['image', 'Chỉ ảnh', 'image', 'Chỉ ảnh trang gốc (như đọc PDF)'],
];

function readIntFromEl(el, sel, min, max, fallback) {
  const node = el.querySelector(sel);
  const raw = node ? String(node.value).trim() : '';
  const n = Number(raw);
  if (raw === '' || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export async function mount(el, ctx) {
  let stopped = false;
  let loading = true;
  let loadErr = null;
  let saving = false;
  let testing = false;
  let exporting = false;
  let importing = false;
  let dirty = false;
  let saved = null;
  let testResult = null; // { ok, html }
  let backupNotice = null; // { ok, html }
  const focusAi = ctx.query.get('focus') === 'ai';
  let didFocusAi = false;

  // -------------------------------------------------------------------------
  // Load
  // -------------------------------------------------------------------------
  async function load() {
    loading = true;
    loadErr = null;
    dirty = false;
    paint();
    try {
      const r = await api('/settings');
      if (stopped) return;
      state.settings = normalizeSettings(r.settings);
      saved = normalizeSettings(state.settings);
      loading = false;
      paint();
    } catch (e) {
      if (stopped) return;
      loading = false;
      loadErr = e.message || 'Không tải được cài đặt.';
      paint();
    }
  }

  function aiIsReady() {
    return !!((saved?.ai?.baseUrl || '').trim() && (saved?.ai?.model || '').trim());
  }

  // -------------------------------------------------------------------------
  // Markup
  // -------------------------------------------------------------------------
  function aiCardHtml() {
    const ai = saved.ai || {};
    const temp = Number.isFinite(Number(ai.temperature)) ? Number(ai.temperature) : 0.2;
    const ready = aiIsReady();
    return `<div class="card settings-card" id="setAi">
      <div class="flex" style="justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div style="flex:1;min-width:220px">
          <h2>${icon('tutor', 19)} Gia sư AI <span class="badge badge-muted">Tuỳ chọn</span></h2>
          <p class="card-desc">Kết nối với bất kỳ API tương thích OpenAI nào (OpenAI, Ollama, OpenRouter, Groq…). Khoá API chỉ lưu trong tài khoản của bạn trên máy chủ và không được xuất kèm bản sao lưu.</p>
        </div>
        <span class="badge ${ready ? 'badge-success' : 'badge-muted'}" id="setAiBadge">${ready ? `${icon('checkCircle', 12)} Đã cấu hình` : 'Chưa cấu hình'}</span>
      </div>
      <div class="field">
        <label for="setBaseUrl">Base URL</label>
        <input class="input" id="setBaseUrl" type="url" list="setUrlList" placeholder="https://api.openai.com/v1" value="${esc(ai.baseUrl || '')}" spellcheck="false" autocomplete="off">
        <datalist id="setUrlList">${URL_PRESETS.map(([, u]) => `<option value="${esc(u)}"></option>`).join('')}</datalist>
        <div class="chips" id="setUrlChips" style="margin-top:2px">
          ${URL_PRESETS.map(([lab, u]) => `<button type="button" class="chip ${String(ai.baseUrl || '').trim() === u ? 'active' : ''}" data-url="${esc(u)}">${esc(lab)}</button>`).join('')}
        </div>
        <div class="hint">${icon('info', 13)} Bấm nhanh một nhà cung cấp hoặc dán địa chỉ API. Cần nhập cả Base URL và Model để bật Gia sư AI.</div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="setModel">Model</label>
          <input class="input" id="setModel" type="text" list="setModelList" placeholder="gpt-4o-mini" value="${esc(ai.model || '')}" spellcheck="false" autocomplete="off">
          <datalist id="setModelList">${MODEL_SUGGESTIONS.map((m) => `<option value="${esc(m)}"></option>`).join('')}</datalist>
          <div class="hint">Tên model do nhà cung cấp hỗ trợ, ví dụ <code>gpt-4o-mini</code> hoặc <code>llama3.2</code>.</div>
        </div>
        <div class="field">
          <label for="setKey">API key</label>
          <div class="input-wrap">
            <input class="input" id="setKey" type="password" placeholder="sk-… (để trống nếu không cần)" value="${esc(ai.apiKey || '')}" autocomplete="off" spellcheck="false" style="padding-right:42px">
            <button type="button" class="icon-btn sm" id="setKeyToggle" title="Hiện khoá API" aria-label="Hiện hoặc ẩn khoá API">${icon('eye', 15)}</button>
          </div>
          <div class="hint">Với Ollama cục bộ có thể để trống. Khoá được che khi hiển thị.</div>
        </div>
      </div>
      <div class="field">
        <label for="setTemp">Nhiệt độ trả lời (temperature): <b id="setTempVal">${temp.toFixed(1)}</b></label>
        <input id="setTemp" type="range" min="0" max="2" step="0.1" value="${temp}" style="width:100%;accent-color:var(--accent);height:32px">
        <div class="hint">0 = ổn định, bám sát tài liệu · cao hơn = sáng tạo hơn. Khuyến nghị <b>0.2</b> khi học.</div>
      </div>
      <div class="flex" style="gap:10px;flex-wrap:wrap;align-items:center">
        <button type="button" class="btn btn-outline" id="setTest">${icon('send', 15)} Kiểm tra kết nối</button>
        <span class="muted small" style="flex:1;min-width:160px">Gửi một câu hỏi ngắn tới API bằng các giá trị đang nhập ở trên.</span>
      </div>
      <div id="setTestResult" class="test-result ${testResult ? (testResult.ok ? 'ok' : 'bad') : ''}" style="${testResult ? '' : 'display:none'};overflow-wrap:anywhere">${testResult ? `${icon(testResult.ok ? 'checkCircle' : 'alert', 15)} ${testResult.html}` : ''}</div>
    </div>`;
  }

  function accountCardHtml() {
    const u = state.user || {};
    const isAdmin = u.role === 'admin';
    const src = String(u.name || u.email || '?').trim();
    const parts = src.split(/[\s@._-]+/).filter(Boolean);
    const ini = !parts.length ? '?' : parts.length === 1 ? parts[0].slice(0, 2).toUpperCase() : (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return `<div class="card settings-card" id="setAccount">
      <h2>${icon('shield', 19)} Tài khoản</h2>
      <p class="card-desc">Thông tin đăng nhập của bạn. Đổi mật khẩu định kỳ để bảo vệ dữ liệu học tập.</p>
      <div class="account-row">
        <span class="side-avatar" aria-hidden="true">${esc(ini)}</span>
        <div style="min-width:0">
          <div class="account-name">${esc(u.name || u.email || 'Người dùng')} ${isAdmin ? '<span class="badge badge-accent">Quản trị</span>' : ''}</div>
          <div class="muted small" style="overflow-wrap:anywhere">${esc(u.email || '')}</div>
        </div>
      </div>
      <form id="setAccForm" class="account-form" novalidate>
        <div class="field">
          <label for="accCurrent">Mật khẩu hiện tại</label>
          <input class="input" id="accCurrent" type="password" autocomplete="current-password" placeholder="Nhập mật khẩu hiện tại">
        </div>
        <div class="field-row">
          <div class="field mb-0">
            <label for="accNew">Mật khẩu mới</label>
            <input class="input" id="accNew" type="password" autocomplete="new-password" placeholder="Tối thiểu 8 ký tự">
          </div>
          <div class="field mb-0">
            <label for="accNew2">Nhập lại mật khẩu mới</label>
            <input class="input" id="accNew2" type="password" autocomplete="new-password" placeholder="Nhập lại mật khẩu mới">
          </div>
        </div>
        <div id="setAccResult" class="test-result" style="display:none;overflow-wrap:anywhere"></div>
        <div style="margin-top:12px">
          <button type="submit" class="btn btn-outline" id="setAccSave">${icon('key', 15)} Đổi mật khẩu</button>
        </div>
      </form>
    </div>`;
  }

  function studyCardHtml() {
    const mode = ['split', 'text', 'image'].includes(saved.readerMode) ? saved.readerMode : 'split';
    const font = Math.max(13, Math.min(30, Number(saved.readerFont) || 18));
    const theme = ['light', 'dark', 'auto'].includes(saved.theme) ? saved.theme : 'light';
    return `<div class="card settings-card" id="setStudy">
      <h2>${icon('settings', 19)} Học tập &amp; giao diện</h2>
      <p class="card-desc">Thói quen ôn tập, cách hiển thị trình đọc và giao diện ứng dụng.</p>
      <div class="field">
        <label for="setName">Tên của bạn</label>
        <input class="input" id="setName" type="text" maxlength="60" placeholder="Ví dụ: Minh" value="${esc(saved.studentName || '')}" autocomplete="off">
        <div class="hint">Dùng để chào trên trang Tổng quan. Có thể để trống.</div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="setNewPerDay">Thẻ mới mỗi ngày</label>
          <input class="input" id="setNewPerDay" type="number" min="0" max="500" step="1" value="${Number.isFinite(Number(saved.newPerDay)) ? Number(saved.newPerDay) : 20}">
          <div class="hint">Tối đa số thẻ mới được đưa vào hàng đợi ôn mỗi ngày (0–500). 0 = chỉ ôn thẻ cũ.</div>
        </div>
        <div class="field">
          <label for="setQuizCount">Số câu quiz mặc định</label>
          <input class="input" id="setQuizCount" type="number" min="3" max="50" step="1" value="${Number.isFinite(Number(saved.quizCount)) ? Number(saved.quizCount) : 10}">
          <div class="hint">Từ 3 đến 50 câu mỗi bài kiểm tra trắc nghiệm.</div>
        </div>
      </div>
      <div class="field">
        <label>Chế độ trình đọc mặc định</label>
        <div class="seg-options" id="setModeSeg">
          ${READER_MODES.map(
            ([id, lab, ic, title]) =>
              `<button type="button" class="seg-opt ${mode === id ? 'active' : ''}" data-mode="${id}" title="${esc(title)}">${icon(ic, 18)} ${esc(lab)}</button>`
          ).join('')}
        </div>
        <div class="hint">Bạn vẫn có thể đổi nhanh trong trình đọc; thay đổi ở đây áp dụng cho lần mở sau.</div>
      </div>
      <div class="field">
        <label for="setFont">Cỡ chữ văn bản khi đọc: <b id="setFontVal">${font} px</b></label>
        <input id="setFont" type="range" min="13" max="30" step="1" value="${font}" style="width:100%;accent-color:var(--accent);height:32px">
        <div class="card" style="padding:10px 14px;box-shadow:none;background:var(--surface-2)">
          <span id="setFontPreview" style="font-family:var(--font-serif);font-size:${font}px;line-height:1.35">Aa — Học sâu, nhớ lâu.</span>
        </div>
      </div>
      <div class="field mb-0">
        <label>Giao diện</label>
        <div class="seg-options" id="setThemeSeg">
          <button type="button" class="seg-opt ${theme === 'light' ? 'active' : ''}" data-theme="light">${icon('sun', 18)} Sáng</button>
          <button type="button" class="seg-opt ${theme === 'dark' ? 'active' : ''}" data-theme="dark">${icon('moon', 18)} Tối</button>
          <button type="button" class="seg-opt ${theme === 'auto' ? 'active' : ''}" data-theme="auto"><span style="width:18px;height:18px;display:inline-block;border-radius:50%;border:2px solid currentColor;background:linear-gradient(90deg,currentColor 50%,transparent 50%)"></span> Theo hệ thống</button>
        </div>
        <div class="hint">Chọn giao diện sẽ áp dụng ngay và được lưu luôn (không cần bấm Lưu cài đặt).</div>
      </div>
    </div>`;
  }

  function backupCardHtml() {
    return `<div class="card settings-card" id="setBackup">
      <h2>${icon('database', 19)} Sao lưu &amp; khôi phục</h2>
      <p class="card-desc">Xuất toàn bộ dữ liệu học tập (ghi chú, thẻ ghi nhớ, lịch sử ôn, tiến độ đọc, kế hoạch, quiz, hội thoại AI) thành một tệp JSON. Khoá API không được xuất kèm.</p>
      <div class="backup-actions">
        <button type="button" class="btn btn-primary" id="setExport">${icon('download', 16)} Xuất bản sao lưu (.json)</button>
        <button type="button" class="btn btn-outline" id="setImportBtn">${icon('upload', 16)} Nhập bản sao lưu…</button>
        <input type="file" id="setImportFile" accept=".json,application/json" hidden>
      </div>
      <div class="hint" style="margin-top:10px">${icon('info', 13)} Khi nhập, dữ liệu học tập của các tài liệu có trong bản sao lưu sẽ được thay thế bằng dữ liệu trong tệp. Hãy thêm các tài liệu đó vào thư viện trước.</div>
      <div id="setBackupResult" class="test-result ${backupNotice ? (backupNotice.ok ? 'ok' : 'bad') : ''}" style="${backupNotice ? '' : 'display:none'};overflow-wrap:anywhere">${backupNotice ? `${icon(backupNotice.ok ? 'checkCircle' : 'alert', 15)} ${backupNotice.html}` : ''}</div>
    </div>`;
  }

  function infoCardHtml() {
    const docs = state.docs || [];
    const totalCards = docs.reduce((a, d) => a + (Number(d.cards_total) || 0), 0);
    return `<div class="card settings-card">
      <h2>${icon('info', 19)} Thông tin hệ thống</h2>
      <p class="card-desc">Study Studio <b>v${esc(state.version || '1.0')}</b> — không gian học tập cá nhân. Dữ liệu của mỗi tài khoản được tách riêng và lưu trên máy chủ; chỉ Gia sư AI mới gọi ra dịch vụ bên ngoài khi bạn cấu hình.</p>
      <div class="plan-stats" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        <div class="plan-stat"><b>${fmtNum(docs.length)}</b><span>tài liệu trong thư viện</span></div>
        <div class="plan-stat"><b>${fmtNum(totalCards)}</b><span>thẻ ghi nhớ đã tạo</span></div>
      </div>
      <div class="hint" style="margin-top:12px;display:grid;gap:6px">
        <div>${icon('database', 14)} Dữ liệu học tập của bạn được lưu riêng theo tài khoản trên máy chủ.</div>
        <div>${icon('keyboard', 14)} Phím tắt: <span class="kbd">Ctrl</span> + <span class="kbd">K</span> tìm kiếm · <span class="kbd">1–4</span> chọn đáp án quiz · <span class="kbd">Enter</span> câu tiếp theo.</div>
        <div>${icon('download', 14)} Dùng Sao lưu để chuyển dữ liệu học tập sang máy khác.</div>
      </div>
    </div>`;
  }

  function dangerCardHtml() {
    const hasKey = !!(saved.ai && saved.ai.apiKey);
    return `<div class="card settings-card danger-zone" id="setDanger">
      <h2>${icon('alert', 19)} Vùng nguy hiểm</h2>
      <p class="card-desc">Xoá khoá API đã lưu khỏi tài khoản của bạn. Bạn sẽ cần nhập lại khoá trước khi dùng Gia sư AI với nhà cung cấp yêu cầu xác thực.</p>
      <button type="button" class="btn btn-danger-soft" id="setClearKey" ${hasKey ? '' : 'disabled'}>${icon('trash', 15)} ${hasKey ? 'Xoá API key đã lưu' : 'Chưa có API key nào được lưu'}</button>
    </div>`;
  }

  function paint() {
    if (stopped) return;
    if (loading && !saved) {
      el.innerHTML = `<div class="card">${spinnerHtml('Đang tải cài đặt…')}</div>`;
      return;
    }
    if (loadErr && !saved) {
      el.innerHTML = `<div class="card" style="max-width:620px;margin:20px auto">${errorState(loadErr)}</div>`;
      el.querySelector('[data-act="retry"]')?.addEventListener('click', load);
      return;
    }
    el.innerHTML = `<div id="setRoot">
      <div class="page-head">
        <div>
          <h1>Cài đặt</h1>
          <p class="sub">Cấu hình Gia sư AI (tuỳ chọn), thói quen học tập, giao diện đọc và sao lưu dữ liệu.</p>
        </div>
        <div class="page-actions">
          <span class="badge badge-amber" id="setDirty" style="display:${dirty ? '' : 'none'}">Có thay đổi chưa lưu</span>
          <button type="button" class="btn btn-ghost" id="setReset" title="Bỏ các thay đổi chưa lưu">${icon('refresh', 15)} Hoàn tác</button>
          <button type="button" class="btn btn-primary" data-save-settings>${icon('check', 16)} Lưu cài đặt</button>
        </div>
      </div>
      <div class="settings-grid">
        <div>
          ${aiCardHtml()}
          ${backupCardHtml()}
        </div>
        <div>
          ${accountCardHtml()}
          ${studyCardHtml()}
          ${infoCardHtml()}
          ${dangerCardHtml()}
        </div>
      </div>
      <div class="flex" style="justify-content:flex-end;gap:10px;flex-wrap:wrap;margin-top:18px">
        <button type="button" class="btn btn-ghost" id="setReset2">${icon('refresh', 15)} Hoàn tác</button>
        <button type="button" class="btn btn-primary btn-lg" data-save-settings>${icon('check', 18)} Lưu cài đặt</button>
      </div>
    </div>`;

    bind();
    updateDirtyUi();
    if (focusAi && !didFocusAi) {
      didFocusAi = true;
      requestAnimationFrame(() => {
        try {
          el.querySelector('#setAi')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          el.querySelector('#setBaseUrl')?.focus({ preventScroll: true });
        } catch {}
      });
    }
  }

  // -------------------------------------------------------------------------
  // Bindings
  // -------------------------------------------------------------------------
  function updateDirtyUi() {
    const badge = el.querySelector('#setDirty');
    if (badge) badge.style.display = dirty ? '' : 'none';
  }

  function markDirty() {
    if (!dirty) {
      dirty = true;
      updateDirtyUi();
    }
  }

  function refreshAiUi() {
    const base = (el.querySelector('#setBaseUrl')?.value || '').trim();
    const model = (el.querySelector('#setModel')?.value || '').trim();
    const ok = !!(base && model);
    const badge = el.querySelector('#setAiBadge');
    if (badge) {
      badge.className = `badge ${ok ? 'badge-success' : 'badge-muted'}`;
      badge.innerHTML = ok ? `${icon('checkCircle', 12)} Đã cấu hình` : 'Chưa cấu hình';
    }
    el.querySelectorAll('#setUrlChips [data-url]').forEach((c) => c.classList.toggle('active', c.dataset.url === base));
  }

  function showTestResult(res) {
    testResult = res;
    const box = el.querySelector('#setTestResult');
    if (!box) return;
    box.className = `test-result ${res.ok ? 'ok' : 'bad'}`;
    box.style.display = '';
    box.innerHTML = `${icon(res.ok ? 'checkCircle' : 'alert', 15)} ${res.html}`;
  }

  function showBackupNotice(res) {
    backupNotice = res;
    const box = el.querySelector('#setBackupResult');
    if (!box) return;
    box.className = `test-result ${res.ok ? 'ok' : 'bad'}`;
    box.style.display = '';
    box.innerHTML = `${icon(res.ok ? 'checkCircle' : 'alert', 15)} ${res.html}`;
  }

  function readForm() {
    const s = saved || normalizeSettings(state.settings);
    return {
      baseUrl: (el.querySelector('#setBaseUrl')?.value || '').trim(),
      apiKey: (el.querySelector('#setKey')?.value || '').trim(),
      model: (el.querySelector('#setModel')?.value || '').trim(),
      temperature: (() => {
        const n = Number(el.querySelector('#setTemp')?.value);
        return Number.isFinite(n) ? Math.max(0, Math.min(2, n)) : 0.2;
      })(),
      newPerDay: readIntFromEl(el, '#setNewPerDay', 0, 500, Number(s.newPerDay) || 20),
      quizCount: readIntFromEl(el, '#setQuizCount', 3, 50, Number(s.quizCount) || 10),
      readerMode: el.querySelector('#setModeSeg .seg-opt.active')?.dataset.mode || s.readerMode || 'split',
      readerFont: readIntFromEl(el, '#setFont', 13, 30, Number(s.readerFont) || 18),
      studentName: (el.querySelector('#setName')?.value || '').trim().slice(0, 60),
    };
  }

  function onThemeChanged() {
    if (stopped || !saved) return;
    const pref = ['light', 'dark', 'auto'].includes(state.settings.theme) ? state.settings.theme : 'light';
    saved.theme = pref;
    el.querySelectorAll('#setThemeSeg .seg-opt').forEach((b) => b.classList.toggle('active', b.dataset.theme === pref));
  }

  function bind() {
    const root = el.querySelector('#setRoot');
    if (!root) return;

    // Live input handling (listeners live on the replaced wrapper, so they never pile up)
    root.addEventListener('input', (e) => {
      const t = e.target;
      if (!t || !t.id) return;
      if (t.id === 'setTemp') {
        const v = Number(t.value);
        const lab = root.querySelector('#setTempVal');
        if (lab) lab.textContent = (Number.isFinite(v) ? v : 0).toFixed(1);
        markDirty();
      } else if (t.id === 'setFont') {
        const v = Number(t.value);
        const lab = root.querySelector('#setFontVal');
        if (lab) lab.textContent = v + ' px';
        const pv = root.querySelector('#setFontPreview');
        if (pv) pv.style.fontSize = v + 'px';
        markDirty();
      } else if (t.id === 'setBaseUrl' || t.id === 'setModel' || t.id === 'setKey') {
        refreshAiUi();
        markDirty();
      } else if (t.id === 'setNewPerDay' || t.id === 'setQuizCount' || t.id === 'setName') {
        markDirty();
      }
    });
    root.addEventListener('change', (e) => {
      const t = e.target;
      if (!t || !t.id) return;
      if (t.id === 'setImportFile') {
        const f = t.files && t.files[0];
        if (f) doImport(f);
        t.value = '';
      } else if (['setNewPerDay', 'setQuizCount', 'setName', 'setBaseUrl', 'setModel', 'setKey', 'setFont', 'setTemp'].includes(t.id)) {
        markDirty();
      }
    });

    // Save / undo
    root.querySelectorAll('[data-save-settings]').forEach((b) => b.addEventListener('click', saveAll));
    root.querySelectorAll('#setReset, #setReset2').forEach((b) =>
      b.addEventListener('click', () => {
        if (saving) return;
        testResult = null;
        dirty = false;
        paint();
        toast('Đã hoàn tác các thay đổi chưa lưu.', 'info', 1800);
      })
    );

    // API key visibility
    const keyInp = root.querySelector('#setKey');
    const keyToggle = root.querySelector('#setKeyToggle');
    keyToggle?.addEventListener('click', () => {
      if (!keyInp) return;
      const show = keyInp.type === 'password';
      keyInp.type = show ? 'text' : 'password';
      keyToggle.innerHTML = icon(show ? 'eyeOff' : 'eye', 15);
      keyToggle.title = show ? 'Ẩn khoá API' : 'Hiện khoá API';
    });

    // Base URL presets
    root.querySelector('#setUrlChips')?.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-url]');
      if (!chip || !root.querySelector('#setBaseUrl')) return;
      root.querySelector('#setBaseUrl').value = chip.dataset.url;
      refreshAiUi();
      markDirty();
    });

    // Reader mode segmented
    root.querySelector('#setModeSeg')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]');
      if (!b) return;
      root.querySelectorAll('#setModeSeg .seg-opt').forEach((x) => x.classList.toggle('active', x === b));
      markDirty();
    });

    // Theme segmented — applied & persisted immediately
    root.querySelector('#setThemeSeg')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-theme]');
      if (!b) return;
      const pref = b.dataset.theme;
      root.querySelectorAll('#setThemeSeg .seg-opt').forEach((x) => x.classList.toggle('active', x === b));
      await setTheme(pref);
      if (saved) saved.theme = pref;
    });

    // Account — change password
    const accForm = root.querySelector('#setAccForm');
    accForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const cur = root.querySelector('#accCurrent')?.value || '';
      const nw = root.querySelector('#accNew')?.value || '';
      const nw2 = root.querySelector('#accNew2')?.value || '';
      const box = root.querySelector('#setAccResult');
      const show = (ok, html) => {
        if (!box) return;
        box.className = `test-result ${ok ? 'ok' : 'bad'}`;
        box.style.display = '';
        box.innerHTML = `${icon(ok ? 'checkCircle' : 'alert', 15)} ${html}`;
      };
      if (!cur) return show(false, 'Vui lòng nhập mật khẩu hiện tại.');
      if (nw.length < 8) return show(false, 'Mật khẩu mới phải có ít nhất 8 ký tự.');
      if (nw !== nw2) return show(false, 'Mật khẩu nhập lại không khớp.');
      const btn = root.querySelector('#setAccSave');
      if (btn) btn.disabled = true;
      try {
        await api('/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: nw } });
        show(true, 'Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.');
        accForm.reset();
        toast('Đã đổi mật khẩu.', 'success', 1800);
      } catch (err) {
        show(false, esc((err && err.message) || 'Không đổi được mật khẩu.'));
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Test AI connection
    root.querySelector('#setTest')?.addEventListener('click', runTest);

    // Backup / restore
    root.querySelector('#setExport')?.addEventListener('click', doExport);
    root.querySelector('#setImportBtn')?.addEventListener('click', async () => {
      if (importing) return;
      if (dirty) {
        const ok = await confirmDialog({
          title: 'Nhập bản sao lưu',
          message: 'Bạn có thay đổi cài đặt chưa lưu. Nhập bản sao lưu sẽ tải lại cài đặt đã lưu và bỏ các thay đổi này. Tiếp tục?',
          okLabel: 'Tiếp tục',
        });
        if (!ok) return;
      }
      root.querySelector('#setImportFile')?.click();
    });

    // Clear saved API key
    root.querySelector('#setClearKey')?.addEventListener('click', clearKey);
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------
  async function runTest() {
    if (testing) return;
    const f = readForm();
    if (!f.baseUrl || !f.model) {
      showTestResult({ ok: false, html: 'Hãy nhập <b>Base URL</b> và <b>Model</b> trước khi kiểm tra kết nối.' });
      return;
    }
    testing = true;
    const btn = el.querySelector('#setTest');
    setBtnLoading(btn, true, 'Đang kiểm tra…');
    showTestResult({ ok: true, html: 'Đang gửi yêu cầu thử tới API…' });
    const box = el.querySelector('#setTestResult');
    if (box) box.className = 'test-result';
    try {
      const body = { baseUrl: f.baseUrl, model: f.model, temperature: f.temperature };
      if (f.apiKey) body.apiKey = f.apiKey;
      const r = await api('/settings/test-ai', { method: 'POST', body });
      if (stopped) return;
      const reply = r && (r.reply || r.message) ? String(r.reply || r.message) : '';
      showTestResult({
        ok: true,
        html: `Kết nối thành công!${reply ? ` Phản hồi thử: “${esc(reply.slice(0, 500))}”` : ' API đã trả lời.'}`,
      });
    } catch (e) {
      if (stopped) return;
      showTestResult({ ok: false, html: `Kết nối thất bại: ${esc(e.message || 'Không gọi được API.')}` });
    } finally {
      testing = false;
      if (!stopped) setBtnLoading(el.querySelector('#setTest'), false);
    }
  }

  async function saveAll() {
    if (saving || importing) return;
    const f = readForm();
    saving = true;
    const btns = [...el.querySelectorAll('[data-save-settings]')];
    btns.forEach((b) => setBtnLoading(b, true, 'Đang lưu…'));
    try {
      const body = {
        ai: { baseUrl: f.baseUrl, apiKey: f.apiKey, model: f.model, temperature: f.temperature },
        newPerDay: f.newPerDay,
        quizCount: f.quizCount,
        readerMode: f.readerMode,
        readerFont: f.readerFont,
        studentName: f.studentName,
      };
      const r = await api('/settings', { method: 'PUT', body });
      if (stopped) return;
      state.settings = normalizeSettings(r.settings);
      saved = normalizeSettings(state.settings);
      document.documentElement.style.setProperty('--reader-font', Number(saved.readerFont) + 'px');
      saving = false;
      dirty = false;
      testResult = null;
      paint();
      toast('Đã lưu cài đặt.', 'success');
    } catch (e) {
      saving = false;
      if (stopped) return;
      btns.forEach((b) => setBtnLoading(b, false));
      toast(e.message || 'Không lưu được cài đặt.', 'error');
    }
  }

  async function doExport() {
    if (exporting) return;
    exporting = true;
    const btn = el.querySelector('#setExport');
    setBtnLoading(btn, true, 'Đang tạo bản sao lưu…');
    try {
      const name = await downloadBackupFile();
      if (stopped) return;
      showBackupNotice({ ok: true, html: `Đã xuất bản sao lưu <b>${esc(name)}</b> vào thư mục Tải xuống của trình duyệt.` });
      toast('Đã xuất bản sao lưu.', 'success');
    } catch (e) {
      if (stopped) return;
      showBackupNotice({ ok: false, html: `Không xuất được bản sao lưu: ${esc(e.message || 'lỗi không xác định')}` });
      toast(e.message || 'Không xuất được bản sao lưu.', 'error');
    } finally {
      exporting = false;
      if (!stopped) setBtnLoading(el.querySelector('#setExport'), false);
    }
  }

  async function doImport(file) {
    if (importing) return;
    importing = true;
    backupNotice = null;
    const btn = el.querySelector('#setImportBtn');
    setBtnLoading(btn, true, 'Đang khôi phục…');
    try {
      const text = await file.text();
      let obj = null;
      try {
        obj = JSON.parse(text);
      } catch {
        throw new Error('Tệp không phải JSON hợp lệ.');
      }
      if (!obj || typeof obj !== 'object' || obj.app !== 'study-studio') {
        throw new Error('Tệp không phải bản sao lưu của Study Studio.');
      }
      const r = await api('/import', {
        method: 'POST',
        body: text,
        headers: { 'Content-Type': 'application/json' },
      });
      if (stopped) return;
      const c = r.counts || {};
      backupNotice = {
        ok: true,
        html: `Đã khôi phục từ <b>${esc(file.name)}</b>: ${fmtNum((r.docs || []).length)} tài liệu · ${fmtNum(c.cards || 0)} thẻ · ${fmtNum(c.reviews || 0)} lượt ôn · ${fmtNum(c.annotations || 0)} ghi chú · ${fmtNum(c.chats || 0)} hội thoại${r.skippedRows ? ` · bỏ qua ${fmtNum(r.skippedRows)} dòng không khớp` : ''}.`,
      };
      await refreshShell();
      if (stopped) return;
      state.settings = normalizeSettings(state.settings);
      saved = normalizeSettings(state.settings);
      dirty = false;
      testResult = null;
      saving = false;
      importing = false;
      paint();
      toast('Đã khôi phục dữ liệu học tập.', 'success');
    } catch (e) {
      if (stopped) return;
      const msg = e.message || 'Không khôi phục được bản sao lưu.';
      showBackupNotice({ ok: false, html: `Không khôi phục được: ${esc(msg)}` });
      toast(msg, 'error');
    } finally {
      importing = false;
      if (!stopped) setBtnLoading(el.querySelector('#setImportBtn'), false);
    }
  }

  async function clearKey() {
    if (saving || importing) return;
    const ok = await confirmDialog({
      title: 'Xoá API key đã lưu',
      message: 'Xoá khoá API khỏi tài khoản của bạn? Gia sư AI sẽ không gọi được API cho đến khi bạn nhập khoá mới (trừ khi dùng API không cần khoá như Ollama).',
      okLabel: 'Xoá khoá',
      danger: true,
    });
    if (!ok) return;
    try {
      const r = await api('/settings', { method: 'PUT', body: { ai: { apiKey: '' } } });
      if (stopped) return;
      state.settings = normalizeSettings(r.settings);
      state.settings = normalizeSettings({ ...state.settings, ai: { ...state.settings.ai, apiKey: '' } });
      saved = normalizeSettings({ ...saved, ai: { ...saved.ai, apiKey: '' } });
      const keyInp = el.querySelector('#setKey');
      if (keyInp) keyInp.value = '';
      const btn = el.querySelector('#setClearKey');
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = `${icon('trash', 15)} Chưa có API key nào được lưu`;
      }
      refreshAiUi();
      toast('Đã xoá API key khỏi cài đặt.', 'success');
    } catch (e) {
      toast(e.message || 'Không xoá được API key.', 'error');
    }
  }

  // -------------------------------------------------------------------------
  // Mount
  // -------------------------------------------------------------------------
  const offTheme = on('theme', onThemeChanged);
  await load();
  return () => {
    stopped = true;
    offTheme();
  };
}
