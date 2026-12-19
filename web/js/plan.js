// Study plan (#/plan) — daily page goal computed from start/target/days-per-week.
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  fmtDateShort,
  fmtDuration,
  todayKey,
  addDaysKey,
  dateDiffKeys,
  toast,
  confirmDialog,
  setBtnLoading,
  emptyState,
  errorState,
  spinnerHtml,
} from './ui.js';
import { state, syncShell, navigate } from './store.js';

function fmtLongKey(key) {
  try {
    const [y, m, d] = String(key || '').split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    const s = dt.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  } catch {
    return key || '';
  }
}

export async function mount(el, ctx) {
  let info = { plan: null, today: null };
  let loading = true;
  let loadErr = null;
  let editing = false;
  let form = null;
  let saving = false;
  let stopped = false;
  let showAllChips = false;

  const readyDocs = () => (state.docs || []).filter((d) => d.status === 'ready');

  async function load(keepEdit = false) {
    loading = true;
    loadErr = null;
    if (!keepEdit) paint();
    try {
      const r = await api('/plan');
      if (stopped) return;
      info = { plan: r.plan || null, today: r.today || null };
      loading = false;
      if (!keepEdit) {
        editing = false;
        form = null;
      }
      showAllChips = false;
      paint();
    } catch (e) {
      if (stopped) return;
      loading = false;
      loadErr = e.message || 'Không tải được kế hoạch.';
      paint();
    }
  }

  function defaultForm(plan = null) {
    const docs = readyDocs();
    const tk = todayKey();
    const docId =
      plan && docs.some((d) => d.id === plan.doc_id)
        ? plan.doc_id
        : docs.some((d) => d.id === state.plan?.plan?.doc_id)
          ? state.plan.plan.doc_id
          : docs[0]?.id || '';
    const startDate = plan?.start_date || tk;
    let targetDate = plan?.target_date || '';
    if (!targetDate) {
      const doc = docs.find((d) => d.id === docId);
      const pages = doc ? doc.pages_content || doc.pages_total || 0 : 0;
      const days = Math.max(7, Math.min(180, Math.ceil(pages / 18) || 30));
      targetDate = addDaysKey(startDate, days);
    }
    return {
      docId,
      startDate,
      targetDate,
      minutesPerDay: plan?.minutes_per_day || 30,
      daysPerWeek: plan?.days_per_week || 5,
    };
  }

  function estimate() {
    if (!form) return null;
    const start = form.startDate;
    const target = form.targetDate;
    const re = /^\d{4}-\d{2}-\d{2}$/;
    const diff = re.test(start) && re.test(target) ? dateDiffKeys(start, target) : NaN;
    const doc = readyDocs().find((d) => d.id === form.docId);
    const pages = doc ? doc.pages_content || doc.pages_total || 0 : 0;
    const okDates = Number.isFinite(diff) && diff >= 0 && diff <= 3650;
    const totalDays = okDates ? diff + 1 : 0;
    const dpw = Math.max(1, Math.min(7, Number(form.daysPerWeek) || 5));
    const studyDays = okDates ? Math.max(1, Math.min(totalDays, Math.round((totalDays * dpw) / 7))) : 0;
    const perDay = studyDays && pages ? Math.ceil(pages / studyDays) : 0;
    const estMinutes = perDay * 2 + Math.round((Number(form.minutesPerDay) || 30) * 0.0);
    return { okDates, diff, totalDays, studyDays, pages, perDay, dpw, estMinutes };
  }

  // -------------------------------------------------------------------------
  // Setup form
  // -------------------------------------------------------------------------
  function formHtml() {
    const docs = readyDocs();
    const est = estimate();
    const doc = docs.find((d) => d.id === form.docId);
    return `<div class="page-head">
        <div>
          <h1>${info.plan ? 'Chỉnh sửa kế hoạch học' : 'Kế hoạch học tập'}</h1>
          <p class="sub">Chọn tài liệu, thời hạn và số ngày học mỗi tuần — Study Studio tự chia số trang cần đọc mỗi ngày học.</p>
        </div>
        ${info.plan ? `<div class="page-actions"><button class="btn btn-ghost" id="pnCancelEdit">${icon('arrowLeft', 16)} Quay lại kế hoạch</button></div>` : ''}
      </div>
      ${docs.length ? `<div class="grid grid-side">
        <div class="card" style="padding:22px 24px">
          <div class="field">
            <label for="pnDoc">Tài liệu cần học</label>
            <select class="input" id="pnDoc">
              ${docs.map((d) => `<option value="${esc(d.id)}" ${d.id === form.docId ? 'selected' : ''}>${esc(d.title)} — ${fmtNum(d.pages_content || d.pages_total || 0)} trang</option>`).join('')}
            </select>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="pnStart">Ngày bắt đầu</label>
              <input class="input" id="pnStart" type="date" value="${esc(form.startDate)}">
            </div>
            <div class="field">
              <label for="pnTarget">Ngày mục tiêu (hoàn thành)</label>
              <input class="input" id="pnTarget" type="date" value="${esc(form.targetDate)}" min="${esc(form.startDate)}">
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="pnMinutes">Thời gian học mỗi ngày (phút)</label>
              <input class="input" id="pnMinutes" type="number" min="5" max="720" step="5" value="${Number(form.minutesPerDay) || 30}">
              <div class="hint">Dùng để nhắc bạn dành đủ thời gian mỗi ngày.</div>
            </div>
            <div class="field">
              <label for="pnDpw">Số ngày học mỗi tuần: <b id="pnDpwVal">${Number(form.daysPerWeek) || 5}</b> ngày</label>
              <input id="pnDpw" type="range" min="1" max="7" step="1" value="${Number(form.daysPerWeek) || 5}" style="width:100%;accent-color:var(--accent);height:34px">
              <div class="hint">Ngày còn lại là ngày nghỉ (có thể đọc bù nếu muốn).</div>
            </div>
          </div>
          <div id="pnFormErr" class="test-result bad" style="display:none"></div>
          <div class="flex" style="margin-top:16px;gap:10px;flex-wrap:wrap">
            <button class="btn btn-primary btn-lg" id="pnSave">${icon('check', 18)} ${info.plan ? 'Lưu thay đổi' : 'Tạo kế hoạch học'}</button>
            <span class="muted small" style="display:inline-flex;align-items:center;gap:6px">${icon('info', 14)} Có thể chỉnh sửa hoặc xoá kế hoạch bất cứ lúc nào.</span>
          </div>
        </div>
        <div class="card plan-hero" style="padding:20px 22px">
          <div>
            <div class="eyebrow" style="margin-bottom:2px">Dự kiến lộ trình</div>
            <div style="font-weight:750;font-size:16px">${esc(doc ? doc.title : '—')}</div>
            <div class="muted small">${doc ? `${fmtNum(est.pages)} trang nội dung` : ''}</div>
          </div>
          ${
            est.okDates
              ? `<div class="plan-stats">
                  <div class="plan-stat"><b>${fmtNum(est.totalDays)}</b><span>ngày theo lịch</span></div>
                  <div class="plan-stat"><b>${fmtNum(est.studyDays)}</b><span>ngày học (${est.dpw} ngày/tuần)</span></div>
                  <div class="plan-stat"><b>${fmtNum(est.perDay)}</b><span>trang mỗi ngày học</span></div>
                  <div class="plan-stat"><b>${fmtNum(Number(form.minutesPerDay) || 0)} phút</b><span>thời gian mỗi ngày</span></div>
                </div>
                <div class="hint">${icon('lightbulb', 14)} Với ${fmtNum(est.studyDays)} ngày học và ${fmtNum(est.pages)} trang, bạn cần đọc khoảng <b>${fmtNum(est.perDay)} trang</b> mỗi ngày học. Kế hoạch sẽ phân bổ đều các ngày học trong tuần.</div>`
              : `<div class="test-result bad">${icon('alert', 15)} Ngày mục tiêu phải sau hoặc bằng ngày bắt đầu (tối đa 10 năm).</div>`
          }
        </div>
      </div>` : `<div class="card">${emptyState({
          iconName: 'plan',
          title: 'Chưa có tài liệu nào sẵn sàng',
          text: 'Cần ít nhất một tài liệu đã xử lý xong để lập kế hoạch học tập.',
          actionHtml: `<a class="btn btn-primary" href="#/library">${icon('bookOpen', 16)} Mở Thư viện</a>`,
        })}</div>`}`;
  }

  function bindForm() {
    const docSel = el.querySelector('#pnDoc');
    if (!docSel) {
      el.querySelector('#pnCancelEdit')?.addEventListener('click', () => {
        editing = false;
        form = null;
        paint();
      });
      return;
    }
    const readForm = () => {
      form.docId = docSel.value;
      form.startDate = el.querySelector('#pnStart').value;
      form.targetDate = el.querySelector('#pnTarget').value;
      const mins = Number(el.querySelector('#pnMinutes').value);
      form.minutesPerDay = Number.isFinite(mins) ? Math.max(5, Math.min(720, Math.round(mins))) : 30;
      form.daysPerWeek = Number(el.querySelector('#pnDpw').value) || 5;
    };
    const repaintPreview = () => {
      readForm();
      const keepFocus = document.activeElement?.id;
      const selStart = document.activeElement?.selectionStart;
      paint();
      if (keepFocus) {
        const f = el.querySelector('#' + keepFocus);
        if (f) {
          f.focus();
          try {
            if (selStart != null && f.setSelectionRange) f.setSelectionRange(selStart, selStart);
          } catch {}
        }
      }
    };
    docSel.addEventListener('change', () => {
      readForm();
      const doc = readyDocs().find((d) => d.id === form.docId);
      const pages = doc ? doc.pages_content || doc.pages_total || 0 : 0;
      const days = Math.max(7, Math.min(180, Math.ceil(pages / 18) || 30));
      form.targetDate = addDaysKey(form.startDate || todayKey(), days);
      repaintPreview();
    });
    el.querySelector('#pnStart').addEventListener('change', () => {
      const oldStart = form.startDate;
      readForm();
      if (form.targetDate && form.targetDate < form.startDate) form.targetDate = addDaysKey(form.startDate, 30);
      else if (oldStart && form.startDate) {
        // shift target by same delta as start change
        const delta = dateDiffKeys(oldStart, form.startDate);
        if (Number.isFinite(delta) && delta !== 0) form.targetDate = addDaysKey(form.targetDate, delta);
      }
      repaintPreview();
    });
    el.querySelector('#pnTarget').addEventListener('change', repaintPreview);
    el.querySelector('#pnMinutes').addEventListener('change', repaintPreview);
    el.querySelector('#pnMinutes').addEventListener('input', () => {
      readForm();
      pulsePreview();
    });
    el.querySelector('#pnDpw').addEventListener('input', () => {
      const val = el.querySelector('#pnDpw').value;
      const lab = el.querySelector('#pnDpwVal');
      if (lab) lab.textContent = val;
      readForm();
      refreshPreview();
    });
    el.querySelector('#pnSave').addEventListener('click', savePlan);
    el.querySelector('#pnCancelEdit')?.addEventListener('click', () => {
      editing = false;
      form = null;
      paint();
    });
  }

  function refreshPreview() {
    const host = el.querySelector('.card.plan-hero');
    if (!host || !form) return;
    const est = estimate();
    const doc = readyDocs().find((d) => d.id === form.docId);
    const eyebrow = host.querySelector('.eyebrow');
    if (!eyebrow) return;
    // rebuild stats portion
    host.innerHTML = `<div>
        <div class="eyebrow" style="margin-bottom:2px">Dự kiến lộ trình</div>
        <div style="font-weight:750;font-size:16px">${esc(doc ? doc.title : '—')}</div>
        <div class="muted small">${doc ? `${fmtNum(est.pages)} trang nội dung` : ''}</div>
      </div>
      ${
        est.okDates
          ? `<div class="plan-stats">
              <div class="plan-stat"><b>${fmtNum(est.totalDays)}</b><span>ngày theo lịch</span></div>
              <div class="plan-stat"><b>${fmtNum(est.studyDays)}</b><span>ngày học (${est.dpw} ngày/tuần)</span></div>
              <div class="plan-stat"><b>${fmtNum(est.perDay)}</b><span>trang mỗi ngày học</span></div>
              <div class="plan-stat"><b>${fmtNum(Number(form.minutesPerDay) || 0)} phút</b><span>thời gian mỗi ngày</span></div>
            </div>
            <div class="hint">${icon('lightbulb', 14)} Với ${fmtNum(est.studyDays)} ngày học và ${fmtNum(est.pages)} trang, bạn cần đọc khoảng <b>${fmtNum(est.perDay)} trang</b> mỗi ngày học. Kế hoạch sẽ phân bổ đều các ngày học trong tuần.</div>`
          : `<div class="test-result bad">${icon('alert', 15)} Ngày mục tiêu phải sau hoặc bằng ngày bắt đầu (tối đa 10 năm).</div>`
      }`;
  }
  function pulsePreview() {}

  async function savePlan() {
    if (saving) return;
    const errEl = el.querySelector('#pnFormErr');
    const showErr = (msg) => {
      if (!errEl) {
        toast(msg, 'warn');
        return;
      }
      errEl.textContent = msg;
      errEl.style.display = '';
      errEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    if (!form.docId) return showErr('Hãy chọn tài liệu.');
    const est = estimate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(form.targetDate)) return showErr('Vui lòng chọn đầy đủ ngày bắt đầu và ngày mục tiêu.');
    if (!est.okDates) return showErr('Ngày mục tiêu phải sau hoặc bằng ngày bắt đầu (tối đa 10 năm).');
    if (errEl) errEl.style.display = 'none';
    saving = true;
    const btn = el.querySelector('#pnSave');
    setBtnLoading(btn, true, 'Đang lưu kế hoạch…');
    try {
      const r = await api('/plan', {
        method: 'PUT',
        body: {
          docId: form.docId,
          startDate: form.startDate,
          targetDate: form.targetDate,
          minutesPerDay: form.minutesPerDay,
          daysPerWeek: form.daysPerWeek,
        },
      });
      saving = false;
      toast(info.plan ? 'Đã cập nhật kế hoạch học.' : 'Đã tạo kế hoạch học tập!', 'success');
      info = { plan: r.plan || null, today: r.today || null };
      editing = false;
      form = null;
      showAllChips = false;
      state.plan = info;
      syncShell(30);
      paint();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      saving = false;
      setBtnLoading(btn, false);
      showErr(e.message || 'Không lưu được kế hoạch.');
    }
  }

  // -------------------------------------------------------------------------
  // Active plan view
  // -------------------------------------------------------------------------
  function pageChipsHtml(docId, today) {
    const pages = today?.todayPages || [];
    if (!pages.length) return '';
    const cap = showAllChips ? pages.length : Math.min(pages.length, 90);
    const shown = pages.slice(0, cap);
    const nextN = today.nextReadPage;
    return `<div class="page-chip-grid">
        ${shown
          .map((p) => {
            const cls = [p.read ? 'read' : '', !p.read && p.n === nextN ? 'today-next' : ''].filter(Boolean).join(' ');
            return `<a class="page-chip ${cls}" href="#/read/${encodeURIComponent(docId)}/${p.n}" title="${p.read ? 'Đã đọc' : 'Chưa đọc'} — trang ${p.n}">${p.read ? icon('check', 12) : ''} ${p.n}</a>`;
          })
          .join('')}
      </div>
      ${pages.length > cap ? `<div style="margin-top:8px"><button class="btn btn-ghost btn-sm" id="pnMoreChips">${icon('chevronDown', 14)} Hiện thêm ${pages.length - cap} trang</button></div>` : ''}`;
  }

  function activeHtml() {
    const p = info.plan;
    const t = info.today;
    if (!p) return '';
    if (!t || p.status === 'nodoc') {
      return `<div class="card">${emptyState({
        iconName: 'alert',
        title: 'Tài liệu của kế hoạch không còn sẵn sàng',
        text: 'Tài liệu đã chọn cho kế hoạch này đã bị xoá hoặc chưa xử lý xong. Hãy tạo kế hoạch mới với tài liệu khác.',
        actionHtml: `<button class="btn btn-primary" id="pnRecreate">${icon('edit', 16)} Tạo kế hoạch mới</button>`,
      })}</div>`;
    }
    const docId = p.doc_id;
    const statusBadge =
      p.status === 'upcoming'
        ? `<span class="badge badge-info">${icon('clock', 12)} Sắp bắt đầu — còn ${p.daysToStart} ngày</span>`
        : p.status === 'ended'
          ? `<span class="badge badge-muted">${icon('checkCircle', 12)} Đã hết thời hạn</span>`
          : `<span class="badge badge-accent">${icon('flame', 12)} Đang diễn ra — ngày ${Math.max(1, p.dayIndex + 1)}/${p.totalDays}</span>`;
    const pct = t.totalPages ? Math.round((t.readPages / t.totalPages) * 100) : 0;

    // Today card
    let todayHtml = '';
    if (p.status === 'upcoming') {
      todayHtml = `<div class="card" style="padding:20px 22px">
        <div class="panel-title">${icon('clock', 17)} Kế hoạch sắp bắt đầu</div>
        <p class="muted" style="margin:0 0 10px;font-size:14px;line-height:1.6">Kế hoạch bắt đầu từ <b>${esc(fmtLongKey(p.startDate))}</b> (còn ${p.daysToStart} ngày). Bạn có thể đọc trước bất cứ lúc nào — tiến độ sẽ được tính khi đến ngày.</p>
        <a class="btn btn-outline btn-sm" href="#/read/${encodeURIComponent(docId)}/${t.nextReadPage || 1}">${icon('bookOpen', 15)} Đọc trước</a>
      </div>`;
    } else if (p.status === 'ended') {
      todayHtml = `<div class="card" style="padding:20px 22px">
        <div class="panel-title">${icon('clock', 17)} Thời hạn kế hoạch đã kết thúc</div>
        <p class="muted" style="margin:0 0 12px;font-size:14px;line-height:1.6">Bạn đã đọc <b>${fmtNum(t.readPages)}/${fmtNum(t.totalPages)}</b> trang (${pct}%).${pct >= 100 ? ' Chúc mừng — bạn đã hoàn thành toàn bộ tài liệu!' : ` Còn ${fmtNum(p.remainingPages)} trang chưa đọc. Hãy tạo kế hoạch mới hoặc tiếp tục đọc tự do.`}</p>
        <div class="empty-actions" style="justify-content:flex-start">
          ${pct < 100 ? `<a class="btn btn-primary btn-sm" href="#/read/${encodeURIComponent(docId)}/${t.nextReadPage || 1}">${icon('bookOpen', 15)} Đọc tiếp trang ${t.nextReadPage || 1}</a>` : ''}
          <button class="btn btn-outline btn-sm" id="pnEdit">${icon('edit', 15)} Gia hạn / chỉnh sửa</button>
          <button class="btn btn-outline btn-sm" id="pnReviewNow">${icon('review', 15)} Ôn thẻ ghi nhớ</button>
        </div>
      </div>`;
    } else if (!t.isStudyDayToday) {
      todayHtml = `<div class="card" style="padding:20px 22px">
        <div class="panel-title">${icon('clock', 17)} Hôm nay là ngày nghỉ theo kế hoạch</div>
        <p class="muted" style="margin:0 0 12px;font-size:14px;line-height:1.6">Bạn không có chỉ tiêu trang hôm nay. Bạn đã đọc <b>${fmtNum(t.readPages)}/${fmtNum(t.totalPages)}</b> trang.${t.pagesBehind > 0 ? ` Đang chậm ${fmtNum(t.pagesBehind)} trang so với kế hoạch — có thể đọc bù hôm nay.` : t.pagesAhead > 0 ? ` Đang vượt tiến độ ${fmtNum(t.pagesAhead)} trang. Tuyệt vời!` : ''}</p>
        <div class="empty-actions" style="justify-content:flex-start">
          <a class="btn btn-primary btn-sm" href="#/read/${encodeURIComponent(docId)}/${t.nextReadPage || 1}">${icon('bookOpen', 15)} Đọc trước trang ${t.nextReadPage || 1}</a>
          <button class="btn btn-outline btn-sm" id="pnEdit">${icon('edit', 15)} Chỉnh sửa kế hoạch</button>
        </div>
      </div>`;
    } else {
      const goal = t.goalTodayCount;
      const done = t.readTodayCount;
      const rem = Math.max(0, goal - done);
      const tPct = goal ? Math.min(100, Math.round((done / goal) * 100)) : 100;
      todayHtml = `<div class="card" style="padding:20px 22px">
        <div class="flex" style="justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px">
          <div class="panel-title" style="margin:0">${icon('target', 17)} Mục tiêu hôm nay ${t.goalDone ? '<span class="badge badge-success">Hoàn thành</span>' : rem ? `<span class="badge badge-amber">Còn ${fmtNum(rem)} trang</span>` : ''}</div>
          <span class="muted small">${fmtDateShort(t.day)} · ${fmtNum(t.pagesPerStudyDay)} trang/ngày học</span>
        </div>
        <div class="flex" style="gap:10px;margin-bottom:6px">
          <div class="progress" style="flex:1"><span style="width:${tPct}%"></span></div>
          <b style="white-space:nowrap">${fmtNum(done)}/${fmtNum(goal)} trang</b>
        </div>
        ${
          t.goalTodayCount > 0
            ? `<div class="small" style="color:var(--text-2);margin-bottom:10px">Những trang cần đọc hôm nay (bấm để mở):</div>
               ${pageChipsHtml(docId, t)}`
            : `<div class="muted small">Hôm nay không có trang mới cần đọc theo kế hoạch.</div>`
        }
        <div class="flex" style="margin-top:14px;gap:8px;flex-wrap:wrap">
          ${t.nextReadPage ? `<a class="btn btn-primary btn-sm" href="#/read/${encodeURIComponent(docId)}/${t.nextReadPage}">${icon('bookOpen', 15)} ${t.goalDone ? 'Đọc thêm' : done > 0 ? 'Đọc tiếp' : 'Bắt đầu đọc'} trang ${t.nextReadPage}</a>` : `<span class="badge badge-success">${icon('checkCircle', 13)} Đã đọc hết tài liệu!</span>`}
          <button class="btn btn-outline btn-sm" id="pnEdit">${icon('edit', 15)} Chỉnh sửa kế hoạch</button>
          ${t.pagesBehind > 0 ? `<span class="badge badge-danger" style="margin-left:auto">${icon('alert', 12)} Chậm ${fmtNum(t.pagesBehind)} trang</span>` : t.pagesAhead > 0 ? `<span class="badge badge-success" style="margin-left:auto">${icon('checkCircle', 12)} Vượt ${fmtNum(t.pagesAhead)} trang</span>` : `<span class="badge badge-success" style="margin-left:auto">${icon('checkCircle', 12)} Đúng tiến độ</span>`}
        </div>
      </div>`;
    }

    return `<div class="page-head">
        <div>
          <h1>Kế hoạch học tập</h1>
          <p class="sub">Lộ trình đọc ${esc(p.docTitle || 'tài liệu')} theo ngày — cập nhật tự động khi bạn đánh dấu trang đã đọc.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-outline" id="pnEditTop">${icon('edit', 16)} Chỉnh sửa</button>
          <button class="btn btn-danger-soft" id="pnDelete">${icon('trash', 16)} Xoá kế hoạch</button>
        </div>
      </div>
      <div class="grid grid-side">
        <div>
          ${todayHtml}
          <div class="card" style="margin-top:16px;padding:20px 22px">
            <div class="panel-title">${icon('bookOpen', 17)} Tổng tiến độ tài liệu</div>
            <div class="flex" style="gap:10px;margin-bottom:6px">
              <div class="progress" style="flex:1"><span style="width:${pct}%"></span></div>
              <b>${pct}%</b>
            </div>
            <div class="small muted" style="margin-bottom:14px">${fmtNum(t.readPages)}/${fmtNum(t.totalPages)} trang đã đọc · kế hoạch dự kiến ${fmtNum(t.plannedThroughToday)} trang tính đến hôm nay</div>
            <div class="plan-stats">
              <div class="plan-stat"><b>${fmtNum(t.totalPages)}</b><span>tổng số trang nội dung</span></div>
              <div class="plan-stat"><b>${fmtNum(p.remainingPages)}</b><span>trang còn lại</span></div>
              <div class="plan-stat"><b>${fmtNum(p.pagesPerStudyDay)}</b><span>trang / ngày học</span></div>
              <div class="plan-stat"><b>${fmtNum(p.daysLeft)}</b><span>ngày còn lại đến hạn</span></div>
            </div>
            <div class="flex" style="margin-top:14px;gap:8px;flex-wrap:wrap">
              <a class="btn btn-outline btn-sm" href="#/library">${icon('bookOpen', 15)} Thư viện</a>
              <a class="btn btn-outline btn-sm" href="#/review?doc=${encodeURIComponent(docId)}">${icon('review', 15)} Ôn thẻ tài liệu này</a>
              <a class="btn btn-outline btn-sm" href="#/quiz?doc=${encodeURIComponent(docId)}">${icon('quiz', 15)} Quiz tài liệu này</a>
            </div>
          </div>
        </div>
        <div class="card plan-hero" style="padding:20px 22px">
          <div>
            <div class="eyebrow" style="margin-bottom:2px">Thông tin kế hoạch</div>
            <div style="font-weight:750;font-size:16px">${esc(p.docTitle || '')}</div>
            <div class="muted small" style="margin-top:4px">${statusBadge}</div>
          </div>
          <div class="plan-stats">
            <div class="plan-stat"><b>${esc(fmtDateShort(p.startDate))}</b><span>ngày bắt đầu</span></div>
            <div class="plan-stat"><b>${esc(fmtDateShort(p.targetDate))}</b><span>ngày mục tiêu</span></div>
            <div class="plan-stat"><b>${fmtNum(p.totalDays)}</b><span>ngày theo lịch</span></div>
            <div class="plan-stat"><b>${fmtNum(p.studyDaysTotal)}</b><span>ngày học dự kiến</span></div>
            <div class="plan-stat"><b>${fmtNum(p.daysPerWeek)} ngày/tuần</b><span>lịch học hằng tuần</span></div>
            <div class="plan-stat"><b>${fmtNum(p.minutesPerDay)} phút</b><span>mỗi ngày học</span></div>
          </div>
          <div class="hint">${icon('info', 14)} Kế hoạch chia đều ${fmtNum(p.studyDaysTotal)} ngày học trong ${fmtNum(p.totalDays)} ngày; mỗi ngày học cần đọc ${fmtNum(p.pagesPerStudyDay)} trang. Hôm nay là <b>${esc(fmtLongKey(t.day))}</b>${p.status === 'active' ? (t.isStudyDayToday ? ' — ngày học.' : ' — ngày nghỉ.') : '.'}</div>
        </div>
      </div>`;
  }

  function bindActive() {
    const p = info.plan;
    const t = info.today;
    el.querySelectorAll('#pnEdit, #pnEditTop').forEach((b) =>
      b.addEventListener('click', () => {
        editing = true;
        form = defaultForm(p);
        paint();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      })
    );
    el.querySelector('#pnRecreate')?.addEventListener('click', () => {
      editing = true;
      form = defaultForm(null);
      paint();
    });
    el.querySelector('#pnReviewNow')?.addEventListener('click', () => navigate('/review', { doc: p.doc_id }));
    el.querySelector('#pnMoreChips')?.addEventListener('click', () => {
      showAllChips = true;
      paint();
    });
    el.querySelector('#pnDelete')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xoá kế hoạch học tập',
        message: 'Xoá kế hoạch học hiện tại?\n\nTiến độ đọc, thẻ ghi nhớ và ghi chú của bạn vẫn được giữ nguyên.',
        okLabel: 'Xoá kế hoạch',
        danger: true,
      });
      if (!ok) return;
      try {
        await api('/plan', { method: 'DELETE' });
        toast('Đã xoá kế hoạch học.', 'success');
        info = { plan: null, today: null };
        state.plan = info;
        editing = false;
        form = defaultForm(null);
        syncShell(30);
        paint();
      } catch (e) {
        toast(e.message || 'Không xoá được kế hoạch.', 'error');
      }
    });
  }

  // -------------------------------------------------------------------------
  // Paint
  // -------------------------------------------------------------------------
  function paint() {
    if (stopped) return;
    if (loading) {
      el.innerHTML = `<div class="loading-block"><span class="spinner"></span><span>Đang tải kế hoạch học…</span></div>`;
      return;
    }
    if (loadErr) {
      el.innerHTML = `<div class="card" style="max-width:620px;margin:20px auto">${errorState(loadErr)}</div>`;
      el.querySelector('[data-act="retry"]')?.addEventListener('click', () => load());
      return;
    }
    if (editing || !info.plan) {
      if (!form) form = defaultForm(info.plan);
      el.innerHTML = formHtml();
      bindForm();
      return;
    }
    el.innerHTML = activeHtml();
    bindActive();
  }

  await load();
  return () => {
    stopped = true;
  };
}
