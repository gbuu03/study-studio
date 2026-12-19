// Dashboard (#/) — "Briefing desk": continue reading, weekly ring, stats, study chart,
// today's plan, due-review flashcard peek, weekly goals and recent notes.
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  fmtDuration,
  fmtDateShort,
  longDate,
  keyToDate,
  errorState,
  toast,
} from './ui.js';
import { state, on, refreshShell } from './store.js';
import { openUploadModal, openRegisterModal } from './library.js';

const RATE_LABEL = { 1: 'Lại', 2: 'Khó', 3: 'Tốt', 4: 'Dễ' };
const KIND_ICON = { highlight: 'edit', note: 'notes', bookmark: 'bookmark' };
const KIND_LABEL = { highlight: 'Đánh dấu', note: 'Ghi chú', bookmark: 'Bookmark' };

function compactDur(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return s === 0 ? '0 phút' : `${s} giây`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} phút`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}g ${String(rm).padStart(2, '0')}p` : `${h} giờ`;
}

function weekdayShort(dayKey) {
  const names = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  try {
    return names[keyToDate(dayKey).getDay()] || '';
  } catch {
    return '';
  }
}

function resumeInfo(d) {
  const ready = (d.docs || []).filter((x) => x.status === 'ready');
  const plan = d.planInfo?.plan;
  if (plan && d.planInfo?.today) {
    const t = d.planInfo.today;
    const doc = ready.find((x) => x.id === plan.doc_id);
    const page = t.nextReadPage || null;
    const content = t.totalPages || doc?.pages_content || 0;
    const read = t.readPages || 0;
    const pct = content ? Math.min(100, Math.round((read / content) * 100)) : 0;
    let meta;
    if (plan.status === 'upcoming') meta = `Kế hoạch bắt đầu sau ${plan.daysToStart} ngày · ${fmtDateShort(plan.startDate)}`;
    else if (plan.status === 'ended') meta = `Kế hoạch đã kết thúc · đã đọc ${fmtNum(read)}/${fmtNum(content)} trang`;
    else meta = `Ngày ${Math.max(1, plan.dayIndex + 1)}/${plan.totalDays} · còn ${plan.daysLeft} ngày · ${plan.minutesPerDay} phút/ngày`;
    return {
      has: true,
      title: plan.docTitle || doc?.title || 'Tài liệu',
      eyebrow: page ? 'Tiếp tục đọc' : 'Kế hoạch học tập',
      page,
      content,
      read,
      pct,
      meta,
      cta: page ? `Đọc tiếp trang ${page}` : 'Xem kế hoạch',
      href: page ? `#/read/${encodeURIComponent(plan.doc_id)}/${page}` : '#/plan',
      secondary: 'Xem kế hoạch',
      secondaryHref: '#/plan',
    };
  }
  if (ready.length) {
    const doc = ready.find((x) => (x.pages_read || 0) > 0) || ready[0];
    const page = doc.last_page || doc.first_page || 1;
    const content = doc.pages_content || 0;
    const read = doc.pages_read || 0;
    const pct = content ? Math.min(100, Math.round((read / content) * 100)) : 0;
    return {
      has: true,
      title: doc.title,
      eyebrow: read > 0 ? 'Tiếp tục đọc' : 'Tài liệu của bạn',
      page,
      content,
      read,
      pct,
      meta: `${fmtNum(content)} trang nội dung · ${fmtNum(doc.sections_count || 0)} mục lục · ${fmtNum(doc.concepts_count || 0)} khái niệm`,
      cta: read > 0 ? `Đọc tiếp trang ${page}` : `Bắt đầu đọc trang ${page}`,
      href: `#/read/${encodeURIComponent(doc.id)}/${page}`,
      secondary: 'Tạo kế hoạch học',
      secondaryHref: '#/plan',
    };
  }
  return { has: false };
}

