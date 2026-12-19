// AI tutor with RAG (#/tutor) — optional, BYO OpenAI-compatible key.
import { api, streamChat } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  fmtTime,
  relTime,
  toast,
  openModal,
  confirmDialog,
  promptDialog,
  copyText,
  emptyState,
  errorState,
  spinnerHtml,
} from './ui.js';
import { state, on, navigate, syncShell } from './store.js';

const SUGGESTIONS_BY_DOC = [
  'Tóm tắt những ý chính của tài liệu này theo từng phần.',
  'Giải thích các khái niệm quan trọng nhất và cho ví dụ minh hoạ.',
  'Tôi nên học tài liệu này theo thứ tự nào để nhớ lâu?',
  'Tạo 5 câu hỏi ôn tập kèm đáp án từ nội dung tài liệu.',
];

// ---------------------------------------------------------------------------
// Markdown-lite renderer (safe: escapes first, then limited formatting)
// ---------------------------------------------------------------------------
function citeLink(page, label, sources, fallbackDocId) {
  let docId = fallbackDocId || '';
  if (Array.isArray(sources)) {
    const hit = sources.find((s) => Number(s.page) === Number(page));
    if (hit && hit.docId) docId = hit.docId;
    else if (!docId && sources[0] && sources[0].docId) docId = sources[0].docId;
  }
  if (!docId) return `<span class="cite" title="Nguồn: ${esc(label)}">${esc(label)}</span>`;
  return `<a class="cite" href="#/read/${encodeURIComponent(docId)}/${page}" title="Mở ${esc(label)} trong tài liệu">${esc(label)}</a>`;
}

