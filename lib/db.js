'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.STUDIO_DATA_DIR ? path.resolve(process.env.STUDIO_DATA_DIR) : path.join(ROOT, 'data');
const DOCS_DIR = path.join(DATA_DIR, 'docs');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
for (const d of [DATA_DIR, DOCS_DIR, UPLOADS_DIR]) fs.mkdirSync(d, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'study.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=OFF; PRAGMA busy_timeout=5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  disabled INTEGER DEFAULT 0,
  created_at TEXT,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  csrf_token TEXT NOT NULL,
  created_at TEXT,
  expires_at TEXT,
  last_seen_at TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  email TEXT,
  note TEXT,
  created_by INTEGER,
  created_at TEXT,
  expires_at TEXT,
  used_by INTEGER,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY,
  user_id INTEGER,
  title TEXT NOT NULL,
  filename TEXT,
  source_path TEXT,
  kind TEXT DEFAULT 'pdf',
  status TEXT DEFAULT 'pending',
  error TEXT,
  pages_total INTEGER DEFAULT 0,
  pages_done INTEGER DEFAULT 0,
  ocr_pages INTEGER DEFAULT 0,
  size_bytes INTEGER DEFAULT 0,
  created_at TEXT,
  updated_at TEXT,
  built_at TEXT
);
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT NOT NULL,
  parent_id INTEGER,
  level INTEGER NOT NULL,
  number TEXT DEFAULT '',
  title TEXT NOT NULL,
  page_start INTEGER DEFAULT 0,
  page_end INTEGER DEFAULT 0,
  order_idx INTEGER DEFAULT 0,
  is_aux INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sections_doc ON sections(doc_id, order_idx);
