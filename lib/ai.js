'use strict';
/**
 * Optional AI tutor: OpenAI-compatible /chat/completions client (streaming SSE)
 * with retrieval-augmented generation (RAG) over the local FTS5 index.
 */
const { db, getSettings, localIso, uid } = require('./db');
const { retrieve } = require('./search');

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function getAiConfig(userId) {
  const ai = getSettings(userId).ai || {};
  const t = Number(ai.temperature);
  return {
    baseUrl: String(ai.baseUrl || '').trim(),
    apiKey: String(ai.apiKey || '').trim(),
    model: String(ai.model || '').trim(),
    temperature: Number.isFinite(t) ? Math.max(0, Math.min(2, t)) : 0.3,
  };
}

function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h === '::' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    if (m.slice(1).some((x) => Number(x) > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  return false;
}

/** Validate a user-supplied AI Base URL (block link-local/private targets unless explicitly allowed). */
function validateBaseUrl(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return '';
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw httpError(400, 'Base URL không hợp lệ. Ví dụ: https://api.openai.com/v1');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw httpError(400, 'Base URL chỉ hỗ trợ http:// hoặc https://.');
  if (process.env.STUDIO_ALLOW_PRIVATE_AI !== '1' && isPrivateHost(u.hostname)) {
    throw httpError(400, 'Base URL trỏ tới địa chỉ nội bộ/máy cục bộ không được phép trên máy chủ công khai.');
  }
  return raw;
}

function endpointFor(baseUrl) {
  const u = validateBaseUrl(baseUrl);
  if (!u) return '';
  const clean = u.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return clean + '/chat/completions';
}

function headersFor(cfg, stream = true) {
  const h = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) h.Authorization = 'Bearer ' + cfg.apiKey;
  if (stream) h.Accept = 'text/event-stream, application/json';
  return h;
}

function upstreamMessage(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  try {
    const j = JSON.parse(raw);
    const err = j.error;
    if (typeof err === 'string') return err;
    if (err && typeof err === 'object') return err.message || JSON.stringify(err).slice(0, 300);
    if (j.message) return String(j.message);
  } catch {}
  return raw.slice(0, 300);
}

function friendlyFetchError(e) {
  if (!e) return 'Lỗi không xác định';
  if (e.status) return e.message;
  const name = e.name || '';
  const cause = e.cause || {};
  const code = cause.code || e.code || '';
  if (name === 'TimeoutError') return 'Máy chủ AI không phản hồi trong thời gian cho phép (quá 3 phút).';
  if (name === 'AbortError' || code === 'ABORT_ERR') return 'Yêu cầu đã bị hủy.';
  if (e instanceof TypeError || /fetch failed/i.test(e.message || '') || code) {
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Không tìm thấy máy chủ AI. Kiểm tra Base URL trong Cài đặt.';
    if (code === 'ECONNREFUSED') return 'Máy chủ AI từ chối kết nối. Kiểm tra Base URL và đảm bảo dịch vụ AI đang chạy.';
    if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return 'Kết nối tới máy chủ AI quá thời gian chờ.';
    if (code === 'CERT_HAS_EXPIRED' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE')
      return 'Lỗi chứng chỉ SSL khi kết nối máy chủ AI.';
    return 'Không kết nối được tới máy chủ AI' + (code ? ` (${code})` : '') + '. Kiểm tra Base URL và mạng.';
  }
  return e.message || String(e);
}

function timeoutSignal(ms) {
  try {
    return AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
  } catch {
    return undefined;
  }
}

function combineSignal(signal, timeoutMs) {
  const to = timeoutSignal(timeoutMs);
  if (signal && to && typeof AbortSignal !== 'undefined' && AbortSignal.any) {
    try {
      return AbortSignal.any([signal, to]);
    } catch {}
  }
  return signal || to;
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === 'string' ? p : p && typeof p.text === 'string' ? p.text : ''))
      .join('');
  }
  return '';
}

/**
 * Call the upstream chat completion API and stream deltas via onDelta.
 * Supports both SSE streaming responses and plain JSON fallbacks.
 */
