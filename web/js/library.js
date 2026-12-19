// Library (#/library) + upload / register / doc detail modals.
import { api, uploadDoc } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  fmtBytes,
  fmtDate,
  toast,
  openModal,
  confirmDialog,
  promptDialog,
  setBtnLoading,
  emptyState,
  errorState,
  statusInfo,
  kindLabel,
  relTime,
} from './ui.js';
import { state, syncShell, navigate, on, emit } from './store.js';

const ALLOWED_EXT = ['.pdf', '.docx', '.epub', '.txt', '.md'];

// ---------------------------------------------------------------------------
// Processing watcher modal
// ---------------------------------------------------------------------------
export function watchDocModal(docId, { onDone = null, title = 'Đang xử lý tài liệu' } = {}) {
  let stop = null;
  let finishedNotified = false;
  let readHref = `#/read/${encodeURIComponent(docId)}/1`;
  const m = openModal({
    title,
    closable: true,
    html: `<div id="wdBody">
      <div class="loading-block"><span class="spinner"></span><span>Đang chuẩn bị xử lý…</span></div>
    </div>`,
    footer: `<button class="btn btn-ghost" data-wd-close>Đóng</button>
             <a class="btn btn-primary" id="wdRead" style="display:none" href="${readHref}">${icon('bookOpen', 16)} Đọc ngay</a>`,
    onClose: () => {
      if (stop) stop();
    },
  });
  m.footEl.querySelector('[data-wd-close]').addEventListener('click', () => m.close());
  m.footEl.querySelector('#wdRead').addEventListener('click', () => m.close());

  function paint(doc) {
    const body = m.bodyEl.querySelector('#wdBody');
    if (!body || !doc) return;
    const st = doc.status;
    const titleEl = m.root.querySelector('.modal-title');
    if (titleEl) {
      titleEl.textContent =
        st === 'ready' ? 'Tài liệu đã sẵn sàng' : st === 'error' ? 'Không xử lý được tài liệu' : title;
    }
    const readBtn = m.footEl.querySelector('#wdRead');
    if (st === 'ready') {
      readHref = `#/read/${encodeURIComponent(doc.id)}/${doc.first_page || 1}`;
      readBtn.href = readHref;
      readBtn.style.display = '';
      body.innerHTML = `<div style="text-align:center;padding:8px 0 4px">
        <div class="empty-ic" style="margin:0 auto 10px;background:var(--success-soft);color:var(--success)">${icon('checkCircle', 28)}</div>
        <div style="font-weight:750;font-size:17px;margin-bottom:4px">${esc(doc.title || 'Tài liệu')}</div>
        <div class="muted small" style="margin-bottom:14px">Đã sẵn sàng để đọc và học.</div>
        <div class="plan-stats" style="text-align:left">
          <div class="plan-stat"><b>${fmtNum(doc.pages_content || doc.pages_total || 0)}</b><span>trang nội dung</span></div>
          <div class="plan-stat"><b>${fmtNum(doc.sections_count || 0)}</b><span>mục / phần</span></div>
          <div class="plan-stat"><b>${fmtNum(doc.concepts_count || 0)}</b><span>khái niệm</span></div>
          <div class="plan-stat"><b>${fmtNum(doc.ocr_pages || 0)}</b><span>trang OCR</span></div>
        </div>
      </div>`;
      if (!finishedNotified) {
        finishedNotified = true;
        if (typeof onDone === 'function') {
          try {
            onDone(doc);
          } catch {}
        }
        syncShell(50);
      }
      return;
    }
    if (st === 'error') {
      readBtn.style.display = 'none';
      body.innerHTML = `<div class="empty empty-error" style="padding:18px 8px">
        <div class="empty-ic">${icon('alert', 26)}</div>
        <div class="empty-title">Không xử lý được tài liệu</div>
        <div class="empty-text">${esc(doc.error || 'Lỗi không xác định.')}</div>
        <div class="empty-actions"><a class="btn btn-outline btn-sm" href="#/library">${icon('bookOpen', 15)} Về Thư viện</a></div>
      </div>`;
      return;
    }
    const total = Number(doc.pages_total) || 0;
    const done = Number(doc.pages_done) || 0;
    let pct = 0;
    let label = 'Đang chuẩn bị…';
    let note = 'Hệ thống sẽ tự nhận dạng văn bản (OCR) cho trang scan nếu cần.';
    if (st === 'extracting') {
      pct = total ? Math.min(99, Math.round((done / total) * 100)) : 0;
      label = total ? `Đang trích xuất văn bản & OCR… ${done}/${total} trang` : 'Đang trích xuất văn bản…';
      if (pct < 3) pct = 3;
    } else if (st === 'building') {
      pct = 99;
      label = 'Đang dựng mục lục, khái niệm và chỉ mục tìm kiếm…';
    } else {
      pct = 2;
    }
    body.innerHTML = `<div>
      <div style="font-weight:700;margin-bottom:4px">${esc(doc.title || 'Tài liệu')}</div>
      <div class="muted small" style="margin-bottom:14px">${esc(doc.filename || '')}</div>
      <div class="progress"><span style="width:${Math.max(2, pct)}%"></span></div>
      <div class="flex" style="justify-content:space-between;margin-top:8px;font-size:13px;gap:8px">
        <span>${icon('refresh', 14)} ${esc(label)}</span>
        <b>${total ? pct + '%' : ''}</b>
      </div>
      <div class="hint" style="margin-top:12px">${esc(note)} Bạn có thể đóng hộp thoại này — quá trình xử lý vẫn tiếp tục ở nền.${doc.ocr_pages ? ` Đã OCR ${doc.ocr_pages} trang.` : ''}</div>
    </div>`;
  }

  stop = watchDoc(docId, (doc) => {
    paint(doc);
  });
  return m;
}

