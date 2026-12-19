'use strict';
/**
 * Full-text search (SQLite FTS5) + retrieval helper for the AI tutor (RAG).
 */
const { db } = require('./db');

const STOP = new Set(
  (
    'a an the and or but if then else of to in on at by for with from into over under about as is are was were be been being ' +
    'this that these those it its they them their we our you your i he she his her not no do does did doing have has had ' +
    'can could should would will shall may might must what which who whom whose when where why how much many more most ' +
    'some any all each every other such than also too very just only own same so because while during before after above ' +
    'below up down out off again further once here there both few between through against per via vs etc ' +
    'la gi cua va cac mot nhung duoc cho trong khi voi de nay do ra vao tu den theo nhu the nao tai sao nhu the nao ' +
    'xin hay giup toi ban co the cho biet lam ro giai thich trinh bay liet ke so sanh phan tich tom tat y nghia vai tro'
  ).split(/\s+/)
);

function stripDiacritics(s) {
  try {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D');
  } catch {
    return String(s || '');
  }
}

/** Extract searchable tokens (keeps original accents, filters tiny/stop words). */
function tokens(q) {
  const raw = String(q || '').match(/[\p{L}\p{N}]+/gu) || [];
  const out = [];
  const seen = new Set();
  for (const t of raw) {
    if (t.length < 2 && !/\d/.test(t)) continue;
    const key = t.toLowerCase();
    if (STOP.has(key) || STOP.has(stripDiacritics(key))) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= 12) break;
  }
  if (!out.length) {
    outer: for (const minLen of [3, 2, 1]) {
      for (const t of raw) {
        if (t.length < minLen) continue;
        const key = t.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(t);
        if (out.length >= 6) break outer;
      }
    }
  }
  return out;
}

