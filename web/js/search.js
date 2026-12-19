// Global search (#/search?q=...&doc=...&aux=1) over full-text page index.
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  highlightSnippet,
  debounce,
  toast,
  emptyState,
  errorState,
  spinnerHtml,
} from './ui.js';
import { state, on } from './store.js';

const EXAMPLE_QUERIES = ['stakeholder', 'risk management', 'project charter', 'WBS', 'quality'];

export async function mount(el, ctx) {
  let stopped = false;
  let seq = 0;
  let lastKey = '';
  let searchTimer = null;

  const filter = {
    q: (ctx.query.get('q') || '').trim(),
    docId: ctx.query.get('doc') || '',
    excludeAux: ctx.query.get('aux') === '1',
    limit: 50,
  };

  const data = { loading: false, err: null, res: null, forQ: '' };

  const docs = () => state.docs || [];
  if (filter.docId && !docs().some((d) => d.id === filter.docId)) filter.docId = '';

  function docOptionsHtml() {
    return (
      `<option value="">Tất cả tài liệu</option>` +
      docs()
        .map(
          (d) =>
            `<option value="${esc(d.id)}" ${d.id === filter.docId ? 'selected' : ''}>${esc(d.title)}${d.status !== 'ready' ? ' (chưa sẵn sàng)' : ''}</option>`
        )
        .join('')
    );
  }

  function syncUrl() {
    const qs = new URLSearchParams();
    if (filter.q) qs.set('q', filter.q);
    if (filter.docId) qs.set('doc', filter.docId);
    if (filter.excludeAux) qs.set('aux', '1');
    const s = qs.toString();
    try {
      history.replaceState(null, '', '#/search' + (s ? '?' + s : ''));
    } catch {}
  }

  function shellHtml() {
    return `
      <div class="page-head">
        <div>
          <h1>Tìm kiếm toàn văn</h1>
          <p class="sub">Tra cứu nhanh mọi trang trong tài liệu của bạn bằng chỉ mục FTS5 — không cần mạng.</p>
        </div>
      </div>
      <div class="search-hero">
        <form class="search-big" id="srForm" role="search">
          <div class="input-wrap">
            ${icon('search', 18)}
            <input class="input" id="srInput" type="search" placeholder="Nhập từ khoá, ví dụ: stakeholder, risk management…" value="${esc(filter.q)}" autocomplete="off" spellcheck="false" aria-label="Từ khoá tìm kiếm" style="padding-left:42px">
            <button type="button" class="icon-btn sm" id="srClear" title="Xoá từ khoá" aria-label="Xoá từ khoá" style="display:${filter.q ? '' : 'none'}">${icon('x', 15)}</button>
          </div>
          <button class="btn btn-primary" type="submit" id="srGo" style="min-height:46px;padding:0 20px">${icon('search', 17)} Tìm</button>
        </form>
        <div class="search-filters">
          <label for="srDoc" style="font-weight:600">Trong tài liệu:</label>
          <select class="input" id="srDoc" aria-label="Lọc theo tài liệu">${docOptionsHtml()}</select>
          <label class="check" style="font-weight:500;color:var(--text-2)"><input type="checkbox" id="srAux" ${filter.excludeAux ? 'checked' : ''}> Bỏ trang phụ (bìa, mục lục, thuật ngữ)</label>
          <span class="spacer" style="flex:1"></span>
          <span id="srStatus" class="small muted"></span>
        </div>
      </div>
      <div id="srResults"></div>`;
  }

  function tipsHtml() {
    return `<div class="card">
      ${emptyState({
        iconName: 'search',
        title: 'Bắt đầu tra cứu tài liệu',
        text: 'Nhập một hoặc vài từ khoá ở ô trên rồi nhấn Enter. Kết quả hiển thị theo từng trang kèm đoạn trích được tô sáng — bấm vào để mở đúng trang trong trình đọc.',
        actionHtml: '',
      })}
      <div style="max-width:560px;margin:0 auto;padding:0 10px 14px">
        <div class="hint" style="margin-bottom:8px">${icon('lightbulb', 14)} Gợi ý: nhập từ khoá <b>có dấu</b> đúng như trong tài liệu (chỉ mục phân biệt dấu tiếng Việt); nhiều từ cách nhau bởi dấu cách sẽ tìm theo OR và xếp hạng theo độ liên quan.</div>
        <div class="chips" id="srExamples">
          ${EXAMPLE_QUERIES.map((s) => `<button type="button" class="chip" data-chip="${esc(s)}">${icon('search', 13)} ${esc(s)}</button>`).join('')}
        </div>
      </div>
    </div>`;
  }

  function resultsHtml() {
    const q = filter.q;
    if (!q) return tipsHtml();
    if (data.err) {
      return `<div class="card">${errorState(data.err)}</div>`;
    }
    if (data.loading && !data.res || data.forQ !== q) {
      return `<div class="card">${spinnerHtml('Đang tìm kiếm toàn văn…')}</div>`;
    }
    const res = data.res;
    if (!res) return '';
    const list = res.results || [];
    const tokens = res.tokens || [];
    const summary = `<div class="search-summary">
      <span>${icon('search', 13)} <b>${fmtNum(list.length)}</b> kết quả cho <b>“${esc(q)}”</b></span>
      <span>${icon('clock', 13)} ${fmtNum(res.tookMs || 0)} ms</span>
      ${tokens.length ? `<span>${tokens.map((t) => `<span class="query-token-chip">${esc(t)}</span>`).join(' ')}</span>` : ''}
      ${filter.docId ? `<button type="button" class="btn btn-ghost btn-sm" data-act="clear-doc" style="padding:2px 8px;min-height:24px;font-size:12px">${icon('x', 12)} Bỏ lọc tài liệu</button>` : ''}
      ${data.loading ? `<span>${icon('refresh', 12)} Đang cập nhật…</span>` : ''}
    </div>`;

    if (!list.length) {
      return `<div class="card">${emptyState({
        iconName: 'search',
        title: 'Không tìm thấy kết quả',
        text: `Không có trang nào khớp “${esc(q)}”${filter.docId ? ' trong tài liệu đã chọn' : ''}${filter.excludeAux ? ' (đang bỏ qua trang phụ)' : ''}. Thử từ khoá ngắn hơn, từ đồng nghĩa tiếng Anh, hoặc bỏ bớt bộ lọc.`,
        actionHtml:
          filter.docId || filter.excludeAux
            ? `<button type="button" class="btn btn-outline" data-act="clear-filters">${icon('refresh', 15)} Xoá bộ lọc</button>`
            : `<button type="button" class="btn btn-outline" data-act="focus-input">${icon('edit', 15)} Nhập từ khoá khác</button>`,
      })}</div>`;
    }

    const items = list
      .map(
        (r) => `<a class="search-result" href="#/read/${encodeURIComponent(r.docId)}/${r.page}">
          <div class="sr-head">
            <span class="sr-doc" style="display:inline-flex;align-items:center;gap:5px">${icon('bookOpen', 13)} ${esc(r.docTitle || r.docId)}</span>
            <span class="badge badge-accent">Trang ${r.page}</span>
            ${r.aux ? '<span class="badge badge-muted">Trang phụ</span>' : ''}
            ${r.sectionTitle ? `<span class="sr-sec">${esc(r.sectionTitle)}</span>` : ''}
            <span style="margin-left:auto;display:inline-flex;align-items:center;gap:3px">Mở trang ${icon('arrowRight', 13)}</span>
          </div>
          <div class="sr-snippet">${highlightSnippet(r.snippet || '')}</div>
        </a>`
      )
      .join('');

    const capped =
      list.length >= filter.limit
        ? `<div class="hint" style="margin-top:6px">${icon('info', 14)} Đang hiển thị tối đa ${fmtNum(filter.limit)} kết quả. Thêm từ khoá hoặc lọc theo tài liệu để thu hẹp kết quả.</div>`
        : '';

    return `<div>${summary}${items}${capped}</div>`;
  }

  function paintResults() {
    const host = el.querySelector('#srResults');
    if (!host) return;
    host.innerHTML = resultsHtml();
    bindResults(host);
    paintStatus();
  }

  function paintStatus() {
    const st = el.querySelector('#srStatus');
    if (!st) return;
    if (!filter.q) {
      st.textContent = '';
    } else if (data.loading) {
      st.innerHTML = `${icon('refresh', 12)} Đang tìm…`;
    } else if (data.res) {
      st.innerHTML = `${icon('info', 12)} Tối đa ${fmtNum(filter.limit)} trang · FTS5 cục bộ`;
    } else {
      st.textContent = '';
    }
  }

  function bindResults(host) {
    host.querySelector('[data-act="retry"]')?.addEventListener('click', () => runSearch(true));
    host.querySelector('[data-act="clear-doc"]')?.addEventListener('click', () => {
      filter.docId = '';
      const sel = el.querySelector('#srDoc');
      if (sel) sel.value = '';
      runSearch(true);
    });
    host.querySelector('[data-act="clear-filters"]')?.addEventListener('click', () => {
      filter.docId = '';
      filter.excludeAux = false;
      const sel = el.querySelector('#srDoc');
      if (sel) sel.value = '';
      const aux = el.querySelector('#srAux');
      if (aux) aux.checked = false;
      runSearch(true);
    });
    host.querySelector('[data-act="focus-input"]')?.addEventListener('click', () => {
      const inp = el.querySelector('#srInput');
      inp?.focus();
      inp?.select();
    });
    host.querySelectorAll('[data-chip]').forEach((b) =>
      b.addEventListener('click', () => {
        const inp = el.querySelector('#srInput');
        if (inp) {
          inp.value = b.dataset.chip;
          toggleClear();
        }
        filter.q = b.dataset.chip;
        runSearch(true);
      })
    );
  }

  function toggleClear() {
    const inp = el.querySelector('#srInput');
    const btn = el.querySelector('#srClear');
    if (inp && btn) btn.style.display = inp.value ? '' : 'none';
  }

  async function runSearch(immediate = false) {
    filter.q = (filter.q || '').trim();
    filter.limit = 50;
    syncUrl();
    const key = JSON.stringify([filter.q, filter.docId, filter.excludeAux]);
    const mySeq = ++seq;
    if (!filter.q) {
      data.loading = false;
      data.err = null;
      data.res = null;
      data.forQ = '';
      lastKey = '';
      paintResults();
      return;
    }
    lastKey = key;
    const hadRes = !!data.res && data.forQ === filter.q;
    if (!hadRes) {
      data.res = null;
      data.err = null;
    }
    data.loading = true;
    data.err = null;
    if (!hadRes) data.forQ = filter.q;
    if (!immediate) paintResults();
    else {
      if (!hadRes) paintResults();
      else paintStatus();
    }
    try {
      const qs = new URLSearchParams();
      qs.set('q', filter.q);
      qs.set('limit', String(filter.limit));
      if (filter.docId) qs.set('docId', filter.docId);
      if (filter.excludeAux) qs.set('excludeAux', '1');
      const res = await api('/search?' + qs.toString());
      if (stopped || mySeq !== seq) return;
      data.res = res;
      data.forQ = filter.q;
      data.loading = false;
      data.err = null;
      paintResults();
    } catch (e) {
      if (stopped || mySeq !== seq) return;
      data.loading = false;
      data.err = e.message || 'Không tìm kiếm được.';
      paintResults();
    }
  }

  // -------------------------------------------------------------------------
  // Mount
  // -------------------------------------------------------------------------
  el.innerHTML = shellHtml();
  paintResults();

  const form = el.querySelector('#srForm');
  const input = el.querySelector('#srInput');
  const clearBtn = el.querySelector('#srClear');
  const docSel = el.querySelector('#srDoc');
  const auxCb = el.querySelector('#srAux');

  const debounced = debounce(() => {
    const q = input.value.trim();
    if (q === filter.q && data.res && !data.err) return;
    filter.q = q;
    if (!q) {
      seq++;
      data.loading = false;
      data.err = null;
      data.res = null;
      data.forQ = '';
      syncUrl();
      paintResults();
    } else {
      runSearch(false);
    }
  }, 340);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    filter.q = input.value.trim();
    runSearch(true);
  });
  input.addEventListener('input', () => {
    toggleClear();
    debounced();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      input.value = '';
      toggleClear();
      filter.q = '';
      debounced.cancel?.();
      seq++;
      data.loading = false;
      data.err = null;
      data.res = null;
      data.forQ = '';
      syncUrl();
      paintResults();
    }
  });
  clearBtn.addEventListener('click', () => {
    input.value = '';
    toggleClear();
    debounced.cancel?.();
    filter.q = '';
    seq++;
    data.loading = false;
    data.err = null;
    data.res = null;
    data.forQ = '';
    syncUrl();
    paintResults();
    input.focus();
  });
  docSel.addEventListener('change', () => {
    filter.docId = docSel.value;
    filter.q = input.value.trim();
    if (filter.q) runSearch(true);
    else syncUrl();
  });
  auxCb.addEventListener('change', () => {
    filter.excludeAux = auxCb.checked;
    filter.q = input.value.trim();
    if (filter.q) runSearch(true);
    else syncUrl();
  });

  const offShell = on('shell', () => {
    if (stopped) return;
    if (filter.docId && !docs().some((d) => d.id === filter.docId)) {
      filter.docId = '';
      syncUrl();
    }
    const sel = el.querySelector('#srDoc');
    if (sel) sel.innerHTML = docOptionsHtml();
    paintStatus();
  });

  if (filter.q) await runSearch(true);
  else paintResults();

  return () => {
    stopped = true;
    offShell();
    try {
      debounced.cancel?.();
    } catch {}
  };
}
