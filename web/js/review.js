// Spaced-repetition review session (#/review).
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  toast,
  emptyState,
  errorState,
  maturityLabel,
  statusInfo,
} from './ui.js';
import { state, syncShell, navigate } from './store.js';

const RATE = [
  { n: 1, key: 'r1', label: 'Lại', sub: 'Chưa nhớ', kbd: '1' },
  { n: 2, key: 'r2', label: 'Khó', sub: 'Nhớ chật vật', kbd: '2' },
  { n: 3, key: 'r3', label: 'Tốt', sub: 'Nhớ bình thường', kbd: '3' },
  { n: 4, key: 'r4', label: 'Dễ', sub: 'Nhớ dễ dàng', kbd: '4' },
];

function maturityBadge(m) {
  const cls = { new: 'badge-muted', learning: 'badge-amber', young: 'badge-info', mature: 'badge-success' }[m] || 'badge-muted';
  return `<span class="badge ${cls}">${esc(maturityLabel(m))}</span>`;
}

export async function mount(el, ctx) {
  const readyDocs = () => (state.docs || []).filter((d) => d.status === 'ready');
  let docId = ctx.query.get('doc') || '';
  if (docId && !readyDocs().some((d) => d.id === docId)) docId = '';

  let queue = [];
  let idx = 0;
  let counts = { ...(state.counts || {}) };
  let hasMore = false;
  let busy = false;
  let revealed = false;
  let loading = false;
  let stopped = false;
  let fetchSeq = 0;
  let session = { answered: 0, remembered: 0, newDone: 0, again: 0 };
  let finished = false;
  let errorMsg = '';
  let batchLoading = false;

  function current() {
    return queue[idx] || null;
  }

  async function fetchQueue(append) {
    const seq = ++fetchSeq;
    if (!append) loading = true;
    else batchLoading = true;
    errorMsg = '';
    if (!append) paint();
    try {
      const qs = new URLSearchParams();
      qs.set('limit', '30');
      if (docId) qs.set('docId', docId);
      const r = await api('/review/queue?' + qs.toString());
      if (stopped || seq !== fetchSeq) return;
      counts = r.counts || counts;
      hasMore = !!r.hasMore;
      const incoming = r.cards || [];
      if (append) {
        const existing = new Set(queue.slice(idx).map((c) => c.id));
        const add = incoming.filter((c) => !existing.has(c.id));
        queue.push(...add);
        if (!add.length) hasMore = false;
      } else {
        queue = incoming;
        idx = 0;
        revealed = false;
        finished = false;
        session = { answered: 0, remembered: 0, newDone: 0, again: 0 };
      }
      loading = false;
      batchLoading = false;
      if (idx >= queue.length) finished = true;
      paint();
      maybePrefetch();
    } catch (e) {
      if (stopped || seq !== fetchSeq) return;
      loading = false;
      batchLoading = false;
      errorMsg = e.message || 'Không tải được hàng đợi ôn tập.';
      paint();
    }
  }

  function maybePrefetch() {
    const remaining = queue.length - idx;
    if (!finished && hasMore && remaining <= 4 && !batchLoading && !loading) {
      fetchQueue(true);
    }
  }

  async function answer(rating) {
    if (busy || !revealed) return;
    const card = current();
    if (!card) return;
    busy = true;
    paint();
    try {
      const r = await api('/review/answer', { method: 'POST', body: { cardId: card.id, rating } });
      counts = r.counts || counts;
      session.answered++;
      if (rating >= 3) session.remembered++;
      if (rating === 1) session.again++;
      if (r.result && r.result.was_new) session.newDone++;
      if (r.requeue) {
        // show again later in this session
        const nextCard = r.card ? { ...card, ...r.card } : { ...card, due_at: r.result?.due_at };
        queue.push({ ...nextCard, _requeued: true });
      }
      idx++;
      revealed = false;
      busy = false;
      if (idx >= queue.length) {
        if (hasMore) {
          await fetchQueue(true);
          if (idx < queue.length) {
            finished = false;
          }
        } else {
          finished = true;
        }
      }
      paint();
      syncShell(80);
      maybePrefetch();
    } catch (e) {
      busy = false;
      toast(e.message || 'Không ghi nhận được câu trả lời.', 'error');
      paint();
    }
  }

  function reveal() {
    if (!current() || revealed) return;
    revealed = true;
    paint();
  }

  function countsChipsHtml() {
    const c = counts || {};
    return `<span class="badge badge-amber">${icon('clock', 13)} Đến hạn: ${fmtNum(c.due || 0)}</span>
      <span class="badge badge-accent">${icon('star', 13)} Thẻ mới hôm nay: ${fmtNum(c.newDoneToday || 0)}/${fmtNum(c.newPerDay || 20)}</span>
      <span class="badge badge-muted">${icon('cards', 13)} Còn trong hàng đợi: ${fmtNum(c.newInQueue || 0)} thẻ mới${c.due ? ` + ${fmtNum(c.due)} đến hạn` : ''}</span>`;
  }

  function emptyOrDoneHtml() {
    if (errorMsg) {
      return `<div class="card">${errorState(errorMsg)}</div>`;
    }
    const c = counts || {};
    const nothingAtAll = (c.totalQueue || 0) === 0 && session.answered === 0;
    if (finished && session.answered > 0) {
      const rate = Math.round((session.remembered / session.answered) * 100);
      return `<div class="card" style="text-align:center;padding:34px 24px">
        <div class="empty-ic" style="margin:0 auto 12px;background:var(--success-soft);color:var(--success)">${icon('checkCircle', 30)}</div>
        <h2 style="margin-bottom:4px">Hoàn thành phiên ôn tập!</h2>
        <p class="muted" style="max-width:460px;margin:0 auto 18px">Bạn đã ôn ${fmtNum(session.answered)} lượt thẻ, nhớ ${fmtNum(session.remembered)} lượt (${rate}%)${session.newDone ? `, học ${fmtNum(session.newDone)} thẻ mới` : ''}${session.again ? `, ${fmtNum(session.again)} lượt cần ôn lại` : ''}.</p>
        <div class="plan-stats" style="max-width:520px;margin:0 auto 18px;text-align:left">
          <div class="plan-stat"><b>${fmtNum(session.answered)}</b><span>lượt ôn trong phiên</span></div>
          <div class="plan-stat"><b>${rate}%</b><span>tỷ lệ nhớ (Tốt/Dễ)</span></div>
          <div class="plan-stat"><b>${fmtNum(c.due || 0)}</b><span>thẻ còn đến hạn</span></div>
          <div class="plan-stat"><b>${fmtNum(c.newInQueue || 0)}</b><span>thẻ mới còn lại</span></div>
        </div>
        <div class="empty-actions" style="justify-content:center">
          <a class="btn btn-primary" href="#/">${icon('home', 16)} Về Tổng quan</a>
          <a class="btn btn-outline" href="#/quiz${docId ? `?doc=${encodeURIComponent(docId)}` : ''}">${icon('quiz', 16)} Làm Quiz</a>
          <button class="btn btn-outline" data-rv="reload">${icon('refresh', 16)} Kiểm tra hàng đợi</button>
        </div>
      </div>`;
    }
    if (nothingAtAll) {
      const noCards = (state.docs || []).reduce((a, d) => a + (d.cards_total || 0), 0) === 0;
      return `<div class="card">${emptyState({
        iconName: noCards ? 'cards' : 'checkCircle',
        title: noCards ? 'Chưa có thẻ ghi nhớ để ôn' : 'Hôm nay không còn thẻ đến hạn',
        text: noCards
          ? 'Hãy tạo thẻ ghi nhớ thủ công hoặc dùng tính năng “Gợi ý thẻ từ tài liệu” để bắt đầu ôn tập với lặp lại ngắt quãng.'
          : `Bạn đã ôn hết thẻ đến hạn và ${fmtNum(c.newDoneToday || 0)}/${fmtNum(c.newPerDay || 20)} thẻ mới hôm nay. Quay lại sau, hoặc tăng giới hạn thẻ mới mỗi ngày trong Cài đặt.`,
        actionHtml: noCards
          ? `<a class="btn btn-primary" href="#/cards">${icon('cards', 16)} Quản lý thẻ ghi nhớ</a><a class="btn btn-outline" href="#/cards?suggest=${encodeURIComponent((readyDocs()[0] || {}).id || '')}">${icon('lightbulb', 16)} Gợi ý thẻ từ tài liệu</a>`
          : `<button class="btn btn-outline" data-rv="reload">${icon('refresh', 16)} Tải lại</button><a class="btn btn-outline" href="#/">${icon('home', 16)} Về Tổng quan</a>`,
      })}</div>`;
    }
    // no cards in current filter but counts exist elsewhere
    return `<div class="card">${emptyState({
      iconName: 'checkCircle',
      title: 'Không còn thẻ trong phạm vi này',
      text: docId ? 'Tài liệu đã chọn không còn thẻ đến hạn hoặc thẻ mới. Thử chọn “Tất cả tài liệu”.' : 'Hàng đợi trống.',
      actionHtml: docId ? `<button class="btn btn-outline" data-rv="clear-doc">${icon('cards', 16)} Ôn tất cả tài liệu</button>` : `<button class="btn btn-outline" data-rv="reload">${icon('refresh', 16)} Tải lại</button>`,
    })}</div>`;
  }

  function cardHtml(card) {
    const preview = card.preview || {};
    const pv = (n) => (preview[n] && preview[n].label) || (n === 1 ? '10 phút' : '—');
    const pageLink = card.doc_id
      ? `<a href="#/read/${encodeURIComponent(card.doc_id)}/${card.page || 1}" title="Mở trang nguồn">${esc(card.docTitle || card.doc_id)}${card.page ? ` · tr. ${card.page}` : ''}</a>`
      : '<span>Không gắn tài liệu</span>';
    const kindTag = card.kind === 'list' ? '<span class="badge badge-muted">Liệt kê</span>' : card.kind === 'def' ? '<span class="badge badge-muted">Định nghĩa</span>' : '';
    return `<div class="flashcard" id="flashcard">
        <div class="flash-meta">
          ${maturityBadge(card.maturity || 'new')}
          ${card._requeued ? '<span class="badge badge-amber">Ôn lại</span>' : ''}
          ${kindTag}
          <span>${pageLink}${card.sectionTitle ? ` · ${esc(card.sectionTitle)}` : ''}</span>
          ${card.reps > 0 ? `<span class="spacer"></span><span>Đã ôn ${fmtNum(card.reps)} lần · khoảng cách ${esc(card.interval_label || '')}</span>` : ''}
        </div>
        <div class="flash-q">${esc(card.front)}</div>
        ${revealed
          ? `<div class="flash-divider"></div>
             <div class="flash-a"><div class="hint-line">${icon('lightbulb', 13)} Đáp án</div>${esc(card.back)}</div>`
          : `<div style="margin-top:auto;padding-top:18px;text-align:center">
              <button class="btn btn-primary btn-lg" id="rvReveal">${icon('eye', 18)} Hiện đáp án <kbd class="kbd" style="background:rgba(255,255,255,.18);color:inherit;border-color:transparent">Space</kbd></button>
              <div class="review-tip">Hãy cố gắng nhớ câu trả lời trước khi xem đáp án.</div>
            </div>`}
      </div>
      ${revealed
        ? `<div class="rating-row">
            ${RATE.map(
              (r) => `<button type="button" class="rate-btn ${r.key}" data-rate="${r.n}" ${busy ? 'disabled' : ''} title="${esc(r.sub)} — phím ${r.kbd}">
                <span>${esc(r.label)} <kbd class="kbd">${r.kbd}</kbd></span>
                <small>${esc(pv(r.n))}</small>
              </button>`
            ).join('')}
          </div>
          <div class="review-tip">Chọn mức độ nhớ của bạn — khoảng cách ôn tiếp theo được tính tự động (SM-2).</div>`
        : `<div class="review-tip">${icon('keyboard', 13)} Nhấn <kbd class="kbd">Space</kbd> để xem đáp án</div>`}`;
  }

  function paint() {
    if (stopped) return;
    const host = el.querySelector('#rvHost');
    if (!host) return;
    const docSel = el.querySelector('#rvDoc');
    if (docSel) {
      const cur = docId;
      docSel.innerHTML =
        `<option value="">Tất cả tài liệu</option>` +
        readyDocs()
          .map((d) => `<option value="${esc(d.id)}" ${d.id === cur ? 'selected' : ''}>${esc(d.title)}</option>`)
          .join('');
    }
    const countEl = el.querySelector('#rvCounts');
    if (countEl) countEl.innerHTML = countsChipsHtml();
    if (loading) {
      host.innerHTML = `<div class="loading-block"><span class="spinner"></span><span>Đang tải hàng đợi ôn tập…</span></div>`;
      return;
    }
    const card = current();
    if (!card || finished) {
      host.innerHTML = emptyOrDoneHtml();
      host.querySelector('[data-act="retry"]')?.addEventListener('click', () => fetchQueue(false));
      host.querySelector('[data-rv="reload"]')?.addEventListener('click', () => {
        finished = false;
        session = { answered: 0, remembered: 0, newDone: 0, again: 0 };
        fetchQueue(false);
      });
      host.querySelector('[data-rv="clear-doc"]')?.addEventListener('click', () => {
        docId = '';
        finished = false;
        fetchQueue(false);
      });
      return;
    }
    const sessionTotal = Math.max(session.answered + (queue.length - idx), 1);
    const pct = Math.round((session.answered / sessionTotal) * 100);
    host.innerHTML = `
      <div class="quiz-progress-row">
        <span>Tiến độ phiên: <b>${fmtNum(session.answered)}</b>/${fmtNum(session.answered + queue.length - idx)} thẻ</span>
        <div class="progress"><span style="width:${pct}%"></span></div>
        <span>Nhớ ${session.answered ? Math.round((session.remembered / session.answered) * 100) + '%' : '—'}</span>
      </div>
      <div class="flash-wrap">${cardHtml(card)}</div>`;
    host.querySelector('#rvReveal')?.addEventListener('click', reveal);
    host.querySelectorAll('[data-rate]').forEach((b) =>
      b.addEventListener('click', () => answer(Number(b.dataset.rate)))
    );
  }

  // keyboard shortcuts
  const onKey = (e) => {
    if (stopped || e.defaultPrevented) return;
    if (document.querySelector('.modal-backdrop, .image-zoom')) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if (typing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const card = current();
    if (!card || finished || loading) return;
    if (e.key === ' ' || e.key === 'Enter') {
      if (e.target.closest && e.target.closest('button, a')) return;
      e.preventDefault();
      if (!revealed) reveal();
      return;
    }
    if (revealed && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault();
      if (!busy) answer(Number(e.key));
    }
  };
  document.addEventListener('keydown', onKey);

  // layout
  el.innerHTML = `
    <div class="review-layout">
      <div class="page-head" style="margin-bottom:14px">
        <div>
          <h1>Ôn tập thẻ</h1>
          <p class="sub">Lặp lại ngắt quãng: nhớ đến đâu, đánh giá đến đó. Thẻ “Lại” sẽ quay lại cuối phiên.</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-ghost btn-sm" href="#/cards">${icon('cards', 15)} Quản lý thẻ</a>
        </div>
      </div>
      <div class="review-top">
        <div class="review-counts" id="rvCounts">${countsChipsHtml()}</div>
        <select class="input" id="rvDoc" style="width:auto;min-height:34px;padding:4px 32px 4px 10px;font-size:13px" aria-label="Lọc theo tài liệu"></select>
      </div>
      <div id="rvHost"></div>
    </div>`;
  const docSel = el.querySelector('#rvDoc');
  docSel.addEventListener('change', () => {
    docId = docSel.value;
    try {
      history.replaceState(null, '', docId ? `#/review?doc=${encodeURIComponent(docId)}` : '#/review');
    } catch {}
    fetchQueue(false);
  });

  await fetchQueue(false);

  return () => {
    stopped = true;
    document.removeEventListener('keydown', onKey);
  };
}
