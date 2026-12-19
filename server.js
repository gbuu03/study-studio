'use strict';
/**
 * Study Studio — local server (Node built-ins only).
 * Serves the web UI from ./web and a JSON/SSE API under /api.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const {
  db,
  ROOT,
  DATA_DIR,
  DOCS_DIR,
  UPLOADS_DIR,
  uid,
  dayKey,
  localIso,
  docDir,
  getSettings,
  setSetting,
  bumpDaily,
  tx,
} = require('./lib/db');
const auth = require('./lib/auth');
const { buildDoc } = require('./lib/build-doc');
const jobs = require('./lib/jobs');
const srs = require('./lib/srs');
const study = require('./lib/study');
const ai = require('./lib/ai');
const search = require('./lib/search');
const { buildQuiz, conceptToCard, norm } = require('./lib/extract');

const PORT = Number(process.env.PORT) || 5180;
const HOST = process.env.HOST || '127.0.0.1';
const WEB_DIR = path.join(ROOT, 'web');
const ALLOWED_EXT = new Set(['.pdf', '.docx', '.epub', '.txt', '.md']);
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
const VERSION = '1.0.0';
const FEATURES = {
  localPaths: process.env.STUDIO_ALLOW_LOCAL_PATHS === '1',
  inviteOnly: process.env.STUDIO_INVITE_ONLY !== '0',
};
const MAX_DOCS_PER_USER = Math.max(1, Number(process.env.STUDIO_MAX_DOCS) || 10);
const USER_QUOTA_BYTES = Math.max(50, Number(process.env.STUDIO_USER_QUOTA_MB) || 1024) * 1024 * 1024;
const AUTH_PUBLIC = new Set(['/api/health', '/api/auth/state', '/api/auth/setup', '/api/auth/login', '/api/auth/register']);

// ---------------------------------------------------------------------------
// Small HTTP helpers
// ---------------------------------------------------------------------------
function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, status, message) {
  if (res.headersSent) {
    try {
      res.end();
    } catch {}
    return;
  }
  sendJson(res, status, { error: message });
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) {
        done = true;
        reject(httpError(413, 'Dữ liệu gửi lên quá lớn.'));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (e) => {
      if (done) return;
      done = true;
      reject(e);
    });
    req.on('aborted', () => {
      if (done) return;
      done = true;
      reject(httpError(400, 'Kết nối bị ngắt.'));
    });
  });
}

async function readJson(req, limit) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  let obj;
  try {
    obj = JSON.parse(buf.toString('utf8'));
  } catch {
    throw httpError(400, 'Dữ liệu JSON không hợp lệ.');
  }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw httpError(400, 'Dữ liệu JSON phải là một đối tượng.');
  }
  return obj;
}

function clampInt(v, min, max, def) {
  if (v === null || v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function getDocOr404(id, userId) {
  const d = db.prepare('SELECT * FROM docs WHERE id=? AND user_id=?').get(id, userId);
  if (!d) throw httpError(404, 'Không tìm thấy tài liệu.');
  return d;
}

function userUsage(userId) {
  const r = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size_bytes),0) s FROM docs WHERE user_id=?').get(userId);
  return { docs: Number(r.c) || 0, bytes: Number(r.s) || 0 };
}

function quotaErrorForUpload(userId) {
  const u = userUsage(userId);
  if (u.docs >= MAX_DOCS_PER_USER) return { status: 403, message: `Tài khoản đã đạt giới hạn ${MAX_DOCS_PER_USER} tài liệu. Hãy xoá bớt tài liệu trước khi thêm mới.` };
  if (u.bytes >= USER_QUOTA_BYTES) return { status: 413, message: `Tài khoản đã dùng hết dung lượng lưu trữ (${Math.round(USER_QUOTA_BYTES / 1024 / 1024)} MB).` };
  return null;
}

function sseSend(res) {
  return (obj) => {
    if (res.destroyed || res.writableEnded) return;
    try {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    } catch {}
  };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function applySettingsPatch(userId, patch) {
  if (!patch || typeof patch !== 'object') return;
  const cur = getSettings(userId);
  if (patch.ai && typeof patch.ai === 'object') {
    const next = { ...cur.ai };
    if (typeof patch.ai.baseUrl === 'string') next.baseUrl = patch.ai.baseUrl.trim().slice(0, 500);
    if (typeof patch.ai.apiKey === 'string') next.apiKey = patch.ai.apiKey.trim().slice(0, 500);
    if (typeof patch.ai.model === 'string') next.model = patch.ai.model.trim().slice(0, 200);
    if (patch.ai.temperature !== undefined) {
      const t = Number(patch.ai.temperature);
      if (Number.isFinite(t)) next.temperature = Math.max(0, Math.min(2, Math.round(t * 100) / 100));
    }
    if (next.baseUrl) ai.validateBaseUrl(next.baseUrl);
    setSetting(userId, 'ai', next);
  }
  if (patch.newPerDay !== undefined) {
    const v = Number(patch.newPerDay);
    if (Number.isFinite(v)) setSetting(userId, 'newPerDay', Math.max(0, Math.min(500, Math.round(v))));
  }
  if (typeof patch.theme === 'string' && ['light', 'dark', 'auto'].includes(patch.theme)) setSetting(userId, 'theme', patch.theme);
  if (typeof patch.readerMode === 'string' && ['split', 'text', 'image'].includes(patch.readerMode)) setSetting(userId, 'readerMode', patch.readerMode);
  if (patch.readerFont !== undefined) {
    const v = Number(patch.readerFont);
    if (Number.isFinite(v)) setSetting(userId, 'readerFont', Math.max(12, Math.min(32, Math.round(v))));
  }
  if (patch.quizCount !== undefined) {
    const v = Number(patch.quizCount);
    if (Number.isFinite(v)) setSetting(userId, 'quizCount', Math.max(3, Math.min(50, Math.round(v))));
  }
  if (typeof patch.studentName === 'string') setSetting(userId, 'studentName', patch.studentName.trim().slice(0, 60));
}

// ---------------------------------------------------------------------------
// Docs: import / register / delete
// ---------------------------------------------------------------------------
function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
}

function newDocId(title) {
  const base = slugify(title) || 'doc';
  let id = base;
  let guard = 0;
  while ((db.prepare('SELECT 1 FROM docs WHERE id=?').get(id) || fs.existsSync(docDir(id))) && guard++ < 50) {
    id = `${base}-${uid(2)}`;
  }
  return id;
}

function titleFromFilename(filename) {
  return (
    String(filename || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200) || 'Tài liệu chưa đặt tên'
  );
}

function validateDocIdInput(raw) {
  if (!raw) return '';
  const id = String(raw).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(id)) {
    throw httpError(400, 'Mã tài liệu chỉ gồm chữ thường, số, dấu - hoặc _ (2–40 ký tự).');
  }
  return id;
}

function insertDocRow({ id, userId, title, filename, sourcePath, kind, size }) {
  const now = localIso();
  db.prepare(
    `INSERT INTO docs(id, user_id, title, filename, source_path, kind, status, pages_total, pages_done, ocr_pages, size_bytes, created_at, updated_at)
     VALUES(?,?,?,?,?,?,'pending',0,0,0,?,?,?)`
  ).run(id || null, userId, title, filename, sourcePath, kind, size || 0, now, now);
}

async function handleStreamUpload(req, res, url, user) {
  if (req.method !== 'POST') return sendError(res, 405, 'Phương thức không hỗ trợ.');
  const filename = String(url.searchParams.get('filename') || '').trim();
  if (!filename) return sendError(res, 400, 'Thiếu tên file (filename).');
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    return sendError(res, 400, 'Định dạng không hỗ trợ. Chỉ nhận PDF, DOCX, EPUB, TXT, MD.');
  }
  const qErr = quotaErrorForUpload(user.id);
  if (qErr) {
    req.resume();
    return sendError(res, qErr.status, qErr.message);
  }
  const usage = userUsage(user.id);
  const remainingBytes = Math.max(0, USER_QUOTA_BYTES - usage.bytes);
  const limitBytes = Math.min(MAX_UPLOAD_BYTES, remainingBytes);
  let id;
  try {
    id = validateDocIdInput(url.searchParams.get('id') || '');
  } catch (e) {
    return sendError(res, e.status || 400, e.message);
  }
  const title = String(url.searchParams.get('title') || '').trim().slice(0, 200) || titleFromFilename(filename);
  if (!id) id = newDocId(title);
  if (db.prepare('SELECT 1 FROM docs WHERE id=?').get(id)) {
    req.resume();
    return sendError(res, 409, 'Mã tài liệu đã tồn tại. Hãy chọn mã khác.');
  }
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const finalPath = path.join(UPLOADS_DIR, `${id}${ext}`);
  const tmpPath = path.join(UPLOADS_DIR, `${id}${ext}.part`);
  const ws = fs.createWriteStream(tmpPath);
  let settled = false;
  let size = 0;
  const cleanup = () => {
    try {
      ws.destroy();
    } catch {}
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {}
  };
  const finish = (fn) => {
    if (settled) return;
    settled = true;
    fn();
  };
  req.on('data', (chunk) => {
    if (settled) return;
    size += chunk.length;
    if (size > limitBytes) {
      req.unpipe(ws);
      cleanup();
      finish(() => {
        const msg =
          limitBytes < MAX_UPLOAD_BYTES
            ? `Vượt quá dung lượng lưu trữ còn lại của tài khoản (còn ${Math.max(0, Math.round(remainingBytes / 1024 / 1024))} MB).`
            : 'File quá lớn (giới hạn 2 GB).';
        sendError(res, 413, msg);
        req.resume();
      });
    }
  });
  req.on('aborted', () => {
    cleanup();
    finish(() => {});
  });
  req.on('error', () => {
    cleanup();
    finish(() => sendError(res, 400, 'Lỗi khi nhận file.'));
  });
  ws.on('error', (e) => {
    cleanup();
    finish(() => sendError(res, 500, 'Không ghi được file tải lên: ' + e.message));
  });
  ws.on('finish', () => {
    if (settled) return;
    finish(() => {
      try {
        if (size === 0) {
          try {
            fs.rmSync(tmpPath, { force: true });
          } catch {}
          return sendError(res, 400, 'File trống.');
        }
        fs.renameSync(tmpPath, finalPath);
        insertDocRow({ id, userId: user.id, title, filename, sourcePath: finalPath, kind: ext.slice(1), size });
        try {
          jobs.startJob(id);
        } catch (e) {
          console.error('[import] startJob:', e.message);
        }
        sendJson(res, 201, { doc: study.docSummaryById(user.id, id) });
      } catch (e) {
        cleanup();
        sendError(res, 500, 'Không tạo được tài liệu: ' + e.message);
      }
    });
  });
  req.pipe(ws);
}

async function handleRegisterDoc(req, res, userId) {
  if (req.method !== 'POST') return sendError(res, 405, 'Phương thức không hỗ trợ.');
  if (!FEATURES.localPaths) return sendError(res, 403, 'Tính năng nhập tài liệu từ đường dẫn máy chủ chỉ dùng khi chạy cục bộ.');
  const body = await readJson(req);
  const qErr = quotaErrorForUpload(userId);
  if (qErr) return sendError(res, qErr.status, qErr.message);
  const src = String(body.path || '').trim().replace(/^"|"$/g, '');
  if (!src) return sendError(res, 400, 'Thiếu đường dẫn file (path).');
  let st;
  try {
    st = fs.statSync(src);
  } catch {
    return sendError(res, 400, 'Không tìm thấy file tại đường dẫn đã nhập.');
  }
  if (!st.isFile()) return sendError(res, 400, 'Đường dẫn không phải là file.');
  const ext = path.extname(src).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) return sendError(res, 400, 'Định dạng không hỗ trợ. Chỉ nhận PDF, DOCX, EPUB, TXT, MD.');
  const usage = userUsage(userId);
  if (usage.bytes + st.size > USER_QUOTA_BYTES) {
    return sendError(res, 413, `Tệp vượt quá dung lượng lưu trữ còn lại của tài khoản (${Math.round(USER_QUOTA_BYTES / 1024 / 1024)} MB).`);
  }
  let id;
  try {
    id = validateDocIdInput(body.id || '');
  } catch (e) {
    return sendError(res, e.status || 400, e.message);
  }
  const filename = path.basename(src);
  const title = String(body.title || '').trim().slice(0, 200) || titleFromFilename(filename);
  if (!id) id = newDocId(title);
  if (db.prepare('SELECT 1 FROM docs WHERE id=?').get(id)) return sendError(res, 409, 'Mã tài liệu đã tồn tại. Hãy chọn mã khác.');
  insertDocRow({ id, userId, title, filename, sourcePath: path.resolve(src), kind: ext.slice(1), size: st.size });
  try {
    jobs.startJob(id);
  } catch (e) {
    console.error('[register] startJob:', e.message);
  }
  sendJson(res, 201, { doc: study.docSummaryById(userId, id) });
}

async function handleDeleteDoc(res, userId, id) {
  getDocOr404(id, userId);
  jobs.cancelJob(id);
  const doc = db.prepare('SELECT * FROM docs WHERE id=? AND user_id=?').get(id, userId);
  const chats = db.prepare('SELECT id FROM chats WHERE doc_id=? AND user_id=?').all(id, userId).map((c) => c.id);
  tx(() => {
    db.prepare('DELETE FROM pages WHERE doc_id=?').run(id);
    db.prepare('DELETE FROM sections WHERE doc_id=?').run(id);
    db.prepare('DELETE FROM concepts WHERE doc_id=?').run(id);
    db.prepare('DELETE FROM pages_fts WHERE doc_id=?').run(id);
    db.prepare('DELETE FROM annotations WHERE doc_id=? AND user_id=?').run(id, userId);
    db.prepare('DELETE FROM cards WHERE doc_id=? AND user_id=?').run(id, userId);
    db.prepare('DELETE FROM reviews WHERE doc_id=? AND user_id=?').run(id, userId);
    db.prepare('DELETE FROM page_progress WHERE doc_id=? AND user_id=?').run(id, userId);
    db.prepare('DELETE FROM user_daily WHERE doc_id=? AND user_id=?').run(id, userId);
    db.prepare('DELETE FROM quiz_attempts WHERE doc_id=? AND user_id=?').run(id, userId);
    for (const cid of chats) db.prepare('DELETE FROM chat_msgs WHERE chat_id=?').run(cid);
    db.prepare('DELETE FROM chats WHERE doc_id=? AND user_id=?').run(id, userId);
    db.prepare('DELETE FROM plans WHERE user_id=? AND doc_id=?').run(userId, id);
    db.prepare('DELETE FROM docs WHERE id=? AND user_id=?').run(id, userId);
  });
  try {
    fs.rmSync(docDir(id), { recursive: true, force: true });
  } catch {}
  if (doc && doc.source_path) {
    try {
      const rel = path.relative(UPLOADS_DIR, doc.source_path);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) fs.rmSync(doc.source_path, { force: true });
    } catch {}
  }
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------------------
// Pages / annotations / progress
// ---------------------------------------------------------------------------
function enrichAnnotation(a) {
  if (!a) return null;
  return a;
}

function getAnnotationFull(userId, id) {
  return db
    .prepare(
      `SELECT a.*, d.title AS docTitle, s.title AS sectionTitle FROM annotations a
       LEFT JOIN docs d ON d.id=a.doc_id LEFT JOIN sections s ON s.id=a.section_id WHERE a.id=? AND a.user_id=?`
    )
    .get(id, userId);
}

function listAnnotationsQuery({ userId, docId, kind, limit = 600 } = {}) {
  let sql = `SELECT a.*, d.title AS docTitle, s.title AS sectionTitle FROM annotations a
             LEFT JOIN docs d ON d.id=a.doc_id LEFT JOIN sections s ON s.id=a.section_id WHERE a.user_id=?`;
  const params = [userId];
  if (docId) {
    sql += ' AND a.doc_id=?';
    params.push(docId);
  }
  if (kind) {
    sql += ' AND a.kind=?';
    params.push(kind);
  }
  sql += ' ORDER BY a.doc_id, a.page, a.created_at, a.rowid LIMIT ?';
  params.push(limit);
  return db.prepare(sql).all(...params).map(enrichAnnotation);
}

function handleGetPage(res, userId, docId, nRaw) {
  const doc = getDocOr404(docId, userId);
  const n = clampInt(nRaw, 1, 1000000, 0);
  if (!n) return sendError(res, 400, 'Số trang không hợp lệ.');
  const p = db.prepare('SELECT * FROM pages WHERE doc_id=? AND n=?').get(docId, n);
  if (!p) return sendError(res, 404, 'Không tìm thấy trang.');
  let blocks = [];
  try {
    blocks = JSON.parse(p.blocks_json || '[]');
  } catch {
    blocks = [];
  }
  const section = p.section_id
    ? db.prepare('SELECT id, title, number, level, page_start AS pageStart, page_end AS pageEnd, parent_id AS parentId FROM sections WHERE id=?').get(p.section_id)
    : null;
  const progress = db.prepare('SELECT read_at, last_at FROM page_progress WHERE doc_id=? AND n=? AND user_id=?').get(docId, n, userId);
  const annotations = db
    .prepare(
      `SELECT a.*, d.title AS docTitle, s.title AS sectionTitle FROM annotations a
       LEFT JOIN docs d ON d.id=a.doc_id LEFT JOIN sections s ON s.id=a.section_id
       WHERE a.doc_id=? AND a.page=? AND a.user_id=? ORDER BY a.created_at, a.rowid`
    )
    .all(docId, n, userId);
  const total = doc.pages_total || 0;
  let nextContent = null;
  if (n < total) {
    const r = db.prepare('SELECT n FROM pages WHERE doc_id=? AND aux=0 AND n>? ORDER BY n LIMIT 1').get(docId, n);
    if (r) nextContent = r.n;
  }
  let prevContent = null;
  if (n > 1) {
    const r = db.prepare('SELECT n FROM pages WHERE doc_id=? AND aux=0 AND n<? ORDER BY n DESC LIMIT 1').get(docId, n);
    if (r) prevContent = r.n;
  }
  sendJson(res, 200, {
    docId,
    docTitle: doc.title,
    n,
    total,
    aux: !!p.aux,
    ocr: !!p.ocr,
    label: p.label || null,
    words: p.words || 0,
    section,
    img: p.img ? `/api/docs/${encodeURIComponent(docId)}/img/${n}` : null,
    pw: p.pw || 0,
    ph: p.ph || 0,
    blocks,
    annotations,
    read: !!(progress && progress.read_at),
    last_at: progress ? progress.last_at : null,
    prev: n > 1 ? n - 1 : null,
    next: n < total ? n + 1 : null,
    prevContent,
    nextContent,
  });
}

function handleGetImage(req, res, userId, docId, nRaw) {
  const doc = getDocOr404(docId, userId);
  const n = clampInt(nRaw, 1, 1000000, 0);
  const p = n ? db.prepare('SELECT img FROM pages WHERE doc_id=? AND n=?').get(docId, n) : null;
  if (!p || !p.img) return sendError(res, 404, 'Không có ảnh trang.');
  const file = path.join(DOCS_DIR, docId, 'imgs', path.basename(p.img));
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return sendError(res, 404, 'Không tìm thấy ảnh trang.');
  }
  const etag = `"${st.size}-${Math.round(st.mtimeMs)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'private, max-age=86400' });
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': 'image/jpeg',
    'Content-Length': st.size,
    ETag: etag,
    'Cache-Control': 'private, max-age=86400',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

function handleProgress(req, res, body, userId) {
  const docId = String(body.docId || '');
  if (!docId) return sendError(res, 400, 'Thiếu docId.');
  const doc = getDocOr404(docId, userId);
  const page = clampInt(body.page, 1, doc.pages_total || 1000000, 0);
  if (!page) return sendError(res, 400, 'Số trang không hợp lệ.');
  const now = localIso();
  const existing = db.prepare('SELECT read_at FROM page_progress WHERE doc_id=? AND n=?').get(docId, page);
  let readAt = existing ? existing.read_at : null;
  if (body.read === true) readAt = readAt || now;
  else if (body.read === false) readAt = null;
  db.prepare(
    `INSERT INTO page_progress(doc_id, n, user_id, read_at, last_at) VALUES(?,?,?,?,?)
     ON CONFLICT(doc_id, n) DO UPDATE SET user_id=excluded.user_id, read_at=excluded.read_at, last_at=excluded.last_at`
  ).run(docId, page, userId, readAt, now);
  const secs = Math.max(0, Math.min(120, Math.round(Number(body.seconds) || 0)));
  if (secs > 0) bumpDaily(userId, docId, 'seconds', secs);
  const sum = study.docSummary(doc);
  sendJson(res, 200, {
    ok: true,
    read: !!readAt,
    pages_read: sum.pages_read,
    pages_content: sum.pages_content,
    progress: sum.progress,
    seconds_added: secs,
  });
}

function handleCreateAnnotation(req, res, body, userId) {
  const docId = String(body.docId || '');
  const doc = getDocOr404(docId, userId);
  const kind = String(body.kind || '');
  if (!['highlight', 'note', 'bookmark'].includes(kind)) return sendError(res, 400, 'Loại ghi chú không hợp lệ.');
  const page = clampInt(body.page, 1, doc.pages_total || 1000000, 0);
  if (!page) return sendError(res, 400, 'Số trang không hợp lệ.');
  const prow = db.prepare('SELECT section_id, aux FROM pages WHERE doc_id=? AND n=?').get(docId, page);
  if (!prow) return sendError(res, 404, 'Không tìm thấy trang.');
  const text = body.text != null ? String(body.text).slice(0, 4000) : null;
  const note = body.note != null ? String(body.note).slice(0, 8000) : null;
  let color = typeof body.color === 'string' && body.color.trim() ? body.color.trim().slice(0, 20) : 'yellow';
  if (kind === 'bookmark') color = color || 'amber';
  if (kind === 'highlight' && (body.start_off == null || body.end_off == null)) {
    return sendError(res, 400, 'Thiếu vị trí đánh dấu (start_off, end_off).');
  }
  if (kind === 'note' && !(note && note.trim()) && !(text && text.trim())) {
    return sendError(res, 400, 'Ghi chú không được để trống.');
  }
  const startOff = body.start_off != null && Number.isFinite(Number(body.start_off)) ? Math.round(Number(body.start_off)) : null;
  const endOff = body.end_off != null && Number.isFinite(Number(body.end_off)) ? Math.round(Number(body.end_off)) : null;
  const id = uid(8);
  const now = localIso();
  db.prepare(
    `INSERT INTO annotations(id, user_id, doc_id, page, section_id, kind, text, note, color, start_off, end_off, created_at, updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(id, userId, docId, page, prow.section_id || null, kind, text, note, color, startOff, endOff, now, now);
  const ann = db.prepare('SELECT * FROM annotations WHERE id=?').get(id);
  sendJson(res, 201, { annotation: ann });
}

function handleUpdateAnnotation(req, res, id, body, userId) {
  const ann = db.prepare('SELECT * FROM annotations WHERE id=? AND user_id=?').get(id, userId);
  if (!ann) return sendError(res, 404, 'Không tìm thấy ghi chú.');
  const fields = [];
  const params = [];
  if (body.note !== undefined) {
    fields.push('note=?');
    params.push(body.note == null ? null : String(body.note).slice(0, 8000));
  }
  if (body.color !== undefined) {
    fields.push('color=?');
    params.push(String(body.color || 'yellow').slice(0, 20));
  }
  if (body.text !== undefined) {
    fields.push('text=?');
    params.push(body.text == null ? null : String(body.text).slice(0, 4000));
  }
  if (!fields.length) return sendJson(res, 200, { annotation: ann });
  fields.push('updated_at=?');
  params.push(localIso());
  params.push(id, userId);
  db.prepare(`UPDATE annotations SET ${fields.join(', ')} WHERE id=? AND user_id=?`).run(...params);
  sendJson(res, 200, { annotation: db.prepare('SELECT * FROM annotations WHERE id=?').get(id) });
}

// ---------------------------------------------------------------------------
// Cards & review
// ---------------------------------------------------------------------------
function enrichCard(c, now = new Date()) {
  if (!c) return null;
  const out = { ...c };
  out.maturity = srs.maturity(c);
  out.preview = srs.preview(c, now);
  out.interval_label = c.first_reviewed_at ? srs.formatInterval(Number(c.interval) || 0) : 'Mới';
  out.suspended = !!c.suspended;
  return out;
}

function getCardFull(userId, id, now = new Date()) {
  const c = db
    .prepare(
      `SELECT c.*, s.title AS sectionTitle, d.title AS docTitle FROM cards c
       LEFT JOIN sections s ON s.id=c.section_id LEFT JOIN docs d ON d.id=c.doc_id WHERE c.id=? AND c.user_id=?`
    )
    .get(id, userId);
  return c ? enrichCard(c, now) : null;
}

function handleListCards(res, url, userId) {
  const docId = url.searchParams.get('docId') || '';
  const sectionId = url.searchParams.get('sectionId');
  const q = String(url.searchParams.get('q') || '').trim();
  const status = url.searchParams.get('status') || '';
  const limit = clampInt(url.searchParams.get('limit'), 1, 500, 100);
  const offset = clampInt(url.searchParams.get('offset'), 0, 1000000, 0);
  const nowIso = localIso();
  const where = ['c.user_id=?'];
  const params = [userId];
  if (docId) {
    where.push('c.doc_id=?');
    params.push(docId);
  }
  if (sectionId) {
    where.push('c.section_id=?');
    params.push(Number(sectionId));
  }
  if (q) {
    where.push('(c.front LIKE ? OR c.back LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  if (status === 'due') {
    where.push('c.suspended=0 AND c.due_at IS NOT NULL AND c.due_at <= ?');
    params.push(nowIso);
  } else if (status === 'new') {
    where.push('c.first_reviewed_at IS NULL');
  } else if (status === 'suspended') {
    where.push('c.suspended=1');
  }
  const whereSql = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) c FROM cards c WHERE ${whereSql}`).get(...params).c;
  const rows = db
    .prepare(
      `SELECT c.*, s.title AS sectionTitle, d.title AS docTitle FROM cards c
       LEFT JOIN sections s ON s.id=c.section_id LEFT JOIN docs d ON d.id=c.doc_id
       WHERE ${whereSql} ORDER BY c.created_at DESC, c.rowid DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);
  const now = new Date();
  sendJson(res, 200, { cards: rows.map((c) => enrichCard(c, now)), total, limit, offset });
}

function handleCreateCard(req, res, body, userId) {
  const front = String(body.front || '').trim();
  const back = String(body.back || '').trim();
  if (!front) return sendError(res, 400, 'Mặt trước (câu hỏi) không được để trống.');
  if (!back) return sendError(res, 400, 'Mặt sau (câu trả lời) không được để trống.');
  let docId = body.docId || null;
  if (docId) getDocOr404(docId, userId);
  let sectionId = body.sectionId != null && body.sectionId !== '' ? Number(body.sectionId) : null;
  if (sectionId && !Number.isFinite(sectionId)) sectionId = null;
  if (sectionId && (!docId || !db.prepare('SELECT 1 FROM sections WHERE id=? AND doc_id=?').get(sectionId, docId))) sectionId = null;
  const page = body.page != null && Number.isFinite(Number(body.page)) ? Math.round(Number(body.page)) : null;
  const id = uid(8);
  const now = localIso();
  const source = ['manual', 'auto', 'ai'].includes(body.source) ? body.source : 'manual';
  db.prepare(
    `INSERT INTO cards(id, user_id, doc_id, section_id, page, front, back, source, origin, ease, interval, reps, lapses, due_at, suspended, created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(id, userId, docId, sectionId, page, front.slice(0, 4000), back.slice(0, 8000), source, body.origin ? String(body.origin).slice(0, 200) : null, 2.5, 0, 0, 0, now, 0, now);
  sendJson(res, 201, { card: getCardFull(userId, id) });
}

function handleUpdateCard(req, res, id, body, userId) {
  const card = db.prepare('SELECT * FROM cards WHERE id=? AND user_id=?').get(id, userId);
  if (!card) return sendError(res, 404, 'Không tìm thấy thẻ.');
  const fields = [];
  const params = [];
  if (body.front !== undefined) {
    const v = String(body.front || '').trim();
    if (!v) return sendError(res, 400, 'Mặt trước không được để trống.');
    fields.push('front=?');
    params.push(v.slice(0, 4000));
  }
  if (body.back !== undefined) {
    const v = String(body.back || '').trim();
    if (!v) return sendError(res, 400, 'Mặt sau không được để trống.');
    fields.push('back=?');
    params.push(v.slice(0, 8000));
  }
  if (body.suspended !== undefined) {
    fields.push('suspended=?');
    params.push(body.suspended ? 1 : 0);
  }
  if (body.due_at !== undefined && body.due_at !== null) {
    fields.push('due_at=?');
    params.push(String(body.due_at));
  }
  if (body.reset) {
    fields.push('ease=?', 'interval=?', 'reps=?', 'lapses=?', 'due_at=?', 'first_reviewed_at=?', 'last_reviewed_at=?');
    params.push(2.5, 0, 0, 0, localIso(), null, null);
  }
  if (fields.length) {
    params.push(id, userId);
    db.prepare(`UPDATE cards SET ${fields.join(', ')} WHERE id=? AND user_id=?`).run(...params);
  }
  sendJson(res, 200, { card: getCardFull(userId, id) });
}

function handleSuggestCards(req, res, body, userId) {
  const docId = String(body.docId || '');
  getDocOr404(docId, userId);
  let sectionId = body.sectionId != null && body.sectionId !== '' ? Number(body.sectionId) : null;
  const limit = clampInt(body.limit, 1, 200, 60);
  const where = ["c.doc_id=?", "c.kind='def'", 'c.term IS NOT NULL', 'c.definition IS NOT NULL'];
  const params = [docId];
  if (sectionId) {
    where.push('c.section_id=?');
    params.push(sectionId);
  }
  const rows = db
    .prepare(
      `SELECT c.id, c.doc_id, c.term, c.definition, c.page, c.section_id, s.title AS sectionTitle
       FROM concepts c LEFT JOIN sections s ON s.id=c.section_id
       WHERE ${where.join(' AND ')} ORDER BY c.page, c.id`
    )
    .all(...params);
  const existing = new Set(
    db
      .prepare('SELECT front FROM cards WHERE doc_id=? AND user_id=?')
      .all(docId, userId)
      .map((r) => norm(r.front))
  );
  const seen = new Set();
  const out = [];
  let existingCount = 0;
  for (const c of rows) {
    const card = conceptToCard({ ...c, section_id: c.section_id });
    const key = norm(card.front);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const exists = existing.has(key);
    if (exists) existingCount++;
    if (out.length < limit) {
      out.push({
        conceptId: c.id,
        term: c.term,
        definition: c.definition,
        page: c.page,
        sectionId: c.section_id,
        sectionTitle: c.sectionTitle || '',
        front: card.front,
        back: card.back,
        kind: card.kind,
        exists,
      });
    }
  }
  sendJson(res, 200, { suggestions: out, total: seen.size, existingCount, returned: out.length });
}

function handleBulkCards(req, res, body, userId) {
  const list = Array.isArray(body.cards) ? body.cards : [];
  if (!list.length) return sendError(res, 400, 'Danh sách thẻ trống.');
  if (list.length > 500) return sendError(res, 400, 'Tối đa 500 thẻ mỗi lần.');
  const now = localIso();
  const existing = new Set();
  const existingRows = db.prepare("SELECT COALESCE(doc_id, '') AS docId, front FROM cards WHERE user_id=?").all(userId);
  for (const r of existingRows) existing.add(`${r.docId}::${norm(r.front)}`);
  const ownedDocs = new Set(db.prepare('SELECT id FROM docs WHERE user_id=?').all(userId).map((r) => r.id));
  let added = 0;
  let skipped = 0;
  tx(() => {
    const ins = db.prepare(
      `INSERT INTO cards(id, user_id, doc_id, section_id, page, front, back, source, origin, ease, interval, reps, lapses, due_at, suspended, created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    );
    for (const it of list) {
      const front = String(it.front || '').trim().slice(0, 4000);
      const back = String(it.back || '').trim().slice(0, 8000);
      if (!front || !back) {
        skipped++;
        continue;
      }
      const docId = it.docId && ownedDocs.has(it.docId) ? it.docId : null;
      const key = `${docId || ''}::${norm(front)}`;
      if (existing.has(key)) {
        skipped++;
        continue;
      }
      existing.add(key);
      const sectionId = docId && it.sectionId != null && Number.isFinite(Number(it.sectionId)) ? Number(it.sectionId) : null;
      const page = it.page != null && Number.isFinite(Number(it.page)) ? Math.round(Number(it.page)) : null;
      const source = ['manual', 'auto', 'ai'].includes(it.source) ? it.source : 'auto';
      ins.run(uid(8), userId, docId, sectionId, page, front, back, source, null, 2.5, 0, 0, 0, now, 0, now);
      added++;
    }
  });
  sendJson(res, 200, { added, skipped, total: added + skipped });
}

function handleReviewQueue(res, url, userId) {
  const docId = url.searchParams.get('docId') || '';
  const limit = clampInt(url.searchParams.get('limit'), 1, 200, 60);
  const now = new Date();
  const nowIso = localIso(now);
  const counts = study.reviewCounts(userId, now);
  if (docId) {
    getDocOr404(docId, userId);
    const dueDoc = db
      .prepare("SELECT COUNT(*) c FROM cards WHERE user_id=? AND doc_id=? AND suspended=0 AND first_reviewed_at IS NOT NULL AND due_at IS NOT NULL AND due_at <= ?")
      .get(userId, docId, nowIso).c;
    const newDoc = db
      .prepare("SELECT COUNT(*) c FROM cards WHERE user_id=? AND doc_id=? AND suspended=0 AND first_reviewed_at IS NULL AND (due_at IS NULL OR due_at <= ?)")
      .get(userId, docId, nowIso).c;
    counts.due = dueDoc;
    counts.newAvailable = newDoc;
    counts.newInQueue = Math.min(newDoc, counts.newRemaining);
    counts.totalQueue = dueDoc + counts.newInQueue;
  }
  const docCond = docId ? ' AND c.doc_id=?' : '';
  const dueParams = [userId, nowIso];
  if (docId) dueParams.push(docId);
  dueParams.push(Math.min(limit, counts.due));
  const dueCards = db
    .prepare(
      `SELECT c.*, s.title AS sectionTitle, d.title AS docTitle FROM cards c
       LEFT JOIN sections s ON s.id=c.section_id LEFT JOIN docs d ON d.id=c.doc_id
       WHERE c.user_id=? AND c.suspended=0 AND c.first_reviewed_at IS NOT NULL AND c.due_at IS NOT NULL AND c.due_at <= ?${docCond}
       ORDER BY c.due_at ASC, c.rowid ASC LIMIT ?`
    )
    .all(...dueParams);
  const newQuota = Math.max(0, Math.min(limit - dueCards.length, counts.newInQueue));
  let newCards = [];
  if (newQuota > 0) {
    const newParams = [userId, nowIso];
    if (docId) newParams.push(docId);
    newParams.push(newQuota);
    newCards = db
      .prepare(
        `SELECT c.*, s.title AS sectionTitle, d.title AS docTitle FROM cards c
         LEFT JOIN sections s ON s.id=c.section_id LEFT JOIN docs d ON d.id=c.doc_id
         WHERE c.user_id=? AND c.suspended=0 AND c.first_reviewed_at IS NULL AND (c.due_at IS NULL OR c.due_at <= ?)${docCond}
         ORDER BY c.created_at ASC, c.rowid ASC LIMIT ?`
      )
      .all(...newParams);
  }
  const cards = [...dueCards, ...newCards].map((c) => enrichCard(c, now));
  sendJson(res, 200, {
    cards,
    counts,
    serverNow: nowIso,
    hasMore: counts.totalQueue > cards.length,
    newPerDay: counts.newPerDay,
  });
}

function handleReviewAnswer(req, res, body, userId) {
  const cardId = String(body.cardId || '');
  const rating = Number(body.rating);
  if (![1, 2, 3, 4].includes(rating)) return sendError(res, 400, 'Đánh giá phải từ 1 đến 4.');
  const card = db.prepare('SELECT * FROM cards WHERE id=? AND user_id=?').get(cardId, userId);
  if (!card) return sendError(res, 404, 'Không tìm thấy thẻ.');
  const now = new Date();
  const next = srs.applyReview(card, rating, now);
  tx(() => {
    db.prepare(
      `UPDATE cards SET ease=?, interval=?, reps=?, lapses=?, due_at=?, last_reviewed_at=?, first_reviewed_at=? WHERE id=? AND user_id=?`
    ).run(next.ease, next.interval, next.reps, next.lapses, next.due_at, next.last_reviewed_at, next.first_reviewed_at, cardId, userId);
    db.prepare(
      `INSERT INTO reviews(user_id, card_id, doc_id, rating, interval_before, interval_after, reviewed_at, was_new) VALUES(?,?,?,?,?,?,?,?)`
    ).run(userId, cardId, card.doc_id || null, rating, next.interval_before, next.interval_after, localIso(now), next.was_new ? 1 : 0);
    if (card.doc_id) {
      bumpDaily(userId, card.doc_id, 'reviews', 1);
      if (next.was_new) bumpDaily(userId, card.doc_id, 'cards_new', 1);
    }
  });
  sendJson(res, 200, {
    ok: true,
    card: getCardFull(userId, cardId, now),
    result: {
      was_new: next.was_new,
      rating,
      interval_before: next.interval_before,
      interval_after: next.interval_after,
      interval_label: srs.formatInterval(next.interval),
      due_at: next.due_at,
    },
    requeue: rating === 1,
    counts: study.reviewCounts(userId, now),
  });
}

// ---------------------------------------------------------------------------
// Quiz
// ---------------------------------------------------------------------------
function handleCreateQuiz(req, res, body, userId) {
  const count = clampInt(body.count, 3, 50, 10);
  let docId = body.docId ? String(body.docId) : null;
  let sectionId = body.sectionId != null && body.sectionId !== '' ? Number(body.sectionId) : null;
  if (sectionId && !Number.isFinite(sectionId)) sectionId = null;
  if (docId) getDocOr404(docId, userId);
  if (sectionId) {
    const sec = db.prepare('SELECT id, doc_id FROM sections WHERE id=?').get(sectionId);
    if (!sec) return sendError(res, 404, 'Không tìm thấy phần/mục đã chọn.');
    if (docId && sec.doc_id !== docId) return sendError(res, 400, 'Phần/mục không thuộc tài liệu đã chọn.');
    if (!docId) {
      getDocOr404(sec.doc_id, userId);
      docId = sec.doc_id;
    }
  }
  // Build the filter over sections/concepts
  let rows;
  if (sectionId) {
    const allSecs = db.prepare('SELECT id, parent_id FROM sections WHERE doc_id=?').all(docId);
    const children = new Map();
    for (const s of allSecs) {
      const p = s.parent_id == null ? 0 : s.parent_id;
      if (!children.has(p)) children.set(p, []);
      children.get(p).push(s.id);
    }
    const ids = [];
    const seen = new Set();
    const stack = [sectionId];
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
      for (const ch of children.get(id) || []) stack.push(ch);
    }
    const ph = ids.map(() => '?').join(',');
    rows = db
      .prepare(
        `SELECT c.id, c.doc_id, c.term, c.definition, c.page, c.section_id, s.title AS section_title
         FROM concepts c LEFT JOIN sections s ON s.id=c.section_id
         WHERE c.kind='def' AND c.doc_id=? AND c.section_id IN (${ph}) ORDER BY c.page, c.id LIMIT 2500`
      )
      .all(docId, ...ids);
  } else if (docId) {
    rows = db
      .prepare(
        `SELECT c.id, c.doc_id, c.term, c.definition, c.page, c.section_id, s.title AS section_title
         FROM concepts c LEFT JOIN sections s ON s.id=c.section_id
         WHERE c.kind='def' AND c.doc_id=? ORDER BY c.page, c.id LIMIT 2500`
      )
      .all(docId);
  } else {
    rows = db
      .prepare(
        `SELECT c.id, c.doc_id, c.term, c.definition, c.page, c.section_id, s.title AS section_title
         FROM concepts c JOIN docs d ON d.id=c.doc_id LEFT JOIN sections s ON s.id=c.section_id
         WHERE c.kind='def' AND d.user_id=? ORDER BY c.doc_id, c.page, c.id LIMIT 2500`
      )
      .all(userId);
  }
  // Chapter (top-level ancestor) per section for better distractors
  const secRows = db
    .prepare('SELECT s.id, s.parent_id, s.doc_id FROM sections s JOIN docs d ON d.id=s.doc_id WHERE d.user_id=?')
    .all(userId);
  const parentOf = new Map(secRows.map((s) => [s.id, s.parent_id]));
  const chapterCache = new Map();
  const chapterOf = (sid) => {
    if (chapterCache.has(sid)) return chapterCache.get(sid);
    let cur = sid;
    let guard = 0;
    while (parentOf.get(cur) != null && guard++ < 20) cur = parentOf.get(cur);
    chapterCache.set(sid, cur);
    return cur;
  };
  const defs = rows.map((c) => ({
    term: c.term,
    definition: c.definition,
    page: c.page,
    section_id: c.section_id,
    sectionId: c.section_id,
    section_title: c.section_title || '',
    chapter_id: c.section_id ? chapterOf(c.section_id) : null,
  }));
  const result = buildQuiz(defs, count);
  if (result.error) {
    return sendJson(res, 400, {
      error: 'Không đủ khái niệm để tạo câu hỏi trắc nghiệm (cần ít nhất 5 khái niệm có định nghĩa rõ ràng trong phạm vi đã chọn). Hãy thử chọn phạm vi rộng hơn.',
      code: 'not_enough_concepts',
      pool: result.pool || 0,
    });
  }
  sendJson(res, 200, {
    questions: result.questions,
    pool: result.pool,
    count: result.questions.length,
    docId: docId || null,
    sectionId: sectionId || null,
  });
}

function handleQuizResult(req, res, body, userId) {
  const total = clampInt(body.total, 0, 500, 0);
  const correct = clampInt(body.correct, 0, total, 0);
  if (!total) return sendError(res, 400, 'Số câu không hợp lệ.');
  let docId = body.docId ? String(body.docId) : null;
  if (docId && !db.prepare('SELECT 1 FROM docs WHERE id=? AND user_id=?').get(docId, userId)) docId = null;
  const scope = String(body.scope || '').slice(0, 200);
  const info = db
    .prepare('INSERT INTO quiz_attempts(user_id, doc_id, scope, taken_at, total, correct) VALUES(?,?,?,?,?,?)')
    .run(userId, docId, scope, localIso(), total, correct);
  if (docId) {
    bumpDaily(userId, docId, 'quiz_total', total);
    bumpDaily(userId, docId, 'quiz_correct', correct);
  }
  sendJson(res, 200, { ok: true, id: Number(info.lastInsertRowid), accuracy: Math.round((correct / total) * 100) });
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------
function handlePutPlan(req, res, body, userId) {
  const docId = String(body.docId || '');
  const doc = getDocOr404(docId, userId);
  if (doc.status !== 'ready') return sendError(res, 400, 'Tài liệu chưa sẵn sàng để lập kế hoạch.');
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const startDate = String(body.startDate || '');
  const targetDate = String(body.targetDate || '');
  if (!re.test(startDate) || !re.test(targetDate)) return sendError(res, 400, 'Ngày phải theo định dạng YYYY-MM-DD.');
  const diff = study.dateDiffKeys(startDate, targetDate);
  if (Number.isNaN(diff)) return sendError(res, 400, 'Ngày không hợp lệ.');
  if (diff < 0) return sendError(res, 400, 'Ngày mục tiêu phải sau hoặc bằng ngày bắt đầu.');
  if (diff > 3650) return sendError(res, 400, 'Khoảng thời gian kế hoạch tối đa 10 năm.');
  const minutesPerDay = clampInt(body.minutesPerDay, 5, 720, 30);
  const daysPerWeek = clampInt(body.daysPerWeek, 1, 7, 5);
  db.prepare(
    `INSERT INTO plans(user_id, doc_id, start_date, target_date, minutes_per_day, days_per_week) VALUES(?,?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET doc_id=excluded.doc_id, start_date=excluded.start_date, target_date=excluded.target_date,
       minutes_per_day=excluded.minutes_per_day, days_per_week=excluded.days_per_week`
  ).run(userId, docId, startDate, targetDate, minutesPerDay, daysPerWeek);
  const info = study.computePlanToday(userId);
  sendJson(res, 200, { ok: true, ...info, tasks: study.todayTasks(userId).tasks });
}

// ---------------------------------------------------------------------------
// Export / import backup
// ---------------------------------------------------------------------------
function handleExport(res, userId) {
  const settings = getSettings(userId);
  const sanitized = JSON.parse(JSON.stringify(settings));
  if (sanitized.ai) sanitized.ai.apiKey = '';
  const backup = {
    app: 'study-studio',
    version: 2,
    exportedAt: localIso(),
    settings: sanitized,
    plan:
      db.prepare('SELECT doc_id, start_date, target_date, minutes_per_day, days_per_week FROM plans WHERE user_id=?').get(userId) || null,
    docs: db.prepare('SELECT id, title, filename, kind, created_at FROM docs WHERE user_id=?').all(userId),
    annotations: db
      .prepare(
        'SELECT id, doc_id, page, section_id, kind, text, note, color, start_off, end_off, created_at, updated_at FROM annotations WHERE user_id=?'
      )
      .all(userId),
    cards: db
      .prepare(
        'SELECT id, doc_id, section_id, page, front, back, source, origin, ease, interval, reps, lapses, due_at, suspended, created_at, last_reviewed_at, first_reviewed_at FROM cards WHERE user_id=?'
      )
      .all(userId),
    reviews: db
      .prepare('SELECT card_id, doc_id, rating, interval_before, interval_after, reviewed_at, was_new FROM reviews WHERE user_id=?')
      .all(userId),
    page_progress: db.prepare('SELECT doc_id, n, read_at, last_at FROM page_progress WHERE user_id=?').all(userId),
    daily: db
      .prepare('SELECT day, doc_id, seconds, reviews, cards_new, quiz_total, quiz_correct FROM user_daily WHERE user_id=?')
      .all(userId),
    quiz_attempts: db.prepare('SELECT doc_id, scope, taken_at, total, correct FROM quiz_attempts WHERE user_id=?').all(userId),
    chats: db.prepare('SELECT id, doc_id, title, created_at FROM chats WHERE user_id=?').all(userId),
    chat_msgs: db
      .prepare(
        'SELECT m.id, m.chat_id, m.role, m.content, m.sources_json, m.created_at FROM chat_msgs m JOIN chats c ON c.id=m.chat_id WHERE c.user_id=?'
      )
      .all(userId),
    counts: {
      annotations: db.prepare('SELECT COUNT(*) c FROM annotations WHERE user_id=?').get(userId).c,
      cards: db.prepare('SELECT COUNT(*) c FROM cards WHERE user_id=?').get(userId).c,
      reviews: db.prepare('SELECT COUNT(*) c FROM reviews WHERE user_id=?').get(userId).c,
      chats: db.prepare('SELECT COUNT(*) c FROM chats WHERE user_id=?').get(userId).c,
    },
  };
  const body = JSON.stringify(backup, null, 1);
  const fname = `study-studio-backup-${dayKey().replace(/-/g, '')}.json`;
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="${fname}"`,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function handleImport(req, res, userId) {
  const body = await readJson(req, 200 * 1024 * 1024);
  const arr = (x) => (Array.isArray(x) ? x : []);
  const existingDocs = new Set(db.prepare('SELECT id FROM docs WHERE user_id=?').all(userId).map((r) => r.id));
  const backupDocs = [...new Set(arr(body.docs).map((d) => d && d.id).filter((id) => existingDocs.has(id)))];
  if (!backupDocs.length) {
    return sendError(res, 400, 'Bản sao lưu không chứa tài liệu nào đang có trong thư viện của bạn. Hãy thêm tài liệu trước khi khôi phục dữ liệu học tập.');
  }
  const docSet = new Set(backupDocs);
  const fileExists = (docId) => {
    const d = db.prepare('SELECT id FROM docs WHERE id=? AND user_id=?').get(docId, userId);
    return !!d;
  };
  const counts = { annotations: 0, cards: 0, reviews: 0, page_progress: 0, daily: 0, quiz_attempts: 0, chats: 0, chat_msgs: 0, plan: 0 };
  let skippedRows = 0;
  tx(() => {
    // wipe study data of documents included in the backup (only for this user)
    for (const id of backupDocs) {
      for (const t of ['annotations', 'cards', 'reviews', 'page_progress', 'user_daily', 'quiz_attempts']) {
        db.prepare(`DELETE FROM ${t} WHERE user_id=? AND doc_id=?`).run(userId, id);
      }
      const chatIds = db.prepare('SELECT id FROM chats WHERE user_id=? AND doc_id=?').all(userId, id).map((c) => c.id);
      for (const cid of chatIds) db.prepare('DELETE FROM chat_msgs WHERE chat_id=?').run(cid);
      db.prepare('DELETE FROM chats WHERE user_id=? AND doc_id=?').run(userId, id);
    }
    db.prepare('DELETE FROM plans WHERE user_id=?').run(userId);

    for (const a of arr(body.annotations)) {
      if (!a || !docSet.has(a.doc_id) || !a.kind) {
        skippedRows++;
        continue;
      }
      db.prepare(
        `INSERT INTO annotations(id, user_id, doc_id, page, section_id, kind, text, note, color, start_off, end_off, created_at, updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        uid(8),
        userId,
        a.doc_id,
        a.page != null ? Number(a.page) : null,
        a.section_id != null ? Number(a.section_id) : null,
        String(a.kind),
        a.text != null ? String(a.text) : null,
        a.note != null ? String(a.note) : null,
        a.color != null ? String(a.color) : null,
        a.start_off != null ? Number(a.start_off) : null,
        a.end_off != null ? Number(a.end_off) : null,
        a.created_at || localIso(),
        a.updated_at || a.created_at || localIso()
      );
      counts.annotations++;
    }
    const cardMap = new Map();
    const cardIns = db.prepare(
      `INSERT INTO cards(id, user_id, doc_id, section_id, page, front, back, source, origin, ease, interval, reps, lapses, due_at, suspended, created_at, last_reviewed_at, first_reviewed_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    );
    for (const c of arr(body.cards)) {
      if (!c || !c.front || !c.back) {
        skippedRows++;
        continue;
      }
      const docOk = c.doc_id ? docSet.has(c.doc_id) : true;
      if (!docOk) {
        skippedRows++;
        continue;
      }
      const newId = uid(8);
      if (c.id) cardMap.set(String(c.id), newId);
      const sectionOk = c.doc_id && c.section_id != null && db.prepare('SELECT 1 FROM sections WHERE id=? AND doc_id=?').get(Number(c.section_id), c.doc_id);
      cardIns.run(
        newId,
        userId,
        c.doc_id || null,
        sectionOk ? Number(c.section_id) : null,
        c.page != null ? Number(c.page) : null,
        String(c.front),
        String(c.back),
        c.source || 'manual',
        c.origin || null,
        Number.isFinite(Number(c.ease)) ? Number(c.ease) : 2.5,
        Number.isFinite(Number(c.interval)) ? Number(c.interval) : 0,
        Number.isFinite(Number(c.reps)) ? Number(c.reps) : 0,
        Number.isFinite(Number(c.lapses)) ? Number(c.lapses) : 0,
        c.due_at || localIso(),
        c.suspended ? 1 : 0,
        c.created_at || localIso(),
        c.last_reviewed_at || null,
        c.first_reviewed_at || null
      );
      counts.cards++;
    }
    const revIns = db.prepare(
      'INSERT INTO reviews(user_id, card_id, doc_id, rating, interval_before, interval_after, reviewed_at, was_new) VALUES(?,?,?,?,?,?,?,?)'
    );
    for (const r of arr(body.reviews)) {
      if (!r || !r.card_id) {
        skippedRows++;
        continue;
      }
      const newCardId = cardMap.get(String(r.card_id));
      if (!newCardId) {
        skippedRows++;
        continue;
      }
      const docId = r.doc_id && docSet.has(r.doc_id) ? r.doc_id : null;
      revIns.run(
        userId,
        newCardId,
        docId,
        Number(r.rating) || 3,
        Number(r.interval_before) || 0,
        Number(r.interval_after) || 0,
        r.reviewed_at || localIso(),
        r.was_new ? 1 : 0
      );
      counts.reviews++;
    }
    const ppIns = db.prepare('INSERT OR REPLACE INTO page_progress(doc_id, n, user_id, read_at, last_at) VALUES(?,?,?,?,?)');
    for (const p of arr(body.page_progress)) {
      if (!p || !docSet.has(p.doc_id) || !p.n) {
        skippedRows++;
        continue;
      }
      const pageOk = db.prepare('SELECT 1 FROM pages WHERE doc_id=? AND n=?').get(p.doc_id, Number(p.n));
      if (!pageOk) {
        skippedRows++;
        continue;
      }
      ppIns.run(p.doc_id, Number(p.n), userId, p.read_at || null, p.last_at || null);
      counts.page_progress++;
    }
    const dailyIns = db.prepare(
      `INSERT INTO user_daily(user_id, day, doc_id, seconds, reviews, cards_new, quiz_total, quiz_correct)
       VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id, day, doc_id) DO UPDATE SET seconds=excluded.seconds, reviews=excluded.reviews, cards_new=excluded.cards_new,
         quiz_total=excluded.quiz_total, quiz_correct=excluded.quiz_correct`
    );
    for (const d of arr(body.daily)) {
      if (!d || !docSet.has(d.doc_id) || !d.day) {
        skippedRows++;
        continue;
      }
      dailyIns.run(
        userId,
        String(d.day),
        d.doc_id,
        Number(d.seconds) || 0,
        Number(d.reviews) || 0,
        Number(d.cards_new) || 0,
        Number(d.quiz_total) || 0,
        Number(d.quiz_correct) || 0
      );
      counts.daily++;
    }
    const quizIns = db.prepare('INSERT INTO quiz_attempts(user_id, doc_id, scope, taken_at, total, correct) VALUES(?,?,?,?,?,?)');
    for (const q of arr(body.quiz_attempts)) {
      if (!q) {
        skippedRows++;
        continue;
      }
      const docId = q.doc_id && docSet.has(q.doc_id) ? q.doc_id : null;
      if (q.doc_id && !docId) {
        skippedRows++;
        continue;
      }
      quizIns.run(userId, docId, String(q.scope || '').slice(0, 200), q.taken_at || localIso(), Number(q.total) || 0, Number(q.correct) || 0);
      counts.quiz_attempts++;
    }
    // chats (new ids so a backup can never collide with another user's rows)
    const chatIdMap = new Map();
    const chatIns = db.prepare('INSERT INTO chats(id, user_id, doc_id, title, created_at) VALUES(?,?,?,?,?)');
    for (const c of arr(body.chats)) {
      if (!c || !c.id) {
        skippedRows++;
        continue;
      }
      const docOk = c.doc_id ? docSet.has(c.doc_id) : true;
      if (!docOk) {
        skippedRows++;
        continue;
      }
      const newId = uid(10);
      chatIdMap.set(String(c.id), newId);
      chatIns.run(newId, userId, c.doc_id || null, String(c.title || 'Cuộc trò chuyện').slice(0, 120), c.created_at || localIso());
      counts.chats++;
    }
    const msgIns = db.prepare('INSERT INTO chat_msgs(chat_id, role, content, sources_json, created_at) VALUES(?,?,?,?,?)');
    for (const m of arr(body.chat_msgs)) {
      if (!m || !chatIdMap.has(String(m.chat_id))) continue;
      msgIns.run(
        chatIdMap.get(String(m.chat_id)),
        m.role === 'assistant' ? 'assistant' : 'user',
        String(m.content || ''),
        m.sources_json || null,
        m.created_at || localIso()
      );
      counts.chat_msgs++;
    }
    if (body.plan && docSet.has(body.plan.doc_id)) {
      const p = body.plan;
      db.prepare(
        'INSERT OR REPLACE INTO plans(user_id, doc_id, start_date, target_date, minutes_per_day, days_per_week) VALUES(?,?,?,?,?,?)'
      ).run(userId, p.doc_id, p.start_date, p.target_date, Number(p.minutes_per_day) || 30, Number(p.days_per_week) || 5);
      counts.plan = 1;
    }
    if (body.settings && typeof body.settings === 'object') {
      const s = JSON.parse(JSON.stringify(body.settings));
      if (s.ai && !s.ai.apiKey) delete s.ai.apiKey;
      try {
        applySettingsPatch(userId, s);
      } catch (e) {
        // Invalid AI base URL in an old backup must not break restoring study data.
        if (s.ai) delete s.ai;
        try {
          applySettingsPatch(userId, s);
        } catch {}
        skippedRows++;
      }
    }
  });
  sendJson(res, 200, { ok: true, docs: backupDocs, counts, skippedRows });
}

async function handleApi(req, res, url, seg) {
  const method = req.method || 'GET';
  const sub = seg[1] || '';
  const a = seg[2] || '';
  const b = seg[3] || '';
  const c = seg[4] || '';
  const d = seg[5] || '';

  // ---- public system ----
  if (sub === 'health' && method === 'GET') return sendJson(res, 200, { ok: true, version: VERSION, time: localIso() });

  // ---- auth (public subset) ----
  if (sub === 'auth') {
    if (a === 'state' && method === 'GET') {
      const session = auth.getSession(req);
      return sendJson(res, 200, {
        needsSetup: auth.setupNeeded(),
        user: session ? session.user : null,
        csrfToken: session ? session.csrfToken : null,
        features: FEATURES,
        version: VERSION,
      });
    }
    if (a === 'setup' && method === 'POST') {
      if (!auth.rateLimit('setup:' + auth.clientKey(req), 20, 10 * 60 * 1000)) return sendError(res, 429, 'Quá nhiều yêu cầu. Hãy thử lại sau ít phút.');
      const body = await readJson(req);
      const user = auth.setupAdmin({ name: body.name, email: body.email, password: body.password });
      const sess = auth.createSession(user.id, req);
      return sendJson(res, 201, { user: auth.publicUser(user), csrfToken: sess.csrfToken, features: FEATURES }, { 'Set-Cookie': auth.sessionCookie(req, sess.token, sess.maxAge) });
    }
    if (a === 'login' && method === 'POST') {
      const ip = auth.clientKey(req);
      if (!auth.rateLimit('login-ip:' + ip, 30, 10 * 60 * 1000)) return sendError(res, 429, 'Quá nhiều lần đăng nhập. Hãy thử lại sau ít phút.');
      const body = await readJson(req);
      const em = String(body.email || '').trim().toLowerCase();
      if (em && !auth.rateLimit('login-em:' + em, 10, 10 * 60 * 1000)) return sendError(res, 429, 'Quá nhiều lần đăng nhập cho tài khoản này. Hãy thử lại sau ít phút.');
      const user = auth.authenticate(body.email, body.password);
      const sess = auth.createSession(user.id, req);
      return sendJson(res, 200, { user: auth.publicUser(user), csrfToken: sess.csrfToken, features: FEATURES }, { 'Set-Cookie': auth.sessionCookie(req, sess.token, sess.maxAge) });
    }
    if (a === 'register' && method === 'POST') {
      if (!auth.rateLimit('reg-ip:' + auth.clientKey(req), 20, 10 * 60 * 1000)) return sendError(res, 429, 'Quá nhiều yêu cầu. Hãy thử lại sau ít phút.');
      const body = await readJson(req);
      const user = auth.registerWithInvite({ name: body.name, email: body.email, password: body.password, inviteCode: body.inviteCode });
      const sess = auth.createSession(user.id, req);
      return sendJson(res, 201, { user: auth.publicUser(user), csrfToken: sess.csrfToken, features: FEATURES }, { 'Set-Cookie': auth.sessionCookie(req, sess.token, sess.maxAge) });
    }
    if (a === 'logout' && method === 'POST') {
      const session = auth.getSession(req);
      if (session) {
        if (!auth.verifyCsrf(req, session)) return sendError(res, 403, 'Phiên làm việc không hợp lệ (CSRF).');
        auth.destroySession(session.tokenHash);
      }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.sessionCookie(req, '', 0) });
    }
    if (a === 'change-password' && method === 'POST') {
      const session = auth.getSession(req);
      if (!session) return sendError(res, 401, 'Bạn cần đăng nhập để tiếp tục.');
      if (!auth.verifyCsrf(req, session)) return sendError(res, 403, 'Phiên làm việc không hợp lệ hoặc đã hết hạn (CSRF). Hãy tải lại trang.');
      const body = await readJson(req);
      auth.changePassword(session.user.id, body.currentPassword, body.newPassword, session.tokenHash);
      return sendJson(res, 200, { ok: true });
    }
    return sendError(res, 404, 'Không tìm thấy API xác thực.');
  }

  // ---- authentication gate: everything below needs a signed-in user ----
  if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE' && method !== 'GET' && method !== 'HEAD') {
    return sendError(res, 405, 'Phương thức không hỗ trợ.');
  }
  const session = auth.getSession(req);
  if (!session) return sendError(res, 401, 'Bạn cần đăng nhập để tiếp tục.');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !auth.verifyCsrf(req, session)) {
    return sendError(res, 403, 'Phiên làm việc không hợp lệ hoặc đã hết hạn (CSRF). Hãy tải lại trang.');
  }
  const user = session.user;
  const userId = user.id;

  // ---- current account ----
  if (sub === 'me') {
    if (method === 'GET') return sendJson(res, 200, { user, features: FEATURES });
    if (method === 'PUT' || method === 'PATCH') {
      const body = await readJson(req);
      if (body.name !== undefined) {
        const nm = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
        if (!nm) return sendError(res, 400, 'Tên hiển thị không được để trống.');
        db.prepare('UPDATE users SET name=? WHERE id=?').run(nm, userId);
      }
      return sendJson(res, 200, { user: auth.publicUser(auth.getUserById(userId)) });
    }
  }

  // ---- admin ----
  if (sub === 'admin') {
    if (user.role !== 'admin') return sendError(res, 403, 'Bạn không có quyền truy cập trang quản trị.');
    if ((!a || a === 'overview') && method === 'GET') {
      return sendJson(res, 200, { overview: auth.adminOverview(), users: auth.listUsers(), invites: auth.listInvites(), features: FEATURES });
    }
    if (a === 'invites') {
      if (!b && method === 'GET') return sendJson(res, 200, { invites: auth.listInvites() });
      if (!b && method === 'POST') {
        const body = await readJson(req);
        const invite = auth.createInvite({ email: body.email, note: body.note, expiresDays: body.expiresDays, createdBy: userId });
        return sendJson(res, 201, { invite });
      }
      if (b && method === 'DELETE') {
        auth.revokeInvite(b);
        return sendJson(res, 200, { ok: true });
      }
    }
    if (a === 'users') {
      if (!b && method === 'GET') return sendJson(res, 200, { users: auth.listUsers() });
      const targetId = Number(b);
      if (!targetId || !Number.isFinite(targetId)) return sendError(res, 404, 'Không tìm thấy API quản trị.');
      if (!c && (method === 'PATCH' || method === 'PUT')) {
        const body = await readJson(req);
        if (body.disabled !== undefined) {
          const u2 = auth.setUserDisabled(userId, targetId, !!body.disabled);
          return sendJson(res, 200, { user: u2 });
        }
        return sendError(res, 400, 'Không có thay đổi hợp lệ.');
      }
      if (!c && method === 'DELETE') {
        auth.deleteUser(userId, targetId);
        return sendJson(res, 200, { ok: true });
      }
      if (c === 'reset-password' && method === 'POST') {
        const body = await readJson(req);
        const r = auth.adminResetPassword(userId, targetId, body.password || '');
        return sendJson(res, 200, { ok: true, ...r });
      }
    }
    return sendError(res, 404, 'Không tìm thấy API quản trị.');
  }

  // ---- system / bootstrap ----
  if (sub === 'bootstrap' && method === 'GET') {
    return sendJson(res, 200, {
      version: VERSION,
      user,
      features: { ...FEATURES, maxDocs: MAX_DOCS_PER_USER, quotaBytes: USER_QUOTA_BYTES },
      usage: userUsage(userId),
      settings: getSettings(userId),
      docs: study.listDocSummaries(userId),
      counts: study.reviewCounts(userId),
      plan: study.computePlanToday(userId),
      day: dayKey(),
    });
  }

  if (sub === 'settings') {
    if (method === 'GET') return sendJson(res, 200, { settings: getSettings(userId) });
    if (method === 'PUT') {
      const body = await readJson(req);
      applySettingsPatch(userId, body);
      return sendJson(res, 200, { settings: getSettings(userId) });
    }
    if (a === 'test-ai' && method === 'POST') {
      const body = await readJson(req);
      const cur = getSettings(userId).ai || {};
      const override = {};
      if (body.baseUrl !== undefined) override.baseUrl = String(body.baseUrl || '').trim();
      if (body.model !== undefined) override.model = String(body.model || '').trim();
      if (body.apiKey !== undefined && String(body.apiKey).trim() !== '') override.apiKey = String(body.apiKey).trim();
      if (body.temperature !== undefined) override.temperature = Number(body.temperature);
      try {
        if (override.baseUrl !== undefined) ai.validateBaseUrl(override.baseUrl);
        const result = await ai.testAiConnection(userId, override);
        return sendJson(res, 200, result);
      } catch (e) {
        return sendError(res, e.status || 502, e.message);
      }
    }
  }

  // ---- docs ----
  if (sub === 'docs') {
    if (!a && method === 'GET') {
      return sendJson(res, 200, {
        docs: study.listDocSummaries(userId),
        usage: userUsage(userId),
        limits: { maxDocs: MAX_DOCS_PER_USER, quotaBytes: USER_QUOTA_BYTES },
      });
    }
    if (a === 'import' && !b && method === 'POST') return handleStreamUpload(req, res, url, user);
    if (a === 'register' && !b && method === 'POST') return handleRegisterDoc(req, res, userId);
    if (a) {
      const docId = a;
      if (!b && method === 'GET') {
        const doc = getDocOr404(docId, userId);
        return sendJson(res, 200, {
          doc: study.docSummary(doc),
          sections: study.docDetailSections(docId),
          annotationsCount: db.prepare('SELECT COUNT(*) c FROM annotations WHERE doc_id=? AND user_id=?').get(docId, userId).c,
          job: jobs.getJob(docId),
        });
      }
      if (!b && method === 'DELETE') return handleDeleteDoc(res, userId, docId);
      if (!b && (method === 'PUT' || method === 'PATCH')) {
        const doc = getDocOr404(docId, userId);
        const body = await readJson(req);
        let title = doc.title;
        if (body.title !== undefined) {
          title = String(body.title || '').trim().slice(0, 200);
          if (!title) return sendError(res, 400, 'Tên tài liệu không được để trống.');
          db.prepare('UPDATE docs SET title=?, updated_at=? WHERE id=? AND user_id=?').run(title, localIso(), docId, userId);
        }
        return sendJson(res, 200, { doc: study.docSummaryById(userId, docId) });
      }
      if (b === 'status' && method === 'GET') {
        getDocOr404(docId, userId);
        return sendJson(res, 200, { doc: study.docSummaryById(userId, docId), job: jobs.getJob(docId) });
      }
      if (b === 'reprocess' && method === 'POST') {
        getDocOr404(docId, userId);
        if (jobs.isRunning(docId)) return sendError(res, 409, 'Tài liệu đang được xử lý, vui lòng chờ.');
        db.prepare("UPDATE docs SET status='pending', error=NULL, updated_at=? WHERE id=?").run(localIso(), docId);
        try {
          jobs.startJob(docId);
        } catch (e) {
          db.prepare("UPDATE docs SET status='error', error=?, updated_at=? WHERE id=?").run(String(e.message || e).slice(0, 1000), localIso(), docId);
          return sendError(res, 500, 'Không bắt đầu lại được: ' + e.message);
        }
        return sendJson(res, 202, { ok: true, doc: study.docSummaryById(userId, docId), job: jobs.getJob(docId) });
      }
      if (b === 'rebuild' && method === 'POST') {
        getDocOr404(docId, userId);
        if (jobs.isRunning(docId)) return sendError(res, 409, 'Tài liệu đang được xử lý, vui lòng chờ.');
        const dir = docDir(docId);
        if (!fs.existsSync(path.join(dir, 'pages.jsonl'))) return sendError(res, 400, 'Chưa có dữ liệu trang để dựng lại.');
        db.prepare("UPDATE docs SET status='building', error=NULL, updated_at=? WHERE id=?").run(localIso(), docId);
        try {
          const result = buildDoc(docId);
          return sendJson(res, 200, { ok: true, result, doc: study.docSummaryById(userId, docId) });
        } catch (e) {
          db.prepare("UPDATE docs SET status='error', error=?, updated_at=? WHERE id=?").run(String(e.message || e).slice(0, 1000), localIso(), docId);
          return sendError(res, 500, 'Dựng lại cấu trúc thất bại: ' + e.message);
        }
      }
      if (b === 'pages' && c && method === 'GET') return handleGetPage(res, userId, docId, c);
      if (b === 'img' && c && (method === 'GET' || method === 'HEAD')) return handleGetImage(req, res, userId, docId, c);
      if (b === 'annotations' && !c && method === 'GET') {
        getDocOr404(docId, userId);
        return sendJson(res, 200, { annotations: listAnnotationsQuery({ userId, docId }) });
      }
    }
  }

  // ---- annotations ----
  if (sub === 'annotations') {
    if (!a && method === 'GET') {
      const docId = url.searchParams.get('docId') || undefined;
      const kind = url.searchParams.get('kind') || undefined;
      const limit = clampInt(url.searchParams.get('limit'), 1, 2000, 600);
      if (docId) getDocOr404(docId, userId);
      return sendJson(res, 200, { annotations: listAnnotationsQuery({ userId, docId, kind, limit }) });
    }
    if (!a && method === 'POST') {
      const body = await readJson(req);
      return handleCreateAnnotation(req, res, body, userId);
    }
    if (a && method === 'PUT') {
      const body = await readJson(req);
      return handleUpdateAnnotation(req, res, a, body, userId);
    }
    if (a && method === 'DELETE') {
      const info = db.prepare('DELETE FROM annotations WHERE id=? AND user_id=?').run(a, userId);
      if (!info.changes) return sendError(res, 404, 'Không tìm thấy ghi chú.');
      return sendJson(res, 200, { ok: true });
    }
    if (a && method === 'GET') {
      const ann = getAnnotationFull(userId, a);
      if (!ann) return sendError(res, 404, 'Không tìm thấy ghi chú.');
      return sendJson(res, 200, { annotation: ann });
    }
  }

  // ---- progress ----
  if (sub === 'progress' && method === 'POST') {
    const body = await readJson(req);
    return handleProgress(req, res, body, userId);
  }

  // ---- cards ----
  if (sub === 'cards') {
    if (!a && method === 'GET') return handleListCards(res, url, userId);
    if (!a && method === 'POST') {
      const body = await readJson(req);
      return handleCreateCard(req, res, body, userId);
    }
    if (a === 'suggest' && !b && method === 'POST') {
      const body = await readJson(req);
      return handleSuggestCards(req, res, body, userId);
    }
    if (a === 'bulk' && !b && method === 'POST') {
      const body = await readJson(req);
      return handleBulkCards(req, res, body, userId);
    }
    if (a && !b && (method === 'PUT' || method === 'PATCH')) {
      const body = await readJson(req);
      return handleUpdateCard(req, res, a, body, userId);
    }
    if (a && !b && method === 'DELETE') {
      const info = db.prepare('DELETE FROM cards WHERE id=? AND user_id=?').run(a, userId);
      if (!info.changes) return sendError(res, 404, 'Không tìm thấy thẻ.');
      return sendJson(res, 200, { ok: true });
    }
  }

  // ---- review ----
  if (sub === 'review') {
    if (a === 'queue' && method === 'GET') return handleReviewQueue(res, url, userId);
    if (a === 'answer' && method === 'POST') {
      const body = await readJson(req);
      return handleReviewAnswer(req, res, body, userId);
    }
  }

  // ---- quiz ----
  if (sub === 'quiz') {
    if (a === 'result' && method === 'POST') {
      const body = await readJson(req);
      return handleQuizResult(req, res, body, userId);
    }
    if (!a && method === 'POST') {
      const body = await readJson(req);
      return handleCreateQuiz(req, res, body, userId);
    }
  }

  // ---- plan ----
  if (sub === 'plan') {
    if (method === 'GET') return sendJson(res, 200, study.computePlanToday(userId));
    if (method === 'PUT' || method === 'POST') {
      const body = await readJson(req);
      return handlePutPlan(req, res, body, userId);
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM plans WHERE user_id=?').run(userId);
      return sendJson(res, 200, { ok: true, plan: null, today: null });
    }
  }

  // ---- dashboard / stats ----
  if (sub === 'dashboard' && method === 'GET') return sendJson(res, 200, study.dashboardData(userId));
  if (sub === 'stats' && method === 'GET') return sendJson(res, 200, study.statsData(userId));

  // ---- search ----
  if (sub === 'search' && method === 'GET') {
    const q = String(url.searchParams.get('q') || '').slice(0, 200);
    const docId = url.searchParams.get('docId') || null;
    const limit = clampInt(url.searchParams.get('limit'), 1, 100, 30);
    const excludeAux = url.searchParams.get('excludeAux') === '1';
    if (docId) getDocOr404(docId, userId);
    const t0 = Date.now();
    const result = search.searchPages({ q, docId, limit, excludeAux, userId });
    const secCache = new Map();
    for (const r of result.results || []) {
      if (r.sectionId && !secCache.has(r.sectionId)) {
        const sr = db.prepare('SELECT title, number FROM sections WHERE id=?').get(r.sectionId);
        secCache.set(r.sectionId, sr ? { title: sr.title, number: sr.number || '' } : { title: '', number: '' });
      }
      const secInfo = r.sectionId ? secCache.get(r.sectionId) : null;
      r.sectionTitle = secInfo ? (secInfo.number ? `${secInfo.number} ${secInfo.title}` : secInfo.title) : '';
    }
    return sendJson(res, 200, { ...result, tookMs: Date.now() - t0 });
  }

  // ---- chats + AI ----
  if (sub === 'chats') {
    if (!a && method === 'GET') return sendJson(res, 200, { chats: ai.listChats(userId, url.searchParams.get('docId') || undefined) });
    if (!a && method === 'POST') {
      const body = await readJson(req);
      let docId = body.docId || null;
      if (docId && !db.prepare('SELECT 1 FROM docs WHERE id=? AND user_id=?').get(docId, userId)) docId = null;
      const chat = ai.createChat(userId, docId, String(body.title || '').trim().slice(0, 120) || 'Cuộc trò chuyện mới');
      return sendJson(res, 201, { chat });
    }
    if (a && !b && method === 'GET') {
      const chat = ai.getChat(userId, a);
      if (!chat) return sendError(res, 404, 'Không tìm thấy cuộc trò chuyện.');
      return sendJson(res, 200, { chat });
    }
    if (a && !b && method === 'DELETE') {
      const ok = ai.deleteChat(userId, a);
      if (!ok) return sendError(res, 404, 'Không tìm thấy cuộc trò chuyện.');
      return sendJson(res, 200, { ok: true });
    }
    if (a && !b && method === 'PATCH') {
      const body = await readJson(req);
      if (!ai.getChat(userId, a)) return sendError(res, 404, 'Không tìm thấy cuộc trò chuyện.');
      if (body.title !== undefined) {
        const t = String(body.title || '').trim().slice(0, 120);
        if (!t) return sendError(res, 400, 'Tiêu đề không được để trống.');
        db.prepare('UPDATE chats SET title=? WHERE id=? AND user_id=?').run(t, a, userId);
      }
      return sendJson(res, 200, { chat: ai.getChat(userId, a) });
    }
  }

  if (sub === 'ai' && a === 'chat' && method === 'POST') {
    const body = await readJson(req);
    let prep;
    try {
      prep = ai.prepareChat(userId, body);
    } catch (e) {
      return sendError(res, e.status || 400, e.message || 'Không chuẩn bị được yêu cầu AI.');
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    if (res.socket) {
      try {
        res.socket.setNoDelay(true);
      } catch {}
    }
    const emit = sseSend(res);
    const ac = new AbortController();
    let finished = false;
    res.on('close', () => {
      if (!finished) ac.abort();
    });
    try {
      await ai.completeChat(prep, emit, ac.signal);
    } catch (e) {
      emit({ type: 'error', error: ai.friendlyFetchError(e) });
    }
    finished = true;
    try {
      if (!res.writableEnded) res.end();
    } catch {}
    return;
  }

  // ---- export / import ----
  if (sub === 'export' && method === 'GET') return handleExport(res, userId);
  if (sub === 'import' && method === 'POST') return handleImport(req, res, userId);

  return sendError(res, 404, 'Không tìm thấy API: ' + url.pathname);
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

function serveStatic(req, res, url) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') return sendError(res, 405, 'Phương thức không hỗ trợ.');
  let rel = '';
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    rel = url.pathname;
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const safeRel = path.normalize(rel).replace(/^([/\\])+/, '');
  let file = path.join(WEB_DIR, safeRel);
  if (!file.startsWith(WEB_DIR)) return sendError(res, 403, 'Truy cập bị từ chối.');
  let st = null;
  try {
    st = fs.statSync(file);
  } catch {}
  if (!st || !st.isFile()) {
    if (!path.extname(safeRel)) {
      file = path.join(WEB_DIR, 'index.html');
      try {
        st = fs.statSync(file);
      } catch {
        return sendError(res, 404, 'Không tìm thấy giao diện web (thư mục web/).');
      }
    } else {
      return sendError(res, 404, 'Không tìm thấy tệp.');
    }
  }
  const ext = path.extname(file).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-cache',
  };
  res.writeHead(200, headers);
  if (method === 'HEAD') return res.end();
  const stream = fs.createReadStream(file);
  stream.on('error', () => {
    try {
      res.end();
    } catch {}
  });
  stream.pipe(res);
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  // Security headers on every response
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  );
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (xfProto === 'https' || (req.socket && req.socket.encrypted)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return sendError(res, 400, 'Yêu cầu không hợp lệ.');
  }
  let seg;
  try {
    seg = url.pathname
      .split('/')
      .filter(Boolean)
      .map((s) => decodeURIComponent(s));
  } catch {
    seg = url.pathname.split('/').filter(Boolean);
  }
  try {
    if (seg[0] === 'api') {
      await handleApi(req, res, url, seg);
    } else {
      serveStatic(req, res, url);
    }
  } catch (e) {
    const status = e && e.status ? e.status : 500;
    if (status >= 500) console.error('[api]', req.method, url.pathname, e && e.stack ? e.stack : e);
    const msg = e && e.status ? e.message : e && /^SQLITE/.test(e.code || '') ? 'Lỗi cơ sở dữ liệu: ' + e.message : (e && e.message) || 'Lỗi máy chủ.';
    sendError(res, status, msg);
  }
});

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error(`\n[Study Studio] Cổng ${PORT} đang được sử dụng bởi ứng dụng khác.`);
    console.error(`Hãy đóng ứng dụng đó hoặc chạy với cổng khác, ví dụ (PowerShell): $env:PORT=5181; node server.js\n`);
  } else {
    console.error('[Study Studio] Lỗi máy chủ:', e);
  }
  process.exit(1);
});

try {
  auth.ensureAdminFromEnv();
} catch (e) {
  console.error('[auth] ensureAdminFromEnv:', e && e.message ? e.message : e);
}

server.listen(PORT, HOST, () => {
  console.log(`\n  Study Studio đang chạy tại  http://localhost:${PORT}`);
  console.log(`  Dữ liệu: ${DATA_DIR}`);
  if (auth.setupNeeded()) console.log('  Chưa có tài khoản: mở web để tạo tài khoản quản trị đầu tiên.');
  console.log('  Nhấn Ctrl+C để dừng.\n');
  try {
    jobs.resumePendingJobs();
  } catch (e) {
    console.error('[jobs] resume error:', e.message);
  }
});

process.on('uncaughtException', (e) => {
  console.error('[uncaughtException]', e && e.stack ? e.stack : e);
});
process.on('unhandledRejection', (e) => {
  console.error('[unhandledRejection]', e && e.stack ? e.stack : e);
});

module.exports = { server };
