'use strict';
/**
 * Authentication & accounts: email + password (scrypt), cookie sessions, CSRF tokens,
 * invite-only registration, user administration. Node built-ins only.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  db,
  uid,
  localIso,
  tx,
  adoptLegacyData,
  DOCS_DIR,
  UPLOADS_DIR,
  docDir,
} = require('./db');

const SESSION_COOKIE = 'ss_session';
const SESSION_DAYS = 30;
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${dk.toString('hex')}`;
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4], 'hex');
    const expected = Buffer.from(parts[5], 'hex');
    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || !salt.length || !expected.length) return false;
    const dk = crypto.scryptSync(String(password), salt, expected.length, { N, r, p });
    return dk.length === expected.length && crypto.timingSafeEqual(dk, expected);
  } catch {
    return false;
  }
}

/** Dummy verify to equalise timing when an email does not exist. */
function burnPasswordTime(password) {
  try {
    crypto.scryptSync(String(password || ''), crypto.randomBytes(16), SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  } catch {}
}

function validateEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (!email) throw httpError(400, 'Vui lòng nhập email.');
  if (email.length > 254 || !EMAIL_RE.test(email)) throw httpError(400, 'Email không hợp lệ.');
  return email;
}

function validatePassword(raw, label = 'Mật khẩu') {
  const pw = String(raw || '');
  if (pw.length < 8) throw httpError(400, `${label} phải có ít nhất 8 ký tự.`);
  if (pw.length > 200) throw httpError(400, `${label} quá dài (tối đa 200 ký tự).`);
  return pw;
}

function cleanName(raw) {
  return String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 60);
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
function publicUser(u) {
  if (!u) return null;
  return {
    id: Number(u.id),
    email: u.email,
    name: u.name || '',
    role: u.role === 'admin' ? 'admin' : 'user',
    disabled: !!u.disabled,
    createdAt: u.created_at || null,
    lastLoginAt: u.last_login_at || null,
  };
}

function getUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id=?').get(Number(id)) || null;
}

function getUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email=?').get(String(email || '').trim().toLowerCase()) || null;
}

function countUsers() {
  return Number(db.prepare('SELECT COUNT(*) c FROM users').get().c) || 0;
}

function setupNeeded() {
  return countUsers() === 0;
}

function insertUser({ email, name, password, role = 'user' }) {
  const em = validateEmail(email);
  const pw = validatePassword(password);
  const nm = cleanName(name);
  if (getUserByEmail(em)) throw httpError(409, 'Email này đã được sử dụng.');
  const now = localIso();
  const info = db
    .prepare('INSERT INTO users(email, name, password_hash, role, disabled, created_at) VALUES(?,?,?,?,0,?)')
    .run(em, nm || em.split('@')[0], hashPassword(pw), role === 'admin' ? 'admin' : 'user', now);
  return getUserById(Number(info.lastInsertRowid));
}

/** First-run setup: only allowed while there are no accounts. First account becomes admin. */
function setupAdmin({ name, email, password }) {
  if (!setupNeeded()) throw httpError(409, 'Hệ thống đã có tài khoản. Vui lòng đăng nhập.');
  const user = insertUser({ email, name, password, role: 'admin' });
  try {
    adoptLegacyData(user.id);
  } catch (e) {
    console.error('[auth] adoptLegacyData:', e && e.message ? e.message : e);
  }
  return user;
}

/** Optional bootstrap admin from env (Fly secrets) when the database has no accounts yet. */
function ensureAdminFromEnv() {
  if (!setupNeeded()) return null;
  const email = process.env.STUDIO_ADMIN_EMAIL;
  const password = process.env.STUDIO_ADMIN_PASSWORD;
  if (!email || !password) return null;
  try {
    const user = insertUser({ email, name: process.env.STUDIO_ADMIN_NAME || 'Quản trị', password, role: 'admin' });
    try {
      adoptLegacyData(user.id);
    } catch (e) {
      console.error('[auth] adoptLegacyData:', e && e.message ? e.message : e);
    }
    console.log('[auth] Đã tạo tài khoản quản trị từ biến môi trường:', user.email);
    return user;
  } catch (e) {
    console.error('[auth] Không tạo được admin từ biến môi trường:', e && e.message ? e.message : e);
    return null;
  }
}

