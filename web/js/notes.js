// Notes & annotations browser (#/notes).
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  fmtDate,
  fmtDateTime,
  relTime,
  debounce,
  toast,
  openModal,
  confirmDialog,
  emptyState,
  errorState,
  HL_COLORS,
  normalizeColor,
} from './ui.js';
import { state, syncShell, navigate } from './store.js';

const KIND_LABEL = { highlight: 'Đánh dấu', note: 'Ghi chú', bookmark: 'Bookmark' };
const KIND_ICON = { highlight: 'edit', note: 'notes', bookmark: 'bookmark' };
const COLOR_LABEL = Object.fromEntries(HL_COLORS.map((c) => [c.id, c.label]));

function normText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .toLowerCase();
}

export async function mount(el, ctx) {
  let annotations = [];
  let loading = true;
  let loadErr = null;
  let stopped = false;
  let reloading = false;
  const filter = {
    docId: ctx.query.get('doc') || '',
    kind: ctx.query.get('kind') || '',
    q: '',
    color: '',
    sort: 'doc', // 'doc' | 'new' | 'old'
  };

  async function load(silent = false) {
    if (reloading) return;
    reloading = true;
    if (!silent) {
      loading = true;
      loadErr = null;
      paint();
    }
    try {
      const qs = new URLSearchParams();
      qs.set('limit', '2000');
      if (filter.docId) qs.set('docId', filter.docId);
      if (filter.kind) qs.set('kind', filter.kind);
      const r = await api('/annotations?' + qs.toString());
      if (stopped) return;
      annotations = r.annotations || [];
      loading = false;
      loadErr = null;
      paint();
    } catch (e) {
      if (stopped) return;
      loading = false;
      loadErr = e.message || 'Không tải được ghi chú.';
      paint();
    } finally {
      reloading = false;
    }
  }

  function filtered() {
    let list = annotations.slice();
    if (filter.color) list = list.filter((a) => a.kind === 'highlight' && normalizeColor(a.color) === filter.color);
    const f = normText(filter.q).trim();
    if (f) {
      list = list.filter((a) =>
        normText([a.docTitle, a.sectionTitle, a.text, a.note, a.kind].filter(Boolean).join(' ')).includes(f)
      );
    }
    if (filter.sort === 'new') list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    else if (filter.sort === 'old') list.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    else
      list.sort(
        (a, b) =>
          String(a.docTitle || '').localeCompare(String(b.docTitle || '')) ||
          (Number(a.page) || 0) - (Number(b.page) || 0) ||
          String(a.created_at || '').localeCompare(String(b.created_at || ''))
      );
    return list;
  }

  function kindCounts() {
    const c = { all: annotations.length, highlight: 0, note: 0, bookmark: 0 };
    for (const a of annotations) if (c[a.kind] != null) c[a.kind]++;
    return c;
  }

  function noteItemHtml(a) {
    const color = a.kind === 'highlight' ? normalizeColor(a.color) : a.color || 'amber';
    const readHref = `#/read/${encodeURIComponent(a.doc_id)}/${a.page}`;
    const sec = a.sectionTitle ? `<span>${esc(a.sectionTitle)}</span>` : '';
    const colorBadge =
      a.kind === 'highlight' ? `<span class="badge badge-muted">${esc(COLOR_LABEL[color] || color)}</span>` : '';
    return `<div class="note-item" data-ann="${esc(a.id)}">
      <span class="note-kind-ic ${esc(a.kind)}" title="${esc(KIND_LABEL[a.kind] || a.kind)}">${icon(KIND_ICON[a.kind] || 'notes', 16)}</span>
      <div class="note-body">
        <div class="note-meta">
          <span class="badge badge-muted">${esc(KIND_LABEL[a.kind] || a.kind)}</span>
          ${colorBadge}
          <a href="${readHref}" title="Mở trang ${a.page} trong tài liệu">${icon('bookOpen', 12)} Trang ${a.page}</a>
          ${sec}
          <span style="margin-left:auto" title="${esc(fmtDateTime(a.created_at))}">${esc(relTime(a.created_at))}</span>
        </div>
        ${a.kind === 'highlight' && a.text ? `<div class="note-quote c-${esc(color)}">${esc(a.text)}</div>` : ''}
        ${a.kind === 'bookmark' && a.text ? `<div class="small" style="color:var(--text-2);font-weight:600;margin:2px 0 4px">${icon('bookmark', 12)} ${esc(a.text)}</div>` : ''}
        ${a.note ? `<div class="note-text">${esc(a.note)}</div>` : !a.text && !a.note ? `<div class="muted small">(Không có nội dung)</div>` : ''}
      </div>
      <div class="note-actions">
        <a class="icon-btn sm" href="${readHref}" title="Mở trang trong tài liệu" aria-label="Mở trang ${a.page}">${icon('bookOpen', 15)}</a>
        <button class="icon-btn sm" data-nact="edit" title="Sửa ${esc((KIND_LABEL[a.kind] || '').toLowerCase())}" aria-label="Sửa">${icon('edit', 15)}</button>
        <button class="icon-btn sm" data-nact="delete" title="Xoá" aria-label="Xoá">${icon('trash', 15)}</button>
      </div>
    </div>`;
  }

  function listHtml() {
    const list = filtered();
    if (!annotations.length) {
      return `<div class="card">${emptyState({
        iconName: 'notes',
        title: 'Chưa có ghi chú hay đánh dấu nào',
        text: 'Khi đọc tài liệu, hãy bôi đen một đoạn văn để đánh dấu màu hoặc thêm ghi chú; dùng nút đánh dấu trang để lưu bookmark. Tất cả sẽ xuất hiện tại đây để ôn lại nhanh.',
        actionHtml: `<a class="btn btn-primary" href="#/library">${icon('bookOpen', 16)} Mở Thư viện để đọc</a>`,
      })}</div>`;
    }
    if (!list.length) {
      return `<div class="card">${emptyState({
        iconName: 'search',
        title: 'Không có ghi chú nào khớp bộ lọc',
        text: 'Thử đổi từ khoá tìm kiếm hoặc xoá bộ lọc tài liệu / loại ghi chú.',
        actionHtml: `<button class="btn btn-outline" data-act="clear-filter">${icon('x', 15)} Xoá bộ lọc</button>`,
      })}</div>`;
    }
    if (filter.sort !== 'doc') {
      return `<div class="note-group">${list.map(noteItemHtml).join('')}</div>`;
    }
    // Group by document
    const groups = new Map();
    for (const a of list) {
      const key = a.doc_id || '';
      if (!groups.has(key)) groups.set(key, { docId: key, title: a.docTitle || key, items: [] });
      groups.get(key).items.push(a);
    }
    return [...groups.values()]
      .map(
        (g) => `<section class="note-group">
          <h2 class="note-group-title">${icon('bookOpen', 17)} ${esc(g.title)} <span class="badge badge-muted">${fmtNum(g.items.length)}</span>
            <a class="more small" style="margin-left:auto;font-weight:600" href="#/read/${encodeURIComponent(g.docId)}/1">Mở tài liệu →</a>
          </h2>
          ${g.items.map(noteItemHtml).join('')}
        </section>`
      )
      .join('');
  }

  function paint() {
    if (stopped) return;
    if (loading) {
      el.innerHTML = `<div class="loading-block"><span class="spinner"></span><span>Đang tải ghi chú &amp; đánh dấu…</span></div>`;
      return;
    }
    if (loadErr) {
      el.innerHTML = `<div class="card" style="max-width:620px;margin:20px auto">${errorState(loadErr)}</div>`;
      el.querySelector('[data-act="retry"]')?.addEventListener('click', () => load());
      return;
    }
    const counts = kindCounts();
    const docs = state.docs || [];
    const filteredList = filtered();
    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Ghi chú &amp; đánh dấu</h1>
          <p class="sub">Tất cả đoạn đánh dấu, ghi chú và bookmark của bạn — ${fmtNum(counts.all)} mục trong ${fmtNum(new Set(annotations.map((a) => a.doc_id)).size)} tài liệu.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-outline" id="ntCopyAll" title="Sao chép toàn bộ ghi chú đang hiển thị dạng văn bản">${icon('copy', 16)} Sao chép danh sách</button>
        </div>
      </div>
      <div class="filter-bar">
        <div class="input-wrap grow" style="max-width:320px;min-width:190px;flex:1">
          ${icon('search', 15)}
          <input class="input" id="ntSearch" type="search" placeholder="Tìm trong ghi chú, trích đoạn, tài liệu…" value="${esc(filter.q)}" style="padding-left:34px" autocomplete="off">
        </div>
        <select class="input" id="ntDoc" style="width:auto;max-width:240px" aria-label="Lọc theo tài liệu">
          <option value="">Tất cả tài liệu</option>
          ${docs.map((d) => `<option value="${esc(d.id)}" ${d.id === filter.docId ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
        </select>
        <div class="chips" id="ntKind">
          ${[
            ['', 'Tất cả', counts.all],
            ['highlight', 'Đánh dấu', counts.highlight],
            ['note', 'Ghi chú', counts.note],
            ['bookmark', 'Bookmark', counts.bookmark],
          ]
            .map(
              ([v, lab, n]) =>
                `<button type="button" class="chip ${filter.kind === v ? 'active' : ''}" data-kind="${v}">${esc(lab)} <span class="cnt">${fmtNum(n)}</span></button>`
            )
            .join('')}
        </div>
        <select class="input" id="ntSort" style="width:auto" aria-label="Sắp xếp">
          <option value="doc" ${filter.sort === 'doc' ? 'selected' : ''}>Theo tài liệu &amp; trang</option>
          <option value="new" ${filter.sort === 'new' ? 'selected' : ''}>Mới nhất trước</option>
          <option value="old" ${filter.sort === 'old' ? 'selected' : ''}>Cũ nhất trước</option>
        </select>
      </div>
      ${filter.kind === 'highlight' || counts.highlight ? `<div class="chips" id="ntColor" style="margin-bottom:14px">
        <button type="button" class="chip ${filter.color === '' ? 'active' : ''}" data-color="">Mọi màu</button>
        ${HL_COLORS.map((c) => `<button type="button" class="chip ${filter.color === c.id ? 'active' : ''}" data-color="${c.id}"><i style="display:inline-block;width:9px;height:9px;border-radius:3px;background:var(--hl-${c.id});margin-right:5px"></i>${esc(c.label)}</button>`).join('')}
      </div>` : ''}
      <div id="ntList">${listHtml()}</div>`;

    const search = el.querySelector('#ntSearch');
    search.addEventListener(
      'input',
      debounce(() => {
        filter.q = search.value;
        const host = el.querySelector('#ntList');
        if (host) host.innerHTML = listHtml();
        bindList();
      }, 180)
    );
    el.querySelector('#ntDoc').addEventListener('change', (e) => {
      filter.docId = e.target.value;
      syncUrl();
      load(true);
    });
    el.querySelector('#ntKind').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-kind]');
      if (!chip) return;
      filter.kind = chip.dataset.kind;
      if (!filter.kind) filter.color = '';
      syncUrl();
      load(true);
    });
    el.querySelector('#ntSort').addEventListener('change', (e) => {
      filter.sort = e.target.value;
      const host = el.querySelector('#ntList');
      if (host) host.innerHTML = listHtml();
      bindList();
    });
    el.querySelector('#ntColor')?.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-color]');
      if (!chip) return;
      filter.color = chip.dataset.color;
      el.querySelectorAll('#ntColor .chip').forEach((c) => c.classList.toggle('active', c === chip));
      const host = el.querySelector('#ntList');
      if (host) host.innerHTML = listHtml();
      bindList();
    });
    el.querySelector('#ntCopyAll').addEventListener('click', copyAll);
    bindList();
  }

  function syncUrl() {
    const q = new URLSearchParams();
    if (filter.docId) q.set('doc', filter.docId);
    if (filter.kind) q.set('kind', filter.kind);
    const qs = q.toString();
    try {
      history.replaceState(null, '', '#/notes' + (qs ? '?' + qs : ''));
    } catch {}
  }

  function bindList() {
    const host = el.querySelector('#ntList');
    if (!host) return;
    host.querySelector('[data-act="clear-filter"]')?.addEventListener('click', () => {
      filter.docId = '';
      filter.kind = '';
      filter.color = '';
      filter.q = '';
      syncUrl();
      load(true);
    });
    host.querySelectorAll('.note-item').forEach((node) => {
      const id = node.dataset.ann;
      const ann = annotations.find((a) => a.id === id);
      if (!ann) return;
      node.querySelector('[data-nact="edit"]')?.addEventListener('click', () => openEditor(ann));
      node.querySelector('[data-nact="delete"]')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Xoá ' + (KIND_LABEL[ann.kind] || 'mục').toLowerCase(),
          message: `Xoá ${ann.kind === 'highlight' ? 'đoạn đánh dấu' : ann.kind === 'note' ? 'ghi chú' : 'bookmark'} này${ann.note ? ' cùng nội dung ghi chú' : ''}?\n\nHành động không thể hoàn tác.`,
          okLabel: 'Xoá',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/annotations/${encodeURIComponent(id)}`, { method: 'DELETE' });
          toast('Đã xoá.', 'success');
          syncShell(20);
          await load(true);
        } catch (e) {
          toast(e.message || 'Không xoá được.', 'error');
        }
      });
    });
  }

  function openEditor(ann) {
    const isHl = ann.kind === 'highlight';
    const isNote = ann.kind === 'note';
    let color = isHl ? normalizeColor(ann.color) : ann.color || 'amber';
    const title = isHl ? 'Sửa đánh dấu' : isNote ? 'Sửa ghi chú' : 'Sửa bookmark';
    const m = openModal({
      title,
      html: `
        ${ann.text && !isNote ? `<div class="note-quote c-${esc(color)}" id="neQuote">${esc(ann.text)}</div>` : ''}
        ${isHl ? `<div class="field"><label>Màu đánh dấu</label><div class="flex" id="neColors">${HL_COLORS.map((c) => `<button type="button" class="hl-dot" data-color="${c.id}" style="background:var(--hl-${c.id});outline:${c.id === color ? '2px solid var(--accent)' : 'none'};outline-offset:2px" title="${esc(c.label)}" aria-label="${esc(c.label)}"></button>`).join('')}</div></div>` : ''}
        <div class="field mb-0">
          <label for="neNote">${isNote ? 'Nội dung ghi chú' : 'Ghi chú của bạn'}</label>
          <textarea class="input" id="neNote" rows="4" maxlength="8000" placeholder="${isNote ? 'Nội dung ghi chú…' : 'Suy nghĩ, câu hỏi hoặc liên hệ của bạn (không bắt buộc)…'}" ${isNote ? 'autofocus' : ''}>${esc(ann.note || '')}</textarea>
        </div>
        <div class="hint" style="margin-top:8px">Tài liệu: ${esc(ann.docTitle || ann.doc_id)} · trang ${ann.page}${ann.sectionTitle ? ` · ${esc(ann.sectionTitle)}` : ''}</div>`,
      footer: `<button class="btn btn-ghost" data-modal-close>Huỷ</button>
               <button class="btn btn-primary" id="neSave">${icon('check', 15)} Lưu</button>`,
    });
    const body = m.bodyEl;
    body.querySelector('#neColors')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-color]');
      if (!b) return;
      color = b.dataset.color;
      body.querySelectorAll('#neColors .hl-dot').forEach((d) => {
        d.style.outline = d.dataset.color === color ? '2px solid var(--accent)' : 'none';
        d.style.outlineOffset = '2px';
      });
      const q = body.querySelector('#neQuote');
      if (q) q.className = `note-quote c-${color}`;
    });
    const saveBtn = m.footEl.querySelector('#neSave');
    saveBtn.addEventListener('click', async () => {
      const noteVal = body.querySelector('#neNote').value.trim();
      if (isNote && !noteVal) {
        toast('Nội dung ghi chú không được để trống.', 'warn');
        body.querySelector('#neNote').focus();
        return;
      }
      try {
        saveBtn.disabled = true;
        const payload = { note: noteVal || null };
        if (isHl) payload.color = color;
        await api(`/annotations/${encodeURIComponent(ann.id)}`, { method: 'PUT', body: payload });
        m.close();
        toast('Đã lưu thay đổi.', 'success');
        await load(true);
      } catch (e) {
        saveBtn.disabled = false;
        toast(e.message || 'Không lưu được.', 'error');
      }
    });
  }

  async function copyAll() {
    const list = filtered();
    if (!list.length) {
      toast('Không có ghi chú nào để sao chép.', 'warn');
      return;
    }
    const lines = [];
    let curDoc = null;
    for (const a of list) {
      const dt = a.docTitle || a.doc_id;
      if (dt !== curDoc) {
        curDoc = dt;
        lines.push(`\n## ${dt}`);
      }
      const head = `- [${KIND_LABEL[a.kind] || a.kind}] Trang ${a.page}${a.sectionTitle ? ` (${a.sectionTitle})` : ''}`;
      lines.push(head);
      if (a.kind === 'highlight' && a.text) lines.push(`  > ${String(a.text).replace(/\n/g, '\n  > ')}`);
      if (a.kind === 'bookmark' && a.text) lines.push(`  ${a.text}`);
      if (a.note) lines.push(`  Ghi chú: ${String(a.note).replace(/\n/g, '\n    ')}`);
    }
    const text = lines.join('\n').trim();
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast(`Đã sao chép ${fmtNum(list.length)} mục ghi chú.`, 'success');
    } catch {
      toast('Không sao chép được — trình duyệt chặn clipboard.', 'error');
    }
  }

  await load();
  return () => {
    stopped = true;
  };
}