async function streamChatCompletion(cfg, messages, { onDelta, signal } = {}) {
  const url = endpointFor(cfg.baseUrl);
  if (!url) throw httpError(400, 'Chưa cấu hình Base URL của AI.');
  const body = {
    model: cfg.model,
    messages,
    temperature: cfg.temperature,
    stream: true,
  };
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: headersFor(cfg, true),
      body: JSON.stringify(body),
      signal: combineSignal(signal, 180000),
    });
  } catch (e) {
    throw new Error(friendlyFetchError(e));
  }
  if (!res.ok) {
    let txt = '';
    try {
      txt = await res.text();
    } catch {}
    const detail = upstreamMessage(txt);
    let hint = '';
    if (res.status === 401 || res.status === 403) hint = ' API key không hợp lệ hoặc không có quyền.';
    else if (res.status === 404) hint = ' Kiểm tra lại Base URL và tên model.';
    else if (res.status === 429) hint = ' Bạn đã vượt hạn mức/rate limit của nhà cung cấp.';
    else if (res.status >= 500) hint = ' Máy chủ AI đang gặp lỗi tạm thời.';
    throw new Error(`Máy chủ AI trả lỗi HTTP ${res.status}.${hint}${detail ? ' Chi tiết: ' + detail : ''}`);
  }
  const ct = String(res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    let j;
    try {
      j = await res.json();
    } catch {
      throw new Error('Máy chủ AI trả về JSON không hợp lệ.');
    }
    if (j.error) {
      throw new Error('Máy chủ AI báo lỗi: ' + (j.error.message || upstreamMessage(JSON.stringify(j))));
    }
    const text = contentText(j.choices?.[0]?.message?.content ?? j.choices?.[0]?.text ?? '');
    if (!text) throw new Error('Máy chủ AI trả về phản hồi rỗng.');
    if (onDelta) onDelta(text);
    return text;
  }

  // SSE stream
  if (!res.body) throw new Error('Máy chủ AI không trả về nội dung.');
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let full = '';
  let finished = false;
  const handleLine = (line) => {
    const s = line.trim();
    if (!s || s.startsWith(':')) return;
    if (!s.startsWith('data:')) return;
    const payload = s.slice(5).trim();
    if (!payload) return;
    if (payload === '[DONE]') {
      finished = true;
      return;
    }
    let j;
    try {
      j = JSON.parse(payload);
    } catch {
      return;
    }
    if (j.error) {
      throw new Error('Máy chủ AI báo lỗi: ' + (j.error.message || JSON.stringify(j.error).slice(0, 200)));
    }
    const ch = j.choices?.[0];
    if (!ch) return;
    const delta = ch.delta || {};
    let piece = contentText(delta.content);
    if (!piece && typeof delta.text === 'string') piece = delta.text;
    if (!piece && typeof ch.text === 'string') piece = ch.text;
    if (!piece && typeof ch.message?.content === 'string') piece = ch.message.content;
    if (piece) {
      full += piece;
      if (onDelta) onDelta(piece);
    }
  };
  try {
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        handleLine(line);
        if (finished) break;
      }
      if (finished) break;
    }
    if (!finished && buf.trim()) handleLine(buf.replace(/\r$/, ''));
  } catch (e) {
    if (e && e.status) throw e;
    if (String(e.message || '').startsWith('Máy chủ AI báo lỗi')) throw e;
    throw new Error(friendlyFetchError(e));
  }
  return full;
}

// ---------------------------------------------------------------------------
// Chat persistence
// ---------------------------------------------------------------------------

function listChats(userId, docId) {
  let sql = `SELECT c.id, c.doc_id AS docId, c.title, c.created_at AS createdAt, d.title AS docTitle,
                    (SELECT COUNT(*) FROM chat_msgs m WHERE m.chat_id=c.id) AS msgCount,
                    (SELECT m.content FROM chat_msgs m WHERE m.chat_id=c.id ORDER BY m.id DESC LIMIT 1) AS lastMsg
             FROM chats c LEFT JOIN docs d ON d.id=c.doc_id WHERE c.user_id=?`;
  const params = [userId];
  if (docId) {
    sql += ' AND c.doc_id=?';
    params.push(docId);
  }
  sql += ' ORDER BY c.rowid DESC LIMIT 100';
  return db.prepare(sql).all(...params);
}

function getChat(userId, id) {
  const row = db.prepare('SELECT id, doc_id AS docId, title, created_at AS createdAt FROM chats WHERE id=? AND user_id=?').get(id, userId);
  if (!row) return null;
  const msgs = db
    .prepare('SELECT id, role, content, sources_json, created_at FROM chat_msgs WHERE chat_id=? ORDER BY id ASC')
    .all(id)
    .map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      sources: safeParse(m.sources_json) || [],
      created_at: m.created_at,
    }));
  return { ...row, messages: msgs };
}