function resumeHtml(d) {
  const r = resumeInfo(d);
  if (!r.has) {
    return `<section class="resume-card d-span-8 no-art" aria-label="Bắt đầu">
      <div class="resume-main">
        <div class="resume-eyebrow">${icon('bookOpen', 14)} Bắt đầu</div>
        <h2>Bắt đầu với tài liệu đầu tiên</h2>
        <div class="resume-meta">Tải lên PDF (kể cả bản scan — tự OCR), DOCX, EPUB, TXT hoặc Markdown. Tài liệu được lưu riêng cho tài khoản của bạn.</div>
        <div class="resume-actions">
          <button type="button" class="btn resume-cta" data-act="upload">${icon('upload', 15)} Tải tài liệu lên</button>
          ${state.features && state.features.localPaths ? `<button type="button" class="btn resume-ghost" data-act="register">${icon('link', 15)} Nhập từ đường dẫn</button>` : ''}
        </div>
      </div>
    </section>`;
  }
  return `<section class="resume-card d-span-8" aria-label="Tiếp tục đọc">
    <div class="resume-main">
      <div class="resume-eyebrow">${icon(r.page ? 'bookOpen' : 'target', 14)} ${esc(r.eyebrow)}</div>
      <h2>${esc(r.title)}</h2>
      <div class="resume-meta">${esc(r.meta)}</div>
      <div class="resume-progress">
        <div class="resume-progress-top"><span>Tiến độ đọc</span><b>${fmtNum(r.read)}/${fmtNum(r.content)} trang · ${r.pct}%</b></div>
        <div class="progress resume-bar"><span style="width:${r.pct}%"></span></div>
      </div>
      <div class="resume-actions">
        <a class="btn resume-cta" href="${r.href}">${icon('play', 15)} ${esc(r.cta)}</a>
        <a class="btn resume-ghost" href="${r.secondaryHref}">${esc(r.secondary)}</a>
      </div>
    </div>
    ${r.page ? `<div class="resume-art" aria-hidden="true"><span>Trang</span><b>${esc(String(r.page))}</b><i>${fmtNum(r.content)} trang nội dung</i></div>` : ''}
  </section>`;
}

function ringHtml(d) {
  const w = d.weekly || {};
  const timeGoal = (d.weeklyGoals || []).find((g) => g.id === 'time');
  const targetSec = timeGoal?.target || 150 * 60;
  const sec = Number(w.seconds) || 0;
  const pct = targetSec > 0 ? Math.max(0, Math.min(100, Math.round((sec / targetSec) * 100))) : 0;
  const remaining = Math.max(0, targetSec - sec);
  return `<section class="dash-card ring-card d-span-4" aria-label="Tuần này">
    <div class="dash-card-head">
      <h3 class="dash-card-title">${icon('target', 17)} Tuần này</h3>
      <a class="dash-link" href="#/stats">Thống kê →</a>
    </div>
    <div class="ring-wrap" style="--pct:${pct}">
      <div class="ring" role="img" aria-label="Đã học ${esc(compactDur(sec))} trên mục tiêu ${esc(compactDur(targetSec))}">
        <div class="ring-in"><b>${esc(compactDur(sec))}</b><span>mục tiêu ${esc(compactDur(targetSec))}</span></div>
      </div>
    </div>
    <p class="ring-note">${pct >= 100 ? 'Bạn đã đạt mục tiêu thời gian tuần này.' : `Còn ${esc(compactDur(remaining))} để đạt mục tiêu tuần.`}</p>
    <div class="ring-mini">
      <div><b>${fmtNum(w.reviews || 0)}</b><span>lượt ôn</span></div>
      <div><b>${fmtNum(w.cardsNew || 0)}</b><span>thẻ mới</span></div>
      <div><b>${fmtNum(w.quizCorrect || 0)}/${fmtNum(w.quizTotal || 0)}</b><span>quiz đúng</span></div>
    </div>
  </section>`;
}