function authenticate(email, password) {
  const em = String(email || '').trim().toLowerCase();
  const user = getUserByEmail(em);
  if (!user) {
    burnPasswordTime(password);
    throw httpError(401, 'Email hoặc mật khẩu không đúng.');
  }
  if (!verifyPassword(password, user.password_hash)) throw httpError(401, 'Email hoặc mật khẩu không đúng.');
  if (user.disabled) throw httpError(403, 'Tài khoản đã bị khoá. Vui lòng liên hệ quản trị viên.');
  const now = localIso();
  db.prepare('UPDATE users SET last_login_at=? WHERE id=?').run(now, user.id);
  return getUserById(user.id);
}

function changePassword(userId, currentPassword, newPassword, keepTokenHash = null) {
  const user = getUserById(userId);
  if (!user) throw httpError(404, 'Không tìm thấy tài khoản.');
  if (!verifyPassword(currentPassword, user.password_hash)) throw httpError(400, 'Mật khẩu hiện tại không đúng.');
  const pw = validatePassword(newPassword, 'Mật khẩu mới');
  if (String(currentPassword) === pw) throw httpError(400, 'Mật khẩu mới phải khác mật khẩu hiện tại.');
  tx(() => {
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(pw), userId);
    if (keepTokenHash) db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(userId, keepTokenHash);
    else db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
  });
  return true;
}