function safeParse(s) {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

function createChat(userId, docId, title) {
  const id = uid(8);
  const now = localIso();
  db.prepare('INSERT INTO chats(id, user_id, doc_id, title, created_at) VALUES(?,?,?,?,?)').run(
    id,
    userId,
    docId || null,
    title || 'Cuộc trò chuyện mới',
    now
  );
  return { id, docId: docId || null, title: title || 'Cuộc trò chuyện mới', createdAt: now };
}

function deleteChat(userId, id) {
  const owned = db.prepare('SELECT 1 FROM chats WHERE id=? AND user_id=?').get(id, userId);
  if (!owned) return false;
  db.prepare('DELETE FROM chat_msgs WHERE chat_id=?').run(id);
  const info = db.prepare('DELETE FROM chats WHERE id=? AND user_id=?').run(id, userId);
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// RAG prompt + full chat turn
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `Bạn là gia sư học tập trong ứng dụng Study Studio, hỗ trợ người học hiểu sâu tài liệu.
Quy tắc trả lời:
- Luôn trả lời bằng tiếng Việt, rõ ràng và có cấu trúc (dùng gạch đầu dòng hoặc đánh số khi phù hợp). Giữ nguyên thuật ngữ chuyên môn tiếng Anh, có thể kèm giải thích ngắn.
- Khi có phần "TRÍCH ĐOẠN TÀI LIỆU", hãy ưu tiên thông tin trong đó và ghi nguồn dạng [trang N] ngay sau ý tương ứng.
- Nếu trích đoạn không đủ để trả lời, hãy nói rõ "Tài liệu không nêu rõ..." rồi mới bổ sung kiến thức chung (ghi nhãn "Kiến thức chung:").
- Không bịa số trang, không bịa trích dẫn không có trong trích đoạn.
- Với câu hỏi khái niệm: nêu định nghĩa ngắn gọn, ý chính và ví dụ/ứng dụng nếu hữu ích.
- Có thể đề xuất câu hỏi ôn tập ngắn ở cuối khi phù hợp.`;

function buildPromptMessages(history, userMessage, sources, useRag) {
  let ctx = '';
  if (sources.length) {
    ctx =
      '\n\nTRÍCH ĐOẠN TÀI LIỆU (tìm bằng tìm kiếm toàn văn cục bộ, hãy trích dẫn theo số trang):\n' +
      sources
        .map((s, i) => `--- Nguồn ${i + 1}: "${s.docTitle}" — trang ${s.page} ---\n${s.text}`)
        .join('\n\n');
  } else if (useRag) {
    ctx = '\n\nKhông tìm thấy trích đoạn phù hợp trong tài liệu cho câu hỏi này. Hãy trả lời dựa trên kiến thức chung và nói rõ là tài liệu không có trích đoạn phù hợp.';
  } else {
    ctx = '\n\nNgười dùng đang tắt tra cứu tài liệu (RAG). Hãy trả lời dựa trên kiến thức chung.';
  }
  return [
    { role: 'system', content: SYSTEM_PROMPT + ctx },
    ...history.map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content })),
    { role: 'user', content: userMessage },
  ];
}

/**
 * Validate the request, create/locate the chat, persist the user message,
 * retrieve sources and build the prompt. Throws httpError(status, msg).
 */
function prepareChat(userId, body = {}) {
  const message = String(body.message || '').trim();
  if (!message) throw httpError(400, 'Tin nhắn không được để trống.');
  if (message.length > 8000) throw httpError(400, 'Tin nhắn quá dài (tối đa 8000 ký tự).');
  const cfg = getAiConfig(userId);
  if (!cfg.baseUrl || !cfg.model) {
    throw httpError(400, 'Chưa cấu hình AI. Vào Cài đặt để nhập Base URL, API key và tên model (tương thích OpenAI).');
  }
  validateBaseUrl(cfg.baseUrl);
  let chat = null;
  if (body.chatId) {
    chat = db
      .prepare('SELECT id, doc_id AS docId, title, created_at AS createdAt FROM chats WHERE id=? AND user_id=?')
      .get(String(body.chatId), userId);
  }
  if (!chat) {
    const title = message.replace(/\s+/g, ' ').trim().slice(0, 70) || 'Cuộc trò chuyện mới';
    let docIdForNew = body.docId || null;
    if (docIdForNew && !db.prepare('SELECT 1 FROM docs WHERE id=? AND user_id=?').get(docIdForNew, userId)) docIdForNew = null;
    chat = createChat(userId, docIdForNew, title);
  }
  const docId = body.docId !== undefined ? body.docId || null : chat.docId || null;
  if (docId && !db.prepare('SELECT 1 FROM docs WHERE id=? AND user_id=?').get(docId, userId)) {
    throw httpError(400, 'Tài liệu đã chọn không tồn tại.');
  }
  const history = db
    .prepare('SELECT role, content FROM chat_msgs WHERE chat_id=? ORDER BY id DESC LIMIT 12')
    .all(chat.id)
    .reverse()
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ role: m.role, content: String(m.content || '') }));

  const useRag = body.useRag !== false;
  let rawSources = [];
  if (useRag) {
    try {
      rawSources = retrieve(userId, docId, message, 6);
    } catch (e) {
      rawSources = [];
    }
  }
  const now = localIso();
  const uinfo = db.prepare('INSERT INTO chat_msgs(chat_id, role, content, sources_json, created_at) VALUES(?,?,?,?,?)').run(chat.id, 'user', message, null, now);
  const sourceMeta = rawSources.map((s) => ({
    docId: s.docId,
    docTitle: s.docTitle,
    page: s.page,
    snippet: s.snippet,
  }));
  const messages = buildPromptMessages(history, message, rawSources, useRag);
  return {
    chat: { ...chat, docId },
    cfg,
    messages,
    sources: sourceMeta,
    userMessage: { id: Number(uinfo.lastInsertRowid), role: 'user', content: message, created_at: now },
    useRag,
  };
}

