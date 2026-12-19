// Flashcards management (#/cards) + AI-free suggestion from document concepts.
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  fmtDate,
  fmtDateTime,
  debounce,
  toast,
  openModal,
  confirmDialog,
  setBtnLoading,
  emptyState,
  errorState,
  maturityLabel,
  statusInfo,
} from './ui.js';
import { state, syncShell, navigate, on } from './store.js';

function pad2(n) {
  return String(n).padStart(2, '0');
}
function localNowIso() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function maturityBadge(m) {
  const cls = { new: 'badge-muted', learning: 'badge-amber', young: 'badge-info', mature: 'badge-success' }[m] || 'badge-muted';
  return `<span class="badge ${cls}">${esc(maturityLabel(m))}</span>`;
}

function dueInfo(c, nowIso) {
  if (c.suspended) return { text: 'Đang tạm ẩn', cls: 'badge-muted' };
  if (!c.first_reviewed_at) return { text: 'Mới · chưa ôn', cls: 'badge-accent' };
  if (c.due_at && c.due_at <= nowIso) return { text: 'Đến hạn ôn', cls: 'badge-amber' };
  return { text: c.due_at ? `Ôn từ ${fmtDateTime(c.due_at).replace(/\s\d{4}$/, '')}` : 'Chưa hẹn lịch', cls: 'badge-muted' };
}

function sourceLabel(s) {
  return s === 'ai' ? 'AI tạo' : s === 'auto' ? 'Tự động' : 'Tự tạo';
}