function ftsExpr(toks, mode = 'OR') {
  const parts = toks.map((t) => '"' + t.replace(/"/g, '""') + '"');
  return parts.join(` ${mode} `);
}

function likeFallback(q, docId, limit, userId) {
  const toks = String(q || '')
    .match(/[\p{L}\p{N}]{3,}/gu)
    ?.slice(0, 3) || [];
  if (!toks.length || !userId) return [];
  const conds = toks.map(() => 'p.text LIKE ?').join(' OR ');
  const params = [userId, ...toks.map((t) => `%${t}%`)];
  let sql = `SELECT p.doc_id AS docId, p.n AS page, d.title AS docTitle, p.aux, substr(p.text, 1, 240) AS snippet
             FROM pages p JOIN docs d ON d.id = p.doc_id WHERE d.user_id = ? AND (${conds})`;
  if (docId) {
    sql += ' AND p.doc_id = ?';
    params.push(docId);
  }
  sql += ' ORDER BY p.doc_id, p.n LIMIT ?';
  params.push(limit);
  try {
    return db.prepare(sql).all(...params);
  } catch {
    return [];
  }
}

/**
 * Full-text search across pages of one user's library. Returns highlighted snippets using ⟦ ⟧ markers.
 */
function searchPages({ q, docId = null, limit = 40, excludeAux = false, mode = 'OR', userId = null } = {}) {
  const toks = tokens(q);
  const lim = Math.max(1, Math.min(200, Number(limit) || 40));
  if (!toks.length || !userId) return { q: String(q || ''), results: [], total: 0, tokens: [] };
  const expr = ftsExpr(toks, mode);
  let rows = [];
  const params = [expr, userId];
  let sql = `SELECT pages_fts.doc_id AS docId, pages_fts.page AS page,
                    snippet(pages_fts, 0, '⟦', '⟧', '…', 22) AS snippet,
                    bm25(pages_fts) AS score,
                    d.title AS docTitle, p.aux AS aux, p.section_id AS sectionId
             FROM pages_fts
             JOIN docs d ON d.id = pages_fts.doc_id
             JOIN pages p ON p.doc_id = pages_fts.doc_id AND p.n = pages_fts.page
             WHERE pages_fts MATCH ? AND d.user_id = ?`;
  if (docId) {
    sql += ' AND pages_fts.doc_id = ?';
    params.push(docId);
  }
  if (excludeAux) sql += ' AND p.aux = 0';
  sql += ' ORDER BY score LIMIT ?';
  params.push(lim);
  try {
    rows = db.prepare(sql).all(...params);
  } catch (e) {
    rows = [];
  }
  if (!rows.length) {
    rows = likeFallback(q, docId, lim, userId).map((r) => ({ ...r, score: 0, snippet: escapeSnippetText(r.snippet) }));
  }
  const results = rows.map((r) => ({
    docId: r.docId,
    docTitle: r.docTitle,
    page: r.page,
    aux: !!r.aux,
    sectionId: r.sectionId,
    snippet: r.snippet || '',
  }));
  return { q: String(q || ''), tokens: toks, results, total: results.length };
}

function escapeSnippetText(s) {
  return String(s || '');
}

function stripMarks(s) {
  return String(s || '').replace(/[⟦⟧]/g, '');
}

/** Pick a window of page text centred on the first query token match. */
function excerptWindow(text, toks, maxLen = 1500) {
  const clean = String(text || '');
  if (clean.length <= maxLen) return clean;
  const lower = clean.toLowerCase();
  let best = -1;
  for (const t of toks) {
    const idx = lower.indexOf(String(t).toLowerCase());
    if (idx >= 0 && (best < 0 || idx < best)) best = idx;
  }
  let start = best > 200 ? best - 260 : 0;
  let end = start + maxLen;
  if (end > clean.length) {
    end = clean.length;
    start = Math.max(0, end - maxLen);
  }
  if (start > 0) {
    const sp = clean.indexOf(' ', start);
    if (sp >= 0 && sp - start < 40) start = sp + 1;
  }
  if (end < clean.length) {
    const sp = clean.lastIndexOf(' ', end);
    if (sp > start + maxLen - 120) end = sp;
  }
  return (start > 0 ? '…' : '') + clean.slice(start, end).trim() + (end < clean.length ? '…' : '');
}

/**
 * Retrieve relevant passages for a question (RAG) from one user's documents only.
 * Returns [{docId, docTitle, page, snippet, text}]
 */
function retrieve(userId, docId, question, k = 6) {
  const toks = tokens(question);
  const limit = Math.max(1, Math.min(12, k));
  if (!toks.length || !userId) return [];
  const expr = ftsExpr(toks, 'OR');
  let hits = [];
  const params = [expr, userId];
  let sql = `SELECT pages_fts.doc_id AS docId, pages_fts.page AS page, bm25(pages_fts) AS score,
                    d.title AS docTitle, p.aux AS aux, p.text AS text
             FROM pages_fts
             JOIN docs d ON d.id = pages_fts.doc_id
             JOIN pages p ON p.doc_id = pages_fts.doc_id AND p.n = pages_fts.page
             WHERE pages_fts MATCH ? AND d.user_id = ?`;
  if (docId) {
    sql += ' AND pages_fts.doc_id = ?';
    params.push(docId);
  }
  sql += ' ORDER BY score LIMIT ?';
  params.push(limit * 5);
  try {
    hits = db.prepare(sql).all(...params);
  } catch {
    hits = [];
  }
  // Prefer content pages over TOC / index pages when enough results exist.
  const content = hits.filter((h) => !h.aux);
  const ordered = content.length >= Math.min(limit, 3) ? [...content, ...hits.filter((h) => h.aux)] : [...content, ...hits.filter((h) => h.aux)];
  let picked = ordered.slice(0, limit);
  if (!picked.length) {
    const fb = likeFallback(question, docId, limit, userId);
    picked = fb.map((r) => ({ docId: r.docId, page: r.page, docTitle: r.docTitle, aux: r.aux, text: r.snippet }));
  }
  return picked.map((h) => {
    const text = excerptWindow(h.text || '', toks, 1500);
    const snip = String(text || '').replace(/\s+/g, ' ').trim();
    return {
      docId: h.docId,
      docTitle: h.docTitle || '',
      page: h.page,
      snippet: snip.length > 220 ? snip.slice(0, 217) + '…' : snip,
      text,
    };
  });
}

module.exports = { tokens, ftsExpr, searchPages, retrieve, stripMarks, stripDiacritics };
