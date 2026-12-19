// Auto-generated MCQ quiz (#/quiz).
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  toast,
  openModal,
  setBtnLoading,
  emptyState,
  errorState,
  loadingHtml,
  spinnerHtml,
} from './ui.js';
import { state, navigate, loadPrefs, savePref, syncShell, on } from './store.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export async function mount(el, ctx) {
  const readyDocs = () => (state.docs || []).filter((d) => d.status === 'ready');

  // ---------------- Setup state ----------------
  const prefs = loadPrefs();
  const setup = {
    docId: ctx.query.get('doc') || '',
    sectionId: ctx.query.get('section') || '',
    count: Math.max(3, Math.min(50, Number(state.settings.quizCount) || 10)),
  };
  if (setup.docId && !readyDocs().some((d) => d.id === setup.docId)) setup.docId = '';
  let sections = [];
  let loadingSections = false;

  // ---------------- Session state ----------------
  let stage = 'setup'; // 'setup' | 'loading' | 'active' | 'result'
  let questions = [];
  let answers = []; // index of chosen option or null
  let current = 0;
  let quizDocId = setup.docId || null;
  let quizSectionId = setup.sectionId || null;
  let quizScopeLabel = '';
  let pool = 0;
  let setupError = null;
  let stopped = false;
  let saving = false;
  let resultSaved = false;
  let activeController = null;

  function scopeLabelFor(docId, sectionId) {
    const doc = readyDocs().find((d) => d.id === docId);
    const sec = sections.find((s) => String(s.id) === String(sectionId));
    if (sec) return `${doc ? doc.title + ' · ' : ''}${sec.number ? sec.number + ' ' : ''}${sec.title}`;
    if (doc) return doc.title;
    return 'Tất cả tài liệu';
  }

  // ---------------- Setup view ----------------
  async function loadSections(docId, { resetSection = false } = {}) {
    sections = [];
    if (resetSection) setup.sectionId = '';
    if (!docId) return;
    loadingSections = true;
    try {
      const r = await api(`/docs/${encodeURIComponent(docId)}`);
      if (stopped) return;
      sections = (r.sections || []).filter((s) => s.level <= 4);
    } catch (e) {
      toast('Không tải được mục lục: ' + e.message, 'error');
    } finally {
      loadingSections = false;
    }
  }

  function renderSetup() {
    const docs = readyDocs();
    if (!docs.length) {
      el.innerHTML = `<div class="quiz-shell">
        <div class="page-head"><div><h1>Kiểm tra (Quiz)</h1><p class="sub">Trắc nghiệm tự sinh từ các khái niệm &amp; định nghĩa trong tài liệu.</p></div></div>
        <div class="card">${emptyState({
          iconName: 'quiz',
          title: 'Chưa có tài liệu nào để tạo quiz',
          text: 'Quiz được tạo tự động từ các khái niệm có định nghĩa rõ ràng trong tài liệu đã xử lý xong. Hãy thêm một tài liệu trước.',
          actionHtml: `<a class="btn btn-primary" href="#/library">${icon('bookOpen', 16)} Mở Thư viện</a>`,
        })}</div>
      </div>`;
      return;
    }
    const secOpts = sections
      .filter((s) => !s.isAux || s.level === 1)
      .filter((s) => s.level <= 3)
      .map((s) => {
        const indent = '\u00A0\u00A0'.repeat(Math.max(0, (s.level || 1) - 1));
        return `<option value="${s.id}" ${String(s.id) === String(setup.sectionId) ? 'selected' : ''}>${indent}${s.number ? esc(s.number) + ' ' : ''}${esc(s.title)} (tr. ${s.pageStart})</option>`;
      })
      .join('');
    const counts = [5, 10, 15, 20, 30];
    el.innerHTML = `<div class="quiz-shell">
      <div class="page-head">
        <div>
          <h1>Kiểm tra (Quiz)</h1>
          <p class="sub">Câu hỏi trắc nghiệm được tạo tự động từ các khái niệm &amp; định nghĩa — luyện nhớ chủ động.</p>
        </div>
      </div>
      <div class="card" style="padding:22px 24px">
        <div class="field-row">
          <div class="field">
            <label for="qzDoc">Phạm vi tài liệu</label>
            <select class="input" id="qzDoc">
              <option value="">Tất cả tài liệu</option>
              ${docs.map((d) => `<option value="${esc(d.id)}" ${d.id === setup.docId ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="qzSec">Phần / mục (tuỳ chọn)</label>
            <select class="input" id="qzSec" ${!setup.docId || loadingSections ? 'disabled' : ''}>
              <option value="">${loadingSections ? 'Đang tải mục lục…' : 'Toàn bộ tài liệu đã chọn'}</option>
              ${secOpts}
            </select>
            <div class="hint">Chọn một chương/mục để tập trung luyện phần đó (gồm cả các mục con).</div>
          </div>
        </div>
        <div class="field" style="margin-bottom:8px">
          <label>Số câu hỏi</label>
          <div class="chips" id="qzCount">
            ${counts.map((n) => `<button type="button" class="chip ${setup.count === n ? 'active' : ''}" data-n="${n}">${n} câu</button>`).join('')}
            <input class="input" id="qzCountCustom" type="number" min="3" max="50" value="${setup.count}" style="width:92px;min-height:32px;padding:4px 10px;font-size:13px" aria-label="Số câu tuỳ chọn">
          </div>
        </div>
        ${setupError ? `<div class="test-result bad" id="qzErr">${icon('alert', 15)} ${esc(setupError)}</div>` : ''}
        <div class="flex" style="margin-top:18px;gap:10px;flex-wrap:wrap">
          <button class="btn btn-primary btn-lg" id="qzStart">${icon('play', 18)} Bắt đầu làm quiz</button>
          <span class="muted small" style="display:inline-flex;align-items:center;gap:6px">${icon('info', 14)} Cần tối thiểu 5 khái niệm có định nghĩa trong phạm vi đã chọn.</span>
        </div>
      </div>
      <div class="hint" style="margin-top:14px;text-align:center">${icon('lightbulb', 14)} Mẹo: sau khi đọc một chương, hãy chọn đúng chương đó để kiểm tra mức độ ghi nhớ; làm quiz xong được tính vào nhiệm vụ hằng ngày.</div>
    </div>`;

    const docSel = el.querySelector('#qzDoc');
    const secSel = el.querySelector('#qzSec');
    docSel.addEventListener('change', async () => {
      setup.docId = docSel.value;
      setup.sectionId = '';
      setupError = null;
      secSel.disabled = true;
      secSel.innerHTML = '<option value="">Đang tải mục lục…</option>';
      await loadSections(setup.docId, { resetSection: true });
      if (!stopped && stage === 'setup') renderSetup();
    });
    secSel.addEventListener('change', () => {
      setup.sectionId = secSel.value;
      setupError = null;
      el.querySelector('#qzErr')?.remove();
    });
    el.querySelector('#qzCount').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-n]');
      if (!chip) return;
      setup.count = Number(chip.dataset.n);
      el.querySelector('#qzCountCustom').value = setup.count;
      el.querySelectorAll('#qzCount .chip').forEach((c) => c.classList.toggle('active', c === chip));
    });
    el.querySelector('#qzCountCustom').addEventListener('change', (e) => {
      const v = Math.max(3, Math.min(50, Math.round(Number(e.target.value) || 10)));
      setup.count = v;
      e.target.value = v;
      el.querySelectorAll('#qzCount .chip').forEach((c) => c.classList.toggle('active', Number(c.dataset.n) === v));
    });
    el.querySelector('#qzStart').addEventListener('click', startQuiz);
  }

  // ---------------- Start quiz ----------------
  async function startQuiz() {
    if (stage === 'loading') return;
    setupError = null;
    stage = 'loading';
    renderLoading();
    try {
      const body = { count: setup.count };
      if (setup.docId) body.docId = setup.docId;
      if (setup.sectionId) body.sectionId = Number(setup.sectionId);
      const r = await api('/quiz', { method: 'POST', body });
      if (stopped) return;
      questions = r.questions || [];
      answers = questions.map(() => null);
      current = 0;
      pool = r.pool || questions.length;
      quizDocId = r.docId || setup.docId || null;
      quizSectionId = r.sectionId || setup.sectionId || null;
      quizScopeLabel = scopeLabelFor(setup.docId, setup.sectionId);
      resultSaved = false;
      saving = false;
      stage = 'active';
      savePref('quizCount', setup.count);
      renderActive();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      syncShell(60);
    } catch (e) {
      if (stopped) return;
      stage = 'setup';
      renderSetup();
      const errEl = el.querySelector('#qzErr');
      if (!errEl) {
        const box = el.querySelector('.card');
        if (box) box.insertAdjacentHTML('beforeend', `<div class="test-result bad" id="qzErr">${icon('alert', 15)} ${esc(e.message || 'Không tạo được quiz.')}</div>`);
      } else {
        errEl.innerHTML = `${icon('alert', 15)} ${esc(e.message || 'Không tạo được quiz.')}`;
      }
    }
  }

  function renderLoading() {
    el.innerHTML = `<div class="quiz-shell">
      <div class="card"><div class="loading-block"><span class="spinner"></span><span>Đang tạo câu hỏi trắc nghiệm từ tài liệu…</span></div></div>
    </div>`;
  }

  // ---------------- Active quiz ----------------
  function answeredCount() {
    return answers.filter((a) => a !== null).length;
  }

  function renderActive() {
    const q = questions[current];
    if (!q) return;
    const chosen = answers[current];
    const answered = chosen !== null;
    const total = questions.length;
    const done = answeredCount();
    const correctSoFar = questions.reduce((acc, qq, i) => acc + (answers[i] !== null && answers[i] === qq.answer ? 1 : 0), 0);
    const pct = total ? Math.round((done / total) * 100) : 0;
    const isLast = current === total - 1;

    el.innerHTML = `<div class="quiz-shell">
      <div class="quiz-progress-row">
        <span><b>Câu ${current + 1}</b>/${total}</span>
        <div class="progress"><span style="width:${pct}%"></span></div>
        <span>${icon('checkCircle', 14)} Đúng ${correctSoFar}/${done || 0}</span>
        <button class="btn btn-ghost btn-sm" id="qzQuit" title="Thoát bài kiểm tra">${icon('x', 14)} Thoát</button>
      </div>
      <div class="quiz-card" id="qzCard">
        <div class="flex" style="gap:6px;flex-wrap:wrap;margin-bottom:12px">
          <span class="badge badge-accent">${icon('quiz', 12)} Trắc nghiệm</span>
          ${q.mode === 'def' ? '<span class="badge badge-muted">Chọn định nghĩa đúng</span>' : '<span class="badge badge-muted">Chọn khái niệm đúng</span>'}
          <span class="badge badge-muted">${fmtNum(pool)} khái niệm trong phạm vi</span>
        </div>
        <div class="quiz-q">${esc(q.question)}</div>
        <div class="quiz-options" id="qzOpts" role="group" aria-label="Các đáp án">
          ${q.options
            .map((opt, i) => {
              let cls = '';
              if (answered) {
                if (i === q.answer) cls = 'correct';
                else if (i === chosen) cls = 'wrong';
                else cls = 'dim';
              }
              return `<button type="button" class="quiz-opt ${cls}" data-opt="${i}" ${answered ? 'disabled' : ''}>
                <span class="key">${LETTERS[i] || i + 1}</span><span class="txt">${esc(opt)}</span>
              </button>`;
            })
            .join('')}
        </div>
        ${
          answered
            ? `<div class="quiz-feedback ${chosen === q.answer ? 'ok' : 'bad'}" id="qzFb">
                <span style="margin-top:1px">${icon(chosen === q.answer ? 'checkCircle' : 'xCircle', 18)}</span>
                <div class="fb-body">
                  <b>${chosen === q.answer ? 'Chính xác!' : `Chưa đúng. Đáp án đúng: ${esc(LETTERS[q.answer] || '')}. ${esc(String(q.options[q.answer] || '').slice(0, 220))}`}</b>
                  <div style="margin-top:6px;color:var(--text-2)">
                    <b>${esc(q.term)}</b>: ${esc(String(q.definition || '').slice(0, 420))}${String(q.definition || '').length > 420 ? '…' : ''}
                  </div>
                  <div style="margin-top:6px;font-size:12.5px">
                    ${quizDocId ? `<a href="#/read/${encodeURIComponent(quizDocId)}/${q.page || 1}">${icon('bookOpen', 12)} Xem nguồn — trang ${q.page || '?'}</a>` : ''}
                    ${q.explain && !quizDocId ? esc(q.explain) : ''}
                  </div>
                </div>
              </div>
              <div class="flex" style="justify-content:space-between;margin-top:16px;gap:8px;flex-wrap:wrap">
                <span class="muted small" style="display:inline-flex;align-items:center;gap:6px">${icon('keyboard', 14)} Phím 1–4 chọn đáp án · Enter câu tiếp</span>
                <button class="btn btn-primary" id="qzNext">${isLast ? `${icon('checkCircle', 16)} Xem kết quả` : `Câu tiếp theo ${icon('arrowRight', 15)}`}</button>
              </div>`
            : `<div class="hint" style="margin-top:14px;display:flex;align-items:center;gap:6px">${icon('keyboard', 14)} Chọn đáp án hoặc bấm phím 1–${q.options.length}. Trả lời xong sẽ thấy giải thích &amp; nguồn.</div>`
        }
      </div>
    </div>`;

    el.querySelector('#qzQuit').addEventListener('click', quitQuiz);
    el.querySelectorAll('[data-opt]').forEach((b) =>
      b.addEventListener('click', () => choose(Number(b.dataset.opt)))
    );
    el.querySelector('#qzNext')?.addEventListener('click', nextQuestion);
  }

  function choose(i) {
    if (stage !== 'active' || answers[current] !== null) return;
    const q = questions[current];
    if (!q || i < 0 || i >= q.options.length) return;
    answers[current] = i;
    renderActive();
    const fb = el.querySelector('#qzFb');
    if (fb) fb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function nextQuestion() {
    if (stage !== 'active' || answers[current] === null) return;
    if (current < questions.length - 1) {
      current++;
      renderActive();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      finishQuiz();
    }
  }

  async function quitQuiz() {
    const done = answeredCount();
    if (done > 0 && done < questions.length) {
      const ok = await confirmQuit();
      if (!ok) return;
    }
    stage = 'setup';
    setupError = null;
    await loadSections(setup.docId);
    if (stopped) return;
    if (setup.sectionId && !sections.some((s) => String(s.id) === String(setup.sectionId))) setup.sectionId = '';
    renderSetup();
  }

  function confirmQuit() {
    return new Promise((resolve) => {
      let result = false;
      const m = openModal({
        title: 'Thoát bài kiểm tra?',
        html: `<div class="confirm-text">Bạn đã trả lời ${answeredCount()}/${questions.length} câu. Thoát bây giờ thì bài làm sẽ không được lưu vào thống kê.</div>`,
        footer: `<button class="btn btn-ghost" data-act="cancel">Làm tiếp</button><button class="btn btn-danger" data-act="ok">Thoát</button>`,
        onClose: () => resolve(result),
      });
      m.footEl.querySelector('[data-act="cancel"]').addEventListener('click', () => m.close(false));
      m.footEl.querySelector('[data-act="ok"]').addEventListener('click', () => {
        result = true;
        m.close(true);
      });
    });
  }

  // ---------------- Result ----------------
  async function finishQuiz() {
    stage = 'result';
    const total = questions.length;
    const correct = questions.reduce((acc, q, i) => acc + (answers[i] === q.answer ? 1 : 0), 0);
    const pct = total ? Math.round((correct / total) * 100) : 0;
    renderResult({ total, correct, pct, saved: 'saving', saveError: null });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (saving) return;
    saving = true;
    try {
      await api('/quiz/result', {
        method: 'POST',
        body: { docId: quizDocId, total, correct, scope: quizScopeLabel.slice(0, 200) },
      });
      resultSaved = true;
      if (!stopped) {
        const box = el.querySelector('#qzSaveState');
        if (box) box.innerHTML = `${icon('checkCircle', 14)} Đã lưu kết quả vào thống kê.`;
      }
      syncShell(30);
    } catch (e) {
      saving = false;
      if (!stopped) {
        const box = el.querySelector('#qzSaveState');
        if (box) box.innerHTML = `<span class="muted">Chưa lưu được kết quả: ${esc(e.message || 'lỗi')}</span> <button class="btn btn-ghost btn-sm" id="qzRetrySave">${icon('refresh', 13)} Lưu lại</button>`;
        el.querySelector('#qzRetrySave')?.addEventListener('click', retrySave);
      }
    }
  }

  async function retrySave() {
    if (saving) return;
    const total = questions.length;
    const correct = questions.reduce((acc, q, i) => acc + (answers[i] === q.answer ? 1 : 0), 0);
    saving = true;
    try {
      await api('/quiz/result', {
        method: 'POST',
        body: { docId: quizDocId, total, correct, scope: quizScopeLabel.slice(0, 200) },
      });
      resultSaved = true;
      const box = el.querySelector('#qzSaveState');
      if (box) box.innerHTML = `${icon('checkCircle', 14)} Đã lưu kết quả vào thống kê.`;
      syncShell(30);
    } catch (e) {
      saving = false;
      toast(e.message, 'error');
    }
  }

  function adviceFor(pct) {
    if (pct >= 90) return { title: 'Xuất sắc!', text: 'Bạn nắm rất vững các khái niệm trong phạm vi này. Hãy chuyển sang chương tiếp theo hoặc tăng số câu hỏi.' };
    if (pct >= 70) return { title: 'Khá tốt!', text: 'Phần lớn khái niệm đã nắm được. Xem lại các câu sai bên dưới và thử tạo thẻ ghi nhớ cho các khái niệm còn nhầm.' };
    if (pct >= 50) return { title: 'Cần ôn thêm', text: 'Bạn nhớ khoảng một nửa. Hãy đọc lại phần nguồn của các câu sai, rồi làm lại quiz hoặc luyện thẻ ghi nhớ.' };
    return { title: 'Nên học lại phần này', text: 'Đừng lo — hãy đọc lại các trang nguồn bên dưới, ghi chú các khái niệm chính và thử lại sau khi ôn thẻ ghi nhớ.' };
  }

  function renderResult({ total, correct, pct, saved, saveError }) {
    const adv = adviceFor(pct);
    const wrong = questions
      .map((q, i) => ({ q, chosen: answers[i], i }))
      .filter((x) => x.chosen !== x.q.answer);
    const reviewList = (wrong.length ? wrong : []).map(({ q, chosen }) => {
      const chosenTxt = chosen != null ? q.options[chosen] : '(bỏ trống)';
      const rightTxt = q.options[q.answer];
      return `<div class="quiz-review-item">
        <div class="q">${esc(q.question)}</div>
        <div class="opt-bad" style="white-space:pre-line">${icon('xCircle', 13)} Bạn chọn: ${esc(String(chosenTxt).slice(0, 260))}</div>
        <div class="opt-ok" style="white-space:pre-line">${icon('checkCircle', 13)} Đáp án: ${esc(String(rightTxt).slice(0, 260))}</div>
        <div class="muted" style="margin-top:4px"><b>${esc(q.term)}</b>: ${esc(String(q.definition || '').slice(0, 300))}${String(q.definition || '').length > 300 ? '…' : ''}
          ${quizDocId ? ` · <a href="#/read/${encodeURIComponent(quizDocId)}/${q.page || 1}" style="text-decoration:underline">trang ${q.page || '?'}</a>` : ''}
        </div>
      </div>`;
    }).join('');

    el.innerHTML = `<div class="quiz-shell">
      <div class="card" style="text-align:center;padding:28px 24px 24px">
        <div class="eyebrow">Kết quả bài kiểm tra</div>
        <div class="quiz-score-ring" style="--pct:${pct}"><b>${pct}%</b></div>
        <h2 style="margin:0 0 4px">${esc(adv.title)}</h2>
        <p class="muted" style="max-width:520px;margin:0 auto 16px;font-size:14px;line-height:1.55">${esc(adv.text)}</p>
        <div class="plan-stats" style="max-width:520px;margin:0 auto 16px;text-align:left">
          <div class="plan-stat"><b>${correct}/${total}</b><span>câu trả lời đúng</span></div>
          <div class="plan-stat"><b>${total - correct}</b><span>câu cần xem lại</span></div>
          <div class="plan-stat"><b>${fmtNum(pool)}</b><span>khái niệm trong phạm vi</span></div>
        </div>
        <div class="hint" id="qzSaveState" style="justify-content:center">${saved === 'saving' ? `${spinnerHtml('Đang lưu kết quả…')}` : saved === 'error' ? esc(saveError || 'Chưa lưu được kết quả.') : resultSaved ? `${icon('checkCircle', 14)} Đã lưu kết quả vào thống kê.` : ''}</div>
        <div class="empty-actions" style="margin-top:16px">
          <button class="btn btn-primary" id="qzAgain">${icon('refresh', 16)} Làm đề mới cùng phạm vi</button>
          <button class="btn btn-outline" id="qzChange">${icon('settings', 16)} Đổi phạm vi</button>
          ${quizDocId ? `<a class="btn btn-outline" href="#/cards?suggest=${encodeURIComponent(quizDocId)}">${icon('cards', 16)} Tạo thẻ từ tài liệu</a>` : ''}
          <a class="btn btn-ghost" href="#/">${icon('home', 16)} Về Tổng quan</a>
        </div>
      </div>
      ${
        wrong.length
          ? `<div class="card" style="margin-top:16px">
              <div class="panel-title">${icon('list', 16)} Các câu cần xem lại (${wrong.length})</div>
              ${reviewList}
            </div>`
          : `<div class="card" style="margin-top:16px;text-align:center;padding:22px">
              <div class="empty-ic" style="margin:0 auto 8px;background:var(--success-soft);color:var(--success)">${icon('checkCircle', 26)}</div>
              <b>Không có câu nào sai!</b>
              <div class="muted small" style="margin-top:4px">Thử làm đề mới để kiểm tra lại với bộ câu hỏi khác.</div>
            </div>`
      }
    </div>`;

    el.querySelector('#qzAgain').addEventListener('click', async () => {
      stage = 'loading';
      renderLoading();
      try {
        const body = { count: setup.count };
        if (quizDocId) body.docId = quizDocId;
        if (quizSectionId) body.sectionId = Number(quizSectionId);
        const r = await api('/quiz', { method: 'POST', body });
        if (stopped) return;
        questions = r.questions || [];
        answers = questions.map(() => null);
        current = 0;
        pool = r.pool || questions.length;
        quizDocId = r.docId || quizDocId;
        quizSectionId = r.sectionId || quizSectionId;
        saving = false;
        resultSaved = false;
        stage = 'active';
        renderActive();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (e) {
        toast(e.message || 'Không tạo được đề mới.', 'error');
        stage = 'result';
        renderResult({ total, correct, pct, saved: resultSaved ? 'saved' : 'error', saveError: null });
      }
    });
    el.querySelector('#qzChange').addEventListener('click', async () => {
      stage = 'setup';
      await loadSections(setup.docId);
      if (stopped) return;
      if (setup.sectionId && !sections.some((s) => String(s.id) === String(setup.sectionId))) setup.sectionId = '';
      renderSetup();
    });
  }

  // ---------------- Keyboard ----------------
  const onKey = (e) => {
    if (stopped || stage !== 'active' || e.defaultPrevented) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.modal-backdrop')) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if (typing) return;
    const q = questions[current];
    if (!q) return;
    const key = e.key.toLowerCase();
    if (answers[current] === null) {
      const idxByKey = LETTERS.findIndex((l) => l.toLowerCase() === key);
      const idxByNum = /^[1-6]$/.test(key) ? Number(key) - 1 : -1;
      const idx = idxByNum >= 0 ? idxByNum : idxByKey;
      if (idx >= 0 && idx < q.options.length) {
        e.preventDefault();
        choose(idx);
      }
    } else if (e.key === 'Enter' && !(e.target.closest && e.target.closest('a, button'))) {
      e.preventDefault();
      nextQuestion();
    } else if (key === 'n') {
      e.preventDefault();
      nextQuestion();
    }
  };
  document.addEventListener('keydown', onKey);

  // ---------------- Boot ----------------
  if (setup.docId) await loadSections(setup.docId);
  if (stopped) return;
  renderSetup();
  return () => {
    stopped = true;
    document.removeEventListener('keydown', onKey);
    try {
      activeController?.abort();
    } catch {}
  };
}