// ---------------------------------------------------------------------------
// Add / edit card modal
// ---------------------------------------------------------------------------
function openCardEditor({ card = null, defaultDocId = '', onSaved = null } = {}) {
  const isEdit = !!card;
  const docs = (state.docs || []).filter((d) => d.status === 'ready');
  const m = openModal({
    title: isEdit ? 'Sửa thẻ ghi nhớ' : 'Thêm thẻ ghi nhớ',
    wide: false,
    html: `
      <div class="field">
        <label for="ceFront">Mặt trước — câu hỏi / khái niệm</label>
        <textarea class="input" id="ceFront" rows="3" maxlength="4000" placeholder="Ví dụ: “Tailoring” trong quản lý dự án là gì?" autofocus>${esc(isEdit ? card.front : '')}</textarea>
      </div>
      <div class="field">
        <label for="ceBack">Mặt sau — câu trả lời / định nghĩa</label>
        <textarea class="input" id="ceBack" rows="5" maxlength="8000" placeholder="Nội dung cần ghi nhớ…">${esc(isEdit ? card.back : '')}</textarea>
      </div>
      ${!isEdit ? `<div class="field mb-0">
        <label for="ceDoc">Gắn với tài liệu (tuỳ chọn)</label>
        <select class="input" id="ceDoc">
          <option value="">— Không gắn tài liệu —</option>
          ${docs.map((d) => `<option value="${esc(d.id)}" ${d.id === defaultDocId ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
        </select>
        <div class="hint">Gắn tài liệu giúp thống kê và lọc thẻ theo tài liệu; không bắt buộc.</div>
      </div>` : ''}
      <div id="ceErr" class="test-result bad" style="display:none;margin-top:10px"></div>`,
    footer: `<button class="btn btn-ghost" data-modal-close>Huỷ</button>
             <button class="btn btn-primary" id="ceSave">${icon('check', 15)} ${isEdit ? 'Lưu thay đổi' : 'Tạo thẻ'}</button>`,
  });
  const body = m.bodyEl;
  const errEl = body.querySelector('#ceErr');
  const frontEl = body.querySelector('#ceFront');
  const backEl = body.querySelector('#ceBack');
  async function save() {
    const front = frontEl.value.trim();
    const back = backEl.value.trim();
    errEl.style.display = 'none';
    if (!front || !back) {
      errEl.textContent = 'Vui lòng nhập đầy đủ mặt trước và mặt sau của thẻ.';
      errEl.style.display = '';
      (front ? backEl : frontEl).focus();
      return;
    }
    const btn = m.footEl.querySelector('#ceSave');
    setBtnLoading(btn, true, 'Đang lưu…');
    try {
      if (isEdit) {
        await api(`/cards/${encodeURIComponent(card.id)}`, { method: 'PUT', body: { front, back } });
        toast('Đã lưu thẻ.', 'success');
      } else {
        const docId = body.querySelector('#ceDoc')?.value || null;
        await api('/cards', { method: 'POST', body: { front, back, docId } });
        toast('Đã tạo thẻ mới.', 'success');
      }
      m.close();
      syncShell(20);
      if (typeof onSaved === 'function') onSaved();
    } catch (e) {
      setBtnLoading(btn, false);
      errEl.textContent = e.message || 'Không lưu được thẻ.';
      errEl.style.display = '';
    }
  }
  m.footEl.querySelector('#ceSave').addEventListener('click', save);
  frontEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    }
  });
}

// ---------------------------------------------------------------------------
// Suggest cards modal
// ---------------------------------------------------------------------------
export function openSuggestModal({ docId = '', sectionId = null, onAdded = null } = {}) {
  const readyDocs = (state.docs || []).filter((d) => d.status === 'ready');
  if (!readyDocs.length) {
    toast('Chưa có tài liệu nào sẵn sàng để gợi ý thẻ.', 'warn');
    return;
  }
  let sections = [];
  let suggestions = [];
  const m = openModal({
    title: 'Gợi ý thẻ ghi nhớ từ tài liệu',
    wide: true,
    html: `
      <div class="filter-bar" style="margin-bottom:10px">
        <select class="input" id="sgDoc" aria-label="Chọn tài liệu"></select>
        <select class="input" id="sgSec" aria-label="Chọn phạm vi mục" style="max-width:260px"></select>
        <span class="spacer" style="flex:1"></span>
        <button class="btn btn-outline btn-sm" id="sgFind">${icon('refresh', 15)} Tìm thẻ gợi ý</button>
      </div>
      <div class="hint" style="margin-bottom:10px">Thẻ được trích tự động từ các khái niệm & định nghĩa trong tài liệu (không cần AI). Bạn có thể bỏ chọn những thẻ không cần rồi thêm một lần.</div>
      <div id="sgSummary" class="small" style="margin-bottom:8px"></div>
      <div id="sgList"></div>`,
    footer: `<span class="muted small" id="sgFootInfo">Chọn tài liệu rồi bấm “Tìm thẻ gợi ý”.</span><span class="spacer" style="flex:1"></span>
             <button class="btn btn-ghost" data-modal-close>Đóng</button>
             <button class="btn btn-primary" id="sgAdd" disabled>${icon('plus', 15)} Thêm thẻ đã chọn</button>`,
  });
  const $ = (s) => m.root.querySelector(s);
  const docSel = $('#sgDoc');
  const secSel = $('#sgSec');
  const listEl = $('#sgList');
  const sumEl = $('#sgSummary');
  const addBtn = $('#sgAdd');
  const footInfo = $('#sgFootInfo');

  docSel.innerHTML = readyDocs.map((d) => `<option value="${esc(d.id)}">${esc(d.title)}</option>`).join('');
  if (readyDocs.some((d) => d.id === docId)) docSel.value = docId;

  async function loadSections() {
    const id = docSel.value;
    sections = [];
    secSel.innerHTML = `<option value="">Toàn bộ tài liệu</option>`;
    listEl.innerHTML = '';
    suggestions = [];
    updateSelected();
    if (!id) return;
    try {
      const r = await api(`/docs/${encodeURIComponent(id)}`);
      sections = (r.sections || []).filter((s) => !s.isAux || s.level === 1);
      secSel.innerHTML =
        `<option value="">Toàn bộ tài liệu</option>` +
        sections
          .filter((s) => s.level <= 3)
          .map((s) => {
            const indent = '\u00A0\u00A0'.repeat(Math.max(0, (s.level || 1) - 1));
            return `<option value="${s.id}">${indent}${s.number ? s.number + ' ' : ''}${esc(s.title)} (tr. ${s.pageStart})</option>`;
          })
          .join('');
      if (sectionId && sections.some((s) => s.id === Number(sectionId))) secSel.value = String(sectionId);
    } catch (e) {
      toast('Không tải được mục lục: ' + e.message, 'error');
    }
  }

  function selectedCount() {
    return suggestions.filter((s) => s._checked && !s.exists).length;
  }

  function updateSelected() {
    const n = selectedCount();
    addBtn.disabled = n === 0;
    addBtn.innerHTML = `${icon('plus', 15)} Thêm ${n} thẻ đã chọn`;
    if (suggestions.length) {
      const exist = suggestions.filter((s) => s.exists).length;
      footInfo.textContent = `Đã chọn ${n}/${suggestions.length - exist} thẻ mới`;
    }
  }

  function paintList() {
    if (!suggestions.length) {
      listEl.innerHTML = `<div class="empty" style="padding:26px"><div class="empty-ic">${icon('cards', 24)}</div><div class="empty-title" style="font-size:15px">Chưa có thẻ gợi ý</div><div class="empty-text">Bấm “Tìm thẻ gợi ý” để trích các khái niệm có định nghĩa rõ ràng trong phạm vi đã chọn.</div></div>`;
      return;
    }
    const fresh = suggestions.filter((s) => !s.exists);
    const allChecked = fresh.length > 0 && fresh.every((s) => s._checked);
    listEl.innerHTML = `
      <label class="check" style="margin:2px 4px 8px"><input type="checkbox" id="sgAll" ${allChecked ? 'checked' : ''} ${fresh.length ? '' : 'disabled'}> <b>Chọn tất cả thẻ mới (${fresh.length})</b></label>
      <div class="suggest-list" id="sgScroll">
        ${suggestions
          .map(
            (s, i) => `<label class="suggest-item" style="${s.exists ? 'opacity:.6' : ''}">
              <input type="checkbox" data-i="${i}" ${s.exists ? 'disabled' : ''} ${s._checked && !s.exists ? 'checked' : ''}>
              <span class="list-main">
                <span class="suggest-front" style="display:block">${esc(s.front)} ${s.exists ? '<span class="badge badge-muted" style="margin-left:4px">Đã có thẻ</span>' : ''}</span>
                <span class="suggest-back" style="display:block">${esc(s.back)}</span>
                <span class="hint" style="display:block;margin-top:4px">${s.sectionTitle ? esc(s.sectionTitle) + ' · ' : ''}trang ${s.page}</span>
              </span>
            </label>`
          )
          .join('')}
      </div>`;
    const all = listEl.querySelector('#sgAll');
    all?.addEventListener('change', () => {
      for (const s of suggestions) if (!s.exists) s._checked = all.checked;
      listEl.querySelectorAll('input[data-i]').forEach((cb) => {
        if (!cb.disabled) cb.checked = all.checked;
      });
      updateSelected();
    });
    listEl.querySelectorAll('input[data-i]').forEach((cb) =>
      cb.addEventListener('change', () => {
        const s = suggestions[Number(cb.dataset.i)];
        if (s) s._checked = cb.checked;
        const fresh = suggestions.filter((x) => !x.exists);
        const allCb = listEl.querySelector('#sgAll');
        if (allCb) allCb.checked = fresh.length > 0 && fresh.every((x) => x._checked);
        updateSelected();
      })
    );
  }

  async function find() {
    const id = docSel.value;
    if (!id) return;
    const btn = $('#sgFind');
    setBtnLoading(btn, true, 'Đang tìm…');
    listEl.innerHTML = `<div class="loading-block"><span class="spinner"></span><span>Đang trích khái niệm từ tài liệu…</span></div>`;
    sumEl.textContent = '';
    try {
      const body = { docId: id, limit: 80 };
      if (secSel.value) body.sectionId = Number(secSel.value);
      const r = await api('/cards/suggest', { method: 'POST', body });
      suggestions = (r.suggestions || []).map((s) => ({ ...s, _checked: !s.exists }));
      const fresh = suggestions.filter((s) => !s.exists).length;
      sumEl.innerHTML = `${icon('lightbulb', 14)} Tìm thấy <b>${fmtNum(r.total || suggestions.length)}</b> khái niệm · <b>${fmtNum(fresh)}</b> thẻ mới có thể thêm · <b>${fmtNum(r.existingCount || 0)}</b> đã có trong bộ thẻ${r.total > r.returned ? ` · hiển thị ${r.returned} đầu tiên` : ''}.`;
      paintList();
      updateSelected();
    } catch (e) {
      listEl.innerHTML = '';
      sumEl.textContent = '';
      toast(e.message || 'Không tìm được thẻ gợi ý.', 'error');
    } finally {
      setBtnLoading(btn, false);
    }
  }

  docSel.addEventListener('change', async () => {
    await loadSections();
  });
  secSel.addEventListener('change', find);
  $('#sgFind').addEventListener('click', find);

  addBtn.addEventListener('click', async () => {
    const chosen = suggestions.filter((s) => s._checked && !s.exists);
    if (!chosen.length) return;
    const docIdNow = docSel.value;
    setBtnLoading(addBtn, true, 'Đang thêm thẻ…');
    try {
      const r = await api('/cards/bulk', {
        method: 'POST',
        body: {
          cards: chosen.map((s) => ({
            docId: docIdNow,
            sectionId: s.sectionId != null ? s.sectionId : null,
            page: s.page,
            front: s.front,
            back: s.back,
            source: 'auto',
          })),
        },
      });
      toast(`Đã thêm ${fmtNum(r.added)} thẻ${r.skipped ? ` (bỏ qua ${fmtNum(r.skipped)} thẻ trùng)` : ''}.`, 'success');
      syncShell(30);
      if (typeof onAdded === 'function') onAdded();
      await find();
    } catch (e) {
      toast(e.message || 'Không thêm được thẻ.', 'error');
      setBtnLoading(addBtn, false);
      updateSelected();
    }
  });

  (async () => {
    await loadSections();
    if (docSel.value) find();
  })();
  return m;
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
export async function mount(el, ctx) {
  const filter = {
    q: '',
    docId: ctx.query.get('doc') || '',
    status: '',
    limit: 40,
    offset: 0,
  };
  let cards = [];
  let total = 0;
  let loading = false;
  let stopped = false;
  let reqSeq = 0;

  function filtersHtml() {
    return `
      <div class="filter-bar">
        <div class="input-wrap grow" style="max-width:360px;min-width:190px;flex:1">
          ${icon('search', 15)}
          <input class="input" id="cfSearch" type="search" placeholder="Tìm trong mặt trước / mặt sau…" value="${esc(filter.q)}" style="padding-left:34px" autocomplete="off">
        </div>
        <select class="input" id="cfDoc" aria-label="Lọc theo tài liệu">
          <option value="">Tất cả tài liệu</option>
          ${(state.docs || []).map((d) => `<option value="${esc(d.id)}" ${d.id === filter.docId ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
        </select>
        <div class="chips" id="cfStatus">
          ${[
            ['', 'Tất cả'],
            ['due', 'Đến hạn'],
            ['new', 'Thẻ mới'],
            ['suspended', 'Tạm ẩn'],
          ]
            .map(([v, lab]) => `<button type="button" class="chip ${filter.status === v ? 'active' : ''}" data-status="${v}">${esc(lab)}</button>`)
            .join('')}
        </div>
      </div>`;
  }

  function cardsHtml() {
    if (!cards.length) {
      if (loading) return '';
      const filtered = filter.q || filter.docId || filter.status;
      return `<div class="card">${emptyState({
        iconName: 'cards',
        title: filtered ? 'Không có thẻ nào khớp bộ lọc' : 'Chưa có thẻ ghi nhớ nào',
        text: filtered
          ? 'Thử xoá bộ lọc hoặc từ khoá tìm kiếm khác.'
          : 'Tạo thẻ thủ công hoặc để Study Studio tự gợi ý thẻ từ các định nghĩa, khái niệm trong tài liệu của bạn. Học bằng thẻ ghi nhớ với lặp lại ngắt quãng giúp nhớ lâu hơn.',
        actionHtml: filtered
          ? `<button class="btn btn-outline" data-act="clear-filter">Xoá bộ lọc</button>`
          : `<button class="btn btn-primary" data-act="add">${icon('plus', 16)} Thêm thẻ đầu tiên</button><button class="btn btn-outline" data-act="suggest">${icon('lightbulb', 16)} Gợi ý thẻ từ tài liệu</button>`,
      })}</div>`;
    }
    const nowIso = localNowIso();
    return `<div class="grid grid-2" id="cardsGrid">${cards
      .map((c) => {
        const due = dueInfo(c, nowIso);
        const link = c.doc_id
          ? `<a href="#/read/${encodeURIComponent(c.doc_id)}/${c.page || 1}" title="Mở trang ${c.page || ''} trong tài liệu">${esc(c.docTitle || c.doc_id)}${c.page ? ` · tr. ${c.page}` : ''}</a>`
          : '<span class="muted">Không gắn tài liệu</span>';
        return `<article class="card-item ${c.suspended ? 'suspended' : ''}" data-card="${esc(c.id)}">
          <div class="card-item-top">
            ${maturityBadge(c.maturity)}
            <span class="badge ${due.cls}">${esc(due.text)}</span>
            <span class="badge badge-muted">${esc(sourceLabel(c.source))}</span>
            ${c.first_reviewed_at ? `<span class="muted">Khoảng cách: ${esc(c.interval_label || '—')} · ${fmtNum(c.reps || 0)} lượt ôn</span>` : ''}
          </div>
          <div class="card-front">${esc(c.front)}</div>
          <div class="card-back clamp-3">${esc(c.back)}</div>
          <div class="card-item-top" style="margin-top:2px">
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${link}${c.sectionTitle ? ` · ${esc(c.sectionTitle)}` : ''}</span>
          </div>
          <div class="card-item-actions">
            <button class="btn btn-ghost btn-sm" data-cact="edit" title="Sửa nội dung thẻ">${icon('edit', 14)} Sửa</button>
            <button class="btn btn-ghost btn-sm" data-cact="suspend" title="${c.suspended ? 'Đưa thẻ trở lại hàng đợi ôn tập' : 'Tạm ẩn thẻ khỏi hàng đợi'}">${icon(c.suspended ? 'eye' : 'eyeOff', 14)} ${c.suspended ? 'Hiện lại' : 'Tạm ẩn'}</button>
            <button class="btn btn-ghost btn-sm" data-cact="reset" title="Xoá lịch sử ôn tập, đưa thẻ về trạng thái mới">${icon('refresh', 14)} Đặt lại</button>
            <span class="spacer"></span>
            <button class="icon-btn sm" data-cact="delete" title="Xoá thẻ" aria-label="Xoá thẻ">${icon('trash', 15)}</button>
          </div>
        </article>`;
      })
      .join('')}</div>
      ${cards.length < total ? `<div style="text-align:center;margin-top:16px"><button class="btn btn-outline" id="cfMore">${loading ? '<span class="spinner spinner-sm"></span> Đang tải…' : `Tải thêm (${cards.length}/${total})`}</button></div>` : `<div class="hint" style="text-align:center;margin-top:14px">Hiển thị ${cards.length}/${total} thẻ.</div>`}`;
  }

  function paint() {
    const host = el.querySelector('#cardsHost');
    if (!host) return;
    host.innerHTML = loading && !cards.length ? `<div class="loading-block"><span class="spinner"></span><span>Đang tải thẻ…</span></div>` : cardsHtml();
    // bind card actions
    host.querySelectorAll('.card-item').forEach((cardEl) => {
      const id = cardEl.dataset.card;
      const card = cards.find((c) => c.id === id);
      if (!card) return;
      cardEl.querySelector('[data-cact="edit"]')?.addEventListener('click', () =>
        openCardEditor({ card, onSaved: () => load(true) })
      );
      cardEl.querySelector('[data-cact="suspend"]')?.addEventListener('click', async () => {
        try {
          await api(`/cards/${encodeURIComponent(id)}`, { method: 'PUT', body: { suspended: !card.suspended } });
          toast(card.suspended ? 'Đã đưa thẻ trở lại hàng đợi.' : 'Đã tạm ẩn thẻ.', 'success');
          syncShell(20);
          load(true);
        } catch (e) {
          toast(e.message, 'error');
        }
      });
      cardEl.querySelector('[data-cact="reset"]')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Đặt lại tiến độ thẻ',
          message: 'Xoá lịch sử ôn tập của thẻ này và đưa về trạng thái “Mới”?\n\n(Số liệu thống kê tổng vẫn được giữ.)',
          okLabel: 'Đặt lại',
        });
        if (!ok) return;
        try {
          await api(`/cards/${encodeURIComponent(id)}`, { method: 'PUT', body: { reset: true } });
          toast('Đã đặt lại thẻ về trạng thái mới.', 'success');
          syncShell(20);
          load(true);
        } catch (e) {
          toast(e.message, 'error');
        }
      });
      cardEl.querySelector('[data-cact="delete"]')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Xoá thẻ ghi nhớ',
          message: `Xoá thẻ này?\n\n“${String(card.front).slice(0, 120)}”`,
          okLabel: 'Xoá thẻ',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/cards/${encodeURIComponent(id)}`, { method: 'DELETE' });
          toast('Đã xoá thẻ.', 'success');
          syncShell(20);
          load(true);
        } catch (e) {
          toast(e.message, 'error');
        }
      });
    });
    host.querySelector('[data-act="clear-filter"]')?.addEventListener('click', () => {
      filter.q = '';
      filter.docId = '';
      filter.status = '';
      filter.offset = 0;
      const s = el.querySelector('#cfSearch');
      if (s) s.value = '';
      const d = el.querySelector('#cfDoc');
      if (d) d.value = '';
      el.querySelectorAll('#cfStatus .chip').forEach((c) => c.classList.toggle('active', c.dataset.status === ''));
      load(true);
    });
    host.querySelector('[data-act="add"]')?.addEventListener('click', () =>
      openCardEditor({ defaultDocId: filter.docId || ((state.docs || []).find((d) => d.status === 'ready') || {}).id || '', onSaved: () => load(true) })
    );
    host.querySelector('[data-act="suggest"]')?.addEventListener('click', () =>
      openSuggestModal({ docId: filter.docId, onAdded: () => load(true) })
    );
    host.querySelector('#cfMore')?.addEventListener('click', () => {
      if (loading) return;
      loadMore();
    });
  }

  function renderShell() {
    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Thẻ ghi nhớ</h1>
          <p class="sub">Ôn tập theo phương pháp lặp lại ngắt quãng (SM-2). <span id="cfSub"></span></p>
        </div>
        <div class="page-actions">
          <a class="btn btn-outline" href="#/review">${icon('review', 16)} Ôn tập ngay</a>
          <button class="btn btn-outline" data-act="suggest-top">${icon('lightbulb', 16)} Gợi ý thẻ từ tài liệu</button>
          <button class="btn btn-primary" data-act="add-top">${icon('plus', 16)} Thêm thẻ</button>
        </div>
      </div>
      ${filtersHtml()}
      <div id="cardsHost"></div>`;
    const search = el.querySelector('#cfSearch');
    const onSearch = debounce(() => {
      filter.q = search.value.trim();
      filter.offset = 0;
      load(true);
    }, 280);
    search.addEventListener('input', onSearch);
    const docSel = el.querySelector('#cfDoc');
    docSel.addEventListener('change', () => {
      filter.docId = docSel.value;
      filter.offset = 0;
      load(true);
    });
    el.querySelector('#cfStatus').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-status]');
      if (!chip) return;
      filter.status = chip.dataset.status;
      filter.offset = 0;
      el.querySelectorAll('#cfStatus .chip').forEach((c) => c.classList.toggle('active', c === chip));
      load(true);
    });
    el.querySelector('[data-act="add-top"]').addEventListener('click', () =>
      openCardEditor({ defaultDocId: filter.docId || ((state.docs || []).find((d) => d.status === 'ready') || {}).id || '', onSaved: () => load(true) })
    );
    el.querySelector('[data-act="suggest-top"]').addEventListener('click', () =>
      openSuggestModal({ docId: filter.docId, onAdded: () => load(true) })
    );
  }

  async function fetchCards(append) {
    const seq = ++reqSeq;
    loading = true;
    if (append) paint();
    const qs = new URLSearchParams();
    qs.set('limit', String(filter.limit));
    qs.set('offset', String(filter.offset));
    if (filter.q) qs.set('q', filter.q);
    if (filter.docId) qs.set('docId', filter.docId);
    if (filter.status) qs.set('status', filter.status);
    try {
      const r = await api('/cards?' + qs.toString());
      if (stopped || seq !== reqSeq) return;
      total = r.total || 0;
      cards = append ? [...cards, ...(r.cards || [])] : r.cards || [];
      loading = false;
      const sub = el.querySelector('#cfSub');
      if (sub) sub.textContent = `${fmtNum(total)} thẻ trong bộ lọc hiện tại.`;
      paint();
    } catch (e) {
      if (stopped || seq !== reqSeq) return;
      loading = false;
      const host = el.querySelector('#cardsHost');
      if (host) {
        host.innerHTML = errorState(e.message);
        host.querySelector('[data-act="retry"]')?.addEventListener('click', () => load(true));
      }
    }
  }

  async function load(reset) {
    if (reset) {
      filter.offset = 0;
      await fetchCards(false);
    } else {
      await fetchCards(false);
    }
  }

  async function loadMore() {
    if (loading || cards.length >= total) return;
    filter.offset = cards.length;
    await fetchCards(true);
  }

  renderShell();
  // If navigated with ?suggest=docId, open suggestion modal once and clean URL.
  const suggestDoc = ctx.query.get('suggest');
  const suggestSection = ctx.query.get('section');
  if (suggestDoc) {
    try {
      history.replaceState(null, '', '#/cards');
    } catch {}
    setTimeout(() => openSuggestModal({ docId: suggestDoc, sectionId: suggestSection, onAdded: () => load(true) }), 60);
  }
  await load(true);

  const off = on('cards-changed', () => load(true));
  return () => {
    stopped = true;
    off();
  };
}