function statsRowHtml(d) {
  const total = d.total || {};
  const ts = d.todayStats || {};
  const counts = d.counts || {};
  const streak = d.streak || {};
  const content = total.pagesContent || 0;
  const read = total.pagesRead || 0;
  const docPct = content ? Math.round((read / content) * 100) : 0;
  const queue = (counts.due || 0) + (counts.newInQueue || 0);
  const quizAcc = ts.quizTotal ? Math.round((ts.quizCorrect / ts.quizTotal) * 100) : 0;
  const tiles = [
    { icon: 'bookOpen', cls: '', label: 'Trang đã đọc', val: fmtNum(read), unit: `/ ${fmtNum(content)}`, sub: read > 0 ? `<span class="ds-good">${docPct}%</span> tài liệu` : 'Chưa đọc trang nào' },
    { icon: 'cards', cls: 'amber', label: 'Thẻ cần ôn hôm nay', val: fmtNum(queue), unit: 'thẻ', sub: queue > 0 ? `${fmtNum(counts.due || 0)} đến hạn · ${fmtNum(counts.newInQueue || 0)} thẻ mới` : 'Không còn thẻ đến hạn' },
    { icon: 'quiz', cls: 'purple', label: 'Quiz hôm nay', val: fmtNum(ts.quizTotal || 0), unit: 'câu', sub: ts.quizTotal > 0 ? `Đúng ${fmtNum(ts.quizCorrect || 0)} · ${quizAcc}%` : 'Chưa làm hôm nay' },
    { icon: 'clock', cls: 'blue', label: 'Thời gian học hôm nay', val: compactDur(ts.seconds || 0), unit: '', sub: streak.current > 0 ? `<span class="ds-streak">${icon('flame', 12)} ${streak.current} ngày liên tiếp</span>` : 'Bắt đầu chuỗi hôm nay' },
  ];
  return tiles.map((t) => `<div class="dash-stat d-span-3">
    <span class="stat-ic ${t.cls}">${icon(t.icon, 18)}</span>
    <div class="dash-stat-body">
      <div class="dash-stat-label">${esc(t.label)}</div>
      <div class="dash-stat-val">${esc(t.val)}${t.unit ? ` <small>${esc(t.unit)}</small>` : ''}</div>
      <div class="dash-stat-sub">${t.sub}</div>
    </div>
  </div>`).join('');
}

function chartHtml(d) {
  const days = d.weekly?.days || [];
  const today = d.day;
  const max = Math.max(60, ...days.map((x) => Number(x.seconds) || 0));
  const bars = days.map((x) => {
    const sec = Number(x.seconds) || 0;
    const isToday = x.day === today;
    const h = sec > 0 ? Math.max(10, Math.round((sec / max) * 100)) : 0;
    const tip = `${fmtDateShort(x.day)}: ${fmtDuration(sec)}`;
    return `<div class="st-col${isToday ? ' today' : ''}" title="${esc(tip)}">
      <div class="st-track">${sec > 0 ? `<div class="st-bar" style="height:${h}%"></div>` : '<div class="st-bar zero"></div>'}</div>
      <div class="st-day">${weekdayShort(x.day)}</div>
    </div>`;
  }).join('');
  const weekSec = Number(d.weekly?.seconds) || 0;
  const avg = Math.round(weekSec / 7);
  return `<section class="dash-card chart-card d-span-5" aria-label="Thời gian học 7 ngày qua">
    <div class="dash-card-head">
      <h3 class="dash-card-title">${icon('stats', 17)} Thời gian học</h3>
      <span class="dash-card-note">7 ngày qua · ${esc(fmtDuration(weekSec))}</span>
    </div>
    <div class="study-chart" role="img" aria-label="Biểu đồ thời gian học 7 ngày qua, tổng ${esc(fmtDuration(weekSec))}">${bars}</div>
    <div class="chart-foot">
      <span>${icon('info', 13)} Trung bình ${esc(compactDur(avg))}/ngày</span>
      <span>Hôm nay <b>${esc(compactDur(d.todayStats?.seconds || 0))}</b></span>
    </div>
  </section>`;
}

