// Statistics (#/stats): totals, heatmap, maturity, ratings, per-document table.
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  fmtDuration,
  fmtMinutes,
  fmtDateShort,
  heatmapHtml,
  errorState,
  emptyState,
} from './ui.js';
import { state, navigate } from './store.js';

const RATINGS = [
  { n: 1, label: 'Lại', sub: 'Chưa nhớ', color: 'var(--danger)' },
  { n: 2, label: 'Khó', sub: 'Nhớ chật vật', color: 'var(--amber)' },
  { n: 3, label: 'Tốt', sub: 'Nhớ bình thường', color: 'var(--success)' },
  { n: 4, label: 'Dễ', sub: 'Nhớ dễ dàng', color: 'var(--info)' },
];

const MATURITY = [
  { key: 'new', label: 'Mới', color: 'var(--border-strong)' },
  { key: 'learning', label: 'Đang học', color: 'var(--amber)' },
  { key: 'young', label: 'Trẻ', color: 'var(--info)' },
  { key: 'mature', label: 'Thành thạo', color: 'var(--success)' },
  { key: 'suspended', label: 'Tạm ẩn', color: 'var(--surface-3)' },
];

function sumLast30(days) {
  const out = { seconds: 0, reviews: 0, cardsNew: 0, quizTotal: 0, quizCorrect: 0, pagesRead: 0, activeDays: 0 };
  for (const d of days || []) {
    out.seconds += Number(d.seconds) || 0;
    out.reviews += Number(d.reviews) || 0;
    out.cardsNew += Number(d.cardsNew) || 0;
    out.quizTotal += Number(d.quizTotal) || 0;
    out.quizCorrect += Number(d.quizCorrect) || 0;
    out.pagesRead += Number(d.pagesRead) || 0;
    if (d.active) out.activeDays++;
  }
  out.seconds = Math.round(out.seconds);
  return out;
}

