// Reader (#/read/:docId/:page) — clean reflowed text + page image, highlights, notes, bookmarks, progress.
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  copyText,
  toast,
  openModal,
  confirmDialog,
  openModal as _openModal,
  tableHtml,
  highlightSnippet,
  HL_COLORS,
  normalizeColor,
  errorState,
  fmtTime,
} from './ui.js';
import { state, navigate, loadPrefs, savePref, syncShell, emit } from './store.js';

const COLOR_LABEL = Object.fromEntries(HL_COLORS.map((c) => [c.id, c.label]));
const KIND_ICON = { highlight: 'edit', note: 'notes', bookmark: 'bookmark' };

function normText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .toLowerCase();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}
function localIsoNow() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function blkText(b) {
  return (b.k === 'li' ? '• ' : '') + String(b.t == null ? '' : b.t);
}

function sectionLabel(s) {
  if (!s) return '';
  return `${s.number ? s.number + ' ' : ''}${s.title || ''}`.trim();
}

function settingsPut(body) {
  api('/settings', { method: 'PUT', body }).catch(() => {});
}

export async function mount(el, ctx) {
  const docId = ctx.parts[0] || '';
  const pageParam = ctx.parts[1];

  // If page missing, resolve from the document's saved position.
  if (!pageParam) {
    try {
      const d = await api(`/docs/${encodeURIComponent(docId)}`);
      const p = d.doc.last_page || d.doc.first_page || 1;
      navigate(`/read/${encodeURIComponent(docId)}/${p}`, null, { replace: true });
    } catch (e) {
      renderFatal(e.message);
    }
    return;
  }

  const page = Math.max(1, parseInt(pageParam, 10) || 1);

  function renderFatal(message) {
    el.innerHTML = `<div style="max-width:620px;margin:36px auto;padding:0 16px">
      <div class="card">${errorState(message)}
        <div style="text-align:center;display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding-bottom:8px">
          <a class="btn btn-primary" href="#/library">${icon('bookOpen', 16)} Về Thư viện</a>
          <a class="btn btn-outline" href="#/">${icon('home', 16)} Tổng quan</a>
        </div>
      </div>
    </div>`;
    el.querySelector('[data-act="retry"]')?.addEventListener('click', () => {
      mount(el, ctx);
    });
  }

  let detail;
  let data;
  try {
    [detail, data] = await Promise.all([
      api(`/docs/${encodeURIComponent(docId)}`),
      api(`/docs/${encodeURIComponent(docId)}/pages/${page}`),
    ]);
  } catch (e) {
    renderFatal(e.message || 'Không tải được trang.');
    return;
  }

  const docInfo = detail.doc;
  if (docInfo.status !== 'ready') {
    el.innerHTML = `<div style="max-width:560px;margin:36px auto;padding:0 16px"><div class="card">${errorState(
      'Tài liệu chưa sẵn sàng để đọc (đang xử lý hoặc gặp lỗi).'
    )}<div style="text-align:center;padding-bottom:8px"><a class="btn btn-primary" href="#/library">${icon('bookOpen', 16)} Về Thư viện</a></div></div></div>`;
    el.querySelector('[data-act="retry"]')?.addEventListener('click', () => mount(el, ctx));
    return;
  }

  const sections = detail.sections || [];
  const blocks = data.blocks || [];
  let annotations = (data.annotations || []).map((a) => ({ ...a }));
  let read = !!data.read;
  let mode = ['split', 'text', 'image'].includes(state.settings.readerMode) ? state.settings.readerMode : 'split';
  let fontSize = Math.max(13, Math.min(30, Number(state.settings.readerFont) || 18));
  let outlineOpen = window.innerWidth > 900 ? loadPrefs().outlineOpen !== false : false;
  let sideTab = 'outline';
  let outlineFilter = '';
  const pref = loadPrefs();

  // canonical text offsets
  const blockStart = [];
  {
    let pos = 0;
    for (let i = 0; i < blocks.length; i++) {
      blockStart[i] = pos;
      pos += blkText(blocks[i]).length + 1;
    }
  }
  const canonical = blocks.map(blkText).join('\n');

  let selToolbar = null;
  let pendingSel = null;
  let zoomEl = null;
  let readerText = null;
  let readerMain = null;
  let outlineEl = null;
  let shellEl = null;
  let stopped = false;
  let pendingSeconds = 0;
  let heartbeatTimer = null;

  // -------------------------------------------------------------------------
  // Shell rendering
  // -------------------------------------------------------------------------
  function toolbarHtml() {
    const prevPage = data.prevContent;
    const nextPage = data.nextContent;
    return `
      <div class="reader-bar">
        <a class="icon-btn" href="#/library" title="Về thư viện" aria-label="Về thư viện">${icon('arrowLeft', 18)}</a>
        <button class="icon-btn ${outlineOpen ? 'active' : ''}" id="outlineBtn" title="Mục lục (O)" aria-label="Bật/tắt mục lục">${icon('list', 18)}</button>
        <div class="reader-bar-title">
          <b title="${esc(docInfo.title)}">${esc(docInfo.title)}</b>
          <span id="barSub">${data.section ? esc(sectionLabel(data.section)) : esc(data.label ? 'Trang in ' + data.label : 'Trang ' + page)}</span>
        </div>
        <div class="reader-bar-group" aria-label="Chuyển trang">
          <button class="icon-btn" id="prevBtn" ${prevPage == null ? 'disabled' : ''} title="Trang nội dung trước (←)" aria-label="Trang trước">${icon('chevronLeft', 18)}</button>
          <span style="font-size:12.5px;font-weight:700;padding:0 4px;min-width:52px;text-align:center">${page}/${data.total}</span>
          <button class="icon-btn" id="nextBtn" ${nextPage == null ? 'disabled' : ''} title="Trang nội dung tiếp (→)" aria-label="Trang sau">${icon('chevronRight', 18)}</button>
        </div>
        <div class="reader-seg" role="group" aria-label="Chế độ đọc">
          <button type="button" data-mode="split" class="${mode === 'split' ? 'active' : ''}" title="Chia đôi: văn bản và ảnh trang">${icon('columns', 14)}<span class="seg-label">Chia đôi</span></button>
          <button type="button" data-mode="text" class="${mode === 'text' ? 'active' : ''}" title="Chỉ văn bản (dễ đọc, tìm kiếm, đánh dấu)">${icon('text', 14)}<span class="seg-label">Văn bản</span></button>
          <button type="button" data-mode="image" class="${mode === 'image' ? 'active' : ''}" title="Ảnh trang gốc">${icon('image', 14)}<span class="seg-label">Ảnh trang</span></button>
        </div>
        <div class="reader-bar-group" aria-label="Cỡ chữ">
          <button class="icon-btn" id="fontMinus" title="Giảm cỡ chữ" aria-label="Giảm cỡ chữ" style="font-size:12px;font-weight:700">A−</button>
          <button class="icon-btn" id="fontPlus" title="Tăng cỡ chữ" aria-label="Tăng cỡ chữ" style="font-size:15px;font-weight:700">A+</button>
        </div>
        <button class="btn btn-sm ${read ? 'btn-success' : 'btn-outline'}" id="readToggle" title="Đánh dấu trang đã đọc (M)"></button>
        <button class="icon-btn ${hasBookmark() ? 'active' : ''}" id="bookmarkBtn" title="Đánh dấu trang (B)" aria-label="Đánh dấu trang">${icon('bookmark', 18)}</button>
        <button class="icon-btn" id="notePageBtn" title="Thêm ghi chú cho trang" aria-label="Thêm ghi chú cho trang">${icon('notes', 18)}</button>
      </div>`;
  }

  function imageFrameHtml() {
    if (!data.img) return '';
    return `<div class="reader-image-frame" data-zoom title="Bấm để phóng to ảnh trang">
        <img loading="lazy" decoding="async" src="${esc(data.img)}" alt="Ảnh trang ${page} của ${esc(docInfo.title)}">
      </div>
      <div class="reader-image-cap">Ảnh trang ${page}${data.pw ? ` · ${data.pw}×${data.ph}px` : ''} · bấm để phóng to</div>`;
  }

  function textColHtml() {
    const sec = data.section;
    const hasImg = !!data.img;
    return `
      <div class="page-flags">
        <span class="badge badge-accent">Trang ${page} / ${data.total}</span>
        ${data.label ? `<span class="badge badge-muted">Số trang in: ${esc(data.label)}</span>` : ''}
        ${data.aux ? `<span class="badge badge-muted">Trang phụ</span>` : ''}
        ${data.ocr ? `<span class="badge badge-muted">OCR</span>` : ''}
        <span class="badge badge-muted">${fmtNum(data.words || 0)} từ</span>
        <span id="readFlag" style="display:${read ? '' : 'none'}"><span class="badge badge-success">${icon('check', 12)} Đã đọc</span></span>
      </div>
      ${sec ? `<div class="page-title-block"><div class="plabel">${icon('bookOpen', 13)} ${esc(docInfo.title)}</div><div class="psec">${esc(sectionLabel(sec))}</div></div>` : ''}
      <div class="reader-text" id="readerText" lang="en"></div>
      <div class="reader-nav">
        <button class="btn btn-outline btn-sm" id="prevBottom" ${data.prevContent == null ? 'disabled' : ''}>${icon('arrowLeft', 15)} Trang trước</button>
        <button class="btn btn-outline btn-sm" id="markReadBottom" type="button"></button>
        ${data.nextContent != null
          ? `<button class="btn btn-primary btn-sm" id="nextBottom">Trang tiếp theo ${icon('arrowRight', 15)}</button>`
          : `<a class="btn btn-primary btn-sm" href="#/quiz?doc=${encodeURIComponent(docId)}">${icon('quiz', 15)} Học xong — làm Quiz</a>`}
      </div>
      <div class="reader-status-line">
        <span>${icon('keyboard', 14)} Phím tắt: ← → chuyển trang · M đánh dấu đã đọc · B đánh dấu trang · O mục lục</span>
        ${hasImg && mode === 'text' ? `<button class="btn btn-ghost btn-sm" id="showImageBtn">${icon('image', 14)} Xem ảnh trang gốc</button>` : ''}
      </div>`;
  }

  function renderShell() {
    el.innerHTML = `<div class="reader-shell mode-${mode}" id="readerShell">
      ${toolbarHtml()}
      <div class="reader-body">
        <aside class="reader-outline ${outlineOpen ? '' : 'closed'}" id="readerOutline" aria-label="Mục lục và ghi chú trang">
          <div class="reader-side-tabs" role="tablist">
            <button type="button" data-side="outline" class="active" role="tab">${icon('list', 14)} Mục lục</button>
            <button type="button" data-side="page" role="tab">${icon('notes', 14)} Trang này <span id="sidePageCount"></span></button>
          </div>
          <div id="sideContent"></div>
        </aside>
        <div class="reader-main" id="readerMain" tabindex="-1">
          <div class="reader-main-inner">
            <div class="reader-mobile-img" id="mobileImg"></div>
            <div class="reader-columns">
              <div class="reader-text-col" id="textCol">${textColHtml()}</div>
              <aside class="reader-image-col" id="imageCol" aria-label="Ảnh trang gốc"></aside>
            </div>
          </div>
        </div>
      </div>
    </div>`;
    shellEl = el.querySelector('#readerShell');
    readerText = el.querySelector('#readerText');
    readerMain = el.querySelector('#readerMain');
    outlineEl = el.querySelector('#readerOutline');
    // image column
    const imgCol = el.querySelector('#imageCol');
    if (data.img) imgCol.innerHTML = imageFrameHtml();
    else imgCol.innerHTML = `<div class="page-empty-note">${icon('fileText', 22)}<div style="margin-top:6px">Tài liệu này không có ảnh trang gốc (văn bản thuần / Markdown).</div></div>`;
    if (data.img && window.innerWidth <= 720) {
      const mi = el.querySelector('#mobileImg');
      mi.innerHTML = imageFrameHtml();
    }
    paintText();
    paintReadUi();
    renderSide();
    bindShell();
  }

  function hasBookmark() {
    return annotations.some((a) => a.kind === 'bookmark');
  }

  // -------------------------------------------------------------------------
  // Text rendering with highlights
  // -------------------------------------------------------------------------
  function annsForBlock(start, len) {
    return annotations
      .filter(
        (a) =>
          a.kind === 'highlight' &&
          a.start_off != null &&
          a.end_off != null &&
          Number(a.end_off) > start &&
          Number(a.start_off) < start + len
      )
      .map((a) => ({
        ann: a,
        la: Math.max(0, Number(a.start_off) - start),
        lz: Math.min(len, Number(a.end_off) - start),
        ge: Number(a.end_off),
      }))
      .filter((x) => x.lz > x.la)
      .sort((x, y) => x.la - y.la || x.lz - y.lz);
  }

  function markedHtml(full, start, bi) {
    const len = full.length;
    const hits = annsForBlock(start, len);
    if (!hits.length) return esc(full);
    const bounds = new Set([0, len]);
    for (const h of hits) {
      bounds.add(h.la);
      bounds.add(h.lz);
    }
    const pts = [...bounds].sort((a, b) => a - b);
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const z = pts[i + 1];
      if (z <= a) continue;
      // topmost covering annotation = last in list
      let cover = null;
      let coverHit = null;
      for (const h of hits) {
        if (h.la <= a && h.lz >= z) {
          cover = h.ann;
          coverHit = h;
        }
      }
      const last = segs[segs.length - 1];
      if (last && last.ann && cover && last.ann.id === cover.id && last.z === a) {
        last.z = z;
        last.hit = coverHit;
      } else {
        segs.push({ a, z, ann: cover, hit: coverHit });
      }
    }
    let html = '';
    for (const s of segs) {
      const txt = esc(full.slice(s.a, s.z));
      if (!s.ann) {
        html += txt;
        continue;
      }
      const color = normalizeColor(s.ann.color);
      html += `<mark class="hl hl-${color}${s.ann.note ? ' has-note' : ''}" data-ann="${esc(s.ann.id)}" title="${esc(
        s.ann.note ? 'Ghi chú: ' + String(s.ann.note).slice(0, 140) : 'Đánh dấu — bấm để sửa'
      )}">${txt}</mark>`;
      // note pin only in the block that contains the annotation's actual end
      if (s.ann.note && start + s.z === Number(s.ann.end_off)) {
        html += `<span class="blk-note-pin" data-open-ann="${esc(s.ann.id)}" role="button" aria-label="Mở ghi chú"></span>`;
      }
    }
    return html;
  }

  function blocksHtml() {
    if (!blocks.length) {
      return `<div class="page-empty-note">${icon('fileText', 26)}<div style="margin-top:8px">Trang này không có văn bản trích xuất — có thể là trang trống, hình ảnh hoặc sơ đồ.${
        data.img ? ' Hãy xem ảnh trang gốc bên cạnh.' : ''
      }</div></div>`;
    }
    let out = '';
    blocks.forEach((b, i) => {
      const full = blkText(b);
      const start = blockStart[i];
      if (b.k === 'table') {
        out += `<div class="blk blk-table" data-bi="${i}">${tableHtml(b.t)}</div>`;
        return;
      }
      const inner = markedHtml(full, start, i);
      const lv = Math.max(1, Math.min(4, Number(b.lv) || 1));
      if (b.k === 'h') out += `<div class="blk blk-h lv-${lv}" data-bi="${i}" role="heading" aria-level="${lv + 1}">${inner}</div>`;
      else if (b.k === 'li') out += `<div class="blk blk-li" data-bi="${i}">${inner}</div>`;
      else if (b.k === 'cap') out += `<div class="blk blk-cap" data-bi="${i}">${inner}</div>`;
      else out += `<div class="blk blk-p" data-bi="${i}">${inner}</div>`;
    });
    return out;
  }

  function paintText() {
    if (!readerText) return;
    readerText.innerHTML = blocksHtml();
  }

  function paintReadUi() {
    const btn = el.querySelector('#readToggle');
    if (btn) {
      btn.className = `btn btn-sm ${read ? 'btn-success' : 'btn-outline'}`;
      btn.innerHTML = `${icon(read ? 'checkCircle' : 'check', 15)} ${read ? 'Đã đọc' : 'Đánh dấu đã đọc'}`;
    }
    const flag = el.querySelector('#readFlag');
    if (flag) flag.style.display = read ? '' : 'none';
    const bottom = el.querySelector('#markReadBottom');
    if (bottom) {
      bottom.innerHTML = read ? `${icon('checkCircle', 15)} Đã đọc` : `${icon('check', 15)} Đánh dấu đã đọc`;
      bottom.classList.toggle('btn-success', read);
    }
    const bm = el.querySelector('#bookmarkBtn');
    if (bm) bm.classList.toggle('active', hasBookmark());
  }

  // -------------------------------------------------------------------------
  // Sidebar (outline + page annotations)
  // -------------------------------------------------------------------------
  function outlineItemsHtml() {
    const f = normText(outlineFilter).trim();
    const activeId = data.section ? data.section.id : null;
    return sections
      .map((s) => {
        if (f && !normText(`${s.number || ''} ${s.title || ''}`).includes(f)) return '';
        const lv = Math.max(1, Math.min(4, Number(s.level) || 1));
        const cls = s.isAux ? 'aux' : `lv${lv}`;
        return `<a class="ol-item ${cls} ${s.id === activeId ? 'active' : ''}" href="#/read/${encodeURIComponent(docId)}/${s.pageStart}" data-sec="${s.id}">
          ${s.number ? `<span class="num">${esc(s.number)}</span>` : ''}<span>${esc(s.title)}</span><span class="pg">tr. ${s.pageStart}</span>
        </a>`;
      })
      .join('');
  }

  function annKindLabel(kind) {
    return kind === 'highlight' ? 'Đánh dấu' : kind === 'note' ? 'Ghi chú' : 'Bookmark';
  }

  function pageAnnHtml() {
    const list = annotations.slice().sort((a, b) => {
      const ao = a.start_off != null ? Number(a.start_off) : 1e12;
      const bo = b.start_off != null ? Number(b.start_off) : 1e12;
      return ao - bo || String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
    if (!list.length) return `<div class="hint" style="padding:10px 4px">Chưa có đánh dấu, ghi chú hay bookmark nào trên trang này.<br><br>Bôi đen một đoạn văn bản để đánh dấu màu hoặc thêm ghi chú; dùng nút ${icon('bookmark', 12)} để đánh dấu trang.</div>`;
    return `<div class="page-ann-list">${list
      .map((a) => {
        const color = a.kind === 'highlight' ? normalizeColor(a.color) : a.color || 'amber';
        return `<button type="button" class="page-ann-item c-${esc(color)}" data-open-ann="${esc(a.id)}">
          <span class="pa-head" style="display:flex">${icon(KIND_ICON[a.kind] || 'edit', 13)} ${esc(annKindLabel(a.kind))}${a.kind === 'highlight' ? ` · ${esc(COLOR_LABEL[color] || color)}` : ''}<span style="margin-left:auto">${esc(fmtTime(a.created_at))}</span></span>
          ${a.text && a.kind !== 'note' ? `<span class="pa-quote" style="display:block">${esc(String(a.text).slice(0, 220))}${String(a.text).length > 220 ? '…' : ''}</span>` : ''}
          ${a.note ? `<span class="pa-note" style="display:block">${esc(a.note)}</span>` : ''}
          ${a.kind === 'note' && a.text ? `<span class="pa-note" style="display:block">${esc(a.text)}</span>` : ''}
        </button>`;
      })
      .join('')}</div>`;
  }

  function renderSide(keepOutlineFocus = false) {
    const aside = outlineEl;
    if (!aside) return;
    const cnt = annotations.length;
    aside.querySelectorAll('.reader-side-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.side === sideTab));
    const cEl = aside.querySelector('#sidePageCount');
    if (cEl) cEl.textContent = cnt ? `(${cnt})` : '';
    const host = aside.querySelector('#sideContent');
    if (sideTab === 'outline') {
      host.innerHTML = `<div class="outline-search"><input class="input" id="olFilter" type="search" placeholder="Lọc mục lục…" value="${esc(outlineFilter)}" autocomplete="off"></div>
        <div class="outline-tree" id="olTree">${outlineItemsHtml()}</div>`;
      const inp = host.querySelector('#olFilter');
      inp.addEventListener('input', () => {
        outlineFilter = inp.value;
        host.querySelector('#olTree').innerHTML = outlineItemsHtml();
        scrollActiveOutline();
      });
      scrollActiveOutline();
      if (keepOutlineFocus) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else {
      host.innerHTML = pageAnnHtml();
      host.querySelectorAll('[data-open-ann]').forEach((n) =>
        n.addEventListener('click', () => openAnnEditor(n.dataset.openAnn))
      );
    }
  }

  function scrollActiveOutline() {
    if (!outlineEl || sideTab !== 'outline') return;
    const act = outlineEl.querySelector('.ol-item.active');
    if (!act) return;
    try {
      act.scrollIntoView({ block: 'center' });
    } catch {}
  }

  // -------------------------------------------------------------------------
  // Progress tracking
  // -------------------------------------------------------------------------
  function flushSeconds() {
    const sec = Math.min(120, Math.round(pendingSeconds));
    if (sec <= 0) return;
    pendingSeconds = 0;
    try {
      fetch('/api/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ docId, page, seconds: sec }),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  }

  // initial registration of visit (updates last_at, does not mark read)
  api('/progress', { method: 'POST', body: { docId, page } }).catch(() => {});

  function startHeartbeat() {
    heartbeatTimer = setInterval(() => {
      if (stopped) return;
      if (document.hidden) return;
      if (document.querySelector('.image-zoom')) return;
      pendingSeconds += 15;
      flushSeconds();
    }, 15000);
  }
  startHeartbeat();

  function onVisibility() {
    if (document.hidden) flushSeconds();
  }
  document.addEventListener('visibilitychange', onVisibility);

  // -------------------------------------------------------------------------
  // Selection toolbar & highlights
  // -------------------------------------------------------------------------
  function removeSelToolbar() {
    if (selToolbar) {
      selToolbar.remove();
      selToolbar = null;
    }
  }

  function hideSelToolbarOnly() {
    if (selToolbar) selToolbar.style.display = 'none';
  }

  function pointCanonical(node, offset, isEnd) {
    if (!readerText) return null;
    if (node === readerText) {
      const kids = readerText.children;
      if (!kids.length) return { off: 0, blk: null };
      if (isEnd) {
        const idx = Math.min(kids.length - 1, Math.max(0, offset - 1));
        const b = kids[idx];
        const bi = Number(b.dataset.bi);
        return { off: blockStart[bi] + blkText(blocks[bi]).length, blk: bi, tbl: blocks[bi].k === 'table' };
      }
      const idx = Math.min(kids.length - 1, Math.max(0, offset));
      const b = kids[idx];
      const bi = Number(b.dataset.bi);
      return { off: blockStart[bi], blk: bi, tbl: blocks[bi].k === 'table' };
    }
    const elNode = node.nodeType === 1 ? node : node.parentElement;
    if (!elNode) return null;
    const blk = elNode.closest('.blk[data-bi]');
    if (!blk || !readerText.contains(blk)) return null;
    const bi = Number(blk.dataset.bi);
    const b = blocks[bi];
    if (!b) return null;
    if (b.k === 'table') {
      return { off: blockStart[bi], blk: bi, tbl: true };
    }
    const r = document.createRange();
    try {
      r.setStart(blk, 0);
      r.setEnd(node, offset);
    } catch {
      return null;
    }
    let local = r.toString().length;
    local = Math.max(0, Math.min(blkText(b).length, local));
    return { off: blockStart[bi] + local, blk: bi, local };
  }

  function captureSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !readerText) return null;
    const range = sel.getRangeAt(0);
    const anc = range.commonAncestorContainer;
    if (!(anc === readerText || readerText.contains(anc))) return null;
    const sp = pointCanonical(range.startContainer, range.startOffset, false);
    const ep = pointCanonical(range.endContainer, range.endOffset, true);
    if (!sp || !ep) return null;
    let start = sp.off;
    let end = ep.off;
    if (end < start) [start, end] = [end, start];
    if (end - start > 3000) return { tooLong: true };
    const inTable = !!sp.tbl || !!ep.tbl;
    let text;
    if (inTable) {
      text = sel.toString().replace(/\s+/g, ' ').trim();
      if (start === end || ep.blk === sp.blk) {
        // whole table block placeholder offsets (rendering skips tables)
        start = blockStart[sp.blk];
        end = blockStart[sp.blk] + blkText(blocks[sp.blk]).length;
      }
    } else {
      let s = start;
      let e = end;
      text = canonical.slice(s, e);
      while (text && /\s/.test(text[0])) {
        text = text.slice(1);
        s++;
      }
      while (text && /\s/.test(text[text.length - 1])) {
        text = text.slice(0, -1);
        e--;
      }
      start = s;
      end = e;
    }
    if (!text || text.length < 2) return null;
    if (text.length > 2000) return { tooLong: true };
    return { startOff: start, endOff: end, text: text.slice(0, 1900), range, inTable };
  }

  function showSelToolbar(selInfo) {
    removeSelToolbar();
    pendingSel = selInfo;
    const dots = HL_COLORS.map(
      (c) =>
        `<button type="button" class="hl-dot" data-hl-action="color" data-color="${c.id}" style="background:var(--hl-${c.id})" title="Đánh dấu màu ${esc(c.label.toLowerCase())}" aria-label="Đánh dấu ${esc(c.label)}"></button>`
    ).join('');
    const tb = document.createElement('div');
    tb.className = 'reader-hl-toolbar';
    tb.innerHTML = `${dots}<span class="hl-tool-sep"></span>
      <button type="button" class="hl-tool-btn" data-hl-action="note">${icon('notes', 14)} Ghi chú</button>
      <button type="button" class="hl-tool-btn" data-hl-action="copy">${icon('copy', 14)} Sao chép</button>`;
    tb.addEventListener('mousedown', (e) => e.preventDefault());
    tb.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-hl-action]');
      if (!btn) return;
      const info = pendingSel;
      if (!info) return;
      const action = btn.dataset.hlAction;
      if (action === 'color') {
        createHighlight(info, btn.dataset.color, null);
      } else if (action === 'note') {
        openNewHighlightNote(info);
      } else if (action === 'copy') {
        copyText(info.text).then(() => toast('Đã sao chép đoạn văn.', 'success'));
        removeSelToolbar();
      }
    });
    document.body.appendChild(tb);
    selToolbar = tb;
    try {
      const rect = selInfo.range.getBoundingClientRect();
      const tw = tb.offsetWidth || 360;
      const th = tb.offsetHeight || 42;
      let left = rect.left + rect.width / 2 - tw / 2;
      left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
      let top = rect.top - th - 10;
      if (top < 66) top = Math.min(window.innerHeight - th - 8, rect.bottom + 10);
      tb.style.left = `${Math.round(left)}px`;
      tb.style.top = `${Math.round(top)}px`;
    } catch {}
  }

  function handleSelectionEnd() {
    setTimeout(() => {
      if (stopped) return;
      const info = captureSelection();
      if (!info) {
        hideSelToolbarOnly();
        pendingSel = null;
        return;
      }
      if (info.tooLong) {
        hideSelToolbarOnly();
        toast('Đoạn chọn quá dài để đánh dấu. Hãy chọn đoạn ngắn hơn (tối đa ~2000 ký tự).', 'warn');
        return;
      }
      showSelToolbar(info);
    }, 10);
  }

  function upsertAnn(ann) {
    const i = annotations.findIndex((a) => a.id === ann.id);
    if (i >= 0) annotations[i] = { ...annotations[i], ...ann };
    else annotations.push(ann);
  }

  async function createHighlight(info, color, note) {
    removeSelToolbar();
    try {
      const r = await api('/annotations', {
        method: 'POST',
        body: {
          docId,
          page,
          kind: 'highlight',
          color: normalizeColor(color),
          text: info.text,
          note: note || null,
          start_off: info.startOff,
          end_off: info.endOff,
        },
      });
      upsertAnn(r.annotation);
      window.getSelection()?.removeAllRanges();
      paintText();
      paintReadUi();
      renderSide();
      toast(note ? 'Đã thêm ghi chú cho đoạn văn.' : 'Đã đánh dấu đoạn văn.', 'success');
      syncShell(30);
    } catch (e) {
      toast(e.message || 'Không lưu được đánh dấu.', 'error');
    }
  }

  function openNewHighlightNote(info) {
    removeSelToolbar();
    let color = 'yellow';
    const m = openModal({
      title: 'Ghi chú cho đoạn đã chọn',
      html: `
        <div class="note-quote c-yellow" id="nhnQuote">${esc(info.text)}</div>
        <div class="field"><label>Màu đánh dấu</label>
          <div class="flex" id="nhnColors">${HL_COLORS.map((c) => `<button type="button" class="hl-dot" data-color="${c.id}" style="background:var(--hl-${c.id});outline:${c.id === color ? '2px solid var(--accent)' : 'none'};outline-offset:2px" title="${esc(c.label)}"></button>`).join('')}</div>
        </div>
        <div class="field mb-0"><label for="nhnNote">Ghi chú</label>
          <textarea class="input" id="nhnNote" rows="3" maxlength="8000" placeholder="Suy nghĩ, câu hỏi, ví dụ của bạn…" autofocus></textarea>
        </div>`,
      footer: `<button class="btn btn-ghost" data-modal-close>Huỷ</button>
               <button class="btn btn-primary" id="nhnSave">${icon('check', 15)} Lưu đánh dấu & ghi chú</button>`,
    });
    const bodyEl = m.bodyEl;
    bodyEl.querySelector('#nhnColors').addEventListener('click', (e) => {
      const b = e.target.closest('[data-color]');
      if (!b) return;
      color = b.dataset.color;
      bodyEl.querySelectorAll('#nhnColors .hl-dot').forEach((d) => {
        d.style.outline = d.dataset.color === color ? '2px solid var(--accent)' : 'none';
        d.style.outlineOffset = '2px';
      });
      const q = bodyEl.querySelector('#nhnQuote');
      q.className = `note-quote c-${color}`;
    });
    m.footEl.querySelector('#nhnSave').addEventListener('click', () => {
      const note = bodyEl.querySelector('#nhnNote').value.trim();
      m.close();
      createHighlight(info, color, note || null);
    });
  }

  async function quickHighlight(info, color) {
    await createHighlight(info, color, null);
  }

  async function toggleRead() {
    const next = !read;
    try {
      const r = await api('/progress', { method: 'POST', body: { docId, page, read: next } });
      read = !!r.read;
      paintReadUi();
      syncShell(20);
      toast(read ? 'Đã đánh dấu trang là đã đọc.' : 'Đã bỏ đánh dấu đã đọc.', read ? 'success' : 'info', 2200);
    } catch (e) {
      toast(e.message || 'Không cập nhật được tiến độ.', 'error');
    }
  }

  function openAnnEditor(id) {
    const ann = annotations.find((a) => a.id === id);
    if (!ann) return;
    const isHl = ann.kind === 'highlight';
    const isNote = ann.kind === 'note';
    let color = isHl ? normalizeColor(ann.color) : ann.color || 'amber';
    const title = isHl ? 'Đánh dấu đoạn văn' : isNote ? 'Ghi chú' : 'Đánh dấu trang';
    const m = openModal({
      title,
      html: `
        ${ann.text ? `<div class="note-quote c-${esc(color)}" id="aeQuote">${esc(ann.text)}</div>` : ''}
        ${isHl ? `<div class="field"><label>Màu đánh dấu</label><div class="flex" id="aeColors">${HL_COLORS.map((c) => `<button type="button" class="hl-dot" data-color="${c.id}" style="background:var(--hl-${c.id});outline:${c.id === color ? '2px solid var(--accent)' : 'none'};outline-offset:2px" title="${esc(c.label)}"></button>`).join('')}</div></div>` : ''}
        <div class="field mb-0"><label for="aeNote">${isNote ? 'Nội dung ghi chú' : 'Ghi chú của bạn'}</label>
          <textarea class="input" id="aeNote" rows="4" maxlength="8000" placeholder="${isNote ? 'Nội dung ghi chú…' : 'Viết suy nghĩ, câu hỏi hoặc liên hệ của bạn… (không bắt buộc)'}">${esc(ann.note || '')}</textarea>
        </div>
        <div class="hint" style="margin-top:8px">Tạo lúc ${esc(String(ann.created_at || '').replace('T', ' ').slice(0, 16))}${ann.updated_at && ann.updated_at !== ann.created_at ? ' · sửa lần cuối ' + esc(String(ann.updated_at).replace('T', ' ').slice(0, 16)) : ''}</div>`,
      footer: `<button class="btn btn-danger-soft" id="aeDel">${icon('trash', 15)} Xoá</button><span class="spacer" style="flex:1"></span>
               <button class="btn btn-ghost" data-modal-close>Huỷ</button>
               <button class="btn btn-primary" id="aeSave">${icon('check', 15)} Lưu</button>`,
    });
    const bodyEl = m.bodyEl;
    bodyEl.querySelector('#aeColors')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-color]');
      if (!b) return;
      color = b.dataset.color;
      bodyEl.querySelectorAll('#aeColors .hl-dot').forEach((d) => {
        d.style.outline = d.dataset.color === color ? '2px solid var(--accent)' : 'none';
        d.style.outlineOffset = '2px';
      });
      const q = bodyEl.querySelector('#aeQuote');
      if (q) q.className = `note-quote c-${color}`;
    });
    m.footEl.querySelector('#aeSave').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const noteVal = bodyEl.querySelector('#aeNote').value.trim();
      if (isNote && !noteVal) {
        toast('Nội dung ghi chú không được để trống.', 'warn');
        bodyEl.querySelector('#aeNote').focus();
        return;
      }
      try {
        btn.disabled = true;
        const body = { note: noteVal || null };
        if (isHl) body.color = color;
        const r = await api(`/annotations/${encodeURIComponent(id)}`, { method: 'PUT', body });
        upsertAnn(r.annotation);
        m.close();
        paintText();
        paintReadUi();
        renderSide();
        toast('Đã lưu thay đổi.', 'success');
      } catch (err) {
        btn.disabled = false;
        toast(err.message || 'Không lưu được.', 'error');
      }
    });
    m.footEl.querySelector('#aeDel').addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xoá ' + (isHl ? 'đánh dấu' : isNote ? 'ghi chú' : 'bookmark'),
        message: `Xoá ${isHl ? 'đánh dấu' : isNote ? 'ghi chú' : 'bookmark'} này?${ann.note ? '\n\nGhi chú đi kèm cũng sẽ bị xoá.' : ''}`,
        okLabel: 'Xoá',
        danger: true,
      });
      if (!ok) return;
      try {
        await api(`/annotations/${encodeURIComponent(id)}`, { method: 'DELETE' });
        annotations = annotations.filter((a) => a.id !== id);
        m.close();
        paintText();
        paintReadUi();
        renderSide();
        toast('Đã xoá.', 'success');
      } catch (err) {
        toast(err.message || 'Không xoá được.', 'error');
      }
    });
  }

  function openBookmarkModal(existing) {
    if (existing) {
      openAnnEditor(existing.id);
      return;
    }
    const m = openModal({
      title: 'Đánh dấu trang',
      html: `
        <div class="hint" style="margin-bottom:10px">${icon('bookmark', 14)} Trang ${page}${data.label ? ` (số in ${esc(data.label)})` : ''} — ${esc(data.section ? sectionLabel(data.section) : docInfo.title)}</div>
        <div class="field mb-0"><label for="bmNote">Ghi chú cho bookmark (không bắt buộc)</label>
          <textarea class="input" id="bmNote" rows="3" maxlength="8000" placeholder="Vì sao trang này quan trọng?" autofocus></textarea>
        </div>`,
      footer: `<button class="btn btn-ghost" data-modal-close>Huỷ</button>
               <button class="btn btn-primary" id="bmSave">${icon('bookmark', 15)} Đánh dấu trang</button>`,
    });
    m.footEl.querySelector('#bmSave').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const note = m.bodyEl.querySelector('#bmNote').value.trim();
      try {
        btn.disabled = true;
        const r = await api('/annotations', {
          method: 'POST',
          body: {
            docId,
            page,
            kind: 'bookmark',
            color: 'amber',
            text: `Trang ${page}${data.label ? ` (in ${data.label})` : ''}`,
            note: note || null,
          },
        });
        upsertAnn(r.annotation);
        m.close();
        paintReadUi();
        renderSide();
        toast('Đã đánh dấu trang.', 'success');
        syncShell(30);
      } catch (err) {
        btn.disabled = false;
        toast(err.message || 'Không lưu được bookmark.', 'error');
      }
    });
  }

  function openNewPageNote() {
    const m = openModal({
      title: 'Ghi chú cho trang ' + page,
      html: `
        <div class="hint" style="margin-bottom:10px">${esc(docInfo.title)} · ${esc(data.section ? sectionLabel(data.section) : `Trang ${page}`)}</div>
        <div class="field mb-0"><label for="npNote">Nội dung ghi chú</label>
          <textarea class="input" id="npNote" rows="5" maxlength="8000" placeholder="Tóm tắt ý chính, câu hỏi cần tìm hiểu thêm…" autofocus></textarea>
        </div>`,
      footer: `<button class="btn btn-ghost" data-modal-close>Huỷ</button>
               <button class="btn btn-primary" id="npSave">${icon('notes', 15)} Lưu ghi chú</button>`,
    });
    m.footEl.querySelector('#npSave').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const note = m.bodyEl.querySelector('#npNote').value.trim();
      if (!note) {
        toast('Nội dung ghi chú không được để trống.', 'warn');
        m.bodyEl.querySelector('#npNote').focus();
        return;
      }
      try {
        btn.disabled = true;
        const r = await api('/annotations', {
          method: 'POST',
          body: { docId, page, kind: 'note', color: 'blue', text: `Trang ${page}`, note },
        });
        upsertAnn(r.annotation);
        m.close();
        sideTab = 'page';
        renderSide();
        if (window.innerWidth <= 900) toggleOutline(true);
        paintReadUi();
        toast('Đã thêm ghi chú cho trang.', 'success');
        syncShell(30);
      } catch (err) {
        btn.disabled = false;
        toast(err.message || 'Không lưu được ghi chú.', 'error');
      }
    });
  }

  // -------------------------------------------------------------------------
  // Image zoom
  // -------------------------------------------------------------------------
  function openZoom() {
    if (!data.img) return;
    closeZoom();
    zoomEl = document.createElement('div');
    zoomEl.className = 'image-zoom';
    zoomEl.setAttribute('role', 'dialog');
    zoomEl.setAttribute('aria-label', `Ảnh trang ${page}`);
    zoomEl.innerHTML = `<div class="image-zoom-bar">
        <span>${icon('image', 16)} ${esc(docInfo.title)} — Trang ${page}${data.label ? ` (in ${esc(data.label)})` : ''}</span>
        <span class="flex" style="gap:6px">
          <a class="icon-btn" href="${esc(data.img)}" target="_blank" rel="noopener" title="Mở ảnh trong tab mới">${icon('external', 18)}</a>
          <button class="icon-btn" type="button" data-zoom-close title="Đóng (Esc)" aria-label="Đóng">${icon('x', 20)}</button>
        </span>
      </div>
      <div class="image-zoom-body"><img src="${esc(data.img)}" alt="Ảnh trang ${page}"></div>`;
    zoomEl.addEventListener('click', (e) => {
      if (e.target.closest('[data-zoom-close]') || e.target === zoomEl || e.target.classList.contains('image-zoom-body')) closeZoom();
    });
    document.body.appendChild(zoomEl);
    document.body.classList.add('modal-open');
  }
  function closeZoom() {
    if (zoomEl) {
      zoomEl.remove();
      zoomEl = null;
    }
    if (!document.querySelector('.modal-backdrop')) document.body.classList.remove('modal-open');
  }

  // -------------------------------------------------------------------------
  // Navigation & mode toggles
  // -------------------------------------------------------------------------
  function goPrev() {
    if (data.prevContent != null) navigate(`/read/${encodeURIComponent(docId)}/${data.prevContent}`);
  }
  function goNext() {
    if (data.nextContent != null) navigate(`/read/${encodeURIComponent(docId)}/${data.nextContent}`);
  }

  function toggleOutline(force) {
    outlineOpen = typeof force === 'boolean' ? force : !outlineOpen;
    outlineEl.classList.toggle('closed', !outlineOpen);
    el.querySelector('#outlineBtn')?.classList.toggle('active', outlineOpen);
    savePref('outlineOpen', outlineOpen);
  }

  function setMode(next) {
    if (!['split', 'text', 'image'].includes(next) || next === mode) return;
    mode = next;
    shellEl.className = `reader-shell mode-${mode}`;
    state.settings.readerMode = mode;
    el.querySelectorAll('.reader-seg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    savePref('readerMode', mode);
    settingsPut({ readerMode: mode });
    if (mode === 'text') closeZoom();
    const mobileCol = el.querySelector('#mobileImg');
    if (mobileCol && data.img && window.innerWidth <= 720 && !mobileCol.innerHTML) mobileCol.innerHTML = imageFrameHtml();
  }

  function setFont(v) {
    fontSize = Math.max(13, Math.min(30, Math.round(v)));
    document.documentElement.style.setProperty('--reader-font', fontSize + 'px');
    state.settings.readerFont = fontSize;
    savePref('readerFont', fontSize);
    settingsPut({ readerFont: fontSize });
  }

  function bindShell() {
    const $ = (s) => el.querySelector(s);
    $('#prevBtn')?.addEventListener('click', goPrev);
    $('#nextBtn')?.addEventListener('click', goNext);
    $('#prevBottom')?.addEventListener('click', goPrev);
    $('#nextBottom')?.addEventListener('click', goNext);
    $('#outlineBtn')?.addEventListener('click', () => toggleOutline());
    $('#fontMinus')?.addEventListener('click', () => setFont(fontSize - 1));
    $('#fontPlus')?.addEventListener('click', () => setFont(fontSize + 1));
    $('#readToggle')?.addEventListener('click', toggleRead);
    $('#markReadBottom')?.addEventListener('click', toggleRead);
    $('#bookmarkBtn')?.addEventListener('click', () => openBookmarkModal(annotations.find((a) => a.kind === 'bookmark')));
    $('#notePageBtn')?.addEventListener('click', openNewPageNote);
    $('#showImageBtn')?.addEventListener('click', () => setMode('split'));
    el.querySelectorAll('.reader-seg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
    el.querySelectorAll('.reader-side-tabs button').forEach((b) =>
      b.addEventListener('click', () => {
        sideTab = b.dataset.side;
        renderSide();
      })
    );

    // image zoom clicks
    el.querySelectorAll('[data-zoom]').forEach((f) =>
      f.addEventListener('click', (e) => {
        e.preventDefault();
        openZoom();
      })
    );
    // broken image fallback
    el.querySelectorAll('.reader-image-frame img').forEach((img) =>
      img.addEventListener('error', () => {
        const frame = img.closest('.reader-image-frame');
        if (frame) frame.innerHTML = `<div class="page-empty-note" style="border:none;border-radius:0">${icon('image', 22)}<div style="margin-top:6px">Không tải được ảnh trang ${page}.</div></div>`;
      })
    );

    // selection & existing annotation clicks
    if (readerText) {
      readerText.addEventListener('mouseup', handleSelectionEnd);
      readerText.addEventListener('touchend', handleSelectionEnd);
      readerText.addEventListener('click', (e) => {
        const annEl = e.target.closest('[data-ann], [data-open-ann]');
        if (!annEl) return;
        const id = annEl.dataset.openAnn || annEl.dataset.ann;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return; // finishing a selection, don't open editor
        if (id) openAnnEditor(id);
      });
    }
    readerMain?.addEventListener('scroll', hideSelToolbarOnly, { passive: true });
  }

  const onDocMouseDown = (e) => {
    if (selToolbar && !e.target.closest('.reader-hl-toolbar')) {
      removeSelToolbar();
    }
  };
  document.addEventListener('mousedown', onDocMouseDown, true);

  const onGlobalKey = (e) => {
    if (e.defaultPrevented) return;
    const modalOpen = !!document.querySelector('.modal-backdrop');
    if (zoomEl) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeZoom();
      }
      return;
    }
    const typing =
      /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if (typing) return;
    if (modalOpen) {
      if (e.key === 'Escape') removeSelToolbar();
      return;
    }
    if (e.key === 'Escape') {
      removeSelToolbar();
    } else if (e.key === 'ArrowLeft' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (window.getSelection()?.toString()) return;
      e.preventDefault();
      goPrev();
    } else if (e.key === 'ArrowRight' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (window.getSelection()?.toString()) return;
      e.preventDefault();
      goNext();
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      toggleRead();
    } else if (e.key === 'b' || e.key === 'B') {
      e.preventDefault();
      openBookmarkModal(annotations.find((a) => a.kind === 'bookmark'));
    } else if (e.key === 'o' || e.key === 'O') {
      e.preventDefault();
      toggleOutline();
    }
  };
  document.addEventListener('keydown', onGlobalKey);

  // -------------------------------------------------------------------------
  // Go
  // -------------------------------------------------------------------------
  renderShell();
  closeMobileOutlineIfNarrow();
  function closeMobileOutlineIfNarrow() {
    if (window.innerWidth <= 900 && outlineOpen) {
      outlineOpen = false;
      outlineEl?.classList.add('closed');
      el.querySelector('#outlineBtn')?.classList.remove('active');
    }
  }
  try {
    readerMain.focus({ preventScroll: true });
  } catch {}

  return () => {
    stopped = true;
    flushSeconds();
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('mousedown', onDocMouseDown, true);
    document.removeEventListener('keydown', onGlobalKey);
    removeSelToolbar();
    closeZoom();
    pendingSel = null;
  };
}