function planHtml(d) {
  const tasks = d.tasks || [];
  const done = tasks.filter((t) => t.done).length;
  const nextTask = tasks.find((t) => !t.done);
  const counts = d.counts || {};
  const rows = tasks.map((t) => {
    let side = '';
    if (t.id === 'read' && t.page) side = `Tr. ${t.page}`;
    else if (t.id === 'review' && (counts.totalQueue || 0) > 0) side = `${counts.totalQueue} thẻ`;
    else if (t.done) side = 'Xong';
    return `<a class="plan-row${t.done ? ' done' : ''}${nextTask && t.id === nextTask.id ? ' next' : ''}" href="${esc(t.href || '#/')}">
      <span class="plan-check${t.done ? ' on' : ''}">${t.done ? icon('check', 13) : ''}</span>
      <span class="plan-main">
        <span class="plan-title">${esc(t.title)}${t.done ? '<span class="badge badge-success">Hoàn thành</span>' : t.goal > 0 ? `<span class="badge badge-amber">${fmtNum(t.goal)} mục tiêu</span>` : ''}</span>
        <span class="plan-detail">${esc(t.detail || '')}</span>
        ${t.meta ? `<span class="plan-meta">${icon('info', 12)} ${esc(t.meta)}</span>` : ''}
      </span>
      <span class="plan-side">${side ? `<span class="plan-side-meta">${esc(side)}</span>` : ''}${icon('chevronRight', 17)}</span>
    </a>`;
  }).join('');
  return `<section class="dash-card plan-card d-span-7" aria-label="Nhiệm vụ hôm nay">
    <div class="dash-card-head">
      <h3 class="dash-card-title">${icon('target', 17)} Nhiệm vụ hôm nay</h3>
      <span class="dash-card-note">${done}/${tasks.length} hoàn thành</span>
    </div>
    <div class="plan-list">${rows}</div>
  </section>`;
}

function reviewHtml(d) {
  const counts = d.counts || {};
  const totalQueue = counts.totalQueue || 0;
  const card = d.nextReviewCard;
  if (!totalQueue || !card) {
    const hasCards = (d.total?.cardsTotal || 0) > 0;
    return `<section class="review-panel empty d-span-4" aria-label="Ôn tập thẻ">
      <div class="rp-head">
        <h3 class="rp-title">${icon('cards', 17)} Cần ôn tập hôm nay</h3>
        <span class="rp-badge">0 thẻ</span>
      </div>
      <div class="rp-empty">
        <span class="rp-empty-ic">${icon('checkCircle', 24)}</span>
        <div class="rp-empty-title">${hasCards ? 'Hôm nay không còn thẻ đến hạn' : 'Chưa có thẻ ghi nhớ nào'}</div>
        <div class="rp-empty-text">${hasCards ? 'Bạn đã ôn hết hàng đợi hôm nay. Quay lại vào ngày mai hoặc tạo thêm thẻ từ tài liệu.' : 'Tạo thẻ ghi nhớ từ tài liệu để bắt đầu ôn tập ngắt quãng (SM-2).'}</div>
        <div class="rp-empty-actions">
          <a class="rp-btn-primary" href="#/cards">${icon('cards', 15)} ${hasCards ? 'Quản lý thẻ' : 'Tạo thẻ ghi nhớ'}</a>
          <a class="rp-link" href="#/review">Xem hàng đợi →</a>
        </div>
      </div>
    </section>`;
  }
  return `<section class="review-panel d-span-4" data-card-id="${esc(card.id)}" aria-label="Ôn tập thẻ">
    <div class="rp-head">
      <h3 class="rp-title">${icon('cards', 17)} Cần ôn tập hôm nay</h3>
      <span class="rp-badge">${fmtNum(totalQueue)} thẻ</span>
    </div>
    <div class="rp-card">
      <div class="rp-card-label">${card.isNew ? 'Thẻ mới' : 'Đến hạn'} · Câu hỏi</div>
      <div class="rp-q">${esc(card.front || '')}</div>
      <div class="rp-src">${esc([card.docTitle, card.page ? `trang ${card.page}` : ''].filter(Boolean).join(' · '))}</div>
    </div>
    <div class="rp-actions" role="group" aria-label="Tự đánh giá mức độ nhớ">
      <button type="button" class="rp-rate" data-dash-rate="1" title="Lại — chưa nhớ">Lại</button>
      <button type="button" class="rp-rate" data-dash-rate="2" title="Khó — nhớ một chút">Khó</button>
      <button type="button" class="rp-rate" data-dash-rate="3" title="Tốt — nhớ được">Tốt</button>
      <button type="button" class="rp-rate primary" data-dash-rate="4" title="Dễ — nhớ rất tốt">Dễ</button>
    </div>
    <div class="rp-foot">
      <span>${fmtNum(counts.due || 0)} đến hạn · ${fmtNum(counts.newInQueue || 0)} thẻ mới</span>
      <a href="#/review">Mở phiên ôn tập →</a>
    </div>
  </section>`;
}