export async function mount(el, ctx) {
  let data = null;
  let loading = true;
  let loadErr = null;
  let stopped = false;
  let heatDays = 182;
  const loadSeq = () => {};

  async function load() {
    loading = true;
    loadErr = null;
    paint();
    try {
      const r = await api('/stats');
      if (stopped) return;
      data = r;
      loading = false;
      paint();
    } catch (e) {
      if (stopped) return;
      loading = false;
      loadErr = e.message || 'Không tải được thống kê.';
      paint();
    }
  }

  function statTile(ic, cls, val, label, sub = '') {
    return `<div class="stat-tile">
      <span class="stat-ic ${cls}">${icon(ic, 19)}</span>
      <div style="min-width:0">
        <div class="stat-val">${val}</div>
        <div class="stat-lab">${esc(label)}</div>
        ${sub ? `<div class="stat-sub">${sub}</div>` : ''}
      </div>
    </div>`;
  }

  function maturityHtml(c) {
    const total = Math.max(1, c.total || 0);
    const segs = MATURITY.map((m) => {
      const n = Number(c[m.key]) || 0;
      return n > 0 ? `<span style="width:${(n / total) * 100}%;background:${m.color}" title="${esc(m.label)}: ${fmtNum(n)} thẻ"></span>` : '';
    }).join('');
    const legend = MATURITY.map(
      (m) => `<span><i style="background:${m.color}"></i>${esc(m.label)}: <b>${fmtNum(c[m.key] || 0)}</b></span>`
    ).join('');
    const due = Number(c.due) || 0;
    return `<div class="maturity-bar" role="img" aria-label="Phân bố thẻ theo mức độ thành thạo">${segs || '<span style="width:100%;background:var(--surface-3)"></span>'}</div>
      <div class="maturity-legend">${legend}</div>
      <div class="flex flex-wrap" style="margin-top:12px;gap:8px">
        <span class="badge badge-amber">${icon('clock', 12)} ${fmtNum(due)} thẻ đến hạn ôn</span>
        <span class="badge badge-muted">${fmtNum(c.total || 0)} tổng số thẻ</span>
        ${c.suspended ? `<span class="badge badge-muted">${fmtNum(c.suspended)} đang tạm ẩn</span>` : ''}
        <a class="more small" style="margin-left:auto;font-weight:600" href="#/review">Ôn tập ngay →</a>
      </div>`;
  }

  function ratingsHtml(ratings) {
    const max = Math.max(1, ...RATINGS.map((r) => Number(ratings[r.n]) || 0));
    const total = RATINGS.reduce((a, r) => a + (Number(ratings[r.n]) || 0), 0);
    return `<div>${RATINGS.map((r) => {
      const n = Number(ratings[r.n]) || 0;
      const pct = total ? Math.round((n / total) * 100) : 0;
      return `<div class="bar-row" title="${esc(r.label)} — ${esc(r.sub)}: ${fmtNum(n)} lượt (${pct}%)">
        <span class="bar-label">${esc(r.label)} <span class="muted" style="font-weight:500">· ${esc(r.sub)}</span></span>
        <div class="progress thin">${n ? `<span style="width:${Math.round((n / max) * 100)}%;background:${r.color}"></span>` : ''}</div>
        <span class="bar-val">${fmtNum(n)}${total ? ` <span class="muted" style="font-weight:500">${pct}%</span>` : ''}</span>
      </div>`;
    }).join('')}</div>
    ${total ? '' : '<div class="hint" style="margin-top:4px">Chưa có lượt ôn tập nào. Hãy bắt đầu với vài thẻ ghi nhớ!</div>'}`;
  }

  function perDocHtml(docs) {
    if (!docs.length) {
      return `<div class="card">${emptyState({
        iconName: 'bookOpen',
        title: 'Chưa có tài liệu nào',
        text: 'Thêm tài liệu để bắt đầu theo dõi tiến độ đọc, ôn tập thẻ và làm quiz.',
        actionHtml: `<a class="btn btn-primary" href="#/library">${icon('bookOpen', 16)} Mở Thư viện</a>`,
      })}</div>`;
    }
    return `<div class="card card-pad-0">
      <div class="md-table-wrap" style="margin:0">
        <table class="md-table" style="min-width:760px">
          <thead><tr>
            <th>Tài liệu</th><th>Đọc</th><th>Thời gian</th><th>Lượt ôn</th><th>Thẻ ghi nhớ</th><th>Quiz</th>
          </tr></thead>
          <tbody>
            ${docs
              .map((d) => {
                const acc = d.quiz_total ? Math.round((d.quiz_correct / d.quiz_total) * 100) : null;
                return `<tr>
                  <td style="min-width:180px">
                    <a href="${d.status === 'ready' ? `#/read/${encodeURIComponent(d.id)}/1` : '#/library'}" style="font-weight:650">${esc(d.title)}</a>
                    ${d.status !== 'ready' ? `<span class="badge badge-danger" style="margin-left:4px">Chưa sẵn sàng</span>` : ''}
                  </td>
                  <td style="min-width:130px">
                    <div class="small" style="margin-bottom:4px">${fmtNum(d.pages_read)}/${fmtNum(d.pages_content)} trang · <b>${d.progress}%</b></div>
                    <div class="progress thin"><span style="width:${d.progress || 0}%"></span></div>
                  </td>
                  <td class="nowrap">${esc(fmtDuration(d.seconds || 0))}</td>
                  <td class="nowrap">${fmtNum(d.reviews || 0)} lượt</td>
                  <td class="nowrap">${fmtNum(d.cards_total || 0)} thẻ${d.cards_due ? ` <span class="badge badge-amber">${fmtNum(d.cards_due)} đến hạn</span>` : ''}${d.cards_new ? ` <span class="muted small">· ${fmtNum(d.cards_new)} mới</span>` : ''}</td>
                  <td class="nowrap">${d.quiz_attempts ? `${d.quiz_attempts} bài · ${fmtNum(d.quiz_total)} câu${acc != null ? ` · <b>${acc}%</b>` : ''}` : '<span class="muted">Chưa làm</span>'}</td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function paint() {
    if (stopped) return;
    if (loading && !data) {
      el.innerHTML = `<div class="loading-block"><span class="spinner"></span><span>Đang tính toán thống kê…</span></div>`;
      return;
    }
    if (loadErr && !data) {
      el.innerHTML = `<div class="card" style="max-width:620px;margin:20px auto">${errorState(loadErr)}</div>`;
      el.querySelector('[data-act="retry"]')?.addEventListener('click', load);
      return;
    }
    const d = data;
    const t = d.totals || {};
    const c = d.cards || {};
    const q = d.quiz || {};
    const st = d.streak || {};
    const r = d.ratings || {};
    const r30 = sumLast30(d.last30);
    const quizAcc = q.accuracy || 0;
    const last30Acc = r30.quizTotal ? Math.round((r30.quizCorrect / r30.quizTotal) * 100) : null;
    const heat = d.heatmap || [];
    const visibleHeat = heatDays ? heat.slice(-heatDays) : heat;
    const anyActivity = t.seconds > 0 || t.reviews > 0 || t.quizTotal > 0 || t.pagesRead > 0 || (c.total || 0) > 0;

    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Thống kê</h1>
          <p class="sub">Toàn bộ hành trình học tập của bạn — thời gian, thẻ ghi nhớ, quiz và tiến độ đọc theo từng tài liệu.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-outline btn-sm" id="stRefresh">${icon('refresh', 15)} Làm mới</button>
          <a class="btn btn-primary btn-sm" href="#/review">${icon('review', 15)} Ôn thẻ ngay</a>
        </div>
      </div>

      <div class="grid grid-4" style="margin-bottom:16px">
        ${statTile('clock', 'blue', esc(fmtDuration(t.seconds || 0)), 'Tổng thời gian học', `${fmtNum(t.seconds || 0)} giây được ghi nhận`)}
        ${statTile('review', '', fmtNum(t.reviews || 0), 'Lượt ôn thẻ ghi nhớ', `${fmtNum(t.cardsNew || 0)} thẻ mới đã học`)}
        ${statTile('quiz', 'purple', fmtNum(q.attempts || 0), 'Bài kiểm tra đã làm', `${fmtNum(q.total || 0)} câu · đúng ${fmtNum(q.correct || 0)} (${quizAcc}%)`)}
        ${statTile('bookOpen', 'green', fmtNum(t.pagesRead || 0), 'Trang nội dung đã đọc', `${fmtNum((d.perDoc || []).length)} tài liệu trong thư viện`)}
      </div>

      <div class="card" style="margin-bottom:16px">
        <div class="flex" style="justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px">
          <div class="panel-title" style="margin:0">${icon('flame', 17)} Nhịp học tập ${visibleHeat.length} ngày qua</div>
          <div class="flex flex-wrap" style="gap:8px">
            <span class="badge badge-amber">${icon('flame', 12)} Chuỗi hiện tại: ${fmtNum(st.current || 0)} ngày</span>
            <span class="badge badge-muted">${icon('medal', 12)} Kỷ lục: ${fmtNum(st.best || 0)} ngày</span>
            <span class="badge badge-muted">${fmtNum(st.totalActiveDays || 0)} ngày hoạt động</span>
          </div>
        </div>
        ${heatmapHtml(visibleHeat)}
        <div class="flex" style="margin-top:12px;gap:8px;flex-wrap:wrap;align-items:center">
          <span class="muted small">${st.activeToday ? `${icon('checkCircle', 14)} Hôm nay bạn đã có hoạt động học tập — cố gắng duy trì chuỗi!` : `${icon('info', 14)} Hôm nay chưa có hoạt động — đọc vài trang hoặc ôn thẻ để giữ chuỗi.`}</span>
          <span class="spacer"></span>
          <div class="chips">
            ${[90, 182, 371].map((n) => `<button type="button" class="chip ${heatDays === n ? 'active' : ''}" data-heat="${n}">${n === 90 ? '3 tháng' : n === 182 ? '6 tháng' : '1 năm'}</button>`).join('')}
            <button type="button" class="chip ${heatDays === 0 ? 'active' : ''}" data-heat="0">Tất cả</button>
          </div>
        </div>
      </div>

      ${!anyActivity ? `<div class="card" style="margin-bottom:16px">${emptyState({
        iconName: 'stats',
        title: 'Chưa có dữ liệu học tập',
        text: 'Bắt đầu đọc tài liệu, ôn thẻ ghi nhớ hoặc làm quiz — mọi hoạt động sẽ được thống kê tại đây.',
        actionHtml: `<a class="btn btn-primary" href="#/library">${icon('bookOpen', 16)} Bắt đầu đọc</a><a class="btn btn-outline" href="#/cards">${icon('cards', 16)} Tạo thẻ ghi nhớ</a>`,
      })}</div>` : ''}

      <div class="grid grid-side" style="margin-bottom:16px">
        <div>
          <div class="card">
            <div class="panel-title">${icon('cards', 17)} Thẻ ghi nhớ theo mức độ thành thạo</div>
            <p class="muted small" style="margin:-6px 0 10px">Phân bố ${fmtNum(c.total || 0)} thẻ theo độ chín (SM-2: khoảng cách ôn &amp; số lần nhớ)</p>
            ${maturityHtml(c)}
          </div>
          <div class="card" style="margin-top:16px">
            <div class="panel-title">${icon('quiz', 17)} Kết quả kiểm tra (Quiz)</div>
            ${
              q.attempts
                ? `<div class="flex" style="gap:16px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
                    <div class="quiz-score-ring" style="--pct:${quizAcc};width:96px;height:96px;margin:0"><b style="font-size:21px">${quizAcc}%</b></div>
                    <div style="flex:1;min-width:170px">
                      <div class="plan-stats" style="grid-template-columns:repeat(3,minmax(0,1fr))">
                        <div class="plan-stat"><b>${fmtNum(q.attempts)}</b><span>bài đã làm</span></div>
                        <div class="plan-stat"><b>${fmtNum(q.total)}</b><span>câu hỏi</span></div>
                        <div class="plan-stat"><b>${fmtNum(q.correct)}</b><span>câu đúng</span></div>
                      </div>
                    </div>
                  </div>
                  <div class="hint">${icon('lightbulb', 14)} Tỉ lệ đúng trung bình ${quizAcc}% trên ${fmtNum(q.total)} câu. Làm quiz sau mỗi chương giúp ghi nhớ chủ động hơn.</div>`
                : `<div class="muted small">Chưa có bài kiểm tra nào. <a href="#/quiz">Làm quiz đầu tiên →</a></div>`
            }
          </div>
        </div>
        <div>
          <div class="card">
            <div class="panel-title">${icon('target', 17)} Chất lượng ghi nhớ (đánh giá khi ôn)</div>
            <p class="muted small" style="margin:-6px 0 10px">Bạn tự đánh giá mức độ nhớ sau mỗi thẻ — phân bố các mức:</p>
            ${ratingsHtml(r)}
          </div>
          <div class="card" style="margin-top:16px">
            <div class="panel-title">${icon('clock', 17)} 30 ngày gần nhất</div>
            <div class="plan-stats">
              <div class="plan-stat"><b>${fmtNum(r30.activeDays)}/30</b><span>ngày hoạt động</span></div>
              <div class="plan-stat"><b>${esc(fmtDuration(r30.seconds))}</b><span>thời gian học</span></div>
              <div class="plan-stat"><b>${fmtNum(r30.pagesRead)}</b><span>trang đã đọc</span></div>
              <div class="plan-stat"><b>${fmtNum(r30.reviews)}</b><span>lượt ôn thẻ</span></div>
              <div class="plan-stat"><b>${fmtNum(r30.cardsNew)}</b><span>thẻ mới</span></div>
              <div class="plan-stat"><b>${fmtNum(r30.quizTotal)}${last30Acc != null ? ` · ${last30Acc}%` : ''}</b><span>câu quiz${last30Acc != null ? ' · tỉ lệ đúng' : ''}</span></div>
            </div>
            <div class="hint" style="margin-top:10px">${icon('info', 14)} Trung bình mỗi ngày hoạt động: ${r30.activeDays ? fmtDuration(Math.round(r30.seconds / r30.activeDays)) : '—'} học, ${r30.activeDays ? (r30.reviews / r30.activeDays).toFixed(1) : '0'} lượt ôn.</div>
          </div>
        </div>
      </div>

      <div class="section-head"><h2>${icon('bookOpen', 19)} Theo từng tài liệu</h2><span class="muted small">Tiến độ, thời gian và hiệu quả học mỗi tài liệu</span></div>
      ${perDocHtml(d.perDoc || [])}
    `;

    el.querySelector('#stRefresh')?.addEventListener('click', load);
    el.querySelectorAll('[data-heat]').forEach((b) =>
      b.addEventListener('click', () => {
        heatDays = Number(b.dataset.heat);
        paint();
      })
    );
  }

  await load();
  return () => {
    stopped = true;
  };
}