export function watchDoc(docId, onChange, interval = 800) {
  let stopped = false;
  let timer = null;
  async function tick() {
    if (stopped) return;
    try {
      const r = await api(`/docs/${encodeURIComponent(docId)}/status`);
      if (stopped) return;
      try {
        onChange(r.doc, r.job);
      } catch (e) {
        console.error(e);
      }
      if (!r.doc || r.doc.status === 'ready' || r.doc.status === 'error') {
        stopped = true;
        return;
      }
    } catch (e) {
      // transient network errors: keep trying while the server is up
    }
    if (!stopped) timer = setTimeout(tick, interval);
  }
  tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

// ---------------------------------------------------------------------------
// Upload modal
// ---------------------------------------------------------------------------
export function openUploadModal({ onDone = null, initialFile = null } = {}) {
  let file = null;
  let xhr = null;
  let busy = false;
  const m = openModal({
    title: 'Tải tài liệu lên',
    html: `
      <div class="dropzone" id="upDrop" tabindex="0" role="button" aria-label="Chọn tệp tài liệu">
        <div style="margin-bottom:6px">${icon('upload', 26)}</div>
        <div style="font-weight:650;color:var(--text)">Kéo thả tệp vào đây hoặc bấm để chọn</div>
        <div class="small" style="margin-top:4px">Hỗ trợ PDF (kể cả bản scan), DOCX, EPUB, TXT, MD · tối đa 2 GB</div>
        <input type="file" id="upFile" accept=".pdf,.docx,.epub,.txt,.md" hidden>
      </div>
      <div id="upFileInfo" style="display:none;margin-top:12px" class="card"></div>
      <div class="field-row" style="margin-top:14px">
        <div class="field mb-0"><label for="upTitle">Tên hiển thị (tuỳ chọn)</label><input class="input" id="upTitle" type="text" maxlength="200" placeholder="Mặc định theo tên tệp"></div>
        <div class="field mb-0"><label for="upId">Mã tài liệu (tuỳ chọn)</label><input class="input" id="upId" type="text" maxlength="40" placeholder="vd: pmbok8" spellcheck="false"><div class="hint">a-z, 0-9, dấu - hoặc _</div></div>
      </div>
      <div id="upProg" style="display:none;margin-top:14px">
        <div class="progress"><span id="upBar" style="width:0%"></span></div>
        <div class="hint" id="upProgText" style="margin-top:6px"></div>
      </div>
      <div id="upErr" class="test-result bad" style="display:none;margin-top:12px"></div>`,
    footer: `<button class="btn btn-ghost" id="upCancel">Huỷ</button>
             <button class="btn btn-primary" id="upGo" disabled>${icon('upload', 16)} Bắt đầu tải lên</button>`,
    onClose: () => {
      if (xhr) {
        try {
          xhr.abort();
        } catch {}
      }
    },
  });
  const $ = (s) => m.root.querySelector(s);
  const drop = $('#upDrop');
  const fileInput = $('#upFile');
  const info = $('#upFileInfo');
  const titleEl = $('#upTitle');
  const idEl = $('#upId');
  const prog = $('#upProg');
  const bar = $('#upBar');
  const progText = $('#upProgText');
  const errEl = $('#upErr');
  const goBtn = $('#upGo');
  const cancelBtn = $('#upCancel');

  function showErr(msg) {
    errEl.textContent = msg;
    errEl.style.display = msg ? '' : 'none';
  }

  function setFile(f) {
    showErr('');
    if (!f) return;
    const dot = f.name.lastIndexOf('.');
    const ext = dot >= 0 ? f.name.slice(dot).toLowerCase() : '';
    if (!ALLOWED_EXT.includes(ext)) {
      showErr('Định dạng không hỗ trợ. Chỉ nhận PDF, DOCX, EPUB, TXT, MD.');
      return;
    }
    if (!f.size) {
      showErr('Tệp rỗng (0 byte).');
      return;
    }
    if (f.size > 2 * 1024 * 1024 * 1024) {
      showErr('Tệp vượt quá giới hạn 2 GB.');
      return;
    }
    file = f;
    info.style.display = '';
    info.innerHTML = `<div class="flex" style="gap:10px;align-items:center">
      <span class="stat-ic" style="width:36px;height:36px">${icon('fileText', 18)}</span>
      <div style="flex:1;min-width:0"><div style="font-weight:650;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}</div>
      <div class="muted small">${fmtBytes(f.size)} · ${esc(ext.slice(1).toUpperCase())}</div></div>
      <button class="icon-btn sm" type="button" id="upClear" title="Bỏ chọn tệp" aria-label="Bỏ chọn tệp">${icon('x', 15)}</button>
    </div>`;
    info.querySelector('#upClear').addEventListener('click', () => {
      file = null;
      fileInput.value = '';
      info.style.display = 'none';
      goBtn.disabled = true;
    });
    goBtn.disabled = false;
    if (!titleEl.value.trim()) {
      const base = f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
      titleEl.placeholder = base || 'Tài liệu chưa đặt tên';
    }
  }

  drop.addEventListener('click', () => {
    if (!busy) fileInput.click();
  });
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!busy) fileInput.click();
    }
  });
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (busy) return;
    const f = e.dataTransfer?.files?.[0];
    if (f) setFile(f);
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files?.[0]) setFile(fileInput.files[0]);
  });
  if (initialFile) setFile(initialFile);

  function setBusy(b) {
    busy = b;
    goBtn.disabled = b || !file;
    titleEl.disabled = b;
    idEl.disabled = b;
    drop.style.pointerEvents = b ? 'none' : '';
    drop.style.opacity = b ? '0.6' : '';
  }

  async function start() {
    if (!file || busy) return;
    showErr('');
    const id = idEl.value.trim();
    if (id && !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(id)) {
      showErr('Mã tài liệu chỉ gồm chữ thường, số, dấu - hoặc _ (2–40 ký tự) và bắt đầu bằng chữ/số.');
      idEl.focus();
      return;
    }
    const title = titleEl.value.trim();
    setBusy(true);
    prog.style.display = '';
    bar.style.width = '0%';
    progText.textContent = 'Đang bắt đầu tải lên…';
    setBtnLoading(goBtn, true, 'Đang tải lên…');
    try {
      const p = uploadDoc(file, { title, id }, (pct, loaded, total) => {
        bar.style.width = pct + '%';
        if (pct >= 100) progText.textContent = 'Đã tải lên xong, máy chủ đang tiếp nhận…';
        else progText.textContent = `Đang tải lên ${pct}% (${fmtBytes(loaded)} / ${fmtBytes(total)})`;
      });
      xhr = p.xhr;
      const r = await p;
      xhr = null;
      const doc = r.doc;
      m.close();
      toast(`Đã nhận "${doc.title}". Bắt đầu xử lý…`, 'success');
      syncShell(50);
      watchDocModal(doc.id, { onDone });
    } catch (e) {
      xhr = null;
      setBusy(false);
      setBtnLoading(goBtn, false);
      if (!m.root.isConnected) return; // user cancelled
      if (e && e.name === 'AbortError') return;
      // allow retry with same file
      prog.style.display = 'none';
      showErr(e && e.message ? e.message : 'Tải lên thất bại.');
      goBtn.disabled = !file;
    }
  }

  goBtn.addEventListener('click', start);
  cancelBtn.addEventListener('click', () => m.close());
}