// ---------------------------------------------------------------------------
// Rate limiting (in-memory, per process)
// ---------------------------------------------------------------------------
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= now) {
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.count++;
  if (buckets.size > 4000) {
    for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
  }
  return b.count <= max;
}
function clientKey(req) {
  // Fly's proxy overwrites Fly-Client-IP and appends the peer to X-Forwarded-For.
  // Prefer those over the left-most XFF entry, which a client can spoof to dodge rate limits.
  const flyIp = String(req.headers['fly-client-ip'] || '').trim();
  if (flyIp) return flyIp;
  const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length) return parts[parts.length - 1];
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// ---------------------------------------------------------------------------
// Sessions & cookies
// ---------------------------------------------------------------------------
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    let v = part.slice(i + 1).trim();
    try {
      v = decodeURIComponent(v);
    } catch {}
    if (k) out[k] = v;
  }
  return out;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function isSecureRequest(req) {
  const pref = String(process.env.COOKIE_SECURE || 'auto').toLowerCase();
  if (pref === '1' || pref === 'true') return true;
  if (pref === '0' || pref === 'false') return false;
  if (req.socket && req.socket.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function sessionCookie(req, token, maxAgeSec) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (maxAgeSec <= 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  if (isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function createSession(userId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(24).toString('hex');
  const now = new Date();
  const exp = new Date(now.getTime() + SESSION_DAYS * 86400000);
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(localIso(now));
  db.prepare(
    'INSERT INTO sessions(token_hash, user_id, csrf_token, created_at, expires_at, last_seen_at, user_agent) VALUES(?,?,?,?,?,?,?)'
  ).run(hashToken(token), userId, csrfToken, localIso(now), localIso(exp), localIso(now), String(req.headers['user-agent'] || '').slice(0, 200));
  return { token, csrfToken, expiresAt: localIso(exp), maxAge: SESSION_DAYS * 86400 };
}

function getSession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const th = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.token_hash, s.csrf_token, s.expires_at, s.last_seen_at, u.*
       FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`
    )
    .get(th);
  if (!row) return null;
  const now = new Date();
  if (new Date(String(row.expires_at || '').replace(' ', 'T')).getTime() <= now.getTime()) {
    try {
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(th);
    } catch {}
    return null;
  }
  if (row.disabled) {
    try {
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(th);
    } catch {}
    return null;
  }
  // Touch last_seen_at at most every 5 minutes.
  try {
    const last = row.last_seen_at ? new Date(String(row.last_seen_at)).getTime() : 0;
    if (!last || now.getTime() - last > 300000) db.prepare('UPDATE sessions SET last_seen_at=? WHERE token_hash=?').run(localIso(now), th);
  } catch {}
  return { tokenHash: th, csrfToken: row.csrf_token, expiresAt: row.expires_at, user: publicUser(row) };
}

function destroySession(tokenHash) {
  if (!tokenHash) return;
  try {
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash);
  } catch {}
}

function destroyUserSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
}

function verifyCsrf(req, session) {
  if (!session) return false;
  const sent = String(req.headers['x-csrf-token'] || '');
  if (!sent || sent.length !== String(session.csrfToken || '').length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(String(session.csrfToken)));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generateInviteCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let i = 0; i < 8; i++) raw += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
    const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    if (!db.prepare('SELECT 1 FROM invites WHERE code=?').get(code)) return code;
  }
  throw httpError(500, 'Không tạo được mã mời, hãy thử lại.');
}

function createInvite({ email = '', note = '', expiresDays = 14, createdBy = null } = {}) {
  let em = null;
  if (email && String(email).trim()) em = validateEmail(email);
  const days = Math.max(1, Math.min(90, Number(expiresDays) || 14));
  const now = new Date();
  const exp = new Date(now.getTime() + days * 86400000);
  const code = generateInviteCode();
  db.prepare('INSERT INTO invites(code, email, note, created_by, created_at, expires_at) VALUES(?,?,?,?,?,?)').run(
    code,
    em,
    String(note || '').trim().slice(0, 120) || null,
    createdBy || null,
    localIso(now),
    localIso(exp)
  );
  return db.prepare('SELECT * FROM invites WHERE code=?').get(code);
}

function listInvites() {
  const now = localIso();
  return db
    .prepare(
      `SELECT i.code, i.email, i.note, i.created_by AS createdBy, i.created_at AS createdAt, i.expires_at AS expiresAt,
              i.used_by AS usedBy, i.used_at AS usedAt, u.email AS usedByEmail, c.email AS createdByEmail
       FROM invites i LEFT JOIN users u ON u.id=i.used_by LEFT JOIN users c ON c.id=i.created_by
       ORDER BY i.rowid DESC LIMIT 300`
    )
    .all()
    .map((r) => ({
      ...r,
      used: !!r.usedBy,
      expired: !r.used && String(r.expiresAt || '') < now,
    }));
}

function revokeInvite(code) {
  const c = String(code || '').trim().toUpperCase();
  const inv = db.prepare('SELECT * FROM invites WHERE code=?').get(c);
  if (!inv) throw httpError(404, 'Không tìm thấy mã mời.');
  if (inv.used_by) throw httpError(409, 'Mã mời đã được sử dụng, không thể thu hồi.');
  db.prepare('DELETE FROM invites WHERE code=?').run(c);
  return true;
}

function registerWithInvite({ email, name, password, inviteCode }) {
  const em = validateEmail(email);
  const pw = validatePassword(password);
  const nm = cleanName(name);
  const code = String(inviteCode || '').trim().toUpperCase();
  if (!code) throw httpError(400, 'Vui lòng nhập mã mời.');
  const inv = db.prepare('SELECT * FROM invites WHERE code=?').get(code);
  if (!inv) throw httpError(400, 'Mã mời không hợp lệ hoặc đã hết hạn.');
  if (inv.used_by) throw httpError(400, 'Mã mời này đã được sử dụng.');
  if (inv.expires_at && String(inv.expires_at) < localIso()) throw httpError(400, 'Mã mời đã hết hạn.');
  if (inv.email && inv.email.toLowerCase() !== em) throw httpError(400, 'Mã mời này chỉ dùng được với email đã được chỉ định.');
  if (getUserByEmail(em)) throw httpError(409, 'Email này đã được sử dụng.');
  let userId = null;
  tx(() => {
    const now = localIso();
    const info = db
      .prepare("INSERT INTO users(email, name, password_hash, role, disabled, created_at) VALUES(?,?,?,'user',0,?)")
      .run(em, nm || em.split('@')[0], hashPassword(pw), now);
    userId = Number(info.lastInsertRowid);
    db.prepare('UPDATE invites SET used_by=?, used_at=? WHERE code=?').run(userId, now, code);
    db.prepare('UPDATE users SET last_login_at=? WHERE id=?').run(now, userId);
  });
  return getUserById(userId);
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
function adminCount() {
  return Number(db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND disabled=0").get().c) || 0;
}

function listUsers() {
  return db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.disabled, u.created_at AS createdAt, u.last_login_at AS lastLoginAt,
              (SELECT COUNT(*) FROM docs d WHERE d.user_id=u.id) AS docsCount,
              (SELECT COALESCE(SUM(size_bytes),0) FROM docs d WHERE d.user_id=u.id) AS storageBytes,
              (SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at > ?) AS activeSessions
       FROM users u ORDER BY u.id ASC`
    )
    .all(localIso());
}

function adminOverview() {
  const now = localIso();
  const users = Number(db.prepare('SELECT COUNT(*) c FROM users').get().c) || 0;
  const admins = Number(db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c) || 0;
  const disabled = Number(db.prepare('SELECT COUNT(*) c FROM users WHERE disabled=1').get().c) || 0;
  const invitesActive = Number(db.prepare('SELECT COUNT(*) c FROM invites WHERE used_by IS NULL AND expires_at > ?').get(now).c) || 0;
  const invitesUsed = Number(db.prepare('SELECT COUNT(*) c FROM invites WHERE used_by IS NOT NULL').get().c) || 0;
  const docs = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size_bytes),0) bytes FROM docs').get();
  const sessions = Number(db.prepare('SELECT COUNT(*) c FROM sessions WHERE expires_at > ?').get(now).c) || 0;
  return {
    users,
    admins,
    disabled,
    invitesActive,
    invitesUsed,
    docs: Number(docs.c) || 0,
    storageBytes: Number(docs.bytes) || 0,
    activeSessions: sessions,
  };
}