/**
 * Stream the assistant answer. `emit(evt)` receives {type:'chat'|'sources'|'delta'|'done'|'error', ...}.
 * Persists the assistant message (full or partial) in chat_msgs.
 */
async function completeChat(prep, emit, signal) {
  const safeEmit = (ev) => {
    if (signal && signal.aborted) return;
    try {
      emit(ev);
    } catch {}
  };
  safeEmit({ type: 'chat', chat: prep.chat });
  safeEmit({ type: 'sources', sources: prep.sources });
  let full = '';
  try {
    full = await streamChatCompletion(prep.cfg, prep.messages, {
      onDelta: (t) => {
        full += t;
        safeEmit({ type: 'delta', text: t });
      },
      signal,
    });
    if (!full.trim()) throw new Error('Máy chủ AI trả về phản hồi rỗng.');
    const now = localIso();
    const info = db
      .prepare('INSERT INTO chat_msgs(chat_id, role, content, sources_json, created_at) VALUES(?,?,?,?,?)')
      .run(prep.chat.id, 'assistant', full, JSON.stringify(prep.sources), now);
    const message = { id: Number(info.lastInsertRowid), role: 'assistant', content: full, sources: prep.sources, created_at: now };
    safeEmit({ type: 'done', message });
    return { ok: true, message };
  } catch (e) {
    if (full.trim()) {
      try {
        db.prepare('INSERT INTO chat_msgs(chat_id, role, content, sources_json, created_at) VALUES(?,?,?,?,?)').run(
          prep.chat.id,
          'assistant',
          full,
          JSON.stringify(prep.sources),
          localIso()
        );
      } catch {}
    }
    const aborted = signal && signal.aborted;
    const error = aborted ? 'Đã dừng tạo phản hồi.' : friendlyFetchError(e);
    safeEmit({ type: 'error', error, partial: full.trim() ? true : false, messageId: null });
    return { ok: false, error, partial: full };
  }
}

/** Quick non-streaming test call used by the Settings screen. */
async function testAiConnection(userId, override) {
  const base = getAiConfig(userId);
  const cfg = override && override.baseUrl ? { ...base, ...override } : base;
  if (!cfg.baseUrl || !cfg.model) throw httpError(400, 'Chưa nhập Base URL hoặc tên model.');
  const url = endpointFor(cfg.baseUrl);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: headersFor(cfg, false),
      body: JSON.stringify({
        model: cfg.model,
        messages: [{ role: 'user', content: 'Trả lời đúng một từ: OK' }],
        temperature: 0,
        stream: false,
      }),
      signal: timeoutSignal(30000),
    });
  } catch (e) {
    throw httpError(502, friendlyFetchError(e));
  }
  const txt = await res.text().catch(() => '');
  if (!res.ok) {
    throw httpError(502, `Máy chủ AI trả lỗi HTTP ${res.status}. ${upstreamMessage(txt)}`.trim());
  }
  let reply = '';
  try {
    const j = JSON.parse(txt);
    reply = contentText(j.choices?.[0]?.message?.content ?? j.choices?.[0]?.text ?? '');
  } catch {
    reply = txt.slice(0, 200);
  }
  return { ok: true, reply: reply || '(thành công, không có nội dung)' };
}

module.exports = {
  getAiConfig,
  validateBaseUrl,
  endpointFor,
  listChats,
  getChat,
  createChat,
  deleteChat,
  prepareChat,
  completeChat,
  streamChatCompletion,
  testAiConnection,
  friendlyFetchError,
};