// ---------------------------------------------------------------------------
// Register-from-path modal
// ---------------------------------------------------------------------------
export function openRegisterModal({ onDone = null } = {}) {
  const m = openModal({
    title: 'Nhập tài liệu từ đường dẫn',
    html: `
      <div class="field">
        <label for="regPath">Đường dẫn tệp trên ổ đĩa máy chủ</label>
        <input class="input" id="regPath" type="text" placeholder="vd: D:\\Tai lieu\\PMBOK 8.pdf" spellcheck="false" autocomplete="off">
        <div class="hint">Chỉ dùng khi chạy cục bộ, cho tệp đã có sẵn trên ổ đĩa — không cần tải lên. Hỗ trợ PDF, DOCX, EPUB, TXT, MD.</div>
      </div>
      <div class="field-row">
        <div class="field mb-0"><label for="regTitle">Tên hiển thị (tuỳ chọn)</label><input class="input" id="regTitle" type="text" maxlength="200" placeholder="Mặc định theo tên tệp"></div>
        <div class="field mb-0"><label for="regId">Mã tài liệu (tuỳ chọn)</label><input class="input" id="regId" type="text" maxlength="40" placeholder="vd: pmbok8" spellcheck="false"></div>
      </div>
      <div id="regErr" class="test-result bad" style="display:none;margin-top:12px"></div>`,
    footer: `<button class="btn btn-ghost" id="regCancel">Huỷ</button>
             <button class="btn btn-primary" id="regGo">${icon('link', 16)} Nhập tài liệu</button>`,
  });
  const $ = (s) => m.root.querySelector(s);
  const pathEl = $('#regPath');
  const errEl = $('#regErr');
  const goBtn = $('#regGo');
  m.footEl.querySelector('#regCancel').addEventListener('click', () => m.close());

  async function submit() {
    const path = pathEl.value.trim();
    errEl.style.display = 'none';
    if (!path) {
      errEl.textContent = 'Vui lòng nhập đường dẫn tệp.';
      errEl.style.display = '';
      pathEl.focus();
      return;
    }
    const id = $('#regId').value.trim();
    if (id && !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(id)) {
      errEl.textContent = 'Mã tài liệu chỉ gồm chữ thường, số, dấu - hoặc _ (2–40 ký tự).';
      errEl.style.display = '';
      return;
    }
    setBtnLoading(goBtn, true, 'Đang kiểm tra…');
    try {
      const r = await api('/docs/register', {
        method: 'POST',
        body: { path, title: $('#regTitle').value.trim(), id },
      });
      m.close();
      toast(`Đã thêm "${r.doc.title}". Bắt đầu xử lý…`, 'success');
      syncShell(50);
      watchDocModal(r.doc.id, { onDone });
    } catch (e) {
      errEl.textContent = e && e.message ? e.message : 'Không nhập được tài liệu.';
      errEl.style.display = '';
      setBtnLoading(goBtn, false);
    }
  }
  goBtn.addEventListener('click', submit);
  pathEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  });
}

