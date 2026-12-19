'use strict';
/**
 * Background extraction jobs.
 * Spawns the bundled Python extractor (ingest.py) for a document, reports progress
 * into the docs table, then builds the searchable structure with buildDoc().
 *
 * A document cache with a complete meta.json is reused without re-extracting
 * (important for very large scanned books such as the 401-page PMBOK guide).
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { db, ROOT, docDir, localIso } = require('./db');
const { buildDoc } = require('./build-doc');

const jobs = new Map(); // docId -> job info

function pyBin() {
  const win = path.join(ROOT, '.venv', 'Scripts', 'python.exe');
  const nix = path.join(ROOT, '.venv', 'bin', 'python');
  if (fs.existsSync(win)) return win;
  if (fs.existsSync(nix)) return nix;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function cacheComplete(docId) {
  const dir = docDir(docId);
  const metaFile = path.join(dir, 'meta.json');
  const pagesFile = path.join(dir, 'pages.jsonl');
  if (!fs.existsSync(metaFile) || !fs.existsSync(pagesFile)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    if (!meta || !(meta.pages > 0)) return null;
    if (meta.errors && meta.errors > 0) return null;
    // quick sanity: pages.jsonl should contain at least meta.pages valid records
    let count = 0;
    const buf = fs.readFileSync(pagesFile);
    let start = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 10) {
        const line = buf.slice(start, i).toString('utf8').trim();
        if (line) {
          try {
            const rec = JSON.parse(line);
            if (rec && rec.n != null) count++;
          } catch {}
        }
        start = i + 1;
      }
    }
    if (count < meta.pages) return null;
    return meta;
  } catch {
    return null;
  }
}

function setDoc(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sql = `UPDATE docs SET ${keys.map((k) => `${k}=?`).join(', ')}, updated_at=? WHERE id=?`;
  const vals = keys.map((k) => fields[k]);
  try {
    db.prepare(sql).run(...vals, localIso(), id);
  } catch (e) {
    console.error('[jobs] update doc failed:', e.message);
  }
}

function failJob(docId, message) {
  setDoc(docId, { status: 'error', error: String(message || 'Lỗi không xác định').slice(0, 1200) });
  jobs.delete(docId);
}

function finishBuild(docId) {
  setDoc(docId, { status: 'building', error: null });
  try {
    const job = jobs.get(docId);
    const res = buildDoc(docId);
    if (job) {
      job.built = res;
      job.state = 'done';
    }
    jobs.delete(docId);
    return res;
  } catch (e) {
    failJob(docId, 'Lỗi dựng cấu trúc tài liệu: ' + (e && e.message ? e.message : e));
    throw e;
  }
}

/**
 * Start (or resume) processing a document.
 * @param {string} docId
 * @param {{force?: boolean}} [opts] force=true ignores an existing cache (not used by default)
 */