function goalsHtml(d) {
  const goals = d.weeklyGoals || [];
  const rows = goals.map((g, i) => {
    const value = Number(g.value) || 0;
    const target = Number(g.target) || 0;
    const pct = target > 0 ? Math.max(0, Math.min(100, Math.round((value / target) * 100))) : 0;
    let txt;
    if (g.kind === 'time') txt = `${Math.round(value / 60)}/${Math.round(target / 60)} phút`;
    else if (g.id === 'days') txt = `${fmtNum(value)}/${fmtNum(target)} ngày`;
    else txt = `${fmtNum(value)}/${fmtNum(target)}`;
    return `<div class="goal-row">
      <div class="goal-top"><span class="goal-label">${esc(g.label)}</span><span class="goal-val">${esc(txt)} · ${pct}%</span></div>
      <div class="progress goal-bar"><span class="g${(i % 3) + 1}" style="width:${value > 0 ? Math.max(2, pct) : 0}%"></span></div>
    </div>`;
  }).join('');
  return `<section class="dash-card goals-card d-span-4" aria-label="Mục tiêu tuần">
    <div class="dash-card-head">
      <h3 class="dash-card-title">${icon('target', 17)} Mục tiêu tuần</h3>
      <span class="dash-card-note">7 ngày gần nhất</span>
    </div>
    <div class="goal-list">${rows}</div>
    <div class="goal-foot"><span>${icon('info', 12)} Mục tiêu tuần theo kế hoạch học</span><a href="#/plan">Xem kế hoạch →</a></div>
  </section>`;
}