// ---------------------------------------------------------------------------
// Doc detail modal
// ---------------------------------------------------------------------------
export async function openDocDetail(docId, { onChange = null } = {}) {
  let m;
  let current = null;
  let sections = [];
  m = openModal({
    title: 'Chi tiết tài liệu',
    wide: true,
    html: `<div id="ddBody"><div class="loading-block"><span class="spinner"></span><span>Đang tải chi tiết…</span></div></div>`,
    footer: `<button class="btn btn-ghost" data-modal-close>Đóng</button>`,
  });
  const body = () => m.bodyEl.querySelector('#ddBody');

  async function load() {
    try {
      const r = await api(`/docs/${encodeURIComponent(docId)}`);
      current = r.doc;
      sections = r.sections || [];
      paint();
    } catch (e) {
      const b = body();
      if (!b) return;
      b.innerHTML = errorState(e.message);
      b.querySelector('[data-act="retry"]')?.addEventListener('click', load);
    }
  }

  function outlineHtml() {
    const rows = sections
      .filter((s) => s.level <= 3)
      .map(
        (s) => `<a href="#/read/${encodeURIComponent(docId)}/${s.pageStart}" data-ol-page="${s.pageStart}">
          <span class="num">${esc(s.number || '')}</span>
          <span>${esc(s.isAux ? s.title : s.title)}</span>
          <span class="pg">tr. ${s.pageStart}${s.pageEnd !== s.pageStart ? `–${s.pageEnd}` : ''}</span>
        </a>`
      )
      .join('');
    return rows || '<div class="hint">Chưa có mục lục.</div>';
  }

  function paint() {
    const b = body();
    if (!b || !current) return;
    const d = current;
    const st = statusInfo(d.status);
    const canRead = d.status === 'ready';
    const secCount = sections.filter((s) => !s.isAux).length;
    b.innerHTML = `
      <div class="flex" style="align-items:flex-start;gap:14px;margin-bottom:14px">
        <span class="doc-cover kind-${esc(d.kind)}" style="width:56px;height:74px">${icon('bookOpen', 24)}<span>${esc(kindLabel(d.kind))}</span></span>
        <div style="flex:1;min-width:0">
          <div style="font-size:18px;font-weight:750;margin-bottom:3px">${esc(d.title)}</div>
          <div class="doc-meta" style="margin-bottom:6px">
            <span>${esc(d.filename || '')}</span>
            <span>${fmtBytes(d.size_bytes || 0)}</span>
            <span>Thêm ${esc(fmtDate(d.created_at))}</span>
          </div>
          <span class="badge ${st.cls}">${esc(st.label)}</span>
          <span class="badge badge-muted">${esc(kindLabel(d.kind))}</span>
          <span class="badge badge-muted">Mã: ${esc(d.id)}</span>
        </div>
      </div>
      ${d.status === 'error' && d.error ? `<div class="test-result bad" style="margin-bottom:12px">${esc(d.error)}</div>` : ''}
      <div class="plan-stats" style="margin-bottom:14px">
        <div class="plan-stat"><b>${fmtNum(d.pages_content || d.pages_total || 0)}</b><span>trang nội dung${d.ocr_pages ? ` · ${d.ocr_pages} OCR` : ''}</span></div>
        <div class="plan-stat"><b>${fmtNum(canRead ? secCount : 0)}</b><span>mục / phần</span></div>
        <div class="plan-stat"><b>${fmtNum(d.concepts_count || 0)}</b><span>khái niệm</span></div>
        <div class="plan-stat"><b>${fmtNum(d.cards_total || 0)}</b><span>thẻ ghi nhớ · ${d.cards_due || 0} đến hạn</span></div>
        <div class="plan-stat"><b>${fmtNum(d.annotations_count || 0)}</b><span>ghi chú / đánh dấu</span></div>
      </div>
      ${canRead ? `<div class="doc-progress-row" style="margin-bottom:14px"><span>Đã đọc ${d.pages_read}/${d.pages_content} trang</span><div class="progress"><span style="width:${d.progress || 0}%"></span></div><b>${d.progress || 0}%</b></div>` : ''}
      <div class="doc-actions" style="margin:0 0 14px">
        ${canRead ? `<a class="btn btn-primary btn-sm" href="#/read/${encodeURIComponent(d.id)}/${d.last_page || d.first_page || 1}" data-dd-read>${icon('bookOpen', 15)} Đọc ngay</a>` : ''}
        ${canRead ? `<button class="btn btn-outline btn-sm" data-dd-act="quiz">${icon('quiz', 15)} Quiz tài liệu này</button>` : ''}
        ${canRead ? `<button class="btn btn-outline btn-sm" data-dd-act="suggest">${icon('cards', 15)} Gợi ý thẻ ghi nhớ</button>` : ''}
        <button class="btn btn-outline btn-sm" data-dd-act="rename">${icon('edit', 15)} Đổi tên</button>
        ${canRead ? `<button class="btn btn-outline btn-sm" data-dd-act="rebuild">${icon('refresh', 15)} Dựng lại mục lục</button>` : ''}
        ${d.status !== 'ready' && !['pending', 'extracting', 'building'].includes(d.status) ? `<button class="btn btn-outline btn-sm" data-dd-act="reprocess">${icon('refresh', 15)} Xử lý lại</button>` : ''}
        <button class="btn btn-danger-soft btn-sm" data-dd-act="delete">${icon('trash', 15)} Xoá tài liệu</button>
      </div>
      <div class="panel-title" style="margin-bottom:8px">${icon('list', 16)} Mục lục ${sections.length ? `<span class="muted small" style="font-weight:500">(${sections.length} mục)</span>` : ''}</div>
      <div class="outline-mini" style="max-height:300px;border-top:none;padding-top:0">${outlineHtml()}</div>`;

    b.querySelectorAll('.outline-mini a').forEach((a) =>
      a.addEventListener('click', () => {
        m.close();
      })
    );
    b.querySelector('[data-dd-act="quiz"]')?.addEventListener('click', () => {
      m.close();
      navigate('/quiz', { doc: docId });
    });
    b.querySelector('[data-dd-act="suggest"]')?.addEventListener('click', () => {
      m.close();
      navigate('/cards', { suggest: docId });
    });
    b.querySelector('[data-dd-act="rename"]')?.addEventListener('click', async () => {
      const title = await promptDialog({ title: 'Đổi tên tài liệu', label: 'Tên hiển thị', value: d.title, okLabel: 'Lưu' });
      if (!title) return;
      try {
        await api(`/docs/${encodeURIComponent(docId)}`, { method: 'PUT', body: { title } });
        toast('Đã đổi tên tài liệu.', 'success');
        await load();
        syncShell(30);
        if (typeof onChange === 'function') onChange();
      } catch (e) {
        toast(e.message, 'error');
      }
    });
    b.querySelector('[data-dd-act="rebuild"]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const ok = await confirmDialog({
        title: 'Dựng lại mục lục',
        message: 'Hệ thống sẽ quét lại toàn bộ trang để dựng mục lục, khái niệm và chỉ mục tìm kiếm.\n\nGhi chú, thẻ và tiến độ đọc của tài liệu được giữ nguyên. Tiếp tục?',
        okLabel: 'Dựng lại',
      });
      if (!ok) return;
      setBtnLoading(btn, true, 'Đang dựng lại…');
      try {
        const r = await api(`/docs/${encodeURIComponent(docId)}/rebuild`, { method: 'POST' });
        toast(`Đã dựng lại: ${r.result.sections} mục, ${r.result.concepts} khái niệm.`, 'success');
        current = r.doc;
        const rr = await api(`/docs/${encodeURIComponent(docId)}`);
        sections = rr.sections || [];
        paint();
        syncShell(30);
        if (typeof onChange === 'function') onChange();
      } catch (err) {
        toast(err.message, 'error');
        setBtnLoading(btn, false);
      }
    });
    b.querySelector('[data-dd-act="reprocess"]')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xử lý lại tài liệu',
        message: 'Tài liệu sẽ được trích xuất lại từ tệp gốc (có thể mất vài phút với tài liệu scan). Ghi chú và thẻ hiện có vẫn được giữ. Tiếp tục?',
        okLabel: 'Xử lý lại',
        danger: true,
      });
      if (!ok) return;
      try {
        await api(`/docs/${encodeURIComponent(docId)}/reprocess`, { method: 'POST' });
        m.close();
        toast('Đã bắt đầu xử lý lại.', 'info');
        syncShell(30);
        if (typeof onChange === 'function') onChange();
        watchDocModal(docId, { onDone: onChange });
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    b.querySelector('[data-dd-act="delete"]')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xoá tài liệu',
        message: `Xoá vĩnh viễn "${d.title}" cùng toàn bộ ghi chú, thẻ ghi nhớ, lịch sử ôn tập và tiến độ đọc của tài liệu này?\n\nHành động không thể hoàn tác.`,
        okLabel: 'Xoá vĩnh viễn',
        danger: true,
      });
      if (!ok) return;
      try {
        await api(`/docs/${encodeURIComponent(docId)}`, { method: 'DELETE' });
        toast('Đã xoá tài liệu.', 'success');
        m.close();
        syncShell(30);
        if (typeof onChange === 'function') onChange();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  await load();
  return m;
}