function inlineMd(raw, sources, fallbackDoc) {
  const parts = String(raw || '').split(/(`[^`]+`)/g);
  return parts
    .map((p) => {
      if (p.length >= 2 && p.startsWith('`') && p.endsWith('`')) return `<code>${esc(p.slice(1, -1))}</code>`;
      let s = esc(p);
      s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
      s = s.replace(/\[trang\s+(\d+)(?:\s*[–\-]\s*(\d+))?\]/gi, (m, a, b) => {
        const label = b ? `trang ${a}–${b}` : `trang ${a}`;
        return citeLink(a, label, sources, fallbackDoc);
      });
      return s;
    })
    .join('');
}

function mdLite(text, { sources = [], fallbackDoc = '' } = {}) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let html = '';
  let i = 0;
  let para = [];
  let list = null; // { type:'ul'|'ol', items:[] }

  const flushPara = () => {
    if (para.length) {
      html += `<p>${para.map((l) => inlineMd(l, sources, fallbackDoc)).join('<br>')}</p>`;
      para = [];
    }
  };
  const flushList = () => {
    if (list && list.items.length) {
      html += `<${list.type}>${list.items.map((it) => `<li>${inlineMd(it, sources, fallbackDoc)}</li>`).join('')}</${list.type}>`;
    }
    list = null;
  };
  const flushAll = () => {
    flushPara();
    flushList();
  };

  while (i < lines.length) {
    const line = lines[i];
    // fenced code block
    if (/^\s*```/.test(line)) {
      flushAll();
      const lang = line.replace(/^\s*```/, '').trim();
      i++;
      const code = [];
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      html += `<pre><code${lang ? ` data-lang="${esc(lang)}"` : ''}>${esc(code.join('\n'))}</code></pre>`;
      continue;
    }
    // heading
    const hm = line.match(/^\s{0,3}#{1,4}\s+(.+?)\s*#*\s*$/);
    if (hm) {
      flushAll();
      html += `<h4>${inlineMd(hm[1], sources, fallbackDoc)}</h4>`;
      i++;
      continue;
    }
    // blank
    if (!line.trim()) {
      flushAll();
      i++;
      continue;
    }
    // horizontal rule
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) {
      flushAll();
      i++;
      continue;
    }
    // unordered list
    const um = line.match(/^\s*[-*•]\s+(.*)$/);
    if (um) {
      flushPara();
      if (!list || list.type !== 'ul') {
        flushList();
        list = { type: 'ul', items: [] };
      }
      list.items.push(um[1]);
      i++;
      continue;
    }
    // ordered list
    const om = line.match(/^\s*\d{1,3}[.)]\s+(.*)$/);
    if (om) {
      flushPara();
      if (!list || list.type !== 'ol') {
        flushList();
        list = { type: 'ol', items: [] };
      }
      list.items.push(om[1]);
      i++;
      continue;
    }
    // continuation of list item (indented non-empty line)
    if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ' ' + line.trim();
      i++;
      continue;
    }
    flushList();
    para.push(line);
    i++;
  }
  flushAll();
  return `<div class="md-lite">${html || ''}</div>`;
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
export async function mount(el, ctx) {
  const readyDocs = () => (state.docs || []).filter((d) => d.status === 'ready');
  let chats = [];
  let currentChatId = ctx.query.get('chat') || null;
  let currentChat = null; // {id,title,docId,messages}
  let messages = []; // {id?, role, content, sources, created_at, _pending?, _error?, _stopped?}
  let selectedDocId = ctx.query.get('doc') || '';
  let useRag = ctx.query.get('rag') !== '0';
  let streaming = false;
  let streamAbort = null;
  let pendingAssistant = null;
  let stopped = false;
  let bootSeq = 0;
  let sidebarOpen = window.innerWidth > 900;

  if (selectedDocId && !readyDocs().some((d) => d.id === selectedDocId)) selectedDocId = '';

  function aiReady() {
    const ai = state.settings.ai || {};
    return !!(ai.baseUrl && ai.model);
  }
  function aiModel() {
    return (state.settings.ai || {}).model || '';
  }

  function docTitle(id) {
    const d = (state.docs || []).find((x) => x.id === id);
    return d ? d.title : '';
  }

  function syncUrl() {
    const q = new URLSearchParams();
    if (currentChatId) q.set('chat', currentChatId);
    if (selectedDocId) q.set('doc', selectedDocId);
    if (!useRag) q.set('rag', '0');
    const qs = q.toString();
    try {
      history.replaceState(null, '', '#/tutor' + (qs ? '?' + qs : ''));
    } catch {}
  }

  // ------------------------- Shell -------------------------
  function shellHtml() {
    return `<div class="tutor-shell" id="tutorShell">
      <aside class="tutor-side ${sidebarOpen ? 'open' : ''}" id="tutorSide" aria-label="Các cuộc trò chuyện">
        <div class="tutor-side-head">
          <div style="display:flex;gap:8px;align-items:center">
            <button class="btn btn-primary" id="tuNew" style="width:100%;flex:1">${icon('plus', 16)} Cuộc trò chuyện mới</button>
            <button class="icon-btn sm tutor-side-close" id="tuSideClose" type="button" title="Đóng danh sách" aria-label="Đóng danh sách">${icon('x', 16)}</button>
          </div>
        </div>
        <div class="tutor-side-list" id="tuChatList"></div>
        <div style="padding:10px 12px;border-top:1px solid var(--border);font-size:11.5px" class="muted">
          ${icon('info', 12)} Trò chuyện được lưu riêng trong tài khoản của bạn.
        </div>
      </aside>
      <section class="tutor-main">
        <div class="tutor-head">
          <button class="icon-btn tutor-side-toggle" id="tuSideToggle" title="Danh sách cuộc trò chuyện" aria-label="Danh sách cuộc trò chuyện">${icon('list', 18)}</button>
          <div class="tutor-head-title" id="tuTitle">Cuộc trò chuyện mới</div>
          <button class="icon-btn sm" id="tuRename" title="Đổi tên cuộc trò chuyện" aria-label="Đổi tên" style="display:none">${icon('edit', 15)}</button>
          <button class="icon-btn sm" id="tuDelete" title="Xoá cuộc trò chuyện" aria-label="Xoá cuộc trò chuyện" style="display:none">${icon('trash', 15)}</button>
          <select class="input" id="tuDoc" aria-label="Phạm vi tài liệu cho câu trả lời" title="Phạm vi tài liệu để tra cứu (RAG)"></select>
          <label class="check" title="Tra cứu nội dung tài liệu trước khi trả lời (RAG)" style="font-size:12.5px;white-space:nowrap"><input type="checkbox" id="tuRag" ${useRag ? 'checked' : ''}> Tra cứu tài liệu</label>
        </div>
        <div id="tuConfigBanner"></div>
        <div class="tutor-messages" id="tuMessages" aria-live="polite"></div>
        <div class="tutor-compose" id="tuCompose">
          <div class="tutor-suggest" id="tuSuggest" style="display:none"></div>
          <div class="compose-box">
            <textarea id="tuInput" rows="1" placeholder="Hỏi gia sư về nội dung tài liệu… (Enter gửi · Shift+Enter xuống dòng)" maxlength="8000" aria-label="Tin nhắn cho gia sư AI"></textarea>
            <button class="btn btn-primary" id="tuSend" title="Gửi (Enter)" aria-label="Gửi tin nhắn">${icon('send', 17)}</button>
            <button class="btn btn-danger-soft" id="tuStop" title="Dừng tạo phản hồi" aria-label="Dừng tạo phản hồi" style="display:none">${icon('stop', 16)}</button>
          </div>
          <div class="hint" style="margin-top:7px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span>${icon('info', 12)} AI có thể mắc lỗi — hãy kiểm chứng với nguồn trang được trích dẫn.</span>
            <span id="tuModelInfo"></span>
          </div>
        </div>
      </section>
    </div>`;
  }

  function paintChatList() {
    const listEl = el.querySelector('#tuChatList');
    if (!listEl) return;
    if (!chats.length) {
      listEl.innerHTML = `<div class="hint" style="padding:10px 6px">Chưa có cuộc trò chuyện nào. Hãy đặt câu hỏi đầu tiên!</div>`;
      return;
    }
    listEl.innerHTML = chats
      .map((c) => {
        const active = c.id === currentChatId;
        const sub = `${c.docTitle ? c.docTitle : 'Mọi tài liệu'} · ${c.msgCount || 0} tin nhắn`;
        return `<button type="button" class="chat-item ${active ? 'active' : ''}" data-chat="${esc(c.id)}" title="${esc(c.title)}">
          <span class="chat-item-title">${esc(c.title || 'Cuộc trò chuyện')}</span>
          <span class="chat-item-sub">${esc(sub)}</span>
        </button>`;
      })
      .join('');
    listEl.querySelectorAll('[data-chat]').forEach((b) =>
      b.addEventListener('click', () => {
        if (streaming) {
          toast('Đang tạo phản hồi — hãy dừng hoặc chờ xong trước khi chuyển cuộc trò chuyện.', 'warn');
          return;
        }
        if (b.dataset.chat === currentChatId) return;
        openChat(b.dataset.chat);
      })
    );
    const act = listEl.querySelector('.chat-item.active');
    if (act) {
      try {
        act.scrollIntoView({ block: 'nearest' });
      } catch {}
    }
  }

  function paintDocSelect() {
    const sel = el.querySelector('#tuDoc');
    if (!sel) return;
    const docs = readyDocs();
    if (selectedDocId && !docs.some((d) => d.id === selectedDocId)) selectedDocId = '';
    sel.innerHTML =
      `<option value="">Mọi tài liệu (RAG)</option>` +
      docs.map((d) => `<option value="${esc(d.id)}" ${d.id === selectedDocId ? 'selected' : ''}>${esc(d.title)}</option>`).join('');
  }

  function paintHeader() {
    const titleEl = el.querySelector('#tuTitle');
    if (!titleEl) return;
    titleEl.textContent = currentChat ? currentChat.title || 'Cuộc trò chuyện' : 'Cuộc trò chuyện mới';
    const ren = el.querySelector('#tuRename');
    const del = el.querySelector('#tuDelete');
    if (ren) ren.style.display = currentChat ? '' : 'none';
    if (del) del.style.display = currentChat ? '' : 'none';
    const mi = el.querySelector('#tuModelInfo');
    if (mi) {
      const ai = state.settings.ai || {};
      mi.textContent = aiReady() ? `${ai.model}${ai.baseUrl ? ' · ' + ai.baseUrl.replace(/^https?:\/\//, '').slice(0, 42) : ''}` : 'Chưa cấu hình AI';
    }
    const rag = el.querySelector('#tuRag');
    if (rag) rag.checked = useRag;
    paintDocSelect();
    const side = el.querySelector('#tutorSide');
    if (side) side.classList.toggle('open', sidebarOpen);
  }

  function paintConfigBanner() {
    const host = el.querySelector('#tuConfigBanner');
    if (!host) return;
    if (aiReady()) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = `<div style="margin:12px 18px 0;padding:12px 14px;border-radius:12px;background:var(--amber-soft);color:var(--text);font-size:13.5px;line-height:1.55;display:flex;gap:10px;align-items:flex-start">
      <span style="color:var(--amber);margin-top:1px">${icon('alert', 18)}</span>
      <div style="flex:1">
        <b>Chưa cấu hình Gia sư AI.</b> Nhập Base URL, API key và tên model tương thích OpenAI (OpenAI, Groq, OpenRouter, Ollama…) trong Cài đặt để bắt đầu trò chuyện. Bạn vẫn có thể xem các cuộc trò chuyện cũ.
        <div style="margin-top:7px"><a class="btn btn-primary btn-sm" href="#/settings?focus=ai">${icon('settings', 14)} Mở Cài đặt AI</a></div>
      </div>
    </div>`;
  }

  function welcomeHtml() {
    const docs = readyDocs();
    const doc = docs.find((d) => d.id === selectedDocId);
    const sugg = SUGGESTIONS_BY_DOC.map((s) => s);
    return `<div class="tutor-welcome">
      <div class="empty-ic">${icon('tutor', 28)}</div>
      <h2 style="margin:0 0 6px">Gia sư học tập của bạn</h2>
      <p class="muted" style="margin:0 auto 16px;font-size:14px;line-height:1.6;max-width:460px">
        ${
          aiReady()
            ? `Hỏi bất cứ điều gì về ${doc ? `“${esc(doc.title)}”` : 'các tài liệu trong thư viện'}. ${useRag ? 'Câu trả lời sẽ được tra cứu từ nội dung tài liệu kèm trích dẫn số trang.' : 'Tra cứu tài liệu (RAG) đang tắt — AI sẽ trả lời bằng kiến thức chung.'}`
            : 'Sau khi cấu hình AI trong Cài đặt, bạn có thể hỏi đáp, giải thích khái niệm và nhờ AI tạo câu hỏi ôn tập dựa trên tài liệu.'
        }
      </p>
      <div class="chips" style="justify-content:center" id="tuWelcomeSuggest">
        ${sugg.map((s) => `<button type="button" class="chip" data-sugg="${esc(s)}">${icon('lightbulb', 13)} ${esc(s)}</button>`).join('')}
      </div>
    </div>`;
  }

  function sourceChipsHtml(msg) {
    const src = msg.sources || [];
    if (!src.length) return '';
    return `<div class="msg-sources" aria-label="Nguồn trích dẫn">${src
      .map(
        (s) =>
          `<a class="msg-source-chip" href="#/read/${encodeURIComponent(s.docId)}/${s.page}" title="${esc(`${s.docTitle || ''} — trang ${s.page}\n${s.snippet || ''}`)}">${icon('bookOpen', 11)} tr. ${s.page}${src.length > 1 && s.docTitle ? ` · ${esc(String(s.docTitle).slice(0, 22))}` : ''}</a>`
      )
      .join('')}</div>`;
  }

  function messageHtml(msg, idx, fallbackDoc) {
    const isUser = msg.role === 'user';
    if (isUser) {
      return `<div class="msg user" data-mi="${idx}">
        <div class="msg-avatar">${icon('user', 16)}</div>
        <div>
          <div class="msg-bubble" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(msg.content)}</div>
          <div class="msg-actions" style="justify-content:flex-end">
            <button class="icon-btn" data-mact="copy" title="Sao chép tin nhắn" aria-label="Sao chép tin nhắn">${icon('copy', 13)}</button>
          </div>
        </div>
      </div>`;
    }
    const pendingEmpty = msg._pending && !msg.content;
    const bubble = pendingEmpty
      ? `<div class="typing-dots" aria-label="AI đang trả lời"><i></i><i></i><i></i></div>`
      : mdLite(msg.content, { sources: msg.sources || [], fallbackDoc: msg._docId || fallbackDoc });
    return `<div class="msg assistant" data-mi="${idx}">
      <div class="msg-avatar">${icon('tutor', 17)}</div>
      <div style="min-width:0;max-width:100%">
        <div class="msg-bubble">${bubble}${
          msg._error
            ? `<div class="test-result bad" style="margin:10px 0 0">${icon('alert', 14)} ${esc(msg._error)}</div>`
            : ''
        }</div>
        ${sourceChipsHtml(msg)}
        ${
          !pendingEmpty || msg._error
            ? `<div class="msg-actions">
                <button class="icon-btn" data-mact="copy" title="Sao chép trả lời" aria-label="Sao chép trả lời">${icon('copy', 13)}</button>
                ${!msg._pending && msg.content ? `<button class="icon-btn" data-mact="retry" title="Gửi lại câu hỏi trước" aria-label="Thử lại">${icon('refresh', 13)}</button>` : ''}
                ${!msg._pending && msg.content ? `<button class="icon-btn" data-mact="sources" title="Xem nguồn" aria-label="Xem nguồn">${icon('bookOpen', 13)}</button>` : ''}
              </div>`
            : ''
        }
      </div>
    </div>`;
  }

  function isNearBottom(host) {
    return host.scrollHeight - host.scrollTop - host.clientHeight < 140;
  }

  function scrollToBottom(force = false) {
    const host = el.querySelector('#tuMessages');
    if (!host) return;
    if (force || isNearBottom(host)) host.scrollTop = host.scrollHeight;
  }

  function paintMessages(forceScroll = false) {
    const host = el.querySelector('#tuMessages');
    if (!host) return;
    const stick = forceScroll || isNearBottom(host);
    if (!messages.length) {
      host.innerHTML = welcomeHtml();
      host.querySelectorAll('[data-sugg]').forEach((b) =>
        b.addEventListener('click', () => {
          const inp = el.querySelector('#tuInput');
          if (inp) {
            inp.value = b.dataset.sugg;
            autoGrow(inp);
            send();
          }
        })
      );
    } else {
      host.innerHTML = messages.map((m, i) => messageHtml(m, i, currentChat?.docId || selectedDocId)).join('');
      host.querySelectorAll('.msg').forEach((node) => {
        const i = Number(node.dataset.mi);
        const msg = messages[i];
        if (!msg) return;
        node.querySelectorAll('[data-mact]').forEach((btn) =>
          btn.addEventListener('click', async () => {
            const act = btn.dataset.mact;
            if (act === 'copy') {
              await copyText(msg.content || '');
              toast('Đã sao chép.', 'success', 1800);
            } else if (act === 'retry') {
              retryFrom(i);
            } else if (act === 'sources') {
              openSourcesModal(msg);
            }
          })
        );
      });
    }
    const suggEl = el.querySelector('#tuSuggest');
    if (suggEl) {
      suggEl.style.display = 'none';
      suggEl.innerHTML = '';
    }
    paintComposeState();
    if (stick && messages.length) {
      requestAnimationFrame(() => {
        host.scrollTop = host.scrollHeight;
      });
    }
  }

  function paintComposeState() {
    const sendBtn = el.querySelector('#tuSend');
    const stopBtn = el.querySelector('#tuStop');
    const input = el.querySelector('#tuInput');
    if (sendBtn) sendBtn.style.display = streaming ? 'none' : '';
    if (stopBtn) stopBtn.style.display = streaming ? '' : 'none';
    if (input) {
      input.disabled = false;
      input.placeholder = streaming ? 'AI đang trả lời…' : 'Hỏi gia sư về nội dung tài liệu… (Enter gửi · Shift+Enter xuống dòng)';
    }
  }

  function openSourcesModal(msg) {
    const src = msg.sources || [];
    const m = openModal({
      title: 'Nguồn trích dẫn',
      wide: true,
      html: src.length
        ? `<div class="hint" style="margin-bottom:10px">Các đoạn tài liệu được tra cứu để trả lời câu hỏi này (tìm kiếm toàn văn cục bộ).</div>${src
            .map(
              (s, i) => `<div style="padding:12px 0;border-bottom:1px solid var(--border)">
                <div class="flex" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px">
                  <b style="font-size:13.5px">${i + 1}. ${esc(s.docTitle || s.docId)}</b>
                  <a class="btn btn-outline btn-sm" href="#/read/${encodeURIComponent(s.docId)}/${s.page}" data-src-close>${icon('bookOpen', 13)} Mở trang ${s.page}</a>
                </div>
                <div class="small" style="color:var(--text-2);line-height:1.6;white-space:pre-wrap">${esc(s.snippet || '')}</div>
              </div>`
            )
            .join('')}`
        : `<div class="hint">Câu trả lời này không kèm nguồn trích dẫn.</div>`,
      footer: `<button class="btn btn-ghost" data-modal-close>Đóng</button>`,
    });
    m.bodyEl.querySelectorAll('[data-src-close]').forEach((a) => a.addEventListener('click', () => m.close()));
  }

  // ------------------------- Chat loading -------------------------
  async function loadChats() {
    try {
      const r = await api('/chats');
      if (stopped) return;
      chats = r.chats || [];
      paintChatList();
      if (currentChatId && !chats.some((c) => c.id === currentChatId)) {
        // chat vanished (deleted elsewhere) — reset
        currentChatId = null;
        currentChat = null;
        messages = [];
        paintHeader();
        paintMessages(true);
      }
    } catch (e) {
      if (!stopped) toast('Không tải được danh sách cuộc trò chuyện: ' + e.message, 'error');
    }
  }

  async function openChat(id) {
    const seq = ++bootSeq;
    try {
      const r = await api(`/chats/${encodeURIComponent(id)}`);
      if (stopped || seq !== bootSeq) return;
      currentChat = r.chat;
      currentChatId = r.chat.id;
      messages = (r.chat.messages || []).map((m) => ({ ...m, sources: m.sources || [] }));
      if (r.chat.docId && readyDocs().some((d) => d.id === r.chat.docId)) selectedDocId = r.chat.docId;
      else if (!selectedDocId) selectedDocId = '';
      syncUrl();
      paintHeader();
      paintChatList();
      paintMessages(true);
      if (window.innerWidth <= 900) {
        sidebarOpen = false;
        paintHeader();
      }
    } catch (e) {
      if (stopped || seq !== bootSeq) return;
      toast(e.message || 'Không mở được cuộc trò chuyện.', 'error');
      if (e.status === 404) {
        currentChatId = null;
        currentChat = null;
        messages = [];
        syncUrl();
        paintHeader();
        paintMessages(true);
        loadChats();
      }
    }
  }

  function newChat() {
    if (streaming) {
      toast('Đang tạo phản hồi — hãy dừng hoặc chờ xong trước khi tạo cuộc trò chuyện mới.', 'warn');
      return;
    }
    bootSeq++;
    currentChat = null;
    currentChatId = null;
    messages = [];
    if (window.innerWidth <= 900) sidebarOpen = false;
    syncUrl();
    paintHeader();
    paintChatList();
    paintMessages(true);
    const inp = el.querySelector('#tuInput');
    inp?.focus();
  }

  // ------------------------- Sending -------------------------
  function autoGrow(ta) {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(180, Math.max(24, ta.scrollHeight)) + 'px';
  }

  function retryFrom(assistantIdx) {
    if (streaming) return;
    // find nearest user message before assistantIdx
    let u = -1;
    for (let i = assistantIdx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        u = i;
        break;
      }
    }
    if (u < 0) return;
    const text = messages[u].content;
    // remove this assistant + following turns from UI (server keeps history; acceptable: trim local from u)
    messages = messages.slice(0, u);
    paintMessages(true);
    send(text, { retry: true });
  }

  async function send(presetText = null, { retry = false } = {}) {
    if (streaming) return;
    const input = el.querySelector('#tuInput');
    const text = (presetText != null ? presetText : input ? input.value : '').trim();
    if (!text) {
      if (!retry) input?.focus();
      return;
    }
    if (!aiReady()) {
      toast('Chưa cấu hình AI. Vào Cài đặt để nhập Base URL, API key và model.', 'warn');
      paintConfigBanner();
      return;
    }
    if (text.length > 8000) {
      toast('Tin nhắn quá dài (tối đa 8000 ký tự).', 'warn');
      return;
    }
    if (!presetText && input) {
      input.value = '';
      autoGrow(input);
    }
    const wasEmpty = messages.length === 0;
    const userMsg = { role: 'user', content: text, _local: true };
    messages.push(userMsg);
    const assistantMsg = { role: 'assistant', content: '', sources: [], _pending: true, _docId: selectedDocId || null };
    pendingAssistant = assistantMsg;
    messages.push(assistantMsg);
    streaming = true;
    paintMessages(true);
    paintHeader();

    const ctrl = new AbortController();
    streamAbort = ctrl;
    const body = { message: text, useRag };
    if (currentChatId) body.chatId = currentChatId;
    if (selectedDocId) body.docId = selectedDocId;
    else if (currentChat && currentChat.docId && !selectedDocId) body.docId = null;

    let chunkQueue = [];
    let rafPending = false;
    const flushDeltas = () => {
      rafPending = false;
      if (stopped || !pendingAssistant) return;
      const host = el.querySelector('#tuMessages');
      const stick = host ? isNearBottom(host) : true;
      pendingAssistant.content += chunkQueue.join('');
      chunkQueue = [];
      const idx = messages.indexOf(pendingAssistant);
      const node = host?.querySelector(`.msg[data-mi="${idx}"]`);
      if (node) {
        const bubble = node.querySelector('.msg-bubble');
        if (bubble) bubble.innerHTML = mdLite(pendingAssistant.content, { sources: pendingAssistant.sources || [], fallbackDoc: pendingAssistant._docId || '' });
        if (stick && host) host.scrollTop = host.scrollHeight;
      } else {
        paintMessages(stick);
      }
    };

    let finalError = null;
    let finished = false;
    try {
      await streamChat(body, {
        signal: ctrl.signal,
        onEvent: (ev) => {
          if (stopped || !pendingAssistant) return;
          if (ev.type === 'chat') {
            const chat = ev.chat || {};
            if (chat.id && chat.id !== currentChatId) {
              currentChatId = chat.id;
              currentChat = { ...chat, messages: [] };
              syncUrl();
              paintHeader();
              // refresh list to include the new chat
              loadChats();
            } else if (currentChat) {
              currentChat = { ...currentChat, ...chat };
            }
          } else if (ev.type === 'sources') {
            pendingAssistant.sources = ev.sources || [];
          } else if (ev.type === 'delta') {
            if (ev.text) {
              chunkQueue.push(ev.text);
              if (!rafPending) {
                rafPending = true;
                requestAnimationFrame(flushDeltas);
              }
            }
          } else if (ev.type === 'done') {
            if (chunkQueue.length) {
              pendingAssistant.content += chunkQueue.join('');
              chunkQueue = [];
            }
            const m = ev.message || {};
            pendingAssistant.id = m.id;
            pendingAssistant.created_at = m.created_at;
            pendingAssistant.content = m.content != null ? m.content : pendingAssistant.content;
            if (Array.isArray(m.sources)) pendingAssistant.sources = m.sources;
            pendingAssistant._pending = false;
            finished = true;
          } else if (ev.type === 'error') {
            finalError = ev.error || 'AI gặp lỗi khi trả lời.';
            finished = true;
          }
        },
      });
    } catch (e) {
      if (e && e.name === 'AbortError') {
        // user pressed stop
        pendingAssistant._stopped = true;
      } else {
        finalError = e && e.message ? e.message : 'Không gọi được AI.';
      }
    }
    if (stopped || !pendingAssistant) return;
    // flush remaining deltas
    if (chunkQueue.length) pendingAssistant.content += chunkQueue.join('');
    pendingAssistant._pending = false;
    streaming = false;
    streamAbort = null;
    const target = pendingAssistant;
    pendingAssistant = null;

    if (finalError) {
      target._error = finalError;
      if (!target.content) {
        // keep the failed bubble showing the error so the user can retry/see details
        target._pending = false;
      }
      toast(finalError, 'error');
    } else if (target._stopped) {
      if (!target.content) {
        // remove empty stopped bubble
        const i = messages.indexOf(target);
        if (i >= 0) messages.splice(i, 1);
      } else {
        target._error = 'Đã dừng tạo phản hồi.';
      }
    }
    // Refresh chat list & (when done) reconcile from server for stable ids/sources
    loadChats();
    if (wasEmpty && currentChatId) bootSeq++;
    paintMessages(false);
    paintHeader();
    const inp = el.querySelector('#tuInput');
    if (inp && window.innerWidth > 720) inp.focus();
  }

  function stopStream() {
    if (!streaming) return;
    try {
      streamAbort?.abort();
    } catch {}
  }

  function renameChat() {
    if (!currentChat) return;
    promptDialog({
      title: 'Đổi tên cuộc trò chuyện',
      label: 'Tiêu đề',
      value: currentChat.title || '',
      okLabel: 'Lưu',
      maxlength: 120,
    }).then(async (title) => {
      if (!title) return;
      try {
        const r = await api(`/chats/${encodeURIComponent(currentChat.id)}`, { method: 'PATCH', body: { title } });
        currentChat = { ...currentChat, ...(r.chat || { title }) };
        paintHeader();
        loadChats();
      } catch (e) {
        toast(e.message || 'Không đổi tên được.', 'error');
      }
    });
  }

  async function deleteChat() {
    if (!currentChat) return;
    const ok = await confirmDialog({
      title: 'Xoá cuộc trò chuyện',
      message: `Xoá vĩnh viễn cuộc trò chuyện “${currentChat.title}” cùng toàn bộ tin nhắn?`,
      okLabel: 'Xoá',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/chats/${encodeURIComponent(currentChat.id)}`, { method: 'DELETE' });
      toast('Đã xoá cuộc trò chuyện.', 'success');
      newChat();
      loadChats();
    } catch (e) {
      toast(e.message || 'Không xoá được.', 'error');
    }
  }

  // ------------------------- Mount -------------------------
  el.innerHTML = shellHtml();
  paintHeader();
  paintConfigBanner();
  paintMessages(true);

  const input = el.querySelector('#tuInput');
  input.addEventListener('input', () => autoGrow(input));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!streaming) send();
    }
  });
  el.querySelector('#tuSend').addEventListener('click', () => {
    if (!streaming) send();
  });
  el.querySelector('#tuStop').addEventListener('click', stopStream);
  el.querySelector('#tuNew').addEventListener('click', newChat);
  el.querySelector('#tuRename').addEventListener('click', renameChat);
  el.querySelector('#tuDelete').addEventListener('click', deleteChat);
  el.querySelector('#tuSideToggle').addEventListener('click', () => {
    sidebarOpen = !sidebarOpen;
    paintHeader();
  });
  el.querySelector('#tuSideClose')?.addEventListener('click', () => {
    sidebarOpen = false;
    paintHeader();
  });
  el.querySelector('#tutorShell')?.addEventListener('click', (e) => {
    if (!sidebarOpen || window.innerWidth > 900) return;
    if (e.target.closest('#tutorSide') || e.target.closest('#tuSideToggle')) return;
    sidebarOpen = false;
    paintHeader();
  });
  const docSel = el.querySelector('#tuDoc');
  docSel.addEventListener('change', () => {
    selectedDocId = docSel.value;
    syncUrl();
    // re-render citation base fallback for empty welcome
    if (!messages.length) paintMessages(true);
  });
  const ragCb = el.querySelector('#tuRag');
  ragCb.addEventListener('change', () => {
    useRag = ragCb.checked;
    syncUrl();
    if (!messages.length) paintMessages(true);
  });

  const offShell = on('shell', () => {
    if (stopped) return;
    paintDocSelect();
    paintConfigBanner();
    paintHeader();
  });

  await loadChats();
  if (stopped) return;
  if (currentChatId) await openChat(currentChatId);
  else paintChatList();
  autoGrow(input);

  return () => {
    stopped = true;
    offShell();
    try {
      streamAbort?.abort();
    } catch {}
  };
}