function notesHtml(d) {
  const items = (d.recentNotes || []).slice(0, 3);
  const body = items.length
    ? `<div class="rnote-list">${items.map((n) => {
        const primary = String(n.note || n.text || KIND_LABEL[n.kind] || 'Ghi chú').replace(/\s+/g, ' ').trim();
        const shortPrimary = primary.length > 92 ? primary.slice(0, 90) + '…' : primary;
        const href = `#/read/${encodeURIComponent(n.docId)}/${n.page || 1}`;
        return `<a class="rnote" href="${href}" title="${esc(`${n.docTitle || ''} · Trang ${n.page || ''}`)}">
          <span class="rnote-ic ${esc(n.kind)}">${icon(KIND_ICON[n.kind] || 'notes', 15)}</span>
          <span class="rnote-main">
            <span class="rnote-title">${esc(shortPrimary)}</span>
            <span class="rnote-sub">${esc(`${KIND_LABEL[n.kind] || 'Ghi chú'} · Trang ${n.page || '?'}${n.docTitle ? ' · ' + n.docTitle : ''}`)}</span>
          </span>
        </a>`;
      }).join('')}</div>`
    : `<div class="dash-empty">
        <span class="dash-empty-ic">${icon('notes', 22)}</span>
        <div class="dash-empty-title">Chưa có ghi chú nào</div>
        <div class="dash-empty-text">Bôi đen đoạn văn trong trình đọc để đánh dấu hoặc thêm ghi chú — chúng sẽ xuất hiện ở đây.</div>
        <a class="btn btn-outline btn-sm" href="#/library">Mở Thư viện</a>
      </div>`;
  return `<section class="dash-card notes-card d-span-4" aria-label="Ghi chú gần đây">
    <div class="dash-card-head">
      <h3 class="dash-card-title">${icon('notes', 17)} Ghi chú gần đây</h3>
      <a class="dash-icon-link" href="#/notes" title="Xem tất cả ghi chú" aria-label="Xem tất cả ghi chú">${icon('plus', 16)}</a>
    </div>
    ${body}
  </section>`;
}

export async function mount(el, ctx) {
  let stopped = false;
  let ratingBusy = false;

  async function quickRate(btn) {
    if (ratingBusy) return;
    const panel = btn.closest('.review-panel');
    const cardId = panel?.dataset.cardId;
    const rating = Number(btn.dataset.dashRate);
    if (!panel || !cardId || !rating) return;
    ratingBusy = true;
    const btns = [...panel.querySelectorAll('.rp-rate')];
    btns.forEach((b) => (b.disabled = true));
    btn.classList.add('busy');
    try {
      const r = await api('/review/answer', { method: 'POST', body: { cardId, rating } });
      ratingBusy = false;
      const iv = r?.result?.interval_label ? ` · ôn lại sau ${r.result.interval_label}` : '';
      toast(`Đã chấm “${RATE_LABEL[rating]}”${iv}.`, 'success', 2000);
      await load(true);
      refreshShell(40);
    } catch (e) {
      ratingBusy = false;
      toast(e?.message || 'Không ghi nhận được đánh giá.', 'error');
      if (panel.isConnected) {
        btns.forEach((b) => (b.disabled = false));
        btn.classList.remove('busy');
      }
    }
  }

  async function load(silent = false) {
    if (!stopped && !silent) {
      el.innerHTML = `<div class="loading-block"><span class="spinner"></span><span>Đang tải tổng quan…</span></div>`;
    }
    let d;
    try {
      d = await api('/dashboard');
    } catch (e) {
      if (stopped) return;
      if (silent) {
        toast(e?.message || 'Không tải được tổng quan.', 'error');
        return;
      }
      el.innerHTML = `<div style="max-width:600px;margin:24px auto">${errorState(e.message)}</div>`;
      el.querySelector('[data-act="retry"]')?.addEventListener('click', () => load());
      return;
    }
    if (stopped) return;
    render(d);
  }

  function render(d) {
    if (stopped) return;
    const s = state.settings || {};
    const displayName = s.studentName || (state.user && state.user.name) || '';
    const name = displayName ? `, ${esc(displayName)}` : '';
    const total = d.total || {};
    const streak = d.streak || {};
    const docs = d.docs || [];

    const streakChip = streak.current > 0
      ? `<span class="streak-chip" title="Chuỗi ngày học liên tục">${icon('flame', 16)} ${streak.current} ngày liên tiếp</span>`
      : `<span class="streak-chip off" title="Chuỗi ngày học liên tục">${icon('flame', 16)} Bắt đầu chuỗi hôm nay</span>`;
    const subtitle = docs.length
      ? buildSubtitle(d, docs)
      : 'Thêm tài liệu đầu tiên để bắt đầu hành trình học tập có hệ thống.';

    el.innerHTML = `<div class="dash">
      <header class="dash-head">
        <div class="dash-head-main">
          <div class="dash-date">${esc(longDate())}</div>
          <h1>${esc(greetingWord())}${name}</h1>
          <p class="dash-sub">${subtitle}</p>
        </div>
        <div class="dash-head-actions">
          ${streakChip}
          <a class="btn btn-outline btn-sm" href="#/plan">${icon('target', 15)} Kế hoạch</a>
          <a class="btn btn-primary btn-sm" href="#/review">${icon('cards', 15)} Ôn thẻ</a>
        </div>
      </header>
      <div class="dash-grid">
        ${resumeHtml(d)}
        ${ringHtml(d)}
        ${statsRowHtml(d)}
        ${chartHtml(d)}
        ${planHtml(d)}
        ${reviewHtml(d)}
        ${goalsHtml(d)}
        ${notesHtml(d)}
      </div>
    </div>`;

    el.querySelectorAll('[data-dash-rate]').forEach((b) => b.addEventListener('click', () => quickRate(b)));
    el.querySelectorAll('[data-act="upload"]').forEach((b) =>
      b.addEventListener('click', () => openUploadModal({ onDone: () => load(true) }))
    );
    el.querySelectorAll('[data-act="register"]').forEach((b) =>
      b.addEventListener('click', () => openRegisterModal({ onDone: () => load(true) }))
    );
  }

  const offDocs = on('docs-changed', () => {
    if (!stopped) load(true);
  });
  await load();
  return () => {
    stopped = true;
    offDocs();
  };
}

function greetingWord() {
  const h = new Date().getHours();
  if (h < 11) return 'Chào buổi sáng';
  if (h < 14) return 'Chào buổi trưa';
  if (h < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

function buildSubtitle(d, docs) {
  const due = (d.counts?.due || 0) + (d.counts?.newInQueue || 0);
  const done = (d.tasks || []).filter((t) => t.done).length;
  const parts = [];
  if (due > 0) parts.push(`${due} thẻ đang chờ ôn`);
  else parts.push('không còn thẻ đến hạn');
  parts.push(`${done}/${(d.tasks || []).length} nhiệm vụ hôm nay đã xong`);
  return esc(parts.join(' · '));
}