// ---------------------------------------------------------------------------
// Library view
// ---------------------------------------------------------------------------
export async function mount(el, ctx) {
  let docs = [];
  let stopped = false;
  let pollTimer = null;
  let reloading = false;
  const expanded = new Set();
  const sectionsCache = new Map();

  function sig(list) {
    return list.map((d) => `${d.id}:${d.status}:${d.pages_done || 0}`).join('|');
  }

  async function reload(silent = false) {
    if (reloading) return;
    reloading = true;
    try {
      const r = await api('/docs');
      const changed = sig(r.docs || []) !== sig(docs);
      docs = r.docs || [];
      state.docs = docs;
      if (!silent || changed) render();
      else ensurePoll();
    } catch (e) {
      if (!silent) {
        el.innerHTML = `<div style="max-width:600px;margin:24px auto">${errorState(e.message)}</div>`;
        el.querySelector('[data-act="retry"]')?.addEventListener('click', () => reload());
      }
    } finally {
      reloading = false;
    }
  }

  function ensurePoll() {
    if (pollTimer) clearTimeout(pollTimer);
    if (stopped) return;
    const busy = docs.some((d) => ['pending', 'extracting', 'building'].includes(d.status));
    if (!busy) {
      syncShell(10);
      return;
    }
    pollTimer = setTimeout(async () => {
      if (stopped) return;
      await reload(true);
      if (!stopped) ensurePoll();
    }, 850);
  }

  function render() {
    const readyCount = docs.filter((d) => d.status === 'ready').length;
    const totalSize = docs.reduce((a, d) => a + (Number(d.size_bytes) || 0), 0);
    const cards = docs.map(docCardHtml).join('');
    const canLocal = !!(state.features && state.features.localPaths);
    const maxDocs = Number(state.features && state.features.maxDocs) || 0;
    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Thư viện của bạn</h1>
          <p class="sub">${docs.length ? `${docs.length}${maxDocs ? `/${maxDocs}` : ''} tài liệu · ${readyCount} sẵn sàng · ${fmtBytes(totalSize)} — chỉ bạn mới xem được` : 'Tất cả tài liệu học của bạn ở một nơi — riêng tư cho tài khoản này.'}</p>
        </div>
        <div class="page-actions">
          ${canLocal ? `<button class="btn btn-outline" data-act="register">${icon('link', 16)} Nhập từ đường dẫn</button>` : ''}
          <button class="btn btn-primary" data-act="upload">${icon('upload', 16)} Tải tài liệu lên</button>
        </div>
      </div>
      ${docs.length ? `<div class="doc-grid" id="docGrid">${cards}</div>` : `<div class="card">${emptyState({
        iconName: 'bookOpen',
        title: 'Thư viện của bạn đang trống',
        text: 'Tải lên tài liệu đầu tiên: PDF (kể cả bản scan sẽ được OCR tự động), DOCX, EPUB, TXT hoặc Markdown. Tài liệu và dữ liệu học của bạn được lưu riêng, chỉ bạn mới truy cập được.' + (maxDocs ? ` Giới hạn ${maxDocs} tài liệu mỗi tài khoản.` : ''),
        actionHtml: `<button class="btn btn-primary" data-act="upload">${icon('upload', 16)} Tải tài liệu lên</button>${canLocal ? `<button class="btn btn-outline" data-act="register">${icon('link', 16)} Nhập từ đường dẫn</button>` : ''}`,
      })}</div>`}
      <div class="hint" style="margin-top:16px;text-align:center">${icon('info', 14)} Kéo thả tệp vào trang này để tải lên nhanh. Tệp và dữ liệu học được lưu riêng cho tài khoản của bạn.</div>`;

    el.querySelectorAll('[data-act="upload"]').forEach((b) =>
      b.addEventListener('click', () => openUploadModal({ onDone: () => reload() }))
    );
    el.querySelectorAll('[data-act="register"]').forEach((b) =>
      b.addEventListener('click', () => openRegisterModal({ onDone: () => reload() }))
    );
    bindDocCards();
    ensurePoll();
  }

  function docCardHtml(d) {
    const st = statusInfo(d.status);
    const processing = ['pending', 'extracting', 'building'].includes(d.status);
    const ready = d.status === 'ready';
    let statusArea = '';
    if (processing) {
      const total = Number(d.pages_total) || 0;
      const done = Number(d.pages_done) || 0;
      const pct = total ? Math.round((done / total) * 100) : 0;
      const label = d.status === 'extracting'
        ? `Đang trích xuất & OCR… ${done}/${total || '?'} trang${d.ocr_pages ? ` (${d.ocr_pages} trang OCR)` : ''}`
        : d.status === 'building'
          ? 'Đang dựng mục lục, khái niệm & chỉ mục tìm kiếm…'
          : 'Đang chuẩn bị xử lý…';
      statusArea = `<div class="doc-progress-row" style="margin-top:8px"><span class="spinner spinner-sm"></span><div class="progress"><span style="width:${Math.max(3, pct)}%"></span></div><span>${esc(label)}</span></div>`;
    } else if (d.status === 'error') {
      statusArea = `<div class="test-result bad" style="margin:10px 0 0">${esc(d.error || 'Lỗi xử lý tài liệu.')}</div>`;
    } else if (ready) {
      statusArea = `
        <div class="doc-progress-row" style="margin-top:8px">
          <span>${fmtNum(d.pages_read)}/${fmtNum(d.pages_content)} trang đã đọc</span>
          <div class="progress"><span style="width:${d.progress || 0}%"></span></div>
          <b>${d.progress || 0}%</b>
        </div>
        <div class="doc-stats">
          <span><b>${fmtNum(d.pages_content || d.pages_total)}</b> trang${d.ocr_pages ? ` <span class="muted">(${d.ocr_pages} OCR)</span>` : ''}</span>
          <span><b>${fmtNum(d.sections_count || 0)}</b> mục</span>
          <span><b>${fmtNum(d.concepts_count || 0)}</b> khái niệm</span>
          <span><b>${fmtNum(d.cards_total || 0)}</b> thẻ${d.cards_due ? ` · <span style="color:var(--amber)">${d.cards_due} đến hạn</span>` : ''}</span>
          <span><b>${fmtNum(d.annotations_count || 0)}</b> ghi chú</span>
        </div>`;
    }
    let mini = '';
    if (ready && expanded.has(d.id)) {
      const secs = sectionsCache.get(d.id);
      if (!secs) {
        mini = `<div class="outline-mini"><div class="loading-block" style="padding:10px"><span class="spinner spinner-sm"></span> Đang tải mục lục…</div></div>`;
      } else {
        mini = `<div class="outline-mini">${outlineMiniHtml(d.id, secs)}</div>`;
      }
    }
    const actions = [];
    if (ready) {
      actions.push(`<a class="btn btn-primary btn-sm" href="#/read/${encodeURIComponent(d.id)}/${d.last_page || d.first_page || 1}">${icon('bookOpen', 15)} ${d.pages_read > 0 ? 'Đọc tiếp' : 'Bắt đầu đọc'}</a>`);
      actions.push(`<button class="btn btn-outline btn-sm" data-doc-act="outline">${icon('list', 15)} ${expanded.has(d.id) ? 'Ẩn mục lục' : 'Mục lục'}</button>`);
      actions.push(`<button class="btn btn-ghost btn-sm" data-doc-act="quiz">${icon('quiz', 15)} Quiz</button>`);
      actions.push(`<button class="btn btn-ghost btn-sm" data-doc-act="suggest">${icon('cards', 15)} Gợi ý thẻ</button>`);
    }
    if (processing) {
      actions.push(`<button class="btn btn-outline btn-sm" data-doc-act="detail">${icon('eye', 15)} Theo dõi</button>`);
    }
    if (d.status === 'error') {
      actions.push(`<button class="btn btn-outline btn-sm" data-doc-act="reprocess">${icon('refresh', 15)} Xử lý lại</button>`);
    }
    actions.push(`<button class="btn btn-ghost btn-sm" data-doc-act="detail">${icon('info', 15)} Chi tiết</button>`);
    actions.push(`<button class="icon-btn sm" data-doc-act="delete" title="Xoá tài liệu" aria-label="Xoá tài liệu">${icon('trash', 15)}</button>`);

    return `<article class="card card-hover doc-card" data-doc="${esc(d.id)}">
      <div class="doc-cover kind-${esc(d.kind)}">${icon('bookOpen', 24)}<span>${esc(kindLabel(d.kind))}</span></div>
      <div class="doc-body">
        <h3 class="doc-title">${esc(d.title)}
          <span class="badge ${st.cls}">${processing ? `<span class="spinner spinner-sm" style="width:10px;height:10px;border-width:1.5px"></span>` : ''}${esc(st.label)}</span>
          ${ready && d.cards_due > 0 ? `<span class="badge badge-amber">${d.cards_due} thẻ đến hạn</span>` : ''}
        </h3>
        <div class="doc-meta">
          <span>${esc(d.filename || '')}</span>
          <span>${fmtBytes(d.size_bytes || 0)}</span>
          <span>Thêm ${esc(relTime(d.created_at))}</span>
          ${ready ? `<span>Cập nhật ${esc(relTime(d.built_at || d.updated_at))}</span>` : ''}
        </div>
        ${statusArea}
        <div class="doc-actions">${actions.join('')}</div>
        ${mini}
      </div>
    </article>`;
  }

  function outlineMiniHtml(docId, secs) {
    const rows = secs
      .filter((s) => s.level <= 2 || !s.isAux)
      .slice(0, 400)
      .map((s) => {
        const lvClass = s.isAux ? 'aux' : s.level === 1 ? '' : s.level === 2 ? 'lv2' : 'lv3';
        return `<a href="#/read/${encodeURIComponent(docId)}/${s.pageStart}" class="${lvClass}">
          <span class="num">${esc(s.number || '')}</span><span>${esc(s.title)}</span><span class="pg">tr. ${s.pageStart}</span>
        </a>`;
      })
      .join('');
    return rows || '<div class="hint" style="padding:8px">Chưa có mục lục cho tài liệu này.</div>';
  }

  async function toggleOutline(docId) {
    if (expanded.has(docId)) {
      expanded.delete(docId);
      render();
      return;
    }
    expanded.add(docId);
    if (!sectionsCache.has(docId)) {
      render();
      try {
        const r = await api(`/docs/${encodeURIComponent(docId)}`);
        sectionsCache.set(docId, r.sections || []);
      } catch (e) {
        sectionsCache.set(docId, []);
        toast('Không tải được mục lục: ' + e.message, 'error');
      }
    }
    if (!stopped) render();
  }

  function bindDocCards() {
    el.querySelectorAll('.doc-card').forEach((card) => {
      const docId = card.dataset.doc;
      const doc = docs.find((x) => x.id === docId);
      if (!doc) return;
      card.querySelector('[data-doc-act="outline"]')?.addEventListener('click', () => toggleOutline(docId));
      card.querySelector('[data-doc-act="quiz"]')?.addEventListener('click', () => navigate('/quiz', { doc: docId }));
      card.querySelector('[data-doc-act="suggest"]')?.addEventListener('click', () => navigate('/cards', { suggest: docId }));
      card.querySelector('[data-doc-act="detail"]')?.addEventListener('click', () =>
        openDocDetail(docId, { onChange: () => reload() })
      );
      card.querySelector('[data-doc-act="reprocess"]')?.addEventListener('click', async () => {
        try {
          await api(`/docs/${encodeURIComponent(docId)}/reprocess`, { method: 'POST' });
          toast('Đã bắt đầu xử lý lại.', 'info');
          watchDocModal(docId, { onDone: () => reload() });
          await reload();
        } catch (e) {
          toast(e.message, 'error');
        }
      });
      card.querySelector('[data-doc-act="delete"]')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Xoá tài liệu',
          message: `Xoá vĩnh viễn "${doc.title}" cùng toàn bộ ghi chú, thẻ ghi nhớ, lịch sử ôn tập và tiến độ đọc?\n\nHành động không thể hoàn tác.`,
          okLabel: 'Xoá vĩnh viễn',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/docs/${encodeURIComponent(docId)}`, { method: 'DELETE' });
          expanded.delete(docId);
          sectionsCache.delete(docId);
          toast('Đã xoá tài liệu.', 'success');
          syncShell(20);
          await reload();
        } catch (e) {
          toast(e.message, 'error');
        }
      });
    });
  }

  // Drag & drop files onto the view
  const onDragOver = (e) => {
    if (e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };
  const onDrop = (e) => {
    if (!e.dataTransfer?.files?.length) return;
    if (document.querySelector('.modal-backdrop')) return;
    e.preventDefault();
    openUploadModal({ initialFile: e.dataTransfer.files[0], onDone: () => reload() });
  };
  el.addEventListener('dragover', onDragOver);
  el.addEventListener('drop', onDrop);

  await reload();

  const offDocsChanged = on('docs-changed', () => {
    if (stopped) return;
    setTimeout(() => {
      if (!stopped) reload();
    }, 60);
  });

  return () => {
    stopped = true;
    offDocsChanged();
    if (pollTimer) clearTimeout(pollTimer);
    el.removeEventListener('dragover', onDragOver);
    el.removeEventListener('drop', onDrop);
  };
}