function startJob(docId, opts = {}) {
  if (jobs.has(docId)) return { started: false, running: true };
  const doc = db.prepare('SELECT * FROM docs WHERE id=?').get(docId);
  if (!doc) throw new Error('Không tìm thấy tài liệu');

  // Reuse a complete cached extraction (skip OCR entirely).
  if (!opts.force) {
    const meta = cacheComplete(docId);
    if (meta) {
      jobs.set(docId, { docId, state: 'building', startedAt: Date.now(), skippedExtract: true });
      setDoc(docId, { status: 'building', error: null, pages_total: meta.pages, pages_done: meta.pages });
      setImmediate(() => {
        try {
          finishBuild(docId);
        } catch (e) {
          console.error('[jobs] build failed for', docId, e.message);
        }
      });
      return { started: true, skippedExtract: true };
    }
  }

  if (!doc.source_path || !fs.existsSync(doc.source_path)) {
    failJob(docId, 'Không tìm thấy file nguồn: ' + (doc.source_path || '(trống)'));
    return { started: false, error: 'missing source' };
  }

  const out = docDir(docId);
  fs.mkdirSync(path.join(out, 'imgs'), { recursive: true });
  if (opts.force) {
    for (const f of ['pages.jsonl', 'meta.json']) {
      try {
        fs.rmSync(path.join(out, f), { force: true });
      } catch {}
    }
  }

  const info = {
    docId,
    state: 'extracting',
    startedAt: Date.now(),
    child: null,
    stderr: '',
    errors: 0,
    lastError: '',
    ocrCount: 0,
    done: false,
  };
  jobs.set(docId, info);
  setDoc(docId, { status: 'extracting', error: null, pages_done: 0, ocr_pages: 0, pages_total: 0 });

  const args = ['ingest.py', '--file', doc.source_path, '--out', out, '--workers', '4'];
  let child;
  try {
    child = spawn(pyBin(), args, {
      cwd: ROOT,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      windowsHide: true,
    });
  } catch (e) {
    failJob(docId, 'Không chạy được Python: ' + e.message);
    return { started: false, error: e.message };
  }
  info.child = child;

  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      try {
        if (msg.type === 'start') {
          if (msg.total > 0) setDoc(docId, { pages_total: msg.total });
        } else if (msg.type === 'progress') {
          if (msg.ocr) info.ocrCount++;
          const fields = { pages_done: msg.done };
          if (msg.total > 0) fields.pages_total = msg.total;
          fields.ocr_pages = info.ocrCount;
          setDoc(docId, fields);
        } else if (msg.type === 'page_error') {
          info.errors++;
          info.lastError = `Trang ${msg.page}: ${msg.error}`;
        } else if (msg.type === 'error') {
          info.lastError = msg.error || 'Lỗi trích xuất';
        }
      } catch (e) {
        console.error('[jobs] message handler error:', e.message);
      }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    info.stderr = (info.stderr + chunk).slice(-5000);
  });
  child.on('error', (e) => {
    if (info.done) return;
    info.done = true;
    failJob(docId, 'Không chạy được trình trích xuất: ' + e.message);
  });
  child.on('close', (code) => {
    if (info.done) return;
    info.done = true;
    info.child = null;
    if (info.cancelled) {
      jobs.delete(docId);
      return;
    }
    if (code === 0) {
      const meta = cacheComplete(docId);
      if (!meta) {
        failJob(docId, 'Trích xuất kết thúc nhưng thiếu dữ liệu cache (meta.json). ' + (info.stderr || '').slice(-500));
        return;
      }
      setDoc(docId, { pages_total: meta.pages || 0, pages_done: meta.pages || 0, ocr_pages: meta.ocr_pages || 0 });
      info.state = 'building';
      try {
        finishBuild(docId);
      } catch (e) {
        console.error('[jobs] build failed for', docId, e.message);
      }
      return;
    }
    const detail =
      info.lastError ||
      (info.stderr || '').trim().split('\n').slice(-3).join(' ') ||
      `Trình trích xuất thoát với mã ${code}`;
    if (info.errors > 0) {
      failJob(docId, `Có ${info.errors} trang lỗi khi trích xuất. ${detail}`);
    } else {
      failJob(docId, detail);
    }
  });

  return { started: true };
}

function isRunning(docId) {
  return jobs.has(docId);
}

function getJob(docId) {
  const j = jobs.get(docId);
  if (!j) return null;
  return {
    running: true,
    state: j.state || 'extracting',
    startedAt: j.startedAt,
    errors: j.errors || 0,
    stderr: j.stderr ? j.stderr.slice(-800) : '',
    skippedExtract: !!j.skippedExtract,
  };
}

function cancelJob(docId) {
  const j = jobs.get(docId);
  if (!j) return false;
  j.cancelled = true;
  if (j.child) {
    try {
      j.child.kill();
    } catch {}
  }
  jobs.delete(docId);
  return true;
}

/** Resume documents that were pending/extracting when the server stopped. */
function resumePendingJobs() {
  let rows = [];
  try {
    rows = db.prepare("SELECT id, status, title FROM docs WHERE status IN ('pending','extracting','building')").all();
  } catch {
    rows = [];
  }
  for (const r of rows) {
    console.log(`[jobs] resuming "${r.title}" (${r.id}) from status=${r.status}`);
    try {
      startJob(r.id);
    } catch (e) {
      console.error('[jobs] resume failed:', e.message);
    }
  }
  return rows.length;
}

module.exports = { startJob, isRunning, getJob, cancelJob, resumePendingJobs, cacheComplete };
