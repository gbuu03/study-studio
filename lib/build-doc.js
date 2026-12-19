'use strict';
/**
 * Converts extracted page data (pages.jsonl) into the structured study database:
 * paragraphs, headings, section tree, per-page blocks, full-text index, concepts.
 */
const fs = require('fs');
const path = require('path');
const { db, docDir, localIso, tx } = require('./db');
const { extractConcepts, norm } = require('./extract');

const WATERMARK_RE = [
  /licensed\s*to\s*:/i,
  /pmi\s+member\s+benefit/i,
  /not\s+for\s+distribution,\s*sale/i,
  /^\s*reproduction\.?\s*$/i,
  /^\s*this copy is a pmi/i,
];
const CAPTION_RE = /^(Figure|Table|Exhibit|Box)\s+[A-Z]?\d+(?:[-–.]\d+)?[.:]?\s+\S/;
const NUMBERED_HEADING_RE = /^((?:\d{1,2}|[A-Z]{1,2}\d{1,2})(?:\.\d{1,2}){1,3})\s+(\S.{1,100})$/;
const CHAPTER_HEADING_RE = /^(\d{1,2})\s+([A-Z][A-Za-z0-9&,:'’()\/\-– ]{2,78})$/;
const APPENDIX_HEADING_RE = /^Appendix\s+([A-Z]?\d{1,2})\s*[:.\-–]?\s*(.{2,90})$/i;
const APPENDIX_HEADING2_RE = /^([X-Z]\d{1,2})\s+([A-Z][A-Za-z0-9&,:'’()\/\-– ]{2,78})$/;
const BULLET_ONLY_RE = /^(?:[e@©•●○▪◦·*°]|[-–—])$/;
const SINGLE_WORD_HEADING_RE = /^(Glossary|Index|Preface|Foreword|Notice|Introduction|References|Bibliography|Appendices|Appendix|Summary|Contents|Epilogue|Prologue)$/i;
const STOPWORD_LIST = new Set(
  'a an the of and for to in on with as at by from into or within all its their to is are be that this these those and or but if when then than so such each any some more most can may will shall should would could about between through during before after above below up down out off over under'.split(
    ' '
  )
);

function isWatermark(t) {
  return WATERMARK_RE.some((r) => r.test(t));
}

function median(arr) {
  if (!arr.length) return 0;
  const a = arr.slice().sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const a = arr.slice().sort((x, y) => x - y);
  const idx = Math.min(a.length - 1, Math.max(0, Math.floor((a.length - 1) * p)));
  return a[idx];
}

function freqKey(t) {
  return String(t || '')
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/[^a-z#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleCaseScore(title) {
  const words = String(title || '')
    .replace(/[“”"'()\[\]]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.%]+$/g, ''))
    .filter(Boolean);
  let total = 0;
  let cap = 0;
  for (const w of words) {
    const low = w.toLowerCase();
    if (STOPWORD_LIST.has(low)) continue;
    if (w === '&' || /^\d+$/.test(w)) continue;
    total++;
    if (/^[A-Z0-9]/.test(w)) cap++;
  }
  if (!total) return 0.5;
  return cap / total;
}

function joinWrapped(prev, next) {
  const p = prev || '';
  const n = next || '';
  if (/-$/.test(p) && !/--$/.test(p) && /^[a-z]/.test(n)) return p.slice(0, -1) + n;
  return (p + ' ' + n).replace(/\s+/g, ' ').trim();
}

function headingTitleOk(title, allowQuestion) {
  const t = (title || '').trim();
  if (t.length < 2 || t.length > 110) return false;
  if (!/^[A-Z0-9"“(]/.test(t)) return false;
  if (/[.,;:!]$/.test(t)) return false;
  if (!allowQuestion && /\?$/.test(t)) return false;
  if (/\s\d{1,3}$/.test(t)) return false;
  if (/\.{3,}/.test(t)) return false;
  if (/\b(continued|cont'd)\b/i.test(t)) return false;
  return true;
}

/** Merge text of every line fragment on the same visual row as lines[i]. */
function rowTextFor(lines, i) {
  const ln = lines[i];
  const y = ln.y || 0;
  const size = ln.size || 10;
  const refSize = Math.max(size, 8);
  const same = [];
  for (let j = 0; j < lines.length; j++) {
    const o = lines[j];
    if (Math.abs((o.y || 0) - y) > Math.max(4, 0.38 * size)) continue;
    if (o !== ln) {
      const os = o.size || 0;
      const ot = o.text || '';
      // ignore tiny stray fragments/artifacts that sit on the same row as the real heading
      if (os > 0 && os < 0.5 * refSize) continue;
      if (ot.length <= 3 && os < 0.65 * refSize) continue;
      if (!/[A-Za-z0-9]/.test(ot)) continue;
    }
    same.push(o);
  }
  same.sort((a, b) => (a.x || 0) - (b.x || 0));
  let text = '';
  let prev = null;
  let maxSize = size;
  const extras = new Set();
  for (const o of same) {
    const ot = o.text || '';
    if (!prev) {
      text = ot;
    } else {
      const gap = (o.x || 0) - ((prev.x || 0) + (prev.w || 0));
      if (gap < -2) {
        // overlapping OCR fragments ("Bibliogra" + "graphy"): trim the duplicate characters
        const cw = (prev.w || 0) / Math.max(1, (prev.text || '').length) || 5;
        const overlap = Math.round(-gap / cw);
        if (overlap > 0 && overlap < text.length) text = text.slice(0, text.length - overlap) + ot;
        else text += ot;
      } else if (gap <= 3) {
        text += ot;
      } else {
        text += ' ' + ot;
      }
    }
    prev = o;
    if (o !== ln) extras.add(o);
    maxSize = Math.max(maxSize, o.size || 0);
  }
  return { text: text.replace(/\s+/g, ' ').trim(), extras, maxSize };
}

function hasRightNeighbor(ctx, i) {
  const ln = ctx.lines[i];
  const y = ln.y || 0;
  const x = ln.x || 0;
  for (let j = 0; j < ctx.lines.length; j++) {
    if (j === i) continue;
    const o = ctx.lines[j];
    if (Math.abs((o.y || 0) - y) > Math.max(5, 0.45 * (ln.size || 10))) continue;
    if ((o.x || 0) > x + 55 && o.text.length >= 6) return true;
  }
  return false;
}

/** True when a normal-width paragraph line follows the candidate (rejects table cells). */
function hasBodyAfter(lines, i) {
  const ln = lines[i];
  const y = ln.y || 0;
  const x = ln.x || 0;
  let below = 0;
  for (let j = 0; j < lines.length; j++) {
    const o = lines[j];
    if ((o.y || 0) <= y + 2) continue;
    if ((o.x || 0) > x + 45) continue;
    below++;
    if ((o.y || 0) - y > 130) continue;
    if (CAPTION_RE.test(o.text || '')) continue;
    if ((o.w || 0) >= 230 && (o.text || '').length >= 48) return true;
  }
  // heading sits at the very bottom of the page (no left-margin line below)
  return below === 0;
}

/** Detect a heading at lines[i]. Returns {level, number, title, skipLines?} or null. */
function detectHeading(ctx, i) {
  const { lines, bodySize, bodyLeft } = ctx;
  const ln = lines[i];
  const t = ln.text;
  if (!t || CAPTION_RE.test(t)) return null;
  if (t.length < 2 || t.length > 112) return null;
  const sr = (ln.size || bodySize) / bodySize;
  const x = ln.x || 0;
  const y = ln.y || 0;
  const H = ctx.H || 842;
  if (sr < 0.93) return null;

  // Numbered headings ("2.2.1 Enterprise Environmental Factors", "3.2 Why Tailor?", "X1.2 ...")
  if (!hasRightNeighbor(ctx, i)) {
    let m = NUMBERED_HEADING_RE.exec(t);
    if (m) {
      const num = m[1];
      const title = m[2].trim();
      if (headingTitleOk(title, true) && (ctx.virtual || x <= bodyLeft + 42 || x === 0)) {
        const ts = titleCaseScore(title);
        if ((ts >= 0.62 || sr >= 1.1) && (sr >= 1.18 || hasBodyAfter(lines, i, bodyLeft))) {
          const depth = num.split('.').length; // "1.1" -> 2, "2.2.1" -> 3
          return { level: Math.min(5, depth), number: num, title };
        }
      }
    }
    // Chapter-style numbered heading: "3 Project Management Principles"
    m = CHAPTER_HEADING_RE.exec(t);
    if (m && sr >= 1.12) {
      const title = m[2].trim();
      if (
        headingTitleOk(title, true) &&
        titleCaseScore(title) >= 0.7 &&
        (ctx.virtual || x <= bodyLeft + 34) &&
        (sr >= 1.18 || hasBodyAfter(lines, i, bodyLeft))
      ) {
        return { level: 1, number: m[1], title };
      }
    }
    // Appendices written on one line: "Appendix X1: Contributors and Reviewers"
    m = APPENDIX_HEADING_RE.exec(t);
    if (m && sr >= 0.96) {
      const title = m[2].trim();
      if (headingTitleOk(title, false) && titleCaseScore(title) >= 0.5) return { level: 1, number: 'Appendix ' + m[1], title };
    }
    m = APPENDIX_HEADING2_RE.exec(t);
    if (m && sr >= 1.0 && (ctx.virtual || x <= bodyLeft + 44)) {
      const title = m[2].trim();
      if (headingTitleOk(title, false) && titleCaseScore(title) >= 0.62) return { level: 1, number: m[1], title };
    }
  }

  // Front/back-matter headings in the top band: Notice, Table of Contents, Bibliography, Index...
  if (y >= 0.2 * H && y <= 0.32 * H && x >= 45 && x <= 110 && sr >= 1.55) {
    const rt = rowTextFor(lines, i);
    const title = rt.text;
    const tsr = rt.maxSize / bodySize;
    if (headingTitleOk(title, false) && titleCaseScore(title) >= 0.55 && !/^(figure|table|exhibit|box|source|note)\b/i.test(title)) {
      const words = title.split(/\s+/);
      if ((words.length >= 2 && words.length <= 9) || (words.length === 1 && SINGLE_WORD_HEADING_RE.test(title) && tsr >= 1.7)) {
        return { level: 1, number: '', title, skipLines: rt.extras };
      }
    }
  }
  return null;
}

function goodOpenerTitle(title) {
  const t = (title || '').trim();
  if (t.length < 3 || t.length > 78) return false;
  if (!/^[A-Z][A-Za-z0-9]/.test(t)) return false;
  if (/[.,;:!?]$/.test(t)) return false;
  if (!/[A-Za-z]{3}/.test(t)) return false;
  if (/\b(figure|table|exhibit)\b/i.test(t)) return false;
  if (titleCaseScore(t) < 0.62) return false;
  const words = t.split(/\s+/);
  if (words.length === 1 && !/^[A-Z][a-z]{3,}$/.test(t)) return false;
  return true;
}

/**
 * Detect chapter opener on a page:
 *  - "Section N" label + big title (The Standard sections)
 *  - Standalone oversized title lines near the optical centre (Guide chapters)
 *  - Garbled opener fallback: derive title from "... in this section appear in alphabetical order" sentence
 */
function detectOpener(lines, bodySize, H) {
  let secNo = null;
  for (const ln of lines) {
    const m = /^Section\s+(\d{1,2})$/i.exec(ln.text);
    if (m) {
      secNo = m[1];
      break;
    }
  }
  if (secNo != null) {
    let best = -1;
    let bestSize = 0;
    lines.forEach((ln, idx) => {
      const sr = (ln.size || bodySize) / bodySize;
      if (sr < 1.65) return;
      if ((ln.y || 0) < 0.25 * H || (ln.y || 0) > 0.62 * H) return;
      if (CAPTION_RE.test(ln.text)) return;
      if (!goodOpenerTitle(ln.text) && !(sr >= 1.7 && headingTitleOk(ln.text, true) && titleCaseScore(ln.text) >= 0.5)) return;
      if ((ln.size || 0) > bestSize) {
        bestSize = ln.size || 0;
        best = idx;
      }
    });
    if (best >= 0) {
      const ln = lines[best];
      const bottom = (ln.y || 0) + Math.max(ln.h || 0, (ln.size || 10) * 1.05);
      return { num: secNo, title: ln.text, skipBeforeY: bottom + 1 };
    }
  }

  const bigs = [];
  lines.forEach((ln, idx) => {
    const sr = (ln.size || bodySize) / bodySize;
    if (sr < 2.25) return;
    if ((ln.x || 0) > 46) return;
    if ((ln.y || 0) < 0.34 * H || (ln.y || 0) > 0.58 * H) return;
    if (ln.text.length < 3 || ln.text.length > 78) return;
    if (CAPTION_RE.test(ln.text)) return;
    if (!/[A-Za-z]{2}/.test(ln.text)) return;
    bigs.push(idx);
  });
  bigs.sort((a, b) => (lines[a].y || 0) - (lines[b].y || 0));

  for (const startIdx of bigs) {
    const parts = [lines[startIdx]];
    let valid = goodOpenerTitle(lines[startIdx].text);
    let last = lines[startIdx];
    if (valid) {
      for (let step = 0; step < 2; step++) {
        let bestNext = null;
        for (let j = 0; j < lines.length; j++) {
          const o = lines[j];
          if (parts.includes(o)) continue;
          const nsr = (o.size || bodySize) / bodySize;
          if (nsr < 1.75) continue;
          const gap = (o.y || 0) - ((last.y || 0) + Math.max(last.h || 0, (last.size || 10) * 0.95));
          if (gap < -4 || gap > 1.7 * bodySize) continue;
          if (CAPTION_RE.test(o.text) || o.text.length > 70 || o.text.length < 2) continue;
          if (!/^[A-Z][A-Za-z0-9&,:'’()\/\-– ]+$/.test(o.text)) continue;
          const c1 = (o.x || 0) + (o.w || 0) / 2;
          const c2 = (lines[startIdx].x || 0) + (lines[startIdx].w || 0) / 2;
          if (Math.abs(c1 - c2) > 110) continue;
          if (!bestNext || (o.y || 0) < (bestNext.y || 0)) bestNext = o;
        }
        if (!bestNext) break;
        const cand = (parts.map((p) => p.text).join(' ') + ' ' + bestNext.text).trim();
        if (!goodOpenerTitle(cand)) break;
        parts.push(bestNext);
        last = bestNext;
      }
    }
    let title = parts.map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim();
    const first = lines[startIdx];
    if (!goodOpenerTitle(title)) {
      // fallback: look for "All of the <x> in this section appear in alphabetical order"
      const joined = lines.map((l) => l.text).join(' ');
      const m = /All of the (.{3,60}?) in this section appear in alphabetical order/i.exec(joined);
      if (!m) continue;
      title = m[1]
        .trim()
        .split(/\s+/)
        .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
        .join(' ');
      // skip everything above the first real body line below the opener
      const firstBody = lines.find((l) => (l.y || 0) > (first.y || 0) && l.text.length >= 40 && (l.size || bodySize) <= bodySize * 1.25);
      if (!firstBody) continue;
      return { num: '', title, skipBeforeY: (firstBody.y || 0) - 4 };
    }
    const bottom = (last.y || 0) + Math.max(last.h || 0, (last.size || 10) * 1.0);
    return { num: '', title, skipBeforeY: bottom + 1 };
  }
  return null;
}

/** Detect "Appendix XN" + big title rows (Contributors and Reviewers, etc.). */
function detectAppendixOpener(lines, bodySize) {
  let idx = -1;
  let code = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if ((ln.size || 0) < bodySize * 1.72) continue;
    const m = /^Appendix\s+([A-Z]?\d{1,2})$/i.exec(ln.text.trim());
    if (m) {
      idx = i;
      code = m[1].toUpperCase();
      break;
    }
  }
  if (idx < 0) return null;
  const base = lines[idx];
  const baseH = Math.max(base.h || 0, base.size || 10);
  const startY = (base.y || 0) + baseH * 0.45;
  const rows = [];
  let lastBottom = (base.y || 0) + baseH;
  for (let j = idx + 1; j < lines.length; j++) {
    const ln = lines[j];
    if ((ln.y || 0) < startY) continue;
    if ((ln.y || 0) > (base.y || 0) + 90) break;
    if ((ln.size || 0) < bodySize * 1.55) continue;
    if (CAPTION_RE.test(ln.text)) continue;
    if (ln.text.length > 70) continue;
    let row = rows.find((r) => Math.abs(r.y - (ln.y || 0)) <= 6);
    if (!row) {
      row = { y: ln.y || 0, items: [] };
      rows.push(row);
    }
    row.items.push(ln);
    lastBottom = Math.max(lastBottom, (ln.y || 0) + Math.max(ln.h || 0, (ln.size || 10) * 0.95));
  }
  rows.sort((a, b) => a.y - b.y);
  const parts = [];
  for (const r of rows.slice(0, 3)) {
    r.items.sort((a, b) => a.x - b.x);
    const txt = r.items.map((o) => o.text).join(' ').replace(/\s+/g, ' ').trim();
    if (txt) parts.push(txt);
  }
  const title = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (title.length < 2) return null;
  if (!headingTitleOk(title, false)) return null;
  if (titleCaseScore(title) < 0.45) return null;
  return { num: 'Appendix ' + code, title, skipBeforeY: lastBottom + 1 };
}

function tocFeatures(pg) {
  const raw = ((pg.lines || []).map((l) => ({ ...l, text: (l.text || '').trim() })) || []).filter((l) => l.text && !isWatermark(l.text));
  const H = pg.h || 842;
  const bodyLines = raw.filter((l) => l.y > 0.07 * H && l.y < 0.87 * H);
  const texts = bodyLines.map((l) => l.text);
  const len = texts.length;
  const endNum = texts.filter((t) => /\s\d{1,3}\s*$/.test(t) || /\s\d{1,3}[.,]\s*$/.test(t)).length;
  const dots = texts.filter((t) => /(?:\.\s?){5,}/.test(t) || /\s\.{2,}\s/.test(t)).length;
  const lens = texts.map((t) => t.length);
  const medLen = median(lens);
  const maxSize = raw.reduce((m, l) => Math.max(m, l.size || 0), 0);
  const bodyCand = raw.filter((l) => l.text.length >= 24 && l.y > 0.06 * H && l.y < 0.85 * H).map((l) => l.size).filter((s) => s > 0);
  const bodySize = bodyCand.length >= 4 ? median(bodyCand) : median(raw.map((l) => l.size).filter((s) => s > 0)) || 10;
  const headTxt = raw
    .filter((l) => (l.size || 0) >= bodySize * 1.3)
    .map((l) => l.text)
    .join(' ');
  const indexHead = raw.some((l) => /^Index$/i.test(l.text) && (l.size || 0) >= bodySize * 1.5 && (l.y || 0) < 0.5 * H);
  const longCount = texts.filter((t) => t.length >= 25).length;
  return { len, endNum, dots, medLen, longCount, maxSize, bodySize, headTxt, indexHead };
}

/** Pre-compute aux pages (TOC / list of figures / index / blank & art pages) with region growing. */
function computePresetAux(pages) {
  const aux = new Set();
  const grown = new Set(); // TOC / index region seeds — only these grow to neighbouring pages
  const feats = pages.map((pg) => tocFeatures(pg));
  let minTocSeed = Infinity;
  pages.forEach((pg, i) => {
    const f = feats[i];
    // Index title pages
    if (f.indexHead) {
      aux.add(pg.n);
      grown.add(pg.n);
      return;
    }
    // Blank pages (no text at all) never carry content, but do not seed growth into content pages
    if (f.len === 0) {
      aux.add(pg.n);
      return;
    }
    if (/\b(table of contents|list of figures|list of tables|list of figures and tables)\b/i.test(f.headTxt)) {
      aux.add(pg.n);
      grown.add(pg.n);
      if (pg.n < minTocSeed) minTocSeed = pg.n;
      return;
    }
    // dot-leader TOC pages
    if (f.len >= 10 && f.dots >= 5 && f.endNum >= 3) {
      aux.add(pg.n);
      grown.add(pg.n);
      if (pg.n < minTocSeed) minTocSeed = pg.n;
    }
  });
  // Everything before the first TOC page is front matter (cover, title, copyright, notice...)
  if (minTocSeed < Infinity) {
    for (const pg of pages) if (pg.n < minTocSeed) aux.add(pg.n);
  }
  if (pages.length) aux.add(pages[0].n);
  // grow TOC/index regions to neighbouring TOC-like / index-like / near-empty / art pages
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 40) {
    changed = false;
    pages.forEach((pg, i) => {
      if (aux.has(pg.n)) {
        // A blank page touching a TOC/index region joins that region so growth can continue across it.
        const neighborSeedHere = (i > 0 && grown.has(pages[i - 1].n)) || (i + 1 < pages.length && grown.has(pages[i + 1].n));
        if (neighborSeedHere && !grown.has(pg.n)) {
          grown.add(pg.n);
          changed = true;
        }
        return;
      }
      const f = feats[i];
      const neighborSeed = (i > 0 && grown.has(pages[i - 1].n)) || (i + 1 < pages.length && grown.has(pages[i + 1].n));
      if (!neighborSeed) return;
      const indexLike = f.len >= 12 && f.endNum >= Math.max(8, f.len * 0.32) && f.medLen < 55;
      const tocLike = f.len >= 8 && (f.dots >= 3 || f.endNum >= 3 || f.medLen < 45) && f.medLen < 100;
      const nearlyEmpty = f.len <= 5;
      const artLike = f.len >= 10 && f.medLen < 20 && f.longCount <= 3;
      if (indexLike || tocLike || nearlyEmpty || artLike) {
        aux.add(pg.n);
        grown.add(pg.n);
        changed = true;
      }
    });
  }
  return aux;
}

/** Build blocks for one PDF page. */
function pageToBlocks(pg, running, presetAuxSet) {
  const H = pg.h || 842;
  const rawAll = (pg.lines || [])
    .map((l) => ({ ...l, text: (l.text || '').trim(), y: l.y || 0, x: l.x || 0, w: l.w || 0, h: l.h || 0, size: l.size || 0 }))
    .filter((l) => l.text);
  const noWm = rawAll.filter((l) => !isWatermark(l.text));

  const bodyCand = noWm
    .filter((l) => l.text.length >= 24 && l.y > 0.06 * H && l.y < 0.85 * H && l.size > 0)
    .map((l) => l.size);
  let bodySize = bodyCand.length >= 4 ? median(bodyCand) : median(noWm.map((l) => l.size).filter((s) => s > 0)) || 10;

  let label = null;
  const lines = [];
  for (const ln of noWm) {
    const t = ln.text;
    const y0 = ln.y;
    const y1 = y0 + Math.max(ln.h, 4);
    const bottom = y0 > 0.872 * H;
    const top = y1 < 0.07 * H;
    if (bottom || top) {
      let m = /^(?:page\s+)?([0-9]{1,4}|[ivxlcdm]{1,6})[.,]?$/i.exec(t);
      if (m) {
        if (bottom && !label) label = m[1];
        continue;
      }
      m = /^([0-9]{1,4})\s+([A-Z][A-Za-z].{6,})$/.exec(t);
      if (bottom && m) {
        if (!label) label = m[1];
        continue;
      }
      const k = freqKey(t);
      if (k.length >= 6 && running.has(k)) continue;
      if (bottom && t.length <= 5) continue;
      if (bottom && y0 > 0.892 * H && t.length < 110) continue;
      if (top && t.length < 110 && /^[0-9\s.\-–—|]+$/.test(t)) continue;
    }
    lines.push(ln);
  }

  const bodyX = lines
    .filter((l) => l.text.length >= 24 && (l.size || bodySize) <= bodySize * 1.08)
    .map((l) => l.x)
    .filter((x) => x >= 0);
  const bodyLeft = bodyX.length >= 3 ? percentile(bodyX, 10) : 0;
  const hasCaption = lines.some((l) => CAPTION_RE.test(l.text));
  const ctx = { lines, bodySize, bodyLeft, virtual: false, hasCaption, H };

  const aux = presetAuxSet ? presetAuxSet.has(pg.n) : false;

  // Chapter / appendix openers (big title in the middle or "Section N" + title)
  let opener = null; // {block:{k:'h',...}, skipBeforeY}
  if (!aux) {
    const app = detectAppendixOpener(lines, bodySize);
    if (app) {
      opener = { block: { k: 'h', lv: 1, num: app.num, t: app.title }, skipBeforeY: app.skipBeforeY };
    } else {
      const op = detectOpener(lines, bodySize, H);
      if (op) {
        opener = { block: { k: 'h', lv: 1, num: op.num, t: op.title }, skipBeforeY: op.skipBeforeY };
      }
    }
  }

  const blocks = [];
  if (opener) blocks.push({ ...opener.block, _h: true });
  const skipSet = new Set();
  let cur = null;
  let pendingBullet = false;
  const gapThresh = Math.max(4.2, 0.72 * bodySize);

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const t = ln.text;
    const h = Math.max(ln.h, 4);
    if (opener && ln.y < opener.skipBeforeY) continue;
    if (skipSet.has(ln)) continue;

    if (BULLET_ONLY_RE.test(t) && (ln.w || 0) < 32) {
      pendingBullet = true;
      continue;
    }
    if (!aux) {
      const hd = detectHeading(ctx, i);
      if (hd) {
        cur = null;
        blocks.push({ k: 'h', lv: hd.level, num: hd.number, t: hd.title, _h: true });
        if (hd.skipLines) for (const o of hd.skipLines) skipSet.add(o);
        pendingBullet = false;
        continue;
      }
    }
    // drop garbage lines
    if (/^[\W_]+$/.test(t) || (t.length <= 2 && !/[A-Za-z0-9]{2}/.test(t))) {
      continue;
    }

    let kind = 'p';
    let text = t;
    let forcedNew = false;
    const bulletPrefixed = /^[•●▪◦]\s*/.test(text);
    if (bulletPrefixed) {
      kind = 'li';
      text = text.replace(/^[•●▪◦]\s*/, '');
      pendingBullet = false;
      forcedNew = true;
    } else if (pendingBullet) {
      kind = 'li';
      pendingBullet = false;
      forcedNew = true;
    } else if (CAPTION_RE.test(text)) {
      kind = 'cap';
    }

    let cont = false;
    if (!forcedNew && cur && cur.kind === kind) {
      const gap = ln.y - cur.yEnd;
      if (kind === 'li') {
        cont = gap <= gapThresh * 1.15 && ln.x >= cur.x - 8;
      } else if (kind === 'cap') {
        cont = gap <= gapThresh * 1.2;
      } else {
        cont = gap <= gapThresh && Math.abs(ln.x - cur.blockX) <= 26;
      }
    }
    if (cont) {
      cur.text = joinWrapped(cur.text, text);
      cur.yEnd = Math.max(cur.yEnd, ln.y + h);
    } else {
      cur = { kind, text, x: ln.x, blockX: ln.x, yEnd: ln.y + h };
      blocks.push(cur);
    }
  }

  const out = [];
  for (const b of blocks) {
    if (b._h) {
      out.push({ k: 'h', lv: b.lv, num: b.num || '', t: b.t });
      continue;
    }
    let text = (b.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (b.kind === 'p' && !/[A-Za-z0-9]{2}/.test(text)) continue;
    if (text.length < 2 && b.kind !== 'li') continue;
    out.push({ k: b.kind, t: text });
  }
  return { blocks: out, label, aux, ocr: !!pg.ocr, bodySize };
}

// ---------------------------------------------------------------------------
// Optional clean-text overlay (from a page-aligned Markdown extraction)
// ---------------------------------------------------------------------------
function loadCleanPages(dir) {
  const f = path.join(dir, 'clean_pages.jsonl');
  if (!fs.existsSync(f)) return null;
  const map = new Map();
  try {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        if (o && Number(o.n) > 0 && Array.isArray(o.blocks)) map.set(Number(o.n), o);
      } catch {}
    }
  } catch {
    return null;
  }
  return map.size ? map : null;
}

function cleanLeadNum(t) {
  const m = /^(?:Appendix\s+)?([A-Z]?\d+(?:\.\d+)*)[.:]?\s+\S/i.exec(String(t || '').trim());
  return m ? m[1].toLowerCase() : '';
}

function normTitleWords(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanHeadMatches(cleanBlock, ocrHead) {
  const ct = String(cleanBlock.t || '').trim();
  const cNum = cleanLeadNum(ct);
  const oNum = String(ocrHead.num || '')
    .replace(/^Appendix\s+/i, '')
    .trim()
    .toLowerCase();
  if (cNum && oNum) return cNum === oNum;
  if (cNum && !oNum) return false;
  const a = normTitleWords(ct);
  const b = normTitleWords(ocrHead.t);
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 8 && (a.includes(b) || b.includes(a))) return true;
  const aw = a.split(' ').filter((w) => w.length > 2);
  const bw = b.split(' ').filter((w) => w.length > 2);
  if (!aw.length || !bw.length) return false;
  const setA = new Set(aw);
  const hit = bw.filter((w) => setA.has(w)).length;
  const denom = Math.max(1, Math.min(setA.size, bw.length));
  return hit / denom >= 0.65;
}

/**
 * Replace display/search/concept blocks with clean Markdown-derived blocks while
 * keeping the OCR-derived outline, section ids and page images.
 */
function applyCleanPages(pageBlocks, cleanMap) {
  const stats = { pages: 0, pagesMissing: 0, unmatchedHeads: 0, totalHeads: 0, unmatchedList: [] };
  if (!cleanMap) return stats;
  for (const pg of pageBlocks) {
    const cl = cleanMap.get(pg.n);
    if (!cl) {
      stats.pagesMissing++;
      continue;
    }
    const blocks = [];
    for (const raw of cl.blocks || []) {
      if (!raw || typeof raw.t !== 'string') continue;
      const k = ['h', 'p', 'li', 'cap', 'table'].includes(raw.k) ? raw.k : 'p';
      let t = raw.t;
      if (k === 'table') t = t.replace(/\r/g, '').trim();
      else t = t.replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (k === 'h') {
        const lv = Math.max(1, Math.min(4, Number(raw.lv) || 1));
        blocks.push({ k, lv, t });
      } else {
        blocks.push({ k, t });
      }
    }
    if (cl.label) pg.label = String(cl.label);

    if (pg.aux) {
      for (const b of blocks) b.s = null;
      pg.blocks = blocks;
      stats.pages++;
      continue;
    }

    // Collect OCR heading transitions on this page, in order.
    const heads = [];
    for (const b of pg.blocks) {
      if (b.k === 'h' && b.s != null) {
        if (!heads.length || heads[heads.length - 1].s !== b.s) {
          heads.push({ s: b.s, num: b.num || '', t: b.t || '', lv: b.lv || 1 });
        }
      }
    }
    let curS = pg.sectionSIdx != null ? pg.sectionSIdx : pg.blocks.find((b) => b.s != null)?.s;
    if (curS == null) curS = pg.blocks.length ? pg.blocks[0].s : null;
    let hi = 0;
    for (const b of blocks) {
      if (b.k === 'h' && hi < heads.length) {
        const stop = Math.min(heads.length, hi + 4);
        let found = -1;
        for (let j = hi; j < stop; j++) {
          if (cleanHeadMatches(b, heads[j])) {
            found = j;
            break;
          }
        }
        if (found >= 0) {
          curS = heads[found].s;
          hi = found + 1;
        }
      }
      b.s = curS;
    }
    if (heads.length) {
      stats.totalHeads += heads.length;
      const unmatched = heads.slice(hi);
      if (unmatched.length) {
        stats.unmatchedHeads += unmatched.length;
        if (stats.unmatchedList.length < 40) {
          for (const h of unmatched) stats.unmatchedList.push(`p${pg.n} ${h.num} ${String(h.t).slice(0, 50)}`);
        }
      }
    }
    pg.blocks = blocks;
    stats.pages++;
  }
  return stats;
}

/**
 * Post-process heading events: attach orphan numbered groups to preceding unnumbered
 * top-level headings, or synthesize "Chương N" chapters.
 * Returns {events: [...], map: Map(originalEvent -> normalizedEvent)}.
 */
function normalizeEvents(events) {
  const out = [];
  const map = new Map();
  const origOf = new Map();
  let currentRoot = null;
  let lastL1Pos = -1; // position in out of the most recent level-1 event
  const assignedUnnumbered = new Set();
  const l1TitleByRoot = new Map();

  const pushMapped = (orig, e) => {
    if (orig) {
      map.set(orig, e);
      origOf.set(e, orig);
    }
    out.push(e);
    return e;
  };
  const replacePos = (pos, e) => {
    const old = out[pos];
    const orig = origOf.get(old);
    out[pos] = e;
    if (orig) map.set(orig, e);
    origOf.set(e, orig);
    return e;
  };

  for (const ev of events) {
    const level = Math.max(1, Math.min(5, ev.level || 1));
    const number = ev.number || '';
    const title = ev.title || '';
    if (level === 1) {
      pushMapped(ev, { page: ev.page, level, number, title });
      lastL1Pos = out.length - 1;
      if (/^\d+$/.test(number)) {
        currentRoot = number;
        l1TitleByRoot.set(number, title);
      } else if (/^Appendix\s+([A-Z]\d+)$/i.test(number)) {
        currentRoot = RegExp.$1.toUpperCase();
      } else if (/^[A-Z]\d+$/.test(number)) {
        currentRoot = number;
      } else {
        // an unnumbered L1 starts a new root context; numbered subheads that follow may attach to it
        currentRoot = null;
      }
      continue;
    }
    const m = /^([A-Z]?\d+)(?:\.|$)/.exec(number);
    if (m) {
      const root = m[1];
      if (root !== currentRoot) {
        const lastL1 = lastL1Pos >= 0 ? out[lastL1Pos] : null;
        if (/^[A-Z]\d+$/.test(root)) {
          const appNo = 'Appendix ' + root;
          if (!lastL1 || lastL1.level !== 1 || (lastL1.number || '') !== appNo) {
            pushMapped(null, { page: ev.page, level: 1, number: appNo, title: 'Phụ lục ' + root, synthetic: true });
            lastL1Pos = out.length - 1;
            l1TitleByRoot.set(appNo, 'Phụ lục ' + root);
          }
          currentRoot = root;
        } else {
          // Attach orphan numbered group to the immediately preceding unnumbered L1 heading, if any.
          if (lastL1 && lastL1.level === 1 && !lastL1.number && !lastL1.synthetic && !assignedUnnumbered.has(lastL1Pos)) {
            const adopted = replacePos(lastL1Pos, { ...lastL1, number: root });
            assignedUnnumbered.add(lastL1Pos);
            l1TitleByRoot.set(root, adopted.title);
          } else {
            const newTitle = l1TitleByRoot.get(root) || (root === '1' ? 'Introduction' : `Chương ${root}`);
            pushMapped(null, { page: ev.page, level: 1, number: root, title: newTitle, synthetic: true });
            lastL1Pos = out.length - 1;
            l1TitleByRoot.set(root, newTitle);
          }
          currentRoot = root;
        }
      }
    }
    pushMapped(ev, { page: ev.page, level, number, title });
  }
  return { events: out, map };
}

/** Build section tree + assign blocks for event-driven structures. */
function structureFromEvents(pageBlocks, eventsAll) {
  const { events, map: normMap } = normalizeEvents(eventsAll);

  const secs = [];
  if (!events.length) {
    const chunk = 8;
    const total = pageBlocks.length;
    for (let start = 1; start <= total; start += chunk) {
      const end = Math.min(total, start + chunk - 1);
      const sIdx = secs.length;
      secs.push({
        sIdx,
        parentSIdx: null,
        level: 1,
        number: '',
        title: `Phần ${sIdx + 1} (tr. ${start}–${end})`,
        page_start: start,
        page_end: end,
        order_idx: sIdx,
        is_aux: 0,
      });
      for (const pg of pageBlocks) {
        if (pg.n >= start && pg.n <= end) {
          pg.sectionSIdx = sIdx;
          for (const b of pg.blocks) b.s = sIdx;
        }
      }
    }
    return secs;
  }

  // Deduplicate consecutive identical headings
  const evs = [];
  const dupTarget = new Map();
  for (const ev of events) {
    const prev = evs[evs.length - 1];
    if (prev && !ev.synthetic && norm(prev.title) === norm(ev.title) && Math.abs(prev.page - ev.page) <= 1) {
      dupTarget.set(ev, prev);
      continue;
    }
    evs.push(ev);
  }

  const firstPage = Math.min(...evs.map((e) => e.page));
  const needIntro = firstPage > 1;
  if (needIntro) {
    secs.push({
      sIdx: 0,
      parentSIdx: null,
      level: 1,
      number: '',
      title: 'Phần mở đầu',
      page_start: 1,
      page_end: Math.max(1, firstPage - 1),
      order_idx: 0,
      is_aux: 1,
    });
  }
  const offset = secs.length;
  evs.forEach((ev, k) => {
    ev.sIdx = offset + k;
  });
  const stack = [];
  for (const ev of evs) {
    const s = {
      sIdx: ev.sIdx,
      parentSIdx: null,
      level: Math.max(1, Math.min(5, ev.level || 1)),
      number: ev.number || '',
      title: ev.title,
      page_start: ev.page,
      page_end: ev.page,
      order_idx: secs.length,
      is_aux: 0,
      synthetic: !!ev.synthetic,
    };
    while (stack.length && secs[stack[stack.length - 1]].level >= s.level) stack.pop();
    if (stack.length) s.parentSIdx = stack[stack.length - 1];
    stack.push(s.sIdx);
    secs.push(s);
  }

  // Assign blocks to sections
  let currentS = needIntro ? 0 : null;
  for (const pg of pageBlocks) {
    if (pg.aux) {
      for (const b of pg.blocks) {
        delete b._ev;
        b.s = null;
      }
      pg.sectionSIdx = null;
      continue;
    }
    // A new level-1 section starting on this page owns all leading blocks on the page
    // (e.g. Guide chapter 1 has no heading block of its own, only synthetic root + 1.1).
    const firstH = pg.blocks.find((b) => b._ev);
    if (firstH) {
      const nEv0 = normMap.get(firstH._ev) || firstH._ev;
      const tgt0 = dupTarget.get(nEv0) || nEv0;
      if (tgt0 && tgt0.sIdx != null) {
        let top = secs[tgt0.sIdx];
        while (top && top.parentSIdx != null) top = secs[top.parentSIdx];
        if (top && top.level === 1 && top.page_start === pg.n && (top.synthetic || top.sIdx === tgt0.sIdx)) {
          currentS = top.sIdx;
        }
      }
    }
    for (const b of pg.blocks) {
      if (b._ev) {
        const normEv = normMap.get(b._ev) || b._ev;
        const target = dupTarget.get(normEv) || normEv;
        if (target && target.sIdx != null) currentS = target.sIdx;
        delete b._ev;
      }
      b.s = currentS;
      if (b.s != null) {
        const s = secs[b.s];
        if (s) {
          s.page_start = Math.min(s.page_start, pg.n);
          s.page_end = Math.max(s.page_end, pg.n);
        }
      }
    }
    const firstWithS = pg.blocks.find((b) => b.s != null);
    pg.sectionSIdx = firstWithS ? firstWithS.s : currentS;
  }
  for (const pg of pageBlocks) {
    if (!pg.aux && pg.sectionSIdx == null) pg.sectionSIdx = secs[0].sIdx;
  }
  // Expand parent ranges to include children
  for (let i = secs.length - 1; i >= 0; i--) {
    const s = secs[i];
    if (s.parentSIdx != null) {
      const p = secs[s.parentSIdx];
      if (p) {
        p.page_start = Math.min(p.page_start || s.page_start, s.page_start);
        p.page_end = Math.max(p.page_end, s.page_end);
      }
    }
  }
  return secs;
}

/** Build sections from PDF bookmarks. Returns null if not usable. */
function structureFromToc(pageBlocks, toc) {
  if (!Array.isArray(toc) || toc.length < 3) return null;
  const total = pageBlocks.length;
  const entries = toc
    .map(([lv, title, page]) => ({ lv: Math.max(1, Math.min(5, Number(lv) || 1)), title: String(title || '').trim(), page: Number(page) || 0 }))
    .filter((e) => e.title && e.page >= 1 && e.page <= total);
  if (entries.length < 3) return null;
  const firstPage = Math.min(...entries.map((e) => e.page));
  const secs = [];
  const needIntro = firstPage > 1;
  if (needIntro) {
    secs.push({ sIdx: 0, parentSIdx: null, level: 1, number: '', title: 'Phần mở đầu', page_start: 1, page_end: firstPage - 1, order_idx: 0, is_aux: 1 });
  }
  const stack = [];
  const mapped = entries.map((e) => {
    let number = '';
    let title = e.title;
    const m = /^(\d+(?:\.\d+)*|[A-Z]\d+(?:\.\d+)*|Appendix\s+[A-Z]?\d+)\s*[:.\-–]?\s+(.+)$/.exec(title);
    if (m) {
      number = m[1];
      title = m[2].trim();
    }
    const s = { sIdx: secs.length, parentSIdx: null, level: e.lv, number, title, page_start: e.page, page_end: e.page, order_idx: secs.length, is_aux: 0, page: e.page };
    while (stack.length && secs[stack[stack.length - 1]].level >= s.level) stack.pop();
    if (stack.length) s.parentSIdx = stack[stack.length - 1];
    secs.push(s);
    stack.push(s.sIdx);
    return s;
  });
  for (const pg of pageBlocks) {
    let target = null;
    for (let i = 0; i < mapped.length; i++) {
      if (mapped[i].page <= pg.n) target = mapped[i];
      else break;
    }
    if (!target) target = mapped[0];
    pg.sectionSIdx = target.sIdx;
    for (const b of pg.blocks) b.s = target.sIdx;
  }
  for (const s of mapped) {
    const pages = pageBlocks.filter((p) => p.sectionSIdx === s.sIdx || p.blocks.some((b) => b.s === s.sIdx));
    if (pages.length) {
      s.page_start = Math.min(...pages.map((p) => p.n));
      s.page_end = Math.max(...pages.map((p) => p.n));
    }
  }
  for (let i = secs.length - 1; i >= 0; i--) {
    const s = secs[i];
    if (s.parentSIdx != null) {
      const p = secs[s.parentSIdx];
      p.page_end = Math.max(p.page_end, s.page_end);
    }
  }
  return secs;
}

function buildDoc(docId) {
  const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(docId);
  if (!doc) throw new Error('Không tìm thấy tài liệu');
  const dir = docDir(docId);
  const pagesFile = path.join(dir, 'pages.jsonl');
  if (!fs.existsSync(pagesFile)) throw new Error('Không tìm thấy dữ liệu trang (pages.jsonl)');
  const metaFile = path.join(dir, 'meta.json');
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
  const pages = [];
  for (const line of fs.readFileSync(pagesFile, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      pages.push(JSON.parse(line));
    } catch {}
  }
  pages.sort((a, b) => a.n - b.n);
  if (!pages.length) throw new Error('Chưa có dữ liệu trang');

  const virtual = !!pages[0].virtual;
  const pageBlocks = [];
  let secs = [];

  if (virtual) {
    const events = [];
    for (const pg of pages) {
      const blocks = [];
      for (const ln of pg.lines || []) {
        const raw = String(ln.text || '').trim();
        const t = raw.replace(/\s+/g, ' ').trim();
        if (!t) continue;
        if (ln.heading) {
          const lv = Math.max(1, Math.min(4, Number(ln.heading) || 1));
          const ev = { page: pg.n, level: lv, number: '', title: t };
          blocks.push({ k: 'h', lv, num: '', t, _ev: ev });
          events.push(ev);
        } else if (/^[•●▪◦\-–—*]\s+/.test(raw)) {
          blocks.push({ k: 'li', t: raw.replace(/^[•●▪◦\-–—*]\s+/, '') });
        } else if (CAPTION_RE.test(t)) {
          blocks.push({ k: 'cap', t });
        } else {
          blocks.push({ k: 'p', t });
        }
      }
      pageBlocks.push({ n: pg.n, blocks, label: null, aux: false, ocr: false, img: null, pw: 0, ph: 0 });
    }
    // structureFromEvents mutates events array with _ev targets via dup map; fine
    secs = structureFromEvents(pageBlocks, events);
  } else {
    // pass 1: running headers / footers
    const freq = new Map();
    for (const pg of pages) {
      const H = pg.h || 842;
      for (const ln of pg.lines || []) {
        const t = (ln.text || '').trim();
        if (!t || isWatermark(t)) continue;
        const y = ln.y || 0;
        const h = Math.max(ln.h || 0, 4);
        if (!(y < 0.07 * H || y + h > 0.872 * H)) continue;
        const k = freqKey(t);
        if (k.length < 8) continue;
        if (!freq.has(k)) freq.set(k, new Set());
        freq.get(k).add(pg.n);
      }
    }
    const minCount = Math.max(4, Math.round(pages.length * 0.04));
    const running = new Set();
    for (const [k, set] of freq) if (set.size >= minCount) running.add(k);

    const presetAux = computePresetAux(pages);
    const afterEvents = [];
    for (const pg of pages) {
      const { blocks, label, aux, ocr } = pageToBlocks(pg, running, presetAux);
      const pb = { n: pg.n, blocks, label, aux, ocr, img: pg.img || null, pw: pg.pw || 0, ph: pg.ph || 0 };
      pageBlocks.push(pb);
      if (!aux) {
        blocks.forEach((b) => {
          if (b.k === 'h') {
            const ev = { page: pg.n, level: b.lv, number: b.num || '', title: b.t };
            b._ev = ev;
            afterEvents.push(ev);
          }
        });
      }
    }
    // Image-only back-matter titles (Glossary / References): synthesize when previous page is blank
    for (let i = 1; i < pageBlocks.length; i++) {
      const pb = pageBlocks[i];
      const prev = pageBlocks[i - 1];
      if (pb.aux || !prev || prev.blocks.length > 0) continue;
      if (pb.blocks.length < 2 || pb.blocks.some((b) => b.k === 'h')) continue;
      const firstTxt = pb.blocks.slice(0, 4).map((b) => b.t).join(' ');
      let title = null;
      if (/\bglossary\b/i.test(firstTxt.slice(0, 500))) title = 'Glossary';
      else if (/^\[\d+\]\s+.{5,}\(\d{4}\)/.test(pb.blocks[0].t)) title = 'References';
      if (title) {
        const hb = { k: 'h', lv: 1, num: '', t: title };
        pb.blocks.unshift(hb);
        const ev = { page: pb.n, level: 1, number: '', title };
        hb._ev = ev;
        afterEvents.push(ev);
      }
    }
    // rebuild event list in page order (including injected headings)
    afterEvents.length = 0;
    for (const pb of pageBlocks) {
      if (pb.aux) continue;
      for (const b of pb.blocks) {
        if (b.k === 'h') {
          const ev = { page: pb.n, level: b.lv, number: b.num || '', title: b.t };
          b._ev = ev;
          afterEvents.push(ev);
        }
      }
    }
    const tocSecs = Array.isArray(meta.toc) && meta.toc.length >= 3 ? structureFromToc(pageBlocks, meta.toc) : null;
    if (tocSecs) {
      secs = tocSecs;
      for (const pb of pageBlocks) for (const b of pb.blocks) delete b._ev;
    } else {
      secs = structureFromEvents(pageBlocks, afterEvents);
    }
  }

  // ---- overlay clean Markdown text (if available) ----
  const cleanMap = virtual ? null : loadCleanPages(dir);
  const cleanStats = cleanMap ? applyCleanPages(pageBlocks, cleanMap) : null;
  if (cleanStats && process.env.STUDY_DEBUG_CLEAN) {
    console.error('[clean overlay]', JSON.stringify({ ...cleanStats, unmatchedList: cleanStats.unmatchedList.slice(0, 20) }));
  }

  // ---- concepts ----
  const perSec = new Map();
  for (const pg of pageBlocks) {
    if (pg.aux) continue;
    for (const b of pg.blocks) {
      if (b.s == null) continue;
      const sec = secs[b.s];
      if (!sec || sec.is_aux) continue;
      if (b.k === 'h' || b.k === 'cap' || b.k === 'table') continue;
      if (!perSec.has(b.s)) perSec.set(b.s, []);
      perSec.get(b.s).push({ k: b.k, t: b.t, p: pg.n });
    }
  }
  const conceptRows = [];
  for (const [sIdx, blocks] of perSec) {
    if (conceptRows.length >= 1500) break;
    let cs = [];
    try {
      cs = extractConcepts(blocks);
    } catch (e) {
      cs = [];
    }
    for (const c of cs) {
      if (conceptRows.length >= 1500) break;
      conceptRows.push({ sIdx, ...c });
    }
  }

  const ocrCount = pageBlocks.filter((p) => p.ocr).length;

  tx(() => {
    db.prepare('DELETE FROM pages WHERE doc_id = ?').run(docId);
    db.prepare('DELETE FROM sections WHERE doc_id = ?').run(docId);
    db.prepare('DELETE FROM concepts WHERE doc_id = ?').run(docId);
    db.prepare('DELETE FROM pages_fts WHERE doc_id = ?').run(docId);

    const insSec = db.prepare(
      'INSERT INTO sections(doc_id, parent_id, level, number, title, page_start, page_end, order_idx, is_aux) VALUES(?,?,?,?,?,?,?,?,?)'
    );
    const secIds = [];
    for (const s of secs) {
      const info = insSec.run(
        docId,
        s.parentSIdx != null ? secIds[s.parentSIdx] ?? null : null,
        s.level,
        s.number || '',
        s.title || 'Không tên',
        s.page_start || 0,
        s.page_end || 0,
        s.order_idx ?? 0,
        s.is_aux ? 1 : 0
      );
      secIds[s.sIdx] = Number(info.lastInsertRowid);
    }

    const insPage = db.prepare(
      'INSERT INTO pages(doc_id, n, section_id, text, blocks_json, words, ocr, aux, label, img, pw, ph) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'
    );
    const insFts = db.prepare('INSERT INTO pages_fts(text, doc_id, page) VALUES(?,?,?)');
    for (const pg of pageBlocks) {
      const blocks = (pg.blocks || []).map((b) => {
        const o = { k: b.k, t: b.t };
        if (b.lv != null) o.lv = b.lv;
        if (b.num) o.num = b.num;
        o.s = b.s != null ? secIds[b.s] ?? null : null;
        return o;
      });
      const plain = blocks.map((b) => (b.k === 'li' ? '• ' + b.t : b.t)).join('\n');
      const words = plain.split(/\s+/).filter(Boolean).length;
      insPage.run(
        docId,
        pg.n,
        pg.sectionSIdx != null ? secIds[pg.sectionSIdx] ?? null : null,
        plain,
        JSON.stringify(blocks),
        words,
        pg.ocr ? 1 : 0,
        pg.aux ? 1 : 0,
        pg.label || null,
        pg.img || null,
        pg.pw || 0,
        pg.ph || 0
      );
      if (plain.trim()) insFts.run(plain, docId, pg.n);
    }

    const insConcept = db.prepare(
      'INSERT INTO concepts(doc_id, section_id, page, term, definition, kind, created_at) VALUES(?,?,?,?,?,?,?)'
    );
    const now = localIso();
    for (const c of conceptRows) {
      insConcept.run(docId, secIds[c.sIdx] ?? null, c.page || null, c.term, c.definition, c.kind, now);
    }

    db.prepare(
      "UPDATE docs SET status='ready', error=NULL, pages_total=?, pages_done=?, ocr_pages=?, built_at=?, updated_at=? WHERE id=?"
    ).run(pageBlocks.length, pageBlocks.length, ocrCount, now, now, docId);
  });

  return {
    sections: secs.length,
    concepts: conceptRows.length,
    pages: pageBlocks.length,
    ...(cleanStats
      ? { cleanPages: cleanStats.pages, unmatchedHeads: cleanStats.unmatchedHeads }
      : {}),
  };
}

module.exports = { buildDoc, pageToBlocks, structureFromEvents, computePresetAux, _dbg: { detectHeading, detectOpener, rowTextFor, goodOpenerTitle, normalizeEvents, applyCleanPages } };