function setUserDisabled(actorId, targetId, disabled) {
  const target = getUserById(targetId);
  if (!target) throw httpError(404, 'Không tìm thấy người dùng.');
  if (Number(target.id) === Number(actorId)) throw httpError(400, 'Bạn không thể tự khoá tài khoản của mình.');
  if (disabled && target.role === 'admin' && adminCount() <= 1) throw httpError(400, 'Không thể khoá quản trị viên cuối cùng.');
  db.prepare('UPDATE users SET disabled=? WHERE id=?').run(disabled ? 1 : 0, target.id);
  if (disabled) destroyUserSessions(target.id);
  return publicUser(getUserById(target.id));
}

function generateTempPassword() {
  const bytes = crypto.randomBytes(9);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}`;
}

function adminResetPassword(actorId, targetId, password = '') {
  const target = getUserById(targetId);
  if (!target) throw httpError(404, 'Không tìm thấy người dùng.');
  if (Number(target.id) === Number(actorId)) throw httpError(400, 'Dùng Cài đặt → Tài khoản để đổi mật khẩu của chính bạn.');
  let pw = String(password || '');
  if (pw) validatePassword(pw, 'Mật khẩu mới');
  else pw = generateTempPassword();
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(pw), target.id);
  destroyUserSessions(target.id);
  return { tempPassword: pw, user: publicUser(target) };
}

function deleteUser(actorId, targetId) {
  const target = getUserById(targetId);
  if (!target) throw httpError(404, 'Không tìm thấy người dùng.');
  if (Number(target.id) === Number(actorId)) throw httpError(400, 'Bạn không thể tự xoá tài khoản của mình.');
  if (target.role === 'admin' && adminCount() <= 1) throw httpError(400, 'Không thể xoá quản trị viên cuối cùng.');
  const docs = db.prepare('SELECT id, source_path FROM docs WHERE user_id=?').all(target.id);
  const chatIds = db.prepare('SELECT id FROM chats WHERE user_id=?').all(target.id).map((c) => c.id);
  tx(() => {
    for (const d of docs) {
      db.prepare('DELETE FROM pages WHERE doc_id=?').run(d.id);
      db.prepare('DELETE FROM sections WHERE doc_id=?').run(d.id);
      db.prepare('DELETE FROM concepts WHERE doc_id=?').run(d.id);
      db.prepare('DELETE FROM pages_fts WHERE doc_id=?').run(d.id);
    }
    for (const cid of chatIds) db.prepare('DELETE FROM chat_msgs WHERE chat_id=?').run(cid);
    for (const t of ['annotations', 'cards', 'reviews', 'page_progress', 'user_daily', 'quiz_attempts', 'chats', 'plans', 'docs', 'user_settings', 'sessions']) {
      db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(target.id);
    }
    db.prepare('DELETE FROM users WHERE id=?').run(target.id);
  });
  for (const d of docs) {
    try {
      const dir = docDir(d.id);
      if (dir.startsWith(DOCS_DIR)) fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
    if (d.source_path) {
      try {
        const rel = path.relative(UPLOADS_DIR, d.source_path);
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) fs.rmSync(d.source_path, { force: true });
      } catch {}
    }
  }
  return true;
}

module.exports = {
  SESSION_COOKIE,
  hashPassword,
  verifyPassword,
  validateEmail,
  validatePassword,
  publicUser,
  getUserById,
  getUserByEmail,
  countUsers,
  setupNeeded,
  setupAdmin,
  ensureAdminFromEnv,
  authenticate,
  changePassword,
  rateLimit,
  clientKey,
  parseCookies,
  sessionCookie,
  createSession,
  getSession,
  destroySession,
  destroyUserSessions,
  verifyCsrf,
  createInvite,
  listInvites,
  revokeInvite,
  registerWithInvite,
  listUsers,
  adminOverview,
  setUserDisabled,
  adminResetPassword,
  deleteUser,
};