CREATE TABLE IF NOT EXISTS pages (
  doc_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  section_id INTEGER,
  text TEXT,
  blocks_json TEXT,
  words INTEGER DEFAULT 0,
  ocr INTEGER DEFAULT 0,
  aux INTEGER DEFAULT 0,
  label TEXT,
  img TEXT,
  pw INTEGER DEFAULT 0,
  ph INTEGER DEFAULT 0,
  PRIMARY KEY (doc_id, n)
);
CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(text, doc_id UNINDEXED, page UNINDEXED, tokenize='porter unicode61');
CREATE TABLE IF NOT EXISTS annotations (
  id TEXT PRIMARY KEY,
  user_id INTEGER,
  doc_id TEXT NOT NULL,
  page INTEGER,
  section_id INTEGER,
  kind TEXT NOT NULL,
  text TEXT,
  note TEXT,
  color TEXT,
  start_off INTEGER,
  end_off INTEGER,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ann_doc ON annotations(doc_id, page);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  user_id INTEGER,
  doc_id TEXT,
  section_id INTEGER,
  page INTEGER,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  source TEXT DEFAULT 'manual',
  origin TEXT,
  ease REAL DEFAULT 2.5,
  interval REAL DEFAULT 0,
  reps INTEGER DEFAULT 0,
  lapses INTEGER DEFAULT 0,
  due_at TEXT,
  suspended INTEGER DEFAULT 0,
  created_at TEXT,
  last_reviewed_at TEXT,
  first_reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_cards_doc ON cards(doc_id, due_at);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  card_id TEXT,
  doc_id TEXT,
  rating INTEGER,
  interval_before REAL,
  interval_after REAL,
  reviewed_at TEXT,
  was_new INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS page_progress (
  doc_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  user_id INTEGER,
  read_at TEXT,
  last_at TEXT,
  PRIMARY KEY (doc_id, n)
);
CREATE TABLE IF NOT EXISTS user_daily (
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  seconds REAL DEFAULT 0,
  reviews INTEGER DEFAULT 0,
  cards_new INTEGER DEFAULT 0,
  quiz_total INTEGER DEFAULT 0,
  quiz_correct INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, day, doc_id)
);
CREATE TABLE IF NOT EXISTS concepts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT NOT NULL,
  section_id INTEGER,
  page INTEGER,
  term TEXT,
  definition TEXT,
  kind TEXT,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_concepts_doc ON concepts(doc_id, section_id);
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  doc_id TEXT,
  scope TEXT,
  taken_at TEXT,
  total INTEGER,
  correct INTEGER
);
CREATE TABLE IF NOT EXISTS plans (
  user_id INTEGER PRIMARY KEY,
  doc_id TEXT,
  start_date TEXT,
  target_date TEXT,
  minutes_per_day INTEGER,
  days_per_week INTEGER
);
CREATE TABLE IF NOT EXISTS user_settings (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  user_id INTEGER,
  doc_id TEXT,
  title TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS chat_msgs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT,
  role TEXT,
  content TEXT,
  sources_json TEXT,
  created_at TEXT
);
-- Legacy single-user tables kept so old databases can be adopted by the first admin.
CREATE TABLE IF NOT EXISTS plan (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  doc_id TEXT,
  start_date TEXT,
  target_date TEXT,
  minutes_per_day INTEGER,
  days_per_week INTEGER
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS daily (
  day TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  seconds REAL DEFAULT 0,
  reviews INTEGER DEFAULT 0,
  cards_new INTEGER DEFAULT 0,
  quiz_total INTEGER DEFAULT 0,
  quiz_correct INTEGER DEFAULT 0,
  PRIMARY KEY (day, doc_id)
);
`);

// Lightweight migrations for databases created by earlier builds
for (const [col, def] of [
  ['img', 'TEXT'],
  ['pw', 'INTEGER DEFAULT 0'],
  ['ph', 'INTEGER DEFAULT 0'],
]) {
  try {
    db.exec(`ALTER TABLE pages ADD COLUMN ${col} ${def}`);
  } catch {}
}
for (const tbl of ['docs', 'annotations', 'cards', 'reviews', 'page_progress', 'quiz_attempts', 'chats']) {
  try {
    db.exec(`ALTER TABLE ${tbl} ADD COLUMN user_id INTEGER`);
  } catch {}
}

db.exec(`
CREATE INDEX IF NOT EXISTS idx_docs_user ON docs(user_id, status);
CREATE INDEX IF NOT EXISTS idx_ann_user ON annotations(user_id, doc_id, page);
CREATE INDEX IF NOT EXISTS idx_cards_user ON cards(user_id, doc_id, due_at);
CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews(user_id, doc_id, reviewed_at);
CREATE INDEX IF NOT EXISTS idx_pp_user ON page_progress(user_id, doc_id);
CREATE INDEX IF NOT EXISTS idx_quiz_user ON quiz_attempts(user_id, doc_id);
CREATE INDEX IF NOT EXISTS idx_chats_user ON chats(user_id, doc_id);
`);

function uid(n = 8) {
  return crypto.randomBytes(n).toString('hex');
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** Local date key YYYY-MM-DD */
function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDaysKey(key, delta) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return dayKey(dt);
}

/** ISO local datetime string (keeps timezone info simple for single-machine app) */
function localIso(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function parseLocalIso(s) {
  if (!s) return new Date(0);
  const [datePart, timePart = '00:00:00'] = s.split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm, ss] = timePart.split(':').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, ss || 0);
}

function docDir(id) {
  return path.join(DOCS_DIR, id);
}

const DEFAULT_SETTINGS = {
  ai: { baseUrl: '', apiKey: '', model: '', temperature: 0.3 },
  newPerDay: 20,
  theme: 'light',
  readerMode: 'split',
  readerFont: 18,
  quizCount: 10,
  studentName: '',
};

/** Per-user settings (falls back to defaults; legacy rows are moved in adoptLegacyData). */
function getSettings(userId) {
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  if (!userId) return out;
  try {
    const rows = db.prepare('SELECT key, value FROM user_settings WHERE user_id=?').all(userId);
    for (const r of rows) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {}
    }
  } catch {}
  return out;
}

function setSetting(userId, key, value) {
  if (!userId) return;
  db.prepare(
    'INSERT INTO user_settings(user_id, key, value) VALUES(?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET value=excluded.value'
  ).run(userId, key, JSON.stringify(value));
}

function bumpDaily(userId, docId, field, amount = 1, day = dayKey()) {
  const allowed = ['seconds', 'reviews', 'cards_new', 'quiz_total', 'quiz_correct'];
  if (!allowed.includes(field) || !docId || !userId) return;
  db.prepare(
    `INSERT INTO user_daily(user_id, day, doc_id, ${field}) VALUES(?, ?, ?, ?)
     ON CONFLICT(user_id, day, doc_id) DO UPDATE SET ${field} = ${field} + excluded.${field}`
  ).run(userId, day, docId, amount);
}

function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  }
}

/**
 * Assign pre-auth single-user rows (user_id IS NULL) and legacy settings/plan/daily
 * to a user (the first admin created on a migrated local database).
 */
function adoptLegacyData(userId) {
  if (!userId) return false;
  const owned = db.prepare('SELECT 1 FROM docs WHERE user_id IS NOT NULL LIMIT 1').get();
  if (owned) return false;
  let moved = false;
  tx(() => {
    for (const t of ['docs', 'annotations', 'cards', 'reviews', 'page_progress', 'quiz_attempts', 'chats']) {
      try {
        const r = db.prepare(`UPDATE ${t} SET user_id=? WHERE user_id IS NULL`).run(userId);
        if (r.changes) moved = true;
      } catch {}
    }
    try {
      const oldPlan = db.prepare('SELECT * FROM plan WHERE id=1').get();
      if (oldPlan && oldPlan.doc_id) {
        db.prepare(
          `INSERT OR IGNORE INTO plans(user_id, doc_id, start_date, target_date, minutes_per_day, days_per_week)
           VALUES(?,?,?,?,?,?)`
        ).run(userId, oldPlan.doc_id, oldPlan.start_date, oldPlan.target_date, oldPlan.minutes_per_day, oldPlan.days_per_week);
        db.prepare('DELETE FROM plan').run();
        moved = true;
      }
    } catch {}
    try {
      const oldSettings = db.prepare('SELECT key, value FROM settings').all();
      if (oldSettings.length) {
        const ins = db.prepare(
          'INSERT INTO user_settings(user_id, key, value) VALUES(?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET value=excluded.value'
        );
        for (const row of oldSettings) ins.run(userId, row.key, row.value);
        db.prepare('DELETE FROM settings').run();
        moved = true;
      }
    } catch {}
    try {
      const oldDaily = db.prepare('SELECT * FROM daily').all();
      if (oldDaily.length) {
        const ins = db.prepare(
          `INSERT INTO user_daily(user_id, day, doc_id, seconds, reviews, cards_new, quiz_total, quiz_correct)
           VALUES(?,?,?,?,?,?,?,?)
           ON CONFLICT(user_id, day, doc_id) DO UPDATE SET seconds=excluded.seconds, reviews=excluded.reviews,
             cards_new=excluded.cards_new, quiz_total=excluded.quiz_total, quiz_correct=excluded.quiz_correct`
        );
        for (const r of oldDaily) ins.run(userId, r.day, r.doc_id, r.seconds || 0, r.reviews || 0, r.cards_new || 0, r.quiz_total || 0, r.quiz_correct || 0);
        db.prepare('DELETE FROM daily').run();
        moved = true;
      }
    } catch {}
  });
  return moved;
}

module.exports = {
  db,
  ROOT,
  DATA_DIR,
  DOCS_DIR,
  UPLOADS_DIR,
  uid,
  dayKey,
  addDaysKey,
  localIso,
  parseLocalIso,
  docDir,
  getSettings,
  setSetting,
  DEFAULT_SETTINGS,
  bumpDaily,
  tx,
  adoptLegacyData,
};
